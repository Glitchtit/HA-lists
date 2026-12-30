import { memo, useEffect, useRef, useState } from 'react';
import { Handle, Position, NodeResizer, useReactFlow } from 'reactflow';
import NotePreview from '../../notes/NotePreview';
import { isTouch } from '../../../touch';

const PRESET_COLORS = [
  { name: 'gray',   value: 'var(--bg-3)' },
  { name: 'cobalt', value: 'var(--brand-cobalt)' },
  { name: 'green',  value: 'var(--success)' },
  { name: 'amber',  value: 'var(--warning)' },
  { name: 'rose',   value: 'var(--danger)' },
  { name: 'purple', value: '#7C3AED' },
];

function toggleChecklistAt(body, offset) {
  if (typeof offset !== 'number' || offset < 0 || offset >= body.length) return body;
  const lineStart = body.lastIndexOf('\n', offset) + 1;
  const lineEnd = body.indexOf('\n', offset);
  const end = lineEnd === -1 ? body.length : lineEnd;
  const line = body.slice(lineStart, end);
  const m = /\[( |x|X)\]/.exec(line);
  if (!m) return body;
  const absIdx = lineStart + m.index;
  const current = body[absIdx + 1];
  const replacement = current === ' ' ? 'x' : ' ';
  return body.slice(0, absIdx + 1) + replacement + body.slice(absIdx + 2);
}

function tintForColor(color) {
  // Semi-transparent card background derived from the dot colour.
  if (!color) return 'var(--bg-3)';
  if (color.startsWith('var(')) return color;
  return color;
}

function isLightColor(color) {
  if (!color || color.startsWith('var(')) return false;
  const hex = color.replace('#', '');
  if (hex.length < 6) return false;
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) > 0.5;
}

function CardNode({ data, selected, id }) {
  const rf = useReactFlow();
  // Text being typed; null shows the saved text, which others can change.
  const [titleDraft, setTitleDraft] = useState(null);
  const [draft, setDraft] = useState(null); // { base, text }
  const editing = draft !== null;
  const title = titleDraft ?? (data?.title || '');
  const body = data?.body || '';
  const [colorOpen, setColorOpen] = useState(false);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.selectionStart = textareaRef.current.value.length;
    }
  }, [editing]);

  const color = data?.color;
  const dotColor = color || 'var(--fg-4)';
  const light = isLightColor(color);
  const fixed = data?.auto_height === false; // user-resized → locked size, no auto-extend

  const save = (patch, baseBody) => {
    if (data?.onUpdate) data.onUpdate(patch, baseBody);
  };

  const commitTitle = () => {
    if (titleDraft === null) return;
    const next = titleDraft.trim();
    setTitleDraft(null);
    if (next !== (data?.title || '')) save({ title: next });
  };
  const commitBody = () => {
    if (!draft) return; // Escape closed it
    setDraft(null);
    if (draft.text !== draft.base) save({ body: draft.text }, draft.base);
  };

  const handleToggleChecklist = (offset) => {
    const next = toggleChecklistAt(body, offset);
    if (next !== body) save({ body: next }, body);
  };

  const handleBodyKey = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commitBody();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(null);
    }
  };

  return (
    <div
      className={`bn bn-card ${selected ? 'selected' : ''} ${light ? 'bn-card-light' : ''} ${data?.title ? '' : 'bn-card-untitled'}`}
      style={{
        background: tintForColor(color) || 'var(--bg-3)',
        borderLeftColor: color || 'var(--brand-cobalt)',
        position: 'relative',
        minWidth: fixed ? undefined : 240, // without a title only the text would set the width
        minHeight: (!fixed && light) ? (data?.width || 200) : undefined,
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <NodeResizer
        color="var(--brand-cobalt)"
        isVisible={selected}
        minWidth={160}
        minHeight={90}
        onResizeEnd={() => {
          // Persist the live (possibly edge-snapped) size from the store —
          // NodeResizer's own callback size is pre-snap.
          const n = rf.getNode(id);
          const w = Math.round(n?.width ?? data?.width ?? 0);
          const h = Math.round(n?.height ?? data?.height ?? 0);
          if (w && h) save({ width: w, height: h, auto_height: false });
        }}
      />
      <Handle type="target" position={Position.Top} />
      <div className="bn-header">
        <input
          className="bn-card-title"
          value={title}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
            else if (e.key === 'Escape') setTitleDraft(null);
          }}
          placeholder="Add a title…"
          aria-label="Card title"
        />
        <span
          className="bn-card-dot"
          title="Change colour"
          style={{ background: dotColor }}
          onClick={(e) => { e.stopPropagation(); setColorOpen((v) => !v); }}
        />
      </div>
      {colorOpen && (
        <div className="bn-color-popover" onClick={(e) => e.stopPropagation()}>
          {PRESET_COLORS.map((c) => (
            <span
              key={c.name}
              className="bn-color-swatch"
              title={c.name}
              style={{ background: c.value }}
              onClick={() => { save({ color: c.value }); setColorOpen(false); }}
            />
          ))}
        </div>
      )}
      <div
        className="bn-body"
        onDoubleClick={() => { if (!editing) setDraft({ base: body, text: body }); }}
      >
        {editing ? (
          <textarea
            ref={textareaRef}
            className="bn-card-body nodrag nowheel"
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onBlur={commitBody}
            onKeyDown={handleBodyKey}
            placeholder={isTouch() ? 'Write something…' : 'Write something… (Ctrl+Enter to save)'}
          />
        ) : (
          <div className="bn-note-body nowheel">
            <NotePreview body={body || `*Double-${isTouch() ? 'tap' : 'click'} to edit*`} onToggleChecklist={handleToggleChecklist} lightBg={light} />
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(CardNode);
