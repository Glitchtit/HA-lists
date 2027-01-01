import { useEffect, useMemo, useState } from 'react';
import * as api from '../../api';
import { matchTags } from './matchTags.js';

const W = 240;
const MAX_ROWS = 8;

let cache = null;
let cacheAt = 0;

async function getTagList() {
  const now = Date.now();
  if (cache && now - cacheAt < 5000) return cache;
  try {
    cache = await api.getNoteTags();
    cacheAt = now;
  } catch {
    cache = cache || [];
  }
  return cache || [];
}

export function invalidateTagCache() {
  cache = null;
  cacheAt = 0;
}

export default function TagSuggest({ trigger, onPick, onClose }) {
  const [tags, setTags] = useState([]);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    if (!trigger) return;
    let cancelled = false;
    getTagList().then((t) => { if (!cancelled) setTags(t); });
    return () => { cancelled = true; };
  }, [trigger]);

  const filtered = useMemo(() => {
    if (!trigger) return [];
    return matchTags(tags, trigger.query || '').slice(0, MAX_ROWS);
  }, [tags, trigger]);

  useEffect(() => { setIdx(0); }, [trigger?.query]);

  useEffect(() => {
    if (!trigger) return undefined;
    function onKey(e) {
      if (e.ctrlKey || e.metaKey) return; // Ctrl+Enter switches the mode, it does not pick
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIdx((i) => Math.min(filtered.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (filtered[idx]) {
          e.preventDefault();
          onPick && onPick(filtered[idx]);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onClose && onClose();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [trigger, filtered, idx, onPick, onClose]);

  if (!trigger || filtered.length === 0) return null;
  const top = Math.min(window.innerHeight - 240, trigger.y);
  const left = Math.min(window.innerWidth - W - 16, trigger.x);

  return (
    <div
      role="listbox"
      onMouseDown={(e) => e.preventDefault()} // keep focus in the editor: losing it closes the list
      style={{ position: 'fixed', left, top, width: W, zIndex: 60 }}
      className="pop overflow-hidden"
    >
      <div className="px-3 pt-2 pb-1 text-xs text-ink-4">
        Tag #{trigger.query || ' (type to filter)'}
      </div>
      <ul className="p-1 max-h-[280px] overflow-auto">
        {filtered.map((t, i) => (
          <li key={t.tag}>
            <button
              type="button"
              onClick={() => onPick && onPick(t)}
              onMouseEnter={() => setIdx(i)}
              className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1 text-left text-[13px] ${
                i === idx ? 'bg-sel text-ink-1' : 'text-ink-2 hover:bg-surface-3'
              }`}
            >
              <span className="truncate">#{t.tag}</span>
              <span className="shrink-0 text-xs text-ink-4 tabular-nums">{t.count}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
