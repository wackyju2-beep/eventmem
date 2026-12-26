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
  for (const method of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'arc', 'ellipse', 'setLineDash', 'stroke', 'fill', 'bezierCurveTo']) context[method] = log(method)
  context.fillText = (...args) => log('fillText')(...args, context.fillStyle, context.globalAlpha)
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
    getBoundingClientRect: () => rect, getContext: (type, options) => { assert.equal(type, '2d'); assert.equal(options.alpha, true); return context },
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
const hubPoint = b => lastPaint(b).find(([op, , , r, , , fill]) => op === 'arc' && r >= 6.25 && r <= 7.01 && fill === palette.core).slice(1, 3)

test('idle mouse movement and leave never shift painted stars, satellite clouds or the dial', () => {
  const b = fakeBrowser(), hovered = []
  const engine = createGraphCanvas(b.canvas, { palette, onHover: id => hovered.push(id) })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const painted = () => {
    const calls = lastPaint(b)
    const hub = hubPoint(b)
    const dial = calls.find(([op, , , , , , , style, width, alpha]) => op === 'arc' && style === palette.text && width === .7 && alpha === .24)
    const outer = calls.find(([op, , , , , , , style, width, alpha]) => op === 'arc' && style === palette.text && width === .7 && (alpha === .13 || alpha === .25))
    assert.ok(dial, 'the dial is actually drawn')
    assert.ok(outer, 'a satellite orbit is actually drawn')
    return { hub, dial: dial.slice(1, 3), outer: outer.slice(1, 3) }
  }
  const baseline = painted(), [x, y] = baseline.hub
  for (const [px, py] of [[x, y], [900, 100], [50, 500], [x, y]]) {
    b.emit('pointermove', px, py)
    b.advance(30)
    assert.deepEqual(painted(), baseline, `painted positions stay fixed while pointer moves to ${px},${py}`)
    b.settle()
    assert.deepEqual(painted(), baseline, 'positions remain fixed after hover animation settles')
  }
  assert.ok(hovered.includes(1), 'moving across a star still triggers hover')
  b.emit('pointerleave'); b.advance(30)
  assert.deepEqual(painted(), baseline, 'leaving the canvas does not shift the chart')
  b.settle()
  assert.deepEqual(painted(), baseline, 'the chart stays fixed after pointerleave settles')
  engine.dispose()
})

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
  const bodies = b.context.calls.filter(([op, , , r, , , fill]) => op === 'arc' && r === 3.5 && fill === palette.core)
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

test('neutral 3.5/4.25/6.25 px star radii, sharp type rings, hub needles and bounded micro-halos', () => {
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
  const haloAlpha = {}
  for (const theme of [palette, paperPalette]) {
    paints.length = 0; ctx.calls.length = 0
    const frame = drawGraph(ctx, layout, { ...state, palette: theme })
    const arcs = ctx.calls.filter(([op, , , r, , , fill]) => op === 'arc' && r <= 6.25 && fill === theme.core)
    const coreByCenter = new Map(arcs.map(([, x, y, r]) => [`${x},${y}`, r]))
    assert.deepEqual([...new Set(coreByCenter.values())].sort((a, b) => a - b), [3.5, 4.25, 6.25])
    assert.equal(frame.stats.halos, frame.stats.localStars)
    assert.ok(paints.every(({ x, y, r, blend, alpha }) => r <= coreByCenter.get(`${x},${y}`) * 2.2 + 1e-8 && blend === 'source-over' && alpha <= .18))
    haloAlpha[theme.dark ? 'dark' : 'paper'] = Math.max(...paints.map(paint => paint.alpha))
    assert.ok(ctx.calls.some(([op, color, weight, alpha]) => op === 'stroke' && color === theme.kinds.decision && weight === 1.6 && alpha < .6))
    assert.ok(ctx.calls.some(([op, color, weight]) => op === 'stroke' && color === theme.core && weight === 1))
    assert.ok(ctx.calls.some(([op, color, , alpha]) => op === 'stroke' && color === theme.edge && alpha === 1))
  }
  // Quiet paper stars want the spec's faint 0.14 aura; lighting one only lifts it a little.
  assert.ok(Math.abs(haloAlpha.paper - .14) < .01, `paper halo settles at 0.14, got ${haloAlpha.paper}`)
  assert.ok(haloAlpha.dark < haloAlpha.paper, 'the dark theme keeps its tighter aura')
  assert.equal(sprites, 2, 'one cached mask per actual type color')
  drawGraph(ctx, layout, { ...state, hoverId: 1 })
  assert.equal(gradients, sprites, 'hover reuses the existing theme sprites')
  assert.ok(ctx.calls.some(([op, color, weight, alpha]) => op === 'stroke' && color === palette.kinds.decision && weight === 1.2 && alpha >= .9), 'hover paints sharp, typed direction chevrons')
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
  const second = lastPaint(b).find(([op, x, y, r, , , fill]) => op === 'arc' && r === 4.25 && fill === palette.core && x > x1 && Math.abs((y - y1) - (x - x1) * 2 / 3) < 1e-9)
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
  assert.equal(b.frames.size, 1, 'pointer movement starts bounded hover animation and flow')
  b.settle()
  assert.equal(b.frames.size, 0, 'stationary hover eventually sleeps')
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

test('entry spirals about the fixed camera; exit contracts and reduced motion snaps', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette, animateEntrance: true })
  const data = { events: [event(1), event(2)], groups: [{ id: 'A', label: 'Alpha', ids: [1, 2] }], edges: [edge(1, 2)], focusGroupId: 'A', positions: [encodePosition(1, 0, 0), encodePosition(2, 60, 0)] }
  const centers = () => lastPaint(b).filter(([op, , , r, , , fill]) => op === 'arc' && r === 4.25 && fill === palette.core).map(([, x, y]) => [x, y])
  engine.setScene(data); b.advance(0)
  const initial = centers()
  assert.equal(initial.length, 2)
  b.advance(100); const mid = centers()
  b.settle(); const fit = centers()
  assert.equal(fit.length, 2)
  const initialDistance = Math.hypot(initial[1][0] - initial[0][0], initial[1][1] - initial[0][1])
  const midDistance = Math.hypot(mid[1][0] - mid[0][0], mid[1][1] - mid[0][1])
  const fitDistance = Math.hypot(fit[1][0] - fit[0][0], fit[1][1] - fit[0][1])
  assert.ok(Math.abs(initialDistance / fitDistance - .38) < .001, 'stars begin at 38% radius')
  assert.ok(midDistance > initialDistance && midDistance < fitDistance)
  assert.ok(Math.abs(initial[1][1] - initial[0][1]) > 1, 'stars rotate while contracting')
  engine.setDepth(false); b.advance(150); const closing = centers()
  assert.ok(Math.hypot(closing[1][0] - closing[0][0], closing[1][1] - closing[0][1]) < fitDistance)
  b.settle(); assert.equal(b.frames.size, 0)
  engine.setDepth(true); b.reducedMotion(true); b.advance()
  assert.deepEqual(centers(), fit); assert.equal(b.frames.size, 0)
  engine.setDepth(false); b.advance(); assert.equal(b.frames.size, 0)
  engine.dispose()
})

