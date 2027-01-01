import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { isTouch } from '../touch'
import Icon, { isIcon } from './ui/Icon'

/**
 * PC-style context menu rendered via portal.
 *
 * Props:
 *   open, x, y, onClose, items
 *   left, onLeave: of submenus; where to end when there is no room on the right, and how to close
 * Items: { label, icon?, onClick?, danger?, disabled?, separator?, children?, hint? }
 *   - icon: a name from the icon set, any other text, or an element like <EntityIcon>
 *   - separator: { separator: true }
 *   - children: nested item array → rendered as a submenu (hover or click)
 *
 * Only one submenu is open at a time per menu level: hovering any row sets this
 * menu's `openIndex`, so moving to a sibling closes the previous submenu instead
 * of leaving it stranded behind the new one. On touch screens a submenu takes the
 * place of its parent, with a row to go back. With a keyboard: arrows, Enter or Space, Escape.
 */
export default function ContextMenu({ open, x, y, items, onClose, left, onLeave, _depth = 0 }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ x, y })
  const [openIndex, setOpenIndex] = useState(null)

  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const rect = ref.current.getBoundingClientRect()
    let nx = x
    let ny = y
    if (nx + rect.width > window.innerWidth - 4) nx = Math.max(4, (left ?? window.innerWidth - 4) - rect.width)
    if (ny + rect.height > window.innerHeight - 4) ny = Math.max(4, window.innerHeight - rect.height - 4)
    setPos({ x: nx, y: ny })
  }, [open, x, y, left, items, openIndex])

  useLayoutEffect(() => {
    if (!open || isTouch()) return // there it would only close the on-screen keyboard
    const menu = ref.current
    const opener = document.activeElement
    ;(menu.querySelector(ENABLED) || menu).focus({ preventScroll: true })
    return () => {
      // Unless a click or the chosen action has moved it on.
      const at = document.activeElement
      if (at === document.body || menu.contains(at)) opener?.focus({ preventScroll: true })
    }
  }, [open])

  // Drop any open submenu whenever this menu closes/reopens.
  useEffect(() => { if (!open) setOpenIndex(null) }, [open])

  useEffect(() => {
    if (!open) return
    const onDocDown = (e) => {
      // Allow clicks anywhere inside any context menu (including portaled submenus)
      if (e.target.closest?.('[data-ctx-menu]')) return
      onClose()
    }
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
    }
    document.addEventListener('mousedown', onDocDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  function onKeyDown(e) {
    if (!ref.current.contains(e.target)) return // in a submenu, which React puts inside this menu
    const all = [...ref.current.querySelectorAll(ENABLED)]
    const at = all.indexOf(e.target)
    if (e.key === 'ArrowDown') all[(at + 1) % all.length]?.focus()
    else if (e.key === 'ArrowUp') all.at(Math.max(at, 0) - 1)?.focus()
    else if (e.key === 'Enter' || e.key === ' ') e.target.click()
    else if (e.key === 'ArrowRight') { if (e.target.ariaHasPopup) e.target.click() }
    else if (e.key === 'ArrowLeft') onLeave?.()
    else {
      if (e.key === 'Tab') onClose() // the focus goes on from what opened the menu
      return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  const parent = isTouch() ? items[openIndex] : null
  const rows = parent ? [{ label: parent.label, icon: 'back', back: true }, { separator: true }, ...parent.children] : items

  return createPortal(
    <>
    {/* A tap beside the menu only closes it. */}
    <div className="hidden touch:block fixed inset-0 z-[99]" data-ctx-menu="true" onClick={(e) => { e.stopPropagation(); onClose() }} />
    <div
      ref={ref}
      data-ctx-menu="true"
      role="menu"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="outline-none fixed z-[100] min-w-[200px] touch:min-w-[240px] max-w-[calc(100vw-8px)] max-h-[calc(100dvh-8px)] overflow-y-auto p-1 pop text-[13px] touch:text-[15px]"
      style={{ left: pos.x, top: pos.y }}
      onContextMenu={(e) => e.preventDefault()}
      onMouseLeave={(e) => {
        // Leaving to a non-context-menu target (e.g. dragging away): collapse any
        // open submenu and notify our parent so it can hide us. Moving into our
        // own submenu keeps relatedTarget inside a [data-ctx-menu], so we skip.
        if (!e.relatedTarget?.closest?.('[data-ctx-menu]')) {
          setOpenIndex(null)
          onLeave?.()
        }
      }}
    >
      {rows.map((it, i) => (
        <MenuItem
          key={parent ? `sub-${i}` : i}
          item={it}
          index={i}
          isOpen={!parent && openIndex === i}
          onHover={setOpenIndex}
          onClose={onClose}
          _depth={_depth}
        />
      ))}
    </div>
    </>,
    document.body,
  )
}

const ENABLED = '[role=menuitem]:not([aria-disabled])'

function MenuItem({ item, index, isOpen, onHover, onClose, _depth = 0 }) {
  const rowRef = useRef(null)
  const [subPos, setSubPos] = useState({ x: 0, y: 0, left: 0 })

  if (item.separator) {
    return <div className="my-1 mx-2 h-px bg-line-1" role="separator" />
  }

  const hasChildren = Array.isArray(item.children) && item.children.length > 0

  function click(e) {
    if (item.disabled) return
    e.stopPropagation()
    if (item.back) { onHover(null); return }
    if (hasChildren) { enter(); return }
    onClose()
    item.onClick?.()
  }

  function enter() {
    if (hasChildren && !item.disabled) {
      const rect = rowRef.current?.getBoundingClientRect()
      if (rect) setSubPos({ x: rect.right - 2, y: rect.top, left: rect.left + 2 })
      onHover(index)
    } else {
      // Hovering a leaf (or disabled) row closes any sibling submenu.
      onHover(null)
    }
  }

  return (
    <div
      ref={rowRef}
      role="menuitem"
      tabIndex={-1}
      aria-disabled={item.disabled || undefined}
      aria-haspopup={hasChildren || undefined}
      aria-expanded={hasChildren ? isOpen : undefined}
      onPointerEnter={(e) => { if (e.pointerType !== 'touch') enter() }}
      onClick={click}
      className={[
        'relative flex items-center gap-2 px-2 min-h-7 touch:min-h-11 rounded-md cursor-pointer select-none',
        item.disabled ? 'opacity-40 cursor-not-allowed' : isOpen ? 'bg-surface-3' : 'hover:bg-surface-3',
        item.danger ? 'text-semantic-danger' : 'text-ink-1',
      ].join(' ')}
    >
      <span className={`w-4 shrink-0 text-center ${item.danger ? '' : 'text-ink-3'}`}>{isIcon(item.icon) ? <Icon name={item.icon} /> : item.icon}</span>
      <span className="flex-1 truncate">{item.label}</span>
      {item.hint && <span className="touch:hidden text-xs text-ink-4 ml-2">{item.hint}</span>}
      {hasChildren && <Icon name="chevron-right" size={14} className="text-ink-4" />}
      {hasChildren && isOpen && (
        <ContextMenu
          open
          {...subPos}
          items={item.children}
          onClose={onClose}
          onLeave={() => onHover(null)}
          _depth={_depth + 1}
        />
      )}
    </div>
  )
}
