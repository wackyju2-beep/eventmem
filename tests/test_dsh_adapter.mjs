// DSH adapter contract tests: defaults, package metadata, daemon identity, token, setup.
// Run: node tests/test_dsh_adapter.mjs   (no dependencies; Node 20+)
import assert from 'node:assert/strict'
import spaces from '../shared/theme/spaces.js'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  ADAPTER_VERSION, DEFAULTS, normalizeDraft, publicConfig, resolveConfig,
} from '../adapters/dsh/lib/config.js'
import { Net } from '../adapters/dsh/lib/net.js'
import { SessionBook } from '../adapters/dsh/lib/state.js'
import { apply } from '../adapters/dsh/index.js'
import { saveSetup, setupSnapshot, testDraft } from '../adapters/dsh/lib/setup.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const PKG = JSON.parse(readFileSync(join(HERE, '..', 'adapters', 'dsh', 'package.json'), 'utf8'))
const PATCH = readFileSync(join(HERE, '..', 'adapters', 'dsh', 'cordis.patch.yml'), 'utf8')

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    failed += 1
    console.error('FAIL ' + name)
    console.error(error && error.stack ? error.stack : error)
  }
}

await test('SessionBook prunes the least recently accessed session', () => {
  const book = new SessionBook()
  const active = book.ensure('active')
  active.project = 'preserved'
  book.ensure('idle')
  assert.equal(book.get('active'), active)
  book.ensure('new')
  book.prune(2)
  assert.deepEqual([...book.bySession.keys()], ['active', 'new'])
  assert.equal(book.ensure('active').project, 'preserved')
})

// ------------------------------------------------------------------ defaults

await test('defaults are local: no SSH host from anyone machine', () => {
  const cfg = resolveConfig({})
  assert.equal(cfg.tunnel, false)
  assert.equal(cfg.tunnelHost, '')
  assert.equal(cfg.mode, 'local')
  assert.equal(cfg.baseUrl, 'http://127.0.0.1:9123')
  assert.equal(DEFAULTS.tunnel, false)
  assert.equal(DEFAULTS.tunnelHost, '')
})

await test('recall timeout tolerates a cold local daemon', () => {
  assert.equal(DEFAULTS.recallTimeoutMs, 30000)
})

await test('old tunnel:true rows still mean remote', () => {
  const cfg = resolveConfig({ tunnel: true, tunnelHost: 'box' })
  assert.equal(cfg.tunnel, true)
  assert.equal(cfg.mode, 'remote')
})

await test('mode wins over a stale tunnel flag', () => {
  assert.equal(resolveConfig({ mode: 'local', tunnel: true, tunnelHost: 'box' }).tunnel, false)
  assert.equal(resolveConfig({ mode: 'remote', tunnel: false, tunnelHost: 'box' }).tunnel, true)
  assert.equal(resolveConfig({ tunnel: false }).tunnel, false)
})

await test('bundled patch is local and opens no tunnel', () => {
  // Comments in the patch discuss remote mode; only the shipped config lines count.
  const shipped = PATCH.split('\n').filter((line) => !line.trim().startsWith('#'))
  assert.ok(shipped.some((line) => /^\s*mode:\s*local\s*$/.test(line)), 'mode: local')
  assert.ok(!shipped.some((line) => /^\s*tunnelHost:/.test(line)), 'no host is shipped')
  assert.ok(!shipped.some((line) => /^\s*tunnel:\s*true/.test(line)), 'no tunnel is shipped')
  assert.ok(
    shipped.some((line) => /^\s*baseUrl:\s*http:\/\/127\.0\.0\.1:\d+\s*$/.test(line)),
    'baseUrl is loopback',
  )
})

// ------------------------------------------------------------------ metadata

await test('npm metadata is publishable and pins a DSH range', () => {
  assert.equal(PKG.private, undefined, 'private:true blocks npm and the official index')
  assert.equal(PKG.version, ADAPTER_VERSION)
  assert.match(PKG.engines.dsh, />=0\.2\.2-rc\.3/)
  assert.match(PKG.engines.dsh, /<0\.3\.0/)
  assert.match(PKG.engines.dsh, /\^0\.4\.0-rc\.1/)
  assert.equal(PKG.publishConfig.access, 'public')
  assert.match(PKG.repository.url, /eventmem/)
  assert.ok(PKG.files.includes('lib'))
  assert.ok(PKG.files.includes('client.js'))
})

await test('draft validation rejects non-http and secret-bearing URLs', () => {
  assert.equal(normalizeDraft({ mode: 'local', baseUrl: 'ftp://x' }).ok, false)
  assert.equal(normalizeDraft({ mode: 'local', baseUrl: 'http://u:p@127.0.0.1:9123' }).ok, false)
  assert.equal(normalizeDraft({ mode: 'remote', baseUrl: 'http://127.0.0.1:9123', tunnelHost: '' }).ok, false)
  assert.equal(normalizeDraft({ mode: 'remote', baseUrl: 'http://127.0.0.1:9123', tunnelHost: 'box' }).ok, true)
  assert.equal(normalizeDraft({ mode: 'local', baseUrl: 'http://127.0.0.1:9123/' }).patch.baseUrl,
    'http://127.0.0.1:9123')
})

await test('setup and Net reject non-loopback base URLs in local and remote modes', async () => {
  for (const baseUrl of ['http://192.168.1.2:9123', 'http://example.com:9123', 'http://0.0.0.0:9123']) {
    for (const mode of ['local', 'remote']) {
      const result = normalizeDraft({ mode, baseUrl, tunnelHost: 'box' })
      assert.equal(result.ok, false, `${mode}: ${baseUrl}`)
      assert.match(result.error, /loopback/i)
    }
    const net = new Net({ baseUrl })
    await assert.rejects(() => net.post('/api/mem/events', { text: 'must not send' }), /loopback/i)
  }
  for (const baseUrl of ['http://127.0.0.1:9123', 'http://localhost:9123', 'http://[::1]:9123']) {
    assert.equal(normalizeDraft({ mode: 'local', baseUrl }).ok, true, baseUrl)
    assert.equal(new Net({ baseUrl }).baseUrlError, '', baseUrl)
  }
})