test('drag during entrance or galaxy flight keeps the grabbed screen point and persists the drop', () => {
  const data = { events: [1, 2, 3, 4, 5, 6, 7].map(event), groups: [
    { id: 'A', label: 'Alpha', ids: [1, 2, 3] }, { id: 'B', label: 'Beta', ids: [4, 5, 6, 7] },
  ], edges: [edge(4, 5), edge(4, 6), edge(4, 7)], focusGroupId: 'A',
  positions: [encodePosition(4, 45, -25), encodePosition(5, -60, -40), encodePosition(6, -20, 55), encodePosition(7, 65, 55)] }
  const assertPoint = (actual, expected, note) => {
    assert.ok(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) < 1e-7, `${note}: got ${actual}, expected ${expected}`)
  }
  for (const scenario of ['entrance', 'flight', 'reduced']) for (const cancel of [false, true]) {
    const b = fakeBrowser(), moved = [], selected = []
    // A and B share the same target star for the two animation scenarios.
    const target = scenario !== 'flight' ? { ...data, groups: [{ id: 'B', label: 'Beta', ids: [4, 5, 6, 7] }], focusGroupId: 'B' } : data
    const engine = createGraphCanvas(b.canvas, { palette, animateEntrance: scenario !== 'flight', onMove: rows => moved.push(...rows), onSelect: value => selected.push(value) })
    if (scenario === 'reduced') b.reducedMotion(true)
    engine.setScene(target)
    if (scenario === 'flight') {
      b.settle(); engine.setScene({ ...target, focusGroupId: 'B' }); b.advance(100)
    } else if (scenario === 'reduced') b.settle()
    else b.advance(20)
    if (scenario !== 'reduced') { b.emit('pointermove', 900, 100); b.advance(24) }
    const initial = hubPoint(b), [downX, downY] = [initial[0] + 2, initial[1] - 1]
    b.emit('pointerdown', downX, downY)
    b.advance(50) // Animation can advance while the button is held before drag threshold.
    b.emit('pointermove', downX + 55, downY + 30); b.advance(16)
    assertPoint(hubPoint(b), [initial[0] + 55, initial[1] + 30], `${scenario} first drag frame`)
    b.advance(100)
    assertPoint(hubPoint(b), [initial[0] + 55, initial[1] + 30], `${scenario} stationary drag frame`)
    if (cancel) {
      b.emit('pointercancel', downX + 55, downY + 30); b.settle()
      assert.equal(moved.length, 0, `${scenario} cancel must not save`)
      const restored = hubPoint(b)
      engine.setScene({ ...target, focusGroupId: 'B', positions: [...target.positions] }); b.settle()
      assertPoint(hubPoint(b), restored, `${scenario} cancel restores the original coordinates`)
    } else {
      b.emit('pointerup', downX + 55, downY + 30); b.settle()
      assert.equal(moved.length, 1, `${scenario} drop saves exactly one position`)
      assert.equal(moved[0].id, 4)
      assertPoint(hubPoint(b), [initial[0] + 55, initial[1] + 30], `${scenario} drop must not jump`)
      const positions = [...target.positions.filter(row => row.id !== 4), moved[0]]
      engine.setScene({ ...target, focusGroupId: 'B', positions }); b.settle()
      assertPoint(hubPoint(b), [initial[0] + 55, initial[1] + 30], `${scenario} saved position must round-trip`)
    }
    assert.equal(selected.length, 0, 'a drag does not select')
    engine.dispose()
  }
})

test('returning a static dragged star to its original position does not write a row', () => {
  const b = fakeBrowser(), moved = []
  const engine = createGraphCanvas(b.canvas, { palette, onMove: rows => moved.push(...rows) })
  engine.setScene({ ...scene, positions: [encodePosition(1, 45, -25)] }); b.settle()
  const [x, y] = hubPoint(b)
  b.emit('pointerdown', x + 1, y + 2); b.emit('pointermove', x + 26, y + 17)
  b.emit('pointermove', x + 1, y + 2); b.emit('pointerup', x + 1, y + 2)
  b.settle()
  assert.equal(moved.length, 0)
  engine.dispose()
})

