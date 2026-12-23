'use strict'

// Migrate the durable navigation contracts from the former 3D Scene to Canvas.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createGraphCanvas, encodePosition } = require('../shared/graph/canvas')
const { resolveCanvasTheme } = require('../shared/graph/theme')

const palette = resolveCanvasTheme({ getAttribute: () => 'dark' })
const event = id => ({ id, kind: '决定', text: `test ${id}` })
const edge = (src, dst) => ({ src, dst, rel: '细化', kind: 'rel', key: `r|${src}|${dst}|细化` })
const data = {
  events: [1, 2, 3, 4, 5, 6, 7].map(event),
  groups: [{ id: 'A', label: 'Alpha', ids: [1, 2, 3] }, { id: 'B', label: 'Beta', ids: [4, 5, 6, 7] }],
  edges: [edge(4, 5), edge(4, 6), edge(4, 7)], focusGroupId: 'A',
  positions: [encodePosition(4, 45, -25), encodePosition(5, -60, -40), encodePosition(6, -20, 55), encodePosition(7, 65, 55)],
}

function browser() {
  const frames = new Map(), handlers = new Map(), calls = []
  let now = 0, seq = 0
  const ctx = { calls, measureText: text => ({ width: text.length * 7 }) }
  for (const name of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'ellipse', 'setLineDash', 'stroke', 'fill', 'bezierCurveTo', 'fillText']) {
    ctx[name] = (...args) => calls.push([name, ...args])
  }
  ctx.arc = (...args) => calls.push(['arc', ...args, ctx.fillStyle])
  ctx.createRadialGradient = () => ({ addColorStop() {} })
  const win = {
    devicePixelRatio: 1, performance: { now: () => now },
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq },
    cancelAnimationFrame(id) { frames.delete(id) },
    ResizeObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  }
  const canvas = {
    ownerDocument: { defaultView: win }, style: {}, getContext: () => ctx,
    getBoundingClientRect: () => ({ width: 1000, height: 600, left: 0, top: 0 }),
    addEventListener: (name, fn) => handlers.set(name, fn), removeEventListener: name => handlers.delete(name),
  }
  const advance = (ms = 16) => {
    now += ms
    const current = [...frames.values()]; frames.clear()
    for (const fn of current) fn(now)
  }
  const settle = () => {
    for (let i = 0; frames.size && i < 8; i++) advance(160)
    assert.equal(frames.size, 0, 'navigation must settle without an idle RAF loop')
  }
  const emit = (name, x, y, props = {}) => handlers.get(name)({
    clientX: x, clientY: y, pointerId: 1, button: 0, preventDefault() {}, ...props,
  })
  const lastPaint = () => calls.slice(calls.findLastIndex(([op]) => op === 'setTransform'))
  const hubPoint = () => lastPaint().find(([op, , , r, , , fill]) => op === 'arc' && r === 6.25 && fill === palette.core).slice(1, 3)
  return { canvas, calls, frames, advance, settle, emit, hubPoint, lastPaint }
}

test('wheel takes over an active galaxy flight without saving star positions', () => {
  const setup = () => {
    const b = browser(), writes = []
    const engine = createGraphCanvas(b.canvas, { palette, onMove: rows => writes.push(...rows) })
    engine.setScene(data); b.settle(); engine.setScene({ ...data, focusGroupId: 'B' }); b.advance(100)
    return { b, engine, writes }
  }
  const interrupted = setup(), control = setup()
  interrupted.b.emit('wheel', 440, 210, { deltaY: 120, deltaMode: 0 })
  interrupted.b.settle(); control.b.settle()
  const p = interrupted.b.hubPoint(), q = control.b.hubPoint()
  assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) > 1, 'wheel changes the active flight destination')
  assert.deepEqual(interrupted.writes, []); assert.deepEqual(control.writes, [])
  const painted = interrupted.b.calls.length
  interrupted.b.advance(2000); assert.equal(interrupted.b.calls.length, painted)
  interrupted.engine.dispose(); control.engine.dispose()
})

test('astrolabe flight interpolates center, world radius and angle without shrinking or restarting', () => {
  const b = browser(), engine = createGraphCanvas(b.canvas, { palette })
  const dial = () => {
    const arc = b.lastPaint().find(([op, , , , , , fill]) => op === 'arc' && fill === palette.text)
    return arc ? { x: arc[1], y: arc[2], r: arc[3], angle: arc[4] } : null
  }
  engine.setScene(data); b.settle()
  const from = dial()
  engine.setScene({ ...data, focusGroupId: 'B' }); b.advance(0)
  const start = dial()
  assert.ok(Math.abs(start.r - from.r) < 1e-6, 'flight starts from the previous dial radius')
  const samples = []
  for (let i = 0; i < 4; i++) {
    b.advance(100); samples.push(dial())
    if (i === 1) {
      const mid = dial()
      engine.setScene({ ...data, focusGroupId: 'B', positions: [...data.positions] })
      b.advance(0)
      const next = dial()
      assert.ok(Math.hypot(next.x - mid.x, next.y - mid.y) < 1e-6 && Math.abs(next.r - mid.r) < 1e-6,
        'a repeated focus request does not reset the active flight')
    }
  }
  b.settle()
  const to = dial()
  for (const sample of samples) {
    assert.ok(sample.r >= Math.min(from.r, to.r) - 1e-6 && sample.r <= Math.max(from.r, to.r) + 1e-6,
      'world radius moves monotonically between the two galaxies')
  }
  const angles = [start, ...samples, to].map(s => s.angle)
  for (let i = 1; i < angles.length; i++) assert.ok(angles[i] >= angles[i - 1] - 1e-9, 'rotation increments monotonically')
  assert.ok(Math.abs((to.angle - start.angle) - Math.PI / 6) < 1e-6, 'rotation settles a quarter turn')
  engine.dispose()
})

test('repeated focus does not drift or save positions, even with a distant outlier', () => {
  const b = browser(), writes = []
  const nearby = { ...data, groups: [{ id: 'B', label: 'Beta', ids: [4, 5, 6, 7] }], focusGroupId: 'B',
    positions: [...data.positions.filter(p => p.id !== 7), encodePosition(7, 8180, -8180)] }
  const engine = createGraphCanvas(b.canvas, { palette, onMove: rows => writes.push(...rows) })
  const snapshot = () => b.lastPaint().filter(([op, , , r, , , fill]) => op === 'arc' && r <= 6.25 && fill === palette.core)
    .map(([, x, y, r]) => [x, y, r])
  engine.setScene(nearby); b.settle()
  engine.focusIds([4]); b.settle(); const once = snapshot(), center = b.hubPoint()
  assert.ok(Math.hypot(center[0] - 500, center[1] - 300) < 1e-7, 'unselected outlier does not shrink selected focus')
  engine.focusIds([4]); b.settle(); assert.deepEqual(snapshot(), once, 'repeating focus does not move stars')
  engine.focusIds([4]); b.settle(); assert.deepEqual(snapshot(), once, 'repeating focus does not zoom out')
  assert.deepEqual(writes, [], 'view-only focusing never persists coordinates')
  const painted = b.calls.length
  b.advance(2000); assert.equal(b.calls.length, painted)
  engine.dispose()
})
