'use strict'

// Keyboard navigation for the segment sliders, directional space transitions and
// the drawer exit handshake. Uses the same React 18/jsdom dependencies as
// test_spaces_projection.cjs.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createSpaces } = require('../shared/theme/spaces')
const css = require('../shared/theme/spaces-css')

const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = name => require(deps ? path.join(deps, name) : name)
const { JSDOM } = load('jsdom')

async function mount({ reduced = false } = {}) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement; global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches:reduced })
  const pending = new Map()
  let next = 1
  window.requestAnimationFrame = fn => { const id = next++; pending.set(id, fn); return id }
  window.cancelAnimationFrame = id => pending.delete(id)
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { ConsoleSpaces } = createSpaces(React)
  const api = async (route) => {
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'- note\n' }, projects:[{ id:1, name:'Test', events:1, status:'active' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    return {}
  }
  const props = { api, t:x => x, host:'test', mode:'paper', health:{ instance_id:'x' }, status:{}, renderGraph:() => React.createElement('div', { id:'graph-fixture' }), renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 }
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(ConsoleSpaces, props)))
  const click = async element => { assert.ok(element); await act(async () => element.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const key = async (element, name) => {
    const event = new window.KeyboardEvent('keydown', { key:name, bubbles:true, cancelable:true })
    await act(async () => element.dispatchEvent(event))
    return event
  }
  const end = async (element, name) => {
    const event = new window.Event('animationend', { bubbles:true })
    Object.defineProperty(event, 'animationName', { value:name })
    await act(async () => element.dispatchEvent(event))
  }
  return { dom, root, act, click, key, end, pending }
}

test('segment sliders expose a roving tab stop and move with the arrow keys', async () => {
  const { dom, root, act, click, key } = await mount()
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  try {
    const group = tab('archive').parentElement
    assert.equal(group.getAttribute('role'), 'group')
    assert.equal(tab('archive').tabIndex, 0)
    assert.equal(tab('graph').tabIndex, -1)
    assert.equal(tab('dreaming').tabIndex, -1)
    assert.equal(tab('settings').tabIndex, -1)
    assert.equal(tab('archive').id, 'ems-tab-archive')
    assert.equal(tab('archive').getAttribute('aria-controls'), 'ems-page-archive')
    assert.ok(document.getElementById('ems-page-archive'), 'each segment points at a mounted page id')

    const right = await key(group, 'ArrowRight')
    assert.equal(right.defaultPrevented, true, 'arrow keys stay inside the slider')
    assert.equal(tab('graph').getAttribute('aria-pressed'), 'true')
    assert.equal(tab('graph').tabIndex, 0)
    assert.equal(tab('archive').tabIndex, -1)
    assert.equal(document.activeElement, tab('graph'), 'focus follows the selection')

    // The Settings slider is a second instance with its own roving stop.
    await click(tab('settings'))
    const settingsGroup = document.querySelector('[data-space="settings"] .ems-engine-switch .ems-segments')
    assert.ok(settingsGroup, 'the settings space carries its own segment slider')
    const settingsTabs = [...settingsGroup.querySelectorAll('[data-segment]')]
    assert.equal(settingsTabs.filter(button => button.tabIndex === 0).length, 1)
    const at = settingsTabs.findIndex(button => button.tabIndex === 0)
    await key(settingsGroup, 'ArrowLeft')
    const moved = [...settingsGroup.querySelectorAll('[data-segment]')].find(button => button.tabIndex === 0)
    assert.equal(settingsTabs[(at - 1 + settingsTabs.length) % settingsTabs.length].dataset.segment, moved.dataset.segment)
    await click(settingsGroup.querySelector('[data-segment="appearance"]'))
    assert.ok(document.querySelector('[data-space="settings"] [aria-label="主题"]'), 'theme toggle lives in Settings > Appearance')

    await click(tab('archive'))
    const home = await key(group, 'Home')
    assert.equal(home.defaultPrevented, true)
    assert.equal(tab('archive').getAttribute('aria-pressed'), 'true')
    // Wrapping backwards from the first stop lands on the last one.
    const wrap = await key(group, 'ArrowLeft')
    assert.equal(wrap.defaultPrevented, true)
    assert.equal(tab('settings').getAttribute('aria-pressed'), 'true')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('the slider pill measures the active segment instead of splitting the track evenly', async () => {
  const { dom, root, act, click } = await mount()
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  try {
    const group = tab('archive').parentElement
    const pill = group.querySelector('i')
    // The pill consumes layout offsets: while a space page scales in or out every
    // client rect moves with it, while offsetLeft/offsetWidth stay in layout units.
    // The rects below are deliberately wrong so a regression to rect math shows up.
    const scaled = () => ({ left:9999, top:9999, width:9999, height:9999, right:19999, bottom:19999 })
    const layout = (node, left, width) => {
      node.getBoundingClientRect = scaled
      Object.defineProperty(node, 'offsetLeft', { value:left, configurable:true })
      Object.defineProperty(node, 'offsetWidth', { value:width, configurable:true })
      Object.defineProperty(node, 'offsetParent', { value:group, configurable:true })
    }
    layout(tab('archive'), 3, 90)
    layout(tab('graph'), 97, 74)
    layout(tab('dreaming'), 175, 96)
    layout(tab('settings'), 275, 128)

    await click(tab('graph'))
    assert.equal(pill.style.width, '74px', 'the pill takes the measured width of the active button')
    assert.equal(pill.style.transform, 'translate3d(97px,0,0)', 'the pill starts at the measured button edge')
    await click(tab('settings'))
    assert.equal(pill.style.width, '128px')
    assert.equal(pill.style.transform, 'translate3d(275px,0,0)')

    // The motion specs live in the stylesheet rather than in the markup.
    assert.match(css, /\.ems-segments > i \{[^}]*transition:transform 360ms var\(--ems-spring\), width 360ms var\(--ems-spring\)/, 'the active pill keeps its spring glide inside the reserved menu clip room')
    assert.match(css, /animation:ems-space-in 340ms cubic-bezier\(\.16,1,\.3,1\) both/)
    assert.match(css, /animation:ems-space-out 260ms cubic-bezier\(\.4,0,\.2,1\) both/)
    assert.match(css, /animation:ems-dock 260ms cubic-bezier\(\.16,1,\.3,1\)/)
    assert.match(css, /animation:ems-undock 180ms cubic-bezier\(\.4,0,1,1\) both/)
    assert.match(css, /@keyframes ems-undock \{from \{opacity:1;transform:translate3d\(0,0,0\)\} to \{opacity:0;transform:translate3d\(24px,0,0\)\}\}/)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('space transitions carry the direction of travel in both scroll offsets', async () => {
  const { dom, root, act, click } = await mount()
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  const page = name => document.querySelector(`[data-space="${name}"]`)
  try {
    // Later space: incoming page enters from the right, outgoing one leaves left.
    await click(tab('settings'))
    assert.equal(page('settings').style.getPropertyValue('--ems-in-x'), '72px')
    assert.equal(page('archive').style.getPropertyValue('--ems-out-x'), '-72px')
    // Earlier space: the same pair of keyframes reverses direction.
    await click(tab('archive'))
    assert.equal(page('archive').style.getPropertyValue('--ems-in-x'), '-72px')
    assert.equal(page('settings').style.getPropertyValue('--ems-out-x'), '72px')
    assert.equal(page('settings').dataset.motion, 'exit')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('a drawer plays an exit animation before the host drops it', async () => {
  const { dom, root, act, click, end } = await mount()
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(page('archive').querySelector('.ems-pref-section'))
    await click(page('archive').querySelector('.ems-pref'))
    const veil = page('archive').querySelector('.ems-veil')
    const panel = veil.querySelector('[role="dialog"]')
    assert.equal(veil.hasAttribute('data-leaving'), false)
    await click(panel.querySelector('[aria-label="关闭"]'))
    assert.ok(document.body.contains(panel), 'the panel survives its own close request')
    assert.equal(veil.hasAttribute('data-leaving'), true, 'the veil fades while the panel slides out')
    await end(panel, 'ems-undock')
    assert.equal(page('archive').querySelector('.ems-veil'), null, 'the exit animation end commits the close')
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('a centered dialog closes on its scaled exit animation', async () => {
  const { dom, root, act, click, end } = await mount()
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(document.querySelector('.ems-identity .ems-button'))
    await click([...document.querySelectorAll('.ems-health-pop button')].find(button => button.textContent.trim() === '重启服务'))
    const veil = document.querySelector('.ems-veil.center')
    const panel = veil.querySelector('[role="dialog"]')
    await click(panel.querySelector('[aria-label="关闭"]'))
    assert.equal(veil.hasAttribute('data-leaving'), true)
    await end(panel, 'ems-undock-center')
    assert.equal(document.querySelector('.ems-veil.center'), null)
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('reduced motion skips the drawer exit handshake', async () => {
  const { dom, root, act, click } = await mount({ reduced:true })
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(page('archive').querySelector('.ems-pref-section'))
    await click(page('archive').querySelector('.ems-pref'))
    const panel = page('archive').querySelector('[role="dialog"]')
    await click(panel.querySelector('[aria-label="关闭"]'))
    assert.equal(page('archive').querySelector('.ems-veil'), null, 'no waiting on animation frames when motion is reduced')
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('a dialog action inside the panel runs the same exit handshake', async () => {
  const { dom, root, act, click, end } = await mount()
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(page('archive').querySelector('.ems-pref-section'))
    await click(page('archive').querySelector('.ems-pref'))
    const veil = page('archive').querySelector('.ems-veil')
    const panel = veil.querySelector('[role="dialog"]')
    // The cancel action only exists once the entry is being edited.
    await click([...panel.querySelectorAll('.ems-edit-actions button')].find(button => button.textContent.trim() === '编辑'))
    const cancel = [...panel.querySelectorAll('.ems-edit-actions button')].find(button => button.textContent.trim() === '取消')
    assert.ok(cancel, 'the detail panel carries its own cancel action')
    await click(cancel)
    assert.ok(document.body.contains(panel), 'an internal cancel animates out instead of dropping the panel')
    assert.equal(veil.hasAttribute('data-leaving'), true)
    await end(panel, 'ems-undock')
    assert.equal(page('archive').querySelector('.ems-veil'), null, 'the animation end commits the close')
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('a jump out of the project panel animates the drawer before switching spaces', async () => {
  const { dom, root, act, click, end } = await mount()
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(page('archive').querySelector('.ems-project'))
    const veil = page('archive').querySelector('.ems-veil')
    const panel = veil.querySelector('[role="dialog"]')
    const jump = [...panel.querySelectorAll('button')].find(button => button.textContent.trim().startsWith('在星图中探索'))
    assert.ok(jump, 'the project panel offers a jump into the atlas')
    await click(jump)
    assert.ok(document.body.contains(panel), 'the jump waits for the drawer exit instead of unmounting it')
    assert.equal(veil.hasAttribute('data-leaving'), true)
    assert.equal(page('graph'), null, 'the space switch is deferred until the exit animation ends')
    await end(panel, 'ems-undock')
    assert.equal(page('archive').querySelector('.ems-veil'), null, 'the exit commits the jump')
    assert.equal(page('graph').getAttribute('aria-hidden'), 'false', 'the jump lands on the atlas')
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('render-prop dialogs mount without React key warnings', async () => {
  const { dom, root, act, click } = await mount()
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const errors = []
  const original = console.error
  console.error = (...args) => { errors.push(args.map(String).join(' ')); original.apply(console, args) }
  const keyWarnings = () => errors.filter(message => message.includes('unique "key"'))
  try {
    // RemovePreference: its body is several siblings, so an array child would warn.
    await click(page('archive').querySelector('.ems-pref-section'))
    await click([...page('archive').querySelectorAll('.ems-pref-tools button')].find(button => button.textContent.trim() === '删除'))
    const check = page('archive').querySelector('.ems-pref-check')
    assert.ok(check, 'the selection mode exposes a checkbox')
    await click(check)
    await click([...page('archive').querySelectorAll('.ems-pref-tools button')].find(button => button.getAttribute('aria-label') === '确认删除'))
    assert.ok(document.querySelector('[role="dialog"]'), 'the removal confirmation is mounted')
    assert.deepEqual(keyWarnings(), [], 'the removal body is not a keyed list')

    // confirmRestart: same shape, rendered from the header popover.
    await click(document.querySelector('.ems-identity .ems-button'))
    await click([...document.querySelectorAll('.ems-health-pop button')].find(button => button.textContent.trim() === '重启服务'))
    assert.ok(document.querySelector('.ems-veil.center [role="dialog"]'), 'the restart confirmation is mounted')
    assert.deepEqual(keyWarnings(), [], 'the restart body is not a keyed list')
    await act(async () => root.unmount())
  } finally { console.error = original; dom.window.close() }
})

test('a confirm dialog cancels through its exit animation', async () => {
  const { dom, root, act, click, end } = await mount()
  const computed = window.getComputedStyle
  window.getComputedStyle = (node, ...rest) => node?.getAttribute?.('role') === 'dialog'
    ? { animationDuration:'0.18s' }
    : computed.call(window, node, ...rest)
  try {
    await click(document.querySelector('.ems-identity .ems-button'))
    await click([...document.querySelectorAll('.ems-health-pop button')].find(button => button.textContent.trim() === '重启服务'))
    const veil = document.querySelector('.ems-veil.center')
    const panel = veil.querySelector('[role="dialog"]')
    const cancel = [...panel.querySelectorAll('.ems-dialog-actions button')].find(button => button.textContent.trim() === '取消')
    await click(cancel)
    assert.ok(document.body.contains(panel), 'the confirmation stays mounted for its exit animation')
    assert.equal(veil.hasAttribute('data-leaving'), true)
    await end(panel, 'ems-undock-center')
    assert.equal(document.querySelector('.ems-veil.center'), null)
    await act(async () => root.unmount())
  } finally { window.getComputedStyle = computed; dom.window.close() }
})

test('dynamic island collapses exactly 2000ms after mouseleave even after clicking a tab', async () => {
  const { dom, root, act, click } = await mount()
  const origSetTimeout = global.setTimeout
  const origClearTimeout = global.clearTimeout
  const winSetTimeout = window.setTimeout
  const winClearTimeout = window.clearTimeout
  const scheduled = new Map()
  let nextTimer = 90000
  const interceptSet = (fallback) => (fn, delay, ...args) => {
    if (delay === 2000) {
      const id = nextTimer++
      scheduled.set(id, { fn, delay, args, cleared:false })
      return id
    }
    return fallback(fn, delay, ...args)
  }
  const interceptClear = (fallback) => (id) => {
    const entry = scheduled.get(id)
    if (entry) { entry.cleared = true; scheduled.delete(id); return }
    return fallback(id)
  }
  global.setTimeout = interceptSet(origSetTimeout)
  global.clearTimeout = interceptClear(origClearTimeout)
  window.setTimeout = interceptSet(winSetTimeout)
  window.clearTimeout = interceptClear(winClearTimeout)
  try {
    const header = document.querySelector('.ems-command')
    const graphTab = document.querySelector('[data-segment="graph"]')
    const expanded = () => header.hasAttribute('data-expanded')
    const fire = async (node, type, init = {}) => act(async () => node.dispatchEvent(new window.MouseEvent(type, { bubbles:true, relatedTarget:document.body, ...init })))
    const flushTimers = async () => {
      const entries = [...scheduled.values()]
      scheduled.clear()
      for (const entry of entries) {
        if (!entry.cleared) await act(async () => entry.fn(...entry.args))
      }
    }

    assert.equal(expanded(), false)
    await fire(header, 'mouseover')
    assert.equal(expanded(), true)

    // Click a tab (mouse pointerdown + focus + click), then leave: must schedule 2000ms and collapse.
    await act(async () => {
      graphTab.dispatchEvent(new window.Event('pointerdown', { bubbles:true }))
      graphTab.focus()
    })
    await click(graphTab)
    assert.equal(document.activeElement, graphTab)
    await fire(header, 'mouseout')
    assert.equal(scheduled.size, 1, 'mouseleave schedules one 2000ms collapse timer')
    assert.equal(expanded(), true, 'island stays expanded before 2000ms elapses')

    // Re-entering before 2000ms cancels the collapse timer.
    await fire(header, 'mouseover')
    assert.equal(scheduled.size, 0, 'mouseenter cancels the pending collapse timer')
    assert.equal(expanded(), true)

    // Leaving again schedules 2000ms; firing it collapses and blurs the mouse-clicked tab.
    await fire(header, 'mouseout')
    assert.equal(scheduled.size, 1)
    await flushTimers()
    assert.equal(expanded(), false, 'island collapses after 2000ms')
    assert.notEqual(document.activeElement, graphTab, 'mouse-clicked tab is blurred on collapse')

    // Keyboard navigation keeps the island open until focus leaves the header.
    await fire(header, 'mouseover')
    await act(async () => {
      graphTab.dispatchEvent(new window.KeyboardEvent('keydown', { key:'Tab', bubbles:true }))
      graphTab.focus()
    })
    await fire(header, 'mouseout')
    await flushTimers()
    assert.equal(expanded(), true, 'keyboard focus inside the island keeps it open after mouseleave')

    await act(async () => {
      graphTab.dispatchEvent(new window.FocusEvent('focusout', { bubbles:true, relatedTarget:document.body }))
    })
    assert.equal(scheduled.size, 1, 'blurring out of the header schedules the 2000ms collapse')
    await flushTimers()
    assert.equal(expanded(), false)

  } finally {
    await act(async () => root.unmount())
    global.setTimeout = origSetTimeout
    global.clearTimeout = origClearTimeout
    window.setTimeout = winSetTimeout
    window.clearTimeout = winClearTimeout
    dom.window.close()
  }
})
