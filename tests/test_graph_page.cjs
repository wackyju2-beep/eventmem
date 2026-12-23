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
