import test from 'node:test';
import assert from 'node:assert/strict';
import { nostr_blossom as __m1 } from '../app.js';
const {  normalizeServerUrl, mediaKind, sha256Hex, authTemplate, authHeader, base64url, putBlob, uploadFirst, imetaTag  } = __m1;
import { nostr_compose as __m2 } from '../app.js';
const {  buildNote  } = __m2;
import { netinfo as __m3 } from '../app.js';
const {  imetaDims  } = __m3;

const blob = new Blob(['bonjour'], { type: 'image/png' });
const reply = (status, body) => async () => ({ ok: status >= 200 && status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });

test('adresse de serveur : https seulement, pas de réseau local, normalisée', () => {
  assert.equal(normalizeServerUrl(' https://Blossom.Exemple.com/ '), 'https://blossom.exemple.com');
  assert.equal(normalizeServerUrl('https://cdn.exemple.com/media/'), 'https://cdn.exemple.com/media');
  for (const bad of ['http://a.example.com', 'https://localhost', 'https://192.168.1.2', 'https://u:p@a.example.com', 'https://a.example.com/?x=1', 'blossom', '']) assert.equal(normalizeServerUrl(bad), null, bad);
});
test('types de fichiers : images, GIF, vidéos ; SVG et autres refusés ; type vide → extension', () => {
  assert.deepEqual(mediaKind({ type: 'image/jpeg', name: 'a.jpg' }), { kind: 'image', type: 'image/jpeg' });
  assert.deepEqual(mediaKind({ type: '', name: 'IMG_1.HEIC' }), { kind: 'image', type: 'image/heic' });
  assert.deepEqual(mediaKind({ type: 'image/gif' }), { kind: 'gif', type: 'image/gif' });
  assert.deepEqual(mediaKind({ type: 'video/quicktime', name: 'a.mov' }), { kind: 'video', type: 'video/quicktime' });
  for (const [type, name] of [['video/mp4', 'a.mp4'], ['', 'a.m4v'], ['video/webm', 'a.webm'], ['', 'A.MOV']]) assert.equal(mediaKind({ type, name }).kind, 'video', name);
  for (const f of [{ type: 'video/x-matroska', name: 'a.mkv' }, { type: '', name: 'a.avi' }, { type: 'video/x-msvideo', name: 'a.avi' }, { type: 'image/svg+xml', name: 'a.svg' }, { type: 'application/pdf', name: 'a.pdf' }, { type: '', name: 'a.txt' }]) assert.equal(mediaKind(f), null);
});
test('empreinte SHA-256 (vecteur connu)', async () => {
  assert.equal(await sha256Hex(new Blob(['abc'])), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
test('autorisation : kind 24242, t=upload, x=empreinte, expiration 5 min, base64url sans remplissage', () => {
  const h = 'a'.repeat(64);
  const a = authTemplate(h, 1000);
  assert.deepEqual(a, { kind: 24242, created_at: 1000, content: 'Upload', tags: [['t', 'upload'], ['x', h], ['expiration', '1300']] });
  assert.throws(() => authTemplate('xyz'), /bad-hash/);
  const header = authHeader({ id: '?>?', a: 'é' });
  assert.match(header, /^Nostr [A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(header.slice(6), 'base64url').toString('utf8')), { id: '?>?', a: 'é' });
  assert.equal(base64url('a'), 'YQ');
});
test('envoi : PUT /upload avec Authorization, sans cookies ; réponse contrôlée', async () => {
  const hash = await sha256Hex(blob);
  let seen;
  const fetchFn = async (url, init) => { seen = { url, init }; return reply(201, { url: 'https://cdn.exemple.com/x.png', sha256: hash })(); };
  const r = await putBlob('https://blossom.exemple.com', blob, { type: 'image/png', hash, event: { kind: 24242 }, fetchFn });
  assert.equal(seen.url, 'https://blossom.exemple.com/upload');
  assert.equal(seen.init.method, 'PUT');
  assert.equal(seen.init.credentials, 'omit');
  assert.equal(seen.init.headers['Content-Type'], 'image/png');
  assert.match(seen.init.headers.Authorization, /^Nostr /);
  assert.equal(r.url, 'https://cdn.exemple.com/x.png');
});
test('réponse refusée : mauvais hash, URL non https, JSON invalide, statut HTTP', async () => {
  const hash = await sha256Hex(blob);
  const run = (f) => putBlob('https://s.exemple.com', blob, { type: 'image/png', hash, event: {}, fetchFn: f });
  await assert.rejects(run(reply(200, { url: 'https://c.exemple.com/x', sha256: 'b'.repeat(64) })), /bad-response/);
  await assert.rejects(run(reply(200, { url: 'http://c.exemple.com/x', sha256: hash })), /bad-response/);
  await assert.rejects(run(reply(200, 'pas du json')), /bad-response/);
  await assert.rejects(run(reply(402, {})), (e) => e.message === 'http' && e.status === 402);
  await assert.rejects(run(async () => { throw new TypeError('Failed to fetch'); }), /network/);
});
test('repli : le serveur suivant est essayé ; échec général listé par serveur', async () => {
  const hash = await sha256Hex(blob);
  const tried = [];
  const fetchFn = async (url) => (url.startsWith('https://a.') ? reply(402, {})() : reply(201, { url: 'https://b.exemple.com/x.png', sha256: hash })());
  const ok = await uploadFirst(['https://a.exemple.com', 'https://b.exemple.com'], blob, { type: 'image/png', hash, event: {}, fetchFn, onTry: (s) => tried.push(s) });
  assert.deepEqual(tried, ['https://a.exemple.com', 'https://b.exemple.com']);
  assert.equal(ok.server, 'https://b.exemple.com');
  await assert.rejects(uploadFirst(['https://a.exemple.com', 'https://c.exemple.com'], blob, { type: 'image/png', hash, event: {}, fetchFn: reply(500, {}) }),
    (e) => e.message === 'ALL_FAILED' && e.failures.length === 2 && e.failures[0].status === 500);
});
test('annulation : pas de repli sur le serveur suivant', async () => {
  const ctl = new AbortController();
  const fetchFn = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))));
  const p = uploadFirst(['https://a.exemple.com', 'https://b.exemple.com'], blob, { type: 'image/png', hash: 'a'.repeat(64), event: {}, fetchFn, signal: ctl.signal });
  ctl.abort();
  await assert.rejects(p, /cancel/);
});
test('imeta : dimensions relues par le fil ; ajoutée à la note seulement si l\'adresse est dans le texte', () => {
  const url = 'https://cdn.exemple.com/x.png';
  const tag = imetaTag({ url, type: 'image/png', sha256: 'a'.repeat(64), size: 7 }, { w: 800, h: 600 });
  assert.deepEqual(tag, ['imeta', `url ${url}`, 'm image/png', `x ${'a'.repeat(64)}`, 'size 7', 'dim 800x600']);
  assert.deepEqual(imetaDims([tag]).get(url), { w: 800, h: 600 });
  assert.ok(buildNote(`voici ${url}`, { media: [tag] }).tags.some((t) => t[0] === 'imeta'));
  assert.ok(!buildNote('texte sans l\'adresse', { media: [tag] }).tags.some((t) => t[0] === 'imeta'));
  assert.ok(!buildNote(`voici ${url}`, { media: [['e', 'x']] }).tags.some((t) => t[0] === 'e'));
});

