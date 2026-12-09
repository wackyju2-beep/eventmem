// Offline jsdom contract & interaction tests for standalone Web Spotlight tour,
// Archive, Star Chart, and Engine/Model localization.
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
      return { ok: true, json: async () => ({ effective: { decision: { backends: [] }, edges: {} } }) };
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

test('CSS uses responsive spotlight and overlay layout rules', () => {
  assert.match(STYLE_CSS, /\.onboarding-layer\s*\{[^}]*position:\s*fixed/);
  assert.match(STYLE_CSS, /\.onboarding-spotlight\s*\{[^}]*position:\s*fixed/);
  assert.match(STYLE_CSS, /\.modal\.modal-onboarding\s*\{[^}]*width:\s*min\(42rem,\s*100%\)/);
  assert.match(STYLE_CSS, /max-height:\s*calc\(100vh\s*-\s*32px\)/);
  assert.match(STYLE_CSS, /\.modal\.modal-onboarding\s*\{[^}]*overflow-y:\s*auto/);
});

test('6-step Spotlight tour auto-opens without blocking on optional APIs, switches real tabs, and targets distinct data-tour elements', async (t) => {
  const app = mountApp({ hangOptionalApis: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  const backdrop = app.el('[data-ems-onboarding-backdrop]');
  const dialog = backdrop.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(dialog.contains(app.window.document.activeElement));

  assert.deepEqual(
    app.all('[data-ems-onboarding-step]').map((b) => b.dataset.emsOnboardingStep),
    ['1', '2', '3', '4', '5', '6'],
  );
  for (const action of ['close', 'skip', 'prev', 'next', 'finish', 'engine']) {
    assert.ok(app.el(`[data-ems-onboarding-action="${action}"]`), `missing action ${action}`);
  }

  // Step 1: centered welcome cards
  assert.equal(app.el('#onboarding-count').textContent, '01 / 06');
  assert.equal(backdrop.classList.contains('is-centered'), true);
  assert.equal(app.el('#onboarding-spotlight').hidden, true);
  assert.equal(app.all('#onboarding-body .onboarding-step-card').length, 3);
  assert.match(app.el('#onboarding-body').textContent, /单独保存重要讨论记录/);
  assert.match(app.el('#onboarding-body').textContent, /全局习惯与项目档案分开管理/);
  assert.match(app.el('#onboarding-body').textContent, /关联记忆辅助后续检索/);
  assert.equal(app.el('[data-ems-onboarding-action="prev"]').disabled, true);

  // Bounded ArrowLeft
  app.key('ArrowLeft');
  assert.equal(app.el('#onboarding-count').textContent, '01 / 06');

  // Step 2: switches to Archive tab, targets [data-tour="preferences"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '02 / 06');
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="archive"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="preferences"]'));
  assert.match(app.el('#onboarding-body').textContent, /常驻偏好/);
  assert.match(app.el('#onboarding-body').textContent, /会话活动/);

  // Step 3: Archive tab, targets [data-tour="projects"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '03 / 06');
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="projects"]'));
  assert.match(app.el('#onboarding-body').textContent, /在星图中探索 →/);

  // Step 4: switches to Star Chart tab, targets [data-tour="graph-canvas"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '04 / 06');
  assert.equal(app.el('#tab-graph').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="graph"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="graph-canvas"]'));
  assert.ok(app.all('#onboarding-body kbd').length >= 4);
  assert.match(app.el('#onboarding-body').textContent, /拖动空白处/);
  assert.match(app.el('#onboarding-body').textContent, /滚轮/);
  assert.match(app.el('#onboarding-body').textContent, /删除误判边/);

  // Step 5: switches to Engine tab, targets [data-tour="models-runtime"]
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '05 / 06');
  assert.equal(app.el('#tab-engine').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="engine"]').classList.contains('on'), true);
  assert.ok(app.el('[data-tour="models-runtime"]'));
  assert.match(app.el('#onboarding-body').textContent, /关键词检索/);
  assert.match(app.el('#onboarding-body').textContent, /一键安装推荐组合/);
  assert.match(app.el('#onboarding-body').textContent, /国内镜像源/);
  assert.match(app.el('#onboarding-body').textContent, /LM Studio/);

  // Step 6: Engine finishing CTAs
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '06 / 06');
  assert.equal(app.el('[data-ems-onboarding-action="next"]').hidden, true);
  assert.equal(app.el('[data-ems-onboarding-action="engine"]').hidden, false);
  assert.equal(app.el('[data-ems-onboarding-action="finish"]').hidden, false);

  // Bounded ArrowRight
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '06 / 06');
  assert.equal(app.isOpen(), true);

  // Dot click jumps back to Step 2
  app.el('[data-ems-onboarding-step="2"]').click();
  assert.equal(app.el('#onboarding-count').textContent, '02 / 06');
  assert.equal(app.el('#tab-archive').classList.contains('on'), true);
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

  // Open on step 2 (offscreen target triggers scrollIntoView)
  app.el('[data-ems-onboarding-open]').click();
  app.el('[data-ems-onboarding-step="2"]').click();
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

  // Step 4: full-viewport graph-canvas gets trimmed so spotlight + dialog never overlap
  app.el('[data-ems-onboarding-step="4"]').click();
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

