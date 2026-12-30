// Cards that other people are dragging: where they are heading, and when the saved
// position takes over again.

export const GIVE_UP_MS = 5000; // a drop that is not saved by then did not work

// `held`: card id → { by, at: [x, y] or [x, y, width, height], until, done }
//   until: set when the card was dropped. done: the saved position has arrived.

// Whoever drags a card first keeps it until the drop, so two people pulling at one
// card do not make it jump back and forth. The last drop is what gets saved and shown.
// Returns true when cards were dropped.
export function hold(held, from, nodes, end, now, mine) {
  let dropped = end;
  // A slow page skips messages: what is no longer dragged was dropped in a skipped one.
  for (const [id, h] of held) {
    if (h.by === from && !h.until && !(id in nodes)) { h.until = now + GIVE_UP_MS; dropped = true; }
  }
  for (const [id, at] of Object.entries(nodes)) {
    const h = held.get(id);
    if (mine.has(id) || (h && h.by !== from && !h.until)) continue;
    held.set(id, { by: from, at, until: end ? now + GIVE_UP_MS : null, done: false });
  }
  return dropped;
}

// Lets go of cards whose person left in the middle of a drag, and of drops that were
// never saved. True if there were any: the board must be loaded again.
export function letGo(held, people, now) {
  let any = false;
  for (const [id, h] of held) {
    if (h.done || (h.until ? h.until > now : people.has(h.by))) continue;
    held.delete(id);
    any = true;
  }
  return any;
}

const near = (a, b) => Math.abs(a - b) < 1;

// The board as saved has arrived. Returns the ids that stay where they are for now.
export function accept(held, saved) {
  const kept = new Set();
  for (const n of saved) {
    const id = String(n.id);
    const h = held.get(id);
    if (!h) continue;
    const [x, y, w, height] = h.at;
    const same = near(n.x, x) && near(n.y, y) && (w === undefined || (near(n.width, w) && near(n.height, height)));
    if (h.until && same && w !== undefined) { held.delete(id); continue; }
    if (h.until && same) { h.at = [n.x, n.y]; h.done = true; } // still gliding there
    kept.add(id);
  }
  return kept;
}

// From `a` the share `k` of the way to `b`, and all of it when that is close.
export const approach = (a, b, k) => (Math.abs(b - a) < 0.3 ? b : a + (b - a) * k);

export const arrived = (n, { at: [x, y, w, h] }) => n.position.x === x && n.position.y === y
  && (w === undefined || (n.remoteSize && near(n.width, w) && near(n.height, h))); // ReactFlow measures whole pixels

// The nodes one frame later; the same array when nothing moved.
export function glide(nodes, held, k) {
  let moved = false;
  const next = nodes.map((n) => {
    const h = held.get(n.id);
    if (!h || arrived(n, h)) return n;
    moved = true;
    const [x, y, w, height] = h.at;
    const position = { x: approach(n.position.x, x, k), y: approach(n.position.y, y, k) };
    if (w === undefined) return { ...n, position };
    const grow = (a, b) => { const v = approach(a, b, k); return near(v, b) ? b : v; };
    const size = { width: grow(n.width ?? w, w), height: grow(n.height ?? height, height) };
    return { ...n, position, ...size, style: { ...n.style, ...size }, remoteSize: true };
  });
  return moved ? next : nodes;
}
