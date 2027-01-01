// Building a formula by pointing at cells: pure functions on the text being typed.
import { colName, refsIn } from './formula.js';

const QUOTED = /"[^"]*"|'[^']*'/g;
// The text with quoted parts blanked out, so their brackets and commas do not count.
const bare = (text) => text.replace(QUOTED, (q) => '_'.repeat(q.length));
const unclosed = (text) => Math.max(0, [...bare(text)].reduce((n, ch) => (ch === '(' ? n + 1 : ch === ')' ? n - 1 : n), 0));

/** Can a reference go between these two positions of the text? */
export function canPoint(value, start, end = start) {
  const before = bare(value.slice(0, start));
  const after = value.slice(end);
  if (/[<>]$/.test(before) && /^[=>]/.test(after)) return false; // inside >=, <= or <>
  return value.startsWith('=') && !/["']/.test(before)
    && /[=(,;:+\-*/^&<>]\s*$/.test(before) && !/^\s*[\p{L}\p{N}$_'"(]/u.test(after);
}

/** Two opposite corners as text: J2, or J2:J38. */
export function rangeName(a, b) {
  const name = (r, c) => `${colName(c)}${r + 1}`;
  const from = name(Math.min(a.r, b.r), Math.min(a.c, b.c));
  const to = name(Math.max(a.r, b.r), Math.max(a.c, b.c));
  return from === to ? from : `${from}:${to}`;
}

/** Put the range a–b in the text from start to end. `pick` is what the next point replaces. */
export function point(value, start, end, a, b) {
  // After "A1:" only the other corner is missing.
  const name = /:\s*$/.test(value.slice(0, start)) ? rangeName(b, b) : rangeName(a, b);
  const caret = start + name.length;
  return { value: value.slice(0, start) + name + value.slice(end), caret, pick: { start, end: caret, a, b } };
}

/** What separates one more argument at this position; '' outside a function. */
export function separator(value, at) {
  if (!unclosed(value.slice(0, at))) return '';
  return bare(value).includes(';') ? ';' : ',';
}

/** F4: J2 → $J$2 → J$2 → $J2 → J2, for the reference at the caret; null when there is none. */
export function cycleAbsolute(value, caret) {
  const ref = refsIn(value).find((x) => x.start <= caret && caret <= x.end);
  if (!ref) return null;
  const text = value.slice(ref.start, ref.end);
  const cells = text.lastIndexOf('!') + 1;
  const [, c, r] = /^(\$?)[A-Za-z]+(\$?)/.exec(text.slice(cells));
  const [nextC, nextR] = c ? (r ? ['', '$'] : ['', '']) : (r ? ['$', ''] : ['$', '$']);
  const next = text.slice(0, cells)
    + text.slice(cells).replace(/\$?([A-Za-z]+)\$?(\d+)/g, (_, col, row) => `${nextC}${col}${nextR}${row}`);
  const end = ref.start + next.length;
  return { value: value.slice(0, ref.start) + next + value.slice(ref.end), start: ref.start, caret: end };
}

/** "=SUM(J2:J38" gets the brackets it is missing. A formula that stops mid-way stays as typed. */
export function closeBrackets(value) {
  if (!value.startsWith('=') || /["']/.test(bare(value)) || !/[\p{L}\p{N}_)%]\s*$/u.test(bare(value))) return value;
  return value + ')'.repeat(unclosed(value));
}
