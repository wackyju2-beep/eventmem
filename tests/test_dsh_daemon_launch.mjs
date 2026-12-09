// Offline deterministic tests for DSH local daemon launch, keepalive, console shutdown, and host lifecycle.
// Run: node --test tests/test_dsh_daemon_launch.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chmodSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { test } from 'node:test'

import { apply } from '../adapters/dsh/index.js'
import { resolveConfig } from '../adapters/dsh/lib/config.js'
import { registerConsole } from '../adapters/dsh/lib/console.js'
import {
  IDLE_TIMEOUT_SECONDS,
  KEEPALIVE_INTERVAL_MS,
  LocalDaemonManager,
  bindHostFor,
  localEndpointOf,
  localLaunchDisabled,
  resolveEventmemRoot,
  resolveLauncherTarget,
} from '../adapters/dsh/lib/daemon.js'
import { Net } from '../adapters/dsh/lib/net.js'

function healthPayload(overrides = {}) {
  return {
    status: 'ok',
    service: 'eventmem-daemon',
    api: 1,
    schema: 12,
    instance_id: 'c'.repeat(32),
    db_id: '0123456789abcdef',
    auth: 'none',
    capabilities: { embedding: false, decision: false },
    lifecycle: { mode: 'on-demand', idle_timeout: 600 },
    ...overrides,
  }
}

function json(res, status, body) {
  const raw = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) })
  res.end(raw)
}

