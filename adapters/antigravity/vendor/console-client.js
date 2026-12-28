/**
 * eventmem / dsh — the memory console, rendered natively in the dsh Web client.
 *
 * This is the Hermes 「记忆后台」 ported to dsh: the same five views (概览 / 后端 / 模型 /
 * 调度 / 日志) over the daemon's own `/api/*` surface, reached through the Host route
 * `/api/eventmem` that `lib/console.js` proxies over the adapter's tunnel.
 *
 * It is a page, not an iframe: the controls use scoped eventmem theme tokens.
 * The console follows the host by default and shares its appearance mode with the graph. The
 * sidebar entry registers into `sidebar.panellist` with order 5 — directly under 插件
 * (order 0) and above 自动化任务 (order 10) — and the page itself occupies the `main`
 * keyed slot under the same id.
 *
 * Plain client module evaluated by the host; the shared Graph block is generated.
 */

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

/* BEGIN GENERATED GRAPH MODULES — tools/build-graph.mjs */
const { createGraphPage } = (() => {
  const modules = Object.assign(Object.create(null), {
    '../theme/tokens': eventmemTheme['./tokens'], '../theme/mode': eventmemTheme['./mode'],
  })
  // shared/graph/model.js
  modules["./model"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    const KINDS = ['决定', '尝试', '结果', '变更', '教训']
    const RELS = ['改变', '否定', '重复', '因为', '细化']
    const UNFILED = '未归类'
    const FACETS = ['date', 'project', 'session']
    const pad = (n) => String(n).padStart(2, '0')
    const localDate = (ts) => new Date(Number(ts) * 1000)
    function dayKey(ts) {
      if (ts == null) return ''
      const d = localDate(ts)
      return Number.isFinite(+d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ''
    }
    function stamp(ts) {
      if (!dayKey(ts)) return '–'
      const d = localDate(ts)
      return `${dayKey(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
    }
    function shortSession(sid) {
      if (!sid) return '无会话'
      const m = /^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(sid)
      if (m) return `${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`
      const uuid = /^(.*?:)(?:session-)?([0-9a-f]{4})[0-9a-f-]*([0-9a-f]{4})$/i.exec(sid)
      return uuid ? `${uuid[1]}${uuid[2]}…${uuid[3]}` : sid
    }
    const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
    function monthDate(month, step = 0) {
      const [y, m] = month.split('-').map(Number)
      const d = new Date(0)
      d.setFullYear(y, m - 1 + step, 1)
      d.setHours(12, 0, 0, 0)
      return d
    }
    function calendarDays(month) {
      const first = monthDate(month)
      first.setDate(1 - (first.getDay() + 6) % 7)
      return Array.from({ length: 42 }, () => {
        const day = dayKey(+first / 1000)
        const n = first.getDate()
        first.setDate(n + 1)
        return { day, n, inMonth: day.startsWith(month + '-') }
      })
    }
    function parseIdSpec(text) {
      const ids = new Set(), bad = []
      const tokens = String(text || '').trim().replace(/\s*([-~–—])\s*(?=#?\d)/g, '$1').split(/[\s,，、;；]+/).filter(Boolean)
      for (const token of tokens) {
        const m = /^#?(\d+)(?:[-~–—]#?(\d+))?$/.exec(token)
        if (!m) { bad.push(token); continue }
        const a = Number(m[1]), b = Number(m[2] ?? m[1])
        if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || Math.abs(b - a) > 2000) { bad.push(token); continue }
        for (let i = Math.min(a, b), end = Math.max(a, b); i <= end; i++) ids.add(i)
      }
      return { ids, bad, numeric: tokens.length > 0 && tokens.every((x) => /^[\d#~–—-]+$/.test(x)) }
    }
    const pairKey = (e) => `${e.src}|${e.dst}`
    const edgeKey = (e) => e.kind === 'none' ? `p|${pairKey(e)}` : `r|${pairKey(e)}|${e.rel}`
    const relKey = (e) => e.kind === 'none' ? 'none' : e.rel
    const freshFilters = () => ({ project: '', date: '', session: '', kinds: null, rels: [] })
    const flip = (list, key) => list.includes(key) ? list.filter((x) => x !== key) : [...list, key]

    function indexGraph(data) {
      const events = (data.events || []).map((ev) => ({ ...ev, date: dayKey(ev.ts), projectKey: ev.project || UNFILED }))
      const byId = new Map(events.map((ev) => [ev.id, ev]))
      const pairByKey = new Map((data.pairs || []).map((p) => [pairKey(p), p]))
      const explicit = new Set()
      const edges = []
      const edgeByKey = new Map(), adjacency = new Map()
      function add(e) {
        if (!byId.has(e.src) || !byId.has(e.dst)) return
        e.key = edgeKey(e)
        edges.push(e)
        edgeByKey.set(e.key, e)
        for (const id of new Set([e.src, e.dst])) {
          let list = adjacency.get(id)
          if (!list) adjacency.set(id, list = [])
          list.push(e)
        }
      }
      for (const e of data.edges || []) {
        const key = pairKey(e)
        explicit.add(key)
        add({ ...e, kind: 'rel', pair: pairByKey.get(key) })
      }
      for (const [key, p] of pairByKey) {
        if (!explicit.has(key)) add({ src: p.src, dst: p.dst, kind: 'none', rel: null, conf: 0, pair: p, edited_ts: p.edited_ts })
      }
      const layoutEdges = edges.filter((e) => e.kind === 'rel')
      return { events, byId, edges, edgeByKey, adjacency, layoutEdges, explicit: layoutEdges.length }
    }
    const facetValue = (ev, facet) => facet === 'project' ? ev.projectKey : ev[facet]
    function filterGraph(graph, filters, mode = 'only', hits = null) {
      const rels = new Set(filters.rels), kinds = filters.kinds == null ? null : new Set(filters.kinds)
      const edges = rels.size ? graph.edges.filter((e) => rels.has(relKey(e))) : graph.edges
      const pool = rels.size ? new Set(edges.flatMap((e) => [e.src, e.dst])) : null
      const active = Boolean(filters.date || filters.project || filters.session || kinds || rels.size || hits)
      const visible = new Set(), matched = new Set(), matchedHits = new Set()
      const facets = Object.fromEntries(FACETS.map((key) => [key, new Map()]))
      for (const ev of graph.events) {
        if ((kinds && !kinds.has(ev.kind)) || (pool && !pool.has(ev.id))) continue
        const missed = FACETS.filter((key) => filters[key] && filters[key] !== facetValue(ev, key))
        if (!missed.length) {
          matched.add(ev.id)
          if (hits?.has(ev.id)) matchedHits.add(ev.id)
          if (!hits || hits.has(ev.id)) visible.add(ev.id)
        }
        if (hits && !hits.has(ev.id)) continue
        if (missed.length > 1) continue
        for (const key of missed.length ? missed : FACETS) {
          const value = facetValue(ev, key)
          if (!value) continue
          const map = facets[key], row = map.get(value)
          if (row) { row.n++; row.last = Math.max(row.last, ev.ts) }
          else map.set(value, { n: 1, last: ev.ts })
        }
      }
      if (mode === 'neighbors' && (active || hits)) {
        const base = hits ? matchedHits : matched
        for (const { src, dst } of edges) if (base.has(src) || base.has(dst)) {
          visible.add(src)
          visible.add(dst)
        }
      }
      return { active, matched, visible, matchedHits, edges, facets }
    }
    function makeGroups(graph, dimension, projects = []) {
      const groups = new Map()
      if (dimension === 'project') for (const project of projects) groups.set(project.name, { key: project.name, label: project.name, atoms: [], project })
      for (const ev of graph.events) {
        const key = facetValue(ev, dimension)
        if (!key) continue
        if (!groups.has(key)) groups.set(key, { key, label: key, atoms: [] })
        groups.get(key).atoms.push(ev)
      }
      return [...groups.values()].sort((a, b) => dimension === 'date' ? b.key.localeCompare(a.key) : a.key.localeCompare(b.key))
    }

    module.exports = { KINDS, RELS, UNFILED, dayKey, stamp, shortSession, monthKey, monthDate, calendarDays,
      parseIdSpec, pairKey, relKey, freshFilters, flip, indexGraph, filterGraph, makeGroups, facetValue }
    return module.exports
  })()
  // shared/graph/canvas.js
  modules["./canvas"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    // One world, one CSS-pixel camera, and one DPR-scaled canvas. Layout and spatial
    // indices only rebuild on data changes; the renderer sleeps when the scene settles.
    const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))
    const WORLD_CELL = 128
    const EDGE_BEND = 102
    const OUTER_SCALE = .38
    const OUTER_SAFE = Object.freeze({ top: 100, bottom: 92, left: 92, right: 48 })
    const OUTER_FONT = '500 11px ui-monospace, Consolas, monospace'
    const TAU = Math.PI * 2
    const FOCUS_DIAMETER = .54
    const OUTER_PAD = 6
    const POINT_ANGLES = Array.from({ length: 12 }, (_, i) => [Math.cos(i * Math.PI / 12), Math.sin(i * Math.PI / 12)])
    const STAR_PAD = 42
    const LOCAL_LIMIT = 8192
    const POSITION_V1_Z = 2 ** -40
    const POSITION_V1_UNIT = 32
    const LEGACY_UNIT = 32
    const LIMITS = Object.freeze({ localStars: 1450, outerStars: 540, localEdges: 220, incidentEdges: 180, relationLabels: 30, groupLabels: 34, halos: 1990 })
    const SPRITES = new WeakMap()
    const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'
    const ENTRANCE_MS = 520, EXIT_MS = 220, FLIGHT_MS = 520, POINTER_MS = 300, BREATHE_MS = 620
    const SNAP_PICK_R = 14, SNAP_PICK_HYSTERESIS = 16, MAGNET_PULL_R = 34
    const MIN_ZOOM = .035, MAX_ZOOM = 6
    // Light-mode dial ticks: the spec's slate, not a dimmed text ink.
    const PAPER_DIAL = 'rgba(15, 23, 42, 0.16)'
    const CAMERA_SNAP_PX = .05, CAMERA_SNAP_ZOOM = .0005
    const SCAN = Object.freeze({ localStars: 4500, outerStars: 2600, localEdges: 1800, incidentEdges: 1200, groups: 220 })
    const KIND = { '决定': 'decision', '尝试': 'attempt', '结果': 'result', '变更': 'change', '教训': 'lesson' }
    const EMPTY = Object.freeze({})
    const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
    const compare = (a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
    const finite = Number.isFinite
    // Filtering swaps every edge object, so fade state must key on data, not identity.
    // Prefer the model's own key and only rebuild one when a caller omits it.
    const linkKey = edge => edge?.key ||
      (edge?.kind === 'none' || !edge?.rel ? `p|${edge?.src}|${edge?.dst}` : `r|${edge?.src}|${edge?.dst}|${edge?.rel}`)

    // atom_pos has no version field. V1 reserves one exact binary z near zero,
    // so an old client sees a normal XY-plane point in its own lattice units.
    // JS JSON -> Python float -> SQLite REAL -> JSON preserves this binary value.
    // Scaling by a power of two is reversible for regular CSS-world positions.
    // Legacy xyz are a view-only projection; opening either version writes nothing.
    function encodePosition(id, x, y) {
      if (!finite(x) || !finite(y) || Math.abs(x) > LOCAL_LIMIT || Math.abs(y) > LOCAL_LIMIT) {
        throw new RangeError('Canvas position is outside the finite V1 domain')
      }
      return { id, x: x / POSITION_V1_UNIT, y: -y / POSITION_V1_UNIT, z: POSITION_V1_Z }
    }

    function decodePosition(row) {
      if (!row || !finite(row.x) || !finite(row.y) || !finite(row.z)) return null
      if (row.z === POSITION_V1_Z) {
        const x = row.x * POSITION_V1_UNIT, y = -row.y * POSITION_V1_UNIT
        return Math.abs(x) <= LOCAL_LIMIT && Math.abs(y) <= LOCAL_LIMIT ? { version: 1, x, y } : null
      }
      return {
        version: 0,
        x: clamp((row.x + row.z * .29) * LEGACY_UNIT, -LOCAL_LIMIT, LOCAL_LIMIT),
        y: clamp((-row.y + row.z * .44) * LEGACY_UNIT, -LOCAL_LIMIT, LOCAL_LIMIT),
      }
    }

    class Grid {
      constructor(size) { this.size = size; this.rows = new Map() }
      add(item, x0, y0, x1 = x0, y1 = y0) {
        const size = this.size
        for (let y = Math.floor(y0 / size); y <= Math.floor(y1 / size); y++) {
          let row = this.rows.get(y)
          if (!row) this.rows.set(y, row = new Map())
          for (let x = Math.floor(x0 / size); x <= Math.floor(x1 / size); x++) {
            let bin = row.get(x)
            if (!bin) row.set(x, bin = [])
            bin.push(item)
          }
        }
      }
      scan(x0, y0, x1, y1, visit) {
        const size = this.size
        const loX = Math.floor(x0 / size), hiX = Math.floor(x1 / size)
        const loY = Math.floor(y0 / size), hiY = Math.floor(y1 / size)
        const scanRow = row => {
          if (hiX - loX < row.size) {
            for (let x = loX; x <= hiX; x++) {
              const bin = row.get(x)
              if (bin) for (const item of bin) if (visit(item) === false) return false
            }
          } else {
            for (const [x, bin] of row) {
              if (x < loX || x > hiX) continue
              for (const item of bin) if (visit(item) === false) return false
            }
          }
        }
        if (hiY - loY < this.rows.size) {
          for (let y = loY; y <= hiY; y++) {
            const row = this.rows.get(y)
            if (row && scanRow(row) === false) return
          }
        } else {
          for (const [y, row] of this.rows) {
            if (y >= loY && y <= hiY && scanRow(row) === false) return
          }
        }
      }
    }

    function shortText(value, limit) {
      const text = String(value ?? '').trim().replace(/\s+/g, ' ')
      if (text.length <= limit) return text
      // Avoid cutting a UTF-16 surrogate pair in half; labels are intentionally short.
      const end = /[\uD800-\uDBFF]/.test(text[limit - 1]) ? limit - 1 : limit
      return text.slice(0, end) + '…'
    }

    function idSet(ids) { return ids instanceof Set ? ids : new Set(ids || []) }

    function sameIds(a, b) {
      if (a === b) return true
      if (a == null || b == null) return false
      const left = idSet(a), right = idSet(b)
      if (left.size !== right.size) return false
      for (const id of left) if (!right.has(id)) return false
      return true
    }

    function seededUnit(value, salt) {
      const text = String(value)
      let bits = salt
      for (let i = 0; i < text.length; i++) bits = Math.imul(bits ^ text.charCodeAt(i), 16777619)
      bits = Math.imul(bits ^ (bits >>> 16), 2246822507)
      return ((bits ^ (bits >>> 13)) >>> 0) / 2 ** 32
    }

    function spiralPoint(group, arm, t, angularJitter = 0, radialJitter = 0) {
      const angle = group.phase + arm * Math.PI + group.sweep * t + angularJitter
      // `spread` widens the outer lanes of a crowded galaxy. It scales the spiral's
      // outer radius, so the marks really do occupy more room instead of only
      // carrying a bigger number in the layout.
      const outer = .95 * (group.spread || 1)
      const r = group.radius * (group.inner * Math.exp(Math.log(outer / group.inner) * t) + radialJitter)
      return { x: r * Math.cos(angle), y: r * Math.sin(angle) }
    }

    function measureFocus(group) {
      const nominal = group.stars.length > 1 ? group.stars : null
      if (!nominal) return { x: 0, y: 0, diameter: group.radius * 1.5, spanX: group.radius * 1.5 }
      const mins = POINT_ANGLES.map(() => Infinity), maxs = POINT_ANGLES.map(() => -Infinity)
      let top = Infinity, bottom = -Infinity
      for (const { baseX, baseY } of nominal) {
        top = Math.min(top, baseY); bottom = Math.max(bottom, baseY)
        POINT_ANGLES.forEach(([dx, dy], i) => {
          const p = baseX * dx + baseY * dy
          mins[i] = Math.min(mins[i], p); maxs[i] = Math.max(maxs[i], p)
        })
      }
      return { x: (mins[0] + maxs[0]) / 2, y: (top + bottom) / 2,
        diameter: Math.max(...maxs.map((p, i) => p - mins[i])), spanX: maxs[0] - mins[0] }
    }

    function buildLayout(scene = EMPTY) {
      const positions = scene.positions instanceof Map ? scene.positions : new Map((scene.positions || []).map(p => [p.id, p]))
      const events = new Map((scene.events || []).map(event => [event.id, event]))
      const visibleIds = scene.visibleIds == null ? null : idSet(scene.visibleIds)
      const groups = [], byGroup = new Map(), byId = new Map(), adjacency = new Map(), pairAdjacency = new Map()
      const assign = (id, label, ids, keepEmpty = false) => {
        if (byGroup.has(id)) return
        const members = [...new Set(ids)].filter(member => events.has(member) && !byId.has(member)).sort((a, b) => {
          const ta = events.get(a).ts, tb = events.get(b).ts
          return (finite(ta) ? ta : 0) - (finite(tb) ? tb : 0) || compare(a, b)
        })
        if (!members.length && !keepEmpty) return
        // The fixed logarithmic lanes are chronological; seeded scatter is optical
        // thickness, not a force simulation that would change on filters or redraw.
        const radius = clamp(94 + Math.sqrt(members.length) * 5.3, 110, 165)
        // Density is a property of the galaxy, not of the current filter: the count is
        // the full membership, so toggling kinds never resizes or reseeds the marks.
        const densityScale = clamp(1 / Math.pow(Math.max(members.length, 40) / 40, .28), .46, 1)
        // `radius` is the nominal lane radius: it sizes the pitch between galaxies and
        // the inner lane, so it must not absorb density. `spread` widens the outer
        // lanes of a crowded galaxy, and `extent` is the one true drawn reach derived
        // from it — every dial ring, guide circle, cloud and fit frames with `extent`.
        const spread = 1 + (1 - densityScale) * .55
        const group = { id, label: shortText(label ?? id, 32), x: 0, y: 0, radius,
          densityScale, spread, arms: members.length > 2 ? 2 : 1,
          phase: -.76 + (seededUnit(id, 2166136261) - .5) * .6,
          inner: members.length <= 3 ? .43 : .20, sweep: members.length <= 3 ? Math.PI : 4.82,
          stars: [], visibleCount: 0, peakDegree: 0, reach: 1,
          starGrid: new Grid(WORLD_CELL), edgeGrid: new Grid(WORLD_CELL * 2), longEdges: [] }
        groups.push(group); byGroup.set(id, group)
        for (let n = 0; n < members.length; n++) {
          const member = members[n], event = events.get(member), kind = String(event.kind ?? '')
          const arm = n % group.arms, row = Math.floor(n / group.arms)
          const count = Math.ceil((members.length - arm) / group.arms)
          const t = count === 1 ? (members.length > 1 ? .52 : .13) : (row + arm * .14) / (count - 1 + arm * .14)
          const jitter = Math.min(1, members.length / 18)
          // Dense galaxies spread their seeded scatter wider across the lane so the
          // micro-stars stay granular instead of collapsing onto one arc. Angular
          // scatter stays put: it is what keeps each arm reading as one lane.
          const widen = 1 + (1 - densityScale) * 1.6
          const { x: baseX, y: baseY } = spiralPoint(group, arm, t,
            (seededUnit(member, 3977415923) - .5) * .43 * jitter,
            (seededUnit(member, 3266489917) - .5) * .19 * jitter * widen)
          const saved = decodePosition(positions.get(member))
          const star = {
            id: member, group, kind: KIND[kind] || kind,
            baseX, baseY, localX: saved ? saved.x : baseX, localY: saved ? saved.y : baseY,
            x: 0, y: 0, degree: 0, pinned: !!saved, visible: !visibleIds || visibleIds.has(member),
          }
          if (star.visible) group.visibleCount++
          byId.set(member, star); group.stars.push(star)
          group.reach = Math.max(group.reach, Math.hypot(baseX, baseY) / group.radius)
        }
        // One extent owns the dial, the guide circle, the satellite cloud and the
        // search framing, so a crowded galaxy cannot paint wider than it is measured.
        group.extent = group.radius * Math.max(group.reach, .95)
      }
      for (const group of scene.groups || []) assign(group.id, group.label, group.ids || [], true)
      let ungrouped = '__eventmem_canvas_ungrouped__'
      while (byGroup.has(ungrouped)) ungrouped += '_'
      assign(ungrouped, '未分组', [...events.keys()])

      // Stable centers do not depend on which group is now magnified. Only the
      // chosen group is full-size, so keep a compact pitch based on the typical
      // group, rather than letting the biggest project push every satellite away.
      const radii = groups.filter(group => group.stars.length).map(group => group.radius).sort((a, b) => a - b)
      const pitch = (radii[Math.floor(radii.length / 2)] || 110) * 1.29 + 12
      const phase = -GOLDEN_ANGLE - .14
      groups.forEach((group, i) => {
        const r = pitch * Math.sqrt(i)
        group.x = r * Math.cos(i * GOLDEN_ANGLE + phase)
        group.y = r * Math.sin(i * GOLDEN_ANGLE + phase)
      })
      const add = (map, id, link) => {
        let links = map.get(id)
        if (!links) map.set(id, links = [])
        links.push(link)
      }
      const makeLinks = (rows, pair, neighbors) => {
        const links = []
        for (const edge of rows || []) {
          const a = byId.get(edge.src), b = byId.get(edge.dst)
          if (!a || !b || a === b) continue
          const link = { edge, a, b, pair, key: linkKey(edge) }
          links.push(link)
          add(neighbors, a.id, link); add(neighbors, b.id, link)
        }
        return links
      }
      const links = makeLinks(scene.edges, false, adjacency).concat(makeLinks(scene.pairs, true, pairAdjacency))
      const visibleKeys = new Set(links.map(link => link.key))
      // Filtering never removes geometry mid-flight: every edge that the unfiltered
      // graph knows about stays drawable, and the renderer only fades its alpha out.
      // These links are deliberately kept out of adjacency/edge indices so pointer
      // semantics and edge budgets still describe what is actually visible.
      const allLinks = [], allByKey = new Map()
      if (scene.allEdges) {
        for (const edge of scene.allEdges) {
          const a = byId.get(edge.src), b = byId.get(edge.dst)
          if (!a || !b || a === b) continue
          const key = linkKey(edge)
          if (allByKey.has(key)) continue
          const link = { edge, a, b, key, pair: edge.kind === 'none' || !edge.rel }
          allLinks.push(link); allByKey.set(key, link)
        }
      }
      // Keep the eight smallest local neighbor IDs per star; bounded storage and a
      // single edge pass, even with hubs. The bounded pull is based on the full
      // relationship data rather than whichever relationships a filter displays.
      const layoutNeighbors = new Map()
      const addNeighbor = (from, other) => {
        let row = layoutNeighbors.get(from.id)
        if (!row) layoutNeighbors.set(from.id, row = [])
        const i = row.findIndex(x => compare(x.id, other.id) >= 0)
        if (i < 0) { if (row.length < 8) row.push(other); return }
        if (row[i].id === other.id) return
        row.splice(i, 0, other)
        if (row.length > 8) row.pop()
      }
      for (const edge of scene.layoutEdges || scene.edges || []) {
        const a = byId.get(edge.src), b = byId.get(edge.dst)
        if (!a || !b || a === b) continue
        a.group.peakDegree = Math.max(a.group.peakDegree, ++a.degree)
        b.group.peakDegree = Math.max(b.group.peakDegree, ++b.degree)
        if (a.group === b.group) { addNeighbor(a, b); addNeighbor(b, a) }
      }
      for (const star of byId.values()) {
        if (star.pinned) continue
        let x = 0, y = 0, count = 0
        for (const other of layoutNeighbors.get(star.id) || []) {
          x += other.baseX - star.baseX; y += other.baseY - star.baseY
          count++
        }
        if (count) {
          const norm = Math.hypot(x, y)
          const gain = Math.min(.19 / count, 8 / (norm || 1))
          star.localX += x * gain; star.localY += y * gain
        }
      }
      const starGrid = new Grid(WORLD_CELL), outerStarGrid = new Grid(WORLD_CELL), groupGrid = new Grid(WORLD_CELL * 2)
      for (const group of groups) {
        group.focusGeometry = measureFocus(group)
        const r = (group.extent || group.radius) * OUTER_SCALE
        if (group.visibleCount) groupGrid.add(group, group.x - r, group.y - r, group.x + r, group.y + r)
        for (const star of group.stars) {
          star.x = group.x + star.localX; star.y = group.y + star.localY
          if (star.visible) {
            starGrid.add(star, star.x, star.y)
            outerStarGrid.add(star, projectX(star, null), projectY(star, null))
            group.starGrid.add(star, star.x, star.y)
          }
        }
      }
      const indexLink = link => {
        const { a, b } = link
        if (!a.visible || !b.visible || a.group !== b.group) return
        const box = curveBounds(curveFor(link))
        // A deliberately displaced star or huge galaxy can produce very long edges.
        // Put them in a sparse side list instead of filling the entire bounding box.
        if (Math.max(box.x1 - box.x0, box.y1 - box.y0) > 640) a.group.longEdges.push(link)
        else a.group.edgeGrid.add(link, box.x0, box.y0, box.x1, box.y1)
      }
      for (const link of links) indexLink(link)
      return { groups, byGroup, byId, adjacency, pairAdjacency, starGrid, outerStarGrid, groupGrid, links, allLinks, allByKey, visibleKeys, showPairs: !!scene.showPairs, showLabels: !!scene.showLabels }
    }

    // Mini galaxies use actual star positions with a smaller visual scale. Their
    // own spatial index and shared projection keep links, dots and picking aligned.
    const projectX = (star, focus) => star.group === focus ? star.x : star.group.x + star.localX * OUTER_SCALE
    const projectY = (star, focus) => star.group === focus ? star.y : star.group.y + star.localY * OUTER_SCALE

    function curveFor({ a, b }, focus = a.group) {
      const x0 = projectX(a, focus), y0 = projectY(a, focus), x3 = projectX(b, focus), y3 = projectY(b, focus)
      const dx = x3 - x0, dy = y3 - y0, len = Math.hypot(dx, dy) || 1
      // Offset both cubic control points, so a thread sweeps across the arm instead
      // of turning at the endpoints. Reversed records trace the same geometry.
      const bend = Math.min(EDGE_BEND, len * .49) * (compare(a.id, b.id) < 0 ? 1 : -1)
      const nx = -dy / len * bend, ny = dx / len * bend
      return { x0, y0, x1: x0 + dx * .24 + nx, y1: y0 + dy * .24 + ny,
        x2: x0 + dx * .76 + nx, y2: y0 + dy * .76 + ny, x3, y3 }
    }

    function curveBounds(c) {
      return { x0: Math.min(c.x0, c.x1, c.x2, c.x3), y0: Math.min(c.y0, c.y1, c.y2, c.y3),
        x1: Math.max(c.x0, c.x1, c.x2, c.x3), y1: Math.max(c.y0, c.y1, c.y2, c.y3) }
    }

    function viewFor(camera, width, height) {
      const { x, y, zoom } = camera
      const ox = width * .5 - x * zoom, oy = height * .5 - y * zoom
      return { width, height, ox, oy, zoom, x0: -ox / zoom, y0: -oy / zoom, x1: (width - ox) / zoom, y1: (height - oy) / zoom }
    }

    const overlaps = (a, b, pad = 0) => a.x0 <= b.x1 + pad && a.x1 >= b.x0 - pad && a.y0 <= b.y1 + pad && a.y1 >= b.y0 - pad
    const containsBounds = (a, b) => b.x0 >= a.x0 && b.y0 >= a.y0 && b.x1 <= a.x1 && b.y1 <= a.y1
    const containsPoint = (rect, x, y, pad = 0) => x >= rect.x0 + pad && x <= rect.x1 - pad && y >= rect.y0 + pad && y <= rect.y1 - pad

    function outerSafeBounds(width, height, hud = EMPTY) {
      return { x0: Math.max(OUTER_SAFE.left, hud.left || 0), y0: Math.max(OUTER_SAFE.top, hud.top || 0),
        x1: width - OUTER_SAFE.right, y1: height - Math.max(OUTER_SAFE.bottom, hud.bottom || 0) }
    }

    function measureHud(canvasRect, hud = EMPTY, scaleX = 1, scaleY = 1) {
      const topEdge = element => element ? (element.getBoundingClientRect().bottom - canvasRect.top) * scaleY + 4 : 0
      return {
        top: Math.max(OUTER_SAFE.top, topEdge(hud.context), topEdge(hud.command)),
        left: Math.max(OUTER_SAFE.left, hud.back ? (hud.back.getBoundingClientRect().right - canvasRect.left) * scaleX + 4 : 0),
        bottom: Math.max(OUTER_SAFE.bottom, hud.dock ? (canvasRect.top + canvasRect.height - hud.dock.getBoundingClientRect().top) * scaleY + 4 : 0),
      }
    }

    function outerTitle(group) {
      const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(group.id))
      return `${date ? `${date[1]}.${date[2]}` : shortText(group.label, 18)} · ${group.visibleCount}`
    }

    function outerCloudGeometry(ctx, group, x, y, zoom) {
      const r = Math.max(10, (group.extent || group.radius) * OUTER_SCALE * zoom * 1.1)
      const title = outerTitle(group), yLabel = y + r + 12
      const labelHalf = ctx.measureText(title).width * .5 + 4
      const half = Math.max(r + OUTER_PAD, labelHalf)
      return { group, x, y, r, title, yLabel, bounds: { x0: x - half, y0: y - r - OUTER_PAD, x1: x + half, y1: yLabel + 8 } }
    }

    // Hot outer endpoints are still individual graph points, but cannot be drawn
    // or hit in the HUD region, even if the underlying focus-to-outer edge is visible.
    function outerFitsStar(frame, star, x, y, pad = 2) {
      return frame.outerGroups.has(star.group.id) && containsPoint(frame.outerSafe, x, y, pad)
    }

    function drawChartGuide(ctx, group, view, palette) {
      if (!group?.stars.length) return
      const { ox, oy, zoom, width, height } = view
      const x = group.x * zoom + ox, y = group.y * zoom + oy, r = (group.extent || group.radius) * zoom
      if (r < 12 || !overlaps({ x0: x - r, y0: y - r, x1: x + r, y1: y + r }, { x0: 0, y0: 0, x1: width, y1: height })) return
      ctx.globalAlpha = 1
      ctx.lineWidth = .65
      ctx.strokeStyle = palette.guide || palette.muted
      if (!palette.guide) ctx.globalAlpha = .07
      ctx.setLineDash?.([2, 5])
      ctx.beginPath()
      const segments = clamp(Math.ceil(r / 5), 18, 56)
      for (let arm = 0; arm < group.arms; arm++) {
        for (let n = 0; n <= segments; n++) {
          const p = spiralPoint(group, arm, n / segments)
          if (n) ctx.lineTo(x + p.x * zoom, y + p.y * zoom)
          else ctx.moveTo(x + p.x * zoom, y + p.y * zoom)
        }
      }
      ctx.stroke()
      ctx.setLineDash?.([])
      ctx.strokeStyle = palette.mark || palette.muted
      ctx.globalAlpha = palette.mark ? 1 : .12
      ctx.beginPath()
      const angleSpan = Math.min(.13, 16 / r)
      for (let i = 0; i < 4; i++) {
        const cardinal = i * Math.PI / 2
        // Two short arcs separated by a gap for the cardinal mark. No full orbit.
        for (const side of [-1, 1]) {
          const start = cardinal + side * Math.min(.14, 8 / r)
          const end = start + side * angleSpan
          const from = Math.min(start, end), to = Math.max(start, end)
          ctx.moveTo(x + r * Math.cos(from), y + r * Math.sin(from))
          ctx.arc(x, y, r, from, to)
        }
        const px = x + r * Math.cos(cardinal), py = y + r * Math.sin(cardinal)
        ctx.moveTo(px - 3, py); ctx.lineTo(px + 3, py)
        ctx.moveTo(px, py - 3); ctx.lineTo(px, py + 3)
      }
      ctx.stroke()
    }

    function drawOuterCorners(ctx, { x, y, r }, palette) {
      const limit = r + OUTER_PAD - .5, length = 6
      ctx.globalAlpha = .72
      ctx.strokeStyle = palette.outer || palette.muted
      ctx.lineWidth = 1
      ctx.beginPath()
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
        const px = x + dx * limit, py = y + dy * limit
        ctx.moveTo(px - dx * length, py); ctx.lineTo(px, py); ctx.lineTo(px, py - dy * length)
      }
      ctx.stroke()
    }

    function drawOuterStars(ctx, layout, frame, focus, palette) {
      if (!frame.outerGroups.size) return
      const { outerSafe: safe, view: { ox, oy, zoom }, visited, stats } = frame
      const clouds = [[], []], bins = new Set()
      layout.outerStarGrid.scan((safe.x0 - ox) / zoom, (safe.y0 - oy) / zoom, (safe.x1 - ox) / zoom, (safe.y1 - oy) / zoom, star => {
        visited.outerStars++
        const outer = frame.outerGroups.get(star.group.id)
        if (outer) {
          const x = projectX(star, focus) * zoom + ox, y = projectY(star, focus) * zoom + oy
          // A far-away manually dragged atom does not stretch the tiny overview
          // cloud; its real coordinates are again visible when that group is open.
          if (containsPoint(safe, x, y, 2) && (x - outer.x) ** 2 + (y - outer.y) ** 2 <= outer.r ** 2) {
            const cell = `${Math.floor(x / 2)},${Math.floor(y / 2)}`
            if (!bins.has(cell)) {
              bins.add(cell)
              clouds[Number(outer.bright)].push({ x, y, r: Math.min(1.65, 1.05 + Math.log2(star.degree + 1) * .12) })
              stats.outerStars++
            }
          }
        }
        return stats.outerStars < LIMITS.outerStars && visited.outerStars < SCAN.outerStars
      })
      ctx.fillStyle = palette.outer || palette.muted
      for (let i = 0; i < clouds.length; i++) {
        if (!clouds[i].length) continue
        ctx.globalAlpha = i ? .72 : .44
        ctx.beginPath()
        for (const { x, y, r } of clouds[i]) {
          ctx.moveTo(x + r, y)
          if (ctx.ellipse) ctx.ellipse(x, y, r, r * .65, 0, 0, TAU)
          else ctx.arc(x, y, r, 0, TAU)
        }
        ctx.fill()
      }
      for (const outer of frame.outerGroups.values()) {
        // A satellite orbit is chart ink. Paper mode must never paint the console's
        // near-black text ink, so it borrows the weak slate the labels already use.
        ctx.strokeStyle = palette.dark ? palette.text || palette.muted : palette.gray || palette.muted
        ctx.lineWidth = .7
        ctx.globalAlpha = outer.bright ? .25 : .13; ctx.setLineDash?.([2, 5]); ctx.beginPath()
        ctx.arc(outer.x, outer.y, outer.r + 3, 0, TAU); ctx.stroke(); ctx.setLineDash?.([])
        if (outer.bright) drawOuterCorners(ctx, outer, palette)
      }
    }

    function screenCurve(c, view) {
      const { ox, oy, zoom } = view
      return { x0: c.x0 * zoom + ox, y0: c.y0 * zoom + oy, x1: c.x1 * zoom + ox, y1: c.y1 * zoom + oy,
        x2: c.x2 * zoom + ox, y2: c.y2 * zoom + oy, x3: c.x3 * zoom + ox, y3: c.y3 * zoom + oy }
    }

    function cubicAt(c, t) {
      const q = 1 - t, a = q ** 3, b = 3 * q * q * t, d = 3 * q * t * t, e = t ** 3
      return { x: a * c.x0 + b * c.x1 + d * c.x2 + e * c.x3, y: a * c.y0 + b * c.y1 + d * c.y2 + e * c.y3 }
    }

    function getHighlights(layout, selection, hoverId, focusId, hoverWeights = new Map()) {
      const selected = idSet(selection.ids), semantic = idSet(selection.semanticIds)
      const anchors = new Set()
      const anchorWeights = new Map(hoverWeights)
      for (const [id, weight] of hoverWeights) if (weight > 0) anchors.add(id)
      for (const id of selection.anchorIds ?? (selection.primaryId != null ? [selection.primaryId] : selected.size === 1 ? selected : [])) {
        anchors.add(id)
        anchorWeights.set(id, 1)
        if (anchors.size >= 16) break
      }
      const neighbors = new Set(), neighborWeights = new Map(), edgeWeights = new Map(), incident = [], seen = new Set()
      let scanned = 0
      scans: for (const [adjacency, pair] of [[layout.adjacency, false], [layout.pairAdjacency, true]]) {
        for (const id of anchors) {
          if (pair && !layout.showPairs && !(hoverWeights.get(id) > 0)) continue
          const star = layout.byId.get(id)
          if (!star?.visible) continue
          for (const link of adjacency.get(id) || []) {
            if (++scanned > SCAN.incidentEdges) break scans
            const other = link.a === star ? link.b : link.a
            if (!other.visible) continue
            neighbors.add(other.id)
            const weight = anchorWeights.get(id) || 0
            neighborWeights.set(other.id, Math.max(neighborWeights.get(other.id) || 0, weight))
            edgeWeights.set(link, Math.max(edgeWeights.get(link) || 0, weight))
            if (seen.has(link)) continue
            if (star.group.id !== focusId && other.group.id !== focusId) continue
            seen.add(link); incident.push(link)
          }
        }
      }
      return { selected, semantic, neighbors, neighborWeights, edgeWeights, incident, seen, scanned: Math.min(scanned, SCAN.incidentEdges) }
    }

    // Exact CSS easing curve, solved in x so all layers share the same timeline.
    function easeUnfold(x) {
      x = clamp(x, 0, 1)
      let lo = 0, hi = 1, t = x
      for (let i = 0; i < 10; i++) {
        const q = 1 - t
        const bx = 3 * q * q * t * .16 + 3 * q * t * t * .3 + t * t * t
        if (bx < x) lo = t; else hi = t
        t = (lo + hi) / 2
      }
      const q = 1 - t
      return 3 * q * q * t + 3 * q * t * t + t * t * t
    }

    // Visual coordinates are the single source for drawing, picking, box selection,
    // curve endpoints and hover previews. No camera or stored coordinates are changed.
    function projectStar(star, focus, view, effects = EMPTY) {
      const { ox, oy, zoom } = view
      const isFocus = star.group === focus
      let x = projectX(star, focus), y = projectY(star, focus)
      if (isFocus) {
        const unfold = effects.unfold == null ? 1 : effects.unfold
        const delay = seededUnit(star.id, 15731) * .09
        const p = clamp((unfold - delay) / (1 - delay), 0, 1)
        const scale = (.38 + .62 * p) * (effects.pulse || 1)
        const angle = -(effects.closing ? 22 * Math.PI / 180 : .85) * (1 - p)
        const dx = x - focus.x, dy = y - focus.y
        x = focus.x + (dx * Math.cos(angle) - dy * Math.sin(angle)) * scale
        y = focus.y + (dx * Math.sin(angle) + dy * Math.cos(angle)) * scale
      }
      return { x: x * zoom + ox, y: y * zoom + oy }
    }

    function visualCurve(link, focus, view, effects) {
      const c = screenCurve(curveFor(link, focus), view)
      const a = projectStar(link.a, focus, view, effects), b = projectStar(link.b, focus, view, effects)
      const ax = a.x - c.x0, ay = a.y - c.y0, bx = b.x - c.x3, by = b.y - c.y3
      return { x0: a.x, y0: a.y, x1: c.x1 + ax * .76 + bx * .24, y1: c.y1 + ay * .76 + by * .24,
        x2: c.x2 + ax * .24 + bx * .76, y2: c.y2 + ay * .24 + by * .76, x3: b.x, y3: b.y }
    }

    function pathCurve(ctx, c, t = 1) {
      ctx.moveTo(c.x0, c.y0)
      if (t >= 1) { ctx.bezierCurveTo(c.x1, c.y1, c.x2, c.y2, c.x3, c.y3); return }
      // First half of a de Casteljau split, exactly tracing t = 0…t.
      const lerp = (a, b) => a + (b - a) * t
      const x1 = lerp(c.x0, c.x1), y1 = lerp(c.y0, c.y1)
      const x2 = lerp(c.x1, c.x2), y2 = lerp(c.y1, c.y2)
      const x3 = lerp(c.x2, c.x3), y3 = lerp(c.y2, c.y3)
      const x12 = lerp(x1, x2), y12 = lerp(y1, y2)
      const x23 = lerp(x2, x3), y23 = lerp(y2, y3)
      ctx.bezierCurveTo(x1, y1, x12, y12, lerp(x12, x23), lerp(y12, y23))
    }

    function drawAstrolabe(ctx, group, view, palette, effects = EMPTY) {
      if (!group?.stars.length) return
      const { ox, oy, zoom, width, height } = view
      const progress = effects.unfold == null ? 1 : effects.unfold
      const dial = effects.dial || EMPTY, scale = (.68 + .32 * progress) * (dial.scale || 1)
      const x = (dial.x ?? group.x) * zoom + ox
      const y = (dial.y ?? group.y) * zoom + oy
      const r = ((dial.r ?? (group.extent || group.radius)) * zoom + 12) * scale
      if (r < 12 || !overlaps({ x0: x-r-25, y0: y-r-25, x1: x+r+25, y1: y+r+25 }, { x0: 0, y0: 0, x1: width, y1: height })) return
      const angle = (dial.angle || 0) - 42 * Math.PI / 180 * (1 - progress)
      // The paper chart wants a slate dial, not ink-black. This literal is the spec's
      // rgba(15, 23, 42, 0.16) at full strength; dark mode keeps the old text ink scale.
      const paper = !palette.dark
      const color = paper ? PAPER_DIAL : palette.text || palette.muted
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = .7
      ctx.globalAlpha = (paper ? 1 : .24) * (.3 + .7 * progress)
      ctx.beginPath()
      for (let i = 0; i < 12; i++) {
        const a = angle + i * TAU / 12, b = a + TAU / 12 * .76
        ctx.moveTo(x + r * Math.cos(a), y + r * Math.sin(a)); ctx.arc(x, y, r, a, b)
      }
      ctx.stroke()
      ctx.beginPath()
      for (let i = 0; i < 360; i++) {
        const a = angle + i * Math.PI / 180, len = i % 30 === 0 ? 7 : i % 5 === 0 ? 3.5 : 1.5
        const cos = Math.cos(a), sin = Math.sin(a)
        ctx.moveTo(x + (r + 2) * cos, y + (r + 2) * sin); ctx.lineTo(x + (r + 2 + len) * cos, y + (r + 2 + len) * sin)
      }
      ctx.stroke()
      ctx.font = '500 9px ui-monospace, Consolas, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      // The paper dial ink is already the spec's 0.16; scaling it down again left the
      // cardinal digits at 0.06, i.e. invisible. Dark mode keeps its text-ink scale.
      ctx.globalAlpha = (palette.dark ? .46 : 1) * (.3 + .7 * progress)
      for (let i = 0; i < 4; i++) {
        const a = angle - Math.PI / 2 + i * Math.PI / 2
        ctx.fillText(['00', '90', '180', '270'][i], x + (r + 18) * Math.cos(a), y + (r + 18) * Math.sin(a))
      }
      const inner = r * .88, rotation = 24 * Math.PI / 180 * (1 - progress)
      ctx.globalAlpha = (palette.dark ? .12 : 1) * progress; ctx.setLineDash?.([2, 6]); ctx.beginPath()
      ctx.arc(x, y, inner, rotation, rotation + TAU); ctx.stroke(); ctx.setLineDash?.([])
    }

    function pathArrow(ctx, c) {
      const p = cubicAt(c, .76), previous = cubicAt(c, .73)
      const dx = p.x - previous.x, dy = p.y - previous.y, d = Math.hypot(dx, dy)
      if (d < .4) return
      // An unfilled, sharp chevron points from src to dst along the local tangent.
      const tx = dx / d, ty = dy / d, x = p.x - tx * 4.8, y = p.y - ty * 4.8
      ctx.moveTo(x - ty * 2.5, y + tx * 2.5); ctx.lineTo(p.x, p.y); ctx.lineTo(x + ty * 2.5, y - tx * 2.5)
    }

    // Edge picking is over short curve segments, not the curve's whole bounding box.
    // Clip line segments before indexing: a cross-group link can span many canvases.
    function clipLine(ax, ay, bx, by, width, height, pad = 6) {
      const dx = bx - ax, dy = by - ay
      let lo = 0, hi = 1
      for (const [d, n] of [[-dx, ax + pad], [dx, width + pad - ax], [-dy, ay + pad], [dy, height + pad - ay]]) {
        if (!d) { if (n < 0) return null; continue }
        const t = n / d
        if (d < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t)
        if (lo > hi) return null
      }
      return { ax: ax + lo * dx, ay: ay + lo * dy, bx: ax + hi * dx, by: ay + hi * dy }
    }

    function indexCurve(grid, c, edge, width, height, progress = 1) {
      if (progress <= 0) return
      const span = Math.hypot(c.x3 - c.x0, c.y3 - c.y0)
      const n = clamp(Math.ceil(span / 28), 10, 48)
      let p = { x: c.x0, y: c.y0 }
      for (let i = 1; i <= n; i++) {
        const next = cubicAt(c, i / n * progress)
        const seg = clipLine(p.x, p.y, next.x, next.y, width, height)
        if (seg) {
          seg.edge = edge
          grid.add(seg, Math.min(seg.ax, seg.bx), Math.min(seg.ay, seg.by), Math.max(seg.ax, seg.bx), Math.max(seg.ay, seg.by))
        }
        p = next
      }
    }

    function microHalo(ctx, color) {
      let sprites = SPRITES.get(ctx)
      if (!sprites) SPRITES.set(ctx, sprites = new Map())
      if (sprites.has(color)) return sprites.get(color)
      const size = 32, half = size / 2
      const win = ctx.canvas?.ownerDocument?.defaultView
      const canvas = win?.OffscreenCanvas ? new win.OffscreenCanvas(size, size) : ctx.canvas?.ownerDocument?.createElement('canvas')
      if (!canvas) return null
      canvas.width = size; canvas.height = size
      const sprite = canvas.getContext('2d')
      if (!sprite?.createRadialGradient) return null
      const gradient = sprite.createRadialGradient(half, half, half * .54, half, half, half)
      gradient.addColorStop(0, '#f4f4f5'); gradient.addColorStop(1, '#f4f4f500')
      sprite.fillStyle = gradient; sprite.fillRect(0, 0, size, size)
      sprite.globalCompositeOperation = 'source-in'
      sprite.fillStyle = color; sprite.fillRect(0, 0, size, size)
      if (sprites.size >= 24) sprites.delete(sprites.keys().next().value)
      sprites.set(color, canvas)
      return canvas
    }

    function drawReticle(ctx, reticle, palette) {
      if (!reticle || reticle.alpha <= .01) return
      const { x, y, r, alpha, locked } = reticle
      const color = reticle.color || palette.accent || palette.text
      const inner = r + 3.2 + (1 - locked) * 3.8
      const len = 3.2 + locked * 1.8
      ctx.save()
      ctx.strokeStyle = color
      ctx.lineCap = 'round'
      ctx.lineWidth = 1.25
      ctx.globalAlpha = alpha * (.32 + .56 * locked)
      ctx.beginPath()
      ctx.moveTo(x, y - inner); ctx.lineTo(x, y - inner - len)
      ctx.moveTo(x, y + inner); ctx.lineTo(x, y + inner + len)
      ctx.moveTo(x - inner, y); ctx.lineTo(x - inner - len, y)
      ctx.moveTo(x + inner, y); ctx.lineTo(x + inner + len, y)
      ctx.stroke()
      ctx.restore()
    }

    function focusStarRadius(star) {
      if (!star) return 3.5
      const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
      const density = star.group.densityScale || 1
      const base = hub ? 6.25 : star.degree ? 4.25 : 3.5
      return density < 1 ? Math.max(1.8, base * density) : base
    }

    function drawGraph(ctx, layout, state) {
      const { width, height, camera, focusGroupId, palette, hoverId, hoverGroupId, selection = EMPTY, dim, box, movingStar } = state
      const effects = state.effects || EMPTY
      const view = viewFor(camera, width, height)
      const points = new Grid(28), edgeHits = new Grid(40), galaxyHits = new Grid(72)
      const stats = { localStars: 0, outerStars: 0, localEdges: 0, incidentEdges: 0, relationLabels: 0, groupLabels: 0, halos: 0 }
      const visited = { localStars: 0, outerStars: 0, localEdges: 0, incidentEdges: 0, groups: 0 }
      const frame = { points, edgeHits, galaxyHits, stats, visited, view, effects, outerSafe: outerSafeBounds(width, height, state.hudInsets), outerGroups: new Map() }
      if (width <= 0 || height <= 0) return frame
      const { ox, oy, zoom } = view
      const screen = { x0: 0, y0: 0, x1: width, y1: height }
      const focus = layout.byGroup.get(focusGroupId)
      const hoverWeights = state.hoverWeights || (hoverId == null ? new Map() : new Map([[hoverId, 1]]))
      const highlight = getHighlights(layout, selection, hoverId, focusGroupId, hoverWeights)
      visited.incidentEdges = highlight.scanned
      const focusEdges = [], grayEdges = [], incidentEdges = new Map(), incidentPairs = [], flowCurves = [], relationLabels = [], groupLabels = []
      const labelGrid = new Grid(46)
      const drawn = new Set()
      const batches = new Map()
      const fadeStars = state.fadeStars, fadeEdges = state.fadeEdges
      // Filtering is a fade, not a deletion: kept edges still need a stroke pass, and
      // their alpha has to stay exactly 1 when nothing is fading (tests rely on it).
      const banded = !!(fadeEdges && fadeEdges.size)
      const edgeBands = new Map()
      const bandFor = value => {
        const q = Math.max(0, Math.min(1, value))
        const k = Math.round(q * 20)
        let band = edgeBands.get(k)
        if (!band) edgeBands.set(k, band = { v: k / 20, rel: [], pair: [] })
        return band
      }
      const attenuation = 1 - .78 * (dim ?? Number(!!(highlight.selected.size || hoverId != null)))
      const hoveredStar = hoverId != null ? layout.byId.get(hoverId) : null
      const primaryStar = selection.primaryId != null ? layout.byId.get(selection.primaryId) : null
      const defaultAnchor = hoveredStar?.visible ? hoveredStar : primaryStar?.visible ? primaryStar : null
      const spotPos = state.spotPos ?? (defaultAnchor ? projectStar(defaultAnchor, focus, view, effects) : null)
      const spotStrength = state.spot ?? Number(!!(highlight.selected.size || hoverId != null))
      const focusDim = dim ?? spotStrength
      const spotR = clamp(Math.min(width, height) * .44, 190, 440)
      const radialFactor = (px, py) => {
        if (!spotPos || spotStrength <= 0) return 1
        const u = clamp(Math.hypot(px - spotPos.x, py - spotPos.y) / spotR, 0, 1)
        const bell = .5 * (1 + Math.cos(Math.PI * u))
        const floor = .66 * (1 - focusDim) + .40 * focusDim
        const peak = 1.00 * (1 - focusDim) + .82 * focusDim
        return 1 - spotStrength * (1 - (floor + (peak - floor) * bell))
      }
      const edgeBase = spotStrength > 0 ? 1 - .42 * focusDim : 1
      const groupSeen = new Set()
      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.clearRect(0, 0, width, height)
      ctx.beginPath(); ctx.rect(0, 0, width, height); ctx.clip()

      drawAstrolabe(ctx, focus, view, palette, effects)
      drawChartGuide(ctx, focus, view, palette)
      if (focus) groupLabels.push({ group: focus, x: focus.x * zoom + ox, y: focus.y * zoom + oy - (focus.extent || focus.radius) * zoom - 30, isFocus: true })
      ctx.font = OUTER_FONT
      const visitGroup = group => {
        if (groupSeen.has(group)) return
        groupSeen.add(group)
        visited.groups++
        if (group !== focus && group.visibleCount) {
          const x = group.x * zoom + ox, y = group.y * zoom + oy
          const outer = outerCloudGeometry(ctx, group, x, y, zoom)
          if (containsBounds(frame.outerSafe, outer.bounds)) {
            outer.bright = hoverGroupId === group.id
            outer.hitR = outer.r + OUTER_PAD
            frame.outerGroups.set(group.id, outer)
            groupLabels.push({ ...outer, y: outer.yLabel, isFocus: false })
            galaxyHits.add(outer, x - outer.hitR, y - outer.hitR, x + outer.hitR, y + outer.hitR)
          }
        }
        return visited.groups < SCAN.groups
      }
      const safe = frame.outerSafe
      if (safe.x0 < safe.x1 && safe.y0 < safe.y1) {
        layout.groupGrid.scan((safe.x0 - ox) / zoom, (safe.y0 - oy) / zoom, (safe.x1 - ox) / zoom, (safe.y1 - oy) / zoom, visitGroup)
      }

      const visitEdge = (link, incident) => {
        if (!link.a.visible || !link.b.visible) return
        if (!incident && (highlight.seen.has(link) || link.pair && !layout.showPairs)) return
        if (incident ? stats.incidentEdges >= LIMITS.incidentEdges : stats.localEdges >= LIMITS.localEdges) return
        const sc = visualCurve(link, focus, view, effects)
        if (!overlaps(curveBounds(sc), { x0: 0, y0: 0, x1: width, y1: height }, 3)) return
        const progress = effects.unfold == null ? 1 : effects.unfold
        let fade = 1
        if (incident) {
          stats.incidentEdges++
          indexCurve(edgeHits, sc, link.edge, width, height, progress)
          if (!link.pair && (link.a.id === hoverId || link.b.id === hoverId)) flowCurves.push(sc)
          const weight = highlight.edgeWeights.get(link) || 0
          if (link.pair) incidentPairs.push({ curve: sc, weight })
          else {
            const star = [link.a, link.b].find(s => s.id === hoverId) ||
              [link.a, link.b].find(s => highlight.selected.has(s.id) || s.id === selection.primaryId) || link.a
            const color = palette.kinds?.[star.kind] || palette.text
            const key = `${color}|${weight}`
            let group = incidentEdges.get(key)
            if (!group) incidentEdges.set(key, group = { color, weight, curves: [] })
            group.curves.push(sc)
          }
        } else {
          stats.localEdges++
          if (banded) {
            const gone = fadeEdges.get(link.key)
            bandFor(gone ? gone.v : 1)[link.pair ? 'pair' : 'rel'].push(sc)
          } else (link.pair ? grayEdges : focusEdges).push(sc)
        }
        if (!link.pair && (incident || layout.showLabels && zoom >= .52) && link.edge.rel && relationLabels.length < LIMITS.relationLabels * 3) {
          const p = cubicAt(sc, .5)
          if (p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height) relationLabels.push({ ...p, label: shortText(state.translate?.(link.edge.rel) || link.edge.rel, 18), incident })
        }
      }
      const seenEdges = new Set()
      // Prioritize real relationships over grey pairs when the incident budget fills.
      for (const pair of [false, true]) {
        for (const link of highlight.incident) {
          if (stats.incidentEdges >= LIMITS.incidentEdges) break
          if (link.pair === pair) visitEdge(link, true)
        }
      }
      if (focus && zoom >= .19) {
        const visit = link => {
          visited.localEdges++
          if (!seenEdges.has(link)) { seenEdges.add(link); visitEdge(link, false) }
          return stats.localEdges < LIMITS.localEdges && visited.localEdges < SCAN.localEdges
        }
        // The moved star's old bucket is stale during a drag; visit its own edges
        // first to account for that without rebuilding indices per pointermove.
        if (movingStar) for (const list of [layout.adjacency.get(movingStar.id), layout.pairAdjacency.get(movingStar.id)]) {
          for (const link of list || []) {
            if (link.a.group === focus && link.b.group === focus && !visit(link)) break
          }
          if (stats.localEdges >= LIMITS.localEdges || visited.localEdges >= SCAN.localEdges) break
        }
        const edgeView = (effects.unfold ?? 1) < 1 ? { x0: Math.min(view.x0, focus.x - LOCAL_LIMIT), y0: Math.min(view.y0, focus.y - LOCAL_LIMIT), x1: Math.max(view.x1, focus.x + LOCAL_LIMIT), y1: Math.max(view.y1, focus.y + LOCAL_LIMIT) } : { x0: view.x0 - 12 / zoom, y0: view.y0 - 12 / zoom, x1: view.x1 + 12 / zoom, y1: view.y1 + 12 / zoom }
        if (stats.localEdges < LIMITS.localEdges && visited.localEdges < SCAN.localEdges) focus.edgeGrid.scan(edgeView.x0, edgeView.y0, edgeView.x1, edgeView.y1, visit)
        for (const link of focus.longEdges) {
          if (stats.localEdges >= LIMITS.localEdges || visited.localEdges >= SCAN.localEdges) break
          visit(link)
        }
      }
      const strokeCurves = (curves, color, alpha, weight) => {
        if (!curves.length) return
        ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = weight; ctx.beginPath()
        for (const c of curves) pathCurve(ctx, c, effects.unfold == null ? 1 : effects.unfold)
        ctx.stroke()
      }
      const pairInk = palette.dark ? .07 : .11
      const strokeRadial = (curves, color, scale, weight) => {
        if (!curves.length) return
        if (!spotPos || spotStrength <= 0) { strokeCurves(curves, color, scale, weight); return }
        const buckets = new Map()
        for (const c of curves) {
          const mid = cubicAt(c, .5)
          const level = Math.max(.38, Math.round(radialFactor(mid.x, mid.y) * 4) / 4)
          let list = buckets.get(level)
          if (!list) buckets.set(level, list = [])
          list.push(c)
        }
        for (const [level, list] of buckets) strokeCurves(list, color, scale * level, weight)
      }
      if (!banded) {
        strokeRadial(grayEdges, palette.gray, pairInk * edgeBase, .7)
        strokeRadial(focusEdges, palette.edge, edgeBase, 1.5)
        if ((effects.unfold ?? 1) > .8 && focusEdges.length) {
          const arrows = () => {
            if (!spotPos || spotStrength <= 0) {
              ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase; ctx.lineWidth = 1.2; ctx.beginPath()
              for (const c of focusEdges) pathArrow(ctx, c)
              ctx.stroke()
              return
            }
            const buckets = new Map()
            for (const c of focusEdges) {
              const mid = cubicAt(c, .5)
              const level = Math.max(.38, Math.round(radialFactor(mid.x, mid.y) * 4) / 4)
              let list = buckets.get(level)
              if (!list) buckets.set(level, list = [])
              list.push(c)
            }
            for (const [level, list] of buckets) {
              ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase * level; ctx.lineWidth = 1.2; ctx.beginPath()
              for (const c of list) pathArrow(ctx, c)
              ctx.stroke()
            }
          }
          arrows()
        }
      } else {
        // One stroke call per alpha band keeps a 200-edge filter animation cheap.
        const bands = [...edgeBands.values()].sort((a, b) => b.v - a.v)
        for (const band of bands) {
          strokeRadial(band.pair, palette.gray, pairInk * edgeBase * band.v, .7)
          strokeRadial(band.rel, palette.edge, edgeBase * band.v, 1.5)
          if ((effects.unfold ?? 1) > .8 && band.v >= .8 && band.rel.length) {
            ctx.strokeStyle = palette.edge; ctx.globalAlpha = edgeBase * band.v; ctx.lineWidth = 1.2; ctx.beginPath()
            for (const c of band.rel) pathArrow(ctx, c)
            ctx.stroke()
          }
        }
        // A filtered-out edge keeps its last geometry long enough to dissolve. It is
        // drawn only here: out of edgeHits, out of the edge budgets, and unlabelled.
        let ghosts = 0
        for (const [key, fade] of fadeEdges) {
          if (ghosts >= 260) break
          if (layout.visibleKeys.has(key)) continue
          const link = layout.allByKey?.get(key)
          // Endpoints may already be invisible: an edge that leaves the filter
          // together with its star still has to dissolve, and its geometry is valid.
          if (!link) continue
          const sc = visualCurve(link, focus, view, effects)
          if (!overlaps(curveBounds(sc), { x0: 0, y0: 0, x1: width, y1: height }, 3)) continue
          ghosts++
          strokeCurves([sc], link.pair ? palette.gray : palette.edge,
            link.pair ? pairInk * edgeBase * fade.v : edgeBase * fade.v, link.pair ? .7 : 1.5)
        }
      }
      for (const { curve, weight } of incidentPairs) strokeCurves([curve], palette.gray, (palette.dark ? .07 : .11) * edgeBase * (1 - weight) + .46 * weight, .9)
      for (const { color, weight, curves } of incidentEdges.values()) {
        strokeCurves(curves, color, edgeBase * (1 - weight) + .9 * weight, 1.5 + .7 * weight)
        if ((effects.unfold ?? 1) > .8) {
          ctx.lineWidth = 1.2; ctx.beginPath()
          for (const c of curves) pathArrow(ctx, c)
          ctx.stroke()
        }
      }
      if (effects.flow != null && hoverId != null) {
        ctx.fillStyle = palette.text; ctx.globalAlpha = .75 * (1 - effects.flow * .5); ctx.beginPath()
        for (const c of flowCurves) { const p = cubicAt(c, effects.flow); ctx.moveTo(p.x + 1.8, p.y); ctx.arc(p.x, p.y, 1.8, 0, TAU) }
        ctx.fill()
      }

      const focusBins = new Set(), cores = new Map(), hitDots = []
      // Filtering keeps a star's identity, so its alpha survives the relayout that
      // visibleIds causes. Quantizing to twentieths keeps the core batch count flat.
      const starFade = id => {
        const row = fadeStars?.get(id)
        return row ? Math.round(row.v * 20) / 20 : 1
      }
      // Chart ink, not page ink: a paper chart needs translucent mineral cores, so the
      // theme owns the core opacity. A hand-built palette without one stays opaque.
      const coreInk = palette.coreAlpha ?? 1
      // Opaque slate, never a pre-faded rgba: the strength is supplied as an alpha below,
      // so baking 0.22 into the colour too would square it down to 0.033.
      const quietInk = palette.mute || (palette.dark ? '#a1a1aa' : '#64748b')
      const searching = highlight.semantic.size > 0
      const addStar = (star, priority = false) => {
        if (!star?.visible || drawn.has(star)) return
        const gain = starFade(star.id)
        if (gain <= 0) return
        const { x, y } = projectStar(star, focus, view, effects)
        if (x < -STAR_PAD || y < -STAR_PAD || x > width + STAR_PAD || y > height + STAR_PAD) return
        const isFocus = star.group === focus
        const selected = highlight.selected.has(star.id), semantic = highlight.semantic.has(star.id)
        const over = hoverWeights.get(star.id) || 0, neighbor = highlight.neighborWeights.get(star.id) || 0
        const hot = selected || semantic || over > 0 || neighbor > 0
        if (!isFocus && (!hot || !outerFitsStar(frame, star, x, y, 8))) return
        const key = isFocus ? 'localStars' : 'outerStars'
        if (stats[key] >= LIMITS[key]) return
        const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
        // A crowded galaxy keeps its arms by shrinking every mark instead of hiding
        // them; a sparse one stays byte-identical to the fixed 3.5/4.25/6.25 set.
        const density = star.group.densityScale || 1
        const crowding = clamp((1 - density) / .4, 0, 1)
        const base = (hub ? 6.25 : star.degree ? 4.25 : 3.5) * (isFocus ? 1 : .72) *
          (1 + .12 * over) * (gain === 1 ? 1 : .7 + .3 * gain)
        // The spec's dense-galaxy band bottoms out at 1.8px; the formula alone would
        // take a 3.5px dot to 1.6px, which stops reading as a star at all.
        const r = density < 1 ? Math.max(1.8, base * density) : base
        if (zoom < .55 && !hot && !priority) {
          const bin = `${Math.floor(x / 4)},${Math.floor(y / 4)}`
          if (focusBins.has(bin)) return
          focusBins.add(bin)
        }
        drawn.add(star); stats[key]++
        const active = selected ? 1 : over
        const emphasis = Math.max(active, neighbor, semantic ? 1 : 0)
        // Hundreds of overlapping dots at full ink read as a smudge; damping only the
        // non-hub marks keeps the individual grains legible. Sparse galaxies see 1.
        const ink = hub ? 1 : 1 - .32 * crowding
        // A search that matched something dims everything it did not, so the hits are
        // the only saturated marks left on the chart.
        // The spec's unmatched ink is slate at 0.22 alpha. Base ink is .94, so the hush
        // factor is that ratio: the colour carries no alpha of its own (squaring it made
        // the ring 0.033), and hover dimming is already carried by `attenuation`.
        const hush = searching && !semantic && !hot
        const quiet = hush
        const rad = radialFactor(x, y)
        const baseAlpha = (.94 * rad + (1 - .94 * rad) * emphasis) * gain * ink * (hush ? .22 / .94 : 1)
        const alpha = Math.abs(baseAlpha - .94) < .005 ? .94 : Math.round(baseAlpha * 25) / 25
        // A search hit is the one moment the chart is allowed saturated gem colour;
        // hovering a hit keeps it. Everything else stays mineral ink.
        const gem = (over > 0 || semantic) && palette.gems?.[star.kind]
        const color = quiet ? quietInk : gem || palette.kinds?.[star.kind] || palette.text
        const style = `${color}|${alpha}|${active}|${neighbor}|${semantic}`
        let batch = batches.get(style)
        if (!batch) batches.set(style, batch = { color, alpha, active, semantic, neighbor, dots: [] })
        const entry = { x, y, r, needle: hub && isFocus && zoom >= .43, specular: hub && isFocus,
          semantic, quiet, gem: palette.gems?.[star.kind] || palette.kinds?.[star.kind] || palette.text }
        batch.dots.push(entry)
        if (semantic) hitDots.push(entry)
        let core = cores.get(alpha)
        if (!core) cores.set(alpha, core = [])
        core.push(entry)
        // A highlighted cross-group endpoint stays individually actionable.
        points.add({ x, y, r, id: star.id, isFocus }, x, y)
      }
      addStar(movingStar, true)
      addStar(layout.byId.get(hoverId), true)
      addStar(layout.byId.get(selection.primaryId), true)
      for (const ids of [highlight.selected, highlight.semantic, highlight.neighbors]) {
        let kept = 0
        for (const id of ids) {
          addStar(layout.byId.get(id), true)
          if (++kept >= 256) break
        }
      }
      const pad = STAR_PAD / zoom
      const visitStars = (grid, key, accept) => {
        const expanding = focus && (effects.unfold ?? 1) < 1
        grid.scan(expanding ? Math.min(view.x0 - pad, focus.x - LOCAL_LIMIT) : view.x0 - pad,
          expanding ? Math.min(view.y0 - pad, focus.y - LOCAL_LIMIT) : view.y0 - pad,
          expanding ? Math.max(view.x1 + pad, focus.x + LOCAL_LIMIT) : view.x1 + pad,
          expanding ? Math.max(view.y1 + pad, focus.y + LOCAL_LIMIT) : view.y1 + pad, star => {
          visited[key]++
          if (accept(star)) addStar(star)
          return stats[key] < LIMITS[key] && visited[key] < SCAN[key]
        })
      }
      if (focus) visitStars(focus.starGrid, 'localStars', () => true)
      drawOuterStars(ctx, layout, frame, focus, palette)
      if (ctx.drawImage) {
        for (const { color, alpha, active, semantic, dots } of batches.values()) {
          const halo = microHalo(ctx, color)
          if (!halo) continue
          // Paper wants a faint translucent aura (the spec's 0.14 once a settled star's
          // .94 alpha is applied), the dark theme keeps its tighter 0.10; lit stars add
          // a third of that on top.
          ctx.globalAlpha = alpha * ((palette.dark ? .10 : .15) + .03 * Math.max(active, semantic ? 1 : 0))
          for (const { x, y, r } of dots) {
            const reach = Math.min(2.2 * r, r + 2.4)
            ctx.drawImage(halo, x - reach, y - reach, reach * 2, reach * 2)
            stats.halos++
          }
        }
      }
      // The theme owns the core ink; the fallbacks only serve hand-built palettes, so
      // light mode falls back to the mineral slate rather than the forbidden ink black.
      const coreColor = palette.core || palette.text || (palette.dark ? '#f4f4f5' : '#475569')
      const specular = palette.specular || 'rgba(255, 255, 255, .85)'
      for (const [alpha, dots] of cores) {
        if (!dots.some(dot => dot.needle)) continue
        ctx.strokeStyle = coreColor; ctx.lineWidth = 1; ctx.globalAlpha = alpha * .48; ctx.beginPath()
        for (const { x, y, r, needle } of dots) {
          if (!needle) continue
          ctx.moveTo(x - r - 2.7, y); ctx.lineTo(x + r + 2.7, y)
          ctx.moveTo(x, y - r - 3.6); ctx.lineTo(x, y + r + 3.6)
        }
        ctx.stroke()
      }
      for (const { color, alpha, active, semantic, neighbor, dots } of batches.values()) {
        const weight = 1.6
        const offset = weight * .5 + (semantic ? .26 : 0)
        ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = weight
        ctx.globalAlpha = alpha * (.54 + .46 * Math.max(active, semantic ? .87 : 0, neighbor * .37))
        ctx.beginPath()
        for (const { x, y, r } of dots) {
          const ring = r + offset
          ctx.moveTo(x + ring, y); ctx.arc(x, y, ring, 0, Math.PI * 2)
        }
        ctx.stroke()
      }
      // A search result breathes once and then holds still: the ring is a cue, not a
      // loop, so a satisfied search still lets the renderer sleep. It carries the hit's
      // own gemstone so the pulse reads as the result lighting up, not as a second mark.
      if (effects.breathe > 0 && hitDots.length) {
        const grow = 2.4 + 3.2 * effects.breathe
        const pulses = new Map()
        for (const dot of hitDots) {
          let rows = pulses.get(dot.gem)
          if (!rows) pulses.set(dot.gem, rows = [])
          rows.push(dot)
        }
        ctx.lineWidth = 1.6; ctx.globalAlpha = .9 * effects.breathe
        for (const [color, dots] of pulses) {
          ctx.strokeStyle = color; ctx.beginPath()
          for (const { x, y, r } of dots) { ctx.moveTo(x + r + grow, y); ctx.arc(x, y, r + grow, 0, Math.PI * 2) }
          ctx.stroke()
        }
      }
      // Translucent mineral cores, not opaque discs: the paper shows through, which is
      // what makes a chart mark read as a crystal instead of a black dot.
      ctx.fillStyle = coreColor
      for (const [alpha, dots] of cores) {
        ctx.globalAlpha = alpha * coreInk; ctx.beginPath()
        for (const { x, y, r } of dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2) }
        ctx.fill()
      }
      // One tiny specular bead per hub sells the glass-bead read at every zoom.
      for (const [alpha, dots] of cores) {
        if (!dots.some(dot => dot.specular)) continue
        ctx.fillStyle = specular; ctx.globalAlpha = alpha * .9; ctx.beginPath()
        for (const { x, y, r, specular: bead } of dots) {
          if (!bead) continue
          const q = Math.max(1.1, r * .3), cx = x - r * .3, cy = y - r * .34
          ctx.moveTo(cx + q, cy); ctx.arc(cx, cy, q, 0, Math.PI * 2)
        }
        ctx.fill()
      }
      drawReticle(ctx, state.reticle, palette)
      // A star the filter just dropped still has a position and a last alpha, so it
      // dissolves in place instead of vanishing. Ghosts are paint-only: no halo, no
      // needle, no stats, and no hit point, so budgets and picking stay unchanged.
      if (fadeStars?.size) {
        const rings = new Map(), discs = new Map()
        for (const [id, fade] of fadeStars) {
          const star = layout.byId.get(id)
          if (!star || star.visible) continue
          const gain = Math.round(fade.v * 20) / 20
          if (gain <= 0) continue
          const { x, y } = projectStar(star, focus, view, effects)
          if (x < -STAR_PAD || y < -STAR_PAD || x > width + STAR_PAD || y > height + STAR_PAD) continue
          const isFocus = star.group === focus
          if (!isFocus && !outerFitsStar(frame, star, x, y, 8)) continue
          const hub = star.degree >= Math.max(3, Math.ceil(star.group.peakDegree * .55))
          // A ghost keeps the size and ink it had while visible; otherwise dropping a
          // filter would pop a 1.8px micro-star back to 3.5px and brighten it on the way out.
          // The same gain term that sizes a fading star above shrinks it here, so the
          // dissolve reads as the mark contracting instead of a flat alpha drop.
          const density = star.group.densityScale || 1
          const crowding = clamp((1 - density) / .4, 0, 1)
          const ink = (hub || star.group !== focus) ? 1 : 1 - .32 * crowding
          const base = (hub ? 6.25 : star.degree ? 4.25 : 3.5) * (isFocus ? 1 : .72) * (.7 + .3 * gain)
          const r = density < 1 ? Math.max(1.8, base * density) : base
          const color = palette.kinds?.[star.kind] || palette.text
          const key = `${color}|${gain}|${ink}`
          let ring = rings.get(key)
          if (!ring) rings.set(key, ring = { color, gain, ink, dots: [] })
          ring.dots.push({ x, y, r })
          const discKey = `${gain}|${ink}`
          let disc = discs.get(discKey)
          if (!disc) discs.set(discKey, disc = { gain, ink, dots: [] })
          disc.dots.push({ x, y, r })
        }
        for (const { color, gain, ink, dots } of rings.values()) {
          // Keep fillStyle on the ring colour as well: the ring pass paints nothing but
          // strokes, and a stale core fillStyle here would mislabel these arcs as cores.
          ctx.strokeStyle = color; ctx.fillStyle = color
          ctx.lineWidth = 1.6; ctx.globalAlpha = gain * .54 * ink; ctx.beginPath()
          for (const { x, y, r } of dots) { ctx.moveTo(x + r + .8, y); ctx.arc(x, y, r + .8, 0, Math.PI * 2) }
          ctx.stroke()
        }
        ctx.fillStyle = coreColor
        for (const { gain, ink, dots } of discs.values()) {
          ctx.globalAlpha = gain * coreInk * ink; ctx.beginPath()
          for (const { x, y, r } of dots) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2) }
          ctx.fill()
        }
      }
      const paintLabel = (text, center, y, color, alpha, region = screen) => {
        const w = ctx.measureText(text).width
        const x = center - w * .5
        const bounds = { x0: x - 4, y0: y - 8, x1: x + w + 4, y1: y + 8 }
        if (!containsBounds(region, bounds)) return null
        let collides = false
        labelGrid.scan(bounds.x0, bounds.y0, bounds.x1, bounds.y1, other => {
          if (!overlaps(bounds, other)) return
          collides = true; return false
        })
        if (collides) return null
        labelGrid.add(bounds, bounds.x0, bounds.y0, bounds.x1, bounds.y1)
        ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = color; ctx.globalAlpha = alpha
        ctx.fillText(text, x, y)
        return bounds
      }
      groupLabels.sort((a, b) => Number(b.isFocus) - Number(a.isFocus) || Number(b.bright) - Number(a.bright) || Math.hypot(a.x - width / 2, a.y - height / 2) - Math.hypot(b.x - width / 2, b.y - height / 2))
      const paintGroup = g => {
        ctx.font = g.isFocus ? '500 13px system-ui, sans-serif' : OUTER_FONT
        const title = g.isFocus ? g.group.label : g.title
        const opacity = g.isFocus ? .79 : g.bright ? .96 : .76
        const bounds = paintLabel(title, g.x, g.y, g.isFocus || g.bright ? palette.text : palette.muted, opacity, g.isFocus ? screen : frame.outerSafe)
        if (!bounds) return
        stats.groupLabels++
        if (!g.isFocus) galaxyHits.add({ group: g.group, labelBounds: bounds }, bounds.x0, bounds.y0, bounds.x1, bounds.y1)
      }
      if (groupLabels[0]?.isFocus) paintGroup(groupLabels.shift())
      ctx.font = '500 11px system-ui, sans-serif'
      for (const p of relationLabels) {
        if (stats.relationLabels >= LIMITS.relationLabels) break
        if (paintLabel(p.label, p.x, p.y, p.incident ? palette.text : palette.muted, p.incident ? .98 : .62 * Math.max(.42, 1 - .58 * focusDim))) stats.relationLabels++
      }
      for (const g of groupLabels) { if (stats.groupLabels >= LIMITS.groupLabels) break; paintGroup(g) }
      if (box) {
        ctx.globalAlpha = .13; ctx.fillStyle = palette.accent; ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
        ctx.globalAlpha = .87; ctx.lineWidth = 1; ctx.strokeStyle = palette.accent; ctx.strokeRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0)
      }
      ctx.restore()
      return frame
    }

    function pickStar(frame, x, y, { focusOnly = false, radius = 0 } = {}) {
      let best = null, distance = Infinity
      const reach = radius > 0 ? Math.max(radius, 7) : 9
      frame?.points.scan(x - reach, y - reach, x + reach, y + reach, p => {
        if (focusOnly && !p.isFocus) return
        const d = (p.x - x) ** 2 + (p.y - y) ** 2
        const limit = radius > 0 ? Math.max(radius, p.r + 4) : Math.max(7, p.r + 3)
        if (d > limit ** 2) return
        if (d < distance || d === distance && compare(p.id, best.id) < 0) { best = p; distance = d }
      })
      return best?.id ?? null
    }

    function nearestFocusStar(frame, x, y, maxR = MAGNET_PULL_R) {
      let best = null, bestDist = Infinity
      frame?.points.scan(x - maxR, y - maxR, x + maxR, y + maxR, p => {
        if (!p.isFocus) return
        const d = Math.hypot(p.x - x, p.y - y)
        if (d > maxR) return
        if (d < bestDist) { best = p; bestDist = d }
      })
      return best
    }

    function pickGroup(frame, x, y) {
      if (!frame || !containsPoint(frame.outerSafe, x, y)) return null
      let best = null, distance = Infinity
      frame.galaxyHits.scan(x, y, x, y, g => {
        if (g.labelBounds) {
          if (containsPoint(g.labelBounds, x, y)) { best = g; return false }
          return
        }
        const d = ((g.x - x) ** 2 + (g.y - y) ** 2) / g.hitR ** 2
        if (d < 1 && d < distance) { best = g; distance = d }
      })
      return best?.group.id ?? null
    }

    function pickEdge(frame, x, y) {
      let best = null, distance = 5 ** 2
      frame?.edgeHits.scan(x - 5, y - 5, x + 5, y + 5, s => {
        const dx = s.bx - s.ax, dy = s.by - s.ay
        const t = clamp(((x - s.ax) * dx + (y - s.ay) * dy) / (dx * dx + dy * dy || 1), 0, 1)
        const d = (x - s.ax - t * dx) ** 2 + (y - s.ay - t * dy) ** 2
        if (d < distance) { best = s.edge; distance = d }
      })
      return best
    }

    function boxIds(layout, frame, box, focusId) {
      if (!frame || box.x1 - box.x0 < 4 || box.y1 - box.y0 < 4) return []
      // Range selection uses true in-view centers even if LOD hid an individual dot.
      const { width, height } = frame.view
      const left = Math.max(0, box.x0), top = Math.max(0, box.y0)
      const right = Math.min(width, box.x1), bottom = Math.min(height, box.y1)
      const ids = [], focus = layout.byGroup.get(focusId)
      // Selection is infrequent; inspect actual centers, including stars hidden by
      // drawing LOD and stars currently following an entry/exit spiral.
      for (const star of focus?.stars || []) {
        if (!star.visible) continue
        const { x, y } = projectStar(star, focus, frame.view, frame.effects)
        if (x >= left && x <= right && y >= top && y <= bottom) ids.push(star.id)
      }
      return ids.sort(compare)
    }

    function createGraphCanvas(canvas, options) {
      const { onSelect, onSelectEdge, onFocusGroup, onMove, onHover, onHoverAnchor } = options
      const ctx = canvas.getContext('2d', { alpha: true })
      if (!ctx) throw new Error('Canvas2D context is unavailable')
      const win = canvas.ownerDocument?.defaultView || globalThis
      let palette = options.palette, layout = buildLayout(), selection = EMPTY, focusId = null, hoverId = null, hoverGroupId = null, hoverAnchor = null
      let scene = EMPTY, frame = null, width = 0, height = 0, dpr = 1, hudInsets = OUTER_SAFE
      let camera = { x: 0, y: 0, zoom: 1 }, targetCamera = camera, cameraTime = null
      let wheelTarget = false, depthOpen = true, request = null, disposed = false, suspended = false
      let drag = null, box = null, lastPoint = null, externalFocusId, ready = false
      let resolveHover = false, media = null, dim = 0, hoverTime = null
      let pointerPos = null, spot = 0, spotPos = null
      let reticle = { x: 0, y: 0, r: 10, alpha: 0, locked: 0, color: null }
      const hoverWeights = new Map()
      let pendingFocusIds = null
      let unfold = 1, depthAnimation = null, dialFlight = null, dialAngle = 0
      let pointerTime = -Infinity
      const gridHost = canvas.closest?.('.ems-workspace') || canvas.closest?.('.em-atlas')
      let gridOrigin = null
      // Filtering never deletes what it can still dissolve: both maps hold only rows
      // that are between two alphas, so a settled scene costs nothing and sleeps.
      const fadeStars = new Map(), fadeEdges = new Map()
      const lastStars = new Set(), lastEdges = new Set()
      let fadeSeeded = false, fadeAnimating = false, fadeTime = null, breatheTime = null
      const gridOffset = (x, y) => {
        gridHost?.style?.setProperty('--ems-grid-x', `${x}px`)
        gridHost?.style?.setProperty('--ems-grid-y', `${y}px`)
      }
      const motion = win.matchMedia?.(REDUCED_MOTION)
      let reducedMotion = !!motion?.matches

      const invalidate = () => {
        if (!disposed && !suspended && request === null) request = win.requestAnimationFrame(tick)
      }
      // The first preview floats over the right side. Bias the home pose before hover,
      // but leave enough room for the focal galaxy to the left of the dial.
      const previewBias = w => options.reservePreview && w > 716 ? Math.min(120, w * .075) : 0
      const fit = group => {
        if (!group) return { x: 0, y: 0, zoom: 1 }
        const w = width || 800, h = height || 580
        const safe = outerSafeBounds(w, h, hudInsets), geometry = group.focusGeometry
        const room = Math.max(24, safe.x1 - safe.x0)
        const zoom = clamp(Math.min((h * FOCUS_DIAMETER - 8) / geometry.diameter,
          (room - 12) / Math.max(20, geometry.spanX)), MIN_ZOOM, MAX_ZOOM)
        const bias = Math.min(previewBias(w), Math.max(0, (w - geometry.spanX * zoom) / 2 - 24))
        const x = group.x + geometry.x + bias / zoom, y = group.y + geometry.y
        // Prefer one real neighbor when it can fit by moving the camera slightly,
        // never by shrinking the focal galaxy or relocating the neighbor's screen point.
        let best = null
        const shiftX = Math.min(w * .14, Math.max(0, (w - zoom * geometry.spanX) * .5 - 20))
        const shiftY = h * .07
        const previousFont = ctx.font
        ctx.font = OUTER_FONT
        for (const other of layout.groups) {
          if (other === group || !other.visibleCount) continue
          const px = w * .5 + (other.x - x) * zoom, py = h * .5 + (other.y - y) * zoom
          if (!containsPoint(safe, px, py, -Math.max(shiftX, shiftY))) continue
          const { bounds } = outerCloudGeometry(ctx, other, px, py, zoom)
          const dx = clamp(0, bounds.x1 - safe.x1, bounds.x0 - safe.x0)
          const dy = clamp(0, bounds.y1 - safe.y1, bounds.y0 - safe.y0)
          if (Math.abs(dx) > shiftX || Math.abs(dy) > shiftY || !containsBounds(safe, {
            x0: bounds.x0 - dx, y0: bounds.y0 - dy, x1: bounds.x1 - dx, y1: bounds.y1 - dy,
          })) continue
          if (bias && Math.abs(dx) > bias * .22) continue
          const cost = Math.hypot(dx, dy)
          if (!best || cost < best.cost) best = { dx, dy, cost }
          if (!cost) break
        }
        ctx.font = previousFont
        return { x: x + (best?.dx || 0) / zoom, y: y + (best?.dy || 0) / zoom, zoom }
      }
      const moving = () => camera !== targetCamera
      const snapCamera = (to = targetCamera) => {
        camera = targetCamera = to
        cameraTime = null; wheelTarget = false
      }
      const aimCamera = to => {
        if (reducedMotion) snapCamera(to)
        else {
          if (!moving()) cameraTime = win.performance?.now() ?? null
          targetCamera = to
        }
        invalidate()
      }
      // Keep the unoccluded pose separate. Panel changes always reframe from it,
      // so swaps, interrupted closes and repeated hovers cannot accumulate drift.
      let panel = null, basePose = null
      function avoidPanels() {
        if (!basePose || !panel || !width || !height || drag) return
        const { right, bottom, ids } = panel
        const group = layout.byGroup.get(focusId)
        const stars = ids.map(id => layout.byId.get(id)).filter(s => s?.visible)
        const xs = stars.map(s => projectX(s, group)), ys = stars.map(s => projectY(s, group))
        const x0 = Math.min(90, width * .1), x1 = Math.max(x0 + 40, width - right - 20)
        const y0 = hudInsets.top + 10, y1 = Math.max(y0 + 40, height - Math.max(hudInsets.bottom, bottom) - 12)
        const extent = values => values.length ? Math.max(...values) - Math.min(...values) : 0
        const zoom = Math.max(MIN_ZOOM, Math.min(basePose.zoom,
          (x1 - x0) / Math.max(1, extent(xs)), (y1 - y0) / Math.max(1, extent(ys))))
        const axis = (values, center, preferred, low, high, size) => {
          const position = center + (size / 2 - preferred) / zoom
          return values.length ? clamp(position, Math.max(...values) - (high - size / 2) / zoom,
            Math.min(...values) + (size / 2 - low) / zoom) : position
        }
        const shift = right ? Math.max(0, right / 2 - previewBias(width)) : 0
        const x = axis(xs, basePose.x, width / 2 - shift, x0, x1, width)
        const y = axis(ys, basePose.y, bottom ? (y0 + y1) / 2 : height / 2, y0, y1, height)
        if (x === targetCamera.x && y === targetCamera.y && zoom === targetCamera.zoom) return
        resolveHover = false
        aimCamera({ zoom, x, y })
      }
      const fly = to => {
        wheelTarget = false
        updateHover(null); updateGroupHover(null)
        resolveHover = false
        if (panel) { basePose = to; avoidPanels() } else aimCamera(to)
      }
      function applyFocusIds(ids) {
        if (disposed) return
        const stars = [...ids].map(id => layout.byId.get(id)).filter(s => s?.visible)
        if (!stars.length) return
        const group = stars[0].group
        if (group.id !== focusId) { focusId = group.id; updateHover(null) }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        const satellites = new Set()
        const include = (x, y, r = 0) => {
          x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r); x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r)
        }
        for (const star of stars) {
          include(projectX(star, group), projectY(star, group))
          if (star.group !== group) satellites.add(star.group)
        }
        const zoom = clamp(Math.min(width * .76 / Math.max(40, x1 - x0), height * .76 / Math.max(40, y1 - y0)), .035, stars.length === 1 ? 2.45 : 3.15)
        const target = { x: (x0 + x1) * .5, y: (y0 + y1) * .5, zoom }
        // A hit must land where it can be seen: with a wrapping command bar or dock
        // the canvas center can sit under the HUD. Nudge the camera just enough to
        // bring the framed hits into the safe band, never more than needed.
        const safeArea = outerSafeBounds(width, height, hudInsets)
        const halfW = Math.max(20, x1 - x0) * .5 * zoom, halfH = Math.max(20, y1 - y0) * .5 * zoom
        const axis = (lo, hi, half, size) => half * 2 >= hi - lo ? (lo + hi) * .5
          : clamp(size * .5, lo + half, hi - half)
        const shiftX = axis(safeArea.x0, safeArea.x1, halfW, width - 2 * previewBias(width)) - width * .5
        const shiftY = axis(safeArea.y0, safeArea.y1, halfH, height) - height * .5
        // Screen = (world - camera) * zoom + size / 2, so moving the marks by `shift`
        // means moving the camera the other way.
        if (shiftX || shiftY) { target.x -= shiftX / zoom; target.y -= shiftY / zoom }
        if (satellites.size) {
          // A hit in an outer group only paints if its whole cloud and label fit.
          // Frame the cloud footprints and text gutters, not just the hit centers.
          const safe = outerSafeBounds(width, height, hudInsets)
          const previousFont = ctx.font
          ctx.font = OUTER_FONT
          let pad = 18
          for (const other of satellites) {
            include(other.x, other.y, (other.extent || other.radius) * OUTER_SCALE * 1.1)
            pad = Math.max(pad, ctx.measureText(outerTitle(other)).width * .5 + 5)
          }
          ctx.font = previousFont
          const usable = { x0: safe.x0 + pad, x1: safe.x1 - pad, y0: safe.y0 + 18, y1: safe.y1 - 32 }
          const safeZoom = Math.min(zoom, (usable.x1 - usable.x0) / Math.max(40, x1 - x0),
            (usable.y1 - usable.y0) / Math.max(40, y1 - y0))
          if (safeZoom >= .035) {
            target.x = (x0 + x1) * .5 + (width - usable.x0 - usable.x1) * .5 / safeZoom
            target.y = (y0 + y1) * .5 + (height - usable.y0 - usable.y1) * .5 / safeZoom
            target.zoom = safeZoom
          }
        }
        fly(target)
      }
      // The live astrolabe pose, used as the take-off point for a new flight so a
      // retarget mid-flight continues from the painted ring instead of jumping.
      const dialState = now => {
        if (!dialFlight) {
          const group = layout.byGroup.get(focusId)
          return { x: group?.x ?? 0, y: group?.y ?? 0, r: group?.extent || group?.radius || 0, angle: dialAngle }
        }
        const f = dialFlight
        const p = clamp((now - f.start) / f.duration, 0, 1), eased = easeUnfold(p)
        return { x: f.fromX + (f.toX - f.fromX) * eased, y: f.fromY + (f.toY - f.fromY) * eased,
          r: f.fromR + (f.toR - f.fromR) * eased, angle: f.fromAngle + (f.toAngle - f.fromAngle) * eased }
      }
      const focusGroup = (id, notify = false) => {
        const group = layout.byGroup.get(id)
        if (!group || id === focusId) return
        const previous = layout.byGroup.get(focusId)
        if (previous && !reducedMotion) {
          const now = win.performance?.now() ?? 0
          const from = dialState(now)
          dialFlight = { fromX: from.x, fromY: from.y, fromR: from.r,
            toX: group.x, toY: group.y, toR: group.extent || group.radius || 0,
            fromAngle: from.angle, toAngle: from.angle + Math.PI / 6,
            start: now, duration: FLIGHT_MS }
        }
        focusId = id
        fly(fit(group))
        if (notify) onFocusGroup?.(id)
      }
      // Reconcile the fade maps with the membership of the layout that was just
      // built. Appearing rows grow from zero, disappearing rows shrink to zero, and
      // a row is dropped the moment it settles, so a still scene never animates.
      const syncFade = () => {
        const stars = fadeStars, edges = fadeEdges
        if (!fadeSeeded || reducedMotion) {
          stars.clear(); edges.clear()
          lastStars.clear(); lastEdges.clear()
          for (const star of layout.byId.values()) if (star.visible) lastStars.add(star.id)
          for (const link of layout.links) lastEdges.add(link.key)
          fadeSeeded = true; fadeAnimating = false; fadeTime = null
          return
        }
        for (const star of layout.byId.values()) {
          const row = stars.get(star.id)
          if (star.visible) { if (!row && !lastStars.has(star.id)) stars.set(star.id, { v: 0, goal: 1 }); else if (row) row.goal = 1 }
          else if (row) row.goal = 0
          else if (lastStars.has(star.id)) stars.set(star.id, { v: 1, goal: 0 })
        }
        lastStars.clear()
        for (const star of layout.byId.values()) if (star.visible) lastStars.add(star.id)
        for (const link of layout.links) {
          const row = edges.get(link.key)
          if (row) row.goal = 1
          else if (!lastEdges.has(link.key)) edges.set(link.key, { v: 0, goal: 1 })
        }
        for (const link of layout.allLinks) {
          if (layout.visibleKeys.has(link.key) || edges.has(link.key)) continue
          if (lastEdges.has(link.key)) edges.set(link.key, { v: 1, goal: 0 })
        }
        lastEdges.clear()
        for (const link of layout.links) lastEdges.add(link.key)
        for (const [id, row] of stars) {
          if (!layout.byId.has(id)) stars.delete(id)
          else if (row.goal === 1 && row.v >= 1) stars.delete(id)
        }
        for (const [key, row] of edges) {
          if (!layout.allByKey.has(key) && !layout.visibleKeys.has(key)) edges.delete(key)
          else if (row.goal === 1 && row.v >= 1) edges.delete(key)
        }
        fadeAnimating = stars.size > 0 || edges.size > 0
        if (fadeAnimating) fadeTime = win.performance?.now() ?? 0
      }
      const publishHoverAnchor = () => {
        if (!onHoverAnchor) return
        const star = hoverId == null ? null : layout.byId.get(hoverId), focus = layout.byGroup.get(focusId)
        let next = null
        // A preview card is a claim about one event, so only the magnified galaxy may
        // make it. A dot in a satellite cloud still highlights, but never previews.
        if (star?.visible && star.group === focus && !drag && !moving() && depthOpen && width && height) {
          const { x, y } = projectStar(star, focus, frame?.view || viewFor(camera, width, height), frame?.effects)
          if (x >= 0 && x <= width && y >= 0 && y <= height) next = { id: star.id, x, y }
        }
        if (next?.id === hoverAnchor?.id && next?.x === hoverAnchor?.x && next?.y === hoverAnchor?.y) return
        hoverAnchor = next
        onHoverAnchor(next)
      }
      const updateHover = id => {
        if (hoverId === id) return false
        hoverId = id
        if (hoverTime == null) hoverTime = win.performance?.now() ?? null
        if (id != null && !hoverWeights.has(id)) hoverWeights.set(id, 0)
        onHover?.(id); publishHoverAnchor(); invalidate()
        return true
      }
      const updateGroupHover = id => {
        if (hoverGroupId === id) return
        hoverGroupId = id; invalidate()
      }
      const cursor = value => { if (canvas.style.cursor !== value) canvas.style.cursor = value }
      const refreshHover = () => {
        if (drag || !lastPoint) return
        const { x, y } = lastPoint
        // Hover identity is focus-only: a satellite dot may brighten its galaxy, but
        // it must not hijack the preview card or the selection cursor.
        let id = pickStar(frame, x, y, { focusOnly: true, radius: SNAP_PICK_R })
        if (hoverId != null && id !== hoverId) {
          const locked = nearestFocusStar(frame, x, y, SNAP_PICK_HYSTERESIS)
          if (locked && (id == null || locked.id === hoverId)) id = hoverId
          else if (id != null) {
            const view = frame?.view || viewFor(camera, width, height)
            const curStar = layout.byId.get(hoverId), nextStar = layout.byId.get(id)
            if (curStar?.visible && nextStar?.visible) {
              const curPt = projectStar(curStar, layout.byGroup.get(focusId), view, frame?.effects)
              const nextPt = projectStar(nextStar, layout.byGroup.get(focusId), view, frame?.effects)
              const curD = Math.hypot(curPt.x - x, curPt.y - y), nextD = Math.hypot(nextPt.x - x, nextPt.y - y)
              if (curD <= SNAP_PICK_HYSTERESIS && curD <= nextD + 2) id = hoverId
            }
          }
        }
        // Keep an arc picked while crossing from its hovered source. Requiring the
        // arc to have been incident to that source prevents stale unrelated picks.
        const edge = id == null && onSelectEdge ? pickEdge(frame, x, y) : null
        const group = id == null && !edge ? pickGroup(frame, x, y) : null
        updateHover(id ?? (edge && (edge.src === hoverId || edge.dst === hoverId) ? hoverId : null))
        updateGroupHover(group)
        cursor(id != null || group != null || edge ? 'pointer' : 'default')
      }
      function updateMotion() {
        reducedMotion = !!motion.matches
        if (reducedMotion) {
          snapCamera(); unfold = depthOpen ? 1 : 0; depthAnimation = null; dialFlight = null
          pointerTime = -Infinity
          // Motion is off, so every pending crossfade resolves at once.
          fadeStars.clear(); fadeEdges.clear(); fadeSeeded = false; fadeAnimating = false; fadeTime = null
        }
        invalidate()
      }
      function tick(now) {
        request = null
        if (disposed || !width || !height) return
        if (depthAnimation) {
          const p = clamp((now - depthAnimation.start) / depthAnimation.duration, 0, 1)
          unfold = depthAnimation.from + (depthAnimation.to - depthAnimation.from) * easeUnfold(p)
          if (p === 1) { unfold = depthAnimation.to; depthAnimation = null }
        }
        let dial = { angle: dialAngle }, pulse = 1
        if (dialFlight) {
          const f = dialFlight
          const p = clamp((now - f.start) / f.duration, 0, 1), eased = easeUnfold(p)
          dial = { x: f.fromX + (f.toX - f.fromX) * eased, y: f.fromY + (f.toY - f.fromY) * eased,
            r: f.fromR + (f.toR - f.fromR) * eased, angle: f.fromAngle + (f.toAngle - f.fromAngle) * eased, scale: 1 }
          pulse = 1 + .035 * Math.sin(Math.PI * p)
          if (p === 1) { dialAngle = f.toAngle; dialFlight = null }
        }
        const age = now - pointerTime
        if (moving()) {
          // Damp the screen transform, not the world-space center. Both endpoints
          // agree at the wheel anchor, so every interpolated frame agrees there too.
          const dt = Math.max(0, now - (cameraTime ?? now)) / 1000
          cameraTime = Math.max(cameraTime ?? now, now)
          const p = 1 - Math.exp(-dt * 14)
          const dz = targetCamera.zoom - camera.zoom
          const dx = targetCamera.x * targetCamera.zoom - camera.x * camera.zoom
          const dy = targetCamera.y * targetCamera.zoom - camera.y * camera.zoom
          const translation = Math.hypot(dx - camera.x * dz, dy - camera.y * dz)
          if (translation * (1 - p) < CAMERA_SNAP_PX && Math.abs(dz) * (1 - p) < CAMERA_SNAP_ZOOM) snapCamera()
          else if (p > 0) {
            const zoom = camera.zoom + dz * p
            camera = { x: (camera.x * camera.zoom + dx * p) / zoom, y: (camera.y * camera.zoom + dy * p) / zoom, zoom }
          }
        }
        const prevHoverTime = hoverTime
        const dt = Math.max(0, now - (prevHoverTime ?? (now - 16))) / 1000
        const factor = reducedMotion ? 1 : 1 - Math.exp(-dt * 16)
        let hoverAnimating = false
        const targetDim = Number(hoverId != null || selection.ids?.size > 0)
        dim += (targetDim - dim) * factor
        if (Math.abs(targetDim - dim) < .015) dim = targetDim
        else hoverAnimating = true
        for (const [id, value] of hoverWeights) {
          const goal = Number(id === hoverId)
          let next = value + (goal - value) * factor
          if (Math.abs(goal - next) < .015) next = goal
          else hoverAnimating = true
          if (!next && !goal) hoverWeights.delete(id)
          else hoverWeights.set(id, next)
        }
        const focusGroupNow = layout.byGroup.get(focusId)
        const hoverStar = hoverId != null ? layout.byId.get(hoverId) : null
        const hoverVisible = Boolean(hoverStar?.visible && hoverStar.group === focusGroupNow)
        const viewNow = viewFor(camera, width, height)
        const effectsNow = frame?.effects
        let targetSpot = 0, targetSpotPos = null
        let targetReticle = { x: 0, y: 0, r: 10, alpha: 0, locked: 0, color: null }
        if (hoverVisible) {
          const pt = projectStar(hoverStar, focusGroupNow, viewNow, effectsNow)
          const r = focusStarRadius(hoverStar) * (1 + .12 * (hoverWeights.get(hoverId) || 0)) + 1.6
          targetSpot = 1
          targetSpotPos = pt
          targetReticle = { x: pt.x, y: pt.y, r, alpha: 1, locked: 1, color: palette.gems?.[hoverStar.kind] || palette.accent || palette.text }
        } else if (!drag && depthOpen && pointerPos && frame) {
          const near = nearestFocusStar(frame, pointerPos.x, pointerPos.y, MAGNET_PULL_R)
          if (near) {
            const d = Math.hypot(near.x - pointerPos.x, near.y - pointerPos.y)
            const prox = clamp(1 - d / MAGNET_PULL_R, 0, 1)
            const pull = .45 * prox
            const sx = pointerPos.x + (near.x - pointerPos.x) * pull
            const sy = pointerPos.y + (near.y - pointerPos.y) * pull
            targetSpot = 1
            targetSpotPos = { x: sx, y: sy }
            const nearStar = layout.byId.get(near.id)
            targetReticle = {
              x: sx, y: sy,
              r: focusStarRadius(nearStar) + 2,
              alpha: .38 * prox, locked: 0,
              color: palette.accent || palette.text,
            }
          } else if (selection.primaryId != null) {
            const selStar = layout.byId.get(selection.primaryId)
            if (selStar?.visible && selStar.group === focusGroupNow) {
              targetSpot = 1
              targetSpotPos = projectStar(selStar, focusGroupNow, viewNow, effectsNow)
            }
          } else {
            targetSpot = 1
            targetSpotPos = pointerPos
          }
        } else if (!drag && selection.primaryId != null) {
          const selStar = layout.byId.get(selection.primaryId)
          if (selStar?.visible && selStar.group === focusGroupNow) {
            targetSpot = 1
            targetSpotPos = projectStar(selStar, focusGroupNow, viewNow, effectsNow)
          }
        }
        let spotAnimating = false
        spot += (targetSpot - spot) * factor
        if (Math.abs(targetSpot - spot) < .015) spot = targetSpot
        else spotAnimating = true
        if (targetSpotPos) {
          if (!spotPos) spotPos = { x: targetSpotPos.x, y: targetSpotPos.y }
          else {
            const pk = reducedMotion ? 1 : 1 - Math.exp(-dt * 22)
            spotPos.x += (targetSpotPos.x - spotPos.x) * pk
            spotPos.y += (targetSpotPos.y - spotPos.y) * pk
            if (Math.hypot(targetSpotPos.x - spotPos.x, targetSpotPos.y - spotPos.y) < .25) {
              spotPos.x = targetSpotPos.x; spotPos.y = targetSpotPos.y
            } else spotAnimating = true
          }
        }
        let reticleAnimating = false
        if (targetReticle.alpha > 0) {
          if (reticle.alpha < .01) {
            reticle.x = targetReticle.x; reticle.y = targetReticle.y; reticle.r = targetReticle.r
          } else {
            const rk = reducedMotion ? 1 : 1 - Math.exp(-dt * 24)
            reticle.x += (targetReticle.x - reticle.x) * rk
            reticle.y += (targetReticle.y - reticle.y) * rk
            reticle.r += (targetReticle.r - reticle.r) * rk
            if (Math.hypot(targetReticle.x - reticle.x, targetReticle.y - reticle.y) < .2 && Math.abs(targetReticle.r - reticle.r) < .15) {
              reticle.x = targetReticle.x; reticle.y = targetReticle.y; reticle.r = targetReticle.r
            } else reticleAnimating = true
          }
        }
        const ra = reducedMotion ? 1 : 1 - Math.exp(-dt * 18)
        reticle.alpha += (targetReticle.alpha - reticle.alpha) * ra
        reticle.locked += (targetReticle.locked - reticle.locked) * ra
        if (Math.abs(targetReticle.alpha - reticle.alpha) < .015) reticle.alpha = targetReticle.alpha
        else reticleAnimating = true
        if (Math.abs(targetReticle.locked - reticle.locked) < .015) reticle.locked = targetReticle.locked
        else reticleAnimating = true
        reticle.color = targetReticle.color || reticle.color
        hoverTime = (hoverAnimating || spotAnimating || reticleAnimating) ? now : null
        if (fadeAnimating) {
          const fdt = Math.max(0, now - (fadeTime ?? (now - 16))) / 1000
          // ~180ms to settle: an exponential with a 45ms time constant crosses the 2%
          // threshold at roughly four constants, which is the damping the filter spec asks for.
          const step = reducedMotion ? 1 : 1 - Math.exp(-fdt * 22)
          let live = false
          for (const [id, row] of fadeStars) {
            row.v += (row.goal - row.v) * step
            if (Math.abs(row.goal - row.v) < .02) row.v = row.goal
            if (row.v === row.goal) fadeStars.delete(id)
            else live = true
          }
          for (const [key, row] of fadeEdges) {
            row.v += (row.goal - row.v) * step
            if (Math.abs(row.goal - row.v) < .02) row.v = row.goal
            if (row.v === row.goal) fadeEdges.delete(key)
            else live = true
          }
          fadeAnimating = live
          fadeTime = live ? now : null
        }
        // One damped breath per search: it decays to exactly zero and then the frame
        // loop is allowed to sleep again.
        let breathe = 0
        if (breatheTime != null) {
          const p = (now - breatheTime) / BREATHE_MS
          if (reducedMotion || p >= 1) breatheTime = null
          else breathe = Math.sin(Math.PI * p) * (1 - p)
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        const effects = { unfold, closing: !depthOpen, dial, pulse, breathe,
          flow: !reducedMotion && hoverId != null && age >= 0 && age < POINTER_MS ? age / POINTER_MS : null }
        frame = drawGraph(ctx, layout, { translate: scene.translate, width, height, camera, focusGroupId: focusId, hoverId, hoverWeights, hoverGroupId, selection, palette, dim, hudInsets, effects,
          spot, spotPos, reticle, fadeStars, fadeEdges, box, movingStar: drag?.moved && drag.mode === 'star' ? drag.star : null })
        if (depthOpen && gridOrigin) gridOffset((gridOrigin.x - camera.x * camera.zoom) * .25, (gridOrigin.y - camera.y * camera.zoom) * .25)
        if (!moving() && resolveHover) { resolveHover = false; if (depthOpen) refreshHover() }
        publishHoverAnchor()
        if (moving() || hoverAnimating || spotAnimating || reticleAnimating || fadeAnimating || breatheTime != null || depthAnimation || dialFlight || effects.flow != null) invalidate()
      }
      function resize() {
        const rect = canvas.getBoundingClientRect()
        // client dimensions stay in layout pixels while a parent page is transformed.
        const w = Math.max(0, typeof canvas.clientWidth === 'number' ? canvas.clientWidth : rect.width)
        const h = Math.max(0, typeof canvas.clientHeight === 'number' ? canvas.clientHeight : rect.height)
        if (!w || !h) {
          suspended = true
          if (request !== null) { win.cancelAnimationFrame(request); request = null }
          lastPoint = null
          updateHover(null); updateGroupHover(null)
          return
        }
        const resuming = suspended
        suspended = false
        const ratio = clamp(win.devicePixelRatio || 1, 1, 3)
        const nextHud = measureHud(rect, options.hud, rect.width ? w / rect.width : 1, rect.height ? h / rect.height : 1)
        const resized = w !== width || h !== height || nextHud.top !== hudInsets.top || nextHud.left !== hudInsets.left || nextHud.bottom !== hudInsets.bottom
        if (!resized && ratio === dpr && !resuming) return
        const firstSize = !width || !height
        const focus = layout.byGroup.get(focusId)
        const previousFit = resized && depthOpen && !drag && focus ? fit(focus) : null
        const target = targetCamera
        const shouldFit = depthOpen && previousFit && Math.abs(target.zoom - previousFit.zoom) < 1e-6 &&
          Math.hypot(target.x - previousFit.x, target.y - previousFit.y) < 1e-6
        width = w; height = h; dpr = ratio; hudInsets = nextHud
        const pixelW = Math.round(width * dpr), pixelH = Math.round(height * dpr)
        if (canvas.width !== pixelW) canvas.width = pixelW
        if (canvas.height !== pixelH) canvas.height = pixelH
        if (pendingFocusIds) {
          const queued = pendingFocusIds
          pendingFocusIds = null
          applyFocusIds(queued)
        } else if (shouldFit && moving()) targetCamera = fit(focus)
        else if (shouldFit || firstSize && !moving()) snapCamera(fit(focus))
        resolveHover = !!lastPoint
        if (!width || !height) { updateHover(null); updateGroupHover(null) }
        invalidate()
      }
      const observer = win.ResizeObserver ? new win.ResizeObserver(resize) : null
      observer?.observe(canvas)
      for (const item of Object.values(options.hud || EMPTY)) if (item) observer?.observe(item)
      win.addEventListener?.('resize', resize)
      const watchDpr = () => {
        media?.removeEventListener?.('change', watchDpr)
        media = win.matchMedia?.(`(resolution: ${win.devicePixelRatio || 1}dppx)`)
        media?.addEventListener?.('change', watchDpr)
        resize()
      }
      watchDpr()
      motion?.addEventListener?.('change', updateMotion)

      const position = e => {
        const rect = canvas.getBoundingClientRect()
        return { x: (e.clientX - rect.left) * (rect.width ? width / rect.width : 1),
          y: (e.clientY - rect.top) * (rect.height ? height / rect.height : 1) }
      }
      const rectangle = (a, b) => ({ x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) })
      function pointerdown(e) {
        if (!depthOpen || drag || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return
        e.preventDefault()
        canvas.focus?.({ preventScroll: true })
        // Single-star picking is a focus-galaxy gesture only. A dot in a satellite is
        // not addressable, so the click falls through to pickGroup and flies there.
        const start = position(e), id = pickStar(frame, start.x, start.y, { focusOnly: true, radius: SNAP_PICK_R })
        pointerPos = null
        resolveHover = false
        pointerTime = -Infinity
        const star = layout.byId.get(id)
        const mode = e.button === 2 || (e.shiftKey && !star) ? 'box' : e.button === 0 && star?.group.id === focusId && !e.shiftKey && !e.ctrlKey && !e.metaKey ? 'star' : 'pan'
        // A click on an animating star is not a drag: let the flight/entrance run.
        // Retain the exact painted center and grab offset until the threshold is crossed.
        const center = mode === 'star' ? projectStar(star, layout.byGroup.get(focusId), frame.view, frame.effects) : null
        const identityProjection = mode === 'star' && (frame.effects.unfold ?? 1) === 1 && (frame.effects.pulse ?? 1) === 1
        if (mode !== 'star') snapCamera(camera)
        drag = { start, center, startView: mode === 'star' ? frame.view : null, identityProjection, mode, star, camera: { ...camera }, baseX: star?.localX, baseY: star?.localY, originalX: star?.localX, originalY: star?.localY, moved: false, pointer: e.pointerId, shift: e.shiftKey, toggle: e.ctrlKey || e.metaKey, button: e.button, group: pickGroup(frame, start.x, start.y), edge: pickEdge(frame, start.x, start.y) }
        updateHover(null); updateGroupHover(null)
        canvas.setPointerCapture?.(e.pointerId)
      }
      function pointermove(e) {
        lastPoint = position(e)
        if (!drag) {
          pointerPos = lastPoint
          if (!reducedMotion) {
            pointerTime = win.performance?.now() ?? 0
            invalidate()
          }
          if (!moving()) refreshHover(); else resolveHover = true
          return
        }
        if (drag.pointer !== e.pointerId) return
        const dx = lastPoint.x - drag.start.x, dy = lastPoint.y - drag.start.y
        if (!drag.moved) {
          if (Math.hypot(dx, dy) <= 4) return
          drag.moved = true
          basePose = null
          if (drag.mode === 'star') {
            // Complete the projection animations only after a real drag starts.
            // Rebase from the center that was actually grabbed, using the current
            // camera; subsequent world deltas then map exactly to pointer deltas.
            snapCamera(camera); unfold = 1; depthAnimation = null
            if (dialFlight) { dialAngle = dialFlight.toAngle; dialFlight = null }
            const view = viewFor(camera, width, height), star = drag.star
            if (!drag.identityProjection || view.ox !== drag.startView.ox || view.oy !== drag.startView.oy || view.zoom !== drag.startView.zoom) {
              drag.baseX = (drag.center.x - view.ox) / view.zoom - star.group.x
              drag.baseY = (drag.center.y - view.oy) / view.zoom - star.group.y
            }
          }
        }
        if (drag.mode === 'box' || drag.shift) {
          box = rectangle(drag.start, lastPoint); cursor('crosshair')
        } else if (drag.mode === 'pan') {
          camera.x = drag.camera.x - dx / drag.camera.zoom; camera.y = drag.camera.y - dy / drag.camera.zoom
          cursor('grabbing')
        } else {
          const star = drag.star
          star.localX = clamp(drag.baseX + dx / camera.zoom, -LOCAL_LIMIT, LOCAL_LIMIT)
          star.localY = clamp(drag.baseY + dy / camera.zoom, -LOCAL_LIMIT, LOCAL_LIMIT)
          star.x = star.group.x + star.localX; star.y = star.group.y + star.localY
          cursor('grabbing')
        }
        invalidate()
      }
      const emitSelection = (ids, primaryId, mode) => onSelect?.({ ids, primaryId, mode })
      function endPointer(e, canceled = false) {
        if (!drag || drag.pointer !== e.pointerId) return
        if (!canceled && drag.moved) pointermove(e)
        const done = drag
        drag = null
        if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId)
        const hadBox = !!box
        const finalBox = box
        box = null
        if (done.mode === 'star' && done.moved && !hadBox) {
          const star = done.star
          if (canceled) {
            star.localX = done.originalX; star.localY = done.originalY
            star.x = star.group.x + star.localX; star.y = star.group.y + star.localY
          } else if (star.localX !== done.originalX || star.localY !== done.originalY) {
            const next = encodePosition(star.id, star.localX, star.localY)
            const positions = scene.positions instanceof Map ? new Map(scene.positions) : new Map((scene.positions || []).map(p => [p.id, p]))
            positions.set(star.id, next)
            scene = { ...scene, positions }
            layout = buildLayout(scene)
            onMove?.([next])
          }
        } else if (!canceled && hadBox && finalBox.x1 - finalBox.x0 >= 4 && finalBox.y1 - finalBox.y0 >= 4) {
          const ids = boxIds(layout, frame, finalBox, focusId)
          emitSelection(ids, ids.at(-1) ?? null, 'box')
        } else if (!canceled && !done.moved && done.button === 0) {
          const id = done.star?.id
          if (id != null && done.shift) {
            const anchor = layout.byId.get(selection.primaryId)
            const group = done.star.group
            const a = anchor?.group === group && anchor.visible ? anchor.id : id
            const lo = compare(a, id) <= 0 ? a : id, hi = a === lo ? id : a
            emitSelection(group.stars.filter(s => s.visible && compare(s.id, lo) >= 0 && compare(s.id, hi) <= 0).map(s => s.id).sort(compare), id, 'range')
          } else if (id != null && done.toggle) {
            const ids = new Set(selection.ids || [])
            if (ids.has(id)) ids.delete(id); else ids.add(id)
            emitSelection([...ids].sort(compare), ids.has(id) ? id : ids.has(selection.primaryId) ? selection.primaryId : [...ids].at(-1) ?? null, 'toggle')
          } else if (id != null) emitSelection([id], id, 'replace')
          else if (done.edge && onSelectEdge) onSelectEdge(done.edge)
          else if (done.group != null) focusGroup(done.group, true)
          else emitSelection([], null, 'replace')
        }
        resolveHover = !canceled
        if (canceled) { lastPoint = null; pointerPos = null; updateHover(null); cursor('default') }
        invalidate()
      }
      function wheel(e) {
        e.preventDefault()
        if (drag || !depthOpen || !width || !height) return
        const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
        const delta = e.deltaY * scale
        if (!delta || !finite(delta)) return
        lastPoint = position(e)
        // Anchor the visual point underneath the cursor.
        pointerTime = -Infinity
        const dx = lastPoint.x - width * .5, dy = lastPoint.y - height * .5
        const base = wheelTarget ? targetCamera : camera
        const zoom = clamp(base.zoom * Math.exp(-delta * .0016), MIN_ZOOM, MAX_ZOOM)
        if (zoom === base.zoom && (wheelTarget || !moving())) return
        basePose = null
        updateHover(null); updateGroupHover(null)
        // Accumulate scroll input against the destination zoom, but pin the live
        // world point at the most recent cursor position (even if the mouse moved).
        aimCamera({ x: camera.x + dx / camera.zoom - dx / zoom, y: camera.y + dy / camera.zoom - dy / zoom, zoom })
        wheelTarget = moving(); resolveHover = true
      }
      const listeners = {
        pointerdown, pointermove, pointerup: endPointer,
        pointercancel: e => endPointer(e, true), lostpointercapture: e => endPointer(e, true),
        pointerleave: () => {
          lastPoint = null; pointerPos = null
          if (!drag) {
            updateHover(null); updateGroupHover(null); cursor('default')
            pointerTime = -Infinity
          }
        },
        wheel, contextmenu: e => e.preventDefault(),
      }
      for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event, fn, event === 'wheel' ? { passive: false } : undefined)

      return {
        setScene(next = EMPTY) {
          if (disposed) return
          const rebuild = ['events', 'groups', 'edges', 'layoutEdges', 'pairs', 'positions', 'allEdges'].some(key => scene[key] !== next[key]) || !sameIds(scene.visibleIds, next.visibleIds)
          if (rebuild) {
            if (drag) {
              const { pointer } = drag
              drag = null; box = null
              if (canvas.hasPointerCapture?.(pointer)) canvas.releasePointerCapture(pointer)
            }
            layout = buildLayout(next)
            syncFade()
            resolveHover = !!lastPoint
          } else {
            layout.showPairs = !!next.showPairs
            layout.showLabels = !!next.showLabels
          }
          scene = next
          const nextExternal = next.focusGroupId
          const current = layout.byGroup.get(focusId)
          const requested = layout.byGroup.get(nextExternal)
          const first = requested && (!ready || nextExternal !== externalFocusId || !current)
            ? requested
            : current && (current.visibleCount || current === requested) ? current : requested || layout.groups.find(g => g.visibleCount)
          externalFocusId = nextExternal
          if (!layout.byId.get(hoverId)?.visible) updateHover(null)
          if (!ready && first) {
            focusId = first.id; ready = true
            const to = fit(first)
            snapCamera(to)
            gridOrigin = { x: to.x * to.zoom, y: to.y * to.zoom }
            if (options.animateEntrance && !reducedMotion) {
              unfold = 0
              depthAnimation = { from: 0, to: 1, start: win.performance?.now() ?? 0, duration: ENTRANCE_MS }
            } else unfold = 1
          } else if (first && first.id !== focusId) focusGroup(first.id)
          else if (!first) { focusId = null; snapCamera(camera) }
          invalidate()
        },
        setDepth(open) {
          if (disposed || depthOpen === open) return
          depthOpen = open
          if (!open) {
            if (drag) endPointer({ pointerId: drag.pointer }, true)
            lastPoint = null; pointerPos = null; updateHover(null); updateGroupHover(null); snapCamera(camera)
            pointerTime = -Infinity; gridOffset(0, 0)
          }
          if (reducedMotion) { unfold = open ? 1 : 0; depthAnimation = null }
          else depthAnimation = { from: unfold, to: open ? 1 : 0, start: win.performance?.now() ?? 0, duration: open ? ENTRANCE_MS : EXIT_MS }
          invalidate()
        },
        setPanelSpace(next) {
          if (disposed) return
          panel = next
          if (next) {
            basePose ||= targetCamera
            avoidPanels()
          } else if (basePose) {
            if (!drag) aimCamera(basePose)
            basePose = null
          }
        },
        setSelection(next = EMPTY) {
          if (disposed) return
          const before = [...(selection.semanticIds || [])].join(',')
          selection = { ...next, ids: idSet(next?.ids), semanticIds: idSet(next?.semanticIds) }
          // A fresh set of semantic hits gets one breath; re-setting the same hits is
          // a no-op so the renderer does not wake for a redundant React update.
          if (!reducedMotion && selection.semanticIds.size && [...selection.semanticIds].join(',') !== before) breatheTime = win.performance?.now() ?? 0
          invalidate()
        },
        setPalette(next) { if (!disposed) { palette = next; invalidate() } },
        resetView() { if (!disposed) { pendingFocusIds = null; fly(fit(layout.byGroup.get(focusId))) } },
        focusIds(ids) {
          if (disposed) return
          if (!width || !height) { pendingFocusIds = [...ids]; return }
          pendingFocusIds = null
          applyFocusIds(ids)
        },
        dispose() {
          if (disposed) return
          disposed = true
          pendingFocusIds = null
          if (request !== null) win.cancelAnimationFrame(request)
          media?.removeEventListener?.('change', watchDpr)
          motion?.removeEventListener?.('change', updateMotion)
          if (hoverAnchor) { hoverAnchor = null; onHoverAnchor?.(null) }
          win.removeEventListener?.('resize', resize)
          observer?.disconnect()
          for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event, fn)
          if (drag && canvas.hasPointerCapture?.(drag.pointer)) canvas.releasePointerCapture(drag.pointer)
          gridOffset(0, 0)
          cursor(''); drag = null; frame = null
        },
      }
    }

    module.exports = { createGraphCanvas, buildLayout, drawGraph, encodePosition, decodePosition, curveFor, pickStar, pickGroup, pickEdge, boxIds, LIMITS, OUTER_SCALE }
    return module.exports
  })()
  // shared/graph/theme.js
  modules["./theme"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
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
    return module.exports
  })()
  // shared/graph/styles.js
  modules["./styles"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict';

    const LAYOUT_CSS = `
    .em-atlas {
      --em-atlas-gap: clamp(6px, 1.8cqi, 18px);
      --em-atlas-radius: var(--em-radius-card);
      --em-atlas-tab-height: 36px;
      --em-atlas-rear-x: -32px;
      --em-atlas-rear-y: -28px;
      --em-atlas-rear-scale: .92;
      --em-atlas-reveal-top: 72px;
      --em-atlas-reveal-side: 36px;
      --em-atlas-depth-transform: 420ms cubic-bezier(.22, 1, .36, 1);
      --em-atlas-depth-opacity: 260ms var(--ems-fluid);
      position: relative;
      isolation: isolate;
      container: em-atlas / size;
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
      grid-template-rows: [hud] auto [hud-second] auto [view] minmax(0, 1fr) [dock] auto [end];
      align-items: start;
      column-gap: clamp(6px, 1.8%, 18px);
      inline-size: 100%;
      block-size: 100%;
      min-inline-size: 0;
      min-block-size: 0;
      padding: clamp(6px, 1.8%, 18px);
      overflow: hidden;
      color: var(--em-text-primary);
      background: transparent;
    }
    /* A standalone graph still has the same stage; inside the console the only
       grid lives on the workspace and remains continuous behind every view. */
    .em-atlas:not(.ems-workspace .em-atlas) {
      background-color:var(--em-canvas-bg);
      background-image:linear-gradient(to right,color-mix(in srgb,var(--em-text-primary) 4%,transparent) 1px,transparent 1px),
        linear-gradient(to bottom,color-mix(in srgb,var(--em-text-primary) 4%,transparent) 1px,transparent 1px);
      background-position:calc(50% + var(--ems-grid-x, 0px)) calc(50% + var(--ems-grid-y, 0px));
      background-size:30px 30px;
    }

    .em-atlas [hidden] { display: none !important; }
    .em-atlas, .em-atlas * { box-sizing: border-box; }

    .em-atlas-stage {
      position: absolute;
      inset: 0;
      z-index: 0;
      overflow: hidden;
      background: transparent;
      opacity: 0;
      pointer-events: none;
      transition: opacity var(--em-atlas-depth-opacity);
    }
    .em-atlas[data-view='chart'] > .em-atlas-stage { opacity: 1; pointer-events: auto; transition-duration: 260ms; }
    .em-atlas-stage > canvas {
      position: absolute;
      inset: 0;
      display: block;
      inline-size: 100%;
      block-size: 100%;
      touch-action: none;
    }

    .em-atlas-context,
    .em-atlas-command,
    .em-atlas-dock {
      position: relative;
      z-index: 4;
      display: flex;
      align-items: center;
      min-inline-size: 0;
      gap: 4px;
      padding: 4px;
      border: 1px solid var(--em-border);
      border-radius: var(--em-atlas-radius);
      background: var(--em-glass-bg);
      box-shadow: var(--em-shadow);
      backdrop-filter: blur(var(--em-blur));
    }
    .em-atlas-context {
      grid-area: hud / 1 / hud-second / 2;
      z-index: 20;
      justify-self: start;
      flex-wrap: wrap;
      max-inline-size: 100%;
    }
    .em-atlas-command {
      grid-area: hud / 2 / hud-second / 3;
      z-index: 21;
      justify-self: center;
      inline-size: min(100%, 36rem);
      margin: 0;
      gap: 8px;
      padding: 0;
      border: 0;
      background: transparent;
      box-shadow: none;
      backdrop-filter: none;
    }
    .em-atlas-search {
      position: relative;
      display: flex;
      align-items: center;
      flex: 1 1 auto;
      min-inline-size: 0;
      gap: 4px;
      margin: 0;
      padding: 4px;
      border: 1px solid var(--em-border);
      border-radius: var(--em-atlas-radius);
      background: var(--em-glass-bg);
      box-shadow: var(--em-shadow);
      backdrop-filter: blur(var(--em-blur));
    }
    .em-atlas-context > .em-atlas-pop { position: static; min-inline-size: 0; }
    .em-atlas-context > .em-atlas-pop > .em-atlas-btn { display: block; overflow: hidden; max-inline-size: 100%; text-overflow: ellipsis; }
    .em-atlas-context > .em-atlas-pop > .em-atlas-btn:has(.em-atlas-choice-label) { display: flex; }
    .em-atlas-choice-label { overflow: hidden; min-inline-size: 0; text-overflow: ellipsis; white-space: nowrap; }
    .em-atlas-context > .em-atlas-back { flex: none; }
    .em-atlas-context .em-atlas-session {
      overflow: hidden;
      min-inline-size: 0;
      color: var(--em-text-secondary);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .em-atlas-create { flex: none; min-block-size: 44px; padding-inline: 12px; white-space: nowrap; border: 1px solid var(--em-border); border-radius: 999px; background: var(--em-glass-bg); box-shadow: var(--em-shadow); backdrop-filter: blur(var(--em-blur)); }
    .em-atlas-search-symbol { padding-inline-start: 4px; color: var(--em-text-secondary); }
    .em-atlas-query { flex: 1 1 8rem; }
    .em-atlas-query, .em-atlas-menu-search, .em-atlas-limit input {
      min-inline-size: 0;
      inline-size: 100%;
      min-block-size: 34px;
      padding: 4px 8px;
      appearance: none;
      border: 1px solid transparent;
      border-radius: 8px;
      outline: none;
      background: var(--em-surface);
      color: var(--em-text-primary);
      font: inherit;
    }
    .em-atlas-query::placeholder, .em-atlas-menu-search::placeholder { color: var(--em-text-secondary); }
    .em-atlas-menu-search { border-color: var(--em-border); }
    .em-atlas-query:focus, .em-atlas-menu-search:focus, .em-atlas-limit input:focus { border-color: var(--em-accent); }
    .em-atlas-limit, .em-atlas-result, .em-atlas-stats, .em-atlas-mono,
    .em-atlas-day, .em-atlas-month, .em-atlas-project-date, .em-atlas-project-count {
      font-family: var(--em-mono);
      font-variant-numeric: tabular-nums;
    }
    .em-atlas-limit, .em-atlas-result { display: flex; align-items: center; gap: 2px; }
    .em-atlas-limit { flex: none; color: var(--em-text-secondary); font-size: .75rem; white-space: nowrap; }
    .em-atlas-limit input { inline-size: 3.25rem; padding-inline: 4px; border-color: var(--em-border); }
    .em-atlas-result { min-inline-size: 0; max-inline-size: 50%; overflow-wrap: anywhere; }
    .em-atlas-result > .em-atlas-pop { position: static; min-inline-size: 0; }
    .em-atlas-result > .em-atlas-pop > .em-atlas-btn { display: block; overflow: hidden; max-inline-size: 100%; text-overflow: ellipsis; }
    .em-atlas-result, .em-atlas-stats { color: var(--em-text-secondary); font-size: .75rem; }

    .em-atlas-btn, .em-atlas-tab, .em-atlas-day, .em-atlas-project, .em-atlas-menu-item {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-inline-size: 0;
      min-block-size: 34px;
      padding: 4px 8px;
      appearance: none;
      border: 1px solid transparent;
      border-radius: 8px;
      color: var(--em-text-primary);
      background: transparent;
      font: inherit;
      line-height: 1.25;
      cursor: pointer;
    }
    .em-atlas-btn { white-space: nowrap; }
    .em-atlas-btn.em-atlas-icon { min-inline-size: 34px; }
    .em-atlas-btn:hover, .em-atlas-tab:hover, .em-atlas-menu-item:hover {
      background: var(--em-surface);
      border-color: var(--em-border);
    }
    .em-atlas-btn[aria-pressed='true'], .em-atlas-btn[aria-expanded='true'], .em-atlas-btn[data-active='true'],
    .em-atlas-menu-item[aria-pressed='true'], .em-atlas-menu-item[aria-selected='true'],
    .em-atlas-menu-item[aria-checked='true'] {
      background: var(--em-surface);
      border-color: var(--em-border);
      color: var(--em-accent);
    }
    .em-atlas-btn:disabled, .em-atlas-menu-item:disabled {
      color: var(--em-text-secondary);
      cursor: default;
      opacity: .65;
    }
    .em-atlas :is(button, input, select, [tabindex]):focus-visible {
      outline: 2px solid var(--em-accent);
      outline-offset: -2px;
    }
    .em-atlas-icon { display: inline-grid; flex: none; place-items: center; line-height: 1; }
    .em-atlas-icon svg, svg.em-atlas-icon { inline-size: 1em; block-size: 1em; }
    .em-atlas-dot {
      flex: none;
      inline-size: 8px;
      block-size: 8px;
      border-radius: 50%;
      background: var(--em-atlas-kind, var(--em-text-secondary));
    }
    .em-atlas [data-kind='decision'] { --em-atlas-kind: var(--em-kind-decision); }
    .em-atlas [data-kind='attempt'] { --em-atlas-kind: var(--em-kind-attempt); }
    .em-atlas [data-kind='result'] { --em-atlas-kind: var(--em-kind-result); }
    .em-atlas [data-kind='change'] { --em-atlas-kind: var(--em-kind-change); }
    .em-atlas [data-kind='lesson'] { --em-atlas-kind: var(--em-kind-lesson); }

    .em-atlas-entry {
      grid-area: view / 1 / dock / -1;
      z-index: 1;
      position: relative;
      align-self: stretch;
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      place-items: center;
      min-inline-size: 0;
      min-block-size: 0;
      padding: min(var(--em-atlas-reveal-top), 12cqb) 0 var(--em-atlas-gap) var(--em-atlas-reveal-side);
      pointer-events: none;
    }
    .em-atlas-stack {
      display: grid;
      grid-template: minmax(0, 1fr) / minmax(0, 1fr);
      position: relative;
      isolation: isolate;
      inline-size: min(100%, 42rem);
      block-size: min(100%, 28rem);
      min-block-size: 0;
      transform: perspective(1000px) rotateX(0deg) scale(1);
      opacity: 1;
      transition: transform 260ms var(--ems-fluid), opacity 260ms var(--ems-fluid);
    }
    .em-atlas[data-view='chart'] .em-atlas-stack {
      transform: perspective(1000px) rotateX(5deg) scale(.93);
      opacity: 0;
    }
    .em-atlas[data-view='chart'] > :is(.em-atlas-context,.em-atlas-command,.em-atlas-dock) { animation:em-atlas-hud-in 280ms cubic-bezier(.16,1,.3,1) both; }
    @keyframes em-atlas-hud-in { from {opacity:0; transform:translateY(8px)} to {opacity:1; transform:none} }
    .em-atlas-card {
      grid-area: 1 / 1;
      position: relative;
      display: grid;
      grid-template-rows: auto minmax(0, 1fr);
      min-inline-size: 0;
      min-block-size: 0;
      border: 1px solid var(--em-border);
      border-radius: calc(var(--em-atlas-radius) + 4px);
      background: var(--em-panel);
      box-shadow: var(--em-shadow);
      transform-origin: 0 0;
      transition: transform var(--em-atlas-depth-transform), opacity var(--em-atlas-depth-transform), filter var(--em-atlas-depth-transform);
    }
    .em-atlas-card[data-active='true'] {
      z-index: 2;
      opacity: 1;
      filter: brightness(1);
      transform: translate(0, 0) scale(1);
      pointer-events: auto;
    }
    .em-atlas-card[data-active='false'] {
      z-index: 1;
      opacity: .86;
      filter: brightness(.96);
      transform: translate(var(--em-atlas-rear-x), var(--em-atlas-rear-y)) scale(var(--em-atlas-rear-scale));
      pointer-events: none;
    }
    .em-atlas-tab {
      z-index: 1;
      justify-self: start;
      min-block-size: var(--em-atlas-tab-height);
      max-inline-size: calc(100% - 24px);
      justify-content: start;
      margin: 8px 12px 0;
      padding-inline: 11px;
      white-space: nowrap;
    }
    .em-atlas-tab > span { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; }
    .em-atlas-card[data-active='true'] .em-atlas-tab { color: var(--em-accent); }
    .em-atlas-card[data-active='true'] > .em-atlas-tab {
      font-size: clamp(1.15rem, 3cqi, 1.75rem);
      font-weight: 700;
      line-height: 1.14;
    }
    /* The rear tab protrudes above its own card: only 28px of the card clears the front. */
    .em-atlas-card[data-active='false'] .em-atlas-tab {
      position: absolute;
      /* Anchor the bottom: extra font height grows upward instead of crossing the front card. */
      inset-block-start: auto;
      inset-block-end: calc(100% - var(--em-atlas-tab-height) * .35);
      inset-inline-start: 12px;
      margin: 0;
      z-index: 2;
      border-color: var(--em-border);
      background: var(--em-surface);
      box-shadow: var(--em-shadow);
      pointer-events: auto;
    }
    .em-atlas-card[data-active='false'] .em-atlas-tab:hover { color: var(--em-accent); }
    .em-atlas-card-body {
      z-index: 1;
      display: flex;
      flex-direction: column;
      gap: clamp(6px, 1.6cqi, 14px);
      min-inline-size: 0;
      min-block-size: 0;
      padding: clamp(10px, 2.5cqi, 24px);
      padding-block-start: 8px;
      overflow: auto;
      overscroll-behavior: contain;
    }
    .em-atlas-card[data-active='false'] .em-atlas-card-body { visibility: hidden; }
    .em-atlas-title, .em-atlas-subtitle { margin: 0; }
    .em-atlas-title { font-size: clamp(1.15rem, 3cqi, 1.75rem); line-height: 1.14; }
    .em-atlas-subtitle { color: var(--em-text-secondary); font-size: .85rem; line-height: 1.35; }
    .em-atlas :is(.em-atlas-card,.em-atlas-day,.em-atlas-project) > .ems-rim {position:absolute; inset:0; z-index:0; pointer-events:none; border-radius:inherit; overflow:hidden; padding:1px; opacity:0; transition:opacity 160ms ease; mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0); mask-composite:exclude}
    .em-atlas :is(.em-atlas-card,.em-atlas-day,.em-atlas-project)[data-rim] > .ems-rim {opacity:1}
    .em-atlas .ems-rim-light {position:absolute; left:-160px; top:-160px; width:320px; height:320px; border-radius:50%; pointer-events:none; background:radial-gradient(circle,color-mix(in srgb,var(--em-text-primary) 34%,transparent) 0%,transparent 68%); transform:translate3d(0,0,0)}

    .em-atlas-month {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      color: var(--em-text-primary);
      font-size: .85rem;
    }
    .em-atlas-calendar {
      display: grid;
      grid-template-columns: repeat(7, minmax(0, 1fr));
      gap: clamp(2px, .75cqi, 6px);
      min-inline-size: 0;
      padding: 4px;
    }
    .em-atlas-weekday {
      align-self: center;
      color: var(--em-text-secondary);
      font: .7rem/1.2 var(--em-mono);
      text-align: center;
    }
    .em-atlas-day {
      --em-atlas-day-ink: 0%;
      position: relative;
      transition: transform 155ms cubic-bezier(.22,1,.36,1), border-color 155ms;
      display: flex;
      flex-wrap: wrap;
      gap: 0 4px;
      min-block-size: 30px;
      padding: 3px;
      border-color: var(--em-border);
      background: color-mix(in srgb, var(--em-accent) var(--em-atlas-day-ink), var(--em-surface));
      font-family: var(--em-mono);
      font-size: .8rem;
    }
    .em-atlas-day[data-level='1'] { --em-atlas-day-ink: 8%; }
    .em-atlas-day[data-level='2'] { --em-atlas-day-ink: 15%; }
    .em-atlas-day[data-level='3'] { --em-atlas-day-ink: 23%; }
    .em-atlas-day[data-level='4'] { --em-atlas-day-ink: 32%; }
    .em-atlas-day[data-out='true'] { opacity: .55; }
    .em-atlas-day:not(:disabled):is(:hover, [aria-pressed='true'], [aria-current='date']) { border-color: var(--em-accent); }
    .em-atlas-day:not(:disabled):is(:hover, :focus-visible, [aria-pressed='true']) { opacity: 1; }
    .em-atlas-day:disabled { cursor: default; }
    .em-atlas-day-count { color: var(--em-text-secondary); font-size: .65rem; }
    .em-atlas-day-count:empty { display: none; }

    .em-atlas-projects {
      flex: 1;
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 13.5rem), 1fr));
      grid-auto-rows: max-content;
      align-content: start;
      align-items: start;
      gap: 8px;
      min-inline-size: 0;
      min-block-size: min(124px, 25cqb);
      overflow: auto;
      padding: 4px;
      overscroll-behavior: contain;
    }
    .em-atlas-project {
      position: relative;
      transition: transform 155ms cubic-bezier(.22,1,.36,1), border-color 155ms;
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      grid-auto-rows: min-content;
      justify-content: stretch;
      justify-items: start;
      align-content: start;
      gap: 4px 8px;
      padding: 10px;
      border-color: var(--em-border);
      background: var(--em-glass-bg);
      text-align: start;
    }
    .em-atlas-project:hover, .em-atlas-project[aria-pressed='true'] { border-color: var(--em-accent); }
    .em-atlas-project:not(:disabled):hover, .em-atlas-day:not(:disabled):hover { transform:translateY(-1.5px); }
    .em-atlas-project-name, .em-atlas-project-line, .em-atlas-project-intro {
      justify-self: stretch;
      min-inline-size: 0;
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .em-atlas-project-name { grid-area: 1 / 1; font-weight: 650; }
    .em-atlas-project-count { grid-area: 1 / 2; justify-self: end; }
    .em-atlas-project-date, .em-atlas-project-line, .em-atlas-project-intro { grid-column: 1 / -1; }
    .em-atlas-project-intro {
      display: -webkit-box;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      font-size: .8rem;
      line-height: 1.4;
    }
    .em-atlas-project-date, .em-atlas-project-count { white-space: nowrap; font-size: .7rem; }
    .em-atlas-project-date, .em-atlas-project-intro { color: var(--em-text-secondary); }
    .em-atlas-project-count { color: var(--em-accent); }

    .em-atlas-dock {
      grid-area: dock / 1 / end / -1;
      justify-self: center;
      align-self: end;
      justify-content: center;
      flex-wrap: wrap;
      gap: 3px 6px;
      max-inline-size: 100%;
    }
    .em-atlas-kinds, .em-atlas-tools, .em-atlas-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 2px;
      min-inline-size: 0;
    }
    .em-atlas-tools, .em-atlas-actions {
      padding-inline-start: 6px;
      border-inline-start: 1px solid var(--em-border);
    }
    .em-atlas-stats { padding-inline: 4px; white-space: nowrap; }

    .em-atlas-pop { position: relative; }
    .em-atlas-menu {
      position: absolute;
      z-index: 1;
      inset-inline-start: 0;
      display: grid;
      gap: 2px;
      inline-size: max-content;
      min-inline-size: min(10rem, 100cqi);
      max-inline-size: min(22rem, 100cqi);
      max-block-size: min(20rem, 48cqb);
      padding: 8px;
      border: 1px solid var(--em-border);
      border-radius: 10px;
      background: var(--em-surface);
      box-shadow: var(--em-shadow);
      color: var(--em-text-primary);
      overflow: auto;
      overscroll-behavior: contain;
      isolation: isolate;
      animation: em-atlas-menu-in 150ms ease-out both;
    }
    .em-atlas-menu-pill {
      position: absolute;
      left: 0;
      top: 0;
      z-index: 0;
      width: 0;
      height: 0;
      pointer-events: none;
      border: 1px solid color-mix(in srgb, var(--em-border) 70%, transparent);
      border-radius: 8px;
      background: color-mix(in srgb, var(--em-primary-bg) 8%, transparent);
      box-shadow: inset 0 1px 0 color-mix(in srgb, var(--em-text-primary) 8%, transparent);
      opacity: 0;
      transform: translate3d(0, 0, 0);
    }
    .em-atlas-menu-pill[data-on] {
      opacity: 1;
      transition: transform 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), width 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), height 300ms var(--ems-spring, cubic-bezier(0.34, 1.48, 0.64, 1)), opacity 140ms var(--ems-fluid, cubic-bezier(0.25, 0.8, 0.25, 1));
    }
    .em-atlas-menu[data-side='down'] { inset-block-start: calc(100% + 6px); --em-atlas-menu-shift: -4px; }
    .em-atlas-menu[data-side='up'] { inset-block-end: calc(100% + 6px); --em-atlas-menu-shift: 4px; }
    .em-atlas-command .em-atlas-menu:not([data-align='start']),
    .em-atlas-tools .em-atlas-menu:not([data-align='start']),
    .em-atlas-actions .em-atlas-menu:not([data-align='start']),
    .em-atlas-menu[data-align='end'] { inset-inline: auto 0; }
    .em-atlas-session-choice > .em-atlas-menu { overflow-x: hidden; box-sizing: border-box; }
    .em-atlas-session-choice .em-atlas-menu-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; inline-size: 100%; min-inline-size: 0; }
    .em-atlas-session-label { flex: 1 1 auto; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .em-atlas-session-count { flex-shrink: 0; }
    .em-atlas-menu .em-atlas-pop { position: static; min-inline-size: 0; }
    .em-atlas-menu .em-atlas-pop > .em-atlas-btn { inline-size: 100%; justify-content: space-between; }
    .em-atlas-menu .em-atlas-menu {
      position: relative;
      inset: auto;
      inline-size: 100%;
      min-inline-size: 0;
      margin-block: 2px;
      box-shadow: none;
    }
    .em-atlas-menu-item {
      justify-content: flex-start;
      inline-size: 100%;
      min-block-size: 30px;
      text-align: start;
      overflow-wrap: anywhere;
    }
    .em-atlas-menu > .em-atlas-menu-item,
    .em-atlas-menu > .em-atlas-pop > .em-atlas-btn {
      position: relative;
      z-index: 1;
    }
    .em-atlas-menu .em-atlas-menu-item:hover:not(:disabled),
    .em-atlas-menu .em-atlas-menu-item[aria-pressed='true'],
    .em-atlas-menu .em-atlas-menu-item[aria-selected='true'],
    .em-atlas-menu .em-atlas-menu-item[aria-checked='true'],
    .em-atlas-menu > .em-atlas-pop > .em-atlas-btn:hover:not(:disabled),
    .em-atlas-menu > .em-atlas-pop > .em-atlas-btn[data-active='true'] {
      border-color: transparent;
      background: transparent;
    }

    .em-atlas-panels {
      grid-area: view / 1 / dock / -1;
      z-index: 4;
      position: relative;
      justify-self: end;
      align-self: stretch;
      display: flex;
      flex-direction: row;
      align-items: flex-start;
      justify-content: flex-end;
      gap: 10px;
      max-inline-size: calc(100% - 56px);
      min-block-size: 0;
      margin-block: var(--em-atlas-gap);
      pointer-events: none;
    }
    .em-atlas-inspector,
    .em-atlas-compare {
      position: relative;
      z-index: 2;
      box-sizing: border-box;
      display: flex;
      flex-direction: column;
      flex: 0 1 auto;
      inline-size: min(320px, 100%);
      max-block-size: 100%;
      min-block-size: 0;
      border-radius: var(--em-atlas-radius);
      overflow: auto;
      overscroll-behavior: contain;
      pointer-events: auto;
      transition: inline-size 240ms var(--ems-fluid, cubic-bezier(.25, .8, .25, 1));
    }
    .em-atlas-inspector[data-enter='slide'] {
      animation: em-atlas-inspector-in 260ms cubic-bezier(.16, 1, .3, 1) both;
    }
    .em-atlas-compare {
      z-index: 1;
    }
    .em-atlas-compare[data-enter='slide'] {
      animation: em-atlas-compare-in 220ms cubic-bezier(.16, 1, .3, 1) both;
    }
    .em-atlas-inspector[data-open='false'],
    .em-atlas-compare[data-open='false'] {
      animation: em-atlas-inspector-out 180ms cubic-bezier(.16, 1, .3, 1) both;
      pointer-events: none;
    }
    .em-atlas-peek {
      align-self: end;
      display: block;
      max-block-size: min(30cqb, 100%);
      padding: 8px 10px;
      border: 1px solid var(--em-border);
      background: var(--em-glass-bg);
      backdrop-filter: blur(var(--em-blur));
      pointer-events: none;
    }
    .em-atlas-peek p {
      display: -webkit-box;
      margin: 4px 0 0;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      overflow-wrap: anywhere;
    }
    .em-atlas-status, .em-atlas-empty, .em-atlas-caption {
      color: var(--em-text-secondary);
      font-size: .78rem;
      line-height: 1.4;
      overflow-wrap: anywhere;
    }
    .em-atlas-empty {
      grid-column: 1 / -1;
      margin: 0;
      padding: 8px;
      border: 1px dashed var(--em-border);
      border-radius: 8px;
      text-align: center;
    }
    .em-atlas-caption { margin: 0; }
    .em-atlas > :is(.em-atlas-status, .em-atlas-empty, .em-atlas-caption),
    .em-atlas-stage > :is(.em-atlas-status, .em-atlas-empty) {
      grid-area: view / 1 / dock / -1;
      z-index: 2;
      position: relative;
      justify-self: center;
      inline-size: fit-content;
      max-inline-size: 100%;
      padding: 5px 9px;
      border: 1px solid var(--em-border);
      border-radius: 8px;
      background: var(--em-glass-bg);
      text-align: center;
      pointer-events: none;
    }
    .em-atlas > .em-atlas-caption { align-self: end; }
    .em-atlas-status > button { pointer-events: auto; margin-inline-start: 4px; }
    .em-atlas-stage > :is(.em-atlas-status, .em-atlas-empty) {
      position: absolute;
      inset-block-start: min(18%, 5rem);
      inset-inline: 0;
      margin-inline: auto;
    }

    @keyframes em-atlas-menu-in {
      from { opacity: 0; transform: translateY(var(--em-atlas-menu-shift, 0)); }
      to { opacity: 1; transform: translateY(0); }
    }
    @keyframes em-atlas-inspector-in {
      from { opacity: 0; transform: translate3d(24px, 0, 0); }
      to { opacity: 1; transform: translate3d(0, 0, 0); }
    }
    @keyframes em-atlas-compare-in {
      from { opacity: 0; transform: translate3d(18px, 0, 0); }
      to { opacity: 1; transform: translate3d(0, 0, 0); }
    }
    @keyframes em-atlas-inspector-out {
      from { opacity: 1; transform: translate3d(0, 0, 0); }
      to { opacity: 0; transform: translate3d(24px, 0, 0); }
    }
    @keyframes em-atlas-sheet-in {
      from { opacity: 0; transform: translateY(12px); }
      to { opacity: 1; transform: translateY(0); }
    }

    @container em-atlas (max-width: 680px) {
      .em-atlas-command {
        grid-area: hud-second / 1 / view / -1;
        margin-block-start: calc(var(--em-atlas-gap) / 2);
      }
      .em-atlas-context { grid-area: hud / 1 / hud-second / -1; }
      .em-atlas-entry {
        --em-atlas-rear-x: -12px;
        --em-atlas-rear-y: -22px;
        --em-atlas-reveal-top: 48px;
        --em-atlas-reveal-side: 12px;
      }
      .em-atlas-panels {
        max-inline-size: 100%;
        gap: 0;
      }
      .em-atlas-compare {
        display: none;
      }
      .em-atlas-inspector {
        justify-self: center;
        align-self: end;
        inline-size: min(100%, 28rem);
        max-block-size: min(45cqb, 100%);
        animation-name: em-atlas-sheet-in;
      }
    }
    @container em-atlas (max-width: 420px) {
      .em-atlas-tools, .em-atlas-actions { padding-inline-start: 0; border-inline-start: 0; }
      .em-atlas-dock .em-atlas-btn { min-block-size: 32px; padding-inline: 5px; }
      .em-atlas-command .em-atlas-query { font-size: 16px; }
      .em-atlas-menu { max-inline-size: min(16rem, 65cqi); }
    }
    @container em-atlas (max-height: 580px) {
      .em-atlas-entry { --em-atlas-reveal-top: 48px; }
      .em-atlas-card-body { gap: 6px; padding-block: 5px 10px; }
      .em-atlas-day { min-block-size: 25px; }
    }
    @container em-atlas (max-height: 380px) {
      .em-atlas-entry {
        --em-atlas-tab-height: 30px;
        --em-atlas-rear-y: -18px;
        --em-atlas-reveal-top: 36px;
      }
      .em-atlas-dock { padding-block: 2px; }
      .em-atlas-dock .em-atlas-btn { min-block-size: 28px; }
    }
    /* Chart HUD: keep a center column without making the context and command
       compete for space. The entry keeps its original arrangement. */
    .em-atlas[data-view='chart'] {
      --em-atlas-command-height: 44px;
      --em-atlas-hud-row-gap: 6px;
      grid-template-columns: minmax(0, 1fr) min(44%, 36rem) minmax(0, 1fr);
    }
    .em-atlas[data-view='chart'] > .em-atlas-context {
      grid-area: hud / 1 / hud-second / 2;
      inline-size: max-content;
      flex-wrap: wrap;
      border-radius: 22px;
    }
    .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop {
      flex: 0 0 auto;
      max-inline-size: 100%;
    }
    .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn {
      display: flex;
      min-block-size: 34px;
      padding-inline: 10px;
      overflow: visible;
      border-radius: 16px;
      /* Each control preserves its max-content label and moves to another line
         whole; only a label wider than its entire lane may break. */
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn .em-atlas-choice-label {
      overflow: visible;
      white-space: inherit;
    }
    .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu {
      max-inline-size: min(22rem, 100cqi);
    }

    .em-atlas[data-view='chart'] > .em-atlas-command {
      grid-area: hud / 2 / hud-second / 3;
      inline-size: 100%;
      block-size: var(--em-atlas-command-height);
      border-radius: 22px;
    }
    .em-atlas[data-view='chart'] > .em-atlas-command .em-atlas-query {
      min-inline-size: 2ch;
      padding-inline: 6px;
      background: transparent;
    }
    .em-atlas[data-view='chart'] .em-atlas-search-symbol { flex: none; display: inline-grid; place-items: center; }
    .em-atlas[data-view='chart'] .em-atlas-limit {
      flex: none;
      gap: 2px;
      min-block-size: 28px;
      padding-inline: 5px 8px;
      border: 1px solid var(--em-border);
      border-radius: 14px;
      background: var(--em-surface);
      cursor: text;
    }
    .em-atlas[data-view='chart'] .em-atlas-limit input {
      appearance: textfield;
      inline-size: 3ch;
      block-size: 24px;
      min-block-size: 0;
      padding: 0;
      border: 0;
      outline: none;
      background: transparent;
      text-align: end;
      cursor: text;
    }
    .em-atlas[data-view='chart'] .em-atlas-limit input::-webkit-inner-spin-button,
    .em-atlas[data-view='chart'] .em-atlas-limit input::-webkit-outer-spin-button { appearance: none; margin: 0; }
    .em-atlas[data-view='chart'] .em-atlas-limit:focus-within {
      border-color: var(--em-accent);
      outline: 1px solid var(--em-accent);
      outline-offset: 1px;
    }
    .em-atlas[data-view='chart'] .em-atlas-result { flex: 0 1 auto; max-inline-size: 40%; max-block-size: 34px; }
    .em-atlas[data-view='chart'] .em-atlas-result > .em-atlas-pop > .em-atlas-menu { max-inline-size: min(22rem, 100%); }

    .em-atlas[data-view='chart'] .em-atlas-btn svg,
    .em-atlas[data-view='chart'] .em-atlas-search-symbol svg {
      flex: none;
      display: block;
      inline-size: 16px;
      block-size: 16px;
      stroke-width: 1.75;
    }
    .em-atlas[data-view='chart'] :is(.em-atlas-dock, .em-atlas-command) .em-atlas-btn.em-atlas-icon {
      inline-size: 28px;
      block-size: 28px;
      min-inline-size: 28px;
      min-block-size: 28px;
      padding: 0;
      border-radius: 50%;
      corner-shape: round;
    }
    .em-atlas[data-view='chart'] > .em-atlas-btn.em-atlas-back {
      position: absolute;
      z-index: 4;
      inset-block-start: 50%;
      inset-inline-start: clamp(6px, 1.8%, 18px);
      transform: translateY(-50%);
      inline-size: 48px;
      block-size: 48px;
      min-inline-size: 48px;
      min-block-size: 48px;
      padding: 0;
      border: 1px solid var(--em-border);
      border-radius: 50%;
      corner-shape: round;
      background: var(--em-glass-bg);
      box-shadow: var(--em-shadow);
      backdrop-filter: blur(var(--em-blur));
      transition: transform 160ms ease, color 160ms ease, border-color 160ms ease, background-color 160ms ease;
    }
    .em-atlas[data-view='chart'] > .em-atlas-back:hover {
      transform: translate(-3px, -50%);
      color: var(--em-accent);
      border-color: var(--em-accent);
    }

    .em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-btn:not(.em-atlas-menu-item) { min-block-size: 28px; }
    .em-atlas[data-view='chart'] > .em-atlas-dock :is(.em-atlas-kinds, .em-atlas-tools, .em-atlas-actions) {
      max-inline-size: 100%;
    }
    .em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-tools > .em-atlas-pop { position: static; }
    .em-atlas[data-view='chart'] > .em-atlas-dock .em-atlas-tools > .em-atlas-pop > .em-atlas-menu {
      /* Anchor to the complete dock, not a trigger near an edge or on a wrapped
         line. No horizontal scrollport can clip it. */
      inset-inline-end: auto;
      inset-inline-start: 50%;
      translate: -50% 0;
      max-inline-size: min(22rem, 100%);
    }
    .em-atlas[data-view='chart'] > .em-atlas-panels {
      max-block-size: calc(100% - 2 * var(--em-atlas-gap));
    }
    .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview {
      position: relative;
      z-index: 2;
      display: flex;
      flex-direction: column;
      inline-size: min(320px, calc(100cqi - 56px));
      max-inline-size: 100%;
      min-inline-size: 0;
      padding: 0;
      overflow: hidden;
      border: 1px solid var(--em-border);
      border-radius: 16px;
      background: var(--em-glass-bg);
      box-shadow: var(--em-shadow);
      backdrop-filter: blur(var(--em-blur));
      color: var(--em-text-primary);
      font-size: 13px;
      line-height: 1.45;
      pointer-events: none;
      opacity: 0;
      transform: translate3d(10px, 0, 0);
      transition: opacity 160ms var(--ems-fluid), transform 160ms var(--ems-fluid);
    }
    .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview.is-visible {
      opacity: 1;
      transform: none;
    }
    @media (prefers-reduced-motion: reduce) {
      .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview { transition: none; }
    }
    .em-atlas-preview-head {
      display: flex;
      align-items: center;
      gap: 8px;
      min-inline-size: 0;
      padding: 10px 14px;
      border-block-end: 1px solid var(--em-border);
    }
    .em-atlas-preview-id {
      font-family: var(--em-mono);
      font-variant-numeric: tabular-nums;
      font-size: 16px;
      font-weight: 650;
      white-space: nowrap;
    }
    .em-atlas-preview-time {
      margin-inline-start: auto;
      color: var(--em-text-secondary);
      font-family: var(--em-mono);
      font-variant-numeric: tabular-nums;
      font-size: 11px;
      white-space: nowrap;
    }
    .em-atlas-preview-kind {
      padding: 1px 6px;
      border-radius: 99px;
      color: var(--em-text-primary);
      background: color-mix(in srgb, var(--em-atlas-kind, var(--em-accent)) 18%, var(--em-surface));
      font-size: 12px;
      white-space: nowrap;
    }
    .em-atlas-preview-body {
      display: block;
      margin: 0;
      padding: 12px 14px 10px;
      overflow: hidden;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
      line-height: 1.68;
    }
    .em-atlas-preview-foot {
      margin: 0;
      padding: 8px 14px 10px;
      border-block-start: 1px solid var(--em-border);
      color: var(--em-text-secondary);
      font-size: 11px;
      overflow-wrap: anywhere;
    }

    @container em-atlas (max-width: 980px) {
      .em-atlas[data-view='chart'] > .em-atlas-context { grid-area: hud / 1 / hud-second / -1; }
      .em-atlas[data-view='chart'] > .em-atlas-command {
        grid-area: hud-second / 1 / view / -1;
        inline-size: min(100%, 36rem);
        margin-block-start: var(--em-atlas-hud-row-gap);
      }
      .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu[data-side='down'] {
        inset-block-start: calc(100% + var(--em-atlas-hud-row-gap) + var(--em-atlas-command-height) + 6px);
      }
    }
    @container em-atlas (max-width: 680px) {
      .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-inspector { justify-self: end; }
    }
    @container em-atlas (max-width: 680px) and (max-height: 360px) {
      .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-btn {
        min-block-size: 28px;
        padding-block: 2px;
      }
      .em-atlas[data-view='chart'] > .em-atlas-btn.em-atlas-back {
        grid-area: view / 1 / dock / -1;
        inset-inline-start: 0;
      }
      .em-atlas[data-view='chart'] > .em-atlas-context > .em-atlas-pop > .em-atlas-menu {
        max-block-size: min(48cqb, max(32px, calc(100cqb - 142px)));
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .em-atlas[data-view] :is(.em-atlas-stage, .em-atlas-stack, .em-atlas-card, .em-atlas-menu, .em-atlas-inspector, .em-atlas-compare, .em-atlas-preview, .em-atlas-back, .em-atlas-context, .em-atlas-command, .em-atlas-dock, .em-atlas-day, .em-atlas-project) { animation: none; transition: none; }
    }
    .em-atlas-compare[data-transient=true] { pointer-events:none; }
    @media (prefers-reduced-motion:no-preference) {
      .em-atlas[data-list=true] .em-ins-body { animation:em-atlas-reading 200ms var(--ems-fluid); }
      @keyframes em-atlas-reading { from { opacity:0; transform:translateY(6px); } }
    }
    .em-atlas-cue {
      display:block; margin:0 0 7px; overflow-wrap:anywhere;
      color:var(--em-text-primary); font-size:14px; font-weight:620; line-height:1.5;
    }
    .em-atlas-preview-body > * {
      display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:4; overflow:hidden;
    }
    .em-atlas-preview-body > .em-atlas-cue { -webkit-line-clamp:2; }
    .em-atlas-preview-body > .em-atlas-cue + span { -webkit-line-clamp:3; }
    .em-atlas-preview-body > .em-atlas-cue + span, .em-ins-prose > .em-atlas-cue + span {
      color:color-mix(in srgb,var(--em-text-primary) 78%,var(--em-text-secondary));
    }
    .em-atlas[data-list=true] > :is(.em-atlas-stage,.em-atlas-entry) { opacity:0; pointer-events:none; }
    .em-atlas-switch {
      grid-area:hud / 3 / hud-second / -1; justify-self:end; align-self:center;
      display:flex; gap:2px; padding:3px; position:relative; z-index:21;
      border-radius:999px; background:var(--em-glass-bg); border:1px solid var(--em-border);
      box-shadow:var(--em-shadow); backdrop-filter:blur(var(--em-blur));
    }
    .em-atlas-switch .em-atlas-btn {
      display:flex; gap:6px; align-items:center; border:0; border-radius:999px; font-size:13px;
      padding:6px 12px; white-space:nowrap; color:var(--em-text-secondary);
      transition:background 180ms ease,color 180ms ease;
    }
    .em-atlas-switch .em-atlas-btn[aria-pressed=true] {
      background:color-mix(in srgb,var(--em-text-primary) 10%,var(--em-surface)); color:var(--em-text-primary);
    }
    .em-atlas-results {
      grid-area:view / 1 / dock / -1; z-index:2; align-self:stretch; min-block-size:0; min-inline-size:0;
      margin:var(--em-atlas-gap) 0; border:1px solid var(--em-border); border-radius:var(--em-atlas-radius);
      background:var(--em-glass-bg); backdrop-filter:blur(var(--em-blur)); box-shadow:var(--em-shadow);
      overflow:hidden; opacity:0; transform:translateY(12px); pointer-events:none; visibility:hidden;
      transition:opacity 230ms ease,transform 280ms var(--ems-fluid),margin 260ms var(--ems-fluid),visibility 0s 280ms;
    }
    .em-atlas[data-list=true] .em-atlas-results {
      opacity:1; transform:none; pointer-events:auto; visibility:visible; transition-delay:0s;
    }
    .em-atlas-rows { height:100%; overflow:auto; overscroll-behavior:contain; scrollbar-width:thin; }
    .em-atlas-row {
      display:grid; grid-template-columns:76px minmax(0,1fr) auto; align-items:center;
      width:100%; min-width:0; gap:16px; padding:11px 20px; margin:0; background:none;
      border:0; border-radius:0; text-align:start; color:var(--em-text-primary); font:inherit;
      cursor:pointer; transition:background-color 170ms ease,box-shadow 170ms ease;
    }
    .em-atlas-row + .em-atlas-row { border-top:1px solid var(--em-border); }
    .em-atlas-row:hover, .em-atlas-row:focus-visible {
      background:color-mix(in srgb,var(--em-atlas-kind) 7%,transparent); outline-offset:-2px;
    }
    .em-atlas-row[aria-pressed=true] {
      background:color-mix(in srgb,var(--em-atlas-kind) 12%,transparent); box-shadow:inset 3px 0 var(--em-atlas-kind);
    }
    .em-atlas-index { display:grid; justify-items:start; gap:6px; font-size:13px; font-weight:550; }
    .em-atlas-excerpt { display:grid; gap:3px; min-inline-size:0; line-height:1.4; font-size:13px; }
    .em-atlas-excerpt > * { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .em-atlas-excerpt strong { font-weight:600; font-size:14px; }
    .em-atlas-excerpt strong + span, .em-atlas-excerpt small, .em-atlas-score, .em-atlas-nohits { color:var(--em-text-secondary); }
    .em-atlas-excerpt small, .em-atlas-score { font-size:12px; }
    .em-atlas-nohits { text-align:center; margin:12cqb 16px; }
    @container em-atlas (min-width:681px) {
      .em-atlas[data-inspecting=true][data-list=true] .em-atlas-results { margin-inline-end:calc(min(320px,32cqi) + 10px); }
      .em-atlas-panels { inline-size:100%; }
      .em-atlas-panels > :is(.em-atlas-inspector,.em-atlas-compare),
      .em-atlas[data-view='chart'] > .em-atlas-panels > .em-atlas-preview {
        flex:none; inline-size:min(320px,32cqi);
      }
    }
    @container em-atlas (max-width:980px) {
      .em-atlas[data-search=true] > .em-atlas-context { max-inline-size:calc(100% - 174px); }
      .em-atlas-switch { grid-column:1 / -1; }
      .em-atlas-row { grid-template-columns:64px minmax(0,1fr) auto; gap:8px; padding-inline:12px; }
    }
    @container em-atlas (max-width:680px) {
      .em-atlas[data-inspecting=true][data-list=true] .em-atlas-results { margin-block-end:calc(45cqb + 10px); }
      .em-atlas-row { grid-template-columns:60px minmax(0,1fr); }
      .em-atlas-score,.em-atlas-switch svg { display:none; }
      .em-atlas[data-search=true] > .em-atlas-context { max-inline-size:calc(100% - 132px); }
      .em-atlas-switch .em-atlas-btn { padding-inline:8px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .em-atlas-results,.em-atlas-row,.em-atlas-switch .em-atlas-btn { transition:none; }
    }
    `;

    module.exports = { LAYOUT_CSS };
    return module.exports
  })()
  // shared/graph/inspector.js
  modules["./inspector"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    const { KINDS, RELS, UNFILED, pairKey, shortSession, stamp } = require('./model')

    const KIND_STYLE = {
      决定: 'var(--em-kind-decision, var(--em-accent))',
      尝试: 'var(--em-kind-attempt, var(--em-accent))',
      结果: 'var(--em-kind-result, var(--em-accent))',
      变更: 'var(--em-kind-change, var(--em-accent))',
      教训: 'var(--em-kind-lesson, var(--em-accent))',
    }
    const REL_STYLE = {
      改变: 'var(--em-rel-change, #d9a05b)',
      否定: 'var(--em-rel-negate, #d0707f)',
      重复: 'var(--em-rel-repeat, #6fae9c)',
      因为: 'var(--em-rel-because, #a08ad8)',
      细化: 'var(--em-rel-refine, #6f9fd8)',
    }
    const NONE_STYLE = 'var(--em-rel-none, var(--em-text-secondary))'
    const AXIS_LABELS = ['重复', '改变', '否定', '都不是']
    const DETAIL_LABELS = ['因为', '细化', '都不是']
    const projectChoices = (projects, current) => {
      const names = new Set(projects.filter((p) => p.status !== 'archived').map((p) => p.name))
      if (current) names.add(current)
      names.delete(UNFILED)
      return [...names].map((name) => ({ value: name, label: name }))
    }
    const choices = (items, t) => items.map((value) => ({ value, label: t(value) }))
    const otherId = (edge, id) => edge.src === id ? edge.dst : edge.src
    const relStyle = (rel) => REL_STYLE[rel] || NONE_STYLE
    const format = (t, key, tokens) => t(key).replace(/\{(\w+)\}/g, (whole, k) => tokens[k] ?? whole)
    const message = (err) => String(err?.message || err)

    // At most two hops, as in the old atom focus ring. A grey, evaluated pair is
    // inspectable from the connected-edges list but cannot be a step in a chain.
    function explicitPaths(graph, id, mine) {
      const first = new Map()
      for (const edge of mine) {
        const other = otherId(edge, id)
        if (edge.kind === 'rel' && other !== id && !first.has(other)) first.set(other, edge)
      }
      const second = new Map()
      for (const via of [...first.keys()].sort((a, b) => a - b).slice(0, 16)) {
        for (const edge of graph.adjacency.get(via) || []) {
          const end = otherId(edge, via)
          if (edge.kind !== 'rel' || end === id || first.has(end) || second.has(end) || !graph.byId.has(end)) continue
          second.set(end, { end, via, first: first.get(via), second: edge })
        }
      }
      return [...second.values()].sort((a, b) => a.end - b.end).slice(0, 16)
    }

    function createInspector(React, Choice) {
      const { createElement: h, useEffect, useMemo, useRef, useState } = React
      const hint = (text) => h('div', { className: 'em-ins-hint' }, text)
      const mono = (text) => h('span', { className: 'em-ins-mono' }, text)
      const kindTag = (kind, t) => h('span', { className: 'em-ins-kind', style: { '--em-ins-mark': KIND_STYLE[kind] } }, t(kind))
      const action = (label, onClick, disabled, variant) => h('button', {
        type: 'button', className: 'em-ins-action', 'data-variant': variant, onClick, disabled,
      }, label)

      function Drawer({ t, title, subtitle, ariaLabel, color, closeLabel, onClose, children }) {
        return h('aside', { className: 'em-ins-drawer', role: 'dialog', 'aria-label': ariaLabel || title },
          h('header', { className: 'em-ins-header' },
            h('div', { className: 'em-ins-heading' },
              h('h2', { className: 'em-ins-title', style: { color } }, title),
              subtitle),
            h('button', { type: 'button', className: 'em-ins-close', onClick: onClose,
              title: closeLabel || t('关闭'), 'aria-label': closeLabel || t('关闭') }, '×')),
          h('div', { className: 'em-ins-body' }, children))
      }

      function useWrite(t, onSaved) {
        const [busy, setBusy] = useState(false)
        const [err, setErr] = useState('')
        const [note, setNote] = useState('')
        const run = async (write, done, nextSelection, afterSave) => {
          if (busy) return
          setBusy(true)
          setErr('')
          setNote('')
          try {
            const result = await write()
            if (done) setNote(done(result))
            try {
              if (nextSelection) await onSaved?.(nextSelection)
              else await onSaved?.()
              if (afterSave) afterSave(result)
            } catch (e) {
              setErr(t('写入成功，刷新失败：') + message(e))
            }
          } catch (e) {
            setErr(message(e))
          } finally {
            setBusy(false)
          }
        }
        return { busy, err, note, run }
      }

      function Feedback({ err, note }) {
        return h(React.Fragment, null,
          note && h('div', { className: 'em-ins-note', role: 'status' }, note),
          err && h('div', { className: 'em-ins-error', role: 'alert' }, err))
      }

      function Endpoint({ atom, role, t, onSelectAtom }) {
        return atom ? h('button', {
          type: 'button', className: 'em-ins-endpoint', onClick: () => onSelectAtom(atom.id),
        }, h('span', { className: 'em-ins-endpoint-head' },
          mono(`#${atom.id}`), kindTag(atom.kind, t), h('span', { className: 'em-ins-endpoint-role' }, role)),
        h('span', { className: 'em-ins-endpoint-text' }, atom.user_cue && h('strong', { className: 'em-atlas-cue' }, atom.user_cue), atom.text)) : null
      }

      function Connected({ graph, atom, t, onSelectAtom, onSelectEdge }) {
        const id = atom.id
        const mine = graph.adjacency.get(id) || []
        const paths = useMemo(() => explicitPaths(graph, id, mine), [graph, id, mine])
        const upstream = [], downstream = [], evaluated = []
        for (const edge of mine) {
          if (edge.kind === 'none') evaluated.push(edge)
          else if (edge.src === id) upstream.push(edge) // API directs the later event to the earlier one.
          else downstream.push(edge)
        }
        const rows = (edges) => h('div', { className: 'em-ins-rows' }, edges.map((edge) => {
          const other = otherId(edge, id)
          const neighbor = graph.byId.get(other)
          const rel = edge.kind === 'none' ? t('无') : t(edge.rel)
          return h('div', { key: edge.key, className: 'em-ins-link', style: { '--em-ins-mark': relStyle(edge.rel) } },
            h('button', { type: 'button', className: 'em-ins-jump', onClick: () => onSelectAtom(other), disabled: !neighbor },
              mono(`#${other}`), h('span', { className: 'em-ins-preview', title: neighbor?.text }, neighbor?.user_cue || neighbor?.text)),
            h('button', { type: 'button', className: 'em-ins-path-rel', onClick: () => onSelectEdge(edge.key),
              title: `${rel} · #${edge.src} → #${edge.dst}` }, rel, edge.edited_ts ? ' ✎' : null))
        }))
        const section = (label, edges) => edges.length > 0 && h('section', { className: 'em-ins-section' },
          h('h3', null, t(label), ' ', mono(edges.length)), rows(edges))
        return h(React.Fragment, null,
          section('上游关联', upstream), section('下游关联', downstream),
          !mine.length && hint(t('没有边')),
          evaluated.length > 0 && h('details', { className: 'em-ins-secondary' },
            h('summary', null, t('灰边'), ' ', mono(evaluated.length)), rows(evaluated)),
          paths.length ? h('section', { className: 'em-ins-section' },
            h('h3', null, t('相关关系链')),
            h('div', { className: 'em-ins-rows' }, paths.map(({ end, via, first, second }) => h('div', {
              key: end, className: 'em-ins-path',
            }, mono(`#${id}`),
            h('button', { type: 'button', className: 'em-ins-path-rel', onClick: () => onSelectEdge(first.key),
              style: { '--em-ins-mark': relStyle(first.rel) } }, `${first.src === id ? '→' : '←'} ${t(first.rel)}`),
            h('button', { type: 'button', className: 'em-ins-path-atom', onClick: () => onSelectAtom(via),
              title: graph.byId.get(via)?.text }, `#${via}`),
            h('button', { type: 'button', className: 'em-ins-path-rel', onClick: () => onSelectEdge(second.key),
              style: { '--em-ins-mark': relStyle(second.rel) } }, `${second.src === via ? '→' : '←'} ${t(second.rel)}`),
            h('button', { type: 'button', className: 'em-ins-path-atom', onClick: () => onSelectAtom(end),
              title: graph.byId.get(end)?.text }, `#${end}`))))) : null)
      }

      function CreateInspector({ selection, t, api, kinds, projects, onClose, onCreated }) {
        const [kind, setKind] = useState(kinds.includes('决定') ? '决定' : kinds[0] || '决定')
        const [project, setProject] = useState(selection.project || UNFILED)
        const [when, setWhen] = useState(() => {
          const now = new Date(), local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
          return (selection.date || local.slice(0, 10)) + local.slice(10)
        })
        const [text, setText] = useState('')
        const [busy, setBusy] = useState(false), [error, setError] = useState('')
        const submit = async () => {
          if (busy || !text.trim()) return
          const stamp = new Date(when).getTime() / 1000
          if (!Number.isFinite(stamp)) { setError(t('请选择有效时间')); return }
          setBusy(true); setError('')
          try {
            const result = await api.createEvent({ kind, text: text.trim(), project: project === UNFILED ? null : project, ts: stamp })
            onCreated(result.id, { kind, project, date: when.slice(0, 10) })
          } catch (err) { setError(message(err)); setBusy(false) }
        }
        return h(Drawer, { t, title: t('新建记忆'), onClose },
          h('div', { className: 'em-ins-fields em-ins-fields-atom' },
            h(Choice, { t, fit: true, label: t('类型'), value: kind, options: choices(kinds, t), onChange: setKind, disabled: busy }),
            h(Choice, { t, fit: true, label: t('所属项目'), value: project, options: [{ value: UNFILED, label: t(UNFILED) }, ...projectChoices(projects, project)], onChange: setProject, disabled: busy })),
          h('label', { className: 'em-ins-field' }, t('日期时间'), h('input', { className: 'em-ins-text', type: 'datetime-local', step: 1, value: when, onChange: (e) => setWhen(e.target.value), disabled: busy })),
          h('label', { className: 'em-ins-field' }, t('正文'), h('textarea', { className: 'em-ins-text', rows: 5, value: text, onChange: (e) => setText(e.target.value), disabled: busy })),
          h('div', { className: 'em-ins-actions' }, action(busy ? t('创建中…') : t('创建记忆'), submit, busy || !text.trim(), 'primary'), action(t('取消'), onClose, busy)),
          error && h('div', { className: 'em-ins-error', role: 'alert' }, error))
      }

      function AtomInspector({ atom, t, api, graph, kinds, projects, onClose, onSaved, onSelectAtom, onSelectEdge }) {
        const initialProject = atom.project || UNFILED
        const [cue, setCue] = useState(atom.user_cue || '')
        const [text, setText] = useState(atom.text)
        const [kind, setKind] = useState(atom.kind)
        const [project, setProject] = useState(initialProject)
        const [editing, setEditing] = useState(false)
        const [confirmDelete, setConfirmDelete] = useState(false)
        const deleteRef = useRef(null)
        useEffect(() => {
          if (!confirmDelete) return undefined
          deleteRef.current?.querySelector('button')?.focus()
          const timer = setTimeout(() => setConfirmDelete(false), 4000)
          return () => clearTimeout(timer)
        }, [confirmDelete])
        const feedback = useWrite(t, onSaved)
        const { busy, run } = feedback
        useEffect(() => {
          setCue(atom.user_cue || '')
          setText(atom.text)
          setKind(atom.kind)
          setProject(initialProject)
        }, [atom.text, atom.user_cue, atom.kind, initialProject])

        // Only send actually modified fields; merely including kind/project can reseat candidates.
        const changes = {}
        if (cue.trim() !== (atom.user_cue || '')) changes.user_cue = cue.trim() || null
        if (text.trim() !== atom.text.trim()) changes.text = text
        if (kind !== atom.kind) changes.kind = kind
        if (project !== initialProject) changes.project = project === UNFILED ? null : project
        const dirty = Object.keys(changes).length > 0
        const save = () => run(() => api.updateEvent({ id: atom.id, ...changes }), (res) => {
          const bits = [res?.vector === 'updated'
            ? format(t, '已保存，Embedding 向量已重算（{n} 维）', { n: res.dim })
            : t('已保存；向量没有更新：') + (res?.note || t('未知原因'))]
          if (res?.reseat) bits.push(t('。项目/类型变了：下一轮连边会从这条之前重选候选，判过的对不再问，已有的边一条不删'))
          if (res?.cross) bits.push(' · ' + format(t, '跨项目标记 {n} 条已修正', { n: res.cross }))
          return bits.join('')
        })

        return h(Drawer, { t, title: `#${atom.id}`, subtitle: kindTag(atom.kind, t), onClose },
          h('div', { className: 'em-ins-meta' },
            mono(stamp(atom.ts)),
            h('span', { title: atom.session || undefined }, t('会话：') + (atom.session ? shortSession(atom.session) : t('无会话'))),
            atom.edited_ts ? h('span', null, t('✎ 人工修改于 ') + stamp(atom.edited_ts)) : null),
          !editing && h('div', { className: 'em-ins-prose' },
            atom.user_cue && h('strong', { className: 'em-atlas-cue' }, atom.user_cue),
            h('span', null, atom.text)),
          !editing && h('div', { className: 'em-ins-actions' },
            action(t('编辑记忆'), () => setEditing(true)),
            h('div', { ref: deleteRef, className: 'em-ins-delete', onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setConfirmDelete(false) } },
              confirmDelete ? h(React.Fragment, null,
                action(t('确认遗忘'), () => run(() => api.deleteEvent(atom.id), () => '', undefined, () => onClose()), busy, 'danger'),
                action(t('取消'), () => setConfirmDelete(false), busy),
                h('div', { className: 'em-ins-delete-note' }, t('确认遗忘这条记忆？相关连边和整理证据会一并移除')))
                : action(t('遗忘此记忆'), () => setConfirmDelete(true), busy, 'subtle-danger'))),
          editing && h(React.Fragment, null,
          h('div', { className: 'em-ins-fields em-ins-fields-atom' },
            h(Choice, { t, fit: true, label: t('类型'), value: kind, options: choices(kinds, t), onChange: setKind, disabled: busy }),
            h(Choice, { t, fit: true, label: t('所属项目'), value: project,
              options: [{ value: UNFILED, label: t(UNFILED) }, ...projectChoices(projects, initialProject)],
              onChange: setProject, disabled: busy })),
          h('label', { className: 'em-ins-field' }, t('用户诉求'), h('textarea', {
            className: 'em-ins-text', value: cue, rows: 2, maxLength: 500, onChange: (e) => setCue(e.target.value), disabled: busy,
          })),
          h('label', { className: 'em-ins-field' }, t('正文'), h('textarea', {
            className: 'em-ins-text', value: text, rows: 5, onChange: (e) => setText(e.target.value), disabled: busy,
          })),
          h('div', { className: 'em-ins-actions' },
            action(busy ? t('保存中…') : t('保存并更新向量'), save, busy || !dirty || !text.trim(), 'primary'),
            action(t('收起编辑'), () => { setEditing(false); setCue(atom.user_cue || ''); setText(atom.text); setKind(atom.kind); setProject(initialProject) }, busy))),
          h(Feedback, feedback),
          h(Connected, { graph, atom, t, onSelectAtom, onSelectEdge }))
      }

      function BatchInspector({ ids, t, api, projects, kinds, onClose, onSaved }) {
        const [project, setProject] = useState('')
        const [kind, setKind] = useState('')
        const feedback = useWrite(t, onSaved)
        const { busy, run } = feedback
        const dirty = Boolean(project || kind)
        const apply = () => run(() => {
          const body = { ids }
          if (project) body.project = project === UNFILED ? null : project
          if (kind) body.kind = kind
          return api.updateEvents(body)
        }, (res) => {
          const vector = res?.vector || {}
          const bits = [format(t, '已改 {n} 条', { n: res?.updated ?? ids.length })]
          if (vector.skipped) {
            bits.push(format(t, '向量 {a} 条重算 / {b} 条跳过（', { a: vector.updated ?? 0, b: vector.skipped })
              + (vector.note || t('未知原因')) + '）')
          } else if (vector.updated) bits.push(format(t, '向量 {n} 条已重算', { n: vector.updated }))
          if (res?.cross) bits.push(format(t, '跨项目标记 {n} 条已修正', { n: res.cross }))
          bits.push(res?.reseat
            ? t('已标记重算候选边：下一轮连边会从最早的这条之前开始，判过的对不再问')
            : t('候选边不用重算：游标已经在这批事件之前'))
          if (res?.missing?.length) bits.push(format(t, '{n} 条不存在，已跳过', { n: res.missing.length }))
          setProject('')
          setKind('')
          return bits.join(' · ')
        })
        return h(Drawer, { t, title: t('批量编辑'), subtitle: hint(ids.length + t(' 个原子')),
          closeLabel: t('取消选择'), onClose },
        hint(t('编号：') + ids.slice(0, 12).join('、') + (ids.length > 12 ? ' …' : '')),
        h('div', { className: 'em-ins-fields em-ins-fields-batch' },
          h(Choice, { t, fit: true, label: t('所属项目'), value: project, options: [
            { value: '', label: t('— 不改项目 —') }, { value: UNFILED, label: t('未归类（清空项目）') }, ...projectChoices(projects),
          ], onChange: setProject, disabled: busy }),
          h(Choice, { t, fit: true, label: t('类型'), value: kind, options: [
            { value: '', label: t('— 不改类型 —') }, ...choices(kinds, t),
          ], onChange: setKind, disabled: busy })),
        h('div', { className: 'em-ins-actions' }, action(busy ? t('应用中…') : t('应用'), apply, busy || !dirty, 'primary')),
        hint(dirty ? t('改项目会重算向量与跨项目标记；已有的边一条不删') : t('选项目或类型后应用')),
        h(Feedback, feedback))
      }

      function Probability({ t, title, probs, chosen }) {
        const rows = Object.entries(probs || {}).filter(([, p]) => p != null && Number.isFinite(Number(p)))
          .sort((a, b) => Number(b[1]) - Number(a[1]))
        const max = Math.max(0.0001, ...rows.map(([, p]) => Number(p)))
        return h('section', { className: 'em-ins-prob' },
          h('h3', null, title),
          chosen !== undefined ? hint(t('模型原判：') + t(chosen || '未接受关系')) : null,
          rows.length ? rows.map(([label, p]) => h('div', {
            className: 'em-ins-prob-row', key: label, 'data-chosen': chosen === label ? '1' : undefined,
          }, h('span', null, t(label)), h('span', { className: 'em-ins-prob-track', 'aria-hidden': true }, h('span', {
            className: 'em-ins-prob-fill', style: { width: `${Math.max(0, Number(p)) / max * 100}%`, background: relStyle(label) },
          })), mono(Number(p).toFixed(3)))) : hint(t('（这一问没有留档）')))
      }

      function EdgeInspector({ edge, t, api, graph, rels, onClose, onSaved, onSelectAtom }) {
        const existing = edge.kind === 'rel'
        const initialRel = existing ? edge.rel : ''
        const [rel, setRel] = useState(initialRel)
        const feedback = useWrite(t, onSaved)
        const { busy, run } = feedback
        useEffect(() => setRel(initialRel), [initialRel])
        const src = graph.byId.get(edge.src), dst = graph.byId.get(edge.dst)
        const pair = edge.pair
        const n = Object.keys(edge.probs || {}).length
        const ownAxis = n >= 4 ? edge.probs : null
        const ownDetail = n === 3 ? edge.probs : null
        const conf = edge.conf != null && Number.isFinite(Number(edge.conf)) ? Number(edge.conf).toFixed(3) : '–'
        const provenance = edge.decided_by === 'human' ? t('人工')
          : edge.decided_by === 'jev' || edge.decided_by === 'llm_batch' ? t('模型判定') : edge.decided_by
        // Null archived labels mean a judgement accepted no relation. Never substitute
        // the current hand-edited edge for an explicit empty model judgement.
        const original = (field, probs, labels) => {
          if (pair && field in pair) return pair[field] === null && !probs ? undefined : pair[field]
          return probs && edge.decided_by !== 'human' && labels.includes(edge.rel) ? edge.rel : undefined
        }
        const axis = pair?.axis_probs || ownAxis
        const detail = pair?.detail_probs || ownDetail
        const save = () => run(() => api.putEdge({
          src: edge.src, dst: edge.dst, rel, old_rel: existing ? edge.rel : null, conf: edge.conf,
        }), null, { type: 'edge', key: `r|${pairKey(edge)}|${rel}` })
        const remove = () => run(() => api.deleteEdge({ src: edge.src, dst: edge.dst, rel: edge.rel }))
        return h(Drawer, { t, title: existing ? t(edge.rel) : t('判定：无关系'), subtitle: mono(`#${edge.src} → #${edge.dst}`),
          ariaLabel: t('关系'), color: existing ? relStyle(edge.rel) : undefined, onClose },
        h('div', { className: 'em-ins-meta' },
          existing ? h('span', null, t('置信 ') + conf + (provenance ? ` · ${provenance}` : ''))
            : h('span', null, t('这一对问过模型，但没有过 margin —— 没有连边')),
          edge.cross ? h('span', null, t('跨项目')) : null,
          edge.edited_ts ? h('span', null, t('✎ 人工修改于 ') + stamp(edge.edited_ts)) : null),
        h('div', { className: 'em-ins-rows' },
          h(Endpoint, { atom: src, role: t('后'), t, onSelectAtom }), h(Endpoint, { atom: dst, role: t('前'), t, onSelectAtom })),
        h(Choice, { t, fit: true, label: t(existing ? '改这条边的关系' : '人工连一条边'), value: rel,
          options: [...(!existing ? [{ value: '', label: t('— 选一个关系 —') }] : []), ...choices(rels, t)],
          onChange: setRel, disabled: busy }),
        h('div', { className: 'em-ins-actions' },
          action(busy ? t('保存中…') : t(existing ? '保存关系' : '连上'), save, busy || !rel || rel === initialRel, 'primary'),
          existing ? action(t('断开'), remove, busy, 'danger') : null),
        h(Feedback, feedback),
        h(Probability, { t, title: t('问题一 · 后一条相对前一条'), probs: axis, chosen: original('axis_label', axis, AXIS_LABELS) }),
        h(Probability, { t, title: t('问题二 · 补充关系'), probs: detail, chosen: original('detail_label', detail, DETAIL_LABELS) }))
      }

      return function Inspector(props) {
        const { selection, graph, t = (key) => key, kinds = KINDS, rels = RELS, projects = [] } = props
        if (!selection) return null
        const shared = { ...props, t, kinds, rels, projects }
        if (selection.type === 'create') return h(CreateInspector, { ...shared })
        if (selection.type === 'atom') {
          const atom = graph.byId.get(selection.id)
          return atom ? h(AtomInspector, { ...shared, key: atom.id, atom }) : null
        }
        if (selection.type === 'edge') {
          const edge = graph.edgeByKey.get(selection.key)
          return edge ? h(EdgeInspector, { ...shared, key: edge.key, edge }) : null
        }
        if (selection.type === 'batch' && selection.ids.length) {
          const { ids } = selection
          return h(BatchInspector, { ...shared, key: [...ids].sort((a, b) => a - b).join(','), ids })
        }
        return null
      }
    }

    const INSPECTOR_CSS = String.raw`
    .em-ins-drawer{box-sizing:border-box;display:flex;flex-direction:column;inline-size:100%;min-inline-size:0;min-block-size:0;max-block-size:100%;overflow:hidden;pointer-events:auto;color:var(--em-text-primary);background:var(--em-glass-bg);border:1px solid var(--em-border);border-radius:16px;box-shadow:var(--em-shadow);backdrop-filter:blur(var(--em-blur, 12px));font-size:13px;line-height:1.45}
    .em-ins-header,.em-ins-body,.em-ins-heading,.em-ins-meta,.em-ins-fields,.em-ins-actions,.em-ins-endpoint-head,.em-ins-path{display:flex;gap:8px;min-inline-size:0}
    .em-ins-header{align-items:center;justify-content:space-between;flex:none;padding:10px 12px 10px 14px;border-bottom:1px solid var(--em-border)}
    .em-ins-heading{align-items:center;flex-wrap:wrap}
    .em-ins-header h2,.em-ins-section h3,.em-ins-prob h3{margin:0;color:var(--em-text-primary);font-size:13px;font-weight:650}
    .em-ins-header h2{font-size:16px}
    .em-ins-body{flex:1 1 auto;flex-direction:column;gap:12px;min-block-size:0;overflow:auto;overflow-x:hidden;overscroll-behavior:contain;padding:12px 14px 14px}
    .em-ins-meta,.em-ins-hint,.em-ins-endpoint-role,.em-ins-preview{font-size:12px;color:var(--em-text-secondary)}
    .em-ins-meta,.em-ins-actions,.em-ins-path{align-items:center;flex-wrap:wrap}
    .em-ins-meta,.em-ins-hint,.em-ins-note,.em-ins-error{overflow-wrap:anywhere}
    .em-ins-meta{column-gap:10px}
    .em-ins-fields{flex-wrap:wrap}
    .em-ins-fields>*{flex:1 1 10ch;min-inline-size:0}
    .em-ins-fields-atom{flex-wrap:nowrap;align-items:center;inline-size:100%}
    .em-ins-fields-atom> :first-child{flex:0 0 auto}
    .em-ins-fields-atom> :last-child{flex:1 1 0;min-inline-size:0}
    .em-ins-fields-atom> :last-child>.em-atlas-btn{inline-size:100%;justify-content:space-between}
    .em-ins-fields-atom> :first-child>.em-atlas-menu{inline-size:max-content;min-inline-size:max(100%,88px)}
    .em-ins-fields-atom> :last-child>.em-atlas-menu{box-sizing:border-box;inset-inline:auto 0;inline-size:max-content;min-inline-size:0;max-inline-size:100%;overflow-x:hidden}
    .em-ins-fields-atom> :last-child>.em-atlas-menu .em-atlas-menu-item{white-space:normal;overflow-wrap:anywhere}
    .em-ins-fields-batch>*{flex:1 1 16rem}
    .em-ins-fields-batch .em-atlas-pop>.em-atlas-btn{inline-size:100%;justify-content:space-between}
    .em-ins-fields-batch .em-atlas-menu{box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%}
    .em-ins-drawer .em-atlas-pop{min-inline-size:0;max-inline-size:100%}
    .em-ins-drawer .em-atlas-menu{box-sizing:border-box;max-inline-size:100%}
    /* Grow the drawer while a menu is open so the menu lands inside the rounded
       clip; the menu itself is capped to the measured room by Pop.fitMenu. */
    .em-ins-drawer:has(.em-atlas-menu){min-block-size:min(100%,480px)}
    .em-ins-field,.em-ins-section,.em-ins-prob,.em-ins-rows{display:grid;gap:6px;min-inline-size:0}
    .em-ins-close,.em-ins-endpoint,.em-ins-action,.em-ins-link button,.em-ins-path button,.em-ins-text{box-sizing:border-box;min-inline-size:0;border:1px solid var(--em-border);border-radius:8px;background:var(--em-surface);color:inherit;font:inherit}
    .em-ins-close,.em-ins-endpoint,.em-ins-action,.em-ins-link button,.em-ins-path button,.em-ins-secondary summary{cursor:pointer}
    .em-ins-close{flex:none;display:grid;place-items:center;width:30px;height:30px;font-size:18px;line-height:1}
    .em-ins-endpoint{text-align:start}
    .em-ins-endpoint{display:grid;gap:3px;border-radius:10px;padding:8px 10px}
    .em-ins-endpoint-head{align-items:center}
    .em-ins-endpoint-role{margin-inline-start:auto}
    .em-ins-endpoint-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden;overflow-wrap:anywhere}
    .em-ins-mono,.em-ins-path-atom{font-family:var(--em-mono, monospace);font-variant-numeric:tabular-nums;white-space:nowrap}
    .em-ins-kind{padding:1px 6px;border-radius:99px;color:var(--em-text-primary);background:color-mix(in srgb,var(--em-ins-mark,var(--em-accent)) 18%,var(--em-surface));font-size:12px}
    .em-ins-text{inline-size:100%;min-block-size:72px;padding:8px 10px;resize:vertical}
    .em-ins-action{padding:5px 10px;min-block-size:30px}
    .em-ins-delete{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;margin-inline-start:auto}
    .em-ins-delete-note{flex-basis:100%;font-size:11px;line-height:1.4;color:var(--em-text-secondary);text-align:end}
    .em-ins-action[data-variant=subtle-danger]{color:var(--em-text-secondary)}
    .em-ins-action[data-variant=subtle-danger]:not(:disabled):hover{color:var(--em-danger,var(--em-kind-lesson));border-color:var(--em-danger,var(--em-kind-lesson));background:color-mix(in srgb,var(--em-danger,var(--em-kind-lesson)) 12%,var(--em-surface))}
    .em-ins-action[data-variant=primary]{border-color:color-mix(in srgb,var(--em-accent) 48%,var(--em-border));background:color-mix(in srgb,var(--em-accent) 20%,var(--em-surface));font-weight:650}
    .em-ins-action[data-variant=danger],.em-ins-error{border-color:color-mix(in srgb,var(--em-danger,var(--em-kind-lesson)) 55%,var(--em-border));background:color-mix(in srgb,var(--em-danger,var(--em-kind-lesson)) 14%,var(--em-surface))}
    .em-ins-drawer button:disabled{opacity:.55;cursor:not-allowed}
    .em-ins-close:hover,.em-ins-endpoint:hover,.em-ins-link button:hover,.em-ins-path button:hover,.em-ins-action:not(:disabled):hover{border-color:var(--em-accent)}
    .em-ins-drawer button:focus-visible,.em-ins-text:focus-visible{outline:2px solid var(--em-accent);outline-offset:1px}
    .em-ins-note,.em-ins-error{padding:7px 9px;border-width:1px;border-style:solid;border-radius:8px}
    .em-ins-note{border-color:var(--em-border);background:var(--em-surface)}
    .em-ins-section{padding-top:9px;border-top:1px solid var(--em-border)}
    .em-ins-prose{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.68}
    .em-ins-secondary summary{color:var(--em-text-secondary);margin-block-end:6px}
    .em-ins-link{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px}
    .em-ins-link button{padding:5px 7px;line-height:1.3}
    .em-ins-link .em-ins-path-rel{border-color:color-mix(in srgb,var(--em-ins-mark) 50%,var(--em-border));white-space:nowrap}
    .em-ins-jump{display:flex;align-items:center;gap:7px;text-align:start}
    .em-ins-preview{min-inline-size:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .em-ins-path{gap:4px}
    .em-ins-path button{padding:2px 4px}
    .em-ins-path .em-ins-path-rel{border-color:color-mix(in srgb,var(--em-ins-mark) 55%,var(--em-border))}
    .em-ins-prob{padding:8px 10px;background:var(--em-surface);border:1px solid var(--em-border);border-radius:10px}
    .em-ins-prob-row{display:grid;grid-template-columns:minmax(5ch,auto) minmax(0,1fr) auto;align-items:center;gap:8px;padding:1px 4px;border-radius:4px}
    .em-ins-prob-row[data-chosen='1']{background:color-mix(in srgb,var(--em-accent) 15%,transparent);font-weight:650}
    .em-ins-prob-track{min-inline-size:0;height:4px;border-radius:4px;background:var(--em-border);overflow:hidden}
    .em-ins-prob-fill{display:block;height:100%;border-radius:inherit}
    `

    module.exports = { createInspector, INSPECTOR_CSS }
    return module.exports
  })()
  // shared/graph/page.js
  modules["./page"] = (() => {
    const module = { exports: {} }
    const require = (id) => modules[id]
    'use strict'

    const M = require('./model')
    const GAP = 8
    // A menu inside the inspector opens either down or up, whichever side has room
    // inside the scrolling body, and never grows past that room: the drawer clips
    // at its rounded edge, so capping the menu is what keeps every option reachable.
    function fitMenu(trigger, panel, gap = GAP) {
      const below = panel.bottom - trigger.bottom - gap
      const above = trigger.top - panel.top - gap
      const side = below >= 160 || below >= above ? 'down' : 'up'
      const space = side === 'down' ? below : above
      return { side, maxHeight: Math.min(320, Math.max(0, Math.floor(space))) }
    }
    const { createGraphCanvas } = require('./canvas')
    const { ATLAS_CSS, observeGraphTheme } = require('./theme')
    const { nextThemeMode } = require('../theme/mode')
    const { LAYOUT_CSS } = require('./styles')
    const { createInspector, INSPECTOR_CSS } = require('./inspector')

    const KIND_SLUG = ['decision', 'attempt', 'result', 'change', 'lesson']
    const MODE_TITLE = { host: '跟随宿主', paper: '浅色', obsidian: '暗黑' }
    const ICON_PATH = {
      back: 'M19 12H5m6-6-6 6 6 6',
      reset: 'M12 8v8M8 12h8m5 0h2M1 12h2m9-11v2m0 18v2m-3-3H7a3 3 0 0 1-3-3v-2m16 0v2a3 3 0 0 1-3 3h-2M4 9V7a3 3 0 0 1 3-3h2m6 0h2a3 3 0 0 1 3 3v2',
      restore: 'M9 14 4 9l5-5M4 9h10a5 5 0 0 1 0 10h-3',
      refresh: 'M20 7v5h-5m5 0a8 8 0 1 0-2 5.3',
      host: 'M12 5a7 7 0 1 1 0 14 7 7 0 0 1 0-14Zm0 0v14',
      paper: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm0-6v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19m0-14-1.5 1.5m-11 11L5 19',
      obsidian: 'M20.7 14.2A8.7 8.7 0 0 1 9.8 3.3a8.7 8.7 0 1 0 10.9 10.9Z',
      list: 'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
      chart: 'M4 16l6-10 9 6-6 7-9-3M6 16a2 2 0 1 1-4 0 2 2 0 1 1 4 0M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
      search: 'M10.5 4.5a6 6 0 1 1 0 12 6 6 0 0 1 0-12ZM15 15l4.5 4.5',
      submit: 'M19 7v4a3 3 0 0 1-3 3H5m4-4-4 4 4 4',
      close: 'm6 6 12 12M18 6 6 18',
    }
    const DIM_TITLE = { date: '日期', project: '项目' }
    const EMPTY_GRAPH = M.indexGraph({})
    const EMPTY_LIST = []

    // Both the anchor and the result are in root CSS pixels, independent of canvas DPR.
    function placePreview(x, y, width, height, cardWidth, cardHeight, preferLeft = false) {
      const inset = 10, gap = 16
      const fit = (v, extent, size) => Math.max(inset, Math.min(v, extent - size - inset))
      const right = x + gap, left = x - cardWidth - gap
      if (right + cardWidth + inset <= width || left >= inset) {
        return { left: fit(preferLeft && left >= inset ? left : right + cardWidth + inset <= width ? right : left, width, cardWidth),
          top: fit(y - 24, height, cardHeight) }
      }
      const below = y + gap, above = y - cardHeight - gap
      const top = below + cardHeight + inset <= height ? below : above >= inset ? above
        : height - y > y ? below : above
      return { left: fit(x - cardWidth / 2, width, cardWidth), top: fit(top, height, cardHeight) }
    }

    function resolveGraphIntent(intent, { graph, projectGroups, dimension, focus, filters, onlyHits, hits }) {
      const kind = typeof intent.kind === 'string' && intent.kind
      const project = intent.project
      const byId = project?.id != null && projectGroups.find((group) => group.project?.id != null && String(group.project.id) === String(project.id))
      const projectKey = byId?.key || (typeof project?.name === 'string' && project.name.trim())
      if (!projectKey && !kind && (!intent.tour || focus != null)) return null

      const nextDimension = projectKey ? 'project' : dimension
      const nextFilters = { ...filters }
      if (kind) nextFilters.kinds = [kind]
      if (projectKey && nextFilters.project !== projectKey) nextFilters.project = ''
      const atoms = projectKey ? projectGroups.find((group) => group.key === projectKey)?.atoms || EMPTY_LIST : graph.events
      const visible = M.filterGraph(graph, nextFilters, 'only', onlyHits ? hits : null).visible
      const latest = (items) => items.reduce((best, atom) => !best || atom.ts > best.ts || atom.ts === best.ts && atom.id > best.id ? atom : best, null)
      const inScope = atoms.filter((atom) => visible.has(atom.id))
      const local = inScope.filter((atom) => focus != null && M.facetValue(atom, nextDimension) === focus)
      const atom = latest(local) || latest(inScope) || latest(kind ? atoms.filter((item) => item.kind === kind) : atoms)
      // Keep existing controls wherever possible. If their intersection would make
      // a nonempty deep link look empty, relax only controls that exclude its anchor.
      if (atom && !visible.has(atom.id)) {
        for (const facet of ['project', 'date', 'session']) {
          if (nextFilters[facet] && nextFilters[facet] !== M.facetValue(atom, facet)) nextFilters[facet] = ''
        }
        if (nextFilters.kinds && !nextFilters.kinds.includes(atom.kind)) nextFilters.kinds = null
        if (nextFilters.rels.length && !graph.adjacency.get(atom.id)?.some((edge) => nextFilters.rels.includes(M.relKey(edge)))) nextFilters.rels = []
        if (hits && !hits.has(atom.id)) onlyHits = false
      }
      const fallback = focus ?? M.facetValue(latest(graph.events) || {}, nextDimension)
      const key = projectKey || (atom && M.facetValue(atom, nextDimension)) || fallback || (nextDimension === 'project' ? M.UNFILED : M.dayKey(Date.now() / 1000))
      return { dimension: nextDimension, key, filters: nextFilters, onlyHits }
    }

    function createGraphPage(React) {
      const h = React.createElement
      const { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useId } = React
      const btn = (text, props = {}) => h('button', { type: 'button', ...props, className: `em-atlas-btn${props.className ? ' ' + props.className : ''}` }, text)
      const menuItem = (text, props) => btn(text, { ...props, className: 'em-atlas-menu-item' })
      const mono = (text) => h('span', { className: 'em-atlas-mono' }, text)
      const rim = () => h('span', { className: 'ems-rim', 'aria-hidden': true }, h('i', { className: 'ems-rim-light' }))
      const rimHandlers = {
        onPointerEnter: (e) => {
          const light = e.currentTarget.querySelector(':scope > .ems-rim > .ems-rim-light')
          if (!light) return
          const r = e.currentTarget.getBoundingClientRect()
          light.style.transform = `translate3d(${e.clientX - r.left}px,${e.clientY - r.top}px,0)`
          e.currentTarget.setAttribute('data-rim', '')
        },
        onPointerMove: (e) => {
          const light = e.currentTarget.querySelector(':scope > .ems-rim > .ems-rim-light')
          if (!light) return
          const r = e.currentTarget.getBoundingClientRect()
          light.style.transform = `translate3d(${e.clientX - r.left}px,${e.clientY - r.top}px,0)`
        },
        onPointerLeave: (e) => e.currentTarget.removeAttribute('data-rim'),
      }
      const svg = (name, size = 16) => h('svg', { key: name, width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, focusable: 'false' },
      h('path', { d: ICON_PATH[name] }))
      const EMPTY_OVERLAY_CSS = `
    .em-atlas-tour-empty {
      position: absolute;
      inset-block-start: 50%;
      inset-inline-start: 50%;
      transform: translate(-50%, -50%);
      z-index: 2;
      display: grid;
      justify-items: center;
      gap: 8px;
      max-inline-size: min(320px, calc(100% - 24px));
      padding: 14px 16px;
      border: 1px dashed var(--em-border-hover);
      border-radius: var(--em-radius-card);
      background: var(--em-glass-bg);
      color: var(--em-text-secondary);
      text-align: center;
      pointer-events: none;
      user-select: none;
      backdrop-filter: blur(var(--em-blur));
    }
    .em-atlas-tour-badge {
      border: 1px dashed var(--em-border-hover);
      background: var(--em-surface);
      color: var(--em-text-secondary);
      border-radius: 999px;
      padding: 1px 7px;
      font: 600 10px/1.4 var(--em-mono);
    }
    .em-atlas-tour-svg {
      display: block;
      width: 156px;
      height: 76px;
      overflow: visible;
    }
    .em-atlas-tour-hint {
      margin: 0;
      font-size: .78rem;
      line-height: 1.45;
      color: var(--em-text-secondary);
    }`
      const contents = [ATLAS_CSS, LAYOUT_CSS, INSPECTOR_CSS, EMPTY_OVERLAY_CSS].join('\n')

      function Pop({ label, children, side = 'down', className = '', disabled = false, title, active, fit = false }) {
        const [open, setOpen] = useState(false)
        const [fitted, setFitted] = useState(null)
        const wrap = useRef(null), trigger = useRef(null), menu = useRef(null), pill = useRef(null), menuActive = useRef(null)
        const id = useId()
        const place = (node) => {
          const menuEl = menu.current, pillEl = pill.current
          if (!menuEl || !pillEl || !node) return
          const menuRect = menuEl.getBoundingClientRect(), rect = node.getBoundingClientRect()
          pillEl.style.width = `${rect.width}px`
          pillEl.style.height = `${rect.height}px`
          pillEl.style.transform = `translate3d(${rect.left - menuRect.left - menuEl.clientLeft + menuEl.scrollLeft}px,${rect.top - menuRect.top - menuEl.clientTop + menuEl.scrollTop}px,0)`
          pillEl.dataset.on = ''
          menuActive.current = node
        }
        useLayoutEffect(() => {
          if (!open) { menuActive.current = null; return undefined }
          const menuEl = menu.current, pillEl = pill.current
          if (!menuEl || !pillEl) return undefined
          const items = [...menuEl.querySelectorAll('.em-atlas-menu-item:not(:disabled), .em-atlas-menu > .em-atlas-pop > .em-atlas-btn:not(:disabled)')].filter((el) => el.closest('.em-atlas-menu') === menuEl)
          const target = items.find((el) => el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-checked') === 'true' || el.getAttribute('data-active') === 'true')
          if (!target) return undefined
          pillEl.style.transition = 'none'
          place(target)
          const view = menuEl.ownerDocument.defaultView
          const frame = view.requestAnimationFrame(() => pillEl.style.removeProperty('transition'))
          return () => view.cancelAnimationFrame(frame)
        }, [open])
        useLayoutEffect(() => {
          if (!open || !fit) { setFitted(null); return }
          const triggerEl = trigger.current
          const bodyEl = triggerEl?.closest('.em-ins-body')
          const drawerEl = triggerEl?.closest('.em-ins-drawer')
          if (!triggerEl || !bodyEl || !drawerEl) return
          const measure = () => {
            const body = bodyEl.getBoundingClientRect(), drawer = drawerEl.getBoundingClientRect()
            const panel = { top: Math.max(body.top, drawer.top), bottom: Math.min(body.bottom, drawer.bottom) }
            const next = fitMenu(triggerEl.getBoundingClientRect(), panel)
            setFitted((prev) => prev && prev.side === next.side && prev.maxHeight === next.maxHeight ? prev : next)
          }
          measure()
          window.addEventListener('resize', measure)
          document.addEventListener('scroll', measure, true)
          return () => {
            window.removeEventListener('resize', measure)
            document.removeEventListener('scroll', measure, true)
          }
        }, [open, fit])
        const dismiss = (restore = true) => { setOpen(false); if (restore) trigger.current?.focus() }
        useEffect(() => {
          if (!open) return
          menu.current?.querySelector('input, button:not([disabled])')?.focus()
          function outside(e) { if (!wrap.current?.contains(e.target)) setOpen(false) }
          document.addEventListener('pointerdown', outside, true)
          document.addEventListener('focusin', outside, true)
          return () => {
            document.removeEventListener('pointerdown', outside, true)
            document.removeEventListener('focusin', outside, true)
          }
        }, [open])
        return h('div', { ref: wrap, className: `em-atlas-pop ${className}`, onKeyDown: (e) => {
          if (open && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss() }
        } },
        btn(label, { ref: trigger, disabled, title, 'aria-expanded': open, 'aria-controls': open ? id : undefined,
          'data-active': active ? 'true' : undefined, onClick: () => setOpen((v) => !v) }),
        open && h('div', { ref: menu, id, className: 'em-atlas-menu', 'data-side': fitted?.side || side,
          style: fitted ? { maxBlockSize: `${fitted.maxHeight}px` } : undefined,
          onMouseOver: (e) => { const item = e.target.closest?.('.em-atlas-menu-item, .em-atlas-menu > .em-atlas-pop > .em-atlas-btn'); if (item && item.closest('.em-atlas-menu') === menu.current) place(item) },
          onFocus: (e) => { const item = e.target.closest?.('.em-atlas-menu-item, .em-atlas-menu > .em-atlas-pop > .em-atlas-btn'); if (item && item.closest('.em-atlas-menu') === menu.current) place(item) },
          onScroll: (e) => { if (e.target === menu.current && menuActive.current && menu.current?.contains(menuActive.current)) place(menuActive.current) } },
          h('i', { ref: pill, className: 'em-atlas-menu-pill', 'aria-hidden': true }), children(dismiss)))
      }

      function Choice({ label, compactLabel, value, options, onChange, disabled, side, searchable, fit, className, t = (x) => x }) {
        const selected = options.find((item) => item.value === value)
        return h(Pop, { label: [h('span', { key: 'label', className: 'em-atlas-choice-label' }, compactLabel ?? selected?.label ?? label), h('span', { key: 'chevron', 'aria-hidden': true }, '⌄')],
          title: compactLabel && value && selected ? `${label} · ${selected.title || selected.label}` : label, side, disabled, active: Boolean(value), fit, className },
          (close) => h(ChoiceItems, { label, value, options, onChange, close, searchable, t }))
      }
      function ChoiceItems({ label, value, options, onChange, close, searchable, t }) {
        const [query, setQuery] = useState('')
        const shown = query ? options.filter((item) => `${item.label} ${item.value}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())) : options
        return h(React.Fragment, null,
          searchable && h('input', { className: 'em-atlas-menu-search', value: query, 'aria-label': label, placeholder: t('查找…'), onChange: (e) => setQuery(e.target.value) }),
          shown.map((item) => menuItem(item.count == null ? item.label : [h('span', { key: 'label', className: 'em-atlas-session-label' }, item.label), h('span', { key: 'count', className: 'em-atlas-session-count' }, item.count)], { key: item.value, title: item.title, 'aria-pressed': item.value === value, onClick: () => { onChange(item.value); close() } })),
          !shown.length && h('span', { className: 'em-atlas-caption' }, t('没有符合条件的选项')))
      }
      const Inspector = createInspector(React, Choice)

      function StarPreview({ atom, graph, t, previewRef }) {
        const cached = useRef(null)
        if (atom) cached.current = atom
        const item = cached.current
        if (!item) return null
        const display = atom || item
        const related = (graph.adjacency.get(display.id) || []).filter((edge) => edge.kind === 'rel').length
        return h('div', {
          ref: previewRef,
          className: `em-atlas-preview${atom ? ' is-visible' : ''}`,
          'aria-hidden': true,
          'data-kind': KIND_SLUG[M.KINDS.indexOf(display.kind)],
        },
        h('div', { className: 'em-atlas-preview-head' },
          h('strong', { className: 'em-atlas-preview-id em-atlas-mono' }, `#${display.id}`),
          h('span', { className: 'em-atlas-preview-kind' }, t(display.kind)),
          h('time', { className: 'em-atlas-preview-time em-atlas-mono' }, M.stamp(display.ts))),
        h('div', { className: 'em-atlas-preview-body' },
          display.user_cue && h('strong', { className: 'em-atlas-cue' }, display.user_cue),
          h('span', null, display.text)),
        h('div', { className: 'em-atlas-preview-foot' }, mono(related), ' ', t('条显式关联')))
      }

      function Entrance({ t, ready, active: entryActive, dimension, setDimension, month, setMonth, facets, dateGroups, projectGroups, enter }) {
        const [year, m] = month.split('-')
        const months = [M.monthKey(M.monthDate(month, -1)), M.monthKey(M.monthDate(month, 1))]
        const totals = new Map(dateGroups.map((g) => [g.key, g.atoms.length]))
        const dateCount = (day) => facets.date.get(day)?.n || 0
        const calendar = h(React.Fragment, null,
          h('div', { className: 'em-atlas-month' },
            btn('‹', { 'aria-label': t('上个月'), onClick: () => setMonth(months[0]) }),
            h('span', { className: 'em-atlas-mono' }, `${year} / ${m}`),
            btn('›', { 'aria-label': t('下个月'), onClick: () => setMonth(months[1]) })),
          h('div', { className: 'em-atlas-calendar' },
            ['一', '二', '三', '四', '五', '六', '日'].map((d) => h('span', { key: d, className: 'em-atlas-weekday' }, t(d))),
            M.calendarDays(month).map(({ day, n, inMonth }) => {
              const count = dateCount(day), total = totals.get(day) || 0
              return h('button', { key: day, type: 'button', className: 'em-atlas-day', disabled: !total, ...rimHandlers,
                'data-out': !inMonth, 'data-level': !count ? 0 : Math.min(4, Math.floor(Math.log2(count)) + 1),
                title: `${day} · ${count} ${t('原子')}${count !== total ? ` / ${total}` : ''}`,
                'aria-label': `${day} · ${count} ${t('原子')}`, onClick: () => enter('date', day),
              }, rim(), h('span', { className: 'em-atlas-mono' }, n), count > 0 && h('span', { className: 'em-atlas-day-count' }, count))
            })))
        const projects = h('div', { className: 'em-atlas-projects' }, projectGroups.length ? projectGroups.map((group) => {
          const project = group.project || {}, count = facets.project.get(group.key)?.n || 0
          const line = project.description
          const intro = project.intro
          return h('button', { key: group.key, type: 'button', className: 'em-atlas-project', onClick: () => enter('project', group.key), ...rimHandlers,
            title: `${group.label} · ${count} ${t('原子')}`, 'aria-label': `${group.label} · ${count} ${t('原子')}` },
          rim(), h('span', { className: 'em-atlas-project-count' }, count),
          h('strong', { className: 'em-atlas-project-name' }, group.label),
          M.dayKey(project.created_ts) && h('time', { className: 'em-atlas-project-date', dateTime: M.dayKey(project.created_ts) }, M.dayKey(project.created_ts)),
          line && h('span', { className: 'em-atlas-project-line' }, line),
          intro && intro !== line && h('span', { className: 'em-atlas-project-intro' }, intro))
        }) : h('div', { className: 'em-atlas-caption' }, t('暂无项目')))
        const card = (key, title, hint, body) => {
          const active = key === dimension
          return h('article', { className: 'em-atlas-card', key, 'data-active': active, ...rimHandlers },
            rim(),
            h('button', { className: 'em-atlas-tab', type: 'button', 'aria-pressed': active, onClick: () => setDimension(key) },
              h('span', null, t(title))),
            h('div', { className: 'em-atlas-card-body', ref: (el) => el?.toggleAttribute('inert', !active), 'aria-hidden': !active },
              h('p', { className: 'em-atlas-subtitle' }, t(hint)), body))
        }
        return h('section', { className: 'em-atlas-entry', hidden: !ready, 'aria-label': t('选择探索维度'), 'aria-hidden': !entryActive,
          ref: (el) => el?.toggleAttribute('inert', !entryActive) },
          h('div', { className: 'em-atlas-stack' },
            card('date', '按日期探索', '从一天出发，沿记忆的关系漫游。', calendar),
            card('project', '按项目探索', '从一个项目出发，探索它的记忆星系。', projects)))
      }

      function GraphPage({ api, t = (x) => x, host, themeMode, onCycleTheme, intent }) {
        t = intent?.graphTranslate || t
        const [data, setData] = useState(null)
        const [loadError, setLoadError] = useState('')
        const [loading, setLoading] = useState(true)
        const [localTheme, setLocalTheme] = useState('host')
        const theme = themeMode ?? localTheme
        const cycleTheme = onCycleTheme ?? (() => setLocalTheme(nextThemeMode))
        const [dimension, setDimension] = useState('date')
        const [focus, setFocus] = useState(null)
        const [month, setMonth] = useState(() => M.monthKey(new Date()))
        const [filters, setFilters] = useState(M.freshFilters)
        const [neighbors, setNeighbors] = useState(false)
        const [showPairs, setShowPairs] = useState(false)
        const [showLabels, setShowLabels] = useState(false)
        const [query, setQuery] = useState('')
        const [limit, setLimit] = useState('16')
        const [search, setSearch] = useState(null)
        const [searchBusy, setSearchBusy] = useState(false)
        const searchOrigin = useRef(null)
        const [listView, setListView] = useState(false)
        const listing = Boolean(listView && search && !search.error)
        const resultsRef = useRef(null)
        const [onlyHits, setOnlyHits] = useState(false)
        const [selection, setSelection] = useState(null)
        const [newHighlight, setNewHighlight] = useState(null)
        useEffect(() => {
          if (newHighlight == null) return undefined
          const timer = setTimeout(() => setNewHighlight(null), 2500)
          return () => clearTimeout(timer)
        }, [newHighlight])
        const [hoverAnchor, setHoverAnchor] = useState(null)
        const [pinnedCompareId, setPinnedCompareId] = useState(null)
        const [enterMode, setEnterMode] = useState('slide')
        const [compareEnterMode, setCompareEnterMode] = useState('slide')
        const [cameraTarget, setCameraTarget] = useState(null)
        const [positions, setPositions] = useState(() => new Map())
        const [actionError, setActionError] = useState('')
        const [layoutBusy, setLayoutBusy] = useState(false)
        const rootRef = useRef(null), canvasRef = useRef(null), engineRef = useRef(null), paletteRef = useRef(null)
        const previewRef = useRef(null), lastPreviewRef = useRef(null), primaryWrapRef = useRef(null), compareWrapRef = useRef(null)
        const pendingMorphRef = useRef(null), pendingFlipRef = useRef(null)
        const canvasPointerDown = useRef(false), pendingAnchorNull = useRef(false)
        const peekRef = useRef(null)
        const exitRef = useRef(null), entryFocusRef = useRef(false)
        const mounted = useRef(false), initial = useRef(true), request = useRef(0), searchRequest = useRef(0), handledIntent = useRef()
        const moves = useRef(Promise.resolve()), positionVersion = useRef(0)

        const load = useCallback(async (propagate = false) => {
          const id = ++request.current, version = positionVersion.current
          setLoading(true)
          try {
            await moves.current
            const next = await api.read()
            if (!mounted.current || id !== request.current) return
            setData(next)
            setLoadError('')
            if (version === positionVersion.current) setPositions(new Map((next.positions || []).map((p) => [p.id, p])))
            if (initial.current) {
              initial.current = false
              const latest = (next.events || []).reduce((max, ev) => Math.max(max, Number(ev.ts) || 0), 0)
              if (latest) setMonth(M.monthKey(new Date(latest * 1000)))
            }
          } catch (err) {
            if (mounted.current && id === request.current) setLoadError(String(err?.message || err))
            if (propagate === true) throw err
          } finally {
            if (mounted.current && id === request.current) setLoading(false)
          }
        }, [api])
        useEffect(() => {
          mounted.current = true; load()
          return () => { mounted.current = false; ++request.current; ++searchRequest.current }
        }, [load])

        const graph = useMemo(() => data ? M.indexGraph(data) : EMPTY_GRAPH, [data])
        const projects = data?.projects || EMPTY_LIST
        const kinds = data?.kinds?.length ? data.kinds : M.KINDS
        const rels = data?.rels?.length ? data.rels : M.RELS
        const dateGroups = useMemo(() => M.makeGroups(graph, 'date'), [graph])
        const unfiled = t(M.UNFILED)
        const projectGroups = useMemo(() => M.makeGroups(graph, 'project', projects)
          .map(group => group.key === M.UNFILED ? { ...group, label: unfiled } : group), [graph, projects, unfiled])
        const sourceGroups = dimension === 'date' ? dateGroups : projectGroups
        const chartGroups = useMemo(() => sourceGroups.map((g) => ({ id: g.key, label: g.label, ids: g.atoms.map((ev) => ev.id) })), [sourceGroups])
        const groups = useMemo(() => focus !== null && !chartGroups.some((g) => g.id === focus)
          ? [...chartGroups, { id: focus, label: focus, ids: [] }] : chartGroups, [chartGroups, focus])
        const hits = useMemo(() => search && !search.error ? new Set(search.hits.map((hit) => hit.id)) : null, [search])
        const filtered = useMemo(() => M.filterGraph(graph, filters, neighbors ? 'neighbors' : 'only', onlyHits ? hits : null), [graph, filters, neighbors, hits, onlyHits])
        const activeHits = useMemo(() => new Set(hits ? [...hits].filter((id) => filtered.matched.has(id)) : []), [hits, filtered])
        const fittedEdges = useMemo(() => ({ edges: filtered.edges.filter((e) => e.kind === 'rel'), pairs: filtered.edges.filter((e) => e.kind === 'none') }), [filtered.edges])
        const visibleIds = useMemo(() => {
          const set = new Set(filtered.visible)
          if (selection?.type === 'edge') {
            const edge = graph.edgeByKey.get(selection.key)
            if (edge) { set.add(edge.src); set.add(edge.dst) }
          }
          if (selection?.type === 'atom' && graph.byId.has(selection.id)) set.add(selection.id)
          if (newHighlight != null && graph.byId.has(newHighlight)) set.add(newHighlight)
          return set
        }, [filtered, selection, graph, newHighlight])
        const focusStats = useMemo(() => {
          if (!focus) return null
          const group = sourceGroups.find((g) => g.key === focus)
          const ids = new Set(group?.atoms.filter((a) => visibleIds.has(a.id)).map((a) => a.id))
          return { atoms: ids.size, edges: fittedEdges.edges.filter((e) => ids.has(e.src) && ids.has(e.dst)).length }
        }, [focus, sourceGroups, visibleIds, fittedEdges])
        const showStage = focus !== null
        const peek = !listing && hoverAnchor && visibleIds.has(hoverAnchor.id) ? graph.byId.get(hoverAnchor.id) : null
        peekRef.current = peek
        const compareHoverId = !listing && showStage && selection?.type === 'atom' && hoverAnchor && hoverAnchor.id !== selection.id && graph.byId.has(hoverAnchor.id) && visibleIds.has(hoverAnchor.id) ? hoverAnchor.id : null
        const pinnedValid = showStage && selection?.type === 'atom' && pinnedCompareId != null && pinnedCompareId !== selection.id && graph.byId.has(pinnedCompareId) && visibleIds.has(pinnedCompareId) ? pinnedCompareId : null
        const activeCompareId = listing ? null : compareHoverId ?? pinnedValid
        const scene = useMemo(() => ({ events: graph.events, layoutEdges: graph.layoutEdges, allEdges: graph.edges, groups, ...fittedEdges, positions, focusGroupId: focus,
          translate: t, visibleIds, showPairs: showPairs || filters.rels.includes('none'), showLabels,
        }), [graph.events, graph.layoutEdges, graph.edges, groups, fittedEdges, positions, focus, visibleIds, showPairs, showLabels, filters.rels, t])

        const clearSelection = useCallback(() => {
          pendingMorphRef.current = null
          pendingFlipRef.current = null
          setSelection(null); setPinnedCompareId(null); setEnterMode('slide'); setCompareEnterMode('slide'); setHoverAnchor(null)
        }, [])
        const patch = (change) => { setFilters((f) => ({ ...f, ...change })); clearSelection() }
        const enter = useCallback((nextDimension, key, moveFocus = true) => {
          setDimension(nextDimension); setFocus(key); clearSelection(); setCameraTarget(null)
          if (nextDimension === 'date' && key) setMonth(key.slice(0, 7))
          if (!showStage && moveFocus) entryFocusRef.current = true
        }, [clearSelection, showStage])
        useEffect(() => {
          const seq = intent?.seq
          if (!data || loading || !Number.isFinite(seq) || handledIntent.current === seq) return
          handledIntent.current = seq
          const next = resolveGraphIntent(intent, { graph, projectGroups, dimension, focus, filters, onlyHits, hits })
          if (!next) return
          ++searchRequest.current; setSearchBusy(false)
          searchOrigin.current = null; setListView(false); setFilters(next.filters); setOnlyHits(next.onlyHits)
          enter(next.dimension, next.key, !intent.tour)
        }, [data, loading, intent, graph, projectGroups, dimension, focus, filters, onlyHits, hits, enter])
        const back = (nextDimension = dimension) => {
          searchOrigin.current = null; setListView(false); setDimension(nextDimension); setFocus(null); clearSelection(); setCameraTarget(null)
          entryFocusRef.current = true
        }
        useLayoutEffect(() => {
          if (!entryFocusRef.current) return
          entryFocusRef.current = false
          if (showStage) exitRef.current?.focus()
          else rootRef.current?.querySelector('.em-atlas-card[data-active="true"] .em-atlas-tab')?.focus()
        }, [showStage, dimension])

        const applyAtomSelection = (nextId) => {
          if (selection?.type === 'atom' && selection.id === nextId) return
          if (selection?.type === 'atom' && selection.id !== nextId) {
            pendingFlipRef.current = {
              rightRect: primaryWrapRef.current?.getBoundingClientRect?.() || null,
              leftRect: compareWrapRef.current?.getBoundingClientRect?.() || null,
              primaryFromLeft: activeCompareId === nextId,
            }
            pendingMorphRef.current = null
            setEnterMode('swap')
            setCompareEnterMode('swap')
            setPinnedCompareId(selection.id)
            setSelection({ type: 'atom', id: nextId })
            return
          }
          if (!selection && lastPreviewRef.current?.id === nextId && lastPreviewRef.current.cardHeight > 0) {
            pendingMorphRef.current = { ...lastPreviewRef.current }
            pendingFlipRef.current = null
            setEnterMode('morph')
            setPinnedCompareId(null)
            setSelection({ type: 'atom', id: nextId })
            return
          }
          pendingMorphRef.current = null
          pendingFlipRef.current = null
          setEnterMode('slide')
          setCompareEnterMode('slide')
          if (selection?.type !== 'atom') setPinnedCompareId(null)
          setSelection({ type: 'atom', id: nextId })
        }
        const selectAtom = (id, inspect = true) => {
          const ev = graph.byId.get(id)
          if (!ev) return
          const nextFocus = M.facetValue(ev, dimension)
          if (nextFocus && nextFocus !== focus) enter(dimension, nextFocus)
          if (inspect && listing) {
            setEnterMode('slide'); setPinnedCompareId(null); setHoverAnchor(null)
            setSelection({ type: 'atom', id })
          } else if (inspect) applyAtomSelection(id)
          setCameraTarget([id])
        }
        const selectEdge = (key, fly = true) => {
          const e = graph.edgeByKey.get(key)
          if (!e) return
          if (fly) {
            const nextFocus = M.facetValue(graph.byId.get(e.src), dimension)
            if (nextFocus && nextFocus !== focus) enter(dimension, nextFocus)
            setCameraTarget([e.src, e.dst])
          }
          pendingMorphRef.current = null; pendingFlipRef.current = null
          setEnterMode('slide'); setCompareEnterMode('slide'); setPinnedCompareId(null)
          setSelection((prev) => !fly && prev?.type === 'edge' && prev.key === key ? null : { type: 'edge', key })
        }
        const saveMoves = useCallback((changed) => {
          if (!changed.length) return
          ++positionVersion.current
          setPositions((prev) => new Map([...prev, ...changed.map((p) => [p.id, p])]))
          setActionError('')
          moves.current = moves.current.then(() => api.savePositions({ positions: changed })).catch((err) => {
            if (mounted.current) setActionError(String(err?.message || err))
          })
        }, [api])
        const restore = async () => {
          if (layoutBusy) return
          setLayoutBusy(true); setActionError('')
          try {
            ++positionVersion.current
            const pending = moves.current.then(() => api.clearPositions())
            moves.current = pending.catch(() => {})
            await pending
            if (!mounted.current) return
            setPositions(new Map()); clearSelection(); engineRef.current?.resetView()
          } catch (err) { if (mounted.current) setActionError(String(err?.message || err)) }
          finally { if (mounted.current) setLayoutBusy(false) }
        }

        const inheritTheme = themeMode != null
        useLayoutEffect(() => observeGraphTheme(rootRef.current, { mode: theme, host, inherit: inheritTheme, onPalette(palette) {
          paletteRef.current = palette; engineRef.current?.setPalette(palette)
        } }), [theme, host, inheritTheme])
        useEffect(() => {
          const canvas = canvasRef.current
          const win = rootRef.current?.ownerDocument?.defaultView || globalThis
          const press = () => { canvasPointerDown.current = true; pendingAnchorNull.current = false }
          const release = () => {
            canvasPointerDown.current = false
            if (pendingAnchorNull.current) {
              pendingAnchorNull.current = false
              setHoverAnchor(null)
            }
          }
          canvas?.addEventListener?.('pointerdown', press, true)
          win?.addEventListener?.('pointerup', release)
          win?.addEventListener?.('pointercancel', release)
          return () => {
            canvas?.removeEventListener?.('pointerdown', press, true)
            win?.removeEventListener?.('pointerup', release)
            win?.removeEventListener?.('pointercancel', release)
          }
        }, [])
        const engineCallbacks = useRef(null)
        engineCallbacks.current = {
          onSelect({ ids, primaryId }) {
            canvasPointerDown.current = false
            pendingAnchorNull.current = false
            if (!ids.length) clearSelection()
            else if (ids.length === 1) applyAtomSelection(primaryId ?? ids[0])
            else { pendingMorphRef.current = null; pendingFlipRef.current = null; setEnterMode('slide'); setPinnedCompareId(null); setSelection({ type: 'batch', ids }) }
          },
          onHoverAnchor(next) {
            if (next == null && canvasPointerDown.current) {
              pendingAnchorNull.current = true
              return
            }
            pendingAnchorNull.current = false
            setHoverAnchor(next)
          },
          onFocusGroup(key) { setFocus(key); clearSelection(); if (dimension === 'date') setMonth(key.slice(0, 7)) },
          onSelectEdge: (edge) => selectEdge(edge.key, false),
          onMove(changed) {
            canvasPointerDown.current = false
            pendingAnchorNull.current = false
            setHoverAnchor(null)
            saveMoves(changed)
          },
        }
        useLayoutEffect(() => {
          if (!canvasRef.current || !paletteRef.current) return
          const relay = (key) => (...args) => engineCallbacks.current[key](...args)
          const hud = Object.fromEntries(['context', 'command', 'back', 'dock'].map(name =>
            [name, rootRef.current.querySelector(`:scope > .em-atlas-${name}`)]))
          const engine = createGraphCanvas(canvasRef.current, { palette: paletteRef.current, hud, reservePreview: true, animateEntrance: true,
            onSelect: relay('onSelect'), onFocusGroup: relay('onFocusGroup'), onSelectEdge: relay('onSelectEdge'), onMove: relay('onMove'), onHoverAnchor: relay('onHoverAnchor') })
          engineRef.current = engine
          return () => { engineRef.current = null; engine.dispose() }
        }, [])
        useLayoutEffect(() => { if (showStage) engineRef.current?.setScene(scene) }, [showStage, scene])
        useLayoutEffect(() => { engineRef.current?.setDepth(showStage) }, [showStage])
        useLayoutEffect(() => {
          if (!showStage) return
          const edge = selection?.type === 'edge' ? graph.edgeByKey.get(selection.key) : null
          const ids = edge ? [edge.src, edge.dst] : selection?.type === 'batch' ? selection.ids : selection?.type === 'atom' ? [selection.id] : newHighlight != null ? [newHighlight] : []
          engineRef.current?.setSelection({ ids, primaryId: edge?.src ?? (selection?.type === 'atom' ? selection.id : newHighlight ?? undefined), anchorIds: edge ? ids : undefined, semanticIds: activeHits })
        }, [showStage, selection, graph.edgeByKey, activeHits, newHighlight])
        useLayoutEffect(() => { if (cameraTarget?.length) engineRef.current?.focusIds(cameraTarget) }, [showStage, cameraTarget])

        const clearSearch = () => {
          ++searchRequest.current
          setListView(false); setQuery(''); setSearch(null); setSearchBusy(false); setOnlyHits(false); setCameraTarget(null)
          if (searchOrigin.current) {
            const origin = searchOrigin.current
            searchOrigin.current = null
            enter(origin.dimension, origin.focus, false)
            if (origin.focus === focus) engineRef.current?.resetView()
          }
        }
        const runSearch = async (event) => {
          event.preventDefault()
          const q = query.trim()
          if (!q) { clearSearch(); return }
          const seq = ++searchRequest.current
          const spec = M.parseIdSpec(q)
          setSearchBusy(true)
          try {
            let result
            if (spec.numeric) {
              const ids = [...spec.ids].filter((id) => graph.byId.has(id))
              result = { q, hits: ids.map((id) => ({ id })), missing: spec.ids.size - ids.length, bad: spec.bad }
            } else {
              const raw = await api.semantic({ q, mode: 'recall', top: Math.max(1, Math.min(200, parseInt(limit, 10) || 16)) })
              result = { ...raw, q, hits: (raw.hits || []).map((hit) => ({ ...hit, id: Number(hit.id) })).filter((hit) => Number.isSafeInteger(hit.id)) }
            }
            if (!mounted.current || seq !== searchRequest.current) return
            searchOrigin.current ||= { dimension, focus }
            setSearch(result); setListView(true); clearSelection()
            setOnlyHits(false); setCameraTarget(null)
            if (resultsRef.current) resultsRef.current.scrollTop = 0
            const scoped = result.hits.filter((hit) => filtered.matched.has(hit.id))
            if (scoped.length) {
              const group = M.facetValue(graph.byId.get(scoped[0].id), dimension)
              if (group) enter(dimension, group, false)
              setCameraTarget(scoped.filter((hit) => M.facetValue(graph.byId.get(hit.id), dimension) === group).map((hit) => hit.id))
            }
          } catch (err) {
            if (mounted.current && seq === searchRequest.current) setSearch({ q, error: String(err?.message || err), hits: [] })
          } finally {
            if (mounted.current && seq === searchRequest.current) setSearchBusy(false)
          }
        }
        const clearAll = () => { setFilters(M.freshFilters()); setNeighbors(false); clearSearch(); clearSelection() }
        const saved = async (next) => { await load(true); if (mounted.current && next !== undefined) setSelection(next) }
        const allLabel = { 会话: '全部会话', 项目: '全部项目', 日期: '全部日期' }
        function facetOptions(key, label) {
          const map = filtered.facets[key]
          const ordered = [...map].sort((a, b) => key === 'project' ? a[0].localeCompare(b[0]) : b[1].last - a[1].last)
          const value = filters[key]
          if (value && !map.has(value)) ordered.unshift([value, { n: 0 }])
          return [{ value: '', label: t(allLabel[label]) }, ...ordered.map(([v, row]) => {
            if (key !== 'session') return { value: v, label: `${v === M.UNFILED ? unfiled : v} · ${row.n}`, title: v }
            const meta = (data?.sessions || []).find((s) => s.id === v)
            const first = graph.events.filter((ev) => ev.session === v).reduce((a, b) => !a || b.ts < a.ts ? b : a, null)
            const title = meta?.title || meta?.session_title || meta?.name || first?.text?.replace(/\s+/g, ' ').trim() || M.shortSession(v)
            return { value: v, label: title, count: row.n, title: v }
          })]
        }
        const stats = focusStats || { atoms: filtered.visible.size, edges: fittedEdges.edges.length }
        const icon = (name, label, onClick, extra = {}) => btn(svg(name, name === 'back' ? 22 : 16), {
          className: 'em-atlas-icon', title: t(label), 'aria-label': t(label), onClick, ...extra,
        })
        const clear = icon('close', '清除检索', clearSearch)
        const scope = (close) => h(React.Fragment, null,
          h('span', { className: 'em-atlas-caption' }, t('跨星系筛选；不改变当前探索维度')),
          h(Choice, { t, label: t('项目'), value: filters.project, options: facetOptions('project', '项目'), onChange: (project) => patch({ project }), searchable: true }),
          h(Choice, { t, label: t('日期'), value: filters.date, options: facetOptions('date', '日期'), onChange: (date) => patch({ date }), searchable: true }),
          btn(t('清空筛选'), { onClick: () => { clearAll(); close() } }))
        const scoped = Boolean(filters.project || filters.date)
        const inspectorSelection = selection?.type === 'edge' && !graph.edgeByKey.has(selection.key) ? null : selection
        const inspectorOpen = Boolean(inspectorSelection && (listing || showStage || inspectorSelection.type === 'create'))
        const cachedInspector = useRef(null)
        const [retainInspector, setRetainInspector] = useState(false)
        if (inspectorOpen) cachedInspector.current = inspectorSelection
        useLayoutEffect(() => {
          if (inspectorOpen) { setRetainInspector(true); return }
          const timer = setTimeout(() => setRetainInspector(false), 180)
          return () => clearTimeout(timer)
        }, [inspectorOpen])
        const compareSelection = activeCompareId != null ? { type: 'atom', id: activeCompareId } : null
        const compareOpen = Boolean(showStage && selection?.type === 'atom' && compareSelection)
        // A transient second preview must stay under the pointer until clicked.
        // Frame both points once pinned. Measure layout widths, ignoring animated transforms.
        useLayoutEffect(() => {
          const engine = engineRef.current, primary = primaryWrapRef.current
          if (!engine?.setPanelSpace) return
          if (!showStage || !inspectorOpen || !primary || listing) {
            engine.setPanelSpace(null)
            return
          }
          const root = rootRef.current, compare = pinnedValid != null ? compareWrapRef.current : null
          const measure = () => {
            const narrow = primary.ownerDocument.defaultView.getComputedStyle(primary).alignSelf === 'end'
            const ids = selection.type === 'atom' ? [selection.id] : selection.type === 'edge'
              ? [graph.edgeByKey.get(selection.key).src, graph.edgeByKey.get(selection.key).dst] : []
            const extra = compare?.offsetWidth || 0
            if (extra) ids.push(pinnedValid)
            const panel = primary.parentElement
            const pad = root.clientWidth - panel.offsetLeft - panel.offsetWidth
            engine.setPanelSpace({ ids, right: narrow ? 0 : pad + (extra ? panel.offsetWidth - compare.offsetLeft : primary.offsetWidth),
              bottom: narrow ? root.clientHeight - panel.offsetTop - primary.offsetTop : 0 })
          }
          measure()
          const Observer = primary.ownerDocument.defaultView.ResizeObserver
          if (!Observer) return
          const observer = new Observer(measure)
          observer.observe(root); observer.observe(primary)
          if (compare) observer.observe(compare)
          return () => observer.disconnect()
        }, [showStage, listing, inspectorOpen, pinnedValid, selection, graph.edgeByKey])
        const cachedCompare = useRef(null)
        const [retainCompare, setRetainCompare] = useState(false)
        if (compareOpen) cachedCompare.current = compareSelection
        useLayoutEffect(() => {
          if (compareOpen) { setRetainCompare(true); return }
          const timer = setTimeout(() => setRetainCompare(false), 180)
          return () => clearTimeout(timer)
        }, [compareOpen])
        useEffect(() => {
          if (compareHoverId != null && pinnedCompareId != null && compareHoverId !== pinnedCompareId) {
            setCompareEnterMode('slide')
            setPinnedCompareId(null)
          }
        }, [compareHoverId, pinnedCompareId])
        useEffect(() => {
          if (selection?.type !== 'atom' && pinnedCompareId != null) setPinnedCompareId(null)
        }, [selection, pinnedCompareId])
        useLayoutEffect(() => {
          if (!showStage || inspectorOpen || !peek || !previewRef.current) return
          const card = previewRef.current
          const cardHeight = card.offsetHeight || 0
          const bodyEl = card.querySelector?.('.em-atlas-preview-body')
          const proseTop = bodyEl && card.getBoundingClientRect ? bodyEl.getBoundingClientRect().top - card.getBoundingClientRect().top : 52
          if (cardHeight > 0) lastPreviewRef.current = { id: peek.id, cardHeight, proseTop }
        }, [showStage, inspectorOpen, peek])
        useLayoutEffect(() => {
          const m = pendingMorphRef.current
          const el = primaryWrapRef.current
          if (!m || !el) return undefined
          pendingMorphRef.current = null
          const win = el.ownerDocument?.defaultView
          if (win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
          const targetHeight = Math.min(el.scrollHeight || m.cardHeight, el.parentElement?.clientHeight || el.scrollHeight || m.cardHeight)
          if (!Number.isFinite(targetHeight) || targetHeight <= 0) return undefined
          const proseEl = el.querySelector?.('.em-ins-prose') || null
          const bodyEl = el.querySelector?.('.em-ins-body') || null
          const metaEl = el.querySelector?.('.em-ins-meta') || null
          const closeEl = el.querySelector?.('.em-ins-close') || null
          const lowerEls = el.querySelectorAll ? [...el.querySelectorAll('.em-ins-actions, .em-ins-section, .em-ins-secondary, .em-ins-hint')] : []
          const elRect = el.getBoundingClientRect?.()
          const proseRect = proseEl?.getBoundingClientRect?.()
          const proseDeltaY = proseRect && elRect ? m.proseTop - (proseRect.top - elRect.top) : 0
          let done = false
          const clear = () => {
            if (done) return
            done = true
            el.style.height = ''
            el.style.overflow = ''
            el.style.transition = ''
            if (bodyEl) bodyEl.style.overflow = ''
            if (proseEl) { proseEl.style.transition = ''; proseEl.style.transform = '' }
            if (metaEl) { metaEl.style.transition = ''; metaEl.style.opacity = ''; metaEl.style.transform = '' }
            if (closeEl) { closeEl.style.transition = ''; closeEl.style.opacity = ''; closeEl.style.transform = '' }
            for (const n of lowerEls) { n.style.transition = ''; n.style.opacity = ''; n.style.transform = '' }
          }
          if (Math.abs(targetHeight - m.cardHeight) < 1) { clear(); return undefined }
          el.style.transition = 'none'
          el.style.height = `${m.cardHeight}px`
          el.style.overflow = 'hidden'
          if (bodyEl) bodyEl.style.overflow = 'hidden'
          if (proseEl && Math.abs(proseDeltaY) >= 1) {
            proseEl.style.transition = 'none'
            proseEl.style.transform = `translate3d(0, ${proseDeltaY}px, 0)`
          }
          if (metaEl) { metaEl.style.transition = 'none'; metaEl.style.opacity = '0'; metaEl.style.transform = 'translate3d(0, -6px, 0)' }
          if (closeEl) { closeEl.style.transition = 'none'; closeEl.style.opacity = '0'; closeEl.style.transform = 'scale(.86)' }
          for (const n of lowerEls) { n.style.transition = 'none'; n.style.opacity = '0'; n.style.transform = 'translate3d(0, 12px, 0)' }
          void el.offsetHeight
          el.style.transition = 'height 340ms cubic-bezier(.22, 1, .36, 1)'
          el.style.height = `${targetHeight}px`
          if (proseEl) { proseEl.style.transition = 'transform 340ms cubic-bezier(.22, 1, .36, 1)'; proseEl.style.transform = 'translate3d(0, 0, 0)' }
          if (metaEl) { metaEl.style.transition = 'opacity 260ms ease 50ms, transform 300ms cubic-bezier(.22, 1, .36, 1) 40ms'; metaEl.style.opacity = '1'; metaEl.style.transform = 'translate3d(0, 0, 0)' }
          if (closeEl) { closeEl.style.transition = 'opacity 200ms ease 50ms, transform 240ms cubic-bezier(.22, 1, .36, 1) 50ms'; closeEl.style.opacity = '1'; closeEl.style.transform = 'scale(1)' }
          for (const n of lowerEls) { n.style.transition = 'opacity 260ms ease 80ms, transform 320ms cubic-bezier(.22, 1, .36, 1) 60ms'; n.style.opacity = '1'; n.style.transform = 'translate3d(0, 0, 0)' }
          const onEnd = (event) => {
            if (event.target !== el || event.propertyName !== 'height') return
            el.removeEventListener?.('transitionend', onEnd)
            clear()
          }
          el.addEventListener?.('transitionend', onEnd)
          const timer = setTimeout(() => { el.removeEventListener?.('transitionend', onEnd); clear() }, 390)
          return () => { clearTimeout(timer); el.removeEventListener?.('transitionend', onEnd); clear() }
        }, [selection])
        useLayoutEffect(() => {
          const flip = pendingFlipRef.current
          if (!flip) return undefined
          pendingFlipRef.current = null
          const rightEl = primaryWrapRef.current
          const leftEl = compareWrapRef.current
          const win = (rightEl || leftEl)?.ownerDocument?.defaultView
          if (win?.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
          const cleanups = []
          const glide = (el, dx, dy, z) => {
            if (!el || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) return
            let finished = false
            const done = () => {
              if (finished) return
              finished = true
              el.style.transition = ''
              el.style.transform = ''
              el.style.zIndex = ''
            }
            el.style.transition = 'none'
            el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
            if (z) el.style.zIndex = String(z)
            void el.offsetWidth
            el.style.transition = 'transform 340ms cubic-bezier(.22, 1, .36, 1)'
            el.style.transform = 'translate3d(0, 0, 0)'
            const onEnd = (event) => {
              if (event.target !== el || event.propertyName !== 'transform') return
              el.removeEventListener?.('transitionend', onEnd)
              done()
            }
            el.addEventListener?.('transitionend', onEnd)
            const timer = setTimeout(() => { el.removeEventListener?.('transitionend', onEnd); done() }, 380)
            cleanups.push(() => { clearTimeout(timer); el.removeEventListener?.('transitionend', onEnd); done() })
          }
          const newRight = rightEl?.getBoundingClientRect?.()
          const newLeft = leftEl?.getBoundingClientRect?.()
          if (rightEl && flip.primaryFromLeft && flip.leftRect && newRight) {
            glide(rightEl, flip.leftRect.left - newRight.left, flip.leftRect.top - newRight.top, 3)
          }
          if (leftEl && flip.rightRect && newLeft) {
            glide(leftEl, flip.rightRect.left - newLeft.left, flip.rightRect.top - newLeft.top, 1)
          }
          return () => { for (const fn of cleanups) fn() }
        }, [selection, pinnedCompareId])

        const showTourExample = Boolean(intent?.tour) && showStage && Boolean(data) && !loading && !loadError && graph.events.length === 0
        const tourExampleEn = intent?.locale === 'en' || t('示例') === 'Example'
        return h('div', { className: 'em-atlas', ref: rootRef, 'data-em-host': host, 'data-list': listing, 'data-inspecting': inspectorOpen, 'data-search': Boolean(hits), 'data-view': showStage ? 'chart' : 'entry', 'aria-label': t('记忆图谱'),
          onKeyDown: (event) => { if (event.key === 'Escape' && selection) { event.stopPropagation(); clearSelection() } } },
          h('style', null, contents),
          h('div', { className: 'em-atlas-stage', 'aria-hidden': !showStage || listing, ref: (el) => el?.toggleAttribute('inert', !showStage || listing) },
            h('canvas', { ref: canvasRef, tabIndex: 0, 'data-tour': showStage ? 'graph-canvas' : undefined,
              'aria-label': t('星图画布：拖动平移、滚轮缩放，按住 Shift 框选') }),
            showTourExample
              ? h('div', { className: 'em-atlas-tour-empty', 'data-tour-example': 'graph', 'aria-hidden': true },
                  h('span', { className: 'em-atlas-tour-badge' }, tourExampleEn ? 'Example' : '示例'),
                  h('svg', { className: 'em-atlas-tour-svg', viewBox: '0 0 160 76', 'aria-hidden': true, focusable: 'false' },
                    h('line', { x1: 24, y1: 42, x2: 64, y2: 20, stroke: 'var(--em-border-hover)', strokeWidth: 1.5 }),
                    h('line', { x1: 64, y1: 20, x2: 108, y2: 30, stroke: 'var(--em-border-hover)', strokeWidth: 1.5 }),
                    h('line', { x1: 24, y1: 42, x2: 68, y2: 58, stroke: 'var(--em-border-hover)', strokeWidth: 1.5 }),
                    h('line', { x1: 68, y1: 58, x2: 108, y2: 30, stroke: 'var(--em-border-hover)', strokeWidth: 1.5 }),
                    h('line', { x1: 108, y1: 30, x2: 138, y2: 52, stroke: 'var(--em-border-hover)', strokeWidth: 1.5 }),
                    h('circle', { cx: 24, cy: 42, r: 6.5, fill: 'var(--em-kind-decision)', stroke: 'var(--em-surface)', strokeWidth: 1.5 }),
                    h('circle', { cx: 64, cy: 20, r: 5.5, fill: 'var(--em-kind-attempt)', stroke: 'var(--em-surface)', strokeWidth: 1.5 }),
                    h('circle', { cx: 68, cy: 58, r: 5.5, fill: 'var(--em-kind-change)', stroke: 'var(--em-surface)', strokeWidth: 1.5 }),
                    h('circle', { cx: 108, cy: 30, r: 7, fill: 'var(--em-kind-result)', stroke: 'var(--em-surface)', strokeWidth: 1.5 }),
                    h('circle', { cx: 138, cy: 52, r: 5.5, fill: 'var(--em-kind-lesson)', stroke: 'var(--em-surface)', strokeWidth: 1.5 })),
                  h('p', { className: 'em-atlas-tour-hint' }, tourExampleEn
                    ? 'No memories yet — future conversations will appear here as a connected star chart.'
                    : '暂无记忆，后续对话将在这里连成星图。'))
              : showStage && !focusStats?.atoms && h('p', { className: 'em-atlas-status em-atlas-empty' }, t('这个星系没有符合当前筛选的原子。'))),
          h(Entrance, { t, ready: Boolean(data), active: Boolean(data) && !showStage && !listing, dimension, setDimension, month, setMonth, dateGroups, projectGroups, facets: filtered.facets, enter }),
          icon('back', '返回入口', () => back(), { hidden: !showStage || listing, ref: exitRef, className: 'em-atlas-icon em-atlas-back' }),
          h('div', { className: 'em-atlas-context' },
            h(Pop, { label: `${t(DIM_TITLE[dimension])}${showStage ? ` · ${sourceGroups.find((g) => g.key === focus)?.label || focus}` : ''} ⌄`,
              title: t('切换日期或项目'), className: 'em-atlas-breadcrumb', active: showStage && scoped }, (close) => h(React.Fragment, null,
              menuItem(t('按日期探索'), { 'aria-pressed': dimension === 'date', onClick: () => { back('date'); close(false) } }),
              menuItem(t('按项目探索'), { 'aria-pressed': dimension === 'project', onClick: () => { back('project'); close(false) } }),
              showStage && h(Pop, { label: scoped ? t('范围') + ' •' : t('范围'), title: t('项目与日期筛选'), active: scoped }, () => scope(close)),
              showStage && h(ChoiceItems, { t, label: t('切换焦点星系'), searchable: true, value: focus, close,
                options: sourceGroups.map((g) => ({ value: g.key, label: g.label })), onChange: (key) => { setListView(false); enter(dimension, key) } }))),
            h(Choice, { t, className: 'em-atlas-session-choice', label: t('会话'), compactLabel: showStage ? t('会话') : undefined, value: filters.session,
              options: facetOptions('session', '会话'), onChange: (session) => patch({ session }), searchable: true }),
            !showStage && h(Pop, { label: scoped ? t('范围') + ' •' : t('范围'), title: t('项目与日期筛选'), active: scoped }, scope)),
          h('div', { className: 'em-atlas-command' },
            h('form', { className: 'em-atlas-search', onSubmit: runSearch, role: 'search' },
            h('span', { className: 'em-atlas-search-symbol', 'aria-hidden': true }, svg('search')),
            h('input', { className: 'em-atlas-query', type: 'text', value: query, onChange: (e) => setQuery(e.target.value),
              placeholder: t('搜索记忆或输入 #编号 / 30-42'), 'aria-label': t('语义检索或序号直达') }),
            h('label', { className: 'em-atlas-limit', title: t('语义命中条数') },
              h('input', { type: 'number', min: 1, max: 200, value: limit, 'aria-label': t('语义命中条数'), onChange: (e) => setLimit(e.target.value),
                onBlur: () => setLimit(String(Math.max(1, Math.min(200, parseInt(limit, 10) || 16)))) }), t('条')),
            h('button', { className: 'em-atlas-btn em-atlas-icon', type: 'submit', title: t('检索'), 'aria-label': t('检索'), disabled: !data || searchBusy }, searchBusy ? '…' : svg('submit')),
            search && h('div', { className: 'em-atlas-result', role: 'status' },
              search.error || h(Pop, { label: `${activeHits.size}${activeHits.size !== search.hits.length ? ` / ${search.hits.length}` : ''} ${t('命中')} ⌄`, title: t('查看检索结果') }, (close) => h(React.Fragment, null,
                search.scanned != null && h('span', { className: 'em-atlas-caption' }, `${t('扫描')} ${search.scanned} · ${t('跳过')} ${search.skipped || 0}`),
                search.bad?.length > 0 && h('span', { className: 'em-atlas-caption' }, `${t('无法识别')} ${search.bad.join(', ')}`),
                search.missing > 0 && h('span', { className: 'em-atlas-caption' }, `${search.missing} ${t('个编号不在库里')}`),
                menuItem(t('仅显示命中'), { 'aria-pressed': onlyHits, onClick: () => { setOnlyHits(!onlyHits); clearSelection() } }),
                search.hits.map((hit) => menuItem(`#${hit.id}${Number.isFinite(hit.score) ? ' · ' + hit.score.toFixed(3) : ''}`, {
                  key: hit.id, disabled: !activeHits.has(hit.id), onClick: () => { selectAtom(hit.id); close() },
                })))), clear)),
            btn(t('+ 新建'), { className: 'em-atlas-create', disabled: !data, onClick: () => { setHoverAnchor(null); setSelection({ type: 'create', project: (showStage && dimension === 'project' ? focus : filters.project) || M.UNFILED, date: (showStage && dimension === 'date' ? focus : filters.date) || '' }) } })),
          hits && h('div', { className: 'em-atlas-switch', role: 'group', 'aria-label': t('结果视图') },
            [true, false].map(list => btn([svg(list ? 'list' : 'chart'), t(list ? '列表' : '星图')], {
              key: String(list), 'aria-pressed': listing === list,
              onClick: () => { setListView(list); setHoverAnchor(null) },
            }))),
          h('section', { className: 'em-atlas-results', 'aria-label': t('搜索结果'), 'aria-hidden': !listing,
            ref: el => el?.toggleAttribute('inert', !listing) },
            h('div', { className: 'em-atlas-rows', ref: resultsRef },
              hits && !activeHits.size && h('p', { className: 'em-atlas-nohits' }, t(hits.size ? '当前筛选下没有结果' : '没有找到匹配的记忆')),
              hits && search.hits.map(hit => {
                if (!activeHits.has(hit.id)) return null
                const atom = graph.byId.get(hit.id)
                return h('button', { key: hit.id, type: 'button', className: 'em-atlas-row',
                  'data-kind': KIND_SLUG[M.KINDS.indexOf(atom.kind)], 'aria-pressed': selection?.id === hit.id,
                  onClick: () => selectAtom(hit.id) },
                  h('span', { className: 'em-atlas-index' }, mono('#' + hit.id),
                    h('span', { className: 'em-atlas-preview-kind' }, t(atom.kind))),
                  h('span', { className: 'em-atlas-excerpt' },
                    atom.user_cue && h('strong', null, atom.user_cue),
                    h('span', null, atom.text),
                    h('small', null, atom.project || unfiled, '  ·  ', M.stamp(atom.ts),
                      hit.stale && '  ·  ' + t('已失效'))),
                  h('span', { className: 'em-atlas-score em-atlas-mono', title: Number.isFinite(hit.score) ? t('向量相似度') : undefined },
                    Number.isFinite(hit.score) ? hit.score.toFixed(3) : hit.related ? t('关联') : ''))
              }))),
          h('div', { className: 'em-atlas-dock', role: 'group', 'aria-label': t('图例与图谱工具') },
            h('div', { className: 'em-atlas-kinds' }, kinds.map((kind) => btn([
              h('span', { key: 'dot', className: 'em-atlas-dot', 'data-kind': KIND_SLUG[M.KINDS.indexOf(kind)], 'aria-hidden': true }), t(kind),
            ], { key: kind, 'aria-pressed': !filters.kinds || filters.kinds.includes(kind), onClick: () => {
              const active = M.flip(filters.kinds || kinds, kind)
              patch({ kinds: active.length === kinds.length ? null : active })
            } }))),
            h('div', { className: 'em-atlas-tools' },
              h(Pop, { label: `${t('关系')}${filters.rels.length ? ' · ' + filters.rels.length : ''} ⌄`, side: 'up', active: Boolean(filters.rels.length) }, () => h(React.Fragment, null,
                [...rels, 'none'].map((rel) => menuItem(t(rel === 'none' ? '无' : rel), { key: rel, 'aria-pressed': filters.rels.includes(rel), onClick: () => patch({ rels: M.flip(filters.rels, rel) }) })),
                menuItem(t('包含一跳邻居'), { 'aria-pressed': neighbors, onClick: () => { setNeighbors(!neighbors); clearSelection() } }),
                menuItem(t('清空关系筛选'), { onClick: () => patch({ rels: [] }) }))),
              btn(t('灰边'), { 'aria-pressed': showPairs || filters.rels.includes('none'), title: t('显示灰边'), onClick: () => {
                if (filters.rels.includes('none')) { patch({ rels: filters.rels.filter((rel) => rel !== 'none') }); setShowPairs(false) }
                else setShowPairs(!showPairs)
              } }),
              btn(t('关系名'), { 'aria-pressed': showLabels, title: t('显示关系名'), onClick: () => setShowLabels(!showLabels) })),
            h('div', { className: 'em-atlas-actions' },
              h('span', { className: 'em-atlas-stats', title: `${graph.events.length} ${t('原子')} · ${graph.explicit} ${t('显式边')} · ${graph.edges.length - graph.explicit} ${t('灰边')}` },
                `${stats.atoms} ${t('原子')} · ${stats.edges} ${t('边')}`),
              icon('reset', '重置视角', () => engineRef.current?.resetView(), { disabled: !showStage }),
              icon('restore', '复原布局', restore, { disabled: !data || layoutBusy }),
              icon('refresh', '刷新数据', () => load(), { disabled: loading }),
              (!themeMode || onCycleTheme) && icon(theme, MODE_TITLE[theme], cycleTheme))),
          (loadError || actionError || !data && loading) && h('div', { className: 'em-atlas-status', role: loadError || actionError ? 'alert' : 'status' },
            loadError || actionError || t('载入记忆图谱…'), loadError && btn(t('重试'), { onClick: load })),
          (showStage || inspectorOpen || retainInspector) && h('div', { className: 'em-atlas-panels' },
            showStage && (compareOpen || retainCompare) && cachedCompare.current && h('div', {
              className: 'em-atlas-compare',
              'data-open': compareOpen,
              'data-transient': pinnedValid == null,
              'data-enter': compareOpen ? compareEnterMode : undefined,
              'aria-hidden': !compareOpen,
              ref: (el) => { compareWrapRef.current = el; el?.toggleAttribute('inert', !compareOpen) },
            }, h(Inspector, {
              t, api, graph, projects, selection: cachedCompare.current,
              onSelectAtom: selectAtom, onSelectEdge: selectEdge,
              onClose: () => { setPinnedCompareId(null); setHoverAnchor(null) },
              onSaved: saved, kinds, rels,
            })),
            (inspectorOpen || retainInspector) && cachedInspector.current
              ? h('div', {
                  className: 'em-atlas-inspector',
                  'data-open': inspectorOpen,
                  'data-enter': inspectorOpen ? enterMode : undefined,
                  'data-morph': enterMode === 'morph' ? 'expand' : undefined,
                  'aria-hidden': !inspectorOpen,
                  ref: (el) => { primaryWrapRef.current = el; el?.toggleAttribute('inert', !inspectorOpen) },
                }, h(Inspector, { t, api, graph, projects, selection: cachedInspector.current,
                  onSelectAtom: selectAtom, onSelectEdge: selectEdge, onClose: clearSelection, onSaved: saved, kinds, rels,
                  onCreated: async (id, fields) => {
                    clearSelection()
                    try {
                      await load(true)
                      setFilters((f) => ({ ...f,
                        project: f.project && f.project !== fields.project ? '' : f.project,
                        date: f.date && f.date !== fields.date ? '' : f.date,
                        session: '', rels: [], kinds: f.kinds && !f.kinds.includes(fields.kind) ? null : f.kinds,
                      }))
                      setOnlyHits(false)
                      const target = dimension === 'project' ? fields.project : fields.date
                      setListView(false); setFocus(target); setNewHighlight(id); setCameraTarget([id])
                    } catch (err) {
                      setActionError(t('记忆已创建，但刷新失败：') + String(err?.message || err))
                    }
                  } }))
              : showStage ? h(StarPreview, { atom: inspectorOpen ? null : peek, graph, t, previewRef }) : null))
      }

      // The inspector renders the same Choice, so expose both for the layout probe
      // that mounts the real components instead of a handwritten copy.
      Object.defineProperty(GraphPage, '__parts', { value: { Choice, Inspector, Pop } })
      return GraphPage
    }

    module.exports = { createGraphPage, fitMenu, placePreview }
    return module.exports
  })()
  return modules['./page']
})()
/* END GENERATED GRAPH MODULES */

window.__ModuleLoader__.load({
  id: 'dsh-eventmem',
  factory(require) {
    const React = require('react')
    const { ConsoleSpaces, Dialog, Select, Segments } = eventmemTheme['./spaces'].createSpaces(React)
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'eventmem'
    const PANEL_ID = 'eventmem'

    /** English UI strings; Chinese keys double as the lookup keys. */
    const EN = {
      '记忆后台': 'Memory console',
      '显示模式：{0}。点击切换。': 'Appearance: {0}. Activate to change.',
      '概览': 'Overview',
      '后端': 'Backends',
      '模型': 'Models',
      '调度': 'Schedule',
      '日志': 'Logs',
      'eventmem daemon 的记忆运维台：概览、后端链路、模型、连边调度与日志。': 'The eventmem daemon backstage: overview, backend chain, models, edge schedule, and logs.',
      'daemon 不可达': 'daemon unreachable',
      '连接中…': 'Connecting…',
      '重启服务': 'Restart service',
      '重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。': 'Restart the eventmem service? It will be temporarily unavailable while ongoing tasks finish.',
      '正在请求重启…': 'Requesting restart…',
      '正在等待服务重启…': 'Waiting for the service to restart…',
      '服务已重启': 'Service restarted',
      '暂未确认服务重启，请检查服务状态。': 'Restart not yet confirmed. Check the service status.',
      '重启请求未完成，请检查服务状态。': 'Restart request did not complete. Check the service status.',
      '连接': 'Connection',
      '开始使用 eventmem': 'Set up eventmem',
      '适配器已加载。下面是本机与 daemon 的依赖状态；有不可用项时，按提示修正后重试。': 'The adapter is loaded. This is the dependency state between this machine and the daemon; fix any unavailable item and retry.',
      '适配器已加载': 'Adapter loaded',
      '记忆服务': 'Memory service',
      '数据库身份': 'Database identity',
      '数据库': 'Database',
      'API token': 'API token',
      '向量检索': 'Vector retrieval',
      '关系后端': 'Relation backend',
      '远程模式': 'Remote mode',
      '本机模式': 'Local mode',
      '连接设置': 'Connection settings',
      '本机记忆': 'Local memory',
      '远程记忆': 'Remote memory',
      '使用本机 127.0.0.1 上的 daemon（推荐）。': 'Use the daemon on this machine at 127.0.0.1 (recommended).',
      '通过 SSH 隧道连接另一台机器上的 daemon。': 'Reach the daemon on another machine through an SSH tunnel.',
      'daemon 地址': 'daemon address',
      'SSH 主机别名': 'SSH host alias',
      '预期数据库 ID（可选）': 'Expected database id (optional)',
      'token 文件（可选）': 'token file (optional)',
      '测试连接': 'Test connection',
      '保存并重新加载': 'Save and reload',
      '重新检查': 'Check again',
      '正在测试…': 'Testing…',
      '正在保存…': 'Saving…',
      '已保存。适配器正在重新加载，稍后会重新连接。': 'Saved. The adapter is reloading and will reconnect shortly.',
      '连接可用。保存后插件会按这份配置重载。': 'Connection works. Saving reloads the adapter with this configuration.',
      '没有 daemon 时，记忆功能会静默降级：召回不注入，回合结束不写事件。': 'Without a daemon, memory degrades silently: no recall injection and no turn-end writes.',
      '安装 daemon：': 'Install the daemon:',
      '安装并启动 daemon': 'Install and start the daemon',
      '复制命令': 'Copy command',
      '已复制': 'Copied',
      '未能自动复制，请手动选择命令复制': 'Could not copy automatically; copy the command manually',
      '重新检测连接': 'Retest connection',
      '正在重新检测…': 'Retesting…',
      '启动后本机控制台地址：': 'Local console address once running: ',
      '部分可选能力未配置': 'Optional capabilities not configured',
      '向量检索未配置：需要 Qwen3-0.6B 语义搜索模型，当前召回仅使用 FTS5。': 'Vector retrieval is not configured: the Qwen3-0.6B search model is required; recall currently uses FTS5 only.',
      '关系后端未配置：当前不会自动生成新的记忆关联边。': 'Relation backend is not configured: new memory edges are not generated automatically.',
      '打开本机控制台': 'Open local console',
      '打开本地模型配置': 'Open local model setup',
      '打开内置模型安装': 'Open built-in model setup',
      '收起模型配置': 'Hide model setup',
      '安全：daemon 默认只监听 loopback。若开启 token，本页通过 token 文件读取，不会把 token 写进配置。': 'Security: the daemon listens on loopback by default. If a token is enabled, this page reads it from the token file and never writes the token into configuration.',
      '可选：向量检索需要 ONNX 模型；关系连边需要一个 decision 后端。': 'Optional: vector retrieval needs the ONNX model; edge building needs a decision backend.',
      '细节': 'Detail',
      '状态': 'Status',
      '未配置': 'not configured',
      '已配置': 'configured',
      '不可用': 'unavailable',
      '可选': 'optional',
      '说明': 'Notes',
      '暂停全部判断': 'Pause all judging',
      '继续判断': 'Resume judging',
      '已暂停：这一轮停下后不再自动开新的一轮': 'Paused: the current pass stops and no new pass starts',
      '已继续：按调度恢复': 'Resumed on schedule',
      '事件': 'Events',
      '边': 'Edges',
      '待判': 'Pending',
      '最新': 'Newest',
      '空库': 'Empty',
      '对已判': 'evaluated pairs',
      '空闲 · 游标落后': 'idle · cursor behind',
      '个事件': 'events',
      '无游标': 'no cursor',
      '正在准备这一轮…': 'preparing this pass…',
      '第': 'event',
      '个事件 · 已判': '· judged',
      '对（预计）': 'pairs (estimate)',
      '已判': 'judged',
      '空闲': 'idle',
      '回合记忆抽取失败': 'Turn memory extraction failed',
      '这些回合没有写进任何记忆：抽取模型没给出可用的 0–3 条事件，系统不会再用机械摘要兜底。修好模型后点「清除」。': 'Those turns wrote no memory: the extractor produced no usable 0–3 events and there is no fallback. Clear these after fixing the model.',
      '清除': 'Clear',
      '输出无法解析': 'unparsable output',
      '调用失败': 'call failed',
      'kind 分布': 'Kind distribution',
      '项目（按事件数）': 'Projects (by events)',
      '还没有事件': 'No events yet',
      '还没有项目': 'No projects yet',
      '最近几轮 pass': 'Recent passes',
      '完成': 'done',
      '这一进程还没跑过 pass': 'No pass in this process yet',
      '后端链路': 'Backend chain',
      '未设置服务顺序': 'No service order set',
      '顺序即回退顺序：一轮开始时逐项探活，第一个活着的负责整轮。': 'Order is fallback order: one probe each at pass start, the first live one owns the pass.',
      '连边数据': 'Edge data',
      '清空会删掉全部边和「判过的对」并把游标归零：下一轮 pass 从最早的事件重新判。': 'Clearing removes every edge and evaluated pair and resets the cursor, so the next pass re-judges from the oldest event.',
      '清空连边并重跑': 'Clear edges and re-run',
      '链路顺序': 'Chain order',
      '上移': 'Move up',
      '下移': 'Move down',
      '移除': 'Remove',
      '加到末尾': 'Append',
      '保存链路': 'Save chain',
      '如果没有设置顺序，就使用已保存的默认服务地址。': 'If no order is set, the saved default service address is used.',
      '新建后端': 'New backend',
      '名字，例如 typesafe / lev': 'name, e.g. typesafe / lev',
      '创建后还要把它加进链路，再重启 daemon 才会自动拉起本地进程。': 'After creating it, add it to the chain; a local process starts on the next daemon pass.',
      '探活': 'Probe',
      '禁用': 'Disable',
      '启用': 'Enable',
      '已禁用': 'Disabled',
      '已启用': 'Enabled',
      '启动': 'Start',
      '停止': 'Stop',
      '删除': 'Delete',
      '在链路': 'in chain',
      '运行中': 'running',
      '未运行': 'stopped',
      '缺key': 'missing key',
      '云端 API（System One 协议）': 'Cloud API (System One protocol)',
      'LM Studio / 已装好的本地服务': 'LM Studio / an already running service',
      '本地 GGUF（自己托管，daemon 负责启动）': 'Local GGUF (daemon launches it)',
      '保存的就是这份文件本身，注释会原样留下。': 'Saves this file verbatim, comments included.',
      '保存': 'Save',
      '创建': 'Create',
      '删除后端': 'Delete backend',
      '外部服务模板': 'External service template',
      '手写 config.yaml': 'Raw config.yaml',
      '模板': 'Template',
      '服务地址': 'Base URL',
      '模型名': 'Model',
      'API Key 环境变量（可选）': 'API key env var (optional)',
      '创建后自动启用': 'Enable automatically after creation',
      '创建后端': 'Create backend',
      '提交模板参数创建后端；勾选后会自动启用并加入后端链路。': 'Create a backend from this template; when enabled, it is added to the backend chain automatically.',
      '先起个后端名': 'Enter a backend name first',
      '请填写服务地址': 'Enter a base URL first',
      '已创建 {0} 并启用': 'Created and enabled {0}',
      'lmstudio · LM Studio 本地服务': 'lmstudio · LM Studio local server',
      'local-judge · 本机独立 Judge 服务': 'local-judge · Local judge service',
      'startlux · StartLux 4B Instant': 'startlux · StartLux 4B Instant',
      'typesafe · TypeSafe 云端服务': 'typesafe · TypeSafe Cloud',
      'openai-compatible · OpenAI 兼容服务': 'openai-compatible · OpenAI-compatible',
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
      '已配置': 'Configured',
      '搜索时也能按意思匹配。': 'Search can find matches by meaning.',
      '目前可以按关键词搜索。': 'Keyword search is available now.',
      '语义搜索模型': 'Search model',
      '本地模型运行程序': 'Local model runner',
      '本地整理模型': 'Local organizer model',
      '接入外部服务': 'Connect an external service',
      '启用后，记忆后台就能使用这个服务。': 'Once enabled, Memory Console can use this service.',
      '自定义镜像地址': 'Custom mirror URL',
      '请输入自定义镜像 URL': 'Enter a custom mirror URL',
      '安装说明：': 'What each option installs:',
      '一键安装本地判别模型': 'Install Local Judge Model',
      '一键安装 Qwen3-0.6B Embedding': 'Install Qwen3-0.6B Embedding',
      '已安装 Qwen3-0.6B Embedding': 'Qwen3-0.6B Embedding installed',
      '已开始安装本地判别模型': 'Started installing local judge model',
      '已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）': 'Started installing Qwen3-0.6B Embedding (~0.6 GB)',
      '本地判别模型（约 3.0 GB）：自动安装 llama.cpp 与默认判别模型，装完直接生效，无需重启。': 'Local judge model (~3.0 GB): installs llama.cpp and the default judge model for your hardware. No restart needed.',
      'Qwen3-0.6B Embedding（约 0.6 GB）：本地语义搜索模型，无需 llama.cpp，适合轻薄本或无独显设备。': 'Qwen3-0.6B Embedding (~0.6 GB): local semantic search model, no llama.cpp required. Great for light laptops or CPU-only machines.',
      '当前记忆服务版本较旧，请升级后使用一键安装。': 'Upgrade the memory service to enable one-click installation.',
      '高级选项（自定义仓库 / 量化、llama.cpp 地址、单独安装）': 'Advanced options (custom repo / quant, llama.cpp URL, individual actions)',
      'Hugging Face 模型仓库': 'Hugging Face repo',
      '自定义 llama.cpp 下载地址（留空按硬件自动匹配）': 'Custom llama.cpp URL (leave empty for hardware auto-match)',
      '装完自动启用': 'Enable automatically',
      '覆盖已有配置': 'Overwrite existing config',
      '安装 GGUF 模型': 'Install GGUF model',
      '下载 / 更新 llama.cpp': 'Download / update llama.cpp',
      '步骤 {0}/{1}': 'Step {0}/{1}',
      '语义搜索模型已就绪：{0}': 'Search model ready: {0}',
      '语义搜索模型未就绪：{0}': 'Search model not ready: {0}',
      '尚未安装 llama.cpp（可点击上方一键安装本地判别模型或下方高级选项按硬件自动匹配）': 'llama.cpp not installed yet (use Install Local Judge Model above or Advanced options below to pick a hardware build)',
      '安装中…': 'Installing…',
      '运行时': 'Runtime',
      '还没装 llama.cpp（点右边按钮，按硬件自动选包）': 'llama.cpp is not installed (the button picks a build for this machine)',
      '下载/更新 llama.cpp': 'Download / update llama.cpp',
      '已装模型': 'Installed models',
      '没有GGUF': 'No GGUF',
      '安装 GGUF + 生成 pack': 'Install a GGUF and write a pack',
      '后端名': 'backend name',
      '量化': 'quantisation',
      '跳过 llama.cpp（我已经有）': 'Skip llama.cpp (already installed)',
      '装完自动加入链路': 'Add to the chain when done',
      '开始安装': 'Start install',
      '进行中': 'running',
      '失败': 'failed',
      '预设每轮问多少对': 'How many pairs per pass',
      '轻': 'Light',
      '标准': 'Normal',
      '深': 'Deep',
      'Tier1 · 向量近邻 top-k': 'Tier1 · vector neighbours top-k',
      'Tier1 · 余弦下限': 'Tier1 · cosine floor',
      '写入边 margin': 'Edge write margin',
      'Tier2 · 同会话最近 top-k': 'Tier2 · same session recent top-k',
      '同会话近期事件数': 'Same-session recent events',
      'Tier2 · 未闭环教训': 'Tier2 · unclosed lessons',
      'Tier2 · 决策骨架': 'Tier2 · decision skeleton',
      'Tier3 · 跨项目 top-k': 'Tier3 · cross-project top-k',
      'Tier3 · 余弦下限': 'Tier3 · cosine floor',
      'Tier 明细': 'Tier detail',
      '请输入有效数值（置信度与 margin 为 0–1）': 'Enter valid numbers (confidence and margin are 0–1)',
      '已保存；下一轮 pass 用新值': 'Saved; the next pass uses the new values',
      '调度已经在默认值上': 'The schedule already uses the defaults',
      '自动运行': 'Automatic runs',
      '每 N 分钟检查': 'Every N minutes',
      '新事件到达后立即执行': 'Run immediately when new events arrive',
      '每天固定时间': 'Daily at',
      '每周固定一天': 'Weekly on',
      '关闭（只用按钮）': 'Off (button only)',
      '时间（HH:MM）': 'Time (HH:MM)',
      '星期': 'Weekday',
      '周一': 'Mon',
      '周二': 'Tue',
      '周三': 'Wed',
      '周四': 'Thu',
      '周五': 'Fri',
      '周六': 'Sat',
      '周日': 'Sun',
      '轮询间隔（秒）': 'Poll interval (seconds)',
      '仅保存未来设置': 'Saves future settings only',
      '全部恢复默认': 'Reset to defaults',
      '本进程日志最近条': 'This process log (last entries)',
      '自动刷新': 'Auto refresh',
      '跟随最新': 'Follow latest',
      '先起个名字': 'Give it a name first',
      '刷新': 'Refresh',
      '（还没有日志）': '(no log entries)',
      '保存成功': 'Saved',
      '已恢复默认': 'Restored defaults',
      '已清除 {n} 条抽取失败警告': 'Cleared {n} extraction-failure notice(s)',
      '已清空 {edges} 条边、{pairs} 对判定记录，游标归零': 'Cleared {edges} edges and {pairs} pair records; cursor reset',
      '确认操作': 'Confirm action',
      '取消': 'Cancel',
      '确认': 'Confirm',
      '删除后不可恢复。': 'This cannot be undone.',
      '确认删除该后端？': 'Delete this backend?',
      '确认清空全部边和判过的对？': 'Clear every edge and evaluated pair?',
      '确认恢复调度默认值？': 'Restore the schedule defaults?',
      '可用': 'available',
      '不可用': 'unavailable',
      '已删除': 'Deleted',
      '已创建': 'Created',
      '安装完成': 'Install finished',
      '安装失败': 'Install failed',
      '开始下载 llama.cpp': 'Downloading llama.cpp',
      '安装任务已开始': 'Install started',
      '暂无': 'none',
      // ---- graph page ----
      '图谱': 'Graph',
      '记忆图谱': 'Memory graph',
      '筛选': 'Filter',
      '筛选：项目 / 会话 / 日期 / 类型 / 序号 / 关系 / 语义': 'Filter: project / session / date / kind / ids / relation / semantic',
      '项目': 'Project',
      '项目：不限': 'Project: any',
      '会话': 'Session',
      '会话：不限': 'Session: any',
      '日期': 'Date',
      '日期：不限': 'Date: any',
      '关系': 'Relation',
      '序号': 'IDs',
      '语义': 'Semantic',
      '语义检索': 'Semantic search',
      '语义检索：描述你要找的记忆…': 'Semantic search: describe the memory…',
      '语义检索：库里还没有事件向量': 'Semantic search: no event vectors yet',
      '语义命中数': 'Semantic hits',
      '检索': 'Search',
      '检索中…': 'Searching…',
      '语义不可用': 'semantic unavailable',
      '清除语义筛选': 'Clear the semantic filter',
      '清除语义': 'Clear semantic',
      '看不懂：': 'Unrecognized: ',
      '{n} 个编号不在库里': '{n} ids are not in the database',
      '条': 'items',
      '扫描 ': 'scanned ',
      '跳过': 'skipped',
      '在上面输入一句描述，回车检索': 'Type a description above, then press Enter',
      '库里还没有事件向量': 'No event vectors yet',
      '清空筛选': 'Clear filters',
      '焦点范围': 'Focus',
      '仅命中': 'Matches only',
      '含一跳邻居': '+ one hop',
      '关系名': 'Relation labels',
      '原子': 'atoms',
      '边': 'edges',
      '灰边': 'grey edges',
      '命中': 'matched',
      '重置视角': 'Reset view',
      '复原布局': 'Reset layout',
      '载入记忆图谱…': 'Loading the graph…',
      '写入成功，刷新失败：': 'Saved, but refresh failed: ',
      '相关关系链': 'Related chains',
      '无会话': 'No session',
      '模型原判：': 'Original model choice: ',
      '跨项目': 'Cross-project',
      '查找…': 'Find…',
      '没有符合条件的选项': 'No matching options',
      '上个月': 'Previous month',
      '下个月': 'Next month',
      '暂无项目': 'No projects yet',
      '选择探索维度': 'Choose how to explore',
      '星图画布：拖动平移、滚轮缩放，按住 Shift 框选': 'Star chart: drag to pan, scroll to zoom, or Shift-drag to select',
      '这个星系没有符合当前筛选的原子。': 'No atoms in this galaxy match the current filters.',
      '切换日期或项目': 'Switch date or project',
      '按日期探索': 'Explore by date',
      '按项目探索': 'Explore by project',
      '切换焦点星系': 'Switch galaxy',
      '从一天出发，沿记忆的关系漫游。': 'Start with a day and follow its connections.',
      '从一个项目出发，探索它的记忆星系。': 'Start with a project and explore its memories.',
      '返回入口': 'Back to explorer',
      '范围': 'Scope',
      '项目与日期筛选': 'Filter by project or date',
      '跨星系筛选；不改变当前探索维度': 'Filter across galaxies without changing how they are grouped',
      '全部项目': 'All projects',
      '全部日期': 'All dates',
      '全部会话': 'All sessions',
      '搜索记忆或输入 #编号 / 30-42': 'Search memories or enter #ID / 30-42',
      '语义检索或序号直达': 'Search memories or go to an ID',
      '语义命中条数': 'Semantic search limit',
      '查看检索结果': 'View search results',
      '扫描': 'Scanned',
      '无法识别': 'Unrecognized',
      '个编号不在库里': 'IDs not in the database',
      '仅显示命中': 'Show matches only',
      '清除检索': 'Clear search',
      '图例与图谱工具': 'Legend and graph tools',
      '包含一跳邻居': 'Include one-hop neighbors',
      '清空关系筛选': 'Clear relation filters',
      '显示灰边': 'Show gray edges',
      '显示关系名': 'Show relation names',
      '显式边': 'explicit edges',
      '刷新数据': 'Refresh data',
      '跟随宿主': 'Follow host theme',
      '浅色': 'Light theme',
      '暗黑': 'Dark theme',
      '条显式关联': 'explicit relations',
      '编辑记忆': 'Edit memory',
      '遗忘此记忆': 'Forget this memory',
      '确认遗忘': 'Forget',
      '确认遗忘这条记忆？相关连边和整理证据会一并移除': 'Forget this memory? Related edges and organization evidence will also be removed.',
      '请选择有效时间': 'Choose a valid date and time',
      '新建记忆': 'New memory',
      '日期时间': 'Date and time',
      '创建中…': 'Creating…',
      '创建记忆': 'Create memory',
      '+ 新建': '+ New',
      '记忆已创建，但刷新失败：': 'Memory created, but refresh failed: ',
      '收起编辑': 'Close editor',
      '上游关联': 'Upstream',
      '下游关联': 'Downstream',
      '纸白星图': 'Astronomical Atlas',
      '曜石暗空': 'Obsidian Star Chart',
      '一': 'Mon', '二': 'Tue', '三': 'Wed', '四': 'Thu', '五': 'Fri', '六': 'Sat', '日': 'Sun',
      '图谱渲染失败': 'The graph failed to render',
      '读不到 eventmem 图谱': 'Cannot read the eventmem graph',
      '确认 daemon 在跑（/api/health 通）再重试。': 'Check that the daemon is up (GET /api/health) and retry.',
      '重试': 'Retry',
      '还没有记忆原子': 'No memory atoms yet',
      'eventmem 里写过事件之后这里才有东西。': 'Once eventmem has written an event, it shows up here.',
      '（这一问没有留档）': '(nothing recorded for this question)',
      '关闭': 'Close',
      '会话：': 'Session: ',
      '✎ 人工修改于 ': '✎ edited ',
      '（彩虹描边）': ' (rainbow rim)',
      '类型': 'Kind',
      '所属项目': 'Project',
      '正文': 'Text',
      '保存中…': 'Saving…',
      '保存并更新向量': 'Save and re-embed',
      '已保存，Embedding 向量已重算（{n} 维）': 'Saved; embedding re-embedded ({n} dims)',
      '已保存；向量没有更新：': 'Saved; the vector was not updated: ',
      '未知原因': 'unknown reason',
      '。项目/类型变了：下一轮连边会从这条之前重选候选，判过的对不再问，已有的边一条不删': '. Project/kind changed: the next link pass re-selects candidates from before this event, already-judged pairs are not asked again, and no edge is deleted.',
      '保存会重算这条的 Embedding 向量（彩虹描边）': 'Saving re-embeds this event (rainbow rim)',
      '未改动': 'Unchanged',
      '连着的边': 'Connected edges',
      '没有边': 'No edges',
      '无': 'none',
      '— 不改项目 —': '— keep project —',
      '未归类（清空项目）': 'Unfiled (clear project)',
      '— 不改类型 —': '— keep kind —',
      '批量编辑': 'Batch edit',
      ' 个原子': ' atoms',
      '取消选择': 'Clear selection',
      '应用中…': 'Applying…',
      '应用': 'Apply',
      '改项目会重算向量与跨项目标记；已有的边一条不删': 'Changing a project re-embeds and re-marks cross-project edges; no edge is deleted',
      '选项目或类型后应用': 'Pick a project or kind, then apply',
      '编号：': 'IDs: ',
      '已改 {n} 条': 'Updated {n}',
      '向量 {a} 条重算 / {b} 条跳过（': 'Re-embedded {a} / skipped {b} (',
      '向量 {n} 条已重算': 'Re-embedded {n}',
      '跨项目标记 {n} 条已修正': 'Fixed {n} cross-project mark(s)',
      '已标记重算候选边：下一轮连边会从最早的这条之前开始，判过的对不再问': 'Candidate reseat marked: the next link pass starts before the oldest of these; already-judged pairs are not asked again',
      '候选边不用重算：游标已经在这批事件之前': 'No reseat needed: the cursor is already before these events',
      '{n} 条不存在，已跳过': '{n} missing, skipped',
      '判定：无关系': 'Judged: no relation',
      '置信 ': 'Confidence ',
      '人工': 'human',
      '模型判定': 'model',
      '这一对问过模型，但没有过 margin —— 没有连边': 'The model judged this pair but it did not clear the margin — no edge',
      '✎ 人工改过（彩虹描边）': '✎ edited by hand (rainbow rim)',
      '后': 'later',
      '前': 'earlier',
      '问题一 · 后一条相对前一条': 'Question 1 · later vs earlier',
      '问题二 · 补充关系': 'Question 2 · detail relation',
      '改这条边的关系': 'Edit this relation',
      '人工连一条边': 'Draw a relation by hand',
      '— 选一个关系 —': '— pick a relation —',
      '保存关系': 'Save relation',
      '连上': 'Connect',
      '断开': 'Disconnect',
      '人工改过的边会蒙上彩虹光': 'Hand-edited edges get a rainbow glow',
      // ---- 概览的待判 / 直播条 ------------------------------------------------
      '第 {0}/{1} 个事件 · 正在数这一轮还要问多少对…': 'event {0}/{1} · counting the pairs in this pass…',
      '第 {0}/{1} 个事件 · 已判 {2} 对（预计）': 'event {0}/{1} · {2} pairs judged (estimate)',
      '空闲 · 游标落后 {0} 个事件': 'idle · cursor behind {0} events',
      '正在使用': 'Using',
      '已暂停': 'paused',
      '正在暂停…': 'pausing…',
      '暂停中': 'paused',
      '上次 {0} · {1} · {2} 对 / {3} 边': 'last {0} · {1} · {2} pairs / {3} edges',
      '还没跑过': 'no pass yet',
      '应用切换并排队重算': 'Apply switch and queue recalculation',
      '已应用切换：当前轮结束后排队重算': 'Switch applied: recalculation is queued after the current pass',
      '对': 'pairs',
      // ---- 调度页 ------------------------------------------------------------
      '已暂停（不开新的一轮）': 'paused (no new round)',
      '什么时候算': 'When',
      '每 N 分钟检查一次（有新事件才跑）': 'on an interval (only when there is new work)',
      '关闭自动运行（只用按钮）': 'off (buttons only)',
      '间隔（秒）': 'Interval (seconds)',
      '时间': 'Time',
      '保存自动运行设置': 'Save schedule',
      '暂停后任何模式都不再开新的一轮：正在跑的那一轮会在当前这一对结束后停下，暂停状态存在数据库里，重启 daemon 也不会自己恢复，直到点「继续判断」。': 'Pausing vetoes every mode: the running round stops after the pair in flight, and the flag is stored in the database — restarting the daemon will not resume it until you press Continue.',
      '预设（每轮问多少对）': 'Presets (pairs asked per event)',
      '标准（默认）': 'Standard (default)',
      '省流': 'Eco',
      '标准': 'Standard',
      '全力': 'Effort',
      '自定义': 'Custom',
      '当前档位': 'Active preset',
      '候选来源会去重，实际数量未知；每对 8 秒仅供参考，当前模型速度未知。': 'Candidate sources overlap; actual volume is unknown. Eight seconds per pair is only an illustration; the current model speed is unknown.',
      '候选选择与成本': 'Candidate selection and cost',
      '保存未来设置会同时保存候选数量和关系规则；历史操作不会保存未来设置。': 'Saving future settings saves both candidate selection and relationship rules; historical actions do not save future settings.',
      '仅保存未来设置': 'Save for future only',
      '恢复调度默认值': 'Reset schedule defaults',
      '（无配置文件）': '(no config file)',
      '确认恢复调度默认值？': 'Restore the schedule defaults?',
      '关系接受条件': 'Relationship acceptance',
      '全局 margin': 'Global margin',
      '改变最低置信度': 'Change minimum confidence',
      '否定最低置信度': 'Negate minimum confidence',
      '重复最低置信度': 'Repeat minimum confidence',
      '因为最低置信度': 'Because minimum confidence',
      '细化最低置信度': 'Refine minimum confidence',
      '有未保存的改动': 'Unsaved changes',
      '已保存': 'Saved',
      '保存接受条件': 'Save acceptance rules',
      '接受条件已保存：之后的连边按该标准判定': 'Acceptance rules saved: later edges are judged by them',
      '保存后，从下一轮 pass 起的连边一律按这里的 margin 与最低置信度判定；已有边不动（要改历史就用下面的重校准预览）。': 'After saving, every edge from the next pass on is judged by this margin and these minimum confidences. Existing edges are untouched; use the recalibration preview below to change history.',
      '历史关系重校准': 'Historical relationship recalibration',
      '只重判已有概率的关系；无法使用的记录会跳过。预览不会修改历史。': 'Re-evaluate stored probabilities only; unavailable records are skipped. Preview does not change history.',
      '历史概率格式有歧义，模型来源未知。部分后端输出条件概率，但不能假设其他后端相同。默认跳过条件形式；仅在确认后勾选，选择只影响条件形式的记录。': 'Legacy probability formats are ambiguous and the model provenance is unknown. Some backends report conditional probabilities, but others cannot be assumed to do so. Conditional-shaped records are skipped by default; opt in only if confirmed. This choice affects only conditional-shaped records.',
      '将条件形式的历史概率按条件概率处理': 'Treat conditional-shaped historical probabilities as conditional',
      '历史候选补算': 'Historical candidate backfill',
      '重新选择历史候选需要 Jev 模型判定；耗时和成本不确定。预览不会启动任务。': 'Re-selecting historical candidates requires Jev model decisions; time and cost are uncertain. Preview does not start a job.',
      '补算使用已保存的关系阈值，不使用未保存的阈值编辑；候选参数使用当前表单。': 'Backfill uses saved relationship thresholds, not unsaved threshold edits; candidate parameters come from this form.',
      '预览历史': 'Preview history',
      '应用历史重校准': 'Apply historical recalibration',
      '启动历史候选补算': 'Start historical candidate backfill',
      '停止补算': 'Stop backfill',
      '已请求停止：本轮做完手上这一对就停': 'Stop requested: this pass ends after the pair in flight',
      '确认应用历史操作？此操作不会保存未来设置。': 'Apply this historical operation? It will not save future settings.',
      '请求已提交': 'Request submitted',
      '参数已改变，请重新预览': 'Settings changed; preview again',
      '预览未返回令牌，无法应用': 'Preview did not return a token; cannot apply',
      '运行模式无效': 'invalid schedule mode',
      '时间要写成 HH:MM': 'time must be HH:MM',
      '星期要在 0–6': 'weekday must be 0–6',
      '已恢复默认（清掉 settings.yaml 里的覆盖）': 'Defaults restored (overrides removed from settings.yaml)',
      '配置尚未加载': 'Configuration has not loaded',
      'Tier2 · 同会话近期事件数': 'Tier2 · recent events in session',
      'Tier1 = 全局向量近邻；Tier2 = 同会话近期 + 未闭环教训 + 决策骨架；Tier3 = 跨项目。改的是 daemon 的 settings.yaml，下一轮 pass 生效。': 'Tier1 = global vector neighbours; Tier2 = recent in this session + unclosed lessons + decision skeleton; Tier3 = cross-project. This edits the daemon\'s settings.yaml and applies to the next pass.',
      // ---- 历史重校准 / 补算的预览文本 -----------------------------------------
      '{0}：新增 {1}，删除 {2}': '{0}: {1} added, {2} removed',
      '置信度更新的边：{0}': 'Edges with confidence updates: {0}',
      '跳过的事件对：{0}': 'Skipped pairs: {0}',
      '未覆盖的 Jev 边：{0}': 'Uncovered Jev edges: {0}',
      '记录了人工删除的事件对：{0}': 'Pairs with recorded manual deletions: {0}',
      '旧版人工删除记录无法确认。': 'Older manual deletions cannot be identified reliably.',
      '历史事件 {0} 条；当前图观察到 {1} 个候选对。该观察值不是最终数量，也不是上限或下限；新边可能改变后续候选。': '{0} historical events; {1} candidate pairs observed on the current graph. This is neither the final count nor an upper or lower bound; new edges may change later candidates.',
      '补算状态：{0}；已判 {1} 对，新增 {2} 条边': 'Backfill: {0}; {1} pairs judged, {2} edges added',
      '尚无补算任务': 'No backfill job',
      '等待中': 'Pending',
      '运行中': 'Running',
      '已结束': 'Finished',
      '已完成': 'Completed',
      '已停止': 'Stopped',
      '模型不可用': 'Model unavailable',
      '模型判定失败': 'Model decision failed',
      '改变': 'Change',
      '否定': 'Negate',
      '重复': 'Repeat',
      '因为': 'Because',
      '细化': 'Refine',
    }
    Object.assign(EN, eventmemTheme['./spaces'].translations)
    const ZH = Object.fromEntries(Object.keys(EN).map((key) => [key, key]))

    // ---------------------------------------------------------------- data

    const api = async (path, body) => {
      const url = 'api/eventmem?path=' + encodeURIComponent(path)
      const init = body === undefined
        ? {}
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      const response = await fetch(url, init)
      let data = {}
      try { data = await response.json() } catch { data = {} }
      if (!response.ok) {
        const error = new Error((data && data.error) || ('HTTP ' + response.status))
        error.status = response.status
        error.data = data
        if (data && typeof data === 'object' && data.details) error.details = data.details
        throw error
      }
      return data
    }

    const when = (ts) => (ts ? new Date(ts * 1000).toLocaleString(undefined, { hour12: false }) : '—')
    const num = (value) => Number(value || 0).toLocaleString()
    /** Number-or-dash for a value that may legitimately be absent (a tile before data). */
    const NI = (value) => (value === null || value === undefined || value === '' ? '—' : String(value))
    /** `{0}`-style interpolation on a translated string (the daemon's own texts use it). */
    const fill = (tr, text, ...args) => String(tr(text)).replace(/\{(\d+)\}/g,
      (whole, index) => (args[Number(index)] === undefined ? whole : String(args[Number(index)])))
    const dur = (seconds) => {
      if (seconds === null || seconds === undefined) return '—'
      if (seconds < 90) return Math.round(seconds) + 's'
      if (seconds < 5400) return Math.round(seconds / 60) + 'min'
      return (seconds / 3600).toFixed(1) + 'h'
    }
    const gb = (bytes) => (Number(bytes || 0) / 1e9).toFixed(2) + ' GB'
    const mb = (bytes) => (Number(bytes || 0) / 1e6).toFixed(Number(bytes) > 1e8 ? 0 : 1) + ' MB'

    // ---------------------------------------------------------------- style

    const CSS = `
.emc.em-console{height:100%;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;
  background:var(--em-canvas-bg);color:var(--em-text-primary);font:13.5px var(--em-sans)}
.emc-head{flex:none;padding:24px clamp(16px,4vw,48px) 0}
[data-platform=darwin] .emc-head{padding-top:calc(24px + var(--dsh-frame-top-clearance,0px))}
.emc-head-in{display:flex;align-items:flex-start;gap:12px 20px;flex-wrap:wrap;justify-content:space-between}
.emc-head-copy{flex:1 1 270px;min-width:0}
.emc-eyebrow{margin:0 0 6px;color:var(--em-text-secondary);font:600 10px/1.4 var(--em-mono);
  letter-spacing:.12em;text-transform:uppercase}
.emc-title{margin:0;font-size:24px;font-weight:620;line-height:1.2;letter-spacing:-.025em}
.emc-intro{margin:5px 0 0;color:var(--em-text-secondary);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
.emc-head-side{display:flex;flex-direction:column;align-items:flex-end;gap:6px;max-width:100%}
.emc-head-actions{display:flex;justify-content:flex-end;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%}
.emc-head-actions .emc-btn{height:28px;padding:0 9px;font-size:12px}
.emc-head-actions .emc-btn:hover:not(:disabled){border-color:var(--em-border-hover)}
.emc-head-actions svg{width:14px;height:14px;flex:none}
.emc-head .em-console-status{display:inline-flex;align-items:center;gap:6px;padding:4px 8px;
  border:1px solid var(--em-border);border-radius:var(--em-radius-pill);color:var(--em-text-secondary);
  background:var(--em-panel);font:11px/1.35 var(--em-mono);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.emc-head .em-console-status i{width:6px;height:6px;border-radius:50%;background:var(--em-text-weak);flex:none}
.emc-head .em-console-status[data-status=online] i{background:var(--em-success)}
.emc-head .em-console-status[data-status=offline] i{background:var(--em-danger)}
.emc-restart-status{max-width:min(100%,320px);text-align:end;color:var(--em-text-secondary);font-size:12px;overflow-wrap:anywhere}
.emc-tabs{margin:11px 0 0;padding:2px 2px 6px;display:flex;gap:4px;overflow-x:auto;scrollbar-width:thin;
  border-bottom:1px solid var(--em-border)}
.emc-tab{flex:none;appearance:none;border:1px solid transparent;border-radius:var(--em-radius-pill);
  background:transparent;color:var(--em-text-secondary);font:500 12px/20px var(--em-sans);
  padding:3px 10px;cursor:pointer;white-space:nowrap}
.emc-tab:hover{color:var(--em-text-primary);background:var(--em-hover)}
.emc-tab.on{color:var(--em-text-primary);background:var(--em-selected);border-color:var(--em-border);font-weight:620}
.emc-tab:focus-visible,.emc-head .emc-btn:focus-visible{outline:1px solid var(--em-accent);outline-offset:1px}
@media (max-width:550px){.emc-head-side{align-items:flex-start}.emc-head-actions{justify-content:flex-start}
  .emc-restart-status{text-align:start}}
.emc-body{flex:1;min-height:0;overflow:hidden auto;scrollbar-gutter:stable;
  padding:20px clamp(24px,4vw,48px) 56px}
.emc-body-in{max-width:none;margin:0;display:flex;flex-direction:column;gap:16px}
.emc-card{border:.5px solid var(--em-border);background:var(--em-panel);
  border-radius:var(--em-radius-card);padding:14px 16px;box-sizing:border-box}
.emc-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px}
.emc-card-head h3{margin:0;font-size:13px;font-weight:500;color:var(--em-text-secondary)}
.emc-overview .emc-eyebrow{margin-bottom:7px}
.emc-overview .emc-card{padding:20px 22px;border-width:1px}
.emc-overview .emc-card-head h3{font-weight:600;color:var(--em-text-primary)}
.emc-overview .emc-table .sub{color:var(--em-text-secondary);font-family:var(--em-mono);font-variant-numeric:tabular-nums}
.emc-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--em-border);
  background:var(--em-panel);border-radius:var(--em-radius-card)}
.emc-tile{min-width:0;padding:12px 16px}
.emc-tile:not(:first-child){border-inline-start:1px solid var(--em-border)}
.emc-tile .k{font-size:12px;color:var(--em-text-secondary);line-height:18px}
.emc-tile .v{margin:3px 0;font:580 26px/1.2 var(--em-mono);font-variant-numeric:tabular-nums;letter-spacing:-.045em}
.emc-tile .s{font-size:11px;color:var(--em-text-secondary);line-height:1.5;overflow-wrap:anywhere}
.emc-overview .emc-table .n,.emc-overview .emc-time{font-family:var(--em-mono);font-variant-numeric:tabular-nums}
.emc-overview .emc-bar.kind{height:4px;border-radius:2px}
.emc-overview .emc-bar.kind > i{border-radius:2px;background:var(--emc-kind-bar,var(--em-text-weak))}
@media (max-width:550px){.emc-tiles{grid-template-columns:1fr}
  .emc-tile:not(:first-child){border-inline-start:0;border-block-start:1px solid var(--em-border)}}
.emc-table{width:100%;border-collapse:collapse;font-size:13px}
.emc-table th{font-weight:400;color:var(--em-text-weak);text-align:left;padding:0 10px 6px 0;font-size:12px}
.emc-table td{padding:7px 10px 7px 0;border-top:.5px solid var(--em-border);vertical-align:middle;
  overflow-wrap:anywhere}
.emc-table tr:first-child td{border-top:0}
.emc-table .n{text-align:right;font-variant-numeric:tabular-nums}
.emc-table .sub{color:var(--em-text-weak)}
.emc-bar{height:6px;border-radius:3px;background:var(--em-surface);overflow:hidden}
.emc-bar > i{display:block;height:100%;border-radius:3px;background:var(--em-accent)}
.emc-btn{appearance:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;height:30px;
  padding:0 12px;border-radius:var(--em-radius-control);border:.5px solid var(--em-border);
  background:transparent;color:var(--em-text-primary);font:inherit;font-size:13px;cursor:pointer;
  white-space:nowrap}
.emc-btn:hover{background:var(--em-hover)}
.emc-btn:disabled{opacity:.5;cursor:default;background:transparent}
.emc-btn.primary{background:var(--em-primary-bg);color:var(--em-primary-fg);
  border-color:transparent}
.emc-btn.primary:hover{background:color-mix(in srgb,var(--em-primary-bg) 90%,var(--em-primary-fg))}
.emc-btn.danger{color:var(--em-danger)}
.emc-btn.danger:hover{background:var(--em-hover)}
.emc-btn.ghost{border-color:transparent;color:var(--em-text-secondary)}
.emc-btn.sm{height:26px;padding:0 9px;font-size:12.5px}
.emc-input,.emc-select,.emc-area{box-sizing:border-box;width:100%;height:32px;padding:0 9px;font:inherit;
  font-size:13px;color:var(--em-text-primary);background:var(--em-panel);
  border:.5px solid var(--em-border);border-radius:var(--em-radius-control);outline:none}
.emc-input:focus,.emc-select:focus,.emc-area:focus{border-color:var(--em-accent)}
.emc-area{height:auto;min-height:120px;padding:8px 9px;resize:vertical;
  font-family:var(--em-mono);
  font-size:12px;line-height:1.6}
.emc-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.emc-field > span{font-size:11.5px;color:var(--em-text-secondary)}
.emc-grid{display:grid;gap:12px 14px}
.emc-grid.c1{grid-template-columns:minmax(0,1fr)}
.emc-grid.c2{grid-template-columns:repeat(2,minmax(0,1fr))}
.emc-grid.c3{grid-template-columns:repeat(3,minmax(0,1fr))}
/* 自动运行卡片：模式字段用固定七条轨道，列间距也做成轨道（0 或 14px）。字段按模式
   条件渲染，空出来的轨道靠轨道宽度连续收束；新出现的字段只做一次很短的渐入。
   抽屉里另有一条通用的 .ems-drawer .emc-grid 轨道规则由控制台主题在运行期后注入，
   同特异性会盖掉这张卡片，所以这里的网格规则统一落在 .ems-drawer 下多一层类，
   保证无论样式表先后都由本卡片的七轨模板决定。 */
.ems-drawer .emc-grid.emc-schedule{column-gap:0;
  grid-template-columns:minmax(0,1fr) 0px minmax(0,0fr) 0px minmax(0,0fr) 0px minmax(0,0fr);
  transition:grid-template-columns 180ms cubic-bezier(.22,1,.36,1)}
.ems-drawer .emc-grid.emc-schedule[data-mode="interval"]{grid-template-columns:minmax(0,1fr) 14px minmax(0,1fr) 0px minmax(0,0fr) 0px minmax(0,0fr)}
.ems-drawer .emc-grid.emc-schedule[data-mode="daily"]{grid-template-columns:minmax(0,1fr) 0px minmax(0,0fr) 14px minmax(0,1fr) 0px minmax(0,0fr)}
.ems-drawer .emc-grid.emc-schedule[data-mode="weekly"]{grid-template-columns:minmax(0,1fr) 0px minmax(0,0fr) 14px minmax(0,1fr) 14px minmax(0,1fr)}
.emc-schedule-mode{grid-column:1}
.emc-schedule-poll{grid-column:3}
.emc-schedule-at{grid-column:5}
.emc-schedule-weekday{grid-column:7}
.emc-schedule-field{min-width:0;animation:emc-schedule-in 160ms cubic-bezier(.22,1,.36,1) both}
@keyframes emc-schedule-in{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:none}}
@media (max-width:720px){
  /* 模式模板是 0,4,0，窄屏这里必须同样带上 [data-mode] 才能压回单列；否则七轨会把
     三个控件挤成一排。 */
  .ems-drawer .emc-grid.emc-schedule,
  .ems-drawer .emc-grid.emc-schedule[data-mode]{grid-template-columns:minmax(0,1fr)}
  .emc-schedule-field{grid-column:auto}}
@media (prefers-reduced-motion:reduce){
  .ems-drawer .emc-grid.emc-schedule{transition:none}
  .emc-schedule-field{animation:none}}
@media (max-width:720px){.emc-grid.c2,.emc-grid.c3{grid-template-columns:1fr}}
.emc-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.emc-row .emc-input,.emc-row .emc-select{width:auto;min-width:160px;flex:1}
.emc-hint{color:var(--em-text-weak);font-size:12px;line-height:18px;margin:8px 0 0}
.emc-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:999px;
  border:.5px solid var(--em-border);color:var(--em-text-secondary);font-size:11.5px;
  font-variant-numeric:tabular-nums;white-space:nowrap}
.emc-pill.ok{color:var(--em-success)}
.emc-pill.bad{color:var(--em-danger)}
.emc-pill i{width:6px;height:6px;border-radius:50%;background:currentColor;display:inline-block}
.emc-chain{display:flex;flex-wrap:wrap;gap:6px}
.emc-chip{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 4px 0 9px;border-radius:var(--em-radius-control);
  border:.5px solid var(--em-border);font-size:12px;background:var(--em-panel)}
.emc-chip .n{color:var(--em-text-weak);font-variant-numeric:tabular-nums}
.emc-chip button{appearance:none;border:0;background:transparent;color:var(--em-text-weak);
  cursor:pointer;font:inherit;line-height:1;padding:3px 4px;border-radius:4px}
.emc-chip button:hover{background:var(--em-hover);color:var(--em-text-primary)}
.emc-pack{border:.5px solid var(--em-border);border-radius:var(--em-radius-control);padding:10px 12px;margin-top:10px}
.emc-pack:first-of-type{margin-top:0}
.emc-pack-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.emc-pack-name{font-weight:500}
.emc-tag{font-size:11px;color:var(--em-text-weak);border:.5px solid var(--em-border);
  border-radius:4px;padding:1px 5px;line-height:15px}
.emc-tag.up{color:var(--em-success)}
.emc-tag.down{color:var(--em-warning)}
.emc-meta{color:var(--em-text-weak);font-size:11.5px;line-height:17px;margin-top:5px;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.emc-pack details{margin-top:8px}
.emc-pack summary{cursor:pointer;color:var(--em-text-secondary);font-size:12px}
.emc-log{margin:0;padding:10px 12px;border-radius:var(--em-radius-control);background:var(--em-panel);
  border:.5px solid var(--em-border);
  font-family:var(--em-mono);
  font-size:12.5px;line-height:1.7;white-space:pre-wrap;word-break:break-word;
  max-height:calc(100vh - 300px);overflow:auto;scrollbar-gutter:stable}
.emc-log .w{color:var(--em-warning)}
.emc-log .e{color:var(--em-danger)}
.emc-log .d{color:var(--em-text-weak)}
.emc-empty{color:var(--em-text-weak);font-size:12.5px;padding:4px 0}
.emc-banner{display:flex;align-items:flex-start;gap:10px;border:.5px solid var(--em-warning);
  border-radius:var(--em-radius-control);padding:10px 12px;font-size:12.5px;line-height:18px;
  color:var(--em-text-primary);background:color-mix(in srgb,var(--em-warning) 6%,transparent)}
.emc-banner.err{border-color:var(--em-danger);
  background:color-mix(in srgb,var(--em-danger) 6%,transparent)}
.emc-banner .grow{flex:1;min-width:0}
.emc-banner b{font-weight:500}
.emc-modal-backdrop{position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;
  padding:24px;background:var(--em-overlay)}
.emc-modal{width:min(420px,100%);box-sizing:border-box;border-radius:var(--em-radius-card);
  padding:18px 20px 16px;background:var(--em-panel);
  border:.5px solid var(--em-border);box-shadow:var(--em-shadow)}
.emc-modal p{margin:0 0 16px;font-size:13.5px;line-height:21px;white-space:pre-wrap}
.emc-modal .acts{display:flex;justify-content:flex-end;gap:8px}
.emc-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:60;max-width:min(560px,80vw);
  padding:8px 14px;border-radius:999px;font-size:12.5px;line-height:18px;color:var(--em-text-primary);
  background:var(--em-panel);border:.5px solid var(--em-border);
  box-shadow:var(--em-shadow)}
.emc-toast.err{border-color:var(--em-danger)}
.emc-progress{display:flex;align-items:center;gap:10px;margin-top:8px}
.emc-progress .emc-bar{flex:1}
.emc-progress .n{font-variant-numeric:tabular-nums;color:var(--em-text-secondary);font-size:11.5px;white-space:nowrap}
.emc-check{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--em-text-secondary);cursor:pointer}
.emc-check input{accent-color:var(--em-accent);margin:0}
/* ---------------------------------------------------------- digits + live bar */
/* 数字翻页：每一位一扇小窗，值变了就由旧数字翻出去、新数字翻进来；千分位逗号不动。 */
.emc-flip{display:inline-flex;align-items:baseline;font-variant-numeric:tabular-nums}
.emc-flip-cell{position:relative;display:inline-block;min-width:.56em;text-align:center}
.emc-flip-cell .out{position:absolute;inset:0;transform-origin:50% 100%;
  animation:emc-flip-out .18s ease-in forwards}
.emc-flip-cell .to{display:inline-block;backface-visibility:hidden;transform-origin:50% 0;
  animation:emc-flip-in .2s .09s ease-out backwards}
@keyframes emc-flip-out{from{transform:rotateX(0);opacity:1}to{transform:rotateX(-92deg);opacity:0}}
@keyframes emc-flip-in{from{transform:rotateX(92deg);opacity:0}to{transform:rotateX(0);opacity:1}}
@media (prefers-reduced-motion:reduce){.emc-flip-cell .out{animation:none;opacity:0}
  .emc-flip-cell .to{animation:none}}
.emc-live{flex:none;display:flex;align-items:center;gap:7px 10px;flex-wrap:wrap;
  padding:5px clamp(16px,4vw,48px);box-sizing:border-box;font-size:12px;
  border-bottom:1px solid var(--em-border);background:var(--em-canvas-bg)}
.emc-runtime{display:inline-flex;align-items:center;gap:6px;min-width:0;padding:3px 8px;
  border:1px solid var(--em-border);border-radius:var(--em-radius-pill);
  font:11px/1.35 var(--em-mono);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.emc-live > .emc-hint,.emc-live .counts .emc-hint{font-family:var(--em-mono);font-variant-numeric:tabular-nums}
.emc-live .dot{width:7px;height:7px;border-radius:50%;flex:none;
  background:var(--em-text-weak)}
.emc-live .dot.on{background:var(--em-success);animation:emc-pulse 1.9s ease-out infinite}
@keyframes emc-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--em-success) 55%,transparent)}
  70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
.emc-live .state{color:var(--em-text-secondary)}
.emc-live .backend{font-weight:600;
  font-family:var(--em-mono)}
.emc-live .grow{flex:1;min-width:8px}
.emc-live .counts{display:flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums}
.emc-live .count{display:inline-flex;align-items:baseline;gap:3px;padding:1px 9px;border-radius:999px;
  border:.5px solid var(--em-border);background:var(--em-panel)}
.emc-live .count .emc-flip{font-weight:600;font-size:13px;
  font-family:var(--em-mono)}
.emc-live .flash{width:40px;flex:none;text-align:right;font-weight:600;font-size:12px;
  color:var(--em-success);
  font-family:var(--em-mono)}
.emc-live .flash span{display:inline-block;animation:emc-float 1s ease-out forwards}
@keyframes emc-float{0%{opacity:0;transform:translateY(5px)}25%{opacity:1;transform:translateY(0)}
  100%{opacity:0;transform:translateY(-10px)}}
@media (prefers-reduced-motion:reduce){.emc-live .dot.on{animation:none}.emc-live .flash span{animation:none}}
.emc-body.bare{padding:0;overflow:auto;display:block;min-height:0}
.emc-body.bare .em-atlas{height:100%;min-height:390px}
.emc-btn.on{border-color:var(--em-accent);background:var(--em-hover);color:var(--em-text-primary)}
.emc-setup{display:flex;flex-direction:column;gap:12px;max-width:760px}
.emc-setup-checks{display:flex;flex-direction:column;gap:1px;border:.5px solid var(--em-border);
  border-radius:var(--em-radius-control);overflow:hidden;background:var(--em-border)}
.emc-setup-check{display:grid;grid-template-columns:8px 116px 1fr;align-items:start;gap:8px;
  padding:7px 9px;background:var(--em-surface);font-size:11.5px;line-height:17px}
.emc-setup-check .dot{width:7px;height:7px;border-radius:50%;margin-top:5px;background:var(--em-text-weak)}
.emc-setup-check.ok .dot{background:var(--em-success,var(--em-accent))}
.emc-setup-check.warn .dot{background:var(--em-warning,var(--em-text-weak))}
.emc-setup-check.bad .dot{background:var(--em-danger)}
.emc-setup-check .label{font-weight:500}
.emc-setup-check .detail{color:var(--em-text-secondary);word-break:break-word}
.emc-setup-form{display:flex;flex-direction:column;gap:10px}
.emc-setup-seg{display:flex;gap:6px;flex-wrap:wrap}
.emc-setup-code{font-family:var(--em-mono);
  font-size:11.5px;line-height:17px;white-space:pre-wrap;word-break:break-word;color:var(--em-text-secondary)}
.emc-setup-cmds{display:flex;flex-direction:column;gap:8px}
.emc-setup-cmd{display:flex;flex-direction:column;gap:4px;padding:8px 10px;
  border:.5px solid var(--em-border);border-radius:var(--em-radius-control);background:var(--em-surface)}
.emc-setup-cmd-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.emc-setup-cmd-label{font-size:11.5px;font-weight:500;color:var(--em-text-secondary)}
.emc-setup-cmd code{font-family:var(--em-mono);font-size:11.5px;line-height:17px;
  white-space:pre-wrap;word-break:break-all;color:var(--em-text-primary)}
.emc-setup-warn{flex-direction:column;gap:8px}
.emc-setup-warn-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.emc-setup-console-link{text-decoration:none}
.emc-setup-card.urgent{border-color:color-mix(in srgb,var(--em-warning) 55%,var(--em-border));box-shadow:0 0 0 1px color-mix(in srgb,var(--em-warning) 18%,transparent)}
.emc-status-box{border:.5px solid var(--em-border);border-radius:var(--em-radius-control);padding:9px 11px;background:var(--em-surface)}
.emc-status-box-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.emc-status-detail{margin-top:4px;font-size:11.5px;line-height:1.5;color:var(--em-text-secondary);font-family:var(--em-mono);overflow-wrap:anywhere}
.emc-explain{margin-top:10px;padding:8px 11px;border:.5px solid var(--em-border);border-radius:var(--em-radius-control);background:var(--em-surface);color:var(--em-text-secondary);font-size:12px;line-height:1.55}
.emc-explain ul{margin:4px 0 0;padding-left:18px}
.emc-seg-mini{display:inline-flex;gap:4px;padding:3px;border:.5px solid var(--em-border);border-radius:var(--em-radius-control);background:var(--em-surface);margin-bottom:10px}
.emc-seg-mini button{appearance:none;border:0;background:transparent;color:var(--em-text-secondary);border-radius:4px;padding:3px 9px;font:inherit;font-size:12px;cursor:pointer}
.emc-seg-mini button.on{background:var(--em-primary-bg);color:var(--em-primary-fg)}
.emc-tag.ok{color:var(--em-success);border-color:var(--em-success)}
.emc-tag.warn{color:var(--em-warning);border-color:var(--em-warning)}
.emc-tag.bad{color:var(--em-danger);border-color:var(--em-danger)}
.emc-tag.info{color:var(--em-accent);border-color:var(--em-accent)}
.emc-details summary{cursor:pointer;color:var(--em-text-secondary);font-size:12px}
.emc-file-chip{font-family:var(--em-mono);font-size:11.5px;padding:1px 6px;border-radius:4px;border:.5px solid var(--em-border);background:var(--em-surface)}
`

    // ------------------------------------------------------------- widgets

    function Btn({ children, onClick, kind, disabled, title, style, ...rest }) {
      const cls = 'emc-btn' + (kind ? ' ' + kind : '')
      return h('button', { ...rest, type: 'button', className: cls, onClick, disabled, title, style }, children)
    }

    function Pill({ ok, children }) {
      return h('span', { className: 'emc-pill ' + (ok ? 'ok' : 'bad') }, h('i'), children)
    }

    function Field({ label, className, children }) {
      const list = Array.isArray(children) ? children.flat(Infinity) : [children]
      const hasSelect = list.some(child => child && child.type === Select)
      return h(hasSelect ? 'div' : 'label', { className: 'emc-field' + (className ? ' ' + className : '') }, h('span', null, label), children)
    }

    function Card({ title, actions, eyebrow, children }) {
      return h('section', { className: 'emc-card' },
        eyebrow ? h('div', { className: 'emc-eyebrow', 'aria-hidden': true }, eyebrow) : null,
        title || actions
          ? h('div', { className: 'emc-card-head' }, h('h3', null, title), actions || null)
          : null,
        children)
    }

    const KIND_COLOR = Object.freeze({ 决定: 'decision', 尝试: 'attempt', 结果: 'result', 变更: 'change', 教训: 'lesson' })

    function Bar({ ratio, kind }) {
      const width = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100
      const color = Object.hasOwn(KIND_COLOR, kind) ? `var(--em-kind-${KIND_COLOR[kind]})` : undefined
      return h('div', { className: 'emc-bar' + (kind ? ' kind' : ''), style: color ? { '--emc-kind-bar': color } : undefined },
        h('i', { style: { width: width + '%' } }))
    }

    /**
     * 数字翻页 (ported from the Hermes console). Only the cells whose glyph changed flip:
     * digits are compared right-to-left, so `1,299 → 1,300` flips three cells and leaves
     * the comma alone. The tile stays one inline run, so baseline and font-size are the
     * host's.
     */
    function Empty({ children }) {
      return h('div', { className: 'emc-empty' }, children)
    }

    function Notice({ text, kind }) {
      if (!text) return null
      return h('div', { className: 'emc-banner' + (kind === 'err' ? ' err' : ''), role: 'alert' },
        h('span', { className: 'grow' }, text))
    }

    function useToast(t) {
      const [toast, setToast] = useState(null)
      const timer = useRef(null)
      const notify = useCallback((text, kind) => {
        setToast({ text: String(text), kind: kind || 'ok' })
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => setToast(null), kind === 'err' ? 7000 : 3200)
      }, [])
      useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
      return [toast, notify, t]
    }

    function useConfirm(t) {
      const [ask, setAsk] = useState(null)
      const confirm = useCallback(message => new Promise(resolve => setAsk({ message, resolve })), [])
      const settle = answer => { setAsk(null); ask.resolve(answer) }
      const dialog = ask ? h(Dialog, { title:t('确认操作'), center:true, eyebrow:'ENGINE / CONFIRM', closeLabel:t('取消'), close:() => settle(false) },
        h('p', null, ask.message), h('div', { className:'ems-dialog-actions' },
          h(Btn, { onClick:() => settle(false) }, t('取消')), h(Btn, { kind:'danger', onClick:() => settle(true) }, t('确认')))) : null
      return [confirm, dialog]
    }

    // --------------------------------------------------------------- setup

    const FALLBACK_INSTALL_HINTS = {
      windows: 'irm https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.ps1 | iex',
      unix: 'curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh',
      consoleUrl: 'http://127.0.0.1:9123',
    }

    async function copyText(value) {
      const text = String(value || '')
      if (!text) return false
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch { /* fall through to textarea fallback */ }
      try {
        if (typeof document === 'undefined' || !document.body) return false
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        area.style.pointerEvents = 'none'
        document.body.appendChild(area)
        area.select()
        const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false
        area.remove()
        return Boolean(ok)
      } catch {
        return false
      }
    }

    /**
     * The first-run page: what works, what is optional, and the two fields that actually
     * differ between a single-machine install and a remote one. It writes through the
     * adapter's `setup/save` route, which uses the profile config editor — no YAML editing.
     */
    function Setup({ t, setup, testResult, busy, message, onTest, onSave, onRefresh, onRetest, notify, configChanged, status, onRefreshAll }) {
      const config = (setup && setup.config) || {}
      const [draft, setDraft] = useState({
        mode: config.mode || 'local',
        baseUrl: config.baseUrl || 'http://127.0.0.1:9123',
        tunnelHost: config.tunnelHost || '',
        expectDbId: config.expectDbId || '',
        tokenFile: config.tokenFile || '',
      })
      const [copiedId, setCopiedId] = useState('')
      const [showModels, setShowModels] = useState(false)
      const copyTimer = useRef(null)
      const synced = useRef('')

      useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current) }, [])

      useEffect(() => {
        if (!setup || !setup.config) return
        // Do not overwrite what the user is typing on every health poll; only resync when
        // the saved endpoint changes (a save, or a profile edit made elsewhere).
        const key = [setup.config.mode, setup.config.baseUrl, setup.config.tunnelHost,
          setup.config.expectDbId, setup.config.tokenFile].join('|')
        if (synced.current === key) return
        synced.current = key
        setDraft({
          mode: setup.config.mode || 'local',
          baseUrl: setup.config.baseUrl || 'http://127.0.0.1:9123',
          tunnelHost: setup.config.tunnelHost || '',
          expectDbId: setup.config.expectDbId || '',
          tokenFile: setup.config.tokenFile || '',
        })
      }, [setup])

      const checks = (testResult && testResult.checks && testResult.checks.length)
        ? testResult.checks
        : ((setup && setup.checks) || [])
      const daemonUp = Boolean((setup && setup.daemon && setup.daemon.ok) || (testResult && testResult.ok && testResult.health))
      const disconnected = Boolean(setup && !daemonUp)
      const embeddingCheck = checks.find((item) => item.id === 'embedding')
      const decisionCheck = checks.find((item) => item.id === 'decision')
      const embeddingWarn = Boolean(daemonUp && embeddingCheck && embeddingCheck.state !== 'ok')
      const decisionWarn = Boolean(daemonUp && decisionCheck && decisionCheck.state !== 'ok')
      const localConsoleUrl = (setup && setup.daemon && setup.daemon.consoleUrl)
        || (testResult && testResult.health && testResult.health.consoleUrl)
        || (setup && setup.config && setup.config.baseUrl)
        || FALLBACK_INSTALL_HINTS.consoleUrl
      const hints = (testResult && !testResult.ok && testResult.installHints)
        || (setup && setup.installHints)
        || FALLBACK_INSTALL_HINTS
      const installCommands = Array.isArray(hints.commands) && hints.commands.length
        ? hints.commands
        : [
            { id: 'windows', label: 'Windows (PowerShell)', command: hints.windows || FALLBACK_INSTALL_HINTS.windows },
            { id: 'unix', label: 'Linux / macOS', command: hints.unix || FALLBACK_INSTALL_HINTS.unix },
          ]
      const hintConsoleUrl = hints.consoleUrl || FALLBACK_INSTALL_HINTS.consoleUrl

      const copyCommand = async (id, command) => {
        const ok = await copyText(command)
        if (ok) {
          setCopiedId(id)
          if (copyTimer.current) clearTimeout(copyTimer.current)
          copyTimer.current = setTimeout(() => setCopiedId(''), 2000)
        } else if (notify) {
          notify(t('未能自动复制，请手动选择命令复制'), 'err')
        }
      }

      const change = (key) => (event) => setDraft((prev) => ({ ...prev, [key]: event.target.value }))
      const remote = draft.mode === 'remote'
      const retesting = busy === 'refresh' || busy === 'test'

      return h('div', { className: 'emc-setup' },
        h(Card, { title: t('开始使用 eventmem'),
          actions: h(Btn, { kind: 'sm', onClick: onRefresh, disabled: busy !== '' }, t('重新检查')) },
        h('p', { className: 'emc-hint', style: { marginTop: 0 } },
          t('适配器已加载。下面是本机与 daemon 的依赖状态；有不可用项时，按提示修正后重试。')),
        h('div', { className: 'emc-setup-checks' }, checks.map((item) =>
          h('div', { key: item.id, className: 'emc-setup-check ' + (item.state || 'warn') },
            h('span', { className: 'dot' }),
            h('span', { className: 'label' }, t(item.label)),
            h('span', { className: 'detail' }, item.detail || '')))),
        setup && setup.daemon
          ? h('p', { className: 'emc-hint', style: { margin: 0 } },
              [setup.daemon.db ? t('数据库') + ': ' + setup.daemon.db : '',
                setup.daemon.dbId ? 'id ' + setup.daemon.dbId : '',
                setup.daemon.schema !== undefined ? 'schema ' + setup.daemon.schema : ''].filter(Boolean).join(' · '))
          : null,
        setup && setup.error ? h(Notice, { text: setup.error, kind: 'err' }) : null,
        testResult && testResult.error ? h(Notice, { text: testResult.error, kind: 'err' }) : null,
        testResult && testResult.ok ? h(Notice, { text: t('连接可用。保存后插件会按这份配置重载。') }) : null,
        message ? h(Notice, { text: message }) : null),
        daemonUp && (embeddingWarn || decisionWarn)
          ? h('div', { className: 'emc-banner emc-setup-warn', role: 'status', 'data-setup-warning': 'capabilities' },
              h('b', null, t('部分可选能力未配置')),
              embeddingWarn ? h('div', null, t('向量检索未配置：需要 Qwen3-0.6B 语义搜索模型，当前召回仅使用 FTS5。')) : null,
              decisionWarn ? h('div', null, t('关系后端未配置：当前不会自动生成新的记忆关联边。')) : null,
              h('div', { className: 'emc-setup-warn-actions' },
                h(Btn, {
                  kind: 'primary sm',
                  onClick: () => setShowModels((prev) => !prev),
                  'data-toggle-models': 'setup',
                  'data-open-models': 'setup',
                }, showModels ? t('收起模型配置') : t('打开本地模型配置'))))
          : null,
        daemonUp && (embeddingWarn || decisionWarn) && showModels
          ? h(Models, {
              t,
              notify: notify || (() => {}),
              status,
              configChanged: () => {
                if (configChanged) configChanged()
                onRefresh()
              },
              onRefreshAll: () => {
                if (onRefreshAll) onRefreshAll()
                onRefresh()
              },
            })
          : null,
        disconnected
          ? h(Card, {
              title: t('安装并启动 daemon'),
              actions: h(Btn, {
                kind: 'primary sm',
                onClick: () => (onRetest ? onRetest(draft) : onRefresh()),
                disabled: busy !== '',
                'data-retest': 'setup',
              }, retesting ? t('正在重新检测…') : t('重新检测连接')),
            },
            h('div', { className: 'emc-setup-cmds' }, installCommands.map((item) =>
              h('div', { key: item.id, className: 'emc-setup-cmd', 'data-install-cmd': item.id },
                h('div', { className: 'emc-setup-cmd-head' },
                  h('span', { className: 'emc-setup-cmd-label' }, item.label),
                  h(Btn, {
                    kind: 'sm',
                    onClick: () => copyCommand(item.id, item.command),
                    'data-copy': item.id,
                  }, copiedId === item.id ? t('已复制') : t('复制命令'))),
                h('code', null, item.command)))),
            h('p', { className: 'emc-hint' },
              t('启动后本机控制台地址：'),
              h('a', { href: hintConsoleUrl, target: '_blank', rel: 'noopener noreferrer' }, hintConsoleUrl)),
            h('p', { className: 'emc-hint' },
              t('没有 daemon 时，记忆功能会静默降级：召回不注入，回合结束不写事件。') +
              ' ' + t('可选：向量检索需要 ONNX 模型；关系连边需要一个 decision 后端。')))
          : null,
        h('div', { className: 'emc-setup-form' },
          h('div', { className: 'emc-setup-seg' },
            h('button', { type: 'button', className: 'emc-btn' + (!remote ? ' on' : ''),
              onClick: () => setDraft((prev) => ({ ...prev, mode: 'local' })) }, t('本机记忆')),
            h('button', { type: 'button', className: 'emc-btn' + (remote ? ' on' : ''),
              onClick: () => setDraft((prev) => ({ ...prev, mode: 'remote' })) }, t('远程记忆'))),
          h('p', { className: 'emc-hint', style: { margin: 0 } },
            remote ? t('通过 SSH 隧道连接另一台机器上的 daemon。') : t('使用本机 127.0.0.1 上的 daemon（推荐）。')),
          h(Field, { label: t('daemon 地址') },
            h('input', { className: 'emc-input', value: draft.baseUrl, onChange: change('baseUrl'),
              spellCheck: false, placeholder: 'http://127.0.0.1:9123' })),
          remote
            ? h(Field, { label: t('SSH 主机别名') },
                h('input', { className: 'emc-input', value: draft.tunnelHost, onChange: change('tunnelHost'),
                  spellCheck: false, placeholder: 'my-server' }))
            : null,
          h(Field, { label: t('预期数据库 ID（可选）') },
            h('input', { className: 'emc-input', value: draft.expectDbId, onChange: change('expectDbId'),
              spellCheck: false, placeholder: '8–64 hex characters' })),
          h(Field, { label: t('token 文件（可选）') },
            h('input', { className: 'emc-input', value: draft.tokenFile, onChange: change('tokenFile'),
              spellCheck: false, placeholder: 'C:\\Users\\me\\.hermes\\eventmem\\daemon.token' })),
          h('div', { className: 'emc-row' },
            h(Btn, { onClick: () => onTest(draft), disabled: busy !== '' },
              busy === 'test' ? t('正在测试…') : t('测试连接')),
            h(Btn, { kind: 'primary', onClick: () => onSave(draft), disabled: busy !== '' },
              busy === 'save' ? t('正在保存…') : t('保存并重新加载')))),
        h('p', { className: 'emc-hint' },
          t('安全：daemon 默认只监听 loopback。若开启 token，本页通过 token 文件读取，不会把 token 写进配置。')))
    }

    // ------------------------------------------------------------- backends

    const TEMPLATES = {
      'cloud': '# 云端 Jev / System One 端点\nprotocol: systemone\nmodel: jev-latest\nbase_url: https://api.typesafe.ai\napi_key_env: TYPESAFE_API_KEY\nlicense: proprietary\nnote: 官方托管；没 key 时探活记 needs_key\n',
      'lmstudio': '# LM Studio（或任何已装好的本地服务）：我们不启动它\nprotocol: systemone\nmodel: lev\nexternal: true\nbase_url: http://127.0.0.1:1234\nnote: LM Studio 里要先加载一个 decision model\n',
      'local': '# 自己托管：daemon 有活时才拉起 llama-server\nprotocol: systemone\nmodel: lev\nweights: ../../models/lev/lev-Q4_K_M.gguf\nlaunch: auto\nport: 0\nlicense: apache-2.0\n',
    }

    function PackCard({ t, pack, notify, onChanged, configChanged, expanded = false, inChain, onToggleChain }) {
      const [text, setText] = useState(pack.config || '')
      const [dirty, setDirty] = useState(false)
      const [busy, setBusy] = useState(false)
      const [confirm, confirmDialog] = useConfirm(t)

      useEffect(() => {
        if (!dirty) setText(pack.config || '')
      }, [pack.config, dirty])

      const act = async (action) => {
        setBusy(true)
        try {
          const data = await api(`backends/${encodeURIComponent(pack.name)}/${action}`, {})
          if (action === 'probe') {
            notify(`${pack.name} ${data.ok ? t('可用') : t('不可用')}${data.reason ? '：' + data.reason : ''}`,
              data.ok ? 'ok' : 'err')
          } else {
            notify(`${pack.name} ${action}: ${data.error || 'ok'}`, data.error ? 'err' : 'ok')
            onChanged()
          }
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const save = async () => {
        setBusy(true)
        try {
          const data = await api(`packs/${encodeURIComponent(pack.name)}/config`, { text })
          setDirty(false)
          configChanged()
          notify(`${t('保存成功')} ${pack.name}` + (data.warnings && data.warnings.length ? '\n' + data.warnings.join('\n') : ''))
          onChanged()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const remove = async () => {
        if (!(await confirm(`${t('确认删除该后端？')} ${pack.name}`))) return
        setBusy(true)
        try {
          await api(`packs/${encodeURIComponent(pack.name)}/delete`, {})
          notify(`${t('已删除')} ${pack.name}`)
          onChanged()
        } catch (e) {
          if (!String(e.message).includes('链路')) {
            notify(e.message, 'err')
            setBusy(false)
            return
          }
          if (!(await confirm(e.message + '\n' + t('删除后不可恢复。')))) { setBusy(false); return }
          try {
            await api(`packs/${encodeURIComponent(pack.name)}/delete`, { force: true })
            configChanged()
            notify(`${t('已删除')} ${pack.name}`)
            onChanged()
          } catch (inner) {
            notify(inner.message, 'err')
          }
        } finally {
          setBusy(false)
        }
      }

      const state = pack.running === true
        ? h('span', { className: 'emc-tag up' }, `${t('运行中')} :${pack.port === undefined ? '?' : pack.port}`)
        : pack.kind === 'self'
          ? h('span', { className: 'emc-tag down' }, t('未运行'))
          : pack.needs_key
            ? h('span', { className: 'emc-tag down' }, t('缺key'))
            : null

      return h('div', { className: 'emc-pack' },
        h('div', { className: 'emc-pack-head' },
          h('span', { className: 'emc-pack-name' }, pack.name),
          h('span', { className: 'emc-tag' }, pack.kind),
          pack.in_chain ? h('span', { className: 'emc-tag' }, t('在链路')) : null,
          state,
          h('span', { style: { flex: 1 } }),
          typeof onToggleChain === 'function'
            ? h(Btn, { kind: inChain ? 'sm' : 'primary sm', disabled: busy, onClick: onToggleChain }, t(inChain ? '禁用' : '启用'))
            : null,
          h(Btn, { kind: 'ghost sm', disabled: busy, onClick: () => act('probe') }, t('探活')),
          pack.kind === 'self' ? h(Btn, { kind: 'sm', disabled: busy, onClick: () => act('start') }, t('启动')) : null,
          pack.kind === 'self' ? h(Btn, { kind: 'sm', disabled: busy, onClick: () => act('stop') }, t('停止')) : null,
          h(Btn, { kind: 'danger sm', disabled: busy, onClick: remove }, t('删除'))),
        h('div', { className: 'emc-meta' },
          [pack.protocol, pack.model || '?', pack.url || pack.weights || '', pack.license].filter(Boolean).join(' · ')),
        h('details', { open:expanded || undefined },
          h('summary', null, 'config.yaml'),
          h('textarea', {
            className: 'emc-area',
            spellCheck: false,
            value: text,
            onChange: (event) => { setText(event.target.value); setDirty(true) },
            style: { marginTop: 8 },
          }),
          h('div', { className: 'emc-row', style: { marginTop: 8 } },
            h(Btn, { kind: 'primary sm', disabled: busy, onClick: save }, t('保存')),
            h('span', { className: 'emc-hint', style: { margin: 0 } }, t('保存的就是这份文件本身，注释会原样留下。')))),
        confirmDialog)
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
        `protocol: ${JSON.stringify(protocol)}`,
        `model: ${JSON.stringify(model || spec.model || 'lev')}`,
        `base_url: ${JSON.stringify(baseUrl || spec.base_url || '')}`,
      ]
      const isExternal = spec.external !== undefined ? Boolean(spec.external) : !apiKeyEnv && templateId !== 'typesafe'
      if (isExternal) lines.push('external: true')
      if (apiKeyEnv) lines.push(`api_key_env: ${JSON.stringify(apiKeyEnv)}`)
      return lines.join('\n') + '\n'
    }

    function ExternalServiceForm({ t, notify, templates, onCreated, source = 'backend' }) {
      const [extTemplate, setExtTemplate] = useState('lmstudio')
      const [extName, setExtName] = useState('lmstudio')
      const [extUrl, setExtUrl] = useState('http://127.0.0.1:1234')
      const [extModel, setExtModel] = useState('lev')
      const [extKeyEnv, setExtKeyEnv] = useState('')
      const [extAutoActivate, setExtAutoActivate] = useState(true)
      const [busy, setBusy] = useState(false)

      const extTemplates = mergeExternalTemplates(templates)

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
        if (!target) { notify(t('先起个后端名'), 'err'); return }
        if (!base_url) { notify(t('请填写服务地址'), 'err'); return }
        setBusy(true)
        try {
          try {
            await api('packs', { name: target, template: extTemplate, base_url, model, api_key_env, auto_activate: extAutoActivate })
          } catch (err) {
            if (!String(err.message || '').includes('config 文本是空的')) throw err
            const yamlText = buildLegacyExternalYaml(extTemplates, extTemplate, base_url, model, api_key_env)
            await api('packs', { name: target, text: yamlText })
            if (extAutoActivate) {
              const cfg = await api('config')
              const nextChain = [...((cfg.effective && cfg.effective.decision && cfg.effective.decision.backends) || [])]
              if (!nextChain.includes(target)) {
                nextChain.push(target)
                await api('config', { decision: { backends: nextChain } })
              }
            }
          }
          notify(extAutoActivate ? fill(t, '已创建 {0} 并启用', target) : `${t('已创建')} ${target}`)
          await onCreated?.()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      return h('div', { 'data-external-template-form': 'true' },
                h('div', { className: 'emc-grid c2' },
                  h(Field, { label: t('模板') },
                    h(Select, {
                      label: t('模板'),
                      value: extTemplate,
                      onChange: selectExtTemplate,
                      options: Object.entries(extTemplates).map(([id, spec]) => ({
                        value: id,
                        label: t((FALLBACK_EXTERNAL_TEMPLATES[id] && FALLBACK_EXTERNAL_TEMPLATES[id].label) || spec.label || id),
                      })),
                    })),
                  h(Field, { label: t('后端名') },
                    h('input', {
                      className: 'emc-input',
                      value: extName,
                      onChange: (event) => setExtName(event.target.value),
                      'data-ext-field': 'name',
                    })),
                  h(Field, { label: t('服务地址') },
                    h('input', {
                      className: 'emc-input',
                      placeholder: 'http://127.0.0.1:1234',
                      value: extUrl,
                      onChange: (event) => setExtUrl(event.target.value),
                      'data-ext-field': 'base_url',
                    })),
                  h(Field, { label: t('模型名') },
                    h('input', {
                      className: 'emc-input',
                      value: extModel,
                      onChange: (event) => setExtModel(event.target.value),
                      'data-ext-field': 'model',
                    })),
                  h(Field, { label: t('API Key 环境变量（可选）') },
                    h('input', {
                      className: 'emc-input',
                      placeholder: 'TYPESAFE_API_KEY / OPENAI_API_KEY',
                      value: extKeyEnv,
                      onChange: (event) => setExtKeyEnv(event.target.value),
                      'data-ext-field': 'api_key_env',
                    })),
                  h('label', { className: 'emc-check', style: { alignSelf: 'end', paddingBottom: 6 } },
                    h('input', {
                      type: 'checkbox',
                      checked: extAutoActivate,
                      onChange: (event) => setExtAutoActivate(event.target.checked),
                      'data-ext-field': 'auto_activate',
                    }),
                    t('创建后自动启用'))),
                h('div', { className: 'emc-row', style: { marginTop: 10 } },
                  h(Btn, { kind: 'primary', disabled: busy, onClick: createExternal, 'data-create-external': source }, t('创建后端')),
                  h('span', { className: 'emc-hint', style: { margin: 0 } }, t('启用后，记忆后台就能使用这个服务。'))))
    }

    function Backends({ t, notify, configChanged, packName, createOnly = false, onRefreshAll }) {
      const [packs, setPacks] = useState(null)
      const [modelsData, setModelsData] = useState(null)
      const [chain, setChain] = useState([])
      const [error, setError] = useState('')
      const [createMode, setCreateMode] = useState('template')
      const [template, setTemplate] = useState('cloud')
      const [name, setName] = useState('')
      const [text, setText] = useState(TEMPLATES.cloud)
      const [busy, setBusy] = useState(false)
      const [addPick, setAddPick] = useState('')
      const dirty = useRef(false)
      const problems = useRef('')

      const load = useCallback(async () => {
        try {
          const [packData, config, modelSnap] = await Promise.all([
            api('packs'),
            api('config'),
            api('models').catch(() => null),
          ])
          setPacks(packData)
          if (modelSnap) setModelsData(modelSnap)
          if (!dirty.current) {
            setChain([...((config.effective && config.effective.decision && config.effective.decision.backends) || [])])
          }
          setError('')
          const signature = (packData.problems || []).join('\n')
          if (signature !== problems.current) {
            problems.current = signature
            if (signature) notify(signature, 'err')
          }
        } catch (e) {
          setError(e.message)
        }
      }, [notify])

      useEffect(() => { load() }, [load])

      const updateChain = (next) => { dirty.current = true; setChain(next) }

      const saveChain = async () => {
        setBusy(true)
        try {
          await api('config', { decision: { backends: chain } })
          configChanged()
          if (onRefreshAll) onRefreshAll()
          dirty.current = false
          notify(t('保存成功'))
          load()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const available = ((packs && packs.packs) || []).map((pack) => pack.name).filter((n) => !chain.includes(n))

      const create = async () => {
        const trimmed = name.trim()
        if (!trimmed) { notify(t('先起个名字'), 'err'); return }
        setBusy(true)
        try {
          await api('packs', { name: trimmed, text })
          notify(`${t('已创建')} ${trimmed}`)
          setName('')
          load()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const toggleChainFor = async (name, enabled) => {
        setBusy(true)
        const next = enabled ? chain.filter(item => item !== name) : [...chain.filter(item => item !== name), name]
        try {
          await api('config', { decision: { backends: next } })
          setChain(next)
          dirty.current = false
          configChanged()
          if (onRefreshAll) onRefreshAll()
          notify(t(enabled ? '已禁用' : '已启用'))
          load()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      if (packName) {
        const pack = packs?.packs?.find(item => item.name === packName)
        const inChain = pack ? chain.includes(pack.name) : false
        return h('div', { className:'emc-body-in' }, error ? h(Notice, { text:error, kind:'err' }) : pack
          ? h(PackCard, { t, pack, notify, onChanged:load, configChanged, expanded:true, inChain, onToggleChain: () => toggleChainFor(pack.name, inChain) })
          : h(Empty, null, packs ? t('暂无') : '…'))
      }
      const createCard = h(Card, { title: t('新建后端') },
          h('div', { className: 'emc-seg-mini', role: 'group' },
            h('button', {
              type: 'button',
              className: createMode === 'template' ? 'on' : '',
              onClick: () => setCreateMode('template'),
              'data-backend-mode': 'template',
            }, t('外部服务模板')),
            h('button', {
              type: 'button',
              className: createMode === 'raw' ? 'on' : '',
              onClick: () => setCreateMode('raw'),
              'data-backend-mode': 'raw',
            }, t('手写 config.yaml'))),
          createMode === 'template'
            ? h(ExternalServiceForm, { t, notify, templates:modelsData?.presets?.external_templates, onCreated:() => {
                dirty.current = false
                configChanged()
                onRefreshAll?.()
                return load()
              } })
            : h('div', null,
                h('div', { className: 'emc-row' },
                  h(Select, { label:t('新建后端'), value:template,
                    onChange:value => { setTemplate(value); setText(TEMPLATES[value] || '') },
                    options:[{ value:'cloud', label:t('云端 API（System One 协议）') }, { value:'lmstudio', label:t('LM Studio / 已装好的本地服务') }, { value:'local', label:t('本地 GGUF（自己托管，daemon 负责启动）') }] }),
                  h('input', {
                    className: 'emc-input', value: name, placeholder: t('名字，例如 typesafe / lev'),
                    onChange: (event) => setName(event.target.value),
                  })),
                h('textarea', {
                  className: 'emc-area', spellCheck: false, value: text,
                  onChange: (event) => setText(event.target.value),
                  style: { marginTop: 10 },
                }),
                h('div', { className: 'emc-row', style: { marginTop: 10 } },
                  h(Btn, { kind: 'primary', disabled: busy, onClick: create }, t('创建')),
                  h('span', { className: 'emc-hint', style: { margin: 0 } }, t('创建后还要把它加进链路，再重启 daemon 才会自动拉起本地进程。')))))

      if (createOnly) {
        return h('div', { className: 'emc-body-in' }, error ? h(Notice, { text: error, kind: 'err' }) : null, createCard)
      }

      return h('div', { className: 'emc-body-in' },
        error ? h(Notice, { text: error, kind: 'err' }) : null,

        h(Card, { title: t('链路顺序') },
          h('div', { className: 'emc-chain' },
            chain.length
              ? chain.map((packName, index) => h('span', { className: 'emc-chip', key: packName },
                  h('span', { className: 'n' }, index + 1 + '.'),
                  packName,
                  h('button', {
                    type: 'button', title: t('上移'),
                    onClick: () => {
                      if (index === 0) return
                      const next = chain.slice()
                      ;[next[index - 1], next[index]] = [next[index], next[index - 1]]
                      updateChain(next)
                    },
                  }, '↑'),
                  h('button', {
                    type: 'button', title: t('下移'),
                    onClick: () => {
                      if (index === chain.length - 1) return
                      const next = chain.slice()
                      ;[next[index + 1], next[index]] = [next[index], next[index + 1]]
                      updateChain(next)
                    },
                  }, '↓'),
                  h('button', {
                    type: 'button', title: t('移除'),
                    onClick: () => updateChain(chain.filter((_, at) => at !== index)),
                  }, '✕')))
              : h('span', { className: 'emc-hint', style: { margin: 0 } }, t('未设置服务顺序'))),
          h('div', { className: 'emc-row', style: { marginTop: 10 } },
            h(Select, { label:t('后端'), value:addPick, onChange:setAddPick,
              options:[{ value:'', label:available.length ? '—' : t('暂无') }, ...available.map(value => ({ value, label:value }))] }),
            h(Btn, {
              onClick: () => {
                if (addPick && !chain.includes(addPick)) { updateChain([...chain, addPick]); setAddPick('') }
              },
            }, t('加到末尾')),
            h(Btn, { kind: 'primary', disabled: busy, onClick: saveChain }, t('保存链路'))),
          h('p', { className: 'emc-hint' }, t('如果没有设置顺序，就使用已保存的默认服务地址。'))),

        createCard,

        h(Card, { title: `${t('后端')} · ${packs ? (packs.dir || '') : ''}` },
          !packs || !(packs.packs || []).length
            ? h(Empty, null, `${(packs && packs.dir) || ''} — ${t('暂无')}`)
            : packs.packs.map((pack) => h(PackCard, {
                key: pack.name, t, pack, notify, onChanged: load, configChanged,
                inChain: chain.includes(pack.name),
                onToggleChain: () => toggleChainFor(pack.name, chain.includes(pack.name)),
              }))))
    }

    // --------------------------------------------------------------- models

    function Models({ t, notify, model: selectedModel, configChanged, status: hostStatus, onRefreshAll }) {
      const [models, setModels] = useState(null)
      const [job, setJob] = useState(null)
      const [config, setConfig] = useState(null)
      const [statusData, setStatusData] = useState(null)
      const [error, setError] = useState('')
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
      const alive = useRef(true)
      const geekSeeded = useRef(false)
      const lastJobState = useRef('')
      const pendingAutoActivate = useRef('')

      useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])

      const load = useCallback(async () => {
        try {
          const [modelData, jobData, cfgData, stSnap] = await Promise.all([
            api('models'),
            api('job'),
            api('config').catch(() => null),
            api('status').catch(() => null),
          ])
          if (!alive.current) return
          setModels(modelData)
          setJob(jobData && jobData.job)
          if (cfgData) setConfig(cfgData)
          if (stSnap) setStatusData(stSnap)
          setError('')
        } catch (e) {
          if (alive.current) setError(e.message)
        }
      }, [])

      useEffect(() => { load() }, [load])

      const decPreset = (models && models.presets && models.presets.decision && (models.presets.decision.lev || Object.values(models.presets.decision)[0])) || null
      useEffect(() => {
        if (geekSeeded.current || !decPreset) return
        geekSeeded.current = true
        if (decPreset.repo) setRepo((prev) => (prev === 'ggml-org/lev-GGUF' ? decPreset.repo : prev))
        if (decPreset.quant) setQuant((prev) => (prev === 'Q4_K_M' ? decPreset.quant : prev))
      }, [decPreset])

      const finalizeJob = useCallback(async (finishedJob) => {
        if (finishedJob && finishedJob.state === 'done') {
          if (pendingAutoActivate.current) {
            const target = pendingAutoActivate.current
            pendingAutoActivate.current = ''
            try {
              const cfg = await api('config')
              const chain = [...((cfg.effective && cfg.effective.decision && cfg.effective.decision.backends) || [])]
              if (!chain.includes(target)) {
                chain.push(target)
                await api('config', { decision: { backends: chain } })
              }
            } catch { /* non-fatal fallback */ }
          }
          notify(t('安装完成'))
        } else if (finishedJob && finishedJob.state === 'error') {
          pendingAutoActivate.current = ''
          notify(`${t('安装失败')}：${finishedJob.error || ''}`, 'err')
        }
        await load()
        if (configChanged) configChanged()
        if (onRefreshAll) await onRefreshAll()
      }, [load, notify, t, configChanged, onRefreshAll])

      const running = Boolean(job && job.state === 'running')
      useEffect(() => {
        if (!job) return
        if (job.state === 'running') {
          lastJobState.current = 'running'
          return
        }
        if (lastJobState.current === 'running' && (job.state === 'done' || job.state === 'error')) {
          lastJobState.current = job.state
          finalizeJob(job)
        }
      }, [job, finalizeJob])

      useEffect(() => {
        if (!running) return undefined
        const timer = setInterval(async () => {
          try {
            const data = await api('job')
            if (!alive.current) return
            setJob(data.job)
            if (!data.job || data.job.state !== 'running') {
              clearInterval(timer)
            }
          } catch {
            clearInterval(timer)
          }
        }, 1200)
        return () => clearInterval(timer)
      }, [running])

      const isEn = t('模型') !== '模型'
      const apiMirrors = models?.presets?.mirrors
      const mirrorOptions = [
        { value: 'official', label: isEn ? 'Hugging Face (Default)' : 'Hugging Face（官方）' },
        ...(!isEn ? [{ value:'hf-mirror', label:'国内镜像（hf-mirror.com）' }] : []),
        { value:'__custom__', label:isEn ? 'Custom mirror URL' : '自定义地址' },
      ]
      const activeMirrorId = mirrorOptions.some(({ value }) => value === mirrorId) ? mirrorId : 'official'
      const mirrorEndpoint = activeMirrorId === '__custom__' ? customMirror.trim()
        : activeMirrorId === 'hf-mirror' ? apiMirrors?.['hf-mirror']?.endpoint || 'https://hf-mirror.com'
          : apiMirrors?.huggingface?.endpoint || apiMirrors?.official?.endpoint || 'https://huggingface.co'

      const install = async (body, startNotice, fallbackActivate = '') => {
        if (body.mode !== 'runtime_only' && activeMirrorId === '__custom__' && !mirrorEndpoint) {
          notify(t('请输入自定义镜像 URL'), 'err')
          return
        }
        setBusy(true)
        try {
          const accepted = await api('install', body)
          pendingAutoActivate.current = !(models && models.presets) ? fallbackActivate : ''
          lastJobState.current = 'running'
          notify(startNotice || t('安装任务已开始'))
          if (accepted && accepted.job) {
            setJob(accepted.job)
          } else {
            const data = await api('job')
            if (alive.current) setJob(data.job)
          }
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          if (alive.current) setBusy(false)
        }
      }

      const canQuickSetup = Boolean(models && models.presets && models.presets.embedding)
      const installDecision = () => {
        if (!canQuickSetup) return
        const body = { mode: 'decision', auto_activate: true }
        if (mirrorEndpoint) body.endpoint = mirrorEndpoint
        if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
        return install(body, t('已开始安装本地判别模型'))
      }

      const installEmbeddingOnly = () => {
        if (!canQuickSetup || embReady === true) return
        const body = { mode: 'embedding_only', auto_activate: false }
        if (mirrorEndpoint) body.endpoint = mirrorEndpoint
        return install(body, t('已开始安装 Qwen3-0.6B Embedding（约 0.6 GB）'))
      }

      const startGguf = async () => {
        const trimmed = name.trim() || 'lev'
        const body = {
          mode: 'decision',
          name: trimmed,
          repo: repo.trim(),
          quant: quant.trim(),
          skip_llama: skipLlama,
          auto_activate: autoActivate,
          force,
        }
        if (mirrorEndpoint) body.endpoint = mirrorEndpoint
        if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
        await install(body, t('安装任务已开始'), autoActivate ? trimmed : '')
      }

      const installRuntime = () => {
        const body = { mode: 'runtime_only', runtime_only: true }
        if (mirrorEndpoint) body.endpoint = mirrorEndpoint
        if (llamaUrl.trim()) body.llama_url = llamaUrl.trim()
        return install(body, t('开始下载 llama.cpp'))
      }

      const emb = models && models.embedding
      const embReady = emb ? Boolean(emb.ready) : null
      const stData = statusData || hostStatus || {}
      const statusMap = new Map(((stData && stData.backends) || []).map((b) => [b.name, b]))
      const chain = (config && config.effective && config.effective.decision && config.effective.decision.backends)
        || ((stData && stData.backends) || []).filter((b) => b.in_chain).map((b) => b.name)
        || []
      const decisionUrl = (config && config.effective && config.effective.decision && config.effective.decision.url) || ''
      const isPackLocal = (info) => Boolean(info && (info.kind === 'self' || isLocalEndpoint(info.url)))
      const isPackRemote = (info) => Boolean(info && info.kind !== 'self' && info.url && !isLocalEndpoint(info.url))
      const chainHasLocal = chain.some((item) => isPackLocal(statusMap.get(item)))
      const chainHasRemote = chain.some((item) => isPackRemote(statusMap.get(item)))
      const chainSummary = chain.map((item) => {
        const info = statusMap.get(item)
        if (!info) return item
        if (info.running === true) return `${item} (${fill(t, '本地运行中 :{0}', info.port ?? '?')})`
        if (info.needs_key) return `${item} (${t('缺密钥')})`
        if (isPackLocal(info)) return `${item} (${t('本地')})`
        if (isPackRemote(info)) return `${item} (${t('远程')})`
        return item
      }).join(' → ')
      const decisionTag = chain.length > 0
        ? {
            cls: 'ok',
            label: chainHasLocal && chainHasRemote
              ? t('已配置（本地 + 远程）')
              : chainHasLocal
                ? t('已配置（本地）')
                : chainHasRemote
                  ? t('已配置（远程）')
                  : fill(t, '已配置 ({0})', chain.length),
          }
        : decisionUrl
          ? { cls: 'warn', label: t(isLocalEndpoint(decisionUrl) ? '单地址（本地）' : '单地址（远程）') }
          : { cls: 'warn', label: t('未配置') }
      const decisionDetail = chain.length > 0
        ? (!chainHasLocal && chainHasRemote
            ? fill(t, '当前使用远程后端：{0}。如需离线本地整理，可安装本地判别模型。', chainSummary)
            : fill(t, '当前链路：{0}', chainSummary))
        : decisionUrl
          ? fill(t, '未配置后端链路，当前使用单地址：{0}', decisionUrl)
          : t('尚未启用任何自动整理后端')
      const needsQuickSetup = embReady !== true || (chain.length === 0 && !decisionUrl)

      const llama = (models && models.llama) || {}
      const jobLabel = job
        ? ({ idle: t('空闲'), running: t('进行中'), done: t('完成'), error: t('失败') }[job.state] || job.state)
        : t('空闲')
      const pct = job && job.total
        ? Math.min(100, Math.round((job.done / job.total) * 100))
        : job && job.state === 'done'
          ? 100
          : job && job.state === 'running' && job.steps_total > 0 && job.step
            ? Math.min(95, Math.round(((job.step - 1) / job.steps_total) * 100))
            : 0
      const stepText = job && job.steps_total > 0 ? fill(t, '步骤 {0}/{1}', job.step || 1, job.steps_total) : ''
      const fileLabel = job && job.label && job.label !== job.phase ? job.label : ''
      const phase = (job?.state === 'running' || job?.state === 'error') ? job.phase : ''
      const phaseLabel = phase ? ({ embedding: t('语义搜索模型'), 'llama.cpp': t('本地模型运行程序'), decision: t('本地整理模型') }[phase] || phase) : ''

      return h('div', { className: 'emc-body-in' },
        error ? h(Notice, { text: error, kind: 'err' }) : null,

        selectedModel ? h(Card, { title:selectedModel.file }, h('div', { className:'emc-meta' }, selectedModel.repo, ' · ', gb(selectedModel.size))) : null,

        h('section', { className: `emc-card emc-setup-card${needsQuickSetup ? ' urgent' : ''}`, 'data-models-quick': 'true' },
          h('div', { className: 'emc-card-head' },
            h('h3', null, t('快速配置')),
            h('span', { className: `emc-tag ${needsQuickSetup ? 'warn' : 'ok'}` }, t(needsQuickSetup ? '需要配置' : '已配置'))),
          h('div', { className: 'emc-grid c2' },
            h('div', { className: 'emc-status-box', 'data-readiness': 'search' },
              h('div', { className: 'emc-status-box-head' },
                h('strong', null, t('Qwen3-0.6B 语义搜索模型')),
                h('span', {
                  className: `emc-tag ${embReady === true ? 'ok' : embReady === false ? 'bad' : ''}`,
                }, embReady === true ? t('已就绪') : embReady === false ? t('未就绪') : t('未知（旧版服务）'))),
              h('div', { className: 'emc-status-detail' },
                embReady === true
                  ? t('搜索时也能按意思匹配。')
                  : embReady === false
                    ? t('目前可以按关键词搜索。')
                    : t('当前服务未上报语义搜索模型状态'))),
            h('div', { className: 'emc-status-box', 'data-readiness': 'organizer' },
              h('div', { className: 'emc-status-box-head' },
                h('strong', null, t('自动整理模型')),
                h('span', { className: `emc-tag ${decisionTag.cls}` }, decisionTag.label)),
              h('div', { className: 'emc-status-detail' }, decisionDetail))),
          h('div', { className: 'emc-grid c2', style: { marginTop: 10 } },
            h(Field, { label: t('下载源') },
              h(Select, {
                label: t('下载源'),
                value: activeMirrorId,
                onChange: setMirrorId,
                options: mirrorOptions,
              })),
            activeMirrorId === '__custom__'
              ? h(Field, { label: t('自定义镜像地址') },
                  h('input', {
                    className: 'emc-input',
                    placeholder: 'https://mirror.example.com',
                    value: customMirror,
                    onChange: (event) => setCustomMirror(event.target.value),
                    'data-mirror-custom': 'models',
                  }))
              : null),
          h('div', { className: 'emc-explain' },
            h('div', null, t('安装说明：')),
            h('ul', null,
              h('li', null, t('Qwen3-0.6B Embedding（约 0.6 GB）：本地语义搜索模型，无需 llama.cpp，适合轻薄本或无独显设备。')),
              h('li', null, t('本地判别模型（约 3.0 GB）：自动安装 llama.cpp 与默认判别模型，装完直接生效，无需重启。')))),
          h('div', { className: 'emc-row', style: { marginTop: 10 } },
            models && !canQuickSetup
              ? h('span', { className: 'emc-hint', style: { margin: 0 }, 'data-legacy-guard': 'models' }, t('当前记忆服务版本较旧，请升级后使用一键安装。'))
              : null,
            h(Btn, {
              kind: 'primary',
              disabled: busy || running || !canQuickSetup || embReady === true,
              onClick: installEmbeddingOnly,
              'data-install-mode': 'embedding_only',
            }, embReady === true ? t('已安装 Qwen3-0.6B Embedding') : (running ? t('安装中…') : t('一键安装 Qwen3-0.6B Embedding'))),
            h(Btn, {
              disabled: busy || running || !canQuickSetup,
              onClick: installDecision,
              'data-install-mode': 'decision',
            }, running ? t('安装中…') : t('一键安装本地判别模型'))),
          job && (job.state !== 'idle' || job.phase || job.steps_total > 0)
            ? h('div', { style: { marginTop: 10 }, 'data-job-progress': 'models' },
                h('div', { className: 'emc-row' },
                  stepText ? h('span', { className: 'emc-tag info', 'data-job-step': 'models' }, stepText) : null,
                  h('span', { className: 'emc-hint', style: { margin: 0 } },
                    `${jobLabel}${phaseLabel ? ' · ' + phaseLabel : ''}${job.error ? ' · ' + job.error : ''}`),
                  fileLabel ? h('code', { className: 'emc-file-chip', 'data-job-file': 'models' }, fileLabel) : null,
                  h('span', { style: { flex: 1 } }),
                  h('span', { className: 'emc-hint', style: { margin: 0 }, 'data-job-totals': 'models' },
                    job.total ? `${mb(job.done)} / ${mb(job.total)} (${pct}%)` : (job.done ? mb(job.done) : (job.elapsed ? job.elapsed + 's' : '')))),
                h('div', { className: 'emc-progress', style: { marginTop: 6 } },
                  h(Bar, { ratio: pct / 100 }),
                  h('span', { className: 'n' }, pct + '%')))
            : null),

        h('div', { className: 'emc-grid c2' },
          h(Card, { title: t('运行时') },
            llama.build
              ? h('div', null,
                  h('div', { className: 'emc-meta' }, 'llama.cpp ', h('b', null, llama.build), ' · ', llama.asset || ''),
                  h('div', { className: 'emc-meta' }, llama.binary || ''))
              : h(Empty, null, t('尚未安装 llama.cpp（可点击上方一键安装本地判别模型或下方高级选项按硬件自动匹配）'))),
          h(Card, { title: t('已装模型') },
            emb
              ? h('div', { className: 'emc-hint', style: { marginTop: 0, marginBottom: 6 } },
                  emb.ready ? fill(t, '语义搜索模型已就绪：{0}', emb.dir || '') : fill(t, '语义搜索模型未就绪：{0}', emb.reason || ''))
              : null,
            (models && models.models || []).length
              ? h('table', { className: 'emc-table' }, h('tbody', null, models.models.map((model) =>
                  h('tr', { key: model.repo + model.file },
                    h('td', null, `${model.repo}/${model.file}`),
                    h('td', { className: 'n' }, gb(model.size))))))
              : h(Empty, null, t('没有GGUF')))),

        h(Card, null,
          h('details', { className: 'emc-details', 'data-advanced-models': 'true' },
            h('summary', null, t('高级选项（自定义仓库 / 量化、llama.cpp 地址、单独安装）')),
            h('div', { style: { marginTop: 10 } },
              h('div', { className: 'emc-grid c3' },
                h(Field, { label: t('后端名') },
                  h('input', { className: 'emc-input', value: name, onChange: (event) => setName(event.target.value), 'data-adv-field': 'name' })),
                h(Field, { label: t('Hugging Face 模型仓库') },
                  h('input', { className: 'emc-input', value: repo, onChange: (event) => setRepo(event.target.value), 'data-adv-field': 'repo' })),
                h(Field, { label: t('量化') },
                  h('input', { className: 'emc-input', value: quant, onChange: (event) => setQuant(event.target.value), 'data-adv-field': 'quant' }))),
              h('div', { style: { marginTop: 10 } },
                h(Field, { label: t('自定义 llama.cpp 下载地址（留空按硬件自动匹配）') },
                  h('input', {
                    className: 'emc-input',
                    placeholder: 'https://github.com/ggml-org/llama.cpp/releases/download/...',
                    value: llamaUrl,
                    onChange: (event) => setLlamaUrl(event.target.value),
                    'data-adv-field': 'llama_url',
                  }))),
              h('div', { className: 'emc-row', style: { marginTop: 10 } },
                h('label', { className: 'emc-check' },
                  h('input', { type: 'checkbox', checked: autoActivate, onChange: (event) => setAutoActivate(event.target.checked), 'data-adv-field': 'auto_activate' }),
                  t('装完自动启用')),
                h('label', { className: 'emc-check' },
                  h('input', { type: 'checkbox', checked: skipLlama, onChange: (event) => setSkipLlama(event.target.checked), 'data-adv-field': 'skip_llama' }),
                  t('跳过 llama.cpp（我已经有）')),
                h('label', { className: 'emc-check' },
                  h('input', { type: 'checkbox', checked: force, onChange: (event) => setForce(event.target.checked), 'data-adv-field': 'force' }),
                  t('覆盖已有配置')),
                h('span', { style: { flex: 1 } }),
                h(Btn, { disabled: busy || running, onClick: installRuntime, 'data-install-mode': 'runtime_only' },
                  t('下载 / 更新 llama.cpp')),
                h(Btn, { kind: 'primary', disabled: busy || running, onClick: startGguf, 'data-install-mode': 'decision' },
                  running ? t('安装中…') : t('安装 GGUF 模型')))))),
        h(Card, null,
          h('details', { className: 'emc-details' },
            h('summary', null, t('接入外部服务')),
            h('div', { style: { marginTop: 10 } },
              h(ExternalServiceForm, { t, notify, source:'models', templates:models?.presets?.external_templates,
                onCreated:async () => { await load(); configChanged?.(); await onRefreshAll?.() } })))))
    }

    // ------------------------------------------------------------- schedule
    // The daemon's schedule page, not a settings form: the same seven blocks Hermes has
    // (自动运行 / 预设 / 候选选择与成本 / 关系接受条件 / 历史关系重校准 / 历史候选补算 /
    // 说明). Saving future settings and touching history stay separate actions — a history
    // operation never writes settings, and saving never starts work.

    /** 候选选择与成本：一轮问多少对、从哪儿找候选。 */
    const CANDIDATE_FIELDS = [
      ['heads_vec_top_k', 'Tier1 · 向量近邻 top-k', 1],
      ['heads_cos_min', 'Tier1 · 余弦下限', 0.05],
      ['session_heads_top_k', 'Tier2 · 同会话最近 top-k', 1],
      ['session_recent', 'Tier2 · 同会话近期事件数', 1],
      ['unclosed_lessons', 'Tier2 · 未闭环教训', 1],
      ['decision_skeleton', 'Tier2 · 决策骨架', 1],
      ['cross_top_k', 'Tier3 · 跨项目 top-k', 1],
      ['cross_cos_min', 'Tier3 · 余弦下限', 0.05],
    ]

    /** 关系接受条件：之后每条新边都按这里的 margin / 最低置信度判定。 */
    const ACCEPT_FIELDS = [
      ['margin', '全局 margin'],
      ['min_conf_change', '改变最低置信度'],
      ['min_conf_negate', '否定最低置信度'],
      ['min_conf_repeat', '重复最低置信度'],
      ['min_conf_because', '因为最低置信度'],
      ['min_conf_refine', '细化最低置信度'],
    ]
    const ACCEPT_KEYS = ACCEPT_FIELDS.map(([key]) => key)

    const SCHEDULE_DEFAULTS = {
      heads_vec_top_k: 10,
      heads_cos_min: 0.35,
      margin: 0.15,
      min_conf_change: 0,
      min_conf_negate: 0,
      min_conf_repeat: 0,
      min_conf_because: 0,
      min_conf_refine: 0,
      session_heads_top_k: 10,
      session_recent: 3,
      unclosed_lessons: 2,
      decision_skeleton: 5,
      cross_top_k: 3,
      cross_cos_min: 0.7,
      poll_seconds: 60,
      schedule: 'interval',
      schedule_at: '03:30',
      schedule_weekday: 0,
    }
    const TEXT_KEYS = ['schedule', 'schedule_at']
    const MODES = ['immediate', 'interval', 'daily', 'weekly', 'off']
    const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

    /**
     * 每个模式真正需要的字段：立即执行与关闭只用模式本身，间隔只要秒数，每天要时间，
     * 每周要时间和星期。渲染与 `edgeValues` 都以这张表为准，隐藏的字段既不留空位，
     * 也不参与时间校验。
     */
    const SCHEDULE_FIELDS = Object.freeze({
      immediate: [],
      interval: ['poll'],
      daily: ['at'],
      weekly: ['at', 'weekday'],
      off: [],
    })
    const scheduleFields = (mode) => SCHEDULE_FIELDS[mode] || []
    // 后端按 00:00–23:59 校验（settings.py:252-259），前端只认合法时刻，不只看形状。
    const timeValue = (value) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(value == null ? '' : value).trim())

    const PRESETS = {
      light: { heads_vec_top_k: 5, session_heads_top_k: 3, unclosed_lessons: 1, decision_skeleton: 3, cross_top_k: 1 },
      normal: { heads_vec_top_k: 10, session_heads_top_k: 10, unclosed_lessons: 2, decision_skeleton: 5, cross_top_k: 3 },
      deep: { heads_vec_top_k: 20, session_heads_top_k: 15, unclosed_lessons: 3, decision_skeleton: 8, cross_top_k: 5 },
    }
    const detectEdgePreset = (form) => {
      if (!form) return 'custom'
      const matches = (p) => Object.entries(p).every(([k, v]) => Number(form[k]) === v)
      if (matches(PRESETS.light)) return 'eco'
      if (matches(PRESETS.normal)) return 'normal'
      if (matches(PRESETS.deep)) return 'effort'
      return 'custom'
    }

    /** Every numeric field is held as a string so an empty box stays empty while typing. */
    function scheduleForm(edges) {
      const form = {}
      for (const [key, fallback] of Object.entries(SCHEDULE_DEFAULTS)) {
        const source = edges || {}
        const value = source[key] === undefined || source[key] === null ? fallback : source[key]
        form[key] = String(value)
      }
      return form
    }

    /** Historical-recalibration preview, one line per relation. */
    function recalText(result, tr) {
      const line = (text, ...args) => fill(tr, text, ...args)
      const rows = ['改变', '否定', '重复', '因为', '细化'].map((rel) =>
        line('{0}：新增 {1}，删除 {2}', tr(rel), NI((result.added || {})[rel]), NI((result.removed || {})[rel])))
      rows.push(
        line('置信度更新的边：{0}', NI(result.confidence_updates)),
        line('跳过的事件对：{0}', NI(result.skipped)),
        line('未覆盖的 Jev 边：{0}', NI(result.uncovered_jev_edges === undefined ? result.uncovered_edges : result.uncovered_jev_edges)),
        line('记录了人工删除的事件对：{0}', NI(result.manual_deletion_pairs)),
      )
      if (result.legacy_deletions_unknown) rows.push(tr('旧版人工删除记录无法确认。'))
      return rows.join('\n')
    }

    /** Historical-candidate preview: what the pass would walk, not a prediction. */
    function backfillText(result, tr) {
      return fill(tr, '历史事件 {0} 条；当前图观察到 {1} 个候选对。该观察值不是最终数量，也不是上限或下限；新边可能改变后续候选。',
        NI(result.event_count), NI(result.observed_pairs))
    }

    /** Backfill progress line, from `status.backfill`. */
    function progressText(progress, tr) {
      const states = {
        idle: '尚无补算任务', pending: '等待中', running: '运行中', done: '已结束',
        error: '失败', completed: '已完成', stopped: '已停止',
        'jev-unavailable': '模型不可用', 'jev-error': '模型判定失败',
      }
      const state = (progress && progress.result && progress.result.status) || (progress && progress.state) || 'idle'
      const label = states[state] ? tr(states[state]) : state
      const text = fill(tr, '补算状态：{0}；已判 {1} 对，新增 {2} 条边', label,
        progress ? progress.pairs || 0 : 0, progress ? progress.edges || 0 : 0)
      return progress && progress.error ? text + '\n' + progress.error : text
    }

    function Schedule({ t, notify, status, setStatus }) {
      const [config, setConfig] = useState(null)
      const [form, setForm] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [previews, setPreviews] = useState({})
      const [conditional, setConditional] = useState(false)
      const [confirm, confirmDialog] = useConfirm(t)
      const seeded = useRef(false)
      const formRef = useRef(form)
      formRef.current = form

      const load = useCallback(async () => {
        try {
          const data = await api('config')
          setConfig(data)
          setError('')
        } catch (e) {
          setError(e.message)
        }
      }, [])

      useEffect(() => { load() }, [load])

      // Seed the form once (a reload after saving must not clobber what is being typed).
      useEffect(() => {
        if (!config || seeded.current) return
        setForm(scheduleForm(config.effective && config.effective.edges))
        seeded.current = true
      }, [config])

      const paused = Boolean(status && status.paused)
      const backfill = (status && status.backfill) || null

      const [customPreset, setCustomPreset] = useState(false)
      const edit = (key, value) => {
        setCustomPreset(false)
        setForm((current) => ({ ...current, [key]: value }))
        setPreviews({})
      }
      const setField = (key) => (event) => edit(key, event.target.value)
      const preset = (values) => {
        setCustomPreset(false)
        setForm((current) => ({ ...current, ...Object.fromEntries(Object.entries(values).map(([k, v]) => [k, String(v)])) }))
        setPreviews({})
      }

      /** The form as the daemon wants it: numbers where numbers, strings where strings. */
      const edgeValues = (source = form) => {
        const stored = (config && config.effective && config.effective.edges) || {}
        const storedAt = String(stored.schedule_at == null ? '' : stored.schedule_at).trim()
        const typedAt = String(source.schedule_at == null ? '' : source.schedule_at).trim()
        // 时间字段只在每天 / 每周里出现：那里必须自己填一个合法时刻，清空就提示，不偷偷替换
        // 成默认值。立即执行 / 间隔 / 关闭里没有这个输入，保存时保留已存的有效时间；已存值
        // 本身不合法（历史脏数据）才退回默认值，且不因此拦住非定时模式的保存。
        const wantsTime = scheduleFields(String(source.schedule || '')).includes('at')
        const scheduleAt = wantsTime
          ? typedAt
          : (timeValue(typedAt) ? typedAt : timeValue(storedAt) ? storedAt : SCHEDULE_DEFAULTS.schedule_at)
        const edges = {}
        for (const [key, fallback] of Object.entries(SCHEDULE_DEFAULTS)) {
          if (key === 'schedule_at') { edges[key] = scheduleAt; continue }
          if (TEXT_KEYS.includes(key)) { edges[key] = String(source[key] || fallback); continue }
          const raw = String(source[key]).trim()
          const value = Number(raw)
          if (raw === '' || !Number.isFinite(value) || value < 0 ||
              (ACCEPT_KEYS.includes(key) && value > 1)) {
            throw new Error(t('请输入有效数值（置信度与 margin 为 0–1）'))
          }
          edges[key] = value
        }
        if (!MODES.includes(edges.schedule)) throw new Error(t('运行模式无效'))
        if (!timeValue(edges.schedule_at)) throw new Error(t('时间要写成 HH:MM'))
        if (!(edges.schedule_weekday >= 0 && edges.schedule_weekday <= 6)) throw new Error(t('星期要在 0–6'))
        return edges
      }
      const candidateEdges = (edges) => Object.fromEntries(Object.entries(edges)
        .filter(([key]) => !ACCEPT_KEYS.includes(key) && !['poll_seconds', 'schedule', 'schedule_at', 'schedule_weekday'].includes(key)))
      const acceptanceEdges = (edges) => Object.fromEntries(ACCEPT_FIELDS.map(([key]) => [key, edges[key]]))
      const sameEdges = (left, right) => JSON.stringify(left) === JSON.stringify(right)

      const togglePause = async () => {
        setBusy(true)
        try {
          const want = !paused
          const data = await api('pause', { paused: want })
          setStatus((current) => current ? { ...current, paused: Boolean(data.paused) } : current)
          notify(want ? t('已暂停：这一轮停下后不再自动开新的一轮') : t('已继续：按调度恢复'))
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const save = async (keys) => {
        setBusy(true)
        try {
          const values = edgeValues()
          const edges = keys ? Object.fromEntries(keys.map((key) => [key, values[key]])) : values
          await api('config', { edges })
          setPreviews({})
          notify(keys ? t('接受条件已保存：之后的连边按该标准判定') : t('已保存；下一轮 pass 用新值'))
          seeded.current = false
          load()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const reset = async () => {
        if (!(await confirm(t('确认恢复调度默认值？')))) return
        setBusy(true)
        try {
          if (!((config && config.overrides) || {}).edges) {
            notify(t('调度已经在默认值上'))
            seeded.current = false
            load()
            return
          }
          // `null` = drop this key's override, which is how the daemon spells "default".
          const edges = Object.fromEntries(Object.keys(SCHEDULE_DEFAULTS).map((key) => [key, null]))
          await api('config', { edges })
          setPreviews({})
          notify(t('已恢复默认（清掉 settings.yaml 里的覆盖）'))
          seeded.current = false
          load()
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const preview = async (kind) => {
        setBusy(true)
        setPreviews((current) => ({ ...current, [kind]: null }))
        try {
          const values = edgeValues()
          const edges = kind === 'recalibrate' ? acceptanceEdges(values) : candidateEdges(values)
          const historical = kind === 'recalibrate' && conditional ? 'conditional' : null
          const path = kind === 'recalibrate' ? 'recalibrate/preview' : 'backfill/preview'
          const result = await api(path, kind === 'recalibrate'
            ? { edges, historical_scale: historical }
            : { edges })
          if (!result || !result.token) throw new Error(t('预览未返回令牌，无法应用'))
          // The preview is bound to these exact parameters; if the form moved on, drop it.
          const current = edgeValues(formRef.current)
          const want = kind === 'recalibrate' ? acceptanceEdges(current) : candidateEdges(current)
          if (!sameEdges(edges, want)) throw new Error(t('参数已改变，请重新预览'))
          if (kind === 'recalibrate' && historical !== (conditional ? 'conditional' : null)) {
            throw new Error(t('参数已改变，请重新预览'))
          }
          setPreviews((current2) => ({ ...current2, [kind]: { result, edges, historical } }))
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const apply = async (kind) => {
        const previewed = previews[kind]
        if (!previewed || !(await confirm(t('确认应用历史操作？此操作不会保存未来设置。')))) return
        setBusy(true)
        try {
          const values = edgeValues()
          const want = kind === 'recalibrate' ? acceptanceEdges(values) : candidateEdges(values)
          if (!sameEdges(previewed.edges, want)) throw new Error(t('参数已改变，请重新预览'))
          if (kind === 'recalibrate' && previewed.historical !== (conditional ? 'conditional' : null)) {
            throw new Error(t('参数已改变，请重新预览'))
          }
          const path = kind === 'recalibrate' ? 'recalibrate/apply' : 'backfill/start'
          const result = await api(path, kind === 'recalibrate'
            ? { edges: previewed.edges, token: previewed.result.token, historical_scale: previewed.historical }
            : { edges: previewed.edges, token: previewed.result.token })
          if (kind === 'backfill') {
            setPreviews({})
            setStatus((current) => current ? { ...current, backfill: result.backfill || { state: 'running' } } : current)
          } else {
            setPreviews((current) => ({ ...current, recalibrate: { result, edges: previewed.edges, applied: true } }))
          }
          notify(t('请求已提交'))
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      const stopBackfill = async () => {
        setBusy(true)
        try {
          await api('stop', {})
          notify(t('已请求停止：本轮做完手上这一对就停'))
        } catch (e) {
          notify(e.message, 'err')
        } finally {
          setBusy(false)
        }
      }

      if (!form) return h('div', { className: 'emc-body-in' }, error ? h(Notice, { text: error, kind: 'err' }) : h(Empty, null, '…'))

      const savedEdges = (config && config.effective && config.effective.edges) || {}
      const acceptanceDirty = ACCEPT_FIELDS.some(([key]) =>
        Number(form[key]) !== Number(savedEdges[key] === undefined ? SCHEDULE_DEFAULTS[key] : savedEdges[key]))
      // 模式决定这张卡片呈现哪些字段：不在模式表里的字段整项不渲染（DOM 里连输入也没有），
      // 空出来的轨道靠 grid-template-columns 的过渡连续收束。
      const fields = scheduleFields(form.schedule)
      const needs = key => fields.includes(key)

      /** One numeric input; the unit lives in the label, the validation in `edgeValues`. */
      const numberField = (key, label, step, max) => h(Field, { label: t(label) },
        h('input', {
          className: 'emc-input', type: 'number', step, min: 0, max,
          value: form[key], onChange: setField(key),
        }))

      return h('div', { className: 'emc-body-in' },
        error ? h(Notice, { text: error, kind: 'err' }) : null,

        h(Card, {
          title: t('自动运行'),
          actions: h('span', { className: 'emc-hint', style: { margin: 0 } },
            paused ? t('已暂停（不开新的一轮）') : t('运行中')),
        },
        h('div', { className: 'emc-grid emc-schedule', 'data-mode': form.schedule },
          h(Field, { label: t('什么时候算'), className: 'emc-schedule-mode' },
            h(Select, { label:t('什么时候算'), value:form.schedule, onChange:value => setField('schedule')({ target:{ value } }), options:[
              { value:'immediate', label:t('新事件到达后立即执行') }, { value:'interval', label:t('每 N 分钟检查一次（有新事件才跑）') },
              { value:'daily', label:t('每天固定时间') }, { value:'weekly', label:t('每周固定一天') }, { value:'off', label:t('关闭自动运行（只用按钮）') },
            ] })),
          needs('poll')
            ? h(Field, { key:'poll', className:'emc-schedule-field emc-schedule-poll', label: t('间隔（秒）') },
                h('input', {
                  className: 'emc-input', type: 'number', min: 5, value: form.poll_seconds,
                  onChange: setField('poll_seconds'),
                }))
            : null,
          needs('at')
            ? h(Field, { key:'at', className:'emc-schedule-field emc-schedule-at', label: t('时间') },
                h('input', {
                  className: 'emc-input', type: 'time', value: form.schedule_at,
                  onChange: setField('schedule_at'),
                }))
            : null,
          needs('weekday')
            ? h(Field, { key:'weekday', className:'emc-schedule-field emc-schedule-weekday', label: t('星期') },
                h(Select, { label:t('星期'), value:String(form.schedule_weekday), onChange:value => setField('schedule_weekday')({ target:{ value } }),
                  options:WEEKDAYS.map((label, index) => ({ value:String(index), label:t(label) })) }))
            : null),
        h('p', { className: 'emc-hint' },
          t('暂停后任何模式都不再开新的一轮：正在跑的那一轮会在当前这一对结束后停下，暂停状态存在数据库里，重启 daemon 也不会自己恢复，直到点「继续判断」。')),
        h('div', { className: 'emc-row', style: { marginTop: 10 } },
          h(Btn, { kind: 'primary', disabled: busy, onClick: () => save(null) }, t('保存自动运行设置')),
          h(Btn, { kind: paused ? 'primary' : 'danger', disabled: busy || !status, onClick: togglePause },
            paused ? t('继续判断') : t('暂停全部判断')))),

        (() => {
          const activeEdgePreset = customPreset ? 'custom' : detectEdgePreset(form)
          return h(Card, {
            title: t('预设（每轮问多少对）'),
            actions: h('span', { className: 'emc-hint', style: { margin: 0 } },
              `${t('当前档位')}: ${activeEdgePreset === 'custom' ? t('自定义') : activeEdgePreset}`),
          },
          h(Segments, {
            entries: [
              ['eco', `Eco · ${t('省流')}`],
              ['normal', `Normal · ${t('标准')}`],
              ['effort', `Effort · ${t('全力')}`],
              ['custom', t('自定义')],
            ],
            value: activeEdgePreset,
            change: (mode) => {
              if (mode === 'custom') { setCustomPreset(true); return }
              preset(mode === 'eco' ? PRESETS.light : mode === 'normal' ? PRESETS.normal : PRESETS.deep)
            },
            label: t('预设（每轮问多少对）'),
          }),
          h('p', { className: 'emc-hint', style: { marginTop: 8, marginBottom: 0 } },
            t('候选来源会去重，实际数量未知；每对 8 秒仅供参考，当前模型速度未知。')))
        })(),

        h(Card, { title: t('候选选择与成本') },
          h('div', { className: 'emc-grid c3' },
            CANDIDATE_FIELDS.map(([key, label, step]) =>
              h('div', { key }, numberField(key, label, step, key.endsWith('_cos_min') ? 1 : undefined)))),
          h('p', { className: 'emc-hint' },
            t('保存未来设置会同时保存候选数量和关系规则；历史操作不会保存未来设置。')),
          h('div', { className: 'emc-row', style: { marginTop: 10 } },
            h(Btn, { kind: 'primary', disabled: busy, onClick: () => save(null) }, t('仅保存未来设置')),
            h(Btn, { disabled: busy, onClick: reset }, t('恢复调度默认值')),
            h('span', { className: 'emc-hint', style: { margin: 0 } },
              config && config.file ? config.file : t('（无配置文件）')))),

        h(Card, {
          title: t('关系接受条件'),
          actions: h('span', { className: 'emc-hint', style: { margin: 0 } },
            acceptanceDirty ? t('有未保存的改动') : t('已保存')),
        },
        h('div', { className: 'emc-grid c3' },
          ACCEPT_FIELDS.map(([key, label]) => h('div', { key }, numberField(key, label, 0.01, 1)))),
        h('div', { className: 'emc-row', style: { marginTop: 10 } },
          h(Btn, { kind: 'primary', disabled: busy, onClick: () => save(ACCEPT_KEYS) }, t('保存接受条件')),
          h('span', { className: 'emc-hint', style: { flex: 1, margin: 0 } },
            t('保存后，从下一轮 pass 起的连边一律按这里的 margin 与最低置信度判定；已有边不动（要改历史就用下面的重校准预览）。')))),

        h(Card, { title: t('历史关系重校准') },
          h('p', { className: 'emc-hint', style: { marginTop: 0 } },
            t('只重判已有概率的关系；无法使用的记录会跳过。预览不会修改历史。')),
          h('p', { className: 'emc-hint', style: { marginTop: 6 } },
            t('历史概率格式有歧义，模型来源未知。部分后端输出条件概率，但不能假设其他后端相同。默认跳过条件形式；仅在确认后勾选，选择只影响条件形式的记录。')),
          h('label', { className: 'emc-check', style: { marginTop: 8 } },
            h('input', {
              type: 'checkbox', checked: conditional,
              onChange: (event) => {
                setConditional(event.target.checked)
                setPreviews((current) => ({ ...current, recalibrate: null }))
              },
            }),
            t('将条件形式的历史概率按条件概率处理')),
          h('div', { className: 'emc-row', style: { marginTop: 10 } },
            h(Btn, { disabled: busy, onClick: () => preview('recalibrate') }, t('预览历史')),
            h(Btn, {
              disabled: busy || !previews.recalibrate || previews.recalibrate.applied,
              onClick: () => apply('recalibrate'),
            }, t('应用历史重校准'))),
          previews.recalibrate
            ? h('pre', { className: 'emc-log', style: { maxHeight: 260, marginTop: 10 } },
                recalText(previews.recalibrate.result, t))
            : null),

        h(Card, { title: t('历史候选补算') },
          h('p', { className: 'emc-hint', style: { marginTop: 0 } },
            t('重新选择历史候选需要 Jev 模型判定；耗时和成本不确定。预览不会启动任务。')),
          h('p', { className: 'emc-hint', style: { marginTop: 6 } },
            t('补算使用已保存的关系阈值，不使用未保存的阈值编辑；候选参数使用当前表单。')),
          h('div', { className: 'emc-row', style: { marginTop: 10 } },
            h(Btn, { disabled: busy, onClick: () => preview('backfill') }, t('预览历史')),
            h(Btn, { disabled: busy || !previews.backfill, onClick: () => apply('backfill') },
              t('启动历史候选补算'))),
          previews.backfill
            ? h('pre', { className: 'emc-log', style: { maxHeight: 200, marginTop: 10 } },
                backfillText(previews.backfill.result, t))
            : null,
          h('div', { className: 'emc-row', style: { marginTop: 10, alignItems: 'flex-start' } },
            h('span', { className: 'emc-hint', style: { flex: 1, margin: 0, whiteSpace: 'pre-wrap' } },
              progressText(backfill, t)),
            backfill && ['running', 'pending'].includes(backfill.state)
              ? h(Btn, { disabled: busy, onClick: stopBackfill }, t('停止补算'))
              : null)),

        h(Card, { title: t('说明') },
          h('p', { className: 'emc-hint', style: { margin: 0 } },
            t('Tier1 = 全局向量近邻；Tier2 = 同会话近期 + 未闭环教训 + 决策骨架；Tier3 = 跨项目。改的是 daemon 的 settings.yaml，下一轮 pass 生效。'))),
        confirmDialog)
    }

    // ----------------------------------------------------------------- logs

    // BEGIN GENERATED GRAPH ADAPTER
    // Host adapter from shared/graph/dsh-entry.js
    const Graph = createGraphPage(React)
    const graphApi = {
      read: () => api('mem/graph'),
      semantic: (body) => api('mem/graph/semantic', body),
      createEvent: (body) => api('mem/events', body),
      deleteEvent: (id) => api(`mem/events/${id}/forget`, {}),
      updateEvent: (body) => api('mem/graph/event', body),
      updateEvents: (body) => api('mem/graph/events', body),
      putEdge: (body) => api('mem/graph/edge', body),
      deleteEdge: (body) => api('mem/graph/edge/delete', body),
      savePositions: (body) => api('mem/graph/positions', body),
      clearPositions: () => api('mem/graph/positions/clear', {}),
    }
    // A graph-only render failure must not take the other Console tabs down.
    const GraphBoundary = React.Component ? class extends React.Component {
      constructor(props) { super(props); this.state = { error: null } }
      static getDerivedStateFromError(error) { return { error } }
      render() {
        if (!this.state.error) return this.props.children
        const { t } = this.props
        return h('div', { className: 'emc-section', role: 'alert' },
          h('p', null, t('图谱渲染失败'), '：', String(this.state.error.message || this.state.error)),
          h(Btn, { onClick: () => this.setState({ error: null }) }, t('重试')))
      }
    } : null
    // END GENERATED GRAPH ADAPTER

    function Console({ tr }) {
      const t = tr
      const rootRef = useRef(null)
      const { mode, setMode, cycleTheme } = useConsoleTheme(React, rootRef, 'dsh')
      const [configVersion, setConfigVersion] = useState(0)
      const configChanged = useCallback(() => setConfigVersion(version => version + 1), [])
      const [health, setHealth] = useState(null)
      const [status, setStatus] = useState(null)
      const [offline, setOffline] = useState(false)
      const [restartState, setRestartState] = useState('')
      const [restartPending, setRestartPending] = useState(false)
      const [shutdownState, setShutdownState] = useState('')
      const [shutdownPending, setShutdownPending] = useState(false)
      const [shutdownRequested, setShutdownRequested] = useState(false)
      const restartRef = useRef(null)
      // Stop accepted: remember which process we asked to stop so feedback clears only
      // when a genuinely new instance answers health (an old in-flight reply is not it).
      const stopRef = useRef(null)
      const [setup, setSetup] = useState(null)
      const [setupBusy, setSetupBusy] = useState('')
      const [setupMessage, setSetupMessage] = useState('')
      const [testResult, setTestResult] = useState(null)
      const [toast, notify] = useToast(t)

      const loadSetup = useCallback(async ({ quiet = false } = {}) => {
        if (!quiet) {
          setSetupBusy('refresh')
          setTestResult(null)
          setSetupMessage('')
        }
        try {
          const nextSetup = await api('setup')
          setSetup(nextSetup)
          if (!quiet && nextSetup && nextSetup.daemon && nextSetup.daemon.ok) {
            try {
              const nextHealth = await api('health')
              setHealth(nextHealth)
              setOffline(false)
              try {
                setStatus(await api('status'))
              } catch { /* status is optional */ }
            } catch { /* keep polling state */ }
          } else if (!quiet && nextSetup && nextSetup.daemon === null) {
            setHealth(null)
            setOffline(true)
          }
        } catch (error) {
          setSetup({ config: null, checks: [], error: error.message })
        } finally {
          if (!quiet) setSetupBusy('')
        }
      }, [])

      useEffect(() => { loadSetup({ quiet: true }) }, [loadSetup])
      const testSetup = async (draft) => {
        setSetupBusy('test')
        setTestResult(null)
        setSetupMessage('')
        try {
          setTestResult(await api('setup/test', draft))
        } catch (error) {
          setTestResult({ ok: false, error: error.message, checks: [] })
        } finally {
          setSetupBusy('')
        }
      }

      const retestSetup = (draft) => {
        const cfg = setup && setup.config
        const sameAsSaved = Boolean(
          cfg && draft &&
          (draft.mode || 'local') === (cfg.mode || 'local') &&
          (draft.baseUrl || '') === (cfg.baseUrl || '') &&
          (draft.tunnelHost || '') === (cfg.tunnelHost || '') &&
          (draft.expectDbId || '') === (cfg.expectDbId || '') &&
          (draft.tokenFile || '') === (cfg.tokenFile || '')
        )
        if (!cfg || sameAsSaved) return loadSetup()
        return testSetup(draft)
      }

      const saveSetupDraft = async (draft) => {
        setSetupBusy('save')
        setTestResult(null)
        setSetupMessage('')
        try {
          await api('setup/save', draft)
          setSetupMessage(t('已保存。适配器正在重新加载，稍后会重新连接。'))
          setTimeout(() => { loadSetup({ quiet: true }) }, 1200)
        } catch (error) {
          setTestResult({ ok: false, error: error.message, checks: [] })
        } finally {
          setSetupBusy('')
        }
      }

      useEffect(() => {
        let alive = true
        let timer = null
        const tick = async () => {
          try {
            const nextHealth = await api('health')
            if (!alive) return
            setHealth(nextHealth)
            setOffline(false)
            const pending = restartRef.current
            if (pending && nextHealth.instance_id && nextHealth.instance_id !== pending.instanceId) {
              restartRef.current = null
              setRestartPending(false)
              setRestartState(t('服务已重启'))
              setStatus(null)
            }
            const stop = stopRef.current
            if (stop && (stop.instanceId ? nextHealth.instance_id && nextHealth.instance_id !== stop.instanceId : stop.sawOffline)) {
              stopRef.current = null
              setShutdownRequested(false)
              setShutdownState('')
            }
          } catch {
            if (!alive) return
            if (stopRef.current) stopRef.current.sawOffline = true
            setHealth(null)
            setOffline(true)
          }
          // Status is optional: a single failed read must not claim the daemon is down.
          let snapshot = null
          try {
            snapshot = await api('status')
            if (alive) setStatus(snapshot)
          } catch { /* keep the last snapshot */ }
          if (!alive) return
          // While a pass (or a backfill) is running the live strip ticks per answered pair,
          // so the poll tightens; idle pages do not need the traffic.
          const backfilling = Boolean(snapshot && snapshot.backfill &&
            ['running', 'pending'].includes(snapshot.backfill.state))
          const fast = Boolean(snapshot && (snapshot.live || snapshot.busy || backfilling))
          timer = setTimeout(tick, fast ? 1500 : 5000)
        }
        tick()
        return () => { alive = false; if (timer) clearTimeout(timer) }
      }, [])

      const requestRestart = async () => {
        if (restartPending || shutdownPending || !health || !health.instance_id) return
        const pending = { instanceId: health.instance_id }
        restartRef.current = pending
        setShutdownState('')
        setRestartPending(true)
        setRestartState(t('正在请求重启…'))
        try {
          await api('restart', {})
          if (restartRef.current === pending) setRestartState(t('正在等待服务重启…'))
        } catch (error) {
          if (restartRef.current !== pending) return
          if (error.status && error.status < 500) {
            restartRef.current = null
            setRestartPending(false)
            setRestartState(String(error.message))
            return
          }
          // A dropped connection may mean the restart started before the response arrived.
          setRestartState(t('重启请求未完成，请检查服务状态。') + (error.message ? ' ' + error.message : ''))
        }
        if (restartRef.current !== pending) return
        setTimeout(() => {
          if (restartRef.current !== pending) return
          restartRef.current = null
          setRestartPending(false)
          setRestartState(t('暂未确认服务重启，请检查服务状态。'))
        }, 120000)
      }
      useEffect(() => () => { restartRef.current = null }, [])

      const requestShutdown = async () => {
        if (shutdownPending || shutdownRequested || restartPending || !health) return
        setShutdownPending(true)
        setRestartState('')
        setShutdownState(t('正在请求停止服务…'))
        try {
          await api('shutdown', {})
          restartRef.current = null
          setRestartPending(false)
          stopRef.current = { instanceId: health?.instance_id || null, sawOffline:false }
          setShutdownRequested(true)
          const doneMsg = t('已请求停止服务：正在进行的工作会先处理完，然后退出。需要时重新打开 Agent 或启动 eventmem 即可恢复。')
          setShutdownState(doneMsg)
          notify(doneMsg)
        } catch (error) {
          stopRef.current = null
          setShutdownRequested(false)
          const detail = String((error && error.message) || error || '')
          const errMsg = `${t('停止服务请求失败')}${detail ? `：${detail}` : ''}`
          setShutdownState(errMsg)
          notify(errMsg, 'err')
        } finally {
          setShutdownPending(false)
        }
      }

      const refreshAll = useCallback(async () => {
        configChanged()
        await Promise.all([
          api('health').then((nextHealth) => { setHealth(nextHealth); setOffline(false) }).catch(() => {}),
          api('status').then((nextStatus) => { setStatus(nextStatus) }).catch(() => {}),
          loadSetup({ quiet: true }).catch(() => {}),
        ])
      }, [configChanged, loadSetup])

      const renderControl = drawer => {
        if (drawer.id === 'connection') return h(Setup, { t, setup, testResult, busy:setupBusy, message:setupMessage, onTest:testSetup, onSave:saveSetupDraft, onRefresh:() => loadSetup(), onRetest:retestSetup, notify, configChanged, status, onRefreshAll:refreshAll })
        if (drawer.id === 'schedule') return h(Schedule, { t, notify, status, setStatus })
        if (drawer.id === 'backends' || drawer.pack) return h(Backends, { t, notify, packName:drawer.pack?.name, createOnly:drawer.mode === 'create', configChanged, onRefreshAll:refreshAll })
        return h(Models, { t, notify, model:drawer.model, configChanged, status, onRefreshAll:refreshAll })
      }
      const renderGraph = intent => {
        const graph = h(Graph, { t, api:graphApi, host:'dsh', themeMode:mode, intent })
        return GraphBoundary ? h(GraphBoundary, { t }, graph) : graph
      }
      const setupNeeded = offline || setup?.checks?.some(item => item.state === 'bad')
      // Wait for both the connection probe and Setup to settle; don't cover installation instructions.
      const onboardingReady = Boolean(health && health.ok !== false && (health.status === undefined || health.status === 'ok') && setup && !setupNeeded)
      return h('div', { className: 'emc em-console', ref: rootRef },
        h('style', null, CONSOLE_THEME_CSS + CSS + eventmemTheme['./spaces-css']),
        h(ConsoleSpaces, { api, t, host:'dsh', mode, setTheme:setMode, cycleTheme, health, status, offline, restart:requestRestart, restartPending, restartState, shutdown:requestShutdown, shutdownPending, shutdownState, shutdownRequested, notify, setupNeeded, configVersion, renderControl, renderGraph, onboardingReady }),
        toast ? h('div', { className: 'emc-toast' + (toast.kind === 'err' ? ' err' : ''), role: 'status', 'aria-live': 'polite' }, toast.text) : null)
    }

    // ----------------------------------------------------------- sidebar icon

    /**
     * The host's own `database-outline` glyph (16px, 1px stroke), copied from the client
     * icon set so the entry sits beside 插件 / 自动化任务 without a foreign shape.
     */
    const DATABASE_PATHS = [
      'M13.1967 5.1869C13.7232 4.77378 14.0003 4.30517 14.0001 3.82819C14.0003 3.3512 13.7232 2.88259 13.1967 2.46947C12.6702 2.05635 11.9128 1.71328 11.0006 1.47475C10.0885 1.23621 9.05371 1.11062 8.00039 1.1106C6.94707 1.11057 5.9123 1.23612 5.00009 1.47461C4.08742 1.71301 3.32948 2.05604 2.80249 2.46919C2.2755 2.88235 1.99805 3.35106 1.99805 3.82819C1.99805 4.30531 2.2755 4.77402 2.80249 5.18718C3.32948 5.60033 4.08742 5.94336 5.00009 6.18176C5.9123 6.42025 6.94707 6.5458 8.00039 6.54578C9.05371 6.54575 10.0885 6.42016 11.0006 6.18163C11.9128 5.94309 12.6702 5.60002 13.1967 5.1869Z',
      'M2 3.80371V11.7848',
      'M14 3.80371V11.7848',
      'M2 7.81396C2 8.60524 2.63214 9.36411 3.75736 9.92363C4.88258 10.4832 6.4087 10.7975 8 10.7975C9.5913 10.7975 11.1174 10.4832 12.2426 9.92363C13.3679 9.36411 14 8.60524 14 7.81396',
      'M2 11.7847C2 12.6081 2.63214 13.3977 3.75736 13.98C4.88258 14.5622 6.4087 14.8893 8 14.8893C9.5913 14.8893 11.1174 14.5622 12.2426 13.98C13.3679 13.3977 14 12.6081 14 11.7847',
    ]

    function PanelIcon({ size }) {
      const side = size || 16
      return h('svg', {
        width: side, height: side, viewBox: '0 0 16 16', fill: 'none',
        'aria-hidden': true, focusable: false, strokeWidth: 1,
      }, DATABASE_PATHS.map((d, index) => h('path', { key: index, d, stroke: 'currentColor' })))
    }

    // ---------------------------------------------------------------- plugin

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'eventmem: locale')
        const t = ctx.locale.bind(NS)

        // The page first: the nav row must never point at a key that is not registered.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ tr: t }),
        }, Console))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 5,
          label: () => t('记忆后台'),
          locale: NS,
        }, PanelIcon))
      },
    }
  },
})
