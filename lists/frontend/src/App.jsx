import { useCallback, useEffect, useRef, useState } from 'react'
import { EditorView } from '@codemirror/view'
import { openSearchPanel } from '@codemirror/search'
import * as api from './api'
import { useLiveChanges, useLivePolling } from './live'
import Sidebar from './components/Sidebar'
import ItemList from './components/ItemList'
import ItemDetail from './components/ItemDetail'
import CompileDialog from './components/CompileDialog'
import NoteEditor from './components/notes/NoteEditor'
import { createNoteDoc } from './components/notes/noteDoc'
import AiChatPanel from './components/notes/AiChatPanel'
import NoteToolbar from './components/notes/NoteToolbar'
import NotesRightPane from './components/notes/NotesRightPane'
import NoteGraph from './components/notes/NoteGraph'
import NoteTemplatePicker from './components/notes/NoteTemplatePicker'
import TabBar from './components/TabBar'
import HotkeysModal from './components/HotkeysModal'
import WorkspacesModal from './components/WorkspacesModal'
import CustomCSSModal, { applyStoredCSS } from './components/CustomCSSModal'
import VaultStatsModal from './components/VaultStatsModal'
import DailyCalendarModal from './components/DailyCalendarModal'
import BoardView from './components/boards/BoardView.jsx'
import TableGrid from './components/tables/TableGrid.jsx'
import CommandPalette from './components/search/CommandPalette.jsx'
import WhatsNewModal from './components/WhatsNewModal'

