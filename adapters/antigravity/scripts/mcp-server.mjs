#!/usr/bin/env node
/**
 * eventmem / antigravity — zero-dependency MCP stdio JSON-RPC 2.0 server.
 *
 * Exposes:
 *  - 7 eager core tools (`evt_add`, `mem_recall`, `expand`, `mem_neighbors`,
 *    `proj_add`, `proj_list`, `evt_forget`)
 *  - `open_console` MCP App (`ui://eventmem/console.html`) with `global` and `aux_pane`
 *    entrypoints for the Antigravity App left-sidebar Plugins launcher & side pane
 *  - `daemon_api` app-only proxy tool (`visibility: ["app"]`) for the console iframe
 *
 * All logs go to the local log file; stdout carries strictly JSON-RPC frames.
 */

import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'

import { ADAPTER_VERSION } from '../lib/config.mjs'
import {
  buildConsoleHtml,
  CONSOLE_MIME,
  CONSOLE_TITLE,
  CONSOLE_URI,
  forwardConsoleApi,
} from '../lib/console.mjs'
import { createProvider } from '../lib/provider.mjs'
import { resolveSessionId } from '../lib/state.mjs'

const SUPPORTED_PROTOCOL = '2025-03-26'
const FALLBACK_SESSION = process.env.EVENTMEM_ANTIGRAVITY_SESSION || randomUUID()

const provider = createProvider()

const OPEN_CONSOLE_TOOL = {
  name: 'open_console',
  title: CONSOLE_TITLE,
  description: '打开 eventmem Daemon 记忆后台控制台（概览/归档/图谱/Dreaming/设置）。',
  inputSchema: { type: 'object', properties: {} },
  _meta: {
    ui: { resourceUri: CONSOLE_URI },
    'com.google.antigravity/ui': {
      entrypoints: [
        { type: 'global', title: CONSOLE_TITLE },
        { type: 'aux_pane', title: CONSOLE_TITLE, hideFloatingComposer: true },
      ],
    },
  },
}

