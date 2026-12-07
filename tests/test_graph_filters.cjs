const assert = require('node:assert/strict')
const { test } = require('node:test')
const M = require('../shared/graph/model')
const ts = (day) => new Date(2026, 11, day, 12).valueOf() / 1000
const graph = M.indexGraph({
  events: [
    { id: 1, ts: ts(1), kind: '决定', project: null, session: 's1' },
    { id: 2, ts: ts(1), kind: '结果', project: null, session: 's1' },
    { id: 3, ts: ts(2), kind: '教训', project: 'B', session: 's2' },
    { id: 4, ts: ts(3), kind: '变更', project: 'B', session: 's2' },
    { id: 5, ts: ts(2), kind: '教训', project: null, session: 's9' },
    { id: 6, ts: ts(3), kind: '尝试', project: null },
  ],
  edges: [{ rel: '细化', src: 2, dst: 1 }, { rel: '否定', src: 3, dst: 2 }, { rel: '否定', src: 5, dst: 4 }],
  pairs: [{ src: 4, dst: 1 }, { src: 2, dst: 1, axis: { 细化: .8 } }],
})
const run = (filters, { mode, hits } = {}) => M.filterGraph(graph, { ...M.freshFilters(), ...filters }, mode, hits)
const ids = (set) => [...set].sort((a, b) => a - b)

test('ID search accepts lists, hashes, reversed and localized ranges; rejects unbounded inputs', () => {
  assert.deepEqual(ids(M.parseIdSpec('12, 30 - 33，#56').ids), [12, 30, 31, 32, 33, 56])
  assert.deepEqual(ids(M.parseIdSpec('9—7').ids), [7, 8, 9])
  assert.deepEqual(ids(M.parseIdSpec('12 x 40 1-999999').ids), [12, 40])
  assert.deepEqual(M.parseIdSpec('12 x 40 1-999999').bad, ['x', '1-999999'])
  assert.equal(M.parseIdSpec('12 x 40').numeric, false)
  assert.equal(M.parseIdSpec('9007199254740993').numeric, true)
  assert.deepEqual(ids(M.parseIdSpec('9007199254740993').ids), [])
})

test('filters intersect across dimensions, relations and explicit match sets', () => {
  assert.equal(run({}).active, false)
  assert.deepEqual(ids(run({}).visible), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(ids(run({ kinds: [] }).visible), [])
  assert.deepEqual(ids(run({ project: M.UNFILED }).matched), [1, 2, 5, 6])
  assert.deepEqual(ids(run({ date: M.dayKey(ts(2)), session: 's2', kinds: ['教训'] }).visible), [3])
  assert.deepEqual(ids(run({ rels: ['否定'] }).matched), [2, 3, 4, 5])
  assert.deepEqual(ids(run({ rels: ['none'] }).matched), [1, 4])
  assert.deepEqual(ids(run({ project: 'B', kinds: ['教训'], rels: ['否定'] }).visible), [3])
  assert.deepEqual(ids(run({ kinds: ['教训'] }, { hits: new Set([2, 5]) }).visible), [5])
  assert.deepEqual(ids(run({ kinds: ['教训'] }, { hits: new Set([2, 5]) }).matchedHits), [5])
  assert.equal(run({}, { hits: new Set() }).active, true)
  assert.deepEqual(ids(run({}, { hits: new Set() }).visible), [])
})

test('one-hop expansion uses only selected relation types and starts from actual matches', () => {
  assert.deepEqual(ids(run({ kinds: ['教训'], rels: ['否定'] }, { mode: 'neighbors' }).visible), [2, 3, 4, 5])
  assert.deepEqual(ids(run({ kinds: ['教训'], rels: ['否定'] }, { mode: 'neighbors', hits: new Set([5]) }).visible), [4, 5])
  assert.deepEqual(ids(run({ kinds: ['教训'], rels: ['细化'] }, { mode: 'neighbors' }).visible), [])
})

test('facets ignore themselves but narrow by all other filters; a missing session is not an option', () => {
  let facets = run({ project: M.UNFILED }).facets
  assert.deepEqual([...facets.session.keys()].sort(), ['s1', 's9'])
  assert.equal(facets.date.size, 3)
  facets = run({ session: 's1' }).facets
  assert.deepEqual([...facets.session.keys()].sort(), ['s1', 's2', 's9'])
  assert.equal(facets.session.get('s1').n, 2)
  assert.deepEqual([...facets.project.keys()], [M.UNFILED])
  facets = run({ rels: ['none'] }, { hits: new Set([4, 5]) }).facets
  assert.deepEqual([...facets.session.keys()], ['s2'])
  assert.deepEqual([...facets.project.keys()], ['B'])
})

test('facet counts follow ID hits and other filters without inventing a missing session', () => {
  let facets = run({ kinds: ['教训'] }).facets
  assert.equal(facets.session.get('s2').n, 1)
  assert.equal(facets.session.get('s9').n, 1)
  assert.equal(facets.session.has('s1'), false)
  assert.equal(facets.project.get('B').n, 1)
  assert.equal(facets.project.get(M.UNFILED).n, 1)

  facets = run({}, { hits: new Set([1]) }).facets
  assert.equal(facets.session.get('s1').n, 1)
  assert.equal(facets.session.size, 1)
  facets = run({}, { hits: new Set([6]) }).facets
  assert.equal(facets.session.size, 0)
  assert.equal(facets.project.get(M.UNFILED).n, 1)
})

test('explicit edges supersede grey links but their original model record remains inspectable', () => {
  assert.equal(graph.explicit, 3)
  assert.equal(graph.edges.length, 4)
  assert.equal(graph.edgeByKey.get('r|2|1|细化').pair.axis.细化, .8)
  assert.equal(graph.edgeByKey.get('p|2|1'), undefined)
  assert.ok(graph.adjacency.get(1).includes(graph.edgeByKey.get('p|4|1')))
})

test('date atlas uses local days and a Monday-start month; project metadata and empty groups survive', () => {
  const days = M.calendarDays('2026-12')
  assert.equal(days.length, 42)
  assert.equal(days[0].day, '2026-11-30')
  assert.equal(days.filter((d) => d.inMonth).length, 31)
  assert.equal(M.monthKey(M.monthDate('2026-12', 1)), '2027-01')
  const project = { name: 'Empty', description: 'Existing pitch', intro: 'Existing notes', created_ts: ts(2) }
  const groups = M.makeGroups(graph, 'project', [project])
  assert.equal(groups.find((g) => g.key === 'Empty').project, project)
  assert.equal(groups.find((g) => g.key === 'Empty').atoms.length, 0)
  assert.equal(groups.find((g) => g.key === M.UNFILED).atoms.length, 4)
  assert.deepEqual(M.makeGroups(graph, 'date').map((g) => g.key), ['2026-12-03', '2026-12-02', '2026-12-01'])
})
