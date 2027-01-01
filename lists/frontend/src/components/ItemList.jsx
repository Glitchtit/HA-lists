import { useEffect, useState } from 'react'
import * as api from '../api'
import ContextMenu from './ContextMenu'
import ConfirmDialog from './ConfirmDialog'
import InlineEditLabel from './InlineEditLabel'
import Icon, { EntityIcon } from './ui/Icon'
import ViewHeader, { StatusItems } from './ui/ViewHeader'
import { useLiveChanges } from '../live'
import { isTouch } from '../touch'
import { PRIORITIES, STEPS, dueColor, dueInfo, estimateText, isDone, pick } from '../itemText'

// A colour that somebody gave a tag wins over the one its name gets.
export const TAG_COLORS = { Gray: '#64748b', Red: '#ef4444', Amber: '#f59e0b', Green: '#10b981', Blue: '#3b82f6', Purple: '#8b5cf6', Pink: '#ec4899' }

/** Tag name → the colour it was given. */
export function useTagColors() {
  const [colors, setColors] = useState({})
  const load = () => api.getTags().then(tags => setColors(Object.fromEntries(tags.map(t => [t.name, t.color])))).catch(() => {})
  useEffect(() => { load() }, [])
  useLiveChanges(load)
  return colors
}

export function TagChip({ name, color, className = '', children, ...props }) {
  const hue = color || pick(name, Object.values(TAG_COLORS).slice(1))
  return (
    <span
      {...props}
      className={`inline-flex items-center min-w-0 h-5 px-1.5 rounded text-xs ${className}`}
      style={{ background: `color-mix(in srgb, ${hue} 24%, var(--bg-2))`, color: `color-mix(in srgb, ${hue} 45%, white)` }}
    >
      <span className="truncate">#{name}</span>
      {children}
    </span>
  )
}

