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
