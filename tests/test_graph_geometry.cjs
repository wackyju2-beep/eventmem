'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { buildLayout, drawGraph, createGraphCanvas, pickGroup, pickStar, encodePosition, OUTER_SCALE } = require('../shared/graph/canvas.js')
const palette = {
  canvas: '#f5f5f6', spaceCenter: '#fafbfc', spaceEdge: '#efeff1', text: '#23242a', muted: '#52525b',
  edge: 'rgba(20,20,27,.1)', core: '#18181b', guide: 'rgba(20,20,27,.06)', mark: 'rgba(20,20,27,.14)',
  outer: '#52525b', gray: '#aaa', accent: '#4d67a0', kinds: { decision: '#646a92' }, dark: false,
}
const sceneFrom = counts => {
  const events = [], groups = []
  let id = 0
  counts.forEach((n, i) => {
    const day = `2026-08-${21 + i}`, ids = []
    for (let j = 0; j < n; j++) { ids.push(++id); events.push({ id, ts: 110000 - id, kind: '决定' }) }
    groups.push({ id: day, label: day, ids })
  })
  return { events, groups, focusGroupId: groups[0].id }
}

function outlinedContext() {
  const log = [], path = []
  const ctx = { log, font: '', globalAlpha: 1, measureText: text => ({ width: text.length * 6 }) }
  for (const name of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'strokeRect', 'clip']) ctx[name] = () => {}
  for (const name of ['arc', 'ellipse', 'moveTo', 'lineTo', 'rect', 'quadraticCurveTo', 'bezierCurveTo']) {
    ctx[name] = (...args) => path.push([name, ...args])
  }
  ctx.beginPath = () => { path.length = 0 }
  ctx.createRadialGradient = () => ({ addColorStop() {} })
  ctx.setLineDash = dash => { ctx.dash = dash }
  ctx.fill = () => log.push({ op: 'fill', color: ctx.fillStyle, alpha: ctx.globalAlpha, path: [...path] })
  ctx.stroke = () => log.push({ op: 'stroke', color: ctx.strokeStyle, alpha: ctx.globalAlpha, dash: ctx.dash, path: [...path] })
  ctx.fillText = (text, x, y) => log.push({ op: 'label', text, x, y, font: ctx.font })
  return ctx
}
function bridge(width, height, { reduced = true, callbacks = {} } = {}) {
  const ctx = outlinedContext(), rect = { left: 0, top: 0, width, height }, handlers = new Map(), pending = new Map()
  let tick = 0, id = 0, resize, capture
  const win = {
    devicePixelRatio: 2,
    requestAnimationFrame(fn) { pending.set(++id, fn); return id }, cancelAnimationFrame(n) { pending.delete(n) },
    matchMedia: () => ({ matches: reduced }), ResizeObserver: class { constructor(fn) { resize = fn } observe() {} disconnect() {} },
  }
  const canvas = {
    getBoundingClientRect: () => rect, style: {}, ownerDocument: { defaultView: win }, getContext: () => ctx,
    addEventListener: (name, fn) => handlers.set(name, fn), removeEventListener: name => handlers.delete(name),
    setPointerCapture: n => { capture = n }, hasPointerCapture: n => n === capture, releasePointerCapture: () => { capture = null },
  }
  const fire = (name, x, y, fields) => handlers.get(name)?.({ pointerId: 1, button: 0, clientX: x, clientY: y, preventDefault() {}, ...fields })
  const engine = createGraphCanvas(canvas, { palette, ...callbacks })
  const settle = () => {
    for (let n = 0; pending.size && n < 8; n++) {
      // Keep only the latest frame's paints, but advance deliberately without a real timer.
      const tasks = [...pending.values()]; pending.clear(); ctx.log.length = 0
      for (const fn of tasks) fn(tick += 140)
    }
    assert.equal(pending.size, 0, 'camera, hover and redraw settle without an idle loop')
  }
  return { engine, ctx, rect, pending, fire, settle, resize: () => resize() }
}
const corePoints = ctx => ctx.log.filter(p => p.op === 'fill' && p.color === palette.core).flatMap(p => p.path.filter(x => x[0] === 'arc'))
const outerPoints = ctx => ctx.log.filter(p => p.op === 'fill' && p.color === palette.outer).flatMap(p => p.path.filter(x => x[0] === 'ellipse'))
const diam = points => {
  let far = 0
  for (const [, x, y] of points) for (const [, a, b] of points) far = Math.max(far, Math.hypot(a - x, b - y))
  return far
}
const span = (points, axis) => Math.max(...points.map(p => p[axis])) - Math.min(...points.map(p => p[axis]))
const mean = a => a.reduce((acc, v) => acc + v, 0) / a.length

