'use strict'
// 自动运行卡片的模式契约：哪些字段该出现、隐藏字段怎么保存、切回定时模式怎么回显。
// 两个宿主（DSH 记忆控制台 / Hermes 记忆后台）各渲染真实组件，不复制实现。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const ROOT = path.join(__dirname, '..')
const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = name => require(deps ? path.join(deps, name) : name)

const ALL_EDGE_KEYS = [
  'heads_vec_top_k', 'heads_cos_min', 'margin', 'min_conf_change', 'min_conf_negate', 'min_conf_repeat',
  'min_conf_because', 'min_conf_refine', 'session_heads_top_k', 'session_recent', 'unclosed_lessons',
  'decision_skeleton', 'cross_top_k', 'cross_cos_min', 'poll_seconds', 'schedule', 'schedule_at', 'schedule_weekday',
]
const EDGES = {
  heads_vec_top_k: 10, heads_cos_min: 0.35, margin: 0.15,
  min_conf_change: 0, min_conf_negate: 0, min_conf_repeat: 0, min_conf_because: 0, min_conf_refine: 0,
  session_heads_top_k: 10, session_recent: 3, unclosed_lessons: 2, decision_skeleton: 5,
  cross_top_k: 3, cross_cos_min: 0.7, poll_seconds: 60,
  schedule: 'interval', schedule_at: '04:20', schedule_weekday: 0,
}

// ------------------------------------------------------------------ jsdom / React
const { JSDOM } = load('jsdom')
const dom = new JSDOM(
  '<!doctype html><html><body><div id="dsh"></div><div id="hermes"></div></body></html>',
  { url: 'http://127.0.0.1:12467/', pretendToBeVisual: true })
const { window } = dom
// Exercise schedule controls after first-run onboarding; the tour has its own interaction tests.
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
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
window.HTMLCanvasElement.prototype.getContext = function () {
  return new Proxy({}, { get(target, key) {
    return target[key] ?? (key === 'measureText' ? text => ({ width: String(text).length * 7 }) : () => {})
  } })
}

const React = load('react')
const { createRoot } = load('react-dom/client')
const { jsx, jsxs } = load('react/jsx-runtime')
const { act } = React

