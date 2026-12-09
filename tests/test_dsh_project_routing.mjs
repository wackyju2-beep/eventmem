// Focused tests for DSH adapter project routing: extract.js, text.js, tools.js, and index.js.
// Run: node tests/test_dsh_project_routing.mjs
import assert from 'node:assert/strict'
import { createServer } from 'node:http'

import { apply } from '../adapters/dsh/index.js'
import { resolveConfig } from '../adapters/dsh/lib/config.js'
import { extractEvents, parseEvents } from '../adapters/dsh/lib/extract.js'
import { strings } from '../adapters/dsh/lib/text.js'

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

function json(res, status, body) {
  const raw = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) })
  res.end(raw)
}

function makeStreamCtx(llmReply, seenCalls) {
  return {
    llm: {
      async *stream(req) {
        seenCalls.push(req)
        yield { type: 'text-delta', text: llmReply }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
}

// ------------------------------------------------------------------ parseEvents

await test('parseEvents handles old events-only JSON without adding project', () => {
  const out = parseEvents('{"events":[{"kind":"结果","text":"done"},{"kind":"变更","text":"updated"}]}')
  assert.deepEqual(out, [
    { kind: '结果', text: 'done' },
    { kind: '变更', text: 'updated' },
  ])
  assert.equal('project' in out[0], false)
})

await test('parseEvents applies top-level project and gives per-event project priority', () => {
  const raw = '```json\n' + JSON.stringify({
    project: 'alpha',
    events: [
      { kind: '结果', text: 'inherited' },
      { kind: '决定', text: 'overridden', project: 'beta' },
      { kind: '教训', text: 'explicit unfiled', project: 'unfiled' },
      { kind: '变更', text: 'explicit empty', project: '' },
      { kind: '尝试', text: 'explicit null', project: null },
    ],
  }) + '\n```'
  const out = parseEvents(raw, 5)
  assert.deepEqual(out, [
    { kind: '结果', text: 'inherited', project: 'alpha' },
    { kind: '决定', text: 'overridden', project: 'beta' },
    { kind: '教训', text: 'explicit unfiled', project: 'unfiled' },
    { kind: '变更', text: 'explicit empty' },
    { kind: '尝试', text: 'explicit null' },
  ])
})

// ------------------------------------------------------------------ extractEvents & text.js

await test('extractEvents omits candidate list when candidates are absent or empty', async () => {
  const cfg = resolveConfig({ auxProvider: 'mock', auxModel: 'mock-small' })
  for (const lang of ['zh', 'en']) {
    const t = strings(lang)
    for (const candidates of [undefined, [], [{ name: '  ', summary: 'ignored' }]]) {
      const seen = []
      const ctx = makeStreamCtx('{"events":[{"kind":"结果","text":"ok"}]}', seen)
      const events = await extractEvents({ ctx, agent: null, cfg, t, question: 'q1', answer: 'a1', candidates })
      assert.deepEqual(events, [{ kind: '结果', text: 'ok' }])
      assert.equal(seen.length, 1)
      assert.equal(seen[0].system, t.extractSystem)
      assert.equal(seen[0].messages[0].content[0].text, t.extractUser('q1', 'a1'))
    }
  }
})

await test('extractEvents appends candidate list and project rules only when candidates are nonempty', async () => {
  const cfg = resolveConfig({ auxProvider: 'mock', auxModel: 'mock-small' })
  const candidates = [
    { name: 'alpha', summary: 'long running backend refactor' },
    { name: 'beta', summary: '' },
  ]
  for (const lang of ['zh', 'en']) {
    const t = strings(lang)
    const seen = []
    const ctx = makeStreamCtx('{"project":"alpha","events":[{"kind":"结果","text":"ok"}]}', seen)
    const events = await extractEvents({ ctx, agent: null, cfg, t, question: 'q1', answer: 'a1', candidates })
    assert.deepEqual(events, [{ kind: '结果', text: 'ok', project: 'alpha' }])
    assert.equal(seen.length, 1)
    assert.notEqual(seen[0].system, t.extractSystem)
    assert.match(seen[0].system, /project/i)
    assert.match(seen[0].system, /unfiled/)
    const userText = seen[0].messages[0].content[0].text
    assert.match(userText, /alpha/)
    assert.match(userText, /long running backend refactor/)
    assert.match(userText, /beta/)
  }
})

await test('text.js tool descriptions explain unfiled for one-off daily/misc and multi-day/session criterion for proj_add', () => {
  for (const lang of ['zh', 'en']) {
    const t = strings(lang)
    assert.match(t.pProject, /unfiled/)
    assert.match(t.evtAdd(3), /unfiled/)
    assert.match(t.projAdd, /unfiled/)
    if (lang === 'en') {
      assert.match(t.pProject, /one-off|daily|misc/i)
      assert.match(t.projAdd, /multiple days|sessions/i)
      assert.match(t.projAdd, /one-off|daily|misc/i)
    } else {
      assert.match(t.pProject, /日常|一次性/)
      assert.match(t.projAdd, /跨多天|多轮会话/)
      assert.match(t.projAdd, /日常|一次性/)
    }
  }
})

// ------------------------------------------------------------------ host integration helper

async function withRoutingHost(fn, options = {}) {
  const calls = []
  const logs = []
  const waiters = new Set()
  const signal = () => { for (const check of waiters) check() }
  const waitUntil = (predicate) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiters.delete(check); reject(new Error('timed out waiting for extraction processing')) }, 5000)
    const check = () => {
      if (!predicate()) return
      clearTimeout(timer)
      waiters.delete(check)
      resolve()
    }
    waiters.add(check)
    check()
  })
  const hooks = new Map()
  const tools = new Map()
  const projectBySession = new Map(options.sessionProjects || [])
  const projectRows = options.projects || [
    { id: 1, name: 'alpha', status: 'active', event_count: 3 },
    { id: 2, name: 'beta', status: 'active', event_count: 2 },
    { id: 3, name: 'old-proj', status: 'archived', event_count: 5 },
  ]
  const llmRequests = []
  let nextLlmReply = options.llmReply || '{"events":[]}'
  let eventAttempt = 0
  let warm
  const warmed = new Promise((resolve) => { warm = resolve })

  const server = createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : null
    calls.push({ method: req.method, path: req.url, body })
    if (req.url === '/api/health') {
      return json(res, 200, {
        status: 'ok', service: 'eventmem-daemon', api: 1, schema: 12,
        instance_id: 'a'.repeat(32), db_id: '0123456789abcdef', auth: 'none',
      })
    }
    if (req.url === '/api/mem/front/user') return json(res, 200, { system_prompt: '' })
    if (req.url === '/api/mem/projects' && req.method === 'GET') {
      warm()
      return json(res, 200, { projects: projectRows })
    }
    if (req.url === '/api/mem/projects/rank' && req.method === 'POST') {
      if (typeof body?.query !== 'string' || !body.query.trim()) return json(res, 400, { error: 'query required' })
      if (options.failRank) return json(res, 500, { error: 'rank failed' })
      return json(res, 200, { projects: options.rankProjects || [] })
    }
    if (req.url === '/api/mem/session/project') {
      if ('project' in body) {
        projectBySession.set(body.session, body.project || '')
        signal()
      }
      return json(res, 200, { project: projectBySession.get(body.session) || '' })
    }
    if (req.url === '/api/mem/events') {
      eventAttempt += 1
      if (options.failEventAt === eventAttempt) return json(res, 500, { error: 'simulated write failure' })
      return json(res, 200, { id: 200 + eventAttempt })
    }
    return json(res, 404, { error: 'not found' })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = 'http://127.0.0.1:' + server.address().port
  const agents = new Map()
  const ctx = {
    logger: {
      warn(message) { logs.push(message); signal() },
      debug() {},
      info(message) { logs.push(message); signal() },
    },
    on(name, handler) {
      const list = hooks.get(name) || []
      list.push(handler)
      hooks.set(name, list)
      return () => {}
    },
    inject() {},
    effect(fn) { return fn() },
    get(name) { return name === 'agents' ? { list: () => [...agents.values()] } : undefined },
    systemPrompt: { section() { return () => {} } },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    llm: {
      async *stream(req) {
        llmRequests.push(req)
        yield { type: 'text-delta', text: nextLlmReply }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }

  const dispose = apply(ctx, {
    baseUrl, prefetch: false, extract: true, reminder: false,
    timeoutMs: 2000, logFile: '', lang: options.lang || 'en',
  })

  try {
    await warmed
    const emitTurn = async (sessionId, question, answer, { written = 1, failed = false, sticky = '' } = {}) => {
      const turn = 1
      const startLog = logs.length
      const timeline = [
        { type: 'turn/start', data: { turn } },
        { type: 'user/message', data: { message: { role: 'user', content: [{ type: 'text', text: question }] } } },
        { type: 'assistant/message', data: { role: 'assistant', content: [{ type: 'text', text: answer }] } },
      ]
      const agent = {
        session: {
          id: sessionId,
          seq: timeline.length,
          eventAt: (i) => timeline[i],
        },
        model: { current: () => ({ provider: 'mock', model: 'mock-small' }) },
      }
      agents.set(sessionId, agent)
      for (const fn of hooks.get('session/event') || []) fn({ id: sessionId }, { type: 'turn/start', data: { turn } })
      for (const fn of hooks.get('session/event') || []) fn({ id: sessionId }, { type: 'turn/end', data: { turn } })
      // Wait for client-side write acknowledgements, not just server receipt; sticky cases
      // additionally wait until the requested session-project write reaches the server.
      await waitUntil(() => {
        const current = logs.slice(startLog)
        const records = current.filter((line) => line.includes('turn-end recorded #') && line.includes(`(session ${sessionId})`)).length
        return records >= written
          && (!failed || current.some((line) => line.includes('turn-end write failed')))
          && (!sticky || projectBySession.get(`dsh:${sessionId}`) === sticky)
      })
    }
    const invoke = async (name, args, sessionId) => {
      const agent = { session: { id: sessionId } }
      return JSON.parse(await tools.get(name).execute(args, { agent }))
    }
    await fn({
      calls, llmRequests, projectBySession, emitTurn, invoke,
      setReply: (reply) => { nextLlmReply = reply },
    })
  } finally {
    dispose()
    await new Promise((resolve) => server.close(resolve))
  }
}

// ------------------------------------------------------------------ runExtraction tests

await test('runExtraction preserves prior behavior when activeProject is present (no rank, no sticky save)', async () => {
  await withRoutingHost(async ({ calls, llmRequests, emitTurn, setReply }) => {
    setReply('{"events":[{"kind":"结果","text":"kept sticky","project":"beta"}]}')
    await emitTurn('s-active', 'how did we configure nginx?', 'We set proxy_pass to 9123.')
    assert.equal(calls.filter((c) => c.path === '/api/mem/projects/rank').length, 0)
    assert.equal(llmRequests.length, 1)
    assert.doesNotMatch(llmRequests[0].messages[0].content[0].text, /Candidate projects/)
    const writes = calls.filter((c) => c.path === '/api/mem/events')
    assert.equal(writes.length, 1)
    assert.equal(writes[0].body.project, 'alpha')
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)
  }, {
    sessionProjects: [['dsh:s-active', 'alpha']],
    rankProjects: [{ name: 'beta', summary: 'should not be called' }],
  })
})