test('time-ordered widening log arms are deterministic, radial-jittered and filtration-stable', () => {
  const scene = sceneFrom([100, 5, 23]), a = buildLayout(scene)
  const b = buildLayout({ ...scene, events: [...scene.events].reverse(), visibleIds: [1, 2] })
  const group = a.groups[0], redux = b.groups[0]
  assert.equal(group.arms, 2)
  assert.deepEqual(group.stars.map(s => s.id), Array.from({ length: 100 }, (_, n) => 100 - n))
  assert.deepEqual(group.stars.map(s => [s.baseX, s.baseY]), redux.stars.map(s => [s.baseX, s.baseY]))
  for (const arm of [0, 1]) {
    const nodes = group.stars.filter((_, i) => i % 2 === arm)
    const radii = nodes.map(s => Math.hypot(s.baseX, s.baseY))
    assert.ok(mean(radii.slice(-12)) > 2.4 * mean(radii.slice(0, 12)))
    assert.ok(radii.some((r, i) => r < radii[i - 1]), 'narrow seeded cross-lane scatter is visible')
    const angles = nodes.map((s, i) => {
      const theta = Math.atan2(s.baseY, s.baseX), expected = group.phase + arm * Math.PI + group.sweep * i / (nodes.length - 1)
      return Math.atan2(Math.sin(theta - expected), Math.cos(theta - expected))
    })
    assert.ok(angles.every(a => Math.abs(a) < .25))
  }
  assert.deepEqual(a.groups.map(g => [g.x, g.y]), b.groups.map(g => [g.x, g.y]))
})

test('default fit retains 50–58% focal diameter, follows resize and keeps near satellites visible', () => {
  const scene = sceneFrom([18, 510, 472])
  const b = bridge(1280, 900)
  b.engine.setScene(scene); b.settle()
  assert.equal(corePoints(b.ctx).length, 18)
  assert.ok(diam(corePoints(b.ctx)) / 900 >= .50 && diam(corePoints(b.ctx)) / 900 <= .58)
  assert.ok(outerPoints(b.ctx).length > 0)
  assert.ok(b.ctx.log.some(p => p.op === 'label' && p.text === '08.22 · 510'))
  b.rect.width = 900; b.rect.height = 690; b.resize(); b.settle()
  assert.ok(diam(corePoints(b.ctx)) / 690 >= .50 && diam(corePoints(b.ctx)) / 690 <= .58)
  b.rect.width = 390; b.rect.height = 720; b.resize(); b.settle()
  assert.ok(span(corePoints(b.ctx), 1) <= 390 - 92 - 48)
  assert.equal(corePoints(b.ctx).length, 18)
  assert.equal(b.pending.size, 0)
  b.engine.dispose()
})

test('cross-galaxy search frames complete semantic clouds inside the hard margins', () => {
  const scene = sceneFrom([12, 10, 12, 15, 13, 11, 10]), b = bridge(960, 435)
  const ids = [scene.groups[0].ids[3], scene.groups[2].ids[4], scene.groups[3].ids[5], scene.groups[6].ids[6]]
  b.engine.setScene(scene); b.settle()
  b.engine.setSelection({ semanticIds: ids }); b.engine.focusIds(ids); b.settle()
  const focused = b.ctx.log.filter(p => p.op === 'fill' && p.color === palette.core && p.alpha === 1)
    .flatMap(p => p.path.filter(x => x[0] === 'arc'))
  assert.equal(focused.length, ids.length)
  for (const [, x, y] of focused) assert.ok(x >= 92 + 8 && x <= 960 - 48 - 8 && y >= 100 + 8 && y <= 435 - 92 - 8)
  assert.equal(b.pending.size, 0, 'the reduced-motion search never starts a pulse loop')
  b.engine.dispose()
})

test('a wrapping HUD can hide peripheral targets without resizing the canvas', () => {
  const scene = sceneFrom([18, 6])
  let commandBottom = 88
  const command = { getBoundingClientRect: () => ({ bottom: commandBottom }) }
  const b = bridge(980, 690, { callbacks: { hud: { command } } })
  b.engine.setScene(scene); b.settle()
  const cloud = b.ctx.log.find(p => p.op === 'label' && p.text === '08.22 · 6')
  assert.ok(cloud, 'fixture starts with a visible satellite')
  commandBottom = cloud.y + 1
  b.resize(); b.settle()
  const after = b.ctx.log.find(p => p.op === 'label' && p.text === cloud.text)
  assert.ok(!after || after.y >= commandBottom + 4, 'satellite is retrimmed or reframed when the command bar grows')
  commandBottom = 88
  b.resize(); b.settle()
  assert.ok(b.ctx.log.some(p => p.op === 'label' && p.text === cloud.text), 'satellite returns when the HUD shrinks')
  b.engine.dispose()
})

