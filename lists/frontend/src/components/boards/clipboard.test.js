// Run: node --test src/components/boards/clipboard.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyCards, describe, offsetTo, pasteCards } from './clipboard.js';

const node = (id, kind, x, y, data = {}) => ({
  id: String(id), position: { x, y }, width: kind === 'group' ? 400 : 100, height: kind === 'group' ? 300 : 100, data: { kind, ...data },
});
const group = node(9, 'group', 0, 0, { title: 'G' });
const milk = node(1, 'card', 20, 20, { title: 'Milk', parent_group_id: 9, auto_height: false });
const eggs = node(2, 'card', 150, 20, { title: 'Eggs', parent_group_id: 9 });
const loose = node(3, 'image', 900, 0, { media_filename: 'a.png' });
const nodes = [milk, eggs, loose, group];
const edges = [
  { source: '1', target: '2', data: { label: 'and' } },
  { source: '1', target: '3', data: {} },
];

test('a group is copied with its cards, itself first, and the links between them', () => {
  const clip = copyCards(nodes, edges, [group], 5);
  assert.deepEqual(clip.cards.map((c) => [c.id, c.group]), [['9', null], ['1', '9'], ['2', '9']]);
  assert.deepEqual(clip.links, [{ source: '1', target: '2', label: 'and' }]);
  assert.equal(clip.cards[1].auto_height, false);
  const [g, m] = pasteCards(clip, nodes, 5, { dx: 1000, dy: 10 });
  assert.deepEqual([g.payload.x, g.payload.y, g.payload.parent_group_id], [1000, 10, null]);
  assert.deepEqual([m.id, m.group, m.payload.title], ['1', '9', 'Milk']);
});

test('a card copied without its group joins the group it lands in', () => {
  const clip = copyCards(nodes, edges, [milk], 5);
  const parent = (dx) => pasteCards(clip, nodes, 5, { dx, dy: 0 })[0].payload.parent_group_id;
  assert.equal(parent(40), 9);
  assert.equal(parent(600), null);
});

test('files come from the board they were copied on, and a board is never put on itself', () => {
  const portal = node(4, 'board', 0, 500, { ref_id: 6 });
  const clip = copyCards([...nodes, portal], edges, [loose, portal], 5);
  const media = (board) => pasteCards(clip, [], board, { dx: 0, dy: 0 }).map((c) => [c.payload.kind, c.payload.media_board_id]);
  assert.deepEqual(media(5), [['image', undefined], ['board', undefined]]);
  assert.deepEqual(media(6), [['image', 5]]);
});

test('pasted cards lie around the cursor, but not right on top of others', () => {
  const clip = copyCards(nodes, edges, [milk, eggs], 5);
  assert.deepEqual(offsetTo(clip, [], { x: 135, y: 70 }), { dx: 0, dy: 0 });
  assert.deepEqual(offsetTo(clip, nodes, { x: 135, y: 70 }), { dx: 24, dy: 24 });
});

test('messages name one card and count more', () => {
  assert.equal(describe([milk]), '“Milk”');
  assert.equal(describe([node(1, 'list', 0, 0, { ref_summary: { name: 'Shop' } })]), '“Shop”');
  assert.equal(describe([node(1, 'card', 0, 0)]), 'card');
  assert.equal(describe([milk, eggs]), '2 cards');
  assert.equal(describe([], ['7']), 'link');
});

test('a group copied out of a larger group joins the one it lands in', () => {
  const outer = { ...node(7, 'group', 1000, 0), width: 900, height: 900 };
  const parent = (dx) => pasteCards(copyCards(nodes, edges, [group], 5), [...nodes, outer], 5, { dx, dy: 10 })[0].payload.parent_group_id;
  assert.equal(parent(1100), 7);
  assert.equal(parent(3000), null);
});
