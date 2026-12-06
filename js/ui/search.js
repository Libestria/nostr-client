import { t } from '../i18n.js';
import { state } from '../state.js';
import { pool } from '../relays/pool.js';
import { npubEncode } from '../nostr/nip19.js';
import { noteHref } from '../nostr/content.js';
import { parseQuery } from '../nostr/search.js';
import { tokenizeContent } from '../nostr/content.js';
import { FILTERS, parseSearchParams, searchHash, classify, counts } from '../nostr/searchfilter.js';
import { resolveNip05 } from '../nostr/nip05.js';
import { parseProfile } from '../nostr/profile.js';
import { searchRelays } from '../relays/search.js';
import { acceptProfileEvent, requestProfile } from '../profiles.js';
import { putEvent } from '../storage/db.js';
import { el, pageTitle, stateBlock, shortNpub } from './common.js';
import { noteCard, updateAuthors, avatarNode, nip05Line } from './note.js';
import { icon } from './icons.js';
import { openSettings } from './settingswin.js';
import { onProfiles } from '../profiles.js';
import { followController } from './follow.js';
import { toast } from './toast.js';

// #/search (formulaire) ou #/search/<saisie> : npub, nprofile, note, nevent, adresse NIP-05 ou texte (NIP-50).
export function renderSearch(main, params = []) {
  const { query, filter: initial } = parseSearchParams(params);
  let filter = initial;
  const input = el('input', { type: 'search', id: 'q', value: query, maxlength: 200, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  input.setAttribute('aria-label', t('search.label'));
  input.setAttribute('placeholder', t('search.label'));
  input.setAttribute('enterkeyhint', 'search');
  // Bouton X (dans le champ, à droite) : efface la saisie ; visible seulement quand le champ n'est pas vide
  const clear = el('button', { type: 'button', class: 'search-clear', hidden: !query, title: t('search.clear'), 'aria-label': t('search.clear') }, icon('close', 18));
  input.addEventListener('input', () => { clear.hidden = !input.value; });
  clear.addEventListener('click', () => { input.value = ''; clear.hidden = true; input.focus(); });
  const form = el('form', { class: 'search-form', role: 'search' }, el('div', { class: 'searchbox' }, icon('search', 20), input, clear), el('button', { type: 'submit', class: 'btn btn-primary search-go' }, icon('search', 18), el('span', {}, t('search.go'))));
  form.addEventListener('submit', (e) => { e.preventDefault(); const v = input.value.trim(); location.hash = v ? `#/search/${encodeURIComponent(v)}` : '#/search'; });
  const out = el('div', { class: 'search-results', 'aria-live': 'polite' });
  main.replaceChildren(pageTitle('nav.search'), el('p', { class: 'hint search-hint' }, t('search.hint')), form, out);
  // Roue crantée dans la barre du haut : réglages des relais de recherche (Réglages > Relais > Relais de recherche)
  const gear = el('button', { type: 'button', class: 'topbar-btn topbar-gear', title: t('search.relays'), 'aria-label': t('search.relays'), 'aria-haspopup': 'dialog' }, icon('settings', 22));
  gear.addEventListener('click', () => openSettings(['relays', 'search'], gear));
  document.querySelector('.topbar')?.append(gear);
  if (!query) return () => gear.remove();

  let alive = true;
  const stops = [];
  const q = parseQuery(query);
  const go = (hash) => { if (alive) location.replace(hash); };
  (async () => {
    if (q.type === 'profile') return go(`#/profile/${npubEncode(q.pubkey)}`);
    if (q.type === 'note') return go(noteHref(q.id));
    if (q.type === 'nip05') {
      out.replaceChildren(stateBlock('loading', 'state.loading'));
      try { return go(`#/profile/${npubEncode((await resolveNip05(q.identifier)).pubkey)}`); }
      catch { if (alive) out.replaceChildren(stateBlock('error', 'search.nip05.fail')); return; }
    }
    if (q.type !== 'text') return;
    const relays = (state.get('lists')?.search?.relays ?? []).filter((r) => r.read !== false).map((r) => r.url);
    if (!relays.length) { out.replaceChildren(stateBlock('empty', 'search.norelay')); return; }
    out.replaceChildren(stateBlock('loading', 'search.loading'));
    const { events, responded, total } = await searchRelays(relays, [{ kinds: [1], search: q.text, limit: 40 }, { kinds: [0], search: q.text, limit: 20 }, { kinds: [30023], search: q.text, limit: 20 }], { sign: (tpl) => pool.signer?.(tpl) });
    if (!alive) return;
    events.forEach((e) => putEvent(e));
    events.filter((e) => e.kind === 0).forEach((e) => { const p = parseProfile(e); if (p) acceptProfileEvent(e); });
    const found = classify(events, parseProfile);
    found.notes.forEach((n) => requestProfile(n.pubkey));
    found.articles.forEach((n) => requestProfile(n.pubkey));
    const n = counts(found);
    const status = el('p', { class: 'status', role: 'status', 'data-inline': '' }, t('search.status', { ok: responded, total, n: n.all }));
    const body = el('div', { class: 'search-body' });
    // Carte de profil : avatar, nom, NIP-05 coloré (toute la largeur), bio, puis bouton Suivre / Retirer (comme sur la page de profil) en bas à droite
    const sess = state.get('session');
    const follows = followController(sess?.pubkey, (text, kind) => { if (text) toast(text, kind === true ? { error: true } : kind ? { kind } : {}); });
    stops.push(() => { body.querySelectorAll('.pcard').forEach((li) => li._dispose?.()); follows.close(); });
    // Bio comme sur la page de profil (liens, mentions, hashtags en couleur) mais sans clic : toute la carte ouvre le profil, pas de média
    const bioNodes = (text) => tokenizeContent(text).map((tk) => {
      if (tk.type === 'link') return el('span', { class: 'ext' }, tk.label.length > 40 ? `${tk.label.slice(0, 40)}…` : tk.label);
      if (tk.type === 'mention') { requestProfile(tk.pubkey); return el('span', { class: 'mention', 'data-pk': tk.pubkey }, `@${shortNpub(tk.pubkey)}`); }
      if (tk.type === 'hashtag') return el('span', { class: 'hashtag' }, `#${tk.raw ?? tk.tag}`);
      if (tk.type === 'note') return el('span', { class: 'note-ref' }, t('note.ref'));
      if (tk.type === 'addr') return t('note.ref');
      return tk.text;
    });
    const profileCard = ({ e, p }) => {
      const pk = e.pubkey;
      const act = follows.pillButton(pk);
      const head = el('a', { class: 'pcard-id', href: `#/profile/${npubEncode(pk)}` }, avatarNode(pk), el('span', { class: 'pcard-who' },
        el('strong', { class: 'who', 'data-pk': pk }, p.displayName || p.name || shortNpub(pk)), nip05Line(pk, { verify: false })));
      const li = el('li', { class: 'pcard' }, head,
        p.about ? el('div', { class: 'pcard-bio' }, ...bioNodes(p.about.slice(0, 500))) : null,
        act ? el('div', { class: 'pcard-act' }, act.node) : null);
      if (act) li._dispose = act.dispose;
      return li;
    };
    const profileList = () => el('ul', { class: 'pcard-list' }, ...found.profiles.map(profileCard));
    const cards = (list) => el('div', { class: 'notes' }, ...list.map((x) => noteCard(x)));
    const draw = () => {
      body.querySelectorAll('.pcard').forEach((li) => li._dispose?.());
      const parts = [];
      const group = (key, list, make) => { if (list.length) parts.push(...(filter === 'all' ? [el('h2', {}, t(`search.${key}`))] : []), make(list)); };
      if (filter === 'all' || filter === 'profiles') group('profiles', found.profiles, profileList);
      if (filter === 'all' || filter === 'notes') group('notes', found.notes, cards);
      if (filter === 'all' || filter === 'articles') group('articles', found.articles, cards);
      if (filter === 'media') group('media', found.media, cards);
      if (!parts.length) parts.push(stateBlock('empty', n.all ? 'search.empty.filter' : 'search.empty'));
      body.replaceChildren(...parts);
      updateAuthors(body);
    };
    const bar = el('div', { class: 'search-filters', role: 'group', 'aria-label': t('search.filters') });
    const ICONS = { all: 'grid', profiles: 'user', notes: 'reply', articles: 'article', media: 'image' };
    const buttons = FILTERS.map((f) => {
      const b = el('button', { type: 'button', class: `sf${n[f] ? '' : ' sf-zero'}`, 'aria-pressed': String(f === filter) }, icon(ICONS[f], 20), el('span', { class: 'sf-label' }, t(`search.f.${f}`)), el('small', { class: 'sf-count', 'aria-label': t('search.count', { n: n[f] }) }, String(n[f])));
      b.addEventListener('click', () => {
        filter = f;
        buttons.forEach((x, i) => x.setAttribute('aria-pressed', String(FILTERS[i] === filter)));
        history.replaceState(history.state, '', searchHash(query, filter));   // sans nouveau rendu : le retour depuis une note retrouve le filtre
        draw();
      });
      return b;
    });
    bar.append(...buttons);
    draw();
    out.replaceChildren(bar, status, body);
    stops.push(onProfiles(() => { updateAuthors(out); out.querySelectorAll('.nip05-line').forEach((l) => l._paint?.()); }));
  })();
  return () => { alive = false; gear.remove(); stops.forEach((s) => s()); };
}
