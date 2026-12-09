/**
 * Render smoke test for adapters/dsh/client.js — the DSH memory console.
 *
 * Loads the real client bundle in a jsdom window with the real React 18, stubs the
 * `__ModuleLoader__` require and the Host ctx, feeds canned daemon payloads through a
 * fetch stub, and exercises archive deep links, engine counters, log filters, and both history previews.
 * Also boots the generated Hermes console with its SDK boundary stubbed.
 *
 * Run from anywhere:  node <this file>
 */
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
const require = createRequire(import.meta.url)
const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const fixture = name => require(deps ? join(deps, name) : name)
const { JSDOM } = fixture('jsdom')
const React = fixture('react')
const { createRoot } = fixture('react-dom/client')
const { jsx, jsxs } = fixture('react/jsx-runtime')
const { act } = React

const CLIENT = new URL('../../adapters/dsh/client.js', import.meta.url)

// ------------------------------------------------------------------ jsdom window
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://127.0.0.1:12467/',
  pretendToBeVisual: true,
})
const { window } = dom
// This smoke follows an existing user's flows; the onboarding suite starts with fresh storage.
window.localStorage.setItem('eventmem.onboarding.v1', 'done')
globalThis.window = window
globalThis.document = window.document
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })
globalThis.HTMLElement = window.HTMLElement
globalThis.Element = window.Element
globalThis.Node = window.Node
globalThis.Event = window.Event
globalThis.MouseEvent = window.MouseEvent
globalThis.getComputedStyle = window.getComputedStyle.bind(window)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
window.IS_REACT_ACT_ENVIRONMENT = true
// No browser/graphics dependency; actual graph filters and React lifecycle still run.
window.HTMLCanvasElement.prototype.getContext = function () {
  return new Proxy({}, { get(target, key) {
    return target[key] ?? (key === 'measureText' ? text => ({ width:String(text).length * 7 }) : () => {})
  } })
}

