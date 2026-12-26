/**
 * eventmem / antigravity — adapter facade combining Net, SessionStore, Tools,
 * Middleware, Transcript reader, and Turn-End Extractor.
 *
 * Hard rules enforced here:
 *  - `systemPromptBlock()` / `system_prompt_block()` always returns `""`.
 *  - Every write carries `agent: cfg.agent` (`"antigravity"`) and `session: "antigravity:<id>"`.
 *  - `PreInvocation` runs read-only prefetch once per turn (`invocationNum === 0`),
 *    injecting `block` verbatim with `hint` appended after it.
 *  - Any recall/write/hook error degrades silently with local logging, never throwing
 *    into the user turn.
 *  - Extraction failure logs locally and writes ZERO fallback events.
 */

import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveConfig } from './config.mjs'
import { Net } from './net.mjs'
import { createNotifier } from './notify.mjs'
import { redact } from './redact.mjs'
import { isSubagentPayload, resolveSessionId, SessionStore, tagSession } from './state.mjs'
import { makeSticky } from './sticky.mjs'
import { strings, UNFILED } from './text.mjs'
import { createTools, makeProjectCache } from './tools.mjs'
import { handlePostToolUse as runPostToolUse } from './middleware.mjs'
import { extractLastTurn, inspectTranscript, unwrapUserRequest } from './transcript.mjs'
import { ExtractError, extractEvents, isTrivial, squash } from './extract.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const EXTRACT_WORKER = join(HERE, '..', 'scripts', 'extract-worker.mjs')

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex')
}

function systemMessageStep(text) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: text,
        },
      },
    ],
  }
}

/**
 * Create an Antigravity eventmem provider instance.
 * @param {Record<string, any>} [overrides]
 * @param {{auxCaller?: Function, spawnImpl?: Function, env?: NodeJS.ProcessEnv}} [deps]
 */
