'use strict'

const KINDS = ['决定', '尝试', '结果', '变更', '教训']
const RELS = ['改变', '否定', '重复', '因为', '细化']
const UNFILED = '未归类'
const FACETS = ['date', 'project', 'session']
const pad = (n) => String(n).padStart(2, '0')
const localDate = (ts) => new Date(Number(ts) * 1000)
function dayKey(ts) {
  if (ts == null) return ''
  const d = localDate(ts)
  return Number.isFinite(+d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ''
}
function stamp(ts) {
  if (!dayKey(ts)) return '–'
  const d = localDate(ts)
  return `${dayKey(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
function shortSession(sid) {
  if (!sid) return '无会话'
  const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(sid)
  if (m) return `${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`
  const uuid = /^(.*?:)(?:session-)?([0-9a-f]{4})[0-9a-f-]*([0-9a-f]{4})$/i.exec(sid)
  return uuid ? `${uuid[1]}${uuid[2]}…${uuid[3]}` : sid
}
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
function monthDate(month, step = 0) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(0)
  d.setFullYear(y, m - 1 + step, 1)
  d.setHours(12, 0, 0, 0)
  return d
}
function calendarDays(month) {
  const first = monthDate(month)
  first.setDate(1 - (first.getDay() + 6) % 7)
  return Array.from({ length: 42 }, () => {
    const day = dayKey(+first / 1000)
    const n = first.getDate()
    first.setDate(n + 1)
    return { day, n, inMonth: day.startsWith(month + '-') }
  })
}
function parseIdSpec(text) {
  const ids = new Set(), bad = []
  const tokens = String(text || '').trim().replace(/\s*([-~–—])\s*(?=#?\d)/g, '$1').split(/[\s,，、;；]+/).filter(Boolean)
  for (const token of tokens) {
    const m = /^#?(\d+)(?:[-~–—]#?(\d+))?$/.exec(token)
    if (!m) { bad.push(token); continue }
    const a = Number(m[1]), b = Number(m[2] ?? m[1])
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || Math.abs(b - a) > 2000) { bad.push(token); continue }
    for (let i = Math.min(a, b), end = Math.max(a, b); i <= end; i++) ids.add(i)
  }
  return { ids, bad, numeric: tokens.length > 0 && tokens.every((x) => /^[\d#~–—-]+$/.test(x)) }
}
const pairKey = (e) => `${e.src}|${e.dst}`
const edgeKey = (e) => e.kind === 'none' ? `p|${pairKey(e)}` : `r|${pairKey(e)}|${e.rel}`
const relKey = (e) => e.kind === 'none' ? 'none' : e.rel
const freshFilters = () => ({ project: '', date: '', session: '', kinds: null, rels: [] })
const flip = (list, key) => list.includes(key) ? list.filter((x) => x !== key) : [...list, key]

function indexGraph(data) {
  const events = (data.events || []).map((ev) => ({ ...ev, date: dayKey(ev.ts), projectKey: ev.project || UNFILED }))
  const byId = new Map(events.map((ev) => [ev.id, ev]))
  const pairByKey = new Map((data.pairs || []).map((p) => [pairKey(p), p]))
  const explicit = new Set()
  const edges = []
  const edgeByKey = new Map(), adjacency = new Map()
  function add(e) {
    if (!byId.has(e.src) || !byId.has(e.dst)) return
    e.key = edgeKey(e)
    edges.push(e)
    edgeByKey.set(e.key, e)
    for (const id of new Set([e.src, e.dst])) {
      let list = adjacency.get(id)
      if (!list) adjacency.set(id, list = [])
      list.push(e)
    }
  }
  for (const e of data.edges || []) {
    const key = pairKey(e)
    explicit.add(key)
    add({ ...e, kind: 'rel', pair: pairByKey.get(key) })
  }
  for (const [key, p] of pairByKey) {
    if (!explicit.has(key)) add({ src: p.src, dst: p.dst, kind: 'none', rel: null, conf: 0, pair: p, edited_ts: p.edited_ts })
  }
  const layoutEdges = edges.filter((e) => e.kind === 'rel')
  return { events, byId, edges, edgeByKey, adjacency, layoutEdges, explicit: layoutEdges.length }
}
const facetValue = (ev, facet) => facet === 'project' ? ev.projectKey : ev[facet]
function filterGraph(graph, filters, mode = 'only', hits = null) {
  const rels = new Set(filters.rels), kinds = filters.kinds == null ? null : new Set(filters.kinds)
  const edges = rels.size ? graph.edges.filter((e) => rels.has(relKey(e))) : graph.edges
  const pool = rels.size ? new Set(edges.flatMap((e) => [e.src, e.dst])) : null
  const active = Boolean(filters.date || filters.project || filters.session || kinds || rels.size || hits)
  const visible = new Set(), matched = new Set(), matchedHits = new Set()
  const facets = Object.fromEntries(FACETS.map((key) => [key, new Map()]))
  for (const ev of graph.events) {
    if ((kinds && !kinds.has(ev.kind)) || (pool && !pool.has(ev.id))) continue
    const missed = FACETS.filter((key) => filters[key] && filters[key] !== facetValue(ev, key))
    if (!missed.length) {
      matched.add(ev.id)
      if (hits?.has(ev.id)) matchedHits.add(ev.id)
      if (!hits || hits.has(ev.id)) visible.add(ev.id)
    }
    if (hits && !hits.has(ev.id)) continue
    if (missed.length > 1) continue
    for (const key of missed.length ? missed : FACETS) {
      const value = facetValue(ev, key)
      if (!value) continue
      const map = facets[key], row = map.get(value)
      if (row) { row.n++; row.last = Math.max(row.last, ev.ts) }
      else map.set(value, { n: 1, last: ev.ts })
    }
  }
  if (mode === 'neighbors' && (active || hits)) {
    const base = hits ? matchedHits : matched
    for (const { src, dst } of edges) if (base.has(src) || base.has(dst)) {
      visible.add(src)
      visible.add(dst)
    }
  }
  return { active, matched, visible, matchedHits, edges, facets }
}
function makeGroups(graph, dimension, projects = []) {
  const groups = new Map()
  if (dimension === 'project') for (const project of projects) groups.set(project.name, { key: project.name, label: project.name, atoms: [], project })
  for (const ev of graph.events) {
    const key = facetValue(ev, dimension)
    if (!key) continue
    if (!groups.has(key)) groups.set(key, { key, label: key, atoms: [] })
    groups.get(key).atoms.push(ev)
  }
  return [...groups.values()].sort((a, b) => dimension === 'date' ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key))
}

module.exports = { KINDS, RELS, UNFILED, dayKey, stamp, shortSession, monthKey, monthDate, calendarDays,
  parseIdSpec, pairKey, relKey, freshFilters, flip, indexGraph, filterGraph, makeGroups, facetValue }
