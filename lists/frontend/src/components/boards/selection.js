// What a delete or a drag of one or more board cards means for the board.

// True when deleting this card loses something that is stored nowhere else.
export function holdsContent({ data }) {
  if (data.kind === 'image' || data.kind === 'file') return true;
  return data.kind === 'card' && !!(data.title?.trim() || data.body?.trim());
}

// Cards that have to come along because their group is dragged and they are not.
// A loose card lying in the group counts too: it looks like part of it.
export function followers(nodes, dragged) {
  const ids = new Set(dragged.map((n) => n.id));
  const groups = nodes.filter((n) => n.data?.kind === 'group');
  return nodes.filter((n) => !ids.has(n.id) && ids.has(n.data?.parent_group_id == null && n.data?.kind !== 'group'
    ? containingGroup(n, groups)?.id
    : String(n.data?.parent_group_id)));
}

// The smallest group whose box contains the node's center, or null.
function containingGroup(node, groups) {
  const cx = node.position.x + (node.width || 240) / 2;
  const cy = node.position.y + (node.height || 160) / 2;
  let hit = null;
  let hitArea = Infinity;
  for (const g of groups) {
    const w = g.width || g.data?.width || 0;
    const h = g.height || g.data?.height || 0;
    const { x, y } = g.position;
    if (cx >= x && cx <= x + w && cy >= y && cy <= y + h && w * h < hitArea) {
      hit = g;
      hitArea = w * h;
    }
  }
  return hit;
}

// The dropped cards that landed in another group, or outside theirs.
export function regroup(nodes, dragged) {
  const moved = new Map(dragged.map((n) => [n.id, n]));
  const groups = nodes.filter((n) => n.data?.kind === 'group').map((n) => moved.get(n.id) || n);
  const changes = [];
  for (const n of dragged) {
    const parent = n.data?.parent_group_id ?? null;
    if (n.data?.kind === 'group' || moved.has(String(parent))) continue;
    const target = containingGroup(n, groups);
    const targetId = target ? Number(target.id) : null;
    if (targetId !== parent) changes.push({ id: n.id, parent_group_id: targetId });
  }
  return changes;
}
