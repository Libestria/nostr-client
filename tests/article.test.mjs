import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_article as __m1 } from '../app.js';
const {  articleMeta, addressKey, readMinutes, MAX_TOPICS  } = __m1;

const ev = (tags, extra = {}) => ({ id: '1'.repeat(64), pubkey: 'a'.repeat(64), kind: 30023, created_at: 100, content: 'corps', tags, ...extra });
test('métadonnées d’article', () => {
  const m = articleMeta(ev([['d', 'mon-slug'], ['title', ' Novo\nJogos '], ['summary', 'Résumé'], ['image', 'https://i.test/a.jpg'], ['t', 'Games'], ['t', 'games'], ['t', 'cinema'], ['published_at', '50']]));
  assert.deepEqual(m, { id: 'mon-slug', title: 'Novo Jogos', summary: 'Résumé', image: 'https://i.test/a.jpg', tags: ['games', 'cinema'], published: 50 });
});
test('image non https ignorée, valeurs absentes tolérées', () => {
  assert.equal(articleMeta(ev([['image', 'javascript:alert(1)']])).image, '');
  assert.equal(articleMeta(ev([['image', 'http://i.test/a.jpg']])).image, '');
  const m = articleMeta(ev([]));
  assert.equal(m.title, ''); assert.deepEqual(m.tags, []); assert.equal(m.published, 100);
});
test('durée de lecture : 230 mots par minute, arrondie vers le haut, au moins 1', () => {
  assert.equal(readMinutes(''), 1);
  assert.equal(readMinutes(undefined), 1);
  assert.equal(readMinutes('mot '.repeat(230)), 1);
  assert.equal(readMinutes('mot '.repeat(231)), 2);
  assert.equal(readMinutes('mot\n'.repeat(1380)), 6);
});
test('thèmes : jusqu’à 50 lus, doublons ignorés ; résumé long conservé', () => {
  const tags = Array.from({ length: 80 }, (_, i) => ['t', `theme${i}`]);
  assert.equal(articleMeta(ev(tags)).tags.length, MAX_TOPICS);
  assert.equal(MAX_TOPICS, 50);
  assert.equal(articleMeta(ev([['summary', 'x'.repeat(900)]])).summary.length, 900);
  assert.equal(articleMeta(ev([['summary', 'x'.repeat(5000)]])).summary.length, 1000);
});
test('même article = même adresse', () => {
  assert.equal(addressKey(ev([['d', 'x']])), addressKey(ev([['d', 'x']], { id: '2'.repeat(64), created_at: 200 })));
  assert.notEqual(addressKey(ev([['d', 'x']])), addressKey(ev([['d', 'y']])));
});

import { nostr_noteinfo as __m2 } from '../app.js';
const {  parseRepost, replyInfo  } = __m2;
import { nostr_content as __m3 } from '../app.js';
const {  tokenizeContent, quoteRefs  } = __m3;
import { nostr_nip19 as __m4 } from '../app.js';
const {  noteEncode, naddrEncode  } = __m4;

const H = (c) => c.repeat(64);
const inner = { id: H('1'), pubkey: H('2'), kind: 1, created_at: 5, tags: [], content: 'x', sig: H('f') + H('f') };
test('repost : note d’origine extraite, incohérences refusées', () => {
  assert.equal(parseRepost({ kind: 6, tags: [['e', H('1')]], content: JSON.stringify(inner) }).id, H('1'));
  assert.equal(parseRepost({ kind: 6, tags: [['e', H('3')]], content: JSON.stringify(inner) }), null);
  assert.equal(parseRepost({ kind: 6, tags: [], content: 'pas du json' }), null);
  assert.equal(parseRepost({ kind: 6, tags: [], content: JSON.stringify({ ...inner, kind: 7 }) }), null);
  assert.equal(parseRepost({ kind: 7, tags: [], content: JSON.stringify(inner) }), null);
});
test('réponse : marqueur reply, sinon dernière étiquette e, mentions ignorées', () => {
  assert.deepEqual(replyInfo({ tags: [['e', H('a'), '', 'root'], ['e', H('b'), '', 'reply'], ['p', H('c')]] }), { parentId: H('b'), parentAuthor: H('c') });
  assert.equal(replyInfo({ tags: [['e', H('a')], ['e', H('b')]] }).parentId, H('b'));
  assert.equal(replyInfo({ tags: [['e', H('a'), '', 'mention']] }), null);
  assert.equal(replyInfo({ tags: [['p', H('c')]] }), null);
});
test('références citées : note, nevent, naddr, sans doublon', () => {
  const n = noteEncode(H('4')), a = naddrEncode({ identifier: 'jv', pubkey: H('5'), kind: 30023, relays: [] });
  const refs = quoteRefs(tokenizeContent(`voir nostr:${n} et nostr:${a} et nostr:${n}`));
  assert.deepEqual(refs, [{ id: H('4') }, { kind: 30023, pubkey: H('5'), identifier: 'jv' }]);
});

import { nostr_thread as __m5 } from '../app.js';
const {  flatThread  } = __m5;
test('fil plat : ordre chronologique et liens parent → réponse', () => {
  const mk = (id, at, tags) => ({ id: id.repeat(64), kind: 1, created_at: at, tags, content: '', pubkey: H('9'), sig: '' });
  const root = mk('a', 10, []);
  const r1 = mk('b', 20, [['e', root.id, '', 'root']]);
  const r2 = mk('c', 30, [['e', root.id, '', 'root'], ['e', r1.id, '', 'reply']]);
  const other = mk('d', 40, [['e', root.id, '', 'root']]);
  const flat = flatThread([other, r2, root, r1, r1]);
  assert.deepEqual(flat.map((x) => x.event.id[0]), ['a', 'b', 'c', 'd']);
  assert.deepEqual(flat.map((x) => [x.linkedPrev, x.linkedNext]), [[false, true], [true, true], [true, false], [false, false]]);
});
