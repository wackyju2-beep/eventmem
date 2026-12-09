/**
 * eventmem / dsh — local on-demand daemon launch & light health keepalive.
 *
 * Cross-machine / remote mode (`mode: 'remote'` or `tunnel: true` or non-loopback URL)
 * never launches locally: TunnelSupervisor owns remote forwarding. In local loopback mode,
 * the host checks `/api/health` once at startup; only when that first probe fails with a
 * connection-unavailable error (never wrong identity, schema, auth, or HTTP error) does it
 * launch `<root>/daemon.cmd` (Windows) or `<root>/daemon.sh` / `venv/bin/eventmem-daemon`
 * (POSIX) detached with `--idle-timeout 600`. Once connected locally, a light `GET /api/health`
 * keepalive runs every 3.5 minutes until disposed or explicitly stopped.
 *
 * A loopback port may also be an SSH forward the user manages outside the adapter (the manual
 * `ssh -L` route with `mode: 'local'`); that is indistinguishable from a local daemon, so
 * `EVENTMEM_NO_LOCAL_LAUNCH=1` suppresses launching too (mode `remote` / `tunnel: true` already
 * never launches).
 */

import { spawn as nodeSpawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { homedir as nodeHomedir } from 'node:os'
import { isAbsolute as nodeIsAbsolute, join as nodeJoin, posix, resolve as nodeResolve, win32 } from 'node:path'

export const IDLE_TIMEOUT_SECONDS = 600
export const KEEPALIVE_INTERVAL_MS = 210_000
export const STARTUP_TIMEOUT_MS = 6000
export const STARTUP_POLL_INTERVAL_MS = 150
export const KEEPALIVE_TIMEOUT_MS = 3000

const UNSAFE_WIN_CHARS = /[&|<>^%!"\r\n\0]/
const UNSAFE_POSIX_CHARS = /[\r\n\0]/

/** Process-wide serialization so concurrent activations never spawn duplicate daemons. */
const inflightStartups = new Map()

function defaultIsFile(target) {
  try {
    return statSync(target).isFile()
  } catch {
    return false
  }
}

/**
 * The bind address to hand the daemon for a loopback URL host. The daemon listens on a
 * plain IPv4 socket (POSIX Python resolves `localhost` through `AF_INET`), so `localhost`
 * is turned into the numeric `127.0.0.1` instead of leaving the choice to resolver order.
 * IPv6 loopback (`::1`) cannot be bound by that server; return '' so no doomed launch is
 * attempted (an already-running daemon on `[::1]` is still used as-is).
 */
export function bindHostFor(raw) {
  const host = String(raw || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost') return '127.0.0.1'
  if (host === '::1') return ''
  return host
}

const TRUE_ENV_VALUES = new Set(['1', 'true', 'yes', 'on'])

/**
 * Whether this host must never start a daemon itself (`EVENTMEM_NO_LOCAL_LAUNCH`).
 * Shared with the Hermes provider so one switch covers both hosts.
 */
export function localLaunchDisabled(env = process.env) {
  const raw = String((env && env.EVENTMEM_NO_LOCAL_LAUNCH) || '').trim().toLowerCase()
  return TRUE_ENV_VALUES.has(raw)
}

/** True for `localhost`, `::1`, or IPv4 `127.0.0.0/8`. */
export function isLoopbackHostname(raw) {
  const host = String(raw || '').trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) return false
  if (host === 'localhost' || host === '::1') return true
  const parts = host.split('.')
  if (parts.length !== 4 || parts[0] !== '127') return false
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255)
}

/**
 * Extract validated `{ host, port }` when `cfg` targets a local loopback daemon.
 * Returns `null` for remote / SSH tunnel configurations or invalid/non-loopback URLs.
 */
export function localEndpointOf(cfg, net) {
  if (!cfg || typeof cfg !== 'object') return null
  if (cfg.mode === 'remote' || cfg.tunnel === true || String(cfg.tunnelHost || '').trim()) {
    return null
  }
  if (net && net.baseUrlError) return null
  let parsed
  try {
    parsed = new URL(String(cfg.baseUrl || ''))
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!isLoopbackHostname(host)) return null
  const port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { host, port }
}

function pathModFor(platform, sample = '') {
  if (platform === 'win32') {
    if (sample && sample.startsWith('/') && !sample.startsWith('//')) return posix
    return win32
  }
  return posix
}

/**
 * Resolve `EVENTMEM_ROOT` or platform `<USERPROFILE|HOME>/.hermes/eventmem`.
 */
export function resolveEventmemRoot(options = {}) {
  const env = options.env || process.env
  const platform = options.platform || process.platform
  const homedir = options.homedir || nodeHomedir
  const explicit = String(env.EVENTMEM_ROOT || '').trim()
  if (explicit) {
    if (UNSAFE_POSIX_CHARS.test(explicit)) return ''
    return pathModFor(platform, explicit).resolve(explicit)
  }
  const home = platform === 'win32'
    ? (String(env.USERPROFILE || '').trim() || String(env.HOME || '').trim() || homedir())
    : (String(env.HOME || '').trim() || homedir())
  if (!home || UNSAFE_POSIX_CHARS.test(home)) return ''
  const p = pathModFor(platform, home)
  return p.join(p.resolve(home), '.hermes', 'eventmem')
}

function resolveComspec(env, platform, isComspecFile) {
  // Keep the native filesystem check by default; simulated targets can supply their own.
  const checkFile = isComspecFile ?? (platform === process.platform ? defaultIsFile : null)
  const candidates = []
  const rawComspec = String(env.ComSpec || env.COMSPEC || '').trim()
  if (rawComspec) candidates.push(rawComspec)
  const sysRoot = String(env.SystemRoot || env.WINDIR || 'C:\\Windows').trim()
  if (sysRoot) candidates.push(`${sysRoot.replace(/[\\/]+$/, '')}\\System32\\cmd.exe`)

  for (const candidate of candidates) {
    if (UNSAFE_WIN_CHARS.test(candidate)) continue
    if (!/^(?:[A-Za-z]:[\\/]|\\\\)/.test(candidate)) continue
    if (!/[\\/]cmd\.exe$/i.test(candidate)) continue
    if (checkFile && !checkFile(candidate)) continue
    return candidate
  }
  return ''
}

/**
 * Resolve an explicit safe launcher target without PATH fallback or shell interpolation.
 * Returns `null` when missing or unsafe.
 */
export function resolveLauncherTarget(options = {}) {
  const env = options.env || process.env
  const platform = options.platform || process.platform
  const isFile = options.isFile || defaultIsFile
  const root = resolveEventmemRoot({ env, platform, homedir: options.homedir })
  const p = pathModFor(platform, root)
  if (!root || !p.isAbsolute(root)) return null

  if (platform === 'win32') {
    const cmdPath = p.join(root, 'daemon.cmd')
    if (UNSAFE_WIN_CHARS.test(cmdPath) || !isFile(cmdPath)) return null
    const comspec = resolveComspec(env, platform, options.isComspecFile)
    if (!comspec) return null
    return {
      kind: 'cmd',
      root,
      target: cmdPath,
      command: comspec,
      prefixArgs: ['/d', '/c', cmdPath],
    }
  }

  const shPath = p.join(root, 'daemon.sh')
  if (!UNSAFE_POSIX_CHARS.test(shPath) && isFile(shPath)) {
    return { kind: 'sh', root, target: shPath, command: shPath, prefixArgs: [] }
  }
  const binPath = p.join(root, 'venv', 'bin', 'eventmem-daemon')
  if (!UNSAFE_POSIX_CHARS.test(binPath) && isFile(binPath)) {
    return { kind: 'bin', root, target: binPath, command: binPath, prefixArgs: [] }
  }
  return null
}

function buildSpawnEnv(env, root) {
  const out = { ...env }
  if (!String(out.EVENTMEM_ROOT || '').trim()) out.EVENTMEM_ROOT = root
  if (!String(out.PYTHONIOENCODING || '').trim()) out.PYTHONIOENCODING = 'utf-8'
  return out
}

function sleepAbortable(ms, shouldStop) {
  return new Promise((resolveSleep) => {
    if (shouldStop()) {
      resolveSleep()
      return
    }
    const timer = setTimeout(resolveSleep, ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
}

/**
 * Per-host-activation local daemon lifecycle manager.
 *
 * Guarantees:
 * - Only launches when the first actual health probe had `unavailable` (connection failure)
 *   on a local loopback endpoint, never on wrong identity / schema / auth / remote / SSH.
 * - Serialized per process and bounded in time.
 * - Keepalive (`GET /api/health`) runs every 3.5 min once local connected, with `.unref()` and
 *   cancellation on dispose or explicit Stop, and never relaunches on failure.
 * - Explicit Stop (`POST /api/shutdown`) stays stopped while this host remains up.
 */
export class LocalDaemonManager {
  /**
   * @param {{
   *   cfg: any,
   *   net: any,
   *   notify?: (level: string, message: string) => void,
   *   onConnected?: (health: any) => void,
   *   env?: NodeJS.ProcessEnv,
   *   platform?: string,
   *   homedir?: () => string,
   *   isFile?: (path: string) => boolean,
   *   isComspecFile?: (path: string) => boolean,
   *   spawn?: typeof nodeSpawn,
   *   keepaliveMs?: number,
   *   startupTimeoutMs?: number,
   *   pollIntervalMs?: number,
   * }} options
   */
  constructor(options) {
    this.cfg = options.cfg
    this.net = options.net
    this.notify = options.notify || (() => {})
    this.onConnected = options.onConnected || (() => {})
    this.env = options.env || process.env
    this.platform = options.platform || process.platform
    this.homedir = options.homedir || nodeHomedir
    this.isFile = options.isFile || defaultIsFile
    this.isComspecFile = options.isComspecFile
    this.spawn = options.spawn || nodeSpawn
    this.keepaliveMs = Number(options.keepaliveMs) > 0 ? Number(options.keepaliveMs) : KEEPALIVE_INTERVAL_MS
    this.startupTimeoutMs = Number(options.startupTimeoutMs) > 0 ? Number(options.startupTimeoutMs) : STARTUP_TIMEOUT_MS
    this.pollIntervalMs = Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : STARTUP_POLL_INTERVAL_MS

    this.endpoint = localEndpointOf(this.cfg, this.net)
    this.disposed = false
    this.explicitlyStopped = false
    this.firstProbeDone = false
    this.startupPromise = null
    this.keepaliveTimer = null
  }

  /** Whether this activation manages a local loopback endpoint. */
  isLocal() {
    return this.endpoint !== null
  }

  /** Start the one-time initial health probe (and bounded local launch if needed). */
  start() {
    if (this.disposed || this.explicitlyStopped) return Promise.resolve(null)
    if (this.startupPromise) return this.startupPromise
    this.startupPromise = this._runInitialProbe().finally(() => {
      this.startupPromise = null
    })
    return this.startupPromise
  }

  /** Wait for an in-flight initial startup without triggering a new launch. */
  async waitIfStarting(signal) {
    const pending = this.startupPromise
    if (!pending) return
    if (!signal) {
      await pending
      return
    }
    if (signal.aborted) return
    let onAbort = null
    try {
      await Promise.race([
        pending,
        new Promise((resolveAbort) => {
          onAbort = resolveAbort
          signal.addEventListener('abort', onAbort, { once: true })
        }),
      ])
    } finally {
      // The startup promise usually outlives the turn's signal; leaving this listener on a
      // long-lived AbortSignal leaks one closure per turn that raced a startup.
      if (onAbort) signal.removeEventListener('abort', onAbort)
    }
  }

  /** Explicit Stop (`POST /api/shutdown`): keep stopped for the rest of this host lifetime. */
  markExplicitStop() {
    this.explicitlyStopped = true
    this.firstProbeDone = true
    this.stopKeepalive()
    if (this.net) this.net.lastHealth = null
  }

  /** Cancel timers on plugin unload without stopping the shared daemon. */
  stop() {
    this.disposed = true
    this.stopKeepalive()
  }

  stopKeepalive() {
    if (this.keepaliveTimer !== null) {
      clearInterval(this.keepaliveTimer)
      this.keepaliveTimer = null
    }
  }

  startKeepalive() {
    if (!this.isLocal() || this.disposed || this.explicitlyStopped) return
    if (this.keepaliveTimer !== null) return
    const timer = setInterval(() => {
      void this._keepaliveTick()
    }, this.keepaliveMs)
    if (typeof timer.unref === 'function') timer.unref()
    this.keepaliveTimer = timer
  }

  async _keepaliveTick() {
    if (this.disposed || this.explicitlyStopped) {
      this.stopKeepalive()
      return
    }
    try {
      await this.net.health({ timeoutMs: KEEPALIVE_TIMEOUT_MS, retry: 0 })
    } catch {
      // One transient transport failure (tunnel blip, daemon restarting) must not end the
      // keepalive for the rest of the host's lifetime; the next tick probes again.
      // Never relaunch from here — startup happens once, from the initial probe.
    }
  }

  async _runInitialProbe() {
    if (this.disposed || this.explicitlyStopped) return null
    const health = await this.net.health({ timeoutMs: 2500, retry: 0 })
    const firstProbe = !this.firstProbeDone
    this.firstProbeDone = true

    if (this.disposed || this.explicitlyStopped) return null

    if (health) {
      if (this.isLocal()) this.startKeepalive()
      this.onConnected(health)
      return health
    }

    if (!firstProbe || !this.isLocal()) return null
    if (this.net.lastHealthKind !== 'unavailable' || this.net.identityError || this.net.baseUrlError) {
      return null
    }

    const launchedHealth = await this._serializedLaunch()
    if (launchedHealth && !this.disposed && !this.explicitlyStopped) {
      this.startKeepalive()
      this.onConnected(launchedHealth)
      return launchedHealth
    }
    return null
  }

  _serializedLaunch() {
    const endpoint = this.endpoint
    if (!endpoint) return Promise.resolve(null)
    const root = resolveEventmemRoot({ env: this.env, platform: this.platform, homedir: this.homedir })
    const key = `${root}|${endpoint.host}:${endpoint.port}`
    const existing = inflightStartups.get(key)
    if (existing) {
      return existing.then(async (health) => {
        if (this.disposed || this.explicitlyStopped) return null
        if (health) {
          // Verify against our own Net instance (may have different expectDbId/token).
          return await this.net.health({ timeoutMs: 1500, retry: 0 })
        }
        return null
      })
    }

    const flight = this._launchAndWait(endpoint).finally(() => {
      if (inflightStartups.get(key) === flight) {
        inflightStartups.delete(key)
      }
    })
    inflightStartups.set(key, flight)
    return flight
  }

  async _launchAndWait(endpoint) {
    if (this.disposed || this.explicitlyStopped) return null
    // Externally managed loopback forward: the port is not ours to fill.
    if (localLaunchDisabled(this.env)) return null

    const launcher = resolveLauncherTarget({
      env: this.env,
      platform: this.platform,
      homedir: this.homedir,
      isFile: this.isFile,
      isComspecFile: this.isComspecFile,
    })
    if (!launcher) return null
    const bindHost = bindHostFor(endpoint.host)
    if (!bindHost) return null

    const args = [
      ...launcher.prefixArgs,
      '--host', bindHost,
      '--port', String(endpoint.port),
      '--idle-timeout', String(IDLE_TIMEOUT_SECONDS),
    ]

    let spawnError = false
    try {
      const child = this.spawn(launcher.command, args, {
        cwd: launcher.root,
        env: buildSpawnEnv(this.env, launcher.root),
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        shell: false,
      })
      if (child && typeof child.on === 'function') {
        child.on('error', (error) => {
          spawnError = true
          this.notify('debug', `local daemon launch failed (${error && error.message ? error.message : error})`)
        })
      }
      if (child && typeof child.unref === 'function') {
        child.unref()
      }
    } catch (error) {
      this.notify('debug', `local daemon spawn skipped (${error && error.message ? error.message : error})`)
      return null
    }

    const deadline = Date.now() + this.startupTimeoutMs
    const shouldStop = () => this.disposed || this.explicitlyStopped || spawnError
    while (!shouldStop() && Date.now() < deadline) {
      await sleepAbortable(this.pollIntervalMs, shouldStop)
      if (shouldStop()) return null
      const health = await this.net.health({ timeoutMs: 1200, retry: 0 })
      if (health) return health
      if (this.net.lastHealthKind === 'identity' || this.net.lastHealthKind === 'http') {
        return null
      }
    }
    return null
  }
}
