import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, findMatch, initials } from '../lib/text.js';

test('fold ignores case, width, spaces, punctuation and kana type', () => {
  assert.equal(fold('J-WAVE 81.3'), 'jwave813');
  assert.equal(fold('ＮＨＫ'), 'nhk');
  assert.equal(fold('にっぽん'), 'ニッポン');
  assert.equal(fold('【文化放送】'), '文化放送');
});

test('findMatch maps a folded query back to the text as shown', () => {
  assert.deepEqual(findMatch('J-WAVE', 'jwave'), [0, 6]);
  assert.deepEqual(findMatch('KBS Cool FM', 'coolfm'), [4, 11]);
  assert.deepEqual(findMatch('ＮＨＫ-FM', 'nhk'), [0, 3]);
  assert.deepEqual(findMatch('Tokyo · FM', fold('kyo f')), [2, 9]);
  assert.equal(findMatch('MBC', 'kbs'), null);
  assert.equal(findMatch('MBC', ''), null);
});

test('findMatch counts characters outside the BMP correctly', () => {
  const text = '🎵 City Pop';
  const [a, b] = findMatch(text, 'citypop');
  assert.equal(text.slice(a, b), 'City Pop');
});

test('initials', () => {
  assert.equal(initials('J-WAVE'), 'JW');
  assert.equal(initials('Inter FM'), 'IF');
  assert.equal(initials('Radio'), 'RA');
  assert.equal(initials('문화방송'), '문');
  assert.equal(initials('***'), '·');
});
