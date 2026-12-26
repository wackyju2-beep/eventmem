// Offline jsdom tests for the standalone Dreaming page (top-level), the Dreaming
// configuration embedded in Settings, the launch modal, claims review, run
// actions, and the unified single error when every /api/dream/* endpoint is 404.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const UI_DIR = path.join(ROOT, 'core', 'eventmem_core', 'ui');
const HTML = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
const APP_JS = fs.readFileSync(path.join(UI_DIR, 'app.js'), 'utf8');
const STYLE_CSS = fs.readFileSync(path.join(UI_DIR, 'style.css'), 'utf8');

const require = createRequire(import.meta.url);
function loadJsdom() {
  const candidates = [
    process.env.EVENTMEM_TEST_NODE_MODULES && path.join(process.env.EVENTMEM_TEST_NODE_MODULES, 'jsdom'),
    process.env.HERMES_NODE_MODULES && path.join(process.env.HERMES_NODE_MODULES, 'jsdom'),
    path.join(ROOT, 'tools', 'dsh-console-smoke', 'node_modules', 'jsdom'),
    path.join(os.homedir(), '.hermes', 'hermes-agent', 'node_modules', 'jsdom'),
    'jsdom',
  ].filter(Boolean);
  for (const mod of candidates) {
    try { return require(mod); } catch (err) { if (err.code !== 'MODULE_NOT_FOUND') throw err; }
  }
  throw new Error('jsdom not found; set EVENTMEM_TEST_NODE_MODULES');
}
const { JSDOM } = loadJsdom();

const KEY = 'eventmem.onboarding.v1';

const DEFAULT_MODELS = {
  llama: { build: 'b4200', asset: 'llama-linux.tar.gz', binary: '/opt/llama-server' },
  embedding: { ready: true, reason: '', dir: '/tmp/models/qwen' },
  models: [],
  presets: {
    embedding: { 'qwen3-embedding-0.6b': { label: 'Qwen3-Embedding-0.6B ONNX', size: '~0.63 GB' } },
    decision: { lev: { label: 'Lev', repo: 'ggml-org/lev-GGUF', quant: 'Q4_K_M', size: '~3.03 GB' } },
    mirrors: {
      huggingface: { label: 'Hugging Face', endpoint: 'https://huggingface.co' },
      'hf-mirror': { label: 'HF Mirror (hf-mirror.com)', endpoint: 'https://hf-mirror.com' },
    },
    external_templates: {
      lmstudio: { label: 'LM Studio', base_url: 'http://127.0.0.1:1234', model: 'lev', protocol: 'systemone', external: true },
    },
  },
};

function defaultDreaming() {
  return {
    enabled: false,
    events_threshold: 50,
    idle_minutes: 60,
    max_wait_hours: 12,
    custom_prompt: '',
    llm: {
      base_url: 'http://127.0.0.1:1234',
      path: '/v1/chat/completions',
      model: 'lev',
      api_key_env: '',
      timeout: 60,
      temperature: 0.2,
      max_model_calls: 40,
      max_tool_calls: 80,
      context_tokens: 8192,
      max_output_tokens: 2048,
    },
  };
}

function defaultConfig() {
  return {
    effective: {
      decision: { backends: [] },
      edges: {},
      recall: {
        user_preferences_chars: 3000,
        budget_tokens: 600,
        skeleton_budget: 850,
        project_context_chars: 4000,
      },
      dreaming: defaultDreaming(),
    },
  };
}

function providerFixture() {
  return [
    {
      id: 'openai', name: 'OpenAI', protocol: 'openai-chat', base_url: 'https://api.openai.com/v1',
      path: '/chat/completions', api_key_env: 'OPENAI_API_KEY', has_api_key: true,
      models: ['gpt-4o', 'o3-mini'], timeout: 120, temperature: 0.2, reasoning_effort: '',
    },
    {
      id: 'claude', name: 'Claude', protocol: 'anthropic', base_url: 'https://api.anthropic.com',
      path: '/v1/messages', api_key_env: 'ANTHROPIC_API_KEY', has_api_key: false,
      models: ['claude-sonnet-4'], timeout: 120, temperature: 0.2, reasoning_effort: '',
    },
  ];
}

function pickOption(app, selectId, labelSnippet) {
  const select = app.el(selectId);
  const option = [...select.options].find((o) => o.textContent.includes(labelSnippet));
  assert.ok(option, `#${selectId} should offer an option containing "${labelSnippet}"`);
  select.value = option.value;
  select.dispatchEvent(new app.window.Event('change'));
  return option;
}

function defaultArchive() {
  return {
    preferences: { configured: true, text: '# 工作习惯\n- 结论先行\n', updated_ts: 1700000100 },
    projects: [
      { id: 1, name: 'alpha-proj', status: 'active', created_ts: 1700000000, events: 3, last: 1700000500, description: 'Alpha', intro: 'Alpha', summary: 'Alpha', context: 'Alpha' },
    ],
    sessions: [{ id: 'sess-1', count: 3, first: 1700000000, last: 1700000500 }],
  };
}

function defaultClaims() {
  return [
    {
      id: 'c1', version: 3, status: 'pending', scope: '*', file: 'preferences.md', section: 'preferences',
      text: '优先复现再修改', evidence: [{ event_id: 1, role: 'support' }],
      run_id: 8, last_run_id: 8, run_kind: 'deep',
      versions: [
        { version: 1, status: 'candidate', created_ts: 1700000000, text: '旧版本一' },
        { version: 2, status: 'proposed', created_ts: 1700000100, text: '旧版本二' },
        { version: 3, status: 'pending', created_ts: 1700000200, text: '优先复现再修改' },
      ],
      changes: [{ operation: 'modify', status: 'pending_confirmation', created_ts: 1700000200, run_id: 8, reason: '证据', diff: '- 旧\n+ 新' }],
    },
    {
      id: 'c2', version: 1, status: 'human_confirmed', scope: 'alpha-proj', project: 'alpha-proj',
      file: 'summary.md', section: 'summary', text: '已确认条目', evidence: [], versions: [{ version: 1, status: 'human_confirmed', created_ts: 1700000300, text: '已确认条目' }], changes: [],
    },
  ];
}

function deepRun(over = {}) {
  const conversation = [
    { role: 'system', content: '系统提示：整理记忆' },
    { role: 'user', content: '用户问题：最近有哪些决定？' },
    { role: 'assistant', content: '我先看看事件。', reasoning: '需要检索相关事件', tool_calls: [
      { id: 'call-1', name: 'search_events', arguments: '{"query":"决定","limit":5}' },
    ] },
    { role: 'tool', tool_call_id: 'call-1', name: 'search_events', content: '{"events":[1,2]}' },
  ];
  const base = {
    id: 8,
    kind: 'deep',
    status: 'error',
    started_ts: 1700001000,
    finished_ts: 1700001100,
    detail: {
      scope: { project: '*', mode: 'all', max_model_calls: 40, max_tool_calls: 80 },
      stage_b_done: false,
      cancelled: false,
      revision: 3,
      applied_count: 1,
      events_read: 6,
      events_total: 10,
      model_calls_total: 2,
      tool_calls_total: 3,
      proposals: [
        { claim_id: 'c1', operation: 'modify', file: 'preferences.md', section: 'preferences', scope: '*', status: 'open', old_text: '旧文本', new_text: '新文本', reason: '来自证据', support_ids: [1], oppose_ids: [] },
      ],
      verifications: [],
      findings: [{ statement: '整理发现', event_ids: [1] }],
      key_points: [],
      open_questions: [],
      followups: [],
      conversation,
      conflicts: [],
      verification_conflicts: [],
      auto_apply_conflicts: [],
    },
  };
  return {
    ...base,
    ...over,
    conversation: over.conversation || conversation,
    detail: { ...base.detail, ...(over.detail || {}) },
  };
}

function dreamRunConversation(run) {
  return run?.conversation || run?.detail?.conversation || [];
}

