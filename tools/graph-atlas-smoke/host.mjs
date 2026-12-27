const query = new URL(location.href).searchParams
const host = query.get('host')
const perf = query.has('perf')
const visual = query.has('visual')
const React = window.React
const runtime = window.ReactDOM
const fetchFromBrowser = window.fetch.bind(window)
const paint = { draws: 0, last: null, requested: 0, frameScriptMs: [] }

// Observe real Canvas2D calls; never replace rendering or synthesize hit results.
// The benchmark does not instrument per-dot calls.
const Ctx2D = CanvasRenderingContext2D.prototype
const gradients = new WeakMap()
if (!perf) {
  const addColorStop = CanvasGradient.prototype.addColorStop
  CanvasGradient.prototype.addColorStop = function (offset, color) {
    const result = addColorStop.call(this, offset, color)
    gradients.get(this)?.stops.push([offset, color])
    return result
  }
  const radial = Ctx2D.createRadialGradient
  Ctx2D.createRadialGradient = function (...args) {
    const result = radial.apply(this, args)
    gradients.set(result, { kind: 'radial', args, stops: [] })
    return result
  }
}
const ops = ['beginPath', 'arc', 'ellipse', 'fill', 'stroke', 'fillText', 'strokeRect', 'moveTo', 'lineTo',
  'rect', 'roundRect', 'closePath', 'quadraticCurveTo', 'bezierCurveTo', 'drawImage']
const pen = new WeakMap()
const shape = (op, args, paintStyle, alpha, width) => {
  const [x, y, radius] = args
  const radiusY = op === 'arc' ? radius : args[3]
  const angle = op === 'arc' ? 0 : args[4], c = Math.cos(angle), s = Math.sin(angle)
  const halfWidth = Math.hypot(radius * c, radiusY * s), halfHeight = Math.hypot(radius * s, radiusY * c)
  const start = op === 'arc' ? args[3] : args[5], end = op === 'arc' ? args[4] : args[6]
  return { x, y, radius, halfWidth, halfHeight, op, color: paintStyle, alpha, width,
    full: Math.abs(end - start) >= Math.PI * 2 - 1e-8 }
}
// The chart canvas is transparent: one full-surface clearRect opens every frame,
// and the page/console surface shows through behind it. Either a full clearRect
// (current artifact) or a full fillRect (older artifact) marks a real paint.
for (const name of perf ? ['clearRect', 'fillRect'] : ['clearRect', 'fillRect', ...ops]) {
  const original = Ctx2D[name]
  Ctx2D[name] = function (...args) {
    const result = original.apply(this, args)
    if (!this.canvas.parentElement?.matches('.em-atlas-stage')) return result
    if ((name === 'clearRect' || name === 'fillRect') && args[0] === 0 && args[1] === 0 &&
        Math.round(args[2] * devicePixelRatio) === this.canvas.width && Math.round(args[3] * devicePixelRatio) === this.canvas.height) {
      paint.draws++
      // Keep perf on its original fill-only fast path.
      paint.last = perf ? null : { dots: [], rings: [], texts: [], strokes: [], halos: [] }
      if (!perf) pen.set(this, [])
    }
    const frame = paint.last
    if (!frame) return result
    if (name === 'beginPath') pen.set(this, [])
    else if (name === 'fill' || name === 'stroke') {
      const path = pen.get(this) || []
      const [color, width] = name === 'fill' ? [this.fillStyle, 0] : [this.strokeStyle, this.lineWidth]
      const alpha = this.globalAlpha
      const shapes = name === 'fill' ? frame.dots : frame.rings
      for (const [op, points] of path) {
        if (op !== 'arc' && op !== 'ellipse') continue
        const drawn = shape(op, points, color, alpha, width)
        if (drawn.full) shapes.push(drawn)
      }
      if (name === 'stroke') frame.strokes.push({ path: path.slice(), color, alpha, width, dash: this.getLineDash() })
    } else if (name === 'drawImage') {
      // drawImage(source, dx, dy [, dw, dh]) or source-crop form. Keep
      // just the visible destination; never serialize the sprite itself.
      const [source, ...coords] = args
      const [x, y, width = source.width, height = source.height] = coords.slice(-4)
      frame.halos.push({ x, y, width, height, alpha: this.globalAlpha, composite: this.globalCompositeOperation })
    } else if (name === 'strokeRect') {
      frame.strokes.push({ path: [['rect', args]], color: this.strokeStyle, alpha: this.globalAlpha, width: this.lineWidth })
    } else if (name === 'fillText') {
      const [text, x, y, maxWidth] = args
      const m = this.measureText(text)
      const scale = maxWidth > 0 && maxWidth < m.width ? maxWidth / m.width : 1
      frame.texts.push({ text, x, y, bounds: {
        left: x - m.actualBoundingBoxLeft * scale, right: x + m.actualBoundingBoxRight * scale,
        top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent,
      } })
    } else if (name !== 'fillRect' && name !== 'clearRect') pen.get(this)?.push([name, args])
    return result
  }
}
const raf = window.requestAnimationFrame.bind(window)
window.requestAnimationFrame = (callback) => {
  paint.requested++
  if (!perf) return raf(callback)
  return raf((time) => {
    const draws = paint.draws
    const start = performance.now()
    callback.call(window, time)
    if (paint.draws > draws) paint.frameScriptMs.push(performance.now() - start)
  })
}

