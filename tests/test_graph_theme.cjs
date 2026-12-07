'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { ATLAS_CSS, resolveCanvasTheme, observeGraphTheme } = require('../shared/graph/theme.js')
const { CONSOLE_THEME_CSS } = require('../shared/theme/console.js')
const { LIGHT, DARK } = require('../shared/theme/tokens.js')
const { nextThemeMode, observeThemeMode } = require('../shared/theme/mode.js')

const KIND_KEYS = ['decision', 'attempt', 'result', 'change', 'lesson']
const COLOR_KEYS = ['canvas', 'grid', 'text', 'muted', 'edge', 'gray', 'accent', 'core', 'guide', 'mark', 'outer', 'spaceCenter', 'spaceEdge', 'coreDeep', 'specular', 'mute']
const flush = () => new Promise(queueMicrotask)

function fixture({ darkMedia = false, legacyMedia = false } = {}) {
  const listeners = new Set()
  const observers = new Set()
  const styleReads = []
  const media = { matches: darkMedia }
  if (legacyMedia) {
    media.addListener = (fn) => listeners.add(fn)
    media.removeListener = (fn) => listeners.delete(fn)
  } else {
    media.addEventListener = (event, fn) => { assert.equal(event, 'change'); listeners.add(fn) }
    media.removeEventListener = (event, fn) => { assert.equal(event, 'change'); listeners.delete(fn) }
  }
  const doc = {
    defaultView: {
      getComputedStyle(node) {
        styleReads.push(node)
        return { backgroundColor: node.background, getPropertyValue(name) {
          for (let current = node; current; current = current.parentElement) {
            if (current.css.has(name)) return current.css.get(name)
          }
          return ''
        } }
      },
      matchMedia(query) { assert.equal(query, '(prefers-color-scheme: dark)'); return media },
      MutationObserver: class {
        constructor(callback) { this.callback = callback; this.targets = new Map(); observers.add(this) }
        observe(target, options) {
          assert.equal(options.attributes, true)
          this.targets.set(target, options.attributeFilter)
        }
        disconnect() { observers.delete(this) }
      },
    },
    createElement(tag) {
      assert.equal(tag, 'canvas')
      let concrete = '#000000'
      return { getContext(kind) {
        assert.equal(kind, '2d')
        return {
          get fillStyle() { return concrete },
          set fillStyle(value) {
            if (value.startsWith('#')) concrete = value
            if (value === 'color-mix(in srgb, red, blue)') concrete = 'color(srgb 0.5 0 0.5)'
            if (value === 'color(display-p3 0.1 0.2 0.3)') concrete = value
            if (value === 'CanvasText') concrete = '#000000'
          },
        }
      } }
    },
  }
  function node(parentElement) {
    const attrs = new Map()
    const result = {
      ownerDocument: doc, parentElement, css: new Map(), background: 'rgba(0, 0, 0, 0)',
      getAttribute: (key) => attrs.get(key) ?? null,
      hasAttribute: (key) => attrs.has(key),
      setAttribute(key, value) { attrs.set(key, String(value)); mutate(result, key) },
      removeAttribute(key) { if (attrs.delete(key)) mutate(result, key) },
      classList: { contains: (name) => attrs.get('class')?.split(/\s+/).includes(name) },
    }
    return result
  }
  function mutate(target, attributeName) {
    for (const observer of observers) {
      if (observer.targets.get(target)?.includes(attributeName)) observer.callback([{ target, attributeName }])
    }
  }
  const html = doc.documentElement = node(null)
  const body = doc.body = node(html)
  const parent = node(body)
  const atlas = node(parent)
  return {
    html, body, parent, atlas, styleReads, listeners, observers, doc,
    setMedia(dark) { media.matches = dark; for (const listener of listeners) listener({ matches: dark }) },
  }
}

function watch({ atlas }, mode, host) {
  const palettes = []
  const dispose = observeGraphTheme(atlas, { mode, host, inherit: true, onPalette: (palette) => palettes.push(palette) })
  return [palettes, dispose]
}

const modeOf = ({ atlas }) => atlas.getAttribute('data-em-theme')

