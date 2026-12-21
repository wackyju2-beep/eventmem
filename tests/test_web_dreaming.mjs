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
const NODE_MODULES =
  process.env.EVENTMEM_TEST_NODE_MODULES ||
  process.env.HERMES_NODE_MODULES ||
  path.join(os.homedir(), '.hermes/hermes-agent/node_modules');
const { JSDOM } = require(path.join(NODE_MODULES, 'jsdom'));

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
      conflicts: [],
      verification_conflicts: [],
      auto_apply_conflicts: [],
    },
  };
  return {
    ...base,
    ...over,
    detail: { ...base.detail, ...(over.detail || {}) },
  };
}

function mountApp({
  lang = 'zh',
  seen = true,
  dream404 = false,
  claims = defaultClaims(),
  runs = [deepRun()],
  dreamStatusData = null,
  configError = '',
} = {}) {
  const dom = new JSDOM(HTML, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const fetchCalls = [];
  let currentArchive = defaultArchive();
  const currentConfig = defaultConfig();
  let currentClaims = structuredClone(claims);
  let currentRuns = structuredClone(runs);
  let currentDreamStatus = structuredClone(dreamStatusData) || {
    enabled: true, llm_configured: true, next_trigger_ts: null, last_run: null, pending_changes: 2,
  };
  let currentDream404 = dream404;
  let currentConfigError = configError;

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
    if (u.includes('api/stats')) return json(200, { events: 2, edges: 1, pairs: 1, kinds: { '决定': 1, '结果': 1 }, projects: [] });
    if (u.includes('api/status')) return json(200, { backends: [], runs: [], paused: false });
    if (u.includes('api/models')) return json(200, structuredClone(DEFAULT_MODELS));
    if (u.includes('api/job')) return json(200, { job: { state: 'idle', done: 0, total: 0 } });
    if (u.includes('api/packs')) return json(200, { packs: [], dir: '/tmp/packs' });
    if (u.includes('api/config')) {
      if (isPost && body) {
        if (currentConfigError) return json(500, { error: currentConfigError });
        if (body.dreaming) {
          currentConfig.effective.dreaming = {
            ...currentConfig.effective.dreaming,
            ...body.dreaming,
            llm: { ...currentConfig.effective.dreaming.llm, ...(body.dreaming.llm || {}) },
          };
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
          max_model_calls: body.max_model_calls, max_tool_calls: body.max_tool_calls,
          context_tokens: body.context_tokens, max_output_tokens: body.max_output_tokens,
          mode: body.mode, available: true,
        });
      }
      if (p === '/api/dream/status') return json(200, structuredClone(currentDreamStatus));
      if (p === '/api/dream/claims' && !isPost) {
        const q = new URL('http://x/' + u).searchParams;
        const status = q.get('status');
        const statuses = status ? status.split(',') : null;
        const project = q.get('project');
        const list = currentClaims.filter((c) =>
          (!statuses || statuses.includes(c.status)) && (!project || c.project === project || c.scope === project));
        return json(200, { claims: structuredClone(list) });
      }
      const claimAction = p.match(/^\/api\/dream\/claims\/([^/]+)\/(confirm|restore)$/);
      if (claimAction && isPost) {
        const id = decodeURIComponent(claimAction[1]);
        const claim = currentClaims.find((c) => c.id === id);
        if (!claim) return json(404, { error: 'not found' });
        claim.status = claimAction[2] === 'confirm' ? 'human_confirmed' : 'human_confirmed';
        if (claimAction[2] === 'confirm' && body && body.version != null) {
          if (body.version !== claim.version) return json(409, { error: 'version conflict', latest_diff: '- a\n+ b' });
        }
        return json(200, { ok: true, claim: structuredClone(claim) });
      }
      const claimDetail = p.match(/^\/api\/dream\/claims\/([^/]+)$/);
      if (claimDetail && !isPost) {
        const id = decodeURIComponent(claimDetail[1]);
        const claim = currentClaims.find((c) => c.id === id);
        return claim ? json(200, structuredClone(claim)) : json(404, { error: 'not found' });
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
              scope: { project: body.current_project, mode: body.mode, max_model_calls: body.max_model_calls, max_tool_calls: body.max_tool_calls },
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
    setRuns: (next) => { currentRuns = structuredClone(next); },
    setClaims: (next) => { currentClaims = structuredClone(next); },
  };
}

const posts = (app, suffix) => app.fetchCalls.filter((c) => c.method === 'POST' && c.path.endsWith(suffix));
const lastCall = (app, method, suffix) => app.fetchCalls.filter((c) => c.method === method && c.path.endsWith(suffix)).at(-1);

test('Dreaming is a top-level tab with a compact top bar and 01 待审核 / 02 整理记录; Settings embeds Dreaming config with collapsed advanced options and unified ems form classes', async (t) => {
  // Static CSS: opaque modal surfaces win over [hidden], existing onboarding/modal rules kept.
  assert.match(STYLE_CSS, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*background:\s*var\(--bg\)/);
  assert.match(STYLE_CSS, /\.modal\.modal-dream-launch\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*32px\)/);
  for (const cls of ['ems-form-grid', 'ems-field', 'ems-label', 'ems-input', 'ems-check', 'ems-check-input', 'ems-error', 'ems-form-actions', 'ems-subcard']) {
    assert.match(STYLE_CSS, new RegExp(`\\.${cls}\\s*\\{`), `missing .${cls} rule`);
  }
  // All Dreaming/Settings form controls use the unified classes; no bare legacy inputs.
  for (const id of ['dreaming-enabled', 'dreaming-base-url', 'dreaming-model', 'dreaming-api-key-env', 'dreaming-path',
    'dreaming-threshold', 'dreaming-idle', 'dreaming-max-wait', 'dreaming-timeout', 'dreaming-temperature',
    'dreaming-max-model-calls', 'dreaming-max-tool-calls', 'dreaming-context-tokens', 'dreaming-max-output-tokens',
    'dreaming-custom-prompt', 'dream-cfg-project', 'dream-cfg-mode', 'dream-cfg-prompt', 'dream-cfg-max-model',
    'dream-cfg-max-tool', 'dream-cfg-context', 'dream-cfg-output']) {
    const re = new RegExp(`<[^>]*id="${id}"[^>]*>`);
    const tag = HTML.match(re)?.[0] || '';
    assert.ok(tag, `missing element #${id}`);
    assert.match(tag, /class="[^"]*ems-(input|check)/, `#${id} must use ems-input/ems-check`);
  }
  assert.match(HTML, /<label class="ems-label" for="dreaming-model"[^>]*data-i18n="模型名"/);
  assert.match(HTML, /<label class="ems-label" for="dreaming-api-key-env"[^>]*data-i18n="API Key 环境变量"/);
  // Static structure: 4 top-level tabs, no old top-level sections/cards, Dreaming only at top level.
  const navTabs = [...HTML.matchAll(/<button[^>]*data-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(navTabs, ['archive', 'graph', 'dreaming', 'settings']);
  assert.doesNotMatch(HTML, /id="tab-(engine|backends|schedule|logs|overview|models)"/);
  assert.doesNotMatch(HTML, /id="archive-dreaming"|id="dreaming-card"/);
  assert.equal((HTML.match(/id="archive-pulse-card"/g) || []).length, 1, 'Archive keeps its pulse card');
  assert.match(HTML, /id="tab-dreaming"[\s\S]*?id="dream-claims-card"[\s\S]*?id="dream-ops-card"[\s\S]*?<\/section>/);
  assert.match(HTML, /<section id="tab-dreaming">[\s\S]*?<div class="archive-kicker">01 \/ REVIEW<\/div>[\s\S]*?data-i18n="待审核"[\s\S]*?<div class="archive-kicker">02 \/ TIMELINE<\/div>[\s\S]*?data-i18n="整理记录"/);
  // Compact Dreaming top bar: status pill + actions only; no hero kicker, title or mechanism blurb.
  const heroMatch = HTML.match(/<div class="card dream-hero"[\s\S]*?<div class="card" id="dream-claims-card"/);
  assert.ok(heroMatch, 'dream hero card must precede claims card');
  const heroHtml = heroMatch[0];
  assert.doesNotMatch(heroHtml, /archive-kicker/);
  assert.doesNotMatch(heroHtml, /<h2/);
  assert.doesNotMatch(heroHtml, /模型在后台整理零散记忆/);
  assert.match(heroHtml, /id="dream-status-pill"/);
  assert.match(heroHtml, /id="dream-open-btn"/);
  assert.match(heroHtml, /id="dream-run-panel"/);
  assert.match(HTML, /id="tab-settings"[\s\S]*?id="engine-dreaming-card"[\s\S]*?id="dreaming-advanced"[\s\S]*?id="dreaming-path"[\s\S]*?id="memory-budget-card"/);
  assert.ok(HTML.indexOf('id="engine-dreaming-card"') < HTML.indexOf('id="memory-budget-card"'));
  assert.ok(HTML.indexOf('id="memory-budget-card"') < HTML.indexOf('id="settings-logs-pane"'));
  // No custom inline modal backdrop CSS with translucency; modal backdrop is hidden-only via [hidden].
  assert.doesNotMatch(HTML, /<style>[\s\S]*?modal-backdrop/);
  assert.match(HTML, /<details id="dreaming-advanced"[^>]*class="advanced"/);
  assert.doesNotMatch(HTML, /<details[^>]*id="dreaming-advanced"[^>]*open/);
  assert.match(HTML, /<details class="advanced" id="dream-cfg-advanced"/);
  assert.doesNotMatch(HTML, /<details[^>]*id="dream-cfg-advanced"[^>]*open/);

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
  assert.match(app.el('#dream-claims-card').textContent, /01 \/ REVIEW/);
  assert.match(app.el('#dream-claims-card').textContent, /待审核/);
  assert.match(app.el('#dream-ops-card').textContent, /02 \/ TIMELINE/);
  assert.match(app.el('#dream-ops-card').textContent, /整理记录/);
  assert.doesNotMatch(app.el('#dream-hero-card').textContent, /Deep Dreaming|DREAMING/);
  // Advanced options are collapsed by default, core fields visible outside <details>.
  assert.equal(app.el('#dreaming-advanced').open, false);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-path')), true);
  assert.equal(app.el('#dreaming-advanced').contains(app.el('#dreaming-model')), false);
  assert.equal(app.el('#dream-cfg-advanced').open, false);
  assert.equal(app.el('#dreaming-enabled').type, 'checkbox');
  assert.equal(app.el('#dreaming-enabled').classList.contains('ems-check'), false);
  assert.equal(app.el('#dreaming-enabled').classList.contains('ems-check-input'), true);
  assert.equal(app.el('#dreaming-enabled').closest('label').classList.contains('ems-check'), true);
  for (const id of ['dream-cfg-global', 'dream-cfg-cross', 'dream-cfg-current']) {
    assert.equal(app.el('#' + id).classList.contains('ems-check-input'), true, `#${id} must use ems-check-input`);
    assert.equal(app.el('#' + id).closest('label').classList.contains('ems-check'), true);
  }
  // Memory budget has its own four inputs.
  for (const id of ['recall-user-preferences-chars', 'recall-budget-tokens', 'recall-skeleton-budget', 'recall-project-context-chars']) {
    assert.ok(app.el('#' + id), `missing #${id}`);
    assert.equal(app.el('#' + id).classList.contains('ems-input'), true);
  }
});

test('Settings loads Dreaming config values and saves core, advanced, and memory-budget fields', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="settings"]').click();
  await app.tick(60);

  // Values rendered from GET /api/config.
  assert.equal(app.el('#dreaming-enabled').checked, false);
  assert.equal(app.el('#dreaming-base-url').value, 'http://127.0.0.1:1234');
  assert.equal(app.el('#dreaming-model').value, 'lev');
  assert.equal(app.el('#dreaming-api-key-env').value, '');
  assert.equal(app.el('#dreaming-advanced').open, false);
  assert.equal(app.el('#dreaming-path').value, '/v1/chat/completions');
  assert.equal(app.el('#dreaming-threshold').value, '50');
  assert.equal(app.el('#dreaming-idle').value, '60');
  assert.equal(app.el('#dreaming-max-wait').value, '12');
  assert.equal(app.el('#dreaming-timeout').value, '60');
  assert.equal(app.el('#dreaming-temperature').value, '0.2');
  assert.equal(app.el('#dreaming-max-model-calls').value, '40');
  assert.equal(app.el('#dreaming-max-tool-calls').value, '80');
  assert.equal(app.el('#dreaming-context-tokens').value, '8192');
  assert.equal(app.el('#dreaming-max-output-tokens').value, '2048');
  assert.equal(app.el('#dreaming-custom-prompt').value, '');
  assert.equal(app.el('#recall-user-preferences-chars').value, '3000');
  assert.equal(app.el('#recall-budget-tokens').value, '600');
  assert.equal(app.el('#recall-skeleton-budget').value, '850');
  assert.equal(app.el('#recall-project-context-chars').value, '4000');

  // Edit the four core fields + advanced fields (open the details, then close it again).
  app.el('#dreaming-enabled').checked = true;
  app.el('#dreaming-base-url').value = 'http://127.0.0.1:9999/v1';
  app.el('#dreaming-model').value = 'qwen2.5-7b-instruct';
  app.el('#dreaming-api-key-env').value = 'DREAM_KEY';
  app.el('#dreaming-advanced').open = true;
  app.el('#dreaming-path').value = '/chat/completions';
  app.el('#dreaming-threshold').value = '25';
  app.el('#dreaming-idle').value = '15';
  app.el('#dreaming-max-wait').value = '6';
  app.el('#dreaming-timeout').value = '45';
  app.el('#dreaming-temperature').value = '0.35';
  app.el('#dreaming-max-model-calls').value = '12';
  app.el('#dreaming-max-tool-calls').value = '24';
  app.el('#dreaming-context-tokens').value = '4096';
  app.el('#dreaming-max-output-tokens').value = '1024';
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
  assert.deepEqual(saveCall.body.dreaming.llm, {
    base_url: 'http://127.0.0.1:9999/v1',
    path: '/chat/completions',
    model: 'qwen2.5-7b-instruct',
    api_key_env: 'DREAM_KEY',
    timeout: 45,
    temperature: 0.35,
    max_model_calls: 12,
    max_tool_calls: 24,
    context_tokens: 4096,
    max_output_tokens: 1024,
  });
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

  // Save failures surface inline in the same message slot and keep the form usable.
  app.setConfigError('磁盘只读');
  app.el('#dreaming-save-btn').click();
  await app.tick(60);
  assert.match(app.el('#dreaming-save-msg').textContent, /磁盘只读/);
  assert.equal(app.el('#dreaming-save-btn').disabled, false);
});

