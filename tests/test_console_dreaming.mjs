// Offline interaction tests for the shared Dreaming / Settings spaces and dialogs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const fixture = name => require(deps ? join(deps, name) : name)
const { JSDOM } = fixture('jsdom')

const claim = {
  id:'claim-1', scope:'user-preferences', status:'pending', version:2, text:'用中文回答', file:'user-preferences.md',
  section:'通用', updated_ts:1700000000, evidence:[{ event_id:42 }],
}
const claimDetail = {
  ...claim, claim:{ ...claim },
  run_id:7,
  versions:[
    { claim_id:'claim-1', version:1, status:'human_confirmed', text:'旧偏好', created_ts:1699990000, reason:'人工确认' },
    { claim_id:'claim-1', version:2, status:'pending', text:'用中文回答', created_ts:1700000000, reason:'增量整理' },
  ],
  evidence:[{ id:1, event_id:42 }],
  changes:[],
}
const conversation = [
  { role:'system', content:'你是记忆整理助手，只依据事件整理。' },
  { role:'user', content:'请整理新增记忆' },
  { role:'assistant', reasoning:'先检索相关事件', content:'', tool_calls:[
    { id:'call-1', name:'search_events', arguments:JSON.stringify({ query:'中文', api_key:'sk-secret' }) },
  ] },
  { role:'tool', name:'search_events', tool_call_id:'call-1', content:'[{"event_id":42}]' },
  { role:'assistant', content:'找到 1 条相关事件。' },
]
const deepRun = {
  id:7, kind:'deep', status:'ok', trigger:'deep', scope:'project:test', started_ts:1700000000, finished_ts:1700000100,
  conversation,
  detail:{
    stage:'done', stage_b_done:true, applied_count:1, revision:1,
    events_read:3, events_total:3, batch_index:1, batches:[{}], model_calls_total:2, tool_calls_total:3,
    proposals:[{
      claim_id:'prop-1', operation:'ADD', scope:'project:test', file:'context.md', section:'notes',
      new_text:'新条目', diff:'+新条目', reason:'补充项目上下文', support_ids:[42], status:'open',
    }],
    conflicts:[], verifications:[], findings:[], followups:[], key_points:[], open_questions:[],
  },
}
const autoRun = {
  id:8, kind:'incremental', status:'ok', trigger:'schedule', scope:'user-preferences', started_ts:1699990000, finished_ts:1699990060,
  detail:{ stage:'done', applied_count:0 },
}
const config = {
  effective:{ dreaming:{
    enabled:true, events_threshold:30, idle_minutes:60, max_wait_hours:24, custom_prompt:'',
    providers:[
      { id:'local', name:'本地', protocol:'openai-chat', base_url:'http://127.0.0.1:1234', path:'/v1/chat/completions',
        api_key_env:'TEST_KEY', has_api_key:false, models:['local-model'], timeout:90, temperature:0.2,
        reasoning_effort:'medium', context_tokens:262144, max_output_tokens:32768 },
      { id:'openai', name:'OpenAI', protocol:'openai-responses', base_url:'https://api.openai.com', path:'/v1/responses',
        api_key_env:'OPENAI_API_KEY', has_api_key:true, models:['gpt-5','gpt-5-mini'], timeout:120, temperature:0.2,
        reasoning_effort:'high', context_tokens:262144, max_output_tokens:32768 },
    ],
    llm:{ provider_id:'local', protocol:'openai-chat', base_url:'http://127.0.0.1:1234', path:'/v1/chat/completions',
      model:'local-model', api_key_env:'TEST_KEY', reasoning_effort:'medium', timeout:90, temperature:0.2,
      max_model_calls:20, max_tool_calls:30, context_tokens:262144, max_output_tokens:32768 },
    deep_llm:null,
  } },
}

  const assertUnifiedControls = (scope, where) => {
    for (const control of scope.querySelectorAll('input, select, textarea')) {
      assert.ok(control.classList.contains('ems-input') || control.classList.contains('ems-check-input'), `${where}: styled control ${control.outerHTML}`)
    }
    for (const labelNode of scope.querySelectorAll('label')) {
      assert.ok(labelNode.classList.contains('ems-field') || labelNode.classList.contains('ems-check'), `${where}: styled label ${labelNode.outerHTML}`)
    }
  }

function mount(api, { mode = 'paper' } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window
  global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement
  global.IS_REACT_ACT_ENVIRONMENT = true
  const React = fixture('react')
  const { createRoot } = fixture('react-dom/client')
  const { act } = React
  const { createSpaces } = require('../shared/theme/spaces')
  const { ConsoleSpaces } = createSpaces(React)
  const root = createRoot(document.getElementById('root'))
  const flush = (ms = 20) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
  const waitFor = async (predicate, message) => {
    for (let i = 0; i < 60; i++) {
      if (predicate()) return
      await flush(10)
    }
    assert.ok(predicate(), message)
  }
  const click = async element => {
    assert.ok(element, 'click target exists')
    await act(async () => element.dispatchEvent(new window.MouseEvent('click', { bubbles:true })))
  }
  const setValue = async (element, value) => {
    assert.ok(element, 'value target exists')
    if (element.classList?.contains('ems-select')) {
      await click(element.querySelector(':scope > button'))
      const option = [...element.querySelectorAll('.ems-select-list button')].find(node => node.dataset.optionValue === String(value))
      assert.ok(option, `option ${value} exists in custom select`)
      await click(option)
      return
    }
    const proto = element.tagName === 'SELECT' ? window.HTMLSelectElement.prototype
      : element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    await act(async () => {
      if (setter) setter.call(element, value)
      else element.value = value
      element.dispatchEvent(new window.Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles:true }))
    })
  }
  const button = (text, scope = document) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  const render = async () => act(async () => root.render(React.createElement(ConsoleSpaces, {
    api, t:x => x, host:'test', mode, health:{ instance_id:'x' }, status:{}, renderGraph:() => null,
    renderControl:() => null, cycleTheme:() => {}, restart:() => {}, notify:() => {}, configVersion:0,
  })))
  const cleanup = async () => {
    await act(async () => root.unmount())
    dom.window.close()
  }
  return { dom, document, flush, waitFor, click, setValue, button, render, cleanup }
}

