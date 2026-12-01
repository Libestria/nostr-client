import { t } from '../i18n.js';
import { state } from '../state.js';
import { pool } from '../relays/pool.js';
import { latest, getReplaceable, putEvent } from '../storage/db.js';
import { decode, npubEncode } from '../nostr/nip19.js';
import { resolveNip05 } from '../nostr/nip05.js';
import { normalizeRelayUrl } from '../nostr/relayurl.js';
import { parseContacts, buildContactsTemplate } from '../nostr/contacts.js';
import { getCached, onProfiles, requestProfile, acceptProfileEvent } from '../profiles.js';
import { lookupCount, lookupProfiles } from '../relays/lookup.js';
import { getSigner } from '../auth.js';
import { el, pageTitle, stateBlock, shortNpub, publishKind, reconcile } from './common.js';
import { ARTICLE_KIND, addressKey } from '../nostr/article.js';
import { parseRepost } from '../nostr/noteinfo.js';
import { verifyEvent } from '../nostr/verifier.js';
import { authorLink, noteCard, updateAuthors, nip05Line, deletedFlag, renderContent } from './note.js';
import { isDeletedAccount } from '../nostr/profile.js';
import { icon } from './icons.js';
import { toast } from './toast.js';
import { openSheet } from './listwindow.js';
import { pushPage, popPage } from './sheetnav.js';
import { autoLoad } from './autoload.js';
import { saveData } from '../netinfo.js';
import { probeRelay } from '../relays/probe.js';
import { qrSvg } from './qr.js';
import { profileEditor } from './profile-edit.js';
import { planFor } from '../relays/outbox.js';
import { zapPanel } from './zap.js';
import { muteList, editMute } from '../mute.js';
import { loadReplaceable } from '../replaceable.js';

const PAGE = 30;
const PEOPLE_PAGE = 50;
const HEX64 = /^[0-9a-f]{64}$/;

const FOLLOWERS_LIMIT = 200;      // demande par relais : au-delà, la liste est tronquée (affichage « N+ »)
const COUNT_CAP = 1000;           // « 1000+ » à partir de ce nombre

// Bouton « copier » d'une valeur : confirmation verte, ou erreur rouge
// Pastille ronde d'un identifiant : l'intitulé n'est plus affiché, il reste en infobulle et en libellé accessible
function pill(ico, label) {
  const name = label.replace(/\s*:\s*$/, '');
  return el('span', { class: 'p-pill', role: 'img', title: name, 'aria-label': name }, icon(ico, 14));
}

function copyButton(text, label) {
  const b = el('button', { type: 'button', class: 'p-icon', title: label, 'aria-label': label }, icon('copy', 16));
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); toast(t('profile.copied'), { kind: 'ok' }); } catch { toast(t('profile.copyFail'), { error: true }); }
  });
  return b;
}

// Relais d'une liste NIP-65 (kind 10002), avec leur rôle : [{ url, read, write }] (adresses normalisées, doublons fusionnés)
function relayRoles(ev) {
  const byUrl = new Map();
  for (const tag of Array.isArray(ev?.tags) ? ev.tags : []) {
    if (!Array.isArray(tag) || tag[0] !== 'r') continue;
    const url = normalizeRelayUrl(tag[1]);
    if (!url) continue;
    const read = tag[2] !== 'write', write = tag[2] !== 'read', cur = byUrl.get(url);
    if (cur) { cur.read ||= read; cur.write ||= write; } else byUrl.set(url, { url, read, write });
  }
  return [...byUrl.values()];
}

