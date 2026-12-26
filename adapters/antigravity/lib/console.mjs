/**
 * eventmem / antigravity — Daemon Console MCP App (`ui://eventmem/console.html`).
 *
 * Mounts the exact DSH/Hermes React 18 console (`adapters/dsh/client.js` — 档案 / 星图 /
 * 梦境 / 设置, shared theme tokens, spring glide pills, FlipDigits, and 3D star-chart
 * Graph Atlas) inside an isolated SEP-1865 MCP Apps iframe with zero external CDN deps.
 *
 * All `/api/*` requests are proxied through the app-only `daemon_api` MCP tool (max 4
 * concurrent, strict allowlist). Local `setup` / `setup/test` / `setup/save` routes are
 * answered directly by the adapter just like `adapters/dsh/lib/console.js`.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ADAPTER_VERSION, DEFAULT_BASE_URL } from './config.mjs'
import { Net, normalizeBaseUrl } from './net.mjs'

export const CONSOLE_URI = 'ui://eventmem/console.html'
export const CONSOLE_MIME = 'text/html;profile=mcp-app'
export const CONSOLE_TITLE = '记忆后台'

const HERE = dirname(fileURLToPath(import.meta.url))
const VENDOR_DIR = join(HERE, '..', 'vendor')
const REPO_DSH_CLIENT = join(HERE, '..', '..', 'dsh', 'client.js')
const VENDOR_CLIENT = join(VENDOR_DIR, 'console-client.js')
const VENDOR_REACT = join(VENDOR_DIR, 'react.production.min.js')
const VENDOR_REACT_DOM = join(VENDOR_DIR, 'react-dom.production.min.js')

const INSTALL_COMMANDS = Object.freeze({
  windows: 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex',
  unix: 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh',
})

/** GET routes allowed through `daemon_api`. */
const GET_ROUTES = [
  /^health$/, /^status$/, /^stats$/, /^logs$/, /^config$/, /^i18n$/,
  /^packs$/, /^models$/, /^job$/,
  /^mem\/(graph|archive|projects)$/,
  /^mem\/events\/\d+$/,
  /^mem\/front\/(preferences|user)$/,
  /^dream\/status$/, /^dream\/claims$/, /^dream\/claims\/[A-Za-z0-9._-]+$/,
  /^dream\/runs$/, /^dream\/runs\/\d+$/,
]

