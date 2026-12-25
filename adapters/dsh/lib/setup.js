/**
 * eventmem / dsh — the setup/status surface.
 *
 * Installing the bundle is not installing eventmem: the adapter is one process, the
 * daemon (database, recall, edge worker) is another. This module answers "what is
 * actually working?" and writes the few connection fields through the profile's config
 * editor, so a user never has to edit `cordis.patch.yml` to point at their own machine.
 */

import { Net } from './net.js'
import { ADAPTER_VERSION, normalizeDraft, publicConfig } from './config.js'

export const INSTALL_COMMANDS = Object.freeze({
  windows: 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex',
  unix: 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh',
})

export const DEFAULT_LOCAL_CONSOLE_URL = 'http://127.0.0.1:9123'

function check(id, label, state, detail) {
  return { id, label, state, detail: String(detail || '') }
}

function isLoopbackHost(hostname) {
  const host = String(hostname || '').toLowerCase()
  return host === 'localhost' || host === '::1' || host === '[::1]' || /^127\./.test(host)
}

function endpointOf(baseUrl) {
  try {
    return new URL(baseUrl)
  } catch {
    return null
  }
}

function consoleUrlFor(endpoint) {
  if (endpoint && isLoopbackHost(endpoint.hostname)) return endpoint.origin
  return DEFAULT_LOCAL_CONSOLE_URL
}

function installHintsFor(endpoint) {
  return {
    windows: INSTALL_COMMANDS.windows,
    unix: INSTALL_COMMANDS.unix,
    consoleUrl: DEFAULT_LOCAL_CONSOLE_URL,
    endpointUrl: consoleUrlFor(endpoint),
    commands: [
      { id: 'windows', label: 'Windows (PowerShell)', command: INSTALL_COMMANDS.windows },
      { id: 'unix', label: 'Linux / macOS', command: INSTALL_COMMANDS.unix },
    ],
  }
}

/**
 * One snapshot for the setup page. `health` is optional: when it has not been probed yet
 * this uses the Net instance's last result, so the page can render immediately.
 */
export function setupSnapshot({ cfg, net, health } = {}) {
  const safeCfg = cfg && typeof cfg === 'object' ? cfg : {}
  const safeNet = net && typeof net === 'object' ? net : {}
  const h = health || safeNet.lastHealth || null
  const config = publicConfig(safeCfg)
  const baseUrl = safeCfg.baseUrl || DEFAULT_LOCAL_CONSOLE_URL
  const endpoint = endpointOf(baseUrl)
  const checks = [
    check('adapter', '适配器已加载', 'ok', `dsh-eventmem ${ADAPTER_VERSION}`),
  ]

  if (h) {
    checks.push(check('daemon', '记忆服务', 'ok',
      `${h.schema !== undefined ? 'schema ' + h.schema : 'reachable'}${h.instance_id ? ' · ' + String(h.instance_id).slice(0, 8) : ''}`))
  } else {
    checks.push(check('daemon', '记忆服务', 'bad',
      safeNet.identityError || safeNet.lastHealthError || `不可达：${baseUrl}`))
  }

  if (h) {
    const db = h.db_id ? `db ${h.db_id}` : ''
    const expected = safeCfg.expectDbId ? (String(h.db_id || '').toLowerCase() === String(safeCfg.expectDbId).toLowerCase() ? 'matches expectDbId' : 'does not match expectDbId') : ''
    checks.push(check('database', '数据库身份', expected.includes('does not') ? 'bad' : 'ok',
      [db, expected].filter(Boolean).join(' · ') || 'daemon did not report an id'))
  }

  if (h && h.auth === 'token' && !safeNet.token) {
    checks.push(check('auth', 'API token', 'bad', 'daemon requires a token; set tokenFile'))
  } else if (safeNet.tokenError) {
    checks.push(check('auth', 'API token', 'bad', safeNet.tokenError))
  } else {
    checks.push(check('auth', 'API token', 'ok', h && h.auth === 'token' ? 'configured' : 'not required on this endpoint'))
  }

  const caps = h && h.capabilities && typeof h.capabilities === 'object' ? h.capabilities : {}
  if (h) {
    checks.push(check('embedding', '向量检索', caps.embedding ? 'ok' : 'warn',
      caps.embedding ? 'encoder available' : 'optional · not configured, recall uses FTS5'))
    checks.push(check('decision', '关系后端', caps.decision ? 'ok' : 'warn',
      caps.decision ? 'configured' : 'optional · no decision backend, no new edges'))
  }

  if (safeCfg.mode === 'remote' && !safeCfg.tunnelHost) {
    checks.push(check('tunnel', '远程模式', 'bad', 'remote mode needs tunnelHost'))
  } else if (safeCfg.mode === 'remote') {
    checks.push(check('tunnel', '远程模式', 'ok', `ssh ${safeCfg.tunnelHost}`))
  } else if (endpoint && !isLoopbackHost(endpoint.hostname)) {
    checks.push(check('tunnel', '本机模式', 'warn', `baseUrl points at ${endpoint.hostname}, not loopback`))
  } else {
    checks.push(check('tunnel', '本机模式', 'ok', 'no SSH tunnel'))
  }

  return {
    adapter: { loaded: true, version: ADAPTER_VERSION },
    config,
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
      consoleUrl: consoleUrlFor(endpoint),
    } : null,
    error: h ? '' : (safeNet.identityError || safeNet.lastHealthError || ''),
    checks,
    installHints: h ? null : installHintsFor(endpoint),
  }
}