const calls = []
const unexpected = []
const disposals = []
const stamp = (value) => Date.parse(value) / 1000
const at = (day) => stamp(`2025-08-${day}T12:00:00Z`)
const alpha = 'Atlas Orchard', beta = 'Atlas Harbor'
const events = [
  { id: 101, ts: at(22), kind: '决定', project: alpha, session: 'orchard-alpha', user_cue: 'Which pear?', text: 'Fixture pear decision' },
  { id: 102, ts: at(22), kind: '结果', project: alpha, session: 'orchard-alpha', text: 'Fixture pear outcome' },
  { id: 103, ts: at(22), kind: '尝试', project: alpha, session: 'orchard-beta', text: 'Fixture seed trial' },
  { id: 104, ts: at(21), kind: '教训', project: alpha, session: 'orchard-beta', text: 'Fixture orchard lesson' },
  { id: 105, ts: at(22), kind: '变更', project: beta, session: 'harbor', text: 'Fixture dock change' },
  { id: 106, ts: at(21), kind: '决定', project: beta, session: 'harbor', text: 'Fixture tide decision' },
]
const graph = {
  events,
  edges: [
    { src: 101, dst: 102, rel: '改变', conf: 0.92 },
    { src: 101, dst: 103, rel: '因为', conf: 0.81 },
    { src: 104, dst: 106, rel: '细化', conf: 0.74 },
  ],
  pairs: [{ src: 102, dst: 103, conf: 0.14 }],
  projects: [
    { name: alpha, created_ts: stamp('2025-07-12T12:00:00Z'), description: 'An orchard fixture', intro: 'Long-form orchard metadata for the browser smoke check.' },
    { name: beta, created_ts: stamp('2025-07-13T12:00:00Z'), description: 'A harbor fixture', intro: 'Independent group for date/project cross-filtering.' },
  ],
  positions: [],
}
function largeGraph() {
  // 1000 atoms over 10 days / 10 projects. Mix local and cross-focus edges.
  const events = Array.from({ length: 1000 }, (_, i) => ({
    id: i + 1, ts: at(String(10 + i % 10)), kind: ['决定', '结果', '尝试', '教训', '变更'][i % 5],
    project: `Atlas perf project ${(i / 10 | 0) % 10 + 1}`, session: `synthetic-${(i / 5 | 0) % 25}`,
    text: `Synthetic atom ${i + 1}: deterministic browser workload`,
  }))
  const edge = (i, hop) => ({ src: i + 1, dst: (i + hop) % events.length + 1, conf: .55 + i % 30 / 100 })
  return {
    events,
    edges: Array.from({ length: 333 }, (_, i) => ({ ...edge(i * 3, i % 2 ? 20 : 21), rel: ['改变', '因为', '细化'][i % 3] })),
    pairs: Array.from({ length: 4000 }, (_, i) => edge(i % 1000, [10, 31, 40, 51][i / 1000 | 0])),
    projects: Array.from({ length: 10 }, (_, i) => ({ name: `Atlas perf project ${i + 1}`, created_ts: at('01'), description: 'Synthetic only' })),
    positions: [],
  }
}
function visualGraph() {
  // Exercise multiple star ranks and real satellite labels without changing the
  // six-event fixture's expected filter counts, search IDs or batch payload.
  const counts = [54, 7, 6, 5]
  const events = counts.flatMap((count, group) => Array.from({ length: count }, (_, i) => ({
    id: group * 100 + i + 1, ts: at(String(22 - group)), kind: ['决定', '结果', '尝试', '教训', '变更'][i % 5],
    project: group === 0 ? alpha : beta, session: `visual-${group}`, text: `Synthetic visual atom ${group}-${i}`,
  })))
  const link = (src, dst) => ({ src, dst, rel: '改变', conf: .8 })
  return {
    ...graph, events,
    edges: [...Array.from({ length: 14 }, (_, i) => link(1, i + 2)),
      ...Array.from({ length: 6 }, (_, i) => link(16, i + 17)),
      ...Array.from({ length: 5 }, (_, i) => link(23, i + 24))],
    pairs: [],
  }
}
const fixture = perf ? largeGraph() : visual ? visualGraph() : graph
const read = host === 'dsh' ? 'mem/graph' : '/graph'
const semantic = host === 'dsh' ? 'mem/graph/semantic' : '/semantic'
const batch = host === 'dsh' ? 'mem/graph/events' : '/events/batch'
const stats = {
  events: fixture.events.length, edges: fixture.edges.length, pairs: fixture.pairs.length,
  newest: fixture.events[0]?.ts, kinds: { 决定: 6, 尝试: 5, 结果: 4, 变更: 3, 教训: 2 },
  projects: [{ name: alpha, events: 4, last: fixture.events[0]?.ts }], failures: { count: 0, last: [] },
}
const status = { ok: true, backfill: { state: 'idle' }, cursor: { behind: false, events: 0 },
  backends: [], runs: [], busy: false, paused: false }