/** POST routes allowed through `daemon_api`. */
const POST_ROUTES = [
  /^pause$/, /^stop$/, /^switch$/, /^restart$/, /^shutdown$/, /^run-once$/,
  /^notices\/clear$/, /^edges\/clear$/, /^config$/, /^packs$/,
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

const HEAVY_TIMEOUT_MS = 180000
const CONSOLE_STORAGE_FILENAME = 'console-storage.json'
const MAX_STORAGE_KEYS = 64
const MAX_STORAGE_KEY_LEN = 128
const MAX_STORAGE_VAL_LEN = 4096
const HEAVY_ROUTE = /^(run-once$|mem\/graph|mem\/events$|recalibrate\/|backfill\/|embed\/reembed$|dream\/)/

/** Reject traversal, double slashes, escapes, fragments, and unexpected characters. */
export function cleanRoute(raw) {
  const route = String(raw ?? '').replace(/^\/+/, '').trim()
  if (route.length === 0 || route.length > 200) return ''
  if (/[\\?#%]/.test(route)) return ''
  if (route.includes('..') || route.includes('//')) return ''
  if (!/^[A-Za-z0-9._\/-]+$/.test(route)) return ''
  return route
}

export function cleanQuery(raw) {
  const query = String(raw ?? '').replace(/^\?/, '').trim()
  if (!query) return null
  if (query.length > 1000) return undefined
  if (!/^[A-Za-z0-9._~=&%+\/,()!'*-]+$/.test(query) || query.includes('#')) return undefined
  return query
}

export function isAllowedRoute(method, route) {
  const m = String(method || '').toUpperCase()
  const cleaned = cleanRoute(route)
  if (!cleaned) return false
  const list = m === 'GET' ? GET_ROUTES : m === 'POST' ? POST_ROUTES : null
  return Boolean(list && list.some((re) => re.test(cleaned)))
}

function timeoutFor(cfg, route) {
  const base = Math.max(Number(cfg && cfg.timeoutMs) || 0, 20000)
  return HEAVY_ROUTE.test(route) ? Math.max(base, HEAVY_TIMEOUT_MS) : base
}

function checkItem(id, label, state, detail) {
  return { id, label, state, detail: String(detail || '') }
}

function installHintsFor(baseUrl) {
  return {
    windows: INSTALL_COMMANDS.windows,
    unix: INSTALL_COMMANDS.unix,
    consoleUrl: DEFAULT_BASE_URL,
    endpointUrl: baseUrl || DEFAULT_BASE_URL,
    commands: [
      { id: 'windows', label: 'Windows (PowerShell)', command: INSTALL_COMMANDS.windows },
      { id: 'unix', label: 'Linux / macOS', command: INSTALL_COMMANDS.unix },
    ],
  }
}

/** Local `setup` snapshot compatible with `adapters/dsh/client.js`. */
function buildSetupSnapshot({ cfg, net, health }) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {}
  const safeNet = net && typeof net === 'object' ? net : {}
  const h = health || safeNet.lastHealth || null
  const baseUrl = safeCfg.baseUrl || DEFAULT_BASE_URL
  const version = safeCfg.adapterVersion || ADAPTER_VERSION
  const checks = [
    checkItem('adapter', '适配器已加载', 'ok', `eventmem-${safeCfg.agent || 'antigravity'} ${version}`),
  ]

  if (h) {
    checks.push(checkItem('daemon', '记忆服务', 'ok',
      `${h.schema !== undefined ? 'schema ' + h.schema : 'reachable'}${h.instance_id ? ' · ' + String(h.instance_id).slice(0, 8) : ''}`))
    const db = h.db_id ? `db ${h.db_id}` : ''
    const expected = safeCfg.expectDbId
      ? (String(h.db_id || '').toLowerCase() === String(safeCfg.expectDbId).toLowerCase()
        ? 'matches expectDbId'
        : 'does not match expectDbId')
      : ''
    checks.push(checkItem('database', '数据库身份', expected.includes('does not') ? 'bad' : 'ok',
      [db, expected].filter(Boolean).join(' · ') || 'daemon did not report an id'))
  } else {
    checks.push(checkItem('daemon', '记忆服务', 'bad',
      safeNet.identityError || safeNet.lastHealthError || `不可达：${baseUrl}`))
  }

  if (h && h.auth === 'token' && !safeNet.token) {
    checks.push(checkItem('auth', 'API token', 'bad', 'daemon requires a token; set tokenFile'))
  } else if (safeNet.tokenError) {
    checks.push(checkItem('auth', 'API token', 'bad', safeNet.tokenError))
  } else {
    checks.push(checkItem('auth', 'API token', 'ok', h && h.auth === 'token' ? 'configured' : 'not required on this endpoint'))
  }

  const caps = h && h.capabilities && typeof h.capabilities === 'object' ? h.capabilities : {}
  if (h) {
    checks.push(checkItem('embedding', '向量检索', caps.embedding ? 'ok' : 'warn',
      caps.embedding ? 'encoder available' : 'optional · not configured, recall uses FTS5'))
    checks.push(checkItem('decision', '关系后端', caps.decision ? 'ok' : 'warn',
      caps.decision ? 'configured' : 'optional · no decision backend, no new edges'))
  }
  checks.push(checkItem('tunnel', '连接模式', 'ok', baseUrl))

  return {
    adapter: { loaded: true, version },
    config: {
      mode: 'local',
      baseUrl,
      tokenFile: safeCfg.tokenFile || '',
      expectDbId: safeCfg.expectDbId || '',
      agent: safeCfg.agent || 'antigravity',
    },
    daemon: h ? {
      ok: true,
      schema: h.schema,
      db: h.db,
      dbId: h.db_id,
      instanceId: h.instance_id,
      api: h.api,
      auth: h.auth,
      capabilities: {
        embedding: Boolean(caps.embedding),
        decision: Boolean(caps.decision),
      },
      consoleUrl: baseUrl,
    } : null,
    error: h ? '' : (safeNet.identityError || safeNet.lastHealthError || ''),
    checks,
    installHints: h ? null : installHintsFor(baseUrl),
  }
}

async function handleSetupTest(body) {
  const draft = body && typeof body === 'object' ? body : {}
  const base = normalizeBaseUrl(draft.baseUrl || DEFAULT_BASE_URL)
  if (base.error) {
    return { status: 200, ok: true, body: { ok: false, error: base.error, checks: [], installHints: null, health: null } }
  }
  const probeCfg = {
    baseUrl: base.baseUrl,
    tokenFile: String(draft.tokenFile || '').trim(),
    expectDbId: String(draft.expectDbId || '').trim().toLowerCase(),
  }
  const probe = new Net({ ...probeCfg, timeoutMs: 5000 })
  const health = await probe.health({ timeoutMs: 5000 })
  if (!health) {
    const snap = buildSetupSnapshot({ cfg: probeCfg, net: probe, health })
    return {
      status: 200,
      ok: true,
      body: {
        ok: false,
        error: probe.identityError || probe.tokenError || probe.lastHealthError || 'daemon did not answer',
        checks: snap.checks,
        installHints: snap.installHints,
        health: null,
      },
    }
  }
  let authError = ''
  if (health.auth === 'token' && !probe.token) {
    authError = 'daemon requires a token; set tokenFile'
  } else {
    try {
      await probe.get('/api/status', { timeoutMs: 5000 })
    } catch (error) {
      authError = error && error.message ? error.message : 'status request failed'
    }
  }
  const snap = buildSetupSnapshot({ cfg: probeCfg, net: probe, health })
  return {
    status: 200,
    ok: true,
    body: {
      ok: !authError,
      error: authError,
      checks: snap.checks,
      installHints: null,
      health: {
        schema: health.schema,
        db_id: health.db_id,
        instance_id: health.instance_id,
        auth: health.auth,
      },
    },
  }
}

function handleSetupSave(net, cfg, body) {
  const draft = body && typeof body === 'object' ? body : {}
  const base = normalizeBaseUrl(draft.baseUrl || cfg.baseUrl || DEFAULT_BASE_URL)
  if (base.error) {
    return { status: 400, ok: false, body: { ok: false, error: base.error } }
  }
  const next = {
    baseUrl: base.baseUrl,
    tokenFile: String(draft.tokenFile ?? cfg.tokenFile ?? '').trim(),
    expectDbId: String(draft.expectDbId ?? cfg.expectDbId ?? '').trim().toLowerCase(),
  }
  const target = cfg && cfg.configFile ? String(cfg.configFile).trim() : ''
  if (!target) {
    return { status: 400, ok: false, body: { ok: false, error: 'no configFile configured' } }
  }
  let existing = {}
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) existing = parsed
  } catch { /* start fresh */ }
  const merged = { ...existing, ...next }
  try {
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', { mode: 0o600 })
      renameSync(tmp, target)
    } catch (err) {
      try { unlinkSync(tmp) } catch { /* best-effort */ }
      throw err
    }
  } catch (error) {
    return { status: 500, ok: false, body: { ok: false, error: error && error.message ? error.message : String(error) } }
  }
  if (cfg) {
    cfg.baseUrl = next.baseUrl
    cfg.tokenFile = next.tokenFile
    cfg.expectDbId = next.expectDbId
  }
  if (net) {
    net.baseUrl = next.baseUrl
    net.baseUrlError = ''
    net.expectDbId = next.expectDbId
    if (typeof net.reloadToken === 'function') {
      net.reloadToken(next.tokenFile, cfg ? (cfg.token || '') : '')
    }
    net.lastHealth = null
    net.identityError = ''
  }
  return { status: 200, ok: true, body: { ok: true, config: next } }
}

function resolveStorageFile(cfg) {
  if (cfg && typeof cfg.stateDir === 'string' && cfg.stateDir.trim()) {
    return join(cfg.stateDir.trim(), CONSOLE_STORAGE_FILENAME)
  }
  if (cfg && typeof cfg.configFile === 'string' && cfg.configFile.trim()) {
    return join(dirname(cfg.configFile.trim()), CONSOLE_STORAGE_FILENAME)
  }
  return ''
}

function readConsoleStorage(cfg) {
  const target = resolveStorageFile(cfg)
  if (!target) return {}
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out = Object.create(null)
    let count = 0
    for (const [k, v] of Object.entries(parsed)) {
      if (count >= MAX_STORAGE_KEYS) break
      if (typeof k !== 'string' || k.length === 0 || k.length > MAX_STORAGE_KEY_LEN) continue
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      if (typeof v !== 'string' || v.length > MAX_STORAGE_VAL_LEN) continue
      out[k] = v
      count += 1
    }
    return { ...out }
  } catch {
    return {}
  }
}

