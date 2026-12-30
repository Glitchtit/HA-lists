// What a delete or a drag of one or more board cards means for the board.

// True when deleting this card loses something that is stored nowhere else.
export function holdsContent({ data }) {
  if (data.kind === 'image' || data.kind === 'file') return true;
  return data.kind === 'card' && !!(data.title?.trim() || data.body?.trim());
}

const isGroup = (n) => n.data?.kind === 'group';

function area(group) {
  return (group.width || group.data?.width || 0) * (group.height || group.data?.height || 0);
}

// Cards and groups that have to come along because their group is dragged and they are not,
// at any depth. Loose ones lying in the group count too: they look like part of it.
export function followers(nodes, dragged) {
  const ids = new Set(dragged.map((n) => n.id));
  const groups = nodes.filter(isGroup);
  const parents = new Map(nodes.map((n) => [n.id, n.data?.parent_group_id == null
    ? containingGroup(n, groups)?.id
    : String(n.data.parent_group_id)]));
  const list = [];
  for (let before = -1; before < list.length;) {
    before = list.length;
    for (const n of nodes) {
      if (!ids.has(n.id) && ids.has(parents.get(n.id))) { ids.add(n.id); list.push(n); }
    }
  }
  return list;
}

// The smallest group whose box contains the node's center, or null. A group only fits in a larger one.
function containingGroup(node, groups) {
  const cx = node.position.x + (node.width || 240) / 2;
  const cy = node.position.y + (node.height || 160) / 2;
  const min = isGroup(node) ? area(node) : 0;
  let hit = null;
  for (const g of groups) {
    const w = g.width || g.data?.width || 0;
    const h = g.height || g.data?.height || 0;
    const { x, y } = g.position;
    if (cx >= x && cx <= x + w && cy >= y && cy <= y + h && area(g) > min && !(hit && area(g) >= area(hit))) hit = g;
  }
  return hit;
}

// The dropped cards and groups that landed in another group, or outside theirs.
export function regroup(nodes, dragged) {
  const moved = new Map(dragged.map((n) => [n.id, n]));
  const groups = nodes.filter(isGroup).map((n) => moved.get(n.id) || n);
  const changes = [];
  for (const n of dragged) {
    const parent = n.data?.parent_group_id ?? null;
    if (moved.has(String(parent))) continue;
    const inside = isGroup(n) ? followers(nodes, [n]) : []; // may be larger after a resize
    const target = containingGroup(n, groups.filter((g) => !inside.some((i) => i.id === g.id)));
    const targetId = target ? Number(target.id) : null;
    if (targetId !== parent) changes.push({ id: n.id, parent_group_id: targetId });
  }
  return changes;
}

// Groups lie behind everything else, smaller ones on top of larger ones.
export function stackGroups(nodes) {
  const order = nodes.filter(isGroup).sort((a, b) => area(b) - area(a)).map((n) => n.id);
  return nodes.map((n) => {
    if (!isGroup(n)) return n;
    // ReactFlow adds 1000 to what is selected, which would cover the cards.
    const zIndex = order.indexOf(n.id) - order.length - (n.selected ? 1000 : 0);
    return n.zIndex === zIndex ? n : { ...n, zIndex };
  });
}
