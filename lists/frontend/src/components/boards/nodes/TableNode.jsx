import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import Icon, { EntityIcon } from '../../ui/Icon';
import { surfaceFill } from '../colors';
import Resizer from './Resizer';
import TableGrid from '../../tables/TableGrid';

function TableNode({ data, selected }) {
  const summary = data?.ref_summary;

  return (
    <div
      className={`bn bn-table ${selected ? 'selected' : ''} ${summary ? '' : 'bn-tombstone'}`}
      style={summary ? { background: surfaceFill(data?.color) } : undefined}
    >
      {selected && !data?.locked && (
        <Resizer
          minWidth={260}
          minHeight={150}
        />
      )}
      <Handle type="target" position={Position.Top} />
      <div className="bn-header">
        <EntityIcon kind="table" icon={summary?.icon} />
        <span className="bn-header-title">{summary ? summary.name : 'Table deleted'}</span>
        {summary && (
          <button
            type="button"
            className="ib -my-1 -mr-1.5 nodrag"
            title="Open table"
            aria-label="Open table"
            onClick={(e) => { e.stopPropagation(); data.onOpenEntity?.({ kind: 'table', id: data.ref_id }); }}
          >
            <Icon name="extract" />
          </button>
        )}
      </div>
      {summary && (
        <div className="bn-table-body nodrag nowheel nopan" onClick={(e) => e.stopPropagation() /* or a tap on a cell selects the card */}>
          <TableGrid tableId={data.ref_id} embedded />
        </div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(TableNode);
