/**
 * eventmem / dsh — the Host half of the adapter.
 *
 * Cross-machine shape: this file is the only place that knows DSH exists; `lib/net.js`
 * is the only place that knows the daemon exists. Nothing here imports the core, touches
 * `events.db`, or re-implements recall / edge judgement — those stay in the daemon.
 *
 * The hard rules:
 *  - every write carries `agent: "dsh"` and `session: "dsh:<session id>"`;
 *  - `reset: true` only at real boundaries (a session's first recall in this process,
 *    after compaction); an ordinary turn keeps the daemon's `#id 同上文` dedupe;
 *  - prefetch and turn-end extraction degrade silently: a dead tunnel ends the turn, it
 *    never blocks it and never surfaces an exception.
 */

import { randomUUID } from 'node:crypto'

import { Net } from './lib/net.js'
import { resolveConfig } from './lib/config.js'
import { strings, OUR_SOURCE_KIND, UNFILED } from './lib/text.js'
import { SessionBook } from './lib/state.js'
import { makeSticky } from './lib/sticky.js'
import { registerTools, makeProjectCache } from './lib/tools.js'
import { registerMiddleware } from './lib/middleware.js'
import { ExtractError, extractEvents, isTrivial, squash } from './lib/extract.js'
import { redact } from './lib/redact.js'
import { createNotifier } from './lib/notify.js'
import { TunnelSupervisor } from './lib/tunnel.js'
import { LocalDaemonManager } from './lib/daemon.js'
import { registerConsole } from './lib/console.js'

/** Cordis plugin name (loader diagnostics and `agent/created` filtering). */
export const name = 'eventmem'

/** Services this plugin cannot work without; a profile lacking one keeps it inactive. */
export const inject = ['tools', 'llm', 'systemPrompt']

/** `dsh:<session id>` — the prefix belongs to exactly one place. */
function tagSession(raw) {
  const value = String(raw || '')
  if (!value) return ''
  return `dsh:${value}`
}

function sessionIdOf(agent) {
  try {
    const id = agent && agent.session ? agent.session.id : undefined
    return id === undefined || id === null ? '' : String(id)
  } catch {
    return ''
  }
}

/** Model-facing text of one message, ignoring non-text blocks. */
function messageText(message) {
  // Session events wrap the message (`{turn, step, message}`); live payloads do not.
  const body = message && message.message && message.message.content ? message.message : message
  if (!body || !Array.isArray(body.content)) return ''
  return body.content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
    .trim()
}

/** One durable recall injection: a user-role message, source declared, never mutated. */
function recallMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: OUR_SOURCE_KIND, form: 'recall' },
  }
}

/**
 * Harness-generated context messages that ride in the same user role as the prompt.
 * They are not what the user asked, so neither recall nor the extractor should treat
 * them as the question.
 */
const CONTEXT_SOURCE_KINDS = new Set([
  'runtime-context',
  'skill-catalog',
  'time-context',
  'user-approval',
  'subagent-settled',
  OUR_SOURCE_KIND,
])

function isPromptMessage(message) {
  const kind = message && message.source && message.source.kind
  return !kind || !CONTEXT_SOURCE_KINDS.has(kind)
}

/** The user text that should drive recall for this step. */
function queryText(messages) {
  if (!Array.isArray(messages)) return ''
  const prompt = []
  const fallback = []
  for (const message of messages) {
    if (!message || message.role !== 'user') continue
    const text = messageText(message)
    if (!text) continue
    if (isPromptMessage(message)) prompt.push(text)
    else if (message.source && message.source.kind !== OUR_SOURCE_KIND) fallback.push(text)
  }
  const parts = prompt.length > 0 ? prompt : fallback.slice(-1)
  return squash(parts.join('\n'), 2000)
}

