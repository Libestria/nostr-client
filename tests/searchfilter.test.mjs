import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_searchfilter as __m1 } from '../app.js';
const {  parseSearchParams, searchHash, classify, counts, hasMedia  } = __m1;

const A = 'a'.repeat(64), B = 'b'.repeat(64);
const ev = (id, kind, extra = {}) => ({ id: String(id).repeat(64).slice(0, 64), pubkey: A, kind, created_at: 100, tags: [], content: '', ...extra });
test('adresse : saisie et filtre', () => {
  assert.deepEqual(parseSearchParams(['nostr']), { query: 'nostr', filter: 'profiles' });
  assert.deepEqual(parseSearchParams(['nostr', 'f=notes']), { query: 'nostr', filter: 'notes' });
  assert.deepEqual(parseSearchParams(['a', 'b']), { query: 'a/b', filter: 'profiles' });
  assert.deepEqual(parseSearchParams(['f=notes']), { query: 'f=notes', filter: 'profiles' });   // une saisie seule n'est jamais prise pour un filtre
  assert.deepEqual(parseSearchParams(['x', 'f=pirate']), { query: 'x/f=pirate', filter: 'profiles' });
  assert.deepEqual(parseSearchParams(['x', 'f=all']), { query: 'x', filter: 'profiles' });   // ancien lien « Tous » : ouvre les profils
});
test('adresse : construction', () => {
  assert.equal(searchHash('a b'), '#/search/a%20b');
  assert.equal(searchHash('a b', 'media'), '#/search/a%20b/f=media');
  assert.equal(searchHash('x', 'inconnu'), '#/search/x');
  assert.equal(searchHash('x', 'profiles'), '#/search/x');   // profils : filtre par défaut, absent de l'adresse
  assert.equal(searchHash('x', 'all'), '#/search/x');
  assert.equal(searchHash('x', 'notes'), '#/search/x/f=notes');
});
test('médias : image ou vidéo https seulement', () => {
  assert.equal(hasMedia(ev(1, 1, { content: 'voir https://i.test/a.jpg' })), true);
  assert.equal(hasMedia(ev(1, 1, { content: 'https://i.test/v.mp4' })), true);
  assert.equal(hasMedia(ev(1, 1, { content: 'https://i.test/page' })), false);
  assert.equal(hasMedia(ev(1, 1, { content: 'http://i.test/a.jpg' })), false);
});
test('tri par catégorie, dernière version d’un article, un profil par compte', () => {
  const parse = (e) => (e.content ? { name: e.content } : null);
  const events = [
    ev(1, 0, { created_at: 10, content: 'ancien' }), ev(2, 0, { created_at: 20, content: 'récent' }), ev(3, 0, { pubkey: B, created_at: 5, content: '' }),
    ev(4, 1, { created_at: 30, content: 'texte' }), ev(5, 1, { created_at: 40, content: 'photo https://i.test/p.png' }),
    ev(6, 30023, { created_at: 50, tags: [['d', 's']] }), ev(7, 30023, { created_at: 60, tags: [['d', 's']] }), ev(8, 30023, { created_at: 55, tags: [['d', 'autre']] }),
  ];
  const c = classify(events, parse);
  assert.deepEqual(c.profiles.map((x) => x.p.name), ['récent']);
  assert.deepEqual(c.notes.map((n) => n.created_at), [40, 30]);
  assert.deepEqual(c.articles.map((a) => a.created_at), [60, 55]);
  assert.equal(c.media.length, 1);
  assert.deepEqual(counts(c), { all: 5, profiles: 1, notes: 2, articles: 2, media: 1 });
});
