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
  '在模型面板选择一键安装推荐组合':'Open “Models & runtime” and click “Install Recommended Bundle” to get semantic search and automatic memory linking ready out of the box. Power users can also connect LM Studio, local servers, or remote APIs in “Backend chain”.',
  '准备就绪':'You’re ready to go',
  '随时可以点右上角的「指南」再看一遍。现在要先配置模型，还是先随便逛逛？':'Open “Guide” at the top any time to see this again. Set up your models now or take a look around first.',
  '立即打开模型配置':'Open model setup now', '先自己逛逛':'Explore on my own', '先连接记忆服务':'Connect the memory service',
  '在本机搜索和整理记忆':'Search and organize memories on this device',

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
  { title:'欢迎来到记忆后台', cards:[
    ['自动记下对话重点', '聊过的重要决定、资料和背景会按时间存成一条条记忆，不会互相覆盖。'],
    ['习惯通用，项目分开', '你的长期习惯到哪都有效，每个项目的讨论各自整理，不会串台。'],
    ['越用越懂你', '相关的记忆会自动串起来，下次聊天就能找回最有用的前因后果。'],
  ] },
  { space:'archive', target:'preferences', title:'管理你的长期习惯',
    lead:'这里存着你希望助手一直遵守的习惯、称呼和工作规矩，每次对话都会用到。',
    tip:'点「新增」补充一条，点「删除」移除过时的习惯。切到「会话活动」可看最近聊过的会话。' },
  { space:'archive', target:'projects', title:'按项目整理记忆',
    lead:'不同主题的对话会分到对应的项目卡片里，就像整理好的文件夹。',
    tip:'打开项目卡片可修改简介；点「在星图中探索」翻看这个项目的历史记录和来龙去脉。' },
  { space:'graph', target:'graph-canvas', title:'在星图里翻看记忆脉络',
    lead:'每个光点都是一条记忆，连线表示它们有关联，例如一条记忆补充或更新了另一条。',
    tip:'左键拖动空白处可平移，滚轮可缩放。点光点在右侧看原文和相关记忆；点错连的线可在右侧删掉。' },
  { space:'engine', target:'models-runtime', title:'安装或更换本地模型',
    lead:'刚装好时可以按关键词搜索。装好本地模型后，搜索能理解意思，记忆之间也能自动连起来。',
    tip:'在模型面板选择一键安装推荐组合',
    zhTip:'点「模型与运行时」，选「一键安装推荐组合」。下载慢可切换到国内镜像。也可以在「后端链路」接入 LM Studio、本地服务或远程 API。' },
  { space:'engine', title:'准备就绪', lead:'随时可以点右上角的「指南」再看一遍。现在要先配置模型，还是先随便逛逛？' },
]

function intersectTourRects(a, b) {
  return { left:Math.max(a.left, b.left), top:Math.max(a.top, b.top), right:Math.min(a.right, b.right), bottom:Math.min(a.bottom, b.bottom) }
}

