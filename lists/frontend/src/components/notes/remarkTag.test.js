import test from 'node:test';
import assert from 'node:assert/strict';
import remarkTag from './remarkTag.js';

const run = (value, type = 'paragraph') => {
  const tree = { type: 'root', children: [{ type, children: [{ type: 'text', value }] }] };
  remarkTag()(tree);
  return tree.children[0].children.map((n) => (n.type === 'tag' ? [n.children[0].value] : n.value));
};

test('tags become chips and the text around them stays', () => {
  assert.deepEqual(run('#heating #lämpö/ulko, done'), [['#heating'], ' ', ['#lämpö/ulko'], ', done']);
});

test('numbers, addresses and links are not tags', () => {
  assert.deepEqual(run('issue #12, a/#b, c#d'), ['issue #12, a/#b, c#d']);
  assert.deepEqual(run('#a', 'link'), ['#a']);
  assert.deepEqual(run('#2026-plan'), [['#2026-plan']]);
});
