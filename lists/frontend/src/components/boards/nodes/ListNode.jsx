import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { EntityIcon } from '../../ui/Icon';
import { surfaceFill } from '../colors';

function ListNode({ data, selected }) {
  const summary = data?.ref_summary;
  // Only tombstone if we have a ref_id but no summary — not when summary is simply absent
  const tombstone = data?.ref_id != null && !summary;

  const itemCount = summary?.item_count ?? 0;
  const completedCount = summary?.completed_count ?? 0;
  const progress = itemCount > 0 ? Math.min(100, Math.round((completedCount / itemCount) * 100)) : 0;

  const handleClick = (e) => {
    if (e.defaultPrevented) return;
    if (data?.onOpenEntity && !tombstone) {
      data.onOpenEntity({ kind: 'list', id: data.ref_id });
    }
  };

  return (
    <div
      className={`bn ${selected ? 'selected' : ''} ${tombstone ? 'bn-tombstone' : ''}`}
      style={tombstone ? undefined : { background: surfaceFill(data?.color) }}
      onClick={handleClick}
    >
      <Handle type="target" position={Position.Top} />
      <div className="bn-header">
        <EntityIcon kind="list" icon={summary?.icon} />
        <span className="bn-header-title">
          {tombstone ? 'List deleted' : (summary?.name || 'Untitled list')}
        </span>
      </div>
      {!tombstone && (
        <>
          <div className="bn-body">
            <div className="bn-progress" aria-label="progress">
              <div className="bn-progress-bar" style={{ width: `${progress}%` }} />
            </div>
          </div>
          <div className="bn-footer">
            {completedCount} of {itemCount} done
          </div>
        </>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(ListNode);
