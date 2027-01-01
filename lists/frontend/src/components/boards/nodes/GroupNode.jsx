import { memo, useState } from 'react';
import { Handle, Position } from 'reactflow';
import Resizer from './Resizer';
import { groupColor } from '../colors';

function GroupNode({ data, selected }) {
  const [draft, setDraft] = useState(null); // null shows the saved title, which others can change
  const title = draft ?? (data?.title || '');
  const save = (patch) => data?.onUpdate?.(patch);
  const commitTitle = () => {
    setDraft(null);
    if (title !== (data?.title || '')) save({ title });
  };

  return (
    <div
      className={`bn-group ${selected ? 'selected' : ''}`}
      style={{ background: groupColor(data?.color).area }}
    >
      {selected && !data?.locked && (
        <Resizer
          minWidth={200}
          minHeight={140}
        />
      )}
      <Handle type="target" position={Position.Top} />
      <input
        className="bn-group-title nodrag"
        aria-label="Group title"
        size={Math.max(12, title.length)}
        value={title}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === 'Escape') setDraft(null);
        }}
        placeholder="Group title…"
      />
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(GroupNode);
