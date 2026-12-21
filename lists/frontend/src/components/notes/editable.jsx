import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react';
import { getCell, setCell } from './tableCell';

// { body, editing, setEditing, onBodyChange }
export const EditContext = createContext(null);

// Marks what can be edited in the rendered note: cells of top-level tables one
// by one, every other top-level block as a whole. Offsets are into the full
// body; `shift` is the length of the stripped frontmatter. Runs before
// rehypeKatex, which replaces the elements it renders.
export function rehypeEditable({ shift = 0 } = {}) {
  return (tree) => {
    let cellId = 0;
    const markCells = (node) => {
      for (const child of node.children || []) {
        if (child.tagName !== 'tr') { markCells(child); continue; }
        if (!child.position) continue;
        child.children.filter((c) => c.type === 'element').forEach((cell, col) => {
          Object.assign(cell.properties, {
            dataCell: cellId++,
            dataCol: col,
            dataFrom: child.position.start.offset + shift,
            dataTo: child.position.end.offset + shift,
          });
        });
      }
    };
    tree.children = tree.children.map((node, i) => {
      if (node.type !== 'element' || !node.position) return node;
      if (node.tagName === 'table') { markCells(node); return node; }
      return {
        type: 'element',
        tagName: 'div',
        properties: {
          dataBlock: `b${i}`,
          dataFrom: node.position.start.offset + shift,
          dataTo: node.position.end.offset + shift,
        },
        children: [node],
      };
    });
  };
}

function EditField({ initial, label, singleLine, onDone }) {
  const [value, setValue] = useState(initial);
  const ref = useRef(null);
  const doneRef = useRef(false); // blur also fires when a key closes the field

  useLayoutEffect(() => {
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  const done = (next, key) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(next, key);
  };

  return (
    <textarea
      ref={ref}
      autoFocus
      rows={1}
      cols={singleLine ? Math.min(40, Math.max(4, value.length + 1)) : undefined}
      aria-label={label}
      className="note-edit-field"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.setSelectionRange(value.length, value.length)}
      onBlur={() => done(value)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const save = e.key === 'Enter' && (singleLine || e.ctrlKey || e.metaKey);
        const tab = e.key === 'Tab' && singleLine;
        if (!save && !tab && e.key !== 'Escape') return;
        // Ctrl+Enter would otherwise also switch the editor mode (App.jsx)
        e.preventDefault();
        e.stopPropagation();
        done(e.key === 'Escape' ? initial : value, tab && e.shiftKey ? 'ShiftTab' : e.key);
      }}
    />
  );
}

// Click or Enter opens the field; links, checkboxes and text selection keep working.
function openProps(open) {
  return {
    tabIndex: 0,
    onClick: (e) => {
      if (e.target.closest('a, button, input, textarea, .wikilink, .note-embed')) return;
      if (!window.getSelection().isCollapsed) return;
      open();
    },
    onKeyDown: (e) => {
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.target !== e.currentTarget) return;
      e.preventDefault();
      open();
    },
  };
}

function useEditable(id) {
  const ctx = useContext(EditContext);
  const ref = useRef(null);
  const close = (from, to, before, after, key) => {
    ctx.setEditing((cur) => (cur === id ? null : cur));
    if (after !== before) ctx.onBodyChange(ctx.body.slice(0, from) + after + ctx.body.slice(to));
    // Closed from the keyboard: keep the reader's place
    if (key) requestAnimationFrame(() => ref.current?.focus());
  };
  return { ctx, ref, editing: ctx.editing === id, open: () => ctx.setEditing(id), close };
}

export function EditableCell({ tag: Tag, node, children, ...props }) {
  const { dataCell: id, dataCol: col, dataFrom: from, dataTo: to } = node.properties;
  const { ctx, ref, editing, open, close } = useEditable(id);
  if (!editing) {
    return (
      <Tag {...props} {...openProps(open)} ref={ref} className="note-editable">{children}</Tag>
    );
  }
  const row = ctx.body.slice(from, to);
  const initial = getCell(row, col);
  return (
    <Tag {...props} ref={ref}>
      <EditField
        singleLine
        label="Edit cell"
        initial={initial}
        onDone={(value, key) => {
          const next = id + (key === 'Tab' ? 1 : -1);
          const move = (key === 'Tab' || key === 'ShiftTab')
            && ref.current.closest('table').querySelector(`[data-cell="${next}"]`);
          close(from, to, row, value === initial ? row : setCell(row, col, value), move ? null : key);
          if (move) ctx.setEditing(next);
        }}
      />
    </Tag>
  );
}

export function EditableBlock({ id, from, to, children }) {
  const { ctx, ref, editing, open, close } = useEditable(id);
  if (!editing) {
    return <div {...openProps(open)} ref={ref} data-block={id} className="note-editable">{children}</div>;
  }
  const source = ctx.body.slice(from, to);
  return (
    <div ref={ref} data-block={id}>
      <EditField
        label="Edit text"
        initial={source}
        onDone={(value, key) => close(from, to, source, value, key)}
      />
    </div>
  );
}

// Empty area after the last block, so text can be added (also to an empty note).
export function AppendBlock() {
  const { ctx, ref, editing, open, close } = useEditable('end');
  const { body } = ctx;
  if (!editing) {
    return (
      <div {...openProps(open)} ref={ref} data-block="end" className="note-editable note-append">
        Click to add text
      </div>
    );
  }
  return (
    <div ref={ref} data-block="end">
      <EditField
        label="Add text"
        initial=""
        onDone={(value, key) => {
          const gap = body.trim() ? '\n\n' : '';
          const after = value.trim() ? body.trimEnd() + gap + value : body;
          close(0, body.length, body, after, key);
        }}
      />
    </div>
  );
}
