'use strict'

// The former 3D expansion is gone. Keep its data-safety and complete-inspection contracts.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { buildLayout } = require('../shared/graph/canvas')
const { indexGraph } = require('../shared/graph/model')
const { createInspector } = require('../shared/graph/inspector')

// Real inspector components, synchronously expanded by a minimal React test renderer.
const React = {
  Fragment: 'fragment', useEffect() {}, useMemo: fn => fn(), useRef: value => ({ current: value }), useState: value => [value, () => {}],
  createElement(type, props, ...children) {
    const next = { ...props, children: children.length === 1 ? children[0] : children }
    return typeof type === 'function' ? type(next) : { type, props: next }
  },
}
function find(node, predicate, out = []) {
  if (Array.isArray(node)) { for (const child of node) find(child, predicate, out); return out }
  if (!node || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  find(node.props?.children, predicate, out)
  return out
}
const byClass = (node, name) => find(node, x => String(x.props?.className || '').split(/\s+/).includes(name))
const text = node => Array.isArray(node) ? node.map(text).join('') : node && typeof node === 'object' ? text(node.props?.children) : String(node ?? '')

test('dense focus retains every true relation and exposes, but never traverses, rejected pairs', () => {
  const events = Array.from({ length: 44 }, (_, i) => ({ id: i + 1, ts: i + 1, kind: '决定', text: `node ${i + 1}` }))
  const edges = Array.from({ length: 40 }, (_, i) => ({ src: 1, dst: i + 2, rel: '细化' }))
  edges.push({ src: 42, dst: 43, rel: '因为' }, { src: 2, dst: 44, rel: '因为' })
  const pairs = [{ src: 1, dst: 42 }]
  const graph = indexGraph({ events, edges, pairs })
  const groups = [{ id: 'A', label: 'Alpha', ids: events.map(e => e.id) }]
  const layout = buildLayout({ events, groups, edges: graph.layoutEdges, pairs: graph.edges.filter(e => e.kind === 'none') })
  const noPair = buildLayout({ events, groups, edges: graph.layoutEdges, pairs: [] })
  const geometry = value => [...value.byId.values()].map(s => [s.id, s.x, s.y, s.degree])
  assert.deepEqual(geometry(layout), geometry(noPair), 'gray pairs must not pull the constellation')
  assert.equal(layout.adjacency.get(1).length, 40, 'all direct true relations remain in the canvas model')
  assert.equal(layout.pairAdjacency.get(1).length, 1, 'the gray pair remains separately inspectable')

  const selected = []
  const Inspector = createInspector(React, () => null)
  const root = Inspector({ selection: { type: 'atom', id: 1 }, graph, api: {}, onSelectAtom() {}, onSelectEdge: key => selected.push(key) })
  assert.equal(byClass(root, 'em-ins-link').length, 41, 'the inspector lists all direct relations beyond the old visual cap')
  const secondary = byClass(root, 'em-ins-secondary')[0]
  assert.match(text(secondary), /灰边\s*1/)
  byClass(secondary, 'em-ins-path-rel')[0].props.onClick()
  assert.deepEqual(selected, ['p|1|42'], 'the gray record opens for inspection')
  const paths = byClass(root, 'em-ins-path')
  assert.equal(paths.length, 1)
  assert.match(text(paths[0]), /#44/, 'a two-hop explicit relationship remains visible')
  assert.doesNotMatch(text(paths[0]), /#43/, 'a gray pair cannot be used as a causal path')
})
