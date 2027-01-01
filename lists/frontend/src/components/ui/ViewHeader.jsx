import { createContext, useContext, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/** { folder, name } of what is open; App provides it. */
export const ViewContext = createContext({})

/** The one header of a view: where you are on the left, its actions (children) on the right.
 *  Phones show the name in the app bar instead; `phone` keeps the actions there. */
export default function ViewHeader({ children, phone = false }) {
  const { folder, name } = useContext(ViewContext)
  return (
    <header className={`${phone ? 'flex' : 'hidden md:flex'} shrink-0 min-h-11 items-center gap-2 px-4 md:pl-6 md:pr-3 bg-surface-2 text-[13px]`}>
      <div className="hidden md:flex min-w-0 items-center gap-2">
        {folder && <><span className="min-w-10 shrink-[999] max-w-40 truncate text-ink-3">{folder}</span><span className="text-ink-4" aria-hidden="true">/</span></>}
        <h1 className="min-w-0 truncate font-semibold text-ink-1">{name}</h1>
      </div>
      {/* No min-w-0: the name gives way, not the actions. */}
      <div className="flex flex-1 items-center justify-end gap-1">{children}</div>
    </header>
  )
}

/** Puts its children in the status bar at the bottom of the app (not on phones). */
export function StatusItems({ children }) {
  const [bar, setBar] = useState(null)
  useEffect(() => setBar(document.getElementById('status-bar')), [])
  return bar && createPortal(children, bar)
}
