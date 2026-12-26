'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createGraphPage, fitMenu, placePreview } = require('../shared/graph/page.js')
const { INSPECTOR_CSS } = require('../shared/graph/inspector.js')
const { dayKey } = require('../shared/graph/model.js')

// Exercise the shared page's hooks/intents without mounting a host or a real
// canvas. The graph stage remains mounted across transitions.
function renderGraph(initial) {
  const hooks = []
  let index, dirty, effects, layouts, props = initial, tree
  const slot = (create) => hooks[index] ?? (hooks[index] = create())
  const memo = (create, deps) => {
    const i = index++, old = hooks[i]
    if (old && deps.length === old.deps.length && deps.every((dep, j) => Object.is(dep, old.deps[j]))) return old.value
    const value = create()
    hooks[i] = { deps, value }
    return value
  }
  const effect = (queue, run, deps) => {
    const effectSlot = slot(() => ({})); index++
    if (deps && effectSlot.deps && deps.every((dep, i) => Object.is(dep, effectSlot.deps[i]))) return
    queue.push(() => { effectSlot.cleanup?.(); effectSlot.deps = deps; effectSlot.cleanup = run() })
  }
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    Fragment: Symbol('Fragment'), useMemo: memo, useCallback: (fn, deps) => memo(() => fn, deps),
    useEffect: (fn, deps) => effect(effects, fn, deps), useLayoutEffect: (fn, deps) => effect(layouts, fn, deps),
    useRef(value) { const ref = slot(() => ({ current: value })); index++; return ref },
    useState(initialValue) {
      const state = slot(() => ({ value: typeof initialValue === 'function' ? initialValue() : initialValue })); index++
      return [state.value, (update) => {
        const next = typeof update === 'function' ? update(state.value) : update
        dirty ||= !Object.is(next, state.value)
        state.value = next
      }]
    },
  }
  const Graph = createGraphPage(React)
  const render = (next = {}) => {
    props = { ...props, ...next }
    for (let i = 0; i < 12; i++) {
      index = 0; layouts = []; effects = []; dirty = false
      tree = Graph(props)
      for (const run of [...layouts, ...effects]) run()
      if (!dirty) return tree
    }
    throw new Error('GraphPage did not settle')
  }
  render()
  return render
}

function find(node, match) {
  if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean)
  if (!node?.props) return undefined
  return match(node) ? node : find(node.children, match)
}
const byClass = (tree, name) => find(tree, (node) => node.props.className?.split(' ').includes(name))
const byLabel = (tree, label) => find(tree, (node) => node.props['aria-label'] === label)
const entry = (tree) => find(tree, (node) => node.type.name === 'Entrance')
const stats = (tree) => byClass(tree, 'em-atlas-stats').children[0]
const setCard = (tree, dimension) => entry(tree).props.setDimension(dimension)
const tick = () => new Promise((resolve) => setImmediate(resolve))
const older = Date.UTC(2026, 1, 11, 12) / 1000, newer = older + 86400
const data = {
  events: [
    { id: 1, kind: '尝试', ts: older, project: 'Orchard', session: 's1' },
    { id: 2, kind: '决定', ts: newer, project: 'Harbor', session: 's2' },
    { id: 3, kind: '结果', ts: older, project: 'Harbor', session: 's2' },
  ],
  projects: [{ id: 1, name: 'Orchard' }, { id: 2, name: 'Harbor' }, { id: 3, name: 'Empty project' }],
}

