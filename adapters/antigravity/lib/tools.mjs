/**
 * eventmem / antigravity — the seven data-plane tools, schemas, and dispatch.
 *
 * Thin HTTP client layer over `/api/mem/*`. Batch limit, link index resolution,
 * closed project vocabulary validation, redaction, and sticky project updates live here
 * because the daemon data plane handles single events only.
 */

import { KINDS, RELS, UNFILED } from './text.mjs'

export const TOOL_NAMES = Object.freeze([
  'evt_add',
  'mem_recall',
  'expand',
  'mem_neighbors',
  'proj_add',
  'proj_list',
  'evt_forget',
  'front_update',
])

function charCount(value) {
  return Array.from(String(value)).length
}

function asInt(value) {
  if (value === null || value === undefined || value === '') return null
  if (typeof value === 'boolean') return null
  const n = Number(value)
  return Number.isInteger(n) ? n : null
}

/** Short-lived project vocabulary cache to avoid redundant GETs in one turn. */
export function makeProjectCache(net, cfg) {
  let rows = []
  let at = 0
  return {
    async get(force = false, timeoutMs = 0) {
      if (!force && at !== 0 && Date.now() - at < 20000) return rows
      const data = await net.get('/api/mem/projects', { timeoutMs: timeoutMs || cfg.timeoutMs })
      rows = Array.isArray(data && data.projects) ? data.projects : []
      at = Date.now()
      return rows
    },
    peek() { return rows },
    invalidate() { at = 0 },
  }
}

function isExplicitUnfiled(raw) {
  return raw === '' || raw.toLowerCase() === UNFILED || raw === '未归类'
}

function resolveProject(item, known, inherited, pos, t) {
  if (!('project' in item) || item.project === null || item.project === undefined) {
    const sticky = String(inherited || '')
    const row = sticky ? known.get(sticky) : undefined
    if (row && row.status !== 'archived') return { project: String(row.name), explicitUnfiled: false }
    return { project: '', explicitUnfiled: false }
  }
  const raw = String(item.project).trim()
  if (isExplicitUnfiled(raw)) return { project: '', explicitUnfiled: true }
  const row = known.get(raw)
  if (!row) {
    return {
      error: {
        error: t.errUnknownProject(pos, raw),
        known_projects: [...known.keys()],
        hint: t.hintProject,
      },
    }
  }
  if (row.status === 'archived') {
    return { error: { error: t.errArchivedProject(pos, raw), known_projects: [...known.keys()] } }
  }
  return { project: String(row.name), explicitUnfiled: false }
}

function resolveExtras(item, known, pos, t) {
  const raw = item.extra_projects
  if (!Array.isArray(raw)) return { names: [] }
  const names = []
  for (const value of raw) {
    const name = String(value ?? '').trim()
    if (isExplicitUnfiled(name) || names.includes(name)) continue
    const row = known.get(name)
    if (!row) return { error: { error: t.errUnknownExtra(pos, name), known_projects: [...known.keys()] } }
    if (row.status === 'archived') {
      return { error: { error: t.errArchivedExtra(pos, name), known_projects: [...known.keys()] } }
    }
    names.push(String(row.name))
  }
  return { names }
}

function validateLink(link, pos, written) {
  if (!link || typeof link !== 'object' || Array.isArray(link)) return { error: 'link is not an object' }
  const rel = String(link.rel ?? '').trim()
  if (!RELS.includes(rel)) return { error: `invalid rel=${JSON.stringify(rel)}` }
  const conf = link.conf == null ? 1.0 : link.conf
  if (typeof conf !== 'number' || !Number.isFinite(conf) || conf < 0 || conf > 1) {
    return { error: 'conf must be a finite number between 0 and 1' }
  }
  let dst
  if (link.index !== undefined && link.index !== null) {
    const index = asInt(link.index)
    if (index === null || index < 1 || index > written.length) {
      return { error: `index=${String(link.index)} is out of range` }
    }
    if (index - 1 >= pos) {
      return { error: `index=${index} must point to an earlier event in this batch` }
    }
    dst = written[index - 1].id
  } else if (link.event_id !== undefined && link.event_id !== null) {
    dst = asInt(link.event_id)
    if (dst === null || dst < 1) return { error: 'event_id must be a positive integer' }
  } else {
    return { error: 'link needs index or event_id' }
  }
  if (dst === written[pos].id) return { error: 'an event cannot link to itself' }
  return { rel, dst, conf }
}

