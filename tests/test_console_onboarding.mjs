// Drive the real shipped DSH and Hermes consoles with offline host/API fixtures.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const fixture = name => require(deps ? join(deps, name) : name)
const { JSDOM } = fixture('jsdom')
const React = fixture('react')
const { createRoot } = fixture('react-dom/client')
const { jsx, jsxs } = fixture('react/jsx-runtime')
const { act } = React
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const DSH = read('adapters/dsh/client.js')
const HERMES = read('adapters/hermes/desktop-plugins/eventmem-gui/plugin.js')
const HERMES_GRAPH = read('adapters/hermes/desktop-plugins/eventmem-graph/plugin.js')
const KEY = 'eventmem.onboarding.v1'
const GUIDE = '[data-ems-onboarding-open]'
const BACKDROP = '[data-ems-onboarding-backdrop]'

// Each console drives the shipped module against its own jsdom window. React DOM
// reads the globals (window/document/act flag) of whichever console is active,
// and a test may mount several consoles at once, so binding and restoring them
// blindly would leave later unmounts pointing at a deleted global. Track the
// mounted consoles and always re-activate the right window around unmount.
const GLOBAL_KEYS = ['window', 'document', 'navigator', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'fetch']
const liveConsoles = []
let baseGlobals = null

function captureGlobals() {
  return GLOBAL_KEYS.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
}

function restoreGlobals(snapshot) {
  for (const [key, descriptor] of snapshot) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}

function activateConsole(entry) {
  const { window } = entry
  for (const [key, value] of Object.entries({ window, document:window.document, navigator:window.navigator, IS_REACT_ACT_ENVIRONMENT:true, fetch:entry.fetch })) {
    Object.defineProperty(globalThis, key, { configurable:true, writable:true, value })
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable:true, get:() => window.localStorage })
}

