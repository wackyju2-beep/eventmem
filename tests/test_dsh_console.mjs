import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerConsole } from '../adapters/dsh/lib/console.js'

test('graph joins live and cached host titles by exact DSH session id', async () => {
  let handler
  const live = { id: 'live' }
  const services = {
    sessionQuery: { listSessions: async () => [{ header: { id: 'live' } }, { header: { id: 'cold' } }, { header: { id: 'other' } }] },
    sessions: { list: () => [live] },
    sessionProjections: { snapshot: (session, keys) => { assert.equal(session, live); assert.deepEqual(keys, ['title']); return { values: { title: 'Live title' } } } },
    sessionProjectionCache: { cachedSnapshot: (header) => ({ values: { title: `Cached ${header.id}` } }) },
  }
  const ctx = {
    get: name => services[name],
    inject: (_, fn) => fn({ effect: fn => fn(), connection: { fetch: { register: route => { handler = route.fetch } } } }),
  }
  const sessions = [{ id: 'dsh:live', count: 2 }, { id: 'dsh:cold', count: 1 }, { id: 'hermes:other', count: 3 }]
  registerConsole(ctx, {}, { request: async () => ({ sessions }) })
  const response = await handler(new Request('http://localhost/api/eventmem?path=mem/graph'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.sessions[0].title, 'Live title')
  assert.equal(body.sessions[1].title, 'Cached cold')
  assert.equal(body.sessions[2].title, undefined)
})

test('missing host metadata does not break graph retrieval', async () => {
  let handler
  const ctx = { get: () => undefined, inject: (_, fn) => fn({ effect: fn => fn(), connection: { fetch: { register: route => { handler = route.fetch } } } }) }
  registerConsole(ctx, {}, { request: async () => ({ sessions: [{ id: 'dsh:legacy' }] }) })
  const response = await handler(new Request('http://localhost/api/eventmem?path=mem/graph'))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).sessions[0].title, undefined)
})