function mountApp({
  lang = 'zh',
  seen = true,
  dream404 = false,
  claims = defaultClaims(),
  runs = [deepRun()],
  dreamStatusData = null,
  configError = '',
  providers = null,
  dreaming = null,
  incrementalResult = null,
  stats = null,
  detachedReject = false,
} = {}) {
  const dom = new JSDOM(HTML, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const fetchCalls = [];
  let currentArchive = defaultArchive();
  const currentConfig = defaultConfig();
  if (providers !== null) currentConfig.effective.dreaming.providers = structuredClone(providers);
  if (dreaming !== null) {
    currentConfig.effective.dreaming = {
      ...currentConfig.effective.dreaming,
      ...structuredClone(dreaming),
      llm: { ...currentConfig.effective.dreaming.llm, ...(structuredClone(dreaming).llm || {}) },
    };
  }
  let currentClaims = structuredClone(claims);
  let currentRuns = structuredClone(runs);
  let currentStats = {
    events: 2, edges: 1, pairs: 1, kinds: { '决定': 1, '结果': 1 }, projects: [],
    ...(stats ? structuredClone(stats) : {}),
  };
  let currentDreamStatus = structuredClone(dreamStatusData) || {
    enabled: true, llm_configured: true, next_trigger_ts: null, last_run: null, pending_changes: 2,
  };
  let currentDream404 = dream404;
  let currentConfigError = configError;
  let currentIncrementalResult = incrementalResult || { ok: true, status: 'ok', runs: [{ id: 10, kind: 'incremental', status: 'ok' }] };
  let currentIncrementalError = null;

  if (seen) window.localStorage.setItem(KEY, 'done');
  window.HTMLCanvasElement.prototype.getContext = () => null;

  const json = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
  const pathnameOf = (u) => new URL('http://x/' + String(u)).pathname;

  window.fetch = async (reqUrl, opts = {}) => {
    const u = String(reqUrl);
    const p = pathnameOf(u);
    const isPost = opts.method === 'POST';
    const body = opts.body ? JSON.parse(opts.body) : null;
    fetchCalls.push({ url: u, path: p, method: opts.method || 'GET', body });

    if (u.includes('api/i18n')) {
      return json(200, lang === 'en' ? { lang: 'en', map: {} } : { lang: 'zh', map: {} });
    }
    if (u.includes('api/health')) return json(200, { schema: 12, pid: 101, db: 'test.db', instance_id: 'inst-1' });
    if (u.includes('api/stats')) return json(200, structuredClone(currentStats));
    if (p === '/api/edges/clear' && isPost) {
      currentStats.edges = 0;
      currentStats.pairs = 0;
      return json(200, { ok: true, edges: 5, pairs: 9 });
    }
    if (p === '/api/notices/clear' && isPost) {
      currentStats.failures = { count: 0, last: [] };
      return json(200, { ok: true, cleared: 2 });
    }
    if (u.includes('api/status')) return json(200, { backends: [], runs: [], paused: false });
    if (u.includes('api/models')) return json(200, structuredClone(DEFAULT_MODELS));
    if (u.includes('api/job')) return json(200, { job: { state: 'idle', done: 0, total: 0 } });
    if (u.includes('api/packs')) return json(200, { packs: [], dir: '/tmp/packs' });
    if (u.includes('api/config')) {
      if (isPost && body) {
        if (currentConfigError) return json(500, { error: currentConfigError });
        if (body.dreaming) {
          const prev = currentConfig.effective.dreaming;
          const incoming = body.dreaming;
          const next = { ...prev, ...incoming };
          const resolve = (id) => (next.providers || []).find((p) => p.id === id) || null;
          if (Array.isArray(incoming.providers)) {
            const oldById = new Map((prev.providers || []).map((p) => [p.id, p]));
            next.providers = incoming.providers.map((p) => {
              const old = oldById.get(p.id) || {};
              const out = { ...p };
              delete out.api_key;
              if (out.clear_api_key) {
                out.has_api_key = false;
                delete out.clear_api_key;
              } else {
                out.has_api_key = Boolean(p.api_key || old.has_api_key || old.api_key);
              }
              return out;
            });
          }
          if (incoming.llm) {
            const oldLlm = prev.llm || {};
            const merged = { ...oldLlm, ...incoming.llm };
            const provider = merged.provider_id ? resolve(merged.provider_id) : null;
            if (provider) {
              Object.assign(merged, {
                protocol: provider.protocol || merged.protocol || 'openai-chat',
                base_url: provider.base_url || '',
                path: provider.path || '',
                api_key_env: provider.api_key_env || '',
              });
            }
            delete merged.api_key;
            merged.has_api_key = Boolean(provider ? provider.has_api_key : oldLlm.has_api_key);
            next.llm = merged;
          }
          if ('deep_llm' in incoming) {
            if (incoming.deep_llm === null) {
              next.deep_llm = null;
            } else if (incoming.deep_llm) {
              const oldDeep = prev.deep_llm || {};
              const mergedDeep = { ...oldDeep, ...incoming.deep_llm };
              const provider = mergedDeep.provider_id ? resolve(mergedDeep.provider_id) : null;
              if (provider) {
                Object.assign(mergedDeep, {
                  protocol: provider.protocol || mergedDeep.protocol || 'openai-chat',
                  base_url: provider.base_url || '',
                  path: provider.path || '',
                  api_key_env: provider.api_key_env || '',
                });
              }
              delete mergedDeep.api_key;
              next.deep_llm = mergedDeep;
            }
          }
          currentConfig.effective.dreaming = next;
          currentConfig.overrides = currentConfig.overrides || {};
          currentConfig.overrides.dreaming = currentConfig.overrides.dreaming || {};
          if (incoming.llm) currentConfig.overrides.dreaming.llm = structuredClone(incoming.llm);
          if ('deep_llm' in incoming) {
            currentConfig.overrides.dreaming.deep_llm = incoming.deep_llm === null ? null : structuredClone(incoming.deep_llm);
          }
        }
        if (body.recall) currentConfig.effective.recall = { ...currentConfig.effective.recall, ...body.recall };
        if (body.decision) currentConfig.effective.decision = { ...currentConfig.effective.decision, ...body.decision };
        if (body.edges) currentConfig.effective.edges = { ...currentConfig.effective.edges, ...body.edges };
      }
      return json(200, structuredClone(currentConfig));
    }
    if (p.startsWith('/api/dream')) {
      if (currentDream404) return json(404, { error: 'not found' });
      if (p === '/api/dream/estimate' && isPost) {
        return json(200, {
          events_count: 7, events_by_project: { 'alpha-proj': 5, 'beta-proj': 2 }, input_tokens: 1234,
          estimated_batches: 2, events_per_batch: [4, 3], estimated_model_calls: 3,
          max_model_calls: body.max_model_calls ?? currentConfig.effective.dreaming.llm.max_model_calls,
          max_tool_calls: body.max_tool_calls ?? currentConfig.effective.dreaming.llm.max_tool_calls,
          context_tokens: body.context_tokens ?? currentConfig.effective.dreaming.llm.context_tokens,
          max_output_tokens: body.max_output_tokens ?? currentConfig.effective.dreaming.llm.max_output_tokens,
          mode: body.mode, available: true,
        });
      }
      if (p === '/api/dream/models' && isPost) {
        if (String(body.base_url || '').includes('fail')) return json(502, { error: '无法连接模型服务' });
        return json(200, {
          ok: true, models: ['model-a', 'model-b', 'lev'], protocol: body.protocol,
          provider_id: body.provider_id || '', count: 3,
        });
      }
      if (p === '/api/dream/probe' && isPost) {
        if (!body.model) return json(400, { error: 'model is required' });
        if (String(body.base_url || '').includes('fail')) return json(502, { error: 'connection refused' });
        return json(200, { ok: true, model: body.model, protocol: body.protocol, latency_ms: 12, reply: 'pong' });
      }
      if (p === '/api/dream/status') return json(200, structuredClone(currentDreamStatus));
      if (p === '/api/dream/claims' && !isPost) {
        const q = new URL('http://x/' + u).searchParams;
        const statuses = q.get('statuses') || q.get('status');
        const statusList = statuses ? statuses.split(',') : null;
        const project = q.get('project');
        const list = currentClaims.filter((c) =>
          (!statusList || statusList.includes(c.status)) && (!project || c.project === project || c.scope === project));
        return json(200, { claims: structuredClone(list) });
      }
      if (p === '/api/dream/incremental' && isPost) {
        if (currentIncrementalError) return json(currentIncrementalError.status, { error: currentIncrementalError.error });
        return json(200, structuredClone(currentIncrementalResult));
      }
      const claimAction = p.match(/^\/api\/dream\/claims\/([^/]+)\/(confirm|restore|reject|revise)$/);
      if (claimAction && isPost) {
        const id = decodeURIComponent(claimAction[1]);
        const claim = currentClaims.find((c) => c.id === id);
        if (!claim) return json(404, { error: 'not found' });
        const kind = claimAction[2];
        if (['confirm', 'reject', 'revise'].includes(kind) && body && body.version != null && Number(body.version) !== Number(claim.version)) {
          if (body.version !== claim.version) return json(409, { error: 'version conflict', latest_diff: '- a\n+ b' });
        }
        if (kind === 'confirm') {
          claim.status = 'human_confirmed';
          return json(200, { ok: true, claim: structuredClone(claim) });
        }
        if (kind === 'restore') {
          claim.status = 'human_confirmed';
          return json(200, { ok: true, claim: structuredClone(claim) });
        }
        if (kind === 'reject' && detachedReject) return json(409, { error: 'managed Markdown no longer matches this claim; marked detached', status: 'detached' });
        if (kind === 'reject') {
          claim.status = 'rejected';
          claim.reject_reason = body?.reason || '';
          return json(200, { ok: true, claim: structuredClone(claim) });
        }
        if (kind === 'revise') {
          claim.version = Number(claim.version || 1) + 1;
          claim.text = `修订后：${body?.question || ''}`;
          claim.status = 'pending';
          claim.reject_reason = '';
          const revisedRun = deepRun({ id: 11, kind: 'deep', status: 'ok' });
          const revisedConversation = [
            ...revisedRun.conversation,
            { role: 'assistant', content: '已按意见重改，待你确认' },
          ];
          revisedRun.conversation = revisedConversation;
          revisedRun.detail = { ...revisedRun.detail, conversation: revisedConversation };
          currentRuns = [revisedRun, ...currentRuns];
          return json(200, {
            ok: true, claim: structuredClone(claim), run: structuredClone(revisedRun),
            conversation: structuredClone(revisedConversation), reply: '已按意见重改，待你确认',
          });
        }
        return json(200, { ok: true, claim: structuredClone(claim) });
      }
      const claimDetail = p.match(/^\/api\/dream\/claims\/([^/]+)$/);
      if (claimDetail && !isPost) {
        const id = decodeURIComponent(claimDetail[1]);
        const claim = currentClaims.find((c) => c.id === id);
        if (!claim) return json(404, { error: 'not found' });
        const run = currentRuns.find((r) => r.id === (claim.last_run_id ?? claim.run_id));
        return json(200, {
          ...structuredClone(claim),
          conversation: structuredClone((run && dreamRunConversation(run)) || []),
          run_id: claim.run_id ?? claim.last_run_id ?? null,
          run_kind: claim.run_kind || null,
        });
      }
      const runAction = p.match(/^\/api\/dream\/runs\/(\d+)\/(resume|rollback|followup|apply)$/);
      if (runAction && isPost) {
        const id = Number(runAction[1]);
        const run = currentRuns.find((r) => r.id === id);
        if (!run) return json(404, { error: 'not found' });
        if (runAction[2] === 'resume') {
          run.status = 'ok';
          run.detail = { ...run.detail, stage_b_done: true };
        } else if (runAction[2] === 'followup') {
          run.detail = {
            ...run.detail,
            revision: Number(run.detail.revision || 1) + 1,
            followups: [...(run.detail.followups || []), { question: body.question, answer: '已重新核验' }],
            proposals: run.detail.proposals.map((p) => ({ ...p, new_text: '跟进后的新文本' })),
          };
        } else if (runAction[2] === 'apply') {
          const decisions = Array.isArray(body.decisions) ? body.decisions : [];
          let accepted = 0;
          run.detail.proposals = run.detail.proposals.map((p) => {
            const d = decisions.find((x) => x.claim_id === p.claim_id);
            if (!d) return p;
            if (d.action === 'accept') accepted += 1;
            return { ...p, status: d.action === 'accept' ? 'applied' : 'rejected' };
          });
          run.detail.revision = Number(run.detail.revision || 1) + 1;
          run.detail.applied_count = Number(run.detail.applied_count || 0) + accepted;
        }
        return json(200, structuredClone(run));
      }
      const runDetail = p.match(/^\/api\/dream\/runs\/(\d+)$/);
      if (runDetail && !isPost) {
        const id = Number(runDetail[1]);
        const run = currentRuns.find((r) => r.id === id);
        return run ? json(200, structuredClone(run)) : json(404, { error: 'not found' });
      }
      if (p === '/api/dream/runs') {
        if (isPost) {
          const run = {
            id: 9, kind: 'deep', status: 'ok', started_ts: 1700002000, finished_ts: 1700002100,
            detail: {
              ...deepRun().detail,
              scope: {
                project: body.current_project, mode: body.mode,
                max_model_calls: body.max_model_calls ?? currentConfig.effective.dreaming.llm.max_model_calls,
                max_tool_calls: body.max_tool_calls ?? currentConfig.effective.dreaming.llm.max_tool_calls,
              },
              stage_b_done: true, revision: 1, applied_count: 0, events_read: 7, events_total: 7,
              proposals: [], findings: [], followups: [],
            },
          };
          currentRuns = [run, ...currentRuns];
          return json(200, structuredClone(run));
        }
        return json(200, { runs: structuredClone(currentRuns) });
      }
      return json(200, { ok: true });
    }
    if (u.includes('api/mem/archive')) return json(200, structuredClone(currentArchive));
    if (u.includes('api/mem/events/') && isPost && p.endsWith('/forget')) {
      const id = Number(p.split('/').slice(-2)[0]);
      return json(200, { ok: true, id, removed: 1 });
    }
    if (u.includes('api/mem/events/')) {
      const id = Number(p.split('/').pop());
      return json(200, { id, kind: '决定', ts: 1700000100, project: 'alpha-proj', text: 'Evidence event ' + id });
    }
    if (u.includes('api/mem/front/preferences') && isPost) {
      currentArchive.preferences.text = body?.text ?? currentArchive.preferences.text;
      return json(200, { ok: true });
    }
    if (u.includes('api/mem/graph')) return json(200, { events: [], edges: [], pairs: [], positions: [], projects: [], kinds: [], rels: [] });
    return json(200, { ok: true });
  };

  window.eval(APP_JS);
  const el = (sel) => window.document.querySelector(sel);
  const all = (sel) => [...window.document.querySelectorAll(sel)];
  const tick = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
  const close = async () => { await tick(15); dom.window.close(); };
  return {
    dom, window, el, all, tick, close, fetchCalls,
    setDream404: (v) => { currentDream404 = v; },
    setConfigError: (v) => { currentConfigError = v; },
    setIncremental: (v) => { currentIncrementalResult = structuredClone(v); currentIncrementalError = null; },
    setIncrementalError: (v) => { currentIncrementalError = v; },
    setRuns: (next) => { currentRuns = structuredClone(next); },
    setClaims: (next) => { currentClaims = structuredClone(next); },
  };
}

const posts = (app, suffix) => app.fetchCalls.filter((c) => c.method === 'POST' && c.path.endsWith(suffix));
const lastCall = (app, method, suffix) => app.fetchCalls.filter((c) => c.method === method && c.path.endsWith(suffix)).at(-1);

test('Dreaming is a top-level tab with a compact top bar and 01 待审核 / 02 整理记录; Settings embeds Dreaming config with collapsed advanced options and unified ems form classes', async (t) => {
  // Static CSS: opaque modal surfaces win over [hidden], existing onboarding/modal rules kept.
  assert.match(STYLE_CSS, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*background:\s*var\(--overlay\)/);
  assert.match(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*backdrop-filter:\s*blur\(4px\)/);
  assert.match(STYLE_CSS, /\.modal\s*\{[^}]*background:\s*var\(--elevated\)/);
  assert.match(STYLE_CSS, /\.modal\.modal-dream-launch\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*32px\)/);
  for (const cls of ['ems-form-grid', 'ems-field', 'ems-label', 'ems-input', 'ems-check', 'ems-check-input', 'ems-error', 'ems-form-actions', 'ems-subcard']) {
    assert.match(STYLE_CSS, new RegExp(`\\.${cls}\\s*\\{`), `missing .${cls} rule`);
  }
  // All Dreaming/Settings form controls use the unified classes; no bare legacy inputs.
  for (const id of ['dreaming-enabled', 'dreaming-model-select', 'dreaming-effort', 'dreaming-effort-custom',
    'dreaming-deep-model', 'dreaming-deep-effort', 'dreaming-deep-effort-custom',
    'dreaming-base-url', 'dreaming-model', 'dreaming-api-key-env', 'dreaming-protocol',
    'dreaming-threshold', 'dreaming-idle', 'dreaming-max-wait', 'dreaming-max-model-calls', 'dreaming-max-tool-calls',
    'dreaming-custom-prompt', 'dream-cfg-project', 'dream-cfg-mode', 'dream-cfg-prompt', 'dream-cfg-model',
    'dream-cfg-effort', 'dream-cfg-effort-custom', 'provider-name', 'provider-protocol', 'provider-base-url',
    'provider-api-key', 'provider-api-key-env', 'provider-model-input', 'provider-advanced-json']) {
    const re = new RegExp(`<[^>]*id="${id}"[^>]*>`);
    const tag = HTML.match(re)?.[0] || '';
    assert.ok(tag, `missing element #${id}`);
    assert.match(tag, /class="[^"]*ems-(input|check)/, `#${id} must use ems-input/ems-check`);
  }
  assert.match(HTML, /<label class="ems-label" for="dreaming-model"[^>]*data-i18n="模型名"/);
  assert.match(HTML, /<label class="ems-label" for="dreaming-api-key-env"[^>]*data-i18n="API Key 环境变量"/);
  assert.match(HTML, /<label class="ems-label" for="dreaming-model-select"[^>]*data-i18n="当前生效模型"/);
  assert.match(HTML, /<label class="ems-label" for="dreaming-deep-model"[^>]*data-i18n="深度整理模型"/);
  assert.match(HTML, /<label class="ems-label" for="dream-cfg-model"[^>]*data-i18n="本次模型"/);
  for (const tab of ['dream-provider-add', 'provider-save-btn', 'provider-test-btn', 'provider-delete-btn', 'provider-models-pull', 'provider-model-add']) {
    assert.match(HTML, new RegExp(`id="${tab}"`), `missing #${tab}`);
  }
  assert.match(HTML, /<details id="provider-advanced"[^>]*class="advanced"/);
  assert.doesNotMatch(HTML, /<details[^>]*id="provider-advanced"[^>]*open/);
  assert.match(HTML, /id="provider-clear-key-btn"/);
  // Endpoint parameters are managed in the provider's advanced config, not the standalone settings card.
  for (const id of ['dreaming-path', 'dreaming-timeout', 'dreaming-temperature', 'dreaming-context-tokens', 'dreaming-max-output-tokens',
    ]) {
    assert.doesNotMatch(HTML, new RegExp(`id="${id}"`), `#${id} must no longer be a standalone field`);
  }
  for (const id of ['provider-path', 'provider-timeout', 'provider-temperature']) {
    assert.match(HTML, new RegExp(`id="${id}"`), `#${id} is a regular advanced form field`);
  }
  assert.match(HTML, /id="dreaming-provider-advanced-hint"/);
  // Provider manager and the launch modal are opaque overlays, closed by default.
  assert.match(HTML, /<div class="modal-backdrop" id="dream-providers-modal" hidden aria-hidden="true">[\s\S]*?<div class="modal modal-dream-providers"/);
  assert.match(STYLE_CSS, /\.modal\.modal-dream-providers\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*32px\)/);
  assert.match(HTML, /<div class="modal-backdrop" id="dream-launch-modal" hidden aria-hidden="true">/);
  // Static structure: 4 top-level tabs, no old top-level sections/cards, Dreaming only at top level.
  const navTabs = [...HTML.matchAll(/<button[^>]*data-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(navTabs, ['archive', 'graph', 'dreaming', 'settings']);
  assert.doesNotMatch(HTML, /id="tab-(engine|backends|schedule|logs|overview|models)"/);
  assert.doesNotMatch(HTML, /id="archive-dreaming"|id="dreaming-card"/);
  assert.equal((HTML.match(/id="archive-pulse-card"/g) || []).length, 1, 'Archive keeps its pulse card');
  assert.match(HTML, /id="tab-dreaming"[\s\S]*?id="dream-claims-card"[\s\S]*?id="dream-ops-card"[\s\S]*?<\/section>/);
  assert.match(HTML, /<section id="tab-dreaming">[\s\S]*?data-i18n="待审核"[\s\S]*?data-i18n="整理记录"/);
  assert.doesNotMatch(HTML, /archive-kicker/);
  // Dreaming top section restores kicker, title, blurb, status pill and actions.
  const heroMatch = HTML.match(/<div class="card dream-hero"[\s\S]*?<div class="card" id="dream-claims-card"/);
  assert.ok(heroMatch, 'dream hero card must precede claims card');
  const heroHtml = heroMatch[0];
  assert.doesNotMatch(heroHtml, /archive-kicker/);
  assert.match(heroHtml, /<h2[^>]*data-i18n="梦境整理"[^>]*>梦境整理<\/h2>/);
  assert.match(heroHtml, /data-i18n="在这里确认或恢复条目；点「开始深度整理」按项目做一次彻底梳理，点「整理设置」配置模型。"/);
  assert.match(heroHtml, /id="dream-incremental-btn"[^>]*data-i18n="整理新增"/);
  assert.match(heroHtml, /id="dream-incremental-notice"[^>]*style="display:none/);
  assert.match(heroHtml, /id="dream-incremental-error"[^>]*style="display:none/);
  assert.match(heroHtml, /id="dream-status-pill"/);
  assert.match(heroHtml, /id="dream-open-btn"/);
  assert.match(heroHtml, /id="dream-run-panel"/);
  assert.match(HTML, /id="tab-settings"[\s\S]*?id="engine-dreaming-card"[\s\S]*?id="dreaming-advanced"[\s\S]*?id="dreaming-max-model-calls"[\s\S]*?id="memory-budget-card"/);
  // Memory-maintenance card owns failed-turn notices, re-embed, and edge/decision reset, not the Archive tab.
  const maintenanceHtml = HTML.slice(HTML.indexOf('id="settings-maintenance-card"'), HTML.indexOf('id="settings-appearance-pane"'));
  for (const id of ['notice-card', 'notice-count', 'notices', 'notice-clear', 'reembed-start', 'edges-clear', 'edges-msg']) {
    assert.ok(maintenanceHtml.includes(`id="${id}"`), `memory-maintenance card must contain #${id}`);
  }
  assert.ok(HTML.indexOf('id="settings-tab-appearance"') < HTML.indexOf('id="settings-tab-logs"'));
  assert.ok(HTML.indexOf('id="settings-maintenance-card"') < HTML.indexOf('id="settings-advanced"'));
  assert.match(HTML, /<details class="advanced" id="settings-advanced"[^>]*>[\s\S]*?id="sched-save"[\s\S]*?<\/details>/);
  assert.doesNotMatch(HTML, /<details[^>]*id="settings-advanced"[^>]*open/);
  const archiveTabHtml = HTML.match(/<section id="tab-archive"[^>]*>[\s\S]*?<\/section>/)?.[0] || '';
  assert.ok(archiveTabHtml.includes('id="archive-pulse-card"'), 'Archive keeps its pulse card');
  assert.doesNotMatch(archiveTabHtml, /id="notice-card"|id="edges-clear"/);
  assert.match(HTML, /<option value="rejected"[^>]*data-i18n="已驳回"/);
  assert.ok(HTML.indexOf('id="engine-dreaming-card"') < HTML.indexOf('id="memory-budget-card"'));
  assert.ok(HTML.indexOf('id="memory-budget-card"') < HTML.indexOf('id="settings-logs-pane"'));
  // No custom inline modal backdrop CSS with translucency; modal backdrop is hidden-only via [hidden].
  assert.doesNotMatch(HTML, /<style>[\s\S]*?modal-backdrop/);
  assert.match(HTML, /<details id="dreaming-advanced"[^>]*class="advanced"/);
  assert.doesNotMatch(HTML, /<details[^>]*id="dreaming-advanced"[^>]*open/);
  // Launch modal has no advanced/budget/permission block; model/effort overrides live in the clean flow.
  assert.doesNotMatch(HTML, /id="dream-cfg-advanced"/);
  const launchHtml = HTML.match(/<div class="modal-backdrop" id="dream-launch-modal"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/)?.[0] || '';
  assert.ok(launchHtml.includes('id="dream-cfg-model"'));
  assert.ok(launchHtml.includes('id="dream-cfg-effort"'));
  for (const id of ['dream-cfg-global', 'dream-cfg-cross', 'dream-cfg-current', 'dream-cfg-max-model', 'dream-cfg-max-tool', 'dream-cfg-context', 'dream-cfg-output']) {
    assert.ok(!launchHtml.includes(`id="${id}"`), `launch modal must not keep #${id}`);
  }

  const app = mountApp();
  t.after(() => app.close());
  await app.tick();

  assert.deepEqual(app.all('nav button[data-tab]').map((b) => b.dataset.tab), ['archive', 'graph', 'dreaming', 'settings']);
  assert.equal(app.el('#tab-dreaming').classList.contains('on'), false);
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);
  // Dreaming page is a sibling section, not inside Archive or Settings.
  assert.equal(app.el('#tab-archive').contains(app.el('#dream-claims-card')), false);
  assert.equal(app.el('#tab-settings').contains(app.el('#dream-claims-card')), false);
  assert.equal(app.el('#tab-dreaming').contains(app.el('#dream-claims-card')), true);
  assert.equal(app.el('#tab-dreaming').contains(app.el('#dream-ops-card')), true);
  assert.equal(app.el('#tab-dreaming').contains(app.el('#engine-dreaming-card')), false);
  assert.equal(app.el('#tab-settings').contains(app.el('#engine-dreaming-card')), true);
  assert.equal(app.el('#tab-settings').contains(app.el('#memory-budget-card')), true);
  assert.doesNotMatch(app.el('#dream-claims-card').textContent, /01 \/ REVIEW/);
  assert.match(app.el('#dream-claims-card').textContent, /待审核/);
  assert.doesNotMatch(app.el('#dream-ops-card').textContent, /02 \/ TIMELINE/);
  assert.match(app.el('#dream-ops-card').textContent, /整理记录/);
  assert.doesNotMatch(app.el('#dream-hero-card').textContent, /DREAMING/);
  assert.match(app.el('#dream-hero-card').textContent, /梦境整理/);
  assert.match(app.el('#dream-hero-card').textContent, /在这里确认或恢复条目/);
  assert.equal(app.el('#dream-incremental-notice').style.display, 'none');
  assert.equal(app.el('#dream-incremental-error').style.display, 'none');
  // Advanced options are collapsed by default, core fields visible outside <details>.
  assert.equal(app.el('#dreaming-advanced').open, false);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-custom-prompt')), true);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-max-model-calls')), true);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-model')), false);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-custom-prompt')), true);
  // Legacy direct fields stay outside advanced so old configs remain fully editable.
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-legacy-fields')), false);
  assert.equal(app.el('#dreaming-legacy-fields').contains(app.el('#dreaming-base-url')), true);
  assert.equal(app.el('#dreaming-legacy-fields').contains(app.el('#dreaming-model')), true);
  assert.equal(app.el('#dreaming-legacy-fields').contains(app.el('#dreaming-api-key-env')), true);
  assert.equal(app.el('#dreaming-legacy-fields').contains(app.el('#dreaming-protocol')), true);
  assert.equal(app.el('#dreaming-legacy-fields').hidden, false, 'legacy config shows direct fields');
  assert.equal(app.el('#dreaming-deep-model').closest('#dreaming-advanced'), app.el('#dreaming-advanced'));
  assert.equal(app.el('#dreaming-model-select').closest('#dreaming-advanced'), app.el('#dreaming-advanced'));
  assert.equal(app.el('#dreaming-effort').closest('details'), null);
  assert.equal(app.el('#dreaming-provider-advanced-hint').hidden, true);
  assert.equal(app.el('#dream-providers-modal').hidden, true);
  assert.equal(app.el('#dreaming-enabled').type, 'checkbox');
  assert.equal(app.el('#dreaming-enabled').classList.contains('ems-check'), false);
  assert.equal(app.el('#dreaming-enabled').classList.contains('ems-check-input'), true);
  assert.equal(app.el('#dreaming-enabled').closest('label').classList.contains('ems-check'), true);
  for (const id of ['dream-cfg-global', 'dream-cfg-cross', 'dream-cfg-current']) {
    assert.equal(app.el('#' + id), null, `old permission control #${id} must be gone`);
  }
  // Memory budget has its own four inputs.
  for (const id of ['recall-user-preferences-chars', 'recall-budget-tokens', 'recall-skeleton-budget', 'recall-project-context-chars']) {
    assert.ok(app.el('#' + id), `missing #${id}`);
    assert.equal(app.el('#' + id).classList.contains('ems-input'), true);
  }
});

