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
  let visitedKeys = new Set()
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
      visitedKeys.add(key)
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
    if (node.props && node.props.ref && typeof node.props.ref === 'object' && node.props.ref.current === null && typeof globalThis.document !== 'undefined') {
      node.props.ref.current = {
        ownerDocument: globalThis.document,
        classList: { contains: () => false },
        style: { setProperty: () => {}, removeProperty: () => {} },
        contains: () => false,
        focus: () => {},
        getAttribute: () => null,
        setAttribute: () => {},
        removeAttribute: () => {},
        closest: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
      }
    }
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
    visitedKeys = new Set()
    rootTree = renderNode(React.createElement(rootComponent, rootProps), 'root')
    for (const key of [...instances.keys()]) {
      if (!visitedKeys.has(key)) {
        instances.delete(key)
        for (const [cid, fn] of [...cleanups.entries()]) {
          if (cid.startsWith(`${key}#`)) {
            fn()
            cleanups.delete(cid)
          }
        }
      }
    }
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
    defaultView: null,
    documentElement: { getAttribute: () => null, classList: { contains: () => false } },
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
  fakeDoc.defaultView = fakeWindow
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
    assert.equal(harness.findAll(warning, (n) => n.props && n.props['data-console-link'] === 'local').length, 0,
      'connected setup warning does not send users to standalone Web console')

    // Built-in local model setup CTA should open local models and call models/job/config/status routes.
    const modelToggle = harness.findAll(warning, (n) => n.type === 'button' && n.props['data-toggle-models'] === 'setup')[0]
    assert.ok(modelToggle, 'connected warning offers local model setup CTA')
    modelToggle.props.onClick()
    await settle(30)
    assert.ok(calls.includes('models') && calls.includes('job'), 'local model setup uses existing models and job routes')
    assert.ok(harness.findAll(harness.getTree(), (n) => n.props && n.props['data-models-quick'] === 'true').length > 0,
      'clicking setup warning CTA renders local Models panel')
  } finally {
    harness.unmount()
  }
})

test('connected setup in English translates labels, hides warning when embedding+decision ok, and shows local models CTA on embedding-only warning', async () => {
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
    const engineTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'settings')[0]
    assert.ok(engineTab)
    engineTab.props.onClick()
    await settle(20)
    const scheduleTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'schedule')[0]
    assert.ok(scheduleTab, 'Schedule subtab is rendered')
    scheduleTab.props.onClick()
    await settle(20)
    const connBrick = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props.className && String(n.props.className).includes('ems-brick') && harness.textOf(n).includes('Service connection'))[0]
    assert.ok(connBrick, 'Service connection brick is rendered in English')
    connBrick.props.onClick()
    await settle(20)

    let tree = harness.getTree()
    const warning = harness.findAll(tree, (n) => n.props && n.props['data-setup-warning'] === 'capabilities')[0]
    assert.ok(warning, 'embedding-only warning renders warning block')
    assert.equal(harness.findAll(warning, (n) => n.props && n.props['data-console-link'] === 'local').length, 0,
      'connected embedding-only warning does not send users to standalone Web console')
    const modelToggle = harness.findAll(warning, (n) => n.type === 'button' && n.props['data-toggle-models'] === 'setup')[0]
    assert.ok(modelToggle, 'embedding-only warning also offers local model setup CTA')
    assert.equal(harness.textOf(modelToggle), 'Open local model setup')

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

const BLACKLISTED_SHARED = [
  'decision.backends',
  'decision.url',
  'embedding_only',
  'auto_activate',
  'runtime_only',
  'skip_llama',
  'llama_url',
  'api_key_env',
  'base_url',
]
const BLACKLISTED_EN_ONLY = ['hf-mirror', 'china', 'domestic']

