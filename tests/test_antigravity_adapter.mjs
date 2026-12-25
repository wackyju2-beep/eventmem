// Antigravity adapter contract & integration tests.
// Run: node tests/test_antigravity_adapter.mjs   (no dependencies; Node 20+)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveConfig } from '../adapters/antigravity/lib/config.mjs'
import { Net } from '../adapters/antigravity/lib/net.mjs'
import { QA_RULE, strings } from '../adapters/antigravity/lib/text.mjs'
import { SessionStore, tagSession, resolveSessionId } from '../adapters/antigravity/lib/state.mjs'
import { createProvider } from '../adapters/antigravity/lib/provider.mjs'
import { isStateChanging } from '../adapters/antigravity/lib/middleware.mjs'
import { ExtractError, isTrivial, parseEvents } from '../adapters/antigravity/lib/extract.mjs'
import { TOOL_NAMES } from '../adapters/antigravity/lib/tools.mjs'
import { extractLastTurn, inspectTranscript, unwrapUserRequest } from '../adapters/antigravity/lib/transcript.mjs'
import {
  buildConsoleHtml,
  cleanQuery,
  CONSOLE_MIME,
  CONSOLE_URI,
  forwardConsoleApi,
  isAllowedRoute,
} from '../adapters/antigravity/lib/console.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ADAPTER_DIR = join(HERE, '..', 'adapters', 'antigravity')
const MCP_SERVER = join(ADAPTER_DIR, 'scripts', 'mcp-server.mjs')
const HOOK_SCRIPT = join(ADAPTER_DIR, 'scripts', 'hook.mjs')

const tempDirs = []
function makeTempDir(prefix = 'eventmem-agy-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

/** Spin up an in-process mock eventmem daemon following docs/api.md. */
async function startMockDaemon(options = {}) {
  const state = {
    schema: options.schema ?? 16,
    service: options.service ?? 'eventmem-daemon',
    api: options.api ?? 1,
    dbId: options.dbId ?? 'deadbeef01234567',
    auth: options.token ? 'token' : 'none',
    token: options.token || '',
    nextId: 100,
    projects: new Map([
      ['小主机', { id: 1, name: '小主机', status: 'active', event_count: 2 }],
      ['eventmem', { id: 2, name: 'eventmem', status: 'active', event_count: 5 }],
      ['已归档', { id: 3, name: '已归档', status: 'archived', event_count: 1 }],
    ]),
    events: new Map(),
    links: [],
    sessionProjects: new Map(),
    recallSeenBySession: new Map(),
    recallRequests: [],
    eventRequests: [],
    linkRequests: [],
    rankRequests: [],
    userPrompt: options.userPrompt ?? '',
    frontStatus: 200,
    frontPrefs: { text: '# 偏好\n- 简洁', updated_ts: 10, chars: 8, limit_chars: 3000 },
    frontProject: { project: 'eventmem', summary: '记忆框架', context: '# ctx', summary_ts: 1, context_ts: 2 },
    frontProjectWrites: [],
  }

  function readJson(req) {
    return new Promise((resolve) => {
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        try { resolve(raw ? JSON.parse(raw) : {}) } catch { resolve(null) }
      })
    })
  }

  function sendJson(res, status, body) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const path = url.pathname

    if (req.method === 'GET' && path === '/api/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: state.service,
        api: state.api,
        schema: state.schema,
        db_id: state.dbId,
        auth: state.auth,
        capabilities: { embedding: true, decision: true },
      })
      return
    }

    if (state.token && req.headers.authorization !== `Bearer ${state.token}`) {
      sendJson(res, 401, { error: 'unauthorized' })
      return
    }

    if (req.method === 'GET' && path === '/api/status') {
      sendJson(res, 200, { ok: true, backends: [], paused: false })
      return
    }

    if (req.method === 'GET' && path === '/api/i18n') {
      sendJson(res, 200, { lang: 'zh', strings: {} })
      return
    }

    if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end('<!doctype html><html><head><link rel="stylesheet" href="style.css"></head><body><div id="ok">console</div><script src="app.js"></script></body></html>')
      return
    }

    if (req.method === 'GET' && path === '/style.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' })
      res.end('body { color: #e2e8f0; } /* </style> safe */')
      return
    }

    if (req.method === 'GET' && path === '/app.js') {
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
      res.end('window.__APP_LOADED__ = true; const x = "$&"; const y = "</script>";')
      return
    }

    if (req.method === 'GET' && path === '/api/mem/front/user') {
      if (state.frontStatus !== 200) return sendJson(res, state.frontStatus, { error: 'front offline' })
      return sendJson(res, 200, { system_prompt: state.userPrompt })
    }

    if (req.method === 'GET' && path === '/api/mem/front/preferences') {
      return sendJson(res, 200, { ...state.frontPrefs })
    }

    if (req.method === 'POST' && path === '/api/mem/front/preferences') {
      const body = await readJson(req)
      if (body.expected !== state.frontPrefs.text) {
        return sendJson(res, 409, { error: 'conflict', current: { ...state.frontPrefs } })
      }
      const nextText = String(body.text ?? '')
      const chars = Array.from(nextText).length
      if (chars > state.frontPrefs.limit_chars) {
        return sendJson(res, 400, { error: 'too long', chars, limit_chars: state.frontPrefs.limit_chars })
      }
      state.frontPrefs = { ...state.frontPrefs, text: nextText, updated_ts: state.frontPrefs.updated_ts + 1, chars }
      return sendJson(res, 200, { ok: true, ...state.frontPrefs })
    }

    if (req.method === 'POST' && path === '/api/mem/front/project') {
      const body = await readJson(req)
      state.frontProjectWrites.push(body)
      if (body.project !== state.frontProject.project) return sendJson(res, 404, { error: 'unknown project' })
      const field = 'summary' in body ? 'summary' : 'context' in body ? 'context' : ''
      if (field && body[`expected_${field}`] !== state.frontProject[field]) {
        return sendJson(res, 409, { error: 'conflict', current: { ...state.frontProject } })
      }
      if (field) {
        state.frontProject[field] = body[field]
        state.frontProject[`${field}_ts`] += 1
      }
      return sendJson(res, 200, { ok: true, ...state.frontProject })
    }

    if (req.method === 'GET' && path === '/api/mem/projects') {
      sendJson(res, 200, { projects: [...state.projects.values()] })
      return
    }

    if (req.method === 'POST' && path === '/api/mem/projects') {
      const body = await readJson(req)
      const name = String(body?.name || '').trim()
      if (!name) return sendJson(res, 400, { error: 'name required' })
      if (state.projects.has(name)) {
        return sendJson(res, 200, { project: { ...state.projects.get(name), existed: true } })
      }
      const proj = { id: state.projects.size + 1, name, status: 'active', event_count: 0 }
      state.projects.set(name, proj)
      return sendJson(res, 200, { project: { ...proj, existed: false } })
    }

    if (req.method === 'POST' && path === '/api/mem/projects/rank') {
      const body = await readJson(req)
      state.rankRequests.push(body)
      return sendJson(res, 200, {
        projects: [{ name: 'eventmem', summary: '记忆框架', score: 0.9, lexical: 0.35, count: 5 }],
      })
    }

    if (req.method === 'POST' && path === '/api/mem/session/project') {
      const body = await readJson(req)
      const session = String(body?.session || '')
      if (!session) return sendJson(res, 400, { error: 'session required' })
      if (!Object.prototype.hasOwnProperty.call(body, 'project')) {
        return sendJson(res, 200, { session, project: state.sessionProjects.get(session) || '' })
      }
      const proj = body.project === null ? '' : String(body.project || '').trim()
      if (!proj || proj === 'unfiled') {
        state.sessionProjects.delete(session)
        return sendJson(res, 200, { ok: true, session, project: '' })
      }
      if (!state.projects.has(proj)) return sendJson(res, 400, { error: `UnknownProject: ${proj}` })
      state.sessionProjects.set(session, proj)
      return sendJson(res, 200, { ok: true, session, project: proj })
    }

    if (req.method === 'POST' && path === '/api/mem/events') {
      const body = await readJson(req)
      state.eventRequests.push(body)
      const validKinds = ['决定', '尝试', '结果', '变更', '教训']
      if (!body || !validKinds.includes(body.kind)) return sendJson(res, 400, { error: 'invalid kind' })
      if (!String(body.text || '').trim()) return sendJson(res, 400, { error: 'empty text' })
      if (body.project && !state.projects.has(body.project)) {
        return sendJson(res, 400, { error: `UnknownProject: ${body.project}` })
      }
      const id = state.nextId++
      const row = {
        id,
        date: '2026-12-24',
        kind: body.kind,
        text: body.text,
        project: body.project || 'unfiled',
        session: body.session || null,
        agent: body.agent || null,
        artifact: body.artifact || null,
        path: body.path || null,
        ts: Date.now() / 1000,
      }
      state.events.set(id, row)
      return sendJson(res, 200, { ok: true, id, agent: row.agent })
    }

    const getEventMatch = path.match(/^\/api\/mem\/events\/(\d+)$/)
    if (req.method === 'GET' && getEventMatch) {
      const id = Number(getEventMatch[1])
      const row = state.events.get(id)
      if (!row) return sendJson(res, 404, { error: 'not found' })
      return sendJson(res, 200, row)
    }

    const forgetMatch = path.match(/^\/api\/mem\/events\/(\d+)\/forget$/)
    if (req.method === 'POST' && forgetMatch) {
      const id = Number(forgetMatch[1])
      state.events.delete(id)
      return sendJson(res, 200, { id, removed: true })
    }

    if (req.method === 'POST' && path === '/api/mem/links') {
      const body = await readJson(req)
      state.linkRequests.push(body)
      const src = Number(body?.src)
      const dst = Number(body?.dst)
      if (!state.events.has(src) || !state.events.has(dst)) return sendJson(res, 404, { error: 'event missing' })
      if (src <= dst) return sendJson(res, 400, { error: 'src must be strictly newer than dst' })
      state.links.push({ src, dst, rel: body.rel, conf: body.conf ?? 1 })
      return sendJson(res, 200, { ok: true })
    }

    if (req.method === 'POST' && path === '/api/mem/neighbors') {
      const body = await readJson(req)
      const id = Number(body?.event_id)
      if (!state.events.has(id)) return sendJson(res, 404, { error: 'not found' })
      return sendJson(res, 200, {
        event_id: id,
        context: `#${id} neighbors (depth=${body.depth})`,
        found: true,
      })
    }

    if (req.method === 'POST' && path === '/api/mem/recall') {
      const body = await readJson(req)
      state.recallRequests.push(body)
      const session = String(body?.session || '')
      if (body?.reset === true) state.recallSeenBySession.delete(session)
      const seen = state.recallSeenBySession.get(session) || new Set()
      const hits = [...state.events.values()]
      if (!hits.length) {
        return sendJson(res, 200, {
          block: '',
          hint: '[eventmem] 可用项目：小主机 / eventmem',
          project_context: '',
          context_project: '',
          context_bound: false,
          count: 0,
          stateless: !session,
        })
      }
      const lines = ['[eventmem] 需要原文用 expand(#id)']
      for (const h of hits) {
        if (session && seen.has(h.id)) {
          lines.push(`#${h.id} 同上文`)
        } else {
          lines.push(`[${h.date}] #${h.id} ${h.project} ${h.kind} ${h.text}`)
          if (session) seen.add(h.id)
        }
      }
      if (session) state.recallSeenBySession.set(session, seen)
      return sendJson(res, 200, {
        block: lines.join('\n'),
        hint: '[eventmem] 可用项目：小主机 / eventmem',
        project_context: options.projectContext || '',
        context_project: state.sessionProjects.get(session) || '',
        context_bound: state.sessionProjects.has(session),
        count: hits.length,
        stateless: !session,
      })
    }

    sendJson(res, 404, { error: `unknown route ${path}` })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function runCommand(cmd, args, { stdin = '', env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d) => { stdout += d.toString('utf8') })
    child.stderr.on('data', (d) => { stderr += d.toString('utf8') })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
    if (stdin) child.stdin.write(stdin)
    child.stdin.end()
  })
}

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    failed += 1
    console.error('FAIL ' + name)
    console.error(error && error.stack ? error.stack : error)
  }
}

