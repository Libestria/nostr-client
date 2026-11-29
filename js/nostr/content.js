// Découpe le texte d'une note en éléments affichables. Module sans DOM.
// Le texte reste NON FIABLE : seuls des liens https, des mentions nostr: décodées et des textes sont produits.
import { decode, noteEncode } from './nip19.js';

// Pas de « lookbehind » (absent des anciens Safari) : le caractère qui précède est capturé puis rendu au texte.
const TOKEN = /(^|[^a-z0-9])(?:nostr:)?((?:npub|nprofile|nevent|note|naddr)1[02-9ac-hj-np-z]{20,})|(https:\/\/[^\s<>"'`]+)|(^|[^\p{L}\p{N}_&#/])#([\p{L}\p{N}_]{1,60})/giu;
const IMAGE = /\.(?:jpe?g|png|gif|webp|avif)$/i;
const VIDEO = /\.(?:mp4|webm|mov|m4v)$/i;
const TRAILING = /[.,;:!?)\]}»”’]+$/;

function safeHttps(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || !u.hostname.includes('.')) return null;
    return u.href;
  } catch { return null; }
}

// → [{ type: 'text', text } | { type: 'link', url, label, image } | { type: 'mention', pubkey }
//     | { type: 'note', id } | { type: 'hashtag', tag, raw }]   // tag : minuscules (comparaisons) ; raw : casse de l'auteur (affichage)
export function tokenizeContent(text) {
  const out = [];
  const pushText = (s) => { if (s) out.push({ type: 'text', text: s }); };
  let last = 0;
  const src = String(text ?? '');
  for (const m of src.matchAll(TOKEN)) {
    const [all, before1, ref, url, before2, tag] = m;
    const lead = (before1 ?? '').length + (before2 ?? '').length;   // un seul des deux est renseigné
    const start = m.index + lead;
    let end = m.index + all.length;
    let token = null;
    if (ref) {
      try {
        const d = decode(ref);
        if (d.type === 'npub') token = { type: 'mention', pubkey: d.data };
        else if (d.type === 'nprofile') token = { type: 'mention', pubkey: d.data.pubkey };
        else if (d.type === 'note') token = { type: 'note', id: d.data };
        else if (d.type === 'nevent') token = { type: 'note', id: d.data.id };
        else if (d.type === 'naddr') token = { type: 'addr', kind: d.data.kind, pubkey: d.data.pubkey, identifier: d.data.identifier };
      } catch { /* référence invalide : laissée en texte */ }
    } else if (url) {
      const trimmed = url.replace(TRAILING, '');
      end = m.index + trimmed.length;
      const href = safeHttps(trimmed);
      if (href) token = { type: 'link', url: href, label: trimmed.replace(/^https:\/\//, ''), image: IMAGE.test(new URL(href).pathname), ...(VIDEO.test(new URL(href).pathname) ? { video: true } : {}) };
    } else if (tag) token = { type: 'hashtag', tag: tag.toLowerCase(), raw: tag };
    if (!token) continue;
    pushText(src.slice(last, start));
    out.push(token);
    last = end;
  }
  pushText(src.slice(last));
  return out;
}

// Références à afficher en carte sous la note : au plus 3, sans doublon → [{ id } | { kind, pubkey, identifier }]
export function quoteRefs(tokens, max = 3) {
  const seen = new Set(), out = [];
  for (const tk of tokens) {
    const ref = tk.type === 'note' ? { id: tk.id } : tk.type === 'addr' ? { kind: tk.kind, pubkey: tk.pubkey, identifier: tk.identifier } : null;
    if (!ref) continue;
    const key = ref.id ?? `${ref.kind}:${ref.pubkey}:${ref.identifier}`;
    if (seen.has(key) || out.length >= max) continue;
    seen.add(key); out.push(ref);
  }
  return out;
}

export const noteHref = (id) => `#/note/${noteEncode(id)}`;
