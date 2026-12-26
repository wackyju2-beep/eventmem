// Isolated adapter integration: fake Cordis and real loopback HTTP daemon.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { apply, inject } from '../adapters/dsh/index.js'

let prompt = 'stable {{literal}} user preference'
let frontStatus = 200
let frontRequests = 0
let held = null
let recallBody
const projectRequests = []
const projectFiles = { project: 'demo', summary: 'Initial summary\r\n', context: '# Context\r\n', summary_ts: 10, context_ts: 11 }
const server = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = raw ? JSON.parse(raw) : null
  let response
  let status = 200
  if (req.url === '/api/health') response = { status: 'ok', service: 'eventmem-daemon', api: 1, schema: 12, db_id: '12345678', auth: 'none' }
  else if (req.url === '/api/mem/front/user') {
    frontRequests++
    if (held) await held.promise
    status = frontStatus
    response = status === 200 ? { system_prompt: prompt } : { error: 'offline' }
  } else if (req.url === '/api/mem/front/project') {
    projectRequests.push(body)
    if (body.project !== 'demo') { status = 404; response = { error: 'unknown project' } }
    else {
      const field = 'summary' in body ? 'summary' : 'context' in body ? 'context' : ''
      if (field && body[`expected_${field}`] !== projectFiles[field]) {
        status = 409
        response = { error: 'conflict', current: { ...projectFiles } }
      } else {
        if (field) { projectFiles[field] = body[field]; projectFiles[`${field}_ts`]++ }
        response = { ok: true, ...projectFiles }
      }
    }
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
const debug = []
const tools = new Map()
const ctx = {
  logger: { warn() {}, debug(message) { debug.push(message) }, info() {} },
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
function holdFront() {
  assert.equal(held, null)
  let resolve
  const promise = new Promise((res) => { resolve = res })
  held = { promise, resolve }
  return frontRequests
}
function releaseFront() {
  const gate = held
  held = null
  gate?.resolve()
}
async function waitForFrontRequest(before) {
  for (let i = 0; i < 200 && frontRequests === before; i++) {
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.equal(frontRequests, before + 1, 'expected one new preference request')
}
async function finishBackgroundRefresh(agent, trigger) {
  const before = holdFront()
  const result = await trigger()
  await waitForFrontRequest(before)
  // The request reaching the server says nothing about the adapter having processed it.
  // Join the in-flight refresh through the creation hook before releasing its response.
  const finished = created(agent)
  releaseFront()
  await finished
  assert.equal(frontRequests, before + 1, 'creation shares the background request')
  return result
}
try {
  assert.ok(inject.includes('systemPrompt'))
  const agent = { session: { id: 's' } }
  await created(agent)
  assert.equal(section.name, 'eventmem:user-preferences')
  assert.equal(section.interpolate, false)
  assert.equal(section.text(), prompt)
  const old = section.text()
  const result = await finishBackgroundRefresh(agent, () => preStep(agent, {
    kind: 'enter', startsRequestSeries: true, messages: [{ role: 'user', content: [{ type: 'text', text: 'question' }] }],
  }))
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages.at(-1).role, 'user')
  assert.equal(result.messages.at(-1).content[0].text, 'PROJECT DETAILS\n\nRECALL\n\nHINT')
  assert.equal(recallBody.session, 'dsh:s')
  assert.equal(section.text(), old)

  const front = tools.get('front_update')
  assert.deepEqual(front.parameters.properties.target.enum, ['user-preferences', 'project-summary', 'project-context'])
  const primary = { session: { id: 'front-editor', header: {} } }
  const invoke = async (args, selectedAgent = primary) => JSON.parse(await front.execute(args, { agent: selectedAgent }))
  const summary = await invoke({ target: 'project-summary', project: 'demo' })
  assert.equal(summary.text, 'Initial summary\r\n')
  assert.equal(summary.project, 'demo')
  const savedSummary = await invoke({ target: 'project-summary', project: 'demo', content: 'New summary', expected: summary.text })
  assert.equal(savedSummary.ok, true)
  assert.equal(projectRequests.at(-1).expected_summary, 'Initial summary\r\n')
  const stale = await invoke({ target: 'project-summary', project: 'demo', content: 'stale', expected: summary.text })
  assert.equal(stale.error, 'conflict')
  assert.equal(stale.current, 'New summary')
  assert.equal(projectFiles.summary, 'New summary')
  const beforeContext = projectRequests.length
  const savedContext = await invoke({ target: 'project-context', project: 'demo', content: 'password=development-only-test-secret' })
  assert.equal(savedContext.ok, true)
  assert.equal(projectRequests.length, beforeContext + 2, 'missing expected reads, then writes once')
  assert.equal(projectRequests.at(-1).expected_context, '# Context\r\n')
  assert.doesNotMatch(projectFiles.context, /development-only-test-secret/)
  assert.ok((await invoke({ target: 'project-context', content: 'x' })).error)
  const beforeChild = projectRequests.length
  assert.ok((await invoke({ target: 'project-context', project: 'demo', content: 'x', expected: '' }, { session: { id: 'child', header: { origin: 'subagent' } } })).error)
  assert.equal(projectRequests.length, beforeChild, 'child cannot write')
  // A failed refresh leaves the previous stable prefix intact; a later turn recovers.
  const turnEnd = () => emit({ type: 'turn/end' })
  frontStatus = 503
  await finishBackgroundRefresh(agent, turnEnd)
  assert.ok(debug.some(message => message.includes('user front refresh skipped: HTTP 503')))
  assert.equal(section.text(), old)
  frontStatus = 200
  prompt = 'updated preference'
  await finishBackgroundRefresh(agent, turnEnd)
  assert.equal(section.text(), prompt)
  // Creation awaits an in-flight refresh and concurrent creators share it.
  const countBefore = holdFront()
  prompt = 'fresh before first assembly'
  let ready = false
  const first = created({ session: { id: 'new-1' } }).then(() => { ready = true })
  const second = created({ session: { id: 'new-2' } })
  await waitForFrontRequest(countBefore)
  assert.equal(ready, false)
  releaseFront()
  await Promise.all([first, second])
  assert.equal(frontRequests, countBefore + 1)
  assert.equal(section.text(), prompt)
  prompt = ''
  await finishBackgroundRefresh(agent, turnEnd)
  assert.equal(section.text(), '')
  const rejected = { kind: 'reject' }
  assert.equal(await preStep(agent, rejected), rejected)
  // A wedged front endpoint must not indefinitely block agent creation.
  const beforeTimeout = holdFront()
  const started = Date.now()
  const creation = created({ session: { id: 'timeout' } })
  await waitForFrontRequest(beforeTimeout)
  await creation
  assert.ok(Date.now() - started < 2500, 'creation has bounded wait')
  releaseFront()
  assert.equal(section.text(), '')
  console.log('PASS stable section, refresh/recovery/empty clear, recall, rejection and bounded creation')
} finally {
  releaseFront()
  dispose()
  assert.equal(disposed, true)
  await new Promise(resolve => server.close(resolve))
}
