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
      return { mode, setMode, cycleTheme }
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
      flex: 1; min-width: 0; min-height: 0; display:flex; flex-direction:column; position:relative; isolation:isolate; overflow:clip; container:ems-workspace / inline-size;
      padding: var(--ems-gap); color:var(--em-text-primary); accent-color:var(--em-text-primary);
      font-variant-numeric: tabular-nums;
      background-color:var(--em-canvas-bg);
      background-image:linear-gradient(to right,var(--ems-grid) 1px,transparent 1px), linear-gradient(to bottom,var(--ems-grid) 1px,transparent 1px);
      background-position:50% 50%; background-size:30px 30px;
      font: 13px/1.5 var(--em-sans);
    }
    /* Static grain, rasterised once on the canvas layer; it never moves on its own. */
    .ems-workspace::before {
      content:''; position:absolute; inset:0; z-index:-1; pointer-events:none; opacity:var(--em-grain, .025);
      background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
      background-size:160px 160px;
    }
    /* One pre-rendered glow layer moved only by translate3d; opacity stays in 0.04–0.07. */
    .ems-ambient {
      position:absolute; left:0; top:0; width:520px; height:520px; margin:-260px 0 0 -260px; z-index:-1; pointer-events:none; border-radius:50%;
      background:radial-gradient(circle at center, var(--em-glow) 0%, color-mix(in srgb, var(--em-glow) 35%, transparent) 28%, transparent 68%);
      opacity:0; transition:opacity 320ms var(--ems-fluid); transform:translate3d(0,0,0);
    }
    .ems-ambient[data-on] {opacity:.06}
    .ems-workspace *, .ems-workspace *::before, .ems-workspace *::after {box-sizing:border-box}
    .ems-workspace button {font:inherit; color:inherit}
    .ems-workspace :focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
    .ems-command {
      position:relative; z-index:5; display:flex; align-items:center; gap:0;
      width:fit-content; max-width:100%; margin:0 auto; padding:6px 12px; min-height:49px; border:1px solid var(--em-border); border-radius:999px;
      background:var(--em-panel); box-shadow:var(--em-panel-shadow), var(--em-rim-top); flex:none;
    }
    .ems-identity,.ems-command-actions {--ems-id-gap:8px; display:flex; align-items:center; gap:var(--ems-id-gap); min-width:0}
    .ems-identity::after,.ems-command-actions::before {content:''; flex:none; width:1px; height:16px; border-radius:1px; background:color-mix(in srgb,var(--em-text-primary) 12%,transparent)}
    .ems-identity::after {width:0; margin-left:calc(-1 * var(--ems-id-gap)); margin-right:0; opacity:0; transition:width 460ms var(--ems-fluid), margin 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid)}
    .ems-command[data-expanded] .ems-identity::after {width:1px; margin-left:calc(10px - var(--ems-id-gap)); margin-right:10px; opacity:1}
    .ems-command-actions {justify-content:flex-end}
    .ems-island-menu {flex:none; width:0; min-width:0; overflow:hidden; opacity:0; pointer-events:none; transform:translate3d(-8px,0,0); margin-left:0; margin-right:0;
      transition:width 460ms var(--ems-fluid), margin-left 460ms var(--ems-fluid), margin-right 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid), transform 460ms var(--ems-fluid)}
    .ems-command[data-expanded] .ems-island-menu {width:var(--ems-menu-w,max-content); opacity:1; pointer-events:auto; transform:translate3d(0,0,0); margin-left:-20px; margin-right:-20px}
    .ems-island-menu-inner {display:flex; align-items:center; gap:10px; width:max-content; padding-inline:20px; transform:none; opacity:0;
      transition:opacity 220ms var(--ems-fluid)}
    .ems-command[data-expanded] .ems-island-menu-inner {opacity:1}
    .ems-command .ems-identity > .ems-status-capsule {padding:4px; gap:0; line-height:1; transition:padding 460ms var(--ems-fluid), gap 460ms var(--ems-fluid)}
    .ems-command[data-expanded] .ems-identity > .ems-status-capsule {padding:4px 10px; gap:6px}
    .ems-status-label {display:inline-block; max-width:120px; overflow:hidden; white-space:nowrap; opacity:1;
      transition:max-width 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid)}
    .ems-command:not([data-expanded]) .ems-status-label {max-width:0; opacity:0}
    .ems-brand {display:inline-block; max-width:90px; overflow:hidden; white-space:nowrap; font:700 12px/1 var(--em-mono); letter-spacing:.12em; opacity:1; transform:translate3d(0,0,0);
      transition:max-width 460ms var(--ems-fluid), margin 460ms var(--ems-fluid), opacity 220ms var(--ems-fluid), transform 460ms var(--ems-fluid)}
    .ems-command[data-expanded] .ems-brand {max-width:0; margin-right:calc(-1 * var(--ems-id-gap)); opacity:0; transform:translate3d(-8px,0,0)}
    .ems-dot {display:inline-block; height:7px; width:7px; flex:none; border-radius:50%; background:var(--em-text-weak)}
    .ems-dot[data-on] {background:var(--em-success); box-shadow:0 0 7px color-mix(in srgb,var(--em-success) 35%,transparent)}
    .ems-status-mark {position:relative; display:inline-flex; align-items:center; justify-content:center; width:13px; height:13px; flex:none; line-height:0}
    .ems-flow {position:absolute; inset:-3px; border-radius:50%; pointer-events:none; opacity:0; background:conic-gradient(from 0deg, transparent 0 55%, color-mix(in srgb,var(--em-success) 80%,transparent) 78%, transparent 88%); mask:radial-gradient(circle, transparent 56%, #000 60%); }
    .ems-identity > .ems-button[data-running] .ems-flow {opacity:.9; animation:ems-orbit 1.8s linear infinite}
    @keyframes ems-orbit {to {transform:rotate(360deg)}}
    @keyframes ems-breath {50% {box-shadow:0 0 0 4px color-mix(in srgb,var(--em-success) 15%,transparent)}}
    .ems-dot[data-pulse] {animation:ems-breath 300ms ease-out}
    .ems-button {appearance:none; display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:0; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); padding:5px 10px; cursor:pointer; white-space:nowrap; transition:transform 220ms var(--ems-spring),background-color 150ms,border-color 150ms}
    .ems-button:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint); transform:translate3d(0,-1.5px,0)}
    .ems-button:active:not(:disabled) {transform:scale(.95); transition-duration:80ms}
    .ems-button:disabled {opacity:.5; cursor:default}
    .ems-button.strong, .ems-button.strong:hover:not(:disabled) {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); box-shadow:inset 0 1px 0 rgba(255,255,255,.16), 0 2px 8px rgba(0,0,0,.22)}
    .ems-button[aria-pressed='true'] {background:var(--em-selected); border-color:var(--em-border-hover)}
    /* Liquid action feedback: busy collapses with a spinner, done pops with a check. */
    .ems-button[data-state] {position:relative; color:transparent !important}
    .ems-button[data-state] > * {opacity:0}
    .ems-button[data-state='busy'] {transform:scale(.94); padding-inline:14px}
    .ems-button[data-state='busy'][data-running]::before {content:''; position:absolute; left:50%; top:50%; width:13px; height:13px; margin:-6.5px 0 0 -6.5px; border-radius:50%; border:2px solid color-mix(in srgb,var(--em-primary-fg) 28%,transparent); border-top-color:var(--em-primary-fg); animation:ems-spin .75s linear infinite}
    .ems-button:not(.strong)[data-state='busy'][data-running]::before {border-color:color-mix(in srgb,var(--em-text-primary) 22%,transparent); border-top-color:var(--em-text-primary)}
    .ems-button[data-state='done'] {transform:scale(1.03); background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border))}
    .ems-button:not(.strong)[data-state='done'] {background:var(--em-surface); color:var(--em-text-primary); border-color:var(--em-border-hover)}
    .ems-button[data-state='done']::after {content:attr(data-done-label); position:absolute; inset:0; display:flex; align-items:center; justify-content:center; white-space:nowrap; color:var(--em-primary-fg); font-weight:600; animation:ems-done-pop 260ms var(--ems-spring) both}
    .ems-button:not(.strong)[data-state='done']::after {color:var(--em-text-primary)}
    @keyframes ems-spin {to {transform:rotate(360deg)}}
    @keyframes ems-done-pop {from {opacity:0; transform:scale(.82)} to {opacity:1; transform:scale(1)}}
    .ems-run-readout {appearance:none; display:inline-flex; align-items:center; overflow:hidden; max-width:0; padding:0; margin:0; border:1px solid transparent; border-radius:999px; background:transparent; opacity:0; white-space:nowrap; font:10px/1.4 var(--em-mono); font-variant-numeric:tabular-nums; color:var(--em-text-secondary); pointer-events:none; cursor:default; transition:max-width 260ms var(--ems-spring),opacity 180ms var(--ems-fluid),padding 260ms var(--ems-spring),border-color 160ms,background-color 160ms,transform 180ms var(--ems-spring),color 160ms}
    .ems-run-readout[data-running] {max-width:190px; padding:4px 9px; opacity:1; border-color:color-mix(in srgb,var(--em-success) 34%,var(--em-border)); color:var(--em-text-primary); pointer-events:auto; cursor:pointer}
    .ems-run-readout[data-running]:hover {border-color:color-mix(in srgb,var(--em-success) 68%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 13%,var(--em-surface)); transform:translate3d(0,-1px,0)}
    .ems-run-readout[data-running]:active {transform:scale(.96); transition-duration:80ms}
    .ems-run-readout[data-running]:focus-visible {outline:2px solid var(--em-accent); outline-offset:2px}
    .ems-queue {overflow:hidden; text-overflow:ellipsis; animation:ems-appear 250ms var(--ems-ease) both; font-size:11px !important}
    .ems-segments {position:relative; isolation:isolate; flex:none; display:grid; grid-template-columns:repeat(var(--ems-count),minmax(max-content,1fr)); padding:3px; border:1px solid var(--em-border); background:var(--em-canvas-bg); border-radius:999px; align-items:stretch}
    .ems-segments > i {position:absolute; z-index:-1; pointer-events:none; top:3px; bottom:3px; left:0; width:0; transform:translate3d(0,0,0); background:var(--em-primary-bg); border-radius:999px; box-shadow:inset 0 1px 0 rgba(255,255,255,.26), inset 0 -1px 0 rgba(0,0,0,.20), 0 1px 2px rgba(0,0,0,.22); transition:transform 360ms var(--ems-spring), width 360ms var(--ems-spring); will-change:transform,width}
    .ems-segments > button {border:0; padding:4px 13px; border-radius:999px; background:none; white-space:nowrap; color:var(--em-text-secondary); cursor:pointer; transition:color 170ms,transform 140ms var(--ems-ease)}
    .ems-segments > button[aria-pressed='true'] {color:var(--em-primary-fg)}
    .ems-segments > button:active {transform:scale(.985)}
    .ems-health-pop {position:absolute; top:calc(100% + 8px); left:0; width:min(330px,calc(100vw - 32px)); padding:14px; display:grid; gap:8px; justify-items:start; border:1px solid var(--em-border-hover); border-radius:16px; background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); transform-origin:top left; animation:ems-pop 280ms var(--ems-spring) both}
    @keyframes ems-pop {from {opacity:0; transform:translate3d(0,-5px,0) scale(.94)} to {opacity:1; transform:translate3d(0,0,0) scale(1)}}
    .ems-health-pop code {overflow-wrap:anywhere; font:12px var(--em-mono)}
    .ems-health-actions {display:flex; gap:6px; flex-wrap:wrap}
    .ems-lifecycle {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary)}
    .ems-example {border:1px dashed var(--em-border-hover); background:color-mix(in srgb,var(--em-accent) 4%,var(--em-surface)); pointer-events:none; user-select:none; cursor:default; box-shadow:none}
    .ems-example-head {display:flex; align-items:center; justify-content:space-between; gap:6px}
    .ems-example-badge {flex:none; border:1px dashed var(--em-border-hover); background:var(--em-panel); color:var(--em-text-secondary); border-radius:999px; padding:1px 6px; font:600 10px/1.4 var(--em-mono); letter-spacing:.04em}
    .ems-restart {margin:7px 0 0; text-align:center; color:var(--em-text-secondary); font:11px var(--em-mono)}
    /* Overlap as normal grid items, not positioned containers: drawers must remain
       anchored to the workspace, above the command bar, even during a transition. */
    .ems-stage {display:grid; grid-template:minmax(0,1fr) / minmax(0,1fr); flex:1; min-height:0; min-width:0; margin-top:var(--ems-gap)}
    .ems-space-page {grid-area:1 / 1; display:flex; flex-direction:column; min-width:0; min-height:0}
    .ems-space-page[hidden] {display:none}
    .ems-space-page[data-motion='exit'] {pointer-events:none; z-index:1}
    .ems-space-page[data-motion] {will-change:opacity,transform}
    .ems-space-page[data-motion='enter'] > .ems-scroll,
    .ems-space-page[data-motion='enter'] > .ems-engine > :is(.ems-engine-switch,.ems-settings-bar,.ems-scroll,.ems-terminal),
    .ems-space-page.ems-atlas[data-motion='enter'] {animation:ems-space-in 340ms cubic-bezier(.16,1,.3,1) both}
    .ems-space-page[data-motion='exit'] > .ems-scroll,
    .ems-space-page[data-motion='exit'] > .ems-engine > :is(.ems-engine-switch,.ems-settings-bar,.ems-scroll,.ems-terminal),
    .ems-space-page.ems-atlas[data-motion='exit'] {animation:ems-space-out 260ms cubic-bezier(.4,0,.2,1) both}
    /* Direction comes from --ems-in-x/--ems-out-x (set per transition), so the same
       pair of keyframes slides right when moving to an earlier space and left when
       moving to a later one. */
    @keyframes ems-space-in {from {opacity:0; transform:translate3d(var(--ems-in-x,72px),0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
    @keyframes ems-space-out {from {opacity:1; transform:translate3d(0,0,0)} to {opacity:0; transform:translate3d(var(--ems-out-x,-56px),0,0)}}
    /* Archive → graph "lens" jump: the outgoing page pushes through and the atlas settles back in. */
    .ems-space-page[data-transition='lens'][data-motion='exit'] > .ems-scroll,
    .ems-space-page.ems-atlas[data-transition='lens'][data-motion='exit'] {animation:ems-lens-out 220ms cubic-bezier(.4,0,.2,1) both}
    .ems-space-page[data-transition='lens'][data-motion='enter'] > .ems-scroll,
    .ems-space-page.ems-atlas[data-transition='lens'][data-motion='enter'] {animation:ems-lens-in 280ms var(--ems-fluid) both}
    @keyframes ems-lens-out {from {opacity:1; transform:scale(1)} to {opacity:0; transform:scale(1.035)}}
    @keyframes ems-lens-in {from {opacity:0; transform:scale(.955)} to {opacity:1; transform:scale(1)}}
    .ems-scroll {flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; scrollbar-gutter:stable; padding:4px 4px 9px; scrollbar-color:var(--em-border-hover) transparent}
    .ems-atlas {flex:1; min-height:0; display:flex; flex-direction:column; min-width:0}
    .ems-atlas > * {flex:1; min-height:0}
    .ems-bento {width:min(100%,1330px); margin-inline:auto; display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.2fr); gap:var(--ems-gap)}
    /* The first archive row shares the available space; notices precede it and
       the pulse keeps its intrinsic height. A short stage scrolls as a whole. */
    .ems-archive {height:100%; grid-template-rows:minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto minmax(480px,1fr) auto}
    .ems-archive:has(> :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full) + :where(.ems-error,.ems-dim.ems-full)) {grid-template-rows:auto auto auto minmax(480px,1fr) auto}
    .ems-card {position:relative; min-width:0; padding:clamp(13px,2vw,23px); border:1px solid var(--em-border); border-radius:17px; background:var(--em-panel); box-shadow:var(--em-panel-shadow), var(--em-rim-top)}
    @keyframes ems-appear {from {opacity:0; transform:translateY(10px)} to {opacity:1; transform:translateY(0)}}
    /* Hover glide pill: follows the hovered list row with translate3d only. */
    .ems-note-stack,.ems-dream-list,.ems-kind-strip,.ems-node-stack {position:relative}
    .ems-glide-pill {position:absolute; left:0; top:0; width:0; height:0; z-index:0; pointer-events:none; border:1px solid var(--em-border-hover); border-radius:13px; background:color-mix(in srgb,var(--em-primary-bg) 7%,var(--em-surface)); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 9%,transparent); opacity:0; transform:translate3d(0,0,0); transition:transform 360ms cubic-bezier(0.34,1.24,0.64,1),width 360ms cubic-bezier(0.34,1.24,0.64,1),height 360ms cubic-bezier(0.34,1.24,0.64,1),opacity 320ms var(--ems-fluid)}
    .ems-glide-pill::before {content:''; position:absolute; left:0; top:17%; bottom:17%; width:2px; border-radius:999px; background:var(--em-primary-bg); box-shadow:0 0 6px color-mix(in srgb,var(--em-primary-bg) 32%,transparent); opacity:.85}
    .ems-project-grid > .ems-glide-pill::before,.ems-kind-strip > .ems-glide-pill::before {display:none}
    .ems-glide-pill[data-on] {opacity:1}
    .ems-workspace :is(.ems-note-stack,.ems-dream-list,.ems-project-grid,.ems-kind-strip,.ems-pref-sections,.ems-node-stack) > :not(.ems-glide-pill) {position:relative; z-index:1}
    /* Single-column rows stay transparent so the glide pill reads from underneath. */
    .ems-workspace .ems-note-stack > .ems-pref-row > .ems-pref,
    .ems-workspace .ems-dream-list > .ems-dream-row,
    .ems-workspace .ems-project-grid > .ems-project,
    .ems-workspace .ems-pref-sections > .ems-pref-section,
    .ems-workspace .ems-node-stack > .ems-node-row {background:transparent; border-color:color-mix(in srgb,var(--em-border) 55%,transparent); box-shadow:none}
    .ems-workspace .ems-note-stack > .ems-pref-row > .ems-pref:hover,
    .ems-workspace .ems-dream-list > .ems-dream-row:hover,
    .ems-workspace .ems-project-grid > .ems-project:hover,
    .ems-workspace .ems-pref-sections > .ems-pref-section:hover,
    .ems-workspace .ems-node-stack > .ems-node-row:hover {background:transparent; border-color:var(--em-border-hover); box-shadow:none; transform:none}
    /* Hover-only rim light: one clipped background layer per card, moved by translate3d. */
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project) {isolation:isolate}
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-day,.em-atlas-project) > * {position:relative; z-index:1}
    .ems-workspace .ems-card > .ems-card-head {z-index:2}
    .ems-workspace .ems-card > .ems-dream-filters {z-index:3}
    .ems-workspace .ems-card:has(.ems-select-list),.ems-workspace .ems-card > :has(.ems-select-list) {z-index:4}
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project) > .ems-rim {position:absolute; inset:0; z-index:0; pointer-events:none; border-radius:inherit; overflow:hidden; padding:1px; opacity:0; transition:opacity 160ms var(--ems-fluid); mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude}
    .ems-workspace :is(.ems-card,.ems-project,.ems-brick,.em-atlas-card,.em-atlas-day,.em-atlas-project)[data-rim] > .ems-rim {opacity:1}
    .ems-rim-light {position:absolute; left:-160px; top:-160px; width:320px; height:320px; border-radius:50%; pointer-events:none; background:radial-gradient(circle,color-mix(in srgb,var(--em-text-primary) 34%,transparent) 0%,transparent 68%); transform:translate3d(0,0,0)}
    /* Long list rows skip layout/paint while off-screen, keeping a stable height. */
    .ems-workspace :is(.ems-dream-row,.dream-claim-item,.ems-project,.session-row) {content-visibility:auto; contain-intrinsic-size:auto 110px}
    .ems-card-head,.ems-drawer-head {display:flex; gap:10px; align-items:center; justify-content:space-between; margin-bottom:12px; flex-wrap:wrap}
    .ems-card h2,.ems-drawer h2 {margin:4px 0 0; font-size:clamp(16px,1.6vw,21px); line-height:1.25; letter-spacing:-.02em; font-weight:650}
    .ems-workspace :is(.ems-preferences,.ems-projects) h2 {font-size:clamp(20px,2vw,27px); line-height:1.2}
    .ems-dim {color:var(--em-text-secondary); font-size:12px}
    .ems-mono {font-family:var(--em-mono)}
    .ems-full,.ems-pulse,.ems-activity,.ems-bento > .ems-error {grid-column:1/-1}
    .ems-chips {display:flex; gap:5px; align-items:center; flex-wrap:wrap}
    .ems-chips > .ems-dim {border:1px solid var(--em-border); padding:3px 8px; border-radius:999px}
    .ems-preferences,.ems-projects {display:flex; flex-direction:column; min-height:0}
    .ems-preferences > :not(.ems-note-stack):not(.ems-pref-sections),.ems-projects > :not(.ems-project-grid) {flex:none}
    .ems-note-stack,.ems-project-grid,.ems-pref-sections {position:relative; flex:1; min-height:0; overflow-x:hidden; overflow-y:auto; padding:16px; margin:-5px -16px -16px; scrollbar-color:var(--em-border-hover) transparent}
    .ems-pref-sections {display:grid; gap:12px; grid-template-columns:minmax(0,1fr); grid-auto-rows:minmax(104px,1fr); align-content:stretch}
    .ems-pref-section {display:flex; align-items:center; justify-content:space-between; gap:10px; min-height:104px; padding:22px 22px}
    .ems-pref-section-title {font-size:clamp(19px,1.9vw,24px); font-weight:650; line-height:1.3; overflow-wrap:anywhere}
    .ems-pref-count {flex:none; min-width:24px; text-align:center; border:1px solid var(--em-border); border-radius:999px; padding:2px 7px;
      background:var(--em-panel); color:var(--em-text-secondary); font:11px/1.4 var(--em-mono); font-variant-numeric:tabular-nums}
    .ems-pref-back {justify-content:flex-start; max-width:100%; overflow:hidden; text-overflow:ellipsis}
    .ems-note-stack {display:grid; align-content:start; gap:6px}
    .ems-tile {position:relative; text-align:left; padding:10px; border:1px solid var(--em-border); background:var(--em-surface); border-radius:12px; min-width:0; box-shadow:0 2px 4px var(--em-border); cursor:pointer; transition:transform 220ms var(--ems-spring),border-color 155ms,box-shadow 155ms}
    .ems-tile:hover {border-color:var(--em-border-hover); box-shadow:0 5px 10px var(--em-border)}
    .ems-brick:hover {transform:translate3d(0,-2px,0); border-color:var(--em-border-hover); box-shadow:0 1px 2px color-mix(in srgb,var(--em-text-primary) 8%,transparent), inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 16%,transparent)}
    .ems-project:active,.ems-brick:active {transform:scale(.985); transition-duration:90ms}
    .ems-tile.ems-example:hover,.ems-tile.ems-example:active {transform:none; border-color:var(--em-border-hover); box-shadow:none}
    .ems-pref {display:grid; gap:4px}
    .ems-pref small,.ems-project small,.ems-brick small {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary); overflow-wrap:anywhere}
    .ems-pref > span {display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden; overflow-wrap:anywhere}
    .ems-project-grid,.ems-hardware-grid {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr)); align-content:start}
    .ems-project-grid {grid-template-columns:repeat(2,minmax(0,1fr)); container-type:inline-size; position:relative}
    @media(min-width:1260px) {.ems-project-grid {grid-template-columns:repeat(3,minmax(0,1fr))}}
    .ems-project {display:grid; align-content:space-between; gap:8px; min-height:88px; background:transparent; border-color:color-mix(in srgb,var(--em-border) 55%,transparent); box-shadow:none}
    .ems-project-title {display:flex; align-items:start; justify-content:space-between; gap:5px; overflow-wrap:anywhere}
    .ems-project-title strong {font-size:15px; line-height:1.35}
    .ems-project-title b {flex:none; border:1px solid var(--em-border); background:var(--em-panel); border-radius:999px; padding:1px 5px; font:11px var(--em-mono)}
    .ems-session {border:1px solid var(--em-border); background:var(--em-surface); border-radius:10px; padding:7px 9px; display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px; font:11px/1.55 var(--em-mono)}
    .ems-session strong {overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
    .ems-session .ems-dim {grid-column:1/-1}
    .ems-metrics {display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:0 0 14px}
    .ems-metrics > div {min-width:0; padding:6px 0}
    .ems-metrics strong {font:400 clamp(19px,3vw,36px)/1.1 var(--em-mono); font-variant-numeric:tabular-nums; overflow-wrap:anywhere}
    .ems-metrics .ems-dim {margin-top:5px}
    .ems-metrics-slim {gap:6px; margin:0 0 10px}
    .ems-metrics-slim > div {display:flex; align-items:baseline; justify-content:space-between; gap:8px; padding:6px 10px; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface)}
    .ems-metrics-slim strong {font:500 13px/1.2 var(--em-mono); font-variant-numeric:tabular-nums}
    .ems-metrics-slim .ems-dim {margin:0; font-size:10px}
    /* Pulse gauge: hairline optical scale, tick ruler and a single sweep when a reading changes. */
    .ems-gauge {position:relative; overflow:hidden; display:grid; gap:7px; margin:0 0 10px; padding:8px 12px 11px; border:1px solid var(--em-border); border-radius:14px; background:var(--em-surface); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 6%,transparent); perspective:420px}
    .ems-gauge-metrics {position:relative; z-index:1; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px}
    .ems-gauge-metrics > div {display:flex; flex-direction:column; align-items:flex-start; gap:2px; min-width:0}
    .ems-gauge-metrics .ems-dim {margin:0; font-size:10px; white-space:nowrap}
    .ems-gauge-num {display:inline-block; font:500 15px/1.2 var(--em-mono); font-variant-numeric:tabular-nums; transform-origin:50% 100%; animation:ems-gauge-roll 320ms var(--ems-spring) both}
    @keyframes ems-gauge-roll {from {opacity:0; transform:translate3d(0,3px,0) rotateX(-78deg)} to {opacity:1; transform:translate3d(0,0,0) rotateX(0)}}
    .ems-kind-strip {display:flex; flex-wrap:wrap; gap:5px}
    .ems-kind-pill {display:inline-flex; align-items:center; gap:5px; border:1px solid color-mix(in srgb,var(--em-border) 55%,transparent); border-radius:999px; background:transparent; box-shadow:none; padding:4px 9px; font:11px/1.3 var(--em-mono); cursor:pointer; transition:border-color 150ms}
    .ems-kind-pill i {width:6px; height:6px; border-radius:50%; background:var(--ems-mineral)}
    .ems-kind-pill strong {font-weight:600; font-variant-numeric:tabular-nums}
    .ems-kind-pill small {color:var(--em-text-secondary); font-size:10px}
    .ems-kind-pill:hover {border-color:var(--em-border-hover)}
    .ems-spectrum {display:flex; height:11px; width:100%; margin:0 0 8px; border-radius:999px; overflow:hidden; background:var(--em-selected)}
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
    .ems-veil {position:absolute; inset:0; z-index:10; background:var(--em-overlay); backdrop-filter:blur(4px); display:flex; justify-content:flex-end; animation:ems-veil-in 200ms var(--ems-fluid) both}
    .ems-veil[data-leaving] {pointer-events:none; animation:ems-veil-out 180ms var(--ems-fluid) both}
    .ems-drawer {width:min(100%,470px); max-height:100%; overflow:auto; overscroll-behavior:contain; height:100%; border-left:1px solid var(--em-border-hover); padding:clamp(12px,2vw,22px); background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); animation:ems-dock 260ms cubic-bezier(.16,1,.3,1) both; scrollbar-color:var(--em-border-hover) transparent}
    .ems-drawer.wide {width:min(100%,760px)}
    .ems-veil.center {position:fixed; z-index:12; align-items:center; justify-content:center; padding:12px; overflow:auto; overscroll-behavior:contain}
    .ems-veil.center > .ems-drawer {flex:none; height:auto; max-height:calc(100vh - 24px); max-height:calc(100dvh - 24px); overflow:auto; overscroll-behavior:contain; width:min(100%,440px); border:1px solid var(--em-border-hover); border-radius:18px; background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top)}
    .ems-veil.center > .ems-drawer.wide {width:min(100%,760px)}
    /* Illustrated 8-step onboarding modal carousel. */
    .ems-onboarding-backdrop {
      --onb-dark-vec: #1f2430;
      --onb-dark-halo: rgba(255,255,255,.32);
      position:fixed; inset:0; z-index:13; display:grid; place-items:center; box-sizing:border-box;
      padding:14px; background:var(--em-overlay, rgba(0,0,0,.58)); backdrop-filter:blur(6px); overflow:hidden;
    }
    [data-em-theme="dark"] .ems-onboarding-backdrop,
    .em-console:not([data-em-theme="light"]) .ems-onboarding-backdrop {
      --onb-dark-vec: #111318;
      --onb-dark-halo: rgba(232,235,242,.58);
    }
    .ems-onboarding-dialog {
      width:min(calc(100vw - 24px), 540px); max-height:calc(100dvh - 24px);
      display:flex; flex-direction:column; gap:12px; padding:18px 20px; border-radius:16px;
      overflow:auto; overscroll-behavior:contain;
      background:var(--em-elevated); box-shadow:var(--em-shadow), var(--em-rim-top); animation:none;
    }
    .ems-onboarding-head {display:flex; flex-direction:column; gap:9px}
    .ems-onboarding-top {display:flex; align-items:center; flex-wrap:wrap; gap:6px; justify-content:space-between}
    .ems-onboarding-count {font-size:12px; letter-spacing:.02em; white-space:nowrap}
    .ems-onboarding-group {
      display:inline-flex; align-items:center; padding:2px 8px; border-radius:999px;
      font-size:11px; line-height:1.4; font-weight:500; white-space:nowrap;
      border:1px solid var(--em-border); background:var(--em-surface); color:var(--em-text-secondary);
    }
    .ems-onboarding-group[data-onboarding-group="concept"] {
      border-color:color-mix(in srgb, var(--em-accent) 38%, var(--em-border));
      color:var(--em-accent);
      background:color-mix(in srgb, var(--em-accent) 10%, var(--em-surface));
    }
    .ems-onboarding-dots {display:flex; gap:3px; margin-inline-end:auto; flex-wrap:nowrap}
    .ems-onboarding-dots .ems-button {min-width:22px; height:22px; padding:0 4px; font-size:11px; border-radius:999px; line-height:1}
    .ems-onboarding-dots .ems-button[aria-current='step'] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:transparent}
    .ems-onboarding-progress {height:4px; border-radius:999px; background:var(--em-border); overflow:hidden}
    .ems-onboarding-progress > i {display:block; height:100%; border-radius:999px; background:var(--em-accent); transition:width 220ms var(--ems-ease)}
    .ems-onboarding-body {display:flex; flex-direction:column; gap:10px; padding:1px; flex:none; animation:onb-pop 240ms var(--ems-ease) both}
    .ems-onboarding-art {
      border:1px solid var(--em-border); border-radius:13px;
      background:var(--em-canvas-bg); padding:8px; overflow:hidden;
    }
    .ems-onboarding-svg {width:100%; height:auto; display:block; font-family:var(--em-sans, system-ui, sans-serif)}
    @keyframes onb-pop {from {opacity:0; transform:translateY(7px)} to {opacity:1; transform:translateY(0)}}
    @keyframes onb-draw {from {stroke-dashoffset:100} to {stroke-dashoffset:0}}
    @keyframes onb-tip {from {opacity:0} to {opacity:1}}
    .ems-onboarding-svg .onb-pop {opacity:0; animation:onb-pop 340ms var(--ems-ease) var(--d, 0ms) both}
    .ems-onboarding-svg .onb-draw {stroke-dasharray:100; stroke-dashoffset:100; animation:onb-draw 380ms var(--ems-ease) var(--d, 140ms) forwards}
    .ems-onboarding-svg .onb-tip {opacity:0; animation:onb-tip 180ms ease-out var(--d, 340ms) forwards}
    @media (prefers-reduced-motion: reduce) {
      .ems-onboarding-body, .ems-onboarding-svg .onb-pop, .ems-onboarding-svg .onb-draw, .ems-onboarding-svg .onb-tip {
        animation:none !important; opacity:1 !important; transform:none !important; stroke-dashoffset:0 !important;
      }
    }
    .ems-onboarding-svg .onb-card {fill:var(--em-surface); stroke:var(--em-border-hover); stroke-width:1.25}
    .ems-onboarding-svg .onb-card-accent {fill:color-mix(in srgb, var(--em-accent) 10%, var(--em-surface)); stroke:color-mix(in srgb, var(--em-accent) 48%, var(--em-border)); stroke-width:1.3}
    .ems-onboarding-svg .onb-card-lav {fill:color-mix(in srgb, #c9a6ff 11%, var(--em-surface)); stroke:color-mix(in srgb, #c9a6ff 55%, var(--em-border)); stroke-width:1.3}
    .ems-onboarding-svg .onb-row {fill:var(--em-elevated); stroke:var(--em-border); stroke-width:1}
    .ems-onboarding-svg .onb-pill-accent {fill:color-mix(in srgb, var(--em-accent) 16%, transparent); stroke:color-mix(in srgb, var(--em-accent) 48%, transparent); stroke-width:1}
    .ems-onboarding-svg .onb-pill-lav {fill:rgba(201,166,255,.16); stroke:rgba(201,166,255,.5); stroke-width:1}
    .ems-onboarding-svg .onb-arrow {fill:none; stroke:var(--em-accent); stroke-width:2; stroke-linecap:round}
    .ems-onboarding-svg .onb-arrow-dash {fill:none; stroke:var(--em-accent); stroke-width:1.8; stroke-dasharray:4 3; stroke-linecap:round}
    .ems-onboarding-svg .onb-arrow-lav {fill:none; stroke:#c9a6ff; stroke-width:2; stroke-linecap:round}
    .ems-onboarding-svg .onb-line {stroke:var(--em-border-hover); stroke-width:1.4}
    .ems-onboarding-svg .onb-skel {stroke:var(--em-text-weak); stroke-width:2.5; stroke-linecap:round; opacity:.45}
    .ems-onboarding-svg .onb-icon-stroke {fill:none; stroke:var(--em-text-secondary); stroke-width:1.5; stroke-linecap:round; stroke-linejoin:round}
    .ems-onboarding-svg .onb-axes line {stroke:var(--em-border-hover); stroke-width:1.3; stroke-dasharray:3 3}
    .ems-onboarding-svg .onb-origin {fill:var(--em-text-secondary)}
    .ems-onboarding-svg .onb-dark-halo {stroke:var(--onb-dark-halo); stroke-width:6.2; stroke-linecap:round}
    .ems-onboarding-svg .onb-graph-mini line, .ems-onboarding-svg .onb-graph-edges line {stroke:var(--em-border-hover); stroke-width:1.4}
    .ems-onboarding-svg .onb-title {fill:var(--em-text-primary); font-size:12px; font-weight:600}
    .ems-onboarding-svg .onb-card-text {fill:var(--em-text-primary); font-size:11.5px; font-weight:500}
    .ems-onboarding-svg .onb-label {fill:var(--em-text-secondary); font-size:11.5px}
    .ems-onboarding-svg .onb-sub {fill:var(--em-text-secondary); font-size:10.5px}
    .ems-onboarding-svg .onb-axis-label {fill:var(--em-text-weak); font-size:10px; font-family:var(--em-mono, monospace)}
    .ems-onboarding-svg .onb-mono-accent {fill:var(--em-accent); font-size:10.5px; font-weight:600; font-family:var(--em-mono, monospace)}
    .ems-onboarding-svg .onb-mono-lav {fill:#c9a6ff; font-size:10.5px; font-weight:600; font-family:var(--em-mono, monospace)}
    .ems-onboarding-svg .onb-badge-lav {font-size:10px; font-weight:600}
    .ems-onboarding-svg .onb-vec-label {font-size:11.5px; font-weight:600}
    .ems-onboarding-svg .onb-vec-dark {fill:var(--em-text-primary); font-size:11.5px; font-weight:600}
    .ems-onboarding-dialog h2 {margin:2px 0 0; font-size:clamp(15.5px,2vw,18px); line-height:1.3; font-weight:600}
    .ems-onboarding-lead {margin:0; font-size:13.5px; line-height:1.6; color:var(--em-text-secondary)}
    .ems-onboarding-actions,.ems-onboarding-actions > div {display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px; align-items:center}
    .ems-onboarding-actions {padding-top:8px; border-top:1px solid var(--em-border)}
    .ems-onboarding-actions .ems-button {white-space:nowrap; text-align:center}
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
    .ems-select {position:relative; display:inline-block; justify-self:start; width:fit-content; max-width:100%; color-scheme:inherit}
    .ems-select:has(.ems-select-list) {z-index:5}
    .ems-select > button {min-width:90px; justify-content:space-between}
    .ems-select-field {display:block; width:100%; justify-self:stretch}
    .ems-select-field > button {width:100%; min-width:0; min-height:34px; padding:8px 10px; border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:400 13px/1.45 var(--em-mono); transition:border-color 150ms,box-shadow 150ms,background-color 150ms}
    .ems-select-field > button:hover:not(:disabled) {transform:none; background:var(--em-faint)}
    .ems-select-field > button:focus-visible {outline:none; border-color:var(--em-border-hover); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 18%,transparent)}
    .ems-select-text {flex:1 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; text-align:left}
    .ems-select-caret {flex:none; color:var(--em-text-secondary); font-size:11px; line-height:1}
    .ems-subcard:has(.ems-select-list), .ems-field:has(.ems-select-list), .ems-advanced:has(.ems-select-list) {position:relative; z-index:4}
    .ems-collapsible:has(.ems-select-list) {overflow:visible}
    @keyframes ems-pop-in {from {opacity:0; transform:translateY(-4px) scale(.98)} to {opacity:1; transform:translateY(0) scale(1)}}
    .ems-select-list {position:absolute; z-index:4; top:calc(100% + 5px); inset-inline-start:0; min-width:100%; width:max-content; max-width:min(280px,80vw); max-height:240px; overflow:auto; display:grid; gap:2px; padding:8px; border:1px solid var(--em-border-hover); background:var(--em-elevated); border-radius:12px; box-shadow:var(--em-shadow), var(--em-rim-top); color-scheme:inherit; isolation:isolate; transform-origin:top left; animation:ems-pop-in 150ms cubic-bezier(.22,1,.36,1)}
    .ems-select-list[data-side='up'] {top:auto; bottom:calc(100% + 5px); transform-origin:bottom left}
    .ems-select-pill {position:absolute; left:0; top:0; z-index:0; width:0; height:0; pointer-events:none; border:1px solid color-mix(in srgb,var(--em-border-hover) 70%,transparent); border-radius:8px; background:color-mix(in srgb,var(--em-primary-bg) 8%,transparent); box-shadow:inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 8%,transparent); opacity:0; transform:translate3d(0,0,0)}
    .ems-select-pill[data-on] {opacity:1; transition:transform 300ms var(--ems-spring), width 300ms var(--ems-spring), height 300ms var(--ems-spring), opacity 140ms var(--ems-fluid)}
    .ems-select-list > button {position:relative; z-index:1; border-radius:8px; justify-content:start; white-space:normal; text-align:left; border-color:transparent; background:transparent; transition:color 150ms}
    .ems-select-list > button:hover:not(:disabled), .ems-select-list > button:focus-visible {border-color:transparent; background:transparent; transform:none}
    .ems-select-list > button[aria-pressed='true'] {border-color:transparent; background:transparent; font-weight:600}
    .ems-pref-tools {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin:7px 0 2px}
    .ems-settings-bar {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; flex:none; padding-inline:20px}
    .ems-settings-tools {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
    .ems-pref-actions {display:flex; gap:6px; margin-inline-start:auto}
    .ems-pref-row {display:grid; grid-template-columns:minmax(0,1fr) 0; transition:grid-template-columns 150ms var(--ems-fluid)}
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
    .ems-dream > .ems-dim {display:block; margin:7px 0}
    .ems-dream > h3 {margin:14px 0 6px; font-size:13px}
    .ems-dream-status {display:inline-flex; align-items:center; border:1px solid var(--em-border); border-radius:999px; padding:2px 8px; font:11px/1.5 var(--em-mono); color:var(--em-text-secondary); white-space:nowrap}
    .ems-dream-status[data-status='pending'],.ems-dream-status[data-status='proposed'],.ems-dream-status[data-status='paused'],.ems-dream-status[data-status='partial'] {color:var(--em-warning); border-color:color-mix(in srgb,var(--em-warning) 42%,var(--em-border))}
    .ems-dream-status[data-status='human_confirmed'],.ems-dream-status[data-status='deep_verified'],.ems-dream-status[data-status='ok'],.ems-dream-status[data-status='enabled'] {color:var(--em-success); border-color:color-mix(in srgb,var(--em-success) 42%,var(--em-border))}
    .ems-dream-status[data-status='error'],.ems-dream-status[data-status='detached'],.ems-dream-status[data-status='cancelled'] {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 42%,var(--em-border))}
    .ems-dream-table {display:grid; gap:4px; overflow-x:auto; padding-bottom:3px}
    .ems-dream-table-head,.ems-dream-table-row {display:grid; grid-template-columns:minmax(90px,1.2fr) repeat(5,minmax(72px,1fr)); gap:8px; align-items:center; min-width:640px; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
    .ems-dream-table-head {border-color:transparent; background:transparent; color:var(--em-text-secondary); font-size:10px; text-transform:uppercase; letter-spacing:.06em}
    .ems-dream-table-row strong {font-weight:600; overflow-wrap:anywhere}
    .ems-dream-bar {display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-top:14px}
    .ems-dream-bar > h3 {margin:0; flex:1; min-width:100px}
    .ems-dream-list {display:grid; gap:5px; margin:8px 0}
    .ems-dream-row {display:grid; gap:5px; width:100%; text-align:left; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-surface); color:inherit; font:inherit}
    button.ems-dream-row {cursor:pointer; transition:border-color 150ms,transform 150ms var(--ems-ease)}
    button.ems-dream-row:hover {border-color:var(--em-border-hover); transform:translateY(-1px)}
    .ems-dream-row-main {display:flex; align-items:center; gap:6px 8px; flex-wrap:wrap; min-width:0}
    .ems-dream-row-main strong {font-weight:600}
    .ems-dream-row-text {white-space:pre-wrap; overflow-wrap:anywhere; font-size:13px; line-height:1.55}
    .ems-dream-row-foot {display:flex; align-items:center; gap:6px 10px; flex-wrap:wrap}
    .ems-dream-claim .ems-dim {margin:0}
    .ems-dream > .ems-chips {margin-bottom:8px}
    .ems-dream .ems-chips > button {padding:4px 9px}
    .ems-dream-text {white-space:pre-wrap; overflow-wrap:anywhere; border:1px solid var(--em-border); border-radius:12px; padding:10px 12px; margin:10px 0; background:var(--em-surface); font-size:14px; line-height:1.6}
    .ems-dream-fields {display:grid; gap:8px; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); margin:10px 0}
    .ems-dream-wide {grid-column:1/-1}
    .ems-dream-field {display:grid; gap:4px; min-width:0; font-weight:600}
    .ems-dream-field input,.ems-dream-field textarea,.ems-dream-edit textarea,.ems-dream-proposal input:not([type='checkbox']) {width:100%; min-width:0; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.45 var(--em-mono); color-scheme:inherit}
    .ems-dream-field textarea,.ems-dream-edit textarea {resize:vertical; padding:9px 10px}
    .ems-dream-toggle {display:flex; align-items:center; gap:7px; margin:4px 0 8px}
    .ems-dream-toggle input {accent-color:var(--em-primary-bg)}
    .ems-dream-flags {display:flex; gap:6px 14px; flex-wrap:wrap; margin:8px 0}
    .ems-dream-flags label {display:inline-flex; align-items:center; gap:6px; cursor:pointer}
    .ems-dream-flags input {accent-color:var(--em-primary-bg)}
    .ems-dream-advanced {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-surface)}
    .ems-dream-advanced summary {cursor:pointer; font-weight:600}
    .ems-dream-estimate {display:grid; gap:5px; margin:10px 0; padding:9px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); font:11px/1.6 var(--em-mono)}
    .ems-dream-actions {display:flex; gap:7px; flex-wrap:wrap; margin:10px 0}
    .ems-dream-metrics {margin:8px 0 10px; grid-template-columns:repeat(auto-fit,minmax(92px,1fr))}
    .ems-dream-metrics strong {font-size:clamp(14px,2vw,22px)}
    .ems-dream-metrics .ems-dim {font-size:11px}
    .ems-dream-proposals {display:grid; gap:8px; margin:8px 0}
    .ems-dream-proposal {display:grid; gap:6px; border:1px solid var(--em-border); border-radius:12px; padding:9px 10px; background:var(--em-surface)}
    .ems-dream-check {display:flex; align-items:center; gap:7px; cursor:pointer}
    .ems-dream-check input {width:16px; height:16px; accent-color:var(--em-primary-bg)}
    .ems-dream-diff {margin:0; padding:9px 10px; border-radius:10px; background:var(--ems-inset); border:1px solid var(--em-border); font:11px/1.55 var(--em-mono); white-space:pre-wrap; overflow-wrap:anywhere; max-height:220px; overflow:auto}
    .ems-dream-doc-diff {max-height:320px; padding:8px 0}
    .ems-dream-diff-line {display:block; padding:0 10px; white-space:pre-wrap; overflow-wrap:anywhere}
    .ems-dream-diff-add {background:color-mix(in srgb,var(--em-success,#2f9e44) 16%,transparent); color:var(--em-success,#2b8a3e)}
    .ems-dream-diff-del {background:color-mix(in srgb,var(--em-danger,#e03131) 15%,transparent); color:var(--em-danger,#c92a2a)}
    .ems-dream-diff-hunk {color:var(--em-text-secondary); opacity:0.85}
    .ems-dream-edit {display:grid; gap:4px; font-weight:600; margin-top:4px}
    .ems-dream-peek {margin-top:8px}
    .ems-dream-points {margin:6px 0 10px; padding-left:18px; display:grid; gap:4px; line-height:1.55}
    .ems-dream-wrap {width:min(100%,1330px); margin-inline:auto; display:grid; gap:12px}
    .ems-dream-top {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap}
    .ems-dream-top-actions {display:flex; align-items:center; gap:7px; flex-wrap:wrap}
    .ems-dream-capsule {display:inline-flex; align-items:center; gap:7px; border:1px solid var(--em-border); border-radius:999px; padding:5px 11px; background:var(--em-panel); color:var(--em-text-secondary); font:11px/1.4 var(--em-mono)}
    .ems-dream-capsule[data-state='ok'] {color:var(--em-success); border-color:color-mix(in srgb,var(--em-success) 42%,var(--em-border))}
    .ems-dream-capsule[data-state='warn'] {color:var(--em-warning); border-color:color-mix(in srgb,var(--em-warning) 42%,var(--em-border))}
    .ems-dream-capsule[data-state='off'] {color:var(--em-text-secondary)}
    .ems-dream-capsule[data-state='error'] {color:var(--em-danger); border-color:color-mix(in srgb,var(--em-danger) 42%,var(--em-border))}
    /* Border shimmer is mounted only while edge judging or Dreaming is actually running. */
    @keyframes ems-border-flow {from {background-position:200% 0} to {background-position:-200% 0}}
    .ems-dream-capsule[data-running], .ems-identity > .ems-button[data-running], .ems-command[data-running] {position:relative; border-color:transparent}
    .ems-dream-capsule[data-running]::after, .ems-identity > .ems-button[data-running]::after, .ems-command[data-running]::after {content:''; position:absolute; inset:-1px; border-radius:inherit; padding:1px; pointer-events:none; background:linear-gradient(100deg,transparent 20%,color-mix(in srgb,var(--em-success) 78%,transparent) 50%,transparent 80%) border-box; background-size:220% 100%; background-repeat:no-repeat; mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude; animation:ems-border-flow 2.4s linear infinite}
    .ems-dream-notice {justify-content:space-between; background:var(--em-panel); margin-top:8px}
    .ems-dream-bento {grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr); align-items:start; gap:var(--ems-gap)}
    .ems-dream-filters {display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-bottom:9px}
    .ems-dream-bulk-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-inline-start:auto}
    .ems-dream-row-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap; padding-top:2px}
    .ems-dream-empty {border:1px dashed var(--em-border); border-radius:12px; padding:12px; text-align:center; color:var(--em-text-secondary); font-size:12px}
    .ems-dream-open {margin-left:auto; color:var(--em-text-secondary); font:11px var(--em-mono)}
    .ems-dream-incremental-notice,.ems-dream-incremental-error {margin:0}
    .ems-dream-reject {display:grid; gap:8px; margin:8px 0; padding:9px 10px; border:1px solid color-mix(in srgb,var(--em-warning) 42%,var(--em-border)); border-radius:12px; background:var(--em-surface)}
    .ems-dream-reply {display:grid; gap:5px; margin:8px 0; padding:9px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface)}
    .ems-dream-reply > strong {font-size:12px; color:var(--em-text-secondary)}
    .ems-dream-revise {display:grid; gap:8px; margin:9px 0}
    .ems-dream-revise .ems-edit-actions {margin:0}
    .ems-conversation {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:8px 10px; background:var(--em-panel)}
    .ems-conversation summary {cursor:pointer; font-weight:600; font-size:12px}
    .ems-conversation[open] summary {margin-bottom:8px}
    .ems-conversation-list {display:grid; gap:7px}
    .ems-conversation-msg {display:grid; gap:5px; min-width:0; padding:7px 9px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-surface)}
    .ems-conversation-msg[data-role='system'] {border-style:dashed; background:var(--ems-inset)}
    .ems-conversation-msg[data-role='user'] {border-color:color-mix(in srgb,var(--em-accent) 40%,var(--em-border))}
    .ems-conversation-head {display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:11px}
    .ems-conversation-head strong {font:600 11px/1.4 var(--em-mono); color:var(--em-text-secondary); letter-spacing:.04em}
    .ems-conversation-block {display:grid; gap:3px; min-width:0}
    .ems-conversation-text {white-space:pre-wrap; overflow-wrap:anywhere; font-size:12.5px; line-height:1.55}
    .ems-conversation-reasoning {color:var(--em-text-secondary); font-size:12px}
    .ems-conversation-call {display:grid; gap:3px; min-width:0}
    .ems-conversation-call > span {font-size:11px; color:var(--em-text-secondary)}
    .ems-conversation-args {max-height:160px}
    .ems-conversation-empty {padding:7px 2px; font-size:12px}
    .ems-provider-advanced .ems-field {margin:0 0 6px}
    .ems-provider-advanced-json {min-height:132px; font:11px/1.55 var(--em-mono)}
    .ems-subcard {border:1px solid var(--em-border); border-radius:13px; padding:12px; background:var(--em-surface); margin:0 0 10px; min-width:0}
    .ems-subcard-head {display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px}
    .ems-subcard-head h3 {margin:2px 0 0; font-size:14px; line-height:1.3}
    .ems-subcard-head-right {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
    .ems-status-pill {display:inline-flex; align-items:center; gap:6px; min-height:26px; padding:3px 10px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-panel); font:500 11.5px/1.2 var(--em-sans,inherit); color:var(--em-text-secondary); white-space:nowrap; max-width:100%}
    .ems-status-pill[data-on] {border-color:color-mix(in srgb,var(--em-success) 38%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 9%,var(--em-panel)); color:var(--em-text-primary)}
    .ems-status-pill-label {font-weight:600}
    .ems-status-pill-val {font:11px/1.2 var(--em-mono); color:var(--em-text-primary); background:color-mix(in srgb,var(--em-text-primary) 8%,transparent); border-radius:999px; padding:1px 6px; overflow:hidden; text-overflow:ellipsis; max-width:200px}
    .ems-status-pill-note {font-size:11px; color:var(--em-text-secondary)}
    .ems-toggle-pill {position:relative; display:inline-flex; align-items:center; gap:7px; min-height:26px; padding:2px 9px 2px 4px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-panel); font:500 11.5px/1.2 var(--em-sans,inherit); color:var(--em-text-secondary); cursor:pointer; user-select:none; white-space:nowrap; transition:border-color 150ms,background-color 150ms,color 150ms}
    .ems-toggle-pill[data-on] {border-color:color-mix(in srgb,var(--em-success) 38%,var(--em-border)); background:color-mix(in srgb,var(--em-success) 9%,var(--em-panel)); color:var(--em-text-primary)}
    .ems-toggle-pill:hover {border-color:var(--em-border-hover)}
    .ems-toggle-pill:has(.ems-toggle-input:focus-visible) {outline:2px solid var(--em-accent); outline-offset:2px}
    .ems-toggle-input {position:absolute; width:1px; height:1px; opacity:0; pointer-events:none; margin:0}
    .ems-toggle-track {position:relative; width:28px; height:16px; border-radius:999px; background:color-mix(in srgb,var(--em-text-primary) 16%,transparent); transition:background-color 180ms ease; flex:none}
    .ems-toggle-track::after {content:''; position:absolute; top:2px; left:2px; width:12px; height:12px; border-radius:50%; background:var(--em-text-secondary); transition:transform 180ms var(--ems-spring),background-color 180ms ease}
    .ems-toggle-pill[data-on] .ems-toggle-track {background:color-mix(in srgb,var(--em-success) 35%,transparent)}
    .ems-toggle-pill[data-on] .ems-toggle-track::after {transform:translateX(12px); background:var(--em-success)}
    .ems-node-stack {display:grid; gap:7px}
    .ems-node-row {position:relative; display:flex; align-items:center; gap:8px; border:1px solid var(--em-border); border-radius:13px; background:var(--em-panel); padding:7px 10px; overflow:hidden; transition:border-color 150ms,background-color 150ms,opacity 160ms,transform 150ms}
    .ems-node-row:hover {border-color:var(--em-border-hover); background:var(--em-surface)}
    .ems-node-row.dragging {opacity:.45}
    .ems-node-row.drag-over {border-color:var(--em-accent); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 22%,transparent)}
    .ems-node-row.is-disabled {opacity:.58; filter:saturate(.25); border-style:dashed}
    .ems-node-row.is-disabled:hover,.ems-node-row.is-disabled:focus-within {opacity:.9; filter:saturate(.65)}
    .ems-drag-handle {cursor:grab; color:var(--em-text-weak); font:600 12px/1 var(--em-mono); user-select:none; padding:2px; flex:none}
    .ems-drag-handle:active {cursor:grabbing}
    .ems-node-rank {display:inline-flex; align-items:center; justify-content:center; width:22px; height:22px; border-radius:999px; background:var(--em-surface); border:1px solid var(--em-border); font:600 11px/1 var(--em-mono); color:var(--em-text-secondary); flex:none}
    .ems-node-rank.muted {border-style:dashed; color:var(--em-text-weak)}
    .ems-node-main {appearance:none; border:0; background:none; color:inherit; text-align:left; flex:1 1 auto; min-width:0; display:grid; gap:2px; padding:2px 0; cursor:pointer}
    .ems-node-title {display:flex; align-items:center; gap:7px; min-width:0}
    .ems-node-title strong {font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}
    .ems-node-badge {display:inline-flex; align-items:center; gap:5px; padding:1px 7px; border-radius:999px; border:1px solid var(--em-border); background:var(--em-surface); font:600 10px/1.3 var(--em-mono); color:var(--em-text-secondary); flex:none}
    .ems-node-badge.strong {border-color:color-mix(in srgb,var(--em-accent) 45%,var(--em-border)); color:var(--em-accent); background:color-mix(in srgb,var(--em-accent) 12%,transparent)}
    .ems-node-slide {display:flex; align-items:center; gap:6px; flex:none; max-width:0; opacity:0; overflow:hidden; transform:translateX(12px); pointer-events:none; transition:max-width 180ms ease,opacity 160ms ease,transform 180ms ease}
    .ems-node-row:hover .ems-node-slide,.ems-node-row:focus-within .ems-node-slide {max-width:220px; opacity:1; transform:translateX(0); pointer-events:auto}
    @media (hover:none) {.ems-node-slide {max-width:220px; opacity:1; transform:translateX(0); pointer-events:auto}}
    .ems-node-divider {display:flex; align-items:center; gap:8px; margin:6px 0 2px; font:600 11px/1 var(--em-mono); color:var(--em-text-weak)}
    .ems-node-divider::after {content:''; flex:1; height:1px; background:var(--em-border)}
    .ems-field-label {display:block; font:600 11px/1.4 var(--em-mono); color:var(--em-text-secondary); letter-spacing:.04em; margin-bottom:5px}
    .ems-form-grid {display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); align-items:end}
    .ems-field {display:grid; gap:5px; min-width:0; font-size:12px; font-weight:600}
    .ems-field > span {font:11px/1.4 var(--em-mono); color:var(--em-text-secondary)}
    .ems-field-wide {grid-column:1/-1}
    .ems-input {appearance:none; width:100%; min-width:0; padding:8px 10px; border:1px solid var(--em-border); border-radius:10px; background:var(--em-canvas-bg); color:var(--em-text-primary); font:13px/1.45 var(--em-mono); color-scheme:inherit}
    .ems-input::placeholder {color:var(--em-text-weak)}
    .ems-input:focus {outline:none; border-color:var(--em-border-hover); box-shadow:0 0 0 2px color-mix(in srgb,var(--em-accent) 18%,transparent)}
    .ems-textarea {resize:vertical; min-height:72px; line-height:1.55}
    .ems-check {display:flex; align-items:center; gap:8px; min-width:0; width:fit-content; max-width:100%; font-weight:600; cursor:pointer}
    .ems-check-wide {grid-column:1/-1}
    .ems-check-input {width:16px; height:16px; margin:0; accent-color:var(--em-primary-bg); cursor:pointer}
    .ems-form-note {margin-top:6px}
    .ems-form-actions {display:flex; justify-content:flex-end; gap:7px; flex-wrap:wrap; margin-top:10px}
    .ems-advanced {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; padding:0; background:var(--em-panel); transition:border-color 150ms}
    .ems-advanced:hover {border-color:var(--em-border-hover)}
    .ems-advanced > summary {list-style:none; display:flex; align-items:center; gap:7px; padding:9px 11px; cursor:pointer; font:600 12px/1.4 var(--em-sans,inherit); user-select:none; border-radius:12px}
    .ems-advanced > summary::-webkit-details-marker {display:none}
    .ems-advanced > summary::before {content:'▸'; display:inline-flex; align-items:center; justify-content:center; width:12px; font-size:10px; color:var(--em-text-secondary); flex:none; transition:transform 220ms cubic-bezier(.22,1,.36,1)}
    .ems-advanced > summary:hover {background:color-mix(in srgb,var(--em-text-primary) 4%,transparent)}
    .ems-advanced[open] > summary::before {transform:rotate(90deg)}
    .ems-advanced > :not(summary) {margin-inline:11px; margin-bottom:11px}
    @supports (interpolate-size: allow-keywords) {
      .ems-advanced {interpolate-size:allow-keywords}
      .ems-advanced::details-content {height:0; opacity:0; overflow:clip; transition:height 220ms cubic-bezier(.22,1,.36,1), opacity 180ms ease, content-visibility 220ms allow-discrete}
      .ems-advanced[open]::details-content {height:auto; opacity:1}
      .ems-advanced[open]:has(.ems-select-list)::details-content {overflow:visible}
    }
    .ems-collapsible {margin:9px 0; border:1px solid var(--em-border); border-radius:12px; background:var(--em-panel); overflow:hidden; transition:border-color 150ms}
    .ems-collapsible:hover {border-color:var(--em-border-hover)}
    .ems-collapsible-trigger {appearance:none; border:0; background:none; color:inherit; width:100%; display:flex; align-items:center; gap:7px; padding:9px 11px; cursor:pointer; font:600 12px/1.4 var(--em-sans,inherit); text-align:left}
    .ems-collapsible-trigger:hover {background:color-mix(in srgb,var(--em-text-primary) 4%,transparent)}
    .ems-collapsible-caret {display:inline-flex; align-items:center; justify-content:center; width:12px; font-size:10px; color:var(--em-text-secondary); flex:none; transition:transform 220ms cubic-bezier(.22,1,.36,1)}
    .ems-collapsible[data-open='true'] > .ems-collapsible-trigger > .ems-collapsible-caret {transform:rotate(90deg)}
    .ems-collapsible-title {flex:1 1 auto; min-width:0; display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap}
    .ems-collapsible-panel {display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows 240ms cubic-bezier(.22,1,.36,1), opacity 180ms ease}
    .ems-collapsible[data-open='true'] > .ems-collapsible-panel {grid-template-rows:1fr; opacity:1}
    .ems-collapsible-inner {min-height:0; overflow:hidden}
    .ems-collapsible-content {padding:0 11px 11px}
    .ems-collapsible[data-open='true'][data-settled='true'],
    .ems-collapsible[data-open='true'][data-settled='true'] > .ems-collapsible-panel > .ems-collapsible-inner {overflow:visible}
    .ems-local-decision {margin-top:12px}
    .ems-local-decision-body {display:grid; gap:6px; min-width:0}
    .ems-install-btn:disabled {opacity:.45; filter:saturate(.2); cursor:not-allowed; pointer-events:none}
    .ems-install-progress {margin-top:10px; display:grid; gap:6px}
    .ems-install-bar {height:6px; border-radius:999px; background:var(--em-inset); border:1px solid var(--em-border); overflow:hidden}
    .ems-install-bar > i {display:block; height:100%; border-radius:999px; background:var(--em-accent); transition:width 220ms ease}
    .ems-dream-settings-card {transition:border-color 180ms,box-shadow 180ms}
    .ems-dream-settings-card[data-focused] {border-color:color-mix(in srgb,var(--em-accent) 55%,var(--em-border)); box-shadow:0 0 0 3px color-mix(in srgb,var(--em-accent) 14%,transparent)}
    .ems-dream-settings-card > .ems-error {margin:8px 0}
    .ems-dream-sched-box {margin-top:12px; padding:12px 13px; border:1px solid var(--em-border); border-radius:14px; background:color-mix(in srgb,var(--em-surface) 72%,transparent); display:grid; gap:10px; transition:border-color 200ms var(--ems-fluid), background-color 200ms var(--ems-fluid)}
    .ems-dream-sched-box:hover {border-color:var(--em-border-hover)}
    .ems-dream-sched-head {display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap}
    .ems-dream-sched-head > div:first-child {display:grid; gap:2px; min-width:0}
    .ems-dream-sched-head strong {font-size:13px; font-weight:650}
    .ems-dream-sched-body {display:grid; gap:10px; min-width:0}
    .ems-dream-sched-subhead {display:flex; align-items:center; gap:8px; flex-wrap:wrap}
    .ems-dream-sched-row {display:grid; grid-template-columns:minmax(0,1fr) minmax(120px,160px); gap:10px; align-items:end}
    @media(max-width:560px) {.ems-dream-sched-row {grid-template-columns:minmax(0,1fr)}}
    .ems-dream-panel-swap {animation:ems-panel-in 280ms var(--ems-fluid) both}
    @keyframes ems-panel-in {from {opacity:0; transform:translate3d(0,6px,0)} to {opacity:1; transform:translate3d(0,0,0)}}
    .ems-dream-collapse {display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows 300ms var(--ems-fluid), opacity 220ms ease}
    .ems-dream-collapse[data-open] {grid-template-rows:1fr; opacity:1}
    .ems-dream-collapse-inner {min-height:0; overflow:hidden}
    .ems-dream-collapse[data-open] > .ems-dream-collapse-inner {padding-top:2px}
    .ems-dream-formula {display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding:7px 10px; border:1px dashed var(--em-border); border-radius:10px; background:var(--em-inset); font:11px/1.4 var(--em-mono)}
    .ems-dream-formula code {padding:2px 6px; border-radius:6px; background:var(--em-panel); border:1px solid var(--em-border); color:var(--em-text-primary)}
    .ems-weekday-strip {display:flex; flex-wrap:wrap; gap:5px}
    .ems-weekday-pill {appearance:none; min-width:34px; height:32px; padding:0 9px; border:1px solid var(--em-border); border-radius:999px; background:var(--em-surface); color:var(--em-text-secondary); font:600 12px/1 var(--em-sans); cursor:pointer; transition:transform 180ms var(--ems-spring), background-color 180ms, border-color 180ms, color 180ms, box-shadow 180ms}
    .ems-weekday-pill:hover:not(:disabled) {border-color:var(--em-border-hover); transform:translate3d(0,-1px,0)}
    .ems-weekday-pill:active:not(:disabled) {transform:scale(.93)}
    .ems-weekday-pill[data-on] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); box-shadow:0 2px 6px rgba(0,0,0,.18)}
    .ems-cal {display:grid; gap:7px; padding:10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-panel); max-width:360px}
    .ems-cal-head {display:flex; align-items:center; justify-content:space-between; gap:6px}
    .ems-cal-head-right {display:flex; align-items:center; gap:4px}
    .ems-cal-title {font:600 12.5px/1.2 var(--em-mono); letter-spacing:.02em}
    .ems-cal-nav,.ems-cal-today,.ems-cal-clear {appearance:none; border:1px solid var(--em-border); border-radius:8px; background:var(--em-surface); color:var(--em-text-primary); cursor:pointer; transition:transform 160ms var(--ems-spring), border-color 140ms, background-color 140ms}
    .ems-cal-nav {width:26px; height:24px; display:inline-flex; align-items:center; justify-content:center; font-size:14px; line-height:1; padding:0}
    .ems-cal-today,.ems-cal-clear {padding:3px 8px; font:11px/1.3 var(--em-sans)}
    .ems-cal-nav:hover:not(:disabled),.ems-cal-today:hover:not(:disabled),.ems-cal-clear:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--ems-faint)}
    .ems-cal-nav:active:not(:disabled),.ems-cal-today:active:not(:disabled),.ems-cal-clear:active:not(:disabled) {transform:scale(.94)}
    .ems-cal-dow {display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:3px; text-align:center; font:10.5px/1.4 var(--em-mono); color:var(--em-text-secondary)}
    .ems-cal-grid {display:grid; grid-template-columns:repeat(7,minmax(0,1fr)); gap:3px}
    .ems-cal-grid.is-slide-left {animation:ems-cal-slide-left 220ms var(--ems-fluid) both}
    .ems-cal-grid.is-slide-right {animation:ems-cal-slide-right 220ms var(--ems-fluid) both}
    @keyframes ems-cal-slide-left {from {opacity:0; transform:translate3d(14px,0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
    @keyframes ems-cal-slide-right {from {opacity:0; transform:translate3d(-14px,0,0)} to {opacity:1; transform:translate3d(0,0,0)}}
    .ems-cal-day {appearance:none; height:30px; border:1px solid transparent; border-radius:8px; background:transparent; color:var(--em-text-secondary); font:11.5px/1 var(--em-mono); font-variant-numeric:tabular-nums; cursor:pointer; display:inline-flex; align-items:center; justify-content:center; transition:transform 160ms var(--ems-spring), background-color 150ms, border-color 150ms, color 150ms}
    .ems-cal-day:hover:not(:disabled) {border-color:var(--em-border-hover); background:var(--em-faint)}
    .ems-cal-day:active:not(:disabled) {transform:scale(.9)}
    .ems-cal-day[data-other] {opacity:.38}
    .ems-cal-day[data-today] {box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--em-accent) 70%,transparent); font-weight:700}
    .ems-cal-day[data-active] {background:color-mix(in srgb,var(--em-primary-bg) 22%,var(--em-surface)); color:var(--em-text-primary); border-color:color-mix(in srgb,var(--em-primary-bg) 38%,var(--em-border))}
    .ems-cal-day[data-override='on'] {background:var(--em-primary-bg); color:var(--em-primary-fg); border-color:color-mix(in srgb,var(--em-primary-bg) 82%,var(--em-border)); font-weight:700}
    .ems-cal-day[data-override='off'] {background:transparent; color:var(--em-text-weak); border-color:color-mix(in srgb,var(--em-danger,#e06c75) 55%,var(--em-border)); border-style:dashed; text-decoration:line-through}
    .ems-cal-day.is-pop {animation:ems-cal-pop 240ms var(--ems-spring)}
    @keyframes ems-cal-pop {0% {transform:scale(.84)} 55% {transform:scale(1.1)} 100% {transform:scale(1)}}
    .ems-cal-foot {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; padding-top:3px; border-top:1px solid color-mix(in srgb,var(--em-border) 60%,transparent)}
    .ems-cal-legend {display:flex; align-items:center; gap:9px; flex-wrap:wrap; font-size:10.5px; color:var(--em-text-secondary)}
    .ems-cal-leg-item {display:inline-flex; align-items:center; gap:4px}
    .ems-cal-swatch {width:9px; height:9px; border-radius:3px; display:inline-block; border:1px solid var(--em-border)}
    .ems-cal-swatch.is-weekly {background:color-mix(in srgb,var(--em-primary-bg) 28%,var(--em-surface)); border-color:color-mix(in srgb,var(--em-primary-bg) 45%,var(--em-border))}
    .ems-cal-swatch.is-on {background:var(--em-primary-bg); border-color:var(--em-primary-bg)}
    .ems-cal-swatch.is-off {background:transparent; border:1px dashed color-mix(in srgb,var(--em-danger,#e06c75) 70%,var(--em-border))}
    .ems-module-unconfigured {filter:saturate(.2); opacity:.68; transition:opacity 160ms,filter 160ms}
    .ems-subcard.ems-module-unconfigured,.ems-module-unconfigured > .ems-subcard {border-style:dashed !important}
    .ems-module-unconfigured:hover,.ems-module-unconfigured:focus-within {opacity:.92; filter:saturate(.6)}
    .ems-models-switch {margin-bottom:10px}
    .ems-provider-manager {display:grid; gap:10px; min-width:0}
    .ems-provider-form {display:grid; gap:10px; min-width:0; border:1px solid var(--em-border); border-radius:13px; padding:11px; background:var(--em-surface)}
    .ems-model-head {display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap}
    .ems-inline-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap}
    .ems-model-options {display:flex; flex-wrap:wrap; gap:7px 14px; max-height:180px; overflow:auto; border:1px solid var(--em-border); border-radius:11px; padding:9px 10px; background:var(--em-panel); font:12px/1.5 var(--em-mono)}
    .ems-model-add {display:flex; align-items:flex-end; gap:8px; flex-wrap:wrap}
    .ems-model-add .ems-field {flex:1 1 190px}
    .ems-provider-list {display:grid; gap:8px}
    .ems-provider-row {display:flex; align-items:flex-start; justify-content:space-between; gap:10px; flex-wrap:wrap; border:1px solid var(--em-border); border-radius:12px; padding:10px 11px; background:var(--em-surface)}
    .ems-provider-main {display:grid; gap:2px; min-width:0}
    .ems-provider-meta {font:11px/1.45 var(--em-mono); word-break:break-all}
    .ems-provider-actions {display:flex; align-items:center; gap:6px; flex-wrap:wrap}
    .ems-provider-notice {color:var(--em-success)}
    .ems-provider-empty {padding:10px; border:1px dashed var(--em-border); border-radius:11px; text-align:center; font-size:12px}

    .ems-service-grid {display:grid; grid-template-columns:minmax(0,1.5fr) minmax(0,.8fr); gap:12px; align-items:start}
    .ems-service-main {display:grid; gap:9px; min-width:0}
    .ems-service-side {display:grid; gap:8px; min-width:0}
    .ems-service-grid .ems-engine-state {margin-bottom:0}
    .ems-switch-row {display:flex; align-items:center; gap:9px; flex-wrap:wrap; width:100%; padding:8px 10px; border:1px solid var(--em-border); border-radius:12px; background:var(--em-surface); font-weight:600}
    .ems-switch-row .ems-dim {font-weight:400}
    .ems-pass-compact {margin-top:11px; padding-top:9px; border-top:1px solid var(--em-border)}
    .ems-pass-compact ol {list-style:none; padding:0; margin:0; display:grid; gap:4px}
    .ems-pass-compact li {display:flex; align-items:center; gap:7px; flex-wrap:wrap; padding:5px 8px; border:1px solid var(--em-border); border-radius:9px; background:var(--em-surface); font:11px/1.5 var(--em-mono)}
    .ems-pass-compact li time {color:var(--em-text-secondary)}
    .ems-pass-compact li code {margin-left:auto}
    .ems-chain-state {display:flex; align-items:center; gap:7px; flex-wrap:wrap; font-size:12px; color:var(--em-text-secondary)}
    .ems-chain-state code {font:11px var(--em-mono); background:var(--em-selected); border-radius:999px; padding:2px 7px}
    .ems-node-grid {display:grid; gap:7px; grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr)); margin-top:9px}
    .ems-runtime-entry {display:flex; align-items:center; justify-content:space-between; gap:10px; width:100%; text-align:left; border:1px solid var(--em-border); border-radius:12px; padding:9px 11px; background:var(--em-surface); cursor:pointer; transition:transform 220ms var(--ems-spring),border-color 155ms}
    .ems-runtime-entry:hover {border-color:var(--em-border-hover); transform:translate3d(0,-2px,0); box-shadow:0 2px 8px color-mix(in srgb,var(--em-text-primary) 8%,transparent), inset 0 1px 0 color-mix(in srgb,var(--em-text-primary) 16%,transparent)}
    .ems-runtime-entry:active {transform:scale(.985); transition-duration:90ms}
    .ems-runtime-entry-main {display:grid; gap:3px; min-width:0}
    .ems-runtime-entry-meta {display:flex; align-items:center; gap:6px; flex:none; font:11px var(--em-mono)}
    @container ems-workspace (max-width:780px) {.ems-service-grid {grid-template-columns:minmax(0,1fr)}.ems-dream-bento {grid-template-columns:minmax(0,1fr)}}
    @container ems-workspace (max-width:900px) {.ems-brand {font-size:10px;letter-spacing:.06em}.ems-identity,.ems-command-actions {--ems-id-gap:4px}.ems-command {gap:0;padding:6px 9px}.ems-command-actions .ems-button {padding:4px 6px}.ems-theme-label {display:none}.ems-run-readout[data-running] {max-width:140px;padding:3px 7px;font-size:9px}}
    @container ems-workspace (max-width:620px) {.ems-bento {grid-template-columns:minmax(0,1fr)}.ems-archive {height:auto; grid-template-rows:none}.ems-archive > :is(.ems-preferences,.ems-projects) {max-height:max(480px,calc(100dvh - 180px))}.ems-card {border-radius:14px}.ems-identity > .ems-button {padding:4px 6px;font-size:10px}.ems-segments > button {padding:4px 7px}.ems-command {gap:0;padding:5px 8px}.ems-command-actions {gap:3px}.ems-queue {max-width:110px;white-space:normal;text-align:center;line-height:1.1}.ems-kind-grid {gap:3px}.ems-kind {padding:5px}.ems-kind-name {font-size:11px;gap:3px}.ems-run-readout[data-running] {max-width:100px;padding:3px 6px;font-size:9px}}
    @container ems-workspace (max-width:360px) {.ems-identity > .ems-button {white-space:normal;text-align:center;line-height:1.08}.ems-command {gap:0}.ems-queue {display:none}.ems-run-readout[data-running] {max-width:72px;padding:2px 5px;font-size:8px}.ems-command-actions {gap:2px}}
    @media(prefers-reduced-motion:reduce) {.ems-ambient {display:none}.ems-gauge-num {animation:none}.ems-flow,.ems-dream-capsule[data-running]::after,.ems-identity > .ems-button[data-running]::after,.ems-command[data-running]::after,.ems-button[data-state='busy'][data-running]::before {animation:none; background:none}.ems-workspace::before,.ems-workspace *, .ems-workspace *::before,.ems-workspace *::after {animation-duration:.01ms !important; animation-delay:0ms !important; transition-duration:.01ms !important}}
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
      // The graph is also rendered by Hermes, where host translation keys differ.
      未归类:'Unfiled', 未接受关系:'No relation accepted', 都不是:'Neither',
      用户诉求:'User request', 列表:'List', 结果视图:'Results view', 搜索结果:'Search results',
      当前筛选下没有结果:'No results for these filters', 没有找到匹配的记忆:'No matching memories',
      向量相似度:'Cosine similarity', 关联:'Related', 已失效:'Superseded',
      " 个原子": " atoms",
      "+ 新建": "+ New",
      "{n} 条不存在，已跳过": "{n} missing, skipped",
      "— 不改类型 —": "— keep kind —",
      "— 不改项目 —": "— keep project —",
      "— 选一个关系 —": "— pick a relation —",
      "✎ 人工修改于 ": "✎ edited ",
      "。项目/类型变了：下一轮连边会从这条之前重选候选，判过的对不再问，已有的边一条不删": ". Project/kind changed: the next link pass re-selects candidates from before this event, already-judged pairs are not asked again, and no edge is deleted.",
      "上游关联": "Upstream",
      "下游关联": "Downstream",
      "个编号不在库里": "IDs not in the database",
      "人工": "human",
      "人工连一条边": "Draw a relation by hand",
      "仅显示命中": "Show matches only",
      "从一个项目出发，探索它的记忆星系。": "Start with a project and explore its memories.",
      "从一天出发，沿记忆的关系漫游。": "Start with a day and follow its connections.",
      "会话": "Session",
      "会话：": "Session: ",
      "保存中…": "Saving…",
      "保存关系": "Save relation",
      "保存并更新向量": "Save and re-embed",
      "候选边不用重算：游标已经在这批事件之前": "No reseat needed: the cursor is already before these events",
      "全部会话": "All sessions",
      "全部日期": "All dates",
      "关系": "Relation",
      "关系名": "Relation labels",
      "写入成功，刷新失败：": "Saved, but refresh failed: ",
      "切换日期或项目": "Switch date or project",
      "切换焦点星系": "Switch galaxy",
      "创建中…": "Creating…",
      "创建记忆": "Create memory",
      "判定：无关系": "Judged: no relation",
      "刷新数据": "Refresh data",
      "前": "earlier",
      "包含一跳邻居": "Include one-hop neighbors",
      "原子": "atoms",
      "取消选择": "Clear selection",
      "后": "later",
      "向量 {a} 条重算 / {b} 条跳过（": "Re-embedded {a} / skipped {b} (",
      "向量 {n} 条已重算": "Re-embedded {n}",
      "否定": "Negate",
      "命中": "matched",
      "因为": "Because",
      "图例与图谱工具": "Legend and graph tools",
      "复原布局": "Reset layout",
      "已保存，Embedding 向量已重算（{n} 维）": "Saved; embedding re-embedded ({n} dims)",
      "已保存；向量没有更新：": "Saved; the vector was not updated: ",
      "已改 {n} 条": "Updated {n}",
      "已标记重算候选边：下一轮连边会从最早的这条之前开始，判过的对不再问": "Candidate reseat marked: the next link pass starts before the oldest of these; already-judged pairs are not asked again",
      "应用": "Apply",
      "应用中…": "Applying…",
      "所属项目": "Project",
      "扫描": "Scanned",
      "批量编辑": "Batch edit",
      "按日期探索": "Explore by date",
      "按项目探索": "Explore by project",
      "搜索记忆或输入 #编号 / 30-42": "Search memories or enter #ID / 30-42",
      "收起编辑": "Close editor",
      "改变": "Change",
      "改这条边的关系": "Edit this relation",
      "改项目会重算向量与跨项目标记；已有的边一条不删": "Changing a project re-embeds and re-marks cross-project edges; no edge is deleted",
      "断开": "Disconnect",
      "新建记忆": "New memory",
      "无": "none",
      "无会话": "No session",
      "无法识别": "Unrecognized",
      "日期": "Date",
      "日期时间": "Date and time",
      "星图画布：拖动平移、滚轮缩放，按住 Shift 框选": "Star chart: drag to pan, scroll to zoom, or Shift-drag to select",
      "显式边": "explicit edges",
      "显示关系名": "Show relation names",
      "显示灰边": "Show gray edges",
      "未归类（清空项目）": "Unfiled (clear project)",
      "未知原因": "unknown reason",
      "条": "items",
      "条显式关联": "explicit relations",
      "查找…": "Find…",
      "查看检索结果": "View search results",
      "检索": "Search",
      "模型判定": "model",
      "模型原判：": "Original model choice: ",
      "正文": "Text",
      "没有符合条件的选项": "No matching options",
      "没有边": "No edges",
      "清空关系筛选": "Clear relation filters",
      "清空筛选": "Clear filters",
      "清除检索": "Clear search",
      "灰边": "grey edges",
      "相关关系链": "Related chains",
      "确认遗忘": "Forget",
      "类型": "Kind",
      "细化": "Refine",
      "编号：": "IDs: ",
      "编辑记忆": "Edit memory",
      "置信 ": "Confidence ",
      "记忆图谱": "Memory graph",
      "记忆已创建，但刷新失败：": "Memory created, but refresh failed: ",
      "语义命中条数": "Semantic search limit",
      "语义检索或序号直达": "Search memories or go to an ID",
      "请选择有效时间": "Choose a valid date and time",
      "跨星系筛选；不改变当前探索维度": "Filter across galaxies without changing how they are grouped",
      "跨项目": "Cross-project",
      "跨项目标记 {n} 条已修正": "Fixed {n} cross-project mark(s)",
      "跳过": "skipped",
      "载入记忆图谱…": "Loading the graph…",
      "返回入口": "Back to explorer",
      "这一对问过模型，但没有过 margin —— 没有连边": "The model judged this pair but it did not clear the margin — no edge",
      "这个星系没有符合当前筛选的原子。": "No atoms in this galaxy match the current filters.",
      "连上": "Connect",
      "选择探索维度": "Choose how to explore",
      "选项目或类型后应用": "Pick a project or kind, then apply",
      "重复": "Repeat",
      "重置视角": "Reset view",
      "问题一 · 后一条相对前一条": "Question 1 · later vs earlier",
      "问题二 · 补充关系": "Question 2 · detail relation",
      "项目与日期筛选": "Filter by project or date",
      "（这一问没有留档）": "(nothing recorded for this question)",

      档案:'Archive', 星图:'Star chart', 梦境:'Dreaming', 设置:'Settings', 关闭:'Close', 返回:'Back', 常驻用户偏好与画像:'Standing preferences & profile', 全部:'All',
      常驻偏好:'Preferences', 项目档案:'Project archive', 记忆脉搏:'Memory pulse', 原子总数:'Atoms', 有效边数:'Edges', 已判对数:'Judged pairs',
      会话活动:'Session activity', 会话记录:'Sessions', '按事件聚合的会话时间范围，并非会话摘要。':'Session ranges derived from events, not summaries.',
      未分类:'Uncategorized', '没有逐条记录确认时间。':'This file has no per-entry confirmation timestamps or event provenance.',
      '档案文件更新时间':'Archive file modified', '未配置前置记忆目录。':'No front-memory directory is configured.', '暂无可读取的常驻偏好。':'No readable standing preferences.',
      '档案计入次要归属；星图按主项目显示星体。':'Archive counts secondary memberships; the chart groups stars by primary project.',
      '暂无项目':'No projects', '暂无项目简介':'No project description', '暂无项目基本信息':'No project context', '暂无会话活动':'No session activity',
      '在星图中探索 →':'Explore in star chart →', 最近活跃:'Last active', 创建时间:'Created', 未活跃:'No activity', 项目基本信息:'Project context', 项目简介:'Project description',
      事件:'Events', 活跃:'Active', 归档:'Archived', 'kind 分布':'Kind distribution', 决定:'Decision', 尝试:'Attempt', 结果:'Result', 变更:'Change', 教训:'Lesson',
      当前轮:'This pass', 上次使用:'Last used', 待判事件:'Pending events', 待判对数:'Pairs remaining', 自动调度:'Schedule', 空闲:'Idle', 运行中:'Running', 已暂停:'Paused',
      判边运行中:'Judging', 梦境整理中:'Dreaming', '前往设置 · 调度与策略':'Open Settings · Schedule & policy', '前往梦境整理':'Open Dreaming', 已整理:'Organized', 已确认:'Confirmed', 已驳回:'Rejected', 已恢复:'Restored',
      等待计算:'Calculating', 已判:'Judged', 边:'edges', 对:'pairs', 完成:'Completed', '暂无运行记录':'No passes yet', '已在队列中':'Queued',
      后端链路:'Backend chain', 后端:'Backend', 新建后端:'New backend', 禁用:'Disable', 启用:'Enable', 已禁用:'Disabled',
      常规:'Regular', 深度:'Deep', 设为常规:'Set regular', 设为深度:'Set deep', 取消深度:'Clear deep',
      '取消独立深度模型，改回沿用常规模型':'Clear dedicated deep model and follow regular',
      其他可用模型:'Other available models',
      '尚未配置梦境整理模型，请点击右上角「管理模型与端点」添加。':'No dreaming models configured yet. Click "Manage models & endpoints" to add one.',
      运行时已就绪:'Runtime ready', 运行时未安装:'Runtime not installed',
      语义搜索已就绪:'Semantic search ready', 语义搜索未就绪:'Semantic search not ready',
      '本地语义搜索模型，用于向量召回':'Local semantic search model for vector recall',
      '管理定期整理的常规与深度模型':'Manage regular and deep models for periodic dreaming',
      已生效:'Active', 未生效:'Inactive', 已停用:'Disabled', 未选模型:'No model',
      已开启:'Enabled', 未开启:'Off', 生效:'Active',
      '尚未安装本地 GGUF 模型，请点击右上角按钮安装。':'No local GGUF models installed yet. Click the button above to install.',
      管理:'Manage', 已保存梦境模型配置:'Dreaming model updated',
      已保存链路顺序:'Chain order saved', '拖动调整优先级，靠上优先':'Drag to reorder priority (top runs first)',
      '当前未启用任何后端节点，将使用默认单端点配置。':'No backend nodes enabled; using default single endpoint.',
      模型:'Model', 模型与运行时:'Models & runtime', 连接:'Connection', '服务连接':'Service connection', '连接测试':'Test connection',
      已配置:'Configured', 未连接:'Disconnected', '已加入链路':'In chain', '配置与历史重算':'Settings & historical recalculation', '清空连边并重跑':'Clear edges and rerun',
      '确认清空全部边和判过的对？删除后不可恢复。':'Clear all edges and judged pairs? This cannot be undone.', '连边数据已清空，游标已归零。':'Edges and judged pairs cleared; cursor reset.',
      '回合记忆抽取失败':'Memory extraction failures', '这些回合未写入记忆。修好抽取模型后可以清除记录。':'These turns were not saved to memory. Clear the notices after fixing extraction.',
      '输出无法解析':'Invalid response', '调用失败':'Request failed', 清除:'Clear', 刷新:'Refresh', 重试:'Retry', 载入中:'Loading', '暂无日志':'No logs', '没有匹配的日志':'No matching logs',
      '搜索日志':'Search logs', 跟随最新:'Follow tail', 日志级别:'Log level', '连接中…':'Connecting…', 'daemon 不可达':'Daemon unavailable',
      重启服务:'Restart service', 停止服务:'Stop service',
      '停止 eventmem 服务？服务会先处理完正在进行的工作，然后退出，且不会自动重新启动。':'Stop the eventmem service? In-flight work will finish first, then the service exits and will not restart automatically.',
      '服务已停止':'Service stopped',
      '正在请求停止服务…':'Requesting service stop…',
      '已请求停止服务：正在进行的工作会先处理完，然后退出。需要时重新打开 Agent 或启动 eventmem 即可恢复。':'Stop requested: in-flight work will finish first, then the service exits. Reopen the Agent or launch eventmem when you need it again.',
      停止服务请求失败:'Stop service request failed',
      示例:'Example', 工作习惯:'Work style', 代码风格:'Code style',
      '结论先行，回复尽量精简直接':'Lead with the conclusion; keep replies concise',
      '脚本和工具默认优先使用 Python':'Default to Python for scripts and tooling',
      笔记工具重构:'notes-app', '整理组件拆分与深浅色主题切换规则':'Component split and light/dark theme rules',
      自动化部署:'deploy-pipeline', '记录服务端口、环境变量与回滚检查清单':'Service ports, env vars, and rollback checklist',
      '暂无记忆，后续对话将在这里连成星图。':'No memories yet — future conversations will appear here as a connected star chart.',
      '应用切换并排队重算':'Apply switch & queue recalculation', '已应用切换：下一轮将按新链路运行。':'Switch applied: the next pass uses the updated chain.',
      跟随宿主:'Follow host', 浅色:'Light', 暗黑:'Dark', 主题:'Theme', 返回分区:'Back to sections', 条数:'Items', 服务状态:'Service status', 日志:'Logs', '全部关闭':'Close all', 立即处理:'Immediate', 固定间隔:'Interval', 每天:'Daily', 每周:'Weekly',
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
      指南:'Guide', '记忆后台使用指南':'Memory Console Guide', 引导步骤:'Guide steps', 跳过引导:'Skip guide', 上一步:'Back', 下一步:'Next',
      '第 {step} 步：{title}':'Step {step}: {title}', '试试这样点':'Try this',
      '欢迎来到记忆后台':'Welcome to Memory Console',
      '自动记下对话重点':'Remember the important parts of your chats',
      '聊过的重要决定、资料和背景会按时间存成一条条记忆，不会互相覆盖。':'Important decisions, information, and background are saved in order, without overwriting earlier notes.',
      '习惯通用，项目分开':'Keep your habits consistent and your projects separate',
      '你的长期习惯到哪都有效，每个项目的讨论各自整理，不会串台。':'Your preferences carry over to every chat, while each project keeps its own history.',
      '越用越懂你':'Get more helpful context over time',
      '相关的记忆会自动串起来，下次聊天就能找回最有用的前因后果。':'Related memories are linked so the assistant can find the most useful context next time you chat.',
      '管理你的长期习惯':'Manage your lasting preferences',
      '这里存着你希望助手一直遵守的习惯、称呼和工作规矩，每次对话都会用到。':'Save what you want the assistant to remember in every chat, from what to call you to how you like to work.',
      '点「新增」补充一条，点「删除」移除过时的习惯。切到「会话活动」可看最近聊过的会话。':'Choose “Add” to set a preference or “Delete” to remove outdated ones. Open “Session activity” to see your recent sessions.',
      '按项目整理记忆':'Keep memories organized by project',
      '不同主题的对话会分到对应的项目卡片里，就像整理好的文件夹。':'Chats on different topics are grouped into project cards, like tidy folders.',
      '打开项目卡片可修改简介；点「在星图中探索」翻看这个项目的历史记录和来龙去脉。':'Open a project card to edit its description. Choose “Explore in star chart” to browse its past memories and see how they connect.',
      '在星图里翻看记忆脉络':'See how your memories connect',
      '每个光点都是一条记忆，连线表示它们有关联，例如一条记忆补充或更新了另一条。':'Each point is a memory. Lines connect memories that add to, update, or explain one another.',
      '左键拖动空白处可平移，滚轮可缩放。点光点在右侧看原文和相关记忆；点错连的线可在右侧删掉。':'Left-drag an empty area to pan and scroll to zoom. Select a point to read it and see related memories. Select an incorrect line to remove it in the side panel.',
      '星图暂未显示；连接服务或等图表载入后即可探索。':'If the chart is not visible yet, check the service connection or wait for it to load.',
      '安装或更换本地模型':'Install or change local models',
      '刚装好时可以按关键词搜索。装好本地模型后，搜索能理解意思，记忆之间也能自动连起来。':'You can already search by keyword. Local models let search understand meaning and automatically link related memories.',
      '在模型面板选择一键安装推荐组合':'Open “Models & backends” to install Qwen3-0.6B Embedding or the local judge model independently. Power users can also connect LM Studio, local servers, or remote APIs in “Edge judgments”.',
      '准备就绪':'You’re ready to go',
      '随时可以到「设置」里点「指南」再看一遍。现在要先配置模型，还是先随便逛逛？':'Open “Guide” in Settings any time to see this again. Set up your models now or take a look around first.',
      '立即打开模型配置':'Open model setup now', '先自己逛逛':'Explore on my own', '先连接记忆服务':'Connect the memory service',
      '在本机搜索和整理记忆':'Search and organize memories on this device',
      已启用:'Enabled', 已关闭:'Disabled', 模型已配置:'Model configured', 未配置独立模型:'Independent model is not configured',
      增量游标:'Incremental cursor', 变更:'Changes', 最早等待:'Oldest wait', 上次运行:'Last run', 待验证:'Pending verification',
      候选假设:'Candidate hypothesis', 待确认提案:'Proposed change', 已人工确认:'Human confirmed', 深度已验证:'Deep verified', 已脱离:'Detached',
      项目:'Project', 全部状态:'All statuses', 全部项目:'All projects', 暂无认知条目:'No claims yet', 全局偏好:'Global preferences', 认知条目:'Claim',
      版本历史:'Version history', 证据:'Evidence', 变更记录:'Change log', 确认:'Confirm', 恢复:'Restore',
      恢复到最近确认版本:'Restore latest confirmed', 确认此版本:'Confirm this version', 恢复此版本:'Restore this version', 已确认:'Confirmed', 已恢复:'Restored',
      操作失败:'Operation failed', 更新时间:'Updated', 当前版本:'Current', 点击查看事件:'View event', 事件原文:'Event content',
      条目详情:'Claim details', 待处理提案:'Open proposals', 已验证:'Verified', 发现:'Findings', 冲突:'Conflicts',
      关键点:'Key points', 开放问题:'Open questions', 后续追问:'Follow-up', 追问内容:'Follow-up question', 继续运行:'Resume',
      取消运行:'Cancel run', 回滚已应用:'Roll back applied', '确认回滚？将撤销本次运行已写入的变动。':'Roll back? Applied changes from this run will be undone.',
      回滚:'Roll back', 接受:'Accept', '未勾选的项目将按拒绝处理。':'Unchecked items will be rejected.', 应用决策:'Apply decisions',
      运行详情:'Run details', 状态:'Status', 模型调用:'Model calls', 工具调用:'Tool calls', 批次:'Batches', 已读事件:'Events read',
      失败:'Failed', 已完成:'Completed', 部分完成:'Partial', 已取消:'Cancelled', 排队中:'Queued', 等待中:'Waiting', 未运行:'Never',
      历史深度运行:'Deep run history', 暂无运行:'No runs yet', 开始深度整理:'Start Deep Dreaming', 分析项目:'Project scope',
      分析范围:'Time range', 全部历史:'All history', 最近成功之后:'Since last success', 时间范围:'Time range', 开始时间:'Start time', 结束时间:'End time',
      '不允许（无历史成功运行）':'Unavailable (no prior successful run)', 允许写入全局偏好:'Allow global preference writes',
      跨项目只读检索:'Cross-project read-only retrieval', 允许修改当前项目:'Allow current project writes', 自定义提示:'Custom prompt',
      '可选：补充本次整理的重点（最多 8000 字）':'Optional focus for this run (up to 8000 characters)', 估算中:'Estimating…', 预计读取事件:'Events to read',
      预计批次:'Estimated batches', 工具调用预算:'Tool call budget', '预计 token':'Estimated tokens', 开始运行:'Start run', 刷新估算:'Refresh estimate',
      累计变化阈值:'Changes before a run', '空闲触发（分钟）':'Idle trigger (minutes)', '最长等待（小时）':'Max wait (hours)', 自定义提示词:'Custom prompt',
      独立模型:'Independent model', 接口路径:'API path', 模型名:'Model name', APIKey环境变量:'API key environment variable', '超时（秒）':'Timeout (seconds)',
      温度:'Temperature', 每次模型调用上限:'Max model calls', 每次工具调用上限:'Max tool calls', '上下文 token':'Context tokens', '最大输出 token':'Max output tokens',
      保存配置:'Save settings', 'API key 只从环境变量读取，不在此保存明文。':'The API key is read from the environment variable only; no secret is stored here.',
      暂无待处理的变更:'No pending changes', 查看:'Open', 审核状态:'Review status', 文件:'File', 分区:'Section', 版本:'Version', 内容:'Content', 理由:'Reason',
      深度运行:'Deep runs', 运行类型:'Kind', 触发:'Trigger', 范围:'Scope', 待处理:'Open', 拒绝:'Reject', 编辑提案:'Edit proposal',
      '第 {n} 版':'Version {n}', 正在运行:'Running', 已部分完成:'Partial', 已成功:'Completed', 未处理:'Unprocessed',
      '历史深度运行':'Deep run history', '刷新列表':'Refresh list',
      暂无证据:'No evidence yet', 暂无变更记录:'No change log yet', 没有待处理的提案:'No open proposals', 进度:'Progress',
      需要人工复核:'Needs human review', 发送追问:'Send follow-up', '配置项必须是数字。':'Settings must be numbers.',
      已更新:'Updated', 已应用:'Applied', 已开始深度整理:'Deep Dreaming started',
      // Top-level spaces and Dreaming review/history
      待审核:'Review', 整理记录:'Run history', 待确认:'Pending review', 待决定:'To decide', 全部待审:'All pending',
      '梦境整理已开启':'Dreaming on', '已是最新':'Up to date', '条待整理':'to organize', '梦境整理已关闭':'Dreaming off', '未配置模型':'Model not configured',
      条待审核:'to review', 目标项目:'Project', 改动内容:'Change', 来源事件:'Source events', 暂无来源事件:'No source events', 详情:'Details',
      全文编辑:'Full-doc edit', 字:'chars',
      整理新增:'Organize new', 整理中:'Organizing…', 已整理新增:'New changes organized', 没有待整理的新内容:'No new changes to organize',
      梦境整理未开启:'Dreaming is off', 档案未启用:'Archive is not enabled', 已有整理任务正在运行:'A run is already in progress',
      当前无法整理:'Cannot organize right now', 整理未完成:'Organize failed', 驳回:'Reject', 已驳回:'Rejected', 驳回并让模型重改:'Reject & ask model to revise',
      '版本已过期，条目已被更新，请刷新后重试。':'This entry was updated (stale version). Refresh and try again.',
      '档案已被手动修改，已跳过自动改写并脱离托管。':'The archive was manually edited, so automatic rewriting was skipped and this entry was detached.',
      '条目不存在或已被移除。':'This entry does not exist or was removed.', 模型调用失败:'Model request failed',
      修改意见:'Revision notes', '请填写修改意见。':'Enter revision notes.', 提交修改意见:'Submit revision', 返回条目:'Back to claim',
      '正在提交…':'Submitting…', 说明希望模型如何修改这条内容:'Describe how the model should revise this entry', 修改结果:'Revision result', 已提交修改意见:'Revision submitted',
      对话过程:'Conversation', 系统提示:'System prompt', 用户:'User', 助手:'Assistant', 工具:'Tool', 消息:'Message', 思考过程:'Reasoning',
      工具调用:'Tool calls', '加载对话中…':'Loading conversation…', 暂无对话记录:'No conversation yet', 工具结果:'Tool result',
      '确认驳回这条待审核内容？':'Reject this pending entry?', '驳回原因（可选）':'Rejection reason (optional)',
      '可补充原因，便于后续追溯':'Optional: add a reason for future reference', '正在驳回…':'Rejecting…', '确认驳回':'Reject entry',
      高级配置:'Advanced configuration', '高级配置（JSON）':'Advanced configuration (JSON)', 清除密钥:'Clear key', 取消清除:'Cancel clear',
      '已标记清除密钥，保存后生效。':'Key will be cleared when you save.', '填写新密钥后保存即替换；留空沿用已保存密钥。':'Enter a new key to replace the saved one; leave blank to keep it.',
      '接口路径、超时与温度请直接填写；extra_body 仅用于透传额外 JSON 参数，留空即 {}。不展开时保持原有值不变。':'Enter the API path, timeout and temperature directly; use extra_body only to pass through extra JSON parameters (blank means {}). Values stay unchanged unless you edit them.',
      '额外请求参数 extra_body（可选 JSON）':'Extra request parameters extra_body (optional JSON)',
      '高级配置不是合法的 JSON。':'Advanced configuration is not valid JSON.', '高级配置必须是 JSON 对象。':'Advanced configuration must be a JSON object.',
      '高级配置的 path 必须是字符串。':'Advanced configuration "path" must be a string.',
      '高级配置的 timeout 必须是不小于 1 的数字。':'Advanced configuration "timeout" must be a number of at least 1.',
      '高级配置的 temperature 必须在 0 到 2 之间。':'Advanced configuration "temperature" must be between 0 and 2.',
      '高级配置的 extra_body 必须是 JSON 对象。':'Advanced configuration "extra_body" must be a JSON object.',
      '请填写有效的模型调用与工具调用上限。':'Enter valid model and tool call limits.',
      遗忘此记忆:'Forget this memory', '确认遗忘这条记忆？相关连边和整理证据会一并移除':'Forget this memory? Related edges and organization evidence will also be removed.',
      已遗忘:'Memory forgotten', 遗忘失败:'Could not forget memory',
      暂无待审核条目:'Nothing to review.', 暂无整理记录:'No runs yet.', 深度整理:'Deep organize',
      整理详情:'Run details', 待确认或待决定:'Pending / to decide', 全部待审项:'All pending', '待确认 / 待决定':'Pending / to decide',
      '当前后台服务尚未启用梦境接口，请重启或更新后台服务。':'The background service does not expose Dreaming yet. Restart or update it and try again.',
      '梦境数据加载失败':'Could not load Dreaming data', '后台梦境接口未启用':'Dreaming service unavailable',
      开始深度整理:'Start deep organize', 整理设置:'Organize settings', 运行与配置:'Run & settings', 实时日志:'Live logs', 服务与调度:'Service & schedule',
      调度与策略:'Schedule & policy', 维护与重建:'Maintenance & rebuild', 外观:'Appearance', 高级调优:'Advanced tuning',
      Embedding:'Embedding', 重算全部向量:'Re-embed all vectors', '清空连边并立即重跑':'Clear edges & re-run now',
      '已启动向量重算（后台运行）':'Re-embed job started in background', '更多自定义主题色配置将在后续版本开放。':'More custom accent and theme color options will be added in a future release.',
      '更换模型后可重算全部向量或清空连边并立即重跑；不影响已保存的事件与档案。':'After changing models, re-embed all vectors or clear edges and immediately re-run; saved events and archive entries stay intact.',
      '用当前 Embedding 模型重新编码全部事件向量（后台运行）。':'Re-encode all event vectors using the current Embedding model (runs in the background).',
      '清空全部边和已判对，游标归零，并立即启动一轮重判。':'Clear all edges and judged pairs, reset the cursor, and start a fresh pass immediately.',
      '主题配色':'Theme palette', '已清空连边并立即触发重判':'Cleared edges and queued an immediate re-run',
      '确认重算全部事件向量？':'Re-embed all event vectors?', '确认清空全部边和判过的对并立即重判？删除后不可恢复。':'Clear all edges and judged pairs and immediately re-run? This cannot be undone.',
      模型与后端:'Models & backends', 关系判边:'Edge judgments', 本地运行时与模型管理:'Local runtime & models', 当前生效链路:'Active chain',
      '一键安装 Qwen3-0.6B Embedding':'Install Qwen3-0.6B Embedding',
      '已安装 Qwen3-0.6B Embedding':'Qwen3-0.6B Embedding installed',
      '一键安装本地判别模型':'Install Local Judge Model',
      '本地判别模型与运行时':'Local judge model & runtime',
      '已装本地判别模型':'Installed local judge models',
      '尚未安装本地判别模型':'No local judge models installed yet',
      '下载源':'Download source',
      '自定义镜像地址':'Custom mirror URL',
      '仅下载/更新 llama.cpp':'Download / update llama.cpp only',
      '安装模型并生成配置':'Install model & create config',
      '安装中…':'Installing…',
      '语义搜索已就绪':'Semantic search ready',
      '语义搜索未就绪':'Semantic search not ready',
      '运行时未安装':'Runtime not installed',
      '尚未安装 llama.cpp':'llama.cpp is not installed yet',
      '已就绪':'Ready',
      '未就绪':'Not ready',
      '后端名':'Backend name',
      '量化':'Quantization',
      '自定义 llama.cpp 下载地址（留空则按硬件自动匹配）':'Custom llama.cpp URL (leave blank to auto-match hardware)',
      '装完自动启用':'Activate automatically after install',
      '跳过 llama.cpp（我已经有）':'Skip llama.cpp (already installed)',
      '覆盖已有配置':'Overwrite existing config',
      '请输入自定义镜像 URL':'Enter a custom mirror URL',
      '当前记忆服务版本较旧，请升级后使用一键安装。':'This memory service is too old for one-click installation. Upgrade it to enable installs.',
      '已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）':'Started installing Qwen3-0.6B Embedding (~0.6 GB)',
      '已开始安装本地判别模型':'Started installing local judge model',
      '开始下载 llama.cpp':'Downloading llama.cpp',
      '安装任务已开始':'Install job started',
      '安装完成':'Installation complete',
      '安装失败':'Install failed',
      '语义搜索模型':'Search model',
      '本地模型运行程序':'Local model runner',
      '本地整理模型':'Local judge model',
      '空闲':'Idle',
      '进行中':'Running',
      '完成':'Done',
      '准备中':'Preparing',
      'Hugging Face（官方）':'Hugging Face (Official)',
      '国内镜像（hf-mirror.com）':'HF-Mirror (China)',
      '自定义地址':'Custom URL',
      '步骤':'Step',
      '本地语义搜索模型（约 0.6 GB，可直接运行于 CPU）。':'Local semantic search model (~0.6 GB, runs on CPU).',
      '自动按硬件安装 llama.cpp 与 {model}（{size}），装完加入判边链路。':'Installs llama.cpp and {model} ({size}) for your hardware, then adds it to the chain.',
      '一键安装 {model} 判别模型':'Install {model} Judge Model',
      '自动按硬件安装 llama.cpp 与默认判别模型，装完加入判边链路。':'Installs llama.cpp and the default judge model for your hardware, then adds it to the chain.',
      暂无节点:'No nodes', 未选择:'None', 运行时就绪:'Runtime ready', 运行时未就绪:'Runtime not ready', 运行时与模型文件:'Runtime and model files',
      历史重算:'Recalculate history', '最近几轮':'Recent passes', 服务连接:'Service connection', 自动调度:'Auto schedule',
      已暂停自动调度:'Auto schedule paused', 已开启自动调度:'Auto schedule on', 已开始处理:'Started', 已有任务在运行:'A run is already in progress',
      梦境整理:'Dreaming', 高级选项:'Advanced options', '关注方向（可选）':'Focus (optional)', 预算预估:'Budget estimate',
      开始深度整理:'Start deep organize', 保存:'Save', '只填写环境变量名，不保存密钥。':'Environment variable name only; no secret is stored.',
      'Base URL':'Base URL', 模型名:'Model name', 'API Key 环境变量':'API key env var', 接口路径:'API path', 触发阈值:'Trigger threshold',
      空闲分钟:'Idle minutes', '最长等待（小时）':'Max wait (hours)', '超时（秒）':'Timeout (seconds)', 温度:'Temperature',
      每次模型调用上限:'Max model calls', 每次工具调用上限:'Max tool calls', '上下文 token':'Context tokens', '最大输出 token':'Max output tokens',
      自定义提示词:'Custom prompt', 保存设置:'Save settings', 未保存:'Unsaved', 已是最新状态:'Up to date',
      '增量整理时间':'Incremental schedule', '深度整理时间':'Deep schedule',
      '即时整理（不推荐）':'Instant (not recommended)', '定时整理':'Scheduled',
      '区间间隔':'Range interval', '固定间隔':'Fixed interval',
      '固定间隔（分钟）':'Fixed interval (min)', '最短间隔（分钟）':'Min interval (min)', '最长间隔（小时）':'Max interval (hours)',
      '变更缩短倍率':'Change/decision multiplier', '条数缩减起算阈值':'Count decay start', '每超 1 条缩减倍率':'Per-extra-item multiplier',
      '缩减倍率必须在 (0, 1] 之间，起算阈值须 ≥ 1。':'Multipliers must be in (0, 1] and the count threshold must be at least 1.',
      '有教训时自动拉到最短间隔':'Lessons pull interval down to minimum',
      '强制触发阈值（条）':'Force threshold (events)',
      '每周整理日':'Weekly days', '整理时间':'Run time', '自动深度整理':'Auto deep organize',
      '日历单日开关':'Click a date to override', '每周规则':'Weekly rule', '单日开启':'Forced on', '单日关闭':'Forced off',
      '清除单日覆盖':'Clear overrides', '今天':'Today', '个单日覆盖':'overrides',
      '例：教训':'Lesson', '变更/决定':'Change/Decision', '当前规则预览':'Live preview',
      '上个月':'Previous month', '下个月':'Next month',
      '一':'Mon', '二':'Tue', '三':'Wed', '四':'Thu', '五':'Fri', '六':'Sat', '日':'Sun',
      '原理':'How it works', '界面':'Console', '去配置模型':'Configure models', '开始使用':'Get started',
      '记忆怎么写':'How memories are saved',
      '每次对话后，LLM 写入一条记忆包含两部分：用户问了什么（user_cue）和模型做了什么（text）。':'After each turn, the LLM saves two parts: what you asked (user_cue) and what it did (text).',
      'Embedding 模型：按意思找记忆':'Embedding: recall by meaning',
      '每次用户问问题时，Embedding 模型会把语义相近的历史记忆找回来展示给 LLM。如果没有 Embedding 模型，也会自动回退到字符匹配模式！':'On every question, the Embedding model retrieves semantically similar memories for the LLM. No Embedding model? It automatically falls back to keyword matching!',
      '判别模型（可选，默认关闭）：用逻辑关系追踪变更':'Decision model (optional, off by default): track changes with logic',
      '判别模型用来判断不同事件之间是否有逻辑关联（如改变、否定、因为、细化）。v0.7.2 起默认关闭，直接用纯向量 + Dreaming 即可；如需追踪随时间变更的历史，可在设置中随时开启。':'The decision model checks logical links between memories (supersedes, negates, because, refines). Off by default since v0.7.2 (vector RAG + Dreaming works out of the box); enable it in Settings anytime if you want temporal change tracking.',
      'CPU 就能跑，不刚需显卡':'Runs on CPU—no GPU required',
      '当然！这两个模型都能在 CPU 上直接运行，并不刚需 GPU！你可以自由选择本地或者云端 API 服务来使用，一句话就可以让你的 Agent 帮你配置一个好用的本地模型。':'Both models run right on your CPU—no GPU required! Pick local or cloud APIs freely, or just ask your Agent in one sentence to set up a local model for you.',
      'Dreaming：后台悄悄整理的助手':'Dreaming: quiet background organizer',
      'Dreaming 是负责在后台悄悄整理你的偏好和项目需求的助手。它会阅读你新增的记忆片段来进行联想和整理！':'Dreaming quietly reads your new memory snippets in the background, connects the dots, and organizes your preferences and project notes!',
      '档案：你的偏好与项目资料':'Archive: preferences & projects',
      '这里放着你的长期偏好和每个项目的背景资料，每次对话都会自动参考。平时不需要操心，想手动补充或改写随时点开就能编辑。':'Your standing preferences and project backgrounds live here and are referenced automatically in every chat. Open any item anytime to add or edit.',
      '星图：一眼看清记忆脉络':'Star chart: see how memories connect',
      '每颗光点是一条记忆，连线表示它们之间的逻辑关系。拖动平移、滚轮缩放，点开光点能看原文和前因后果；发现连错的线也能直接删掉。':'Each dot is a memory and each line is a logical link. Drag to pan, scroll to zoom, click any dot to inspect its source, and remove wrong links directly.',
      '梦境与设置：审核整理、管理模型':'Dreaming & Settings: review and configure',
      '在「梦境」里随时审核后台整理出的变动，不满意一键驳回或让它重改，也能手动发起深度整理；在「设置」里管理三个模型、调整记忆预算或查看实时日志。':'Review background updates in Dreaming—reject or revise anything, or run Deep Dreaming on demand. Manage all three models, memory budget, and live logs in Settings.',
      '对话':'Chat', '用户问了什么':'What you asked', '模型做了什么':'What the model did',
      '苹果':'Apple', '香蕉':'Banana', '论文':'Paper',
      '周三下午开组会':'Team sync on Wed PM', '组会改到周五上午':'Moved sync to Fri AM',
      '本地 CPU':'Local CPU', '云端 API':'Cloud API', '帮我配个本地模型':'Set up a local model',
      '用户偏好':'Preferences', '删除连线':'Remove link', '梦境审核':'Review',
      '梦境整理设置':'Dreaming settings', '打开设置':'Open settings',
      '梦境整理与深度整理共用这套模型':'Dreaming and deep Dreaming share this model',
      已触发立即处理:'Immediate run started', 立即处理失败:'Immediate run failed', 未配置:'Not configured',
      '已暂停，后台不会自动运行记忆连边':'Paused — background memory-edge judging is off', 按计划自动运行记忆连边:'Runs memory-edge judging on schedule',
      最近运行:'Recent runs', '本机运行时与已下载模型':'Local runtimes and downloaded models',
      '重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。':'Restart the eventmem service? It will be briefly unavailable while in-flight work finishes.',
      '暂时无法读取审核条目':'Could not load review items', '暂时无法读取整理记录':'Could not load runs',
      当前配置:'Current setup', 沿用设置:'Use settings', 默认:'Default', 自定义:'Custom', '关闭（不推理）':'Off',
      '输入自定义强度，如 minimal':'Enter an effort, e.g. minimal', 自定义思考强度:'Custom effort', '请先填写 Base URL':'Enter a Base URL first',
      获取到:'Found', 个模型:'models', 未获取到模型:'No models returned', 获取模型列表失败:'Could not fetch models',
      请先添加或获取模型:'Add or fetch a model first', 连接成功:'Connection succeeded', 连接失败:'Connection failed',
      请填写端点名称:'Enter an endpoint name', '请填写 Base URL':'Enter a Base URL', '请检查超时、温度和 token 预算。':'Check timeout, temperature and token limits.',
      已保存端点:'Endpoint saved', 已删除端点:'Endpoint removed', 删除失败:'Delete failed', 模型与端点:'Models & endpoints',
      名称:'Name', 协议:'Protocol', '留空使用协议默认路径':'Leave blank for the protocol default', '已保存，留空沿用':'Saved; leave blank to keep', 可选:'Optional',
      默认思考强度:'Default effort', 模型列表:'Model list', '暂无模型，可获取模型列表或手动添加':'No models yet. Fetch the model list or add one manually.',
      添加模型:'Add model', 输入模型名:'Enter model name', 添加:'Add', 返回列表:'Back to list', 已保存密钥:'Saved key', 暂无端点:'No endpoints yet',
      新增端点:'New endpoint', '请检查触发阈值、空闲分钟和最长等待。':'Check trigger threshold, idle minutes and max wait.',
      '请检查模型调优参数（上下文至少 512，最大输出至少 64 且小于上下文）。':'Check token limits: context at least 512, output at least 64 and below context.',
      '端点名称和 Base URL 不能为空。':'Endpoint name and Base URL are required.',
      '请检查端点的超时、温度与 token 预算。':'Check the endpoint timeout, temperature and token limits.',
      可分别指定模型与思考强度:'Set model and effort for automatic and deep runs separately.', 当前生效模型:'Active model', 请选择模型:'Choose a model',
      思考强度:'Reasoning effort', 管理模型与端点:'Manage models & endpoints', 个端点:'endpoints', 深度整理模型:'Deep organize model', 深度整理思考强度:'Deep organize effort',
      '密钥与连接参数在「管理模型与端点」中管理。':'Keys and connection details live under “Manage models & endpoints”.', 本次模型:'Model for this run', '模型覆盖（可选）':'Model override (optional)',
      '留空沿用当前模型':'Leave blank to use the active model',
      '一键确认':'Confirm all', '一键驳回':'Reject all', '确认全部':'Confirm all', '全部驳回':'Reject all',
      '正在确认':'Confirming', '正在驳回':'Rejecting',
      '确认当前列表中的 {n} 条待审核内容？':'Confirm all {n} pending entries in the current list?',
      '确认驳回当前列表中的 {n} 条待审核内容？':'Reject all {n} pending entries in the current list?',
      '已批量确认 {n} 条':'Confirmed {n} entries', '已批量驳回 {n} 条':'Rejected {n} entries',
      '已确认 {ok}/{total} 条，{fail} 条失败：{err}':'Confirmed {ok}/{total}; {fail} failed: {err}',
      '已驳回 {ok}/{total} 条，{fail} 条失败：{err}':'Rejected {ok}/{total}; {fail} failed: {err}',
      '操作失败':'Action failed',
      '通用与外观':'General & Appearance',
      '语言':'Language',
      '面板语言':'Panel language',
      '提示词语言':'Prompt language',
      '控制控制台界面与星图面板的显示语言。':'Controls the display language of the console and star chart UI.',
      '控制记忆召回注入、关系判边与工具描述的提示词语言（新会话或刷新 MCP 后生效于工具定义）。':'Controls the language of recall injection, relation judging, and tool prompts (tool definitions update on a new session or MCP refresh).',
      '面板语言已更新':'Panel language updated',
      '提示词语言已更新':'Prompt language updated',
      '召回策略':'Recall strategy',
      '省流':'Eco',
      '标准':'Standard',
      '全力':'Effort',
      '自定义':'Custom',
      '最低相似度':'Min score',
      'Top-1 容差':'Top-1 margin',
      '候选上限':'Candidate top-k',
      '最大条数':'Max items',
      '保存召回策略':'Save recall strategy',
      '召回策略已更新':'Recall strategy updated',
      '按需切换省流/标准/全力召回档位，或直接修改参数进入自定义模式。':'Switch between Eco / Normal / Effort recall presets, or edit any parameter for custom mode.',
      '判边调度与候选策略':'Edge scheduling & candidate policy',
      '最低相似度与 Top-1 容差必须在 0 到 1 之间。':'Min score and Top-1 margin must be between 0 and 1.',
      '候选上限与最大条数必须是 ≥1 的整数。':'Candidate top-k and max items must be integers ≥1.',
      '有未保存的策略改动':'Unsaved strategy changes',
      '当前档位':'Active preset',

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
          const level = heading[1].length
          while (hierarchy.length && hierarchy[hierarchy.length - 1].level >= level) hierarchy.pop()
          hierarchy.push({ level, text: heading[2] })
          note = null
        } else if (!fence && !line.trim()) {
          note = null
        } else {
          const item = !fence && line.match(/^[ \t]{0,3}(?:[-+*]|\d+[.)])[ \t]+/)
          if (!note || item) {
            const prefix = item ? item[0].length : (line.match(/^[ \t]*/) || [''])[0].length
            const path = hierarchy.length > 1 && hierarchy[0].level === 1 ? hierarchy.slice(1) : hierarchy
            note = { id:notes.length, category:path.map(entry => entry.text).filter(Boolean).join(' / '), start:offset + prefix, end:lineEnd, marker:item ? item[0] : '' }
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

    function formatLifecycle(lifecycle, en) {
      if (!lifecycle || typeof lifecycle !== 'object') return ''
      const mode = lifecycle.mode
      if (mode === 'persistent' || mode === 'always-on') return en ? 'Always-on' : '常驻运行'
      if (mode === 'on-demand') {
        const secs = Number(lifecycle.idle_timeout ?? lifecycle.idleTimeout)
        if (!Number.isFinite(secs) || secs <= 0) return en ? 'On-demand' : '按需运行'
        const rounded = Math.round(secs)
        if (rounded % 60 === 0) {
          const mins = rounded / 60
          return en ? `On-demand (sleeps after ${mins} min idle)` : `按需运行（空闲 ${mins} 分钟后自动休眠）`
        }
        return en ? `On-demand (sleeps after ${rounded} sec idle)` : `按需运行（空闲 ${rounded} 秒后自动休眠）`
      }
      return ''
    }

    const SAMPLE_PREFS = [
      ['工作习惯', '结论先行，回复尽量精简直接'],
      ['代码风格', '脚本和工具默认优先使用 Python'],
    ]
    const SAMPLE_PROJECTS = [
      ['笔记工具重构', '整理组件拆分与深浅色主题切换规则', 12],
      ['自动化部署', '记录服务端口、环境变量与回滚检查清单', 8],
    ]

    const ONBOARDING_KEY = 'eventmem.onboarding.v1'
    const TOUR = [
      { id:'write', group:'concept', title:'记忆怎么写',
        lead:'每次对话后，LLM 写入一条记忆包含两部分：用户问了什么（user_cue）和模型做了什么（text）。' },
      { id:'embedding', group:'concept', title:'Embedding 模型：按意思找记忆',
        lead:'每次用户问问题时，Embedding 模型会把语义相近的历史记忆找回来展示给 LLM。如果没有 Embedding 模型，也会自动回退到字符匹配模式！' },
      { id:'decision', group:'concept', title:'判别模型（可选，默认关闭）：用逻辑关系追踪变更',
        lead:'判别模型用来判断不同事件之间是否有逻辑关联（如改变、否定、因为、细化）。v0.7.2 起默认关闭，直接用纯向量 + Dreaming 即可；如需追踪随时间变更的历史，可在设置中随时开启。' },
      { id:'cpu', group:'concept', title:'CPU 就能跑，不刚需显卡',
        lead:'当然！这两个模型都能在 CPU 上直接运行，并不刚需 GPU！你可以自由选择本地或者云端 API 服务来使用，一句话就可以让你的 Agent 帮你配置一个好用的本地模型。' },
      { id:'dreaming', group:'concept', title:'Dreaming：后台悄悄整理的助手',
        lead:'Dreaming 是负责在后台悄悄整理你的偏好和项目需求的助手。它会阅读你新增的记忆片段来进行联想和整理！' },
      { id:'archive', group:'ui', title:'档案：你的偏好与项目资料',
        lead:'这里放着你的长期偏好和每个项目的背景资料，每次对话都会自动参考。平时不需要操心，想手动补充或改写随时点开就能编辑。' },
      { id:'graph', group:'ui', title:'星图：一眼看清记忆脉络',
        lead:'每颗光点是一条记忆，连线表示它们之间的逻辑关系。拖动平移、滚轮缩放，点开光点能看原文和前因后果；发现连错的线也能直接删掉。' },
      { id:'workspace', group:'ui', title:'梦境与设置：审核整理、管理模型',
        lead:'在「梦境」里随时审核后台整理出的变动，不满意一键驳回或让它重改，也能手动发起深度整理；在「设置」里管理三个模型、调整记忆预算或查看实时日志。' },
    ]

    function createSpaces(React) {
      const { createElement: h, useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } = React
      const button = (label, props) => h('button', { type:'button', className:'ems-button', ...props }, label)
      const dim = (text, props = {}) => h('div', { className:'ems-dim', ...props }, text)
      const statusDot = (on, pulse = false) => h('i', { className:'ems-dot', 'data-on':on || undefined, 'data-pulse':pulse || undefined, 'aria-hidden':true })
      const statusMark = (on, pulse = false) => h('span', { className:'ems-status-mark', 'aria-hidden':true }, statusDot(on, pulse), h('i', { className:'ems-flow' }))
      const statusPill = (on, label, { value, note, pulse = false, className = '' } = {}) =>
        h('span', { className:`ems-status-pill${className ? ` ${className}` : ''}`, 'data-on':on || undefined },
          statusDot(on, pulse),
          h('span', { className:'ems-status-pill-label' }, label),
          value ? h('code', { className:'ems-status-pill-val' }, value) : null,
          note ? h('span', { className:'ems-status-pill-note' }, note) : null)
      const guardDate = (ts, loc, withTime = true) => ts == null ? '—' : new Date(ts * 1000).toLocaleString(loc, withTime ? undefined : { year:'numeric', month:'short', day:'numeric' })
      const number = (n, loc) => n == null ? '—' : Number(n).toLocaleString(loc)
      function relative(ts, loc, t) {
        if (ts == null) return t('未活跃')
        const delta = ts - Date.now() / 1000
        const [unit, seconds] = [['year',31536000],['month',2592000],['day',86400],['hour',3600],['minute',60]].find(([, n]) => Math.abs(delta) >= n) || ['second', 1]
        return new Intl.RelativeTimeFormat(loc, { numeric:'auto' }).format(Math.trunc(delta / seconds), unit)
      }
      function useResource(api, path, version = '', interval = 0) {
        const [view, setView] = useState({ data:null, error:'', status:0, loading:true })
        const [revision, setRevision] = useState(0)
        const reload = useCallback(() => setRevision(n => n + 1), [])
        useEffect(() => {
          let live = true, timer
          const load = async () => {
            if (live) setView(previous => previous.loading ? previous : { ...previous, loading:true })
            try {
              const data = await api(path)
              if (live) setView({ data, error:'', status:0, loading:false })
            } catch (error) {
              if (live) setView(previous => ({
                ...previous, error:String(error.message || error),
                status:Number(error?.status || error?.statusCode || 0), loading:false,
              }))
            }
            if (live && interval) timer = setTimeout(load, interval)
          }
          load()
          return () => { live = false; clearTimeout(timer) }
        }, [api, path, version, revision, interval])
        return { ...view, reload }
      }
      function actionState(node, state, label) {
        if (!node?.dataset) return
        if (!state) {
          delete node.dataset.state; node.removeAttribute('data-running'); node.removeAttribute('aria-busy'); node.removeAttribute('data-done-label')
          return
        }
        node.dataset.state = state
        if (state === 'busy') { node.setAttribute('data-running', ''); node.setAttribute('aria-busy', 'true'); node.removeAttribute('data-done-label') }
        else { node.removeAttribute('data-running'); node.removeAttribute('aria-busy'); node.setAttribute('data-done-label', label || '✓') }
      }
      function settleAction(node, ok, label) {
        if (!ok) { actionState(node, ''); return }
        actionState(node, 'done', label)
        const view = node?.ownerDocument?.defaultView
        view?.setTimeout(() => { if (node?.dataset?.state === 'done') actionState(node, '') }, 1500)
      }
      function useGlide() {
        const root = useRef(null), pill = useRef(null)
        const leave = useCallback(() => {
          if (!pill.current) return
          pill.current.removeAttribute('data-on'); pill.current._row = null
        }, [])
        const place = useCallback(row => {
          const node = root.current, mark = pill.current
          if (!node || !mark || !row || row.parentElement !== node || row.classList.contains('ems-example')) { leave(); return }
          if (mark._row === row) return
          mark._row = row
          mark.style.width = `${row.offsetWidth}px`
          mark.style.height = `${row.offsetHeight}px`
          mark.style.transform = `translate3d(${row.offsetLeft}px,${row.offsetTop}px,0)`
          mark.setAttribute('data-on', '')
        }, [leave])
        const over = useCallback(event => place(event.target?.closest?.('.ems-pref-row,.ems-pref-section,.ems-dream-row,.ems-project,.ems-kind-pill,.ems-node-row')), [place])
        const focus = useCallback(event => {
          if (!event.target?.matches?.(':focus-visible')) return
          place(event.target.closest('.ems-pref-row,.ems-pref-section,.ems-dream-row,.ems-project,.ems-kind-pill,.ems-node-row'))
        }, [place])
        const blur = useCallback(event => { if (!event.currentTarget.contains(event.relatedTarget)) leave() }, [leave])
        return { container: { ref: root, onPointerOver: over, onPointerLeave: leave, onFocus: focus, onBlur: blur }, pill: h('i', { className:'ems-glide-pill', ref: pill, 'aria-hidden':true }) }
      }
      const Rim = () => h('span', { className:'ems-rim', 'aria-hidden':true }, h('i', { className:'ems-rim-light' }))
      const rimHandlers = {
        onPointerEnter: event => {
          const card = event.currentTarget
          const light = card.querySelector(':scope > .ems-rim > .ems-rim-light')
          if (light) {
            const rect = card.getBoundingClientRect()
            light.style.transform = `translate3d(${event.clientX - rect.left}px,${event.clientY - rect.top}px,0)`
          }
          card.setAttribute('data-rim', '')
        },
        onPointerMove: event => {
          const card = event.currentTarget
          if (!card.hasAttribute('data-rim')) return
          const light = card.querySelector(':scope > .ems-rim > .ems-rim-light')
          if (!light) return
          const rect = card.getBoundingClientRect()
          light.style.transform = `translate3d(${event.clientX - rect.left}px,${event.clientY - rect.top}px,0)`
        },
        onPointerLeave: event => event.currentTarget.removeAttribute('data-rim'),
      }
      function Card({ title, nth, className = '', action, children, tour }) {
        return h('section', { className:`ems-card ${className}`, 'data-tour':tour, style:{ '--ems-n':nth || 0 }, ...rimHandlers },
          Rim(), h('header', { className:'ems-card-head' }, h('div', null, h('h2', null, title)), action), children)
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
      function Dialog({ title, close, closeLabel, children, wide, center, busy }) {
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
        const completedRef = useRef(false)
        const completeLeave = () => {
          if (completedRef.current) return
          completedRef.current = true
          const run = finish.current || closeRef.current
          finish.current = null
          run()
          // Let the host's decision commit before deciding the panel survived it.
          const view = panel.current?.ownerDocument?.defaultView
          const restore = () => { if (alive.current) setLeaving(false) }
          if (view?.requestAnimationFrame) view.requestAnimationFrame(() => view.requestAnimationFrame(restore))
          else setTimeout(restore, 32)
        }
        useEffect(() => {
          if (!leaving) return undefined
          completedRef.current = false
          const timer = setTimeout(() => { if (alive.current) completeLeave() }, 260)
          return () => clearTimeout(timer)
        }, [leaving])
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
          completedRef.current = false
          setLeaving(true)
        }
        const settle = event => {
          if (event.target !== panel.current || (event.animationName !== 'ems-undock' && event.animationName !== 'ems-undock-center')) return
          completeLeave()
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
          h('header', { className:'ems-drawer-head' }, h('div', null, h('h2', null, title)), button('×', { onClick:() => leave(), disabled:busy, 'aria-label':closeLabel })), body))
      }
      function ErrorLine({ view, t }) {
        return view.error ? h('div', { className:'ems-error', role:'alert' }, h('span', null, view.error), button(t('重试'), { onClick:view.reload })) : null
      }
      function dreamUnavailable(view) {
        if (!view?.error) return false
        if ([404, 405, 501, 503].includes(Number(view.status))) return true
        return /\b(404|405|501|503)\b|not[ _-]?found|unavailable|未启用|无法访问|no route/i.test(String(view.error))
      }
      function dreamErrorText(error, t) {
        const view = { status:Number(error?.status || error?.statusCode || 0), error:String(error?.message || error) }
        return dreamUnavailable(view)
          ? t('当前后台服务尚未启用梦境接口，请重启或更新后台服务。')
          : `${t('梦境数据加载失败')}：${String(error?.message || error)}`
      }
      function DreamNotice({ views, t, retry, forcedUnavailable }) {
        const errored = views.filter(view => view?.error)
        if (!errored.length) return null
        const unavailable = forcedUnavailable || errored.some(dreamUnavailable)
        const detail = errored.find(view => !dreamUnavailable(view))?.error
        const text = unavailable
          ? t('当前后台服务尚未启用梦境接口，请重启或更新后台服务。')
          : `${t('梦境数据加载失败')}：${detail || errored[0].error}`
        return h('div', { className:'ems-dream-notice ems-error', role:'alert', 'data-state':unavailable ? 'unavailable' : 'error' },
          h('span', null, text), button(t('重试'), { onClick:retry }))
      }
      function Pulse({ stats, t, locale, jump }) {
        const entries = kindShares(stats?.kinds)
        const metrics = [['原子总数','events'],['有效边数','edges'],['已判对数','pairs']]
        const kindGlide = useGlide()
        const [hot, setHot] = useState(null)
        return h(Card, { title:t('记忆脉搏'), nth:2, className:'ems-pulse' },
          h('div', { className:'ems-gauge' },
            h('div', { className:'ems-gauge-metrics' }, metrics.map(([label,key], idx) => h('div', { key },
              dim(t(label)), h('strong', { key:`${key}:${stats?.[key] ?? ''}`, className:'ems-gauge-num' }, number(stats?.[key], locale)))))),
          h('div', { className:'ems-spectrum', 'aria-hidden':true, 'data-hot':hot || undefined }, entries.filter(item => item.count).map(({kind, ratio}) => h('span', {
            key:kind, 'data-active':hot === kind || undefined, style:{ flexGrow:ratio, '--ems-mineral':`var(--em-kind-${kind})` },
          }))),
          h('div', { className:'ems-kind-strip', 'aria-label':t('kind 分布'), ...kindGlide.container }, kindGlide.pill, entries.map(({kind, ratio, count}) => h('button', {
            key:kind, type:'button', className:'ems-kind-pill', style:{ '--ems-mineral':`var(--em-kind-${kind})` },
            onMouseEnter:() => setHot(kind), onMouseLeave:() => setHot(null),
            onFocus:() => setHot(kind), onBlur:() => setHot(null),
            onClick:() => { setHot(null); jump({kind:KIND_NAMES[kind]}) },
          }, h('i', { 'aria-hidden':true }), h('span', null, t(KIND_NAMES[kind])), h('strong', null, stats ? number(count, locale) : '—'), h('small', null, stats ? new Intl.NumberFormat(locale, { style:'percent', maximumFractionDigits:1 }).format(ratio) : '—')))))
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
            h('label', { className:'ems-field ems-field-wide' }, t('Markdown 正文'), h('textarea', { className:'ems-input ems-textarea', value:draft, onChange:e => setDraft(e.target.value), disabled:busy, rows:8, spellCheck:false })),
            dim(t('偏好修改不涉及向量。')),
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            h('div', { className:'ems-edit-actions' },
              button(t('取消'), { disabled:busy, onClick:close }),
              button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, 'data-state':busy ? 'busy' : undefined, 'data-running':busy || undefined, 'aria-busy':busy || undefined, onClick:save })))
            : h(React.Fragment, null, h('div', { className:'ems-document' }, note.text),
              h('div', { className:'ems-edit-actions' },
                button(t('删除'), { className:'ems-button ems-pref-danger', onClick:remove }),
                button(t('编辑'), { onClick:() => setEditing(true) }))),
          dim(t('没有逐条记录确认时间。')))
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
          h('label', { className:'ems-field ems-field-wide' }, t('常驻偏好'), h('textarea', {
            className:'ems-input ems-textarea', value:draft, onChange:e => setDraft(e.target.value), disabled:busy, rows:4, spellCheck:false, placeholder:t('一条一行'),
          })),
          category === null ? null : dim(`${t('新增到')} · ${category || t('未分类')}`),
          dim(t('偏好修改不涉及向量。')),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('取消'), { disabled:busy, onClick:close }),
            button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, 'data-state':busy ? 'busy' : undefined, 'data-running':busy || undefined, 'aria-busy':busy || undefined, onClick:save })))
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
        return h(Dialog, { title:t('删除常驻偏好'), center:true,
          closeLabel:t('关闭'), close:() => { if (!busy) close() }, busy }, dismiss => h(React.Fragment, null,
          h('p', null, t(notes.length === 1 ? '删除这条常驻偏好？' : '删除选中的常驻偏好？')),
          h('div', { className:'ems-document' }, notes.map(note => note.text).join('\n\n')),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('取消'), { disabled:busy, onClick:() => dismiss() }),
            button(t('删除'), { className:'ems-button strong', disabled:busy, 'data-state':busy ? 'busy' : undefined, 'data-running':busy || undefined, 'aria-busy':busy || undefined, onClick:() => remove(dismiss) }))))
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
            h('label', { className:'ems-field ems-field-wide' }, t('项目简介'), h('textarea', { className:'ems-input ems-textarea', value:summary, onChange:e => setSummary(e.target.value), disabled:busy, rows:3, spellCheck:false })),
            h('label', { className:'ems-field ems-field-wide' }, t('项目基本信息'), h('textarea', { className:'ems-input ems-textarea', value:context, onChange:e => setContext(e.target.value), disabled:busy, rows:12, spellCheck:false })),
            dim(t('偏好与项目基本信息不涉及向量；保存简介后会重算简介向量，不重算事件向量。')),
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            h('div', { className:'ems-edit-actions' },
              button(t('取消'), { disabled:busy, onClick:close }),
              button(t(busy ? '保存中' : '保存'), { className:'ems-button strong', disabled:busy, 'data-state':busy ? 'busy' : undefined, 'data-running':busy || undefined, 'aria-busy':busy || undefined, onClick:save })))
            : h(React.Fragment, null,
              h('h3', null, t('项目简介')), h('div', { className:'ems-document' }, p.summary || p.description || t('暂无项目简介')),
              h('h3', null, t('项目基本信息')), h('div', { className:'ems-document' }, p.intro || t('暂无项目基本信息')),
              typeof originalSummary === 'string' && typeof p.context === 'string' ? button(t('编辑'), { onClick:() => setEditing(true) }) : dim(t('当前服务未提供项目原文快照，不能安全编辑。')),
              dim(t('档案计入次要归属；星图按主项目显示星体。')),
              button(t('在星图中探索 →'), { className:'ems-button strong', onClick:() => jump({ project:{ id:p.id, name:p.name } }, { lens:true }) })))
      }
      function Archive({ api, t, locale, version, jump, tourStep, notify }) {
        const archive = useResource(api, 'mem/archive', version)
        const stats = useResource(api, 'stats', version, 5000)
        const prefGlide = useGlide()
        const sectionGlide = useGlide()
        const projectGlide = useGlide()
        const [layer, setLayer] = useState('preferences')
        useLayoutEffect(() => { if (tourStep === 1) setLayer('preferences') }, [tourStep])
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
        const rawPrefsText = typeof preferences?.text === 'string' ? preferences.text : ''
        const notes = useMemo(() => preferenceNotes(preferences?.text), [preferences?.text])
        const archiveReady = Boolean(data) && !archive.loading && !archive.error
        // Samples stand in for an empty archive, never for real content the parser could not read.
        const showPrefsExample = tourStep === 1 && layer === 'preferences' && archiveReady && notes.length === 0 && !rawPrefsText.trim()
        const showProjectsExample = tourStep === 1 && archiveReady && projects.length === 0
        const cats = [...new Set(notes.map(note => note.category))]
        const activeCategory = category !== null && cats.includes(category) ? category : null
        const visibleNotes = activeCategory === null ? [] : notes.filter(note => note.category === activeCategory)
        const original = preferences?.text ?? ''
        const selecting = selection !== null && selection.original === original
        const selected = selecting ? visibleNotes.filter(note => selection.ids.includes(note.id)) : []
        const toggleNote = id => setSelection(current => current?.original === original
          ? { original, ids:current.ids.includes(id) ? current.ids.filter(key => key !== id) : [...current.ids, id] }
          : current)
        const fileTime = preferences?.updated_ts == null ? '' : `${t('档案文件更新时间')} · ${guardDate(preferences.updated_ts, locale)}`
        const p = detail?.project
        return h(React.Fragment, null, h('div', { className:'ems-scroll' }, h('div', { className:'ems-bento ems-archive' },
          h(ErrorLine, { view:archive, t }), h(ErrorLine, { view:stats, t }),
          savedMessage ? h('div', { className:'ems-dim ems-full', role:'status' }, savedMessage) : null,
          h(Card, { title:t(layer === 'preferences' ? '常驻用户偏好与画像' : '会话活动'), className:'ems-preferences', tour:'preferences',
            action:h(Segments, { label:t('会话记录'), entries:[['preferences',t('常驻偏好')],['sessions',t('会话活动')]], value:layer,
              change:value => { setSelection(null); setLayer(value) } }) },
            layer === 'preferences' ? h(React.Fragment, null,
              activeCategory !== null || notes.length === 0 ? h('div', { className:'ems-pref-tools' },
                activeCategory !== null ? button(`← ${activeCategory || t('未分类')}`, {
                  className:'ems-button ems-pref-back', 'aria-label':t('返回分区'),
                  onClick:() => { setSelection(null); setSavedMessage(''); setCategory(null) },
                }) : null,
                activeCategory !== null || notes.length === 0 ? h('div', { className:'ems-pref-actions' }, activeCategory !== null && selecting ? [
                  button(t('取消'), { key:'cancel', onClick:() => setSelection(null) }),
                  button(`${t('确认删除')}${selected.length ? ` · ${number(selected.length, locale)}` : ''}`, {
                    key:'confirm', 'aria-label':t('确认删除'), className:'ems-button strong', disabled:!selected.length,
                    onClick:() => setRemoving({ notes:selected, original }),
                  }),
                ] : [
                  activeCategory !== null ? button(t('删除'), { key:'delete', className:'ems-button ems-pref-danger', disabled:!preferences?.configured || !visibleNotes.length,
                    onClick:() => { setSavedMessage(''); setSelection({ original, ids:[] }) } }) : null,
                  button(t('新增'), { key:'add', className:'ems-button strong', disabled:!preferences?.configured,
                    onClick:() => { setSelection(null); setSavedMessage(''); setAdding(true) } }),
                ]) : null) : null,
              activeCategory === null ? h('div', { className:'ems-pref-sections', ...sectionGlide.container },
                sectionGlide.pill,
                cats.length ? cats.map(cat => {
                  const count = notes.filter(note => note.category === cat).length
                  return h('button', {
                    key:cat || '__uncategorized', type:'button', className:'ems-tile ems-pref-section',
                    'data-section':cat || '', onClick:() => { setSelection(null); setSavedMessage(''); setCategory(cat) },
                  }, h('span', { className:'ems-pref-section-title' }, cat || t('未分类')),
                    h('b', { className:'ems-pref-count', title:`${t('条数')} · ${number(count, locale)}` }, number(count, locale)))
                }) : h(React.Fragment, null,
                  showPrefsExample ? SAMPLE_PREFS.map(([cat], idx) => h('div', {
                    key:`example-pref-${idx}`, className:'ems-tile ems-pref-section ems-example', 'data-tour-example':'preferences', 'aria-hidden':true,
                  }, h('span', { className:'ems-pref-section-title' }, t(cat)),
                    h('b', { className:'ems-pref-count' }, number(1, locale)))) : null,
                  data ? dim(t(preferences?.configured ? '暂无可读取的常驻偏好。' : '未配置前置记忆目录。'), { className:'ems-dim ems-example-note' })
                    : dim(archive.error ? '—' : t('载入中'))))
                : h('div', { className:`ems-note-stack${selecting ? ' ems-pref-selecting' : ''}`, tabIndex:notes.length ? 0 : undefined, 'aria-label':t('常驻偏好'), ...prefGlide.container },
                  prefGlide.pill,
                  visibleNotes.map((note, idx) => h('div', { className:'ems-pref-row', key:note.id, style:{ '--ems-n':idx } },
                    h('button', {
                      type:'button', className:'ems-tile ems-pref', onClick:() => {
                        if (selecting) { toggleNote(note.id); return }
                        setSavedMessage(''); setDetail({note, original, fileTime})
                      },
                    }, h('span', null, note.text)),
                    selecting ? h('input', { type:'checkbox', className:'ems-pref-check ems-check-input', checked:selection.ids.includes(note.id),
                      'aria-label':`${t('勾选要删除的偏好')} · ${note.text.slice(0, 60)}`, onChange:() => toggleNote(note.id) }) : null))))
              : h(React.Fragment, null,
                h('div', { className:'ems-note-stack', tabIndex:data?.sessions?.length ? 0 : undefined, 'aria-label':t('会话记录') }, data?.sessions?.length ? data.sessions.map(session => h('div', { className:'ems-session', key:session.id },
                  h('strong', { title:session.id }, session.id), h('span', null, `${number(session.count, locale)} ${t('事件')}`), dim(`${guardDate(session.first, locale)} → ${guardDate(session.last, locale)}`))) : dim(t('暂无会话活动'))))),
          h(Card, { title:t('项目档案'), nth:1, className:'ems-projects', tour:'projects', action:button(t('刷新'), { onClick:archive.reload }) },
            projects.length ? h('div', { className:'ems-project-grid', ...projectGlide.container }, projectGlide.pill, projects.map((project, idx) => h('button', {
              key:project.id, className:'ems-tile ems-project', type:'button', style:{ '--ems-heat':Math.sqrt(project.events / max || 0), '--ems-n':idx }, onClick:() => { setSavedMessage(''); setDetail({project}) },
            }, h('span', { className:'ems-project-title' }, h('strong', null, project.name), h('b', { title:t('事件') }, number(project.events, locale))),
              h('small', { title:`${t('最近活跃')} · ${guardDate(project.last, locale)}` }, guardDate(project.created_ts, locale, false), ' · ', relative(project.last, locale, t)))))
              : showProjectsExample ? h('div', { className:'ems-project-grid' }, SAMPLE_PROJECTS.map(([name, desc, count], idx) => h('div', {
                key:`example-proj-${idx}`, className:'ems-tile ems-project ems-example', 'data-tour-example':'projects', 'aria-hidden':true,
              }, h('span', { className:'ems-project-title' }, h('strong', null, t(name)), h('span', { className:'ems-example-head' }, h('span', { className:'ems-example-badge' }, t('示例')), h('b', { title:t('事件') }, number(count, locale)))),
                h('small', null, t('示例')))))
              : dim(data ? t('暂无项目') : archive.error ? '—' : t('载入中'))),
          h(Pulse, { stats:stats.data, t, locale, jump }))),
          detail && !removing ? h(Dialog, { title:p ? p.name : detail.note.category || t('常驻偏好'), closeLabel:t('关闭'), close, busy:editor.busy }, dismiss =>
            p ? h(ProjectDetail, { project:p, api, t, locale, editState, close:dismiss, saved:message => dismiss(() => saved(detail, message)), jump:(target, opts) => dismiss(() => { setDetail(null); jump(target, opts) }) })
              : h(NoteDetail, { note:detail.note, original:detail.original, fileTime:detail.fileTime, api, t, editState, close:dismiss, saved:() => dismiss(() => saved(detail)),
                remove:() => setRemoving({ notes:[detail.note], original:detail.original }) })) : null,
          adding && preferences ? h(Dialog, { title:t('新增常驻偏好'), center:true, closeLabel:t('关闭'), close:() => setAdding(false) }, dismiss =>
            h(AddPreference, {
              api, t, original:preferences.text ?? '', category:activeCategory,
              anchor:activeCategory === null ? null : [...notes].reverse().find(note => note.category === activeCategory) || null,
              close:() => dismiss(), done:() => dismiss(() => completed()),
            })) : null,
          removing ? h(RemovePreference, { api, t, ...removing, close:() => setRemoving(null), done:() => completed() }) : null,
          confirmClose ? h(Dialog, { title:t('有未保存的修改，确定放弃吗？'), closeLabel:t('关闭'), center:true, close:() => setConfirmClose(false) }, dismiss =>
            h('div', { className:'ems-edit-actions' }, button(t('取消'), { onClick:() => dismiss() }), button(t('放弃修改'), { className:'ems-button strong', onClick:() => dismiss(() => { resetEditor(); setDetail(null) }) }))) : null)
      }
      const CLAIM_STATUS_LABELS = {
        pending:'待验证', human_confirmed:'已人工确认', deep_verified:'深度已验证',
        candidate:'候选假设', proposed:'待确认提案', detached:'已脱离', rejected:'已驳回',
      }
      const RUN_STATUS_LABELS = {
        running:'正在运行', ok:'已成功', partial:'已部分完成', error:'失败', cancelled:'已取消', paused:'等待中', queued:'排队中',
      }
      const localInput = ts => {
        if (ts === null || ts === undefined || ts === '') return ''
        const d = new Date(Number(ts) * 1000)
        if (Number.isNaN(d.getTime())) return ''
        const pad = n => String(n).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
      }
      const localTs = value => {
        if (!value) return undefined
        const ms = new Date(value).getTime()
        return Number.isFinite(ms) ? Math.floor(ms / 1000) : undefined
      }
      function DreamStatus({ status, t }) {
        const key = CLAIM_STATUS_LABELS[status] || status || '—'
        return h('span', { className:'ems-dream-status', 'data-status':status || 'unknown' }, t(key))
      }
      const actionStatus = error => Number(error?.status || error?.statusCode || 0)
      const conflictFailure = error => actionStatus(error) === 409 || /\b409\b|conflict/i.test(String(error?.message || error))
      const detachedFailure = error =>
        error?.details?.status === 'detached'
        || error?.data?.details?.status === 'detached'
        || error?.data?.status === 'detached'
        || /detached/i.test(String(error?.message || error || ''))
      function claimActionError(error, t) {
        const status = actionStatus(error)
        const message = String(error?.message || error)
        if (detachedFailure(error)) return t('档案已被手动修改，已跳过自动改写并脱离托管。')
        if (conflictFailure(error)) return t('版本已过期，条目已被更新，请刷新后重试。')
        if (status === 404 || /\b404\b|not[ _-]?found/i.test(message)) return t('条目不存在或已被移除。')
        if (status === 502 || /\b502\b|bad gateway/i.test(message)) return `${t('模型调用失败')}：${message}`
        return `${t('操作失败')}：${message}`
      }
      function incrementalNotice(skipped, t) {
        if (skipped === 'no-changes') return t('没有待整理的新内容')
        if (skipped === 'disabled') return t('梦境整理未开启')
        if (skipped === 'llm-unavailable') return t('未配置模型')
        if (skipped === 'front-memory-unavailable') return t('档案未启用')
        if (skipped === 'conflict') return t('已有整理任务正在运行')
        return t('当前无法整理')
      }
      function incrementalFailure(error, t) {
        const view = { status:actionStatus(error), error:String(error?.message || error) }
        if (dreamUnavailable(view)) return t('当前后台服务尚未启用梦境接口，请重启或更新后台服务。')
        if (actionStatus(error) === 409 || conflictFailure(error)) return t('已有整理任务正在运行')
        if (actionStatus(error) === 502 || /\b502\b|bad gateway/i.test(view.error)) return `${t('模型调用失败')}：${view.error}`
        return `${t('整理未完成')}：${view.error}`
      }
      function conversationLabel(role, t) {
        if (role === 'system') return t('系统提示')
        if (role === 'user') return t('用户')
        if (role === 'assistant') return t('助手')
        if (role === 'tool') return t('工具')
        return role || t('消息')
      }
      function conversationSecretFree(value) {
        if (value === null || typeof value !== 'object') return value
        if (Array.isArray(value)) return value.map(conversationSecretFree)
        return Object.keys(value).reduce((out, key) => {
          if (/api[_-]?key|authorization|password|secret|credential/i.test(key)) return out
          out[key] = conversationSecretFree(value[key])
          return out
        }, {})
      }
      function conversationArguments(call) {
        const raw = call?.arguments
        if (typeof raw === 'string') {
          try { return JSON.stringify(conversationSecretFree(JSON.parse(raw))) }
          catch { return raw }
        }
        if (raw === undefined || raw === null) return ''
        try { return JSON.stringify(conversationSecretFree(raw)) } catch { return String(raw) }
      }
      function ConversationView({ messages, t, open = false, loading = false, testId = '' }) {
        const list = Array.isArray(messages) ? messages : []
        return h('details', { className:'ems-conversation', 'data-conversation':testId, open:open || undefined },
          h('summary', null, t('对话过程'), list.length ? h('span', { className:'ems-dim ems-mono' }, ` · ${list.length}`) : null),
          list.length ? h('div', { className:'ems-conversation-list' }, list.map((message, index) => {
            const role = String(message?.role || '')
            const calls = Array.isArray(message?.tool_calls) ? message.tool_calls : []
            return h('div', { key:`${index}:${role}`, className:'ems-conversation-msg', 'data-role':role || 'unknown' },
              h('div', { className:'ems-conversation-head' },
                h('strong', null, conversationLabel(role, t)),
                message?.name ? h('span', { className:'ems-dim ems-mono' }, String(message.name)) : null,
                message?.tool_call_id ? h('span', { className:'ems-dim ems-mono' }, `#${String(message.tool_call_id)}`) : null),
              message?.reasoning ? h('div', { className:'ems-conversation-block' },
                dim(t('思考过程')), h('div', { className:'ems-conversation-text ems-conversation-reasoning' }, String(message.reasoning))) : null,
              message?.content ? h('div', { className:'ems-conversation-block' },
                h('div', { className:'ems-conversation-text' }, String(message.content))) : null,
              calls.length ? h('div', { className:'ems-conversation-block' }, dim(t('工具调用')),
                calls.map((toolCall, callIndex) => h('div', { key:`call:${callIndex}`, className:'ems-conversation-call' },
                  h('span', { className:'ems-mono' }, String(toolCall?.name || '')),
                  h('pre', { className:'ems-dream-diff ems-conversation-args' }, conversationArguments(toolCall))))) : null)
          })) : h('div', { className:'ems-conversation-empty ems-dim' }, t(loading ? '加载对话中…' : '暂无对话记录')))
      }
      function renderUnifiedDiff(diffText) {
        const raw = String(diffText || '')
        if (!raw.trim()) return null
        const lines = raw.split('\n')
        return h('pre', { className:'ems-dream-diff ems-dream-doc-diff', 'data-dream-doc-diff':'' },
          lines.map((line, idx) => {
            const cls = line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')
              ? 'ems-dream-diff-line ems-dream-diff-hunk'
              : line.startsWith('+')
                ? 'ems-dream-diff-line ems-dream-diff-add'
                : line.startsWith('-')
                  ? 'ems-dream-diff-line ems-dream-diff-del'
                  : 'ems-dream-diff-line'
            return h('span', { key:idx, className:cls }, `${line}\n`)
          }))
      }
      function ClaimDialog({ claimId, api, t, locale, notify, close, onChanged, startRevise = false }) {
        const view = useResource(api, `dream/claims/${claimId}`)
        const [busy, setBusy] = useState(false)
        const [actionError, setActionError] = useState('')
        const [peek, setPeek] = useState(null)
        const [peekError, setPeekError] = useState('')
        const [detailPatch, setDetailPatch] = useState(null)
        const [revising, setRevising] = useState(Boolean(startRevise))
        const [reviseText, setReviseText] = useState('')
        const [rejecting, setRejecting] = useState(false)
        const [rejectReason, setRejectReason] = useState('')
        const [reply, setReply] = useState('')
        const [conversation, setConversation] = useState([])
        const [conversationLoading, setConversationLoading] = useState(false)
        const [revisedConversation, setRevisedConversation] = useState(null)
        const base = view.data || {}
        const patch = detailPatch ? (detailPatch.claim ? detailPatch : { claim:detailPatch }) : null
        const data = patch ? { ...base, ...patch, claim:{ ...(base.claim || {}), ...patch.claim } } : base
        const claim = view.data ? (data.claim || data) : null
        const claimConversation = Array.isArray(data.conversation) ? data.conversation
          : (Array.isArray(claim?.conversation) ? claim.conversation : null)
        const lastRunId = claim?.last_run_id ?? claim?.run_id ?? data?.last_run_id ?? data?.run_id
        useEffect(() => {
          if (Array.isArray(claimConversation)) { setConversation(claimConversation); setConversationLoading(false); return undefined }
          if (!lastRunId) { setConversation([]); setConversationLoading(false); return undefined }
          let live = true
          setConversationLoading(true)
          api(`dream/runs/${lastRunId}`).then(result => {
            if (!live) return
            setConversation(Array.isArray(result?.conversation) ? result.conversation
              : (Array.isArray(result?.detail?.conversation) ? result.detail.conversation : []))
            setConversationLoading(false)
          }).catch(() => { if (live) { setConversation([]); setConversationLoading(false) } })
          return () => { live = false }
        }, [api, claimId, claimConversation, lastRunId])
        const messages = revisedConversation || conversation
        const reviewable = ['pending', 'candidate', 'proposed'].includes(claim?.status)
        const runAction = async (path, body, message, options = {}) => {
          if (busy) return
          setBusy(true); setActionError('')
          try {
            await api(`dream/claims/${encodeURIComponent(claimId)}/${path}`, body || {})
            notify(t(message))
            if (options.closeAfter) { if (onChanged) onChanged(); close(); return }
            view.reload(); if (onChanged) onChanged()
          } catch (error) {
            setActionError(claimActionError(error, t))
            if (conflictFailure(error)) view.reload()
          } finally { setBusy(false) }
        }
        const submitRevise = async () => {
          if (busy) return
          const question = reviseText.trim()
          if (!question) { setActionError(t('请填写修改意见。')); return }
          setBusy(true); setActionError(''); setReply('')
          try {
            const result = await api(`dream/claims/${encodeURIComponent(claimId)}/revise`, { version:claim.version, question })
            if (result?.claim && typeof result.claim === 'object') setDetailPatch(result.claim)
            const run = result?.run && typeof result.run === 'object' ? result.run : null
            const runConversation = Array.isArray(run?.conversation) ? run.conversation
              : (Array.isArray(run?.detail?.conversation) ? run.detail.conversation : null)
            if (Array.isArray(result?.conversation)) setRevisedConversation(result.conversation)
            else if (runConversation) setRevisedConversation(runConversation)
            else if (result?.run_id ?? run?.id) {
              try {
                const fetched = await api(`dream/runs/${encodeURIComponent(result.run_id ?? run.id)}`)
                const messages = Array.isArray(fetched?.conversation) ? fetched.conversation
                  : (Array.isArray(fetched?.detail?.conversation) ? fetched.detail.conversation : null)
                if (messages) setRevisedConversation(messages)
              } catch { /* keep the previous conversation */ }
            }
            setReply(String(result?.reply ?? '').trim() || t('已提交修改意见'))
            setReviseText('')
            notify(t('已提交修改意见'))
            view.reload(); if (onChanged) onChanged()
          } catch (error) {
            setActionError(claimActionError(error, t))
            if (conflictFailure(error)) view.reload()
          } finally { setBusy(false) }
        }
        const submitReject = async () => {
          const reason = rejectReason.trim()
          const body = reason ? { version:claim.version, reason } : { version:claim.version }
          await runAction('reject', body, '已驳回', { closeAfter:true })
        }
        const peekEvent = async id => {
          setPeek(null); setPeekError('')
          try { setPeek(await api(`mem/events/${encodeURIComponent(id)}`)) }
          catch (error) { setPeekError(String(error.message || error)) }
        }
        return h(Dialog, { title:t('条目详情'), wide:true, closeLabel:t('关闭'), close, busy }, () =>
          h(React.Fragment, null,
            h(DreamNotice, { views:[view], t, retry:view.reload }),
            actionError ? h('div', { className:'ems-error', role:'alert', 'data-claim-error':'' }, actionError) : null,
            claim ? h(React.Fragment, null,
              h('div', { className:'ems-chips' },
                h(DreamStatus, { status:claim.status, t }),
                dim(claim.doc_edit || claim.section === '__doc__'
                  ? `${claim.scope}${claim.project ? ` · ${claim.project}` : ''} · ${claim.file} · ${t('全文编辑')}`
                  : `${claim.scope}${claim.project ? ` · ${claim.project}` : ''} · ${claim.file}${claim.section ? ` / ${claim.section}` : ''}`, { className:'ems-dim ems-mono' }),
                dim(`${t('版本')} ${claim.version}`, { className:'ems-dim ems-mono' }),
                (claim.doc_edit || claim.section === '__doc__') && claim.after_chars !== undefined
                  ? dim(`${claim.before_chars ?? 0} → ${claim.after_chars} ${t('字')}`, { className:'ems-dim ems-mono' })
                  : null),
              h('div', { className:'ems-dream-text', 'data-dream-claim-text':claim.id }, claim.reason || claim.text || '—'),
              (claim.doc_edit || claim.section === '__doc__') && claim.diff ? renderUnifiedDiff(claim.diff) : null,
              h('div', { className:'ems-edit-actions' },
                reviewable ? button(t('确认此版本'), { className:'ems-button strong', disabled:busy, 'data-claim-confirm':'', onClick:() => runAction('confirm', { version:claim.version }, '已确认') }) : null,
                reviewable && !rejecting ? button(t('驳回'), { disabled:busy, 'data-claim-reject':'', onClick:() => { setActionError(''); setRejecting(true); setRejectReason('') } }) : null,
                reviewable && !revising ? button(t('驳回并让模型重改'), { disabled:busy, 'data-claim-revise':'', onClick:() => { setActionError(''); setReply(''); setRevising(true) } }) : null,
                button(t('恢复到最近确认版本'), { disabled:busy, onClick:() => runAction('restore', {}, '已恢复') })),
              rejecting ? h('div', { className:'ems-dream-reject', 'data-claim-reject-confirm':'' },
                h('div', { className:'ems-conversation-text' }, t('确认驳回这条待审核内容？')),
                h('label', { className:'ems-field ems-field-wide' }, t('驳回原因（可选）'),
                  h('textarea', { className:'ems-input ems-textarea', rows:2, maxLength:1000, value:rejectReason, disabled:busy,
                    placeholder:t('可补充原因，便于后续追溯'), 'data-claim-reject-reason':'',
                    onChange:event => setRejectReason(event.target.value) })),
                h('div', { className:'ems-edit-actions' },
                  button(t('取消'), { disabled:busy, onClick:() => { setRejecting(false); setRejectReason('') } }),
                  button(t(busy ? '正在驳回…' : '确认驳回'), { className:'ems-button strong', disabled:busy, 'data-claim-reject-confirm-submit':'', onClick:submitReject }))) : null,
              reply ? h('div', { className:'ems-dream-reply', role:'status', 'data-claim-revise-reply':'' },
                h('strong', null, t('修改结果')),
                h('div', { className:'ems-conversation-text' }, reply)) : null,
              revising ? h(React.Fragment, null,
                h(ConversationView, { messages, t, open:false, loading:conversationLoading, testId:'claim-revise' }),
                h('div', { className:'ems-dream-revise', 'data-claim-revise-form':'' },
                  h('label', { className:'ems-field ems-field-wide' }, t('修改意见'),
                    h('textarea', { className:'ems-input ems-textarea', rows:4, maxLength:4000, value:reviseText, disabled:busy,
                      placeholder:t('说明希望模型如何修改这条内容'), 'data-claim-revise-input':'',
                      onChange:event => setReviseText(event.target.value) })),
                  h('div', { className:'ems-edit-actions' },
                    button(t('返回条目'), { disabled:busy, onClick:() => { setActionError(''); setRevising(false) } }),
                    button(t(busy ? '正在提交…' : '提交修改意见'), { className:'ems-button strong', disabled:busy || !reviseText.trim(), 'data-claim-revise-submit':'', onClick:submitRevise }))))
                : h(React.Fragment, null,
                  h(ConversationView, { messages, t, loading:conversationLoading, testId:'claim' }),
                  h('h3', null, t('版本历史')),
                  h('div', { className:'ems-dream-list' }, (data.versions || []).slice().reverse().map(version => h('div', { className:'ems-dream-row', key:`${version.claim_id || claim.id}:${version.version}` },
                    h('div', { className:'ems-dream-row-main' },
                      h('strong', null, `v${version.version}`), h(DreamStatus, { status:version.status, t }),
                      version.version === claim.version ? dim(t('当前版本'), { className:'ems-dim ems-mono' }) : null),
                    h('div', { className:'ems-dream-row-text' }, version.text || '—'),
                    version.reason ? dim(version.reason) : null,
                    h('div', { className:'ems-dream-row-foot' },
                      dim(guardDate(version.created_ts, locale), { className:'ems-dim ems-mono' }),
                      version.version === claim.version ? null : button(t('恢复此版本'), { disabled:busy, onClick:() => runAction('restore', { version:version.version }, '已恢复') }))))),
                  h('h3', null, t('证据')),
                  (data.evidence || []).length ? h('div', { className:'ems-chips' }, data.evidence.map(item => button(`#${item.event_id}`, {
                    key:item.id, title:t('点击查看事件'), onClick:() => peekEvent(item.event_id),
                  }))) : dim(t('暂无证据')),
                  peekError ? h('div', { className:'ems-error', role:'alert' }, peekError) : null,
                  peek ? h('div', { className:'ems-dream-peek' },
                    dim(`${t('事件原文')} · #${peek.id ?? ''} · ${guardDate(peek.ts, locale)}`, { className:'ems-dim ems-mono' }),
                    h('div', { className:'ems-document' }, peek.text || '—')) : null,
                  h('h3', null, t('变更记录')),
                  (data.changes || []).length ? h('div', { className:'ems-dream-list' }, data.changes.map(change => h('div', { className:'ems-dream-row', key:change.id },
                    h('div', { className:'ems-dream-row-main' }, h('strong', null, change.operation), h(DreamStatus, { status:change.status, t })),
                    change.reason ? dim(change.reason) : null,
                    dim(guardDate(change.created_ts, locale), { className:'ems-dim ems-mono' })))) : dim(t('暂无变更记录')))) : null))
      }
      function DeepRunDialog({ runId, api, t, locale, notify, close, onChanged }) {
        const [run, setRun] = useState(null)
        const [error, setError] = useState('')
        const [actionError, setActionError] = useState('')
        const [busy, setBusy] = useState(false)
        const [selected, setSelected] = useState({})
        const [edits, setEdits] = useState({})
        const [followup, setFollowup] = useState('')
        const [confirmRollback, setConfirmRollback] = useState(false)
        const timer = useRef(0)
        const live = useRef(true)
        const load = useCallback(async () => {
          if (!live.current) return
          try {
            const data = await api(`dream/runs/${runId}`)
            if (!live.current) return
            setRun(data); setError('')
            clearTimeout(timer.current)
            if (['running', 'paused'].includes(data.status)) timer.current = setTimeout(load, 1200)
          } catch (e) {
            if (!live.current) return
            setError(String(e.message || e))
            clearTimeout(timer.current)
            timer.current = setTimeout(load, 3000)
          }
        }, [api, runId])
        useEffect(() => {
          live.current = true; load()
          return () => { live.current = false; clearTimeout(timer.current) }
        }, [load])
        const detail = run?.detail || {}
        const proposals = detail.proposals || []
        const conversation = Array.isArray(run?.conversation) ? run.conversation : detail.conversation
        const open = proposals.filter(p => p.status === 'open')
        const openKey = run ? `${run.id}:${detail.revision || 1}:${open.map(p => p.claim_id).join(',')}` : ''
        useEffect(() => {
          const next = {}
          open.forEach(p => { next[p.claim_id] = true })
          setSelected(next); setEdits({})
        }, [openKey])
        const post = async (action, body, message) => {
          setBusy(true); setActionError('')
          try {
            await api(`dream/runs/${runId}/${action}`, body || {})
            notify(t(message)); await load(); if (onChanged) onChanged()
          } catch (e) { setActionError(String(e.message || e)); await load() }
          finally { setBusy(false) }
        }
        const start = run?.started_ts
        const finished = run?.finished_ts
        const status = run?.status || ''
        const showResume = run && status !== 'running' && !(status === 'ok' && detail.stage_b_done) && !detail.cancelled
        const showCancel = run && ['running', 'paused', 'partial', 'error'].includes(status) && !detail.cancelled
        const showFollowup = run && status === 'ok' && detail.stage_b_done
        const showRollback = run && Number(detail.applied_count || 0) > 0
        const applyDecisions = () => {
          if (!open.length) { setActionError(t('没有待处理的提案')); return }
          const decisions = open.map(proposal => {
            if (selected[proposal.claim_id] === false) return { claim_id:proposal.claim_id, action:'reject' }
            const edited = edits[proposal.claim_id]
            if (edited !== undefined && edited !== (proposal.new_text ?? '')) return { claim_id:proposal.claim_id, action:'edit', text:edited }
            return { claim_id:proposal.claim_id, action:'accept' }
          })
          return post('apply', { idempotency_key:`apply:${runId}:${Date.now()}`, revision:detail.revision || 1, decisions }, `已处理 ${decisions.length} 项提案`)
        }
        return h(Dialog, { title:`${t('运行详情')}${run ? ` #${run.id}` : ''}`, wide:true, closeLabel:t('关闭'), close, busy }, () =>
          h(React.Fragment, null,
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
            !run ? dim(error ? '—' : t('载入中')) : h(React.Fragment, null,
              h('div', { className:'ems-chips' },
                h('span', { className:'ems-dream-status', 'data-status':status }, t(RUN_STATUS_LABELS[status] || status)),
                dim(`${t('触发')} · ${run.trigger || 'deep'}`, { className:'ems-dim ems-mono' }),
                dim(`${t('范围')} · ${run.scope || detail.scope?.project || '*'}`, { className:'ems-dim ems-mono' }),
                dim(`${t('开始时间')} ${guardDate(start, locale)}`, { className:'ems-dim ems-mono' }),
                finished ? dim(`${t('结束时间')} ${guardDate(finished, locale)}`, { className:'ems-dim ems-mono' }) : null),
              run.error ? h('div', { className:'ems-error', role:'alert' }, run.error) : null,
              h('div', { className:'ems-metrics ems-dream-metrics' },
                h('div', null, h('strong', null, detail.stage === 'done' ? '✓' : (detail.stage || '—')), dim(t('进度'))),
                h('div', null, h('strong', null, `${Number(detail.events_read || 0)}/${Number(detail.events_total || 0)}`), dim(t('已读事件'))),
                h('div', null, h('strong', null, `${Number(detail.batch_index || 0)}/${Array.isArray(detail.batches) ? detail.batches.length : 0}`), dim(t('批次'))),
                h('div', null, h('strong', null, number(detail.model_calls_total || 0, locale)), dim(t('模型调用'))),
                h('div', null, h('strong', null, number(detail.tool_calls_total || 0, locale)), dim(t('工具调用'))),
                h('div', null, h('strong', null, number(detail.applied_count || 0, locale)), dim(t('已应用')))),
              h('div', { className:'ems-dream-actions' },
                showCancel ? button(t('取消运行'), { disabled:busy, onClick:() => post('cancel', {}, '已请求取消') }) : null,
                showResume ? button(t('继续运行'), { className:'ems-button strong', disabled:busy, onClick:() => post('resume', {}, '已继续运行') }) : null,
                showRollback ? (confirmRollback
                  ? h(React.Fragment, null, dim(t('确认回滚？将撤销本次运行已写入的变动。')), button(t('返回'), { disabled:busy, onClick:() => setConfirmRollback(false) }),
                    button(t('回滚'), { className:'ems-button strong', disabled:busy, onClick:() => { setConfirmRollback(false); return post('rollback', { idempotency_key:`rollback:${runId}:${Date.now()}` }, '已回滚已应用的提案') } }))
                  : button(t('回滚已应用'), { disabled:busy, onClick:() => setConfirmRollback(true) })) : null),
              h(ConversationView, { messages:conversation, t, testId:'run' }),
              (detail.conflicts || []).length ? h(React.Fragment, null, h('h3', null, `${t('冲突')} · ${detail.conflicts.length}`),
                h('div', { className:'ems-dream-list' }, detail.conflicts.map((conflict, i) => h('div', { className:'ems-dream-row', key:`conflict:${i}` },
                  h('div', { className:'ems-dream-row-main' }, h('strong', null, conflict.claim_id || conflict.file || '—'), h('span', null, conflict.reason || '')),
                  conflict.latest_diff ? h('pre', { className:'ems-dream-diff' }, conflict.latest_diff) : null)))) : null,
              (detail.findings || []).length ? h(React.Fragment, null, h('h3', null, `${t('发现')} · ${detail.findings.length}`),
                h('div', { className:'ems-dream-list' }, detail.findings.map((finding, i) => h('div', { className:'ems-dream-row', key:`finding:${i}` },
                  h('div', { className:'ems-dream-row-text' }, finding.statement || finding.text || '—'),
                  h('div', { className:'ems-dream-row-foot' },
                    dim((finding.event_ids || []).map(id => `#${id}`).join(' '), { className:'ems-dim ems-mono' }),
                    dim(finding.kind || '', { className:'ems-dim ems-mono' })))))) : null,
              (detail.verifications || []).length ? h(React.Fragment, null, h('h3', null, `${t('已验证')} · ${detail.verifications.length}`),
                h('div', { className:'ems-dream-list' }, detail.verifications.map((verification, i) => h('div', { className:'ems-dream-row', key:`verification:${i}` },
                  h('div', { className:'ems-dream-row-main' }, h('code', null, verification.claim_id || '—'),
                    h('span', { className:'ems-dream-status', 'data-status':verification.status || 'unknown' }, t(verification.status === 'confirmed' ? '已人工确认' : (verification.status || '—')))),
                  dim(verification.reason || ''), dim((verification.event_ids || []).map(id => `#${id}`).join(' '), { className:'ems-dim ems-mono' }))))) : null,
              (detail.key_points || []).length ? h(React.Fragment, null, h('h3', null, t('关键点')),
                h('ul', { className:'ems-dream-points' }, detail.key_points.map((point, i) => h('li', { key:i }, point)))) : null,
              (detail.open_questions || []).length ? h(React.Fragment, null, h('h3', null, t('开放问题')),
                h('ul', { className:'ems-dream-points' }, detail.open_questions.map((question, i) => h('li', { key:i }, question)))) : null,
              open.length ? h(React.Fragment, null, h('h3', null, `${t('待处理提案')} · ${open.length}`),
                dim(t('未勾选的项目将按拒绝处理。')),
                h('div', { className:'ems-dream-proposals' }, open.map(proposal => h('div', { className:'ems-dream-proposal', key:proposal.claim_id },
                  h('label', { className:'ems-check ems-dream-check' },
                    h('input', { type:'checkbox', className:'ems-check-input', checked:selected[proposal.claim_id] !== false, disabled:busy,
                      onChange:event => setSelected(previous => ({ ...previous, [proposal.claim_id]:event.target.checked })) }),
                    h('span', null, h('b', null, proposal.operation || 'MODIFY'), ' · ', proposal.claim_id)),
                  dim(`${proposal.scope || proposal.project || '*'} / ${proposal.file || '—'}${proposal.section ? ` / ${proposal.section}` : ''}${proposal.requires_human_review ? ` · ${t('需要人工复核')}` : ''}${proposal.review_reason ? ` · ${proposal.review_reason}` : ''}`),
                  proposal.diff ? h('pre', { className:'ems-dream-diff' }, proposal.diff) : null,
                  proposal.reason ? dim(proposal.reason) : null,
                  h('label', { className:'ems-field ems-dream-edit' }, t('编辑提案'),
                    h('textarea', { className:'ems-input ems-textarea', value:edits[proposal.claim_id] ?? proposal.new_text ?? '', disabled:busy, rows:3, spellCheck:false,
                      onChange:event => setEdits(previous => ({ ...previous, [proposal.claim_id]:event.target.value })) })),
                  dim((proposal.support_ids || []).map(id => `#${id}`).join(' '), { className:'ems-dim ems-mono' })))),
                h('div', { className:'ems-edit-actions' },
                  button(t('应用决策'), { className:'ems-button strong', disabled:busy, onClick:applyDecisions }))) : null,
              showFollowup ? h(React.Fragment, null, h('h3', null, t('后续追问')),
                h('label', { className:'ems-field ems-dream-edit' }, t('追问内容'),
                  h('textarea', { className:'ems-input ems-textarea', value:followup, disabled:busy, rows:3, maxLength:4000, placeholder:t('可选：补充本次整理的重点（最多 8000 字）'), onChange:event => setFollowup(event.target.value) })),
                h('div', { className:'ems-edit-actions' },
                  button(t('发送追问'), { className:'ems-button strong', disabled:busy || !followup.trim(), onClick:() => { const question = followup.trim(); setFollowup(''); return post('followup', { revision:detail.revision || 1, question }, '追问已完成') } }))) : null,
              (detail.followups || []).length ? h(React.Fragment, null, h('h3', null, t('后续追问')),
                h('div', { className:'ems-dream-list' }, detail.followups.map((item, i) => h('div', { className:'ems-dream-row', key:`followup:${i}` },
                  h('div', { className:'ems-dream-row-text' }, item.question || '—'),
                  dim(item.answer || '', { className:'ems-dim' }))))) : null)))
      }
      function DreamingPage({ api, t, locale, version, projects, notify, openSettings, onRunning }) {
        const statusView = useResource(api, 'dream/status', version, 5000)
        const configView = useResource(api, 'config', version)
        const archiveView = useResource(api, 'mem/archive', version)
        const claimGlide = useGlide(), runGlide = useGlide()
        const [tick, setTick] = useState(0)
        const [deepOpen, setDeepOpen] = useState(false)
        const [runId, setRunId] = useState(null)
        const [claimId, setClaimId] = useState(null)
        const [claimStatus, setClaimStatus] = useState('open')
        const [projectFilter, setProjectFilter] = useState('all')
        const [busyClaim, setBusyClaim] = useState('')
        const [rejectingId, setRejectingId] = useState('')
        const [rejectReason, setRejectReason] = useState('')
        const [bulkConfirmMode, setBulkConfirmMode] = useState('')
        const [bulkRejectReason, setBulkRejectReason] = useState('')
        const [bulkProgress, setBulkProgress] = useState(null)
        const [actionError, setActionError] = useState('')
        const [organizing, setOrganizing] = useState(false)
        const [organizeNotice, setOrganizeNotice] = useState('')
        const [organizeError, setOrganizeError] = useState('')
        const data = statusView.data
        const dream = configView.data?.effective?.dreaming
        const scopes = data?.scopes || []
        const runsView = useResource(api, 'dream/runs?limit=20', `${version}:${tick}`, 5000)
        const runs = runsView.data?.runs || []
        const claimQuery = `dream/claims?limit=200${claimStatus === 'open' ? '&status=pending,candidate,proposed' : claimStatus === 'all' ? '' : `&status=${encodeURIComponent(claimStatus)}`}${projectFilter !== 'all' ? `&project=${encodeURIComponent(projectFilter)}` : ''}`
        const claimsView = useResource(api, claimQuery, `${version}:${tick}`, 5000)
        const claims = claimsView.data?.claims || []
        const reviewableClaims = claims.filter(claim => ['pending', 'candidate', 'proposed'].includes(claim.status))
        const reviewBusy = Boolean(busyClaim) || Boolean(bulkProgress)
        const projectNames = (projects || archiveView.data?.projects || []).map(p => typeof p === 'string' ? p : p.name).filter(Boolean)
        const dreamViews = [statusView, configView, runsView, claimsView]
        const unavailable = dreamViews.some(dreamUnavailable)
        const pendingChanges = scopes.reduce((sum, scope) => sum + (Number(scope.pending_changes) || 0), 0)
        const pendingClaims = claims.length
        const capsule = unavailable ? t('后台梦境接口未启用')
          : !data ? t('连接中…')
          : !data.llm_configured ? t('未配置模型')
          : dream?.enabled === false ? t('梦境整理已关闭')
          : pendingChanges > 0 ? `${pendingChanges} ${t('条待整理')}`
          : pendingClaims > 0 ? `${pendingClaims} ${t('条待审核')}`
          : `${t('梦境整理已开启')} · ${t('已是最新')}`
        const capsuleState = unavailable ? 'error' : !data ? 'loading' : !data.llm_configured ? 'warn'
          : dream?.enabled === false ? 'off' : (pendingChanges > 0 || pendingClaims > 0) ? 'warn' : 'ok'
        const dreamRunning = organizing || runs.some(run => run.status === 'running')
        const dreamReadout = dreamRunning
          ? [t('梦境整理中'), pendingChanges > 0 ? `${number(pendingChanges, locale)} ${t('条待整理')}` : pendingClaims > 0 ? `${number(pendingClaims, locale)} ${t('条待审核')}` : ''].filter(Boolean).join(' · ')
          : ''
        useEffect(() => {
          onRunning?.(dreamReadout)
          return () => onRunning?.('')
        }, [dreamReadout, onRunning])
        const refresh = () => { statusView.reload(); configView.reload(); runsView.reload(); claimsView.reload() }
        const reloadAll = () => { setTick(n => n + 1); statusView.reload(); runsView.reload() }
        const organizeNew = async event => {
          if (organizing) return
          const node = event?.currentTarget
          actionState(node, 'busy')
          setOrganizing(true); setOrganizeError(''); setOrganizeNotice(''); setActionError('')
          let ok = false
          try {
            const result = await api('dream/incremental', {})
            ok = true
            if (result?.skipped) {
              setOrganizeNotice(incrementalNotice(result.skipped, t))
              reloadAll()
              return
            }
            const applied = Array.isArray(result?.runs) ? result.runs.length : 0
            setOrganizeNotice(applied ? `${t('已整理新增')} · ${applied}` : t('已整理新增'))
            notify(t('已整理新增'))
            reloadAll()
          } catch (error) { setOrganizeError(incrementalFailure(error, t)) }
          finally { setOrganizing(false); settleAction(node, ok, t('已整理')) }
        }
        const actClaim = async (claim, action, extra, node) => {
          actionState(node, 'busy')
          let ok = false
          setActionError(''); setBusyClaim(`${claim.id}:${action}`)
          try {
            const body = action === 'confirm' || action === 'reject' ? { version:claim.version, ...(extra || {}) } : (extra || {})
            await api(`dream/claims/${claim.id}/${action}`, body)
            ok = true
            notify(t(action === 'confirm' ? '已确认' : action === 'reject' ? '已驳回' : '已恢复'))
            setRejectingId(''); setRejectReason('')
            reloadAll()
          } catch (error) {
            setActionError(claimActionError(error, t))
            if (conflictFailure(error)) reloadAll()
          }
          finally { setBusyClaim(''); settleAction(node, ok, t(action === 'confirm' ? '已确认' : action === 'reject' ? '已驳回' : '已恢复')) }
        }
        const actBulkClaims = async (action, extra, node) => {
          const targets = reviewableClaims.slice()
          if (!targets.length || reviewBusy) return
          actionState(node, 'busy')
          setActionError(''); setRejectingId(''); setRejectReason('')
          setBulkProgress({ action, done:0, total:targets.length })
          let succeeded = 0, failed = 0, firstError = ''
          try {
            for (let i = 0; i < targets.length; i++) {
              const claim = targets[i]
              try {
                const body = { version:claim.version, ...(extra || {}) }
                await api(`dream/claims/${claim.id}/${action}`, body)
                succeeded += 1
              } catch (error) {
                failed += 1
                if (!firstError) firstError = claimActionError(error, t)
              }
              setBulkProgress({ action, done:i + 1, total:targets.length })
            }
            if (failed === 0) {
              notify(t(action === 'confirm' ? '已批量确认 {n} 条' : '已批量驳回 {n} 条').replace('{n}', String(succeeded)))
            } else if (succeeded > 0) {
              const template = t(action === 'confirm' ? '已确认 {ok}/{total} 条，{fail} 条失败：{err}' : '已驳回 {ok}/{total} 条，{fail} 条失败：{err}')
              setActionError(template.replace('{ok}', String(succeeded)).replace('{total}', String(targets.length)).replace('{fail}', String(failed)).replace('{err}', firstError || t('操作失败')))
            } else {
              setActionError(firstError || t('操作失败'))
            }
            setBulkConfirmMode(''); setBulkRejectReason('')
            reloadAll()
          } finally {
            setBulkProgress(null)
            settleAction(node, failed === 0 && succeeded > 0, t(action === 'confirm' ? '已确认' : '已驳回'))
          }
        }
        return h(React.Fragment, null,
          h('div', { className:'ems-scroll' }, h('div', { className:'ems-dream-wrap' },
            h('div', { className:'ems-dream-top' },
              h('span', { className:'ems-dream-capsule', 'data-state':capsuleState, 'data-running':dreamRunning || undefined, role:'status' },
                statusDot(capsuleState === 'ok'), capsule),
              h('div', { className:'ems-dream-top-actions' },
                button(t('开始深度整理'), { className:'ems-button strong', 'data-dream-start':'', onClick:() => setDeepOpen(true) }),
                button(t(organizing ? '整理中' : '整理新增'), { 'data-dream-incremental':'', disabled:organizing, 'aria-busy':organizing || undefined, onClick:organizeNew }),
                button(t('整理设置'), { 'data-dream-settings':'', onClick: () => openSettings?.() }))),
            organizeNotice ? dim(organizeNotice, { className:'ems-dim ems-dream-incremental-notice', role:'status', 'data-dream-incremental-notice':'' }) : null,
            organizeError ? h('div', { className:'ems-error ems-dream-incremental-error', role:'alert', 'data-dream-incremental-error':'' }, organizeError) : null,
            h(DreamNotice, { views:dreamViews, t, retry:refresh, forcedUnavailable:unavailable }),
            h('div', { className:'ems-bento ems-dream-bento' },
              h(Card, { title:t('待审核'), nth:0, className:'ems-dream-review', tour:'dream-review',
                action:button(t('刷新'), { onClick:refresh }) },
                actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
                h('div', { className:'ems-dream-filters' },
                  h(Select, { label:t('审核状态'), value:claimStatus, onChange:value => { setActionError(''); setBulkConfirmMode(''); setBulkRejectReason(''); setRejectingId(''); setRejectReason(''); setClaimStatus(value) }, options:[
                    { value:'open', label:t('待确认 / 待决定') },
                    { value:'all', label:t('全部') },
                    ...Object.entries(CLAIM_STATUS_LABELS).map(([value, label]) => ({ value, label:t(label) })),
                  ] }),
                  h(Select, { label:t('项目'), value:projectFilter, onChange:value => { setActionError(''); setBulkConfirmMode(''); setBulkRejectReason(''); setRejectingId(''); setRejectReason(''); setProjectFilter(value) }, options:[
                    { value:'all', label:t('全部项目') }, { value:'*', label:t('全局偏好') },
                    ...projectNames.map(name => ({ value:name, label:name })),
                  ] }),
                  h('div', { className:'ems-dream-bulk-actions' },
                    button(t('一键确认'), { className:'ems-button strong', disabled:reviewBusy || !reviewableClaims.length || bulkConfirmMode === 'confirm', 'data-claim-bulk-confirm':'',
                      onClick:() => { setActionError(''); setRejectingId(''); setRejectReason(''); setBulkConfirmMode('confirm'); setBulkRejectReason('') } }),
                    button(t('一键驳回'), { disabled:reviewBusy || !reviewableClaims.length || bulkConfirmMode === 'reject', 'data-claim-bulk-reject':'',
                      onClick:() => { setActionError(''); setRejectingId(''); setRejectReason(''); setBulkConfirmMode('reject'); setBulkRejectReason('') } }))),
                bulkConfirmMode && reviewableClaims.length ? h('div', { className:'ems-dream-reject ems-dream-bulk-panel', 'data-claim-bulk-panel':bulkConfirmMode },
                  h('div', { className:'ems-conversation-text' },
                    t(bulkConfirmMode === 'confirm' ? '确认当前列表中的 {n} 条待审核内容？' : '确认驳回当前列表中的 {n} 条待审核内容？').replace('{n}', String(reviewableClaims.length))),
                  bulkConfirmMode === 'reject' ? h('label', { className:'ems-field ems-field-wide' }, t('驳回原因（可选）'),
                    h('textarea', { className:'ems-input ems-textarea', rows:2, maxLength:1000, value:bulkRejectReason,
                      placeholder:t('可补充原因，便于后续追溯'), 'data-claim-bulk-reject-reason':'',
                      onChange:event => setBulkRejectReason(event.target.value) })) : null,
                  h('div', { className:'ems-edit-actions' },
                    button(t('取消'), { disabled:Boolean(bulkProgress), onClick:() => { setBulkConfirmMode(''); setBulkRejectReason('') } }),
                    button(
                      bulkProgress
                        ? `${t(bulkProgress.action === 'confirm' ? '正在确认' : '正在驳回')} ${bulkProgress.done}/${bulkProgress.total}…`
                        : `${t(bulkConfirmMode === 'confirm' ? '确认全部' : '全部驳回')} (${reviewableClaims.length})`,
                      { className:'ems-button strong', disabled:reviewBusy, 'data-claim-bulk-submit':bulkConfirmMode,
                        onClick:event => {
                          const mode = bulkConfirmMode
                          const reason = mode === 'reject' ? bulkRejectReason.trim() : ''
                          return actBulkClaims(mode, reason ? { reason } : null, event.currentTarget)
                        } }))) : null,
                claims.length ? h('div', { className:'ems-dream-list ems-dream-review-list', ...claimGlide.container }, claimGlide.pill, claims.map((claim, idx) => {
                  const target = claim.scope === '*' ? t('全局偏好') : (claim.project || claim.scope || t('项目'))
                  const isDocEdit = Boolean(claim.doc_edit || claim.section === '__doc__')
                  const place = isDocEdit
                    ? `${claim.project || claim.scope || t('项目')} / ${claim.file || ''} · ${t('全文编辑')}`
                    : (claim.file ? `${claim.project || claim.scope || t('项目')} / ${claim.file}${claim.section ? ` / ${claim.section}` : ''}` : target)
                  const evidence = (claim.evidence || []).map(item => `#${item.event_id}`).filter(label => label !== '#undefined')
                  const reviewable = ['pending', 'candidate', 'proposed'].includes(claim.status)
                  return h('div', { key:claim.id, className:'ems-dream-row ems-dream-claim ems-dream-claim-row', 'data-claim-id':claim.id, 'data-doc-edit':isDocEdit ? 'true' : undefined, style:{ '--ems-n':idx } },
                    h('div', { className:'ems-dream-row-main' },
                      h(DreamStatus, { status:claim.status, t }),
                      h('strong', null, target),
                      h('span', { className:'ems-dim ems-mono' }, place),
                      dim(guardDate(claim.updated_ts, locale), { className:'ems-dim ems-mono' })),
                    h('div', { className:'ems-dream-row-text', 'data-dream-claim-text':claim.id }, (isDocEdit ? (claim.reason || claim.text) : claim.text) || ''),
                    isDocEdit && claim.diff ? renderUnifiedDiff(claim.diff) : null,
                    h('div', { className:'ems-dream-row-foot' },
                      dim(`${t('来源事件')} · ${evidence.length ? evidence.join(' ') : t('暂无来源事件')}`, { className:'ems-dim ems-mono' }),
                      isDocEdit && claim.after_chars !== undefined
                        ? dim(`${claim.before_chars ?? 0} → ${claim.after_chars} ${t('字')}`, { className:'ems-dim ems-mono' })
                        : null,
                      dim(`${t('版本')} v${claim.version}`, { className:'ems-dim ems-mono' })),
                    h('div', { className:'ems-dream-row-actions' },
                      button(t('确认'), { className:'ems-button strong', disabled:reviewBusy || !reviewable, 'data-claim-confirm':'', onClick:event => actClaim(claim, 'confirm', null, event.currentTarget) }),
                      button(t('驳回'), { disabled:reviewBusy || !reviewable || rejectingId === claim.id, 'data-claim-action':'reject', 'data-claim-reject':'', onClick:() => { setActionError(''); setBulkConfirmMode(''); setBulkRejectReason(''); setRejectingId(claim.id); setRejectReason('') } }),
                      button(t('详情'), { 'data-claim-action':'details', onClick:() => { setActionError(''); setClaimId(claim.id) } })),
                    rejectingId === claim.id ? h('div', { className:'ems-dream-reject', 'data-claim-reject-confirm':'' },
                      h('div', { className:'ems-conversation-text' }, t('确认驳回这条待审核内容？')),
                      h('label', { className:'ems-field ems-field-wide' }, t('驳回原因（可选）'),
                        h('textarea', { className:'ems-input ems-textarea', rows:2, maxLength:1000, value:rejectReason,
                          placeholder:t('可补充原因，便于后续追溯'), 'data-claim-reject-reason':'',
                          onChange:event => setRejectReason(event.target.value) })),
                      h('div', { className:'ems-edit-actions' },
                        button(t('取消'), { onClick:() => { setRejectingId(''); setRejectReason('') } }),
                        button(t(busyClaim === `${claim.id}:reject` ? '正在驳回…' : '确认驳回'), { className:'ems-button strong', disabled:reviewBusy,
                          'data-claim-reject-confirm-submit':'',
                          onClick:event => { const reason = rejectReason.trim(); return actClaim(claim, 'reject', reason ? { reason } : null, event.currentTarget) } }))) : null)
                })) : h('div', { className:'ems-dream-empty' }, t(claimsView.loading ? '载入中' : '暂无待审核条目'))),
              h(Card, { title:t('整理记录'), nth:1, className:'ems-dream-history' },
                runs.length ? h('div', { className:'ems-dream-list ems-dream-run-list', ...runGlide.container }, runGlide.pill, runs.map((run, idx) => {
                  const deep = run.kind === 'deep'
                  const applied = run.detail?.applied_count
                  const scope = run.scope === '*' ? t('全局偏好') : (run.scope || t('未选择'))
                  return h('button', { key:run.id, type:'button', className:'ems-dream-row ems-dream-run', 'data-run-id':run.id, 'data-run-kind':deep ? 'deep' : 'incremental', style:{ '--ems-n':idx }, onClick:() => setRunId(run.id) },
                    h('div', { className:'ems-dream-row-main' },
                      h('span', { className:'ems-dream-status', 'data-status':run.status }, t(RUN_STATUS_LABELS[run.status] || run.status)),
                      h('strong', null, deep ? t('深度整理') : t('梦境整理')),
                      dim(`${scope} · ${guardDate(run.started_ts, locale)}`, { className:'ems-dim ems-mono' }),
                      h('span', { className:'ems-dream-open' }, t('详情'), ' →')),
                    h('div', { className:'ems-dream-row-foot' },
                      run.error ? dim(run.error, { className:'ems-dim' }) : null,
                      applied !== undefined ? dim(`${t('已应用')} ${applied}`, { className:'ems-dim ems-mono' }) : null))
                })) : h('div', { className:'ems-dream-empty' }, t(runsView.loading ? '载入中' : '暂无整理记录')))))),
          deepOpen ? h(DeepDreamDialog, { api, t, locale, notify, projects:projectNames, config:dream, close:() => setDeepOpen(false), done:id => { setDeepOpen(false); setRunId(id); reloadAll() } }) : null,
          runId ? h(DeepRunDialog, { runId, api, t, locale, notify, close:() => { setRunId(null); refresh() }, onChanged:() => { reloadAll() } }) : null,
          claimId ? h(ClaimDialog, { key:claimId, claimId, api, t, locale, notify, close:() => { setClaimId(null) }, onChanged:() => { reloadAll() } }) : null)
      }
      const DREAM_PROTOCOLS = [
        ['openai-chat', 'OpenAI Chat'],
        ['openai-responses', 'OpenAI Responses'],
        ['anthropic', 'Anthropic'],
      ]
      const DREAM_EFFORTS = [
        ['off', '关闭（不推理）'],
        ['low', 'low'],
        ['medium', 'medium'],
        ['high', 'high'],
        ['xhigh', 'xhigh'],
        ['max', 'max'],
      ]
      function dreamLlmDefaults() {
        return { provider_id:'', protocol:'openai-chat', base_url:'', path:'', model:'', api_key_env:'', reasoning_effort:'',
          timeout:120, temperature:0.2, max_model_calls:20, max_tool_calls:30, context_tokens:262144, max_output_tokens:32768 }
      }
      function dreamProviderFromConfig(provider) {
        const extraBody = provider?.extra_body && typeof provider.extra_body === 'object' && !Array.isArray(provider.extra_body) ? provider.extra_body : {}
        return {
          id:String(provider?.id || ''), name:String(provider?.name || ''), protocol:provider?.protocol || 'openai-chat',
          base_url:String(provider?.base_url || ''), path:String(provider?.path || ''),
          api_key_env:String(provider?.api_key_env || ''), has_api_key:Boolean(provider?.has_api_key),
          api_key:'', models:Array.isArray(provider?.models) ? provider.models.filter(Boolean).map(String) : [],
          timeout:Number(provider?.timeout ?? 120), temperature:Number(provider?.temperature ?? 0.2),
          reasoning_effort:provider?.reasoning_effort || '',
          context_tokens:Number(provider?.context_tokens ?? 262144), max_output_tokens:Number(provider?.max_output_tokens ?? 32768),
          extra_body:extraBody, clear_api_key:false,
        }
      }
      function dreamProviderAdvanced(provider) {
        const extraBody = provider?.extra_body && typeof provider.extra_body === 'object' && !Array.isArray(provider.extra_body) ? provider.extra_body : {}
        return {
          path:String(provider?.path || ''),
          timeout:Number(provider?.timeout ?? 120),
          temperature:Number(provider?.temperature ?? 0.2),
          extra_body:extraBody,
        }
      }
      function dreamProviderExtraBodyJson(provider) {
        return JSON.stringify(dreamProviderAdvanced(provider).extra_body, null, 2)
      }
      function dreamProviderPayload(provider) {
        const extraBody = provider?.extra_body && typeof provider.extra_body === 'object' && !Array.isArray(provider.extra_body) ? provider.extra_body : {}
        const payload = {
          id:provider.id, name:provider.name, protocol:provider.protocol,
          base_url:provider.base_url, path:provider.path || '', api_key_env:provider.api_key_env || '',
          models:[...(provider.models || [])], timeout:Number(provider.timeout), temperature:Number(provider.temperature),
          reasoning_effort:provider.reasoning_effort || '',
          context_tokens:Math.round(Number(provider.context_tokens)), max_output_tokens:Math.round(Number(provider.max_output_tokens)),
          extra_body:extraBody,
        }
        if (provider.api_key) payload.api_key = provider.api_key
        else if (provider.clear_api_key) payload.clear_api_key = true
        return payload
      }
      function dreamProviderClean(provider) {
        const clean = { ...provider }
        clean.has_api_key = provider.clear_api_key && !provider.api_key ? false : Boolean(provider.has_api_key || provider.api_key)
        delete clean.api_key
        delete clean.clear_api_key
        delete clean.extra_body_json
        return clean
      }
      function dreamLlmNormalize(raw, providers) {
        const base = dreamLlmDefaults()
        const value = raw && typeof raw === 'object' ? raw : {}
        const provider = (providers || []).find(item => item.id === value.provider_id)
        const direct = {
          ...base,
          provider_id:String(value.provider_id || ''),
          protocol:value.protocol || base.protocol,
          base_url:value.base_url || '',
          path:String(value.path ?? ''),
          model:value.model || '',
          api_key_env:value.api_key_env || '',
          reasoning_effort:value.reasoning_effort || '',
          timeout:Number(value.timeout ?? base.timeout),
          temperature:Number(value.temperature ?? base.temperature),
          max_model_calls:Number(value.max_model_calls ?? base.max_model_calls),
          max_tool_calls:Number(value.max_tool_calls ?? base.max_tool_calls),
          context_tokens:Number(value.context_tokens ?? base.context_tokens),
          max_output_tokens:Number(value.max_output_tokens ?? base.max_output_tokens),
        }
        if (!provider) return direct
        return {
          ...direct,
          protocol:provider.protocol,
          base_url:provider.base_url || direct.base_url,
          path:provider.path || direct.path,
          model:direct.model || (provider.models[0] || ''),
          api_key_env:provider.api_key_env || direct.api_key_env,
          timeout:Number(provider.timeout ?? direct.timeout),
          temperature:Number(provider.temperature ?? direct.temperature),
          context_tokens:Number(provider.context_tokens ?? direct.context_tokens),
          max_output_tokens:Number(provider.max_output_tokens ?? direct.max_output_tokens),
        }
      }
      function dreamChoiceRead(value, providers) {
        if (!value || value === '__follow__') return null
        const text = String(value)
        if (text.startsWith('__legacy__::')) return { provider:null, model:text.slice('__legacy__::'.length) }
        const provider = (providers || []).find(item => item.id && text.startsWith(`${item.id}::`))
        if (provider) return { provider, model:text.slice(provider.id.length + 2) }
        const at = text.indexOf('::')
        return { provider:null, model:at >= 0 ? text.slice(at + 2) : text }
      }
      function dreamModelOptions(providers, extraId, extraModel, t) {
        const options = []
        const seen = new Set()
        for (const provider of providers || []) {
          const models = provider.models?.length ? provider.models : (provider.id === extraId && extraModel ? [extraModel] : [])
          for (const model of models) {
            const value = `${provider.id}::${model}`
            if (seen.has(value)) continue
            seen.add(value)
            options.push({ value, label:`${provider.name || provider.id} · ${model}` })
          }
        }
        if (extraModel) {
          const covered = (providers || []).some(provider => provider.id === extraId && (provider.models || []).includes(extraModel))
          if (!covered) {
            const value = extraId ? `${extraId}::${extraModel}` : `__legacy__::${extraModel}`
            if (!seen.has(value)) options.push({ value, label:`${t('当前配置')} · ${extraModel}` })
          }
        }
        return options
      }
      function DreamEffortField({ label, value, onChange, t, disabled, allowFollow, id }) {
        const current = String(value ?? '')
        const [custom, setCustom] = useState(() => Boolean(current && current !== '__follow__' && !DREAM_EFFORTS.some(([key]) => key === current)))
        useEffect(() => {
          if (current === '__follow__' || (current && DREAM_EFFORTS.some(([key]) => key === current))) setCustom(false)
          else if (current && current !== '__follow__') setCustom(true)
        }, [current])
        const preset = DREAM_EFFORTS.some(([key]) => key === current)
        const options = []
        if (allowFollow) options.push(['__follow__', t('沿用设置')])
        options.push(['', t('默认')])
        for (const [key, name] of DREAM_EFFORTS) options.push([key, t(name)])
        options.push(['__custom__', t('自定义')])
        const selected = custom ? '__custom__' : current
        const customValue = custom && !preset && current !== '__follow__' ? current : ''
        const choose = next => {
          if (next === '__custom__') {
            setCustom(true)
            if (!current || current === '__follow__' || preset) onChange('')
            return
          }
          setCustom(false)
          onChange(next === '__follow__' ? '__follow__' : next)
        }
        return h('div', { className:'ems-field' },
          h('span', null, label),
          h(Select, { full:true, id, label, disabled, value:selected, onChange:choose,
            options:options.map(([key, name]) => ({ value:key, label:name })),
            attrs:{ 'data-effort-select':'' } }),
          selected === '__custom__' ? h('input', { className:'ems-input', type:'text', disabled, value:customValue,
            placeholder:t('输入自定义强度，如 minimal'), 'aria-label':t('自定义思考强度'), onChange:event => onChange(event.target.value) }) : null)
      }
      function ProviderManager({ api, t, notify, providers, onSaved, close }) {
        const [list, setList] = useState(() => (providers || []).map(dreamProviderFromConfig))
        const [draft, setDraft] = useState(null)
        const [fetched, setFetched] = useState([])
        const [modelInput, setModelInput] = useState('')
        const [busy, setBusy] = useState('')
        const [error, setError] = useState('')
        const [notice, setNotice] = useState('')
        const begin = provider => {
          setError(''); setNotice(''); setFetched([]); setModelInput('')
          const draftBase = provider ? dreamProviderFromConfig(provider) : {
            id:'', name:'', protocol:'openai-chat', base_url:'', path:'', api_key_env:'', api_key:'', has_api_key:false,
            models:[], timeout:120, temperature:0.2, reasoning_effort:'', context_tokens:262144, max_output_tokens:32768,
            extra_body:{},
          }
          setDraft({ ...draftBase, extra_body_json:dreamProviderExtraBodyJson(draftBase) })
        }
        const field = (key, value) => setDraft(previous => ({ ...previous, [key]:value }))
        const slugId = name => {
          const base = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'provider'
          let id = base, n = 2
          while (list.some(item => item.id === id)) id = `${base}-${n++}`
          return id
        }
        const parseAdvanced = () => {
          const raw = String(draft.extra_body_json ?? '').trim()
          let extraBody = {}
          if (raw) {
            try { extraBody = JSON.parse(raw) }
            catch { setError(t('高级配置不是合法的 JSON。')); return null }
          }
          if (!extraBody || typeof extraBody !== 'object' || Array.isArray(extraBody)) { setError(t('高级配置的 extra_body 必须是 JSON 对象。')); return null }
          const path = String(draft.path ?? '').trim()
          const timeout = Number(draft.timeout ?? 120)
          const temperature = Number(draft.temperature ?? 0.2)
          if (!Number.isFinite(timeout) || timeout < 1) { setError(t('高级配置的 timeout 必须是不小于 1 的数字。')); return null }
          if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) { setError(t('高级配置的 temperature 必须在 0 到 2 之间。')); return null }
          return { path, timeout, temperature, extra_body:extraBody }
        }
        const connection = advanced => {
          const body = { protocol:draft.protocol, base_url:draft.base_url.trim(), path:advanced.path,
            api_key_env:draft.api_key_env.trim(), timeout:advanced.timeout, temperature:advanced.temperature, extra_body:advanced.extra_body }
          if (draft.id) body.provider_id = draft.id
          if (draft.api_key) body.api_key = draft.api_key
          return body
        }
        const allModels = draft ? [...draft.models, ...fetched.filter(model => !draft.models.includes(model))] : []
        const toggleModel = (model, checked) => setDraft(previous => ({
          ...previous,
          models:checked ? (previous.models.includes(model) ? previous.models : [...previous.models, model]) : previous.models.filter(item => item !== model),
        }))
        const addModel = () => {
          const model = modelInput.trim()
          if (!model) return
          setDraft(previous => ({ ...previous, models:previous.models.includes(model) ? previous.models : [...previous.models, model] }))
          setModelInput('')
        }
        const fetchModels = async () => {
          if (!draft.base_url.trim()) { setError(t('请先填写 Base URL')); return }
          const advanced = parseAdvanced()
          if (!advanced) return
          setBusy('models'); setError(''); setNotice('')
          try {
            const result = await api('dream/models', connection(advanced))
            const models = Array.isArray(result?.models) ? result.models.map(String).filter(Boolean) : []
            setFetched(models)
            setNotice(models.length ? `${t('获取到')} ${models.length} ${t('个模型')}` : t('未获取到模型'))
          } catch (e) { setError(`${t('获取模型列表失败')}：${String(e.message || e)}`) }
          finally { setBusy('') }
        }
        const probe = async () => {
          if (!draft.base_url.trim()) { setError(t('请先填写 Base URL')); return }
          const model = draft.models[0] || fetched[0] || ''
          if (!model) { setError(t('请先添加或获取模型')); return }
          const advanced = parseAdvanced()
          if (!advanced) return
          setBusy('probe'); setError(''); setNotice('')
          try {
            const result = await api('dream/probe', { ...connection(advanced), model, reasoning_effort:draft.reasoning_effort || '' })
            const latency = result?.latency_ms ?? result?.latency ?? result?.elapsed_ms
            setNotice(`${t('连接成功')}${latency != null ? ` · ${latency} ms` : ''}`)
          } catch (e) { setError(`${t('连接失败')}：${String(e.message || e)}`) }
          finally { setBusy('') }
        }
        const saveProvider = async event => {
          const node = event?.currentTarget
          const name = String(draft.name || '').trim()
          if (!name) { setError(t('请填写端点名称')); return }
          if (!String(draft.base_url || '').trim()) { setError(t('请填写 Base URL')); return }
          const advanced = parseAdvanced()
          if (!advanced) return
          const contextTokens = Math.round(Number(draft.context_tokens))
          const maxOutputTokens = Math.round(Number(draft.max_output_tokens))
          if (!Number.isFinite(contextTokens) || !Number.isFinite(maxOutputTokens) || contextTokens < 512 || maxOutputTokens < 64 || maxOutputTokens >= contextTokens) {
            setError(t('请检查模型调优参数（上下文至少 512，最大输出至少 64 且小于上下文）。')); return
          }
          const id = draft.id || slugId(name)
          const provider = { ...draft, id, name, protocol:draft.protocol || 'openai-chat',
            base_url:draft.base_url.trim(), path:advanced.path, timeout:advanced.timeout, temperature:advanced.temperature,
            extra_body:advanced.extra_body, api_key_env:String(draft.api_key_env || '').trim(),
            models:[...draft.models], reasoning_effort:draft.reasoning_effort || '',
            context_tokens:contextTokens, max_output_tokens:maxOutputTokens }
          const next = list.some(item => item.id === id) ? list.map(item => item.id === id ? provider : item) : [...list, provider]
          actionState(node, 'busy')
          let ok = false
          setBusy('save'); setError(''); setNotice('')
          try {
            await api('config', { dreaming:{ providers:next.map(dreamProviderPayload) } })
            const cleaned = next.map(dreamProviderClean)
            setList(cleaned); onSaved?.(cleaned); setDraft(null); setFetched([]); setModelInput('')
            notify(t('已保存端点'))
            ok = true
          } catch (e) { setError(`${t('保存失败')}：${String(e.message || e)}`) }
          finally { setBusy(''); settleAction(node, ok, t('已保存')) }
        }
        const removeProvider = async provider => {
          const next = list.filter(item => item.id !== provider.id)
          setBusy(`delete:${provider.id}`); setError(''); setNotice('')
          try {
            await api('config', { dreaming:{ providers:next.map(dreamProviderPayload) } })
            const cleaned = next.map(dreamProviderClean)
            setList(cleaned); onSaved?.(cleaned); notify(t('已删除端点'))
          } catch (e) { setError(`${t('删除失败')}：${String(e.message || e)}`) }
          finally { setBusy('') }
        }
        const protocolLabel = value => DREAM_PROTOCOLS.find(([key]) => key === value)?.[1] || value
        return h(Dialog, { title:t('管理模型与端点'), wide:true, center:true,
          closeLabel:t('关闭'), close, busy:Boolean(busy) }, () =>
          h('div', { className:'ems-provider-manager', 'data-provider-manager':'' },
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            notice ? dim(notice, { className:'ems-dim ems-provider-notice', role:'status' }) : null,
            draft ? h('div', { className:'ems-provider-form' },
              h('div', { className:'ems-form-grid' },
                h('label', { key:'name', className:'ems-field' }, h('span', null, t('名称')),
                  h('input', { className:'ems-input', 'data-provider-field':'name', value:draft.name, disabled:Boolean(busy), onChange:event => field('name', event.target.value) })),
                h('div', { key:'protocol', className:'ems-field' }, h('span', null, t('协议')),
                  h(Select, { full:true, label:t('协议'), value:draft.protocol, disabled:Boolean(busy), onChange:value => field('protocol', value),
                    options:DREAM_PROTOCOLS.map(([value, label]) => ({ value, label })),
                    attrs:{ 'data-provider-field':'protocol' } })),
                h('label', { key:'base_url', className:'ems-field' }, h('span', null, 'Base URL'),
                  h('input', { className:'ems-input', 'data-provider-field':'base_url', type:'url', value:draft.base_url, disabled:Boolean(busy), placeholder:'http://127.0.0.1:1234', onChange:event => field('base_url', event.target.value) })),
                h('label', { key:'api_key_env', className:'ems-field' }, h('span', null, t('API Key 环境变量')),
                  h('input', { className:'ems-input', 'data-provider-field':'api_key_env', value:draft.api_key_env, disabled:Boolean(busy), placeholder:'DREAMING_API_KEY', onChange:event => field('api_key_env', event.target.value) })),
                h('div', { key:'api_key', className:'ems-field' },
                  h('span', null, 'API Key'),
                  h('div', { className:'ems-inline-actions' },
                    h('input', { className:'ems-input', 'data-provider-field':'api_key', type:'password', value:draft.api_key, disabled:Boolean(busy), autoComplete:'off',
                      placeholder:draft.has_api_key ? t('已保存，留空沿用') : t('可选'),
                      onChange:event => { const value = event.target.value; setDraft(previous => ({ ...previous, api_key:value, clear_api_key:value ? false : previous.clear_api_key })) } }),
                    draft.has_api_key ? button(t(draft.clear_api_key ? '取消清除' : '清除密钥'), { 'data-provider-clear-key':'', 'aria-pressed':draft.clear_api_key ? 'true' : 'false', disabled:Boolean(busy),
                      onClick:() => { setError(''); setNotice(''); field('clear_api_key', !draft.clear_api_key) } }) : null),
                  draft.has_api_key && draft.clear_api_key ? dim(t('已标记清除密钥，保存后生效。')) : null),
                h('label', { key:'context_tokens', className:'ems-field' }, h('span', null, t('上下文 token')),
                  h('input', { className:'ems-input', 'data-provider-field':'context_tokens', type:'number', value:draft.context_tokens, disabled:Boolean(busy), min:512, step:1, onChange:event => field('context_tokens', event.target.value) })),
                h('label', { key:'max_output_tokens', className:'ems-field' }, h('span', null, t('最大输出 token')),
                  h('input', { className:'ems-input', 'data-provider-field':'max_output_tokens', type:'number', value:draft.max_output_tokens, disabled:Boolean(busy), min:64, step:1, onChange:event => field('max_output_tokens', event.target.value) })),
                h('div', { key:'reasoning_effort', className:'ems-field' }, h('span', null, t('默认思考强度')),
                  h(Select, { full:true, label:t('默认思考强度'), value:draft.reasoning_effort || '', disabled:Boolean(busy), onChange:value => field('reasoning_effort', value),
                    options:[['', t('默认')], ...DREAM_EFFORTS.map(([value, name]) => [value, t(name)])].map(([value, label]) => ({ value, label })),
                    attrs:{ 'data-provider-effort':'' } }))),
              h('div', { className:'ems-model-head' },
                h('span', { className:'ems-field-label' }, t('模型列表')),
                h('div', { className:'ems-inline-actions' },
                  button(t(busy === 'models' ? '获取中' : '获取模型列表'), { 'data-provider-models':'', disabled:Boolean(busy), onClick:fetchModels }),
                  button(t(busy === 'probe' ? '测试中' : '测试连接'), { 'data-provider-probe':'', disabled:Boolean(busy), onClick:probe }))),
              allModels.length ? h('div', { className:'ems-model-options' }, allModels.map(model => h('label', { key:model, className:'ems-check' },
                h('input', { type:'checkbox', className:'ems-check-input', 'data-model-option':model, checked:draft.models.includes(model), disabled:Boolean(busy), onChange:event => toggleModel(model, event.target.checked) }),
                h('span', null, model))))
                : dim(t('暂无模型，可获取模型列表或手动添加'), { className:'ems-dim' }),
              h('div', { className:'ems-model-add' },
                h('label', { key:'model', className:'ems-field' }, h('span', null, t('添加模型')),
                  h('input', { className:'ems-input', 'data-provider-model-input':'', value:modelInput, disabled:Boolean(busy), placeholder:t('输入模型名'), onChange:event => setModelInput(event.target.value),
                    onKeyDown:event => { if (event.key === 'Enter') { event.preventDefault(); addModel() } } })),
                button(t('添加'), { disabled:Boolean(busy), onClick:addModel })),
              h('details', { key:'advanced', className:'ems-advanced ems-provider-advanced', 'data-provider-advanced':'' },
                h('summary', null, t('高级配置')),
                dim(t('接口路径、超时与温度请直接填写；extra_body 仅用于透传额外 JSON 参数，留空即 {}。不展开时保持原有值不变。'), { className:'ems-dim ems-form-note' }),
                h('label', { key:'path', className:'ems-field' }, h('span', null, t('接口路径')),
                  h('input', { className:'ems-input', 'data-provider-field':'path', type:'text', value:draft.path, disabled:Boolean(busy), placeholder:'/v1/chat/completions', onChange:event => field('path', event.target.value) })),
                h('label', { key:'timeout', className:'ems-field' }, h('span', null, t('超时（秒）')),
                  h('input', { className:'ems-input', 'data-provider-field':'timeout', type:'number', value:draft.timeout, disabled:Boolean(busy), min:1, step:1, onChange:event => field('timeout', event.target.value) })),
                h('label', { key:'temperature', className:'ems-field' }, h('span', null, t('温度')),
                  h('input', { className:'ems-input', 'data-provider-field':'temperature', type:'number', value:draft.temperature, disabled:Boolean(busy), min:0, max:2, step:0.1, onChange:event => field('temperature', event.target.value) })),
                h('label', { key:'advanced_json', className:'ems-field ems-field-wide' }, h('span', null, t('额外请求参数 extra_body（可选 JSON）')),
                  h('textarea', { className:'ems-input ems-textarea ems-mono', 'data-provider-advanced-json':'', rows:8, spellCheck:false, value:draft.extra_body_json, disabled:Boolean(busy),
                    onChange:event => field('extra_body_json', event.target.value) }))),
              h('div', { className:'ems-form-actions' },
                button(t('返回列表'), { disabled:Boolean(busy), onClick:() => { setDraft(null); setFetched([]); setError(''); setNotice('') } }),
                button(t(busy === 'save' ? '保存中' : '保存端点'), { className:'ems-button strong', 'data-provider-save':'', disabled:Boolean(busy), onClick:saveProvider })))
              : h(React.Fragment, null,
                list.length ? h('div', { className:'ems-provider-list' }, list.map(provider => h('div', { key:provider.id, className:'ems-provider-row', 'data-provider-id':provider.id },
                  h('div', { className:'ems-provider-main' },
                    h('strong', null, provider.name || provider.id),
                    dim(`${protocolLabel(provider.protocol)} · ${provider.base_url}`, { className:'ems-provider-meta' }),
                    dim(`${provider.models.length} ${t('个模型')}${provider.has_api_key ? ` · ${t('已保存密钥')}` : ''}`, { className:'ems-provider-meta' })),
                  h('div', { className:'ems-provider-actions' },
                    button(t('编辑'), { 'data-provider-edit':'', disabled:Boolean(busy), onClick:() => begin(provider) }),
                    button(t('删除'), { 'data-provider-delete':'', disabled:Boolean(busy), onClick:() => removeProvider(provider) })))))
                  : dim(t('暂无端点'), { className:'ems-dim ems-provider-empty' }),
                h('div', { className:'ems-form-actions' },
                  button(t('关闭'), { disabled:Boolean(busy), onClick:close }),
                  button(t('新增端点'), { className:'ems-button strong', 'data-provider-add':'', disabled:Boolean(busy), onClick:() => begin(null) })))))
      }
      function dreamNormalizeWeekdays(raw, fallback) {
        const src = Array.isArray(raw) ? raw : fallback
        const out = new Set()
        for (const item of src || []) {
          const n = Number(item)
          if (Number.isInteger(n) && n >= 0 && n <= 6) out.add(n)
        }
        return [...out].sort((a, b) => a - b)
      }
      function dreamNormalizeDates(raw) {
        if (!Array.isArray(raw)) return []
        const out = new Set()
        for (const item of raw) {
          const s = String(item || '').trim()
          if (/^\d{4}-\d{2}-\d{2}$/.test(s)) out.add(s)
        }
        return [...out].sort()
      }
      function dreamToggleDate(dateStr, weekday, weekdays, includeDates, excludeDates) {
        const inc = new Set(includeDates || [])
        const exc = new Set(excludeDates || [])
        const isWeekly = (weekdays || []).includes(weekday)
        const isActive = inc.has(dateStr) || (isWeekly && !exc.has(dateStr))
        if (isActive) {
          inc.delete(dateStr)
          if (isWeekly) exc.add(dateStr)
        } else {
          exc.delete(dateStr)
          if (!isWeekly) inc.add(dateStr)
        }
        return { includeDates:[...inc].sort(), excludeDates:[...exc].sort() }
      }
      function dreamDateStr(y, m, d) {
        return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
      }
      function dreamFormatWait(minutes, t) {
        const m = Math.max(0, Number(minutes) || 0)
        if (m >= 60) {
          const h = m / 60
          return `${Number.isInteger(h) ? h : h.toFixed(1)}h`
        }
        return `${Math.round(m)}min`
      }
      function dreamComputeRangeWaitMin(idleMin, maxWaitHours, changeFactor, decayStart, decayFactor, { hasLesson = false, hasChange = false, count = 1 } = {}) {
        const minM = Math.max(0, Number(idleMin) || 0)
        const maxM = Math.max(minM, (Number(maxWaitHours) || 0) * 60)
        if (hasLesson) return minM
        let wait = maxM
        if (hasChange) {
          const cf = Number(changeFactor)
          if (Number.isFinite(cf) && cf > 0 && cf <= 1) wait *= cf
        }
        const ds = Math.max(1, Math.round(Number(decayStart) || 1))
        const extra = Math.max(0, count - ds)
        if (extra > 0) {
          const df = Number(decayFactor)
          if (Number.isFinite(df) && df > 0 && df <= 1) wait *= Math.pow(df, extra)
        }
        return Math.max(minM, Math.min(maxM, wait))
      }
      const DREAM_WEEKDAYS = [
        [0, '一'], [1, '二'], [2, '三'], [3, '四'], [4, '五'], [5, '六'], [6, '日'],
      ]
      function DreamWeekdayPicker({ value, onChange, t, disabled }) {
        const selected = Array.isArray(value) ? value : []
        const toggle = day => {
          if (disabled) return
          const next = selected.includes(day) ? selected.filter(d => d !== day) : [...selected, day].sort((a, b) => a - b)
          onChange(next)
        }
        return h('div', { className:'ems-weekday-strip', role:'group', 'aria-label':t('每周整理日') },
          DREAM_WEEKDAYS.map(([day, label]) => {
            const on = selected.includes(day)
            return h('button', {
              key:day, type:'button', className:'ems-weekday-pill', disabled,
              'aria-pressed':on, 'data-on':on || undefined,
              onClick:() => toggle(day),
            }, t(label))
          }))
      }
      function DreamMiniCalendar({ weekdays, includeDates, excludeDates, onToggleDate, onClearOverrides, t, locale, disabled }) {
        const now = new Date()
        const todayStr = dreamDateStr(now.getFullYear(), now.getMonth(), now.getDate())
        const [cursor, setCursor] = useState({ year:now.getFullYear(), month:now.getMonth(), dir:'' })
        const [popKey, setPopKey] = useState('')
        const shiftMonth = delta => setCursor(prev => {
          const d = new Date(prev.year, prev.month + delta, 1)
          return { year:d.getFullYear(), month:d.getMonth(), dir:delta > 0 ? 'left' : 'right' }
        })
        const goToday = () => setCursor(prev => {
          const ty = now.getFullYear(), tm = now.getMonth()
          if (prev.year === ty && prev.month === tm) return prev
          const dir = (ty * 12 + tm) > (prev.year * 12 + prev.month) ? 'left' : 'right'
          return { year:ty, month:tm, dir }
        })
        const first = new Date(cursor.year, cursor.month, 1)
        const startOffset = (first.getDay() + 6) % 7
        const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate()
        const prevMonthDays = new Date(cursor.year, cursor.month, 0).getDate()
        const cells = []
        for (let i = 0; i < 42; i++) {
          let y = cursor.year, m = cursor.month, d = 0, other = false
          if (i < startOffset) {
            d = prevMonthDays - startOffset + i + 1
            m -= 1; if (m < 0) { m = 11; y -= 1 }
            other = true
          } else if (i >= startOffset + daysInMonth) {
            d = i - (startOffset + daysInMonth) + 1
            m += 1; if (m > 11) { m = 0; y += 1 }
            other = true
          } else {
            d = i - startOffset + 1
          }
          const monWd = i % 7
          const dateStr = dreamDateStr(y, m, d)
          const isWeekly = (weekdays || []).includes(monWd)
          const isInc = (includeDates || []).includes(dateStr)
          const isExc = (excludeDates || []).includes(dateStr)
          const isActive = isInc || (isWeekly && !isExc)
          const override = isInc ? 'on' : isExc ? 'off' : ''
          cells.push({ key:dateStr, day:d, monWd, dateStr, other, isActive, override, isToday:dateStr === todayStr })
        }
        const monthLabel = locale === 'en'
          ? first.toLocaleString('en-US', { year:'numeric', month:'short' })
          : `${cursor.year} 年 ${cursor.month + 1} 月`
        const overrideCount = (includeDates?.length || 0) + (excludeDates?.length || 0)
        return h('div', { className:'ems-cal' },
          h('div', { className:'ems-cal-head' },
            h('button', { type:'button', className:'ems-cal-nav', 'aria-label':t('上个月'), disabled, onClick:() => shiftMonth(-1) }, '‹'),
            h('strong', { className:'ems-cal-title' }, monthLabel),
            h('div', { className:'ems-cal-head-right' },
              h('button', { type:'button', className:'ems-cal-today', disabled, onClick:goToday }, t('今天')),
              h('button', { type:'button', className:'ems-cal-nav', 'aria-label':t('下个月'), disabled, onClick:() => shiftMonth(1) }, '›'))),
          h('div', { className:'ems-cal-dow' },
            DREAM_WEEKDAYS.map(([d, label]) => h('span', { key:d }, t(label)))),
          h('div', {
            key:`${cursor.year}-${cursor.month}`,
            className:`ems-cal-grid${cursor.dir ? ` is-slide-${cursor.dir}` : ''}`,
          },
            cells.map(cell => h('button', {
              key:cell.key, type:'button', disabled,
              className:`ems-cal-day${popKey === cell.key ? ' is-pop' : ''}`,
              'data-date':cell.dateStr,
              'data-active':cell.isActive || undefined,
              'data-override':cell.override || undefined,
              'data-other':cell.other || undefined,
              'data-today':cell.isToday || undefined,
              onClick:() => {
                setPopKey('')
                onToggleDate(cell.dateStr, cell.monWd)
                setTimeout(() => setPopKey(cell.key), 0)
              },
            }, cell.day))),
          h('div', { className:'ems-cal-foot' },
            h('div', { className:'ems-cal-legend' },
              h('span', { className:'ems-cal-leg-item' }, h('i', { className:'ems-cal-swatch is-weekly' }), t('每周规则')),
              h('span', { className:'ems-cal-leg-item' }, h('i', { className:'ems-cal-swatch is-on' }), t('单日开启')),
              h('span', { className:'ems-cal-leg-item' }, h('i', { className:'ems-cal-swatch is-off' }), t('单日关闭'))),
            overrideCount > 0 ? h('button', { type:'button', className:'ems-cal-clear', disabled, onClick:onClearOverrides },
              `${t('清除单日覆盖')} (${overrideCount})`) : null))
      }
      function DreamSettings({ api, t, locale, notify, version, onOpenProviders }) {
        const view = useResource(api, 'config', version)
        const [form, setForm] = useState(null)
        const [busy, setBusy] = useState(false)
        const [error, setError] = useState('')
        const quickSaving = useRef(false)
        useEffect(() => {
          const data = view.data?.effective?.dreaming
          if (!data || form) return
          const providers = (data.providers || []).map(dreamProviderFromConfig)
          const llm = dreamLlmNormalize(data.llm || {}, providers)
          const deep = data.deep_llm ? dreamLlmNormalize(data.deep_llm, providers) : null
          const deepChoice = !deep ? '__follow__' : deep.provider_id ? `${deep.provider_id}::${deep.model}` : (deep.model ? `__legacy__::${deep.model}` : '__follow__')
          setForm({
            enabled:Boolean(data.enabled), events_threshold:data.events_threshold ?? 30, idle_minutes:data.idle_minutes ?? 60,
            max_wait_hours:data.max_wait_hours ?? 24, custom_prompt:data.custom_prompt || '',
            schedule_mode:data.schedule_mode === 'scheduled' ? 'scheduled' : 'instant',
            instant_mode:data.instant_mode === 'fixed' ? 'fixed' : 'range',
            change_factor:data.change_factor ?? 0.7,
            count_decay_start:data.count_decay_start ?? 5,
            count_decay_factor:data.count_decay_factor ?? 0.9,
            schedule_weekdays:dreamNormalizeWeekdays(data.schedule_weekdays, [0, 1, 2, 3, 4, 5, 6]),
            schedule_at:String(data.schedule_at || '03:30'),
            schedule_include_dates:dreamNormalizeDates(data.schedule_include_dates),
            schedule_exclude_dates:dreamNormalizeDates(data.schedule_exclude_dates),
            deep_schedule_enabled:Boolean(data.deep_schedule_enabled),
            deep_schedule_weekdays:dreamNormalizeWeekdays(data.deep_schedule_weekdays, [6]),
            deep_schedule_at:String(data.deep_schedule_at || '04:00'),
            deep_schedule_include_dates:dreamNormalizeDates(data.deep_schedule_include_dates),
            deep_schedule_exclude_dates:dreamNormalizeDates(data.deep_schedule_exclude_dates),
            providers, llm, deepChoice,
            deepEffort:deep ? (deep.reasoning_effort || '') : '__follow__',
            deepLlm:deep || llm,
          })
        }, [view.data, form])
        const field = (key, value) => setForm(previous => ({ ...previous, [key]:value }))
        const llmField = (key, value) => setForm(previous => ({ ...previous, llm:{ ...previous.llm, [key]:value } }))
        const chooseActive = value => setForm(previous => {
          if (!value) return previous
          const parsed = dreamChoiceRead(value, previous.providers)
          if (!parsed) return previous
          if (!parsed.provider) {
            return { ...previous, llm:{ ...previous.llm, provider_id:'', model:parsed.model } }
          }
          const provider = parsed.provider
          return { ...previous, llm:{ ...previous.llm,
            provider_id:provider.id, protocol:provider.protocol, base_url:provider.base_url,
            path:provider.path || '', api_key_env:provider.api_key_env || '', model:parsed.model,
            timeout:Number(provider.timeout), temperature:Number(provider.temperature),
            context_tokens:Number(provider.context_tokens), max_output_tokens:Number(provider.max_output_tokens),
            reasoning_effort:previous.llm.provider_id === provider.id ? previous.llm.reasoning_effort : (provider.reasoning_effort || ''),
          } }
        })
        const chooseDeep = value => setForm(previous => {
          if (value === '__follow__') return { ...previous, deepChoice:'__follow__' }
          const parsed = dreamChoiceRead(value, previous.providers)
          if (!parsed) return previous
          const provider = parsed.provider
          const nextLlm = provider ? {
            ...previous.llm, provider_id:provider.id, protocol:provider.protocol, base_url:provider.base_url,
            path:provider.path || '', api_key_env:provider.api_key_env || '', model:parsed.model,
            timeout:Number(provider.timeout), temperature:Number(provider.temperature),
            context_tokens:Number(provider.context_tokens), max_output_tokens:Number(provider.max_output_tokens),
          } : { ...previous.deepLlm, provider_id:'', model:parsed.model }
          const previousProvider = dreamChoiceRead(previous.deepChoice, previous.providers)?.provider?.id || ''
          return { ...previous, deepChoice:value, deepLlm:nextLlm,
            deepEffort:previousProvider !== (provider?.id || '') ? (provider?.reasoning_effort || '') : (previous.deepEffort === '__follow__' ? '' : previous.deepEffort) }
        })
        const applyProviders = next => setForm(previous => {
          const providers = next.map(dreamProviderFromConfig)
          const current = previous.llm
          const selected = providers.find(item => item.id === current.provider_id)
          const deepParsed = previous.deepChoice === '__follow__' ? null : dreamChoiceRead(previous.deepChoice, previous.providers)
          const deepOrphaned = Boolean(deepParsed && deepParsed.provider && !providers.some(item => item.id === deepParsed.provider.id))
          const keepDeep = deepOrphaned ? { deepChoice:'__follow__', deepEffort:'__follow__' } : {}
          if (selected) {
            return { ...previous, ...keepDeep, providers, llm:{ ...current,
              protocol:selected.protocol, base_url:selected.base_url || current.base_url,
              path:selected.path || current.path, api_key_env:selected.api_key_env || current.api_key_env,
              model:current.model || (selected.models[0] || ''),
              timeout:Number(selected.timeout), temperature:Number(selected.temperature),
              context_tokens:Number(selected.context_tokens), max_output_tokens:Number(selected.max_output_tokens),
            } }
          }
          if (current.provider_id && !selected) {
            const first = providers[0]
            if (!first) return { ...previous, ...keepDeep, providers, llm:{ ...current, provider_id:'' } }
            const model = first.models[0] || current.model || ''
            return { ...previous, ...keepDeep, providers, llm:{ ...current,
              provider_id:first.id, protocol:first.protocol, base_url:first.base_url, path:first.path || '',
              api_key_env:first.api_key_env || '', model, reasoning_effort:first.reasoning_effort || '',
              timeout:Number(first.timeout), temperature:Number(first.temperature),
              context_tokens:Number(first.context_tokens), max_output_tokens:Number(first.max_output_tokens),
            } }
          }
          return { ...previous, ...keepDeep, providers }
        })
        const save = async event => {
          const node = event?.currentTarget
          setError('')
          const events = Number(form.events_threshold), idle = Number(form.idle_minutes), wait = Number(form.max_wait_hours)
          if (![events, idle, wait].every(Number.isFinite) || events < 1 || idle < 0 || wait < 0) {
            setError(t('请检查触发阈值、空闲分钟和最长等待。')); return
          }
          const changeFactor = Number(form.change_factor), decayStart = Number(form.count_decay_start), decayFactor = Number(form.count_decay_factor)
          if (!Number.isFinite(changeFactor) || changeFactor <= 0 || changeFactor > 1
            || !Number.isFinite(decayFactor) || decayFactor <= 0 || decayFactor > 1
            || !Number.isFinite(decayStart) || decayStart < 1) {
            setError(t('缩减倍率必须在 (0, 1] 之间，起算阈值须 ≥ 1。')); return
          }
          const providers = form.providers.map(dreamProviderFromConfig)
          for (const provider of providers) {
            if (!provider.name.trim() || !provider.base_url.trim()) { setError(t('端点名称和 Base URL 不能为空。')); return }
            if (!Number.isFinite(Number(provider.timeout)) || Number(provider.timeout) < 1 || !Number.isFinite(Number(provider.temperature))
              || Number(provider.temperature) < 0 || Number(provider.temperature) > 2 || Number(provider.context_tokens) < 512
              || Number(provider.max_output_tokens) < 64 || Number(provider.max_output_tokens) >= Number(provider.context_tokens)) {
              setError(t('请检查端点的超时、温度与 token 预算。')); return
            }
          }
          // 端点级参数（path/timeout/temperature/extra_body/token 预算）只在「管理模型与端点」维护；
          // 设置卡只提交任务级字段与模型/强度选择，连 providers 也不回写，避免覆盖端点配置。
          const taskFields = {
            reasoning_effort:form.llm.reasoning_effort === '__follow__' ? '' : form.llm.reasoning_effort,
            max_model_calls:Number(form.llm.max_model_calls), max_tool_calls:Number(form.llm.max_tool_calls),
          }
          if (!Number.isFinite(taskFields.max_model_calls) || !Number.isFinite(taskFields.max_tool_calls)
            || taskFields.max_model_calls < 1 || taskFields.max_tool_calls < 0) {
            setError(t('请填写有效的模型调用与工具调用上限。')); return
          }
          const llm = { ...taskFields, provider_id:form.llm.provider_id || '', model:form.llm.model || '' }
          if (!llm.provider_id) {
            llm.protocol = form.llm.protocol || 'openai-chat'
            llm.base_url = form.llm.base_url || ''
            llm.api_key_env = form.llm.api_key_env || ''
          }
          let deepPayload = null
          if (form.deepChoice !== '__follow__') {
            const parsed = dreamChoiceRead(form.deepChoice, providers)
            if (parsed) {
              const provider = parsed.provider
              const deepTask = {
                reasoning_effort:form.deepEffort === '__follow__' ? '' : form.deepEffort,
                max_model_calls:Number(form.deepLlm?.max_model_calls ?? form.llm.max_model_calls),
                max_tool_calls:Number(form.deepLlm?.max_tool_calls ?? form.llm.max_tool_calls),
              }
              if (provider) {
                deepPayload = { provider_id:provider.id, model:parsed.model, ...deepTask }
              } else {
                const legacy = dreamLlmNormalize({ ...form.deepLlm, provider_id:'', model:parsed.model }, [])
                deepPayload = { provider_id:'', protocol:legacy.protocol, base_url:legacy.base_url, model:parsed.model,
                  api_key_env:legacy.api_key_env || '', ...deepTask }
              }
            }
          } else if (form.deepEffort && form.deepEffort !== '__follow__') {
            deepPayload = { ...llm, reasoning_effort:form.deepEffort }
          }
          const dreaming = {
            enabled:Boolean(form.enabled), events_threshold:Math.max(1, Math.round(events)), idle_minutes:idle,
            max_wait_hours:wait, custom_prompt:form.custom_prompt,
            schedule_mode:form.schedule_mode, instant_mode:form.instant_mode,
            change_factor:changeFactor, count_decay_start:Math.max(1, Math.round(decayStart)), count_decay_factor:decayFactor,
            schedule_weekdays:form.schedule_weekdays, schedule_at:form.schedule_at || '03:30',
            schedule_include_dates:form.schedule_include_dates, schedule_exclude_dates:form.schedule_exclude_dates,
            deep_schedule_enabled:Boolean(form.deep_schedule_enabled),
            deep_schedule_weekdays:form.deep_schedule_weekdays, deep_schedule_at:form.deep_schedule_at || '04:00',
            deep_schedule_include_dates:form.deep_schedule_include_dates, deep_schedule_exclude_dates:form.deep_schedule_exclude_dates,
            llm, deep_llm:deepPayload,
          }
          actionState(node, 'busy')
          let ok = false
          setBusy(true)
          try { await api('config', { dreaming }); notify(t('已保存')); view.reload(); ok = true }
          catch (e) { setError(`${t('保存失败')}：${String(e.message || e)}`) }
          finally { setBusy(false); settleAction(node, ok, t('已保存')) }
        }
        const inputField = (key, label, value, change, attrs = {}) => h('label', { key, className:`ems-field${attrs.wide ? ' ems-field-wide' : ''}` },
          h('span', null, label),
          h('input', { className:'ems-input', type:attrs.type || 'text', value:value ?? '', disabled:busy,
            ...(attrs.min !== undefined ? { min:attrs.min } : {}), ...(attrs.max !== undefined ? { max:attrs.max } : {}),
            ...(attrs.step !== undefined ? { step:attrs.step } : {}), ...(attrs.placeholder ? { placeholder:attrs.placeholder } : {}),
            onChange:event => change(event.target.value) }))
        const selectField = (key, label, value, change, options, attrs = {}) => h('div', { key, className:'ems-field' },
          h('span', null, label),
          h(Select, { full:true, label, value, disabled:busy, options, onChange:change, attrs:attrs.attrs || {} }))
        const dreamGlide = useGlide()
        const buildDreamPayload = (sourceForm, overrideActiveValue, overrideDeepChoice) => {
          const providers = sourceForm.providers.map(dreamProviderFromConfig)
          const taskFields = {
            reasoning_effort:sourceForm.llm.reasoning_effort === '__follow__' ? '' : sourceForm.llm.reasoning_effort,
            max_model_calls:Number(sourceForm.llm.max_model_calls), max_tool_calls:Number(sourceForm.llm.max_tool_calls),
          }
          let llm = { ...taskFields, provider_id:sourceForm.llm.provider_id || '', model:sourceForm.llm.model || '' }
          if (overrideActiveValue !== undefined) {
            const parsed = dreamChoiceRead(overrideActiveValue, providers)
            if (parsed?.provider) {
              llm = { ...taskFields, provider_id:parsed.provider.id, model:parsed.model }
            } else if (parsed) {
              llm = { ...taskFields, provider_id:'', protocol:sourceForm.llm.protocol || 'openai-chat', base_url:sourceForm.llm.base_url || '', model:parsed.model, api_key_env:sourceForm.llm.api_key_env || '' }
            }
          } else if (!llm.provider_id) {
            llm.protocol = sourceForm.llm.protocol || 'openai-chat'
            llm.base_url = sourceForm.llm.base_url || ''
            llm.api_key_env = sourceForm.llm.api_key_env || ''
          }
          const deepChoice = overrideDeepChoice !== undefined ? overrideDeepChoice : sourceForm.deepChoice
          let deepPayload = null
          if (deepChoice !== '__follow__') {
            const parsed = dreamChoiceRead(deepChoice, providers)
            if (parsed) {
              const provider = parsed.provider
              const deepTask = {
                reasoning_effort:sourceForm.deepEffort === '__follow__' ? '' : sourceForm.deepEffort,
                max_model_calls:Number(sourceForm.deepLlm?.max_model_calls ?? sourceForm.llm.max_model_calls),
                max_tool_calls:Number(sourceForm.deepLlm?.max_tool_calls ?? sourceForm.llm.max_tool_calls),
              }
              if (provider) {
                deepPayload = { provider_id:provider.id, model:parsed.model, ...deepTask }
              } else {
                const legacy = dreamLlmNormalize({ ...sourceForm.deepLlm, provider_id:'', model:parsed.model }, [])
                deepPayload = { provider_id:'', protocol:legacy.protocol, base_url:legacy.base_url, model:parsed.model,
                  api_key_env:legacy.api_key_env || '', ...deepTask }
              }
            }
          } else if (sourceForm.deepEffort && sourceForm.deepEffort !== '__follow__') {
            deepPayload = { ...llm, reasoning_effort:sourceForm.deepEffort }
          }
          const events = Number(sourceForm.events_threshold), idle = Number(sourceForm.idle_minutes), wait = Number(sourceForm.max_wait_hours)
          return {
            enabled:Boolean(sourceForm.enabled), events_threshold:Math.max(1, Math.round(events)), idle_minutes:idle,
            max_wait_hours:wait, custom_prompt:sourceForm.custom_prompt,
            schedule_mode:sourceForm.schedule_mode, instant_mode:sourceForm.instant_mode,
            change_factor:Number(sourceForm.change_factor),
            count_decay_start:Math.max(1, Math.round(Number(sourceForm.count_decay_start) || 5)),
            count_decay_factor:Number(sourceForm.count_decay_factor),
            schedule_weekdays:sourceForm.schedule_weekdays, schedule_at:sourceForm.schedule_at || '03:30',
            schedule_include_dates:sourceForm.schedule_include_dates, schedule_exclude_dates:sourceForm.schedule_exclude_dates,
            deep_schedule_enabled:Boolean(sourceForm.deep_schedule_enabled),
            deep_schedule_weekdays:sourceForm.deep_schedule_weekdays, deep_schedule_at:sourceForm.deep_schedule_at || '04:00',
            deep_schedule_include_dates:sourceForm.deep_schedule_include_dates, deep_schedule_exclude_dates:sourceForm.deep_schedule_exclude_dates,
            llm, deep_llm:deepPayload,
          }
        }
        const quickSaveModels = async (nextActiveValue, nextDeepChoice) => {
          if (!form || busy || quickSaving.current) return
          setError('')
          const parsedActive = dreamChoiceRead(nextActiveValue, form.providers)
          const nextForm = {
            ...form,
            llm: parsedActive?.provider ? { ...form.llm, provider_id:parsedActive.provider.id, model:parsedActive.model } : form.llm,
            deepChoice: nextDeepChoice,
          }
          const dreaming = buildDreamPayload(form, nextActiveValue, nextDeepChoice)
          quickSaving.current = true
          setForm(nextForm)
          try { await api('config', { dreaming }); notify(t('已保存梦境模型配置')); view.reload() }
          catch (e) { setForm(form); setError(`${t('保存失败')}：${String(e.message || e)}`) }
          finally { quickSaving.current = false }
        }
        const providerMode = form && form.providers.length > 0
        const activeOptions = form ? dreamModelOptions(form.providers, form.llm.provider_id, form.llm.model, t) : []
        const activeValue = form ? (form.llm.provider_id ? `${form.llm.provider_id}::${form.llm.model}` : (form.llm.model ? `__legacy__::${form.llm.model}` : '')) : ''
        const deepOptions = form ? [{ value:'__follow__', label:t('沿用设置') }, ...dreamModelOptions(form.providers, form.deepChoice !== '__follow__' ? (dreamChoiceRead(form.deepChoice, form.providers)?.provider?.id || form.deepLlm?.provider_id || '') : '', form.deepChoice !== '__follow__' ? (dreamChoiceRead(form.deepChoice, form.providers)?.model || form.deepLlm?.model || '') : '', t)] : []
        const modelEntries = providerMode
          ? form.providers.flatMap(provider => (provider.models || []).map(model => {
              const value = `${provider.id}::${model}`
              return { value, provider, model, isRegular: value === activeValue, isDeep: form.deepChoice !== '__follow__' && value === form.deepChoice }
            }))
          : []
        const activeEntries = modelEntries.filter(entry => entry.isRegular || entry.isDeep).sort((a, b) => (a.isRegular ? -1 : 1) - (b.isRegular ? -1 : 1))
        const otherEntries = modelEntries.filter(entry => !entry.isRegular && !entry.isDeep)
        const activeEntry = activeEntries.find(entry => entry.isRegular) || null
        const renderDreamModelRow = (entry, active) => h('div', {
          key:entry.value,
          className:`ems-node-row${active ? '' : ' is-disabled'}`,
          'data-dream-model-row':entry.value,
          'data-active':String(active),
        },
          h('button', { type:'button', className:'ems-node-main', onClick:() => onOpenProviders?.(form?.providers || [], applyProviders) },
            h('span', { className:'ems-node-title' },
              statusDot(active && Boolean(form?.enabled)),
              h('strong', null, `${entry.provider.name} · ${entry.model}`),
              entry.isRegular ? h('span', { className:'ems-node-badge strong' }, t('常规')) : null,
              entry.isDeep ? h('span', { className:'ems-node-badge' }, t('深度')) : null),
            dim([entry.provider.protocol, entry.provider.base_url].filter(Boolean).join(' · '))),
          h('div', { className:'ems-node-slide' },
            !entry.isRegular ? button(t('设为常规'), {
              className:'ems-button strong', disabled:busy,
              onClick:event => { event.stopPropagation(); quickSaveModels(entry.value, form.deepChoice) },
            }) : null,
            button(t(entry.isDeep ? '取消深度' : '设为深度'), {
              className:'ems-button', disabled:busy,
              title:entry.isDeep ? t('取消独立深度模型，改回沿用常规模型') : undefined,
              onClick:event => { event.stopPropagation(); quickSaveModels(activeValue, entry.isDeep ? '__follow__' : entry.value) },
            })))
        const dreamActiveModel = providerMode
          ? (activeEntry ? `${activeEntry.provider.name} · ${activeEntry.model}` : (form?.llm?.model || ''))
          : (form?.llm?.model || '')
        const dreamOn = Boolean(form?.enabled && dreamActiveModel)
        return h(React.Fragment, null,
          h('section', { className:'ems-subcard ems-dream-settings-card', 'data-settings-section':'dreaming' },
            h('div', { className:'ems-subcard-head' },
              h('div', null,
                h('h3', null, t('梦境整理')),
                dim(t('管理定期整理的常规与深度模型'))),
              h('div', { className:'ems-subcard-head-right', 'data-provider-entry':'' },
                form ? statusPill(dreamOn, !form.enabled ? t('已停用') : dreamActiveModel ? t('已生效') : t('未选模型'), { value:dreamOn ? dreamActiveModel : undefined }) : null,
                form ? h('label', { className:'ems-check ems-toggle-pill', 'data-on':form.enabled || undefined },
                  h('input', { type:'checkbox', role:'switch', className:'ems-check-input ems-toggle-input', 'aria-label':t('梦境整理'), checked:form.enabled, disabled:busy, onChange:event => field('enabled', event.target.checked) }),
                  h('i', { className:'ems-toggle-track', 'aria-hidden':true }),
                  h('span', null, t(form.enabled ? '已开启' : '未开启'))) : null,
                form ? dim(`${form.providers.length} ${t('个端点')}`, { className:'ems-dim ems-provider-count' }) : null,
                button(t('管理模型与端点'), { className:'ems-button', 'data-provider-manage':'', disabled:busy || !form, onClick:() => onOpenProviders?.(form?.providers || [], applyProviders) }))),
            h(DreamNotice, { views:[view], t, retry:view.reload }),
            !form ? (view.error ? null : dim(t('载入中'))) : h(React.Fragment, null,
              providerMode ? h(React.Fragment, null,
                h('div', { className:'ems-node-stack', 'data-dream-model-list':'', style:{ marginBottom:10 }, ...dreamGlide.container },
                  dreamGlide.pill,
                  modelEntries.length ? h(React.Fragment, null,
                    ...activeEntries.map(entry => renderDreamModelRow(entry, true)),
                    otherEntries.length ? h(React.Fragment, null,
                      h('div', { className:'ems-node-divider' }, h('span', null, t('其他可用模型'))),
                      ...otherEntries.map(entry => renderDreamModelRow(entry, false))) : null)
                    : dim(t('尚未配置梦境整理模型，请点击右上角「管理模型与端点」添加。'))),
                h('div', { className:'ems-form-grid ems-dream-core' },
                  h(DreamEffortField, { label:t('思考强度'), value:form.llm.reasoning_effort, onChange:value => llmField('reasoning_effort', value), t, disabled:busy }),
                  h(DreamEffortField, { label:t('深度整理思考强度'), value:form.deepEffort, onChange:value => field('deepEffort', value), t, disabled:busy, allowFollow:true })))
                : h('div', { className:'ems-form-grid ems-dream-core' },
                  inputField('base_url', 'Base URL', form.llm.base_url, value => llmField('base_url', value), { type:'url', placeholder:'http://127.0.0.1:1234' }),
                  inputField('model', t('模型名'), form.llm.model, value => llmField('model', value)),
                  inputField('api_key_env', t('API Key 环境变量'), form.llm.api_key_env, value => llmField('api_key_env', value), { placeholder:'DREAMING_API_KEY' })),
              providerMode ? dim(t('密钥与连接参数在「管理模型与端点」中管理。'), { className:'ems-dim ems-form-note' }) : dim(t('只填写环境变量名，不保存密钥。'), { className:'ems-dim ems-form-note' }),
              h('div', { className:'ems-dream-sched-box', 'data-dream-schedule':'incremental' },
                h('div', { className:'ems-dream-sched-head' },
                  h('div', null,
                    h('strong', null, t('增量整理时间')),
                    dim(form.schedule_mode === 'instant' ? t('有教训时自动拉到最短间隔') : t('日历单日开关'))),
                  h(Segments, {
                    entries:[['instant', t('即时整理（不推荐）')], ['scheduled', t('定时整理')]],
                    value:form.schedule_mode,
                    change:value => field('schedule_mode', value),
                    label:t('增量整理时间'),
                  })),
                h('div', { key:form.schedule_mode, className:'ems-dream-panel-swap' },
                  form.schedule_mode === 'instant' ? h('div', { className:'ems-dream-sched-body' },
                    h('div', { className:'ems-dream-sched-subhead' },
                      h(Segments, {
                        entries:[['range', t('区间间隔')], ['fixed', t('固定间隔')]],
                        value:form.instant_mode,
                        change:value => field('instant_mode', value),
                        label:t('区间间隔'),
                      })),
                    h('div', { key:form.instant_mode, className:'ems-dream-panel-swap' },
                      form.instant_mode === 'fixed'
                        ? h('div', { className:'ems-form-grid' },
                            inputField('idle_minutes', t('固定间隔（分钟）'), form.idle_minutes, value => field('idle_minutes', value), { type:'number', min:0, step:1 }),
                            inputField('events_threshold', t('强制触发阈值（条）'), form.events_threshold, value => field('events_threshold', value), { type:'number', min:1, step:1 }))
                        : h(React.Fragment, null,
                            h('div', { className:'ems-form-grid' },
                              inputField('idle_minutes', t('最短间隔（分钟）'), form.idle_minutes, value => field('idle_minutes', value), { type:'number', min:0, step:1 }),
                              inputField('max_wait_hours', t('最长间隔（小时）'), form.max_wait_hours, value => field('max_wait_hours', value), { type:'number', min:0, step:0.5 }),
                              inputField('events_threshold', t('强制触发阈值（条）'), form.events_threshold, value => field('events_threshold', value), { type:'number', min:1, step:1 }),
                              inputField('change_factor', t('变更缩短倍率'), form.change_factor, value => field('change_factor', value), { type:'number', min:0.05, max:1, step:0.05 }),
                              inputField('count_decay_start', t('条数缩减起算阈值'), form.count_decay_start, value => field('count_decay_start', value), { type:'number', min:1, step:1 }),
                              inputField('count_decay_factor', t('每超 1 条缩减倍率'), form.count_decay_factor, value => field('count_decay_factor', value), { type:'number', min:0.05, max:1, step:0.05 })),
                            h('div', { className:'ems-dream-formula' },
                              h('span', { className:'ems-dim' }, `${t('当前规则预览')}：`),
                              h('code', null, `${t('例：教训')} ${dreamFormatWait(dreamComputeRangeWaitMin(form.idle_minutes, form.max_wait_hours, form.change_factor, form.count_decay_start, form.count_decay_factor, { hasLesson:true }), t)}`),
                              h('code', null, `${t('变更/决定')} ${dreamFormatWait(dreamComputeRangeWaitMin(form.idle_minutes, form.max_wait_hours, form.change_factor, form.count_decay_start, form.count_decay_factor, { hasChange:true, count:1 }), t)}`),
                              h('code', null, `10 ${t('条')} ${dreamFormatWait(dreamComputeRangeWaitMin(form.idle_minutes, form.max_wait_hours, form.change_factor, form.count_decay_start, form.count_decay_factor, { count:10 }), t)}`)))))
                  : h('div', { className:'ems-dream-sched-body' },
                      h('div', { className:'ems-dream-sched-row' },
                        h('div', { className:'ems-field' },
                          h('span', null, t('每周整理日')),
                          h(DreamWeekdayPicker, { value:form.schedule_weekdays, onChange:v => field('schedule_weekdays', v), t, disabled:busy })),
                        inputField('schedule_at', t('整理时间'), form.schedule_at, value => field('schedule_at', value), { type:'time' })),
                      h(DreamMiniCalendar, {
                        weekdays:form.schedule_weekdays,
                        includeDates:form.schedule_include_dates,
                        excludeDates:form.schedule_exclude_dates,
                        t, locale, disabled:busy,
                        onToggleDate:(dateStr, wd) => setForm(prev => {
                          const next = dreamToggleDate(dateStr, wd, prev.schedule_weekdays, prev.schedule_include_dates, prev.schedule_exclude_dates)
                          return { ...prev, schedule_include_dates:next.includeDates, schedule_exclude_dates:next.excludeDates }
                        }),
                        onClearOverrides:() => setForm(prev => ({ ...prev, schedule_include_dates:[], schedule_exclude_dates:[] })),
                      })))),
              h('div', { className:'ems-dream-sched-box', 'data-dream-schedule':'deep' },
                h('div', { className:'ems-dream-sched-head' },
                  h('div', null,
                    h('strong', null, t('深度整理时间')),
                    dim(t('日历单日开关'))),
                  h('label', { className:'ems-check ems-toggle-pill', 'data-on':form.deep_schedule_enabled || undefined },
                    h('input', { type:'checkbox', role:'switch', className:'ems-check-input ems-toggle-input', 'aria-label':t('自动深度整理'), checked:form.deep_schedule_enabled, disabled:busy, onChange:event => field('deep_schedule_enabled', event.target.checked) }),
                    h('i', { className:'ems-toggle-track', 'aria-hidden':true }),
                    h('span', null, t(form.deep_schedule_enabled ? '已开启' : '未开启')))),
                h('div', { className:'ems-dream-collapse', 'data-open':form.deep_schedule_enabled || undefined },
                  h('div', { className:'ems-dream-collapse-inner' },
                    h('div', { className:'ems-dream-sched-body' },
                      h('div', { className:'ems-dream-sched-row' },
                        h('div', { className:'ems-field' },
                          h('span', null, t('每周整理日')),
                          h(DreamWeekdayPicker, { value:form.deep_schedule_weekdays, onChange:v => field('deep_schedule_weekdays', v), t, disabled:busy })),
                        inputField('deep_schedule_at', t('整理时间'), form.deep_schedule_at, value => field('deep_schedule_at', value), { type:'time' })),
                      h(DreamMiniCalendar, {
                        weekdays:form.deep_schedule_weekdays,
                        includeDates:form.deep_schedule_include_dates,
                        excludeDates:form.deep_schedule_exclude_dates,
                        t, locale, disabled:busy,
                        onToggleDate:(dateStr, wd) => setForm(prev => {
                          const next = dreamToggleDate(dateStr, wd, prev.deep_schedule_weekdays, prev.deep_schedule_include_dates, prev.deep_schedule_exclude_dates)
                          return { ...prev, deep_schedule_include_dates:next.includeDates, deep_schedule_exclude_dates:next.excludeDates }
                        }),
                        onClearOverrides:() => setForm(prev => ({ ...prev, deep_schedule_include_dates:[], deep_schedule_exclude_dates:[] })),
                      }))))),
              h('details', { className:'ems-advanced ems-dream-advanced' },
                h('summary', null, t('高级选项')),
                h('div', { className:'ems-form-grid' },
                  providerMode ? h(React.Fragment, null,
                    selectField('provider_model', t('当前生效模型'), activeValue, chooseActive, activeOptions.length ? [{ value:'', label:t('请选择模型') }, ...activeOptions] : [{ value:'', label:t('请选择模型') }], { attrs:{ 'data-dream-model-select':'' } }),
                    selectField('deep_model', t('深度整理模型'), form.deepChoice, chooseDeep, deepOptions, { attrs:{ 'data-deep-model-select':'' } })) : null,
                  inputField('max_model_calls', t('每次模型调用上限'), form.llm.max_model_calls, value => llmField('max_model_calls', value), { type:'number', min:1, step:1 }),
                  inputField('max_tool_calls', t('每次工具调用上限'), form.llm.max_tool_calls, value => llmField('max_tool_calls', value), { type:'number', min:0, step:1 }),
                  h('label', { key:'custom_prompt', className:'ems-field ems-field-wide' },
                    h('span', null, t('自定义提示词')),
                    h('textarea', { className:'ems-input ems-textarea', rows:3, maxLength:8000, value:form.custom_prompt, disabled:busy, spellCheck:false, onChange:event => field('custom_prompt', event.target.value) })))),
              error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
              h('div', { className:'ems-form-actions' },
                button(t('保存'), { className:'ems-button strong', disabled:busy, onClick:save })))))
      }
      function DeepDreamDialog({ api, t, locale, notify, projects, config, close, done }) {
        const providers = Array.isArray(config?.providers) ? config.providers.map(dreamProviderFromConfig) : []
        const deepCfg = config?.deep_llm || null
        const initialModel = providers.length
          ? (deepCfg?.provider_id ? `${deepCfg.provider_id}::${deepCfg.model || ''}` : deepCfg?.model ? `__legacy__::${deepCfg.model}` : '__follow__')
          : (deepCfg?.model || '')
        const [form, setForm] = useState({ project:'*', mode:'all', after:'', before:'', prompt:'',
          model:initialModel, effort:deepCfg ? (deepCfg.reasoning_effort || '') : '__follow__' })
        const [estimate, setEstimate] = useState(null)
        const [error, setError] = useState('')
        const [unavailableApi, setUnavailableApi] = useState(false)
        const [busy, setBusy] = useState(false)
        const [estimating, setEstimating] = useState(false)
        const modelOverridden = providers.length ? form.model !== '__follow__' : Boolean(String(form.model || '').trim())
        const followEffort = providers.length ? form.model === '__follow__' : !String(form.model || '').trim()
        const showModelSelect = providers.length > 0
        const modelOptions = (() => {
          if (!showModelSelect) return []
          const list = [{ value:'__follow__', label:t('沿用设置') }, ...dreamModelOptions(providers,
            deepCfg?.provider_id || '', deepCfg?.model || '', t)]
          return list
        })()
        const setModel = value => setForm(previous => {
          const next = { ...previous, model:value }
          if (showModelSelect) {
            if (value === '__follow__') next.effort = previous.effort === '__follow__' ? '__follow__' : previous.effort
            else if (previous.effort === '__follow__') next.effort = ''
          } else {
            next.effort = String(value || '').trim() ? (previous.effort === '__follow__' ? '' : previous.effort) : '__follow__'
          }
          return next
        })
        const input = () => {
          const body = { project:form.project, mode:form.mode, allow_global_prefs:form.project === '*',
            cross_project_read:false, modify_current_project:true }
          if (form.mode === 'range') {
            const after = localTs(form.after); const before = localTs(form.before)
            if (after !== undefined) body.after_ts = after
            if (before !== undefined) body.before_ts = before
          }
          if (form.prompt.trim()) body.custom_prompt = form.prompt.trim()
          let model = ''
          if (showModelSelect) {
            if (form.model !== '__follow__') {
              const parsed = dreamChoiceRead(form.model, providers)
              if (parsed?.provider) body.provider_id = parsed.provider.id
              if (parsed?.model) model = parsed.model
            }
          } else if (String(form.model || '').trim()) model = String(form.model).trim()
          if (model) body.model = model
          if (form.effort && form.effort !== '__follow__') body.reasoning_effort = form.effort
          return body
        }
        const estimateBody = JSON.stringify(input())
        useEffect(() => {
          let live = true
          const timer = setTimeout(async () => {
            setEstimating(true); setError('')
            try {
              const result = await api('dream/estimate', JSON.parse(estimateBody))
              if (live) { setEstimate(result); setUnavailableApi(false) }
            } catch (e) {
              if (live) {
                setEstimate(null)
                setUnavailableApi(dreamUnavailable({ error:e, status:actionStatus(e) }))
                setError(dreamErrorText(e, t))
              }
            }
            finally { if (live) setEstimating(false) }
          }, 400)
          return () => { live = false; clearTimeout(timer) }
        }, [estimateBody, api])
        const field = (key, value) => setForm(previous => ({ ...previous, [key]:value }))
        const start = async () => {
          setBusy(true); setError('')
          try {
            const run = await api('dream/runs', input())
            notify(t('已开始深度整理')); done(run.id)
          } catch (e) { setError(dreamErrorText(e, t)) }
          finally { setBusy(false) }
        }
        const unavailable = (Boolean(estimate) && estimate.available === false) || unavailableApi
        return h(Dialog, { title:t('开始深度整理'), wide:true, closeLabel:t('关闭'), close, busy }, () =>
          h(React.Fragment, null,
            h('div', { className:'ems-form-grid ems-dream-fields' },
              h('div', { className:'ems-field' }, h('span', null, t('分析项目')),
                h(Select, { label:t('分析项目'), value:form.project, onChange:value => field('project', value), options:[
                  { value:'*', label:t('全部项目') }, ...projects.map(name => ({ value:name, label:name }))] })),
              h('div', { className:'ems-field' }, h('span', null, t('分析范围')),
                h(Select, { label:t('分析范围'), value:form.mode, onChange:value => field('mode', value), options:[
                  { value:'all', label:t('全部历史') },
                  { value:'since_last', label:t('最近成功之后'), disabled:estimate?.has_previous === false },
                  { value:'range', label:t('时间范围') }] })),
              form.mode === 'range' ? h('label', { className:'ems-field' }, h('span', null, t('开始时间')),
                h('input', { className:'ems-input', type:'datetime-local', value:form.after, onChange:event => field('after', event.target.value) })) : null,
              form.mode === 'range' ? h('label', { className:'ems-field' }, h('span', null, t('结束时间')),
                h('input', { className:'ems-input', type:'datetime-local', value:form.before, onChange:event => field('before', event.target.value) })) : null,
              showModelSelect
                ? h('div', { className:'ems-field' }, h('span', null, t('本次模型')),
                    h(Select, { full:true, label:t('本次模型'), value:form.model, options:modelOptions, disabled:busy, onChange:setModel, attrs:{ 'data-deep-model-select':'' } }))
                : h('label', { className:'ems-field' }, h('span', null, t('模型覆盖（可选）')),
                    h('input', { className:'ems-input', 'data-deep-model-input':'', type:'text', value:form.model,
                      placeholder:t('留空沿用当前模型'), onChange:event => setModel(event.target.value) })),
              h(DreamEffortField, { label:t('思考强度'), value:followEffort ? (form.effort || '__follow__') : (form.effort === '__follow__' ? '' : form.effort),
                onChange:value => field('effort', value), t, allowFollow:followEffort }),
              h('label', { className:'ems-field ems-field-wide' }, h('span', null, t('关注方向（可选）')),
                h('textarea', { className:'ems-input ems-textarea', rows:3, maxLength:8000, value:form.prompt,
                  placeholder:t('可选：补充本次整理的重点（最多 8000 字）'), onChange:event => field('prompt', event.target.value), spellCheck:false }))),
            error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
            h('div', { className:'ems-dream-estimate', 'data-dream-estimate':'' },
              h('span', { className:'ems-field-label' }, t('预算预估')),
              dim(estimating ? t('估算中') : estimate ? `${t('预计读取事件')} ${number(estimate.events_count || 0, locale)} · ${t('预计批次')} ${number(estimate.estimated_batches || 0, locale)} · ${t('模型调用')} ${number(estimate.estimated_model_calls || 0, locale)} · ${t('工具调用预算')} ${number(estimate.max_tool_calls || 0, locale)} · ${t('预计 token')} ${number(estimate.estimated_input_tokens || 0, locale)}` : t('载入中')),
              estimate?.error ? dim(estimate.error, { className:'ems-dim' }) : null,
              estimate && estimate.no_previous ? dim(t('不允许（无历史成功运行）'), { className:'ems-dim' }) : null),
            h('div', { className:'ems-edit-actions' },
              button(t('取消'), { disabled:busy, onClick:close }),
              button(t('开始运行'), { className:'ems-button strong', disabled:busy || unavailable || estimating, onClick:start }))))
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
        return h(Card, { title:t('实时日志'), className:'ems-terminal' },
          h(ErrorLine, { view, t }),
          h('div', { className:'ems-terminal-tools' }, h('div', { className:'ems-chips', role:'group', 'aria-label':t('日志级别') }, ['',...LOG_LEVELS].map(name => button(name || t('全部'), { key:name, 'aria-pressed':level === name, onClick:() => setLevel(name) }))),
            h('input', { className:'ems-input', type:'search', value:query, onChange:e => setQuery(e.target.value), placeholder:t('搜索日志'), 'aria-label':t('搜索日志') }),
            button(t('跟随最新'), { 'aria-pressed':follow, onClick:() => setFollow(!follow) }), button(t('刷新'), { onClick:view.reload })),
          h('div', { className:'ems-terminal-screen', ref:area, tabIndex:0, 'aria-label':t('实时日志') }, filtered.length ? filtered.map((row, index) => h('div', { key:`${row.ts}:${index}`, 'data-level':row.level },
            h('time', null, guardDate(row.ts, locale)), h('b', null, row.level), h('span', null, `${row.name || ''}  ${row.message || ''}`)))
            : dim(t(!view.data && !view.error ? '载入中' : logs.length ? '没有匹配的日志' : '暂无日志'))))
      }
      const RECALL_PRESETS_UI = {
        eco: { budget_tokens:700, min_score:0.60, top1_margin:0.05, top_k:20, max_items:12 },
        normal: { budget_tokens:1200, min_score:0.45, top1_margin:0.08, top_k:40, max_items:24 },
        effort: { budget_tokens:2000, min_score:0.0, top1_margin:0.0, top_k:200, max_items:200 },
      }
      const RECALL_FIELDS = [
        ['budget_tokens', '召回预算', '估算 token', 100, 1, 'int', 700],
        ['min_score', '最低相似度', '0–1', 0, 0.01, 'float', 0.60],
        ['top1_margin', 'Top-1 容差', '0–1', 0, 0.01, 'float', 0.05],
        ['top_k', '候选上限', '条', 1, 1, 'int', 20],
        ['max_items', '最大条数', '条', 1, 1, 'int', 12],
      ]
      const detectRecallPreset = vals => {
        for (const [name, p] of Object.entries(RECALL_PRESETS_UI)) {
          if (Number(vals.budget_tokens) === p.budget_tokens
              && Math.abs(Number(vals.min_score) - p.min_score) < 1e-6
              && Math.abs(Number(vals.top1_margin) - p.top1_margin) < 1e-6
              && Number(vals.top_k) === p.top_k
              && Number(vals.max_items) === p.max_items) return name
        }
        return 'custom'
      }
      function RecallStrategyCard({ api, t, version, notify, onSaved }) {
        const config = useResource(api, 'config', version)
        const recall = config.data?.effective?.recall || {}
        const [edits, setEdits] = useState({})
        const [customOpen, setCustomOpen] = useState(false)
        const [error, setError] = useState('')
        const [busy, setBusy] = useState(false)
        const value = (key, fallback) => key in edits ? edits[key] : (recall[key] ?? fallback)
        const currentVals = {}
        for (const [key, , , , , , fallback] of RECALL_FIELDS) currentVals[key] = value(key, fallback)
        const detected = detectRecallPreset(currentVals)
        const activePreset = customOpen ? 'custom' : detected
        const dirty = Object.keys(edits).length > 0
        const writable = config.data && config.data.writable !== false
        const applyPreset = async mode => {
          if (mode === 'custom') { setCustomOpen(true); return }
          if (busy || !writable || !RECALL_PRESETS_UI[mode]) return
          setCustomOpen(false)
          setError('')
          setBusy(true)
          try {
            await api('config', { recall: { ...RECALL_PRESETS_UI[mode] } })
            setEdits({})
            config.reload()
            if (onSaved) onSaved()
            notify(t('召回策略已更新'))
          } catch (err) {
            setError(`${t('保存失败')}：${String(err.message || err)}`)
            notify(String(err.message || err), 'err')
          } finally { setBusy(false) }
        }
        const save = async event => {
          const node = event?.currentTarget
          setError('')
          const patch = {}
          for (const [key, , , min, , kind, fallback] of RECALL_FIELDS) {
            const raw = String(value(key, fallback)).trim()
            const num = Number(raw)
            if (kind === 'int') {
              if (!raw || !Number.isInteger(num) || num < min) {
                setError(t(key === 'budget_tokens' ? '预算必须是 ≥100 的整数。' : '候选上限与最大条数必须是 ≥1 的整数。'))
                return
              }
            } else if (!raw || !Number.isFinite(num) || num < 0 || num > 1) {
              setError(t('最低相似度与 Top-1 容差必须在 0 到 1 之间。'))
              return
            }
            const prev = Number(recall[key] ?? fallback)
            if (Math.abs(num - prev) > 1e-9) patch[key] = num
          }
          if (!Object.keys(patch).length) { setEdits({}); return }
          actionState(node, 'busy')
          let ok = false
          setBusy(true)
          try {
            await api('config', { recall: patch })
            setEdits({})
            setCustomOpen(false)
            config.reload()
            if (onSaved) onSaved()
            notify(t('已保存'))
            ok = true
          } catch (err) {
            setError(`${t('保存失败')}：${String(err.message || err)}`)
          } finally { setBusy(false); settleAction(node, ok, t('已保存')) }
        }
        return h(Card, { title:t('召回策略'), nth:1, className:'ems-recall-strategy ems-full',
          action:h('div', { className:'ems-chips' }, dim(dirty ? t('有未保存的策略改动') : `${t('当前档位')}: ${activePreset === 'custom' ? t('自定义') : activePreset}`)) },
          h(ErrorLine, { view:config, t }),
          dim(t('按需切换省流/标准/全力召回档位，或直接修改参数进入自定义模式。')),
          h('div', { style:{ margin:'10px 0 12px' } },
            h(Segments, {
              entries:[['eco', `Eco · ${t('省流')}`], ['normal', `Normal · ${t('标准')}`], ['effort', `Effort · ${t('全力')}`], ['custom', t('自定义')]],
              value:activePreset,
              change:applyPreset,
              label:t('召回策略'),
            })),
          h('div', { className:'ems-budget-grid' }, RECALL_FIELDS.map(([key, label, unit, min, step, kind, fallback]) => h('label', { key, className:'ems-field ems-budget-field' },
            h('span', null, t(label)),
            h('input', {
              className:'ems-input', type:'number', min, max:kind === 'float' ? 1 : undefined, step,
              inputMode:kind === 'int' ? 'numeric' : 'decimal',
              'data-recall-field':key,
              value:value(key, fallback),
              disabled:busy,
              onChange:e => { setCustomOpen(false); setEdits(prev => ({ ...prev, [key]:e.target.value })) },
              onInput:e => { setCustomOpen(false); setEdits(prev => ({ ...prev, [key]:e.target.value })) },
            }),
            dim(`${t(unit)}${recall[key] === undefined ? ` · ${t('默认值')}` : ''}`)))),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('保存召回策略'), { className:'ems-button strong', disabled:busy || !dirty || !writable, onClick:save })))
      }
      const BUDGETS = [
        ['user_preferences_chars', '常驻偏好字符上限', '字符', 1, 3000],
        ['budget_tokens', '召回预算', '估算 token', 100, 700],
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
        const save = async event => {
          const node = event?.currentTarget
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
          actionState(node, 'busy')
          let ok = false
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
            ok = true
          } catch (error) { setError(`${t('保存失败')}：${String(error.message || error)}`) }
          finally { setBusy(false); settleAction(node, ok, t('已保存')) }
        }
        return h(Card, { title:t('记忆预算'), nth:2, className:'ems-budget ems-full',
          action:h('div', { className:'ems-chips' }, dim(dirty ? t('有未保存的预算改动') : t('预算与生效值一致'))) },
          h(ErrorLine, { view:config, t }),
          dim(t('只保存修改过的预算。')),
          h('div', { className:'ems-budget-grid' }, BUDGETS.map(([key, label, unit, min, fallback]) => h('label', { key, className:'ems-field ems-budget-field' },
            h('span', null, t(label)),
            h('input', { className:'ems-input', type:'number', min, step:1, inputMode:'numeric', 'data-budget':key, value:value(key, fallback), disabled:busy,
              onChange:e => setEdits(previous => ({ ...previous, [key]:e.target.value })),
              onInput:e => setEdits(previous => ({ ...previous, [key]:e.target.value })) }),
            dim(`${t(unit)}${recall[key] === undefined ? ` · ${t('默认值')}` : ''}`)))),
          error ? h('div', { className:'ems-error', role:'alert' }, error) : null,
          h('div', { className:'ems-edit-actions' },
            button(t('保存预算'), { className:'ems-button strong', disabled:busy || !dirty || !config.data || config.data.writable === false, onClick:save })))
      }
      function SettingsSpace({ api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, openFirst, requestView, focusDreaming, focusSchedule, mode, setTheme, openGuide, onUiLanguageChange }) {
        const [sub, setSub] = useState(focusSchedule ? 'schedule' : 'models')
        const [modelTab, setModelTab] = useState('embed')
        const [drawer, setDrawer] = useState(openFirst || null)
        useEffect(() => {
          if (!requestView) return
          setSub(requestView.id === 'schedule' ? 'schedule' : 'models')
          if (requestView.id === 'models') setModelTab('embed')
          else if (requestView.id === 'backends' || String(requestView.id || '').startsWith('pack:')) setModelTab('decision')
          setDrawer(requestView.id ? requestView : null)
        }, [requestView])
        useEffect(() => { if (focusDreaming) { setSub('models'); setModelTab('dreaming') } }, [focusDreaming])
        useEffect(() => { if (!focusSchedule) return; setSub('schedule'); setDrawer(null) }, [focusSchedule])
        return h('div', { className:`ems-engine ems-settings${sub === 'logs' ? ' logs' : ''}` },
          h('div', { className:'ems-settings-bar' },
            h('div', { className:'ems-settings-tools' },
              button(t('指南'), { className:'ems-button ems-guide-button', 'data-ems-onboarding-open':true, onClick:openGuide })),
            h('div', { className:'ems-engine-switch' }, h(Segments, {
              entries:[['models',t('模型与后端')],['schedule',t('调度与策略')],['maintenance',t('维护与重建')],['appearance',t('通用与外观')],['logs',t('实时日志')]],
              value:sub, change:setSub, label:t('设置') }))),
          sub === 'logs' ? h(Logs, { api, locale, t })
            : h(SettingsControls, { api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, drawer, setDrawer, focusDreaming, sub, modelTab, setModelTab, mode, setTheme, onUiLanguageChange }))
      }
      function SettingsControls({ api, status, health, t, locale, notify, version, renderControl, queue, queuePending, queued, drawer, setDrawer, focusDreaming, sub, modelTab, setModelTab, mode, setTheme, onUiLanguageChange }) {
        const stats = useResource(api, 'stats', version, 5000)
        const hardware = useResource(api, 'models', version)
        const cfg = useResource(api, 'config', version)
        const [busy, setBusy] = useState(false)
        const [pauseLocal, setPauseLocal] = useState(null)
        const [actionError, setActionError] = useState('')
        const [providerDialog, setProviderDialog] = useState(null)
        const [clearConfirm, setClearConfirm] = useState(false)
        const [reembedConfirm, setReembedConfirm] = useState(false)
        const [cfgTick, setCfgTick] = useState(0)
        const [chainLocal, setChainLocal] = useState(null)
        const [dragName, setDragName] = useState(null)
        const [dragOver, setDragOver] = useState(null)
        const dreamRef = useRef(null)
        const nodeGlide = useGlide()
        const fmtGb = bytes => bytes ? `${(Number(bytes) / 1e9).toFixed(2)} GB` : ''
        const fmtMb = bytes => `${(Number(bytes || 0) / 1_000_000).toFixed(1)} MB`
        const [job, setJob] = useState(null)
        const [mirrorId, setMirrorId] = useState('official')
        const [customMirror, setCustomMirror] = useState('')
        const [instName, setInstName] = useState('lev')
        const [instRepo, setInstRepo] = useState('ggml-org/lev-GGUF')
        const [instQuant, setInstQuant] = useState('Q4_K_M')
        const [instLlamaUrl, setInstLlamaUrl] = useState('')
        const [instAutoActivate, setInstAutoActivate] = useState(true)
        const [instSkipLlama, setInstSkipLlama] = useState(false)
        const [instForce, setInstForce] = useState(false)
        const instSeeded = useRef(false)
        const chainSaving = useRef(false)
        const jobRunning = job?.state === 'running'
        const lastJobState = useRef('')
        const pollFailures = useRef(0)
        const [pollTick, setPollTick] = useState(0)
        const presets = hardware.data?.presets
        const canQuickSetup = Boolean(presets?.embedding)
        const mirrorPresets = Array.isArray(presets?.mirrors) && presets.mirrors.length ? presets.mirrors : [
          { id:'official', label:'Hugging Face（官方）', endpoint:'' },
          { id:'hf-mirror', label:'国内镜像（hf-mirror.com）', endpoint:'https://hf-mirror.com' },
        ]
        const mirrorOptions = [
          ...mirrorPresets.map(m => ({ value:m.id, label:t(m.label || m.id) })),
          { value:'__custom__', label:t('自定义地址') },
        ]
        const activeMirrorId = mirrorOptions.some(opt => opt.value === mirrorId) ? mirrorId : mirrorOptions[0].value
        const mirrorEndpoint = activeMirrorId === '__custom__'
          ? customMirror.trim()
          : (mirrorPresets.find(m => m.id === activeMirrorId)?.endpoint || '')
        useEffect(() => {
          if (instSeeded.current || !Array.isArray(presets?.decision) || !presets.decision.length) return
          const first = presets.decision.find(item => item?.name === 'lev') || presets.decision[0]
          if (first) {
            instSeeded.current = true
            if (first.repo) setInstRepo(first.repo)
            if (first.quant) setInstQuant(first.quant)
          }
        }, [presets])
        useEffect(() => {
          let live = true
          api('job').then(data => {
            if (!live || !data?.job) return
            lastJobState.current = data.job.state || ''
            setJob(data.job)
          }).catch(() => {})
          return () => { live = false }
        }, [api, version])
        useEffect(() => {
          if (!jobRunning) return undefined
          let live = true
          const delay = pollFailures.current > 0 ? Math.min(1000 * 2 ** pollFailures.current, 8000) : 1000
          const timer = setTimeout(async () => {
            try {
              const data = await api('job')
              if (!live || !data?.job) return
              pollFailures.current = 0
              const next = data.job
              const prev = lastJobState.current
              lastJobState.current = next.state || ''
              setJob(next)
              if (prev === 'running' && next.state !== 'running') {
                if (next.state === 'done') notify(t('安装完成'))
                else if (next.state === 'error') notify(`${t('安装失败')}：${next.error || ''}`, 'err')
                hardware.reload(); cfg.reload(); stats.reload()
              }
            } catch {
              if (!live) return
              pollFailures.current += 1
              if (pollFailures.current >= 5) {
                pollFailures.current = 0
                setJob(prev => prev ? { ...prev, state:'idle' } : null)
              } else {
                setPollTick(n => n + 1)
              }
            }
          }, delay)
          return () => { live = false; clearTimeout(timer) }
        }, [api, job, jobRunning, pollTick])
        const startInstall = async (body, notice) => {
          if (activeMirrorId === '__custom__' && !mirrorEndpoint) {
            setActionError(t('请输入自定义镜像 URL'))
            notify(t('请输入自定义镜像 URL'), 'err')
            return
          }
          setBusy(true); setActionError('')
          try {
            const accepted = await api('install', body)
            pollFailures.current = 0
            lastJobState.current = 'running'
            notify(t(notice || '安装任务已开始'))
            if (accepted?.job) setJob(accepted.job)
            else {
              const data = await api('job')
              if (data?.job) setJob(data.job)
            }
          } catch (error) {
            const msg = String(error.message || error)
            setActionError(msg)
            notify(msg, 'err')
          } finally {
            setBusy(false)
          }
        }
        const installEmbedding = () => {
          if (!canQuickSetup || localEmbedReady) return
          const body = { mode:'embedding_only', auto_activate:false }
          if (mirrorEndpoint) body.endpoint = mirrorEndpoint
          return startInstall(body, '已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）')
        }
        const installDecision = () => {
          if (!canQuickSetup) return
          const body = { mode:'decision', auto_activate:true }
          if (mirrorEndpoint) body.endpoint = mirrorEndpoint
          if (instLlamaUrl.trim()) body.llama_url = instLlamaUrl.trim()
          return startInstall(body, '已开始安装本地判别模型')
        }
        const installRuntime = () => {
          const body = { mode:'runtime_only', runtime_only:true }
          if (mirrorEndpoint) body.endpoint = mirrorEndpoint
          if (instLlamaUrl.trim()) body.llama_url = instLlamaUrl.trim()
          return startInstall(body, '开始下载 llama.cpp')
        }
        const installCustomDecision = () => {
          const body = {
            mode:'decision',
            name:instName.trim() || 'lev',
            repo:instRepo.trim(),
            quant:instQuant.trim(),
            skip_llama:instSkipLlama,
            auto_activate:instAutoActivate,
            force:instForce,
          }
          if (mirrorEndpoint) body.endpoint = mirrorEndpoint
          if (instLlamaUrl.trim()) body.llama_url = instLlamaUrl.trim()
          return startInstall(body, '安装任务已开始')
        }
        const renderMirrorControls = () => h('div', { className:'ems-form-grid', style:{ marginTop:'8px' } },
          h('div', { className:'ems-field' },
            h('span', null, t('下载源')),
            h(Select, { label:t('下载源'), value:activeMirrorId, onChange:setMirrorId, options:mirrorOptions })),
          activeMirrorId === '__custom__' ? h('label', { className:'ems-field' },
            h('span', null, t('自定义镜像地址')),
            h('input', { className:'ems-input', placeholder:'https://hf-mirror.com', value:customMirror, onChange:e => setCustomMirror(e.target.value) })) : null)
        const renderJobProgress = key => {
          if (!job || (job.state === 'idle' && !job.phase && !(job.steps_total > 0))) return null
          const jobLabel = t({ idle:'空闲', running:'进行中', done:'完成', error:'失败' }[job.state] || job.state)
          const phase = (job.state === 'running' || job.state === 'error') ? job.phase : ''
          const phaseLabel = phase ? t({ embedding:'语义搜索模型', 'llama.cpp':'本地模型运行程序', decision:'本地整理模型' }[phase] || phase) : ''
          const pct = job.total
            ? Math.min(100, Math.round((Number(job.done || 0) / Number(job.total)) * 100))
            : job.state === 'done' ? 100
            : job.state === 'running' && job.steps_total > 0 && job.step
              ? Math.min(95, Math.round(((job.step - 1) / job.steps_total) * 100))
              : 0
          const stepText = job.steps_total > 0 ? `${t('步骤')} ${job.step || 1}/${job.steps_total}` : ''
          const fileLabel = job.label && job.label !== job.phase ? job.label : ''
          return h('div', { className:'ems-install-progress', 'data-job-progress':key },
            h('div', { className:'ems-inline-actions' },
              stepText ? h('span', { className:'ems-node-badge strong' }, stepText) : null,
              dim(`${jobLabel}${phaseLabel ? ` · ${phaseLabel}` : ''}${job.error ? ` · ${job.error}` : ''}`),
              fileLabel ? h('code', { className:'ems-node-badge' }, fileLabel) : null,
              dim(job.total ? `${fmtMb(job.done)} / ${fmtMb(job.total)} (${pct}%)` : (job.done ? fmtMb(job.done) : (job.elapsed ? `${job.elapsed}s` : '')))),
            h('div', { className:'ems-install-bar', role:'progressbar', 'aria-valuemin':0, 'aria-valuemax':100, 'aria-valuenow':pct },
              h('i', { style:{ width:`${pct}%` } })))
        }
        const packs = status?.backends || []
        const runs = status?.runs || []
        const live = status?.live, schedule = status?.schedule
        const lifecycle = status?.lifecycle || health?.lifecycle
        const lifecycleLabel = formatLifecycle(lifecycle, locale === 'en')
        const last = [...runs].reverse().find(run => run.backend)
        const active = live?.backend || last?.backend
        const failures = stats.data?.failures
        const paused = pauseLocal ?? Boolean(status?.paused)
        const modelCount = (hardware.data?.models || []).length
        const embedReady = Boolean(hardware.data?.embedding?.ready)
        const isOpenAiEmbed = hardware.data?.embedding?.backend === 'openai'
        const localEmbedReady = !isOpenAiEmbed && embedReady
        const embedConfigured = Boolean(embedReady || hardware.data?.embedding?.model)
        const serverChain = Array.isArray(cfg.data?.effective?.decision?.backends)
          ? cfg.data.effective.decision.backends
          : packs.filter(pack => pack.in_chain).map(pack => pack.name)
        const activeChain = chainLocal ?? serverChain
        const enabledPacks = activeChain.map(name => packs.find(pack => pack.name === name)).filter(Boolean)
        const disabledPacks = packs.filter(pack => !activeChain.includes(pack.name)).sort((a, b) => a.name.localeCompare(b.name))
        const decisionConfigured = Boolean(active || activeChain.length || cfg.data?.effective?.decision?.url)
        const dreamCfg = cfg.data?.effective?.dreaming
        const dreamConfigured = Boolean(dreamCfg && (
          (Array.isArray(dreamCfg.providers) && dreamCfg.providers.some(p => p?.id === dreamCfg.active_provider_id && String(p.base_url || '').trim()) && String(dreamCfg.active_model || dreamCfg.llm?.model || '').trim())
          || (String(dreamCfg.llm?.base_url || '').trim() && String(dreamCfg.llm?.model || '').trim())
        ))
        useEffect(() => { setPauseLocal(null) }, [status?.paused])
        useEffect(() => { setChainLocal(null) }, [cfg.data, version])
        useEffect(() => {
          if (!focusDreaming) return undefined
          const timer = setTimeout(() => {
            const node = dreamRef.current
            node?.scrollIntoView?.({ block:'center', behavior:'smooth' })
            node?.setAttribute('data-focused', '')
            node?.querySelector('input, button, textarea, select')?.focus?.({ preventScroll:true })
          }, 80)
          return () => clearTimeout(timer)
        }, [focusDreaming])
        const act = async (name, text, payload = {}) => {
          setBusy(true); setActionError('')
          try { await api(name, payload); notify(t(text)); stats.reload() }
          catch (error) { setActionError(String(error.message || error)) }
          finally { setBusy(false) }
        }
        const togglePause = async () => {
          const next = !paused
          setBusy(true); setActionError('')
          try {
            const result = await api('pause', { paused:next })
            setPauseLocal(Boolean(result?.paused ?? next))
            notify(t(next ? '自动调度已暂停' : '自动调度已恢复'))
            stats.reload()
          } catch (error) { setActionError(String(error.message || error)) }
          finally { setBusy(false) }
        }
        const runNow = async () => {
          setBusy(true); setActionError('')
          try {
            await api('run-once', {})
            notify(t('已触发立即处理'))
            stats.reload()
          } catch (error) { setActionError(`${t('立即处理失败')}：${String(error.message || error)}`) }
          finally { setBusy(false) }
        }
        const saveChain = async (nextChain, message = '已保存链路顺序') => {
          if (busy || chainSaving.current) return
          setChainLocal(nextChain)
          chainSaving.current = true; setActionError('')
          try {
            await api('config', { decision: { backends: nextChain } })
            notify(t(message))
            cfg.reload(); stats.reload()
          } catch (error) {
            setChainLocal(null)
            setActionError(String(error.message || error))
          } finally {
            chainSaving.current = false
          }
        }
        const movePack = (fromName, toName) => {
          if (!fromName || !toName || fromName === toName) return
          const current = enabledPacks.map(pack => pack.name)
          const fromIdx = current.indexOf(fromName)
          const toIdx = current.indexOf(toName)
          if (fromIdx < 0 || toIdx < 0) return
          const next = current.slice()
          const [moved] = next.splice(fromIdx, 1)
          next.splice(toIdx, 0, moved)
          saveChain(next, '已保存链路顺序')
        }
        const brick = (id, type, title, desc, on, extra = {}) => h('button', { key:id, type:'button', className:'ems-tile ems-brick', 'data-on':on || undefined, onClick:() => setDrawer({ id, title, ...extra }), ...rimHandlers },
          Rim(), h('small', null, type, statusDot(on)), h('strong', null, title), dim(desc))
        const renderPackRow = (pack, idx, enabled) => {
          const running = pack.name === live?.backend || pack.running === true
          const isCurrent = enabled && (running || pack.name === active)
          const desc = [pack.protocol, pack.model].filter(Boolean).join(' · ') || pack.kind
          const cls = `ems-node-row${enabled ? '' : ' is-disabled'}${dragName === pack.name ? ' dragging' : ''}${dragOver === pack.name ? ' drag-over' : ''}`
          return h('div', {
            key:pack.name,
            className:cls,
            'data-pack-row':pack.name,
            'data-enabled':String(enabled),
            draggable:enabled && enabledPacks.length > 1 && !busy,
            onDragStart:enabled ? event => {
              setDragName(pack.name)
              try { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', pack.name) } catch {}
            } : undefined,
            onDragOver:enabled ? event => {
              if (!dragName || dragName === pack.name) return
              event.preventDefault()
              if (dragOver !== pack.name) setDragOver(pack.name)
            } : undefined,
            onDragLeave:enabled ? event => { if (event.currentTarget.contains(event.relatedTarget)) return; if (dragOver === pack.name) setDragOver(null) } : undefined,
            onDrop:enabled ? event => {
              event.preventDefault()
              const source = dragName || (() => { try { return event.dataTransfer.getData('text/plain') } catch { return '' } })()
              setDragName(null); setDragOver(null)
              movePack(source, pack.name)
            } : undefined,
            onDragEnd:enabled ? () => { setDragName(null); setDragOver(null) } : undefined,
          },
            enabled ? h('span', { className:'ems-drag-handle', 'aria-hidden':true }, '⋮⋮') : null,
            h('span', { className:`ems-node-rank${enabled ? '' : ' muted'}` }, enabled ? String(idx + 1) : '—'),
            h('button', { type:'button', className:'ems-node-main', onClick:() => setDrawer({ id:`pack:${pack.name}`, title:pack.name, pack }) },
              h('span', { className:'ems-node-title' },
                statusDot(isCurrent, running),
                h('strong', null, pack.name),
                isCurrent ? h('span', { className:'ems-node-badge strong' }, t(running ? '运行中' : '生效')) : null),
              dim(desc)),
            h('div', { className:'ems-node-slide' },
              button(t(enabled ? '禁用' : '启用'), {
                className:`ems-button ems-node-toggle${enabled ? '' : ' strong'}`,
                'data-toggle-pack':pack.name,
                disabled:busy,
                onClick:event => {
                  event.stopPropagation()
                  const next = enabled
                    ? activeChain.filter(name => name !== pack.name)
                    : [...activeChain.filter(name => name !== pack.name), pack.name]
                  saveChain(next, '已保存链路顺序')
                },
              })))
        }
        const decPreset = (() => {
          const dec = presets?.decision
          if (Array.isArray(dec) && dec.length) return dec.find(item => item?.name === 'lev') || dec[0]
          if (dec && typeof dec === 'object') return dec.lev || Object.values(dec)[0] || null
          return null
        })()
        const decModelLabel = `${decPreset?.label || 'Lev'} (${decPreset?.quant || 'Q4_K_M'})`
        const decModelSize = decPreset?.size || (locale === 'en' ? '~3.03 GB' : '约 3.03 GB')
        const decInstallBtnText = t('一键安装 {model} 判别模型').replace('{model}', decModelLabel)
        const decInstallNote = t('自动按硬件安装 llama.cpp 与 {model}（{size}），装完加入判边链路。').replace('{model}', decModelLabel).replace('{size}', decModelSize)
        const embInfo = hardware.data?.embedding || {}
        const llamaInfo = hardware.data?.llama || {}
        const localModels = Array.isArray(hardware.data?.models) ? hardware.data.models : []
        const embedTitle = embInfo.backend === 'openai' && embInfo.model
          ? embInfo.model
          : 'Qwen3-0.6B Embedding (ONNX int8)'
        const modelsCard = h(Card, { title:t('模型与后端'), nth:0, className:'ems-models ems-hardware ems-full', tour:'models-runtime',
          action:h('div', { className:'ems-models-switch' }, h(Segments, {
            entries:[['embed',t('Embedding')],['decision',t('关系判边')],['dreaming',t('梦境整理')]],
            value:modelTab, change:setModelTab, label:t('模型与后端') })) },
          h(ErrorLine, { view:hardware, t }),
          actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
          modelTab === 'embed' ? h('section', { className:`ems-subcard ems-embed-card${!embedConfigured ? ' ems-module-unconfigured' : ''}`, 'data-model-section':'embed', 'data-unconfigured':!embedConfigured || undefined },
            h('div', { className:'ems-subcard-head' },
              h('div', null,
                h('h3', null, 'Embedding'),
                dim(t('本地语义搜索模型，用于向量召回'))),
              h('div', { className:'ems-subcard-head-right' },
                statusPill(embedReady, t(embedReady ? '已就绪' : '未就绪'), { value:embInfo.backend === 'openai' ? (embInfo.model || 'OpenAI') : 'Qwen3-0.6B' }))),
            h('div', { className:'ems-node-row', 'data-embed-model':embInfo.backend === 'openai' ? (embInfo.model || 'openai') : 'qwen3-0.6b' },
              h('div', { className:'ems-node-main', style:{ cursor:'default' } },
                h('span', { className:'ems-node-title' },
                  statusDot(embedReady),
                  h('strong', null, embedTitle),
                  h('span', { className:'ems-node-badge' }, embInfo.backend === 'openai' ? 'OpenAI' : 'ONNX int8')),
                dim(embInfo.ready
                  ? (embInfo.dir || embInfo.model || t('语义搜索已就绪'))
                  : (embInfo.reason || t('本地语义搜索模型（约 0.6 GB，可直接运行于 CPU）。'))))),
            renderMirrorControls(),
            hardware.data && !canQuickSetup ? dim(t('当前记忆服务版本较旧，请升级后使用一键安装。'), { className:'ems-dim ems-form-note' }) : null,
            h('div', { className:'ems-inline-actions', style:{ marginTop:'10px' } },
              button(localEmbedReady ? t('已安装 Qwen3-0.6B Embedding') : (jobRunning ? t('安装中…') : t('一键安装 Qwen3-0.6B Embedding')), {
                className:'ems-button strong ems-install-btn',
                'data-install-mode':'embedding_only',
                disabled:busy || jobRunning || !canQuickSetup || localEmbedReady,
                onClick:installEmbedding,
              })),
            renderJobProgress('embed')) : null,
          modelTab === 'decision' ? h('section', { className:`ems-subcard ems-route${!decisionConfigured ? ' ems-module-unconfigured' : ''}`, 'data-model-section':'decision', 'data-unconfigured':!decisionConfigured || undefined },
            h('div', { className:'ems-subcard-head' },
              h('div', null, h('h3', null, t('关系判边')), dim(t('拖动调整优先级，靠上优先'))),
              h('div', { className:'ems-subcard-head-right' },
                statusPill(Boolean(active), t(active ? (live ? '运行中' : '已生效') : '未生效'), { value:active || undefined, note:active ? t(live ? '当前轮' : '上次使用') : undefined, pulse:Boolean(live) }),
                button(`+ ${t('新建后端')}`, { className:'ems-button', 'data-new-backend':'', onClick:() => setDrawer({ id:'backends', mode:'create', title:t('新建后端') }) }))),
            h('div', { className:'ems-node-stack', 'data-decision-list':'', ...nodeGlide.container },
              nodeGlide.pill,
              enabledPacks.length
                ? enabledPacks.map((pack, idx) => renderPackRow(pack, idx, true))
                : dim(t('当前未启用任何后端节点，将使用默认单端点配置。')),
              disabledPacks.length ? h(React.Fragment, null,
                h('div', { className:'ems-node-divider' }, h('span', null, t('已禁用'))),
                ...disabledPacks.map((pack, idx) => renderPackRow(pack, idx, false))) : null),
            h(Collapsible, { className:'ems-local-decision', 'data-decision-local':'', title:h(React.Fragment, null,
              h('span', null, t('本地判别模型与运行时')),
              h('span', { className:'ems-inline-actions' },
                statusPill(Boolean(llamaInfo.build), llamaInfo.build ? `llama.cpp ${llamaInfo.build}` : t('运行时未安装')),
                h('span', { className:'ems-node-badge' }, `${localModels.length} GGUF`))) },
              h('div', { className:'ems-local-decision-body' },
                dim(llamaInfo.build
                  ? `llama.cpp ${llamaInfo.build}${llamaInfo.asset ? ` · ${llamaInfo.asset}` : ''}${llamaInfo.binary ? ` · ${llamaInfo.binary}` : ''}`
                  : t('尚未安装 llama.cpp')),
                h('div', { className:'ems-field-label', style:{ marginTop:'8px' } }, t('已装本地判别模型')),
                localModels.length
                  ? h('div', { className:'ems-node-stack', 'data-decision-models':'' }, localModels.map(model => {
                      const name = model.file || model.name || ''
                      return h('div', { key:`${model.repo || ''}:${name}`, className:'ems-node-row', 'data-gguf-row':name },
                        h('div', { className:'ems-node-main', style:{ cursor:'default' } },
                          h('span', { className:'ems-node-title' },
                            statusDot(true),
                            h('strong', null, name),
                            model.size ? h('span', { className:'ems-node-badge' }, fmtGb(model.size)) : null),
                          dim(model.repo || model.path || 'GGUF')))
                    }))
                  : dim(t('尚未安装本地判别模型')),
                renderMirrorControls(),
                dim(decInstallNote, { className:'ems-dim ems-form-note' }),
                hardware.data && !canQuickSetup ? dim(t('当前记忆服务版本较旧，请升级后使用一键安装。'), { className:'ems-dim ems-form-note' }) : null,
                h('div', { className:'ems-inline-actions', style:{ marginTop:'10px' } },
                  button(jobRunning ? t('安装中…') : decInstallBtnText, {
                    className:'ems-button strong ems-install-btn',
                    'data-install-mode':'decision',
                    disabled:busy || jobRunning || !canQuickSetup,
                    onClick:installDecision,
                  })),
                renderJobProgress('decision'),
                h(Collapsible, { style:{ marginTop:'10px' }, title:t('高级选项') },
                  h('div', { className:'ems-form-grid' },
                    h('label', { className:'ems-field' },
                      h('span', null, t('后端名')),
                      h('input', { className:'ems-input', value:instName, onChange:e => setInstName(e.target.value) })),
                    h('label', { className:'ems-field' },
                      h('span', null, 'Hugging Face repo'),
                      h('input', { className:'ems-input', value:instRepo, onChange:e => setInstRepo(e.target.value) })),
                    h('label', { className:'ems-field' },
                      h('span', null, t('量化')),
                      h('input', { className:'ems-input', value:instQuant, onChange:e => setInstQuant(e.target.value) })),
                    h('label', { className:'ems-field ems-field-wide' },
                      h('span', null, t('自定义 llama.cpp 下载地址（留空则按硬件自动匹配）')),
                      h('input', { className:'ems-input', placeholder:'https://github.com/ggml-org/llama.cpp/releases/download/...', value:instLlamaUrl, onChange:e => setInstLlamaUrl(e.target.value) }))),
                  h('div', { className:'ems-inline-actions', style:{ marginTop:'8px' } },
                    h('label', { className:'ems-check' },
                      h('input', { type:'checkbox', className:'ems-check-input', checked:instAutoActivate, onChange:e => setInstAutoActivate(e.target.checked) }),
                      h('span', null, t('装完自动启用'))),
                    h('label', { className:'ems-check' },
                      h('input', { type:'checkbox', className:'ems-check-input', checked:instSkipLlama, onChange:e => setInstSkipLlama(e.target.checked) }),
                      h('span', null, t('跳过 llama.cpp（我已经有）'))),
                    h('label', { className:'ems-check' },
                      h('input', { type:'checkbox', className:'ems-check-input', checked:instForce, onChange:e => setInstForce(e.target.checked) }),
                      h('span', null, t('覆盖已有配置')))),
                  h('div', { className:'ems-inline-actions', style:{ marginTop:'10px' } },
                    button(t('仅下载/更新 llama.cpp'), {
                      className:'ems-button',
                      'data-install-mode':'runtime_only',
                      disabled:busy || jobRunning,
                      onClick:installRuntime,
                    }),
                    button(t('安装模型并生成配置'), {
                      className:'ems-button strong',
                      'data-install-mode':'decision-custom',
                      disabled:busy || jobRunning,
                      onClick:installCustomDecision,
                    })))))) : null,
          modelTab === 'dreaming' ? h('div', { ref:dreamRef, className:!dreamConfigured ? 'ems-module-unconfigured' : undefined, 'data-model-section':'dreaming', 'data-unconfigured':!dreamConfigured || undefined },
            h(DreamSettings, { api, t, locale, notify, version, onOpenProviders:(providers, onSaved) => setProviderDialog({ providers, onSaved }) })) : null)
        const scheduleCards = [
          h(Card, { key:'service', title:t('服务与调度'), nth:0, className:'ems-service ems-full',
            action:h('div', { className:'ems-chips' },
              button(t('立即处理'), { disabled:busy || !health, onClick:runNow }),
              button(t('配置与历史重算'), { onClick:() => setDrawer({ id:'schedule', title:t('配置与历史重算') }) })) },
            h(ErrorLine, { view:stats, t }),
            actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
            h('div', { className:'ems-service-grid' },
              h('div', { className:'ems-service-main' },
                h('div', { className:'ems-engine-state' },
                  statusPill(Boolean(status) && !paused, t(!status ? '未连接' : paused ? '已暂停' : status.busy ? '运行中' : '空闲'), { value:active || undefined, note:active ? t(live ? '当前轮' : '上次使用') : undefined, pulse:Boolean(live) }),
                  lifecycleLabel ? h('span', { className:'ems-dim ems-lifecycle', 'data-lifecycle':lifecycle.mode }, lifecycleLabel) : null),
                h('div', { className:'ems-metrics' },
                  h('div', null, h('strong', null, number(status?.cursor?.events, locale)), dim(t('待判事件'))),
                  h('div', null, h('strong', null, live ? typeof live.pairs_planned === 'number' ? number(Math.max(0, live.pairs_planned - (live.pairs || 0)), locale) : '…' : '0'), dim(t('待判对数'))),
                  h('div', null, h('strong', null, schedule?.mode ? t(SCHEDULE_NAMES[schedule.mode] || schedule.mode) : t('未配置')), dim(`${t('自动调度')}${schedule?.mode === 'interval' ? ` · ${schedule.poll_seconds}s` : ['daily','weekly'].includes(schedule?.mode) ? ` · ${schedule.at}` : ''}`))),
                h('label', { className:'ems-check ems-switch-row' },
                  h('input', { type:'checkbox', role:'switch', className:'ems-check-input', 'aria-label':t('自动调度'), checked:!paused, disabled:busy || !status, onChange:togglePause }),
                  h('span', null, t('自动调度')),
                  dim(paused ? t('已暂停，后台不会自动运行记忆连边') : t('按计划自动运行记忆连边'))),
                live ? dim(`${number(live.event_index, locale)}/${number(live.events_total, locale)} ${t('事件')} · ${t('已判')} ${number(live.pairs, locale)} ${t('对')} / ${number(live.edges, locale)} ${t('边')}`, { className:'ems-dim ems-mono' }) : null,
                !queuePending ? button(t(queued ? '已在队列中' : '应用切换并排队重算'), { onClick:queue, disabled:queued || !health }) : null),
              h('div', { className:'ems-service-side' },
                brick('connection', 'LINK', t('服务连接'), t(health ? '已配置' : '未连接'), Boolean(health)))),
            runs.length ? h('div', { className:'ems-pass-compact' },
              h('div', { className:'ems-field-label' }, t('最近运行')),
              h('ol', null, [...runs].reverse().slice(0, 5).map((run, index) => h('li', { key:`${run.ts}:${index}` },
                statusDot(!run.skipped), h('time', null, guardDate(run.ts, locale)), dim(run.skipped || t('完成')),
                h('span', { className:'ems-pass-pairs' }, `${number(run.pairs, locale)} ${t('对')}`), h('span', { 'aria-hidden':true }, '→'),
                h('span', { className:'ems-pass-edges' }, `${number(run.edges, locale)} ${t('边')}`), h('code', null, run.backend || '—'))))) : dim(t('暂无运行记录'))),
          h(RecallStrategyCard, { key:'recall-strategy', api, t, version:version + cfgTick, notify, onSaved:() => setCfgTick(n => n + 1) }),
          h(BudgetCard, { key:'budget', api, t, locale, version:version + cfgTick, notify }),
        ]
        const maintenanceCards = [
          h(Card, { key:'maintenance', title:t('维护与重建'), nth:0, className:'ems-full' },
            actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
            dim(t('更换模型后可重算全部向量或清空连边并立即重跑；不影响已保存的事件与档案。')),
            h('div', { className:'ems-inline-actions', style:{ marginTop:'10px' } },
              button(t('重算全部向量'), { className:'ems-button strong', disabled:busy || !health, onClick:() => setReembedConfirm(true) }),
              button(t('清空连边并立即重跑'), { disabled:busy || !health, onClick:() => setClearConfirm(true) })),
            reembedConfirm ? h('div', { className:'ems-error', style:{ marginTop:'8px' } },
              t('确认重算全部事件向量？'),
              button(t('返回'), { onClick:() => setReembedConfirm(false) }),
              button(t('重算全部向量'), { disabled:busy, onClick:async () => { await act('embed/reembed', '已启动向量重算（后台运行）'); setReembedConfirm(false) } })) : null,
            clearConfirm ? h('div', { className:'ems-error', style:{ marginTop:'8px' } },
              t('确认清空全部边和判过的对并立即重判？删除后不可恢复。'),
              button(t('返回'), { onClick:() => setClearConfirm(false) }),
              button(t('清空连边并立即重跑'), { disabled:busy, onClick:async () => { await act('edges/clear', '已清空连边并立即触发重判', { rerun:true }); setClearConfirm(false) } })) : null,
          ),
          typeof renderControl === 'function' ? h(Card, { key:'schedule-inline', title:t('判边调度与候选策略'), nth:1, className:'ems-full' }, renderControl({ id:'schedule' })) : null,
          failures?.count ? h(Card, { key:'failures', title:`${t('回合记忆抽取失败')} · ${failures.count}`, nth:1, className:'ems-full', action:button(t('清除'), { disabled:busy, onClick:() => act('notices/clear', '清除') }) },
            dim(t('这些回合未写入记忆。修好抽取模型后可以清除记录。')), h('ol', { className:'ems-issues' }, (failures.last || []).map((row, i) => h('li', { key:i }, h('time', null, guardDate(row.ts, locale)), ' · ', t(row.reason === 'unparsable' ? '输出无法解析' : '调用失败'), ' · ', row.detail, ' · ', row.session)))) : null,
        ]
        const normLang = value => {
          const raw = String(value || '').trim().toLowerCase()
          if (raw.startsWith('en')) return 'en'
          if (raw.startsWith('zh')) return 'zh'
          return ''
        }
        const uiLang = normLang(cfg.data?.effective?.ui_language) || (locale === 'en' ? 'en' : 'zh')
        const promptLang = normLang(cfg.data?.effective?.language) || 'zh'
        const changeUiLang = async next => {
          if (busy || cfg.data?.writable === false) return
          setBusy(true); setActionError('')
          try {
            await api('config', { ui_language: next })
            if (onUiLanguageChange) onUiLanguageChange(next)
            cfg.reload()
            notify(next === 'en' ? EN['面板语言已更新'] : '面板语言已更新')
          } catch (error) {
            setActionError(String(error.message || error))
            notify(String(error.message || error), 'err')
          } finally { setBusy(false) }
        }
        const changePromptLang = async next => {
          if (busy || cfg.data?.writable === false) return
          setBusy(true); setActionError('')
          try {
            await api('config', { language: next })
            cfg.reload()
            notify(t('提示词语言已更新'))
          } catch (error) {
            setActionError(String(error.message || error))
            notify(String(error.message || error), 'err')
          } finally { setBusy(false) }
        }
        const generalCards = [
          h(Card, { key:'language', title:t('语言'), nth:0, className:'ems-full' },
            actionError ? h('div', { className:'ems-error', role:'alert' }, actionError) : null,
            h('div', { className:'ems-field', style:{ marginBottom:'14px' } },
              h('span', { className:'ems-field-label' }, t('面板语言')),
              h(Segments, { entries:[['zh','中文'],['en','English']], value:uiLang, change:changeUiLang, label:t('面板语言') }),
              dim(t('控制控制台界面与星图面板的显示语言。'))),
            h('div', { className:'ems-field' },
              h('span', { className:'ems-field-label' }, t('提示词语言')),
              h(Segments, { entries:[['zh','中文'],['en','English']], value:promptLang, change:changePromptLang, label:t('提示词语言') }),
              dim(t('控制记忆召回注入、关系判边与工具描述的提示词语言（新会话或刷新 MCP 后生效于工具定义）。')))),
          h(Card, { key:'appearance', title:t('外观'), nth:1, className:'ems-full' },
            h('div', { className:'ems-field' },
              h('span', { className:'ems-field-label' }, t('主题配色')),
              h(Segments, { entries:[['host',t('跟随宿主')],['paper',t('浅色')],['obsidian',t('暗黑')]], value:mode, change:setTheme, label:t('主题') }),
              dim(t('更多自定义主题色配置将在后续版本开放。')))),
        ]
        return h(React.Fragment, null, h('div', { className:'ems-scroll' }, h('div', { className:'ems-bento ems-engine-grid' },
          sub === 'models' ? modelsCard
            : sub === 'schedule' ? scheduleCards
            : sub === 'maintenance' ? maintenanceCards
            : generalCards)),
          drawer ? h(Dialog, { title:drawer.title, wide:true, closeLabel:t('关闭'), close: () => { setDrawer(null); hardware.reload(); stats.reload(); cfg.reload() } },
            renderControl(drawer), drawer.id === 'schedule' ? h('div', { className:'ems-history' }, h('div', null, button(t('清空连边并立即重跑'), { 'aria-expanded':drawer.confirm || false, disabled:busy || !health, onClick:() => setDrawer({ ...drawer, confirm:true }) })),
              drawer.confirm ? h('div', { className:'ems-error' }, t('确认清空全部边和判过的对并立即重判？删除后不可恢复。'), button(t('返回'), { onClick:() => setDrawer({ ...drawer, confirm:false }) }), button(t('清空连边并立即重跑'), { disabled:busy, onClick:async () => { await act('edges/clear', '已清空连边并立即触发重判', { rerun:true }); setDrawer({ ...drawer, confirm:false }) } })) : null) : null) : null,
          providerDialog ? h(ProviderManager, { api, t, notify, providers:providerDialog.providers, onSaved:providerDialog.onSaved, close:() => setProviderDialog(null) }) : null)
      }

      function useAmbientGlow() {
        const root = useRef(null)
        const glow = useRef(null)
        useEffect(() => {
          const stage = root.current, node = glow.current
          const view = stage?.ownerDocument?.defaultView
          if (!stage || !node || !view?.addEventListener) return undefined
          if (view.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
          const state = { frame:null, hideTimer:null, curX:0, curY:0, targetX:0, targetY:0, started:false, on:false }
          const stop = () => { if (state.frame !== null) view.cancelAnimationFrame(state.frame); state.frame = null }
          const clearHide = () => { if (state.hideTimer !== null) view.clearTimeout(state.hideTimer); state.hideTimer = null }
          const settle = () => {
            state.frame = null
            const dx = state.targetX - state.curX, dy = state.targetY - state.curY
            if (!state.on || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) {
              if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
                state.curX = state.targetX; state.curY = state.targetY
                node.style.transform = `translate3d(${state.curX}px,${state.curY}px,0)`
                clearHide()
                state.hideTimer = view.setTimeout(() => {
                  state.hideTimer = null
                  if (!state.on) return
                  state.on = false
                  node.removeAttribute('data-on')
                }, 900)
              }
              return
            }
            state.curX += dx * 0.12; state.curY += dy * 0.12
            node.style.transform = `translate3d(${state.curX}px,${state.curY}px,0)`
            state.frame = view.requestAnimationFrame(settle)
          }
          const schedule = () => { if (state.frame === null) state.frame = view.requestAnimationFrame(settle) }
          const move = event => {
            if (view.document.hidden) return
            const box = stage.getBoundingClientRect()
            const tx = event.clientX - box.left, ty = event.clientY - box.top
            if (!state.started) { state.started = true; state.curX = tx; state.curY = ty }
            if (state.on && tx === state.targetX && ty === state.targetY) return
            state.targetX = tx; state.targetY = ty
            if (!state.on) { state.on = true; node.setAttribute('data-on', '') }
            clearHide()
            schedule()
          }
          const leave = () => { clearHide(); state.on = false; node.removeAttribute('data-on'); stop() }
          const visibility = () => { if (view.document.hidden) stop(); else if (state.on) schedule() }
          view.addEventListener('pointermove', move, { passive:true })
          stage.addEventListener('pointerleave', leave)
          view.document?.addEventListener?.('visibilitychange', visibility)
          return () => {
            stop(); clearHide()
            view.removeEventListener('pointermove', move)
            stage.removeEventListener('pointerleave', leave)
            view.document?.removeEventListener?.('visibilitychange', visibility)
          }
        }, [])
        return { root, glow }
      }
      function OnboardingArt({ id, t }) {
        const svgProps = { viewBox:'0 0 420 190', className:'ems-onboarding-svg', role:'img', 'aria-hidden':true, 'data-onboarding-art':id }
        const d = ms => ({ '--d':`${ms}ms` })
        switch (id) {
          case 'write':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('rect', { x:18, y:24, width:148, height:142, rx:12, className:'onb-card' }),
                h('rect', { x:22, y:28, width:32, height:134, rx:8, className:'onb-row' }),
                h('circle', { cx:38, cy:42, r:4, fill:'var(--em-accent)', opacity:.75 }),
                h('line', { x1:29, y1:58, x2:47, y2:58, className:'onb-skel' }),
                h('line', { x1:29, y1:70, x2:43, y2:70, className:'onb-skel' }),
                h('line', { x1:29, y1:82, x2:46, y2:82, className:'onb-skel' }),
                h('rect', { x:84, y:42, width:72, height:26, rx:8, className:'onb-card-accent' }),
                h('line', { x1:93, y1:52, x2:144, y2:52, stroke:'var(--em-accent)', strokeWidth:2.2, strokeLinecap:'round', opacity:.85 }),
                h('line', { x1:93, y1:60, x2:128, y2:60, stroke:'var(--em-accent)', strokeWidth:2, strokeLinecap:'round', opacity:.55 }),
                h('rect', { x:62, y:78, width:90, height:44, rx:8, className:'onb-row' }),
                h('line', { x1:71, y1:90, x2:140, y2:90, className:'onb-skel' }),
                h('line', { x1:71, y1:101, x2:130, y2:101, stroke:'#c9a6ff', strokeWidth:2.2, strokeLinecap:'round', opacity:.75 }),
                h('line', { x1:71, y1:112, x2:114, y2:112, className:'onb-skel' }),
                h('rect', { x:62, y:132, width:94, height:24, rx:12, className:'onb-row' }),
                h('line', { x1:74, y1:144, x2:124, y2:144, className:'onb-skel' }),
                h('circle', { cx:145, cy:144, r:6.5, fill:'var(--em-accent)' }),
                h('path', { d:'M142.5,144 h5 M145,141.5 l2.5,2.5 l-2.5,2.5', fill:'none', stroke:'#0c0e12', strokeWidth:1.2, strokeLinecap:'round', strokeLinejoin:'round' })),
              h('path', { d:'M158,55 C186,55 190,55 214,55', pathLength:100, className:'onb-arrow onb-draw', style:d(140) }),
              h('path', { d:'M211,51 L219,55 L211,59 Z', fill:'var(--em-accent)', className:'onb-tip', style:d(360) }),
              h('path', { d:'M154,100 C184,100 186,133 214,133', pathLength:100, className:'onb-arrow-lav onb-draw', style:d(200) }),
              h('path', { d:'M211,129 L219,133 L211,137 Z', fill:'#c9a6ff', className:'onb-tip', style:d(420) }),
              h('g', { className:'onb-pop', style:d(260) },
                h('rect', { x:222, y:26, width:166, height:58, rx:11, className:'onb-card' }),
                h('rect', { x:236, y:39, width:72, height:18, rx:9, className:'onb-pill-accent' }),
                h('text', { x:272, y:49, textAnchor:'middle', dominantBaseline:'middle', className:'onb-mono-accent' }, 'user_cue'),
                h('text', { x:238, y:72, className:'onb-label' }, t('用户问了什么'))),
              h('g', { className:'onb-pop', style:d(320) },
                h('rect', { x:222, y:104, width:166, height:58, rx:11, className:'onb-card' }),
                h('rect', { x:236, y:117, width:46, height:18, rx:9, className:'onb-pill-lav' }),
                h('text', { x:259, y:127, textAnchor:'middle', dominantBaseline:'middle', className:'onb-mono-lav' }, 'text'),
                h('text', { x:238, y:150, className:'onb-label' }, t('模型做了什么'))))
          case 'embedding':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('g', { transform:'translate(148,8)' },
                  h('rect', { x:0, y:0, width:124, height:32, rx:16, className:'onb-card' }),
                  h('line', { x1:18, y1:11, x2:30, y2:16, className:'onb-line' }),
                  h('line', { x1:18, y1:21, x2:30, y2:16, className:'onb-line' }),
                  h('circle', { cx:18, cy:11, r:3.2, fill:'var(--em-accent)' }),
                  h('circle', { cx:18, cy:21, r:3.2, fill:'var(--em-accent)' }),
                  h('circle', { cx:30, cy:16, r:3.6, fill:'#c9a6ff' }),
                  h('text', { x:44, y:17, dominantBaseline:'middle', className:'onb-title' }, 'Embedding'))),
              h('g', { className:'onb-axes onb-pop', style:d(60) },
                h('line', { x1:204, y1:126, x2:204, y2:64 }),
                h('line', { x1:204, y1:126, x2:318, y2:154 }),
                h('line', { x1:204, y1:126, x2:102, y2:166 }),
                h('text', { x:204, y:56, textAnchor:'middle', className:'onb-axis-label' }, 'Z'),
                h('text', { x:326, y:157, className:'onb-axis-label' }, 'X'),
                h('text', { x:92, y:170, className:'onb-axis-label' }, 'Y')),
              h('circle', { cx:204, cy:126, r:3.5, className:'onb-origin onb-pop', style:d(80) }),
              h('path', { d:'M274,81 Q289,90 286,102', fill:'none', stroke:'#e8c55a', strokeWidth:1.2, strokeDasharray:'3 2', opacity:.75, className:'onb-tip', style:d(420) }),
              h('line', { x1:204, y1:126, x2:274, y2:76, pathLength:100, stroke:'#ef6b73', strokeWidth:2.6, strokeLinecap:'round', className:'onb-draw', style:d(140) }),
              h('path', { d:'M279,72.5 L269.8,74.2 L274.2,80.4 Z', fill:'#ef6b73', className:'onb-tip', style:d(340) }),
              h('text', { x:290, y:74, dominantBaseline:'middle', fill:'#ef6b73', className:'onb-vec-label onb-tip', style:d(340) }, t('苹果')),
              h('line', { x1:204, y1:126, x2:286, y2:100, pathLength:100, stroke:'#e8c55a', strokeWidth:2.6, strokeLinecap:'round', className:'onb-draw', style:d(210) }),
              h('path', { d:'M291,98.4 L282.2,97.2 L284.4,104.5 Z', fill:'#e8c55a', className:'onb-tip', style:d(400) }),
              h('text', { x:304, y:101, dominantBaseline:'middle', fill:'#e8c55a', className:'onb-vec-label onb-tip', style:d(400) }, t('香蕉')),
              h('line', { x1:204, y1:126, x2:124, y2:158, pathLength:100, className:'onb-dark-halo onb-draw', style:d(280) }),
              h('line', { x1:204, y1:126, x2:124, y2:158, pathLength:100, stroke:'var(--onb-dark-vec)', strokeWidth:2.6, strokeLinecap:'round', className:'onb-draw', style:d(280) }),
              h('path', { d:'M119,160 L128.4,160.3 L125.5,153.2 Z', fill:'var(--onb-dark-vec)', className:'onb-tip', style:d(460) }),
              h('text', { x:80, y:146, textAnchor:'middle', className:'onb-vec-dark onb-tip', style:d(460) }, t('论文')))
          case 'decision':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('g', { transform:'translate(132,12)' },
                  h('rect', { x:0, y:0, width:156, height:42, rx:21, className:'onb-card' }),
                  h('g', { transform:'translate(32,21)', className:'onb-graph-mini' },
                    h('line', { x1:-15, y1:-7, x2:0, y2:-11 }),
                    h('line', { x1:0, y1:-11, x2:15, y2:-6 }),
                    h('line', { x1:-15, y1:-7, x2:-9, y2:9 }),
                    h('line', { x1:-9, y1:9, x2:9, y2:9 }),
                    h('line', { x1:9, y1:9, x2:15, y2:-6 }),
                    h('line', { x1:-15, y1:-7, x2:0, y2:0 }),
                    h('line', { x1:15, y1:-6, x2:0, y2:0 }),
                    h('line', { x1:0, y1:-11, x2:0, y2:0 }),
                    h('line', { x1:-9, y1:9, x2:0, y2:0 }),
                    h('line', { x1:9, y1:9, x2:0, y2:0 }),
                    h('circle', { cx:-15, cy:-7, r:2.4, fill:'#6aa9ff' }),
                    h('circle', { cx:0, cy:-11, r:2.4, fill:'#c9a6ff' }),
                    h('circle', { cx:15, cy:-6, r:2.4, fill:'#63d19a' }),
                    h('circle', { cx:-9, cy:9, r:2.4, fill:'#f0b46c' }),
                    h('circle', { cx:9, cy:9, r:2.4, fill:'#6aa9ff' }),
                    h('circle', { cx:0, cy:0, r:3.6, fill:'#c9a6ff' })),
                  h('text', { x:64, y:22, dominantBaseline:'middle', className:'onb-title' }, 'Decision'))),
              h('g', { className:'onb-pop', style:d(90) },
                h('rect', { x:20, y:102, width:146, height:58, rx:11, className:'onb-card' }),
                h('text', { x:93, y:132, textAnchor:'middle', dominantBaseline:'middle', className:'onb-card-text' }, t('周三下午开组会'))),
              h('g', { className:'onb-pop', style:d(320) },
                h('rect', { x:254, y:102, width:146, height:58, rx:11, className:'onb-card-lav' }),
                h('text', { x:327, y:132, textAnchor:'middle', dominantBaseline:'middle', className:'onb-card-text' }, t('组会改到周五上午'))),
              h('line', { x1:170, y1:131, x2:242, y2:131, pathLength:100, stroke:'#c9a6ff', strokeWidth:2.6, strokeLinecap:'round', className:'onb-draw', style:d(180) }),
              h('path', { d:'M240,126.5 L249,131 L240,135.5 Z', fill:'#c9a6ff', className:'onb-tip', style:d(390) }),
              h('g', { className:'onb-pop', style:d(260) },
                h('rect', { x:186, y:106, width:48, height:19, rx:9.5, fill:'rgba(201,166,255,0.2)', stroke:'#c9a6ff', strokeWidth:1.1 }),
                h('text', { x:210, y:116, textAnchor:'middle', dominantBaseline:'middle', fill:'#c9a6ff', className:'onb-badge-lav' }, t('原理') === 'How it works' ? 'Change' : '变更')))
          case 'cpu':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('rect', { x:26, y:44, width:126, height:46, rx:12, className:'onb-card' }),
                h('g', { transform:'translate(44,57)' },
                  h('rect', { x:2, y:2, width:16, height:16, rx:3, className:'onb-icon-stroke' }),
                  h('rect', { x:6, y:6, width:8, height:8, rx:1.5, fill:'var(--em-accent)', opacity:.75 }),
                  h('line', { x1:6, y1:-1, x2:6, y2:2, className:'onb-icon-stroke' }),
                  h('line', { x1:14, y1:-1, x2:14, y2:2, className:'onb-icon-stroke' }),
                  h('line', { x1:6, y1:18, x2:6, y2:21, className:'onb-icon-stroke' }),
                  h('line', { x1:14, y1:18, x2:14, y2:21, className:'onb-icon-stroke' }),
                  h('line', { x1:-1, y1:6, x2:2, y2:6, className:'onb-icon-stroke' }),
                  h('line', { x1:-1, y1:14, x2:2, y2:14, className:'onb-icon-stroke' }),
                  h('line', { x1:18, y1:6, x2:21, y2:6, className:'onb-icon-stroke' }),
                  h('line', { x1:18, y1:14, x2:21, y2:14, className:'onb-icon-stroke' })),
                h('text', { x:76, y:68, dominantBaseline:'middle', className:'onb-title' }, t('本地 CPU'))),
              h('g', { className:'onb-pop', style:d(80) },
                h('rect', { x:26, y:104, width:126, height:46, rx:12, className:'onb-card' }),
                h('path', { d:'M49,132 h14 a5,5 0 0 0 0,-10 a6,6 0 0 0 -11,-2 a4,4 0 0 0 -3,12 z', className:'onb-icon-stroke' }),
                h('text', { x:76, y:128, dominantBaseline:'middle', className:'onb-title' }, t('云端 API'))),
              h('g', { className:'onb-pop', style:d(170) },
                h('path', { d:'M154,67 C184,67 186,95 212,95', className:'onb-arrow-dash' }),
                h('path', { d:'M154,127 C184,127 186,95 212,95', className:'onb-arrow-dash' }),
                h('path', { d:'M209,91 L217,95 L209,99 Z', fill:'var(--em-accent)' })),
              h('g', { className:'onb-pop', style:d(250) },
                h('rect', { x:220, y:62, width:168, height:66, rx:14, className:'onb-card-accent' }),
                h('path', { d:'M248,128 L240,142 L264,128', className:'onb-card-accent' }),
                h('text', { x:304, y:95, textAnchor:'middle', dominantBaseline:'middle', className:'onb-card-text' }, `“${t('帮我配个本地模型')}”`),
                h('g', { className:'onb-tip', style:d(420) },
                  h('circle', { cx:382, cy:62, r:12, fill:'#63d19a' }),
                  h('path', { d:'M377,62 l3.5,3.5 l6.5,-7', fill:'none', stroke:'#0b1a12', strokeWidth:2.2, strokeLinecap:'round', strokeLinejoin:'round' }))))
          case 'dreaming':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('g', { transform:'translate(198,14)' },
                  h('path', { d:'M16,6 A11,11 0 1 0 26,20 A8.5,8.5 0 1 1 16,6 Z', fill:'#c9a6ff', opacity:.9 }),
                  h('circle', { cx:32, cy:8, r:1.8, fill:'#f0b46c' }),
                  h('circle', { cx:-2, cy:14, r:1.5, fill:'#6aa9ff' }),
                  h('circle', { cx:26, cy:24, r:1.2, fill:'#c9a6ff' }))),
              h('g', { className:'onb-pop', style:d(40) },
                h('rect', { x:28, y:52, width:100, height:28, rx:7, transform:'rotate(-4 78 66)', className:'onb-card' }),
                h('line', { x1:40, y1:66, x2:110, y2:66, transform:'rotate(-4 78 66)', className:'onb-skel' })),
              h('g', { className:'onb-pop', style:d(90) },
                h('rect', { x:34, y:92, width:104, height:28, rx:7, transform:'rotate(3 86 106)', className:'onb-card' }),
                h('line', { x1:46, y1:106, x2:120, y2:106, transform:'rotate(3 86 106)', className:'onb-skel' })),
              h('g', { className:'onb-pop', style:d(140) },
                h('rect', { x:26, y:132, width:96, height:28, rx:7, transform:'rotate(-2 74 146)', className:'onb-card' }),
                h('line', { x1:38, y1:146, x2:102, y2:146, transform:'rotate(-2 74 146)', className:'onb-skel' })),
              h('path', { d:'M140,66 C188,66 196,80 242,80', pathLength:100, className:'onb-arrow-lav onb-draw', style:d(180) }),
              h('path', { d:'M239,76 L247,80 L239,84 Z', fill:'#c9a6ff', className:'onb-tip', style:d(390) }),
              h('path', { d:'M144,106 C192,106 196,92 242,92', pathLength:100, className:'onb-arrow-lav onb-draw', opacity:.55, style:d(220) }),
              h('path', { d:'M134,146 C188,146 196,139 242,139', pathLength:100, className:'onb-arrow-lav onb-draw', style:d(260) }),
              h('path', { d:'M239,135 L247,139 L239,143 Z', fill:'#c9a6ff', className:'onb-tip', style:d(450) }),
              h('g', { className:'onb-pop', style:d(310) },
                h('rect', { x:250, y:58, width:142, height:46, rx:11, className:'onb-card-lav' }),
                h('circle', { cx:268, cy:81, r:4.5, fill:'#c9a6ff' }),
                h('text', { x:282, y:82, dominantBaseline:'middle', className:'onb-title' }, t('用户偏好'))),
              h('g', { className:'onb-pop', style:d(370) },
                h('rect', { x:250, y:116, width:142, height:46, rx:11, className:'onb-card-accent' }),
                h('circle', { cx:268, cy:139, r:4.5, fill:'#6aa9ff' }),
                h('text', { x:282, y:140, dominantBaseline:'middle', className:'onb-title' }, t('项目档案'))))
          case 'archive':
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('rect', { x:26, y:26, width:170, height:138, rx:13, className:'onb-card' }),
                h('text', { x:44, y:49, className:'onb-title' }, t('用户偏好')),
                h('rect', { x:42, y:64, width:138, height:24, rx:7, className:'onb-row' }),
                h('line', { x1:54, y1:76, x2:136, y2:76, className:'onb-skel' }),
                h('rect', { x:42, y:96, width:138, height:24, rx:7, className:'onb-row' }),
                h('line', { x1:54, y1:108, x2:154, y2:108, className:'onb-skel' }),
                h('rect', { x:42, y:128, width:138, height:24, rx:7, className:'onb-row' }),
                h('line', { x1:54, y1:140, x2:118, y2:140, className:'onb-skel' })),
              h('g', { className:'onb-pop', style:d(100) },
                h('rect', { x:216, y:26, width:84, height:63, rx:11, className:'onb-card-accent' }),
                h('circle', { cx:232, cy:43, r:3.5, fill:'#6aa9ff' }),
                h('text', { x:242, y:44, dominantBaseline:'middle', className:'onb-sub' }, t('项目')),
                h('line', { x1:229, y1:62, x2:282, y2:62, className:'onb-skel' }),
                h('line', { x1:229, y1:74, x2:266, y2:74, className:'onb-skel' }),
                h('g', { className:'onb-tip', style:d(320) },
                  h('circle', { cx:292, cy:34, r:11, fill:'var(--em-accent)' }),
                  h('path', { d:'M288,38 l6.5,-6.5 l2,2 l-6.5,6.5 l-2.5,0.5 z', fill:'#0c0e12' }))),
              h('g', { className:'onb-pop', style:d(160) },
                h('rect', { x:310, y:26, width:84, height:63, rx:11, className:'onb-card' }),
                h('circle', { cx:326, cy:43, r:3.5, fill:'#c9a6ff' }),
                h('text', { x:336, y:44, dominantBaseline:'middle', className:'onb-sub' }, t('项目')),
                h('line', { x1:323, y1:62, x2:376, y2:62, className:'onb-skel' }),
                h('line', { x1:323, y1:74, x2:354, y2:74, className:'onb-skel' })),
              h('g', { className:'onb-pop', style:d(220) },
                h('rect', { x:216, y:101, width:84, height:63, rx:11, className:'onb-card' }),
                h('circle', { cx:232, cy:118, r:3.5, fill:'#63d19a' }),
                h('text', { x:242, y:119, dominantBaseline:'middle', className:'onb-sub' }, t('项目')),
                h('line', { x1:229, y1:137, x2:278, y2:137, className:'onb-skel' }),
                h('line', { x1:229, y1:149, x2:260, y2:149, className:'onb-skel' })),
              h('g', { className:'onb-pop', style:d(270) },
                h('rect', { x:310, y:101, width:84, height:63, rx:11, className:'onb-card' }),
                h('circle', { cx:326, cy:118, r:3.5, fill:'#f0b46c' }),
                h('text', { x:336, y:119, dominantBaseline:'middle', className:'onb-sub' }, t('项目')),
                h('line', { x1:323, y1:137, x2:368, y2:137, className:'onb-skel' }),
                h('line', { x1:323, y1:149, x2:350, y2:149, className:'onb-skel' })))
          case 'graph':
            return h('svg', svgProps,
              h('g', { className:'onb-graph-edges onb-pop', style:d(0) },
                h('line', { x1:64, y1:122, x2:126, y2:64 }),
                h('line', { x1:126, y1:64, x2:208, y2:136 }),
                h('line', { x1:64, y1:122, x2:154, y2:104 }),
                h('line', { x1:154, y1:104, x2:208, y2:136 }),
                h('line', { x1:154, y1:104, x2:196, y2:52 })),
              h('line', { x1:126, y1:64, x2:154, y2:104, pathLength:100, stroke:'#c9a6ff', strokeWidth:2.4, opacity:.95, className:'onb-draw', style:d(140) }),
              h('g', { className:'onb-pop', style:d(40) },
                h('circle', { cx:154, cy:104, r:17, fill:'rgba(201,166,255,0.2)', stroke:'#c9a6ff', strokeWidth:1.3 }),
                h('circle', { cx:64, cy:122, r:7, fill:'#6aa9ff' }),
                h('circle', { cx:126, cy:64, r:8, fill:'#63d19a' }),
                h('circle', { cx:196, cy:52, r:6.5, fill:'#f0b46c' }),
                h('circle', { cx:208, cy:136, r:7, fill:'#ef7b7b' }),
                h('circle', { cx:154, cy:104, r:8.5, fill:'#c9a6ff' })),
              h('line', { x1:171, y1:100, x2:246, y2:96, stroke:'#c9a6ff', strokeWidth:1.4, strokeDasharray:'3 3', className:'onb-tip', style:d(260) }),
              h('g', { className:'onb-pop', style:d(240) },
                h('rect', { x:248, y:44, width:146, height:104, rx:12, className:'onb-card' }),
                h('circle', { cx:266, cy:65, r:4, fill:'#c9a6ff' }),
                h('text', { x:276, y:66, dominantBaseline:'middle', className:'onb-title' }, t('详情')),
                h('line', { x1:262, y1:86, x2:374, y2:86, className:'onb-skel' }),
                h('line', { x1:262, y1:100, x2:348, y2:100, className:'onb-skel' }),
                h('rect', { x:262, y:116, width:76, height:20, rx:10, fill:'rgba(239,123,123,0.14)', stroke:'rgba(239,123,123,0.5)', strokeWidth:1 }),
                h('text', { x:300, y:127, textAnchor:'middle', dominantBaseline:'middle', fill:'#ef7b7b', className:'onb-sub' }, t('删除连线'))))
          default:
            return h('svg', svgProps,
              h('g', { className:'onb-pop', style:d(0) },
                h('rect', { x:26, y:28, width:174, height:134, rx:13, className:'onb-card' }),
                h('text', { x:44, y:52, className:'onb-title' }, t('梦境审核')),
                h('rect', { x:42, y:66, width:142, height:44, rx:9, className:'onb-row' }),
                h('line', { x1:54, y1:82, x2:156, y2:82, className:'onb-skel' }),
                h('line', { x1:54, y1:96, x2:128, y2:96, className:'onb-skel' }),
                h('rect', { x:42, y:120, width:66, height:26, rx:13, fill:'rgba(99,209,154,0.16)', stroke:'rgba(99,209,154,0.55)', strokeWidth:1 }),
                h('text', { x:75, y:134, textAnchor:'middle', dominantBaseline:'middle', fill:'#63d19a', className:'onb-sub' }, `✓ ${t('确认')}`),
                h('rect', { x:116, y:120, width:68, height:26, rx:13, fill:'rgba(239,123,123,0.14)', stroke:'rgba(239,123,123,0.5)', strokeWidth:1 }),
                h('text', { x:150, y:134, textAnchor:'middle', dominantBaseline:'middle', fill:'#ef7b7b', className:'onb-sub' }, `✕ ${t('驳回')}`)),
              h('g', { className:'onb-pop', style:d(140) },
                h('rect', { x:220, y:28, width:174, height:134, rx:13, className:'onb-card' }),
                h('text', { x:238, y:52, className:'onb-title' }, t('模型与后端')),
                h('rect', { x:236, y:66, width:142, height:24, rx:12, className:'onb-row' }),
                h('circle', { cx:252, cy:78, r:3.5, fill:'#6aa9ff' }),
                h('text', { x:264, y:79, dominantBaseline:'middle', className:'onb-sub' }, 'Embedding'),
                h('rect', { x:236, y:96, width:142, height:24, rx:12, className:'onb-row' }),
                h('circle', { cx:252, cy:108, r:3.5, fill:'#c9a6ff' }),
                h('text', { x:264, y:109, dominantBaseline:'middle', className:'onb-sub' }, t('关系判边')),
                h('rect', { x:236, y:126, width:142, height:24, rx:12, className:'onb-row' }),
                h('circle', { cx:252, cy:138, r:3.5, fill:'#63d19a' }),
                h('text', { x:264, y:139, dominantBaseline:'middle', className:'onb-sub' }, t('梦境整理'))))
        }
      }
      function Onboarding({ step, setStep, close, openModels, connected, t }) {
        const backdrop = useRef(null), panel = useRef(null), body = useRef(null)
        const handlers = useRef({ close, setStep })
        handlers.current = { close, setStep }
        const item = TOUR[step - 1]
        const action = (id, label, onClick, props) => button(t(label), { key:id, 'data-ems-onboarding-action':id, onClick, ...props })
        const move = delta => handlers.current.setStep(Math.max(1, Math.min(TOUR.length, step + delta)))
        const moveRef = useRef(move)
        moveRef.current = move
        useLayoutEffect(() => {
          const node = panel.current
          const doc = node.ownerDocument
          const previous = doc.activeElement
          node.focus({ preventScroll:true })
          const keepFocus = event => { if (!node.contains(event.target)) node.focus({ preventScroll:true }) }
          const keys = event => {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); handlers.current.close(); return }
            if (!event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft','ArrowRight'].includes(event.key)) {
              event.preventDefault(); event.stopPropagation(); moveRef.current(event.key === 'ArrowLeft' ? -1 : 1); return
            }
            if (event.key !== 'Tab') return
            const buttons = node.querySelectorAll('button:not(:disabled)')
            const first = buttons[0], last = buttons[buttons.length - 1]
            const active = doc.activeElement
            if (active === node || !node.contains(active) || active === (event.shiftKey ? first : last)) {
              event.preventDefault()
              const target = event.shiftKey ? last : first
              target?.focus({ preventScroll:true })
            }
          }
          doc.addEventListener('keydown', keys, true)
          doc.addEventListener('focusin', keepFocus, true)
          return () => {
            doc.removeEventListener('keydown', keys, true)
            doc.removeEventListener('focusin', keepFocus, true)
            if (previous?.isConnected && previous !== doc.body) previous.focus({ preventScroll:true })
          }
        }, [])
        useLayoutEffect(() => {
          const node = panel.current
          body.current.scrollTop = 0
          node.scrollTop = 0
          const active = node.ownerDocument.activeElement
          if (!node.contains(active) || active.disabled) {
            const primary = node.querySelector('[data-ems-onboarding-action="settings"], [data-ems-onboarding-action="next"]')
            ;(primary || node).focus({ preventScroll:true })
          }
        }, [step])
        const last = step === TOUR.length
        const pad = n => String(n).padStart(2, '0')
        const groupLabel = item.group === 'concept' ? t('原理') : t('界面')
        return h('div', { className:'ems-onboarding-backdrop', ref:backdrop, 'data-ems-onboarding-backdrop':'', 'data-tour-mode':'modal',
           onClick:event => { if (event.target === event.currentTarget) close() } },
          h('section', { ref:panel, className:'ems-card ems-onboarding-dialog', role:'dialog', 'aria-modal':true, 'aria-label':t('记忆后台使用指南'), tabIndex:-1 },
            h('header', { className:'ems-onboarding-head' },
              h('div', { className:'ems-onboarding-top' },
                h('span', { className:'ems-mono ems-dim ems-onboarding-count' }, `${pad(step)} / ${pad(TOUR.length)}`),
                h('span', { className:'ems-onboarding-group', 'data-onboarding-group':item.group }, groupLabel),
                h('div', { className:'ems-onboarding-dots', role:'group', 'aria-label':t('引导步骤') }, TOUR.map(({ title:label }, i) => {
                  const n = i + 1
                  return button(n, { key:n, 'data-ems-onboarding-step':String(n), 'aria-current':step === n ? 'step' : undefined,
                    'aria-label':t('第 {step} 步：{title}').replace('{step}', n).replace('{title}', t(label)), onClick:() => setStep(n) })
                })),
                button('×', { 'aria-label':t('关闭'), 'data-ems-onboarding-action':'close', onClick:close })),
              h('div', { className:'ems-onboarding-progress', 'aria-hidden':true },
                h('i', { style:{ width:`${(step / TOUR.length) * 100}%` } }))),
            h('div', { key:item.id, ref:body, className:'ems-onboarding-body', 'data-onboarding-step':step },
              h('div', { className:'ems-onboarding-art' }, h(OnboardingArt, { id:item.id, t })),
              h('h2', { 'aria-live':'polite', 'aria-atomic':true }, t(item.title)),
              h('p', { className:'ems-onboarding-lead' }, t(item.lead))),
            h('footer', { className:'ems-onboarding-actions' },
              last ? action('finish', '开始使用', close) : action('skip', '跳过引导', close),
              h('div', null, action('prev', '上一步', () => move(-1), { disabled:step === 1 }),
                last ? action('settings', connected ? '去配置模型' : '先连接记忆服务', openModels, { className:'ems-button strong' })
                  : action('next', '下一步', () => move(1), { className:'ems-button strong' })))))
      }
      function ConsoleSpaces({ api, t:translate, language, host, mode, setTheme, cycleTheme, health, offline, status, restart, restartPending, restartState, shutdown, shutdownPending, shutdownState, shutdownRequested = false, notify, renderControl, renderGraph, setupNeeded, configVersion, onboardingReady = false }) {
        const [uiLangOverride, setUiLangOverride] = useState('')
        const uiConfig = useResource(api, 'config', configVersion)
        const effectiveLanguage = uiLangOverride || uiConfig.data?.effective?.ui_language || language
        const locale = (effectiveLanguage ? /^en/i.test(effectiveLanguage) : translate('档案') === EN.档案) ? 'en' : 'zh-CN'
        const t = key => locale === 'en' ? EN[key] || translate(key) : effectiveLanguage ? key : translate(key)
        const graphTranslate = useMemo(() => locale === 'en' ? key => key === '变更' ? 'Change' : EN[key] || translate(key) : key => key, [locale, translate])
        const [space, setSpace] = useState('archive')
        const [graphSeen, setGraphSeen] = useState(false)
        const [transition, setTransition] = useState(null)
        useEffect(() => {
          if (!transition) return undefined
          const timer = setTimeout(() => setTransition(null), 400)
          return () => clearTimeout(timer)
        }, [transition])
        const projection = useAmbientGlow()
        const [intent, setIntent] = useState(null)
        const [requested, setRequested] = useState(null)
        const [focusDreaming, setFocusDreaming] = useState(null)
        const [focusSchedule, setFocusSchedule] = useState(null)
        const [popped, setPopped] = useState(false)
        const [islandOpen, setIslandOpen] = useState(false)
        const [confirmRestart, setConfirmRestart] = useState(false)
        const [confirmShutdown, setConfirmShutdown] = useState(false)
        const [localShutdownPending, setLocalShutdownPending] = useState(false)
        const [localShutdownState, setLocalShutdownState] = useState('')
        const [applied, setApplied] = useState(0)
        const [queueBusy, setQueueBusy] = useState(false)
        const [dreamRun, setDreamRun] = useState('')
        const [tourStep, setTourStep] = useState(0)
        const tourHandled = useRef(false)
        const autoSetup = useRef(false)
        const popref = useRef(null)
        const islandRef = useRef(null)
        const menuInnerRef = useRef(null)
        const ISLAND_CLOSE_DELAY_MS = 2000
        const islandHover = useRef(false)
        const islandKeyFocus = useRef(false)
        const poppedRef = useRef(false)
        const islandCloseTimer = useRef(null)
        const statusButton = useRef(null)
        const navigation = useRef(null)
        const serial = useRef(0)
        const runtime = offline ? null : status
        const liveHealth = offline ? null : health
        const lifecycle = runtime?.lifecycle || liveHealth?.lifecycle
        const lifecycleLabel = formatLifecycle(lifecycle, locale === 'en')
        const effectiveShutdownPending = Boolean(shutdownPending ?? localShutdownPending)
        // Once a stop was accepted the service must stay stopped until a genuinely new
        // process answers health; until then every control and the auto-Setup drawer wait.
        const stopping = effectiveShutdownPending || Boolean(shutdownRequested)
        const effectiveServiceState = shutdownState || localShutdownState || restartState
        const runShutdown = shutdown || (async () => {
          if (localShutdownPending || restartPending || offline || !health) return
          setLocalShutdownPending(true)
          setLocalShutdownState(t('正在请求停止服务…'))
          try {
            await api('shutdown', {})
            const doneMsg = t('已请求停止服务：正在进行的工作会先处理完，然后退出。需要时重新打开 Agent 或启动 eventmem 即可恢复。')
            setLocalShutdownState(doneMsg)
            notify?.(doneMsg)
          } catch (error) {
            const detail = String(error?.message || error || '')
            const errMsg = `${t('停止服务请求失败')}${detail ? `：${detail}` : ''}`
            setLocalShutdownState(errMsg)
            notify?.(errMsg, 'err')
          } finally {
            setLocalShutdownPending(false)
          }
        })
        const queued = Boolean(runtime?.schedule?.forced_run)
        const edgeRunning = !offline && Boolean(status?.live)
        const dreamActive = Boolean(dreamRun)
        const runActive = edgeRunning || dreamActive
        poppedRef.current = popped
        const islandExpanded = islandOpen || runActive || popped
        const clearIslandTimer = () => {
          if (islandCloseTimer.current != null) { clearTimeout(islandCloseTimer.current); islandCloseTimer.current = null }
        }
        const openIsland = () => {
          clearIslandTimer()
          setIslandOpen(true)
        }
        const activeIsInNavigation = () => {
          const active = islandRef.current?.ownerDocument?.activeElement
          return Boolean(active && navigation.current?.contains(active))
        }
        const scheduleIslandClose = () => {
          clearIslandTimer()
          islandCloseTimer.current = setTimeout(() => {
            islandCloseTimer.current = null
            if (islandHover.current || poppedRef.current || islandKeyFocus.current) return
            if (activeIsInNavigation()) islandRef.current?.ownerDocument?.activeElement?.blur?.()
            setIslandOpen(false)
          }, ISLAND_CLOSE_DELAY_MS)
        }
        const onIslandEnter = () => { islandHover.current = true; openIsland() }
        const onIslandLeave = () => { islandHover.current = false; scheduleIslandClose() }
        const onIslandPointerDown = () => { islandKeyFocus.current = false }
        const onIslandKeyDown = () => { islandKeyFocus.current = true }
        const onIslandBlur = event => {
          const next = event.relatedTarget
          if (next && islandRef.current?.contains(next)) return
          islandKeyFocus.current = false
          if (islandHover.current || poppedRef.current) return
          scheduleIslandClose()
        }
        useEffect(() => () => clearIslandTimer(), [])
        // The open width is measured from the untransformed inner row so the pill expands
        // from 0 to a real pixel value; `max-content` alone is not animatable.
        useLayoutEffect(() => {
          const root = islandRef.current, inner = menuInnerRef.current
          if (!root || !inner) return undefined
          const measure = () => {
            const width = Math.ceil(inner.scrollWidth || inner.offsetWidth || 0)
            if (width > 0) root.style.setProperty('--ems-menu-w', `${width}px`)
            else root.style.removeProperty('--ems-menu-w')
          }
          measure()
          const Observer = inner.ownerDocument?.defaultView?.ResizeObserver
          if (!Observer) return undefined
          const observer = new Observer(measure)
          observer.observe(inner)
          return () => observer.disconnect()
        }, [])
        const live = offline ? null : status?.live
        const liveProgress = live
          ? live.pairs_planned != null && live.pairs != null ? `${number(live.pairs, locale)}/${number(live.pairs_planned, locale)}`
            : live.events_total != null && live.event_index != null ? `${number(live.event_index, locale)}/${number(live.events_total, locale)}` : ''
          : ''
        const runText = edgeRunning ? [t('判边运行中'), liveProgress].filter(Boolean).join(' ') : dreamActive ? dreamRun : ''
        const healthLabel = shutdownRequested ? t('服务已停止') : offline ? t('daemon 不可达') : health ? 'ok' : t('连接中…')
        const queuePending = configVersion > applied
        useEffect(() => {
          if (!onboardingReady || confirmRestart || tourHandled.current) return
          tourHandled.current = true
          try { if (window.localStorage.getItem(ONBOARDING_KEY) === 'done') return } catch { /* storage can be disabled */ }
          // After a successful reconnect, leave the automatic Setup drawer before showing the guide.
          if (autoSetup.current) setRequested(current => current?.id === 'connection' ? { id:null } : current)
          setTourStep(1)
        }, [onboardingReady, confirmRestart])
        const openGuide = () => { tourHandled.current = true; setTransition(null); setPopped(false); setTourStep(1) }
        const closeGuide = () => {
          try { window.localStorage.setItem(ONBOARDING_KEY, 'done') } catch { /* storage can be disabled */ }
          setIntent(current => current?.tour ? null : current)
          setTourStep(0)
        }
        useEffect(() => {
          if (!setupNeeded || autoSetup.current || stopping) return
          autoSetup.current = true
          setSpace('settings')
          setRequested({ id:'connection', title:t('服务连接') })
        }, [setupNeeded, stopping])
        useEffect(() => {
          if (!popped) return undefined
          const outside = event => { if (!popref.current?.contains(event.target)) { setPopped(false); scheduleIslandClose() } }
          const keys = event => { if (event.key === 'Escape') { setPopped(false); statusButton.current?.focus(); scheduleIslandClose() } }
          document.addEventListener('pointerdown', outside)
          document.addEventListener('keydown', keys)
          return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keys) }
        }, [popped])
        const choose = (key, animate = true, effect = '') => {
          if (key !== space) {
            const view = projection.root.current?.ownerDocument.defaultView
            const reduced = view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
            const order = ['archive', 'graph', 'dreaming', 'settings']
            setTransition(!animate || reduced ? null : { from:space, to:key, direction:order.indexOf(key) > order.indexOf(space) ? 1 : -1, lens:effect === 'lens' })
            setSpace(key)
          }
          if (key === 'graph') setGraphSeen(true)
          if (key !== 'settings') { setRequested(null); setFocusDreaming(null); setFocusSchedule(null) }
        }
        const goToTourStep = step => {
          setTourStep(Math.max(1, Math.min(TOUR.length, step)))
        }
        const configureFromGuide = () => {
          closeGuide()
          choose('settings', false)
          setRequested(onboardingReady ? null : { id:'connection', title:t('服务连接') })
        }
        const openDreamSettings = () => {
          choose('settings', false)
          setFocusSchedule(null)
          setFocusDreaming({ seq:++serial.current })
        }
        const openScheduleSettings = () => {
          choose('settings', true)
          setFocusDreaming(null)
          setFocusSchedule({ seq:++serial.current })
        }
        const finishMotion = (key, event) => {
          // In archive/settings the scroll surfaces, not the dialog ancestor, animate.
          if (event.target.closest?.('[data-space]') !== event.currentTarget) return
          setTransition(current => {
            if (!current) return current
            if ((event.animationName === 'ems-space-out' || event.animationName === 'ems-lens-out') && current.from === key) return current.to ? { ...current, from:null } : null
            if ((event.animationName === 'ems-space-in' || event.animationName === 'ems-lens-in') && current.to === key) return current.from ? { ...current, to:null } : null
            return current
          })
        }
        const pageProps = key => {
          const active = space === key
          const leaving = !active && transition?.from === key
          const motion = leaving ? 'exit' : active && transition?.to === key ? 'enter' : undefined
          const direction = transition?.direction || 1
          return {
            key, id:`ems-page-${key}`, 'data-space':key, 'data-motion':motion, 'data-transition':transition?.lens && (transition.from === key || transition.to === key) ? 'lens' : undefined, hidden:!active && !leaving,
            'aria-hidden':!active, ref:node => node?.toggleAttribute('inert', !active),
            style:{ '--ems-in-x':`${72 * direction}px`, '--ems-out-x':`${-72 * direction}px` },
            onAnimationEnd:event => finishMotion(key, event),
          }
        }
        const jump = (target, opts) => {
          navigation.current?.querySelector('[data-segment="graph"]')?.focus()
          setIntent({ ...target, seq:++serial.current }); choose('graph', true, opts?.lens ? 'lens' : '')
        }
        const queue = async () => {
          setQueueBusy(true)
          try { await api('switch', {}); setApplied(configVersion); notify(t('已应用切换：下一轮将按新链路运行。')) }
          catch (error) { notify(String(error.message || error), 'err') }
          finally { setQueueBusy(false) }
        }
        return h('div', { className:'ems-workspace', 'data-host':host, ref:projection.root },
          h('div', { className:'ems-ambient', ref:projection.glow, 'aria-hidden':true }),
          h('header', {
            className:'ems-command', ref:islandRef, 'data-running':runActive || undefined, 'data-expanded':islandExpanded || undefined,
            onMouseEnter:onIslandEnter, onMouseLeave:onIslandLeave, onClick:() => { if (!islandOpen) openIsland() },
            onPointerDownCapture:onIslandPointerDown, onKeyDownCapture:onIslandKeyDown,
            onFocusCapture:openIsland, onBlurCapture:onIslandBlur,
          },
            h('div', { className:'ems-identity', ref:popref }, h('b', { className:'ems-brand' }, 'EVENTMEM'),
              button(h(React.Fragment, null, statusMark(!offline && Boolean(health), !offline && Boolean(health)), h('span', { className:'ems-status-label', role:'status' }, healthLabel)), { ref:statusButton, className:'ems-button ems-status-capsule', 'data-running':runActive || undefined, onClick:() => { openIsland(); setPopped(!popped) }, 'aria-expanded':popped, 'aria-label':`${t('服务状态')} · ${healthLabel}` }),
              popped ? h('section', { className:'ems-health-pop', 'aria-label':t('服务状态') }, h('code', null, health?.db || '—'), dim(`PID · ${health?.pid ?? '—'}`),
                health?.schema == null ? null : dim(`schema · ${health.schema}`, { className:'ems-dim ems-mono ems-health-schema' }),
                lifecycleLabel ? dim(lifecycleLabel, { 'data-lifecycle':lifecycle.mode }) : null,
                h('div', { className:'ems-health-actions' },
                  button(t('重启服务'), { onClick:() => { statusButton.current?.focus(); setPopped(false); setConfirmRestart(true) }, disabled:offline || !health?.instance_id || restartPending || stopping }),
                  button(t('停止服务'), { className:'ems-button ems-pref-danger', onClick:() => { statusButton.current?.focus(); setPopped(false); setConfirmShutdown(true) }, disabled:offline || !health || restartPending || stopping }))) : null),
            h('div', { className:'ems-island-menu' }, h('div', { className:'ems-island-menu-inner', ref:menuInnerRef },
              h(Segments, { entries:[['archive',t('档案')],['graph',t('星图')],['dreaming',t('梦境')],['settings',t('设置')]], value:space, change:choose, label:'EVENTMEM', groupRef:navigation, controls:true }),
              runText || queuePending || queued ? h('div', { className:'ems-command-actions' },
                runText ? h('button', {
                  type:'button', className:'ems-run-readout', 'data-running':runActive || undefined, role:'status', 'aria-live':'polite',
                  title:edgeRunning ? t('前往设置 · 调度与策略') : t('前往梦境整理'),
                  onClick:event => { event.stopPropagation(); setPopped(false); if (edgeRunning) openScheduleSettings(); else if (dreamActive) choose('dreaming') },
                }, runText) : null,
                queuePending || queued ? button(t(queued ? '已在队列中' : '应用切换并排队重算'), { className:'ems-button strong ems-queue', disabled:queueBusy || queued || offline, onClick:queue }) : null) : null))),
          effectiveServiceState ? h('div', { className:'ems-restart', role:'status' }, effectiveServiceState) : null,
          confirmRestart ? h(Dialog, { title:t('重启服务'), center:true, closeLabel:t('关闭'), close:() => setConfirmRestart(false) }, dismiss => h(React.Fragment, null,
            h('p', null, t('重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。')),
            h('div', { className:'ems-dialog-actions' }, button(t('取消'), { onClick:() => dismiss() }),
              button(t('重启服务'), { className:'ems-button strong', onClick:() => dismiss(() => { setConfirmRestart(false); restart() }) })))) : null,
          confirmShutdown ? h(Dialog, { title:t('停止服务'), center:true, closeLabel:t('关闭'), close:() => setConfirmShutdown(false) }, dismiss => h(React.Fragment, null,
            h('p', null, t('停止 eventmem 服务？服务会先处理完正在进行的工作，然后退出，且不会自动重新启动。')),
            h('div', { className:'ems-dialog-actions' }, button(t('取消'), { onClick:() => dismiss() }),
              button(t('停止服务'), { className:'ems-button strong ems-pref-danger', disabled:stopping, onClick:() => dismiss(() => { setConfirmShutdown(false); runShutdown() }) })))) : null,
          tourStep ? h(Onboarding, { step:tourStep, setStep:goToTourStep, close:closeGuide, openModels:configureFromGuide, connected:onboardingReady, t }) : null,
          h('main', { className:'ems-stage' },
            space === 'archive' || transition?.from === 'archive' ? h('div', { ...pageProps('archive'), className:'ems-space-page' },
              h(Archive, { api, t, locale, version:health?.instance_id, jump, notify })) : null,
            graphSeen ? h('div', { ...pageProps('graph'), className:'ems-space-page ems-atlas' }, renderGraph({ ...intent, locale, graphTranslate })) : null,
            space === 'dreaming' || transition?.from === 'dreaming' ? h('div', { ...pageProps('dreaming'), className:'ems-space-page' },
              h(DreamingPage, { api, t, locale, version:`${health?.instance_id}:${configVersion}`, notify, openSettings:openDreamSettings, onRunning:setDreamRun })) : null,
            space === 'settings' || transition?.from === 'settings' ? h('div', { ...pageProps('settings'), className:'ems-space-page' },
              h(SettingsSpace, { api, status:runtime, health:offline ? null : health, t, locale, notify, version:`${health?.instance_id}:${configVersion}`, renderControl, queue, queuePending, queued:queued || queueBusy, requestView:requested, focusDreaming, focusSchedule, mode, setTheme:setTheme || cycleTheme, openGuide, onUiLanguageChange:setUiLangOverride })) : null))
      }
      function Select({ label, value, options, onChange, disabled, full, id, attrs }) {
        const root = useRef(null), toggle = useRef(null), menu = useRef(null), pill = useRef(null)
        const [open, setOpen] = useState(false)
        const [placement, setPlacement] = useState({ side: 'down', maxHeight: null })
        const place = node => {
          const menuNode = menu.current, pillNode = pill.current
          if (!menuNode || !pillNode || !node) return
          const menuRect = menuNode.getBoundingClientRect(), rect = node.getBoundingClientRect()
          pillNode.style.width = `${rect.width}px`
          pillNode.style.height = `${rect.height}px`
          pillNode.style.transform = `translate3d(${rect.left - menuRect.left - menuNode.clientLeft + menuNode.scrollLeft}px,${rect.top - menuRect.top - menuNode.clientTop + menuNode.scrollTop}px,0)`
          pillNode.dataset.on = ''
        }
        useLayoutEffect(() => {
          if (!open) return undefined
          const target = menu.current?.querySelector('button[aria-pressed="true"]:not(:disabled)') || menu.current?.querySelector('button:not(:disabled)')
          const pillNode = pill.current
          if (!target || !pillNode) return undefined
          pillNode.style.transition = 'none'
          place(target)
          const view = menu.current.ownerDocument.defaultView
          const frame = view.requestAnimationFrame(() => pillNode.style.removeProperty('transition'))
          return () => view.cancelAnimationFrame(frame)
        }, [open, placement.side])
        useLayoutEffect(() => {
          if (!open || !toggle.current || !root.current) return
          const rect = toggle.current?.getBoundingClientRect?.()
          if (!rect || (!rect.width && !rect.height)) return
          const view = root.current.ownerDocument?.defaultView
          const bounds = root.current?.closest?.('.ems-scroll, .ems-drawer, .ems-workspace')?.getBoundingClientRect?.()
          const topBound = Math.max(0, bounds?.top ?? 0)
          const bottomBound = Math.min(view?.innerHeight || Infinity, bounds?.bottom || Infinity)
          if (!(bottomBound > topBound)) return
          const below = bottomBound - rect.bottom - 12
          const above = rect.top - topBound - 12
          const side = below < 160 && above > below ? 'up' : 'down'
          const avail = side === 'up' ? above : below
          const maxHeight = avail > 40 ? Math.min(240, Math.floor(avail)) : null
          setPlacement(prev => (prev.side === side && prev.maxHeight === maxHeight ? prev : { side, maxHeight }))
        }, [open, options.length])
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
        return h('div', { ref:root, className:full ? 'ems-select ems-select-field' : 'ems-select', 'data-value':value ?? '', ...(attrs || {}), onKeyDown:keys, onBlur:event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false) } },
          button(h(React.Fragment, null, h('span', { className:'ems-select-text' }, current?.label || ''), h('span', { className:'ems-select-caret', 'aria-hidden':true }, '▾')), { ref:toggle, id, disabled, 'aria-expanded':open, 'aria-label':label ? `${label}: ${current?.label || ''}` : undefined, onClick:() => setOpen(!open) }),
          open ? h('div', { ref:menu, className:'ems-select-list', role:'group', 'aria-label':label, 'data-side':placement.side, style:placement.maxHeight ? { maxHeight:`${placement.maxHeight}px` } : undefined },
            h('i', { ref:pill, className:'ems-select-pill', 'aria-hidden':true }),
            options.map(option => button(option.label, { key:option.value, 'data-option-value':option.value, 'aria-pressed':option.value === value, disabled:option.disabled, onMouseEnter:event => place(event.currentTarget), onFocus:event => place(event.currentTarget), onClick:() => { onChange(option.value); close() } }))) : null)
      }
      function Collapsible({ title, defaultOpen = false, className = '', style, children, ...props }) {
        const [open, setOpen] = useState(Boolean(defaultOpen))
        const [settled, setSettled] = useState(Boolean(defaultOpen))
        useEffect(() => {
          if (!open) { setSettled(false); return undefined }
          const timer = setTimeout(() => setSettled(true), 260)
          return () => clearTimeout(timer)
        }, [open])
        return h('div', {
          className:`ems-collapsible${className ? ` ${className}` : ''}`,
          'data-open':open ? 'true' : 'false',
          'data-settled':settled ? 'true' : undefined,
          style,
          ...props,
        },
          h('button', {
            type:'button',
            className:'ems-collapsible-trigger',
            'aria-expanded':open,
            onClick:() => setOpen(prev => !prev),
          },
            h('span', { className:'ems-collapsible-caret', 'aria-hidden':true }, '▸'),
            h('span', { className:'ems-collapsible-title' }, title)),
          h('div', {
            className:'ems-collapsible-panel',
            onTransitionEnd:event => {
              if (event.target === event.currentTarget && open && event.propertyName === 'grid-template-rows') setSettled(true)
            },
          },
            h('div', { className:'ems-collapsible-inner' },
              h('div', { className:'ems-collapsible-content' }, children))))
      }
      return { ConsoleSpaces, Dialog, Select, Segments }
    }

    module.exports = { createSpaces, preferenceNotes, replacePreference, insertPreference, removePreference, kindShares, formatLifecycle, translations: EN }
    return module.exports
  })()
  return modules
})()
const { CONSOLE_THEME_CSS, useConsoleTheme } = eventmemTheme['./console']
/* END GENERATED CONSOLE THEME */

const { ConsoleSpaces, Select, Segments } = eventmemTheme['./spaces'].createSpaces(React)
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
  '禁用': 'Disable',
  '启用': 'Enable',
  '已禁用': 'Disabled',
  '已启用': 'Enabled',
  '外部服务模板': 'External service template',
  '手写 config.yaml': 'Raw config.yaml',
  '模板': 'Template',
  '后端名': 'Backend name',
  '服务地址': 'Base URL',
  '模型名': 'Model',
  'API Key 环境变量（可选）': 'API key env var (optional)',
  '创建后自动启用': 'Enable automatically after creation',
  '创建后端': 'Create backend',
  '提交模板参数创建后端；勾选后会自动启用并加入后端链路。': 'Create a backend from this template; when enabled, it is added to the backend chain automatically.',
  '先起个后端名': 'Enter a backend name first',
  '请填写服务地址': 'Enter a base URL first',
  '已创建 {0} 并启用': 'Created and enabled {0}',
  '快速配置': 'Quick Setup',
  '需要配置': 'Setup needed',
  '已就绪': 'Ready',
  '已配置（本地）': 'Configured (local)',
  '已配置（远程）': 'Configured (remote)',
  '已配置（本地 + 远程）': 'Configured (local + remote)',
  '单地址（本地）': 'Single endpoint (local)',
  '单地址（远程）': 'Single endpoint (remote)',
  '未就绪': 'Not ready',
  '未知（旧版服务）': 'Unknown (older service)',
  '当前服务未上报语义搜索模型状态': 'Current service does not report search model status',
  '未检测到可用的 Qwen3-0.6B 模型': 'No usable Qwen3-0.6B model detected',
  'Qwen3-0.6B 语义搜索模型': 'Qwen3-0.6B semantic search',
  '自动整理模型': 'Automatic organizer',
  '已配置 ({0})': 'Configured ({0})',
  '未配置': 'Not configured',
  '当前链路：{0}': 'Active chain: {0}',
  '当前使用远程后端：{0}。如需离线本地整理，可安装本地判别模型。': 'Active remote organizer: {0}. Install a local judge model for offline organizing.',
  '本地运行中 :{0}': 'local running :{0}',
  '本地': 'local',
  '远程': 'remote',
  '缺密钥': 'missing key',
  '未配置后端链路，当前使用单地址：{0}': 'No backend chain configured; using single endpoint: {0}',
  '尚未启用任何自动整理后端': 'No automatic organizer enabled yet',
  '下载源': 'Download source',
  'Hugging Face 官方': 'Hugging Face (Default)',
  '自定义镜像 URL': 'Custom mirror URL',
  '空闲': 'Idle',
  '运行时': 'Runtime',
  '已装模型': 'Installed models',
  '没有 GGUF': 'No local organizer models installed',
  '后端名': 'Service name',
  '量化': 'Quantization',
  '跳过 llama.cpp（我已经有）': 'Skip llama.cpp (already installed)',
  '下载 / 更新 llama.cpp': 'Download / update llama.cpp',
  '运行中': 'In progress',
  '完成': 'Done',
  '失败': 'Failed',
  "已配置": "Configured",
  "搜索时也能按意思匹配。": "Search can find matches by meaning.",
  "目前可以按关键词搜索。": "Keyword search is available now.",
  "语义搜索模型": "Search model",
  "本地模型运行程序": "Local model runner",
  "本地整理模型": "Local organizer model",
  "接入外部服务": "Connect an external service",
  "启用后，记忆后台就能使用这个服务。": "Once enabled, Memory Console can use this service.",
  '自定义镜像地址': 'Custom mirror URL',
  '请输入自定义镜像 URL': 'Enter a custom mirror URL',
  '安装说明：': 'What each option installs:',
  'Qwen3-0.6B Embedding（约 0.6 GB）：本地语义搜索模型，无需 llama.cpp，适合轻薄本或无独显设备。': 'Qwen3-0.6B Embedding (~0.6 GB): local semantic search model, no llama.cpp required. Great for light laptops or CPU-only machines.',
  '本地判别模型（约 3.0 GB）：自动安装 llama.cpp 与默认判别模型，装完直接生效，无需重启。': 'Local judge model (~3.0 GB): installs llama.cpp and the default judge model for your hardware. No restart needed.',
  '当前记忆服务版本较旧，请升级后使用一键安装。': 'Upgrade the memory service to enable one-click installation.',
  '一键安装 Qwen3-0.6B Embedding': 'Install Qwen3-0.6B Embedding',
  '已安装 Qwen3-0.6B Embedding': 'Qwen3-0.6B Embedding installed',
  '一键安装本地判别模型': 'Install Local Judge Model',
  '已开始安装本地判别模型': 'Started installing local judge model',
  '已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）': 'Started installing Qwen3-0.6B Embedding (~0.6 GB)',
  '高级选项（自定义仓库 / 量化、llama.cpp 地址、单独安装）': 'Advanced options (custom repo / quant, llama.cpp URL, individual actions)',
  'Hugging Face 模型仓库': 'Hugging Face repo',
  '自定义 llama.cpp 下载地址（留空按硬件自动匹配）': 'Custom llama.cpp URL (leave empty for hardware auto-match)',
  '装完自动启用': 'Enable automatically',
  '覆盖已有配置': 'Overwrite existing config',
  '安装 GGUF 模型': 'Install GGUF model',
  '步骤 {0}/{1}': 'Step {0}/{1}',
  '语义搜索模型已就绪：{0}': 'Search model ready: {0}',
  '语义搜索模型未就绪：{0}': 'Search model not ready: {0}',
  '尚未安装 llama.cpp（可点击上方一键安装本地判别模型或下方高级选项按硬件自动匹配）': 'llama.cpp not installed yet (use Install Local Judge Model above or Advanced options below to pick a hardware build)',
  '安装任务已开始': 'Install job started',
  'lmstudio · LM Studio 本地服务': 'lmstudio · LM Studio local server',
  'local-judge · 本机独立 Judge 服务': 'local-judge · Local judge service',
  'startlux · StartLux 4B Instant': 'startlux · StartLux 4B Instant',
  'typesafe · TypeSafe 云端服务': 'typesafe · TypeSafe Cloud',
  'openai-compatible · OpenAI 兼容服务': 'openai-compatible · OpenAI-compatible',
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

function PackCard({ pack, ctx, onChanged, notify, configChanged, expanded = false, inChain, onToggleChain }) {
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
          typeof onToggleChain === 'function'
            ? jsx(Btn, { tiny: true, primary: !inChain, disabled: busy, onClick: onToggleChain, children: t(inChain ? '禁用' : '启用') })
            : null,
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
    label: 'typesafe · TypeSafe 云端服务',
    base_url: 'https://api.typesafe.ai',
    model: 'jev-latest',
    api_key_env: 'TYPESAFE_API_KEY',
    protocol: 'systemone',
    external: false,
  },
  'openai-compatible': {
    label: 'openai-compatible · OpenAI 兼容服务',
    base_url: 'http://127.0.0.1:1234',
    model: 'gpt-6-luna',
    api_key_env: 'OPENAI_API_KEY',
    protocol: 'openai-decisions',
    external: true,
  },
}


const isLocalEndpoint = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/|$)/i.test(String(url || '').trim())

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

function Backends({ ctx, notify, packName, createOnly = false, configChanged, onRefreshAll }) {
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
    if (!base_url) return notify(lx('请填写服务地址'), 'err')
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
      notify(extAutoActivate ? flx('已创建 {0} 并启用', target) : fmt('已创建 {0}', target), 'ok')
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

  const toggleChainFor = async (name, enabled) => {
    setBusy(true)
    const next = enabled ? draft.filter(item => item !== name) : [...draft.filter(item => item !== name), name]
    try {
      await ctx.rest('/api/config', { method: 'POST', body: { decision: { backends: next } } })
      setDraft(next)
      seeded.current = next.join('|')
      configChanged()
      if (onRefreshAll) onRefreshAll()
      config.reload()
      packs.reload()
      notify(t(enabled ? '已禁用' : '已启用'), 'ok')
    } catch (error) {
      notify(msg(error), 'err')
    } finally {
      setBusy(false)
    }
  }

  const problems = (packs.data && packs.data.problems) || []
  if (packName) {
    const pack = list.find(item => item.name === packName)
    const inChain = pack ? draft.includes(pack.name) : false
    return packs.error ? jsx(Note, { text:packs.error, kind:'err' }) : pack
      ? jsx(PackCard, { pack, ctx, notify, configChanged, expanded:true, inChain, onToggleChain: () => toggleChainFor(pack.name, inChain), onChanged:packs.reload })
      : jsx('p', { className:'emg-sub', children:packs.data ? t('暂无') : '…' })
  }

  const createCard = jsx(Card, {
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
                            jsx('span', { className: 'emg-label', children: lx('模板') }),
                            jsx(Select, {
                              value: extTemplate,
                              onChange: selectExtTemplate,
                              options: Object.entries(extTemplates).map(([id, spec]) => ({
                                value: id,
                                label: lx((FALLBACK_EXTERNAL_TEMPLATES[id] && FALLBACK_EXTERNAL_TEMPLATES[id].label) || spec.label || id),
                              })),
                            })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('后端名') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, value: extName, onChange: (event) => setExtName(event.target.value) })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('服务地址') }),
                            jsx('input', { className: 'emg-in', style: { width: '100%' }, placeholder: 'http://127.0.0.1:1234', value: extUrl, onChange: (event) => setExtUrl(event.target.value) })
                          ]
                        }),
                        jsxs('div', {
                          children: [
                            jsx('span', { className: 'emg-label', children: lx('模型名') }),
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
                            jsx('span', { className: 'emg-sub', children: lx('创建后自动启用') })
                          ]
                        })
                      ]
                    }),
                    jsxs('div', {
                      className: 'emg-row wrap',
                      style: { marginTop: 10 },
                      children: [
                        jsx(Btn, { primary: true, disabled: busy, onClick: createExternal, children: lx('创建后端') }),
                        jsx('span', { className: 'emg-sub', children: lx('提交模板参数创建后端；勾选后会自动启用并加入后端链路。') })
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
      })

  if (createOnly) {
    return jsxs('div', { className: 'emg-page', children: [createCard] })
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

      createCard,

      problems.length ? jsx(Note, { text: fmt('有 pack 加载失败：\n{0}', problems.join('\n')), kind: 'err' }) : null,
      packs.error ? jsx(Note, { text: packs.error, kind: 'err' }) : null,

      jsx('div', {
        style: { marginTop: 12 },
        children: list.length
          ? list.map((pack) =>
              jsx(PackCard, { pack, ctx, notify, configChanged, inChain: draft.includes(pack.name), onToggleChain: () => toggleChainFor(pack.name, draft.includes(pack.name)), onChanged: () => { packs.reload(); config.reload() } }, pack.name)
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

  const isEn = LANG === 'en'
  const apiMirrors = models.data?.presets?.mirrors
  const mirrorOptions = [
    { value: 'official', label: isEn ? 'Hugging Face (Default)' : 'Hugging Face（官方）' },
    ...(!isEn ? [{ value:'hf-mirror', label:'国内镜像（hf-mirror.com）' }] : []),
    { value:'__custom__', label:isEn ? 'Custom mirror URL' : '自定义地址' },
  ]
  const activeMirrorId = mirrorOptions.some(({ value }) => value === mirrorId) ? mirrorId : 'official'
  const mirrorEndpoint = activeMirrorId === '__custom__' ? customMirror.trim()
    : activeMirrorId === 'hf-mirror' ? apiMirrors?.['hf-mirror']?.endpoint || 'https://hf-mirror.com'
      : apiMirrors?.huggingface?.endpoint || apiMirrors?.official?.endpoint || 'https://huggingface.co'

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
    if (body.mode !== 'runtime_only' && activeMirrorId === '__custom__' && !mirrorEndpoint) {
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
  const installDecision = () => {
    if (!canQuickSetup) return
    const body = { mode: 'decision', auto_activate: true }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
    return install(body, lx('已开始安装本地判别模型'))
  }

  const installEmbeddingOnly = () => {
    if (!canQuickSetup || embReady === true) return
    const body = { mode: 'embedding_only', auto_activate: false }
    if (mirrorEndpoint) body.endpoint = mirrorEndpoint
    return install(body, lx('已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）'))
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
  const statusMap = new Map((stData?.backends || []).map((b) => [b.name, b]))
  const chain = (config.data?.effective?.decision?.backends)
    || (stData?.backends || []).filter((b) => b.in_chain).map((b) => b.name)
    || []
  const decisionUrl = config.data?.effective?.decision?.url || ''
  const isPackLocal = (info) => Boolean(info && (info.kind === 'self' || isLocalEndpoint(info.url)))
  const isPackRemote = (info) => Boolean(info && info.kind !== 'self' && info.url && !isLocalEndpoint(info.url))
  const chainHasLocal = chain.some((item) => isPackLocal(statusMap.get(item)))
  const chainHasRemote = chain.some((item) => isPackRemote(statusMap.get(item)))
  const chainSummary = chain.map((item) => {
    const info = statusMap.get(item)
    if (!info) return item
    if (info.running === true) return `${item} (${flx('本地运行中 :{0}', info.port ?? '?')})`
    if (info.needs_key) return `${item} (${lx('缺密钥')})`
    if (isPackLocal(info)) return `${item} (${lx('本地')})`
    if (isPackRemote(info)) return `${item} (${lx('远程')})`
    return item
  }).join(' → ')
  const decisionTag = chain.length > 0
    ? {
        cls: 'ok',
        label: chainHasLocal && chainHasRemote
          ? lx('已配置（本地 + 远程）')
          : chainHasLocal
            ? lx('已配置（本地）')
            : chainHasRemote
              ? lx('已配置（远程）')
              : flx('已配置 ({0})', chain.length),
      }
    : decisionUrl
      ? { cls: 'warn', label: lx(isLocalEndpoint(decisionUrl) ? '单地址（本地）' : '单地址（远程）') }
      : { cls: 'warn', label: lx('未配置') }
  const decisionDetail = chain.length > 0
    ? (!chainHasLocal && chainHasRemote
        ? flx('当前使用远程后端：{0}。如需离线本地整理，可安装本地判别模型。', chainSummary)
        : flx('当前链路：{0}', chainSummary))
    : decisionUrl
      ? flx('未配置后端链路，当前使用单地址：{0}', decisionUrl)
      : lx('尚未启用任何自动整理后端')
  const needsQuickSetup = embReady !== true || (chain.length === 0 && !decisionUrl)

  const llama = (models.data && models.data.llama) || {}
  const pct = current && current.total
    ? Math.min(100, Math.round(((current.done || 0) / current.total) * 100))
    : current && current.state === 'done'
      ? 100
      : current && current.state === 'running' && current.steps_total > 0 && current.step
        ? Math.min(95, Math.round(((current.step - 1) / current.steps_total) * 100))
        : 0

  const stateLabel = current
    ? (current.state === 'running' ? lx('运行中') : current.state === 'done' ? lx('完成') : current.state === 'error' ? lx('失败') : lx('空闲'))
    : lx('空闲')
  const stepText = current && current.steps_total > 0 ? flx('步骤 {0}/{1}', current.step || 1, current.steps_total) : ''
  const fileLabel = current && current.label && current.label !== current.phase ? current.label : ''
  const phase = (current?.state === 'running' || current?.state === 'error') ? current.phase : ''
  const phaseLabel = phase ? ({ embedding: lx('语义搜索模型'), 'llama.cpp': lx('本地模型运行程序'), decision: lx('本地整理模型') }[phase] || phase) : ''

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
              jsx('h3', { style: { margin: 0 }, children: lx('快速配置') }),
              jsx('span', { className: `emg-tag ${needsQuickSetup ? 'warn' : 'ok'}`, children: lx(needsQuickSetup ? '需要配置' : '已配置') }),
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
                      jsx('strong', { children: lx('Qwen3-0.6B 语义搜索模型') }),
                      jsx('span', { className: 'emg-grow' }),
                      jsx('span', {
                        className: `emg-tag ${embReady === true ? 'ok' : embReady === false ? 'bad' : ''}`,
                        children: embReady === true ? lx('已就绪') : embReady === false ? lx('未就绪') : lx('未知（旧版服务）')
                      })
                    ]
                  }),
                  jsx('div', {
                    className: 'emg-sub emg-mono',
                    style: { marginTop: 4, overflowWrap: 'anywhere' },
                    children: embReady === true
                      ? lx('搜索时也能按意思匹配。')
                      : embReady === false
                        ? lx('目前可以按关键词搜索。')
                        : lx('当前服务未上报语义搜索模型状态')
                  })
                ]
              }),
              jsxs('div', {
                className: 'emg-status-box',
                children: [
                  jsxs('div', {
                    className: 'emg-row',
                    children: [
                      jsx('strong', { children: lx('自动整理模型') }),
                      jsx('span', { className: 'emg-grow' }),
                      jsx('span', {
                        className: `emg-tag ${decisionTag.cls}`,
                        children: decisionTag.label
                      })
                    ]
                  }),
                  jsx('div', {
                    className: 'emg-sub emg-mono',
                    style: { marginTop: 4, overflowWrap: 'anywhere' },
                    children: decisionDetail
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
                  jsx('span', { className: 'emg-label', children: lx('下载源') }),
                  jsx(Select, {
                    label: lx('下载源'),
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
                      jsx('span', { className: 'emg-label', children: lx('自定义镜像地址') }),
                      jsx('input', { className: 'emg-in', style: { width: '100%' }, placeholder: 'https://mirror.example.com', value: customMirror, onChange: (event) => setCustomMirror(event.target.value) })
                    ]
                  })
                : null
            ]
          }),

          jsxs('div', {
            className: 'emg-explain',
            children: [
              jsx('div', { children: lx('安装说明：') }),
              jsxs('ul', {
                children: [
                  jsx('li', { children: lx('Qwen3-0.6B Embedding（约 0.6 GB）：本地语义搜索模型，无需 llama.cpp，适合轻薄本或无独显设备。') }),
                  jsx('li', { children: lx('本地判别模型（约 3.0 GB）：自动安装 llama.cpp 与默认判别模型，装完直接生效，无需重启。') }),
                ]
              })
            ]
          }),

          jsxs('div', {
            className: 'emg-row wrap',
            style: { marginTop: 10 },
            children: [
              models.data && !canQuickSetup && jsx('span', { className: 'sub', children: lx('当前记忆服务版本较旧，请升级后使用一键安装。') }),
              jsx(Btn, { primary: true, disabled: busy || running || !canQuickSetup || embReady === true, onClick: installEmbeddingOnly, children: embReady === true ? lx('已安装 Qwen3-0.6B Embedding') : (running ? t('安装中…') : lx('一键安装 Qwen3-0.6B Embedding')) }),
              jsx(Btn, { disabled: busy || running || !canQuickSetup, onClick: installDecision, children: running ? t('安装中…') : lx('一键安装本地判别模型') }),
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
                      ? `${stateLabel}${phaseLabel ? ` · ${phaseLabel}` : ''}${current.error ? ` · ${current.error}` : ''}`
                      : lx('空闲')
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
            title: lx('运行时'),
            children: jsxs('div', {
              children: [
                llama.build
                  ? jsxs('div', {
                      children: [
                        jsxs('div', { children: ['llama.cpp ', jsx('b', { children: llama.build }), llama.asset ? ` · ${llama.asset}` : ''] }),
                        jsx('div', { className: 'emg-sub emg-mono emg-trunc', children: llama.binary || '' })
                      ]
                    })
                  : jsx('div', { className: 'emg-sub', children: lx('尚未安装 llama.cpp（可用上方推荐组合或下方高级选项按硬件自动匹配）') }),
              ]
            })
          }),
          jsx(Card, {
            title: lx('已装模型'),
            children: jsxs('div', {
              children: [
                emb ? jsx('div', {
                  className: 'emg-sub',
                  style: { marginBottom: 6 },
                  children: emb.ready ? flx('语义搜索模型已就绪：{0}', emb.dir || '') : flx('语义搜索模型未就绪：{0}', emb.reason || '')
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
                  : jsx('div', { className: 'emg-sub', children: lx('没有 GGUF') })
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
            jsx('summary', { children: lx('高级选项（自定义仓库 / 量化、llama.cpp 地址、单独安装）') }),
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
                        jsx('span', { className: 'emg-label', children: lx('后端名') }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: name, onChange: (event) => setName(event.target.value) })
                      ]
                    }),
                    jsxs('div', {
                      className: 'emg-grow',
                      children: [
                        jsx('span', { className: 'emg-label', children: lx('Hugging Face 模型仓库') }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: repo, onChange: (event) => setRepo(event.target.value) })
                      ]
                    }),
                    jsxs('div', {
                      style: { width: 120 },
                      children: [
                        jsx('span', { className: 'emg-label', children: lx('量化') }),
                        jsx('input', { className: 'emg-in', style: { width: '100%' }, value: quant, onChange: (event) => setQuant(event.target.value) })
                      ]
                    })
                  ]
                }),
                jsxs('div', {
                  style: { marginTop: 8 },
                  children: [
                    jsx('span', { className: 'emg-label', children: lx('自定义 llama.cpp 下载地址（留空按硬件自动匹配）') }),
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
                        jsx('span', { className: 'emg-sub', children: lx('装完自动启用') })
                      ]
                    }),
                    jsxs('label', {
                      className: 'emg-row',
                      style: { gap: 6 },
                      children: [
                        jsx('input', { type: 'checkbox', checked: skipLlama, onChange: (event) => setSkipLlama(event.target.checked) }),
                        jsx('span', { className: 'emg-sub', children: lx('跳过 llama.cpp（我已经有）') })
                      ]
                    }),
                    jsxs('label', {
                      className: 'emg-row',
                      style: { gap: 6 },
                      children: [
                        jsx('input', { type: 'checkbox', checked: force, onChange: (event) => setForce(event.target.checked) }),
                        jsx('span', { className: 'emg-sub', children: lx('覆盖已有配置') })
                      ]
                    }),
                    jsx('span', { className: 'emg-grow' }),
                    jsx(Btn, { disabled: busy || running, onClick: installRuntime, children: lx('下载 / 更新 llama.cpp') }),
                    jsx(Btn, { primary: true, disabled: busy || running, onClick: installModel, children: running ? t('安装中…') : lx('安装 GGUF 模型') })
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
const detectEdgePreset = (form) => {
  if (!form) return 'custom'
  const matches = (p) => Object.entries(p).every(([k, v]) => Number(form[k]) === v)
  if (matches(PRESETS.light)) return 'eco'
  if (matches(PRESETS.normal)) return 'normal'
  if (matches(PRESETS.deep)) return 'effort'
  return 'custom'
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

  const [customPreset, setCustomPreset] = useState(false)
  const preset = (values) => { setCustomPreset(false); setForm((old) => ({ ...old, ...values })); setPreviews({}) }
  const edit = (key, value) => { setCustomPreset(false); setForm((old) => ({ ...old, [key]: value })); setPreviews({}) }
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

      (() => {
        const activeEdgePreset = customPreset ? 'custom' : detectEdgePreset(form)
        return jsx(Card, {
          title: t('预设（每轮问多少对）'),
          right: jsx('span', { className: 'emg-sub', children: `${t('当前档位')}: ${activeEdgePreset === 'custom' ? t('自定义') : activeEdgePreset}` }),
          children: jsxs('div', {
            children: [
              jsx(Segments, {
                entries: [
                  ['eco', `Eco · ${t('省流')}`],
                  ['normal', `Normal · ${t('标准')}`],
                  ['effort', `Effort · ${t('全力')}`],
                  ['custom', t('自定义')]
                ],
                value: activeEdgePreset,
                change: (mode) => {
                  if (mode === 'custom') { setCustomPreset(true); return }
                  preset(mode === 'eco' ? PRESETS.light : mode === 'normal' ? PRESETS.normal : PRESETS.deep)
                },
                label: t('预设（每轮问多少对）')
              }),
              jsx('div', { className: 'emg-sub', style: { marginTop: 8 }, children: t('候选来源会去重，实际数量未知；每对 8 秒仅供参考，当前模型速度未知。') })
            ]
          })
        })
      })(),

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
  const { mode, setMode, cycleTheme } = useConsoleTheme(React, rootRef, 'hermes')
  const noteTimer = useRef(0)
  const [restartState, setRestartState] = useState('')
  const [restartPending, setRestartPending] = useState(false)
  const [shutdownState, setShutdownState] = useState('')
  const [shutdownPending, setShutdownPending] = useState(false)
  const [shutdownRequested, setShutdownRequested] = useState(false)
  const restartRef = useRef(null)
  // Stop accepted: clear the feedback only when a genuinely new instance answers health.
  const stopRef = useRef(null)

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

  useEffect(() => () => { restartRef.current = null; stopRef.current = null }, [])

  useEffect(() => {
    const stop = stopRef.current
    if (!stop) return
    if (health.error) { stop.sawOffline = true; return }
    const instance = health.data && health.data.instance_id
    if (!instance) return
    if (stop.instanceId ? instance !== stop.instanceId : stop.sawOffline) {
      stopRef.current = null
      setShutdownRequested(false)
      setShutdownState('')
    }
  }, [health.data && health.data.instance_id, health.error])

  const requestRestart = async () => {
    if (restartPending || shutdownPending || !health.data || !health.data.instance_id) return
    const pending = { instanceId: health.data.instance_id }
    restartRef.current = pending
    setShutdownState('')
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

  const requestShutdown = async () => {
    if (shutdownPending || shutdownRequested || restartPending || !health.data) return
    setShutdownPending(true)
    setRestartState('')
    setShutdownState(LANG === 'en' ? 'Requesting service stop…' : '正在请求停止服务…')
    try {
      await ctx.rest('/api/shutdown', { method: 'POST', body: {} })
      restartRef.current = null
      setRestartPending(false)
      stopRef.current = { instanceId: health.data && health.data.instance_id || null, sawOffline:false }
      setShutdownRequested(true)
      const doneMsg = LANG === 'en'
        ? 'Stop requested: in-flight work will finish first, then the service exits. Reopen the Agent or launch eventmem when you need it again.'
        : '已请求停止服务：正在进行的工作会先处理完，然后退出。需要时重新打开 Agent 或启动 eventmem 即可恢复。'
      setShutdownState(doneMsg)
      notify(doneMsg, 'ok')
    } catch (error) {
      stopRef.current = null
      setShutdownRequested(false)
      const detail = msg(error)
      const errMsg = (LANG === 'en' ? 'Stop service request failed' : '停止服务请求失败') + (detail ? `: ${detail}` : '')
      setShutdownState(errMsg)
      notify(errMsg, 'err')
    } finally {
      setShutdownPending(false)
    }
  }

  const refreshAll = useCallback(() => {
    health.reload()
    status.reload()
    configChanged()
  }, [health.reload, status.reload, configChanged])

  const renderControl = drawer => {
    if (drawer.id === 'connection') return jsx(ConnectionStatus, { ctx, health:health.data })
    if (drawer.id === 'schedule') return jsx(Schedule, { ctx, notify })
    if (drawer.id === 'backends' || drawer.pack) return jsx(Backends, { ctx, notify, packName:drawer.pack?.name, createOnly:drawer.mode === 'create', configChanged, onRefreshAll:refreshAll })
    return jsx(Models, { ctx, notify, model:drawer.model, configChanged, status:status.data, onRefreshAll:refreshAll })
  }
  return jsxs('div', {
    className: 'emg em-console', ref: rootRef,
    children: [
      jsx(ConsoleSpaces, { api, t, language:LANG, host:'hermes', mode, setTheme:setMode, cycleTheme, health:health.data, status:status.data,
        offline:Boolean(health.error), restart:requestRestart, restartPending, restartState, shutdown:requestShutdown, shutdownPending, shutdownState, shutdownRequested, notify, configVersion, renderControl,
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
    label: t('记忆后台') + ' · ' + (LANG === 'en' ? 'Archive / Star chart / Dreaming / Settings' : '档案 / 星图 / 梦境 / 设置'),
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
  description: 'eventmem 记忆后台：档案、星图、梦境与设置。',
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
