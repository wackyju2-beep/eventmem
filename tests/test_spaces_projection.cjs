'use strict'

// Uses the same React 18/jsdom dependencies as test_archive_editor.cjs.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createSpaces } = require('../shared/theme/spaces')
const css = require('../shared/theme/spaces-css')
const { LAYOUT_CSS } = require('../shared/graph/styles')
const { LIGHT, DARK } = require('../shared/theme/tokens')

const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = name => require(deps ? path.join(deps, name) : name)
const { JSDOM } = load('jsdom')

async function mount({ reduced = false, mutatePreference } = {}) {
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
  function GraphFixture() {
    const [count, setCount] = React.useState(0)
    return React.createElement('button', { id:'graph-count', onClick:() => setCount(n => n + 1) }, `graph ${count}`)
  }
  const api = async (route, body) => {
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'- note\n' }, projects:[{ id:1, name:'Test', events:1, status:'active' }], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'mem/front/preferences' && mutatePreference) return mutatePreference(body)
    return {}
  }
  const root = createRoot(document.getElementById('root'))
  const props = { api, t:x => x, host:'test', mode:'paper', health:{ instance_id:'x' }, status:{}, renderGraph:() => React.createElement(GraphFixture), renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 }
  await act(async () => root.render(React.createElement(ConsoleSpaces, props)))
  const click = async element => { assert.ok(element); await act(async () => element.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const end = async (element, name) => {
    const event = new window.Event('animationend', { bubbles:true })
    Object.defineProperty(event, 'animationName', { value:name })
    await act(async () => element.dispatchEvent(event))
  }
  return { dom, root, act, click, end, pending }
}

test('neutral grid and border masks use theme text in both light and dark modes', () => {
  assert.equal(LIGHT['text-primary'], '#18181b')
  assert.equal(DARK['text-primary'], '#f4f4f5')
  assert.match(css, /linear-gradient\(to right,color-mix\(in srgb,var\(--em-text-primary\) 14%,transparent\) 1px,transparent 1px\)/)
  assert.match(css, /mask-image:radial-gradient\(circle 260px at var\(--mx/)
  assert.match(css, /\.ems-workspace :is\(\.ems-card,\.ems-project,\.ems-brick,\.em-atlas-card,\.em-atlas-day,\.em-atlas-project\)::before/)
  assert.match(css, /mask-composite:exclude/)
  assert.match(css, /background-size:30px 30px/)
  assert.match(css, /\.ems-dot\[data-pulse\]\s*\{animation:ems-breath 300ms ease-out\}/, 'status emphasis ends instead of repainting forever')
  assert.doesNotMatch(css, /animation:[^;{}]*\binfinite\b/, 'the idle workspace owns no perpetual CSS animation')
  assert.match(LAYOUT_CSS, /\.em-atlas-stage\s*\{[^}]*background:\s*transparent/s)
  assert.match(LAYOUT_CSS, /\.em-atlas:not\(\.ems-workspace \.em-atlas\)\s*\{[^}]*background-size:30px 30px/s)
  assert.match(LAYOUT_CSS, /--em-atlas-depth-opacity:\s*220ms/)
  assert.match(LAYOUT_CSS, /\.em-atlas\[data-view='chart'\] > \.em-atlas-stage\s*\{[^}]*transition-duration:\s*220ms/s)
  assert.match(LAYOUT_CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.em-atlas\[data-view\] :is\([^}]*animation: none; transition: none;/s,
    'independent graph reduced-motion rule matches the new animation specificity')
  const stageRule = css.match(/\.ems-stage\s*\{([^}]*)\}/)[1]
  const pageRule = css.match(/\.ems-space-page\s*\{([^}]*)\}/)[1]
  assert.match(stageRule, /display:grid/); assert.doesNotMatch(stageRule, /position:/)
  assert.match(pageRule, /grid-area:1 \/ 1/); assert.doesNotMatch(pageRule, /position:|transform:|opacity:/)
  assert.match(css, /\.ems-veil\s*\{position:absolute; inset:0; z-index:10;/)
  assert.match(css, /\.ems-command\s*\{\s*position:relative; z-index:5;/)
})

test('pointer projection schedules one RAF, uses latest coordinates, clears on exit and unmount', async () => {
  const fixture = await mount()
  const { dom, root, act, pending } = fixture
  const stage = document.querySelector('.ems-workspace')
  const tile = document.querySelector('.ems-project')
  const card = tile.closest('.ems-card')
  stage.getBoundingClientRect = () => ({ left:10, top:20, width:800, height:600 })
  card.getBoundingClientRect = () => ({ left:30, top:40, width:400, height:300 })
  tile.getBoundingClientRect = () => ({ left:50, top:60, width:120, height:80 })
  const move = (x, y) => tile.dispatchEvent(new window.MouseEvent('pointermove', { bubbles:true, clientX:x, clientY:y }))
  try {
    move(80, 90); move(90, 100); move(100, 110)
    assert.equal(pending.size, 1, 'all pointer moves in a frame coalesce')
    const callback = pending.values().next().value
    pending.clear(); callback()
    assert.equal(pending.size, 0, 'no perpetual animation frame')
    assert.equal(stage.style.getPropertyValue('--mx'), '90px')
    assert.equal(stage.style.getPropertyValue('--my'), '90px')
    assert.equal(tile.style.getPropertyValue('--ems-local-x'), '50px')
    assert.equal(tile.style.getPropertyValue('--ems-local-y'), '50px')
    assert.equal(card.style.getPropertyValue('--ems-local-x'), '70px')
    assert.ok(stage.hasAttribute('data-pointer'))
    assert.ok(tile.hasAttribute('data-specular') && card.hasAttribute('data-specular'))
    stage.dispatchEvent(new window.MouseEvent('pointerout', { bubbles:true, relatedTarget:document.body }))
    assert.equal(stage.hasAttribute('data-pointer'), false)
    assert.equal(tile.hasAttribute('data-specular'), false)
    assert.equal(card.hasAttribute('data-specular'), false)
    move(101, 111)
    assert.equal(pending.size, 1)
    await act(async () => root.unmount())
    assert.equal(pending.size, 0, 'unmount cancels a queued frame even after the root ref is cleared')
  } finally { dom.window.close() }
})

test('directional pages disable the outgoing page, handle fast switches and retain graph state', async () => {
  const { dom, root, act, click, end } = await mount()
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  const page = name => document.querySelector(`[data-space="${name}"]`)
  try {
    await click(tab('graph'))
    assert.equal(page('archive').dataset.motion, 'exit')
    assert.equal(page('archive').getAttribute('aria-hidden'), 'true')
    assert.ok(page('archive').hasAttribute('inert'))
    assert.equal(page('graph').dataset.motion, 'enter')
    assert.equal(page('graph').style.getPropertyValue('--ems-in-x'), '12px')
    const graphButton = document.querySelector('#graph-count')
    await click(graphButton)
    assert.equal(graphButton.textContent, 'graph 1')
    await click(tab('settings'))
    assert.equal(page('archive'), null, 'superseded outgoing page unmounts on a rapid switch')
    assert.equal(page('graph').dataset.motion, 'exit')
    assert.ok(page('graph').hasAttribute('inert'))
    await end(page('graph'), 'ems-space-out')
    assert.ok(page('graph').hidden, 'retained graph is hidden after its exit')
    await end(page('settings').querySelector('.ems-engine-switch'), 'ems-space-in')
    await click(tab('graph'))
    assert.equal(page('graph').style.getPropertyValue('--ems-in-x'), '-12px')
    assert.equal(document.querySelector('#graph-count'), graphButton)
    assert.equal(graphButton.textContent, 'graph 1', 'existing graph state survives the hidden interval')
    assert.equal(page('settings').getAttribute('aria-hidden'), 'true')
    await end(page('settings').querySelector('.ems-scroll'), 'ems-space-out')
    assert.equal(page('settings'), null, 'ordinary pages unmount after their exit')
    await end(page('graph'), 'ems-space-in')
    assert.equal(page('graph').hasAttribute('inert'), false)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('draft and busy drawers stay outside animated surfaces and retain the modal focus guard', async () => {
  let resolveSave
  const { dom, root, act, click, end } = await mount({ mutatePreference:() => new Promise(resolve => { resolveSave = resolve }) })
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  const page = name => document.querySelector(`[data-space="${name}"]`)
  const byText = (scope, text) => [...scope.querySelectorAll('button')].find(button => button.textContent.trim() === text)
  try {
    // Exercise opening a drawer during, rather than after, the entering animation.
    await click(tab('graph'))
    await click(tab('archive'))
    await end(page('graph'), 'ems-space-out')
    assert.ok(page('graph').hidden)
    const archive = page('archive'), scroll = archive.querySelector('.ems-scroll')
    assert.equal(archive.dataset.motion, 'enter')
    await click(archive.querySelector('.ems-pref'))
    const veil = archive.querySelector('.ems-veil')
    assert.equal(veil.parentElement, archive, 'archive drawer is a sibling, not a descendant of animated scroll')
    assert.equal(scroll.contains(veil), false)
    const drawer = veil.querySelector('[role="dialog"]')
    assert.equal(drawer.getAttribute('aria-modal'), 'true')
    await click(byText(drawer, '编辑'))
    const textarea = drawer.querySelector('textarea')
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(textarea, 'draft')
      textarea.dispatchEvent(new window.Event('input', { bubbles:true }))
    })
    const tabKey = new window.KeyboardEvent('keydown', { key:'Tab', bubbles:true, cancelable:true })
    drawer.dispatchEvent(tabKey)
    assert.equal(tabKey.defaultPrevented, true, 'modal traps Tab even when no focusable geometry is available')
    await click(drawer.querySelector('[aria-label="关闭"]'))
    const confirmation = [...archive.querySelectorAll('[role="dialog"]')].at(-1)
    assert.match(confirmation.textContent, /有未保存的修改/)
    await click(byText(confirmation, '取消'))
    assert.equal(textarea.value, 'draft')
    assert.equal(tab('archive').getAttribute('aria-pressed'), 'true')
    await click(byText(drawer, '保存'))
    assert.ok(resolveSave)
    assert.equal(drawer.querySelector('[aria-label="关闭"]').disabled, true)
    await click(veil)
    assert.ok(archive.contains(drawer), 'busy dialog cannot be dismissed by the backdrop')
    assert.equal(textarea.value, 'draft')
    await act(async () => resolveSave({ ok:true }))
    assert.equal(archive.querySelector('[role="dialog"]'), null)
    await end(scroll, 'ems-space-in')
    await click(tab('settings'))
    const engine = page('settings')
    await end(scroll, 'ems-space-out')
    assert.equal(page('archive'), null, 'archive unmounts after its animated surface finishes')
    await click(engine.querySelector('.ems-brick'))
    const engineVeil = engine.querySelector('.ems-veil')
    assert.ok(engineVeil)
    assert.ok(engineVeil.parentElement.classList.contains('ems-engine'), 'engine drawer is outside animated scroll')
    assert.equal(engine.querySelector('.ems-scroll').contains(engineVeil), false)
    await end(engine.querySelector('.ems-engine-switch'), 'ems-space-in')
    assert.ok(engine.contains(engineVeil), 'animation completion does not unmount the open dialog')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('reduced-motion navigation hides the retained graph immediately', async () => {
  const { dom, root, act, click } = await mount({ reduced:true })
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  try {
    await click(tab('graph'))
    assert.equal(document.querySelector('[data-space="archive"]'), null)
    await click(tab('settings'))
    assert.ok(document.querySelector('[data-space="graph"]').hidden)
    assert.equal(document.querySelector('[data-space="settings"]').dataset.motion, undefined)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})