export default function App() {
  const [folders, setFolders] = useState([])
  const [lists, setLists] = useState([])
  const [notes, setNotes] = useState([])
  const [boards, setBoards] = useState([])
  const [tables, setTables] = useState([])
  const [items, setItems] = useState([])
  const [persons, setPersons] = useState([])
  const [activeEntity, setActiveEntity] = useState(null) // {kind:'list'|'note'|'board'|'table', id}
  const [activeItemId, setActiveItemId] = useState(null)
  const [activeNote, setActiveNote] = useState(null)
  const [error, setError] = useState(null)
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
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false)
  const [hotkeysOpen, setHotkeysOpen] = useState(false)
  const [workspacesOpen, setWorkspacesOpen] = useState(false)
  const [cssOpen, setCssOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(() => {
    try { return localStorage.getItem('lists_show_archived') === '1' } catch { return false }
  })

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

  async function loadTopLevel() {
    try {
      const [f, l, n, b, t, p] = await Promise.all([
        api.getFolders(showArchived),
        api.getLists({ include_archived: showArchived }),
        api.getNotes({ archived: showArchived }),
        api.listBoards({ archived: showArchived }),
        api.listTables({ archived: showArchived }),
        api.getPersons(),
      ])
      setFolders(f)
      setLists(l)
      setNotes(n)
      setBoards(b)
      setTables(t)
      setPersons(p)
      setError(null)
    } catch (e) {
      setError(e.message || 'Failed to load')
    }
  }

  // Answers can arrive after the user has moved on.
  const isOpen = (kind, id) => activeRef.current?.kind === kind && activeRef.current.id === id

  async function loadItems(listId) {
    if (!listId) { setItems([]); return }
    try {
      const loaded = await api.getItems({ list_id: listId })
      if (isOpen('list', listId)) setItems(loaded)
    } catch (e) {
      setError(e.message || 'Failed to load items')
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
          onNote: (fresh) => setActiveNote((cur) => (cur?.id === id ? fresh : cur)),
          onError: (e, unsaved) => handleNoteError(id, e, unsaved),
        }))
      }
      if (isOpen('note', id)) setActiveNote(note)
    } catch (e) {
      setError(e.message || 'Failed to load note')
    }
  }

  function handleNoteError(id, e, unsaved) {
    if (e.response?.status === 404 && !unsaved) {
      noteDocsRef.current.delete(id)
      if (isOpen('note', id)) {
        setActiveEntity(null)
        flashToast('This note was deleted')
      }
      return
    }
    setError(unsaved ? `Note not saved: ${e.message}` : (e.message || 'Failed to load note'))
  }

  const activeDoc = () => noteDocsRef.current.get(activeRef.current?.kind === 'note' ? activeRef.current.id : null)

  // A rename or Claude may have changed the open note on the server.
  async function reloadActiveNote() { await activeDoc()?.sync() }

  useLivePolling()
  useLiveChanges(() => {
    loadTopLevel()
    if (activeEntity?.kind === 'list') loadItems(activeEntity.id)
    reloadActiveNote()
  })

  // Text that could not be saved is tried again, also for notes no longer open.
  useEffect(() => {
    const timer = setInterval(() => {
      for (const doc of noteDocsRef.current.values()) if (doc.isDirty()) doc.sync()
    }, 5000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => { loadTopLevel() }, [showArchived])

  function toggleShowArchived() {
    setShowArchived((v) => {
      try { localStorage.setItem('lists_show_archived', v ? '0' : '1') } catch {}
      return !v
    })
  }
  // Archived lists stay out of "move to" / "extract to" pickers.
  const liveLists = lists.filter((l) => !l.archived)

  useEffect(() => {
    if (!activeEntity) { setItems([]); setActiveNote(null); return }
    if (activeEntity.kind === 'list') {
      setActiveNote(null)
      loadItems(activeEntity.id)
    } else if (activeEntity.kind === 'note') {
      setItems([])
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

  function onSelect({ kind, id, itemId = null }) {
    setActiveEntity({ kind, id })
    setActiveItemId(itemId)
  }

  // ── Note handlers ─────────────────────────────────────────────────────────
  // For everything but the text, which the note's noteDoc saves.
  async function handleNoteChange(partial) {
    if (!activeNote) return
    try {
      const updated = await api.updateNote(activeNote.id, partial)
      setActiveNote((cur) => (cur?.id === updated.id ? updated : cur))
      await loadTopLevel()
    } catch (e) {
      setError(e.message || 'Failed to save note')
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
            if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }, 250)
        }
        return
      }
      if (window.confirm(`Create note "${title}"?`)) {
        const n = await api.createNote({ title, body: '', folder_id: activeNote?.folder_id ?? null })
        await loadTopLevel()
        setActiveEntity({ kind: 'note', id: n.id })
      }
    } catch (e) {
      setError(e.message || 'Wikilink resolve failed')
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
      setError(e.message || 'Wikilink resolve failed')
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

  // Claude must read what is on screen, so save what is still being typed.
  async function flushNote() { await activeDoc()?.flush() }

  // On phones the chat covers the note it opens.
  const closeChatOnPhone = () => { if (window.innerWidth < 768) setChatOpen(false) }

  async function handleChatChangedNotes() {
    await loadTopLevel()
    await reloadActiveNote()
  }

  async function openDailyNote(date) {
    try {
      const n = await api.getOrCreateDailyNote(date)
      await loadTopLevel()
      setActiveEntity({ kind: 'note', id: n.id })
    } catch (e) {
      setError(e.message || 'Failed to open daily note')
    }
  }

  function closeTab(tab) {
    setTabs((prev) => {
      const next = prev.filter((t) => !(t.kind === tab.kind && t.id === tab.id))
      const isActive = activeEntity?.kind === tab.kind && activeEntity.id === tab.id
      if (isActive) {
        const fallback = next[next.length - 1]
        setActiveEntity(fallback ? { kind: fallback.kind, id: fallback.id } : null)
      }
      return next
    })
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
    setActiveEntity({ kind: 'note', id: pick.id })
    flashToast(`🎲 ${pick.title || 'Untitled note'}`)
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
            setActiveEntity({ kind: 'note', id: n.id })
          } catch (err) {
            setError(err.message || 'Create note failed')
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
      } else if (e.key === 'Escape' && hotkeysOpen) {
        setHotkeysOpen(false)
      } else if (ctrl && e.key === 'Enter') {
        if (activeEntity?.kind !== 'note') return
        e.preventDefault()
        setEditorMode((m) => (m === 'view' ? 'split' : 'view'))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeEntity?.kind, activeEntity?.id, activeNote, activeList, hotkeysOpen, editorMode])

  return (
    <div className="h-full flex flex-col md:flex-row">
      <WhatsNewModal />
      <Sidebar
        folders={folders}
        lists={lists}
        notes={notes}
        boards={boards}
        tables={tables}
        activeEntity={activeEntity}
        onSelect={onSelect}
        onRefresh={loadTopLevel}
        onNoteRenamed={reloadActiveNote}
        onOpenSearch={() => setPaletteOpen(true)}
        onOpenDailyNote={openDailyNote}
        onOpenRandomNote={openRandomNote}
        onOpenTemplatePicker={() => setTemplatePickerOpen(true)}
        onOpenWorkspaces={() => setWorkspacesOpen(true)}
        onOpenCustomCSS={() => setCssOpen(true)}
        onOpenStats={() => setStatsOpen(true)}
        onOpenCalendar={() => setCalendarOpen(true)}
        recent={recent}
        showArchived={showArchived}
        onToggleArchived={toggleShowArchived}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TabBar
          tabs={tabs}
          activeEntity={activeEntity}
          lists={lists}
          notes={notes}
          boards={boards}
          tables={tables}
          onSelect={(e) => setActiveEntity(e)}
          onClose={closeTab}
          onTogglePin={togglePinTab}
        />
        <div className="flex-1 min-h-0 flex">

      {activeEntity?.kind === 'graph' ? (
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="border-b border-line-1 bg-surface-1 px-4 py-2 text-sm text-ink-2">
            🕸️ Note graph
          </div>
          <div className="flex-1 min-h-0">
            <NoteGraph onSelect={(e) => setActiveEntity(e)} />
          </div>
        </div>
      ) : activeEntity?.kind === 'board' ? (
        <div className="flex-1 min-w-0 flex flex-col">
          <BoardView boardId={activeEntity.id} onOpenEntity={(e) => setActiveEntity(e)} onToast={flashToast} onTableCreated={loadTopLevel} />
        </div>
      ) : activeEntity?.kind === 'table' ? (
        <TableGrid key={activeEntity.id} tableId={activeEntity.id} />
      ) : activeEntity?.kind === 'note' ? (
        <div className="flex-1 min-w-0 flex flex-col">
          <NoteToolbar note={activeNote} chatOpen={!!chatOpen} onToggleChat={() => setChatOpen((v) => !v)} />
          <div className="flex-1 min-h-0" data-note-pane>
            <NoteEditor
              key={activeNote?.id}
              note={activeNote}
              doc={noteDocsRef.current.get(activeNote?.id)}
              mode={editorMode}
              onModeChange={setEditorMode}
              onChange={handleNoteChange}
              onWikilinkClick={handleWikilinkClick}
              onWikilinkOpenInBackground={handleWikilinkOpenInBackground}
              onNoteSelect={(id) => setActiveEntity({ kind: 'note', id })}
              onEmbedFetch={handleEmbedFetch}
              onExtracted={() => { loadTopLevel(); flashToast('Extracted to new note') }}
            />
          </div>
        </div>
      ) : (
        <ItemList
          list={activeList}
          items={items}
          lists={liveLists}
          persons={persons}
          activeItemId={activeItemId}
          onSelectItem={setActiveItemId}
          onRefresh={() => { loadItems(activeEntity?.id); loadTopLevel() }}
          onCompile={activeList ? () => setCompileOpen(true) : null}
        />
      )}

      {['board', 'table', 'graph'].includes(activeEntity?.kind) ? null : activeEntity?.kind === 'note' ? (
        <NotesRightPane
          note={activeNote}
          onSelect={(id) => setActiveEntity({ kind: 'note', id })}
          onTagRenamed={reloadActiveNote}
        />
      ) : (
        <ItemDetail
          itemId={activeItemId}
          persons={persons}
          onChange={() => loadItems(activeEntity?.id)}
          onClose={() => setActiveItemId(null)}
        />
      )}
      {/* Stays mounted when hidden, so changes Claude makes still show up. */}
      {chatOpen !== null && (
        <AiChatPanel
          open={chatOpen && activeEntity?.kind === 'note'}
          note={activeEntity?.kind === 'note' ? activeNote : null}
          saveNow={flushNote}
          onNotesChanged={handleChatChangedNotes}
          onOpenNote={(id) => { closeChatOnPhone(); setActiveEntity({ kind: 'note', id }) }}
          onWikilinkClick={(title, anchor) => { closeChatOnPhone(); handleWikilinkClick(title, anchor) }}
          onEmbedFetch={handleEmbedFetch}
          onClose={() => setChatOpen(false)}
        />
      )}
        </div>
      </div>

      {error && (
        <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-80 bg-[rgba(239,68,68,0.18)] text-semantic-danger px-3 py-2 rounded text-sm">
          {error}
        </div>
      )}
      {toast && (
        <div className="fixed bottom-4 left-4 right-4 md:left-auto md:right-4 md:w-80 bg-surface-2 border border-line-1 text-ink-1 px-3 py-2 rounded text-sm shadow-lg">
          {toast}
        </div>
      )}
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
          setTabs(w.tabs || [])
          setActiveEntity(w.activeEntity || null)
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
        onCreated={async (n) => { await loadTopLevel(); setActiveEntity({ kind: 'note', id: n.id }); }}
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
  )
}
