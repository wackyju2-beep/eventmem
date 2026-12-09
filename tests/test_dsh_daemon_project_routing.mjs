// End-to-end boundary integration tests: real staged DSH adapter (`runExtraction`)
// talking over HTTP to an actual isolated staged Python eventmem daemon (`Daemon` +
// `make_server` + real SQLite Store + real FrontMemory + deterministic fake encoder).
// Only the auxiliary LLM (`ctx.llm.stream`) and DSH Cordis host (`ctx`) are mocked.
//
// Run: node tests/test_dsh_daemon_project_routing.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { apply } from '../adapters/dsh/index.js'
import { strings } from '../adapters/dsh/lib/text.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const PYTHON_BIN = process.env.PYTHON || (process.platform === 'win32' ? 'py' : 'python3')
const PYTHON_ARGS = !process.env.PYTHON && process.platform === 'win32' ? ['-3.12'] : []

let passed = 0
let failed = 0
async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('PASS ' + name)
  } catch (error) {
    failed += 1
    console.error('FAIL ' + name)
    console.error(error && error.stack ? error.stack : error)
  }
}

const DAEMON_HARNESS_PY = `
from __future__ import annotations

from dataclasses import replace
import json
import math
import os
from pathlib import Path
import sqlite3
import sys
import threading

tmp_dir = sys.argv[1]
repo_root = sys.argv[2]
core_dir = os.path.join(repo_root, "core")
if core_dir not in sys.path:
    sys.path.insert(0, core_dir)

import eventmem_core.daemon as daemon_mod
from eventmem_core.settings import CoreSettings, DecisionPolicy, EdgePolicy, apply as apply_settings


class DeterministicTopicEncoder:
    """Deterministic 4-D topic encoder so rank_projects exercises real vector + centroid + summary paths."""

    dim = 4

    def available(self) -> bool:
        return True

    def load(self) -> None:
        return None

    def encode(self, text: str, is_query: bool = False):
        lower = (text or "").lower()
        # Topic 0: storage / sqlite / wal / alpha-backend
        s0 = sum(1.0 for kw in ("sqlite", "wal", "checkpoint", "storage", "alpha-backend") if kw in lower)
        # Topic 1: frontend / react / canvas / beta-frontend
        s1 = sum(1.0 for kw in ("react", "canvas", "zoom", "frontend", "beta-frontend") if kw in lower)
        # Topic 2: infra / nginx / systemd / gamma-infra
        s2 = sum(1.0 for kw in ("nginx", "systemd", "proxy", "infra", "gamma-infra") if kw in lower)
        # Topic 3: fallback / misc
        s3 = 0.25 if (s0 == 0.0 and s1 == 0.0 and s2 == 0.0) else 0.05
        vec = [s0, s1, s2, s3]
        norm = math.sqrt(sum(x * x for x in vec)) or 1.0
        return [x / norm for x in vec]


def seed_daemon(mem) -> None:
    projects = [
        ("alpha-backend", "SQLite WAL mode and storage engine", "enabled SQLite WAL checkpointing"),
        ("beta-frontend", "React graph canvas rendering", "fixed canvas zoom math"),
        ("gamma-infra", "nginx reverse proxy and systemd service", "configured nginx upstream"),
        ("delta-docs", "API reference documentation", "wrote openapi schema docs"),
        ("epsilon-mobile", "iOS and Android client sync", "added offline mobile queue"),
        ("zeta-billing", "Stripe invoice webhook pipeline", "verified webhook signature"),
        ("eta-cli", "Terminal CLI wrapper", "parsed subcommand flags"),
        ("old-archived", "Legacy SQLite WAL storage engine", "migrated legacy SQLite WAL database"),
    ]
    for name, summary, event_text in projects:
        mem.add_project(name)
        mem.front.write_summary(name, summary)
        mem.add_event("结果", event_text, project=name, session="seed-session", agent="seed")
    mem.store.archive_project("old-archived")


def main() -> int:
    db_path = os.path.join(tmp_dir, "events.db")
    front_root = os.path.join(tmp_dir, "front")
    models_dir = os.path.join(tmp_dir, "models")
    report_path = os.path.join(tmp_dir, "report.json")
    os.makedirs(front_root, exist_ok=True)
    os.makedirs(models_dir, exist_ok=True)

    settings = apply_settings(
        replace(
            CoreSettings(
                db_path=db_path,
                models_root=models_dir,
                front_memory_root=front_root,
                language="en",
            ),
            decision=replace(DecisionPolicy(), url="", packs_dir="", backends=()),
            edges=replace(EdgePolicy(), schedule="off"),
        ),
        {"recall": {"project_centroid_recent": 2}},
    )

    daemon = daemon_mod.Daemon(settings)
    mem = daemon.mem()
    mem._encoder = DeterministicTopicEncoder()
    seed_daemon(mem)

    recorded_requests = []
    rec_lock = threading.Lock()
    orig_route = daemon.route

    def spy_route(method, parts, body, *, authorized=True):
        status, payload = orig_route(method, parts, body, authorized=authorized)
        with rec_lock:
            recorded_requests.append({
                "method": method,
                "path": "/" + "/".join(parts),
                "body": body,
                "status": status,
            })
        return status, payload

    daemon.route = spy_route

    server = daemon_mod.make_server(daemon, "127.0.0.1", 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        ready = {"port": int(server.server_address[1]), "db_path": db_path, "front_root": front_root}
        sys.stdout.write("READY " + json.dumps(ready) + "\\n")
        sys.stdout.flush()
        # Keep running until test harness closes stdin.
        sys.stdin.read()
    finally:
        daemon._stop.set()
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)
        daemon.close_mem()

    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    try:
        events = [
            dict(row)
            for row in conn.execute(
                """
                SELECT e.id, e.kind, e.text, e.session, e.agent, p.name AS project
                FROM events e
                LEFT JOIN projects p ON p.id = e.project_id
                ORDER BY e.id ASC
                """
            ).fetchall()
        ]
        session_projects = [
            dict(row)
            for row in conn.execute(
                """
                SELECT sp.session_id, p.name AS project
                FROM session_project sp
                LEFT JOIN projects p ON p.id = sp.project_id
                ORDER BY sp.session_id ASC
                """
            ).fetchall()
        ]
    finally:
        conn.close()

    report = {
        "requests": recorded_requests,
        "events": events,
        "session_projects": session_projects,
    }
    Path(report_path).write_text(json.dumps(report, ensure_ascii=False), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
`

