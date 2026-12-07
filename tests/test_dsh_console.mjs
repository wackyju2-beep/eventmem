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
