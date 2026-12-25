// Offline jsdom contract & interaction tests for standalone Web Spotlight tour,
// Archive, Star Chart, Settings, and Engine/Model localization (4-tab shell).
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
  embedding: { ready: false, reason: 'not installed', dir: '/tmp/models/qwen' },
  models: [],
  presets: {
    embedding: {
      'qwen3-embedding-0.6b': { label: 'Qwen3-Embedding-0.6B ONNX', size: '~0.63 GB' },
    },
    decision: {
      lev: { label: 'Lev', repo: 'ggml-org/lev-GGUF', quant: 'Q4_K_M', size: '~3.03 GB' },
    },
    mirrors: {
      huggingface: { label: 'Hugging Face', endpoint: 'https://huggingface.co' },
      'hf-mirror': { label: 'HF Mirror (hf-mirror.com)', endpoint: 'https://hf-mirror.com' },
    },
    external_templates: {
      lmstudio: { label: 'LM Studio', base_url: 'http://127.0.0.1:1234', model: 'lev', protocol: 'systemone', external: true },
      typesafe: { label: 'TypeSafe', base_url: 'https://api.typesafe.ai', model: 'jev-latest', protocol: 'systemone', api_key_env: 'TYPESAFE_API_KEY' },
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
    preferences: {
      configured: true,
      text: '# 工作习惯\n- 回复精简直接\n\n# 代码风格\n- 优先复现再修改\n',
      updated_ts: 1700000100,
    },
    projects: [
      {
        id: 1,
        name: 'alpha-proj',
        status: 'active',
        created_ts: 1700000000,
        events: 3,
        last: 1700000500,
        description: 'Alpha summary line',
        intro: 'Alpha context body',
        summary: 'Alpha summary line',
        context: 'Alpha context body',
      },
    ],
    sessions: [
      { id: 'sess-alpha-1', count: 3, first: 1700000000, last: 1700000500 },
    ],
  };
}

function defaultGraph() {
  return {
    events: [
      { id: 1, ts: 1700000100, kind: '决定', text: 'Use FTS5 plus vector recall', project: 'alpha-proj', project_id: 1, session: 'sess-alpha-1' },
      { id: 2, ts: 1700000200, kind: '结果', text: 'Recall accuracy improved', project: 'alpha-proj', project_id: 1, session: 'sess-alpha-1' },
    ],
    edges: [
      { src: 2, dst: 1, rel: '因为', conf: 0.91, decided_by: 'jev', cross: 0 },
    ],
    pairs: [],
    positions: [],
    projects: [{ id: 1, name: 'alpha-proj', status: 'active' }],
    kinds: ['决定', '尝试', '结果', '变更', '教训'],
    rels: ['改变', '否定', '重复', '因为', '细化'],
  };
}

