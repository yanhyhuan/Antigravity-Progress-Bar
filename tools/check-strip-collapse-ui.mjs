// End-to-end headless Chromium/Edge CDP regression for Issue #32 (Context
// composition inspector + in-place footer morph for per-chip visibility &
// footer placement + narrow/subagent compression compatibility) and Issue #21/#26
// (cost-space estimatedFullUsd display in usage-ui). Zero external dependencies.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { accessSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpConnection } from '../compat/runtime-ui.mjs';
import { trajectoryMetrics } from '../sidecars/panel/metrics.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const extract = s => s.slice(s.indexOf('module.exports = ') + 17).trim().replace(/;$/, '');
const SCREENSHOT_DIR = process.env.AG_PULSE_STRIP_SCREENSHOTS || null;

function findBrowser() {
  const candidates = [
    process.env.AG_EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const file of candidates) {
    try { accessSync(file); return file; } catch {}
  }
  return null;
}

const BROWSER_EXE = findBrowser();
if (!BROWSER_EXE) {
  console.log('SKIP: No Chromium/Edge executable found');
  process.exit(0);
}

function killBrowser(child) {
  if (!child) return;
  try { child.stderr?.destroy(); } catch {}
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore', windowsHide: true, timeout: 15000 });
  } else {
    try { child.kill('SIGKILL'); } catch {}
  }
  try { child.kill(); } catch {}
}

async function launchBrowser(userDataDir, url) {
  const child = spawn(BROWSER_EXE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, url,
  ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  child.unref();
  let cdp = null;
  try {
    const port = await new Promise((resolve, reject) => {
      let errText = '';
      const cleanup = () => { child.stderr?.removeAllListeners('data'); try { child.stderr?.destroy(); } catch {} };
      const timer = setTimeout(() => { cleanup(); reject(new Error('Browser start timeout: ' + errText)); }, 30000);
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => {
        errText += chunk;
        const m = errText.match(/DevTools listening on ws:\/\/[^:]+:(\d+)\//);
        if (m) { clearTimeout(timer); cleanup(); resolve(Number(m[1])); }
      });
      child.once('exit', code => { clearTimeout(timer); cleanup(); reject(new Error('Browser exited ' + code)); });
    });
    let target;
    for (let i = 0; i < 150; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        target = list.find(t => t.type === 'page' && t.url.startsWith('http://127.0.0.1'));
        if (target) break;
      } catch {}
      await new Promise(r => setTimeout(r, 100));
    }
    if (!target) throw new Error('Page target not found');
    cdp = new CdpConnection(target.webSocketDebuggerUrl, { timeout: 30000 });
    await cdp.open();
    await cdp.command('Runtime.enable');
    await cdp.command('Page.enable');
    return { child, cdp };
  } catch (err) {
    try { cdp?.close(); } catch {}
    killBrowser(child);
    throw err;
  }
}

const [i18nSrc, themeSrc, pricingSrc, usageSrc, contextSrc, updateSrc, widgetSrc, ideSurfaceSrc] = await Promise.all(
  ['compat/i18n.cjs', 'compat/theme.cjs', 'compat/pricing.cjs', 'compat/usage-ui.cjs', 'compat/context-ui.cjs', 'compat/update-ui.cjs', 'compat/inline-widget.cjs', 'ide/surface.cjs'].map(p => readFile(join(REPO, p), 'utf8'))
);

const id = '11111111-1111-1111-1111-111111111111';
const emptyId = '22222222-2222-2222-2222-222222222222';
const reset5h = new Date(Date.now() + 3 * 3600000).toISOString();
const resetWk = new Date(Date.now() + 5 * 86400000).toISOString();