const tick = (ms = 30) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
const click = async node => act(async () => { node.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
const typeInto = async (node, value) => act(async () => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(node, value)
  node.dispatchEvent(new window.Event('input', { bubbles: true }))
})
const byText = (scope, selector, label) => [...scope.querySelectorAll(selector)].find(node => node.textContent.trim() === label)

/** 点开卡片里的第 index 个自绘下拉，选中 label。 */
async function choose(card, index, label) {
  const select = card.querySelectorAll('.ems-select')[index]
  assert.ok(select, `selector ${index} exists in the schedule card`)
  await click(select.querySelector(':scope > button'))
  const option = byText(select, '.ems-select-list button', label)
  assert.ok(option, `option 「${label}」 is offered`)
  await click(option)
}

const DSH_MODES = {
  immediate: { label: '新事件到达后立即执行', fields: [], inputs: [] },
  interval: { label: '每 N 分钟检查一次（有新事件才跑）', fields: ['间隔（秒）'], inputs: ['number'] },
  daily: { label: '每天固定时间', fields: ['时间'], inputs: ['time'] },
  weekly: { label: '每周固定一天', fields: ['时间', '星期'], inputs: ['time'] },
  off: { label: '关闭自动运行（只用按钮）', fields: [], inputs: [] },
}

function dshCard() {
  return [...document.querySelectorAll('.emc-card')].find(card => {
    const heading = card.querySelector('.emc-card-head h3')
    return heading && heading.textContent.trim() === '自动运行'
  })
}

// ------------------------------------------------------------------ DSH host
async function bootDsh(initialEdges) {
  const edges = { ...initialEdges }
  const calls = []
  const reply = payload => ({ ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) })
  const now = Math.floor(Date.now() / 1000)
  const replyFor = route => {
    switch (route) {
      case 'health': return { status: 'ok', schema: 12, pid: 1, instance_id: 'fixture', db: '/tmp/fixture.db' }
      case 'status': return {
        ok: true, paused: false, busy: false,
        live: { pairs: 1, edges: 1, event_index: 1, events_total: 2, since: now - 10, updated: now },
        backfill: { state: 'idle', pairs: 0, edges: 0, result: null, error: '', started: 0, finished: 0 },
        runs: [], backends: [], cursor: {}, schedule: { mode: 'interval', poll_seconds: 60 },
      }
      case 'stats': return { events: 2, edges: 1, pairs: 1, kinds: {}, projects: [], failures: { count: 0, last: [] } }
      case 'mem/archive': return { preferences: { configured: false, text: '', updated_ts: now }, projects: [], sessions: [] }
      case 'logs': return { logs: [] }
      case 'i18n': return { lang: 'zh', map: {} }
      default: return {}
    }
  }
  globalThis.fetch = window.fetch = async (url, init = {}) => {
    const route = new URL(url, 'http://127.0.0.1:12467/').searchParams.get('path') || ''
    if (route === 'config') {
      if (init.body) {
        const body = JSON.parse(init.body)
        calls.push(body)
        for (const [key, value] of Object.entries(body.edges || {})) if (value !== null) edges[key] = value
      }
      return reply({
        effective: { edges: { ...edges }, recall: { user_preferences_chars: 3000, budget_tokens: 600, skeleton_budget: 850, project_context_chars: 4000 } },
        overrides: { edges: {} }, file: '/tmp/settings.yaml', writable: true,
      })
    }
    return reply(replyFor(route))
  }

  const source = fs.readFileSync(path.join(ROOT, 'adapters', 'dsh', 'client.js'), 'utf8')
  let mod = null
  window.__ModuleLoader__ = { load(definition) { mod = definition } }
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', source)(window, window.document)
  assert.ok(mod && typeof mod.factory === 'function', 'client bundle registers a factory')
  const plugin = mod.factory(id => {
    if (id === 'react') return React
    if (id === 'react-dom') return { createRoot }
    throw new Error(`unexpected require(${id})`)
  })
  let Console = null
  plugin.apply({
    effect(fn) { return fn() },
    locale: { register() { return () => {} }, bind() { return text => text } },
    slots: {
      inject(_name, fn) { fn() },
      register(definition, component) { if (definition.name === 'main') Console = component; return () => {} },
    },
  })
  assert.ok(Console, 'console page is registered')

  const root = createRoot(document.getElementById('dsh'))
  try {
    await act(async () => { root.render(React.createElement(Console, { tr: text => text })) })
    await tick(250)
    await click(byText(document, '.ems-command button', '设置'))
    await tick(150)
    const control = byText(document, '.ems-engine-switch button', '调度与策略')
    if (control) await click(control)
    await tick(150)
    await click(byText(document, '.ems-service button', '配置与历史重算'))
    await tick(250)
    assert.ok(dshCard(), '自动运行 card is rendered')
  } catch (error) {
    await act(async () => { root.unmount() })
    throw error
  }
  return {
    calls,
    labels: () => [...dshCard().querySelectorAll('.emc-field > span')].map(node => node.textContent.trim()),
    mode: () => dshCard().querySelector('.emc-grid').getAttribute('data-mode'),
    time: () => dshCard().querySelector('input[type=time]'),
    times: () => dshCard().querySelectorAll('input[type=time]').length,
    numbers: () => dshCard().querySelectorAll('input[type=number]').length,
    selects: () => dshCard().querySelectorAll('.ems-select').length,
    toggle: index => dshCard().querySelectorAll('.ems-select')[index].querySelector(':scope > button').textContent.trim(),
    inputs: () => [...dshCard().querySelectorAll('input')].map(input => input.type),
    save: () => click(byText(dshCard(), 'button', '保存自动运行设置')),
    toast: () => document.querySelector('.emc-toast'),
    choose: (index, label) => choose(dshCard(), index, label),
    unmount: () => act(async () => { root.unmount() }),
  }
}