test('four top-level spaces, consolidated Dreaming flow, and inline Settings config', async () => {
  const calls = []
  const requests = []
  let incrementalCalls = 0
  const api = async (route, body) => {
    requests.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'- 用中文回答\n' }, projects:[{ id:1, name:'test', events:3, description:'项目', summary:'', context:'' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return {
      enabled:true, llm_configured:true,
      scopes:[{ scope:'user-preferences', cursor:12, pending_changes:1, oldest_change_ts:1700000000, last_run_ts:1699999000, due:false,
        pending_claims:1, candidate_claims:0, proposed_claims:0 }],
    }
    if (route === 'config') {
      if (body) { calls.push({ route, body }); return { ok:true } }
      return config
    }
    if (route === 'dream/runs?limit=20') return { runs:[deepRun, autoRun] }
    if (route.startsWith('dream/claims?')) return { claims:[claim] }
    if (route === 'dream/claims/claim-1') return claimDetail
    if (route === 'mem/events/42') return { id:42, text:'以后都用中文回答', ts:1700000000 }
    if (route === 'dream/claims/claim-1/confirm') { calls.push({ route, body }); return { ok:true } }
    if (route === 'dream/claims/claim-1/restore') { calls.push({ route, body }); return { ok:true } }
    if (route === 'dream/incremental') {
      calls.push({ route, body })
      incrementalCalls += 1
      return incrementalCalls === 1
        ? { ok:true, status:'noop', skipped:'no-changes', runs:[] }
        : { ok:true, status:'ok', runs:[{ id:9 }] }
    }
    if (route === 'dream/estimate') return {
      available:true, has_previous:true, previous_run_id:7, events_count:3, estimated_batches:1,
      estimated_model_calls:2, max_model_calls:10, max_tool_calls:30, context_tokens:8192,
      max_output_tokens:1200, estimated_input_tokens:900, events_by_project:{ test:3 },
    }
    if (route === 'dream/runs') { calls.push({ route, body }); return { id:7 } }
    if (route === 'dream/runs/7') return deepRun
    if (route === 'dream/runs/8') return autoRun
    if (route === 'dream/runs/7/apply') { calls.push({ route, body }); return { ok:true } }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)

    // Four peer tabs, with Archive holding only the three classic cards.
    const segments = [...document.querySelectorAll('.ems-command [data-segment]')]
    assert.deepEqual(segments.map(node => node.dataset.segment), ['archive', 'graph', 'dreaming', 'settings'])
    assert.deepEqual(segments.map(node => node.textContent.trim()), ['档案', '星图', '梦境', '设置'])
    const archive = document.querySelector('[data-space="archive"]')
    assert.ok(archive.textContent.includes('常驻用户偏好与画像'))
    assert.ok(archive.textContent.includes('项目档案'))
    assert.ok(archive.textContent.includes('记忆脉搏'))
    assert.ok(!archive.textContent.includes('01 / PREFERENCES'))
    assert.ok(!archive.textContent.includes('02 / PROJECTS'))
    assert.ok(!archive.textContent.includes('03 / PULSE'))
    assert.ok(!archive.textContent.includes('05 / DREAMING'))
    assert.ok(!archive.textContent.includes('增量梦境'))
    assert.equal(archive.querySelector('[data-tour="dream-review"]'), null)

    // Dreaming is its own space with a status capsule, actions, and both cards.
    await ui.click(segments.find(node => node.dataset.segment === 'dreaming'))
    await ui.waitFor(() => document.querySelector('.ems-dream-claim'), 'pending claims load')
    const dreaming = document.querySelector('[data-space="dreaming"]')
    assert.match(dreaming.querySelector('.ems-dream-capsule').textContent, /梦境整理已开启|条待整理|条待审核/)
    assert.ok(ui.button('开始深度整理', dreaming))
    assert.ok(ui.button('整理新增', dreaming))
    assert.ok(ui.button('整理设置', dreaming))
    assert.ok(dreaming.textContent.includes('待审核'))
    assert.ok(dreaming.textContent.includes('整理记录'))
    assert.ok(!dreaming.textContent.includes('01 / REVIEW'))
    assert.ok(!dreaming.textContent.includes('02 / TIMELINE'))
    assert.ok(dreaming.textContent.includes('深度整理'))
    assert.ok(dreaming.textContent.includes('梦境整理'))
    // Default filter asks for pending items only; project filter is available.
    const claimsRequest = requests.find(call => call.route.startsWith('dream/claims?'))
    assert.ok(claimsRequest.route.includes('status=pending,candidate,proposed'))
    assert.ok(claimsRequest.route.includes('limit=200'))
    assert.ok(dreaming.querySelector('[aria-label^="审核状态"]'))
    assert.ok(dreaming.querySelector('[aria-label^="项目"]'))

    // "整理新增" calls incremental; skipped/empty states stay quiet and success refreshes.
    await ui.click(dreaming.querySelector('[data-dream-incremental]'))
    await ui.waitFor(() => document.querySelector('[data-dream-incremental-notice]')?.textContent.includes('没有待整理的新内容'), 'incremental no-changes notice')
    assert.deepEqual(calls.find(call => call.route === 'dream/incremental').body, {})
    await ui.waitFor(() => !document.querySelector('[data-dream-incremental]').disabled, 'incremental button ready')
    const claimsBefore = requests.filter(call => call.route.startsWith('dream/claims?')).length
    await ui.click(document.querySelector('[data-dream-incremental]'))
    await ui.waitFor(() => document.querySelector('[data-dream-incremental-notice]')?.textContent.includes('已整理新增'), 'incremental success notice')
    await ui.waitFor(() => requests.filter(call => call.route.startsWith('dream/claims?')).length > claimsBefore, 'claims reload after organize')
    assert.equal(document.querySelector('.ems-dream-incremental-error'), null)

    // Direct confirm carries the version rendered on the row.
    await ui.click(document.querySelector('[data-claim-confirm]'))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-1/confirm'), 'direct confirm fires')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-1/confirm').body, { version:2 })

    // Restore lives inside details; details opens the solid dialog.
    await ui.flush(30)
    await ui.click(document.querySelector('[data-claim-action="details"]'))
    await ui.waitFor(() => document.querySelector('[role="dialog"]'), 'claim detail opens')
    await ui.click(ui.button('恢复到最近确认版本', document.querySelector('[role="dialog"]')))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-1/restore'), 'restore fires')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-1/restore').body, {})
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('旧偏好'))
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('#42'))
    await ui.waitFor(() => document.querySelector('[data-conversation="claim"] .ems-conversation-msg'), 'claim conversation loads from run')
    const claimConversation = document.querySelector('[data-conversation="claim"]')
    assert.equal(claimConversation.tagName, 'DETAILS', 'conversation is an expandable details block')
    assert.equal(claimConversation.open, false, 'conversation starts collapsed')
    assert.ok(claimConversation.querySelector('summary').textContent.includes('对话过程'))
    assert.ok(claimConversation.textContent.includes('你是记忆整理助手'))
    assert.ok(claimConversation.textContent.includes('先检索相关事件'))
    assert.ok(claimConversation.textContent.includes('search_events'))
    assert.ok(claimConversation.textContent.includes('找到 1 条相关事件。'))
    assert.equal(claimConversation.textContent.includes('sk-secret'), false, 'tool arguments redact api keys')
    assertUnifiedControls(document.querySelector('[role="dialog"]'), 'claim detail')
    await ui.click(document.querySelector('[aria-label="关闭"]'))
    await ui.flush(20)

    // Timeline opens the entity dialog for both deep and automatic runs.
    await ui.click(document.querySelector('[data-run-id="7"]'))
    await ui.waitFor(() => document.querySelector('[role="dialog"]')?.textContent.includes('待处理提案'), 'run detail loads')
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('新条目'))
    const runConversation = document.querySelector('[data-conversation="run"]')
    assert.ok(runConversation, 'run detail renders conversation')
    assert.equal(runConversation.tagName, 'DETAILS')
    assert.equal(runConversation.open, false, 'conversation starts collapsed')
    assert.ok(runConversation.querySelector('summary').textContent.includes('对话过程'))
    assert.ok(runConversation.textContent.includes('系统提示'))
    assert.ok(runConversation.textContent.includes('你是记忆整理助手'))
    assert.ok(runConversation.textContent.includes('思考过程'))
    assert.ok(runConversation.textContent.includes('先检索相关事件'))
    assert.ok(runConversation.textContent.includes('工具调用'))
    assert.ok(runConversation.textContent.includes('search_events'))
    assert.ok(runConversation.textContent.includes('找到 1 条相关事件。'))
    assert.equal(runConversation.textContent.includes('sk-secret'), false, 'run conversation redacts api keys')
    assertUnifiedControls(document.querySelector('[role="dialog"]'), 'run detail')
    await ui.click(document.querySelector('[aria-label="关闭"]'))
    await ui.flush(20)

    // Start modal only asks for project/scope/focus, then applies proposals.
    await ui.click(ui.button('开始深度整理', dreaming))
    await ui.flush(480)
    assert.ok(ui.button('开始运行', document))
    const startDialog = [...document.querySelectorAll('[role="dialog"]')].at(-1)
    assert.match(startDialog.textContent, /选择项目|整理范围|关注方向/)
    assert.doesNotMatch(startDialog.textContent, /Base URL|接口路径|API Key/)
    assertUnifiedControls(startDialog, 'deep start')
    await ui.click(ui.button('开始运行', startDialog))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/runs' && call.body), 'deep run starts')
    assert.equal(calls.find(call => call.route === 'dream/runs').body.project, '*')
    await ui.waitFor(() => document.querySelector('[role="dialog"]')?.textContent.includes('待处理提案'), 'run proposals render')
    await ui.click(ui.button('应用决策', document.querySelector('[role="dialog"]')))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/runs/7/apply'), 'apply sent')
    const apply = calls.find(call => call.route === 'dream/runs/7/apply')
    assert.equal(apply.body.revision, 1)
    assert.deepEqual(apply.body.decisions, [{ claim_id:'prop-1', action:'accept' }])
    await ui.click(document.querySelector('[aria-label="关闭"]'))
    await ui.flush(20)

    // 整理设置 lands on Settings, focused on the inline Dreaming config card.
    await ui.click(ui.button('整理设置'))
    await ui.waitFor(() => document.querySelector('[data-space="settings"]'), 'settings opens')
    await ui.waitFor(() => document.querySelector('[data-settings-section="dreaming"]'), 'dreaming config card renders')
    const settings = document.querySelector('[data-space="settings"]')
    const dreamConfig = settings.querySelector('[data-settings-section="dreaming"]')
    assert.ok(settings.textContent.includes('模型与后端'))
    assert.ok(settings.textContent.includes('调度与策略'))
    assert.ok(settings.textContent.includes('维护与重建'))
    assert.ok(settings.textContent.includes('外观'))
    assert.ok(settings.textContent.includes('实时日志'))
    assert.ok(!settings.textContent.includes('01 / SERVICE'))
    assert.ok(!settings.textContent.includes('02 / MODELS'))
    assert.ok(!settings.textContent.includes('03 / BUDGET'))
    assert.ok(dreamConfig)
    assert.equal(dreamConfig.querySelector('[data-dream-model-select]').dataset.value, 'local::local-model')
    assert.equal(dreamConfig.querySelector('[data-deep-model-select]').dataset.value, '__follow__')
    assert.equal(dreamConfig.querySelectorAll('select').length, 0, 'dream settings uses unified custom selects')
    const advanced = dreamConfig.querySelector('details.ems-advanced')
    assert.ok(advanced, 'advanced options are a details block')
    assert.equal(advanced.open, false, 'advanced options start collapsed')
    assert.ok(advanced.querySelector('summary').textContent.includes('高级选项'))
    // Endpoint parameters live in the Provider manager, never in this task card.
    assert.equal(dreamConfig.querySelectorAll('[data-provider-field]').length, 0, 'no endpoint inputs in task card')
    for (const label of ['接口路径', '超时', '温度', '上下文 token', '最大输出 token']) {
      assert.equal(advanced.textContent.includes(label), false, `advanced settings no longer duplicate ${label}`)
    }
    const advancedControls = [...advanced.querySelectorAll('input, textarea')]
    assert.equal(advancedControls.length, 3, 'advanced settings keep task-level fields only')
    for (const control of advancedControls) {
      assert.ok(control.className.split(/\s+/).includes('ems-input'), 'advanced control uses ems-input')
    }
    // Every form control on the Settings page uses the unified form classes.
    assertUnifiedControls(settings, 'settings')
    const rowButtons = scope => [...scope.querySelectorAll('[data-dream-model-row] button')]
    assert.equal(rowButtons(dreamConfig).some(node => node.textContent.trim() === '深度沿用'), false, 'deep toggle wording avoids 深度沿用 ambiguity')
    const deepRow = dreamConfig.querySelector('[data-dream-model-row="openai::gpt-5"]')
    assert.ok(deepRow)
    const setDeepBtn = [...deepRow.querySelectorAll('button')].find(node => node.textContent.trim() === '设为深度')
    assert.ok(setDeepBtn, 'non-deep model row offers 设为深度')
    const saveBtn = ui.button('保存', dreamConfig)
    const savesBeforeQuick = calls.filter(call => call.route === 'config' && call.body).length
    await ui.click(setDeepBtn)
    await ui.waitFor(() => calls.filter(call => call.route === 'config' && call.body).length > savesBeforeQuick, 'quick set-deep saves config')
    assert.equal(saveBtn.disabled, false, 'quick toggle does not disable bottom Save button')
    assert.equal(saveBtn.textContent.trim(), '保存', 'quick toggle does not bounce Save button label')
    await ui.waitFor(() => [...dreamConfig.querySelector('[data-dream-model-row="openai::gpt-5"]').querySelectorAll('button')].some(node => node.textContent.trim() === '取消深度'), 'active deep row switches to 取消深度')
    const quickDeepBtn = [...dreamConfig.querySelector('[data-dream-model-row="openai::gpt-5"]').querySelectorAll('button')].find(node => node.textContent.trim() === '取消深度')
    await ui.click(quickDeepBtn)
    await ui.waitFor(() => [...dreamConfig.querySelector('[data-dream-model-row="openai::gpt-5"]').querySelectorAll('button')].some(node => node.textContent.trim() === '设为深度'), '取消深度 toggles back')
    assert.equal(saveBtn.disabled, false, 'clearing deep does not disable bottom Save button')
    assert.equal(saveBtn.textContent.trim(), '保存', 'clearing deep keeps Save button label stable')
    assert.ok(ui.button('保存', dreamConfig))
    await ui.click(ui.button('保存', dreamConfig))
    await ui.waitFor(() => calls.some(call => call.route === 'config' && call.body), 'config save sent')
    const saved = calls.filter(call => call.route === 'config' && call.body?.dreaming?.llm).at(-1)
    assert.equal(saved.body.dreaming.enabled, true)
    assert.equal(saved.body.dreaming.llm.provider_id, 'local')
    assert.equal(saved.body.dreaming.llm.model, 'local-model')
    assert.equal(saved.body.dreaming.llm.reasoning_effort, 'medium')
    assert.equal(saved.body.dreaming.llm.max_model_calls, 20)
    assert.equal(saved.body.dreaming.llm.max_tool_calls, 30)
    for (const key of ['path', 'timeout', 'temperature', 'context_tokens', 'max_output_tokens', 'protocol', 'base_url', 'api_key_env']) {
      assert.equal(Object.hasOwn(saved.body.dreaming.llm, key), false, `settings save leaves endpoint param ${key} alone`)
    }
    assert.equal(saved.body.dreaming.deep_llm, null)
    assert.equal(Object.hasOwn(saved.body.dreaming, 'providers'), false, 'settings save does not resend providers')
    assert.equal(JSON.stringify(saved.body.dreaming).includes('api_key"'), false)
    assert.equal(Object.hasOwn(saved.body.dreaming.llm, 'api_key'), false)
  } finally {
    await ui.cleanup()
  }
})

