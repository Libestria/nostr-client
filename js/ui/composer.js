// Composeur de notes / réponses, et affichage du résultat de publication par relais.
import { cleanText } from '../nostr/cleanurl.js';
import { t } from '../i18n.js';
import { getSigner } from '../auth.js';
import { state } from '../state.js';
import { buildNote, MAX_NOTE_CHARS, CLIENT_NAME } from '../nostr/compose.js';
import { publishEvent, republishEvent } from '../publish.js';
import { el, publishKind } from './common.js';
import { toast } from './toast.js';
import { uploadMedia, uploadErrorText } from './upload.js';
import { attachMentions } from './mentionlist.js';

const ERR = { EMPTY: 'compose.err.empty', TOO_LONG: 'compose.err.long', PRIVATE_KEY: 'compose.err.private',
  NO_SIGNER: 'lists.err.signer', SIGN_FAILED: 'lists.err.sign', NOT_OWN: 'compose.err.notown' };
export const errorKey = (e) => ERR[e?.message] ?? 'compose.err.generic';

const draftKey = (id) => `nostr-client:draft:${id}`;
const loadDraft = (id) => { try { return localStorage.getItem(draftKey(id)) ?? ''; } catch { return ''; } };
const saveDraft = (id, v) => { try { v ? localStorage.setItem(draftKey(id), v) : localStorage.removeItem(draftKey(id)); } catch { /* indisponible */ } };