function runConsole(t, {
  host = 'dsh', lang = 'zh', connected = true, seen = false, denyStorage = false,
  statusData, healthExtra, archiveData, graphData, onShutdown,
} = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://example.test/', pretendToBeVisual:true })
  const { window } = dom
  const { document } = window
  const container = document.querySelector('#root')
  const entry = { window, fetch:undefined }
  if (!baseGlobals) baseGlobals = captureGlobals()
  liveConsoles.push(entry)
  activateConsole(entry)
  // jsdom does not lay out boxes. Give the real shipped elements measurable
  // geometry, including a full-size canvas and a compact card with room below.
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width:right-left, height:bottom-top })
  Object.defineProperty(window.HTMLElement.prototype, 'getBoundingClientRect', { value:function () {
    if (this.matches('canvas[data-tour]')) return rect(20, 70, window.innerWidth-20, window.innerHeight-20)
    if (this.matches('[data-tour="models-runtime"]')) return rect(30, 220, 350, 310)
    if (this.matches('[data-tour]')) return rect(30, 62, 350, 300)
    if (this.matches('[role="dialog"]')) return rect(0, 0, Math.min(window.innerWidth-20, 350), this.querySelector('[data-onboarding-step="4"]') ? 290 : 200)
    return rect(0, 0, window.innerWidth, window.innerHeight)
  } })
  window.HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get(target, key) {
    return target[key] ?? (key === 'measureText' ? text => ({ width:String(text).length * 7 }) : () => {})
  } })
  window.matchMedia = query => ({ matches:query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} })
  if (seen) window.localStorage.setItem(KEY, 'done')
  if (denyStorage) Object.defineProperty(window, 'localStorage', {
    get() { throw new window.DOMException('Storage disabled', 'SecurityError') },
  })

  const fixtureState = {
    connected, lang, calls:[], requests:[],
    statusData: statusData ?? { ok:true, backends:[], runs:[] },
    healthExtra: healthExtra ?? {},
    archiveData: archiveData ?? { preferences:{ text:'' }, projects:[], sessions:[] },
    graphData: graphData ?? { events:[], edges:[], positions:[], projects:[] },
    onShutdown: onShutdown ?? (() => ({ ok:true, stopping:true })),
  }
  const hostCleanup = []
  let root = createRoot(container)
  t.after(async () => {
    // Unmount against this console's own window even when another console in the
    // same test was mounted later and currently owns the globals.
    activateConsole(entry)
    try {
      await act(async () => root.unmount())
      for (const dispose of hostCleanup.reverse()) if (typeof dispose === 'function') dispose()
    } finally {
      const index = liveConsoles.indexOf(entry)
      if (index !== -1) liveConsoles.splice(index, 1)
      const remaining = liveConsoles[liveConsoles.length - 1]
      if (remaining) activateConsole(remaining)
      else restoreGlobals(baseGlobals)
      window.close()
    }
  })

  const baseUrl = 'http://127.0.0.1:9123'
  const daemonBase = { ok:true, status:'ok', schema:12, db:'fixture.db', dbId:'0000000000000000', instanceId:'fixture', instance_id:'fixture' }
  const windows = 'irm https://example.test/install.ps1 | iex'
  function resolveDynamic(val, ...args) {
    if (typeof val === 'function') return val(...args)
    if (val instanceof Error) throw val
    return val
  }
  function payload(route, method = 'GET', body = null) {
    fixtureState.calls.push(route)
    fixtureState.requests.push({ route, method, body })
    if (route === 'setup') return {
      adapter:{ loaded:true, version:'test' },
      config:{ mode:'local', baseUrl, tunnel:false, tunnelHost:'', expectDbId:'', tokenFile:'', hasToken:false },
      daemon:fixtureState.connected ? { ...daemonBase, ...fixtureState.healthExtra } : null,
      checks:[{ id:'daemon', label:'记忆服务', state:fixtureState.connected ? 'ok' : 'bad' }],
      installHints:fixtureState.connected ? null : {
        consoleUrl:baseUrl, commands:[{ id:'windows', label:'Windows (PowerShell)', command:windows }],
      },
    }
    if (route === 'i18n') return { lang:fixtureState.lang, map:{} }
    if (!fixtureState.connected) throw new Error('daemon unreachable')
    switch (route) {
      case 'health': return { ...daemonBase, ...fixtureState.healthExtra }
      case 'status': return resolveDynamic(fixtureState.statusData)
      case 'shutdown': return resolveDynamic(fixtureState.onShutdown, { route, method, body })
      case 'stats': return { events:0, edges:0, kinds:{}, projects:[] }
      case 'mem/archive': return resolveDynamic(fixtureState.archiveData)
      case 'graph': case 'mem/graph': return resolveDynamic(fixtureState.graphData)
      case 'models': return { llama:{}, models:[], backends:[], embedding:{ ready:false }, presets:{
        embedding:{ 'qwen3-embedding-0.6b':{ label:'Qwen3-Embedding-0.6B ONNX' } },
        decision:{ lev:{ label:'Lev', repo:'ggml-org/lev-GGUF', quant:'Q4_K_M' } },
        mirrors:{ huggingface:{ endpoint:'https://huggingface.co' }, 'hf-mirror':{ endpoint:'https://hf-mirror.com' } },
      } }
      case 'job': return { job:{ state:'idle' } }
      default: return {}
    }
  }
  let render
  if (host === 'dsh') {
    const fetch = async (url, opts = {}) => {
      try {
        const body = opts.body ? JSON.parse(opts.body) : null
        const data = await payload(new URL(url, window.location.href).searchParams.get('path'), opts.method || 'GET', body)
        return { ok:true, status:200, json:async () => data }
      } catch (error) {
        return { ok:false, status:error?.status || 502, json:async () => ({ error:error.message }) }
      }
    }
    entry.fetch = fetch
    if (liveConsoles[liveConsoles.length - 1] === entry) activateConsole(entry)
    window.fetch = fetch
    let definition, Component
    window.__ModuleLoader__ = { load:result => { definition = result } }
    new Function('window', 'document', DSH)(window, document)
    const locales = {}
    const translate = (text, params) => {
      const value = locales[fixtureState.lang]?.[text] ?? text
      return value.replace(/\{(\w+)\}/g, (match, key) => params?.[key] ?? match)
    }
    definition.factory(id => {
      assert.equal(id, 'react')
      return React
    }).apply({
      effect:fn => hostCleanup.push(fn()),
      locale:{ register:(_ns, tables) => Object.assign(locales, tables), bind:() => translate },
      slots:{ inject:(_name, fn) => fn(), register:(slot, component) => { if (slot.name === 'main') Component = component } },
    })
    render = () => React.createElement(Component, { tr:translate })
  } else {
    const factory = new Function('React', 'jsx', 'jsxs', 'ROUTES_AREA', 'STATUSBAR_AREAS', 'Tip', 'haptic', 'host',
      HERMES.replace(/^import .+$/gm, '').replace('export default {', 'return {'))
    const graph = new Function('React', HERMES_GRAPH.replace(/^import .+$/gm, '').replace('export default {', 'return {'))(React)
    graph.register({ rest:async (route, opts = {}) => payload(route.slice(1), opts?.method || 'GET', opts?.body ?? null), onDispose:fn => hostCleanup.push(fn) })
    let page
    factory(React, jsx, jsxs, 'routes', { right:'right' }, 'span', () => {}, {}).register({
      rest:async (route, opts = {}) => payload(route.slice(5), opts?.method || 'GET', opts?.body ?? null),
      onDispose:fn => hostCleanup.push(fn),
      register:entry => { if (entry.area === 'routes') page = entry },
    })
    render = () => page.render()
  }

  const find = selector => container.querySelector(selector)
  const dialog = () => find(`${BACKDROP} [role="dialog"]`)
  const mount = async () => act(async () => root.render(render()))
  const remount = async () => {
    await act(async () => root.unmount())
    root = createRoot(container)
    await mount()
  }
  const waitFor = async (predicate, message) => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (predicate()) return
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)) })
    }
    assert.ok(predicate(), message)
  }
  const click = async selector => act(async () => {
    const element = find(selector)
    assert.ok(element, selector)
    element.click()
  })
  const key = async (key, opts) => act(async () => {
    const target = dialog()?.contains(document.activeElement) ? document.activeElement : dialog() || document.body
    target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles:true, cancelable:true, ...opts }))
  })
  return { fixtureState, window, document, find, dialog, mount, remount, waitFor, click, key,
    action:name => click(`${BACKDROP} [data-ems-onboarding-action="${name}"]`),
    step:n => click(`${BACKDROP} [data-ems-onboarding-step="${n}"]`), windows }
}

