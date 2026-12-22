'use strict'

// One palette for the console, the date/project cards and the Canvas palette.
const COMMON = Object.freeze({
  sans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  mono: 'ui-monospace, "Cascadia Mono", Consolas, monospace',
  'radius-card': '14px', 'radius-control': '8px', 'radius-pill': '999px',
})

const LIGHT = Object.freeze({
  'canvas-bg': '#f0efea', panel: '#faf9f6', surface: '#ffffff', elevated: '#fffefa',
  border: 'rgba(15, 23, 42, 0.08)', 'border-hover': 'rgba(15, 23, 42, 0.16)',
  'text-primary': '#18181b', 'text-secondary': '#52525b', 'text-weak': '#71717a',
  'primary-bg': '#18181b', 'primary-fg': '#fafafa', accent: '#52525b',
  hover: 'rgba(24, 24, 27, 0.045)', selected: 'rgba(24, 24, 27, 0.08)',
  'panel-shadow': '0 1px 2px rgba(24, 24, 27, 0.04), 0 10px 28px rgba(24, 24, 27, 0.05)',
  shadow: '0 1px 2px rgba(24, 24, 27, 0.05), 0 14px 36px rgba(24, 24, 27, 0.10)',
  'rim-top': 'inset 0 1px 0 rgba(255, 255, 255, 0.75)',
  overlay: 'rgba(24, 24, 27, 0.22)',
  glow: 'rgba(96, 118, 156, 0.85)', grain: '0.025',
  'glass-bg': 'rgba(250, 249, 246, 0.86)', blur: '12px',
  'kind-decision': '#596d83', 'kind-attempt': '#8a6c41', 'kind-result': '#4a7468',
  'kind-change': '#796683', 'kind-lesson': '#925b59',
})

const DARK = Object.freeze({
  'canvas-bg': '#0b0b0d', panel: '#141417', surface: '#1b1b1f', elevated: '#1f1f24',
  border: 'rgba(255, 255, 255, 0.08)', 'border-hover': 'rgba(255, 255, 255, 0.16)',
  'text-primary': '#f4f4f5', 'text-secondary': '#a1a1aa', 'text-weak': '#71717a',
  'primary-bg': '#f4f4f5', 'primary-fg': '#09090b', accent: '#d4d4d8',
  hover: 'rgba(244, 244, 245, 0.055)', selected: 'rgba(244, 244, 245, 0.10)',
  'panel-shadow': '0 1px 2px rgba(0, 0, 0, 0.35), 0 10px 28px rgba(0, 0, 0, 0.30)',
  shadow: '0 1px 2px rgba(0, 0, 0, 0.45), 0 16px 40px rgba(0, 0, 0, 0.48)',
  'rim-top': 'inset 0 1px 0 rgba(255, 255, 255, 0.07)',
  overlay: 'rgba(0, 0, 0, 0.45)',
  glow: 'rgba(168, 186, 218, 0.9)', grain: '0.03',
  'glass-bg': 'rgba(31, 31, 36, 0.86)', blur: '14px',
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
  --ems-spring: cubic-bezier(0.34, 1.48, 0.64, 1);
  --ems-fluid: cubic-bezier(0.22, 1, 0.36, 1);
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