async function getFreePort() {
  const srv = createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

async function withServer(handler, fn, port = 0) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  const addr = server.address()
  const baseUrl = `http://127.0.0.1:${addr.port}`
  try {
    return await fn(baseUrl, addr.port, server)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

function makeFakeCtx() {
  const handlers = new Map()
  const tools = new Map()
  const effects = []
  let consoleHandler = null
  const logs = { warn: [], debug: [], info: [] }
  const ctx = {
    logger: {
      warn: (m) => logs.warn.push(m),
      debug: (m) => logs.debug.push(m),
      info: (m) => logs.info.push(m),
    },
    on(name, fn) {
      const list = handlers.get(name) || []
      list.push(fn)
      handlers.set(name, list)
      return () => {}
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') effects.push(dispose)
      return () => {}
    },
    get() { return undefined },
    systemPrompt: { section: () => () => {} },
    inject(names, fn) {
      if (names.includes('connection')) {
        fn({
          effect: (fn2) => fn2(),
          connection: { fetch: { register: (route) => { consoleHandler = route.fetch; return () => {} } } },
        })
      }
    },
    tools: {
      register: (tool) => {
        tools.set(tool.name, tool)
        return () => tools.delete(tool.name)
      },
    },
  }
  return { ctx, handlers, tools, logs, getConsoleHandler: () => consoleHandler }
}

test('resolveEventmemRoot and resolveLauncherTarget handle EVENTMEM_ROOT, USERPROFILE/HOME, POSIX fallback, and safe target validation', () => {
  assert.equal(
    resolveEventmemRoot({ env: { EVENTMEM_ROOT: '/custom/eventmem', HOME: '/ignored' }, platform: 'linux' }),
    '/custom/eventmem',
  )
  assert.equal(
    resolveEventmemRoot({ env: { HOME: '/home/alice' }, platform: 'linux' }),
    '/home/alice/.hermes/eventmem',
  )
  assert.equal(
    resolveEventmemRoot({ env: { USERPROFILE: 'C:\\Users\\Alice', HOME: '/ignored' }, platform: 'win32' }),
    'C:\\Users\\Alice\\.hermes\\eventmem',
  )

  const posixFiles = new Set(['/opt/em/daemon.sh', '/opt/em/venv/bin/eventmem-daemon'])
  const shTarget = resolveLauncherTarget({
    env: { EVENTMEM_ROOT: '/opt/em' },
    platform: 'linux',
    isFile: (p) => posixFiles.has(p),
  })
  assert.equal(shTarget.kind, 'sh')
  assert.equal(shTarget.command, '/opt/em/daemon.sh')
  assert.deepEqual(shTarget.prefixArgs, [])

  const binTarget = resolveLauncherTarget({
    env: { EVENTMEM_ROOT: '/opt/em' },
    platform: 'linux',
    isFile: (p) => p === '/opt/em/venv/bin/eventmem-daemon',
  })
  assert.equal(binTarget.kind, 'bin')
  assert.equal(binTarget.command, '/opt/em/venv/bin/eventmem-daemon')

  // Windows uses daemon.cmd via explicit ComSpec (never bare PATH cmd.exe, no venv/bin fallback).
  const winRoot = 'C:\\win\\em'
  const winCmd = win32.join(winRoot, 'daemon.cmd')
  const comspec = 'C:\\Windows\\System32\\cmd.exe'
  const winOptions = { platform: 'win32', isFile: (p) => p === winCmd }
  const winTarget = resolveLauncherTarget({
    ...winOptions,
    env: { EVENTMEM_ROOT: winRoot, ComSpec: comspec },
    isComspecFile: (p) => p === comspec,
  })
  assert.equal(winTarget.kind, 'cmd')
  assert.equal(winTarget.command, comspec)
  assert.deepEqual(winTarget.prefixArgs, ['/d', '/c', winCmd])

  // Bare ComSpec without full path falls back to SystemRoot\System32\cmd.exe, never 'cmd.exe'.
  const fallbackOptions = {
    ...winOptions,
    env: { EVENTMEM_ROOT: winRoot, ComSpec: 'cmd.exe', SystemRoot: 'D:\\Win' },
  }
  const fallbackComspecPath = 'D:\\Win\\System32\\cmd.exe'
  const winFallbackComspec = resolveLauncherTarget({
    ...fallbackOptions,
    isComspecFile: (p) => p === fallbackComspecPath,
  })
  assert.equal(winFallbackComspec.command, fallbackComspecPath)
  assert.equal(resolveLauncherTarget({ ...fallbackOptions, isComspecFile: () => false }), null)

  // Windows rejects POSIX venv/bin fallback and shell injection metacharacters.
  assert.equal(
    resolveLauncherTarget({
      env: { EVENTMEM_ROOT: winRoot },
      platform: 'win32',
      isFile: (p) => p === win32.join(winRoot, 'venv', 'bin', 'eventmem-daemon'),
      isComspecFile: () => true,
    }),
    null,
  )
  assert.equal(
    resolveLauncherTarget({
      env: { EVENTMEM_ROOT: 'C:\\win\\bad&calc' },
      platform: 'win32',
      isFile: () => true,
      isComspecFile: () => true,
    }),
    null,
  )
  assert.equal(
    resolveLauncherTarget({
      env: { EVENTMEM_ROOT: '/posix/bad\ncmd' },
      platform: 'linux',
      isFile: () => true,
    }),
    null,
  )
})

test('localEndpointOf enforces loopback and excludes remote/tunnel configs', () => {
  assert.deepEqual(localEndpointOf(resolveConfig({ mode: 'local', baseUrl: 'http://127.0.0.1:9123' })), {
    host: '127.0.0.1',
    port: 9123,
  })
  assert.deepEqual(localEndpointOf(resolveConfig({ mode: 'local', baseUrl: 'http://localhost:9456' })), {
    host: 'localhost',
    port: 9456,
  })
  assert.deepEqual(localEndpointOf(resolveConfig({ mode: 'local', baseUrl: 'http://[::1]:9457' })), {
    host: '::1',
    port: 9457,
  })
  assert.equal(localEndpointOf(resolveConfig({ mode: 'remote', tunnelHost: 'box', baseUrl: 'http://127.0.0.1:9123' })), null)
  assert.equal(localEndpointOf(resolveConfig({ mode: 'local', tunnelHost: 'box', baseUrl: 'http://127.0.0.1:9123' })), null)
  assert.equal(localEndpointOf(resolveConfig({ mode: 'local', baseUrl: 'http://192.168.1.10:9123' })), null)

  // The daemon binds a plain IPv4 socket: localhost is handed over as a numeric address and
  // IPv6 loopback has no bindable equivalent.
  assert.equal(bindHostFor('localhost'), '127.0.0.1')
  assert.equal(bindHostFor('LOCALHOST'), '127.0.0.1')
  assert.equal(bindHostFor('127.0.0.1'), '127.0.0.1')
  assert.equal(bindHostFor('::1'), '')
})

test('launches only on first connection-unavailable probe and never on wrong identity, schema, auth, or remote', async () => {
  // 1. Wrong service identity: never launches, even if the port later stops listening.
  let closeAfterFirst = false
  await withServer((req, res) => {
    json(res, 200, healthPayload({ service: 'other-service' }))
  }, async (baseUrl, port, server) => {
    const spawns = []
    const net = new Net({ baseUrl })
    const mgr = new LocalDaemonManager({
      cfg: resolveConfig({ mode: 'local', baseUrl }),
      net,
      env: { EVENTMEM_ROOT: '/fake/root' },
      platform: 'linux',
      isFile: (p) => p === '/fake/root/daemon.sh',
      spawn: (...args) => { spawns.push(args); return { unref() {}, on() {} } },
    })
    assert.equal(await mgr.start(), null)
    assert.equal(spawns.length, 0)
    assert.equal(mgr.keepaliveTimer, null)

    await new Promise((resolve) => server.close(resolve))
    closeAfterFirst = true
    assert.equal(await mgr.start(), null)
    assert.equal(spawns.length, 0)
    mgr.stop()
  })
  assert.equal(closeAfterFirst, true)

  // 2. Invalid schema: never launches.
  await withServer((req, res) => {
    json(res, 200, healthPayload({ schema: 'bad' }))
  }, async (baseUrl) => {
    const spawns = []
    const mgr = new LocalDaemonManager({
      cfg: resolveConfig({ mode: 'local', baseUrl }),
      net: new Net({ baseUrl }),
      env: { EVENTMEM_ROOT: '/fake/root' },
      platform: 'linux',
      isFile: (p) => p === '/fake/root/daemon.sh',
      spawn: (...args) => { spawns.push(args); return { unref() {}, on() {} } },
    })
    assert.equal(await mgr.start(), null)
    assert.equal(spawns.length, 0)
    mgr.stop()
  })

  // 3. HTTP 401 / 503 auth or server errors: never launches.
  for (const status of [401, 403, 503]) {
    await withServer((req, res) => {
      json(res, status, { error: `http ${status}` })
    }, async (baseUrl) => {
      const spawns = []
      const mgr = new LocalDaemonManager({
        cfg: resolveConfig({ mode: 'local', baseUrl }),
        net: new Net({ baseUrl }),
        env: { EVENTMEM_ROOT: '/fake/root' },
        platform: 'linux',
        isFile: (p) => p === '/fake/root/daemon.sh',
        spawn: (...args) => { spawns.push(args); return { unref() {}, on() {} } },
      })
      assert.equal(await mgr.start(), null)
      assert.equal(spawns.length, 0)
      mgr.stop()
    })
  }

  // 4. Remote mode: never launches even if port is closed.
  const deadPort = await getFreePort()
  const deadUrl = `http://127.0.0.1:${deadPort}`
  const remoteSpawns = []
  const remoteMgr = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'remote', tunnelHost: 'my-box', baseUrl: deadUrl }),
    net: new Net({ baseUrl: deadUrl }),
    env: { EVENTMEM_ROOT: '/fake/root' },
    platform: 'linux',
    isFile: (p) => p === '/fake/root/daemon.sh',
    spawn: (...args) => { remoteSpawns.push(args); return { unref() {}, on() {} } },
  })
  assert.equal(await remoteMgr.start(), null)
  assert.equal(remoteSpawns.length, 0)
  remoteMgr.stop()
})

