import test from 'node:test';
import assert from 'node:assert/strict';
import { relays_probe as __m1 } from '../app.js';
const {  createProbe  } = __m1;

class FakeWS {
  static mode = new Map();   // url → 'open' | 'error' | 'close' | 'hang' | 'throw'
  static made = [];
  constructor(url) {
    const mode = FakeWS.mode.get(url);
    if (mode === 'throw') throw new Error('refusé');
    FakeWS.made.push(url);
    this.url = url;
    setTimeout(() => {
      if (mode === 'open') this.onopen?.();
      else if (mode === 'error') this.onerror?.();
      else if (mode === 'close') this.onclose?.();
    }, 5);
  }
  close() { this.closed = true; }
}

test('relais joignable : true, quel que soit le temps de réponse', async () => {
  FakeWS.mode.set('wss://ok.example.com', 'open');
  const probe = createProbe({ WS: FakeWS, timeout: 200 });
  assert.equal(await probe('wss://ok.example.com'), true);
});

test('erreur, fermeture, exception ou silence : false', async () => {
  for (const [u, m] of [['wss://e.example.com', 'error'], ['wss://c.example.com', 'close'], ['wss://t.example.com', 'throw'], ['wss://h.example.com', 'hang']]) FakeWS.mode.set(u, m);
  const probe = createProbe({ WS: FakeWS, timeout: 60 });
  for (const u of ['wss://e.example.com', 'wss://c.example.com', 'wss://t.example.com', 'wss://h.example.com']) assert.equal(await probe(u), false, u);
});

test('adresse invalide ou locale : false sans connexion', async () => {
  FakeWS.made.length = 0;
  const probe = createProbe({ WS: FakeWS, timeout: 60 });
  assert.equal(await probe('ws://clair.example.com'), false);
  assert.equal(await probe('wss://192.168.1.5'), false);
  assert.equal(FakeWS.made.length, 0);
});

test('résultat mémorisé, puis nouveau test après le délai', async () => {
  FakeWS.mode.set('wss://m.example.com', 'open'); FakeWS.made.length = 0;
  let t = 0;
  const probe = createProbe({ WS: FakeWS, timeout: 200, ttl: 1000, now: () => t });
  await probe('wss://m.example.com'); await probe('wss://m.example.com');
  assert.equal(FakeWS.made.length, 1);
  t = 2000; await probe('wss://m.example.com');
  assert.equal(FakeWS.made.length, 2);
});

test('au plus 8 tests en parallèle', async () => {
  let live = 0, peak = 0;
  class Slow extends FakeWS { constructor(u) { super(u); live += 1; peak = Math.max(peak, live); } close() { live -= 1; } }
  for (let i = 0; i < 20; i++) FakeWS.mode.set(`wss://r${i}.example.com`, 'open');
  const probe = createProbe({ WS: Slow, timeout: 200, concurrency: 8 });
  const res = await Promise.all(Array.from({ length: 20 }, (_, i) => probe(`wss://r${i}.example.com`)));
  assert.ok(res.every(Boolean));
  assert.ok(peak <= 8, `pic ${peak}`);
});