test('Legacy Dreaming config without providers stays editable and saves direct llm fields with deep_llm null', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(60);

  // No providers configured: legacy direct fields stay visible and editable, no provider-only data leaks.
  assert.equal(app.el('#dreaming-legacy-fields').hidden, false);
  assert.equal(app.el('#dreaming-model-select').value, '__legacy__');
  assert.equal(app.el('#dreaming-deep-model').value, '__follow__');
  assert.equal(app.el('#dreaming-effort').value, '');
  assert.equal(app.el('#dreaming-deep-effort').value, '');
  assert.match(app.el('#dreaming-provider-summary').textContent, /尚未配置端点/);
  assert.equal(app.el('#dreaming-enabled').checked, false);
  assert.equal(app.el('#dreaming-protocol').value, 'openai-chat');
  assert.equal(app.el('#dreaming-base-url').value, 'http://127.0.0.1:1234');
  assert.equal(app.el('#dreaming-model').value, 'lev');
  assert.equal(app.el('#dreaming-api-key-env').value, '');
  assert.equal(app.el('#dreaming-advanced').open, false);
  for (const id of ['dreaming-path', 'dreaming-timeout', 'dreaming-temperature', 'dreaming-context-tokens', 'dreaming-max-output-tokens']) {
    assert.equal(app.el('#' + id), null, `endpoint config #${id} lives in provider advanced config, not standalone fields`);
  }
  assert.equal(app.el('#dreaming-threshold').value, '50');
  assert.equal(app.el('#dreaming-idle').value, '60');
  assert.equal(app.el('#dreaming-max-wait').value, '12');
  assert.equal(app.el('#dreaming-max-model-calls').value, '40');
  assert.equal(app.el('#dreaming-max-tool-calls').value, '80');
  assert.equal(app.el('#dreaming-custom-prompt').value, '');
  assert.equal(app.el('#recall-user-preferences-chars').value, '3000');
  assert.equal(app.el('#recall-budget-tokens').value, '600');
  assert.equal(app.el('#recall-skeleton-budget').value, '850');
  assert.equal(app.el('#recall-project-context-chars').value, '4000');

  // Effort preset includes follow + presets + custom; custom reveals a short input only when chosen.
  const effortValues = [...app.el('#dreaming-effort').options].map((o) => o.value);
  assert.deepEqual(effortValues, ['', 'off', 'low', 'medium', 'high', 'xhigh', 'max', '__custom__']);
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, true);
  app.el('#dreaming-effort').value = '__custom__';
  app.el('#dreaming-effort').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, false);
  app.el('#dreaming-effort').value = '';
  app.el('#dreaming-effort').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, true);

  // Edit direct API + advanced fields.
  app.el('#dreaming-enabled').checked = true;
  app.el('#dreaming-base-url').value = 'http://127.0.0.1:9999/v1';
  app.el('#dreaming-protocol').value = 'openai-responses';
  app.el('#dreaming-model').value = 'qwen2.5-7b-instruct';
  app.el('#dreaming-api-key-env').value = 'DREAM_KEY';
  app.el('#dreaming-effort').value = 'high';
  app.el('#dreaming-effort').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-advanced').open = true;
  app.el('#dreaming-threshold').value = '25';
  app.el('#dreaming-idle').value = '15';
  app.el('#dreaming-max-wait').value = '6';
  app.el('#dreaming-max-model-calls').value = '12';
  app.el('#dreaming-max-tool-calls').value = '24';
  app.el('#dreaming-custom-prompt').value = '强调决策';
  app.el('#recall-user-preferences-chars').value = '1200';
  app.el('#recall-budget-tokens').value = '800';
  app.el('#recall-skeleton-budget').value = '900';
  app.el('#recall-project-context-chars').value = '2400';

  app.el('#dreaming-save-btn').click();
  await app.tick(80);
  const saveCall = lastCall(app, 'POST', '/api/config');
  assert.ok(saveCall, 'saving must POST /api/config');
  assert.equal(saveCall.body.recall, undefined);
  assert.equal('api_key' in saveCall.body.dreaming.llm, false, 'never send blank api_key');
  assert.equal('has_api_key' in saveCall.body.dreaming.llm, false, 'read-only has_api_key must not be sent');
  assert.deepEqual(saveCall.body.dreaming.llm, {
    provider_id: '',
    protocol: 'openai-responses',
    base_url: 'http://127.0.0.1:9999/v1',
    model: 'qwen2.5-7b-instruct',
    api_key_env: 'DREAM_KEY',
    reasoning_effort: 'high',
    max_model_calls: 12,
    max_tool_calls: 24,
  });
  assert.equal(saveCall.body.dreaming.deep_llm, null, 'deep follows current -> null');
  assert.deepEqual(saveCall.body.dreaming.providers, []);
  assert.equal(saveCall.body.dreaming.enabled, true);
  assert.equal(saveCall.body.dreaming.events_threshold, 25);
  assert.equal(saveCall.body.dreaming.idle_minutes, 15);
  assert.equal(saveCall.body.dreaming.max_wait_hours, 6);
  assert.equal(saveCall.body.dreaming.custom_prompt, '强调决策');
  assert.equal(app.el('#dreaming-save-msg').textContent, '已保存并生效');

  // Memory budget is a separate card with its own save action.
  app.el('#memory-budget-save-btn').click();
  await app.tick(80);
  const budgetCall = posts(app, '/api/config').at(-1);
  assert.deepEqual(budgetCall.body, {
    recall: {
      user_preferences_chars: 1200,
      budget_tokens: 800,
      skeleton_budget: 900,
      project_context_chars: 2400,
    },
  });
  assert.equal(app.el('#memory-budget-msg').textContent, '已保存并生效');
  assert.equal(app.el('#recall-budget-tokens').value, '800');
  assert.match(app.el('#engine-dreaming-badge').textContent, /已启用/);
  assert.match(app.el('#engine-dreaming-summary').textContent, /qwen2\.5-7b-instruct/);
  assert.equal(app.el('#dreaming-legacy-fields').hidden, false, 'legacy mode remains visible after save');

  // Save failures surface inline in the same message slot and keep the form usable.
  app.setConfigError('磁盘只读');
  app.el('#dreaming-save-btn').click();
  await app.tick(60);
  assert.match(app.el('#dreaming-save-msg').textContent, /磁盘只读/);
  assert.equal(app.el('#dreaming-save-btn').disabled, false);
});