function assertStep(ui, n) {
  assert.ok(ui.dialog(), 'onboarding dialog renders')
  assert.equal(ui.dialog().getAttribute('aria-modal'), 'true')
  assert.equal(ui.find('[aria-current="step"]').dataset.emsOnboardingStep, String(n))
  assert.match(ui.dialog().textContent, /04/)
}

const activeTab = (ui, tab) => ui.find(`.ems-command [data-segment="${tab}"]`).getAttribute('aria-pressed') === 'true'
async function assertSpotlight(ui, tab, target) {
  assert.ok(activeTab(ui, tab), `actual ${tab} tab selected`)
  const selector = `[data-space="${tab}"][aria-hidden="false"] [data-tour="${target}"][data-tour-active]`
  await ui.waitFor(() => ui.find(selector), `highlights actual ${target}`)
  const ring = ui.find(`[data-spotlight-for="${target}"]`)
  assert.ok(ring && !ring.hidden, 'ring actually positioned')
  const [x,y,h] = ['x','y','h'].map(key => parseFloat(ui.dialog().style.getPropertyValue(`--ems-tour-${key}`)))
  const edges = ['left','top','width','height'].map(key => parseFloat(ring.style[key]))
  assert.ok([x,y,...edges].every(Number.isFinite))
  const [left,top,width,height] = edges
  const fullHeight = ui.dialog().getBoundingClientRect().height
  const bubbleHeight = Math.min(fullHeight, h || fullHeight)
  const bubbleWidth = Math.min(ui.window.innerWidth-20, 350)
  assert.ok(x >= 0 && y >= 0 && x+bubbleWidth <= ui.window.innerWidth && y+bubbleHeight <= ui.window.innerHeight)
  assert.ok(x >= left+width || x+bubbleWidth <= left || y >= top+height || y+bubbleHeight <= top, 'bubble does not overlap highlight')
}