await test('public config never exposes a token', () => {
  const shown = publicConfig({ mode: 'local', baseUrl: 'http://x', tunnel: false, tunnelHost: '',
    expectDbId: '', tokenFile: 'C:/t', token: 'secret' })
  assert.equal(JSON.stringify(shown).includes('secret'), false)
  assert.equal(shown.hasToken, true)
})

await test('every literal UI string has an English entry', () => {
  const client = readFileSync(join(HERE, '..', 'adapters', 'dsh', 'client.js'), 'utf8')
  const start = client.indexOf('const EN = {')
  const end = client.indexOf('const ZH =')
  assert.ok(start > 0 && end > start, 'EN dictionary is present')
  const dictionary = new Set(Object.keys(spaces.translations))
  for (const match of client.slice(start, end).matchAll(/^\s*'((?:[^'\\]|\\.)*)':/gm)) {
    dictionary.add(match[1].replace(/\\'/g, "'"))
  }
  const used = new Set()
  for (const match of client.matchAll(/\bt\('((?:[^'\\]|\\.)*)'\)/g)) {
    used.add(match[1].replace(/\\'/g, "'"))
  }
  const missing = [...used].filter((key) => !dictionary.has(key))
  assert.deepEqual(missing, [], 'add these keys to EN: ' + missing.join(' | '))
})

// ------------------------------------------------------------------ stub daemon

function healthFor({ service = 'eventmem-daemon', api = 1, dbId = '0123456789abcdef',
  auth = 'none', schema = 12 } = {}) {
  return {
    status: 'ok', service, api, schema, instance_id: 'a'.repeat(32), db_id: dbId,
    auth, capabilities: { embedding: false, decision: false },
  }
}

async function withServer(handler, fn) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  try {
    return await fn(baseUrl)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function json(res, status, body) {
  const raw = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) })
  res.end(raw)
}

await test('Net accepts only the expected daemon identity', async () => {
  let hits = 0
  await withServer((req, res) => {
    hits += 1
    json(res, 200, healthFor())
  }, async (baseUrl) => {
    const net = new Net({ baseUrl })
    const health = await net.health()
    assert.ok(health)
    assert.equal(net.identityError, '')
    assert.equal(hits, 1)
  })
})

await test('a different service on the port is rejected and blocks writes', async () => {
  const paths = []
  await withServer((req, res) => {
    paths.push(req.url)
    json(res, 200, healthFor({ service: 'some-other-service' }))
  }, async (baseUrl) => {
    const net = new Net({ baseUrl })
    assert.equal(await net.health(), null)
    assert.match(net.identityError, /not eventmem-daemon/)
    await assert.rejects(() => net.get('/api/mem/projects'), (error) => error.kind === 'identity')
    assert.ok(paths.every((path) => path === '/api/health'), 're-probing is allowed, but no data request may leave')
  })
})

await test('API version and expected database id are enforced', async () => {
  await withServer((req, res) => json(res, 200, healthFor({ api: 2 })), async (baseUrl) => {
    const net = new Net({ baseUrl })
    assert.equal(await net.health(), null)
    assert.match(net.identityError, /API 2/)
  })
  await withServer((req, res) => json(res, 200, healthFor({ dbId: 'deadbeefdeadbeef' })), async (baseUrl) => {
    const net = new Net({ baseUrl, expectDbId: '0123456789abcdef' })
    assert.equal(await net.health(), null)
    assert.match(net.identityError, /does not match expectDbId/)
  })
})

await test('token is sent as Bearer and a 401 names tokenFile', async () => {
  let seen = ''
  await withServer((req, res) => {
    seen = req.headers.authorization || ''
    if (req.url === '/api/health') return json(res, 200, healthFor({ auth: 'token' }))
    if (seen !== 'Bearer topsecret') return json(res, 401, { error: 'missing or invalid API token' })
    return json(res, 200, { projects: [] })
  }, async (baseUrl) => {
    const net = new Net({ baseUrl, token: 'topsecret' })
    assert.ok(await net.health())
    assert.equal(net.lastAuthRequired, true)
    await net.get('/api/mem/projects')
    assert.equal(seen, 'Bearer topsecret')

    const bare = new Net({ baseUrl })
    assert.ok(await bare.health(), 'health is public on a token-protected daemon')
    await assert.rejects(() => bare.get('/api/mem/projects'), (error) => {
      assert.equal(error.status, 401)
      assert.match(error.message, /tokenFile/)
      return true
    })
  })
})

await test('tokenFile is read without putting the secret in config', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'eventmem-token-'))
  const file = join(dir, 'daemon.token')
  writeFileSync(file, 'file-secret\n', 'utf8')
  let seen = ''
  await withServer((req, res) => {
    seen = req.headers.authorization || ''
    json(res, 200, healthFor({ auth: 'token' }))
  }, async (baseUrl) => {
    const net = new Net({ baseUrl, tokenFile: file })
    assert.ok(await net.health())
    assert.equal(seen, 'Bearer file-secret')
  })
})

// ------------------------------------------------------------------ setup

const fakeCfg = {
  ...resolveConfig({ mode: 'local', baseUrl: 'http://127.0.0.1:9123' }),
  token: '',
  tokenFile: '',
}

