import icons from './icons'

export const isIcon = (name) => Object.hasOwn(icons, name)

/** One icon of the app's own set, in the colour of the text around it. */
export default function Icon({ name, size = 16, className = '' }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
      dangerouslySetInnerHTML={{ __html: icons[name] }} // our own constants
    />
  )
}

// The emoji the backend gives new things. Any other one was chosen by somebody, so it is shown.
const DEFAULTS = { folder: ['📁'], list: ['📋'], note: ['📝', '📄'], board: ['🧩', '🗂️'], table: ['🧮'] }
const COLORS = { list: 'text-kind-list', note: 'text-kind-note', board: 'text-kind-board', table: 'text-kind-table' }

/** The icon of a folder, list, note, board or table: its own emoji, or the icon of its kind. */
export function EntityIcon({ kind, icon, size = 16, className = '' }) {
  if (icon && !DEFAULTS[kind]?.includes(icon)) {
    return (
      <span aria-hidden="true" className={`shrink-0 text-center leading-none ${className}`} style={{ width: size, fontSize: size - 2 }}>
        {icon}
      </span>
    )
  }
  return <Icon name={kind} size={size} className={`${COLORS[kind] || ''} ${className}`} />
}
