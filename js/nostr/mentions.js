// Suggestions de comptes quand on tape « @… » : détection, classement, libellés et remplacement à la publication. Module sans DOM.
import { npubEncode } from './nip19.js';

// « @xxx » juste avant le curseur, au début d'un mot (ou après « ( ») : { start, query } ou null
export function mentionQuery(text, caret) {
  const m = /(^|[\s(])@([^\s@]{1,40})$/.exec(String(text).slice(0, caret));
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

export const fold = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const shortId = (pk) => { const n = npubEncode(pk); return `${n.slice(0, 9)}…${n.slice(-4)}`; };
export const profileName = (p, pk) => p?.displayName || p?.name || shortId(pk);
export const profileSub = (p, pk) => p?.nip05 || shortId(pk);

// Classe les profils connus : début du nom d'abord, puis début d'un mot, puis contenu, puis NIP-05 ; les comptes suivis passent devant à égalité.
export function rankProfiles(entries, query, follows = new Set(), limit = 6) {
  const q = fold(query);
  if (!q) return [];
  const out = [];
  for (const { pk, profile: p } of entries) {
    if (!p) continue;
    const names = [fold(p.displayName), fold(p.name)].filter(Boolean);
    const id = fold(p.nip05).split('@')[0];
    let score = null;
    if (names.some((n) => n.startsWith(q))) score = 0;
    else if (names.some((n) => n.split(/[\s._-]+/).some((w) => w.startsWith(q)))) score = 1;
    else if (names.some((n) => n.includes(q))) score = 2;
    else if (id && id.startsWith(q)) score = 3;
    else if (id && id.includes(q)) score = 4;
    if (score === null) continue;
    out.push({ pk, profile: p, score: score + (follows.has(pk) ? 0 : 0.5) });
  }
  out.sort((a, b) => a.score - b.score || profileName(a.profile, a.pk).localeCompare(profileName(b.profile, b.pk)));
  return out.slice(0, limit);
}

// Texte inséré dans le champ pour un compte choisi : « @Nom ». Deux comptes de même nom : le second reçoit un suffixe pour les distinguer.
export function mentionLabel(profile, pk, taken = new Map()) {
  const base = `@${profileName(profile, pk).replace(/\s+/g, ' ')}`;
  if (!taken.has(base) || taken.get(base) === pk) return base;
  return `${base}·${pk.slice(0, 4)}`;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// À la publication, remplace chaque « @Nom » choisi dans la liste par la mention nostr:npub…
// Seuls les libellés encore présents et entiers (début de mot, fin de mot) sont remplacés : un « @Nom » modifié à la main reste du texte.
export function expandMentions(text, labels) {
  let out = String(text);
  const sorted = [...labels].sort((a, b) => b[0].length - a[0].length);
  for (const [label, pk] of sorted) {
    const re = new RegExp(`(^|[\\s(])${escapeRe(label)}(?=$|[\\s.,;:!?)\\]])`, 'g');
    out = out.replace(re, (_, pre) => `${pre}nostr:${npubEncode(pk)}`);
  }
  return out;
}
