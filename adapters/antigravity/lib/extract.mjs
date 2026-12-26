/**
 * eventmem / antigravity — turn-end extraction: ask a low-cost auxiliary model what to remember.
 *
 * A pure Q&A turn never calls `evt_add`. After `Stop` (normal completion) this extracts
 * 0–3 events via one of:
 *   1. OpenAI-compatible HTTP endpoint (`auxBaseUrl` + `/chat/completions`),
 *   2. Gemini REST API (`GEMINI_API_KEY`), or
 *   3. Host Antigravity CLI (`agy -p --model gemini-4-hydrogen-low --effort low --no-server ...`)
 *      with `EVENTMEM_ANTIGRAVITY_INTERNAL=1` to short-circuit hooks and avoid recursion.
 *
 * Failure or unparsable output raises `ExtractError`, logs one local warning, and writes
 * **ZERO** events — never a mechanical "user asked … I answered …" fallback.
 */

import { execFile } from 'node:child_process'

import { DEFAULT_AUX_MODEL } from './config.mjs'
import { KINDS } from './text.mjs'

export const CALL_FAILED = 'call_failed'
export const UNPARSABLE = 'unparsable'
export const EMPTY = 'empty'

export class ExtractError extends Error {
  constructor(reason, detail = '') {
    super(detail ? `${reason}: ${detail}` : reason)
    this.name = 'ExtractError'
    this.reason = String(reason || CALL_FAILED)
    this.detail = String(detail || '')
  }
}

export function squash(text, limit = 0) {
  let out = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (limit && out.length > limit) out = out.slice(0, Math.max(0, limit - 1)) + '…'
  return out
}

export function isTrivial(text) {
  const compact = String(text ?? '').replace(/\s+/g, '')
  if (!compact) return true
  if (compact.startsWith('/')) return true
  return compact.length <= 10
    && /^(好|好的|好哒|嗯+|哦+|噢+|谢谢|谢了|收到|在吗|你好|您好|嗨|hi|hello|hey|ok|okay|thanks|thankyou|yes|no|对|是|行|可以|没事)[。.!！?？~～…]*$/i.test(compact)
}

/**
 * Parse extractor JSON: `[]` for "nothing to record", `null` when unusable.
 * @param {string} raw
 * @param {number} [limit]
 * @param {{error?: string, length?: number, tail?: string}} [diagnostics]
 */
export function parseEvents(raw, limit = 3, diagnostics) {
  let text = String(raw ?? '').trim()
  if (!text) {
    if (diagnostics) diagnostics.error = 'empty output'
    return null
  }
  if (text.startsWith('```')) {
    text = text.replace(/^```[A-Za-z]*\s*/, '').replace(/\s*```$/, '')
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) {
    if (diagnostics) diagnostics.error = 'no JSON object in the answer'
    return null
  }
  let payload
  try {
    payload = JSON.parse(text.slice(start, end + 1))
  } catch (error) {
    if (diagnostics) {
      diagnostics.error = error && error.message ? error.message : String(error)
      diagnostics.length = text.length
      diagnostics.tail = text.slice(-120)
    }
    return null
  }
  const topProject = payload && typeof payload === 'object' && typeof payload.project === 'string'
    ? payload.project.trim()
    : ''
  const items = payload && typeof payload === 'object' ? payload.events : undefined
  if (!Array.isArray(items)) {
    if (diagnostics) diagnostics.error = 'the JSON has no events array'
    return null
  }
  const out = []
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const kind = String(item.kind ?? '').trim()
    const body = String(item.text ?? '').trim()
    if (KINDS.includes(kind) && body) {
      const hasProject = 'project' in item
      const project = hasProject
        ? (typeof item.project === 'string' ? item.project.trim() : '')
        : topProject
      const entry = { kind, text: body }
      const userCue = typeof item.user_cue === 'string' ? item.user_cue.replace(/\s+/g, ' ').trim() : ''
      if (userCue) entry.user_cue = userCue
      if (project) entry.project = project
      out.push(entry)
    }
    if (out.length >= limit) break
  }
  return out
}