test('Windows detached spawn passes safe args and hides console without shell', async () => {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const spawns = []
  let unreffed = false
  let delayedServer = null
  const winRoot = 'C:\\win\\root'
  const cmdPath = win32.join(winRoot, 'daemon.cmd')
  const comspec = 'C:\\Windows\\System32\\cmd.exe'

  const mgr = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl }),
    net: new Net({ baseUrl }),
    env: { EVENTMEM_ROOT: winRoot, ComSpec: comspec },
    platform: 'win32',
    isFile: (p) => p === cmdPath,
    isComspecFile: (p) => p === comspec,
    pollIntervalMs: 25,
    startupTimeoutMs: 8000,
    spawn: (cmd, argv, opts) => {
      spawns.push({ cmd, argv, opts })
      delayedServer = createServer((req, res) => json(res, 200, healthPayload()))
      delayedServer.listen(port, '127.0.0.1')
      return {
        on() {},
        unref() { unreffed = true },
      }
    },
  })

  try {
    const health = await mgr.start()
    assert.ok(health)
    assert.equal(spawns.length, 1)
    assert.equal(spawns[0].cmd, comspec)
    assert.deepEqual(spawns[0].argv, [
      '/d', '/c', cmdPath,
      '--host', '127.0.0.1',
      '--port', String(port),
      '--idle-timeout', String(IDLE_TIMEOUT_SECONDS),
    ])
    assert.equal(spawns[0].opts.detached, true)
    assert.equal(spawns[0].opts.stdio, 'ignore')
    assert.equal(spawns[0].opts.windowsHide, true)
    assert.equal(spawns[0].opts.shell, false)
    assert.equal(unreffed, true)
  } finally {
    mgr.stop()
    if (delayedServer) await new Promise((resolve) => delayedServer.close(resolve))
  }
})