function makeConnectedFetch({
  modelsPayload,
  configPayload,
  statusPayload,
  packsPayload,
  onPost,
  jobSequence,
}) {
  const calls = []
  let jobIndex = 0
  const fetchHandler = async (url, init = {}) => {
    const route = new URL(url, 'http://localhost/').searchParams.get('path') || ''
    const method = (init && init.method) || 'GET'
    const body = init && init.body ? JSON.parse(init.body) : null
    calls.push({ route, method, body })
    if (method === 'POST' && onPost) {
      const custom = await onPost(route, body)
      if (custom) return custom
    }
    if (route === 'setup') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          adapter: { loaded: true, version: '0.6.0' },
          config: { mode: 'local', baseUrl: 'http://127.0.0.1:9123', tunnel: false, tunnelHost: '', expectDbId: '', tokenFile: '', hasToken: false },
          daemon: { ok: true, schema: 12, db: 'events.db', dbId: '0123456789abcdef', instanceId: 'inst1234', api: 1, auth: 'none', capabilities: { embedding: true, decision: true }, consoleUrl: 'http://127.0.0.1:9123' },
          error: '',
          checks: [
            { id: 'adapter', label: '适配器已加载', state: 'ok', detail: 'dsh-eventmem 0.6.0' },
            { id: 'daemon', label: '记忆服务', state: 'ok', detail: 'schema 12' },
            { id: 'embedding', label: '向量检索', state: 'ok', detail: 'ready' },
            { id: 'decision', label: '关系后端', state: 'ok', detail: 'configured' },
          ],
          installHints: null,
        }),
      }
    }
    if (route === 'health') return { ok: true, status: 200, json: async () => ({ status: 'ok', schema: 12, instance_id: 'inst1234', db: 'events.db' }) }
    if (route === 'status') return { ok: true, status: 200, json: async () => (typeof statusPayload === 'function' ? statusPayload() : statusPayload) }
    if (route === 'config') return { ok: true, status: 200, json: async () => (typeof configPayload === 'function' ? configPayload() : configPayload) }
    if (route === 'stats') return { ok: true, status: 200, json: async () => ({ events: 0, edges: 0, kinds: {}, projects: [] }) }
    if (route === 'mem/archive') return { ok: true, status: 200, json: async () => ({ preferences: { configured: false, text: '' }, projects: [], sessions: [] }) }
    if (route === 'models') return { ok: true, status: 200, json: async () => (typeof modelsPayload === 'function' ? modelsPayload() : modelsPayload) }
    if (route === 'packs') return { ok: true, status: 200, json: async () => (typeof packsPayload === 'function' ? packsPayload() : (packsPayload || { dir: '/tmp/packs', packs: [], problems: [] })) }
    if (route === 'job') {
      const seq = typeof jobSequence === 'function' ? jobSequence() : jobSequence
      const current = Array.isArray(seq) ? seq[Math.min(jobIndex++, seq.length - 1)] : (seq || { state: 'idle' })
      return { ok: true, status: 200, json: async () => ({ job: current }) }
    }
    if (route === 'install') return { ok: true, status: 202, json: async () => ({ job: { state: 'running', phase: '准备中', step: 1, steps_total: 3, done: 0, total: 0 } }) }
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  return { fetchHandler, calls }
}

const DEFAULT_PRESETS = {
  embedding: { 'qwen3-embedding-0.6b': { label: 'Qwen3-Embedding-0.6B', size: '~0.63 GB' } },
  decision: { lev: { label: 'Lev', repo: 'ggml-org/lev-GGUF', quant: 'Q4_K_M', size: '~3.03 GB' } },
  mirrors: {
    huggingface: { label: 'Hugging Face', endpoint: 'https://huggingface.co' },
    'hf-mirror': { label: 'HF Mirror (hf-mirror.com)', endpoint: 'https://hf-mirror.com' },
  },
  external_templates: {
    lmstudio: { label: 'LM Studio', base_url: 'http://127.0.0.1:1234', model: 'lev', protocol: 'systemone', external: true },
    'local-judge': { label: 'Local judge', base_url: 'http://127.0.0.1:18090', model: 'local-judge', protocol: 'systemone', external: true },
    startlux: { label: 'StartLux', base_url: 'http://127.0.0.1:18090', model: 'StartLux-Decision-v1.1-4B-Instant', protocol: 'systemone', external: true },
    typesafe: { label: 'TypeSafe', base_url: 'https://api.typesafe.ai', model: 'jev-latest', api_key_env: 'TYPESAFE_API_KEY', protocol: 'systemone' },
    'openai-compatible': { label: 'OpenAI-compatible', base_url: '', model: '', protocol: 'openai-decisions', external: true, api_key_env: '' },
  },
}

