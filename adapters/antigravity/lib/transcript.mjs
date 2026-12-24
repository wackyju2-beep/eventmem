/**
 * eventmem / antigravity — transcript reader for compaction/rewind detection and turn extraction.
 *
 * Reads Antigravity's JSONL transcript (`transcript.jsonl`) and, when a final reply is
 * truncated there (`truncated_fields` includes `"content"`), falls back to the matching
 * entry in sibling `transcript_full.jsonl`.
 */

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { squash } from './extract.mjs'

const COMPACTION_RE = /compact|checkpoint|summary/i

function parseStepIndex(entry) {
  const n = Number(entry && entry.step_index)
  return Number.isInteger(n) && n >= 0 ? n : -1
}

function readJsonl(filePath) {
  if (!filePath || !existsSync(filePath)) return []
  let raw
  try {
    raw = readFileSync(filePath, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object') out.push(parsed)
    } catch {
      // Skip malformed partial lines written concurrently.
    }
  }
  return out
}

function readFullEntryContent(transcriptPath, stepIndex) {
  if (!transcriptPath || stepIndex < 0) return null
  const fullPath = join(dirname(transcriptPath), 'transcript_full.jsonl')
  if (fullPath === transcriptPath || !existsSync(fullPath)) return null
  for (const entry of readJsonl(fullPath)) {
    if (parseStepIndex(entry) === stepIndex && typeof entry.content === 'string') {
      return entry.content
    }
  }
  return null
}

/**
 * Strip Antigravity XML wrappers (`<USER_REQUEST>`, `<ADDITIONAL_METADATA>`, etc.)
 * so recall and extraction operate on what the user actually asked.
 * @param {unknown} raw
 * @returns {string}
 */
export function unwrapUserRequest(raw) {
  const text = String(raw ?? '')
  if (!text) return ''
  const match = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/)
  if (match) return match[1].trim()
  return text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/g, '')
    .trim()
}

/**
 * Inspect transcript metadata for rewind and compaction detection.
 * @param {string} transcriptPath
 * @returns {{maxStepIndex: number, compactionCount: number, lastCompactionStep: number}}
 */
export function inspectTranscript(transcriptPath) {
  const entries = readJsonl(transcriptPath)
  let maxStepIndex = -1
  let compactionCount = 0
  let lastCompactionStep = -1
  for (const entry of entries) {
    const idx = parseStepIndex(entry)
    if (idx > maxStepIndex) maxStepIndex = idx
    const type = String(entry.type || '')
    if (COMPACTION_RE.test(type)) {
      compactionCount += 1
      if (idx > lastCompactionStep) lastCompactionStep = idx
    }
  }
  return { maxStepIndex, compactionCount, lastCompactionStep }
}

/**
 * Extract the most recent `(question, answer)` turn from `transcript.jsonl`.
 * Ignores model `thinking` blocks; keeps only visible `content`.
 * @param {string} transcriptPath
 * @param {string} [fallbackUserInput]
 * @returns {{userStepIndex: number, question: string, answer: string}}
 */
export function extractLastTurn(transcriptPath, fallbackUserInput = '') {
  const entries = readJsonl(transcriptPath)
  let lastUserPos = -1
  let userStepIndex = -1
  let rawQuestion = ''

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]
    if (String(entry.type || '') === 'USER_INPUT') {
      lastUserPos = i
      userStepIndex = parseStepIndex(entry)
      rawQuestion = typeof entry.content === 'string' ? entry.content : ''
      break
    }
  }

  const question = squash(unwrapUserRequest(rawQuestion || fallbackUserInput), 2000)
  const answerParts = []
  const start = lastUserPos >= 0 ? lastUserPos + 1 : 0
  let fullContentMap = null
  for (let i = start; i < entries.length; i += 1) {
    const entry = entries[i]
    if (String(entry.type || '') !== 'PLANNER_RESPONSE') continue
    let content = typeof entry.content === 'string' ? entry.content : ''
    const truncated = Array.isArray(entry.truncated_fields) && entry.truncated_fields.includes('content')
    if (truncated) {
      if (fullContentMap === null) {
        fullContentMap = new Map()
        const fullPath = join(dirname(transcriptPath), 'transcript_full.jsonl')
        if (fullPath !== transcriptPath && existsSync(fullPath)) {
          for (const fullEntry of readJsonl(fullPath)) {
            if (String(fullEntry.type || '') !== 'PLANNER_RESPONSE') continue
            const fullIdx = parseStepIndex(fullEntry)
            if (fullIdx >= 0 && typeof fullEntry.content === 'string') {
              fullContentMap.set(fullIdx, fullEntry.content)
            }
          }
        }
      }
      const entryIdx = parseStepIndex(entry)
      const full = entryIdx >= 0 ? fullContentMap.get(entryIdx) : undefined
      if (typeof full === 'string') content = full
    }
    if (content && content.trim()) answerParts.push(content.trim())
  }
  return {
    userStepIndex,
    question,
    answer: squash(answerParts.join('\n'), 3000),
  }
}
