import test from 'node:test';
import assert from 'node:assert/strict';
import { GIVE_UP_MS, accept, arrived, glide, hold, letGo } from './remote.js';

const none = new Map();
const node = (id, x, y, more = {}) => ({ id, position: { x, y }, ...more });
const saved = (id, x, y, more = {}) => ({ id, x, y, ...more });
const run = (nodes, held, frames = 60) => {
  for (let i = 0; i < frames; i++) nodes = glide(nodes, held, 0.3);
  return nodes;
};

test('a dragged card glides to where it is and leaves the others alone', () => {
  const held = new Map();
  const nodes = [node('1', 0, 0), node('2', 5, 5)];
  hold(held, 'a', { 1: [100, 50] }, false, 0, none);
  const next = glide(nodes, held, 0.3);
  assert.deepEqual(next[0].position, { x: 30, y: 15 });
  assert.equal(next[1], nodes[1]);
  const end = run(next, held);
  assert.deepEqual(end[0].position, { x: 100, y: 50 });
  assert.equal(glide(end, held, 0.3), end); // no work once it is there
});

test('reloads never pull a card back, before, during or after the drop', () => {
  const held = new Map();
  hold(held, 'a', { 1: [100, 50] }, false, 0, none);
  assert.ok(accept(held, [saved(1, 0, 0)]).has('1')); // mid-drag
  assert.ok(accept(held, [saved(1, 100, 50)]).has('1')); // saved before the last message
  hold(held, 'a', { 1: [120.04, 50] }, true, 1000, none);
  assert.ok(accept(held, [saved(1, 0, 0)]).has('1')); // still the old place
  assert.ok(accept(held, [saved(1, 120.0412, 50)]).has('1')); // glides on to the exact place
  assert.equal(held.get('1').at[0], 120.0412);
  assert.equal(letGo(held, none, 1e9), false);
});

test('a drop that was never saved, and a person who vanished, give the card back', () => {
  const held = new Map();
  hold(held, 'a', { 1: [100, 50] }, true, 0, none);
  hold(held, 'b', { 2: [1, 1] }, false, 0, none);
  const people = new Map([['b', {}]]);
  assert.equal(letGo(held, people, GIVE_UP_MS - 1), false);
  assert.equal(letGo(held, people, GIVE_UP_MS), true);
  assert.deepEqual([...held.keys()], ['2']);
  assert.equal(letGo(held, none, 0), true);
  assert.equal(accept(held, [saved(2, 9, 9)]).size, 0);
});

test('two people at one card: the first keeps it, the last drop stays', () => {
  const held = new Map();
  hold(held, 'a', { 1: [10, 0] }, false, 0, none);
  hold(held, 'b', { 1: [90, 0] }, false, 0, none);
  assert.deepEqual(held.get('1').at, [10, 0]);
  hold(held, 'a', { 1: [20, 0] }, true, 0, none);
  hold(held, 'b', { 1: [80, 0] }, true, 0, none);
  assert.deepEqual(held.get('1').at, [80, 0]);
});

test('a drop message that was skipped does not hold the card for ever', () => {
  const held = new Map();
  assert.equal(hold(held, 'a', { 1: [10, 0] }, false, 0, none), false);
  assert.equal(hold(held, 'a', { 2: [5, 5] }, false, 100, none), true);
  assert.equal(letGo(held, new Map([['a', {}]]), 100 + GIVE_UP_MS), true);
  assert.deepEqual([...held.keys()], ['2']);
});

test('nobody moves the card under my hand', () => {
  const held = new Map();
  hold(held, 'a', { 1: [10, 0], 2: [10, 0] }, false, 0, new Map([['1', []]]));
  assert.deepEqual([...held.keys()], ['2']);
});

test('a resize changes the size, and the saved node takes over', () => {
  const held = new Map();
  hold(held, 'a', { 1: [0, 0, 300, 200] }, false, 0, none);
  const [n] = run([node('1', 0, 0, { width: 200, height: 100 })], held);
  assert.deepEqual(n.style, { width: 300, height: 200 });
  assert.ok(n.remoteSize && arrived(n, held.get('1')));
  hold(held, 'a', { 1: [0, 0, 300, 200] }, true, 0, none);
  assert.ok(accept(held, [saved(1, 0, 0, { width: 200, height: 100 })]).has('1'));
  assert.equal(accept(held, [saved(1, 0, 0, { width: 300, height: 200 })]).size, 0);
  assert.equal(held.size, 0);
});
