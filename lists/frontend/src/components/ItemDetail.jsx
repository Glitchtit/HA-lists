import { useEffect, useRef, useState } from 'react'
import * as api from '../api'
import { useLiveChanges } from '../live'
import { merge } from '../merge'
import AiJobToast from './AiJobToast'
import ContextMenu from './ContextMenu'
import ConfirmDialog from './ConfirmDialog'
import InlineEditLabel from './InlineEditLabel'
import { errorText } from './notes/errorText'

const TONES = ['formal', 'casual', 'concise', 'kind', 'firm']
const TAG_COLORS = ['#64748b', '#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899']

// Fields the user edits here before they are saved.
const DRAFTS = ['title', 'notes', 'spiciness', 'due_at']
// item id → { item, saved }: text that could not be saved, kept while other items are open.
const unsaved = new Map()
// item id → its last save, so a reopened item waits for the answer.
const saving = new Map()
const same = (a, b) => (a || '') === (b || '')
api.history.beforeUndo(() => Promise.all(saving.values()))

export default function ItemDetail(props) {
  const [job, setJob] = useState(null) // the last breakdown: { taskId, itemId, title, running }
  const reloadRef = useRef(null)
  const ended = () => setJob(cur => cur && { ...cur, running: false })
  return (
    <>
      {/* The key gives every item its own panel, so late answers never land in another item. */}
      <Panel
        key={props.itemId}
        {...props}
        reloadRef={reloadRef}
        breakingDown={!!job?.running && job.itemId === props.itemId}
        onBreakdown={setJob}
      />
      {job && (
        <AiJobToast
          key={job.taskId}
          taskId={job.taskId}
          label={`Breaking down “${job.title}”`}
          onDone={() => { ended(); reloadRef.current?.(); props.onChange?.() }}
          onError={ended}
          onDismiss={() => setJob(null)}
        />
      )}
    </>
  )
}

// A date typed on the keyboard is saved on leaving the field: half-typed, it reads as empty.
function DueInput({ value, onSave }) {
  const [draft, setDraft] = useState(null) // null while nobody is editing
  const typing = useRef(false)
  return (
    <input
      type="datetime-local"
      value={draft ?? value}
      onPointerDown={() => { typing.current = false }}
      onKeyDown={() => { typing.current = true; setDraft(cur => cur ?? value) }}
      onChange={e => {
        const picked = !typing.current && !e.target.validity.badInput
        setDraft(picked ? null : e.target.value)
        if (picked) onSave(e.target.value || null)
      }}
      onBlur={e => {
        typing.current = false
        if (e.target.validity.badInput) return
        setDraft(null)
        if (e.target.value !== value) onSave(e.target.value || null)
      }}
      className="mt-1 w-full px-2 py-1 bg-surface-2 border border-line-1 rounded text-sm"
    />
  )
}

