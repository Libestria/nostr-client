// Médias d'une note (images, vidéos) : visionneuse plein écran et menu « … » (fenêtres natives <dialog>).
// Aucun contenu externe n'est inséré en HTML : le média est un élément <img> / <video> créé par el().
import { t } from '../i18n.js';
import { el, returnFocus, closeButton, setStatus, nearImg } from './common.js';
import { toast } from './toast.js';
import { icon } from './icons.js';
import { enableZoom } from './zoom.js';
import { getSigner } from '../auth.js';

const MAX_SAVE_BYTES = 200 * 1024 * 1024;   // au-delà, on n'essaie pas de télécharger en mémoire : ouverture dans un onglet

// Clé courte et stable d'une adresse (identifiant du brouillon du composeur)
const urlKey = (u) => { let h = 5381; for (let i = 0; i < u.length; i++) h = ((h * 33) ^ u.charCodeAt(i)) >>> 0; return h.toString(36); };

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// Visionneuse : le média occupe tout l'écran, ✕ en haut à droite, Échap ou appui sur le fond pour fermer.
export function openViewer(url, kind, opener = null) {
  const dlg = el('dialog', { class: 'media-viewer', 'aria-label': t('media.viewer.label'), tabindex: '-1', autofocus: '' });
  const close = closeButton(t('shell.menu.close'), { cls: 'media-viewer-x' });
  close.addEventListener('click', () => dlg.close());
  const media = kind === 'video'
    ? el('video', { class: 'mv-media', src: url, controls: true, autoplay: true, playsinline: true })
    : el('img', { class: 'mv-media mv-zoomable', src: url, alt: '', decoding: 'async', referrerpolicy: 'no-referrer', draggable: 'false' });
  const stage = el('div', { class: 'mv-stage' }, media);
  const zoom = kind === 'video' ? null : enableZoom(stage, media);   // pincement, double appui, molette
  media.addEventListener('error', () => stage.replaceChildren(el('a', { class: 'mv-fail', href: url, target: '_blank', rel: 'noopener noreferrer nofollow ugc' }, t('media.loadFailed'))));
  // « … » à gauche du ✕ : mêmes options que sur la note (sans « Ouvrir dans la visionneuse », puisqu'on y est)
  const more = el('button', { type: 'button', class: 'sheet-x media-viewer-x media-viewer-more', 'aria-haspopup': 'dialog', 'aria-label': t('media.more'), title: t('media.more') }, icon('more', 18));
  more.addEventListener('click', () => openMediaMenu(url, kind, more, { inViewer: true }));
  dlg.append(more, close, stage);
  dlg.addEventListener('click', (e) => { if ((e.target === dlg || e.target === stage) && !zoom?.busy()) dlg.close(); });
  dlg.addEventListener('keydown', (e) => {
    if (!zoom || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoom.in(); } else if (e.key === '-') { e.preventDefault(); zoom.out(); } else if (e.key === '0') { e.preventDefault(); zoom.reset(true); }
  });
  dlg.addEventListener('close', () => { if (media instanceof HTMLVideoElement) media.pause(); dlg.remove(); returnFocus(opener); });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute('open', '');
}

