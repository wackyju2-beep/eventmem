'use strict'
const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const modules = process.env.EVENTMEM_TEST_NODE_MODULES
if (!modules) throw new Error('Set EVENTMEM_TEST_NODE_MODULES to the installed node_modules directory')
const { JSDOM } = require(path.join(modules, 'jsdom'))
const React = require(path.join(modules, 'react'))
const { act } = React
const { createInspector } = require('../shared/graph/inspector.js')

function setup() {
  const dom = new JSDOM('<!doctype html><div id="root"></div><button id="outside">outside</button>', { url: 'http://localhost/' })
  global.window = dom.window; global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const { createRoot } = require(path.join(modules, 'react-dom/client'))
  const Choice = ({ value, options, onChange, label }) => React.createElement('select', { 'aria-label': label, value, onChange: e => onChange(e.target.value) }, options.map(x => React.createElement('option', { key: x.value, value: x.value }, x.label)))
  const Inspector = createInspector(React, Choice), root = createRoot(document.getElementById('root'))
  return { dom, root, Inspector, dispose() { act(() => root.unmount()); dom.window.close(); delete global.window; delete global.document } }
}
const button = (label) => [...document.querySelectorAll('button')].find(el => el.textContent === label)
const click = (el) => act(() => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })))
const graph = { byId: new Map([[7, { id: 7, kind: '结果', text: '星星', ts: 1760000000, project: '项目甲' }]]), adjacency: new Map() }

test('forget confirmation takes focus, cancels on blur, and only forgets after confirmation', async () => {
  const { root, Inspector, dispose } = setup(); let deleted = [], closed = 0, saved = 0
  try {
    act(() => root.render(React.createElement(Inspector, { selection: { type: 'atom', id: 7 }, graph, projects: [], api: { deleteEvent: async id => { deleted.push(id) } }, onClose: () => closed++, onSaved: async () => saved++ })))
    click(button('遗忘此记忆')); assert.deepEqual(deleted, [])
    assert.equal(document.activeElement, button('确认遗忘'))
    assert.ok(document.body.textContent.includes('确认遗忘这条记忆？相关连边和整理证据会一并移除'))
    act(() => document.getElementById('outside').focus()); assert.ok(button('遗忘此记忆')); assert.equal(button('确认遗忘'), undefined)
    click(button('遗忘此记忆')); click(button('取消')); assert.ok(button('遗忘此记忆'))
    click(button('遗忘此记忆')); await act(async () => { button('确认遗忘').click() })
    assert.deepEqual(deleted, [7]); assert.equal(closed, 1); assert.equal(saved, 1)
  } finally { dispose() }
})

test('new memory form preselects project and date and submits a local timestamp', async () => {
  const { root, Inspector, dispose } = setup(); let payload, created
  try {
    act(() => root.render(React.createElement(Inspector, { selection: { type: 'create', project: '项目甲', date: '2026-12-04' }, graph, projects: [{ name: '项目甲' }], api: { createEvent: async x => { payload = x; return { id: 23 } } }, onCreated: (...args) => { created = args } })))
    assert.equal(document.querySelector('select[aria-label="所属项目"]').value, '项目甲')
    const date = document.querySelector('input[type="datetime-local"]'); assert.match(date.value, /^2026-12-04T\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/)
    const text = document.querySelector('textarea')
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set
    await act(async () => { setter.call(text, '测试记忆'); text.dispatchEvent(new window.Event('input', { bubbles: true })) })
    await act(async () => { button('创建记忆').click() })
    assert.equal(payload.kind, '决定'); assert.equal(payload.project, '项目甲'); assert.equal(payload.text, '测试记忆')
    assert.equal(payload.ts, new Date(date.value).getTime() / 1000); assert.equal(created[0], 23); assert.equal(created[1].date, '2026-12-04')
  } finally { dispose() }
})