test('all dream endpoints 404 collapse into one clear notice with one retry', async () => {
  const calls = []
  const api = async route => {
    calls.push(route)
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'config') return config
    if (route.startsWith('dream/')) throw Object.assign(new Error('404 not found'), { status:404 })
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[role="alert"].ems-dream-notice'), 'merged notice appears')
    const notices = [...document.querySelectorAll('[role="alert"]')]
    assert.equal(notices.length, 1, 'one merged alert')
    assert.match(notices[0].textContent, /当前后台服务尚未启用梦境接口/)
    assert.equal(notices[0].querySelectorAll('button').length, 1, 'one retry button')
    assert.equal((document.body.textContent.match(/not found/gi) || []).length, 0, 'no stacked not-found errors')
    const before = calls.filter(route => route.startsWith('dream/')).length
    await ui.click(notices[0].querySelector('button'))
    await ui.waitFor(() => calls.filter(route => route.startsWith('dream/')).length > before, 'retry reloads')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'still one alert after retry')
  } finally {
    await ui.cleanup()
  }
})

test('provider manager splits advanced fields from extra_body JSON, clears keys explicitly, and settings only save task fields', async () => {
  const calls = []
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[] }
    if (route.startsWith('dream/claims?')) return { claims:[] }
    if (route === 'dream/models') return { ok:true, models:['claude-a','claude-b'] }
    if (route === 'dream/probe') return { ok:true, latency_ms:123 }
    if (route === 'config') {
      if (body) return { ok:true }
      return config
    }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="settings"]'))
    await ui.waitFor(() => document.querySelector('[data-space="settings"] [data-segment="dreaming"]'), 'dreaming model tab renders')
    await ui.click(document.querySelector('[data-space="settings"] [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[data-settings-section="dreaming"]'), 'dreaming config card renders')
    let dreamConfig = document.querySelector('[data-settings-section="dreaming"]')
    assert.equal(dreamConfig.querySelector('.ems-provider-count').textContent.trim(), '2 个端点')
    assert.equal(dreamConfig.querySelectorAll('[data-provider-field]').length, 0, 'settings card no longer edits endpoint params')
    for (const label of ['接口路径', '超时（秒）', '温度', '上下文 token', '最大输出 token']) {
      assert.equal([...dreamConfig.querySelectorAll('label, .ems-field')].some(node => node.textContent.includes(label)), false, `settings card does not show ${label}`)
    }
    await ui.click(ui.button('管理模型与端点', dreamConfig))
    await ui.waitFor(() => document.querySelector('[data-provider-manager]'), 'provider manager opens')
    const manager = document.querySelector('[data-provider-manager]')
    const managerDialog = manager.closest('[role="dialog"]')
    assert.ok(managerDialog, 'provider manager renders as a dialog')
    assert.equal(managerDialog.closest('.ems-card'), null, 'provider manager dialog is not nested in a card stacking context')
    assert.equal(managerDialog.closest('.ems-veil')?.closest('.ems-card'), null, 'provider manager veil is not nested in a card stacking context')
    assertUnifiedControls(manager, 'provider manager')
    assert.ok(manager.querySelector('[data-provider-id="local"]'))
    assert.equal(managerDialog.querySelectorAll('select').length, 0, 'provider manager uses unified custom selects')
    assert.ok(manager.querySelector('[data-provider-id="openai"]').textContent.includes('已保存密钥'))

    // New endpoint: core fields + explicit advanced JSON validation.
    await ui.click(ui.button('新增端点', manager))
    await ui.waitFor(() => manager.querySelector('.ems-provider-form'), 'provider editor opens')
    let form = manager.querySelector('.ems-provider-form')
    assertUnifiedControls(form, 'provider editor')
    let field = name => form.querySelector(`[data-provider-field="${name}"]`)
    assert.ok(field('context_tokens'), 'context tokens field present')
    assert.ok(field('max_output_tokens'), 'max output tokens field present')
    assert.ok(form.querySelector('[data-provider-effort]'), 'default effort field present')
    const advanced = form.querySelector('[data-provider-advanced]')
    assert.ok(advanced, 'advanced configuration section present')
    assert.equal(advanced.open, false, 'advanced configuration is collapsed by default')
    assert.equal(advanced.querySelector('summary').textContent.trim(), '高级配置')
    let advancedJson = form.querySelector('[data-provider-advanced-json]')
    assert.ok(advancedJson, 'extra_body JSON editor present')
    assert.equal(field('path').value, '', 'API path is a regular input')
    assert.equal(field('timeout').value, '120', 'timeout is a regular input')
    assert.equal(field('temperature').value, '0.2', 'temperature is a regular input')
    assert.deepEqual(JSON.parse(advancedJson.value), {}, 'JSON editor only holds extra_body')
    await ui.setValue(field('name'), 'Anthropic')
    await ui.setValue(field('protocol'), 'anthropic')
    await ui.setValue(field('base_url'), 'https://api.anthropic.com')
    await ui.setValue(field('api_key_env'), 'ANTHROPIC_API_KEY')
    await ui.setValue(field('api_key'), 'sk-test')
    await ui.setValue(field('context_tokens'), 200000)
    await ui.setValue(field('max_output_tokens'), 16000)
    await ui.setValue(form.querySelector('[data-provider-effort]'), 'high')
    await ui.setValue(advancedJson, '{bad')
    await ui.click(ui.button('保存端点', manager))
    await ui.waitFor(() => manager.querySelector('.ems-error')?.textContent.includes('高级配置不是合法的 JSON。'), 'invalid JSON blocked')
    assert.equal(manager.querySelectorAll('[role="alert"]').length, 1, 'single advanced JSON error')
    assert.equal(calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length, 0, 'invalid JSON is not submitted')
    await ui.setValue(advancedJson, '{}')
    await ui.setValue(field('timeout'), '0')
    await ui.click(ui.button('保存端点', manager))
    await ui.waitFor(() => manager.querySelector('.ems-error')?.textContent.includes('高级配置的 timeout 必须是不小于 1 的数字。'), 'advanced timeout validated')
    assert.equal(calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length, 0, 'invalid timeout is not submitted')
    await ui.setValue(field('path'), '/v1/messages')
    await ui.setValue(field('timeout'), '100')
    await ui.setValue(field('temperature'), '0.3')
    await ui.setValue(advancedJson, JSON.stringify({ top_p:0.9 }))
    await ui.click(ui.button('获取模型列表', manager))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/models'), 'models fetched')
    const modelsReq = calls.find(call => call.route === 'dream/models')
    assert.equal(modelsReq.body.protocol, 'anthropic')
    assert.equal(modelsReq.body.base_url, 'https://api.anthropic.com')
    assert.equal(modelsReq.body.path, '/v1/messages')
    assert.equal(modelsReq.body.api_key, 'sk-test')
    assert.equal(modelsReq.body.timeout, 100)
    assert.equal(modelsReq.body.temperature, 0.3)
    assert.deepEqual(modelsReq.body.extra_body, { top_p:0.9 })
    await ui.waitFor(() => manager.querySelector('[data-model-option="claude-a"]'), 'fetched models render')
    await ui.click(manager.querySelector('[data-model-option="claude-a"]'))
    await ui.setValue(manager.querySelector('[data-provider-model-input]'), 'claude-c')
    await ui.click(ui.button('添加', manager))
    await ui.waitFor(() => manager.querySelector('[data-model-option="claude-c"]'), 'manual model renders')
    assert.equal(manager.querySelector('[data-model-option="claude-c"]').checked, true, 'manually added model is selected')
    await ui.click(ui.button('测试连接', manager))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/probe'), 'probe sent')
    const probeReq = calls.find(call => call.route === 'dream/probe')
    assert.equal(probeReq.body.model, 'claude-a')
    assert.equal(probeReq.body.api_key, 'sk-test')
    assert.equal(probeReq.body.protocol, 'anthropic')
    assert.equal(probeReq.body.path, '/v1/messages')
    await ui.waitFor(() => manager.querySelector('.ems-provider-notice')?.textContent.includes('123 ms'), 'probe notice shows latency')
    await ui.click(ui.button('保存端点', manager))
    await ui.waitFor(() => calls.some(call => call.route === 'config' && call.body?.dreaming?.providers), 'provider config saved')
    await ui.waitFor(() => manager.querySelector('[data-provider-id="anthropic"]'), 'new provider row renders')
    const providerSave = calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).at(-1)
    const added = providerSave.body.dreaming.providers.find(provider => provider.name === 'Anthropic')
    assert.equal(added.id, 'anthropic')
    assert.equal(added.protocol, 'anthropic')
    assert.equal(added.base_url, 'https://api.anthropic.com')
    assert.equal(added.path, '/v1/messages')
    assert.equal(added.api_key_env, 'ANTHROPIC_API_KEY')
    assert.equal(added.api_key, 'sk-test')
    assert.deepEqual(added.models, ['claude-a', 'claude-c'])
    assert.equal(added.timeout, 100)
    assert.equal(added.temperature, 0.3)
    assert.deepEqual(added.extra_body, { top_p:0.9 })
    assert.equal(added.reasoning_effort, 'high')
    assert.equal(added.context_tokens, 200000)
    assert.equal(added.max_output_tokens, 16000)
    assert.equal(Object.hasOwn(providerSave.body.dreaming.providers.find(provider => provider.id === 'openai'), 'api_key'), false)
    assert.ok(manager.querySelector('[data-provider-id="anthropic"]').textContent.includes('已保存密钥'))
    await ui.click(ui.button('关闭', manager))
    await ui.waitFor(() => !document.querySelector('[data-provider-manager]'), 'provider manager closes')

    dreamConfig = document.querySelector('[data-settings-section="dreaming"]')
    assert.equal(dreamConfig.querySelector('.ems-provider-count').textContent.trim(), '3 个端点')

    // Existing endpoint: blank key keeps the stored key; only an explicit clear sends clear_api_key.
    await ui.click(ui.button('管理模型与端点', dreamConfig))
    await ui.waitFor(() => document.querySelector('[data-provider-manager]'), 'provider manager reopens')
    const manager2 = document.querySelector('[data-provider-manager]')
    const openaiRow = manager2.querySelector('[data-provider-id="openai"]')
    await ui.click(openaiRow.querySelector('[data-provider-edit]'))
    await ui.waitFor(() => manager2.querySelector('.ems-provider-form'), 'existing provider editor opens')
    form = manager2.querySelector('.ems-provider-form')
    assertUnifiedControls(form, 'existing provider editor')
    field = name => form.querySelector(`[data-provider-field="${name}"]`)
    const clearKey = form.querySelector('[data-provider-clear-key]')
    assert.ok(clearKey, 'clear key button is shown for a saved key')
    assert.equal(clearKey.textContent.trim(), '清除密钥')
    assert.equal(clearKey.getAttribute('aria-pressed'), 'false')
    assert.equal(field('api_key').value, '')
    assert.equal(field('api_key').placeholder, '已保存，留空沿用')
    assert.equal(field('context_tokens').value, '262144')
    assert.equal(field('max_output_tokens').value, '32768')
    assert.equal(form.querySelector('[data-provider-effort]').dataset.value, 'high')
    let providerSaves = calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length
    await ui.click(form.querySelector('[data-provider-save]'))
    await ui.waitFor(() => calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length > providerSaves, 'unchanged provider saved')
    await ui.waitFor(() => !manager2.querySelector('.ems-provider-form'), 'provider editor closes after save')
    let openaiSaved = calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).at(-1).body.dreaming.providers.find(provider => provider.id === 'openai')
    assert.equal(Object.hasOwn(openaiSaved, 'clear_api_key'), false, 'unchanged saved key is not cleared')
    assert.equal(Object.hasOwn(openaiSaved, 'api_key'), false, 'saved key is never echoed back')
    assert.equal(openaiSaved.path, '/v1/responses')
    assert.equal(openaiSaved.timeout, 120)
    assert.equal(openaiSaved.temperature, 0.2)
    assert.deepEqual(openaiSaved.extra_body, {})
    assert.equal(openaiSaved.context_tokens, 262144)
    assert.equal(openaiSaved.max_output_tokens, 32768)
    assert.equal(openaiSaved.reasoning_effort, 'high')
    assert.ok(manager2.querySelector('[data-provider-id="openai"]').textContent.includes('已保存密钥'))
    await ui.click(manager2.querySelector('[data-provider-id="openai"] [data-provider-edit]'))
    await ui.waitFor(() => manager2.querySelector('.ems-provider-form'), 'existing provider editor reopens')
    form = manager2.querySelector('.ems-provider-form')
    field = name => form.querySelector(`[data-provider-field="${name}"]`)
    await ui.setValue(field('api_key'), 'sk-new')
    await ui.waitFor(() => form.querySelector('[data-provider-clear-key]').getAttribute('aria-pressed') === 'false', 'typing a new key cancels clear')
    await ui.setValue(field('api_key'), '')
    await ui.click(form.querySelector('[data-provider-clear-key]'))
    await ui.waitFor(() => form.querySelector('[data-provider-clear-key]').getAttribute('aria-pressed') === 'true', 'clear key toggles on')
    assert.equal(form.querySelector('[data-provider-clear-key]').textContent.trim(), '取消清除')
    assert.ok(form.textContent.includes('已标记清除密钥，保存后生效。'))
    providerSaves = calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length
    await ui.click(form.querySelector('[data-provider-save]'))
    await ui.waitFor(() => calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).length > providerSaves, 'clear key saved')
    await ui.waitFor(() => !manager2.querySelector('.ems-provider-form'), 'provider editor closes after key clear')
    openaiSaved = calls.filter(call => call.route === 'config' && call.body?.dreaming?.providers).at(-1).body.dreaming.providers.find(provider => provider.id === 'openai')
    assert.equal(openaiSaved.clear_api_key, true, 'explicit clear sends clear_api_key')
    assert.equal(Object.hasOwn(openaiSaved, 'api_key'), false, 'clear never carries a key value')
    assert.equal(openaiSaved.context_tokens, 262144)
    assert.equal(openaiSaved.max_output_tokens, 32768)
    assert.equal(openaiSaved.reasoning_effort, 'high')
    assert.equal(manager2.querySelector('[data-provider-id="openai"]').textContent.includes('已保存密钥'), false, 'cleared key no longer marked saved')
    await ui.click(ui.button('关闭', manager2))
    await ui.waitFor(() => !document.querySelector('[data-provider-manager]'), 'provider manager closes after key clear')

    dreamConfig = document.querySelector('[data-settings-section="dreaming"]')
    await ui.setValue(dreamConfig.querySelector('[data-dream-model-select]'), 'openai::gpt-5')
    await ui.waitFor(() => dreamConfig.querySelectorAll('[data-effort-select]')[0].dataset.value === 'high', 'active provider effort default applied')
    await ui.setValue(dreamConfig.querySelectorAll('[data-effort-select]')[0], 'low')
    await ui.setValue(dreamConfig.querySelector('[data-deep-model-select]'), 'openai::gpt-5-mini')
    await ui.waitFor(() => dreamConfig.querySelectorAll('[data-effort-select]')[1].dataset.value === 'high', 'deep provider effort default applied')
    await ui.setValue(dreamConfig.querySelectorAll('[data-effort-select]')[1], 'xhigh')
    await ui.click(ui.button('保存', dreamConfig))
    await ui.waitFor(() => calls.filter(call => call.route === 'config' && call.body?.dreaming?.llm).length > 0, 'settings config saved')
    const saved = calls.filter(call => call.route === 'config' && call.body?.dreaming?.llm).at(-1).body.dreaming
    assert.equal(saved.llm.provider_id, 'openai')
    assert.equal(saved.llm.model, 'gpt-5')
    assert.equal(saved.llm.reasoning_effort, 'low')
    assert.equal(saved.llm.max_model_calls, 20)
    assert.equal(saved.llm.max_tool_calls, 30)
    assert.equal(saved.deep_llm.provider_id, 'openai')
    assert.equal(saved.deep_llm.model, 'gpt-5-mini')
    assert.equal(saved.deep_llm.reasoning_effort, 'xhigh')
    assert.equal(saved.deep_llm.max_model_calls, 20)
    assert.equal(saved.deep_llm.max_tool_calls, 30)
    for (const key of ['path', 'timeout', 'temperature', 'context_tokens', 'max_output_tokens', 'protocol', 'base_url', 'api_key_env']) {
      assert.equal(Object.hasOwn(saved.llm, key), false, `settings save must not write back llm.${key}`)
      assert.equal(Object.hasOwn(saved.deep_llm, key), false, `settings save must not write back deep_llm.${key}`)
    }
    assert.equal(Object.hasOwn(saved, 'providers'), false, 'settings save must not overwrite endpoint providers')
    assert.equal(JSON.stringify(saved).includes('"api_key"'), false, 'settings save never carries keys')
    assert.equal(Object.hasOwn(saved.llm, 'api_key'), false)
    assert.equal(Object.hasOwn(saved.deep_llm, 'api_key'), false)
  } finally {
    await ui.cleanup()
  }
})

