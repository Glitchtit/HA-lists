import { useEffect, useState } from 'react'
import * as api from '../api'
import ContextMenu from './ContextMenu'
import ConfirmDialog from './ConfirmDialog'
import InlineEditLabel from './InlineEditLabel'
import { isTouch } from '../touch'

const ICON_CHOICES = ['📁', '📋', '📝', '🛒', '🏠', '💼', '🎯', '🔧', '🌱', '🍽️', '🎨', '🏃']
const NOTE_ICON_CHOICES = ['📝', '📓', '📒', '📕', '📗', '📘', '📙', '🗒️', '📄', '🧠', '💡', '⭐']
const TABLE_ICON_CHOICES = ['🧮', '📊', '📈', '💰', '🧾', '📅', '🏷️', '📦', '🚗', '🏠', '🛒', '⭐']
const BOARD_ICON_CHOICES = ['🧩', '🗺️', '🧠', '🪐', '🧭', '🎛️', '📐', '🗂️', '🔗', '✨', '🌌', '🧱']

// What the sidebar can hold, in display order.
const KINDS = {
  list: { label: 'List', icon: '📋', create: api.createList, update: api.updateList },
  note: { label: 'Note', icon: '📝', create: api.createNote, update: api.updateNote },
  board: { label: 'Board', icon: '🧩', create: api.createBoard, update: api.updateBoard },
  table: { label: 'Table', icon: '🧮', create: api.createTable, update: api.updateTable },
}
const nameField = (kind) => (kind === 'note' ? 'title' : 'name')

// Build a "Change icon" submenu: the preset choices plus a Custom… row that
// prompts for any emoji or symbol. `apply(icon)` persists the chosen glyph.
function buildIconChildren(choices, apply) {
  return [
    ...choices.map(ic => ({ label: ic, onClick: () => apply(ic) })),
    { separator: true },
    {
      label: 'Custom…', icon: '⌨️',
      onClick: () => {
        // eslint-disable-next-line no-alert
        const v = window.prompt('Enter an emoji or symbol to use as the icon')
        if (v == null) return
        const icon = v.trim().slice(0, 8)
        if (icon) apply(icon)
      },
    },
  ]
}

