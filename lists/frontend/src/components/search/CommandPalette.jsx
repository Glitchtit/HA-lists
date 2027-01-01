import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { searchAll } from '../../api';
import Icon from '../ui/Icon';

const TYPE_META = {
  // The colours of the kinds, as everywhere else.
  list: { icon: 'list', color: 'text-kind-list', label: 'List' },
  item: { icon: 'check', label: 'Task' },
  board: { icon: 'board', color: 'text-kind-board', label: 'Board' },
  note: { icon: 'note', color: 'text-kind-note', label: 'Note' },
  card: { icon: 'card', label: 'Card' },
  table: { icon: 'table', color: 'text-kind-table', label: 'Table' },
};

export default function CommandPalette({ open, onClose, onJump }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);
  const debounceRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setResults([]);
    setActive(0);
    const id = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const query = q.trim();
    if (!query) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    let stale = false; // a slow answer must not replace a newer one
    debounceRef.current = setTimeout(() => {
      searchAll(query, 20)
        .catch(() => null)
        .then((data) => {
          if (stale) return;
          setResults(data?.results || []);
          setActive(0);
          setLoading(false);
        });
    }, 150);
    return () => {
      stale = true;
      clearTimeout(debounceRef.current);
    };
  }, [q, open]);

  const jump = useCallback((r) => {
    if (!r) return;
    if (r.type === 'board') onJump({ kind: 'board', id: r.id });
    else if (r.type === 'note') onJump({ kind: 'note', id: r.id });
    else if (r.type === 'table') onJump({ kind: 'table', id: r.id });
    else if (r.type === 'list') onJump({ kind: 'list', id: r.id });
    else if (r.type === 'item') onJump({ kind: 'list', id: r.list_id, itemId: r.id });
    else if (r.type === 'card' && r.board_id) onJump({ kind: 'board', id: r.board_id });
    onClose();
  }, [onJump, onClose]);

  const onKeyDown = useCallback((e) => {
    if (e.key === 'Escape') { onClose(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      jump(results[active]);
    }
  }, [onClose, results, active, jump]);

  const hint = useMemo(() => {
    if (loading) return 'Searching…';
    if (!q.trim()) return 'Type to search lists, tasks, notes, boards, tables, and cards';
    if (!results.length) return 'No matches';
    return `${results.length} result${results.length === 1 ? '' : 's'}`;
  }, [loading, q, results.length]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-2 px-2 md:pt-20 md:px-4 bg-black/60"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="dialog w-full max-w-2xl overflow-hidden"
      >
        <div className="flex items-center gap-3 pl-5 pr-4 h-12">
          <Icon name="search" className="text-ink-3" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Search everything"
            placeholder="Search everything"
            className="flex-1 min-w-0 bg-transparent outline-none text-[15px]"
          />
          <span className="touch:hidden text-xs text-ink-4">Esc</span>
          <button onClick={onClose} aria-label="Close" className="ib !hidden touch:!inline-flex -mr-3"><Icon name="close" size={18} /></button>
        </div>
        <div className="max-h-[50dvh] overflow-y-auto px-2">
          {results.map((r, i) => {
            const meta = TYPE_META[r.type] || { icon: 'notes-text', label: r.type };
            const activeRow = i === active;
            return (
              <button
                key={`${r.type}-${r.id}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => jump(r)}
                className={`w-full text-left px-3 py-2 flex items-start gap-3 rounded-md ${activeRow ? 'bg-sel' : ''}`}
              >
                <Icon name={meta.icon} className={`mt-0.5 ${meta.color || 'text-ink-3'}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 min-w-0 truncate text-sm">{r.title}</span>
                    <span className="shrink-0 text-xs text-ink-4">{meta.label}</span>
                  </div>
                  {r.snippet && (
                    <div className="text-xs text-ink-3 truncate mt-0.5">{r.snippet}</div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
        <div className="px-5 py-3 text-xs text-ink-4 flex items-center justify-between">
          <span>{hint}</span>
          <span className="touch:hidden">Up and down to move, Enter to open</span>
        </div>
      </div>
    </div>
  );
}