for (const host of ['dsh', 'hermes']) {
  test(`${host} tour: four steps switch real pages and illuminate real controls`, async t => {
    const ui = runConsole(t, { host })
    await ui.mount()
    await ui.waitFor(ui.dialog, 'connected tour appears')
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /档案：记住你的习惯与项目/)
    assert.match(ui.dialog().textContent, /长期偏好.*项目.*每次聊天/s)
    assert.equal(ui.find('[data-tour-active]')?.dataset.tour, 'preferences')
    assert.ok(ui.dialog().contains(ui.document.activeElement), 'focus enters the guide')
    await ui.key('ArrowLeft')
    assertStep(ui, 1)
    await ui.key('ArrowRight')
    assertStep(ui, 2)
    await assertSpotlight(ui, 'graph', 'graph-canvas')
    assert.match(ui.dialog().textContent, /星图：看看记忆怎么连起来/)
    assert.match(ui.dialog().textContent, /每个光点是一条记忆/)
    assert.ok(ui.find('canvas[data-tour-active]'), 'guide opens the real graph beyond its entrance')
    await ui.action('next')
    assertStep(ui, 3)
    await assertSpotlight(ui, 'dreaming', 'dream-review')
    assert.match(ui.dialog().textContent, /梦境：让记忆自己整理/)
    assert.match(ui.dialog().textContent, /自动整理的结果会先直接生效.*待审核.*深度整理会先生成提案/s)
    assert.equal(ui.find('[data-tour="preferences"][data-tour-active]'), null)
    await ui.action('next')
    assertStep(ui, 4)
    await assertSpotlight(ui, 'settings', 'models-runtime')
    assert.ok(activeTab(ui, 'settings'))
    assert.match(ui.dialog().textContent, /设置：连接模型与服务/)
    assert.match(ui.dialog().textContent, /管理整理设置.*模型后端.*记忆预算/s)
    Object.assign(ui.window, { innerWidth:360, innerHeight:520 })
    ui.window.dispatchEvent(new ui.window.Event('resize'))
    await ui.waitFor(() => parseFloat(ui.dialog().style.getPropertyValue('--ems-tour-x')) <= 10, 'spotlight remeasures at phone size')
    await assertSpotlight(ui, 'settings', 'models-runtime')
    assert.ok(parseFloat(ui.dialog().style.getPropertyValue('--ems-tour-h')) < 290, 'scrollable bubble fits beside a short phone-sized target')
    await ui.key('ArrowRight')
    assertStep(ui, 4)
    await ui.key('Escape')
    await ui.waitFor(() => !ui.dialog(), 'Escape dismisses the guide')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    assert.ok(activeTab(ui, 'settings'))
    await ui.remount()
    assert.equal(ui.dialog(), null)
    await ui.click('.ems-command [data-segment="settings"]')
    ui.find(GUIDE).focus()
    await ui.click(GUIDE)
    assertStep(ui, 1)
    const next = ui.find('[data-ems-onboarding-action="next"]')
    next.focus()
    await ui.key('Tab')
    assert.equal(ui.document.activeElement, ui.find('[data-ems-onboarding-step="1"]'))
    await ui.key('Tab', { shiftKey:true })
    assert.equal(ui.document.activeElement, next)
    await ui.step(4)
    await ui.key('ArrowRight')
    assertStep(ui, 4)
    await ui.action('finish')
    assert.equal(ui.dialog(), null)
    assert.equal(ui.document.activeElement, ui.find(GUIDE), 'manual close restores focus to Guide')
    assert.ok(activeTab(ui, 'settings'))
  })

  test(`${host} tour: English labels and model-panel deep link`, async t => {
    const ui = runConsole(t, { host, lang:'en', seen:true })
    await ui.mount()
    assert.equal(ui.dialog(), null)
    await ui.click('.ems-command [data-segment="settings"]')
    assert.match(ui.find(GUIDE).textContent, /Guide/)
    await ui.click(GUIDE)
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /Archive: your habits and projects/)
    for (let step = 1; step <= 4; step++) {
      await ui.step(step)
      assertStep(ui, step)
      assert.doesNotMatch(ui.dialog().textContent, /hf-mirror|China|embedding_only|\(recommended\)|decision\.backends/i)
      if (step === 4) assert.match(ui.dialog().textContent, /Settings: connect models and services.*Models & backends/s)
    }
    ui.window.localStorage.removeItem(KEY)
    await ui.action('settings')
    await ui.waitFor(() => !ui.dialog(), 'CTA closes the tour')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    assert.ok(activeTab(ui, 'settings'))
    await ui.waitFor(() => ui.find('.ems-drawer-head h2')?.textContent?.includes('Local runtime & models'), 'opens the actual model panel')
    assert.ok(ui.fixtureState.calls.includes('models'), 'opens the actual model panel')
    const drawer = () => ui.find('.ems-drawer')
    await ui.waitFor(() => drawer()?.textContent.includes('Install Recommended Bundle'), 'quick setup is available in the actual model panel')
    assert.match(drawer().textContent, /Install Search Model Only/)
    assert.match(drawer().textContent, /Hugging Face \(Default\)/)
    const sourceToggle = drawer().querySelector('button[aria-label^="Download source:"]')
    if (sourceToggle) await act(async () => sourceToggle.click())
    assert.match(drawer().textContent, /Custom mirror URL/)
    assert.doesNotMatch(drawer().textContent, /hf-mirror|China|embedding_only|\(recommended\)|decision\.backends/i)
  })
}

