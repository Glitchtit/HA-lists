import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as api from '../api'
import Icon from './ui/Icon'

/** Poll an AI job by task_id; returns { status, logs, result, error }. */
export default function AiJobToast({ taskId, label, onDone, onError, onDismiss }) {
  const [job, setJob] = useState({ status: 'running', logs: [] })
  const intervalRef = useRef(null)

  useEffect(() => {
    if (!taskId) return
    let alive = true
    const tick = async () => {
      try {
        const j = await api.getAiJob(taskId)
        if (!alive) return
        setJob(j)
        if (j.status === 'done' && onDone) onDone(j)
        if (j.status === 'error' && onError) onError(j)
        if (j.status === 'done' || j.status === 'error') {
          clearInterval(intervalRef.current)
        }
      } catch (e) {
        if (!alive) return
        setJob(prev => ({ ...prev, status: 'error', error: e.message }))
        onError?.({ status: 'error', error: e.message })
        clearInterval(intervalRef.current)
      }
    }
    tick()
    intervalRef.current = setInterval(tick, 800)
    return () => {
      alive = false
      clearInterval(intervalRef.current)
    }
  }, [taskId])

  // With the app's own messages: what started the job can be hidden while it runs.
  return createPortal(
    <div role="status" className="pop pointer-events-auto overflow-hidden animate-slide-up">
      <div className="flex items-center gap-2 pl-3 pr-1.5 py-1.5">
        {job.status === 'running' && <Icon name="ai" className="animate-spin text-brand-orange-400" />}
        {job.status === 'done' && <Icon name="check" className="text-semantic-success" />}
        {job.status === 'error' && <Icon name="close" className="text-semantic-danger" />}
        <span className="flex-1 min-w-0 break-words font-medium">{label || 'AI job'}</span>
        <button onClick={onDismiss} aria-label="Dismiss" className="ib"><Icon name="close" /></button>
      </div>
      {job.logs?.length > 0 && (
        <div className="px-3 pb-2 max-h-32 overflow-y-auto text-xs text-ink-3">
          {job.logs.map((l, i) => <div key={i}>{l}</div>)}
        </div>
      )}
      {job.status === 'error' && job.error && (
        <div className="px-3 pb-3 text-xs text-semantic-danger break-words">{job.error}</div>
      )}
    </div>,
    document.getElementById('messages'),
  )
}
