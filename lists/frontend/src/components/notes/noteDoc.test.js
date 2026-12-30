import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoteDoc } from './noteDoc.js';

function setup(body) {
  const server = { id: 1, body, offline: false };
  const api = {
    async getNote() {
      if (server.offline) throw new Error('offline');
      return { id: 1, body: server.body };
    },
    async updateNote(_id, data) {
      if (server.offline) throw new Error('offline');
      if (data.base_body !== server.body) throw Object.assign(new Error('409'), { response: { status: 409 } });
      server.body = data.body;
      return { id: 1, body: server.body };
    },
  };
  const errors = [];
  const doc = createNoteDoc(server, api, { onNote() {}, onError: (e) => errors.push(e) });
  return { server, doc, errors, api };
}

test('two people typing in different places both keep their text', async () => {
  const { server, doc } = setup('one\ntwo');
  doc.edit('one mine\ntwo');
  server.body = 'one\ntwo theirs';
  await doc.flush();
  assert.equal(server.body, 'one mine\ntwo theirs');
  assert.equal(doc.getDraft(), server.body);
});

test('text typed while a save is on its way is not doubled', async () => {
  const { server, doc } = setup('a');
  doc.edit('ab');
  const saving = doc.sync();
  await Promise.resolve();
  doc.edit('abc');
  await saving;
  assert.equal(doc.getDraft(), 'abc');
  await doc.flush();
  assert.equal(server.body, 'abc');
});

test('changes from others arrive, also under an edit made from older text', async () => {
  const { server, doc } = setup('one\ntwo');
  server.body = 'zero\none\ntwo';
  await doc.sync();
  assert.equal(doc.getDraft(), 'zero\none\ntwo');
  doc.edit('one\ntwo!', 'one\ntwo');
  await doc.flush();
  assert.equal(server.body, 'zero\none\ntwo!');
});

test('a failed save keeps the text for the next try', async () => {
  const { server, doc, errors } = setup('a');
  server.offline = true;
  doc.edit('ab');
  await doc.flush();
  assert.equal(errors.length, 1);
  assert.equal(doc.isDirty(), true);
  server.offline = false;
  await doc.sync();
  assert.equal(server.body, 'ab');
});

test('after a lost answer, text taken back by either side stays gone', async () => {
  const { server, doc, api } = setup('A');
  const loseAnswer = async (text) => {
    const { updateNote } = api;
    api.updateNote = async (...args) => { await updateNote(...args); throw new Error('answer lost'); };
    doc.edit(text);
    await doc.sync();
    api.updateNote = updateNote;
  };
  await loseAnswer('A mine');
  doc.edit('A');
  assert.equal(doc.isDirty(), true);
  await doc.sync();
  assert.equal(server.body, 'A');

  await loseAnswer('A mine');
  await doc.sync();
  server.body = 'A mine theirs';
  await doc.sync();
  server.body = 'A mine'; // they undo their change
  await doc.sync();
  assert.equal(doc.getDraft(), 'A mine');
  assert.equal(doc.isDirty(), false);
});
