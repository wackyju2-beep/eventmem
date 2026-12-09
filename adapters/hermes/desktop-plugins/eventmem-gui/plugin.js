/**
 * eventmem-gui — the whole eventmem console, inside the desktop app.
 *
 * The renderer is loaded from `file://`, so an `<iframe src="/api/…">` resolves to
 * `file:///api/…` and paints nothing (that was the blank page on 2026-11-12). The only
 * door from a plugin page to a backend is `ctx.rest` — IPC → main → HTTP with
 * credentials — and it is scoped to this plugin's own namespace. Everything below
 * therefore talks JSON to `/api/plugins/eventmem-gui/api/*`, which the dashboard plugin
 * `eventmem-gui` proxies verbatim onto the daemon's `/api/*`.
 *
 * Tabs mirror the web console one-for-one (概览 / 后端 / 模型 / 调度 / 日志) and the graph
 * from `eventmem-graph` is rendered as a sixth tab through a small handshake: that plugin
 * publishes its own component + ctx on `globalThis.__eventmemGraph`, so the graph keeps
 * one implementation and its own `/api/plugins/eventmem-graph/*` data path.
 *
 * Plain ESM, loaded uncompiled — jsx() calls, not JSX syntax.
 */

import { ROUTES_AREA, STATUSBAR_AREAS, Tip, haptic, host } from '@hermes/plugin-sdk'
import * as React from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

