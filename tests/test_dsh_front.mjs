// Isolated adapter integration: fake Cordis and real loopback HTTP daemon.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { apply, inject } from '../adapters/dsh/index.js'

let prompt = 'stable {{literal}} user preference'
let frontStatus = 200
let frontRequests = 0
let held = null
let recallBody
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = raw ? JSON.parse(raw) : null
  let response
  let status = 200
  if (req.url === '/api/health') response = { status: 'ok', service: 'eventmem-daemon', api: 1, schema: 12, db_id: '12345678', auth: 'none' }
  else if (req.url === '/api/mem/front/user') {
    frontRequests++
    if (held) await held
    status = frontStatus
    response = status === 200 ? { system_prompt: prompt } : { error: 'offline' }
  } else if (req.url === '/api/mem/projects') response = { projects: [] }
  else if (req.url === '/api/mem/recall') {
    recallBody = body
    response = { project_context: 'PROJECT DETAILS', block: 'RECALL', hint: 'HINT' }
  } else { status = 404; response = { error: 'not found' } }
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(response))
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const hooks = new Map()
let section
let disposed = false
const tools = new Map()
const ctx = {
  logger: { warn() {}, debug() {}, info() {} },
  on(name, fn) { const list = hooks.get(name) || []; list.push(fn); hooks.set(name, list); return () => {} },
  effect(fn) { return fn() }, inject() {}, get() {},
  systemPrompt: { section(s) { assert.equal(section, undefined); section = s; return () => { disposed = true } } },
  tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
}
const dispose = apply(ctx, { baseUrl: `http://127.0.0.1:${server.address().port}`, extract: false, reminder: false, logFile: '', recallTimeoutMs: 1000 })
const created = async (agent) => { for (const fn of hooks.get('agent/created') || []) await fn({ agent, source: 'startup' }) }
const emit = (event) => { for (const fn of hooks.get('session/event') || []) fn({ id: 's' }, event) }
const preStep = async (agent, decision, step = 1) => {
  let next = async () => decision
  for (const fn of [...(hooks.get('agent/pre-step') || [])].reverse()) { const previous = next; next = () => fn({ agent, step, signal: new AbortController().signal }, previous) }
  return next()
}
const until = async (f) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 5)) } throw new Error('timeout waiting for condition') }
try {
  assert.ok(inject.includes('systemPrompt'))
  const agent = { session: { id: 's' } }
  await created(agent)
  assert.equal(section.name, 'eventmem:user-preferences')
  assert.equal(section.interpolate, false)
  assert.equal(section.text(), prompt)
  const old = section.text()
  const result = await preStep(agent, { kind: 'enter', startsRequestSeries: true, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] }] })
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages.at(-1).role, 'user')
  assert.equal(result.messages.at(-1).content[0].text, 'PROJECT DETAILS\n\nRECALL\n\nHINT')
  assert.equal(recallBody.session, 'dsh:s')
  assert.equal(section.text(), old)
  // A failed refresh leaves the previous stable prefix intact; a later turn recovers.
  await until(() => frontRequests >= 2)
  frontStatus = 503
  const beforeFailure = frontRequests
  emit({ type: 'turn/end' })
  await until(() => frontRequests > beforeFailure)
  await new Promise(r => setTimeout(r, 30))
  assert.equal(section.text(), old)
  frontStatus = 200
  prompt = 'updated preference'
  emit({ type: 'turn/end' })
  await until(() => section.text() === prompt)
  // Creation awaits an in-flight refresh and concurrent creators share it.
  await new Promise(r => setTimeout(r, 30))
  let release
  held = new Promise(resolve => { release = resolve })
  prompt = 'fresh before first assembly'
  const countBefore = frontRequests
  let ready = false
  const first = created({ session: { id: 'new-1' } }).then(() => { ready = true })
  const second = created({ session: { id: 'new-2' } })
  await until(() => frontRequests > countBefore)
  assert.equal(ready, false)
  assert.equal(frontRequests, countBefore + 1)
  held = null
  release()
  await Promise.all([first, second])
  assert.equal(section.text(), prompt)
  await new Promise(r => setTimeout(r, 30))
  prompt = ''
  emit({ type: 'turn/end' })
  await until(() => section.text() === '')
  const rejected = { kind: 'reject' }
  assert.equal(await preStep(agent, rejected), rejected)
  // A wedged front endpoint must not indefinitely block agent creation.
  await new Promise(r => setTimeout(r, 30))
  held = new Promise(resolve => { release = resolve })
  const started = Date.now()
  await created({ session: { id: 'timeout' } })
  assert.ok(Date.now() - started < 2500, 'creation has bounded wait')
  held = null
  release()
  assert.equal(section.text(), '')
  console.log('PASS stable section, refresh/recovery/empty clear, recall, rejection and bounded creation')
} finally {
  dispose()
  assert.equal(disposed, true)
  await new Promise(resolve => server.close(resolve))
}