test('clicking a star during entrance or flight does not cancel animation or write a position', () => {
  const data = { events: [1, 2, 3, 4, 5, 6, 7].map(event), groups: [
    { id: 'A', label: 'Alpha', ids: [1, 2, 3] }, { id: 'B', label: 'Beta', ids: [4, 5, 6, 7] },
  ], edges: [edge(4, 5), edge(4, 6), edge(4, 7)], focusGroupId: 'A',
  positions: [encodePosition(4, 45, -25), encodePosition(5, -60, -40), encodePosition(6, -20, 55), encodePosition(7, 65, 55)] }
  for (const scenario of ['entrance', 'flight']) {
    const setup = () => {
      const b = fakeBrowser(), moved = [], selected = []
      const target = scenario === 'entrance' ? { ...data, groups: [{ id: 'B', label: 'Beta', ids: [4, 5, 6, 7] }], focusGroupId: 'B' } : data
      const engine = createGraphCanvas(b.canvas, { palette, animateEntrance: scenario === 'entrance', onMove: rows => moved.push(...rows), onSelect: value => selected.push(value) })
      engine.setScene(target)
      if (scenario === 'flight') { b.settle(); engine.setScene({ ...target, focusGroupId: 'B' }); b.advance(100) } else b.advance(20)
      return { b, engine, moved, selected }
    }
    const clicked = setup(), control = setup(), [x, y] = hubPoint(clicked.b)
    clicked.b.emit('pointerdown', x + 2, y - 1)
    clicked.b.emit('pointermove', x + 6, y - 1) // Exactly 4px is still a click.
    clicked.b.advance(40); control.b.advance(40)
    clicked.b.emit('pointerup', x + 6, y - 1)
    clicked.b.advance(100); control.b.advance(100)
    const a = hubPoint(clicked.b), c = hubPoint(control.b)
    assert.ok(Math.hypot(a[0] - c[0], a[1] - c[1]) < 1e-7, `${scenario} click must not interrupt the camera or animation`)
    assert.equal(clicked.moved.length, 0); assert.equal(clicked.selected.at(-1)?.primaryId, 4)
    clicked.engine.dispose(); control.engine.dispose()
  }
})