/* BEGIN GENERATED CONSOLE THEME */
const eventmemTheme = (() => {
  const modules = Object.create(null)
  // shared/theme/tokens.js
  modules["./tokens"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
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
    return module.exports
  })()
  // shared/theme/mode.js
  modules["./mode"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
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
    return module.exports
  })()
  // shared/theme/console.js
  modules["./console"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    const { themeCss } = require('./tokens')
    const { nextThemeMode, observeThemeMode } = require('./mode')

    const CONSOLE_THEME_CSS = themeCss(['.em-console', '.em-console-launcher'])

    /** The console owns the manual preference; a graph tab receives it as a prop. */
    function useConsoleTheme(React, rootRef, host) {
      const [mode, setMode] = React.useState('host')
      React.useLayoutEffect(() => observeThemeMode(rootRef.current, { mode, host }), [rootRef, mode, host])
      const cycleTheme = React.useCallback(() => setMode(nextThemeMode), [])
      return { mode, cycleTheme }
    }

    module.exports = { CONSOLE_THEME_CSS, useConsoleTheme }
    return module.exports
  })()
  // shared/theme/spaces-css.js
  modules["./spaces-css"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    module.exports = `
    .ems-workspace {
      --ems-grid: color-mix(in srgb, var(--em-text-primary) 4%, transparent);
      --ems-faint: color-mix(in srgb, var(--em-text-primary) 2.6%, var(--em-surface));
      --ems-inset: color-mix(in srgb, var(--em-canvas-bg) 88%, var(--em-text-primary));
      --ems-gap: clamp(10px, 1.8vw, 22px);
      --ems-ease: cubic-bezier(.22,1,.36,1);
      --ems-grid-x: 0px; --ems-grid-y: 0px;
      flex: 1; min-width: 0; min-height: 0; display:flex; flex-direction:column; position:relative; isolation:isolate; container:ems-workspace / inline-size;
      padding: var(--ems-gap); color:var(--em-text-primary); accent-color:var(--em-text-primary);
      background-color:var(--em-canvas-bg);
      background-image:linear-gradient(to right,var(--ems-grid) 1px,transparent 1px), linear-gradient(to bottom,var(--ems-grid) 1px,transparent 1px);
      background-position:calc(50% + var(--ems-grid-x)) calc(50% + var(--ems-grid-y)); background-size:30px 30px;
      font: 13px/1.5 var(--em-sans);
    }
    /* The moving mask only exposes a second copy of the lines, never a filled halo. */
    .ems-workspace::before {
      content:''; position:absolute; inset:0; z-index:-1; pointer-events:none; opacity:0; transition:opacity 220ms ease;
      background-image:linear-gradient(to right,color-mix(in srgb,var(--em-text-primary) 14%,transparent) 1px,transparent 1px), linear-gradient(to bottom,color-mix(in srgb,var(--em-text-primary) 14%,transparent) 1px,transparent 1px);
      background-position:calc(50% + var(--ems-grid-x)) calc(50% + var(--ems-grid-y)); background-size:30px 30px;
      mask-image:radial-gradient(circle 260px at var(--mx, -300px) var(--my, -300px),#000 0%,transparent 100%);
    }
    .ems-workspace[data-pointer]::before {opacity:1}
    .ems-workspace *, .ems-workspace *::before, .ems-workspace *::after {box-sizing:border-box}
    .ems-workspace button {font:inherit; color:inherit}
    .ems-workspace :focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
    .ems-command {
      position:relative; z-index:5; display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:10px;
      padding:6px clamp(6px,1.3vw,15px); min-height:49px; border:1px solid var(--em-border); border-radius:18px;
      background:var(--em-panel); box-shadow:var(--em-shadow); flex:none;
    }
    .ems-identity,.ems-command-actions {display:flex; align-items:center; gap:8px; min-width:0}
    .ems-command-actions {justify-content:flex-end}
    .ems-brand {font:700 12px var(--em-mono); letter-spacing:.12em}
    .ems-dot {display:inline-block; height:7px; width:7px; flex:none; border-radius:50%; background:var(--em-text-weak)}
    .ems-dot[data-on] {background:var(--em-success); box-shadow:0 0 7px color-mix(in srgb,var(--em-success) 35%,transparent)}
    @keyframes ems-breath {50% {box-shadow:0 0 0 4px color-mix(in srgb,var(--em-success) 15%,transparent)}}
    .ems-dot[data-pulse] {animation:ems-breath 300ms ease-out}
    .ems-button {appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); padding:5px 10px; cursor:pointer; white-space:nowrap; transition:transform 150ms var(--ems-ease),background-color 150ms,border-color 150ms}
    .ems-button:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint); transform:translateY(-1.5px)}
    .ems-button:active:not(:disabled) {transform:scale(.985)}
    .ems-button:disabled {opacity:.5; cursor:default}
    .ems-button.strong, .ems-button.strong:hover:not(:disabled) {background:var(--em-primary-bg); color:var(--em-primary-fg)}
    .ems-button[aria-pressed='true'] {background:var(--em-selected); border-color:var(--em-border-hover)}
    .ems-queue {overflow:hidden; text-overflow:ellipsis; animation:ems-appear 250ms var(--ems-ease) both; font-size:11px !important}
    .ems-segments {position:relative; isolation:isolate; flex:none; display:grid; grid-template-columns:repeat(var(--ems-count),minmax(max-content,1fr)); padding:3px; border:1px solid var(--em-border); background:var(--em-canvas-bg); border-radius:999px; align-items:stretch}
    .ems-segments > i {position:absolute; z-index:-1; pointer-events:none; top:3px; bottom:3px; left:0; width:0; transform:translate3d(0,0,0); background:var(--em-primary-bg); border-radius:999px; transition:transform 300ms cubic-bezier(.22,1,.36,1), width 300ms cubic-bezier(.22,1,.36,1); will-change:transform,width}
    .ems-segments > button {border:0; padding:4px 13px; border-radius:999px; background:none; white-space:nowrap; color:var(--em-text-secondary); cursor:pointer; transition:color 170ms,transform 140ms var(--ems-ease)}
    .ems-segments > button[aria-pressed='true'] {color:var(--em-primary-fg)}
    .ems-segments > button:active {transform:scale(.985)}
    .ems-health-pop {position:absolute; top:calc(100% + 8px); left:0; width:min(330px,100%); padding:14px; display:grid; gap:8px; justify-items:start; border:1px solid var(--em-border-hover); border-radius:16px; background:var(--em-panel); box-shadow:var(--em-shadow); animation:ems-appear 220ms var(--ems-ease) both}
    .ems-health-pop code {overflow-wrap:anywhere; font:12px var(--em-mono)}
    .ems-restart {margin:7px 0 0; text-align:center; color:var(--em-text-secondary); font:11px var(--em-mono)}
    /* Overlap as normal grid items, not positioned containers: drawers must remain
       anchored to the workspace, above the command bar, even during a transition. */
    .ems-stage {display:grid; grid-template:minmax(0,1fr) / minmax(0,1fr); flex:1; min-height:0; min-width:0; margin-top:var(--ems-gap)}
    .ems-space-page {grid-area:1 / 1; display:flex; flex-direction:column; min-width:0; min-height:0}
    .ems-space-page[hidden] {display:none}
    .ems-space-page[data-motion='exit'] {pointer-events:none}
    .ems-space-page[data-motion] {will-change:opacity,transform}
    .ems-space-page[data-motion='enter'] > .ems-scroll,
    .ems-space-page[data-motion='enter'] > .ems-engine > :is(.ems-engine-switch,.ems-scroll,.ems-terminal),
    .ems-space-page.ems-atlas[data-motion='enter'] {animation:ems-space-in 240ms cubic-bezier(.16,1,.3,1) both}
    .ems-space-page[data-motion='exit'] > .ems-scroll,
    .ems-space-page[data-motion='exit'] > .ems-engine > :is(.ems-engine-switch,.ems-scroll,.ems-terminal),
    .ems-space-page.ems-atlas[data-motion='exit'] {animation:ems-space-out 220ms cubic-bezier(.4,0,1,1) both}
    /* Direction comes from --ems-in-x/--ems-out-x (set per transition), so the same
       pair of keyframes slides right when moving to an earlier space and left when
       moving to a later one. */
    @keyframes ems-space-in {from {opacity:0; transform:translate3d(var(--ems-in-x,12px),0,0) scale(.985)} to {opacity:1; transform:translate3d(0,0,0) scale(1)}}
    @keyframes ems-space-out {from {opacity:1; transform:translate3d(0,0,0) scale(1)} to {opacity:0; transform:translate3d(var(--ems-out-x,-12px),0,0) scale(.985)}}
    .ems-scroll {flex:1; min-height:0; overflow:auto; padding:4px 4px 9px; scrollbar-color:var(--em-border-hover) transparent}
    .ems-atlas {flex:1; min-height:0; display:flex; flex-direction:column; min-width:0}
    .ems-atlas > * {flex:1; min-height:0}
    .ems-bento {width:min(100%,1330px); margin-inline:auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:var(--ems-gap)}
    /* The first archive row shares the available space; notices precede it and
       the pulse keeps its intrinsic height. A short stage scrolls as a whole. */
    .ems-archive {height:100%; grid-template-rows:minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto auto minmax(480px,1fr) auto}
    .ems-card {position:relative; min-width:0; padding:clamp(13px,2vw,23px); border:1px solid var(--em-border); border-radius:17px; background:var(--em-panel); box-shadow:var(--em-shadow); animation:ems-appear 200ms var(--ems-ease) calc(30ms * var(--ems-n,0)) backwards}
    @keyframes ems-appear {from {opacity:0; transform:translateY(10px)} to {opacity:1; transform:translateY(0)}}
    /* Keep the light below each panel's content and within that panel's own stack. */
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project) {isolation:isolate}
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-day,.em-atlas-project) > * {position:relative; z-index:1}
    .ems-workspace .ems-card > .ems-card-head {z-index:2}
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project)::before {
      content:''; position:absolute; inset:0; z-index:0; pointer-events:none; border-radius:inherit; padding:1px;
      background:radial-gradient(circle 150px at var(--ems-local-x, -200px) var(--ems-local-y, -200px),color-mix(in srgb,var(--em-text-primary) 30%,transparent),transparent 100%);
      mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude; opacity:0; transition:opacity 180ms ease;
    }
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project)[data-specular]::before {opacity:1}
    .ems-card-head,.ems-drawer-head {display:flex; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; flex-wrap:wrap}
    .ems-kicker {font:600 10px/1.3 var(--em-mono); letter-spacing:.16em; color:var(--em-text-secondary)}
    .ems-card h2,.ems-drawer h2 {margin:4px 0 0; font-size:clamp(16px,1.6vw,21px); line-height:1.25; letter-spacing:-.02em; font-weight:650}
    .ems-dim {color:var(--em-text-secondary); font-size:12px}
    .ems-mono {font-family:var(--em-mono)}
    .ems-full,.ems-pulse,.ems-activity,.ems-bento > .ems-error {grid-column:1/-1}
    .ems-chips {display:flex; gap:5px; align-items:center; flex-wrap:wrap}
    .ems-chips > .ems-dim {border:1px solid var(--em-border); padding:3px 8px; border-radius:999px}
    .ems-preferences > .ems-chips {margin:4px -4px -4px; max-height:85px; overflow:auto; padding:4px}
    .ems-preferences,.ems-projects {display:flex; flex-direction:column; min-height:0}
    .ems-preferences > :not(.ems-note-stack),.ems-projects > :not(.ems-project-grid) {flex:none}
    .ems-note-stack,.ems-project-grid {flex:1; min-height:0; overflow-y:auto; padding:4px; margin:7px -4px -4px; scrollbar-color:var(--em-border-hover) transparent}
    .ems-note-stack {display:grid; align-content:start; gap:6px}
    .ems-tile {position:relative; text-align:left; padding:10px; border:1px solid var(--em-border); background:var(--em-surface); border-radius:12px; min-width:0; box-shadow:0 2px 4px var(--em-border); cursor:pointer; transition:transform 155ms var(--ems-ease),border-color 155ms,box-shadow 155ms}
    .ems-tile:hover {border-color:var(--em-border-hover); box-shadow:0 5px 10px var(--em-border)}
    .ems-project:hover,.ems-brick:hover {transform:translateY(-1.5px)}
    .ems-project:active,.ems-brick:active {transform:scale(.985)}
    .ems-pref {display:grid; gap:4px}
    .ems-pref small,.ems-project small,.ems-brick small {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
    .ems-pref > span,.ems-project .ems-dim {display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere}
    .ems-project-grid,.ems-hardware-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr)); align-content:start}
    .ems-project-grid {grid-template-columns:repeat(2,minmax(0,1fr)); container-type:inline-size; position:relative}
    @media(min-width:1260px) {.ems-project-grid {grid-template-columns:repeat(3,minmax(0,1fr))}}
    .ems-project {display:grid; align-content:start; gap:7px; background:color-mix(in srgb,var(--em-text-primary) calc(var(--ems-heat,0) * 4%),var(--em-surface))}
    .ems-project-title {display:flex; align-items:start; justify-content:space-between; gap:5px; overflow-wrap:anywhere}
    .ems-project-title b {flex:none; border:1px solid var(--em-border); background:var(--em-panel); border-radius:999px; padding:1px 5px; font:11px var(--em-mono)}
    .ems-session {border:1px solid var(--em-border); background:var(--em-surface); border-radius:10px; padding:7px 9px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px; font:11px/1.55 var(--em-mono)}
    .ems-session strong {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
    .ems-session .ems-dim {grid-column:1/-1}
    .ems-metrics {display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:0 0 14px}
    .ems-metrics > div {min-width:0; padding:6px 0}
    .ems-metrics strong {font:400 clamp(19px,3vw,36px)/1.1 var(--em-mono); font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
    .ems-metrics .ems-dim {margin-top:5px}
    .ems-spectrum {display:flex; height:11px; width:100%; border-radius:999px; overflow:hidden; background:var(--em-selected)}
    .ems-spectrum span {display:block; flex-basis:0; background:var(--ems-mineral); transition:filter 170ms,opacity 170ms,transform 170ms var(--ems-ease)}
    .ems-spectrum[data-hot] span:not([data-active]) {opacity:.36}
    .ems-spectrum span[data-active] {filter:brightness(1.18); transform:scaleX(1.025); z-index:1}
    .ems-kind-grid {display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:7px; margin-top:9px}
    .ems-kind {display:grid; gap:3px; font-variant-numeric:tabular-nums}
    .ems-kind strong {font:400 clamp(14px,1.8vw,23px) var(--em-mono); overflow-wrap:anywhere}
    .ems-kind small {font:11px var(--em-mono); color:var(--em-text-secondary)}
    .ems-kind-name {display:flex; align-items:center; flex-wrap:wrap; gap:5px; font-size:12px; color:var(--em-text-secondary)}
    .ems-kind-name i {width:7px; height:7px; border-radius:50%; background:var(--ems-mineral)}
    .ems-engine {flex:1; min-height:0; display:flex; flex-direction:column; gap:10px; width:100%}
    .ems-engine-switch {display:flex; justify-content:center; flex:none}
    .ems-engine.logs {overflow:auto; padding-block:4px}
    .ems-engine.logs .ems-terminal {flex:1 0 260px; min-height:260px}
    .ems-engine-state {display:flex; gap:7px; align-items:center; flex-wrap:wrap; margin-bottom:12px; font-weight:600}
    .ems-engine-state code,.ems-activity code {font:11px var(--em-mono); background:var(--em-selected); border-radius:999px; padding:3px 8px; overflow-wrap:anywhere}
    .ems-runtime .ems-metrics strong {font-size:clamp(15px,2.2vw,26px)}
    .ems-runtime > .ems-button {margin-top:8px}
    .ems-brick {display:grid; gap:4px; align-content:start}
    .ems-brick strong,.ems-brick .ems-dim {overflow-wrap:anywhere}
    .ems-brick small {display:flex; align-items:center; justify-content:space-between; letter-spacing:.12em}
    .ems-brick[data-on] {border-color:color-mix(in srgb,var(--em-success) 45%,var(--em-border)); box-shadow:0 3px 9px color-mix(in srgb,var(--em-success) 15%,transparent)}
    .ems-activity ol,.ems-issues {padding:0; margin:0; display:grid; gap:5px; list-style:none}
    .ems-activity li {border:1px solid var(--em-border); border-radius:12px; padding:7px 10px; display:flex; align-items:center; flex-wrap:wrap; gap:6px 10px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
    .ems-activity li time {color:var(--em-text-secondary)}
    .ems-activity li code {margin-left:auto}
    .ems-pass-pairs,.ems-pass-edges {padding:2px 6px; border-radius:999px; background:var(--em-selected)}
    .ems-pass-edges {color:var(--em-success)}
    .ems-issues {margin-top:8px; font:11px/1.6 var(--em-mono); overflow-wrap:anywhere}
    .ems-terminal {flex:1; min-height:0; width:min(100%,1330px); margin-inline:auto; display:flex; flex-direction:column; gap:8px}
    .ems-terminal .ems-card-head {margin-bottom:0}
    .ems-terminal-tools {display:flex; gap:6px; align-items:center; flex-wrap:wrap}
    .ems-terminal-tools input {flex:1; min-width:min(100%,150px); font:inherit; color:inherit; background:var(--em-surface); border:1px solid var(--em-border); padding:5px 10px; border-radius:999px}
    .ems-terminal-screen {flex:1; min-height:112px; overflow:auto; border-radius:12px; background:var(--ems-inset); box-shadow:inset 0 1px 5px var(--em-border); padding:11px; font:11px/1.6 var(--em-mono); scrollbar-color:var(--em-border-hover) transparent}
    .ems-terminal-screen > div[data-level] {display:grid; grid-template-columns:auto 7ch minmax(0,1fr); gap:7px; padding:2px 0; overflow-wrap:anywhere; white-space:pre-wrap}
    .ems-terminal-screen time,.ems-terminal-screen [data-level='DEBUG'] {color:var(--em-text-secondary)}
    .ems-terminal-screen [data-level='WARNING'] b {color:var(--em-warning)}
    .ems-terminal-screen [data-level='ERROR'] b,.ems-terminal-screen [data-level='CRITICAL'] b {color:var(--em-danger)}
    .ems-error {display:flex; gap:8px; align-items:center; flex-wrap:wrap; border:1px solid var(--em-border); color:var(--em-danger); border-radius:12px; padding:8px; overflow-wrap:anywhere}
    .ems-veil {position:absolute; inset:0; z-index:10; background:var(--em-overlay); display:flex; justify-content:flex-end; animation:ems-veil-in 200ms ease both}
    .ems-veil[data-leaving] {pointer-events:none; animation:ems-veil-out 180ms ease both}
    .ems-drawer {width:min(100%,470px); max-height:100%; overflow:auto; overscroll-behavior:contain; height:100%; border-left:1px solid var(--em-border-hover); padding:clamp(12px,2vw,22px); background:var(--em-glass-bg); backdrop-filter:blur(var(--em-blur)); box-shadow:var(--em-shadow); animation:ems-dock 260ms cubic-bezier(.16,1,.3,1) both; scrollbar-color:var(--em-border-hover) transparent}
    .ems-drawer.wide {width:min(100%,760px)}
    .ems-veil.center {position:fixed; z-index:12; align-items:center; justify-content:center; padding:12px}
    .ems-veil.center > .ems-drawer {flex:none; height:auto; width:min(100%,440px); border:1px solid var(--em-border-hover); border-radius:18px}
    .ems-veil.center.ems-onboarding-backdrop {z-index:13}
    .ems-onboarding-dialog {width:min(100%,42rem); max-height:calc(100dvh - 24px); display:flex; flex-direction:column; gap:12px}
    .ems-onboarding-top {display:flex; align-items:center; flex-wrap:wrap; gap:8px; justify-content:space-between}
    .ems-onboarding-dots {display:flex; gap:5px; margin-inline-end:auto}
    .ems-onboarding-dots .ems-button {min-width:27px; padding:4px 6px}
    .ems-onboarding-dots .ems-button[aria-current='step'] {background:var(--em-primary-bg); color:var(--em-primary-fg)}
    .ems-onboarding-body {min-height:0; overflow:auto; overscroll-behavior:contain; display:grid; gap:8px; padding:1px}
    .ems-onboarding-item {display:grid; grid-template-columns:auto minmax(0,1fr); gap:8px; align-items:start; padding:9px 11px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
    .ems-onboarding-item kbd {font:inherit; padding:2px 6px; border:1px solid var(--em-border-hover); border-radius:6px; background:var(--em-panel)}
    .ems-onboarding-actions,.ems-onboarding-actions > div {display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px}
    @media (min-width:640px) {.ems-onboarding-body[data-onboarding-step='4'] {grid-template-columns:repeat(2,minmax(0,1fr))}}
    .ems-dialog-actions {display:flex; justify-content:flex-end; gap:7px}
    /* Exit mirrors the entrance; the dialog defers its close callback until this
       animation's animationend, so the panel is never torn down mid-flight. */
    .ems-veil[data-leaving] > .ems-drawer {animation:ems-undock 180ms cubic-bezier(.4,0,1,1) both}
    .ems-veil.center[data-leaving] > .ems-drawer {animation-name:ems-undock-center}
    @keyframes ems-dock {from {opacity:0;transform:translate3d(24px,0,0)} to {opacity:1;transform:translate3d(0,0,0)}}
    @keyframes ems-undock {from {opacity:1;transform:translate3d(0,0,0)} to {opacity:0;transform:translate3d(24px,0,0)}}
    @keyframes ems-undock-center {from {opacity:1;transform:scale(1)} to {opacity:0;transform:scale(.97)}}
    @keyframes ems-veil-in {from {opacity:0} to {opacity:1}}
    @keyframes ems-veil-out {from {opacity:1} to {opacity:0}}
    .ems-drawer-head {border-bottom:1px solid var(--em-border); padding-bottom:10px}
    .ems-drawer h3 {margin:12px 0 5px; font-size:13px}
    .ems-document {background:var(--em-surface); border:1px solid var(--em-border); border-radius:12px; padding:10px 12px; margin:0 0 10px; white-space:pre-wrap; overflow-wrap:anywhere}
    .ems-edit {display:grid; gap:10px; margin:12px 0}
    .ems-edit label {display:grid; gap:5px; font-weight:600}
    .ems-edit textarea {width:100%; min-width:0; resize:vertical; padding:10px 12px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); color:var(--em-text-primary); font:13px/1.55 var(--em-mono); color-scheme:inherit}
    .ems-edit-actions {display:flex; justify-content:flex-end; gap:7px; flex-wrap:wrap}
    .ems-history {margin:10px 0; display:grid; gap:5px}
    .ems-drawer .emc-body-in,.ems-drawer .emg-page {margin:0; padding:0; width:100%; max-width:none}
    .ems-drawer .emc-section,.ems-drawer .emg-card {min-width:0}
    .ems-drawer .emc-grid,.ems-drawer .emg-grid {grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr))}
    .ems-workspace .emc-modal-backdrop,.ems-workspace .emg-modal-backdrop {z-index:11}
    .ems-select {position:relative; display:inline-block; color-scheme:inherit}
    .ems-select > button {min-width:90px; justify-content:space-between}
    .ems-select-list {position:absolute; z-index:4; top:calc(100% + 5px); inset-inline-start:0; min-width:100%; width:max-content; max-width:min(280px,80vw); max-height:240px; overflow:auto; display:grid; gap:2px; padding:5px; border:1px solid var(--em-border-hover); background:var(--em-panel); border-radius:12px; box-shadow:var(--em-shadow); color-scheme:inherit}
    .ems-select-list > button {border-radius:8px; justify-content:start; white-space:normal; text-align:left}
    .ems-pref-tools {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:7px 0 2px}
    .ems-pref-actions {display:flex; gap:6px; margin-inline-start:auto}
    .ems-pref-row {display:grid; grid-template-columns:minmax(0,1fr) 0; transition:grid-template-columns 150ms ease}
    .ems-pref-selecting .ems-pref-row {grid-template-columns:minmax(0,1fr) 32px}
    .ems-pref-row > .ems-pref {height:100%; min-width:0}
    .ems-pref-check {justify-self:center; align-self:center; width:16px; max-width:100%; height:16px; margin:0; accent-color:var(--em-primary-bg); cursor:pointer}
    .ems-pref-danger:hover:not(:disabled) {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 45%,var(--em-border))}
    @media (prefers-reduced-motion:reduce) {.ems-pref-row {transition:none}}
    .ems-budget {padding-block-end:calc(clamp(13px,2vw,23px) + 4px)}
    .ems-budget > .ems-error {margin-block-end:12px}
    .ems-budget > .ems-edit-actions {margin-block-start:8px; padding-block:4px}
    .ems-budget-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr)); margin:9px 0}
    .ems-budget-field {display:grid; gap:4px; min-width:0; padding:8px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
    .ems-budget-field > span {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
    .ems-budget-field > input {width:100%; min-width:0; padding:5px 8px; border:1px solid var(--em-border); border-radius:8px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.4 var(--em-mono); color-scheme:inherit}
    .ems-budget-field > .ems-dim {font:10px/1.4 var(--em-mono)}
    @container ems-workspace (max-width:900px) {.ems-brand {font-size:10px;letter-spacing:.06em}.ems-identity,.ems-command-actions {gap:4px}.ems-command {gap:5px}.ems-command-actions .ems-button {padding:4px 6px}.ems-theme-label {display:none}}
    @container ems-workspace (max-width:620px) {.ems-bento {grid-template-columns:minmax(0,1fr)}.ems-archive {height:auto; grid-template-rows:none}.ems-archive > :is(.ems-preferences,.ems-projects) {max-height:max(480px,calc(100dvh - 180px))}.ems-card {border-radius:14px}.ems-brand {display:none}.ems-identity > .ems-button {padding:4px 6px;font-size:10px}.ems-segments > button {padding:4px 7px}.ems-queue {max-width:110px;white-space:normal;text-align:center;line-height:1.1}.ems-kind-grid {gap:3px}.ems-kind {padding:5px}.ems-kind-name {font-size:11px;gap:3px}}
    @container ems-workspace (max-width:360px) {.ems-identity > .ems-button {white-space:normal;text-align:center;line-height:1.08}.ems-command {gap:3px}.ems-queue {font-size:9px !important}.ems-command-actions {gap:2px}}
    @media(prefers-reduced-motion:reduce) {.ems-workspace::before,.ems-workspace *, .ems-workspace *::before,.ems-workspace *::after {animation-duration:.01ms !important; animation-delay:0ms !important; transition-duration:.01ms !important}}
    `
    return module.exports
  })()
  // shared/theme/spaces.js
  modules["./spaces"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    const { KINDS } = require('./tokens')

    const EN = {
      档案:'Archive', 星图:'Star chart', 引擎:'Engine', 关闭:'Close', 返回:'Back', 常驻用户偏好与画像:'Standing preferences & profile', 全部:'All',
      常驻偏好:'Preferences', 项目档案:'Project archive', 记忆脉搏:'Memory pulse', 原子总数:'Atoms', 有效边数:'Edges', 已判对数:'Judged pairs',
      会话活动:'Session activity', 会话记录:'Sessions', '按事件聚合的会话时间范围，并非会话摘要。':'Session ranges derived from events, not summaries.',
      未分类:'Uncategorized', '此文件未设置逐条确认时间或事件溯源。':'This file has no per-entry confirmation timestamps or event provenance.',
      '档案文件更新时间':'Archive file modified', '未配置前置记忆目录。':'No front-memory directory is configured.', '暂无可读取的常驻偏好。':'No readable standing preferences.',
      '档案计入次要归属；星图按主项目显示星体。':'Archive counts secondary memberships; the chart groups stars by primary project.',
      '暂无项目':'No projects', '暂无项目简介':'No project description', '暂无项目基本信息':'No project context', '暂无会话活动':'No session activity',
      '在星图中探索 →':'Explore in star chart →', 最近活跃:'Last active', 创建时间:'Created', 未活跃:'No activity', 项目基本信息:'Project context', 项目简介:'Project description',
      事件:'Events', 活跃:'Active', 归档:'Archived', 'kind 分布':'Kind distribution', 决定:'Decision', 尝试:'Attempt', 结果:'Result', 变更:'Change', 教训:'Lesson',
      运行控制:'Run controls', 实时日志:'Live logs', 调度脉冲:'Schedule pulse', 硬件控制舱:'Hardware bay', '最近几轮 pass':'Recent passes', 本进程日志:'Process log',
      当前轮:'This pass', 上次使用:'Last used', 待判事件:'Pending events', 待判对数:'Pairs remaining', 自动调度:'Schedule', 空闲:'Idle', 运行中:'Running', 已暂停:'Paused',
      等待计算:'Calculating', 已判:'Judged', 边:'edges', 对:'pairs', 完成:'Completed', '暂无运行记录':'No passes yet', '已在队列中':'Queued',
      后端链路:'Backend chain', 后端:'Backend', 模型:'Model', 模型与运行时:'Models & runtime', 连接:'Connection', '服务连接':'Service connection', '连接测试':'Test connection',
      已配置:'Configured', 未连接:'Disconnected', '已加入链路':'In chain', '配置与历史重算':'Settings & historical recalculation', '清空连边并重跑':'Clear edges and rerun',
      '确认清空全部边和判过的对？删除后不可恢复。':'Clear all edges and judged pairs? This cannot be undone.', '连边数据已清空，游标已归零。':'Edges and judged pairs cleared; cursor reset.',
      '回合记忆抽取失败':'Memory extraction failures', '这些回合未写入记忆。修好抽取模型后可以清除记录。':'These turns were not saved to memory. Clear the notices after fixing extraction.',
      '输出无法解析':'Invalid response', '调用失败':'Request failed', 清除:'Clear', 刷新:'Refresh', 重试:'Retry', 载入中:'Loading', '暂无日志':'No logs', '没有匹配的日志':'No matching logs',
      '搜索日志':'Search logs', 跟随最新:'Follow tail', 日志级别:'Log level', '连接中…':'Connecting…', 'daemon 不可达':'Daemon unavailable',
      重启服务:'Restart service', '应用切换并排队重算':'Apply switch & queue recalculation', '已应用切换：下一轮将按新链路运行。':'Switch applied: the next pass uses the updated chain.',
      跟随宿主:'Follow host', 浅色:'Light', 暗黑:'Dark', 服务状态:'Service status', 日志:'Logs', '全部关闭':'Close all', 立即处理:'Immediate', 固定间隔:'Interval', 每天:'Daily', 每周:'Weekly',
      编辑:'Edit', 保存:'Save', 取消:'Cancel', 保存中:'Saving…', 已保存:'Saved', '放弃修改':'Discard changes', '有未保存的修改，确定放弃吗？':'You have unsaved changes. Discard them?',
      '偏好与项目基本信息不涉及向量；保存简介后会重算简介向量，不重算事件向量。':'Preferences and project context have no vectors. Saving a changed summary recalculates its vector; event vectors are unchanged.',
      '简介必须是一行非空文本，最多 240 个字符。':'The summary must be a single nonempty line of at most 240 characters.',
      '文件已被其他操作修改，保存未覆盖。请复制当前输入，关闭后刷新档案并重新编辑。':'The file was changed elsewhere; nothing was overwritten. Copy your draft, close, refresh the archive, and edit again.',
      '当前服务未提供项目原文快照，不能安全编辑。':'The current service does not provide the raw project files; editing is unavailable.',
      '保存失败':'Save failed', 'Markdown 正文':'Markdown content', '没有修改':'No changes',
      '偏好修改不涉及向量。':'Editing preferences does not change vectors.',
      '已保存，简介向量已更新。':'Saved; the summary vector has been updated.',
      '已保存，但简介向量重算失败；后续项目匹配时将按需重试。':'Saved, but summary vector recalculation failed; it will be retried on a later project match.',
      '已保存，但简介向量未重算；后续项目匹配时将按需尝试。':'Saved, but the summary vector was not recalculated; it will be attempted on a later project match.',
      '已保存，但服务未确认简介向量是否更新。':'Saved, but the service did not confirm whether the summary vector was updated.',
      新增:'Add', 删除:'Delete', 字符:'characters', 当前分区:'Section', 新增到:'Adding to', 默认值:'Default',
      '新增常驻偏好':'Add standing preference', '删除常驻偏好':'Delete standing preference',
      '删除这条常驻偏好？':'Delete this standing preference?', '一条一行':'One entry per line',
      确认删除:'Review deletion', '勾选要删除的偏好':'Select preferences to delete',
      '删除选中的常驻偏好？':'Delete the selected standing preferences?',
      '每条偏好需为一行非空文本。':'Each preference must be one nonempty line.',
      记忆预算:'Memory budget', '常驻偏好字符上限':'Standing preferences limit', 召回预算:'Recall budget',
      骨架预算:'Skeleton budget', '项目基本信息字符上限':'Project context limit', '估算 token':'estimated tokens',
      '保存预算':'Save budgets', '只保存修改过的预算。':'Only changed budgets are saved.',
      '预算必须是 ≥1 的整数。':'Budgets must be integers of at least 1.',
      '预算必须是 ≥100 的整数。':'Token budgets must be integers of at least 100.',
      '有未保存的预算改动':'Unsaved budget changes', '预算与生效值一致':'Budgets match the effective values',
      '已保存，但宿主覆盖了这些预算：':'Saved, but the host overrode these budgets:',
      指南:'Guide', 'eventmem 使用指南':'eventmem guide', 引导步骤:'Guide steps', 跳过引导:'Skip', 上一步:'Back', 下一步:'Next', 开始使用:'Start using',
      去引擎页配模型:'Configure models', '第 {step} 步：{title}':'Step {step}: {title}', 记忆架构:'Memory architecture',
      '原子事件 → 项目与偏好 → 关系图谱':'Events → Projects & preferences → Edges & recall',
      原子事件:'Atomic events', '按时间追加对话中的事实与决策，不覆写原有记录。':'Append facts and decisions in order without overwriting earlier records.',
      项目与偏好:'Projects & preferences', '自动按项目归类；常驻偏好跨项目生效，项目细节各自保留。':'Events are grouped automatically; standing preferences apply across projects while project details stay separate.',
      关系图谱:'Edges & recall', '后台异步建立因果、演进与更新等语义边；召回融合 FTS5 全文、向量语义与图谱展开。':'The engine links causes, changes, and updates in the background. Recall combines FTS5, vector search, and graph expansion.',
      '管理偏好，查看项目与记忆统计。':'Manage preferences and review projects and memory metrics.',
      '用分区标签筛选，或手动新增、删除偏好。「会话活动」汇总近期会话的时间范围和事件数。':'Filter by section, add or remove preferences, and find recent session ranges and event counts under Session activity.',
      '点开项目卡片查看或编辑简介；点「在星图中探索 →」聚焦该项目的事件与关系。':'Open a project card to view or edit its description. Use Explore in star chart → to see its events and relationships.',
      '实时查看原子总数、有效关系边数和后台已判对数。':'See live counts of atoms, active edges, and judged pairs.',
      '按项目探索时，星体按主项目聚成星团，语义边连成星轨。可按项目和关系类型筛选。':'In project view, stars cluster by primary project and semantic edges connect them. Filter by project or relationship type.',
      左键拖动空白处:'Left-drag empty space', 平移画布:'Pan the chart', 滚轮:'Scroll wheel', 缩放视图:'Zoom the chart', 'Shift + 拖动空白处':'Shift + drag empty space', 框选多个星体:'Box-select stars',
      '点击星体 / 边':'Click a star / edge', '在侧栏查看事件原文和上下游关系，或删除误判边。':'Inspect event text and incoming or outgoing edges in the sidebar, or remove incorrect edges.',
      '一键配置本地模型，或接入自己的服务。':'Set up local models in one click or connect your own services.',
      一键推荐配置:'Recommended setup', '在「引擎 → 模型与运行时」选下载源（国内推荐 hf-mirror.com）。推荐安装 Qwen3-0.6B 向量与 lev 判别模型，自动激活，无需重启；也可只装向量。':'In Engine → Models & runtime, choose a source (try hf-mirror.com in China). Install Qwen3-0.6B embeddings and the lev judge with automatic activation and no restart, or install embeddings only.',
      '如服务未连接，先打开服务连接再配置模型。':'Connect to the daemon before configuring models.',
      '在独立 Web 控制台（默认 127.0.0.1:9123）的「模型」页选择下载源，国内推荐 hf-mirror.com。推荐安装 Qwen3-0.6B 向量与 lev 判别模型，自动激活、无需重启；也可只装向量。':'Open Models in the standalone Web console (default: 127.0.0.1:9123) and pick a source; try hf-mirror.com in China. Install Qwen3-0.6B embeddings and the lev judge with automatic activation and no restart, or install embeddings only.',
      '在「引擎」安装自定义 Hugging Face GGUF，或在「后端链路」用 YAML 模板添加 LM Studio、本地服务及远程 API，调整回退顺序，并在「实时日志」观察判边与召回。':'In Engine, install custom Hugging Face GGUF weights or use YAML templates under Backend chain for LM Studio, a local service, or a remote API. Set fallback order and monitor edge judging and recall in Live logs.',
      自定义后端与日志:'Custom backends & logs', '自定义 Hugging Face GGUF，或用模板接入 LM Studio、本地服务及远程 API。可编排后端回退顺序，在「实时日志」观察判边与召回。':'Use custom Hugging Face GGUF weights or templates for LM Studio, a local service, or a remote API. Set fallback order and monitor edge judging and recall in Live logs.',
    }
    const KIND_NAMES = { decision:'决定', attempt:'尝试', result:'结果', change:'变更', lesson:'教训' }
    const LOG_LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']
    const SCHEDULE_NAMES = { immediate:'立即处理', interval:'固定间隔', daily:'每天', weekly:'每周' }

    function preferenceNotes(text) {
      const source = String(text || '')
      const notes = [], hierarchy = []
      let note = null, fence = '', offset = 0
      // Track offsets into the original document, not a reconstructed list. Delimiters,
      // list markers, indentation and all other records remain untouched during a save.
      for (const chunk of source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) || []) {
        if (!chunk) continue
        const line = chunk.replace(/(?:\r\n|\r|\n)$/, '')
        const lineEnd = offset + line.length
        const code = line.match(/^[ \t]*(`{3,}|~{3,})/)
        const heading = !fence && line.match(/^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/)
        if (heading) {
          hierarchy.length = heading[1].length - 1
          hierarchy.push(heading[2])
          note = null
        } else if (!fence && !line.trim()) {
          note = null
        } else {
          const item = !fence && line.match(/^[ \t]{0,3}(?:[-+*]|\d+[.)])[ \t]+/)
          if (!note || item) {
            const prefix = item ? item[0].length : (line.match(/^[ \t]*/) || [''])[0].length
            note = { id:notes.length, category:hierarchy.filter(Boolean).join(' / '), start:offset + prefix, end:lineEnd, marker:item ? item[0] : '' }
            notes.push(note)
          } else note.end = lineEnd
          if (code && (!fence || fence[0] === code[1][0] && code[1].length >= fence.length)) fence = fence ? '' : code[1]
        }
        offset += chunk.length
      }
      return notes.map(item => ({ ...item, text:source.slice(item.start, item.end) }))
    }

    function replacePreference(source, note, text) {
      if (source.slice(note.start, note.end) !== note.text) throw new Error('stale preference range')
      // A textarea normalizes its value to LF; use the edited note's original line style.
      const newline = note.text.match(/\r\n|\r|\n/)?.[0] || source.match(/\r\n|\r|\n/)?.[0] || '\n'
      const value = String(text).replace(/\r\n|\r|\n/g, newline)
      return source.slice(0, note.start) + value + source.slice(note.end)
    }

    function newlineOf(source) {
      return String(source).match(/\r\n|\r|\n/)?.[0] || '\n'
    }

    /** Reuse the anchor row's list marker and indentation; numbered lists get a plain bullet. */
    function markerOf(note) {
      const marker = String(note?.marker || '')
      const indent = (marker.match(/^[ \t]*/) || [''])[0]
      return /^\d/.test(marker.slice(indent.length)) ? `${indent}- ` : (marker || '- ')
    }

    /**
     * Add one bullet without rewriting anything else. `note` is the last row of the
     * selected section (null appends a new section at the end of the document).
     */
    function insertPreference(source, note, text) {
      const original = String(source ?? '')
      const line = String(text ?? '').replace(/[\r\n]+/g, ' ').trim()
      if (!line) throw new Error('empty preference')
      const newline = newlineOf(original)
      if (note) {
        if (original.slice(note.start, note.end) !== note.text) throw new Error('stale preference range')
        return original.slice(0, note.end) + newline + markerOf(note) + line + original.slice(note.end)
      }
      if (!original) return `- ${line}${newline}`
      const body = original.endsWith(newline) ? original : original + newline
      return body + (body.endsWith(newline + newline) ? '' : newline) + `- ${line}${newline}`
    }

    /** Remove exactly the clicked row (marker, indentation, continuation and its newline). */
    function removePreference(source, note) {
      const original = String(source ?? '')
      if (original.slice(note.start, note.end) !== note.text) throw new Error('stale preference range')
      let from = note.start
      while (from > 0 && original[from - 1] !== '\n' && original[from - 1] !== '\r') from--
      let to = note.end
      if (original.startsWith('\r\n', to)) to += 2
      else if (original[to] === '\n' || original[to] === '\r') to += 1
      return original.slice(0, from) + original.slice(to)
    }

    function kindShares(kinds) {
      const entries = KINDS.map(kind => ({ kind, count: Math.max(0, Number(kinds?.[KIND_NAMES[kind]]) || 0) }))
      const total = entries.reduce((sum, item) => sum + item.count, 0)
      return entries.map(item => ({ ...item, ratio: total ? item.count / total : 0 }))
    }

    const ONBOARDING_KEY = 'eventmem.onboarding.v1'
    const TOUR = [
      ['记忆架构', '原子事件 → 项目与偏好 → 关系图谱', [
        ['原子事件', '按时间追加对话中的事实与决策，不覆写原有记录。'],
        ['项目与偏好', '自动按项目归类；常驻偏好跨项目生效，项目细节各自保留。'],
        ['关系图谱', '后台异步建立因果、演进与更新等语义边；召回融合 FTS5 全文、向量语义与图谱展开。'],
      ]],
      ['档案', '管理偏好，查看项目与记忆统计。', [
        ['常驻用户偏好与画像', '用分区标签筛选，或手动新增、删除偏好。「会话活动」汇总近期会话的时间范围和事件数。'],
        ['项目档案', '点开项目卡片查看或编辑简介；点「在星图中探索 →」聚焦该项目的事件与关系。'],
        ['记忆脉搏', '实时查看原子总数、有效关系边数和后台已判对数。'],
      ]],
      ['星图', '按项目探索时，星体按主项目聚成星团，语义边连成星轨。可按项目和关系类型筛选。', [
        ['左键拖动空白处', '平移画布'], ['滚轮', '缩放视图'], ['Shift + 拖动空白处', '框选多个星体'],
        ['点击星体 / 边', '在侧栏查看事件原文和上下游关系，或删除误判边。'],
      ]],
      ['引擎', '一键配置本地模型，或接入自己的服务。', [
        ['一键推荐配置', '在「引擎 → 模型与运行时」选下载源（国内推荐 hf-mirror.com）。推荐安装 Qwen3-0.6B 向量与 lev 判别模型，自动激活，无需重启；也可只装向量。'],
        ['自定义后端与日志', '自定义 Hugging Face GGUF，或用模板接入 LM Studio、本地服务及远程 API。可编排后端回退顺序，在「实时日志」观察判边与召回。'],
      ]],
    ]

    const DSH_MODEL_GUIDE = [
      '在独立 Web 控制台（默认 127.0.0.1:9123）的「模型」页选择下载源，国内推荐 hf-mirror.com。推荐安装 Qwen3-0.6B 向量与 lev 判别模型，自动激活、无需重启；也可只装向量。',
      '在「引擎」安装自定义 Hugging Face GGUF，或在「后端链路」用 YAML 模板添加 LM Studio、本地服务及远程 API，调整回退顺序，并在「实时日志」观察判边与召回。',
    ]

    function createSpaces(React) {
      const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } = React
      const button = (label, props) => h('button', { type:'button', className:'ems-button', ...props }, label)
      const dim = (text, props = {}) => h('div', { className:'ems-dim', ...props }, text)
      const statusDot = (on, pulse = false) => h('i', { className:'ems-dot', 'data-on':on || undefined, 'data-pulse':pulse || undefined, 'aria-hidden':true })
      const guardDate = (ts, loc, withTime = true) => ts == null ? '—' : new Date(ts * 1000).toLocaleString(loc, withTime ? undefined : { year:'numeric', month:'short', day:'numeric' })
      const number = (n, loc) => n == null ? '—' : Number(n).toLocaleString(loc)
      function relative(ts, loc, t) {
        if (ts == null) return t('未活跃')
        const delta = ts - Date.now() / 1000
        const [unit, seconds] = [['year',31536000],['month',2592000],['day',86400],['hour',3600],['minute',60]].find(([, n]) => Math.abs(delta) >= n) || ['second', 1]
        return new Intl.RelativeTimeFormat(loc, { numeric:'auto' }).format(Math.trunc(delta / seconds), unit)
      }
      function useResource(api, path, version = '', interval = 0) {
        const [view, setView] = useState({ data:null, error:'' })
        const [revision, setRevision] = useState(0)
        const reload = useCallback(() => setRevision(n => n + 1), [])
        useEffect(() => {
          let live = true, timer
          const load = async () => {
            try {
              const data = await api(path)
              if (live) setView({ data, error:'' })
            } catch (error) { if (live) setView(previous => ({ ...previous, error:String(error.message || error) })) }
            if (live && interval) timer = setTimeout(load, interval)
          }
          load()
          return () => { live = false; clearTimeout(timer) }
        }, [api, path, version, revision, interval])
        return { ...view, reload }
      }
      function Card({ label, title, nth, className = '', action, children }) {
        return h('section', { className:`ems-card ${className}`, style:{ '--ems-n':nth || 0 } },
          h('header', { className:'ems-card-head' }, h('div', null, h('div', { className:'ems-kicker' }, label), h('h2', null, title)), action), children)
      }
      function Segments({ entries, value, change, label, groupRef, controls }) {
        const ix = Math.max(0, entries.findIndex(([key]) => key === value))
        const group = useRef(null)
        const pill = useRef(null)
        // The pill tracks the measured active button instead of an equal share of the
        // track, so padding, long labels and localized text all keep it aligned.
        const measure = () => {
          const node = group.current, indicator = pill.current
          if (!node || !indicator) return
          const active = [...node.querySelectorAll('[data-segment]')].find(button => button.dataset.segment === value)
          // Layout offsets, not client rects: a space page that is still scaling in or out
          // moves every rect with it, while offsetLeft/offsetWidth stay in layout units.
          // Both the track and a static button sit on the same containing block, so the
          // padding-box origin the indicator is positioned against needs no correction.
          if (!active || active.offsetParent !== node) return
          indicator.style.width = `${active.offsetWidth}px`
          indicator.style.transform = `translate3d(${active.offsetLeft}px,0,0)`
        }
        useLayoutEffect(measure)
        useEffect(() => {
          const node = group.current
          if (!node) return
          const view = node.ownerDocument?.defaultView
          const Observer = view?.ResizeObserver
          if (Observer) {
            const observer = new Observer(measure)
            observer.observe(node)
            for (const button of node.querySelectorAll('[data-segment]')) observer.observe(button)
            return () => observer.disconnect()
          }
          view?.addEventListener?.('resize', measure)
          return () => view?.removeEventListener?.('resize', measure)
        }, [value, entries.length])
        // Roving focus: one tab stop for the whole group, arrows move the selection
        // (and the sliding pill) in either direction, Home/End jump to an edge.
        const keys = event => {
          const last = entries.length - 1
          const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
            : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
          let next
          if (event.key === 'Home') next = 0
          else if (event.key === 'End') next = last
          else if (step) next = (ix + step + entries.length) % entries.length
          else return
          event.preventDefault()
          const key = entries[next][0]
          if (key !== value) change(key)
          event.currentTarget.querySelectorAll('[data-segment]')[next]?.focus()
        }
        const attach = node => {
          group.current = node
          if (typeof groupRef === 'function') groupRef(node)
          else if (groupRef) groupRef.current = node
        }
        return h('div', { ref:attach, className:'ems-segments', role:'group', 'aria-label':label, style:{ '--ems-count':entries.length, '--ems-index':ix }, onKeyDown:keys },
          h('i', { ref:pill, 'aria-hidden':true }), entries.map(([key, name]) => h('button', {
            type:'button', key, id:`ems-tab-${key}`, 'data-segment':key,
            'aria-pressed':key === value, 'aria-controls':controls ? `ems-page-${key}` : undefined,
            tabIndex:key === value ? 0 : -1, onClick:() => change(key),
          }, name)))
      }
      function Dialog({ title, close, closeLabel, eyebrow, children, wide, center, busy }) {
        const panel = useRef(null)
        const closeRef = useRef(close)
        closeRef.current = close
        const [leaving, setLeaving] = useState(false)
        const alive = useRef(true)
        useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
        useEffect(() => {
          const before = document.activeElement
          panel.current?.querySelector('button')?.focus()
          return () => { if (before?.isConnected) before.focus() }
        }, [])
        // The host unmounts a dialog by returning from `close`, so an exit animation
        // has to finish first. When the host keeps this panel mounted (a confirmation
        // stacked above it), restore it instead of leaving it invisible.
        // Internal actions (save, cancel, confirm) hand over the work that closes the
        // dialog, so they animate exactly like the close button instead of unmounting
        // the panel mid-render.
        const finish = useRef(null)
        const leave = next => {
          if (leaving) return
          const node = panel.current
          const view = node?.ownerDocument?.defaultView
          const style = node && view?.getComputedStyle ? view.getComputedStyle(node) : null
          const duration = parseFloat(style?.animationDuration) || 0
          const settleWith = typeof next === 'function' ? next : closeRef.current
          // A busy dialog only closes from its own flow, never from a bare dismiss.
          if (typeof next !== 'function' && busy) return
          if (!duration || view?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) { settleWith(); return }
          finish.current = settleWith
          setLeaving(true)
        }
        const settle = event => {
          if (event.target !== panel.current || (event.animationName !== 'ems-undock' && event.animationName !== 'ems-undock-center')) return
          const run = finish.current || closeRef.current
          finish.current = null
          run()
          // Let the host's decision commit before deciding the panel survived it.
          const view = panel.current?.ownerDocument?.defaultView
          const restore = () => { if (alive.current) setLeaving(false) }
          if (view?.requestAnimationFrame) view.requestAnimationFrame(() => view.requestAnimationFrame(restore))
          else setTimeout(restore, 32)
        }
        const keys = event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); leave(); return }
          if (leaving || event.key !== 'Tab') return
          event.stopPropagation()
          const visible = [...(panel.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]') || [])].filter(el => el.closest('[role="dialog"]') === panel.current && el.getClientRects().length)
          if (!visible.length) { event.preventDefault(); return }
          const first = visible[0], last = visible[visible.length - 1]
          if (event.shiftKey && event.target === first) { event.preventDefault(); last.focus() }
          else if (!event.shiftKey && event.target === last) { event.preventDefault(); first.focus() }
        }
        // A render function receives the animated dismiss so content can close the dialog
        // through the same exit handshake as the close button.
        const body = typeof children === 'function' ? children(leave) : children
        return h('div', { className: center ? 'ems-veil center' : 'ems-veil', 'data-leaving':leaving || undefined, onClick:e => { e.stopPropagation(); leave() }, onAnimationEnd:settle }, h('aside', { className:`ems-drawer${wide ? ' wide' : ''}`, ref:panel, role:'dialog', 'aria-modal':true, 'aria-label':title, onClick:e => e.stopPropagation(), onKeyDown:keys },
          h('header', { className:'ems-drawer-head' }, h('div', null, h('div', { className:'ems-kicker' }, eyebrow), h('h2', null, title)), button('×', { onClick:() => leave(), disabled:busy, 'aria-label':closeLabel })), body))
      }
      function ErrorLine({ view, t }) {
        return view.error ? h('div', { className:'ems-error', role:'alert' }, h('span', null, view.error), button(t('重试'), { onClick:view.reload })) : null
      }
      function Pulse({ stats, t, locale, jump }) {
        const [hot, setHot] = useState(null)
        const entries = kindShares(stats?.kinds)
        return h(Card, { label:'03 / PULSE', title:t('记忆脉搏'), nth:2, className:'ems-pulse' },
          h('div', { className:'ems-metrics' }, [['原子总数','events'],['有效边数','edges'],['已判对数','pairs']].map(([label,key]) => h('div', { key }, h('strong', null, number(stats?.[key], locale)), dim(t(label))))),
          h('div', { className:'ems-spectrum', 'aria-hidden':true, 'data-hot':hot || undefined }, entries.filter(item => item.count).map(({kind, ratio}) => h('span', { key:kind, 'data-active':hot === kind || undefined, style:{ flexGrow:ratio, '--ems-mineral':`var(--em-kind-${kind})` } }))),
          h('div', { className:'ems-kind-grid', 'aria-label':t('kind 分布') }, entries.map(({kind, ratio, count}) => h('button', {
            key:kind, type:'button', className:'ems-tile ems-kind', style:{ '--ems-mineral':`var(--em-kind-${kind})` },
            onMouseEnter:() => setHot(kind), onMouseLeave:() => setHot(null), onFocus:() => setHot(kind), onBlur:() => setHot(null), onClick:() => { setHot(null); jump({kind:KIND_NAMES[kind]}) },
          }, h('span', { className:'ems-kind-name' }, h('i', { 'aria-hidden':true }), t(KIND_NAMES[kind])), h('strong', null, stats ? number(count, locale) : '—'), h('small', null, stats ? new Intl.NumberFormat(locale, { style:'percent', maximumFractionDigits:1 }).format(ratio) : '—')))))
      }
      function editError(error, t) {
        const text = String(error?.message || error)
        return error?.status === 409 || /\b409\b|\bconflict\b/i.test(text)
          ? t('文件已被其他操作修改，保存未覆盖。请复制当前输入，关闭后刷新档案并重新编辑。')
          : `${t('保存失败')}：${text}`
      }
      function NoteDetail({ note, original, fileTime, api, t, saved, editState, close, remove }) {
        const [editing, setEditing] = useState(false)
        const [draft, setDraft] = useState(note.text.replace(/\r\n|\r/g, '\n'))
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        useEffect(() => { editState({ dirty:editing && draft !== note.text.replace(/\r\n|\r/g, '\n'), busy }) }, [editing, draft, busy, note, editState])
        const save = async () => {
          setError('')
          editState({ dirty:true, busy:true })
          setBusy(true)
          try {
            const text = replacePreference(original, note, draft)
            if (text === original) { setEditing(false); return }
            await api('mem/front/preferences', { text, expected:original })
            saved()
          } catch (error) { setError(editError(error, t)) }
          finally { setBusy(false) }
        }
        return h(React.Fragment, null,
          fileTime ? dim(fileTime) : null,
          editing ? h('div', { className:'ems-edit' },
            h('label', null, t('Markdown 正文'), h('textarea', { value:draft, onChange:e => setDraft(e.target.value), disabled:busy, rows:8, spellCheck:false })),
            dim(t('偏好修改不涉及向量。')),
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            h('div', { className:'ems-edit-actions' },
              button(t('取消'), { disabled:busy, onClick:close }),
              button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, onClick:save })))
            : h(React.Fragment, null, h('div', { className:'ems-document' }, note.text),
              h('div', { className:'ems-edit-actions' },
                button(t('删除'), { className:'ems-button ems-pref-danger', onClick:remove }),
                button(t('编辑'), { onClick:() => setEditing(true) }))),
          dim(t('此文件未设置逐条确认时间或事件溯源。')))
      }
      function AddPreference({ api, t, original, anchor, category, close, done }) {
        const [draft, setDraft] = useState('')
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        const save = async () => {
          const line = draft.trim()
          if (!line || /[\r\n]/.test(line)) { setError(t('每条偏好需为一行非空文本。')); return }
          setError('')
          setBusy(true)
          try {
            await api('mem/front/preferences', { text:insertPreference(original, anchor, line), expected:original })
            done()
          } catch (error) { setError(editError(error, t)) }
          finally { setBusy(false) }
        }
        return h('div', { className:'ems-edit ems-add' },
          h('label', null, t('常驻偏好'), h('textarea', {
            value:draft, onChange:e => setDraft(e.target.value), disabled:busy, rows:4, spellCheck:false, placeholder:t('一条一行'),
          })),
          category === null ? null : dim(`${t('新增到')} · ${category || t('未分类')}`),
          dim(t('偏好修改不涉及向量。')),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('取消'), { disabled:busy, onClick:close }),
            button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, onClick:save })))
      }
      function RemovePreference({ api, t, original, notes, close, done }) {
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        const remove = async dismiss => {
          if (busy) return
          setError('')
          setBusy(true)
          try {
            const text = [...notes].sort((a, b) => b.start - a.start)
              .reduce((source, note) => removePreference(source, note), original)
            await api('mem/front/preferences', { text, expected:original })
            dismiss(done)
          } catch (error) { setError(editError(error, t)) }
          finally { setBusy(false) }
        }
        return h(Dialog, { title:t('删除常驻偏好'), eyebrow:'01 / PREFERENCES', center:true,
          closeLabel:t('关闭'), close:() => { if (!busy) close() }, busy }, dismiss => h(React.Fragment, null,
          h('p', null, t(notes.length === 1 ? '删除这条常驻偏好？' : '删除选中的常驻偏好？')),
          h('div', { className:'ems-document' }, notes.map(note => note.text).join('\n\n')),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('取消'), { disabled:busy, onClick:() => dismiss() }),
            button(t('删除'), { className:'ems-button strong', disabled:busy, onClick:() => remove(dismiss) }))))
      }
      function ProjectDetail({ project:p, api, t, locale, jump, saved, editState, close }) {
        const [editing, setEditing] = useState(false)
        const originalSummary = p.summary
        const originalContext = typeof p.context === 'string' ? p.context : ''
        const [summary, setSummary] = useState(String(originalSummary ?? '').replace(/\r\n|\r/g, '\n'))
        const [context, setContext] = useState(originalContext.replace(/\r\n|\r/g, '\n'))
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        useEffect(() => { editState({ dirty:editing && (summary !== String(originalSummary ?? '').replace(/\r\n|\r/g, '\n') || context !== originalContext.replace(/\r\n|\r/g, '\n')), busy }) }, [editing, summary, context, busy, originalSummary, originalContext, editState])
        const restoreNewlines = (value, previous) => value.replace(/\r\n|\r|\n/g, previous.match(/\r\n|\r|\n/)?.[0] || '\n')
        const save = async () => {
          setError('')
          const body = { project:p.name }
          // A pre-existing multi-line summary stays untouched when editing context alone.
          if (summary !== String(originalSummary ?? '').replace(/\r\n|\r/g, '\n')) {
            const nonempty = summary.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean)
            if (nonempty.length !== 1 || [...nonempty[0]].length > 240) {
              setError(t('简介必须是一行非空文本，最多 240 个字符。')); return
            }
            body.summary = restoreNewlines(summary, originalSummary)
            body.expected_summary = originalSummary
          }
          if (context !== originalContext.replace(/\r\n|\r/g, '\n')) {
            body.context = restoreNewlines(context, originalContext)
            body.expected_context = originalContext
          }
          if (!('summary' in body) && !('context' in body)) { setEditing(false); return }
          editState({ dirty:true, busy:true })
          setBusy(true)
          try {
            const result = await api('mem/front/project', body)
            let message = t('已保存')
            if ('summary' in body) {
              const vector = result?.vector
              const key = vector?.state === 'warm' ? '已保存，简介向量已更新。'
                : vector?.state === 'failed' ? '已保存，但简介向量重算失败；后续项目匹配时将按需重试。'
                  : vector?.state === 'skipped' ? '已保存，但简介向量未重算；后续项目匹配时将按需尝试。'
                    : '已保存，但服务未确认简介向量是否更新。'
              message = t(key) + (vector?.reason ? ` ${vector.reason}` : '')
            }
            saved(message)
          } catch (error) { setError(editError(error, t)) }
          finally { setBusy(false) }
        }
        return h(React.Fragment, null,
          h('div', { className:'ems-chips' }, dim(`${t('创建时间')} · ${guardDate(p.created_ts, locale)}`), dim(`${t('最近活跃')} · ${guardDate(p.last, locale)}`), dim(`${number(p.events, locale)} ${t('事件')}`), dim(t(p.status === 'active' ? '活跃' : p.status === 'archived' ? '归档' : p.status))),
          editing ? h('div', { className:'ems-edit' },
            h('label', null, t('项目简介'), h('textarea', { value:summary, onChange:e => setSummary(e.target.value), disabled:busy, rows:3, spellCheck:false })),
            h('label', null, t('项目基本信息'), h('textarea', { value:context, onChange:e => setContext(e.target.value), disabled:busy, rows:12, spellCheck:false })),
            dim(t('偏好与项目基本信息不涉及向量；保存简介后会重算简介向量，不重算事件向量。')),
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            h('div', { className:'ems-edit-actions' },
              button(t('取消'), { disabled:busy, onClick:close }),
              button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, onClick:save })))
            : h(React.Fragment, null,
              h('h3', null, t('项目简介')), h('div', { className:'ems-document' }, p.summary || p.description || t('暂无项目简介')),
              h('h3', null, t('项目基本信息')), h('div', { className:'ems-document' }, p.intro || t('暂无项目基本信息')),
              typeof originalSummary === 'string' && typeof p.context === 'string' ? button(t('编辑'), { onClick:() => setEditing(true) }) : dim(t('当前服务未提供项目原文快照，不能安全编辑。')),
              dim(t('档案计入次要归属；星图按主项目显示星体。')),
              button(t('在星图中探索 →'), { className:'ems-button strong', onClick:() => jump({ project:{ id:p.id, name:p.name } }) })))
      }
      function Archive({ api, t, locale, version, jump }) {
        const archive = useResource(api, 'mem/archive', version)
        const stats = useResource(api, 'stats', version, 5000)
        const [layer, setLayer] = useState('preferences')
        const [category, setCategory] = useState(null)
        const [detail, setDetail] = useState(null)
        const detailRef = useRef(detail)
        detailRef.current = detail
        const [adding, setAdding] = useState(false)
        const [selection, setSelection] = useState(null)
        const [removing, setRemoving] = useState(null)
        const [savedMessage, setSavedMessage] = useState('')
        const [editor, setEditor] = useState({ dirty:false, busy:false })
        const [confirmClose, setConfirmClose] = useState(false)
        const editorRef = useRef(editor)
        const editState = useCallback(value => { editorRef.current = value; setEditor(value) }, [])
        const resetEditor = () => { editState({ dirty:false, busy:false }); setConfirmClose(false) }
        const close = () => {
          if (editorRef.current.busy) return
          if (editorRef.current.dirty) { setConfirmClose(true); return }
          resetEditor(); setDetail(null)
        }
        const saved = (snapshot, message) => {
          if (detailRef.current === snapshot) {
            setDetail(null); resetEditor(); setSavedMessage(message || t('已保存'))
          }
          archive.reload()
        }
        const completed = message => {
          setAdding(false); setRemoving(null); setSelection(null); setDetail(null)
          setSavedMessage(message || t('已保存')); archive.reload()
        }
        const data = archive.data
        const projects = data?.projects || []
        const max = Math.max(1, ...projects.map(p => p.events || 0))
        const preferences = data?.preferences
        const notes = useMemo(() => preferenceNotes(preferences?.text), [preferences?.text])
        const cats = [...new Set(notes.map(note => note.category))]
        const visibleNotes = notes.filter(note => category === null || !cats.includes(category) || note.category === category)
        const original = preferences?.text ?? ''
        const selecting = selection !== null && selection.original === original
        const selected = selecting ? visibleNotes.filter(note => selection.ids.includes(note.id)) : []
        const toggleNote = id => setSelection(current => current?.original === original
          ? { original, ids:current.ids.includes(id) ? current.ids.filter(key => key !== id) : [...current.ids, id] }
          : current)
        const fileTime = preferences?.updated_ts == null ? '' : `${t('档案文件更新时间')} · ${guardDate(preferences.updated_ts, locale)}`
        const characters = typeof preferences?.text === 'string'
          ? Array.from(preferences.text.replace(/\r\n|\r/g, '\n').trim()).length : null
        const p = detail?.project
        return h(React.Fragment, null, h('div', { className:'ems-scroll' }, h('div', { className:'ems-bento ems-archive' },
          h(ErrorLine, { view:archive, t }), h(ErrorLine, { view:stats, t }),
          savedMessage ? h('div', { className:'ems-dim ems-full', role:'status' }, savedMessage) : null,
          h(Card, { label:'01 / PREFERENCES', title:t(layer === 'preferences' ? '常驻用户偏好与画像' : '会话活动'), className:'ems-preferences',
            action:h(Segments, { label:t('会话记录'), entries:[['preferences',t('常驻偏好')],['sessions',t('会话活动')]], value:layer,
              change:value => { setSelection(null); setLayer(value) } }) },
            layer === 'preferences' ? h(React.Fragment, null,
              fileTime ? dim(fileTime, { className:'ems-dim ems-mono' }) : null,
              h('div', { className:'ems-pref-tools' },
                characters == null ? null : dim(`${t('字符')} ${number(characters, locale)}`, { className:'ems-dim ems-mono' }),
                category === null ? null : dim(`${t('当前分区')} · ${category || t('未分类')}`),
                selecting ? dim(t('勾选要删除的偏好')) : null,
                h('div', { className:'ems-pref-actions' }, selecting ? [
                  button(t('取消'), { key:'cancel', onClick:() => setSelection(null) }),
                  button(`${t('确认删除')}${selected.length ? ` · ${number(selected.length, locale)}` : ''}`, {
                    key:'confirm', 'aria-label':t('确认删除'), className:'ems-button strong', disabled:!selected.length,
                    onClick:() => setRemoving({ notes:selected, original }),
                  }),
                ] : [
                  button(t('删除'), { key:'delete', className:'ems-button ems-pref-danger', disabled:!preferences?.configured || !visibleNotes.length,
                    onClick:() => { setSavedMessage(''); setSelection({ original, ids:[] }) } }),
                  button(t('新增'), { key:'add', className:'ems-button strong', disabled:!preferences?.configured,
                    onClick:() => { setSelection(null); setSavedMessage(''); setAdding(true) } }),
                ])),
              cats.length > 1 ? h('div', { className:'ems-chips' }, [null,...cats].map(key => button(key === null ? t('全部') : key || t('未分类'), { key:key ?? '__all', 'aria-pressed':key === category,
                onClick:() => { if (key !== category && selecting) setSelection({ original, ids:[] }); setCategory(key) } }))) : null,
              h('div', { className:`ems-note-stack${selecting ? ' ems-pref-selecting' : ''}`, tabIndex:notes.length ? 0 : undefined, 'aria-label':t('常驻偏好') },
                visibleNotes.length ? visibleNotes.map(note => h('div', { className:'ems-pref-row', key:note.id },
                  h('button', {
                    type:'button', className:'ems-tile ems-pref', onClick:() => {
                      if (selecting) { toggleNote(note.id); return }
                      setSavedMessage(''); setDetail({note, original, fileTime})
                    },
                  }, h('small', null, note.category || t('未分类')), h('span', null, note.text)),
                  selecting ? h('input', { type:'checkbox', className:'ems-pref-check', checked:selection.ids.includes(note.id),
                    'aria-label':`${t('勾选要删除的偏好')} · ${note.text.slice(0, 60)}`, onChange:() => toggleNote(note.id) }) : null))
                  : dim(data ? t(preferences?.configured ? '暂无可读取的常驻偏好。' : '未配置前置记忆目录。') : archive.error ? '—' : t('载入中'))))
              : h(React.Fragment, null, dim(t('按事件聚合的会话时间范围，并非会话摘要。')),
                h('div', { className:'ems-note-stack', tabIndex:data?.sessions?.length ? 0 : undefined, 'aria-label':t('会话记录') }, data?.sessions?.length ? data.sessions.map(session => h('div', { className:'ems-session', key:session.id },
                  h('strong', { title:session.id }, session.id), h('span', null, `${number(session.count, locale)} ${t('事件')}`), dim(`${guardDate(session.first, locale)} → ${guardDate(session.last, locale)}`))) : dim(t('暂无会话活动'))))),
          h(Card, { label:'02 / PROJECTS', title:t('项目档案'), nth:1, className:'ems-projects', action:button(t('刷新'), { onClick:archive.reload }) },
            projects.length ? h('div', { className:'ems-project-grid' }, projects.map(project => h('button', {
              key:project.id, className:'ems-tile ems-project', type:'button', style:{ '--ems-heat':Math.sqrt(project.events / max || 0) }, onClick:() => { setSavedMessage(''); setDetail({project}) },
            }, h('span', { className:'ems-project-title' }, h('strong', null, project.name), h('b', { title:t('事件') }, number(project.events, locale))),
              dim(project.description || t('暂无项目简介')), h('small', { title:`${t('最近活跃')} · ${guardDate(project.last, locale)}` }, guardDate(project.created_ts, locale, false), ' · ', relative(project.last, locale, t)))))
              : dim(data ? t('暂无项目') : archive.error ? '—' : t('载入中'))),
          h(Pulse, { stats:stats.data, t, locale, jump }))),
          detail && !removing ? h(Dialog, { title:p ? p.name : detail.note.category || t('常驻偏好'), eyebrow:p ? '02 / PROJECTS' : '01 / PREFERENCES', closeLabel:t('关闭'), close, busy:editor.busy }, dismiss =>
            p ? h(ProjectDetail, { project:p, api, t, locale, editState, close:dismiss, saved:message => dismiss(() => saved(detail, message)), jump:target => dismiss(() => { setDetail(null); jump(target) }) })
              : h(NoteDetail, { note:detail.note, original:detail.original, fileTime:detail.fileTime, api, t, editState, close:dismiss, saved:() => dismiss(() => saved(detail)),
                remove:() => setRemoving({ notes:[detail.note], original:detail.original }) })) : null,
          adding && preferences ? h(Dialog, { title:t('新增常驻偏好'), eyebrow:'01 / PREFERENCES', center:true, closeLabel:t('关闭'), close:() => setAdding(false) }, dismiss =>
            h(AddPreference, {
              api, t, original:preferences.text ?? '', category,
              anchor:category === null ? null : [...notes].reverse().find(note => note.category === category) || null,
              close:() => dismiss(), done:() => dismiss(() => completed()),
            })) : null,
          removing ? h(RemovePreference, { api, t, ...removing, close:() => setRemoving(null), done:() => completed() }) : null,
          confirmClose ? h(Dialog, { title:t('有未保存的修改，确定放弃吗？'), closeLabel:t('关闭'), center:true, close:() => setConfirmClose(false) }, dismiss =>
            h('div', { className:'ems-edit-actions' }, button(t('取消'), { onClick:() => dismiss() }), button(t('放弃修改'), { className:'ems-button strong', onClick:() => dismiss(() => { resetEditor(); setDetail(null) }) }))) : null)
      }
      function Logs({ api, locale, t }) {
        const view = useResource(api, 'logs', '', 3000)
        const [level, setLevel] = useState('')
        const [query, setQuery] = useState('')
        const [follow, setFollow] = useState(true)
        const area = useRef(null)
        const needle = query.trim().toLocaleLowerCase()
        const logs = view.data?.logs || []
        const filtered = logs.filter(row => (!level || row.level === level) && (!needle || `${row.level} ${row.name} ${row.message}`.toLocaleLowerCase().includes(needle)))
        useEffect(() => { if (follow && area.current) area.current.scrollTop = area.current.scrollHeight }, [view.data, level, query, follow])
        return h(Card, { label:'04 / TERMINAL', title:t('本进程日志'), className:'ems-terminal' },
          h(ErrorLine, { view, t }),
          h('div', { className:'ems-terminal-tools' }, h('div', { className:'ems-chips', role:'group', 'aria-label':t('日志级别') }, ['',...LOG_LEVELS].map(name => button(name || t('全部'), { key:name, 'aria-pressed':level === name, onClick:() => setLevel(name) }))),
            h('input', { type:'search', value:query, onChange:e => setQuery(e.target.value), placeholder:t('搜索日志'), 'aria-label':t('搜索日志') }),
            button(t('跟随最新'), { 'aria-pressed':follow, onClick:() => setFollow(!follow) }), button(t('刷新'), { onClick:view.reload })),
          h('div', { className:'ems-terminal-screen', ref:area, tabIndex:0, 'aria-label':t('实时日志') }, filtered.length ? filtered.map((row, index) => h('div', { key:`${row.ts}:${index}`, 'data-level':row.level },
            h('time', null, guardDate(row.ts, locale)), h('b', null, row.level), h('span', null, `${row.name || ''}  ${row.message || ''}`)))
            : dim(t(!view.data && !view.error ? '载入中' : logs.length ? '没有匹配的日志' : '暂无日志'))))
      }
      const BUDGETS = [
        ['user_preferences_chars', '常驻偏好字符上限', '字符', 1, 3000],
        ['budget_tokens', '召回预算', '估算 token', 100, 600],
        ['skeleton_budget', '骨架预算', '估算 token', 100, 850],
        ['project_context_chars', '项目基本信息字符上限', '字符', 1, 4000],
      ]
      function BudgetCard({ api, t, locale, version, notify }) {
        const config = useResource(api, 'config', version)
        const recall = config.data?.effective?.recall || {}
        const [edits, setEdits] = useState({})
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        const value = (key, fallback) => key in edits ? edits[key] : (recall[key] ?? fallback)
        const dirty = Object.keys(edits).length > 0
        const save = async () => {
          setError('')
          const patch = {}
          for (const [key, , , min, fallback] of BUDGETS) {
            const raw = String(value(key, fallback)).trim()
            const num = Number(raw)
            if (!raw || !Number.isInteger(num) || num < min) {
              setError(t(min >= 100 ? '预算必须是 ≥100 的整数。' : '预算必须是 ≥1 的整数。')); return
            }
            if (num !== Number(recall[key] ?? fallback)) patch[key] = num
          }
          if (!Object.keys(patch).length) { setEdits({}); return }
          setBusy(true)
          try {
            const result = await api('config', { recall:patch })
            const applied = result?.effective?.recall
            const missed = applied && typeof applied === 'object'
              ? Object.keys(patch).filter(key => Number(applied[key]) !== patch[key]) : []
            setEdits({})
            config.reload()
            if (missed.length) {
              const detail = missed.map(key => `${key}=${applied[key] ?? '—'}`).join(', ')
              setError(`${t('已保存，但宿主覆盖了这些预算：')} ${detail}`)
              notify(`${t('已保存，但宿主覆盖了这些预算：')} ${detail}`, 'err')
            } else notify(t('已保存'))
          } catch (error) { setError(`${t('保存失败')}：${String(error.message || error)}`) }
          finally { setBusy(false) }
        }
        return h(Card, { label:'04 / BUDGET', title:t('记忆预算'), nth:3, className:'ems-budget ems-full',
          action:h('div', { className:'ems-chips' }, dim(dirty ? t('有未保存的预算改动') : t('预算与生效值一致'))) },
          h(ErrorLine, { view:config, t }),
          dim(t('只保存修改过的预算。')),
          h('div', { className:'ems-budget-grid' }, BUDGETS.map(([key, label, unit, min, fallback]) => h('label', { key, className:'ems-budget-field' },
            h('span', null, t(label)),
            h('input', { type:'number', min, step:1, inputMode:'numeric', 'data-budget':key, value:value(key, fallback), disabled:busy,
              onChange:e => setEdits(previous => ({ ...previous, [key]:e.target.value })),
              onInput:e => setEdits(previous => ({ ...previous, [key]:e.target.value })) }),
            dim(`${t(unit)}${recall[key] === undefined ? ` · ${t('默认值')}` : ''}`)))),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('保存预算'), { className:'ems-button strong', disabled:busy || !dirty || !config.data || config.data.writable === false, onClick:save })))
      }
      function Engine({ api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, openFirst, requestView }) {
        const [sub, setSub] = useState('control')
        const [drawer, setDrawer] = useState(openFirst || null)
        useEffect(() => { if (requestView) { setSub('control'); setDrawer(requestView.id ? requestView : null) } }, [requestView])
        return h('div', { className:`ems-engine${sub === 'logs' ? ' logs' : ''}` },
          h('div', { className:'ems-engine-switch' }, h(Segments, { entries:[['control',t('运行控制')],['logs',t('实时日志')]], value:sub, change:setSub, label:t('引擎') })),
          sub === 'logs' ? h(Logs, { api, locale, t }) : h(EngineControls, { api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, drawer, setDrawer }))
      }
      function EngineControls({ api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, drawer, setDrawer }) {
        const stats = useResource(api, 'stats', version, 5000)
        const hardware = useResource(api, 'models', version)
        const [busy, setBusy] = useState(false)
        const packs = status?.backends || []
        const runs = status?.runs || []
        const live = status?.live, schedule = status?.schedule
        const last = [...runs].reverse().find(run => run.backend)
        const active = live?.backend || last?.backend
        const failures = stats.data?.failures
        const act = async (name, text) => {
          setBusy(true)
          try { await api(name, {}); notify(t(text)); stats.reload() }
          catch (error) { notify(String(error.message || error), 'err') }
          finally { setBusy(false) }
        }
        const brick = (id, type, title, desc, on, extra = {}) => h('button', { key:id, type:'button', className:'ems-tile ems-brick', 'data-on':on || undefined, onClick:() => setDrawer({ id, title, ...extra }) },
          h('small', null, type, statusDot(on)), h('strong', null, title), dim(desc))
        return h(React.Fragment, null, h('div', { className:'ems-scroll' }, h('div', { className:'ems-bento ems-engine-grid' },
          h(Card, { label:'01 / SCHEDULER', title:t('调度脉冲'), className:'ems-runtime', action:button(t('配置与历史重算'), { onClick:() => setDrawer({id:'schedule',title:t('配置与历史重算')}) }) },
            h('div', { className:'ems-engine-state' }, statusDot(Boolean(status) && !status.paused, Boolean(live)), t(!status ? '未连接' : status.paused ? '已暂停' : status.busy ? '运行中' : '空闲'), active ? h('code', null, active) : null, active ? dim(t(live ? '当前轮' : '上次使用')) : null),
            h('div', { className:'ems-metrics' },
              h('div', null, h('strong', null, number(status?.cursor?.events, locale)), dim(t('待判事件'))),
              h('div', null, h('strong', null, live ? typeof live.pairs_planned === 'number' ? number(Math.max(0, live.pairs_planned - (live.pairs || 0)), locale) : '…' : '—'), dim(t('待判对数'))),
              h('div', null, h('strong', null, schedule?.mode ? t(SCHEDULE_NAMES[schedule.mode] || schedule.mode) : '—'), dim(`${t('自动调度')}${schedule?.mode === 'interval' ? ` · ${schedule.poll_seconds}s` : ['daily','weekly'].includes(schedule?.mode) ? ` · ${schedule.at}` : ''}`))),
            live ? dim(`${number(live.event_index, locale)}/${number(live.events_total, locale)} ${t('事件')} · ${t('已判')} ${number(live.pairs, locale)} ${t('对')} / ${number(live.edges, locale)} ${t('边')}`, { className:'ems-dim ems-mono' }) : null,
            !queuePending ? button(t(queued ? '已在队列中' : '应用切换并排队重算'), { onClick:queue, disabled:queued || !health }) : null),
          h(Card, { label:'02 / HARDWARE', title:t('硬件控制舱'), className:'ems-hardware', nth:1 },
            h(ErrorLine, { view:hardware, t }), h('div', { className:'ems-hardware-grid' },
              brick('connection','LINK', t('服务连接'), t(health ? '已配置' : '未连接'), Boolean(health)),
              brick('backends','CHAIN', t('后端链路'), `${packs.filter(pack => pack.in_chain).length} / ${packs.length}`, false),
              ...packs.map(pack => brick(`pack:${pack.name}`,'NODE', pack.name, [pack.protocol, pack.model].filter(Boolean).join(' · ') || pack.kind, pack.name === live?.backend || pack.running === true, { pack })),
              brick('models','RUNTIME', t('模型与运行时'), hardware.data?.llama?.build || 'llama.cpp / GGUF', Boolean(hardware.data?.llama?.build)),
              ...(hardware.data?.models || []).map(model => brick(`asset:${model.repo}/${model.file}`,'GGUF', model.file, model.repo, packs.some(pack => pack.in_chain && pack.weights && pack.weights.replace(/\\/g, '/').endsWith(`/${model.file}`)), { model })))),
          h(Card, { label:'03 / ACTIVITY', title:t('最近几轮 pass'), className:'ems-activity', nth:2 }, runs.length ? h('ol', null, [...runs].reverse().map((run, index) => h('li', { key:`${run.ts}:${index}` },
            statusDot(!run.skipped), h('time', null, guardDate(run.ts, locale)), dim(run.skipped || t('完成')), h('span', { className:'ems-pass-pairs' }, `${number(run.pairs, locale)} ${t('对')}`), h('span', { 'aria-hidden':true }, '→'), h('span', { className:'ems-pass-edges' }, `${number(run.edges, locale)} ${t('边')}`), h('code', null, run.backend || '—')))) : dim(t('暂无运行记录'))),
          h(BudgetCard, { api, t, locale, version, notify }),
          failures?.count ? h(Card, { label:'05 / EXTRACTION', title:`${t('回合记忆抽取失败')} · ${failures.count}`, nth:4, className:'ems-full', action:button(t('清除'), { disabled:busy, onClick:() => act('notices/clear', '清除') }) },
            dim(t('这些回合未写入记忆。修好抽取模型后可以清除记录。')), h('ol', { className:'ems-issues' }, (failures.last || []).map((row, i) => h('li', { key:i }, h('time', null, guardDate(row.ts, locale)), ' · ', t(row.reason === 'unparsable' ? '输出无法解析' : '调用失败'), ' · ', row.detail, ' · ', row.session)))) : null)),
          drawer ? h(Dialog, { title:drawer.title, eyebrow:'ENGINE / CONTROL', wide:true, closeLabel:t('关闭'), close:() => { setDrawer(null); hardware.reload() } },
            renderControl(drawer), drawer.id === 'schedule' ? h('div', { className:'ems-history' }, h('div', null, button(t('清空连边并重跑'), { 'aria-expanded':drawer.confirm || false, disabled:busy || !health, onClick:() => setDrawer({ ...drawer, confirm:true }) })),
              drawer.confirm ? h('div', { className:'ems-error' }, t('确认清空全部边和判过的对？删除后不可恢复。'), button(t('返回'), { onClick:() => setDrawer({ ...drawer, confirm:false }) }), button(t('清空连边并重跑'), { disabled:busy, onClick:async () => { await act('edges/clear', '连边数据已清空，游标已归零。'); setDrawer({ ...drawer, confirm:false }) } })) : null) : null) : null)
      }
      const specularTargets = '.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project'
      function useProjectionPointer() {
        const root = useRef(null)
        const state = useRef({ frame:null, lit:[], x:0, y:0, target:null, stage:null, view:null })
        const clear = () => {
          const pending = state.current
          if (pending.frame !== null) pending.view?.cancelAnimationFrame(pending.frame)
          pending.frame = null
          pending.lit.forEach(node => node.removeAttribute('data-specular'))
          pending.lit = []
          pending.stage?.removeAttribute('data-pointer')
          pending.stage = null; pending.target = null; pending.view = null
        }
        useEffect(() => clear, [])
        const move = event => {
          const stage = root.current, pending = state.current
          if (!stage) return
          pending.x = event.clientX; pending.y = event.clientY; pending.target = event.target
          pending.stage = stage; pending.view = stage.ownerDocument.defaultView
          if (pending.frame !== null) return
          pending.frame = pending.view.requestAnimationFrame(() => {
            pending.frame = null
            if (!root.current) return
            const box = stage.getBoundingClientRect()
            stage.style.setProperty('--mx', `${pending.x - box.left}px`)
            stage.style.setProperty('--my', `${pending.y - box.top}px`)
            stage.setAttribute('data-pointer', '')
            const lit = []
            let node = pending.target?.closest?.(specularTargets)
            while (node && stage.contains(node)) { lit.push(node); node = node.parentElement?.closest(specularTargets) }
            pending.lit.filter(node => !lit.includes(node)).forEach(node => node.removeAttribute('data-specular'))
            for (const item of lit) {
              const rect = item.getBoundingClientRect()
              const scaleX = rect.width ? (item.offsetWidth || rect.width) / rect.width : 1
              const scaleY = rect.height ? (item.offsetHeight || rect.height) / rect.height : 1
              item.style.setProperty('--ems-local-x', `${(pending.x - rect.left) * scaleX}px`)
              item.style.setProperty('--ems-local-y', `${(pending.y - rect.top) * scaleY}px`)
              item.setAttribute('data-specular', '')
            }
            pending.lit = lit
          })
        }
        return { root, move, clear }
      }
      function Onboarding({ step, setStep, close, openModels, connected, host, t }) {
        const panel = useRef(null)
        const closeRef = useRef(close)
        closeRef.current = close
        const action = (id, label, onClick, props) => button(t(label), { key:id, 'data-ems-onboarding-action':id, onClick, ...props })
        const move = delta => setStep(n => Math.max(1, Math.min(TOUR.length, n + delta)))
        useEffect(() => {
          const node = panel.current
          if (!node) return undefined
          const doc = node.ownerDocument
          const previous = doc.activeElement
          node.focus()
          const keys = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(); return }
            if (!event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
              event.preventDefault(); event.stopPropagation(); move(event.key === 'ArrowLeft' ? -1 : 1); return
            }
            if (event.key !== 'Tab') return
            const buttons = node.querySelectorAll('button:not(:disabled)')
            const first = buttons[0], last = buttons[buttons.length - 1]
            const active = doc.activeElement
            if (active === node || !node.contains(active) || active === (event.shiftKey ? first : last)) {
              event.preventDefault()
              const target = event.shiftKey ? last : first
              target?.focus()
            }
          }
          doc.addEventListener('keydown', keys, true)
          return () => {
            doc.removeEventListener('keydown', keys, true)
            if (previous?.isConnected && previous !== doc.body) previous.focus()
          }
        }, [])
        useEffect(() => {
          const node = panel.current
          if (!node) return
          const body = node.querySelector('.ems-onboarding-body')
          if (body) body.scrollTop = 0
          const active = node.ownerDocument.activeElement
          if (!node.contains(active) || active.disabled) {
            const primary = node.querySelector('[data-ems-onboarding-action="finish"], [data-ems-onboarding-action="next"]')
            ;(primary || node).focus()
          }
        }, [step])
        const [title, lead, rows] = TOUR[step - 1]
        const last = step === TOUR.length
        return h('div', { className:'ems-veil center ems-onboarding-backdrop', 'data-ems-onboarding-backdrop':'',
          onClick:event => { if (event.target === event.currentTarget) close() } },
          h('section', { ref:panel, className:'ems-card ems-onboarding-dialog', role:'dialog', 'aria-modal':true, 'aria-label':t('eventmem 使用指南'), tabIndex:-1 },
            h('header', null,
              h('div', { className:'ems-onboarding-top' },
                h('span', { className:'ems-mono ems-dim' }, `0${step} / 0${TOUR.length}`),
                h('div', { className:'ems-onboarding-dots', role:'group', 'aria-label':t('引导步骤') }, TOUR.map(([label], i) => {
                  const n = i + 1
                  return button(n, { key:n, 'data-ems-onboarding-step':String(n), 'aria-current':step === n ? 'step' : undefined,
                    'aria-label':t('第 {step} 步：{title}').replace('{step}', n).replace('{title}', t(label)), onClick:() => setStep(n) })
                })),
                button('×', { 'aria-label':t('关闭'), 'data-ems-onboarding-action':'close', onClick:close })),
              h('h2', { 'aria-live':'polite', 'aria-atomic':true }, t(title)), dim(t(lead))),
            h('div', { className:'ems-onboarding-body', 'data-onboarding-step':step }, rows.map(([label, description], i) =>
              h('div', { key:label, className:'ems-onboarding-item' }, step === 3 ? h('kbd', null, t(label)) : h('span', { className:'ems-mono ems-dim', 'aria-hidden':true }, `0${i + 1}`),
                h('div', null, step !== 3 ? h('strong', null, t(label)) : null, dim(t(step === 4 && host === 'dsh' ? DSH_MODEL_GUIDE[i] : description)))))),
            h('footer', { className:'ems-onboarding-actions' },
              action('skip', '跳过引导', close),
              h('div', null, action('prev', '上一步', () => move(-1), { disabled:step === 1 }),
                last ? [action('engine', '去引擎页配模型', openModels, { title:connected ? undefined : t('如服务未连接，先打开服务连接再配置模型。') }), action('finish', '开始使用', close, { className:'ems-button strong' })]
                  : action('next', '下一步', () => move(1), { className:'ems-button strong' })))))
      }
      function ConsoleSpaces({ api, t:translate, language, host, mode, cycleTheme, health, offline, status, restart, restartPending, restartState, notify, renderControl, renderGraph, setupNeeded, configVersion, onboardingReady = false }) {
        const locale = (language ? /^en/i.test(language) : translate('档案') === EN.档案) ? 'en' : 'zh-CN'
        const t = key => locale === 'en' ? EN[key] || translate(key) : translate(key)
        const [space, setSpace] = useState('archive')
        const [graphSeen, setGraphSeen] = useState(false)
        const [transition, setTransition] = useState(null)
        const projection = useProjectionPointer()
        const [intent, setIntent] = useState(null)
        const [requested, setRequested] = useState(null)
        const [popped, setPopped] = useState(false)
        const [confirmRestart, setConfirmRestart] = useState(false)
        const [applied, setApplied] = useState(0)
        const [queueBusy, setQueueBusy] = useState(false)
        const [tourStep, setTourStep] = useState(0)
        const tourHandled = useRef(false)
        const autoSetup = useRef(false)
        const popref = useRef(null)
        const statusButton = useRef(null)
        const navigation = useRef(null)
        const serial = useRef(0)
        const runtime = offline ? null : status
        const queued = Boolean(runtime?.schedule?.forced_run)
        const healthLabel = offline ? t('daemon 不可达') : health ? `ok${health.schema == null ? '' : ` · schema ${health.schema}`}` : t('连接中…')
        const queuePending = configVersion > applied
        useEffect(() => {
          if (!onboardingReady || confirmRestart || tourHandled.current) return
          tourHandled.current = true
          try { if (window.localStorage.getItem(ONBOARDING_KEY) === 'done') return } catch { /* storage can be disabled */ }
          // After a successful reconnect, leave the automatic Setup drawer before showing the guide.
          if (autoSetup.current) setRequested(current => current?.id === 'connection' ? { id:null } : current)
          setTourStep(1)
        }, [onboardingReady, confirmRestart])
        const openGuide = () => { tourHandled.current = true; setTourStep(1) }
        const closeGuide = () => {
          try { window.localStorage.setItem(ONBOARDING_KEY, 'done') } catch { /* storage can be disabled */ }
          setTourStep(0)
        }
        useEffect(() => {
          if (!setupNeeded || autoSetup.current) return
          autoSetup.current = true
          setSpace('engine')
          setRequested({ id:'connection', title:t('服务连接') })
        }, [setupNeeded])
        useEffect(() => {
          if (!popped) return undefined
          const outside = event => { if (!popref.current?.contains(event.target)) setPopped(false) }
          const keys = event => { if (event.key === 'Escape') { setPopped(false); statusButton.current?.focus() } }
          document.addEventListener('pointerdown', outside)
          document.addEventListener('keydown', keys)
          return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keys) }
        }, [popped])
        const choose = key => {
          if (key !== space) {
            const view = projection.root.current?.ownerDocument.defaultView
            const reduced = view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
            const order = ['archive', 'graph', 'engine']
            setTransition(reduced ? null : { from:space, to:key, direction:order.indexOf(key) > order.indexOf(space) ? 1 : -1 })
            setSpace(key)
          }
          if (key === 'graph') setGraphSeen(true)
          if (key !== 'engine') setRequested(null)
        }
        const configureFromGuide = () => {
          closeGuide()
          choose('engine')
          setRequested(onboardingReady ? { id:'models', title:t('模型与运行时') } : { id:'connection', title:t('服务连接') })
        }
        const finishMotion = (key, event) => {
          // In archive/engine the scroll surfaces, not the dialog ancestor, animate.
          if (event.target.closest?.('[data-space]') !== event.currentTarget) return
          setTransition(current => {
            if (!current) return current
            if (event.animationName === 'ems-space-out' && current.from === key) return current.to ? { ...current, from:null } : null
            if (event.animationName === 'ems-space-in' && current.to === key) return current.from ? { ...current, to:null } : null
            return current
          })
        }
        const pageProps = key => {
          const active = space === key
          const leaving = !active && transition?.from === key
          const motion = leaving ? 'exit' : active && transition?.to === key ? 'enter' : undefined
          const direction = transition?.direction || 1
          return {
            key, id:`ems-page-${key}`, 'data-space':key, 'data-motion':motion, hidden:!active && !leaving,
            'aria-hidden':!active, ref:node => node?.toggleAttribute('inert', !active),
            style:{ '--ems-in-x':`${12 * direction}px`, '--ems-out-x':`${-12 * direction}px` },
            onAnimationEnd:event => finishMotion(key, event),
          }
        }
        const jump = target => {
          navigation.current?.querySelector('[data-segment="graph"]')?.focus()
          setIntent({ ...target, seq:++serial.current }); choose('graph')
        }
        const queue = async () => {
          setQueueBusy(true)
          try { await api('switch', {}); setApplied(configVersion); notify(t('已应用切换：下一轮将按新链路运行。')) }
          catch (error) { notify(String(error.message || error), 'err') }
          finally { setQueueBusy(false) }
        }
        const appearance = t(({ paper:'浅色', obsidian:'暗黑', host:'跟随宿主' })[mode] || '跟随宿主')
        return h('div', { className:'ems-workspace', 'data-host':host, ref:projection.root, onPointerMove:projection.move, onPointerLeave:projection.clear },
          h('header', { className:'ems-command' },
            h('div', { className:'ems-identity', ref:popref }, h('b', { className:'ems-brand' }, 'EVENTMEM'),
              button(h(React.Fragment, null, statusDot(!offline && Boolean(health), !offline && Boolean(health)), h('span', { role:'status' }, healthLabel)), { ref:statusButton, onClick:() => setPopped(!popped), 'aria-expanded':popped, 'aria-label':`${t('服务状态')} · ${healthLabel}` }),
              popped ? h('section', { className:'ems-health-pop', 'aria-label':t('服务状态') }, h('div', { className:'ems-kicker' }, 'SERVICE / STATUS'), h('code', null, health?.db || '—'), dim(`PID · ${health?.pid ?? '—'}`), button(t('重启服务'), { onClick:() => { statusButton.current?.focus(); setPopped(false); setConfirmRestart(true) }, disabled:offline || !health?.instance_id || restartPending })) : null),
            h(Segments, { entries:[['archive',t('档案')],['graph',t('星图')],['engine',t('引擎')]], value:space, change:choose, label:'EVENTMEM', groupRef:navigation, controls:true }),
            h('div', { className:'ems-command-actions' },
              queuePending || queued ? button(t(queued ? '已在队列中' : '应用切换并排队重算'), { className:'ems-button strong ems-queue', disabled:queueBusy || queued || offline, onClick:queue }) : null,
              button(t('指南'), { 'data-ems-onboarding-open':'', onClick:openGuide }),
              button(h(React.Fragment, null, h('span', { 'aria-hidden':true }, mode === 'paper' ? '☀' : mode === 'obsidian' ? '☾' : '◐'), h('span', { className:'ems-theme-label' }, appearance)), { onClick:cycleTheme, title:appearance, 'aria-label':appearance }))),
          restartState ? h('div', { className:'ems-restart', role:'status' }, restartState) : null,
          confirmRestart ? h(Dialog, { title:t('重启服务'), center:true, eyebrow:'SERVICE / RESTART', closeLabel:t('关闭'), close:() => setConfirmRestart(false) }, dismiss => h(React.Fragment, null,
            h('p', null, t('重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。')),
            h('div', { className:'ems-dialog-actions' }, button(t('取消'), { onClick:() => dismiss() }),
              button(t('重启服务'), { className:'ems-button strong', onClick:() => dismiss(() => { setConfirmRestart(false); restart() }) })))) : null,
          tourStep ? h(Onboarding, { step:tourStep, setStep:setTourStep, close:closeGuide, openModels:configureFromGuide, connected:onboardingReady, host, t }) : null,
          h('main', { className:'ems-stage' },
            space === 'archive' || transition?.from === 'archive' ? h('div', { ...pageProps('archive'), className:'ems-space-page' },
              h(Archive, { api, t, locale, version:health?.instance_id, jump })) : null,
            graphSeen ? h('div', { ...pageProps('graph'), className:'ems-space-page ems-atlas' }, renderGraph(intent)) : null,
            space === 'engine' || transition?.from === 'engine' ? h('div', { ...pageProps('engine'), className:'ems-space-page' },
              h(Engine, { api, status:runtime, health:offline ? null : health, t, locale, notify, version:`${health?.instance_id}:${configVersion}`, renderControl, queue, queuePending, queued:queued || queueBusy, requestView:requested })) : null))
      }
      function Select({ label, value, options, onChange, disabled }) {
        const root = useRef(null), toggle = useRef(null), menu = useRef(null)
        const [open, setOpen] = useState(false)
        useEffect(() => {
          if (!open) return undefined
          const doc = root.current.ownerDocument
          const outside = event => { if (!root.current?.contains(event.target)) setOpen(false) }
          doc.addEventListener('pointerdown', outside)
          menu.current?.querySelector('[aria-pressed="true"], button')?.focus()
          return () => doc.removeEventListener('pointerdown', outside)
        }, [open])
        const close = () => { setOpen(false); toggle.current?.focus() }
        const keys = event => {
          if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return }
          if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return
          event.preventDefault()
          if (!open) { setOpen(true); return }
          const nodes = [...(menu.current?.querySelectorAll('button:not(:disabled)') || [])]
          const index = nodes.indexOf(event.target)
          nodes[event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + nodes.length) % nodes.length]?.focus()
        }
        const current = options.find(option => option.value === value)
        return h('div', { ref:root, className:'ems-select', onKeyDown:keys, onBlur:event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) } },
          button(h(React.Fragment, null, current?.label || '—', h('span', { 'aria-hidden':true }, '▾')), { ref:toggle, disabled, 'aria-expanded':open, 'aria-label':label ? `${label}: ${current?.label || '—'}` : undefined, onClick:() => setOpen(!open) }),
          open ? h('div', { ref:menu, className:'ems-select-list', role:'group', 'aria-label':label }, options.map(option => button(option.label, { key:option.value, 'aria-pressed':option.value === value, disabled:option.disabled, onClick:() => { onChange(option.value); close() } }))) : null)
      }
      return { ConsoleSpaces, Dialog, Select }
    }

    module.exports = { createSpaces, preferenceNotes, replacePreference, insertPreference, removePreference, kindShares, translations: EN }
    return module.exports
  })()
  return modules
})()
const { CONSOLE_THEME_CSS, useConsoleTheme } = eventmemTheme['./console']
/* END GENERATED CONSOLE THEME */

const { ConsoleSpaces, Select } = eventmemTheme['./spaces'].createSpaces(React)
const { useCallback, useEffect, useRef, useState } = React
const ID = 'eventmem-gui'
const PAGE = '/eventmem-gui'

/* ------------------------------------------------------------------ i18n
   One dictionary for both UIs, served by the daemon at /api/i18n and keyed by the Chinese
   source string — no build step means no key catalog to keep in sync. `t` degrades to the
   Chinese text, never to a bare key. `fmt` fills `{0}`/`{1}` placeholders.

   LANG/MAP are module-level because module-scope tables (TABS, FIELDS) are read at render
   time; the console assigns them once the fetch lands and re-renders.
*/
let LANG = 'zh'
let MAP = {}
const LOCAL_EN = {
  '外部服务模板': 'External service template',
  '手写 config.yaml': 'Raw config.yaml',
  '模板（template）': 'Template',
  '后端名（name）': 'Backend name',
  '服务地址（base_url）': 'Base URL',
  '模型名（model）': 'Model',
  'API Key 环境变量（可选）': 'API key env var (optional)',
  '创建后自动激活加入链路（auto_activate）': 'Auto-activate into chain after creation (auto_activate)',
  '创建后端': 'Create backend',
  '提交模板参数生成 pack；勾选自动激活会将其加入 decision.backends。': 'Submits template parameters to create the pack; auto-activate appends it to decision.backends.',
  '先起个后端名': 'Enter a backend name first',
  '请填写 base_url': 'Enter a base_url first',
  '已创建 {0} 并加入链路': 'Created {0} and activated in chain',
  '快速配置（Quick Setup）': 'Quick Setup',
  '需要配置': 'Setup needed',
  '已就绪': 'Ready',
  '未就绪': 'Not ready',
  '未知（旧版 daemon）': 'Unknown (older daemon)',
  '当前后端未上报 embedding 状态': 'Current daemon does not report embedding status',
  '未检测到可用的 Qwen3-0.6B ONNX 模型': 'No usable Qwen3-0.6B ONNX model detected',
  'Qwen3-0.6B ONNX 向量模型': 'Qwen3-0.6B ONNX embedding',
  '决策后端（decision）': 'Decision backend',
  '已配置 ({0})': 'Configured ({0})',
  '未配置': 'Not configured',
  '链路：{0}': 'Chain: {0}',
  'decision.backends 为空（当前将回退单端点 {0}）': 'decision.backends is empty (falling back to decision.url: {0})',
  'decision.backends 为空（尚未启用任何决策后端）': 'decision.backends is empty (no decision backend active)',
  '下载镜像（HuggingFace Mirror）': 'Download mirror',
  '自定义镜像 URL': 'Custom mirror URL',
  '自定义镜像地址（endpoint）': 'Custom mirror endpoint',
  '请输入自定义镜像 URL': 'Enter a custom mirror URL',
  '安装体积与行为说明：': 'Size & behavior notes:',
  '向量模型（Qwen3-0.6B ONNX）：约 {0}。': 'Embedding model (Qwen3-0.6B ONNX): ~{0}.',
  '决策模型（Lev）：约 {0}（{1}）；llama.cpp 运行时大小取决于本机平台与硬件加速。': 'Decision model (Lev): ~{0} ({1}); llama.cpp runtime size depends on platform & accelerator.',
  '决策模型（Lev）：大小取决于预设与量化版本；llama.cpp 运行时大小取决于本机平台与硬件加速。': 'Decision model (Lev): size depends on preset and quant; llama.cpp runtime depends on platform.',
  '推荐配置（recommended）：一键安装向量模型 + 运行时 + 决策模型，并默认自动激活加入 decision.backends。': 'Recommended: installs embedding + runtime + decision model, and activates in decision.backends by default.',
  '仅向量模型（embedding_only）：仅安装 Qwen3-0.6B ONNX（约 0.63 GB），适合低配置主机或搭配外部/云端决策服务。': 'Embedding only: installs only Qwen3-0.6B ONNX (~0.63 GB), ideal for lower-spec machines or external/cloud decision services.',
  '请升级 daemon 以启用向量安装与推荐配置。': 'Upgrade the daemon to install embeddings or the recommended bundle.',
  '推荐安装（recommended）': 'Recommended (recommended)',
  '仅安装向量模型（embedding_only）': 'Embedding only (embedding_only)',
  '开始推荐安装（向量模型 + 运行时 + 决策模型）': 'Started recommended install (embedding + runtime + decision)',
  '开始安装 Qwen3-0.6B ONNX 向量模型（约 0.63 GB）': 'Started Qwen3-0.6B ONNX embedding install (~0.63 GB)',
  '极客 / 高级选项（自定义 repo / 量化、llama.cpp URL、独立安装）': 'Geek / Advanced options (custom repo/quant, llama.cpp URL, individual actions)',
  '自定义 llama.cpp URL（留空则按硬件自动匹配）': 'Custom llama.cpp URL (leave empty for hardware auto-match)',
  '装完自动激活加入链路（auto_activate）': 'Auto-activate into chain when done (auto_activate)',
  '覆盖已有 pack（force）': 'Overwrite existing pack (force)',
  '步骤 {0}/{1}': 'Step {0}/{1}',
  '向量模型已就绪：{0}': 'Embedding ready: {0}',
  '向量模型未就绪：{0}': 'Embedding not ready: {0}',
  '还没装 llama.cpp（可用快速配置或下方高级选项按硬件自动选包）': 'llama.cpp not installed yet (use Quick Setup or Advanced below to pick hardware build)',
  '安装任务已开始': 'Install job started',
  'HuggingFace 官方': 'Official HuggingFace',
  'HF-Mirror 国内镜像': 'HF-Mirror',
  'lmstudio · LM Studio 本地服务': 'lmstudio · LM Studio local server',
  'local-judge · 本机独立 Judge 服务': 'local-judge · Local judge service',
  'startlux · StartLux 4B Instant': 'startlux · StartLux 4B Instant',
  'typesafe · TypeSafe Cloud': 'typesafe · TypeSafe Cloud',
  'openai-compatible · OpenAI Decisions 兼容': 'openai-compatible · OpenAI Decisions compatible',
}
const t = (text) => (LANG === 'en' && MAP[text]) || text
const fmt = (text, ...args) => t(text).replace(/\{(\d+)\}/g, (whole, index) => (args[Number(index)] ?? whole))
const lx = (text) => (LANG === 'en' && (MAP[text] || LOCAL_EN[text])) || text
const flx = (text, ...args) => lx(text).replace(/\{(\d+)\}/g, (whole, index) => (args[Number(index)] ?? whole))
const CSS = `
.emg{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--em-text-primary);
  font-family:var(--em-sans);font-size:12.5px;background:var(--em-canvas-bg);container:emg-shell / inline-size}
.emg-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,max-content);align-items:end;
  column-gap:16px;padding:12px 22px 0;border-bottom:1px solid var(--em-border);background:var(--em-canvas-bg)}
.emg-heading{min-width:0;display:grid;gap:3px}
.emg-eyebrow{margin:0;color:var(--em-text-secondary);font:500 10px/1.45 var(--em-mono);letter-spacing:.13em;text-transform:uppercase}
.emg-title{margin:0;color:var(--em-text-primary);font-size:24px;font-weight:500;line-height:1.12;letter-spacing:-.025em}
.emg-title-path{margin:0;color:var(--em-text-secondary);font:11px/1.4 var(--em-mono);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.emg-tabs{grid-column:1/-1;display:flex;gap:14px;min-width:0;overflow-x:auto;scrollbar-width:none;margin-top:4px}
.emg-tab{border:0;border-bottom:1px solid transparent;background:transparent;color:var(--em-text-secondary);font:inherit;
  padding:7px 3px 8px;cursor:pointer;white-space:nowrap;transition:border-color .15s,color .15s}
.emg-tab:hover{color:var(--em-text-primary)}
.emg-tab.on{color:var(--em-text-primary);border-bottom-color:currentColor;font-weight:600}
.emg :is(button,summary):focus-visible,.emg-chipbar:focus-visible{outline:1px solid var(--em-accent);outline-offset:-2px}
.emg-pill,.emg-runtime{display:inline-flex;align-items:center;gap:6px;font:11px/1.35 var(--em-mono);
  padding:3px 8px;border-radius:var(--em-radius-pill);border:1px solid var(--em-border);
  color:var(--em-text-secondary);white-space:nowrap;font-variant-numeric:tabular-nums}
.emg-pill.bad{color:var(--em-danger)}
.emg-head-side{display:flex;min-width:0;flex-direction:column;align-items:flex-end;gap:4px}
.emg-head-row{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:5px;min-width:0}
.emg-head-row > .emg-b,.emg-live > .emg-b{min-height:26px;padding-block:3px;white-space:nowrap}
.emg-head-row .emg-theme{display:inline-flex;align-items:center;gap:5px;padding-inline:7px;flex:none}
.emg-theme svg{display:block;width:14px;height:14px;flex:none}
.emg-restart-status{max-width:290px;text-align:right;color:var(--em-text-secondary);font-size:11px;line-height:1.4;overflow-wrap:anywhere}
@container emg-shell (max-width:600px){
  .emg-head{padding-inline:13px;column-gap:9px}
  .emg-head-row{column-gap:4px}
  .emg-tabs{gap:10px}
}
@container emg-shell (max-width:410px){
  .emg-head{grid-template-columns:minmax(0,1fr);justify-items:start;row-gap:4px}
  .emg-head-side{justify-self:stretch;align-items:flex-start}
  .emg-head-row{justify-content:flex-start}
  .emg-tabs{width:100%;grid-column:1}
}
.emg-modal-backdrop{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;
  padding:24px;background:var(--em-overlay)}
.emg-modal{width:min(420px,100%);box-sizing:border-box;border-radius:var(--em-radius-card);padding:20px 22px;
  background:var(--em-panel);border:1px solid var(--em-border);box-shadow:var(--em-shadow)}
.emg-modal p{margin:0 0 14px;font-size:12.5px;line-height:1.6;white-space:pre-wrap}
.emg-modal .acts{display:flex;justify-content:flex-end;gap:8px}
.emg-live{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;padding:5px 22px;font-size:11.5px;
  border-bottom:1px solid var(--em-border);background:var(--em-canvas-bg)}
.emg-live .emg-row{flex-wrap:wrap}
.emg-live-history{font-family:var(--em-mono);font-variant-numeric:tabular-nums}
.emg-dot{width:5px;height:5px;border-radius:50%;background:var(--em-text-weak);flex:none}
.emg-dot.on,.emg-dot.ok{background:var(--em-success)}
.emg-dot.on{animation:emg-pulse 1.9s ease-in-out infinite}
.emg-dot.bad{background:var(--em-danger)}
@keyframes emg-pulse{50%{box-shadow:0 0 0 2px color-mix(in srgb,var(--em-success) 20%,transparent);opacity:.75}}
.emg-live-backend{font-family:var(--em-mono);font-weight:600;color:var(--em-text-primary)}
@container emg-shell (max-width:600px){.emg-live{padding-inline:13px}}
@media (prefers-reduced-motion:reduce){.emg-dot.on,.emg-plus{animation:none}.emg-plus{display:none}}
.emg-count{display:inline-flex;align-items:baseline;gap:3px;padding:1px 9px;border-radius:999px;
  border:1px solid var(--em-border);background:var(--em-panel)}
.emg-count b{font-family:var(--em-mono);font-size:13px;
  font-variant-numeric:tabular-nums;font-weight:600}
.emg-plus{color:var(--em-success);font-family:var(--em-mono);
  font-weight:600;font-size:12px;animation:emg-float 1s ease-out forwards}
@keyframes emg-float{0%{opacity:0;transform:translateY(5px)}25%{opacity:1;transform:translateY(0)}
  100%{opacity:0;transform:translateY(-10px)}}
.emg-body{flex:1;min-height:0;overflow:auto;padding:14px 16px 20px}
.emg-body.still{overflow:auto;padding:0}
.emg-card{border:1px solid var(--em-border);border-radius:9px;padding:12px 14px;
  background:var(--em-panel)}
.emg-overview{max-width:1120px;margin-inline:auto}
.emg-overview .emg-card{padding:20px 22px;border-radius:var(--em-radius-card)}
.emg-overview .emg-card h3{font-size:14px;color:var(--em-text-primary);font-weight:500}
.emg-overview > * + *{margin-top:14px}
.emg-overview .emg-grid{gap:14px}
.emg-overview .emg-section-heading{display:grid;gap:4px}
.emg-overview .emg-line{flex-wrap:wrap}
.emg-overview .emg-kind-row{display:grid;grid-template-columns:6ch minmax(12px,1fr) 5ch 4ch;gap:8px}
.emg-kind-row .emg-mono{text-align:right}
.emg-overview .emg-kind-track{height:4px;background:var(--em-selected)}
.emg-overview .emg-kind-track > i{background:var(--em-kind-ink,var(--em-text-weak))}
.emg-kind-track[data-kind='decision']{--em-kind-ink:var(--em-kind-decision)}
.emg-kind-track[data-kind='attempt']{--em-kind-ink:var(--em-kind-attempt)}
.emg-kind-track[data-kind='result']{--em-kind-ink:var(--em-kind-result)}
.emg-kind-track[data-kind='change']{--em-kind-ink:var(--em-kind-change)}
.emg-kind-track[data-kind='lesson']{--em-kind-ink:var(--em-kind-lesson)}
.emg-project-row .emg-grow{min-width:8ch}
.emg-project-row .emg-sub{font-size:10.5px}
@container emg-shell (max-width:720px){.emg-overview .emg-grid.c2{grid-template-columns:minmax(0,1fr)}}
@container emg-shell (max-width:510px){.emg-overview .emg-card{padding:16px}}
.emg-card + .emg-card{margin-top:12px}
.emg-card h3{margin:0 0 8px;font-size:12px;font-weight:600;color:var(--em-text-secondary);letter-spacing:.02em}
/* One rhythm for the page: every top-level block of a tab is 12px below the one before it.
   The old rule only spaced card-after-card, so a grid followed by a card (概览, 模型) had a
   0px gap and the two rounded borders fused into one line. */
.emg-page > * + *{margin-top:12px}
/* Same margin, from inside a grid: the second card would shrink by it and sit lower, so
   the two bottoms never line up. */
.emg-grid{display:grid;gap:12px;align-items:stretch}
.emg-grid > .emg-card{margin-top:0}
.emg-grid.c2{grid-template-columns:repeat(2,minmax(0,1fr))}
.emg-grid.c3{grid-template-columns:repeat(3,minmax(0,1fr))}
.emg-metrics .emg-eyebrow{margin-bottom:14px}
.emg-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr))}
.emg-tile{min-width:0;padding:0 16px}
.emg-tile:first-child{padding-inline-start:0}
.emg-tile:last-child{padding-inline-end:0}
.emg-tile + .emg-tile{border-inline-start:1px solid var(--em-border)}
.emg-tile .k{font-size:11px;color:var(--em-text-secondary)}
.emg-tile .v{font:400 clamp(24px,4.2cqi,42px)/1.25 var(--em-mono);letter-spacing:-.045em;font-variant-numeric:tabular-nums}
.emg-tile .s{font:10.5px/1.5 var(--em-mono);color:var(--em-text-secondary);margin-top:3px;overflow-wrap:anywhere}
@container emg-shell (max-width:510px){.emg-tile{padding-inline:9px}}
@container emg-shell (max-width:360px){
  .emg-tiles{grid-template-columns:minmax(0,1fr)}
  .emg-tile{padding:7px 0}
  .emg-tile + .emg-tile{border-inline-start:0;border-block-start:1px solid var(--em-border)}
}
/* 数字翻页：每一位一扇小窗，值变了就由旧数字翻出去、新数字翻进来；千分位逗号不动。
   新数字先藏起来（backwards 保持 rotateX(90deg)），旧数字翻走的那一下才露出来，
   所以不需要给 .out 铺不透明底色。 */
