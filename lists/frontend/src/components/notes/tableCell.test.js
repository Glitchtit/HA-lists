// Run: node --test src/components/notes/tableCell.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { getCell, setCell } from './tableCell.js';

test('reads cells, empty and missing ones included', () => {
  assert.equal(getCell('| a |  | c |', 1), '');
  assert.equal(getCell('| a |  | c |', 2), 'c');
  assert.equal(getCell('| a |', 3), '');
  assert.equal(getCell('a | b', 1), 'b');
  assert.equal(getCell('| a \\| b | c |', 0), 'a \\| b');
});

test('replaces only the cell, keeping its width', () => {
  assert.equal(setCell('| a |     | c |', 1, '5'), '| a | 5   | c |');
  assert.equal(setCell('| a || c |', 1, '5'), '| a | 5 | c |');
  assert.equal(setCell('| a | b', 1, ''), '| a |  ');
});

test('escapes pipes once and flattens newlines', () => {
  assert.equal(setCell('| a | b |', 0, 'x|y'), '| x\\|y | b |');
  assert.equal(setCell('| a | b |', 0, 'x\\|y'), '| x\\|y | b |');
  assert.equal(setCell('| a | b |', 0, 'x\ny'), '| x y | b |');
});

test('fills short rows and rows without a leading pipe', () => {
  assert.equal(setCell('| a |', 2, 'c'), '| a |  | c |');
  assert.equal(setCell('a | b', 0, ''), '|  | b |');
});