async function withRealDaemon(fn) {
  const tmpDir = mkdtempSync(join(tmpdir(), 'eventmem-dsh-daemon-'))
  const harnessPath = join(tmpDir, 'daemon_harness.py')
  const reportPath = join(tmpDir, 'report.json')
  writeFileSync(harnessPath, DAEMON_HARNESS_PY, 'utf8')

  const child = spawn(PYTHON_BIN, [...PYTHON_ARGS, harnessPath, tmpDir, REPO_ROOT], {
    cwd: tmpDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      PATH: process.env.PATH || '',
      ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
      ...(process.env.WINDIR ? { WINDIR: process.env.WINDIR } : {}),
      TEMP: tmpDir,
      TMP: tmpDir,
      HOME: tmpDir,
      USERPROFILE: tmpDir,
      HERMES_HOME: tmpDir,
      EVENTMEM_MODELS_ROOT: join(tmpDir, 'models'),
      EVENTMEM_LANG: 'en',
      PYTHONUNBUFFERED: '1',
      PYTHONDONTWRITEBYTECODE: '1',
    },
  })

  let stderr = ''
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk) => { stderr += chunk })

  const exitPromise = new Promise((resolveExit, rejectExit) => {
    child.on('error', rejectExit)
    child.on('close', (code, signal) => resolveExit({ code, signal }))
  })

  let stopped = false
  const stopAndInspect = async () => {
    if (!stopped) {
      stopped = true
      child.stdin.end()
      const { code, signal } = await exitPromise
      assert.equal(code, 0, `daemon exited with code=${code} signal=${signal}\nstderr:\n${stderr}`)
    }
    return JSON.parse(readFileSync(reportPath, 'utf8'))
  }

  try {
    const ready = await new Promise((resolveReady, rejectReady) => {
      let buffer = ''
      const timer = setTimeout(() => {
        rejectReady(new Error(`timed out waiting for Python daemon READY\nstderr:\n${stderr}`))
      }, 10000)

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        buffer += chunk
        const idx = buffer.indexOf('\n')
        if (idx === -1) return
        const line = buffer.slice(0, idx).trim()
        if (!line.startsWith('READY ')) {
          clearTimeout(timer)
          rejectReady(new Error(`unexpected daemon stdout: ${line}\nstderr:\n${stderr}`))
          return
        }
        clearTimeout(timer)
        resolveReady(JSON.parse(line.slice('READY '.length)))
      })

      exitPromise.then(({ code, signal }) => {
        clearTimeout(timer)
        rejectReady(new Error(`daemon exited before READY (code=${code}, signal=${signal})\nstderr:\n${stderr}`))
      }).catch(rejectReady)
    })

    const baseUrl = `http://127.0.0.1:${ready.port}`
    const httpGet = async (path) => {
      const res = await fetch(baseUrl + path)
      return { status: res.status, body: await res.json() }
    }
    const httpPost = async (path, body) => {
      const res = await fetch(baseUrl + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: res.status, body: await res.json() }
    }

    await fn({ baseUrl, dbPath: ready.db_path, frontRoot: ready.front_root, httpGet, httpPost, stopAndInspect })
  } finally {
    if (!stopped) {
      try { child.stdin.end() } catch {}
      const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 3000)
      await exitPromise.catch(() => {})
      clearTimeout(timer)
    }
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