// Enregistrer : télécharge le média puis le propose à l'appareil (feuille de partage, sinon téléchargement).
// Si le site refuse la copie (CORS), le média est ouvert dans un nouvel onglet pour un enregistrement manuel.
async function saveMedia(url, say, done) {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'media') || 'media';
  say('media.saving');
  let blob;
  try {
    const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new Error('http');
    if (Number(res.headers.get('content-length')) > MAX_SAVE_BYTES) throw new Error('size');
    blob = await res.blob();
  } catch {
    window.open(url, '_blank', 'noopener,noreferrer');
    say('media.saveFallback', 'warn');
    return;
  }
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); done('media.shared'); return; }
  } catch (e) { if (e?.name === 'AbortError') { say(null); return; } /* autre erreur : repli sur le téléchargement */ }
  const href = URL.createObjectURL(blob);
  const a = el('a', { href, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
  done('media.downloaded');
}

// Menu « … » d'un média : visionneuse, nouvel onglet, publier dans une note, copier ou partager l'URL, enregistrer.
export function openMediaMenu(url, kind, opener = null, { inViewer = false } = {}) {
  const dlg = el('dialog', { class: 'note-menu media-menu', 'aria-label': t('media.menu'), tabindex: '-1', autofocus: '' });
  const msg = el('div', { class: 'note-msg', role: 'status' });
  const close = closeButton(t('shell.menu.close'));
  close.addEventListener('click', () => dlg.close());
  const list = el('ul', { class: 'drawer-list nm-list' });
  const say = (key, kind = 'info') => setStatus(msg, key ? t(key) : '', kind);
  // Action réussie : le message passe dans la fenêtre du bas et le menu se ferme
  const done = (key) => { toast(t(key), { kind: 'ok' }); dlg.close(); };
  const row = (ic, label, run) => {
    const b = el('button', { type: 'button' }, icon(ic, 20), el('span', {}, label));
    b.addEventListener('click', () => run(b));
    list.append(el('li', {}, b));
  };
  if (!inViewer) row('expand', t('media.viewer'), () => { dlg.close(); openViewer(url, kind, opener); });
  row('external', t('media.newTab'), () => { window.open(url, '_blank', 'noopener,noreferrer'); dlg.close(); });
  // Publier le média dans une note : le composeur s'ouvre avec l'adresse du média ; il faut une application de signature
  if (getSigner()) row('imageplus', t('media.publish'), async () => {
    const { openCompose } = await import('./composedialog.js');
    dlg.close();
    openCompose({ quote: { id: `media-${urlKey(url)}`, text: `\n\n${url}` }, opener });
  });
  row('copy', t('media.copyUrl'), async () => (await copy(url)) ? done('note.copied') : say('compose.err.generic', 'error'));
  // Partager l'adresse : feuille de partage du système, seulement si l'appareil la propose
  if (typeof navigator.share === 'function') row('send', t('media.shareUrl'), async () => {
    try { await navigator.share({ url }); done('media.urlShared'); } catch (e) { if (e?.name !== 'AbortError') say('compose.err.generic', 'error'); }
  });
  row('download', t('media.save'), async (b) => { b.disabled = true; try { await saveMedia(url, say, done); } finally { b.disabled = false; } });
  dlg.append(el('div', { class: 'sd-head' }, el('h2', {}, t('media.menu')), close), list, msg);
  dlg.addEventListener('close', () => { dlg.remove(); returnFocus(opener); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute('open', '');
}

// Menu « … » d'un aperçu de lien : nouvel onglet, publier le lien dans une note, copier ou partager l'URL.
export function openLinkMenu(url, opener = null) {
  const dlg = el('dialog', { class: 'note-menu media-menu', 'aria-label': t('link.menu'), tabindex: '-1', autofocus: '' });
  const msg = el('div', { class: 'note-msg', role: 'status' });
  const close = closeButton(t('shell.menu.close'));
  close.addEventListener('click', () => dlg.close());
  const list = el('ul', { class: 'drawer-list nm-list' });
  const say = (key, kind = 'info') => setStatus(msg, key ? t(key) : '', kind);
  const done = (key) => { toast(t(key), { kind: 'ok' }); dlg.close(); };
  const row = (ic, label, run) => {
    const b = el('button', { type: 'button' }, icon(ic, 20), el('span', {}, label));
    b.addEventListener('click', () => run(b));
    list.append(el('li', {}, b));
  };
  row('external', t('media.newTab'), () => { window.open(url, '_blank', 'noopener,noreferrer'); dlg.close(); });
  if (getSigner()) row('imageplus', t('link.publish'), async () => {
    const { openCompose } = await import('./composedialog.js');
    dlg.close();
    openCompose({ quote: { id: `link-${urlKey(url)}`, text: `\n\n${url}` }, opener });
  });
  row('copy', t('link.copyUrl'), async () => (await copy(url)) ? done('note.copied') : say('compose.err.generic', 'error'));
  if (typeof navigator.share === 'function') row('send', t('link.shareUrl'), async () => {
    try { await navigator.share({ url }); done('media.urlShared'); } catch (e) { if (e?.name !== 'AbortError') say('compose.err.generic', 'error'); }
  });
  dlg.append(el('div', { class: 'sd-head' }, el('h2', {}, t('link.menu')), close), list, msg);
  dlg.addEventListener('close', () => { dlg.remove(); returnFocus(opener); });
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  dlg.showModal?.() ?? dlg.setAttribute('open', '');
}

// Média d'une note avec son bouton « … » en haut à droite. `fallback` : le lien en texte, remis si le média ne se charge pas.
export function mediaBox(url, kind, fallback, dim = null) {
  const more = el('button', { type: 'button', class: 'note-more media-more', 'aria-haspopup': 'dialog', 'aria-label': t('media.more'), title: t('media.more') }, icon('more', 18));
  let node;
  if (kind === 'video') {
    // « #t=0.1 » : Safari charge alors une première image fixe, qui sert d'aperçu et délimite la vidéo
    node = el('video', { class: 'note-video', src: `${url.split('#')[0]}#t=0.1`, controls: true, playsinline: true, preload: 'metadata' });
    if (dim) node.style.aspectRatio = `${dim.w} / ${dim.h}`;   // place réservée avant le chargement
  } else {
    const img = nearImg(el('img', { class: 'note-img', src: url, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', ...(dim ? { width: dim.w, height: dim.h } : {}) }));   // largeur/hauteur annoncées : la place est réservée avant le chargement
    node = el('div', { class: 'note-media' }, img);
    // Un appui net sur l'image (pas un glissement : le navigateur n'envoie alors aucun « click ») ouvre la visionneuse ; le menu « … » reste disponible
    img.setAttribute('role', 'button'); img.tabIndex = 0; img.setAttribute('aria-label', t('media.viewer'));
    img.addEventListener('click', () => openViewer(url, 'image', img));
    img.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(url, 'image', img); } });
  }
  more.hidden = true;   // visible seulement une fois le média chargé (avant, le cadre est vide et le bouton flotterait n'importe où)
  const loaded = () => { more.hidden = false; };
  const media = kind === 'video' ? node : node.firstChild;
  if (kind === 'video') media.addEventListener('loadeddata', loaded, { once: true });
  else if (media.complete && media.naturalWidth > 0) loaded();
  else media.addEventListener('load', loaded, { once: true });
  const box = el('div', { class: 'media-box' }, node, more);
  node.addEventListener('error', () => box.replaceWith(fallback), true);   // erreur de l'<img>/<video> (l'événement ne remonte pas : phase de capture)
  more.addEventListener('click', () => openMediaMenu(url, kind, more));
  return box;
}
