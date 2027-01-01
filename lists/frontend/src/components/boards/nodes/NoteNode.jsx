import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { EntityIcon } from '../../ui/Icon';
import { surfaceFill } from '../colors';
import NotePreview from '../../notes/NotePreview';

// Close any unclosed fenced code block (e.g. from body_preview truncation)
function safePreview(body, title) {
  if (!body) return '';
  const text = body.replace(/^\s*# (.+)\n/, (line, heading) => (heading.trim() === title ? '' : line)); // already in the header
  const fenceCount = (text.match(/^```/gm) || []).length;
  return fenceCount % 2 !== 0 ? text + '\n```' : text;
}

function NoteNode({ data, selected }) {
  const summary = data?.ref_summary;
  // Only tombstone if we have a ref_id but no summary — not when summary is simply absent
  const tombstone = data?.ref_id != null && !summary;

  const handleClick = (e) => {
    if (e.defaultPrevented) return;
    if (data?.onOpenEntity && !tombstone) {
      data.onOpenEntity({ kind: 'note', id: data.ref_id });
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
        <EntityIcon kind="note" icon={summary?.icon} />
        <span className="bn-header-title">
          {tombstone ? 'Note deleted' : (summary?.title || 'Untitled note')}
        </span>
      </div>
      {!tombstone && (
        <div className="bn-body">
          <div className="bn-note-body nowheel">
            <NotePreview body={safePreview(summary?.body_preview, summary?.title)} simplified />
          </div>
        </div>
      )}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(NoteNode);
