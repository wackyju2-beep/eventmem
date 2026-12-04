'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const {
  createGraphCanvas, buildLayout, drawGraph, encodePosition, decodePosition,
  curveFor, pickStar, pickGroup, pickEdge, boxIds, LIMITS, OUTER_SCALE,
} = require('../shared/graph/canvas.js')

const { resolveCanvasTheme } = require('../shared/graph/theme.js')
const palette = resolveCanvasTheme({ getAttribute: () => 'dark' })
const paperPalette = resolveCanvasTheme(null)
const event = id => ({ id, kind: '决定', text: `短文本 sample ${id}` })
const events = [1, 2, 3, 4, 5, 6, 7].map(event)
const groups = [{ id: 'A', label: 'Alpha', ids: [6, 3, 1, 2] }, { id: 'B', label: 'Beta', ids: [4, 5] }, { id: 'C', label: 'Empty', ids: [] }]
const edge = (src, dst, rel = '细化') => ({ src, dst, rel, kind: 'rel', key: `r|${src}|${dst}|${rel}` })
const edges = [edge(1, 2), edge(2, 3), edge(1, 4, '因为'), edge(4, 5), edge(1, 6, '改变')]
const pairs = [{ src: 1, dst: 3, kind: 'pair', key: 'p|1|3' }, { src: 2, dst: 6, kind: 'pair', key: 'p|2|6' }]
const scene = { events, edges, groups, pairs, focusGroupId: 'A' }