// ------------------------------------------------------------------ contracts

await test('system_prompt_block caches user preferences and SessionStart injects them once', async () => {
  const daemon = await startMockDaemon({ userPrompt: '[eventmem] 用户常驻偏好\n- 简洁回答' })
  const dir = makeTempDir()
  try {
    const provider = createProvider({ baseUrl: daemon.baseUrl, stateDir: dir })
    assert.equal(provider.systemPromptBlock(), '')
    assert.equal(provider.system_prompt_block(), '')
    const out = await provider.handleSessionStart({
      hookEventName: 'SessionStart',
      conversationId: 'conv-1',
      rootConversationId: 'conv-1',
    })
    assert.equal(out.injectSteps[0].systemMessage.systemMessage, '[eventmem] 用户常驻偏好\n- 简洁回答')
    assert.equal(provider.systemPromptBlock(), '[eventmem] 用户常驻偏好\n- 简洁回答')
    assert.equal(provider.store.get('conv-1').resetPrefetch, true)

    // Turn 1 PreInvocation does NOT re-inject the same preferences SessionStart just gave.
    const p1 = await provider.handlePreInvocation({
      conversationId: 'conv-1',
      rootConversationId: 'conv-1',
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: 'hello world test',
    })
    const t1 = p1.injectSteps?.[0]?.systemMessage?.systemMessage || ''
    assert.ok(!t1.includes('用户常驻偏好'), 'SessionStart prefs must not be duplicated on Turn 1')

    // Updating user preferences triggers one re-injection on next turn.
    daemon.state.userPrompt = '[eventmem] 用户常驻偏好\n- 简洁回答\n- 中文优先'
    const p2 = await provider.handlePreInvocation({
      conversationId: 'conv-1',
      rootConversationId: 'conv-1',
      invocationNum: 0,
      initialNumSteps: 3,
      lastUserInput: 'next turn',
    })
    const t2 = p2.injectSteps?.[0]?.systemMessage?.systemMessage || ''
    assert.ok(t2.includes('中文优先'), 'updated preferences should re-inject')

    // Rewind (initialNumSteps drop) re-injects preferences even if unchanged.
    const p3 = await provider.handlePreInvocation({
      conversationId: 'conv-1',
      rootConversationId: 'conv-1',
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: 'after rewind',
    })
    const t3 = p3.injectSteps?.[0]?.systemMessage?.systemMessage || ''
    assert.ok(t3.includes('中文优先'), 'rewind should re-inject preferences')

    // Front endpoint failure degrades silently.
    daemon.state.frontStatus = 503
    const p4 = await provider.handlePreInvocation({
      conversationId: 'conv-1',
      rootConversationId: 'conv-1',
      invocationNum: 0,
      initialNumSteps: 5,
      lastUserInput: 'degraded',
    })
    assert.ok(p4 && typeof p4 === 'object')
  } finally {
    await daemon.close()
  }
})