function Panel({ itemId, persons, onChange, onError, onClose, reloadRef, breakingDown, onBreakdown }) {
  const [item, setItem] = useState(null)
  const [subtasks, setSubtasks] = useState([])
  const [newSub, setNewSub] = useState('')
  const [newTag, setNewTag] = useState('')
  const [aiBusy, setAiBusy] = useState(null)
  const [aiError, setAiError] = useState(null)
  const [tone, setTone] = useState('formal')
  const [menu, setMenu] = useState(null)           // { kind: 'subtask'|'tag', id|name, x, y }
  const [confirm, setConfirm] = useState(null)
  const [editingSubId, setEditingSubId] = useState(null)
  const itemRef = useRef(null)
  itemRef.current = item
  const savedRef = useRef(null) // the item as the server last had it

  function edit(fields) {
    itemRef.current = { ...itemRef.current, ...fields }
    setItem(itemRef.current)
  }

  // Show the server's copy, except for text still being typed. `sent` holds
  // the fields this copy is the answer to.
  function accept(fresh, sent = {}) {
    const cur = itemRef.current
    if (cur?.id !== fresh.id) return
    const typing = Object.fromEntries(DRAFTS
      .filter(f => !same(cur[f], f in sent ? sent[f] : savedRef.current[f]))
      .map(f => [f, cur[f]]))
    const base = Object.fromEntries(Object.keys(typing).map(f => [f, f in sent ? sent[f] : savedRef.current[f]]))
    savedRef.current = { ...fresh, ...base }
    edit({ ...fresh, ...typing })
  }

  async function reload() {
    if (!itemId) return
    try {
      const [i, s] = await Promise.all([api.getItem(itemId), api.getSubtasks(itemId)])
      if (itemRef.current?.id !== itemId) return
      accept(i)
      setSubtasks(s)
    } catch (e) {
      if (e.response?.status === 404 && itemRef.current?.id === itemId) onClose?.()
    }
  }
  reloadRef.current = reload
  useLiveChanges(reload)

  useEffect(() => {
    if (!itemId) { setItem(null); setSubtasks([]); return }
    let active = true
    Promise.resolve(saving.get(itemId)).then(() => Promise.all([api.getItem(itemId), api.getSubtasks(itemId)])).then(([i, s]) => {
      if (!active) return
      const kept = unsaved.get(itemId)
      savedRef.current = kept?.saved || i
      itemRef.current = kept?.item || i
      accept(i)
      setSubtasks(s)
    }).catch(e => {
      if (!active) return
      onError?.(errorText(e))
      onClose?.()
    })
    return () => { active = false }
  }, [itemId])

  if (!itemId || !item) {
    return (
      <aside className={`${itemId ? 'flex w-full' : 'hidden lg:flex'} lg:w-96 border-l border-line-1 items-center justify-center text-ink-4`}>
        {itemId ? 'Loading…' : 'Select an item to see details.'}
      </aside>
    )
  }

  const isDirty = (f) => !same(itemRef.current[f], savedRef.current[f])

  // One save at a time, so an answer always belongs to the newest text.
  // `run` returns false when there was nothing to save.
  function save(run) {
    const kind = `item-${item.id}`
    const result = Promise.resolve(saving.get(item.id)).then(run).then((sent) => {
      if (sent === false) {
        if (!DRAFTS.some(isDirty) && unsaved.delete(item.id)) onError?.(null, kind)
        return
      }
      onError?.(null, kind)
      onChange?.()
      if (unsaved.delete(item.id)) DRAFTS.forEach(commit) // saving works again: send the rest
    }, e => {
      if (!DRAFTS.some(isDirty)) { onError?.(errorText(e)); return }
      unsaved.set(item.id, { item: itemRef.current, saved: savedRef.current })
      onError?.(`“${savedRef.current.title}” not saved: ${errorText(e)}`, kind)
    })
    saving.set(item.id, result)
    return result
  }

  const patch = (fields) => save(async () => accept(await api.updateItem(item.id, fields), fields))

  // Leaving a field saves it only if it was changed. Compared when its turn
  // comes: until then an earlier save may still be on its way.
  function commit(field) {
    save(async () => {
      if (!isDirty(field)) return false
      if (field !== 'notes') {
        const fields = { [field]: itemRef.current[field] }
        accept(await api.updateItem(item.id, fields), fields)
        return
      }
      const mine = itemRef.current.notes || ''
      const base = savedRef.current.notes || ''
      // A closing page has no time to ask.
      const theirs = api.leaving ? base : (await api.getItem(item.id)).notes || ''
      accept(await api.updateItem(item.id, { notes: merge(base, mine, theirs) }), { notes: mine })
    })
  }

  async function addSubtask(e) {
    e.preventDefault()
    const title = newSub.trim()
    if (!title) return
    setNewSub('')
    try {
      await api.createSubtask({ item_id: item.id, title })
    } catch (err) {
      setNewSub(cur => cur || title)
      throw err
    }
    setSubtasks(await api.getSubtasks(item.id))
  }

  async function toggleSub(st) {
    await api.toggleSubtask(st.id)
    setSubtasks(await api.getSubtasks(item.id))
  }

  async function addTag(e) {
    e.preventDefault()
    const name = newTag.trim().replace(/^#+/, '')
    if (!name) return
    try {
      const next = await api.attachTag(item.id, name)
      edit({ tags: next.tags })
      setNewTag(cur => cur === newTag ? '' : cur)
      onChange?.()
    } catch (err) {
      onError?.(`Could not add tag "${name}": ${errorText(err)}`)
    }
  }

  async function removeTag(name) {
    try {
      const next = await api.detachTag(item.id, name)
      edit({ tags: next.tags })
      onChange?.()
    } catch (err) {
      onError?.(`Could not remove tag "${name}": ${errorText(err)}`)
    }
  }

  async function runBreakdown() {
    setAiError(null); setAiBusy('breakdown')
    try {
      const { task_id } = await api.aiBreakdown(item.id, item.spiciness)
      onBreakdown({ taskId: task_id, itemId: item.id, title: item.title, running: true })
    } catch (e) {
      setAiError(errorText(e))
    } finally {
      setAiBusy(null)
    }
  }

  async function runEstimate() {
    setAiError(null); setAiBusy('estimate')
    try {
      const r = await api.aiEstimate(item.id)
      edit({ estimate_min: r.estimate_min, estimate_max: r.estimate_max })
      onChange?.()
    } catch (e) {
      setAiError(errorText(e))
    } finally {
      setAiBusy(null)
    }
  }

  async function runFormalize() {
    if (!item.notes?.trim()) { setAiError('Nothing to formalize — notes are empty'); return }
    setAiError(null); setAiBusy('formalize')
    try {
      const r = await api.aiFormalize(item.notes, tone)
      const now = await api.getItem(item.id)
      if (itemRef.current.notes !== item.notes || now.notes !== item.notes) {
        setAiError('The notes changed while they were being formalized. Try again.')
        return
      }
      edit({ notes: r.text })
      await patch({ notes: r.text })
    } catch (e) {
      setAiError(errorText(e))
    } finally {
      setAiBusy(null)
    }
  }

  async function deleteSubtaskConfirm(st) {
    setConfirm({
      title: `Delete subtask "${st.title}"?`,
      danger: true,
      onConfirm: async () => {
        await api.history.offer(`Deleted “${st.title}”`, () => api.deleteSubtask(st.id))
        setConfirm(null)
        setSubtasks(await api.getSubtasks(item.id))
      },
    })
  }

  async function deleteTagGlobally(name) {
    const tags = await api.getTags()
    const tag = tags.find(t => t.name === name)
    if (!tag) return
    setConfirm({
      title: `Delete tag "#${name}" globally?`,
      message: 'This will remove the tag from every item it is attached to.',
      danger: true,
      onConfirm: async () => {
        await api.history.offer(`Deleted tag “#${name}”`, () => api.deleteTag(tag.id))
        setConfirm(null)
        edit({ tags: (itemRef.current.tags || []).filter(t => t !== name) })
        onChange?.()
      },
    })
  }

  async function renameTag(name) {
    const fresh = window.prompt(`Rename tag "${name}" to:`, name)
    if (!fresh || fresh.trim() === '' || fresh === name) return
    const tags = await api.getTags()
    const tag = tags.find(t => t.name === name)
    if (!tag) return
    try {
      await api.updateTag(tag.id, { name: fresh.trim() })
    } catch (e) {
      if (e.response?.status === 409) {
        onError?.(`Tag "${fresh}" already exists.`)
        return
      }
      throw e
    }
    edit({ tags: (await api.getItem(item.id)).tags })
    onChange?.()
  }

  async function recolorTag(name, color) {
    const tags = await api.getTags()
    const tag = tags.find(t => t.name === name)
    if (!tag) return
    await api.updateTag(tag.id, { color })
  }

  const menuSubtask = menu?.kind === 'subtask' ? subtasks.find(s => s.id === menu.id) : null
  const subtaskMenuItems = menuSubtask ? [
    { label: 'Rename', icon: '✏️', onClick: () => setEditingSubId(menuSubtask.id) },
    {
      label: menuSubtask.status === 'completed' ? 'Reopen' : 'Complete', icon: '✔️',
      onClick: () => toggleSub(menuSubtask),
    },
    { separator: true },
    { label: 'Delete', icon: '🗑️', danger: true, onClick: () => deleteSubtaskConfirm(menuSubtask) },
  ] : []

  const tagMenuItems = menu?.kind === 'tag' ? [
    { label: 'Rename', icon: '✏️', onClick: () => renameTag(menu.name) },
    {
      label: 'Change color', icon: '🎨',
      children: TAG_COLORS.map(c => ({
        label: '●', onClick: () => recolorTag(menu.name, c),
      })),
    },
    { label: 'Detach from item', icon: '⊖', onClick: () => removeTag(menu.name) },
    { separator: true },
    { label: 'Delete tag globally', icon: '🗑️', danger: true, onClick: () => deleteTagGlobally(menu.name) },
  ] : []

  return (
    <aside className="w-full lg:w-96 bg-surface-1 border-l border-line-1 overflow-y-auto">
      <div className="p-4 max-md:py-1 border-b border-line-1 flex items-start touch:items-center gap-2">
        <input
          value={item.title}
          onChange={e => edit({ title: e.target.value })}
          onBlur={() => commit('title')}
          className="flex-1 min-w-0 bg-transparent text-lg font-semibold outline-none"
        />
        {onClose && (
          <button onClick={onClose} aria-label="Close" className="touch:w-11 touch:h-11 touch:-mr-2 text-ink-4 hover:text-white lg:hidden">✕</button>
        )}
      </div>

      <div className="p-4 space-y-4">
        <label className="block">
          <span className="text-xs uppercase text-ink-3">Notes</span>
          <textarea
            value={item.notes || ''}
            onChange={e => edit({ notes: e.target.value })}
            onBlur={() => commit('notes')}
            rows={4}
            className="mt-1 w-full px-2 py-1 bg-surface-2 border border-line-1 rounded text-sm"
          />
        </label>

        <label className="block">
          <span className="text-xs uppercase text-ink-3">
            Spiciness {'🌶️'.repeat(item.spiciness)}
          </span>
          <input
            type="range"
            min={1}
            max={5}
            value={item.spiciness}
            onChange={e => edit({ spiciness: Number(e.target.value) })}
            onKeyUp={() => commit('spiciness')}
            onMouseUp={() => commit('spiciness')}
            onTouchEnd={() => commit('spiciness')}
            className="w-full spice"
          />
        </label>

        <label className="block">
          <span className="text-xs uppercase text-ink-3">Assigned to</span>
          <select
            value={item.assigned_to || ''}
            onChange={e => patch({ assigned_to: e.target.value || null })}
            className="mt-1 w-full px-2 py-1 bg-surface-2 border border-line-1 rounded text-sm"
          >
            <option value="">— Anyone —</option>
            {persons.map(p => (
              <option key={p.entity_id} value={p.entity_id}>{p.name}</option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-xs uppercase text-ink-3">Due</span>
          <DueInput
            value={!item.due_at ? '' : item.due_at.length === 10 ? `${item.due_at}T00:00` : item.due_at.slice(0, 16)}
            onSave={due_at => { edit({ due_at }); commit('due_at') }}
          />
        </label>

        <div>
          <span className="text-xs uppercase text-ink-3">Tags</span>
          <div className="flex flex-wrap gap-1 mt-1 mb-2">
            {(item.tags || []).map(t => (
              <span
                key={t}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ kind: 'tag', name: t, x: e.clientX, y: e.clientY }) }}
                className="long-press inline-flex items-center gap-1 px-2 py-0.5 touch:py-0 touch:pr-0 touch:text-sm bg-surface-2 border border-line-1 rounded text-xs cursor-context-menu"
              >
                #{t}
                <button onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`} className="text-ink-4 hover:text-white">×</button>
              </span>
            ))}
          </div>
          <form onSubmit={addTag} className="flex gap-1">
            <input
              value={newTag}
              onChange={e => setNewTag(e.target.value)}
              placeholder="new tag"
              className="flex-1 px-2 py-1 text-sm bg-surface-2 border border-line-1 rounded"
            />
            <button className="px-2 text-sm bg-surface-3 rounded hover:bg-surface-4">Add</button>
          </form>
        </div>

        <div>
          <span className="text-xs uppercase text-ink-3">Subtasks</span>
          <div className="mt-1 mb-2 flex flex-wrap items-center gap-1 text-xs">
            <button
              onClick={runBreakdown}
              disabled={aiBusy === 'breakdown' || breakingDown}
              className="px-2 py-1 bg-brand-orange rounded hover:bg-brand-orange-400 disabled:opacity-50"
              title="AI breakdown into subtasks at current spiciness"
            >
              🪄 Break down ({'🌶️'.repeat(item.spiciness)})
            </button>
            <button
              onClick={runEstimate}
              disabled={aiBusy === 'estimate'}
              className="px-2 py-1 bg-surface-3 rounded hover:bg-surface-4 disabled:opacity-50"
              title="AI time estimate"
            >
              ⏱️ Estimate
              {typeof item.estimate_min === 'number' && (
                <span className="ml-1 text-ink-2">
                  ({item.estimate_min}–{item.estimate_max}m)
                </span>
              )}
            </button>
            <select
              value={tone}
              onChange={e => setTone(e.target.value)}
              className="px-1 py-1 bg-surface-2 border border-line-1 rounded"
              title="Tone for formalize"
            >
              {TONES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
            <button
              onClick={runFormalize}
              disabled={aiBusy === 'formalize'}
              className="px-2 py-1 bg-surface-3 rounded hover:bg-surface-4 disabled:opacity-50"
              title="Rewrite notes in chosen tone"
            >
              ✏️ Formalize notes
            </button>
          </div>
          {aiError && <div className="mb-2 text-xs text-semantic-danger">{aiError}</div>}
          <ul className="mt-1 space-y-1">
            {subtasks.map(st => (
              <li
                key={st.id}
                className="long-press flex items-center gap-2 touch:gap-3 touch:min-h-11 text-sm"
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setMenu({ kind: 'subtask', id: st.id, x: e.clientX, y: e.clientY }) }}
              >
                <input
                  type="checkbox"
                  aria-label={`Done: ${st.title}`}
                  className="touch:shrink-0 touch:w-5 touch:h-5"
                  checked={st.status === 'completed'}
                  onChange={() => toggleSub(st)}
                />
                {editingSubId === st.id ? (
                  <InlineEditLabel
                    value={st.title}
                    editing
                    onCommit={async (title) => {
                      await api.updateSubtask(st.id, { title })
                      setEditingSubId(null)
                      setSubtasks(await api.getSubtasks(item.id))
                    }}
                    onCancel={() => setEditingSubId(null)}
                  />
                ) : (
                  <span className={st.status === 'completed' ? 'line-through text-ink-4' : ''}>
                    {st.title}
                  </span>
                )}
                {st.ai_generated && <span title="AI-generated" className="text-xs text-brand-orange-300">✨</span>}
              </li>
            ))}
          </ul>
          <form onSubmit={addSubtask} className="flex gap-1 mt-2">
            <input
              value={newSub}
              onChange={e => setNewSub(e.target.value)}
              placeholder="Add subtask…"
              className="flex-1 px-2 py-1 text-sm bg-surface-2 border border-line-1 rounded"
            />
            <button className="px-2 text-sm bg-surface-3 rounded hover:bg-surface-4">Add</button>
          </form>
        </div>
      </div>

      <ContextMenu
        open={!!menu}
        x={menu?.x || 0}
        y={menu?.y || 0}
        items={menu?.kind === 'subtask' ? subtaskMenuItems : tagMenuItems}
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
    </aside>
  )
}