await test('runExtraction ranks with question/limit=5 and saves sticky when all written events share one valid project', async () => {
  await withRoutingHost(async ({ calls, llmRequests, projectBySession, emitTurn, setReply }) => {
    setReply(JSON.stringify({
      project: 'alpha',
      events: [
        { kind: '决定', text: 'chose sqlite wal mode' },
        { kind: '变更', text: 'enabled wal in store.py' },
      ],
    }))
    await emitTurn('s-pick', 'should we turn on WAL for alpha?', 'Yes, enabled WAL mode for alpha.', { written: 2, sticky: 'alpha' })
    const rankCalls = calls.filter((c) => c.path === '/api/mem/projects/rank')
    assert.equal(rankCalls.length, 1)
    assert.deepEqual(rankCalls[0].body, { query: 'should we turn on WAL for alpha?', limit: 5 })
    assert.match(llmRequests[0].messages[0].content[0].text, /alpha: core engine/)
    const writes = calls.filter((c) => c.path === '/api/mem/events')
    assert.deepEqual(writes.map((w) => w.body.project), ['alpha', 'alpha'])
    assert.equal(projectBySession.get('dsh:s-pick'), 'alpha')
    const stickySaves = calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body)
    assert.deepEqual(stickySaves.map((c) => c.body), [{ session: 'dsh:s-pick', project: 'alpha' }])
  }, {
    rankProjects: [{ name: 'alpha', summary: 'core engine' }, { name: 'beta', summary: 'ui' }],
  })
})

