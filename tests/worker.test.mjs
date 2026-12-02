// Service d'aperçu (docs/apercu-worker.js) : branche YouTube (oEmbed) et repli sur la page, avec un fetch simulé.
import test from 'node:test';
import assert from 'node:assert/strict';

const mod = await import('../docs/apercu-worker.js');
const worker = mod.default;
const req = (url) => new Request(`https://w.example/?url=${encodeURIComponent(url)}`, { headers: { Origin: 'https://libestria.fr' } });
const realFetch = globalThis.fetch;
const withFetch = async (impl, fn) => { globalThis.fetch = impl; try { return await fn(); } finally { globalThis.fetch = realFetch; } };

const oembed = { title: 'Une vidéo', author_name: 'Ma chaîne', thumbnail_url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg' };

test('YouTube : titre, chaîne et miniature viennent d\'oEmbed', async () => {
  const calls = [];
  const res = await withFetch(async (u) => { calls.push(String(u)); return new Response(JSON.stringify(oembed), { headers: { 'content-type': 'application/json' } }); },
    () => worker.fetch(req('https://www.youtube.com/watch?v=abc')));
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { title: 'Une vidéo', description: 'Ma chaîne', image: 'https://i.ytimg.com/vi/abc/hqdefault.jpg' });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/www\.youtube\.com\/oembed\?format=json&url=/);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://libestria.fr');
});

test('YouTube : youtu.be et shorts passent aussi par oEmbed', async () => {
  for (const u of ['https://youtu.be/abc', 'https://m.youtube.com/watch?v=abc', 'https://www.youtube.com/shorts/abc']) {
    let n = 0;
    const res = await withFetch(async () => { n++; return new Response(JSON.stringify(oembed)); }, () => worker.fetch(req(u)));
    assert.equal(res.status, 200, u);
    assert.equal(n, 1, u);
  }
});

test('YouTube : une miniature hors ytimg.com est ignorée', async () => {
  const bad = { ...oembed, thumbnail_url: 'https://evil.example/x.jpg' };
  const res = await withFetch(async () => new Response(JSON.stringify(bad)), () => worker.fetch(req('https://youtu.be/abc')));
  assert.equal((await res.json()).image, '');
});

test('YouTube : si oEmbed échoue, on essaie la page ; sans balises, 404 « empty » ou 502', async () => {
  const urls = [];
  globalThis.HTMLRewriter = globalThis.HTMLRewriter ?? class { on() { return this; } transform(r) { return r; } };
  const res = await withFetch(async (u) => { urls.push(String(u)); return u.includes('/oembed') ? new Response('', { status: 404 }) : new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); },
    () => worker.fetch(req('https://www.youtube.com/watch?v=gone')));
  assert.equal(urls.length, 2);
  assert.ok(urls[0].includes('/oembed') && urls[1].startsWith('https://www.youtube.com/watch'));
  assert.ok([404, 502].includes(res.status));
});

test('Autres sites : pas d\'appel oEmbed', async () => {
  const urls = [];
  globalThis.HTMLRewriter = globalThis.HTMLRewriter ?? class { on() { return this; } transform(r) { return r; } };
  await withFetch(async (u) => { urls.push(String(u)); return new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }); },
    () => worker.fetch(req('https://exemple.org/page')));
  assert.ok(urls.every((u) => !u.includes('oembed')));
});
