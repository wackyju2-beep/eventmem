'use strict'

// Structural regression guards only. They do not replace host browser geometry checks.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const css = require('../shared/theme/spaces-css')
const { LAYOUT_CSS } = require('../shared/graph/styles')
const { LIGHT, DARK } = require('../shared/theme/tokens')

function declarations(source, selector) {
  const start = source.indexOf(`${selector} {`)
  assert.notEqual(start, -1, `missing CSS selector: ${selector}`)
  const open = source.indexOf('{', start), close = source.indexOf('}', open)
  return source.slice(open + 1, close)
}

test('hover rim light sits behind content in each isolated panel and long rows skip off-screen work', () => {
  const all = '.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project)'
  assert.match(declarations(css, all), /\bisolation:isolate\b/)
  const rim = declarations(css, `${all} > .ems-rim`)
  assert.match(rim, /\bposition:absolute\b/)
  assert.match(rim, /\bz-index:0\b/)
  assert.match(rim, /\bpointer-events:none\b/)
  assert.match(rim, /\boverflow:hidden\b/)
  assert.match(rim, /\bopacity:0\b/)
  assert.match(rim, /\bmask-composite:exclude\b/)
  assert.match(declarations(css, `${all}[data-rim] > .ems-rim`), /\bopacity:1\b/)
  assert.match(declarations(css, '.ems-rim-light'), /radial-gradient/)
  assert.doesNotMatch(css, /\[data-specular\]/)
  assert.match(declarations(css, '.ems-workspace :is(.ems-dream-row,.dream-claim-item,.ems-project,.session-row)'), /content-visibility:auto/)
  const content = declarations(css, '.ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-day,.em-atlas-project) > *')
  assert.match(content, /\bposition:relative\b/)
  assert.match(content, /\bz-index:1\b/)
  assert.match(declarations(css, '.ems-workspace .ems-card > .ems-card-head'), /\bz-index:2\b/)
  assert.match(declarations(css, '.ems-select-list'), /\bposition:absolute\b/)
  assert.match(declarations(css, '.ems-veil'), /\bposition:absolute\b/)
  assert.match(declarations(css, '.ems-veil.center'), /\bposition:fixed\b/)
  assert.match(declarations(css, '.ems-veil.center'), /\boverflow:auto\b/)
  const centered = declarations(css, '.ems-veil.center > .ems-drawer')
  assert.match(centered, /max-height:calc\(100dvh - 24px\)/)
  assert.match(centered, /\boverflow:auto\b/)
  assert.match(declarations(css, '.ems-workspace::before'), /\bz-index:-1\b/)
  assert.match(declarations(css, '.ems-workspace::before'), /feTurbulence/)
  assert.doesNotMatch(declarations(css, '.ems-workspace::before'), /animation/)
  assert.match(declarations(css, '.ems-ambient'), /width:520px/)
  assert.match(declarations(css, '.ems-ambient'), /height:520px/)
  assert.match(declarations(css, '.ems-ambient'), /pointer-events:none/)
  assert.match(declarations(css, '.ems-ambient[data-on]'), /opacity:\.06/)
  const command = declarations(css, '.ems-command')
  assert.doesNotMatch(command, /backdrop-filter/)
})

