// Offline VDOM contract tests for adapters/dsh/client.js setup flows (no external deps).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const CLIENT_PATH = join(HERE, '..', 'adapters', 'dsh', 'client.js')
const CLIENT_SOURCE = readFileSync(CLIENT_PATH, 'utf8')

const WIN_CMD = 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex'
const UNIX_CMD = 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh'

function createVdomHarness() {
  const Fragment = Symbol('Fragment')
  const instances = new Map()
  let activeKey = ''
  let hookIndex = 0
  let rootTree = null
  let rootComponent = null
  let rootProps = null
  const pendingEffects = []
  const cleanups = new Map()

  const depsChanged = (prev, next) => {
    if (!prev || !next || prev.length !== next.length) return true
    return prev.some((value, index) => !Object.is(value, next[index]))
  }

  function ensureHooks() {
    let list = instances.get(activeKey)
    if (!list) {
      list = []
      instances.set(activeKey, list)
    }
    return list
  }

  function renderNode(node, path) {
    if (node === null || node === undefined || typeof node === 'boolean') return null
    if (Array.isArray(node)) {
      return node.map((child, index) => renderNode(child, `${path}.${index}`)).filter((x) => x !== null)
    }
    if (typeof node !== 'object') return String(node)
    if (node.type === Fragment) {
      return (node.props.children || []).map((child, index) => renderNode(child, `${path}.f${index}`))
    }
    if (typeof node.type === 'function') {
      if (node.type.prototype && node.type.prototype.isReactComponent) {
        const inst = new node.type(node.props)
        return renderNode(inst.render(), `${path}.cls`)
      }
      const key = `${path}:${node.type.name || 'fn'}`
      const prevKey = activeKey
      const prevIndex = hookIndex
      activeKey = key
      hookIndex = 0
      const out = node.type(node.props)
      activeKey = prevKey
      hookIndex = prevIndex
      return renderNode(out, `${path}.c`)
    }
    const children = (node.props.children || [])
      .flat(Infinity)
      .map((child, index) => renderNode(child, `${path}.${index}`))
      .filter((x) => x !== null)
    return { type: node.type, props: node.props, children }
  }

  function flushEffects() {
    while (pendingEffects.length) {
      const item = pendingEffects.shift()
      const prevCleanup = cleanups.get(item.id)
      if (typeof prevCleanup === 'function') prevCleanup()
      const nextCleanup = item.fn()
      if (typeof nextCleanup === 'function') cleanups.set(item.id, nextCleanup)
      else cleanups.delete(item.id)
    }
  }

  function rerender() {
    rootTree = renderNode(React.createElement(rootComponent, rootProps), 'root')
    flushEffects()
    return rootTree
  }

  const React = {
    Fragment,
    Component: class Component {
      constructor(props) { this.props = props; this.state = {} }
    },
    createElement(type, props, ...children) {
      const flat = children.length ? children.flat(Infinity) : []
      return { type, props: { ...(props || {}), children: flat } }
    },
    useState(initial) {
      const hooks = ensureHooks()
      const idx = hookIndex++
      if (!(idx in hooks)) {
        hooks[idx] = typeof initial === 'function' ? initial() : initial
      }
      const setState = (next) => {
        const current = hooks[idx]
        const resolved = typeof next === 'function' ? next(current) : next
        if (Object.is(current, resolved)) return
        hooks[idx] = resolved
        rerender()
      }
      return [hooks[idx], setState]
    },
    useRef(initial) {
      const hooks = ensureHooks()
      const idx = hookIndex++
      if (!(idx in hooks)) hooks[idx] = { current: initial }
      return hooks[idx]
    },
    useMemo(factory, deps) {
      const hooks = ensureHooks()
      const idx = hookIndex++
      const prev = hooks[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        hooks[idx] = { deps, value: factory() }
      }
      return hooks[idx].value
    },
    useCallback(fn, deps) {
      return React.useMemo(() => fn, deps)
    },
    useEffect(fn, deps) {
      const hooks = ensureHooks()
      const idx = hookIndex++
      const id = `${activeKey}#${idx}`
      const prev = hooks[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        hooks[idx] = { deps }
        pendingEffects.push({ id, fn })
      }
    },
    useLayoutEffect(fn, deps) {
      return React.useEffect(fn, deps)
    },
  }

  function mount(Component, props) {
    rootComponent = Component
    rootProps = props
    return rerender()
  }

  function unmount() {
    for (const cleanup of cleanups.values()) cleanup()
    cleanups.clear()
  }

  function findAll(tree, predicate, out = []) {
    if (!tree) return out
    if (Array.isArray(tree)) {
      for (const item of tree) findAll(item, predicate, out)
      return out
    }
    if (typeof tree === 'object') {
      if (predicate(tree)) out.push(tree)
      if (Array.isArray(tree.children)) findAll(tree.children, predicate, out)
    }
    return out
  }

  function textOf(tree) {
    if (tree === null || tree === undefined) return ''
    if (typeof tree === 'string' || typeof tree === 'number') return String(tree)
    if (Array.isArray(tree)) return tree.map(textOf).join('')
    if (typeof tree === 'object') return textOf(tree.children)
    return ''
  }

  return { React, mount, unmount, getTree: () => rootTree, findAll, textOf, rerender }
}