.emg-flip{display:inline-flex;align-items:baseline;font-variant-numeric:tabular-nums}
.emg-count .emg-flip{font-family:var(--em-mono);
  font-size:13px;font-weight:600}
.emg-flip-cell{position:relative;display:inline-block;min-width:.56em;text-align:center}
.emg-flip-cell .out{position:absolute;inset:0;transform-origin:50% 100%;
  animation:emg-flip-out .18s ease-in forwards}
.emg-flip-cell .to{display:inline-block;backface-visibility:hidden;transform-origin:50% 0;
  animation:emg-flip-in .2s .09s ease-out backwards}
@keyframes emg-flip-out{from{transform:rotateX(0);opacity:1}to{transform:rotateX(-92deg);opacity:0}}
@keyframes emg-flip-in{from{transform:rotateX(92deg);opacity:0}to{transform:rotateX(0);opacity:1}}
@media (prefers-reduced-motion: reduce){
  .emg-flip-cell .out{animation:none;opacity:0}
  .emg-flip-cell .to{animation:none}
}
.emg-row{display:flex;align-items:center;gap:8px}
.emg-row.wrap{flex-wrap:wrap}
.emg-grow{flex:1;min-width:0}
.emg-sub{color:var(--em-text-weak);font-size:11.5px}
.emg-mono{font-family:var(--em-mono);font-size:11.5px;font-variant-numeric:tabular-nums}
.emg-trunc{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.emg-tag{font-size:10.5px;padding:1px 7px;border-radius:999px;border:1px solid var(--em-border);
  color:var(--em-text-secondary);white-space:nowrap}
.emg-tag.ok{color:var(--em-success);border-color:var(--em-success)}
.emg-tag.bad{color:var(--em-danger);border-color:var(--em-danger)}
.emg-tag.info{color:var(--em-info);border-color:var(--em-info)}
.emg-b{border:1px solid var(--em-border);background:var(--em-surface);
  color:var(--em-text-primary);border-radius:6px;padding:4px 10px;font:inherit;font-size:11.5px;cursor:pointer}
.emg-b:hover{background:var(--em-hover)}
.emg-b:disabled{opacity:.45;cursor:default}
.emg-b.pri{background:var(--em-primary-bg);border-color:var(--em-primary-bg);color:var(--em-primary-fg)}
.emg-b.pri:hover:not(:disabled){opacity:.88}
.emg-b.danger{color:var(--em-danger);border-color:var(--em-danger)}
.emg-b.tiny{padding:1px 6px;font-size:11px}
.emg-dd{position:relative;flex:1;min-width:0}
.emg-dd-btn{display:flex;align-items:center;gap:6px;width:100%;box-sizing:border-box;
  background:var(--em-surface);color:var(--em-text-primary);border:1px solid var(--em-border);
  border-radius:6px;padding:4px 8px;font:inherit;font-size:11.5px;cursor:pointer;text-align:left}
.emg-dd-btn:hover{background:var(--em-hover)}
.emg-dd-btn:disabled{opacity:.45;cursor:default}
.emg-dd-btn .emg-trunc{flex:1}
.emg-dd-caret{color:var(--em-text-weak);font-size:10px}
.emg-dd-list{position:absolute;z-index:40;left:0;right:0;top:calc(100% + 3px);padding:3px;
  border:1px solid var(--em-border);border-radius:7px;background:var(--em-panel);
  box-shadow:var(--em-shadow);max-height:240px;overflow:auto}
.emg-dd-item{display:block;width:100%;text-align:left;border:0;background:transparent;
  color:var(--em-text-primary);font:inherit;font-size:11.5px;padding:5px 8px;border-radius:5px;cursor:pointer}
.emg-dd-item:hover{background:var(--em-hover)}
.emg-dd-item.on{background:var(--em-selected)}
.emg-in,.emg-sel,.emg-ta{background:var(--em-surface);color:var(--em-text-primary);
  border:1px solid var(--em-border);border-radius:6px;padding:4px 8px;font:inherit;
  font-size:11.5px;min-width:0;appearance:none;-webkit-appearance:none}
.emg-sel{padding-right:22px;cursor:pointer}
.emg-ta{background:var(--em-surface)}
.emg-in:focus,.emg-sel:focus,.emg-ta:focus{outline:1px solid var(--em-accent);outline-offset:-1px}
.emg-ta{width:100%;box-sizing:border-box;font-family:var(--em-mono);
  font-size:11.5px;line-height:1.5;padding:8px;resize:vertical}
.emg-label{display:block;font-size:10.5px;letter-spacing:.06em;text-transform:uppercase;
  color:var(--em-text-weak);margin-bottom:4px}
.emg-line{display:flex;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--em-border)}
.emg-line.first{border-top:0}
.emg-bar{height:6px;border-radius:999px;background:var(--em-surface);overflow:hidden}
.emg-bar i{display:block;height:100%;background:var(--em-accent);border-radius:999px;transition:width .2s}
.emg-chain{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.emg-chip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--em-border);
  border-radius:999px;padding:2px 6px 2px 9px;background:var(--em-panel);font-size:11.5px}