test('Deep start dialog sends per-run provider, model and effort override', async () => {
  const calls = []
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[{ id:1, name:'test', events:2, description:'', summary:'', context:'' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[] }
    if (route.startsWith('dream/claims?')) return { claims:[] }
    if (route === 'config') return config
    if (route === 'dream/estimate') return {
      available:true, has_previous:true, events_count:2, estimated_batches:1, estimated_model_calls:1,
      max_model_calls:20, max_tool_calls:30, context_tokens:262144, max_output_tokens:32768, estimated_input_tokens:100,
    }
    if (route === 'dream/runs') return { id:7 }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => ui.button('开始深度整理'), 'dreaming actions render')
    await ui.click(ui.button('开始深度整理'))
    await ui.flush(480)
    const dialog = [...document.querySelectorAll('[role="dialog"]')].at(-1)
    assert.ok(dialog)
    const modelSelect = dialog.querySelector('[data-deep-model-select]')
    assert.equal(dialog.querySelectorAll('select').length, 0, 'deep start dialog uses unified custom selects')
    assert.equal(modelSelect.dataset.value, '__follow__')
    await ui.setValue(modelSelect, 'openai::gpt-5-mini')
    const effort = dialog.querySelector('[data-effort-select]')
    await ui.waitFor(() => effort.dataset.value === '', 'non-follow model allows explicit effort')
    await ui.setValue(effort, 'high')
    await ui.waitFor(() => calls.some(call => call.route === 'dream/estimate' && call.body.provider_id === 'openai'), 'estimate includes override')
    const estimate = calls.filter(call => call.route === 'dream/estimate' && call.body.provider_id === 'openai').at(-1)
    assert.equal(estimate.body.model, 'gpt-5-mini')
    assert.equal(estimate.body.reasoning_effort, 'high')
    assert.equal(estimate.body.project, '*')
    await ui.click(ui.button('开始运行', dialog))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/runs' && call.body), 'deep run starts')
    const run = calls.find(call => call.route === 'dream/runs' && call.body)
    assert.equal(run.body.provider_id, 'openai')
    assert.equal(run.body.model, 'gpt-5-mini')
    assert.equal(run.body.reasoning_effort, 'high')
    assert.equal(run.body.allow_global_prefs, true)
    assert.equal(run.body.cross_project_read, false)
  } finally {
    await ui.cleanup()
  }
})

