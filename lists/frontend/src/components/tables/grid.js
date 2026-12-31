// Pure operations on a table's data: { cells: string[][], col_widths: number[] }.
import { shiftRefs, spliceRefs } from './formula.js';

// Keep in step with TABLE_MAX_ROWS / TABLE_MAX_COLS in app/models.py.
export const MAX_ROWS = 1000;
export const MAX_COLS = 50;
export const MAX_CELL = 5000;
const NEW_COL_WIDTH = 110;

const blankRow = (cols) => Array(cols).fill('');

// Write a block of cells, growing the grid when it sticks out. Returns the
// same object when nothing changed, so it costs no save and no undo step.
export function setBlock(data, r0, c0, block) {
  const rows = Math.max(data.cells.length, r0 + block.length);
  const cols = Math.max(data.col_widths.length, c0 + block[0].length);
  let changed = rows > data.cells.length || cols > data.col_widths.length;
  const cells = Array.from({ length: rows }, (_, r) => {
    const old = data.cells[r] || [];
    const src = block[r - r0];
    if (!src && old.length === cols) return old;
    return Array.from({ length: cols }, (_x, c) => {
      const next = src?.[c - c0] ?? old[c] ?? '';
      if (next !== (old[c] ?? '')) changed = true;
      return next;
    });
  });
  if (!changed) return data;
  const col_widths = Array.from({ length: cols }, (_, c) => data.col_widths[c] ?? NEW_COL_WIDTH);
  return { ...data, cells, col_widths };
}

// ── Formats: { "row,column": { bold, italic, align, num, decimals, color, fill } } ──

export const formatAt = (data, r, c) => data.formats?.[`${r},${c}`] ?? null;

// Give a block of cells these formats; null or an empty one clears the cell's format.
export function setFormats(data, r0, c0, block) {
  const formats = { ...data.formats };
  let changed = false;
  block.forEach((row, i) => row.forEach((next, j) => {
    const at = `${r0 + i},${c0 + j}`;
    const clean = Object.fromEntries(Object.entries(next ?? {}).filter(([, v]) => v !== null));
    if (JSON.stringify(clean) === JSON.stringify(formats[at] ?? {})) return;
    changed = true;
    if (Object.keys(clean).length) formats[at] = clean;
    else delete formats[at];
  }));
  return changed ? { ...data, formats } : data;
}

// Formats follow their cells. New rows and columns look like the one before them, as in Excel.
function moveFormats(formats, axis, at, count) {
  const out = {};
  for (const [pos, f] of Object.entries(formats ?? {})) {
    const p = pos.split(',').map(Number);
    const put = (n) => { out[(axis === 'r' ? [n, p[1]] : [p[0], n]).join()] = f; };
    const n = p[axis === 'r' ? 0 : 1];
    if (n < at) put(n);
    else if (count > 0 || n >= at - count) put(n + count);
    if (n === at - 1) for (let i = 0; i < count; i += 1) put(at + i);
  }
  return out;
}

// moves: see spliceRefs.
export const rewrite = (cells, axis, at, count, moves) =>
  cells.map((row) => row.map((raw) => spliceRefs(raw, axis, at, count, moves)));

export function insertRows(data, at, count, moves) {
  const cells = rewrite(data.cells, 'r', at, count, moves);
  cells.splice(at, 0, ...Array.from({ length: count }, () => blankRow(data.col_widths.length)));
  return { ...data, cells, formats: moveFormats(data.formats, 'r', at, count) };
}

export function deleteRows(data, at, count, moves) {
  const cells = data.cells.filter((_, r) => r < at || r >= at + count);
  if (!cells.length) cells.push(blankRow(data.col_widths.length));
  return { ...data, cells: rewrite(cells, 'r', at, -count, moves), formats: moveFormats(data.formats, 'r', at, -count) };
}

export function insertCols(data, at, count, moves) {
  const add = (row, x) => [...row.slice(0, at), ...Array(count).fill(x), ...row.slice(at)];
  return {
    cells: rewrite(data.cells, 'c', at, count, moves).map((row) => add(row, '')),
    col_widths: add(data.col_widths, NEW_COL_WIDTH),
    formats: moveFormats(data.formats, 'c', at, count),
  };
}

export function deleteCols(data, at, count, moves) {
  const keep = (row) => row.filter((_, c) => c < at || c >= at + count);
  if (count >= data.col_widths.length) {
    return { cells: data.cells.map(() => ['']), col_widths: [NEW_COL_WIDTH], formats: {} };
  }
  return {
    cells: rewrite(data.cells.map(keep), 'c', at, -count, moves),
    col_widths: keep(data.col_widths),
    formats: moveFormats(data.formats, 'c', at, -count),
  };
}

export function setColWidth(data, c, width) {
  return { ...data, col_widths: data.col_widths.map((w, i) => (i === c ? width : w)) };
}

// What to write when `src` ({ rows, r, c, cut }) is pasted into a selection. It is
// repeated when the selection is a whole number of copies. r/c say where the
// cells were copied from, so formulas can follow; text from elsewhere has none.
export function pasteBlock(src, sel) {
  const h = src.rows.length;
  const w = src.rows[0].length;
  const height = sel.r2 - sel.r1 + 1;
  const width = sel.c2 - sel.c1 + 1;
  const tile = height % h === 0 && width % w === 0;
  return Array.from({ length: tile ? height : h }, (_, i) =>
    Array.from({ length: tile ? width : w }, (_x, j) => {
      const raw = src.rows[i % h][j % w];
      if (src.r === undefined || src.cut) return raw;
      return shiftRefs(raw, sel.r1 + i - (src.r + (i % h)), sel.c1 + j - (src.c + (j % w)));
    }));
}

// ── Clipboard text, as Excel and Google Sheets write it ───────────────────

export function toTsv(rows) {
  return rows
    .map((row) => row.map((v) => (/^"|[\t\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)).join('\t'))
    .join('\n');
}

export function parseTsv(text) {
  const src = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  const rows = [[]];
  const field = /(?:"((?:[^"]|"")*)"(?=\t|\n|$)|([^\t\n]*))(\t|\n|$)/gy;
  for (;;) {
    const m = field.exec(src);
    const value = m[1] === undefined ? m[2] : m[1].replaceAll('""', '"');
    rows.at(-1).push(value.replace(/\s*\n\s*/g, ' ')); // cells are single-line
    if (!m[3]) break;
    if (m[3] === '\n') rows.push([]);
  }
  const cols = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...blankRow(cols - r.length)]);
}
