import { useState } from 'react'
import * as api from '../api'
import useEscape from '../useEscape'
import AiJobToast from './AiJobToast'
import { errorText } from './notes/errorText'
import Icon from './ui/Icon'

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
        className="fixed inset-0 z-50 flex items-start md:items-center justify-center p-4 bg-black/60"
        onMouseDown={e => { if (e.target === e.currentTarget) closeIfEmpty() }}
      >
        <div role="dialog" aria-modal="true" aria-labelledby="compile-title" className="dialog w-full max-w-lg max-h-full overflow-y-auto">
          <div className="flex items-center gap-2 pl-5 pr-3 pt-3 pb-2">
            <h2 id="compile-title" className="flex-1 min-w-0 break-words text-[15px] leading-[22px] font-semibold">
              Compile a brain dump into {listName || 'the list'}
            </h2>
            <button onClick={onClose} className="ib" aria-label="Close"><Icon name="close" /></button>
          </div>

          <form onSubmit={submit} className="px-5 pb-5 space-y-3">
            <textarea
              autoFocus
              value={text}
              onChange={e => setText(e.target.value)}
              aria-label="Brain dump"
              placeholder="Write down everything on your mind. The AI turns it into a clean list of items."
              rows={8}
              className="field block w-full resize-y"
              disabled={busy}
            />
            {error && <div role="alert" className="text-semantic-danger">{error}</div>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn btn-soft"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!text.trim() || busy}
                className="btn btn-ai"
              >
                <Icon name="compile" /> {busy ? 'Compiling…' : 'Compile'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {taskId && (
        <AiJobToast
          taskId={taskId}
          label="Compiling the brain dump"
          onDone={() => { onRefresh?.(); onClose() }}
          onError={() => setBusy(false)}
          onDismiss={() => { setTaskId(null); setBusy(false) }}
        />
      )}
    </>
  )
}
