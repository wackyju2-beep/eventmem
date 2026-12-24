/**
 * eventmem / antigravity — the whole network surface, in one file.
 *
 * Pure HTTP JSON client for the eventmem daemon's `/api/mem/*` data plane.
 * Never imports `eventmem_core`, never touches `events.db`, refuses non-loopback URLs
 * (use an SSH tunnel for remote daemons), and checks `/api/health` identity before any
 * data request.
 */

import { readFileSync } from 'node:fs'

export class MemError extends Error {
  /**
   * @param {string} message operator-facing detail.
   * @param {{kind?: 'unavailable'|'http'|'aborted'|'identity', status?: number, body?: unknown, raw?: string, cause?: unknown}} [info]
   */
  constructor(message, info = {}) {
    super(message, info.cause === undefined ? undefined : { cause: info.cause })
    this.name = 'MemError'
    this.kind = info.kind || 'unavailable'
    this.status = info.status || 0
    this.body = info.body
    this.raw = info.raw || ''
  }
}

export const API_VERSION = 1
export const SERVICE_ID = 'eventmem-daemon'

function describe(cause) {
  const name = cause && cause.name ? String(cause.name) : 'Error'
  const text = cause && cause.message ? String(cause.message) : String(cause || '')
  return text ? `${name}: ${text}` : name
}

function resolveToken(options) {
  const direct = typeof options.token === 'string' ? options.token.trim() : ''
  if (direct) return { token: direct, tokenError: '' }
  const file = typeof options.tokenFile === 'string' ? options.tokenFile.trim() : ''
  if (!file) return { token: '', tokenError: '' }
  try {
    return { token: readFileSync(file, 'utf8').trim(), tokenError: '' }
  } catch (error) {
    return { token: '', tokenError: `cannot read tokenFile ${file}: ${error && error.message ? error.message : error}` }
  }
}

export function normalizeBaseUrl(raw) {
  const value = String(raw || '').trim()
  try {
    const parsed = new URL(value || 'http://127.0.0.1:9123')
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { baseUrl: value, error: 'baseUrl must be http(s)' }
    }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) {
      return {
        baseUrl: value,
        error: 'baseUrl must be loopback; use an SSH tunnel for a remote daemon',
      }
    }
    if (parsed.username || parsed.password) {
      return { baseUrl: value, error: 'baseUrl must not carry credentials' }
    }
    if (parsed.search || parsed.hash) {
      return { baseUrl: value, error: 'baseUrl must not carry a query or fragment' }
    }
    return { baseUrl: (value || 'http://127.0.0.1:9123').replace(/\/+$/, ''), error: '' }
  } catch {
    return { baseUrl: value, error: 'baseUrl is not an absolute URL' }
  }
}

export class Net {
  /**
   * @param {{baseUrl?: string, timeoutMs?: number, token?: string, tokenFile?: string,
   *          expectDbId?: string}} [options]
   */
  constructor(options = {}) {
    const base = normalizeBaseUrl(options.baseUrl)
    this.baseUrl = base.baseUrl || 'http://127.0.0.1:9123'
    this.baseUrlError = base.error
    this.timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 8000
    const resolved = resolveToken(options)
    this.token = resolved.token
    this.tokenError = resolved.tokenError
    this.expectDbId = String(options.expectDbId || '').trim().toLowerCase()
    this.identityError = ''
    this.lastHealthError = ''
    this.lastHealthKind = ''
    this.lastHealthStatus = 0
    this.lastAuthRequired = false
    this.lastHealth = null
    this.healthPending = null
  }

  reloadToken(tokenFile, token = '') {
    const resolved = resolveToken({ tokenFile, token })
    this.token = resolved.token
    this.tokenError = resolved.tokenError
  }

  url(path) {
    if (this.baseUrlError) throw new MemError(this.baseUrlError, { kind: 'identity' })
    return this.baseUrl + (String(path).startsWith('/') ? path : '/' + path)
  }

  headers(body, accept = 'application/json') {
    const headers = body === undefined
      ? { accept }
      : { accept, 'content-type': 'application/json; charset=utf-8' }
    if (this.token) headers.authorization = `Bearer ${this.token}`
    return headers
  }

