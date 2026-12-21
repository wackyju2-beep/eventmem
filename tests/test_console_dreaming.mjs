// Offline interaction tests for the shared Dreaming panel and dialogs.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const fixture = name => require(deps ? join(deps, name) : name)
const { JSDOM } = fixture('jsdom')

test('Dreaming card lists pending claims, confirms versions, saves config, and applies deep proposals', async () => {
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
  const run = {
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
  const config = {
    effective:{ dreaming:{
      enabled:true, events_threshold:30, idle_minutes:60, max_wait_hours:24, custom_prompt:'',
      llm:{ base_url:'http://127.0.0.1:1234', path:'/v1/chat/completions', model:'local-model', api_key_env:'TEST_KEY',
        timeout:90, temperature:0.2, max_model_calls:10, max_tool_calls:30, context_tokens:8192, max_output_tokens:1200 },
    } },
  }
  const calls = []
  const api = async (route, body) => {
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
    if (route === 'dream/runs?limit=20') return { runs:[run] }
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
    if (route === 'dream/runs/7') return run
    if (route === 'dream/runs/7/apply') { calls.push({ route, body }); return { ok:true } }
    return {}
  }

  const root = createRoot(document.getElementById('root'))
  const flush = (ms = 10) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
  const click = async element => {
    assert.ok(element, 'click target exists')
    await act(async () => element.dispatchEvent(new window.MouseEvent('click', { bubbles:true })))
  }
  const button = (text, scope = document) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  try {
    await act(async () => root.render(React.createElement(ConsoleSpaces, {
      api, t:x => x, host:'test', mode:'paper', health:{ instance_id:'x' }, status:{}, renderGraph:() => null,
      renderControl:() => null, cycleTheme:() => {}, restart:() => {}, notify:() => {}, configVersion:0,
    })))
    await flush(20)
    // The Archive copy loads lazily so the existing archive stays free of extra requests until opened.
    await click(button('展开'))
    await flush(30)
    assert.ok(document.body.textContent.includes('增量梦境'))
    assert.ok(document.body.textContent.includes('用中文回答'))
    assert.ok(document.body.textContent.includes('待验证'))

    await click(document.querySelector('.ems-dream-claim'))
    await flush(30)
    assert.ok(document.body.textContent.includes('旧偏好'))
    assert.ok(document.body.textContent.includes('#42'))
    await click(button('确认此版本'))
    await flush(30)
    const confirm = calls.find(call => call.route === 'dream/claims/claim-1/confirm')
    assert.deepEqual(confirm.body, { version:2 })
    await click(document.querySelector('[aria-label="关闭"]'))
    await flush(10)

    await click(button('配置增量'))
    await flush(30)
    assert.ok(document.body.textContent.includes('配置增量梦境'))
    await click(button('保存配置'))
    await flush(30)
    const saved = calls.find(call => call.route === 'config')
    assert.equal(saved.body.dreaming.enabled, true)
    assert.equal(saved.body.dreaming.llm.api_key_env, 'TEST_KEY')
    assert.equal(Object.hasOwn(saved.body.dreaming.llm, 'api_key'), false)

    await click(button('立即深度整理'))
    await flush(480)
    assert.ok(document.body.textContent.includes('预计读取事件'))
    await click(button('开始运行'))
    await flush(30)
    const created = calls.find(call => call.route === 'dream/runs')
    assert.equal(created.body.project, '*')
    assert.equal(created.body.allow_global_prefs, true)
    assert.ok(document.body.textContent.includes('待处理提案'))
    assert.ok(document.body.textContent.includes('新条目'))
    await click(button('应用决策'))
    await flush(30)
    const apply = calls.find(call => call.route === 'dream/runs/7/apply')
    assert.equal(apply.body.revision, 1)
    assert.deepEqual(apply.body.decisions, [{ claim_id:'prop-1', action:'accept' }])
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})
