/**
 * eventmem / antigravity — the "you just changed state, record it" middleware.
 *
 * Written against Antigravity's native tool names (`write_file`, `edit_file`,
 * `run_command`) plus common shell/file aliases. In `PostToolUse`:
 * - When `payload.result` is a string (App v2.38+ / CLI v1.5.22+), append the reminder
 *   via `overwriteResult` so it arrives directly inside the tool result.
 * - When `payload.result` is absent (older hosts), never emit `overwriteResult` (which
 *   would wipe the real tool output); instead set `pendingReminder = true` so the next
 *   `PreInvocation` injects it once.
 */

import { TOOL_NAMES } from './tools.mjs'
import { isSubagentPayload, resolveSessionId } from './state.mjs'

const OWN_TOOLS = new Set(TOOL_NAMES)

const MUTATION_TOOLS = new Set([
  'write_file', 'edit_file', 'multi_edit', 'apply_patch', 'delete_file', 'move_file',
  'write_to_file', 'replace_file_content', 'multi_replace_file_content',
  'write', 'edit', 'notebook_edit', 'create_file', 'str_replace_editor',
])

const SHELL_TOOLS = new Set(['run_command', 'bash', 'shell', 'pwsh', 'powershell'])

const MUTATING_COMMAND = new RegExp([
  // filesystem
  '\\b(rm|rmdir|del|erase|mv|move|cp|copy|mkdir|touch|chmod|chown|ln|tee|truncate|dd)\\b',
  '\\bsed\\s+-i', '\\bperl\\s+-pi',
  // redirects / in-place writes (avoid matching 2>&1 or =>)
  '(^|[^>&=])>{1,2}\\s*[^&\\s]', '\\|\\s*tee\\b',
  // version control and package managers
  '\\bgit\\s+(commit|add|push|reset|checkout|switch|merge|rebase|stash|tag|clean|rm|mv)\\b',
  '\\b(npm|pnpm|yarn)\\s+(i|install|add|remove|uninstall|update|up)\\b',
  '\\bpip3?\\s+install\\b', '\\bapt(-get)?\\s+(install|remove|purge)\\b',
  // services and containers
  '\\bsystemctl\\s+(start|stop|restart|reload|enable|disable)\\b',
  '\\bdocker\\s+(run|build|rm|stop|start|restart|push)\\b',
  '\\bkubectl\\s+(apply|delete|create|patch|scale)\\b',
  // Windows
  '\\b(Remove-Item|New-Item|Set-Content|Add-Content|Out-File|Set-ItemProperty|Start-Process|Stop-Process|Move-Item|Copy-Item|Rename-Item)\\b',
  '\\bsc(\\.exe)?\\s+(create|delete|config|start|stop)\\b', '\\breg(\\.exe)?\\s+add\\b',
  '\\b(shutdown|reboot)\\b',
].join('|'), 'i')

function commandOf(args) {
  if (!args || typeof args !== 'object') return ''
  for (const key of ['CommandLine', 'command', 'cmd', 'script', 'code']) {
    if (typeof args[key] === 'string') return args[key]
  }
  return ''
}

function isOwnTool(name, args) {
  const tool = String(name || '').trim()
  if (OWN_TOOLS.has(tool)) return true
  if (/^mcp_.*eventmem.*_(evt_add|mem_recall|expand|mem_neighbors|proj_add|proj_list|evt_forget|front_update)$/.test(tool)) {
    return true
  }
  if (tool === 'call_mcp_tool' && args && typeof args === 'object') {
    const inner = String(args.ToolName || args.toolName || '').trim()
    if (OWN_TOOLS.has(inner)) return true
  }
  return false
}

/**
 * @param {string} name tool name
 * @param {unknown} args tool arguments
 * @returns {boolean} whether a successful call likely changed durable state
 */
export function isStateChanging(name, args) {
  const tool = String(name || '').trim()
  if (!tool || isOwnTool(tool, args)) return false
  if (MUTATION_TOOLS.has(tool)) return true
  if (SHELL_TOOLS.has(tool)) {
    const raw = commandOf(args)
    if (!raw) return false
    // Strip benign null-device and fd-dup redirects (e.g. `2>/dev/null`, `2>&1`) so
    // read-only shell commands do not falsely trigger the write reminder.
    const scrubbed = raw
      .replace(/\b\d*>>?\s*\/dev\/null\b/g, ' ')
      .replace(/\b\d*>&\d+\b/g, ' ')
    return MUTATING_COMMAND.test(scrubbed)
  }
  return false
}

/**
 * Handle one Antigravity `PostToolUse` hook payload.
 * Never throws; returns `{}` when nothing should be modified.
 * @param {Record<string, any>} payload
 * @param {{cfg: any, store: any, t: any}} deps
 * @returns {Record<string, any>}
 */
export function handlePostToolUse(payload, { cfg, store, t }) {
  try {
    if (!cfg.reminder) return {}
    if (!payload || typeof payload !== 'object') return {}
    if (isSubagentPayload(payload)) return {}
    if (payload.error) return {}

    const toolCall = payload.toolCall && typeof payload.toolCall === 'object' ? payload.toolCall : {}
    const toolName = String(toolCall.name || '').trim()
    const toolArgs = toolCall.args
    if (!isStateChanging(toolName, toolArgs)) return {}

    const rawSession = resolveSessionId(payload)
    if (!rawSession) return {}
    const state = store.get(rawSession)
    if (state.wrote) return {}

    if (typeof payload.result === 'string') {
      const updated = payload.result ? `${payload.result}\n\n${t.reminder}` : t.reminder
      return { overwriteResult: updated }
    }

    // Older hosts do not send `result` in PostToolUse stdin: avoid wiping real output.
    store.update(rawSession, (s) => { s.pendingReminder = true })
    return {}
  } catch {
    return {}
  }
}
