// Run: node --test src/components/notes/valueEdit.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { valueText, isUnchanged } from './valueEdit.js';

test('valueText keeps the leading zeros of a quoted string', () => {
  assert.equal(valueText('00100'), '00100');
  assert.equal(isUnchanged(valueText('00100'), valueText('00100')), true);
});

test('valueText keeps a quoted true as the string "true"', () => {
  assert.equal(isUnchanged(valueText('true'), 'true'), true);
});

test('valueText renders arrays and null', () => {
  assert.equal(valueText(['a', 'b']), '[a, b]');
  assert.equal(valueText(null), 'null');
});

test('isUnchanged is false when the text changed', () => {
  assert.equal(isUnchanged(valueText('00100'), '00200'), false);
});

test('isUnchanged ignores surrounding whitespace', () => {
  assert.equal(isUnchanged(valueText('x'), ' x '), true);
});