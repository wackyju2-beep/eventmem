import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isStateChanging } from '../antigravity/lib/middleware.mjs'
import { digest, runtime, tag, warn } from './runtime.mjs'
import { excerpt, isTrivial, schedule } from './extract.mjs'

const context = (hookEventName, text) => text?.trim()
  ? { hookSpecificOutput: { hookEventName, additionalContext: text } } : {}

// Codex has no dedicated Undo event. Check only the newly appended tail
// for a rollback marker. Normal operation does not require a transcript.
function cursor(path, previous = 0) {
  if (!path) return {}
  try {
    const size = statSync(path).size
    if (!previous || size === previous) return { size }
    if (size < previous) return { size, reset: true }
    const buf = Buffer.alloc(Math.min(size - previous, 65536))
    const fd = openSync(path, 'r')
    try { readSync(fd, buf, 0, buf.length, size - buf.length) } finally { closeSync(fd) }
    return { size, reset: /"type"\s*:\s*"thread_rolled_back"/.test(buf.toString()) }
  } catch { return {} }
}

async function preferences(rt) {
  try {
    const data = await rt.net.get('/api/mem/front/user', { timeoutMs: 1100, retry: 0 })
    return typeof data?.system_prompt === 'string' ? data.system_prompt : null
  } catch { return null }
}

function changed(prefs, state) {
  if (prefs == null || digest(prefs) === state.prefs) return ''
  state.prefs = digest(prefs)
  return prefs
}

function mutation(p) {
  const result = p.tool_response
  if (p.error || result?.isError || result?.error || result?.exit_code || result?.exitCode) return false
  if (typeof result === 'string' && /(?:exit code|exited with code|exit_code["']?:)\s*[1-9]/i.test(result)) return false
  const tool = p.tool_name === 'Bash' || p.tool_name === 'exec_command' ? 'bash' : p.tool_name
  return isStateChanging(tool, p.tool_input)
}

export async function handle(rt, p, enqueue = schedule) {
  const { store, cfg, net, t } = rt
  const id = p.session_id
  const event = p.hook_event_name
  const turn = p.turn_id
  if (!id || p.agent_id || p.agent_type || p.is_subagent) return {}

  if (event === 'SessionStart') {
    store.update(id, s => {
      s.resetPrefetch = true
      delete s.prefs
      if (p.source !== 'compact') {
        delete s.turnId
        delete s.question
        delete s.size
      }
    })
    store.prune()
    if (!cfg.prefetch) return {}
    const prefs = await preferences(rt)
    let text
    store.update(id, s => { text = changed(prefs, s) })
    return context(event, text)
  }
  if (event === 'PostCompact') {
    store.update(id, s => { s.resetPrefetch = true; delete s.prefs })
    return {}
  }
  if (!turn) return {}
  if (event === 'UserPromptSubmit') {
    const query = excerpt(p.prompt, 2000)
    if (!query) return {}
    let fresh = false
    const state = store.update(id, s => {
      if (s.turnId === turn) return
      const tx = cursor(p.transcript_path, s.size)
      if (tx.reset) { s.resetPrefetch = true; delete s.prefs }
      Object.assign(s, { size: tx.size, turnId: turn, wrote: false, reminded: false, done: false, interrupted: false })
      s.question = cfg.extract && !isTrivial(query) ? query : undefined
      fresh = true
    })
    if (!fresh || !cfg.prefetch) return {}
    const body = { query, session: tag(id), reset: state.resetPrefetch }
    if (Number.isInteger(cfg.budgetTokens)) body.budget_tokens = cfg.budgetTokens
    const [data, prefs] = await Promise.all([
      net.post('/api/mem/recall', body, { timeoutMs: cfg.recallTimeoutMs }).catch(() => null),
      preferences(rt),
    ])
    let text = ''
    store.update(id, s => {
      if (s.turnId !== turn) return
      if (data) s.resetPrefetch = false
      text = [changed(prefs, s), data?.project_context, data?.block, data?.hint]
        .filter(part => typeof part === 'string' && part.trim()).join('\n\n')
    })
    return context(event, text)
  }
  if (event === 'PostToolUse' && cfg.reminder && mutation(p)) {
    let remind = false
    store.update(id, s => {
      if (s.turnId === turn && !s.wrote && !s.reminded && !s.done) s.reminded = remind = true
    })
    if (remind) return context(event, t.reminder)
  }
  if (event === 'Interrupt' || event === 'Stop') {
    let job
    store.update(id, s => {
      if (s.turnId !== turn || s.done) return
      s.done = true
      s.interrupted = event === 'Interrupt'
      const answer = excerpt(p.last_assistant_message || '', 3000)
      if (cfg.extract && !s.interrupted && !p.stop_hook_active && !s.wrote && s.question && answer) {
        job = { id, turn, question: s.question, answer }
      }
      delete s.question
      s.size = cursor(p.transcript_path).size ?? s.size
    })
    if (job) await enqueue(rt, job)
  }
  return {}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let result = {}
  let rt
  try {
    if (!process.env.EVENTMEM_CODEX_INTERNAL) {
      let input = ''
      for await (const chunk of process.stdin.setEncoding('utf8')) input += chunk
      rt = runtime()
      result = await handle(rt, JSON.parse(input))
    }
  } catch (err) {
    if (rt) warn(rt.cfg, 'Hook skipped: ' + err.name)
  }
  console.log(JSON.stringify(result))
}