test('Tab trap, Escape focus restore, all dismissal paths, and Step 6 opens model panel', async (t) => {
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
      inst.el('[data-ems-onboarding-step="6"]').click();
      inst.el('[data-ems-onboarding-action="finish"]').click();
    }
    assert.equal(inst.isOpen(), false, `${mode} closes`);
    assert.equal(inst.window.localStorage.getItem(KEY), 'done', `${mode} persists done`);
    await inst.close();
  }

  // Step 6 primary CTA ("Open model setup now") closes tour and actually opens Model panel
  const step6 = mountApp();
  t.after(() => step6.close());
  await step6.tick(20);
  step6.el('[data-ems-onboarding-step="6"]').click();
  assert.equal(step6.el('#models-panel-details').open, false);
  step6.el('[data-ems-onboarding-action="engine"]').click();
  assert.equal(step6.isOpen(), false);
  assert.equal(step6.window.localStorage.getItem(KEY), 'done');
  assert.equal(step6.el('#tab-engine').classList.contains('on'), true);
  assert.equal(step6.el('nav button[data-tab="engine"]').classList.contains('on'), true);
  assert.equal(step6.el('#models-panel-details').open, true, 'Step 6 CTA opens model panel');
  assert.equal(step6.el('#tab-models').classList.contains('on'), true);
  assert.equal(step6.el('#engine-open-models-btn').getAttribute('aria-expanded'), 'true');
});

