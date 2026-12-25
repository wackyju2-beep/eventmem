#!/usr/bin/env node
/**
 * eventmem / antigravity — detached background worker for `Stop` turn-end extraction.
 *
 * Reads the serialized job file written by `provider.handleStop()`, runs one extraction
 * pass against the configured auxiliary LLM, removes the temporary job file, and exits 0.
 */

import { readFileSync, unlinkSync } from 'node:fs'

import { createProvider } from '../lib/provider.mjs'

const HARD_TIMEOUT_MS = Number(process.env.EVENTMEM_EXTRACT_WORKER_TIMEOUT_MS) > 0
  ? Number(process.env.EVENTMEM_EXTRACT_WORKER_TIMEOUT_MS)
  : 90_000

async function main() {
  const jobFile = process.argv[2]
  if (!jobFile) return
  let parsed
  try {
    parsed = JSON.parse(readFileSync(jobFile, 'utf8'))
  } catch {
    return
  } finally {
    try { unlinkSync(jobFile) } catch { /* best-effort cleanup */ }
  }
  if (!parsed || typeof parsed !== 'object' || !parsed.job) return
  const timer = setTimeout(() => {
    process.exit(124)
  }, HARD_TIMEOUT_MS)
  if (typeof timer.unref === 'function') timer.unref()
  try {
    let envOverrides = null
    if (process.env.EVENTMEM_EXTRACT_OVERRIDES) {
      try { envOverrides = JSON.parse(process.env.EVENTMEM_EXTRACT_OVERRIDES) } catch { envOverrides = null }
    }
    const provider = createProvider(envOverrides || parsed.overrides || {})
    await provider.runTurnEndExtraction(parsed.job)
  } finally {
    clearTimeout(timer)
  }
}

main().catch(() => {
  process.exit(0)
})
