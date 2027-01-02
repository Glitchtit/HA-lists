// Formula engine for tables: works out every cell and rewrites references.
// Cells hold the raw text the user typed; text starting with "=" is a formula.

// Not an Error subclass: these are cell values, and a stack trace per cell is slow.
export class FormulaError {
  constructor(code) { this.code = code; }
}
const fail = (code) => { throw new FormulaError(code); };
// The value of a formula while a table it points to is still being fetched.
export const LOADING = new FormulaError('…');

export function colName(c) {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const colIndex = (name) =>
  [...name.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

// "1 234,50", "3.5", "25%" and "12 €" are numbers; anything else is text.
export function parseNumber(text) {
  const m = /^([-−]?)\s*(?:€\s*)?(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)?(?:[.,](\d+))?\s*([%€])?$/.exec(text.trim());
  if (!m || (m[2] === undefined && m[3] === undefined)) return null;
  const n = Number(`${(m[2] || '0').replace(/\D/g, '')}.${m[3] || 0}`) * (m[1] ? -1 : 1);
  return m[4] === '%' ? n / 100 : n;
}

const NUMBER_FORMAT = new Intl.NumberFormat(undefined, { useGrouping: false, maximumFractionDigits: 10 });

export function format(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof FormulaError) return v.code;
  if (typeof v === 'number') return NUMBER_FORMAT.format(v + 0);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return v;
}

// Decimals a number is shown with when its cell does not say how many.
const DECIMALS = { number: [2, 2], euro: [2, 2], percent: [0, 2] };
const formatters = new Map(); // they are slow to create

// A number the way its cell's format wants it: 1234.5 → "1 234,50 €".
export function formatNumber(v, { num, decimals } = {}) {
  if (!num && decimals === undefined) return format(v);
  const key = `${num} ${decimals}`;
  if (!formatters.has(key)) {
    const [min, max] = decimals === undefined ? DECIMALS[num] : [decimals, decimals];
    formatters.set(key, new Intl.NumberFormat(undefined, {
      ...(num === 'euro' && { style: 'currency', currency: 'EUR' }),
      ...(num === 'percent' && { style: 'percent' }),
      useGrouping: num === 'number' || num === 'euro',
      minimumFractionDigits: min,
      maximumFractionDigits: max,
    }));
  }
  return formatters.get(key).format(v + 0);
}

// ── Values ────────────────────────────────────────────────────────────────

function literal(raw) {
  if (!raw.trim()) return null;
  return parseNumber(raw) ?? raw;
}

function num(v) {
  if (v === undefined) fail('#ERROR!'); // a missing argument
  if (v === null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return (typeof v === 'string' ? parseNumber(v) : null) ?? fail('#VALUE!');
}

// A range is an array of values and only makes sense as a function argument.
const scalar = (v) => (Array.isArray(v) ? fail('#VALUE!') : v);

const finite = (n) => (Number.isFinite(n) ? n : fail('#NUM!'));

// In ranges only real numbers count, as in Excel; single arguments must be numbers.
const numbers = (args) =>
  args.flatMap((a) => (Array.isArray(a) ? a.filter((v) => typeof v === 'number') : [num(a)]));

// Numbers sort before text, text before TRUE/FALSE; an empty cell equals 0 and "".
function compare(a, b) {
  const blank = (other) => (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0);
  const x = a === null ? blank(b) : a;
  const y = b === null ? blank(a) : b;
  const rank = { number: 0, string: 1, boolean: 2 };
  if (typeof x !== typeof y) return rank[typeof x] - rank[typeof y];
  const [p, q] = typeof x === 'string' ? [x.toLowerCase(), y.toLowerCase()] : [x, y];
  return p < q ? -1 : p > q ? 1 : 0;
}

const OPS = {
  '=': (a, b) => compare(a, b) === 0,
  '<>': (a, b) => compare(a, b) !== 0,
  '<': (a, b) => compare(a, b) < 0,
  '>': (a, b) => compare(a, b) > 0,
  '<=': (a, b) => compare(a, b) <= 0,
  '>=': (a, b) => compare(a, b) >= 0,
  '&': (a, b) => format(a) + format(b),
  '+': (a, b) => num(a) + num(b),
  '-': (a, b) => num(a) - num(b),
  '*': (a, b) => num(a) * num(b),
  '/': (a, b) => { const d = num(b); return d === 0 ? fail('#DIV/0!') : num(a) / d; },
  '^': (a, b) => finite(num(a) ** num(b)),
};

// SUMIF / COUNTIF criteria: 5, "food", ">10", "<>done".
function matcher(criterion) {
  const [, op = '=', rest] = typeof criterion === 'string'
    ? /^(<>|<=|>=|=|<|>)?(.*)$/s.exec(criterion)
    : [null, '=', null];
  const target = rest === null ? criterion : literal(rest);
  return (v) => {
    const same = typeof v === typeof target || (v === null && target === null);
    return same ? OPS[op](v, target) : op === '<>';
  };
}

const sum = (list) => list.reduce((a, b) => a + b, 0);
const asList = (v) => (Array.isArray(v) ? v : [v === undefined ? fail('#ERROR!') : v]);

const FUNCS = {
  SUM: (...a) => sum(numbers(a)),
  AVERAGE: (...a) => { const n = numbers(a); return n.length ? sum(n) / n.length : fail('#DIV/0!'); },
  MIN: (...a) => numbers(a).reduce((x, y) => Math.min(x, y), Infinity),
  MAX: (...a) => numbers(a).reduce((x, y) => Math.max(x, y), -Infinity),
  COUNT: (...a) => a.flat().filter((v) => typeof v === 'number').length,
  COUNTA: (...a) => a.flat().filter((v) => v !== null).length,
  ABS: (x) => Math.abs(num(x)),
  ROUND: (x, digits = 0) => {
    const f = 10 ** num(digits);
    const n = num(x);
    // toPrecision hides binary noise, so 1.005 rounds to 1.01.
    return finite((Math.sign(n) * Math.round(Number((Math.abs(n) * f).toPrecision(15)))) / f);
  },
  AND: (...a) => a.flat().filter((v) => v !== null).every((v) => num(v) !== 0),
  OR: (...a) => a.flat().filter((v) => v !== null).some((v) => num(v) !== 0),
  NOT: (x) => num(x) === 0,
  CONCAT: (...a) => a.flat().map(format).join(''),
  COUNTIF: (range, crit) => asList(range).filter(matcher(scalar(crit ?? null))).length,
  SUMIF: (range, crit, values = range) => {
    const match = matcher(scalar(crit ?? null));
    const list = asList(values);
    return sum(asList(range).map((v, i) => (match(v) && typeof list[i] === 'number' ? list[i] : 0)));
  },
};
const emptyIsZero = (f) => (...a) => { const n = f(...a); return Number.isFinite(n) ? n : 0; };
FUNCS.MIN = emptyIsZero(FUNCS.MIN);
FUNCS.MAX = emptyIsZero(FUNCS.MAX);

// These get unevaluated arguments, so the branch not taken cannot fail.
const LAZY = {
  IF: (ctx, test, yes, no) => {
    if (!test || !yes) fail('#ERROR!');
    return num(scalar(test(ctx))) !== 0 ? yes(ctx) : no ? no(ctx) : false;
  },
  IFERROR: (ctx, value, fallback) => {
    if (!value || !fallback) fail('#ERROR!');
    try {
      return scalar(value(ctx));
    } catch (e) {
      if (e instanceof FormulaError && e !== LOADING) return fallback(ctx);
      throw e;
    }
  },
};

// ── Parser: formula text → function(ctx) → value ──────────────────────────

// Budget!C4 or 'Guest List'!C4:E9; a quote inside a name is doubled.
const QUOTED = String.raw`'(?:[^']|'')+'`;
const REF = String.raw`(?:(${QUOTED}|[\p{L}_][\p{L}\p{N}_.]*)!)?(\$?)([A-Za-z]{1,2})(\$?)(\d+)(?::(\$?)([A-Za-z]{1,2})(\$?)(\d+))?(?![\w(.])`;
const STRING = String.raw`"((?:[^"]|"")*)"`;
const LEVELS = [/<>|<=|>=|=|<|>/y, /&/y, /[+-]/y, /[*/]/y, /\^/y];

function compile(src) {
  let pos = 0;
  let inCall = 0;
  const semicolons = src.replace(new RegExp(`${STRING}|${QUOTED}`, 'g'), '').includes(';');

  const eat = (re) => {
    while (/\s/.test(src[pos] || '')) pos += 1;
    re.lastIndex = pos;
    const m = re.exec(src);
    if (m) pos = re.lastIndex;
    return m;
  };

  function binary(level) {
    if (level === LEVELS.length) return unary();
    let left = binary(level + 1);
    for (let m = eat(LEVELS[level]); m; m = eat(LEVELS[level])) {
      const a = left;
      const b = binary(level + 1);
      const op = OPS[m[0]];
      left = (ctx) => op(scalar(a(ctx)), scalar(b(ctx)));
    }
    return left;
  }

  function unary() {
    const sign = eat(/[+-]/y);
    if (sign) {
      const x = unary();
      return sign[0] === '-' ? (ctx) => -num(scalar(x(ctx))) : x;
    }
    let x = primary();
    while (eat(/%/y)) {
      const inner = x;
      x = (ctx) => num(scalar(inner(ctx))) / 100;
    }
    return x;
  }

  function call(name) {
    const args = [];
    inCall += 1;
    if (!eat(/\)/y)) {
      do args.push(binary(0)); while (eat(/[,;]/y));
      if (!eat(/\)/y)) fail('#ERROR!');
    }
    inCall -= 1;
    if (Object.hasOwn(LAZY, name)) return (ctx) => LAZY[name](ctx, ...args);
    if (!Object.hasOwn(FUNCS, name)) return () => fail('#NAME?');
    return (ctx) => FUNCS[name](...args.map((a) => a(ctx)));
  }

  function primary() {
    // A comma is a decimal comma unless it could be separating arguments.
    const n = eat(inCall && !semicolons ? /\d+(?:\.\d+)?|\.\d+/y : /\d+(?:[.,]\d+)?|\.\d+/y);
    if (n) { const v = Number(n[0].replace(',', '.')); return () => v; }
    const s = eat(new RegExp(STRING, 'y'));
    if (s) { const v = s[1].replaceAll('""', '"'); return () => v; }
    if (eat(/\(/y)) {
      const x = binary(0);
      if (!eat(/\)/y)) fail('#ERROR!');
      return x;
    }
    if (eat(/#REF!/y)) return () => fail('#REF!');
    const f = eat(/([A-Za-z][A-Za-z0-9.]*)\s*\(/y);
    if (f) return call(f[1].toUpperCase());
    const r = eat(new RegExp(REF, 'yu'));
    if (r) {
      const name = r[1]?.startsWith("'") ? r[1].slice(1, -1).replaceAll("''", "'") : r[1];
      const sheet = name === undefined ? (ctx) => ctx : (ctx) => ctx.sheet(name);
      const [c1, r1] = [colIndex(r[3]), Number(r[5]) - 1];
      if (r1 < 0) fail('#REF!');
      if (!r[7]) return (ctx) => sheet(ctx).cell(r1, c1);
      const [c2, r2] = [colIndex(r[7]), Number(r[9]) - 1];
      if (r2 < 0) fail('#REF!');
      return (ctx) => sheet(ctx).range(Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2));
    }
    const word = eat(/[A-Za-z_]\w*/y);
    if (word && /^(true|false)$/i.test(word[0])) { const v = /^t/i.test(word[0]); return () => v; }
    return fail(word ? '#NAME?' : '#ERROR!');
  }

  const root = binary(0);
  eat(/\s*/y);
  if (pos < src.length) fail('#ERROR!');
  return root;
}

// ── Evaluation ────────────────────────────────────────────────────────────

const BUSY = Symbol('busy');

// One table: works out a cell when it is asked for, and remembers the value.
function createSheet(cells, sheet) {
  const rows = cells.length;
  const cols = cells[0].length;
  const values = cells.map(() => Array(cols));

  const ctx = {
    values,
    sheet,
    cell(r, c) {
      if (r >= rows || c >= cols) return null;
      if (values[r][c] === BUSY) fail('#CYCLE!');
      if (values[r][c] === undefined) {
        const raw = cells[r][c];
        if (raw.startsWith('=')) {
          values[r][c] = BUSY;
          try {
            values[r][c] = scalar(compile(raw.slice(1))(ctx)) ?? 0;
          } catch (e) {
            // Anything else is a stack overflow from an extremely long chain.
            values[r][c] = e instanceof FormulaError ? e : new FormulaError('#ERROR!');
          }
        } else {
          values[r][c] = literal(raw);
        }
      }
      if (values[r][c] instanceof FormulaError) throw values[r][c];
      return values[r][c];
    },
    range(r1, c1, r2, c2) {
      const out = [];
      for (let r = r1; r <= Math.min(r2, rows - 1); r += 1) {
        for (let c = c1; c <= Math.min(c2, cols - 1); c += 1) out.push(ctx.cell(r, c));
      }
      return out;
    },
  };

  return ctx;
}

// Every cell's value: null, number, string, boolean or FormulaError.
// find(name, from) gives the cells of another table, LOADING, or null if there is none;
// `from` is the cells of the table whose formula names it.
export function evaluate(cells, find = () => null) {
  const sheets = new Map(); // by cells, so a loop through other tables comes back to the same sheet
  const open = (grid) => {
    if (!sheets.has(grid)) sheets.set(grid, createSheet(grid, (name) => sheet(name, grid)));
    return sheets.get(grid);
  };
  const sheet = (name, from) => {
    const grid = find(name, from) ?? fail('#REF!');
    if (grid === LOADING) throw LOADING;
    return open(grid);
  };

  const own = open(cells);
  for (let r = 0; r < cells.length; r += 1) {
    for (let c = 0; c < cells[0].length; c += 1) {
      try { own.cell(r, c); } catch (e) { if (!(e instanceof FormulaError)) throw e; }
    }
  }
  return own.values;
}

// ── Rewriting references ──────────────────────────────────────────────────

const REWRITE = new RegExp(`${STRING}|(?<![\\w$.!])${REF}`, 'gu');
const AS_WRITTEN = Symbol('as written');

// The name of a table as a reference writes it: 'Guest List' is Guest List.
export const tableName = (raw) => (raw.startsWith("'") ? raw.slice(1, -1).replaceAll("''", "'") : raw);

function mapRefs(raw, fn) {
  if (!raw.startsWith('=')) return raw;
  return raw.replace(REWRITE, (all, _str, table, absC1, c1, absR1, r1, absC2, c2, absR2, r2) => {
    if (c1 === undefined) return all; // a quoted string
    const from = { c: colIndex(c1), r: Number(r1) - 1, absC: absC1, absR: absR1 };
    const to = c2 === undefined ? null : { c: colIndex(c2), r: Number(r2) - 1, absC: absC2, absR: absR2 };
    const out = fn(from, to, table);
    if (out === AS_WRITTEN) return all;
    if (!out) return '#REF!';
    return (table ? `${table}!` : '') + out.filter(Boolean).map((x) => `${x.absC}${colName(x.c)}${x.absR}${x.r + 1}`).join(':');
  });
}

// Where each reference stands in a formula, and the block of cells it means.
export function refsIn(raw) {
  if (!raw.startsWith('=')) return [];
  return [...raw.matchAll(REWRITE)].filter((m) => m[4] !== undefined).map((m) => {
    const [c1, r1] = [colIndex(m[4]), Number(m[6]) - 1];
    const [c2, r2] = m[8] === undefined ? [c1, r1] : [colIndex(m[8]), Number(m[10]) - 1];
    return {
      start: m.index, end: m.index + m[0].length, table: m[2],
      r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2),
    };
  });
}

// Copying a formula moves its references along, except the parts fixed with $.
export function shiftRefs(raw, dr, dc) {
  const move = (x) => x && { ...x, r: x.absR ? x.r : x.r + dr, c: x.absC ? x.c : x.c + dc };
  return mapRefs(raw, (from, to) => {
    const out = [move(from), move(to)];
    return out.some((x) => x && (x.r < 0 || x.c < 0)) ? null : out;
  });
}

// Rows (axis "r") or columns ("c") were inserted (count > 0) or deleted (< 0) at `at`.
// moves(table name as written, or undefined) says which references point to the changed table;
// by default the ones without a table name.
export function spliceRefs(raw, axis, at, count, moves = (table) => !table) {
  const end = at - count; // first index after a deleted block
  return mapRefs(raw, (from, to, table) => {
    if (!moves(table)) return AS_WRITTEN;
    let lo = Math.min(from[axis], (to || from)[axis]);
    let hi = Math.max(from[axis], (to || from)[axis]);
    if (count > 0) {
      if (lo >= at) lo += count;
      if (hi >= at) hi += count;
    } else {
      if (lo >= at) lo = Math.max(at, lo + count);
      if (hi >= at) hi = hi >= end ? hi + count : at - 1;
      if (hi < lo) return null;
    }
    if (!to) return [{ ...from, [axis]: lo }];
    const flipped = from[axis] > to[axis];
    return [{ ...from, [axis]: flipped ? hi : lo }, { ...to, [axis]: flipped ? lo : hi }];
  });
}
