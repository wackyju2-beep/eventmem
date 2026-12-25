'use strict'
// BudgetCard contract with the actual shared React component, not a host UI test.
const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const { createSpaces } = require('../shared/theme/spaces')

const deps = process.env.EVENTMEM_TEST_NODE_MODULES
const load = name => require(deps ? path.join(deps, name) : name)

test('all four budget edits post exact keys and survive a fresh settings load', async () => {
  const { JSDOM } = load('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document
  Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement; global.IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = () => ({ matches:true })
  const React = load('react'), { createRoot } = load('react-dom/client'), { act } = React
  const { ConsoleSpaces } = createSpaces(React)
  let current = { user_preferences_chars:3000, budget_tokens:600, skeleton_budget:850, project_context_chars:4000 }
  const target = { user_preferences_chars:1111, budget_tokens:333, skeleton_budget:444, project_context_chars:2222 }
  const calls = [], messages = []
  const api = async (route, body) => {
    if (route === 'config') {
      if (body) { calls.push(body); current = { ...current, ...body.recall } }
      return { writable:true, effective:{ recall:{ ...current } } }
    }
    if (route === 'stats') return { kinds:{} }
    if (route === 'mem/archive') return { preferences:{ configured:true, text:'' }, projects:[], sessions:[] }
    return {}
  }
  const root = createRoot(document.getElementById('root'))
  const click = async el => { assert.ok(el); await act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const tab = key => document.querySelector(`[data-segment="${key}"]`)
  const field = key => document.querySelector(`[data-budget="${key}"]`)
  const getValues = () => Object.fromEntries(Object.keys(target).map(key => [key, Number(field(key).value)]))
  try {
    await act(async () => root.render(React.createElement(ConsoleSpaces, { api, t:x => x, host:'test', mode:'paper', health:{ instance_id:'isolated' }, status:{}, renderGraph:() => null, renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:msg=>messages.push(msg), configVersion:0 })))
    await click(tab('settings'))
    await click(tab('schedule'))
    assert.deepEqual(getValues(), current)
    for (const [key, value] of Object.entries(target)) await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(field(key), String(value))
      field(key).dispatchEvent(new window.Event('input', { bubbles:true }))
    })
    const save = [...document.querySelectorAll('.ems-budget button')].find(button => button.textContent.trim() === '保存预算')
    assert.ok(save && !save.disabled)
    await click(save)
    assert.deepEqual(calls, [{ recall:target }])
    assert.deepEqual(getValues(), target)
    assert.ok(messages.includes('已保存'))
    await click(tab('archive')); await click(tab('settings')); await click(tab('schedule'))
    assert.deepEqual(getValues(), target, 'new component reads persisted effective values rather than local draft')
    assert.equal(calls.length, 1)
  } finally { await act(async () => root.unmount()); dom.window.close() }
})