test('Provider manager: add/edit/delete/save payloads, write-only api_key, pull models multi-select + manual add, probe success/failure', async (t) => {
  const app = mountApp({
    lang: 'zh',
    providers: providerFixture(),
    dreaming: { llm: { provider_id: 'openai', model: 'gpt-4o', reasoning_effort: 'low' } },
  });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(60);

  // Provider-backed active selection is shown in settings; legacy direct fields are hidden.
  assert.equal(app.el('#dreaming-model-select').value, `openai::gpt-4o`);
  assert.equal(app.el('#dreaming-effort').value, 'low');
  assert.equal(app.el('#dreaming-legacy-fields').hidden, true);
  assert.match(app.el('#dreaming-provider-summary').textContent, /2 个端点/);
  assert.equal(app.el('#dreaming-deep-model').value, '__follow__');

  // Open provider manager modal.
  app.el('#dreaming-providers-btn').click();
  assert.equal(app.el('#dream-providers-modal').hidden, false);
  assert.equal(app.el('#dream-providers-modal').classList.contains('on'), true, 'provider modal gets the .on display class');
  assert.equal(app.all('#provider-list .provider-item').length, 2);
  assert.equal(app.el('#provider-editor-title').textContent, '新增端点');
  assert.equal(app.el('#provider-name').value, '');
  assert.equal(app.el('#provider-delete-btn').hidden, true);

  // Edit existing provider: api_key is never echoed; saved-key state is shown.
  app.el('#provider-list .provider-item[data-edit-provider="openai"]').click();
  assert.equal(app.el('#provider-editor-title').textContent, '编辑端点');
  assert.equal(app.el('#provider-name').value, 'OpenAI');
  assert.equal(app.el('#provider-base-url').value, 'https://api.openai.com/v1');
  assert.equal(app.el('#provider-api-key').value, '', 'saved secret must never be echoed');
  assert.match(app.el('#provider-key-state').textContent, /已保存密钥/);
  assert.equal(app.el('#provider-delete-btn').hidden, false);
  assert.equal(app.all('#provider-models-list input[data-provider-model]').length, 2);

  // Probe success for saved provider (empty key input omitted -> backend keeps stored secret).
  app.el('#provider-test-btn').click();
  await app.tick(60);
  let probeCall = lastCall(app, 'POST', '/api/dream/probe');
  assert.ok(probeCall, 'probe must POST /api/dream/probe');
  assert.deepEqual(probeCall.body, {
    provider_id: 'openai', protocol: 'openai-chat', base_url: 'https://api.openai.com/v1',
    api_key_env: 'OPENAI_API_KEY', path: '/chat/completions', model: 'gpt-4o', timeout: 120,
    temperature: 0.2, extra_body: {},
  });
  assert.match(app.el('#provider-test-msg').textContent, /连接成功/);
  assert.match(app.el('#provider-test-msg').textContent, /gpt-4o/);
  assert.match(app.el('#provider-test-msg').textContent, /12 ms/);

  // Probe failure surfaces inline error text.
  app.el('#provider-base-url').value = 'http://fail.invalid/v1';
  app.el('#provider-test-btn').click();
  await app.tick(60);
  assert.match(app.el('#provider-test-msg').textContent, /连接失败/);
  assert.match(app.el('#provider-test-msg').textContent, /connection refused/);
  app.el('#provider-base-url').value = 'https://api.openai.com/v1';

  // Switch to another provider, pull model list (failure then success), multi-select and manual add.
  app.el('#provider-list .provider-item[data-edit-provider="claude"]').click();
  assert.equal(app.el('#provider-name').value, 'Claude');
  assert.equal(app.el('#provider-protocol').value, 'anthropic');
  assert.equal(app.el('#provider-base-url').value, 'https://api.anthropic.com');
  assert.match(app.el('#provider-key-state').textContent, /尚未保存密钥/);
  app.el('#provider-base-url').value = 'http://fail.invalid';
  app.el('#provider-models-pull').click();
  await app.tick(60);
  assert.match(app.el('#dream-providers-error').textContent, /无法连接模型服务/);
  app.el('#provider-base-url').value = 'https://api.anthropic.com';
  app.el('#provider-models-pull').click();
  await app.tick(60);
  const pullCall = lastCall(app, 'POST', '/api/dream/models');
  assert.ok(pullCall, 'pull must POST /api/dream/models');
  assert.equal(pullCall.body.provider_id, 'claude');
  assert.equal(pullCall.body.protocol, 'anthropic');
  assert.equal(pullCall.body.base_url, 'https://api.anthropic.com');
  assert.equal(pullCall.body.api_key_env, 'ANTHROPIC_API_KEY');
  assert.equal(pullCall.body.path, '/v1/messages');
  assert.ok(!('api_key' in pullCall.body), 'blank key must be omitted on pull');
  assert.match(app.el('#provider-test-msg').textContent, /已获取 3 个模型/);
  assert.equal(app.all('#provider-models-list input[data-provider-model]').length, 4, 'existing + pulled models');
  for (const model of ['model-a', 'model-b']) {
    const cb = app.el(`#provider-models-list input[data-provider-model][value="${model}"]`);
    assert.ok(cb, `pulled model ${model} should be listed`);
    cb.checked = true;
    cb.dispatchEvent(new app.window.Event('change'));
  }
  app.el('#provider-model-input').value = 'manual-x';
  app.el('#provider-model-add').click();
  const manualCb = app.el('#provider-models-list input[data-provider-model][value="manual-x"]');
  assert.ok(manualCb, 'manual model should be added to the list');
  assert.equal(manualCb.checked, true);

  // Typed key is sent to probe and save, but never rendered/echoed afterwards.
  app.el('#provider-api-key').value = 'sk-ant-test';
  app.el('#provider-test-btn').click();
  await app.tick(60);
  probeCall = lastCall(app, 'POST', '/api/dream/probe');
  assert.equal(probeCall.body.model, 'claude-sonnet-4', 'probe uses first selected model');
  assert.equal(probeCall.body.api_key, 'sk-ant-test');
  assert.equal(probeCall.body.provider_id, 'claude');

  app.el('#provider-save-btn').click();
  await app.tick(80);
  let saveCall = lastCall(app, 'POST', '/api/config');
  assert.deepEqual(Object.keys(saveCall.body), ['dreaming']);
  assert.deepEqual(Object.keys(saveCall.body.dreaming), ['providers'], 'provider save sends only providers');
  assert.equal(saveCall.body.dreaming.providers.length, 2);
  const savedClaude = saveCall.body.dreaming.providers.find((p) => p.id === 'claude');
  assert.equal(savedClaude.name, 'Claude');
  assert.equal(savedClaude.protocol, 'anthropic');
  assert.equal(savedClaude.base_url, 'https://api.anthropic.com');
  assert.equal(savedClaude.path, '/v1/messages');
  assert.equal(savedClaude.api_key_env, 'ANTHROPIC_API_KEY');
  assert.deepEqual(savedClaude.models, ['claude-sonnet-4', 'model-a', 'model-b', 'manual-x']);
  assert.equal(savedClaude.api_key, 'sk-ant-test');
  assert.equal('has_api_key' in savedClaude, false, 'has_api_key is read-only and never sent');
  const savedOpenai = saveCall.body.dreaming.providers.find((p) => p.id === 'openai');
  assert.ok(!('api_key' in savedOpenai), 'blank api_key omitted -> backend preserves stored key');
  assert.equal('has_api_key' in savedOpenai, false);
  assert.equal(app.el('#provider-api-key').value, '', 'typed key must be cleared after save');
  assert.match(app.el('#provider-key-state').textContent, /已保存密钥/);
  assert.match(app.el('#provider-test-msg').textContent, /端点已保存/);
  assert.ok(!app.el('#provider-list').textContent.includes('sk-ant-test'), 'secret must not be rendered');
  assert.equal(app.all('#provider-list .provider-item').length, 2);

  // Add a new provider via slug id, pull models, select one, save without api_key.
  app.el('#dream-provider-add').click();
  assert.equal(app.el('#provider-editor-title').textContent, '新增端点');
  assert.equal(app.el('#provider-name').value, '');
  app.el('#provider-name').value = 'Local';
  app.el('#provider-protocol').value = 'anthropic';
  app.el('#provider-protocol').dispatchEvent(new app.window.Event('change'));
  app.el('#provider-base-url').value = 'http://localhost:11434/v1';
  app.el('#provider-api-key-env').value = 'OLLAMA_API_KEY';
  app.el('#provider-models-pull').click();
  await app.tick(60);
  const localPull = lastCall(app, 'POST', '/api/dream/models');
  assert.equal(localPull.body.protocol, 'anthropic');
  assert.equal(localPull.body.path, '', 'protocol change drops the old path so backend default applies');
  const cbModelB = app.el('#provider-models-list input[data-provider-model][value="model-b"]');
  assert.ok(cbModelB);
  cbModelB.checked = true;
  cbModelB.dispatchEvent(new app.window.Event('change'));
  app.el('#provider-save-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  assert.equal(saveCall.body.dreaming.providers.length, 3);
  const savedLocal = saveCall.body.dreaming.providers.find((p) => p.id === 'local');
  assert.ok(savedLocal, 'new provider gets a slug id from its name');
  assert.equal(savedLocal.name, 'Local');
  assert.equal(savedLocal.protocol, 'anthropic');
  assert.equal(savedLocal.path, '', 'new provider path empty -> protocol default');
  assert.deepEqual(savedLocal.models, ['model-b']);
  assert.ok(!('api_key' in savedLocal), 'blank api_key omitted for new provider');
  assert.equal('has_api_key' in savedLocal, false);
  assert.equal(app.all('#provider-list .provider-item').length, 3);
  assert.equal(app.el('#provider-api-key').value, '');

  // Edit the existing built-in provider: name changes, stored key is preserved and not echoed.
  app.el('#provider-list .provider-item[data-edit-provider="openai"]').click();
  app.el('#provider-name').value = 'OpenAI 2';
  app.el('#provider-save-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  const editedOpenai = saveCall.body.dreaming.providers.find((p) => p.id === 'openai');
  assert.equal(editedOpenai.name, 'OpenAI 2');
  assert.deepEqual(editedOpenai.models, ['gpt-4o', 'o3-mini']);
  assert.ok(!('api_key' in editedOpenai));
  assert.match(app.el('#provider-key-state').textContent, /已保存密钥/);

  // Delete a non-active provider: its entry disappears and active selection is untouched.
  app.el('#provider-list .provider-item[data-edit-provider="claude"]').click();
  app.el('#provider-delete-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  assert.deepEqual(saveCall.body.dreaming.providers.map((p) => p.id).sort(), ['local', 'openai']);
  assert.equal(app.all('#provider-list .provider-item').length, 2);
  assert.equal(app.el('#dreaming-model-select').value, `openai::gpt-4o`);

  // Delete the active provider: selection falls back to direct/legacy mode without breaking the form.
  app.el('#provider-list .provider-item[data-edit-provider="openai"]').click();
  app.el('#provider-delete-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  assert.deepEqual(saveCall.body.dreaming.providers.map((p) => p.id), ['local']);
  assert.equal(app.all('#provider-list .provider-item').length, 1);
  assert.equal(app.el('#dreaming-model-select').value, '__legacy__');
  assert.equal(app.el('#dreaming-legacy-fields').hidden, false, 'deleted active provider falls back gracefully');
  assert.match(app.el('#dreaming-provider-summary').textContent, /1 个端点/);
  assert.equal(app.el('#dream-providers-error').textContent, '');

  // Closing the modal resets state.
  app.el('#dream-providers-close').click();
  assert.equal(app.el('#dream-providers-modal').hidden, true);
  assert.equal(app.el('#dream-providers-modal').classList.contains('on'), false);

  // No provider payload ever carries has_api_key, and no POST ever echoes a stored secret.
  for (const call of posts(app, '/api/config')) {
    const providers = call.body?.dreaming?.providers;
    if (!Array.isArray(providers)) continue;
    for (const provider of providers) assert.equal('has_api_key' in provider, false);
  }
});

test('Settings saves provider-backed active model, preset/custom effort, and deep model/effort mapping', async (t) => {
  const app = mountApp({
    lang: 'zh',
    providers: providerFixture(),
    dreaming: { llm: { provider_id: 'openai', model: 'gpt-4o', reasoning_effort: 'low' } },
  });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(60);

  // Initial provider-backed state: active model/effort shown, deep follows active, legacy hidden.
  assert.equal(app.el('#dreaming-model-select').value, `openai::gpt-4o`);
  assert.equal(app.el('#dreaming-effort').value, 'low');
  assert.equal(app.el('#dreaming-deep-model').value, '__follow__');
  assert.equal(app.el('#dreaming-deep-effort').value, '');
  assert.equal(app.el('#dreaming-legacy-fields').hidden, true);
  assert.equal(app.el('#dreaming-deep-effort-custom-field').hidden, true);
  assert.ok(app.el('#dreaming-model-select option[value="claude::claude-sonnet-4"]'), 'provider models are selectable');
  assert.match(app.el('#dreaming-model-select option[value="openai::gpt-4o"]').textContent, /OpenAI · gpt-4o/);

  // Switch active model to another provider, custom effort, and an explicit deep model/effort.
  pickOption(app, '#dreaming-model-select', 'Claude · claude-sonnet-4');
  app.el('#dreaming-deep-model').value = `openai::o3-mini`;
  app.el('#dreaming-deep-model').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-effort').value = '__custom__';
  app.el('#dreaming-effort').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, false);
  app.el('#dreaming-effort-custom').value = 'budget';
  app.el('#dreaming-deep-effort').value = 'xhigh';
  app.el('#dreaming-deep-effort').dispatchEvent(new app.window.Event('change'));

  app.el('#dreaming-save-btn').click();
  await app.tick(80);
  let saveCall = lastCall(app, 'POST', '/api/config');
  assert.ok(saveCall);
  assert.equal(saveCall.body.dreaming.enabled, false);
  assert.equal('api_key' in saveCall.body.dreaming.llm, false);
  assert.equal('has_api_key' in saveCall.body.dreaming.llm, false);
  assert.equal(saveCall.body.dreaming.llm.provider_id, 'claude');
  assert.equal(saveCall.body.dreaming.llm.model, 'claude-sonnet-4');
  assert.equal(saveCall.body.dreaming.llm.reasoning_effort, 'budget', 'custom short token accepted');
  assert.equal(saveCall.body.dreaming.llm.max_model_calls, 40);
  assert.equal(saveCall.body.dreaming.llm.max_tool_calls, 80);
  // Provider-backed selection sends only the selection + task budgets; backend resolves endpoint params.
  for (const key of ['protocol', 'base_url', 'path', 'api_key_env', 'timeout', 'temperature', 'context_tokens', 'max_output_tokens']) {
    assert.equal(key in saveCall.body.dreaming.llm, false, `provider mode must not send ${key}`);
  }
  assert.ok(saveCall.body.dreaming.deep_llm, 'explicit deep selection maps to deep_llm object');
  assert.equal(saveCall.body.dreaming.deep_llm.provider_id, 'openai');
  assert.equal(saveCall.body.dreaming.deep_llm.model, 'o3-mini');
  assert.equal(saveCall.body.dreaming.deep_llm.reasoning_effort, 'xhigh');
  assert.equal(saveCall.body.dreaming.deep_llm.max_model_calls, 40);
  assert.equal(saveCall.body.dreaming.deep_llm.max_tool_calls, 80);
  for (const key of ['protocol', 'base_url', 'path', 'api_key_env', 'context_tokens', 'max_output_tokens']) {
    assert.equal(key in saveCall.body.dreaming.deep_llm, false, `deep provider mode must not send ${key}`);
  }
  assert.equal('api_key' in saveCall.body.dreaming.deep_llm, false);
  assert.equal('has_api_key' in saveCall.body.dreaming.deep_llm, false);
  assert.equal(saveCall.body.dreaming.providers.length, 2);
  for (const provider of saveCall.body.dreaming.providers) {
    assert.equal('api_key' in provider, false);
    assert.equal('has_api_key' in provider, false);
  }
  assert.equal(app.el('#dreaming-save-msg').textContent, '已保存并生效');

  // Re-rendered from saved overrides: custom effort and deep selection stay selected.
  assert.equal(app.el('#dreaming-model-select').value, `claude::claude-sonnet-4`);
  assert.equal(app.el('#dreaming-effort').value, '__custom__');
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, false);
  assert.equal(app.el('#dreaming-effort-custom').value, 'budget');
  assert.equal(app.el('#dreaming-deep-model').value, `openai::o3-mini`);
  assert.equal(app.el('#dreaming-deep-effort').value, 'xhigh');
  assert.match(app.el('#engine-dreaming-summary').textContent, /Claude · claude-sonnet-4/);
  assert.match(app.el('#engine-dreaming-summary').textContent, /Deep: OpenAI · o3-mini/);

  // Deep follows the active model but overrides effort -> explicit deep_llm copy.
  app.el('#dreaming-deep-model').value = '__follow__';
  app.el('#dreaming-deep-model').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-deep-effort').value = 'high';
  app.el('#dreaming-deep-effort').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-save-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  assert.equal(saveCall.body.dreaming.llm.reasoning_effort, 'budget');
  assert.ok(saveCall.body.dreaming.deep_llm, 'deep effort override alone still maps to a deep_llm object');
  assert.equal(saveCall.body.dreaming.deep_llm.provider_id, 'claude');
  assert.equal(saveCall.body.dreaming.deep_llm.model, 'claude-sonnet-4');
  assert.equal(saveCall.body.dreaming.deep_llm.reasoning_effort, 'high');
  assert.equal(saveCall.body.dreaming.deep_llm.max_model_calls, 40);
  assert.equal(saveCall.body.dreaming.deep_llm.max_tool_calls, 80);
  assert.equal('protocol' in saveCall.body.dreaming.deep_llm, false);
  assert.equal('api_key' in saveCall.body.dreaming.deep_llm, false);
  assert.equal('has_api_key' in saveCall.body.dreaming.deep_llm, false);

  // Back to follow for deep + follow for active effort -> deep_llm null and empty effort.
  app.el('#dreaming-deep-model').value = '__follow__';
  app.el('#dreaming-deep-model').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-deep-effort').value = '';
  app.el('#dreaming-deep-effort').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-effort').value = '';
  app.el('#dreaming-effort').dispatchEvent(new app.window.Event('change'));
  app.el('#dreaming-save-btn').click();
  await app.tick(80);
  saveCall = lastCall(app, 'POST', '/api/config');
  assert.equal(saveCall.body.dreaming.deep_llm, null, 'follow current maps back to null');
  assert.equal(saveCall.body.dreaming.llm.reasoning_effort, '');
  assert.equal(saveCall.body.dreaming.llm.provider_id, 'claude');
  assert.equal(saveCall.body.dreaming.llm.model, 'claude-sonnet-4');
  assert.equal(app.el('#dreaming-deep-model').value, '__follow__');
  assert.equal(app.el('#dreaming-deep-effort').value, '');
  assert.equal(app.el('#dreaming-effort').value, '');
  assert.equal(app.el('#dreaming-effort-custom-field').hidden, true);
});

test('Deep Dreaming launch modal: clean flow with per-run model/effort overrides only when chosen, no hardcoded budgets, defaults permissions', async (t) => {
  const app = mountApp({
    lang: 'zh',
    providers: providerFixture(),
    dreaming: { llm: { provider_id: 'openai', model: 'gpt-4o', reasoning_effort: 'low' } },
  });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(60);

  // Open the launch modal (not the old config modal).
  app.el('#dream-open-btn').click();
  assert.equal(app.el('#dream-launch-modal').hidden, false);
  assert.equal(app.el('#dream-launch-modal').classList.contains('on'), true);
  assert.equal(app.el('#dream-cfg-advanced'), null, 'old advanced budget block is gone');
  for (const id of ['dream-cfg-global', 'dream-cfg-cross', 'dream-cfg-current', 'dream-cfg-max-model',
    'dream-cfg-max-tool', 'dream-cfg-context', 'dream-cfg-output']) {
    assert.equal(app.el('#' + id), null, `old #${id} must be removed from the launch modal`);
  }
  assert.ok(app.el('#dream-cfg-project option[value="*"]'));
  assert.ok(app.el('#dream-cfg-project option[value="alpha-proj"]'));
  assert.equal(app.el('#dream-cfg-project').value, '*');
  assert.equal(app.el('#dream-cfg-mode').value, 'all');
  assert.equal(app.el('#dream-cfg-after-field').hidden, true);
  assert.equal(app.el('#dream-cfg-before-field').hidden, true);
  assert.equal(app.el('#dream-cfg-model').value, '__follow__');
  assert.match(app.el('#dream-cfg-model option[value="__follow__"]').textContent, /跟随当前设置 · OpenAI · gpt-4o/);
  assert.ok(app.el('#dream-cfg-model option[value="claude::claude-sonnet-4"]'), 'provider models available per run');
  assert.equal(app.el('#dream-cfg-effort').value, '');
  assert.deepEqual([...app.el('#dream-cfg-effort').options].map((o) => o.value),
    ['', 'off', 'low', 'medium', 'high', 'xhigh', 'max', '__custom__']);
  assert.equal(app.el('#dream-cfg-effort-custom-field').hidden, true);
  assert.equal(app.el('#dream-cfg-start').classList.contains('ems-'), false); // buttons keep btn classes

  // Escape closes without hitting estimate/run endpoints.
  app.window.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(app.el('#dream-launch-modal').hidden, true);
  assert.equal(app.el('#dream-launch-modal').classList.contains('on'), false);
  assert.equal(posts(app, '/api/dream/estimate').length, 0);
  assert.equal(posts(app, '/api/dream/runs').length, 0);

  // Reopen: default project ("*") estimate sends only scope + suggested permissions, no budgets/overrides.
  app.el('#dream-open-btn').click();
  app.el('#dream-cfg-estimate-btn').click();
  await app.tick(60);
  let estCall = lastCall(app, 'POST', '/api/dream/estimate');
  assert.ok(estCall);
  assert.deepEqual(estCall.body, {
    current_project: '*',
    mode: 'all',
    allow_global_prefs: true,
    cross_project_read: false,
    modify_current_project: true,
  });
  for (const key of ['max_model_calls', 'max_tool_calls', 'context_tokens', 'max_output_tokens',
    'provider_id', 'model', 'reasoning_effort', 'custom_prompt']) {
    assert.ok(!(key in estCall.body), `follow/default estimate must omit ${key}`);
  }
  assert.match(app.el('#dream-cfg-estimate').textContent, /预计事件：7 条/);
  assert.match(app.el('#dream-cfg-estimate').textContent, /alpha-proj: 5/);
  assert.equal(app.el('#dream-cfg-estimate').style.display, '');

  // Explicit project + range + prompt, still following settings: no overrides sent.
  app.el('#dream-cfg-project').value = 'alpha-proj';
  app.el('#dream-cfg-project').dispatchEvent(new app.window.Event('change'));
  app.el('#dream-cfg-mode').value = 'range';
  app.el('#dream-cfg-mode').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dream-cfg-after-field').hidden, false);
  assert.equal(app.el('#dream-cfg-before-field').hidden, false);
  app.el('#dream-cfg-prompt').value = '重点看决策';
  app.el('#dream-cfg-estimate-btn').click();
  await app.tick(60);
  estCall = lastCall(app, 'POST', '/api/dream/estimate');
  assert.deepEqual(estCall.body, {
    current_project: 'alpha-proj',
    mode: 'range',
    allow_global_prefs: false,
    cross_project_read: false,
    modify_current_project: true,
    custom_prompt: '重点看决策',
  });

  // Per-run overrides: pick model + preset effort -> only these three keys are added.
  pickOption(app, '#dream-cfg-model', 'Claude · claude-sonnet-4');
  app.el('#dream-cfg-effort').value = 'high';
  app.el('#dream-cfg-effort').dispatchEvent(new app.window.Event('change'));
  app.el('#dream-cfg-estimate-btn').click();
  await app.tick(60);
  estCall = lastCall(app, 'POST', '/api/dream/estimate');
  assert.equal(estCall.body.current_project, 'alpha-proj');
  assert.equal(estCall.body.provider_id, 'claude');
  assert.equal(estCall.body.model, 'claude-sonnet-4');
  assert.equal(estCall.body.reasoning_effort, 'high');
  assert.equal(estCall.body.custom_prompt, '重点看决策');
  assert.equal(estCall.body.allow_global_prefs, false);
  assert.equal(estCall.body.cross_project_read, false);
  assert.equal(estCall.body.modify_current_project, true);
  for (const key of ['max_model_calls', 'max_tool_calls', 'context_tokens', 'max_output_tokens']) {
    assert.ok(!(key in estCall.body), `budgets must not be hardcoded in #${key}`);
  }

  // Custom effort short token is sent per run too.
  app.el('#dream-cfg-effort').value = '__custom__';
  app.el('#dream-cfg-effort').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dream-cfg-effort-custom-field').hidden, false);
  app.el('#dream-cfg-effort-custom').value = 'turbo';
  app.el('#dream-cfg-start').click();
  await app.tick(120);
  const runCall = lastCall(app, 'POST', '/api/dream/runs');
  assert.ok(runCall, 'start must POST /api/dream/runs');
  assert.equal(runCall.body.current_project, 'alpha-proj');
  assert.equal(runCall.body.mode, 'range');
  assert.equal(runCall.body.allow_global_prefs, false);
  assert.equal(runCall.body.cross_project_read, false);
  assert.equal(runCall.body.modify_current_project, true);
  assert.equal(runCall.body.provider_id, 'claude');
  assert.equal(runCall.body.model, 'claude-sonnet-4');
  assert.equal(runCall.body.reasoning_effort, 'turbo');
  assert.equal(runCall.body.custom_prompt, '重点看决策');
  for (const key of ['max_model_calls', 'max_tool_calls', 'context_tokens', 'max_output_tokens']) {
    assert.ok(!(key in runCall.body), `run must not hardcode ${key}`);
  }
  assert.equal(app.el('#dream-launch-modal').hidden, true);
  assert.match(app.el('#toast').textContent, /Deep Dreaming 已完成/);
  assert.match(app.el('#dream-run-panel').textContent, /#9/);
});

test('Claims review (confirm sends version, detail modal, filter) and run actions (apply, rollback, resume, follow-up)', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  app.window.confirm = () => true;
  await app.tick();
  app.el('#tab-dreaming').classList.add('on'); // ensure target present before click
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);

  // Default filter groups pending/candidate/proposed and the matching claim renders.
  assert.equal(app.el('#dream-claims-filter').value, 'open');
  const claimsCall = app.fetchCalls.filter((c) => c.path === '/api/dream/claims').at(-1);
  assert.ok(decodeURIComponent(claimsCall.url).includes('statuses=pending,candidate,proposed'));
  assert.equal(app.el('#dream-claims-count').textContent, '1');
  assert.match(app.el('#dream-claims-list').textContent, /优先复现再修改/);
  assert.doesNotMatch(app.el('#dream-claims-list').textContent, /已确认条目/);

  // Confirm posts the rendered version.
  app.el('[data-claim-action="confirm"]').click();
  await app.tick(80);
  const confirmCall = lastCall(app, 'POST', '/api/dream/claims/c1/confirm');
  assert.ok(confirmCall);
  assert.deepEqual(confirmCall.body, { version: 3 });
  assert.match(app.el('#toast').textContent, /已确认条目/);
  assert.equal(app.el('#dream-claims-filter').value, 'open', 'filter stays on the default group after refresh');
  assert.equal(app.el('#dream-claims-count').textContent, '0');

  // Switch to all statuses, then open the claim detail modal.
  app.setClaims(defaultClaims());
  app.el('#dream-claims-filter').value = 'all';
  app.el('#dream-claims-filter').dispatchEvent(new app.window.Event('change'));
  await app.tick(60);
  assert.equal(app.el('#dream-claims-count').textContent, '2');
  app.el('[data-claim-action="details"]').click();
  await app.tick(60);
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), true);
  assert.equal(app.el('#archive-detail-title').textContent, '认知条目详情');
  assert.match(app.el('#archive-detail-body').textContent, /优先复现再修改/);
  assert.match(app.el('#archive-detail-body').textContent, /版本历史/);
  app.el('#archive-detail-close').click();
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), false);

  // Run panel actions for a failed run with applied changes and an open proposal.
  const panel = app.el('#dream-run-panel');
  assert.equal(app.el('#dream-status-pill').textContent, '失败');
  for (const action of ['open-run', 'resume', 'rollback', 'followup', 'rerun']) {
    assert.ok(panel.querySelector(`[data-dream-action="${action}"]`), `missing panel action ${action}`);
  }

  // Rollback from the panel.
  panel.querySelector('[data-dream-action="rollback"]').click();
  await app.tick(60);
  const rollbackCall = lastCall(app, 'POST', '/api/dream/runs/8/rollback');
  assert.ok(rollbackCall);
  assert.ok(rollbackCall.body.idempotency_key);
  assert.match(app.el('#toast').textContent, /已回滚/);

  // Resume from the panel (mock turns the run ok).
  app.el('#dream-run-panel [data-dream-action="resume"]').click();
  await app.tick(60);
  const resumeCall = lastCall(app, 'POST', '/api/dream/runs/8/resume');
  assert.ok(resumeCall);
  assert.deepEqual(resumeCall.body, {});
  assert.match(app.el('#toast').textContent, /已继续 Deep Dreaming/);

  // Follow-up dialog: empty question is rejected locally; real question posts revision + question.
  app.setRuns([deepRun()]);
  app.el('#dream-claims-refresh').click();
  await app.tick(80);
  app.el('#dream-run-panel [data-dream-action="followup"]').click();
  await app.tick(30);
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), true);
  assert.ok(app.el('#dream-followup-question'));
  app.el('#dream-followup-send').click();
  assert.match(app.el('#dream-followup-err').textContent, /请输入追问内容/);
  app.el('#dream-followup-question').value = '最近一次纠正是否矛盾？';
  app.el('#dream-followup-send').click();
  await app.tick(100);
  const followupCall = lastCall(app, 'POST', '/api/dream/runs/8/followup');
  assert.ok(followupCall);
  assert.deepEqual(followupCall.body, { revision: 3, question: '最近一次纠正是否矛盾？' });
  assert.match(app.el('#toast').textContent, /Follow-up 已生成新提案版本/);
  // Follow-up reopens the run detail modal with the regenerated proposal.
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), true);
  assert.match(app.el('#archive-detail-body').textContent, /跟进后的新文本/);
  assert.match(app.el('#archive-detail-body').textContent, /整理发现/);

  // Quick accept applies the open proposal with revision + idempotency key.
  const quick = app.el('[data-proposal-quick="accept"]');
  assert.ok(quick);
  quick.click();
  await app.tick(120);
  const applyCall = lastCall(app, 'POST', '/api/dream/runs/8/apply');
  assert.ok(applyCall);
  assert.equal(applyCall.body.revision, 4);
  assert.ok(applyCall.body.idempotency_key);
  assert.deepEqual(applyCall.body.decisions, [{ claim_id: 'c1', action: 'accept' }]);
  assert.match(app.el('#toast').textContent, /提案已处理/);
  assert.match(app.el('#archive-detail-body').textContent, /已接受/);
});

