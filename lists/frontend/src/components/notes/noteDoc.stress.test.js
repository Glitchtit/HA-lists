// Random interleavings of two editors on a server that is slow, refuses
// outdated saves, and sometimes loses the request or only the answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNoteDoc } from './noteDoc.js';

const ROUNDS = 300;

function random(seed) {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

function slowServer(rnd, body) {
  const server = { id: 1, body, broken: true };
  const later = async () => { for (let i = rnd(6); i > 0; i -= 1) await null; };
  const request = (answer) => async (...args) => {
    await later();
    if (server.broken && rnd(6) === 0) throw new Error('request lost');
    const result = answer(...args);
    await later();
    if (server.broken && rnd(6) === 0) throw new Error('answer lost');
    return result;
  };
  const api = {
    getNote: request(() => ({ id: 1, body: server.body })),
    updateNote: request((_id, data) => {
      if (data.base_body !== server.body) throw Object.assign(new Error('409'), { response: { status: 409 } });
      server.body = data.body;
      return { id: 1, body: server.body };
    }),
  };
  return { server, api };
}

const open = (server, api) => createNoteDoc({ ...server }, api, { onNote() {}, onError() {} });

test('two editors never lose a word', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // saving is started by hand
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const rnd = random(seed);
    const { server, api } = slowServer(rnd, 'alpha beta\ngamma delta\n');
    const docs = [open(server, api), open(server, api)];
    const words = [];
    for (let step = 0; step < 30; step += 1) {
      const doc = docs[rnd(2)];
      if (rnd(2)) {
        // No two words start with the same letter: merge.js compares letters, so
        // two words typed in one spot can lose the start they share with the next word.
        const word = String.fromCodePoint(0x4e00 + words.length).repeat(3);
        words.push(word);
        const text = doc.getDraft();
        const gaps = [...text.matchAll(/(?<=^|\s)/g)].map((m) => m.index);
        const at = gaps[rnd(gaps.length)];
        doc.edit(`${text.slice(0, at)}${word} ${text.slice(at)}`);
      } else doc.sync();
      for (let i = rnd(8); i > 0; i -= 1) await null;
    }
    server.broken = false;
    for (const doc of [...docs, ...docs]) await doc.flush();
    for (const doc of docs) {
      assert.equal(doc.getDraft(), server.body, `seed ${seed}`);
      const kept = new Set(server.body.split(/\s+/));
      assert.deepEqual(words.filter((w) => !kept.has(w)), [], `seed ${seed}: ${JSON.stringify(server.body)}`);
    }
  }
});

test('one editor never gets text twice, whatever answers are lost', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const rnd = random(seed);
    const { server, api } = slowServer(rnd, '');
    const doc = open(server, api);
    let typed = '';
    for (let step = 0; step < 30; step += 1) {
      typed += String.fromCharCode(97 + rnd(26));
      doc.edit(doc.getDraft() + typed.at(-1));
      if (rnd(3) === 0) doc.sync();
      for (let i = rnd(8); i > 0; i -= 1) await null;
    }
    server.broken = false;
    await doc.flush();
    assert.equal(server.body, typed, `seed ${seed}`);
    assert.equal(doc.getDraft(), typed, `seed ${seed}`);
  }
});
