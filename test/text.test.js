import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, initials } from '../lib/text.js';

test('fold ignores case, width, spaces, punctuation and kana type', () => {
  assert.equal(fold('J-WAVE 81.3'), 'jwave813');
  assert.equal(fold('ＮＨＫ'), 'nhk');
  assert.equal(fold('にっぽん'), 'ニッポン');
  assert.equal(fold('【文化放送】'), '文化放送');
});

test('initials', () => {
  assert.equal(initials('J-WAVE'), 'JW');
  assert.equal(initials('Inter FM'), 'IF');
  assert.equal(initials('Radio'), 'RA');
  assert.equal(initials('문화방송'), '문');
  assert.equal(initials('***'), '·');
});
