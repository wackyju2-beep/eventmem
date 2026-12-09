// Offline jsdom contract & interaction tests for standalone Web onboarding.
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

function mountApp({ url = 'http://localhost/', blockStorage = false, seen = false, hangOptionalApis = false } = {}) {
  const dom = new JSDOM(HTML, { url, runScripts: 'outside-only' });
  const { window } = dom;
  const fetchCalls = [];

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

  window.fetch = async (reqUrl) => {
    fetchCalls.push(String(reqUrl));
    if (hangOptionalApis && (String(reqUrl).includes('api/models') || String(reqUrl).includes('api/i18n'))) {
      return new Promise(() => {});
    }
    if (String(reqUrl).includes('api/health')) {
      return { ok: true, json: async () => ({ schema: 12, pid: 101, db: 'test.db', instance_id: 'inst-1' }) };
    }
    if (String(reqUrl).includes('api/config')) {
      return { ok: true, json: async () => ({ effective: { decision: { backends: [] }, edges: {} } }) };
    }
    return { ok: true, json: async () => ({}) };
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

  const close = async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
    dom.window.close();
  };

  return { dom, window, el, all, key, isOpen, fetchCalls, close };
}

test('CSS uses existing vars/modal styling and responsive ~42rem overlay rules', () => {
  assert.match(STYLE_CSS, /\.modal\.modal-onboarding\s*\{[^}]*width:\s*min\(42rem,\s*100%\)/);
  assert.match(STYLE_CSS, /max-height:\s*calc\(100vh\s*-\s*32px\)/);
  assert.match(STYLE_CSS, /\.onboarding-body\s*\{[^}]*overflow-y:\s*auto/);
});

test('auto-opens once on ready without blocking on optional APIs and exposes stable hooks/copy', async (t) => {
  const app = mountApp({ hangOptionalApis: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  const backdrop = app.el('[data-ems-onboarding-backdrop]');
  const dialog = backdrop.querySelector('[role="dialog"]');
  assert.ok(dialog, 'dialog with role=dialog exists');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(dialog.getAttribute('aria-label') || dialog.getAttribute('aria-labelledby'), 'accessible label present');
  assert.ok(dialog.contains(app.window.document.activeElement), 'focus moved into dialog on open');

  // Verify stable hooks
  assert.ok(app.el('[data-ems-onboarding-open]'));
  assert.deepEqual(
    app.all('[data-ems-onboarding-step]').map((b) => b.dataset.emsOnboardingStep),
    ['1', '2', '3', '4'],
  );
  for (const action of ['close', 'skip', 'prev', 'next', 'finish', 'engine']) {
    assert.ok(app.el(`[data-ems-onboarding-action="${action}"]`), `missing action hook ${action}`);
  }

  // Step 1: 记忆架构
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');
  assert.equal(app.el('#onboarding-title').textContent, '记忆架构');
  assert.match(app.el('#onboarding-lead').textContent, /原子事件.*项目与偏好.*关系图谱/);
  assert.equal(app.all('#onboarding-body .onboarding-step-card').length, 3);
  assert.match(app.el('#onboarding-body').textContent, /FTS5/);
  assert.equal(app.el('[data-ems-onboarding-action="prev"]').disabled, true);
  assert.equal(app.el('[data-ems-onboarding-action="finish"]').hidden, true);
  assert.equal(app.el('[data-ems-onboarding-action="engine"]').hidden, true);

  // Bounded ArrowLeft on step 1
  app.key('ArrowLeft');
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');

  // Step 2: 档案 (honest about DSH/Hermes host UI)
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '02 / 04');
  assert.equal(app.el('#onboarding-title').textContent, '档案');
  assert.match(app.el('#onboarding-lead').textContent, /DSH\s*\/\s*Hermes/);
  assert.match(app.el('#onboarding-lead').textContent, /概览/);
  assert.equal(app.all('#onboarding-body .onboarding-step-card').length, 3);
  assert.match(app.el('#onboarding-body').textContent, /在星图中探索 →/);

  // Step 3: 星图 (kbd chips + honest about standalone Web)
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '03 / 04');
  assert.equal(app.el('#onboarding-title').textContent, '星图');
  assert.match(app.el('#onboarding-lead').textContent, /DSH\s*\/\s*Hermes/);
  assert.ok(app.all('#onboarding-body kbd').length >= 4);
  assert.match(app.el('#onboarding-body').textContent, /左键拖动/);
  assert.match(app.el('#onboarding-body').textContent, /滚轮/);
  assert.match(app.el('#onboarding-body').textContent, /Shift/);

  // Step 4: 引擎 (two cards, actual Web tabs, final CTAs)
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '04 / 04');
  assert.equal(app.el('#onboarding-title').textContent, '引擎');
  assert.equal(app.all('#onboarding-body .onboarding-two-cards .card').length, 2);
  assert.match(app.el('#onboarding-body').textContent, /hf-mirror\.com/);
  assert.match(app.el('#onboarding-body').textContent, /Qwen3-0\.6B/);
  assert.match(app.el('#onboarding-body').textContent, /LM Studio/);
  assert.equal(app.el('[data-ems-onboarding-action="next"]').hidden, true);
  assert.equal(app.el('[data-ems-onboarding-action="skip"]').hidden, false);
  assert.equal(app.el('[data-ems-onboarding-action="finish"]').hidden, false);
  assert.equal(app.el('[data-ems-onboarding-action="engine"]').hidden, false);

  // Bounded ArrowRight on step 4 (does not wrap or dismiss)
  app.key('ArrowRight');
  assert.equal(app.el('#onboarding-count').textContent, '04 / 04');
  assert.equal(app.isOpen(), true);

  // Dot click jumps directly to step 2
  app.el('[data-ems-onboarding-step="2"]').click();
  assert.equal(app.el('#onboarding-count').textContent, '02 / 04');
});

