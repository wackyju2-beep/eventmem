'use strict'

// One palette for the console, the date/project cards and the Canvas palette.
const COMMON = Object.freeze({
  sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
  'radius-card': '14px', 'radius-control': '8px', 'radius-pill': '999px',
})

const LIGHT = Object.freeze({
  'canvas-bg': '#f5f4f0', panel: '#faf9f6', surface: '#ffffff',
  border: 'rgba(15, 23, 42, 0.08)', 'border-hover': 'rgba(15, 23, 42, 0.16)',
  'text-primary': '#18181b', 'text-secondary': '#52525b', 'text-weak': '#71717a',
  'primary-bg': '#18181b', 'primary-fg': '#fafafa', accent: '#52525b',
  hover: 'rgba(24, 24, 27, 0.045)', selected: 'rgba(24, 24, 27, 0.08)',
  shadow: '0 8px 24px rgba(24, 24, 27, 0.06)', overlay: 'rgba(24, 24, 27, 0.30)',
  'glass-bg': 'rgba(250, 249, 246, 0.84)', blur: '12px',
  'kind-decision': '#596d83', 'kind-attempt': '#8a6c41', 'kind-result': '#4a7468',
  'kind-change': '#796683', 'kind-lesson': '#925b59',
})

const DARK = Object.freeze({
  'canvas-bg': '#0e0e10', panel: '#141417', surface: '#1b1b1f',
  border: 'rgba(255, 255, 255, 0.08)', 'border-hover': 'rgba(255, 255, 255, 0.16)',
  'text-primary': '#f4f4f5', 'text-secondary': '#a1a1aa', 'text-weak': '#71717a',
  'primary-bg': '#f4f4f5', 'primary-fg': '#09090b', accent: '#d4d4d8',
  hover: 'rgba(244, 244, 245, 0.055)', selected: 'rgba(244, 244, 245, 0.10)',
  shadow: '0 8px 24px rgba(0, 0, 0, 0.28)', overlay: 'rgba(0, 0, 0, 0.52)',
  'glass-bg': 'rgba(27, 27, 31, 0.82)', blur: '14px',
  'kind-decision': '#9baec5', 'kind-attempt': '#c5ad86', 'kind-result': '#86b1a3',
  'kind-change': '#b2a0be', 'kind-lesson': '#c39895',
})

const KINDS = Object.freeze(['decision', 'attempt', 'result', 'change', 'lesson'])
const declarations = tokens => Object.entries(tokens).map(([name, value]) => `  --em-${name}: ${value};`).join('\n')
const darkSelector = selector => `${selector}[data-em-theme='dark']`
function themeCss(selectors) {
  return `
${selectors.join(',\n')} {
  color-scheme: light;
${declarations(COMMON)}
${declarations(LIGHT)}
  --em-success: var(--em-kind-result);
  --em-warning: var(--em-kind-attempt);
  --em-danger: var(--em-kind-lesson);
  --em-info: var(--em-kind-decision);
}
${selectors.map(darkSelector).join(',\n')} {
  color-scheme: dark;
${declarations(DARK)}
}
`
}

module.exports = { LIGHT, DARK, KINDS, declarations, themeCss }