test('project intent waits for graph data, resolves by ID, and is not replayed after reload', async () => {
  let complete, reads = 0
  const api = { read: () => { ++reads; return new Promise((resolve) => { complete = resolve }) } }
  const intent = { seq: 1, project: { id: '3', name: 'Old name' } }
  const render = renderGraph({ api, intent })
  let tree = render()
  assert.equal(tree.props['data-view'], 'entry')
  assert.equal(entry(tree).props.ready, false)
  const entranceType = entry(tree).type
  await tick(); complete(data); await tick()
  tree = render()
  assert.equal(tree.props['data-view'], 'chart')
  assert.equal(entry(tree).props.dimension, 'project')
  assert.equal(entry(tree).props.active, false)
  assert.equal(entry(tree).type, entranceType, 'entry remains mounted at the same position while the chart is present')
  assert.match(byClass(tree, 'em-atlas-breadcrumb').props.label, /Empty project/)
  assert.match(byClass(tree, 'em-atlas-empty').children[0], /没有/)
  assert.equal(stats(tree), '0 原子 · 0 边')

  let endFade, inert
  const fade = new Promise((resolve) => { endFade = resolve })
  byClass(tree, 'em-atlas-stage').props.ref({ getAnimations: () => [{ finished: fade }], toggleAttribute: (_, next) => { inert = next } })
  assert.equal(inert, false)
  byLabel(tree, '返回入口').props.onClick()
  tree = render()
  assert.equal(tree.props['data-view'], 'entry')
  assert.equal(byClass(tree, 'em-atlas-stage').props['aria-hidden'], true)
  assert.equal(entry(tree).props.active, true)
  assert.ok(find(tree, (node) => node.type === 'canvas'), 'canvas is retained during the simultaneous fade')
  endFade(); await tick()
  tree = render()
  assert.ok(find(tree, (node) => node.type === 'canvas'), 'canvas stays mounted after exit')

  byLabel(tree, '刷新数据').props.onClick()
  await tick(); complete({ ...data }); await tick()
  tree = render({ intent: { ...intent } })
  assert.equal(reads, 2)
  assert.equal(tree.props['data-view'], 'entry', 'refresh and identical intent sequence do not reopen a galaxy')
})

test('kind intent activates exactly its filter and enters a matching galaxy, even from another chart', async () => {
  const render = renderGraph({ api: { read: async () => data } })
  await tick()
  let tree = render({ intent: { seq: 2, kind: '尝试' } })
  assert.equal(tree.props['data-view'], 'chart')
  assert.match(byClass(tree, 'em-atlas-breadcrumb').props.label, new RegExp(dayKey(older)))
  assert.equal(stats(tree), '1 原子 · 0 边')
  const activeKinds = byClass(tree, 'em-atlas-kinds').children[0].filter((button) => button.props['aria-pressed']).map((button) => button.props.key)
  assert.deepEqual(activeKinds, ['尝试'])

  tree = render({ intent: { seq: 3, project: { id: 2, name: 'Harbor' } } })
  assert.match(byClass(tree, 'em-atlas-breadcrumb').props.label, /Harbor/)
  assert.equal(stats(tree), '2 原子 · 0 边', 'the previous kind does not hide every atom in the requested project')

  tree = render({ intent: { seq: 4, kind: '结果' } })
  assert.match(byClass(tree, 'em-atlas-breadcrumb').props.label, /Harbor/)
  assert.equal(stats(tree), '1 原子 · 0 边')
  tree = render({ intent: { seq: 5, kind: '教训' } })
  assert.equal(tree.props['data-view'], 'chart')
  assert.equal(stats(tree), '0 原子 · 0 边')
  assert.ok(byClass(tree, 'em-atlas-empty'))
})

test('both cards stay in the entry tree with a shared viewport-sized stack', async () => {
  const render = renderGraph({ api: { read: async () => data } })
  await tick()
  let tree = render()
  setCard(tree, 'project')
  tree = render()
  const cards = () => byClass(entry(tree).type(entry(tree).props), 'em-atlas-stack').children
  assert.deepEqual(cards().map(({ props }) => [props.key, props['data-active']]), [['date', false], ['project', true]])
  const entryTree = entry(tree).type(entry(tree).props)
  assert.equal(find(entryTree, (node) => node.props?.className === 'em-atlas-title'), undefined, 'the card tab is the only title')
  assert.ok(find(entryTree, (node) => node.props?.className === 'em-atlas-tab' && node.children?.[0]?.children?.includes('按日期探索')), 'the tab carries the date heading')
  entry(tree).props.enter('project', 'Orchard')
  tree = render()
  assert.equal(entry(tree).props.active, false)
  assert.deepEqual(cards().map(({ props }) => [props.key, props['data-active']]), [['date', false], ['project', true]])
})