// Reused mock DSH host pattern from tests/test_dsh_project_routing.mjs, connected to the real HTTP daemon.
function mountMockDshHost(baseUrl, options = {}) {
  const logs = []
  const waiters = new Set()
  const signal = () => { for (const check of waiters) check() }
  const waitUntil = (predicate, label = 'extraction processing') => new Promise((resolveWait, rejectWait) => {
    const timer = setTimeout(() => {
      waiters.delete(check)
      rejectWait(new Error(`timed out waiting for ${label}\nlogs:\n${logs.join('\n')}`))
    }, 8000)
    const check = () => {
      if (!predicate()) return
      clearTimeout(timer)
      waiters.delete(check)
      resolveWait()
    }
    waiters.add(check)
    check()
  })

  const hooks = new Map()
  const tools = new Map()
  const agents = new Map()
  const llmRequests = []
  let nextLlmReply = options.llmReply || '{"events":[]}'

  const ctx = {
    logger: {
      warn(message) { logs.push(message); signal() },
      debug(message) { logs.push(message); signal() },
      info(message) { logs.push(message); signal() },
    },
    on(name, handler) {
      const list = hooks.get(name) || []
      list.push(handler)
      hooks.set(name, list)
      return () => {}
    },
    inject() {},
    effect(fn) { return fn() },
    get(name) { return name === 'agents' ? { list: () => [...agents.values()] } : undefined },
    systemPrompt: { section() { return () => {} } },
    tools: { register(tool) { tools.set(tool.name, tool); return () => {} } },
    llm: {
      async *stream(req) {
        llmRequests.push(req)
        yield { type: 'text-delta', text: nextLlmReply }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }

  const dispose = apply(ctx, {
    baseUrl,
    prefetch: false,
    extract: true,
    reminder: false,
    timeoutMs: 3000,
    logFile: '',
    lang: options.lang || 'en',
  })

  const emitTurn = async (sessionId, question, answer, { turn = 1, written = 1, sticky = '' } = {}) => {
    const startLog = logs.length
    const timeline = [
      { type: 'turn/start', data: { turn } },
      { type: 'user/message', data: { message: { role: 'user', content: [{ type: 'text', text: question }] } } },
      { type: 'assistant/message', data: { role: 'assistant', content: [{ type: 'text', text: answer }] } },
    ]
    const agent = {
      session: {
        id: sessionId,
        seq: timeline.length,
        eventAt: (i) => timeline[i],
      },
      model: { current: () => ({ provider: 'mock', model: 'mock-small' }) },
    }
    agents.set(sessionId, agent)
    for (const fn of hooks.get('session/event') || []) fn({ id: sessionId }, { type: 'turn/start', data: { turn } })
    for (const fn of hooks.get('session/event') || []) fn({ id: sessionId }, { type: 'turn/end', data: { turn } })

    await waitUntil(() => {
      const current = logs.slice(startLog)
      const recorded = current.filter((line) => line.includes('turn-end recorded #') && line.includes(`(session ${sessionId})`)).length
      return recorded >= written
    }, `turn-end recorded # (session ${sessionId})`)

    if (sticky) {
      const deadline = Date.now() + 5000
      while (true) {
        const res = await fetch(baseUrl + '/api/mem/session/project', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ session: `dsh:${sessionId}` }),
        })
        const data = await res.json()
        if (res.status === 200 && data.project === sticky) break
        if (Date.now() > deadline) {
          throw new Error(`timed out waiting for daemon sticky project ${sticky}; last=${JSON.stringify(data)}`)
        }
        await new Promise((r) => setTimeout(r, 25))
      }
    }
  }

  return {
    logs,
    llmRequests,
    emitTurn,
    setReply: (reply) => { nextLlmReply = reply },
    dispose,
  }
}