export function Avatar({ name, className = 'w-[18px] h-[18px] text-[10px]' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex items-center justify-center shrink-0 rounded-full font-semibold leading-none text-surface-0 ${className}`}
      style={{ background: pick(name, ['#7FD3B0', '#C3A8FF', '#F2C14E', '#7FC4F5', '#F5A3C7']) }}
    >
      {[...name][0]?.toUpperCase()}
    </span>
  )
}

// Columns from 768px up. A narrow pane drops them one by one, so the title keeps its room.
const COL = {
  heat: 'md:hidden [@container(min-width:620px)]:block md:w-[72px] shrink-0',
  estimate: 'md:hidden [@container(min-width:710px)]:block md:w-[88px] shrink-0',
  due: 'md:w-[84px] shrink-0',
  tags: 'md:hidden [@container(min-width:540px)]:flex md:w-[92px] shrink-0',
  who: 'md:hidden [@container(min-width:440px)]:flex md:w-[72px] shrink-0',
}

/** `loaded` is null until the items are there; `failed` says why they are not. */
export default function ItemList({ list, items: loaded, failed, activeItemId, onSelectItem, onRefresh, onCompile, lists = [], persons = [] }) {
  const items = loaded || []
  const [newTitle, setNewTitle] = useState('')
  const [showCompleted, setShowCompleted] = useState(false)
  const [menu, setMenu] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const tagColors = useTagColors()

  async function addItem(e) {
    e.preventDefault()
    const title = newTitle.trim()
    if (!title || !list) return
    setNewTitle('')
    try {
      await api.createItem({ list_id: list.id, title })
    } catch (err) {
      setNewTitle(cur => cur || title)
      throw err
    }
    onRefresh()
  }

  async function toggle(item) {
    if (isDone(item)) await api.reopenItem(item.id)
    else await api.completeItem(item.id)
    onRefresh()
  }

  function confirmDelete(item) {
    setConfirm({
      title: `Delete "${item.title}"?`,
      message: 'Its subtasks will also be deleted.',
      danger: true,
      onConfirm: async () => {
        await api.history.offer(`Deleted “${item.title}”`, () => api.deleteItem(item.id))
        setConfirm(null)
        if (item.id === activeItemId) onSelectItem(null)
        onRefresh()
      },
    })
  }

  // Keyboard shortcuts when an item is active.
  useEffect(() => {
    function onKey(e) {
      if (!activeItemId) return
      // Ignore if focus is inside an editable element.
      const t = document.activeElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const item = items.find(i => i.id === activeItemId)
      if (!item) return
      if (e.key === 'F2') { e.preventDefault(); setEditingId(item.id) }
      else if (e.key === 'Delete') {
        e.preventDefault()
        confirmDelete(item)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        api.duplicateItem(item.id).then(onRefresh)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [activeItemId, items, onRefresh])

  if (!list) {
    return (
      <div className="flex-1 flex items-center justify-center p-4 text-ink-4">
        Pick a list on the left, or create one.
      </div>
    )
  }

  const open = items.filter(i => !isDone(i))
  const done = items.filter(isDone)
  const dueToday = open.filter(i => dueInfo(i.due_at)?.days === 0).length
  const menuItem = menu ? items.find(i => i.id === menu.id) : null

  function openMenu(e, id, at = { x: e.clientX, y: e.clientY }) {
    e.preventDefault(); e.stopPropagation()
    // On a small screen the details would take the place of the list, and Rename with it.
    if (window.innerWidth >= 768 && !isTouch()) onSelectItem(id)
    setMenu({ id, ...at })
  }

  const menuItems = menuItem ? [
    { label: 'Rename', icon: 'edit', hint: 'F2', onClick: () => setEditingId(menuItem.id) },
    {
      label: isDone(menuItem) ? 'Reopen' : 'Complete',
      icon: isDone(menuItem) ? 'undo' : 'check',
      onClick: () => toggle(menuItem),
    },
    { label: 'Duplicate', icon: 'duplicate', hint: 'Ctrl+D', onClick: async () => { await api.duplicateItem(menuItem.id); onRefresh() } },
    {
      label: 'Move to list', icon: 'folder',
      children: lists
        .filter(l => l.id !== menuItem.list_id)
        .map(l => ({
          label: l.name,
          icon: <EntityIcon kind="list" icon={l.icon} />,
          onClick: async () => { await api.updateItem(menuItem.id, { list_id: l.id }); onRefresh() },
        })),
    },
    {
      label: 'Assign to', icon: 'person',
      children: [
        {
          label: 'Unassigned',
          onClick: async () => { await api.updateItem(menuItem.id, { assigned_to: null }); onRefresh() },
        },
        { separator: true },
        ...persons.map(p => ({
          label: p.name,
          disabled: p.entity_id === menuItem.assigned_to,
          onClick: async () => { await api.updateItem(menuItem.id, { assigned_to: p.entity_id }); onRefresh() },
        })),
      ],
    },
    {
      label: 'Spiciness', icon: 'heat',
      children: [1, 2, 3, 4, 5].map(n => ({
        label: `${n}: ${STEPS[n - 1]}`,
        disabled: menuItem.spiciness === n,
        onClick: async () => { await api.updateItem(menuItem.id, { spiciness: n }); onRefresh() },
      })),
    },
    {
      label: 'Priority', icon: 'flag',
      children: PRIORITIES.map((label, priority) => ({
        label,
        disabled: menuItem.priority === priority,
        onClick: async () => { await api.updateItem(menuItem.id, { priority }); onRefresh() },
      })),
    },
    { separator: true },
    {
      label: 'Delete', icon: 'trash', danger: true, hint: 'Del',
      onClick: () => confirmDelete(menuItem),
    },
  ] : []

  function row(item) {
    const done = isDone(item)
    const estimate = estimateText(item)
    const due = dueInfo(item.due_at)
    const tags = item.tags || []
    const who = item.assigned_to && (persons.find(p => p.entity_id === item.assigned_to)?.name || item.assigned_to.replace('person.', ''))
    return (
      <li
        key={item.id}
        className={`long-press group flex items-center gap-1 pl-2 pr-1 max-md:px-1.5 md:min-h-9 min-h-12 md:rounded-md cursor-pointer ${
          item.id === activeItemId ? 'bg-sel' : 'md:hover:bg-surface-3'
        }`}
        onClick={() => onSelectItem(item.id)}
        onContextMenu={(e) => openMenu(e, item.id)}
      >
        <label className="flex items-center justify-center shrink-0 w-6 h-6 touch:w-11 touch:h-11 cursor-pointer" onClick={e => e.stopPropagation()}>
          <input
            type="checkbox"
            aria-label={`Done: ${item.title}`}
            checked={done}
            onChange={e => { e.stopPropagation(); toggle(item) }}
            className="touch:!w-5 touch:!h-5"
          />
        </label>
        {/* Phones: the other fields go under the title instead of squeezing it. */}
        <div className="flex-1 min-w-0 max-md:py-1.5 md:contents">
          <div className="flex items-center gap-2 md:flex-1 min-w-0 md:pr-2">
            {editingId === item.id ? (
              <InlineEditLabel
                value={item.title}
                editing
                onCommit={async (title) => { await api.updateItem(item.id, { title }); setEditingId(null); onRefresh() }}
                onCancel={() => setEditingId(null)}
                inputClassName="flex-1 min-w-0 -ml-1 px-1 bg-surface-3 rounded outline-none ring-1 ring-brand-cobalt-300 text-sm"
              />
            ) : (
              // Its click is the row's click.
              <button
                type="button"
                aria-pressed={item.id === activeItemId}
                title={item.title}
                className={`min-w-0 touch:min-h-0 text-left text-sm max-md:text-base max-md:leading-[22px] break-words md:truncate ${done ? 'line-through text-ink-4' : ''}`}
              >
                {item.title}
              </button>
            )}
            {item.priority === 3 && !done && (
              <span role="img" aria-label="High priority" title="High priority" className="shrink-0 text-brand-orange-300"><Icon name="flag" size={14} /></span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-3 tabular-nums whitespace-nowrap max-md:text-[15px] max-md:leading-6 max-md:[&>:empty]:hidden md:contents">
            <span className={COL.heat}>
              {!done && <span role="img" aria-label={`Spiciness ${item.spiciness}`} title={`Spiciness ${item.spiciness}: ${STEPS[item.spiciness - 1]}`}><Icon name={`heat-${item.spiciness}`} size={22} className="-mx-1" /></span>}
            </span>
            <span className={COL.estimate}>{estimate}</span>
            <span className={`${COL.due} ${done ? '' : dueColor(due?.days)}`} title={item.due_at?.slice(0, 16).replace('T', ' ')}>{due?.label}</span>
            <span className={`${COL.tags} flex flex-wrap md:flex-nowrap items-center gap-1 min-w-0 md:pr-2 max-md:shrink`} title={tags.map(t => `#${t}`).join(' ') || undefined}>
              {tags.map((t, i) => <TagChip key={t} name={t} color={tagColors[t]} className={i ? 'md:hidden' : ''} />)}
              {tags.length > 1 && <span className="max-md:hidden text-xs">+{tags.length - 1}</span>}
            </span>
          </div>
        </div>
        <span className={`${COL.who} flex items-center gap-1.5 min-w-0 text-ink-3`} title={who || undefined}>
          {who && <>
            <Avatar name={who} className="w-[18px] h-[18px] text-[10px] max-md:w-6 max-md:h-6 max-md:text-xs" />
            <span className="max-md:sr-only truncate">{who}</span>
          </>}
        </span>
        <button
          onClick={(e) => {
            const { left, bottom } = e.currentTarget.getBoundingClientRect() // Enter has no mouse position
            openMenu(e, item.id, { x: left, y: bottom + 4 })
          }}
          className="ib max-md:!w-9 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          title="Actions"
          aria-label="Actions"
        >
          <Icon name="more" />
        </button>
      </li>
    )
  }

  return (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-surface-2">
      <ViewHeader phone={!!onCompile}>
        {onCompile && (
          <button onClick={onCompile} className="btn" title="Turn a brain dump into items">
            <Icon name="compile" className="text-brand-orange-400" /> Compile
          </button>
        )}
      </ViewHeader>
      {loaded && <StatusItems>
        <span>{open.length} open</span>
        <span>{done.length} completed</span>
        {dueToday > 0 && <span>{dueToday} due today</span>}
      </StatusItems>}

      {/* Phones: at the bottom, by the thumb. */}
      <form
        onSubmit={addItem}
        className="shrink-0 flex items-center gap-2 max-md:order-last max-md:px-3 max-md:py-2 max-md:bg-surface-1 md:mx-3 md:px-3 md:rounded-md md:bg-surface-3 border border-transparent md:focus-within:border-brand-cobalt-300"
      >
        <Icon name="plus" className="max-md:hidden text-ink-3" />
        <input
          value={newTitle}
          onChange={e => setNewTitle(e.target.value)}
          aria-label="Add an item"
          placeholder="Add an item"
          className="flex-1 min-w-0 h-[34px] max-md:h-12 max-md:px-3.5 max-md:rounded-lg bg-surface-3 text-sm outline-none"
        />
        <button type="submit" aria-label="Add item" className="md:hidden shrink-0 inline-flex items-center justify-center w-12 h-12 rounded-lg bg-brand-cobalt text-white">
          <Icon name="plus" size={22} />
        </button>
      </form>

      <div className="flex-1 min-h-0 overflow-y-auto md:px-3 pb-6 max-md:pt-1">
        <div className="[container-type:inline-size]">
          {open.length > 0 && (
            <div aria-hidden="true" className="hidden md:flex items-center gap-1 h-8 mt-2 pl-2 pr-1 text-xs text-ink-4">
              <span className="flex-1 pl-7 touch:pl-12">Item</span>
              <span className={COL.heat}>Spiciness</span>
              <span className={COL.estimate}>Estimate</span>
              <span className={COL.due}>Due</span>
              <span className={COL.tags}>Tags</span>
              <span className={COL.who}>Assignee</span>
              <span className="shrink-0 w-7 touch:w-11" />
            </div>
          )}
          {open.length === 0 && (
            <p className="px-3 md:px-9 py-4 text-ink-4">{loaded ? 'Nothing here yet.' : failed ? `Could not load the list: ${failed}` : 'Loading…'}</p>
          )}
          <ul aria-label="Open items">{open.map(row)}</ul>
          {done.length > 0 && (
            <button
              onClick={() => setShowCompleted(v => !v)}
              aria-expanded={showCompleted}
              className="flex items-center gap-2 h-8 mt-3 pl-3 pr-2.5 rounded-md font-medium text-ink-3 md:hover:bg-surface-3 max-md:w-full max-md:h-11 max-md:mt-2 max-md:pl-5 max-md:gap-4 max-md:text-[15px]"
            >
              <Icon name={showCompleted ? 'chevron-down' : 'chevron-right'} />
              <span>Completed <span className="ml-1 font-normal text-ink-4">{done.length}</span></span>
            </button>
          )}
          {showCompleted && <ul aria-label="Completed items">{done.map(row)}</ul>}
        </div>
      </div>

      <ContextMenu
        open={!!menu}
        x={menu?.x || 0}
        y={menu?.y || 0}
        items={menuItems}
        onClose={() => setMenu(null)}
      />

      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        message={confirm?.message}
        confirmLabel={confirm?.danger ? 'Delete' : 'Confirm'}
        danger={confirm?.danger}
        onConfirm={confirm?.onConfirm}
        onCancel={() => setConfirm(null)}
      />
    </section>
  )
}