test('Incremental organize: button refreshes on success, shows short skipped note, surfaces busy/model errors, merges 404', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);

  const btn = app.el('#dream-incremental-btn');
  assert.ok(btn);
  assert.equal(btn.textContent.trim(), '整理新增');
  assert.equal(app.el('#dream-incremental-notice').style.display, 'none');
  assert.equal(app.el('#dream-incremental-error').style.display, 'none');
  // Deep start / settings remain in the action bar.
  assert.ok(app.el('#dream-open-btn') || app.el('[data-dream-start]'));
  assert.ok(app.el('#dream-settings-btn'));

  const countCalls = (path, method) => app.fetchCalls.filter((c) => c.path === path && c.method === method).length;
  const before = {
    claims: countCalls('/api/dream/claims', 'GET'),
    runs: countCalls('/api/dream/runs', 'GET'),
    status: countCalls('/api/dream/status', 'GET'),
  };
  btn.click();
  await app.tick(120);
  const incCall = lastCall(app, 'POST', '/api/dream/incremental');
  assert.ok(incCall);
  assert.deepEqual(incCall.body, {});
  assert.match(app.el('#toast').textContent, /已整理新增记忆/);
  assert.equal(app.el('#dream-incremental-notice').style.display, 'none');
  assert.equal(app.el('#dream-incremental-error').style.display, 'none');
  assert.ok(countCalls('/api/dream/claims', 'GET') > before.claims, 'claims refreshed after incremental');
  assert.ok(countCalls('/api/dream/runs', 'GET') > before.runs, 'runs refreshed after incremental');
  assert.ok(countCalls('/api/dream/status', 'GET') > before.status, 'status refreshed after incremental');
  assert.equal(btn.disabled, false);
  assert.equal(btn.textContent.trim(), '整理新增');

  // Quiet skipped notes: one short line, no error block, no toast.
  app.setIncremental({ ok: true, status: 'noop', skipped: 'no-changes', runs: [] });
  btn.click();
  await app.tick(110);
  assert.equal(app.el('#dream-incremental-notice').style.display, '');
  assert.equal(app.el('#dream-incremental-notice').textContent.trim(), '没有待整理的新内容');
  assert.equal(app.el('#dream-incremental-error').style.display, 'none');

  app.setIncremental({ ok: true, status: 'unavailable', skipped: 'llm-unavailable', runs: [] });
  btn.click();
  await app.tick(110);
  assert.equal(app.el('#dream-incremental-notice').textContent.trim(), '未配置模型');
  assert.equal(app.el('#dream-incremental-error').style.display, 'none');

  // Upstream/model failures show a single error line without the notice.
  app.setIncrementalError({ status: 502, error: 'upstream timeout' });
  btn.click();
  await app.tick(110);
  assert.equal(app.el('#dream-incremental-error').style.display, '');
  assert.match(app.el('#dream-incremental-error-text').textContent, /模型调用失败：.*upstream timeout/);
  assert.equal(app.el('#dream-incremental-notice').style.display, 'none');
  assert.equal(btn.disabled, false);
  assert.equal(btn.textContent.trim(), '整理新增');

  // 409 busy reports one concise line and refreshes dream state.
  const runsBeforeBusy = countCalls('/api/dream/runs', 'GET');
  app.setIncrementalError({ status: 409, error: 'busy' });
  btn.click();
  await app.tick(120);
  assert.equal(app.el('#dream-incremental-error').style.display, '');
  assert.match(app.el('#dream-incremental-error-text').textContent, /已有整理任务正在运行/);
  assert.ok(countCalls('/api/dream/runs', 'GET') > runsBeforeBusy, 'busy refreshes dream state');

  // 404 merges into the single missing-endpoint hint, no duplicate incremental error.
  const missing = mountApp({ lang: 'zh', dream404: true });
  t.after(() => missing.close());
  await missing.tick(60);
  missing.el('nav button[data-tab="dreaming"]').click();
  await missing.tick(80);
  missing.el('#dream-incremental-btn').click();
  await missing.tick(100);
  assert.ok(lastCall(missing, 'POST', '/api/dream/incremental'));
  assert.equal(missing.el('#dream-error').style.display, '');
  assert.match(missing.el('#dream-error-text').textContent, /尚未启用梦境接口/);
  assert.equal(missing.el('#dream-incremental-error').style.display, 'none');
  assert.equal(missing.el('#dream-incremental-notice').style.display, 'none');
});

