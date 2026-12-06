import { state } from './state.js';
import { setLang, applyI18n, t } from './i18n.js';
import { loadSettings } from './storage/settings.js';
import { stateBlock, scrollToTop, scroller, scrollTopNow } from './ui/common.js';
import { renderFeed, placeholder } from './ui/feed.js';
import { renderProfile } from './ui/profile.js';
import { noteNavigation } from './nav.js';
import { renderThread } from './ui/thread.js';
import { openSettings } from './ui/settingswin.js';
import { renderLogin } from './ui/login.js';
import { loadSession } from './storage/session.js';
import { restoreRemoteSession, rememberReturnTo, getSigner } from './auth.js';
import { pool } from './relays/pool.js';
import { putEvent, prune } from './storage/db.js';
import { loadAccountLists, resetAccount } from './account.js';
import { initMediaSync } from './mediasync.js';
import { renderGate } from './ui/gate.js';
import { renderDms } from './ui/dms.js';
import { initDms } from './dms.js';
import { initWallet } from './wallet.js';
import { initMute } from './mute.js';
import { initBookmarks } from './bookmarks.js';
import { initShell } from './ui/shell.js';
import { initToast, toast } from './ui/toast.js';
import { initSheetAnim } from './ui/sheetanim.js';
import { renderBookmarks } from './ui/bookmarks.js';
import { initNotifications } from './notifications.js';
import { initQueue } from './queue.js';
import { renderNotifications } from './ui/notifications.js';
import { renderSearch } from './ui/search.js';
import { unreadTotal } from './dms.js';

const routes = {
  feed: renderFeed,
  search: renderSearch,
  notifications: renderNotifications,
  messages: renderDms,
  profile: renderProfile,
  note: renderThread,
  bookmarks: renderBookmarks,
  // Les réglages sont une fenêtre Liquid : une adresse #/settings… ouvre la page d'accueil, remplace l'adresse, puis ouvre la fenêtre
  settings: async (m, params) => {
    history.replaceState(null, '', location.pathname + location.search);   // adresse par défaut : le fil
    const done = await renderFeed(m, []);
    openSettings(params);
    return done;
  },
  login: renderLogin,
};

const main = document.getElementById('view');
let renderId = 0;
let currentLang = null;
let cleanup = null;
const OPEN_ROUTES = new Set(['login']);   // accessibles sans compte

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map((p) => {
    try { return decodeURIComponent(p); } catch { return p; }
  });
  return { name: parts[0] || 'feed', params: parts.slice(1) };
}

// Mémoire de navigation.
// 1) Pages gardées en vie (flux, favoris) : en les quittant, leur contenu est mis de côté tel quel (sans fermer leurs abonnements) ;
//    au retour il est remis en place aussitôt, à la même position. Au plus KEEP_MAX pages, pendant KEEP_MS ; tout est jeté si le compte,
//    la langue ou l'état des listes changent.
// 2) Position de défilement des autres pages : retrouvée au retour (sauf fil de discussion, qui garde son ancre).
const KEEP = new Set(['feed', 'bookmarks']);
const KEEP_MAX = 3, KEEP_MS = 5 * 60 * 1000;
const kept = new Map();      // clé -> { frag, cleanup, scroll, bar, title, lang, pk, timer }
const scrolls = new Map();   // clé -> position (pages reconstruites)
let shown = null;            // page affichée : { key, name, cleanup }
const keyOf = (name, params) => [name, ...params].join('/');

function dropKept(key = null) {
  for (const [k, e] of [...kept]) {
    if (key !== null && k !== key) continue;
    clearTimeout(e.timer);
    kept.delete(k);
    try { e.cleanup?.(); } catch (err) { console.error(err); }
  }
}

function stash(page, scroll) {
  const bar = document.querySelector('.topbar-title');
  const frag = document.createDocumentFragment();
  frag.append(...main.childNodes);
  dropKept(page.key);
  const entry = {
    frag, cleanup: page.cleanup, scroll, title: document.title,
    bar: bar ? { nodes: [...bar.childNodes], cls: bar.className, aria: bar.getAttribute('aria-hidden') } : null,
    lang: currentLang, pk: state.get('session')?.pubkey ?? null,
    timer: setTimeout(() => dropKept(page.key), KEEP_MS),
  };
  kept.set(page.key, entry);
  while (kept.size > KEEP_MAX) dropKept(kept.keys().next().value);
}

function restoreBar(b) {
  const bar = document.querySelector('.topbar-title');
  if (!bar || !b) return;
  bar.replaceChildren(...b.nodes);
  bar.className = b.cls;
  if (b.aria === null) bar.removeAttribute('aria-hidden'); else bar.setAttribute('aria-hidden', b.aria);
}

