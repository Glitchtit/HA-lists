import icons from './icons'
import { entityIcon } from './entityIcon'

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

const COLORS = { list: 'text-kind-list', note: 'text-kind-note', board: 'text-kind-board', table: 'text-kind-table' }

/** The icon of a folder, list, note, board or table: the pictogram of its emoji, the emoji itself, or the icon of its kind. */
export function EntityIcon({ kind, icon, size = 16, className = '' }) {
  const name = entityIcon(kind, icon)
  if (!name) {
    return (
      <span aria-hidden="true" className={`shrink-0 text-center leading-none ${className}`} style={{ width: size, fontSize: size - 2 }}>
        {icon}
      </span>
    )
  }
  return <Icon name={name} size={size} className={`${COLORS[kind] || ''} ${className}`} />
}
