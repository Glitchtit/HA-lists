import { useState } from 'react'
import * as api from '../api'
import useEscape from '../useEscape'
import AiJobToast from './AiJobToast'
import { errorText } from './notes/errorText'

export default function CompileDialog({ listId, listName, onClose, onRefresh }) {
  const [text, setText] = useState('')
  const [taskId, setTaskId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const { task_id } = await api.aiCompile(listId, text.trim())
      setTaskId(task_id)
    } catch (e) {
      setError(errorText(e))
      setBusy(false)
    }
  }

  // Only the buttons may throw away text.
  const closeIfEmpty = () => { if (!text.trim()) onClose() }
  useEscape(closeIfEmpty)

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/60 flex items-start md:items-center justify-center p-2 md:p-4"
        onMouseDown={e => { if (e.target === e.currentTarget) closeIfEmpty() }}
      >
        <div className="w-full max-w-lg max-h-full overflow-y-auto bg-surface-1 border border-line-1 rounded-xl shadow-2xl">
          <div className="flex items-center justify-between px-4 py-3 border-b border-line-1">
            <h2 className="text-base font-semibold flex items-center gap-2">
              ✨ Compile brain-dump → {listName || 'list'}
            </h2>
            <button onClick={onClose} aria-label="Close" className="text-ink-4 hover:text-white">✕</button>
          </div>

          <form onSubmit={submit} className="p-4 space-y-3">
            <textarea
              autoFocus
              value={text}
              onChange={e => setText(e.target.value)}
              placeholder="Dump everything on your mind — the AI will turn it into a clean list of items."
              rows={8}
              className="w-full px-3 py-2 bg-surface-2 border border-line-1 rounded text-sm resize-y"
              disabled={busy}
            />
            {error && <div className="text-sm text-semantic-danger">{error}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-sm bg-surface-3 rounded hover:bg-surface-4"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!text.trim() || busy}
                className="px-3 py-1.5 text-sm bg-brand-orange rounded hover:bg-brand-orange-400 disabled:opacity-50"
              >
                {busy ? 'Compiling…' : 'Compile'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {taskId && (
        <AiJobToast
          taskId={taskId}
          label="Compiling brain-dump"
          onDone={() => { onRefresh?.(); onClose() }}
          onError={() => setBusy(false)}
          onDismiss={() => { setTaskId(null); setBusy(false) }}
        />
      )}
    </>
  )
}
