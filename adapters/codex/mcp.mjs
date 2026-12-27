// Newline-delimited JSON-RPC over stdio. Session identity comes from the host,
// never from model arguments, cwd, or a shared "last active thread".
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runtime } from './runtime.mjs'
import { ACTIONS, manage } from './manage.mjs'
import {
  CONSOLE_MIME, CONSOLE_TITLE, CONSOLE_URI, buildConsoleHtml, forwardConsoleApi,
} from '../antigravity/lib/console.mjs'

const VERSION = '1.1.0'
const object = properties => ({ type: 'object', properties, additionalProperties: false })
// The global entrypoint opens the full application without a model turn.
// The separate desktop registration only exports the UI and its private bridge.
const resource = {
  uri: CONSOLE_URI, name: CONSOLE_TITLE, mimeType: CONSOLE_MIME,
  _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } } },
}
// Global navigation uses the MCP tool icon, independently of the plugin logo.
// The desktop sidebar applies its own theme tint to a black glyph.
const icon = readFileSync(new URL('./assets/memory.svg', import.meta.url), 'utf8')
  .replace('currentColor', '#000')
const iconSrc = 'data:image/svg+xml;base64,' + Buffer.from(icon).toString('base64')
const consoleTools = [
  {
    name: 'open_console', title: CONSOLE_TITLE,
    icons: [{ src: iconSrc, mimeType: 'image/svg+xml', sizes: ['any'] }],
    description: '在应用内显示完整记忆后台，包含档案、星图、梦境和设置。',
    inputSchema: object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: CONSOLE_URI },
      'openai/ui': { entrypoints: [{ type: 'global' }, { type: 'thread' }] },
    },
  },
  {
    name: 'daemon_api', description: 'Internal eventmem console transport.',
    inputSchema: {
      ...object({ method: { type: 'string', enum: ['GET', 'POST'] }, route: { type: 'string' },
        query: { type: 'string' }, body: {} }),
      required: ['method', 'route'],
    },
    _meta: { ui: { visibility: ['app'] } },
  },
]
const extras = [
  {
    name: 'proj_switch',
    description: '查询当前会话项目。传已有活跃项目名切换，传 null 或 unfiled 解除绑定。不会新建项目。',
    inputSchema: object({ project: { type: ['string', 'null'] } }),
  },
  {
    name: 'daemon_control',
    description: '探活或查看状态。仅用户明确要求时启停本机共享 eventmem-worker.service，停止或重启需要 confirm=true。',
    inputSchema: { ...object({ action: { type: 'string', enum: ACTIONS }, confirm: { type: 'boolean' } }), required: ['action'] },
  },
]

export function identity(meta = {}) {
  const m = meta['x-codex-turn-metadata'] || {}
  const thread = m.thread_id || meta.threadId
  const sessionId = m.session_id || meta.sessionId || thread
  const isSubagent = !!(m.agent_id || m.thread_source === 'subagent' || (thread && thread !== sessionId))
  return { sessionId, turnId: m.turn_id, isSubagent, recallSessionId: thread || sessionId }
}

export function server(rt, sidebar = false) {
  const tools = sidebar ? consoleTools : [...rt.tools().list, ...extras, ...consoleTools]
  const uiCfg = { ...rt.cfg, adapterVersion: VERSION, configFile: join(rt.cfg.stateDir, 'config.json') }
  async function call({ name, arguments: args = {}, _meta }) {
    const ctx = identity(_meta || {})
    // A long-lived connection may outlive the daemon or its SSH tunnel.
    rt.net.lastHealth = null
    if (name === 'open_console') return { title: CONSOLE_TITLE }
    if (name === 'daemon_api') {
      // Codex CLI can enumerate app-only tools. Model calls have a turn ID,
      // unlike the desktop resource's direct tools/call requests.
      if (ctx.turnId) throw new Error('daemon_api is only available to the memory console')
      const response = await forwardConsoleApi(rt.net, uiCfg, args)
      if (args.route === 'setup/save' && response.ok) Object.assign(rt.cfg, response.body.config)
      return response
    }
    if (name === 'daemon_control') {
      if (['stop', 'restart'].includes(args.action) && args.confirm !== true) throw new Error('Confirm the shared service change first')
      if (ctx.isSubagent && !['status', 'health'].includes(args.action)) throw new Error('Only the main thread can control services')
      return manage(rt, args.action)
    }
    if (!ctx.sessionId && !['expand', 'mem_neighbors', 'proj_list'].includes(name)) {
      throw new Error('Missing Codex session metadata')
    }
    if (name === 'proj_switch') return rt.switchProject(ctx, args)
    return rt.tools(ctx).execute(name, args)
  }
  return async function respond(msg) {
    if (!msg || !Object.hasOwn(msg, 'id')) return
    const reply = { jsonrpc: '2.0', id: msg.id }
    const params = msg.params || {}
    const error = (code, message) => ({ ...reply, error: { code, message } })
    switch (msg.method) {
      case 'initialize': {
        const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
        reply.result = {
          protocolVersion: versions.includes(params.protocolVersion) ? params.protocolVersion : versions[0],
          serverInfo: { name: 'eventmem-codex', title: CONSOLE_TITLE, version: VERSION },
          capabilities: { tools: {}, resources: {} },
        }
        break
      }
      case 'ping': reply.result = {}; break
      case 'resources/list': reply.result = { resources: [resource] }; break
      case 'resources/templates/list': reply.result = { resourceTemplates: [] }; break
      case 'resources/read': {
        if (params.uri !== CONSOLE_URI) return error(-32002, 'Resource not found')
        const text = await buildConsoleHtml(rt.net, uiCfg)
        reply.result = { contents: [{ uri: CONSOLE_URI, mimeType: CONSOLE_MIME, text, _meta: resource._meta }] }
        break
      }
      case 'tools/list': reply.result = { tools }; break
      case 'tools/call': {
        if (!tools.some(tool => tool.name === params.name)) return error(-32602, 'Unknown tool')
        let result
        try { result = await call(params) }
        catch (err) { result = { error: err.message } }
        // Graphs and archives can be large. Keep them out of chat text.
        if (params.name === 'daemon_api' && !result.error) {
          reply.result = { content: [], structuredContent: result }
        } else {
          reply.result = { content: [{ type: 'text', text: JSON.stringify(result) }], isError: !!result.error }
        }
        break
      }
      default: return error(-32601, 'Method not found')
    }
    return reply
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const respond = server(runtime(), process.argv.includes('--sidebar'))
  async function send(request) {
    try {
      const reply = await respond(request)
      if (reply) console.log(JSON.stringify(reply))
    } catch {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32603, message: 'Internal error' } }))
    }
  }
  // Keep memory batches ordered while allowing concurrent UI reads.
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let request
    try { request = JSON.parse(line) }
    catch {
      console.log(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }))
      continue
    }
    const pending = send(request)
    if (request?.method !== 'tools/call' || request.params?.name !== 'daemon_api') await pending
  }
}
