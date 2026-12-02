// Feuille de rédaction d'une note (bouton « + », « Citer la note », « Publier le média »). Forme propre : elle occupe la zone visible (clavier compris),
// en-tête d'une ligne sans titre, pied flottant (Média + compteur) posé au-dessus du clavier.
import { t } from '../i18n.js';
import { state } from '../state.js';
import { el, returnFocus, closeButton } from './common.js';
import { composer, errorKey } from './composer.js';
import { toast } from './toast.js';
import { avatarNode, noteCard, updateAuthors } from './note.js';
import { onProfiles, requestProfile } from '../profiles.js';
import { npubEncode } from '../nostr/nip19.js';
import { icon } from './icons.js';

// quote : { id, text } pour citer une note ou un média (le titre de la fenêtre reste toujours « Nouvelle note ») ; reply : note à laquelle on répond ;
// onPublished(res) : après une publication réussie ; opener : élément à refocaliser à la fermeture
export function openCompose({ quote = null, reply = null, opener = null, onPublished = null } = {}) {
  const dlg = el('dialog', { class: 'compose-dialog compose-sheet', 'aria-label': t(reply ? 'note.reply' : 'shell.newPost') });   // le titre reste pour les lecteurs d'écran, pas à l'écran
  const closeX = closeButton(t('zap.close'));
  closeX.addEventListener('click', () => dlg.close());
  const backBtn = el('button', { type: 'button', class: 'sheet-x sheet-back', 'aria-label': t('compose.edit'), hidden: '' }, icon('back', 18));
  const form = composer({ quote, reply, onPublished, onSent: () => dlg.close() });
  const publish = el('button', { type: 'submit', class: 'btn btn-primary', form: form.id }, icon(reply ? 'reply' : 'broadcast', 16), el('span', {}, t(reply ? 'compose.reply.send' : 'compose.send')));
  const me = state.get('session')?.pubkey;
  // Aperçu : la note telle qu'elle apparaîtra dans le fil, construite avec le même rendu (rien n'est signé ni envoyé)
  const previewBtn = el('button', { type: 'button', class: 'btn' }, icon('eye', 16), el('span', {}, t('compose.preview')));
  const mediaBtn = el('button', { type: 'button', class: 'btn btn-primary compose-media', 'aria-label': t('media.add') }, icon('imageplus', 18), el('span', {}, t('media.add.short')));
  mediaBtn.addEventListener('click', () => form.openPicker());
  form.onBusy = (b) => { mediaBtn.disabled = b; publish.disabled = b; previewBtn.disabled = b; };
  const row = el('div', { class: 'compose-row' }, me ? avatarNode(me) : null, form);
  // Réponse : la note parente s'affiche en ligne compacte du fil (même rendu), reliée par un trait à la zone de saisie ; purement visuelle (inerte)
  let parentBox = null, measureParent = () => {};
  if (reply) {
    requestProfile(reply.pubkey);
    const body = el('div', { class: 'compose-parent-body', inert: '' });
    const parentRow = noteCard(reply, { nested: { row: true }, force: true });
    parentRow.classList.add('link-next');
    body.append(parentRow);
    const more = el('button', { type: 'button', class: 'btn btn-small compose-parent-more' }, t('compose.parent.more'));
    const foot = el('div', { class: 'compose-parent-foot', hidden: '' }, more);
    parentBox = el('div', { class: 'compose-parent is-clamped' }, body, foot);
    measureParent = () => {
      const clamped = parentBox.classList.contains('is-clamped');
      if (clamped) foot.hidden = body.scrollHeight <= body.clientHeight + 1;
    };
    more.addEventListener('click', () => { const on = parentBox.classList.toggle('is-clamped'); more.textContent = t(on ? 'compose.parent.more' : 'compose.parent.less'); foot.hidden = false; });
    row.classList.add('link-prev');
    const who = el('span', { class: 'mention', 'data-pk': reply.pubkey }, '@');
    form.insertBefore(el('p', { class: 'reply-to' }, `${t('compose.reply.to')} `, who), form.querySelector('textarea'));
    const stop = onProfiles(() => { updateAuthors(dlg); measureParent(); });
    dlg.addEventListener('close', stop, { once: true });
    updateAuthors(row); updateAuthors(body);
  }
  const view = el('div', { class: 'compose-preview', hidden: '', inert: '' });   // aperçu purement visuel : aucun clic, lien ni bouton
  const area = form.querySelector('textarea');
  const grow = () => { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px`; };   // le champ suit son texte : c'est toute la zone qui défile
  // En-tête d'une ligne (croix à gauche ; Aperçu et Publier à droite) et pied flottant : collants dans la zone défilante
  const heading = el('h2', { class: 'cs-title', hidden: '' }, t('compose.preview'));
  const bar = el('div', { class: 'compose-bar' }, el('div', { class: 'cs-left' }, closeX, backBtn), heading, el('div', { class: 'cs-right' }, previewBtn, publish));
  const foot = el('div', { class: 'compose-foot' }, mediaBtn, form.countNode);
  const dock = el('div', { class: 'compose-dock' }, form.mentionList, foot);   // suggestions de comptes au-dessus de la pilule
  const scroll = el('div', { class: 'sheet-scroll compose-scroll' }, bar, el('div', { class: 'compose-content' }, parentBox, row, view), dock);
  // L'en-tête ne prend un fond (verre dépoli) que lorsque du contenu passe dessous
  const paintStuck = () => bar.classList.toggle('is-stuck', scroll.scrollTop > 1);
  const refit = () => { grow(); paintStuck(); measureParent(); };
  // Clavier : sur iPhone il se pose par-dessus la page ; la feuille suit la zone réellement visible (hauteur et décalage)
  const vv = window.visualViewport;
  const fit = () => {
    if (!vv) return;
    dlg.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
    dlg.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
  };
  const onView = () => { fit(); refit(); };
  area.addEventListener('input', refit);
  scroll.addEventListener('scroll', paintStuck, { passive: true });
  window.addEventListener('resize', refit);
  vv?.addEventListener('resize', onView);
  vv?.addEventListener('scroll', onView);
  let previewing = false;
  const setPreview = (on) => {
    previewing = on;
    row.hidden = on; view.hidden = !on; dock.hidden = on; if (parentBox) parentBox.hidden = false;
    closeX.hidden = on; backBtn.hidden = !on; heading.hidden = !on; previewBtn.hidden = on;
  };
  const edit = () => { setPreview(false); refit(); area.focus(); };
  backBtn.addEventListener('click', edit);
  previewBtn.addEventListener('click', () => {
    if (previewing) { edit(); return; }
    let tpl;
    try { tpl = form.buildPreview(); } catch (err) { toast(t(errorKey(err)), { kind: 'error' }); return; }
    view.replaceChildren(noteCard({ ...tpl, pubkey: me ?? '0'.repeat(64), id: '0'.repeat(64), sig: '' }, { preview: true, force: true }));
    setPreview(true); scroll.scrollTop = 0; paintStuck();
  });
  dlg.append(scroll);
  dlg.addEventListener('close', () => {
    window.removeEventListener('resize', refit); vv?.removeEventListener('resize', onView); vv?.removeEventListener('scroll', onView);
    dlg.remove(); returnFocus(opener);
  });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  fit();
  dlg.showModal?.() ?? dlg.setAttribute('open', '');
  refit(); setTimeout(measureParent, 400); area.focus();
}
