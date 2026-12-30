// Run: node --test src/components/boards/selection.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { followers, holdsContent, regroup, stackGroups } from './selection.js';

const node = (id, kind, x, y, data = {}) => ({
  id: String(id), position: { x, y }, width: kind === 'group' ? 400 : 100, height: kind === 'group' ? 300 : 100, data: { kind, ...data },
});

test('only cards that hold their own content are lost for good', () => {
  const holds = (kind, data) => holdsContent(node(1, kind, 0, 0, data));
  assert.equal(holds('card', { title: 'Milk', body: '' }), true);
  assert.equal(holds('card', { title: '', body: 'text' }), true);
  assert.equal(holds('image'), true);
  assert.equal(holds('file'), true);
  assert.equal(holds('card', { title: '', body: ' \n' }), false);
  for (const kind of ['list', 'note', 'table', 'board', 'group']) assert.equal(holds(kind, { title: 'x' }), false);
});

test('every dragged card joins the group it was dropped in', () => {
  const group = node(9, 'group', 0, 0);
  const dragged = [node(1, 'card', 20, 50), node(2, 'image', 150, 50), node(3, 'card', 900, 50, { parent_group_id: 9 })];
  assert.deepEqual(regroup([group, node(1, 'card', 900, 0), node(2, 'image', 900, 0), dragged[2]], dragged), [
    { id: '1', parent_group_id: 9 },
    { id: '2', parent_group_id: 9 },
    { id: '3', parent_group_id: null },
  ]);
});

test('the smallest group wins and an unchanged group needs no save', () => {
  const small = { ...node(8, 'group', 0, 0), width: 200, height: 200 };
  const card = node(1, 'card', 20, 20);
  assert.deepEqual(regroup([node(9, 'group', 0, 0), small, card], [card]), [{ id: '1', parent_group_id: 8 }]);
  const inside = node(1, 'card', 20, 20, { parent_group_id: 9 });
  assert.deepEqual(regroup([node(9, 'group', 0, 0), inside], [inside]), []);
});

test('a group dragged with some of its cards keeps them and pulls only the others along', () => {
  const [a, b, loose] = [node(1, 'card', 20, 20, { parent_group_id: 9 }), node(2, 'card', 150, 20, { parent_group_id: 9 }), node(3, 'card', 900, 0)];
  const group = node(9, 'group', 0, 0);
  const nodes = [group, a, b, loose];
  assert.deepEqual(followers(nodes, [group, a]).map((n) => n.id), ['2']);
  assert.deepEqual(followers(nodes, [a, loose]), []);
  // Another group lies where they land: the cards stay with the group that came along.
  const other = { ...node(8, 'group', 1000, 0), width: 150, height: 150 };
  const moved = [node(9, 'group', 1000, 0), node(1, 'card', 1020, 20, { parent_group_id: 9 })];
  assert.deepEqual(regroup([...nodes, other], moved), []);
});

test('a dragged group takes along loose cards lying in it, but not those of another group', () => {
  const group = node(9, 'group', 0, 0);
  const loose = node(1, 'card', 20, 20);
  const others = [node(2, 'card', 150, 20, { parent_group_id: 8 }), node(3, 'card', 900, 0), node(8, 'group', 100, 0)];
  const nodes = [group, loose, ...others];
  assert.deepEqual(followers(nodes, [group]).map((n) => n.id), ['1']);
  assert.deepEqual(regroup(nodes, [loose]), [{ id: '1', parent_group_id: 9 }]);
  assert.deepEqual(followers(nodes, [group, loose]), []);
  // In a smaller group on top: that one owns it.
  const small = { ...node(7, 'group', 0, 0), width: 150, height: 150 };
  assert.deepEqual(followers([small, ...nodes], [small]).map((n) => n.id), ['1']);
});

test('groups lie in larger groups and move with everything in them', () => {
  const outer = { ...node(9, 'group', 0, 0), width: 800, height: 600 };
  const inner = node(8, 'group', 100, 100, { parent_group_id: 9 });
  const looseInner = { ...node(7, 'group', 520, 100), width: 200, height: 200 };
  const nodes = [node(1, 'card', 120, 120, { parent_group_id: 8 }), inner, looseInner, node(2, 'card', 540, 120), outer];
  assert.deepEqual(followers(nodes, [outer]).map((n) => n.id).sort(), ['1', '2', '7', '8']);
  assert.deepEqual(followers(nodes, [inner]).map((n) => n.id), ['1']);
  assert.deepEqual(regroup(nodes, [looseInner]), [{ id: '7', parent_group_id: 9 }]);
  assert.deepEqual(regroup(nodes, [{ ...inner, position: { x: 2000, y: 0 } }]), [{ id: '8', parent_group_id: null }]);
  assert.deepEqual(regroup(nodes, [outer]), []); // never into a group of its own
  const grown = nodes.map((n) => (n === inner ? { ...inner, width: 2000, height: 2000 } : n));
  assert.deepEqual(regroup(grown, [outer]), []);
});

test('a group is drawn behind cards and smaller groups, selected or not', () => {
  const outer = { ...node(9, 'group', 0, 0), width: 800, height: 600 };
  const inner = node(8, 'group', 100, 100);
  for (const selected of [false, true]) {
    const nodes = stackGroups([{ ...inner }, { ...outer, selected }, { ...node(1, 'card', 0, 0), zIndex: 0 }]);
    const [i, o, c] = nodes.map((n) => n.zIndex + (n.selected ? 1000 : 0));
    assert.ok(o < i && i < c);
    assert.equal(stackGroups(nodes)[1], nodes[1]);
  }
});