test('Deep Dreaming launch modal: advanced collapsed, scope toggles, estimate, start, Escape closes without posting', async (t) => {
  const app = mountApp({ lang: 'zh' });
  t.after(() => app.close());
  await app.tick();
  app.el('nav button[data-tab="dreaming"]').click();
  await app.tick(60);

  // Open the launch modal (not the old config modal).
  app.el('#dream-open-btn').click();
  assert.equal(app.el('#dream-launch-modal').hidden, false);
  assert.equal(app.el('#dream-launch-modal').classList.contains('on'), true);
  assert.equal(app.el('#dream-cfg-advanced').open, false);
  assert.equal(app.el('#dream-cfg-start').classList.contains('ems-'), false); // buttons keep btn classes
  assert.ok(app.el('#dream-cfg-project option[value="*"]'));
  assert.ok(app.el('#dream-cfg-project option[value="alpha-proj"]'));
  assert.equal(app.el('#dream-cfg-project').value, '*');
  assert.equal(app.el('#dream-cfg-mode').value, 'all');
  assert.equal(app.el('#dream-cfg-after-field').hidden, true);
  assert.equal(app.el('#dream-cfg-before-field').hidden, true);
  assert.equal(app.el('#dream-cfg-global').checked, true);
  assert.equal(app.el('#dream-cfg-max-model').value, '40');
  assert.equal(app.el('#dream-cfg-max-tool').value, '80');
  assert.equal(app.el('#dream-cfg-context').value, '8192');
  assert.equal(app.el('#dream-cfg-output').value, '2048');

  // Escape closes without hitting estimate/run endpoints.
  app.window.document.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(app.el('#dream-launch-modal').hidden, true);
  assert.equal(app.el('#dream-launch-modal').classList.contains('on'), false);
  assert.equal(posts(app, '/api/dream/estimate').length, 0);
  assert.equal(posts(app, '/api/dream/runs').length, 0);

  // Reopen, choose explicit range, ensure datetime fields appear, estimate, then run.
  app.el('#dream-open-btn').click();
  app.el('#dream-cfg-project').value = 'alpha-proj';
  app.el('#dream-cfg-project').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dream-cfg-global').checked, false);
  app.el('#dream-cfg-mode').value = 'range';
  app.el('#dream-cfg-mode').dispatchEvent(new app.window.Event('change'));
  assert.equal(app.el('#dream-cfg-after-field').hidden, false);
  assert.equal(app.el('#dream-cfg-before-field').hidden, false);
  app.el('#dream-cfg-prompt').value = '重点看决策';
  app.el('#dream-cfg-estimate-btn').click();
  await app.tick(50);
  const estCall = lastCall(app, 'POST', '/api/dream/estimate');
  assert.ok(estCall);
  assert.equal(estCall.body.current_project, 'alpha-proj');
  assert.equal(estCall.body.mode, 'range');
  assert.equal(estCall.body.max_model_calls, 40);
  assert.equal(estCall.body.max_tool_calls, 80);
  assert.equal(estCall.body.context_tokens, 8192);
  assert.equal(estCall.body.max_output_tokens, 2048);
  assert.equal(estCall.body.custom_prompt, '重点看决策');
  const estText = app.el('#dream-cfg-estimate').textContent;
  assert.match(estText, /预计事件：7 条/);
  assert.match(estText, /alpha-proj: 5/);
  assert.match(estText, /预计输入：约 1234 tokens/);
  assert.equal(app.el('#dream-cfg-estimate').style.display, '');

  app.el('#dream-cfg-start').click();
  await app.tick(120);
  const runCall = lastCall(app, 'POST', '/api/dream/runs');
  assert.ok(runCall, 'start must POST /api/dream/runs');
  assert.equal(runCall.body.current_project, 'alpha-proj');
  assert.equal(runCall.body.mode, 'range');
  assert.equal(runCall.body.max_model_calls, 40);
  assert.equal(runCall.body.max_tool_calls, 80);
  assert.equal(runCall.body.context_tokens, 8192);
  assert.equal(runCall.body.max_output_tokens, 2048);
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
  assert.ok(decodeURIComponent(claimsCall.url).includes('status=pending,candidate,proposed'));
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
  app.el('[data-claim-action="detail"]').click();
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
