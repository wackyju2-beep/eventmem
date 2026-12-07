'use strict'

// Adapt the old graph's selection-boundary contract to the current Canvas model.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { boxIds } = require('../shared/graph/canvas')

function fixture(effects = {}) {
  const focus = { x: 0, y: 0, stars: [] }
  const other = { x: 0, y: 0, stars: [] }
  const add = (group, id, x, y, visible = true) => group.stars.push({ id, x, y, group, visible })
  add(focus, 2, 30, 30)    // inclusive lower/right corner
  add(focus, 1, 20, 20)    // inclusive upper/left corner
  add(focus, 3, 25, 25, false)
  add(focus, 4, 31, 25)    // outside the selection
  add(focus, 5, 0, 0)      // at the viewport edge
  add(focus, 6, -1, 1)     // beyond the viewport
  add(other, 7, 25, 25)    // another galaxy is not selected
  return {
    layout: { byGroup: new Map([['focus', focus], ['other', other]]) },
    frame: { view: { width: 100, height: 100, ox: 0, oy: 0, zoom: 1 }, effects },
  }
}

test('box selection includes boundaries but only visible stars in the focus galaxy', () => {
  const { layout, frame } = fixture()
  assert.deepEqual(boxIds(layout, frame, { x0: 20, y0: 20, x1: 30, y1: 30 }, 'focus'), [1, 2])
  assert.deepEqual(boxIds(layout, frame, { x0: 20, y0: 20, x1: 30, y1: 30 }, 'other'), [7])
  assert.deepEqual(boxIds(layout, frame, { x0: 50, y0: 50, x1: 70, y1: 70 }, 'focus'), [])
  assert.deepEqual(boxIds(layout, frame, { x0: 0, y0: 0, x1: 100, y1: 100 }, 'missing'), [])
})

test('box selection clips to viewport and rejects sub-four-pixel boxes', () => {
  const { layout, frame } = fixture()
  assert.deepEqual(boxIds(layout, frame, { x0: -10, y0: -10, x1: 4, y1: 4 }, 'focus'), [5])
  assert.deepEqual(boxIds(layout, frame, { x0: 19, y0: 19, x1: 22.99, y1: 24 }, 'focus'), [])
  assert.deepEqual(boxIds(layout, frame, { x0: 19, y0: 19, x1: 24, y1: 22.99 }, 'focus'), [])
  assert.deepEqual(boxIds(layout, null, { x0: 0, y0: 0, x1: 100, y1: 100 }, 'focus'), [])
})

test('box selection uses the projected view transform without moving source stars', () => {
  const { layout, frame } = fixture()
  frame.view = { ...frame.view, ox: 10, oy: -10, zoom: 2 }
  const focus = layout.byGroup.get('focus')
  assert.deepEqual(boxIds(layout, frame, { x0: 49, y0: 29, x1: 53, y1: 33 }, 'focus'), [1])
  assert.deepEqual([focus.stars[1].x, focus.stars[1].y], [20, 20])
})

test('exactly four CSS pixels remains a valid selection', () => {
  const { layout, frame } = fixture()
  assert.deepEqual(boxIds(layout, frame, { x0: 20, y0: 20, x1: 24, y1: 24 }, 'focus'), [1])
})
