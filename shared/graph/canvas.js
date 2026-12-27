'use strict'

// One world, one CSS-pixel camera, and one DPR-scaled canvas. Layout and spatial
// indices only rebuild on data changes; the renderer sleeps when the scene settles.
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
const WORLD_CELL = 128
const EDGE_BEND = 102
const OUTER_SCALE = .38
const OUTER_SAFE = Object.freeze({ top: 100, bottom: 92, left: 92, right: 48 })
const OUTER_FONT = '500 11px ui-monospace, Consolas, monospace'
const TAU = Math.PI * 2
const FOCUS_DIAMETER = .54
const OUTER_PAD = 6
const POINT_ANGLES = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 12), Math.sin(i * Math.PI / 12)])
const STAR_PAD = 42
const LOCAL_LIMIT = 8192
const POSITION_V1_Z = 2 ** -40
const POSITION_V1_UNIT = 32
const LEGACY_UNIT = 32
const LIMITS = Object.freeze({ localStars: 1450, outerStars: 540, localEdges: 220, incidentEdges: 180, relationLabels: 30, groupLabels: 34, halos: 1990 })
const SPRITES = new WeakMap()
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
const ENTRANCE_MS = 520, EXIT_MS = 220, FLIGHT_MS = 520, POINTER_MS = 300, BREATHE_MS = 620
const SNAP_PICK_R = 14, SNAP_PICK_HYSTERESIS = 16, MAGNET_PULL_R = 34
const MIN_ZOOM = .035, MAX_ZOOM = 6
// Light-mode dial ticks: the spec's slate, not a dimmed text ink.
const PAPER_DIAL = 'rgba(15, 23, 42, 0.16)'
const CAMERA_SNAP_PX = .05, CAMERA_SNAP_ZOOM = .0005
const SCAN = Object.freeze({ localStars: 4500, outerStars: 2600, localEdges: 1800, incidentEdges: 1200, groups: 220 })
const KIND = { '决定': 'decision', '尝试': 'attempt', '结果': 'result', '变更': 'change', '教训': 'lesson' }
const EMPTY = Object.freeze({})
const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
const compare = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
const finite = Number.isFinite
// Filtering swaps every edge object, so fade state must key on data, not identity.
// Prefer the model's own key and only rebuild one when a caller omits it.
const linkKey = edge => edge?.key ||
  (edge?.kind === 'none' || !edge?.rel ? `p|${edge?.src}|${edge?.dst}` : `r|${edge?.src}|${edge?.dst}|${edge?.rel}`)

// atom_pos has no version field. V1 reserves one exact binary z near zero,
// so an old client sees a normal XY-plane point in its own lattice units.
// JS JSON -> Python float -> SQLite REAL -> JSON preserves this binary value.
// Scaling by a power of two is reversible for regular CSS-world positions.
// Legacy xyz are a view-only projection; opening either version writes nothing.
function encodePosition(id, x, y) {
  if (!finite(x) || !finite(y) || Math.abs(x) > LOCAL_LIMIT || Math.abs(y) > LOCAL_LIMIT) {
    throw new RangeError('Canvas position is outside the finite V1 domain')
  }
  return { id, x: x / POSITION_V1_UNIT, y: -y / POSITION_V1_UNIT, z: POSITION_V1_Z }
}

function decodePosition(row) {
  if (!row || !finite(row.x) || !finite(row.y) || !finite(row.z)) return null
  if (row.z === POSITION_V1_Z) {
    const x = row.x * POSITION_V1_UNIT, y = -row.y * POSITION_V1_UNIT
    return Math.abs(x) <= LOCAL_LIMIT && Math.abs(y) <= LOCAL_LIMIT ? { version: 1, x, y } : null
  }
  return {
    version: 0,
    x: clamp((row.x + row.z * .29) * LEGACY_UNIT, -LOCAL_LIMIT, LOCAL_LIMIT),
    y: clamp((-row.y + row.z * .44) * LEGACY_UNIT, -LOCAL_LIMIT, LOCAL_LIMIT),
  }
}

class Grid {
  constructor(size) { this.size = size; this.rows = new Map() }
  add(item, x0, y0, x1 = x0, y1 = y0) {
    const size = this.size
    for (let y = Math.floor(y0 / size); y <= Math.floor(y1 / size); y++) {
      let row = this.rows.get(y)
      if (!row) this.rows.set(y, row = new Map())
      for (let x = Math.floor(x0 / size); x <= Math.floor(x1 / size); x++) {
        let bin = row.get(x)
        if (!bin) row.set(x, bin = [])
        bin.push(item)
      }
    }
  }
  scan(x0, y0, x1, y1, visit) {
    const size = this.size
    const loX = Math.floor(x0 / size), hiX = Math.floor(x1 / size)
    const loY = Math.floor(y0 / size), hiY = Math.floor(y1 / size)
    const scanRow = row => {
      if (hiX - loX < row.size) {
        for (let x = loX; x <= hiX; x++) {
          const bin = row.get(x)
          if (bin) for (const item of bin) if (visit(item) === false) return false
        }
      } else {
        for (const [x, bin] of row) {
          if (x < loX || x > hiX) continue
          for (const item of bin) if (visit(item) === false) return false
        }
      }
    }
    if (hiY - loY < this.rows.size) {
      for (let y = loY; y <= hiY; y++) {
        const row = this.rows.get(y)
        if (row && scanRow(row) === false) return
      }
    } else {
      for (const [y, row] of this.rows) {
        if (y >= loY && y <= hiY && scanRow(row) === false) return
      }
    }
  }
}

function shortText(value, limit) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ')
  if (text.length <= limit) return text
  // Avoid cutting a UTF-16 surrogate pair in half; labels are intentionally short.
  const end = /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit
  return text.slice(0, end) + '…'
}

function idSet(ids) { return ids instanceof Set ? ids : new Set(ids || []) }

function sameIds(a, b) {
  if (a === b) return true
  if (a == null || b == null) return false
  const left = idSet(a), right = idSet(b)
  if (left.size !== right.size) return false
  for (const id of left) if (!right.has(id)) return false
  return true
}

function seededUnit(value, salt) {
  const text = String(value)
  let bits = salt
  for (let i = 0; i < text.length; i++) bits = Math.imul(bits ^ text.charCodeAt(i), 16777619)
  bits = Math.imul(bits ^ (bits >>> 16), 2246822507)
  return ((bits ^ (bits >>> 13)) >>> 0) / 2 ** 32
}

function spiralPoint(group, arm, t, angularJitter = 0, radialJitter = 0) {
  const angle = group.phase + arm * Math.PI + group.sweep * t + angularJitter
  // `spread` widens the outer lanes of a crowded galaxy. It scales the spiral's
  // outer radius, so the marks really do occupy more room instead of only
  // carrying a bigger number in the layout.
  const outer = .95 * (group.spread || 1)
  const r = group.radius * (group.inner * Math.exp(Math.log(outer / group.inner) * t) + radialJitter)
  return { x: r * Math.cos(angle), y: r * Math.sin(angle) }
}

function measureFocus(group) {
  const nominal = group.stars.length > 1 ? group.stars : null
  if (!nominal) return { x: 0, y: 0, diameter: group.radius * 1.5, spanX: group.radius * 1.5 }
  const mins = POINT_ANGLES.map(() => Infinity), maxs = POINT_ANGLES.map(() => -Infinity)
  let top = Infinity, bottom = -Infinity
  for (const { baseX, baseY } of nominal) {
    top = Math.min(top, baseY); bottom = Math.max(bottom, baseY)
    POINT_ANGLES.forEach(([dx, dy], i) => {
      const p = baseX * dx + baseY * dy
      mins[i] = Math.min(mins[i], p); maxs[i] = Math.max(maxs[i], p)
    })
  }
  return { x: (mins[0] + maxs[0]) / 2, y: (top + bottom) / 2,
    diameter: Math.max(...maxs.map((p, i) => p - mins[i])), spanX: maxs[0] - mins[0] }
}

function buildLayout(scene = EMPTY) {
  const positions = scene.positions instanceof Map ? scene.positions : new Map((scene.positions || []).map(p => [p.id, p]))
  const events = new Map((scene.events || []).map(event => [event.id, event]))
  const visibleIds = scene.visibleIds == null ? null : idSet(scene.visibleIds)
  const groups = [], byGroup = new Map(), byId = new Map(), adjacency = new Map(), pairAdjacency = new Map()
  const assign = (id, label, ids, keepEmpty = false) => {
    if (byGroup.has(id)) return
    const members = [...new Set(ids)].filter(member => events.has(member) && !byId.has(member)).sort((a, b) => {
      const ta = events.get(a).ts, tb = events.get(b).ts
      return (finite(ta) ? ta : 0) - (finite(tb) ? tb : 0) || compare(a, b)
    })
    if (!members.length && !keepEmpty) return
    // The fixed logarithmic lanes are chronological; seeded scatter is optical
    // thickness, not a force simulation that would change on filters or redraw.
    const radius = clamp(94 + Math.sqrt(members.length) * 5.3, 110, 165)
    // Density is a property of the galaxy, not of the current filter: the count is
    // the full membership, so toggling kinds never resizes or reseeds the marks.
    const densityScale = clamp(1 / Math.pow(Math.max(members.length, 40) / 40, .28), .46, 1)
    // `radius` is the nominal lane radius: it sizes the pitch between galaxies and
    // the inner lane, so it must not absorb density. `spread` widens the outer
    // lanes of a crowded galaxy, and `extent` is the one true drawn reach derived
    // from it — every dial ring, guide circle, cloud and fit frames with `extent`.
    const spread = 1 + (1 - densityScale) * .55
    const group = { id, label: shortText(label ?? id, 32), x: 0, y: 0, radius,
      densityScale, spread, arms: members.length > 2 ? 2 : 1,
      phase: -.76 + (seededUnit(id, 2166136261) - .5) * .6,
      inner: members.length <= 3 ? .43 : .20, sweep: members.length <= 3 ? Math.PI : 4.82,
      stars: [], visibleCount: 0, peakDegree: 0, reach: 1,
      starGrid: new Grid(WORLD_CELL), edgeGrid: new Grid(WORLD_CELL * 2), longEdges: [] }
    groups.push(group); byGroup.set(id, group)
    for (let n = 0; n < members.length; n++) {
      const member = members[n], event = events.get(member), kind = String(event.kind ?? '')
      const arm = n % group.arms, row = Math.floor(n / group.arms)
      const count = Math.ceil((members.length - arm) / group.arms)
      const t = count === 1 ? (members.length > 1 ? .52 : .13) : (row + arm * .14) / (count - 1 + arm * .14)
      const jitter = Math.min(1, members.length / 18)
      // Dense galaxies spread their seeded scatter wider across the lane so the
      // micro-stars stay granular instead of collapsing onto one arc. Angular
      // scatter stays put: it is what keeps each arm reading as one lane.
      const widen = 1 + (1 - densityScale) * 1.6
      const { x: baseX, y: baseY } = spiralPoint(group, arm, t,
        (seededUnit(member, 3977415923) - .5) * .43 * jitter,
        (seededUnit(member, 3266489917) - .5) * .19 * jitter * widen)
      const saved = decodePosition(positions.get(member))
      const star = {
        id: member, group, kind: KIND[kind] || kind,
        baseX, baseY, localX: saved ? saved.x : baseX, localY: saved ? saved.y : baseY,
        x: 0, y: 0, degree: 0, pinned: !!saved, visible: !visibleIds || visibleIds.has(member),
      }
      if (star.visible) group.visibleCount++
      byId.set(member, star); group.stars.push(star)
      group.reach = Math.max(group.reach, Math.hypot(baseX, baseY) / group.radius)
    }
    // One extent owns the dial, the guide circle, the satellite cloud and the
    // search framing, so a crowded galaxy cannot paint wider than it is measured.
    group.extent = group.radius * Math.max(group.reach, .95)
  }
  for (const group of scene.groups || []) assign(group.id, group.label, group.ids || [], true)
  let ungrouped = '__eventmem_canvas_ungrouped__'
  while (byGroup.has(ungrouped)) ungrouped += '_'
  assign(ungrouped, '未分组', [...events.keys()])

  // Stable centers do not depend on which group is now magnified. Only the
  // chosen group is full-size, so keep a compact pitch based on the typical
  // group, rather than letting the biggest project push every satellite away.
  const radii = groups.filter(group => group.stars.length).map(group => group.radius).sort((a, b) => a - b)
  const pitch = (radii[Math.floor(radii.length / 2)] || 110) * 1.29 + 12
  const phase = -GOLDEN_ANGLE - .14
  groups.forEach((group, i) => {
    const r = pitch * Math.sqrt(i)
    group.x = r * Math.cos(i * GOLDEN_ANGLE + phase)
    group.y = r * Math.sin(i * GOLDEN_ANGLE + phase)
  })
  const add = (map, id, link) => {
    let links = map.get(id)
    if (!links) map.set(id, links = [])
    links.push(link)
  }
  const makeLinks = (rows, pair, neighbors) => {
    const links = []
    for (const edge of rows || []) {
      const a = byId.get(edge.src), b = byId.get(edge.dst)
      if (!a || !b || a === b) continue
      const link = { edge, a, b, pair, key: linkKey(edge) }
      links.push(link)
      add(neighbors, a.id, link); add(neighbors, b.id, link)
    }
    return links
  }
  const links = makeLinks(scene.edges, false, adjacency).concat(makeLinks(scene.pairs, true, pairAdjacency))
  const visibleKeys = new Set(links.map(link => link.key))
  // Filtering never removes geometry mid-flight: every edge that the unfiltered
  // graph knows about stays drawable, and the renderer only fades its alpha out.
  // These links are deliberately kept out of adjacency/edge indices so pointer
  // semantics and edge budgets still describe what is actually visible.
  const allLinks = [], allByKey = new Map()
  if (scene.allEdges) {
    for (const edge of scene.allEdges) {
      const a = byId.get(edge.src), b = byId.get(edge.dst)
      if (!a || !b || a === b) continue
      const key = linkKey(edge)
      if (allByKey.has(key)) continue
      const link = { edge, a, b, key, pair: edge.kind === 'none' || !edge.rel }
      allLinks.push(link); allByKey.set(key, link)
    }
  }
  // Keep the eight smallest local neighbor IDs per star; bounded storage and a
  // single edge pass, even with hubs. The bounded pull is based on the full
  // relationship data rather than whichever relationships a filter displays.
  const layoutNeighbors = new Map()
  const addNeighbor = (from, other) => {
    let row = layoutNeighbors.get(from.id)
    if (!row) layoutNeighbors.set(from.id, row = [])
    const i = row.findIndex(x => compare(x.id, other.id) >= 0)
    if (i < 0) { if (row.length < 8) row.push(other); return }
    if (row[i].id === other.id) return
    row.splice(i, 0, other)
    if (row.length > 8) row.pop()
  }
  for (const edge of scene.layoutEdges || scene.edges || []) {
    const a = byId.get(edge.src), b = byId.get(edge.dst)
    if (!a || !b || a === b) continue
    a.group.peakDegree = Math.max(a.group.peakDegree, ++a.degree)
    b.group.peakDegree = Math.max(b.group.peakDegree, ++b.degree)
    if (a.group === b.group) { addNeighbor(a, b); addNeighbor(b, a) }
  }
  for (const star of byId.values()) {
    if (star.pinned) continue
    let x = 0, y = 0, count = 0
    for (const other of layoutNeighbors.get(star.id) || []) {
      x += other.baseX - star.baseX; y += other.baseY - star.baseY
      count++
    }
    if (count) {
      const norm = Math.hypot(x, y)
      const gain = Math.min(.19 / count, 8 / (norm || 1))
      star.localX += x * gain; star.localY += y * gain
    }
  }
  const starGrid = new Grid(WORLD_CELL), outerStarGrid = new Grid(WORLD_CELL), groupGrid = new Grid(WORLD_CELL * 2)
  for (const group of groups) {
    group.focusGeometry = measureFocus(group)
    const r = (group.extent || group.radius) * OUTER_SCALE
    if (group.visibleCount) groupGrid.add(group, group.x - r, group.y - r, group.x + r, group.y + r)
    for (const star of group.stars) {
      star.x = group.x + star.localX; star.y = group.y + star.localY
      if (star.visible) {
        starGrid.add(star, star.x, star.y)
        outerStarGrid.add(star, projectX(star, null), projectY(star, null))
        group.starGrid.add(star, star.x, star.y)
      }
    }
  }
  const indexLink = link => {
    const { a, b } = link
    if (!a.visible || !b.visible || a.group !== b.group) return
    const box = curveBounds(curveFor(link))
    // A deliberately displaced star or huge galaxy can produce very long edges.
    // Put them in a sparse side list instead of filling the entire bounding box.
    if (Math.max(box.x1 - box.x0, box.y1 - box.y0) > 640) a.group.longEdges.push(link)
    else a.group.edgeGrid.add(link, box.x0, box.y0, box.x1, box.y1)
  }
  for (const link of links) indexLink(link)
  return { groups, byGroup, byId, adjacency, pairAdjacency, starGrid, outerStarGrid, groupGrid, links, allLinks, allByKey, visibleKeys, showPairs: !!scene.showPairs, showLabels: !!scene.showLabels }
}

