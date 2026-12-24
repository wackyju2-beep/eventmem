/**
 * eventmem / antigravity — adapter configuration resolver.
 *
 * Precedence: explicit override arg > environment variables > config.json > defaults.
 * No `CoreSettings` lives here: the daemon owns recall/edge/embedding configuration.
 */

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const ADAPTER_VERSION = '0.1.0'
export const DEFAULT_AGENT = 'antigravity'
export const DEFAULT_BASE_URL = 'http://127.0.0.1:9123'
export const DEFAULT_AUX_MODEL = 'gemini-4-hydrogen-low'

export const DEFAULTS = Object.freeze({
  baseUrl: DEFAULT_BASE_URL,
  token: '',
  tokenFile: '',
  expectDbId: '',
  agent: DEFAULT_AGENT,
  lang: 'zh',
  timeoutMs: 8000,
  recallTimeoutMs: 4000,
  budgetTokens: null,
  maxEventsPerCall: 3,
  prefetch: true,
  extract: true,
  reminder: true,
  extractSync: false,
  auxProtocol: 'auto',
  auxBaseUrl: '',
  auxApiKey: '',
  auxModel: DEFAULT_AUX_MODEL,
  auxMaxTokens: 500,
  auxTimeoutMs: 60000,
  agyBin: 'agy',
  stateDir: '',
  logFile: '',
  debug: false,
})

const VALID_AUX_PROTOCOLS = new Set(['auto', 'agy', 'openai', 'gemini'])

function parseBool(value, fallback) {
  if (typeof value === 'boolean') return value
  if (value === undefined || value === null || value === '') return fallback
  const s = String(value).trim().toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(s)) return true
  if (['0', 'false', 'no', 'off'].includes(s)) return false
  return fallback
}

function parsePosInt(value, fallback, min = 1, max = 600000) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  const i = Math.floor(n)
  if (i < min) return fallback
  return Math.min(i, max)
}

function parseBudget(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 100 || n > 4000) return fallback
  return n
}

function parseAgent(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return DEFAULT_AGENT
  const cleaned = raw.replace(/[^A-Za-z0-9._-]/g, '')
  return cleaned || DEFAULT_AGENT
}

function parseAuxProtocol(value, fallback = 'auto') {
  const raw = String(value ?? '').trim().toLowerCase()
  return VALID_AUX_PROTOCOLS.has(raw) ? raw : fallback
}

function defaultStateDir(env) {
  if (env.EVENTMEM_ANTIGRAVITY_STATE_DIR) return String(env.EVENTMEM_ANTIGRAVITY_STATE_DIR).trim()
  if (env.PLUGIN_DATA) return String(env.PLUGIN_DATA).trim()
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'eventmem')
}