test('a localhost URL launches on the numeric 127.0.0.1 and IPv6 loopback never launches a doomed daemon', async () => {
  const port = await getFreePort()
  const baseUrl = `http://localhost:${port}`
  const spawns = []
  let started = null
  const mgr = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl }),
    net: new Net({ baseUrl }),
    env: { EVENTMEM_ROOT: '/fake/root' },
    platform: 'linux',
    isFile: (p) => p === '/fake/root/daemon.sh',
    pollIntervalMs: 25,
    startupTimeoutMs: 8000,
    spawn: (cmd, argv, opts) => {
      spawns.push({ cmd, argv, opts })
      // Dual-stack stub: reachable whether the client resolves localhost to 127.0.0.1 or ::1.
      started = createServer((req, res) => json(res, 200, healthPayload()))
      started.listen(port)
      return { on() {}, unref() {} }
    },
  })
  try {
    assert.ok(await mgr.start())
    assert.equal(spawns.length, 1)
    assert.deepEqual(spawns[0].argv, ['--host', '127.0.0.1', '--port', String(port), '--idle-timeout', '600'])
    assert.equal(spawns[0].cmd, '/fake/root/daemon.sh')
  } finally {
    mgr.stop()
    if (started) await new Promise((resolve) => started.close(resolve))
  }

  // The daemon serves a plain IPv4 socket and cannot bind ::1, so an IPv6-loopback URL with
  // nothing listening must stay unreachable instead of spawning a process that dies at bind.
  const port6 = await getFreePort()
  const url6 = `http://[::1]:${port6}`
  const spawns6 = []
  const mgr6 = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl: url6 }),
    net: new Net({ baseUrl: url6 }),
    env: { EVENTMEM_ROOT: '/fake/root' },
    platform: 'linux',
    isFile: () => true,
    pollIntervalMs: 10,
    startupTimeoutMs: 500,
    spawn: () => { spawns6.push(1); return { on() {}, unref() {} } },
  })
  assert.equal(await mgr6.start(), null)
  assert.equal(spawns6.length, 0)
  mgr6.stop()
})

test('EVENTMEM_NO_LOCAL_LAUNCH suppresses launching while health routing stays unchanged', async () => {
  assert.equal(localLaunchDisabled({ EVENTMEM_NO_LOCAL_LAUNCH: '1' }), true)
  assert.equal(localLaunchDisabled({ EVENTMEM_NO_LOCAL_LAUNCH: ' TRUE ' }), true)
  assert.equal(localLaunchDisabled({ EVENTMEM_NO_LOCAL_LAUNCH: '0' }), false)
  assert.equal(localLaunchDisabled({}), false)

  // A reachable tunnel: health and keepalive behave exactly as without the opt-out.
  await withServer((req, res) => json(res, 200, healthPayload()), async (baseUrl) => {
    const spawns = []
    const mgr = new LocalDaemonManager({
      cfg: resolveConfig({ mode: 'local', baseUrl }),
      net: new Net({ baseUrl }),
      env: { EVENTMEM_ROOT: '/fake/root', EVENTMEM_NO_LOCAL_LAUNCH: '1' },
      platform: 'linux',
      isFile: () => true,
      keepaliveMs: 40,
      spawn: () => { spawns.push(1); return { on() {}, unref() {} } },
    })
    assert.ok(await mgr.start())
    assert.equal(spawns.length, 0)
    assert.notEqual(mgr.keepaliveTimer, null, 'keepalive still keeps an externally started daemon alive')
    mgr.stop()
  })

  // A dead tunnel port with the standard launcher installed: still no local spawn.
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const spawns = []
  const mgr = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl }),
    net: new Net({ baseUrl }),
    env: { EVENTMEM_ROOT: '/fake/root', EVENTMEM_NO_LOCAL_LAUNCH: '1' },
    platform: 'linux',
    isFile: () => true,
    startupTimeoutMs: 400,
    pollIntervalMs: 10,
    spawn: () => { spawns.push(1); return { on() {}, unref() {} } },
  })
  assert.equal(await mgr.start(), null)
  assert.equal(spawns.length, 0, 'an opted-out host never spawns a daemon')
  mgr.stop()

  // Remote / tunnel configs skip launching regardless of the environment variable.
  const remote = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'remote', baseUrl }),
    net: new Net({ baseUrl }),
    env: { EVENTMEM_ROOT: '/fake/root' },
    platform: 'linux',
    isFile: () => true,
    spawn: () => { spawns.push(1); return { on() {}, unref() {} } },
  })
  assert.equal(remote.isLocal(), false)
  assert.equal(await remote.start(), null)
  assert.equal(spawns.length, 0)
  remote.stop()
})

