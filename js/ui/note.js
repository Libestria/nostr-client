import { t } from '../i18n.js';
import { state } from '../state.js';
import { npubEncode } from '../nostr/nip19.js';
import { getCached, requestProfile } from '../profiles.js';
import { isDeletedAccount } from '../nostr/profile.js';
import { getSigner } from '../auth.js';
import { tokenizeContent, noteHref, quoteRefs } from '../nostr/content.js';
import { replyInfo } from '../nostr/noteinfo.js';
import { fetchRef } from '../embed.js';
import { buildReaction, buildRepost } from '../nostr/compose.js';
import { publishEvent } from '../publish.js';
import { el, shortNpub, fullAgo, clientName, nearImg } from './common.js';
import { profilePill } from './pill.js';
import { checkNip05, cachedNip05 } from '../nip05check.js';
import { showResult, errorKey } from './composer.js';
import { zapPanel } from './zap.js';
import { watchZaps } from '../zap.js';
import { watchStats, bumpStat } from '../stats.js';
import { isBookmarked, setBookmark } from '../bookmarks.js';
import { compact } from '../nostr/stats.js';
import { icon } from './icons.js';
import { openStatsDialog } from './statsdialog.js';
import { openNoteMenu, quoteNote } from './notemenu.js';
import { mediaBox, openLinkMenu } from './media.js';
import { saveData, imetaDims } from '../netinfo.js';
import { openReactionPicker } from './reactpicker.js';
import { toast } from './toast.js';
import { confirmTagFeed } from './tagfeed.js';
import { isMuted } from '../mute.js';
import { getPreview, previewsEnabled } from '../linkpreview.js';
import { previewLinkUrls } from '../nostr/linkpreview.js';
import { ARTICLE_KIND, articleMeta, readMinutes } from '../nostr/article.js';

