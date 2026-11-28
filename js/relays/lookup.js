// Recherche ponctuelle sur les relais d'amorçage : listes (abonnements, blocage, favoris, relais…), profils, COUNT (NIP-45).
// Connexions TEMPORAIRES, fermées dès la réponse ; les demandes faites à moins de 120 ms d'intervalle partent ensemble
// (une seule connexion par relais). Ces relais ne sont jamais affichés. Chaque événement est contrôlé (forme, filtre) et seul
// le gagnant est vérifié (signature) avant d'être rendu.
import { isValidShape, matchesAny } from '../nostr/events.js';
import { normalizeRelayUrl } from '../nostr/relayurl.js';

const DEFAULTS = { windowMs: 120, concurrency: 16, connectTimeout: 6000, fetchTimeout: 6000, maxEvents: 400, ttl: 120000 };

function runRelay(url, tasks, { WS, connectTimeout, fetchTimeout, maxEvents }) {
  return new Promise((resolve) => {
    let ws, done = false, t1, t2;
    const open = new Map();   // id de demande → tâche en attente
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t1); clearTimeout(t2);
      try { ws?.close(); } catch { /* déjà fermé */ }
      resolve();
    };
    const settle = (id) => { open.delete(id); if (!open.size) finish(); };
    t1 = setTimeout(finish, connectTimeout);
    try { ws = new WS(url); } catch { return finish(); }
    ws.onopen = () => {
      clearTimeout(t1);
      t2 = setTimeout(finish, fetchTimeout);   // connecté : une réponse partielle compte
      tasks.forEach((task, i) => {
        const id = `l${i.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        open.set(id, task);
        try { ws.send(JSON.stringify(task.type === 'count' ? ['COUNT', id, task.filter] : ['REQ', id, ...task.filters])); } catch { finish(); }
      });
      if (!tasks.length) finish();
    };
    ws.onmessage = (m) => {
      let msg;
      try { msg = JSON.parse(m.data); } catch { return; }
      if (!Array.isArray(msg)) return;
      const task = open.get(msg[1]);
      if (!task) return;
      if (msg[0] === 'EVENT' && task.type === 'req') {
        const ev = msg[2];
        if (task.events.size < maxEvents && isValidShape(ev) && matchesAny(ev, task.filters)) task.events.set(ev.id, ev);
      } else if (msg[0] === 'COUNT' && task.type === 'count') {
        const n = msg[2]?.count;
        if (Number.isSafeInteger(n) && n >= 0) task.value = Math.max(task.value ?? 0, n);
        settle(msg[1]);
      } else if (msg[0] === 'EOSE' || msg[0] === 'CLOSED') settle(msg[1]);
    };
    ws.onerror = () => {};
    ws.onclose = finish;
  });
}

export function createLookup(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const bootList = o.boot ?? (() => import('../account.js').then((m) => m.bootRelays()));
  const verify = o.verify ?? ((ev) => import('../nostr/verifier.js').then((m) => m.verifyEvent(ev)));
  const WS = () => o.WS ?? globalThis.WebSocket;
  const memo = new Map();   // "kind:pubkey" → { at, promise }
  let batch = null;

  async function flush(tasks) {
    let urls = [];
    try { urls = [...new Set((await bootList()).map(normalizeRelayUrl).filter(Boolean))]; } catch { /* amorçage indisponible */ }
    let next = 0;
    const worker = async () => { while (next < urls.length) await runRelay(urls[next++], tasks, { ...o, WS: WS() }); };
    await Promise.all(Array.from({ length: Math.min(o.concurrency, urls.length) }, worker));
    for (const task of tasks) task.resolve(task.type === 'count' ? task.value : [...task.events.values()]);
  }

  function enqueue(task) {
    return new Promise((resolve) => {
      task.resolve = resolve;
      if (!batch) { batch = { tasks: [] }; const b = batch; setTimeout(() => { batch = null; flush(b.tasks); }, o.windowMs); }
      batch.tasks.push(task);
    });
  }

  // Événements correspondant aux filtres (dédoublonnés, non vérifiés)
  const lookupEvents = (filters) => enqueue({ type: 'req', filters: (Array.isArray(filters) ? filters : [filters]).slice(0, 10), events: new Map() });
  // Plus grande valeur COUNT reçue, ou null
  const lookupCount = (filter) => enqueue({ type: 'count', filter, value: null });
  // Version la plus récente (signature vérifiée) d'un événement remplaçable, ou null ; résultat gardé 2 minutes
  function lookupLatest(kind, pubkey) {
    const key = `${kind}:${pubkey}`, hit = memo.get(key);
    if (hit && Date.now() - hit.at < o.ttl) return hit.promise;
    const promise = (async () => {
      const evs = (await lookupEvents([{ kinds: [kind], authors: [pubkey], limit: 3 }])).filter((e) => e.kind === kind && e.pubkey === pubkey)
        .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1)).slice(0, 3);
      for (const ev of evs) { try { if (await verify(ev)) return ev; } catch { /* suivant */ } }
      return null;
    })();
    memo.set(key, { at: Date.now(), promise });
    return promise;
  }
  // Profils (kind 0) de plusieurs comptes : une version vérifiée par compte → [événement]
  async function lookupProfiles(pubkeys) {
    const authors = [...new Set(pubkeys)].slice(0, 50);
    if (!authors.length) return [];
    const best = new Map();
    for (const ev of await lookupEvents([{ kinds: [0], authors, limit: authors.length * 2 }])) {
      const cur = best.get(ev.pubkey);
      if (ev.kind === 0 && (!cur || ev.created_at > cur.created_at)) best.set(ev.pubkey, ev);
    }
    const out = [];
    for (const ev of best.values()) { try { if (await verify(ev)) out.push(ev); } catch { /* ignoré */ } }
    return out;
  }
  return { lookupEvents, lookupCount, lookupLatest, lookupProfiles };
}

export const { lookupEvents, lookupCount, lookupLatest, lookupProfiles } = createLookup();