const DAEMON_API_TOOL = {
  name: 'daemon_api',
  description: 'Internal app-only proxy for the eventmem Daemon Console MCP App.',
  inputSchema: {
    type: 'object',
    properties: {
      method: { type: 'string', enum: ['GET', 'POST'] },
      route: { type: 'string' },
      query: { type: 'string' },
      body: {},
    },
    required: ['method', 'route'],
  },
  _meta: {
    ui: { visibility: ['app'] },
  },
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n')
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function sendError(id, code, message, data) {
  const err = { code, message }
  if (data !== undefined) err.data = data
  send({ jsonrpc: '2.0', id, error: err })
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return
  const hasId = Object.prototype.hasOwnProperty.call(msg, 'id') && msg.id !== null && msg.id !== undefined
  const method = String(msg.method || '')
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {}

  // Notifications have no id and expect no reply.
  if (!hasId) return

  if (method === 'initialize') {
    const clientVersion = typeof params.protocolVersion === 'string' && params.protocolVersion.trim()
      ? params.protocolVersion.trim()
      : SUPPORTED_PROTOCOL
    sendResult(msg.id, {
      protocolVersion: clientVersion,
      capabilities: {
        tools: {},
        resources: {},
      },
      serverInfo: {
        name: 'eventmem-antigravity',
        version: ADAPTER_VERSION,
      },
    })
    return
  }

  if (method === 'ping') {
    sendResult(msg.id, {})
    return
  }

  if (method === 'resources/list') {
    sendResult(msg.id, {
      resources: [
        {
          uri: CONSOLE_URI,
          name: `eventmem ${CONSOLE_TITLE}`,
          description: 'eventmem Daemon Console (Overview, Archive, Graph, Dreaming, Settings)',
          mimeType: CONSOLE_MIME,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    })
    return
  }

  if (method === 'resources/read') {
    const uri = String(params.uri || '').trim()
    if (uri !== CONSOLE_URI) {
      sendError(msg.id, -32002, `Resource not found: ${uri}`)
      return
    }
    const html = await buildConsoleHtml(provider.net, provider.cfg)
    sendResult(msg.id, {
      contents: [
        {
          uri: CONSOLE_URI,
          mimeType: CONSOLE_MIME,
          text: html,
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    })
    return
  }

  if (method === 'tools/list') {
    const tools = provider.tools.list.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      _meta: { 'antigravity/alwaysLoad': true },
    }))
    tools.push(OPEN_CONSOLE_TOOL, DAEMON_API_TOOL)
    sendResult(msg.id, { tools })
    return
  }

  if (method === 'tools/call') {
    const toolName = String(params.name || '').trim()
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {}

    if (toolName === 'open_console') {
      const health = await provider.net.health({ timeoutMs: 2500 })
      const ok = Boolean(health)
      const summary = ok
        ? `eventmem 记忆后台已连接（${provider.cfg.baseUrl}，schema=${health.schema}）。`
        : `eventmem 记忆后台暂时不可达（${provider.cfg.baseUrl}）：${provider.net.lastHealthError || 'unavailable'}。`
      sendResult(msg.id, {
        content: [{ type: 'text', text: summary }],
        structuredContent: {
          ok,
          baseUrl: provider.cfg.baseUrl,
          health: health || null,
          error: ok ? '' : (provider.net.lastHealthError || 'unavailable'),
        },
        isError: false,
      })
      return
    }

    if (toolName === 'daemon_api') {
      const outcome = await forwardConsoleApi(provider.net, provider.cfg, args)
      sendResult(msg.id, {
        content: [{ type: 'text', text: JSON.stringify(outcome) }],
        structuredContent: outcome,
        isError: false,
      })
      return
    }

    const tool = provider.tools.byName.get(toolName)
    if (!tool) {
      sendError(msg.id, -32602, `Unknown tool: ${toolName}`)
      return
    }
    const sessionId = resolveSessionId(params) || resolveSessionId(args) || FALLBACK_SESSION
    const meta = params._meta && typeof params._meta === 'object' ? params._meta : {}
    const rootMeta = String(meta['antigravity.google/root_conversation_id'] || meta.rootConversationId || '').trim()
    const convMeta = String(meta['antigravity.google/conversation_id'] || meta.conversation_id || meta.conversationId || '').trim()
    const isSubagent = Boolean(rootMeta && convMeta && rootMeta !== convMeta)
    try {
      const outcome = await tool.execute(args, { sessionId, isSubagent, recallSessionId: isSubagent ? convMeta : sessionId })
      sendResult(msg.id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(outcome),
          },
        ],
        isError: false,
      })
    } catch (error) {
      const message = error && error.message ? error.message : String(error)
      provider.notify('warn', `MCP tool ${toolName} failed: ${message}`)
      sendResult(msg.id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ error: message }),
          },
        ],
        isError: true,
      })
    }
    return
  }

  sendError(msg.id, -32601, `Method not found: ${method}`)
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
const inFlight = new Set()

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try {
    msg = JSON.parse(trimmed)
  } catch (error) {
    provider.notify('warn', `MCP received invalid JSON: ${error?.message || error}`)
    sendError(null, -32700, 'Parse error')
    return
  }
  const task = Promise.resolve().then(() => handleRequest(msg)).catch((error) => {
    provider.notify('error', `MCP handler error: ${error?.message || error}`)
    if (msg && msg.id !== undefined && msg.id !== null) {
      sendError(msg.id, -32603, 'Internal error')
    }
  }).finally(() => {
    inFlight.delete(task)
  })
  inFlight.add(task)
})

rl.on('close', () => {
  // Let pending libuv async handles (e.g., fetch keep-alive sockets on Windows) finish
  // tearing down naturally instead of calling `process.exit(0)` mid-close.
  Promise.allSettled([...inFlight]).finally(() => {
    process.exitCode = 0
  })
})
