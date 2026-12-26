'use strict'

// The shared custom Select menu glides a light pill under the active option.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createSpaces } = require('../shared/theme/spaces')

const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = name => require(deps ? path.join(deps, name) : name)
const { JSDOM } = load('jsdom')

const rect = (left, top, width, height) => ({ left, top, width, height, right:left + width, bottom:top + height })

test('select options share a spring pill that follows focus and hover', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement
  global.FocusEvent = dom.window.FocusEvent
  global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches:false })
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains('ems-select-list')) return rect(100, 100, 220, 150)
    if (this.tagName === 'BUTTON' && this.closest?.('.ems-select-list')) {
      const index = [...this.parentNode.querySelectorAll('button')].indexOf(this)
      return rect(108, 108 + index * 42, 204, 40)
    }
    return rect(0, 0, 0, 0)
  }
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { Select } = createSpaces(React)
  const options = [{ value:'all', label:'全部会话' }, { value:'recent', label:'最近' }, { value:'range', label:'范围' }]
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(Select, { label:'会话', value:'all', options, onChange:() => {} })))
  const toggle = document.querySelector('.ems-select > button')
  await act(async () => toggle.dispatchEvent(new window.MouseEvent('click', { bubbles:true })))
  const menu = document.querySelector('.ems-select-list')
  const pill = menu.querySelector('.ems-select-pill')
  const buttons = [...menu.querySelectorAll('button')]
  assert.ok(pill, 'open dropdown renders a shared pill')
  assert.equal(pill.hasAttribute('data-on'), true, 'pill appears for the selected option')
  assert.equal(pill.style.width, '204px')
  assert.equal(pill.style.height, '40px')
  assert.equal(pill.style.transform, 'translate3d(8px,8px,0)')
  await act(async () => buttons[1].focus())
  assert.equal(pill.style.transform, 'translate3d(8px,50px,0)', 'keyboard focus glides the pill')
  await act(async () => buttons[2].dispatchEvent(new window.MouseEvent('mouseover', { bubbles:true })))
  assert.equal(pill.style.transform, 'translate3d(8px,92px,0)', 'hover glides the pill')
  await act(async () => root.unmount())
  dom.window.close()
})

test('select flips upward when near the bottom of its scroll container', async () => {
  const dom = new JSDOM('<!doctype html><div class="ems-scroll" id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement
  global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches:false })
  window.innerHeight = 600
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.classList?.contains('ems-scroll')) return rect(0, 0, 400, 560)
    if (this.classList?.contains('ems-select-list')) return rect(20, 470, 180, 120)
    if (this.tagName === 'BUTTON' && !this.closest?.('.ems-select-list')) return rect(20, 500, 180, 34)
    return rect(0, 0, 0, 0)
  }
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { Select } = createSpaces(React)
  const options = [{ value:'a', label:'A' }, { value:'b', label:'B' }]
  const root = createRoot(document.getElementById('root'))
  await act(async () => root.render(React.createElement(Select, { label:'测试', value:'a', options, onChange:() => {} })))
  const toggle = document.querySelector('.ems-select > button')
  await act(async () => toggle.dispatchEvent(new window.MouseEvent('click', { bubbles:true })))
  const menu = document.querySelector('.ems-select-list')
  assert.ok(menu, 'dropdown opened')
  assert.equal(menu.getAttribute('data-side'), 'up', 'dropdown flips upward when below space is tight')
  assert.ok(parseInt(menu.style.maxHeight, 10) > 40, 'dropdown caps maxHeight to available upward room')
  await act(async () => root.unmount())
  dom.window.close()
})
