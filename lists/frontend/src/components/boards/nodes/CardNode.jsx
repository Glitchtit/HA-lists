import { memo, useEffect, useRef, useState } from 'react';
import { Handle, Position } from 'reactflow';
import Resizer from './Resizer';
import NotePreview from '../../notes/NotePreview';
import { isTouch } from '../../../touch';
import { cardFill } from '../colors';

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

function CardNode({ data, selected }) {
  // Text being typed; null shows the saved text, which others can change.
  const [titleDraft, setTitleDraft] = useState(null);
  const [draft, setDraft] = useState(null); // { base, text }
  const editing = draft !== null;
  const title = titleDraft ?? (data?.title || '');
  const body = data?.body || '';
  const textareaRef = useRef(null);

  useEffect(() => {
    if (editing && textareaRef.current) {
      textareaRef.current.focus();
      textareaRef.current.selectionStart = textareaRef.current.value.length;
    }
  }, [editing]);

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
      className={`bn bn-card ${selected ? 'selected' : ''} ${data?.title ? '' : 'bn-card-untitled'}`}
      style={{
        background: cardFill(data?.color),
        minWidth: fixed ? undefined : 240, // without a title only the text would set the width
      }}
    >
      {selected && !data?.locked && (
        <Resizer
          minWidth={160}
          minHeight={90}
        />
      )}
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
      </div>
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
            <NotePreview body={body || `*Double-${isTouch() ? 'tap' : 'click'} to edit*`} onToggleChecklist={handleToggleChecklist} lightBg />
          </div>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(CardNode);
