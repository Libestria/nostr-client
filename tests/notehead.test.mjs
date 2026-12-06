import test from 'node:test';
import assert from 'node:assert/strict';
import { ui_common as __m1 } from '../app.js';
const {  shortAgo, clientName  } = __m1;
import { nip05check as __m2 } from '../app.js';
const {  checkNip05  } = __m2;

const now = () => Math.floor(Date.now() / 1000);
test('temps abrégé sans « il y a »', () => {
  assert.equal(shortAgo(now() - 5, 'fr'), '5s');
  assert.equal(shortAgo(now() - 125, 'fr'), '2m');
  assert.equal(shortAgo(now() - 3 * 3600 - 10, 'fr'), '3h');
  assert.equal(shortAgo(now() - 2 * 86400 - 10, 'fr'), '2j');
  assert.equal(shortAgo(now() - 2 * 86400 - 10, 'en'), '2d');
  assert.equal(shortAgo(now() + 50, 'fr'), '0s');
});
test('nom du client : étiquette client, texte nettoyé et borné', () => {
  assert.equal(clientName({ tags: [['e', 'x'], ['client', 'Nostur', '31990:…']] }), 'Nostur');
  assert.equal(clientName({ tags: [['client', '  A\u0007B  ']] }), 'AB');
  assert.equal(clientName({ tags: [['client', 'x'.repeat(100)]] }).length, 40);
  assert.equal(clientName({ tags: [['client']] }), null);
  assert.equal(clientName({ tags: [] }), null);
});
test('NIP-05 : ok / bad / unreachable, avec cache sauf si injoignable', async () => {
  const pk = 'a'.repeat(64);
  assert.equal(await checkNip05(pk, 'a@ok.test', { resolve: async () => ({ pubkey: pk }) }), 'ok');
  assert.equal(await checkNip05(pk, 'a@bad.test', { resolve: async () => ({ pubkey: 'b'.repeat(64) }) }), 'bad');
  assert.equal(await checkNip05(pk, 'a@nf.test', { resolve: async () => { throw new Error('not-found'); } }), 'bad');
  let n = 0;
  const down = async () => { n++; throw new Error('http'); };
  assert.equal(await checkNip05(pk, 'a@down.test', { resolve: down }), 'unreachable');
  assert.equal(await checkNip05(pk, 'a@down.test', { resolve: down }), 'unreachable');
  assert.equal(n, 1);   // échec mémorisé : pas de nouvelle requête
  assert.equal(await checkNip05(pk, 'a@ok.test', { resolve: async () => { throw new Error('x'); } }), 'ok');
});

import { ui_common as __m3 } from '../app.js';
const {  fullAgo: fullAgoRaw  } = __m3;
test('temps en toutes lettres', () => {
  const n = Math.floor(Date.now() / 1000);
  const fullAgo = (...a) => fullAgoRaw(...a).replace(/\s/g, ' ');
  assert.equal(fullAgo(n - 2, 'fr'), "À l'instant");
  assert.equal(fullAgo(n - 21, 'fr'), '21 secondes');
  assert.equal(fullAgo(n - 60, 'fr'), '1 minute');
  assert.equal(fullAgo(n - 3 * 3600, 'fr'), '3 heures');
  assert.equal(fullAgo(n - 2 * 86400, 'fr'), '2 jours');
  assert.equal(fullAgo(n - 2 * 86400, 'en', 'Just now'), '2 days');
});
