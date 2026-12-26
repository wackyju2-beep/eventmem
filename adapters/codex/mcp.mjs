// Newline-delimited JSON-RPC over stdio. Session identity comes from the host,
// never from model arguments, cwd, or a shared "last active thread".
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runtime } from './runtime.mjs'
import { ACTIONS, consoleLink, manage } from './manage.mjs'

const object = properties => ({ type: 'object', properties, additionalProperties: false })
const extras = [
  {
    name: 'proj_switch',
    description: '查询当前会话项目。传已有活跃项目名切换，传 null 或 unfiled 解除绑定。不会新建项目。',
    inputSchema: object({ project: { type: ['string', 'null'] } }),
  },
  {
    name: 'open_console', title: '记忆后台',
    description: '返回 eventmem 记忆后台链接。用户要打开时传 launch=true，在本机浏览器打开原版控制台。',
    inputSchema: object({ launch: { type: 'boolean' } }),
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

export function server(rt) {
  const tools = [...rt.tools().list, ...extras]
  async function call({ name, arguments: args = {}, _meta }) {
    const ctx = identity(_meta)
    // A long-lived connection may outlive the daemon or its SSH tunnel.
    rt.net.lastHealth = null
    if (name === 'open_console') return consoleLink(rt, args.launch === true)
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
          serverInfo: { name: 'eventmem-codex', version: '1.0.0' }, capabilities: { tools: {} },
        }
        break
      }
      case 'ping': reply.result = {}; break
      case 'tools/list': reply.result = { tools }; break
      case 'tools/call': {
        if (!tools.some(tool => tool.name === params.name)) return error(-32602, 'Unknown tool')
        let result
        try { result = await call(params) }
        catch (err) { result = { error: err.message } }
        const text = result.url ? '[记忆后台](' + result.url + ')\n' + JSON.stringify(result) : JSON.stringify(result)
        reply.result = { content: [{ type: 'text', text }], isError: !!result.error }
        break
      }
      default: return error(-32601, 'Method not found')
    }
    return reply
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const respond = server(runtime())
  // Serialize mutating requests so a concurrent switch cannot split one batch.
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    let request
    try {
      request = JSON.parse(line)
      const reply = await respond(request)
      if (reply) console.log(JSON.stringify(reply))
    } catch {
      const error = request ? { code: -32603, message: 'Internal error' } : { code: -32700, message: 'Parse error' }
      console.log(JSON.stringify({ jsonrpc: '2.0', id: request?.id ?? null, error }))
    }
  }
}