const health = { status: 'ok', schema: 12, db: 'fixture.db', pid: 424242, instance_id: 'fixture-daemon' }
const recall = { user_preferences_chars: 3000, budget_tokens: 600, skeleton_budget: 850, project_context_chars: 4000 }
const config = { effective: { edges: {}, decision: { backends: [] }, recall }, overrides: { edges: {} }, writable: true }
let preferences = '# 用户\r\n- 一条常驻偏好\r\n'
const archive = {
  preferences: { configured: true, text: preferences, updated_ts: at(22) },
  projects: [{ id: 1, name: alpha, status: 'active', created_ts: at(12), description: 'An orchard fixture', intro: 'Long-form orchard metadata.', events: 4, last: at(22) }],
  sessions: [],
}
const archiveView = () => ({ ...archive, preferences: { ...archive.preferences, text: preferences } })
const models = { llama: { build: 'fixture-build' }, models: [], runtimes: {} }
const dshReads = { setup: { config: null, checks: [] }, health, status, stats, config, models }
const hermesReads = { health, status, stats, config, models, i18n: { lang: 'zh', map: {} } }
function serve(method, route, body) {
  calls.push({ method, route, body: body ?? null })
  if (method === 'GET' && route === read) return structuredClone(fixture)
  if (method === 'GET' && (route === 'mem/archive' || route === 'archive')) return archiveView()
  if (method === 'POST' && /(?:^|\/)mem\/front\/preferences$/.test(route)) {
    if (body?.expected !== preferences) return { error: 'conflict: preferences changed' }
    preferences = String(body.text ?? '')
    return { ok: true }
  }
  if (method === 'POST' && /(?:^|\/)config$/.test(route)) {
    if (body?.recall) Object.assign(recall, body.recall)
    return { ok: true, ...config, effective: { ...config.effective, recall: { ...recall } } }
  }
  if (method === 'GET' && host === 'dsh' && Object.hasOwn(dshReads, route)) return dshReads[route]
  if (!perf && method === 'POST' && route === semantic && body?.q === 'fixture pears' && body?.top === 7) {
    return { hits: [{ id: 101, score: .940 }, { id: 102, score: .870 }], scanned: events.length, skipped: 0 }
  }
  if (!perf && method === 'POST' && route === batch &&
      JSON.stringify(body?.ids) === '[101,102]' && Object.keys(body).length === 2 && body.kind === '教训') {
    for (const event of events) if (body.ids.includes(event.id)) event.kind = body.kind
    return { ok: true, updated: body.ids.length, vector: { updated: 0, skipped: 0 }, cross: 0, reseat: false }
  }
  const error = `Unexpected fixture request ${method} ${route}: ${JSON.stringify(body)}`
  unexpected.push(error)
  throw new Error(error)
}

