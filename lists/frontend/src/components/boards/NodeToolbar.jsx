import { useEffect, useMemo, useRef, useState } from 'react';
import { getLists, getNotes, listBoards, listTables } from '../../api';
import Icon, { EntityIcon } from '../ui/Icon';

const KINDS = {
  list: { fetch: getLists, label: 'List', title: 'Embed an existing list' },
  note: { fetch: getNotes, label: 'Note', title: 'Embed an existing note' },
  board: { fetch: listBoards, label: 'Board', title: 'Open another board as a portal on this canvas' },
  table: { fetch: listTables, label: 'Table', title: 'Add a new or existing table' },
};

function Picker({ kind, onPick, onClose, onDragStart, excludeId, onCreate }) {
  const [items, setItems] = useState([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const rootRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    KINDS[kind].fetch()
      .then((data) => {
        if (cancelled) return;
        const all = Array.isArray(data) ? data : (data?.items || []);
        const filtered = excludeId != null
          ? all.filter((it) => it.id !== excludeId)
          : all;
        setItems(filtered);
        setLoading(false);
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [kind, excludeId]);

  useEffect(() => {
    function handleDown(e) {
      // The parent also holds the toolbar button, whose own click closes the picker.
      if (!rootRef.current?.parentElement.contains(e.target)) onClose();
    }
    // Capture: the canvas stops mousedown from bubbling up to here.
    document.addEventListener('mousedown', handleDown, true);
    return () => document.removeEventListener('mousedown', handleDown, true);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => {
      const label = kind === 'note' ? (it.title || '') : (it.name || '');
      return label.toLowerCase().includes(q);
    });
  }, [items, query, kind]);

  return (
    <div ref={rootRef} className="board-picker pop">
      <div className="board-picker-hint">Click to add in the middle, or drag to place</div>
      <input
        autoFocus
        className="field"
        aria-label={`Search ${kind}s`}
        placeholder={`Search ${kind}s…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      />
      <div className="board-picker-list">
        {onCreate && (
          <button className="board-picker-item" onClick={() => onCreate(query.trim())}>
            <Icon name="plus" />
            <span className="board-picker-item-label">
              {query.trim() ? `New table “${query.trim()}”` : 'New table'}
            </span>
          </button>
        )}
        {loading && <div className="board-picker-empty">Loading…</div>}
        {!loading && filtered.length === 0 && (
          <div className="board-picker-empty">No {kind}s found.</div>
        )}
        {!loading && filtered.map((it) => (
          <button
            key={it.id}
            className="board-picker-item"
            draggable
            onDragStart={(e) => onDragStart(e, kind, it)}
            onClick={() => onPick(it)}
            title={(kind === 'note' ? it.title : it.name) || ''}
          >
            <EntityIcon kind={kind} icon={it.icon} />
            <span className="board-picker-item-label">
              {(kind === 'note' ? it.title : it.name) || `Untitled ${kind}`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export default function NodeToolbar({
  onAddCard,
  onAddList,
  onAddNote,
  onAddBoard,
  onAddTable,
  onNewTable,
  onAddGroup,
  onUploadFiles,
  onDragStartNew,
  currentBoardId,
  onOpenTemplates,
  backlinksOpen,
  onToggleBacklinks,
}) {
  const [open, setOpen] = useState(null); // 'list' | 'note' | 'board' | 'table' | null
  const fileInputRef = useRef(null);

  const handlePick = (kind) => (item) => {
    if (kind === 'list') onAddList(item);
    else if (kind === 'note') onAddNote(item);
    else if (kind === 'board') onAddBoard?.(item);
    else if (kind === 'table') onAddTable(item);
    setOpen(null);
  };

  const onPickFiles = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length && onUploadFiles) onUploadFiles(files);
    // reset so selecting the same file again re-fires change
    e.target.value = '';
  };

  return (
    <div className="board-tools">
      <span className="board-tool-label px-1 text-ink-3">Add</span>
      <button
        type="button"
        className="btn"
        draggable
        onDragStart={(e) => onDragStartNew(e, { kind: 'card' })}
        onClick={() => { setOpen(null); onAddCard(); }}
        aria-label="Add card"
        title="Add card: click for the middle, drag to place"
      >
        <Icon name="card" />
        <span className="board-tool-label">Card</span>
      </button>
      {Object.entries(KINDS).map(([kind, { label, title }]) => (
        <div key={kind} className="board-tool-menu">
          <button
            type="button"
            className="btn"
            aria-expanded={open === kind}
            aria-label={`Add ${kind}`}
            title={title}
            onClick={() => setOpen((v) => (v === kind ? null : kind))}
          >
            <EntityIcon kind={kind} />
            <span className="board-tool-label">{label}</span>
            <Icon name="chevron-down" size={12} className="board-tool-label text-ink-4" />
          </button>
          {open === kind && (
            <Picker
              kind={kind}
              onPick={handlePick(kind)}
              onClose={() => setOpen(null)}
              // Closed a moment later: a browser can drop the drag when what it started on is gone.
              onDragStart={(e, k, item) => { onDragStartNew(e, { kind: k, item }); setTimeout(() => setOpen(null)); }}
              excludeId={kind === 'board' ? currentBoardId : undefined}
              onCreate={kind === 'table' ? (name) => { onNewTable(name); setOpen(null); } : undefined}
            />
          )}
        </div>
      ))}
      <button
        type="button"
        className="btn"
        draggable
        onDragStart={(e) => onDragStartNew(e, { kind: 'group' })}
        onClick={() => { setOpen(null); onAddGroup?.(); }}
        aria-label="Add group"
        title="Add group: click for the middle, drag to place"
      >
        <Icon name="group" />
        <span className="board-tool-label">Group</span>
      </button>
      <span className="board-tool-gap" />
      <button
        type="button"
        className="btn"
        data-templates-toggle
        onClick={(e) => { setOpen(null); onOpenTemplates?.(e.currentTarget); }}
        aria-label="Templates"
        title="Insert a card from a template (shortcut: t)"
      >
        <Icon name="template" />
        <span className="board-tool-label">Templates</span>
      </button>
      <button
        type="button"
        className="btn"
        onClick={() => { setOpen(null); fileInputRef.current?.click(); }}
        aria-label="Upload"
        title="Upload an image or file; you can also paste or drop it on the board"
      >
        <Icon name="upload" />
        <span className="board-tool-label">Upload</span>
      </button>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        style={{ display: 'none' }}
        onChange={onPickFiles}
      />
      <button
        type="button"
        className="btn md:ml-auto"
        aria-pressed={backlinksOpen}
        onClick={() => { setOpen(null); onToggleBacklinks(); }}
        aria-label="Backlinks"
        title="Show boards and cards that link to this board"
      >
        <Icon name="backlink" />
        <span className="board-tool-label">Backlinks</span>
      </button>
    </div>
  );
}