test('DSH Setup keeps installation instructions visible until reconnect, then opens the tour', async t => {
  const ui = runConsole(t, { connected:false })
  await ui.mount()
  await ui.waitFor(() => ui.find('[data-retest="setup"]'), 'the installer instructions are ready')
  assert.ok(ui.document.body.textContent.includes(ui.windows))
  assert.equal(ui.dialog(), null)
  assert.equal(ui.window.localStorage.getItem(KEY), null)
  assert.ok(ui.find(GUIDE), 'manual Guide remains available in Setup')
  ui.fixtureState.connected = true
  await ui.click('[data-retest="setup"]')
  await ui.waitFor(ui.dialog, 'successful retest opens the first tour')
  assertStep(ui, 1)
  assert.ok(!ui.document.body.textContent.includes(ui.windows))
  assert.equal(ui.find('.ems-drawer-head'), null, 'automatic Setup drawer is gone after reconnect')
})

test('DSH Guide can open manually in Setup and all dismissal controls mark it read', async t => {
  const ui = runConsole(t, { connected:false })
  await ui.mount()
  for (const dismiss of [() => ui.action('skip'), () => ui.action('close'), () => ui.click(BACKDROP)]) {
    ui.window.localStorage.removeItem(KEY)
    await ui.click(GUIDE)
    assertStep(ui, 1)
    await ui.click(`${BACKDROP} [role="dialog"]`)
    assertStep(ui, 1)
    await dismiss()
    await ui.waitFor(() => !ui.dialog(), 'dismissed from Setup')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
  }
  assert.ok(ui.find('[data-retest="setup"]'))
  await ui.click(GUIDE)
  await ui.step(4)
  ui.window.localStorage.removeItem(KEY)
  await ui.action('settings')
  await ui.waitFor(() => !ui.dialog(), 'offline CTA closes the guide')
  assert.ok(ui.find('[data-retest="setup"]'), 'offline CTA leads to connection setup, not an unusable model screen')
  assert.equal(ui.window.localStorage.getItem(KEY), 'done')
})

test('DSH Guide remains usable when localStorage access throws', async t => {
  const ui = runConsole(t, { denyStorage:true })
  await ui.mount()
  await ui.waitFor(ui.dialog, 'storage denial does not prevent auto-open')
  await ui.action('skip')
  await ui.waitFor(() => !ui.dialog(), 'storage denial does not prevent dismissal')
  await ui.mount()
  assert.equal(ui.dialog(), null, 'no re-open during the same mount')
  await ui.click('.ems-command [data-segment="settings"]')
  await ui.click(GUIDE)
  assertStep(ui, 1)
})

const byText = (root, selector, text) => [...root.querySelectorAll(selector)].find(el => el.textContent.trim() === text)

