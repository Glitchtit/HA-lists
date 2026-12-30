import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import { installLongPress } from './touch.js'

const on = {}
const sent = []
globalThis.window = { addEventListener: (type, fn) => { on[type] = fn } }
globalThis.document = { activeElement: null }
globalThis.MouseEvent = class { constructor(type, init) { Object.assign(this, { type }, init) } }
mock.timers.enable({ apis: ['setTimeout'] })
installLongPress()

const row = (handled = true) => ({ matches: () => false, dispatchEvent: (e) => { sent.push(e); return !handled } })
const fire = (type, props) => {
  const e = { type, prevented: false, stopped: false, cancelable: true, ...props }
  e.preventDefault = () => { e.prevented = true }
  e.stopPropagation = () => { e.stopped = true }
  on[type](e)
  return e
}
const at = (clientX, clientY = 50) => ({ touches: [{ clientX, clientY }] })
const start = (target = row()) => { sent.length = 0; fire('touchstart', { target, ...at(50) }) }

test('a resting finger opens the menu once and does not click', () => {
  start()
  assert.equal(fire('touchmove', at(55)).stopped, true) // trembling is no drag
  mock.timers.tick(500)
  assert.deepEqual([sent.length, sent[0].type, sent[0].clientX], [1, 'contextmenu', 50])
  assert.equal(fire('touchmove', at(90)).stopped, true)
  const native = fire('contextmenu', { isTrusted: true, pointerType: 'touch' })
  assert.deepEqual([native.prevented, native.stopped], [true, true])
  assert.equal(fire('touchend').prevented, true)
  // A laptop with both: the mouse still has its right-click afterwards.
  assert.equal(fire('contextmenu', { isTrusted: true, pointerType: 'mouse' }).stopped, false)
})

test("the browser's own event comes first: no second menu, no click", () => {
  start()
  mock.timers.tick(400)
  assert.equal(fire('contextmenu', { isTrusted: true, target: row() }).stopped, false)
  mock.timers.tick(500)
  assert.equal(sent.length, 0)
  assert.equal(fire('touchend').prevented, true)
})

test('moving, scrolling, lifting or a second finger cancels', () => {
  start()
  assert.equal(fire('touchmove', at(70)).stopped, false)
  mock.timers.tick(500)
  start(); fire('scroll'); mock.timers.tick(500)
  start(); assert.equal(fire('touchend').prevented, false); mock.timers.tick(500)
  start(); fire('touchstart', { target: row(), touches: [{}, {}] }); mock.timers.tick(500)
  assert.equal(sent.length, 0)
})

test('without a menu there, or in the field being typed in, nothing changes', () => {
  start(row(false))
  mock.timers.tick(500)
  assert.equal(fire('touchend').prevented, false)
  const field = { ...row(), matches: () => true }
  document.activeElement = field
  start(field)
  mock.timers.tick(500)
  assert.equal(sent.length, 0)
  assert.equal(fire('contextmenu', { isTrusted: true, pointerType: 'touch', target: field }).stopped, true)
})
