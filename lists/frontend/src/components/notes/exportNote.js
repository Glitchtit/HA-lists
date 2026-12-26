// Markdown for the .md export. YAML frontmatter stays first (Obsidian reads
// properties from the top of the file), the H1 goes right after it, and a body
// without frontmatter is prefixed exactly as before.
import { FENCE } from './frontmatter.js';

export function noteMarkdown(note) {
  const title = note.title || 'Untitled note';
  const body = note.body || '';
  const match = body.match(FENCE);
  const front = match ? match[0] : '';
  let rest = match ? body.slice(match[0].length) : body;
  if (front) {
    // Blank lines between the frontmatter and the content are only separators;
    // drop them so the H1 sits directly below the closing `---`.
    rest = rest.replace(/^(\r?\n)+/, '');
  }
  // Prepend an H1 if the content doesn't already start with the title as a heading.
  const startsWithTitle = rest.split(/\r?\n/, 1)[0]?.trim() === `# ${title}`.trim();
  const out = startsWithTitle ? rest : `# ${title}\n\n${rest}`;
  if (!front) return out;
  return front + (front.endsWith('\n') ? '' : '\n') + out;
}