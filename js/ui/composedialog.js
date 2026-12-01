// Fenêtre de composition d'une note (bouton « + » et « Citer la note »).
import { t } from '../i18n.js';
import { state } from '../state.js';
import { el, returnFocus, closeButton } from './common.js';
import { composer, errorKey } from './composer.js';
import { toast } from './toast.js';
import { avatarNode, noteCard } from './note.js';
import { icon } from './icons.js';

// quote : { id, text, label? } pour citer une note (ou un média : label = clé du titre) ; opener : élément à refocaliser à la fermeture
export function openCompose({ quote = null, opener = null } = {}) {
  const title = el('h2', { id: 'compose-title' }, t(quote?.label ?? (quote ? 'note.quote' : 'shell.newPost')));
  const dlg = el('dialog', { class: 'compose-dialog', 'aria-labelledby': title.id });
  const close = closeButton(t('zap.close'));
  close.addEventListener('click', () => dlg.close());
  const form = composer({ quote, onSent: () => dlg.close() });
  const publish = el('button', { type: 'submit', class: 'btn btn-primary', form: form.id }, t('compose.send'));
  const me = state.get('session')?.pubkey;
  // Aperçu : la note telle qu'elle apparaîtra dans le fil, construite avec le même rendu (rien n'est signé ni envoyé)
  const previewBtn = el('button', { type: 'button', class: 'btn' }, t('compose.preview'));
  const mediaBtn = el('button', { type: 'button', class: 'btn compose-media', 'aria-label': t('media.add') }, icon('imageplus', 18), el('span', {}, t('media.add.short')));
  mediaBtn.addEventListener('click', () => form.openPicker());
  form.onBusy = (b) => { mediaBtn.disabled = b; publish.disabled = b; previewBtn.disabled = b; };
  const row = el('div', { class: 'compose-row' }, me ? avatarNode(me) : null, form);
  const view = el('div', { class: 'compose-preview', hidden: '', inert: '' });   // aperçu purement visuel : aucun clic, lien ni bouton
  const scroll = el('div', { class: 'sheet-scroll' }, row, view);
  let previewing = false;
  previewBtn.addEventListener('click', () => {
    if (previewing) {
      previewing = false; view.hidden = true; row.hidden = false; previewBtn.textContent = t('compose.preview');
      dlg.querySelector('textarea')?.focus(); return;
    }
    let tpl;
    try { tpl = form.buildPreview(); } catch (err) { toast(t(errorKey(err)), { kind: 'error' }); return; }
    view.replaceChildren(noteCard({ ...tpl, pubkey: me ?? '0'.repeat(64), id: '0'.repeat(64), sig: '' }, { preview: true, force: true, actions: false }));
    previewing = true; row.hidden = true; view.hidden = false; previewBtn.textContent = t('compose.edit'); scroll.scrollTop = 0;
  });
  dlg.append(el('div', { class: 'sd-head sheet-subhead' }, el('span', { class: 'sheet-back-gap', 'aria-hidden': 'true' }), title, close),
    el('div', { class: 'compose-bar' }, el('div', { class: 'compose-tools' }, previewBtn, mediaBtn), publish), scroll,
    el('div', { class: 'compose-foot' }, form.countNode));
  dlg.addEventListener('close', () => { dlg.remove(); returnFocus(opener); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute('open', '');
  dlg.querySelector('textarea')?.focus();
}
