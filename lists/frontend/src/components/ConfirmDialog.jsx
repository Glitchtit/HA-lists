import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * Focus-trapped confirm dialog, or with `value` a question for one line of text.
 *
 * Props: open, title, message?, value?, confirmLabel?, cancelLabel?, danger?, onConfirm(text), onCancel
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  value,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  onConfirm,
  onCancel,
}) {
  const confirmRef = useRef(null)
  const cancelRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    if (inputRef.current) { inputRef.current.select(); return }
    // Default focus on the destructive button is rude; focus Cancel instead
    // so "Enter" needs deliberate arrow-over (or the user can tab).
    cancelRef.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const confirm = () => onConfirm?.(inputRef.current?.value)
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel?.() }
      if (e.key === 'Enter' && [confirmRef.current, inputRef.current].includes(document.activeElement)) {
        e.preventDefault(); confirm()
      }
      if (e.key === 'Tab') {
        // Simple focus trap.
        e.preventDefault()
        const stops = [inputRef, cancelRef, confirmRef].map((r) => r.current).filter(Boolean)
        const next = stops.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1)
        stops.at(next % stops.length).focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onCancel, onConfirm])

  if (!open) return null

  return createPortal(
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel?.() }}
    >
      <div className="dialog w-full max-w-sm max-h-full overflow-y-auto break-words p-5 animate-slide-up">
        <h3 id="confirm-title" className="text-[15px] leading-[22px] font-semibold mb-1.5">
          {title}
        </h3>
        {message && <p className="text-ink-2 whitespace-pre-line">{message}</p>}
        {value !== undefined && (
          <input ref={inputRef} defaultValue={value} aria-labelledby="confirm-title" className="field w-full mt-2" />
        )}
        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            onClick={onCancel}
            className="btn btn-soft touch:px-5"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            onClick={() => onConfirm?.(inputRef.current?.value)}
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'} touch:px-5`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

let show = null

/** In place of window.confirm and window.prompt: resolves to true, or the text when `value` is given, and to null on cancel. */
export const ask = (question) => new Promise((resolve) => show({ ...question, resolve }))

/** Mounted once, in App. */
export function AskDialog() {
  const [question, setQuestion] = useState(null)
  useEffect(() => { show = setQuestion }, [])
  const answer = (result) => { setQuestion(null); question.resolve(result) }
  return <ConfirmDialog open={!!question} {...question} onConfirm={(text) => answer(text ?? true)} onCancel={() => answer(null)} />
}
