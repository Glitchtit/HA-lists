// Copying, cutting, pasting and duplicating cards.
import { followers, regroup } from './selection.js';

const FIELDS = ['kind', 'ref_id', 'title', 'body', 'color', 'width', 'height', 'auto_height',
  'media_filename', 'media_mime', 'media_size', 'media_alt'];
const NEAR = 24;

const nameOf = ({ data }) => data.title || data.ref_summary?.title || data.ref_summary?.name;

// What a message calls these cards and links: “Milk”, 3 cards, link.
export function describe(cards, links = []) {
  const [some, word] = cards.length ? [cards, 'card'] : [links, 'link'];
  if (some.length > 1) return `${some.length} ${word}s`;
  if (word === 'link') return word;
  return nameOf(some[0]) ? `“${nameOf(some[0])}”` : some[0].data.kind === 'group' ? 'group' : word;
}

// Cards to paste later, groups before what is in them, and the links between
// them. A group brings its cards.
export function copyCards(nodes, edges, picked, boardId) {
  let all = picked;
  for (let more = picked; more.length;) {
    more = followers(nodes, all);
    all = [...all, ...more];
  }
  const ids = new Set(all.map((n) => n.id));
  const parentOf = (n) => all.find((p) => p.id === String(n.data.parent_group_id));
  const depth = (n) => { const parent = parentOf(n); return parent ? depth(parent) + 1 : 0; };
  return {
    board: boardId,
    cards: nodes.filter((n) => ids.has(n.id)).sort((a, b) => depth(a) - depth(b)).map((n) => ({
      ...Object.fromEntries(FIELDS.filter((f) => n.data[f] != null).map((f) => [f, n.data[f]])),
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      group: parentOf(n)?.id ?? null,
      // As big as it looks, for a card that fits itself to its text.
      size: { width: n.width || n.data.width || 240, height: n.height || n.data.height || 160 },
      ref_summary: n.data.ref_summary ?? null,
    })),
    links: edges.filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, label: e.data?.label || '' })),
  };
}

// How far to move the copied cards to have them around `at`, but not right on top of others.
export function offsetTo({ cards }, nodes, at) {
  const left = Math.min(...cards.map((c) => c.x));
  const top = Math.min(...cards.map((c) => c.y));
  const right = Math.max(...cards.map((c) => c.x + c.size.width));
  const bottom = Math.max(...cards.map((c) => c.y + c.size.height));
  let dx = at.x - (left + right) / 2;
  let dy = at.y - (top + bottom) / 2;
  const hidden = () => cards.some((c) => nodes.some((n) =>
    Math.abs(n.position.x - c.x - dx) < NEAR && Math.abs(n.position.y - c.y - dy) < NEAR));
  while (hidden()) { dx += NEAR; dy += NEAR; }
  return { dx, dy };
}

// What to create on board `boardId`, in this order: { id, group, payload, ref_summary },
// `id` and `group` being those of the copied cards. `nodes` are the cards already there.
export function pasteCards({ board, cards }, nodes, boardId, { dx, dy }) {
  const moved = cards
    .filter((c) => !(c.kind === 'board' && c.ref_id === boardId)) // a board can't be on itself
    .map((c) => ({ ...c, x: c.x + dx, y: c.y + dy }));
  // What has no group of its own joins the one it lands in, as when dropped there.
  const loose = moved.filter((c) => !c.group)
    .map((c) => ({ id: `copy-${c.id}`, position: { x: c.x, y: c.y }, ...c.size, data: { kind: c.kind } }));
  const joins = new Map(regroup(nodes, loose).map((r) => [r.id, r.parent_group_id]));
  return moved.map(({ id, group, size, ref_summary, ...payload }) => ({
    id,
    group,
    ref_summary,
    payload: {
      ...payload,
      parent_group_id: joins.get(`copy-${id}`) ?? null,
      ...(payload.media_filename && board !== boardId ? { media_board_id: board } : {}),
    },
  }));
}
