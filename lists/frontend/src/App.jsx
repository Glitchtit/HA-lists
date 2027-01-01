import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { openSearchPanel } from '@codemirror/search'
import * as api from './api'
import { announceChange, useLiveChanges, useLiveConnection } from './live'
import useUndo from './useUndo'
import useEscape from './useEscape'
import Sidebar, { KINDS } from './components/Sidebar'
import ItemList from './components/ItemList'
import ItemDetail from './components/ItemDetail'
import CompileDialog from './components/CompileDialog'
import { AskDialog, ask } from './components/ConfirmDialog'
import NoteEditor from './components/notes/NoteEditor'
import { createNoteDoc } from './components/notes/noteDoc'
import { scrollBehavior } from './touch'
import { errorText } from './components/notes/errorText'
import AiChatPanel from './components/notes/AiChatPanel'
import NotesRightPane from './components/notes/NotesRightPane'
import NoteGraph from './components/notes/NoteGraph'
import NoteTemplatePicker from './components/notes/NoteTemplatePicker'
import TabBar from './components/TabBar'
import RightPane from './components/RightPane'
import Icon, { EntityIcon } from './components/ui/Icon'
import ViewHeader, { ViewContext } from './components/ui/ViewHeader'
import HotkeysModal from './components/HotkeysModal'
import WorkspacesModal from './components/WorkspacesModal'
import CustomCSSModal, { applyStoredCSS } from './components/CustomCSSModal'
import VaultStatsModal from './components/VaultStatsModal'
import DailyCalendarModal from './components/DailyCalendarModal'
import BoardView from './components/boards/BoardView.jsx'
import TableGrid from './components/tables/TableGrid.jsx'
import CommandPalette from './components/search/CommandPalette.jsx'
import WhatsNewModal from './components/WhatsNewModal'

// A view preference that is remembered: [on, setOn].
function useStoredFlag(key) {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem(key) === '1' } catch { return false }
  })
  return [on, (next) => {
    try { localStorage.setItem(key, next ? '1' : '0') } catch {}
    setOn(next)
  }]
}

// Below this width the right pane covers the view (lg: in RightPane).
const isNarrow = () => window.innerWidth < 1024

