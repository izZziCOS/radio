import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHash, buildHash } from '../lib/route.js';

test('parseHash reads views and stations', () => {
  assert.deepEqual(parseHash(''), { view: 'JP', id: null });
  assert.deepEqual(parseHash('#kr'), { view: 'KR', id: null });
  assert.deepEqual(parseHash('#jp/abc-123'), { view: 'JP', id: 'abc-123' });
});

test('parseHash survives a broken escape', () => {
  assert.equal(parseHash('#jp/%E0%A4%A').id, '%E0%A4%A');
});

test('buildHash and parseHash round-trip', () => {
  assert.equal(buildHash({ view: 'JP' }), '#jp');
  const link = { view: 'RECENT', id: 'x y' };
  assert.deepEqual(parseHash(buildHash(link)), link);
});