// Remplit `box` avec le résultat d'une publication ; `retry()` est proposé quand aucun relais n'a accepté.
// Le détail par relais n'est montré que s'il sert (échec ou refus partiel) ; un succès complet tient en une ligne.
// onDone(res) : appelé à la place de l'affichage quand une nouvelle tentative réussit.
export function showResult(box, res, retry, onDone = null) {
  if (res.queued) { box.replaceChildren(el('span', { class: 'status' }, t('compose.queued'))); return; }
  const failed = !res.ok;
  const nodes = [el('span', { class: `status status-${publishKind(res)}` },
    res.total === 0 ? t('compose.norelay') : t(failed ? 'lists.publish.failed' : 'lists.published', { ok: res.ok, total: res.total }))];
  if (res.total && (failed || res.ok < res.total)) {
    nodes.push(el('details', {}, el('summary', {}, t('lists.details')), el('ul', { class: 'relays' }, ...res.results.map((x) => el('li', { class: 'relay' },
      el('span', { class: `dot dot-${x.ok ? 'open' : 'closed'}`, 'aria-hidden': 'true' }),
      el('div', { class: 'relay-body' }, el('span', { class: 'ident' }, x.url.replace(/^wss:\/\//, '')),
        el('span', { class: 'relay-meta' }, x.ok ? t('lists.accepted') : `${t('lists.refused')}${x.message ? ` : ${x.message}` : ''}`)))))));
  }
  if (failed && retry) {
    const again = el('button', { type: 'button', class: 'btn' }, t('lists.retry'));
    again.addEventListener('click', async () => { again.disabled = true; const r = await retry(); if (r.ok && onDone) onDone(r); else showResult(box, r, retry, onDone); });
    nodes.push(again);
  }
  box.replaceChildren(...nodes);
}

// reply : événement parent (ou null pour une nouvelle note) ; onPublished(res) après succès.
export function composer({ reply = null, onPublished, onSent, quote = null } = {}) {   // onSent : après toute publication réussie ou mise en attente (ferme la fenêtre)
  // quote : { id, text } — citation d'une note : brouillon propre à cette note, déjà rempli (« \n\nnostr:nevent… »)
  const id = reply ? `reply-${reply.id}` : quote ? `quote-${quote.id}` : 'new';
  const area = el('textarea', { id: `compose-${id}`, name: 'text', rows: reply ? 3 : 4, maxlength: MAX_NOTE_CHARS, autocomplete: 'off',
    placeholder: t(reply ? 'compose.reply.placeholder' : 'compose.placeholder') });
  area.value = loadDraft(id) || quote?.text || '';
  area.addEventListener('input', () => saveDraft(id, area.value));
  if (quote) setTimeout(() => { area.focus(); area.setSelectionRange(0, 0); }, 0);   // le curseur reste au début : on écrit au-dessus de la citation
  const send = el('button', { type: 'submit', class: 'btn' }, t(reply ? 'compose.reply.send' : 'compose.send'));
  const out = el('div', { class: 'compose-result', role: 'status' });
  const count = el('span', { class: 'compose-count', 'aria-hidden': 'true' });
  const paintCount = () => {
    const n = [...area.value].length;
    count.textContent = `${n} / ${MAX_NOTE_CHARS}`;
    count.classList.toggle('count-warn', n >= MAX_NOTE_CHARS * 0.9 && n < MAX_NOTE_CHARS);   // orange à partir de 90 %, rouge à la limite
    count.classList.toggle('count-max', n >= MAX_NOTE_CHARS);
  };
  area.addEventListener('input', paintCount); paintCount();
  const form = el('form', { class: 'composer', id: `composer-form-${id}` },
    el('label', { for: area.id, class: 'sr-only' }, t(reply ? 'compose.reply.label' : 'compose.label')), area, el('div', { class: 'row' }, send, count), out);
  let busy = false;
  const mentions = attachMentions(area);   // suggestions « @… » ; la liste se place sous le champ (la feuille de rédaction la déplace au-dessus de la pilule)
  const attachments = new Map();   // adresse → balise imeta des médias envoyés (publiées seulement si l'adresse reste dans le texte)
  let uploading = false;
  // Succès : le champ est vidé, un message court (vert ; orange si des relais ont refusé) remplace le détail, la fenêtre peut se fermer.
  // Échec : le détail par relais et « Réessayer » restent affichés.
  function finish(res) {
    if (res.ok || res.queued) {
      area.value = ''; attachments.clear(); mentions.clear(); saveDraft(id, ''); paintCount(); out.replaceChildren();
      toast(res.queued ? t('compose.queued') : t('lists.published', { ok: res.ok, total: res.total }), { kind: res.queued ? 'info' : res.ok === res.total ? 'ok' : 'warn' });
      if (res.ok) onPublished?.(res);
      onSent?.(res);
      return;
    }
    showResult(out, res, () => republishEvent(res.event), finish);
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy || !getSigner()) return;
    if (uploading) { toast(t('media.busy'), { kind: 'info' }); return; }
    let tpl;
    try { tpl = buildNote(mentions.expand(area.value), { reply, media: [...attachments.values()], client: state.get('settings')?.shareClient === false ? null : CLIENT_NAME }); } catch (err) { showError(err); return; }
    busy = true; send.disabled = true; out.replaceChildren(t('lists.publishing'));
    try {
      finish(await publishEvent(tpl));
    } catch (err) { showError(err); } finally { busy = false; send.disabled = false; }
  });
  function showError(err) { out.replaceChildren(el('span', { class: 'status status-error' }, t(errorKey(err)))); }
  form.buildPreview = () => buildNote(mentions.expand(area.value), { reply, media: [...attachments.values()], client: state.get('settings')?.shareClient === false ? null : CLIENT_NAME });   // modèle non signé pour l'aperçu ; lève une erreur si la note est invalide
  // Médias : sélecteur, collage et glisser-déposer. L'adresse du fichier envoyé est insérée à la position du curseur.
  const picker = el('input', { type: 'file', accept: 'image/*,video/*', multiple: true, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  const insertUrl = (url) => {
    const v = area.value, a = area.selectionStart ?? v.length, b = area.selectionEnd ?? v.length;
    const before = v.slice(0, a), after = v.slice(b);
    const text = `${before && !/\s$/.test(before) ? '\n' : ''}${url}${after && !/^\s/.test(after) ? '\n' : ''}`;
    if ([...(before + text + after)].length > MAX_NOTE_CHARS) throw new Error('TOO_LONG');
    area.value = before + text + after;
    const pos = (before + text).length;
    area.setSelectionRange(pos, pos);
    area.dispatchEvent(new Event('input'));
  };
  async function attach(list) {
    const files = [...list].filter((f) => f && /^(image|video)\//.test(f.type) || /\.(jpe?g|png|webp|gif|heic|heif|avif|mp4|m4v|mov|webm)$/i.test(f?.name ?? ''));
    if (!files.length || uploading) return;
    if (!getSigner()) { toast(t('lists.err.signer'), { kind: 'error' }); return; }
    uploading = true; form.onBusy?.(true);
    try {
      for (const f of files) {
        try {
          const r = await uploadMedia(f, { signer: getSigner(), onStatus: (k, v) => out.replaceChildren(t(k, v)) });
          insertUrl(r.url); attachments.set(r.url, r.tag);
          const m = r.mirrors;
          toast(m ? t('media.added.mirror', { server: new URL(r.server).host, ok: m.ok, total: m.total }) : t('media.added', { server: new URL(r.server).host }), { kind: m && m.ok < m.total ? 'warn' : 'ok' });
        } catch (err) { toast(err?.message === 'TOO_LONG' ? t('compose.err.long') : uploadErrorText(err), { kind: 'error' }); }
      }
    } finally { out.replaceChildren(); uploading = false; form.onBusy?.(false); }
  }
  picker.addEventListener('change', () => { const f = [...picker.files]; picker.value = ''; attach(f); });
  area.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    if (files.some((f) => /^(image|video)\//.test(f.type))) { e.preventDefault(); attach(files); return; }
    // Lien collé : les paramètres de suivi (utm_*, fbclid…) sont retirés avant l'insertion
    const text = e.clipboardData?.getData('text/plain') ?? '';
    const clean = text ? cleanText(text) : text;
    if (clean === text) return;
    e.preventDefault();
    if (!document.execCommand?.('insertText', false, clean)) {
      const a = area.selectionStart ?? area.value.length, b = area.selectionEnd ?? a;
      area.setRangeText(clean, a, b, 'end');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  form.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types ?? [])].includes('Files')) e.preventDefault(); });
  form.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); attach(e.dataTransfer.files); } });
  form.append(picker);
  form.openPicker = () => { if (!getSigner()) { toast(t('lists.err.signer'), { kind: 'error' }); return; } picker.click(); };
  form.onBusy = null;   // la fenêtre de rédaction y branche l'état des boutons pendant un envoi
  form.append(mentions.list);
  form.mentionList = mentions.list;
  form.countNode = count;   // le compteur peut être déplacé hors du formulaire (pied de la fenêtre de rédaction)
  return form;
}
