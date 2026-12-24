/**
 * eventmem / antigravity — local notification logger.
 *
 * Writes structured one-line notices to `<stateDir>/eventmem.log` so failures stay
 * observable without polluting MCP stdout, hook protojson stdout, or the user turn.
 * Never throws.
 */

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * @param {{file?: string, debug?: boolean, stderr?: boolean}} [options]
 * @returns {(level: 'debug'|'info'|'warn'|'error', message: string) => void}
 */
export function createNotifier(options = {}) {
  const file = String(options.file || '').trim()
  const debugEnabled = Boolean(options.debug)
  const useStderr = Boolean(options.stderr)

  return (level, message) => {
    const lvl = String(level || 'info').toLowerCase()
    if (lvl === 'debug' && !debugEnabled) return
    const text = String(message ?? '').replace(/\s+/g, ' ').trim()
    if (!text) return
    const line = `${new Date().toISOString()} [${lvl}] ${text}\n`
    if (file) {
      try {
        mkdirSync(dirname(file), { recursive: true })
        appendFileSync(file, line, 'utf8')
      } catch {
        // Logging must never break a turn.
      }
    }
    if (useStderr && (lvl === 'warn' || lvl === 'error' || debugEnabled)) {
      try {
        process.stderr.write(`[eventmem] ${lvl}: ${text}\n`)
      } catch {
        // Ignore broken stderr pipe.
      }
    }
  }
}
