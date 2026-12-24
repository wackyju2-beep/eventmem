/**
 * eventmem / dsh — the console's Host half.
 *
 * The memory backstage is the daemon's own web console (`/` on :9123). The dsh page is a
 * native rendering of the same JSON surface, so this file is only a **proxy**: the browser
 * calls `/api/eventmem?path=…` on the dsh origin, and every request is forwarded to the
 * daemon over the same tunnel the adapter already owns. No CORS, no second token, and the
 * daemon's loopback stays on the daemon machine.
 *
 * `setup` is the one route answered here instead of forwarded: it reports the adapter and
 * daemon state, tests a candidate endpoint, and writes the connection fields through the
 * profile's config editor. The allow-list below never contains it.
 */

import { saveSetup, setupSnapshot, testDraft } from './setup.js'

/** GET routes the console page actually calls. */
const GET_ROUTES = [
  /^health$/, /^status$/, /^stats$/, /^logs$/, /^config$/,
  /^packs$/, /^models$/, /^job$/,
  /^mem\/(graph|archive)$/,
  /^mem\/events\/\d+$/,
  /^dream\/status$/, /^dream\/claims$/, /^dream\/claims\/[A-Za-z0-9._-]+$/,
  /^dream\/runs$/, /^dream\/runs\/\d+$/,
]

/** POST routes the console page actually calls. */
const POST_ROUTES = [
  /^pause$/, /^stop$/, /^switch$/, /^restart$/, /^shutdown$/, /^run-once$/, /^notices\/clear$/, /^edges\/clear$/, /^config$/, /^packs$/,
  /^packs\/[A-Za-z0-9._-]+\/(config|delete)$/,
  /^backends\/[A-Za-z0-9._-]+\/(probe|start|stop)$/,
  /^install$/,
  /^embed\/reembed$/,
  /^recalibrate\/(preview|apply)$/,
  /^backfill\/(preview|start)$/,
  /^mem\/graph\/(semantic|event|events|edge|edge\/delete|positions|positions\/clear)$/,
  /^mem\/events$/, /^mem\/events\/\d+\/forget$/,
  /^mem\/front\/(preferences|project)$/,
  /^dream\/estimate$/, /^dream\/runs$/, /^dream\/incremental$/,
  /^dream\/(models|probe)$/,
  /^dream\/runs\/\d+\/(cancel|resume|followup|apply|rollback)$/,
  /^dream\/claims\/[A-Za-z0-9._-]+\/(confirm|restore|reject|revise)$/,
]

/** Batch edits re-embed every event: the daemon needs minutes, not seconds. */
const GRAPH_TIMEOUT_MS = 180000

/** History passes walk the whole table (1.2 k edges / 500 events) — same budget as the graph. */
const HISTORY_TIMEOUT_MS = 180000
const HISTORY_ROUTE = /^(recalibrate|backfill)\//

/** Deep Dreaming can make several model calls and tool loops before answering. */
const DREAM_TIMEOUT_MS = 180000
const DREAM_ROUTE = /^dream\/(?:incremental|runs(?:\/\d+\/(?:resume|followup))?|claims\/[A-Za-z0-9._-]+\/revise)$/
const DREAM_SETUP_ROUTE = /^dream\/(models|probe)$/

const ROUTE_PATH = '/api/eventmem'

/**
 * A route may not encode a second path: no traversal, no separator, no escape.
 * Matching happens before the string becomes a URL, but `fetch` would normalise
 * `packs/../config`, so this gate is what keeps the allow-list exact.
 */
