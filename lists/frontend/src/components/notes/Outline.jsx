import { useMemo } from 'react';
import { scrollBehavior } from '../../touch';
import PaneSection, { PaneText } from './PaneSection';

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function parseHeadings(body) {
  const lines = (body || '').split('\n');
  const out = [];
  const seen = Object.create(null);
  let inFence = false;
  for (const raw of lines) {
    const line = raw;
    if (/^```/.test(line.trimStart())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const level = m[1].length;
    const text = m[2].trim();
    const id = slugify(text);
    seen[id] = (seen[id] ?? -1) + 1;
    out.push({ level, text, id, nth: seen[id] }); // nth heading with this same id
  }
  return out;
}

export default function Outline({ body, onJump }) {
  const headings = useMemo(() => parseHeadings(body), [body]);

  const handleClick = ({ id, nth }) => (e) => {
    e.preventDefault();
    onJump?.();
    // A frame later, as onJump may have switched to the view.
    requestAnimationFrame(() => {
      // Find the heading inside the nearest `.note-preview` on the page.
      const preview = document.querySelector('.note-preview');
      const same = [...(preview?.querySelectorAll(`[data-heading-slug="${CSS.escape(id)}"]`) || [])]
        .filter((el) => el.closest('.note-preview') === preview); // not those of embedded notes
      const target = same[nth] || same.at(-1);
      if (target && target.scrollIntoView) {
        target.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      }
    });
  };

  return (
    <PaneSection title="Outline">
      {headings.length === 0 && <PaneText>No headings</PaneText>}
      <ul>
        {headings.map((h, i) => (
          <li key={`${h.id}-${i}`}>
            <a
              href={`#${h.id}`}
              onClick={handleClick(h)}
              style={{ paddingLeft: 40 + (h.level - 1) * 16 }}
              className="block truncate pr-4 py-1 touch:py-3 text-ink-1 hover:bg-surface-3"
            >
              {h.text}
            </a>
          </li>
        ))}
      </ul>
    </PaneSection>
  );
}