function handleUiStorage(cfg, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { status: 400, ok: false, body: { ok: false, error: 'invalid storage op' } }
  }
  const op = body.op
  if (op !== 'set' && op !== 'remove' && op !== 'clear') {
    return { status: 400, ok: false, body: { ok: false, error: 'invalid storage op' } }
  }
  let key = ''
  let val = ''
  if (op === 'set' || op === 'remove') {
    if (
      typeof body.key !== 'string' ||
      body.key.length === 0 ||
      body.key.length > MAX_STORAGE_KEY_LEN ||
      body.key === '__proto__' ||
      body.key === 'constructor' ||
      body.key === 'prototype'
    ) {
      return { status: 400, ok: false, body: { ok: false, error: 'invalid storage key' } }
    }
    key = body.key
    if (op === 'set') {
      val = String(body.value ?? '')
      if (val.length > MAX_STORAGE_VAL_LEN) {
        return { status: 400, ok: false, body: { ok: false, error: 'storage value too long' } }
      }
    }
  }
  const target = resolveStorageFile(cfg)
  if (!target) {
    return { status: 200, ok: true, body: { ok: true, persisted: false } }
  }
  const current = readConsoleStorage(cfg)
  let next
  if (op === 'set') {
    if (!Object.prototype.hasOwnProperty.call(current, key) && Object.keys(current).length >= MAX_STORAGE_KEYS) {
      return { status: 400, ok: false, body: { ok: false, error: 'storage key limit reached' } }
    }
    next = { ...current, [key]: val }
  } else if (op === 'remove') {
    next = { ...current }
    delete next[key]
  } else {
    next = {}
  }
  try {
    mkdirSync(dirname(target), { recursive: true })
    const tmp = `${target}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
      renameSync(tmp, target)
    } catch (err) {
      try { unlinkSync(tmp) } catch { /* best-effort */ }
      throw err
    }
  } catch (error) {
    return { status: 500, ok: false, body: { ok: false, error: error && error.message ? error.message : String(error) } }
  }
  return { status: 200, ok: true, body: { ok: true, persisted: true } }
}

/**
 * Forward one console API call to the daemon (or answer local `setup*` routes).
 * Never throws.
 * @param {any} net
 * @param {any} cfg
 * @param {{method?: string, route?: string, query?: string, body?: unknown}} args
 */
export async function forwardConsoleApi(net, cfg, args = {}) {
  const method = String(args.method || 'GET').toUpperCase()
  if (method !== 'GET' && method !== 'POST') {
    return { status: 405, ok: false, body: { error: `method not allowed: ${method}` } }
  }
  const route = cleanRoute(args.route)
  if (route === 'setup' && method === 'GET') {
    let health = null
    try {
      if (net && typeof net.health === 'function') {
        health = await net.health({ timeoutMs: 4000 })
      }
    } catch { health = null }
    return { status: 200, ok: true, body: buildSetupSnapshot({ cfg, net, health }) }
  }
  if (route === 'setup/test' && method === 'POST') {
    return handleSetupTest(args.body)
  }
  if (route === 'setup/save' && method === 'POST') {
    return handleSetupSave(net, cfg, args.body)
  }
  if (route === 'ui/storage' && method === 'POST') {
    return handleUiStorage(cfg, args.body)
  }
  if (!route || !isAllowedRoute(method, route)) {
    return { status: 404, ok: false, body: { error: 'not found' } }
  }
  const query = cleanQuery(args.query)
  if (query === undefined) {
    return { status: 400, ok: false, body: { error: 'invalid query string' } }
  }
  const path = `/api/${route}${query ? `?${query}` : ''}`
  const payload = method === 'POST' ? (args.body === undefined ? {} : args.body) : undefined
  try {
    const data = await net.request(method, path, payload, { timeoutMs: timeoutFor(cfg, route) })
    return { status: 200, ok: true, body: data === null ? {} : data }
  } catch (error) {
    const status = Number(error && error.status) || 502
    const body = error && error.body && typeof error.body === 'object'
      ? error.body
      : { error: error && error.message ? String(error.message) : 'daemon unreachable' }
    return { status, ok: false, body }
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Escape closing script/style tags before embedding inline code in HTML. */
function escapeCloseTag(text, tag) {
  const re = new RegExp('</(' + tag + ')', 'gi')
  return String(text ?? '').replace(re, '<\\/$1')
}

/**
 * Pure JavaScript bridge injected BEFORE React and `client.js`.
 * NOTE: keep this in a plain function serialized via `.toString()` instead of a raw
 * template literal so regex escapes like `/^\/?api\//` can NEVER be stripped by JS string
 * interpolation!
 */
function runBridgeBootstrap(initialStorage) {
  var PROTOCOL_VERSION = '2026-01-26'
  var MAX_CONCURRENT = 4
  var nextId = 1
  var pending = new Map()
  var queue = []
  var inFlight = 0
  var nativeFetch = window.fetch ? window.fetch.bind(window) : null

  // In-memory storage shim in case the sandboxed iframe blocks localStorage / sessionStorage.
  function ensureStorage(name) {
    try {
      var s = window[name]
      var k = '__em_probe__'
      s.setItem(k, '1')
      s.removeItem(k)
    } catch (_err) {
      var mem = Object.create(null)
      var stub = {
        getItem: function (key) { return Object.prototype.hasOwnProperty.call(mem, key) ? mem[key] : null },
        setItem: function (key, val) { mem[key] = String(val) },
        removeItem: function (key) { delete mem[key] },
        clear: function () { mem = Object.create(null) },
        key: function (i) { return Object.keys(mem)[i] || null },
        get length() { return Object.keys(mem).length },
      }
      try {
        Object.defineProperty(window, name, { value: stub, configurable: true })
      } catch (_e2) {}
    }
  }
  function persistStorage(body) {
    try {
      var run = function () {
        callDaemonApi({ method: 'POST', route: 'ui/storage', body: body }).catch(function () {})
      }
      if (typeof ready !== 'undefined' && ready && typeof ready.then === 'function') {
        ready.then(run, run)
      } else {
        run()
      }
    } catch (_e) {}
  }

  function installPersistentLocalStorage(seed) {
    var mem = Object.create(null)
    if (seed && typeof seed === 'object') {
      var seedKeys = Object.keys(seed)
      for (var i = 0; i < seedKeys.length; i += 1) {
        var sk = seedKeys[i]
        if (typeof seed[sk] === 'string') mem[sk] = seed[sk]
      }
    }
    var stub = {
      getItem: function (key) {
        var k = String(key)
        return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null
      },
      setItem: function (key, val) {
        var k = String(key)
        var v = String(val)
        mem[k] = v
        persistStorage({ op: 'set', key: k, value: v })
      },
      removeItem: function (key) {
        var k = String(key)
        delete mem[k]
        persistStorage({ op: 'remove', key: k })
      },
      clear: function () {
        mem = Object.create(null)
        persistStorage({ op: 'clear' })
      },
      key: function (i) { return Object.keys(mem)[i] || null },
      get length() { return Object.keys(mem).length },
    }
    try {
      Object.defineProperty(window, 'localStorage', { value: stub, configurable: true })
    } catch (_e) {
      try { window.localStorage = stub } catch (_e2) {}
    }
  }
  installPersistentLocalStorage(initialStorage)
  ensureStorage('sessionStorage')

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      var isDark = ctx.theme === 'dark'
      document.documentElement.setAttribute('data-theme', ctx.theme)
      document.documentElement.setAttribute('data-ds-theme-source', ctx.theme)
      document.documentElement.style.colorScheme = ctx.theme
      if (document.body) {
        if (isDark) document.body.setAttribute('data-ds-dark-theme', '')
        else document.body.removeAttribute('data-ds-dark-theme')
      }
    }
    var vars = ctx.styles && ctx.styles.variables
    if (vars && typeof vars === 'object') {
      var keys = Object.keys(vars)
      for (var i = 0; i < keys.length; i += 1) {
        var k = keys[i]
        if (typeof vars[k] === 'string') {
          document.documentElement.style.setProperty(k, vars[k])
        }
      }
    }
  }

  function postRpc(msg) {
    try { window.parent.postMessage(msg, '*') } catch (_e) {}
  }

  function sendRequest(method, params) {
    var id = nextId++
    return new Promise(function (resolve, reject) {
      pending.set(id, { resolve: resolve, reject: reject })
      postRpc({ jsonrpc: '2.0', id: id, method: method, params: params || {} })
    })
  }

  function makeJsonResponse(status, body) {
    var text = JSON.stringify(body == null ? {} : body)
    return new Response(text, {
      status: status,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    })
  }

  function pump() {
    while (inFlight < MAX_CONCURRENT && queue.length > 0) {
      var job = queue.shift()
      inFlight += 1
      sendRequest('tools/call', { name: 'daemon_api', arguments: job.args })
        .then(function (result) {
          var payload = result && result.structuredContent
          if (!payload && result && Array.isArray(result.content) && result.content[0] && typeof result.content[0].text === 'string') {
            try { payload = JSON.parse(result.content[0].text) } catch (_e) { payload = null }
          }
          if (!payload || typeof payload !== 'object') {
            payload = { status: 502, ok: false, body: { error: 'invalid daemon_api response' } }
          }
          var status = Number(payload.status) || (payload.ok ? 200 : 502)
          job.resolve(makeJsonResponse(status, payload.body))
        })
        .catch(function (err) {
          var message = err && err.message ? err.message : String(err)
          job.resolve(makeJsonResponse(502, { error: message }))
        })
        .finally(function () {
          inFlight -= 1
          pump()
        })
    }
  }

  function callDaemonApi(args) {
    return new Promise(function (resolve) {
      queue.push({ args: args, resolve: resolve })
      pump()
    })
  }

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return
    var msg = event.data
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return
    if (Object.prototype.hasOwnProperty.call(msg, 'id') && (msg.result !== undefined || msg.error !== undefined)) {
      var entry = pending.get(msg.id)
      if (entry) {
        pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else entry.resolve(msg.result)
      }
      return
    }
    if (msg.method === 'ping' && Object.prototype.hasOwnProperty.call(msg, 'id')) {
      postRpc({ jsonrpc: '2.0', id: msg.id, result: {} })
      return
    }
    if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
      applyHostContext(msg.params)
    }
  })

  // Default to dark theme immediately to avoid a white flash before hostContext arrives.
  applyHostContext({ theme: 'dark' })

  var ready = Promise.race([
    sendRequest('ui/initialize', {
      protocolVersion: PROTOCOL_VERSION,
      appInfo: { name: 'eventmem-console', version: '0.7.1' },
      appCapabilities: {},
    }).then(function (res) {
      if (res && res.hostContext) applyHostContext(res.hostContext)
      postRpc({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} })
      return true
    }).catch(function () { return false }),
    new Promise(function (resolve) { setTimeout(function () { resolve(false) }, 5000) }),
  ])

  function splitRouteAndQuery(rawPath) {
    var clean = String(rawPath || '').replace(/^\/+/, '')
    var qIdx = clean.indexOf('?')
    if (qIdx < 0) return { route: clean, query: '' }
    return { route: clean.slice(0, qIdx), query: clean.slice(qIdx + 1) }
  }

  function decodeQueryParam(queryStr, key) {
    if (!queryStr) return ''
    var parts = queryStr.split('&')
    var prefix = key + '='
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i]
      if (part.indexOf(prefix) === 0) {
        try { return decodeURIComponent(part.slice(prefix.length).replace(/\+/g, ' ')) } catch (_e) { return part.slice(prefix.length) }
      }
    }
    return ''
  }

  /**
   * Parse relative or absolute `/api/eventmem?path=...` (DSH client.js) and
   * `/api/<route>?<query>` (direct daemon routes) without breaking on opaque origins.
   */
  function parseApiUrl(input) {
    var raw = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '')
    if (!raw) return null
    var s = raw.trim()
    // Strip same-origin prefix when present (never fail if location.origin is 'null').
    var origin = ''
    try { origin = window.location && window.location.origin && window.location.origin !== 'null' ? window.location.origin : '' } catch (_e) {}
    if (origin && s.indexOf(origin) === 0) {
      s = s.slice(origin.length)
    }
    if (s.indexOf('/api/') === 0) s = s.slice(1)
    if (s.indexOf('api/') !== 0) return null
    var rest = s.slice(4)
    if (rest.indexOf('eventmem?') === 0 || rest === 'eventmem') {
      var qs = rest.indexOf('?') >= 0 ? rest.slice(rest.indexOf('?') + 1) : ''
      var encoded = decodeQueryParam(qs, 'path')
      return splitRouteAndQuery(encoded)
    }
    return splitRouteAndQuery(rest)
  }

  window.__EVENTMEM_MCP_BRIDGE__ = {
    ready: ready,
    callDaemonApi: callDaemonApi,
    parseApiUrl: parseApiUrl,
  }

  window.__EVENTMEM_CONSOLE_MOD__ = null
  window.__ModuleLoader__ = {
    load: function (def) {
      window.__EVENTMEM_CONSOLE_MOD__ = def
    },
  }

  window.fetch = function (input, init) {
    var target = parseApiUrl(input)
    if (!target) {
      return nativeFetch ? nativeFetch(input, init) : Promise.reject(new Error('fetch blocked'))
    }
    var opts = init || {}
    var method = String(opts.method || (input && input.method) || 'GET').toUpperCase()
    var body
    if (method === 'POST') {
      if (typeof opts.body === 'string') {
        try { body = opts.body ? JSON.parse(opts.body) : {} } catch (_e) { body = {} }
      } else if (opts.body && typeof opts.body === 'object') {
        body = opts.body
      } else {
        body = {}
      }
    }
    return ready.then(function () {
      return callDaemonApi({ method: method, route: target.route, query: target.query, body: body })
    })
  }
}

