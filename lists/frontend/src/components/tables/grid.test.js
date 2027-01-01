import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteCols, deleteRows, fillBlock, insertCols, insertRows, parseTsv, pasteBlock, setBlock, setFormats, toTsv,
} from './grid.js';

const grid = (...cells) => ({ cells, col_widths: cells[0].map(() => 100) });

test('setBlock writes, grows and reports no change', () => {
  const d = grid(['a', 'b']);
  assert.equal(setBlock(d, 0, 1, [['b']]), d);
  const big = setBlock(d, 1, 1, [['x', 'y']]);
  assert.deepEqual(big.cells, [['a', 'b', ''], ['', 'x', 'y']]);
  assert.equal(big.col_widths.length, 3);
});

test('rows and columns can be inserted and deleted', () => {
  const d = grid(['1', '=A1'], ['2', '=A2']);
  assert.deepEqual(insertRows(d, 1, 1).cells, [['1', '=A1'], ['', ''], ['2', '=A3']]);
  assert.deepEqual(deleteRows(d, 0, 1).cells, [['2', '=A1']]);
  assert.deepEqual(deleteRows(d, 0, 2).cells, [['', '']]);
  assert.deepEqual(insertCols(d, 0, 1).cells[0], ['', '1', '=B1']);
  assert.equal(insertCols(d, 0, 1).col_widths.length, 3);
  assert.deepEqual(deleteCols(d, 0, 1).cells, [['=#REF!'], ['=#REF!']]);
  assert.deepEqual(deleteCols(d, 0, 2), { cells: [[''], ['']], col_widths: [110], formats: {} });
});

test('formats follow their cells', () => {
  const bold = { bold: true };
  const d = setFormats(grid(['1', '2'], ['3', '4'], ['5', '6']), 0, 0, [[bold, null], [null, { fill: 'red', num: null }]]);
  assert.deepEqual(d.formats, { '0,0': bold, '1,1': { fill: 'red' } });
  assert.equal(setFormats(d, 0, 0, [[{ bold: true }]]), d);
  assert.deepEqual(setFormats(d, 0, 0, [[{ bold: null }]]).formats, { '1,1': { fill: 'red' } });
  assert.deepEqual(setBlock(d, 0, 0, [['x']]).formats, d.formats);
  assert.deepEqual(insertRows(d, 0, 1).formats, { '1,0': bold, '2,1': { fill: 'red' } });
  assert.deepEqual(insertRows(d, 1, 2).formats, { '0,0': bold, '1,0': bold, '2,0': bold, '3,1': { fill: 'red' } });
  assert.deepEqual(deleteRows(d, 0, 1).formats, { '0,1': { fill: 'red' } });
  assert.deepEqual(insertCols(d, 1, 1).formats, { '0,0': bold, '0,1': bold, '1,2': { fill: 'red' } });
  assert.deepEqual(deleteCols(d, 1, 1).formats, { '0,0': bold });
});

test('paste fills the selection and shifts copied formulas', () => {
  const one = { rows: [['=A1*2']], r: 0, c: 1 };
  assert.deepEqual(pasteBlock(one, { r1: 1, r2: 2, c1: 1, c2: 1 }), [['=A2*2'], ['=A3*2']]);
  assert.deepEqual(pasteBlock({ ...one, cut: true }, { r1: 5, r2: 5, c1: 1, c2: 1 }), [['=A1*2']]);
  const text = { rows: [['=A1', 'b']] };
  assert.deepEqual(pasteBlock(text, { r1: 3, r2: 3, c1: 0, c2: 0 }), [['=A1', 'b']]);
});

test('clipboard text round-trips and reads Excel quoting', () => {
  const rows = [['a', ''], ['"q" x', 'b "c"'], ['', '']];
  assert.deepEqual(parseTsv(`${toTsv(rows)}\n`), rows);
  assert.deepEqual(parseTsv('a\t"line 1\nline ""2"""\r\nb'), [['a', 'line 1 line "2"'], ['b', '']]);
  assert.deepEqual(parseTsv('"odd'), [['"odd']]);
  assert.deepEqual(parseTsv(''), [['']]);
});

test('filling repeats, counts on and moves formulas, in every direction', () => {
  const box = (r1, c1, r2, c2) => ({ r1, c1, r2, c2 });
  const fill = (d, from, to) => fillBlock(d, from, to).cells;
  const column = grid(['1', '5', '=A1*2', '00100'], ['2', '5,5', 'x', '00200'], ['', '', '', ''], ['', '', '', '']);
  assert.deepEqual(fill(column, box(0, 0, 1, 3), box(0, 0, 3, 3)), [
    ['1', '5', '=A1*2', '00100'], ['2', '5,5', 'x', '00200'],
    ['3', '6,0', '=A3*2', '00100'], ['4', '6,5', 'x', '00200'],
  ]);
  assert.deepEqual(fill(grid(['', '', '7', '5']), box(0, 2, 0, 3), box(0, 0, 0, 3)), [['11', '9', '7', '5']]);
  assert.deepEqual(fill(grid(['8', '', '']), box(0, 0, 0, 0), box(0, 0, 0, 2)), [['8', '8', '8']]);
  assert.deepEqual(fill(grid(['1'], ['2'], ['4'], ['']), box(0, 0, 2, 0), box(0, 0, 3, 0)).at(-1), ['1']);
  assert.deepEqual(fillBlock({ ...grid(['a', '']), formats: { '0,0': { bold: true } } }, box(0, 0, 0, 0), box(0, 0, 0, 1)).formats, [[{ bold: true }, { bold: true }]]);
});
