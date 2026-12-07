import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_linkpreview as __m1 } from '../app.js';
const {  validTemplate, buildEndpoint, parsePreview, decodeEntities, firstLinkUrl, previewLinkUrls, DEFAULT_SERVICE  } = __m1;

test('modèle de service : https et {url} obligatoires', () => {
  assert.ok(validTemplate(DEFAULT_SERVICE));
  for (const bad of ['http://a.example/?u={url}', 'https://a.example/', 'javascript:{url}', 'https://u:p@a.example/?u={url}', 42, '']) assert.equal(validTemplate(bad), false, String(bad));
});
test('adresse encodée', () => {
  assert.equal(buildEndpoint('https://s.example/?u={url}', 'https://a.test/x?y=1&z=2'), 'https://s.example/?u=https%3A%2F%2Fa.test%2Fx%3Fy%3D1%26z%3D2');
});
test('lecture du format microlink et du format plat', () => {
  const a = parsePreview({ status: 'success', data: { title: ' Titre\n  long ', description: 'D', image: { url: 'https://i.test/a.jpg' } } }, 'https://www.site.test/p');
  assert.deepEqual(a, { title: 'Titre long', description: 'D', image: 'https://i.test/a.jpg', host: 'site.test' });
  assert.equal(parsePreview({ title: 'T', image: 'https://i.test/b.png' }, 'https://x.test').image, 'https://i.test/b.png');
});
test('aperçu hostile : image non https ignorée, rien d’exploitable → null', () => {
  assert.equal(parsePreview({ title: 'T', image: 'javascript:alert(1)' }, 'https://x.test').image, '');
  assert.equal(parsePreview({ title: 'T', image: 'http://i.test/a.jpg' }, 'https://x.test').image, '');
  assert.equal(parsePreview({ status: 'fail' }, 'https://x.test'), null);
  assert.equal(parsePreview({ description: 'seule' }, 'https://x.test'), null);
  assert.equal(parsePreview(null, 'https://x.test'), null);
});
test('premier lien non image', () => {
  assert.equal(firstLinkUrl([{ type: 'link', url: 'https://a.test/i.png', image: true }, { type: 'link', url: 'https://b.test/', image: false }]), 'https://b.test/');
  assert.equal(firstLinkUrl([{ type: 'text', text: 'x' }]), null);
});

test('previewLinkUrls : tous les liens web, sans doublon ni image, limités', () => {
  const l = (url, x = {}) => ({ type: 'link', url, ...x });
  assert.deepEqual(previewLinkUrls([l('https://a.test/'), l('https://i.test/x.png', { image: true }), l('https://a.test/'), l('https://b.test/')]), ['https://a.test/', 'https://b.test/']);
  assert.equal(previewLinkUrls(Array.from({ length: 14 }, (_, i) => l(`https://s${i}.test/`))).length, 10);
});

test('service par défaut : Worker libestria ; l\'ancien réglage microlink est remplacé', async () => {
  assert.equal(DEFAULT_SERVICE, 'https://apercu-libestria.libestria.workers.dev/?url={url}');
  globalThis.localStorage = { _v: JSON.stringify({ previewService: 'https://api.microlink.io/?url={url}' }), getItem() { return this._v; }, setItem(k, v) { this._v = v; } };
  globalThis.navigator ??= { language: 'fr' };
  const { loadSettings } = (await import('../app.js')).storage_settings;
  assert.equal(loadSettings().previewService, DEFAULT_SERVICE);
  globalThis.localStorage._v = JSON.stringify({ previewService: 'https://autre.example.org/?u={url}' });
  assert.equal(loadSettings().previewService, 'https://autre.example.org/?u={url}');
});

test('entités HTML décodées dans titre et description', () => {
  const p = parsePreview({ title: 'L&rsquo;av&egrave;nement de l&#039;IA &amp; du cloud &#x1F600;', description: '&quot;Vos groupes&quot; &laquo;&nbsp;test&nbsp;&raquo; inf&eacute;rence' }, 'https://x.test');
  assert.equal(p.title, 'L\u2019av\u00e8nement de l\'IA & du cloud \u{1F600}');
  // l'espace insécable devient une espace normale (nettoyage existant)
  assert.equal(p.description, '"Vos groupes" \u00ab test \u00bb inf\u00e9rence');
});
test('décodage des entités : une seule passe, inconnues et invalides conservées, rien d’exécutable', () => {
  assert.equal(decodeEntities('&amp;quot;'), '&quot;');
  assert.equal(decodeEntities('&inconnue; &#0; &#xD800; &#99999999; &'), '&inconnue; &#0; &#xD800; &#99999999; &');
  assert.equal(decodeEntities('&lt;script&gt;alert(1)&lt;/script&gt;'), '<script>alert(1)</script>');   // reste du texte : l'affichage utilise textContent
  assert.equal(decodeEntities('sans entité'), 'sans entité');
  assert.equal(decodeEntities(undefined), undefined);
});
