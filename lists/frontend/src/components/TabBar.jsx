import { useState } from 'react';
import ContextMenu from './ContextMenu';
import Icon, { EntityIcon } from './ui/Icon';

// `children` sits at the right end of the strip.
export default function TabBar({ tabs, activeEntity, lists, notes, boards, tables, onSelect, onClose, onTogglePin, children }) {
  const [menu, setMenu] = useState(null);

  function meta(t) {
    const row = { list: lists, note: notes, board: boards, table: tables }[t.kind]?.find((x) => x.id === t.id);
    return {
      title: row?.name || row?.title || `${t.kind[0].toUpperCase()}${t.kind.slice(1)} #${t.id}`,
      icon: row?.icon,
      missing: !row,
    };
  }

  // Pinned tabs render before unpinned tabs while preserving the open order.
  const sorted = [
    ...tabs.filter((t) => t.pinned),
    ...tabs.filter((t) => !t.pinned),
  ];

  return (
    <div className="hidden md:flex shrink-0 h-10 items-end bg-surface-0 px-2">
      <div className="flex flex-1 min-w-0 overflow-x-auto">
        {sorted.map((t) => {
          const m = meta(t);
          const isActive = activeEntity?.kind === t.kind && activeEntity.id === t.id;
          return (
            <div
              key={`${t.kind}-${t.id}`}
              // The middle button closes, without the browser's own scrolling (on press) or, on
              // Linux, pasting the selected text into the focused field (on release).
              onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
              onMouseUp={(e) => { if (e.button === 1) e.preventDefault(); }}
              onAuxClick={(e) => {
                if (e.button !== 1) return;
                e.preventDefault();
                onClose?.(t);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ tab: t, x: e.clientX, y: e.clientY });
              }}
              className={`long-press group relative flex items-center w-44 min-w-24 h-8 pl-3 pr-1 rounded-t-[7px] ${
                isActive
                  ? 'bg-surface-2 text-ink-1 font-medium'
                  : 'text-ink-3 hover:bg-surface-1 hover:text-ink-1'
              }`}
            >
              <button
                type="button"
                onClick={() => onSelect && onSelect({ kind: t.kind, id: t.id })}
                aria-current={isActive ? 'page' : undefined}
                className="flex flex-1 min-w-0 h-full touch:min-h-0 items-center gap-2"
                title={m.title}
              >
                {t.pinned && <Icon name="pin" size={14} className="text-ink-3" />}
                <EntityIcon kind={t.kind} icon={m.icon} />
                <span className={`truncate ${m.missing ? 'text-ink-4' : ''}`}>{m.title}</span>
              </button>
              {/* On the other tabs it lies over the end of the name, so the name has the whole tab. */}
              <button
                type="button"
                onClick={() => onClose && onClose(t)}
                className={`ib w-6 h-6 touch:w-9 touch:h-8 touch:min-h-0 ${isActive ? '' : '[@media(hover:hover)]:absolute right-1 bg-surface-1 hover:bg-surface-3 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
                aria-label={`Close ${m.title}`}
                title="Close tab"
              >
                <Icon name="close" />
              </button>
            </div>
          );
        })}
      </div>
      {children}
      <ContextMenu
        open={!!menu}
        x={menu?.x || 0}
        y={menu?.y || 0}
        items={menu ? [
          { label: menu.tab.pinned ? 'Unpin tab' : 'Pin tab', icon: 'pin', onClick: () => onTogglePin && onTogglePin(menu.tab) },
          { label: 'Close', icon: 'close', onClick: () => onClose && onClose(menu.tab) },
        ] : []}
        onClose={() => setMenu(null)}
      />
    </div>
  );
}