await test('runExtraction validates against active projects: unknown/archived/unfiled become unfiled and do not save sticky', async () => {
  await withRoutingHost(async ({ calls, projectBySession, emitTurn, setReply }) => {
    setReply(JSON.stringify({
      events: [
        { kind: '结果', text: 'invented project', project: 'phantom' },
        { kind: '教训', text: 'archived project', project: 'old-proj' },
        { kind: '变更', text: 'explicit unfiled', project: 'unfiled' },
      ],
    }))
    await emitTurn('s-invalid', 'check misc cleanup', 'Cleaned up temp files.', { written: 3 })
    const writes = calls.filter((c) => c.path === '/api/mem/events')
    assert.equal(writes.length, 3)
    assert.deepEqual(writes.map((w) => 'project' in w.body), [false, false, false])
    assert.equal(projectBySession.get('dsh:s-invalid') || '', '')
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)
  }, {
    rankProjects: [{ name: 'alpha', summary: 'core engine' }],
  })
})

await test('runExtraction does not save sticky when written events split across projects or include unfiled', async () => {
  await withRoutingHost(async ({ calls, projectBySession, emitTurn, setReply }) => {
    setReply(JSON.stringify({
      events: [
        { kind: '结果', text: 'one', project: 'alpha' },
        { kind: '变更', text: 'two', project: 'beta' },
      ],
    }))
    await emitTurn('s-split', 'touch both alpha and beta', 'Updated both.', { written: 2 })
    const writes = calls.filter((c) => c.path === '/api/mem/events')
    assert.deepEqual(writes.map((w) => w.body.project), ['alpha', 'beta'])
    assert.equal(projectBySession.get('dsh:s-split') || '', '')
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)

    setReply(JSON.stringify({
      events: [
        { kind: '结果', text: 'three', project: 'alpha' },
        { kind: '教训', text: 'four', project: 'unfiled' },
      ],
    }))
    await emitTurn('s-mixed-unfiled', 'one alpha and one misc', 'Done.', { written: 2 })
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)
  }, {
    rankProjects: [{ name: 'alpha', summary: 'core' }, { name: 'beta', summary: 'ui' }],
  })
})

