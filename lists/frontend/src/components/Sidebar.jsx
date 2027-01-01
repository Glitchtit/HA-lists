import { useEffect, useState } from 'react'
import * as api from '../api'
import ContextMenu from './ContextMenu'
import ConfirmDialog, { ask } from './ConfirmDialog'
import InlineEditLabel from './InlineEditLabel'
import Icon, { EntityIcon } from './ui/Icon'
import { isTouch } from '../touch'

// What the sidebar can hold, in display order. `icons` are the presets besides the kind's own icon.
export const KINDS = {
  list: {
    label: 'List', create: api.createList, update: api.updateList, duplicate: api.duplicateList, remove: api.deleteList,
    icons: [['📁', 'Folder'], ['📝', 'Memo'], ['🛒', 'Shopping'], ['🏠', 'Home'], ['💼', 'Work'], ['🎯', 'Target'], ['🔧', 'Tools'], ['🌱', 'Plant'], ['🍽️', 'Food'], ['🎨', 'Art'], ['🏃', 'Sport']],
    warning: 'All items and subtasks in this list will also be deleted.',
  },
  note: {
    label: 'Note', create: api.createNote, update: api.updateNote, duplicate: api.duplicateNote, remove: api.deleteNote, canPin: true,
    icons: [['📓', 'Notebook'], ['📒', 'Ledger'], ['📕', 'Red book'], ['📗', 'Green book'], ['📘', 'Blue book'], ['📙', 'Orange book'], ['🗒️', 'Notepad'], ['🧠', 'Brain'], ['💡', 'Idea'], ['⭐', 'Star']],
    warning: 'Any wikilinks pointing at it will become unresolved.',
  },
  board: {
    label: 'Board', create: api.createBoard, update: api.updateBoard, duplicate: api.duplicateBoard, remove: api.deleteBoard, canPin: true,
    icons: [['🗺️', 'Map'], ['🧠', 'Brain'], ['🪐', 'Planet'], ['🧭', 'Compass'], ['🎛️', 'Controls'], ['📐', 'Set square'], ['🔗', 'Link'], ['✨', 'Sparkles'], ['🌌', 'Night sky'], ['🧱', 'Bricks']],
    warning: 'All cards and links on this board will also be deleted.',
  },
  table: {
    label: 'Table', create: api.createTable, update: api.updateTable, duplicate: api.duplicateTable, remove: api.deleteTable, canPin: true,
    icons: [['📊', 'Bar chart'], ['📈', 'Line chart'], ['💰', 'Money'], ['🧾', 'Receipt'], ['📅', 'Calendar'], ['🏷️', 'Label'], ['📦', 'Parcel'], ['🚗', 'Car'], ['🏠', 'Home'], ['🛒', 'Shopping'], ['⭐', 'Star']],
    warning: 'Everything in this table will also be deleted. Boards that show it keep an empty card.',
  },
}
const FOLDER_ICONS = [['📋', 'Clipboard'], ['📝', 'Memo'], ['🛒', 'Shopping'], ['🏠', 'Home'], ['💼', 'Work'], ['🎯', 'Target'], ['🔧', 'Tools'], ['🌱', 'Plant'], ['🍽️', 'Food'], ['🎨', 'Art'], ['🏃', 'Sport']]
// What the server gives new things; shown as the icon of the kind.
const DEFAULT_ICON = { folder: '📁', list: '📋', note: '📝', board: '🧩', table: '🧮' }
const nameField = (kind) => (kind === 'note' ? 'title' : 'name')

// Build a "Change icon" submenu: the preset choices plus a Custom… row that
// prompts for any emoji or symbol. `apply(icon)` persists the chosen glyph.
function buildIconChildren(kind, choices, apply) {
  return [
    { label: 'Default', icon: <EntityIcon kind={kind} />, onClick: () => apply(DEFAULT_ICON[kind]) },
    ...choices.map(([icon, label]) => ({ label, icon, onClick: () => apply(icon) })),
    { separator: true },
    {
      label: 'Custom…', icon: 'edit',
      onClick: async () => {
        const icon = (await ask({ title: 'Emoji or symbol to use as the icon', value: '', confirmLabel: 'Use' }))?.trim().slice(0, 8)
        if (icon) apply(icon)
      },
    },
  ]
}

