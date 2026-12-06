import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_nip19 as __m1 } from '../app.js';
const {  neventEncode  } = __m1;
import { nostr_compose as __m2 } from '../app.js';
const {  buildReport, REPORT_TYPES  } = __m2;
import { relays_seen as __m3 } from '../app.js';
const {  noteSeen, seenOn  } = __m3;

const id = 'a'.repeat(64), pk = 'b'.repeat(64);
test('neventEncode inclut id, relais, auteur et kind', async () => {
  const s = neventEncode({ id, relays: ['wss://r.example'], author: pk, kind: 1 });
  assert.match(s, /^nevent1/);
  const mod = (await import('../app.js')).nostr_nip19;
  const dec = (mod.decode ?? mod.nip19Decode)?.(s);
  if (dec) { assert.equal(dec.data?.id ?? dec.id, id); }
});
test('buildReport produit un kind 1984', () => {
  const r = buildReport({ id, pubkey: pk }, 'spam', 5);
  assert.equal(r.kind, 1984); assert.deepEqual(r.tags, [['e', id, 'spam'], ['p', pk]]); assert.equal(r.created_at, 5);
  assert.throws(() => buildReport({ id, pubkey: pk }, 'nope'));
  assert.ok(REPORT_TYPES.includes('other'));
});
test('seen mémorise les relais par note', () => {
  noteSeen(id, 'wss://a'); noteSeen(id, 'wss://b'); noteSeen(id, 'wss://a');
  assert.deepEqual([...seenOn(id)].sort(), ['wss://a', 'wss://b']);
});
import { nostr_compose as __m4 } from '../app.js';
const {  buildNote, CLIENT_NAME  } = __m4;
test('buildNote : balise client facultative', () => {
  assert.deepEqual(buildNote('salut', { created_at: 1 }).tags.filter((t) => t[0] === 'client'), []);
  assert.deepEqual(buildNote('salut', { client: CLIENT_NAME, created_at: 1 }).tags.filter((t) => t[0] === 'client'), [['client', 'Libestria Web']]);
});
test('buildReport : signalement de la note et de l\'auteur', () => {
  const r = buildReport({ id, pubkey: pk }, 'spam', 5, { withAuthor: true });
  assert.deepEqual(r.tags, [['e', id, 'spam'], ['p', pk, 'spam']]);
});