  /**
   * Low-level request helper shared by JSON (`request`) and raw text (`getText`).
   * HTTP 4xx/5xx is final (no retry). Transport errors retry only when requested.
   * @param {'GET'|'POST'} method
   * @param {string} path
   * @param {unknown} [body]
   * @param {{timeoutMs?: number, retry?: number, signal?: AbortSignal, accept?: string, rawText?: boolean}} [options]
   */
  async _fetch(method, path, body, options = {}) {
    if (this.baseUrlError) throw new MemError(this.baseUrlError, { kind: 'identity' })
    if (path !== '/api/health' && !this.lastHealth) {
      const health = await this.health({ timeoutMs: Math.min(3000, Number(options.timeoutMs) || this.timeoutMs) })
      if (!health) {
        throw new MemError(this.identityError || this.lastHealthError || 'daemon health unavailable', {
          kind: this.identityError ? 'identity' : 'unavailable',
        })
      }
    }
    if (this.identityError && path !== '/api/health') {
      throw new MemError(this.identityError, { kind: 'identity' })
    }
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : this.timeoutMs
    const retries = Number(options.retry) > 0 ? Math.floor(Number(options.retry)) : 0
    const external = options.signal
    const accept = options.accept || (options.rawText ? '*/*' : 'application/json')
    let last = null
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (external && external.aborted) throw new MemError('aborted', { kind: 'aborted' })
      const timeout = AbortSignal.timeout(timeoutMs)
      const signal = external ? AbortSignal.any([external, timeout]) : timeout
      try {
        const response = await fetch(this.url(path), {
          method,
          redirect: 'error',
          headers: this.headers(body, accept),
          body: body === undefined ? undefined : JSON.stringify(body),
          signal,
        })
        const raw = await response.text()
        let data = null
        if (raw && !options.rawText) {
          try { data = JSON.parse(raw) } catch { data = null }
        }
        if (!response.ok) {
          let errBody = data
          if (options.rawText && raw) {
            try { errBody = JSON.parse(raw) } catch { errBody = null }
          }
          const detail = errBody && typeof errBody === 'object' && errBody.error ? String(errBody.error) : (raw || '')
          const hint = response.status === 401 && !this.token
            ? ' (the daemon requires a token; configure tokenFile)'
            : ''
          throw new MemError(`HTTP ${response.status}${detail ? ': ' + detail : ''}${hint}`, {
            kind: 'http', status: response.status, body: errBody, raw,
          })
        }
        return options.rawText ? raw : data
      } catch (error) {
        if (error instanceof MemError) throw error
        if (external && external.aborted) throw new MemError('aborted', { kind: 'aborted', cause: error })
        last = error
      }
    }
    if (path !== '/api/health') this.lastHealth = null
    throw new MemError(describe(last), { kind: 'unavailable', cause: last })
  }

  /**
   * One JSON request. HTTP 4xx/5xx is final (no retry). Transport errors retry only when requested.
   * @param {'GET'|'POST'} method
   * @param {string} path
   * @param {unknown} [body]
   * @param {{timeoutMs?: number, retry?: number, signal?: AbortSignal}} [options]
   */
  request(method, path, body, options = {}) {
    return this._fetch(method, path, body, options)
  }

  /** GET a raw UTF-8 text asset (such as the daemon console HTML/CSS/JS). */
  getText(path, options = {}) {
    return this._fetch('GET', path, undefined, { retry: 1, accept: '*/*', ...options, rawText: true })
  }

  /** GET an endpoint; idempotent transport failures retry once by default. */
  get(path, options = {}) {
    return this.request('GET', path, undefined, { retry: 1, ...options })
  }

  /** POST JSON; writes are never retried. */
  post(path, body, options = {}) {
    return this.request('POST', path, body === undefined ? {} : body, { retry: 0, ...options })
  }

  /**
   * Validate `/api/health` identity. Returns the payload when valid, else null. Never throws.
   */
  verifyHealth(data) {
    if (!data || typeof data !== 'object') {
      this.identityError = 'health response is not a JSON object'
      return null
    }
    if (data.status !== 'ok') {
      this.identityError = `daemon status is ${String(data.status || 'missing')}, expected ok`
      return null
    }
    if (data.service !== SERVICE_ID) {
      this.identityError = `endpoint is not ${SERVICE_ID} (service=${String(data.service || 'missing')}); another service may own this port`
      return null
    }
    if (Number(data.api) !== API_VERSION) {
      this.identityError = `daemon speaks API ${String(data.api || 'missing')}, this adapter expects ${API_VERSION}`
      return null
    }
    if (typeof data.schema !== 'number' || !Number.isInteger(data.schema) || data.schema < 1) {
      this.identityError = 'daemon health does not report a valid schema version'
      return null
    }
    const dbId = String(data.db_id || '').toLowerCase()
    if (this.expectDbId && dbId !== this.expectDbId) {
      this.identityError = `connected database id ${dbId || 'missing'} does not match expectDbId ${this.expectDbId}`
      return null
    }
    this.identityError = ''
    return data
  }

  /** Liveness + identity probe; never throws. */
  health(options = {}) {
    if (!this.healthPending) {
      this.healthPending = this.probeHealth(options).finally(() => { this.healthPending = null })
    }
    return this.healthPending
  }

  async probeHealth(options = {}) {
    if (this.baseUrlError) {
      this.identityError = this.baseUrlError
      this.lastHealthError = this.baseUrlError
      this.lastHealthKind = 'identity'
      this.lastHealthStatus = 0
      this.lastHealth = null
      return null
    }
    try {
      const data = await this.get('/api/health', { timeoutMs: 3000, retry: 0, ...options })
      const verified = this.verifyHealth(data)
      if (!verified) {
        this.lastHealthError = this.identityError
        this.lastHealthKind = 'identity'
        this.lastHealthStatus = 200
        this.lastHealth = null
        return null
      }
      this.lastHealth = verified
      this.lastHealthError = ''
      this.lastHealthKind = ''
      this.lastHealthStatus = 200
      this.lastAuthRequired = verified.auth === 'token'
      return verified
    } catch (error) {
      this.lastHealthError = error && error.message ? error.message : describe(error)
      this.lastHealthKind = error instanceof MemError ? error.kind : 'unavailable'
      this.lastHealthStatus = error instanceof MemError ? (error.status || 0) : 0
      this.lastHealth = null
      return null
    }
  }
}