function mountApp({
  url = 'http://localhost/',
  blockStorage = false,
  seen = false,
  hangOptionalApis = false,
  lang = 'zh',
  token = '',
  archiveData = defaultArchive(),
  graphData = defaultGraph(),
  healthExtra = {},
  statusData = { backends: [], runs: [], paused: false },
  onShutdown = null,
  hangArchive = false,
  hangGraph = false,
  archiveError = '',
  graphError = '',
  dreamClaims = [],
  dreamRuns = [],
  dreamStatusData = null,
  dream404 = false,
} = {}) {
  const dom = new JSDOM(HTML, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;
  const fetchCalls = [];
  let currentArchive = archiveData instanceof Error ? archiveData : structuredClone(archiveData);
  let currentGraph = graphData instanceof Error ? graphData : structuredClone(graphData);
  let currentStatus = structuredClone(statusData);
  let currentHealthExtra = structuredClone(healthExtra);
  let currentArchiveError = archiveError;
  let currentGraphError = graphError;
  let currentHangArchive = hangArchive;
  let currentHangGraph = hangGraph;
  let currentOnShutdown = onShutdown;
  let currentClaims = structuredClone(dreamClaims);
  let currentRuns = structuredClone(dreamRuns);
  let currentDreamStatus = structuredClone(dreamStatusData);
  const currentConfig = defaultConfig();

  if (token) {
    window.sessionStorage.setItem('eventmem.token', token);
  }
  window.HTMLCanvasElement.prototype.getContext = () => null;

  if (blockStorage) {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError: localStorage is blocked');
      },
    });
  } else if (seen) {
    window.localStorage.setItem(KEY, 'done');
  }

  window.fetch = async (reqUrl, opts = {}) => {
    const u = String(reqUrl);
    const body = opts.body ? JSON.parse(opts.body) : null;
    fetchCalls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, body });

    if (hangOptionalApis && (u.includes('api/models') || u.includes('api/i18n'))) {
      return new Promise(() => {});
    }
    if (u.includes('api/i18n')) {
      return {
        ok: true,
        json: async () => (lang === 'en' ? { lang: 'en', map: { '跑一轮': 'Run a pass' } } : { lang: 'zh', map: {} }),
      };
    }
    if (u.includes('api/health')) {
      return { ok: true, json: async () => ({ schema: 12, pid: 101, db: 'test.db', instance_id: 'inst-1', ...currentHealthExtra }) };
    }
    if (u.includes('api/shutdown') && opts.method === 'POST') {
      if (currentOnShutdown) return currentOnShutdown({ url: u, method: opts.method, body });
      return { ok: true, json: async () => ({ ok: true, stopping: true }) };
    }
    if (u.includes('api/config')) {
      if (opts.method === 'POST' && body) {
        if (body.dreaming) {
          currentConfig.effective.dreaming = {
            ...currentConfig.effective.dreaming,
            ...body.dreaming,
            llm: { ...currentConfig.effective.dreaming.llm, ...(body.dreaming.llm || {}) },
          };
        }
        if (body.recall) currentConfig.effective.recall = { ...currentConfig.effective.recall, ...body.recall };
        if (body.edges) currentConfig.effective.edges = { ...currentConfig.effective.edges, ...body.edges };
        if (body.decision) currentConfig.effective.decision = { ...currentConfig.effective.decision, ...body.decision };
      }
      return { ok: true, json: async () => structuredClone(currentConfig) };
    }
    if (u.includes('api/stats')) {
      return { ok: true, json: async () => ({ events: 2, edges: 1, pairs: 1, kinds: { '决定': 1, '结果': 1 }, projects: [] }) };
    }
    if (u.includes('api/status')) {
      return { ok: true, json: async () => structuredClone(currentStatus) };
    }
    if (u.includes('api/models')) {
      return { ok: true, json: async () => structuredClone(DEFAULT_MODELS) };
    }
    if (u.includes('api/job')) {
      return { ok: true, json: async () => ({ job: { state: 'idle', done: 0, total: 0 } }) };
    }
    if (u.includes('api/packs')) {
      return { ok: true, json: async () => ({ packs: [], dir: '/tmp/packs' }) };
    }
    if (u.includes('api/dream')) {
      if (dream404) return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      if (u.includes('api/dream/claims/') && opts.method === 'POST') {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (u.includes('api/dream/claims/') && !u.includes('?')) {
        const id = decodeURIComponent(u.split('api/dream/claims/')[1].split('?')[0]);
        const claim = currentClaims.find((c) => c.id === id);
        return { ok: Boolean(claim), status: claim ? 200 : 404, json: async () => claim || { error: 'not found' } };
      }
      if (u.includes('api/dream/claims')) {
        const status = new URL('http://x/' + u).searchParams.get('status');
        const list = status ? currentClaims.filter((c) => c.status === status) : currentClaims;
        return { ok: true, json: async () => ({ claims: structuredClone(list) }) };
      }
      if (u.includes('api/dream/runs/')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (u.includes('api/dream/runs')) {
        if (opts.method === 'POST') {
          const run = { id: 9, kind: 'deep', status: 'running', scope: body?.scope?.project || '*', detail: { scope: body?.scope || {}, events_total: 10, events_read: 0 } };
          currentRuns = [run, ...currentRuns];
          return { ok: true, json: async () => structuredClone(run) };
        }
        return { ok: true, json: async () => ({ runs: structuredClone(currentRuns) }) };
      }
      if (u.includes('api/dream/status')) {
        return {
          ok: true,
          json: async () => structuredClone(currentDreamStatus || {
            enabled: false, llm_configured: false, scopes: [], last_run: null,
          }),
        };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    }
    if (u.includes('api/mem/archive')) {
      if (currentHangArchive) return new Promise(() => {});
      if (currentArchiveError) return { ok: false, status: 500, json: async () => ({ error: currentArchiveError }) };
      return { ok: true, json: async () => structuredClone(currentArchive) };
    }
    if (u.includes('api/mem/front/preferences') && opts.method === 'POST') {
      if (body.expected !== currentArchive.preferences.text) {
        return { ok: false, status: 409, json: async () => ({ error: 'conflict' }) };
      }
      currentArchive.preferences.text = body.text;
      return { ok: true, json: async () => ({ ok: true, text: body.text }) };
    }
    if (u.includes('api/mem/front/project') && opts.method === 'POST') {
      const p = currentArchive.projects.find((x) => x.name === body.project);
      if (p) {
        if ('summary' in body) { p.summary = body.summary; p.description = body.summary; }
        if ('context' in body) { p.context = body.context; p.intro = body.context; }
      }
      return { ok: true, json: async () => ({ ok: true, vector: { state: 'warm' } }) };
    }
    if (u.includes('api/mem/graph/edge/delete') && opts.method === 'POST') {
      currentGraph.edges = currentGraph.edges.filter(
        (e) => !(e.src === body.src && e.dst === body.dst && e.rel === body.rel)
      );
      return { ok: true, json: async () => ({ ok: true, deleted: 1 }) };
    }
    if (u.includes('api/mem/graph/semantic')) {
      return { ok: true, json: async () => ({ ok: true, hits: [{ id: 1, score: 0.9 }] }) };
    }
    if (u.includes('api/mem/graph')) {
      if (currentHangGraph) return new Promise(() => {});
      if (currentGraphError) return { ok: false, status: 500, json: async () => ({ error: currentGraphError }) };
      return { ok: true, json: async () => structuredClone(currentGraph) };
    }
    if (u.includes('api/mem/events/') && u.endsWith('/forget') && opts.method === 'POST') {
      const id = Number(new URL('http://x/' + u).pathname.split('/').slice(-2)[0]);
      currentGraph.events = currentGraph.events.filter((x) => x.id !== id);
      currentGraph.edges = currentGraph.edges.filter((e) => e.src !== id && e.dst !== id);
      return { ok: true, json: async () => ({ ok: true, id, removed: 1 }) };
    }
    if (u.includes('api/mem/events/')) {
      const id = Number(u.split('/').pop());
      const ev = currentGraph.events.find((x) => x.id === id);
      return { ok: Boolean(ev), json: async () => (ev ? { ...ev, artifact: 'Artifact note for #' + id } : { error: 'not found' }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  window.eval(APP_JS);

  const el = (sel) => window.document.querySelector(sel);
  const all = (sel) => [...window.document.querySelectorAll(sel)];
  const key = (k, opts = {}) => {
    const ev = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
    window.document.dispatchEvent(ev);
    return ev;
  };
  const isOpen = () => {
    const backdrop = el('[data-ems-onboarding-backdrop]');
    return Boolean(backdrop && backdrop.classList.contains('on') && !backdrop.hidden);
  };
  const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

  const close = async () => {
    await tick(15);
    dom.window.close();
  };

  return {
    dom, window, el, all, key, isOpen, fetchCalls, tick, close,
    setArchive: (next) => { currentArchive = structuredClone(next); },
    setGraph: (next) => { currentGraph = structuredClone(next); },
    setStatus: (next) => { currentStatus = structuredClone(next); },
    setHealthExtra: (next) => { currentHealthExtra = structuredClone(next); },
    setOnShutdown: (fn) => { currentOnShutdown = fn; },
  };
}

test('CSS uses opaque modal/overlay surfaces, responsive spotlight, and unified ems form classes', () => {
  assert.match(STYLE_CSS, /\[hidden\]\s*\{[^}]*display:\s*none\s*!important/);
  assert.match(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*background:\s*var\(--overlay\)/);
  assert.match(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*backdrop-filter:\s*blur\(4px\)/);
  assert.doesNotMatch(STYLE_CSS, /\.modal-backdrop\s*\{[^}]*rgba\(0,\s*0,\s*0,\s*\.55\)/);
  assert.match(STYLE_CSS, /\.onboarding-layer\s*\{[^}]*position:\s*fixed/);
  assert.match(STYLE_CSS, /\.onboarding-spotlight\s*\{[^}]*position:\s*fixed/);
  assert.match(STYLE_CSS, /\.onboarding-spotlight\s*\{[^}]*9999px\s+var\(--overlay\)/);
  assert.match(STYLE_CSS, /\.modal\.modal-onboarding\s*\{[^}]*width:\s*min\(42rem,\s*100%\)/);
  assert.match(STYLE_CSS, /max-height:\s*calc\(100vh\s*-\s*32px\)/);
  assert.match(STYLE_CSS, /\.modal\.modal-onboarding\s*\{[^}]*overflow-y:\s*auto/);
  for (const cls of ['ems-form-grid', 'ems-field', 'ems-label', 'ems-input', 'ems-check', 'ems-error', 'ems-form-actions']) {
    assert.match(STYLE_CSS, new RegExp(`\\.${cls}\\s*\\{`), `missing .${cls} rule`);
  }
  assert.match(STYLE_CSS, /\.modal\.modal-dream-launch\s*\{[^}]*max-height:\s*calc\(100dvh\s*-\s*32px\)/);
});

test('4-step Spotlight tour auto-opens without blocking on optional APIs, switches real tabs, and targets distinct data-tour elements', async (t) => {
  const app = mountApp({ hangOptionalApis: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  const backdrop = app.el('[data-ems-onboarding-backdrop]');
  const dialog = backdrop.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(dialog.contains(app.window.document.activeElement));

  // Top navigation is exactly the four tabs; Dreaming/Backends/Schedule/Logs are no longer top level.
  const navTabs = app.all('nav button[data-tab]').map((b) => b.dataset.tab);
  assert.deepEqual(navTabs, ['archive', 'graph', 'dreaming', 'settings']);
  for (const old of ['engine', 'backends', 'schedule', 'logs', 'overview']) {
    assert.equal(app.el(`nav button[data-tab="${old}"]`), null, `old top-level tab ${old} must be gone`);
  }
  assert.equal(app.el('#archive-dreaming'), null, 'Archive must no longer host a Dreaming card');
  assert.equal(app.el('#archive-pulse-card').querySelector('#dream-claims-list'), null);

  assert.deepEqual(
    app.all('[data-ems-onboarding-step]').map((b) => b.dataset.emsOnboardingStep),
    ['1', '2', '3', '4'],
  );
  for (const action of ['close', 'skip', 'prev', 'next', 'finish', 'settings']) {
    assert.ok(app.el(`[data-ems-onboarding-action="${action}"]`), `missing action ${action}`);
  }
  assert.equal(app.el('[data-ems-onboarding-action="engine"]'), null, 'old Engine tour action is gone');

  // Step 1: centered welcome, plain product copy (title + lead + one tip card)
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');
  assert.equal(backdrop.classList.contains('is-centered'), true);
  assert.equal(app.el('#onboarding-spotlight').hidden, true);
  assert.equal(app.all('#onboarding-body .onboarding-step-card').length, 1);
  assert.equal(app.el('#onboarding-title').textContent, '档案：记住你的习惯与项目');
  assert.equal(app.el('#onboarding-lead').textContent, '这里存放你的长期偏好和每个项目的背景，每次聊天都会自动参考。');
  assert.match(app.el('#onboarding-body').textContent, /点「新增」补充习惯；打开项目卡片可修改简介；点「在星图中探索」查看项目脉络。/);
  assert.equal(app.el('[data-ems-onboarding-action="prev"]').disabled, true);
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);

  // Bounded ArrowLeft
  app.key('ArrowLeft');
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');

  // Step 2: switches to Star Chart tab, targets [data-tour="graph-canvas"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '02 / 04');
  assert.equal(app.el('#tab-graph').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="graph"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="graph-canvas"]'));
  assert.equal(app.el('#onboarding-title').textContent, '星图：看看记忆怎么连起来');
  assert.equal(app.el('#onboarding-lead').textContent, '每个光点是一条记忆，连线表示它们互相关联，点开就能看原文和前因后果。');
  assert.match(app.el('#onboarding-body').textContent, /左键拖动画布平移，滚轮缩放；点光点在右侧看详情，点错连的线可删除。/);

  // Step 3: switches to Dreaming tab, targets [data-tour="dreaming"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '03 / 04');
  assert.equal(app.el('#tab-dreaming').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="dreaming"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="dreaming"]'));
  assert.ok(app.el('#dream-claims-card'));
  assert.ok(app.el('#dream-ops-card'));
  assert.equal(app.el('#onboarding-title').textContent, '梦境：让记忆自己整理');
  assert.equal(app.el('#onboarding-lead').textContent, '自动整理的结果会先直接生效，不满意可随时在「待审核」里驳回撤回或让模型重改；深度整理会先生成提案，由你确认后再写入。');
  assert.match(app.el('#onboarding-body').textContent, /支持确认、驳回；点「详情」可查看版本、修改或恢复条目。/);

  // Step 4: switches to Settings tab, targets [data-tour="settings-models"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '04 / 04');
  assert.equal(app.el('#tab-settings').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="settings"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="settings-models"]'));
  assert.ok(app.el('#engine-dreaming-card'));
  assert.ok(app.el('#memory-budget-card'));
  assert.equal(app.el('#onboarding-title').textContent, '设置：连接模型与服务');
  assert.equal(app.el('#onboarding-lead').textContent, '在这里管理整理设置、模型后端与记忆预算，也能查看实时日志。');
  assert.match(app.el('#onboarding-body').textContent, /先到「模型与后端」或「管理模型与端点」配置梦境整理模型；下载慢可切换国内镜像。/);
  assert.equal(app.el('[data-ems-onboarding-action="next"]').hidden, true);
  assert.equal(app.el('[data-ems-onboarding-action="settings"]').hidden, false);

  // No step may use technical jargon; each step is 1 title + 1 lead + 1 tip card.
  const jargon = /引擎|判定引擎|一阶邻居|阈值|修正版本|base_url|api_key_env|decision\.backends/;
  for (let s = 1; s <= 4; s++) {
    app.el(`[data-ems-onboarding-step="${s}"]`).click();
    const txt = `${app.el('#onboarding-title').textContent}\n${app.el('#onboarding-lead').textContent}\n${app.el('#onboarding-body').textContent}`;
    assert.doesNotMatch(txt, jargon, `Step ${s} must stay plain product copy`);
    assert.equal(app.all('#onboarding-body .onboarding-step-card').length, 1, `Step ${s} renders one tip card`);
  }
  app.el('[data-ems-onboarding-step="4"]').click();
  assert.equal(app.el('[data-ems-onboarding-action="finish"]').hidden, false);

  // Bounded ArrowRight
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '04 / 04');
  assert.equal(app.isOpen(), true);

  // Dot click jumps back to Step 2
  app.el('[data-ems-onboarding-step="2"]').click();
  assert.equal(app.el('#onboarding-count').textContent, '02 / 04');
  assert.equal(app.el('#tab-graph').classList.contains('on'), true);
});

test('Spotlight positioning avoids overlap, trims full-viewport highlight, scrolls target, and handles resize', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  const { window } = app;
  window.innerWidth = 1200;
  window.innerHeight = 800;

  let scrolled = false;
  const prefCard = app.el('[data-tour="preferences"]');
  prefCard.scrollIntoView = () => { scrolled = true; };
  prefCard.getBoundingClientRect = () => ({ left: 40, top: 900, right: 560, bottom: 1320, width: 520, height: 420 });

  const graphWrap = app.el('[data-tour="graph-canvas"]');
  graphWrap.getBoundingClientRect = () => ({ left: 20, top: 64, right: 1180, bottom: 780, width: 1160, height: 716 });

  const dialog = app.el('#onboarding-dialog');
  dialog.getBoundingClientRect = () => ({ left: 0, top: 0, right: 380, bottom: 280, width: 380, height: 280 });

  // Open on step 1 (Archive; offscreen preferences target triggers scrollIntoView)
  app.el('[data-ems-onboarding-open]').click();
  app.el('[data-ems-onboarding-step="1"]').click();
  assert.equal(scrolled, true);

  // Now simulate target in view after scroll
  prefCard.getBoundingClientRect = () => ({ left: 40, top: 80, right: 560, bottom: 500, width: 520, height: 420 });
  window.dispatchEvent(new window.Event('resize'));
  await app.tick(30);

  const spot = app.el('#onboarding-spotlight');
  assert.equal(spot.hidden, false);
  const sLeft = parseInt(spot.style.left, 10);
  const sWidth = parseInt(spot.style.width, 10);
  const dLeft = parseInt(dialog.style.left, 10);
  assert.ok(dLeft >= sLeft + sWidth, `dialog left (${dLeft}) should not overlap spotlight right (${sLeft + sWidth})`);

  // Step 2: full-viewport graph-canvas gets trimmed so spotlight + dialog never overlap
  app.el('[data-ems-onboarding-step="2"]').click();
  const gsWidth = parseInt(spot.style.width, 10);
  const gsLeft = parseInt(spot.style.left, 10);
  const gdLeft = parseInt(dialog.style.left, 10);
  assert.ok(gsWidth < 1160, `full-viewport highlight width (${gsWidth}) should be trimmed`);
  assert.ok(gdLeft >= gsLeft + gsWidth, 'dialog must not overlap trimmed full-viewport spotlight');

  // Verify pure placement math directly
  const placed = window.computeSpotlightPlacement(
    { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 },
    { width: 360, height: 260 },
    { vw: 1000, vh: 700 },
    52,
  );
  assert.ok(placed);
  assert.ok(placed.highlight.top >= 52);
  const noOverlapX = placed.dialog.left >= placed.highlight.left + placed.highlight.width
    || placed.dialog.left + 360 <= placed.highlight.left;
  const noOverlapY = placed.dialog.top >= placed.highlight.top + placed.highlight.height
    || placed.dialog.top + 260 <= placed.highlight.top;
  assert.ok(noOverlapX || noOverlapY, 'dialog and highlight rects must not overlap');
  const phone = window.computeSpotlightPlacement(
    { left: 16, top: 220, right: 344, bottom: 310 },
    { width: 336, height: 290 },
    { vw: 360, vh: 520 },
    72,
  );
  assert.ok(phone);
  assert.equal(phone.highlight.top, 220);
  assert.equal(phone.highlight.height, 90, 'short anchor stays fully highlighted');
  assert.ok(phone.dialog.maxHeight < 290, 'scrollable card fits in free strip');
  assert.ok(phone.dialog.top >= phone.highlight.top + phone.highlight.height || phone.dialog.top + phone.dialog.maxHeight <= phone.highlight.top);
  assert.ok(phone.dialog.top + phone.dialog.maxHeight <= 520);
});

test('Tab trap, Escape focus restore, all dismissal paths, and Step 4 opens Settings', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), false);
  const guideBtn = app.el('[data-ems-onboarding-open]');
  guideBtn.focus();
  guideBtn.click();
  assert.equal(app.isOpen(), true);

  const firstFocusable = app.el('[data-ems-onboarding-step="1"]');
  const nextBtn = app.el('[data-ems-onboarding-action="next"]');
  nextBtn.focus();
  app.key('Tab');
  assert.equal(app.window.document.activeElement, firstFocusable);
  app.key('Tab', { shiftKey: true });
  assert.equal(app.window.document.activeElement, nextBtn);

  app.key('Escape');
  assert.equal(app.isOpen(), false);
  assert.equal(app.window.document.activeElement, guideBtn);

  // Key events ignored while closed
  app.key('ArrowRight');
  assert.equal(app.isOpen(), false);

  for (const mode of ['close', 'skip', 'backdrop', 'finish']) {
    const inst = mountApp();
    assert.equal(inst.isOpen(), true);
    inst.el('#onboarding-title').click();
    assert.equal(inst.isOpen(), true);
    assert.equal(inst.window.localStorage.getItem(KEY), null);

    if (mode === 'close') inst.el('[data-ems-onboarding-action="close"]').click();
    if (mode === 'skip') inst.el('[data-ems-onboarding-action="skip"]').click();
    if (mode === 'backdrop') {
      const bd = inst.el('[data-ems-onboarding-backdrop]');
      bd.dispatchEvent(new inst.window.MouseEvent('click', { bubbles: true }));
    }
    if (mode === 'finish') {
      inst.el('[data-ems-onboarding-step="4"]').click();
      inst.el('[data-ems-onboarding-action="finish"]').click();
    }
    assert.equal(inst.isOpen(), false, `${mode} closes`);
    assert.equal(inst.window.localStorage.getItem(KEY), 'done', `${mode} persists done`);
    await inst.close();
  }

  // Step 4 primary CTA ("Open settings now") closes the tour and switches to Settings
  const step4 = mountApp();
  t.after(() => step4.close());
  await step4.tick(20);
  step4.el('[data-ems-onboarding-step="4"]').click();
  assert.equal(step4.el('#tab-settings').classList.contains('on'), true);
  assert.ok(step4.el('[data-tour="settings-models"]'), 'Step 4 spotlights models card');
  step4.el('[data-ems-onboarding-action="settings"]').click();
  assert.equal(step4.isOpen(), false);
  assert.equal(step4.window.localStorage.getItem(KEY), 'done');
  assert.equal(step4.el('#tab-settings').classList.contains('on'), true);
  assert.equal(step4.el('nav button[data-tab="settings"]').classList.contains('on'), true);
  assert.equal(step4.window.location.hash, '#settings');
  assert.ok(step4.el('#engine-dreaming-card'), 'Settings hosts Dreaming config');
  assert.ok(step4.el('#settings-service-card'), 'Settings hosts service/schedule controls');
  assert.ok(step4.el('#memory-budget-card'), 'Settings hosts memory budget');
  // Live logs live under Settings sub-tabs, not a top-level tab
  assert.ok(step4.el('#settings-tab-logs'));
  assert.ok(step4.el('#settings-tab-appearance'));
  assert.equal(step4.el('#settings-logs-pane').hidden, true);
  step4.el('#settings-tab-logs').click();
  assert.equal(step4.el('#settings-logs-pane').hidden, false);
  assert.equal(step4.el('#settings-models-pane').hidden, true);
  step4.el('#settings-tab-models').click();
  assert.equal(step4.el('#settings-logs-pane').hidden, true);
  assert.equal(step4.el('#settings-models-pane').hidden, false);
});

test('English localization: 4 bilingual steps, settings sub-tabs, mirror choices, button labels, and no disallowed names or China mirror hints', async (t) => {
  const app = mountApp({ lang: 'en' });
  t.after(() => app.close());
  await app.tick(25);

  assert.equal(app.isOpen(), true);
  assert.equal(app.window.document.documentElement.lang, 'en');
  assert.deepEqual(
    app.all('nav button[data-tab]').map((b) => b.textContent.trim()),
    ['Archive', 'Star Chart', 'Dreaming', 'Settings'],
  );

  // Verify English 4 steps and check zero disallowed terms across all steps
  const disallowed = [
    /\brecommended\b/,
    /\bembedding_only\b/,
    /\bdecision\.backends\b/,
    /\bdecision\.url\b/,
    /\bauto_activate\b/,
    /\bllama_url\b/,
    /\bapi_key_env\b/,
    /\bbase_url\b/,
    /hf-mirror/i,
    /\bchina\b/i,
    /\bdomestic\b/i,
    /国内/,
  ];

  const stepTexts = [];
  for (let s = 1; s <= 4; s++) {
    app.el(`[data-ems-onboarding-step="${s}"]`).click();
    const txt = `${app.el('#onboarding-title').textContent}\n${app.el('#onboarding-lead').textContent}\n${app.el('#onboarding-body').textContent}`;
    stepTexts.push(txt);
    for (const pat of disallowed) {
      assert.doesNotMatch(txt, pat, `Step ${s} EN must not contain ${pat}`);
    }
  }
  assert.match(stepTexts[0], /Archive: your habits and projects/);
  assert.match(stepTexts[0], /standing preferences and each project/);
  assert.match(stepTexts[0], /Choose “Add” to save a preference/);
  assert.match(stepTexts[1], /Star chart: see how memories connect/);
  assert.match(stepTexts[1], /Each point is a memory/);
  assert.match(stepTexts[1], /Left-drag an empty area to pan/);
  assert.match(stepTexts[2], /Dreaming: let memory organize itself/);
  assert.match(stepTexts[2], /Auto-organized changes take effect immediately/);
  assert.match(stepTexts[2], /Deep Dreaming creates proposals/);
  assert.match(stepTexts[2], /Start deep organize/);
  assert.match(stepTexts[3], /Settings: connect models and services/);
  assert.match(stepTexts[3], /Models & backends/);
  assert.match(stepTexts[3], /Manage models & endpoints/);
  assert.match(stepTexts[3], /local mirror if downloads are slow/);
  const plainEn = /\b(engine|judge|judging|threshold|neighbou?r)\b/i;
  for (let s = 0; s < stepTexts.length; s++) {
    assert.doesNotMatch(stepTexts[s], plainEn, `Step ${s + 1} EN must stay plain product copy`);
  }
  assert.match(app.el('[data-ems-onboarding-action="settings"]').textContent, /Open settings now/);
  assert.match(app.el('[data-ems-onboarding-action="finish"]').textContent, /Explore on my own/);

  // Open Settings, then the local runtime & model panel: verify mirror options, labels, and disallowed strings
  app.el('[data-ems-onboarding-action="settings"]').click();
  await app.tick(25);
  app.window.showTab('models');
  await app.tick(25);

  assert.equal(app.el('#models-panel-details').open, true);
  const mirrorOpts = app.all('#qs-mirror option').map((o) => o.textContent.trim());
  assert.deepEqual(mirrorOpts, ['Hugging Face (Default)', 'Custom mirror URL']);
  assert.doesNotMatch(app.el('#qs-mirror-custom').placeholder, /hf-mirror/i);

  assert.equal(app.el('#qs-btn-recommended').textContent.trim(), 'Install Recommended Bundle');
  assert.equal(app.el('#qs-btn-embedding').textContent.trim(), 'Install Search Model Only');
  assert.match(app.el('#qs-explain').textContent, /~3\.6 GB/);
  assert.match(app.el('#qs-explain').textContent, /~0\.6 GB/);
  assert.match(app.el('#tab-settings').textContent, /Enable automatically/);
  assert.ok(app.el('#geek-advanced'), 'advanced options preserved');
  assert.ok(app.el('#tpl-kind option[value="lmstudio"]'), 'external templates preserved');

  const visibleSettingsText = app.el('#tab-settings').textContent;
  for (const pat of disallowed) {
    assert.doesNotMatch(visibleSettingsText, pat, `Settings UI EN must not contain ${pat}`);
  }

  // Verify Chinese mode restores 3 mirror choices and Chinese bundle labels
  const zhApp = mountApp({ lang: 'zh', seen: true });
  t.after(() => zhApp.close());
  zhApp.window.showTab('models');
  await zhApp.tick(25);
  const zhMirrors = zhApp.all('#qs-mirror option').map((o) => o.textContent.trim());
  assert.equal(zhMirrors.length, 3, 'Chinese mode should have 3 mirror choices');
  assert.ok(zhMirrors.some((m) => m.includes('hf-mirror.com')));
  assert.equal(zhApp.el('#qs-btn-recommended').textContent.trim(), '一键安装推荐组合');
  assert.equal(zhApp.el('#qs-btn-embedding').textContent.trim(), '只装语义搜索模型');
});

test('Archive tab performs authenticated add/delete preferences, session activity, project edit, explore-in-chart, and hosts no Dreaming UI', async (t) => {
  const app = mountApp({ seen: true, token: 'secret-tok' });
  t.after(() => app.close());

  app.window.showTab('archive');
  await app.tick(25);

  // Auth header sent on /api/mem/archive
  const archCall = app.fetchCalls.find((c) => c.url.includes('api/mem/archive'));
  assert.ok(archCall);
  assert.equal(archCall.headers.Authorization, 'Bearer secret-tok');

  // Preferences rendered & section chips present
  assert.equal(app.all('#archive-pref-list .pref-item').length, 2);
  assert.ok(app.all('#archive-pref-cats .chip').length >= 3);
  assert.equal(app.el('#archive-dreaming'), null);
  assert.equal(app.el('#dream-claims-card').closest('#tab-archive'), null);

  // Add preference
  app.el('#archive-pref-add').click();
  app.el('#pref-add-input').value = '回答先给结论';
  app.el('#pref-add-save').click();
  await app.tick(25);
  const addPost = app.fetchCalls.find((c) => c.url.includes('api/mem/front/preferences') && c.method === 'POST');
  assert.ok(addPost);
  assert.match(addPost.body.text, /回答先给结论/);
  assert.equal(app.all('#archive-pref-list .pref-item').length, 3);

  // Delete preference
  app.el('#archive-pref-delete').click();
  const checks = app.all('#archive-pref-list input[type="checkbox"]');
  assert.equal(checks.length, 3);
  checks[2].checked = true;
  checks[2].dispatchEvent(new app.window.Event('change', { bubbles: true }));
  app.window.confirm = () => true;
  app.el('#archive-pref-confirm-del').click();
  await app.tick(25);
  assert.equal(app.all('#archive-pref-list .pref-item').length, 2);

  // Switch to Session activity
  app.el('#archive-layer-sessions').click();
  assert.match(app.el('#archive-session-list').textContent, /sess-alpha-1/);

  // Open project card, edit description, then explore in chart
  app.el('.project-card[data-project-name="alpha-proj"]').click();
  app.el('#proj-modal-edit').click();
  app.el('#proj-edit-summary').value = 'Updated alpha summary';
  app.el('#proj-modal-save').click();
  await app.tick(25);
  const projPost = app.fetchCalls.find((c) => c.url.includes('api/mem/front/project') && c.method === 'POST');
  assert.ok(projPost);
  assert.equal(projPost.body.summary, 'Updated alpha summary');

  // Reopen project and click Explore in star chart
  app.el('.project-card[data-project-name="alpha-proj"]').click();
  app.el('#proj-modal-graph').click();
  await app.tick(25);
  assert.equal(app.el('#tab-graph').classList.contains('on'), true);
  assert.equal(app.el('#graph-filter-project').value, 'alpha-proj');
});

test('Star Chart tab loads real graph, pans on blank drag, zooms on wheel, inspects node, and deletes edge', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  app.window.showTab('graph');
  await app.tick(25);

  const canvas = app.el('#graph-canvas');
  assert.match(app.el('#graph-stats').textContent, /2 节点 · 1 边/);

  // Blank drag pans camera
  const camXBefore = Number(canvas.dataset.camX);
  canvas.dispatchEvent(new app.window.MouseEvent('mousedown', { button: 0, clientX: 50, clientY: 50, bubbles: true }));
  app.window.dispatchEvent(new app.window.MouseEvent('mousemove', { clientX: 150, clientY: 80, bubbles: true }));
  app.window.dispatchEvent(new app.window.MouseEvent('mouseup', { clientX: 150, clientY: 80, bubbles: true }));
  assert.notEqual(Number(canvas.dataset.camX), camXBefore, 'blank drag must pan camera');

  // Wheel zooms camera
  const zoomBefore = Number(canvas.dataset.zoom);
  canvas.dispatchEvent(new app.window.WheelEvent('wheel', { deltaY: -120, clientX: 400, clientY: 250, bubbles: true, cancelable: true }));
  assert.ok(Number(canvas.dataset.zoom) > zoomBefore, 'wheel up must zoom in');

  // Search #1 opens node inspector and fetches event detail
  app.el('#graph-search-input').value = '#1';
  app.el('#graph-search-form').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
  await app.tick(25);
  assert.equal(app.el('#graph-inspector').hidden, false);
  assert.match(app.el('#graph-inspector-title').textContent, /#1/);
  assert.match(app.el('#graph-inspector-body').textContent, /Artifact note for #1/);

  // Click connected edge in inspector -> inspect edge -> delete edge
  app.el('#graph-inspector-body .graph-edge-item').click();
  assert.match(app.el('#graph-inspector-title').textContent, /#2 → #1/);
  app.el('#graph-edge-delete-btn').click();
  await app.tick(25);

  const delCall = app.fetchCalls.find((c) => c.url.includes('api/mem/graph/edge/delete'));
  assert.ok(delCall);
  assert.deepEqual(delCall.body, { src: 2, dst: 1, rel: '因为' });
  assert.match(app.el('#graph-stats').textContent, /1 节点 · 0 边/);

  // Clear search restores all nodes with 0 edges remaining
  app.el('#graph-search-clear').click();
  assert.match(app.el('#graph-stats').textContent, /2 节点 · 0 边/);
});

test('Star Chart node details confirm before forgetting a memory and refresh graph/stats', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  app.window.showTab('graph');
  await app.tick(25);
  assert.match(app.el('#graph-stats').textContent, /2 节点 · 1 边/);

  app.el('#graph-search-input').value = '#1';
  app.el('#graph-search-form').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
  await app.tick(25);
  assert.equal(app.el('#graph-inspector').hidden, false);
  assert.ok(app.el('#graph-node-forget-btn'), 'node inspector offers forgetting the memory');
  assert.equal(app.el('#graph-edge-delete-btn'), null, 'node inspector no longer exposes delete controls');

  // Danger action requires an inline second confirmation; cancel keeps the memory.
  app.el('#graph-node-forget-btn').click();
  assert.equal(app.el('#graph-node-forget-confirm').hidden, false);
  assert.equal(app.el('#graph-node-forget-btn').hidden, true);
  assert.match(app.el('#graph-node-forget-confirm').textContent, /确认遗忘这条记忆？相关连边和整理证据会一并移除/);
  app.el('#graph-node-forget-cancel').click();
  assert.equal(app.el('#graph-node-forget-confirm').hidden, true);
  assert.equal(app.el('#graph-node-forget-btn').hidden, false);
  assert.equal(app.fetchCalls.some((c) => c.url.includes('/forget')), false, 'cancel must not forget');

  // Confirm -> authenticated POST, detail closes, graph and counts refresh.
  app.el('#graph-node-forget-btn').click();
  app.el('#graph-node-forget-submit').click();
  await app.tick(60);
  const forgetCall = app.fetchCalls.find((c) => c.method === 'POST' && c.url.includes('api/mem/events/1/forget'));
  assert.ok(forgetCall, 'forget must POST to the event forget endpoint');
  assert.deepEqual(forgetCall.body, {});
  assert.equal(app.el('#graph-inspector').hidden, true);
  assert.match(app.el('#graph-stats').textContent, /1 节点 · 0 边/);
});

test('blocked localStorage auto-opens once without crashing and Guide always reopens from step 1; legacy hashes land on 4 tabs', async (t) => {
  const app = mountApp({ blockStorage: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  app.el('[data-ems-onboarding-action="skip"]').click();
  assert.equal(app.isOpen(), false);

  await app.window.refreshHealth();
  app.window.showTab('backends');
  assert.equal(app.el('#tab-settings').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="settings"]').classList.contains('on'), true);
  app.window.showTab('schedule');
  assert.equal(app.el('#tab-settings').classList.contains('on'), true);
  app.window.showTab('logs');
  assert.equal(app.el('#tab-settings').classList.contains('on'), true);
  assert.equal(app.el('#settings-logs-pane').hidden, false);
  app.window.showTab('overview');
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);
  app.window.showTab('engine');
  assert.equal(app.el('#tab-settings').classList.contains('on'), true);
  app.window.showTab('dream');
  assert.equal(app.el('#tab-dreaming').classList.contains('on'), true);
  app.window.maybeAutoOpenOnboarding();
  assert.equal(app.isOpen(), false);

  app.el('[data-ems-onboarding-open]').click();
  assert.equal(app.isOpen(), true);
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');
});

for (const lang of ['zh', 'en']) {
  test(`Web UI (${lang}): Engine lifecycle badge covers default/custom/persistent and stays hidden for older service`, async (t) => {
    const app = mountApp({
      lang, seen: true,
      healthExtra: { lifecycle: { mode: 'on-demand', idle_timeout: 600 } },
      statusData: { backends: [], runs: [], paused: false, lifecycle: { mode: 'on-demand', idle_timeout: 600 } },
    });
    t.after(() => app.close());
    await app.tick(25);
    app.window.showTab('engine');
    await app.tick(25);
    const badge = app.el('#engine-lifecycle-badge');
    assert.equal(badge.hidden, false);
    assert.equal(
      badge.textContent,
      lang === 'en' ? 'On-demand (sleeps after 10 min idle)' : '按需运行（空闲 10 分钟后自动休眠）',
    );

    app.setStatus({ backends: [], runs: [], paused: false, lifecycle: { mode: 'on-demand', idle_timeout: 180 } });
    app.setHealthExtra({ lifecycle: { mode: 'on-demand', idle_timeout: 180 } });
    await app.window.refreshHealth();
    app.window.showTab('engine');
    await app.tick(25);
    assert.equal(
      badge.textContent,
      lang === 'en' ? 'On-demand (sleeps after 3 min idle)' : '按需运行（空闲 3 分钟后自动休眠）',
    );

    app.setStatus({ backends: [], runs: [], paused: false, lifecycle: { mode: 'persistent', idle_timeout: 0 } });
    app.setHealthExtra({ lifecycle: { mode: 'persistent', idle_timeout: 0 } });
    await app.window.refreshHealth();
    app.window.showTab('engine');
    await app.tick(25);
    assert.equal(badge.textContent, lang === 'en' ? 'Always-on' : '常驻运行');

    // Older service without lifecycle makes no claims
    app.setStatus({ backends: [], runs: [], paused: false });
    app.setHealthExtra({});
    await app.window.refreshHealth();
    app.window.showTab('engine');
    await app.tick(25);
    assert.equal(badge.hidden, true);
    assert.equal(badge.textContent, '');
    assert.doesNotMatch(app.el('#tab-settings').textContent, /Always-on|On-demand|常驻运行|按需运行/);
  });

  test(`Web UI (${lang}): Stop service modal cancel/Escape, confirm POST /api/shutdown, error feedback, never relaunches`, async (t) => {
    const app = mountApp({ lang, seen: true });
    t.after(() => app.close());
    await app.tick(25);

    const stopBtn = app.el('#shutdown');
    const modal = app.el('#shutdown-modal');
    assert.ok(stopBtn);
    assert.equal(stopBtn.textContent.trim(), lang === 'en' ? 'Stop service' : '停止服务');

    // Cancel path
    stopBtn.click();
    assert.equal(modal.classList.contains('on'), true);
    app.el('#shutdown-cancel').click();
    assert.equal(modal.classList.contains('on'), false);
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/shutdown')), false);

    // Escape path
    stopBtn.click();
    assert.equal(modal.classList.contains('on'), true);
    app.key('Escape');
    assert.equal(modal.classList.contains('on'), false);
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/shutdown')), false);

    // Error path
    app.setOnShutdown(async () => ({ ok: false, status: 502, json: async () => ({ error: 'stop failed' }) }));
    stopBtn.click();
    app.el('#shutdown-ok').click();
    await app.tick(25);
    assert.match(app.el('#restart-status').textContent, /stop failed/);
    assert.match(app.el('#toast').textContent, /stop failed/);
    assert.equal(stopBtn.disabled, false);
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/restart')), false);

    // Confirm copy says in-flight work finishes first
    stopBtn.click();
    assert.match(app.el('#shutdown-modal .modal').textContent, lang === 'en' ? /In-flight work will finish first/ : /正在进行的工作/);
    app.el('#shutdown-cancel').click();
    assert.equal(modal.classList.contains('on'), false);

    // Confirm success path, never relaunches
    app.fetchCalls.length = 0;
    app.setOnShutdown(async () => ({ ok: true, json: async () => ({ ok: true, stopping: true }) }));
    stopBtn.click();
    app.el('#shutdown-ok').click();
    await app.tick(25);
    const shutCall = app.fetchCalls.find((c) => c.url.includes('api/shutdown') && c.method === 'POST');
    assert.ok(shutCall);
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/restart')), false, 'never calls restart');
    assert.match(
      app.el('#restart-status').textContent,
      lang === 'en' ? /Stop requested.*Reopen the Agent or launch eventmem/ : /已请求停止服务.*重新打开 Agent 或启动 eventmem/,
    );
    // The service must stay stopped until a new instance answers health.
    assert.equal(stopBtn.disabled, true, 'stop stays disabled while stopped');
    assert.match(app.el('#health').textContent, lang === 'en' ? /Service stopped/ : /服务已停止/);
    await app.window.refreshHealth();
    assert.equal(stopBtn.disabled, true, 'same instance must not unlock');
    app.setHealthExtra({ instance_id: 'inst-next' });
    await app.window.refreshHealth();
    await app.tick(20);
    assert.equal(app.el('#restart-status').textContent, '', 'feedback clears on a genuinely new instance');
    assert.equal(stopBtn.disabled, false, 'controls unlock once the service is back');
  });

  test(`Web UI (${lang}): Spotlight examples appear only on matching empty steps and remove on leave/close/data`, async (t) => {
    const emptyArchive = { preferences: { configured: true, text: '' }, projects: [], sessions: [] };
    const emptyGraph = { events: [], edges: [], pairs: [], positions: [], projects: [], kinds: ['决定', '尝试', '结果', '变更', '教训'], rels: ['改变', '否定', '重复', '因为', '细化'] };
    const app = mountApp({ lang, archiveData: emptyArchive, graphData: emptyGraph });
    t.after(() => app.close());
    await app.tick(25);

    // Auto-opened on Step 1 with empty data -> examples are visible right away
    assert.equal(app.all('[data-tour-example="preferences"]').length, 2);
    assert.equal(app.all('[data-tour-example="projects"]').length, 2);
    assert.equal(app.el('[data-tour-example="graph"]'), null);

    // Step 1 (Archive): two read-only sample prefs (concise first & default Python) + two sample project cards
    app.el('[data-ems-onboarding-step="1"]').click();
    await app.tick(25);
    const prefExamples = app.all('[data-tour-example="preferences"]');
    assert.equal(prefExamples.length, 2);
    for (const item of prefExamples) {
      assert.equal(item.tagName, 'DIV');
      assert.ok(item.classList.contains('example-item'));
      assert.match(item.textContent, lang === 'en' ? /Example/ : /示例/);
    }
    const combinedPrefs = prefExamples.map((n) => n.textContent).join('\n');
    assert.match(combinedPrefs, lang === 'en' ? /concise/i : /精简/);
    assert.match(combinedPrefs, /Python/);
    prefExamples[0].click();
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/mem/front/preferences') && c.method === 'POST'), false);

    const projExamples = app.all('[data-tour-example="projects"]');
    assert.equal(projExamples.length, 2);
    for (const card of projExamples) {
      assert.equal(card.tagName, 'DIV');
      assert.ok(card.classList.contains('example-card'));
      assert.match(card.textContent, lang === 'en' ? /Example/ : /示例/);
      assert.match(card.textContent, /\d+/);
    }

    // Real data appears while on Step 1 -> both examples removed immediately
    app.setArchive(defaultArchive());
    app.el('#archive-refresh').click();
    await app.tick(25);
    assert.equal(app.el('[data-tour-example="projects"]'), null, 'real data removes project examples');
    assert.equal(app.el('[data-tour-example="preferences"]'), null, 'real prefs remove preference examples');

    // Step 2 (Star Chart): empty canvas overlay with themed SVG and localized hint
    app.el('[data-ems-onboarding-step="2"]').click();
    await app.tick(25);
    const graphOverlay = app.el('[data-tour-example="graph"]');
    assert.ok(graphOverlay);
    assert.match(graphOverlay.textContent, lang === 'en' ? /Example/ : /示例/);
    assert.match(graphOverlay.textContent, lang === 'en' ? /No memories yet/ : /暂无记忆/);
    const circles = graphOverlay.querySelectorAll('svg circle');
    const lines = graphOverlay.querySelectorAll('svg line');
    assert.ok(circles.length >= 4 && circles.length <= 5);
    assert.ok(lines.length >= 4);

    // Real graph data appears while on Step 2 -> overlay removed immediately
    app.setGraph(defaultGraph());
    app.el('#graph-refresh').click();
    await app.tick(25);
    assert.equal(app.el('[data-tour-example="graph"]'), null, 'real graph removes graph overlay');

    // Empty graph restores the overlay while the guide is on that step; closing removes it immediately
    app.setGraph(emptyGraph);
    app.el('#graph-refresh').click();
    await app.tick(25);
    assert.ok(app.el('[data-tour-example="graph"]'), 'empty graph restores the overlay on the graph step');
    app.el('[data-ems-onboarding-action="close"]').click();
    assert.equal(app.el('[data-tour-example]'), null, 'closing guide removes overlay immediately');
  });

  test(`Web UI (${lang}): unconfigured empty prefs keep the real notice beside the samples`, async (t) => {
    const emptyArchive = { preferences: { configured: false, text: '' }, projects: [], sessions: [] };
    const app = mountApp({ lang, archiveData: emptyArchive, graphData: { events: [], edges: [], pairs: [], positions: [], projects: [] } });
    t.after(() => app.close());
    await app.tick(25);
    app.el('[data-ems-onboarding-step="1"]').click();
    await app.tick(25);
    assert.equal(app.all('[data-tour-example="preferences"]').length, 2);
    const notice = app.el('#archive-pref-list .sub');
    assert.ok(notice, 'real empty notice stays visible beside the examples');
    assert.match(notice.textContent, lang === 'en' ? /No front-memory directory configured/ : /未配置前置记忆目录/);
    assert.equal(app.fetchCalls.some((c) => c.url.includes('api/mem/front/preferences') && c.method === 'POST'), false);
  });

  test(`Web UI (${lang}): Spotlight examples stay hidden when loading, errored, or graph is merely filtered`, async (t) => {
    const loadingApp = mountApp({ lang, hangArchive: true, hangGraph: true });
    t.after(() => loadingApp.close());
    loadingApp.el('[data-ems-onboarding-step="1"]').click();
    await loadingApp.tick(15);
    assert.equal(loadingApp.el('[data-tour-example="preferences"]'), null);
    assert.equal(loadingApp.el('[data-tour-example="projects"]'), null);
    loadingApp.el('[data-ems-onboarding-step="2"]').click();
    await loadingApp.tick(15);
    assert.equal(loadingApp.el('[data-tour-example="graph"]'), null);

    const errApp = mountApp({ lang, archiveError: 'archive down', graphError: 'graph down' });
    t.after(() => errApp.close());
    errApp.el('[data-ems-onboarding-step="1"]').click();
    await errApp.tick(25);
    assert.equal(errApp.el('[data-tour-example="preferences"]'), null);
    errApp.el('[data-ems-onboarding-step="2"]').click();
    await errApp.tick(25);
    assert.equal(errApp.el('[data-tour-example="graph"]'), null);

    // Filtered empty graph (real events > 0, filtered to 0 visible nodes) -> NO Step 2 overlay
    const filteredApp = mountApp({ lang, seen: true });
    t.after(() => filteredApp.close());
    filteredApp.window.showTab('graph');
    await filteredApp.tick(25);
    filteredApp.el('#graph-search-input').value = '#999999';
    filteredApp.el('#graph-search-form').dispatchEvent(new filteredApp.window.Event('submit', { bubbles: true, cancelable: true }));
    await filteredApp.tick(25);
    assert.match(filteredApp.el('#graph-stats').textContent, /^0 /);
    filteredApp.el('[data-ems-onboarding-open]').click();
    filteredApp.el('[data-ems-onboarding-step="2"]').click();
    await filteredApp.tick(25);
    assert.equal(filteredApp.el('[data-tour-example="graph"]'), null, 'filtered empty graph must NOT show example');
  });
}
