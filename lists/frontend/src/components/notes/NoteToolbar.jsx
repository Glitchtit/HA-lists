import { useEffect, useState } from 'react';
import { noteMarkdown } from './exportNote.js';

function safeFilename(name) {
  return String(name || 'Untitled')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'Untitled';
}

function exportNote(note) {
  if (!note) return;
  const title = note.title || 'Untitled note';
  const content = noteMarkdown(note);
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeFilename(title)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function NoteToolbar({ note, chatOpen, onToggleChat, onOpenPane }) {
  const [hasSelection, setHasSelection] = useState(false);
  useEffect(() => {
    const on = (e) => setHasSelection(e.detail);
    window.addEventListener('lists:note-selection', on);
    return () => window.removeEventListener('lists:note-selection', on);
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line-1 bg-surface-1 px-4 py-1 md:py-2">
      <button
        type="button"
        aria-pressed={chatOpen}
        onClick={onToggleChat}
        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs ${
          chatOpen
            ? 'border-brand-cobalt bg-brand-cobalt text-white'
            : 'border-line-1 bg-surface-2 text-ink-2 hover:bg-surface-3'
        }`}
        title="Chat with Claude about your notes"
      >
        ✨ AI chat
      </button>

      <span className="hidden md:inline ml-2 text-[11px] uppercase tracking-wider text-ink-3">Refactor</span>
      <button
        type="button"
        disabled={!note || !hasSelection}
        onClick={() => typeof window !== 'undefined' && window.__listsExtractSelection?.()}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-1 bg-surface-2 px-2.5 py-1 text-xs text-ink-2 hover:bg-surface-3 disabled:opacity-50"
        title={hasSelection
          ? 'Extract selected text to a new note, leaving a [[wikilink]] in its place'
          : 'Select some text in source or split mode first, then extract it to a new note'}
      >
        ✂️ Extract
      </button>

      <span className="hidden md:inline ml-2 text-[11px] uppercase tracking-wider text-ink-3">Export</span>
      <button
        type="button"
        disabled={!note}
        onClick={() => exportNote(note)}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-1 bg-surface-2 px-2.5 py-1 text-xs text-ink-2 hover:bg-surface-3 disabled:opacity-50"
        title="Download note as .md"
      >
        ⬇️ .md
      </button>
      <button
        type="button"
        onClick={onOpenPane}
        className="md:hidden ml-auto rounded-md border border-line-1 bg-surface-2 px-2.5 py-1 text-xs text-ink-2"
        title="Show outline & backlinks"
      >
        📑 Outline
      </button>
    </div>
  );
}
