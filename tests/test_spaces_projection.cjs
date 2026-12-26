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

async function mount({ reduced = false, mutatePreference, status = {} } = {}) {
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
  const props = { api, t:x => x, host:'test', mode:'paper', health:{ instance_id:'x' }, status, renderGraph:() => React.createElement(GraphFixture), renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 }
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
  assert.match(css, /linear-gradient\(to right,var\(--ems-grid\) 1px,transparent 1px\)/)
  assert.match(css, /--ems-grid: color-mix\(in srgb, var\(--em-text-primary\) 4%, transparent\)/)
  assert.match(css, /\.ems-workspace::before\s*\{[^}]*feTurbulence[^}]*background-size:160px 160px/s, 'static grain layer')
  assert.doesNotMatch(css, /\.ems-workspace::before[^{]*\{[^}]*animation:/s)
  assert.match(css, /\.ems-ambient\s*\{[^}]*width:520px; height:520px[^}]*pointer-events:none/s)
  assert.match(css, /\.ems-ambient\[data-on\]\s*\{opacity:\.06\}/)
  assert.match(css, /\.ems-workspace :is\(\.ems-card,\.ems-project,\.ems-brick,\.em-atlas-card,\.em-atlas-day,\.em-atlas-project\) > \.ems-rim/)
  assert.match(css, /\.ems-rim-light[^{]*\{[^}]*radial-gradient/s)
  assert.match(css, /mask-composite:exclude/)
  assert.match(css, /background-size:30px 30px/)
  assert.match(css, /\.ems-dot\[data-pulse\]\s*\{animation:ems-breath 300ms ease-out\}/, 'status emphasis ends instead of repainting forever')
  assert.match(css, /content-visibility:auto; contain-intrinsic-size:auto 110px/)
  const infiniteSelectors = [...css.matchAll(/([^{}]+)\{([^{}]*animation:[^;{}]*\binfinite\b[^{}]*)\}/g)].map(m => m[1].trim())
  assert.ok(infiniteSelectors.length > 0)
  for (const selector of infiniteSelectors) assert.match(selector, /\[data-running\]/, `perpetual animation must be gated by an active run, got: ${selector}`)
  assert.doesNotMatch(css.match(/\.ems-command\s*\{[^}]*\}/s)?.[0] || '', /backdrop-filter/)
  assert.match(css, /\.ems-veil\s*\{[^}]*backdrop-filter:blur\(4px\)/s)
  assert.match(LAYOUT_CSS, /\.em-atlas-stage\s*\{[^}]*background:\s*transparent/s)
  assert.match(LAYOUT_CSS, /\.em-atlas:not\(\.ems-workspace \.em-atlas\)\s*\{[^}]*background-size:30px 30px/s)
  assert.match(LAYOUT_CSS, /--em-atlas-depth-opacity:\s*260ms var\(--ems-fluid\)/)
  assert.match(LAYOUT_CSS, /\.em-atlas\[data-view='chart'\] > \.em-atlas-stage\s*\{[^}]*transition-duration:\s*260ms/s)
  assert.match(LAYOUT_CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.em-atlas\[data-view\] :is\([^}]*animation: none; transition: none;/s,
    'independent graph reduced-motion rule matches the new animation specificity')
  const stageRule = css.match(/\.ems-stage\s*\{([^}]*)\}/)[1]
  const pageRule = css.match(/\.ems-space-page\s*\{([^}]*)\}/)[1]
  assert.match(stageRule, /display:grid/); assert.doesNotMatch(stageRule, /position:/)
  assert.match(pageRule, /grid-area:1 \/ 1/); assert.doesNotMatch(pageRule, /position:|transform:|opacity:/)
  assert.match(css, /\.ems-veil\s*\{position:absolute; inset:0; z-index:10;/)
  assert.match(css, /\.ems-command\s*\{\s*position:relative; z-index:5;/)
})

