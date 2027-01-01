import Icon from './ui/Icon'

const DETAILS = { list: ['Item details', 'notes-text'], note: ['About this note', 'outline'] }

/**
 * The right sidebar: the details of what is open, and the AI chat, behind icon tabs.
 * Below 1024px it covers the view instead (on phones the whole screen), with a way back.
 *
 * `visible` and `covering` are for those two layouts. Both panes stay mounted when hidden.
 */
export default function RightPane({ kind, visible, covering, name, details, chat, chatOpen, onChat, onHide, onBack }) {
  const [label, icon] = DETAILS[kind] || []
  return (
    <aside
      aria-label="Right sidebar"
      className={`${covering ? '' : 'invisible'} ${visible ? 'lg:visible lg:static lg:z-auto lg:w-80 lg:shrink-0' : 'lg:invisible'} fixed md:absolute inset-0 z-40 flex flex-col bg-surface-1`}
    >
      <div className="lg:hidden shrink-0 flex items-center h-14 md:h-10 px-1.5">
        <button type="button" onClick={onBack} aria-label="Back" title="Back" className="ib text-ink-1"><Icon name="back" size={20} /></button>
        <div className="flex-1 min-w-0 truncate pl-1 max-md:text-[17px] font-semibold">{chatOpen ? 'AI chat' : name}</div>
        {!chatOpen && (
          <button type="button" onClick={() => onChat(true)} aria-label="AI chat" title="AI chat" className="ib"><Icon name="chat" size={20} /></button>
        )}
      </div>
      <div className="hidden lg:flex shrink-0 items-center h-10 pl-3 pr-2">
        <div role="tablist" className="flex-1 flex gap-1">
          {label && (
            <button type="button" role="tab" aria-selected={!chatOpen} onClick={() => onChat(false)} aria-label={label} title={label} className="ib w-8">
              <Icon name={icon} />
            </button>
          )}
          <button type="button" role="tab" aria-selected={chatOpen} onClick={() => onChat(true)} aria-label="AI chat" title="AI chat" className="ib w-8">
            <Icon name="chat" />
          </button>
        </div>
        <button type="button" onClick={onHide} aria-label="Hide right sidebar" title="Hide right sidebar" className="ib"><Icon name="sidebar-right" /></button>
      </div>
      <div className={`min-h-0 flex-1 ${chatOpen ? 'hidden' : ''}`}>{details}</div>
      <div className={`flex-1 min-h-0 ${chatOpen ? '' : 'hidden'}`}>{chat}</div>
    </aside>
  )
}
