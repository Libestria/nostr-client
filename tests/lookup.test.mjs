import test from 'node:test';
import assert from 'node:assert/strict';
import { relays_lookup as __m1 } from '../app.js';
const {  createLookup  } = __m1;

const A = 'a'.repeat(64), B = 'b'.repeat(64);
const ev = (id, pubkey, kind, created_at) => ({ id: id.repeat(64).slice(0, 64), pubkey, kind, created_at, tags: [], content: '', sig: 'f'.repeat(128) });

// Faux WebSocket : chaque relais répond selon `behaviour(url, msg) → messages`
function fakeWS(behaviour, log = []) {
  return class {
    constructor(url) { this.url = url; log.push({ open: url }); setTimeout(() => this.onopen?.(), 1); }
    send(raw) { const msg = JSON.parse(raw); log.push({ url: this.url, msg }); for (const r of behaviour(this.url, msg) ?? []) setTimeout(() => this.onmessage?.({ data: JSON.stringify(r) }), 1); }
    close() { this.closed = true; log.push({ close: this.url }); }
  };
}

test('lookupLatest : version la plus récente et valide parmi les relais d\'amorçage', async () => {
  const log = [];
  const WS = fakeWS((url, msg) => {
    if (msg[0] !== 'REQ') return [];
    const old = ev('1', A, 3, 100), recent = ev('2', A, 3, 200), bad = ev('3', A, 3, 300);
    const evs = url.includes('a.') ? [old] : url.includes('b.') ? [recent, bad] : [ev('4', B, 3, 999)];   // ev de B : hors filtre
    return [...evs.map((e) => ['EVENT', msg[1], e]), ['EOSE', msg[1]]];
  }, log);
  const { lookupLatest } = createLookup({ boot: async () => ['wss://a.test', 'wss://b.test', 'wss://c.test'], WS, verify: async (e) => e.id[0] !== '3', windowMs: 5 });
  const best = await lookupLatest(3, A);
  assert.equal(best.created_at, 200);
  assert.equal((await lookupLatest(3, A)), best, 'résultat mémorisé');
  assert.equal(log.filter((l) => l.open).length, 3, 'une connexion par relais');
  assert.ok(log.filter((l) => l.close).length >= 3, 'connexions fermées');
});

test('demandes groupées : une seule connexion par relais pour plusieurs demandes', async () => {
  const log = [];
  const WS = fakeWS((url, msg) => (msg[0] === 'REQ' ? [['EOSE', msg[1]]] : msg[0] === 'COUNT' ? [['COUNT', msg[1], { count: url.includes('a.') ? 12 : 1500 }]] : []), log);
  const { lookupLatest, lookupCount } = createLookup({ boot: async () => ['wss://a.test', 'wss://b.test'], WS, windowMs: 20 });
  const [x, y, n] = await Promise.all([lookupLatest(0, A), lookupLatest(10002, A), lookupCount({ kinds: [3], '#p': [A] })]);
  assert.equal(x, null); assert.equal(y, null);
  assert.equal(n, 1500, 'plus grande valeur COUNT');
  assert.equal(log.filter((l) => l.open).length, 2);
});

test('relais injoignable ou illisible : résultat vide sans erreur', async () => {
  const WS = class { constructor() { throw new Error('refusé'); } };
  const { lookupLatest, lookupCount, lookupProfiles } = createLookup({ boot: async () => ['wss://a.test'], WS, windowMs: 5 });
  assert.equal(await lookupLatest(3, A), null);
  assert.equal(await lookupCount({ kinds: [3] }), null);
  assert.deepEqual(await lookupProfiles([A]), []);
  const none = createLookup({ boot: async () => { throw new Error('x'); }, WS, windowMs: 5 });
  assert.equal(await none.lookupLatest(3, B), null);
});

test('lookupProfiles : un profil vérifié par compte', async () => {
  const WS = fakeWS((url, msg) => (msg[0] === 'REQ' ? [['EVENT', msg[1], ev('5', A, 0, 10)], ['EVENT', msg[1], ev('6', A, 0, 20)], ['EVENT', msg[1], ev('7', B, 0, 5)], ['EOSE', msg[1]]] : []));
  const { lookupProfiles } = createLookup({ boot: async () => ['wss://a.test'], WS, verify: async (e) => e.id[0] !== '7', windowMs: 5 });
  const out = await lookupProfiles([A, B]);
  assert.deepEqual(out.map((e) => e.created_at), [20]);
});