await test('setup snapshot marks basic memory usable and optional arms off', () => {
  const net = new Net({ baseUrl: fakeCfg.baseUrl })
  const health = healthFor({ auth: 'none' })
  const snap = setupSnapshot({ cfg: fakeCfg, net, health })
  const byId = Object.fromEntries(snap.checks.map((check) => [check.id, check]))
  assert.equal(snap.adapter.loaded, true)
  assert.equal(snap.installHints, null)
  assert.equal(snap.daemon.consoleUrl, 'http://127.0.0.1:9123')
  assert.deepEqual(snap.daemon.capabilities, { embedding: false, decision: false })
  assert.equal(byId.adapter.state, 'ok')
  assert.equal(byId.daemon.state, 'ok')
  assert.equal(byId.database.state, 'ok')
  assert.equal(byId.embedding.state, 'warn')
  assert.equal(byId.decision.state, 'warn')
  assert.equal(byId.auth.state, 'ok')
})

await test('setup snapshot returns structured installHints when daemon is unreachable', () => {
  const net = new Net({ baseUrl: fakeCfg.baseUrl })
  net.lastHealthError = 'Error: connect ECONNREFUSED 127.0.0.1:9123'
  const snap = setupSnapshot({ cfg: fakeCfg, net, health: null })
  const byId = Object.fromEntries(snap.checks.map((check) => [check.id, check]))
  assert.equal(snap.daemon, null)
  assert.equal(byId.daemon.state, 'bad')
  assert.ok(snap.installHints)
  assert.equal(
    snap.installHints.windows,
    'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex',
  )
  assert.equal(
    snap.installHints.unix,
    'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh',
  )
  assert.equal(snap.installHints.consoleUrl, 'http://127.0.0.1:9123')
  assert.deepEqual(snap.installHints.commands, [
    {
      id: 'windows',
      label: 'Windows (PowerShell)',
      command: 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex',
    },
    {
      id: 'unix',
      label: 'Linux / macOS',
      command: 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh',
    },
  ])
})

await test('setup snapshot flags a missing token and a wrong database', () => {
  const net = new Net({ baseUrl: fakeCfg.baseUrl, expectDbId: 'aaaaaaaaaaaaaaaa' })
  const health = healthFor({ auth: 'token', dbId: 'bbbbbbbbbbbbbbbb' })
  const snap = setupSnapshot({ cfg: { ...fakeCfg, expectDbId: 'aaaaaaaaaaaaaaaa' }, net, health })
  const byId = Object.fromEntries(snap.checks.map((check) => [check.id, check]))
  assert.equal(byId.auth.state, 'bad')
  assert.equal(byId.database.state, 'bad')
})

await test('setup/test probes a draft end to end', async () => {
  await withServer((req, res) => {
    if (req.url === '/api/health') return json(res, 200, healthFor())
    return json(res, 200, { status: 'ok', cursor: {}, runs: [] })
  }, async (baseUrl) => {
    const result = await testDraft({ mode: 'local', baseUrl })
    assert.equal(result.ok, true, result.error)
    assert.ok(result.health.schema === 12)
    assert.equal(result.installHints, null)
  })
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const deadUrl = 'http://127.0.0.1:' + server.address().port
  await new Promise((resolve) => server.close(resolve))
  const unreachable = await testDraft({ mode: 'local', baseUrl: deadUrl })
  assert.equal(unreachable.ok, false)
  assert.ok(unreachable.installHints)
  assert.equal(unreachable.installHints.consoleUrl, 'http://127.0.0.1:9123')
  const bad = await testDraft({ mode: 'local', baseUrl: 'ftp://nope' })
  assert.equal(bad.ok, false)
})

await test('setup/save writes through the config editor, never the profile file', async () => {
  let saved = null
  const ctx = {
    fiber: { entry: { id: 'eventmem' } },
    get: (name) => name === 'configEditor' ? {
      edit: async (_entry, mutate) => { saved = mutate({ baseUrl: 'http://old:9123', lang: 'zh' }) },
    } : undefined,
  }
  const local = await saveSetup(ctx, { mode: 'local', baseUrl: 'http://127.0.0.1:9124', tunnelHost: 'box' })
  assert.equal(local.ok, true)
  assert.equal(saved.mode, 'local')
  assert.equal(saved.tunnel, false)
  assert.equal(saved.tunnelHost, '')
  assert.equal(saved.baseUrl, 'http://127.0.0.1:9124')
  assert.equal(saved.lang, 'zh', 'unknown existing fields survive')

  const remote = await saveSetup(ctx, { mode: 'remote', baseUrl: 'http://127.0.0.1:9125', tunnelHost: 'box' })
  assert.equal(remote.ok, true)
  assert.equal(saved.tunnel, true)
  assert.equal(saved.tunnelHost, 'box')
  assert.equal(saved.tunnelLocalPort, 9125, 'local tunnel port follows the baseUrl port')

  const invalid = await saveSetup(ctx, { mode: 'local', baseUrl: 'not a url' })
  assert.equal(invalid.ok, false)
  assert.equal(invalid.status, 400)
})

await test('setup/save explains when the profile cannot be edited', async () => {
  const ctx = { fiber: {}, get: () => undefined }
  const result = await saveSetup(ctx, { mode: 'local', baseUrl: 'http://127.0.0.1:9123' })
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.match(result.error, /cordis\.patch\.yml/)
})

// ------------------------------------------------------------------ data-plane safety and Host contracts

await test('first GET and POST validate health before any non-health request', async () => {
  const paths = []
  await withServer((req, res) => {
    paths.push(req.url)
    return json(res, 200, req.url === '/api/health' ? healthFor() : { ok: true })
  }, async (baseUrl) => {
    await new Net({ baseUrl }).get('/api/mem/projects')
    assert.deepEqual(paths, ['/api/health', '/api/mem/projects'])
    paths.length = 0
    await new Net({ baseUrl }).post('/api/mem/events', { text: 'test' })
    assert.deepEqual(paths, ['/api/health', '/api/mem/events'])
  })
})