.emg-chip b{font-weight:600}
.emg-chip button{border:0;background:transparent;color:var(--em-text-weak);cursor:pointer;
  font-size:11px;padding:0 2px;line-height:1;border-radius:3px}
.emg-chip button:hover{color:var(--em-text-primary);background:var(--em-hover)}
.emg-details{margin-top:8px}
.emg-details summary{cursor:pointer;color:var(--em-text-weak);font-size:11px}
.emg-note{font-size:11.5px;padding:5px 10px;border-radius:6px;border:1px solid var(--em-border);
  color:var(--em-text-secondary);white-space:pre-wrap;max-height:76px;overflow:auto}
.emg-note.err{color:var(--em-danger);border-color:var(--em-danger)}
.emg-note.ok{color:var(--em-success);border-color:var(--em-success)}
.emg-tag.warn{color:var(--em-warning);border-color:var(--em-warning)}
.emg-setup.urgent{border-color:color-mix(in srgb,var(--em-warning) 55%,var(--em-border));box-shadow:0 0 0 1px color-mix(in srgb,var(--em-warning) 18%,transparent)}
.emg-status-box{border:1px solid var(--em-border);border-radius:8px;padding:9px 11px;background:var(--em-surface)}
.emg-explain{border:1px solid var(--em-border);border-radius:8px;padding:8px 11px;background:var(--em-surface);color:var(--em-text-secondary);font-size:11.5px;line-height:1.55;margin-top:10px}
.emg-explain ul{margin:4px 0 0;padding-left:18px}
.emg-seg-mini{display:inline-flex;gap:4px;padding:3px;border:1px solid var(--em-border);border-radius:7px;background:var(--em-surface);margin-bottom:10px}
.emg-seg-mini button{border:0;background:transparent;color:var(--em-text-secondary);border-radius:5px;padding:3px 9px;font:inherit;font-size:11.5px;cursor:pointer}
.emg-seg-mini button.on{background:var(--em-primary-bg);color:var(--em-primary-fg)}
.emg-log{margin:0;font-family:var(--em-mono);font-size:11px;
  line-height:1.55;white-space:pre-wrap;word-break:break-word;height:calc(100vh - 220px);
  min-height:220px;overflow:auto}