await test('QA_RULE is verbatim-identical in evt_add and extraction prompts (zh & en)', () => {
  for (const lang of ['zh', 'en']) {
    const t = strings(lang)
    const rule = QA_RULE[lang]
    assert.ok(t.evtAdd(3).includes(rule), `${lang} evtAdd missing verbatim QA_RULE`)
    assert.ok(t.extractSystem.includes(rule), `${lang} extractSystem missing verbatim QA_RULE`)
    assert.ok(t.extractSystemWithCandidates.includes(rule), `${lang} extractSystemWithCandidates missing verbatim QA_RULE`)
  }
})

await test('SessionStore persists across instances and resolves rootConversationId', () => {
  const dir = makeTempDir()
  const storeA = new SessionStore(dir)
  storeA.update('root-1', (s) => { s.wrote = true; s.project = '小主机'; s.resetPrefetch = false })
  const storeB = new SessionStore(dir)
  const loaded = storeB.get('root-1')
  assert.equal(loaded.wrote, true)
  assert.equal(loaded.project, '小主机')
  assert.equal(loaded.resetPrefetch, false)
  assert.equal(tagSession('root-1', 'antigravity'), 'antigravity:root-1')
  assert.equal(tagSession('antigravity:root-1', 'antigravity'), 'antigravity:root-1')
  assert.equal(resolveSessionId({ _meta: { 'antigravity.google/root_conversation_id': 'r-123' } }), 'r-123')
  assert.equal(resolveSessionId({ rootConversationId: 'r-9', conversationId: 'sub-2' }), 'r-9')
})

