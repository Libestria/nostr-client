import test from 'node:test';
import assert from 'node:assert/strict';
import { netinfo as __m1 } from '../app.js';
const {  imetaDims, saveData  } = __m1;

test('imetaDims : url et dimensions (NIP-92)', () => {
  const m = imetaDims([['imeta', 'url https://x.org/a.jpg', 'dim 800x600', 'm image/jpeg'], ['imeta', 'url https://x.org/b.jpg'], ['t', 'x']]);
  assert.deepEqual(m.get('https://x.org/a.jpg'), { w: 800, h: 600 });
  assert.equal(m.has('https://x.org/b.jpg'), false);
});
test('imetaDims : valeurs invalides ignorées', () => {
  const m = imetaDims([['imeta', 'url https://x.org/a.jpg', 'dim 0x600'], ['imeta', 'url https://x.org/c.jpg', 'dim axb'], 'x', null]);
  assert.equal(m.size, 0);
  assert.equal(imetaDims(undefined).size, 0);
});
test('saveData : faux sans navigator.connection', () => { assert.equal(saveData(), false); });