async function expectDshMode(host, mode, expectedTime) {
  const spec = DSH_MODES[mode]
  await host.choose(0, spec.label)
  const shown = host.labels()
  assert.equal(shown[0], '什么时候算', `${mode}: the mode selector always shows`)
  assert.deepEqual(shown.slice(1), spec.fields, `${mode}: only its own fields show`)
  assert.equal(host.mode(), mode, `${mode}: the grid switches its track template`)
  assert.deepEqual(host.inputs(), spec.inputs, `${mode}: only its own fields take input`)
  assert.equal(host.times(), mode === 'daily' || mode === 'weekly' ? 1 : 0, `${mode}: time input is ${mode === 'daily' || mode === 'weekly' ? 'mounted' : 'absent from the DOM'}`)
  assert.equal(host.numbers(), mode === 'interval' ? 1 : 0, `${mode}: only interval mounts a number input`)
  assert.equal(host.selects(), mode === 'weekly' ? 2 : 1, `${mode}: weekday is only mounted for weekly`)
  if (expectedTime !== undefined) assert.equal(host.time().value, expectedTime, `${mode}: keeps the typed time`)
}

test('DSH：模式决定字段，隐藏时间照常保存并回显', async () => {
  const host = await bootDsh(EDGES)
  try {
    await expectDshMode(host, 'daily')
    await typeInto(host.time(), '05:15')
    await expectDshMode(host, 'weekly', '05:15')
    await host.choose(1, '周五')
    await expectDshMode(host, 'daily', '05:15')
    await expectDshMode(host, 'immediate')
    await expectDshMode(host, 'off')
    await expectDshMode(host, 'interval')
    await expectDshMode(host, 'weekly', '05:15')
    assert.ok(host.toggle(1).startsWith('周五'), 'weekly keeps the chosen weekday')

    // 立即执行保存：隐藏的时间仍然按原值发出，且 payload 覆盖后端全部字段。
    await expectDshMode(host, 'immediate')
    const before = host.calls.length
    await host.save()
    await tick(250)
    assert.equal(host.calls.length, before + 1, 'a hidden time never blocks saving')
    const payload = host.calls.at(-1).edges
    assert.deepEqual(Object.keys(payload).sort(), [...ALL_EDGE_KEYS].sort(), 'payload carries every schedule key')
    assert.equal(payload.schedule, 'immediate')
    assert.equal(payload.schedule_at, '05:15', 'a hidden but valid time is preserved')
    assert.equal(payload.schedule_weekday, 4, 'a hidden weekday is preserved too')
    for (const key of ALL_EDGE_KEYS) {
      assert.equal(typeof payload[key], key === 'schedule' || key === 'schedule_at' ? 'string' : 'number',
        `${key} keeps the daemon's type`)
    }

    // 保存后重新播种：切回定时模式仍回显 05:15。
    await tick(200)
    await expectDshMode(host, 'daily', '05:15')

    // 定时模式清空时间：直接提示，不偷偷拿 03:30 顶替，也不发出保存。
    await typeInto(host.time(), '')
    const beforeClear = host.calls.length
    await host.save()
    await tick(200)
    assert.equal(host.calls.length, beforeClear, 'daily refuses an empty time instead of falling back to 03:30')
    assert.match(host.toast().textContent, /时间要写成 HH:MM/, 'daily tells the user to fill a time')

    // 带着空的时间切到隐藏模式：保存用回已存的 05:15，不覆盖。
    await expectDshMode(host, 'immediate')
    await host.save()
    await tick(250)
    assert.equal(host.calls.at(-1).edges.schedule_at, '05:15', 'an empty hidden time falls back to the stored time, not the default')
  } finally {
    await host.unmount()
  }
})

test('DSH：后端原存不合法时间（9:7 / 25:99）不拦非定时保存，定时模式仍提示', async () => {
  for (const bad of ['9:7', '25:99']) {
    const host = await bootDsh({ ...EDGES, schedule: 'daily', schedule_at: bad })
    try {
      assert.equal(host.time().value, '', `an out-of-range time (${bad}) shows as empty, not as itself`)
      const before = host.calls.length
      await host.save()
      await tick(200)
      assert.equal(host.calls.length, before, `daily still refuses ${bad}`)
      assert.match(host.toast().textContent, /时间要写成 HH:MM/, `daily names ${bad} as invalid`)

      await expectDshMode(host, 'immediate')
      await host.save()
      await tick(250)
      assert.equal(host.calls.length, before + 1, `${bad} never blocks a non-timed save`)
      assert.equal(host.calls.at(-1).edges.schedule_at, '03:30', `${bad} is unusable, so the default is sent instead of it`)
      assert.equal(host.calls.at(-1).edges.schedule, 'immediate')
    } finally {
      await host.unmount()
    }
  }
})

