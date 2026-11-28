// Test de joignabilité d'un relais : une connexion WebSocket courte, fermée dès l'ouverture (aucune requête envoyée).
// Résultat booléen : true dès que le relais accepte la connexion (quel que soit le temps de réponse), false s'il est injoignable,
// refuse la connexion ou ne répond pas dans le délai. Au plus `concurrency` tests en parallèle ; résultat mémorisé `ttl` ms.
import { normalizeRelayUrl } from '../nostr/relayurl.js';

export function createProbe({ WS = globalThis.WebSocket, timeout = 5000, ttl = 120000, concurrency = 8, now = () => Date.now() } = {}) {
  const memo = new Map();   // url → { at, promise }
  const waiting = [];
  let running = 0;

  const run = (url) => new Promise((resolve) => {
    let ws, done = false, timer;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { ws?.close(); } catch { /* déjà fermé */ }
      resolve(ok);
    };
    timer = setTimeout(() => finish(false), timeout);
    try { ws = new WS(url); } catch { finish(false); return; }
    ws.onopen = () => finish(true);
    ws.onerror = () => finish(false);
    ws.onclose = () => finish(false);
  });

  const next = () => {
    while (running < concurrency && waiting.length) {
      const job = waiting.shift();
      running += 1;
      run(job.url).then((ok) => { running -= 1; job.resolve(ok); next(); });
    }
  };

  // Retourne une promesse (true/false). Une adresse invalide donne false sans connexion.
  return function probe(raw) {
    const url = normalizeRelayUrl(raw);
    if (!url) return Promise.resolve(false);
    const hit = memo.get(url);
    if (hit && now() - hit.at < ttl) return hit.promise;
    const promise = new Promise((resolve) => { waiting.push({ url, resolve }); next(); });
    memo.set(url, { at: now(), promise });
    return promise;
  };
}

export const probeRelay = createProbe();