function loadConfigFile(filePath) {
  if (!filePath) return {}
  try {
    const raw = readFileSync(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Resolve runtime configuration from optional override object, environment variables,
 * and `<stateDir>/config.json` (or `EVENTMEM_ANTIGRAVITY_CONFIG`).
 * @param {Record<string, any>} [overrides]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveConfig(overrides = {}, env = process.env) {
  const stateDir = String(overrides.stateDir ?? defaultStateDir(env)).trim()
  const configFile = String(
    overrides.configFile ?? env.EVENTMEM_ANTIGRAVITY_CONFIG ?? (stateDir ? join(stateDir, 'config.json') : ''),
  ).trim()
  const file = loadConfigFile(configFile)
  const pick = (key, ...envKeys) => {
    if (overrides[key] !== undefined) return overrides[key]
    for (const ek of envKeys) {
      if (env[ek] !== undefined && env[ek] !== '') return env[ek]
    }
    if (file[key] !== undefined) return file[key]
    return undefined
  }

  const baseUrlRaw = pick('baseUrl', 'EVENTMEM_ANTIGRAVITY_BASE_URL', 'EVENTMEM_DAEMON_URL')
  const baseUrl = String(baseUrlRaw ?? DEFAULTS.baseUrl).trim().replace(/\/+$/, '') || DEFAULTS.baseUrl
  const logFileRaw = pick('logFile', 'EVENTMEM_ANTIGRAVITY_LOG_FILE')
  const logFile = String(logFileRaw ?? (stateDir ? join(stateDir, 'eventmem.log') : '')).trim()

  const auxApiKeyRaw = pick(
    'auxApiKey',
    'EVENTMEM_ANTIGRAVITY_AUX_API_KEY',
    'OPENAI_API_KEY',
    'GEMINI_API_KEY',
  )

  return {
    baseUrl,
    token: String(pick('token', 'EVENTMEM_ANTIGRAVITY_TOKEN', 'EVENTMEM_DAEMON_TOKEN') ?? '').trim(),
    tokenFile: String(pick('tokenFile', 'EVENTMEM_ANTIGRAVITY_TOKEN_FILE', 'EVENTMEM_DAEMON_TOKEN_FILE') ?? '').trim(),
    expectDbId: String(pick('expectDbId', 'EVENTMEM_ANTIGRAVITY_EXPECT_DB_ID') ?? '').trim().toLowerCase(),
    agent: parseAgent(pick('agent', 'EVENTMEM_ANTIGRAVITY_AGENT')),
    lang: String(pick('lang', 'EVENTMEM_ANTIGRAVITY_LANG') ?? DEFAULTS.lang).trim() || DEFAULTS.lang,
    stateDir,
    logFile,
    configFile,
    timeoutMs: parsePosInt(pick('timeoutMs', 'EVENTMEM_ANTIGRAVITY_TIMEOUT_MS'), DEFAULTS.timeoutMs, 100, 120000),
    recallTimeoutMs: parsePosInt(
      pick('recallTimeoutMs', 'EVENTMEM_ANTIGRAVITY_RECALL_TIMEOUT_MS'),
      DEFAULTS.recallTimeoutMs,
      100,
      60000,
    ),
    budgetTokens: parseBudget(pick('budgetTokens', 'EVENTMEM_ANTIGRAVITY_BUDGET_TOKENS'), DEFAULTS.budgetTokens),
    maxEventsPerCall: parsePosInt(
      pick('maxEventsPerCall', 'EVENTMEM_ANTIGRAVITY_MAX_EVENTS'),
      DEFAULTS.maxEventsPerCall,
      1,
      10,
    ),
    prefetch: parseBool(pick('prefetch', 'EVENTMEM_ANTIGRAVITY_PREFETCH'), DEFAULTS.prefetch),
    extract: parseBool(pick('extract', 'EVENTMEM_ANTIGRAVITY_EXTRACT'), DEFAULTS.extract),
    reminder: parseBool(pick('reminder', 'EVENTMEM_ANTIGRAVITY_REMINDER'), DEFAULTS.reminder),
    extractSync: parseBool(pick('extractSync', 'EVENTMEM_ANTIGRAVITY_EXTRACT_SYNC'), DEFAULTS.extractSync),
    auxProtocol: parseAuxProtocol(pick('auxProtocol', 'EVENTMEM_ANTIGRAVITY_AUX_PROTOCOL'), DEFAULTS.auxProtocol),
    auxBaseUrl: String(pick('auxBaseUrl', 'EVENTMEM_ANTIGRAVITY_AUX_BASE_URL') ?? '').trim().replace(/\/+$/, ''),
    auxApiKey: String(auxApiKeyRaw ?? '').trim(),
    auxModel: String(pick('auxModel', 'EVENTMEM_ANTIGRAVITY_AUX_MODEL') ?? DEFAULTS.auxModel).trim() || DEFAULTS.auxModel,
    auxMaxTokens: parsePosInt(
      pick('auxMaxTokens', 'EVENTMEM_ANTIGRAVITY_AUX_MAX_TOKENS'),
      DEFAULTS.auxMaxTokens,
      64,
      8000,
    ),
    auxTimeoutMs: parsePosInt(
      pick('auxTimeoutMs', 'EVENTMEM_ANTIGRAVITY_AUX_TIMEOUT_MS'),
      DEFAULTS.auxTimeoutMs,
      1000,
      180000,
    ),
    agyBin: String(pick('agyBin', 'EVENTMEM_ANTIGRAVITY_AGY_BIN') ?? DEFAULTS.agyBin).trim() || DEFAULTS.agyBin,
    debug: parseBool(pick('debug', 'EVENTMEM_ANTIGRAVITY_DEBUG'), DEFAULTS.debug),
  }
}