test('only an accepted shutdown marks an explicit stop; a 409 restart conflict does not', async () => {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  let mode = 'conflict'
  const server = createServer((req, res) => {
    if (req.url === '/api/health') return json(res, 200, healthPayload())
    if (req.url === '/api/shutdown') {
      return mode === 'conflict'
        ? json(res, 409, { error: 'restart already in progress' })
        : json(res, 200, { ok: true, stopping: true })
    }
    return json(res, 200, {})
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))

  let handler = null
  let marks = 0
  const ctx = {
    get: () => undefined,
    inject: (_names, fn) => fn({ effect: (f) => f(), connection: { fetch: { register: (r) => { handler = r.fetch } } } }),
  }
  registerConsole(ctx, { mode: 'local', baseUrl, timeoutMs: 2000 }, new Net({ baseUrl }), {
    onShutdown: () => { marks += 1 },
  })

  const post = () => handler(new Request('http://localhost/api/eventmem?path=shutdown', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }))
  try {
    const conflict = await post()
    assert.equal(conflict.status, 409)
    assert.equal(marks, 0, 'a 409 restart conflict is not a successful shutdown')

    mode = 'ok'
    const stopped = await post()
    assert.equal(stopped.status, 200)
    assert.equal(marks, 1, 'an accepted shutdown marks exactly once')
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('concurrent activations in the same process serialize startup and spawn only once', async () => {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const spawns = []
  let startedServer = null

  const spawnOnce = (cmd, argv, opts) => {
    spawns.push({ cmd, argv, opts })
    setTimeout(() => {
      startedServer = createServer((req, res) => json(res, 200, healthPayload()))
      startedServer.listen(port, '127.0.0.1')
    }, 60)
    return { on() {}, unref() {} }
  }

  const makeMgr = () => new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl }),
    net: new Net({ baseUrl }),
    env: { EVENTMEM_ROOT: '/shared/root' },
    platform: 'linux',
    isFile: (p) => p === '/shared/root/daemon.sh',
    pollIntervalMs: 25,
    startupTimeoutMs: 8000,
    spawn: spawnOnce,
  })

  const mgrA = makeMgr()
  const mgrB = makeMgr()
  try {
    const [hA, hB] = await Promise.all([mgrA.start(), mgrB.start()])
    assert.ok(hA && hB)
    assert.equal(spawns.length, 1)
    assert.equal(KEEPALIVE_INTERVAL_MS, 210_000)
  } finally {
    mgrA.stop()
    mgrB.stop()
    if (startedServer) await new Promise((resolve) => startedServer.close(resolve))
  }
})

