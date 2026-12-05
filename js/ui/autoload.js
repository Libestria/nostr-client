import { t } from '../i18n.js';
import { el, scroller } from './common.js';

// Chargement automatique de la page suivante d'une liste de notes : un repère placé sous la liste déclenche la demande
// quand il se trouve à moins de `margin` px de l'écran (environ deux écrans), une page à la fois.
// Le bouton « Afficher plus » reste caché ; il ne réapparaît que si le navigateur ne sait pas observer le défilement.
export function autoLoad(button, { load, count, margin = 1500, hold = null }) {
  const sentinel = el('div', { class: 'auto-sentinel', 'aria-hidden': 'true' });
  const endNote = el('p', { class: 'feed-end', hidden: true }, t('feed.end'));
  const supported = typeof IntersectionObserver === 'function';
  let io = null, before = null, ended = false;

  // nouvelle observation : relance si le repère est encore proche une fois les notes reçues affichées (le dessin de la liste est différé de 150 ms)
  let timer = null;
  const check = () => { clearTimeout(timer); timer = setTimeout(() => { if (io) { io.unobserve(sentinel); io.observe(sentinel); } }, 350); };
  const fire = (entries) => {
    if (ended || button.disabled || document.hidden || count() === 0 || hold?.() || !entries.some((e) => e.isIntersecting)) return;
    before = count();
    load();
  };
  if (supported) {
    io = new IntersectionObserver(fire, { root: scroller(), rootMargin: `0px 0px ${margin}px 0px` });
    io.observe(sentinel);
  }
  const onVisible = () => { if (!document.hidden) check(); };
  document.addEventListener('visibilitychange', onVisible);

  return {
    sentinel, endNote,
    // des notes sont affichées : le bouton n'apparaît que sans observateur
    shown() { if (!supported && !ended) button.hidden = false; },
    // une page vient de répondre : aucune note de plus = fin du flux
    settled() {
      if (before !== null && count() === before) { ended = true; endNote.hidden = false; button.hidden = true; }
      before = null;
      check();
    },
    recheck: check,                                                  // la liste vient d'être entièrement construite : nouvelle observation
    cancel() { before = null; },                                   // demande abandonnée (rien à interroger pour l'instant)
    reset() { ended = false; before = null; endNote.hidden = true; check(); },   // rechargement complet
    destroy() { clearTimeout(timer); io?.disconnect(); document.removeEventListener('visibilitychange', onVisible); },
  };
}
