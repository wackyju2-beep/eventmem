#!/usr/bin/env node
/**
 * eventmem / antigravity — detached background worker for `Stop` turn-end extraction.
 *
 * Reads the serialized job file written by `provider.handleStop()`, runs one extraction
 * pass against the configured auxiliary LLM, removes the temporary job file, and exits 0.
 */

import { readFileSync, unlinkSync } from 'node:fs'

import { createProvider } from '../lib/provider.mjs'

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
  const provider = createProvider(parsed.overrides || {})
  await provider.runTurnEndExtraction(parsed.job)
}

main().catch(() => {
  process.exit(0)
})