const fullSpeed = trajectoryMetrics({
  trajectory: {
    cascadeId: id,
    steps: [
      { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
      { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
      { type: 'CORTEX_STEP_TYPE_CONTEXT_COMPACTION' },
      { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    ],
    generatorMetadata: [
      {
        stepIndices: [1],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (Extra High)',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 780000, maxContextTokens: 1000000 } },
          usage: { messageId: 'm0', inputTokens: '120000', cacheReadTokens: '660000', outputTokens: '20000', responseOutputTokens: '20000', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' },
          streamingDuration: '1.5s',
        },
      },
      {
        stepIndices: [3],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon (Extra High)',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: 560000, maxContextTokens: 1000000 } },
          usage: { messageId: 'm1', inputTokens: '47000', cacheReadTokens: '423000', outputTokens: '88000', responseOutputTokens: '88000', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' },
          streamingDuration: '2s',
        },
      },
    ],
  },
});

const compositionFixture = {
  version: 1,
  available: true,
  conversationId: id,
  source: 'StreamAgentStateUpdates',
  usedTokens: 470000,
  maxTokens: 1000000,
  groups: [
    { id: 'chatMessages', name: 'Chat Messages', tokens: 380000 },
    { id: 'tools', name: 'System tools', tokens: 45000 },
    { id: 'systemPrompt', name: 'System prompt', tokens: 22000 },
    { id: 'mcpTools', name: 'MCP tools', tokens: 15000 },
    { id: 'skills', name: 'Skills', tokens: 8000 },
  ],
  drilldowns: [
    { id: 'mcpTools', name: 'MCP tools', tokens: 15000, count: 2, items: [{ name: 'github · search_code', tokens: 10000 }, { name: 'filesystem', tokens: 5000 }] },
    { id: 'skills', name: 'Skills', tokens: 8000, count: 1, items: [{ name: 'frontend-design', tokens: 8000 }] },
  ],
  fetchedAt: new Date().toISOString(),
};

const usageFixture = {
  accountKey: 'fixture',
  scope: 'local',
  pricing: { exchangeRate: 7.2 },
  today: '2026-11-24',
  timeZone: 'Asia/Shanghai',
  models: ['Gemini 4 Hydrogen', 'Gemini 4 Neon'],
  days: [
    { date: '2026-11-20', models: { 'Gemini 4 Hydrogen': { uncached: 4_000_000, cacheRead: 38_000_000, cacheWrite: 0, output: 1_170_000, total: 43_170_000, requests: 55 } } },
    { date: '2026-11-24', models: { 'Gemini 4 Neon': { uncached: 2_500_000, cacheRead: 27_400_000, cacheWrite: 0, output: 660_000, total: 30_560_000, requests: 65 } } },
  ],
  todayTokens: 30_560_000,
  weekTokens: 73_730_000,
  monthTokens: 73_730_000,
  totalTokens: 73_730_000,
  requests: 120,
  firstDate: '2026-11-20',
  syncing: false,
  quotaWindows: {
    'gemini:5h': { observedTokens: 12_000_000, observedCostUsd: 6.4, estimatedFullUsd: 25.0, estimatedFullTokens: 42_000_000, requests: 20, usedFraction: 0.25 },
    'gemini:weekly': { observedTokens: 73_730_000, observedCostUsd: 43.53, estimatedFullUsd: 97.50, estimatedFullTokens: 163_865_546, requests: 120, usedFraction: 0.4457 },
  },
};

const html = `<!doctype html>
<html data-theme="light">
<head>
<meta charset="utf-8">
<style>
  body{margin:0;padding:40px 28px;background:#f7f7f8;color:#18191b;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
  html[data-theme="dark"] body{background:#16171a;color:#eceef2}
  .composer{box-sizing:border-box;width:820px;max-width:100%;margin:260px auto 0;padding:12px 14px 10px;border-radius:18px;background:#ffffff;border:1px solid #e4e5e8;box-shadow:0 2px 10px rgba(0,0,0,.04);display:flex;flex-direction:column}
  html[data-theme="dark"] .composer{background:#212226;border-color:#34363c;box-shadow:0 2px 12px rgba(0,0,0,.25)}
  .editor{height:44px;color:#71757e;font-size:14px;outline:none}
  .actions{display:flex;align-items:center;gap:6px;height:32px;position:relative}
  .left{display:flex;align-items:center;gap:4px;flex:1 1 auto;min-width:0;overflow:hidden}
  .right{display:flex;align-items:center;gap:6px;flex:none}
  button{font:inherit;border:0;color:inherit;background:transparent;height:28px;border-radius:8px;white-space:nowrap;cursor:pointer;display:inline-flex;align-items:center;gap:4px}
  .protected{flex:none;padding:0 6px}
  .send{width:28px;height:28px;justify-content:center;border-radius:999px;background:#18191b;color:#fff;padding:0}
  html[data-theme="dark"] .send{background:#eceef2;color:#16171a}
  .model{min-width:0;overflow:hidden;text-overflow:ellipsis;padding:0 6px;color:inherit;font-size:13px}
</style>
</head>
<body>
<section class="composer" data-testid="agent-input-box">
  <div class="editor" contenteditable="true" role="combobox" aria-label="Message input">Ask anything, @ to mention, / for actions</div>
  <div class="actions">
    <div class="left">
      <button class="protected" aria-label="Add context">＋</button>
      <button class="model" data-testid="model-selector-trigger">Gemini 4 Neon Extra High ⌄</button>
    </div>
    <div class="right">
      <button class="protected">Turbo ⌄</button>
      <button class="protected" aria-label="Voice">🎤</button>
      <button class="protected send" data-testid="send-button">↑</button>
    </div>
  </div>
</section>
<script>
  history.replaceState({}, '', '/c/${id}');
  window.testPrefs = { language: 'zh-CN', languageGuideDismissed: true, usageGuideDismissed: true, speedStyle: 'minimal', revision: 1 };
  window.testPrefWrites = [];
  window.testMetricCalls = [];
  window.testEmpty = false;
  window.testCompositionUnavailable = false;
  window.testCompositionFetched = false;
  window.testMetrics = {
    connection: 'live',
    groups: [{ id: 'gemini', name: 'Gemini', windows: { '5h': { available: true, remaining: 0.75, resetAt: '${reset5h}' }, weekly: { available: true, remaining: 0.5543, resetAt: '${resetWk}' } } }],
    quotaUpdatedAt: new Date().toISOString(),
    speed: ${JSON.stringify(fullSpeed)},
    usage: ${JSON.stringify(usageFixture)},
  };
  window.testComposition = ${JSON.stringify(compositionFixture)};
  window.agPulseHost = {
    getMetrics: async input => {
      window.testMetricCalls.push({ ...input });
      if (input.includeComposition) window.testCompositionFetched = true;
      const comp = window.testEmpty || !input.conversationId ? null
        : window.testCompositionFetched
          ? (window.testCompositionUnavailable ? { version: 1, available: false, conversationId: input.conversationId, groups: [], drilldowns: [] } : window.testComposition)
          : null;
      const payload = {
        ...window.testMetrics,
        speed: window.testEmpty || !input.conversationId ? null : window.testMetrics.speed,
        contextComposition: comp,
        preferences: { ...window.testPrefs },
      };
      if (input.includeComposition && window.testDeferComposition) {
        return new Promise(resolve => {
          window.testDeferredCompResolvers = window.testDeferredCompResolvers || [];
          window.testDeferredCompResolvers.push(() => resolve(payload));
        });
      }
      return payload;
    },
    getPreferences: async () => ({ ...window.testPrefs }),
    setPreferences: async input => {
      window.testPrefWrites.push(input);
      window.testPrefs = { ...window.testPrefs, ...input, revision: window.testPrefs.revision + 1 };
      return { ...window.testPrefs };
    },
    updatePlugin: async () => ({ state: 'current', currentVersion: '0.9.24', latestVersion: '0.9.24' }),
    report: () => {},
  };
  window.__agPulseI18nFactory = (${extract(i18nSrc)});
  window.__agPulseThemeFactory = (${extract(themeSrc)});
  window.__agPulsePricingFactory = (${extract(pricingSrc)});
  window.__agPulseUsageFactory = (${extract(usageSrc)});
  window.__agPulseContextFactory = (${extract(contextSrc)});
  window.__agPulseUpdateFactory = (${extract(updateSrc)});
  window.__agPulseIdeSurfaceFactory = (${extract(ideSurfaceSrc)});
  window.__installWidget = () => (${extract(widgetSrc)})();
  window.__installWidget();
</script>
</body>
</html>`;

const server = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const userDataDir = await mkdtemp(join(tmpdir(), 'ag-strip-collapse-'));
let child = null, cdp = null;
const errors = [];

try {
  ({ child, cdp } = await launchBrowser(userDataDir, `http://127.0.0.1:${server.address().port}/`));
  cdp.onEvent = msg => {
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params?.exceptionDetails?.text || 'exception');
  };
  await cdp.command('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 2, mobile: false });

  const evalJs = async fn => {
    const res = await cdp.command('Runtime.evaluate', { expression: `(${fn})()`, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error('Eval failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    return res.result?.value;
  };
  const waitUntil = async (fn, label, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await evalJs(fn)) return;
      await new Promise(r => setTimeout(r, 40));
    }
    throw new Error('Timed out waiting for: ' + label);
  };
  const shot = async (name, clip = null) => {
    if (!SCREENSHOT_DIR) return;
    await mkdir(SCREENSHOT_DIR, { recursive: true });
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 2 };
    const { data } = await cdp.command('Page.captureScreenshot', params);
    await writeFile(join(SCREENSHOT_DIR, name), Buffer.from(data, 'base64'));
  };
  const inspect = () => evalJs(`() => {
    const w = document.getElementById('ag-pulse-status-bar');
    if (!w) return null;
    const sr = w.shadowRoot, bar = sr.querySelector('.bar');
    const vis = el => Boolean(el && el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none');
    const r = w.getBoundingClientRect();
    const card = sr.getElementById('context-card');
    const footer = sr.getElementById('context-footer');
    const nativeSafe = [...document.querySelectorAll('.protected')].every(b => {
      const q = b.getBoundingClientRect();
      const hit = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2);
      return hit === b || b.contains(hit);
    });
    return {
      density: w.dataset.density,
      layout: w.dataset.layout,
      placement: w.dataset.placement,
      barHidden: w.dataset.barHidden || '',
      parentClass: w.parentElement?.className || '',
      width: Math.round(r.width),
      barOverflow: bar.scrollWidth - bar.clientWidth,
      hasLegacyToggle: Boolean(sr.getElementById('strip-toggle')),
      hasLegacyStripModeBtns: sr.querySelectorAll('[data-strip-mode-choice]').length,
      speedVisible: vis(sr.querySelector('[data-card="speed"]')),
      cacheVisible: vis(sr.querySelector('[data-card="cache"]')),
      ctxVisible: vis(sr.querySelector('[data-card="context"]')),
      ctxLabelVisible: vis(sr.querySelector('.context-label')),
      ctxPctVisible: vis(sr.getElementById('context-percent')),
      ctxPctText: sr.getElementById('context-percent')?.textContent,
      ctxCardVisible: Boolean(card && !card.hidden),
      ctxCardOverflowY: card ? card.scrollHeight - card.clientHeight : 0,
      footerHeight: footer ? Math.round(footer.getBoundingClientRect().height) : 0,
      footerOverflowX: footer ? footer.scrollWidth - footer.clientWidth : 0,
      footerNormalVisible: vis(sr.getElementById('footer-normal')),
      footerEditVisible: vis(sr.getElementById('footer-bar-edit')),
      placementOptionsVisible: vis(sr.getElementById('bar-placement-options')),
      actionRowText: sr.getElementById('context-action-row')?.textContent?.trim() || '',
      segCount: sr.getElementById('context-segments')?.children?.length || 0,
      nativeSafe,
      prefWrites: window.testPrefWrites.slice(),
      metricCalls: window.testMetricCalls.slice(),
    };
  }`);

  const mascotSelector = '[data-ag-pulse-neon-mascot]';
  const waitForMascot = label => waitUntil(`() => {
    const hosts = document.querySelectorAll('${mascotSelector}');
    const host = hosts[0], state = host?.__agPulseNailongDebug.state;
    return hosts.length === 1 && (!window.testMascot || host === window.testMascot) &&
      state?.shown && state.paintCount > 0;
  }`, label);
  const replaceComposerWithModalOpen = async dialogId => {
    await evalJs(`() => {
      const original = document.querySelector('.composer');
      const replacement = original.cloneNode(true);
      replacement.querySelector('[data-ag-pulse-bar]')?.remove();
      original.replaceWith(replacement);
    }`);
    await waitUntil(`() => {
      const bar = document.getElementById('ag-pulse-status-bar');
      const state = window.testMascot.__agPulseNailongDebug.state;
      return bar?.parentElement === document.body && bar.shadowRoot.getElementById('${dialogId}').open &&
        !state.shown && !state.activeLoop;
    }`, dialogId + ' survives composer replacement with Nailoong paused');
  };

  // 1. Default wide state -> full inline mode, ZERO legacy #strip-toggle or [ ▤ | ○ ], ZERO idle composition calls
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.shadowRoot?.getElementById('context-percent')?.textContent === '47%' && document.getElementById('ag-pulse-status-bar')?.dataset.density === 'full'`, 'initial full render');
  await new Promise(r => setTimeout(r, 250));
  await waitForMascot('single painted Nailoong in inline mode');
  await evalJs(`() => { window.testMascot = document.querySelector('${mascotSelector}'); }`);
  const fullState = await inspect();
  assert.equal(fullState.density, 'full');
  assert.equal(fullState.placement, 'inline');
  assert.equal(fullState.hasLegacyToggle, false, 'legacy #strip-toggle must be completely removed');
  assert.equal(fullState.hasLegacyStripModeBtns, 0, 'legacy [full|minimal] buttons must be completely removed');
  assert.equal(fullState.speedVisible, true);
  assert.equal(fullState.cacheVisible, true);
  assert.equal(fullState.ctxLabelVisible, true);
  assert.equal(fullState.nativeSafe, true);
  assert.ok(fullState.barOverflow <= 1, 'no bar overflow in full mode');
  assert.equal(fullState.metricCalls.some(c => c.includeComposition === true), false, 'idle polling must NEVER request composition');
  assert.equal(fullState.actionRowText, '查看构成', 'context action row must have zero verbose descriptive text');

  // 1b. Token cache card: clicking #cache-detail-rate toggles Avg <-> Latest and syncs strip + PreferencesStore
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.querySelector('[data-card="cache"]').click()`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-card').hidden`, 'cache card opens');
  const cacheAvgState = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    return {
      stripRate: sr.getElementById('cache-rate')?.textContent,
      pillText: sr.getElementById('cache-detail-rate')?.textContent,
      pillPressed: sr.getElementById('cache-detail-rate')?.getAttribute('aria-pressed'),
      hasLazyDialogBeforeOpen: Boolean(sr.getElementById('context-inspector')),
    };
  }`);
  assert.equal(cacheAvgState.stripRate, '86.6%');
  assert.equal(cacheAvgState.pillText, '均 86.6%');
  assert.equal(cacheAvgState.pillPressed, 'false');
  assert.equal(cacheAvgState.hasLazyDialogBeforeOpen, false, 'context inspector dialog must not exist in DOM before open()');
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-detail-rate').click()`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-rate')?.textContent === '90.0%'`, 'cache rate toggles to latest');
  const cacheLatestState = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    return {
      stripRate: sr.getElementById('cache-rate')?.textContent,
      pillText: sr.getElementById('cache-detail-rate')?.textContent,
      pillPressed: sr.getElementById('cache-detail-rate')?.getAttribute('aria-pressed'),
      lastPref: window.testPrefWrites.at(-1),
    };
  }`);
  assert.equal(cacheLatestState.pillText, '最新 90.0%');
  assert.equal(cacheLatestState.pillPressed, 'true');
  assert.deepEqual(cacheLatestState.lastPref, { cacheRateMode: 'latest' });
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-detail-rate').click()`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-rate')?.textContent === '86.6%'`, 'cache rate toggles back to avg');
  await evalJs(`() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('cache-card').hidden`, 'cache card closes');

  // 2. Open #context-card -> verify resting footer + in-place morph (+0px height!)
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.querySelector('[data-card="context"]').click()`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-card').hidden`, 'context card opens');
  const normalCard = await inspect();
  assert.equal(normalCard.footerNormalVisible, true);
  assert.equal(normalCard.footerEditVisible, false);
  assert.ok(normalCard.footerOverflowX <= 1);
  assert.ok(normalCard.ctxCardOverflowY <= 1);

  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('bar-prefs-toggle').click()`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('footer-bar-edit').hidden`, 'footer morphs in place');
  const editCard = await inspect();
  assert.equal(editCard.footerNormalVisible, false);
  assert.equal(editCard.footerEditVisible, true);
  assert.equal(editCard.placementOptionsVisible, true, 'desktop main composer shows inline/footer placement switch');
  assert.equal(editCard.footerHeight, normalCard.footerHeight, 'in-place footer morph must add +0px height');
  assert.ok(editCard.footerOverflowX <= 1, 'morphed footer fits cleanly on a single row');

  // 3. Hide Speed only -> Cache + Context stay visible; hide Cache too -> automatic minimal context-only mode (○ 47%)
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('bar-toggle-speed').click()`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.barHidden === 'speed'`, 'speed hidden');
  const speedHiddenState = await inspect();
  assert.equal(speedHiddenState.speedVisible, false);
  assert.equal(speedHiddenState.cacheVisible, true);
  assert.equal(speedHiddenState.ctxVisible, true);
  assert.equal(speedHiddenState.ctxCardVisible, true, 'context card remains open while toggling chips');
  assert.deepEqual(speedHiddenState.prefWrites.at(-1), { barHidden: ['speed'] });

  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('bar-toggle-cache').click()`);
  await waitUntil(`() => { const w = document.getElementById('ag-pulse-status-bar'); return w?.dataset.density === 'minimal' && !w.dataset.motion; }`, 'both hidden enters context-only minimal mode');
  const minState = await inspect();
  assert.equal(minState.speedVisible, false);
  assert.equal(minState.cacheVisible, false);
  assert.equal(minState.ctxLabelVisible, false);
  assert.equal(minState.ctxPctVisible, true);
  assert.equal(minState.ctxPctText, '47%');
  assert.ok(minState.width <= 68, `context-only bar stays ultra-compact, got ${minState.width}px`);
  assert.deepEqual(minState.prefWrites.at(-1), { barHidden: ['speed', 'cache'] });

  // Closing card resets footer back to normal pane on next open
  await evalJs(`() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-card').hidden`, 'card hides');
  await waitForMascot('Nailoong stays on the composer when Speed and Cache are hidden');
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.querySelector('[data-card="context"]').click()`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-card').hidden`, 'card reopens');
  assert.equal((await inspect()).footerNormalVisible, true, 'footer resets to normal after card closes');

  // 4. Context Inspector modal: clicking #open-context-inspector triggers lazy includeComposition: true & renders Claude breakdown + drilldown + trend SVG + compaction
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('open-context-inspector').click()`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector')?.open === true`, 'context inspector opens');
  await waitUntil(`() => {
    const dlg = document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector');
    return dlg?.firstElementChild?.shadowRoot?.querySelectorAll('#ctx-breakdown .cat-row').length >= 6;
  }`, 'context composition breakdown renders');

  const inspectorState = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    const vs = sr.getElementById('context-inspector').firstElementChild.shadowRoot;
    const rows = [...vs.querySelectorAll('#ctx-breakdown .cat-row')].map(r => r.textContent.trim());
    const drillHeads = [...vs.querySelectorAll('#ctx-drills .drill-head')];
    drillHeads[0]?.click();
    const drillItems = [...vs.querySelectorAll('#ctx-drills .drill-row')].map(r => r.textContent.trim());
    return {
      rows,
      drillCount: drillHeads.length,
      drillItems,
      hasTrendSvg: Boolean(vs.querySelector('svg.trend-svg')),
      compRows: vs.querySelectorAll('#ctx-comp-list .comp-row').length,
      kpiSys: vs.getElementById('ctx-kpi-sys')?.textContent,
      kpiMsg: vs.getElementById('ctx-kpi-msg')?.textContent,
      kpiPeak: vs.getElementById('ctx-kpi-peak')?.textContent,
      includeCompCalls: window.testMetricCalls.filter(c => c.includeComposition === true).length,
      segCountAfterHydrate: sr.getElementById('context-segments')?.children?.length || 0,
    };
  }`);
  assert.equal(inspectorState.includeCompCalls, 1, 'opening inspector triggers exactly 1 lazy composition fetch');
  assert.ok(inspectorState.rows.some(r => r.includes('对话消息')), 'shows Messages row');
  assert.ok(inspectorState.rows.some(r => r.includes('剩余空间')), 'shows Free space row');
  assert.equal(inspectorState.drillCount, 2, 'shows MCP tools & Skills drilldowns');
  assert.ok(inspectorState.drillItems.some(r => r.includes('github · search_code')), 'drilldown expands child items');
  assert.equal(inspectorState.hasTrendSvg, true, 'renders occupancy trend SVG');
  assert.equal(inspectorState.compRows, 1, 'renders compaction delta row');
  assert.equal(inspectorState.kpiSys, '9.0%');
  assert.equal(inspectorState.kpiMsg, '38.0%');
  assert.equal(inspectorState.kpiPeak, '78.0%');
  assert.equal(inspectorState.segCountAfterHydrate, 5, 'context card 4px bar upgrades to 5 colored segments after load');
  await shot('01-context-inspector.png');

  // 4b. Long-session on-demand fullContextTrend: default Last 64 window -> All -> wheel zoom -> close destroys DOM
  await evalJs(`() => {
    const points = Array.from({ length: 90 }, (_, i) => ({ usedTokens: 40000 + ((i % 45) * 9000), maxTokens: 512000 }));
    const cacheHits = points.map((_, i) => i === 45 ? 0.05 : Math.round((0.86 + (i % 7) * 0.015) * 10000) / 10000);
    const turns = Array.from({ length: 9 }, (_, i) => ({ pointIndex: i * 10, turn: i + 1 }));
    const compactions = [{ pointIndex: 45, beforeTokens: 436000, afterTokens: 40000, maxTokens: 512000 }];
    window.testMetrics.fullContextTrend = { version: 1, totalRequests: 90, totalCompactions: 1, points, cacheHits, turns, compactions };
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.getElementById('context-inspector').firstElementChild.shadowRoot.getElementById('ctx-refresh').click();
  }`);
  await waitUntil(`() => {
    const vs = document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector')?.firstElementChild?.shadowRoot;
    return vs?.getElementById('ctx-trend-meta')?.textContent === '最近 64 / 90 次';
  }`, 'long-session trend defaults to recent 64 window');
  await shot('01b-context-inspector-long.png');
  const longTrendState = await evalJs(`() => {
    const vs = document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector').firstElementChild.shadowRoot;
    const beforeBtn = vs.getElementById('ctx-trend-reset')?.textContent;
    const legendItems = [...vs.querySelectorAll('#ctx-trend-legend .trend-legend-item')].map(el => el.textContent.trim());
    const turnDotsRecent = vs.querySelectorAll('svg.trend-svg circle[data-turn]').length;
    vs.getElementById('ctx-trend-reset').click();
    const allMeta = vs.getElementById('ctx-trend-meta')?.textContent;
    const allBtn = vs.getElementById('ctx-trend-reset')?.textContent;
    const turnDotsAll = vs.querySelectorAll('svg.trend-svg circle[data-turn]').length;
    const hit = vs.querySelector('svg.trend-svg .trend-hit');
    const r = hit.getBoundingClientRect();
    hit.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
    const zoomedMeta = vs.getElementById('ctx-trend-meta')?.textContent;
    const zoomedBtn = vs.getElementById('ctx-trend-reset')?.textContent;
    delete window.testMetrics.fullContextTrend;
    return { beforeBtn, legendItems, turnDotsRecent, allMeta, allBtn, turnDotsAll, zoomedMeta, zoomedBtn };
  }`);
  assert.equal(longTrendState.beforeBtn, '全览');
  assert.deepEqual(longTrendState.legendItems, ['上下文占用', '缓存命中', '提问节点', '压缩']);
  assert.ok(longTrendState.turnDotsRecent >= 6);
  assert.equal(longTrendState.allMeta, '90 次请求 · 9 轮');
  assert.equal(longTrendState.allBtn, '最近 64');
  assert.equal(longTrendState.turnDotsAll, 9);
  assert.match(longTrendState.zoomedMeta, /^第 \d+–\d+ \/ 90 次$/);
  assert.equal(longTrendState.zoomedBtn, '重置');

  await replaceComposerWithModalOpen('context-inspector');

  // 4c. Late in-flight fullContextTrend response after close must NOT write back into data or reopen modal
  await evalJs(`() => {
    const stalePoints = Array.from({ length: 120 }, (_, i) => ({ usedTokens: 30000 + i * 2000, maxTokens: 512000 }));
    window.testMetrics.fullContextTrend = { version: 1, totalRequests: 120, totalCompactions: 0, points: stalePoints, cacheHits: [], turns: [], compactions: [] };
    window.testDeferComposition = true;
    window.testDeferredCompResolvers = [];
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.getElementById('context-inspector').firstElementChild.shadowRoot.getElementById('ctx-refresh').click();
  }`);
  await waitUntil(`() => (window.testDeferredCompResolvers?.length || 0) >= 1`, 'in-flight composition refresh queued');

  // Close inspector via Escape and verify lazy-mounted dialog DOM is destroyed
  await evalJs(`() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector')`, 'inspector destroys dialog DOM on Escape');
  await waitForMascot('Nailoong resumes after closing the parked context inspector');

  // Resolve the stale 120-pt response after close, then reopen while holding the new fetch to prove stale fullContextTrend was discarded
  await evalJs(`() => {
    delete window.testMetrics.fullContextTrend;
    const stale = window.testDeferredCompResolvers.shift();
    stale?.();
  }`);
  await new Promise(r => setTimeout(r, 80));
  const afterStaleClose = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    const stayedClosed = !sr.getElementById('context-inspector');
    sr.querySelector('[data-card="context"]').click();
    sr.getElementById('open-context-inspector').click();
    const vs = sr.getElementById('context-inspector')?.firstElementChild?.shadowRoot;
    const meta = vs?.getElementById('ctx-trend-meta')?.textContent || '';
    window.testDeferComposition = false;
    while (window.testDeferredCompResolvers.length) window.testDeferredCompResolvers.shift()();
    return { stayedClosed, meta };
  }`);
  assert.equal(afterStaleClose.stayedClosed, true, 'late response must not recreate closed inspector dialog');
  assert.notEqual(afterStaleClose.meta, '最近 64 / 120 次', 'late fullContextTrend must not leak into data after close');
  await evalJs(`() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector')`, 'reopened inspector closes cleanly');

  // Reopen context card and verify segmented progress bar is actually visible inside #context-track (Issue #34)
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.querySelector('[data-card="context"]').click()`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-card').hidden`, 'card reopens with segmented bar');
  const segmentedTrack = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    const track = sr.getElementById('context-track');
    const fill = sr.getElementById('context-fill');
    const segs = sr.getElementById('context-segments');
    const firstSeg = segs?.firstElementChild;
    const tr = track.getBoundingClientRect();
    const srRect = segs.getBoundingClientRect();
    const fr = firstSeg ? firstSeg.getBoundingClientRect() : null;
    return {
      fillHidden: fill.hidden,
      fillDisplay: getComputedStyle(fill).display,
      segsHidden: segs.hidden,
      segsDisplay: getComputedStyle(segs).display,
      trackRect: { top: tr.top, bottom: tr.bottom, width: tr.width, height: tr.height },
      segsRect: { top: srRect.top, bottom: srRect.bottom, width: srRect.width, height: srRect.height },
      firstSegRect: fr ? { top: fr.top, bottom: fr.bottom, width: fr.width, height: fr.height } : null,
    };
  }`);
  assert.equal(segmentedTrack.fillHidden, true, '#context-fill must be hidden when segments are shown');
  assert.equal(segmentedTrack.fillDisplay, 'none', '#context-fill must compute to display:none so it does not push #context-segments below overflow:hidden track');
  assert.equal(segmentedTrack.segsHidden, false);
  assert.equal(segmentedTrack.segsDisplay, 'flex');
  assert.ok(segmentedTrack.segsRect.height > 0 && segmentedTrack.segsRect.width > 0, 'segments container must have non-zero size');
  assert.ok(segmentedTrack.segsRect.top >= segmentedTrack.trackRect.top - 0.5 && segmentedTrack.segsRect.bottom <= segmentedTrack.trackRect.bottom + 0.5,
    `segments must remain aligned inside #context-track (${JSON.stringify(segmentedTrack.segsRect)} vs ${JSON.stringify(segmentedTrack.trackRect)})`);
  assert.ok(segmentedTrack.firstSegRect && segmentedTrack.firstSegRect.width > 0 && segmentedTrack.firstSegRect.height > 0, 'first colored segment must be visible');
  await evalJs(`() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-card').hidden`, 'card hides after segmented bar check');

  // 5. Quiet fallback when host composition is unavailable (no nagging notice banner, collapses cleanly to single-column trend view)
  await evalJs(`() => {
    window.testCompositionUnavailable = true;
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.querySelector('[data-card="context"]').click();
    sr.getElementById('open-context-inspector').click();
  }`);
  await waitUntil(`() => {
    const dlg = document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector');
    return dlg?.open && dlg.firstElementChild.shadowRoot.getElementById('ctx-col-left').hidden;
  }`, 'unavailable composition hides left column quietly without notice banner');
  const quietFallback = await evalJs(`() => {
    const vs = document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector').firstElementChild.shadowRoot;
    return {
      singleCol: vs.getElementById('ctx-body').classList.contains('single-col'),
      hasNotice: Boolean(vs.getElementById('ctx-fallback-notice')),
      hasTrendSvg: Boolean(vs.querySelector('svg.trend-svg')),
    };
  }`);
  assert.equal(quietFallback.singleCol, true);
  assert.equal(quietFallback.hasNotice, false);
  assert.equal(quietFallback.hasTrendSvg, true);
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector').firstElementChild.shadowRoot.getElementById('ctx-close').click()`);

  // 6. Re-enable Speed & Cache and test Footer mode (barPlacement: 'footer')
  await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.querySelector('[data-card="context"]').click();
    sr.getElementById('bar-prefs-toggle').click();
    sr.getElementById('bar-toggle-speed').click();
    sr.getElementById('bar-toggle-cache').click();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.density === 'full'`, 'restored all 3 chips');

  // Switch to Footer mode
  await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.getElementById('bar-place-footer').click();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.placement === 'footer'`, 'mounted in footer mode');
  await waitForMascot('same Nailoong follows footer placement');
  const footerMode = await inspect();
  assert.equal(footerMode.placement, 'footer');
  assert.equal(footerMode.parentClass, 'composer', 'footer bar mounts as child of composer below .actions');
  assert.equal(footerMode.density, 'full');
  assert.equal(footerMode.speedVisible, true);
  assert.equal(footerMode.cacheVisible, true);
  assert.equal(footerMode.nativeSafe, true);
  assert.deepEqual(footerMode.prefWrites.at(-1), { barPlacement: 'footer' });

  // Issue #21 & #26 regression: Usage dashboard cost-space estimatedFullUsd ($97.50) & 163.9M alignment
  await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.querySelector('[data-card="cache"]').click();
    sr.getElementById('open-usage').click();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('usage-dashboard')?.open === true`, 'usage dashboard open');
  const kpiEst = await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    const vs = sr.getElementById('usage-dashboard').firstElementChild.shadowRoot;
    const card = vs.querySelector('.metric-est');
    return {
      val: card?.querySelector('.value')?.textContent,
      cny: card?.querySelector('.metric-sub')?.textContent,
      title: card?.title,
      stripWeekUsage: sr.getElementById('week-usage-value')?.textContent,
    };
  }`);
  assert.equal(kpiEst.val, '≈$97.50USD', `Usage dashboard should show direct cost-space $97.50, got ${kpiEst.val}`);
  assert.equal(kpiEst.cny, '≈¥702.00', 'Weekly CNY cost must use the supplied exchange rate');
  assert.ok(kpiEst.title.includes('等效 API 成本'), `Tooltip should note cost-space basis: ${kpiEst.title}`);
  assert.ok(kpiEst.title.includes('满额约 163.9M Token'), `Overview tooltip fullTokens must match quotaWindows.estimatedFullTokens (163.9M): ${kpiEst.title}`);
  assert.ok(kpiEst.stripWeekUsage.includes('约 163.9M 满额'), `Inline strip weekly full ref must match 163.9M: ${kpiEst.stripWeekUsage}`);
  const weeklyCard = "document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('usage-dashboard').firstElementChild.shadowRoot.querySelector('.metric-est')";
  await evalJs(`() => { window.testMetrics.usage.quotaWindows['gemini:weekly'].usedFraction = 0.5; }`);
  await waitUntil(`() => ${weeklyCard}.title.includes('已用 50%')`, 'weekly usage-only change');
  await evalJs(`() => { window.testMetrics.usage.quotaWindows['gemini:weekly'].estimatedFullUsd = 100; }`);
  await waitUntil(`() => ${weeklyCard}.querySelector('.metric-sub').textContent === '≈¥720.00'`, 'weekly cost-only change');
  await replaceComposerWithModalOpen('usage-dashboard');
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('usage-dashboard').firstElementChild.shadowRoot.getElementById('close').click()`);

  await waitForMascot('Nailoong resumes after closing the parked usage dashboard');

  // 7. Reinstall persistence with footer + context-only compression cascade (minimal -> minimal-icon -> blocked -> recover)
  await evalJs(`() => {
    window.testPrefs = { ...window.testPrefs, barHidden: ['speed', 'cache'], barPlacement: 'inline', revision: window.testPrefs.revision + 1 };
    localStorage.setItem('ag-pulse-bar-hidden', JSON.stringify(['speed', 'cache']));
    localStorage.setItem('ag-pulse-bar-placement', 'inline');
    window.__agPulseDispose();
    window.disposedMascotTicks = window.testMascot.__agPulseNailongDebug.state.tickCount;
    window.__installWidget();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.density === 'minimal' && document.getElementById('ag-pulse-status-bar')?.shadowRoot?.getElementById('context-percent')?.textContent === '47%'`, 'remounted context-only minimal');
  const oldMascot = await evalJs(`() => {
    const state = window.testMascot.__agPulseNailongDebug.state;
    return [window.testMascot.isConnected, state.activeLoop, state.tickCount === window.disposedMascotTicks,
      document.querySelectorAll('${mascotSelector}').length];
  }`);
  assert.deepEqual(oldMascot, [false, false, true, 1], 'disposed mascot releases its host and animation loop');

  await evalJs(`() => { const w = document.getElementById('ag-pulse-status-bar'); w.style.flex = '0 0 30px'; w.style.maxWidth = '30px'; }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.density === 'minimal-icon'`, 'compress to minimal-icon');
  const iconState = await inspect();
  assert.equal(iconState.layout, 'ready');
  assert.equal(iconState.ctxPctVisible, false);
  assert.equal(iconState.ctxVisible, true);
  assert.equal(iconState.nativeSafe, true);

  await evalJs(`() => { const w = document.getElementById('ag-pulse-status-bar'); w.style.flex = '0 0 14px'; w.style.maxWidth = '14px'; }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.layout === 'blocked'`, 'crushed minimal goes blocked');

  await evalJs(`() => { const w = document.getElementById('ag-pulse-status-bar'); w.style.flex = '0 1 auto'; w.style.maxWidth = '100%'; }`);
  await waitUntil(`() => { const w = document.getElementById('ag-pulse-status-bar'); return w?.dataset.layout === 'ready' && w.dataset.density === 'minimal' && !w.dataset.motion; }`, 'recover minimal');

  // Empty conversation stays minimal without spring expanding
  await evalJs(`() => { window.testEmpty = true; history.pushState({}, '', '/c/${emptyId}'); }`);
  await waitUntil(`() => { const w = document.getElementById('ag-pulse-status-bar'); return w?.classList.contains('minimal-empty') && w.dataset.density === 'minimal'; }`, 'empty minimal hides dash');
  await evalJs(`() => { window.testEmpty = false; history.pushState({}, '', '/c/${id}'); }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.shadowRoot?.getElementById('context-percent')?.textContent === '47%'`, 'data arrives in minimal');
  assert.equal((await inspect()).density, 'minimal');

  // 8. Subagent narrow-pane compression + silent footer fallback to inline
  await evalJs(`() => {
    window.testPrefs = { ...window.testPrefs, barHidden: ['speed', 'cache'], barPlacement: 'footer', revision: window.testPrefs.revision + 1 };
    localStorage.setItem('ag-pulse-bar-placement', 'footer');
    window.__agPulseDispose();
    document.querySelector('.composer').innerHTML =
      '<div class="editor" contenteditable="true" role="textbox"></div>' +
      '<div class="actions"><div class="left"><button class="protected">＋</button>' +
      '<div class="identity" style="display:flex;align-items:center;gap:4px;font-size:12px;padding:4px 8px;white-space:normal;min-width:0">' +
      '<svg viewBox="0 0 16 16" style="width:14px;height:14px;flex-shrink:1"><circle cx="8" cy="8" r="6"/></svg>' +
      '<span>layout-worker</span></div></div>' +
      '<div class="right"><button class="protected" data-testid="send-button">↑</button></div></div>';
    document.querySelector('.composer').style.width = '280px';
    window.__installWidget();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.dataset.scope === 'subagent' && document.getElementById('ag-pulse-status-bar')?.shadowRoot?.getElementById('context-percent')?.textContent === '47%'`, 'subagent mounted');
  const subState = await inspect();
  assert.equal(subState.placement, 'inline', 'subagent must silently fall back to inline even when barPlacement is footer');

  const subMinimalTight = await evalJs(`async () => {
    const comp = document.querySelector('.composer');
    const w = document.getElementById('ag-pulse-status-bar');
    const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    let observed = null;
    for (let px = 280; px >= 160; px -= 12) {
      comp.style.width = px + 'px';
      await frame();
      const badge = document.querySelector('.identity');
      const range = document.createRange();
      range.selectNodeContents(badge.querySelector('span'));
      const lines = new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size;
      const iconW = badge.querySelector('svg').getBoundingClientRect().width;
      const room = parseInt(w.style.getPropertyValue('--pulse-native-room') || '999', 10);
      if (lines !== 1 || iconW < 13.5) throw new Error('Subagent native badge deformed at ' + px + 'px: lines=' + lines + ' iconW=' + iconW);
      if (room >= 24 && room < 76 && w.dataset.layout === 'ready') {
        observed = { px, room, density: w.dataset.density, width: Math.round(w.getBoundingClientRect().width) };
      }
      if (room < 24 && w.dataset.layout === 'blocked' && Math.round(w.getBoundingClientRect().width) === 0) {
        return { observed, blockedAt: { px, room } };
      }
    }
    return { observed, blockedAt: null };
  }`);
  assert.ok(subMinimalTight.observed, 'context-only subagent stays visible when room is between 24px and 76px: ' + JSON.stringify(subMinimalTight));
  assert.ok(subMinimalTight.blockedAt, 'crushed subagent (< 24px) releases 100% space back to host: ' + JSON.stringify(subMinimalTight));

  // 9. IDE webview CSP-safe setMarkup check: inline-widget + context-ui mount cleanly via ide/surface.cjs setMarkup,
  //    and IDE mode silently keeps inline placement and hides [Inline|Footer] options
  await evalJs(`() => {
    window.__agPulseDispose();
    window.testCompositionUnavailable = false;
    window.testPrefs = { ...window.testPrefs, barHidden: [], barPlacement: 'footer', revision: window.testPrefs.revision + 1 };
    localStorage.setItem('ag-pulse-bar-hidden', '[]');
    localStorage.setItem('ag-pulse-bar-placement', 'footer');
    document.querySelector('.composer').style.width = '820px';
    document.querySelector('.composer').innerHTML =
      '<div class="editor" contenteditable="true" role="combobox" aria-label="Message input">Ask anything</div>' +
      '<div class="actions"><div class="left"><button class="protected">＋</button>' +
      '<button class="model" data-testid="model-selector-trigger">Gemini 4 Neon ⌄</button></div>' +
      '<div class="right"><button class="protected send" data-testid="send-button">↑</button></div></div>';
    window.__agPulseSurface = window.__agPulseIdeSurfaceFactory({ webview: true });
    window.__installWidget();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar')?.shadowRoot?.getElementById('context-percent')?.textContent === '47%'`, 'IDE webview CSP-safe mount');
  await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.querySelector('[data-card="context"]').click();
    sr.getElementById('bar-prefs-toggle').click();
  }`);
  await waitUntil(`() => !document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('footer-bar-edit').hidden`, 'IDE footer morph');
  const ideState = await inspect();
  assert.equal(ideState.placement, 'inline', 'IDE mode must silently fall back footer placement to inline');
  assert.equal(ideState.placementOptionsVisible, false, 'IDE mode hides footer placement toggle');
  await evalJs(`() => {
    const sr = document.getElementById('ag-pulse-status-bar').shadowRoot;
    sr.getElementById('open-context-inspector').click();
  }`);
  await waitUntil(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector')?.open === true`, 'IDE context inspector opens via CSP-safe setMarkup');
  await evalJs(`() => document.getElementById('ag-pulse-status-bar').shadowRoot.getElementById('context-inspector').firstElementChild.shadowRoot.getElementById('ctx-close').click()`);

  assert.deepEqual(errors, [], 'zero page exceptions: ' + JSON.stringify(errors));
  console.log(JSON.stringify({
    passed: true,
    fullWidth: fullState.width,
    contextOnlyWidth: minState.width,
    footerHeightDelta: editCard.footerHeight - normalCard.footerHeight,
    footerModeVerified: true,
    mascotSurvivesPlacementAndParkedModals: true,
    subagentFallbackVerified: true,
    ideCspSurfaceVerified: true,
    contextInspectorVerified: true,
    costSpaceKpi: kpiEst.val,
    weeklyCny: kpiEst.cny,
    pageErrors: errors,
  }, null, 2));
} finally {
  try { cdp?.close(); } catch {}
  killBrowser(child);
  await new Promise(r => server.close(r));
  await rm(userDataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }).catch(() => {});
}