await test('failed first health probe sends no write and a later probe can recover', async () => {
  const paths = []
  let healthy = false
  await withServer((req, res) => {
    paths.push(req.url)
    if (req.url === '/api/health') {
      return json(res, 200, healthy ? healthFor() : healthFor({ service: 'wrong-service' }))
    }
    return json(res, 200, { id: 1 })
  }, async (baseUrl) => {
    const net = new Net({ baseUrl })
    await assert.rejects(() => net.post('/api/mem/events', { text: 'blocked' }))
    assert.deepEqual(paths, ['/api/health'], 'invalid daemon must receive no event write')
    healthy = true
    assert.ok(await net.health(), 'an explicit later health probe can clear the failure')
    await net.post('/api/mem/events', { text: 'after recovery' })
    assert.deepEqual(paths, ['/api/health', '/api/health', '/api/mem/events'])
  })
})

await test('unavailable first health probe cannot permit a write', async () => {
  const paths = []
  await withServer((req, res) => {
    paths.push(req.url)
    return req.url === '/api/health' ? json(res, 503, { error: 'unavailable' }) : json(res, 200, { id: 1 })
  }, async (baseUrl) => {
    const net = new Net({ baseUrl })
    await assert.rejects(() => net.post('/api/mem/events', { text: 'blocked' }))
    assert.ok(paths.length > 0)
    assert.ok(paths.every((path) => path === '/api/health'), 'no data-plane request after health failure')
  })
})

// Mount the actual plugin and exercise its public hooks/tools against a loopback daemon.
// A server-side promise drains the plugin's asynchronous warm-up before each test body.
async function withHost(fn, options = {}) {
  const calls = []
  const hooks = new Map()
  const tools = new Map()
  const projectBySession = new Map(options.sessionProjects || [])
  const projectRows = [{ id: 1, name: 'demo', status: 'active', event_count: 3 }]
  const storedEvents = new Map([[42, { id: 42, text: 'stored', artifact: 'full original\ntext' }]])
  let preferences = {
    text: options.preferences === undefined ? '' : options.preferences,
    updated_ts: 100,
    limit_chars: 3000,
    chars: Number.isInteger(options.preferenceChars)
      ? options.preferenceChars
      : [...(options.preferences === undefined ? '' : options.preferences)].length,
  }
  let preferencePosts = 0
  let eventAttempt = 0
  let recallAttempt = 0
  let warm
  const warmed = new Promise((resolve) => { warm = resolve })
  await withServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : null
    calls.push({ method: req.method, path: req.url, body })
    if (req.url === '/api/health') return json(res, 200, healthFor())
    if (req.url === '/api/mem/front/user') return json(res, 200, { system_prompt: '' })
    if (req.url === '/api/mem/front/preferences') {
      if (req.method === 'GET') return json(res, 200, { ...preferences })
      if (req.method === 'POST') {
        preferencePosts += 1
        const chars = [...String(body.text)].length
        if (chars > preferences.limit_chars) {
          return json(res, 400, { error: 'preferences too long', chars, limit_chars: preferences.limit_chars })
        }
        if (body.expected !== preferences.text) {
          return json(res, 409, { error: 'conflict', current: { ...preferences } })
        }
        preferences = {
          text: body.text,
          updated_ts: preferences.updated_ts + 1,
          limit_chars: preferences.limit_chars,
          chars,
        }
        return json(res, 200, {
          ok: true, text: preferences.text, updated_ts: preferences.updated_ts, chars,
        })
      }
    }
    if (req.url === '/api/mem/projects' && req.method === 'GET') {
      warm()
      return json(res, 200, { projects: projectRows })
    }
    if (req.url === '/api/mem/projects' && req.method === 'POST') {
      let project = projectRows.find((row) => row.name === body.name)
      const existed = Boolean(project)
      if (!project) {
        project = { id: projectRows.length + 1, name: body.name, status: 'active' }
        projectRows.push(project)
      }
      return json(res, 200, { project: { ...project, existed } })
    }
    if (req.url === '/api/mem/neighbors') {
      if (!storedEvents.has(body.event_id)) return json(res, 404, { error: 'not found' })
      return json(res, 200, { event_id: body.event_id, neighbors: [{ id: 41, rel: '因为' }] })
    }
    const eventPath = /^\/api\/mem\/events\/(\d+)(\/forget)?$/.exec(req.url)
    if (eventPath) {
      const id = Number(eventPath[1])
      if (eventPath[2] && req.method === 'POST') {
        // The real endpoint is idempotent even when the event is absent.
        storedEvents.delete(id)
        return json(res, 200, { removed: true })
      }
      if (req.method === 'GET' && storedEvents.has(id)) return json(res, 200, storedEvents.get(id))
      return json(res, 404, { error: 'not found' })
    }
    if (req.url === '/api/mem/session/project') {
      if ('project' in body) projectBySession.set(body.session, body.project)
      return json(res, 200, { project: projectBySession.get(body.session) || '' })
    }
    if (req.url === '/api/mem/recall') {
      recallAttempt += 1
      if (options.failRecallAt === recallAttempt) return json(res, 503, { error: 'simulated recall failure' })
      return json(res, 200, { block: 'the recall block', hint: 'the daemon hint', count: 7, stateless: false })
    }
    if (req.url === '/api/mem/events') {
      eventAttempt += 1
      if (options.failEventAt === eventAttempt) return json(res, 500, { error: 'simulated write failure' })
      return json(res, 200, { id: 100 + eventAttempt })
    }
    return json(res, 404, { error: 'not found' })
  }, async (baseUrl) => {
    const ctx = {
      logger: { warn() {}, debug() {}, info() {} },
      on(name, handler) {
        const previous = hooks.get(name)
        if (!previous) hooks.set(name, handler)
        else if (name === 'agent/pre-step') hooks.set(name, (payload, next) => previous(payload, () => handler(payload, next)))
        else hooks.set(name, (...args) => { previous(...args); return handler(...args) })
        return () => {}
      },
      inject() {}, effect(fn) { return fn() }, get() {},
      systemPrompt: { section() { return () => {} } },
      tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    }
    const dispose = apply(ctx, {
      baseUrl, agent: 'custom-agent', prefetch: true, extract: false, reminder: true,
      projectHint: false, timeoutMs: 2000, logFile: '',
      ...(options.config || {}),
    })
    try {
      await warmed
      const invoke = async (name, args, agent) => JSON.parse(await tools.get(name).execute(args, { agent }))
      const prefetch = async (agent) => hooks.get('agent/pre-step')({ agent, step: 1 }, async () => ({
        kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: 'query' }] }],
      }))
      await fn({ calls, hooks, tools, invoke, prefetch, projectBySession, preferenceState: () => ({ ...preferences }), preferencePosts: () => preferencePosts })
    } finally {
      dispose()
    }
  })
}