test('incremental organize maps skipped states quietly and shows a single error', async () => {
  const calls = []
  let incremental = 0
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[] }
    if (route.startsWith('dream/claims?')) return { claims:[] }
    if (route === 'dream/incremental') {
      incremental += 1
      if (incremental === 1) return { ok:true, status:'unavailable', skipped:'disabled', runs:[] }
      if (incremental === 2) return { ok:true, status:'unavailable', skipped:'llm-unavailable', runs:[] }
      if (incremental === 3) return { ok:true, status:'unavailable', skipped:'front-memory-unavailable', runs:[] }
      if (incremental === 4) throw Object.assign(new Error('busy'), { status:409 })
      if (incremental === 5) throw Object.assign(new Error('upstream failed'), { status:502 })
      return { ok:true, status:'ok', runs:[] }
    }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[data-dream-incremental]'), 'organize new button renders')
    const organize = document.querySelector('[data-dream-incremental]')
    assert.equal(organize.textContent.trim(), '整理新增')
    assert.equal(ui.button('开始深度整理', document), ui.button('开始深度整理', document), 'deep organize remains available')
    assert.ok(ui.button('整理设置', document), 'organize settings remains available')
    const notice = () => document.querySelector('[data-dream-incremental-notice]')
    const error = () => document.querySelector('[data-dream-incremental-error]')
    const clickOrganize = async () => {
      await ui.click(organize)
      await ui.waitFor(() => !organize.disabled, 'organize button enabled again')
    }

    await clickOrganize()
    assert.equal(notice()?.textContent.trim(), '梦境整理未开启')
    assert.equal(error(), null)
    assert.equal(document.querySelectorAll('[role="alert"]').length, 0, 'skipped disabled is a quiet notice')

    await clickOrganize()
    assert.equal(notice()?.textContent.trim(), '未配置模型')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 0, 'skipped llm is a quiet notice')

    await clickOrganize()
    assert.equal(notice()?.textContent.trim(), '档案未启用')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 0, 'skipped archive is a quiet notice')

    await clickOrganize()
    await ui.waitFor(() => error()?.textContent.includes('已有整理任务正在运行'), '409 busy error shown')
    assert.equal(notice(), null, 'error clears the quiet notice')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'single 409 alert')

    await clickOrganize()
    await ui.waitFor(() => error()?.textContent.includes('模型调用失败：upstream failed'), '502 upstream error shown')
    assert.equal(notice(), null, 'error clears the quiet notice')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'single 502 alert')

    await clickOrganize()
    await ui.waitFor(() => notice()?.textContent.trim() === '已整理新增', 'success notice shown')
    assert.equal(error(), null, 'success clears the error')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 0)

    const incrementalCalls = calls.filter(call => call.route === 'dream/incremental')
    assert.equal(incrementalCalls.length, 6)
    assert.ok(incrementalCalls.every(call => call.body && Object.keys(call.body).length === 0), 'incremental posts an empty body')
  } finally {
    await ui.cleanup()
  }
})