test('DSH Models & runtime drawer in zh supports mirror selector, quick install bodies, remote/local readiness, progress, and refresh', async () => {
  const clipboardWrites = []
  let activeChain = ['typesafe']
  let activeBackends = [
    { name: 'typesafe', kind: 'external', url: 'https://api.typesafe.ai', in_chain: true, running: null, needs_key: false },
  ]
  let embReady = false
  let currentJob = { state: 'idle' }

  const { fetchHandler, calls } = makeConnectedFetch({
    modelsPayload: () => ({
      llama: {},
      models: [],
      embedding: { ready: embReady, dir: '/tmp/models/qwen3', files: embReady ? ['model_int8.onnx', 'tokenizer.json'] : [], reason: embReady ? '' : 'missing model_int8.onnx' },
      presets: DEFAULT_PRESETS,
    }),
    configPayload: () => ({ effective: { decision: { backends: activeChain } } }),
    statusPayload: () => ({ ok: true, backends: activeBackends, runs: [] }),
    jobSequence: () => currentJob,
    onPost: async (route, body) => {
      if (route === 'install') {
        currentJob = { state: 'running', phase: 'llama.cpp', label: 'llama-bin.zip', step: 2, steps_total: 3, done: 50_000_000, total: 100_000_000 }
        return { ok: true, status: 202, json: async () => ({ job: currentJob }) }
      }
      return null
    },
  })

  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'zh', fetchHandler, clipboardWrites })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)

    const engineTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'settings')[0]
    engineTab.props.onClick()
    await settle(40)

    let tree = harness.getTree()
    const embedSection = harness.findAll(tree, (n) => n.props && n.props['data-model-section'] === 'embed')[0]
    assert.ok(embedSection, 'inline Embedding section renders in zh')
    const embedText = harness.textOf(embedSection)
    assert.ok(embedText.includes('Qwen3-0.6B Embedding'), 'shows Qwen3-0.6B Embedding label')
    assert.equal(embedText.includes('推荐组合'), false, 'no recommended bundle copy in Embedding tab')
    assert.equal(embedText.includes('llama.cpp'), false, 'no llama.cpp in Embedding tab')
    assert.equal(embedText.includes('GGUF'), false, 'no GGUF models in Embedding tab')
    for (const bad of BLACKLISTED_SHARED) {
      assert.equal(embedText.includes(bad), false, `zh embedding copy must not display ${bad}`)
    }

    // Mirror selector in zh Embedding tab has HF official, domestic hf-mirror, and custom.
    const mirrorToggle = harness.findAll(embedSection, (n) => n.type === 'button' && String(n.props['aria-label'] || '').startsWith('下载源:'))[0]
    assert.ok(mirrorToggle, 'mirror selector toggle renders')
    mirrorToggle.props.onClick()
    await settle(10)
    const mirrorList = harness.findAll(harness.getTree(), (n) => n.props && n.props['aria-label'] === '下载源' && n.props.role === 'group')[0]
    const mirrorLabels = harness.findAll(mirrorList, (n) => n.type === 'button').map((b) => harness.textOf(b))
    assert.equal(mirrorLabels.length, 3, 'zh mirror selector has 3 options (official, hf-mirror, custom)')
    assert.ok(mirrorLabels.some((lbl) => lbl.includes('Hugging Face（官方）')))
    assert.ok(mirrorLabels.some((lbl) => lbl.includes('国内镜像（hf-mirror.com）')))
    assert.ok(mirrorLabels.includes('自定义地址'))

    // Pick domestic hf-mirror and trigger Qwen3-0.6B Embedding install.
    const hfMirrorOpt = harness.findAll(mirrorList, (n) => n.type === 'button' && harness.textOf(n).includes('国内镜像（hf-mirror.com）'))[0]
    hfMirrorOpt.props.onClick()
    await settle(10)

    const embBtn = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-install-mode'] === 'embedding_only')[0]
    assert.equal(harness.textOf(embBtn), '一键安装 Qwen3-0.6B Embedding')
    assert.equal(embBtn.props.disabled, false)
    await embBtn.props.onClick()
    await settle(30)

    const embPost = calls.filter((c) => c.route === 'install' && c.method === 'POST').at(-1)
    assert.deepEqual(embPost.body, {
      mode: 'embedding_only',
      auto_activate: false,
      endpoint: 'https://hf-mirror.com',
    })

    // Verify progress step, file, and download totals render while running.
    tree = harness.getTree()
    const progressEl = harness.findAll(tree, (n) => n.props && n.props['data-job-progress'] === 'embed')[0]
    assert.ok(progressEl, 'progress panel renders while running')
    const progressText = harness.textOf(progressEl)
    assert.ok(progressText.includes('步骤 2/3'), 'renders step progress')
    assert.ok(progressText.includes('llama-bin.zip'), 'renders active file label')
    assert.ok(progressText.includes('50.0 MB / 100.0 MB (50%)'), 'renders download MB totals and percent')

    // Complete job: Embedding button must become disabled with "已安装 Qwen3-0.6B Embedding".
    const callsBeforeDone = calls.length
    embReady = true
    activeChain = ['lev']
    activeBackends = [{ name: 'lev', kind: 'self', running: true, port: 18080, in_chain: true }]
    currentJob = { state: 'done', phase: '完成', step: 3, steps_total: 3, done: 100_000_000, total: 100_000_000 }
    await settle(1300)

    const afterRoutes = calls.slice(callsBeforeDone).map((c) => c.route)
    assert.ok(afterRoutes.includes('models'), 'refreshes models on completion')
    assert.ok(afterRoutes.includes('config'), 'refreshes config on completion')
    assert.ok(afterRoutes.includes('stats'), 'refreshes stats on completion')
    const embBtnDone = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-install-mode'] === 'embedding_only')[0]
    assert.equal(embBtnDone.props.disabled, true, 'installed Qwen3-0.6B Embedding button is greyed out')
    assert.equal(harness.textOf(embBtnDone), '已安装 Qwen3-0.6B Embedding')

    // Switch to Edge judgments tab and trigger independent local judge model install.
    const decisionTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'decision')[0]
    decisionTab.props.onClick()
    await settle(20)
    const decLocal = harness.findAll(harness.getTree(), (n) => n.props && n.props['data-decision-local'] !== undefined)[0]
    assert.ok(decLocal, 'collapsible local judge section renders under Edge judgments')
    assert.ok(harness.textOf(decLocal).includes('本地判别模型与运行时'))
    const decBtn = harness.findAll(decLocal, (n) => n.type === 'button' && n.props['data-install-mode'] === 'decision')[0]
    assert.equal(harness.textOf(decBtn), '一键安装 Lev (Q4_K_M) 判别模型')
    await decBtn.props.onClick()
    await settle(30)
    const decPost = calls.filter((c) => c.route === 'install' && c.method === 'POST').at(-1)
    assert.deepEqual(decPost.body, {
      mode: 'decision',
      auto_activate: true,
      endpoint: 'https://hf-mirror.com',
    })
  } finally {
    harness.unmount()
  }
})

