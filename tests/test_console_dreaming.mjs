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
  versions:[
    { claim_id:'claim-1', version:1, status:'human_confirmed', text:'旧偏好', created_ts:1699990000, reason:'人工确认' },
    { claim_id:'claim-1', version:2, status:'pending', text:'用中文回答', created_ts:1700000000, reason:'增量整理' },
  ],
  evidence:[{ id:1, event_id:42 }],
  changes:[],
}
const deepRun = {
  id:7, kind:'deep', status:'ok', trigger:'deep', scope:'project:test', started_ts:1700000000, finished_ts:1700000100,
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
    assert.ok(archive.textContent.includes('01 / PREFERENCES'))
    assert.ok(archive.textContent.includes('02 / PROJECTS'))
    assert.ok(archive.textContent.includes('03 / PULSE'))
    assert.ok(!archive.textContent.includes('05 / DREAMING'))
    assert.ok(!archive.textContent.includes('增量梦境'))
    assert.equal(archive.querySelector('[data-tour="dream-review"]'), null)

    // Dreaming is its own space with a status capsule, actions, and both cards.
    await ui.click(segments.find(node => node.dataset.segment === 'dreaming'))
    await ui.waitFor(() => document.querySelector('.ems-dream-claim'), 'pending claims load')
    const dreaming = document.querySelector('[data-space="dreaming"]')
    assert.match(dreaming.querySelector('.ems-dream-capsule').textContent, /自动整理已开启|条待整理|条待审核/)
    assert.ok(ui.button('开始深度整理', dreaming))
    assert.ok(ui.button('整理设置', dreaming))
    assert.ok(dreaming.textContent.includes('01 / REVIEW'))
    assert.ok(dreaming.textContent.includes('02 / TIMELINE'))
    assert.ok(dreaming.textContent.includes('深度整理'))
    assert.ok(dreaming.textContent.includes('自动整理'))
    // Default filter asks for pending items only; project filter is available.
    const claimsRequest = requests.find(call => call.route.startsWith('dream/claims?'))
    assert.ok(claimsRequest.route.includes('status=pending,candidate,proposed'))
    assert.ok(claimsRequest.route.includes('limit=200'))
    assert.ok(dreaming.querySelector('[aria-label^="审核状态"]'))
    assert.ok(dreaming.querySelector('[aria-label^="项目"]'))

    // Direct confirm carries the version rendered on the row.
    await ui.click(document.querySelector('[data-claim-confirm]'))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-1/confirm'), 'direct confirm fires')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-1/confirm').body, { version:2 })

    // Direct restore stays one click, and details opens the solid dialog.
    await ui.flush(30)
    await ui.click(document.querySelector('[data-claim-action="restore"]'))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/claims/claim-1/restore'), 'direct restore fires')
    assert.deepEqual(calls.find(call => call.route === 'dream/claims/claim-1/restore').body, {})
    await ui.flush(30)
    await ui.click(document.querySelector('[data-claim-action="details"]'))
    await ui.waitFor(() => document.querySelector('[role="dialog"]'), 'claim detail opens')
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('旧偏好'))
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('#42'))
    assertUnifiedControls(document.querySelector('[role="dialog"]'), 'claim detail')
    await ui.click(document.querySelector('[aria-label="关闭"]'))
    await ui.flush(20)

    // Timeline opens the entity dialog for both deep and automatic runs.
    await ui.click(document.querySelector('[data-run-id="7"]'))
    await ui.waitFor(() => document.querySelector('[role="dialog"]')?.textContent.includes('待处理提案'), 'run detail loads')
    assert.ok(document.querySelector('[role="dialog"]').textContent.includes('新条目'))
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
    assert.ok(settings.textContent.includes('运行与配置'))
    assert.ok(settings.textContent.includes('01 / SERVICE') || settings.textContent.includes('服务与调度'))
    assert.ok(settings.textContent.includes('02 / MODELS') || settings.textContent.includes('模型与后端'))
    assert.ok(settings.textContent.includes('03 / BUDGET') || settings.textContent.includes('记忆预算'))
    assert.ok(dreamConfig)
    assert.equal(dreamConfig.querySelector('[data-dream-model-select]').value, 'local::local-model')
    assert.equal(dreamConfig.querySelector('[data-deep-model-select]').value, '__follow__')
    const advanced = dreamConfig.querySelector('details.ems-advanced')
    assert.ok(advanced, 'advanced options are a details block')
    assert.equal(advanced.open, false, 'advanced options start collapsed')
    assert.ok(advanced.querySelector('summary').textContent.includes('高级选项'))
    // Every form control on the Settings page uses the unified form classes.
    assertUnifiedControls(settings, 'settings')
    assert.ok(ui.button('保存', dreamConfig))
    await ui.click(ui.button('保存', dreamConfig))
    await ui.waitFor(() => calls.some(call => call.route === 'config' && call.body), 'config save sent')
    const saved = calls.find(call => call.route === 'config' && call.body)
    assert.equal(saved.body.dreaming.enabled, true)
    assert.equal(saved.body.dreaming.llm.api_key_env, 'TEST_KEY')
    assert.equal(saved.body.dreaming.llm.provider_id, 'local')
    assert.equal(saved.body.dreaming.llm.model, 'local-model')
    assert.equal(saved.body.dreaming.providers.length, 2)
    assert.equal(saved.body.dreaming.deep_llm, null)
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

