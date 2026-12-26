/**
 * eventmem / antigravity — cross-process persistent per-session state store.
 *
 * Antigravity runs one persistent MCP stdio server plus short-lived hook subprocesses
 * (`SessionStart`, `PreInvocation`, `PostToolUse`, `Stop`), and multiple conversations
 * or subagents can run concurrently. Every mutable session flag therefore lives on disk
 * under `<stateDir>/sessions/<sha256>.json`, updated atomically via temp file + rename.
 */

import { createHash, randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { DEFAULT_AGENT } from './config.mjs'

export const DEFAULT_MAX_SESSIONS = 256

/**
 * Strip any leading `<agent>:` prefix before re-tagging so IDs never double-prefix.
 * @param {unknown} raw
 * @param {string} [agent]
 * @returns {string}
 */
export function tagSession(raw, agent = DEFAULT_AGENT) {
  const value = String(raw ?? '').trim()
  if (!value) return ''
  const prefix = `${String(agent || DEFAULT_AGENT).trim() || DEFAULT_AGENT}:`
  return value.startsWith(prefix) ? value : `${prefix}${value}`
}

/**
 * Resolve the top-level root conversation ID from either a hook payload or an MCP `_meta`.
 * Subagents share the root conversation ID for project stickiness and event tagging.
 * @param {Record<string, any> | null | undefined} input
 * @returns {string}
 */
export function resolveSessionId(input) {
  if (!input || typeof input !== 'object') return ''
  const meta = input._meta && typeof input._meta === 'object' ? input._meta : input
  const candidates = [
    meta['antigravity.google/root_conversation_id'],
    input.rootConversationId,
    meta.rootConversationId,
    input.conversationId,
    meta.conversationId,
    input.conversation_id,
    meta.conversation_id,
  ]
  for (const c of candidates) {
    if (c !== undefined && c !== null && String(c).trim()) {
      return String(c).trim()
    }
  }
  return ''
}

/**
 * @param {Record<string, any> | null | undefined} payload
 * @returns {boolean} true when a hook payload comes from a nested subagent
 */
export function isSubagentPayload(payload) {
  if (!payload || typeof payload !== 'object') return false
  const root = payload.rootConversationId ? String(payload.rootConversationId).trim() : ''
  const conv = payload.conversationId ? String(payload.conversationId).trim() : ''
  return Boolean(root && conv && root !== conv)
}

function defaultState(id) {
  return {
    id,
    project: '',
    projectLoaded: false,
    projectDirty: false,
    wrote: false,
    resetPrefetch: true,
    pendingReminder: false,
    lastInitialNumSteps: -1,
    lastCompactionStep: -1,
    lastCompactionCount: 0,
    lastExtractedStep: -1,
    extractingStep: -1,
    extractingAt: 0,
    turnSeq: 0,
    lastUserPrefsHash: '',
    updatedAt: 0,
  }
}

function normalizeState(id, raw) {
  const base = defaultState(id)
  if (!raw || typeof raw !== 'object') return base
  return {
    id,
    project: typeof raw.project === 'string' ? raw.project : '',
    projectLoaded: Boolean(raw.projectLoaded),
    projectDirty: Boolean(raw.projectDirty),
    wrote: Boolean(raw.wrote),
    resetPrefetch: raw.resetPrefetch === undefined ? true : Boolean(raw.resetPrefetch),
    pendingReminder: Boolean(raw.pendingReminder),
    lastInitialNumSteps: Number.isInteger(raw.lastInitialNumSteps) ? raw.lastInitialNumSteps : -1,
    lastCompactionStep: Number.isInteger(raw.lastCompactionStep) ? raw.lastCompactionStep : -1,
    lastCompactionCount: Number.isInteger(raw.lastCompactionCount) && raw.lastCompactionCount >= 0
      ? raw.lastCompactionCount
      : 0,
    lastExtractedStep: Number.isInteger(raw.lastExtractedStep) ? raw.lastExtractedStep : -1,
    extractingStep: Number.isInteger(raw.extractingStep) ? raw.extractingStep : -1,
    extractingAt: Number.isFinite(raw.extractingAt) ? raw.extractingAt : 0,
    turnSeq: Number.isInteger(raw.turnSeq) && raw.turnSeq >= 0 ? raw.turnSeq : 0,
    lastUserPrefsHash: typeof raw.lastUserPrefsHash === 'string' ? raw.lastUserPrefsHash : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  }
}

export class SessionStore {
  /**
   * @param {string} stateDir base directory for persistent adapter state
   * @param {{maxSessions?: number}} [options]
   */
  constructor(stateDir, options = {}) {
    this.stateDir = String(stateDir || '').trim()
    this.sessionsDir = this.stateDir ? join(this.stateDir, 'sessions') : ''
    this.maxSessions = Number.isInteger(options.maxSessions) && options.maxSessions > 0
      ? options.maxSessions
      : DEFAULT_MAX_SESSIONS
    this.memory = new Map()
  }

  _fileFor(id) {
    const hash = createHash('sha256').update(String(id)).digest('hex').slice(0, 32)
    return join(this.sessionsDir, `${hash}.json`)
  }

  _readDiskResult(id) {
    if (!this.sessionsDir) return { ok: false, missing: true, state: null }
    try {
      const raw = readFileSync(this._fileFor(id), 'utf8')
      return { ok: true, missing: false, state: normalizeState(id, JSON.parse(raw)) }
    } catch (err) {
      if (err && err.code === 'ENOENT') return { ok: false, missing: true, state: null }
      return { ok: false, missing: false, state: null }
    }
  }

  _readDisk(id) {
    const res = this._readDiskResult(id)
    return res.ok ? res.state : null
  }

  _writeDisk(state) {
    if (!this.sessionsDir) return
    let tmp = ''
    try {
      mkdirSync(this.sessionsDir, { recursive: true })
      const target = this._fileFor(state.id)
      tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      writeFileSync(tmp, JSON.stringify(state) + '\n', 'utf8')
      let lastErr = null
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          renameSync(tmp, target)
          lastErr = null
          break
        } catch (err) {
          lastErr = err
          const code = err && err.code
          if (code !== 'EPERM' && code !== 'EACCES') break
          const end = Date.now() + 10 * (attempt + 1)
          while (Date.now() < end) { /* short Windows rename backoff */ }
        }
      }
      if (lastErr) throw lastErr
      tmp = ''
    } catch {
      if (tmp) {
        try { unlinkSync(tmp) } catch { /* best-effort */ }
      }
      // Never break a host turn on state persistence error.
    }
  }

  /**
   * Load the latest state for a session (always checking disk when backed by `stateDir`).
   * @param {string} id
   */
  get(id) {
    const key = String(id || '').trim()
    if (!key) return defaultState('')
    if (this.sessionsDir) {
      const disk = this._readDiskResult(key)
      if (disk.ok && disk.state) {
        this.memory.set(key, disk.state)
        return disk.state
      }
      if (!disk.missing) {
        return this.memory.get(key) || defaultState(key)
      }
      const fresh = defaultState(key)
      this.memory.set(key, fresh)
      return fresh
    }
    let state = this.memory.get(key)
    if (!state) {
      state = defaultState(key)
      this.memory.set(key, state)
    }
    return state
  }

  _withLock(id, fn) {
    if (!this.sessionsDir) return fn()
    const lockPath = `${this._fileFor(id)}.lock`
    let acquired = false
    try {
      mkdirSync(this.sessionsDir, { recursive: true })
      const deadline = Date.now() + 500
      const sleepBuf = typeof SharedArrayBuffer === 'function' ? new Int32Array(new SharedArrayBuffer(4)) : null
      while (Date.now() < deadline) {
        try {
          const fd = openSync(lockPath, 'wx')
          closeSync(fd)
          acquired = true
          break
        } catch (err) {
          if (!err || err.code !== 'EEXIST') break
          try {
            if (Date.now() - statSync(lockPath).mtimeMs > 5000) {
              unlinkSync(lockPath)
              continue
            }
          } catch { /* retry */ }
          if (sleepBuf && typeof Atomics === 'object' && typeof Atomics.wait === 'function') {
            try { Atomics.wait(sleepBuf, 0, 0, 10) } catch { /* ignore */ }
          } else {
            const end = Date.now() + 10
            while (Date.now() < end) { /* fallback lock wait */ }
          }
        }
      }
    } catch { /* degrade to unlocked */ }
    try {
      return fn()
    } finally {
      if (acquired) {
        try { unlinkSync(lockPath) } catch { /* best-effort */ }
      }
    }
  }

  /**
   * Atomically read, mutate, persist, and return a session state object.
   * @param {string} id
   * @param {(state: ReturnType<typeof defaultState>) => void} mutator
   */
  update(id, mutator) {
    const key = String(id || '').trim()
    if (!key) return defaultState('')
    return this._withLock(key, () => {
      const disk = this.sessionsDir ? this._readDiskResult(key) : { ok: false, missing: true, state: null }
      if (this.sessionsDir && !disk.ok && !disk.missing) {
        const current = this.memory.get(key) || defaultState(key)
        mutator(current)
        current.updatedAt = Date.now()
        this.memory.set(key, current)
        return current
      }
      const state = disk.ok && disk.state ? disk.state : (this.sessionsDir ? defaultState(key) : (this.memory.get(key) || defaultState(key)))
      mutator(state)
      state.updatedAt = Date.now()
      this.memory.set(key, state)
      this._writeDisk(state)
      return state
    })
  }

  /**
   * Bound the number of stored session files by `updatedAt` (oldest evicted first).
   * @param {number} [max]
   */
  prune(max = this.maxSessions) {
    const cap = Number.isInteger(max) && max > 0 ? max : this.maxSessions
    while (this.memory.size > cap) {
      const oldest = this.memory.keys().next()
      if (oldest.done) break
      this.memory.delete(oldest.value)
    }
    if (!this.sessionsDir) return
    try {
      const files = readdirSync(this.sessionsDir).filter((f) => f.endsWith('.json'))
      if (files.length <= cap) return
      const entries = []
      for (const name of files) {
        const path = join(this.sessionsDir, name)
        let updatedAt = 0
        try {
          const parsed = JSON.parse(readFileSync(path, 'utf8'))
          updatedAt = Number.isFinite(parsed && parsed.updatedAt) ? parsed.updatedAt : 0
        } catch {
          updatedAt = 0
        }
        entries.push({ path, updatedAt })
      }
      entries.sort((a, b) => a.updatedAt - b.updatedAt)
      const toRemove = entries.length - cap
      for (let i = 0; i < toRemove; i += 1) {
        try { unlinkSync(entries[i].path) } catch { /* best-effort */ }
      }
    } catch {
      // Ignore prune failures.
    }
  }
}