test('console and atlas emit the same neutral tokens and mineral inks', () => {
  assert.match(CONSOLE_THEME_CSS, /\.em-console\[data-em-theme='dark'\]/)
  for (const theme of [LIGHT, DARK]) {
    for (const key of ['canvas-bg', 'panel', 'surface', 'border', 'border-hover', 'text-primary', 'text-secondary', 'text-weak',
      'primary-bg', 'primary-fg', ...KIND_KEYS.map(key => `kind-${key}`)]) {
      for (const css of [CONSOLE_THEME_CSS, ATLAS_CSS]) assert.ok(css.includes(`--em-${key}: ${theme[key]};`), key)
    }
  }
  assert.doesNotMatch(CONSOLE_THEME_CSS + ATLAS_CSS, /--(?:ui-|dsw-)/)
})

test('the shared console preference drives a nested graph without host palette reads', async () => {
  const f = fixture()
  f.parent.setAttribute('class', 'em-console')
  f.html.setAttribute('data-hermes-mode', 'dark')
  const stopConsole = observeThemeMode(f.parent, { host: 'hermes' })
  const [palettes, stopGraph] = watch(f, 'host', 'hermes')
  assert.equal(palettes[0].dark, true)
  assert.equal(nextThemeMode('host'), 'paper')
  stopConsole()
  const stopPaper = observeThemeMode(f.parent, { host: 'hermes', mode: 'paper' })
  await flush()
  assert.equal(palettes[1].dark, false)
  assert.equal(nextThemeMode('paper'), 'obsidian')
  assert.equal(nextThemeMode('obsidian'), 'host')
  stopPaper(); stopGraph()
  assert.equal(f.observers.size, 0)
})