function runMountBootstrap(defaultLang) {
  var React = window.React
  var ReactDOM = window.ReactDOM
  var mod = window.__EVENTMEM_CONSOLE_MOD__
  var rootEl = document.getElementById('root')
  if (!rootEl) return
  if (!React || !ReactDOM || typeof ReactDOM.createRoot !== 'function' || !mod || typeof mod.factory !== 'function') {
    rootEl.textContent = 'eventmem console failed to initialize.'
    return
  }

  var plugin = mod.factory(function (id) {
    if (id === 'react') return React
    if (id === 'react-dom') return ReactDOM
    if (id === 'react-dom/client') return ReactDOM
    throw new Error('Unexpected module require: ' + id)
  })

  var consoleComponent = null
  var localeTables = Object.create(null)
  var lang = /^en/i.test(String(defaultLang || 'zh')) ? 'en' : 'zh'
  var ctx = {
    effect: function (fn) { return fn() },
    locale: {
      register: function (ns, tables) { localeTables[ns] = tables; return function () {} },
      bind: function (ns) {
        return function (text, params) {
          var table = (localeTables[ns] && localeTables[ns][lang]) || {}
          var out = table[text] === undefined ? text : table[text]
          if (params && typeof params === 'object') {
            var keys = Object.keys(params)
            for (var i = 0; i < keys.length; i += 1) {
              var k = keys[i]
              out = out.split('{' + k + '}').join(String(params[k]))
            }
          }
          return out
        }
      },
    },
    slots: {
      inject: function (_name, fn) { fn() },
      register: function (definition, component) {
        if (definition && definition.name === 'main') consoleComponent = component
        return function () {}
      },
    },
  }

  plugin.apply(ctx)
  if (!consoleComponent) {
    rootEl.textContent = 'eventmem console component was not registered.'
    return
  }
  var root = ReactDOM.createRoot(rootEl)
  root.render(React.createElement(consoleComponent, { tr: ctx.locale.bind('eventmem') }))
}