await test('Net validates schema 16, identity, db_id, loopback-only, and bearer token', async () => {
  // Refuses non-loopback and 0.0.0.0
  const badNet = new Net({ baseUrl: 'http://0.0.0.0:9123' })
  assert.equal(await badNet.health(), null)
  assert.match(badNet.identityError, /loopback/)

  const remoteNet = new Net({ baseUrl: 'http://192.168.1.5:9123' })
  assert.equal(await remoteNet.health(), null)

  // Accepts schema 16 with token
  const daemon = await startMockDaemon({ schema: 16, token: 'secret-tok', dbId: 'abcd1234' })
  try {
    const net = new Net({ baseUrl: daemon.baseUrl, token: 'secret-tok', expectDbId: 'abcd1234' })
    const h = await net.health()
    assert.equal(h.status, 'ok')
    assert.equal(h.schema, 16)
    const p = await net.get('/api/mem/projects')
    assert.equal(p.projects.length, 3)

    // Wrong expectDbId fails identity check
    const wrongDb = new Net({ baseUrl: daemon.baseUrl, token: 'secret-tok', expectDbId: 'ffff0000' })
    assert.equal(await wrongDb.health(), null)
    assert.match(wrongDb.identityError, /expectDbId/)

    // Wrong service fails identity check
    const fakeSvc = await startMockDaemon({ service: 'other-service' })
    try {
      const other = new Net({ baseUrl: fakeSvc.baseUrl })
      assert.equal(await other.health(), null)
      assert.match(other.identityError, /eventmem-daemon/)
    } finally {
      await fakeSvc.close()
    }
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ 7 tools

await test('all 8 tools: validation, redaction, sticky, links, expand, recall, neighbors, proj, forget, front_update', async () => {
  const daemon = await startMockDaemon()
  const dir = makeTempDir()
  try {
    const provider = createProvider({ baseUrl: daemon.baseUrl, stateDir: dir })
    assert.deepEqual(provider.tools.list.map((t) => t.name), TOOL_NAMES)
    assert.equal(provider.tools.list.length, 8)

    // proj_list
    const plist = await provider.tools.byName.get('proj_list').execute({}, { sessionId: 's1' })
    assert.equal(plist.count, 3)

    // evt_add validation: unknown project & archived project rejected
    const badProj = await provider.tools.byName.get('evt_add').execute(
      { events: [{ kind: '结果', text: 'x', project: '不存在' }] },
      { sessionId: 's1' },
    )
    assert.ok(badProj.error)

    const archProj = await provider.tools.byName.get('evt_add').execute(
      { events: [{ kind: '结果', text: 'x', project: '已归档' }] },
      { sessionId: 's1' },
    )
    assert.ok(archProj.error)

    // evt_add valid batch with secret redaction + batch link + user_cue
    assert.ok(provider.tools.byName.get('evt_add').inputSchema.properties.events.items.properties.user_cue)
    const addRes = await provider.tools.byName.get('evt_add').execute({
      events: [
        { kind: '决定', text: '采用 SQLite，token=supersecret123', user_cue: '  用什么  存储 ', project: 'eventmem' },
        {
          kind: '结果',
          text: '完成适配器联调',
          artifact: 'Authorization: Bearer abcdefghijklmno',
          artifact_kind: '日志',
          links: [{ rel: '因为', index: 1, conf: 0.9 }],
        },
      ],
    }, { sessionId: 's1' })
    assert.equal(addRes.ok, true)
    assert.equal(addRes.count, 2)
    assert.equal(addRes.session_project, 'eventmem')
    assert.equal(addRes.edge_errors, undefined)
    assert.equal(provider.store.get('s1').wrote, true)
    assert.equal(daemon.state.sessionProjects.get('antigravity:s1'), 'eventmem')
    assert.equal(daemon.state.linkRequests.length, 1)
    assert.equal(daemon.state.linkRequests[0].rel, '因为')
    assert.equal(daemon.state.linkRequests[0].src, addRes.events[1].id)
    assert.equal(daemon.state.linkRequests[0].dst, addRes.events[0].id)

    // Redacted before leaving client
    assert.doesNotMatch(daemon.state.eventRequests[0].text, /supersecret123/)
    assert.doesNotMatch(daemon.state.eventRequests[1].artifact, /abcdefghijklmno/)
    assert.equal(daemon.state.eventRequests[0].agent, 'antigravity')
    assert.equal(daemon.state.eventRequests[0].user_cue, '用什么 存储')
    assert.equal(daemon.state.eventRequests[0].session, 'antigravity:s1')

    // Inherited sticky project for event 2
    assert.equal(addRes.events[1].project, 'eventmem')

    // expand (200 & 404)
    const exp = await provider.tools.byName.get('expand').execute({ event_id: addRes.events[0].id })
    assert.equal(exp.agent, 'antigravity')
    const expMiss = await provider.tools.byName.get('expand').execute({ event_id: 999999 })
    assert.ok(expMiss.error)

    // mem_neighbors validation & depth clamp
    const nbBad = await provider.tools.byName.get('mem_neighbors').execute({ event_id: addRes.events[0].id, rels: ['坏关系'] })
    assert.ok(nbBad.error)
    const nb = await provider.tools.byName.get('mem_neighbors').execute({ event_id: addRes.events[0].id, depth: 9 })
    assert.match(nb.context, /depth=3/)

    // mem_recall dedupe & explicit reset
    const r1 = await provider.tools.byName.get('mem_recall').execute({ query: '适配器' }, { sessionId: 's1' })
    assert.match(r1.block, new RegExp(`#${addRes.events[0].id} eventmem`))
    const r2 = await provider.tools.byName.get('mem_recall').execute({ query: '适配器' }, { sessionId: 's1' })
    assert.match(r2.block, new RegExp(`#${addRes.events[0].id} 同上文`))
    const r3 = await provider.tools.byName.get('mem_recall').execute({ query: '适配器', reset: true }, { sessionId: 's1' })
    assert.match(r3.block, new RegExp(`#${addRes.events[0].id} eventmem`))

    // explicit unfiled clears sticky
    await provider.tools.byName.get('evt_add').execute(
      { events: [{ kind: '结果', text: '临时杂事', project: 'unfiled' }] },
      { sessionId: 's1' },
    )
    assert.equal(daemon.state.sessionProjects.has('antigravity:s1'), false)

    // proj_add validation + creates sticky
    const badName = await provider.tools.byName.get('proj_add').execute({ name: 'unfiled' }, { sessionId: 's1' })
    assert.ok(badName.error)
    const newProj = await provider.tools.byName.get('proj_add').execute({ name: '新项目' }, { sessionId: 's1' })
    assert.equal(newProj.ok, true)
    assert.equal(daemon.state.sessionProjects.get('antigravity:s1'), '新项目')

    // evt_forget checks existence first
    const fgMiss = await provider.tools.byName.get('evt_forget').execute({ event_id: 888888 })
    assert.ok(fgMiss.error)
    const fgOk = await provider.tools.byName.get('evt_forget').execute({ event_id: addRes.events[0].id })
    assert.equal(fgOk.ok, true)
    assert.equal(daemon.state.events.has(addRes.events[0].id), false)

    // front_update: read, CAS write, 409 conflict (no retry), 400 over-budget, redaction, subagent block
    const front = provider.tools.byName.get('front_update')
    const prefRead = await front.execute({ target: 'user-preferences' }, { sessionId: 's1' })
    assert.equal(prefRead.text, '# 偏好\n- 简洁')
    assert.equal(prefRead.limit_chars, 3000)

    const prefWrite = await front.execute(
      { target: 'user-preferences', content: '# 偏好\n- 简洁\n- token=supersecret123', expected: prefRead.text },
      { sessionId: 's1' },
    )
    assert.equal(prefWrite.ok, true)
    assert.doesNotMatch(daemon.state.frontPrefs.text, /supersecret123/)

    const stale = await front.execute(
      { target: 'user-preferences', content: 'stale overwrite', expected: prefRead.text },
      { sessionId: 's1' },
    )
    assert.equal(stale.error, 'conflict')
    assert.equal(stale.current, daemon.state.frontPrefs.text)

    const tooLong = await front.execute(
      { target: 'user-preferences', content: 'x'.repeat(3005), expected: daemon.state.frontPrefs.text },
      { sessionId: 's1' },
    )
    assert.equal(tooLong.chars, 3005)
    assert.equal(tooLong.limit_chars, 3000)

    const subWrite = await front.execute(
      { target: 'project-context', project: 'eventmem', content: 'child write', expected: '# ctx' },
      { sessionId: 's1', isSubagent: true },
    )
    assert.ok(subWrite.error)
    assert.equal(daemon.state.frontProjectWrites.length, 0)

    const projWrite = await front.execute(
      { target: 'project-context', project: 'eventmem', content: '# updated ctx' },
      { sessionId: 's1' },
    )
    assert.equal(projWrite.ok, true)
    assert.equal(daemon.state.frontProject.context, '# updated ctx')
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ PreInvocation

await test('PreInvocation: once per turn, verbatim block + hint, dedupe, compaction & rewind reset', async () => {
  const daemon = await startMockDaemon({ projectContext: '[eventmem] 当前项目：eventmem' })
  const dir = makeTempDir()
  const txPath = join(dir, 'transcript.jsonl')
  writeFileSync(txPath, [
    JSON.stringify({ step_index: '0', type: 'USER_INPUT', content: '<USER_REQUEST>查一下适配器</USER_REQUEST>' }),
    JSON.stringify({ step_index: '1', type: 'PLANNER_RESPONSE', content: '正在查看。' }),
  ].join('\n') + '\n')

  try {
    const provider = createProvider({ baseUrl: daemon.baseUrl, stateDir: dir })
    await provider.tools.byName.get('evt_add').execute(
      { events: [{ kind: '结果', text: '适配器已完成首版', project: 'eventmem' }] },
      { sessionId: 'conv-a' },
    )
    const id = daemon.state.eventRequests[0].id || 100

    // Turn 1: invocationNum 0 triggers recall with reset=true
    const p1 = await provider.handlePreInvocation({
      conversationId: 'conv-a',
      rootConversationId: 'conv-a',
      invocationNum: 0,
      initialNumSteps: 2,
      transcriptPath: txPath,
      lastUserInput: '<USER_REQUEST>适配器怎么样了</USER_REQUEST>',
    })
    const injected1 = p1.injectSteps[0].systemMessage.systemMessage
    assert.ok(injected1.includes('[eventmem] 当前项目：eventmem'))
    assert.ok(injected1.includes('[eventmem] 需要原文用 expand(#id)'))
    assert.ok(injected1.includes('适配器已完成首版'))
    assert.ok(injected1.endsWith('[eventmem] 可用项目：小主机 / eventmem'))
    assert.equal(daemon.state.recallRequests.at(-1).reset, true)

    // Follow-up invocation inside same turn is skipped
    const p1Follow = await provider.handlePreInvocation({
      conversationId: 'conv-a',
      rootConversationId: 'conv-a',
      invocationNum: 1,
      initialNumSteps: 4,
      transcriptPath: txPath,
      lastUserInput: '适配器怎么样了',
    })
    assert.deepEqual(p1Follow, {})

    // Turn 2: same session -> reset=false -> `#id 同上文` pointer
    const p2 = await provider.handlePreInvocation({
      conversationId: 'conv-a',
      rootConversationId: 'conv-a',
      invocationNum: 0,
      initialNumSteps: 6,
      transcriptPath: txPath,
      lastUserInput: '再说一次',
    })
    assert.equal(daemon.state.recallRequests.at(-1).reset, false)
    assert.match(p2.injectSteps[0].systemMessage.systemMessage, new RegExp(`#${id} 同上文`))

    // Compaction in transcript -> triggers reset=true
    writeFileSync(txPath, [
      JSON.stringify({ step_index: '0', type: 'USER_INPUT', content: '<USER_REQUEST>查一下</USER_REQUEST>' }),
      JSON.stringify({ step_index: '7', type: 'COMPACTION', content: 'summary' }),
    ].join('\n') + '\n')
    const p3 = await provider.handlePreInvocation({
      conversationId: 'conv-a',
      rootConversationId: 'conv-a',
      invocationNum: 0,
      initialNumSteps: 8,
      transcriptPath: txPath,
      lastUserInput: '压缩后继续',
    })
    assert.equal(daemon.state.recallRequests.at(-1).reset, true)
    assert.ok(p3.injectSteps[0].systemMessage.systemMessage.includes('适配器已完成首版'))

    // Rewind (initialNumSteps drops) -> triggers reset=true
    const p4 = await provider.handlePreInvocation({
      conversationId: 'conv-a',
      rootConversationId: 'conv-a',
      invocationNum: 0,
      initialNumSteps: 3,
      transcriptPath: txPath,
      lastUserInput: '撤销后重试',
    })
    assert.equal(daemon.state.recallRequests.at(-1).reset, true)
    assert.ok(p4.injectSteps[0].systemMessage.systemMessage.includes('适配器已完成首版'))

    // Subagent payload is skipped
    const subOut = await provider.handlePreInvocation({
      conversationId: 'sub-child',
      rootConversationId: 'conv-a',
      invocationNum: 0,
      initialNumSteps: 1,
      lastUserInput: 'child prompt',
    })
    assert.deepEqual(subOut, {})
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ PostToolUse

await test('PostToolUse appends reminder via overwriteResult or falls back to pendingReminder', async () => {
  const dir = makeTempDir()
  const provider = createProvider({ stateDir: dir })

  assert.equal(isStateChanging('write_file', { Path: '/tmp/a' }), true)
  assert.equal(isStateChanging('edit_file', { Path: '/tmp/a' }), true)
  assert.equal(isStateChanging('run_command', { CommandLine: 'npm install foo' }), true)
  assert.equal(isStateChanging('run_command', { CommandLine: 'echo hi > out.txt' }), true)
  assert.equal(isStateChanging('run_command', { CommandLine: 'ls -la' }), false)
  assert.equal(isStateChanging('run_command', { CommandLine: 'ls -la 2>/dev/null' }), false)
  assert.equal(isStateChanging('run_command', { CommandLine: 'cat foo 2>&1' }), false)
  assert.equal(isStateChanging('run_command', { CommandLine: 'git status' }), false)
  assert.equal(isStateChanging('read_file', { Path: '/tmp/a' }), false)
  assert.equal(isStateChanging('evt_add', { events: [] }), false)
  assert.equal(isStateChanging('call_mcp_tool', { ToolName: 'evt_add' }), false)

  // Modern host provides `result`
  const r1 = provider.handlePostToolUse({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    toolCall: { name: 'edit_file', args: { Path: '/a.js' } },
    result: 'Edited file.',
  })
  assert.ok(r1.overwriteResult.startsWith('Edited file.\n\n'))
  assert.ok(r1.overwriteResult.includes('evt_add'))

  // Error or read-only returns {}
  assert.deepEqual(provider.handlePostToolUse({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    toolCall: { name: 'edit_file', args: { Path: '/a.js' } },
    error: 'permission denied',
    result: 'failed',
  }), {})
  assert.deepEqual(provider.handlePostToolUse({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    toolCall: { name: 'run_command', args: { CommandLine: 'git status' } },
    result: 'clean',
  }), {})

  // Older host omits `result`: must NOT emit overwriteResult; uses pendingReminder instead
  const rLegacy = provider.handlePostToolUse({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    toolCall: { name: 'write_file', args: { Path: '/b.js' } },
  })
  assert.deepEqual(rLegacy, {})
  assert.equal(provider.store.get('s-mw').pendingReminder, true)
  const injected = await provider.handlePreInvocation({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    invocationNum: 1,
  })
  assert.ok(injected.injectSteps[0].systemMessage.systemMessage.includes('evt_add'))
  assert.equal(provider.store.get('s-mw').pendingReminder, false)

  // Already wrote -> no reminder
  provider.store.update('s-mw', (s) => { s.wrote = true })
  assert.deepEqual(provider.handlePostToolUse({
    conversationId: 's-mw',
    rootConversationId: 's-mw',
    toolCall: { name: 'write_file', args: { Path: '/c.js' } },
    result: 'ok',
  }), {})
})

// ------------------------------------------------------------------ transcript & Stop extraction

await test('transcript unwraps USER_REQUEST, skips thinking, and Stop extracts or logs failure with zero fallback events', async () => {
  const dir = makeTempDir()
  const txPath = join(dir, 'transcript.jsonl')
  writeFileSync(txPath, [
    JSON.stringify({
      step_index: '10',
      type: 'USER_INPUT',
      content: '<USER_REQUEST>\n为什么 SSH 隧道要绑 127.0.0.1？\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nlocal time\n</ADDITIONAL_METADATA>',
    }),
    JSON.stringify({
      step_index: '11',
      type: 'PLANNER_RESPONSE',
      thinking: 'internal secret thought',
      content: '因为管理面和数据面共用 9123 端口，且无 TLS/token。',
    }),
  ].join('\n') + '\n')

  assert.equal(unwrapUserRequest('<USER_REQUEST> hi </USER_REQUEST>'), 'hi')
  const info = inspectTranscript(txPath)
  assert.equal(info.maxStepIndex, 11)
  assert.equal(info.compactionCount, 0)
  const turn = extractLastTurn(txPath)
  assert.equal(turn.userStepIndex, 10)
  assert.equal(turn.question, '为什么 SSH 隧道要绑 127.0.0.1？')
  assert.doesNotMatch(turn.answer, /internal secret thought/)
  assert.match(turn.answer, /管理面和数据面/)
  assert.equal(isTrivial('好的'), true)
  assert.equal(isTrivial('/compact'), true)
  assert.equal(isTrivial('为什么绑定回环地址'), false)
  assert.equal(parseEvents('```json\n{"events":[{"kind":"教训","text":"不要绑 0.0.0.0"}]}\n```').length, 1)
  assert.equal(parseEvents('not json'), null)

  const daemon = await startMockDaemon()
  try {
    // 1. Successful extraction writes events and routes sticky project
    const okProvider = createProvider(
      { baseUrl: daemon.baseUrl, stateDir: join(dir, 'ok'), extractSync: true },
      {
        auxCaller: async () => ({
          text: '{"project":"eventmem","events":[{"kind":"教训","text":"daemon 管理面和数据面共用 9123，必须只绑回环走 SSH 隧道"}]}',
          finish: 'stop',
        }),
      },
    )
    await okProvider.handleStop({
      conversationId: 's-ext',
      rootConversationId: 's-ext',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      continuationActive: false,
      transcriptPath: txPath,
    })
    assert.equal(daemon.state.eventRequests.length, 1)
    assert.equal(daemon.state.eventRequests[0].project, 'eventmem')
    assert.equal(daemon.state.eventRequests[0].agent, 'antigravity')
    assert.equal(daemon.state.eventRequests[0].session, 'antigravity:s-ext')
    assert.equal(daemon.state.sessionProjects.get('antigravity:s-ext'), 'eventmem')
    assert.equal(daemon.state.rankRequests.length, 1)

    // Duplicate Stop on same step is skipped
    await okProvider.handleStop({
      conversationId: 's-ext',
      rootConversationId: 's-ext',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      transcriptPath: txPath,
    })
    assert.equal(daemon.state.eventRequests.length, 1)

    // 2. Aux failure logs ONE local warning and writes ZERO fallback events
    const failDir = join(dir, 'fail')
    const failProvider = createProvider(
      { baseUrl: daemon.baseUrl, stateDir: failDir, extractSync: true },
      {
        auxCaller: async () => { throw new ExtractError('call_failed', 'boom timeout') },
      },
    )
    await failProvider.handleStop({
      conversationId: 's-fail',
      rootConversationId: 's-fail',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      transcriptPath: txPath,
    })
    assert.equal(daemon.state.eventRequests.length, 1)
    const failLog = readFileSync(join(failDir, 'eventmem.log'), 'utf8')
    assert.match(failLog, /turn-end extraction failed \(call_failed\)/)

    // 3. Unparsable JSON logs warning and writes ZERO fallback events
    const badDir = join(dir, 'badjson')
    const badProvider = createProvider(
      { baseUrl: daemon.baseUrl, stateDir: badDir, extractSync: true },
      {
        auxCaller: async () => ({ text: 'sorry I cannot format JSON', finish: 'stop' }),
      },
    )
    await badProvider.handleStop({
      conversationId: 's-bad',
      rootConversationId: 's-bad',
      terminationReason: 'NO_TOOL_CALL',
      fullyIdle: true,
      transcriptPath: txPath,
    })
    assert.equal(daemon.state.eventRequests.length, 1)
    const badLog = readFileSync(join(badDir, 'eventmem.log'), 'utf8')
    assert.match(badLog, /turn-end extraction failed \(unparsable\)/)
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ MCP stdio E2E

await test('MCP stdio server handles initialize, tools/list, and tools/call with root_conversation_id', async () => {
  const daemon = await startMockDaemon()
  const dir = makeTempDir()
  try {
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'evt_add',
          arguments: { events: [{ kind: '结果', text: 'MCP 端到端写入成功', project: 'eventmem' }] },
          _meta: { 'antigravity.google/root_conversation_id': 'mcp-root-42' },
        },
      },
    ]
    const res = await runCommand(process.execPath, [MCP_SERVER], {
      stdin: requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
      env: {
        EVENTMEM_ANTIGRAVITY_BASE_URL: daemon.baseUrl,
        EVENTMEM_ANTIGRAVITY_STATE_DIR: dir,
      },
    })
    assert.equal(res.code, 0, res.stderr)
    const lines = res.stdout.trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines.length, 3)
    assert.equal(lines[0].result.serverInfo.name, 'eventmem-antigravity')
    assert.deepEqual(lines[0].result.capabilities.resources, {})
    const listed = lines[1].result.tools
    assert.equal(listed.length, 10)
    for (const tool of listed.slice(0, 8)) {
      assert.equal(tool._meta['antigravity/alwaysLoad'], true)
    }
    const openConsole = listed.find((t) => t.name === 'open_console')
    const daemonApi = listed.find((t) => t.name === 'daemon_api')
    assert.equal(openConsole._meta.ui.resourceUri, CONSOLE_URI)
    const epTypes = openConsole._meta['com.google.antigravity/ui'].entrypoints.map((e) => e.type)
    assert.deepEqual(epTypes, ['global', 'aux_pane'])
    assert.deepEqual(daemonApi._meta.ui.visibility, ['app'])
    const callOut = JSON.parse(lines[2].result.content[0].text)
    assert.equal(callOut.ok, true)
    assert.equal(daemon.state.eventRequests[0].agent, 'antigravity')
    assert.equal(daemon.state.eventRequests[0].session, 'antigravity:mcp-root-42')

    // Hook subprocess sees `wrote === true` persisted by MCP server
    const hookStore = new SessionStore(dir)
    assert.equal(hookStore.get('mcp-root-42').wrote, true)
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ Console MCP App

await test('console allowlist, HTML inlining, offline fallback, and MCP App RPCs', async () => {
  assert.equal(isAllowedRoute('GET', 'health'), true)
  assert.equal(isAllowedRoute('GET', 'i18n'), true)
  assert.equal(isAllowedRoute('GET', 'mem/graph'), true)
  assert.equal(isAllowedRoute('GET', 'dream/status'), true)
  assert.equal(isAllowedRoute('POST', 'recalibrate/preview'), true)
  assert.equal(isAllowedRoute('POST', 'mem/events/42/forget'), true)
  assert.equal(isAllowedRoute('GET', '../config'), false)
  assert.equal(isAllowedRoute('GET', 'mem//graph'), false)
  assert.equal(isAllowedRoute('POST', 'i18n'), false)
  assert.equal(isAllowedRoute('GET', 'unknown/route'), false)

  const daemon = await startMockDaemon()
  const dir = makeTempDir()
  try {
    const net = new Net({ baseUrl: daemon.baseUrl })
    const cfg = { baseUrl: daemon.baseUrl, timeoutMs: 3000 }

    const html = await buildConsoleHtml(net, cfg)
    assert.ok(html.includes('ui/initialize'))
    assert.ok(html.includes('ui/notifications/initialized'))
    assert.ok(html.includes('daemon_api'))
    assert.ok(html.includes('dsh-eventmem'))
    assert.ok(html.includes('ConsoleSpaces'))
    assert.ok(html.includes('ems-command'))
    assert.ok(html.includes('__EVENTMEM_MCP_BRIDGE__'))

    // Verify EVERY inline <script> block parses with zero SyntaxError!
    const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
    assert.ok(scriptMatches.length >= 5, `expected >= 5 inline scripts, got ${scriptMatches.length}`)
    for (let i = 0; i < scriptMatches.length; i += 1) {
      assert.doesNotThrow(() => new Function(scriptMatches[i][1]), `inline script #${i} has syntax error`)
    }

    // Exercise the serialized bridge script's parseApiUrl on an opaque origin (`null`)
    const fakeWindow = {
      location: { origin: 'null', href: 'about:blank' },
      parent: { postMessage() {} },
      addEventListener() {},
      fetch: async () => new Response('{}'),
    }
    new Function('window', 'document', scriptMatches[0][1])(fakeWindow, {
      documentElement: { setAttribute() {}, style: { setProperty() {} } },
      body: { setAttribute() {}, removeAttribute() {} },
    })
    assert.deepEqual(
      fakeWindow.__EVENTMEM_MCP_BRIDGE__.parseApiUrl('api/eventmem?path=mem%2Farchive'),
      { route: 'mem/archive', query: '' },
    )
    assert.deepEqual(
      fakeWindow.__EVENTMEM_MCP_BRIDGE__.parseApiUrl('api/eventmem?path=' + encodeURIComponent('dream/claims?status=pending')),
      { route: 'dream/claims', query: 'status=pending' },
    )
    assert.deepEqual(
      fakeWindow.__EVENTMEM_MCP_BRIDGE__.parseApiUrl('/api/health'),
      { route: 'health', query: '' },
    )

    // Local setup routes
    const setupRes = await forwardConsoleApi(net, cfg, { method: 'GET', route: 'setup' })
    assert.equal(setupRes.status, 200)
    assert.equal(setupRes.body.daemon.ok, true)
    assert.equal(setupRes.body.daemon.schema, 16)
    const testRes = await forwardConsoleApi(net, cfg, { method: 'POST', route: 'setup/test', body: { baseUrl: daemon.baseUrl } })
    assert.equal(testRes.status, 200)
    assert.equal(testRes.body.ok, true)
    const testBad = await forwardConsoleApi(net, cfg, { method: 'POST', route: 'setup/test', body: { baseUrl: 'http://0.0.0.0:9123' } })
    assert.equal(testBad.body.ok, false)

    const okRes = await forwardConsoleApi(net, cfg, { method: 'GET', route: 'i18n' })
    assert.equal(okRes.status, 200)
    assert.equal(okRes.ok, true)
    assert.equal(okRes.body.lang, 'zh')

    const denied = await forwardConsoleApi(net, cfg, { method: 'GET', route: '../config' })
    assert.equal(denied.status, 404)
    assert.equal(denied.ok, false)

    const badQuery = await forwardConsoleApi(net, cfg, { method: 'GET', route: 'dream/claims', query: 'a=1#frag' })
    assert.equal(badQuery.status, 400)

    // MCP stdio: resources/list, resources/read, open_console, daemon_api
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'resources/list' },
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: CONSOLE_URI } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'open_console', arguments: {} } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'daemon_api', arguments: { method: 'GET', route: 'health' } } },
    ]
    const res = await runCommand(process.execPath, [MCP_SERVER], {
      stdin: requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
      env: { EVENTMEM_ANTIGRAVITY_BASE_URL: daemon.baseUrl, EVENTMEM_ANTIGRAVITY_STATE_DIR: dir },
    })
    assert.equal(res.code, 0, res.stderr)
    const lines = res.stdout.trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines[0].result.resources[0].uri, CONSOLE_URI)
    assert.equal(lines[0].result.resources[0].mimeType, CONSOLE_MIME)
    assert.ok(lines[1].result.contents[0].text.includes('dsh-eventmem'))
    assert.equal(lines[2].result.structuredContent.ok, true)
    assert.equal(lines[3].result.structuredContent.status, 200)
    assert.equal(lines[3].result.structuredContent.body.service, 'eventmem-daemon')
  } finally {
    await daemon.close()
  }
})


await test('console localStorage persists via ui/storage and hydrates iframe bootstrap', async () => {
  const daemon = await startMockDaemon()
  const dir = makeTempDir()
  try {
    const net = new Net({ baseUrl: daemon.baseUrl })
    const cfg = { baseUrl: daemon.baseUrl, stateDir: dir, timeoutMs: 3000 }
    const storageFile = join(dir, 'console-storage.json')

    // Invalid ops/keys rejected with 400
    assert.equal((await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'noop' } })).status, 400)
    assert.equal((await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'set', key: '', value: 'x' } })).status, 400)
    assert.equal((await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'set', key: 'k'.repeat(129), value: 'x' } })).status, 400)

    // Persist onboarding completion flag
    const setRes = await forwardConsoleApi(net, cfg, {
      method: 'POST',
      route: 'ui/storage',
      body: { op: 'set', key: 'eventmem.onboarding.v1', value: 'done' },
    })
    assert.equal(setRes.status, 200)
    assert.deepEqual(setRes.body, { ok: true, persisted: true })
    assert.deepEqual(JSON.parse(readFileSync(storageFile, 'utf8')), { 'eventmem.onboarding.v1': 'done' })

    // buildConsoleHtml embeds persisted storage and overrides even a working dummy localStorage
    const html = await buildConsoleHtml(net, cfg)
    const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)]
    assert.ok(scriptMatches.length >= 5)
    for (let i = 0; i < scriptMatches.length; i += 1) {
      assert.doesNotThrow(() => new Function(scriptMatches[i][1]), `inline script #${i} has syntax error`)
    }

    const posted = []
    let messageHandler = null
    const dummyLocalStorage = {
      getItem: () => null,
      setItem() {},
      removeItem() {},
      clear() {},
      key: () => null,
      length: 0,
    }
    const fakeWindow = {
      location: { origin: 'null', href: 'about:blank' },
      localStorage: dummyLocalStorage,
      parent: {
        postMessage(msg) {
          posted.push(msg)
        },
      },
      addEventListener(type, fn) {
        if (type === 'message') messageHandler = fn
      },
      fetch: async () => new Response('{}'),
    }
    new Function('window', 'document', scriptMatches[0][1])(fakeWindow, {
      documentElement: { setAttribute() {}, style: { setProperty() {} } },
      body: { setAttribute() {}, removeAttribute() {} },
    })

    // Unconditionally overridden and hydrated from console-storage.json
    assert.notEqual(fakeWindow.localStorage, dummyLocalStorage)
    assert.equal(fakeWindow.localStorage.getItem('eventmem.onboarding.v1'), 'done')
    assert.equal(fakeWindow.localStorage.length, 1)

    // setItem updates synchronously and posts daemon_api ui/storage after ui/initialize resolves
    fakeWindow.localStorage.setItem('k2', 'v2')
    assert.equal(fakeWindow.localStorage.getItem('k2'), 'v2')
    const initMsg = posted.find((m) => m && m.method === 'ui/initialize')
    assert.ok(initMsg && typeof messageHandler === 'function')
    messageHandler({
      source: fakeWindow.parent,
      data: { jsonrpc: '2.0', id: initMsg.id, result: {} },
    })
    await new Promise((r) => setTimeout(r, 20))
    const storageRpc = posted.find(
      (m) => m && m.method === 'tools/call' && m.params?.name === 'daemon_api' && m.params?.arguments?.route === 'ui/storage',
    )
    assert.ok(storageRpc, 'expected daemon_api ui/storage RPC after setItem')
    assert.deepEqual(storageRpc.params.arguments.body, { op: 'set', key: 'k2', value: 'v2' })

    // remove and clear update console-storage.json
    const rmRes = await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'remove', key: 'eventmem.onboarding.v1' } })
    assert.equal(rmRes.status, 200)
    assert.deepEqual(JSON.parse(readFileSync(storageFile, 'utf8')), {})
    await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'set', key: 'temp', value: '1' } })
    const clrRes = await forwardConsoleApi(net, cfg, { method: 'POST', route: 'ui/storage', body: { op: 'clear' } })
    assert.equal(clrRes.status, 200)
    assert.deepEqual(JSON.parse(readFileSync(storageFile, 'utf8')), {})

    // MCP stdio round-trip: POST ui/storage -> resources/read embeds persisted key
    const requests = [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'daemon_api',
          arguments: { method: 'POST', route: 'ui/storage', body: { op: 'set', key: 'eventmem.onboarding.v1', value: 'done' } },
        },
      },
      { jsonrpc: '2.0', id: 2, method: 'resources/read', params: { uri: CONSOLE_URI } },
    ]
    const res = await runCommand(process.execPath, [MCP_SERVER], {
      stdin: requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
      env: { EVENTMEM_ANTIGRAVITY_BASE_URL: daemon.baseUrl, EVENTMEM_ANTIGRAVITY_STATE_DIR: dir },
    })
    assert.equal(res.code, 0, res.stderr)
    const lines = res.stdout.trim().split('\n').map((l) => JSON.parse(l))
    assert.equal(lines[0].result.structuredContent.status, 200)
    assert.ok(lines[1].result.contents[0].text.includes('"eventmem.onboarding.v1":"done"'))
  } finally {
    await daemon.close()
  }
})

