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
      case 'models': return { llama:{}, models:[] }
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
  assert.match(ui.dialog().textContent, new RegExp(`0${n}\\s*/\\s*04`))
}

for (const host of ['dsh', 'hermes']) {
  test(`${host} tour: auto-open, navigation, Escape, and persistence`, async t => {
    const ui = runConsole(t, { host })
    await ui.mount()
    await ui.waitFor(ui.dialog, 'connected tour appears')
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /原子事件.*项目与偏好.*关系图谱/s)
    assert.ok(ui.dialog().contains(ui.document.activeElement), 'focus enters the modal')
    await ui.key('ArrowLeft')
    assertStep(ui, 1)
    await ui.key('ArrowRight')
    assertStep(ui, 2)
    assert.match(ui.dialog().textContent, /会话活动.*记忆脉搏/s)
    await ui.action('prev')
    assertStep(ui, 1)
    await ui.action('next')
    assertStep(ui, 2)
    await ui.step(3)
    assertStep(ui, 3)
    assert.ok(ui.dialog().querySelector('kbd'), 'graph shortcuts use keyboard chips')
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
    await ui.step(4)
    await ui.key('ArrowRight')
    assertStep(ui, 4)
    await ui.action('finish')
    await ui.waitFor(() => !ui.dialog(), 'Start using dismisses the guide')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    assert.equal(ui.find('.ems-command [data-segment="archive"]').getAttribute('aria-pressed'), 'true')
    assert.equal(ui.document.activeElement, ui.find(GUIDE), 'manual close restores focus to Guide')
  })

  test(`${host} tour: English labels and model-panel deep link`, async t => {
    const ui = runConsole(t, { host, lang:'en', seen:true })
    await ui.mount()
    assert.equal(ui.dialog(), null)
    assert.match(ui.find(GUIDE).textContent, /Guide/)
    await ui.click(GUIDE)
    assertStep(ui, 1)
    assert.match(ui.dialog().textContent, /Events.*Projects.*Recall/is)
    await ui.step(4)
    assertStep(ui, 4)
    assert.match(ui.dialog().textContent, /Hugging\s*Face.*LM Studio/is)
    if (host === 'dsh') assert.match(ui.dialog().textContent, /standalone Web console/)
    else assert.match(ui.dialog().textContent, /Engine → Models & runtime/)
    ui.window.localStorage.removeItem(KEY)
    await ui.action('engine')
    await ui.waitFor(() => !ui.dialog(), 'CTA closes the tour')
    assert.equal(ui.window.localStorage.getItem(KEY), 'done')
    assert.equal(ui.find('.ems-command [data-segment="engine"]').getAttribute('aria-pressed'), 'true')
    assert.match(ui.find('.ems-drawer-head h2')?.textContent || '', /Models & runtime/)
    assert.ok(ui.fixtureState.calls.includes('models'), 'opens the actual model panel')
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