.emg-log .w{color:var(--em-warning)}.emg-log .e{color:var(--em-danger)}.emg-log .d{color:var(--em-text-weak)}
.emg-graph{display:flex;flex-direction:column;flex:1;min-height:0;width:100%}.emg-graph > *{flex:1;min-height:0}
.emg-toast{position:absolute;z-index:60;bottom:18px;left:50%;transform:translateX(-50%);width:min(550px,85%)}
/* The host bar is a fixed h-5 (20px) strip with items-stretch, and the app font scale
   grows the inherited text — 11px here is 13-15px there. Vertical padding on top of that
   pushed the line box past 20px and the bar clipped the glyphs top and bottom.
   Mirror the host's own items instead: full height, no vertical padding, line-height 1. */
.emg-chipbar{display:inline-flex;align-items:center;gap:5px;background:transparent;border:0;
  color:var(--em-text-secondary);cursor:pointer;padding:0 6px;border-radius:5px;font:inherit;
  font-size:min(0.6875rem,13px);line-height:1;height:100%;max-height:100%;white-space:nowrap;
  flex:0 0 auto;align-self:center;overflow:hidden}
.emg-chipbar>span{display:inline-flex;align-items:center;gap:5px;line-height:1;white-space:nowrap}
.emg-chipbar .emg-gear{font-size:1.05em;line-height:1;opacity:.8}
.emg-chipbar:hover{background:var(--em-hover)}
`

/* ------------------------------------------------------------------ helpers */

const NI = (v) => (v === null || v === undefined || v === '' ? '—' : String(v))
const num = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : NI(v))

function msg(error) {
  if (!error) return ''
  return String((error && error.message) || error)
}

function when(ts) {
  if (!ts) return '—'
  try {
    return new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false })
  } catch {
    return '—'
  }
}

function dur(seconds) {
  if (seconds === null || seconds === undefined) return '—'
  if (seconds < 90) return `${Math.round(seconds)}s`
  if (seconds < 5400) return `${Math.round(seconds / 60)}min`
  return `${(seconds / 3600).toFixed(1)}h`
}

function sizeGb(bytes) {
  if (!bytes) return '—'
  return `${(bytes / 1e9).toFixed(2)} GB`
}

function sizeMb(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) return '—'
  const n = Number(bytes)
  if (!n) return '0.0 MB'
  return `${(n / 1e6).toFixed(n > 1e8 ? 0 : 1)} MB`
}

function formatPresetSize(size, fallback) {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return sizeGb(size)
  if (typeof size === 'string' && size.trim()) return size.trim()
  return fallback
}

/** GET one path (repeatedly when `every` is set). Returns {data, error, reload}. */
function useFetch(ctx, path, every = 0) {
  const [state, setState] = useState({ data: null, error: '' })
  const alive = useRef(true)

  const run = useCallback(
    () =>
      ctx
        .rest(path)
        .then((data) => alive.current && setState({ data, error: '' }))
        .catch((error) => alive.current && setState((old) => ({ ...old, error: msg(error) }))),
    [ctx, path]
  )

  useEffect(() => {
    alive.current = true
    run()
    const id = every ? window.setInterval(run, every) : 0
    return () => {
      alive.current = false
      if (id) window.clearInterval(id)
    }
  }, [run, every])

  return { data: state.data, error: state.error, reload: run }
}

/** GET several paths at once (Promise.all). `paths` must be a stable array. */
function useFetchAll(ctx, paths, every = 0) {
  const key = paths.join('|')
  const [state, setState] = useState({ data: null, error: '' })
  const alive = useRef(true)

  const run = useCallback(() => {
    const list = key.split('|').filter(Boolean)
    return Promise.all(list.map((path) => ctx.rest(path)))
      .then((data) => alive.current && setState({ data, error: '' }))
      .catch((error) => alive.current && setState((old) => ({ ...old, error: msg(error) })))
  }, [ctx, key])

  useEffect(() => {
    alive.current = true
    run()
    const id = every ? window.setInterval(run, every) : 0
    return () => {
      alive.current = false
      if (id) window.clearInterval(id)
    }
  }, [run, every])

  return { data: state.data, error: state.error, reload: run }
}

/**
 * A dropdown of our own, because the native `<select>` popup is an OS widget: it ignores
 * the panel's colours and stays white in dark mode no matter what `color-scheme` says.
 */
function Card({ title, children, right, eyebrow }) {
  const heading = jsx('h3', { style: { margin: 0 }, children: title })
  return jsxs('div', {
    className: 'emg-card',
    children: [
      title || right
        ? jsxs('div', {
            className: 'emg-row',
            style: { marginBottom: 8 },
            children: [eyebrow ? jsxs('div', { className: 'emg-section-heading', children: [
              jsx('p', { className: 'emg-eyebrow', children: eyebrow }), heading
            ] }) : heading, jsx('span', { className: 'emg-grow' }), right || null]
          })
        : null,
      children
    ]
  })
}

function Btn({ children, onClick, primary, danger, disabled, tiny, title }) {
  const classes = ['emg-b']
  if (primary) classes.push('pri')
  if (danger) classes.push('danger')
  if (tiny) classes.push('tiny')
  return jsx('button', { type: 'button', className: classes.join(' '), onClick, disabled, title, children })
}

/* 数字翻页。只给真正会变的数字用：概览的三块砖，和直播条上的「对 / 边」。
   位数从右往左比，没变的位不动，变的位让旧数字翻走、新数字翻进来。 */
function Note({ text, kind }) {
  if (!text) return null
  return jsx('div', { className: `emg-note ${kind || ''}`, children: text })
}

/* ------------------------------------------------------------------ 概览 */

/* The strip above the page ticks once per answered pair. While that is happening the tiles
   have to move at the same tempo, so the poll idles at 5 s and tightens to 1.5 s for as
   long as /api/status reports a live pass — and does one last fetch once it ends, so the
   final counts land without waiting out the idle interval. */
const OVERVIEW_PATHS = ['/api/stats', '/api/status', '/api/config']
const OVERVIEW_EVERY = 5000
const OVERVIEW_EVERY_LIVE = 1500
const OVERVIEW_KINDS = new Map([['决定', 'decision'], ['尝试', 'attempt'], ['结果', 'result'], ['变更', 'change'], ['教训', 'lesson']])

const TEMPLATES = {
  cloud: `# 云端 Jev / System One 端点
