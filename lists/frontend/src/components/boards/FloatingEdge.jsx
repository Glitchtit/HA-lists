import { BaseEdge, getBezierPath, useStore } from 'reactflow';
import { edgeEnds } from './edgeEnds';

/** A link drawn between the two sides of its cards that face each other. */
export default function FloatingEdge({ source, target, ...props }) {
  const a = useStore((s) => s.nodeInternals.get(source));
  const b = useStore((s) => s.nodeInternals.get(target));
  if (!a?.width || !b?.width) return null;
  const [path, labelX, labelY] = getBezierPath(edgeEnds(a, b));
  return <BaseEdge {...props} path={path} labelX={labelX} labelY={labelY} />;
}