// ------------------------------------------------------------------ Hook CLI + degradation

await test('hook.mjs short-circuits when INTERNAL=1 and degrades silently when tunnel is down', async () => {
  const dir = makeTempDir()
  const config = resolveConfig({}, { EVENTMEM_ANTIGRAVITY_STATE_DIR: dir })
  assert.equal(config.agent, 'antigravity')

  // Short-circuit
  const internal = await runCommand(process.execPath, [HOOK_SCRIPT], {
    stdin: JSON.stringify({ hookEventName: 'PreInvocation', conversationId: 'x', invocationNum: 0, lastUserInput: 'hi' }),
    env: { EVENTMEM_ANTIGRAVITY_INTERNAL: '1' },
  })
  assert.equal(internal.code, 0)
  assert.deepEqual(JSON.parse(internal.stdout), {})

  // Unreachable port (simulates stopped SSH tunnel)
  const dead = await runCommand(process.execPath, [HOOK_SCRIPT], {
    stdin: JSON.stringify({
      hookEventName: 'PreInvocation',
      conversationId: 'dead-1',
      rootConversationId: 'dead-1',
      invocationNum: 0,
      lastUserInput: '查一下记忆',
    }),
    env: {
      EVENTMEM_ANTIGRAVITY_BASE_URL: 'http://127.0.0.1:1',
      EVENTMEM_ANTIGRAVITY_STATE_DIR: dir,
      EVENTMEM_ANTIGRAVITY_RECALL_TIMEOUT_MS: '300',
    },
  })
  assert.equal(dead.code, 0)
  assert.deepEqual(JSON.parse(dead.stdout), {})

  // Tool call returns structured error instead of throwing
  const deadProvider = createProvider({
    baseUrl: 'http://127.0.0.1:1',
    stateDir: dir,
    timeoutMs: 300,
    recallTimeoutMs: 300,
  })
  const recallRes = await deadProvider.tools.byName.get('mem_recall').execute({ query: 'hi' }, { sessionId: 'dead-1' })
  assert.ok(recallRes.error)
  assert.match(recallRes.error, /eventmem 不可用/)
})