// ------------------------------------------------------------------ Hermes host
function hermesCard() {
  return [...document.querySelectorAll('.emg-card')].find(node => {
    const heading = node.querySelector('h3')
    return heading && heading.textContent.trim() === '自动运行'
  })
}

async function bootHermes(initialEdges) {
  const edges = { ...initialEdges }
  const calls = []
  const now = Math.floor(Date.now() / 1000)
  const restReply = route => {
    if (route === '/api/config') {
      return {
        effective: { edges: { ...edges }, recall: { user_preferences_chars: 3000, budget_tokens: 600, skeleton_budget: 850, project_context_chars: 4000 } },
        overrides: { edges: {} }, file: '/tmp/settings.yaml', writable: true,
      }
    }
    if (route === '/api/status') return {
      paused: false, busy: false,
      live: { pairs: 1, edges: 1, event_index: 1, events_total: 2, since: now - 10, updated: now },
      backfill: { state: 'idle', pairs: 0, edges: 0 }, runs: [], backends: [], cursor: {},
      schedule: { mode: 'interval', poll_seconds: 60 },
    }
    if (route === '/api/health') return { status: 'ok', instance_id: 'fixture', db: '/tmp/fixture.db' }
    if (route === '/api/stats') return { events: 2, edges: 1, pairs: 1, kinds: {}, projects: [], failures: { count: 0, last: [] } }
    if (route === '/api/i18n') return { lang: 'zh', map: {} }
    if (route === '/api/mem/archive') return { preferences: { configured: false, text: '' }, projects: [], sessions: [] }
    if (route === '/api/logs') return { logs: [] }
    return {}
  }
  const hermes = fs.readFileSync(path.join(ROOT, 'adapters', 'hermes', 'desktop-plugins', 'eventmem-gui', 'plugin.js'), 'utf8')
  const factory = new Function('React', 'jsx', 'jsxs', 'ROUTES_AREA', 'STATUSBAR_AREAS', 'Tip', 'haptic', 'host',
    hermes.replace(/^import .+$/gm, '').replace('export default {', 'return {'))
  const built = factory(React, jsx, jsxs, 'routes', { right: 'right' }, 'span', () => {}, {})
  let page = null
  let dispose = null
  built.register({
    rest: async (route, options = {}) => {
      if (route === '/api/config' && options.body) {
        calls.push(options.body)
        for (const [key, value] of Object.entries(options.body.edges || {})) if (value !== null) edges[key] = value
      }
      return restReply(route)
    },
    onDispose: fn => { dispose = fn },
    register: entry => { if (entry.area === 'routes') page = entry },
  })
  assert.ok(page, 'Hermes plugin registers its page')

  const root = createRoot(document.getElementById('hermes'))
  try {
    await act(async () => { root.render(page.render()) })
    await tick(300)
    await click(byText(document, '.ems-command button', '设置'))
    await tick(200)
    const schedTab = byText(document, '.ems-engine-switch button', '调度与策略')
    if (schedTab) await click(schedTab)
    await tick(150)
    await click(byText(document, '.ems-service button', '配置与历史重算'))
    await tick(300)
    assert.ok(hermesCard(), 'Hermes 自动运行 card is rendered')
  } catch (error) {
    await act(async () => { root.unmount() })
    throw error
  }
  return {
    calls,
    labels: () => [...hermesCard().querySelectorAll('.emg-label')].map(node => node.textContent.trim()),
    time: () => hermesCard().querySelector('input[type=time]'),
    times: () => hermesCard().querySelectorAll('input[type=time]').length,
    numbers: () => hermesCard().querySelectorAll('input[type=number]').length,
    toast: () => document.querySelector('.emg-toast'),
    save: () => click(byText(hermesCard(), 'button', '保存自动运行设置')),
    choose: async label => {
      const select = hermesCard().querySelector('.ems-select')
      await click(select.querySelector(':scope > button'))
      await click(byText(select, '.ems-select-list button', label))
    },
    unmount: async () => { await act(async () => { root.unmount() }); if (typeof dispose === 'function') dispose() },
  }
}