await test('writes and recall use fixed dsh identity and always prefix the raw session', async () => {
  await withHost(async ({ calls, invoke, prefetch }) => {
    for (const id of ['plain', 'dsh:already']) {
      const agent = { session: { id } }
      const result = await invoke('evt_add', { events: [{ kind: '结果', text: 'written' }] }, agent)
      assert.equal(result.ok, true, JSON.stringify(result))
      await prefetch(agent)
      const write = calls.filter((call) => call.path === '/api/mem/events').at(-1).body
      const recall = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
      assert.equal(write.agent, 'dsh')
      assert.equal(write.session, 'dsh:' + id)
      assert.equal(recall.session, 'dsh:' + id)
    }
  })
})

await test('mem_recall carries the session and returns every daemon field without loss', async () => {
  await withHost(async ({ calls, invoke }) => {
    const agent = { session: { id: 'recall' } }
    const result = await invoke('mem_recall', { query: 'hello', budget_tokens: 900 }, agent)
    const request = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
    assert.equal(request.session, 'dsh:recall')
    assert.equal(request.query, 'hello')
    assert.equal(request.budget_tokens, 900)
    assert.equal(result.block, 'the recall block')
    assert.equal(result.hint, 'the daemon hint')
    assert.equal(result.count, 7)
    assert.equal(result.stateless, false)
  })
})

await test('mem_recall rejects a missing session without sending a stateless recall', async () => {
  await withHost(async ({ calls, invoke }) => {
    const result = await invoke('mem_recall', { query: 'hello' }, {})
    assert.ok(result.error, JSON.stringify(result))
    assert.equal(calls.filter((call) => call.path === '/api/mem/recall').length, 0)
  })
})

await test('tool and prefetch share first-call reset and compaction boundaries', async () => {
  await withHost(async ({ calls, hooks, invoke, prefetch }) => {
    const agent = { session: { id: 'boundary' } }
    const getResets = () => calls.filter((call) => call.path === '/api/mem/recall').map((call) => call.body.reset)
    await invoke('mem_recall', { query: 'first' }, agent)
    await prefetch(agent)
    hooks.get('session/event')(agent.session, { type: 'turn/start' })
    await invoke('mem_recall', { query: 'ordinary turn' }, agent)
    hooks.get('session/event')(agent.session, { type: 'compaction/end' })
    await prefetch(agent)
    await invoke('mem_recall', { query: 'after compaction' }, agent)
    assert.deepEqual(getResets(), [true, false, false, true, false])
  })
})

await test('prefetch first consumes reset for subsequent tool recall', async () => {
  await withHost(async ({ calls, invoke, prefetch }) => {
    const agent = { session: { id: 'prefetch-first' } }
    await prefetch(agent)
    await invoke('mem_recall', { query: 'second' }, agent)
    const requests = calls.filter((call) => call.path === '/api/mem/recall').map((call) => call.body)
    assert.deepEqual(requests.map((body) => body.reset), [true, false])
  })
})

await test('failed first recall retains reset for retry, independently per session', async () => {
  await withHost(async ({ calls, invoke }) => {
    const one = { session: { id: 'one' } }
    const two = { session: { id: 'two' } }
    const failedRecall = await invoke('mem_recall', { query: 'first fails' }, one)
    assert.ok(failedRecall.error)
    await invoke('mem_recall', { query: 'retry' }, one)
    await invoke('mem_recall', { query: 'other session' }, two)
    await invoke('mem_recall', { query: 'one again' }, one)
    const requests = calls.filter((call) => call.path === '/api/mem/recall').map((call) => call.body)
    assert.deepEqual(requests.map((body) => body.reset), [true, true, true, false])
    assert.deepEqual(requests.map((body) => body.session), ['dsh:one', 'dsh:one', 'dsh:two', 'dsh:one'])
  }, { failRecallAt: 1 })
})

await test('evt_add rejects a nonempty batch without a session before any write', async () => {
  await withHost(async ({ calls, invoke }) => {
    const result = await invoke('evt_add', { events: [{ kind: '结果', text: 'no session' }] }, {})
    assert.ok(result.error, JSON.stringify(result))
    assert.equal(calls.filter((call) => call.path === '/api/mem/events').length, 0)
  })
})

await test('partial batch success preserves write state and last written project stickiness', async () => {
  await withHost(async ({ calls, hooks, invoke, projectBySession }) => {
    const agent = { session: { id: 'partial' } }
    const result = await invoke('evt_add', { events: [
      { kind: '结果', text: 'first', project: 'demo' },
      { kind: '结果', text: 'second', project: 'unfiled' },
    ] }, agent)
    assert.ok(result.error, JSON.stringify(result))
    assert.equal(result.written.length, 1)
    assert.equal(result.written[0].project, 'demo')
    assert.equal(projectBySession.get('dsh:partial'), 'demo')
    const decision = await hooks.get('tools/post-execute')(
      { name: 'write', arguments: {}, agent }, {}, async () => ({ kind: 'accept', content: [{ type: 'text', text: 'done' }] }),
    )
    assert.deepEqual(decision.content, [{ type: 'text', text: 'done' }], 'a successful partial write suppresses the reminder')
    const next = await invoke('evt_add', { events: [{ kind: '结果', text: 'inherits' }] }, agent)
    assert.equal(next.ok, true, JSON.stringify(next))
    assert.equal(calls.filter((call) => call.path === '/api/mem/events').at(-1).body.project, 'demo')
  }, { failEventAt: 2 })
})

