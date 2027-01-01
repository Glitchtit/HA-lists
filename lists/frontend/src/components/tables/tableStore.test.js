import test from 'node:test';
import assert from 'node:assert/strict';
import { createTableStore } from './tableStore.js';
import { insertRows, setBlock } from './grid.js';

const put = (r, c, v) => (d) => setBlock(d, r, c, [[v]]);
const settle = () => new Promise((resolve) => { setTimeout(resolve, 5); });

// A server holding one table, with the same revision check as the backend.
function fakeServer() {
  const server = {
    table: { rev: 1, cells: [['a', 'b'], ['c', 'd']], col_widths: [100, 100] },
    offline: false,
    async getTable() {
      if (server.offline) throw new Error('offline');
      return structuredClone(server.table);
    },
    async saveTableData(_id, { rev, cells, col_widths }) {
      if (server.offline) throw new Error('offline');
      if (rev !== server.table.rev) throw Object.assign(new Error('409'), { response: { status: 409 } });
      server.table = structuredClone({ rev: rev + 1, cells, col_widths });
      return { rev: rev + 1 };
    },
    // Someone else edits the table.
    edit(op) { server.table = { ...op(server.table), rev: server.table.rev + 1 }; },
  };
  return server;
}

async function setup() {
  const server = fakeServer();
  const store = createTableStore(1, server);
  await store.refresh();
  return { server, store };
}

test('quick edits are all saved, in order', async () => {
  const { server, store } = await setup();
  store.apply(put(0, 0, '1'));
  store.apply(put(0, 1, '2'));
  store.apply(put(0, 0, '3'));
  await settle();
  assert.deepEqual(server.table.cells[0], ['3', '2']);
  assert.equal(store.getState().unsaved, false);
});

test('edits by two people are merged', async () => {
  const { server, store } = await setup();
  server.edit(put(1, 1, 'theirs'));
  store.apply(put(0, 0, 'mine'));
  await settle();
  assert.deepEqual(server.table.cells, [['mine', 'b'], ['c', 'theirs']]);
  assert.deepEqual(store.getState().data.cells, server.table.cells);
});

test('an edit is dropped with a notice when rows moved underneath it', async () => {
  const { server, store } = await setup();
  server.edit((d) => insertRows(d, 0, 1));
  store.apply(put(0, 0, 'mine'));
  await settle();
  assert.deepEqual(server.table.cells[0], ['', '']);
  assert.deepEqual(store.getState().data.cells, server.table.cells);
  assert.match(store.getState().notice, /not saved/);
});

test('undo and redo are saved, but never wipe out another edit', async () => {
  const { server, store } = await setup();
  store.apply(put(0, 0, 'x'));
  await settle();
  store.undo();
  await settle();
  assert.equal(server.table.cells[0][0], 'a');
  store.redo();
  await settle();
  assert.equal(server.table.cells[0][0], 'x');
  server.edit(put(1, 1, 'theirs'));
  store.undo();
  await settle();
  assert.equal(server.table.cells[1][1], 'theirs');
});

test('a failed save keeps the edit and is retried', async () => {
  const { server, store } = await setup();
  server.offline = true;
  store.apply(put(0, 0, 'kept'));
  await settle();
  assert.equal(store.getState().unsaved, true);
  assert.equal(store.getState().data.cells[0][0], 'kept');
  server.offline = false;
  await store.refresh();
  await settle();
  assert.equal(server.table.cells[0][0], 'kept');
  assert.equal(store.getState().unsaved, false);
});

test('an answer that comes late never replaces a newer one', async () => {
  const { server, store } = await setup();
  const old = await server.getTable();
  const { getTable } = server;
  let answer;
  server.getTable = () => new Promise((resolve) => { answer = () => resolve(old); });
  const slow = store.refresh();
  server.getTable = getTable;
  server.edit(put(0, 0, 'new'));
  await store.refresh();
  answer();
  await slow;
  assert.equal(store.getState().data.cells[0][0], 'new');
});

test('a change that follows another table has no undo step, and undo keeps it', async () => {
  const { server, store } = await setup();
  const calls = [];
  store.apply(put(0, 0, 'x'), (sign) => calls.push(sign));
  store.follow((d) => setBlock(d, 1, 1, [['moved']]));
  store.follow((d) => d); // nothing changed: nothing saved
  await settle();
  assert.equal(server.table.rev, 3);
  store.undo();
  await settle();
  assert.deepEqual(server.table.cells, [['a', 'b'], ['c', 'moved']]);
  store.redo();
  store.undo();
  await settle();
  assert.deepEqual(calls, [1, -1, 1, -1]);
});