test('Tab/Shift+Tab trap focus inside dialog and Escape restores prior focus', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), false);

  const guideBtn = app.el('[data-ems-onboarding-open]');
  guideBtn.focus();
  assert.equal(app.window.document.activeElement, guideBtn);

  guideBtn.click();
  assert.equal(app.isOpen(), true);
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');

  const firstFocusable = app.el('[data-ems-onboarding-step="1"]');
  const nextBtn = app.el('[data-ems-onboarding-action="next"]');

  // Forward Tab from last focusable wraps to first focusable (step 1 dot)
  nextBtn.focus();
  app.key('Tab');
  assert.equal(app.window.document.activeElement, firstFocusable);

  // Shift+Tab from first focusable wraps to last focusable (next button)
  app.key('Tab', { shiftKey: true });
  assert.equal(app.window.document.activeElement, nextBtn);

  // Escape closes and restores focus to Guide button
  app.key('Escape');
  assert.equal(app.isOpen(), false);
  assert.equal(app.window.document.activeElement, guideBtn);

  // Key events are unbound/ignored while closed
  app.key('ArrowRight');
  assert.equal(app.isOpen(), false);
});

test('all dismissal paths mark localStorage done; inner clicks do not dismiss; engine switches to models tab', async (t) => {
  for (const mode of ['close', 'skip', 'backdrop', 'finish']) {
    const app = mountApp();
    assert.equal(app.isOpen(), true);

    // Clicking inside dialog card must not dismiss
    app.el('#onboarding-title').click();
    assert.equal(app.isOpen(), true);
    assert.equal(app.window.localStorage.getItem(KEY), null);

    if (mode === 'close') app.el('[data-ems-onboarding-action="close"]').click();
    if (mode === 'skip') app.el('[data-ems-onboarding-action="skip"]').click();
    if (mode === 'backdrop') {
      const backdrop = app.el('[data-ems-onboarding-backdrop]');
      backdrop.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true }));
    }
    if (mode === 'finish') {
      app.el('[data-ems-onboarding-step="4"]').click();
      app.el('[data-ems-onboarding-action="finish"]').click();
    }

    assert.equal(app.isOpen(), false, `${mode} should close modal`);
    assert.equal(app.window.localStorage.getItem(KEY), 'done', `${mode} should mark done`);
    await app.close();
  }

  // Final CTA: 去引擎页配模型 switches actual standalone Web Model panel (#tab-models)
  const app = mountApp();
  t.after(() => app.close());
  app.el('[data-ems-onboarding-step="4"]').click();
  app.el('[data-ems-onboarding-action="engine"]').click();
  assert.equal(app.isOpen(), false);
  assert.equal(app.window.localStorage.getItem(KEY), 'done');
  assert.equal(app.el('#tab-models').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="models"]').classList.contains('on'), true);
  assert.equal(app.el('nav button[data-tab="engine"]'), null, 'must not create a synthetic Engine tab');
  assert.equal(app.window.location.hash, '#models');
  assert.equal(app.window.document.activeElement, app.el('nav button[data-tab="models"]'));
});

test('already-seen does not auto-open; manual 使用指南 still opens from step 1', async (t) => {
  const app = mountApp({ seen: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), false);
  app.el('[data-ems-onboarding-open]').click();
  assert.equal(app.isOpen(), true);
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');
});

test('blocked localStorage auto-opens once without crashing and never duplicate auto-shows', async (t) => {
  const app = mountApp({ blockStorage: true });
  t.after(() => app.close());

  assert.equal(app.isOpen(), true);
  app.el('[data-ems-onboarding-action="skip"]').click();
  assert.equal(app.isOpen(), false);

  // Repeated health refreshes / tab switches / background ticks must not re-open onboarding
  await app.window.refreshHealth();
  app.window.showTab('backends');
  app.window.showTab('overview');
  app.window.maybeAutoOpenOnboarding();
  assert.equal(app.isOpen(), false);

  // Manual trigger still opens from step 1
  app.el('[data-ems-onboarding-open]').click();
  assert.equal(app.isOpen(), true);
  assert.equal(app.el('#onboarding-count').textContent, '01 / 04');
});
