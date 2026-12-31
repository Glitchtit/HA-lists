import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import Resizer from './Resizer';
import TableGrid from '../../tables/TableGrid';

function TableNode({ data, selected }) {
  const summary = data?.ref_summary;

  return (
    <div
      className={`bn bn-table ${selected ? 'selected' : ''} ${summary ? '' : 'bn-tombstone'}`}
      style={summary ? { borderLeftColor: data?.color || 'var(--brand-cobalt)' } : undefined}
    >
      {selected && !data?.locked && (
        <Resizer
          color="var(--brand-cobalt)"
          minWidth={260}
          minHeight={150}
        />
      )}
      <Handle type="target" position={Position.Top} />
      <div className="bn-header">
        <span className="bn-header-icon">{summary?.icon || '🧮'}</span>
        <span className="bn-header-title">{summary ? summary.name : '⚠ Table deleted'}</span>
        {summary && (
          <button
            type="button"
            className="bn-table-open nodrag"
            title="Open table"
            aria-label="Open table"
            onClick={(e) => { e.stopPropagation(); data.onOpenEntity?.({ kind: 'table', id: data.ref_id }); }}
          >
            ↗
          </button>
        )}
      </div>
      {summary && (
        <div className="bn-table-body nodrag nowheel nopan">
          <TableGrid tableId={data.ref_id} />
        </div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(TableNode);