await test('runExtraction saves sticky when partial write leaves all successfully written events in one valid project', async () => {
  await withRoutingHost(async ({ calls, projectBySession, emitTurn, setReply }) => {
    setReply(JSON.stringify({
      events: [
        { kind: '结果', text: 'first succeeds', project: 'alpha' },
        { kind: '变更', text: 'second fails', project: 'beta' },
      ],
    }))
    await emitTurn('s-partial-ext', 'two events where second fails', 'Attempted both.', { failed: true, sticky: 'alpha' })
    assert.equal(projectBySession.get('dsh:s-partial-ext'), 'alpha')
    const stickySaves = calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body)
    assert.deepEqual(stickySaves.map((c) => c.body), [{ session: 'dsh:s-partial-ext', project: 'alpha' }])
  }, {
    rankProjects: [{ name: 'alpha', summary: 'core' }, { name: 'beta', summary: 'ui' }],
    failEventAt: 2,
  })
})

await test('runExtraction silently falls back to no candidates when /api/mem/projects/rank fails', async () => {
  await withRoutingHost(async ({ calls, llmRequests, emitTurn, setReply }) => {
    setReply('{"events":[{"kind":"结果","text":"still extracted"}]}')
    await emitTurn('s-rank-fail', 'why did the cron stop?', 'Because systemd timer was disabled.')
    assert.equal(calls.filter((c) => c.path === '/api/mem/projects/rank').length, 1)
    assert.equal(llmRequests.length, 1)
    assert.doesNotMatch(llmRequests[0].messages[0].content[0].text, /Candidate projects/)
    const writes = calls.filter((c) => c.path === '/api/mem/events')
    assert.equal(writes.length, 1)
    assert.equal('project' in writes[0].body, false)
  }, {
    failRank: true,
  })
})