// Remplit un lien d'auteur (nom + avatar) à partir du cache de profils.
export function fillAuthor(node) {
  const pk = node.dataset.pk;
  const p = getCached(pk);
  const nameEl = node.querySelector('.author-name'), name = p?.displayName || p?.name || shortNpub(pk);
  if (nameEl.textContent !== name) nameEl.textContent = name;   // pas d'écriture inutile : le navigateur ne recalcule rien
  const flag = node.querySelector('.deleted-flag');
  if (flag && flag.hidden === isDeletedAccount(p)) flag.hidden = !flag.hidden;
  const av = node.querySelector('.avatar');
  if (av && !av.hidden && p?.picture && state.get('settings')?.loadMedia && !av.firstChild) {
    const img = nearImg(el('img', { src: p.picture, alt: '', width: 32, height: 32,  loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
    img.addEventListener('error', () => img.remove());
    av.append(img);
  }
}

// Avatar seul (rond) pour les listes ; se met à jour avec updateAuthors().
export function fillAvatar(av) {
  const p = getCached(av.dataset.av);
  if (p?.picture && state.get('settings')?.loadMedia && !av.firstChild) {
    const img = nearImg(el('img', { src: p.picture, alt: '', width: 44, height: 44,  loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
    img.addEventListener('error', () => img.remove());
    av.append(img);
  }
}
export function avatarNode(pk) {
  requestProfile(pk);
  const av = el('span', { class: 'avatar avatar-md', 'aria-hidden': 'true', 'data-av': pk });
  fillAvatar(av);
  return av;
}

// Icône « compte supprimé » (fantôme gris) placée juste derrière le nom ; masquée tant que le profil n'est pas de ce type
export function deletedFlag(hidden = false) {
  return el('span', { class: 'deleted-flag', role: 'img', title: t('profile.deleted'), 'aria-label': t('profile.deleted'), ...(hidden ? { hidden: true } : {}) }, icon('ghost', 16));
}

export function authorLink(pk) {
  requestProfile(pk);
  const a = el('a', { class: 'author', href: `#/profile/${npubEncode(pk)}`, 'data-pk': pk },
    el('span', { class: 'avatar', 'aria-hidden': 'true' }), el('span', { class: 'author-name' }, shortNpub(pk)), deletedFlag(true));
  fillAuthor(a);
  return a;
}

// NIP-05 sous le nom : vert si vérifié, rouge si non vérifié (autre clé, inconnu ou domaine injoignable),
// gris pendant la vérification ; « Aucun NIP-05 renseigné » en gris quand le profil n'en a pas.
export function nip05Line(pk, { verify = true } = {}) {   // verify: false = identifiant déclaré en texte neutre, sans requête réseau (listes de résultats)
  const line = el('span', { class: 'nip05-line', 'data-pk': pk });
  const paint = () => {
    const p = getCached(pk);
    const id = p?.nip05;
    if (!p) { line.className = 'nip05-line n05-wait'; line.textContent = '\u00a0'; line.removeAttribute('title'); return; }   // profil pas encore reçu : on n'affiche rien (pas de « Aucun NIP-05 » à tort)
    if (typeof id !== 'string' || !id.trim()) {
      line.className = 'nip05-line n05-none'; line.textContent = t('nip05.none'); line.removeAttribute('title'); line.removeAttribute('data-id');
      return;
    }
    const shown = id.startsWith('_@') ? id.slice(2) : id;
    const st = verify ? cachedNip05(pk, id) : null;
    const kind = st === 'ok' ? 'ok' : st ? 'bad' : 'checking';
    line.className = verify ? `nip05-line n05-${kind}` : 'nip05-line';
    line.textContent = shown.length > 40 ? `${shown.slice(0, 40)}…` : shown;
    if (!verify) { line.removeAttribute('title'); return; }
    line.title = t(`nip05.${st ?? 'checking'}`);
    if (!st && state.get('settings')?.loadMedia !== false && line.dataset.id !== id) {
      line.dataset.id = id;
      checkNip05(pk, id).then(() => { if (line.isConnected) paint(); });
    }
  };
  line._paint = paint;
  paint();
  return line;
}

// En-tête : grand avatar ; à sa droite le nom, le NIP-05 puis la ligne de temps (`meta`), alignés avec l'avatar.
function authorBlock(pk, meta) {
  requestProfile(pk);
  const href = `#/profile/${npubEncode(pk)}`;
  const av = el('span', { class: 'avatar avatar-note', 'aria-hidden': 'true' });
  const name = el('span', { class: 'author-name' });
  const block = el('div', { class: 'author author-block', 'data-pk': pk },
    el('a', { href, tabindex: '-1', 'aria-hidden': 'true', 'aria-label': t('nav.profile'), class: 'author-av' }, av),
    el('div', { class: 'author-text' }, el('a', { class: 'author-link', href }, name), meta));
  block._fill = () => {
    const p = getCached(pk);
    name.textContent = p?.displayName || p?.name || shortNpub(pk);
    if (p?.picture && state.get('settings')?.loadMedia && !av.firstChild) {
      const img = nearImg(el('img', { src: p.picture, alt: '', width: 56, height: 56,  loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
      img.addEventListener('error', () => img.remove());
      av.append(img);
    }
  };
  block._fill();
  return block;
}

function fillMention(node) {
  const p = getCached(node.dataset.pk);
  const text = `@${p?.displayName || p?.name || shortNpub(node.dataset.pk)}`;
  if (node.textContent !== text) node.textContent = text;
}
export const updateAuthors = (root) => {
  root.querySelectorAll('.author[data-pk]').forEach((n) => (n._fill ? n._fill() : fillAuthor(n)));
  root.querySelectorAll('.avatar[data-av]').forEach(fillAvatar);
  root.querySelectorAll('.mention[data-pk]').forEach(fillMention);
  root.querySelectorAll('.who[data-pk]').forEach((n) => { const p = getCached(n.dataset.pk); n.textContent = p?.displayName || p?.name || shortNpub(n.dataset.pk); });
};

// Texte d'une note : liens https, mentions, références de notes et hashtags ; le reste est du texte brut.
export function renderContent(text, opts = {}) { return renderTokens(tokenizeContent(text), opts); }

function renderTokens(tokens, { hideRefs = false, dims = null } = {}) {
  const media = !!state.get('settings')?.loadMedia;
  const nodes = tokens.map((tk) => {
    switch (tk.type) {
      case 'link': {
        const a = el('a', { href: tk.url, target: '_blank', rel: 'noopener noreferrer nofollow ugc', class: 'ext' }, tk.label.length > 40 ? `${tk.label.slice(0, 40)}…` : tk.label);
        if (!media || !(tk.video || tk.image)) return a;
        const kind = tk.video ? 'video' : 'image';
        if (!saveData()) return mediaBox(tk.url, kind, a, dims?.get(tk.url) ?? null);
        // économie de données : le média n'est chargé qu'au toucher
        const ask = el('button', { type: 'button', class: 'media-ask' }, t('media.ask'));
        ask.addEventListener('click', () => ask.replaceWith(mediaBox(tk.url, kind, a, dims?.get(tk.url) ?? null)));
        return el('span', { class: 'media-ask-wrap' }, ask, ' ', a);
      }
      case 'mention': {
        requestProfile(tk.pubkey);
        const a = el('a', { class: 'mention', href: `#/profile/${npubEncode(tk.pubkey)}`, 'data-pk': tk.pubkey });
        fillMention(a);
        return a;
      }
      case 'note': return hideRefs ? null : el('a', { class: 'note-ref', href: noteHref(tk.id) }, t('note.ref'));
      case 'addr': return hideRefs ? null : t('note.ref');
      case 'hashtag': {
        const b = el('button', { type: 'button', class: 'hashtag' }, `#${tk.raw ?? tk.tag}`);
        b.addEventListener('click', (e) => { e.stopPropagation(); confirmTagFeed(tk.tag, b); });
        return b;
      }
      default: return tk.text;
    }
  });
  return nodes;
}

const done = { reacted: new Set(), reposted: new Set() };   // pour éviter les doublons dans cette session

// Bouton-icône avec compteur. Sans signeur, c'est un simple affichage.
function actionItem({ name, label, interactive, onClick, why = '' }) {
  const text = el('span', { class: 'act-label' });
  const kids = [icon(name, 20), text];
  // Bouton inactif : icône grisée, et le libellé vocal / le titre donnent la raison
  const base = !interactive && why ? `${label}, ${why}` : label;
  const node = interactive ? el('button', { type: 'button', class: `act act-${name}`, 'aria-label': label, title: label }, ...kids)
    : el('span', { class: `act act-${name} act-static`, title: base, role: 'img', 'aria-label': base }, ...kids);
  if (interactive) node.addEventListener('click', () => onClick(node));
  // Le nombre n'est plus affiché à côté de l'icône : il reste dans le libellé lu par les lecteurs d'écran
  const setCount = (txt, spoken) => {
    const full = txt ? `${base}, ${spoken ?? txt}` : base;
    node.setAttribute('aria-label', full); node.title = full;
  };
  return { node, setCount, text };
}

// Rangée de chiffres au-dessus de la barre d'icônes : un chiffre par colonne (réponses, reposts, citations, réactions, sats), sans libellé.
// Chaque chiffre ouvre sa fenêtre de détail ; la dernière colonne (favori) reste vide.
function countRow(onOpen) {
  const cell = (key, clickable) => {
    const n = el('span', { class: 'cn-n cn-zero' }, '0');
    const node = clickable ? el('button', { type: 'button', class: 'cn', 'aria-haspopup': 'dialog' }, n) : el('span', { class: 'cn' }, n);
    if (clickable) node.addEventListener('click', () => onOpen(key, node));
    return { key, n, node };
  };
  const c = { replies: cell('replies', true), reposts: cell('reposts', true), quotes: cell('quotes', true), reactions: cell('reactions', true), zaps: cell('zaps', true) };
  // text : chiffre affiché ; spoken : phrase lue par les lecteurs d'écran
  const show = (cl, value, text, spoken, unit = null) => {
    cl.n.replaceChildren(text, ...(unit ? [el('span', { class: 'cn-unit' }, ` ${unit}`)] : []));
    cl.n.classList.toggle('cn-zero', !(value > 0));
    cl.node.setAttribute('aria-label', spoken ?? `${value} ${t(`note.stat.${cl.key}${value === 1 ? '.one' : ''}`)}`);
  };
  const node = el('div', { class: 'note-counts' }, c.replies.node, c.reposts.node, c.quotes.node, c.reactions.node, c.zaps.node, el('span', { class: 'cn cn-empty', 'aria-hidden': 'true' }));
  return { node, c, show };
}

// Répondre / Reposter / Citer / J'aime / Zap, puis Favori. Icônes seules : les nombres sont dans les libellés lus par les lecteurs d'écran.
function noteActions(ev, article, detail, via) {
  const signer = getSigner();
  const live = !!signer;
  const needSigner = live ? '' : t('note.act.signin');
  const msg = el('div', { class: 'note-msg', role: 'status' });
  let busy = false;
  const act = async (b, build, mark, doneKey) => {
    if (busy) return;
    busy = true; b.disabled = true; msg.replaceChildren(t('lists.publishing'));
    try {
      const res = await publishEvent(build());
      showResult(msg, res, () => publishEvent(build()));
      if (res.ok) mark?.(); else b.disabled = false;
    } catch (e) { msg.replaceChildren(el('span', { class: 'status status-error' }, t(errorKey(e)))); b.disabled = false; } finally { busy = false; }
  };
  let repliedHere = false;
  const reply = actionItem({ name: 'reply', label: t('note.reply'), interactive: live, why: needSigner, onClick: (b) => {
    import('./composedialog.js').then(({ openCompose }) => openCompose({ reply: ev, opener: b, onPublished: () => { bumpStat(ev.id, 'replies'); repliedHere = true; tag(reply, true, 'note.replied'); } }));   // import différé : composedialog.js importe déjà ce module
  } });
  const quote = actionItem({ name: 'quote', label: t('note.quote'), interactive: live, why: needSigner, onClick: (b) => quoteNote(ev, via, b) });
  const repost = actionItem({ name: 'repost', label: t('note.repost'), interactive: live, why: needSigner, onClick: (b) => act(b, () => buildRepost(ev),
    () => { done.reposted.add(ev.id); bumpStat(ev.id, 'reposts'); }) });
  const like = actionItem({ name: 'like', label: t('note.like'), interactive: live, why: needSigner, onClick: (b) => openReactionPicker(b, (sym) => act(b, () => buildReaction(ev, sym),
    () => { done.reacted.add(ev.id); bumpStat(ev.id, 'reactions'); toast(t('react.done'), { kind: 'ok' }); })) });
  let panel = null;
  const zap = actionItem({ name: 'zap', label: t('note.zap'), interactive: live && ev.pubkey !== signer?.pubkey, why: live ? t('note.act.self') : needSigner, onClick: () => {
    if (panel) { panel.remove(); panel = null; return; }
    panel = zapPanel({ recipient: ev.pubkey, event: ev, onClose: () => { panel = null; } });
    article.append(panel);
  } });
  const row = el('div', { class: 'note-actions' }, reply.node, repost.node, quote.node, like.node, zap.node);

  // « Déjà fait » : même vert pour tous les boutons ; le libellé vocal le précise (jamais la couleur seule).
  const me = signer?.pubkey;
  const tag = (item, on, key) => {
    if (!on) return;
    item.node.classList.add('act-on');
    const base = item.node.getAttribute('aria-label') || '';
    if (base.endsWith(t(key))) return;   // setCount() réécrit le libellé : on le complète à chaque passage, sans doublon
    item.node.setAttribute('aria-label', `${base}, ${t(key)}`); item.node.title = `${base}, ${t(key)}`;
  };
  const lang = document.documentElement.lang || 'fr';
  const data = { reactors: [], reposters: [], quoted: [], repliers: [], zaps: [] };
  let open = null;   // fenêtre de détail ouverte : { key, update }
  const stats = countRow((key, opener) => { open = { key, ...openStatsDialog(key, () => data, opener) }; });
  const fmt = (n) => (n > 0 ? compact(n, lang) : '0');
  const markOn = (item, on, doneLabel) => {
    item.node.classList.toggle('act-on', on);
    if (live && item.node.tagName === 'BUTTON') { item.node.disabled = on; item.node.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (on) item.node.title = doneLabel;
  };
  markOn(like, done.reacted.has(ev.id), t('note.liked'));
  markOn(repost, done.reposted.has(ev.id), t('note.reposted'));
  watchStats(ev.id, (s) => {
    reply.setCount(compact(s.replies, lang), String(s.replies));
    repost.setCount(compact(s.reposts, lang), String(s.reposts));
    like.setCount(compact(s.reactions, lang), String(s.reactions));
    markOn(like, s.reacted || done.reacted.has(ev.id), t('note.liked'));
    markOn(repost, s.reposted || done.reposted.has(ev.id), t('note.reposted'));
    Object.assign(data, { reactors: s.reactors, reposters: s.reposters, quoted: s.quoted, repliers: s.repliers });
    tag(reply, repliedHere || (!!me && s.repliers.some((r) => r.from === me)), 'note.replied');
    tag(quote, !!me && s.quoted.some((e) => e.pubkey === me), 'note.quoted');
    if (open && open.key !== 'zaps') open.update();
    stats.show(stats.c.replies, s.replies, fmt(s.replies));
    stats.show(stats.c.reposts, s.reposts, fmt(s.reposts));
    stats.show(stats.c.quotes, s.quotes, fmt(s.quotes));
    stats.show(stats.c.reactions, s.reactions, fmt(s.reactions));
  });
  watchZaps(ev, ({ sats, count, list }) => {
    data.zaps = list ?? [];
    if (open?.key === 'zaps') open.update();
    zap.setCount(count ? `${compact(sats, lang)} sats` : '', t('zap.count', { n: count }));
    tag(zap, !!me && (list ?? []).some((z) => z.from === me), 'note.zapped');
    stats.show(stats.c.zaps, sats, fmt(sats), `${sats} ${t('zap.unit')}`, t('zap.unit'));
  });

  if (signer) {
    const fav = actionItem({ name: 'bookmark', label: t('bookmark.add'), interactive: true, onClick: async (b) => {
      if (busy) return;
      busy = true; b.disabled = true; msg.replaceChildren(t('lists.publishing'));
      const target = !isBookmarked(ev.id);
      try {
        const res = await setBookmark(ev.id, target);
        if (res.ok) msg.replaceChildren(); else msg.replaceChildren(el('span', { class: 'status status-error' }, t('lists.publish.failed', { ok: res.ok, total: res.total })));
      } catch (e) { msg.replaceChildren(el('span', { class: 'status status-error' }, t(e?.message === 'NOT_LOADED' ? 'bookmark.notLoaded' : 'compose.err.generic'))); } finally { busy = false; b.disabled = false; paintFav(); }
    } });
    const paintFav = () => {
      const on = isBookmarked(ev.id);
      fav.node.classList.toggle('act-on', on);
      fav.node.setAttribute('aria-pressed', on ? 'true' : 'false');
      const label = t(on ? 'bookmark.remove' : 'bookmark.add');
      fav.node.setAttribute('aria-label', label); fav.node.title = label;
    };
    paintFav();
    const stop = state.on('bookmarks', () => { if (fav.node.isConnected) paintFav(); else stop(); });
    row.append(fav.node);
  }
  return [stats.node, row, msg];
}

// Carte d'une note ou d'un article cité (nostr:nevent, note, naddr) : compacte, sans citations imbriquées.
function quoteSlot(ref) {
  const slot = el('div', { class: 'quote-slot' }, el('p', { class: 'hint' }, t('note.quote.loading')));
  fetchRef(ref).then((ev) => {
    if (!slot.isConnected) return;
    if (!ev || isMuted(ev)) { slot.replaceChildren(el('a', { class: 'note-ref', href: ref.id ? noteHref(ref.id) : '#/feed' }, t('note.ref'))); return; }
    if (ev.kind === ARTICLE_KIND) { slot.replaceChildren(...articleCard(ev, false)); updateAuthors(slot); return; }
    const body = ev.content.length > 280 ? `${ev.content.slice(0, 280)}…` : ev.content;
    slot.replaceChildren(el('a', { class: 'quote-card', href: noteHref(ev.id) },
      el('span', { class: 'quote-head' }, authorBlockSmall(ev.pubkey), el('time', { datetime: new Date(ev.created_at * 1000).toISOString() }, fullAgo(ev.created_at, undefined, t('time.now')))),
      el('span', { class: 'quote-text' }, ...renderContent(body, { hideRefs: true }))));
    updateAuthors(slot);
  });
  return el('div', { class: 'quotes' }, slot);
}

// Corps d'une note : le texte et les contenus insérés (images, cartes des notes citées, aperçu de chaque lien) dans l'ordre
// exact où l'auteur les a placés. Un contenu inséré coupe le texte en paragraphes.
function renderBody(text, tags = null, { links = true } = {}) {
  const dims = imetaDims(tags);
  const tokens = tokenizeContent(text);
  const cards = new Map(quoteRefs(tokens).map((r) => [r.id ?? `${r.kind}:${r.pubkey}:${r.identifier}`, r]));
  const keyOf = (tk) => (tk.type === 'note' ? tk.id : `${tk.kind}:${tk.pubkey}:${tk.identifier}`);
  const previewUrls = new Set(links && previewsEnabled() ? previewLinkUrls(tokens) : []);
  const out = [];
  let inline = [];
  // Chaque ligne vide laissée par l'auteur sépare deux paragraphes ; l'écart entre blocs est géré par le CSS (8 px partout)
  const flush = () => {
    const paras = [[]];
    for (const n of inline) {
      if (typeof n !== 'string') { paras[paras.length - 1].push(n); continue; }
      n.split(/\r?\n[ \t]*\r?\n\s*/).forEach((part, i) => { if (i > 0) paras.push([]); if (part) paras[paras.length - 1].push(part); });
    }
    for (const nodes of paras) {
      if (typeof nodes[0] === 'string') nodes[0] = nodes[0].replace(/^\s+/, '');
      const last = nodes.length - 1;
      if (last >= 0 && typeof nodes[last] === 'string') nodes[last] = nodes[last].replace(/\s+$/, '');
      if (nodes.some((n) => n !== '' && n != null)) out.push(el('p', { class: 'note-text' }, ...nodes));
    }
    inline = [];
  };
  const media = !!state.get('settings')?.loadMedia;
  const shown = new Set();
  for (const tk of tokens) {
    if ((tk.type === 'note' || tk.type === 'addr') && cards.has(keyOf(tk))) {
      const k = keyOf(tk);
      if (shown.has(k)) continue;   // doublon : une seule carte
      shown.add(k);
      flush(); out.push(quoteSlot(cards.get(k)));
    } else if (tk.type === 'link' && (tk.image || tk.video) && media) {
      flush(); out.push(...renderTokens([tk], { dims }));
    } else {
      inline.push(...renderTokens([tk], { hideRefs: false, dims }));
      if (tk.type === 'link' && !tk.image && !tk.video && previewUrls.delete(tk.url)) { flush(); out.push(linkCard(tk.url)); }
    }
  }
  flush();
  return out.filter(Boolean);
}

function authorBlockSmall(pk) {
  requestProfile(pk);
  const av = el('span', { class: 'avatar avatar-sm', 'aria-hidden': 'true', 'data-av': pk });
  fillAvatar(av);
  return el('span', { class: 'quote-author' }, av, el('strong', { class: 'who', 'data-pk': pk }, shortNpub(pk)));
}

// Ligne au-dessus d'une note : « [pastille] a reposté » ou « En réponse à [pastille] ».
function contextLine(ev, repostedBy, detail, repostedAt = null) {
  // Icône + pilule de l'auteur, durée sous la pilule (sans « il y a »). Le texte (« a reposté » / « a répondu à ») reste lisible pour les lecteurs d'écran.
  const line = (iconName, pk, label, ts) => {
    const ago = ts ? agoLabel(ts) : '';
    return el('p', { class: 'note-context' }, icon(iconName, 20), profilePill(pk, `#/profile/${npubEncode(pk)}`),
      el('span', { class: 'sr-only' }, ago ? `${label}, ${ago}` : label), ago ? el('span', { class: 'ctx-age', 'aria-hidden': 'true' }, ago) : null);
  };
  if (repostedBy) return line('repost', repostedBy, t('note.reposted'), repostedAt);
  const r = !detail && replyInfo(ev);
  if (!r) return null;
  return line('reply', ev.pubkey, t('note.replyTo'), ev.created_at);
}

// Carte d'aperçu d'un lien web de la note (jusqu'à 10 par note) : image en haut, titre puis description. Absente si le service n'a rien renvoyé.
function linkCard(url) {
  const slot = el('div', { class: 'link-card-slot' });
  getPreview(url).then((p) => {
    if (!p || !slot.isConnected) return;
    const body = el('div', { class: 'lc-body' }, p.title ? el('strong', { class: 'lc-title' }, p.title) : null,
      p.description ? el('span', { class: 'lc-desc' }, p.description) : null, p.host ? el('span', { class: 'lc-host' }, p.host) : null);
    let img = null;
    if (p.image) { img = nearImg(el('img', { class: 'lc-img', src: p.image, alt: '',  loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })); img.addEventListener('error', () => img.remove()); }
    const card = el('a', { class: 'link-card', href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc', 'aria-label': `${t('link.preview')} : ${p.title || p.host}` }, img, body);
    // « … » à côté de la carte (jamais dedans : un bouton ne se glisse pas dans un lien)
    const more = el('button', { type: 'button', class: 'note-more link-more', 'aria-haspopup': 'dialog', 'aria-label': t('link.more'), title: t('link.more') }, icon('more', 18));
    more.addEventListener('click', () => openLinkMenu(url, more));
    const box = el('div', { class: `link-card-box${img ? '' : ' no-img'}` }, card, more);
    if (img) img.addEventListener('error', () => box.classList.add('no-img'));   // image absente : le bouton passe sur le texte, on lui laisse la place
    slot.append(box);
  });
  return slot;
}

// Article long (NIP-23) : ligne « Article · N min de lecture », puis une carte (titre, image, résumé complet, hashtags, bouton « Lire l'article ») ; ouvert, il affiche aussi le texte.
const TAGS_SHOWN = 20;
// Thèmes de l'article : simples hashtags (texte coloré) ; un tap ouvre la confirmation du flux du hashtag. « +N » déplie le reste.
function topicTags(tags) {
  const tag = (name) => {
    const b = el('button', { type: 'button', class: 'hashtag article-tag' }, `#${name}`);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); confirmTagFeed(name, b); });
    return b;
  };
  const box = el('div', { class: 'article-tags' });
  const add = (names) => names.forEach((n) => box.append(tag(n), ' '));
  add(tags.slice(0, TAGS_SHOWN));
  if (tags.length > TAGS_SHOWN) {
    const rest = tags.slice(TAGS_SHOWN);
    const more = el('button', { type: 'button', class: 'article-tag article-tag-more' }, `+${rest.length}`);
    more.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); more.remove(); add(rest); });
    box.append(more);
  }
  return box;
}
function articleCard(ev, detail) {
  const m = articleMeta(ev);
  const media = state.get('settings')?.loadMedia !== false;
  const ph = () => el('div', { class: 'article-ph', 'aria-hidden': 'true' }, icon('article', 48));
  let img = null;
  if (m.image && media) {
    img = nearImg(el('img', { class: 'lc-img article-img', src: m.image, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
    img.addEventListener('load', () => img.classList.add('is-loaded'));   // une fois chargée : ratio d'origine
    img.addEventListener('error', () => img.replaceWith(ph()));
  }
  const lang = document.documentElement.lang || 'fr';
  const date = new Intl.DateTimeFormat(lang, { dateStyle: 'long' }).format(new Date(m.published * 1000));
  const n = readMinutes(ev.content);
  const head = el('div', { class: 'article-head' }, icon('article', 32),
    el('div', { class: 'article-head-text' },
      el('div', { class: 'article-by' }, el('span', {}, t('article.by')), profilePill(ev.pubkey, `#/profile/${npubEncode(ev.pubkey)}`)),
      el('div', { class: 'article-meta' }, t(n === 1 ? 'article.meta_one' : 'article.meta_other', { date, n }))));
  const title = m.title ? el('strong', { class: 'lc-title lc-title-big' }, m.title) : null;
  const main = el('div', { class: 'article-main' }, title, img ?? ph(), m.summary ? el('span', { class: 'article-sum' }, m.summary) : null);
  // Seul le bouton ouvre l'article (la carte n'est plus un lien) ; sur la page de l'article, il n'y a plus rien à ouvrir
  const read = detail ? null : el('div', { class: 'article-actions' },
    el('a', { class: 'btn btn-primary article-read', href: noteHref(ev.id), 'aria-label': m.title ? `${t('article.read')} : ${m.title}` : t('article.read') }, icon('article', 18), el('span', {}, t('article.read'))));
  const card = el('div', { class: 'link-card article-card' }, head, main, m.tags.length ? topicTags(m.tags) : null, read);
  return detail ? [card, el('div', { class: 'article-body' }, ...renderContent(ev.content.slice(0, 20000)))] : [card];
}

// « Il y a 21 secondes » ; « À l'instant » reste seul.
function agoLabel(ts) {
  const now = t('time.now'), v = fullAgo(ts, undefined, now);
  return v === now ? v : t('time.ago', { t: v });
}

// Note masquée (sourdine) : un bandeau avec la raison et un bouton pour l'afficher quand même.
// Réponse dans un fil : indication « En réponse à », note parente en ligne compacte reliée par un trait à la réponse.
// La parente est chargée à part ; si elle est introuvable ou masquée, seule la réponse s'affiche.
function replyChain(ev, r, opts) {
  const slot = el('div', { class: 'chain-slot' });
  const card = buildNoteCard(ev, { ...opts, context: false });
  const box = el('div', { class: 'note-chain' }, contextLine(ev, null, false), slot, card);
  fetchRef({ id: r.parentId }).then((parent) => {
    if (!parent || parent.kind !== 1 || isMuted(parent)) return;
    const row = buildNoteCard(parent, { nested: { row: true } });
    row.classList.add('link-next');
    slot.replaceChildren(row);
    card.classList.add('link-prev');
    updateAuthors(box);
  });
  return box;
}

export function noteCard(ev, opts = {}) {
  const reason = opts.force ? null : isMuted(ev);
  if (!reason) {
    const r = opts.parent && !opts.repostedBy && !opts.detail && ev.kind === 1 ? replyInfo(ev) : null;
    return r ? replyChain(ev, r, opts) : buildNoteCard(ev, opts);
  }
  const box = el('article', { class: 'note note-muted' });
  const show = el('button', { type: 'button', class: 'btn btn-small' }, t('mute.show'));
  show.addEventListener('click', () => box.replaceWith(buildNoteCard(ev, opts)));
  box.append(el('p', { class: 'hint' }, t(`mute.hidden.${reason}`), ' ', show));
  return box;
}

// Options : detail (note ouverte), repostedBy, nested ({ row: true } : ligne compacte du fil plat ou note parente, contenu décalé,
// sans barre d'actions), actions (barre d'actions), context (ligne « a reposté » / « En réponse à »).
// Aperçu avant publication : copie statique des compteurs et de la barre d'une note publiée (mêmes briques, mêmes styles, valeurs à zéro).
// Aucun abonnement, aucune requête : la fenêtre d'aperçu est de toute façon inerte (rien n'y répond au toucher).
function previewActions() {
  const stats = countRow(() => {});
  for (const key of ['replies', 'reposts', 'quotes', 'reactions']) stats.show(stats.c[key], 0, '0');
  stats.show(stats.c.zaps, 0, '0', `0 ${t('zap.unit')}`, t('zap.unit'));
  const names = ['reply', 'repost', 'quote', 'like', 'zap'];
  if (getSigner()) names.push('bookmark');   // comme sur une vraie note : le favori n'existe qu'avec une application de signature
  const bar = el('div', { class: 'note-actions' }, ...names.map((name) => actionItem({ name, label: t(name === 'bookmark' ? 'bookmark.add' : `note.${name}`), interactive: true, onClick: () => {} }).node));
  return [stats.node, bar];
}

function buildNoteCard(ev, { via, author = true, detail = false, repostedBy = null, repostedAt = null, nested, actions: withActions = true, context = true, preview = false } = {}) {   // preview : aperçu avant publication (note non signée : ni menu, ni lien, ni carte d'aperçu de lien)
  const row = !!nested?.row;
  const indent = row;
  const moreBtn = preview ? null : el('button', { type: 'button', class: 'note-more', 'aria-haspopup': 'dialog', 'aria-label': t('menu.note.more'), title: t('menu.note.more') }, icon('more', 20));
  const openBtn = preview ? null : el('a', { class: 'note-open', href: noteHref(ev.id), 'aria-label': t('note.open'), title: t('note.open') }, icon('thread', 18));
  const text = ev.content;   // contenu affiché en intégralité (flux comme fil)
  const client = clientName(ev);
  const meta = el('p', { class: 'note-meta' },
    el('time', { class: 'note-time', datetime: new Date(ev.created_at * 1000).toISOString() }, agoLabel(ev.created_at)),
    client ? el('span', { class: 'note-client' }, ` ${t('note.via', { client })}`) : null);
  const body = [el('div', { class: 'note-body' }, ...(ev.kind === ARTICLE_KIND ? articleCard(ev, detail) : renderBody(text, ev.tags, { links: !preview })))];
  const article = el('article', { class: ['note', detail ? 'note-detail' : '', row ? 'note-row' : ''].filter(Boolean).join(' ') },
    context && !preview ? contextLine(ev, repostedBy, detail || row, repostedAt) : null,
    el('div', { class: 'note-head' }, author ? authorBlock(ev.pubkey, meta) : el('span'), detail ? null : openBtn, moreBtn),
    author ? null : meta,
    ...(indent ? [el('div', { class: 'note-content' }, ...body)] : body));
  moreBtn?.addEventListener('click', () => openNoteMenu(ev, { via, opener: moreBtn,
    onHidden: (key) => article.replaceChildren(el('p', { class: 'hint' }, t(key))),
    onDeleted: () => { article.classList.add('note-deleted'); article.replaceChildren(el('p', { class: 'hint' }, t('note.deleted'))); } }));
  if (withActions && !row) article.append(...(preview ? previewActions() : noteActions(ev, article, detail, via)).filter(Boolean));
  return article;
}