test('claim review rejects with version, revises with conversation context, and updates status', async () => {
  const calls = []
  const state = { status:'proposed', version:4, text:'新偏好', reviseCalls:0 }
  const claim2 = { id:'claim-2', scope:'project:test', project:'test', status:state.status, version:state.version, text:state.text,
    file:'context.md', section:'notes', updated_ts:1700000000, evidence:[{ event_id:42 }] }
  const claimDetail2 = () => ({ ...claim2, claim:{ ...claim2 }, run_id:8, versions:[
    { claim_id:'claim-2', version:3, status:'human_confirmed', text:'旧偏好', created_ts:1699990000, reason:'人工确认' },
    { claim_id:'claim-2', version:state.version, status:state.status, text:state.text, created_ts:1700000000, reason:'增量整理' },
  ], evidence:[{ id:2, event_id:42 }], changes:[] })
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[{ id:1, name:'test', events:42, description:'', summary:'', context:'' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[{ id:8, kind:'incremental', status:'ok', trigger:'schedule', scope:'project:test',
      started_ts:1700000000, finished_ts:1700000060, detail:{ stage:'done', applied_count:0 } }] }
    if (route === 'dream/runs/8') return { id:8, kind:'incremental', status:'ok', conversation, detail:{ stage:'done' } }
    if (route.startsWith('dream/claims?')) return { claims:[{ ...claim2, status:state.status, version:state.version, text:state.text }] }
    if (route === 'dream/claims/claim-2') return claimDetail2()
    if (route === 'dream/claims/claim-2/confirm') throw Object.assign(new Error('version conflict'), { status:409 })
    if (route === 'dream/claims/claim-2/reject') {
      state.status = 'rejected'
      return { ok:true, claim:{ ...claim2, status:'rejected', version:state.version } }
    }
    if (route === 'dream/claims/claim-2/revise') {
      state.reviseCalls += 1
      if (state.reviseCalls === 2) throw Object.assign(new Error('upstream down'), { status:502 })
      state.version += 1
      state.text = '新偏好（修订）'
      return { ok:true, claim:{ ...claim2, status:state.status, version:state.version, text:state.text }, run_id:8, reply:'已按意见修订',
        conversation:[...conversation, { role:'user', content:'请改得更简洁' }, { role:'assistant', content:'已按意见修订。' }] }
    }
    if (route === 'mem/events/42') return { id:42, ts:1700000000, text:'原文' }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[data-claim-id="claim-2"]'), 'claim row renders')
    assertUnifiedControls(document.querySelector('.ems-dream-wrap'), 'dreaming page')
    const row = () => document.querySelector('[data-claim-id="claim-2"]')
    assert.ok(row().textContent.includes('待确认提案'))
    assert.ok(row().textContent.includes('版本 v4'))
    const dialog = () => [...document.querySelectorAll('[role="dialog"]')].at(-1)

    // Details: conversation view starts collapsed, is secret-free, and uses the top-level run_id.
    await ui.click(row().querySelector('[data-claim-action="details"]'))
    await ui.waitFor(() => dialog()?.querySelector('[data-conversation="claim"] .ems-conversation-msg'), 'claim conversation renders')
    const detailConvo = dialog().querySelector('[data-conversation="claim"]')
    assert.equal(detailConvo.tagName, 'DETAILS')
    assert.equal(detailConvo.open, false)
    assert.equal(detailConvo.querySelector('summary').textContent.trim(), '对话过程 · 5')
    assert.ok(detailConvo.textContent.includes('先检索相关事件'))
    assert.ok(detailConvo.textContent.includes('找到 1 条相关事件。'))
    assert.equal(detailConvo.textContent.includes('sk-secret'), false, 'claim conversation never leaks keys')
    assertUnifiedControls(dialog(), 'claim dialog')
    await ui.click(dialog().querySelector('[aria-label="关闭"]'))
    await ui.flush(40)

    // Revise lives inside the details dialog: starts in conversation context, sends the rendered version, appends the reply.
    await ui.click(row().querySelector('[data-claim-action="details"]'))
    await ui.waitFor(() => dialog()?.querySelector('[data-claim-revise]'), 'details dialog opens for revise')
    await ui.click(dialog().querySelector('[data-claim-revise]'))
    await ui.waitFor(() => dialog()?.querySelector('[data-claim-revise-form]'), 'revise form opens')
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1, 'revise reuses a single dialog')
    const reviseConvo = dialog().querySelector('[data-conversation="claim-revise"]')
    assert.ok(reviseConvo, 'revise view renders conversation')
    assert.equal(reviseConvo.open, false, 'revise view keeps conversation collapsed by default')
    assert.equal(reviseConvo.querySelector('summary').textContent.trim(), '对话过程 · 5')
    await ui.waitFor(() => reviseConvo.textContent.includes('先检索相关事件'), 'revise conversation loads')
    assert.equal(reviseConvo.textContent.includes('sk-secret'), false, 'revise conversation never leaks keys')
    assert.equal(dialog().querySelector('[data-claim-revise-submit]').disabled, true, 'empty revision cannot be submitted')
    await ui.setValue(dialog().querySelector('[data-claim-revise-input]'), '请改得更简洁')
    await ui.waitFor(() => !dialog().querySelector('[data-claim-revise-submit]').disabled, 'revision submit enables')
    await ui.click(dialog().querySelector('[data-claim-revise-submit]'))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-2/revise'), 'revise request sent')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-2/revise').body, { version:4, question:'请改得更简洁' })
    await ui.waitFor(() => dialog().querySelector('[data-claim-revise-reply]')?.textContent.includes('已按意见修订'), 'revise reply shown')
    assert.ok(dialog().querySelector('.ems-dream-text').textContent.includes('新偏好（修订）'), 'claim text updates in place')
    assert.ok(dialog().textContent.includes('版本 5'), 'claim version updates')
    await ui.waitFor(() => dialog().querySelector('[data-conversation="claim-revise"]').textContent.includes('已按意见修订。'), 'new conversation turn appended')
    assert.equal(dialog().querySelector('[data-conversation="claim-revise"] summary').textContent.trim(), '对话过程 · 7')

    // Second revise fails with a single 502 alert and keeps the updated claim.
    await ui.setValue(dialog().querySelector('[data-claim-revise-input]'), '再改一次')
    await ui.waitFor(() => !dialog().querySelector('[data-claim-revise-submit]').disabled, 'second revision enables')
    await ui.click(dialog().querySelector('[data-claim-revise-submit]'))
    await ui.waitFor(() => dialog().querySelector('[data-claim-error]')?.textContent.includes('模型调用失败：upstream down'), '502 revise error shown')
    assert.deepEqual(calls.filter(call => call.route === 'dream/claims/claim-2/revise').at(-1).body, { version:5, question:'再改一次' })
    assert.equal(dialog().querySelectorAll('[role="alert"]').length, 1, 'single revise error')
    assert.equal(dialog().querySelector('[data-claim-revise-reply]'), null, 'reply clears for the failed revision')
    assert.ok(dialog().querySelector('.ems-dream-text').textContent.includes('新偏好（修订）'), 'failed revision keeps the prior claim text')
    await ui.click(document.querySelector('[aria-label="关闭"]'))
    await ui.flush(40)

    // Row reflects the revised claim and the 409 confirm error stays a single alert.
    await ui.waitFor(() => row()?.textContent.includes('新偏好（修订）'), 'claim row refreshed after revise')
    assert.ok(row().textContent.includes('版本 v5'))
    await ui.click(row().querySelector('[data-claim-confirm]'))
    await ui.waitFor(() => document.querySelector('.ems-dream-review .ems-error')?.textContent.includes('版本已过期，条目已被更新，请刷新后重试。'), '409 confirm message shown')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-2/confirm').body, { version:5 })
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'single confirm conflict alert')
    assert.ok(row().textContent.includes('新偏好（修订）'), 'stale confirm keeps the refreshed row')

    // Inline reject confirmation sends the rendered version and optional reason.
    await ui.click(row().querySelector('[data-claim-action="reject"]'))
    await ui.waitFor(() => row().querySelector('[data-claim-reject-confirm]'), 'inline reject confirmation opens')
    assert.equal(document.querySelector('.ems-dream-review .ems-error'), null, 'new action clears the previous error')
    assertUnifiedControls(row(), 'inline reject confirmation')
    await ui.setValue(row().querySelector('[data-claim-reject-reason]'), '重复提案')
    await ui.click(row().querySelector('[data-claim-reject-confirm-submit]'))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-2/reject'), 'reject sent')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-2/reject').body, { version:5, reason:'重复提案' })
    await ui.waitFor(() => row()?.textContent.includes('已驳回'), 'rejected status refreshes')
    await ui.waitFor(() => !row()?.querySelector('[data-claim-reject-confirm]'), 'inline reject confirmation closes')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 0, 'reject success leaves no alert')
    assert.equal(row().querySelector('[data-claim-action="reject"]').disabled, true, 'rejected claim cannot be rejected again')
    assert.equal(row().querySelector('[data-claim-confirm]').disabled, true, 'rejected claim cannot be confirmed again')
  } finally {
    await ui.cleanup()
  }
})