function fakeContext(record = true) {
  const calls = []
  const log = name => (...args) => { if (record) calls.push([name, ...args]) }
  const context = { calls, measureText: text => ({ width: text.length * 7 }) }
  for (const method of ['save', 'restore', 'setTransform', 'fillRect', 'strokeRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'arc', 'ellipse', 'setLineDash', 'stroke', 'fill', 'bezierCurveTo', 'fillText']) context[method] = log(method)
  context.arc = (...args) => log('arc')(...args, context.fillStyle, context.strokeStyle, context.lineWidth, context.globalAlpha)
  context.stroke = () => log('stroke')(context.strokeStyle, context.lineWidth, context.globalAlpha)
  context.createRadialGradient = (...args) => { log('radialGradient')(...args); return { addColorStop: log('gradientStop') } }
  return context
}
function fakeBrowser() {
  const frames = new Map(), listeners = new Map(), windowListeners = new Map()
  const context = fakeContext()
  let clock = 0, seq = 0, captured, disconnected = false
  const rect = { width: 1000, height: 600, left: 10, top: 20 }
  let observer; const media = new Map()
  const view = {
    devicePixelRatio: 2, performance: { now: () => clock },
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq },
    cancelAnimationFrame(id) { frames.delete(id) },
    ResizeObserver: class { constructor(fn) { observer = fn } observe() {} disconnect() { disconnected = true } },
    addEventListener: (name, fn) => windowListeners.set(name, fn),
    removeEventListener: name => windowListeners.delete(name),
    matchMedia: query => {
      const entry = { matches: false, handler: null, addEventListener: (_, fn) => { entry.handler = fn }, removeEventListener: () => { entry.handler = null } }
      media.set(query, entry)
      return entry
    },
  }
  const canvas = {
    width: 0, height: 0, ownerDocument: { defaultView: view }, style: {},
    getBoundingClientRect: () => rect, getContext: (type, options) => { assert.equal(type, '2d'); assert.equal(options.alpha, false); return context },
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
    setPointerCapture: id => { captured = id }, hasPointerCapture: id => captured === id, releasePointerCapture: () => { captured = undefined },
    focus: options => assert.equal(options.preventScroll, true),
  }
  const emit = (name, x = 0, y = 0, other = {}) => listeners.get(name)?.({
    clientX: x + rect.left, clientY: y + rect.top, pointerId: 1, button: 0, preventDefault() {}, ...other,
  })
  const advance = (ms = 16) => {
    clock += ms
    const pending = [...frames.values()]
    frames.clear()
    for (const task of pending) task(clock)
  }
  const settle = () => {
    for (let count = 0; frames.size && count < 8; count++) advance(160)
    assert.equal(frames.size, 0, 'RAF must sleep after bounded work')
  }
  return { context, frames, listeners, windowListeners, canvas, emit, advance, settle, rect, view, resize: () => observer(),
    dprChange: () => [...media].find(([query]) => query.startsWith('(resolution:'))[1].handler(),
    reducedMotion: matches => { const motion = media.get('(prefers-reduced-motion: reduce)'); motion.matches = matches; motion.handler() },
    motionWatched: () => !!media.get('(prefers-reduced-motion: reduce)')?.handler,
    disconnected: () => disconnected }
}
const draw = (layout, extra = {}) => {
  const ctx = fakeContext()
  const frame = drawGraph(ctx, layout, { width: 1000, height: 600, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A', ...extra })
  return { frame, ctx }
}
const toScreen = (s, frame) => ({ x: s.x * frame.view.zoom + frame.view.ox, y: s.y * frame.view.zoom + frame.view.oy })
const geometry = layout => [...layout.byId.values()].map(s => [s.id, s.group.id, s.localX, s.localY, s.x, s.y])
const lastPaint = b => b.context.calls.slice(b.context.calls.findLastIndex(([op]) => op === 'setTransform'))
const hubPoint = b => lastPaint(b).find(([op, , , r, , , fill]) => op === 'arc' && r === 2.75 && fill === palette.core).slice(1, 3)

test('stable chronological arm galaxies under data reordering and filters', () => {
  const a = buildLayout(scene)
  const b = buildLayout({ ...scene, events: [...events].reverse(), edges: [...edges].reverse() })
  assert.deepEqual(geometry(a), geometry(b))
  const c = buildLayout({ ...scene, visibleIds: new Set([1, 4]), edges: [edges[2]], layoutEdges: edges })
  assert.deepEqual(geometry(a), geometry(c))
  assert.deepEqual(a.groups.map(g => [g.id, g.x, g.y]), c.groups.map(g => [g.id, g.x, g.y]))
  assert.equal(c.byGroup.get('C').visibleCount, 0)
  for (const s of a.byId.values()) assert.ok(Math.hypot(s.localX - s.baseX, s.localY - s.baseY) <= 8.00001)
  assert.notEqual(a.byGroup.get('A').x, a.byGroup.get('B').x)
  const { frame } = draw(c)
  const hidden = toScreen(c.byId.get(2), frame)
  assert.equal(pickStar(frame, hidden.x, hidden.y), null)
  assert.deepEqual(boxIds(c, frame, { x0: 0, y0: 0, x1: 1000, y1: 600 }, 'A'), [1])
})

test('an 18-star focus stays spacious beside much larger real satellite galaxies', () => {
  const all = Array.from({ length: 1000 }, (_, i) => event(i + 1))
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  engine.setScene({ events: all, focusGroupId: 'A', groups: [
    { id: 'A', label: 'Focus', ids: all.slice(0, 18).map(e => e.id) },
    { id: 'B', label: 'Neighbor', ids: all.slice(18, 528).map(e => e.id) },
    { id: 'C', label: 'Far', ids: all.slice(528).map(e => e.id) },
  ] })
  b.settle()
  const bodies = b.context.calls.filter(([op, , , r, , , fill]) => op === 'arc' && r === 1.25 && fill === palette.core)
  assert.equal(bodies.length, 18)
  for (const axis of [1, 2]) {
    const values = bodies.map(p => p[axis])
    assert.ok(Math.max(...values) - Math.min(...values) >= b.rect.height * .3)
  }
  assert.ok(b.context.calls.some(([op, text]) => op === 'fillText' && text === 'Neighbor · 510'))
  engine.dispose()
})

test('finite versioned saved coordinates round-trip and legacy rows remain untouched', () => {
  const legacy = Object.freeze({ id: 1, x: 2.1, y: -3.2, z: 4.3 })
  const modern = Object.freeze(encodePosition(2, -40.313, 32.25))
  assert.deepEqual(decodePosition(modern), { version: 1, x: -40.313, y: 32.25 })
  assert.deepEqual(decodePosition(JSON.parse(JSON.stringify(modern))), decodePosition(modern))
  assert.equal(modern.z, 2 ** -40, 'the exact V1 marker is nearly zero for legacy 3D readers')
  assert.ok(Math.abs(modern.x) < 2 && Math.abs(modern.y) < 2, 'legacy readers see nearby lattice coordinates')
  assert.equal(decodePosition(legacy).version, 0)
  assert.equal(decodePosition({ ...legacy, x: Infinity }), null)
  assert.ok(Number.isFinite(decodePosition({ ...legacy, x: 1e308, z: -1e308 }).x))
  assert.throws(() => encodePosition(1, NaN, 3), RangeError)
  const saved = new Map([[1, legacy], [2, modern]])
  const layout = buildLayout({ ...scene, positions: saved })
  assert.deepEqual([layout.byId.get(2).localX, layout.byId.get(2).localY], [-40.313, 32.25])
  assert.deepEqual(saved, new Map([[1, legacy], [2, modern]]))
})

test('local, outer, passive and incident geometry have independent LOD and picks', () => {
  const base = buildLayout(scene)
  const rest = draw(base)
  assert.equal(rest.frame.stats.localEdges, 3, 'ordinary links only inside the focus')
  assert.equal(rest.frame.stats.incidentEdges, 0)
  assert.equal(rest.frame.stats.relationLabels, 0)
  const b = toScreen(base.byGroup.get('B'), rest.frame)
  assert.equal(pickGroup(rest.frame, b.x, b.y), 'B')
  const label = rest.ctx.calls.find(x => x[0] === 'fillText' && x[1] === 'Beta · 2')
  assert.ok(label, 'an outer galaxy has a navigable label')
  assert.equal(pickGroup(rest.frame, label[2] + 2, label[3] + 2), 'B')
  const star = base.byId.get(4)
  const outer = toScreen({ x: star.group.x + star.localX * OUTER_SCALE, y: star.group.y + star.localY * OUTER_SCALE }, rest.frame)
  assert.equal(pickStar(rest.frame, outer.x, outer.y), null)
  const hover = draw(base, { hoverId: 1 })
  assert.equal(hover.frame.stats.incidentEdges, 4, 'three true links (including cross-group) and one passive pair')
  assert.equal(hover.frame.stats.localEdges, 1, 'non-incident links in other galaxies remain invisible')
  assert.ok(hover.frame.stats.relationLabels > 0)
  assert.equal(pickStar(hover.frame, outer.x, outer.y), 4)
  const pairToggled = draw(buildLayout({ ...scene, showPairs: true, showLabels: true }))
  assert.equal(pairToggled.frame.stats.localEdges, 5)
  assert.ok(pairToggled.frame.stats.relationLabels > 0)
  const semantic = draw(base, { selection: { semanticIds: [1, 4] } })
  assert.equal(semantic.frame.stats.incidentEdges, 0)
  assert.equal(pickStar(hover.frame, outer.x, outer.y), star.id, 'minicluster dots are projected from actual member positions')
  assert.ok(hover.ctx.calls.some(([op, , , , , x, y]) => op === 'bezierCurveTo' && x === outer.x && y === outer.y), 'cross-galaxy link and its compressed endpoint coincide')
  assert.ok(hover.ctx.calls.filter(([op]) => op === 'fillText').every(([, text]) => !text.includes('sample') && !text.startsWith('#')))
  assert.equal(draw(base, { selection: { ids: [1], primaryId: 1 } }).frame.stats.incidentEdges, 3, 'gray pairs are not sticky when their source is only selected')
})

test('neutral 2.5/4/5.5 px star cores, sharp type rings, hub needles and bounded micro-halos', () => {
  const all = [1, 2, 3, 4, 5].map(event)
  const links = [edge(1, 2), edge(1, 3), edge(1, 4)]
  const local = { events: all, groups: [{ id: 'A', ids: all.map(e => e.id) }], edges: links,
    pairs: [pairs[0]], showPairs: true, positions: all.map(e => encodePosition(e.id, e.id * 40 - 120, 0)) }
  const layout = buildLayout(local)
  const filtered = buildLayout({ ...local, edges: [], layoutEdges: links })
  assert.equal(layout.byId.get(1).degree, 3)
  assert.equal(filtered.byId.get(1).degree, 3)
  assert.equal(layout.byId.get(5).degree, 0)
  const ctx = fakeContext()
  let gradients = 0, sprites = 0
  ctx.canvas = { ownerDocument: { defaultView: { OffscreenCanvas: class {
    constructor() { sprites++ }
    getContext() { const sprite = fakeContext(false); sprite.createRadialGradient = () => { gradients++; return { addColorStop() {} } }; return sprite }
  } } } }
  const paints = []
  ctx.drawImage = (_, x, y, w, h) => paints.push({ blend: ctx.globalCompositeOperation, alpha: ctx.globalAlpha, x: x + w / 2, y: y + h / 2, r: w / 2 })
  const state = { width: 1000, height: 600, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A' }
  for (const theme of [palette, paperPalette]) {
    paints.length = 0; ctx.calls.length = 0
    const frame = drawGraph(ctx, layout, { ...state, palette: theme })
    const arcs = ctx.calls.filter(([op, , , r, , , fill]) => op === 'arc' && r <= 2.75 && fill === theme.core)
    const coreByCenter = new Map(arcs.map(([, x, y, r]) => [`${x},${y}`, r]))
    assert.deepEqual([...new Set(coreByCenter.values())].sort((a, b) => a - b), [1.25, 2, 2.75])
    assert.equal(frame.stats.halos, frame.stats.localStars)
    assert.ok(paints.every(({ x, y, r, blend, alpha }) => r <= coreByCenter.get(`${x},${y}`) * 2.2 + 1e-8 && blend === 'source-over' && alpha <= .18))
    assert.ok(ctx.calls.some(([op, color, weight, alpha]) => op === 'stroke' && color === theme.kinds.decision && weight === 1.3 && alpha < .6))
    assert.ok(ctx.calls.some(([op, color, weight]) => op === 'stroke' && color === theme.core && weight === 1))
    assert.ok(ctx.calls.some(([op, color, , alpha]) => op === 'stroke' && color === theme.edge && alpha === 1))
  }
  assert.equal(sprites, 2, 'one cached mask per actual type color')
  drawGraph(ctx, layout, { ...state, hoverId: 1 })
  assert.equal(gradients, sprites, 'hover reuses the existing theme sprites')
  assert.ok(ctx.calls.some(([op, color, weight, alpha]) => op === 'stroke' && color === palette.kinds.decision && weight === 1 && alpha > .9), 'hover paints sharp, typed direction chevrons')
})

test('cubic clip keeps a viewport crossing even with both stars outside; pick is spatial', () => {
  const relation = edge(1, 2)
  const layout = buildLayout({ events: [event(1), event(2)], groups: [{ id: 'A', ids: [1, 2] }], edges: [relation], positions: [encodePosition(1, -920, 0), encodePosition(2, 920, 0)] })
  const c = curveFor(layout.links[0])
  const actualMiddleY = (c.y0 + 3 * c.y1 + 3 * c.y2 + c.y3) / 8
  const selected = draw(layout, { selection: { ids: [1], primaryId: 1 } })
  assert.equal(selected.frame.stats.localStars, 0)
  assert.equal(selected.frame.stats.incidentEdges, 1)
  assert.equal(selected.ctx.calls.filter(x => x[0] === 'bezierCurveTo').length, 1)
  assert.equal(pickEdge(selected.frame, 500, 300 + actualMiddleY), relation)
  assert.equal(pickEdge(selected.frame, 500, 250), null)
  const rest = draw(layout)
  assert.equal(rest.frame.stats.localEdges, 1)
  assert.equal(pickEdge(rest.frame, 500, 300 + actualMiddleY), null, 'passive edges do not enter the interaction index')
  const notNear = draw(layout, { camera: { x: 0, y: 5000, zoom: 1 }, hoverId: 1 })
  assert.equal(notNear.frame.stats.incidentEdges, 0)
  assert.equal(notNear.ctx.calls.filter(x => x[0] === 'bezierCurveTo').length, 0)
})

test('DPR, dirty RAF, zoom-pan/galaxy flight, drag save and canceled drag', () => {
  const b = fakeBrowser(), hovered = [], moved = [], selected = [], focused = []
  const engine = createGraphCanvas(b.canvas, { palette, onHover: id => hovered.push(id), onMove: rows => moved.push(...rows), onSelect: s => selected.push(s), onFocusGroup: id => focused.push(id) })
  const positions = new Map([[1, encodePosition(1, 0, 0)], [2, encodePosition(2, 45, 30)]])
  engine.setScene({ ...scene, positions })
  b.settle()
  const [x1, y1] = hubPoint(b)
  const second = lastPaint(b).find(([op, x, y, r, , , fill]) => op === 'arc' && r === 2 && fill === palette.core && x > x1 && Math.abs((y - y1) - (x - x1) * 2 / 3) < 1e-9)
  assert.ok(second, 'read fitted screen coordinates for the second pinned star')
  const [, x2, y2] = second
  const fitZoom = (x2 - x1) / 45
  assert.ok(b.context.calls.some(([op, text]) => op === 'fillText' && text === 'Beta · 2'), 'initial camera keeps real peripheral groups in view')
  assert.deepEqual([b.canvas.width, b.canvas.height], [2000, 1200])
  assert.deepEqual(b.context.calls.find(x => x[0] === 'setTransform'), ['setTransform', 2, 0, 0, 2, 0, 0])
  assert.equal(moved.length, 0, 'opening the scene does not save legacy or new rows')
  const tickCalls = b.context.calls.length
  b.advance(10_000)
  assert.equal(b.context.calls.length, tickCalls, 'idle time performs no layout, draw, or RAF work')
  b.emit('pointermove', x1, y1)
  b.settle()
  b.emit('pointermove', x1 + 1, y1)
  assert.deepEqual(hovered, [1])
  assert.equal(b.frames.size, 0, 'stationary hover target does not request frames')
  b.emit('pointerdown', x1, y1)
  b.emit('pointerup', x1, y1)
  b.settle()
  assert.deepEqual(selected.pop(), { ids: [1], primaryId: 1, mode: 'replace' })
  engine.setSelection({ ids: [1], primaryId: 1 })
  b.settle()
  b.emit('pointerdown', x2, y2, { shiftKey: true })
  b.emit('pointerup', x2, y2, { shiftKey: true })
  assert.deepEqual(selected.pop(), { ids: [1, 2], primaryId: 2, mode: 'range' })
  b.emit('pointerdown', x1 - 15, y1 - 12, { shiftKey: true })
  b.emit('pointermove', x2 + 15, y2 + 15, { shiftKey: true })
  b.settle()
  b.emit('pointerup', x2 + 15, y2 + 15, { shiftKey: true })
  const box = selected.pop()
  assert.equal(box.mode, 'box')
  assert.ok(box.ids.includes(1) && box.ids.includes(2))
  b.emit('pointerdown', x1, y1)
  b.emit('pointermove', x1 + 50, y1 + 36)
  b.settle()
  assert.equal(moved.length, 0)
  b.emit('pointerup', x1 + 50, y1 + 36)
  b.settle()
  assert.equal(moved.length, 1)
  const saved = decodePosition(moved[0])
  assert.equal(saved.version, 1)
  assert.ok(Math.abs(saved.x * fitZoom - 50) < 1e-9 && Math.abs(saved.y * fitZoom - 36) < 1e-9)
  assert.deepEqual(decodePosition(positions.get(1)), { version: 1, x: 0, y: 0 }, 'caller-owned position rows remain unchanged')
  b.emit('pointerdown', x1 + 50, y1 + 36)
  b.emit('pointermove', x1 + 100, y1 + 100)
  b.emit('pointercancel', x1 + 100, y1 + 100)
  b.settle()
  assert.equal(moved.length, 1)
  b.emit('pointerdown', x1 + 50, y1 + 36)
  b.emit('pointerup', x1 + 50, y1 + 36)
  assert.equal(selected.pop().primaryId, 1, 'cancel restores the star')
  b.emit('pointerdown', 60, 60)
  b.emit('pointermove', 94, 90)
  b.emit('pointerup', 94, 90)
  b.settle()
  b.emit('pointerdown', x1 + 84, y1 + 66)
  b.emit('pointerup', x1 + 84, y1 + 66)
  assert.equal(selected.pop().primaryId, 1, 'blank drag pans the camera by CSS pixels')
  engine.resetView()
  b.settle()
  const savedScreen = hubPoint(b)
  b.emit('wheel', 500, 300, { deltaY: 360, deltaMode: 0 })
  b.settle()
  const factor = Math.exp(-360 * .0016), zoomedScreen = hubPoint(b)
  assert.ok(Math.abs(zoomedScreen[0] - (500 + (savedScreen[0] - 500) * factor)) < 1e-8)
  assert.ok(Math.abs(zoomedScreen[1] - (300 + (savedScreen[1] - 300) * factor)) < 1e-8)
  engine.resetView(); b.settle()
  const [, , labelX, labelY] = lastPaint(b).find(([op, text]) => op === 'fillText' && text === 'Beta · 2')
  b.emit('pointerdown', labelX + 2, labelY + 2)
  b.emit('pointerup', labelX + 2, labelY + 2)
  assert.deepEqual(focused, ['B'])
  assert.equal(b.frames.size, 1)
  b.advance()
  assert.equal(b.frames.size, 1, 'flight schedules successive frames')
  b.settle()
  engine.focusIds([1])
  b.settle()
  assert.deepEqual(focused, ['B'], 'imperative focus does not clear the inspector via callback')
  engine.setScene({ ...scene, focusGroupId: 'C', visibleIds: new Set([1, 4]) })
  b.settle()
  const last = b.context.calls.findLastIndex(x => x[0] === 'setTransform')
  assert.equal(b.context.calls.slice(last).find(x => x[0] === 'fillText')[1], 'Empty', 'externally requested empty galaxy retains focus')
  b.view.devicePixelRatio = 1.5
  b.dprChange()
  b.settle()
  assert.deepEqual([b.canvas.width, b.canvas.height], [1500, 900])
  engine.resetView()
  assert.equal(b.frames.size, 1)
  engine.dispose()
  assert.equal(b.frames.size + b.listeners.size + b.windowListeners.size, 0)
  assert.equal(b.disconnected(), true)
  assert.equal(b.motionWatched(), false)
})

const assertScaleAt = (point, initial, pivot, ratio) => {
  for (const i of [0, 1]) assert.ok(Math.abs(point[i] - (pivot[i] + (initial[i] - pivot[i]) * ratio)) < 1e-8)
}

test('wheel zoom normalizes delta modes, preserves the live cursor anchor, and uses elapsed time', () => {
  const setup = () => {
    const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
    engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
    return { b, engine, initial: hubPoint(b) }
  }
  const pivot = [440, 210], ratio = Math.exp(-120 * .0016)
  for (const [deltaMode, deltaY, times] of [[0, 120, [10, 15, 25]], [1, 120 / 16, [50]], [2, 120 / 600, [20, 30]]]) {
    const { b, engine, initial } = setup()
    b.emit('wheel', ...pivot, { deltaY, deltaMode })
    assert.deepEqual(hubPoint(b), initial, 'an event does not jump before RAF')
    let elapsed = 0
    for (const ms of times) {
      b.advance(ms); elapsed += ms
      assertScaleAt(hubPoint(b), initial, pivot, 1 + (ratio - 1) * (1 - Math.exp(-elapsed / 1000 * 14)))
    }
    const live = hubPoint(b)
    b.emit('wheel', ...live, { deltaY: 120, deltaMode: 0 })
    b.advance(32)
    assertScaleAt(hubPoint(b), live, live, 1)
    b.settle()
    assertScaleAt(hubPoint(b), live, live, 1)
    const painted = b.context.calls.length
    b.advance(1000)
    assert.equal(b.context.calls.length, painted)
    engine.dispose()
  }
  const { b, engine, initial } = setup()
  b.emit('wheel', ...pivot, { deltaY: 60 }); b.emit('wheel', ...pivot, { deltaY: 60 })
  b.settle()
  assertScaleAt(hubPoint(b), initial, pivot, ratio)
  engine.dispose()
})

test('entry and exit reuse the .88 camera spring and reduced motion snaps', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette, animateEntrance: true })
  const pivot = [500, 300]
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] })
  b.advance(0)
  const initial = hubPoint(b)
  b.advance(50)
  const intermediate = hubPoint(b)
  b.settle()
  const fit = hubPoint(b)
  assertScaleAt(initial, fit, pivot, .88)
  assertScaleAt(intermediate, fit, pivot, 1 - .12 * Math.exp(-.7))
  engine.setDepth(false); b.advance(50)
  assertScaleAt(hubPoint(b), fit, pivot, .88 + .12 * Math.exp(-.7))
  b.settle()
  assertScaleAt(hubPoint(b), fit, pivot, .88)
  engine.setDepth(true); b.reducedMotion(true); b.advance()
  assert.deepEqual(hubPoint(b), fit)
  assert.equal(b.frames.size, 0)
  engine.setDepth(false); b.advance()
  assert.deepEqual(hubPoint(b), fit, 'closing has no camera animation in reduced motion')
  assert.equal(b.frames.size, 0)
  engine.dispose()
})