export default function Sidebar({ className, collapsed, onCollapse, adding, setAdding, folders, lists, notes = [], boards = [], tables = [], openCounts = {}, activeEntity, onSelect, onRefresh, onNoteRenamed, onOpenSearch, onOpenDailyNote, chatOpen, onToggleChat, onOpenRandomNote, onOpenTemplatePicker, onOpenWorkspaces, onOpenCustomCSS, onOpenStats, onOpenCalendar, recent = [], showArchived = false, onToggleArchived }) {
  const [menu, setMenu] = useState(null)           // { kind, id, x, y }
  const [confirm, setConfirm] = useState(null)
  const [editing, setEditing] = useState(null)     // { kind, id }
  const [dragOver, setDragOver] = useState(null)   // folder id | 'unfiled' | null
  // Folder ids, plus 'pinned', 'recent' and 'unfiled'.
  const [collapsedFolders, setCollapsedFolders] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('lists_collapsed_folders') || '[]')) }
    catch { return new Set() }
  })

  function toggleFolderCollapse(folderId) {
    setCollapsedFolders(prev => {
      const next = new Set(prev)
      if (next.has(folderId)) next.delete(folderId); else next.add(folderId)
      try { localStorage.setItem('lists_collapsed_folders', JSON.stringify([...next])) } catch {}
      return next
    })
  }

  function startAdding(kind, at) {
    if (collapsedFolders.has(at)) toggleFolderCollapse(at)
    onCollapse(false) // the form is in the tree
    setAdding({ kind, at })
  }

  async function add(name) {
    const { kind, at } = adding
    if (kind === 'folder') {
      await api.createFolder({ name })
      setAdding(null)
      onRefresh()
      return
    }
    const created = await KINDS[kind].create({
      [nameField(kind)]: name,
      folder_id: typeof at === 'number' ? at : null,
    })
    setAdding(null)
    await onRefresh()
    onSelect && onSelect({ kind, id: created.id })
  }

  const rows = { list: lists, note: [...notes].sort(sortNotes), board: boards, table: tables }
  const contents = (folderId) => Object.entries(rows).flatMap(([kind, all]) =>
    all.filter((entity) => (entity.folder_id ?? null) === folderId).map((entity) => ({ kind, entity })))

  function openMenu(e, kind, id) {
    e.preventDefault(); e.stopPropagation()
    setMenu({ kind, id, x: e.clientX, y: e.clientY })
  }
  function closeMenu() { setMenu(null) }

  // For buttons: opens the menu below the button (in the ribbon beside it), or closes it when it is open.
  function toggleMenu(e, kind, id) {
    const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect()
    const at = e.currentTarget.closest('nav') ? { x: right + 8, y: top } : { x: left, y: bottom + 4 }
    setMenu((m) => (m?.button && m.kind === kind && m.id === id ? null : { kind, id, ...at, button: true }))
  }

  // Returns drag-over/drop props for a given target folder (null = Unfiled).
  function makeDrop(targetFolderId) {
    const key = targetFolderId ?? 'unfiled'
    return {
      isDragOver: dragOver === key,
      onDragOver(e) {
        if (!e.dataTransfer.types.includes('application/x-ha-lists-sidebar-item')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setDragOver(key)
      },
      onDragLeave(e) {
        if (e.currentTarget.contains(e.relatedTarget)) return
        setDragOver(null)
      },
      async onDrop(e) {
        e.preventDefault()
        setDragOver(null)
        let data
        try { data = JSON.parse(e.dataTransfer.getData('application/x-ha-lists-sidebar-item')) } catch { return }
        const { kind, id, folder_id: currentFolder } = data
        const target = targetFolderId ?? null
        if ((target ?? null) === (currentFolder ?? null)) return
        await KINDS[kind].update(id, { folder_id: target })
        onRefresh()
      },
    }
  }

  const pinned = Object.entries(rows).flatMap(([kind, all]) =>
    all.filter((entity) => KINDS[kind].canPin && entity.pinned && !entity.archived).map((entity) => ({ kind, entity })))
  pinned.sort((a, b) => String(nameOf(a)).localeCompare(String(nameOf(b))))

  const menuFolder = menu?.kind === 'folder' ? folders.find(f => f.id === menu.id) : null
  const menuRow = rows[menu?.kind]?.find(r => r.id === menu.id)

  function newItems(at) {
    return Object.entries(KINDS).map(([kind, k]) => ({
      label: k.label, icon: <EntityIcon kind={kind} />, onClick: () => startAdding(kind, at),
    }))
  }

  const topNewItems = [
    ...newItems('top'),
    { label: 'Note from template…', icon: 'template', onClick: onOpenTemplatePicker },
    { separator: true },
    { label: 'Folder', icon: 'folder', onClick: () => startAdding('folder', 'top') },
  ]

  const moreItems = [
    { label: 'Note graph', icon: 'graph', onClick: () => onSelect({ kind: 'graph' }) },
    { label: 'Daily notes calendar', icon: 'calendar-today', onClick: onOpenCalendar },
    { label: 'Random note', icon: 'dice', onClick: onOpenRandomNote },
    { label: 'Statistics', icon: 'stats', onClick: onOpenStats },
    { separator: true },
    { label: 'Workspaces', icon: 'workspaces', onClick: onOpenWorkspaces },
    { label: 'Custom CSS', icon: 'settings-css', onClick: onOpenCustomCSS },
    { label: showArchived ? 'Hide archived' : 'Show archived', icon: 'archive', onClick: onToggleArchived },
  ]

  const folderMenuItems = menuFolder ? [
    { label: 'Rename', icon: 'edit', hint: 'F2', onClick: () => setEditing({ kind: 'folder', id: menuFolder.id }) },
    { label: 'New', icon: 'plus', children: newItems(menuFolder.id) },
    {
      label: 'Change icon', icon: <EntityIcon kind="folder" icon={menuFolder.icon} />,
      children: buildIconChildren('folder', FOLDER_ICONS, async (ic) => { await api.updateFolder(menuFolder.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuFolder.folder_note_id ? 'Change folder note' : 'Set folder note', icon: 'note',
      children: (() => {
        const opts = []
        if (menuFolder.folder_note_id) {
          opts.push({
            label: 'Clear folder note', icon: 'close',
            onClick: async () => { await api.updateFolder(menuFolder.id, { folder_note_id: null }); onRefresh() },
          })
          opts.push({ separator: true })
        }
        const candidates = notes.filter((n) => !n.archived && n.folder_id === menuFolder.id)
        if (candidates.length === 0) {
          opts.push({ label: 'No notes in this folder', disabled: true })
        } else {
          candidates.forEach((n) => opts.push({
            label: n.title || 'Untitled',
            icon: <EntityIcon kind="note" icon={n.icon} />,
            disabled: n.id === menuFolder.folder_note_id,
            onClick: async () => { await api.updateFolder(menuFolder.id, { folder_note_id: n.id }); onRefresh() },
          }))
        }
        return opts
      })(),
    },
    { label: 'Duplicate', icon: 'duplicate', hint: 'Ctrl+D', onClick: async () => { await api.duplicateFolder(menuFolder.id); onRefresh() } },
    {
      label: menuFolder.archived ? 'Unarchive' : 'Archive', icon: 'archive',
      onClick: async () => { await api.updateFolder(menuFolder.id, { archived: !menuFolder.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: 'trash', danger: true, hint: 'Del',
      onClick: () => {
        const count = contents(menuFolder.id).length
        setConfirm({
          title: `Delete folder "${menuFolder.name}"?`,
          message: count > 0
            ? `This folder contains ${count} item${count > 1 ? 's' : ''}. They will be kept and moved to Unfiled.`
            : 'The folder is empty.',
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted folder “${menuFolder.name}”`, () => api.deleteFolder(menuFolder.id)); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  // The same menu for lists, notes, boards and tables.
  function rowMenuItems(kind, row) {
    const k = KINDS[kind]
    const name = row[nameField(kind)]
    const word = k.label.toLowerCase()
    const update = async (data) => { await k.update(row.id, data); onRefresh() }
    return [
      { label: 'Rename', icon: 'edit', hint: 'F2', onClick: () => setEditing({ kind, id: row.id }) },
      { label: 'Duplicate', icon: 'duplicate', hint: 'Ctrl+D', onClick: async () => { await k.duplicate(row.id); onRefresh() } },
      {
        label: 'Move to folder', icon: 'folder-open',
        children: [
          { label: 'Unfiled', onClick: () => update({ folder_id: null }) },
          { separator: true },
          ...folders.map(f => ({
            label: f.name,
            icon: <EntityIcon kind="folder" icon={f.icon} />,
            disabled: f.id === row.folder_id,
            onClick: () => update({ folder_id: f.id }),
          })),
        ],
      },
      { label: 'Change icon', icon: <EntityIcon kind={kind} icon={row.icon} />, children: buildIconChildren(kind, k.icons, (icon) => update({ icon })) },
      ...(k.canPin ? [{ label: row.pinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => update({ pinned: !row.pinned }) }] : []),
      { label: row.archived ? 'Unarchive' : 'Archive', icon: 'archive', onClick: () => update({ archived: !row.archived }) },
      { separator: true },
      {
        label: 'Delete', icon: 'trash', danger: true, hint: 'Del',
        onClick: () => setConfirm({
          title: `Delete ${word} "${name}"?`,
          message: k.warning,
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted ${word} “${name}”`, () => k.remove(row.id)); setConfirm(null); onRefresh() },
        }),
      },
    ]
  }

  const menuItems =
    menu?.kind === 'new' ? topNewItems :
    menu?.kind === 'add' ? newItems(menu.id) :
    menu?.kind === 'more' ? moreItems :
    menu?.kind === 'folder' ? folderMenuItems :
    menuRow ? rowMenuItems(menu.kind, menuRow) : []

  // F2, Del and Ctrl+D on a focused row run the menu action that shows the same hint.
  useEffect(() => {
    if (!menu?.run) return
    setMenu(null)
    menuItems.find((it) => it.hint === menu.run)?.onClick()
  }, [menu])

  function onRowKey(e) {
    const run = e.key === 'F2' ? 'F2' : e.key === 'Delete' ? 'Del' : (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' ? 'Ctrl+D' : null
    const row = run && !e.target.closest('input') && e.target.closest('[data-row]')
    if (!row) return
    e.preventDefault()
    e.stopPropagation() // the item list listens on the document for the same keys
    const [kind, id] = row.dataset.row.split('-')
    setMenu({ kind, id: Number(id), run })
  }

  const groupProps = {
    activeEntity, editing, setEditing, adding, setAdding, onAdd: add, openCounts,
    onSelect, onRefresh, onNoteRenamed, openMenu, toggleMenu,
  }

  // Both in the ribbon, and on phones above the tree.
  const today = (
    <button onClick={() => onOpenDailyNote()} aria-label="Today's note" title="Open today's daily note (Ctrl+Alt+T)" className="ib w-8 h-8">
      <Icon name="calendar-today" />
    </button>
  )
  const more = (
    <button
      onMouseDown={keepMenuOpen}
      onClick={(e) => toggleMenu(e, 'more')}
      aria-haspopup="menu"
      aria-expanded={menu?.kind === 'more'}
      aria-label="More"
      title="More"
      className="ib w-8 h-8"
    >
      <Icon name="more" />
    </button>
  )

  return (
    <>
      <nav aria-label="Tools" className="hidden md:flex shrink-0 w-11 flex-col items-center gap-1 pt-1 pb-2 bg-surface-0">
        <button
          onClick={() => onCollapse(!collapsed)}
          aria-label={collapsed ? 'Show sidebar' : 'Hide sidebar'}
          title={collapsed ? 'Show sidebar' : 'Hide sidebar'}
          className="ib w-8 h-8 mb-1.5"
        >
          <Icon name="sidebar-left" />
        </button>
        <button
          onMouseDown={keepMenuOpen}
          onClick={(e) => toggleMenu(e, 'new')}
          aria-haspopup="menu"
          aria-label="New"
          title="New"
          className="btn btn-primary w-8 h-8 p-0 touch:w-11"
        >
          <Icon name="plus" size={18} />
        </button>
        {collapsed && (
          <button onClick={onOpenSearch} aria-label="Search" title="Search (Ctrl+K)" className="ib w-8 h-8">
            <Icon name="search" />
          </button>
        )}
        <button onClick={onToggleChat} aria-pressed={chatOpen} aria-label="AI chat" title="Ask the AI to find, add or change things" className="ib w-8 h-8">
          <Icon name="chat" />
        </button>
        {today}
        <div className="flex-1" />
        {more}
      </nav>
      <aside
        aria-label="Folders"
        className={`${className} absolute top-14 bottom-0 left-0 z-40 md:static md:z-auto ${collapsed ? 'md:hidden' : 'md:flex'} md:w-60 md:max-w-none md:shrink-0 md:shadow-none flex-col bg-surface-1`}
        onKeyDown={onRowKey}
      >
        <div className="shrink-0 flex items-center gap-2 md:h-10 px-2 max-md:py-2">
          <button
            onClick={onOpenSearch}
            className="hidden md:flex flex-1 min-w-0 items-center gap-2 h-7 px-2 rounded-md text-ink-3 bg-surface-3 hover:bg-surface-4 hover:text-ink-1"
          >
            <Icon name="search" />
            <span className="flex-1 text-left">Search</span>
            <kbd className="touch:hidden font-sans text-xs">Ctrl K</kbd>
          </button>
          <button
            onMouseDown={keepMenuOpen}
            onClick={(e) => toggleMenu(e, 'new')}
            aria-haspopup="menu"
            className="md:hidden btn btn-primary flex-1"
          >
            <Icon name="plus" /> New
          </button>
          <div className="md:hidden flex gap-1">{today}{more}</div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2 pb-6">
          {adding?.at === 'top' && <AddForm kind={adding.kind} onAdd={add} onCancel={() => setAdding(null)} />}

          {[['pinned', 'Pinned', pinned], ['recent', 'Recent', recent.slice(0, 3)]].map(([key, label, links]) => links.length > 0 && (
            <div key={key} className="mb-3">
              <button
                onClick={() => toggleFolderCollapse(key)}
                aria-expanded={!collapsedFolders.has(key)}
                className={`${ROW} w-full gap-2 pl-1 pr-2 text-ink-3 hover:bg-surface-3`}
              >
                <Chevron collapsed={collapsedFolders.has(key)} />
                {label}
              </button>
              {!collapsedFolders.has(key) && links.map((l) => (
                <button
                  key={`${l.kind}-${l.entity.id}`}
                  onClick={() => onSelect({ kind: l.kind, id: l.entity.id })}
                  title={nameOf(l)}
                  className={`${ROW} w-full gap-2 pl-7 pr-2 text-left text-ink-2 hover:bg-surface-3 hover:text-ink-1`}
                >
                  <EntityIcon kind={l.kind} icon={l.entity.icon} />
                  <span className="truncate">{nameOf(l)}</span>
                </button>
              ))}
            </div>
          ))}

          {folders.map((folder) => (
            <FolderSection
              key={folder.id}
              folder={folder}
              contents={contents(folder.id)}
              collapsed={collapsedFolders.has(folder.id)}
              onToggleCollapse={() => toggleFolderCollapse(folder.id)}
              {...groupProps}
              {...makeDrop(folder.id)}
            />
          ))}
          <FolderSection
            folder={null}
            contents={contents(null)}
            collapsed={collapsedFolders.has('unfiled')}
            onToggleCollapse={() => toggleFolderCollapse('unfiled')}
            {...groupProps}
            {...makeDrop(null)}
          />
        </div>

        <ContextMenu
          open={!!menu && !menu.run}
          x={menu?.x || 0}
          y={menu?.y || 0}
          items={menuItems}
          onClose={closeMenu}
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
      </aside>
    </>
  )
}

const nameOf = ({ kind, entity }) => entity[nameField(kind)] || `Untitled${kind === 'note' ? ' note' : ''}`
const sortNotes = (a, b) =>
  (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
  (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
  String(a.title || '').localeCompare(String(b.title || ''))

// The menu closes on any outside mousedown; without this, the click that
// follows on its own button would open it again.
const keepMenuOpen = (e) => e.stopPropagation()

const ROW = 'relative flex items-center min-h-7 touch:min-h-11 rounded-md text-[13px] touch:text-[15px]'
const RENAME_INPUT = 'flex-1 min-w-0 px-1 bg-surface-3 text-ink-1 rounded outline-none ring-1 ring-brand-cobalt-300 text-[13px]'
// Quiet until the row is pointed at; always visible on touch screens.
const ROW_BUTTON = 'inline-flex items-center justify-center shrink-0 w-6 h-6 touch:w-11 touch:h-11 overflow-hidden rounded text-ink-3 hover:bg-surface-4 hover:text-ink-1 [@media(hover:hover)]:w-0 group-hover:w-6 focus-visible:w-6'

function Chevron({ collapsed }) {
  return <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} className="text-ink-4" />
}

function AddForm({ kind, onAdd, onCancel }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const label = `${KINDS[kind]?.label || 'Folder'} name`
  async function submit(e) {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy(true)
    try { await onAdd(name.trim()) } finally { setBusy(false) }
  }
  return (
    <form
      onSubmit={submit}
      className="relative my-1 flex gap-1"
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }}
        onBlur={() => { if (!name.trim()) onCancel() }}
        placeholder={label}
        aria-label={label}
        className="field flex-1 min-w-0"
      />
      <button className="btn btn-primary">Add</button>
    </form>
  )
}

// One folder with its contents. `folder` is null for Unfiled.
function FolderSection({
  folder, contents, collapsed, onToggleCollapse,
  activeEntity, editing, setEditing, adding, setAdding, onAdd, openCounts,
  onSelect, onRefresh, onNoteRenamed, openMenu, toggleMenu,
  isDragOver, onDragOver, onDragLeave, onDrop,
}) {
  const at = folder ? folder.id : 'unfiled'
  const name = folder ? folder.name : 'Unfiled'
  const isEditing = !!folder && editing?.kind === 'folder' && editing.id === folder.id
  return (
    <section
      className={`rounded-md ${isDragOver ? 'bg-sel' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        className={`long-press group ${ROW} pr-1 font-medium hover:bg-surface-3 ${folder && !folder.archived ? 'text-ink-1' : 'text-ink-3'}`}
        title={folder?.archived ? 'Archived' : undefined}
        data-row={folder ? `folder-${folder.id}` : undefined}
        onContextMenu={folder ? (e) => openMenu(e, 'folder', folder.id) : undefined}
      >
        {isEditing ? (
          <span className="flex-1 min-w-0 flex items-center gap-2 pl-7">
            <EntityIcon kind="folder" icon={folder.icon} />
            <InlineEditLabel
              value={folder.name}
              editing
              onCommit={async (value) => { await api.updateFolder(folder.id, { name: value }); setEditing(null); onRefresh() }}
              onCancel={() => setEditing(null)}
              inputClassName={RENAME_INPUT}
            />
          </span>
        ) : (
          <>
            <button
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${name}`}
              className={`self-stretch flex items-center gap-2 pl-1 ${folder?.folder_note_id ? 'pr-2' : 'flex-1 min-w-0'}`}
            >
              <Chevron collapsed={collapsed} />
              {folder && <EntityIcon kind="folder" icon={folder.icon} className="text-ink-3" />}
              {!folder?.folder_note_id && <span className="truncate">{name}</span>}
            </button>
            {folder?.folder_note_id && (
              <button
                onClick={() => onSelect({ kind: 'note', id: folder.folder_note_id })}
                className="flex-1 min-w-0 truncate text-left underline decoration-dotted decoration-ink-4 underline-offset-2"
                title="Open folder note"
              >
                {folder.name}
              </button>
            )}
          </>
        )}
        {collapsed && contents.length > 0 && (
          <span className="px-1 text-xs font-normal text-ink-4 tabular-nums" title={`${contents.length} inside`}>{contents.length}</span>
        )}
        {folder && (
          <button
            onMouseDown={keepMenuOpen}
            onClick={(e) => toggleMenu(e, 'folder', folder.id)}
            className={ROW_BUTTON}
            aria-haspopup="menu"
            aria-label={`Options for ${name}`}
            title="Options"
          >
            <Icon name="more" />
          </button>
        )}
        <button
          onMouseDown={keepMenuOpen}
          onClick={(e) => toggleMenu(e, 'add', at)}
          className={ROW_BUTTON}
          aria-haspopup="menu"
          aria-label={`Add to ${name}`}
          title={`Add to ${name}`}
        >
          <Icon name="plus" />
        </button>
      </div>
      {!collapsed && (
        <div className="relative">
          <span aria-hidden="true" className="absolute left-3 inset-y-0 w-px bg-surface-4" />
          {adding?.at === at && <div className="pl-7"><AddForm kind={adding.kind} onAdd={onAdd} onCancel={() => setAdding(null)} /></div>}
          {contents.length === 0 && adding?.at !== at && <div className="pl-7 py-1 text-xs text-ink-4">Empty</div>}
          {contents.map(({ kind, entity }) => (
            <EntityRow
              key={`${kind}-${entity.id}`}
              kind={kind}
              entity={entity}
              openCount={kind === 'list' ? openCounts[entity.id] : 0}
              active={activeEntity?.kind === kind && activeEntity.id === entity.id}
              onClick={() => onSelect({ kind, id: entity.id })}
              onContextMenu={(e) => openMenu(e, kind, entity.id)}
              onOptions={(e) => toggleMenu(e, kind, entity.id)}
              editing={editing?.kind === kind && editing.id === entity.id}
              onCommitRename={async (value) => {
                await KINDS[kind].update(entity.id, { [nameField(kind)]: value })
                setEditing(null)
                onRefresh()
                if (kind === 'note') onNoteRenamed?.()
              }}
              onCancelRename={() => setEditing(null)}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function EntityRow({ kind, entity, openCount, active, onClick, onContextMenu, onOptions, editing, onCommitRename, onCancelRename }) {
  const name = entity[nameField(kind)]
  const onDragStart = (e) => {
    const boardPayload = JSON.stringify({
      kind,
      item: {
        id: entity.id,
        [nameField(kind)]: name,
        // Boards draw the card from these until the next reload.
        ...(kind === 'board' || kind === 'table' ? { icon: entity.icon, color: entity.color, updated_at: entity.updated_at } : {}),
      },
    })
    e.dataTransfer.setData('application/x-ha-lists-sidebar-item', JSON.stringify({ kind, id: entity.id, folder_id: entity.folder_id ?? null }))
    e.dataTransfer.setData('application/x-ha-lists-board-node', boardPayload)
    e.dataTransfer.setData('text/plain', boardPayload)
    e.dataTransfer.effectAllowed = 'copyMove'
  }
  return (
    <div
      data-row={`${kind}-${entity.id}`}
      onContextMenu={onContextMenu}
      draggable={!editing && !isTouch()} // a touch drag would get in the way of the long press
      onDragStart={onDragStart}
      className={`long-press group ${ROW} pr-1 ${
        active ? 'bg-sel text-white font-medium' : `hover:bg-surface-3 hover:text-ink-1 ${entity.archived ? 'text-ink-4' : 'text-ink-2'}`
      }`}
      title={entity.archived ? `${name} (archived)` : name}
    >
      {editing ? (
        <span className="flex-1 min-w-0 flex items-center gap-2 pl-7">
          <EntityIcon kind={kind} icon={entity.icon} />
          <InlineEditLabel value={name} editing onCommit={onCommitRename} onCancel={onCancelRename} inputClassName={RENAME_INPUT} />
        </span>
      ) : (
        // Not a <button>: Firefox cannot start a drag from inside one.
        <span
          role="button"
          tabIndex={0}
          aria-current={active ? 'page' : undefined}
          onClick={onClick}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } }}
          className="flex-1 min-w-0 flex items-center gap-2 pl-7 min-h-7 touch:min-h-11 cursor-pointer"
        >
          <EntityIcon kind={kind} icon={entity.icon} />
          <span className="truncate">{name || 'Untitled'}</span>
        </span>
      )}
      {entity.archived && <Icon name="archive" size={14} className="mx-1 text-ink-4" />}
      {openCount > 0 && <span aria-label={`${openCount} open`} title={`${openCount} open`} className={`px-1 text-xs font-normal tabular-nums ${active ? 'text-ink-1' : 'text-ink-4'}`}>{openCount}</span>}
      {!editing && (
        <button
          onMouseDown={keepMenuOpen}
          onClick={onOptions}
          className={ROW_BUTTON}
          aria-haspopup="menu"
          aria-label={`Options for ${name || 'Untitled'}`}
          title="Options"
        >
          <Icon name="more" />
        </button>
      )}
    </div>
  )
}