// Mini galaxies use actual star positions with a smaller visual scale. Their
// own spatial index and shared projection keep links, dots and picking aligned.
const projectX = (star, focus) => star.group === focus ? star.x : star.group.x + star.localX * OUTER_SCALE
const projectY = (star, focus) => star.group === focus ? star.y : star.group.y + star.localY * OUTER_SCALE

function curveFor({ a, b }, focus = a.group) {
  const x0 = projectX(a, focus), y0 = projectY(a, focus), x3 = projectX(b, focus), y3 = projectY(b, focus)
  const dx = x3 - x0, dy = y3 - y0, len = Math.hypot(dx, dy) || 1
  // Offset both cubic control points, so a thread sweeps across the arm instead
  // of turning at the endpoints. Reversed records trace the same geometry.
  const bend = Math.min(EDGE_BEND, len * .49) * (compare(a.id, b.id) < 0 ? 1 : -1)
  const nx = -dy / len * bend, ny = dx / len * bend
  return { x0, y0, x1: x0 + dx * .24 + nx, y1: y0 + dy * .24 + ny,
    x2: x0 + dx * .76 + nx, y2: y0 + dy * .76 + ny, x3, y3 }
}

function curveBounds(c) {
  return { x0: Math.min(c.x0, c.x1, c.x2, c.x3), y0: Math.min(c.y0, c.y1, c.y2, c.y3),
    x1: Math.max(c.x0, c.x1, c.x2, c.x3), y1: Math.max(c.y0, c.y1, c.y2, c.y3) }
}

function viewFor(camera, width, height) {
  const { x, y, zoom } = camera
  const ox = width * .5 - x * zoom, oy = height * .5 - y * zoom
  return { width, height, ox, oy, zoom, x0: -ox / zoom, y0: -oy / zoom, x1: (width - ox) / zoom, y1: (height - oy) / zoom }
}

const overlaps = (a, b, pad = 0) => a.x0 <= b.x1 + pad && a.x1 >= b.x0 - pad && a.y0 <= b.y1 + pad && a.y1 >= b.y0 - pad
const containsBounds = (a, b) => b.x0 >= a.x0 && b.y0 >= a.y0 && b.x1 <= a.x1 && b.y1 <= a.y1
const containsPoint = (rect, x, y, pad = 0) => x >= rect.x0 + pad && x <= rect.x1 - pad && y >= rect.y0 + pad && y <= rect.y1 - pad

function outerSafeBounds(width, height, hud = EMPTY) {
  return { x0: Math.max(OUTER_SAFE.left, hud.left || 0), y0: Math.max(OUTER_SAFE.top, hud.top || 0),
    x1: width - OUTER_SAFE.right, y1: height - Math.max(OUTER_SAFE.bottom, hud.bottom || 0) }
}

function measureHud(canvasRect, hud = EMPTY, scaleX = 1, scaleY = 1) {
  const topEdge = element => element ? (element.getBoundingClientRect().bottom - canvasRect.top) * scaleY + 4 : 0
  return {
    top: Math.max(OUTER_SAFE.top, topEdge(hud.context), topEdge(hud.command)),
    left: Math.max(OUTER_SAFE.left, hud.back ? (hud.back.getBoundingClientRect().right - canvasRect.left) * scaleX + 4 : 0),
    bottom: Math.max(OUTER_SAFE.bottom, hud.dock ? (canvasRect.top + canvasRect.height - hud.dock.getBoundingClientRect().top) * scaleY + 4 : 0),
  }
}

function outerTitle(group) {
  const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(group.id))
  return `${date ? `${date[1]}.${date[2]}` : shortText(group.label, 18)} · ${group.visibleCount}`
}

function outerCloudGeometry(ctx, group, x, y, zoom) {
  const r = Math.max(10, (group.extent || group.radius) * OUTER_SCALE * zoom * 1.1)
  const title = outerTitle(group), yLabel = y + r + 12
  const labelHalf = ctx.measureText(title).width * .5 + 4
  const half = Math.max(r + OUTER_PAD, labelHalf)
  return { group, x, y, r, title, yLabel, bounds: { x0: x - half, y0: y - r - OUTER_PAD, x1: x + half, y1: yLabel + 8 } }
}

// Hot outer endpoints are still individual graph points, but cannot be drawn
// or hit in the HUD region, even if the underlying focus-to-outer edge is visible.
function outerFitsStar(frame, star, x, y, pad = 2) {
  return frame.outerGroups.has(star.group.id) && containsPoint(frame.outerSafe, x, y, pad)
}

function drawChartGuide(ctx, group, view, palette) {
  if (!group?.stars.length) return
  const { ox, oy, zoom, width, height } = view
  const x = group.x * zoom + ox, y = group.y * zoom + oy, r = (group.extent || group.radius) * zoom
  if (r < 12 || !overlaps({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }, { x0: 0, y0: 0, x1: width, y1: height })) return
  ctx.globalAlpha = 1
  ctx.lineWidth = .65
  ctx.strokeStyle = palette.guide || palette.muted
  if (!palette.guide) ctx.globalAlpha = .07
  ctx.setLineDash?.([2, 5])
  ctx.beginPath()
  const segments = clamp(Math.ceil(r / 5), 18, 56)
  for (let arm = 0; arm < group.arms; arm++) {
    for (let n = 0; n <= segments; n++) {
      const p = spiralPoint(group, arm, n / segments)
      if (n) ctx.lineTo(x + p.x * zoom, y + p.y * zoom)
      else ctx.moveTo(x + p.x * zoom, y + p.y * zoom)
    }
  }
  ctx.stroke()
  ctx.setLineDash?.([])
  ctx.strokeStyle = palette.mark || palette.muted
  ctx.globalAlpha = palette.mark ? 1 : .12
  ctx.beginPath()
  const angleSpan = Math.min(.13, 16 / r)
  for (let i = 0; i < 4; i++) {
    const cardinal = i * Math.PI / 2
    // Two short arcs separated by a gap for the cardinal mark. No full orbit.
    for (const side of [-1, 1]) {
      const start = cardinal + side * Math.min(.14, 8 / r)
      const end = start + side * angleSpan
      const from = Math.min(start, end), to = Math.max(start, end)
      ctx.moveTo(x + r * Math.cos(from), y + r * Math.sin(from))
      ctx.arc(x, y, r, from, to)
    }
    const px = x + r * Math.cos(cardinal), py = y + r * Math.sin(cardinal)
    ctx.moveTo(px - 3, py); ctx.lineTo(px + 3, py)
    ctx.moveTo(px, py - 3); ctx.lineTo(px, py + 3)
  }
  ctx.stroke()
}

function drawOuterCorners(ctx, { x, y, r }, palette) {
  const limit = r + OUTER_PAD - .5, length = 6
  ctx.globalAlpha = .72
  ctx.strokeStyle = palette.outer || palette.muted
  ctx.lineWidth = 1
  ctx.beginPath()
  for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
    const px = x + dx * limit, py = y + dy * limit
    ctx.moveTo(px - dx * length, py); ctx.lineTo(px, py); ctx.lineTo(px, py - dy * length)
  }
  ctx.stroke()
}

function drawOuterStars(ctx, layout, frame, focus, palette) {
  if (!frame.outerGroups.size) return
  const { outerSafe: safe, view: { ox, oy, zoom }, visited, stats } = frame
  const clouds = [[], []], bins = new Set()
  layout.outerStarGrid.scan((safe.x0 - ox) / zoom, (safe.y0 - oy) / zoom, (safe.x1 - ox) / zoom, (safe.y1 - oy) / zoom, star => {
    visited.outerStars++
    const outer = frame.outerGroups.get(star.group.id)
    if (outer) {
      const x = projectX(star, focus) * zoom + ox, y = projectY(star, focus) * zoom + oy
      // A far-away manually dragged atom does not stretch the tiny overview
      // cloud; its real coordinates are again visible when that group is open.
      if (containsPoint(safe, x, y, 2) && (x - outer.x) ** 2 + (y - outer.y) ** 2 <= outer.r ** 2) {
        const cell = `${Math.floor(x / 2)},${Math.floor(y / 2)}`
        if (!bins.has(cell)) {
          bins.add(cell)
          clouds[Number(outer.bright)].push({ x, y, r: Math.min(1.65, 1.05 + Math.log2(star.degree + 1) * .12) })
          stats.outerStars++
        }
      }
    }
    return stats.outerStars < LIMITS.outerStars && visited.outerStars < SCAN.outerStars
  })
  ctx.fillStyle = palette.outer || palette.muted
  for (let i = 0; i < clouds.length; i++) {
    if (!clouds[i].length) continue
    ctx.globalAlpha = i ? .72 : .44
    ctx.beginPath()
    for (const { x, y, r } of clouds[i]) {
      ctx.moveTo(x + r, y)
      if (ctx.ellipse) ctx.ellipse(x, y, r, r * .65, 0, 0, TAU)
      else ctx.arc(x, y, r, 0, TAU)
    }
    ctx.fill()
  }
  for (const outer of frame.outerGroups.values()) {
    // A satellite orbit is chart ink. Paper mode must never paint the console's
    // near-black text ink, so it borrows the weak slate the labels already use.
    ctx.strokeStyle = palette.dark ? palette.text || palette.muted : palette.gray || palette.muted
    ctx.lineWidth = .7
    ctx.globalAlpha = outer.bright ? .25 : .13; ctx.setLineDash?.([2, 5]); ctx.beginPath()
    ctx.arc(outer.x, outer.y, outer.r + 3, 0, TAU); ctx.stroke(); ctx.setLineDash?.([])
    if (outer.bright) drawOuterCorners(ctx, outer, palette)
  }
}

function screenCurve(c, view) {
  const { ox, oy, zoom } = view
  return { x0: c.x0 * zoom + ox, y0: c.y0 * zoom + oy, x1: c.x1 * zoom + ox, y1: c.y1 * zoom + oy,
    x2: c.x2 * zoom + ox, y2: c.y2 * zoom + oy, x3: c.x3 * zoom + ox, y3: c.y3 * zoom + oy }
}

function cubicAt(c, t) {
  const q = 1 - t, a = q ** 3, b = 3 * q * q * t, d = 3 * q * t * t, e = t ** 3
  return { x: a * c.x0 + b * c.x1 + d * c.x2 + e * c.x3, y: a * c.y0 + b * c.y1 + d * c.y2 + e * c.y3 }
}