protocol: systemone
model: jev-latest
base_url: https://api.typesafe.ai
api_key_env: TYPESAFE_API_KEY
license: proprietary
note: 官方托管；没 key 时探活记 needs_key
`,
  lmstudio: `# LM Studio（或任何已装好的本地服务）：我们不启动它
protocol: systemone
model: lev
external: true
base_url: http://127.0.0.1:1234
note: LM Studio 里要先加载一个 decision model
`,
  local: `# 自己托管：daemon 有活时才拉起 llama-server
protocol: systemone
model: lev
weights: ../../models/lev/lev-Q4_K_M.gguf
launch: auto
port: 0
license: apache-2.0
`
}

const TEMPLATES_EN = {
  cloud: `# Hosted Jev / System One endpoint
protocol: systemone
model: jev-latest
base_url: https://api.typesafe.ai
api_key_env: TYPESAFE_API_KEY
license: proprietary
note: official hosting; without a key the probe reports needs_key
`,
  lmstudio: `# LM Studio (or any server that is already running): we do not start it
protocol: systemone
model: lev
external: true
base_url: http://127.0.0.1:1234
note: load a decision model in LM Studio first
`,
  local: `# Self-hosted: the daemon launches llama-server when there is work
protocol: systemone
model: lev
weights: ../../models/lev/lev-Q4_K_M.gguf
launch: auto
port: 0
license: apache-2.0
`
}

/** The config scaffolds are prose for the reader, so they follow the UI language. */
const templates = () => (LANG === 'en' ? TEMPLATES_EN : TEMPLATES)

function PackCard({ pack, ctx, onChanged, notify, configChanged, expanded = false }) {
  const [text, setText] = useState(pack.config || '')
  const [armed, setArmed] = useState(false)
  const [busy, setBusy] = useState(false)

  const call = async (path, body, okText) => {
    setBusy(true)
    try {
      const result = await ctx.rest(path, body === undefined ? undefined : { method: 'POST', body })
      if (result && result.ok === false) notify(fmt('{0}：{1}', okText || t('失败'), result.reason || result.error || t('不可用')), 'err')
      else {
        if (path.endsWith('/config')) configChanged()
        notify(okText ? `${okText}：ok` : 'ok', 'ok')
      }
      onChanged()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const state = pack.running === true
    ? { text: fmt('运行中 :{0}', pack.port ?? '?'), cls: 'ok' }
    : pack.kind === 'self'
      ? { text: t('未运行'), cls: 'bad' }
      : pack.needs_key
        ? { text: t('缺 key'), cls: 'bad' }
        : { text: t('外部'), cls: '' }

  return jsxs('div', {
    className: 'emg-card',
    children: [
      jsxs('div', {
        className: 'emg-row wrap',
        children: [
          jsx('span', { style: { fontWeight: 600 }, children: pack.name }),
          jsx('span', { className: 'emg-tag', children: pack.kind }),
          pack.in_chain ? jsx('span', { className: 'emg-tag info', children: t('在链路') }) : null,
          jsx('span', { className: `emg-tag ${state.cls}`, children: state.text }),
          jsx('span', { className: 'emg-grow' }),
          jsx(Btn, { tiny: true, disabled: busy, onClick: () => call(`/api/backends/${encodeURIComponent(pack.name)}/probe`, {}, pack.name), children: t('探活') }),
          pack.kind === 'self'
            ? jsx(Btn, { tiny: true, disabled: busy, onClick: () => call(`/api/backends/${encodeURIComponent(pack.name)}/start`, {}), children: t('启动') })
            : null,
          pack.kind === 'self'
            ? jsx(Btn, { tiny: true, disabled: busy, onClick: () => call(`/api/backends/${encodeURIComponent(pack.name)}/stop`, {}), children: t('停止') })
            : null,
          jsx(Btn, {
            tiny: true,
            danger: true,
            disabled: busy,
            onClick: () => {
              if (!armed) return setArmed(true)
              setArmed(false)
              call(`/api/packs/${encodeURIComponent(pack.name)}/delete`, {})
            },
            children: armed ? t('确认删除') : t('删除')
          })
        ]
      }),
      jsx('div', {
        className: 'emg-sub emg-mono emg-trunc',
        style: { marginTop: 6 },
        children: [pack.protocol, pack.model || '?', pack.url || pack.weights || '', pack.license || ''].filter(Boolean).join(' · ')
      }),
      jsxs('details', {
        open:expanded || undefined,
        className: 'emg-details',
        children: [
          jsx('summary', { children: 'config.yaml' }),
          jsx('textarea', {
            className: 'emg-ta',
            spellCheck: false,
            rows: 9,
            value: text,
            onChange: (event) => setText(event.target.value)
          }),
          jsxs('div', {
            className: 'emg-row',
            style: { marginTop: 8 },
            children: [
              jsx(Btn, { primary: true, tiny: true, disabled: busy, onClick: () => call(`/api/packs/${encodeURIComponent(pack.name)}/config`, { text }), children: t('保存') }),
              jsx('span', { className: 'emg-sub', children: t('保存的就是这份文件本身，注释原样留下。') }),
              jsx('span', { className: 'emg-grow' }),
              jsx(Btn, { tiny: true, onClick: () => setText(pack.config || ''), children: t('还原') })
            ]
          })
        ]
      })
    ]
  })
}

const FALLBACK_EXTERNAL_TEMPLATES = {
  lmstudio: {
    label: 'lmstudio · LM Studio 本地服务',
    base_url: 'http://127.0.0.1:1234',
    model: 'lev',
    api_key_env: '',
    protocol: 'systemone',
    external: true,
  },
  'local-judge': {
    label: 'local-judge · 本机独立 Judge 服务',
    base_url: 'http://127.0.0.1:18090',
    model: 'local-judge',
    api_key_env: '',
    protocol: 'systemone',
    external: true,
  },
  startlux: {
    label: 'startlux · StartLux 4B Instant',
    base_url: 'http://127.0.0.1:18090',
    model: 'StartLux-Decision-v1.1-4B-Instant',
    api_key_env: '',
    protocol: 'systemone',
    external: true,
  },
  typesafe: {
    label: 'typesafe · TypeSafe Cloud',
    base_url: 'https://api.typesafe.ai',
    model: 'jev-latest',
    api_key_env: 'TYPESAFE_API_KEY',
    protocol: 'systemone',
    external: false,
  },
  'openai-compatible': {
    label: 'openai-compatible · OpenAI Decisions 兼容',
    base_url: 'http://127.0.0.1:1234',
    model: 'gpt-6-luna',
    api_key_env: 'OPENAI_API_KEY',
    protocol: 'openai-decisions',
    external: true,
  },
}

const FALLBACK_MIRRORS = {
  official: { label: 'HuggingFace 官方', endpoint: 'https://huggingface.co' },
  'hf-mirror': { label: 'HF-Mirror 国内镜像', endpoint: 'https://hf-mirror.com' },
}

function mergeExternalTemplates(apiTemplates) {
  const merged = { ...FALLBACK_EXTERNAL_TEMPLATES }
  if (apiTemplates && typeof apiTemplates === 'object') {
    for (const [id, spec] of Object.entries(apiTemplates)) {
      if (spec && typeof spec === 'object') {
        merged[id] = { ...(merged[id] || {}), ...spec }
      }
    }
  }
  return merged
}

function buildLegacyExternalYaml(merged, templateId, baseUrl, model, apiKeyEnv) {
  const spec = merged[templateId] || {}
  const protocol = spec.protocol || (templateId === 'openai-compatible' ? 'openai-decisions' : 'systemone')
  const lines = [
    `protocol: ${protocol}`,
    `model: ${model || spec.model || 'lev'}`,
    `base_url: ${baseUrl || spec.base_url || ''}`,
  ]
  const isExternal = spec.external !== undefined ? Boolean(spec.external) : !apiKeyEnv && templateId !== 'typesafe'
  if (isExternal) lines.push('external: true')
  if (apiKeyEnv) lines.push(`api_key_env: ${apiKeyEnv}`)
  return lines.join('\n') + '\n'
}

function Backends({ ctx, notify, packName, configChanged, onRefreshAll }) {
  const packs = useFetch(ctx, '/api/packs')
  const config = useFetch(ctx, '/api/config')
  const models = useFetch(ctx, '/api/models')
  const [draft, setDraft] = useState([])
  const [pick, setPick] = useState('')
  const [createMode, setCreateMode] = useState('template')
  const [extTemplate, setExtTemplate] = useState('lmstudio')
  const [extName, setExtName] = useState('lmstudio')
  const [extUrl, setExtUrl] = useState('http://127.0.0.1:1234')
  const [extModel, setExtModel] = useState('lev')
  const [extKeyEnv, setExtKeyEnv] = useState('')
  const [extAutoActivate, setExtAutoActivate] = useState(true)
  const [template, setTemplate] = useState('cloud')
  const [newName, setNewName] = useState('')
  const [newText, setNewText] = useState(() => templates().cloud)
  const [busy, setBusy] = useState(false)
  const seeded = useRef('')

  const extTemplates = mergeExternalTemplates(models.data?.presets?.external_templates)

  // The server is authoritative on every reload; local ordering lives in `draft` only,
  // so "add to the end" is never wiped by a background refresh.
  useEffect(() => {
    const chain = (config.data && config.data.effective && config.data.effective.decision && config.data.effective.decision.backends) || []
    const key = chain.join('|')
    if (seeded.current === key) return
    seeded.current = key
    setDraft([...chain])
  }, [config.data])

  const list = (packs.data && packs.data.packs) || []
  const names = list.map((p) => p.name)
  const free = names.filter((name) => !draft.includes(name))
  const freeKey = free.join('|')

  useEffect(() => {
    if (!pick || !free.includes(pick)) setPick(free[0] || '')
  }, [pick, freeKey])

  const move = (index, delta) => {
    const target = index + delta
    if (target < 0 || target >= draft.length) return
    const next = [...draft]
    const swap = next[index]
    next[index] = next[target]
    next[target] = swap
    setDraft(next)
  }

  const saveChain = async () => {
    setBusy(true)
    try {
      await ctx.rest('/api/config', { method: 'POST', body: { decision: { backends: draft } } })
      configChanged()
      onRefreshAll?.()
      notify(t('链路已保存（下一次 pass 生效）'), 'ok')
      seeded.current = ''
      config.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const selectExtTemplate = (nextId) => {
    setExtTemplate(nextId)
    const spec = extTemplates[nextId]
    if (!spec) return
    if (!extName.trim() || Object.prototype.hasOwnProperty.call(extTemplates, extName.trim())) {
      setExtName(nextId)
    }
    setExtUrl(spec.base_url || '')
    setExtModel(spec.model || '')
    setExtKeyEnv(spec.api_key_env || '')
  }

  const createExternal = async () => {
    const target = extName.trim()
    const base_url = extUrl.trim()
    const model = extModel.trim()
    const api_key_env = extKeyEnv.trim()
    if (!target) return notify(lx('先起个后端名'), 'err')
    if (!base_url) return notify(lx('请填写 base_url'), 'err')
    setBusy(true)
    try {
      try {
        await ctx.rest('/api/packs', {
          method: 'POST',
          body: { name: target, template: extTemplate, base_url, model, api_key_env, auto_activate: extAutoActivate },
        })
      } catch (error) {
        if (!msg(error).includes('config 文本是空的')) throw error
        const text = buildLegacyExternalYaml(extTemplates, extTemplate, base_url, model, api_key_env)
        await ctx.rest('/api/packs', { method: 'POST', body: { name: target, text } })
        if (extAutoActivate) {
          const cfg = await ctx.rest('/api/config')
          const chain = [...((((cfg || {}).effective || {}).decision || {}).backends || [])]
          if (!chain.includes(target)) {
            chain.push(target)
            await ctx.rest('/api/config', { method: 'POST', body: { decision: { backends: chain } } })
          }
        }
      }
      notify(extAutoActivate ? flx('已创建 {0} 并加入链路', target) : fmt('已创建 {0}', target), 'ok')
      seeded.current = ''
      packs.reload()
      config.reload()
      configChanged()
      onRefreshAll?.()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const create = async () => {
    const name = newName.trim()
    if (!name) return notify(t('先起个名字'), 'err')
    setBusy(true)
    try {
      await ctx.rest('/api/packs', { method: 'POST', body: { name, text: newText } })
      notify(fmt('已创建 {0}', name), 'ok')
      setNewName('')
      packs.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const problems = (packs.data && packs.data.problems) || []
  if (packName) {
    const pack = list.find(item => item.name === packName)
    return packs.error ? jsx(Note, { text:packs.error, kind:'err' }) : pack
      ? jsx(PackCard, { pack, ctx, notify, configChanged, expanded:true, onChanged:packs.reload })
      : jsx('p', { className:'emg-sub', children:packs.data ? t('暂无') : '…' })
  }

  return jsxs('div', { className: 'emg-page',
    children: [
      jsx(Card, {
        title: t('链路顺序'),
        children: jsxs('div', {
          children: [
            draft.length
              ? jsx('div', {
                  className: 'emg-chain',
                  children: draft.map((name, index) =>
                    jsx('span', {
                      className: 'emg-chip',
                      children: [
                        jsx('b', { children: `${index + 1}. ${name}` }),
                        jsx('button', { title: t('上移'), onClick: () => move(index, -1), children: '↑' }),
                        jsx('button', { title: t('下移'), onClick: () => move(index, 1), children: '↓' }),
                        jsx('button', { title: t('移除'), onClick: () => setDraft(draft.filter((item, i) => i !== index)), children: '✕' })
                      ]
                    }, name)
                  )
                })
              : jsx('div', { className: 'emg-sub', children: t('空（用 decision.url 单端点）') }),
            jsxs('div', {
              className: 'emg-row',
              style: { marginTop: 10, flexWrap: 'wrap' },
              children: [
                jsx(Select, {
                  value: pick,
                  disabled: !free.length,
                  onChange: setPick,
                  options: free.length
                    ? free.map((name) => ({ value: name, label: name }))
                    : [{ value: '', label: t('（没有可加的）') }]
                }),
                jsx(Btn, { disabled: !pick, onClick: () => pick && setDraft([...draft, pick]), children: t('加到末尾') }),
                jsx(Btn, { primary: true, disabled: busy, onClick: saveChain, children: t('保存链路') })
              ]
            }),
            jsx('div', { className: 'emg-sub', style: { marginTop: 6 }, children: t('顺序即回退顺序：一轮开始时逐项探活，第一个活着的负责整轮。空链路 = 只用 decision.url。') })
          ]
        })
      }),

      jsx(Card, {
        title: t('新建后端'),
        children: jsxs('div', {
          children: [
            jsxs('div', {
              className: 'emg-seg-mini',
              role: 'group',
              children: [
                jsx('button', { type: 'button', className: createMode === 'template' ? 'on' : '', onClick: () => setCreateMode('template'), children: lx('外部服务模板') }),
                jsx('button', { type: 'button', className: createMode === 'raw' ? 'on' : '', onClick: () => setCreateMode('raw'), children: lx('手写 config.yaml') }),
              ]
            }),
            createMode === 'template'
              ? jsxs('div', {
                  children: [
                    jsxs('div', {
                      className: 'emg-grid c2',
                      children: [
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('模板（template）') }),
                            jsx(Select, {
                              value: extTemplate,
                              onChange: selectExtTemplate,
                              options: Object.entries(extTemplates).map(([id, spec]) => ({
                                value: id,
                                label: lx(spec.label || id),
                              })),
                            })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('后端名（name）') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, value: extName, onChange: (event) => setExtName(event.target.value) })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('服务地址（base_url）') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, value: extUrl, onChange: (event) => setExtUrl(event.target.value) })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('模型名（model）') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, value: extModel, onChange: (event) => setExtModel(event.target.value) })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('API Key 环境变量（可选）') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, placeholder: 'TYPESAFE_API_KEY / OPENAI_API_KEY', value: extKeyEnv, onChange: (event) => setExtKeyEnv(event.target.value) })
                          ]
                        }),
                        jsxs('label', {
                          className: 'emg-row',
                          style: { gap: 6, alignSelf: 'end', paddingBottom: 4 },
                          children: [
                            jsx('input', { type: 'checkbox', checked: extAutoActivate, onChange: (event) => setExtAutoActivate(event.target.checked) }),
                            jsx('span', { className: 'emg-sub', children: lx('创建后自动激活加入链路（auto_activate）') })
                          ]
                        })
                      ]
                    }),
                    jsxs('div', {
                      className: 'emg-row wrap',
                      style: { marginTop: 10 },
                      children: [
                        jsx(Btn, { primary: true, disabled: busy, onClick: createExternal, children: lx('创建后端') }),
                        jsx('span', { className: 'emg-sub', children: lx('提交模板参数生成 pack；勾选自动激活会将其加入 decision.backends。') })
                      ]
                    })
                  ]
                })
              : jsxs('div', {
                  children: [
                    jsxs('div', {
                      className: 'emg-row',
                      style: { flexWrap: 'wrap' },
                      children: [
                        jsx(Select, {
                          value: template,
                          onChange: (next) => {
                            setTemplate(next)
                            setNewText(templates()[next] || '')
                          },
                          options: [
                            { value: 'cloud', label: t('云端 API（System One 协议）') },
                            { value: 'lmstudio', label: t('LM Studio / 已装好的本地服务') },
                            { value: 'local', label: t('本地 GGUF（自己托管，daemon 负责启动）') }
                          ]
                        }),
                        jsx('input', {
                          className: 'emg-in',
                          style: { width: 220 },
                          placeholder: t('名字，例如 typesafe / lev'),
                          value: newName,
                          onChange: (event) => setNewName(event.target.value)
                        })
                      ]
                    }),
                    jsx('div', {
                      style: { marginTop: 8 },
                      children: [
                        jsx('span', { className: 'emg-label', children: t('config.yaml（可以先改再保存）') }),
                        jsx('textarea', { className: 'emg-ta', spellCheck: false, rows: 8, value: newText, onChange: (event) => setNewText(event.target.value) })
                      ]
                    }),
                    jsxs('div', {
                      className: 'emg-row',
                      style: { marginTop: 8 },
                      children: [
                        jsx(Btn, { primary: true, disabled: busy, onClick: create, children: t('创建') }),
                        jsx('span', { className: 'emg-sub', children: t('创建后还要把它加进链路，再重启 daemon 才会自动拉起本地进程。') })
                      ]
                    })
                  ]
                })
          ]
        })
      }),

      problems.length ? jsx(Note, { text: fmt('有 pack 加载失败：\n{0}', problems.join('\n')), kind: 'err' }) : null,
      packs.error ? jsx(Note, { text: packs.error, kind: 'err' }) : null,

      jsx('div', {
        style: { marginTop: 12 },
        children: list.length
          ? list.map((pack) =>
              jsx(PackCard, { pack, ctx, notify, configChanged, onChanged: () => { packs.reload(); config.reload() } }, pack.name)
            )
          : jsx('div', { className: 'emg-sub', children: fmt('{0} 里还没有后端', (packs.data && packs.data.dir) || '') })
      })
    ]
  })
}

/* ------------------------------------------------------------------ 模型 */

function Models({ ctx, notify, model: selectedModel, configChanged, status: hostStatus, onRefreshAll }) {
  const models = useFetch(ctx, '/api/models')
  const config = useFetch(ctx, '/api/config')
  const statusFetch = useFetch(ctx, '/api/status')
  const job = useFetch(ctx, '/api/job', 1200)
  const [mirrorId, setMirrorId] = useState('official')
  const [customMirror, setCustomMirror] = useState('')
  const [name, setName] = useState('lev')
  const [repo, setRepo] = useState('ggml-org/lev-GGUF')
  const [quant, setQuant] = useState('Q4_K_M')
  const [llamaUrl, setLlamaUrl] = useState('')
  const [skipLlama, setSkipLlama] = useState(false)
  const [autoActivate, setAutoActivate] = useState(true)
  const [force, setForce] = useState(false)
  const [busy, setBusy] = useState(false)
  const lastState = useRef('')
  const geekSeeded = useRef(false)
  const pendingAutoActivate = useRef('')

  const current = (job.data && job.data.job) || null
  const running = Boolean(current && current.state === 'running')

  const apiMirrors = models.data?.presets?.mirrors
  const mirrors = apiMirrors && typeof apiMirrors === 'object' && Object.keys(apiMirrors).length > 0
    ? apiMirrors
    : FALLBACK_MIRRORS
  const mirrorOptions = [
    ...Object.entries(mirrors).map(([id, item]) => {
      const lbl = lx(item?.label || id)
      const ep = item?.endpoint || ''
      return { value: id, label: ep && !lbl.includes(ep) ? `${lbl} (${ep})` : lbl }
    }),
    ...(mirrors.__custom__ ? [] : [{ value: '__custom__', label: lx('自定义镜像 URL') }]),
  ]
  const activeMirrorId = mirrorId === '__custom__' || mirrors[mirrorId]
    ? mirrorId
    : (mirrors.official ? 'official' : Object.keys(mirrors)[0] || '__custom__')
  const mirrorEndpoint = activeMirrorId === '__custom__'
    ? customMirror.trim()
    : (mirrors[activeMirrorId]?.endpoint || '').trim()

  const embPreset = (models.data?.presets?.embedding && (models.data.presets.embedding['qwen3-embedding-0.6b'] || models.data.presets.embedding['qwen3-0.6b-onnx'] || Object.values(models.data.presets.embedding)[0])) || null
  const decPreset = (models.data?.presets?.decision && (models.data.presets.decision.lev || Object.values(models.data.presets.decision)[0])) || null

  useEffect(() => {
    if (geekSeeded.current || !decPreset) return
    geekSeeded.current = true
    if (decPreset.repo) setRepo((prev) => (prev === 'ggml-org/lev-GGUF' ? decPreset.repo : prev))
    if (decPreset.quant) setQuant((prev) => (prev === 'Q4_K_M' ? decPreset.quant : prev))
  }, [decPreset])

  useEffect(() => {
    if (!current) return
    if (running) {
      lastState.current = 'running'
      return
    }
    if (lastState.current === 'running') {
      lastState.current = current.state
      const finalize = async () => {
        if (current.state === 'done' && pendingAutoActivate.current) {
          const target = pendingAutoActivate.current
          pendingAutoActivate.current = ''
          try {
            const cfg = await ctx.rest('/api/config')
            const chain = [...((((cfg || {}).effective || {}).decision || {}).backends || [])]
            if (!chain.includes(target)) {
              chain.push(target)
              await ctx.rest('/api/config', { method: 'POST', body: { decision: { backends: chain } } })
            }
          } catch { /* non-fatal fallback */ }
        } else if (current.state === 'error') {
          pendingAutoActivate.current = ''
        }
        models.reload()
        config.reload()
        statusFetch.reload()
        configChanged()
        onRefreshAll?.()
      }
      finalize()
      notify(current.state === 'done' ? t('安装完成') : fmt('安装失败：{0}', current.error || ''), current.state === 'done' ? 'ok' : 'err')
    }
  }, [current, running])

  const install = async (body, label, fallbackActivate = '') => {
    if (activeMirrorId === '__custom__' && !mirrorEndpoint) {
      return notify(lx('请输入自定义镜像 URL'), 'err')
    }
    setBusy(true)
    try {
      await ctx.rest('/api/install', { method: 'POST', body })
      pendingAutoActivate.current = !models.data?.presets ? fallbackActivate : ''
      notify(label, 'ok')
      job.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const canQuickSetup = Boolean(models.data?.presets?.embedding)
  const installRecommended = () => {
    if (!canQuickSetup) return
    const body = { mode: 'recommended', auto_activate: true }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
    return install(body, lx('开始推荐安装（向量模型 + 运行时 + 决策模型）'))
  }

  const installEmbeddingOnly = () => {
    if (!canQuickSetup) return
    const body = { mode: 'embedding_only', auto_activate: false }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    return install(body, lx('开始安装 Qwen3-0.6B ONNX 向量模型（约 0.63 GB）'))
  }

  const installModel = async () => {
    const target = name.trim() || 'lev'
    const body = {
      mode: 'decision',
      name: target,
      repo: repo.trim(),
      quant: quant.trim(),
      skip_llama: skipLlama,
      auto_activate: autoActivate,
      force,
    }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
    await install(body, lx('安装任务已开始'), autoActivate ? target : '')
  }

  const installRuntime = () => {
    const body = { mode: 'runtime_only', runtime_only: true }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
    return install(body, t('开始下载 llama.cpp'))
  }

  const emb = models.data?.embedding
  const embReady = emb ? Boolean(emb.ready) : null
  const stData = statusFetch.data || hostStatus || {}
  const chain = (config.data?.effective?.decision?.backends)
    || (stData?.backends || []).filter((b) => b.in_chain).map((b) => b.name)
    || []
  const decisionUrl = config.data?.effective?.decision?.url || ''
  const needsQuickSetup = embReady === false || chain.length === 0

  const qwenSizeText = formatPresetSize(embPreset?.size, '0.63 GB').replace(/^[~≈约]\s*/, '')
  const levSizeText = formatPresetSize(decPreset?.size, '').replace(/^[~≈约]\s*/, '')
  const levDesc = decPreset ? `${decPreset.label || decPreset.repo || 'Lev'}${decPreset.quant ? ` · ${decPreset.quant}` : ''}` : 'Lev'

  const llama = (models.data && models.data.llama) || {}
  const pct = current && current.total
    ? Math.min(100, Math.round(((current.done || 0) / current.total) * 100))
    : current && current.state === 'done'
      ? 100
      : current && current.state === 'running' && current.steps_total > 0 && current.step
        ? Math.min(95, Math.round(((current.step - 1) / current.steps_total) * 100))
        : 0

  const stateLabel = current
    ? (current.state === 'running' ? t('运行中') : current.state === 'done' ? t('完成') : current.state === 'error' ? t('失败') : t('空闲'))
    : t('空闲')
  const stepText = current && current.steps_total > 0 ? flx('步骤 {0}/{1}', current.step || 1, current.steps_total) : ''
  const fileLabel = current && current.label && current.label !== current.phase ? current.label : ''

  return jsxs('div', { className: 'emg-page',
    children: [
      selectedModel ? jsx(Card, { title:selectedModel.file, children:jsx('div', { className:'emg-mono', children:`${selectedModel.repo} · ${sizeGb(selectedModel.size)}` }) }) : null,

      jsxs('div', {
        className: `emg-card emg-setup${needsQuickSetup ? ' urgent' : ''}`,
        children: [
          jsxs('div', {
            className: 'emg-row',
            style: { marginBottom: 8 },
            children: [
              jsx('h3', { style: { margin: 0 }, children: lx('快速配置（Quick Setup）') }),
              jsx('span', { className: `emg-tag ${needsQuickSetup ? 'warn' : 'ok'}`, children: lx(needsQuickSetup ? '需要配置' : '已就绪') }),
              jsx('span', { className: 'emg-grow' })
            ]
          }),
          jsxs('div', {
            className: 'emg-grid c2',
            children: [
              jsxs('div', {
                className: 'emg-status-box',
                children: [
                  jsxs('div', {
                    className: 'emg-row',
                    children: [
                      jsx('strong', { children: lx('Qwen3-0.6B ONNX 向量模型') }),
                      jsx('span', { className: 'emg-grow' }),
                      jsx('span', {
                        className: `emg-tag ${embReady === true ? 'ok' : embReady === false ? 'bad' : ''}`,
                        children: embReady === true ? lx('已就绪') : embReady === false ? lx('未就绪') : lx('未知（旧版 daemon）')
                      })
                    ]
                  }),
                  jsx('div', {
                    className: 'emg-sub emg-mono',
                    style: { marginTop: 4, overflowWrap: 'anywhere' },
                    children: embReady === true
                      ? `${emb.dir || ''}${Array.isArray(emb.files) && emb.files.length ? ` · ${emb.files.join(', ')}` : ''}`
                      : embReady === false
                        ? [emb.reason, emb.dir].filter(Boolean).join(' · ') || lx('未检测到可用的 Qwen3-0.6B ONNX 模型')
                        : lx('当前后端未上报 embedding 状态')
                  })
                ]
              }),
              jsxs('div', {
                className: 'emg-status-box',
                children: [
                  jsxs('div', {
                    className: 'emg-row',
                    children: [
                      jsx('strong', { children: lx('决策后端（decision）') }),
                      jsx('span', { className: 'emg-grow' }),
                      jsx('span', {
                        className: `emg-tag ${chain.length > 0 ? 'ok' : 'warn'}`,
                        children: chain.length > 0 ? flx('已配置 ({0})', chain.length) : lx('未配置')
                      })
                    ]
                  }),
                  jsx('div', {
                    className: 'emg-sub emg-mono',
                    style: { marginTop: 4, overflowWrap: 'anywhere' },
                    children: chain.length > 0
                      ? flx('链路：{0}', chain.join(' → '))
                      : decisionUrl
                        ? flx('decision.backends 为空（当前将回退单端点 {0}）', decisionUrl)
                        : lx('decision.backends 为空（尚未启用任何决策后端）')
                  })
                ]
              })
            ]
          }),

          jsxs('div', {
            className: 'emg-row wrap',
            style: { marginTop: 10, alignItems: 'flex-end' },
            children: [
              jsxs('div', {
                className: 'emg-grow',
                children: [
                  jsx('span', { className: 'emg-label', children: lx('下载镜像（HuggingFace Mirror）') }),
                  jsx(Select, {
                    value: activeMirrorId,
                    onChange: setMirrorId,
                    options: mirrorOptions,
                  })
                ]
              }),
              activeMirrorId === '__custom__'
                ? jsxs('div', {
                    className: 'emg-grow',
                    children: [
                      jsx('span', { className: 'emg-label', children: lx('自定义镜像地址（endpoint）') }),
                      jsx('input', { className: 'emg-in', style: { width: '100%' }, placeholder: 'https://hf-mirror.com', value: customMirror, onChange: (event) => setCustomMirror(event.target.value) })
                    ]
                  })
                : null
            ]
          }),

          jsxs('div', {
            className: 'emg-explain',
            children: [
              jsx('div', { children: lx('安装体积与行为说明：') }),
              jsxs('ul', {
                children: [
                  jsx('li', { children: flx('向量模型（Qwen3-0.6B ONNX）：约 {0}。', qwenSizeText) }),
                  jsx('li', { children: levSizeText ? flx('决策模型（Lev）：约 {0}（{1}）；llama.cpp 运行时大小取决于本机平台与硬件加速。', levSizeText, levDesc) : lx('决策模型（Lev）：大小取决于预设与量化版本；llama.cpp 运行时大小取决于本机平台与硬件加速。') }),
                  jsx('li', { children: lx('推荐配置（recommended）：一键安装向量模型 + 运行时 + 决策模型，并默认自动激活加入 decision.backends。') }),
                  jsx('li', { children: lx('仅向量模型（embedding_only）：仅安装 Qwen3-0.6B ONNX（约 0.63 GB），适合低配置主机或搭配外部/云端决策服务。') }),
                ]
              })
            ]
          }),

          jsxs('div', {
            className: 'emg-row wrap',
            style: { marginTop: 10 },
            children: [
              models.data && !canQuickSetup && jsx('span', { className: 'sub', children: lx('请升级 daemon 以启用向量安装与推荐配置。') }),
               jsx(Btn, { primary: true, disabled: busy || running || !canQuickSetup, onClick: installRecommended, children: running ? t('安装中…') : lx('推荐安装（recommended）') }),
              jsx(Btn, { disabled: busy || running || !canQuickSetup, onClick: installEmbeddingOnly, children: lx('仅安装向量模型（embedding_only）') }),
            ]
          }),

          jsxs('div', {
            style: { marginTop: 12 },
            children: [
              jsxs('div', {
                className: 'emg-row wrap',
                children: [
                  stepText ? jsx('span', { className: 'emg-tag info', children: stepText }) : null,
                  jsx('span', {
                    className: 'emg-sub emg-grow',
                    children: current
                      ? `${stateLabel}${current.phase ? ` · ${current.phase}` : ''}${current.error ? ` · ${current.error}` : ''}`
                      : t('空闲')
                  }),
                  fileLabel ? jsx('code', { className: 'emg-mono', children: fileLabel }) : null,
                  jsx('span', {
                    className: 'emg-sub emg-mono',
                    children: current && current.total
                      ? `${sizeMb(current.done || 0)} / ${sizeMb(current.total)} (${pct}%)`
                      : current && current.done
                        ? sizeMb(current.done)
                        : current && current.elapsed
                          ? `${current.elapsed}s`
                          : ''
                  })
                ]
              }),
              jsx('div', { className: 'emg-bar', style: { marginTop: 6 }, children: jsx('i', { style: { width: `${pct}%` } }) })
            ]
          })
        ]
      }),

      jsxs('div', {
        className: 'emg-grid c2',
        children: [
          jsx(Card, {
            title: t('运行时'),
            children: jsxs('div', {
              children: [
                llama.build
                  ? jsxs('div', {
                      children: [
                        jsxs('div', { children: ['llama.cpp ', jsx('b', { children: llama.build }), llama.asset ? ` · ${llama.asset}` : ''] }),
                        jsx('div', { className: 'emg-sub emg-mono emg-trunc', children: llama.binary || '' })
                      ]
                    })
                  : jsx('div', { className: 'emg-sub', children: lx('还没装 llama.cpp（可用快速配置或下方高级选项按硬件自动选包）') }),
              ]
            })
          }),
          jsx(Card, {
            title: t('已装模型'),
            children: jsxs('div', {
              children: [
                emb ? jsx('div', {
                  className: 'emg-sub',
                  style: { marginBottom: 6 },
                  children: emb.ready ? flx('向量模型已就绪：{0}', emb.dir || '') : flx('向量模型未就绪：{0}', emb.reason || '')
                }) : null,
                (models.data && models.data.models || []).length
                  ? models.data.models.map((item) =>
                      jsxs(
                        'div',
                        {
                          className: 'emg-line first',
                          children: [
                            jsx('span', { className: 'emg-grow emg-mono emg-trunc', children: `${item.repo}/${item.file}` }),
                            jsx('span', { className: 'emg-mono', children: sizeGb(item.size) })
                          ]
                        },
                        `${item.repo}/${item.file}`
                      )
                    )
                  : jsx('div', { className: 'emg-sub', children: t('没有 GGUF') })
              ]
            })
          })
        ]
      }),

      jsx(Card, {
        children: jsxs('details', {
          className: 'emg-details',
          style: { marginTop: 0 },
          children: [
            jsx('summary', { children: lx('极客 / 高级选项（自定义 repo / 量化、llama.cpp URL、独立安装）') }),
            jsxs('div', {
              style: { marginTop: 10 },
              children: [
                jsxs('div', {
                  className: 'emg-row',
                  style: { flexWrap: 'wrap', alignItems: 'flex-end' },
                  children: [
                    jsxs('div', {
                      className: 'emg-grow',
                      children: [
                        jsx('span', { className: 'emg-label', children: t('后端名') }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: name, onChange: (event) => setName(event.target.value) })
                      ]
                    }),
                    jsxs('div', {
                      className: 'emg-grow',
                      children: [
                        jsx('span', { className: 'emg-label', children: 'HuggingFace repo' }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: repo, onChange: (event) => setRepo(event.target.value) })
                      ]
                    }),
                    jsxs('div', {
                      style: { width: 120 },
                      children: [
                        jsx('span', { className: 'emg-label', children: t('量化') }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: quant, onChange: (event) => setQuant(event.target.value) })
                      ]
                    })
                  ]
                }),
                jsxs('div', {
                  style: { marginTop: 8 },
                  children: [
                    jsx('span', { className: 'emg-label', children: lx('自定义 llama.cpp URL（留空则按硬件自动匹配）') }),
                    jsx('input', { className: 'emg-in', style: { width: '100%' }, placeholder: 'https://github.com/ggml-org/llama.cpp/releases/download/...', value: llamaUrl, onChange: (event) => setLlamaUrl(event.target.value) })
                  ]
                }),
                jsxs('div', {
                  className: 'emg-row wrap',
                  style: { marginTop: 10 },
                  children: [
                    jsxs('label', {
                      className: 'emg-row',
                      style: { gap: 6 },
                      children: [
                        jsx('input', { type: 'checkbox', checked: autoActivate, onChange: (event) => setAutoActivate(event.target.checked) }),
                        jsx('span', { className: 'emg-sub', children: lx('装完自动激活加入链路（auto_activate）') })
                      ]
                    }),
                    jsxs('label', {
                      className: 'emg-row',
                      style: { gap: 6 },
                      children: [
                        jsx('input', { type: 'checkbox', checked: skipLlama, onChange: (event) => setSkipLlama(event.target.checked) }),
                        jsx('span', { className: 'emg-sub', children: t('跳过 llama.cpp（我已经有）') })
                      ]
                    }),
                    jsxs('label', {
                      className: 'emg-row',
                      style: { gap: 6 },
                      children: [
                        jsx('input', { type: 'checkbox', checked: force, onChange: (event) => setForce(event.target.checked) }),
                        jsx('span', { className: 'emg-sub', children: lx('覆盖已有 pack（force）') })
                      ]
                    }),
                    jsx('span', { className: 'emg-grow' }),
                    jsx(Btn, { disabled: busy || running, onClick: installRuntime, children: t('下载 / 更新 llama.cpp') }),
                    jsx(Btn, { primary: true, disabled: busy || running, onClick: installModel, children: running ? t('安装中…') : t('安装 GGUF + 生成 pack') })
                  ]
                })
              ]
            })
          ]
        })
      })
    ]
  })
}

/* ------------------------------------------------------------------ 调度 */

const PRESETS = {
  light: { heads_vec_top_k: 5, session_heads_top_k: 3, unclosed_lessons: 1, decision_skeleton: 3, cross_top_k: 1 },
  normal: { heads_vec_top_k: 10, session_heads_top_k: 10, unclosed_lessons: 2, decision_skeleton: 5, cross_top_k: 3 },
  deep: { heads_vec_top_k: 20, session_heads_top_k: 15, unclosed_lessons: 3, decision_skeleton: 8, cross_top_k: 5 }
}

const FIELDS = [
  ['heads_vec_top_k', t('Tier1 · 向量近邻 top-k'), 1],
  ['heads_cos_min', t('Tier1 · 余弦下限'), 0.05],
  ['session_heads_top_k', t('Tier2 · 同会话最近 top-k'), 1],
  ['session_recent', t('Tier2 · 同会话近期事件数'), 1],
  ['unclosed_lessons', t('Tier2 · 未闭环教训'), 1],
  ['decision_skeleton', t('Tier2 · 决策骨架'), 1],
  ['cross_top_k', t('Tier3 · 跨项目 top-k'), 1],
  ['cross_cos_min', t('Tier3 · 余弦下限'), 0.05]
]

const ACCEPT_FIELDS = [
  ['margin', '全局 margin'],
  ['min_conf_change', '改变最低置信度'],
  ['min_conf_negate', '否定最低置信度'],
  ['min_conf_repeat', '重复最低置信度'],
  ['min_conf_because', '因为最低置信度'],
  ['min_conf_refine', '细化最低置信度']
]

const DEFAULTS = {
  heads_vec_top_k: 10,
  heads_cos_min: 0.35,
  margin: 0.15,
  min_conf_change: 0, min_conf_negate: 0, min_conf_repeat: 0, min_conf_because: 0, min_conf_refine: 0,
  session_heads_top_k: 10,
  session_recent: 3,
  unclosed_lessons: 2,
  decision_skeleton: 5,
  cross_top_k: 3,
  cross_cos_min: 0.7,
  poll_seconds: 60,
  schedule: 'interval',
  schedule_at: '03:30',
  schedule_weekday: 0
}

/* String-valued schedule fields; everything else in DEFAULTS is a number. */
const TEXT_KEYS = ['schedule', 'schedule_at']
const MODES = ['immediate', 'interval', 'daily', 'weekly', 'off']
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

/* 每个模式真正需要的字段：只有每天 / 每周才显示并校验时间，其余模式隐藏时间。 */
const SCHEDULE_FIELDS = Object.freeze({
  immediate: [],
  interval: ['poll'],
  daily: ['at'],
  weekly: ['at', 'wd'],
  off: []
})
const scheduleFields = (mode) => SCHEDULE_FIELDS[mode] || []
const timeValue = (value) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(value == null ? '' : value).trim())


const fillText = (translate, text, ...args) => translate(text).replace(/\{(\d+)\}/g, (m, i) => args[+i] ?? m);
function recalText(r, tr) {
  const f = (text, ...args) => fillText(tr, text, ...args);
  return ['改变', '否定', '重复', '因为', '细化'].map((rel) => f('{0}：新增 {1}，删除 {2}', tr(rel), r.added?.[rel] ?? '—', r.removed?.[rel] ?? '—')).concat([
    f('置信度更新的边：{0}', r.confidence_updates ?? '—'), f('跳过的事件对：{0}', r.skipped ?? '—'), f('未覆盖的 Jev 边：{0}', r.uncovered_jev_edges ?? r.uncovered_edges ?? '—'), f('记录了人工删除的事件对：{0}', r.manual_deletion_pairs ?? '—'), ...(r.legacy_deletions_unknown ? [tr('旧版人工删除记录无法确认。')] : [])]).join('\n');
}
function backfillText(r, tr) {
  return fillText(tr, '历史事件 {0} 条；当前图观察到 {1} 个候选对。该观察值不是最终数量，也不是上限或下限；新边可能改变后续候选。', r.event_count ?? '—', r.observed_pairs ?? '—');
}
function progressText(p, tr) {
  const states = {idle:'尚无补算任务', pending:'等待中', running:'运行中', done:'已结束', error:'失败', completed:'已完成', stopped:'已停止', 'jev-unavailable':'模型不可用', 'jev-error':'模型判定失败'};
  const state = p?.result?.status || p?.state || 'idle';
  return fillText(tr, '补算状态：{0}；已判 {1} 对，新增 {2} 条边', tr(states[state] || state), p?.pairs ?? 0, p?.edges ?? 0) + (p?.error ? '\n' + p.error : '');
}

function Schedule({ ctx, notify }) {
  const config = useFetch(ctx, '/api/config')
  const status = useFetch(ctx, '/api/status', 5000)
  const paused = Boolean(status.data && status.data.paused)
  const [pauseBusy, setPauseBusy] = useState(false)
  const [form, setForm] = useState({ ...DEFAULTS })
  const [busy, setBusy] = useState(false)
  const [previews, setPreviews] = useState({})
  const [conditional, setConditional] = useState(false)
  const conditionalRef = useRef(false)
  const [backfillProgress, setBackfillProgress] = useState(null)
  const formRef = useRef(form)
  formRef.current = form
  const seeded = useRef(false)

  useEffect(() => {
    let active = true, timer
    const poll = async () => {
      try {
        const data = await ctx.rest('/api/status')
        if (!active) return
        setBackfillProgress(data.backfill || { state: 'idle' })
      } catch (error) { if (active) notify(msg(error), 'err') }
    }
    poll()
    return () => { active = false; clearTimeout(timer) }
  }, [ctx])

  useEffect(() => {
    if (!['running', 'pending'].includes(backfillProgress?.state)) return
    let active = true
    const timer = setTimeout(async () => {
      try { const data = await ctx.rest('/api/status'); if (active) setBackfillProgress(data.backfill || { state: 'idle' }) }
      catch (error) { if (active) notify(msg(error), 'err') }
    }, 5000)
    return () => { active = false; clearTimeout(timer) }
  }, [ctx, backfillProgress])

  useEffect(() => {
    if (!config.data || seeded.current) return
    const edges = ((config.data.effective || {}).edges) || {}
    const next = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS)) if (edges[key] !== undefined && edges[key] !== null) next[key] = edges[key]
    setForm(next)
    seeded.current = true
  }, [config.data])

  const preset = (values) => { setForm((old) => ({ ...old, ...values })); setPreviews({}) }
  const edit = (key, value) => { setForm((old) => ({ ...old, [key]: value })); setPreviews({}) }
  const togglePause = async () => {
    setPauseBusy(true)
    try {
      const want = !paused
      await ctx.rest('/api/pause', { method: 'POST', body: { paused: want } })
      notify(want ? t('已暂停：这一轮停下后不再开新的一轮') : t('已继续：按调度恢复'), 'ok')
      status.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setPauseBusy(false)
    }
  }
  const edgeValues = (source = form) => {
    const storedEdges = ((config.data || {}).effective || {}).edges || {}
    const storedAt = String(storedEdges.schedule_at == null ? '' : storedEdges.schedule_at).trim()
    const typedAt = String(source.schedule_at == null ? '' : source.schedule_at).trim()
    // 时间字段只在每天 / 每周里出现：那里必须自己填一个合法时刻，清空就提示，不偷偷替换
    // 成默认值。立即执行 / 间隔 / 关闭里保留已存的有效时间；已存值本身不合法才退回默认，
    // 也不因此拦住非定时模式的保存。
    const wantsTime = scheduleFields(source.schedule).includes('at')
    const scheduleAt = wantsTime
      ? typedAt
      : (timeValue(typedAt) ? typedAt : timeValue(storedAt) ? storedAt : DEFAULTS.schedule_at)
    const edges = {}
    for (const key of Object.keys(DEFAULTS)) {
      if (key === 'schedule_at') { edges[key] = scheduleAt; continue }
      if (TEXT_KEYS.includes(key)) { edges[key] = String(source[key] ?? DEFAULTS[key]); continue }
      const value = Number(source[key])
      if (String(source[key]).trim() === '' || !Number.isFinite(value) || value < 0 ||
          (ACCEPT_FIELDS.some(([name]) => name === key) && value > 1)) throw new Error(t('请输入有效数值（置信度与 margin 为 0–1）'))
      edges[key] = value
    }
    if (!MODES.includes(edges.schedule)) throw new Error(t('运行模式无效'))
    if (!timeValue(edges.schedule_at)) throw new Error(t('时间要写成 HH:MM'))
    if (!(edges.schedule_weekday >= 0 && edges.schedule_weekday <= 6)) throw new Error(t('星期要在 0–6'))
    return edges
  }
  const candidateEdges = (edges) => Object.fromEntries(Object.entries(edges).filter(([key]) => !ACCEPT_FIELDS.some(([name]) => name === key) && !['poll_seconds', 'schedule', 'schedule_at', 'schedule_weekday'].includes(key)))
  const acceptanceEdges = (edges) => Object.fromEntries(ACCEPT_FIELDS.map(([key]) => [key, edges[key]]))
  const preview = async (kind) => {
    setBusy(true)
    setPreviews((old) => ({ ...old, [kind]: null }))
    try {
      const values = edgeValues()
      const edges = kind === 'recalibrate' ? acceptanceEdges(values) : candidateEdges(values)
      const historical_scale = kind === 'recalibrate' && conditionalRef.current ? 'conditional' : null
      const path = kind === 'recalibrate' ? '/api/recalibrate/preview' : '/api/backfill/preview'
      const result = await ctx.rest(path, { method: 'POST', body: kind === 'recalibrate' ? { edges, historical_scale } : { edges } })
      if (!result || !result.token) throw new Error(t('预览未返回令牌，无法应用'))
      const current = edgeValues(formRef.current)
      if (JSON.stringify(edges) !== JSON.stringify(kind === 'recalibrate' ? acceptanceEdges(current) : candidateEdges(current))) throw new Error(t('参数已改变，请重新预览'))
      if (kind === 'recalibrate' && historical_scale !== (conditionalRef.current ? 'conditional' : null)) throw new Error(t('参数已改变，请重新预览'))
      setPreviews((old) => ({ ...old, [kind]: { result, edges, historical_scale } }))
    } catch (error) { notify(msg(error), 'err') } finally { setBusy(false) }
  }
  const apply = async (kind) => {
    const p = previews[kind]
    if (!p || !confirm(t('确认应用历史操作？此操作不会保存未来设置。'))) return
    setBusy(true)
    try {
      const values = edgeValues()
      if (JSON.stringify(p.edges) !== JSON.stringify(kind === 'recalibrate' ? acceptanceEdges(values) : candidateEdges(values))) throw new Error(t('参数已改变，请重新预览'))
      if (kind === 'recalibrate' && p.historical_scale !== (conditionalRef.current ? 'conditional' : null)) throw new Error(t('参数已改变，请重新预览'))
      const path = kind === 'recalibrate' ? '/api/recalibrate/apply' : '/api/backfill/start'
      const result = await ctx.rest(path, { method: 'POST', body: kind === 'recalibrate' ? { edges: p.edges, token: p.result.token, historical_scale: p.historical_scale } : { edges: p.edges, token: p.result.token } })
      setPreviews((old) => ({ ...old, [kind]: null }))
      if (kind === 'backfill') setBackfillProgress(result.backfill || { state: 'running' })
      else setPreviews((old) => ({ ...old, recalibrate: { result, edges: p.edges, applied: true } }))
      notify(t('请求已提交'), 'ok')
    } catch (error) { notify(msg(error), 'err') } finally { setBusy(false) }
  }

  const save = async () => {
    setBusy(true)
    try {
      const edges = edgeValues()
      await ctx.rest('/api/config', { method: 'POST', body: { edges } })
      setPreviews({})
      notify(t('已保存；下一轮 pass 用新值'), 'ok')
      seeded.current = false
      config.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  /* 关系接受条件 is what every *later* edge is judged by, so it gets its own button: the
     candidate-count save above writes these too, but "did I save the rule?" was unanswerable
     there. This one sends the acceptance fields only (margin + the five minimum confidences). */
  const savedEdges = (config.data && config.data.effective && config.data.effective.edges) || {}
  const acceptanceDirty = ACCEPT_FIELDS.some(([key]) => Number(form[key]) !== Number(savedEdges[key] ?? DEFAULTS[key]))
  const saveAcceptance = async () => {
    setBusy(true)
    try {
      const values = edgeValues()
      await ctx.rest('/api/config', { method: 'POST', body: { edges: acceptanceEdges(values) } })
      setPreviews({})
      notify(t('接受条件已保存：之后的连边按该标准判定'), 'ok')
      seeded.current = false
      config.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const reset = async () => {
    setBusy(true)
    try {
      if (!config.data) throw new Error(t('配置尚未加载'))
      if (!((config.data.overrides || {}).edges)) { setPreviews({}); seeded.current = false; config.reload(); return }
      await ctx.rest('/api/config', { method: 'POST', body: { edges: Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, null])) } })
      setPreviews({})
      notify(t('已恢复默认（清掉 settings.yaml 里的覆盖）'), 'ok')
      seeded.current = false
      config.reload()
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  return jsxs('div', { className: 'emg-page',
    children: [
      jsx(Card, {
        title: t('自动运行'),
        right: jsx('span', { className: 'emg-sub', children: paused ? t('已暂停（不开新的一轮）') : t('运行中') }),
        children: jsxs('div', {
          children: [
            jsx('div', { className: 'emg-grid c3', children: [
              jsxs('label', { children: [
                jsx('span', { className: 'emg-label', children: t('什么时候算') }),
                jsx(Select, {
                  value: form.schedule,
                  onChange: (value) => edit('schedule', value),
                  options: [
                    { value: 'immediate', label: t('新事件到达后立即执行') },
                    { value: 'interval', label: t('每 N 分钟检查一次（有新事件才跑）') },
                    { value: 'daily', label: t('每天固定时间') },
                    { value: 'weekly', label: t('每周固定一天') },
                    { value: 'off', label: t('关闭自动运行（只用按钮）') }
                  ]
                })
              ] }, 'mode'),
              form.schedule === 'interval'
                ? jsxs('label', { children: [
                    jsx('span', { className: 'emg-label', children: t('间隔（秒）') }),
                    jsx('input', { className: 'emg-in', type: 'number', min: 5, value: form.poll_seconds, onChange: (event) => edit('poll_seconds', event.target.value) })
                  ] }, 'poll')
                : form.schedule === 'daily' || form.schedule === 'weekly'
                  ? jsxs('label', { children: [
                      jsx('span', { className: 'emg-label', children: t('时间') }),
                      jsx('input', { className: 'emg-in', type: 'time', value: form.schedule_at, onChange: (event) => edit('schedule_at', event.target.value) })
                    ] }, 'at')
                  : null,
              form.schedule === 'weekly'
                ? jsxs('label', { children: [
                    jsx('span', { className: 'emg-label', children: t('星期') }),
                    jsx(Select, {
                      value: String(form.schedule_weekday),
                      onChange: (value) => edit('schedule_weekday', value),
                      options: WEEKDAYS.map((label, index) => ({ value: String(index), label: t(label) }))
                    })
                  ] }, 'wd')
                : null
            ]}),
            jsx('div', { className: 'emg-sub', children: t('暂停后任何模式都不再开新的一轮：正在跑的那一轮会在当前这一对结束后停下，暂停状态存在数据库里，重启 daemon 也不会自己恢复，直到点「继续判断」。') }),
            jsxs('div', { className: 'emg-row', style: { marginTop: 12 }, children: [
              jsx(Btn, { primary: true, disabled: busy, onClick: save, children: t('保存自动运行设置') }),
              jsx(Btn, { danger: !paused, disabled: pauseBusy, onClick: togglePause, children: paused ? t('继续判断') : t('暂停全部判断') })
            ]})
          ]
        })
      }),

      jsx(Card, {
        title: t('预设（每轮问多少对）'),
        children: jsxs('div', {
          className: 'emg-row wrap',
          children: [
            jsx(Btn, { onClick: () => preset(PRESETS.light), children: t('轻') }, 'light'),
            jsx(Btn, { onClick: () => preset(PRESETS.normal), children: t('标准（默认）') }, 'normal'),
            jsx(Btn, { onClick: () => preset(PRESETS.deep), children: t('深') }, 'deep'),
            jsx('span', { className: 'emg-grow' }),
            jsx('span', { className: 'emg-sub', children: t('候选来源会去重，实际数量未知；每对 8 秒仅供参考，当前模型速度未知。') })
          ]
        })
      }),

      jsx(Card, {
        title: t('候选选择与成本'),
        children: jsxs('div', {
          children: [
            jsx('div', {
              className: 'emg-grid c3',
              children: FIELDS.map(([key, label, step]) =>
                jsx('div', {
                  children: [
                    jsx('span', { className: 'emg-label', children: t(label) }),
                    jsx('input', {
                      className: 'emg-in',
                      style: { width: '100%' },
                      type: 'number',
                      step,
                      min: 0,
                      value: form[key],
                      onChange: (event) => edit(key, event.target.value)
                    })
                  ]
                }, key)
              )
            }),
            jsx('div', { className: 'emg-sub', children: t('保存未来设置会同时保存候选数量和关系规则；历史操作不会保存未来设置。') }),
            jsxs('div', {
              className: 'emg-row',
              style: { marginTop: 12, flexWrap: 'wrap' },
              children: [
                jsx(Btn, { primary: true, disabled: busy, onClick: save, children: t('仅保存未来设置') }),
                jsx(Btn, { disabled: busy, onClick: reset, children: t('恢复调度默认值') }),
                jsx('span', { className: 'emg-sub emg-mono emg-trunc', children: (config.data && config.data.file) || t('（无配置文件）') })
              ]
            })
          ]
        })
      }),

      jsx(Card, {
        title: t('关系接受条件'),
        right: jsx('span', { className: 'emg-sub', children: acceptanceDirty ? t('有未保存的改动') : t('已保存') }),
        children: jsxs('div', {
          children: [
            jsx('div', { className: 'emg-grid c3', children: ACCEPT_FIELDS.map(([key, label]) =>
              jsxs('label', { children: [jsx('span', { className: 'emg-label', children: t(label) }),
                jsx('input', { className: 'emg-in', type: 'number', min: 0, max: 1, step: 0.01,
                  value: form[key], onChange: (event) => edit(key, event.target.value) })] }, key)) }),
            jsxs('div', {
              className: 'emg-row wrap',
              style: { marginTop: 12 },
              children: [
                jsx(Btn, { primary: true, disabled: busy, onClick: saveAcceptance, children: t('保存接受条件') }),
                jsx('span', { className: 'emg-sub emg-grow', children: t('保存后，从下一轮 pass 起的连边一律按这里的 margin 与最低置信度判定；已有边不动（要改历史就用下面的重校准预览）。') })
              ]
            })
          ]
        })
      }),
      ...['recalibrate', 'backfill'].map((kind) => jsx(Card, {
        title: t(kind === 'recalibrate' ? '历史关系重校准' : '历史候选补算'),
        children: jsxs('div', { children: [
          jsx('div', { className: 'emg-sub', children: t(kind === 'recalibrate'
            ? '只重判已有概率的关系；无法使用的记录会跳过。预览不会修改历史。'
            : '重新选择历史候选需要 Jev 模型判定；耗时和成本不确定。预览不会启动任务。') }),
          kind === 'recalibrate' ? jsx('div', { className: 'emg-sub', children: t('历史概率格式有歧义，模型来源未知。部分后端输出条件概率，但不能假设其他后端相同。默认跳过条件形式；仅在确认后勾选，选择只影响条件形式的记录。') }) : null,
          kind === 'recalibrate' ? jsxs('label', { children: [jsx('input', { type: 'checkbox', checked: conditional, onChange: (event) => { conditionalRef.current = event.target.checked; setConditional(event.target.checked); setPreviews((old) => ({ ...old, recalibrate: null })) } }), ' ', t('将条件形式的历史概率按条件概率处理')] }) : null,
          kind === 'backfill' ? jsx('div', { className: 'emg-sub', children: t('补算使用已保存的关系阈值，不使用未保存的阈值编辑；候选参数使用当前表单。') }) : null,
          jsxs('div', { className: 'emg-row wrap', style: { marginTop: 8 }, children: [
            jsx(Btn, { disabled: busy, onClick: () => preview(kind), children: t('预览历史') }),
            jsx(Btn, { disabled: busy || !previews[kind] || previews[kind].applied, onClick: () => apply(kind), children: t(kind === 'recalibrate' ? '应用历史重校准' : '启动历史候选补算') })
          ] }),
          previews[kind] ? jsx('pre', { className: 'emg-log', children: kind === 'recalibrate' ? recalText(previews[kind].result, t) : backfillText(previews[kind].result, t) }) : null,
          kind === 'backfill' && backfillProgress ? jsxs('div', { children: [
            jsx('span', { className: 'emg-sub', children: progressText(backfillProgress, t) }),
            ['running', 'pending'].includes(backfillProgress.state) ? jsx(Btn, { disabled: busy, onClick: async () => { try { await ctx.rest('/api/stop', { method: 'POST', body: {} }); notify(t('已请求停止：本轮做完手上这一对就停'), 'ok') } catch (error) { notify(msg(error), 'err') } }, children: t('停止补算') }) : null
          ] }) : null
        ] })
      }, kind)),
      jsx(Card, {
        title: t('说明'),
        children: jsx('div', { className: 'emg-sub', children: t('Tier1 = 全局向量近邻；Tier2 = 同会话近期 + 未闭环教训 + 决策骨架；Tier3 = 跨项目。改的是 ~/.hermes/eventmem/settings.yaml，下一轮 pass 生效。') })
      })
    ]
  })
}

/* ------------------------------------------------------------------ 日志 */

function GraphTab({ notify, themeMode, intent }) {
  const shared = globalThis.__eventmemGraph
  if (!shared || !shared.GraphPage || !shared.ctx) {
    return jsx(Card, {
      title: t('图谱'),
      children: jsxs('div', {
        children: [
          jsx(Note, {
            text: t('没有找到 eventmem-graph 插件：它没装、没启用，或者加载顺序早于本页。\n图谱页现在只有这一个入口，插件要留着（它不再有自己的按钮和页面）。\n启用办法：hermes plugins enable eventmem-graph，然后在 app 里 Reload desktop plugins。'),
            kind: 'err'
          }),
          jsxs('div', {
            className: 'emg-row',
            style: { marginTop: 10 },
            children: [jsx(Btn, { onClick: () => { notify(t('重新加载中…')); host.navigate(PAGE) }, children: t('重新加载这一页') })]
          })
        ]
      })
    })
  }
  return jsx('div', { className: 'emg-graph', children: jsx(shared.GraphPage, { ctx: shared.ctx, themeMode, intent }) })
}

function ConnectionStatus({ ctx, health }) {
  const [result, setResult] = useState(health || null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const test = async () => {
    setBusy(true)
    setError('')
    try { setResult(await ctx.rest('/api/health')) }
    catch (error) { setResult(null); setError(msg(error)) }
    finally { setBusy(false) }
  }
  return jsxs(Card, { title:t('连接'), children:[
    jsx('p', { className:'emg-sub', children:LANG === 'en' ? 'Hermes connects through its authenticated dashboard proxy. The daemon address and credentials are configured on the Hermes host.' : 'Hermes 通过已认证的 dashboard 代理连接；地址和认证在 Hermes 宿主配置。' }),
    result ? jsx('p', { className:'emg-mono', children:`ok · PID ${NI(result.pid)} · ${NI(result.db)}` }) : null,
    error ? jsx(Note, { kind:'err', text:error }) : null,
    jsx(Btn, { disabled:busy, onClick:test, children:LANG === 'en' ? 'Test connection' : '连接测试' })
  ] })
}

function Console({ ctx }) {
  const [configVersion, setConfigVersion] = useState(0)
  const configChanged = useCallback(() => setConfigVersion(version => version + 1), [])
  const [note, setNote] = useState({ text: '', kind: '' })
  const health = useFetch(ctx, '/api/health', 5000)
  const status = useFetch(ctx, '/api/status', 1500)
  const api = useCallback((path, body) => ctx.rest(`/api/${path}`, body === undefined ? undefined : { method:'POST', body }), [ctx])
  const i18n = useFetch(ctx, '/api/i18n')
  const rootRef = useRef(null)
  const { mode, cycleTheme } = useConsoleTheme(React, rootRef, 'hermes')
  const noteTimer = useRef(0)
  const [restartState, setRestartState] = useState('')
  const [restartPending, setRestartPending] = useState(false)
  const restartRef = useRef(null)

  // Module-level on purpose (see the i18n block): every child render happens after this
  // line, and `t()` is also called from module-scope tables. One assignment is enough.
  if (i18n.data) {
    LANG = i18n.data.lang || 'zh'
    MAP = i18n.data.map || {}
  }

  const notify = useCallback((text, kind) => {
    setNote({ text: String(text || ''), kind: kind || '' })
    if (noteTimer.current) window.clearTimeout(noteTimer.current)
    noteTimer.current = window.setTimeout(() => setNote({ text: '', kind: '' }), kind === 'err' ? 9000 : 4000)
  }, [])

  useEffect(
    () => () => {
      if (noteTimer.current) window.clearTimeout(noteTimer.current)
    },
    []
  )

  // 重启后 instance_id 会变：这是唯一可靠的「服务真的换了」判据（pid 可能被 systemd
  // 复用，ok 也不代表是新进程）。pending 期间继续 5 s 轮询 health，变了就收工。
  useEffect(() => {
    const pending = restartRef.current
    const instance = health.data && health.data.instance_id
    if (!pending || !instance || instance === pending.instanceId) return
    restartRef.current = null
    setRestartPending(false)
    setRestartState(t('服务已重启'))
  }, [health.data && health.data.instance_id])

  useEffect(() => () => { restartRef.current = null }, [])

  const requestRestart = async () => {
    if (restartPending || !health.data || !health.data.instance_id) return
    const pending = { instanceId: health.data.instance_id }
    restartRef.current = pending
    setRestartPending(true)
    setRestartState(t('正在请求重启…'))
    try {
      await ctx.rest('/api/restart', { method: 'POST', body: {} })
      if (restartRef.current === pending) setRestartState(t('正在等待服务重启…'))
    } catch (error) {
      if (restartRef.current !== pending) return
      const text = msg(error)
      // 服务端明确拒绝（例如当前托管方式不支持重启）：不会再有新的 instance，直接收工。
      if (/unavailable|unsupported|503/i.test(text)) {
        restartRef.current = null
        setRestartPending(false)
        setRestartState(text)
        return
      }
      // 连接被掐断也可能是重启已经开始了，继续等 health。
      setRestartState(t('重启请求未完成，请检查服务状态。') + ' ' + text)
    }
    if (restartRef.current !== pending) return
    window.setTimeout(() => {
      if (restartRef.current !== pending) return
      restartRef.current = null
      setRestartPending(false)
      setRestartState(t('暂未确认服务重启，请检查服务状态。'))
    }, 120000)
  }

  const refreshAll = useCallback(() => {
    health.reload()
    status.reload()
    configChanged()
  }, [health.reload, status.reload, configChanged])

  const renderControl = drawer => {
    if (drawer.id === 'connection') return jsx(ConnectionStatus, { ctx, health:health.data })
    if (drawer.id === 'schedule') return jsx(Schedule, { ctx, notify })
    if (drawer.id === 'backends' || drawer.pack) return jsx(Backends, { ctx, notify, packName:drawer.pack?.name, configChanged, onRefreshAll:refreshAll })
    return jsx(Models, { ctx, notify, model:drawer.model, configChanged, status:status.data, onRefreshAll:refreshAll })
  }
  return jsxs('div', {
    className: 'emg em-console', ref: rootRef,
    children: [
      jsx(ConsoleSpaces, { api, t, language:LANG, host:'hermes', mode, cycleTheme, health:health.data, status:status.data,
        offline:Boolean(health.error), restart:requestRestart, restartPending, restartState, notify, configVersion, renderControl,
        onboardingReady:Boolean(health.data && !health.error && (i18n.data || i18n.error)),
        renderGraph:intent => jsx(GraphTab, { notify, themeMode:mode, intent }) }),
      note.text ? jsx('aside', { className:'emg-toast', role:'status', children:jsx(Note, { text:note.text, kind:note.kind }) }) : null,
    ]
  })
}

function Chip() {
  const launcherRef = useRef(null)
  useConsoleTheme(React, launcherRef, 'hermes')
  return jsx(Tip, {
    label: t('记忆后台') + ' · ' + (LANG === 'en' ? 'Archive / Star chart / Engine' : '档案 / 星图 / 引擎'),
    children: jsx('button', {
      type: 'button',
      className: 'emg-chipbar em-console-launcher', ref: launcherRef,
      onClick: () => {
        haptic('tap')
        host.navigate(PAGE)
      },
      children: jsxs('span', {
        children: [jsx('span', { className: 'emg-gear', children: '⚙' }), jsx('span', { children: t('记忆后台') })]
      })
    })
  })
}

export default {
  id: ID,
  name: 'eventmem gui',
  description: 'eventmem 记忆后台：档案、星图与引擎。',
  register(ctx) {
    // The status-bar chip renders before the page does, so warm the dictionary here too —
    // otherwise an English app shows a Chinese chip until the page is opened.
    ctx
      .rest('/api/i18n')
      .then((data) => {
        LANG = (data && data.lang) || 'zh'
        MAP = (data && data.map) || {}
      })
      .catch(() => {})

    const style = document.createElement('style')
    style.dataset.plugin = ID
    style.textContent = CONSOLE_THEME_CSS + CSS + eventmemTheme['./spaces-css']
    document.head.append(style)
    ctx.onDispose(() => style.remove())

    ctx.register({
      id: 'eventmem-gui-page',
      area: ROUTES_AREA,
      title: '记忆后台',
      data: { path: PAGE },
      render: () => jsx(Console, { ctx })
    })
    ctx.register({
      id: 'eventmem-gui-chip',
      area: STATUSBAR_AREAS.right,
      order: 11,
      render: () => jsx(Chip, {})
    })
  }
}
