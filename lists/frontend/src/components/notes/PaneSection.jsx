import Icon from '../ui/Icon';

/** One foldable section of the pane about a note; they stand below each other and the pane scrolls. */
export default function PaneSection({ title, count, open = true, children }) {
  return (
    <details open={open} className="group/section pb-3 text-[13px] touch:text-[15px]">
      <summary className="flex items-center gap-2 h-8 touch:h-11 px-4 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden hover:bg-surface-3">
        <Icon name="chevron-right" className="text-ink-3 transition-transform group-open/section:rotate-90" />
        <span className="font-semibold text-ink-1">{title}</span>
        {count > 0 && <span className="text-ink-4 tabular-nums">{count}</span>}
      </summary>
      {children}
    </details>
  );
}

/** What a section says instead of rows: nothing found, loading, or an error. */
export const PaneText = ({ error, children }) => (
  <div role={error ? 'alert' : undefined} className={`pl-10 pr-4 py-1 ${error ? 'text-semantic-danger' : 'text-ink-4'}`}>{children}</div>
);

export const PANE_ROW = 'w-full flex items-start gap-2 px-4 py-1 touch:py-3 text-left text-ink-1 enabled:hover:bg-surface-3';
