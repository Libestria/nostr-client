import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_cleanurl as __m1 } from '../app.js';
const {  cleanUrl, cleanText  } = __m1;

test('paramètres de suivi retirés, les autres conservés', () => {
  assert.equal(cleanUrl('https://a.example/p?utm_source=x&id=7&fbclid=abc'), 'https://a.example/p?id=7');
  assert.equal(cleanUrl('https://a.example/p?utm_source=x&utm_medium=y'), 'https://a.example/p');
  assert.equal(cleanUrl('https://www.youtube.com/watch?v=abc&t=30s&si=zzz'), 'https://www.youtube.com/watch?v=abc&t=30s');
  assert.equal(cleanUrl('https://youtu.be/abc?si=zzz'), 'https://youtu.be/abc');
  assert.equal(cleanUrl('https://open.spotify.com/track/1?si=q'), 'https://open.spotify.com/track/1');
  assert.equal(cleanUrl('https://x.com/u/status/1?s=20&t=k'), 'https://x.com/u/status/1');
  assert.equal(cleanUrl('https://a.example/p?q=a+b&gclid=1#part'), 'https://a.example/p?q=a+b#part');
});
test('rien à retirer : chaîne inchangée, sans réécriture', () => {
  for (const u of ['https://a.example', 'https://a.example/?q=é%20x', 'https://a.example/p?si=1', 'https://a.example/x?t=3', 'ftp://a.example/?utm_source=x', 'pas un lien']) assert.equal(cleanUrl(u), u);
});
test('texte : plusieurs liens, ponctuation finale conservée', () => {
  assert.equal(cleanText('Voir https://a.example/p?utm_campaign=z, et (https://b.example/?fbclid=1). Fin'), 'Voir https://a.example/p, et (https://b.example/). Fin');
  assert.equal(cleanText('aucun lien ici'), 'aucun lien ici');
});
