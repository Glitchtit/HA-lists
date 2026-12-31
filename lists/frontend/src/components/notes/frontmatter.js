// Minimal YAML frontmatter parser — handles the subset Obsidian users
// actually write: scalars, simple flow lists, and block lists. No anchors,
// no flow maps, no multi-line strings. Returns { props, body } where
// `body` is the note body with the frontmatter block stripped, or
// `{ props: null, body: original }` if no frontmatter block is present.

export const FENCE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

// Letters of any language, digits, space, _ . and -. Not "- ", which starts a
// list item, nor "---", which ends the block.
const KEY = String.raw`(?!- |---)[\p{L}\p{N}_.\-](?:[\p{L}\p{M}\p{N}_.\- ]*[\p{L}\p{M}\p{N}_.\-])?`;
const VALID_KEY = new RegExp(`^${KEY}$`, 'u');
const PARSED_LINE = new RegExp(`^(${KEY}):\\s*(.*)$`, 'u');
const EDITABLE_LINE = new RegExp(`^(${KEY}):(?:\\s+(.*)|)$`, 'u');

export const isValidKey = (key) => VALID_KEY.test(key);

// A number that reads the same when written back: not 00100, 1.10 or a very long id.
export const isNumber = (v) => /^-?\d+(\.\d+)?$/.test(v) && String(Number(v)) === v;

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (isNumber(v)) return Number(v);
  if (v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (v.startsWith("'") && v.endsWith("'")) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

// The items of `[a, "b, c"]` as written: a comma inside quotes does not split.
function flowItems(raw) {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return [...inner.matchAll(/(?:^|,)\s*("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]*?)\s*(?=,|$)/g)].map((m) => m[1]);
}

function quoteScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return String(v);
  const s = String(v);
  // Quote when necessary: special characters, or text the reader would refuse
  // or take for something else (a number, true, null).
  if (/^[\sA-Za-z0-9._\-/+:?@!]*$/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) && plainScalar(s) && parseScalar(s) === s) return s;
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// The lines of each top-level key as written (its `key:` line and any
// `  - item` lines under it), read the way parseFrontmatter reads them.
function rawLines(yaml) {
  const raw = new Map();
  let currentKey = null;
  for (const line of yaml.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (currentKey && /^\s+-\s+/.test(line)) {
      raw.get(currentKey).push(line);
      continue;
    }
    const kv = line.match(PARSED_LINE);
    if (!kv) continue;
    currentKey = kv[1];
    raw.set(currentKey, [line]);
  }
  return raw;
}

const sameValue = (a, b) => (Array.isArray(a) && Array.isArray(b)
  ? a.length === b.length && a.every((x, i) => x === b[i])
  : a === b);

// A property whose value is unchanged keeps the line the user wrote, so
// `zip: 00100`, `version: 1.10` or a bare `status:` survive an edit of
// another property. Only changed and new properties are written anew.
function serializeFrontmatter(props, old = {}, raw = new Map()) {
  if (!props || typeof props !== 'object') return '';
  const keys = Object.keys(props);
  if (keys.length === 0) return '';
  const lines = ['---'];
  for (const k of keys) {
    const v = props[k];
    if (raw.has(k) && sameValue(old[k], v)) {
      lines.push(...raw.get(k));
    } else if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map(quoteScalar).join(', ')}]`);
    } else {
      lines.push(`${k}: ${quoteScalar(v)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function setFrontmatter(body, props) {
  const match = typeof body === 'string' ? body.match(FENCE) : null;
  const block = match
    ? serializeFrontmatter(props, parseFrontmatter(body).props, rawLines(match[1]))
    : serializeFrontmatter(props);
  if (typeof body !== 'string') return block ? block + '\n\n' : '';
  if (match) {
    const rest = body.slice(match[0].length);
    if (!block) return rest.replace(/^\r?\n/, '');
    return block + '\n' + rest.replace(/^\r?\n/, '');
  }
  if (!block) return body;
  return block + '\n\n' + body;
}

export function parseFrontmatter(body) {
  if (typeof body !== 'string') return { props: null, body: '' };
  const match = body.match(FENCE);
  if (!match) return { props: null, body };
  const yaml = match[1];
  const rest = body.slice(match[0].length);
  const props = {};
  const lines = yaml.split(/\r?\n/);
  let currentKey = null;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const blockItem = line.match(/^\s+-\s+(.*)$/);
    if (blockItem && currentKey) {
      if (!Array.isArray(props[currentKey])) props[currentKey] = [];
      props[currentKey].push(parseScalar(blockItem[1]));
      continue;
    }
    const kv = line.match(PARSED_LINE);
    if (!kv) continue;
    const key = kv[1];
    const rawVal = kv[2];
    if (rawVal === '') {
      // Could be a block list starting; mark and continue.
      props[key] = [];
      currentKey = key;
      continue;
    }
    currentKey = key;
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      props[key] = flowItems(rawVal).map(parseScalar);
    } else {
      props[key] = parseScalar(rawVal);
    }
  }
  return { props, body: rest };
}

// True when setFrontmatter(body, parseFrontmatter(body).props) would keep
// every line's meaning: only top-level `key: scalar`, `key: [flow, list]`
// and `key:` + `  - item` lines, no comments, no nested maps, no duplicate
// keys. Anything else is lost or rewritten on save, so the panel must not
// write it back. A body without a frontmatter block is editable.
export function frontmatterIsEditable(body) {
  if (typeof body !== 'string') return true;
  const match = body.match(FENCE);
  if (!match) return true;
  const seen = new Set();
  let listKey = null; // key whose block list may continue on the next line
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (line.trim().startsWith('#')) return false;
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item) {
      if (!listKey || !plainScalar(item[1])) return false;
      continue;
    }
    const kv = line.match(EDITABLE_LINE);
    if (!kv || seen.has(kv[1])) return false;
    seen.add(kv[1]);
    const val = (kv[2] || '').trim();
    listKey = val === '' ? kv[1] : null;
    if (val === '') continue;
    if (val.startsWith('[')) {
      if (!val.endsWith(']')) return false;
      if (!flowItems(val).every((s) => plainScalar(s) && (/^["']/.test(s) || !/[[\]{}]/.test(s)))) return false;
    } else if (!plainScalar(val)) {
      return false;
    }
  }
  return true;
}

// A scalar parseScalar reads whole: not a flow map/list, block scalar,
// anchor, alias, tag, nested item or map, no trailing comment, quotes
// balanced, and only the escapes parseScalar undoes (\\ and \" inside
// double quotes, '' inside single quotes).
function plainScalar(raw) {
  const v = raw.trim();
  if (v === '') return false;
  if (/^[[\]{}|>&*!%@`]/.test(v)) return false;
  if (/^[-?](\s|$)/.test(v)) return false;
  if (v[0] === '"') return /^"(?:[^"\\]|\\["\\])*"$/.test(v);
  if (v[0] === "'") return /^'(?:[^']|'')*'$/.test(v);
  return !/:(\s|$)|\s#/.test(v);
}