// Fenêtre Liquid listant des comptes : source.get() → { pks, loading, note } ; source.on(fn) → arrêt. Tap sur un compte : ouvre son profil.
// Titre et croix restent fixes, la liste défile et s'allonge par paquets (PEOPLE_PAGE) à l'approche de la fin : aucun bouton.
function openPeople({ title, opener, source, emptyKey, makeAction = null }) {
  const body = el('div', { class: 'sheet-body' });
  let shown = PEOPLE_PAGE, rendered = 0, pks = [], off = () => {}, stopProfiles = () => {}, io = null;
  let ul = null, noteEl = null;
  const disposers = [];
  const sentinel = el('div', { class: 'sheet-sentinel', 'aria-hidden': 'true' });
  const fill = () => {
    if (!ul) return;
    const upto = Math.min(shown, pks.length);
    for (; rendered < upto; rendered++) {
      const act = makeAction?.(pks[rendered]);
      if (act) disposers.push(act.dispose);
      ul.append(el('li', { class: act ? 'has-action' : '' }, authorLink(pks[rendered]), act?.node));
    }
    updateAuthors(ul);
  };
  const more = () => { if (rendered >= pks.length) return; shown += PEOPLE_PAGE; fill(); io?.unobserve(sentinel); io?.observe(sentinel); };   // ré-observer relance le test si la fin est encore visible
  const paint = () => {
    const d = source.get();
    pks = d.pks;
    if (!pks.length) { ul = null; noteEl = null; rendered = 0; body.replaceChildren(d.loading ? stateBlock('loading', 'state.loading') : el('p', { class: 'sheet-note' }, t(emptyKey))); return; }
    if (!ul) { ul = el('ul', { class: 'sheet-people' }); noteEl = el('p', { class: 'sheet-note' }); rendered = 0; body.replaceChildren(noteEl, ul, sentinel); }
    noteEl.textContent = d.note ?? ''; noteEl.hidden = !d.note;
    fill();
  };
  const dlg = openSheet({ title, opener, body, cls: 'people-window', onClose: () => { off(); stopProfiles(); io?.disconnect(); disposers.forEach((d) => d()); } });
  body.addEventListener('click', (e) => { if (e.target.closest('a')) dlg.close(); });
  if (typeof IntersectionObserver === 'function') { io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) more(); }, { root: body, rootMargin: '300px' }); io.observe(sentinel); }
  else shown = Infinity;   // sans IntersectionObserver : toute la liste d'un coup
  off = source.on(paint);
  stopProfiles = onProfiles(() => { if (dlg.isConnected && ul) updateAuthors(ul); });
  paint();
}

// Relais de messagerie privée (kind 10050) : adresses normalisées, doublons écartés
function dmRelays(ev) {
  const out = new Set();
  for (const tag of Array.isArray(ev?.tags) ? ev.tags : []) { const u = Array.isArray(tag) && tag[0] === 'relay' ? normalizeRelayUrl(tag[1]) : null; if (u) out.add(u); }
  return [...out];
}

// Fenêtre Liquid des relais du compte, en trois sections (écriture, lecture, messagerie privée), une ligne par relais :
// diode (verte connecté, rouge sinon ; grise pour la messagerie, que le client ne connecte pas) et adresse
const MAX_PROBES = 20;   // au plus 20 relais testés par ouverture de la fenêtre

// Confirmation avant de lire le flux d'un relais (connexion temporaire, rien n'est enregistré) : sous-page de la fenêtre des relais
function confirmRelayFeed(url, opener, win) {
  const go = el('button', { type: 'button', class: 'btn btn-primary' }, t('profile.relays.feed.go'));
  const cancel = el('button', { type: 'button', class: 'btn' }, t('profile.relays.feed.cancel'));
  const body = el('div', { class: 'confirm-body' },
    el('p', {}, t('profile.relays.feed.text', { url })),
    el('p', {}, t('profile.relays.feed.saved')),
    el('p', {}, t('profile.relays.feed.ip')),
    el('div', { class: 'confirm-actions' }, cancel, go));
  pushPage(win, { title: t('profile.relays.feed.title'), body, opener });
  cancel.addEventListener('click', () => popPage(win));
  go.addEventListener('click', () => {
    win.close();
    location.hash = `#/feed/relay/${encodeURIComponent(url)}`;
  });
}

