// Same condition as the `touch:` variant in tailwind.config.js.
export const isTouch = () => window.matchMedia('(hover: none), (pointer: coarse)').matches

// For scrollIntoView: no sliding for people who asked their system for less motion.
export const scrollBehavior = () => (window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth')

// Ref for a fixed menu placed at the finger or mouse: moves it back onto the screen.
export function keepOnScreen(el) {
  if (!el) return
  const { left, top, width, height } = el.getBoundingClientRect()
  el.style.left = `${Math.max(4, Math.min(left, window.innerWidth - width - 4))}px`
  el.style.top = `${Math.max(4, Math.min(top, window.innerHeight - height - 4))}px`
}

const HOLD_MS = 500
const SLOP = 10 // px a resting finger may move

// A field being typed in keeps the browser's own menu (paste, select).
export const isTyping = (el) => el.isContentEditable
  || (el === document.activeElement && el.matches('input:not([type=checkbox]), textarea'))

// A long press opens whatever a right-click opens. Android sends `contextmenu`
// itself, iOS does not. Listens on window in the capture phase, because the
// board stops touch events from getting any further.
export function installLongPress() {
  let timer = null
  let held = false // the menu is open and the finger still down
  let dragging = false // moved on from there, with a card of a board
  let start = null
  const cancel = () => { clearTimeout(timer); timer = null }
  const on = (type, fn, passive = true) => window.addEventListener(type, fn, { capture: true, passive })

  on('touchstart', (e) => {
    cancel()
    held = false
    dragging = false
    if (e.touches.length > 1 || isTyping(e.target)) return
    const { clientX, clientY } = e.touches[0]
    start = { clientX, clientY }
    timer = setTimeout(() => {
      timer = null
      held = !e.target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX, clientY }))
    }, HOLD_MS)
  })
  on('touchmove', (e) => {
    const { clientX, clientY } = e.touches[0]
    const moved = start && Math.hypot(clientX - start.clientX, clientY - start.clientY) > SLOP
    if (timer && moved) cancel()
    if (held && moved && e.target.closest('[data-held]')) dragging = true
    if (timer || (held && !dragging)) e.stopPropagation() // else the board would start dragging
  })
  on('touchend', (e) => {
    cancel()
    if (held && e.cancelable) e.preventDefault() // no click after a long press
  }, false)
  on('touchcancel', cancel)
  on('scroll', cancel)
  on('contextmenu', (e) => {
    if (!e.isTrusted) return
    if (held && e.pointerType === 'touch') { e.preventDefault(); e.stopPropagation() } // ours was first
    else if (timer) { cancel(); held = true }
    else if (e.pointerType === 'touch' && isTyping(e.target)) e.stopPropagation()
  }, false)
}
