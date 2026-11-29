// Fenêtre Liquid de choix d'une réaction (NIP-25) : les emojis les plus courants sur Nostr.
// Le ❤️ envoie le « + » classique, compris par tous les clients ; les autres envoient l'emoji lui-même.
import { t } from '../i18n.js';
import { el } from './common.js';
import { openSheet } from './listwindow.js';

export const REACTION_EMOJIS = [
  '❤️', '🧡', '💜', '💛', '💙', '🫶', '🙏', '🤝',
  '👍', '🤙', '👏', '🙌', '💪', '🫡', '🫂', '✅',
  '⚡', '🟠', '🚀', '🔥', '💯', '🎉', '🍻', '☕',
  '😂', '🤣', '😆', '😅', '😍', '🥰', '😎', '🤩',
  '😮', '🤯', '🤔', '👀', '😢', '🥹', '🤗', '🫠',
];

// onPick(symbole) : '+' pour le cœur, sinon l'emoji ; la fenêtre se ferme avant l'appel.
export function openReactionPicker(opener, onPick) {
  let dlg = null;
  const grid = el('div', { class: 'emoji-grid', role: 'group', 'aria-label': t('react.title') });
  REACTION_EMOJIS.forEach((e, i) => {
    const b = el('button', { type: 'button', class: 'emoji-btn', 'aria-label': t(i === 0 ? 'note.like' : 'react.with', { e }), title: i === 0 ? t('note.like') : e }, e);
    b.addEventListener('click', () => { const sym = i === 0 ? '+' : e; dlg.close(); onPick(sym); });
    grid.append(b);
  });
  dlg = openSheet({ title: t('react.title'), body: grid, opener, cls: 'react-window' });
  return dlg;
}
