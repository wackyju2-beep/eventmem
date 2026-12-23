'use strict'

// Star-chart Pop/Choice menus share the same light sliding background pill.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createGraphPage } = require('../shared/graph/page.js')
const { LAYOUT_CSS } = require('../shared/graph/styles.js')

const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = (name) => require(deps ? path.join(deps, name) : name)
const { JSDOM } = load('jsdom')

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height })

test('graph filter menus glide a spring pill under the selected and hovered option', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true })
  global.HTMLElement = dom.window.HTMLElement
  global.FocusEvent = dom.window.FocusEvent
  global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches: false })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains('em-atlas-menu')) return rect(100, 100, 220, 180)
    if (this.classList?.contains('em-atlas-menu-item') || this.matches?.('.em-atlas-menu > .em-atlas-pop > .em-atlas-btn')) {
      const menuEl = this.closest('.em-atlas-menu')
      const items = [...menuEl.querySelectorAll('.em-atlas-menu-item, .em-atlas-menu > .em-atlas-pop > .em-atlas-btn')]
        .filter((el) => el.closest('.em-atlas-menu') === menuEl)
      const index = items.indexOf(this)
      return rect(108, 108 + index * 42, 204, 40)
    }
    return rect(0, 0, 0, 0)
  }
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const GraphPage = createGraphPage(React)
  const { Choice } = GraphPage.__parts
  const options = [
    { value: 'all', label: '全部会话', title: '全部会话' },
    { value: 's1', label: '会话一', count: 3 },
    { value: 's2', label: '会话二', count: 1 },
  ]
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(Choice, { label: '会话', value: 'all', options, onChange: () => {} })))
  const trigger = document.querySelector('.em-atlas-pop > .em-atlas-btn')
  await act(async () => trigger.dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
  const menu = document.querySelector('.em-atlas-menu')
  const pill = menu.querySelector('.em-atlas-menu-pill')
  const items = [...menu.querySelectorAll('.em-atlas-menu-item')]
  assert.ok(pill, 'open graph menu renders a shared pill')
  assert.equal(pill.hasAttribute('data-on'), true, 'pill appears under the selected option')
  assert.equal(pill.style.width, '204px')
  assert.equal(pill.style.height, '40px')
  assert.equal(pill.style.transform, 'translate3d(8px,8px,0)')
  await act(async () => items[1].focus())
  assert.equal(pill.style.transform, 'translate3d(8px,50px,0)', 'keyboard focus glides the pill')
  await act(async () => items[2].dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true })))
  assert.equal(pill.style.transform, 'translate3d(8px,92px,0)', 'hover glides the pill')
  await act(async () => root.unmount())
  dom.window.close()
})

test('graph menu CSS reserves overshoot room and uses the spring indicator', () => {
  assert.match(LAYOUT_CSS, /\.em-atlas-menu \{[^}]*padding: 8px;/, 'menu padding leaves room for spring overshoot')
  assert.match(LAYOUT_CSS, /\.em-atlas-menu-pill\[data-on\] \{[^}]*transition: transform 300ms var\(--ems-spring[^;]*width 300ms var\(--ems-spring/, 'graph menu pill glides with the spring curve')
  assert.match(LAYOUT_CSS, /\.em-atlas-menu \.em-atlas-menu-item:hover:not\(:disabled\)[\s\S]*?background: transparent;/, 'menu items hand hover highlighting to the sliding pill')
  assert.match(LAYOUT_CSS, /\.em-atlas-menu > \.em-atlas-pop > \.em-atlas-btn:hover:not\(:disabled\)/, 'nested dropdown triggers inside a menu share the pill')
  assert.match(LAYOUT_CSS, /\.em-atlas-card\[data-active='true'\] > \.em-atlas-tab \{[^}]*font-size: clamp\(1\.15rem, 3cqi, 1\.75rem\)/, 'active entry tab carries the heading size')
})

test('nested dropdown rows inside a scope menu glide the parent pill', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/', pretendToBeVisual: true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true })
  global.HTMLElement = dom.window.HTMLElement
  global.FocusEvent = dom.window.FocusEvent
  global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches: false })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains('em-atlas-menu')) return rect(100, 100, 220, 180)
    if (this.classList?.contains('em-atlas-menu-item') || this.matches?.('.em-atlas-menu > .em-atlas-pop > .em-atlas-btn')) {
      const menuEl = this.closest('.em-atlas-menu')
      const items = [...menuEl.querySelectorAll('.em-atlas-menu-item, .em-atlas-menu > .em-atlas-pop > .em-atlas-btn')]
        .filter((el) => el.closest('.em-atlas-menu') === menuEl)
      const index = items.indexOf(this)
      return rect(108, 108 + index * 42, 204, 40)
    }
    return rect(0, 0, 0, 0)
  }
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const h = React.createElement
  const { Pop } = createGraphPage(React).__parts
  const root = createRoot(document.getElementById('root'))
  const inner = h(Pop, { label: '全部项目' }, () => h('button', { className: 'em-atlas-menu-item' }, '项目一'))
  await act(async () => root.render(h(Pop, { label: '范围' }, () => h(React.Fragment, null,
    inner, h('button', { className: 'em-atlas-menu-item' }, '清空筛选')))))
  const outer = document.querySelector('.em-atlas-pop > .em-atlas-btn')
  await act(async () => outer.dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
  const menu = document.querySelector('.em-atlas-pop > .em-atlas-menu')
  const pill = menu.querySelector('.em-atlas-menu-pill')
  const nestedTrigger = menu.querySelector(':scope > .em-atlas-pop > .em-atlas-btn')
  const clear = menu.querySelector('.em-atlas-menu-item')
  assert.ok(nestedTrigger, 'scope menu renders nested dropdown triggers')
  await act(async () => clear.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true })))
  assert.equal(pill.style.transform, 'translate3d(8px,50px,0)', 'hovering a menu row moves the pill')
  await act(async () => nestedTrigger.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true })))
  assert.equal(pill.style.transform, 'translate3d(8px,8px,0)', 'nested dropdown trigger gets the same sliding pill')
  await act(async () => root.unmount())
  dom.window.close()
})