export default function App() {
  const [folders, setFolders] = useState([])
  const [lists, setLists] = useState([])
  const [notes, setNotes] = useState([])
  const [boards, setBoards] = useState([])
  const [tables, setTables] = useState([])
  const [loadedItems, setLoadedItems] = useState(null) // { listId, items }
  const [openCounts, setOpenCounts] = useState({}) // list id → open items
  const [persons, setPersons] = useState([])
  const [activeEntity, setActiveEntity] = useState(null) // {kind:'list'|'note'|'board'|'table', id}
  const [activeItemId, setActiveItemId] = useState(null)
  const [loadedNote, setActiveNote] = useState(null)
  // Null while a note loads, so the previous one is never shown (or edited) in its place.
  const activeNote = activeEntity?.kind === 'note' && loadedNote?.id === activeEntity.id ? loadedNote : null
  const items = activeEntity?.kind === 'list' && loadedItems?.listId === activeEntity.id ? loadedItems.items : null // null while they load
  const [failed, setFailed] = useState(null) // why the list or note that is open could not be loaded
  // Messages by kind: 'action' goes away with the next success or view, 'load'
  // with the next load, 'note-1' and the like when that text has been saved.
  const [errors, setErrors] = useState({})
  const setError = (text, kind = 'action') =>
    setErrors((cur) => ((cur[kind] ?? null) === text ? cur : { ...cur, [kind]: text }))
  const [toast, setToast] = useState(null)
  const [compileOpen, setCompileOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(null) // null until first opened
  const [editorMode, setEditorMode] = useState('view') // 'split'|'source'|'view'
  const noteDocsRef = useRef(new Map()) // note id → noteDoc; kept so unsaved text survives leaving the note
  const activeRef = useRef(null)
  activeRef.current = activeEntity
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [recent, setRecent] = useState(() => {
    try { return JSON.parse(localStorage.getItem('lists_recent') || '[]') } catch { return [] }
  })
  const [tabs, setTabs] = useState([]) // [{kind, id}]
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false)
  const [hotkeysOpen, setHotkeysOpen] = useState(false)
  const [workspacesOpen, setWorkspacesOpen] = useState(false)
  const [cssOpen, setCssOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false) // phones: the sidebar over what is open
  const [notePaneOpen, setNotePaneOpen] = useState(false) // narrow screens only
  const [paneHidden, setPaneHidden] = useStoredFlag('lists_right_hidden') // the details; the chat opens over that
  const [sidebarHidden, setSidebarHidden] = useStoredFlag('lists_sidebar_hidden')
  const [adding, setAdding] = useState(null) // the add form in the sidebar: { kind, at }, `at` 'top', 'unfiled' or a folder id
  const [showArchived, setShowArchived] = useStoredFlag('lists_show_archived')

  // Apply user CSS once on mount; survives across sessions.
  useEffect(() => { applyStoredCSS() }, [])

  useEffect(() => {
    const onKey = (e) => {
      const key = (e.key || '').toLowerCase()
      if ((e.metaKey || e.ctrlKey) && key === 'k') {
        const tag = (e.target?.tagName || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || e.target?.isContentEditable) {
          if (!paletteOpen) return
        }
        e.preventDefault()
        setPaletteOpen((v) => !v)
      } else if (e.key === 'Escape' && paletteOpen) {
        setPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [paletteOpen])

  // Saves and menu actions that do not handle their own errors end up here.
  useEffect(() => {
    const onRejection = (e) => {
      if (!e.reason?.isAxiosError) return
      e.preventDefault()
      setError(errorText(e.reason))
    }
    window.addEventListener('unhandledrejection', onRejection)
    return () => window.removeEventListener('unhandledrejection', onRejection)
  }, [])

  async function loadTopLevel() {
    const openTabs = tabsRef.current // only what was open before asking can turn out to be deleted
    try {
      const [f, l, n, b, t, p, open] = await Promise.all([
        api.getFolders(true),
        api.getLists({ include_archived: true }),
        api.getNotes({ archived: true }),
        api.listBoards({ archived: true }),
        api.listTables({ archived: true }),
        api.getPersons(),
        api.getItems({ status: 'open' }),
      ])
      setFolders(f)
      setLists(l)
      setNotes(n)
      setBoards(b)
      setTables(t)
      setPersons(p)
      setOpenCounts(open.reduce((n, i) => ({ ...n, [i.list_id]: (n[i.list_id] || 0) + 1 }), {}))
      setError(null, 'load')
      const rows = { list: l, note: n, board: b, table: t }
      closeDeleted(openTabs.filter((tab) => !rows[tab.kind].some((row) => row.id === tab.id)))
    } catch (e) {
      setError(errorText(e), 'load')
    }
  }

  // After something the user did here worked.
  function refresh() {
    setError(null)
    return loadTopLevel()
  }

  // Answers can arrive after the user has moved on.
  const isOpen = (kind, id) => activeRef.current?.kind === kind && activeRef.current.id === id

  async function loadItems(listId) {
    if (!listId) return
    try {
      const loaded = await api.getItems({ list_id: listId })
      setOpenCounts((cur) => ({ ...cur, [listId]: loaded.filter((i) => i.status === 'open').length }))
      if (!isOpen('list', listId)) return
      setLoadedItems({ listId, items: loaded })
      setFailed(null)
    } catch (e) {
      if (isOpen('list', listId)) setFailed(errorText(e))
      setError(errorText(e), 'load')
    }
  }

  async function loadNote(id) {
    if (!id) { setActiveNote(null); return }
    try {
      const note = await api.getNote(id)
      const docs = noteDocsRef.current
      if (docs.has(id)) docs.get(id).sync()
      else {
        docs.set(id, createNoteDoc(note, api, {
          onNote: (fresh) => {
            if (isOpen('note', id)) setActiveNote(fresh)
            setError(null, `note-${id}`)
          },
          onError: (e, unsaved) => handleNoteError(id, e, unsaved),
        }))
      }
      if (!isOpen('note', id)) return
      setActiveNote(note)
      setError(null)
    } catch (e) {
      if (e.response?.status === 404) closeDeleted([{ kind: 'note', id }])
      else if (isOpen('note', id)) { setError(errorText(e)); setFailed(errorText(e)) }
      // Text that was never saved must stay in reach.
      const doc = noteDocsRef.current.get(id)
      if (doc && isOpen('note', id)) setActiveNote(notes.find((n) => n.id === id) || { id, title: '', body: doc.getDraft() })
    }
  }

  function handleNoteError(id, e, unsaved) {
    if (e.response?.status === 404 && !unsaved) {
      closeDeleted([{ kind: 'note', id }])
      return
    }
    if (unsaved) setError(`Note not saved: ${errorText(e)}`, `note-${id}`)
    else setError(errorText(e), 'load')
  }

  const activeDoc = () => noteDocsRef.current.get(activeRef.current?.kind === 'note' ? activeRef.current.id : null)

  // A rename or the AI may have changed the open note on the server.
  async function reloadActiveNote() {
    if (activeDoc()) await activeDoc().sync()
    else if (activeRef.current?.kind === 'note') await loadNote(activeRef.current.id) // the first load failed
  }

  // Tabs and tasks that closed because the user deleted them: key → true if it was on screen.
  const closedRef = useRef(new Map())
  const [undoMessage, setUndoMessage] = useUndo(handleUndo)
  const undoMessageRef = useRef(null)
  undoMessageRef.current = undoMessage

  // "on board “Trip”", unless the change is on screen.
  function whereChanged({ type, parent_id: id } = {}) {
    const [kind, rows, word] = { task: ['list', lists, 'in'], card: ['board', boards, 'on'], link: ['board', boards, 'on'] }[type] || []
    const row = kind && !isOpen(kind, id) && rows.find((r) => r.id === id)
    return row ? ` ${word} ${kind} “${row.name}”` : ''
  }

  // Something was undone or redone, or could not be.
  async function handleUndo({ type, of, label, changes, error }) {
    if (type === 'failed') {
      const text = errorText(error)
      setUndoMessage(null)
      setError(error.response?.status === 404 ? text : `Can't ${of === 'undone' ? 'undo' : 'redo'}: ${text}`)
      announceChange()
      return
    }
    setError(null)
    setUndoMessage({ text: `${type === 'undone' ? 'Undone' : 'Redone'}: ${label}${whereChanged(changes[0])}` })
    announceChange()
    const back = changes.filter((c) => c.change === 'restored' && closedRef.current.has(`${c.type}-${c.id}`))
    if (!back.length) return
    await loadTopLevel()
    for (const c of back) {
      const key = `${c.type}-${c.id}`
      const wasOpen = closedRef.current.get(key)
      closedRef.current.delete(key)
      if (c.type === 'task') { if (isOpen('list', c.parent_id)) setActiveItemId(c.id) }
      else if (wasOpen) setActiveEntity({ kind: c.type, id: c.id })
      else setTabs((prev) => (prev.some(sameTab({ kind: c.type, id: c.id })) ? prev : [...prev, { kind: c.type, id: c.id, pinned: false }]))
    }
  }

  // Note text still being typed goes out before an undo.
  useEffect(() => api.history.beforeUndo(() =>
    Promise.all([...noteDocsRef.current.values()].filter((doc) => doc.isDirty()).map((doc) => doc.sync()))), [])

  useLiveConnection()
  useLiveChanges(() => Promise.all([
    loadTopLevel(),
    activeEntity?.kind === 'list' && loadItems(activeEntity.id),
    reloadActiveNote(),
  ]))

  // Text that could not be saved is tried again, also for notes no longer open.
  useEffect(() => {
    const timer = setInterval(() => {
      for (const doc of noteDocsRef.current.values()) if (doc.isDirty()) doc.sync()
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  // Text typed in the last moment before the page is closed, reloaded or put away.
  useEffect(() => {
    const save = () => { for (const doc of noteDocsRef.current.values()) if (doc.isDirty()) doc.sync() }
    const onHide = () => { document.activeElement?.blur(); save() } // leaving a field saves it
    const onVisibility = () => { if (document.hidden) save() }
    window.addEventListener('pagehide', onHide)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', onHide)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  useEffect(() => { loadTopLevel() }, [])

  const visible = (rows) => (showArchived ? rows : rows.filter((r) => !r.archived))
  // Archived lists stay out of "move to" / "extract to" pickers.
  const liveLists = lists.filter((l) => !l.archived)

  useEffect(() => {
    setError(null)
    setFailed(null)
    if (!activeEntity) { setActiveNote(null); return }
    if (activeEntity.kind === 'list') {
      setActiveNote(null)
      loadItems(activeEntity.id)
    } else if (activeEntity.kind === 'note') {
      setActiveItemId(null)
      loadNote(activeEntity.id)
    }
    if (['list', 'note', 'board', 'table'].includes(activeEntity.kind)) {
      setRecent((prev) => {
        const filtered = prev.filter((e) => !(e.kind === activeEntity.kind && e.id === activeEntity.id))
        const next = [{ kind: activeEntity.kind, id: activeEntity.id, ts: Date.now() }, ...filtered].slice(0, 10)
        try { localStorage.setItem('lists_recent', JSON.stringify(next)) } catch {}
        return next
      })
      setTabs((prev) => {
        if (prev.some((t) => t.kind === activeEntity.kind && t.id === activeEntity.id)) return prev
        const next = [...prev, { kind: activeEntity.kind, id: activeEntity.id, pinned: false }]
        // Cap at 12, but never drop pinned tabs.
        if (next.length <= 12) return next
        const drop = next.findIndex((t) => !t.pinned)
        if (drop < 0) return next // all pinned — let it grow
        return [...next.slice(0, drop), ...next.slice(drop + 1)]
      })
    }
  }, [activeEntity?.kind, activeEntity?.id])

  const activeList = activeEntity?.kind === 'list' ? (lists.find(l => l.id === activeEntity.id) || null) : null

  function flashToast(msg) {
    setToast(msg)
    setTimeout(() => setToast(null), 3000)
  }

  // Narrow screens: the right pane covers what is being opened.
  function uncoverView() {
    if (!isNarrow()) return
    setChatOpen((v) => v && false)
    setNotePaneOpen(false)
  }

  // For what the side menu opens.
  function openFromMenu(entity) {
    setActiveEntity(entity)
    setMenuOpen(false)
    uncoverView()
  }

  function showDetails() {
    setChatOpen((v) => v && false)
    setPaneHidden(false)
  }

  function onSelect({ kind, id, itemId = null }) {
    openFromMenu({ kind, id })
    setActiveItemId(itemId)
    if (itemId) showDetails()
  }

  // ── Note handlers ─────────────────────────────────────────────────────────
  // For everything but the text, which the note's noteDoc saves.
  async function handleNoteChange(partial) {
    if (!activeNote) return
    try {
      const updated = await api.updateNote(activeNote.id, partial)
      setActiveNote((cur) => (cur?.id === updated.id ? updated : cur))
      setError(null, `title-${updated.id}`)
      await refresh()
    } catch (e) {
      setError(`Note not saved: ${errorText(e)}`, `title-${activeNote.id}`)
    }
  }

  async function handleWikilinkClick(title, anchor = '') {
    try {
      const hit = await api.resolveNote(title)
      if (hit) {
        setActiveEntity({ kind: 'note', id: hit.note_id })
        if (anchor) {
          // Defer slightly so the new note renders before scrolling.
          const slug = String(anchor)
            .toLowerCase()
            .trim()
            .replace(/[^\w\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
          setTimeout(() => {
            const target = document.querySelector(`.note-preview [data-heading-slug="${CSS.escape(slug)}"]`)
            if (target && target.scrollIntoView) target.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
          }, 250)
        }
        return
      }
      if (await ask({ title: `Create note “${title}”?`, confirmLabel: 'Create' })) {
        const n = await api.createNote({ title, body: '', folder_id: activeNote?.folder_id ?? null })
        await loadTopLevel()
        setActiveEntity({ kind: 'note', id: n.id })
      }
    } catch (e) {
      setError(errorText(e))
    }
  }

  async function handleWikilinkOpenInBackground(title) {
    try {
      const hit = await api.resolveNote(title)
      if (!hit) return
      setTabs((prev) => {
        if (prev.some((t) => t.kind === 'note' && t.id === hit.note_id)) return prev
        const next = [...prev, { kind: 'note', id: hit.note_id, pinned: false }]
        if (next.length <= 12) return next
        const drop = next.findIndex((t) => !t.pinned)
        return drop < 0 ? next : [...next.slice(0, drop), ...next.slice(drop + 1)]
      })
      flashToast(`Opened "${title}" in a new tab`)
    } catch (e) {
      setError(errorText(e))
    }
  }

  const handleEmbedFetch = useCallback(async (title) => {
    try {
      const hit = await api.resolveNote(title)
      if (!hit) return null
      return await api.getNote(hit.note_id)
    } catch {
      return null
    }
  }, [])

  // The AI must read what is on screen, so save what is still being typed.
  async function saveForChat() {
    await activeDoc()?.flush() // tells when it can't
    await api.history.settle()
  }

  async function openDailyNote(date) {
    try {
      const n = await api.getOrCreateDailyNote(date)
      await loadTopLevel()
      openFromMenu({ kind: 'note', id: n.id })
    } catch (e) {
      setError(errorText(e))
    }
  }

  const sameTab = (a) => (b) => a?.kind === b.kind && a.id === b.id

  function closeTabs(closing) {
    const stays = (t) => !closing.some(sameTab(t))
    setTabs((prev) => prev.filter(stays))
    if (!closing.some(sameTab(activeRef.current))) return
    const fallback = tabsRef.current.filter(stays).at(-1)
    setActiveEntity(fallback ? { kind: fallback.kind, id: fallback.id } : null)
    setActiveItemId(null)
  }

  function forgetNote(id) {
    noteDocsRef.current.delete(id)
    setError(null, `note-${id}`)
  }

  function closeTab(tab) {
    if (tab.kind === 'note' && !notes.some((n) => n.id === tab.id)) forgetNote(tab.id)
    closeTabs([tab])
  }

  // A deleted note with text that was never saved stays, so the text can be copied.
  function closeDeleted(deleted) {
    const closing = deleted.filter((t) => t.kind !== 'note' || !noteDocsRef.current.get(t.id)?.isDirty())
    if (!closing.length) return
    // A message about the user's own delete or undo already says so.
    if (closing.some(sameTab(activeRef.current)) && !undoMessageRef.current) flashToast(`This ${activeRef.current.kind} was deleted`)
    for (const t of closing) {
      closedRef.current.set(`${t.kind}-${t.id}`, sameTab(activeRef.current)(t))
      if (t.kind === 'note') forgetNote(t.id)
    }
    closeTabs(closing)
  }

  function togglePinTab(tab) {
    setTabs((prev) => prev.map((t) =>
      t.kind === tab.kind && t.id === tab.id ? { ...t, pinned: !t.pinned } : t
    ))
  }

  function openRandomNote() {
    const pool = notes.filter((n) => !n.archived)
    if (pool.length === 0) {
      flashToast('No notes to pick from')
      return
    }
    let pick = pool[Math.floor(Math.random() * pool.length)]
    if (pool.length > 1 && activeEntity?.kind === 'note' && pick.id === activeEntity.id) {
      const others = pool.filter((n) => n.id !== activeEntity.id)
      pick = others[Math.floor(Math.random() * others.length)]
    }
    openFromMenu({ kind: 'note', id: pick.id })
    flashToast(`Random note: ${pick.title || 'Untitled note'}`)
  }

  // ── Keyboard shortcuts (Ctrl+N new note, Ctrl+Enter toggle view/split, Ctrl+Alt+T daily note) ──
  useEffect(() => {
    function onKey(e) {
      const t = e.target
      const inEditable = t && (
        t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable ||
        (t.closest && t.closest('.cm-editor'))
      )
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && !e.shiftKey && !e.altKey && (e.key === 'n' || e.key === 'N')) {
        if (inEditable) return
        e.preventDefault()
        let folderId = null
        if (activeEntity?.kind === 'note' && activeNote) folderId = activeNote.folder_id ?? null
        else if (activeEntity?.kind === 'list' && activeList) folderId = activeList.folder_id ?? null
        ;(async () => {
          try {
            const n = await api.createNote({ title: 'Untitled note', body: '', folder_id: folderId })
            await loadTopLevel()
            openFromMenu({ kind: 'note', id: n.id })
          } catch (err) {
            setError(errorText(err))
          }
        })()
      } else if (ctrl && e.altKey && (e.key === 't' || e.key === 'T')) {
        if (inEditable) return
        e.preventDefault()
        openDailyNote()
      } else if (ctrl && !e.shiftKey && !e.altKey && (e.key === 'f' || e.key === 'F')) {
        // Search the note's text in the editor. With the cursor already in the
        // editor, CodeMirror has opened its panel itself.
        if (e.defaultPrevented || activeEntity?.kind !== 'note' || !activeNote) return
        e.preventDefault()
        if (editorMode === 'view') setEditorMode('split')
        requestAnimationFrame(() => {
          const cm = document.querySelector('[data-note-pane] .cm-editor')
          const view = cm && EditorView.findFromDOM(cm)
          if (view) openSearchPanel(view)
        })
      } else if (e.key === '?' && !ctrl && !e.altKey) {
        if (inEditable) return
        e.preventDefault()
        setHotkeysOpen(true)
      } else if (ctrl && e.key === 'Enter') {
        if (activeEntity?.kind !== 'note') return
        e.preventDefault()
        setEditorMode((m) => (m === 'view' ? 'split' : 'view'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeEntity?.kind, activeEntity?.id, activeNote, activeList, editorMode])

  useEscape((e) => {
    if (!e.defaultPrevented) setMenuOpen(false) // Escape may have ended a rename instead
  })

  const error = [...new Set(Object.values(errors).filter(Boolean))].join('\n')

  const rows = { list: lists, note: notes, board: boards, table: tables }
  const kind = activeEntity?.kind
  const openRow = rows[kind]?.find((r) => r.id === activeEntity.id)
  const viewName = kind === 'graph' ? 'Note graph' : openRow ? openRow.name || openRow.title || 'Untitled' : ''
  const recentRows = recent
    .map((r) => ({ kind: r.kind, entity: rows[r.kind]?.find((row) => row.id === r.id && !row.archived) }))
    .filter((r) => r.entity)

  const openTask = items?.find((i) => i.id === activeItemId)
  const chatContext = openRow ? {
    kind,
    id: openRow.id,
    icon: openRow.icon,
    label: openTask ? `${viewName} › ${openTask.title}` : viewName,
    taskId: openTask?.id,
  } : null
  const toggleChat = () => { setChatOpen((v) => !v); setMenuOpen(false) }

  // The right pane beside the view, and over it on narrow screens.
  const hasDetails = kind === 'list' || kind === 'note'
  const paneVisible = !!chatOpen || (hasDetails && !paneHidden)
  const paneCovers = !!chatOpen || (kind === 'list' ? !!activeItemId : kind === 'note' && notePaneOpen)

  function hidePane() {
    setChatOpen((v) => v && false)
    if (hasDetails) setPaneHidden(true)
  }
  function showPane() {
    if (!hasDetails) setChatOpen(true)
    else if (isNarrow()) setNotePaneOpen(true)
    else setPaneHidden(false)
  }
  function paneBack() {
    if (chatOpen) setChatOpen(false)
    else if (kind === 'list') setActiveItemId(null)
    else setNotePaneOpen(false)
  }

  return (
    <ViewContext.Provider value={{ folder: folders.find((f) => f.id === openRow?.folder_id)?.name, name: viewName }}>
    <div className="relative h-full flex flex-col">
      {/* Phones only: the sidebar opens below this bar. */}
      <header className="md:hidden shrink-0 h-14 flex items-center px-1.5 bg-surface-1">
        {activeEntity && (
          <button
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="ib w-11 h-11 text-ink-1"
          >
            <Icon name="menu" size={20} />
          </button>
        )}
        <div className={`flex-1 min-w-0 truncate text-[17px] leading-6 font-semibold ${activeEntity ? 'pl-1' : 'pl-3'}`}>
          {activeEntity ? viewName : 'Lists'}
        </div>
        <button onClick={toggleChat} aria-label="AI chat" aria-pressed={!!chatOpen} className="ib w-11 h-11"><Icon name="chat" size={20} /></button>
        <button onClick={() => setPaletteOpen(true)} aria-label="Search" className="ib w-11 h-11"><Icon name="search" size={20} /></button>
      </header>
      {menuOpen && activeEntity && (
        <div className="md:hidden absolute inset-0 top-14 z-30 bg-black/60" onClick={() => setMenuOpen(false)} />
      )}
      <WhatsNewModal />
      <AskDialog />
      <div className="flex-1 min-h-0 flex">
        <Sidebar
          className={!activeEntity ? 'flex w-full' : menuOpen ? 'flex w-[85%] max-w-sm shadow-2xl' : 'hidden'}
          collapsed={sidebarHidden}
          onCollapse={setSidebarHidden}
          adding={adding}
          setAdding={setAdding}
          folders={visible(folders)}
          lists={visible(lists)}
          notes={visible(notes)}
          boards={visible(boards)}
          tables={visible(tables)}
          openCounts={openCounts}
          activeEntity={activeEntity}
          onSelect={onSelect}
          onRefresh={refresh}
          onNoteRenamed={reloadActiveNote}
          onOpenSearch={() => setPaletteOpen(true)}
          onOpenDailyNote={openDailyNote}
          chatOpen={!!chatOpen}
          onToggleChat={toggleChat}
          onOpenRandomNote={openRandomNote}
          onOpenTemplatePicker={() => setTemplatePickerOpen(true)}
          onOpenWorkspaces={() => setWorkspacesOpen(true)}
          onOpenCustomCSS={() => setCssOpen(true)}
          onOpenStats={() => setStatsOpen(true)}
          onOpenCalendar={() => setCalendarOpen(true)}
          recent={recentRows}
          showArchived={showArchived}
          onToggleArchived={() => setShowArchived(!showArchived)}
        />

        <div className="relative flex-1 min-w-0 flex">
          <main className="flex-1 min-w-0 flex flex-col">
            <TabBar
              tabs={tabs}
              activeEntity={activeEntity}
              lists={lists}
              notes={notes}
              boards={boards}
              tables={tables}
              onSelect={onSelect}
              onClose={closeTab}
              onTogglePin={togglePinTab}
            >
              <button
                type="button"
                onClick={showPane}
                aria-label="Show right sidebar"
                title="Show right sidebar"
                className={`ib self-center ${paneVisible ? 'lg:hidden' : ''} ${kind === 'list' ? 'max-lg:hidden' : ''}`}
              >
                <Icon name="sidebar-right" />
              </button>
            </TabBar>
            <div className="flex-1 min-h-0 flex">
              {kind === 'graph' ? (
                <div className="flex-1 min-w-0 flex flex-col">
                  <NoteGraph onSelect={(e) => setActiveEntity(e)} />
                </div>
              ) : kind === 'board' ? (
                <div className="flex-1 min-w-0 flex flex-col">
                  <BoardView boardId={activeEntity.id} onOpenEntity={(e) => setActiveEntity(e)} onToast={flashToast} onTableCreated={loadTopLevel} />
                </div>
              ) : kind === 'table' ? (
                <TableGrid key={activeEntity.id} tableId={activeEntity.id} />
              ) : kind === 'note' ? (
                <div className="flex-1 min-w-0 flex flex-col" data-note-pane>
                  {!activeNote ? <><ViewHeader /><div className="px-4 md:px-6 py-2 text-ink-4">{failed ? `Could not load the note: ${failed}` : 'Loading…'}</div></> : <NoteEditor
                    key={activeNote.id}
                    note={activeNote}
                    doc={noteDocsRef.current.get(activeNote.id)}
                    mode={editorMode}
                    onModeChange={setEditorMode}
                    onChange={handleNoteChange}
                    onWikilinkClick={handleWikilinkClick}
                    onWikilinkOpenInBackground={handleWikilinkOpenInBackground}
                    onNoteSelect={(id) => setActiveEntity({ kind: 'note', id })}
                    onEmbedFetch={handleEmbedFetch}
                    onExtracted={() => { loadTopLevel(); flashToast('Extracted to new note') }}
                    onOpenPane={() => setNotePaneOpen(true)}
                  />}
                </div>
              ) : kind === 'list' ? (
                <ItemList
                  list={activeList}
                  items={items}
                  failed={failed}
                  lists={liveLists}
                  persons={persons}
                  activeItemId={activeItemId}
                  onSelectItem={(id) => {
                    if (id === null) closedRef.current.set(`task-${activeItemId}`, true) // it was deleted
                    else showDetails()
                    if (id !== activeItemId) setError(null)
                    setActiveItemId(id)
                  }}
                  onRefresh={() => { loadItems(activeEntity?.id); refresh() }}
                  onCompile={activeList ? () => setCompileOpen(true) : null}
                />
              ) : (
                <Start
                  recent={recentRows}
                  onNew={(k) => { setSidebarHidden(false); setAdding({ kind: k, at: 'top' }) }}
                  onSelect={onSelect}
                />
              )}
            </div>
          </main>

          <RightPane
            kind={kind}
            name={viewName}
            visible={paneVisible}
            covering={paneCovers}
            chatOpen={!!chatOpen}
            onChat={setChatOpen}
            onHide={hidePane}
            onBack={paneBack}
            details={kind === 'list' ? (
              <ItemDetail
                itemId={activeItemId}
                persons={persons}
                onChange={() => { setError(null); loadItems(activeEntity?.id) }}
                onError={setError}
                onClose={() => setActiveItemId(null)}
              />
            ) : kind === 'note' && (
              <NotesRightPane
                note={activeNote}
                onJump={() => {
                  if (!isNarrow()) return
                  setNotePaneOpen(false)
                  if (editorMode === 'source') setEditorMode('view') // headings are only found there
                }}
                onSelect={(id) => openFromMenu({ kind: 'note', id })}
                onTagRenamed={reloadActiveNote}
              />
            )}
            // Stays mounted when hidden, so changes the AI makes still show up.
            chat={chatOpen !== null && (
              <AiChatPanel
                open={chatOpen}
                context={chatContext}
                saveNow={saveForChat}
                onOpen={onSelect}
                onWikilinkClick={(title, anchor) => { uncoverView(); handleWikilinkClick(title, anchor) }}
                onEmbedFetch={handleEmbedFetch}
              />
            )}
          />
        </div>
      </div>

      {/* The views put their counts here (StatusItems). */}
      <footer id="status-bar" className="hidden md:flex shrink-0 h-7 touch:h-11 items-center gap-4 pl-14 pr-3 bg-surface-0 text-xs text-ink-3 tabular-nums" />

      {/* Above dialogs: an action confirmed in one can fail. Beside the right pane, and where that covers
          the view above the chat's field; on phones above the list's add form. AiJobToast puts itself here too. */}
      <div id="messages" className={`fixed z-[210] left-4 right-4 md:left-auto md:w-80 space-y-2 pointer-events-none ${paneVisible ? 'lg:right-[336px]' : ''} ${chatOpen ? 'bottom-52 lg:bottom-12' : 'bottom-20 md:bottom-12'}`}>
        {error && (
          <div role="alert" className={`${TOAST} text-semantic-danger`}>
            <span className="flex-1 min-w-0 py-1 break-words whitespace-pre-line">{error}</span>
            <button onClick={() => setErrors({})} className="ib" aria-label="Dismiss" title="Dismiss"><Icon name="close" /></button>
          </div>
        )}
        {undoMessage && (
          <div role="status" className={TOAST}>
            <span className="flex-1 min-w-0 py-1 break-words">{undoMessage.text}</span>
            {undoMessage.id && (
              <button onClick={() => { setUndoMessage(null); api.history.undo(undoMessage.id) }} className="btn text-brand-cobalt-300">
                Undo
              </button>
            )}
          </div>
        )}
        {toast && <div role="status" className={TOAST}><span className="py-1 min-w-0 break-words">{toast}</span></div>}
      </div>
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onJump={onSelect}
      />
      <HotkeysModal open={hotkeysOpen} onClose={() => setHotkeysOpen(false)} />
      <CustomCSSModal open={cssOpen} onClose={() => setCssOpen(false)} />
      <VaultStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
      <DailyCalendarModal
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        onOpenDailyNote={(iso) => { setCalendarOpen(false); openDailyNote(iso); }}
      />
      <WorkspacesModal
        open={workspacesOpen}
        onClose={() => setWorkspacesOpen(false)}
        tabs={tabs}
        activeEntity={activeEntity}
        onRestore={(w) => {
          const exists = (t) => rows[t.kind]?.some((row) => row.id === t.id)
          setTabs((w.tabs || []).filter(exists))
          openFromMenu(w.activeEntity?.kind === 'graph' || (w.activeEntity && exists(w.activeEntity)) ? w.activeEntity : null)
          setActiveItemId(null)
        }}
      />
      <NoteTemplatePicker
        open={templatePickerOpen}
        folderId={
          activeEntity?.kind === 'note' && activeNote ? activeNote.folder_id :
          activeEntity?.kind === 'list' && activeList ? activeList.folder_id :
          null
        }
        onClose={() => setTemplatePickerOpen(false)}
        onCreated={async (n) => { await loadTopLevel(); openFromMenu({ kind: 'note', id: n.id }); }}
      />
      {compileOpen && activeList && (
        <CompileDialog
          listId={activeList.id}
          listName={activeList.name}
          onClose={() => setCompileOpen(false)}
          onRefresh={() => loadItems(activeList.id)}
        />
      )}
    </div>
    </ViewContext.Provider>
  )
}

const TOAST = 'pop pointer-events-auto flex items-start gap-2 pl-3 pr-1.5 py-1.5 touch:text-[15px]'

// Nothing is open. Phones show the sidebar over the whole screen instead.
function Start({ recent, onNew, onSelect }) {
  return (
    <section className="flex-1 min-w-0 overflow-y-auto bg-surface-2 px-6 py-16">
      <div className="mx-auto max-w-lg">
        <h1 className="text-xl font-semibold">Start something new</h1>
        <div className="mt-4 flex flex-wrap gap-2">
          {Object.entries(KINDS).map(([kind, { label }]) => (
            <button key={kind} type="button" onClick={() => onNew(kind)} className="btn btn-soft min-h-9 px-3.5 gap-2">
              <EntityIcon kind={kind} /> New {label.toLowerCase()}
            </button>
          ))}
        </div>
        {recent.length > 0 && (
          <>
            <h2 className="mt-10 mb-1 font-semibold">Recent</h2>
            <ul className="-mx-2">
              {recent.map(({ kind, entity }) => (
                <li key={`${kind}-${entity.id}`}>
                  <button
                    type="button"
                    onClick={() => onSelect({ kind, id: entity.id })}
                    className="flex w-full items-center gap-2.5 min-h-8 touch:min-h-11 px-2 rounded-md text-left text-sm text-ink-2 hover:bg-surface-3 hover:text-ink-1"
                  >
                    <EntityIcon kind={kind} icon={entity.icon} />
                    <span className="truncate">{entity.name || entity.title || 'Untitled'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
