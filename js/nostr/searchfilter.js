// Filtres des résultats de recherche : tri des événements reçus par catégorie. Module sans DOM ; tout le contenu reste non fiable.
import { tokenizeContent } from './content.js';
import { ARTICLE_KIND, addressKey } from './article.js';

export const FILTERS = ['all', 'profiles', 'notes', 'articles', 'media'];
const MARK = /^f=(all|profiles|notes|articles|media)$/;

// #/search/<saisie>[/f=<filtre>] → { query, filter }
export function parseSearchParams(params) {
  const list = [...params];
  let filter = 'all';
  const m = list.length > 1 ? MARK.exec(list[list.length - 1]) : null;
  if (m) { filter = m[1]; list.pop(); }
  return { query: list.join('/'), filter };
}

export const searchHash = (query, filter = 'all') => `#/search/${encodeURIComponent(query)}${filter !== 'all' && FILTERS.includes(filter) ? `/f=${filter}` : ''}`;

export const hasMedia = (ev) => tokenizeContent(ev.content).some((tk) => tk.type === 'link' && (tk.image || tk.video));

const newest = (a, b) => b.created_at - a.created_at;

// events : événements vérifiés ; parse : kind 0 → profil ou null → { profiles: [{ e, p }], notes, articles, media }
export function classify(events, parse) {
  const profiles = [];
  const seen = new Set();
  for (const e of [...events].sort(newest)) {
    if (e.kind !== 0 || seen.has(e.pubkey)) continue;
    seen.add(e.pubkey);
    const p = parse(e);
    if (p) profiles.push({ e, p });
  }
  const notes = events.filter((e) => e.kind === 1).sort(newest);
  const latest = new Map();   // une seule version par article : la plus récente
  for (const e of events) {
    if (e.kind !== ARTICLE_KIND) continue;
    const k = addressKey(e);
    if (!latest.has(k) || latest.get(k).created_at < e.created_at) latest.set(k, e);
  }
  const articles = [...latest.values()].sort(newest);
  return { profiles, notes, articles, media: notes.filter(hasMedia) };
}

export const counts = (c) => ({ all: c.profiles.length + c.notes.length + c.articles.length, profiles: c.profiles.length, notes: c.notes.length, articles: c.articles.length, media: c.media.length });