// ------------------------------------------------------------------ integration tests

await test('runExtraction sends {query, limit:5} to real daemon /api/mem/projects/rank, injects real candidates into aux prompt, and persists selected project', async () => {
  await withRealDaemon(async ({ baseUrl, httpGet, httpPost, stopAndInspect }) => {
    const t = strings('en')
    const host = mountMockDshHost(baseUrl, { lang: 'en' })
    try {
      const question = 'Should we enable SQLite WAL checkpointing for the storage engine?'
      const answer = 'Yes, we enabled SQLite WAL mode with synchronous=NORMAL in the storage engine.'
      host.setReply(JSON.stringify({
        project: 'alpha-backend',
        events: [
          { kind: '决定', text: 'Enable SQLite WAL mode with synchronous=NORMAL' },
          { kind: '变更', text: 'Updated storage engine to configure WAL checkpointing' },
        ],
      }))

      await host.emitTurn('sess-route-1', question, answer, { turn: 1, written: 2, sticky: 'alpha-backend' })

      // 1. Auxiliary LLM received real daemon-ranked candidates in both system and user prompts.
      assert.equal(host.llmRequests.length, 1)
      const llmReq = host.llmRequests[0]
      assert.equal(llmReq.system, t.extractSystemWithCandidates)
      const userPrompt = llmReq.messages[0].content[0].text
      assert.match(userPrompt, /Candidate projects/)
      assert.match(userPrompt, /alpha-backend: SQLite WAL mode and storage engine/)
      assert.doesNotMatch(userPrompt, /old-archived/)
      const candidateSection = userPrompt.split(/Candidate projects[^\n]*:\n/)[1] || ''
      const candidateLines = candidateSection.trim().split('\n').filter(Boolean)
      assert.equal(candidateLines.length, 5, `expected 5 ranked candidates from limit=5, got: ${candidateLines.join(' | ')}`)
      assert.equal(candidateLines[0], '- alpha-backend: SQLite WAL mode and storage engine')

      // 2. Verify live daemon HTTP endpoints reflect the persisted project and events.
      const stickyRes = await httpPost('/api/mem/session/project', { session: 'dsh:sess-route-1' })
      assert.equal(stickyRes.status, 200)
      assert.equal(stickyRes.body.project, 'alpha-backend')

      const recordedIds = host.logs
        .map((line) => line.match(/turn-end recorded #(\d+)/))
        .filter(Boolean)
        .map((m) => Number(m[1]))
      assert.equal(recordedIds.length, 2)
      for (const id of recordedIds) {
        const evtRes = await httpGet(`/api/mem/events/${id}`)
        assert.equal(evtRes.status, 200)
        assert.equal(evtRes.body.project, 'alpha-backend')
        assert.equal(evtRes.body.agent, 'dsh')
      }

      // 3. Shutdown daemon and verify exact HTTP payload received by daemon + SQLite persistence.
      const report = await stopAndInspect()
      const rankCalls = report.requests.filter((r) => r.path === '/api/mem/projects/rank')
      assert.equal(rankCalls.length, 1)
      assert.equal(rankCalls[0].method, 'POST')
      assert.equal(rankCalls[0].status, 200)
      assert.equal('query' in rankCalls[0].body, true, 'rank payload must use query key')
      assert.equal('question' in rankCalls[0].body, false, 'rank payload must not use question key')
      assert.deepEqual(rankCalls[0].body, { query: question, limit: 5 })

      const stickySaves = report.requests.filter(
        (r) => r.path === '/api/mem/session/project' && r.body && 'project' in r.body,
      )
      assert.deepEqual(stickySaves.map((r) => r.body), [{ session: 'dsh:sess-route-1', project: 'alpha-backend' }])

      const sessionEvents = report.events.filter((e) => e.session === 'dsh:sess-route-1')
      assert.equal(sessionEvents.length, 2)
      assert.deepEqual(sessionEvents.map((e) => e.project), ['alpha-backend', 'alpha-backend'])
      assert.deepEqual(sessionEvents.map((e) => e.agent), ['dsh', 'dsh'])
      assert.deepEqual(
        report.session_projects.filter((sp) => sp.session_id === 'dsh:sess-route-1'),
        [{ session_id: 'dsh:sess-route-1', project: 'alpha-backend' }],
      )
    } finally {
      host.dispose()
    }
  })
})

await test('follow-up turn after adapter reload reads persisted sticky project from real daemon without re-ranking', async () => {
  await withRealDaemon(async ({ baseUrl, stopAndInspect }) => {
    // Turn 1: bind session sticky project via real rank + extraction.
    const host1 = mountMockDshHost(baseUrl, { lang: 'en' })
    try {
      host1.setReply(JSON.stringify({
        project: 'alpha-backend',
        events: [{ kind: '决定', text: 'Enable SQLite WAL mode for storage engine' }],
      }))
      await host1.emitTurn(
        'sess-persist-1',
        'Should we enable SQLite WAL checkpointing for the storage engine?',
        'Yes, SQLite WAL mode is enabled.',
        { turn: 1, written: 1, sticky: 'alpha-backend' },
      )
    } finally {
      host1.dispose()
    }

    // Turn 2: fresh adapter instance (simulating DSH reload) must inherit sticky from daemon.
    const host2 = mountMockDshHost(baseUrl, { lang: 'en' })
    try {
      host2.setReply(JSON.stringify({
        events: [{ kind: '变更', text: 'Documented backup schedule', project: 'beta-frontend' }],
      }))
      await host2.emitTurn(
        'sess-persist-1',
        'Where should we document the backup schedule?',
        'Added the backup schedule to docs.',
        { turn: 2, written: 1 },
      )

      assert.equal(host2.llmRequests.length, 1)
      assert.doesNotMatch(host2.llmRequests[0].messages[0].content[0].text, /Candidate projects/)

      const report = await stopAndInspect()
      const rankCalls = report.requests.filter((r) => r.path === '/api/mem/projects/rank')
      assert.equal(rankCalls.length, 1, 'only turn 1 should rank; turn 2 must use persisted sticky project')

      const sessionEvents = report.events.filter((e) => e.session === 'dsh:sess-persist-1')
      assert.equal(sessionEvents.length, 2)
      assert.deepEqual(sessionEvents.map((e) => e.project), ['alpha-backend', 'alpha-backend'])
    } finally {
      host2.dispose()
    }
  })
})

await test('real daemon rejects {question} payload on /api/mem/projects/rank and runExtraction refuses archived/unknown candidates', async () => {
  await withRealDaemon(async ({ baseUrl, httpPost, stopAndInspect }) => {
    // Explicit boundary check: sending `question` instead of `query` must fail at the real daemon.
    const badRank = await httpPost('/api/mem/projects/rank', { question: 'SQLite WAL', limit: 5 })
    assert.equal(badRank.status, 400)
    assert.match(String(badRank.body.error || ''), /query/i)

    const host = mountMockDshHost(baseUrl, { lang: 'en' })
    try {
      host.setReply(JSON.stringify({
        events: [
          { kind: '结果', text: 'archived choice rejected', project: 'old-archived' },
          { kind: '教训', text: 'unknown choice rejected', project: 'phantom-project' },
          { kind: '变更', text: 'explicit unfiled stays unfiled', project: 'unfiled' },
        ],
      }))
      await host.emitTurn(
        'sess-invalid-1',
        'Should we migrate the SQLite WAL storage engine?',
        'Tested migration steps and cleaned up temp artifacts.',
        { turn: 1, written: 3 },
      )

      assert.equal(host.llmRequests.length, 1)
      assert.match(host.llmRequests[0].messages[0].content[0].text, /alpha-backend: SQLite WAL mode and storage engine/)

      const report = await stopAndInspect()
      const rankCalls = report.requests.filter((r) => r.path === '/api/mem/projects/rank' && r.status === 200)
      assert.equal(rankCalls.length, 1)
      assert.deepEqual(rankCalls[0].body, {
        query: 'Should we migrate the SQLite WAL storage engine?',
        limit: 5,
      })

      const sessionEvents = report.events.filter((e) => e.session === 'dsh:sess-invalid-1')
      assert.equal(sessionEvents.length, 3)
      assert.deepEqual(sessionEvents.map((e) => e.project), [null, null, null])
      assert.deepEqual(
        report.session_projects.filter((sp) => sp.session_id === 'dsh:sess-invalid-1'),
        [],
      )
    } finally {
      host.dispose()
    }
  })
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exitCode = failed ? 1 : 0
