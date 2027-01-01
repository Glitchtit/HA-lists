import test from 'node:test'
import assert from 'node:assert/strict'
import icons from './icons.js'
import { entityIcon, PICTOGRAMS } from './entityIcon.js'

test('no emoji or the default of the kind gives the icon of the kind', () => {
  assert.equal(entityIcon('note', null), 'note')
  assert.equal(entityIcon('list', '📋'), 'list')
  assert.equal(entityIcon('board', '🗂\uFE0F'), 'board')
  assert.equal(entityIcon('board', '🗂'), 'board')
})

test('a mapped emoji gives its pictogram, with and without U+FE0F', () => {
  assert.equal(entityIcon('note', '📋'), 'clipboard')
  assert.equal(entityIcon('list', '❄'), 'snowflake')
  assert.equal(entityIcon('list', '❄\uFE0F'), 'snowflake')
  assert.equal(entityIcon('folder', '👨‍👩‍👧'), 'people')
})

test('any other emoji or text is shown as it is', () => {
  assert.equal(entityIcon('list', '🦄'), null)
  assert.equal(entityIcon('list', 'constructor'), null)
})

test('every pictogram is drawn and every emoji is written without U+FE0F', () => {
  for (const [emoji, name] of Object.entries(PICTOGRAMS)) {
    assert.ok(Object.hasOwn(icons, name), name)
    assert.ok(!emoji.includes('\uFE0F'), name)
  }
})