test('ambient glow coalesces moves into one RAF, damps to rest, sleeps on exit/unmount, and rim light is hover-isolated', async () => {
  const fixture = await mount()
  const { dom, root, act, pending } = fixture
  const stage = document.querySelector('.ems-workspace')
  const tile = document.querySelector('.ems-project')
  const card = tile.closest('.ems-card')
  const glow = stage.querySelector('.ems-ambient')
  assert.ok(glow, 'pre-rendered ambient glow layer is mounted')
  stage.getBoundingClientRect = () => ({ left:10, top:20, width:800, height:600 })
  card.getBoundingClientRect = () => ({ left:30, top:40, width:400, height:300 })
  tile.getBoundingClientRect = () => ({ left:50, top:60, width:120, height:80 })
  const move = (x, y) => stage.dispatchEvent(new window.MouseEvent('pointermove', { bubbles:true, clientX:x, clientY:y }))
  const runFrame = async () => {
    const callback = pending.values().next().value
    pending.clear()
    await act(async () => callback(performance.now()))
  }
  try {
    move(100, 110); move(140, 150)
    assert.equal(pending.size, 1, 'all pointer moves in a frame coalesce')
    assert.equal(stage.style.getPropertyValue('--mx'), '', 'root container receives no pointer CSS variables')
    assert.equal(tile.style.getPropertyValue('--ems-local-x'), '')
    assert.ok(glow.hasAttribute('data-on'))
    assert.equal(stage.hasAttribute('data-pointer'), false)
    assert.equal(tile.hasAttribute('data-specular') || card.hasAttribute('data-specular'), false)
    await runFrame()
    assert.match(glow.style.transform, /^translate3d\(9[0-9](\.\d+)?px,9[0-9](\.\d+)?px,0\)$/)
    let frames = 0
    while (pending.size && frames < 200) { await runFrame(); frames++ }
    assert.ok(frames > 3 && frames < 100, 'damped inertia converges over multiple frames then stops')
    assert.match(glow.style.transform, /^translate3d\(130px,130px,0\)$/)
    move(300, 260)
    assert.equal(pending.size, 1)
    frames = 0
    while (pending.size && frames < 200) { await runFrame(); frames++ }
    assert.ok(frames > 3 && frames < 100, 'second target converges then stops')
    assert.match(glow.style.transform, /^translate3d\(2[89]\d(\.\d+)?px,2[45]\d(\.\d+)?px,0\)$/)
    move(300, 260)
    assert.equal(pending.size, 0, 'stationary pointer schedules nothing')
    move(310, 270)
    stage.dispatchEvent(new window.MouseEvent('pointerleave', { bubbles:false, relatedTarget:document.body }))
    assert.equal(pending.size, 0, 'pointerleave cancels a queued frame')
    assert.equal(glow.hasAttribute('data-on'), false)
    move(320, 280)
    assert.equal(pending.size, 1)
    await runFrame()
    assert.equal(glow.hasAttribute('data-on'), true)
    tile.dispatchEvent(new window.MouseEvent('pointerover', { bubbles:true, clientX:80, clientY:90, relatedTarget:document.body }))
    assert.equal(tile.hasAttribute('data-rim'), false, 'project cards read through the glide pill, not a rim sweep')
    card.dispatchEvent(new window.MouseEvent('pointerover', { bubbles:true, clientX:80, clientY:90, relatedTarget:document.body }))
    assert.ok(card.hasAttribute('data-rim'))
    const light = card.querySelector(':scope > .ems-rim > .ems-rim-light')
    assert.ok(light && /^translate3d\(50px,50px,0\)$/.test(light.style.transform))
    const otherCard = [...document.querySelectorAll('.ems-card')].find(node => node !== card)
    assert.ok(otherCard)
    assert.equal(otherCard.hasAttribute('data-rim'), false, 'unhovered cards stay dark')
    card.dispatchEvent(new window.MouseEvent('pointerout', { bubbles:true, relatedTarget:document.body }))
    assert.equal(card.hasAttribute('data-rim'), false)
    move(330, 290)
    assert.equal(pending.size, 1)
    await act(async () => root.unmount())
    assert.equal(pending.size, 0, 'unmount cancels a queued frame even after the root ref is cleared')
  } finally { dom.window.close() }
})

