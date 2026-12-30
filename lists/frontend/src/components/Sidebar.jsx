import { useState } from 'react'
import * as api from '../api'
import ContextMenu from './ContextMenu'
import ConfirmDialog from './ConfirmDialog'
import InlineEditLabel from './InlineEditLabel'

const ICON_CHOICES = ['📁', '📋', '📝', '🛒', '🏠', '💼', '🎯', '🔧', '🌱', '🍽️', '🎨', '🏃']
const NOTE_ICON_CHOICES = ['📝', '📓', '📒', '📕', '📗', '📘', '📙', '🗒️', '📄', '🧠', '💡', '⭐']
const TABLE_ICON_CHOICES = ['🧮', '📊', '📈', '💰', '🧾', '📅', '🏷️', '📦', '🚗', '🏠', '🛒', '⭐']
const BOARD_ICON_CHOICES = ['🧩', '🗺️', '🧠', '🪐', '🧭', '🎛️', '📐', '🗂️', '🔗', '✨', '🌌', '🧱']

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

export default function Sidebar({ folders, lists, notes = [], boards = [], tables = [], activeEntity, onSelect, onRefresh, onNoteRenamed, onOpenDailyNote, onOpenRandomNote, onOpenTemplatePicker, onOpenWorkspaces, onOpenCustomCSS, onOpenStats, onOpenCalendar, recent = [], showArchived = false, onToggleArchived }) {
  const [newListName, setNewListName] = useState('')
  const [newFolderName, setNewFolderName] = useState('')
  const [newNoteTitle, setNewNoteTitle] = useState('')
  const [newBoardName, setNewBoardName] = useState('')
  const [newTableName, setNewTableName] = useState('')
  const [adding, setAdding] = useState(null)
  const [menu, setMenu] = useState(null)           // { kind, id, x, y }
  const [confirm, setConfirm] = useState(null)
  const [editing, setEditing] = useState(null)     // { kind, id }
  const [dragOver, setDragOver] = useState(null)   // folder id | 'unfiled' | null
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

  async function addFolder(e) {
    e.preventDefault()
    if (!newFolderName.trim()) return
    await api.createFolder({ name: newFolderName.trim() })
    setNewFolderName('')
    setAdding(null)
    onRefresh()
  }

  async function addList(folderId) {
    if (!newListName.trim()) return
    await api.createList({
      name: newListName.trim(),
      folder_id: folderId,
    })
    setNewListName('')
    setAdding(null)
    onRefresh()
  }

  async function addNote(folderId) {
    if (!newNoteTitle.trim()) return
    const n = await api.createNote({
      title: newNoteTitle.trim(),
      body: '',
      folder_id: folderId,
    })
    setNewNoteTitle('')
    setAdding(null)
    await onRefresh()
    onSelect && onSelect({ kind: 'note', id: n.id })
  }

  async function addBoard(folderId) {
    if (!newBoardName.trim()) return
    const b = await api.createBoard({
      name: newBoardName.trim(),
      folder_id: folderId,
    })
    setNewBoardName('')
    setAdding(null)
    await onRefresh()
    onSelect && onSelect({ kind: 'board', id: b.id })
  }

  async function addTable(folderId) {
    if (!newTableName.trim()) return
    const t = await api.createTable({
      name: newTableName.trim(),
      folder_id: folderId,
    })
    setNewTableName('')
    setAdding(null)
    await onRefresh()
    onSelect && onSelect({ kind: 'table', id: t.id })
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
        if (kind === 'list') await api.updateList(id, { folder_id: target })
        else if (kind === 'note') await api.updateNote(id, { folder_id: target })
        else if (kind === 'board') await api.updateBoard(id, { folder_id: target })
        else if (kind === 'table') await api.updateTable(id, { folder_id: target })
        onRefresh()
      },
    }
  }


  const activeListId = activeEntity?.kind === 'list' ? activeEntity.id : null
  const activeNoteId = activeEntity?.kind === 'note' ? activeEntity.id : null
  const activeBoardId = activeEntity?.kind === 'board' ? activeEntity.id : null
  const activeTableId = activeEntity?.kind === 'table' ? activeEntity.id : null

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
  }).filter(Boolean).slice(0, 5)

  const menuFolder = menu?.kind === 'folder' ? folders.find(f => f.id === menu.id) : null
  const menuList = menu?.kind === 'list' ? lists.find(l => l.id === menu.id) : null
  const menuNote = menu?.kind === 'note' ? notes.find(n => n.id === menu.id) : null
  const menuBoard = menu?.kind === 'board' ? boards.find(b => b.id === menu.id) : null
  const menuTable = menu?.kind === 'table' ? tables.find(t => t.id === menu.id) : null

  const folderMenuItems = menuFolder ? [
    { label: 'Rename', icon: '✏️', hint: 'F2', onClick: () => setEditing({ kind: 'folder', id: menuFolder.id }) },
    { label: 'New list in folder', icon: '📋', onClick: () => setAdding(`folder-${menuFolder.id}`) },
    { label: 'New note in folder', icon: '📄', onClick: () => setAdding(`note-folder-${menuFolder.id}`) },
    { label: 'New board in folder', icon: '🗂️', onClick: () => setAdding(`board-folder-${menuFolder.id}`) },
    { label: 'New table in folder', icon: '🧮', onClick: () => setAdding(`table-folder-${menuFolder.id}`) },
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
            : 'The folder will be permanently deleted.',
          danger: true,
          onConfirm: async () => { await api.deleteFolder(menuFolder.id); setConfirm(null); onRefresh() },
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
          message: 'All items and subtasks in this list will also be deleted. This cannot be undone.',
          danger: true,
          onConfirm: async () => { await api.deleteList(menuList.id); setConfirm(null); onRefresh() },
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
          message: 'This note will be permanently deleted. Any wikilinks pointing at it will become unresolved.',
          danger: true,
          onConfirm: async () => { await api.deleteNote(menuNote.id); setConfirm(null); onRefresh() },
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
          message: 'This board and all of its nodes and edges will be permanently deleted.',
          danger: true,
          onConfirm: async () => { await api.deleteBoard(menuBoard.id); setConfirm(null); onRefresh() },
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
          message: 'This table and everything in it will be permanently deleted. Boards that show it keep an empty card.',
          danger: true,
          onConfirm: async () => { await api.deleteTable(menuTable.id); setConfirm(null); onRefresh() },
        })
      },
    },
  ] : []

  const menuItems =
    menu?.kind === 'folder' ? folderMenuItems :
    menu?.kind === 'note' ? noteMenuItems :
    menu?.kind === 'board' ? boardMenuItems :
    menu?.kind === 'table' ? tableMenuItems :
    listMenuItems

  return (
    <aside className="w-full md:w-64 bg-surface-2 border-r border-line-1 p-4 overflow-y-auto">
      <div className="flex items-center justify-end mb-4">
        <div className="flex items-center gap-2 flex-wrap">
          {onOpenDailyNote && (
            <button
              onClick={() => onOpenDailyNote()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Open today's daily note (Ctrl+Alt+T)"
            >
              📅 Today
            </button>
          )}
          {onOpenRandomNote && (
            <button
              onClick={() => onOpenRandomNote()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Open a random note"
              aria-label="Open random note"
            >
              🎲
            </button>
          )}
          {onOpenTemplatePicker && (
            <button
              onClick={() => onOpenTemplatePicker()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="New note from template"
              aria-label="New note from template"
            >
              📋
            </button>
          )}
          {onOpenWorkspaces && (
            <button
              onClick={() => onOpenWorkspaces()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Workspaces (save/restore tab layouts)"
              aria-label="Workspaces"
            >
              💼
            </button>
          )}
          {onOpenCustomCSS && (
            <button
              onClick={() => onOpenCustomCSS()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Custom CSS snippets"
              aria-label="Custom CSS"
            >
              🎨
            </button>
          )}
          {onOpenStats && (
            <button
              onClick={() => onOpenStats()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Vault statistics"
              aria-label="Vault stats"
            >
              📊
            </button>
          )}
          {onOpenCalendar && (
            <button
              onClick={() => onOpenCalendar()}
              className="text-sm text-ink-3 hover:text-ink-1"
              title="Daily-notes calendar"
              aria-label="Calendar"
            >
              🗓️
            </button>
          )}
          <button
            onClick={() => onSelect && onSelect({ kind: 'graph' })}
            className={`text-sm hover:text-ink-1 ${activeEntity?.kind === 'graph' ? 'text-brand-cobalt-300' : 'text-ink-3'}`}
            title="Note graph"
            aria-label="Open note graph"
          >
            🕸️
          </button>
          {onToggleArchived && (
            <button
              onClick={() => onToggleArchived()}
              className={`text-sm hover:text-ink-1 ${showArchived ? 'text-brand-cobalt-300' : 'text-ink-3'}`}
              title={showArchived ? 'Hide archived' : 'Show archived'}
              aria-label={showArchived ? 'Hide archived' : 'Show archived'}
              aria-pressed={showArchived}
            >
              🗄️
            </button>
          )}
          <button
            onClick={() => setAdding('folder')}
            className="text-sm text-ink-3 hover:text-ink-1"
            title="New folder"
          >
            + folder
          </button>
        </div>
      </div>

      {adding === 'folder' && (
        <form onSubmit={addFolder} className="mb-3 flex gap-1">
          <input
            autoFocus
            value={newFolderName}
            onChange={e => setNewFolderName(e.target.value)}
            placeholder="Folder name"
            className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
          />
          <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
        </form>
      )}

      {pinned.length > 0 && (
        <div className="mb-4 pb-3 border-b border-line-1">
          <div className="flex items-center justify-between text-xs uppercase text-ink-4 mb-1">
            <span>📌 Pinned</span>
          </div>
          <ul className="space-y-0.5">
            {pinned.map((p) => {
              const isActive = activeEntity?.kind === p.kind && activeEntity.id === p.id
              return (
                <li key={`${p.kind}-${p.id}`}>
                  <button
                    onClick={() => onSelect && onSelect({ kind: p.kind, id: p.id })}
                    className={`w-full text-left px-2 py-1 text-sm rounded flex items-center gap-2 truncate ${
                      isActive
                        ? 'bg-brand-cobalt/15 text-ink-1'
                        : 'text-ink-2 hover:bg-surface-3 hover:text-ink-1'
                    }`}
                    title={p.title}
                  >
                    <span className="shrink-0">{p.icon}</span>
                    <span className="truncate">{p.title}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {recentResolved.length > 0 && (
        <div className="mb-4 pb-3 border-b border-line-1">
          <div className="flex items-center justify-between text-xs uppercase text-ink-4 mb-1">
            <span>🕘 Recent</span>
          </div>
          <ul className="space-y-0.5">
            {recentResolved.map((r) => {
              const isActive = activeEntity?.kind === r.kind && activeEntity.id === r.id
              return (
                <li key={`${r.kind}-${r.id}`}>
                  <button
                    onClick={() => onSelect && onSelect({ kind: r.kind, id: r.id })}
                    className={`w-full text-left px-2 py-1 text-sm rounded flex items-center gap-2 truncate ${
                      isActive
                        ? 'bg-brand-cobalt/15 text-ink-1'
                        : 'text-ink-2 hover:bg-surface-3 hover:text-ink-1'
                    }`}
                    title={r.title}
                  >
                    <span className="shrink-0">{r.icon}</span>
                    <span className="truncate">{r.title}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {folders.map(folder => (
        <FolderSection
          key={folder.id}
          folder={folder}
          lists={listsByFolder[folder.id] || []}
          notes={notesByFolder[folder.id] || []}
          boards={boardsByFolder[folder.id] || []}
          tables={tablesByFolder[folder.id] || []}
          activeListId={activeListId}
          activeNoteId={activeNoteId}
          activeBoardId={activeBoardId}
          activeTableId={activeTableId}
          collapsed={collapsedFolders.has(folder.id)}
          onToggleCollapse={() => toggleFolderCollapse(folder.id)}
          onSelect={onSelect}
          adding={adding}
          setAdding={setAdding}
          newListName={newListName}
          setNewListName={setNewListName}
          newNoteTitle={newNoteTitle}
          setNewNoteTitle={setNewNoteTitle}
          newBoardName={newBoardName}
          setNewBoardName={setNewBoardName}
          newTableName={newTableName}
          setNewTableName={setNewTableName}
          addList={addList}
          addNote={addNote}
          addBoard={addBoard}
          addTable={addTable}
          onFolderMenu={(e) => openMenu(e, 'folder', folder.id)}
          onListMenu={(e, id) => openMenu(e, 'list', id)}
          onNoteMenu={(e, id) => openMenu(e, 'note', id)}
          onBoardMenu={(e, id) => openMenu(e, 'board', id)}
          onTableMenu={(e, id) => openMenu(e, 'table', id)}
          editing={editing}
          setEditing={setEditing}
          onRefresh={onRefresh}
          onNoteRenamed={onNoteRenamed}
          {...makeDrop(folder.id)}
        />
      ))}

      {(() => {
        const dp = makeDrop(null)
        return (
        <div
          className={`mt-4 rounded transition-colors ${dp.isDragOver ? 'ring-1 ring-brand-cobalt/50 bg-brand-cobalt/5' : ''}`}
          onDragOver={dp.onDragOver}
          onDragLeave={dp.onDragLeave}
          onDrop={dp.onDrop}
        >
        <div className="flex items-center justify-between text-xs uppercase text-ink-4 mb-1">
          <span>Unfiled</span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setAdding('loose')}
              className="text-ink-3 hover:text-ink-1"
              title="New list"
            >
              📋
            </button>
            <button
              onClick={() => setAdding('note-loose')}
              className="text-ink-3 hover:text-ink-1"
              title="New note"
            >
              📄
            </button>
            <button
              onClick={() => setAdding('board-loose')}
              className="text-ink-3 hover:text-ink-1"
              title="New board"
            >
              🗂️
            </button>
            <button
              onClick={() => setAdding('table-loose')}
              className="text-ink-3 hover:text-ink-1"
              title="New table"
            >
              🧮
            </button>
          </div>
        </div>
        {adding === 'loose' && (
          <form onSubmit={e => { e.preventDefault(); addList(null) }} className="mb-2 flex gap-1">
            <input
              autoFocus
              value={newListName}
              onChange={e => setNewListName(e.target.value)}
              placeholder="List name"
              className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
            />
            <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
          </form>
        )}
        {looseLists.map(list => (
          <ListRow
            key={list.id}
            list={list}
            active={list.id === activeListId}
            onClick={() => onSelect && onSelect({ kind: 'list', id: list.id })}
            onContextMenu={(e) => openMenu(e, 'list', list.id)}
            editing={editing?.kind === 'list' && editing.id === list.id}
            onCommitRename={async (name) => { await api.updateList(list.id, { name }); setEditing(null); onRefresh() }}
            onCancelRename={() => setEditing(null)}
          />
        ))}
        {looseNotes.length > 0 && looseLists.length > 0 && (
          <div className="my-1 border-t border-line-1 opacity-60" />
        )}
        {adding === 'note-loose' && (
          <form onSubmit={e => { e.preventDefault(); addNote(null) }} className="mb-2 flex gap-1">
            <input
              autoFocus
              value={newNoteTitle}
              onChange={e => setNewNoteTitle(e.target.value)}
              placeholder="Note title"
              className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
            />
            <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
          </form>
        )}
        {looseNotes.map(note => (
          <NoteRow
            key={note.id}
            note={note}
            active={note.id === activeNoteId}
            onClick={() => onSelect && onSelect({ kind: 'note', id: note.id })}
            onContextMenu={(e) => openMenu(e, 'note', note.id)}
            editing={editing?.kind === 'note' && editing.id === note.id}
            onCommitRename={async (title) => { await api.updateNote(note.id, { title }); setEditing(null); onRefresh(); onNoteRenamed && onNoteRenamed() }}
            onCancelRename={() => setEditing(null)}
          />
        ))}
        {looseBoards.length > 0 && (looseLists.length > 0 || looseNotes.length > 0) && (
          <div className="my-1 border-t border-line-1 opacity-60" />
        )}
        {adding === 'board-loose' && (
          <form onSubmit={e => { e.preventDefault(); addBoard(null) }} className="mb-2 flex gap-1">
            <input
              autoFocus
              value={newBoardName}
              onChange={e => setNewBoardName(e.target.value)}
              placeholder="Board name"
              className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
            />
            <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
          </form>
        )}
        {looseBoards.map(board => (
          <BoardRow
            key={board.id}
            board={board}
            active={board.id === activeBoardId}
            onClick={() => onSelect && onSelect({ kind: 'board', id: board.id })}
            onContextMenu={(e) => openMenu(e, 'board', board.id)}
            editing={editing?.kind === 'board' && editing.id === board.id}
            onCommitRename={async (name) => { await api.updateBoard(board.id, { name }); setEditing(null); onRefresh() }}
            onCancelRename={() => setEditing(null)}
          />
        ))}
        {looseTables.length > 0 && (looseLists.length > 0 || looseNotes.length > 0 || looseBoards.length > 0) && (
          <div className="my-1 border-t border-line-1 opacity-60" />
        )}
        {adding === 'table-loose' && (
          <form onSubmit={e => { e.preventDefault(); addTable(null) }} className="mb-2 flex gap-1">
            <input
              autoFocus
              value={newTableName}
              onChange={e => setNewTableName(e.target.value)}
              placeholder="Table name"
              className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
            />
            <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
          </form>
        )}
        {looseTables.map(board => (
          <BoardRow
            kind="table"
            key={board.id}
            board={board}
            active={board.id === activeTableId}
            onClick={() => onSelect && onSelect({ kind: 'table', id: board.id })}
            onContextMenu={(e) => openMenu(e, 'table', board.id)}
            editing={editing?.kind === 'table' && editing.id === board.id}
            onCommitRename={async (name) => { await api.updateTable(board.id, { name }); setEditing(null); onRefresh() }}
            onCancelRename={() => setEditing(null)}
          />
        ))}
      </div>
        )
      })()}

      <ContextMenu
        open={!!menu}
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

function FolderSection({
  folder, lists, notes, boards, tables, activeListId, activeNoteId, activeBoardId, activeTableId, onSelect, adding, setAdding,
  collapsed, onToggleCollapse,
  newListName, setNewListName, newNoteTitle, setNewNoteTitle, newBoardName, setNewBoardName,
  newTableName, setNewTableName,
  addList, addNote, addBoard, addTable,
  onFolderMenu, onListMenu, onNoteMenu, onBoardMenu, onTableMenu, editing, setEditing, onRefresh, onNoteRenamed,
  isDragOver, onDragOver, onDragLeave, onDrop,
}) {
  const listKey = `folder-${folder.id}`
  const noteKey = `note-folder-${folder.id}`
  const boardKey = `board-folder-${folder.id}`
  const tableKey = `table-folder-${folder.id}`
  const isEditing = editing?.kind === 'folder' && editing.id === folder.id
  // Expand the folder (if collapsed) before showing an add-item form.
  const startAdding = (key) => { if (collapsed) onToggleCollapse(); setAdding(key) }
  return (
    <div
      className={`mb-3 rounded transition-colors ${isDragOver ? 'ring-1 ring-brand-cobalt/50 bg-brand-cobalt/5' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        className={`flex items-center justify-between text-sm font-medium text-ink-2 mb-1 rounded px-1 py-0.5 hover:bg-surface-3 ${folder.archived ? 'opacity-50' : ''}`}
        title={folder.archived ? 'Archived' : undefined}
        onContextMenu={onFolderMenu}
      >
        <span
          className="flex items-center gap-1 flex-1 min-w-0 cursor-pointer"
          onClick={() => { if (!isEditing) onToggleCollapse() }}
          title={collapsed ? 'Expand folder' : 'Collapse folder'}
        >
          <span className="text-ink-4 text-[10px] w-3 inline-block text-center select-none">{collapsed ? '▸' : '▾'}</span>
          <span>{folder.icon || '📁'}</span>
          {folder.folder_note_id && !isEditing ? (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onSelect && onSelect({ kind: 'note', id: folder.folder_note_id }) }}
              className="truncate text-left text-ink-2 hover:text-ink-1 underline decoration-dotted decoration-ink-4 underline-offset-2"
              title="Open folder note"
            >
              {folder.name}
            </button>
          ) : (
            <InlineEditLabel
              value={folder.name}
              editing={isEditing}
              onCommit={async (name) => { await api.updateFolder(folder.id, { name }); setEditing(null); onRefresh() }}
              onCancel={() => setEditing(null)}
              className="truncate"
              inputClassName="flex-1 min-w-0 px-1 py-0 bg-surface-3 text-ink-1 border border-brand-cobalt rounded outline-none text-sm"
            />
          )}
        </span>
        <div className="flex items-center gap-1">
          <button
            onClick={() => startAdding(listKey)}
            className="text-ink-3 hover:text-ink-1 text-xs"
            title="New list in folder"
          >
            📋
          </button>
          <button
            onClick={() => startAdding(noteKey)}
            className="text-ink-3 hover:text-ink-1 text-xs"
            title="New note in folder"
          >
            📄
          </button>
          <button
            onClick={() => startAdding(boardKey)}
            className="text-ink-3 hover:text-ink-1 text-xs"
            title="New board in folder"
          >
            🗂️
          </button>
          <button
            onClick={() => startAdding(tableKey)}
            className="text-ink-3 hover:text-ink-1 text-xs"
            title="New table in folder"
          >
            🧮
          </button>
        </div>
      </div>
      {!collapsed && (<>
      {adding === listKey && (
        <form onSubmit={e => { e.preventDefault(); addList(folder.id) }} className="mb-2 flex gap-1">
          <input
            autoFocus
            value={newListName}
            onChange={e => setNewListName(e.target.value)}
            placeholder="List name"
            className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
          />
          <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
        </form>
      )}
      {lists.map(l => (
        <ListRow
          key={l.id}
          list={l}
          active={l.id === activeListId}
          onClick={() => onSelect && onSelect({ kind: 'list', id: l.id })}
          onContextMenu={(e) => onListMenu(e, l.id)}
          editing={editing?.kind === 'list' && editing.id === l.id}
          onCommitRename={async (name) => { await api.updateList(l.id, { name }); setEditing(null); onRefresh() }}
          onCancelRename={() => setEditing(null)}
        />
      ))}
      {notes.length > 0 && lists.length > 0 && (
        <div className="my-1 border-t border-line-1 opacity-60" />
      )}
      {adding === noteKey && (
        <form onSubmit={e => { e.preventDefault(); addNote(folder.id) }} className="mb-2 flex gap-1">
          <input
            autoFocus
            value={newNoteTitle}
            onChange={e => setNewNoteTitle(e.target.value)}
            placeholder="Note title"
            className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
          />
          <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
        </form>
      )}
      {notes.map(n => (
        <NoteRow
          key={n.id}
          note={n}
          active={n.id === activeNoteId}
          onClick={() => onSelect && onSelect({ kind: 'note', id: n.id })}
          onContextMenu={(e) => onNoteMenu(e, n.id)}
          editing={editing?.kind === 'note' && editing.id === n.id}
          onCommitRename={async (title) => { await api.updateNote(n.id, { title }); setEditing(null); onRefresh(); onNoteRenamed && onNoteRenamed() }}
          onCancelRename={() => setEditing(null)}
        />
      ))}
      {boards.length > 0 && (lists.length > 0 || notes.length > 0) && (
        <div className="my-1 border-t border-line-1 opacity-60" />
      )}
      {adding === boardKey && (
        <form onSubmit={e => { e.preventDefault(); addBoard(folder.id) }} className="mb-2 flex gap-1">
          <input
            autoFocus
            value={newBoardName}
            onChange={e => setNewBoardName(e.target.value)}
            placeholder="Board name"
            className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
          />
          <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
        </form>
      )}
      {boards.map(b => (
        <BoardRow
          key={b.id}
          board={b}
          active={b.id === activeBoardId}
          onClick={() => onSelect && onSelect({ kind: 'board', id: b.id })}
          onContextMenu={(e) => onBoardMenu(e, b.id)}
          editing={editing?.kind === 'board' && editing.id === b.id}
          onCommitRename={async (name) => { await api.updateBoard(b.id, { name }); setEditing(null); onRefresh() }}
          onCancelRename={() => setEditing(null)}
        />
      ))}
      {tables.length > 0 && (lists.length > 0 || notes.length > 0 || boards.length > 0) && (
        <div className="my-1 border-t border-line-1 opacity-60" />
      )}
      {adding === tableKey && (
        <form onSubmit={e => { e.preventDefault(); addTable(folder.id) }} className="mb-2 flex gap-1">
          <input
            autoFocus
            value={newTableName}
            onChange={e => setNewTableName(e.target.value)}
            placeholder="Table name"
            className="flex-1 px-2 py-1 text-sm bg-surface-3 text-ink-1 rounded"
          />
          <button className="px-2 text-sm bg-brand-cobalt text-white rounded hover:bg-brand-cobalt-400">Add</button>
        </form>
      )}
      {tables.map(b => (
        <BoardRow
          kind="table"
          key={b.id}
          board={b}
          active={b.id === activeTableId}
          onClick={() => onSelect && onSelect({ kind: 'table', id: b.id })}
          onContextMenu={(e) => onTableMenu(e, b.id)}
          editing={editing?.kind === 'table' && editing.id === b.id}
          onCommitRename={async (name) => { await api.updateTable(b.id, { name }); setEditing(null); onRefresh() }}
          onCancelRename={() => setEditing(null)}
        />
      ))}
      </>)}
    </div>
  )
}

function ListRow({ list, active, onClick, onContextMenu, editing, onCommitRename, onCancelRename }) {
  const onDragStart = (e) => {
    if (editing) return;
    try {
      const sidebarPayload = JSON.stringify({ kind: 'list', id: list.id, folder_id: list.folder_id ?? null });
      const boardPayload = JSON.stringify({ kind: 'list', item: { id: list.id, name: list.name } });
      e.dataTransfer.setData('application/x-ha-lists-sidebar-item', sidebarPayload);
      e.dataTransfer.setData('application/x-ha-lists-board-node', boardPayload);
      e.dataTransfer.setData('text/plain', boardPayload);
      e.dataTransfer.effectAllowed = 'copyMove';
    } catch (err) { /* ignore */ }
  };
  return (
    <div
      onContextMenu={onContextMenu}
      draggable={!editing}
      onDragStart={onDragStart}
      className={`w-full flex items-center gap-1 px-2 py-1.5 rounded text-sm ${
        active ? 'bg-brand-cobalt text-white' : 'text-ink-2 hover:bg-surface-3'
      } ${editing ? '' : 'cursor-pointer'} ${list.archived ? 'opacity-50' : ''}`}
      onClick={editing ? undefined : onClick}
      title={list.archived ? 'Archived' : undefined}
    >
      <span>{list.icon || '📋'}</span>
      {editing ? (
        <InlineEditLabel
          value={list.name}
          editing
          onCommit={onCommitRename}
          onCancel={onCancelRename}
          inputClassName="flex-1 min-w-0 px-1 py-0 bg-surface-3 text-ink-1 border border-brand-cobalt rounded outline-none text-sm"
        />
      ) : (
        <span className="truncate flex-1">{list.name}</span>
      )}
    </div>
  )
}

function NoteRow({ note, active, onClick, onContextMenu, editing, onCommitRename, onCancelRename }) {
  const onDragStart = (e) => {
    if (editing) return;
    try {
      const sidebarPayload = JSON.stringify({ kind: 'note', id: note.id, folder_id: note.folder_id ?? null });
      const boardPayload = JSON.stringify({ kind: 'note', item: { id: note.id, title: note.title } });
      e.dataTransfer.setData('application/x-ha-lists-sidebar-item', sidebarPayload);
      e.dataTransfer.setData('application/x-ha-lists-board-node', boardPayload);
      e.dataTransfer.setData('text/plain', boardPayload);
      e.dataTransfer.effectAllowed = 'copyMove';
    } catch (err) { /* ignore */ }
  };
  return (
    <div
      onContextMenu={onContextMenu}
      draggable={!editing}
      onDragStart={onDragStart}
      className={`w-full flex items-center gap-1 px-2 py-1.5 rounded text-sm ${
        active ? 'bg-brand-cobalt text-white' : 'text-ink-2 hover:bg-surface-3'
      } ${editing ? '' : 'cursor-pointer'} ${note.archived ? 'opacity-50' : ''}`}
      onClick={editing ? undefined : onClick}
      title={note.archived ? 'Archived' : undefined}
    >
      <span>{note.icon || '📝'}</span>
      {editing ? (
        <InlineEditLabel
          value={note.title}
          editing
          onCommit={onCommitRename}
          onCancel={onCancelRename}
          inputClassName="flex-1 min-w-0 px-1 py-0 bg-surface-3 text-ink-1 border border-brand-cobalt rounded outline-none text-sm"
        />
      ) : (
        <span className="truncate flex-1">
          {note.pinned && <span className="mr-1 text-[10px]" title="Pinned">📌</span>}
          {note.title || 'Untitled'}
        </span>
      )}
    </div>
  )
}

// Also used for tables, which have the same fields.
function BoardRow({ kind = 'board', board, active, onClick, onContextMenu, editing, onCommitRename, onCancelRename }) {
  const onDragStart = (e) => {
    if (editing) return;
    try {
      const sidebarPayload = JSON.stringify({ kind, id: board.id, folder_id: board.folder_id ?? null });
      const boardPayload = JSON.stringify({
        kind,
        item: {
          id: board.id,
          name: board.name,
          icon: board.icon,
          color: board.color,
          updated_at: board.updated_at,
        },
      });
      e.dataTransfer.setData('application/x-ha-lists-sidebar-item', sidebarPayload);
      e.dataTransfer.setData('application/x-ha-lists-board-node', boardPayload);
      e.dataTransfer.setData('text/plain', boardPayload);
      e.dataTransfer.effectAllowed = 'copyMove';
    } catch (err) { /* ignore */ }
  };
  return (
    <div
      onContextMenu={onContextMenu}
      draggable={!editing}
      onDragStart={onDragStart}
      className={`w-full flex items-center gap-1 px-2 py-1.5 rounded text-sm ${
        active ? 'bg-brand-cobalt text-white' : 'text-ink-2 hover:bg-surface-3'
      } ${editing ? '' : 'cursor-pointer'} ${board.archived ? 'opacity-50' : ''}`}
      onClick={editing ? undefined : onClick}
      title={board.archived ? 'Archived' : undefined}
    >
      <span>{board.icon || (kind === 'table' ? '🧮' : '🧩')}</span>
      {editing ? (
        <InlineEditLabel
          value={board.name}
          editing
          onCommit={onCommitRename}
          onCancel={onCancelRename}
          inputClassName="flex-1 min-w-0 px-1 py-0 bg-surface-3 text-ink-1 border border-brand-cobalt rounded outline-none text-sm"
        />
      ) : (
        <span className="truncate flex-1">
          {board.pinned && <span className="mr-1 text-[10px]" title="Pinned">📌</span>}
          {board.name || 'Untitled'}
        </span>
      )}
    </div>
  )
}