/** Probe a draft without saving it. Always returns a 200-shaped result. */
export async function testDraft(draft) {
  const normalized = normalizeDraft(draft)
  if (!normalized.ok) return { ok: false, error: normalized.error, checks: [], installHints: null, health: null }
  const probe = new Net({
    baseUrl: normalized.patch.baseUrl,
    tokenFile: normalized.patch.tokenFile,
    expectDbId: normalized.patch.expectDbId,
    timeoutMs: 5000,
  })
  const health = await probe.health({ timeoutMs: 5000 })
  if (!health) {
    const snap = setupSnapshot({ cfg: { ...normalized.patch }, net: probe })
    return {
      ok: false,
      error: probe.identityError || probe.tokenError || probe.lastHealthError || 'daemon did not answer',
      checks: snap.checks,
      installHints: snap.installHints,
      health: null,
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
  const snap = setupSnapshot({ cfg: { ...normalized.patch }, net: probe, health })
  return {
    ok: !authError,
    error: authError,
    checks: snap.checks,
    installHints: null,
    health: {
      schema: health.schema,
      db: health.db,
      dbId: health.db_id,
      instanceId: health.instance_id,
      capabilities: snap.daemon.capabilities,
      consoleUrl: snap.daemon.consoleUrl,
    },
  }
}

/**
 * Persist the form through the profile's config editor. Never rewrites the profile file by
 * hand: the editor owns the surrounding rows/comments and stale-write checks.
 */
export async function saveSetup(ctx, draft) {
  const normalized = normalizeDraft(draft)
  if (!normalized.ok) return { ok: false, status: 400, error: normalized.error }
  let entry
  try {
    entry = ctx && ctx.fiber ? ctx.fiber.entry : undefined
  } catch {
    entry = undefined
  }
  let editor
  try {
    editor = ctx && typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
  } catch {
    editor = undefined
  }
  if (!entry || !editor || typeof editor.edit !== 'function') {
    return {
      ok: false,
      status: 409,
      error: 'configuration cannot be saved in this profile; override the eventmem row in cordis.patch.yml',
    }
  }
  try {
    await editor.edit(entry, (current) => ({ ...(current || {}), ...normalized.patch }))
  } catch (error) {
    return { ok: false, status: 409, error: error && error.message ? error.message : String(error) }
  }
  return { ok: true, patch: normalized.patch, restart: true }
}
