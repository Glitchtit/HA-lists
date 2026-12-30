import { useState } from 'react';
import Outline from './Outline';
import Backlinks from './Backlinks';
import Aliases from './Aliases';
import TagsPane from './TagsPane';
import OutgoingLinks from './OutgoingLinks';

// Phones: over the whole screen, opened from the note's toolbar.
const PANE = 'fixed inset-0 z-40 flex md:static md:z-auto md:w-72 flex-col border-l border-line-1 bg-surface-1';

export default function NotesRightPane({ note, visible, onVisible, onJump, onSelect, onTagRenamed }) {
  const [tab, setTab] = useState('outline');

  // Collapsed: just show the toggle button
  if (!visible) {
    return (
      <aside className="hidden md:flex flex-col border-l border-line-1 bg-surface-1">
        <button
          type="button"
          title="Show outline & backlinks"
          onClick={() => onVisible(true)}
          className="p-2 text-ink-3 hover:text-ink-1 hover:bg-surface-3 transition-colors"
          style={{ writingMode: 'vertical-rl', fontSize: '11px', letterSpacing: '0.08em', textTransform: 'uppercase', padding: '12px 6px' }}
        >
          ☰ Outline
        </button>
      </aside>
    );
  }

  if (!note) {
    return (
      <aside className={`${PANE} text-sm text-ink-3 items-center justify-center`}>
        <button
          type="button"
          title="Hide sidebar"
          aria-label="Close"
          onClick={() => onVisible(false)}
          className="absolute top-2 right-2 p-1 text-ink-3 hover:text-ink-1 hover:bg-surface-3 rounded transition-colors"
        >
          ✕
        </button>
        No note
      </aside>
    );
  }

  return (
    <aside aria-label="About this note" className={PANE}>
      <div className="flex items-start border-b border-line-1 bg-surface-2 text-xs">
        <div className="flex min-w-0 flex-1 flex-wrap">
          {['outline', 'backlinks', 'outgoing', 'aliases', 'tags'].map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`flex-1 px-1 md:px-2 py-2 uppercase md:tracking-wider transition-colors ${
                tab === t
                  ? 'bg-surface-1 text-ink-1 border-b-2 border-brand-cobalt'
                  : 'text-ink-3 hover:text-ink-1 hover:bg-surface-3'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          type="button"
          title="Hide sidebar"
          aria-label="Close"
          onClick={() => onVisible(false)}
          className="px-2 py-2 text-ink-3 hover:text-ink-1 hover:bg-surface-3 transition-colors"
        >
          ✕
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-hidden">
        {tab === 'outline' ? (
          <Outline body={note.body || ''} onJump={onJump} />
        ) : tab === 'backlinks' ? (
          <Backlinks noteId={note.id} onSelect={onSelect} />
        ) : tab === 'outgoing' ? (
          <OutgoingLinks noteId={note.id} onSelect={onSelect} />
        ) : tab === 'aliases' ? (
          <Aliases noteId={note.id} />
        ) : (
          <TagsPane onSelect={onSelect} onRenamed={onTagRenamed} />
        )}
      </div>
    </aside>
  );
}