test('keepalive survives a transient failure, never relaunches, and stops only on dispose or explicit stop', async (t) => {
  let healthCalls = 0
  let failHealth = false
  let spawns = 0
  await withServer((req, res) => {
    if (req.url === '/api/health') {
      healthCalls += 1
      if (failHealth) return res.destroy()
      return json(res, 200, healthPayload())
    }
    return json(res, 404, { error: 'not found' })
  }, async (baseUrl) => {
    const net = new Net({ baseUrl })
    const health = t.mock.method(net, 'health')
    const mgr = new LocalDaemonManager({
      cfg: resolveConfig({ mode: 'local', baseUrl }),
      net,
      env: { EVENTMEM_ROOT: '/fake/root' },
      platform: 'linux',
      isFile: (p) => p === '/fake/root/daemon.sh',
      keepaliveMs: 40,
      spawn: () => { spawns += 1; return { on() {}, unref() {} } },
    })
    assert.ok(await mgr.start())
    assert.equal(spawns, 0, 'existing daemon reused')
    await new Promise((resolve) => setTimeout(resolve, 110))
    const callsWhileHealthy = healthCalls
    assert.ok(callsWhileHealthy >= 2, `expected keepalive hits, got ${callsWhileHealthy}`)

    // One transient failure (dropped socket) must not end keepalive for the host's life.
    failHealth = true
    const beforeFailure = healthCalls
    await new Promise((resolve) => setTimeout(resolve, 130))
    assert.equal(spawns, 0, 'keepalive must never relaunch')
    assert.notEqual(mgr.keepaliveTimer, null, 'a single failure must not stop keepalive')
    assert.ok(healthCalls > beforeFailure, 'keepalive keeps probing after a failure')

    // Recovery: the next tick reaches the daemon again.
    failHealth = false
    const beforeRecovery = healthCalls
    await new Promise((resolve) => setTimeout(resolve, 110))
    assert.ok(healthCalls > beforeRecovery, 'keepalive recovers without a relaunch')
    assert.equal(spawns, 0)

    // Explicit Stop is the only failure-side stop: keepalive ends and stays ended.
    mgr.markExplicitStop()
    assert.equal(mgr.keepaliveTimer, null, 'explicit stop ends keepalive')
    // A probe started before Stop may still reach the server after Stop.
    const probesAtStop = health.mock.calls
    await Promise.all(probesAtStop.map(({ result }) => result))
    const atStop = healthCalls
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(healthCalls, atStop)
    assert.equal(health.mock.callCount(), probesAtStop.length, 'no new probes after explicit stop')
    assert.equal(await mgr.start(), null, 'a stopped daemon is never restarted by this host')
    assert.equal(spawns, 0)
    mgr.stop()
  })
})

test('waitIfStarting drops its abort listener and returns promptly when the turn is cancelled', async () => {
  const baseUrl = 'http://127.0.0.1:9'
  const mgr = new LocalDaemonManager({
    cfg: resolveConfig({ mode: 'local', baseUrl }),
    net: new Net({ baseUrl }),
    env: {},
    platform: 'linux',
    isFile: () => false,
  })
  let resolveStartup
  mgr.startupPromise = new Promise((resolve) => { resolveStartup = resolve })

  const listeners = new Set()
  let aborted = false
  const signal = {
    get aborted() { return aborted },
    addEventListener: (_type, fn) => { listeners.add(fn) },
    removeEventListener: (_type, fn) => { listeners.delete(fn) },
  }

  const waiting = mgr.waitIfStarting(signal)
  assert.equal(listeners.size, 1, 'the wait registers exactly one abort listener')
  aborted = true
  for (const fn of [...listeners]) fn()
  await waiting
  assert.equal(listeners.size, 0, 'the abort listener is removed once the wait ends')

  // No signal: waiting is still possible and does not throw.
  const plain = mgr.waitIfStarting(null)
  resolveStartup(null)
  await plain
  mgr.stop()
})