// Fit the whole bubble beside the highlight if possible. A full-viewport
// canvas (or a tall card on a phone) leaves no natural gap: reserve a bottom
// strip for the bubble and illuminate the visible part above that strip.
function placeSpotlight(target, viewport, size) {
  const inset = 10, gap = 10
  const left = viewport.left + inset, right = viewport.right - inset
  const top = viewport.top + inset, bottom = viewport.bottom - inset
  const clamp = (n, from, to) => Math.max(from, Math.min(to, n))
  const w = Math.min(size.width, right - left), h = Math.min(size.height, bottom - top)
  const x = clamp((target.left + target.right - w) / 2, left, right - w)
  const y = clamp((target.top + target.bottom - h) / 2, top, bottom - h)
  if (target.right + gap + w <= right) return { x:target.right + gap, y, target }
  if (target.left - gap - w >= left) return { x:target.left - gap - w, y, target }
  if (target.bottom + gap + h <= bottom) return { x, y:target.bottom + gap, target }
  if (target.top - gap - h >= top) return { x, y:target.top - gap - h, target }
  // Prefer a scrollable card in the free strip before cutting the highlight.
  const above = target.top - gap - top, below = bottom - target.bottom - gap
  const onTop = above > below
  const free = Math.max(above, below)
  if (free >= Math.min(165, (bottom - top) * 0.42)) {
    return { x, y:onTop ? top : target.bottom + gap, maxHeight:free, target }
  }
  // Large targets such as the canvas can leave no usable strip. Reserve a
  // shelf for the card while keeping the remaining highlight strictly separate.
  const room = onTop ? target.bottom - top : bottom - target.top
  const maxHeight = Math.max(1, Math.floor(Math.min((bottom - top) * 0.60, room - gap - 1)))
  const actualHeight = Math.min(h, maxHeight)
  const bubbleY = onTop ? top : bottom - actualHeight
  return { x, y:bubbleY, maxHeight, target: onTop
    ? { ...target, top:Math.max(target.top, bubbleY + actualHeight + gap) }
    : { ...target, bottom:Math.min(target.bottom, bubbleY - gap) } }
}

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
    const [view, setView] = useState({ data:null, error:'', loading:true })
    const [revision, setRevision] = useState(0)
    const reload = useCallback(() => setRevision(n => n + 1), [])
    useEffect(() => {
      let live = true, timer
      const load = async () => {
        if (live) setView(previous => previous.loading ? previous : { ...previous, loading:true })
        try {
          const data = await api(path)
          if (live) setView({ data, error:'', loading:false })
        } catch (error) { if (live) setView(previous => ({ ...previous, error:String(error.message || error), loading:false })) }
        if (live && interval) timer = setTimeout(load, interval)
      }
      load()
      return () => { live = false; clearTimeout(timer) }
    }, [api, path, version, revision, interval])
    return { ...view, reload }
  }
  function Card({ label, title, nth, className = '', action, children, tour }) {
    return h('section', { className:`ems-card ${className}`, 'data-tour':tour, style:{ '--ems-n':nth || 0 } },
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
  function Archive({ api, t, locale, version, jump, tourStep }) {
    const archive = useResource(api, 'mem/archive', version)
    const stats = useResource(api, 'stats', version, 5000)
    const [layer, setLayer] = useState('preferences')
    useLayoutEffect(() => { if (tourStep === 2) setLayer('preferences') }, [tourStep])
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
    const showPrefsExample = tourStep === 2 && layer === 'preferences' && archiveReady && notes.length === 0 && !rawPrefsText.trim()
    const showProjectsExample = tourStep === 3 && archiveReady && projects.length === 0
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
      h(Card, { label:'01 / PREFERENCES', title:t(layer === 'preferences' ? '常驻用户偏好与画像' : '会话活动'), className:'ems-preferences', tour:'preferences',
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
              : h(React.Fragment, null,
                showPrefsExample ? SAMPLE_PREFS.map(([cat, text], idx) => h('div', {
                  key:`example-pref-${idx}`, className:'ems-tile ems-pref ems-example', 'data-tour-example':'preferences', 'aria-hidden':true,
                }, h('div', { className:'ems-example-head' }, h('small', null, t(cat)), h('span', { className:'ems-example-badge' }, t('示例'))), h('span', null, t(text)))) : null,
                // The empty notice stays visible beside the example so the real state is never hidden.
                data ? dim(t(preferences?.configured ? '暂无可读取的常驻偏好。' : '未配置前置记忆目录。'), { className:'ems-dim ems-example-note' })
                  : dim(archive.error ? '—' : t('载入中')))))
          : h(React.Fragment, null, dim(t('按事件聚合的会话时间范围，并非会话摘要。')),
            h('div', { className:'ems-note-stack', tabIndex:data?.sessions?.length ? 0 : undefined, 'aria-label':t('会话记录') }, data?.sessions?.length ? data.sessions.map(session => h('div', { className:'ems-session', key:session.id },
              h('strong', { title:session.id }, session.id), h('span', null, `${number(session.count, locale)} ${t('事件')}`), dim(`${guardDate(session.first, locale)} → ${guardDate(session.last, locale)}`))) : dim(t('暂无会话活动'))))),
      h(Card, { label:'02 / PROJECTS', title:t('项目档案'), nth:1, className:'ems-projects', tour:'projects', action:button(t('刷新'), { onClick:archive.reload }) },
        projects.length ? h('div', { className:'ems-project-grid' }, projects.map(project => h('button', {
          key:project.id, className:'ems-tile ems-project', type:'button', style:{ '--ems-heat':Math.sqrt(project.events / max || 0) }, onClick:() => { setSavedMessage(''); setDetail({project}) },
        }, h('span', { className:'ems-project-title' }, h('strong', null, project.name), h('b', { title:t('事件') }, number(project.events, locale))),
          dim(project.description || t('暂无项目简介')), h('small', { title:`${t('最近活跃')} · ${guardDate(project.last, locale)}` }, guardDate(project.created_ts, locale, false), ' · ', relative(project.last, locale, t)))))
          : showProjectsExample ? h('div', { className:'ems-project-grid' }, SAMPLE_PROJECTS.map(([name, desc, count], idx) => h('div', {
            key:`example-proj-${idx}`, className:'ems-tile ems-project ems-example', 'data-tour-example':'projects', 'aria-hidden':true,
          }, h('span', { className:'ems-project-title' }, h('strong', null, t(name)), h('span', { className:'ems-example-head' }, h('span', { className:'ems-example-badge' }, t('示例')), h('b', { title:t('事件') }, number(count, locale)))),
            dim(t(desc)), h('small', null, `${number(count, locale)} ${t('事件')}`))))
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
    const lifecycle = status?.lifecycle || health?.lifecycle
    const lifecycleLabel = formatLifecycle(lifecycle, locale === 'en')
    const last = [...runs].reverse().find(run => run.backend)
    const active = live?.backend || last?.backend
    const failures = stats.data?.failures
    const act = async (name, text) => {
      setBusy(true)
      try { await api(name, {}); notify(t(text)); stats.reload() }
      catch (error) { notify(String(error.message || error), 'err') }
      finally { setBusy(false) }
    }
    const brick = (id, type, title, desc, on, extra = {}) => h('button', { key:id, type:'button', className:'ems-tile ems-brick', 'data-on':on || undefined, 'data-tour':id === 'models' ? 'models-runtime' : undefined, onClick:() => setDrawer({ id, title, ...extra }) },
      h('small', null, type, statusDot(on)), h('strong', null, title), dim(desc))
    return h(React.Fragment, null, h('div', { className:'ems-scroll' }, h('div', { className:'ems-bento ems-engine-grid' },
      h(Card, { label:'01 / SCHEDULER', title:t('调度脉冲'), className:'ems-runtime', action:button(t('配置与历史重算'), { onClick:() => setDrawer({id:'schedule',title:t('配置与历史重算')}) }) },
        h('div', { className:'ems-engine-state' }, statusDot(Boolean(status) && !status.paused, Boolean(live)), t(!status ? '未连接' : status.paused ? '已暂停' : status.busy ? '运行中' : '空闲'), active ? h('code', null, active) : null, active ? dim(t(live ? '当前轮' : '上次使用')) : null, lifecycleLabel ? h('span', { className:'ems-dim ems-lifecycle', 'data-lifecycle':lifecycle.mode }, lifecycleLabel) : null),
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
          brick('models','RUNTIME', t('模型与运行时'), t('在本机搜索和整理记忆'), Boolean(hardware.data?.llama?.build || hardware.data?.embedding?.ready)),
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
  function Onboarding({ step, setStep, close, openModels, connected, root, locale, t }) {
    const backdrop = useRef(null), panel = useRef(null), light = useRef(null), body = useRef(null)
    const handlers = useRef({ close, setStep })
    handlers.current = { close, setStep }
    const { title, lead, cards, tip, zhTip, space, target } = TOUR[step - 1]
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
        const primary = node.querySelector('[data-ems-onboarding-action="engine"], [data-ems-onboarding-action="next"]')
        ;(primary || node).focus({ preventScroll:true })
      }
    }, [step])
    useLayoutEffect(() => {
      if (!target) return undefined
      const stage = root.current, overlay = backdrop.current, node = panel.current, ring = light.current
      const view = node.ownerDocument.defaultView
      let active = null, frame = null
      const observer = view.ResizeObserver ? new view.ResizeObserver(() => schedule()) : null
      const reset = () => {
        ring.hidden = true
        overlay.removeAttribute('data-spotlight')
        node.style.removeProperty('--ems-tour-x'); node.style.removeProperty('--ems-tour-y'); node.style.removeProperty('--ems-tour-h')
      }
      const measure = () => {
        const page = stage?.querySelector(`[data-space="${space}"][aria-hidden="false"]`)
        const anchor = page?.querySelector(`[data-tour="${target}"]`) || null
        if (anchor !== active) {
          active?.removeAttribute('data-tour-active')
          if (active) observer?.unobserve(active)
          active = anchor
          if (anchor) {
            observer?.observe(anchor)
            anchor.setAttribute('data-tour-active', '')
            const box = anchor.getBoundingClientRect()
            const scroll = anchor.closest('.ems-scroll')?.getBoundingClientRect()
            if (scroll && (box.top < scroll.top || box.bottom > scroll.bottom || box.top < 0 || box.bottom > view.innerHeight)) {
              anchor.scrollIntoView?.({ block:'nearest', inline:'nearest', behavior:'instant' })
            }
          }
        }
        if (!anchor) { reset(); return }
        const origin = overlay.getBoundingClientRect()
        const viewport = { left:Math.max(0, origin.left), top:Math.max(0, origin.top),
          right:Math.min(view.innerWidth, origin.right), bottom:Math.min(view.innerHeight, origin.bottom) }
        const box = anchor.getBoundingClientRect()
        const scroller = anchor.closest('.ems-scroll')?.getBoundingClientRect() || viewport
        const bounds = intersectTourRects(intersectTourRects(scroller, viewport), stage.getBoundingClientRect())
        const rect = intersectTourRects({ left:box.left - 4, right:box.right + 4, top:box.top - 4, bottom:box.bottom + 4 }, bounds)
        if (rect.right <= rect.left || rect.bottom <= rect.top) { reset(); return }
        const px = value => `${value}px`
        const bubble = node.getBoundingClientRect()
        const fullHeight = Math.max(bubble.height, node.scrollHeight + 2)
        const position = placeSpotlight(rect, viewport, { width:bubble.width, height:fullHeight })
        const cut = position.target
        if (cut.right <= cut.left || cut.bottom <= cut.top) { reset(); return }
        overlay.setAttribute('data-spotlight', '')
        node.style.setProperty('--ems-tour-x', px(position.x - origin.left))
        node.style.setProperty('--ems-tour-y', px(position.y - origin.top))
        if (position.maxHeight) node.style.setProperty('--ems-tour-h', px(position.maxHeight))
        else node.style.removeProperty('--ems-tour-h')
        Object.assign(ring.style, { left:px(cut.left - origin.left), top:px(cut.top - origin.top), width:px(cut.right - cut.left), height:px(cut.bottom - cut.top) })
        ring.hidden = false
      }
      function schedule() {
        if (frame === null) frame = view.requestAnimationFrame(() => { frame = null; measure() })
      }
      observer?.observe(node); if (stage) observer?.observe(stage)
      const mutations = new view.MutationObserver(schedule)
      const content = stage?.querySelector('main')
      if (content) mutations.observe(content, { subtree:true, childList:true, attributes:true, attributeFilter:['data-tour','aria-hidden','hidden'] })
      view.addEventListener('resize', schedule)
      view.addEventListener('scroll', schedule, true)
      stage?.addEventListener('animationend', schedule)
      measure()
      return () => {
        if (frame !== null) view.cancelAnimationFrame(frame)
        mutations.disconnect(); observer?.disconnect()
        active?.removeAttribute('data-tour-active')
        view.removeEventListener('resize', schedule)
        view.removeEventListener('scroll', schedule, true)
        stage?.removeEventListener('animationend', schedule)
        reset()
      }
    }, [step, target, space, root])
    const last = step === TOUR.length
    return h('div', { className:'ems-onboarding-backdrop', ref:backdrop, 'data-ems-onboarding-backdrop':'', 'data-tour-mode':target ? 'spotlight' : 'center',
       onClick:event => { if (event.target === event.currentTarget) close() } },
      h('div', { className:'ems-spotlight-ring', ref:light, 'aria-hidden':true, hidden:true, 'data-spotlight-for':target }),
      h('section', { ref:panel, className:'ems-card ems-onboarding-dialog', role:'dialog', 'aria-modal':true, 'aria-label':t('记忆后台使用指南'), tabIndex:-1 },
        h('header', null,
          h('div', { className:'ems-onboarding-top' },
            h('span', { className:'ems-mono ems-dim' }, `0${step} / 0${TOUR.length}`),
            h('div', { className:'ems-onboarding-dots', role:'group', 'aria-label':t('引导步骤') }, TOUR.map(({ title:label }, i) => {
              const n = i + 1
              return button(n, { key:n, 'data-ems-onboarding-step':String(n), 'aria-current':step === n ? 'step' : undefined,
                'aria-label':t('第 {step} 步：{title}').replace('{step}', n).replace('{title}', t(label)), onClick:() => setStep(n) })
            })),
            button('×', { 'aria-label':t('关闭'), 'data-ems-onboarding-action':'close', onClick:close })),
          h('h2', { 'aria-live':'polite', 'aria-atomic':true }, t(title))),
        h('div', { ref:body, className:'ems-onboarding-body', 'data-onboarding-step':step },
          lead ? h('p', null, t(lead)) : null,
          cards?.map(([label, description]) => h('div', { key:label, className:'ems-onboarding-item' }, h('strong', null, t(label)), dim(t(description)))),
          tip ? h('div', { className:'ems-onboarding-item' }, h('strong', null, t('试试这样点')), dim(locale === 'en' || !zhTip ? t(tip) : zhTip)) : null,
          target === 'graph-canvas' ? dim(t('星图暂未显示；连接服务或等图表载入后即可探索。'), { className:'ems-dim ems-spotlight-wait' }) : null),
        h('footer', { className:'ems-onboarding-actions' },
          last ? action('finish', '先自己逛逛', close) : action('skip', '跳过引导', close),
          h('div', null, action('prev', '上一步', () => move(-1), { disabled:step === 1 }),
            last ? action('engine', connected ? '立即打开模型配置' : '先连接记忆服务', openModels, { className:'ems-button strong' })
              : action('next', '下一步', () => move(1), { className:'ems-button strong' })))))
  }
  function ConsoleSpaces({ api, t:translate, language, host, mode, cycleTheme, health, offline, status, restart, restartPending, restartState, shutdown, shutdownPending, shutdownState, shutdownRequested = false, notify, renderControl, renderGraph, setupNeeded, configVersion, onboardingReady = false }) {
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
    const [confirmShutdown, setConfirmShutdown] = useState(false)
    const [localShutdownPending, setLocalShutdownPending] = useState(false)
    const [localShutdownState, setLocalShutdownState] = useState('')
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
    const healthLabel = shutdownRequested ? t('服务已停止') : offline ? t('daemon 不可达') : health ? `ok${health.schema == null ? '' : ` · schema ${health.schema}`}` : t('连接中…')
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
      setSpace('engine')
      setRequested({ id:'connection', title:t('服务连接') })
    }, [setupNeeded, stopping])
    useEffect(() => {
      if (!popped) return undefined
      const outside = event => { if (!popref.current?.contains(event.target)) setPopped(false) }
      const keys = event => { if (event.key === 'Escape') { setPopped(false); statusButton.current?.focus() } }
      document.addEventListener('pointerdown', outside)
      document.addEventListener('keydown', keys)
      return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', keys) }
    }, [popped])
    const choose = (key, animate = true) => {
      if (key !== space) {
        const view = projection.root.current?.ownerDocument.defaultView
        const reduced = view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        const order = ['archive', 'graph', 'engine']
        setTransition(!animate || reduced ? null : { from:space, to:key, direction:order.indexOf(key) > order.indexOf(space) ? 1 : -1 })
        setSpace(key)
      }
      if (key === 'graph') setGraphSeen(true)
      if (key !== 'engine') setRequested(null)
    }
    const goToTourStep = step => {
      const destination = TOUR[step - 1]?.space
      if (destination) choose(destination, false)
      if (destination === 'graph') setIntent({ tour:true, locale, seq:++serial.current })
      else setIntent(current => current?.tour ? null : current)
      if (destination === 'engine') setRequested({ id:null })
      setTourStep(step)
    }
    const configureFromGuide = () => {
      closeGuide()
      choose('engine', false)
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
          popped ? h('section', { className:'ems-health-pop', 'aria-label':t('服务状态') }, h('div', { className:'ems-kicker' }, 'SERVICE / STATUS'), h('code', null, health?.db || '—'), dim(`PID · ${health?.pid ?? '—'}`),
            lifecycleLabel ? dim(lifecycleLabel, { 'data-lifecycle':lifecycle.mode }) : null,
            h('div', { className:'ems-health-actions' },
              button(t('重启服务'), { onClick:() => { statusButton.current?.focus(); setPopped(false); setConfirmRestart(true) }, disabled:offline || !health?.instance_id || restartPending || stopping }),
              button(t('停止服务'), { className:'ems-button ems-pref-danger', onClick:() => { statusButton.current?.focus(); setPopped(false); setConfirmShutdown(true) }, disabled:offline || !health || restartPending || stopping }))) : null),
        h(Segments, { entries:[['archive',t('档案')],['graph',t('星图')],['engine',t('引擎')]], value:space, change:choose, label:'EVENTMEM', groupRef:navigation, controls:true }),
        h('div', { className:'ems-command-actions' },
          queuePending || queued ? button(t(queued ? '已在队列中' : '应用切换并排队重算'), { className:'ems-button strong ems-queue', disabled:queueBusy || queued || offline, onClick:queue }) : null,
          button(t('指南'), { 'data-ems-onboarding-open':'', onClick:openGuide }),
          button(h(React.Fragment, null, h('span', { 'aria-hidden':true }, mode === 'paper' ? '☀' : mode === 'obsidian' ? '☾' : '◐'), h('span', { className:'ems-theme-label' }, appearance)), { onClick:cycleTheme, title:appearance, 'aria-label':appearance }))),
      effectiveServiceState ? h('div', { className:'ems-restart', role:'status' }, effectiveServiceState) : null,
      confirmRestart ? h(Dialog, { title:t('重启服务'), center:true, eyebrow:'SERVICE / RESTART', closeLabel:t('关闭'), close:() => setConfirmRestart(false) }, dismiss => h(React.Fragment, null,
        h('p', null, t('重启 eventmem 服务？服务将短暂不可用，正在进行的任务会先结束。')),
        h('div', { className:'ems-dialog-actions' }, button(t('取消'), { onClick:() => dismiss() }),
          button(t('重启服务'), { className:'ems-button strong', onClick:() => dismiss(() => { setConfirmRestart(false); restart() }) })))) : null,
      confirmShutdown ? h(Dialog, { title:t('停止服务'), center:true, eyebrow:'SERVICE / SHUTDOWN', closeLabel:t('关闭'), close:() => setConfirmShutdown(false) }, dismiss => h(React.Fragment, null,
        h('p', null, t('停止 eventmem 服务？服务会先处理完正在进行的工作，然后退出，且不会自动重新启动。')),
        h('div', { className:'ems-dialog-actions' }, button(t('取消'), { onClick:() => dismiss() }),
          button(t('停止服务'), { className:'ems-button strong ems-pref-danger', disabled:stopping, onClick:() => dismiss(() => { setConfirmShutdown(false); runShutdown() }) })))) : null,
      tourStep ? h(Onboarding, { step:tourStep, setStep:goToTourStep, close:closeGuide, openModels:configureFromGuide, connected:onboardingReady, root:projection.root, locale, t }) : null,
      h('main', { className:'ems-stage' },
        space === 'archive' || transition?.from === 'archive' ? h('div', { ...pageProps('archive'), className:'ems-space-page' },
          h(Archive, { api, t, locale, version:health?.instance_id, jump, tourStep })) : null,
        graphSeen ? h('div', { ...pageProps('graph'), className:'ems-space-page ems-atlas' }, renderGraph(intent?.tour ? { ...intent, locale } : intent)) : null,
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

module.exports = { createSpaces, preferenceNotes, replacePreference, insertPreference, removePreference, kindShares, formatLifecycle, translations: EN }
