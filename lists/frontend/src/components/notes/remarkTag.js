import { visit } from 'unist-util-visit';

// What the backend counts as a tag (_TAG in app/routers/notes.py); [1] is what stands before it.
const TAG_RE = /(^|[^\p{L}\p{N}_/])#((?!\d+(?![\p{L}\p{N}_/-]))[\p{L}\p{N}][\p{L}\p{N}_/-]*)/gu;

// Turns #tags into <note-tag> elements, which NotePreview shows as chips.
export default function remarkTag() {
  return (tree) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index == null || /^(link|tag)/.test(parent.type)) return undefined;
      const out = [];
      let last = 0;
      for (const m of node.value.matchAll(TAG_RE)) {
        const at = m.index + m[1].length;
        if (at > last) out.push({ type: 'text', value: node.value.slice(last, at) });
        out.push({
          type: 'tag',
          data: { hName: 'note-tag' },
          children: [{ type: 'text', value: `#${m[2]}` }],
        });
        last = m.index + m[0].length;
      }
      if (!out.length) return undefined;
      if (last < node.value.length) out.push({ type: 'text', value: node.value.slice(last) });
      parent.children.splice(index, 1, ...out);
      return index + out.length;
    });
  };
}