test('DSH Models & runtime drawer in en enforces mirror/button labels, no blacklisted strings, advanced options, and older daemon guard', async () => {
  const clipboardWrites = []
  let includePresets = true
  const { fetchHandler, calls } = makeConnectedFetch({
    modelsPayload: () => ({
      llama: { build: 'b5000', asset: 'llama-linux-x64.zip', binary: '/opt/llama-server' },
      models: [{ repo: 'ggml-org/lev-GGUF', file: 'lev-Q4_K_M.gguf', size: 3_030_000_000 }],
      embedding: { ready: true, dir: '/tmp/models/qwen3', files: ['model_int8.onnx', 'tokenizer.json'] },
      ...(includePresets ? { presets: DEFAULT_PRESETS } : {}),
    }),
    configPayload: { effective: { decision: { backends: ['lev'] } } },
    statusPayload: { ok: true, backends: [{ name: 'lev', kind: 'self', running: true, port: 18080, in_chain: true }], runs: [] },
    jobSequence: { state: 'idle' },
  })

  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'en', fetchHandler, clipboardWrites })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)

    const engineTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'settings')[0]
    engineTab.props.onClick()
    await settle(40)

    // Embedding tab: ready -> disabled & labeled 'Qwen3-0.6B Embedding installed'; no llama.cpp / GGUF / bundle.
    const embedSection = harness.findAll(harness.getTree(), (n) => n.props && n.props['data-model-section'] === 'embed')[0]
    assert.ok(embedSection, 'inline Embedding section renders in en')
    const embedBtn = harness.findAll(embedSection, (n) => n.type === 'button' && n.props['data-install-mode'] === 'embedding_only')[0]
    assert.equal(embedBtn.props.disabled, true, 'installed Embedding button is disabled')
    assert.equal(harness.textOf(embedBtn), 'Qwen3-0.6B Embedding installed')
    const embedText = harness.textOf(embedSection).toLowerCase()
    assert.equal(embedText.includes('llama.cpp'), false)
    assert.equal(embedText.includes('gguf'), false)
    assert.equal(embedText.includes('recommended bundle'), false)

    // Edge judgments tab: collapsible local judge model & runtime section.
    const decisionTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'decision')[0]
    decisionTab.props.onClick()
    await settle(30)
    const decLocal = harness.findAll(harness.getTree(), (n) => n.props && n.props['data-decision-local'] !== undefined)[0]
    assert.ok(decLocal, 'local judge section renders under Edge judgments in en')
    const decText = harness.textOf(decLocal)
    assert.ok(decText.includes('Local judge model & runtime'))
    assert.ok(decText.includes('Install Lev (Q4_K_M) Judge Model'))
    assert.ok(decText.includes('lev-Q4_K_M.gguf'))
    assert.equal(decText.toLowerCase().includes('recommended bundle'), false)
    const lowerEnText = decText.toLowerCase()
    for (const bad of [...BLACKLISTED_SHARED, ...BLACKLISTED_EN_ONLY]) {
      assert.equal(lowerEnText.includes(bad), false, `en local judge section must not display ${bad}`)
    }
    const runtimeBtn = harness.findAll(decLocal, (n) => n.type === 'button' && n.props['data-install-mode'] === 'runtime_only')[0]
    assert.ok(runtimeBtn, 'runtime_only button present in advanced options')
    await runtimeBtn.props.onClick()
    await settle(20)
    const runtimePost = calls.filter((c) => c.route === 'install' && c.method === 'POST').at(-1)
    assert.deepEqual(runtimePost.body, {
      mode: 'runtime_only',
      runtime_only: true,
    })
  } finally {
    harness.unmount()
  }
})

