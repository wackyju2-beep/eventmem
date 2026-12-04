'use strict'

const { LIGHT, DARK, KINDS, declarations, themeCss } = require('../theme/tokens')
const { THEME_ATTR, readRgb, observeThemeMode } = require('../theme/mode')

// Chart inks only. Surfaces, core ink, accent and kind colors are console tokens.
const PAPER = {
  'space-center': LIGHT.panel,
  'space-edge': '#f0efea',
  guide: 'rgba(15, 23, 42, 0.055)',
  mark: 'rgba(39, 39, 42, 0.16)',
  outer: LIGHT['text-secondary'],
  grid: 'rgba(39, 39, 42, 0.038)',
  edge: 'rgba(24, 24, 27, 0.18)',
  gray: LIGHT['text-weak'],
}
const OBSIDIAN = {
  'space-center': '#161618',
  'space-edge': DARK['canvas-bg'],
  guide: 'rgba(255, 255, 255, 0.045)',
  mark: 'rgba(228, 228, 231, 0.16)',
  outer: DARK.accent,
  grid: 'rgba(228, 228, 231, 0.045)',
  edge: 'rgba(228, 228, 231, 0.22)',
  gray: '#b5b5bc',
}
const ATLAS_CSS = `${themeCss(['.em-atlas'])}
.em-atlas {
${declarations(PAPER)}
  --em-core: var(--em-text-primary);
}
.em-atlas[data-em-theme='dark'] {
${declarations(OBSIDIAN)}
}
`
const COLOR_FIELDS = {
  canvas: 'canvas-bg', grid: 'grid', text: 'text-primary', muted: 'text-secondary',
  edge: 'edge', gray: 'gray', accent: 'accent', core: 'text-primary', guide: 'guide', mark: 'mark', outer: 'outer',
  spaceCenter: 'space-center', spaceEdge: 'space-edge',
}
const HEX = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i
const colorContexts = new WeakMap()
function concreteColor(value, doc) {
  const color = value?.trim()
  if (!color) return ''
  if (HEX.test(color) || /^transparent$/i.test(color) || (/^rgba?\(/i.test(color) && readRgb(color))) return color
  // Don't give Canvas unresolved color functions or context-relative expressions.
  if (/\bcurrentcolor\b|\b(?:var|env|attr|light-dark)\(/i.test(color)) return ''
  if (!doc?.createElement) return ''
  if (!colorContexts.has(doc)) colorContexts.set(doc, doc.createElement('canvas').getContext('2d'))
  const ctx = colorContexts.get(doc)
  if (!ctx) return ''
  ctx.fillStyle = '#010203'
  ctx.fillStyle = color
  if (ctx.fillStyle !== '#010203') return ctx.fillStyle
  ctx.fillStyle = '#040506'
  ctx.fillStyle = color
  return ctx.fillStyle === '#040506' ? '' : ctx.fillStyle
}

/** Read one computed-style snapshot of the themed container, never per frame. */
function resolveCanvasTheme(containerEl) {
  const doc = containerEl?.ownerDocument
  const style = containerEl && doc?.defaultView?.getComputedStyle(containerEl)
  const dark = containerEl?.getAttribute(THEME_ATTR) === 'dark'
  const tokens = dark ? DARK : LIGHT, chart = dark ? OBSIDIAN : PAPER
  const read = token => concreteColor(style?.getPropertyValue(`--em-${token}`), doc) || chart[token] || tokens[token]
  const palette = Object.fromEntries(Object.entries(COLOR_FIELDS).map(([field, token]) => [field, read(token)]))
  palette.kinds = Object.fromEntries(KINDS.map(kind => [kind, read(`kind-${kind}`)]))
  palette.dark = dark
  return palette
}

function observeGraphTheme(containerEl, { onPalette, ...options } = {}) {
  return observeThemeMode(containerEl, { ...options, onMode: () => onPalette?.(resolveCanvasTheme(containerEl)) })
}

module.exports = { ATLAS_CSS, resolveCanvasTheme, observeGraphTheme }