test('drawer-safe preview prefers left and clamps even an out-of-bounds anchor', () => {
  const left = placePreview(500, 100, 700, 500, 200, 100, true)
  assert.equal(left.left, 284)
  const outside = placePreview(1000, 100, 360, 500, 200, 100, true)
  assert.equal(outside.left, 150)
  assert.ok(outside.left + 200 <= 360 - 10)
})

test('a drawer menu opens toward the free side and never past the body', () => {
  // Tall batch drawer: plenty of room below the fields.
  assert.deepEqual(fitMenu({ top: 100, bottom: 134 }, { top: 51, bottom: 480 }), { side: 'down', maxHeight: 320 })
  // Fields near the bottom of a scrolled inspector: open upward instead.
  assert.deepEqual(fitMenu({ top: 420, bottom: 454 }, { top: 51, bottom: 480 }), { side: 'up', maxHeight: 320 })
  // A short panel caps the menu so it stays inside the scrollable body.
  assert.deepEqual(fitMenu({ top: 125, bottom: 159 }, { top: 83, bottom: 228 }), { side: 'down', maxHeight: 61 })
  // Degenerate panels clamp to the real room, never to a negative height.
  assert.deepEqual(fitMenu({ top: 20, bottom: 54 }, { top: 0, bottom: 60 }), { side: 'up', maxHeight: 12 })
  // The body must keep scrolling, and the drawer only grows while a menu is open.
  assert.doesNotMatch(INSPECTOR_CSS, /\.em-ins-body:has\(\.em-atlas-menu\)/)
  assert.match(INSPECTOR_CSS, /\.em-ins-body\{flex:1 1 auto;[^}]*overflow:auto/)
  assert.match(INSPECTOR_CSS, /\.em-ins-drawer:has\(\.em-atlas-menu\)\{min-block-size:min\(100%,480px\)\}/)
})

test('create starts with project context and refreshes the focused galaxy', async () => {
  let current = data
  const render = renderGraph({ api: { read: async () => current } })
  await tick()
  let tree = render({ intent: { seq: 1, project: { id: 2, name: 'Harbor' } } })
  byClass(tree, 'em-atlas-create').props.onClick()
  tree = render()
  const inspector = byClass(tree, 'em-atlas-inspector').children[0]
  assert.equal(inspector.props.selection.type, 'create')
  assert.equal(inspector.props.selection.project, 'Harbor')
  current = { ...data, events: [...data.events, { id: 4, kind: '决定', ts: newer, project: 'Harbor', text: 'new' }] }
  await inspector.props.onCreated(4, { kind: '决定', project: 'Harbor', date: dayKey(newer) })
  tree = render()
  assert.equal(stats(tree), '3 原子 · 0 边')
  assert.equal(byClass(tree, 'em-atlas-inspector').props['data-open'], false, 'the creation card begins its exit without opening an atom editor')
})

