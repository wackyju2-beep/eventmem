'use strict'
// Run with EVENTMEM_TEST_NODE_MODULES pointing to a directory containing React 18 and jsdom.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const path = require('node:path')
const { preferenceNotes, replacePreference, createSpaces } = require('../shared/theme/spaces')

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