test('DSH model and backend drawers share live external templates and preserve the raw YAML editor', async () => {
  const clipboardWrites = []
  const { fetchHandler, calls } = makeConnectedFetch({
    modelsPayload: { llama: {}, models: [], embedding: { ready: true }, presets: DEFAULT_PRESETS },
    configPayload: { effective: { decision: { backends: ['lev'] } } },
    statusPayload: { ok: true, backends: [{ name: 'lev', kind: 'self', running: true, port: 18080, in_chain: true }], runs: [] },
    packsPayload: { dir: '/tmp/packs', packs: [{ name: 'lev', kind: 'self', protocol: 'systemone', model: 'lev', in_chain: true, running: true, port: 18080, config: 'protocol: systemone\n' }], problems: [] },
  })

  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'en', fetchHandler, clipboardWrites })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)

    const engineTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'settings')[0]
    engineTab.props.onClick()
    await settle(20)
    const decisionTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'decision')[0]
    assert.ok(decisionTab, 'Relation judging subtab is rendered')
    decisionTab.props.onClick()
    await settle(20)
    const newBackendBtn = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-new-backend'] !== undefined)[0]
    assert.ok(newBackendBtn)
    newBackendBtn.props.onClick()
    await settle(40)

    // Switch template to TypeSafe (remote) and submit.
    const tplToggle = harness.findAll(harness.getTree(), (n) => n.type === 'button' && String(n.props['aria-label'] || '').startsWith('Template:'))[0]
    assert.ok(tplToggle)
    tplToggle.props.onClick()
    await settle(10)
    const tplList = harness.findAll(harness.getTree(), (n) => n.props && n.props['aria-label'] === 'Template' && n.props.role === 'group')[0]
    const tplOptions = harness.findAll(tplList, (n) => n.type === 'button').map((b) => harness.textOf(b))
    assert.ok(tplOptions.some((x) => x.includes('LM Studio')), 'includes LM Studio template')
    assert.ok(tplOptions.some((x) => x.includes('Local judge')), 'includes Local judge template')
    assert.ok(tplOptions.some((x) => x.includes('TypeSafe')), 'includes TypeSafe template')
    assert.ok(tplOptions.some((x) => x.includes('OpenAI-compatible')), 'includes OpenAI-compatible template')

    harness.findAll(tplList, (n) => n.type === 'button' && harness.textOf(n).includes('TypeSafe'))[0].props.onClick()
    await settle(10)
    await harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-create-external'] === 'backend')[0].props.onClick()
    await settle(20)
    const tsPost = calls.filter((c) => c.route === 'packs' && c.method === 'POST').at(-1)
    assert.deepEqual(tsPost.body, {
      name: 'typesafe',
      template: 'typesafe',
      base_url: 'https://api.typesafe.ai',
      model: 'jev-latest',
      api_key_env: 'TYPESAFE_API_KEY',
      auto_activate: true,
    })

    // Verify no blacklisted internal identifiers in external template UI text.
    const extForm = harness.findAll(harness.getTree(), (n) => n.props && n.props['data-external-template-form'] === 'true')[0]
    assert.ok(extForm, 'external template form renders')
    const extText = harness.textOf(extForm)
    for (const bad of BLACKLISTED_SHARED) {
      assert.equal(extText.includes(bad), false, `Backend external template UI must not display ${bad}`)
    }

    // Verify create-only drawer shows New backend and Raw config.yaml mode remains intact.
    const drawerText = harness.textOf(harness.findAll(harness.getTree(), (n) => n.props && n.props.role === 'dialog')[0])
    assert.ok(drawerText.includes('New backend'), 'shows New backend create-only drawer')
    const rawBtn = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-backend-mode'] === 'raw')[0]
    rawBtn.props.onClick()
    await settle(10)
    assert.ok(harness.findAll(harness.getTree(), (n) => n.type === 'textarea').length > 0, 'preserves Raw config.yaml editor')
  } finally {
    harness.unmount()
  }
})