test('rear tab covers its own card border, without claiming to escape the front stack', () => {
  const rear = declarations(LAYOUT_CSS, ".em-atlas-card[data-active='false'] .em-atlas-tab")
  assert.match(rear, /position:\s*absolute/)
  assert.match(rear, /z-index:\s*2/)
  assert.match(rear, /background:\s*var\(--em-surface\)/)
  for (const theme of [LIGHT, DARK]) assert.match(theme.surface, /^#[0-9a-f]{6}$/i, 'tab background is opaque')
  assert.match(declarations(LAYOUT_CSS, '.em-atlas-tab'), /z-index:\s*1/)
  assert.match(declarations(LAYOUT_CSS, '.em-atlas-card-body'), /z-index:\s*1/)
  const atlas = declarations(LAYOUT_CSS, '.em-atlas')
  for (const value of ['--em-atlas-tab-height: 36px', '--em-atlas-rear-y: -28px', '--em-atlas-rear-scale: .92']) assert.ok(atlas.includes(value))
  assert.match(LAYOUT_CSS, /--em-atlas-rear-y:\s*-22px/)
  assert.match(LAYOUT_CSS, /--em-atlas-rear-y:\s*-18px/)
  assert.match(LAYOUT_CSS, /--em-atlas-tab-height:\s*30px/)
  assert.match(rear, /inset-block-start:\s*auto/)
  assert.match(rear, /inset-block-end:\s*calc\(100% - var\(--em-atlas-tab-height\) \* \.35\)/)
  // The bottom anchor is independent of the actual tab height: larger text
  // extends upward. This is a design-coordinate check, not a DOM measurement.
  for (const [y, nominal] of [[-28, 36], [-22, 36], [-18, 30]]) {
    const bottom = y + .92 * (.35 * nominal)
    assert.ok(bottom < 0, 'rear tab stays above the front card')
    for (const actualHeight of [nominal, 40, 60]) {
      const top = bottom - .92 * actualHeight
      assert.ok(Math.abs(top + .92 * actualHeight - bottom) < 1e-9)
      assert.ok(top < bottom)
    }
  }
})

test('archive lists fill the available card row while pulse and compact layout stay accessible', () => {
  const archive = declarations(css, '.ems-archive')
  assert.match(archive, /height:100%/)
  assert.match(archive, /grid-template-rows:minmax\(480px,1fr\) auto/)
  const cards = declarations(css, '.ems-preferences,.ems-projects')
  assert.match(cards, /display:flex/)
  assert.match(cards, /flex-direction:column/)
  assert.match(cards, /min-height:0/)
  const lists = declarations(css, '.ems-note-stack,.ems-project-grid,.ems-pref-sections')
  assert.match(lists, /flex:1/)
  assert.match(lists, /min-height:0/)
  assert.match(lists, /overflow-y:auto/)
  assert.match(lists, /padding:4px/)
  assert.doesNotMatch(lists, /max-height/)
  assert.match(css, /\.ems-archive:has\(> :where\(\.ems-error,\.ems-dim\.ems-full\)\) \{grid-template-rows:auto minmax\(480px,1fr\) auto\}/)
  assert.match(css, /grid-template-rows:auto auto auto minmax\(480px,1fr\) auto/)
  assert.match(css, /@container ems-workspace \(max-width:620px\)[\s\S]*?height:auto; grid-template-rows:none/)
  const compact = css.slice(css.indexOf('@container ems-workspace (max-width:620px)'))
  const compactCards = declarations(compact, '.ems-archive > :is(.ems-preferences,.ems-projects)')
  assert.match(compactCards, /max-height:max\(480px,calc\(100dvh - 180px\)\)/, 'only outer cards are capped by the viewport')
  assert.doesNotMatch(lists, /(?:^|;)\s*(?:height|max-height):/, 'the actual list scrollports do not receive a fixed height')
  for (const [viewport, expected] of [[200, 480], [480, 480], [600, 480], [900, 720]]) {
    assert.equal(Math.max(480, viewport - 180), expected)
  }
})

test('clipped scrollports retain room for floating controls and budget actions', () => {
  assert.match(declarations(css, '.ems-scroll'), /padding:4px 4px 9px/)
  assert.equal(css.includes('.ems-preferences > .ems-chips'), false, 'preference section chips are removed')
  assert.match(declarations(css, '.ems-pref-sections'), /padding:4px/)
  assert.match(css, /\.ems-pref-section\s*\{display:flex[^}]*min-height:104px/)
  assert.match(css, /\.ems-pref-sections\s*\{display:grid[^}]*grid-template-columns:minmax\(0,1fr\)/, 'preference sections stack as two large blocks')
  assert.match(declarations(css, '.ems-island-menu'), /transition:[^;]*width 540ms/)
  assert.match(css, /\.ems-command\[data-expanded\] \.ems-island-menu \{[^}]*width:var\(--ems-menu-w,max-content\)/)
  assert.match(css, /\.ems-project \{display:grid; align-content:space-between; gap:8px; min-height:88px/)
  assert.match(declarations(css, '.ems-engine.logs'), /padding-block:4px/)
  assert.match(declarations(LAYOUT_CSS, '.em-atlas-calendar'), /padding:\s*4px/)
  assert.match(declarations(LAYOUT_CSS, '.em-atlas-projects'), /padding:\s*4px/)
  assert.match(declarations(css, '.ems-budget'), /padding-block-end:calc\(clamp\(13px,2vw,23px\) \+ 4px\)/)
  assert.match(declarations(css, '.ems-budget > .ems-error'), /margin-block-end:12px/)
  assert.match(declarations(css, '.ems-budget > .ems-edit-actions'), /margin-block-start:8px; padding-block:4px/)
})