// ------------------------------------------------------------------ evt_add sticky clearing tests

await test('evt_add clears sticky when entire batch is explicitly unfiled (unfiled / empty / 未归类) and sticky was nonempty', async () => {
  for (const [idx, explicitVal] of ['unfiled', '', '未归类'].entries()) {
    const sid = `clear-${idx}`
    await withRoutingHost(async ({ calls, projectBySession, invoke }) => {
      const res = await invoke('evt_add', {
        events: [
          { kind: '结果', text: 'one-off question', project: explicitVal },
          { kind: '教训', text: 'another misc note', project: 'unfiled' },
        ],
      }, sid)
      assert.equal(res.ok, true, JSON.stringify(res))
      assert.equal(res.session_project, undefined)
      assert.deepEqual(res.events.map((e) => e.project), ['unfiled', 'unfiled'])
      const writes = calls.filter((c) => c.path === '/api/mem/events')
      assert.deepEqual(writes.map((w) => 'project' in w.body), [false, false])
      assert.equal(projectBySession.get(`dsh:${sid}`), '')
      const stickyWrites = calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body)
      assert.deepEqual(stickyWrites.map((c) => c.body), [{ session: `dsh:${sid}`, project: null }])

      // Next omitted project should NOT inherit the cleared sticky project.
      const next = await invoke('evt_add', { events: [{ kind: '结果', text: 'after clear' }] }, sid)
      assert.equal(next.ok, true)
      assert.equal('project' in calls.filter((c) => c.path === '/api/mem/events').at(-1).body, false)
    }, {
      sessionProjects: [[`dsh:${sid}`, 'alpha']],
    })
  }
})

await test('evt_add does not clear sticky on mixed batch or when prior sticky was already empty', async () => {
  await withRoutingHost(async ({ calls, projectBySession, invoke }) => {
    // Prior sticky is nonempty ('alpha'), batch mixes explicit unfiled and omitted project -> keeps 'alpha'.
    const mixed = await invoke('evt_add', {
      events: [
        { kind: '结果', text: 'explicit unfiled', project: '未归类' },
        { kind: '变更', text: 'omitted inherits' },
      ],
    }, 's-mixed')
    assert.equal(mixed.ok, true)
    assert.equal(projectBySession.get('dsh:s-mixed'), 'alpha')
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)

    // Prior sticky is already empty (''), batch is explicitly unfiled -> does not issue sticky write.
    const emptyPrior = await invoke('evt_add', {
      events: [{ kind: '结果', text: 'one-off', project: 'unfiled' }],
    }, 's-empty')
    assert.equal(emptyPrior.ok, true)
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)
  }, {
    sessionProjects: [['dsh:s-mixed', 'alpha']],
  })
})

await test('evt_add retains sticky when an explicit unfiled batch partially fails', async () => {
  await withRoutingHost(async ({ calls, projectBySession, invoke }) => {
    const result = await invoke('evt_add', {
      events: [
        { kind: '结果', text: 'first', project: 'unfiled' },
        { kind: '结果', text: 'second', project: '' },
      ],
    }, 's-failed-clear')
    assert.ok(result.error)
    assert.equal(result.written.length, 1)
    assert.equal(projectBySession.get('dsh:s-failed-clear'), 'alpha')
    assert.equal(calls.filter((c) => c.path === '/api/mem/session/project' && 'project' in c.body).length, 0)
  }, { sessionProjects: [['dsh:s-failed-clear', 'alpha']], failEventAt: 2 })
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