await test('prefetch always displays daemon hint even when projectHint is false', async () => {
  await withHost(async ({ prefetch }) => {
    const result = await prefetch({ session: { id: 'hint' } })
    assert.equal(result.messages.length, 2)
    const text = result.messages.at(-1).content[0].text
    assert.match(text, /the recall block/)
    assert.match(text, /the daemon hint/)
  })
})

await test('neighbors sends validated depth and rels over HTTP', async () => {
  await withHost(async ({ calls, invoke }) => {
    const result = await invoke('mem_neighbors', { event_id: 42, depth: 9, rels: ['因为', '改变'] })
    assert.deepEqual(result, { event_id: 42, neighbors: [{ id: 41, rel: '因为' }] })
    await invoke('mem_neighbors', { id: '42', depth: 0, rels: '因为/否定,改变' })
    await invoke('mem_neighbors', { event_id: 42 })
    const requests = calls.filter((call) => call.path === '/api/mem/neighbors')
    assert.deepEqual(requests.map(({ method, body }) => ({ method, body })), [
      { method: 'POST', body: { event_id: 42, depth: 3, rels: ['因为', '改变'] } },
      { method: 'POST', body: { event_id: 42, depth: 1, rels: ['因为', '否定', '改变'] } },
      { method: 'POST', body: { event_id: 42, depth: 1 } },
    ])
    assert.ok((await invoke('mem_neighbors', { event_id: 42, rels: ['invalid'] })).error)
    assert.ok((await invoke('mem_neighbors', { event_id: 'bad' })).error)
    assert.equal(calls.filter((call) => call.path === '/api/mem/neighbors').length, 3)
    assert.ok((await invoke('mem_neighbors', { event_id: 999 })).error)
  })
})

await test('expand preserves artifact and forget checks existence before deleting', async () => {
  await withHost(async ({ calls, invoke }) => {
    assert.deepEqual(await invoke('expand', { event_id: 42 }),
      { id: 42, text: 'stored', artifact: 'full original\ntext' })
    assert.deepEqual(await invoke('evt_forget', { event_id: 42 }), { ok: true, forgotten: 42 })
    assert.ok((await invoke('expand', { event_id: 42 })).error)
    assert.ok((await invoke('evt_forget', { event_id: 42 })).error)
    assert.ok((await invoke('evt_forget', { event_id: 'bad' })).error)
    assert.deepEqual(calls.filter((call) => call.path.startsWith('/api/mem/events/'))
      .map(({ method, path, body }) => ({ method, path, body })), [
      { method: 'GET', path: '/api/mem/events/42', body: null },
      { method: 'GET', path: '/api/mem/events/42', body: null },
      { method: 'POST', path: '/api/mem/events/42/forget', body: {} },
      { method: 'GET', path: '/api/mem/events/42', body: null },
      { method: 'GET', path: '/api/mem/events/42', body: null },
    ])
  })
})

await test('project list and add use HTTP and persist a session default', async () => {
  await withHost(async ({ calls, invoke, projectBySession }) => {
    const agent = { session: { id: 'creator' } }
    const before = await invoke('proj_list', {}, agent)
    assert.equal(before.count, 1)
    assert.deepEqual(before.projects, [{ id: 1, name: 'demo', status: 'active', event_count: 3 }])
    const added = await invoke('proj_add', { name: '  new   project  ' }, agent)
    assert.deepEqual(added, { ok: true, id: 2, name: 'new project', existed: false, session_project: 'new project' })
    assert.equal(projectBySession.get('dsh:creator'), 'new project')
    const after = await invoke('proj_list', {}, agent)
    assert.equal(after.count, 2)
    assert.equal(after.projects[1].name, 'new project')
    const existing = await invoke('proj_add', { name: 'demo' }, agent)
    assert.equal(existing.existed, true)
    assert.equal(projectBySession.get('dsh:creator'), 'demo')
    assert.ok((await invoke('proj_add', { name: 'unfiled' }, agent)).error)
    const projectCalls = calls.filter((call) => call.path === '/api/mem/projects' && call.method === 'POST')
    assert.deepEqual(projectCalls.map((call) => call.body), [{ name: 'new project' }, { name: 'demo' }])
    assert.deepEqual(calls.filter((call) => call.path === '/api/mem/session/project').map((call) => call.body), [
      { session: 'dsh:creator', project: 'new project' }, { session: 'dsh:creator', project: 'demo' },
    ])
  })
})

await test('restored project is sticky per session and batch inheritance is ordered', async () => {
  await withHost(async ({ calls, invoke, projectBySession }) => {
    const one = { session: { id: 'resumed' } }
    const two = { session: { id: 'other' } }
    const first = await invoke('evt_add', { events: [
      { kind: '结果', text: 'restored' },
      { kind: '结果', text: 'explicit unfiled', project: 'unfiled' },
      { kind: '结果', text: 'inherits after unfiled' },
    ] }, one)
    assert.equal(first.ok, true, JSON.stringify(first))
    const second = await invoke('evt_add', { events: [
      { kind: '结果', text: 'select', project: 'demo' },
      { kind: '结果', text: 'inherits batch' },
    ] }, two)
    assert.equal(second.ok, true, JSON.stringify(second))
    const writes = calls.filter((call) => call.path === '/api/mem/events').map((call) => call.body)
    assert.deepEqual(writes.map((body) => body.project ?? null), ['demo', null, 'demo', 'demo', 'demo'])
    assert.deepEqual(writes.map((body) => body.session), ['dsh:resumed', 'dsh:resumed', 'dsh:resumed', 'dsh:other', 'dsh:other'])
    assert.equal(projectBySession.get('dsh:other'), 'demo')
    const projectCalls = calls.filter((call) => call.path === '/api/mem/session/project').map((call) => call.body)
    assert.deepEqual(projectCalls, [
      { session: 'dsh:resumed' }, { session: 'dsh:other' }, { session: 'dsh:other', project: 'demo' },
    ])
  }, { sessionProjects: [['dsh:resumed', 'demo']] })
})