test('reduced motion skips the ambient glow loop entirely', async () => {
  const { dom, root, act, pending } = await mount({ reduced:true })
  try {
    const stage = document.querySelector('.ems-workspace')
    stage.getBoundingClientRect = () => ({ left:0, top:0, width:800, height:600 })
    stage.dispatchEvent(new window.MouseEvent('pointermove', { bubbles:true, clientX:100, clientY:100 }))
    assert.equal(pending.size, 0)
    assert.equal(stage.querySelector('.ems-ambient').hasAttribute('data-on'), false)
    await act(async () => root.unmount())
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
    assert.equal(page('graph').style.getPropertyValue('--ems-in-x'), '72px')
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
    assert.equal(page('graph').style.getPropertyValue('--ems-in-x'), '-72px')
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
    await click(archive.querySelector('.ems-pref-section'))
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
    await click(engine.querySelector('.ems-engine-switch [data-segment="schedule"]'))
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

test('archive project grid and pulse kind strip share 2D glide pills without the static gauge ruler', async () => {
  const { dom, root, act } = await mount()
  try {
    assert.ok(document.querySelector('.ems-project-grid > .ems-glide-pill'), 'project grid has a glide pill')
    assert.ok(document.querySelector('.ems-kind-strip > .ems-glide-pill'), 'kind strip has a glide pill')
    const sectionList = document.querySelector('.ems-pref-sections')
    const sectionPill = sectionList?.querySelector(':scope > .ems-glide-pill')
    assert.ok(sectionPill, 'preference section cards share the glide pill')
    const section = sectionList?.querySelector(':scope > .ems-pref-section')
    assert.ok(section, 'preference section cards are direct children of the glide container')
    await act(async () => section.dispatchEvent(new window.Event('pointerover', { bubbles:true })))
    assert.ok(sectionPill.hasAttribute('data-on'), 'hovering a preference section lights the glide pill')
    assert.ok(document.querySelector('.ems-spectrum'), 'colored spectrum stays')
    assert.equal(document.querySelector('.ems-gauge-ruler'), null)
    assert.equal(document.querySelector('.ems-gauge-sweep'), null)
    assert.match(css, /\.ems-glide-pill\s*\{[^}]*transition:[^}]*transform 360ms cubic-bezier\(0\.34,1\.24,0\.64,1\)[^}]*width 360ms cubic-bezier\(0\.34,1\.24,0\.64,1\)[^}]*height 360ms cubic-bezier\(0\.34,1\.24,0\.64,1\)[^}]*opacity 320ms var\(--ems-fluid\)/s)
    assert.match(css, /\.ems-project-grid > \.ems-glide-pill::before\s*,\s*\.ems-kind-strip > \.ems-glide-pill::before\s*\{display:none\}/)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('clicking the live judging readout jumps to Settings · Schedule from any space or sub-tab without opening a drawer', async () => {
  const { dom, root, act, click, end } = await mount({ status: { live: { pairs: 46, pairs_planned: 243 } } })
  const tab = name => document.querySelector(`[data-segment="${name}"]`)
  try {
    const readout = document.querySelector('.ems-run-readout')
    assert.ok(readout, 'live run readout is rendered')
    assert.equal(readout.tagName, 'BUTTON', 'run readout is a clickable button')
    assert.ok(readout.hasAttribute('data-running'))
    assert.match(readout.textContent, /判边运行中/)
    assert.match(readout.textContent, /46\/243/)

    // Click from archive -> settings space, schedule sub-tab active, no modal drawer.
    await click(readout)
    assert.equal(tab('settings').getAttribute('aria-pressed'), 'true')
    const settingsPage = document.querySelector('[data-space="settings"]')
    assert.ok(settingsPage)
    assert.equal(settingsPage.querySelector('.ems-engine-switch [data-segment="schedule"]').getAttribute('aria-pressed'), 'true')
    assert.equal(settingsPage.querySelector('.ems-veil'), null, 'clicking run readout must not open a modal drawer')
    await end(document.querySelector('.ems-scroll'), 'ems-space-in')

    // Switch to another settings sub-tab (appearance), then click readout again -> returns to schedule.
    await click(settingsPage.querySelector('.ems-engine-switch [data-segment="appearance"]'))
    assert.equal(settingsPage.querySelector('.ems-engine-switch [data-segment="appearance"]').getAttribute('aria-pressed'), 'true')
    const readoutInSettings = document.querySelector('.ems-run-readout')
    assert.ok(readoutInSettings && readoutInSettings.tagName === 'BUTTON')
    await click(readoutInSettings)
    assert.equal(settingsPage.querySelector('.ems-engine-switch [data-segment="schedule"]').getAttribute('aria-pressed'), 'true')
    assert.equal(settingsPage.querySelector('.ems-veil'), null)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})