test('POST shutdown is allowlisted under existing auth path and keeps daemon stopped across polling and user actions', async () => {
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const calls = []
  let authToken = 'secret-tok'

  let daemonServer = createServer(async (req, res) => {
    const url = new URL(req.url, baseUrl)
    calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization || '' })
    if (url.pathname === '/api/health') return json(res, 200, healthPayload({ auth: 'token' }))
    if (req.headers.authorization !== `Bearer ${authToken}`) {
      return json(res, 401, { error: 'missing or invalid API token' })
    }
    if (url.pathname === '/api/shutdown' && req.method === 'POST') {
      json(res, 200, { ok: true, stopping: true })
      setImmediate(() => { daemonServer.close(); daemonServer.closeAllConnections?.() })
      return
    }
    if (url.pathname === '/api/status') return json(res, 200, { ok: true })
    if (url.pathname === '/api/mem/front/user') return json(res, 200, { system_prompt: '' })
    if (url.pathname === '/api/mem/projects') return json(res, 200, { projects: [] })
    return json(res, 404, { error: 'not found' })
  })
  await new Promise((resolve) => daemonServer.listen(port, '127.0.0.1', resolve))

  // Check unauthorized POST shutdown does NOT pass auth nor mark explicit stop.
  let unauthHandler
  let unauthStopped = false
  registerConsole(
    { get: () => undefined, inject: (_, fn) => fn({ effect: (f) => f(), connection: { fetch: { register: (r) => { unauthHandler = r.fetch } } } }) },
    { mode: 'local', baseUrl, timeoutMs: 2000 },
    new Net({ baseUrl }),
    { onShutdown: () => { unauthStopped = true } },
  )
  const unauthResp = await unauthHandler(new Request('http://localhost/api/eventmem?path=shutdown', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }))
  assert.equal(unauthResp.status, 401)
  assert.equal(unauthStopped, false)

  // Now mount full host via apply() with explicit token and real temp EVENTMEM_ROOT + mock launcher.
  const tmpRoot = mkdtempSync(join(tmpdir(), 'eventmem-dsh-stop-'))
  const prevRoot = process.env.EVENTMEM_ROOT
  const markerFile = join(tmpRoot, 'spawned.txt')
  const launcherPath = join(tmpRoot, process.platform === 'win32' ? 'daemon.cmd' : 'daemon.sh')
  if (process.platform === 'win32') {
    writeFileSync(launcherPath, `@echo off\r\necho spawned>>"${markerFile}"\r\n`, 'utf8')
  } else {
    writeFileSync(launcherPath, `#!/bin/sh\necho spawned >> "${markerFile}"\n`, 'utf8')
    chmodSync(launcherPath, 0o755)
  }
  process.env.EVENTMEM_ROOT = tmpRoot

  const { ctx, handlers, tools, getConsoleHandler } = makeFakeCtx()
  const dispose = apply(ctx, {
    mode: 'local',
    baseUrl,
    token: authToken,
    prefetch: true,
    extract: false,
    reminder: false,
    logFile: '',
  })
  try {
    await new Promise((resolve) => setTimeout(resolve, 80))
    const consoleFetch = getConsoleHandler()
    assert.ok(consoleFetch)

    const shutdownResp = await consoleFetch(new Request('http://localhost/api/eventmem?path=shutdown', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }))
    assert.equal(shutdownResp.status, 200)
    assert.deepEqual(await shutdownResp.json(), { ok: true, stopping: true })
    await new Promise((resolve) => setTimeout(resolve, 60))

    // Subsequent status, health, setup polling must NOT relaunch.
    const statusResp = await consoleFetch(new Request('http://localhost/api/eventmem?path=status'))
    assert.equal(statusResp.status, 502)
    const setupResp = await consoleFetch(new Request('http://localhost/api/eventmem?path=setup'))
    assert.equal(setupResp.status, 200)
    assert.ok((await setupResp.json()).installHints)

    // Subsequent user actions (prefetch / tool) must keep daemon stopped while current host remains up.
    const preStep = handlers.get('agent/pre-step').at(-1)
    const decision = await preStep({ agent: { session: { id: 's1' } }, step: 1 }, async () => ({
      kind: 'enter',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'hello world' }] }],
    }))
    assert.equal(decision.messages.length, 1)
    const evtRes = JSON.parse(await tools.get('evt_add').execute({
      events: [{ kind: '结果', text: 'should not spawn' }],
    }, { agent: { session: { id: 's1' } } }))
    assert.ok(evtRes.error)

    await assert.rejects(async () => {
      await new Promise((resolve, reject) => {
        const sock = createConnection({ host: '127.0.0.1', port })
        sock.on('connect', () => { sock.destroy(); resolve() })
        sock.on('error', reject)
      })
    })
  } finally {
    dispose()
    if (prevRoot === undefined) delete process.env.EVENTMEM_ROOT
    else process.env.EVENTMEM_ROOT = prevRoot
    rmSync(tmpRoot, { recursive: true, force: true })
    try { daemonServer.close() } catch {}
  }
})