test('Claim reject/revise send rendered versions, reject reason, and show conversation in detail/revise', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);

  // Detail: collapsed conversation by default, with ordered roles/reasoning/tool calls.
  app.el('#dream-claims-list [data-claim-id="c1"] [data-claim-action="details"]').click();
  await app.tick(80);
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), true);
  let convo = app.el('#archive-detail-body details[data-conversation="claim"]');
  assert.ok(convo, 'claim detail shows a conversation disclosure');
  assert.equal(convo.open, false, 'conversation is collapsed by default');
  const convoText = convo.textContent;
  assert.match(convoText, /系统提示：整理记忆/);
  assert.match(convoText, /用户问题：最近有哪些决定？/);
  assert.match(convoText, /我先看看事件。/);
  assert.match(convoText, /思考过程/);
  assert.match(convoText, /需要检索相关事件/);
  assert.match(convoText, /工具调用/);
  assert.match(convoText, /search_events/);
  assert.match(convoText, /\{"query":"决定","limit":5\}/);
  assert.ok(convo.querySelectorAll('.ems-conversation-msg').length >= 4);
  assert.equal(app.el('#archive-detail-body').textContent.includes('undefined'), false);

  // Revise: opens the conversation + input; version sent is the rendered one (3).
  app.el('#archive-detail-body [data-claim-revise]').click();
  await app.tick(20);
  convo = app.el('#archive-detail-body details[data-conversation="claim-revise"]');
  assert.ok(convo);
  assert.equal(convo.open, false, 'revise mode keeps the conversation context collapsed by default');
  const input = app.el('#claim-revise-input');
  const submit = app.el('[data-claim-revise-submit]');
  assert.equal(submit.disabled, true, 'empty revision notes cannot be submitted');
  input.value = '请更简洁';
  input.dispatchEvent(new app.window.Event('input'));
  assert.equal(submit.disabled, false);
  submit.click();
  await app.tick(120);
  const reviseCall = lastCall(app, 'POST', '/api/dream/claims/c1/revise');
  assert.ok(reviseCall);
  assert.deepEqual(reviseCall.body, { version: 3, question: '请更简洁' });
  const revisedBody = app.el('#archive-detail-body').textContent;
  assert.match(revisedBody, /修订后：请更简洁/);
  assert.match(revisedBody, /版本 4/);
  assert.ok(app.el('#archive-detail-body [data-claim-revise-reply]'));
  assert.match(app.el('#archive-detail-body [data-claim-revise-reply]').textContent, /已按意见重改，待你确认/);
  const revisedConvo = app.el('#archive-detail-body details[data-conversation="claim-revise"]').textContent;
  assert.match(revisedConvo, /已按意见重改，待你确认/, 'revision refreshes the conversation');

  // Stale reject from the still-open modal sends the rendered v4, gets 409, reloads the newer v5.
  const staleClaims = defaultClaims();
  staleClaims[0].version = 5;
  staleClaims[0].text = '先到先得的新版本';
  app.setClaims(staleClaims);
  app.el('#archive-detail-body [data-claim-reject]').click();
  await app.tick(20);
  const modalReason = app.el('#archive-detail-body [data-claim-reject-reason]');
  modalReason.value = '证据不足';
  modalReason.dispatchEvent(new app.window.Event('input'));
  app.el('#archive-detail-body [data-claim-reject-confirm-submit]').click();
  await app.tick(120);
  const staleReject = lastCall(app, 'POST', '/api/dream/claims/c1/reject');
  assert.deepEqual(staleReject.body, { version: 4, reason: '证据不足' });
  assert.match(app.el('#archive-detail-body [data-claim-error]').textContent, /版本已过期，条目已被更新，请刷新后重试。/);
  assert.match(app.el('#archive-detail-body').textContent, /先到先得的新版本/);
  assert.match(app.el('#archive-detail-body').textContent, /版本 5/);
  app.el('#archive-detail-close').click();
  await app.tick(20);

  // Refresh list (filter change) -> row now rendered at v5; reject with reason uses v5.
  app.el('#dream-claims-filter').value = 'all';
  app.el('#dream-claims-filter').dispatchEvent(new app.window.Event('change'));
  await app.tick(100);
  const row = app.el('#dream-claims-list [data-claim-id="c1"]');
  assert.equal(row.dataset.claimVersion, '5');
  row.querySelector('[data-claim-action="reject"]').click();
  await app.tick(20);
  const rowReject = app.el('#dream-claims-list [data-claim-reject-confirm]');
  assert.ok(rowReject);
  const rowReason = rowReject.querySelector('[data-claim-reject-reason]');
  rowReason.value = '证据不足';
  rowReason.dispatchEvent(new app.window.Event('input'));
  rowReject.querySelector('[data-claim-reject-confirm-submit]').click();
  await app.tick(120);
  const rejectCall = lastCall(app, 'POST', '/api/dream/claims/c1/reject');
  assert.deepEqual(rejectCall.body, { version: 5, reason: '证据不足' });
  assert.match(app.el('#toast').textContent, /已驳回/);

  // Rejected status label and filter; rejected entry leaves the pending queue.
  const rejectedOption = [...app.el('#dream-claims-filter').options].find((o) => o.value === 'rejected');
  assert.ok(rejectedOption, 'filter offers rejected');
  assert.equal(rejectedOption.textContent, '已驳回');
  assert.match(app.el('#dream-claims-list').textContent, /已驳回/);
  app.el('#dream-claims-filter').value = 'rejected';
  app.el('#dream-claims-filter').dispatchEvent(new app.window.Event('change'));
  await app.tick(100);
  assert.ok(app.el('#dream-claims-list [data-claim-id="c1"]'));
  assert.equal(app.el('#dream-claims-list').textContent.includes('已确认条目'), false);

  // A claim with no run shows the quiet empty conversation state, still collapsed.
  app.el('#dream-claims-filter').value = 'all';
  app.el('#dream-claims-filter').dispatchEvent(new app.window.Event('change'));
  await app.tick(100);
  app.el('#dream-claims-list [data-claim-id="c2"] [data-claim-action="details"]').click();
  await app.tick(80);
  const emptyConvo = app.el('#archive-detail-body details[data-conversation="claim"]');
  assert.ok(emptyConvo);
  assert.equal(emptyConvo.open, false);
  assert.match(emptyConvo.textContent, /暂无对话记录/);
});