test('screen-space neutral radial themes, spiral guides, and no dust or event text', () => {
  const state = { width: 1000, height: 600, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A' }
  const ctx = fakeContext(), layout = buildLayout(scene)
  drawGraph(ctx, layout, state)
  const first = [...ctx.calls]; ctx.calls.length = 0
  drawGraph(ctx, layout, { ...state, camera: { x: 15, y: 35, zoom: 1.7 }, hoverId: 1 })
  assert.deepEqual(first.filter(([op]) => op === 'gradientStop'), [['gradientStop', 0, '#161618'], ['gradientStop', 1, '#0e0e10']])
  assert.equal(ctx.calls.filter(([op]) => op === 'radialGradient').length, 0, 'camera motion reuses the backdrop gradient')
  const dust = calls => calls.filter(([op, , , w]) => op === 'fillRect' && w < 2)
  assert.equal(dust(first).length + dust(ctx.calls).length, 0)
  assert.ok(first.some(([op, dash]) => op === 'setLineDash' && dash.length), 'arms use a subtle dashed guide')
  assert.ok(first.some(([op, color]) => op === 'stroke' && color === palette.guide))
  assert.ok(first.filter(([op, , , r]) => op === 'arc' && r > 8).every(([, , , , a, b]) => b - a < Math.PI), 'no closed large rings')
  assert.ok(first.some(([op, text]) => op === 'fillText' && text === 'Alpha'))
  assert.ok(first.some(([op, text]) => op === 'fillText' && text === 'Beta · 2'))
  assert.ok(ctx.calls.filter(([op]) => op === 'fillText').every(([, text]) => !text.includes('sample')))
  ctx.calls.length = 0
  drawGraph(ctx, layout, { ...state, palette: paperPalette })
  assert.deepEqual(ctx.calls.filter(([op]) => op === 'gradientStop'), [['gradientStop', 0, '#faf9f6'], ['gradientStop', 1, '#f0efea']])
  assert.ok(ctx.calls.some(([op, color]) => op === 'stroke' && color === paperPalette.guide))
  assert.equal(dust(ctx.calls).length, 0)
})

test('hover anchor is the center in CSS pixels, clears during gestures, and blank click clears selection', () => {
  const b = fakeBrowser(), anchors = [], hovered = [], selected = []
  const engine = createGraphCanvas(b.canvas, { palette, onHover: id => hovered.push(id), onHoverAnchor: value => anchors.push(value), onSelect: value => selected.push(value) })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] })
  b.settle()
  const [x, y] = hubPoint(b)
  b.emit('pointermove', x + 1, y)
  b.settle()
  assert.deepEqual(anchors, [{ id: 1, x, y }])
  assert.deepEqual(hovered, [1])
  b.rect.width += 8; b.resize(); b.settle()
  const [rx, ry] = hubPoint(b)
  assert.notEqual(rx, x, 'resized star projection moves')
  assert.deepEqual(anchors.at(-1), { id: 1, x: rx, y: ry })
  assert.deepEqual(hovered, [1], 'camera projection can update without changing the legacy hover identity')
  b.emit('pointerdown', rx, ry)
  assert.equal(anchors.at(-1), null)
  b.emit('pointermove', rx + 30, ry + 25); b.settle()
  assert.equal(anchors.at(-1), null)
  b.emit('pointercancel', rx + 30, ry + 25); b.settle()
  engine.setSelection({ ids: [1], primaryId: 1 })
  b.settle()
  b.emit('pointerdown', 100, 110); b.emit('pointerup', 100, 110)
  assert.deepEqual(selected.pop(), { ids: [], primaryId: null, mode: 'replace' })
  engine.dispose()
})