test('Hermes：隐藏的时间不被空值拦住，切回定时模式回显', async () => {
  const host = await bootHermes(EDGES)
  try {
    assert.deepEqual(host.labels(), ['什么时候算', '间隔（秒）'], 'interval shows only the poll field')
    assert.equal(host.times(), 0, 'interval mounts no time input')
    assert.equal(host.numbers(), 1, 'interval mounts the poll input')
    await host.choose('每天固定时间')
    assert.deepEqual(host.labels(), ['什么时候算', '时间'], 'daily shows the time field')
    assert.equal(host.times(), 1, 'daily mounts the time input')
    assert.equal(host.numbers(), 0, 'daily drops the poll input')
    await typeInto(host.time(), '05:30')
    await host.choose('每周固定一天')
    assert.deepEqual(host.labels(), ['什么时候算', '时间', '星期'], 'weekly adds the weekday')
    assert.equal(host.times(), 1, 'weekly keeps one time input')
    assert.equal(host.time().value, '05:30', 'the typed time survives a mode change')

    await host.choose('新事件到达后立即执行')
    assert.deepEqual(host.labels(), ['什么时候算'], 'immediate hides time and weekday')
    assert.equal(host.times(), 0, 'immediate leaves no time input in the DOM')
    await host.save()
    await tick(300)
    assert.equal(host.calls.at(-1).edges.schedule, 'immediate')
    assert.equal(host.calls.at(-1).edges.schedule_at, '05:30', 'a hidden valid time is preserved')

    // 切回定时模式会回显保存过的时间。
    await host.choose('每天固定时间')
    assert.equal(host.time().value, '05:30', 'time is echoed again after saving')

    // 清空时间后切到非定时模式：hidden 的时间不参与校验，照常保存并保留已存值。
    await typeInto(host.time(), '')
    // 定时模式自己填不出合法时刻时要提示，而不是偷拿 03:30 顶替。
    const beforeClear = host.calls.length
    await host.save()
    await tick(300)
    assert.equal(host.calls.length, beforeClear, 'daily refuses an empty time instead of falling back to 03:30')
    assert.match(host.toast().textContent, /时间要写成 HH:MM/, 'daily tells the user to fill a time')

    await host.choose('关闭自动运行（只用按钮）')
    const before = host.calls.length
    await host.save()
    await tick(300)
    assert.equal(host.calls.length, before + 1, 'an empty hidden time does not block the save')
    assert.equal(host.calls.at(-1).edges.schedule_at, '05:30', 'an empty hidden time keeps the stored time')
  } finally {
    await host.unmount()
  }
})

test('Hermes：后端原存不合法时间（9:7 / 25:99）不拦非定时保存，定时模式仍提示', async () => {
  for (const bad of ['9:7', '25:99']) {
    const host = await bootHermes({ ...EDGES, schedule: 'daily', schedule_at: bad })
    try {
      const before = host.calls.length
      await host.save()
      await tick(200)
      assert.equal(host.calls.length, before, `daily still refuses ${bad}`)
      assert.match(host.toast().textContent, /时间要写成 HH:MM/, `daily names ${bad} as invalid`)

      await host.choose('新事件到达后立即执行')
      await host.save()
      await tick(300)
      assert.equal(host.calls.length, before + 1, `${bad} never blocks a non-timed save`)
      assert.equal(host.calls.at(-1).edges.schedule_at, '03:30', `${bad} is unusable, so the default is sent instead of it`)
    } finally {
      await host.unmount()
    }
  }
})