const root = runtime.createRoot(document.getElementById('root'))
window.smoke = {
  paint, calls, unexpected, react: React.version,
  dark(on) {
    if (host === 'dsh') document.body.toggleAttribute('data-ds-dark-theme', on)
    else document.documentElement.setAttribute('data-hermes-mode', on ? 'dark' : 'light')
  },
  brand() {
    document.documentElement.setAttribute('data-hermes-theme', 'bright-fixture')
    document.documentElement.style.setProperty('--ui-accent', '#ff00ff')
    document.body.style.setProperty('--dsw-alias-state-business-primary', '#00aaff')
    document.body.style.setProperty('--dsw-alias-bg-base', '#0000aa')
  },
  dispose() { root.unmount(); for (const fn of disposals.reverse()) fn() },
}

try {
  if (host === 'dsh') {
    window.fetch = async (value, init) => {
      const url = new URL(value, location.href)
      if (url.origin !== location.origin || url.pathname !== '/api/eventmem') {
        const error = `Unexpected DSH fetch ${url}`
        unexpected.push(error)
        throw new Error(error)
      }
      try {
        return Response.json(serve(init?.method || 'GET', url.searchParams.get('path'), init?.body ? JSON.parse(init.body) : undefined))
      } catch (error) { return Response.json({ error: error.message }, { status: 400 }) }
    }
    let definition
    window.__ModuleLoader__ = { load(value) { definition = value } }
    const source = await (await fetchFromBrowser('/dsh-client.js')).text()
    new Function(source)()
    if (definition?.id !== 'dsh-eventmem' || typeof definition?.factory !== 'function') {
      throw new Error('DSH loader did not register the eventmem factory')
    }
    let Component
    const locales = new Map()
    const ctx = {
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposals.push(dispose) },
      locale: {
        register(ns, tables) { locales.set(ns, tables); return () => locales.delete(ns) },
        bind(ns) { return (text, replacements) => {
          const value = locales.get(ns)?.zh?.[text] ?? text
          return replacements ? value.replace(/\{([^{}]+)\}/g, (token, key) => replacements[key] ?? token) : value
        } },
      },
      slots: {
        inject(_slot, fn) { return fn() },
        register(info, component) { if (info.name === 'main') Component = component; return () => {} },
      },
    }
    definition.factory(id => {
      if (id === 'react') return React
      if (id === 'react-dom') return runtime
      throw new Error(`Unexpected DSH host module ${id}`)
    }).apply(ctx)
    if (!Component) throw new Error('DSH did not register its real console slot')
    root.render(React.createElement(Component, { tr: ctx.locale.bind('eventmem') }))
  } else if (host === 'hermes') {
    const { default: plugin } = await import('/hermes-plugin.mjs')
    const ctx = { rest: async (route, init) => serve(init?.method || 'GET', route, init?.body), onDispose: fn => disposals.push(fn) }
    plugin.register(ctx)
    const exported = globalThis.__eventmemGraph
    if (!exported?.GraphPage || exported.ctx !== ctx) throw new Error('Hermes did not publish the real graph provider')
    if (query.has('console')) {
      const { default: gui } = await import('/hermes-gui.mjs')
      let route
      gui.register({
        rest: async (path, init) => {
          const method = init?.method || 'GET'
          const endpoint = path.startsWith('/api/') && path.slice(5)
          if (method === 'GET' && endpoint === 'mem/archive') {
            calls.push({ method, route: path, body: null }); return archiveView()
          }
          if (method === 'GET' && Object.hasOwn(hermesReads, endpoint)) {
            calls.push({ method, route: path, body: null }); return structuredClone(hermesReads[endpoint])
          }
          return serve(method, path, init?.body)
        },
        onDispose: ctx.onDispose,
        register(item) { if (item.id === 'eventmem-gui-page') route = item },
      })
      if (!route) throw new Error('Hermes did not register its real console route')
      root.render(route.render())
    } else root.render(React.createElement(exported.GraphPage, { ctx: exported.ctx }))
  } else throw new Error(`Unknown fake host ${host}`)
  window.smoke.ready = true
} catch (error) {
  window.smoke.bootError = String(error.stack || error)
  throw error
}
