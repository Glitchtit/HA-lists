import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import ContextMenu from '../ContextMenu';
import Icon from '../ui/Icon';
import ViewHeader, { StatusItems } from '../ui/ViewHeader';
import { isTouch } from '../../touch';
import useTable, { useValues, workbook } from './useTable';
import { colName, format, formatNumber, FormulaError, LOADING } from './formula';
import {
  MAX_CELL, MAX_COLS, MAX_ROWS, deleteCols, deleteRows, formatAt, insertCols, insertRows,
  parseTsv, pasteBlock, setBlock, setColWidth, setFormats, toTsv,
} from './grid';
import { cellStyle, formatMenu } from './cellFormat';
import './tables.css';

const ROW_H = isTouch() ? 36 : 28; // keep in step with tables.css
const HEAD_W = 44;
const MIN_COL_W = 40;
const MAX_COL_W = 1000;

// The last cells copied in this browser tab, so formulas survive copy and paste.
let clip = null;

const clamp = (n, max) => Math.max(0, Math.min(max, n));
const isInput = (e) => e.target.tagName === 'INPUT';

/** A table as a view of its own, or `embedded` in a board card. */
export default function TableGrid({ tableId, embedded = false }) {
  const [store, { data, error, missing, unsaved, notice }] = useTable(tableId);
  // r/c is the active cell, r2/c2 the opposite corner of the selection.
  const [selection, setSelection] = useState({ r: 0, c: 0, r2: 0, c2: 0 });
  const [edit, setEdit] = useState(null); // { r, c, value, bar }
  const [menu, setMenu] = useState(null);
  const [limit, setLimit] = useState(null);
  const [resize, setResize] = useState(null); // { c, width }
  const [view, setView] = useState({ top: 0, height: 600 });
  const editRef = useRef(null); // the same as `edit`, readable from late blur events
  const scrollRef = useRef(null);
  const barRef = useRef(null);
  const dragging = useRef(false);
  const tapToEdit = useRef(false); // the finger is on the cell that was already selected
  const uid = useId();

  const values = useValues(data?.cells, tableId);

  const changeEdit = (next) => { editRef.current = next; store.typing = !!next; setEdit(next); };

  const finish = (save) => {
    const e = editRef.current;
    if (!e) return;
    changeEdit(null);
    if (save) store.apply((d) => (d.cells[e.r]?.[e.c] === undefined ? d : setBlock(d, e.r, e.c, [[e.value]])));
    store.refresh();
  };

  // Leaving the page keeps what was being typed.
  useEffect(() => () => finish(true), [store]);

  const loaded = !!data;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setView((v) => ({ ...v, height: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, [loaded]);

  // Keep the caret where it belongs after a click added a cell reference.
  useLayoutEffect(() => {
    if (edit?.caret === undefined) return;
    const input = edit.bar ? barRef.current : scrollRef.current?.querySelector('.tg-editor');
    input?.setSelectionRange(edit.caret, edit.caret);
  }, [edit]);

  if (missing || !data) {
    return (
      <div className="tg">
        {!embedded && <ViewHeader />}
        <div className="tg-message">
          {missing ? 'This table was deleted.' : error ? `Could not load the table: ${error}` : 'Loading table…'}
        </div>
      </div>
    );
  }

  const rows = data.cells.length;
  const cols = data.col_widths.length;
  const widths = resize
    ? data.col_widths.map((w, c) => (c === resize.c ? resize.width : w))
    : data.col_widths;
  // Undo and other people's edits can shrink the table under the selection.
  const sel = {
    r: clamp(selection.r, rows - 1), c: clamp(selection.c, cols - 1),
    r2: clamp(selection.r2, rows - 1), c2: clamp(selection.c2, cols - 1),
  };
  const box = {
    r1: Math.min(sel.r, sel.r2), r2: Math.max(sel.r, sel.r2),
    c1: Math.min(sel.c, sel.c2), c2: Math.max(sel.c, sel.c2),
  };
  const nRows = box.r2 - box.r1 + 1;
  const nCols = box.c2 - box.c1 + 1;
  const cellId = (r, c) => `${uid}-${r}-${c}`;
  const show = (r, c) => {
    const raw = data.cells[r][c];
    const f = formatAt(data, r, c);
    if (f && typeof values[r][c] === 'number' && (f.num || f.decimals !== undefined)) return formatNumber(values[r][c], f);
    return raw.startsWith('=') ? format(values[r][c]) : raw;
  };

  const reveal = (r, c) => {
    const el = scrollRef.current;
    const top = r * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + 2 * ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW_H - el.clientHeight;
    const left = widths.slice(0, c).reduce((a, b) => a + b, 0);
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + widths[c] + HEAD_W > el.scrollLeft + el.clientWidth) el.scrollLeft = left + widths[c] + HEAD_W - el.clientWidth;
  };

  const select = (r, c, extend = false) => {
    const to = { r: clamp(r, rows - 1), c: clamp(c, cols - 1) };
    setSelection(extend ? { ...sel, r2: to.r, c2: to.c } : { ...to, r2: to.r, c2: to.c });
    reveal(to.r, to.c);
  };

  const startEdit = (value, bar = false) => changeEdit({ r: sel.r, c: sel.c, value, bar });

  const apply = (op, after) => {
    setLimit(null);
    store.apply(op, after);
    scrollRef.current.focus({ preventScroll: true }); // so Ctrl+Z works after a menu or button
  };

  // Refuse instead of silently cutting off what does not fit.
  const write = (block, formats) => {
    if (box.r1 + block.length > MAX_ROWS || box.c1 + block[0].length > MAX_COLS) {
      setLimit(`That does not fit: a table can have ${MAX_ROWS} rows and ${MAX_COLS} columns.`);
      return;
    }
    if (block.some((row) => row.some((v) => v.length > MAX_CELL))) {
      setLimit(`That does not fit: a cell can hold ${MAX_CELL} characters.`);
      return;
    }
    apply((d) => {
      const next = setBlock(d, box.r1, box.c1, block);
      return formats ? setFormats(next, box.r1, box.c1, formats) : next;
    });
    setSelection({ r: box.r1, c: box.c1, r2: box.r1 + block.length - 1, c2: box.c1 + block[0].length - 1 });
  };

  const filled = (v) => Array.from({ length: nRows }, () => Array(nCols).fill(v));
  const clear = () => apply((d) => setBlock(d, box.r1, box.c1, filled('')));

  const active = formatAt(data, sel.r, sel.c) ?? {};
  // Change some properties of every selected cell; null takes one away.
  const restyle = (patch) => apply((d) => setFormats(d, box.r1, box.c1, filled(0).map((row, i) =>
    row.map((_, j) => ({ ...formatAt(d, box.r1 + i, box.c1 + j), ...patch })))));
  const toggle = (name) => restyle({ [name]: active[name] ? null : true });

  // Insert (n > 0) or delete (n < 0) rows or columns; references to them, in this table and
  // in the others, move along, also on undo and redo.
  const splice = (axis, at, n) => {
    const moves = workbook.pointsTo(tableId, tableId);
    const op = { r: [insertRows, deleteRows], c: [insertCols, deleteCols] }[axis][n > 0 ? 0 : 1];
    apply((d) => op(d, at, Math.abs(n), moves), (sign) => workbook.followSplice(tableId, axis, at, sign * n));
  };
  const addRows = (at, n) => {
    if (rows + n > MAX_ROWS) setLimit(`A table can have ${MAX_ROWS} rows.`);
    else splice('r', at, n);
  };
  const addCols = (at, n) => {
    if (cols + n > MAX_COLS) setLimit(`A table can have ${MAX_COLS} columns.`);
    else splice('c', at, n);
  };

  // ── Keyboard ────────────────────────────────────────────
  const onEditKey = (e) => {
    e.stopPropagation();
    const move = { Enter: [e.shiftKey ? -1 : 1, 0], Tab: [0, e.shiftKey ? -1 : 1] }[e.key];
    if (!move && e.key !== 'Escape') return;
    e.preventDefault();
    const { r, c } = editRef.current || sel;
    finish(e.key !== 'Escape');
    scrollRef.current.focus();
    if (move) select(r + move[0], c + move[1]);
  };

  const onGridKey = (e) => {
    if (isInput(e)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const from = e.shiftKey ? { r: sel.r2, c: sel.c2 } : sel;
    const arrow = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[key];
    if (arrow) {
      const by = ctrl ? MAX_ROWS : 1; // Ctrl+arrow goes to the edge
      select(from.r + arrow[0] * by, from.c + arrow[1] * by, e.shiftKey);
    } else if (key === 'PageUp' || key === 'PageDown') {
      const page = Math.max(1, Math.floor(view.height / ROW_H) - 2);
      select(from.r + (key === 'PageUp' ? -page : page), from.c, e.shiftKey);
    } else if (key === 'Home') select(ctrl ? 0 : from.r, 0, e.shiftKey);
    else if (key === 'End') select(ctrl ? rows - 1 : from.r, cols - 1, e.shiftKey);
    else if (key === 'Enter') select(sel.r + (e.shiftKey ? -1 : 1), sel.c);
    else if (key === 'Tab') {
      const next = sel.r * cols + sel.c + (e.shiftKey ? -1 : 1);
      if (next < 0 || next >= rows * cols) return; // let Tab leave the table
      select(Math.floor(next / cols), next % cols);
    } else if (key === 'F2') startEdit(data.cells[sel.r][sel.c]);
    else if (key === 'Delete' || key === 'Backspace') clear();
    else if (ctrl && key === 'z') { if (e.shiftKey) store.redo(); else store.undo(); }
    else if (ctrl && key === 'y') store.redo();
    else if (ctrl && key === 'b') toggle('bold');
    else if (ctrl && key === 'i') toggle('italic');
    else if (ctrl && key === 'a') setSelection({ r: 0, c: 0, r2: rows - 1, c2: cols - 1 });
    // AltGr counts as Ctrl+Alt on Windows and types characters such as @ and €.
    else if (e.key.length === 1 && (!(ctrl || e.altKey) || e.getModifierState('AltGraph'))) startEdit(e.key);
    else return;
    e.preventDefault();
    e.stopPropagation(); // "?" and "c" are shortcuts elsewhere in the app
  };

  // ── Clipboard ───────────────────────────────────────────
  const onCopy = (e) => {
    if (isInput(e)) return;
    e.preventDefault();
    const pick = (fn) => Array.from({ length: nRows }, (_, i) =>
      Array.from({ length: nCols }, (_x, j) => fn(box.r1 + i, box.c1 + j)));
    const text = toTsv(pick(show));
    const cut = e.type === 'cut';
    clip = {
      text, rows: pick((r, c) => data.cells[r][c]), formats: pick((r, c) => formatAt(data, r, c)), r: box.r1, c: box.c1, cut,
    };
    e.clipboardData.setData('text/plain', text);
    if (cut) apply((d) => setFormats(setBlock(d, box.r1, box.c1, filled('')), box.r1, box.c1, filled(null)));
  };

  const onPaste = (e) => {
    if (isInput(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const text = e.clipboardData.getData('text/plain').replace(/\r\n/g, '\n');
    if (!text) return;
    if (clip?.text === text) write(pasteBlock(clip, box), pasteBlock({ rows: clip.formats }, box));
    else write(pasteBlock({ rows: parseTsv(text) }, box));
  };

  // ── Mouse ───────────────────────────────────────────────
  const cellAt = (e) => {
    const el = e.target.closest('[data-r],[data-c]');
    if (!el || !scrollRef.current.contains(el)) return null;
    const { r, c } = el.dataset;
    return { r: r === undefined ? null : Number(r), c: c === undefined ? null : Number(c) };
  };

  // While a formula is being typed, clicking a cell adds its name.
  const pickReference = (e, at) => {
    const cur = editRef.current;
    const input = document.activeElement;
    if (!cur?.value.startsWith('=') || input?.tagName !== 'INPUT') return false;
    const caret = input.selectionStart;
    if (!/[=(,;:+\-*/^&<>]\s*$/.test(cur.value.slice(0, caret))) return false;
    const name = `${colName(at.c)}${at.r + 1}`;
    e.preventDefault(); // keep the focus in the input
    changeEdit({
      ...cur,
      value: cur.value.slice(0, caret) + name + cur.value.slice(input.selectionEnd),
      caret: caret + name.length,
    });
    return true;
  };

  const onMouseDown = (e, button = e.button) => {
    if (isInput(e)) return;
    const at = cellAt(e);
    if (!at) return;
    if (at.r !== null && at.c !== null && button === 0 && pickReference(e, at)) return;
    finish(true);
    const inside = (at.r === null || (at.r >= box.r1 && at.r <= box.r2))
      && (at.c === null || (at.c >= box.c1 && at.c <= box.c2));
    // Right-click keeps the selection. A finger on a header has not selected it yet.
    const header = at.r === null || at.c === null;
    if (button !== 0 && inside && !(header && isTouch())) return;
    const start = e.shiftKey ? sel : { r: at.r ?? 0, c: at.c ?? 0 };
    if (at.r === null) setSelection({ r: 0, c: start.c, r2: rows - 1, c2: at.c });
    else if (at.c === null) setSelection({ r: start.r, c: 0, r2: at.r, c2: cols - 1 });
    else {
      setSelection({ ...start, r2: at.r, c2: at.c });
      dragging.current = button === 0;
    }
  };

  const onMouseOver = (e) => {
    if (!(e.buttons & 1)) dragging.current = false;
    if (!dragging.current) return;
    const at = cellAt(e);
    if (at && at.r !== null && at.c !== null) setSelection({ ...sel, r2: at.r, c2: at.c });
  };

  // There is no F2 or typing over a cell without a keyboard: a second tap opens the editor.
  const onPointerDown = (e) => {
    const at = e.pointerType !== 'mouse' && !isInput(e) && cellAt(e);
    tapToEdit.current = !!at && nRows === 1 && nCols === 1 && at.r === sel.r && at.c === sel.c;
  };

  const startResize = (e, c) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const th = handle.parentElement;
    const zoom = th.getBoundingClientRect().width / th.offsetWidth; // boards can be zoomed
    const x0 = e.clientX;
    let width = widths[c];
    handle.setPointerCapture(e.pointerId);
    handle.onpointermove = (ev) => {
      width = Math.round(Math.max(MIN_COL_W, Math.min(MAX_COL_W, data.col_widths[c] + (ev.clientX - x0) / zoom)));
      setResize({ c, width });
    };
    const end = () => {
      handle.onpointermove = null;
      handle.onpointerup = null;
      handle.onpointercancel = null;
      setResize(null);
      if (width !== data.col_widths[c]) apply((d) => (c < d.col_widths.length ? setColWidth(d, c, width) : d));
    };
    handle.onpointerup = end;
    handle.onpointercancel = end;
  };

  const plural = (n, word) => (n === 1 ? word : `${n} ${word}s`);
  const menuItems = [
    { label: `Insert ${plural(nRows, 'row')} above`, icon: 'plus', onClick: () => addRows(box.r1, nRows) },
    { label: `Insert ${plural(nRows, 'row')} below`, icon: 'plus', onClick: () => addRows(box.r2 + 1, nRows) },
    { label: `Insert ${plural(nCols, 'column')} left`, icon: 'plus', onClick: () => addCols(box.c1, nCols) },
    { label: `Insert ${plural(nCols, 'column')} right`, icon: 'plus', onClick: () => addCols(box.c2 + 1, nCols) },
    { separator: true },
    { label: 'Format cells…', icon: 'edit', onClick: () => setMenu({ ...menu, format: true }) },
    { label: 'Clear cells', icon: 'close', hint: 'Del', onClick: clear },
    { label: `Delete ${plural(nRows, 'row')}`, icon: 'trash', danger: true, onClick: () => splice('r', box.r1, -nRows) },
    { label: `Delete ${plural(nCols, 'column')}`, icon: 'trash', danger: true, onClick: () => splice('c', box.c1, -nCols) },
  ];

  const formatItems = formatMenu(active, show(sel.r, sel.c), {
    toggle, restyle, clear: () => apply((d) => setFormats(d, box.r1, box.c1, filled(null))),
  });
  const openMenu = (e, format) => {
    const { left, bottom } = e.currentTarget.getBoundingClientRect();
    setMenu({ x: left, y: bottom + 4, format });
  };

  const first = Math.max(0, Math.floor(view.top / ROW_H) - 5);
  const last = Math.min(rows, Math.ceil((view.top + view.height) / ROW_H) + 5);
  const message = limit || notice;

  const editorProps = {
    value: edit?.value ?? '',
    maxLength: MAX_CELL,
    spellCheck: false,
    onChange: (e) => changeEdit({ r: sel.r, c: sel.c, bar: true, ...editRef.current, value: e.target.value, caret: undefined }),
    onKeyDown: onEditKey,
    onBlur: () => finish(true),
  };

  const actions = (
    <>
      <button type="button" className="btn" title="Format the selected cells" aria-haspopup="menu" onClick={(e) => openMenu(e, true)}>
        Format<Icon name="chevron-down" size={12} className="text-ink-4" />
      </button>
      <button type="button" className="btn" title="Add a row at the bottom" onClick={() => addRows(rows, 1)}><Icon name="plus" />Row</button>
      <button type="button" className="btn" title="Add a column on the right" onClick={() => addCols(cols, 1)}><Icon name="plus" />Column</button>
      <button type="button" className="ib tg-more" aria-label="Rows, columns and cells" onClick={(e) => openMenu(e, false)}><Icon name="more" /></button>
    </>
  );

  return (
    <div className="tg">
      {!embedded && <ViewHeader phone>{actions}</ViewHeader>}
      {!embedded && <StatusItems><span>{rows} {rows === 1 ? 'row' : 'rows'}, {cols} {cols === 1 ? 'column' : 'columns'}</span></StatusItems>}
      <div className="tg-bar">
        <span className="tg-name">{colName(sel.c)}{sel.r + 1}</span>
        <input
          {...editorProps}
          ref={barRef}
          className="field tg-formula"
          aria-label="Cell contents"
          placeholder="Text, number or formula, such as =SUM(A1:A5)"
          value={edit ? edit.value : data.cells[sel.r][sel.c]}
          onFocus={() => { if (!editRef.current) startEdit(store.getState().data.cells[sel.r][sel.c], true); }}
        />
        {embedded && actions}
      </div>
      {unsaved && error && (
        <div className="tg-alert" role="alert">
          Not saved: {error}
          <button type="button" className="btn btn-soft" onClick={() => store.retry()}>Try again</button>
        </div>
      )}
      {message && <div className="tg-alert" role="alert">{message}</div>}
      <div
        ref={scrollRef}
        className="tg-scroll nokey"
        data-table-grid
        tabIndex={0}
        role="grid"
        aria-label="Table"
        aria-rowcount={rows}
        aria-colcount={cols}
        aria-multiselectable="true"
        aria-activedescendant={cellId(sel.r, sel.c)}
        onScroll={(e) => { const top = e.currentTarget.scrollTop; setView((v) => (v.top === top ? v : { ...v, top })); }}
        onKeyDown={onGridKey}
        onCopy={onCopy}
        onCut={onCopy}
        onPaste={onPaste}
        onPointerDown={onPointerDown}
        onMouseDown={(e) => onMouseDown(e)}
        onClick={(e) => { if (tapToEdit.current && !isInput(e)) startEdit(data.cells[sel.r][sel.c]); }}
        onMouseOver={onMouseOver}
        onDoubleClick={(e) => { const at = cellAt(e); if (!isInput(e) && at && at.r !== null && at.c !== null) startEdit(data.cells[sel.r][sel.c]); }}
        onContextMenu={(e) => {
          if (isInput(e) || !cellAt(e)) return;
          e.preventDefault();
          e.stopPropagation();
          onMouseDown(e, 2); // a long press comes without a mousedown
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <table role="presentation" style={{ width: HEAD_W + widths.reduce((a, b) => a + b, 0) }}>
          <colgroup>
            <col style={{ width: HEAD_W }} />
            {widths.map((w, c) => <col key={c} style={{ width: w }} />)}
          </colgroup>
          <thead>
            <tr role="row">
              <th className="tg-corner" />
              {widths.map((_, c) => (
                <th key={c} role="columnheader" data-c={c} className={c >= box.c1 && c <= box.c2 ? 'in' : ''}>
                  {colName(c)}
                  <span className="tg-resize" onPointerDown={(e) => startResize(e, c)} onMouseDown={(e) => e.stopPropagation()} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr aria-hidden="true" style={{ height: first * ROW_H }} />}
            {data.cells.slice(first, last).map((row, i) => {
              const r = first + i;
              const inRow = r >= box.r1 && r <= box.r2;
              return (
                <tr key={r} role="row" aria-rowindex={r + 1}>
                  <th role="rowheader" data-r={r} className={inRow ? 'in' : ''}>{r + 1}</th>
                  {row.map((_, c) => {
                    const v = values[r][c];
                    const selected = inRow && c >= box.c1 && c <= box.c2;
                    const text = show(r, c);
                    return (
                      <td
                        key={c}
                        id={cellId(r, c)}
                        role="gridcell"
                        data-r={r}
                        data-c={c}
                        aria-selected={selected}
                        title={text}
                        style={cellStyle(formatAt(data, r, c))}
                        className={[
                          selected && 'in',
                          r === sel.r && c === sel.c && 'active',
                          typeof v === 'number' && 'num',
                          v instanceof FormulaError && v !== LOADING && 'err',
                        ].filter(Boolean).join(' ')}
                      >
                        {edit && edit.r === r && edit.c === c && !edit.bar
                          ? <input {...editorProps} autoFocus className="tg-editor" aria-label={`${colName(c)}${r + 1}`} />
                          : edit && edit.r === r && edit.c === c ? edit.value : text}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {last < rows && <tr aria-hidden="true" style={{ height: (rows - last) * ROW_H }} />}
          </tbody>
        </table>
      </div>
      <ContextMenu open={!!menu} x={menu?.x || 0} y={menu?.y || 0} items={menu?.format ? formatItems : menuItems} onClose={() => setMenu(null)} />
    </div>
  );
}