const failures = []
const check = (cond, message) => {
  if (!cond) failures.push(message)
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${message}`)
}

// ------------------------------------------------------------------ daemon state
const now = Math.floor(Date.now() / 1000)
const state = {
  pairs: 13,
  backend: 'local-judge',
  paused: false,
  backfill: { state: 'idle', pairs: 0, edges: 0, result: null, error: '', started: 0, finished: 0 },
  recall: { user_preferences_chars: 3000, budget_tokens: 600, skeleton_budget: 850, project_context_chars: 4000 },
  pinned: [],
  calls: [],
}

const EDGES = {
  heads_vec_top_k: 10, heads_cos_min: 0.35, margin: 0.2,
  min_conf_change: 0, min_conf_negate: 0, min_conf_repeat: 0,
  min_conf_because: 0, min_conf_refine: 0.9,
  session_heads_top_k: 10, session_recent: 5, unclosed_lessons: 2, decision_skeleton: 5,
  cross_top_k: 5, cross_cos_min: 0.7, poll_seconds: 60,
  schedule: 'interval', schedule_at: '03:30', schedule_weekday: 0,
}

function reply(route, body, method = 'GET') {
  const live = {
    backend: state.backend, pairs: state.pairs, edges: 1, event_index: 2, events_total: 26,
    pairs_planned: 193, since: now - 30, updated: now,
  }
  switch (route) {
    case 'health':
      return { status:'ok', schema:12, pid:181857, instance_id:'fixture', db:'/tmp/fixture.db' }
    case 'mem/archive':
      return { preferences:{ configured:true, text:'# 习惯\n- 实事求是', updated_ts:now }, projects:[{id:1,name:'eventmem',status:'active',created_ts:now - 86400,description:'工作台测试项目',intro:'来自档案的项目元信息',events:1,last:now}], sessions:[{id:'fixture-session',count:1,first:now,last:now}] }
    case 'mem/graph':
      return { events:[{id:1,ts:now,kind:'结果',text:'fixture',project:'eventmem'}], projects:[{id:1,name:'eventmem',status:'active'}] }
    case 'logs':
      return { logs:[{ts:now,name:'fixture',level:'INFO',message:'pass complete'}, {ts:now,name:'fixture',level:'ERROR',message:'engine fixture error'}] }
    case 'i18n':
      return { lang:'en', map:{} }
    case 'status':
      return {
        ok: true, paused: state.paused, busy: true, live,
        backfill: state.backfill,
        runs: [{ ts: now - 600, pairs: 54, edges: 3, backend: 'local-judge' }],
        backends: [{ name: 'local-judge', kind: 'external' }, { name: 'win-autothink-gpu', kind: 'self' }],
        cursor: { behind: 2.6, events: 9 },
        schedule: { mode:'interval',poll_seconds:60 },
      }
    case 'stats':
      return {
        events: 521, edges: 1234, pairs: 4000, newest: now - 120,
        kinds: { 决定: 120, 结果: 200, 教训: 201 }, projects: [{ name: 'eventmem', events: 521, last: now - 120 }],
        failures: { count: 0, last: [] },
      }
    case 'config':
      if (method === 'POST' && body && body.recall) {
        for (const [key, value] of Object.entries(body.recall)) if (!state.pinned.includes(key)) state.recall[key] = value
      }
      return {
        effective: { edges: EDGES, recall: { ...state.recall } },
        overrides: { edges: { margin: 0.2 } },
        file: '/home/user/.hermes/eventmem/settings.yaml',
        writable: true,
      }
    case 'recalibrate/preview':
      check(JSON.stringify(Object.keys(body.edges).sort()) === JSON.stringify(
        ['margin', 'min_conf_because', 'min_conf_change', 'min_conf_negate', 'min_conf_refine', 'min_conf_repeat']),
        'recalibrate/preview gets only the acceptance fields')
      return {
        token: 'tok-recal', added: { 改变: 3, 否定: 0, 重复: 1, 因为: 2, 细化: 0 },
        removed: { 改变: 1, 否定: 0, 重复: 0, 因为: 0, 细化: 0 },
        confidence_updates: 4, skipped: 7, uncovered_jev_edges: 2, manual_deletion_pairs: 1,
      }
    case 'backfill/preview':
      check(!('margin' in body.edges) && body.edges.heads_vec_top_k === 10,
        'backfill/preview gets the candidate fields only')
      return { token: 'tok-back', event_count: 521, observed_pairs: 900, exact_total: null }
    case 'pause':
      state.paused = Boolean(body.paused)
      return { ok: true, paused: state.paused, schedule: {} }
    case 'switch':
      return { ok: true, stopping: true }
    default:
      return {}
  }
}

let fetchCount = 0
globalThis.fetch = window.fetch = async (url, init = {}) => {
  const route = new URL(url, 'http://127.0.0.1:12467/').searchParams.get('path') || ''
  const body = init.body ? JSON.parse(init.body) : {}
  state.calls.push({ route, body })
  fetchCount += 1
  return {
    ok: true,
    status: 200,
    json: async () => reply(route, body, init.method || 'GET'),
    text: async () => JSON.stringify(reply(route, body, init.method || 'GET')),
  }
}

// ------------------------------------------------------- module loader + host ctx
const source = fs.readFileSync(CLIENT, 'utf8')
let mod = null
window.__ModuleLoader__ = { load(definition) { mod = definition } }
// eslint-disable-next-line no-new-func
new Function('window', 'document', source)(window, window.document)
check(Boolean(mod && typeof mod.factory === 'function'), 'client bundle registers a factory')

const requireStub = (id) => {
  if (id === 'react') return React
  if (id === 'react-dom') return { createRoot }
  throw new Error(`unexpected require(${id})`)
}
const plugin = mod.factory(requireStub)

let consoleComponent = null
let iconComponent = null
const localeTables = {}
const ctx = {
  effect(fn) { return fn() },
  locale: {
    register(ns, tables) { localeTables[ns] = tables; return () => {} },
    bind(ns) {
      return (text, params) => {
        const lang = 'zh'
        const table = (localeTables[ns] || {})[lang] || {}
        let out = table[text] === undefined ? text : table[text]
        if (params && typeof params === 'object') {
          for (const [key, value] of Object.entries(params)) out = out.split(`{${key}}`).join(String(value))
        }
        return out
      }
    },
  },
  slots: {
    inject(_name, fn) { fn() },
    register(definition, component) {
      if (definition.name === 'main') consoleComponent = component
      if (definition.name === 'sidebar.panellist') iconComponent = component
      return () => {}
    },
  },
}
plugin.apply(ctx)
check(Boolean(consoleComponent), 'plugin registers the main page')
check(Boolean(iconComponent), 'plugin registers the sidebar icon')

// ------------------------------------------------------------------ render helpers
const root = createRoot(document.getElementById('root'))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const text = () => document.getElementById('root').textContent || ''
const widgets = (selector) => [...document.querySelectorAll(selector)]
const byText = (selector, label) => widgets(selector).find((node) => node.textContent.trim() === label)
const cardOf = (title) => widgets('.emc-card').find((card) =>
  card.querySelector('.emc-card-head h3') && card.querySelector('.emc-card-head h3').textContent.trim() === title)

async function settle(ms = 120) {
  await act(async () => { await sleep(ms) })
}

async function main() {
  await act(async () => { root.render(React.createElement(consoleComponent, { tr: ctx.locale.bind('eventmem') })) })
  await settle(200)

  check(widgets('.ems-command [data-segment]').map(node => node.textContent).join('/') === '档案/星图/引擎', 'three primary spaces replace the legacy tabs')
  await act(async () => { document.querySelector('.ems-identity > button').click() })
  check(text().includes('/tmp/fixture.db') && text().includes('181857'), 'daemon status popover shows real database and pid')
  await act(async () => { byText('.ems-health-pop button', '重启服务').click() })
  check(Boolean(document.querySelector('.ems-veil.center [role="dialog"]')), 'restart uses the shared confirmation dialog')
  await act(async () => { byText('.ems-dialog-actions button', '取消').click() })
  check(document.activeElement === document.querySelector('.ems-identity > button') && !state.calls.some(call => call.route === 'restart'), 'cancel restores badge focus and sends no restart')
  check(text().includes('实事求是') && text().includes('工作台测试项目'), 'archive reads preferences and real project metadata')
  check(widgets('.ems-spectrum span').length === 3 && text().includes('38.4%'), 'spectrum consumes archived Chinese kind keys and renders proportions')
  await act(async () => { document.querySelector('.ems-project').click() })
  check(text().includes('来自档案的项目元信息'), 'project opens its real details')
  await act(async () => { byText('.ems-drawer button', '在星图中探索 →').click() })
  check(document.querySelector('.em-atlas')?.dataset.view === 'chart' && text().includes('项目 · eventmem'), 'archive deep link enters the project galaxy')
  await act(async () => { byText('.ems-command button', '档案').click() })
  await act(async () => { widgets('.ems-kind').find(button => button.querySelector('.ems-kind-name').textContent === '结果').click() })
  check(byText('.em-atlas-kinds button', '结果')?.getAttribute('aria-pressed') === 'true' && byText('.em-atlas-kinds button', '决定')?.getAttribute('aria-pressed') === 'false', 'kind deep link applies the actual stored enum')
  await act(async () => { byText('.ems-command button', '引擎').click() })
  check(text().includes('180') && text().includes('2/26') && text().includes('local-judge'), 'engine shows live progress, remaining pairs, and active backend')
  const budget = document.querySelector('.ems-budget')
  check(Boolean(budget), 'engine exposes the memory budget card')
  const budgetFields = budget ? [...budget.querySelectorAll('input[data-budget]')] : []
  check(budgetFields.length === 4, 'budget card edits four recall keys')
  const budgetValues = Object.fromEntries(budgetFields.map(field => [field.dataset.budget, field.value]))
  check(budgetValues.user_preferences_chars === '3000' && budgetValues.budget_tokens === '600' &&
    budgetValues.skeleton_budget === '850' && budgetValues.project_context_chars === '4000',
    'budget card reads config.effective.recall')
  const setField = async (key, value) => {
    const field = [...document.querySelectorAll('.ems-budget input[data-budget]')].find(node => node.dataset.budget === key)
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles:true }))
    })
  }
  await setField('budget_tokens', '900')
  await act(async () => { byTextIn(document.querySelector('.ems-budget'), '.ems-button', '保存预算').click() })
  await settle(200)
  const budgetCalls = state.calls.filter(call => call.route === 'config' && call.body && call.body.recall)
  check(budgetCalls.length === 1 && JSON.stringify(budgetCalls[0].body) === JSON.stringify({ recall: { budget_tokens: 900 } }),
    'budget save posts only the changed recall fields')
  await setField('skeleton_budget', '50')
  const budgetCallsBefore = budgetCalls.length
  await act(async () => { byTextIn(document.querySelector('.ems-budget'), '.ems-button', '保存预算').click() })
  await settle(150)
  check(state.calls.filter(call => call.route === 'config' && call.body && call.body.recall).length === budgetCallsBefore,
    'invalid token budget never reaches the daemon')
  check(document.querySelector('.ems-budget').textContent.includes('≥100'), 'invalid token budget is explained inline')
  state.pinned = ['skeleton_budget']
  await setField('skeleton_budget', '950')
  await act(async () => { byTextIn(document.querySelector('.ems-budget'), '.ems-button', '保存预算').click() })
  await settle(200)
  check(document.querySelector('.ems-budget').textContent.includes('宿主覆盖') &&
    document.querySelector('.ems-budget').textContent.includes('skeleton_budget=850'),
    'host override is surfaced instead of claiming the patch applied')
  state.pinned = []
  await act(async () => { byText('.ems-engine-switch button', '实时日志').click() })
  check(text().includes('engine fixture error') && text().includes('pass complete'), 'logs read the daemon ring')
  await act(async () => { byText('.ems-terminal-tools button', 'ERROR').click() })
  check(text().includes('engine fixture error') && !text().includes('pass complete'), 'log severity filter isolates ERROR rows')
  await act(async () => { byText('.ems-engine-switch button', '运行控制').click() })
  await act(async () => { byText('.ems-runtime button', '配置与历史重算').click() })
  for (const title of ['自动运行', '预设（每轮问多少对）', '候选选择与成本', '关系接受条件', '历史关系重校准', '历史候选补算', '说明']) {
    check(Boolean(cardOf(title)), `schedule has the 「${title}」 card`)
  }
  check(!cardOf('Tier 明细'), 'the old single 「Tier 明细」 card is gone')
  check(Boolean(byText('.emc-btn', '暂停全部判断')), 'pause lives on the schedule page')
  check(!byText('.ems-command button', '暂停全部判断'), 'the header does not duplicate the pause button')

  // 关系接受条件：margin + 五个最低置信度
  const accept = cardOf('关系接受条件')
  check(accept.querySelectorAll('input[type=number]').length === 6, 'acceptance card has six thresholds')
  check(accept.textContent.includes('有未保存的改动') === false && accept.textContent.includes('已保存'),
    'acceptance card reports its saved state')

  // 重校准预览：只发接受字段
  const recal = cardOf('历史关系重校准')
  await act(async () => { byTextIn(recal, '.emc-btn', '预览历史').click() })
  await settle(250)
  check(state.calls.some((call) => call.route === 'recalibrate/preview'), 'preview history POSTs recalibrate/preview')
  const recalPre = recal.querySelector('pre.emc-log')
  check(Boolean(recalPre) && recalPre.textContent.includes('改变：新增 3，删除 1'), 'preview renders the per-relation delta')
  check(Boolean(recalPre) && recalPre.textContent.includes('置信度更新的边：4'), 'preview renders confidence updates')
  const applyBtn = byTextIn(cardOf('历史关系重校准'), '.emc-btn', '应用历史重校准')
  check(applyBtn && !applyBtn.disabled, 'apply becomes available once a preview exists')

  // 补算预览：只发候选字段
  const backfill = cardOf('历史候选补算')
  await act(async () => { byTextIn(backfill, '.emc-btn', '预览历史').click() })
  await settle(250)
  check(state.calls.some((call) => call.route === 'backfill/preview'), 'preview history POSTs backfill/preview')
  check(backfill.textContent.includes('521 条') && backfill.textContent.includes('900 个候选对'),
    'backfill preview renders the observed candidate count')
  check(backfill.textContent.includes('尚无补算任务'), 'backfill progress line is shown')

  // 暂停：走 /api/pause
  await act(async () => { byText('.emc-btn', '暂停全部判断').click() })
  await settle(200)
  check(state.calls.some((call) => call.route === 'pause' && call.body.paused === true), 'pause POSTs /api/pause {paused:true}')

  // 保存未来设置：不发历史操作
  const before = state.calls.filter((call) => call.route === 'config' && call.body.edges).length
  await act(async () => { byTextIn(cardOf('候选选择与成本'), '.emc-btn', '仅保存未来设置').click() })
  await settle(200)
  const after = state.calls.filter((call) => call.route === 'config' && call.body.edges).length
  check(after === before + 1, 'save sends /api/config with edges')
  check(!state.calls.some((call) => call.route === 'recalibrate/apply' || call.route === 'backfill/start'),
    'saving never starts a history operation')

  await act(async () => { document.querySelector('.ems-drawer-head button[aria-label="关闭"]').click() })
  await act(async () => { byTextIn(document.querySelector('.ems-runtime'), 'button', '应用切换并排队重算').click() })
  check(state.calls.some(call => call.route === 'switch'), 'engine wires queue to the existing switch endpoint')

  // Run the shipped Hermes bundle, stubbing only host imports and transport.
  const hermes = fs.readFileSync(new URL('../../adapters/hermes/desktop-plugins/eventmem-gui/plugin.js', import.meta.url), 'utf8')
  const factory = new Function('React', 'jsx', 'jsxs', 'ROUTES_AREA', 'STATUSBAR_AREAS', 'Tip', 'haptic', 'host',
    hermes.replace(/^import .+$/gm, '').replace('export default {', 'return {'))
  const built = factory(React, jsx, jsxs, 'routes', {right:'right'}, 'span', () => {}, {})
  let page, dispose
  built.register({ rest:async (route, options) => reply(route.slice(5), options?.body, options?.method || 'GET'),
    onDispose:fn => { dispose = fn }, register:entry => { if (entry.area === 'routes') page = entry } })
  await act(async () => { root.render(page.render()) })
  check(widgets('.ems-command [data-segment]').map(node => node.textContent).join('/') === 'Archive/Star chart/Engine', 'Hermes bundle boots and renders the same localized spaces')
  check(text().includes('工作台测试项目'), 'Hermes Console uses the actual archive transport path')
  await act(async () => { byText('.ems-command button', 'Engine').click() })
  check(Boolean(document.querySelector('.ems-budget')) && document.querySelector('.ems-budget').textContent.includes('Memory budget'),
    'Hermes Engine shares the localized memory budget card')
  await act(async () => { byText('.ems-engine-switch button', 'Live logs').click() })
  check(text().includes('engine fixture error'), 'Hermes Engine reaches the shared terminal')
  dispose()

  console.log(`\n${failures.length ? `${failures.length} FAILED` : 'SMOKE PASS'}`)
  if (failures.length) for (const failure of failures) console.log(' - ' + failure)
  await act(async () => { root.unmount() })
  process.exit(failures.length ? 1 : 0)
}

/** First button with this exact label inside `root`. */
function byTextIn(root, selector, label) {
  return [...root.querySelectorAll(selector)].find((node) => node.textContent.trim() === label)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