test('a visible search hit stays highlighted without keeping RAF awake', () => {
  const b = fakeBrowser()
  const positions = [encodePosition(1, 0, 0), encodePosition(2, 8180, -8180)]
  const engine = createGraphCanvas(b.canvas, { palette })
  engine.setScene({ ...scene, positions }); b.settle()
  engine.setSelection({ semanticIds: [2] }); b.settle()
  assert.equal(b.frames.size, 0, 'a filtered or offscreen hit must not keep RAF awake')
  engine.setSelection({ semanticIds: [1] })
  const arc = () => {
    const [x, y] = hubPoint(b)
    return lastPaint(b).findLast(([op, cx, cy, r, , , , stroke, weight]) =>
      op === 'arc' && cx === x && cy === y && r > 2.75 && stroke === palette.kinds.decision && weight === 1.45)
  }
  b.settle(); const first = arc(); assert.ok(first)
  b.advance(250); assert.deepEqual(arc(), first, 'stationary search rings do not repaint')
  b.reducedMotion(true); b.settle()
  assert.ok(arc(), 'search remains visibly marked with reduced motion')
  engine.resetView(); b.advance()
  assert.equal(b.frames.size, 0, 'reduced-motion camera snaps without an ongoing flight')
  b.reducedMotion(false); b.settle()
  assert.ok(arc(), 'restoring motion keeps the highlighted ring without scheduling RAF')
  engine.setScene({ ...scene, positions, visibleIds: new Set([2]) }); b.settle()
  assert.equal(b.frames.size, 0, 'filtering out the sole visible hit also stays idle')
  engine.dispose()
})

