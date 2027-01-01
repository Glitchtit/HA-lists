import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { search, searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { foldGutter, foldKeymap, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { color, oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import icons from '../ui/icons';
import { hunk } from '../../merge.js';

// One Dark's list of what gets a colour, in our colours.
const COLORS = {
  [color.coral]: 'var(--fg-1)', // headings
  [color.sage]: 'var(--fg-4)', // markdown's own marks
  [color.stone]: 'var(--brand-cobalt-300)',
  [color.cyan]: 'var(--brand-cobalt-300)',
  [color.malibu]: 'var(--brand-cobalt-300)',
  [color.whiskey]: 'var(--brand-orange-300)',
  [color.chalky]: 'var(--kind-note)',
  [color.violet]: 'var(--kind-board)',
  [color.ivory]: 'var(--fg-1)',
  [color.invalid]: 'var(--danger)',
};
const highlight = HighlightStyle.define(oneDarkHighlightStyle.specs.map((s) => (s.color ? { ...s, color: COLORS[s.color] } : s)));

const svg = (name) => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="#9197A4" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
function foldMarker(open) {
  const el = document.createElement('span');
  el.title = open ? 'Fold' : 'Unfold';
  el.innerHTML = svg(open ? 'chevron-down' : 'chevron-right');
  return el;
}

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', color: 'var(--fg-1)', backgroundColor: 'transparent' },
  // The same measure as the rendered note, with the scrollbar still at the edge of the pane.
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '22px', padding: '0 max(0px, calc(50% - 340px))' },
  '.cm-content': { padding: '20px 24px 64px 2px', caretColor: 'var(--fg-1)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg-1)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': { backgroundColor: 'var(--brand-cobalt)' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none' },
  '.cm-foldGutter span': { display: 'block', padding: '4px 0 0 2px', cursor: 'pointer' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--bg-3)', border: 'none', color: 'var(--fg-3)', padding: '0 4px' },
  '.cm-selectionMatch': { backgroundColor: 'var(--bg-4)' },
  '.cm-searchMatch': { backgroundColor: '#472F1B', outline: '1px solid #FFC48C' },
  '.cm-searchMatch-selected': { backgroundColor: '#8A4B14' },
  '.cm-panels': { backgroundColor: 'var(--bg-1)', color: 'var(--fg-3)' },
  '.cm-panels.cm-panels-top': { borderBottom: 'none' },
  '.cm-panel.cm-search': { padding: '8px 40px 8px 24px', fontFamily: 'var(--font-body)', fontSize: '13px' },
  '.cm-panel.cm-search label': { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '13px' },
  '.cm-textfield': { maxWidth: '100%', minHeight: '28px', padding: '2px 8px', border: 'none', borderRadius: '6px', backgroundColor: 'var(--bg-3)', color: 'var(--fg-1)', fontSize: '13px' },
  '.cm-button': { minHeight: '28px', padding: '2px 10px', border: 'none', borderRadius: '6px', background: 'var(--bg-3)', color: 'var(--fg-1)', fontSize: '13px' },
  '.cm-panel.cm-search :is(input, button, label)': { verticalAlign: 'middle' },
  '.cm-button:hover': { background: 'var(--bg-4)' },
  '.cm-panel.cm-search [name=close]': {
    top: '8px', right: '8px', width: '28px', height: '28px', borderRadius: '6px', fontSize: '0',
    background: `url("data:image/svg+xml,${encodeURIComponent(svg('close'))}") center no-repeat`,
  },
}, { dark: true });

const PHRASES = {
  next: 'Next', previous: 'Previous', all: 'All', 'match case': 'Match case', regexp: 'Regular expression',
  'by word': 'Whole words', replace: 'Replace', 'replace all': 'Replace all', close: 'Close',
};

const NoteSource = forwardRef(function NoteSource({ value, onChange, onBlur, onSelection, onLinkAutocomplete, onTagAutocomplete, onSlashAutocomplete, className = '' }, ref) {
  const hostRef = useRef(null);
  const viewRef = useRef(null);
  const onLinkAutocompleteRef = useRef(onLinkAutocomplete);
  useEffect(() => { onLinkAutocompleteRef.current = onLinkAutocomplete; }, [onLinkAutocomplete]);
  const onTagAutocompleteRef = useRef(onTagAutocomplete);
  useEffect(() => { onTagAutocompleteRef.current = onTagAutocomplete; }, [onTagAutocomplete]);
  const onSlashAutocompleteRef = useRef(onSlashAutocomplete);
  useEffect(() => { onSlashAutocompleteRef.current = onSlashAutocomplete; }, [onSlashAutocomplete]);

  useImperativeHandle(ref, () => ({
    getSelection() {
      const view = viewRef.current;
      if (!view) return { text: '', from: 0, to: 0 };
      const sel = view.state.selection.main;
      return {
        text: view.state.doc.sliceString(sel.from, sel.to),
        from: sel.from,
        to: sel.to,
      };
    },
    replaceSelection(text) {
      const view = viewRef.current;
      if (!view) return;
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: text },
        selection: { anchor: sel.from + text.length },
      });
      view.focus();
    },
    replaceRange(from, to, text, cursor = text.length) {
      const view = viewRef.current;
      if (!view) return;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + cursor },
      });
      view.focus();
    },
  }), []);
  const onChangeRef = useRef(onChange);
  const onBlurRef = useRef(onBlur);

  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { onBlurRef.current = onBlur; }, [onBlur]);
  const onSelectionRef = useRef(onSelection);
  useEffect(() => { onSelectionRef.current = onSelection; }, [onSelection]);

  useEffect(() => {
    if (!hostRef.current) return;

    const updateListener = EditorView.updateListener.of((upd) => {
      if (upd.docChanged && onChangeRef.current) {
        onChangeRef.current(upd.state.doc.toString());
      }
      if (upd.docChanged || upd.selectionSet) {
        const { from, to } = upd.state.selection.main;
        onSelectionRef.current?.(!!upd.state.sliceDoc(from, to).trim());
      }
      // Without focus this is someone else's change, not typing: no suggestions.
      if ((upd.docChanged || upd.selectionSet) && upd.view.hasFocus) {
        const view = upd.view;
        const pos = view.state.selection.main.head;
        const lineStart = view.state.doc.lineAt(pos).from;
        const before = view.state.doc.sliceString(lineStart, pos);
        let handled = false;
        // Wikilink trigger: open [[ unclosed
        if (onLinkAutocompleteRef.current) {
          const open = before.lastIndexOf('[[');
          if (open !== -1) {
            const between = before.slice(open + 2);
            if (!/[\]\n]/.test(between)) {
              const coords = view.coordsAtPos(pos);
              if (coords) {
                onLinkAutocompleteRef.current({
                  query: between,
                  x: coords.left,
                  y: coords.bottom + 4,
                  from: lineStart + open,
                  to: view.state.sliceDoc(pos, pos + 2) === ']]' ? pos + 2 : pos,
                });
                handled = true;
              }
            }
          }
          if (!handled) onLinkAutocompleteRef.current(null);
        }
        // Tag trigger: #word at start or after whitespace, not inside [[…
        if (!handled && onTagAutocompleteRef.current) {
          const hashMatch = /(^|\s)#([\p{L}\p{N}][\p{L}\p{N}_/-]*)$/u.exec(before);
          if (hashMatch) {
            const offsetInBefore = hashMatch.index + (hashMatch[1] ? 1 : 0);
            const from = lineStart + offsetInBefore;
            const coords = view.coordsAtPos(pos);
            if (coords) {
              onTagAutocompleteRef.current({
                query: hashMatch[2],
                x: coords.left,
                y: coords.bottom + 4,
                from,
                to: pos,
              });
              handled = true;
            }
          }
          if (!handled) onTagAutocompleteRef.current(null);
        }
        // Slash trigger: '/word' at the start of a line (column 0)
        if (!handled && onSlashAutocompleteRef.current) {
          const slashMatch = /^\/([A-Za-z]*)$/.exec(before);
          if (slashMatch) {
            const from = lineStart;
            const coords = view.coordsAtPos(pos);
            if (coords) {
              onSlashAutocompleteRef.current({
                query: slashMatch[1],
                x: coords.left,
                y: coords.bottom + 4,
                from,
                to: pos,
              });
              return;
            }
          }
          onSlashAutocompleteRef.current(null);
        }
      }
    });

    const blurHandler = EditorView.domEventHandlers({
      blur: () => {
        if (onBlurRef.current && viewRef.current) {
          onBlurRef.current(viewRef.current.state.doc.toString());
        }
        return false;
      },
    });

    const state = EditorState.create({
      doc: value || '',
      extensions: [
        history(),
        search({ top: true }),
        EditorState.phrases.of(PHRASES),
        highlightSelectionMatches(),
        foldGutter({ markerDOM: foldMarker }),
        keymap.of([...searchKeymap, ...foldKeymap, ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter'), ...historyKeymap]), // Ctrl+Enter switches the mode, see App.jsx
        markdown(),
        theme,
        syntaxHighlighting(highlight),
        EditorView.lineWrapping,
        updateListener,
        blurHandler,
      ],
    });

    const view = new EditorView({ state, parent: hostRef.current });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
      onSelectionRef.current?.(false);
    };
    // Only mount once; value syncing handled by effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync external value changes (e.g. someone else typing) into the editor.
  // Only the changed part, so the cursor stays; and Ctrl+Z must not undo it.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if ((value || '') === current) return;
    const { start, end, text } = hunk(current, value || '');
    view.dispatch({
      changes: { from: start, to: end, insert: text },
      annotations: Transaction.addToHistory.of(false),
    });
  }, [value]);

  return <div ref={hostRef} className={`note-source h-full w-full ${className}`} />;
});

export default NoteSource;
