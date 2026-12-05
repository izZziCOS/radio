import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHash, buildHash } from '../lib/route.js';

test('parseHash reads views, stations and filters', () => {
  assert.deepEqual(parseHash(''), { view: 'JP', id: null, genre: 'all', query: '' });
  assert.deepEqual(parseHash('#kr'), { view: 'KR', id: null, genre: 'all', query: '' });
  assert.deepEqual(parseHash('#jp/abc-123'), { view: 'JP', id: 'abc-123', genre: 'all', query: '' });
  assert.deepEqual(parseHash('#kr/abc?g=jazz&q=fm'), { view: 'KR', id: 'abc', genre: 'jazz', query: 'fm' });
  assert.deepEqual(parseHash('#fav?q=%EC%BF%A8'), { view: 'FAV', id: null, genre: 'all', query: '쿨' });
});

test('parseHash survives a broken escape', () => {
  assert.equal(parseHash('#jp/%E0%A4%A').id, '%E0%A4%A');
});

test('buildHash leaves out defaults', () => {
  assert.equal(buildHash({ view: 'JP' }), '#jp');
  assert.equal(buildHash({ view: 'KR', id: 'abc', genre: 'all', query: '' }), '#kr/abc');
  assert.equal(buildHash({ view: 'KR', genre: 'jazz', query: 'cool fm' }), '#kr?g=jazz&q=cool+fm');
});

test('buildHash and parseHash round-trip', () => {
  const link = { view: 'RECENT', id: 'x y', genre: 'anime', query: 'ニッポン & co' };
  assert.deepEqual(parseHash(buildHash(link)), link);
});