test('stylesheet scopes all visual tokens and native color scheme to .em-atlas', () => {
  const selectors = [...ATLAS_CSS.matchAll(/([^{}]+)\{/g)].map((match) => match[1].trim())
  assert.ok(selectors.length > 1 && selectors.every((selector) => selector.startsWith('.em-atlas')))
  assert.match(ATLAS_CSS, /\.em-atlas\[data-em-theme='dark'\]\s*\{\s*color-scheme: dark/)
  for (const token of ['canvas-bg', 'grid', 'guide', 'mark', 'outer', 'core', 'glass-bg', 'text-primary', 'text-secondary', 'border',
    'accent', 'shadow', 'blur', 'surface', 'mono', 'edge', 'gray', ...KIND_KEYS.map((key) => `kind-${key}`)]) {
    assert.ok(ATLAS_CSS.includes(`--em-${token}:`), token)
  }
  assert.doesNotMatch(ATLAS_CSS, /\b(?:width|height|display|position|animation|transition)\s*:/)
})

test('paper and obsidian are synchronous fixed local themes', async () => {
  const f = fixture({ darkMedia: true })
  f.body.setAttribute('data-ds-dark-theme', '')
  f.body.css.set('--dsw-alias-state-business-primary', '#114477')
  const [paper, stopPaper] = watch(f, 'paper', 'dsh')
  assert.equal(modeOf(f), 'light')
  assert.equal(paper.length, 1)
  assert.equal(paper[0].canvas, '#f5f4f0')
  assert.deepEqual(Object.values(paper[0].kinds), ['#596d83', '#8a6c41', '#4a7468', '#796683', '#925b59'])
  assert.notEqual(paper[0].accent, '#114477')
  assert.deepEqual(f.styleReads, [f.atlas])
  assert.equal(f.observers.size, 0)
  assert.equal(f.listeners.size, 0)
  stopPaper()
  const [obsidian, stopObsidian] = watch(f, 'obsidian', 'dsh')
  assert.equal(modeOf(f), 'dark')
  assert.equal(obsidian[0].dark, true)
  assert.equal(obsidian[0].canvas, '#0e0e10')
  assert.deepEqual([paper[0].spaceCenter, paper[0].spaceEdge, paper[0].core], ['#faf9f6', '#f0efea', '#475569'])
  assert.deepEqual([obsidian[0].spaceCenter, obsidian[0].spaceEdge, obsidian[0].core], ['#161618', '#0e0e10', '#f4f4f5'])
  assert.equal(paper[0].guide, 'rgba(15, 23, 42, 0.055)')
  assert.equal(obsidian[0].guide, 'rgba(255, 255, 255, 0.045)')
  assert.equal(paper[0].edge, 'rgba(51, 65, 85, 0.24)')
  assert.equal(obsidian[0].edge, 'rgba(228, 228, 231, 0.34)')
  assert.deepEqual(Object.values(obsidian[0].kinds), ['#9baec5', '#c5ad86', '#86b1a3', '#b2a0be', '#c39895'])
  for (const field of ['canvas', 'grid', 'guide', 'outer', 'text', 'accent', 'edge']) assert.notEqual(paper[0][field], obsidian[0][field])
  f.body.removeAttribute('data-ds-dark-theme')
  f.setMedia(false)
  await flush()
  assert.equal(obsidian.length, 1)
  stopObsidian()
})

test('DSH resolved marker and source win over surrounding CSS and OS', async () => {
  const f = fixture({ darkMedia: true })
  f.parent.background = 'rgb(10, 10, 10)'
  f.html.setAttribute('data-ds-theme-source', 'light')
  f.body.css.set('--dsw-alias-brand-primary', '#ffffff')
  f.body.css.set('--dsw-alias-state-business-primary', '#4176e6')
  const [palettes, dispose] = watch(f, 'host', 'dsh')
  assert.deepEqual(f.styleReads, [f.atlas]); f.styleReads.length = 0
  assert.equal(palettes[0].dark, false)
  assert.equal(palettes[0].accent, LIGHT.accent, 'host business blue never enters paper mode')
  f.html.setAttribute('data-ds-theme-source', 'system')
  f.body.setAttribute('data-ds-dark-theme', '')
  f.body.css.set('--dsw-alias-state-business-primary', '#7aaaff')
  f.body.setAttribute('style', 'theme update')
  assert.equal(palettes.length, 1, 'updates are batched')
  await flush()
  assert.deepEqual(f.styleReads, [f.atlas]); f.styleReads.length = 0
  assert.equal(palettes.length, 2)
  assert.equal(modeOf(f), 'dark')
  assert.equal(palettes[1].accent, DARK.accent)
  f.html.setAttribute('class', 'unrelated')
  await flush()
  assert.deepEqual(f.styleReads, []); f.styleReads.length = 0
  assert.equal(palettes.length, 2, 'unchanged palettes never invalidate the renderer')
  f.body.removeAttribute('data-ds-dark-theme')
  await flush()
  assert.equal(modeOf(f), 'light', 'in system mode absence of the body marker reports actual light')
  f.parent.setAttribute('class', 'queued')
  dispose(); dispose()
  await flush()
  assert.deepEqual(f.styleReads, [f.atlas], 'disposal cancels a pending sync')
  assert.equal(f.observers.size, 0)
  assert.equal(f.listeners.size, 0)
})

test('Hermes uses resolved mode only; same-mode skin changes ignore host accent', async () => {
  const f = fixture()
  f.html.setAttribute('data-hermes-mode', 'dark')
  f.parent.background = 'rgb(255, 255, 255)'
  f.html.css.set('--ui-accent', '#d48cc0')
  const [palettes, stop] = watch(f, 'host', 'hermes')
  assert.equal(modeOf(f), 'dark')
  assert.equal(palettes[0].accent, DARK.accent)
  f.styleReads.length = 0
  f.html.css.set('--ui-accent', 'color-mix(in srgb, red, blue)')
  f.html.setAttribute('data-hermes-theme', 'new-skin')
  f.html.setAttribute('style', 'updated tokens')
  await flush()
  assert.equal(palettes.length, 1)
  assert.deepEqual(f.styleReads, [], 'a brand-only change does not take a Canvas palette snapshot')
  f.html.setAttribute('class', 'dark')
  f.html.setAttribute('data-hermes-mode', 'light')
  await flush()
  assert.equal(modeOf(f), 'light', 'explicit light wins over legacy class')
  f.html.removeAttribute('data-hermes-mode')
  await flush()
  assert.equal(modeOf(f), 'dark', 'legacy root .dark is recognized too')
  stop()
})

test('generic data-theme and class markers override computed luminance and react to changes', async () => {
  const f = fixture({ darkMedia: true })
  f.parent.background = 'rgb(255, 255, 255)'
  f.body.setAttribute('class', 'dark')
  const [palettes, dispose] = watch(f, 'host', 'dsh')
  assert.equal(palettes[0].dark, true)
  f.parent.setAttribute('data-theme', 'light')
  await flush()
  assert.equal(palettes[1].dark, false)
  assert.deepEqual(f.styleReads, [f.atlas, f.atlas], 'explicit modes skip ancestor background reads')
  dispose()
})

test('without explicit markers use gamma-correct parent luminance, then media fallback', async () => {
  const f = fixture({ legacyMedia: true })
  f.body.background = 'rgb(255, 255, 255)'
  f.parent.background = 'rgba(180, 0, 0, 0.95)'
  const [palettes, stop] = watch(f, 'host', 'hermes')
  assert.equal(modeOf(f), 'dark', 'saturated red has low relative luminance')
  f.parent.background = 'rgba(0, 0, 0, 0.10)'
  f.parent.setAttribute('class', 'dim-overlay')
  await flush()
  assert.equal(modeOf(f), 'light', 'light background still shows through the overlay')
  f.parent.background = 'rgba(0, 0, 0, 0)'
  f.body.background = 'color(srgb 0.2 0.3 0.4)'
  f.body.setAttribute('class', 'sRGB')
  await flush()
  assert.equal(modeOf(f), 'dark', 'modern computed sRGB is also recognized')
  f.body.background = 'rgba(0, 0, 0, 0)'
  f.body.setAttribute('class', 'transparent')
  await flush()
  assert.equal(modeOf(f), 'light')
  f.setMedia(true)
  await flush()
  assert.equal(modeOf(f), 'dark')
  assert.equal(palettes.length, 5)
  stop()
  assert.equal(f.listeners.size, 0)
})

test('palette exposes only concrete CSS colors from one container snapshot', () => {
  const f = fixture()
  f.atlas.setAttribute('data-em-theme', 'dark')
  f.atlas.css.set('--em-canvas-bg', '#123456')
  f.atlas.css.set('--em-grid', 'rgb(20 30 40 / 23%)')
  f.atlas.css.set('--em-mark', 'color-mix(in srgb, red, blue)')
  f.atlas.css.set('--em-text-primary', 'var(--floating)')
  f.atlas.css.set('--em-text-secondary', 'currentColor')
  f.atlas.css.set('--em-edge', 'color(display-p3 0.1 0.2 0.3)')
  f.atlas.css.set('--em-gray', 'CanvasText')
  f.atlas.css.set('--em-accent', 'rgba(20, 20, 10 / 0.5)')
  f.atlas.css.set('--em-kind-decision', '#010203')
  f.atlas.css.set('--em-kind-result', 'inherit')
  const palette = resolveCanvasTheme(f.atlas)
  assert.deepEqual(f.styleReads, [f.atlas])
  assert.deepEqual(Object.keys(palette), [...COLOR_KEYS, 'coreAlpha', 'kinds', 'gems', 'dark'])
  assert.deepEqual(Object.keys(palette.kinds), KIND_KEYS)
  assert.deepEqual(Object.keys(palette.gems), KIND_KEYS)
  assert.equal(palette.canvas, '#123456')
  assert.equal(palette.spaceCenter, '#161618')
  assert.equal(palette.spaceEdge, '#0e0e10')
  assert.equal(palette.core, '#f4f4f5')
  assert.match(palette.guide, /^rgba\(/)
  assert.equal(palette.grid, 'rgb(20 30 40 / 23%)')
  assert.equal(palette.mark, 'color(srgb 0.5 0 0.5)')
  assert.equal(palette.edge, 'color(display-p3 0.1 0.2 0.3)')
  assert.equal(palette.gray, '#000000')
  assert.equal(palette.kinds.decision, '#010203')
  for (const value of [palette.text, palette.muted, palette.accent, palette.kinds.result]) {
    assert.match(value, /^#[0-9a-f]{6}$/i)
  }
  assert.equal(palette.dark, true)
})