/** Everything the model saw in one turn, read back from the session log. */
function turnExcerpt(agent, turn) {
  const session = agent && agent.session
  if (!session || typeof session.eventAt !== 'function') return { question: '', answer: '' }
  const end = Number(session.seq) || 0
  const events = []
  for (let seq = end - 1; seq >= 0; seq -= 1) {
    const event = session.eventAt(seq)
    if (!event) continue
    if (event.type === 'turn/start' && Number(event.data && event.data.turn) === turn) break
    events.push(event)
  }
  events.reverse()
  const userParts = []
  const assistantParts = []
  for (const event of events) {
    if (event.type === 'user/message') {
      const message = event.data && event.data.message ? event.data.message : event.data
      if (!isPromptMessage(message)) continue
      const text = messageText(message)
      if (text) userParts.push(text)
    } else if (event.type === 'assistant/message') {
      const text = messageText(event.data)
      if (text) assistantParts.push(text)
    }
  }
  return {
    question: squash(userParts.join('\n'), 2000),
    answer: squash(assistantParts.join('\n'), 3000),
  }
}

/**
 * Mount the adapter.
 * @param {any} ctx Cordis context of the bundle row.
 * @param {{baseUrl?: string, agent?: string, lang?: string, prefetch?: boolean,
 *          mode?: 'local'|'remote', tunnelHost?: string, tokenFile?: string}} [rawConfig]
 */