test('preview docks right, morphs on select, and side-by-side compare swaps and pins until hover or close', async () => {
  const harbor3 = {
    ...data,
    events: [...data.events, { id: 4, kind: '变更', ts: newer + 86400, project: 'Harbor', session: 's2', text: 'Fourth atom in Harbor' }],
  }
  const frames = new Map(), listeners = new Map(), winListeners = new Map()
  let clock = 0, seq = 0
  const rect = { width: 1000, height: 600, left: 0, top: 0, right: 1000, bottom: 600 }
  const ctxCalls = []
  const log = name => (...args) => ctxCalls.push([name, ...args])
  const ctx = { calls: ctxCalls, measureText: t => ({ width: String(t).length * 7 }) }
  for (const m of ['save', 'restore', 'setTransform', 'clearRect', 'fillRect', 'strokeRect', 'beginPath', 'rect', 'clip', 'moveTo', 'lineTo', 'arc', 'ellipse', 'setLineDash', 'stroke', 'fill', 'bezierCurveTo']) ctx[m] = log(m)
  ctx.fillText = (...args) => log('fillText')(...args, ctx.fillStyle, ctx.globalAlpha)
  ctx.arc = (...args) => log('arc')(...args, ctx.fillStyle, ctx.strokeStyle, ctx.lineWidth, ctx.globalAlpha)
  ctx.stroke = () => log('stroke')(ctx.strokeStyle, ctx.lineWidth, ctx.globalAlpha)
  ctx.createRadialGradient = () => ({ addColorStop() {} })
  const fakeView = {
    devicePixelRatio: 1, performance: { now: () => clock },
    requestAnimationFrame(fn) { frames.set(++seq, fn); return seq },
    cancelAnimationFrame(id) { frames.delete(id) },
    ResizeObserver: class { observe() {} disconnect() {} },
    addEventListener: (n, fn) => winListeners.set(n, fn), removeEventListener: n => winListeners.delete(n),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => '', backgroundColor: '' }),
  }
  const fakeDoc = {
    defaultView: fakeView,
    documentElement: { getAttribute: () => null, setAttribute() {}, classList: { contains: () => false } },
    body: { getAttribute: () => null, hasAttribute: () => false, classList: { contains: () => false } },
  }
  const fakeRoot = {
    ownerDocument: fakeDoc, parentElement: null, getRootNode: () => null,
    getAttribute: () => null, setAttribute() {}, removeAttribute() {},
    classList: { contains: () => false }, querySelector: () => null,
  }
  const addListener = (map) => (n, fn, capture) => {
    const key = capture ? `${n}:capture` : n
    map.set(key, fn)
  }
  const removeListener = (map) => (n, fn, capture) => {
    const key = capture ? `${n}:capture` : n
    if (map.get(key) === fn) map.delete(key)
  }
  const fakeCanvas = {
    width: 1000, height: 600, style: {}, ownerDocument: fakeDoc,
    getBoundingClientRect: () => rect, getContext: () => ctx,
    addEventListener: addListener(listeners), removeEventListener: removeListener(listeners),
    setPointerCapture() {}, hasPointerCapture: () => false, releasePointerCapture() {}, focus() {},
  }
  const emit = (name, x, y, other = {}) => {
    const ev = { clientX: x, clientY: y, pointerId: 1, button: 0, preventDefault() {}, ...other }
    listeners.get(`${name}:capture`)?.(ev)
    listeners.get(name)?.(ev)
    winListeners.get(name)?.(ev)
  }
  const settle = () => {
    for (let i = 0; frames.size && i < 8; i++) {
      clock += 160
      const pending = [...frames.values()]; frames.clear()
      for (const fn of pending) fn(clock)
    }
  }
  const lastArcPoints = () => {
    const start = ctxCalls.findLastIndex(([op]) => op === 'setTransform')
    const slice = start >= 0 ? ctxCalls.slice(start) : ctxCalls
    const seen = []
    for (const [op, x, y, r, a0, a1] of slice) {
      if (op !== 'arc' || r < 3 || r > 8 || Math.abs((a1 - a0) - Math.PI * 2) > .05) continue
      if (!seen.some(p => Math.hypot(p.x - x, p.y - y) < 5)) seen.push({ x, y })
    }
    return seen
  }

  // Custom React runner so rootRef and canvasRef are populated before mount effects run.
  const hooks = []
  let index, dirty, effects, layouts, props = { api: { read: async () => harbor3 } }, tree, seeded = false
  const slot = create => hooks[index] ?? (hooks[index] = create())
  const memo = (create, deps) => {
    const i = index++, old = hooks[i]
    if (old && deps.length === old.deps.length && deps.every((d, j) => Object.is(d, old.deps[j]))) return old.value
    const value = create(); hooks[i] = { deps, value }; return value
  }
  const effect = (queue, run, deps) => {
    const s = slot(() => ({})); index++
    if (deps && s.deps && deps.every((d, i) => Object.is(d, s.deps[i]))) return
    queue.push(() => { s.cleanup?.(); s.deps = deps; s.cleanup = run() })
  }
  const ReactMock = {
    createElement: (type, p, ...children) => ({ type, props: p || {}, children }),
    Fragment: Symbol('Fragment'), useMemo: memo, useCallback: (fn, deps) => memo(() => fn, deps),
    useEffect: (fn, deps) => effect(effects, fn, deps), useLayoutEffect: (fn, deps) => effect(layouts, fn, deps),
    useRef(value) { const ref = slot(() => ({ current: value })); index++; return ref },
    useState(init) {
      const s = slot(() => ({ value: typeof init === 'function' ? init() : init })); index++
      return [s.value, update => { const next = typeof update === 'function' ? update(s.value) : update; dirty ||= !Object.is(next, s.value); s.value = next }]
    },
  }
  const Graph = createGraphPage(ReactMock)
  const render = (next = {}) => {
    props = { ...props, ...next }
    for (let i = 0; i < 12; i++) {
      index = 0; layouts = []; effects = []; dirty = false
      tree = Graph(props)
      if (!seeded) {
        seeded = true
        tree.props.ref.current = fakeRoot
        const canvasNode = find(tree, n => n.type === 'canvas')
        if (canvasNode?.props?.ref) canvasNode.props.ref.current = fakeCanvas
      }
      for (const run of [...layouts, ...effects]) run()
      if (!dirty) return tree
    }
    throw new Error('GraphPage did not settle')
  }
  const waitReady = async (t = render()) => {
    t = render()
    await tick(); t = render()
    return t
  }

  // 1. Clicking + 新建 from entry view must still mount the create inspector panel.
  let t = render()
  byClass(t, 'em-atlas-create').props.onClick()
  t = render()
  const createInspector = byClass(t, 'em-atlas-inspector')
  assert.ok(createInspector, 'create inspector renders on entry view')
  assert.equal(createInspector.children[0].props.selection.type, 'create')
  // Cancel/close create before entering chart.
  createInspector.children[0].props.onClose()
  t = render()
  assert.equal(byClass(t, 'em-atlas-inspector').props['data-open'], false)
  await new Promise(r => setTimeout(r, 220))
  t = render()
  assert.equal(byClass(t, 'em-atlas-inspector'), undefined)

  // 2. Enter Harbor galaxy (3 atoms: 2, 3, 4) and discover star coordinates from painted cores.
  t = render({ intent: { seq: 1, project: { id: 2, name: 'Harbor' } } })
  await tick(); t = render()
  settle()
  const starPts = lastArcPoints()
  assert.equal(starPts.length, 3, `expected 3 painted focus stars, got ${starPts.length}`)

  const previewNode = cur => find(cur, n => n.type?.name === 'StarPreview')
  const previewInfo = cur => {
    const node = previewNode(cur)
    if (!node) return null
    if (node.props.previewRef && !node.props.previewRef.current) {
      node.props.previewRef.current = { offsetHeight: 120 }
    }
    return node.props.atom?.id ?? null
  }
  const idAt = pt => {
    emit('pointermove', pt.x, pt.y); settle()
    t = render()
    return previewInfo(t)
  }
  const seedPreview = cur => {
    const node = previewNode(cur)
    if (node?.props?.previewRef && !node.props.previewRef.current) node.props.previewRef.current = { offsetHeight: 120 }
  }
  seedPreview(t)
  const byId = new Map()
  for (const pt of starPts) {
    const id = idAt(pt)
    if (id) byId.set(id, pt)
  }
  assert.equal(byId.size, 3, `all 3 Harbor atoms should be hover-discoverable, got [${[...byId.keys()]}]`)

  // Hover atom 2 -> right-docked preview shows #2, no inspector.
  const p2 = byId.get(2)
  emit('pointermove', p2.x, p2.y); settle()
  t = render()
  assert.equal(previewInfo(t), 2)
  assert.equal(byClass(t, 'em-atlas-inspector'), undefined, 'no inspector before click')

  // Pointerdown alone must NOT clear the preview (prevents flicker/jump before pointerup).
  emit('pointerdown', p2.x, p2.y); settle()
  t = render()
  assert.equal(previewInfo(t), 2, 'preview remains steady across pointerdown')

  // Release on atom 2 -> preview disappears, inspector opens with morph expand.
  emit('pointerup', p2.x, p2.y); settle()
  t = render()
  assert.equal(previewInfo(t), null, 'preview hides while inspector is open')
  const inspector2 = byClass(t, 'em-atlas-inspector')
  assert.ok(inspector2)
  assert.equal(inspector2.children[0].props.selection.id, 2)
  assert.equal(inspector2.props['data-enter'], 'morph', 'clicking preview enters via morph')
  assert.equal(inspector2.props['data-morph'], 'expand', 'clicking preview expands from measured height')

  // Hover atom 3 while #2 is open -> NO preview, left compare panel shows #3.
  const p3 = byId.get(3)
  emit('pointermove', p3.x, p3.y); settle()
  t = render()
  assert.equal(previewNode(t), undefined, 'no standalone preview while inspector is open')
  const compare3 = byClass(t, 'em-atlas-compare')
  assert.ok(compare3, 'hovering another star opens left compare panel')
  assert.equal(compare3.children[0].props.selection.id, 3)
  assert.equal(compare3.props['data-open'], true)
  assert.equal(byClass(t, 'em-atlas-inspector').children[0].props.selection.id, 2, 'primary stays #2')

  // Click atom 3 -> swap: primary becomes #3, left compare becomes pinned #2.
  emit('pointerdown', p3.x, p3.y); emit('pointerup', p3.x, p3.y); settle()
  t = render()
  assert.equal(byClass(t, 'em-atlas-inspector').children[0].props.selection.id, 3, 'primary swaps to clicked #3')
  assert.equal(byClass(t, 'em-atlas-compare').children[0].props.selection.id, 2, 'compare becomes old primary #2')
  assert.equal(byClass(t, 'em-atlas-inspector').props['data-morph'], undefined, 'swap clears morph state')

  // Move pointer away to empty space -> pinned swapped compare #2 STAYS open.
  emit('pointermove', 40, 40); settle()
  t = render()
  assert.equal(byClass(t, 'em-atlas-compare').children[0].props.selection.id, 2)
  assert.equal(byClass(t, 'em-atlas-compare').props['data-open'], true, 'swapped left panel stays pinned after hover leaves')

  // Hover a third star #4 -> compare switches to #4; move away without clicking -> compare closes.
  const p4 = byId.get(4)
  emit('pointermove', p4.x, p4.y); settle()
  t = render()
  assert.equal(byClass(t, 'em-atlas-compare').children[0].props.selection.id, 4)
  emit('pointermove', 40, 40); settle()
  t = render()
  assert.equal(byClass(t, 'em-atlas-compare').props['data-open'], false, 'hovering a third star clears pinned swap so it closes on leave')

  // Close primary inspector -> clears selection and compare cleanly.
  byClass(t, 'em-atlas-inspector').children[0].props.onClose()
  t = render()
  assert.equal(byClass(t, 'em-atlas-inspector').props['data-open'], false)
  assert.equal(byClass(t, 'em-atlas-compare').props['data-open'], false)
  await new Promise(r => setTimeout(r, 220))
  t = render()
  assert.equal(byClass(t, 'em-atlas-compare'), undefined)

  byId.clear()
  emit('pointerleave')
  settle()
})
