// Service NIP-05 pour le client Nostr — à déployer comme « Worker » Cloudflare (séparé du Worker d'aperçu de liens).
// Le navigateur ne peut pas lire le fichier /.well-known/nostr.json de beaucoup de sites (règle CORS) : ce Worker le lit à sa place.
// Appel : GET https://<ton-worker>.workers.dev/?domain=primal.net&name=alice
// Réponse : { "pubkey": "<hex>", "relays": ["wss://..."] }   — le Worker ne décide de rien : le navigateur compare la clé.
// Erreurs : 400 (paramètres), 403 (origine), 404 (nom absent du fichier), 502 (site injoignable, redirection, fichier invalide ou trop gros).

// Seul ce site a le droit d'appeler le service. Ajoute ton adresse si elle change.
const ALLOWED_ORIGINS = ['https://libestria.fr'];

const TIMEOUT_MS = 7000;

function json(body, status, origin, ttl = 86400) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'access-control-allow-origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
      'access-control-allow-methods': 'GET, OPTIONS',
      vary: 'Origin',
      'cache-control': status === 200 ? `public, max-age=${ttl}` : 'no-store',
    },
  });
}

const NIP05_MAX_BYTES = 1_000_000;   // certains hébergeurs renvoient toute leur liste : on accepte jusqu'à 1 Mo
const NIP05_NAME = /^[a-z0-9._-]{1,64}$/;
const NIP05_DOMAIN = /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

async function readText(res, max) {
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { reader.cancel().catch(() => {}); throw new Error('too-large'); }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.length; }
  return new TextDecoder().decode(all);
}

async function nip05(params, origin) {
  const name = (params.get('name') || '').trim().toLowerCase();
  const domain = (params.get('domain') || '').trim().toLowerCase();
  if (!NIP05_NAME.test(name) || !NIP05_DOMAIN.test(domain) || /\.(local|internal|localhost|lan|home|corp)$/.test(domain)) return json({ error: 'params' }, 400, origin);

  let res;
  try {
    res = await fetch(`https://${domain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (compatible; NostrClientNip05/1.0)' },
      redirect: 'manual',   // la spécification NIP-05 interdit de suivre les redirections
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cf: { cacheTtl: 3600, cacheEverything: true },
    });
  } catch { return json({ error: 'fetch' }, 502, origin); }
  if (res.status >= 300 && res.status < 400) return json({ error: 'redirect' }, 502, origin);
  if (!res.ok) return json({ error: 'http' }, 502, origin);

  let data;
  try { data = JSON.parse(await readText(res, NIP05_MAX_BYTES)); }
  catch (e) { return json({ error: e?.message === 'too-large' ? 'too-large' : 'json' }, 502, origin); }

  const names = data && typeof data.names === 'object' && data.names ? data.names : {};
  const pubkey = Object.hasOwn(names, name) && typeof names[name] === 'string' ? names[name].toLowerCase() : '';
  if (!/^[0-9a-f]{64}$/.test(pubkey)) return json({ error: 'not-found' }, 404, origin);
  const list = data.relays && typeof data.relays === 'object' && Object.hasOwn(data.relays, pubkey) ? data.relays[pubkey] : [];
  const relays = Array.isArray(list) ? list.filter((r) => typeof r === 'string' && /^wss:\/\/\S+$/.test(r)).slice(0, 8) : [];
  return json({ pubkey, relays }, 200, origin, 3600);
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return json({}, 204, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: 'origin' }, 403, origin);
    if (request.method !== 'GET') return json({ error: 'method' }, 405, origin);
    return nip05(new URL(request.url).searchParams, origin);
  },
};
