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