test('detached 409 shows the manual-edit detached message instead of stale version', async () => {
  const calls = []
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[] }
    if (route.startsWith('dream/claims?')) return { claims:[claim] }
    if (route === 'dream/claims/claim-1/confirm') {
      throw Object.assign(new Error('managed Markdown no longer matches this claim; marked detached'),
        { status:409, details:{ status:'detached' } })
    }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[data-claim-id="claim-1"]'), 'claim row renders')
    await ui.click(document.querySelector('[data-claim-id="claim-1"] [data-claim-confirm]'))
    await ui.waitFor(() => document.querySelector('.ems-dream-review .ems-error')?.textContent.includes('档案已被手动修改，已跳过自动改写并脱离托管。'), 'detached conflict message shown')
    const text = document.querySelector('.ems-dream-review .ems-error').textContent
    assert.equal(text.includes('版本已过期'), false, 'detached conflict is not reported as stale version')
    assert.equal(document.querySelectorAll('[role="alert"]').length, 1, 'single detached conflict alert')
  } finally {
    await ui.cleanup()
  }
})

test('dreaming review supports bulk confirm and bulk reject with partial failure handling', async () => {
  const calls = []
  let failRejectId = ''
  const reviewClaims = [
    { id:'bulk-1', scope:'project:test', project:'test', status:'pending', version:2, text:'条目一', file:'context.md', section:'facts', updated_ts:1700000000, evidence:[{ event_id:1 }] },
    { id:'bulk-2', scope:'project:test', project:'test', status:'proposed', version:3, text:'条目二', file:'context.md', section:'facts', updated_ts:1700000001, evidence:[{ event_id:2 }] },
    { id:'bulk-3', scope:'project:test', project:'test', status:'human_confirmed', version:4, text:'已确认条目', file:'context.md', section:'facts', updated_ts:1700000002, evidence:[{ event_id:3 }] },
  ]
  let currentClaims = reviewClaims
  let claimsLoads = 0
  const api = async (route, body) => {
    calls.push({ route, body })
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[{ id:1, name:'test', events:3, description:'', summary:'', context:'' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'status') return { ok:true, backends:[], runs:[] }
    if (route === 'dream/status') return { enabled:true, llm_configured:true, scopes:[] }
    if (route === 'dream/runs?limit=20') return { runs:[] }
    if (route.startsWith('dream/claims?')) { claimsLoads += 1; return { claims:currentClaims } }
    if (route.endsWith('/confirm')) return { ok:true }
    if (route.endsWith('/reject')) {
      if (failRejectId && route.includes(`/claims/${failRejectId}/reject`)) {
        throw Object.assign(new Error('version conflict'), { status:409 })
      }
      return { ok:true }
    }
    return {}
  }
  const ui = mount(api)
  try {
    await ui.render()
    await ui.flush(30)
    await ui.click(document.querySelector('.ems-command [data-segment="dreaming"]'))
    await ui.waitFor(() => document.querySelector('[data-claim-id="bulk-1"]'), 'bulk claims render')

    const confirmBtn = () => document.querySelector('[data-claim-bulk-confirm]')
    const rejectBtn = () => document.querySelector('[data-claim-bulk-reject]')
    assert.equal(confirmBtn().disabled, false)
    assert.equal(rejectBtn().disabled, false)

    // Bulk confirm only targets pending + proposed (2 items), skipping human_confirmed.
    await ui.click(confirmBtn())
    await ui.waitFor(() => document.querySelector('[data-claim-bulk-panel="confirm"]'), 'bulk confirm panel opens')
    assert.ok(document.querySelector('[data-claim-bulk-panel="confirm"]').textContent.includes('2 条待审核内容'))
    const loadsBeforeConfirm = claimsLoads
    await ui.click(document.querySelector('[data-claim-bulk-submit="confirm"]'))
    await ui.waitFor(() => claimsLoads > loadsBeforeConfirm, 'claims reload after bulk confirm')
    const confirmCalls = calls.filter(call => call.route.endsWith('/confirm'))
    assert.deepEqual(confirmCalls, [
      { route:'dream/claims/bulk-1/confirm', body:{ version:2 } },
      { route:'dream/claims/bulk-2/confirm', body:{ version:3 } },
    ])
    assert.equal(document.querySelector('[data-claim-bulk-panel]'), null, 'panel closes after bulk confirm')

    // Bulk reject with reason and partial 409 failure.
    failRejectId = 'bulk-2'
    await ui.click(rejectBtn())
    await ui.waitFor(() => document.querySelector('[data-claim-bulk-panel="reject"]'), 'bulk reject panel opens')
    assertUnifiedControls(document.querySelector('[data-claim-bulk-panel="reject"]'), 'bulk reject panel')
    await ui.setValue(document.querySelector('[data-claim-bulk-reject-reason]'), '批量清理')
    const loadsBeforeReject = claimsLoads
    await ui.click(document.querySelector('[data-claim-bulk-submit="reject"]'))
    await ui.waitFor(() => document.querySelector('.ems-dream-review .ems-error'), 'partial failure alert renders')
    assert.match(document.querySelector('.ems-dream-review .ems-error').textContent, /已驳回 1\/2 条，1 条失败：/)
    assert.ok(claimsLoads > loadsBeforeReject, 'claims reload even on partial failure')
    const rejectCalls = calls.filter(call => call.route.endsWith('/reject'))
    assert.deepEqual(rejectCalls, [
      { route:'dream/claims/bulk-1/reject', body:{ version:2, reason:'批量清理' } },
      { route:'dream/claims/bulk-2/reject', body:{ version:3, reason:'批量清理' } },
    ])

    // When no reviewable claims remain, both bulk buttons are disabled.
    currentClaims = [reviewClaims[2]]
    await ui.click(ui.button('刷新', document.querySelector('.ems-dream-review')))
    await ui.waitFor(() => confirmBtn().disabled && rejectBtn().disabled, 'bulk buttons disable when nothing is reviewable')
  } finally {
    await ui.cleanup()
  }
})
