import { useEffect, useState, useMemo, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkBreaks from 'remark-breaks';
import rehypeKatex from 'rehype-katex';
import rehypeHighlight from 'rehype-highlight';
import 'katex/dist/katex.min.css';
import 'highlight.js/styles/github-dark-dimmed.css';

import remarkWikilink from './remarkWikilink';
import remarkEmbed from './remarkEmbed';
import remarkCallout from './remarkCallout';
import remarkTag from './remarkTag';
import MermaidBlock from './MermaidBlock';
import PropertiesPanel from './PropertiesPanel';
import Wikilink from './Wikilink';
import DataviewBlock from './DataviewBlock';
import { parseFrontmatter, frontmatterIsEditable } from './frontmatter';
import { TagChip } from '../ItemList';
import Icon, { EntityIcon } from '../ui/Icon';
import { AppendBlock, EditableBlock, EditableCell, EditContext, rehypeEditable } from './editable';
import { loadsLocally } from './imageSrc';

function findCheckboxInput(el) {
  const isCheckbox = (n) =>
    n && n.type === 'element' && n.tagName === 'input' &&
    n.properties && n.properties.type === 'checkbox';
  const children = el.children || [];
  for (const child of children) {
    if (isCheckbox(child)) return child;
    if (child && child.type === 'element' && child.tagName === 'p') {
      const inner = findCheckboxInput(child);
      if (inner) return inner;
    }
  }
  return null;
}

// The text of a task, without the tasks nested in it.
function taskText(node) {
  if (node.type === 'text') return node.value;
  return /^[uo]l$/.test(node.tagName) ? '' : (node.children || []).map(taskText).join('');
}

function rehypeTaskOffsets(options = {}) {
  const shift = options.shift || 0;
  return (tree) => {
    const walk = (node) => {
      if (!node || !Array.isArray(node.children)) return;
      for (const child of node.children) {
        if (
          child && child.type === 'element' && child.tagName === 'li' &&
          Array.isArray(child.properties && child.properties.className) &&
          child.properties.className.includes('task-list-item') &&
          child.position && child.position.start != null
        ) {
          const input = findCheckboxInput(child);
          if (input) {
            if (!input.properties) input.properties = {};
            input.properties.dataOffset = child.position.start.offset + shift;
            input.properties.ariaLabel = taskText(child).trim();
          }
        }
        walk(child);
      }
    };
    walk(tree);
  };
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function flattenText(children) {
  if (!children) return '';
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(flattenText).join('');
  if (children.props && children.props.children) return flattenText(children.props.children);
  return '';
}

function extractSection(body, anchor) {
  if (!anchor) return body;
  const lines = String(body || '').split('\n');
  const slug = (s) => String(s || '')
    .toLowerCase().trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  const targetSlug = slug(anchor);
  let startLine = -1;
  let startLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (m && slug(m[2]) === targetSlug) {
      startLine = i;
      startLevel = m[1].length;
      break;
    }
  }
  if (startLine === -1) return null;
  let endLine = lines.length;
  for (let i = startLine + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s+/.exec(lines[i]);
    if (m && m[1].length <= startLevel) { endLine = i; break; }
  }
  return lines.slice(startLine, endLine).join('\n');
}

function Embed({ title, anchor, onEmbedResolve, onWikilinkClick, visitedEmbeds }) {
  const [state, setState] = useState({ loading: true, note: null });
  useEffect(() => {
    let cancelled = false;
    if (!onEmbedResolve) {
      setState({ loading: false, note: null });
      return;
    }
    setState({ loading: true, note: null });
    Promise.resolve(onEmbedResolve(title))
      .then((note) => !cancelled && setState({ loading: false, note }))
      .catch(() => !cancelled && setState({ loading: false, note: null }));
    return () => { cancelled = true; };
  }, [title, onEmbedResolve]);

  if (state.loading) {
    return (
      <div className="note-embed note-embed-loading my-2 rounded-lg bg-surface-1 px-3 py-2 text-xs text-ink-3">
        Loading embed: {title}{anchor ? `#${anchor}` : ''}…
      </div>
    );
  }
  if (!state.note) {
    return (
      <div className="note-embed note-embed-missing my-2 rounded-lg border border-dashed border-line-1 bg-surface-1 px-3 py-2 text-xs text-ink-3">
        Embedded note not found: <span className="font-mono">{title}{anchor ? `#${anchor}` : ''}</span>
      </div>
    );
  }
  let sectionBody = state.note.body || '';
  let sectionMissing = false;
  if (anchor) {
    const sec = extractSection(sectionBody, anchor);
    if (sec === null) sectionMissing = true;
    else sectionBody = sec;
  }
  if (sectionMissing) {
    return (
      <div className="note-embed note-embed-missing my-2 rounded-lg border border-dashed border-line-1 bg-surface-1 px-3 py-2 text-xs text-ink-3">
        Heading not found in <span className="font-mono">{title}</span>: <span className="font-mono">#{anchor}</span>
      </div>
    );
  }
  const nextVisited = new Set(visitedEmbeds || []);
  if (state.note.id != null) {
    if (nextVisited.has(state.note.id)) {
      return (
        <div className="note-embed note-embed-cycle my-2 rounded-lg bg-surface-1 px-3 py-2 text-xs text-semantic-warning">
          Embed cycle detected for <span className="font-mono">{title}</span>
        </div>
      );
    }
    nextVisited.add(state.note.id);
  }
  return (
    <div className="note-embed my-3 rounded-lg bg-surface-1 px-4 py-3">
      {state.note.title && (
        <div className="note-embed-title mb-1 flex items-center gap-1.5 text-xs font-medium text-ink-3">
          <EntityIcon kind="note" icon={state.note.icon} size={14} />
          {state.note.title}{anchor ? ` # ${anchor}` : ''}
        </div>
      )}
      <NotePreview
        body={sectionBody}
        title={state.note.title}
        onWikilinkClick={onWikilinkClick}
        onEmbedResolve={onEmbedResolve}
        visitedEmbeds={nextVisited}
        isEmbed
      />
    </div>
  );
}

export default function NotePreview({
  body: liveBody,
  title,
  onWikilinkClick,
  onWikilinkOpenInBackground,
  onNoteSelect,
  onEmbedResolve,
  onToggleChecklist,
  onBodyChange: saveBody,
  visitedEmbeds,
  isEmbed = false,
  simplified = false,
  lightBg = false, // on a light board card
  remoteImagesAsLinks = false, // text we did not write: a remote image could carry data off
}) {
  const [editing, setEditing] = useState(null);
  // Fields find their text by position, so the note stands still while one is
  // open. What others changed meanwhile is merged in when it closes.
  const shown = useRef(liveBody);
  if (editing === null) shown.current = liveBody;
  const body = shown.current;
  const onBodyChange = saveBody && ((next) => {
    shown.current = next; // Tab goes straight on to the next cell
    saveBody(next, body || '');
  });
  const { props, body: cleanBody } = useMemo(() => parseFrontmatter(body || ''), [body]);
  // The panel writes back only what parseFrontmatter understood, so it is
  // read-only when that would drop or rewrite lines (nested maps, comments).
  const propsEditable = useMemo(() => frontmatterIsEditable(body || ''), [body]);
  const shift = (body || '').length - cleanBody.length;

  const remarkPlugins = useMemo(
    () => [remarkGfm, remarkBreaks, remarkMath, remarkEmbed, remarkWikilink, remarkCallout,
      ...(lightBg ? [] : [remarkTag])], // the chips are made for dark ground
    [lightBg],
  );
  const editable = !!onBodyChange;
  const rehypePlugins = useMemo(
    () => [
      [rehypeTaskOffsets, { shift }],
      ...(editable ? [[rehypeEditable, { shift }]] : []),
      rehypeKatex,
      rehypeHighlight,
    ],
    [shift, editable],
  );

  // Read through a ref so `components` never changes: new component functions
  // would remount the whole note, closing an open field and losing clicks.
  const handlers = useRef(null);
  handlers.current = {
    onWikilinkClick, onWikilinkOpenInBackground, onNoteSelect, onEmbedResolve, onToggleChecklist, visitedEmbeds,
    // The note's title stands right above: a first heading that says the same is not shown twice.
    repeatsTitle: (node, text) => !!title && text.trim() === title.trim() && !cleanBody.slice(0, node?.position?.start.offset ?? 1).trim(),
  };

  const components = useMemo(() => ({
    a({ node, href, children, ...props }) {
      const wl = props['data-wikilink'] || node?.properties?.['dataWikilink'];
      const anchor = props['data-wikilink-anchor'] || node?.properties?.['dataWikilinkAnchor'] || '';
      if (wl) {
        return (
          <Wikilink
            title={wl}
            anchor={anchor}
            onClick={handlers.current.onWikilinkClick}
            onOpenInBackground={handlers.current.onWikilinkOpenInBackground}
            onResolve={handlers.current.onEmbedResolve}
          >
            {children}
          </Wikilink>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer noopener" {...props}>
          {children}
        </a>
      );
    },
    code({ node, inline, className, children, ...props }) {
      const lang = /language-(\w+)/.exec(className || '');
      const text = String(children).replace(/\n$/, '');
      if (!inline && lang && lang[1] === 'mermaid') {
        if (simplified) {
          return <span className="inline-flex items-center gap-1 text-xs text-ink-3"><Icon name="graph" size={14} />Diagram</span>;
        }
        return <MermaidBlock code={text} />;
      }
      if (!inline && lang && lang[1] === 'dataview') {
        if (simplified) {
          return <span className="inline-flex items-center gap-1 text-xs text-ink-3"><Icon name="search" size={14} />Dataview</span>;
        }
        return (
          <DataviewBlock
            code={text}
            onSelect={(id) => handlers.current.onNoteSelect?.(id)}
          />
        );
      }
      if (inline) {
        return <code className={className} {...props}>{children}</code>;
      }
      return (
        <code className={className} {...props}>{children}</code>
      );
    },
    input({ node, ...props }) {
      if (props.type !== 'checkbox') return <input {...props} />;
      const { checked, disabled, ...inputProps } = props;
      const raw = props['data-offset'] ?? node?.properties?.dataOffset;
      const offset = raw === undefined ? NaN : Number(raw);
      const canToggle = !!handlers.current.onToggleChecklist && Number.isFinite(offset);
      return (
        <input
          {...inputProps}
          checked={!!checked}
          disabled={!canToggle}
          onChange={() => { if (canToggle) handlers.current.onToggleChecklist(offset); }}
        />
      );
    },
    div({ node, className, children, ...props }) {
      const { dataBlock, dataFrom, dataTo } = node?.properties || {};
      if (dataBlock) {
        return <EditableBlock id={dataBlock} from={dataFrom} to={dataTo}>{children}</EditableBlock>;
      }
      const embedTitle = props['data-embed'];
      const embedAnchor = props['data-embed-anchor'] || node?.properties?.['dataEmbedAnchor'] || '';
      if (embedTitle) {
        return (
          <Embed
            title={embedTitle}
            anchor={embedAnchor}
            onEmbedResolve={handlers.current.onEmbedResolve}
            onWikilinkClick={handlers.current.onWikilinkClick}
            visitedEmbeds={handlers.current.visitedEmbeds}
          />
        );
      }
      return (
        <div className={className} {...props}>
          {children}
        </div>
      );
    },
    img({ node, src, alt, ...props }) {
      if (remoteImagesAsLinks && !loadsLocally(src, window.location.href)) {
        return (
          <a href={src} target="_blank" rel="noreferrer noopener" title={src}>
            <Icon name="link" size={14} className="inline align-middle" /> {alt || src}
          </a>
        );
      }
      return <img src={src} alt={alt} {...props} />;
    },
    'note-tag': ({ children }) => <TagChip name={flattenText(children).slice(1)} className="align-middle" />,
    td: makeCell('td'),
    th: makeCell('th'),
    h1: makeHeading('h1', handlers),
    h2: makeHeading('h2'),
    h3: makeHeading('h3'),
    h4: makeHeading('h4'),
    h5: makeHeading('h5'),
    h6: makeHeading('h6'),
  }), [simplified, remoteImagesAsLinks]);

  return (
    <div className="note-preview text-ink-1">
      {!isEmbed && (
        <PropertiesPanel
          props={props}
          body={body || ''}
          onBodyChange={propsEditable ? onBodyChange : undefined}
          readOnlyHint={onBodyChange && !propsEditable
            ? 'Some properties can only be edited in Source.'
            : null}
        />
      )}
      <EditContext.Provider value={{ body: body || '', editing, setEditing, onBodyChange }}>
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={components}
        >
          {cleanBody}
        </ReactMarkdown>
        {editable && <AppendBlock />}
      </EditContext.Provider>
    </div>
  );
}

function makeCell(Tag) {
  return function Cell({ node, children, ...props }) {
    if (node?.properties?.dataCell === undefined) return <Tag {...props}>{children}</Tag>;
    return <EditableCell tag={Tag} node={node} {...props}>{children}</EditableCell>;
  };
}

function makeHeading(Tag, handlers) {
  return function Heading({ node, children, ...props }) {
    const text = flattenText(children);
    const id = slugify(text);
    return (
      <Tag id={id} data-heading-slug={id} {...props} className={handlers?.current.repeatsTitle(node, text) ? 'sr-only' : undefined}>
        {children}
      </Tag>
    );
  };
}
