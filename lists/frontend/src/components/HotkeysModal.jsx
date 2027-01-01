import Icon from './ui/Icon';
import Modal from './ui/Modal';

const SHORTCUTS = [
  { group: 'Navigation', items: [
    { keys: ['Ctrl', 'K'], desc: 'Open command palette / global search' },
    { keys: ['Ctrl', 'N'], desc: 'New note (installed app only; browser tabs open a window)' },
    { keys: ['Ctrl', 'Alt', 'T'], desc: "Open today's daily note" },
    { keys: ['Ctrl', 'Enter'], desc: 'Toggle view/split in note editor' },
    { keys: ['?'], desc: 'Open this shortcuts help' },
    { keys: ['Esc'], desc: 'Close palettes / modals' },
  ]},
  { group: 'Editing', items: [
    { keys: ['Ctrl', 'Z'], desc: 'Undo the last change, on any screen' },
    { keys: ['Ctrl', 'Shift', 'Z'], desc: 'Redo (Ctrl+Y too)' },
    { keys: ['F2'], desc: 'Rename the focused sidebar entry or the open item' },
    { keys: ['Del'], desc: 'Delete it (asks first)' },
    { keys: ['Ctrl', 'D'], desc: 'Duplicate it' },
    { keys: ['Ctrl', 'F'], desc: 'Find in note (opens CodeMirror search panel)' },
    { keys: ['Ctrl', 'G'], desc: 'Jump to next find match' },
  ]},
  { group: 'Boards (canvas)', items: [
    { keys: ['t'], desc: 'Open template picker at cursor' },
    { keys: ['c'], desc: 'Quick-capture a blank card at cursor' },
    { keys: ['Ctrl', 'A'], desc: 'Select everything' },
    { keys: ['Shift'], desc: 'Hold to add cards by clicking, or to drag a selection box' },
    { keys: ['Esc'], desc: 'Clear the selection' },
    { keys: ['←↑↓→'], desc: 'Move the selection (with Shift further)' },
    { keys: ['Ctrl', 'C'], desc: 'Copy the selection (Ctrl+X cuts)' },
    { keys: ['Ctrl', 'V'], desc: 'Paste cards, images or files' },
    { keys: ['Ctrl', 'D'], desc: 'Duplicate the selection' },
    { keys: ['Del'], desc: 'Delete the selection (Backspace too)' },
  ]},
  { group: 'Tables', items: [
    { keys: ['F2'], desc: 'Edit the cell (or just start typing)' },
    { keys: ['Enter'], desc: 'Save the cell and move down' },
    { keys: ['Tab'], desc: 'Save the cell and move right' },
    { keys: ['Shift', '↓'], desc: 'Extend the selection' },
    { keys: ['Del'], desc: 'Clear the selected cells' },
    { keys: ['Ctrl', 'B'], desc: 'Bold (Ctrl+I for italic)' },
    { keys: ['Ctrl', 'Z'], desc: 'Undo in the table (Ctrl+Y redoes)' },
  ]},
];

function Key({ children }) {
  return (
    <kbd className="rounded bg-surface-3 px-1.5 py-0.5 text-[11px] font-mono text-ink-1">
      {children}
    </kbd>
  );
}

export default function HotkeysModal({ open, onClose }) {
  if (!open) return null;
  return (
    <Modal label="Keyboard shortcuts" onClose={onClose} className="max-w-lg max-h-[80dvh]">
      <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
        <h2 className="flex-1 text-[15px] leading-[22px] font-semibold">Keyboard shortcuts</h2>
        <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
      </div>
      <div className="flex-1 overflow-auto px-5 pb-4 space-y-5">
        {SHORTCUTS.map((sect) => (
          <section key={sect.group}>
            <h3 className="mb-1.5 font-semibold">{sect.group}</h3>
            <ul className="space-y-1.5">
              {sect.items.map((s, i) => (
                <li key={i} className="flex items-center justify-between gap-3">
                  <span className="text-ink-2">{s.desc}</span>
                  <span className="shrink-0 flex items-center gap-1">
                    {s.keys.map((k, j) => (
                      <span key={j} className="flex items-center gap-1">
                        {j > 0 && <span className="text-ink-4 text-xs">+</span>}
                        <Key>{k}</Key>
                      </span>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="px-5 py-3 text-xs text-ink-4">
        Press <Key>?</Key> anywhere outside an input to open this list.
      </div>
    </Modal>
  );
}
