// Structure de l'application construite AVANT le reste du code : barre du haut, bouton « + », icônes de la barre de navigation.
// Ce module n'importe presque rien (seulement les icônes) : il s'exécute dès le premier affichage, sans attendre les ~120 fichiers de
// l'application. Les gestionnaires définitifs sont posés plus tard par shell.js ; un tap reçu entre-temps est mis en attente et rejoué.
import { icon } from './icons.js';

const NAV_ICONS = { login: 'user', feed: 'home', bookmarks: 'bookmark', search: 'search', notifications: 'bell', messages: 'mail', profile: 'user', settings: 'settings' };
const OPEN_ROUTES = new Set(['login']);   // accessibles sans compte (comme dans main.js)

let frame = null;
let pending = null;

function readSession() {
  try {
    const s = JSON.parse(localStorage.getItem('nostr-client:session'));
    return s && typeof s.pubkey === 'string' ? s : null;
  } catch { return null; }
}

function make(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
  node.append(...kids.filter(Boolean));
  return node;
}

export function buildFrame() {
  if (frame) return frame;
  const s = readSession();
  const label = document.documentElement.lang === 'en' ? { menu: 'Menu', settings: 'Settings', post: 'New note' } : { menu: 'Menu', settings: 'Réglages', post: 'Nouvelle note' };

  const avatar = make('span', { class: 'avatar', 'aria-hidden': 'true' });
  const open = make('button', { type: 'button', class: 'topbar-avatar', 'aria-haspopup': 'dialog', 'aria-label': label.menu }, avatar);
  const gear = make('button', { type: 'button', class: 'topbar-btn topbar-gear', 'aria-haspopup': 'dialog', 'aria-label': label.settings }, icon('settings', 22));
  open.hidden = !s;
  gear.hidden = !!s;
  const bar = make('header', { class: 'topbar' }, open, make('span', { class: 'topbar-title', 'aria-hidden': 'true' }), gear);
  document.body.insertBefore(bar, document.querySelector('.app'));

  // Barre du bas : icônes, éléments visibles selon le compte, classes du corps (comme refresh() de shell.js et syncNav() de main.js)
  const nav = document.getElementById('nav');
  document.body.classList.toggle('has-sidebar', !!s);
  document.body.classList.toggle('signed-out', !s);
  document.querySelectorAll('#nav a[data-route]').forEach((a) => {
    const slot = a.querySelector('.nav-icon');
    if (slot && !slot.firstChild) slot.append(icon(NAV_ICONS[a.dataset.route] ?? 'home', 22));
    const r = a.dataset.route;
    a.parentElement.hidden = r === 'login' ? !!s : !s && !OPEN_ROUTES.has(r);
  });

  // Bouton « + » : visible d'emblée si un compte est mémorisé (sauf signeur distant, dont le signeur est reconstruit plus tard)
  const fab = make('button', { type: 'button', class: 'fab', 'aria-haspopup': 'dialog', 'aria-label': label.post, title: label.post }, icon('plus', 26));
  fab.hidden = !(s && s.method !== 'nip46');
  document.body.append(fab);

  const sync = () => {
    document.documentElement.style.setProperty('--topbar-h', `${Math.round(bar.getBoundingClientRect().height)}px`);
    if (nav) document.documentElement.style.setProperty('--nav-h', `${Math.round(nav.getBoundingClientRect().height)}px`);
  };
  sync();

  // Avant que l'application soit prête : un tap n'est pas perdu, il est gardé puis rejoué
  document.addEventListener('click', (e) => {
    if (window.__shellReady) return;
    const target = e.target.closest?.('.topbar-avatar, .topbar-gear, .fab');
    if (!target) {
      if (e.target.closest?.('#nav a[data-route]')) window.__navEarly = true;   // la page choisie est conservée au démarrage
      return;
    }
    e.preventDefault();
    if (pending) pending.classList.remove('is-pending');
    pending = target;
    target.classList.add('is-pending');
  }, true);

  frame = { bar, open, gear, avatar, fab };
  return frame;
}

// Appelé par shell.js quand les gestionnaires définitifs sont posés : rejoue le dernier tap reçu entre-temps
export function frameReady() {
  window.__shellReady = true;
  const p = pending;
  pending = null;
  if (p) { p.classList.remove('is-pending'); if (p.isConnected && !p.hidden) p.click(); }
}