function openRelays({ opener, pubkey, listOf }) {
  const body = el('div', { class: 'sheet-body' });
  let win = null;
  let dm = null, dmDone = false, closed = false;
  const probed = new Map();   // url → true (répond) | false (injoignable) ; absent = test en cours
  const probing = new Set();
  const startProbes = (urls) => {
    for (const url of urls) {
      if (probing.has(url) || probing.size >= MAX_PROBES) continue;
      probing.add(url);
      probeRelay(url).then((ok) => { probed.set(url, ok); if (!closed) paint(); });
    }
  };
  const paint = () => {
    const list = listOf();
    if (!list) { body.replaceChildren(stateBlock('loading', 'state.loading')); return; }
    const open = new Set(pool.status().filter((r) => r.state === 'open').map((r) => r.url));
    startProbes(list.filter((r) => r.read || r.write).map((r) => r.url).filter((u) => !open.has(u)));
    const section = (titleKey, rows) => el('section', { class: 'sheet-rsec' }, el('h3', { class: 'sheet-label' }, t(titleKey)),
      rows.length ? el('ul', { class: 'sheet-people sheet-relays' }, ...rows) : el('p', { class: 'sheet-note' }, t(titleKey === 'profile.relays.dm' && !dmDone ? 'state.loading' : 'profile.noRelays')));
    // état du relais : vert = répond, rouge = injoignable / refusé / sans réponse en 5 s, gris = test en cours
    const stateOf = (u) => (open.has(u) || probed.get(u) === true ? 'on' : probed.get(u) === false ? 'off' : probing.has(u) ? 'wait' : 'na');
    const row = (url, withState) => {
      const st = withState ? stateOf(url) : 'na';
      const led = el('span', { class: `rl-led rl-${st}`, ...(st === 'na' ? {} : { role: 'img', 'aria-label': t(`profile.relay.${st}`) }) });
      const kids = [led, el('span', { class: 'rl-url', title: url }, url)];
      if (st === 'on') {
        const b = el('button', { type: 'button', class: 'btn-row', title: t('profile.relays.feed.title'), 'aria-label': `${t('profile.relays.feed.title')} ${url}` }, icon('globe', 14), el('span', {}, t('profile.relays.feed.btn')));
        b.addEventListener('click', () => confirmRelayFeed(url, b, win));
        kids.push(b);
      }
      return el('li', {}, ...kids);
    };
    body.replaceChildren(
      section('profile.relays.write', list.filter((r) => r.write).map((r) => row(r.url, true))),
      section('profile.relays.read', list.filter((r) => r.read).map((r) => row(r.url, true))),
      section('profile.relays.dm', dmRelays(dm).map((u) => row(u, false))));
  };
  const sub = loadReplaceable(10050, pubkey, (ev) => { dm = ev; paint(); }, () => { dmDone = true; paint(); });
  const off = pool.onChange(paint);
  win = openSheet({ title: t('profile.relays.title'), opener, body, cls: 'people-window', onClose: () => { closed = true; off(); sub.close(); } });
  paint();
}

// Fenêtre Liquid de l'adresse Lightning : QR code, adresse, copie
function openLightning(opener, address) {
  const slot = el('div', { class: 'nc-qr' });
  const copy = el('button', { type: 'button', class: 'btn btn-primary btn-center' }, t('profile.ln.copy'));
  copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(address); toast(t('profile.copied'), { kind: 'ok' }); } catch { toast(t('profile.copyFail'), { error: true }); } });
  const body = el('div', { class: 'nc-body' }, slot, el('code', { class: 'nc-link nc-center' }, address), copy);
  openSheet({ title: t('profile.ln.title'), opener, body });
  qrSvg(`lightning:${address}`, t('profile.ln.qr')).then((svg) => slot.append(svg)).catch(() => {});   // sans bibliothèque : adresse seule
}