function getHighlights(layout, selection, hoverId, focusId, hoverWeights = new Map()) {
  const selected = idSet(selection.ids), semantic = idSet(selection.semanticIds)
  const anchors = new Set()
  const anchorWeights = new Map(hoverWeights)
  for (const [id, weight] of hoverWeights) if (weight > 0) anchors.add(id)
  for (const id of selection.anchorIds ?? (selection.primaryId != null ? [selection.primaryId] : selected.size === 1 ? selected : [])) {
    anchors.add(id)
    anchorWeights.set(id, 1)
    if (anchors.size >= 16) break
  }
  const neighbors = new Set(), neighborWeights = new Map(), edgeWeights = new Map(), incident = [], seen = new Set()
  let scanned = 0
  scans: for (const [adjacency, pair] of [[layout.adjacency, false], [layout.pairAdjacency, true]]) {
    for (const id of anchors) {
      if (pair && !layout.showPairs && !(hoverWeights.get(id) > 0)) continue
      const star = layout.byId.get(id)
      if (!star?.visible) continue
      for (const link of adjacency.get(id) || []) {
        if (++scanned > SCAN.incidentEdges) break scans
        const other = link.a === star ? link.b : link.a
        if (!other.visible) continue
        neighbors.add(other.id)
        const weight = anchorWeights.get(id) || 0
        neighborWeights.set(other.id, Math.max(neighborWeights.get(other.id) || 0, weight))
        edgeWeights.set(link, Math.max(edgeWeights.get(link) || 0, weight))
        if (seen.has(link)) continue
        if (star.group.id !== focusId && other.group.id !== focusId) continue
        seen.add(link); incident.push(link)
      }
    }
  }
  return { selected, semantic, neighbors, neighborWeights, edgeWeights, incident, seen, scanned: Math.min(scanned, SCAN.incidentEdges) }
}

// Exact CSS easing curve, solved in x so all layers share the same timeline.
function easeUnfold(x) {
  x = clamp(x, 0, 1)
  let lo = 0, hi = 1, t = x
  for (let i = 0; i < 10; i++) {
    const q = 1 - t
    const bx = 3 * q * q * t * .16 + 3 * q * t * t * .3 + t * t * t
    if (bx < x) lo = t; else hi = t
    t = (lo + hi) / 2
  }
  const q = 1 - t
  return 3 * q * q * t + 3 * q * t * t + t * t * t
}

// Visual coordinates are the single source for drawing, picking, box selection,
// curve endpoints and hover previews. No camera or stored coordinates are changed.
function projectStar(star, focus, view, effects = EMPTY) {
  const { ox, oy, zoom } = view
  const isFocus = star.group === focus
  let x = projectX(star, focus), y = projectY(star, focus)
  if (isFocus) {
    const unfold = effects.unfold == null ? 1 : effects.unfold
    const delay = seededUnit(star.id, 15731) * .09
    const p = clamp((unfold - delay) / (1 - delay), 0, 1)
    const scale = (.38 + .62 * p) * (effects.pulse || 1)
    const angle = -(effects.closing ? 22 * Math.PI / 180 : .85) * (1 - p)
    const dx = x - focus.x, dy = y - focus.y
    x = focus.x + (dx * Math.cos(angle) - dy * Math.sin(angle)) * scale
    y = focus.y + (dx * Math.sin(angle) + dy * Math.cos(angle)) * scale
  }
  return { x: x * zoom + ox, y: y * zoom + oy }
}

function visualCurve(link, focus, view, effects) {
  const c = screenCurve(curveFor(link, focus), view)
  const a = projectStar(link.a, focus, view, effects), b = projectStar(link.b, focus, view, effects)
  const ax = a.x - c.x0, ay = a.y - c.y0, bx = b.x - c.x3, by = b.y - c.y3
  return { x0: a.x, y0: a.y, x1: c.x1 + ax * .76 + bx * .24, y1: c.y1 + ay * .76 + by * .24,
    x2: c.x2 + ax * .24 + bx * .76, y2: c.y2 + ay * .24 + by * .76, x3: b.x, y3: b.y }
}

function pathCurve(ctx, c, t = 1) {
  ctx.moveTo(c.x0, c.y0)
  if (t >= 1) { ctx.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x3, c.y3); return }
  // First half of a de Casteljau split, exactly tracing t = 0…t.
  const lerp = (a, b) => a + (b - a) * t
  const x1 = lerp(c.x0, c.x1), y1 = lerp(c.y0, c.y1)
  const x2 = lerp(c.x1, c.x2), y2 = lerp(c.y1, c.y2)
  const x3 = lerp(c.x2, c.x3), y3 = lerp(c.y2, c.y3)
  const x12 = lerp(x1, x2), y12 = lerp(y1, y2)
  const x23 = lerp(x2, x3), y23 = lerp(y2, y3)
  ctx.bezierCurveTo(x1, y1, x12, y12, lerp(x12, x23), lerp(y12, y23))
}

function drawAstrolabe(ctx, group, view, palette, effects = EMPTY) {
  if (!group?.stars.length) return
  const { ox, oy, zoom, width, height } = view
  const progress = effects.unfold == null ? 1 : effects.unfold
  const dial = effects.dial || EMPTY, scale = (.68 + .32 * progress) * (dial.scale || 1)
  const x = (dial.x ?? group.x) * zoom + ox
  const y = (dial.y ?? group.y) * zoom + oy
  const r = ((dial.r ?? (group.extent || group.radius)) * zoom + 12) * scale
  if (r < 12 || !overlaps({ x0: x-r-25, y0: y-r-25, x1: x+r+25, y1: y+r+25 }, { x0: 0, y0: 0, x1: width, y1: height })) return
  const angle = (dial.angle || 0) - 42 * Math.PI / 180 * (1 - progress)
  // The paper chart wants a slate dial, not ink-black. This literal is the spec's
  // rgba(15, 23, 42, 0.16) at full strength; dark mode keeps the old text ink scale.
  const paper = !palette.dark
  const color = paper ? PAPER_DIAL : palette.text || palette.muted
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = .7
  ctx.globalAlpha = (paper ? 1 : .24) * (.3 + .7 * progress)
  ctx.beginPath()
  for (let i = 0; i < 12; i++) {
    const a = angle + i * TAU / 12, b = a + TAU / 12 * .76
    ctx.moveTo(x + r * Math.cos(a), y + r * Math.sin(a)); ctx.arc(x, y, r, a, b)
  }
  ctx.stroke()
  ctx.beginPath()
  for (let i = 0; i < 360; i++) {
    const a = angle + i * Math.PI / 180, len = i % 30 === 0 ? 7 : i % 5 === 0 ? 3.5 : 1.5
    const cos = Math.cos(a), sin = Math.sin(a)
    ctx.moveTo(x + (r + 2) * cos, y + (r + 2) * sin); ctx.lineTo(x + (r + 2 + len) * cos, y + (r + 2 + len) * sin)
  }
  ctx.stroke()
  ctx.font = '500 9px ui-monospace, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  // The paper dial ink is already the spec's 0.16; scaling it down again left the
  // cardinal digits at 0.06, i.e. invisible. Dark mode keeps its text-ink scale.
  ctx.globalAlpha = (palette.dark ? .46 : 1) * (.3 + .7 * progress)
  for (let i = 0; i < 4; i++) {
    const a = angle - Math.PI / 2 + i * Math.PI / 2
    ctx.fillText(['00', '90', '180', '270'][i], x + (r + 18) * Math.cos(a), y + (r + 18) * Math.sin(a))
  }
  const inner = r * .88, rotation = 24 * Math.PI / 180 * (1 - progress)
  ctx.globalAlpha = (palette.dark ? .12 : 1) * progress; ctx.setLineDash?.([2, 6]); ctx.beginPath()
  ctx.arc(x, y, inner, rotation, rotation + TAU); ctx.stroke(); ctx.setLineDash?.([])
}

function pathArrow(ctx, c) {
  const p = cubicAt(c, .76), previous = cubicAt(c, .73)
  const dx = p.x - previous.x, dy = p.y - previous.y, d = Math.hypot(dx, dy)
  if (d < .4) return
  // An unfilled, sharp chevron points from src to dst along the local tangent.
  const tx = dx / d, ty = dy / d, x = p.x - tx * 4.8, y = p.y - ty * 4.8
  ctx.moveTo(x - ty * 2.5, y + tx * 2.5); ctx.lineTo(p.x, p.y); ctx.lineTo(x + ty * 2.5, y - tx * 2.5)
}

// Edge picking is over short curve segments, not the curve's whole bounding box.
// Clip line segments before indexing: a cross-group link can span many canvases.
function clipLine(ax, ay, bx, by, width, height, pad = 6) {
  const dx = bx - ax, dy = by - ay
  let lo = 0, hi = 1
  for (const [d, n] of [[-dx, ax + pad], [dx, width + pad - ax], [-dy, ay + pad], [dy, height + pad - ay]]) {
    if (!d) { if (n < 0) return null; continue }
    const t = n / d
    if (d < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t)
    if (lo > hi) return null
  }
  return { ax: ax + lo * dx, ay: ay + lo * dy, bx: ax + hi * dx, by: ay + hi * dy }
}

function indexCurve(grid, c, edge, width, height, progress = 1) {
  if (progress <= 0) return
  const span = Math.hypot(c.x3 - c.x0, c.y3 - c.y0)
  const n = clamp(Math.ceil(span / 28), 10, 48)
  let p = { x: c.x0, y: c.y0 }
  for (let i = 1; i <= n; i++) {
    const next = cubicAt(c, i / n * progress)
    const seg = clipLine(p.x, p.y, next.x, next.y, width, height)
    if (seg) {
      seg.edge = edge
      grid.add(seg, Math.min(seg.ax, seg.bx), Math.min(seg.ay, seg.by), Math.max(seg.ax, seg.bx), Math.max(seg.ay, seg.by))
    }
    p = next
  }
}

function microHalo(ctx, color) {
  let sprites = SPRITES.get(ctx)
  if (!sprites) SPRITES.set(ctx, sprites = new Map())
  if (sprites.has(color)) return sprites.get(color)
  const size = 32, half = size / 2
  const win = ctx.canvas?.ownerDocument?.defaultView
  const canvas = win?.OffscreenCanvas ? new win.OffscreenCanvas(size, size) : ctx.canvas?.ownerDocument?.createElement('canvas')
  if (!canvas) return null
  canvas.width = size; canvas.height = size
  const sprite = canvas.getContext('2d')
  if (!sprite?.createRadialGradient) return null
  const gradient = sprite.createRadialGradient(half, half, half * .54, half, half, half)
  gradient.addColorStop(0, '#f4f4f5'); gradient.addColorStop(1, '#f4f4f500')
  sprite.fillStyle = gradient; sprite.fillRect(0, 0, size, size)
  sprite.globalCompositeOperation = 'source-in'
  sprite.fillStyle = color; sprite.fillRect(0, 0, size, size)
  if (sprites.size >= 24) sprites.delete(sprites.keys().next().value)
  sprites.set(color, canvas)
  return canvas
}

function drawReticle(ctx, reticle, palette) {
  if (!reticle || reticle.alpha <= .01) return
  const { x, y, r, alpha, locked } = reticle
  const color = reticle.color || palette.accent || palette.text
  const inner = r + 3.2 + (1 - locked) * 3.8
  const len = 3.2 + locked * 1.8
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineCap = 'round'
  ctx.lineWidth = 1.25
  ctx.globalAlpha = alpha * (.32 + .56 * locked)
  ctx.beginPath()
  ctx.moveTo(x, y - inner); ctx.lineTo(x, y - inner - len)
  ctx.moveTo(x, y + inner); ctx.lineTo(x, y + inner + len)
  ctx.moveTo(x - inner, y); ctx.lineTo(x - inner - len, y)
  ctx.moveTo(x + inner, y); ctx.lineTo(x + inner + len, y)
  ctx.stroke()
  ctx.restore()
}

function focusStarRadius(star) {
  if (!star) return 3.5
  const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
  const density = star.group.densityScale || 1
  const base = hub ? 6.25 : star.degree ? 4.25 : 3.5
  return density < 1 ? Math.max(1.8, base * density) : base
}