function cleanRoute(route) {
  if (route.length === 0 || route.length > 200) return false
  if (/[\\?#%]/.test(route)) return false
  if (route.includes('..') || route.includes('//')) return false
  return /^[A-Za-z0-9._\/-]+$/.test(route)
}

/** Join daemon sessions with titles from the host's live or cached projections. */
async function withSessionTitles(ctx, graph) {
  const query = ctx.get?.('sessionQuery')
  if (!query || !Array.isArray(graph?.sessions)) return graph
  const projections = ctx.get('sessionProjections'), sessions = ctx.get('sessions')
  const cache = ctx.get('sessionProjectionCache')
  if (!projections && !cache) return graph
  const live = new Map(sessions?.list().map(session => [session.id, session]) || [])
  const wanted = new Map(graph.sessions.map(session => [session.id, session]))
  for (const record of await query.listSessions()) {
    const id = record.header.id, row = wanted.get(`dsh:${id}`)
    if (!row) continue
    try {
      const attached = live.get(id)
      const snapshot = attached
        ? typeof projections?.getProjections === 'function'
          ? projections.getProjections(attached, ['title'])
          : projections?.snapshot?.(attached, ['title'])
        : typeof projections?.getProjectionsFromCache === 'function'
          ? projections.getProjectionsFromCache(record.header, ['title'])
          : cache?.cachedSnapshot?.(record.header, ['title'])
      const title = snapshot?.values?.title
      if (typeof title === 'string' && title.trim()) row.title = title
    } catch { /* A missing checkpoint affects this session only. */ }
  }
  return graph
}

/** One console request, forwarded as-is. Never throws into the HTTP bridge. */
async function forward(net, method, route, request, timeoutMs, ctx, options = {}) {
  const onShutdown = options && typeof options.onShutdown === 'function' ? options.onShutdown : null
  const query = options && typeof options.query === 'string' && options.query ? options.query : ''
  let payload
  if (method === 'POST') {
    try {
      payload = await request.json()
    } catch {
      return json(400, { error: 'body is not JSON' })
    }
  }
  try {
    // Query strings are not part of the route allow-list, but the daemon's list
    // endpoints use them (filters, pagination). Keep the original query after
    // the route gate has accepted the path itself.
    const data = await net.request(method, '/api/' + route + (query ? '?' + query : ''), payload, { timeoutMs })
    // Only an accepted shutdown (2xx; `net.request` throws otherwise) means the daemon is
    // stopping. A 409 "restart already in progress" is not an explicit stop and must leave
    // the keepalive running so the restarted daemon is not idle-timed-out later.
    if (method === 'POST' && route === 'shutdown' && onShutdown) {
      try { onShutdown() } catch { /* never break response */ }
    }
    if (route === 'mem/graph' && method === 'GET') {
      try { await withSessionTitles(ctx, data) } catch { /* Graph remains usable if host metadata is unavailable. */ }
    }
    return json(200, data === null ? {} : data)
  } catch (error) {
    const status = Number(error && error.status) || 502
    const detail = error && error.body && typeof error.body === 'object' && error.body.error
      ? String(error.body.error)
      : (error && error.message ? String(error.message) : 'daemon unreachable')
    const body = error && error.body && typeof error.body === 'object' && !Array.isArray(error.body)
      ? { ...error.body, error: detail }
      : { error: detail }
    return json(status, body)
  }
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** Read one JSON body; `null` means the body was not valid JSON. */
async function readJson(request) {
  try {
    return await request.json()
  } catch {
    return null
  }
}

/** Whether a route may be proxied on the given method. */
function allowed(method, route) {
  if (!cleanRoute(route)) return false
  const list = method === 'GET' ? GET_ROUTES : POST_ROUTES
  return list.some((pattern) => pattern.test(route))
}

/** Per-route deadline: the graph page re-embeds a whole selection in one call. */
function timeoutFor(cfg, route) {
  const base = Math.max(cfg.timeoutMs || 0, 20000)
  if (route === 'run-once') return Math.max(base, HISTORY_TIMEOUT_MS)
  if (route.startsWith('mem/graph') || route === 'mem/events') return Math.max(base, GRAPH_TIMEOUT_MS)
  if (HISTORY_ROUTE.test(route)) return Math.max(base, HISTORY_TIMEOUT_MS)
  if (DREAM_ROUTE.test(route)) return Math.max(base, DREAM_TIMEOUT_MS)
  if (DREAM_SETUP_ROUTE.test(route)) return Math.max(base, DREAM_TIMEOUT_MS)
  return base
}

/**
 * Register `/api/eventmem` on the dsh Connection's shared `/api` channel.
 * @param {any} ctx Cordis context of the bundle row.
 * @param {{baseUrl: string, timeoutMs?: number}} cfg resolved adapter config.
 * @param {{request: Function}} net the adapter's `Net` instance.
 * @param {{onShutdown?: Function}} [options]
 */
export function registerConsole(ctx, cfg, net, options = {}) {
  ctx.inject(['connection'], (sub) => {
    sub.effect(() => sub.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const url = new URL(request.url)
        const raw = String(url.searchParams.get('path') || '').replace(/^\/+/, '')
        const separator = raw.indexOf('?')
        const route = separator < 0 ? raw : raw.slice(0, separator)
        const query = separator < 0 ? '' : raw.slice(separator + 1)
        // Local routes first: they are answered by the adapter and never forwarded.
        if (route === 'setup' && request.method === 'GET') {
          let health = null
          try {
            if (net && typeof net.health === 'function') {
              health = await net.health({ timeoutMs: 6000 })
            }
          } catch (error) {
            const message = error && error.message ? String(error.message) : 'daemon unreachable'
            const fallbackNet = { ...(net || {}), lastHealth: null, lastHealthError: message }
            return json(200, setupSnapshot({ cfg, net: fallbackNet, health: null }))
          }
          return json(200, setupSnapshot({ cfg, net, health }))
        }
        if (route === 'setup/test' && request.method === 'POST') {
          const body = await readJson(request)
          if (body === null) return json(400, { error: 'body is not JSON' })
          return json(200, await testDraft(body))
        }
        if (route === 'setup/save' && request.method === 'POST') {
          const body = await readJson(request)
          if (body === null) return json(400, { error: 'body is not JSON' })
          const result = await saveSetup(ctx, body)
          return json(Number(result.status) || 200, result)
        }
        if (!route || !allowed(request.method, route)) {
          return json(404, { error: 'not found' })
        }
        // Only a plain query string is forwarded; fragments and a second '?'
        // are rejected before the daemon sees them.
        if (query && (!/^[A-Za-z0-9._~=&%+\/,()!'*-]+$/.test(query) || query.includes('#'))) {
          return json(404, { error: 'not found' })
        }
        return forward(net, request.method, route, request, timeoutFor(cfg, route), ctx, { ...options, query })
      },
    }), 'eventmem: console route')
  })
}
