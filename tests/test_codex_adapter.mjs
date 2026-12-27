// Node >=22, Python >=3.11. Launch the stock daemon on an ephemeral test root;
// all assertions go through HTTP, MCP, or the hooks' public JSON contract.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createServer as httpServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { config, runtime, tag } from '../adapters/codex/runtime.mjs'
import { server } from '../adapters/codex/mcp.mjs'
import { handle } from '../adapters/codex/hooks.mjs'
import { extract } from '../adapters/codex/extract.mjs'
import { transport } from '../adapters/codex/desktop.mjs'
import { manage } from '../adapters/codex/manage.mjs'

const root = mkdtempSync(join(tmpdir(), 'eventmem codex-'))
const adapter = join(import.meta.dirname, '../adapters/codex')
let daemon, rt, cfg, respond
const meta = (session_id, turn_id = 'turn', thread_id = session_id) => ({
  threadId: thread_id, sessionId: session_id,
  'x-codex-turn-metadata': { session_id, turn_id, thread_id },
})
async function call(name, args, id = 'alpha', metadata = meta(id)) {
  const reply = await respond({ id: 3, method: 'tools/call', params: { name, arguments: args, _meta: metadata } })
  return JSON.parse(reply.result.content[0].text.split('\n').at(-1))
}
function hook(event, id, turn = 'turn', fields = {}, enqueue) {
  return handle(rt, { hook_event_name: event, session_id: id, turn_id: turn, prompt: 'ProjectOrchid', ...fields }, enqueue)
}
const text = result => result.hookSpecificOutput?.additionalContext || ''

before(async () => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(resolve => probe.close(resolve))
  const win = process.platform === 'win32'
  daemon = spawn(process.env.PYTHON || (win ? 'py' : 'python3'), [
    ...(!process.env.PYTHON && win ? ['-3.12'] : []),
    '-m', 'eventmem_core.daemon', '--root', root, '--db', join(root, 'temporary.db'),
    '--port', String(port), '--host', '127.0.0.1', '--poll', '3600', '--token', 'test-only',
  ], {
    cwd: root, env: { ...process.env, PYTHONPATH: join(adapter, '../../core'), PYTHONUTF8: '1',
      EVENTMEM_DAEMON_TOKEN_FILE: '', HOME: root, USERPROFILE: root },
  })
  let log = ''
  daemon.stderr.on('data', data => { log += data })
  cfg = { ...config({ EVENTMEM_CODEX_STATE_DIR: root }), baseUrl: 'http://127.0.0.1:' + port, token: 'test-only' }
  rt = runtime(cfg)
  respond = server(rt)
  for (let i = 0; i < 120 && daemon.exitCode == null; ++i) {
    if ((await rt.net.health())?.pid) return
    await wait(100)
  }
  assert.fail('test daemon did not start: ' + log)
})
after(async () => {
  if (daemon?.exitCode === null) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(daemon.pid), '/t', '/f'])
    else daemon.kill()
    if (daemon.exitCode === null && !daemon.signalCode) await once(daemon, 'exit')
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 4 })
})

