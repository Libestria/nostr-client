import { t } from '../i18n.js';
import { el } from './common.js';
import { icon } from './icons.js';
import { hasInAppHistory } from '../nav.js';

// Bouton « Retour » flottant, commun à toutes les pages : page précédente de l'application, ou `fallback` s'il n'y en a pas.
// Renvoie [bouton, espace] : l'espace garde la première note sous le bouton ; à placer en tête de la page.
export function backNodes(fallback) {
  const back = el('button', { type: 'button', class: 'page-back' }, icon('back', 16), el('span', {}, t('page.back')));
  back.addEventListener('click', () => {
    if (!hasInAppHistory()) { location.hash = fallback; return; }
    const before = location.hash;
    history.back();
    setTimeout(() => { if (location.hash === before) location.hash = fallback; }, 250);   // plus d'historique : repli
  });
  return [back, el('div', { class: 'page-gap', 'aria-hidden': 'true' })];
}