test('apply() launches local daemon.sh when port is initially unavailable and missing launcher stays silent with old setup hints', async (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX launcher integration test uses daemon.sh')
    return
  }

  // 1. Missing launcher: silent degradation, old setup hints intact.
  const emptyRoot = mkdtempSync(join(tmpdir(), 'eventmem-dsh-empty-'))
  const prevRoot = process.env.EVENTMEM_ROOT
  const unusedPort = await getFreePort()
  const unusedUrl = `http://127.0.0.1:${unusedPort}`
  process.env.EVENTMEM_ROOT = emptyRoot
  const fakeA = makeFakeCtx()
  const disposeA = apply(fakeA.ctx, { mode: 'local', baseUrl: unusedUrl, logFile: '' })
  try {
    await new Promise((resolve) => setTimeout(resolve, 60))
    const setupRes = await fakeA.getConsoleHandler()(new Request('http://localhost/api/eventmem?path=setup'))
    const snap = await setupRes.json()
    assert.equal(snap.daemon, null)
    assert.equal(snap.installHints.consoleUrl, 'http://127.0.0.1:9123')
    assert.equal(snap.installHints.endpointUrl, unusedUrl)
    assert.match(snap.installHints.unix, /install\.sh/)
    assert.ok(!fakeA.logs.warn.some((m) => /launcher/i.test(m)), 'missing launcher must not warn about launcher')
  } finally {
    disposeA()
    if (prevRoot === undefined) delete process.env.EVENTMEM_ROOT
    else process.env.EVENTMEM_ROOT = prevRoot
    rmSync(emptyRoot, { recursive: true, force: true })
  }

  // 2. Real local daemon.sh launched by apply() on connection unavailable.
  const launchRoot = mkdtempSync(join(tmpdir(), 'eventmem-dsh-launch-'))
  const port = await getFreePort()
  const baseUrl = `http://127.0.0.1:${port}`
  const argsLog = join(launchRoot, 'args.json')
  const pidFile = join(launchRoot, 'mock.pid')
  const stubServerScript = join(launchRoot, 'stub_daemon.mjs')
  writeFileSync(
    stubServerScript,
    `import { createServer } from 'node:http';\n`
    + `import { writeFileSync } from 'node:fs';\n`
    + `writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(process.argv.slice(2)));\n`
    + `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\n`
    + `const args = process.argv.slice(2);\n`
    + `const host = args[args.indexOf('--host') + 1];\n`
    + `const port = Number(args[args.indexOf('--port') + 1]);\n`
    + `const srv = createServer((req, res) => {\n`
    + `  const body = req.url === '/api/health'\n`
    + `    ? { status: 'ok', service: 'eventmem-daemon', api: 1, schema: 12, instance_id: 'd'.repeat(32), db_id: '0123456789abcdef', auth: 'none', capabilities: { embedding: false, decision: false } }\n`
    + `    : req.url === '/api/mem/front/user' ? { system_prompt: '' }\n`
    + `    : req.url === '/api/mem/projects' ? { projects: [] }\n`
    + `    : req.url === '/api/shutdown' ? { ok: true, stopping: true }\n`
    + `    : { error: 'not found' };\n`
    + `  const raw = JSON.stringify(body);\n`
    + `  res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) });\n`
    + `  res.end(raw);\n`
    + `  if (req.url === '/api/shutdown') setImmediate(() => { srv.close(); process.exit(0); });\n`
    + `});\n`
    + `srv.listen(port, host);\n`,
    'utf8',
  )
  const daemonSh = join(launchRoot, 'daemon.sh')
  writeFileSync(
    daemonSh,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(stubServerScript)} "$@"\n`,
    'utf8',
  )
  chmodSync(daemonSh, 0o755)

  process.env.EVENTMEM_ROOT = launchRoot
  const fakeB = makeFakeCtx()
  const disposeB = apply(fakeB.ctx, { mode: 'local', baseUrl, logFile: '' })
  try {
    const deadline = Date.now() + 4000
    let connected = false
    while (Date.now() < deadline) {
      const resp = await fakeB.getConsoleHandler()(new Request('http://localhost/api/eventmem?path=setup'))
      const body = await resp.json()
      if (body.daemon && body.daemon.ok) {
        connected = true
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    assert.equal(connected, true, 'apply() must bring up local daemon via daemon.sh')
    const recordedArgs = JSON.parse((await import('node:fs')).readFileSync(argsLog, 'utf8'))
    assert.deepEqual(recordedArgs, ['--host', '127.0.0.1', '--port', String(port), '--idle-timeout', '600'])

    const stopResp = await fakeB.getConsoleHandler()(new Request('http://localhost/api/eventmem?path=shutdown', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }))
    assert.equal(stopResp.status, 200)
  } finally {
    disposeB()
    try {
      const pid = Number((await import('node:fs')).readFileSync(pidFile, 'utf8').trim())
      if (pid > 0) process.kill(pid, 'SIGTERM')
    } catch {}
    if (prevRoot === undefined) delete process.env.EVENTMEM_ROOT
    else process.env.EVENTMEM_ROOT = prevRoot
    rmSync(launchRoot, { recursive: true, force: true })
  }
})
