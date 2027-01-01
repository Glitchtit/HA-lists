import { useEffect, useRef, useState } from 'react';
import { getOutgoingLinks } from '../../api';
import { useLiveChanges } from '../../live';
import Icon, { EntityIcon } from '../ui/Icon';
import PaneSection, { PANE_ROW, PaneText } from './PaneSection';

export default function OutgoingLinks({ noteId, onSelect }) {
  const [state, setState] = useState({ loading: true, items: [], error: null });

  const idRef = useRef(null);
  idRef.current = noteId;

  async function load() {
    if (noteId == null) return;
    try {
      const items = await getOutgoingLinks(noteId).catch((e) => (e.response?.status === 404 ? [] : Promise.reject(e)));
      if (idRef.current === noteId) setState({ loading: false, items, error: null });
    } catch (e) {
      if (idRef.current !== noteId) return;
      // What was loaded before stays.
      setState((cur) => (cur.loading ? { ...cur, loading: false, error: e.message || 'Failed to load outgoing links' } : cur));
    }
  }

  useEffect(() => {
    setState({ loading: noteId != null, items: [], error: null });
    load();
  }, [noteId]);
  useLiveChanges(load);

  return (
    <PaneSection title="Outgoing links" count={state.items.length}>
      {state.loading && <PaneText>Loading…</PaneText>}
      {state.error && <PaneText error>{state.error}</PaneText>}
      {!state.loading && !state.error && state.items.length === 0 && <PaneText>No outgoing links yet</PaneText>}
      <ul>
        {state.items.map((it, i) => (
          <li key={`${it.target_title}-${i}`}>
            <button
              type="button"
              disabled={!it.note_id}
              onClick={() => it.note_id && onSelect && onSelect(it.note_id)}
              className={`${PANE_ROW} disabled:opacity-100 disabled:text-ink-3`}
            >
              {it.note_id
                ? <EntityIcon kind="note" icon={it.resolved_icon} className="mt-0.5" />
                : <Icon name="link" className="mt-0.5" />}
              <span className="flex-1 min-w-0 truncate">{it.resolved_title || it.target_title}</span>
              <span className="shrink-0 text-xs leading-5 text-ink-4">
                {[it.link_type === 'embed' && 'embed', !it.note_id && 'unresolved'].filter(Boolean).join(', ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </PaneSection>
  );
}