test('English localization: 6 bilingual steps, mirror choices, button labels, and no disallowed parameter names or China mirror hints', async (t) => {
  const app = mountApp({ lang: 'en' });
  t.after(() => app.close());
  await app.tick(25);

  assert.equal(app.isOpen(), true);
  assert.equal(app.window.document.documentElement.lang, 'en');

  // Verify English 6 steps and check zero disallowed terms across all steps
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
  for (let s = 1; s <= 6; s++) {
    app.el(`[data-ems-onboarding-step="${s}"]`).click();
    const txt = `${app.el('#onboarding-title').textContent}\n${app.el('#onboarding-lead').textContent}\n${app.el('#onboarding-body').textContent}`;
    stepTexts.push(txt);
    for (const pat of disallowed) {
      assert.doesNotMatch(txt, pat, `Step ${s} EN must not contain ${pat}`);
    }
  }
  assert.match(stepTexts[0], /Save important discussion notes separately/);
  assert.match(stepTexts[0], /Separate global habits from project archives/);
  assert.match(stepTexts[0], /Related memories aid retrieval/);
  assert.match(stepTexts[1], /Long-Term Preferences/);
  assert.match(stepTexts[2], /Explore in star chart/);
  assert.match(stepTexts[3], /Star Chart Canvas/);
  assert.match(stepTexts[4], /Keyword search is active by default|Keyword search works/);
  assert.match(stepTexts[4], /Install Recommended Bundle/);
  assert.match(stepTexts[4], /LM Studio/);
  assert.match(app.el('[data-ems-onboarding-action="engine"]').textContent, /Open model setup now/);
  assert.match(app.el('[data-ems-onboarding-action="finish"]').textContent, /Explore on my own/);

  // Open model panel and verify mirror options, labels, and disallowed strings in EN
  app.el('[data-ems-onboarding-action="engine"]').click();
  await app.tick(25);

  const mirrorOpts = app.all('#qs-mirror option').map((o) => o.textContent.trim());
  assert.deepEqual(mirrorOpts, ['Hugging Face (Default)', 'Custom mirror URL']);
  assert.doesNotMatch(app.el('#qs-mirror-custom').placeholder, /hf-mirror/i);

  assert.equal(app.el('#qs-btn-recommended').textContent.trim(), 'Install Recommended Bundle');
  assert.equal(app.el('#qs-btn-embedding').textContent.trim(), 'Install Search Model Only');
  assert.match(app.el('#qs-explain').textContent, /~3\.6 GB/);
  assert.match(app.el('#qs-explain').textContent, /~0\.6 GB/);
  assert.match(app.el('#tab-engine').textContent, /Enable automatically/);
  assert.ok(app.el('#geek-advanced'), 'advanced options preserved');
  assert.ok(app.el('#tpl-kind option[value="lmstudio"]'), 'external templates preserved');

  const visibleEngineText = app.el('#tab-engine').textContent;
  for (const pat of disallowed) {
    assert.doesNotMatch(visibleEngineText, pat, `Engine UI EN must not contain ${pat}`);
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

test('Archive tab performs authenticated add/delete preferences, session activity, project edit, and explore-in-chart', async (t) => {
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

test('blocked localStorage auto-opens once without crashing and Guide always reopens from step 1', async (t) => {
  const app = mountApp({ blockStorage: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  app.el('[data-ems-onboarding-action="skip"]').click();
  assert.equal(app.isOpen(), false);

  await app.window.refreshHealth();
  app.window.showTab('backends');
  app.window.showTab('overview');
  app.window.maybeAutoOpenOnboarding();
  assert.equal(app.isOpen(), false);

  app.el('[data-ems-onboarding-open]').click();
  assert.equal(app.isOpen(), true);
  assert.equal(app.el('#onboarding-count').textContent, '01 / 06');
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
    assert.doesNotMatch(app.el('#tab-engine').textContent, /Always-on|On-demand|常驻运行|按需运行/);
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

    assert.equal(app.el('[data-tour-example]'), null);

    // Step 2: two read-only sample prefs (concise first & default Python)
    app.el('[data-ems-onboarding-step="2"]').click();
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

    // Step 3: Step 2 removed, two sample project cards shown
    app.el('[data-ems-onboarding-step="3"]').click();
    await app.tick(25);
    assert.equal(app.el('[data-tour-example="preferences"]'), null);
    const projExamples = app.all('[data-tour-example="projects"]');
    assert.equal(projExamples.length, 2);
    for (const card of projExamples) {
      assert.equal(card.tagName, 'DIV');
      assert.ok(card.classList.contains('example-card'));
      assert.match(card.textContent, lang === 'en' ? /Example/ : /示例/);
      assert.match(card.textContent, /\d+/);
    }

    // Real data appears while on Step 3 -> example removed immediately
    app.setArchive(defaultArchive());
    app.el('#archive-refresh').click();
    await app.tick(25);
    assert.equal(app.el('[data-tour-example="projects"]'), null, 'real data removes Step 3 examples');

    // Step 4: real empty canvas overlay with themed SVG and localized hint
    app.el('[data-ems-onboarding-step="4"]').click();
    await app.tick(25);
    const graphOverlay = app.el('[data-tour-example="graph"]');
    assert.ok(graphOverlay);
    assert.match(graphOverlay.textContent, lang === 'en' ? /Example/ : /示例/);
    assert.match(graphOverlay.textContent, lang === 'en' ? /No memories yet/ : /暂无记忆/);
    const circles = graphOverlay.querySelectorAll('svg circle');
    const lines = graphOverlay.querySelectorAll('svg line');
    assert.ok(circles.length >= 4 && circles.length <= 5);
    assert.ok(lines.length >= 4);

    // Real graph data appears while on Step 4 -> overlay removed immediately
    app.setGraph(defaultGraph());
    app.el('#graph-refresh').click();
    await app.tick(25);
    assert.equal(app.el('[data-tour-example="graph"]'), null, 'real graph removes Step 4 overlay');

    // Also verify closing removes Step 4 overlay when graph is empty
    app.setGraph(emptyGraph);
    app.el('#graph-refresh').click();
    await app.tick(25);
    assert.ok(app.el('[data-tour-example="graph"]'));
    app.el('[data-ems-onboarding-action="close"]').click();
    assert.equal(app.el('[data-tour-example]'), null, 'closing guide removes overlay immediately');
  });

  test(`Web UI (${lang}): unconfigured empty prefs keep the real notice beside the samples`, async (t) => {
    const emptyArchive = { preferences: { configured: false, text: '' }, projects: [], sessions: [] };
    const app = mountApp({ lang, archiveData: emptyArchive, graphData: { events: [], edges: [], pairs: [], positions: [], projects: [] } });
    t.after(() => app.close());
    await app.tick(25);
    app.el('[data-ems-onboarding-step="2"]').click();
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
    loadingApp.el('[data-ems-onboarding-step="2"]').click();
    await loadingApp.tick(15);
    assert.equal(loadingApp.el('[data-tour-example="preferences"]'), null);
    loadingApp.el('[data-ems-onboarding-step="3"]').click();
    await loadingApp.tick(15);
    assert.equal(loadingApp.el('[data-tour-example="projects"]'), null);
    loadingApp.el('[data-ems-onboarding-step="4"]').click();
    await loadingApp.tick(15);
    assert.equal(loadingApp.el('[data-tour-example="graph"]'), null);

    const errApp = mountApp({ lang, archiveError: 'archive down', graphError: 'graph down' });
    t.after(() => errApp.close());
    errApp.el('[data-ems-onboarding-step="2"]').click();
    await errApp.tick(25);
    assert.equal(errApp.el('[data-tour-example="preferences"]'), null);
    errApp.el('[data-ems-onboarding-step="4"]').click();
    await errApp.tick(25);
    assert.equal(errApp.el('[data-tour-example="graph"]'), null);

    // Filtered empty graph (real events > 0, filtered to 0 visible nodes) -> NO Step 4 overlay
    const filteredApp = mountApp({ lang, seen: true });
    t.after(() => filteredApp.close());
    filteredApp.window.showTab('graph');
    await filteredApp.tick(25);
    filteredApp.el('#graph-search-input').value = '#999999';
    filteredApp.el('#graph-search-form').dispatchEvent(new filteredApp.window.Event('submit', { bubbles: true, cancelable: true }));
    await filteredApp.tick(25);
    assert.match(filteredApp.el('#graph-stats').textContent, /^0 /);
    filteredApp.el('[data-ems-onboarding-open]').click();
    filteredApp.el('[data-ems-onboarding-step="4"]').click();
    await filteredApp.tick(25);
    assert.equal(filteredApp.el('[data-tour-example="graph"]'), null, 'filtered empty graph must NOT show example');
  });
}