test('transparent neutral themes, astrolabe marks, spiral guides and no dust or event text', () => {
  const state = { width: 1000, height: 600, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A' }
  const ctx = fakeContext(), layout = buildLayout(scene)
  drawGraph(ctx, layout, state)
  const first = [...ctx.calls]; ctx.calls.length = 0
  drawGraph(ctx, layout, { ...state, camera: { x: 15, y: 35, zoom: 1.7 }, hoverId: 1 })
  assert.ok(first.some(([op, x, y, w, h]) => op === 'clearRect' && x === 0 && y === 0 && w === 1000 && h === 600), 'transparent clear exposes the shared grid')
  assert.equal(first.filter(([op]) => op === 'fillRect' || op === 'radialGradient').length, 0, 'no opaque background')
  const dust = calls => calls.filter(([op, , , w]) => op === 'fillRect' && w < 2)
  assert.equal(dust(first).length + dust(ctx.calls).length, 0)
  assert.ok(first.some(([op, dash]) => op === 'setLineDash' && dash.length), 'arms use a subtle dashed guide')
  assert.ok(first.some(([op, color]) => op === 'stroke' && color === palette.guide))
  for (const mark of ['00', '90', '180', '270']) assert.ok(first.some(([op, text]) => op === 'fillText' && text === mark), `dial marks ${mark}`)
  assert.ok(first.some(([op, text]) => op === 'fillText' && text === 'Alpha'))
  assert.ok(first.some(([op, text]) => op === 'fillText' && text === 'Beta · 2'))
  assert.ok(ctx.calls.filter(([op]) => op === 'fillText').every(([, text]) => !text.includes('sample')))
  ctx.calls.length = 0
  drawGraph(ctx, layout, { ...state, palette: paperPalette })
  assert.ok(ctx.calls.some(([op]) => op === 'clearRect'))
  assert.equal(ctx.calls.filter(([op]) => op === 'fillRect' || op === 'radialGradient').length, 0)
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
  const [hoverX, hoverY] = hubPoint(b)
  assert.deepEqual(anchors.at(-1), { id: 1, x: hoverX, y: hoverY })
  assert.deepEqual([hoverX, hoverY], [x, y], 'hover does not shift the anchor')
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
      op === 'arc' && cx === x && cy === y && r > 6.25 && stroke === palette.gems.decision && weight === 1.6)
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

test('spiral shares exact star, outer-group, edge and box hit geometry in both themes', () => {
  for (const theme of [palette, paperPalette]) for (const unfold of [1, .45]) {
    const layout = buildLayout({ ...scene, positions: [encodePosition(1, 0, 0), encodePosition(2, 60, 40)] })
    const common = { width: 1000, height: 600, camera: { x: 0, y: 0, zoom: .8 }, focusGroupId: 'A', palette: theme, hoverId: 1 }
    const base = drawGraph(fakeContext(), layout, { ...common, effects: { unfold } })
    const shifted = drawGraph(fakeContext(), layout, { ...common, effects: { unfold, flow: .5 } })
    const point = frame => { let found; frame.points.scan(0, 0, 1000, 600, p => { if (p.id === 1) found = p }); return found }
    const a = point(base), b = point(shifted)
    assert.ok(a && b); assert.deepEqual([b.x, b.y], [a.x, a.y], 'flow does not shift a star')
    assert.equal(pickStar(shifted, b.x, b.y), 1)
    assert.ok(boxIds(layout, shifted, { x0: b.x - 3, y0: b.y - 3, x1: b.x + 3, y1: b.y + 3 }, 'A').includes(1))
    const outerA = base.outerGroups.get('B'), outerB = shifted.outerGroups.get('B')
    if (outerA && outerB) {
      assert.deepEqual([outerB.x, outerB.y], [outerA.x, outerA.y], 'flow does not shift a satellite')
      assert.equal(pickGroup(shifted, outerB.x, outerB.y), 'B')
    }
    let segment
    for (const row of shifted.edgeHits.rows.values()) for (const bin of row.values()) if (bin.length && !segment) segment = bin[0]
    assert.ok(segment, 'an incident edge remains pickable while transformed')
    assert.ok(pickEdge(shifted, (segment.ax + segment.bx) / 2, (segment.ay + segment.by) / 2))
  }
})

test('page transform preserves DPR, HUD and picks; grid follows pan and pointer settles within 300ms', () => {
  const setup = scale => {
    const b = fakeBrowser(), selected = [], vars = {}
    b.canvas.clientWidth = 1000; b.canvas.clientHeight = 600
    b.rect.width = 1000 * scale; b.rect.height = 600 * scale
    b.canvas.closest = () => ({ style: { setProperty: (key, value) => { vars[key] = value } } })
    const hud = {
      back: { getBoundingClientRect: () => ({ right: b.rect.left + 180 * scale }) },
      context: { getBoundingClientRect: () => ({ bottom: b.rect.top + 150 * scale }) },
      dock: { getBoundingClientRect: () => ({ top: b.rect.top + 480 * scale }) },
    }
    const engine = createGraphCanvas(b.canvas, { palette, hud, onSelect: value => selected.push(value) })
    engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
    return { b, engine, selected, vars }
  }
  const plain = setup(1), scaled = setup(.985), { b, engine, selected, vars } = scaled
  assert.deepEqual([b.canvas.width, b.canvas.height], [2000, 1200])
  assert.deepEqual(hubPoint(b), hubPoint(plain.b), 'HUD insets use layout pixels, not transformed rect pixels')
  let [x, y] = hubPoint(b)
  b.emit('pointermove', x * .985, y * .985); b.advance(150); b.advance(150)
  assert.equal(b.frames.size, 0, 'hover flow stops at 300ms')
  ;[x, y] = hubPoint(b)
  b.emit('pointerdown', x * .985, y * .985); b.emit('pointerup', x * .985, y * .985)
  assert.equal(selected.pop().primaryId, 1, 'hit matches painted star during page scale')
  b.rect.width = 1000; b.rect.height = 600 // CSS transition completes without ResizeObserver.
  ;[x, y] = hubPoint(b)
  b.emit('pointerdown', x, y); b.emit('pointerup', x, y)
  assert.equal(selected.pop().primaryId, 1, 'hit stays accurate after scale without resize notification')
  b.emit('pointerdown', 30, 30); b.emit('pointermove', 70, 50); b.emit('pointerup', 70, 50); b.settle()
  assert.ok(Math.abs(parseFloat(vars['--ems-grid-x']) - 10) < .01)
  assert.ok(Math.abs(parseFloat(vars['--ems-grid-y']) - 5) < .01)
  engine.dispose(); plain.engine.dispose()
  assert.equal(vars['--ems-grid-x'], '0px'); assert.equal(vars['--ems-grid-y'], '0px')
})

test('filtering crossfades dropped stars and edges in place, then sleeps', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  const allEdges = [...edges, ...pairs]
  // Ring strokes reuse the last fillStyle, so only the core radii count as star bodies.
  const cores = () => lastPaint(b)
    .filter(([op, , , r, , , fill]) => op === 'arc' && r >= 1.8 && r <= 6.3 && fill === palette.core)
    .map(([, x, y, r, , , , , , alpha]) => ({ x, y, r, alpha }))
  const inks = () => lastPaint(b).filter(([op]) => op === 'stroke').map(([, style, , alpha]) => ({ style, alpha }))
  engine.setScene({ ...scene, allEdges, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const before = cores()
  assert.ok(before.every(p => p.alpha > .9), 'a settled filter paints stars at full alpha')
  assert.equal(b.frames.size, 0)
  // Star 2 and every edge touching it leave the filter; the rest is untouched.
  const kept = edges.filter(e => e.src !== 2 && e.dst !== 2)
  engine.setScene({ ...scene, allEdges, edges: kept, pairs: [pairs[0]], visibleIds: new Set(events.map(e => e.id).filter(id => id !== 2)) })
  b.advance(70)
  const ghosts = cores().filter(p => p.alpha < .9)
  assert.equal(ghosts.length, 1, 'exactly the dropped star dissolves')
  const nearest = Math.min(...before.map(p => Math.hypot(p.x - ghosts[0].x, p.y - ghosts[0].y)))
  // Losing an edge re-runs the neighbor pull, so the ghost may settle a few px off its old spot.
  assert.ok(nearest <= 16, `the ghost stays where it was, drifted ${nearest}`)
  // The ghost shrinks with its fade, so it sits between a grain and a full star.
  assert.ok(ghosts[0].r > 0 && ghosts[0].r < 4.25, `the ghost contracts, got ${ghosts[0].r}`)
  assert.ok(ghosts[0].alpha > 0 && ghosts[0].alpha < .9, `ghost alpha ramps, got ${ghosts[0].alpha}`)
  const fadingEdge = inks().filter(i => i.style === palette.edge && i.alpha > 0 && i.alpha < 1)
  assert.ok(fadingEdge.length, 'a dropped edge fades instead of disappearing')
  const gone = buildLayout({ ...scene, allEdges, edges: kept, pairs: [pairs[0]], visibleIds: new Set(events.map(e => e.id).filter(id => id !== 2)) })
  assert.equal(gone.links.some(link => link.key === 'r|1|2|细化'), false)
  assert.ok(gone.allByKey.has('r|1|2|细化'), 'the dropped edge keeps geometry for the crossfade')
  assert.ok(gone.visibleKeys.has('p|1|3') && !gone.visibleKeys.has('p|2|6'))
  b.settle()
  assert.equal(cores().filter(p => p.alpha < .9).length, 0, 'the ghost is gone once the fade settles')
  assert.equal(inks().filter(i => i.style === palette.edge && i.alpha > 0 && i.alpha < 1).length, 0)
  assert.equal(b.frames.size, 0, 'a finished crossfade leaves RAF asleep')
  b.reducedMotion(true)
  engine.setScene({ ...scene, allEdges, edges, pairs, visibleIds: new Set(events.map(e => e.id)) }); b.settle()
  assert.equal(b.frames.size, 0, 'restoring the filter under reduced motion snaps without animating')
  engine.dispose()
})

test('a crowded galaxy dissolves at its own micro-star size instead of popping back', () => {
  const members = Array.from({ length: 800 }, (_, i) => event(i + 1))
  const links = members.slice(1).map(e => edge(1, e.id))
  const allEdges = [...links]
  const dense = { events: members, edges: links, groups: [{ id: 'A', ids: members.map(e => e.id) }], focusGroupId: 'A', allEdges }
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  // Ring strokes stamp their own fillStyle now, so a core is exactly a core-coloured
  // arc; the radius bound keeps the astrolabe's stale-ink arcs out of the set.
  const cores = () => lastPaint(b)
    .filter(([op, , , r, , , fill]) => op === 'arc' && r <= 7 && fill === palette.core)
    .map(([, x, y, r, , , , , , alpha]) => ({ x, y, r, alpha }))
  engine.setScene({ ...dense, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const before = cores()
  assert.ok(before.length > 100, `the crowded galaxy paints its grains, got ${before.length}`)
  assert.ok(before.every(p => p.r < 3.5), `crowding already shrunk every mark, got ${[...new Set(before.map(p => p.r))]}`)
  engine.setScene({ ...dense, visibleIds: new Set([1]) }); b.advance(70)
  const ghosts = cores().filter(p => p.alpha < .9)
  assert.ok(ghosts.length > 100, `the dropped grains dissolve, got ${ghosts.length}`)
  assert.ok(ghosts.every(p => p.r < 3.5), 'a ghost keeps its micro-star size instead of popping back to 3.5px')
  assert.ok(ghosts.every(p => p.alpha > 0 && p.alpha < .9), 'and it fades out')
  b.settle()
  assert.equal(cores().filter(p => p.alpha < .9).length, 0, 'the dissolve finishes')
  assert.equal(b.frames.size, 0, 'and the crowded fade lets RAF sleep too')
  engine.dispose()
})

test('density shrinks crowded galaxies into granular micro-stars, sparse ones keep precious radii', () => {
  const make = n => {
    const members = Array.from({ length: n }, (_, i) => event(i + 1))
    const links = []
    for (let i = 2; i <= n; i++) links.push(edge(1, i))
    return { events: members, edges: links, groups: [{ id: 'A', ids: members.map(e => e.id) }], focusGroupId: 'A' }
  }
  // `frame.points` is the hit grid, which only ever receives core dots — ring arcs
  // share the core fillStyle and would otherwise pollute the radius set.
  const radii = layout => {
    const ctx = fakeContext()
    const frame = drawGraph(ctx, layout, { width: 1200, height: 800, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A' })
    const found = new Set()
    frame.points.scan(-1e4, -1e4, 1e4, 1e4, p => { found.add(p.r) })
    return { layout, values: [...found].sort((a, b) => a - b) }
  }
  const roomy = radii(buildLayout(make(40))), dense = radii(buildLayout(make(800)))
  assert.equal(roomy.layout.byGroup.get('A').densityScale, 1, 'forty nodes is the density knee')
  assert.ok(roomy.values.length && roomy.values.every(r => r >= 3.5), `a sparse galaxy keeps its full radii, got ${roomy.values}`)
  const density = dense.layout.byGroup.get('A').densityScale
  assert.ok(density >= .46 && density <= 1, `densityScale ${density} stays in its band`)
  assert.ok(dense.values.every(r => r >= 1.8 && r < 3.5), `dense radii ${dense.values}`)
  assert.ok(dense.values.length >= 2, 'crowding still separates hubs from grains')
  assert.ok(dense.layout.byGroup.get('A').spread > 1, 'a crowded spiral widens so the arms stay readable')
  const frame = drawGraph(fakeContext(), dense.layout, { width: 1200, height: 800, palette, camera: { x: 0, y: 0, zoom: .43 }, focusGroupId: 'A' })
  assert.ok(frame.stats.localStars <= LIMITS.localStars, 'crowding never pushes the budget past its ceiling')
})

test('search results light up as gems, everything unmatched softens, and the breath settles', () => {
  const layout = buildLayout(scene)
  const searching = draw(layout, { selection: { semanticIds: [1] } })
  assert.ok(searching.ctx.calls.some(([op, style]) => op === 'stroke' && style === palette.mute),
    'unmatched stars fall back to the muted ink')
  assert.ok(searching.ctx.calls.some(([op, style]) => op === 'stroke' && style === palette.gems.decision),
    'the hit lifts to its saturated gemstone, not the muted kind ink')
  const hovered = draw(layout, { hoverId: 1 })
  assert.ok(hovered.ctx.calls.some(([op, style]) => op === 'stroke' && style === palette.gems.decision),
    'a hovered star lifts to its saturated gemstone')
  assert.ok(hovered.ctx.calls.some(([op, , , , , , fill]) => op === 'arc' && fill === palette.specular),
    'focus hubs get a specular bead')

  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const rings = () => lastPaint(b).filter(([op, , , , , , , style, weight]) =>
    op === 'arc' && style === palette.gems.decision && weight === 1.6).map(([, , , r]) => r)
  // Resting baseline for the same hit, with motion off so no breath is scheduled.
  const still = fakeBrowser(), stillEngine = createGraphCanvas(still.canvas, { palette })
  still.reducedMotion(true)
  stillEngine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); still.settle()
  stillEngine.setSelection({ semanticIds: [1] }); still.settle()
  const resting = lastPaint(still).filter(([op, , , , , , , style, weight]) =>
    op === 'arc' && style === palette.gems.decision && weight === 1.6).map(([, , , r]) => r)
  assert.ok(resting.length, 'the resting semantic ring is painted')
  engine.setSelection({ semanticIds: [1] })
  b.advance(60)
  const breathing = rings()
  assert.ok(breathing.some(r => r > Math.max(...resting)), 'the hit breathes outward once')
  b.settle()
  const settled = rings()
  assert.ok(settled.length && settled.every(r => resting.includes(r)), `the breath collapses back to the resting ring, got ${settled}`)
  b.advance(250)
  assert.deepEqual(rings(), settled, 'a settled breath stops repainting')
  assert.equal(b.frames.size, 0, 'a finished breath lets RAF sleep')
  engine.setSelection({ semanticIds: [1] }); b.advance(16)
  assert.equal(b.frames.size, 0, 'repeating the same hits does not restart the breath')
  engine.dispose(); stillEngine.dispose()
})

test('only the focused galaxy publishes a single-star anchor; a satellite stays whole-galaxy', () => {
  const b = fakeBrowser(), hovered = [], anchors = [], groups2 = []
  const engine = createGraphCanvas(b.canvas, {
    palette, onHover: id => hovered.push(id), onHoverAnchor: a => anchors.push(a), onFocusGroup: id => groups2.push(id),
  })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const [x, y] = hubPoint(b)
  b.emit('pointermove', x, y); b.settle()
  assert.equal(hovered.at(-1), 1, 'the focused hub still hovers')
  assert.deepEqual(anchors.at(-1) && { id: anchors.at(-1).id }, { id: 1 }, 'and it publishes its preview anchor')
  // Sweep everything on screen that is not the focus hub: satellite clouds and their
  // dots may highlight, but none of them may become a single-star preview.
  anchors.length = 0
  for (let gx = 0; gx <= b.rect.width; gx += 23) {
    for (let gy = 0; gy <= b.rect.height; gy += 23) {
      if (Math.hypot(gx - x, gy - y) < 30) continue
      b.emit('pointermove', gx, gy)
    }
  }
  b.settle()
  const focusIds = new Set(groups.find(g => g.id === 'A').ids)
  assert.ok(anchors.every(a => a === null || focusIds.has(a.id)), `satellite hits never publish an anchor, got ${JSON.stringify(anchors.filter(Boolean))}`)
  const dot = (isFocus) => ({ points: { scan: (x0, y0, x1, y1, visit) => visit({ x: 0, y: 0, r: 3, id: 4, isFocus }) } })
  assert.equal(pickStar(dot(false), 0, 0, { focusOnly: true }), null, 'focus-only picking rejects a satellite dot')
  assert.equal(pickStar(dot(true), 0, 0, { focusOnly: true }), 4, 'and still resolves a focus dot')
  engine.dispose()
})

test('a satellite dot is a galaxy gesture: clicking it flies there instead of picking it', () => {
  const b = fakeBrowser(), selected = [], focused = []
  const engine = createGraphCanvas(b.canvas, {
    palette, onSelect: (ids, id, mode) => selected.push({ ids, id, mode }), onFocusGroup: id => focused.push(id),
  })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  // Highlighting is the only thing that paints a satellite star at the overview
  // scale, so this is also the only state in which it is hittable at all.
  engine.setSelection({ ids: [4], primaryId: 4 }); b.settle()
  const dots = lastPaint(b).filter(([op, , , r, , , fill]) =>
    op === 'arc' && fill === palette.core && r < 3.4)
  assert.ok(dots.length >= 1, 'the highlighted satellite stars are painted at the overview scale')
  const [, x, y] = dots[0]
  b.emit('pointerdown', x, y)
  b.emit('pointerup', x, y)
  b.settle()
  assert.deepEqual(selected, [], 'a satellite click never emits a single-star selection')
  assert.deepEqual(focused, ['B'], 'it flies to the satellite galaxy instead')
  engine.dispose()
})

test('paper dial digits and inner ring are legible: the ink is not faded twice', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette: paperPalette })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const marks = lastPaint(b).filter(([op, text]) => op === 'fillText' && /^\d{2,3}$/.test(String(text)))
  assert.equal(marks.length, 4, 'the four cardinal digits are painted')
  for (const [, text, x, y, fill, alpha] of marks) {
    assert.ok(alpha > .85, `cardinal ${text} keeps the dial ink, got ${alpha}`)
    assert.notEqual(fill, '#18181b', 'and never falls back to the forbidden ink black')
  }
  assert.ok(!lastPaint(b).some(([op, , , , , , fill]) => op === 'arc' && fill === '#18181b'))
  engine.dispose()
})

test('a crowded spiral really reaches outward, and one extent owns every ring', () => {
  const galaxy = n => {
    const members = Array.from({ length: n }, (_, i) => event(i + 1))
    return buildLayout({
      events: members, edges: [{ src: 1, dst: 2, rel: '细化', kind: 'rel', key: 'r|1|2|细化' }],
      groups: [{ id: 'A', label: 'Alpha', ids: members.map(e => e.id) }], focusGroupId: 'A',
    })
  }
  const reach = n => {
    const group = galaxy(n).byGroup.get('A')
    let far = 0
    for (const star of group.stars) far = Math.max(far, Math.hypot(star.baseX, star.baseY))
    return { group, far }
  }
  const roomy = reach(40), dense = reach(800)
  // The spread must move real coordinates, not just a number on the layout.
  assert.ok(dense.far > dense.group.radius * 1.3, `crowding pushes actual stars beyond 1.3 nominal radii, got ${(dense.far / dense.group.radius).toFixed(3)}`)
  assert.ok(dense.far <= dense.group.extent + 1e-6, 'every drawn star stays inside the measured extent')
  assert.ok(roomy.far <= roomy.group.extent + 1e-6)
  assert.ok(dense.group.extent > dense.group.radius, 'the extent grows with the spread, so rings and clouds follow')
  // The focus title must hang off the *measured* extent, not the nominal radius,
  // or a crowded galaxy paints its own name on top of its outer stars.
  const title = n => {
    const ctx = fakeContext()
    const layout = galaxy(n)
    drawGraph(ctx, layout, { width: 1200, height: 800, palette, camera: { x: 0, y: 0, zoom: 1 }, focusGroupId: 'A' })
    const group = layout.byGroup.get('A')
    const mark = ctx.calls.find(([op, text]) => op === 'fillText' && text === group.label)
    assert.ok(mark, `the focus title is painted for ${n} nodes`)
    return { group, y: mark[3] }
  }
  const roomyTitle = title(40), denseTitle = title(800)
  const center = 400
  assert.ok(Math.abs(roomyTitle.y - (center - (roomyTitle.group.extent || roomyTitle.group.radius) - 30)) < .5,
    `a sparse title sits one extent above the center, got ${roomyTitle.y}`)
  assert.ok(Math.abs(denseTitle.y - (center - denseTitle.group.extent - 30)) < .5,
    `a crowded title follows the extent, got ${denseTitle.y}`)
  assert.ok(denseTitle.y < center - denseTitle.group.radius - 30 - 40,
    'a crowded title clears the nominal radius by more than a label height')
  // The satellite title hangs below the drawn cloud instead of inside the star field.
  const members = Array.from({ length: 800 }, (_, i) => event(i + 1))
  const frame = drawGraph(fakeContext(), buildLayout({
    events: [...members, event(900)], edges: [], pairs: [],
    groups: [{ id: 'A', label: 'Alpha', ids: [900] }, { id: 'B', label: 'Beta', ids: members.map(e => e.id) }],
    focusGroupId: 'A', positions: [encodePosition(900, 0, 0)],
  }), { width: 1600, height: 1100, palette, camera: { x: 0, y: 0, zoom: .3 }, focusGroupId: 'A' })
  const cloud = [...frame.outerGroups.values()].find(outer => outer.group.id === 'B')
  assert.ok(cloud, 'the crowded satellite cloud is drawn at all')
  assert.ok(cloud.yLabel >= cloud.y + cloud.r, 'the cloud label clears the cloud radius')
})

test('a same-galaxy search hit is framed inside the HUD safe band, not under the command bar', () => {
  const pinned = { events: [event(1), event(2)], groups: [{ id: 'A', label: 'Alpha', ids: [1, 2] }],
    edges: [edge(1, 2)], pairs: [], focusGroupId: 'A',
    positions: [encodePosition(1, 0, 0), encodePosition(2, 60, 0)] }
  const spot = (commandBottom) => {
    const b = fakeBrowser()
    const hud = commandBottom == null ? {} : { command: { getBoundingClientRect: () => ({ bottom: commandBottom + b.rect.top }) } }
    const engine = createGraphCanvas(b.canvas, { palette, animateEntrance: false, hud })
    engine.setScene(pinned); b.settle()
    engine.setSelection({ semanticIds: [1] }); engine.focusIds([1]); b.settle()
    const hit = lastPaint(b).find(([op, , , r, , , fill]) => op === 'arc' && r > 6.25 && fill === palette.core)
    engine.dispose()
    return hit && { x: hit[1], y: hit[2] }
  }
  const loose = spot(null), tight = spot(340)
  assert.ok(loose && tight)
  assert.ok(Math.abs(loose.y - 300) < 1, `an unobstructed search still centers, got ${loose.y}`)
  // With a 340px command bar the safe top edge is 344 and the safe bottom is 508.
  assert.ok(tight.y >= 344 - 1 && tight.y <= 508 + 1, `the hit moves into the safe band, got ${tight.y}`)
})

test('hover smoothly grows and recovers, then lets animation frames sleep', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  engine.setScene({ ...scene, positions: [encodePosition(1, 0, 0)] }); b.settle()
  const coreRadius = () => lastPaint(b).find(([op, , , r, , , fill]) => op === 'arc' && r >= 6.25 && r <= 7.01 && fill === palette.core)[3]
  const [x, y] = hubPoint(b), original = coreRadius()
  b.emit('pointermove', x, y)
  b.advance(30); const first = coreRadius()
  b.advance(60); const second = coreRadius()
  b.settle(); const full = coreRadius()
  assert.ok(original < first && first < second && second < full, `${original}, ${first}, ${second}, ${full}`)
  b.emit('pointerleave'); b.advance(30); const departing = coreRadius()
  assert.ok(departing < full && departing > original, `${full}, ${departing}, ${original}`)
  b.settle(); assert.equal(coreRadius(), original)
  assert.equal(b.frames.size, 0)
  engine.dispose()
})

test('idle cursor is default, drag is grabbing, hover radial falloff keeps distant stars colored above floor, and magnetic reticle settles', () => {
  const b = fakeBrowser(), engine = createGraphCanvas(b.canvas, { palette })
  const testEvents = [...events, event(8)]
  const testGroups = [{ id: 'A', label: 'Alpha', ids: [6, 3, 1, 2, 8] }, ...groups.slice(1)]
  const positions = [encodePosition(1, 0, 0), encodePosition(2, 160, 0), encodePosition(8, -220, -140)]
  engine.setScene({ ...scene, events: testEvents, groups: testGroups, positions }); b.settle()
  const [hx, hy] = hubPoint(b)
  const stars = () => lastPaint(b).filter(([op, , , r, , , fill]) => op === 'arc' && r >= 1.8 && r <= 7.5 && fill === palette.core)

  // Idle hover over empty space keeps default cursor.
  b.emit('pointermove', 30, 30)
  b.settle()
  assert.equal(b.canvas.style.cursor, 'default', 'empty space uses default cursor')

  // Idle hover near hub 1 locks via magnetic radius and shows a reticle + radial falloff.
  b.emit('pointermove', hx + 10, hy + 4)
  b.settle()
  assert.equal(b.canvas.style.cursor, 'pointer', 'nearby hover outside 7px exact radius still snaps and shows pointer')
  const reticleStrokes = lastPaint(b).filter(([op, style, width, alpha]) => op === 'stroke' && width === 1.25 && style !== palette.core && alpha > .2)
  assert.ok(reticleStrokes.length >= 1, 'crosshair reticle strokes around the locked star')
  const reticleIdx = lastPaint(b).findLastIndex(([op, , width]) => op === 'stroke' && width === 1.25)
  const reticleLines = lastPaint(b).slice(Math.max(0, reticleIdx - 8), reticleIdx).filter(([op]) => op === 'lineTo')
  assert.equal(reticleLines.length, 4, 'crosshair reticle draws 4 crisp short lines')
  const painted = stars()
  const near = painted.find(([, x, y]) => Math.hypot(x - hx, y - hy) < 25)
  const far = painted.find(([, x]) => x < hx - 100)
  assert.ok(near && far, 'both near and far stars painted')
  // Star arc tuples: [op, x, y, r, startAngle, endAngle, fillStyle, strokeStyle, lineWidth, globalAlpha]
  assert.ok(near[9] > far[9], `near star alpha ${near[9]} must exceed far star alpha ${far[9]}`)
  assert.ok(far[9] >= .35, `far star stays above harsh cliff, got ${far[9]}`)
  const mutedStarStroke = lastPaint(b).some(([op, , , , , , , style]) => op === 'arc' && style === palette.mute)
  assert.equal(mutedStarStroke, false, 'hover spotlight no longer washes non-searched stars to muted gray')

  // Pointer leaves canvas: returns to default cursor, reticle fades, and RAF sleeps.
  b.emit('pointerleave')
  b.settle()
  assert.equal(b.canvas.style.cursor, 'default')
  assert.equal(b.frames.size, 0)
  const afterLeaveReticle = lastPaint(b).filter(([op, , width]) => op === 'stroke' && width === 1.25)
  assert.equal(afterLeaveReticle.length, 0, 'reticle disappears after pointerleave settles')

  // Active drag switches cursor to grabbing.
  b.emit('pointerdown', 80, 90, { button: 1 })
  b.emit('pointermove', 110, 120, { button: 1 })
  assert.equal(b.canvas.style.cursor, 'grabbing')
  b.emit('pointerup', 110, 120, { button: 1 })
  b.settle()
  engine.dispose()
})

test('focusIds called before canvas has non-zero size queues and frames on first resize', () => {
  const b = fakeBrowser()
  b.rect.width = 0; b.rect.height = 0
  const engine = createGraphCanvas(b.canvas, { palette, animateEntrance: false })
  engine.setScene(scene)
  engine.focusIds([1])
  b.rect.width = 1000; b.rect.height = 600
  b.resize()
  b.settle()
  const [x, y] = hubPoint(b)
  assert.ok(Math.abs(x - 500) < 1.5 && Math.abs(y - 300) < 1.5, `queued focusIds should center star #1, got (${x}, ${y})`)
  engine.dispose()
  assert.equal(b.frames.size, 0)
})