test('provider manager CRUD, active/deep models, and reasoning effort save cleanly', async () => {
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
    await ui.waitFor(() => document.querySelector('[data-settings-section="dreaming"]'), 'dreaming config card renders')
    let dreamConfig = document.querySelector('[data-settings-section="dreaming"]')
    assert.equal(dreamConfig.querySelector('.ems-provider-count').textContent.trim(), '2 个端点')
    await ui.click(ui.button('管理模型与端点', dreamConfig))
    await ui.waitFor(() => document.querySelector('[data-provider-manager]'), 'provider manager opens')
    const manager = document.querySelector('[data-provider-manager]')
    assertUnifiedControls(manager, 'provider manager')
    assert.ok(manager.querySelector('[data-provider-id="local"]'))
    assert.ok(manager.querySelector('[data-provider-id="openai"]').textContent.includes('已保存密钥'))

    await ui.click(ui.button('新增端点', manager))
    await ui.waitFor(() => manager.querySelector('.ems-provider-form'), 'provider editor opens')
    const form = manager.querySelector('.ems-provider-form')
    const field = name => form.querySelector(`[data-provider-field="${name}"]`)
    await ui.setValue(field('name'), 'Anthropic')
    await ui.setValue(field('protocol'), 'anthropic')
    await ui.setValue(field('base_url'), 'https://api.anthropic.com')
    await ui.setValue(field('path'), '/v1/messages')
    await ui.setValue(field('api_key_env'), 'ANTHROPIC_API_KEY')
    await ui.setValue(field('api_key'), 'sk-test')
    await ui.click(ui.button('获取模型列表', manager))
    await ui.waitFor(() => calls.some(call => call.route === 'dream/models'), 'models fetched')
    const modelsReq = calls.find(call => call.route === 'dream/models')
    assert.equal(modelsReq.body.protocol, 'anthropic')
    assert.equal(modelsReq.body.base_url, 'https://api.anthropic.com')
    assert.equal(modelsReq.body.path, '/v1/messages')
    assert.equal(modelsReq.body.api_key, 'sk-test')
    assert.equal(modelsReq.body.timeout, 120)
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
    await ui.waitFor(() => manager.querySelector('.ems-provider-notice')?.textContent.includes('123 ms'), 'probe notice shows latency')
    await ui.click(ui.button('保存端点', manager))
    await ui.waitFor(() => calls.some(call => call.route === 'config' && call.body?.dreaming?.providers), 'provider config saved')
    await ui.waitFor(() => manager.querySelector('[data-provider-id="anthropic"]'), 'new provider row renders')
    const providerSave = calls.find(call => call.route === 'config' && call.body?.dreaming?.providers)
    const added = providerSave.body.dreaming.providers.find(provider => provider.name === 'Anthropic')
    assert.equal(added.id, 'anthropic')
    assert.equal(added.protocol, 'anthropic')
    assert.equal(added.base_url, 'https://api.anthropic.com')
    assert.equal(added.path, '/v1/messages')
    assert.equal(added.api_key_env, 'ANTHROPIC_API_KEY')
    assert.equal(added.api_key, 'sk-test')
    assert.deepEqual(added.models, ['claude-a', 'claude-c'])
    assert.equal(added.timeout, 120)
    assert.equal(added.context_tokens, 262144)
    assert.equal(added.max_output_tokens, 32768)
    assert.equal(Object.hasOwn(providerSave.body.dreaming.providers.find(provider => provider.id === 'openai'), 'api_key'), false)
    assert.ok(manager.querySelector('[data-provider-id="anthropic"]').textContent.includes('已保存密钥'))
    await ui.click(ui.button('关闭', manager))
    await ui.waitFor(() => !document.querySelector('[data-provider-manager]'), 'provider manager closes')

    dreamConfig = document.querySelector('[data-settings-section="dreaming"]')
    assert.equal(dreamConfig.querySelector('.ems-provider-count').textContent.trim(), '3 个端点')
    await ui.setValue(dreamConfig.querySelector('[data-dream-model-select]'), 'openai::gpt-5')
    await ui.waitFor(() => dreamConfig.querySelectorAll('[data-effort-select]')[0].value === 'high', 'active provider effort default applied')
    await ui.setValue(dreamConfig.querySelectorAll('[data-effort-select]')[0], 'low')
    await ui.setValue(dreamConfig.querySelector('[data-deep-model-select]'), 'openai::gpt-5-mini')
    await ui.waitFor(() => dreamConfig.querySelectorAll('[data-effort-select]')[1].value === 'high', 'deep provider effort default applied')
    await ui.setValue(dreamConfig.querySelectorAll('[data-effort-select]')[1], 'xhigh')
    await ui.click(ui.button('保存', dreamConfig))
    await ui.waitFor(() => calls.filter(call => call.route === 'config' && call.body?.dreaming?.llm).length > 0, 'settings config saved')
    const saved = calls.filter(call => call.route === 'config' && call.body?.dreaming?.llm).at(-1).body.dreaming
    assert.equal(saved.llm.provider_id, 'openai')
    assert.equal(saved.llm.model, 'gpt-5')
    assert.equal(saved.llm.protocol, 'openai-responses')
    assert.equal(saved.llm.base_url, 'https://api.openai.com')
    assert.equal(saved.llm.path, '/v1/responses')
    assert.equal(saved.llm.api_key_env, 'OPENAI_API_KEY')
    assert.equal(saved.llm.reasoning_effort, 'low')
    assert.equal(saved.llm.timeout, 120)
    assert.equal(saved.llm.context_tokens, 262144)
    assert.equal(saved.llm.max_output_tokens, 32768)
    assert.equal(saved.deep_llm.provider_id, 'openai')
    assert.equal(saved.deep_llm.model, 'gpt-5-mini')
    assert.equal(saved.deep_llm.reasoning_effort, 'xhigh')
    assert.equal(saved.deep_llm.max_model_calls, 20)
    assert.equal(saved.deep_llm.max_tool_calls, 30)
    assert.equal(saved.providers.length, 3)
    assert.equal(JSON.stringify(saved).includes('"api_key"'), false, 'subsequent settings save never echoes stored keys')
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
    assert.equal(modelSelect.value, '__follow__')
    await ui.setValue(modelSelect, 'openai::gpt-5-mini')
    const effort = dialog.querySelector('[data-effort-select]')
    await ui.waitFor(() => effort.value === '', 'non-follow model allows explicit effort')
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