import { nostr_blossom as __m4 } from '../app.js';
const {  mirrorBlob, mirrorAll, serverListTemplate, parseServerList  } = __m4;

test('copie (BUD-04) : PUT /mirror avec {"url"}, autorisation réutilisée ; un échec n\'empêche pas les autres', async () => {
  const calls = [];
  const fetchFn = async (url, init) => { calls.push({ url, init }); return url.startsWith('https://bad.') ? { ok: false, status: 502 } : { ok: true, status: 201 }; };
  const r = await mirrorAll(['https://a.exemple.com', 'https://bad.exemple.com'], 'https://cdn.exemple.com/x.png', { event: { kind: 24242 }, fetchFn });
  assert.deepEqual(r, [{ server: 'https://a.exemple.com', ok: true }, { server: 'https://bad.exemple.com', ok: false, code: 'http', status: 502 }]);
  assert.equal(calls[0].url, 'https://a.exemple.com/mirror');
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(calls[0].init.body, '{"url":"https://cdn.exemple.com/x.png"}');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.match(calls[0].init.headers.Authorization, /^Nostr /);
  const net = await mirrorAll(['https://a.exemple.com'], 'https://c.exemple.com/x', { event: {}, fetchFn: async () => { throw new TypeError('x'); } });
  assert.equal(net[0].code, 'network');
  await assert.rejects(mirrorBlob('https://a.exemple.com', 'https://c.exemple.com/x', { event: {}, fetchFn: async () => ({ ok: false, status: 409 }) }), (e) => e.status === 409);
});
test('liste kind 10063 : balises server dans l\'ordre, contenu vide ; lecture filtrée', () => {
  const t = serverListTemplate(['https://A.exemple.com/', 'https://b.exemple.com', 'http://non.exemple.com', 'https://A.exemple.com'], 5);
  assert.deepEqual(t, { kind: 10063, created_at: 5, content: '', tags: [['server', 'https://a.exemple.com'], ['server', 'https://b.exemple.com']] });
  assert.throws(() => serverListTemplate(['http://x.exemple.com']), /EMPTY/);
  const ev = { kind: 10063, tags: [['server', 'https://b.exemple.com'], ['x', 'y'], ['server', 'http://mauvais.exemple.com'], ['server', 'https://localhost'], ['server', 'https://b.exemple.com/'], ['server', 'https://a.exemple.com']] };
  assert.deepEqual(parseServerList(ev), ['https://b.exemple.com', 'https://a.exemple.com']);
  assert.deepEqual(parseServerList({ kind: 1, tags: [['server', 'https://a.exemple.com']] }), []);
});
