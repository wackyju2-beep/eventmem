// The MCP process is shared. Only hooks know which prompt is in flight.
// Keep project ownership in the daemon and turn flags in a small private file.
import { createHash, randomUUID } from 'node:crypto'
import {
  appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { Net } from '../antigravity/lib/net.mjs'
import { redact } from '../antigravity/lib/redact.mjs'
import { strings } from '../antigravity/lib/text.mjs'
import { createTools, makeProjectCache } from '../antigravity/lib/tools.mjs'

export const AGENT = 'codex'
export const tag = id => id.startsWith(AGENT + ':') ? id : AGENT + ':' + id
export const digest = value => createHash('sha256').update(value).digest('hex')
export const DEFAULT_URL = 'http://127.0.0.1:9123'
const PROJECT = '/api/mem/session/project'

function read(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (err) { if (err.code !== 'ENOENT') throw err }
  return {}
}

export function config(env = process.env) {
  const stateDir = env.EVENTMEM_CODEX_STATE_DIR || join(env.CODEX_HOME || join(homedir(), '.codex'), 'eventmem')
  const file = read(join(stateDir, 'config.json'))
  return {
    lang: 'zh', timeoutMs: 6000, recallTimeoutMs: 2300,
    prefetch: true, reminder: true, extract: true, auxModel: 'gpt-6-luna', auxTimeoutMs: 60000,
    ...file, stateDir, agent: AGENT, maxEventsPerCall: 3,
    baseUrl: env.EVENTMEM_CODEX_BASE_URL || env.EVENTMEM_DAEMON_URL || file.baseUrl || DEFAULT_URL,
    token: env.EVENTMEM_DAEMON_TOKEN || file.token,
    tokenFile: env.EVENTMEM_DAEMON_TOKEN_FILE || file.tokenFile,
    auxApiKey: env.EVENTMEM_CODEX_AUX_API_KEY || file.auxApiKey,
  }
}

export function warn(cfg, message) {
  try {
    mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 })
    appendFileSync(join(cfg.stateDir, 'eventmem.log'), new Date().toISOString() + ' ' + redact(message).replace(/[\r\n]/g, ' ').slice(0, 240) + '\n', { mode: 0o600 })
  } catch { /* A logging failure must never affect a turn. */ }
}

// Hold the lock only for synchronous read/modify/rename, never during HTTP.
function sessions(dir) {
  const path = id => join(dir, digest(id) + '.json')
  function get(id) { return { resetPrefetch: true, ...read(path(id)) } }
  function update(id, edit) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const file = path(id)
    const lock = file + '.lock'
    const tmp = file + '.' + randomUUID()
    const until = Date.now() + 500
    const sleep = new Int32Array(new SharedArrayBuffer(4))
    for (;;) {
      try { closeSync(openSync(lock, 'wx', 0o600)); break }
      catch (e) {
        if (e.code !== 'EEXIST' || Date.now() >= until) throw e
        try { if (Date.now() - statSync(lock).mtimeMs > 30000) unlinkSync(lock) } catch {}
        Atomics.wait(sleep, 0, 0, 8)
      }
    }
    try {
      const data = get(id)
      edit(data)
      writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 })
      renameSync(tmp, file)
      return data
    } finally {
      try { unlinkSync(tmp) } catch {}
      unlinkSync(lock)
    }
  }
  function prune() {
    // Discard abandoned prompt excerpts even if the client crashed before Stop.
    for (const file of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue
      const target = join(dir, file)
      try { if (Date.now() - statSync(target).mtimeMs > 86400000) unlinkSync(target) } catch {}
    }
  }
  return { get, update, prune }
}

export function runtime(cfg = config()) {
  const net = new Net(cfg)
  if (net.tokenError || net.baseUrlError) throw new Error(net.tokenError || net.baseUrlError)
  const store = sessions(join(cfg.stateDir, 'sessions'))
  const t = strings(cfg.lang)
  const projects = makeProjectCache(net, cfg)
  const project = (id, value) => net.post(PROJECT, { session: tag(id), project: value })

  // These eight HTTP tools use the same contracts, QA rule, redactor, batch
  // validator, link resolver and front-memory CAS as Antigravity. Avoid caching
  // a project across calls: another process may switch or clear it at any time.
  function tools(ctx = {}) {
    let current = ''
    let bindingError
    const sticky = {
      async ensure(id) { current = (await project(id)).project || '' },
      async save(id, name) {
        try { current = (await project(id, name || null)).project || '' }
        catch (err) { bindingError = err.message }
      },
    }
    const scoped = {
      get(id) { return { ...store.get(id), project: current } },
      update(id, edit) {
        try {
          store.update(id, s => {
            if (ctx.turnId && s.turnId && s.turnId !== ctx.turnId) return
            edit(s)
            if (s.wrote) delete s.question
          })
        } catch (err) {
          // The daemon may already have committed a write. Do not invite retries.
          warn(cfg, 'Could not persist turn state: ' + err.code)
        }
      },
    }
    const handlers = createTools({ net, cfg, store: scoped, t, redact, tag, projects, sticky })
    return {
      list: handlers.list.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      async execute(name, args) {
        const tool = handlers.byName.get(name)
        if (!tool) throw new Error('Unknown tool')
        if (name === 'evt_add' && !Array.isArray(args.events)) return { error: t.errEventsArray }
        const out = await tool.execute(args, ctx)
        if (bindingError) {
          delete out.session_project
          out.binding_error = bindingError
        }
        return out
      },
    }
  }

  async function switchProject(ctx, args) {
    if (args.project === undefined) return project(ctx.sessionId)
    if (ctx.isSubagent) throw new Error('Only the main thread can switch projects')
    if (typeof args.project !== 'string' && args.project !== null) throw new Error('Invalid project')
    let name = (args.project || '').trim()
    if (/^(unfiled|未归类)$/i.test(name)) name = ''
    if (name) {
      const row = (await projects.get(true)).find(p => p.name === name)
      if (!row || row.status === 'archived') throw new Error('Unknown or archived project')
    }
    const result = await project(ctx.sessionId, name || null)
    try { store.update(ctx.sessionId, s => { s.resetPrefetch = true }) }
    catch (err) { warn(cfg, 'Could not mark project switch: ' + err.code) }
    return result
  }
  return { cfg, net, store, t, tools, projects, project, switchProject }
}