export default function Sidebar({ className, folders, lists, notes = [], boards = [], tables = [], activeEntity, onSelect, onRefresh, onNoteRenamed, onOpenSearch, onOpenDailyNote, chatOpen, onToggleChat, onOpenRandomNote, onOpenTemplatePicker, onOpenWorkspaces, onOpenCustomCSS, onOpenStats, onOpenCalendar, recent = [], showArchived = false, onToggleArchived }) {
  // Where the add form is and what it makes: { kind, at } with `at` 'top',
  // 'unfiled' or a folder id.
  const [adding, setAdding] = useState(null)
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

  const listsByFolder = {}
  const looseLists = []
  for (const l of lists) {
    if (l.folder_id == null) looseLists.push(l)
    else (listsByFolder[l.folder_id] ||= []).push(l)
  }

  const notesByFolder = {}
  const looseNotes = []
  const sortNotes = (a, b) =>
    (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) ||
    (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
    String(a.title || '').localeCompare(String(b.title || ''))
  for (const n of notes) {
    if (n.folder_id == null) looseNotes.push(n)
    else (notesByFolder[n.folder_id] ||= []).push(n)
  }
  looseNotes.sort(sortNotes)
  for (const k of Object.keys(notesByFolder)) notesByFolder[k].sort(sortNotes)

  const boardsByFolder = {}
  const looseBoards = []
  for (const b of boards) {
    if (b.folder_id == null) looseBoards.push(b)
    else (boardsByFolder[b.folder_id] ||= []).push(b)
  }

  const tablesByFolder = {}
  const looseTables = []
  for (const t of tables) {
    if (t.folder_id == null) looseTables.push(t)
    else (tablesByFolder[t.folder_id] ||= []).push(t)
  }

  function openMenu(e, kind, id) {
    e.preventDefault(); e.stopPropagation()
    setMenu({ kind, id, x: e.clientX, y: e.clientY })
  }
  function closeMenu() { setMenu(null) }

  // For buttons: opens the menu below the button, or closes it when it is open.
  function toggleMenu(e, kind, id) {
    const { left, bottom } = e.currentTarget.getBoundingClientRect()
    setMenu((m) => (m?.button && m.kind === kind && m.id === id ? null : { kind, id, x: left, y: bottom + 4, button: true }))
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


  const pinned = []
  for (const n of notes) {
    if (!n.archived && n.pinned) pinned.push({ kind: 'note', id: n.id, title: n.title || 'Untitled note', icon: n.icon || '📄' })
  }
  for (const b of boards) {
    if (!b.archived && b.pinned) pinned.push({ kind: 'board', id: b.id, title: b.name, icon: b.icon || '🗂️' })
  }
  for (const t of tables) {
    if (!t.archived && t.pinned) pinned.push({ kind: 'table', id: t.id, title: t.name, icon: t.icon || '🧮' })
  }
  pinned.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))

  const recentResolved = recent.map((r) => {
    if (r.kind === 'list') {
      const l = lists.find(x => x.id === r.id && !x.archived)
      return l ? { ...r, title: l.name, icon: l.icon || '📋' } : null
    }
    if (r.kind === 'note') {
      const n = notes.find(x => x.id === r.id && !x.archived)
      return n ? { ...r, title: n.title || 'Untitled note', icon: n.icon || '📄' } : null
    }
    if (r.kind === 'board') {
      const b = boards.find(x => x.id === r.id && !x.archived)
      return b ? { ...r, title: b.name, icon: b.icon || '🗂️' } : null
    }
    if (r.kind === 'table') {
      const t = tables.find(x => x.id === r.id && !x.archived)
      return t ? { ...r, title: t.name, icon: t.icon || '🧮' } : null
    }
    return null
  }).filter(Boolean).slice(0, 3)

  const menuFolder = menu?.kind === 'folder' ? folders.find(f => f.id === menu.id) : null
  const menuList = menu?.kind === 'list' ? lists.find(l => l.id === menu.id) : null
  const menuNote = menu?.kind === 'note' ? notes.find(n => n.id === menu.id) : null
  const menuBoard = menu?.kind === 'board' ? boards.find(b => b.id === menu.id) : null
  const menuTable = menu?.kind === 'table' ? tables.find(t => t.id === menu.id) : null

  function newItems(at) {
    return Object.entries(KINDS).map(([kind, k]) => ({
      label: k.label, icon: k.icon, onClick: () => startAdding(kind, at),
    }))
  }

  const topNewItems = [
    ...newItems('top'),
    { label: 'Note from template…', icon: '📄', onClick: onOpenTemplatePicker },
    { separator: true },
    { label: 'Folder', icon: '📁', onClick: () => startAdding('folder', 'top') },
  ]

  const moreItems = [
    { label: 'Note graph', icon: '🕸️', onClick: () => onSelect({ kind: 'graph' }) },
    { label: 'Daily notes calendar', icon: '🗓️', onClick: onOpenCalendar },
    { label: 'Random note', icon: '🎲', onClick: onOpenRandomNote },
    { label: 'Statistics', icon: '📊', onClick: onOpenStats },
    { separator: true },
    { label: 'Workspaces', icon: '💼', onClick: onOpenWorkspaces },
    { label: 'Custom CSS', icon: '🎨', onClick: onOpenCustomCSS },
    { label: showArchived ? 'Hide archived' : 'Show archived', icon: '🗄️', onClick: onToggleArchived },
  ]

  const folderMenuItems = menuFolder ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'folder', id: menuFolder.id }) },
    { label: 'New', icon: '➕', children: newItems(menuFolder.id) },
    {
      label: 'Change icon', icon: '🎨',
      children: buildIconChildren(ICON_CHOICES, async (ic) => { await api.updateFolder(menuFolder.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuFolder.folder_note_id ? 'Change folder note' : 'Set folder note', icon: '📄',
      children: (() => {
        const opts = []
        if (menuFolder.folder_note_id) {
          opts.push({
            label: '✕ Clear folder note',
            onClick: async () => { await api.updateFolder(menuFolder.id, { folder_note_id: null }); onRefresh() },
          })
          opts.push({ separator: true })
        }
        const candidates = notes.filter((n) => !n.archived && n.folder_id === menuFolder.id)
        if (candidates.length === 0) {
          opts.push({ label: '— No notes in this folder —', disabled: true })
        } else {
          candidates.forEach((n) => opts.push({
            label: `${n.icon || '📄'} ${n.title || 'Untitled'}`,
            disabled: n.id === menuFolder.folder_note_id,
            onClick: async () => { await api.updateFolder(menuFolder.id, { folder_note_id: n.id }); onRefresh() },
          }))
        }
        return opts
      })(),
    },
    { label: 'Duplicate', icon: '📑', hint: 'Ctrl+D', onClick: async () => { await api.duplicateFolder(menuFolder.id); onRefresh() } },
    {
      label: menuFolder.archived ? 'Unarchive' : 'Archive', icon: '🗄️',
      onClick: async () => { await api.updateFolder(menuFolder.id, { archived: !menuFolder.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: '🗑️', danger: true, hint: 'Del',
      onClick: () => {
        const count = (listsByFolder[menuFolder.id] || []).length + (notesByFolder[menuFolder.id] || []).length + (boardsByFolder[menuFolder.id] || []).length + (tablesByFolder[menuFolder.id] || []).length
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

  const listMenuItems = menuList ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'list', id: menuList.id }) },
    { label: 'Duplicate', icon: '📑', hint: 'Ctrl+D', onClick: async () => { await api.duplicateList(menuList.id); onRefresh() } },
    {
      label: 'Move to folder', icon: '📂',
      children: [
        {
          label: '— Unfiled —',
          onClick: async () => { await api.updateList(menuList.id, { folder_id: null }); onRefresh() },
        },
        { separator: true },
        ...folders.map(f => ({
          label: `${f.icon || '📁'} ${f.name}`,
          disabled: f.id === menuList.folder_id,
          onClick: async () => { await api.updateList(menuList.id, { folder_id: f.id }); onRefresh() },
        })),
      ],
    },
    {
      label: 'Change icon', icon: '🎨',
      children: buildIconChildren(ICON_CHOICES, async (ic) => { await api.updateList(menuList.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuList.archived ? 'Unarchive' : 'Archive', icon: '🗄️',
      onClick: async () => { await api.updateList(menuList.id, { archived: !menuList.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: '🗑️', danger: true, hint: 'Del',
      onClick: () => {
        setConfirm({
          title: `Delete list "${menuList.name}"?`,
          message: 'All items and subtasks in this list will also be deleted.',
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted list “${menuList.name}”`, () => api.deleteList(menuList.id)); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  const noteMenuItems = menuNote ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'note', id: menuNote.id }) },
    { label: 'Duplicate', icon: '📑', hint: 'Ctrl+D', onClick: async () => { await api.duplicateNote(menuNote.id); onRefresh() } },
    {
      label: 'Move to folder', icon: '📂',
      children: [
        {
          label: '— Unfiled —',
          onClick: async () => { await api.updateNote(menuNote.id, { folder_id: null }); onRefresh() },
        },
        { separator: true },
        ...folders.map(f => ({
          label: `${f.icon || '📁'} ${f.name}`,
          disabled: f.id === menuNote.folder_id,
          onClick: async () => { await api.updateNote(menuNote.id, { folder_id: f.id }); onRefresh() },
        })),
      ],
    },
    {
      label: 'Change icon', icon: '🎨',
      children: buildIconChildren(NOTE_ICON_CHOICES, async (ic) => { await api.updateNote(menuNote.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuNote.pinned ? 'Unpin' : 'Pin', icon: '📌',
      onClick: async () => { await api.updateNote(menuNote.id, { pinned: !menuNote.pinned }); onRefresh() },
    },
    {
      label: menuNote.archived ? 'Unarchive' : 'Archive', icon: '🗄️',
      onClick: async () => { await api.updateNote(menuNote.id, { archived: !menuNote.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: '🗑️', danger: true, hint: 'Del',
      onClick: () => {
        setConfirm({
          title: `Delete note "${menuNote.title}"?`,
          message: 'Any wikilinks pointing at it will become unresolved.',
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted note “${menuNote.title}”`, () => api.deleteNote(menuNote.id)); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  const boardMenuItems = menuBoard ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'board', id: menuBoard.id }) },
    { label: 'Duplicate', icon: '📑', hint: 'Ctrl+D', onClick: async () => { await api.duplicateBoard(menuBoard.id); onRefresh() } },
    {
      label: 'Move to folder', icon: '📂',
      children: [
        {
          label: '— Unfiled —',
          onClick: async () => { await api.updateBoard(menuBoard.id, { folder_id: null }); onRefresh() },
        },
        { separator: true },
        ...folders.map(f => ({
          label: `${f.icon || '📁'} ${f.name}`,
          disabled: f.id === menuBoard.folder_id,
          onClick: async () => { await api.updateBoard(menuBoard.id, { folder_id: f.id }); onRefresh() },
        })),
      ],
    },
    {
      label: 'Change icon', icon: '🎨',
      children: buildIconChildren(BOARD_ICON_CHOICES, async (ic) => { await api.updateBoard(menuBoard.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuBoard.pinned ? 'Unpin' : 'Pin', icon: '📌',
      onClick: async () => { await api.updateBoard(menuBoard.id, { pinned: !menuBoard.pinned }); onRefresh() },
    },
    {
      label: menuBoard.archived ? 'Unarchive' : 'Archive', icon: '🗄️',
      onClick: async () => { await api.updateBoard(menuBoard.id, { archived: !menuBoard.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: '🗑️', danger: true, hint: 'Del',
      onClick: () => {
        setConfirm({
          title: `Delete board "${menuBoard.name}"?`,
          message: 'All cards and links on this board will also be deleted.',
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted board “${menuBoard.name}”`, () => api.deleteBoard(menuBoard.id)); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  const tableMenuItems = menuTable ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'table', id: menuTable.id }) },
    { label: 'Duplicate', icon: '📑', hint: 'Ctrl+D', onClick: async () => { await api.duplicateTable(menuTable.id); onRefresh() } },
    {
      label: 'Move to folder', icon: '📂',
      children: [
        {
          label: '— Unfiled —',
          onClick: async () => { await api.updateTable(menuTable.id, { folder_id: null }); onRefresh() },
        },
        { separator: true },
        ...folders.map(f => ({
          label: `${f.icon || '📁'} ${f.name}`,
          disabled: f.id === menuTable.folder_id,
          onClick: async () => { await api.updateTable(menuTable.id, { folder_id: f.id }); onRefresh() },
        })),
      ],
    },
    {
      label: 'Change icon', icon: '🎨',
      children: buildIconChildren(TABLE_ICON_CHOICES, async (ic) => { await api.updateTable(menuTable.id, { icon: ic }); onRefresh() }),
    },
    {
      label: menuTable.pinned ? 'Unpin' : 'Pin', icon: '📌',
      onClick: async () => { await api.updateTable(menuTable.id, { pinned: !menuTable.pinned }); onRefresh() },
    },
    {
      label: menuTable.archived ? 'Unarchive' : 'Archive', icon: '🗄️',
      onClick: async () => { await api.updateTable(menuTable.id, { archived: !menuTable.archived }); onRefresh() },
    },
    { separator: true },
    {
      label: 'Delete', icon: '🗑️', danger: true, hint: 'Del',
      onClick: () => {
        setConfirm({
          title: `Delete table "${menuTable.name}"?`,
          message: 'Everything in this table will also be deleted. Boards that show it keep an empty card.',
          danger: true,
          onConfirm: async () => { await api.history.offer(`Deleted table “${menuTable.name}”`, () => api.deleteTable(menuTable.id)); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  const menuItems =
    menu?.kind === 'new' ? topNewItems :
    menu?.kind === 'add' ? newItems(menu.id) :
    menu?.kind === 'more' ? moreItems :
    menu?.kind === 'folder' ? folderMenuItems :
    menu?.kind === 'note' ? noteMenuItems :
    menu?.kind === 'board' ? boardMenuItems :
    menu?.kind === 'table' ? tableMenuItems :
    listMenuItems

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
    activeEntity, editing, setEditing, adding, setAdding, onAdd: add,
    onSelect, onRefresh, onNoteRenamed, openMenu, toggleMenu,
  }
  const contents = (folderId) => [
    ...(folderId === null ? looseLists : listsByFolder[folderId] || []).map((entity) => ({ kind: 'list', entity })),
    ...(folderId === null ? looseNotes : notesByFolder[folderId] || []).map((entity) => ({ kind: 'note', entity })),
    ...(folderId === null ? looseBoards : boardsByFolder[folderId] || []).map((entity) => ({ kind: 'board', entity })),
    ...(folderId === null ? looseTables : tablesByFolder[folderId] || []).map((entity) => ({ kind: 'table', entity })),
  ]

  return (
    <aside className={`${className} absolute top-12 bottom-0 left-0 z-40 md:static md:z-auto md:block md:w-64 md:max-w-none md:shadow-none bg-surface-2 border-r border-line-1 p-3 overflow-y-auto`} onKeyDown={onRowKey}>
      <div className="flex gap-2 mb-2">
        <button
          onClick={onOpenSearch}
          className="hidden md:flex flex-1 min-w-0 items-center gap-2 px-2 py-1.5 text-sm text-ink-3 bg-surface-1 border border-line-1 rounded-lg hover:text-ink-1"
        >
          <span>🔍</span>
          <span className="flex-1 text-left">Search</span>
          <kbd className="touch:hidden text-[10px] text-ink-4 font-mono">Ctrl K</kbd>
        </button>
        <button
          onMouseDown={keepMenuOpen}
          onClick={(e) => toggleMenu(e, 'new')}
          aria-haspopup="menu"
          className="flex-1 md:flex-none shrink-0 px-3 py-1.5 touch:min-h-11 text-sm font-medium bg-brand-cobalt text-white rounded-lg hover:bg-brand-cobalt-400"
        >
          + New
        </button>
      </div>
      {adding?.at === 'top' && <AddForm kind={adding.kind} onAdd={add} onCancel={() => setAdding(null)} />}

      <button
        onClick={onToggleChat}
        aria-pressed={chatOpen}
        className={`w-full flex items-center gap-2 px-2 py-1.5 touch:min-h-11 text-sm rounded-lg hover:bg-surface-3 hover:text-ink-1 ${chatOpen ? 'bg-surface-3 text-ink-1' : 'text-ink-2'}`}
        title="Ask the AI to find, add or change things"
      >
        <span>✨</span>
        <span>AI chat</span>
      </button>
      <div className="flex gap-1 mb-3">
        <button
          onClick={() => onOpenDailyNote()}
          className="flex-1 flex items-center gap-2 px-2 py-1.5 touch:min-h-11 text-sm text-ink-2 rounded-lg hover:bg-surface-3 hover:text-ink-1"
          title="Open today's daily note (Ctrl+Alt+T)"
        >
          <span>📅</span>
          <span>Today's note</span>
        </button>
        <button
          onMouseDown={keepMenuOpen}
          onClick={(e) => toggleMenu(e, 'more')}
          aria-haspopup="menu"
          className="px-2 py-1.5 text-sm text-ink-3 rounded-lg hover:bg-surface-3 hover:text-ink-1"
        >
          More ▾
        </button>
      </div>

      {[['pinned', 'Pinned', pinned], ['recent', 'Recent', recentResolved]].map(([key, label, links]) => links.length > 0 && (
        <div key={key} className="mb-3">
          <button
            onClick={() => toggleFolderCollapse(key)}
            aria-expanded={!collapsedFolders.has(key)}
            className="flex items-center gap-1 px-1 py-1 text-xs font-medium text-ink-4 hover:text-ink-2"
          >
            <Chevron collapsed={collapsedFolders.has(key)} />
            {label}
          </button>
          {!collapsedFolders.has(key) && links.map((l) => (
            <button
              key={`${l.kind}-${l.id}`}
              onClick={() => onSelect({ kind: l.kind, id: l.id })}
              title={l.title}
              className="w-full flex items-center gap-2 pl-5 pr-2 py-1 touch:min-h-11 text-sm text-ink-3 rounded-lg hover:bg-surface-3 hover:text-ink-1"
            >
              <span className="shrink-0">{l.icon}</span>
              <span className="truncate">{l.title}</span>
            </button>
          ))}
        </div>
      ))}

      <div className="pt-3 border-t border-line-1">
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
  )
}

// The menu closes on any outside mousedown; without this, the click that
// follows on its own button would open it again.
const keepMenuOpen = (e) => e.stopPropagation()

const RENAME_INPUT = 'flex-1 min-w-0 px-1 py-0 bg-surface-3 text-ink-1 border border-brand-cobalt rounded outline-none text-sm'
// Quiet until the row is pointed at; always visible on touch screens.
const ROW_BUTTON = 'shrink-0 w-6 h-6 touch:w-11 touch:h-11 overflow-hidden rounded hover:bg-surface-4 [@media(hover:hover)]:w-0 group-hover:w-6 focus-visible:w-6'

function Chevron({ collapsed }) {
  return <span className="w-3 text-center text-[10px] select-none" aria-hidden="true">{collapsed ? '▸' : '▾'}</span>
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
      className="my-1 flex gap-1"
    >
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); onCancel() } }}
        onBlur={() => { if (!name.trim()) onCancel() }}
        placeholder={label}
        aria-label={label}
        className="flex-1 min-w-0 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded-lg"
      />
      <button className="px-2 text-sm bg-brand-cobalt text-white rounded-lg hover:bg-brand-cobalt-400">Add</button>
    </form>
  )
}

// One folder with its contents. `folder` is null for Unfiled.
function FolderSection({
  folder, contents, collapsed, onToggleCollapse,
  activeEntity, editing, setEditing, adding, setAdding, onAdd,
  onSelect, onRefresh, onNoteRenamed, openMenu, toggleMenu,
  isDragOver, onDragOver, onDragLeave, onDrop,
}) {
  const at = folder ? folder.id : 'unfiled'
  const name = folder ? folder.name : 'Unfiled'
  const isEditing = !!folder && editing?.kind === 'folder' && editing.id === folder.id
  return (
    <section
      className={`mb-2 rounded-lg transition-colors ${isDragOver ? 'ring-1 ring-brand-cobalt/50 bg-brand-cobalt/5' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        className={`long-press group flex items-center gap-1 px-1 py-1 touch:min-h-11 text-sm font-semibold text-ink-1 rounded-lg hover:bg-surface-3 ${folder?.archived ? 'opacity-50' : ''}`}
        title={folder?.archived ? 'Archived' : undefined}
        data-row={folder ? `folder-${folder.id}` : undefined}
        onContextMenu={folder ? (e) => openMenu(e, 'folder', folder.id) : undefined}
      >
        {isEditing ? (
          <InlineEditLabel
            value={folder.name}
            editing
            onCommit={async (value) => { await api.updateFolder(folder.id, { name: value }); setEditing(null); onRefresh() }}
            onCancel={() => setEditing(null)}
            inputClassName={RENAME_INPUT}
          />
        ) : (
          <>
            <button
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${name}`}
              className={`flex items-center gap-1 text-ink-4 ${folder?.folder_note_id ? '' : 'flex-1 min-w-0'}`}
            >
              <Chevron collapsed={collapsed} />
              {folder && <span className="text-ink-1">{folder.icon || '📁'}</span>}
              {!folder?.folder_note_id && (
                <span className={`truncate ${folder ? 'text-ink-1' : 'text-ink-3'}`}>{name}</span>
              )}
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
          <span className="text-xs font-normal text-ink-4" title={`${contents.length} inside`}>{contents.length}</span>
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
            ⋯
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
          +
        </button>
      </div>
      {!collapsed && (
        <div className="ml-2.5 pl-2 border-l border-line-1">
          {adding?.at === at && <AddForm kind={adding.kind} onAdd={onAdd} onCancel={() => setAdding(null)} />}
          {contents.length === 0 && adding?.at !== at && <div className="px-2 py-1 text-xs text-ink-4">Empty</div>}
          {contents.map(({ kind, entity }) => (
            <EntityRow
              key={`${kind}-${entity.id}`}
              kind={kind}
              entity={entity}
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

function EntityRow({ kind, entity, active, onClick, onContextMenu, onOptions, editing, onCommitRename, onCancelRename }) {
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
      className={`long-press group flex items-center gap-1 pr-1 touch:min-h-11 rounded-lg text-sm ${
        active ? 'bg-brand-cobalt text-white' : 'text-ink-2 hover:bg-surface-3 hover:text-ink-1'
      } ${entity.archived ? 'opacity-50' : ''}`}
      title={entity.archived ? `${name} (archived)` : name}
    >
      {editing ? (
        <span className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1">
          <span>{entity.icon || KINDS[kind].icon}</span>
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
          className="flex-1 min-w-0 flex items-center gap-2 px-2 py-1 touch:min-h-11 cursor-pointer"
        >
          <span className="shrink-0">{entity.icon || KINDS[kind].icon}</span>
          <span className="truncate">{name || 'Untitled'}</span>
        </span>
      )}
      {!editing && (
        <button
          onMouseDown={keepMenuOpen}
          onClick={onOptions}
          className={ROW_BUTTON}
          aria-haspopup="menu"
          aria-label={`Options for ${name || 'Untitled'}`}
          title="Options"
        >
          ⋯
        </button>
      )}
    </div>
  )
}
