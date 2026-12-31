import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADING } from './formula.js';
import { createWorkbook } from './workbook.js';

function setup() {
  const tables = [
    { id: 1, name: 'Budget', archived: false, rev: 1, cells: [["='Guest List'!A1*40"]], col_widths: [100] },
    { id: 2, name: 'Guest List', archived: false, rev: 1, cells: [['=Kids!A1+1']], col_widths: [100] },
    { id: 3, name: 'kids ', archived: false, rev: 1, cells: [['4']], col_widths: [100] },
    { id: 4, name: 'Kids', archived: false, rev: 1, cells: [['99']], col_widths: [100] },
  ];
  const book = createWorkbook({
    listTables: async () => structuredClone(tables),
    getTable: async (id) => structuredClone(tables.find((t) => t.id === id)),
  });
  const calc = book.calculator(tables[0].cells);
  // What the grid does: load the tables in use, until no new ones turn up.
  const settle = async () => {
    calc();
    for (let before; before !== String(calc.names());) {
      before = String(calc.names());
      await book.load(calc.names());
      calc();
    }
    return calc()[0][0];
  };
  return { tables, book, calc, settle };
}

test('a formula follows the other table, and the table behind that one', async () => {
  const { tables, calc, settle } = setup();
  assert.equal(calc()[0][0], LOADING);
  assert.equal(await settle(), 200);
  assert.equal(calc(), calc()); // the same array while nothing changed
  Object.assign(tables[2], { rev: 2, cells: [['9']] });
  assert.equal(await settle(), 400);
});

test('renamed and deleted tables give #REF!, archived ones still work', async () => {
  const { tables, settle } = setup();
  tables[1].archived = true;
  assert.equal(await settle(), 200);
  tables[1].name = 'Guests';
  assert.equal((await settle()).code, '#REF!');
  tables[1].name = 'guest list';
  assert.equal(await settle(), 200);
  tables.splice(1, 1);
  assert.equal((await settle()).code, '#REF!');
});
