'use strict'
// Run with EVENTMEM_TEST_NODE_MODULES pointing to a directory containing React 18 and jsdom.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const { preferenceNotes, replacePreference, insertPreference, removePreference, createSpaces } = require('../shared/theme/spaces')

test('single preference edit preserves all surrounding bytes, markers and code fences', () => {
  const raw = '# 用户\r\n\r\n  - first\r\n    continued\r\n\r\n2. second\r\n```txt\r\n# not a heading\r\n\r\n- not a note\r\n```\r\n\r\n+ last  \r\n'
  const notes = preferenceNotes(raw)
  assert.equal(notes.length, 3)
  assert.equal(notes[1].text, 'second\r\n```txt\r\n# not a heading\r\n\r\n- not a note\r\n```')
  assert.equal(replacePreference(raw, notes[1], 'updated\n```txt\n# not a heading\n\n- not a note\n```'), raw.replace('second', 'updated'))
  assert.equal(replacePreference(raw, notes[0], 'new\n    continued'), raw.replace('first', 'new'))
  assert.throws(() => replacePreference(raw + 'x', { ...notes[0], text:'stale' }, 'x'), /stale/)
})

test('archive edits guard drafts, keep conflicts, and submit raw snapshots', async () => {
  const deps = process.env.EVENTMEM_TEST_NODE_MODULES
  const load = name => require(deps ? path.join(deps, name) : name)
  const { JSDOM } = load('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document; Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement; global.IS_REACT_ACT_ENVIRONMENT = true
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { ConsoleSpaces } = createSpaces(React)
  const raw = '# 用户\r\n- old\r\n- untouched\r\n'
  const project = { id:1, name:'test-project', summary:'old\nlegacy', description:'old', context:'\r\n context  \r\n', intro:'context', status:'active', events:1 }
  const calls = []
  let resolveSave, pending = false, archiveLoads = 0, projectResult = null
  const api = async (route, body) => {
    if (route === 'mem/archive') { archiveLoads++; return { preferences:{ configured:true, text:raw }, projects:[project], sessions:[] } }
    if (route === 'stats') return { kinds:{} }
    if (route === 'config' && body === undefined) return { effective:{ ui_language:'zh' } }
    calls.push({ route, body })
    if (route === 'mem/front/preferences') return new Promise(resolve => { pending = true; resolveSave = resolve })
    if (route === 'mem/front/project') { if (projectResult) return projectResult; const error = new Error('conflict'); error.status = 409; throw error }
    return {}
  }
  const root = createRoot(document.getElementById('root'))
  const click = async el => { assert.ok(el, 'target exists'); await act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const btn = (text, scope = document) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  const input = async (el, text) => { await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, text); el.dispatchEvent(new window.Event('input', { bubbles:true })) }) }
  try {
    await act(async () => root.render(React.createElement(ConsoleSpaces, { api, t:x => x, host:'test', mode:'paper', health:{instance_id:'x'}, status:{}, renderGraph:() => null, renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 })))
    await click(document.querySelector('.ems-pref-section'))
    await click([...document.querySelectorAll('.ems-pref')][0])
    await click(btn('编辑'))
    await input(document.querySelector('textarea'), 'changed')
    await click(document.querySelector('[aria-label="关闭"]'))
    assert.ok(document.body.textContent.includes('有未保存的修改，确定放弃吗？'))
    await click(btn('取消', document.querySelectorAll('[role="dialog"]')[1]))
    assert.equal(document.querySelector('textarea').value, 'changed')
    await click(btn('保存'))
    assert.ok(pending)
    assert.equal(calls[0].body.text, '# 用户\r\n- changed\r\n- untouched\r\n')
    assert.equal(calls[0].body.expected, raw)
    assert.ok(document.querySelector('[aria-label="关闭"]').disabled)
    await click(document.querySelector('.ems-veil'))
    assert.ok(document.querySelector('textarea'), 'overlay cannot close while saving')
    await act(async () => resolveSave({ ok:true }))
    assert.equal(document.querySelector('textarea'), null)
    assert.ok(archiveLoads >= 2, 'archive refreshed after successful save')
    await click(document.querySelector('.ems-project'))
    assert.ok(document.querySelector('.ems-drawer').textContent.includes('old\nlegacy'), 'full old summary displayed')
    await click(btn('编辑'))
    const areas = document.querySelectorAll('textarea')
    await input(areas[1], '\n updated  \n')
    await click(btn('保存'))
    assert.deepEqual(calls[1].body, { project:'test-project', context:'\r\n updated  \r\n', expected_context:project.context })
    assert.ok(document.querySelector('[role="alert"]').textContent.includes('未覆盖'))
    assert.equal(document.querySelectorAll('textarea')[1].value, '\n updated  \n')
    await input(document.querySelectorAll('textarea')[1], '\n context  \n')
    await input(document.querySelectorAll('textarea')[0], 'new summary\n')
    await click(btn('保存'))
    assert.deepEqual(calls[2].body, { project:'test-project', summary:'new summary\n', expected_summary:project.summary })
    await click(btn('取消', document.querySelector('[role="dialog"]')))
    await click(btn('放弃修改', document.querySelectorAll('[role="dialog"]')[1]))
    assert.equal(document.querySelector('[role="dialog"]'), null)
    for (const [state, expected] of [['warm','简介向量已更新'], ['failed','已保存，但简介向量重算失败'], ['skipped','已保存，但简介向量未重算']]) {
      projectResult = { ok:true, vector:{ state, reason:state === 'warm' ? '' : 'fixture reason' } }
      await click(document.querySelector('.ems-project'))
      await click(btn('编辑'))
      await input(document.querySelector('textarea'), 'new summary\n')
      await click(btn('保存'))
      assert.ok(document.querySelector('.ems-archive [role="status"]').textContent.includes(expected))
      if (state !== 'warm') assert.ok(document.querySelector('.ems-archive [role="status"]').textContent.includes('fixture reason'))
    }
    projectResult = { ok:true, vector:{ state:'skipped', reason:'irrelevant' } }
    await click(document.querySelector('.ems-project'))
    await click(btn('编辑'))
    await input(document.querySelectorAll('textarea')[1], 'changed context')
    await click(btn('保存'))
    assert.equal(document.querySelector('.ems-archive [role="status"]').textContent, '已保存')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('adding and deleting one row keeps CRLF, markers, sections and duplicate rows', () => {
  const raw = '# 用户\r\n\r\n- first\r\n- second\r\n\r\n## 工作\r\n- alpha\r\n- beta\r\n'
  const notes = preferenceNotes(raw)
  assert.equal(notes.length, 4)
  assert.equal(notes[1].category, '用户')
  assert.equal(notes[3].category, '工作')
  assert.equal(insertPreference(raw, notes[1], 'third'),
    '# 用户\r\n\r\n- first\r\n- second\r\n- third\r\n\r\n## 工作\r\n- alpha\r\n- beta\r\n')
  assert.equal(insertPreference(raw, notes[3], 'gamma'),
    '# 用户\r\n\r\n- first\r\n- second\r\n\r\n## 工作\r\n- alpha\r\n- beta\r\n- gamma\r\n')
  assert.equal(insertPreference(raw, null, 'tail'), raw + '\r\n- tail\r\n')
  assert.equal(insertPreference('## 组\r\n  - nested\r\n', preferenceNotes('## 组\r\n  - nested\r\n')[0], 'extra'),
    '## 组\r\n  - nested\r\n  - extra\r\n')
  assert.equal(insertPreference('1. one\r\n', preferenceNotes('1. one\r\n')[0], 'two'), '1. one\r\n- two\r\n')
  assert.equal(removePreference(raw, notes[1]), '# 用户\r\n\r\n- first\r\n\r\n## 工作\r\n- alpha\r\n- beta\r\n')
  assert.equal(removePreference('- same\r\n- same\r\n', preferenceNotes('- same\r\n- same\r\n')[0]), '- same\r\n')
  assert.equal(removePreference('- a\r\n- b', preferenceNotes('- a\r\n- b')[1]), '- a\r\n')
  assert.equal(removePreference('  - first\r\n    continued\r\n', preferenceNotes('  - first\r\n    continued\r\n')[0]), '')
  assert.throws(() => insertPreference(raw.replace('first', 'FIRST'), notes[0], 'y'), /stale/)
  assert.throws(() => removePreference(raw.replace('first', 'FIRST'), notes[0]), /stale/)
})

test('add inserts into the selected section instead of the document tail', async () => {
  const deps = process.env.EVENTMEM_TEST_NODE_MODULES
  const load = name => require(deps ? path.join(deps, name) : name)
  const { JSDOM } = load('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document; Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement; global.IS_REACT_ACT_ENVIRONMENT = true
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { ConsoleSpaces } = createSpaces(React)
  let raw = '# 用户\r\n- old\r\n\r\n## 工作\r\n- alpha\r\n'
  const calls = []
  const api = async (route, body) => {
    if (route === 'mem/archive') return { preferences:{ configured:true, text:raw }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'mem/front/preferences') { calls.push({ route, body }); raw = body.text; return { ok:true } }
    return {}
  }
  const root = createRoot(document.getElementById('root'))
  const click = async el => { assert.ok(el, 'target exists'); await act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const btn = (text, scope = document) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  const type = async (el, text) => { await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, text); el.dispatchEvent(new window.Event('input', { bubbles:true })) }) }
  try {
    await act(async () => root.render(React.createElement(ConsoleSpaces, { api, t:x => x, host:'test', mode:'paper', health:{instance_id:'x'}, status:{}, renderGraph:() => null, renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 })))
    await click([...document.querySelectorAll('.ems-pref-section')].find(node => node.dataset.section === '工作'))
    assert.equal(document.querySelector('.ems-chips'), null, 'section chips are removed')
    assert.ok(document.querySelector('.ems-pref-tools').textContent.includes('← 工作'), 'toolbar names the selected section')
    await click(btn('新增', document.querySelector('.ems-pref-tools')))
    await type(document.querySelector('[role="dialog"] textarea'), 'beta')
    await click(btn('保存', document.querySelector('[role="dialog"]')))
    assert.equal(calls.length, 1)
    assert.equal(calls[0].body.text, '# 用户\r\n- old\r\n\r\n## 工作\r\n- alpha\r\n- beta\r\n', 'row lands after the last row of its own section')
    assert.equal(calls[0].body.expected, '# 用户\r\n- old\r\n\r\n## 工作\r\n- alpha\r\n')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})

test('archive add and delete rows submit exact raw snapshots and keep budget drafts', async () => {
  const deps = process.env.EVENTMEM_TEST_NODE_MODULES
  const load = name => require(deps ? path.join(deps, name) : name)
  const { JSDOM } = load('jsdom')
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url:'http://localhost/', pretendToBeVisual:true })
  global.window = dom.window; global.document = dom.window.document; Object.defineProperty(global, 'navigator', { value:dom.window.navigator, configurable:true })
  global.HTMLElement = dom.window.HTMLElement; global.IS_REACT_ACT_ENVIRONMENT = true
  const React = load('react')
  const { createRoot } = load('react-dom/client')
  const { act } = React
  const { ConsoleSpaces } = createSpaces(React)
  let raw = '# 用户\r\n- old\r\n- untouched\r\n'
  const calls = []
  let rejectBudget = true
  const api = async (route, body) => {
    if (route === 'mem/archive') return { preferences:{ configured:true, text:raw }, projects:[], sessions:[] }
    if (route === 'stats') return { kinds:{} }
    if (route === 'mem/front/preferences') {
      calls.push({ route, body })
      if (rejectBudget) { rejectBudget = false; const error = new Error('user preferences exceed 3000 characters'); error.status = 400; throw error }
      raw = body.text
      return { ok:true }
    }
    return {}
  }
  const root = createRoot(document.getElementById('root'))
  const click = async el => { assert.ok(el, 'target exists'); await act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles:true }))) }
  const btn = (text, scope = document) => [...scope.querySelectorAll('button')].find(node => node.textContent.trim() === text)
  const type = async (el, text) => { await act(async () => { Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, text); el.dispatchEvent(new window.Event('input', { bubbles:true })) }) }
  try {
    await act(async () => root.render(React.createElement(ConsoleSpaces, { api, t:x => x, host:'test', mode:'paper', health:{instance_id:'x'}, status:{}, renderGraph:() => null, renderControl:() => null, cycleTheme:()=>{}, restart:()=>{}, notify:()=>{}, configVersion:0 })))
    assert.equal(document.querySelector('.ems-pref'), null, 'default view only shows section cards')
    await click(document.querySelector('.ems-pref-section'))
    const tools = document.querySelector('.ems-pref-tools')
    assert.equal(btn('删除', tools).parentElement, btn('新增', tools).parentElement, 'add and delete are grouped')
    assert.equal(document.querySelectorAll('.ems-note-stack input[type="checkbox"], .ems-pref-del').length, 0)
    assert.equal(document.querySelector('.ems-pref-tools').textContent.includes('字符'), false, 'redundant metadata is removed')
    assert.equal(document.querySelector('.ems-pref small'), null, 'note cards drop the repeated section label')
    await click(btn('新增', document.querySelector('.ems-pref-tools')))
    const addDialog = document.querySelector('[role="dialog"]')
    assert.ok(addDialog && addDialog.textContent.includes('新增常驻偏好'), 'add opens its own dialog')
    await type(addDialog.querySelector('textarea'), 'third')
    await click(btn('保存', addDialog))
    assert.equal(calls.length, 1)
    assert.equal(calls[0].body.expected, '# 用户\r\n- old\r\n- untouched\r\n', 'expected is the exact original snapshot')
    assert.equal(calls[0].body.text, '# 用户\r\n- old\r\n- untouched\r\n- third\r\n', 'new row is appended within the selected section')
    const still = document.querySelector('[role="dialog"]')
    assert.ok(still, 'budget error keeps the add dialog open')
    assert.ok(still.textContent.includes('exceed 3000 characters'), 'budget error text is shown')
    assert.equal(still.querySelector('textarea').value, 'third', 'draft survives the budget error')
    await click(btn('保存', still))
    assert.equal(document.querySelector('[role="dialog"]'), null, 'successful add closes the dialog')
    assert.ok(document.body.textContent.includes('third'), 'archive reload shows the new row')
    await click(btn('删除', tools))
    const confirmButton = () => tools.querySelector('button[aria-label="确认删除"]')
    assert.equal(confirmButton().disabled, true)
    await click(document.querySelectorAll('.ems-note-stack input[type="checkbox"]')[0])
    await click(document.querySelectorAll('.ems-note-stack input[type="checkbox"]')[2])
    assert.equal(calls.length, 2, 'selecting does not write')
    await click(confirmButton())
    const removeDialog = document.querySelector('[role="dialog"]')
    assert.ok(removeDialog && removeDialog.textContent.includes('删除常驻偏好'), 'delete opens the shared confirmation dialog')
    await click(btn('取消', removeDialog))
    assert.equal(document.querySelectorAll('.ems-note-stack input:checked').length, 2)
    assert.equal(calls.length, 2, 'cancelling does not write')
    await click(confirmButton())
    await click(btn('删除', document.querySelector('[role="dialog"]')))
    assert.equal(calls.length, 3)
    assert.equal(calls[2].body.expected, '# 用户\r\n- old\r\n- untouched\r\n- third\r\n', 'delete sends the current raw snapshot')
    assert.equal(calls[2].body.text, '# 用户\r\n- untouched\r\n', 'one write removes only the two selected rows')
    assert.equal(document.querySelector('[role="dialog"]'), null, 'successful delete closes the dialog')
    assert.equal(document.querySelectorAll('.ems-note-stack input[type="checkbox"]').length, 0)
    await click(document.querySelector('.ems-pref'))
    await click(btn('删除', document.querySelector('[role="dialog"]')))
    await click(btn('删除', document.querySelector('[role="dialog"]')))
    assert.equal(calls[3].body.expected, '# 用户\r\n- untouched\r\n')
    assert.equal(calls[3].body.text, '# 用户\r\n', 'the details action removes only its own entry')
  } finally { await act(async () => root.unmount()); dom.window.close() }
})