test('Run detail shows conversation in its own collapsed section', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);
  // Open the deep run from the run panel or ops list.
  const openRun = app.el('#dreaming-ops-list [data-open-dream-run="8"]') || app.el('[data-open-dream-run="8"]');
  assert.ok(openRun);
  openRun.click();
  await app.tick(80);
  const convo = app.el('#archive-detail-body details[data-conversation="run"]');
  assert.ok(convo, 'run detail includes conversation disclosure');
  assert.equal(convo.open, false, 'run conversation is collapsed by default');
  assert.match(convo.textContent, /search_events/);
  assert.match(convo.textContent, /工具调用/);
  assert.match(convo.textContent, /系统提示：整理记忆/);
  // Manually expand for reading.
  convo.open = true;
  assert.equal(convo.open, true);
});

test('Provider manager advanced JSON edits endpoint params, validates, and clears saved key', async (t) => {
  const app = mountApp({
    lang: 'zh', providers: providerFixture(),
    dreaming: { llm: { provider_id: 'openai', model: 'gpt-4o' } },
  });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(60);
  app.el('#dreaming-providers-btn').click();
  await app.tick(30);
  app.el('#provider-list .provider-item[data-edit-provider="openai"]').click();
  await app.tick(20);

  assert.equal(app.el('#provider-path').value, '/chat/completions', 'endpoint path is a regular input');
  assert.equal(app.el('#provider-timeout').value, '120');
  assert.equal(app.el('#provider-temperature').value, '0.2');
  assert.equal(app.el('#provider-advanced').open, false, 'advanced config is collapsed by default');
  const rawInput = app.el('#provider-advanced-json');
  const initialAdvanced = JSON.parse(rawInput.value);
  assert.deepEqual(initialAdvanced, {}, 'JSON box only holds extra_body');

  // Core visual fields: context/output budgets + default effort.
  app.el('#provider-context-tokens').value = '131072';
  app.el('#provider-max-output-tokens').value = '4096';
  app.el('#provider-reasoning-effort').value = 'high';
  // Advanced config: regular path/timeout/temperature inputs plus extra_body JSON.
  app.el('#provider-advanced').open = true;
  const nextAdvanced = {
    path: '/custom/chat/completions', timeout: 90, temperature: 0.7,
    extra_body: { top_p: 0.9, reasoning: { effort: 'high' } },
  };
  app.el('#provider-path').value = nextAdvanced.path;
  app.el('#provider-timeout').value = String(nextAdvanced.timeout);
  app.el('#provider-temperature').value = String(nextAdvanced.temperature);
  rawInput.value = JSON.stringify(nextAdvanced.extra_body);
  app.el('#provider-save-btn').click();
  await app.tick(100);
  let saveCall = lastCall(app, 'POST', '/api/config');
  let saved = saveCall.body.dreaming.providers.find((p) => p.id === 'openai');
  assert.equal(saved.path, '/custom/chat/completions');
  assert.equal(saved.timeout, 90);
  assert.equal(saved.temperature, 0.7);
  assert.deepEqual(saved.extra_body, nextAdvanced.extra_body);
  assert.equal(saved.context_tokens, 131072);
  assert.equal(saved.max_output_tokens, 4096);
  assert.equal(saved.reasoning_effort, 'high');
  assert.ok(!('api_key' in saved));
  assert.ok(!('has_api_key' in saved));
  assert.ok(!('clear_api_key' in saved));
  assert.equal(app.el('#provider-api-key').value, '');
  assert.match(app.el('#provider-test-msg').textContent, /端点已保存/);

  // Probe uses the saved advanced values.
  app.el('#provider-test-btn').click();
  await app.tick(100);
  const probeCall = lastCall(app, 'POST', '/api/dream/probe');
  assert.equal(probeCall.body.path, '/custom/chat/completions');
  assert.equal(probeCall.body.timeout, 90);
  assert.equal(probeCall.body.temperature, 0.7);
  assert.deepEqual(probeCall.body.extra_body, nextAdvanced.extra_body);
  assert.equal(probeCall.body.model, 'gpt-4o');

  // Collapsed advanced section keeps the previous endpoint values untouched.
  app.el('#provider-advanced').open = false;
  app.el('#provider-save-btn').click();
  await app.tick(100);
  saveCall = lastCall(app, 'POST', '/api/config');
  saved = saveCall.body.dreaming.providers.find((p) => p.id === 'openai');
  assert.equal(saved.path, '/custom/chat/completions');
  assert.equal(saved.timeout, 90);
  assert.equal(saved.temperature, 0.7);
  assert.deepEqual(saved.extra_body, nextAdvanced.extra_body);

  // Invalid extra_body JSON blocks saving without a config POST.
  const postsBefore = app.fetchCalls.filter((c) => c.path === '/api/config' && c.method === 'POST').length;
  app.el('#provider-advanced').open = true;
  rawInput.value = '{bad';
  app.el('#provider-save-btn').click();
  await app.tick(30);
  assert.match(app.el('#dream-providers-error').textContent, /额外请求参数不是合法 JSON/);
  assert.equal(app.fetchCalls.filter((c) => c.path === '/api/config' && c.method === 'POST').length, postsBefore);
  rawInput.value = '[]';
  app.el('#provider-save-btn').click();
  await app.tick(30);
  assert.match(app.el('#dream-providers-error').textContent, /额外请求参数必须是 JSON 对象/);
  assert.equal(app.fetchCalls.filter((c) => c.path === '/api/config' && c.method === 'POST').length, postsBefore);

  // Clear saved secret: button toggles, payload uses clear_api_key and never echoes a key.
  rawInput.value = JSON.stringify(nextAdvanced.extra_body);
  app.el('#provider-advanced').open = false;
  const clearBtn = app.el('#provider-clear-key-btn');
  assert.ok(clearBtn);
  assert.equal(clearBtn.hidden, false);
  assert.match(app.el('#provider-key-state').textContent, /已保存密钥/);
  clearBtn.click();
  assert.equal(app.el('#provider-key-state').textContent, '保存后将清除已保存密钥');
  assert.equal(clearBtn.textContent.trim(), '取消清除密钥');
  app.el('#provider-save-btn').click();
  await app.tick(100);
  saveCall = lastCall(app, 'POST', '/api/config');
  saved = saveCall.body.dreaming.providers.find((p) => p.id === 'openai');
  assert.equal(saved.clear_api_key, true);
  assert.ok(!('api_key' in saved));
  for (const p of saveCall.body.dreaming.providers) {
    assert.ok(!('api_key' in p));
    assert.ok(!('has_api_key' in p));
  }
  assert.match(app.el('#provider-key-state').textContent, /尚未保存密钥/);
  assert.equal(app.el('#provider-clear-key-btn').hidden, true);
  assert.equal(app.el('#provider-api-key').value, '');
  assert.equal(app.el('#dream-providers-modal').textContent.includes('sk-'), false);
});