function largeScene(n, groupsCount = 1) {
  const events = Array.from({ length: n }, (_, i) => event(i + 1))
  const edges = []
  for (let i = 1; i < n; i++) edges.push(edge(i, i + 1), edge(i, n))
  const groups = Array.from({ length: groupsCount }, (_, i) => ({ id: i, label: `Galaxy ${i}`, ids: [] }))
  for (const event of events) groups[(event.id - 1) % groupsCount].ids.push(event.id)
  return { events, edges, groups, showLabels: true, showPairs: true }
}

test('4000-node view enforces draw and scan budgets, and dense selection is not one frame per node', () => {
  const layout = buildLayout(largeScene(4000))
  const ctx = fakeContext(false)
  const selection = { ids: new Set(layout.byId.keys()), primaryId: 4000 }
  const frame = drawGraph(ctx, layout, { width: 1600, height: 1000, palette, camera: { x: 0, y: 0, zoom: .43 }, focusGroupId: 0, selection })
  for (const key of Object.keys(LIMITS)) assert.ok(frame.stats[key] <= LIMITS[key], `${key} must be bounded`)
  assert.equal(frame.stats.localStars, LIMITS.localStars)
  assert.equal(frame.stats.incidentEdges, LIMITS.incidentEdges)
  assert.ok(frame.visited.localEdges <= 1800)
  assert.ok(frame.visited.incidentEdges <= 1200)
  assert.ok(frame.visited.outerStars <= 2600)
})