export function apply(ctx, rawConfig) {
  const cfg = resolveConfig(rawConfig)
  const t = strings(cfg.lang)
  const net = new Net({
    baseUrl: cfg.baseUrl,
    token: cfg.token,
    tokenFile: cfg.tokenFile,
    expectDbId: cfg.expectDbId,
    timeoutMs: cfg.timeoutMs,
    logger: ctx.logger,
  })
  const book = new SessionBook()
  const projects = makeProjectCache(net, cfg)
  /** @type {Map<string, any>} */
  const agentsBySession = new Map()

  const notify = createNotifier({ file: cfg.logFile, logger: ctx.logger })
  const warn = (message) => notify('warn', message)
  const debug = (message) => notify('debug', message)
  const info = (message) => notify('info', message)

  // The session's project lives in the daemon's `session_project` table (the Hermes side
  // writes the same one); the book only caches it for as long as this process lives.
  const sticky = makeSticky({ net, cfg, book, tag: (raw) => tagSession(raw), warn })

  // ---- tunnel lifecycle --------------------------------------------------
  // Owned by this plugin activation: starts with the adapter, stops on unload. An
  // already-working tunnel is adopted instead of duplicated.

  let tunnel = null
  if (cfg.tunnel && !cfg.tunnelHost) {
    warn('remote mode is enabled but tunnelHost is empty; no SSH tunnel will be started')
  } else if (cfg.tunnel) {
    tunnel = new TunnelSupervisor({
      cfg,
      net,
      probe: () => net.health({ timeoutMs: 2500 }),
      notify,
    })
    ctx.effect(() => () => tunnel.stop())
    tunnel.start()
  }
  if (net.tokenError) warn(net.tokenError)

  /** The live Agent for a session, including agents that predate a plugin reload. */
  function agentFor(raw) {
    const known = agentsBySession.get(raw)
    if (known) return known
    try {
      const registry = typeof ctx.get === 'function' ? ctx.get('agents') : undefined
      const live = registry && typeof registry.list === 'function' ? registry.list() : []
      for (const agent of live) {
        if (sessionIdOf(agent) === raw) {
          agentsBySession.set(raw, agent)
          return agent
        }
      }
    } catch {
      // A missing agents service is not fatal: extraction simply has no agent to ask.
    }
    return undefined
  }

  // ---- shared stable user preferences ------------------------------------
  // A section provider is synchronous. Refresh its cached text before agent creation
  // completes (so the first assembly sees it), then before later first steps so a
  // changed value enters the following assembly. Never discard the last good value on
  // network or protocol failure. A successful empty string deliberately clears it.
  let userPrompt = ''
  let userPromptLoaded = false
  let promptRefresh = null
  let active = true
  const disposeSection = ctx.systemPrompt.section({
    name: 'eventmem:user-preferences',
    order: 9950,
    text: () => userPrompt,
    interpolate: false,
  })
  function refreshUserPrompt() {
    if (!active) return Promise.resolve()
    if (promptRefresh) return promptRefresh
    promptRefresh = (async () => {
      const deadlineMs = Math.min(cfg.recallTimeoutMs, 1500)
      const controller = new AbortController()
      let timer
      try {
        // Net's initial shared health probe has its own deadline. Bound the whole
        // operation, not just the GET, so an offline daemon cannot stall creation.
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => { controller.abort(); reject(new Error('user front timeout')) }, deadlineMs)
        })
        const data = await Promise.race([
          net.get('/api/mem/front/user', { timeoutMs: deadlineMs, retry: 0, signal: controller.signal }),
          deadline,
        ])
        if (!data || typeof data.system_prompt !== 'string') throw new Error('invalid user front response')
        if (active) {
          userPrompt = data.system_prompt
          userPromptLoaded = true
        }
      } catch (error) {
        debug(`user front refresh skipped: ${error && error.message ? error.message : error}`)
      } finally {
        clearTimeout(timer)
      }
    })().finally(() => { promptRefresh = null })
    return promptRefresh
  }

  // ---- local daemon lifecycle (loopback only, never blocks activation) ---
  const localDaemon = new LocalDaemonManager({
    cfg,
    net,
    notify,
    onConnected: (health) => {
      if (!active) return
      if (!Number.isFinite(Number(health.schema)) || Number(health.schema) < 12) {
        warn(`daemon reports schema ${String(health.schema)}, expected >= 12 (old daemon code?)`)
      }
      if (health.auth === 'token' && !net.token) {
        warn('daemon requires an API token but none is configured; set tokenFile in the adapter configuration')
      }
      if (!userPromptLoaded) void refreshUserPrompt()
      projects.get().catch((error) => {
        debug(`project vocabulary warm-up failed (${error && error.message ? error.message : error})`)
      })
    },
  })
  ctx.effect(() => () => localDaemon.stop())

  // Start the initial health probe before the prompt warm-up so both share the single
  // in-flight probe (and local launch, if the first probe sees connection unavailable).
  const initialStartup = localDaemon.start().then((health) => {
    if (!health && active) {
      if (net.identityError) warn(`refusing to use ${cfg.baseUrl}: ${net.identityError}`)
      else if (cfg.tunnel && cfg.tunnelHost) debug(`data plane not up yet at ${cfg.baseUrl}; the tunnel supervisor owns bringing it up`)
      else warn(`data plane unreachable at ${cfg.baseUrl} (${net.lastHealthError || 'no answer'}); memory degrades silently`)
    }
    return health
  }).catch(() => null)

  // Refresh immediately for agents predating activation, and again at turn end.
  // pre-step is after assembly: it can refresh only the next step's prompt.
  void refreshUserPrompt()
  ctx.on('session/event', (_session, event) => {
    if (event && event.type === 'turn/end') void refreshUserPrompt()
  })
  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision?.kind === 'enter' && !payload?.signal?.aborted) void refreshUserPrompt()
    return decision
  })

  // ---- lifecycle ---------------------------------------------------------

  ctx.on('agent/created', async ({ agent, source }) => {
    const raw = sessionIdOf(agent)
    if (!raw) return
    agentsBySession.set(raw, agent)
    // A brand-new entry starts with resetPrefetch=true (a fresh process cannot know what
    // the daemon's LRU still holds). A session this process already saw keeps its dedupe
    // state: resuming the same session is not a boundary, and resetting here would turn
    // every `#id 同上文` pointer back into a full re-injection.
    const state = book.get(raw)
    if (source === 'clear' || source === 'compact') state.resetPrefetch = true
    book.prune(256)
    debug(`agent ready for session ${raw} (${String(source || 'startup')}) reset=${state.resetPrefetch}`)
    await refreshUserPrompt()
  })

  ctx.on('agent/disposed', ({ agent }) => {
    const raw = sessionIdOf(agent)
    if (!raw) return
    agentsBySession.delete(raw)
    // Keep the session's bookkeeping: a resumed agent continues the same daemon-side
    // recall state. `prune()` bounds the map instead of dropping it here.
  })

  // ---- turn boundaries ---------------------------------------------------

  if (cfg.prefetch || cfg.extract || cfg.reminder) {
    ctx.on('session/event', (session, event) => {
      try {
        const raw = session && session.id !== undefined ? String(session.id) : ''
        if (!raw || !event || typeof event.type !== 'string') return
        if (event.type === 'turn/start') {
          const st = book.get(raw)
          st.wrote = false
          const turn = Number(event.data && event.data.turn)
          if (Number.isFinite(turn)) st.turn = turn
          return
        }
        if (event.type === 'compaction/end') {
          book.get(raw).resetPrefetch = true
          debug(`compaction ended; recall state will reset for session ${raw}`)
          return
        }
        if (event.type === 'turn/end') {
          const turn = Number(event.data && event.data.turn) || 0
          scheduleExtraction(raw, turn, agentFor(raw))
        }
      } catch (error) {
        warn(`session/event handler failed (${error && error.message ? error.message : error})`)
      }
    })
  }

  // ---- prefetch (read-only, once per turn) --------------------------------

  if (cfg.prefetch) {
    ctx.on('agent/pre-step', async (payload, next) => {
      const decision = await next()
      try {
        const { agent, step, signal } = payload || {}
        if (!decision || decision.kind !== 'enter') return decision
        if (step !== 1 || (signal && signal.aborted)) return decision

        const raw = sessionIdOf(agent)
        if (!raw) return decision
        agentsBySession.set(raw, agent)
        const query = queryText(decision.messages)
        if (!query) return decision

        const state = book.get(raw)
        let data
        try {
          await localDaemon.waitIfStarting(signal)
          const body = {
            query,
            session: tagSession(raw),
            reset: state.resetPrefetch === true,
          }
          // Omitted unless the profile explicitly sets a legacy budgetTokens: the
          // daemon's configured recall budget is the single source of truth.
          if (cfg.budgetTokens !== null) body.budget_tokens = cfg.budgetTokens
          data = await net.post('/api/mem/recall', body, { timeoutMs: cfg.recallTimeoutMs, signal })
        } catch (error) {
          // Tunnel down / daemon down / turn cancelled: this turn simply has no memory.
          debug(`prefetch skipped (${error && error.kind ? error.kind : 'error'}): ${error && error.message ? error.message : error}`)
          return decision
        }

        const block = typeof data?.block === 'string' ? data.block : ''
        const hint = typeof data?.hint === 'string' ? data.hint : ''
        const projectContext = typeof data?.project_context === 'string' ? data.project_context : ''
        const text = [projectContext, block, hint].filter((part) => part.trim()).join('\n\n')
        state.resetPrefetch = false
        if (!text.trim()) return decision

        return { ...decision, messages: [...decision.messages, recallMessage(text)] }
      } catch (error) {
        warn(`prefetch failed (${error && error.message ? error.message : error})`)
        return decision
      }
    })
  }

  // ---- turn-end extraction ----------------------------------------------

  async function runExtraction(raw, turn, agent) {
    const live = agent || agentsBySession.get(raw)
    if (!live) {
      debug(`turn-end skipped: no live agent for session ${raw}`)
      return
    }
    const state = book.get(raw)
    if (state.wrote) {
      debug(`turn-end skipped: the turn already wrote events (session ${raw})`)
      return
    }
    if (state.extracting) {
      debug(`turn-end skipped: an extraction is already running (session ${raw})`)
      return
    }
    const { question, answer } = turnExcerpt(live, turn)
    if (!question || !answer) {
      debug(`turn-end skipped: empty turn excerpt (session ${raw} turn ${turn} q=${question.length} a=${answer.length})`)
      return
    }
    if (isTrivial(question)) {
      debug(`turn-end skipped: trivial prompt (session ${raw})`)
      return
    }
    const redactedQuestion = redact(question)
    const redactedAnswer = redact(answer)
    debug(`turn excerpt (session ${raw}): ${squash(redactedQuestion, 140)}`)

    state.extracting = true
    try {
      // A turn that wrote nothing still belongs to the session's project: read it from the
      // daemon (one call per session per process) instead of writing `unfiled`.
      await sticky.ensure(raw)
      // Do not inherit an archived or deleted project. The daemon owns the vocabulary.
      const rows = await projects.get(true)
      const activeNames = new Set(
        rows.filter((row) => row && row.name && row.status !== 'archived').map((row) => String(row.name)),
      )
      const activeProject = activeNames.has(state.project) ? state.project : '' 

      let candidates = []
      if (!activeProject) {
        try {
          const ranked = await net.post(
            '/api/mem/projects/rank',
            { query: redactedQuestion, limit: 5 },
            { timeoutMs: cfg.timeoutMs },
          )
          const rawList = Array.isArray(ranked && ranked.projects)
            ? ranked.projects
            : Array.isArray(ranked && ranked.candidates)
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
          debug(`project ranking skipped (${error && error.message ? error.message : error})`)
          candidates = []
        }
      }

      const events = await extractEvents({
        ctx,
        agent: live,
        cfg,
        t,
        question: redactedQuestion,
        answer: redactedAnswer,
        candidates,
      })
      if (!events.length) {
        info(`extractor found nothing worth recording (session ${raw} turn ${turn})`)
        return
      }
      if (state.wrote || (state.turn !== undefined && state.turn !== turn)) {
        debug(`turn-end skipped after extract: stale turn or already wrote (session ${raw} turn ${turn})`)
        return
      }
      const sessionTag = tagSession(raw)
      const writtenProjects = []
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
          info(`turn-end recorded #${written && written.id} ${item.kind} (session ${raw})`)
        } catch (error) {
          warn(`turn-end write failed (${error && error.message ? error.message : error})`)
          break
        }
      }
      if (!activeProject && writtenProjects.length > 0 && writtenProjects[0]
        && writtenProjects.every((name) => name === writtenProjects[0])) {
        await sticky.save(raw, writtenProjects[0])
      }
    } catch (error) {
      // One local notice, no fallback event: a turn without a conclusion stays unrecorded.
      if (error instanceof ExtractError) {
        warn(`turn-end extraction failed (${error.reason})${error.detail ? ': ' + squash(error.detail, 200) : ''}`)
      } else {
        warn(`turn-end extraction failed (${error && error.message ? error.message : error})`)
      }
    } finally {
      state.extracting = false
    }
  }

  function scheduleExtraction(raw, turn, agent) {
    if (!cfg.extract) return
    info(`turn-end reached session=${raw} turn=${turn} agent=${agent ? 'live' : 'missing'}`)
    // Run off the append stack: `turn/end` is emitted synchronously while the turn closes.
    setTimeout(() => {
      runExtraction(raw, turn, agent).catch((error) => {
        warn(`turn-end extraction crashed (${error && error.message ? error.message : error})`)
      })
    }, 0)
  }

  // ---- memory console (the Hermes backstage, over the same daemon) -------

  registerConsole(ctx, cfg, net, { onShutdown: () => localDaemon.markExplicitStop() })

  // ---- tools and middleware ---------------------------------------------

  const disposeTools = registerTools(ctx, {
    net,
    cfg,
    book,
    t,
    redact,
    tag: (raw) => tagSession(raw),
    sessionIdOf,
    projects,
    sticky,
    waitReady: (signal) => localDaemon.waitIfStarting(signal),
  })
  const disposeMiddleware = registerMiddleware(ctx, { cfg, book, t, sessionIdOf })

  // Keep initialStartup attached (all warm-up + keepalive logic runs in LocalDaemonManager).
  void initialStartup

  return () => {
    active = false
    try { disposeSection() } catch { /* fiber teardown */ }
    try { localDaemon.stop() } catch { /* fiber teardown */ }
    try { if (tunnel) tunnel.stop() } catch { /* fiber teardown */ }
    try { disposeMiddleware() } catch { /* fiber teardown */ }
    try { disposeTools() } catch { /* fiber teardown */ }
  }
}
