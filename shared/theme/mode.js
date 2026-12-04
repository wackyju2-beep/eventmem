'use strict'

const DARK_QUERY = '(prefers-color-scheme: dark)'
const THEME_ATTR = 'data-em-theme'
const MODE_ATTR = 'data-em-mode'
const HOST_MODE_ATTRS = ['class', 'style', 'data-theme', 'data-ds-theme-source', 'data-ds-dark-theme', 'data-hermes-mode']
const NUMBER = /^[+-]?(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?%?$/i
const clamp = number => Math.max(0, Math.min(1, number))
const nextThemeMode = mode => mode === 'host' ? 'paper' : mode === 'paper' ? 'obsidian' : 'host'

// Legacy computed RGB and modern sRGB serializations can both describe a host background.
function readRgb(value) {
  const match = /^(rgba?|color)\(\s*(.*?)\s*\)$/i.exec(value)
  if (!match) return null
  const modern = match[1].toLowerCase() === 'color'
  if (modern && !/^srgb\s/i.test(match[2])) return null
  const body = modern ? match[2].slice(4).trim() : match[2]
  let channels, alpha
  if (!modern && body.includes(',')) {
    channels = body.split(',').map(part => part.trim())
    if (channels.length === 4) alpha = channels.pop()
    if (channels.some(part => part.endsWith('%') !== channels[0].endsWith('%'))) return null
  } else {
    const parts = body.split('/')
    if (parts.length > 2) return null
    channels = parts[0].trim().split(/\s+/)
    alpha = parts[1]?.trim()
  }
  if (channels.length !== 3 || channels.some(part => !NUMBER.test(part)) ||
      (alpha !== undefined && !NUMBER.test(alpha))) return null
  const unit = (part, scale) => clamp(part.endsWith('%') ? Number(part.slice(0, -1)) / 100 : Number(part) / scale)
  return [...channels.map(part => unit(part, modern ? 1 : 255)), alpha === undefined ? 1 : unit(alpha, 1)]
}

function ancestorsOf(el) {
  const ancestors = new Set()
  for (let node = el; (node = node.parentElement || node.getRootNode?.()?.host);) ancestors.add(node)
  const doc = el.ownerDocument
  if (doc?.body) ancestors.add(doc.body)
  if (doc?.documentElement) ancestors.add(doc.documentElement)
  return ancestors
}

function hostDark(doc, host) {
  const root = doc?.documentElement
  if (host === 'dsh') {
    const source = root?.getAttribute('data-ds-theme-source')
    // The body marker gives DSH's resolved mode, including system mode.
    if (doc?.body?.hasAttribute('data-ds-dark-theme') || source === 'dark') return true
    if (source === 'light' || (source === 'system' && doc?.body)) return false
  } else if (host === 'hermes') {
    const mode = root?.getAttribute('data-hermes-mode')
    if (mode === 'light' || mode === 'dark') return mode === 'dark'
    if (root?.classList.contains('dark')) return true
  }
  return undefined
}

function explicitDark(ancestors) {
  for (const node of ancestors) {
    const theme = node.getAttribute('data-theme')?.trim().toLowerCase()
    if (theme === 'dark' || theme === 'light') return theme === 'dark'
    const dark = node.classList.contains('dark'), light = node.classList.contains('light')
    if (dark !== light) return Boolean(dark)
  }
  return undefined
}

function backgroundDark(ancestors, win, mediaDark) {
  // Composite translucent ancestors; transparent panes give no mode evidence.
  const rgb = [0, 0, 0]
  let remaining = 1
  for (const ancestor of ancestors) {
    if (!win?.getComputedStyle) break
    const parsed = readRgb(win.getComputedStyle(ancestor).backgroundColor || '')
    if (!parsed || !parsed[3]) continue
    const weight = remaining * parsed[3]
    for (let i = 0; i < 3; i++) rgb[i] += parsed[i] * weight
    remaining *= 1 - parsed[3]
    if (!remaining) break
  }
  if (remaining === 1) return mediaDark
  const linear = s => s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  const [r, g, b] = rgb.map(ch => linear(ch + (mediaDark ? 0 : remaining)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.179
}

/** Resolve just a mode. No host CSS variable or brand color enters the plugin. */
function observeThemeMode(containerEl, { mode = 'host', host, inherit = false, onMode } = {}) {
  if (!containerEl) return () => {}
  const doc = containerEl.ownerDocument, win = doc?.defaultView
  const ancestors = ancestorsOf(containerEl)
  const parent = mode === 'host' && inherit && [...ancestors].find(el => el.classList.contains('em-console'))
  const media = mode === 'host' && !parent ? win?.matchMedia?.(DARK_QUERY) : undefined
  let disposed = false, queued = false, current
  const set = (key, value) => {
    if (containerEl.getAttribute(key) !== value) containerEl.setAttribute(key, value)
  }
  function sync() {
    const inherited = parent && parent.getAttribute(THEME_ATTR)
    const dark = mode !== 'host' ? mode === 'obsidian'
      : inherited === 'light' || inherited === 'dark' ? inherited === 'dark'
        : hostDark(doc, host) ?? explicitDark(ancestors) ?? backgroundDark(ancestors, win, !!media?.matches)
    const next = dark ? 'dark' : 'light'
    set(THEME_ATTR, next)
    if (next !== current) { current = next; onMode?.(next) }
  }
  function invalidate() {
    if (queued || disposed) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!disposed) sync()
    })
  }
  set(MODE_ATTR, mode)
  sync()
  if (mode !== 'host') return () => {}
  const observer = win?.MutationObserver && new win.MutationObserver(invalidate)
  if (parent) observer?.observe(parent, { attributes: true, attributeFilter: [THEME_ATTR] })
  else for (const ancestor of ancestors) observer?.observe(ancestor, { attributes: true, attributeFilter: HOST_MODE_ATTRS })
  if (media?.addEventListener) media.addEventListener('change', invalidate)
  else media?.addListener?.(invalidate)
  return () => {
    if (disposed) return
    disposed = true
    observer?.disconnect()
    if (media?.removeEventListener) media.removeEventListener('change', invalidate)
    else media?.removeListener?.(invalidate)
  }
}

module.exports = { THEME_ATTR, readRgb, observeThemeMode, nextThemeMode }