function chooseProtocol(cfg) {
  const explicit = String(cfg.auxProtocol || 'auto').toLowerCase()
  if (explicit === 'openai' || explicit === 'gemini' || explicit === 'agy') return explicit
  if (cfg.auxBaseUrl) return 'openai'
  if (process.env.GEMINI_API_KEY && cfg.auxModel && cfg.auxModel !== DEFAULT_AUX_MODEL) return 'gemini'
  return 'agy'
}

async function callOpenAI({ cfg, systemPrompt, userMessage }) {
  if (!cfg.auxBaseUrl) throw new ExtractError(CALL_FAILED, 'auxBaseUrl is not configured for openai protocol')
  const url = cfg.auxBaseUrl.endsWith('/chat/completions')
    ? cfg.auxBaseUrl
    : `${cfg.auxBaseUrl}/chat/completions`
  const headers = { 'content-type': 'application/json; charset=utf-8' }
  const apiKey = cfg.auxApiKey || process.env.OPENAI_API_KEY || ''
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: cfg.auxModel,
        temperature: 0,
        max_tokens: cfg.auxMaxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
      }),
      signal: AbortSignal.timeout(cfg.auxTimeoutMs),
    })
  } catch (error) {
    throw new ExtractError(CALL_FAILED, `${error?.name || 'Error'}: ${error?.message || error}`)
  }
  const raw = await response.text()
  if (!response.ok) {
    throw new ExtractError(CALL_FAILED, `HTTP ${response.status}: ${squash(raw, 200)}`)
  }
  let data
  try { data = JSON.parse(raw) } catch {
    throw new ExtractError(CALL_FAILED, `invalid JSON from openai endpoint: ${squash(raw, 160)}`)
  }
  const text = data?.choices?.[0]?.message?.content
  return { text: typeof text === 'string' ? text : '', finish: String(data?.choices?.[0]?.finish_reason || '') }
}

async function callGemini({ cfg, systemPrompt, userMessage }) {
  const apiKey = cfg.auxApiKey || process.env.GEMINI_API_KEY || ''
  if (!apiKey) throw new ExtractError(CALL_FAILED, 'GEMINI_API_KEY is not configured for gemini protocol')
  const model = encodeURIComponent(cfg.auxModel)
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
  let response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userMessage }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: cfg.auxMaxTokens,
        },
      }),
      signal: AbortSignal.timeout(cfg.auxTimeoutMs),
    })
  } catch (error) {
    throw new ExtractError(CALL_FAILED, `${error?.name || 'Error'}: ${error?.message || error}`)
  }
  const raw = await response.text()
  if (!response.ok) {
    throw new ExtractError(CALL_FAILED, `HTTP ${response.status}: ${squash(raw, 200)}`)
  }
  let data
  try { data = JSON.parse(raw) } catch {
    throw new ExtractError(CALL_FAILED, `invalid JSON from gemini endpoint: ${squash(raw, 160)}`)
  }
  const parts = data?.candidates?.[0]?.content?.parts
  const text = Array.isArray(parts)
    ? parts.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('')
    : ''
  return { text, finish: String(data?.candidates?.[0]?.finishReason || '') }
}

