import test from 'node:test';
import assert from 'node:assert/strict';
import { edgeEnds } from './edgeEnds.js';

const card = (x, y) => ({ position: { x, y }, width: 200, height: 100 });
const ends = (a, b) => {
  const e = edgeEnds(a, b);
  return [e.sourcePosition, e.sourceX, e.sourceY, e.targetPosition, e.targetX, e.targetY];
};

test('a link joins the sides that face each other', () => {
  assert.deepEqual(ends(card(0, 0), card(300, 20)), ['right', 200, 50, 'left', 300, 70]);
  assert.deepEqual(ends(card(300, 0), card(0, 0)), ['left', 300, 50, 'right', 200, 50]);
  assert.deepEqual(ends(card(0, 0), card(50, 200)), ['bottom', 100, 100, 'top', 150, 200]);
  assert.deepEqual(ends(card(0, 200), card(0, 0)), ['top', 100, 200, 'bottom', 100, 100]);
  assert.equal(ends(card(0, 0), card(250, 400))[0], 'bottom'); // diagonal: the larger gap
});
