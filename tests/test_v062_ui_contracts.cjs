'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { formatLifecycle } = require('../shared/theme/spaces')
const spacesCss = require('../shared/theme/spaces-css')

const ROOT = path.resolve(__dirname, '..')
const graphPageSrc = fs.readFileSync(path.join(ROOT, 'shared/graph/page.js'), 'utf8')
const webCssSrc = fs.readFileSync(path.join(ROOT, 'core/eventmem_core/ui/style.css'), 'utf8')

test('formatLifecycle formats default, custom, persistent, and omits older services', () => {
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 600 }, false), '按需运行（空闲 10 分钟后自动休眠）')
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 600 }, true), 'On-demand (sleeps after 10 min idle)')
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 900 }, false), '按需运行（空闲 15 分钟后自动休眠）')
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 900 }, true), 'On-demand (sleeps after 15 min idle)')
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 30 }, false), '按需运行（空闲 30 秒后自动休眠）')
  assert.equal(formatLifecycle({ mode: 'on-demand', idle_timeout: 30 }, true), 'On-demand (sleeps after 30 sec idle)')
  assert.equal(formatLifecycle({ mode: 'persistent', idle_timeout: 0 }, false), '常驻运行')
  assert.equal(formatLifecycle({ mode: 'persistent', idle_timeout: 0 }, true), 'Always-on')
  assert.equal(formatLifecycle(null, false), '')
  assert.equal(formatLifecycle(undefined, true), '')
  assert.equal(formatLifecycle({}, true), '')
  assert.equal(formatLifecycle({ mode: 'unknown' }, false), '')
})

test('Spotlight example CSS rules use dashed borders with theme tokens and pointer-events: none', () => {
  assert.match(spacesCss, /\.ems-example\s*\{[^}]*border:1px dashed var\(--em-border-hover\)/)
  assert.match(spacesCss, /\.ems-example\s*\{[^}]*pointer-events:none/)
  assert.match(spacesCss, /\.ems-example-badge\s*\{[^}]*border:1px dashed var\(--em-border-hover\)/)

  assert.match(graphPageSrc, /\.em-atlas-tour-empty\s*\{[^}]*border:\s*1px dashed var\(--em-border-hover\)/)
  assert.match(graphPageSrc, /\.em-atlas-tour-empty\s*\{[^}]*pointer-events:\s*none/)
  assert.match(graphPageSrc, /\.em-atlas-tour-badge\s*\{[^}]*border:\s*1px dashed var\(--em-border-hover\)/)

  assert.match(webCssSrc, /\.example-item,\s*\.example-card\s*\{[^}]*border:\s*1px dashed var\(--accent\)/)
  assert.match(webCssSrc, /\.example-item,\s*\.example-card\s*\{[^}]*pointer-events:\s*none/)
  assert.match(webCssSrc, /\.graph-tour-empty\s*\{[^}]*border:\s*1px dashed var\(--accent\)/)
  assert.match(webCssSrc, /\.graph-tour-empty\s*\{[^}]*pointer-events:\s*none/)
})