for (const host of ['dsh', 'hermes']) {
  for (const lang of ['zh', 'en']) {
    test(`${host} (${lang}): Settings lifecycle labels accurate for default/custom/persistent and silent for older service`, async t => {
      const ui = runConsole(t, { host, lang, seen:true, statusData:{ ok:true, backends:[], runs:[], lifecycle:{ mode:'on-demand', idle_timeout:600 } } })
      // The live status poll runs every 5s; a fresh mount is the deterministic
      // way to read a changed lifecycle without sleeping through the interval.
      const openEngineWith = async statusData => {
        ui.fixtureState.statusData = statusData
        await ui.remount()
        await ui.click('.ems-command [data-segment="settings"]')
        await ui.click('[data-space="settings"] [data-segment="schedule"]')
      }
      await ui.mount()
      await ui.click('.ems-command [data-segment="settings"]')
      await ui.click('[data-space="settings"] [data-segment="schedule"]')
      const expected10 = lang === 'en' ? 'On-demand (sleeps after 10 min idle)' : '按需运行（空闲 10 分钟后自动休眠）'
      await ui.waitFor(() => ui.find('[data-lifecycle]')?.textContent === expected10, '10 min lifecycle renders')

      await openEngineWith({ ok:true, backends:[], runs:[], lifecycle:{ mode:'on-demand', idle_timeout:300 } })
      const expected5 = lang === 'en' ? 'On-demand (sleeps after 5 min idle)' : '按需运行（空闲 5 分钟后自动休眠）'
      await ui.waitFor(() => ui.find('[data-lifecycle]')?.textContent === expected5, 'custom 5 min lifecycle renders')

      await openEngineWith({ ok:true, backends:[], runs:[], lifecycle:{ mode:'on-demand', idle_timeout:45 } })
      const expected45s = lang === 'en' ? 'On-demand (sleeps after 45 sec idle)' : '按需运行（空闲 45 秒后自动休眠）'
      await ui.waitFor(() => ui.find('[data-lifecycle]')?.textContent === expected45s, 'custom 45 sec lifecycle renders')

      await openEngineWith({ ok:true, backends:[], runs:[], lifecycle:{ mode:'persistent', idle_timeout:0 } })
      const expectedAlways = lang === 'en' ? 'Always-on' : '常驻运行'
      await ui.waitFor(() => ui.find('[data-lifecycle]')?.textContent === expectedAlways, 'Always-on lifecycle renders')

      // Older service without lifecycle makes no claims
      await openEngineWith({ ok:true, backends:[], runs:[] })
      await ui.waitFor(() => !ui.find('[data-lifecycle]'), 'older service lacks lifecycle')
      assert.doesNotMatch(ui.document.body.textContent, /Always-on|On-demand|常驻运行|按需运行/)
    })

    test(`${host} (${lang}): Stop service confirmation cancel, success without relaunch, and error feedback`, async t => {
      const stopLabel = lang === 'en' ? 'Stop service' : '停止服务'
      const cancelLabel = lang === 'en' ? 'Cancel' : '取消'
      const ui = runConsole(t, { host, lang, seen:true })
      await ui.mount()
      await ui.waitFor(() => ui.find('.ems-identity .ems-button'), 'status button mounts')

      // Cancel path: no shutdown or restart call
      await ui.click('.ems-identity .ems-button')
      await act(async () => { byText(ui.document, '.ems-health-pop button', stopLabel).click() })
      await ui.waitFor(() => ui.find('.ems-veil.center [role="dialog"]'), 'stop confirm dialog opens')
      await act(async () => { byText(ui.document, '.ems-veil.center .ems-dialog-actions button', cancelLabel).click() })
      await ui.waitFor(() => !ui.find('.ems-veil.center'), 'cancel closes dialog')
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'shutdown'), false)
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'restart'), false)

      // Error feedback path
      ui.fixtureState.onShutdown = () => { const err = new Error('shutdown refused'); err.status = 409; throw err }
      await ui.click('.ems-identity .ems-button')
      await act(async () => { byText(ui.document, '.ems-health-pop button', stopLabel).click() })
      await act(async () => { byText(ui.document, '.ems-veil.center .ems-dialog-actions button', stopLabel).click() })
      await ui.waitFor(() => /shutdown refused/.test(ui.document.body.textContent), 'error feedback shown')
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'restart'), false)

      // Confirm success path: POST shutdown with {}, never relaunch
      ui.fixtureState.requests.length = 0
      ui.fixtureState.onShutdown = () => ({ ok:true, stopping:true })
      await ui.click('.ems-identity .ems-button')
      await act(async () => { byText(ui.document, '.ems-health-pop button', stopLabel).click() })
      const confirm = ui.find('.ems-veil.center [role="dialog"]')
      assert.match(confirm?.textContent || '', lang === 'en' ? /In-flight work will finish first/ : /正在进行的工作/, 'confirm says in-flight work finishes')
      await act(async () => { byText(ui.document, '.ems-veil.center .ems-dialog-actions button', stopLabel).click() })
      await ui.waitFor(() => ui.fixtureState.requests.some(r => r.route === 'shutdown' && r.method === 'POST'), 'POST shutdown sent')
      const req = ui.fixtureState.requests.find(r => r.route === 'shutdown')
      assert.deepEqual(req.body, {})
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'restart'), false, 'never relaunches')
      const expectedBanner = lang === 'en' ? /Stop requested.*Reopen the Agent or launch eventmem/ : /已请求停止服务.*重新打开 Agent 或启动 eventmem/
      assert.match(ui.find('.ems-restart')?.textContent || '', expectedBanner, 'neutral stopped notice with recovery')
      // The service stays stopped until a new instance answers health: controls stay locked.
      await ui.click('.ems-identity .ems-button')
      const stopButton = byText(ui.document, '.ems-health-pop button', stopLabel)
      assert.equal(stopButton.disabled, true, 'stop stays disabled while stopped')
    })

    test(`${host} (${lang}): Spotlight examples render only on matching empty steps and remove on leave/close/data`, async t => {
      const ui = runConsole(t, { host, lang })
      await ui.mount()
      await ui.waitFor(ui.dialog, 'tour opens')

      // Step 1 (Archive): empty prefs and projects show read-only samples together.
      await ui.waitFor(() => ui.document.querySelectorAll('[data-tour-example="preferences"]').length === 2, 'Step 1 shows 2 sample prefs')
      const prefs = [...ui.document.querySelectorAll('[data-tour-example="preferences"]')]
      for (const el of prefs) {
        assert.equal(el.tagName, 'DIV', 'decorative noninteractive div')
        assert.ok(el.classList.contains('ems-example'))
        assert.match(el.textContent, lang === 'en' ? /Work style|Code style/ : /工作习惯|代码风格/)
        assert.match(el.textContent, /1/)
      }
      const prefText = prefs.map(el => el.textContent).join('\n')
      assert.doesNotMatch(prefText, lang === 'en' ? /concise|Python/i : /精简|Python/)
      await ui.waitFor(() => ui.document.querySelectorAll('[data-tour-example="projects"]').length === 2, 'Step 1 shows 2 sample project cards')
      const projs = [...ui.document.querySelectorAll('[data-tour-example="projects"]')]
      for (const el of projs) {
        assert.equal(el.tagName, 'DIV')
        assert.ok(el.classList.contains('ems-example'))
        assert.match(el.textContent, lang === 'en' ? /Example/ : /示例/)
        assert.match(el.textContent, /\d+/)
      }
      prefs[0].click()
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'mem/front/preferences' && r.method === 'POST'), false, 'no write on example click')

      // Step 2 (Star Map): Archive examples gone; empty canvas overlay appears.
      await ui.step(2)
      assert.equal(ui.find('[data-tour-example="preferences"]'), null, 'Archive examples removed immediately')
      assert.equal(ui.find('[data-tour-example="projects"]'), null, 'Archive project examples removed immediately')
      await ui.waitFor(() => ui.find('[data-tour-example="graph"]'), 'Step 2 empty canvas overlay appears')
      const overlay = ui.find('[data-tour-example="graph"]')
      assert.match(overlay.textContent, lang === 'en' ? /Example/ : /示例/)
      assert.match(overlay.textContent, lang === 'en' ? /No memories yet/ : /暂无记忆/)
      const circles = overlay.querySelectorAll('svg circle')
      const lines = overlay.querySelectorAll('svg line')
      assert.ok(circles.length >= 4 && circles.length <= 5, '4-5 themed SVG nodes')
      assert.ok(lines.length >= 4, 'themed SVG edges')
      assert.match(circles[0].getAttribute('fill'), /var\(--em-kind-/)

      // Steps 3 and 4 have no examples; the graph overlay is gone after leaving.
      await ui.step(3)
      assert.equal(ui.find('[data-tour-example]'), null, 'Dreaming step has no examples')
      await ui.step(4)
      assert.equal(ui.find('[data-tour-example]'), null, 'Settings step has no examples')

      // Closing the tour removes any examples immediately.
      await ui.action('close')
      assert.equal(ui.find('[data-tour-example]'), null, 'closing guide removes all examples')
    })

    test(`${host} (${lang}): unconfigured empty prefs keep the real notice beside the samples`, async t => {
      const ui = runConsole(t, {
        host, lang,
        archiveData: { preferences:{ configured:false, text:'' }, projects:[], sessions:[] },
      })
      await ui.mount()
      await ui.waitFor(ui.dialog, 'tour opens')
      await ui.waitFor(() => ui.document.querySelectorAll('[data-tour-example="preferences"]').length === 2, 'both samples visible')
      const notice = ui.find('.ems-example-note')
      assert.ok(notice, 'real empty notice stays visible beside the examples')
      assert.match(notice.textContent, lang === 'en' ? /No front-memory directory is configured/ : /未配置前置记忆目录/)
      assert.equal(ui.fixtureState.requests.some(r => r.route === 'mem/front/preferences' && r.method === 'POST'), false, 'samples never write')
    })

    test(`${host} (${lang}): Spotlight examples stay hidden when loading, errored, or merely filtered`, async t => {
      // Loading (pending archive & graph promises) -> no examples
      let resolveArchive, resolveGraph
      const loadingUi = runConsole(t, {
        host, lang,
        archiveData: () => new Promise(r => { resolveArchive = r }),
        graphData: () => new Promise(r => { resolveGraph = r }),
      })
      await loadingUi.mount()
      await loadingUi.waitFor(loadingUi.dialog, 'tour opens')
      await loadingUi.step(1)
      assert.equal(loadingUi.find('[data-tour-example="preferences"]'), null, 'no pref example while loading')
      assert.equal(loadingUi.find('[data-tour-example="projects"]'), null, 'no project example while loading')
      await loadingUi.step(2)
      assert.equal(loadingUi.find('[data-tour-example="graph"]'), null, 'no graph example while loading')
      await loadingUi.step(3)
      assert.equal(loadingUi.find('[data-tour-example]'), null, 'no examples on Dreaming while loading')
      // Resolve with real data -> still no examples
      await act(async () => {
        resolveArchive({ preferences:{ text:'- real pref\n' }, projects:[{ id:1, name:'real-proj', events:1, last:1700000000, created_ts:1700000000 }], sessions:[] })
        resolveGraph({ events:[{ id:1, ts:100, kind:'决定', text:'real atom', project:'real-proj', project_id:1, session:'s1' }], edges:[], positions:[], projects:[{ id:1, name:'real-proj', status:'active' }] })
      })
      await loadingUi.step(1)
      assert.equal(loadingUi.find('[data-tour-example]'), null, 'no examples when real data arrives')

      // Error -> no examples
      const errUi = runConsole(t, { host, lang, archiveData: new Error('archive err'), graphData: new Error('graph err') })
      await errUi.mount()
      await errUi.waitFor(errUi.dialog, 'tour opens')
      await errUi.step(1)
      await errUi.waitFor(() => /archive err/.test(errUi.document.body.textContent), 'archive error rendered')
      assert.equal(errUi.find('[data-tour-example]'), null, 'no example on archive error')
      await errUi.step(2)
      await errUi.waitFor(() => /graph err/.test(errUi.document.body.textContent), 'graph error rendered')
      assert.equal(errUi.find('[data-tour-example]'), null, 'no example on graph error')

      // Real graph events filtered to 0 visible nodes -> NO Step 2 example
      const filteredUi = runConsole(t, {
        host, lang, seen:true,
        graphData: { events:[{ id:1, ts:100, kind:'决定', text:'real atom', project:'alpha', project_id:1, session:'s1' }], edges:[], positions:[], projects:[{ id:1, name:'alpha', status:'active' }] },
      })
      await filteredUi.mount()
      await filteredUi.click('.ems-command [data-segment="graph"]')
      await filteredUi.waitFor(() => filteredUi.find('.em-atlas-card[data-active="true"]'), 'graph entry loads')
      await filteredUi.click('.em-atlas-day:not([disabled])')
      await filteredUi.waitFor(() => filteredUi.find('canvas[data-tour="graph-canvas"]'), 'enters graph canvas')
      // Filter out the only kind ('决定') so visible atoms = 0 while real events = 1
      await act(async () => {
        filteredUi.find('.em-atlas-kinds button')?.click()
      })
      await filteredUi.waitFor(() => filteredUi.find('.em-atlas-empty'), 'filtered empty state appears')
      await filteredUi.click('.ems-command [data-segment="settings"]')
      await filteredUi.click(GUIDE)
      await filteredUi.step(2)
      assert.equal(filteredUi.find('[data-tour-example="graph"]'), null, 'filtered empty graph must NOT show example overlay')
    })
  }
}

