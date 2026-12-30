import { afterEach, beforeEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { createLive } from './liveSocket.js';

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
let sockets, version, polls, reloads, messages, hidden, live;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1e6 });
  [sockets, version, polls, reloads, messages, hidden] = [[], '1', 0, 0, [], false];
  live = createLive({
    connect: () => {
      const ws = { sent: [], bufferedAmount: 0, send(t) { this.sent.push(JSON.parse(t)); }, close() { this.closed = true; } };
      sockets.push(ws);
      return ws;
    },
    getChanges: async () => { polls += 1; return { version }; },
    changed: () => { reloads += 1; },
    emit: (m) => messages.push(m.t),
    hidden: () => hidden,
  });
});
afterEach(() => { live.stop(); mock.timers.reset(); });
const say = (msg) => sockets.at(-1).onmessage({ data: JSON.stringify(msg) });
const pass = async (ms) => { for (let t = 0; t < ms; t += 500) { mock.timers.tick(500); await settle(); } };

test('polls only while there is no connection', async () => {
  live.start();
  await settle();
  await pass(4000);
  assert.equal(polls, 3);
  say({ t: 'hello', id: 'a', v: '1' });
  await pass(10000);
  assert.equal(polls, 3);
  assert.equal(reloads, 0);
  sockets[0].onclose();
  await settle();
  assert.equal(polls, 4);
  assert.deepEqual(messages, ['hello', 'down']);
});

test('a change during a lost connection is noticed once', async () => {
  live.start();
  await settle();
  say({ t: 'hello', id: 'a', v: '1' });
  sockets[0].onclose();
  await settle();
  version = '2';
  await pass(1000); // dialled again before the next poll
  assert.equal(sockets.length, 2);
  say({ t: 'hello', id: 'b', v: '2' });
  await pass(5000);
  assert.equal(reloads, 1);
});

test("others' changes reload at once, own ones at most every two seconds", async () => {
  live.start();
  await settle();
  say({ t: 'hello', id: 'a', v: '1' });
  for (let i = 2; i < 12; i++) { say({ t: 'changed', v: String(i), own: true }); await pass(500); }
  assert.ok(reloads <= 3, `${reloads} reloads in 5 s`);
  await pass(2000);
  const before = reloads;
  say({ t: 'changed', v: '20', own: false });
  say({ t: 'changed', v: '21', own: false });
  assert.equal(reloads, before + 2);
  say({ t: 'changed', v: '22', own: true });
  assert.equal(reloads, before + 2);
  await pass(2000);
  assert.equal(reloads, before + 3); // the own one is not lost
});

test('hidden pages hang up, and connect again at once when shown', async () => {
  live.start();
  await settle();
  say({ t: 'hello', id: 'a', v: '1' });
  hidden = true;
  live.visibility();
  live.send({ t: 'cursor' });
  await pass(60000);
  assert.equal(sockets.length, 1);
  assert.ok(sockets[0].closed);
  assert.deepEqual(sockets[0].sent, []);
  hidden = false;
  live.visibility();
  assert.equal(sockets.length, 2);
});

test('a silent connection is given up, failing ones are tried less and less', async () => {
  live.start();
  await settle();
  say({ t: 'hello', id: 'a', v: '1' });
  await pass(41000);
  assert.ok(sockets[0].closed);
  for (let i = 0; i < 240; i++) { await pass(500); if (!sockets.at(-1).closed) sockets.at(-1).onclose?.(); }
  assert.ok(sockets.length > 5 && sockets.length < 14, `${sockets.length} attempts in two minutes`);
});
