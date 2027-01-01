// Where a link leaves card `a` and arrives at card `b`: the middles of the sides that face each
// other, across the larger of the two gaps. In the shape getBezierPath takes.
export function edgeEnds(a, b) {
  const [ax, ay, bx, by] = [a.position.x, a.position.y, b.position.x, b.position.y];
  const gapX = Math.max(bx - (ax + a.width), ax - (bx + b.width));
  const gapY = Math.max(by - (ay + a.height), ay - (by + b.height));
  const middle = { sourceX: ax + a.width / 2, sourceY: ay + a.height / 2, targetX: bx + b.width / 2, targetY: by + b.height / 2 };
  if (gapX > gapY) {
    return middle.sourceX < middle.targetX
      ? { ...middle, sourceX: ax + a.width, sourcePosition: 'right', targetX: bx, targetPosition: 'left' }
      : { ...middle, sourceX: ax, sourcePosition: 'left', targetX: bx + b.width, targetPosition: 'right' };
  }
  return middle.sourceY < middle.targetY
    ? { ...middle, sourceY: ay + a.height, sourcePosition: 'bottom', targetY: by, targetPosition: 'top' }
    : { ...middle, sourceY: ay, sourcePosition: 'top', targetY: by + b.height, targetPosition: 'bottom' };
}
