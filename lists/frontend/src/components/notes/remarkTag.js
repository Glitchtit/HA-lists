import { visit } from 'unist-util-visit';
import { splitTags } from './tagText.js';

// Turns #tags into <note-tag> elements, which NotePreview shows as chips.
export default function remarkTag() {
  return (tree) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index == null || /^(link|tag)/.test(parent.type)) return undefined;
      const nodes = splitTags(node.value);
      if (!nodes) return undefined;
      parent.children.splice(index, 1, ...nodes);
      return index + nodes.length;
    });
  };
}
