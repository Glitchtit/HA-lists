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

function book(tables) {
  const wb = createWorkbook({
    listTables: async () => structuredClone(tables),
    getTable: async (id) => structuredClone(tables.find((t) => t.id === id)),
  });
  // The value of A1 in table `id`, once every table it needs is loaded.
  return async (id) => {
    const calc = wb.calculator(tables.find((t) => t.id === id).cells, id);
    calc();
    for (let before; before !== JSON.stringify(calc.names());) {
      before = JSON.stringify(calc.names());
      await wb.load(calc.names());
      calc();
    }
    return calc()[0][0];
  };
}

test('a copied folder reads its own tables, not the ones it was copied from', async () => {
  const value = book([
    { id: 1, folder_id: 1, name: 'Income', archived: false, rev: 1, cells: [['100']], col_widths: [100] },
    { id: 2, folder_id: 1, name: 'Summary', archived: false, rev: 1, cells: [['=Income!A1']], col_widths: [100] },
    { id: 3, folder_id: 2, name: 'Income', archived: false, rev: 1, cells: [['250']], col_widths: [100] },
    { id: 4, folder_id: 2, name: 'Summary', archived: false, rev: 1, cells: [['=Income!A1']], col_widths: [100] },
    { id: 5, folder_id: null, name: 'Total', archived: false, rev: 1, cells: [['=Income!A1']], col_widths: [100] },
  ]);
  assert.equal(await value(2), 100);
  assert.equal(await value(4), 250);
  assert.equal(await value(5), 100); // no Income beside it: the oldest one, as before
});

test('a table reached through another folder reads that folder\'s tables', async () => {
  const value = book([
    { id: 1, folder_id: 1, name: 'Rates', archived: false, rev: 1, cells: [['1']], col_widths: [100] },
    { id: 2, folder_id: 2, name: 'Rates', archived: false, rev: 1, cells: [['2']], col_widths: [100] },
    { id: 3, folder_id: 2, name: 'Prices', archived: false, rev: 1, cells: [['=Rates!A1*10']], col_widths: [100] },
    { id: 4, folder_id: 1, name: 'Order', archived: false, rev: 1, cells: [['=Prices!A1+Rates!A1']], col_widths: [100] },
  ]);
  assert.equal(await value(3), 20);
  assert.equal(await value(4), 21);
});
