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

function runConsole(t, { host = 'dsh', lang = 'zh', connected = true, seen = false, denyStorage = false } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://example.test/', pretendToBeVisual:true })
  const { window } = dom
  const { document } = window
  const container = document.querySelector('#root')
  const restore = []
  function bindGlobal(key, descriptor) {
    const before = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable:true, ...descriptor })
    restore.push(() => before ? Object.defineProperty(globalThis, key, before) : delete globalThis[key])
  }
  for (const [key, value] of Object.entries({ window, document, navigator:window.navigator, IS_REACT_ACT_ENVIRONMENT:true })) {
    bindGlobal(key, { value })
  }
  bindGlobal('localStorage', { get:() => window.localStorage })
  // jsdom does not lay out boxes. Give the real shipped elements measurable
  // geometry, including a full-size canvas and a compact card with room below.
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width:right-left, height:bottom-top })
  Object.defineProperty(window.HTMLElement.prototype, 'getBoundingClientRect', { value:function () {
    if (this.matches('canvas[data-tour]')) return rect(20, 70, window.innerWidth-20, window.innerHeight-20)
    if (this.matches('[data-tour="models-runtime"]')) return rect(30, 220, 350, 310)
    if (this.matches('[data-tour]')) return rect(30, 62, 350, 300)
    if (this.matches('[role="dialog"]')) return rect(0, 0, Math.min(window.innerWidth-20, 350), this.querySelector('[data-onboarding-step="5"]') ? 290 : 200)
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

  const fixtureState = { connected, lang, calls:[] }
  const hostCleanup = []
  let root = createRoot(container)
  t.after(async () => {
    try {
      await act(async () => root.unmount())
      for (const dispose of hostCleanup.reverse()) if (typeof dispose === 'function') dispose()
    } finally {
      for (const fn of restore.reverse()) fn()
      window.close()
    }
  })

  const baseUrl = 'http://127.0.0.1:9123'
  const daemon = { ok:true, status:'ok', schema:12, db:'fixture.db', dbId:'0000000000000000', instanceId:'fixture', instance_id:'fixture' }
  const windows = 'irm https://example.test/install.ps1 | iex'
  function payload(route) {
    fixtureState.calls.push(route)
    if (route === 'setup') return {
      adapter:{ loaded:true, version:'test' },
      config:{ mode:'local', baseUrl, tunnel:false, tunnelHost:'', expectDbId:'', tokenFile:'', hasToken:false },
      daemon:fixtureState.connected ? daemon : null,
      checks:[{ id:'daemon', label:'记忆服务', state:fixtureState.connected ? 'ok' : 'bad' }],
      installHints:fixtureState.connected ? null : {
        consoleUrl:baseUrl, commands:[{ id:'windows', label:'Windows (PowerShell)', command:windows }],
      },
    }
    if (route === 'i18n') return { lang:fixtureState.lang, map:{} }
    if (!fixtureState.connected) throw new Error('daemon unreachable')
    switch (route) {
      case 'health': return daemon
      case 'status': return { ok:true, backends:[], runs:[] }
      case 'stats': return { events:0, edges:0, kinds:{}, projects:[] }
      case 'mem/archive': return { preferences:{ text:'' }, projects:[], sessions:[] }
      case 'graph': case 'mem/graph': return { events:[], edges:[], positions:[], projects:[] }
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
    const fetch = async url => {
      try {
        const data = payload(new URL(url, window.location.href).searchParams.get('path'))
        return { ok:true, status:200, json:async () => data }
      } catch (error) {
        return { ok:false, status:502, json:async () => ({ error:error.message }) }
      }
    }
    bindGlobal('fetch', { value:fetch })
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
    graph.register({ rest:async route => payload(route.slice(1)), onDispose:fn => hostCleanup.push(fn) })
    let page
    factory(React, jsx, jsxs, 'routes', { right:'right' }, 'span', () => {}, {}).register({
      rest:async route => payload(route.slice(5)),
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
  assert.match(ui.dialog().textContent, /06/)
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
  test(`${host} tour: six steps switch real pages and illuminate real controls`, async t => {
    const ui = runConsole(t, { host })
    await ui.mount()
    await ui.waitFor(ui.dialog, 'connected tour appears')
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /自动记下对话重点.*习惯通用，项目分开.*越用越懂你/s)
    assert.equal(ui.find('[data-tour-active]'), null)
    assert.ok(ui.dialog().contains(ui.document.activeElement), 'focus enters the guide')
    await ui.key('ArrowLeft')
    assertStep(ui, 1)
    await ui.key('ArrowRight')
    assertStep(ui, 2)
    await assertSpotlight(ui, 'archive', 'preferences')
    assert.match(ui.dialog().textContent, /新增.*删除.*会话活动/s)
    await ui.action('next')
    assertStep(ui, 3)
    await assertSpotlight(ui, 'archive', 'projects')
    assert.equal(ui.find('[data-tour="preferences"][data-tour-active]'), null)
    await ui.step(4)
    assertStep(ui, 4)
    await assertSpotlight(ui, 'graph', 'graph-canvas')
    assert.ok(ui.find('canvas[data-tour-active]'), 'guide opens the real graph beyond its entrance')
    Object.assign(ui.window, { innerWidth:360, innerHeight:520 })
    ui.window.dispatchEvent(new ui.window.Event('resize'))
    await ui.waitFor(() => parseFloat(ui.find('[data-spotlight-for]').style.width) < 400, 'spotlight remeasures at phone size')
    await assertSpotlight(ui, 'graph', 'graph-canvas')
    await ui.key('ArrowRight')
    assertStep(ui, 5)
    await assertSpotlight(ui, 'engine', 'models-runtime')
    assert.ok(parseFloat(ui.dialog().style.getPropertyValue('--ems-tour-h')) < 290, 'scrollable bubble fits beside a short phone-sized target')
    assert.match(ui.dialog().textContent, /一键安装推荐组合.*国内镜像/s)
    await ui.action('next')
    assertStep(ui, 6)
    assert.ok(activeTab(ui, 'engine'))
    assert.equal(ui.find('[data-tour-active]'), null)
    await ui.key('Escape')
    await ui.waitFor(() => !ui.dialog(), 'Escape dismisses the guide')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    await ui.remount()
    assert.equal(ui.dialog(), null)
    ui.find(GUIDE).focus()
    await ui.click(GUIDE)
    assertStep(ui, 1)
    const next = ui.find('[data-ems-onboarding-action="next"]')
    next.focus()
    await ui.key('Tab')
    assert.equal(ui.document.activeElement, ui.find('[data-ems-onboarding-step="1"]'))
    await ui.key('Tab', { shiftKey:true })
    assert.equal(ui.document.activeElement, next)
    await ui.step(6)
    await ui.key('ArrowRight')
    assertStep(ui, 6)
    await ui.action('finish')
    assert.equal(ui.dialog(), null)
    assert.equal(ui.document.activeElement, ui.find(GUIDE), 'manual close restores focus to Guide')
    assert.ok(activeTab(ui, 'engine'))
  })

  test(`${host} tour: English labels and model-panel deep link`, async t => {
    const ui = runConsole(t, { host, lang:'en', seen:true })
    await ui.mount()
    assert.equal(ui.dialog(), null)
    assert.match(ui.find(GUIDE).textContent, /Guide/)
    await ui.click(GUIDE)
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /Welcome to Memory Console/)
    for (let step = 1; step <= 6; step++) {
      await ui.step(step)
      assertStep(ui, step)
      assert.doesNotMatch(ui.dialog().textContent, /hf-mirror|China|embedding_only|\(recommended\)|decision\.backends/i)
      if (step === 5) assert.match(ui.dialog().textContent, /Models & runtime.*Install Recommended Bundle.*Backend chain/s)
    }
    ui.window.localStorage.removeItem(KEY)
    await ui.action('engine')
    await ui.waitFor(() => !ui.dialog(), 'CTA closes the tour')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    assert.ok(activeTab(ui, 'engine'))
    assert.match(ui.find('.ems-drawer-head h2')?.textContent || '', /Models & runtime/)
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
  await ui.step(6)
  ui.window.localStorage.removeItem(KEY)
  await ui.action('engine')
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
  await ui.click(GUIDE)
  assertStep(ui, 1)
})
