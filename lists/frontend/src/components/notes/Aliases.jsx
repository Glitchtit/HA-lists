import { useEffect, useRef, useState } from 'react';
import * as api from '../../api';
import { useLiveChanges } from '../../live';
import Icon from '../ui/Icon';
import PaneSection, { PaneText } from './PaneSection';

export default function Aliases({ noteId }) {
  const [aliases, setAliases] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const idRef = useRef(null);
  idRef.current = noteId;

  async function load() {
    if (!noteId) return;
    try {
      const loaded = await api.getNoteAliases(noteId);
      if (idRef.current === noteId) setAliases(loaded);
    } catch (e) {
      if (idRef.current === noteId) setError(e.message || 'Failed to load aliases');
    }
  }

  useEffect(() => {
    setAliases([]);
    setError(null);
    load();
    // eslint-disable-next-line
  }, [noteId]);
  useLiveChanges(load);

  async function add(e) {
    e.preventDefault();
    const a = draft.trim();
    if (!a) return;
    setLoading(true);
    setError(null);
    try {
      const next = await api.addNoteAlias(noteId, a);
      setAliases(next);
      setDraft('');
    } catch (e) {
      if (e.response?.status === 409) setError('Conflicts with an existing note title');
      else setError(e.response?.data?.detail || e.message || 'Failed to add alias');
    } finally {
      setLoading(false);
    }
  }

  async function remove(alias) {
    try {
      await api.removeNoteAlias(noteId, alias);
      setAliases((prev) => prev.filter((a) => a.toLowerCase() !== alias.toLowerCase()));
    } catch (e) {
      setError(e.message || 'Failed to remove alias');
    }
  }

  if (!noteId) return null;

  return (
    <PaneSection title="Aliases" count={aliases.length} open={false}>
      <PaneText>
        Wikilinks like <code className="font-mono text-xs text-ink-2">[[alias]]</code> open this note.
      </PaneText>
      <form onSubmit={add} className="flex gap-1.5 pl-10 pr-4 py-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add alias…"
          className="field flex-1 min-w-0"
        />
        <button type="submit" disabled={loading || !draft.trim()} className="btn btn-soft">Add</button>
      </form>
      {error && <PaneText error>{error}</PaneText>}
      <ul>
        {aliases.map((a) => (
          <li key={a} className="group flex items-center justify-between gap-2 pl-10 pr-3 text-ink-1 hover:bg-surface-3">
            <span className="truncate" title={a}>{a}</span>
            <button
              type="button"
              onClick={() => remove(a)}
              className="ib opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
              title="Remove alias"
              aria-label={`Remove alias ${a}`}
            >
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
      </ul>
    </PaneSection>
  );
}