export function renderProfile(main, params) {
  const title = pageTitle('nav.profile');
  const session = state.get('session');
  let id = params[0];
  if (!id) {
    if (!session) {
      main.replaceChildren(title, stateBlock('empty', 'profile.none'), el('p', {}, el('a', { class: 'btn', href: '#/login' }, t('login.cta'))));
      return undefined;
    }
    id = npubEncode(session.pubkey);
  }
  if (/^(nsec|ncryptsec)1/i.test(id)) { main.replaceChildren(title, stateBlock('error', 'profile.nsecRefused')); return undefined; }

  let alive = true;
  const stops = [];
  const body = el('div', { class: 'p-page' });
  main.replaceChildren(title, body);

  (async () => {
    let pubkey;
    try {
      if (/^(npub|nprofile)1/i.test(id)) {
        const d = decode(id);
        pubkey = d.type === 'npub' ? d.data : d.data.pubkey;
      } else {
        body.replaceChildren(stateBlock('loading', 'profile.resolving'));
        ({ pubkey } = await resolveNip05(id));
      }
    } catch {
      if (alive) body.replaceChildren(stateBlock('error', 'profile.invalid'));
      return;
    }
    if (alive && HEX64.test(pubkey)) build(pubkey);
  })();

  function build(pubkey) {
    const npub = npubEncode(pubkey);
    const me = session?.pubkey;
    const head = el('section', { class: 'p-head' });
    const actions = el('div', { class: 'p-actions' });   // Suivre, Zapper, Masquer : dans l'en-tête, au-dessus de NIP-05
    const msg = el('p', { class: 'status', role: 'status' });
    const panel = el('div', { class: 'p-notes' });
    body.replaceChildren(head, msg, panel);

    // ---- en-tête : bannière, avatar + nom, identifiants, barre de statistiques, bio
    let shown = undefined, followsMe = false;
    let theirs = null, followsDone = false, theirRelays = null, relaysDone = false;
    const followers = { found: new Map(), done: false, sub: null, listeners: new Set(), draw: null };
    const fc = { count: null, tried: false };

    const notifyFollowers = () => { followers.draw ||= setTimeout(() => { followers.draw = null; followers.listeners.forEach((fn) => fn()); paintStats(); }, 200); };
    const startFollowers = () => {
      if (followers.sub || !alive) return;
      followers.sub = pool.subscribe([{ kinds: [3], '#p': [pubkey], limit: FOLLOWERS_LIMIT }], {
        closeOnEose: true, maxEvents: 300,
        onevent: (ev) => { if (ev.kind === 3 && !followers.found.has(ev.pubkey) && parseContacts(ev).includes(pubkey)) { followers.found.set(ev.pubkey, ev); notifyFollowers(); } },
        oneose: () => { followers.done = true; notifyFollowers(); },
      });
      paintStats();
    };
    stops.push(() => { followers.sub?.close(); clearTimeout(followers.draw); });

    // Texte du compteur d'abonnés : « … » pendant le chargement, « 1000+ » à partir de 1000 (COUNT),
    // « N+ » quand la recherche sur les relais s'arrête avant la fin (liste tronquée)
    const followersText = () => {
      const seen = followers.found.size, c = fc.count ?? 0;
      if (c >= COUNT_CAP) return { n: COUNT_CAP, text: `${COUNT_CAP}+` };
      if (!fc.tried || (!c && !seen && !(followers.sub && followers.done))) return { n: 2, text: '…' };
      const n = Math.max(c, seen);
      return { n, text: `${n}${seen >= FOLLOWERS_LIMIT && seen >= c ? '+' : ''}` };
    };
    // Bouton de statistique : le nombre au-dessus, le libellé dessous (deux lignes serrées, boutons de même largeur)
    const statBtn = (cls) => { const b = el('button', { type: 'button', class: `p-stat ${cls}`, 'aria-haspopup': 'dialog' }, el('span', { class: 'p-n' }), el('span', { class: 'p-l' })); return b; };
    const setStat = (b, n, label) => { b.firstChild.textContent = n; b.lastChild.textContent = label; b.setAttribute('aria-label', `${n} ${label}`); };
    const sFollows = statBtn('p-stat-follows'), sFollowers = statBtn('p-stat-followers'), sRelays = statBtn('p-stat-relays');
    const stats = el('div', { class: 'p-stats' }, sFollows, sFollowers, sRelays);
    const relayList = () => (relaysDone || theirRelays ? relayRoles(theirRelays) : null);
    function paintStats() {
      const nf = theirs ? parseContacts(theirs).length : followsDone ? 0 : null;
      setStat(sFollows, nf ?? '…', t(nf != null && nf < 2 ? 'profile.stat.follows.one' : 'profile.stat.follows'));
      const f = followersText();
      setStat(sFollowers, f.text, t(f.n < 2 ? 'profile.stat.followers.one' : 'profile.stat.followers'));
      const list = relayList();
      setStat(sRelays, list ? String(list.length) : '…', t('profile.stat.relays'));
    }
    sFollows.addEventListener('click', () => openPeople({ title: t('profile.tab.follows'), opener: sFollows, emptyKey: 'profile.noFollows', makeAction: rowAction,
      source: { get: () => ({ pks: theirs ? parseContacts(theirs) : [], loading: !followsDone && !theirs }), on: (fn) => { followsListeners.add(fn); return () => followsListeners.delete(fn); } } }));
    sFollowers.addEventListener('click', () => {
      startFollowers();
      openPeople({ title: t('profile.tab.followers'), opener: sFollowers, emptyKey: 'profile.noFollowers', makeAction: rowAction,
        source: {
          get: () => { const pks = [...followers.found.keys()]; return { pks, loading: !followers.done, note: pks.length ? t('profile.followers.note', { n: pks.length }) : null }; },
          on: (fn) => { followers.listeners.add(fn); return () => followers.listeners.delete(fn); },
        } });
    });
    sRelays.addEventListener('click', () => openRelays({ opener: sRelays, pubkey, listOf: relayList }));
    const followsListeners = new Set();

    // Une ligne « titre / valeur » ; la valeur tient sur une seule ligne (raccourcie au milieu si besoin), suivie d'icônes d'action
    const idRow = (titleKey, value, actions, ico) => el('div', { class: 'p-row' }, el('dt', {}, pill(ico, t(titleKey))), el('dd', {}, value, ...actions));   // pastille d'icône (intitulé en infobulle et pour les lecteurs d'écran) puis valeur
    const keyRow = (titleKey, full, label, ico) => {
      return idRow(titleKey, el('span', { class: 'p-val p-white', title: full }, full), [copyButton(full, label)], ico);
    };

    const paintHead = () => {
      const p = getCached(pubkey);
      const media = state.get('settings')?.loadMedia;
      const name = p?.displayName || p?.name || shortNpub(pubkey);
      const av = media && p?.picture
        ? el('img', { class: 'avatar avatar-lg', src: p.picture, alt: '', width: 72, height: 72, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
        : el('span', { class: 'avatar avatar-lg', 'aria-hidden': 'true' });
      av.addEventListener?.('error', () => av.remove());
      const over = media && p?.banner;
      const rows = [];
      if (p) {
        const n05 = typeof p.nip05 === 'string' ? p.nip05.trim() : '';
        rows.push(idRow('profile.id.nip05', nip05Line(pubkey), n05 ? [copyButton(n05.startsWith('_@') ? n05.slice(2) : n05, t('profile.copy.nip05'))] : [], 'at'));
      }
      rows.push(keyRow('profile.id.npub', npub, t('profile.copy.npub'), 'key'), keyRow('profile.id.hex', pubkey, t('profile.copy.hex'), 'hash'));
      if (p?.lud16) {
        const qr = el('button', { type: 'button', class: 'p-icon', title: t('profile.ln.title'), 'aria-label': t('profile.ln.title'), 'aria-haspopup': 'dialog' }, icon('qr', 16));
        qr.addEventListener('click', () => openLightning(qr, p.lud16));
        rows.push(idRow('profile.id.ln', el('span', { class: 'p-val p-white', title: p.lud16 }, p.lud16), [qr, copyButton(p.lud16, t('profile.copy.ln'))], 'zap'));
      }
      head.replaceChildren(
        ...(over ? [el('img', { class: 'p-banner', src: p.banner, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })] : []),
        el('div', { class: `p-id${over ? ' p-id-over' : ''}` }, el('div', { class: 'p-av' }, av, followsMe ? el('p', { class: 'follows-you' }, t('profile.followsYou')) : null), el('div', { class: 'p-who' }, el('h2', { class: 'p-name' }, name, isDeletedAccount(p) ? deletedFlag() : null))),
        actions,
        el('dl', { class: 'p-ids' }, ...rows),
        stats,
        p?.about ? el('div', { class: 'p-about' }, ...renderContent(p.about)) : el('div', { class: 'p-rule', 'aria-hidden': 'true' }));
    };
    const onProfile = () => {
      const p = getCached(pubkey);
      if (p !== shown) { shown = p; paintHead(); }
      updateAuthors(panel);
    };
    stops.push(onProfiles(onProfile));
    requestProfile(pubkey, { force: true });
    onProfile(); paintHead(); paintStats();

    // ---- modification de son propre profil : roue crantée dans la barre du haut, formulaire dans une fenêtre Liquid
    if (me && me === pubkey && getSigner()) {
      const bar = document.querySelector('.topbar');
      const gear = el('button', { type: 'button', class: 'topbar-btn topbar-gear', title: t('pe.open'), 'aria-label': t('pe.open'), 'aria-haspopup': 'dialog' }, icon('settings', 22));
      gear.addEventListener('click', () => {
        const editor = profileEditor(pubkey, { onSaved: () => {} });
        openSheet({ title: t('pe.open'), opener: gear, body: el('div', { class: 'nc-body' }, editor.node), onClose: () => editor.stop() });
      });
      bar?.append(gear);
      stops.push(() => gear.remove());
    }

    // ---- actions : suivre, zapper, masquer, modifier
    const say = (text, kind = false) => { msg.textContent = text; msg.classList.toggle('status-error', kind === true); msg.classList.toggle('status-ok', kind === 'ok'); msg.classList.toggle('status-warn', kind === 'warn'); };
    // Ta liste d'abonnements (kind 3) : chargée sur tes relais ET les relais d'amorçage ; tant que la recherche n'est pas finie,
    // aucun bouton ne publie (une liste non retrouvée serait écrasée). Partagée par le bouton du profil et ceux des listes.
    let mine = null, mineReady = false, mineRelays = 0, confirmEmpty = false, busy = false;
    const followWatchers = new Set();
    // Pastille d'action : icône SVG + libellé, largeur fixe identique pour toutes (css .p-abtn) ; pleine ou en contour selon l'état
    const setAbtn = (b, name, label, { fill = false, title = label } = {}) => {
      b.replaceChildren(icon(name, 15), el('span', {}, label));
      b.classList.toggle('p-abtn-fill', fill);
      b.title = title; b.setAttribute('aria-label', title);
    };
    const follow = el('button', { type: 'button', class: 'p-abtn', disabled: true });
    setAbtn(follow, 'userplus', t('profile.follow'), { fill: true });
    const isFollowingPk = (pk) => !!mine && parseContacts(mine).includes(pk);
    const isFollowing = () => isFollowingPk(pubkey);
    const paintFollow = () => {
      const signer = getSigner();
      if (!signer) { follow.disabled = true; setAbtn(follow, 'userplus', t('profile.follow'), { fill: true }); return; }
      const unavailable = mineReady && !mine && mineRelays === 0;
      follow.disabled = busy || (!mine && !mineReady) || unavailable;
      const on = isFollowing() && !confirmEmpty;
      const full = busy ? t('state.loading') : unavailable ? t('profile.follow.unavailable') : confirmEmpty ? t('profile.follow.confirm') : on ? t('profile.unfollow') : t('profile.follow');
      const short = busy ? '…' : confirmEmpty ? t('people.confirm') : on ? t('people.remove') : t('profile.follow');
      setAbtn(follow, on ? 'userminus' : 'userplus', short, { fill: !on, title: full });
    };
    const repaintFollow = () => { paintFollow(); followWatchers.forEach((fn) => fn()); };
    async function toggleFollow(target) {
      const signer = getSigner();
      if (!signer || busy) return;
      if (!mine && !confirmEmpty) { confirmEmpty = true; say(t('profile.follow.empty'), true); repaintFollow(); return; }
      confirmEmpty = false; busy = true; repaintFollow(); say('');
      try {
        const tpl = buildContactsTemplate(mine, isFollowingPk(target) ? 'unfollow' : 'follow', target);
        if (!tpl) { say(t('profile.follow.nochange')); return; }
        const signed = await signer.signEvent(tpl);
        const results = await pool.publish(signed);
        const ok = results.filter((r) => r.ok).length;
        if (!ok) { say(t('profile.follow.failed', { reason: results[0]?.message || 'aucun relais' }), true); return; }
        mine = signed; putEvent(signed);
        say(t('profile.follow.done', { ok, total: results.length }), 'ok');
      } catch { say(t('profile.follow.signFail'), true); }
      finally { busy = false; repaintFollow(); }
    }
    // Bouton « Suivre » / « Retirer » d'une ligne des listes (absent sur ta ligne et sans application de signature)
    const rowAction = (pk) => {
      if (!me || pk === me || !getSigner()) return null;
      const b = el('button', { type: 'button', class: 'btn-row' });
      const paint = () => {
        const unavailable = mineReady && !mine && mineRelays === 0;
        b.disabled = busy || (!mine && !mineReady) || unavailable;
        const on = isFollowingPk(pk) && !confirmEmpty;
        b.textContent = busy ? '…' : confirmEmpty ? t('people.confirm') : on ? t('people.remove') : t('profile.follow');
        b.classList.toggle('btn-row-fill', !on);
        const p = getCached(pk);
        b.setAttribute('aria-label', `${b.textContent} ${p?.displayName || p?.name || shortNpub(pk)}`);
      };
      paint();
      followWatchers.add(paint);
      b.addEventListener('click', () => toggleFollow(pk));
      return { node: b, dispose: () => followWatchers.delete(paint) };
    };
    if (me) {
      const mineSub = loadReplaceable(3, me, (ev) => { mine = ev; repaintFollow(); }, (ev, open) => { mineReady = true; mineRelays = open; repaintFollow(); });
      stops.push(() => mineSub.close());
    }
    if (me && me !== pubkey) {
      actions.append(follow);
      if (getSigner()) {
        let panel = null;
        const roundBtn = (el0, name, label) => { el0.append(icon(name, 16)); el0.title = label; el0.setAttribute('aria-label', label); return el0; };
        const zap = roundBtn(el('button', { type: 'button', class: 'p-rbtn' }), 'zap', t('profile.zap'));
        zap.addEventListener('click', () => {
          if (panel) { panel.remove(); panel = null; return; }
          panel = zapPanel({ recipient: pubkey, onClose: () => { panel = null; } });
          msg.before(panel);
        });
        const dm = roundBtn(el('a', { class: 'p-rbtn', href: `#/messages/${npubEncode(pubkey)}` }), 'mail', t('profile.message'));
        const hide = el('button', { type: 'button', class: 'p-abtn' });
        const paintHide = () => { const m = muteList().pubkeys.includes(pubkey); setAbtn(hide, m ? 'eye' : 'userban', t(m ? 'profile.unhide' : 'profile.hide'), { fill: m, title: t(m ? 'mute.unmute' : 'mute.account') }); };
        paintHide();
        stops.push(state.on('mute', paintHide));
        hide.addEventListener('click', async () => {
          hide.disabled = true;
          try { const res = await editMute([{ type: muteList().pubkeys.includes(pubkey) ? 'remove' : 'add', kind: 'pubkey', value: pubkey }]); say(res.ok ? t('lists.published', { ok: res.ok, total: res.total }) : t('lists.publish.failed', { ok: res.ok, total: res.total }), ({ ok: 'ok', warn: 'warn', error: true })[publishKind(res)]); if (res.ok) setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 400); }
          catch { say(t('compose.err.generic'), true); }
          hide.disabled = false;
        });
        actions.append(hide, zap, dm);
      }
      if (!getSigner()) actions.append(el('a', { class: 'btn', href: '#/login' }, t('profile.follow.needSigner')));
      follow.addEventListener('click', () => toggleFollow(pubkey));
    } else if (!me) actions.append(el('a', { class: 'btn', href: '#/login' }, t('login.cta')));
    paintFollow();

    // ---- abonnements de ce compte (kind 3) et relais publiés (kind 10002)
    const theirSub = loadReplaceable(3, pubkey,
      (ev) => { theirs = ev; if (me && me !== pubkey) { const f = parseContacts(ev).includes(me); if (f !== followsMe) { followsMe = f; paintHead(); } } paintStats(); followsListeners.forEach((fn) => fn()); },
      () => { followsDone = true; paintStats(); followsListeners.forEach((fn) => fn()); });
    const relaySub = loadReplaceable(10002, pubkey, (ev) => { theirRelays = ev; paintStats(); }, () => { relaysDone = true; paintStats(); });
    stops.push(() => theirSub.close(), () => relaySub.close());

    // ---- nombre d'abonnés : COUNT (NIP-45) sur les relais qui le gèrent, sinon recherche de listes de contacts (repli)
    const waitRelays = () => new Promise((resolve) => {
      const ready = () => pool.status().some((r) => r.state === 'open' && r.read && r.scope === 'account');
      if (ready()) return resolve();
      const off = pool.onChange(() => { if (ready()) { off(); clearTimeout(tm); resolve(); } });
      const tm = setTimeout(() => { off(); resolve(); }, 4000);
    });
    (async () => {
      const filter = { kinds: [3], '#p': [pubkey] };
      // tes relais (COUNT) et les relais d'amorçage (COUNT) : la plus grande valeur reçue
      const [a, b] = await Promise.all([waitRelays().then(() => pool.count([filter])).catch(() => null), lookupCount(filter).catch(() => null)]);
      if (!alive) return;
      const n = a == null && b == null ? null : Math.max(a ?? 0, b ?? 0);
      fc.count = n; fc.tried = true;
      if (!n) startFollowers();    // pas de COUNT (ou 0 : peu fiable) : on cherche les listes elles-mêmes
      paintStats();
    })();

    // profil du compte affiché : relais d'amorçage tout de suite (en plus de tes relais)
    lookupProfiles([pubkey]).then((evs) => { if (alive) evs.forEach((ev) => { acceptProfileEvent(ev); putEvent(ev); }); }).catch(() => {});

    // ---- panneaux
    const panels = {
      notes() {
        // Même affichage que le flux : carte complète (auteur, contexte de réponse), notes, reposts et articles longs
        const notes = new Map(), articles = new Map(), reposts = new Map(), cards = new Map(); const subs = [];
        let oldest = Infinity, drawTimer = null, live = true, got = false;
        const list = el('div', { class: 'notes' });
        const holder = el('div', {}, stateBlock('loading', 'state.loading'));
        const more = el('button', { type: 'button', class: 'btn' }, t('feed.more')); more.hidden = true;
        const auto = autoLoad(more, { load: () => page(false), count: () => notes.size + reposts.size, margin: saveData() ? 0 : 1500 });
        const draw = () => {
          drawTimer = null;
          if (!live) return;
          const all = [...notes.values()].map((ev) => ({ ev, at: ev.created_at, by: null, key: ev.id }));
          reposts.forEach((r, key) => { if (r) all.push({ ...r, key }); });
          all.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
          const nodes = all.map((e) => {
            let card = cards.get(e.key);
            if (!card) { card = noteCard(e.ev, { repostedBy: e.by, repostedAt: e.at, parent: true }); cards.set(e.key, card); }
            return card;
          });
          const keep = new Set(all.map((e) => e.key));
          for (const k of cards.keys()) if (!keep.has(k)) cards.delete(k);
          reconcile(list, nodes);
          updateAuthors(list);
        };
        const shown = () => { got = true; holder.replaceChildren(); auto.shown(); drawTimer ||= setTimeout(draw, 150); };
        const add = (ev) => {
          if (!live || ev.pubkey !== pubkey) return;
          if (ev.kind === 6) {   // repost : la note d'origine est vérifiée avant d'être affichée
            oldest = Math.min(oldest, ev.created_at);
            if (reposts.has(ev.id)) return;
            const inner = parseRepost(ev);
            if (!inner) return;
            reposts.set(ev.id, null);
            verifyEvent(inner).catch(() => false).then((ok) => {
              if (!live) return;
              if (!ok) { reposts.delete(ev.id); return; }
              reposts.set(ev.id, { ev: inner, by: ev.pubkey, at: ev.created_at });
              shown();
            });
            return;
          }
          if ((ev.kind !== 1 && ev.kind !== ARTICLE_KIND) || notes.has(ev.id)) return;
          if (ev.kind === ARTICLE_KIND) {   // version la plus récente d'un même article
            const key = addressKey(ev), old = articles.get(key);
            if (old && old.created_at >= ev.created_at) return;
            if (old) notes.delete(old.id);
            articles.set(key, ev);
          }
          notes.set(ev.id, ev); oldest = Math.min(oldest, ev.created_at);
          shown();
        };
        // modèle outbox : les notes d'un compte sont lues sur ses relais d'écriture, en plus des relais du compte connecté
        const page = async (first) => {
          more.disabled = true;
          if (first) auto.reset();
          const mine = pool.status().filter((r) => r.read && r.scope === 'account').map((r) => r.url);
          let urls = [];
          try { urls = [...(await planFor([pubkey], { mine })).byRelay.keys()]; } catch { /* repli : relais du compte */ }
          if (!live) return;
          const filter = [{ kinds: [1, 6, ARTICLE_KIND], authors: [pubkey], limit: PAGE, ...(first ? {} : { until: oldest - 1 }) }];
          const byRelay = new Map([...new Set([...urls, ...mine])].map((u) => [u, filter]));
          subs.push(pool.subscribe(filter, {
            closeOnEose: true, onevent: add, ...(byRelay.size ? { relayFilters: byRelay } : {}),
            oneose: () => { if (!got) holder.replaceChildren(stateBlock('empty', 'profile.noNotes')); more.disabled = false; auto.settled(); },
          }));
        };
        more.addEventListener('click', () => page(false));
        latest({ kinds: [1, ARTICLE_KIND], limit: 300 }).then((evs) => evs.filter((e) => e.pubkey === pubkey).slice(0, PAGE).forEach(add));
        page(true);
        return { node: el('div', {}, holder, list, auto.sentinel, auto.endNote, more), stop: () => { live = false; auto.destroy(); clearTimeout(drawTimer); subs.forEach((s) => s.close()); } };
      }
    };
    const notes = panels.notes();
    panel.replaceChildren(notes.node);
    updateAuthors(panel);
    stops.push(() => notes.stop());
  }

  return () => { alive = false; stops.forEach((s) => (typeof s === 'function' ? s() : s.close?.())); };
}
