// Notifications : classement des événements qui visent l'utilisateur (fonctions pures).
const HEX64 = /^[0-9a-f]{64}$/;
const lastE = (tags) => [...tags].reverse().find((t) => t[0] === 'e' && HEX64.test(t[1] ?? ''))?.[1] ?? null;
const rootOrReply = (tags) => {
  const e = tags.filter((t) => t[0] === 'e' && HEX64.test(t[1] ?? ''));
  return (e.find((t) => t[3] === 'reply') ?? e.at(-1))?.[1] ?? null;
};

export const NOTIF_KINDS = [1, 3, 6, 7, 16, 9735];

// Onglets de la page Notifications : type → groupe.
export const GROUPS = ['mentions', 'reactions', 'reposts', 'zaps', 'follows'];
const GROUP_OF = { mention: 'mentions', reply: 'mentions', reaction: 'reactions', repost: 'reposts', zap: 'zaps', follow: 'follows' };
export const groupOf = (type) => GROUP_OF[type] ?? 'mentions';

// → { type: 'mention'|'reply'|'repost'|'reaction'|'zap', actor, target, emoji? } ou null
// (les zaps doivent encore être vérifiés auprès du fournisseur Lightning).
export function classify(ev, me) {
  if (!ev || ev.pubkey === me || !Array.isArray(ev.tags) || !ev.tags.some((t) => t[0] === 'p' && t[1] === me)) return null;
  switch (ev.kind) {
    case 1: { const target = rootOrReply(ev.tags); return { type: target ? 'reply' : 'mention', actor: ev.pubkey, target }; }
    case 6: case 16: return { type: 'repost', actor: ev.pubkey, target: lastE(ev.tags) };
    case 7: {
      if (ev.content === '-') return null;
      const emoji = ev.content === '+' || ev.content === '' ? '❤️' : String(ev.content).slice(0, 24);
      return { type: 'reaction', actor: ev.pubkey, target: lastE(ev.tags), emoji };
    }
    case 9735: return { type: 'zap', actor: ev.pubkey, target: lastE(ev.tags) };
    case 3: return { type: 'follow', actor: ev.pubkey, target: null };   // liste de suivis qui contient l'utilisateur
    default: return null;
  }
}

// Regroupe les notifications d'une liste (déjà triée, la plus récente d'abord) : réactions, reposts et zaps visant la même note
// forment une seule entrée. Mentions, réponses et abonnés restent séparés.
// → [{ type, target, items, actors (sans doublon, ordre d'arrivée), created_at (la plus récente), sats }]
const GROUPABLE = new Set(['reaction', 'repost', 'zap']);
export function groupNotifs(items) {
  const out = [], byKey = new Map();
  for (const n of items) {
    let g = GROUPABLE.has(n.type) && n.target ? byKey.get(`${n.type}|${n.target}`) : null;
    if (!g) {
      g = { type: n.type, target: n.target ?? null, items: [], actors: [], created_at: n.created_at, sats: 0 };
      out.push(g);
      if (GROUPABLE.has(n.type) && n.target) byKey.set(`${n.type}|${n.target}`, g);
    }
    g.items.push(n);
    if (!g.actors.includes(n.actor)) g.actors.push(n.actor);
    g.created_at = Math.max(g.created_at, n.created_at);
    if (n.sats != null) g.sats += n.sats;
  }
  return out;
}