test('setup route returns installHints when daemon is unreachable or health probe throws', async () => {
  let handler
  const ctx = { get: () => undefined, inject: (_, fn) => fn({ effect: fn => fn(), connection: { fetch: { register: route => { handler = route.fetch } } } }) }
  registerConsole(
    ctx,
    { mode: 'local', baseUrl: 'http://127.0.0.1:9123' },
    { health: async () => null, lastHealthError: 'connect ECONNREFUSED 127.0.0.1:9123' },
  )
  const response = await handler(new Request('http://localhost/api/eventmem?path=setup'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.daemon, null)
  assert.equal(body.installHints.windows, 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex')
  assert.equal(body.installHints.unix, 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh')
  assert.equal(body.installHints.consoleUrl, 'http://127.0.0.1:9123')

  registerConsole(
    ctx,
    { mode: 'local', baseUrl: 'http://127.0.0.1:9123' },
    { health: async () => { throw new Error('probe exploded') } },
  )
  const thrown = await handler(new Request('http://localhost/api/eventmem?path=setup'))
  assert.equal(thrown.status, 200)
  const thrownBody = await thrown.json()
  assert.equal(thrownBody.daemon, null)
  assert.match(thrownBody.error, /probe exploded/)
  assert.equal(thrownBody.installHints.consoleUrl, 'http://127.0.0.1:9123')
})

test('setup route returns consoleUrl and capability warnings when connected', async () => {
  let handler
  const ctx = { get: () => undefined, inject: (_, fn) => fn({ effect: fn => fn(), connection: { fetch: { register: route => { handler = route.fetch } } } }) }
  registerConsole(
    ctx,
    { mode: 'local', baseUrl: 'http://127.0.0.1:9123' },
    {
      health: async () => ({
        status: 'ok',
        service: 'eventmem-daemon',
        api: 1,
        schema: 12,
        instance_id: 'abcd1234',
        db_id: '0123456789abcdef',
        auth: 'none',
        capabilities: { embedding: false, decision: true },
      }),
    },
  )
  const response = await handler(new Request('http://localhost/api/eventmem?path=setup'))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.installHints, null)
  assert.equal(body.daemon.ok, true)
  assert.equal(body.daemon.consoleUrl, 'http://127.0.0.1:9123')
  const byId = Object.fromEntries(body.checks.map((item) => [item.id, item]))
  assert.equal(byId.embedding.state, 'warn')
  assert.equal(byId.decision.state, 'ok')
})

test('dreaming routes keep query strings, bodies, and deep-run timeouts', async () => {
  let handler
  const calls = []
  const ctx = {
    get: () => undefined,
    inject: (_, fn) => fn({ effect: fn => fn(), connection: { fetch: { register: route => { handler = route.fetch } } } }),
  }
  registerConsole(
    ctx,
    { mode: 'local', baseUrl: 'http://127.0.0.1:9123', timeoutMs: 15000 },
    { request: async (method, path, body, options) => { calls.push({ method, path, body, options }); return { ok: true } } },
  )

  const list = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims?status=pending&limit=20')))
  assert.equal(list.status, 200)
  assert.equal(calls.at(-1).method, 'GET')
  assert.equal(calls.at(-1).path, '/api/dream/claims?status=pending&limit=20')

  const confirm = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims/claim-1/confirm'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 2 }),
  }))
  assert.equal(confirm.status, 200)
  assert.equal(calls.at(-1).path, '/api/dream/claims/claim-1/confirm')
  assert.deepEqual(calls.at(-1).body, { version: 2 })
  assert.equal(calls.at(-1).options.timeoutMs, 20000)

  for (const route of ['dream/runs', 'dream/runs/7/resume', 'dream/runs/7/followup', 'dream/models', 'dream/probe']) {
    const run = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent(route), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) ,
    }))
    assert.equal(run.status, 200)
    assert.equal(calls.at(-1).path, '/api/' + route)
    assert.equal(calls.at(-1).options.timeoutMs, 180000)
  }

  const incremental = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/incremental'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}),
  }))
  assert.equal(incremental.status, 200)
  assert.equal(calls.at(-1).path, '/api/dream/incremental')
  assert.deepEqual(calls.at(-1).body, {})
  assert.equal(calls.at(-1).options.timeoutMs, 180000)

  const reject = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims/claim-1/reject'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 3 }),
  }))
  assert.equal(reject.status, 200)
  assert.equal(calls.at(-1).path, '/api/dream/claims/claim-1/reject')
  assert.deepEqual(calls.at(-1).body, { version: 3 })
  assert.equal(calls.at(-1).options.timeoutMs, 20000)

  const revise = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims/claim-1/revise'), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: 3, question: '更简洁一些' }),
  }))
  assert.equal(revise.status, 200)
  assert.equal(calls.at(-1).path, '/api/dream/claims/claim-1/revise')
  assert.deepEqual(calls.at(-1).body, { version: 3, question: '更简洁一些' })
  assert.equal(calls.at(-1).options.timeoutMs, 180000)

  for (const route of ['dream/claims/claim-2', 'dream/runs/7']) {
    const detail = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent(route)))
    assert.equal(detail.status, 200)
    assert.equal(calls.at(-1).path, '/api/' + route)
    assert.equal(calls.at(-1).options.timeoutMs, 20000)
  }

  const fragment = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims?x=1#bad')))
  assert.equal(fragment.status, 404)
  const unknown = await handler(new Request('http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims/x/delete')))
  assert.equal(unknown.status, 404)

  const runOnce = await handler(new Request('http://localhost/api/eventmem?path=run-once', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  }))
  assert.equal(runOnce.status, 200)
  const runOnceCall = calls.find((c) => c.path === '/api/run-once')
  assert.ok(runOnceCall, 'run-once must be forwarded')
  assert.equal(runOnceCall.options.timeoutMs, 180000)

  // Query strings with encodeURIComponent unescaped chars like ()!'* are accepted.
  const parens = await handler(new Request(
    'http://localhost/api/eventmem?path=' + encodeURIComponent('dream/claims?project=App%20(v2)'),
  ))
  assert.equal(parens.status, 200)
})