test('dsh (zh): stop feedback clears only when a new instance answers health', async t => {
  const ui = runConsole(t, {
    host:'dsh', lang:'zh', connected:true,
    statusData:{ ok:true, live:true, backends:[], runs:[] },
  })
  await ui.mount()
  await ui.waitFor(() => ui.find('.ems-identity .ems-button'), 'console ready')
  await ui.click('.ems-identity .ems-button')
  await act(async () => { byText(ui.document, '.ems-health-pop button', '停止服务').click() })
  await act(async () => { byText(ui.document, '.ems-veil.center .ems-dialog-actions button', '停止服务').click() })
  await ui.waitFor(() => ui.fixtureState.requests.some(r => r.route === 'shutdown'), 'stop sent')
  await ui.click('.ems-identity .ems-button')
  assert.equal(byText(ui.document, '.ems-health-pop button', '停止服务').disabled, true)
  // Same instance keeps answering: the stopped notice must survive the poll.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1700)) })
  assert.match(ui.find('.ems-restart')?.textContent || '', /已请求停止服务/, 'feedback survives old-instance replies')
  assert.equal(byText(ui.document, '.ems-health-pop button', '停止服务').disabled, true, 'still locked')
  // A genuinely new instance ends the stopped state.
  ui.fixtureState.healthExtra = { instance_id:'fixture-next' }
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 1800)) })
  assert.equal(ui.find('.ems-restart'), null, 'feedback clears on new instance')
  assert.equal(byText(ui.document, '.ems-health-pop button', '停止服务').disabled, false, 'controls unlocked')
})