function callAgyCli({ cfg, systemPrompt, userMessage }) {
  const timeoutSec = Math.max(5, Math.ceil(cfg.auxTimeoutMs / 1000))
  const combined = `${systemPrompt}\n\n${userMessage}`
  const args = [
    '-p', combined,
    '--model', cfg.auxModel,
    '--effort', 'low',
    '--no-server',
    '--disable-slash-commands',
    '--output-format', 'json',
    '--print-timeout', `${timeoutSec}s`,
  ]
  return new Promise((resolve, reject) => {
    execFile(
      cfg.agyBin || 'agy',
      args,
      {
        timeout: cfg.auxTimeoutMs + 5000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        shell: process.platform === 'win32',
        env: { ...process.env, EVENTMEM_ANTIGRAVITY_INTERNAL: '1' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const detail = squash(stderr || error.message || String(error), 200)
          reject(new ExtractError(CALL_FAILED, `agy cli failed: ${detail}`))
          return
        }
        const out = String(stdout || '').trim()
        if (!out) {
          resolve({ text: '', finish: 'empty' })
          return
        }
        try {
          const parsed = JSON.parse(out)
          if (parsed && typeof parsed === 'object') {
            if (parsed.status && parsed.status !== 'SUCCESS') {
              reject(new ExtractError(CALL_FAILED, `agy status=${parsed.status}: ${squash(parsed.error || '', 160)}`))
              return
            }
            const text = typeof parsed.response === 'string'
              ? parsed.response
              : (parsed.structured_output ? JSON.stringify(parsed.structured_output) : '')
            resolve({ text, finish: String(parsed.status || 'SUCCESS') })
            return
          }
        } catch {
          // Fall through: maybe stdout was raw JSON text.
        }
        resolve({ text: out, finish: 'raw' })
      },
    )
  })
}

async function defaultAuxCaller(params) {
  const protocol = chooseProtocol(params.cfg)
  if (protocol === 'openai') return callOpenAI(params)
  if (protocol === 'gemini') return callGemini(params)
  return callAgyCli(params)
}

/**
 * Run one auxiliary extraction pass over `(question, answer)`.
 * @param {{cfg: any, t: any, question: string, answer: string,
 *          candidates?: Array<{name: string, summary?: string}>,
 *          auxCaller?: Function}} input
 * @returns {Promise<Array<{kind: string, text: string, project?: string}>>}
 * @throws {ExtractError}
 */
export async function extractEvents({ cfg, t, question, answer, candidates, auxCaller }) {
  const validCandidates = Array.isArray(candidates)
    ? candidates
        .filter((c) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim())
        .map((c) => ({ name: c.name.trim(), summary: typeof c.summary === 'string' ? c.summary.trim() : '' }))
    : []
  const systemPrompt = validCandidates.length > 0 && t.extractSystemWithCandidates
    ? t.extractSystemWithCandidates
    : t.extractSystem
  const userMessage = validCandidates.length > 0
    ? t.extractUser(question, answer, validCandidates)
    : t.extractUser(question, answer)

  const caller = typeof auxCaller === 'function' ? auxCaller : defaultAuxCaller
  let attempt
  try {
    attempt = await caller({ cfg, systemPrompt, userMessage, maxTokens: cfg.auxMaxTokens, timeoutMs: cfg.auxTimeoutMs })
  } catch (error) {
    if (error instanceof ExtractError) throw error
    throw new ExtractError(CALL_FAILED, `${error?.name || 'Error'}: ${error?.message || error}`)
  }

  const rawText = typeof attempt === 'string' ? attempt : (typeof attempt?.text === 'string' ? attempt.text : '')
  const finish = typeof attempt === 'object' && attempt?.finish ? String(attempt.finish) : 'unknown'
  if (!rawText.trim()) {
    throw new ExtractError(EMPTY, `the auxiliary model returned no text (finish=${finish})`)
  }

  const diagnostics = {}
  const parsed = parseEvents(rawText, cfg.maxEventsPerCall, diagnostics)
  if (parsed === null) {
    const detail = [
      diagnostics.error || 'unparsable',
      `finish=${finish}`,
      `chars=${diagnostics.length === undefined ? rawText.length : diagnostics.length}`,
      diagnostics.tail ? `tail=${squash(diagnostics.tail, 120)}` : '',
    ].filter(Boolean).join(' · ')
    throw new ExtractError(UNPARSABLE, detail)
  }
  return parsed
}
