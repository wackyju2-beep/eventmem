'use strict'

const { LIGHT, DARK, KINDS, declarations, themeCss } = require('../theme/tokens')
const { THEME_ATTR, readRgb, observeThemeMode } = require('../theme/mode')

// Chart inks only. Surfaces, core ink, accent and kind colors are console tokens.
const PAPER = {
  'space-center': LIGHT.panel,
  'space-edge': '#f0efea',
  guide: 'rgba(15, 23, 42, 0.055)',
  mark: 'rgba(15, 23, 42, 0.16)',
  outer: LIGHT['text-secondary'],
  grid: 'rgba(39, 39, 42, 0.038)',
  edge: 'rgba(51, 65, 85, 0.24)',
  gray: LIGHT['text-weak'],
  // Stars read as mineral beads on paper, never as black dots.
  core: '#475569',
  'core-deep': '#334155',
  specular: 'rgba(255, 255, 255, 0.85)',
  // Off-hit ink. Opaque on purpose: the canvas supplies the 0.22 strength as an
  // alpha, so baking it into the colour too would square it down to 0.033.
  mute: '#64748b',
}
const OBSIDIAN = {
  'space-center': '#161618',
  'space-edge': DARK['canvas-bg'],
  guide: 'rgba(255, 255, 255, 0.045)',
  mark: 'rgba(228, 228, 231, 0.16)',
  outer: DARK.accent,
  grid: 'rgba(228, 228, 231, 0.045)',
  edge: 'rgba(228, 228, 231, 0.34)',
  gray: '#b5b5bc',
  core: DARK['text-primary'],
  'core-deep': '#e4e4e7',
  specular: 'rgba(255, 255, 255, 0.92)',
  mute: '#a1a1aa',
}
const ATLAS_CSS = `${themeCss(['.em-atlas'])}
.em-atlas {
${declarations(PAPER)}
}
.em-atlas[data-em-theme='dark'] {
${declarations(OBSIDIAN)}
}
`
const COLOR_FIELDS = {
  canvas: 'canvas-bg', grid: 'grid', text: 'text-primary', muted: 'text-secondary',
  edge: 'edge', gray: 'gray', accent: 'accent', core: 'core', guide: 'guide', mark: 'mark', outer: 'outer',
  spaceCenter: 'space-center', spaceEdge: 'space-edge',
  coreDeep: 'core-deep', specular: 'specular', mute: 'mute',
}
const HEX = /^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i
// Hover and search hits lift a star to its saturated gemstone, so the lit colour
// stays legible against its own pale mineral ring instead of just getting louder.
const GEMS = Object.freeze({
  decision: '#3b5bdb', attempt: '#d97706', result: '#0d9488', change: '#9333ea', lesson: '#dc2626',
})
const GEMS_DARK = Object.freeze({
  decision: '#6d8bff', attempt: '#f0a94a', result: '#2dd4bf', change: '#c084fc', lesson: '#f87171',
})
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
  // One scalar, not another ink: a paper chart paints its cores as translucent
  // mineral beads, while obsidian already sits on near-black and stays solid.
  palette.coreAlpha = dark ? 1 : .78
  palette.kinds = Object.fromEntries(KINDS.map(kind => [kind, read(`kind-${kind}`)]))
  palette.gems = Object.fromEntries(KINDS.map(kind => [kind, (dark ? GEMS_DARK : GEMS)[kind] || read(`kind-${kind}`)]))
  palette.dark = dark
  return palette
}

function observeGraphTheme(containerEl, { onPalette, ...options } = {}) {
  return observeThemeMode(containerEl, { ...options, onMode: () => onPalette?.(resolveCanvasTheme(containerEl)) })
}

module.exports = { ATLAS_CSS, resolveCanvasTheme, observeGraphTheme }
