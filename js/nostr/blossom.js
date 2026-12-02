// Envoi de médias vers des serveurs Blossom (BUD-02 : PUT /upload, BUD-11 : événement d'autorisation kind 24242).
// Module sans DOM : il construit l'autorisation, envoie les octets et contrôle la réponse. Le fetch est injectable (tests).
import { isPrivateIPv4 } from './relayurl.js';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_SERVERS = 8;
export const DEFAULT_SERVERS = ['https://blossom.primal.net'];
const AUTH_TTL = 300;           // l'autorisation expire au bout de 5 minutes
const HEX64 = /^[0-9a-f]{64}$/;

// Adresse de serveur : https uniquement, pas d'identifiants, pas de réseau local. Renvoie l'adresse normalisée (sans « / » final) ou null.
export function normalizeServerUrl(input) {
  let u;
  try { u = new URL(String(input).trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.hash || u.search) return null;
  const h = u.hostname.toLowerCase();
  if (h.startsWith('[') || !h.includes('.') || isPrivateIPv4(h)) return null;
  if (/\.(local|localhost|internal|lan|home|intranet)$/.test(h)) return null;
  const out = `https://${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  return out.length <= 200 ? out : null;
}

const EXT = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const VIDEO_TYPES = new Set(['video/mp4', 'video/x-m4v', 'video/quicktime', 'video/webm']);   // liste fermée : .mp4 .m4v .mov .webm
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']);

// Classe un fichier : { kind: 'image' | 'gif' | 'video', type } ou null s'il n'est pas accepté (SVG compris : il peut contenir du script ; vidéos : MP4, M4V, MOV, WebM seulement).
export function mediaKind({ type = '', name = '' } = {}) {
  let mime = String(type).toLowerCase().split(';')[0].trim();
  if (!mime || mime === 'application/octet-stream') mime = EXT[(/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase()] ?? '';
  if (mime === 'image/gif') return { kind: 'gif', type: mime };
  if (IMAGE_TYPES.has(mime)) return { kind: 'image', type: mime };
  if (VIDEO_TYPES.has(mime)) return { kind: 'video', type: mime };
  return null;
}

export async function sha256Hex(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const base64url = (text) => {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

// Modèle de l'autorisation : sans balise « server », donc valable sur tous les serveurs de la liste (une seule signature pour le repli).
// Elle ne vaut que pour ce fichier (balise x) et pendant 5 minutes.
export function authTemplate(hash, now = Math.floor(Date.now() / 1000)) {
  if (!HEX64.test(hash)) throw new Error('bad-hash');
  return { kind: 24242, created_at: now, content: 'Upload', tags: [['t', 'upload'], ['x', hash], ['expiration', String(now + AUTH_TTL)]] };
}

export const authHeader = (event) => `Nostr ${base64url(JSON.stringify(event))}`;

function fail(code, extra = {}) { return Object.assign(new Error(code), extra); }

// Envoie le fichier à un serveur. Erreurs : network, timeout, http (status), bad-response.
export async function putBlob(server, blob, { type, hash, event, fetchFn = fetch, signal, timeoutMs = 120000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), timeoutMs);
  const onAbort = () => ctl.abort('cancel');
  signal?.addEventListener('abort', onAbort);
  let res;
  try {
    res = await fetchFn(`${server}/upload`, { method: 'PUT', body: blob, signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { Authorization: authHeader(event), 'Content-Type': type } });
  } catch {
    if (signal?.aborted) throw fail('cancel');
    throw fail(ctl.signal.aborted ? 'timeout' : 'network');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  if (!res.ok) throw fail('http', { status: res.status });
  let d;
  try {
    const text = await res.text();
    if (text.length > 20000) throw new Error('too-large');
    d = JSON.parse(text);
  } catch { throw fail('bad-response'); }
  let u = null;
  try { u = new URL(d?.url); } catch { /* adresse absente */ }
  if (!u || u.protocol !== 'https:' || String(d.sha256 ?? '').toLowerCase() !== hash) throw fail('bad-response');   // le serveur doit confirmer le même fichier
  return { url: u.href, sha256: hash, size: blob.size, type, server };
}

// Essaie les serveurs dans l'ordre jusqu'au premier succès. onTry(server) avant chaque essai.
// Échec général : Error('ALL_FAILED') avec .failures = [{ server, code, status? }].
export async function uploadFirst(servers, blob, opts = {}) {
  const failures = [];
  for (const server of servers) {
    opts.onTry?.(server);
    try { return await putBlob(server, blob, opts); } catch (e) {
      if (e.message === 'cancel') throw e;
      failures.push({ server, code: e.message, ...(e.status ? { status: e.status } : {}) });
    }
  }
  throw fail('ALL_FAILED', { failures });
}

// Balise imeta (NIP-92) décrivant le fichier envoyé : url, type, empreinte, taille, dimensions si connues.
export function imetaTag({ url, type, sha256, size }, dim = null) {
  const tag = ['imeta', `url ${url}`, `m ${type}`, `x ${sha256}`, `size ${size}`];
  if (dim && dim.w > 0 && dim.h > 0) tag.push(`dim ${dim.w}x${dim.h}`);
  return tag;
}

// Copie (BUD-04) : on demande à `server` de récupérer lui-même le fichier à `url` ; l'autorisation d'envoi déjà signée est réutilisée.
export async function mirrorBlob(server, url, { event, fetchFn = fetch, signal, timeoutMs = 120000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort('timeout'), timeoutMs);
  const onAbort = () => ctl.abort('cancel');
  signal?.addEventListener('abort', onAbort);
  let res;
  try {
    res = await fetchFn(`${server}/mirror`, { method: 'PUT', body: JSON.stringify({ url }), signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
      headers: { Authorization: authHeader(event), 'Content-Type': 'application/json' } });
  } catch {
    if (signal?.aborted) throw fail('cancel');
    throw fail(ctl.signal.aborted ? 'timeout' : 'network');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); }
  if (!res.ok) throw fail('http', { status: res.status });
  return true;
}

// Copie vers tous les serveurs donnés, en parallèle. → [{ server, ok, code?, status? }] ; un échec n'empêche jamais les autres.
export async function mirrorAll(servers, url, opts = {}) {
  return Promise.all(servers.map(async (server) => {
    try { await mirrorBlob(server, url, opts); return { server, ok: true }; } catch (e) { return { server, ok: false, code: e.message, ...(e.status ? { status: e.status } : {}) }; }
  }));
}

// Liste de serveurs publiable (BUD-03, kind 10063 remplaçable) : une balise server par serveur, dans l'ordre ; contenu vide.
export function serverListTemplate(servers, created_at = Math.floor(Date.now() / 1000)) {
  const list = [...new Set(servers.map(normalizeServerUrl).filter(Boolean))].slice(0, MAX_SERVERS);
  if (!list.length) throw new Error('EMPTY');
  return { kind: 10063, created_at, content: '', tags: list.map((u) => ['server', u]) };
}

// Serveurs d'un événement 10063 : adresses https valides, sans doublon, dans l'ordre des balises (8 au plus).
export function parseServerList(event) {
  const out = [];
  if (event?.kind !== 10063) return out;
  for (const tag of Array.isArray(event.tags) ? event.tags : []) {
    if (tag?.[0] !== 'server') continue;
    const u = normalizeServerUrl(tag[1]);
    if (u && !out.includes(u) && out.length < MAX_SERVERS) out.push(u);
  }
  return out;
}