function drawGraph(ctx, layout, state) {
  const { width, height, camera, focusGroupId, palette, hoverId, hoverGroupId, selection = EMPTY, dim, box, movingStar } = state
  const effects = state.effects || EMPTY
  const view = viewFor(camera, width, height)
  const points = new Grid(28), edgeHits = new Grid(40), galaxyHits = new Grid(72)
  const stats = { localStars: 0, outerStars: 0, localEdges: 0, incidentEdges: 0, relationLabels: 0, groupLabels: 0, halos: 0 }
  const visited = { localStars: 0, outerStars: 0, localEdges: 0, incidentEdges: 0, groups: 0 }
  const frame = { points, edgeHits, galaxyHits, stats, visited, view, effects, outerSafe: outerSafeBounds(width, height, state.hudInsets), outerGroups: new Map() }
  if (width <= 0 || height <= 0) return frame
  const { ox, oy, zoom } = view
  const screen = { x0: 0, y0: 0, x1: width, y1: height }
  const focus = layout.byGroup.get(focusGroupId)
  const hoverWeights = state.hoverWeights || (hoverId == null ? new Map() : new Map([[hoverId, 1]]))
  const highlight = getHighlights(layout, selection, hoverId, focusGroupId, hoverWeights)
  visited.incidentEdges = highlight.scanned
  const focusEdges = [], grayEdges = [], incidentEdges = new Map(), incidentPairs = [], flowCurves = [], relationLabels = [], groupLabels = []
  const labelGrid = new Grid(46)
  const drawn = new Set()
  const batches = new Map()
  const fadeStars = state.fadeStars, fadeEdges = state.fadeEdges
  // Filtering is a fade, not a deletion: kept edges still need a stroke pass, and
  // their alpha has to stay exactly 1 when nothing is fading (tests rely on it).
  const banded = !!(fadeEdges && fadeEdges.size)
  const edgeBands = new Map()
  const bandFor = value => {
    const q = Math.max(0, Math.min(1, value))
    const k = Math.round(q * 20)
    let band = edgeBands.get(k)
    if (!band) edgeBands.set(k, band = { v: k / 20, rel: [], pair: [] })
    return band
  }
  const attenuation = 1 - .78 * (dim ?? Number(!!(highlight.selected.size || hoverId != null)))
  const hoveredStar = hoverId != null ? layout.byId.get(hoverId) : null
  const primaryStar = selection.primaryId != null ? layout.byId.get(selection.primaryId) : null
  const defaultAnchor = hoveredStar?.visible ? hoveredStar : primaryStar?.visible ? primaryStar : null
  const spotPos = state.spotPos ?? (defaultAnchor ? projectStar(defaultAnchor, focus, view, effects) : null)
  const spotStrength = state.spot ?? Number(!!(highlight.selected.size || hoverId != null))
  const focusDim = dim ?? spotStrength
  const spotR = clamp(Math.min(width, height) * .44, 190, 440)
  const radialFactor = (px, py) => {
    if (!spotPos || spotStrength <= 0) return 1
    const u = clamp(Math.hypot(px - spotPos.x, py - spotPos.y) / spotR, 0, 1)
    const bell = .5 * (1 + Math.cos(Math.PI * u))
    const floor = .66 * (1 - focusDim) + .40 * focusDim
    const peak = 1.00 * (1 - focusDim) + .82 * focusDim
    return 1 - spotStrength * (1 - (floor + (peak - floor) * bell))
  }
  const edgeBase = spotStrength > 0 ? 1 - .42 * focusDim : 1
  const groupSeen = new Set()
  ctx.save()
  ctx.globalCompositeOperation = 'source-over'
  ctx.clearRect(0, 0, width, height)
  ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip()

  drawAstrolabe(ctx, focus, view, palette, effects)
  drawChartGuide(ctx, focus, view, palette)
  if (focus) groupLabels.push({ group: focus, x: focus.x * zoom + ox, y: focus.y * zoom + oy - (focus.extent || focus.radius) * zoom - 30, isFocus: true })
  ctx.font = OUTER_FONT
  const visitGroup = group => {
    if (groupSeen.has(group)) return
    groupSeen.add(group)
    visited.groups++
    if (group !== focus && group.visibleCount) {
      const x = group.x * zoom + ox, y = group.y * zoom + oy
      const outer = outerCloudGeometry(ctx, group, x, y, zoom)
      if (containsBounds(frame.outerSafe, outer.bounds)) {
        outer.bright = hoverGroupId === group.id
        outer.hitR = outer.r + OUTER_PAD
        frame.outerGroups.set(group.id, outer)
        groupLabels.push({ ...outer, y: outer.yLabel, isFocus: false })
        galaxyHits.add(outer, x - outer.hitR, y - outer.hitR, x + outer.hitR, y + outer.hitR)
      }
    }
    return visited.groups < SCAN.groups
  }
  const safe = frame.outerSafe
  if (safe.x0 < safe.x1 && safe.y0 < safe.y1) {
    layout.groupGrid.scan((safe.x0 - ox) / zoom, (safe.y0 - oy) / zoom, (safe.x1 - ox) / zoom, (safe.y1 - oy) / zoom, visitGroup)
  }

  const visitEdge = (link, incident) => {
    if (!link.a.visible || !link.b.visible) return
    if (!incident && (highlight.seen.has(link) || link.pair && !layout.showPairs)) return
    if (incident ? stats.incidentEdges >= LIMITS.incidentEdges : stats.localEdges >= LIMITS.localEdges) return
    const sc = visualCurve(link, focus, view, effects)
    if (!overlaps(curveBounds(sc), { x0: 0, y0: 0, x1: width, y1: height }, 3)) return
    const progress = effects.unfold == null ? 1 : effects.unfold
    let fade = 1
    if (incident) {
      stats.incidentEdges++
      indexCurve(edgeHits, sc, link.edge, width, height, progress)
      if (!link.pair && (link.a.id === hoverId || link.b.id === hoverId)) flowCurves.push(sc)
      const weight = highlight.edgeWeights.get(link) || 0
      if (link.pair) incidentPairs.push({ curve: sc, weight })
      else {
        const star = [link.a, link.b].find(s => s.id === hoverId) ||
          [link.a, link.b].find(s => highlight.selected.has(s.id) || s.id === selection.primaryId) || link.a
        const color = palette.kinds?.[star.kind] || palette.text
        const key = `${color}|${weight}`
        let group = incidentEdges.get(key)
        if (!group) incidentEdges.set(key, group = { color, weight, curves: [] })
        group.curves.push(sc)
      }
    } else {
      stats.localEdges++
      if (banded) {
        const gone = fadeEdges.get(link.key)
        bandFor(gone ? gone.v : 1)[link.pair ? 'pair' : 'rel'].push(sc)
      } else (link.pair ? grayEdges : focusEdges).push(sc)
    }
    if (!link.pair && (incident || layout.showLabels && zoom >= .52) && link.edge.rel && relationLabels.length < LIMITS.relationLabels * 3) {
      const p = cubicAt(sc, .5)
      if (p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height) relationLabels.push({ ...p, label: shortText(state.translate?.(link.edge.rel) || link.edge.rel, 18), incident })
    }
  }
  const seenEdges = new Set()
  // Prioritize real relationships over grey pairs when the incident budget fills.
  for (const pair of [false, true]) {
    for (const link of highlight.incident) {
      if (stats.incidentEdges >= LIMITS.incidentEdges) break
      if (link.pair === pair) visitEdge(link, true)
    }
  }
  if (focus && zoom >= .19) {
    const visit = link => {
      visited.localEdges++
      if (!seenEdges.has(link)) { seenEdges.add(link); visitEdge(link, false) }
      return stats.localEdges < LIMITS.localEdges && visited.localEdges < SCAN.localEdges
    }
    // The moved star's old bucket is stale during a drag; visit its own edges
    // first to account for that without rebuilding indices per pointermove.
    if (movingStar) for (const list of [layout.adjacency.get(movingStar.id), layout.pairAdjacency.get(movingStar.id)]) {
      for (const link of list || []) {
        if (link.a.group === focus && link.b.group === focus && !visit(link)) break
      }
      if (stats.localEdges >= LIMITS.localEdges || visited.localEdges >= SCAN.localEdges) break
    }
    const edgeView = (effects.unfold ?? 1) < 1 ? { x0: Math.min(view.x0, focus.x - LOCAL_LIMIT), y0: Math.min(view.y0, focus.y - LOCAL_LIMIT), x1: Math.max(view.x1, focus.x + LOCAL_LIMIT), y1: Math.max(view.y1, focus.y + LOCAL_LIMIT) } : { x0: view.x0 - 12 / zoom, y0: view.y0 - 12 / zoom, x1: view.x1 + 12 / zoom, y1: view.y1 + 12 / zoom }
    if (stats.localEdges < LIMITS.localEdges && visited.localEdges < SCAN.localEdges) focus.edgeGrid.scan(edgeView.x0, edgeView.y0, edgeView.x1, edgeView.y1, visit)
    for (const link of focus.longEdges) {
      if (stats.localEdges >= LIMITS.localEdges || visited.localEdges >= SCAN.localEdges) break
      visit(link)
    }
  }
  const strokeCurves = (curves, color, alpha, weight) => {
    if (!curves.length) return
    ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = weight; ctx.beginPath()
    for (const c of curves) pathCurve(ctx, c, effects.unfold == null ? 1 : effects.unfold)
    ctx.stroke()
  }
  const pairInk = palette.dark ? .07 : .11
  const strokeRadial = (curves, color, scale, weight) => {
    if (!curves.length) return
    if (!spotPos || spotStrength <= 0) { strokeCurves(curves, color, scale, weight); return }
    const buckets = new Map()
    for (const c of curves) {
      const mid = cubicAt(c, .5)
      const level = Math.max(.38, Math.round(radialFactor(mid.x, mid.y) * 4) / 4)
      let list = buckets.get(level)
      if (!list) buckets.set(level, list = [])
      list.push(c)
    }
    for (const [level, list] of buckets) strokeCurves(list, color, scale * level, weight)
  }
  if (!banded) {
    strokeRadial(grayEdges, palette.gray, pairInk * edgeBase, .7)
    strokeRadial(focusEdges, palette.edge, edgeBase, 1.5)
    if ((effects.unfold ?? 1) > .8 && focusEdges.length) {
      const arrows = () => {
        if (!spotPos || spotStrength <= 0) {
          ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase; ctx.lineWidth = 1.2; ctx.beginPath()
          for (const c of focusEdges) pathArrow(ctx, c)
          ctx.stroke()
          return
        }
        const buckets = new Map()
        for (const c of focusEdges) {
          const mid = cubicAt(c, .5)
          const level = Math.max(.38, Math.round(radialFactor(mid.x, mid.y) * 4) / 4)
          let list = buckets.get(level)
          if (!list) buckets.set(level, list = [])
          list.push(c)
        }
        for (const [level, list] of buckets) {
          ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase * level; ctx.lineWidth = 1.2; ctx.beginPath()
          for (const c of list) pathArrow(ctx, c)
          ctx.stroke()
        }
      }
      arrows()
    }
  } else {
    // One stroke call per alpha band keeps a 200-edge filter animation cheap.
    const bands = [...edgeBands.values()].sort((a, b) => b.v - a.v)
    for (const band of bands) {
      strokeRadial(band.pair, palette.gray, pairInk * edgeBase * band.v, .7)
      strokeRadial(band.rel, palette.edge, edgeBase * band.v, 1.5)
      if ((effects.unfold ?? 1) > .8 && band.v >= .8 && band.rel.length) {
        ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase * band.v; ctx.lineWidth = 1.2; ctx.beginPath()
        for (const c of band.rel) pathArrow(ctx, c)
        ctx.stroke()
      }
    }
    // A filtered-out edge keeps its last geometry long enough to dissolve. It is
    // drawn only here: out of edgeHits, out of the edge budgets, and unlabelled.
    let ghosts = 0
    for (const [key, fade] of fadeEdges) {
      if (ghosts >= 260) break
      if (layout.visibleKeys.has(key)) continue
      const link = layout.allByKey?.get(key)
      // Endpoints may already be invisible: an edge that leaves the filter
      // together with its star still has to dissolve, and its geometry is valid.
      if (!link) continue
      const sc = visualCurve(link, focus, view, effects)
      if (!overlaps(curveBounds(sc), { x0: 0, y0: 0, x1: width, y1: height }, 3)) continue
      ghosts++
      strokeCurves([sc], link.pair ? palette.gray : palette.edge,
        link.pair ? pairInk * edgeBase * fade.v : edgeBase * fade.v, link.pair ? .7 : 1.5)
    }
  }
  for (const { curve, weight } of incidentPairs) strokeCurves([curve], palette.gray, (palette.dark ? .07 : .11) * edgeBase * (1 - weight) + .46 * weight, .9)
  for (const { color, weight, curves } of incidentEdges.values()) {
    strokeCurves(curves, color, edgeBase * (1 - weight) + .9 * weight, 1.5 + .7 * weight)
    if ((effects.unfold ?? 1) > .8) {
      ctx.lineWidth = 1.2; ctx.beginPath()
      for (const c of curves) pathArrow(ctx, c)
      ctx.stroke()
    }
  }
  if (effects.flow != null && hoverId != null) {
    ctx.fillStyle = palette.text; ctx.globalAlpha = .75 * (1 - effects.flow * .5); ctx.beginPath()
    for (const c of flowCurves) { const p = cubicAt(c, effects.flow); ctx.moveTo(p.x + 1.8, p.y); ctx.arc(p.x, p.y, 1.8, 0, TAU) }
    ctx.fill()
  }

  const focusBins = new Set(), cores = new Map(), hitDots = []
  // Filtering keeps a star's identity, so its alpha survives the relayout that
  // visibleIds causes. Quantizing to twentieths keeps the core batch count flat.
  const starFade = id => {
    const row = fadeStars?.get(id)
    return row ? Math.round(row.v * 20) / 20 : 1
  }
  // Chart ink, not page ink: a paper chart needs translucent mineral cores, so the
  // theme owns the core opacity. A hand-built palette without one stays opaque.
  const coreInk = palette.coreAlpha ?? 1
  // Opaque slate, never a pre-faded rgba: the strength is supplied as an alpha below,
  // so baking 0.22 into the colour too would square it down to 0.033.
  const quietInk = palette.mute || (palette.dark ? '#a1a1aa' : '#64748b')
  const searching = highlight.semantic.size > 0
  const addStar = (star, priority = false) => {
    if (!star?.visible || drawn.has(star)) return
    const gain = starFade(star.id)
    if (gain <= 0) return
    const { x, y } = projectStar(star, focus, view, effects)
    if (x < -STAR_PAD || y < -STAR_PAD || x > width + STAR_PAD || y > height + STAR_PAD) return
    const isFocus = star.group === focus
    const selected = highlight.selected.has(star.id), semantic = highlight.semantic.has(star.id)
    const over = hoverWeights.get(star.id) || 0, neighbor = highlight.neighborWeights.get(star.id) || 0
    const hot = selected || semantic || over > 0 || neighbor > 0
    if (!isFocus && (!hot || !outerFitsStar(frame, star, x, y, 8))) return
    const key = isFocus ? 'localStars' : 'outerStars'
    if (stats[key] >= LIMITS[key]) return
    const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
    // A crowded galaxy keeps its arms by shrinking every mark instead of hiding
    // them; a sparse one stays byte-identical to the fixed 3.5/4.25/6.25 set.
    const density = star.group.densityScale || 1
    const crowding = clamp((1 - density) / .4, 0, 1)
    const base = (hub ? 6.25 : star.degree ? 4.25 : 3.5) * (isFocus ? 1 : .72) *
      (1 + .12 * over) * (gain === 1 ? 1 : .7 + .3 * gain)
    // The spec's dense-galaxy band bottoms out at 1.8px; the formula alone would
    // take a 3.5px dot to 1.6px, which stops reading as a star at all.
    const r = density < 1 ? Math.max(1.8, base * density) : base
    if (zoom < .55 && !hot && !priority) {
      const bin = `${Math.floor(x / 4)},${Math.floor(y / 4)}`
      if (focusBins.has(bin)) return
      focusBins.add(bin)
    }
    drawn.add(star); stats[key]++
    const active = selected ? 1 : over
    const emphasis = Math.max(active, neighbor, semantic ? 1 : 0)
    // Hundreds of overlapping dots at full ink read as a smudge; damping only the
    // non-hub marks keeps the individual grains legible. Sparse galaxies see 1.
    const ink = hub ? 1 : 1 - .32 * crowding
    // A search that matched something dims everything it did not, so the hits are
    // the only saturated marks left on the chart.
    // The spec's unmatched ink is slate at 0.22 alpha. Base ink is .94, so the hush
    // factor is that ratio: the colour carries no alpha of its own (squaring it made
    // the ring 0.033), and hover dimming is already carried by `attenuation`.
    const hush = searching && !semantic && !hot
    const quiet = hush
    const rad = radialFactor(x, y)
    const baseAlpha = (.94 * rad + (1 - .94 * rad) * emphasis) * gain * ink * (hush ? .22 / .94 : 1)
    const alpha = Math.abs(baseAlpha - .94) < .005 ? .94 : Math.round(baseAlpha * 25) / 25
    // A search hit is the one moment the chart is allowed saturated gem colour;
    // hovering a hit keeps it. Everything else stays mineral ink.
    const gem = (over > 0 || semantic) && palette.gems?.[star.kind]
    const color = quiet ? quietInk : gem || palette.kinds?.[star.kind] || palette.text
    const style = `${color}|${alpha}|${active}|${neighbor}|${semantic}`
    let batch = batches.get(style)
    if (!batch) batches.set(style, batch = { color, alpha, active, semantic, neighbor, dots: [] })
    const entry = { x, y, r, needle: hub && isFocus && zoom >= .43, specular: hub && isFocus,
      semantic, quiet, gem: palette.gems?.[star.kind] || palette.kinds?.[star.kind] || palette.text }
    batch.dots.push(entry)
    if (semantic) hitDots.push(entry)
    let core = cores.get(alpha)
    if (!core) cores.set(alpha, core = [])
    core.push(entry)
    // A highlighted cross-group endpoint stays individually actionable.
    points.add({ x, y, r, id: star.id, isFocus }, x, y)
  }
  addStar(movingStar, true)
  addStar(layout.byId.get(hoverId), true)
  addStar(layout.byId.get(selection.primaryId), true)
  for (const ids of [highlight.selected, highlight.semantic, highlight.neighbors]) {
    let kept = 0
    for (const id of ids) {
      addStar(layout.byId.get(id), true)
      if (++kept >= 256) break
    }
  }
  const pad = STAR_PAD / zoom
  const visitStars = (grid, key, accept) => {
    const expanding = focus && (effects.unfold ?? 1) < 1
    grid.scan(expanding ? Math.min(view.x0 - pad, focus.x - LOCAL_LIMIT) : view.x0 - pad,
      expanding ? Math.min(view.y0 - pad, focus.y - LOCAL_LIMIT) : view.y0 - pad,
      expanding ? Math.max(view.x1 + pad, focus.x + LOCAL_LIMIT) : view.x1 + pad,
      expanding ? Math.max(view.y1 + pad, focus.y + LOCAL_LIMIT) : view.y1 + pad, star => {
      visited[key]++
      if (accept(star)) addStar(star)
      return stats[key] < LIMITS[key] && visited[key] < SCAN[key]
    })
  }
  if (focus) visitStars(focus.starGrid, 'localStars', () => true)
  drawOuterStars(ctx, layout, frame, focus, palette)
  if (ctx.drawImage) {
    for (const { color, alpha, active, semantic, dots } of batches.values()) {
      const halo = microHalo(ctx, color)
      if (!halo) continue
      // Paper wants a faint translucent aura (the spec's 0.14 once a settled star's
      // .94 alpha is applied), the dark theme keeps its tighter 0.10; lit stars add
      // a third of that on top.
      ctx.globalAlpha = alpha * ((palette.dark ? .10 : .15) + .03 * Math.max(active, semantic ? 1 : 0))
      for (const { x, y, r } of dots) {
        const reach = Math.min(2.2 * r, r + 2.4)
        ctx.drawImage(halo, x - reach, y - reach, reach * 2, reach * 2)
        stats.halos++
      }
    }
  }
  // The theme owns the core ink; the fallbacks only serve hand-built palettes, so
  // light mode falls back to the mineral slate rather than the forbidden ink black.
  const coreColor = palette.core || palette.text || (palette.dark ? '#f4f4f5' : '#475569')
  const specular = palette.specular || 'rgba(255, 255, 255, .85)'
  for (const [alpha, dots] of cores) {
    if (!dots.some(dot => dot.needle)) continue
    ctx.strokeStyle = coreColor; ctx.lineWidth = 1; ctx.globalAlpha = alpha * .48; ctx.beginPath()
    for (const { x, y, r, needle } of dots) {
      if (!needle) continue
      ctx.moveTo(x - r - 2.7, y); ctx.lineTo(x + r + 2.7, y)
      ctx.moveTo(x, y - r - 3.6); ctx.lineTo(x, y + r + 3.6)
    }
    ctx.stroke()
  }
  for (const { color, alpha, active, semantic, neighbor, dots } of batches.values()) {
    const weight = 1.6
    const offset = weight * .5 + (semantic ? .26 : 0)
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = weight
    ctx.globalAlpha = alpha * (.54 + .46 * Math.max(active, semantic ? .87 : 0, neighbor * .37))
    ctx.beginPath()
    for (const { x, y, r } of dots) {
      const ring = r + offset
      ctx.moveTo(x + ring, y); ctx.arc(x, y, ring, 0, Math.PI * 2)
    }
    ctx.stroke()
  }
  // A search result breathes once and then holds still: the ring is a cue, not a
  // loop, so a satisfied search still lets the renderer sleep. It carries the hit's
  // own gemstone so the pulse reads as the result lighting up, not as a second mark.
  if (effects.breathe > 0 && hitDots.length) {
    const grow = 2.4 + 3.2 * effects.breathe
    const pulses = new Map()
    for (const dot of hitDots) {
      let rows = pulses.get(dot.gem)
      if (!rows) pulses.set(dot.gem, rows = [])
      rows.push(dot)
    }
    ctx.lineWidth = 1.6; ctx.globalAlpha = .9 * effects.breathe
    for (const [color, dots] of pulses) {
      ctx.strokeStyle = color; ctx.beginPath()
      for (const { x, y, r } of dots) { ctx.moveTo(x + r + grow, y); ctx.arc(x, y, r + grow, 0, Math.PI * 2) }
      ctx.stroke()
    }
  }
  // Translucent mineral cores, not opaque discs: the paper shows through, which is
  // what makes a chart mark read as a crystal instead of a black dot.
  ctx.fillStyle = coreColor
  for (const [alpha, dots] of cores) {
    ctx.globalAlpha = alpha * coreInk; ctx.beginPath()
    for (const { x, y, r } of dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2) }
    ctx.fill()
  }
  // One tiny specular bead per hub sells the glass-bead read at every zoom.
  for (const [alpha, dots] of cores) {
    if (!dots.some(dot => dot.specular)) continue
    ctx.fillStyle = specular; ctx.globalAlpha = alpha * .9; ctx.beginPath()
    for (const { x, y, r, specular: bead } of dots) {
      if (!bead) continue
      const q = Math.max(1.1, r * .3), cx = x - r * .3, cy = y - r * .34
      ctx.moveTo(cx + q, cy); ctx.arc(cx, cy, q, 0, Math.PI * 2)
    }
    ctx.fill()
  }
  drawReticle(ctx, state.reticle, palette)
  // A star the filter just dropped still has a position and a last alpha, so it
  // dissolves in place instead of vanishing. Ghosts are paint-only: no halo, no
  // needle, no stats, and no hit point, so budgets and picking stay unchanged.
  if (fadeStars?.size) {
    const rings = new Map(), discs = new Map()
    for (const [id, fade] of fadeStars) {
      const star = layout.byId.get(id)
      if (!star || star.visible) continue
      const gain = Math.round(fade.v * 20) / 20
      if (gain <= 0) continue
      const { x, y } = projectStar(star, focus, view, effects)
      if (x < -STAR_PAD || y < -STAR_PAD || x > width + STAR_PAD || y > height + STAR_PAD) continue
      const isFocus = star.group === focus
      if (!isFocus && !outerFitsStar(frame, star, x, y, 8)) continue
      const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
      // A ghost keeps the size and ink it had while visible; otherwise dropping a
      // filter would pop a 1.8px micro-star back to 3.5px and brighten it on the way out.
      // The same gain term that sizes a fading star above shrinks it here, so the
      // dissolve reads as the mark contracting instead of a flat alpha drop.
      const density = star.group.densityScale || 1
      const crowding = clamp((1 - density) / .4, 0, 1)
      const ink = (hub || star.group !== focus) ? 1 : 1 - .32 * crowding
      const base = (hub ? 6.25 : star.degree ? 4.25 : 3.5) * (isFocus ? 1 : .72) * (.7 + .3 * gain)
      const r = density < 1 ? Math.max(1.8, base * density) : base
      const color = palette.kinds?.[star.kind] || palette.text
      const key = `${color}|${gain}|${ink}`
      let ring = rings.get(key)
      if (!ring) rings.set(key, ring = { color, gain, ink, dots: [] })
      ring.dots.push({ x, y, r })
      const discKey = `${gain}|${ink}`
      let disc = discs.get(discKey)
      if (!disc) discs.set(discKey, disc = { gain, ink, dots: [] })
      disc.dots.push({ x, y, r })
    }
    for (const { color, gain, ink, dots } of rings.values()) {
      // Keep fillStyle on the ring colour as well: the ring pass paints nothing but
      // strokes, and a stale core fillStyle here would mislabel these arcs as cores.
      ctx.strokeStyle = color; ctx.fillStyle = color
      ctx.lineWidth = 1.6; ctx.globalAlpha = gain * .54 * ink; ctx.beginPath()
      for (const { x, y, r } of dots) { ctx.moveTo(x + r + .8, y); ctx.arc(x, y, r + .8, 0, Math.PI * 2) }
      ctx.stroke()
    }
    ctx.fillStyle = coreColor
    for (const { gain, ink, dots } of discs.values()) {
      ctx.globalAlpha = gain * coreInk * ink; ctx.beginPath()
      for (const { x, y, r } of dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2) }
      ctx.fill()
    }
  }
  const paintLabel = (text, center, y, color, alpha, region = screen) => {
    const w = ctx.measureText(text).width
    const x = center - w * .5
    const bounds = { x0: x - 4, y0: y - 8, x1: x + w + 4, y1: y + 8 }
    if (!containsBounds(region, bounds)) return null
    let collides = false
    labelGrid.scan(bounds.x0, bounds.y0, bounds.x1, bounds.y1, other => {
      if (!overlaps(bounds, other)) return
      collides = true; return false
    })
    if (collides) return null
    labelGrid.add(bounds, bounds.x0, bounds.y0, bounds.x1, bounds.y1)
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.globalAlpha = alpha
    ctx.fillText(text, x, y)
    return bounds
  }
  groupLabels.sort((a, b) => Number(b.isFocus) - Number(a.isFocus) || Number(b.bright) - Number(a.bright) || Math.hypot(a.x - width / 2, a.y - height / 2) - Math.hypot(b.x - width / 2, b.y - height / 2))
  const paintGroup = g => {
    ctx.font = g.isFocus ? '500 13px system-ui, sans-serif' : OUTER_FONT
    const title = g.isFocus ? g.group.label : g.title
    const opacity = g.isFocus ? .79 : g.bright ? .96 : .76
    const bounds = paintLabel(title, g.x, g.y, g.isFocus || g.bright ? palette.text : palette.muted, opacity, g.isFocus ? screen : frame.outerSafe)
    if (!bounds) return
    stats.groupLabels++
    if (!g.isFocus) galaxyHits.add({ group: g.group, labelBounds: bounds }, bounds.x0, bounds.y0, bounds.x1, bounds.y1)
  }
  if (groupLabels[0]?.isFocus) paintGroup(groupLabels.shift())
  ctx.font = '500 11px system-ui, sans-serif'
  for (const p of relationLabels) {
    if (stats.relationLabels >= LIMITS.relationLabels) break
    if (paintLabel(p.label, p.x, p.y, p.incident ? palette.text : palette.muted, p.incident ? .98 : .62 * Math.max(.42, 1 - .58 * focusDim))) stats.relationLabels++
  }
  for (const g of groupLabels) { if (stats.groupLabels >= LIMITS.groupLabels) break; paintGroup(g) }
  if (box) {
    ctx.globalAlpha = .13; ctx.fillStyle = palette.accent; ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
    ctx.globalAlpha = .87; ctx.lineWidth = 1; ctx.strokeStyle = palette.accent; ctx.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
  }
  ctx.restore()
  return frame
}

