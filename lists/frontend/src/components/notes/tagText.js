// What the backend counts as a tag (_TAG in app/routers/notes.py); [1] is what stands before it.
const TAG_RE = /(^|[^\p{L}\p{N}_/])#((?!\d+(?![\p{L}\p{N}_/-]))[\p{L}\p{N}][\p{L}\p{N}_/-]*)/gu;

/** The text as markdown nodes with each #tag as a <note-tag>; null when it has none. */
export function splitTags(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(TAG_RE)) {
    const at = m.index + m[1].length;
    if (at > last) out.push({ type: 'text', value: text.slice(last, at) });
    out.push({
      type: 'tag',
      data: { hName: 'note-tag' },
      children: [{ type: 'text', value: `#${m[2]}` }],
    });
    last = m.index + m[0].length;
  }
  if (!out.length) return null;
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
  return out;
}
