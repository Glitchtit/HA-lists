// Run: node --test src/history.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHistory } from './history.js';

const tick = () => new Promise((r) => { setTimeout(r, 5); });

function setup(answer = () => ({})) {
  const log = [];
  const events = [];
  const history = createHistory(async (id) => {
    log.push(`start ${id}`);
    await tick();
    const { status, ...more } = answer(id);
    if (status) throw Object.assign(new Error('no'), { response: { status } });
    log.push(`end ${id}`);
    return { step: id.startsWith('r-') ? id.slice(2) : `r-${id}`, label: id, changes: [], ...more };
  });
  history.subscribe((e) => events.push(e));
  const did = (id) => { history.begin(id); history.end(id, true); };
  return { history, log, events, did };
}

test('undo and redo go through the steps in order, one at a time', async () => {
  const { history, log, did } = setup();
  ['a', 'b'].forEach(did);
  await Promise.all([history.undo(), history.undo(), history.undo(), history.redo(), history.redo(), history.redo()]);
  assert.deepEqual(log, ['b', 'a', 'r-a', 'r-b'].flatMap((id) => [`start ${id}`, `end ${id}`]));
  await history.undo();
  assert.equal(log.at(-1), 'end b');
});

test('a new change clears redo, also while an undo is running', async () => {
  const { history, log, did } = setup();
  ['a', 'b'].forEach(did);
  await history.undo();
  did('c');
  await history.redo();
  assert.equal(log.at(-1), 'end b');
  const undoing = history.undo();
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  did('d');
  await undoing;
  await history.redo();
  assert.equal(log.some((l) => l.includes('r-c')), false);
});

test('what recorded nothing is no step, and does not clear redo', async () => {
  const { history, log, did } = setup();
  did('a');
  await history.undo();
  history.begin('viewport'); history.end('viewport');
  await history.redo();
  assert.equal(log.at(-1), 'end r-a');
});

test('undo sends what waits to be saved and waits for running requests', async () => {
  const { history, log, did } = setup();
  did('a');
  history.beforeUndo(() => { history.begin('move'); setTimeout(() => history.end('move', true), 20); });
  await history.undo();
  assert.deepEqual(log, ['start move', 'end move']);
});

test('all requests of an action are one step, also after an await and in nested actions', async () => {
  const { history, events } = setup();
  const seen = [];
  const send = () => { const id = history.current(); seen.push(id); history.begin(id); history.end(id, true); };
  await history.offer('Deleted it', async (same) => {
    send();
    await tick();
    same(() => history.action(async (inner) => { send(); await tick(); inner(send); }));
    same(() => history.within('other', send));
    await tick();
    await tick();
  });
  assert.equal(seen.length, 4);
  assert.equal(new Set(seen).size, 1);
  assert.deepEqual(events, [{ type: 'offer', text: 'Deleted it', id: seen[0] }]);
  assert.notEqual(history.current(), history.current());
  assert.equal(history.within(null, history.current), null);
});

test('an action that changed nothing offers no undo', async () => {
  const { history, events } = setup();
  await history.offer('Deleted it', async () => {});
  assert.deepEqual(events, []);
});

test('the button undoes its own step, not the last one, and only once', async () => {
  const { history, log, did } = setup();
  ['a', 'b'].forEach(did);
  await history.undo('a');
  await history.undo('a');
  await history.undo();
  assert.deepEqual(log.filter((l) => l.startsWith('start')), ['start a', 'start b']);
});

test('a refused step is dropped, one without an answer can be tried again', async () => {
  let status = 409;
  const { history, log, events, did } = setup(() => ({ status }));
  ['a', 'b'].forEach(did);
  await history.undo();
  status = 502;
  await history.undo();
  status = 0;
  await history.undo();
  assert.deepEqual(log, ['start b', 'start a', 'start a', 'end a']);
  assert.deepEqual(events.map((e) => e.type), ['failed', 'failed', 'undone']);
});

test('a local change goes back and forth among the others', async () => {
  const { history, log, did } = setup();
  let text = 'new';
  did('a');
  history.local('edit note', () => { text = 'old'; }, () => { text = 'new'; });
  await history.undo();
  assert.equal(text, 'old');
  await history.redo();
  assert.equal(text, 'new');
  await history.undo();
  await history.undo();
  assert.equal(log.at(-1), 'end a');
});