await test('unknown project or extra project rejects the entire batch before writes', async () => {
  await withHost(async ({ calls, invoke }) => {
    const agent = { session: { id: 'invalid-project' } }
    for (const invalid of [{ project: 'missing' }, { extra_projects: ['missing'] }]) {
      const result = await invoke('evt_add', { events: [
        { kind: '结果', text: 'valid first', project: 'demo' },
        { kind: '结果', text: 'invalid second', ...invalid },
      ] }, agent)
      assert.ok(result.error, JSON.stringify(result))
      assert.deepEqual(result.known_projects, ['demo'])
    }
    assert.equal(calls.filter((call) => call.path === '/api/mem/events').length, 0)
    assert.equal(calls.filter((call) => call.path === '/api/mem/session/project' && 'project' in call.body).length, 0)
  })
})

await test('budget defaults belong to the daemon; legacy config only narrows prefetch', async () => {
  assert.equal(DEFAULTS.budgetTokens, null)
  assert.equal(resolveConfig({}).budgetTokens, null)
  assert.equal(resolveConfig({ budgetTokens: 450 }).budgetTokens, 450)
  assert.equal(resolveConfig({ budgetTokens: 50 }).budgetTokens, 100)
  assert.equal(resolveConfig({ budgetTokens: 9000 }).budgetTokens, 4000)
  assert.equal(resolveConfig({ budgetTokens: '' }).budgetTokens, null)

  await withHost(async ({ calls, prefetch }) => {
    await prefetch({ session: { id: 'budget-default' } })
    const request = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
    assert.equal('budget_tokens' in request, false, 'the daemon configured budget governs')
  })

  await withHost(async ({ calls, invoke, prefetch }) => {
    const agent = { session: { id: 'budget-legacy' } }
    await prefetch(agent)
    const automatic = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
    assert.equal(automatic.budget_tokens, 450, 'an explicit legacy value narrows the prefetch request')
    await invoke('mem_recall', { query: 'manual', budget_tokens: 1200 }, agent)
    const manual = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
    assert.equal(manual.budget_tokens, 1200, 'a manual request keeps its own override')
    await invoke('mem_recall', { query: 'no override' }, agent)
    const inherited = calls.filter((call) => call.path === '/api/mem/recall').at(-1).body
    assert.equal('budget_tokens' in inherited, false, 'legacy config does not pin the manual default')
  }, { config: { budgetTokens: 450 } })
})

await test('front_update reads the full raw preferences for revision', async () => {
  const raw = '\r\n# Preferences\r\n\r\n- one\r\n'
  await withHost(async ({ calls, invoke }) => {
    const result = await invoke('front_update', { target: 'user-preferences' }, {})
    assert.equal(result.target, 'user-preferences')
    assert.equal(result.text, raw, 'the raw text comes back unchanged')
    assert.equal(result.updated_ts, 100)
    assert.equal(result.limit_chars, 3000)
    assert.equal(result.chars, 7, 'the daemon character count is passed through, not recomputed')
    assert.equal(calls.filter((call) => call.path === '/api/mem/front/preferences' && call.method === 'POST').length, 0)
  }, { preferences: raw, preferenceChars: 7 })
})

const topLevelAgent = { session: { id: 'preferences-session', header: {} } }

await test('front_update refuses background agents and permits only a top-level agent to write', async () => {
  await withHost(async ({ calls, invoke }) => {
    const args = { target: 'user-preferences', content: '- unsafe in a child', expected: '' }
    for (const agent of [undefined, { session: { id: 'unknown' } },
      { session: { id: 'child', header: { delegationDepth: 1 } } },
      { session: { id: 'child', header: { origin: 'subagent' } } },
      { session: { id: 'child', header: {} }, options: { subagentDepth: 1 } }]) {
      const result = await invoke('front_update', args, agent)
      assert.match(result.error, /top-level|主会话/i)
    }
    assert.equal(calls.filter((call) => call.path === '/api/mem/front/preferences').length, 0)
  })
})

await test('front_update writes with expected CAS and reports the saved text', async () => {
  const old = '# Old\n\n- one'
  await withHost(async ({ calls, invoke, preferenceState }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: '# New\n\n- two', expected: old,
    }, topLevelAgent)
    assert.deepEqual(result, {
      ok: true, target: 'user-preferences', text: '# New\n\n- two', updated_ts: 101, chars: 12,
    })
    const posts = calls.filter((call) => call.path === '/api/mem/front/preferences' && call.method === 'POST')
    assert.deepEqual(posts.map((call) => call.body), [{ text: '# New\n\n- two', expected: old }])
    assert.equal(preferenceState().text, '# New\n\n- two')
  }, { preferences: old })
})

await test('front_update without expected reads the latest text and uses it as CAS', async () => {
  const old = '# Old\n'
  await withHost(async ({ calls, invoke, preferencePosts }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: '# New\n',
    }, topLevelAgent)
    assert.equal(result.ok, true, JSON.stringify(result))
    const scoped = calls.filter((call) => call.path === '/api/mem/front/preferences')
    assert.deepEqual(scoped.map((call) => call.method), ['GET', 'POST'])
    assert.equal(scoped[1].body.expected, old)
    assert.equal(preferencePosts(), 1)
  }, { preferences: old })
})

