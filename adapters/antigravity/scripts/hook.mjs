#!/usr/bin/env node
/**
 * eventmem / antigravity — single CLI entrypoint for `hooks.json`.
 *
 * Routes `SessionStart`, `PreInvocation`, `PostToolUse`, and `Stop` from stdin JSON.
 * Always emits strict protojson-compatible JSON to stdout and exits 0 so hook errors
 * can never break a user turn.
 */

import { createProvider } from '../lib/provider.mjs'

function emit(obj) {
  process.stdout.write(JSON.stringify(obj && typeof obj === 'object' ? obj : {}) + '\n')
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks).toString('utf8').trim()
}

async function main() {
  // Short-circuit recursive hooks fired inside `agy -p` auxiliary extraction calls.
  if (process.env.EVENTMEM_ANTIGRAVITY_INTERNAL === '1') {
    emit({})
    return
  }

  const raw = await readStdin()
  if (!raw) {
    emit({})
    return
  }

  let payload
  try {
    payload = JSON.parse(raw)
  } catch {
    emit({})
    return
  }

  const eventName = String(payload && payload.hookEventName || '').trim()
  if (!eventName) {
    emit({})
    return
  }

  const provider = createProvider()
  let result = {}
  if (eventName === 'SessionStart') {
    result = await provider.handleSessionStart(payload)
  } else if (eventName === 'PreInvocation') {
    result = await provider.handlePreInvocation(payload)
  } else if (eventName === 'PostToolUse') {
    result = provider.handlePostToolUse(payload)
  } else if (eventName === 'Stop') {
    result = await provider.handleStop(payload)
  }
  emit(result)
}

main().catch(() => {
  try { emit({}) } catch { /* ignore */ }
  process.exit(0)
})