// Remet le défilement : tout de suite, puis tant que la page grandit (contenu qui arrive), sans jamais contrarier un geste de l'utilisateur
function restoreScroll(top, id, done = null) {
  const box = scroller();
  const set = () => { if (box) box.scrollTop = top; else window.scrollTo(0, top); };
  set();
  if (top < 40) { done?.(); return; }
  let n = 0, last = null;
  const tick = () => {
    if (id !== renderId) return;
    const now = box ? box.scrollTop : window.scrollY;
    if (n++ > 150 || (last !== null && Math.abs(now - last) > 2)) { done?.(); return; }   // 2,5 s au plus, ou l'utilisateur a bougé
    if (Math.abs(now - top) > 2) set();
    last = box ? box.scrollTop : window.scrollY;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function render(focus = false) {
  const id = ++renderId;
  const { name, params } = parseHash();
  const key = keyOf(name, params);
  const pos = scrollTopNow();
  // Page quittée : mise de côté (flux, favoris) ou fermée ; sa position est mémorisée
  const leaving = shown; shown = null;
  if (!focus) dropKept();   // rafraîchissement (compte, langue, listes) : rien n'est réutilisé
  if (leaving) {
    if (leaving.name !== 'note') scrolls.set(leaving.key, pos);
    if (scrolls.size > 40) scrolls.delete(scrolls.keys().next().value);
    if (focus && KEEP.has(leaving.name) && typeof leaving.cleanup === 'function' && state.get('lists').status === 'ready' && leaving.key !== key) { stash(leaving, pos); cleanup = null; }
    else if (cleanup) { cleanup(); cleanup = null; }
  } else if (cleanup) { cleanup(); cleanup = null; }
  const view = Object.hasOwn(routes, name) ? routes[name] : null;
  const hit = focus && view && KEEP.has(name) ? kept.get(key) : null;
  main.style.minHeight = '';
  const back = focus && name !== 'note' ? (scrolls.get(key) ?? 0) : 0;   // position mémorisée d'une page reconstruite
  if (focus && !hit && !(back > 40)) scrollToTop(false);   // ouverture d'une page : on part du haut
  if (view && !OPEN_ROUTES.has(name) && !state.get('session')) {
    rememberReturnTo(location.hash || '#/feed');
    location.hash = '#/login';   // déclenche un nouveau rendu
    return;
  }
  document.querySelectorAll('#nav a').forEach((a) => {
    if (a.dataset.route === name) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = `${t(view ? `nav.${name}` : 'state.notFound')} – Nostr`;
  document.body.dataset.route = name;
  const gated = view && !OPEN_ROUTES.has(name) && state.get('lists').status !== 'ready';
  const fresh = hit && !gated && hit.lang === currentLang && hit.pk === (state.get('session')?.pubkey ?? null);
  if (hit && !fresh) dropKept(key);
  if (fresh) {
    // Retour sur une page gardée : le contenu revient tel quel, à la même position
    kept.delete(key); clearTimeout(hit.timer);
    main.replaceChildren(hit.frag);
    document.dispatchEvent(new Event('page:restored'));
    restoreBar(hit.bar);
    document.title = hit.title;
    cleanup = hit.cleanup;
    shown = { key, name, cleanup };
    restoreScroll(hit.scroll, id);
  } else {
    // La page garde sa hauteur pendant le chargement : sinon le navigateur la remonte tout en haut avant que la position ne soit rétablie
    if (back > 40) main.style.minHeight = `${back + innerHeight}px`;
    main.classList.remove('page-in'); void main.offsetWidth; main.classList.add('page-in');   // fondu court à l'arrivée de la page
    if (!gated) main.replaceChildren(stateBlock('loading', 'state.loading'));   // en phase de connexion, la page reste vide : le message est dans la fenêtre du bas
    try {
      if (!view) main.replaceChildren(stateBlock('error', 'state.notFound'));
      else {
        const done = gated ? renderGate(main, name) : await view(main, params);
        if (typeof done === 'function') { if (id === renderId) cleanup = done; else done(); }
        if (id === renderId && !gated) shown = { key, name, cleanup: typeof done === 'function' ? done : null };
      }
    } catch (err) {
      console.error(err);
      if (id === renderId) main.replaceChildren(stateBlock('error', 'state.error'));
    }
    if (id === renderId) {
      if (focus && name !== 'note') {
        if (back > 40) restoreScroll(back, id, () => { if (id === renderId) main.style.minHeight = ''; });
        else scrollToTop(false);
      }
    }
  }
  if (id === renderId && focus) main.focus({ preventScroll: true });
  // Connexion réussie : le message vert vient en dernier, quand les relais sont connus et la page affichée
  if (id === renderId && state.get('connectedNotice')) {
    const st = state.get('lists').status;
    if (st === 'ready' && !gated) {
      const method = state.get('connectedNotice');
      state.set('connectedNotice', null);
      // « Chargement… » reste affiché 0,8 s, puis le message vert prend sa place (5 s)
      toast(t('state.loading'), { kind: 'info' });
      setTimeout(() => toast(t(`login.connected.${method}`), { kind: 'ok' }), 800);
    }
    else if (st === 'error' || st === 'empty') state.set('connectedNotice', null);
  }
  if (id === renderId) document.dispatchEvent(new Event('app:rendered'));   // la page est prête (le menu des réglages attend ce signal pour confirmer un changement de langue)
}

function applyTheme(theme) {
  if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = theme;
}

// Navigation : sans compte, seules la connexion et les réglages sont proposées.
function syncNav() {
  const connected = !!state.get('session');
  document.querySelectorAll('#nav a[data-route]').forEach((a) => {
    const r = a.dataset.route;
    a.parentElement.hidden = r === 'login' ? connected : !connected && !OPEN_ROUTES.has(r);
  });
}

async function applyLang(lang) {
  currentLang = lang;
  try { await setLang(lang); } catch (err) { console.error(err); }
  applyI18n();
}

async function boot() {
  window.__nostrBooted = true;   // lu par boot-check.js
  const settings = loadSettings();
  state.set('settings', settings);
  state.set('session', loadSession());
  restoreRemoteSession();
  pool.onVerified = putEvent;
  pool.signer = (tpl) => getSigner()?.signEvent(tpl) ?? null;   // NIP-42 : seulement si un relais exige l'authentification
  // Reprise (onglet de nouveau visible, réseau revenu) : reconnexion immédiate, sans attendre le délai de reprise
  const resume = () => { if (document.visibilityState === 'visible') pool.reconnectAll(); };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('online', resume);
  setTimeout(() => prune(), 5000);
  applyTheme(settings.theme);
  await applyLang(settings.lang);
  initShell();   // la coque (avatar, menu latéral, barre du bas, « + ») passe avant tout le reste : elle doit répondre dès l'ouverture

  state.on('settings', async (s) => {
    applyTheme(s.theme);
    if (s.lang !== currentLang) { await applyLang(s.lang); render(); }
  });

  // Compte : à chaque changement, listes de relais du compte (cache, puis découverte)
  const onSession = (s, fresh) => {
    syncNav();
    resetAccount();
    if (s) loadAccountLists(s.pubkey);
  };
  state.on('session', (s) => { onSession(s, true); render(); });
  let lastStatus = state.get('lists').status;
  state.on('lists', (l) => {
    if (l.status === lastStatus) return;
    lastStatus = l.status;
    if (!OPEN_ROUTES.has(parseHash().name)) render();   // la page affichée dépend de l'état des listes
  });
  initDms();
  initWallet();
  initMute();
  initBookmarks();
  initMediaSync();
  initToast();
  initSheetAnim();
  initNotifications();
  initQueue();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(() => {});
    // Une nouvelle version vient de s'installer (les fichiers viennent du cache de l'appareil) : proposer de recharger
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) toast(t('sw.updated'), 'info'); });
  }
  const badges = () => {
    const set = (route, n) => { const a = document.querySelector(`#nav a[data-route="${route}"]`); if (!a) return; if (n > 0) { a.dataset.count = n > 99 ? '99+' : String(n); a.setAttribute('aria-label', `${t(`nav.${route}`)} (${a.dataset.count})`); } else { delete a.dataset.count; a.removeAttribute('aria-label'); } };
    set('notifications', state.get('notif').unread); set('messages', unreadTotal());
  };
  state.on('notif', badges); state.on('dm', badges); state.on('session', badges);
  const first = state.get('session');
  syncNav();
  if (first) loadAccountLists(first.pubkey);

  const offline = document.getElementById('offline');
  const syncOnline = () => { state.set('online', navigator.onLine); offline.hidden = navigator.onLine; };
  addEventListener('online', () => { syncOnline(); pool.reconnectAll(); });
  addEventListener('offline', syncOnline);
  syncOnline();

  document.getElementById('skip').addEventListener('click', () => main.focus());
  // Changement de page : les fenêtres Liquid ouvertes se ferment (sauf la composition d'une note), la page s'ouvre en haut
  // Un lien vers les réglages (menu, accueil…) ouvre la fenêtre sans changer de page
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest?.('a[href^="#/settings"]');
    if (!a) return;
    e.preventDefault();
    const path = a.getAttribute('href').replace(/^#\/settings\/?/, '').split('/').filter(Boolean);
    document.querySelectorAll('dialog[open]:not(.compose-dialog)').forEach((d) => d.close?.());
    if (!state.get('session')) { location.hash = '#/login'; return; }
    openSettings(path, a.isConnected ? a : null);
  });
  addEventListener('hashchange', () => { document.querySelectorAll('dialog[open]:not(.compose-dialog)').forEach((d) => d.close?.()); noteNavigation(); render(true); });
  // Toujours ouvrir l'adresse par défaut (le fil) : la page restaurée par le navigateur ou un ancien #… n'est pas conservée
  if (location.hash && !window.__navEarly) history.replaceState(null, '', location.pathname + location.search);   // sauf si l'utilisateur a déjà touché la barre de navigation pendant le chargement
  render();
}

boot();
