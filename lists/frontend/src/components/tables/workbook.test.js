import test from 'node:test';
import assert from 'node:assert/strict';
import { LOADING } from './formula.js';
import { createWorkbook } from './workbook.js';
import { deleteRows, insertRows } from './grid.js';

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

// Tables on a server that saves them, with the same revision check as the backend.
function saving(tables) {
  const api = {
    listTables: async () => structuredClone(tables.map(({ cells, ...t }) => t)),
    getTable: async (id) => structuredClone(tables.find((t) => t.id === id)),
    async saveTableData(id, { rev, cells, col_widths }) {
      const t = tables.find((x) => x.id === id);
      if (rev !== t.rev) throw Object.assign(new Error('409'), { response: { status: 409 } });
      Object.assign(t, structuredClone({ rev: rev + 1, cells, col_widths }));
      return { rev: rev + 1 };
    },
  };
  return createWorkbook(api);
}
const later = () => new Promise((resolve) => { setTimeout(resolve, 5); });

test('rows inserted or deleted in a table move the references other tables have to it', async () => {
  const tables = [
    { id: 1, folder_id: 1, name: 'Income', archived: false, rev: 1, cells: [['1000'], ['1000'], ['1000'], ['3000']], col_widths: [100] },
    { id: 2, folder_id: 1, name: 'Summary', archived: false, rev: 1, cells: [['=Income!A4', '=SUM(Income!A1:A3)', '=A1+Other!A4']], col_widths: [100, 100, 100] },
    { id: 3, folder_id: 2, name: 'Income', archived: false, rev: 1, cells: [['5']], col_widths: [100] },
    { id: 4, folder_id: 2, name: 'Other', archived: true, rev: 1, cells: [["='Income'!A4"]], col_widths: [100] },
    { id: 5, folder_id: 1, name: 'Notes', archived: false, rev: 1, cells: [['=a1']], col_widths: [100] },
  ];
  const wb = saving(tables);
  await wb.followSplice(1, 'r', 0, -1);
  await later();
  assert.deepEqual(tables[1].cells[0], ['=Income!A3', '=SUM(Income!A1:A2)', '=A1+Other!A4']);
  assert.deepEqual(tables[3].cells, [["='Income'!A4"]]); // its Income is the one in folder 2
  assert.equal(tables[4].rev, 1); // nothing pointed to Income: not saved again
  await wb.followSplice(1, 'r', 0, 2);
  await later();
  assert.deepEqual(tables[1].cells[0], ['=Income!A5', '=SUM(Income!A3:A4)', '=A1+Other!A4']);
  await wb.followSplice(1, 'r', 4, -1);
  await later();
  assert.equal(tables[1].cells[0][0], '=#REF!');
});

test('a table refers to itself by its own name, too', async () => {
  const tables = [{ id: 1, folder_id: null, name: 'Me', archived: false, rev: 1, cells: [['5']], col_widths: [100] }];
  const wb = saving(tables);
  await wb.load([]);
  const moves = wb.pointsTo(1, 1);
  const cells = insertRows({ cells: [['5', '=Me!A1', '=A1', '=You!A1']], col_widths: [100, 100, 100, 100], formats: {} }, 0, 1, moves).cells;
  assert.deepEqual(cells[1], ['5', '=Me!A2', '=A2', '=You!A1']);
});

// What TableGrid's splice does.
async function splice(wb, id, at, n) {
  await wb.ready();
  const moves = wb.pointsTo(id, id);
  const op = n > 0 ? insertRows : deleteRows;
  wb.store(id).apply((d) => op(d, at, Math.abs(n), moves), (sign) => wb.followSplice(id, 'r', at, sign * n));
}
const incomeAndSummary = () => [
  { id: 1, folder_id: 1, name: 'Income', archived: false, rev: 1, cells: [['a'], ['b'], ['c'], ['3000']], col_widths: [100], formats: {} },
  { id: 2, folder_id: 1, name: 'Summary', archived: false, rev: 1, cells: [['=Income!A4']], col_widths: [100], formats: {} },
];
const DROPPED = 'Someone else changed this table. Your last change was not saved.';

test('a row delete the server refused does not move the other tables\' references', async () => {
  const tables = incomeAndSummary();
  const wb = saving(tables);
  await wb.store(1).refresh();
  Object.assign(tables[0], { rev: 2, cells: [...tables[0].cells, ['new']] }); // added elsewhere first
  await splice(wb, 1, 0, -1);
  await later(); await later();
  assert.equal(wb.store(1).getState().notice, DROPPED);
  assert.equal(tables[1].cells[0][0], '=Income!A4');
  await splice(wb, 1, 0, -1); // tried again, and saved: moved once
  await later(); await later();
  assert.deepEqual(tables[0].cells.map((row) => row[0]), ['b', 'c', '3000', 'new']);
  assert.equal(tables[1].cells[0][0], '=Income!A3');
});

test('an undo the server refused does not move the other tables\' references back', async () => {
  const tables = incomeAndSummary();
  const wb = saving(tables);
  await wb.store(1).refresh();
  await splice(wb, 1, 0, 1);
  await later(); await later();
  assert.equal(tables[1].cells[0][0], '=Income!A5');
  Object.assign(tables[0], { rev: tables[0].rev + 1, cells: tables[0].cells.map((row, i) => (i === 1 ? ['A'] : row)) });
  wb.store(1).undo();
  await later(); await later();
  assert.equal(wb.store(1).getState().notice, DROPPED);
  assert.equal(tables[0].cells.length, 5);
  assert.equal(tables[1].cells[0][0], '=Income!A5');
});

test('a row inserted before the table names arrived still moves the table\'s references to itself', async () => {
  const tables = [{ id: 1, folder_id: null, name: 'Me', archived: false, rev: 1, cells: [['5', '=Me!A1', '=A1']], col_widths: [100, 100, 100], formats: {} }];
  const wb = saving(tables);
  await wb.store(1).refresh();
  await splice(wb, 1, 0, 1);
  await later(); await later();
  assert.deepEqual(tables[0].cells[1], ['5', '=Me!A2', '=A2']);
});
