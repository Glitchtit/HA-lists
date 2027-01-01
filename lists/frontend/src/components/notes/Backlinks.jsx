import { useEffect, useRef, useState } from 'react';
import { getBacklinks, getUnlinkedMentions } from '../../api';
import { useLiveChanges } from '../../live';
import { EntityIcon } from '../ui/Icon';
import PaneSection, { PANE_ROW, PaneText } from './PaneSection';

function Items({ items, onSelect }) {
  return (
    <ul>
      {items.map((b, i) => (
        <li key={i}>
          <button type="button" onClick={() => onSelect && onSelect(b.id ?? b.note_id)} className={PANE_ROW}>
            <EntityIcon kind="note" icon={b.icon} className="mt-0.5" />
            <span className="flex-1 min-w-0">
              <span className="block truncate">{b.title || 'Untitled'}</span>
              {b.snippet && <span className="line-clamp-2 text-xs text-ink-3">{b.snippet}</span>}
            </span>
            {b.link_type === 'embed' && <span className="shrink-0 text-xs leading-5 text-ink-4">embed</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export default function Backlinks({ noteId, onSelect }) {
  const [state, setState] = useState({ loading: true, links: [], unlinked: [], error: null });

  const idRef = useRef(null);
  idRef.current = noteId;

  async function load() {
    if (noteId == null) return;
    const none = (e) => (e?.response?.status === 404 ? [] : Promise.reject(e));
    try {
      const [links, unlinked] = await Promise.all([getBacklinks(noteId).catch(none), getUnlinkedMentions(noteId).catch(none)]);
      if (idRef.current !== noteId) return;
      setState({
        loading: false,
        links: Array.isArray(links) ? links : (links?.items || []),
        unlinked: Array.isArray(unlinked) ? unlinked : [],
        error: null,
      });
    } catch (e) {
      if (idRef.current !== noteId) return;
      // What was loaded before stays.
      setState((cur) => (cur.loading ? { ...cur, loading: false, error: e?.message || 'Failed to load backlinks' } : cur));
    }
  }

  useEffect(() => {
    setState({ loading: noteId != null, links: [], unlinked: [], error: null });
    load();
  }, [noteId]);
  useLiveChanges(load);

  const text = state.loading ? 'Loading…' : state.error;
  return (
    <>
      <PaneSection title="Backlinks" count={state.links.length}>
        {(text || state.links.length === 0) && <PaneText error={!!state.error}>{text || 'No backlinks yet'}</PaneText>}
        <Items items={state.links} onSelect={onSelect} />
      </PaneSection>
      {state.unlinked.length > 0 && (
        <PaneSection title="Unlinked mentions" count={state.unlinked.length}>
          <Items items={state.unlinked} onSelect={onSelect} />
        </PaneSection>
      )}
    </>
  );
}