await test('front_update preserves the CAS original and redacts new secrets before writing', async () => {
  const raw = 'password=development-only-test-secret'
  await withHost(async ({ calls, invoke }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: `- ${raw}`, expected: raw,
    }, topLevelAgent)
    assert.equal(result.ok, true)
    const post = calls.find((call) => call.path === '/api/mem/front/preferences' && call.method === 'POST')
    assert.equal(post.body.expected, raw)
    assert.doesNotMatch(post.body.text, /development-only-test-secret/)
  }, { preferences: raw })
})

await test('an empty expected string is a real expected value, not a missing one', async () => {
  await withHost(async ({ calls, invoke, preferencePosts }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: '# First\n', expected: '',
    }, topLevelAgent)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(calls.filter((call) => call.path === '/api/mem/front/preferences' && call.method === 'GET').length, 0)
    assert.equal(calls.filter((call) => call.path === '/api/mem/front/preferences').at(-1).body.expected, '')
    assert.equal(preferencePosts(), 1)
  })
})

await test('front_update reports a CAS conflict with the current text and never retries it', async () => {
  const old = '# Old\n'
  await withHost(async ({ invoke, preferencePosts, preferenceState }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: '# Stale writer\n', expected: '# Earlier\n',
    }, topLevelAgent)
    assert.equal(result.error, 'conflict')
    assert.equal(result.current, old)
    assert.equal(result.updated_ts, 100)
    assert.match(result.hint, /re-read|refresh|current/i)
    assert.equal(preferencePosts(), 1, 'a conflict is not retried and no write overwrites it')
    assert.equal(preferenceState().text, old)
  }, { preferences: old })
})

await test('front_update surfaces the daemon char budget and tells the model to shorten', async () => {
  const old = '# Old\n'
  await withHost(async ({ invoke, preferencePosts, preferenceState }) => {
    const result = await invoke('front_update', {
      target: 'user-preferences', content: '测'.repeat(3001), expected: old,
    }, topLevelAgent)
    assert.match(result.error, /3001.*3000.*shorten/i)
    assert.equal(result.chars, 3001)
    assert.equal(result.limit_chars, 3000)
    assert.equal(preferencePosts(), 1)
    assert.equal(preferenceState().text, old)
  }, { preferences: old, config: { lang: 'en' } })
})

await test('front_update rejects an unknown target or non-string content before any request', async () => {
  await withHost(async ({ calls, invoke }) => {
    const target = await invoke('front_update', { target: 'project:demo', content: 'x' }, {})
    assert.ok(target.error, JSON.stringify(target))
    const content = await invoke('front_update', { target: 'user-preferences', content: 5 }, {})
    assert.ok(content.error, JSON.stringify(content))
    assert.equal(calls.filter((call) => call.path === '/api/mem/front/preferences').length, 0)
  })
})

await test('evt_add and parseEvents forward optional user_cue', async () => {
  const { parseEvents } = await import('../adapters/dsh/lib/extract.js')
  const parsed = parseEvents(JSON.stringify({
    events: [{ kind: '结果', user_cue: '  为什么  噪音大 ', text: '提高阈值' }],
  }))
  assert.deepEqual(parsed, [{ kind: '结果', text: '提高阈值', user_cue: '为什么 噪音大' }])
  await withHost(async ({ calls, invoke, tools }) => {
    const evtTool = tools.get('evt_add')
    assert.ok(evtTool.parameters.properties.events.items.properties.user_cue)
    const result = await invoke('evt_add', {
      events: [{ kind: '结果', text: '完成改造', user_cue: '  加上  user_cue ' }],
    }, { session: { id: 's-cue' } })
    assert.equal(result.ok, true)
    const posted = calls.filter((call) => call.path === '/api/mem/events')
    assert.equal(posted.length, 1)
    assert.equal(posted[0].body.user_cue, '加上 user_cue')
  })
})

await test('v0.7.1 Medium-14: TunnelSupervisor does not respawn SSH on identity mismatch', async () => {
  const { TunnelSupervisor } = await import('../adapters/dsh/lib/tunnel.js')
  const notes = []
  let spawned = 0
  const sup = new TunnelSupervisor({
    cfg: { baseUrl: 'http://127.0.0.1:9123', tunnelHost: 'host', tunnelLocalPort: 9123, tunnelRemotePort: 9123, tunnelSsh: 'ssh', tunnelIntervalMs: 60000 },
    net: { lastHealthKind: 'identity', identityError: 'connected database id wrong does not match expectDbId expected', lastHealthError: 'db mismatch' },
    probe: async () => null,
    notify: (level, message) => notes.push({ level, message }),
  })
  sup.spawnTunnel = () => { spawned += 1 }
  await sup.check()
  assert.equal(spawned, 0)
  assert.ok(notes.some((n) => n.level === 'warn' && n.message.includes('identity mismatch')))
})

await test('v0.7.1 Medium-15: isStateChanging strips /dev/null and fd-dup redirects', async () => {
  const { isStateChanging } = await import('../adapters/dsh/lib/middleware.js')
  assert.equal(isStateChanging('bash', { command: 'ls /foo 2>/dev/null' }), false)
  assert.equal(isStateChanging('bash', { command: 'command -v git 2>/dev/null' }), false)
  assert.equal(isStateChanging('bash', { command: 'echo hi 2>&1' }), false)
  assert.equal(isStateChanging('bash', { command: 'node -e "const f = x => x + 1"' }), false)
  assert.equal(isStateChanging('bash', { command: 'echo hi > out.txt' }), true)
})

await test('v0.7.1 High-2: redact masks Bearer tokens before generic authorization rule', async () => {
  const { redact } = await import('../adapters/dsh/lib/redact.js')
  const out = redact('Authorization: Bearer sk_live_1234567890abcdef')
  assert.equal(out.includes('sk_live_1234567890abcdef'), false, `token leaked: ${out}`)
  assert.equal(out.includes('1234567890abcdef'), false, `token suffix leaked: ${out}`)
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