test('Settings -> maintenance hosts notices and edge clearing controls moved out of Archive', async (t) => {
  const app = mountApp({
    lang: 'zh',
    stats: {
      failures: {
        count: 2,
        last: [{ ts: 1700000000, reason: 'unparsable', detail: 'bad json', session: 'sess-1' }],
      },
    },
  });
  t.after(() => app.close());
  await app.tick(80);
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(80);
  const settings = app.el('#tab-settings');
  const archive = app.el('#tab-archive');
  assert.ok(app.el('#settings-maintenance-card'));
  for (const id of ['settings-maintenance-card', 'notice-card', 'notice-clear', 'notices', 'edges-clear', 'edges-msg']) {
    assert.ok(settings.querySelector(`#${id}`), `settings hosts #${id}`);
    assert.equal(archive.querySelector(`#${id}`), null, `archive no longer hosts #${id}`);
  }
  assert.match(app.el('#settings-maintenance-card').textContent, /维护与重建/);
  assert.match(app.el('#settings-maintenance-card').textContent, /重算全部向量/);
  assert.match(app.el('#settings-maintenance-card').textContent, /回合记忆抽取失败/);
  assert.match(app.el('#settings-maintenance-card').textContent, /清空连边并立即重跑/);
  // Failure notice is visible and lists the failed round.
  assert.equal(app.el('#notice-card').style.display, '');
  assert.match(app.el('#notice-count').textContent, /（2 次）/);
  assert.match(app.el('#notices').textContent, /输出无法解析/);
  assert.match(app.el('#notices').textContent, /bad json/);

  // Clear edges posts rerun:true to the same endpoint and reports inline.
  app.window.confirm = () => true;
  app.el('#edges-clear').click();
  await app.tick(120);
  const edgesCall = lastCall(app, 'POST', '/api/edges/clear');
  assert.ok(edgesCall);
  assert.deepEqual(edgesCall.body, { rerun: true });
  assert.match(app.el('#edges-msg').textContent, /已清空 5 条边、9 对判定记录；游标归零/);
  assert.equal(app.el('#edges-clear').disabled, false);

  // Clear notices posts and refreshes the hidden failure card.
  app.el('#notice-clear').click();
  await app.tick(120);
  const noticeCall = lastCall(app, 'POST', '/api/notices/clear');
  assert.ok(noticeCall);
  assert.deepEqual(noticeCall.body, {});
  assert.match(app.el('#toast').textContent, /已清除 2 条警告/);
  assert.equal(app.el('#notice-card').style.display, 'none');
});

test('All /api/dream/* 404 -> one unified error on Dreaming (zh + en), unavailable placeholders, retry recovers; Archive unaffected', async (t) => {
  for (const lang of ['zh', 'en']) {
    const app = mountApp({ lang, dream404: true });
    t.after(() => app.close());
    await app.tick(40);
    // Archive rendered normally despite missing Dreaming API.
    assert.match(app.el('#archive-pref-list').textContent, /结论先行/);
    app.el('nav button[data-tab="dreaming"]').click();
    await app.tick(80);

    assert.equal(app.all('#dream-error').length, 1);
    assert.equal(app.el('#dream-error').style.display, '');
    const msg = app.el('#dream-error-text').textContent;
    if (lang === 'zh') {
      assert.equal(msg, '当前后台服务尚未启用梦境接口，请重启或更新后台服务');
    } else {
      assert.equal(msg, 'Dreaming endpoints are not enabled in the running service yet — restart or update the background service.');
    }
    // One merged error: no per-section .archive-error duplicates; each list shows one unavailable placeholder.
    assert.equal(app.el('#dream-claims-list').querySelector('.archive-error'), null);
    assert.equal(app.el('#dream-ops-list').querySelector('.archive-error'), null);
    assert.equal(app.el('#dream-run-panel').querySelector('.archive-error'), null);
    assert.equal(app.el('#dream-claims-list').textContent.trim(), lang === 'zh' ? '梦境数据暂不可用。' : 'Dreaming data is unavailable.');
    assert.equal(app.el('#dream-ops-list').textContent.trim(), lang === 'zh' ? '梦境数据暂不可用。' : 'Dreaming data is unavailable.');
    assert.equal(app.el('#dream-run-panel').textContent.trim(), lang === 'zh' ? '梦境数据暂不可用。' : 'Dreaming data is unavailable.');
    assert.equal(app.el('#dream-status-pill').textContent, '—');
    assert.equal(app.el('#dream-claims-count').textContent, '0');
    assert.equal(app.el('#dream-claims-filter').value, 'open');
    // Retry button is visible next to the single message.
    assert.equal(app.el('#dream-error-retry').offsetParent === null && app.el('#dream-error').hidden, false);

    // Backend recovers -> retry clears the single error and renders empty states.
    app.setDream404(false);
    app.el('#dream-error-retry').click();
    await app.tick(90);
    assert.equal(app.el('#dream-error').style.display, 'none');
    assert.equal(app.el('#dream-error-text').textContent.length > 0, true);
    // Backend recovers: the merged error clears and real data renders again (default mock: pending claim c1 + deep run #8).
    assert.equal(app.el('#dream-claims-list').querySelector('.archive-error'), null);
    assert.ok(app.el('#dream-claims-list').textContent.includes('优先复现再修改'));
    assert.ok(app.el('#dream-run-panel').textContent.includes('#8'));
    assert.ok(app.el('#dream-ops-queue').textContent.includes(lang === 'zh' ? '已启用' : 'Enabled'));
    assert.ok(app.el('#dream-ops-list').textContent.includes('#8'));
    for (const sel of ['#dream-claims-list', '#dream-run-panel', '#dream-ops-list']) {
      assert.equal(app.el(sel).textContent.includes(lang === 'zh' ? '梦境数据暂不可用。' : 'Dreaming data is unavailable.'), false, sel + ' must leave the unavailable placeholder');
    }
  }
});

test('All static and template-generated form controls use unified ems classes', () => {
  const scan = (source, name) => {
    const tagRe = /<(input|select|textarea|label)\b[^>]*>/g;
    for (const m of source.matchAll(tagRe)) {
      const tag = m[0];
      const cls = (tag.match(/class="([^"]*)"/) || [])[1] || '';
      const line = source.slice(0, m.index).split('\n').length;
      if (m[1] === 'label') {
        assert.match(cls, /\bems-(label|check)\b/, `${name}:${line} label must use ems-label/ems-check: ${tag.slice(0, 120)}`);
      } else if (/type="checkbox"/.test(tag)) {
        assert.match(cls, /\bems-check-input\b/, `${name}:${line} checkbox must use ems-check-input: ${tag.slice(0, 120)}`);
      } else {
        assert.match(cls, /\bems-input\b/, `${name}:${line} ${m[1]} must use ems-input: ${tag.slice(0, 120)}`);
      }
    }
  };
  scan(HTML, 'index.html');
  scan(APP_JS, 'app.js');
  // Custom checkbox classes (archive selection, run proposals) keep accent styling via ems-check-input.
  assert.match(STYLE_CSS, /\.pref-check\s*\{[^}]*accent-color:\s*var\(--accent\)/);
  assert.match(APP_JS, /class="pref-check ems-check-input"/);
  assert.match(APP_JS, /class="dream-proposal-check ems-check-input"/);
  assert.match(STYLE_CSS, /\.ems-check-input\s*\{[^}]*accent-color:\s*var\(--accent\)/);
});

test('Detached reject conflict shows the manual-edit message, not stale version', async (t) => {
  const app = mountApp({ lang: 'zh', detachedReject: true });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);
  app.el('#dream-claims-list [data-claim-id="c1"] [data-claim-action="reject"]').click();
  await app.tick(20);
  app.el('#dream-claims-list [data-claim-reject-confirm-submit]').click();
  await app.tick(120);
  const message = app.el('#dream-claims-action-error').textContent;
  assert.match(message, /档案已被手动修改，已跳过自动改写并脱离托管。/);
  assert.doesNotMatch(message, /版本已过期/);
});

test('v0.7.1 Medium-6/7/8/9/10 UI regressions', () => {
  // Medium-6: submitRevise falls back when conversation is empty array and does not wipe previous conversation
  assert.match(APP_JS, /Array\.isArray\(result\?\.conversation\)\s*&&\s*result\.conversation\.length/);
  assert.match(APP_JS, /if\s*\(conv\s*&&\s*conv\.length\)\s*state\.revisedConversation\s*=\s*conv/);

  // Medium-7: scheduleApply restores button.disabled in finally based on schedulePreviews[kind]
  const applyStart = APP_JS.indexOf('async function scheduleApply(kind)');
  assert.ok(applyStart > 0);
  const applySlice = APP_JS.slice(applyStart, applyStart + 1200);
  assert.match(applySlice, /finally\s*\{\s*button\.disabled\s*=\s*!schedulePreviews\[kind\];\s*\}/);

  // Medium-8: memory budget save validates empty and non-finite inputs before POST
  const budgetStart = APP_JS.indexOf('if ($("memory-budget-save-btn"))');
  assert.ok(budgetStart > 0);
  const budgetSlice = APP_JS.slice(budgetStart, budgetStart + 1200);
  assert.match(budgetSlice, /if\s*\(!raw\)\s*throw/);
  assert.match(budgetSlice, /!Number\.isFinite\(parsed\)/);

  // Medium-9: refreshModels preserves lastConfigData and lastStatusData on transient null
  assert.match(APP_JS, /if\s*\(cfg\s*!==\s*null\)\s*lastConfigData\s*=\s*cfg;/);
  assert.match(APP_JS, /if\s*\(stData\s*!==\s*null\)\s*lastStatusData\s*=\s*stData;/);

  // Medium-10: refreshArchive invokes refreshOverview()
  const archStart = APP_JS.indexOf('async function refreshArchive()');
  assert.ok(archStart > 0);
  const archSlice = APP_JS.slice(archStart, archStart + 400);
  assert.match(archSlice, /refreshOverview\(\)/);
});

test('Polling preserves focused reject reason & run select, Escape closes detail modal, flip cancels prior timer, and Paper CSS uses theme vars', async (t) => {
  const twoRuns = [deepRun({ id: 8, status: 'error' }), deepRun({ id: 7, status: 'ok' })];
  const app = mountApp({ lang: 'zh', runs: twoRuns });
  t.after(() => app.close());
  await app.tick(40);
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(80);

  // (a) Reject textarea node & IME/focus survive a background refreshDreaming() poll.
  app.el('#dream-claims-list [data-claim-id="c1"] [data-claim-action="reject"]').click();
  await app.tick(20);
  const textarea = app.el('#dream-claims-list [data-claim-reject-reason]');
  assert.ok(textarea, 'reject reason textarea opened');
  textarea.value = '正在输入的中文';
  textarea.dispatchEvent(new app.window.Event('input'));
  textarea.focus();
  app.el('#dream-claims-refresh').click();
  await app.tick(100);
  assert.equal(app.el('#dream-claims-list [data-claim-reject-reason]'), textarea, 'poll does not replace reject textarea node');
  assert.equal(textarea.value, '正在输入的中文', 'typed reject reason is preserved');

  // (b) #dream-run-select stays attached across an unchanged refreshDreamPanel().
  const select = app.el('#dream-run-select');
  assert.ok(select, 'run selector rendered with multiple runs');
  select.focus();
  app.el('#dream-claims-refresh').click();
  await app.tick(100);
  assert.equal(app.el('#dream-run-select'), select, 'run select node survives unchanged panel refresh');

  // (c) Escape closes the archive/dream detail modal.
  app.el('#dream-claims-list [data-claim-id="c1"] [data-claim-action="details"]').click();
  await app.tick(40);
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), true);
  app.window.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(app.el('#archive-detail-modal').classList.contains('on'), false, 'Escape closes detail modal');
  assert.equal(app.el('#archive-detail-modal').hidden, true);

  // (d) setFlip cancels a previous 460ms timer on rapid count updates.
  const probe = app.window.document.createElement('span');
  app.window.setFlip(probe, '10');
  app.window.setFlip(probe, '20');
  const firstTimer = probe._flipTimer;
  app.window.setFlip(probe, '30');
  assert.notEqual(probe._flipTimer, firstTimer, 'rapid setFlip cancels previous timer');
  await app.tick(480);
  assert.equal(probe.querySelector('.flip-cell .out'), null, 'final flip cleanup runs after its own timer');

  // (e) Paper/light CSS uses theme vars and wraps wide tables/log headers.
  assert.match(STYLE_CSS, /:root\[data-em-theme="light"\] \.onboarding-layer/);
  assert.doesNotMatch(STYLE_CSS, /:root\[data-theme="light"\] \.onboarding-layer/);
  assert.match(STYLE_CSS, /pre\.log\s*\{[^}]*overflow-wrap:\s*anywhere[^}]*color:\s*var\(--text\)/);
  assert.match(STYLE_CSS, /\.toast\.err\s*\{[^}]*var\(--err\)/);
  assert.match(STYLE_CSS, /\.archive-error\s*\{[^}]*var\(--err\)/);
  assert.match(STYLE_CSS, /\.table-wrap\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(STYLE_CSS, /\.pack \.head\s*\{[^}]*flex-wrap:\s*wrap/);
  for (const id of ['kinds', 'projects', 'runs', 'model-table', 'notices']) {
    assert.match(HTML, new RegExp(`<div class="table-wrap">\\s*<table id="${id}"`), `#${id} wrapped in .table-wrap`);
  }
});