export function createProvider(overrides = {}, deps = {}) {
  const cfg = resolveConfig(overrides, deps.env)
  const t = strings(cfg.lang)
  const notify = createNotifier({ file: cfg.logFile, debug: cfg.debug })
  const warn = (msg) => notify('warn', msg)
  const info = (msg) => notify('info', msg)
  const debug = (msg) => notify('debug', msg)

  const net = new Net({
    baseUrl: cfg.baseUrl,
    token: cfg.token,
    tokenFile: cfg.tokenFile,
    expectDbId: cfg.expectDbId,
    timeoutMs: cfg.timeoutMs,
  })
  if (net.tokenError) warn(net.tokenError)

  const store = new SessionStore(cfg.stateDir)
  const extractClaimTtlMs = Math.max(60_000, (cfg.auxTimeoutMs || 30_000) + 30_000)
  const tag = (raw) => tagSession(raw, cfg.agent)
  const projects = makeProjectCache(net, cfg)
  const sticky = makeSticky({ net, cfg, store, tag, warn })
  const tools = createTools({ net, cfg, store, t, redact, tag, projects, sticky })

  let lastUserPrompt = ''

  /**
   * Fetch the stable global preferences block (`user-preferences.md`).
   * Never throws: returns cached empty/previous value on failure.
   */
  async function fetchUserPreferences() {
    const deadlineMs = Math.min(cfg.recallTimeoutMs, 1500)
    try {
      const data = await net.get('/api/mem/front/user', { timeoutMs: deadlineMs, retry: 0 })
      if (!data || typeof data.system_prompt !== 'string') return ''
      lastUserPrompt = data.system_prompt
      return data.system_prompt
    } catch (error) {
      debug(`user front refresh skipped (${error?.message || error})`)
      return ''
    }
  }

  /** Cached global user preferences block (`""` when empty or not yet fetched). */
  const systemPromptBlock = () => lastUserPrompt

  /**
   * Handle `SessionStart`: reset recall dedupe state and inject global
   * `user-preferences.md` once at the start of the conversation trajectory.
   * @param {Record<string, any>} payload
   */
  async function handleSessionStart(payload) {
    try {
      if (isSubagentPayload(payload)) return {}
      const raw = resolveSessionId(payload)
      if (!raw) return {}
      store.update(raw, (s) => {
        s.resetPrefetch = true
        s.wrote = false
        s.pendingReminder = false
        s.lastInitialNumSteps = -1
        s.lastCompactionStep = -1
        s.lastCompactionCount = 0
        s.lastExtractedStep = -1
        s.lastUserPrefsHash = ''
      })
      store.prune()
      debug(`session start ${raw} reset=true`)
      const prefs = await fetchUserPreferences()
      if (prefs.trim()) {
        store.update(raw, (s) => { s.lastUserPrefsHash = sha256Hex(prefs) })
        return systemMessageStep(prefs)
      }
      return {}
    } catch (error) {
      warn(`SessionStart failed (${error?.message || error})`)
      return {}
    }
  }

  /**
   * Handle `PreInvocation`: once per turn (`invocationNum === 0`) do read-only prefetch.
   * @param {Record<string, any>} payload
   */
  async function handlePreInvocation(payload) {
    try {
      if (!payload || typeof payload !== 'object') return {}
      if (isSubagentPayload(payload)) return {}
      const raw = resolveSessionId(payload)
      if (!raw) return {}

      const invocationNum = Number(payload.invocationNum ?? 0)
      if (invocationNum > 0) {
        const cur = store.get(raw)
        if (cur.pendingReminder && !cur.wrote && cfg.reminder) {
          store.update(raw, (s) => { s.pendingReminder = false })
          return systemMessageStep(t.reminder)
        }
        return {}
      }

      if (!cfg.prefetch) {
        store.update(raw, (s) => {
          s.wrote = false
          s.pendingReminder = false
          s.turnSeq = (s.turnSeq || 0) + 1
        })
        return {}
      }

      const prev = store.get(raw)
      const initialNumSteps = Number.isInteger(payload.initialNumSteps) ? payload.initialNumSteps : -1
      const txInfo = payload.transcriptPath ? inspectTranscript(payload.transcriptPath) : null

      let reset = prev.resetPrefetch === true
      let boundaryReset = false
      if (initialNumSteps >= 0 && prev.lastInitialNumSteps >= 0 && initialNumSteps < prev.lastInitialNumSteps) {
        reset = true
        boundaryReset = true
        debug(`rewind detected (${prev.lastInitialNumSteps} -> ${initialNumSteps}); resetting recall for ${raw}`)
      }
      if (txInfo) {
        if (txInfo.compactionCount > prev.lastCompactionCount || txInfo.lastCompactionStep > prev.lastCompactionStep) {
          reset = true
          boundaryReset = true
          debug(`compaction detected (count=${txInfo.compactionCount}, step=${txInfo.lastCompactionStep}); resetting recall for ${raw}`)
        }
        if (prev.lastCompactionStep >= 0 && txInfo.maxStepIndex >= 0 && txInfo.maxStepIndex < prev.lastCompactionStep) {
          reset = true
          boundaryReset = true
          debug(`transcript shrink detected; resetting recall for ${raw}`)
        }
      }

      store.update(raw, (s) => {
        s.wrote = false
        s.pendingReminder = false
        s.turnSeq = (s.turnSeq || 0) + 1
        s.resetPrefetch = reset
        if (boundaryReset) s.lastUserPrefsHash = ''
        if (initialNumSteps >= 0) s.lastInitialNumSteps = initialNumSteps
        if (txInfo) {
          s.lastCompactionCount = txInfo.compactionCount
          s.lastCompactionStep = txInfo.lastCompactionStep
        }
      })

      const query = squash(unwrapUserRequest(payload.lastUserInput || ''), 2000)
      if (!query) return {}

      const prevPrefsHash = boundaryReset ? '' : prev.lastUserPrefsHash
      const body = { query, session: tag(raw), reset }
      if (cfg.budgetTokens !== null) body.budget_tokens = cfg.budgetTokens

      const [recallOutcome, userPrefs] = await Promise.all([
        net.post('/api/mem/recall', body, { timeoutMs: cfg.recallTimeoutMs }).then(
          (value) => ({ ok: true, value }),
          (error) => ({ ok: false, error }),
        ),
        fetchUserPreferences(),
      ])

      const parts = []
      let nextPrefsHash = prevPrefsHash
      if (userPrefs.trim()) {
        const hash = sha256Hex(userPrefs)
        if (boundaryReset || hash !== prevPrefsHash) {
          parts.push(userPrefs)
          nextPrefsHash = hash
        }
      }

      if (recallOutcome.ok) {
        const data = recallOutcome.value
        const projectContext = typeof data?.project_context === 'string' ? data.project_context : ''
        const block = typeof data?.block === 'string' ? data.block : ''
        const hint = typeof data?.hint === 'string' ? data.hint : ''
        if (projectContext.trim()) parts.push(projectContext)
        if (block.trim()) parts.push(block)
        if (hint.trim()) parts.push(hint)
        store.update(raw, (s) => {
          s.resetPrefetch = false
          s.lastUserPrefsHash = nextPrefsHash
        })
      } else {
        const error = recallOutcome.error
        debug(`prefetch skipped (${error?.kind || 'error'}): ${error?.message || error}`)
        if (nextPrefsHash !== prevPrefsHash) {
          store.update(raw, (s) => { s.lastUserPrefsHash = nextPrefsHash })
        }
      }

      const text = parts.join('\n\n')
      if (!text.trim()) return {}

      return systemMessageStep(text)
    } catch (error) {
      warn(`PreInvocation failed (${error?.message || error})`)
      return {}
    }
  }

  /**
   * Handle `PostToolUse`: append reminder after state-changing tool calls.
   * @param {Record<string, any>} payload
   */
  function handlePostToolUse(payload) {
    return runPostToolUse(payload, { cfg, store, t })
  }

  /**
   * Execute turn-end extraction and persist 0–3 events via `/api/mem/events`.
   * On any failure, logs locally and writes zero fallback events.
   * @param {{rawSession: string, question: string, answer: string, userStepIndex?: number}} job
   */
  async function runTurnEndExtraction(job) {
    const rawSession = String(job?.rawSession || '').trim()
    const question = squash(job?.question || '', 2000)
    const answer = squash(job?.answer || '', 3000)
    const userStepIndex = Number.isInteger(job?.userStepIndex) ? job.userStepIndex : -1
    if (!rawSession || !question || !answer) return { skipped: 'empty' }
    if (isTrivial(question)) return { skipped: 'trivial' }

    const jobTurnSeq = Number.isInteger(job?.turnSeq) ? job.turnSeq : undefined
    const st = store.get(rawSession)
    if (st.wrote && (jobTurnSeq === undefined || st.turnSeq === jobTurnSeq)) {
      return { skipped: 'already_wrote' }
    }
    if (userStepIndex >= 0 && st.lastExtractedStep === userStepIndex && jobTurnSeq === undefined) {
      return { skipped: 'already_extracted' }
    }

    try {
      await sticky.ensure(rawSession)
      const rows = await projects.get(true)
      const activeNames = new Set(
        rows.filter((row) => row && row.name && row.status !== 'archived').map((row) => String(row.name)),
      )
      const currentSticky = store.get(rawSession).project
      const activeProject = activeNames.has(currentSticky) ? currentSticky : ''

      const redactedQuestion = redact(question)
      const redactedAnswer = redact(answer)

      let candidates = []
      if (!activeProject) {
        try {
          const ranked = await net.post(
            '/api/mem/projects/rank',
            { query: redactedQuestion, limit: 5 },
            { timeoutMs: cfg.timeoutMs },
          )
          const rawList = Array.isArray(ranked?.projects)
            ? ranked.projects
            : Array.isArray(ranked?.candidates)
              ? ranked.candidates
              : Array.isArray(ranked)
                ? ranked
                : []
          candidates = rawList
            .map((c) => {
              if (!c || typeof c !== 'object') return null
              const projName = typeof c.name === 'string'
                ? c.name.trim()
                : typeof c.project === 'string'
                  ? c.project.trim()
                  : ''
              if (!projName) return null
              return { name: projName, summary: typeof c.summary === 'string' ? c.summary.trim() : '' }
            })
            .filter(Boolean)
        } catch (error) {
          debug(`project ranking skipped (${error?.message || error})`)
          candidates = []
        }
      }

      const events = await extractEvents({
        cfg,
        t,
        question: redactedQuestion,
        answer: redactedAnswer,
        candidates,
        auxCaller: deps.auxCaller,
      })

      if (!events.length) {
        if (userStepIndex >= 0) {
          store.update(rawSession, (s) => { s.lastExtractedStep = userStepIndex })
        }
        info(`extractor found nothing worth recording (session ${rawSession})`)
        return { ok: true, count: 0, ids: [] }
      }

      const sessionTag = tag(rawSession)
      const writtenProjects = []
      const ids = []
      let writeError = null
      for (const item of events.slice(0, cfg.maxEventsPerCall)) {
        let project = activeProject
        if (!project) {
          const candidate = typeof item.project === 'string' ? item.project.trim() : ''
          if (candidate && candidate.toLowerCase() !== UNFILED && candidate !== '未归类' && activeNames.has(candidate)) {
            project = candidate
          }
        }
        const body = { kind: item.kind, text: redact(item.text), session: sessionTag, agent: cfg.agent }
        const userCue = typeof item.user_cue === 'string' ? item.user_cue.replace(/\s+/g, ' ').trim() : ''
        if (userCue) body.user_cue = redact(userCue)
        if (project) body.project = project
        try {
          const written = await net.post('/api/mem/events', body, { timeoutMs: cfg.timeoutMs })
          writtenProjects.push(project)
          if (written && written.id !== undefined) ids.push(written.id)
          store.update(rawSession, (s) => {
            if (jobTurnSeq === undefined || s.turnSeq === jobTurnSeq) {
              s.wrote = true
            }
          })
          info(`turn-end recorded #${written?.id} ${item.kind} (session ${rawSession})`)
        } catch (error) {
          writeError = error
          warn(`turn-end write failed (${error?.message || error})`)
          break
        }
      }

      if (!activeProject && writtenProjects.length > 0 && writtenProjects[0]
        && writtenProjects.every((name) => name === writtenProjects[0])) {
        await sticky.save(rawSession, writtenProjects[0])
      }
      if (writeError) {
        return { ok: false, count: ids.length, ids, error: writeError?.message || String(writeError) }
      }
      if (userStepIndex >= 0) {
        store.update(rawSession, (s) => { s.lastExtractedStep = userStepIndex })
      }
      return { ok: true, count: ids.length, ids }
    } catch (error) {
      if (error instanceof ExtractError) {
        warn(`turn-end extraction failed (${error.reason})${error.detail ? ': ' + squash(error.detail, 200) : ''}`)
      } else {
        warn(`turn-end extraction failed (${error?.message || error})`)
      }
      return { ok: false, error: error?.message || String(error) }
    } finally {
      if (userStepIndex >= 0) {
        store.update(rawSession, (s) => {
          if (s.extractingStep === userStepIndex) {
            s.extractingStep = -1
            s.extractingAt = 0
          }
        })
      }
    }
  }

  function spawnExtractWorker(job, onError) {
    const spawner = deps.spawnImpl || spawn
    const jobsDir = join(cfg.stateDir || '.', 'jobs')
    mkdirSync(jobsDir, { recursive: true })
    const jobFile = join(jobsDir, `extract-${Date.now()}-${randomBytes(4).toString('hex')}.json`)
    const safeJob = {
      ...job,
      question: redact(String(job?.question || '')),
      answer: redact(String(job?.answer || '')),
    }
    writeFileSync(jobFile, JSON.stringify({ job: safeJob }), { encoding: 'utf8', mode: 0o600 })
    let child
    try {
      child = spawner(process.execPath, [EXTRACT_WORKER, jobFile], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
        env: {
          ...process.env,
          EVENTMEM_ANTIGRAVITY_INTERNAL: '1',
          EVENTMEM_EXTRACT_OVERRIDES: JSON.stringify(overrides || {}),
        },
      })
    } catch (error) {
      try { unlinkSync(jobFile) } catch { /* best-effort */ }
      if (typeof onError === 'function') onError(error)
      throw error
    }
    if (child && typeof child.on === 'function') {
      child.on('error', (error) => {
        try { unlinkSync(jobFile) } catch { /* best-effort */ }
        if (typeof onError === 'function') onError(error)
      })
    }
    if (child && typeof child.unref === 'function') child.unref()
  }

  /**
   * Handle `Stop`: schedule (or synchronously execute) turn-end extraction when eligible.
   * Always returns `{}`.
   * @param {Record<string, any>} payload
   * @param {{spawnWorker?: boolean}} [options]
   */
  async function handleStop(payload, options = {}) {
    try {
      if (!cfg.extract) return {}
      if (!payload || typeof payload !== 'object') return {}
      if (isSubagentPayload(payload)) return {}
      if (payload.terminationReason && payload.terminationReason !== 'NO_TOOL_CALL') return {}
      if (payload.continuationActive === true) return {}
      if (payload.fullyIdle === false) return {}

      const rawSession = resolveSessionId(payload)
      if (!rawSession) return {}
      const st = store.get(rawSession)
      if (st.wrote) {
        debug(`stop skipped: turn already wrote events (session ${rawSession})`)
        return {}
      }

      const turn = extractLastTurn(payload.transcriptPath || '', payload.lastUserInput || '')
      if (!turn.question || !turn.answer) {
        debug(`stop skipped: empty turn excerpt (session ${rawSession})`)
        return {}
      }
      if (isTrivial(turn.question)) {
        debug(`stop skipped: trivial question (session ${rawSession})`)
        return {}
      }
      if (turn.userStepIndex >= 0 && st.lastExtractedStep === turn.userStepIndex) {
        debug(`stop skipped: step ${turn.userStepIndex} already extracted (session ${rawSession})`)
        return {}
      }

      const job = {
        rawSession,
        question: turn.question,
        answer: turn.answer,
        userStepIndex: turn.userStepIndex,
        turnSeq: st.turnSeq,
      }
      const stepKey = turn.userStepIndex >= 0 ? `${rawSession}:${turn.userStepIndex}` : ''
      const runInline = cfg.extractSync || options.spawnWorker === false
      if (runInline) {
        await runTurnEndExtraction(job)
      } else {
        let claimed = false
        if (turn.userStepIndex >= 0) {
          const now = Date.now()
          store.update(rawSession, (s) => {
            if (s.lastExtractedStep === turn.userStepIndex) return
            const active = s.extractingStep === turn.userStepIndex
              && s.extractingAt > 0
              && (now - s.extractingAt) < extractClaimTtlMs
            if (active) return
            s.extractingStep = turn.userStepIndex
            s.extractingAt = now
            claimed = true
          })
        } else {
          claimed = true
        }
        if (claimed) {
          const rollback = () => {
            if (turn.userStepIndex >= 0) {
              store.update(rawSession, (s) => {
                if (s.extractingStep === turn.userStepIndex) {
                  s.extractingStep = -1
                  s.extractingAt = 0
                }
              })
            }
          }
          try {
            spawnExtractWorker(job, rollback)
          } catch (error) {
            rollback()
            throw error
          }
        }
      }
      return {}
    } catch (error) {
      warn(`Stop failed (${error?.message || error})`)
      return {}
    }
  }

  return {
    cfg,
    t,
    net,
    store,
    sticky,
    projects,
    tools,
    notify,
    tag,
    systemPromptBlock,
    system_prompt_block: systemPromptBlock,
    handleSessionStart,
    handlePreInvocation,
    handlePostToolUse,
    handleStop,
    runTurnEndExtraction,
  }
}