function pickStar(frame, x, y, { focusOnly = false, radius = 0 } = {}) {
  let best = null, distance = Infinity
  const reach = radius > 0 ? Math.max(radius, 7) : 9
  frame?.points.scan(x - reach, y - reach, x + reach, y + reach, p => {
    if (focusOnly && !p.isFocus) return
    const d = (p.x - x) ** 2 + (p.y - y) ** 2
    const limit = radius > 0 ? Math.max(radius, p.r + 4) : Math.max(7, p.r + 3)
    if (d > limit ** 2) return
    if (d < distance || d === distance && compare(p.id, best.id) < 0) { best = p; distance = d }
  })
  return best?.id ?? null
}

function nearestFocusStar(frame, x, y, maxR = MAGNET_PULL_R) {
  let best = null, bestDist = Infinity
  frame?.points.scan(x - maxR, y - maxR, x + maxR, y + maxR, p => {
    if (!p.isFocus) return
    const d = Math.hypot(p.x - x, p.y - y)
    if (d > maxR) return
    if (d < bestDist) { best = p; bestDist = d }
  })
  return best
}

function pickGroup(frame, x, y) {
  if (!frame || !containsPoint(frame.outerSafe, x, y)) return null
  let best = null, distance = Infinity
  frame.galaxyHits.scan(x, y, x, y, g => {
    if (g.labelBounds) {
      if (containsPoint(g.labelBounds, x, y)) { best = g; return false }
      return
    }
    const d = ((g.x - x) ** 2 + (g.y - y) ** 2) / g.hitR ** 2
    if (d < 1 && d < distance) { best = g; distance = d }
  })
  return best?.group.id ?? null
}