function makeTool(name, description, inputSchema, run) {
  return {
    name,
    description,
    inputSchema,
    _meta: { 'antigravity/alwaysLoad': true },
    async execute(args, context = {}) {
      const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
      try {
        return await run(input, context)
      } catch (error) {
        const errName = error && error.name ? error.name : 'Error'
        const message = error && error.message ? error.message : String(error)
        return { error: `${errName}: ${message}` }
      }
    },
  }
}

/**
 * Create the seven eventmem tools bound to shared dependencies.
 * @param {{net: any, cfg: any, store: any, t: any, redact: Function, tag: Function,
 *          projects: any, sticky: any}} deps
 */
export function createTools(deps) {
  const { net, cfg, store, t, redact, tag, projects, sticky } = deps
  const limit = cfg.maxEventsPerCall

  const evtAdd = makeTool(
    'evt_add',
    t.evtAdd(limit),
    {
      type: 'object',
      properties: {
        events: {
          type: 'array',
          minItems: 0,
          maxItems: limit,
          description: t.pEvents,
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: [...KINDS], description: t.pKind },
              text: { type: 'string', description: t.pText },
              user_cue: { type: 'string', description: t.pUserCue },
              project: { type: 'string', description: t.pProject },
              artifact: { type: 'string', description: t.pArtifact },
              artifact_kind: { type: 'string', description: t.pArtifactKind },
              path: { type: 'string', description: t.pPath },
              extra_projects: {
                type: 'array',
                items: { type: 'string' },
                description: t.pExtraProjects,
              },
              links: {
                type: 'array',
                description: t.pLinks,
                items: {
                  type: 'object',
                  properties: {
                    rel: { type: 'string', enum: [...RELS], description: t.pRel },
                    index: { type: 'integer', minimum: 1, description: t.pIndex },
                    event_id: { type: 'integer', description: t.pEventId },
                    conf: { type: 'number', minimum: 0, maximum: 1, description: t.pConf },
                  },
                  required: ['rel'],
                },
              },
            },
            required: ['kind', 'text'],
          },
        },
      },
      required: ['events'],
    },
    async (args, context) => {
      const items = args.events
      if (items === undefined || items === null) return { ok: true, count: 0, note: t.noteNothing }
      if (!Array.isArray(items)) return { error: t.errEventsArray }
      if (items.length > limit) return { error: t.errTooMany(limit, items.length) }
      if (items.length === 0) return { ok: true, count: 0, note: t.noteNothing }

      const rawSession = String(context.sessionId || '').trim()
      if (!rawSession) return { error: 'eventmem requires an Antigravity session id' }

      await sticky.ensure(rawSession)
      const st = store.get(rawSession)
      const priorSticky = st.project

      let rows
      try {
        rows = await projects.get(true)
      } catch (error) {
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
      const known = new Map(rows.map((row) => [String(row.name), row]))

      const prepared = []
      let inheritedProject = st.project
      for (let pos = 1; pos <= items.length; pos += 1) {
        const item = items[pos - 1]
        if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: t.errEntryObject(pos) }
        const kind = String(item.kind ?? '').trim()
        const text = String(item.text ?? '').trim()
        if (!KINDS.includes(kind)) return { error: t.errKind(pos, kind), kinds: [...KINDS] }
        if (!text) return { error: t.errText(pos) }

        const resolved = resolveProject(item, known, inheritedProject, pos, t)
        if (resolved.error) return resolved.error
        if (resolved.project) inheritedProject = resolved.project

        const extras = resolveExtras(item, known, pos, t)
        if (extras.error) return extras.error

        const artifact = String(item.artifact ?? '')
        const rawCue = String(item.user_cue ?? '').replace(/\s+/g, ' ').trim()
        prepared.push({
          kind,
          text: redact(text),
          userCue: rawCue ? redact(rawCue) : '',
          project: resolved.project,
          explicitUnfiled: resolved.explicitUnfiled,
          extras: extras.names,
          artifact: artifact ? redact(artifact) : '',
          artifactKind: String(item.artifact_kind ?? '其他').trim() || '其他',
          path: String(item.path ?? '').trim() || null,
          links: Array.isArray(item.links) ? item.links : [],
        })
      }

      const sessionTag = tag(rawSession)
      const written = []
      for (const item of prepared) {
        const body = { kind: item.kind, text: item.text, session: sessionTag, agent: cfg.agent }
        if (item.project) body.project = item.project
        if (item.extras.length) body.extra_projects = item.extras
        if (item.artifact) {
          body.artifact = item.artifact
          body.artifact_kind = item.artifactKind
        }
        if (item.path) body.path = item.path
        if (item.userCue) body.user_cue = item.userCue
        try {
          const response = await net.post('/api/mem/events', body, { timeoutMs: cfg.timeoutMs })
          written.push({
            id: response && response.id,
            kind: item.kind,
            text: item.text,
            project: item.project || UNFILED,
            artifact: Boolean(item.artifact),
          })
        } catch (error) {
          return {
            error: `write failed: ${error && error.message ? error.message : String(error)}`,
            written,
            known_projects: [...known.keys()],
          }
        }
        // Persist immediately after each successful write so hooks see partial writes too.
        // Subagents must not suppress the parent conversation's reminders/extraction.
        if (!context.isSubagent) {
          store.update(rawSession, (s) => {
            s.wrote = true
            s.pendingReminder = false
          })
          if (item.project && store.get(rawSession).project !== item.project) {
            await sticky.save(rawSession, item.project)
          }
        }
      }

      if (!context.isSubagent && priorSticky && prepared.length > 0 && prepared.every((item) => item.explicitUnfiled)) {
        await sticky.save(rawSession, '')
      }

      const sessionProject = written.filter((row) => row.project !== UNFILED).map((row) => row.project).pop()

      const edgeErrors = []
      for (let pos = 0; pos < prepared.length; pos += 1) {
        const src = written[pos].id
        for (const link of prepared[pos].links) {
          const check = validateLink(link, pos, written)
          if (check.error) {
            edgeErrors.push(`#${src}: ${check.error}`)
            continue
          }
          try {
            const outcome = await net.post('/api/mem/links', {
              src, dst: check.dst, rel: check.rel, conf: check.conf,
            }, { timeoutMs: cfg.timeoutMs })
            if (!outcome || !outcome.ok) {
              edgeErrors.push(`#${src} → #${check.dst} ${check.rel}: ${outcome?.error || 'link write failed'}`)
            }
          } catch (error) {
            const detail = error?.body?.error || error?.message || String(error)
            edgeErrors.push(`#${src} → #${check.dst} ${check.rel}: ${detail}`)
          }
        }
      }

      const result = { ok: true, count: written.length, events: written }
      if (sessionProject) result.session_project = sessionProject
      if (edgeErrors.length) result.edge_errors = edgeErrors
      return result
    },
  )

  const memRecall = makeTool(
    'mem_recall',
    t.recall,
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: t.pQuery },
        budget_tokens: { type: 'integer', minimum: 100, maximum: 4000, description: t.pBudget },
        after: { type: ['string', 'number'], description: t.pAfter },
        before: { type: ['string', 'number'], description: t.pBefore },
        around: { type: ['string', 'number'], description: t.pAround },
        window_days: { type: 'number', exclusiveMinimum: 0, description: t.pWindowDays },
        include_stale: { type: 'boolean', description: t.pIncludeStale },
        reset: { type: 'boolean', description: 'Force resetting the session recall dedupe state.' },
      },
      required: ['query'],
    },
    async (args, context) => {
      const query = String(args.query ?? '').trim()
      if (!query) return { error: t.errQueryEmpty }
      const rawSession = String(context.sessionId || '').trim()
      if (!rawSession) return { error: 'eventmem requires an Antigravity session id' }
      const recallSession = String(context.recallSessionId || rawSession).trim()
      const state = store.get(recallSession)
      const budget = asInt(args.budget_tokens)
      const body = {
        query,
        session: tag(recallSession),
        reset: args.reset === true || state.resetPrefetch === true,
      }
      if (budget !== null) body.budget_tokens = Math.max(100, Math.min(budget, 4000))
      if (args.after !== undefined && args.after !== null) body.after = args.after
      if (args.before !== undefined && args.before !== null) body.before = args.before
      if (args.around !== undefined && args.around !== null) body.around = args.around
      if (args.window_days !== undefined && args.window_days !== null) body.window_days = args.window_days
      if (args.include_stale !== undefined && args.include_stale !== null) body.include_stale = args.include_stale
      try {
        const data = await net.post('/api/mem/recall', body, { timeoutMs: cfg.recallTimeoutMs })
        store.update(recallSession, (s) => { s.resetPrefetch = false })
        return data
      } catch (error) {
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const expand = makeTool(
    'expand',
    t.expand,
    {
      type: 'object',
      properties: { event_id: { type: 'integer', description: t.pEventId } },
      required: ['event_id'],
    },
    async (args) => {
      const eventId = asInt(args.event_id ?? args.id)
      if (eventId === null || eventId < 1) return { error: t.errEventId }
      try {
        return await net.get(`/api/mem/events/${eventId}`, { timeoutMs: cfg.timeoutMs })
      } catch (error) {
        if (error && error.kind === 'http' && error.status === 404) return { error: t.errNoEvent(eventId) }
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const memNeighbors = makeTool(
    'mem_neighbors',
    t.neighbors,
    {
      type: 'object',
      properties: {
        event_id: { type: 'integer', description: t.pEventId },
        rels: { type: 'array', items: { type: 'string', enum: [...RELS] }, description: t.pRels },
        depth: { type: 'integer', minimum: 1, maximum: 3, description: t.pDepth },
      },
      required: ['event_id'],
    },
    async (args) => {
      const eventId = asInt(args.event_id ?? args.id)
      if (eventId === null || eventId < 1) return { error: t.errEventId }
      let rels
      if (typeof args.rels === 'string') {
        rels = args.rels.split(/[,/\s]+/).filter(Boolean)
      } else if (Array.isArray(args.rels)) {
        rels = args.rels.map((rel) => String(rel)).filter(Boolean)
      }
      if (rels && rels.length) {
        const bad = rels.find((rel) => !RELS.includes(rel))
        if (bad) return { error: `rel=${JSON.stringify(bad)} is not one of ${RELS.join(' / ')}` }
      } else {
        rels = undefined
      }
      const depth = Math.min(3, Math.max(1, asInt(args.depth) ?? 1))
      const body = { event_id: eventId, depth }
      if (rels) body.rels = rels
      try {
        return await net.post('/api/mem/neighbors', body, { timeoutMs: cfg.timeoutMs })
      } catch (error) {
        if (error && error.kind === 'http' && error.status === 404) return { error: t.errNoEvent(eventId) }
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const projAdd = makeTool(
    'proj_add',
    t.projAdd,
    {
      type: 'object',
      properties: { name: { type: 'string', description: t.pName } },
      required: ['name'],
    },
    async (args, context) => {
      const name = String(args.name ?? '').replace(/\s+/g, ' ').trim()
      if (!name) return { error: t.errNameEmpty }
      if (name === UNFILED) return { error: t.errNameReserved }
      if (name.length > 60) return { error: t.errNameLong }
      try {
        const data = await net.post('/api/mem/projects', { name }, { timeoutMs: cfg.timeoutMs })
        const project = (data && data.project) || {}
        const archived = project.status === 'archived' || project.archived === true
        projects.invalidate()
        const rawSession = String(context.sessionId || '').trim()
        if (!archived && rawSession && !context.isSubagent) await sticky.save(rawSession, name)
        const out = {
          ok: true,
          id: project.id,
          name: project.name || name,
          existed: Boolean(project.existed),
        }
        if (!archived && rawSession && !context.isSubagent) out.session_project = name
        if (archived) out.note = t.noteArchived
        return out
      } catch (error) {
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const projList = makeTool(
    'proj_list',
    t.projList,
    { type: 'object', properties: {} },
    async () => {
      try {
        const rows = await projects.get(true)
        return {
          projects: rows.map((row) => ({
            id: row.id,
            name: row.name,
            status: row.status || 'active',
            event_count: row.event_count,
          })),
          count: rows.length,
          note: t.noteProjectList,
        }
      } catch (error) {
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const evtForget = makeTool(
    'evt_forget',
    t.forget,
    {
      type: 'object',
      properties: { event_id: { type: 'integer', description: t.pEventId } },
      required: ['event_id'],
    },
    async (args) => {
      const eventId = asInt(args.event_id ?? args.id)
      if (eventId === null || eventId < 1) return { error: t.errEventId }
      // Check existence first because core's forget is idempotent.
      try {
        await net.get(`/api/mem/events/${eventId}`, { timeoutMs: cfg.timeoutMs })
      } catch (error) {
        if (error && error.kind === 'http' && error.status === 404) return { error: t.errNoEvent(eventId) }
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
      try {
        const data = await net.post(`/api/mem/events/${eventId}/forget`, {}, { timeoutMs: cfg.timeoutMs })
        if (data && data.removed === false) return { error: t.errNoEvent(eventId) }
        return { ok: true, forgotten: eventId }
      } catch (error) {
        if (error && error.kind === 'http' && error.status === 404) return { error: t.errNoEvent(eventId) }
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const frontUpdate = makeTool(
    'front_update',
    t.frontUpdate,
    {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['user-preferences', 'project-summary', 'project-context'],
          description: t.pFrontTarget,
        },
        project: { type: 'string', description: t.pFrontProject },
        content: { type: 'string', description: t.pFrontContent },
        expected: { type: 'string', description: t.pFrontExpected },
      },
      required: ['target'],
    },
    async (args, context) => {
      const target = String(args.target ?? '').trim()
      const targets = ['user-preferences', 'project-summary', 'project-context']
      if (!targets.includes(target)) return { error: t.errFrontTarget, targets }
      const isUser = target === 'user-preferences'
      const project = isUser ? '' : String(args.project ?? '').trim()
      if (!isUser && !project) return { error: t.errFrontProject }
      const field = isUser ? 'text' : target === 'project-summary' ? 'summary' : 'context'
      const route = isUser ? '/api/mem/front/preferences' : '/api/mem/front/project'
      const readCurrent = async () => {
        const data = isUser
          ? await net.get(route, { timeoutMs: cfg.timeoutMs })
          : await net.post(route, { project }, { timeoutMs: cfg.timeoutMs })
        if (!data || typeof data[field] !== 'string') return null
        return {
          text: data[field],
          updated_ts: isUser ? data.updated_ts : data[`${field}_ts`],
          chars: data.chars,
          limit_chars: data.limit_chars,
        }
      }

      const hasContent = args.content !== undefined && args.content !== null
      if (!hasContent) {
        try {
          const data = await readCurrent()
          if (!data || typeof data.text !== 'string') return { error: t.errFrontResponse }
          const out = {
            target,
            ...(!isUser ? { project } : {}),
            text: data.text,
            updated_ts: data.updated_ts === undefined ? null : data.updated_ts,
            chars: Number.isInteger(data.chars) ? data.chars : charCount(data.text),
          }
          if (Number.isInteger(data.limit_chars)) out.limit_chars = data.limit_chars
          out.note = t.noteFrontRead
          return out
        } catch (error) {
          return { error: t.unavailable(error && error.message ? error.message : String(error)) }
        }
      }

      if (typeof args.content !== 'string') return { error: t.errFrontContent }
      const rawSession = String(context.sessionId || '').trim()
      if (!rawSession || context.isSubagent === true) {
        return { error: t.errFrontPrimary }
      }

      let expected = args.expected
      if (expected !== undefined && expected !== null && typeof expected !== 'string') {
        return { error: t.errFrontExpected }
      }
      if (expected === undefined || expected === null) {
        try {
          const current = await readCurrent()
          if (!current || typeof current.text !== 'string') return { error: t.errFrontResponse }
          expected = current.text
        } catch (error) {
          return { error: t.unavailable(error && error.message ? error.message : String(error)) }
        }
      }

      try {
        const content = redact(args.content)
        const payload = isUser
          ? { text: content, expected }
          : { project, [field]: content, [`expected_${field}`]: expected }
        const data = await net.post(route, payload, { timeoutMs: cfg.timeoutMs })
        const text = data && typeof data[field] === 'string' ? data[field] : content
        const updated = isUser ? data?.updated_ts : data?.[`${field}_ts`]
        return {
          ok: true,
          target,
          ...(!isUser ? { project } : {}),
          text,
          updated_ts: updated === undefined ? null : updated,
          chars: data && Number.isInteger(data.chars) ? data.chars : charCount(text),
        }
      } catch (error) {
        const body = error && error.body && typeof error.body === 'object' ? error.body : null
        if (error && error.kind === 'http' && error.status === 409) {
          const current = body ? body.current : undefined
          const out = { error: 'conflict', target, ...(!isUser ? { project } : {}), hint: t.errFrontConflict }
          if (typeof current === 'string') out.current = current
          else if (current && typeof current[field] === 'string') out.current = current[field]
          const updated = isUser ? current?.updated_ts : current?.[`${field}_ts`]
          if (updated !== undefined) out.updated_ts = updated
          if (current && typeof current === 'object' && Number.isInteger(current.limit_chars)) {
            out.limit_chars = current.limit_chars
          }
          return out
        }
        if (error && error.kind === 'http' && error.status === 400
          && body && Number.isInteger(body.chars) && Number.isInteger(body.limit_chars)) {
          return {
            error: t.errFrontTooLong(body.chars, body.limit_chars),
            target,
            chars: body.chars,
            limit_chars: body.limit_chars,
          }
        }
        if (body && typeof body.error === 'string') return { error: body.error, target }
        return { error: t.unavailable(error && error.message ? error.message : String(error)) }
      }
    },
  )

  const list = [evtAdd, memRecall, expand, memNeighbors, projAdd, projList, evtForget, frontUpdate]
  const byName = new Map(list.map((tool) => [tool.name, tool]))
  return { list, byName }
}