test('real stdio framing, MCP App entrypoints and session tools', () => {
  const input = [
    { id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
    { method: 'notifications/initialized' }, { id: 1, method: 'tools/list' },
    { id: 2, method: 'tools/call', params: { name: 'open_console' } },
    { id: 3, method: 'unrecognized' },
  ].map(obj => JSON.stringify({ ...obj, jsonrpc: '2.0' })).join('\n') + '\n'
  const proc = spawnSync(process.execPath, [join(adapter, 'mcp.mjs')], {
    input, encoding: 'utf8', timeout: 6000,
    env: { ...process.env, EVENTMEM_CODEX_BASE_URL: cfg.baseUrl, EVENTMEM_DAEMON_TOKEN: cfg.token, EVENTMEM_CODEX_STATE_DIR: root },
  })
  assert.equal(proc.status, 0, proc.stderr)
  const [init, list, link, unknown] = proc.stdout.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(init.result.protocolVersion, '2025-06-18')
  assert.deepEqual(list.result.tools.map(t => t.name), ['evt_add', 'mem_recall', 'expand', 'mem_neighbors',
    'proj_add', 'proj_list', 'evt_forget', 'front_update', 'proj_switch', 'daemon_control', 'open_console', 'daemon_api'])
  assert.doesNotMatch(JSON.stringify(list), /antigravity/i)
  assert.deepEqual(init.result.capabilities.resources, {})
  const [entry, bridge] = list.result.tools.slice(-2)
  const svg = readFileSync(join(adapter, 'assets/memory.svg'), 'utf8')
  const [icon] = entry.icons
  assert.equal(icon.mimeType, 'image/svg+xml')
  const [prefix, data] = icon.src.split(',')
  assert.equal(prefix, 'data:image/svg+xml;base64')
  assert.equal(Buffer.from(data, 'base64').toString(), svg.replace('currentColor', '#000'))
  assert.equal(entry._meta.ui.resourceUri, 'ui://eventmem/console.html')
  assert.deepEqual(entry._meta['openai/ui'].entrypoints, [{ type: 'global' }, { type: 'thread' }])
  assert.deepEqual(bridge._meta.ui.visibility, ['app'])
  assert.deepEqual(JSON.parse(link.result.content[0].text), { title: '记忆后台' })
  assert.equal(unknown.error.code, -32601)
})

test('desktop transport runs the UI alone, locally or via one noninteractive SSH alias', () => {
  assert.equal(transport().command, process.execPath)
  assert.equal(transport().args.at(-1), '--sidebar')
  const remote = transport('mint')
  assert.match(remote.command, /^ssh(?:[.]exe)?$/)
  assert.ok(remote.args.includes('BatchMode=yes'))
  assert.deepEqual(remote.args.slice(-4), ['mint', '~/.local/bin/node', '~/.codex/eventmem/runtime/codex/mcp.mjs', '--sidebar'])
  for (const bad of ['', '-p', 'mint --', 'a;b']) assert.throws(() => transport(bad), /alias/)
})

test('sidebar serves the shared React console and limits the app bridge to approved routes', async () => {
  const ui = server(runtime({ ...cfg, stateDir: join(root, 'ui') }), true)
  const rpc = (method, params) => ui({ id: 1, method, params })
  const tool = (name, args = {}, _meta) => rpc('tools/call', { name, arguments: args, _meta })
  const api = async (route, body) => (await tool('daemon_api', {
    route, method: body ? 'POST' : 'GET', body,
  })).result.structuredContent
  assert.deepEqual((await rpc('tools/list')).result.tools.map(t => t.name), ['open_console', 'daemon_api'])
  assert.equal((await tool('evt_add')).error.code, -32602)
  assert.equal((await tool('open_console')).result.isError, false)
  assert.equal((await tool('daemon_api', { route: 'shutdown', method: 'POST' }, meta('model'))).result.isError, true)
  const [resource] = (await rpc('resources/list')).result.resources
  assert.equal(resource.mimeType, 'text/html;profile=mcp-app')
  assert.equal((await rpc('resources/read', { uri: 'file:///etc/hosts' })).error.code, -32002)
  assert.equal((await api('health')).body.api, 1)
  assert.equal((await api('mem/archive')).status, 200)
  assert.equal((await api('mem/graph')).status, 200)
  assert.equal((await api('dream/status')).status, 200)
  assert.equal((await api('config')).status, 200)
  assert.equal((await api('setup')).body.config.agent, 'codex')
  assert.equal((await api('setup/save', { baseUrl: cfg.baseUrl })).status, 200)
  assert.equal((await api('../status')).status, 404)
  assert.equal((await api('mem/recall', {})).status, 404)
  const storage = await api('ui/storage', { op: 'set', key: 'test-theme', value: 'theme-marker' })
  assert.equal(storage.body.persisted, true)
  const [page] = (await rpc('resources/read', { uri: resource.uri })).result.contents
  for (const marker of ['ui/initialize', 'theme-marker', 'ReactDOM.createRoot', 'ems-workspace', '档案', '星图', '梦境', '设置']) {
    assert.ok(page.text.includes(marker), marker)
  }
  assert.ok(!page.text.includes(cfg.token))
})

test('host metadata isolates sessions, validated switch, inherit and clear across processes', async () => {
  assert.ok((await call('proj_add', { name: 'ProjectOrchid' })).ok)
  assert.equal((await call('proj_switch', {}, 'beta')).project, '')
  assert.ok((await call('proj_switch', { project: 'unknown' })).error)
  assert.equal((await call('proj_switch', {})).project, 'ProjectOrchid')
  assert.equal((await call('proj_switch', { project: 'ProjectOrchid' }, 'beta')).ok, true)
  assert.equal((await runtime(cfg).project('beta')).project, 'ProjectOrchid')
  assert.equal((await call('proj_switch', { project: null }, 'beta')).project, '')
  assert.equal((await call('proj_list', {})).count, 1)
  assert.ok((await call('proj_switch', { project: null }, 'alpha', meta('alpha', 'turn', 'child'))).error)
  assert.ok((await call('evt_add', { sessionId: 'alpha', events: [] }, 'alpha', {})).error)
  assert.equal(tag('codex:alpha'), 'codex:alpha')
})

test('front_update reads, validates CAS, handles conflicts and protects main thread', async () => {
  for (const [target, content] of [['user-preferences', 'prefMarker'], ['project-summary', 'summaryMarker'], ['project-context', 'contextMarker']]) {
    const args = { target, project: 'ProjectOrchid' }
    const old = await call('front_update', args)
    assert.equal((await call('front_update', { ...args, content, expected: old.text })).ok, true)
    const conflict = await call('front_update', { ...args, content: 'wrong', expected: old.text })
    assert.equal(conflict.error, 'conflict')
    assert.equal(conflict.current, content)
    assert.ok((await call('front_update', { ...args, content: 'wrong' }, 'alpha', meta('alpha', 'turn', 'child'))).error)
    assert.equal((await call('front_update', args)).text, content)
  }
  assert.equal((await call('front_update', { target: 'user-preferences', content: 'x'.repeat(4000) })).chars, 4000)
})

test('batch, redaction, links, graph, partial failure and no duplicate Stop after evt_add', async () => {
  await hook('UserPromptSubmit', 'alpha')
  const event = { kind: '决定', text: 'ProjectOrchid storage password=abc12345', artifact: 'token=abc12345' }
  assert.ok((await call('evt_add', { events: [event, event, event, event] })).error)
  assert.ok((await call('evt_add', { events: [event, { ...event, project: 'missing' }] })).error)
  assert.ok((await call('evt_add', { events: [{ text: 'missing kind' }] })).error)
  const result = await call('evt_add', { events: [event, {
    kind: '结果', text: 'ProjectOrchid storage complete', links: [{ rel: '因为', index: 1 }, { rel: '改变', index: 2 }],
  }] })
  assert.equal(result.count, 2)
  assert.equal(result.edge_errors.length, 1)
  const [a, b] = result.events
  const expanded = await call('expand', { event_id: a.id })
  assert.equal(expanded.agent, 'codex')
  assert.equal(expanded.project, 'ProjectOrchid')
  assert.doesNotMatch(JSON.stringify(expanded), /abc12345/)
  assert.match((await call('mem_neighbors', { event_id: b.id })).context, /因为/)
  assert.equal((await call('proj_list', {})).projects[0].event_count, 2)
  assert.equal(runtime(cfg).store.get('alpha').wrote, true)
  await hook('Stop', 'alpha', 'turn', { last_assistant_message: 'Done' }, () => assert.fail('duplicate'))
  assert.ok((await call('expand', { event_id: 999999 })).error)
})

test('one prefetch per turn, stable preferences, bound context, original block and hint, reset after compaction and undo', async () => {
  const prefs = text(await hook('SessionStart', 'alpha'))
  assert.match(prefs, /prefMarker/)
  const tx = join(root, 'fixture.jsonl')
  writeFileSync(tx, '{}\n')
  const submit = turn => hook('UserPromptSubmit', 'alpha', turn, { transcript_path: tx })
  const first = text(await submit('one'))
  assert.doesNotMatch(first, /prefMarker/)
  assert.match(first, /contextMarker[\s\S]*#\d+[\s\S]*storage[\s\S]*unfiled/)
  assert.deepEqual(await submit('one'), {})
  assert.doesNotMatch(text(await submit('two')), /contextMarker|storage complete/)
  await hook('PostCompact', 'alpha', 'two')
  assert.match(text(await submit('three')), /prefMarker[\s\S]*contextMarker[\s\S]*storage/)
  appendFileSync(tx, '{"type":"event_msg","payload":{"type":"thread_rolled_back"}}\n')
  assert.match(text(await submit('four')), /prefMarker[\s\S]*contextMarker/)
  assert.ok((await call('mem_recall', { query: 'ProjectOrchid', reset: true, include_stale: true, after: '2020-01-01' },
    'alpha', meta('alpha', 'four'))).block.includes('storage'))
  assert.deepEqual(await hook('UserPromptSubmit', 'alpha', 'child', { agent_id: 'other' }), {})
})

test('mutation reminder only once and only on successful tools; interruption cancels extraction', async () => {
  await hook('UserPromptSubmit', 'reminder')
  const post = (command, tool_response = {}) => hook('PostToolUse', 'reminder', 'turn', { tool_name: 'Bash', tool_input: { command }, tool_response })
  assert.deepEqual(await post('git status 2>/dev/null'), {})
  assert.deepEqual(await post('git commit', { exit_code: 1 }), {})
  assert.match(text(await post('git commit')), /evt_add/)
  assert.deepEqual(await post('mkdir test'), {})
  await hook('Interrupt', 'reminder')
  await hook('Stop', 'reminder', 'turn', { last_assistant_message: 'answer' }, () => assert.fail('interrupted'))
  assert.equal(rt.store.get('reminder').question, undefined)
})

test('Stop redacts, ranks and binds, skips duplicate, stale and invalid extraction', async () => {
  const id = 'qa'
  await hook('UserPromptSubmit', id, 'q', { prompt: 'ProjectOrchid key token=abc12345' })
  const answer = { last_assistant_message: 'answer password=abc12345' }
  const jobs = []
  for (let i = 0; i < 2; i++) await hook('Stop', id, 'q', answer, (_, job) => jobs.push(job))
  assert.equal(jobs.length, 1)
  assert.doesNotMatch(JSON.stringify(jobs), /abc12345/)
  await assert.rejects(extract(rt, jobs[0], () => 'bad JSON'), /unparsable/)
  await extract(rt, jobs[0], () => '[]')
  await extract(rt, jobs[0], ({ systemPrompt, userMessage }) => {
    assert.ok(systemPrompt.includes(rt.t.qaRule))
    assert.ok(rt.tools().list[0].description.includes(rt.t.qaRule))
    assert.match(userMessage, /summaryMarker/)
    return '{"project":"ProjectOrchid","events":[{"kind":"教训","text":"Test lesson"}]}'
  })
  assert.equal((await rt.project(id)).project, 'ProjectOrchid')
  await hook('UserPromptSubmit', id, 'later')
  await extract(rt, jobs[0], () => assert.fail('stale'))
  assert.equal((await call('proj_list', {})).projects[0].event_count, 3)
})

test('service identity, management guards, explicit forget and loopback-only transport', async () => {
  assert.equal((await call('daemon_control', { action: 'health' })).online, true)
  assert.ok((await call('daemon_control', { action: 'stop' })).error)
  await assert.rejects(manage(rt, 'restart'), /local Mint/)
  assert.throws(() => runtime({ ...cfg, baseUrl: 'http://example.com' }), /loopback/)
  assert.equal((await call('evt_forget', { event_id: 1 })).forgotten, 1)
  assert.ok((await call('expand', { event_id: 1 })).error)
})

test('unreachable daemon and wrong database yield empty context and leave reset pending', async () => {
  for (const override of [{ baseUrl: 'http://127.0.0.1:1' }, { expectDbId: 'wrong' }]) {
    const offline = runtime({ ...cfg, ...override })
    assert.deepEqual(await handle(offline, { hook_event_name: 'SessionStart', session_id: 'off' }), {})
    assert.deepEqual(await handle(offline, { hook_event_name: 'UserPromptSubmit', session_id: 'off', turn_id: 'off', prompt: 'question' }), {})
    assert.equal(offline.store.get('off').resetPrefetch, true)
  }
})

test('detached Stop worker sends only the redacted excerpt to a configured auxiliary API', async () => {
  const requests = []
  const aux = httpServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    requests.push(JSON.parse(data))
    res.end(JSON.stringify({ choices: [{ message: {
      content: '{"events":[{"kind":"结果","text":"Detached worker proof","project":"ProjectOrchid"}]}',
    } }] }))
  })
  aux.listen(0, '127.0.0.1')
  await once(aux, 'listening')
  try {
    writeFileSync(join(root, 'config.json'), JSON.stringify({
      baseUrl: cfg.baseUrl, token: cfg.token, auxBaseUrl: 'http://127.0.0.1:' + aux.address().port + '/v1',
    }))
    for (const event of ['UserPromptSubmit', 'Stop', 'Stop']) {
      const proc = spawnSync(process.execPath, [join(adapter, 'hooks.mjs')], {
        input: JSON.stringify({
          hook_event_name: event, session_id: 'detached', turn_id: 'turn',
          prompt: 'ProjectOrchid token=privateSecret', last_assistant_message: 'answer password=privateSecret',
        }),
        encoding: 'utf8', timeout: 7000,
        env: {
          ...process.env, EVENTMEM_CODEX_STATE_DIR: root, EVENTMEM_CODEX_BASE_URL: cfg.baseUrl,
          EVENTMEM_DAEMON_TOKEN: cfg.token, EVENTMEM_CODEX_INTERNAL: '', EVENTMEM_CODEX_AUX_API_KEY: '',
        },
      })
      assert.equal(proc.status, 0, proc.stderr)
      if (event === 'Stop') assert.deepEqual(JSON.parse(proc.stdout), {})
    }
    for (let i = 0; i < 100 && !(await rt.project('detached')).project; ++i) await wait(50)
    assert.equal((await rt.project('detached')).project, 'ProjectOrchid')
    assert.equal(requests.length, 1)
    assert.equal(requests[0].temperature, 0)
    assert.equal(requests[0].max_tokens, 500)
    assert.doesNotMatch(JSON.stringify(requests), /privateSecret/)
  } finally { aux.close() }
})