function loadClientPlugin({ lang = 'zh', fetchHandler, clipboardWrites }) {
  const docListeners = []
  const fakeDoc = {
    documentElement: { getAttribute: () => null },
    addEventListener: () => {},
    removeEventListener: () => {},
    createElement: () => ({ value: '', style: {}, setAttribute: () => {}, select: () => {}, remove: () => {} }),
  }
  const fakeWindow = {
    document: fakeDoc,
    // Test the existing Setup flow for a user who has already read the guide.
    localStorage: { getItem: () => 'done' },
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    __ModuleLoader__: null,
  }
  let definition = null
  fakeWindow.__ModuleLoader__ = { load(def) { definition = def } }

  globalThis.window = fakeWindow
  globalThis.document = fakeDoc
  globalThis.fetch = fetchHandler
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      clipboard: {
        writeText: async (value) => {
          clipboardWrites.push(value)
        },
      },
    },
    configurable: true,
  })

  // eslint-disable-next-line no-new-func
  new Function('window', 'document', CLIENT_SOURCE)(fakeWindow, fakeDoc)
  assert.ok(definition && typeof definition.factory === 'function', 'client bundle registers factory')

  const harness = createVdomHarness()
  const plugin = definition.factory((id) => {
    if (id === 'react') return harness.React
    throw new Error(`unexpected require(${id})`)
  })

  let ConsoleComponent = null
  const localeTables = {}
  const ctx = {
    effect(fn) { return fn() },
    locale: {
      register(ns, tables) { localeTables[ns] = tables; return () => {} },
      bind(ns) {
        return (text, params) => {
          const table = (localeTables[ns] || {})[lang] || {}
          let out = table[text] === undefined ? text : table[text]
          if (params && typeof params === 'object') {
            for (const [key, value] of Object.entries(params)) {
              out = out.split(`{${key}}`).join(String(value))
            }
          }
          return out
        }
      },
    },
    slots: {
      inject(_name, fn) { fn() },
      register(def, component) {
        if (def.name === 'main') ConsoleComponent = component
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  assert.ok(ConsoleComponent, 'Console component registered')

  return { harness, ConsoleComponent, tr: ctx.locale.bind('eventmem'), docListeners }
}

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

test('disconnected setup renders copyable install commands, local console URL, and retests into connected state', async () => {
  let connected = false
  const calls = []
  const clipboardWrites = []

  const makeSetupPayload = () => connected
    ? {
        adapter: { loaded: true, version: '0.6.0' },
        config: { mode: 'local', baseUrl: 'http://127.0.0.1:9123', tunnel: false, tunnelHost: '', expectDbId: '', tokenFile: '', hasToken: false },
        daemon: { ok: true, schema: 12, db: 'events.db', dbId: '0123456789abcdef', instanceId: 'inst1234', api: 1, auth: 'none', capabilities: { embedding: false, decision: false }, consoleUrl: 'http://127.0.0.1:9123' },
        error: '',
        checks: [
          { id: 'adapter', label: '适配器已加载', state: 'ok', detail: 'dsh-eventmem 0.6.0' },
          { id: 'daemon', label: '记忆服务', state: 'ok', detail: 'schema 12' },
          { id: 'embedding', label: '向量检索', state: 'warn', detail: 'optional · not configured, recall uses FTS5' },
          { id: 'decision', label: '关系后端', state: 'warn', detail: 'optional · no decision backend, no new edges' },
        ],
        installHints: null,
      }
    : {
        adapter: { loaded: true, version: '0.6.0' },
        config: { mode: 'local', baseUrl: 'http://127.0.0.1:9123', tunnel: false, tunnelHost: '', expectDbId: '', tokenFile: '', hasToken: false },
        daemon: null,
        error: 'connect ECONNREFUSED 127.0.0.1:9123',
        checks: [
          { id: 'adapter', label: '适配器已加载', state: 'ok', detail: 'dsh-eventmem 0.6.0' },
          { id: 'daemon', label: '记忆服务', state: 'bad', detail: 'connect ECONNREFUSED 127.0.0.1:9123' },
        ],
        installHints: {
          windows: WIN_CMD,
          unix: UNIX_CMD,
          consoleUrl: 'http://127.0.0.1:9123',
          commands: [
            { id: 'windows', label: 'Windows (PowerShell)', command: WIN_CMD },
            { id: 'unix', label: 'Linux / macOS', command: UNIX_CMD },
          ],
        },
      }

  const fetchHandler = async (url) => {
    const route = new URL(url, 'http://localhost/').searchParams.get('path') || ''
    calls.push(route)
    if (route === 'setup') return { ok: true, status: 200, json: async () => makeSetupPayload() }
    if (!connected && (route === 'health' || route === 'status' || route === 'stats' || route === 'mem/archive' || route === 'models')) {
      return { ok: false, status: 502, json: async () => ({ error: 'daemon unreachable' }) }
    }
    if (route === 'health') return { ok: true, status: 200, json: async () => ({ status: 'ok', schema: 12, instance_id: 'inst1234', db: 'events.db' }) }
    if (route === 'status') return { ok: true, status: 200, json: async () => ({ ok: true, backends: [], runs: [], schedule: { mode: 'interval', poll_seconds: 60 } }) }
    if (route === 'stats') return { ok: true, status: 200, json: async () => ({ events: 0, edges: 0, kinds: {}, projects: [] }) }
    if (route === 'mem/archive') return { ok: true, status: 200, json: async () => ({ preferences: { configured: false, text: '' }, projects: [], sessions: [] }) }
    if (route === 'models') return { ok: true, status: 200, json: async () => ({ llama: {}, models: [] }) }
    if (route === 'job') return { ok: true, status: 200, json: async () => ({ job: { state: 'idle' } }) }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'zh', fetchHandler, clipboardWrites })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)

    let tree = harness.getTree()
    let text = harness.textOf(tree)
    assert.ok(text.includes(WIN_CMD), 'renders Windows install command while disconnected')
    assert.ok(text.includes(UNIX_CMD), 'renders Linux/macOS install command while disconnected')
    assert.ok(text.includes('http://127.0.0.1:9123'), 'renders local console URL while disconnected')

    const copyWin = harness.findAll(tree, (n) => n.type === 'button' && n.props['data-copy'] === 'windows')[0]
    const copyUnix = harness.findAll(tree, (n) => n.type === 'button' && n.props['data-copy'] === 'unix')[0]
    const retestBtn = harness.findAll(tree, (n) => n.type === 'button' && n.props['data-retest'] === 'setup')[0]
    assert.ok(copyWin && copyUnix, 'renders one-click copy buttons for both OS commands')
    assert.ok(retestBtn, 'renders explicit retest button while disconnected')

    await copyWin.props.onClick()
    assert.equal(clipboardWrites[0], WIN_CMD)
    assert.equal(harness.textOf(harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-copy'] === 'windows')[0]), '已复制')

    await copyUnix.props.onClick()
    assert.equal(clipboardWrites[1], UNIX_CMD)

    // Bring mock daemon online and click the explicit retest button.
    connected = true
    const setupCallsBefore = calls.filter((c) => c === 'setup').length
    await retestBtn.props.onClick()
    await settle(40)
    const setupCallsAfter = calls.filter((c) => c === 'setup').length
    assert.ok(setupCallsAfter > setupCallsBefore, 'retest button triggers a fresh setup probe')

    tree = harness.getTree()
    assert.equal(harness.findAll(tree, (n) => n.props && n.props['data-copy']).length, 0, 'install commands hide once connected')
    const warning = harness.findAll(tree, (n) => n.props && n.props['data-setup-warning'] === 'capabilities')[0]
    assert.ok(warning, 'connected capability warning renders when embedding/decision are warn')
    const link = harness.findAll(warning, (n) => n.type === 'a' && n.props['data-console-link'] === 'local')[0]
    assert.ok(link, 'obvious local console link renders in connected warning')
    assert.equal(link.props.href, 'http://127.0.0.1:9123')

    // Built-in model setup toggle should be available for decision warning and call existing routes.
    const modelToggle = harness.findAll(warning, (n) => n.type === 'button' && n.props['data-toggle-models'] === 'setup')[0]
    assert.ok(modelToggle, 'decision warning offers built-in model setup toggle')
    modelToggle.props.onClick()
    await settle(30)
    assert.ok(calls.includes('models') && calls.includes('job'), 'built-in model setup uses existing models and job routes')
  } finally {
    harness.unmount()
  }
})

test('connected setup in English translates labels, hides warning when embedding+decision ok, and shows link on embedding-only warning', async () => {
  let caps = { embedding: false, decision: true }
  const clipboardWrites = []

  const fetchHandler = async (url) => {
    const route = new URL(url, 'http://localhost/').searchParams.get('path') || ''
    if (route === 'setup') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          adapter: { loaded: true, version: '0.6.0' },
          config: { mode: 'local', baseUrl: 'http://127.0.0.1:9123', tunnel: false, tunnelHost: '', expectDbId: '', tokenFile: '', hasToken: false },
          daemon: { ok: true, schema: 12, db: 'events.db', dbId: '0123456789abcdef', instanceId: 'inst1234', api: 1, auth: 'none', capabilities: caps, consoleUrl: 'http://127.0.0.1:9123' },
          error: '',
          checks: [
            { id: 'adapter', label: '适配器已加载', state: 'ok', detail: 'dsh-eventmem 0.6.0' },
            { id: 'daemon', label: '记忆服务', state: 'ok', detail: 'schema 12' },
            { id: 'embedding', label: '向量检索', state: caps.embedding ? 'ok' : 'warn', detail: caps.embedding ? 'encoder available' : 'optional · not configured, recall uses FTS5' },
            { id: 'decision', label: '关系后端', state: caps.decision ? 'ok' : 'warn', detail: caps.decision ? 'configured' : 'optional · no decision backend, no new edges' },
          ],
          installHints: null,
        }),
      }
    }
    if (route === 'health') return { ok: true, status: 200, json: async () => ({ status: 'ok', schema: 12, instance_id: 'inst1234', db: 'events.db' }) }
    if (route === 'status') return { ok: true, status: 200, json: async () => ({ ok: true, backends: [], runs: [], schedule: { mode: 'interval', poll_seconds: 60 } }) }
    if (route === 'stats') return { ok: true, status: 200, json: async () => ({ events: 0, edges: 0, kinds: {}, projects: [] }) }
    if (route === 'mem/archive') return { ok: true, status: 200, json: async () => ({ preferences: { configured: false, text: '' }, projects: [], sessions: [] }) }
    if (route === 'models') return { ok: true, status: 200, json: async () => ({ llama: {}, models: [] }) }
    return { ok: true, status: 200, json: async () => ({}) }
  }

  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'en', fetchHandler, clipboardWrites })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)

    // Open Engine -> Service connection drawer manually when connected.
    const engineTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'engine')[0]
    assert.ok(engineTab)
    engineTab.props.onClick()
    await settle(20)
    const connBrick = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props.className && String(n.props.className).includes('ems-brick') && harness.textOf(n).includes('Service connection'))[0]
    assert.ok(connBrick, 'Service connection brick is rendered in English')
    connBrick.props.onClick()
    await settle(20)

    let tree = harness.getTree()
    const warning = harness.findAll(tree, (n) => n.props && n.props['data-setup-warning'] === 'capabilities')[0]
    assert.ok(warning, 'embedding-only warning renders warning block')
    assert.ok(harness.textOf(warning).includes('Open local console (http://127.0.0.1:9123)'))
    assert.equal(harness.findAll(warning, (n) => n.props && n.props['data-toggle-models'] === 'setup').length, 0,
      'model setup toggle is omitted when decision is already ok')

    // Enable embedding too, re-check, and confirm warning disappears.
    caps = { embedding: true, decision: true }
    const refreshBtn = harness.findAll(tree, (n) => n.type === 'button' && harness.textOf(n) === 'Check again')[0]
    assert.ok(refreshBtn)
    await refreshBtn.props.onClick()
    await settle(30)
    tree = harness.getTree()
    assert.equal(harness.findAll(tree, (n) => n.props && n.props['data-setup-warning'] === 'capabilities').length, 0,
      'warning disappears when both embedding and decision are ok')
  } finally {
    harness.unmount()
  }
})
