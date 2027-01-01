import { useLayoutEffect, useRef } from 'react'
import { isTouch } from '../../touch'

/** The frame of a dialog, mounted only while it is open. The browser moves the focus in, keeps it and gives it back. */
export default function Modal({ label, onClose, className = '', children }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    el.showModal()
    if (!isTouch()) el.querySelector('input, textarea')?.focus()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={onClose}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      className="fixed inset-0 m-0 w-full h-full max-w-none max-h-none flex items-center justify-center p-4 bg-black/60 text-ink-1"
    >
      <div className={`dialog w-full max-h-full flex flex-col overflow-hidden ${className}`}>{children}</div>
    </dialog>
  )
}
