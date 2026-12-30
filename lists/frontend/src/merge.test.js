import test from 'node:test';
import assert from 'node:assert/strict';
import { hunk, merge } from './merge.js';

test('hunk finds the changed stretch', () => {
  assert.deepEqual(hunk('abcd', 'abXd'), { start: 2, end: 3, text: 'X' });
  assert.deepEqual(hunk('aa', 'aaa'), { start: 2, end: 2, text: 'a' });
  assert.deepEqual(hunk('abc', ''), { start: 0, end: 3, text: '' });
});

test('one-sided and identical changes need no merging', () => {
  assert.equal(merge('a', 'a', 'b'), 'b');
  assert.equal(merge('a', 'b', 'a'), 'b');
  assert.equal(merge('a', 'b', 'b'), 'b');
});

test('changes in different places are both kept', () => {
  const base = 'milk\nbread\neggs';
  assert.equal(merge(base, 'milk 2 l\nbread\neggs', 'milk\nbread\neggs x6'), 'milk 2 l\nbread\neggs x6');
  assert.equal(merge(base, 'milk\nbread\neggs x6', 'milk 2 l\nbread\neggs'), 'milk 2 l\nbread\neggs x6');
  assert.equal(merge(base, 'milk\neggs', 'oat milk\nbread\neggs'), 'oat milk\neggs');
});

test('changes in the same place keep both texts', () => {
  assert.equal(merge('', 'mine', 'theirs'), 'theirs\nmine');
  assert.equal(merge('a b c', 'a X c', 'a Y c'), 'a Y\nX c');
});

test('words that share letters with the text beside them stay whole', () => {
  assert.equal(merge('the cat', 'then the cat', 'they the cat'), 'they the\nthen the cat');
  assert.equal(merge('x cat', 'x bobcat', 'x tomcat'), 'x tomcat\nbobcat');
});
