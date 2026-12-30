import test from 'node:test';
import assert from 'node:assert/strict';
import { matchTags } from './matchTags.js';

const tags = ['party', 'Art', 'artist', 'art', 'work'].map((tag) => ({ tag }));
const match = (q) => matchTags(tags, q).map((t) => t.tag);

test('the exact tag comes first, then those that start with the text', () => {
  assert.deepEqual(match('art'), ['art', 'Art', 'artist', 'party']);
  assert.deepEqual(match('Art'), ['Art', 'art', 'artist', 'party']);
  assert.deepEqual(match('ar'), ['Art', 'artist', 'art', 'party']);
});

test('no text yet: all tags in the given order', () => {
  assert.deepEqual(match(''), ['party', 'Art', 'artist', 'art', 'work']);
});
