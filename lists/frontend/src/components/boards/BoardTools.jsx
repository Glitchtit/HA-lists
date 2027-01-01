import { NodeToolbar, Position, useReactFlow, useStore, useStoreApi } from 'reactflow';
import Icon from '../ui/Icon';
import { palette } from './colors';

const isLocked = (s) => !(s.nodesDraggable || s.nodesConnectable || s.elementsSelectable);

/** Zoom, fit and lock: in the status bar, and on the canvas of phones. */
export function ZoomTools({ className = '' }) {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const store = useStoreApi();
  const zoom = useStore((s) => s.transform[2]);
  const locked = useStore(isLocked);
  const setFree = (free) => store.setState({ nodesDraggable: free, nodesConnectable: free, elementsSelectable: free });
  return (
    <div role="toolbar" aria-label="Zoom" className={`flex items-center gap-0.5 ${className}`}>
      <button type="button" className="ib" aria-label="Zoom out" title="Zoom out" onClick={() => zoomOut()}><Icon name="zoom-out" /></button>
      <span className="w-10 text-center tabular-nums text-ink-1">{Math.round(zoom * 100)}%</span>
      <button type="button" className="ib" aria-label="Zoom in" title="Zoom in" onClick={() => zoomIn()}><Icon name="zoom-in" /></button>
      <button type="button" className="ib" aria-label="Fit to screen" title="Fit to screen" onClick={() => fitView()}><Icon name="fit" /></button>
      <button
        type="button"
        className="ib"
        aria-pressed={locked}
        aria-label="Lock board"
        title={locked ? 'Unlock board' : 'Lock board'}
        onClick={() => setFree(locked)}
      >
        <Icon name={locked ? 'lock' : 'unlock'} />
      </button>
    </div>
  );
}

/** The colours a card or group can have. */
export function Swatches({ data, onColor }) {
  const { colors, current } = palette(data);
  return colors.map((c) => (
    <button
      key={c.name}
      type="button"
      className="board-swatch"
      aria-label={c.name}
      title={c.name}
      aria-pressed={c.fill === current}
      onClick={() => onColor(c.value)}
    >
      <span style={{ background: c.fill }}>{c.fill === current && <Icon name="check" size={14} />}</span>
    </button>
  ));
}

/** Any other colour, from the browser's own picker. */
export function CustomColor({ data, onColor }) {
  const { colors, current } = palette(data);
  const custom = !colors.some((c) => c.fill === current);
  return (
    <label className="board-swatch" title="Other colour">
      <span style={custom ? { background: current } : { background: 'var(--bg-4)', color: 'var(--fg-1)' }}><Icon name={custom ? 'check' : 'plus'} size={14} /></span>
      <input
        type="color"
        className="sr-only"
        aria-label="Other colour"
        defaultValue={/^#[\da-f]{6}$/i.test(data.color) ? data.color : '#ffd84d'}
        // The DOM's own event: React's onChange fires all the time while the colour is being dragged.
        ref={(el) => { if (el) el.onchange = () => onColor(el.value); }}
      />
    </label>
  );
}

/** The bar above the one selected card or group: its colours, edit and delete. */
export function CardTools({ node, onColor, onEdit, onDelete }) {
  const [, top, zoom] = useStore((s) => s.transform);
  const height = useStore((s) => s.height);
  const locked = useStore(isLocked);
  const { kind, title } = node.data;
  const isCard = kind === 'card';
  const hasSwatches = isCard || kind === 'group';
  // The name of a group and the title field of an untitled card are in between.
  const above = (kind === 'group' && 24) || (isCard && !title && 44) || 0;
  const offset = 12 + above * zoom;
  const nodeTop = node.position.y * zoom + top;
  const below = nodeTop < offset + 40; // the height of the bar
  const room = height - (nodeTop + node.height * zoom) - 40;
  return (
    <NodeToolbar
      nodeId={node.id}
      isVisible={!locked}
      align="start"
      position={below ? Position.Bottom : Position.Top}
      offset={below ? Math.min(12, room - 8) : offset} // on a card taller than the screen it lies over the end
      role="toolbar"
      aria-label={kind === 'group' ? 'Group' : 'Card'}
      className="board-card-tools nopan nodrag"
      style={{ zIndex: 1001 }} // groups lie behind the board, their tools must not
    >
      {hasSwatches && <><Swatches data={node.data} onColor={onColor} /><span className="w-2" /></>}
      {isCard && <button type="button" className="ib" aria-label="Edit text" title="Edit text" onClick={onEdit}><Icon name="edit" /></button>}
      <button type="button" className="ib" aria-label="Delete" title="Delete" onClick={onDelete}><Icon name="trash" /></button>
    </NodeToolbar>
  );
}
