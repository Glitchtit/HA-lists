// Minimal YAML frontmatter parser — handles the subset Obsidian users
// actually write: scalars, simple flow lists, and block lists. No anchors,
// no flow maps, no multi-line strings. Returns { props, body } where
// `body` is the note body with the frontmatter block stripped, or
// `{ props: null, body: original }` if no frontmatter block is present.

export const FENCE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (/^-?\d+$/.test(v)) return Number(v);
  if (/^-?\d+\.\d+$/.test(v)) return Number(v);
  if (v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (v.startsWith("'") && v.endsWith("'")) {
    return v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

function parseFlowList(raw) {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map((s) => parseScalar(s));
}

function quoteScalar(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return String(v);
  const s = String(v);
  // Quote when necessary (contains special chars or starts/ends with whitespace)
  if (/^[\sA-Za-z0-9._\-/+:?@!]*$/.test(s) && s.trim() === s && s !== '') {
    if (['true', 'false', 'null', '~'].includes(s)) return `"${s}"`;
    if (/^-?\d+(\.\d+)?$/.test(s)) return `"${s}"`;
    return s;
  }
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function serializeFrontmatter(props) {
  if (!props || typeof props !== 'object') return '';
  const keys = Object.keys(props);
  if (keys.length === 0) return '';
  const lines = ['---'];
  for (const k of keys) {
    const v = props[k];
    if (Array.isArray(v)) {
      lines.push(`${k}: [${v.map(quoteScalar).join(', ')}]`);
    } else {
      lines.push(`${k}: ${quoteScalar(v)}`);
    }
  }
  lines.push('---');
  return lines.join('\n');
}

export function setFrontmatter(body, props) {
  const block = serializeFrontmatter(props);
  if (typeof body !== 'string') return block ? block + '\n\n' : '';
  const match = body.match(FENCE);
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
    const kv = line.match(/^([A-Za-z0-9_.\-]+):\s*(.*)$/);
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
      props[key] = parseFlowList(rawVal);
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
    const kv = line.match(/^([A-Za-z0-9_.\-]+):(?:\s+(.*)|)$/);
    if (!kv || seen.has(kv[1])) return false;
    seen.add(kv[1]);
    const val = (kv[2] || '').trim();
    listKey = val === '' ? kv[1] : null;
    if (val === '') continue;
    if (val.startsWith('[')) {
      if (!val.endsWith(']')) return false;
      const inner = val.slice(1, -1).trim();
      if (/[[\]{}]/.test(inner)) return false;
      if (inner && !inner.split(',').every((s) => plainScalar(s))) return false;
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
  if (/\s#/.test(v)) return false;
  if (v[0] === '"') return /^"(?:[^"\\]|\\["\\])*"$/.test(v);
  if (v[0] === "'") return /^'(?:[^']|'')*'$/.test(v);
  return !/:(\s|$)/.test(v);
}