function pickEdge(frame, x, y) {
  let best = null, distance = 5 ** 2
  frame?.edgeHits.scan(x - 5, y - 5, x + 5, y + 5, s => {
    const dx = s.bx - s.ax, dy = s.by - s.ay
    const t = clamp(((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy || 1), 0, 1)
    const d = (x - s.ax - t * dx) ** 2 + (y - s.ay - t * dy) ** 2
    if (d < distance) { best = s.edge; distance = d }
  })
  return best
}

function boxIds(layout, frame, box, focusId) {
  if (!frame || box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4) return []
  // Range selection uses true in-view centers even if LOD hid an individual dot.
  const { width, height } = frame.view
  const left = Math.max(0, box.x0), top = Math.max(0, box.y0)
  const right = Math.min(width, box.x1), bottom = Math.min(height, box.y1)
  const ids = [], focus = layout.byGroup.get(focusId)
  // Selection is infrequent; inspect actual centers, including stars hidden by
  // drawing LOD and stars currently following an entry/exit spiral.
  for (const star of focus?.stars || []) {
    if (!star.visible) continue
    const { x, y } = projectStar(star, focus, frame.view, frame.effects)
    if (x >= left && x <= right && y >= top && y <= bottom) ids.push(star.id)
  }
  return ids.sort(compare)
}

function createGraphCanvas(canvas, options) {
  const { onSelect, onSelectEdge, onFocusGroup, onMove, onHover, onHoverAnchor } = options
  const ctx = canvas.getContext('2d', { alpha: true })
  if (!ctx) throw new Error('Canvas2D context is unavailable')
  const win = canvas.ownerDocument?.defaultView || globalThis
  let palette = options.palette, layout = buildLayout(), selection = EMPTY, focusId = null, hoverId = null, hoverGroupId = null, hoverAnchor = null
  let scene = EMPTY, frame = null, width = 0, height = 0, dpr = 1, hudInsets = OUTER_SAFE
  let camera = { x: 0, y: 0, zoom: 1 }, targetCamera = camera, cameraTime = null
  let wheelTarget = false, depthOpen = true, request = null, disposed = false, suspended = false
  let drag = null, box = null, lastPoint = null, externalFocusId, ready = false
  let resolveHover = false, media = null, dim = 0, hoverTime = null
  let pointerPos = null, spot = 0, spotPos = null
  let reticle = { x: 0, y: 0, r: 10, alpha: 0, locked: 0, color: null }
  const hoverWeights = new Map()
  let pendingFocusIds = null
  let unfold = 1, depthAnimation = null, dialFlight = null, dialAngle = 0
  let pointerTime = -Infinity
  const gridHost = canvas.closest?.('.ems-workspace') || canvas.closest?.('.em-atlas')
  let gridOrigin = null
  // Filtering never deletes what it can still dissolve: both maps hold only rows
  // that are between two alphas, so a settled scene costs nothing and sleeps.
  const fadeStars = new Map(), fadeEdges = new Map()
  const lastStars = new Set(), lastEdges = new Set()
  let fadeSeeded = false, fadeAnimating = false, fadeTime = null, breatheTime = null
  const gridOffset = (x, y) => {
    gridHost?.style?.setProperty('--ems-grid-x', `${x}px`)
    gridHost?.style?.setProperty('--ems-grid-y', `${y}px`)
  }
  const motion = win.matchMedia?.(REDUCED_MOTION)
  let reducedMotion = !!motion?.matches

  const invalidate = () => {
    if (!disposed && !suspended && request === null) request = win.requestAnimationFrame(tick)
  }
  // The first preview floats over the right side. Bias the home pose before hover,
  // but leave enough room for the focal galaxy to the left of the dial.
  const previewBias = w => options.reservePreview && w > 716 ? Math.min(120, w * .075) : 0
  const fit = group => {
    if (!group) return { x: 0, y: 0, zoom: 1 }
    const w = width || 800, h = height || 580
    const safe = outerSafeBounds(w, h, hudInsets), geometry = group.focusGeometry
    const room = Math.max(24, safe.x1 - safe.x0)
    const zoom = clamp(Math.min((h * FOCUS_DIAMETER - 8) / geometry.diameter,
      (room - 12) / Math.max(20, geometry.spanX)), MIN_ZOOM, MAX_ZOOM)
    const bias = Math.min(previewBias(w), Math.max(0, (w - geometry.spanX * zoom) / 2 - 24))
    const x = group.x + geometry.x + bias / zoom, y = group.y + geometry.y
    // Prefer one real neighbor when it can fit by moving the camera slightly,
    // never by shrinking the focal galaxy or relocating the neighbor's screen point.
    let best = null
    const shiftX = Math.min(w * .14, Math.max(0, (w - zoom * geometry.spanX) * .5 - 20))
    const shiftY = h * .07
    const previousFont = ctx.font
    ctx.font = OUTER_FONT
    for (const other of layout.groups) {
      if (other === group || !other.visibleCount) continue
      const px = w * .5 + (other.x - x) * zoom, py = h * .5 + (other.y - y) * zoom
      if (!containsPoint(safe, px, py, -Math.max(shiftX, shiftY))) continue
      const { bounds } = outerCloudGeometry(ctx, other, px, py, zoom)
      const dx = clamp(0, bounds.x1 - safe.x1, bounds.x0 - safe.x0)
      const dy = clamp(0, bounds.y1 - safe.y1, bounds.y0 - safe.y0)
      if (Math.abs(dx) > shiftX || Math.abs(dy) > shiftY || !containsBounds(safe, {
        x0: bounds.x0 - dx, y0: bounds.y0 - dy, x1: bounds.x1 - dx, y1: bounds.y1 - dy,
      })) continue
      if (bias && Math.abs(dx) > bias * .22) continue
      const cost = Math.hypot(dx, dy)
      if (!best || cost < best.cost) best = { dx, dy, cost }
      if (!cost) break
    }
    ctx.font = previousFont
    return { x: x + (best?.dx || 0) / zoom, y: y + (best?.dy || 0) / zoom, zoom }
  }
  const moving = () => camera !== targetCamera
  const snapCamera = (to = targetCamera) => {
    camera = targetCamera = to
    cameraTime = null; wheelTarget = false
  }
  const aimCamera = to => {
    if (reducedMotion) snapCamera(to)
    else {
      if (!moving()) cameraTime = win.performance?.now() ?? null
      targetCamera = to
    }
    invalidate()
  }
  // Keep the unoccluded pose separate. Panel changes always reframe from it,
  // so swaps, interrupted closes and repeated hovers cannot accumulate drift.
  let panel = null, basePose = null
  function avoidPanels() {
    if (!basePose || !panel || !width || !height || drag) return
    const { right, bottom, ids } = panel
    const group = layout.byGroup.get(focusId)
    const stars = ids.map(id => layout.byId.get(id)).filter(s => s?.visible)
    const xs = stars.map(s => projectX(s, group)), ys = stars.map(s => projectY(s, group))
    const x0 = Math.min(90, width * .1), x1 = Math.max(x0 + 40, width - right - 20)
    const y0 = hudInsets.top + 10, y1 = Math.max(y0 + 40, height - Math.max(hudInsets.bottom, bottom) - 12)
    const extent = values => values.length ? Math.max(...values) - Math.min(...values) : 0
    const zoom = Math.max(MIN_ZOOM, Math.min(basePose.zoom,
      (x1 - x0) / Math.max(1, extent(xs)), (y1 - y0) / Math.max(1, extent(ys))))
    const axis = (values, center, preferred, low, high, size) => {
      const position = center + (size / 2 - preferred) / zoom
      return values.length ? clamp(position, Math.max(...values) - (high - size / 2) / zoom,
        Math.min(...values) + (size / 2 - low) / zoom) : position
    }
    const shift = right ? Math.max(0, right / 2 - previewBias(width)) : 0
    const x = axis(xs, basePose.x, width / 2 - shift, x0, x1, width)
    const y = axis(ys, basePose.y, bottom ? (y0 + y1) / 2 : height / 2, y0, y1, height)
    if (x === targetCamera.x && y === targetCamera.y && zoom === targetCamera.zoom) return
    resolveHover = false
    aimCamera({ zoom, x, y })
  }
  const fly = to => {
    wheelTarget = false
    updateHover(null); updateGroupHover(null)
    resolveHover = false
    if (panel) { basePose = to; avoidPanels() } else aimCamera(to)
  }
  function applyFocusIds(ids) {
    if (disposed) return
    const stars = [...ids].map(id => layout.byId.get(id)).filter(s => s?.visible)
    if (!stars.length) return
    const group = stars[0].group
    if (group.id !== focusId) { focusId = group.id; updateHover(null) }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const satellites = new Set()
    const include = (x, y, r = 0) => {
      x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r)
    }
    for (const star of stars) {
      include(projectX(star, group), projectY(star, group))
      if (star.group !== group) satellites.add(star.group)
    }
    const zoom = clamp(Math.min(width * .76 / Math.max(40, x1 - x0), height * .76 / Math.max(40, y1 - y0)), .035, stars.length === 1 ? 2.45 : 3.15)
    const target = { x: (x0 + x1) * .5, y: (y0 + y1) * .5, zoom }
    // A hit must land where it can be seen: with a wrapping command bar or dock
    // the canvas center can sit under the HUD. Nudge the camera just enough to
    // bring the framed hits into the safe band, never more than needed.
    const safeArea = outerSafeBounds(width, height, hudInsets)
    const halfW = Math.max(20, x1 - x0) * .5 * zoom, halfH = Math.max(20, y1 - y0) * .5 * zoom
    const axis = (lo, hi, half, size) => half * 2 >= hi - lo ? (lo + hi) * .5
      : clamp(size * .5, lo + half, hi - half)
    const shiftX = axis(safeArea.x0, safeArea.x1, halfW, width - 2 * previewBias(width)) - width * .5
    const shiftY = axis(safeArea.y0, safeArea.y1, halfH, height) - height * .5
    // Screen = (world - camera) * zoom + size / 2, so moving the marks by `shift`
    // means moving the camera the other way.
    if (shiftX || shiftY) { target.x -= shiftX / zoom; target.y -= shiftY / zoom }
    if (satellites.size) {
      // A hit in an outer group only paints if its whole cloud and label fit.
      // Frame the cloud footprints and text gutters, not just the hit centers.
      const safe = outerSafeBounds(width, height, hudInsets)
      const previousFont = ctx.font
      ctx.font = OUTER_FONT
      let pad = 18
      for (const other of satellites) {
        include(other.x, other.y, (other.extent || other.radius) * OUTER_SCALE * 1.1)
        pad = Math.max(pad, ctx.measureText(outerTitle(other)).width * .5 + 5)
      }
      ctx.font = previousFont
      const usable = { x0: safe.x0 + pad, x1: safe.x1 - pad, y0: safe.y0 + 18, y1: safe.y1 - 32 }
      const safeZoom = Math.min(zoom, (usable.x1 - usable.x0) / Math.max(40, x1 - x0),
        (usable.y1 - usable.y0) / Math.max(40, y1 - y0))
      if (safeZoom >= .035) {
        target.x = (x0 + x1) * .5 + (width - usable.x0 - usable.x1) * .5 / safeZoom
        target.y = (y0 + y1) * .5 + (height - usable.y0 - usable.y1) * .5 / safeZoom
        target.zoom = safeZoom
      }
    }
    fly(target)
  }
  // The live astrolabe pose, used as the take-off point for a new flight so a
  // retarget mid-flight continues from the painted ring instead of jumping.
  const dialState = now => {
    if (!dialFlight) {
      const group = layout.byGroup.get(focusId)
      return { x: group?.x ?? 0, y: group?.y ?? 0, r: group?.extent || group?.radius || 0, angle: dialAngle }
    }
    const f = dialFlight
    const p = clamp((now - f.start) / f.duration, 0, 1), eased = easeUnfold(p)
    return { x: f.fromX + (f.toX - f.fromX) * eased, y: f.fromY + (f.toY - f.fromY) * eased,
      r: f.fromR + (f.toR - f.fromR) * eased, angle: f.fromAngle + (f.toAngle - f.fromAngle) * eased }
  }
  const focusGroup = (id, notify = false) => {
    const group = layout.byGroup.get(id)
    if (!group || id === focusId) return
    const previous = layout.byGroup.get(focusId)
    if (previous && !reducedMotion) {
      const now = win.performance?.now() ?? 0
      const from = dialState(now)
      dialFlight = { fromX: from.x, fromY: from.y, fromR: from.r,
        toX: group.x, toY: group.y, toR: group.extent || group.radius || 0,
        fromAngle: from.angle, toAngle: from.angle + Math.PI / 6,
        start: now, duration: FLIGHT_MS }
    }
    focusId = id
    fly(fit(group))
    if (notify) onFocusGroup?.(id)
  }
  // Reconcile the fade maps with the membership of the layout that was just
  // built. Appearing rows grow from zero, disappearing rows shrink to zero, and
  // a row is dropped the moment it settles, so a still scene never animates.
  const syncFade = () => {
    const stars = fadeStars, edges = fadeEdges
    if (!fadeSeeded || reducedMotion) {
      stars.clear(); edges.clear()
      lastStars.clear(); lastEdges.clear()
      for (const star of layout.byId.values()) if (star.visible) lastStars.add(star.id)
      for (const link of layout.links) lastEdges.add(link.key)
      fadeSeeded = true; fadeAnimating = false; fadeTime = null
      return
    }
    for (const star of layout.byId.values()) {
      const row = stars.get(star.id)
      if (star.visible) { if (!row && !lastStars.has(star.id)) stars.set(star.id, { v: 0, goal: 1 }); else if (row) row.goal = 1 }
      else if (row) row.goal = 0
      else if (lastStars.has(star.id)) stars.set(star.id, { v: 1, goal: 0 })
    }
    lastStars.clear()
    for (const star of layout.byId.values()) if (star.visible) lastStars.add(star.id)
    for (const link of layout.links) {
      const row = edges.get(link.key)
      if (row) row.goal = 1
      else if (!lastEdges.has(link.key)) edges.set(link.key, { v: 0, goal: 1 })
    }
    for (const link of layout.allLinks) {
      if (layout.visibleKeys.has(link.key) || edges.has(link.key)) continue
      if (lastEdges.has(link.key)) edges.set(link.key, { v: 1, goal: 0 })
    }
    lastEdges.clear()
    for (const link of layout.links) lastEdges.add(link.key)
    for (const [id, row] of stars) {
      if (!layout.byId.has(id)) stars.delete(id)
      else if (row.goal === 1 && row.v >= 1) stars.delete(id)
    }
    for (const [key, row] of edges) {
      if (!layout.allByKey.has(key) && !layout.visibleKeys.has(key)) edges.delete(key)
      else if (row.goal === 1 && row.v >= 1) edges.delete(key)
    }
    fadeAnimating = stars.size > 0 || edges.size > 0
    if (fadeAnimating) fadeTime = win.performance?.now() ?? 0
  }
  const publishHoverAnchor = () => {
    if (!onHoverAnchor) return
    const star = hoverId == null ? null : layout.byId.get(hoverId), focus = layout.byGroup.get(focusId)
    let next = null
    // A preview card is a claim about one event, so only the magnified galaxy may
    // make it. A dot in a satellite cloud still highlights, but never previews.
    if (star?.visible && star.group === focus && !drag && !moving() && depthOpen && width && height) {
      const { x, y } = projectStar(star, focus, frame?.view || viewFor(camera, width, height), frame?.effects)
      if (x >= 0 && x <= width && y >= 0 && y <= height) next = { id: star.id, x, y }
    }
    if (next?.id === hoverAnchor?.id && next?.x === hoverAnchor?.x && next?.y === hoverAnchor?.y) return
    hoverAnchor = next
    onHoverAnchor(next)
  }
  const updateHover = id => {
    if (hoverId === id) return false
    hoverId = id
    if (hoverTime == null) hoverTime = win.performance?.now() ?? null
    if (id != null && !hoverWeights.has(id)) hoverWeights.set(id, 0)
    onHover?.(id); publishHoverAnchor(); invalidate()
    return true
  }
  const updateGroupHover = id => {
    if (hoverGroupId === id) return
    hoverGroupId = id; invalidate()
  }
  const cursor = value => { if (canvas.style.cursor !== value) canvas.style.cursor = value }
  const refreshHover = () => {
    if (drag || !lastPoint) return
    const { x, y } = lastPoint
    // Hover identity is focus-only: a satellite dot may brighten its galaxy, but
    // it must not hijack the preview card or the selection cursor.
    let id = pickStar(frame, x, y, { focusOnly: true, radius: SNAP_PICK_R })
    if (hoverId != null && id !== hoverId) {
      const locked = nearestFocusStar(frame, x, y, SNAP_PICK_HYSTERESIS)
      if (locked && (id == null || locked.id === hoverId)) id = hoverId
      else if (id != null) {
        const view = frame?.view || viewFor(camera, width, height)
        const curStar = layout.byId.get(hoverId), nextStar = layout.byId.get(id)
        if (curStar?.visible && nextStar?.visible) {
          const curPt = projectStar(curStar, layout.byGroup.get(focusId), view, frame?.effects)
          const nextPt = projectStar(nextStar, layout.byGroup.get(focusId), view, frame?.effects)
          const curD = Math.hypot(curPt.x - x, curPt.y - y), nextD = Math.hypot(nextPt.x - x, nextPt.y - y)
          if (curD <= SNAP_PICK_HYSTERESIS && curD <= nextD + 2) id = hoverId
        }
      }
    }
    // Keep an arc picked while crossing from its hovered source. Requiring the
    // arc to have been incident to that source prevents stale unrelated picks.
    const edge = id == null && onSelectEdge ? pickEdge(frame, x, y) : null
    const group = id == null && !edge ? pickGroup(frame, x, y) : null
    updateHover(id ?? (edge && (edge.src === hoverId || edge.dst === hoverId) ? hoverId : null))
    updateGroupHover(group)
    cursor(id != null || group != null || edge ? 'pointer' : 'default')
  }
  function updateMotion() {
    reducedMotion = !!motion.matches
    if (reducedMotion) {
      snapCamera(); unfold = depthOpen ? 1 : 0; depthAnimation = null; dialFlight = null
      pointerTime = -Infinity
      // Motion is off, so every pending crossfade resolves at once.
      fadeStars.clear(); fadeEdges.clear(); fadeSeeded = false; fadeAnimating = false; fadeTime = null
    }
    invalidate()
  }
  function tick(now) {
    request = null
    if (disposed || !width || !height) return
    if (depthAnimation) {
      const p = clamp((now - depthAnimation.start) / depthAnimation.duration, 0, 1)
      unfold = depthAnimation.from + (depthAnimation.to - depthAnimation.from) * easeUnfold(p)
      if (p === 1) { unfold = depthAnimation.to; depthAnimation = null }
    }
    let dial = { angle: dialAngle }, pulse = 1
    if (dialFlight) {
      const f = dialFlight
      const p = clamp((now - f.start) / f.duration, 0, 1), eased = easeUnfold(p)
      dial = { x: f.fromX + (f.toX - f.fromX) * eased, y: f.fromY + (f.toY - f.fromY) * eased,
        r: f.fromR + (f.toR - f.fromR) * eased, angle: f.fromAngle + (f.toAngle - f.fromAngle) * eased, scale: 1 }
      pulse = 1 + .035 * Math.sin(Math.PI * p)
      if (p === 1) { dialAngle = f.toAngle; dialFlight = null }
    }
    const age = now - pointerTime
    if (moving()) {
      // Damp the screen transform, not the world-space center. Both endpoints
      // agree at the wheel anchor, so every interpolated frame agrees there too.
      const dt = Math.max(0, now - (cameraTime ?? now)) / 1000
      cameraTime = Math.max(cameraTime ?? now, now)
      const p = 1 - Math.exp(-dt * 14)
      const dz = targetCamera.zoom - camera.zoom
      const dx = targetCamera.x * targetCamera.zoom - camera.x * camera.zoom
      const dy = targetCamera.y * targetCamera.zoom - camera.y * camera.zoom
      const translation = Math.hypot(dx - camera.x * dz, dy - camera.y * dz)
      if (translation * (1 - p) < CAMERA_SNAP_PX && Math.abs(dz) * (1 - p) < CAMERA_SNAP_ZOOM) snapCamera()
      else if (p > 0) {
        const zoom = camera.zoom + dz * p
        camera = { x: (camera.x * camera.zoom + dx * p) / zoom, y: (camera.y * camera.zoom + dy * p) / zoom, zoom }
      }
    }
    const prevHoverTime = hoverTime
    const dt = Math.max(0, now - (prevHoverTime ?? (now - 16))) / 1000
    const factor = reducedMotion ? 1 : 1 - Math.exp(-dt * 16)
    let hoverAnimating = false
    const targetDim = Number(hoverId != null || selection.ids?.size > 0)
    dim += (targetDim - dim) * factor
    if (Math.abs(targetDim - dim) < .015) dim = targetDim
    else hoverAnimating = true
    for (const [id, value] of hoverWeights) {
      const goal = Number(id === hoverId)
      let next = value + (goal - value) * factor
      if (Math.abs(goal - next) < .015) next = goal
      else hoverAnimating = true
      if (!next && !goal) hoverWeights.delete(id)
      else hoverWeights.set(id, next)
    }
    const focusGroupNow = layout.byGroup.get(focusId)
    const hoverStar = hoverId != null ? layout.byId.get(hoverId) : null
    const hoverVisible = Boolean(hoverStar?.visible && hoverStar.group === focusGroupNow)
    const viewNow = viewFor(camera, width, height)
    const effectsNow = frame?.effects
    let targetSpot = 0, targetSpotPos = null
    let targetReticle = { x: 0, y: 0, r: 10, alpha: 0, locked: 0, color: null }
    if (hoverVisible) {
      const pt = projectStar(hoverStar, focusGroupNow, viewNow, effectsNow)
      const r = focusStarRadius(hoverStar) * (1 + .12 * (hoverWeights.get(hoverId) || 0)) + 1.6
      targetSpot = 1
      targetSpotPos = pt
      targetReticle = { x: pt.x, y: pt.y, r, alpha: 1, locked: 1, color: palette.gems?.[hoverStar.kind] || palette.accent || palette.text }
    } else if (!drag && depthOpen && pointerPos && frame) {
      const near = nearestFocusStar(frame, pointerPos.x, pointerPos.y, MAGNET_PULL_R)
      if (near) {
        const d = Math.hypot(near.x - pointerPos.x, near.y - pointerPos.y)
        const prox = clamp(1 - d / MAGNET_PULL_R, 0, 1)
        const pull = .45 * prox
        const sx = pointerPos.x + (near.x - pointerPos.x) * pull
        const sy = pointerPos.y + (near.y - pointerPos.y) * pull
        targetSpot = 1
        targetSpotPos = { x: sx, y: sy }
        const nearStar = layout.byId.get(near.id)
        targetReticle = {
          x: sx, y: sy,
          r: focusStarRadius(nearStar) + 2,
          alpha: .38 * prox, locked: 0,
          color: palette.accent || palette.text,
        }
      } else if (selection.primaryId != null) {
        const selStar = layout.byId.get(selection.primaryId)
        if (selStar?.visible && selStar.group === focusGroupNow) {
          targetSpot = 1
          targetSpotPos = projectStar(selStar, focusGroupNow, viewNow, effectsNow)
        }
      } else {
        targetSpot = 1
        targetSpotPos = pointerPos
      }
    } else if (!drag && selection.primaryId != null) {
      const selStar = layout.byId.get(selection.primaryId)
      if (selStar?.visible && selStar.group === focusGroupNow) {
        targetSpot = 1
        targetSpotPos = projectStar(selStar, focusGroupNow, viewNow, effectsNow)
      }
    }
    let spotAnimating = false
    spot += (targetSpot - spot) * factor
    if (Math.abs(targetSpot - spot) < .015) spot = targetSpot
    else spotAnimating = true
    if (targetSpotPos) {
      if (!spotPos) spotPos = { x: targetSpotPos.x, y: targetSpotPos.y }
      else {
        const pk = reducedMotion ? 1 : 1 - Math.exp(-dt * 22)
        spotPos.x += (targetSpotPos.x - spotPos.x) * pk
        spotPos.y += (targetSpotPos.y - spotPos.y) * pk
        if (Math.hypot(targetSpotPos.x - spotPos.x, targetSpotPos.y - spotPos.y) < .25) {
          spotPos.x = targetSpotPos.x; spotPos.y = targetSpotPos.y
        } else spotAnimating = true
      }
    }
    let reticleAnimating = false
    if (targetReticle.alpha > 0) {
      if (reticle.alpha < .01) {
        reticle.x = targetReticle.x; reticle.y = targetReticle.y; reticle.r = targetReticle.r
      } else {
        const rk = reducedMotion ? 1 : 1 - Math.exp(-dt * 24)
        reticle.x += (targetReticle.x - reticle.x) * rk
        reticle.y += (targetReticle.y - reticle.y) * rk
        reticle.r += (targetReticle.r - reticle.r) * rk
        if (Math.hypot(targetReticle.x - reticle.x, targetReticle.y - reticle.y) < .2 && Math.abs(targetReticle.r - reticle.r) < .15) {
          reticle.x = targetReticle.x; reticle.y = targetReticle.y; reticle.r = targetReticle.r
        } else reticleAnimating = true
      }
    }
    const ra = reducedMotion ? 1 : 1 - Math.exp(-dt * 18)
    reticle.alpha += (targetReticle.alpha - reticle.alpha) * ra
    reticle.locked += (targetReticle.locked - reticle.locked) * ra
    if (Math.abs(targetReticle.alpha - reticle.alpha) < .015) reticle.alpha = targetReticle.alpha
    else reticleAnimating = true
    if (Math.abs(targetReticle.locked - reticle.locked) < .015) reticle.locked = targetReticle.locked
    else reticleAnimating = true
    reticle.color = targetReticle.color || reticle.color
    hoverTime = (hoverAnimating || spotAnimating || reticleAnimating) ? now : null
    if (fadeAnimating) {
      const fdt = Math.max(0, now - (fadeTime ?? (now - 16))) / 1000
      // ~180ms to settle: an exponential with a 45ms time constant crosses the 2%
      // threshold at roughly four constants, which is the damping the filter spec asks for.
      const step = reducedMotion ? 1 : 1 - Math.exp(-fdt * 22)
      let live = false
      for (const [id, row] of fadeStars) {
        row.v += (row.goal - row.v) * step
        if (Math.abs(row.goal - row.v) < .02) row.v = row.goal
        if (row.v === row.goal) fadeStars.delete(id)
        else live = true
      }
      for (const [key, row] of fadeEdges) {
        row.v += (row.goal - row.v) * step
        if (Math.abs(row.goal - row.v) < .02) row.v = row.goal
        if (row.v === row.goal) fadeEdges.delete(key)
        else live = true
      }
      fadeAnimating = live
      fadeTime = live ? now : null
    }
    // One damped breath per search: it decays to exactly zero and then the frame
    // loop is allowed to sleep again.
    let breathe = 0
    if (breatheTime != null) {
      const p = (now - breatheTime) / BREATHE_MS
      if (reducedMotion || p >= 1) breatheTime = null
      else breathe = Math.sin(Math.PI * p) * (1 - p)
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const effects = { unfold, closing: !depthOpen, dial, pulse, breathe,
      flow: !reducedMotion && hoverId != null && age >= 0 && age < POINTER_MS ? age / POINTER_MS : null }
    frame = drawGraph(ctx, layout, { translate: scene.translate, width, height, camera, focusGroupId: focusId, hoverId, hoverWeights, hoverGroupId, selection, palette, dim, hudInsets, effects,
      spot, spotPos, reticle, fadeStars, fadeEdges, box, movingStar: drag?.moved && drag.mode === 'star' ? drag.star : null })
    if (depthOpen && gridOrigin) gridOffset((gridOrigin.x - camera.x * camera.zoom) * .25, (gridOrigin.y - camera.y * camera.zoom) * .25)
    if (!moving() && resolveHover) { resolveHover = false; if (depthOpen) refreshHover() }
    publishHoverAnchor()
    if (moving() || hoverAnimating || spotAnimating || reticleAnimating || fadeAnimating || breatheTime != null || depthAnimation || dialFlight || effects.flow != null) invalidate()
  }
  function resize() {
    const rect = canvas.getBoundingClientRect()
    // client dimensions stay in layout pixels while a parent page is transformed.
    const w = Math.max(0, typeof canvas.clientWidth === 'number' ? canvas.clientWidth : rect.width)
    const h = Math.max(0, typeof canvas.clientHeight === 'number' ? canvas.clientHeight : rect.height)
    if (!w || !h) {
      suspended = true
      if (request !== null) { win.cancelAnimationFrame(request); request = null }
      lastPoint = null
      updateHover(null); updateGroupHover(null)
      return
    }
    const resuming = suspended
    suspended = false
    const ratio = clamp(win.devicePixelRatio || 1, 1, 3)
    const nextHud = measureHud(rect, options.hud, rect.width ? w / rect.width : 1, rect.height ? h / rect.height : 1)
    const resized = w !== width || h !== height || nextHud.top !== hudInsets.top || nextHud.left !== hudInsets.left || nextHud.bottom !== hudInsets.bottom
    if (!resized && ratio === dpr && !resuming) return
    const firstSize = !width || !height
    const focus = layout.byGroup.get(focusId)
    const previousFit = resized && depthOpen && !drag && focus ? fit(focus) : null
    const target = targetCamera
    const shouldFit = depthOpen && previousFit && Math.abs(target.zoom - previousFit.zoom) < 1e-6 &&
      Math.hypot(target.x - previousFit.x, target.y - previousFit.y) < 1e-6
    width = w; height = h; dpr = ratio; hudInsets = nextHud
    const pixelW = Math.round(width * dpr), pixelH = Math.round(height * dpr)
    if (canvas.width !== pixelW) canvas.width = pixelW
    if (canvas.height !== pixelH) canvas.height = pixelH
    if (pendingFocusIds) {
      const queued = pendingFocusIds
      pendingFocusIds = null
      applyFocusIds(queued)
    } else if (shouldFit && moving()) targetCamera = fit(focus)
    else if (shouldFit || firstSize && !moving()) snapCamera(fit(focus))
    resolveHover = !!lastPoint
    if (!width || !height) { updateHover(null); updateGroupHover(null) }
    invalidate()
  }
  const observer = win.ResizeObserver ? new win.ResizeObserver(resize) : null
  observer?.observe(canvas)
  for (const item of Object.values(options.hud || EMPTY)) if (item) observer?.observe(item)
  win.addEventListener?.('resize', resize)
  const watchDpr = () => {
    media?.removeEventListener?.('change', watchDpr)
    media = win.matchMedia?.(`(resolution: ${win.devicePixelRatio || 1}dppx)`)
    media?.addEventListener?.('change', watchDpr)
    resize()
  }
  watchDpr()
  motion?.addEventListener?.('change', updateMotion)

  const position = e => {
    const rect = canvas.getBoundingClientRect()
    return { x: (e.clientX - rect.left) * (rect.width ? width / rect.width : 1),
      y: (e.clientY - rect.top) * (rect.height ? height / rect.height : 1) }
  }
  const rectangle = (a, b) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })
  function pointerdown(e) {
    if (!depthOpen || drag || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return
    e.preventDefault()
    canvas.focus?.({ preventScroll: true })
    // Single-star picking is a focus-galaxy gesture only. A dot in a satellite is
    // not addressable, so the click falls through to pickGroup and flies there.
    const start = position(e), id = pickStar(frame, start.x, start.y, { focusOnly: true, radius: SNAP_PICK_R })
    pointerPos = null
    resolveHover = false
    pointerTime = -Infinity
    const star = layout.byId.get(id)
    const mode = e.button === 2 || (e.shiftKey && !star) ? 'box' : e.button === 0 && star?.group.id === focusId && !e.shiftKey && !e.ctrlKey && !e.metaKey ? 'star' : 'pan'
    // A click on an animating star is not a drag: let the flight/entrance run.
    // Retain the exact painted center and grab offset until the threshold is crossed.
    const center = mode === 'star' ? projectStar(star, layout.byGroup.get(focusId), frame.view, frame.effects) : null
    const identityProjection = mode === 'star' && (frame.effects.unfold ?? 1) === 1 && (frame.effects.pulse ?? 1) === 1
    if (mode !== 'star') snapCamera(camera)
    drag = { start, center, startView: mode === 'star' ? frame.view : null, identityProjection, mode, star, camera: { ...camera }, baseX: star?.localX, baseY: star?.localY, originalX: star?.localX, originalY: star?.localY, moved: false, pointer: e.pointerId, shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey, button: e.button, group: pickGroup(frame, start.x, start.y), edge: pickEdge(frame, start.x, start.y) }
    updateHover(null); updateGroupHover(null)
    canvas.setPointerCapture?.(e.pointerId)
  }
  function pointermove(e) {
    lastPoint = position(e)
    if (!drag) {
      pointerPos = lastPoint
      if (!reducedMotion) {
        pointerTime = win.performance?.now() ?? 0
        invalidate()
      }
      if (!moving()) refreshHover(); else resolveHover = true
      return
    }
    if (drag.pointer !== e.pointerId) return
    const dx = lastPoint.x - drag.start.x, dy = lastPoint.y - drag.start.y
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= 4) return
      drag.moved = true
      basePose = null
      if (drag.mode === 'star') {
        // Complete the projection animations only after a real drag starts.
        // Rebase from the center that was actually grabbed, using the current
        // camera; subsequent world deltas then map exactly to pointer deltas.
        snapCamera(camera); unfold = 1; depthAnimation = null
        if (dialFlight) { dialAngle = dialFlight.toAngle; dialFlight = null }
        const view = viewFor(camera, width, height), star = drag.star
        if (!drag.identityProjection || view.ox !== drag.startView.ox || view.oy !== drag.startView.oy || view.zoom !== drag.startView.zoom) {
          drag.baseX = (drag.center.x - view.ox) / view.zoom - star.group.x
          drag.baseY = (drag.center.y - view.oy) / view.zoom - star.group.y
        }
      }
    }
    if (drag.mode === 'box' || drag.shift) {
      box = rectangle(drag.start, lastPoint); cursor('crosshair')
    } else if (drag.mode === 'pan') {
      camera.x = drag.camera.x - dx / drag.camera.zoom; camera.y = drag.camera.y - dy / drag.camera.zoom
      cursor('grabbing')
    } else {
      const star = drag.star
      star.localX = clamp(drag.baseX + dx / camera.zoom, -LOCAL_LIMIT, LOCAL_LIMIT)
      star.localY = clamp(drag.baseY + dy / camera.zoom, -LOCAL_LIMIT, LOCAL_LIMIT)
      star.x = star.group.x + star.localX; star.y = star.group.y + star.localY
      cursor('grabbing')
    }
    invalidate()
  }
  const emitSelection = (ids, primaryId, mode) => onSelect?.({ ids, primaryId, mode })
  function endPointer(e, canceled = false) {
    if (!drag || drag.pointer !== e.pointerId) return
    if (!canceled && drag.moved) pointermove(e)
    const done = drag
    drag = null
    if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
    const hadBox = !!box
    const finalBox = box
    box = null
    if (done.mode === 'star' && done.moved && !hadBox) {
      const star = done.star
      if (canceled) {
        star.localX = done.originalX; star.localY = done.originalY
        star.x = star.group.x + star.localX; star.y = star.group.y + star.localY
      } else if (star.localX !== done.originalX || star.localY !== done.originalY) {
        const next = encodePosition(star.id, star.localX, star.localY)
        const positions = scene.positions instanceof Map ? new Map(scene.positions) : new Map((scene.positions || []).map(p => [p.id, p]))
        positions.set(star.id, next)
        scene = { ...scene, positions }
        layout = buildLayout(scene)
        onMove?.([next])
      }
    } else if (!canceled && hadBox && finalBox.x1 - finalBox.x0 >= 4 && finalBox.y1 - finalBox.y0 >= 4) {
      const ids = boxIds(layout, frame, finalBox, focusId)
      emitSelection(ids, ids.at(-1) ?? null, 'box')
    } else if (!canceled && !done.moved && done.button === 0) {
      const id = done.star?.id
      if (id != null && done.shift) {
        const anchor = layout.byId.get(selection.primaryId)
        const group = done.star.group
        const a = anchor?.group === group && anchor.visible ? anchor.id : id
        const lo = compare(a, id) <= 0 ? a : id, hi = a === lo ? id : a
        emitSelection(group.stars.filter(s => s.visible && compare(s.id, lo) >= 0 && compare(s.id, hi) <= 0).map(s => s.id).sort(compare), id, 'range')
      } else if (id != null && done.toggle) {
        const ids = new Set(selection.ids || [])
        if (ids.has(id)) ids.delete(id); else ids.add(id)
        emitSelection([...ids].sort(compare), ids.has(id) ? id : ids.has(selection.primaryId) ? selection.primaryId : [...ids].at(-1) ?? null, 'toggle')
      } else if (id != null) emitSelection([id], id, 'replace')
      else if (done.edge && onSelectEdge) onSelectEdge(done.edge)
      else if (done.group != null) focusGroup(done.group, true)
      else emitSelection([], null, 'replace')
    }
    resolveHover = !canceled
    if (canceled) { lastPoint = null; pointerPos = null; updateHover(null); cursor('default') }
    invalidate()
  }
  function wheel(e) {
    e.preventDefault()
    if (drag || !depthOpen || !width || !height) return
    const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
    const delta = e.deltaY * scale
    if (!delta || !finite(delta)) return
    lastPoint = position(e)
    // Anchor the visual point underneath the cursor.
    pointerTime = -Infinity
    const dx = lastPoint.x - width * .5, dy = lastPoint.y - height * .5
    const base = wheelTarget ? targetCamera : camera
    const zoom = clamp(base.zoom * Math.exp(-delta * .0016), MIN_ZOOM, MAX_ZOOM)
    if (zoom === base.zoom && (wheelTarget || !moving())) return
    basePose = null
    updateHover(null); updateGroupHover(null)
    // Accumulate scroll input against the destination zoom, but pin the live
    // world point at the most recent cursor position (even if the mouse moved).
    aimCamera({ x: camera.x + dx / camera.zoom - dx / zoom, y: camera.y + dy / camera.zoom - dy / zoom, zoom })
    wheelTarget = moving(); resolveHover = true
  }
  const listeners = {
    pointerdown, pointermove, pointerup: endPointer,
    pointercancel: e => endPointer(e, true), lostpointercapture: e => endPointer(e, true),
    pointerleave: () => {
      lastPoint = null; pointerPos = null
      if (!drag) {
        updateHover(null); updateGroupHover(null); cursor('default')
        pointerTime = -Infinity
      }
    },
    wheel, contextmenu: e => e.preventDefault(),
  }
  for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event, fn, event === 'wheel' ? { passive: false } : undefined)

  return {
    setScene(next = EMPTY) {
      if (disposed) return
      const rebuild = ['events', 'groups', 'edges', 'layoutEdges', 'pairs', 'positions', 'allEdges'].some(key => scene[key] !== next[key]) || !sameIds(scene.visibleIds, next.visibleIds)
      if (rebuild) {
        if (drag) {
          const { pointer } = drag
          drag = null; box = null
          if (canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer)
        }
        layout = buildLayout(next)
        syncFade()
        resolveHover = !!lastPoint
      } else {
        layout.showPairs = !!next.showPairs
        layout.showLabels = !!next.showLabels
      }
      scene = next
      const nextExternal = next.focusGroupId
      const current = layout.byGroup.get(focusId)
      const requested = layout.byGroup.get(nextExternal)
      const first = requested && (!ready || nextExternal !== externalFocusId || !current)
        ? requested
        : current && (current.visibleCount || current === requested) ? current : requested || layout.groups.find(g => g.visibleCount)
      externalFocusId = nextExternal
      if (!layout.byId.get(hoverId)?.visible) updateHover(null)
      if (!ready && first) {
        focusId = first.id; ready = true
        const to = fit(first)
        snapCamera(to)
        gridOrigin = { x: to.x * to.zoom, y: to.y * to.zoom }
        if (options.animateEntrance && !reducedMotion) {
          unfold = 0
          depthAnimation = { from: 0, to: 1, start: win.performance?.now() ?? 0, duration: ENTRANCE_MS }
        } else unfold = 1
      } else if (first && first.id !== focusId) focusGroup(first.id)
      else if (!first) { focusId = null; snapCamera(camera) }
      invalidate()
    },
    setDepth(open) {
      if (disposed || depthOpen === open) return
      depthOpen = open
      if (!open) {
        if (drag) endPointer({ pointerId: drag.pointer }, true)
        lastPoint = null; pointerPos = null; updateHover(null); updateGroupHover(null); snapCamera(camera)
        pointerTime = -Infinity; gridOffset(0, 0)
      }
      if (reducedMotion) { unfold = open ? 1 : 0; depthAnimation = null }
      else depthAnimation = { from: unfold, to: open ? 1 : 0, start: win.performance?.now() ?? 0, duration: open ? ENTRANCE_MS : EXIT_MS }
      invalidate()
    },
    setPanelSpace(next) {
      if (disposed) return
      panel = next
      if (next) {
        basePose ||= targetCamera
        avoidPanels()
      } else if (basePose) {
        if (!drag) aimCamera(basePose)
        basePose = null
      }
    },
    setSelection(next = EMPTY) {
      if (disposed) return
      const before = [...(selection.semanticIds || [])].join(',')
      selection = { ...next, ids: idSet(next?.ids), semanticIds: idSet(next?.semanticIds) }
      // A fresh set of semantic hits gets one breath; re-setting the same hits is
      // a no-op so the renderer does not wake for a redundant React update.
      if (!reducedMotion && selection.semanticIds.size && [...selection.semanticIds].join(',') !== before) breatheTime = win.performance?.now() ?? 0
      invalidate()
    },
    setPalette(next) { if (!disposed) { palette = next; invalidate() } },
    resetView() { if (!disposed) { pendingFocusIds = null; fly(fit(layout.byGroup.get(focusId))) } },
    focusIds(ids) {
      if (disposed) return
      if (!width || !height) { pendingFocusIds = [...ids]; return }
      pendingFocusIds = null
      applyFocusIds(ids)
    },
    dispose() {
      if (disposed) return
      disposed = true
      pendingFocusIds = null
      if (request !== null) win.cancelAnimationFrame(request)
      media?.removeEventListener?.('change', watchDpr)
      motion?.removeEventListener?.('change', updateMotion)
      if (hoverAnchor) { hoverAnchor = null; onHoverAnchor?.(null) }
      win.removeEventListener?.('resize', resize)
      observer?.disconnect()
      for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event, fn)
      if (drag && canvas.hasPointerCapture?.(drag.pointer)) canvas.releasePointerCapture(drag.pointer)
      gridOffset(0, 0)
      cursor(''); drag = null; frame = null
    },
  }
}

module.exports = { createGraphCanvas, buildLayout, drawGraph, encodePosition, decodePosition, curveFor, pickStar, pickGroup, pickEdge, boxIds, LIMITS, OUTER_SCALE }