test('only fully safe clouds draw or pick: no geometry snapped at HUD margins', () => {
  const scene = sceneFrom([18, 6]), layout = buildLayout(scene), outer = layout.groups[1]
  const width = 1000, height = 680, zoom = 1.5
  const render = (px, py, z = zoom, hover = null, selection) => {
    const ctx = outlinedContext()
    const camera = { x: outer.x - (px - width / 2) / z, y: outer.y - (py - height / 2) / z, zoom: z }
    const frame = drawGraph(ctx, layout, { width, height, palette, camera, focusGroupId: scene.focusGroupId, hoverGroupId: hover, selection })
    return { ctx, frame }
  }
  const { ctx, frame } = render(750, 250)
  const cloud = frame.outerGroups.get(outer.id)
  assert.deepEqual(frame.outerSafe, { x0: 92, y0: 100, x1: 952, y1: 588 })
  assert.ok(cloud && outerPoints(ctx).length > 0)
  assert.equal(cloud.x, 750); assert.equal(cloud.y, 250)
  assert.equal(pickGroup(frame, cloud.x, cloud.y), outer.id)
  assert.equal(pickGroup(frame, cloud.x, cloud.yLabel), outer.id)
  assert.match(ctx.log.find(p => p.text === '08.22 · 6').font, /monospace/)
  assert.ok(ctx.log.some(p => p.op === 'fill' && p.color === palette.outer && p.alpha === .44))
  const hovered = render(750, 250, zoom, outer.id)
  const corners = hovered.ctx.log.find(p => p.op === 'stroke' && p.color === palette.outer)
  assert.equal(corners.path.filter(p => p[0] === 'moveTo').length, 4)
  assert.ok(hovered.ctx.log.some(p => p.op === 'fill' && p.color === palette.outer && p.alpha > .44))
  for (const [px, py, scale] of [[100, 250, zoom], [940, 250, zoom], [750, 110, zoom], [750, 570, zoom], [750, 250, 6]]) {
    const omitted = render(px, py, scale, outer.id, { semanticIds: new Set(outer.stars.map(s => s.id)) })
    assert.equal(omitted.frame.outerGroups.size, 0)
    assert.equal(outerPoints(omitted.ctx).length, 0)
    assert.equal(omitted.ctx.log.some(p => p.text === '08.22 · 6' || p.op === 'stroke' && p.color === palette.outer), false)
    assert.equal(pickGroup(omitted.frame, px, py), null)
    assert.equal(pickStar(omitted.frame, px, py), null)
  }
  assert.equal(OUTER_SCALE, .38)
})

test('guide follows the two arms; cardinal arcs stay short and marks are 6 CSS px', () => {
  const scene = sceneFrom([24, 5]), layout = buildLayout(scene), ctx = outlinedContext()
  drawGraph(ctx, layout, { width: 1000, height: 680, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: scene.focusGroupId })
  const guide = ctx.log.find(p => p.color === palette.guide), marks = ctx.log.find(p => p.color === palette.mark)
  assert.deepEqual(guide.dash, [2, 5])
  assert.equal(guide.path.filter(p => p[0] === 'moveTo').length, 2)
  assert.equal(guide.path.every(x => x[0] !== 'arc'), true)
  const arcs = marks.path.filter(p => p[0] === 'arc')
  assert.equal(arcs.length, 8)
  assert.ok(arcs.every(p => p[5] - p[4] < .15))
  const lines = marks.path.filter(p => p[0] === 'lineTo')
  assert.equal(lines.length, 8)
  for (const line of lines) {
    const before = marks.path[marks.path.indexOf(line) - 1]
    assert.ok(Math.abs(Math.hypot(line[1] - before[1], line[2] - before[2]) - 6) < 1e-6)
  }
})

test('label click flies, fit does not change pins, and settled camera owns no RAF', () => {
  const scene = sceneFrom([18, 14, 14]), flights = [], writes = []
  const b = bridge(1280, 900, { reduced: false, callbacks: { onFocusGroup: id => flights.push(id), onMove: p => writes.push(p) } })
  const modern = encodePosition(3, -45, 17), legacy = { id: 4, x: 1.6, y: -.9, z: .12 }
  const pinned = { ...scene, positions: [modern, legacy] }
  const layout = buildLayout(pinned)
  assert.deepEqual([layout.byId.get(3).localX, layout.byId.get(3).localY], [-45, 17])
  b.engine.setScene(pinned); b.settle()
  const label = b.ctx.log.find(p => p.text?.match(/^08\.\d+ · 14$/))
  assert.ok(label)
  b.fire('pointerdown', label.x + 6, label.y); b.fire('pointerup', label.x + 6, label.y); b.settle()
  assert.deepEqual(flights, [`2026-${label.text.slice(0, 5).replace('.', '-')}`])
  assert.deepEqual(writes, [])
  assert.equal(b.pending.size, 0)
  b.engine.dispose()
})
