// Liste de choix de l'application (remplace <select>) : même rendu et même fonctionnement sur tous les appareils et navigateurs.
// Un bouton affiche le choix actuel ; il ouvre une page de la fenêtre où il se trouve (pushPage), avec une coche sur le choix actuel.
// Il se comporte comme un <select> pour le code appelant : propriétés `value` et `disabled`, événement « change ».
import { t } from '../i18n.js';
import { el } from './common.js';
import { icon } from './icons.js';
import { pushPage, popPage } from './sheetnav.js';

// Liste des choix avec coche sur le choix actuel ; onPick(valeur) à l'appui (réutilisée par le menu des réglages sans compte)
export function choiceList(choices, current, onPick) {
  const list = el('ul', { class: 'drawer-list nm-list choice-list', role: 'listbox' });
  for (const [value, textKey] of choices) {
    const on = value === current;
    const o = el('button', { type: 'button', role: 'option', 'aria-selected': String(on), ...(on ? { 'aria-current': 'true' } : {}) },
      el('span', {}, t(textKey)), on ? el('span', { class: 'nm-check', 'aria-hidden': 'true' }, icon('check', 18)) : null);
    o.addEventListener('click', () => onPick(value));
    list.append(el('li', {}, o));
  }
  return list;
}

// choices : [[valeur, clé de texte]] ; placeholderKey : texte affiché tant que la valeur est vide (valeur '' sans choix correspondant)
export function choice({ id = null, choices, value = '', placeholderKey = null, label = '', title = null, cls = '' }) {
  let current = value;
  const text = el('span', { class: 'choice-text' });
  const btn = el('button', { type: 'button', class: `choice-btn ${cls}`.trim(), 'aria-haspopup': 'dialog', ...(id ? { id } : {}), ...(label ? { 'aria-label': label } : {}) },
    text, el('span', { class: 'choice-chev', 'aria-hidden': 'true' }, icon('chevron', 18)));
  const paint = () => {
    const hit = choices.find((c) => c[0] === current);
    text.textContent = hit ? t(hit[1]) : placeholderKey ? t(placeholderKey) : '';
    text.classList.toggle('is-placeholder', !hit);
  };
  paint();
  Object.defineProperty(btn, 'value', { get: () => current, set: (v) => { current = v; paint(); }, configurable: true });
  btn.addEventListener('click', () => {
    const dlg = btn.closest('dialog');
    if (!dlg || btn.disabled) return;
    const body = choiceList(choices, current, (v) => {
      const changed = v !== current;
      current = v; paint();
      popPage(dlg);
      if (changed) btn.dispatchEvent(new Event('change', { bubbles: true }));
    });
    pushPage(dlg, { title: title || btn.getAttribute('aria-label') || text.textContent, body, opener: btn });
  });
  return btn;
}
