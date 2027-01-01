import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import NoteSource from './NoteSource';
import NotePreview from './NotePreview';
import WikilinkSuggest, { invalidateNoteCache } from './WikilinkSuggest';
import TagSuggest, { invalidateTagCache } from './TagSuggest';
import SlashSuggest from './SlashSuggest';
import Icon from '../ui/Icon';
import ViewHeader, { StatusItems } from '../ui/ViewHeader';
import { exportNote } from './exportNote.js';
import { errorText } from './errorText.js';
import useEscape from '../../useEscape';
import * as api from '../../api';

function countStats(body) {
  const text = String(body || '');
  const chars = text.length;
  // Strip frontmatter, code fences, inline code, callout markers, and
  // wikilink/embed brackets so the word count reflects prose, not
  // markdown plumbing.
  const stripped = text
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t)
    .replace(/^>\s*\[![^\]]+\][+-]?/gm, ' ')
    .replace(/[#*_~>`-]/g, ' ');
  const words = stripped.trim() ? stripped.trim().split(/\s+/).length : 0;
  return { words, chars };
}

function toggleChecklistAt(body, offset) {
  if (typeof offset !== 'number' || offset < 0 || offset >= body.length) return body;
  // Find the nearest '[ ]' or '[x]' at or after the offset on that line.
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

const noDoc = { subscribe: () => () => {}, getDraft: () => '' };

export default function NoteEditor({
  note,
  doc,
  onChange,
  onWikilinkClick,
  onWikilinkOpenInBackground,
  onNoteSelect,
  onEmbedFetch,
  mode: modeProp,
  onModeChange,
  onExtracted,
  onOpenPane,
}) {
  const sourceRef = useRef(null);
  const [linkTrigger, setLinkTrigger] = useState(null);
  const [tagTrigger, setTagTrigger] = useState(null);
  const [slashTrigger, setSlashTrigger] = useState(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [extract, setExtract] = useState(null); // { title, error, busy } while asking for the name of the new note
  useEscape(() => setExtract(null));

  // Refresh autocomplete caches when a note saves (title might have changed)
  useEffect(() => { invalidateNoteCache(); invalidateTagCache(); }, [note?.id, note?.title]);
  const [modeState, setModeState] = useState('view'); // 'split' | 'source' | 'view'
  const mode = modeProp ?? modeState;
  const setMode = (m) => { if (onModeChange) onModeChange(m); else setModeState(m); };
  const { subscribe, getDraft } = doc || noDoc;
  const draftBody = useSyncExternalStore(subscribe, getDraft);
  // null while the title is not being edited, so a rename by someone else shows up.
  const [draftTitle, setDraftTitle] = useState(null);
  useEffect(() => { setDraftTitle(null); }, [note?.title]);

  const commitTitle = () => {
    if (!note || draftTitle === null) return;
    const title = draftTitle.trim();
    if (title && title !== (note.title || '')) onChange && onChange({ title });
    else setDraftTitle(null);
  };

  // `next` was made from `base`; save at once instead of waiting for a pause in typing.
  const changeBody = (next, base) => {
    const change = (to, from) => { doc.edit(to, from); doc.sync(); };
    change(next, base);
    api.history.local(`edit note “${note.title}”`, () => change(base, next), () => change(next, base));
  };

  const handleToggleChecklist = (offset) => {
    const next = toggleChecklistAt(draftBody, offset);
    if (next !== draftBody) changeBody(next, draftBody);
  };

  const stats = useMemo(() => countStats(draftBody), [draftBody]);

  const openExtract = () => {
    const firstLine = sourceRef.current.getSelection().text.trim().split('\n', 1)[0].replace(/^#+\s+/, '').trim();
    setExtract({ title: firstLine.slice(0, 80) || 'Extracted note' });
  };

  async function extractSelection(e) {
    e.preventDefault();
    const ref = sourceRef.current;
    const sel = ref?.getSelection();
    const title = extract.title.trim();
    if (!title || !sel?.text.trim() || extract.busy) return;
    setExtract({ title, busy: true });
    try {
      // The editor's own undo puts the text back; undoing only the new note would lose it.
      const created = await api.history.within(null, () => api.createNote({
        title,
        body: sel.text,
        folder_id: note.folder_id ?? null,
      }));
      ref.replaceSelection(`[[${created.title}]]`);
      setExtract(null);
      onExtracted && onExtracted(created);
    } catch (err) {
      setExtract({ title, error: errorText(err) });
    }
  }

  if (!note) {
    return (
      <div className="flex h-full items-center justify-center text-ink-3">
        No note selected
      </div>
    );
  }

  const titleField = (
    <div className="note-title" data-text={draftTitle ?? note.title ?? ''}>
      <textarea
        rows={1}
        aria-label="Note title"
        value={draftTitle ?? note.title ?? ''}
        placeholder="Untitled note"
        onChange={(e) => setDraftTitle(e.target.value.replace(/\s*\n\s*/g, ' '))}
        onBlur={commitTitle}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
      />
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface-2">
      <ViewHeader phone>
        <div role="group" aria-label="Mode" className="seg mr-auto md:mr-2">
          {['source', 'split', 'view'].map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} className="capitalize" onClick={() => setMode(m)}>
              {m}
            </button>
          ))}
        </div>
        <div className="relative">
          <button
            type="button"
            className="ib"
            disabled={!hasSelection}
            onClick={openExtract}
            aria-expanded={!!extract}
            aria-label="Extract selection"
            title={hasSelection
              ? 'Extract selected text to a new note, leaving a [[wikilink]] in its place'
              : 'Select some text in source or split mode first, then extract it to a new note'}
          >
            <Icon name="extract" />
          </button>
          {extract && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setExtract(null)} />
              <form onSubmit={extractSelection} className="pop absolute right-0 top-full z-30 mt-1 w-64 p-2 flex flex-col gap-2">
                <input
                  autoFocus
                  aria-label="New note title"
                  className="field"
                  value={extract.title}
                  onChange={(e) => setExtract({ title: e.target.value })}
                  onFocus={(e) => e.target.select()}
                />
                {extract.error && <div role="alert" className="px-1 text-xs text-semantic-danger">{extract.error}</div>}
                <button type="submit" className="btn btn-primary" disabled={!extract.title.trim() || extract.busy}>Extract to new note</button>
              </form>
            </>
          )}
        </div>
        <button type="button" className="ib" onClick={() => exportNote(note)} aria-label="Export .md" title="Download note as .md">
          <Icon name="export" />
        </button>
        <button type="button" className="ib md:hidden" onClick={onOpenPane} aria-label="Outline and links" title="Show outline & backlinks">
          <Icon name="outline" />
        </button>
      </ViewHeader>

      {mode === 'source' && <div className="note-page w-full shrink-0 !pb-0 -mb-3">{titleField}</div>}
      <div className="flex flex-col md:flex-row min-h-0 flex-1">
        {mode !== 'view' && (
          <div className={`min-w-0 ${mode === 'split' ? 'h-1/2 md:h-auto md:w-1/2 bg-surface-1' : 'h-full w-full md:h-auto'}`}>
            <NoteSource
              ref={sourceRef}
              value={draftBody}
              onChange={(v) => doc.edit(v)}
              onBlur={() => {
                setLinkTrigger(null);
                setTagTrigger(null);
                setSlashTrigger(null);
                if (doc.isDirty()) doc.sync();
              }}
              onSelection={setHasSelection}
              onLinkAutocomplete={setLinkTrigger}
              onTagAutocomplete={setTagTrigger}
              onSlashAutocomplete={setSlashTrigger}
            />
          </div>
        )}
        {mode !== 'source' && (
          <div className={`min-w-0 overflow-auto ${mode === 'split' ? 'h-1/2 md:h-auto md:w-1/2' : 'h-full w-full md:h-auto'}`}>
            <div className="note-page">
              {titleField}
              <NotePreview
                body={draftBody}
                title={note.title}
                onWikilinkClick={onWikilinkClick}
                onWikilinkOpenInBackground={onWikilinkOpenInBackground}
                onNoteSelect={onNoteSelect}
                onEmbedResolve={onEmbedFetch}
                onToggleChecklist={handleToggleChecklist}
                onBodyChange={changeBody}
                visitedEmbeds={new Set(note.id != null ? [note.id] : [])}
              />
            </div>
          </div>
        )}
      </div>

      <WikilinkSuggest
        trigger={linkTrigger}
        onPick={(n) => {
          const ref = sourceRef.current;
          if (ref && linkTrigger) {
            ref.replaceRange(linkTrigger.from, linkTrigger.to, `[[${n.title}]]`);
          }
          setLinkTrigger(null);
        }}
        onClose={() => setLinkTrigger(null)}
      />
      <TagSuggest
        trigger={tagTrigger}
        onPick={(t) => {
          const ref = sourceRef.current;
          if (ref && tagTrigger) {
            ref.replaceRange(tagTrigger.from, tagTrigger.to, `#${t.tag} `);
          }
          setTagTrigger(null);
        }}
        onClose={() => setTagTrigger(null)}
      />
      <SlashSuggest
        trigger={slashTrigger}
        onPick={(cmd) => {
          const ref = sourceRef.current;
          if (ref && slashTrigger) {
            const text = typeof cmd.snippet === 'function' ? cmd.snippet() : cmd.snippet;
            ref.replaceRange(slashTrigger.from, slashTrigger.to, text, cmd.cursorOffset);
          }
          setSlashTrigger(null);
        }}
        onClose={() => setSlashTrigger(null)}
      />

      <StatusItems>
        <span title="Word count">{stats.words.toLocaleString()} {stats.words === 1 ? 'word' : 'words'}</span>
        <span title="Character count">{stats.chars.toLocaleString()} {stats.chars === 1 ? 'character' : 'characters'}</span>
      </StatusItems>
    </div>
  );
}