test('OpenAI embedding does not claim Qwen3-0.6B Embedding is installed or lock install button', async () => {
  const { fetchHandler } = makeConnectedFetch({
    modelsPayload: {
      llama: {},
      models: [],
      embedding: { ready: true, backend: 'openai', model: 'text-embedding-3-small' },
      presets: DEFAULT_PRESETS,
    },
    configPayload: { effective: { decision: { backends: [] } } },
    statusPayload: { ok: true, backends: [], runs: [] },
    packsPayload: { dir: '/tmp/packs', packs: [], problems: [] },
  })
  const { harness, ConsoleComponent, tr } = loadClientPlugin({ lang: 'zh', fetchHandler })
  try {
    harness.mount(ConsoleComponent, { tr })
    await settle(40)
    const settingsTab = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-segment'] === 'settings')[0]
    settingsTab.props.onClick()
    await settle(20)
    const installBtn = harness.findAll(harness.getTree(), (n) => n.type === 'button' && n.props['data-install-mode'] === 'embedding_only')[0]
    assert.ok(installBtn, 'embedding install button is rendered')
    assert.equal(installBtn.props.disabled, false, 'OpenAI embedding must not disable local Qwen3 install button')
    assert.equal(harness.textOf(installBtn).includes('已安装 Qwen3-0.6B Embedding'), false)
  } finally {
    harness.unmount()
  }
})