await test('v0.7.0 high: prefetch=false resets wrote, query allows parens, setup reloads token', async () => {
  const dir = makeTempDir()
  // 1) prefetch=false still resets wrote on new turn
  const p = createProvider({ baseUrl: 'http://127.0.0.1:9', stateDir: dir, prefetch: false })
  p.store.update('s-np', (s) => { s.wrote = true; s.pendingReminder = true })
  await p.handlePreInvocation({ conversationId: 's-np', rootConversationId: 's-np', invocationNum: 0, lastUserInput: 'hi' })
  const after = p.store.get('s-np')
  assert.equal(after.wrote, false)
  assert.equal(after.pendingReminder, false)
  assert.equal(after.turnSeq, 1)

  // 2) cleanQuery accepts unescaped encodeURIComponent characters ()!'*
  assert.equal(cleanQuery('project=App%20(v2)'), 'project=App%20(v2)')

  // 3) Net.reloadToken updates token in place
  const tokenFile = join(dir, 'daemon.token')
  writeFileSync(tokenFile, 'tok-fresh\n', 'utf8')
  const net = new Net({ baseUrl: 'http://127.0.0.1:9' })
  assert.equal(net.token, '')
  net.reloadToken(tokenFile)
  assert.equal(net.token, 'tok-fresh')
})

