// Préparation et envoi d'un média depuis le navigateur (images ré-encodées sans métadonnées, vidéos telles quelles).
import { t } from '../i18n.js';
import { state } from '../state.js';
import { mediaKind, sha256Hex, authTemplate, uploadFirst, mirrorAll, imetaTag, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from '../nostr/blossom.js';
import { mediaServers } from '../storage/settings.js';

const MAX_SOURCE_BYTES = 60 * 1024 * 1024;   // photo d'origine : au-delà, on ne tente pas de la décoder en mémoire
const MAX_PIXELS = 60e6;

// Ré-encode l'image dans un canvas : les métadonnées (EXIF, position GPS) ne sont pas recopiées. L'orientation est appliquée.
async function reencode(file, kind) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('DECODE'); }
  try {
    if (bmp.width * bmp.height > MAX_PIXELS) throw new Error('TOO_BIG_IMAGE');
    const canvas = document.createElement('canvas');
    canvas.width = bmp.width; canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('DECODE');
    ctx.drawImage(bmp, 0, 0);
    const want = kind.type === 'image/png' ? 'image/png' : kind.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, want, 0.92));
    if (!blob) throw new Error('DECODE');
    return { blob, type: blob.type || want, dim: { w: bmp.width, h: bmp.height } };   // blob.type : le navigateur peut avoir préféré le PNG
  } finally { bmp.close?.(); }
}

// Envoie un fichier au premier serveur qui l'accepte. onStatus(clé, variables) renseigne l'avancement.
// Renvoie { url, tag, server, mirrors } (tag : balise imeta ; mirrors : null ou { ok, total } si la copie sur les autres serveurs est activée). Erreurs : UNSUPPORTED, TOO_BIG_IMAGE, TOO_BIG_VIDEO, DECODE, NO_SIGNER, SIGN_FAILED, ALL_FAILED (.failures), cancel.
export async function uploadMedia(file, { signer, onStatus = () => {}, signal } = {}) {
  const kind = mediaKind(file);
  if (!kind) throw new Error('UNSUPPORTED');
  if (!signer) throw new Error('NO_SIGNER');
  let blob = file, type = kind.type, dim = null;
  if (kind.kind === 'video' && file.size > MAX_VIDEO_BYTES) throw new Error('TOO_BIG_VIDEO');
  if (kind.kind !== 'video' && file.size > MAX_SOURCE_BYTES) throw new Error('TOO_BIG_IMAGE');
  if (kind.kind === 'image') { onStatus('media.status.prepare'); ({ blob, type, dim } = await reencode(file, kind)); }
  if (kind.kind !== 'video' && blob.size > MAX_IMAGE_BYTES) throw new Error('TOO_BIG_IMAGE');
  onStatus('media.status.hash');
  const hash = await sha256Hex(blob);
  onStatus('media.status.sign');
  let event;
  try { event = await signer.signEvent(authTemplate(hash)); } catch { throw new Error('SIGN_FAILED'); }
  const timeoutMs = 60000 + Math.ceil(blob.size / 100000) * 1000;   // 60 s + 1 s par 100 ko
  const servers = mediaServers(state.get('settings'));
  const res = await uploadFirst(servers, blob, { type, hash, event, signal, timeoutMs,
    onTry: (server) => onStatus('media.status.send', { server: new URL(server).host }) });
  let mirrors = null;
  const others = servers.filter((x) => x !== res.server);
  if (state.get('settings')?.mirrorMedia && others.length) {
    onStatus('media.status.mirror', { n: others.length });
    const r = await mirrorAll(others, res.url, { event, signal, timeoutMs });
    mirrors = { ok: r.filter((x) => x.ok).length, total: r.length };
  }
  return { url: res.url, tag: imetaTag(res, dim), server: res.server, mirrors };
}

const STATUS_KEY = { 401: 'media.reason.refused', 403: 'media.reason.refused', 402: 'media.reason.payment', 413: 'media.reason.big', 415: 'media.reason.type', 429: 'media.reason.limit' };
const CODE_KEY = { network: 'media.reason.network', timeout: 'media.reason.timeout', 'bad-response': 'media.reason.bad' };
const reason = (f) => (f.status ? (STATUS_KEY[f.status] ? t(STATUS_KEY[f.status]) : t('media.reason.http', { n: f.status })) : t(CODE_KEY[f.code] ?? 'media.reason.network'));

// Message d'erreur affichable (texte déjà traduit)
export function uploadErrorText(err) {
  const keys = { UNSUPPORTED: 'media.err.unsupported', TOO_BIG_IMAGE: 'media.err.bigImage', TOO_BIG_VIDEO: 'media.err.bigVideo', DECODE: 'media.err.decode',
    NO_SIGNER: 'lists.err.signer', SIGN_FAILED: 'lists.err.sign' };
  if (err?.message === 'ALL_FAILED') return t('media.err.all', { detail: err.failures.map((f) => `${new URL(f.server).host} : ${reason(f)}`).join(' ; ') });
  return t(keys[err?.message] ?? 'media.err.generic');
}
