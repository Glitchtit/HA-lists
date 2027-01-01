import { useEffect, useState } from 'react';
import * as api from '../../api';
import { useLiveChanges } from '../../live';
import InlineEditLabel from '../InlineEditLabel';
import { TagChip } from '../ItemList';
import Icon, { EntityIcon } from '../ui/Icon';
import { errorText } from './errorText.js';
import PaneSection, { PANE_ROW, PaneText } from './PaneSection';

export default function TagsPane({ onSelect, onRenamed }) {
  const [tags, setTags] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [notesById, setNotesById] = useState({});
  const [renaming, setRenaming] = useState(null); // tag

  async function load() {
    try {
      setTags(await api.getNoteTags());
      setError(null);
    } catch (e) {
      if (loading) setError(e.message || 'Failed to load tags');
    } finally {
      setLoading(false);
    }
    if (expanded) await loadNotes();
  }
  useEffect(() => { load(); }, []);
  useLiveChanges(load);

  // For the titles and icons of an open tag's notes.
  async function loadNotes() {
    const all = await api.getNotes({ archived: true }).catch(() => null);
    if (all) setNotesById(Object.fromEntries(all.map((n) => [n.id, n])));
  }

  function toggle(tag) {
    setExpanded(expanded === tag ? null : tag);
    if (expanded !== tag) loadNotes();
  }

  async function rename(tag, next) {
    setRenaming(null);
    setError(null);
    try {
      await api.renameNoteTag(tag, next);
      onRenamed && onRenamed();
      setTags(await api.getNoteTags());
      setNotesById({});
      setExpanded(null);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <PaneSection title="All tags" count={tags.length} open={false}>
      {(loading || error) && <PaneText error={!!error}>{error || 'Loading tags…'}</PaneText>}
      {!loading && !error && tags.length === 0 && (
        <PaneText>No tags yet. Add <code className="font-mono text-xs">#tag</code> in any note body to see them here.</PaneText>
      )}
      <ul>
        {tags.map((entry) => {
          const isOpen = expanded === entry.tag;
          return (
            <li key={entry.tag}>
              <div className="group flex items-center gap-1 pl-10 pr-3 hover:bg-surface-3">
                {renaming === entry.tag ? <InlineEditLabel
                  value={entry.tag}
                  editing
                  onCommit={(next) => rename(entry.tag, next)}
                  onCancel={() => setRenaming(null)}
                  inputClassName="field flex-1 min-w-0 py-0 my-0.5"
                /> : <button
                  onClick={() => toggle(entry.tag)}
                  aria-expanded={isOpen}
                  className="flex-1 min-w-0 min-h-7 touch:min-h-11 flex items-center gap-2 text-left"
                >
                  <TagChip name={entry.tag} />
                  <span className="text-xs text-ink-4 tabular-nums">{entry.count}</span>
                </button>}
                <button
                  onClick={() => setRenaming(entry.tag)}
                  className="ib opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100"
                  aria-label={`Rename tag #${entry.tag}`}
                  title="Rename tag"
                >
                  <Icon name="edit" size={14} />
                </button>
              </div>
              {isOpen && (
                <ul>
                  {entry.note_ids.map((nid) => {
                    const n = notesById[nid];
                    return (
                      <li key={nid}>
                        <button
                          onClick={() => onSelect && onSelect(nid)}
                          className={`${PANE_ROW} !pl-12`}
                          title={n?.title || `Note ${nid}`}
                        >
                          <EntityIcon kind="note" icon={n?.icon} className="mt-0.5" />
                          <span className="min-w-0 truncate">{n?.title || `Note ${nid}`}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </PaneSection>
  );
}