function resolveClientBundlePath() {
  if (existsSync(REPO_DSH_CLIENT)) return REPO_DSH_CLIENT
  if (existsSync(VENDOR_CLIENT)) return VENDOR_CLIENT
  return ''
}

function buildFallbackHtml(baseUrl, detail) {
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>eventmem 记忆后台</title><script>(' +
    escapeCloseTag(runBridgeBootstrap.toString(), 'script') + ')()</script></head>' +
    '<body style="margin:0;padding:24px;background:#0b0b0d;color:#f4f4f5;font-family:system-ui,sans-serif">' +
    '<h1 style="font-size:16px;margin:0 0 8px">eventmem 记忆后台资源缺失</h1>' +
    '<p style="font-size:13px;color:#a1a1aa">daemon: <code>' + escapeHtml(baseUrl) + '</code></p>' +
    '<p style="font-size:12px;color:#f87171">' + escapeHtml(detail) + '</p></body></html>'
}

/**
 * Build the self-contained SEP-1865 MCP App HTML hosting the exact DSH/Hermes React 18 console.
 * @param {any} net
 * @param {any} cfg
 * @returns {Promise<string>}
 */
export async function buildConsoleHtml(net, cfg) {
  const baseUrl = (cfg && cfg.baseUrl) || (net && net.baseUrl) || DEFAULT_BASE_URL
  const lang = (cfg && cfg.lang) || 'zh'
  try {
    const clientPath = resolveClientBundlePath()
    if (!clientPath || !existsSync(VENDOR_REACT) || !existsSync(VENDOR_REACT_DOM)) {
      return buildFallbackHtml(baseUrl, 'missing vendored React 18 or console-client.js')
    }
    const reactJs = readFileSync(VENDOR_REACT, 'utf8')
    const reactDomJs = readFileSync(VENDOR_REACT_DOM, 'utf8')
    const clientJs = readFileSync(clientPath, 'utf8')
    const initialStorage = readConsoleStorage(cfg)
    const serializedStorage = JSON.stringify(initialStorage)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')

    return [
      '<!doctype html>',
      '<html lang="' + (/^en/i.test(lang) ? 'en' : 'zh-CN') + '" data-theme="dark" data-ds-theme-source="dark">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>eventmem 记忆后台</title>',
      '<style>',
      'html, body, #root { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: var(--color-background-primary, #0b0b0d); color: var(--color-text-primary, #f4f4f5); }',
      '*, *::before, *::after { box-sizing: border-box; }',
      '.emc.em-console { width: 100%; height: 100%; }',
      '</style>',
      '<script>(' + escapeCloseTag(runBridgeBootstrap.toString(), 'script') + ')(' + serializedStorage + ')</script>',
      '</head>',
      '<body data-ds-dark-theme="">',
      '<div id="root"></div>',
      '<script>' + escapeCloseTag(reactJs, 'script') + '</script>',
      '<script>' + escapeCloseTag(reactDomJs, 'script') + '</script>',
      '<script>' + escapeCloseTag(clientJs, 'script') + '</script>',
      '<script>(' + escapeCloseTag(runMountBootstrap.toString(), 'script') + ')(' + JSON.stringify(lang) + ')</script>',
      '</body>',
      '</html>',
    ].join('\n')
  } catch (error) {
    return buildFallbackHtml(baseUrl, error && error.message ? error.message : String(error))
  }
}