// ------------------------------------------------------------------ CSS contract
test('模式切换的轨道过渡保留渐入、窄屏与 reduced-motion 退路', () => {
  const css = fs.readFileSync(path.join(ROOT, 'adapters', 'dsh', 'client.js'), 'utf8')
  // 抽屉里另有一条运行期后注入的 .ems-drawer .emc-grid 通用轨道规则（特异性 0,2,0），
  // 卡片自己必须多一层类（0,3,0 / 带 data-mode 时 0,4,0），否则文档顺序一靠后就被盖掉。
  assert.match(css, /\.ems-drawer \.emc-grid\.emc-schedule\{column-gap:0;\s*grid-template-columns:minmax\(0,1fr\) 0px minmax\(0,0fr\) 0px minmax\(0,0fr\) 0px minmax\(0,0fr\);\s*transition:grid-template-columns 180ms/)
  assert.match(css, /\.ems-drawer \.emc-grid\.emc-schedule\[data-mode="interval"\]\{grid-template-columns:minmax\(0,1fr\) 14px minmax\(0,1fr\) 0px minmax\(0,0fr\) 0px minmax\(0,0fr\)\}/)
  assert.match(css, /\.ems-drawer \.emc-grid\.emc-schedule\[data-mode="daily"\]\{grid-template-columns:minmax\(0,1fr\) 0px minmax\(0,0fr\) 14px minmax\(0,1fr\) 0px minmax\(0,0fr\)\}/)
  assert.match(css, /\.ems-drawer \.emc-grid\.emc-schedule\[data-mode="weekly"\]\{grid-template-columns:minmax\(0,1fr\) 0px minmax\(0,0fr\) 14px minmax\(0,1fr\) 14px minmax\(0,1fr\)\}/)
  // 五模式里没有 data-mode 的两个（immediate/off）走上面的基础七轨模板，轨道仍连续；
  // 通用规则还在生成主题里，所以卡片的选择器必须始终比它多一层类。
  assert.match(css, /\.ems-drawer \.emc-grid,\.ems-drawer \.emg-grid \{grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,170px\),1fr\)\)\}/)
  const weight = selector => (selector.match(/\./g) || []).length + (selector.match(/\[/g) || []).length
  assert.ok(weight('.ems-drawer .emc-grid.emc-schedule') > weight('.ems-drawer .emc-grid'), 'schedule grid outranks the drawer default')
  assert.ok(weight('.ems-drawer .emc-grid.emc-schedule[data-mode="weekly"]') > weight('.ems-drawer .emc-grid.emc-schedule'), 'mode templates outrank the base tracks')
  // 每个字段钉在自己的轨道上，卸载后也不串位。
  assert.match(css, /\.emc-schedule-mode\{grid-column:1\}/)
  assert.match(css, /\.emc-schedule-poll\{grid-column:3\}/)
  assert.match(css, /\.emc-schedule-at\{grid-column:5\}/)
  assert.match(css, /\.emc-schedule-weekday\{grid-column:7\}/)
  // 新挂载的字段只做一次很短的渐入；模式切换不靠常驻隐藏节点占位。
  assert.match(css, /\.emc-schedule-field\{min-width:0;animation:emc-schedule-in 160ms cubic-bezier\(\.22,1,\.36,1\) both\}/)
  assert.match(css, /@keyframes emc-schedule-in\{from\{opacity:0;transform:translateY\(3px\)\}to\{opacity:1;transform:none\}\}/)
  assert.doesNotMatch(css, /\.emc-schedule[^{]*\[data-active/, 'inactive fields are unmounted, not kept as hidden nodes')
  // 窄屏堆成一列：模式模板是 0,4,0，所以这里的单列覆盖必须带上 [data-mode] 才压得住；
  // reduced-motion 直接跳到终态。
  assert.match(css, /@media \(max-width:720px\)\{[\s\S]*?\.ems-drawer \.emc-grid\.emc-schedule,\s*\.ems-drawer \.emc-grid\.emc-schedule\[data-mode\]\{grid-template-columns:minmax\(0,1fr\)\}/)
  assert.match(css, /@media \(max-width:720px\)\{[\s\S]*?\.emc-schedule-field\{grid-column:auto\}\}/)
  assert.equal(weight('.ems-drawer .emc-grid.emc-schedule[data-mode]'), weight('.ems-drawer .emc-grid.emc-schedule[data-mode="weekly"]'), 'the narrow-screen override matches the mode template weight')
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\s*\.ems-drawer \.emc-grid\.emc-schedule\{transition:none\}\s*\.emc-schedule-field\{animation:none\}\}/)
})