await test('v0.7.1 Medium-11/12/13: subagent proj_add, transcript_full filter, spawn rollback', async () => {
  const dir = makeTempDir('ag-v071-')
  // Medium-11: subagent calling proj_add must not overwrite parent sticky project
  const savedSticky = new Map([['parent-s', 'ParentProj']])
  const stickyStore = {
    async save(s, n) { savedSticky.set(s, n) },
    async get(s) { return savedSticky.get(s) },
  }
  const { createTools } = await import('../adapters/antigravity/lib/tools.mjs')
  const tools = createTools({
    cfg: { timeoutMs: 2000 },
    net: { post: async () => ({ project: { id: 7, name: 'SubProj', existed: false } }) },
    projects: { invalidate() {} },
    sticky: stickyStore,
    t: strings('zh'),
  })
  const projAdd = tools.byName.get('proj_add')
  const subOut = await projAdd.execute({ name: 'SubProj' }, { sessionId: 'parent-s', isSubagent: true })
  assert.equal(subOut.ok, true)
  assert.equal(subOut.session_project, undefined)
  assert.equal(await stickyStore.get('parent-s'), 'ParentProj')

  // v0.7.1 Medium-3: subagent calling evt_add must not overwrite or clear parent sticky project
  const evtTools = createTools({
    cfg: { timeoutMs: 2000 },
    net: {
      get: async () => ({ projects: [{ id: 1, name: 'ParentProj' }, { id: 2, name: 'OtherProj' }] }),
      post: async () => ({ id: 99, ts: 1700000000 }),
    },
    projects: {
      async list() { return [{ id: 1, name: 'ParentProj' }, { id: 2, name: 'OtherProj' }] },
      invalidate() {},
    },
    sticky: stickyStore,
    store: {
      get() { return { project: 'ParentProj' } },
      update() { throw new Error('subagent must not mutate parent store') },
    },
    t: strings('zh'),
  })
  const evtAdd = evtTools.byName.get('evt_add')
  await evtAdd.execute({ events: [{ kind: '结果', text: 'subagent note', project: 'OtherProj' }] }, { sessionId: 'parent-s', isSubagent: true })
  assert.equal(await stickyStore.get('parent-s'), 'ParentProj')
  await evtAdd.execute({ events: [{ kind: '结果', text: 'subagent unfiled', project: 'unfiled' }] }, { sessionId: 'parent-s', isSubagent: true })
  assert.equal(await stickyStore.get('parent-s'), 'ParentProj')

  // Medium-12: transcript_full.jsonl only fills PLANNER_RESPONSE entries with step_index >= 0
  const trDir = join(dir, 'tr')
  mkdirSync(trDir, { recursive: true })
  const compactPath = join(trDir, 'transcript.jsonl')
  const fullPath = join(trDir, 'transcript_full.jsonl')
  writeFileSync(compactPath, [
    JSON.stringify({ type: 'USER_INPUT', step_index: 0, content: '<USER_REQUEST>question</USER_REQUEST>' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'compact-answer', truncated_fields: ['content'] }),
  ].join('\n') + '\n', 'utf8')
  writeFileSync(fullPath, [
    JSON.stringify({ type: 'USER_INPUT', content: 'MUST_NOT_LEAK_USER_TEXT' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'NO_STEP_INDEX' }),
  ].join('\n') + '\n', 'utf8')
  const extracted = extractLastTurn(compactPath, '')
  assert.equal(extracted.answer, 'compact-answer')

  // Medium-13: synchronous spawn failure rolls back lastExtractedStep so turn can retry
  const trPath2 = join(dir, 'tr2.jsonl')
  writeFileSync(trPath2, [
    JSON.stringify({ type: 'USER_INPUT', step_index: 5, content: '<USER_REQUEST>fix the memory lock bug in store.py</USER_REQUEST>' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', step_index: 6, content: 'Patched advance_meta_ts atomically and verified tests pass.' }),
  ].join('\n') + '\n', 'utf8')
  const p = createProvider(
    { stateDir: join(dir, 'state'), extract: true, extractSync: false, baseUrl: 'http://127.0.0.1:9' },
    { spawnImpl: () => { throw new Error('spawn ENOENT') } },
  )
  await p.handleStop({
    conversationId: 's-rb',
    rootConversationId: 's-rb',
    transcriptPath: trPath2,
    terminationReason: 'NO_TOOL_CALL',
  })
  assert.notEqual(p.store.get('s-rb').lastExtractedStep, 5)
})

await test('v0.7.1 batch: job file excludes overrides & corrupt state file is not overwritten', async () => {
  const dir = makeTempDir('ag-v071-batch-')
  const stateDir = join(dir, 'state')
  const { SessionStore } = await import('../adapters/antigravity/lib/state.mjs')
  const store = new SessionStore(stateDir)
  store.update('s-corrupt', (s) => { s.turnSeq = 7; s.lastExtractedStep = 3 })
  const filePath = store._fileFor('s-corrupt')
  writeFileSync(filePath, '{corrupt json', 'utf8')
  const loadedSame = store.get('s-corrupt')
  assert.equal(loadedSame.turnSeq, 7)
  const freshStore = new SessionStore(stateDir)
  assert.equal(freshStore.get('s-corrupt').turnSeq, 0)
  freshStore.update('s-corrupt', (s) => { s.wrote = true })
  assert.equal(readFileSync(filePath, 'utf8'), '{corrupt json')

  let capturedFile = ''
  let capturedEnv = null
  const trPath = join(dir, 'tr.jsonl')
  writeFileSync(trPath, [
    JSON.stringify({ type: 'USER_INPUT', step_index: 1, content: '<USER_REQUEST>save the decision about sqlite locking</USER_REQUEST>' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', step_index: 2, content: 'Confirmed sqlite locking behavior and fixed the race.' }),
  ].join('\n') + '\n', 'utf8')
  const p = createProvider(
    { stateDir, extract: true, extractSync: false, baseUrl: 'http://127.0.0.1:9', token: 'secret-tok', auxApiKey: 'aux-secret' },
    {
      spawnImpl: (_cmd, args, opts) => {
        capturedFile = args[1]
        capturedEnv = opts.env
        return { unref() {}, on() {} }
      },
    },
  )
  await p.handleStop({
    conversationId: 's-job',
    rootConversationId: 's-job',
    transcriptPath: trPath,
    terminationReason: 'NO_TOOL_CALL',
  })
  assert.ok(capturedFile)
  const diskText = readFileSync(capturedFile, 'utf8')
  assert.equal(diskText.includes('secret-tok'), false)
  assert.equal(diskText.includes('aux-secret'), false)
  assert.ok(capturedEnv && capturedEnv.EVENTMEM_EXTRACT_OVERRIDES)
  assert.equal(p.store.get('s-job').lastExtractedStep, -1)
})

// Clean up temp dirs
for (const dir of tempDirs) {
  try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
}

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
