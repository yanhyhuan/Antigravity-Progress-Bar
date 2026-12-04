import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  contextTrendMetrics,
  safeContextTrend,
  hostContextUsageMetrics,
  tokenBaseDrilldownMetrics,
  combineContextComposition,
} from '../composition.mjs';
import { AntigravityClient } from '../client.mjs';
import { trajectoryMetrics } from '../metrics.mjs';
import { MetricsStore } from '../store.mjs';
import { SessionHistory, safeMetrics, reconcileMetrics } from '../history.mjs';

const CONV_A = '11111111-1111-1111-1111-111111111111';
const CONV_B = '22222222-2222-2222-2222-222222222222';

function connectFrame(obj, flags = 0) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const buf = Buffer.allocUnsafe(5 + payload.length);
  buf[0] = flags;
  buf.writeUInt32BE(payload.length, 1);
  payload.copy(buf, 5);
  return buf;
}

test('contextTrendMetrics extracts deduplicated points, input fallback, compaction anchors, and caps at 64 points', () => {
  const steps = [
    { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    { type: 'CORTEX_STEP_TYPE_CONTEXT_COMPACTION' },
    { type: 'CORTEX_STEP_TYPE_CHECKPOINT' }, // adjacent checkpoint should dedup at same pointIndex
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
  ];
  const generators = [
    {
      stepIndices: [1],
      chatModel: {
        usage: { responseId: 'r1', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '1000', cacheReadTokens: '49000' },
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '50000', maxContextTokens: '500000' } },
      },
    },
    // Duplicate responseId must be ignored
    {
      stepIndices: [1],
      chatModel: {
        usage: { responseId: 'r1', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI', inputTokens: '1000', cacheReadTokens: '49000' },
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '50000', maxContextTokens: '500000' } },
      },
    },
    // Missing contextWindowMetadata falls back to normalized input + cacheRead + cacheWrite and inherits lastMaxTokens
    {
      stepIndices: [4],
      chatModel: {
        usage: { responseId: 'r2', inputTokens: '12000', cacheReadTokens: '18000', cacheWriteTokens: '2000' },
      },
    },
  ];

  const trend = contextTrendMetrics(steps, generators);
  assert.ok(trend);
  assert.equal(trend.version, 1);
  assert.equal(trend.totalRequests, 2);
  assert.equal(trend.totalCompactions, 1);
  assert.deepEqual(trend.points, [
    { usedTokens: 50000, maxTokens: 500000 },
    { usedTokens: 32000, maxTokens: 500000 },
  ]);
  assert.deepEqual(trend.compactions, [
    { pointIndex: 1, beforeTokens: 50000, afterTokens: 32000, maxTokens: 500000 },
  ]);

  // 80-point trajectory caps to latest 64 while preserving totalRequests
  const many = Array.from({ length: 80 }, (_, i) => ({
    stepIndices: [i],
    chatModel: {
      usage: { messageId: `m${i}` },
      chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: String(10000 + i * 1000), maxContextTokens: '500000' } },
    },
  }));
  const capped = contextTrendMetrics([], many);
  assert.equal(capped.totalRequests, 80);
  assert.equal(capped.points.length, 64);
  assert.equal(capped.points[0].usedTokens, 10000 + 16 * 1000);
  assert.equal(capped.points.at(-1).usedTokens, 10000 + 79 * 1000);
});

test('contextTrendMetrics excludes failed host-estimate spikes while keeping active running tail (Issue #36)', () => {
  const steps = [
    { type: 'CORTEX_STEP_TYPE_USER_INPUT' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    { type: 'CORTEX_STEP_TYPE_CONTEXT_COMPACTION' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' },
  ];
  const generators = [
    {
      stepIndices: [1],
      chatModel: {
        usage: { responseId: 'ok-1', inputTokens: '6000', cacheReadTokens: '400000' },
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '590000', maxContextTokens: '512000' } },
      },
    },
    // Quota-limit failed attempt with inflated host estimate and no API usage
    {
      chatModel: {
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '600500', maxContextTokens: '512000' } },
      },
    },
    {
      stepIndices: [3],
      chatModel: {
        usage: { responseId: 'ok-2', inputTokens: '4000', cacheReadTokens: '450000' },
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '580000', maxContextTokens: '512000' } },
      },
    },
    {
      stepIndices: [4],
      chatModel: {
        usage: { responseId: 'ok-3', inputTokens: '8000', cacheReadTokens: '410000' },
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '520000', maxContextTokens: '512000' } },
      },
    },
    // Trailing failed attempt after quota exhaustion
    {
      chatModel: {
        chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '615000', maxContextTokens: '512000' } },
      },
    },
  ];

  // When idle/stopped, both historical and trailing failed attempts are omitted.
  const idleTrend = contextTrendMetrics(steps, generators, { status: 'CASCADE_RUN_STATUS_IDLE' });
  assert.equal(idleTrend.totalRequests, 3);
  assert.deepEqual(idleTrend.points, [
    { usedTokens: 406000, maxTokens: 512000 },
    { usedTokens: 454000, maxTokens: 512000 },
    { usedTokens: 418000, maxTokens: 512000 },
  ]);
  assert.deepEqual(idleTrend.compactions, [
    { pointIndex: 1, beforeTokens: 406000, afterTokens: 454000, maxTokens: 512000 },
  ]);

  // While RUNNING, only the active trailing estimate is included; historical failed spikes stay excluded.
  const runningTrend = contextTrendMetrics(steps, generators, { status: 'CASCADE_RUN_STATUS_RUNNING' });
  assert.equal(runningTrend.totalRequests, 4);
  assert.deepEqual(runningTrend.points.map(p => p.usedTokens), [406000, 454000, 418000, 615000]);
});

test('safeContextTrend validates shape and trajectoryMetrics + history preserve contextTrend', async t => {
  assert.equal(safeContextTrend(null), null);
  assert.equal(safeContextTrend({ version: 2, points: [{ usedTokens: 1, maxTokens: 10 }] }), null);
  assert.equal(safeContextTrend({ version: 1, points: [] }), null);
  const cleaned = safeContextTrend({
    version: 1,
    totalRequests: 1,
    points: [{ usedTokens: 42000, maxTokens: 200000 }, { usedTokens: -5, maxTokens: 200000 }],
    compactions: [{ pointIndex: 1, beforeTokens: 42000, afterTokens: 18000, maxTokens: 200000 }, { pointIndex: 99 }],
  });
  assert.equal(cleaned.points.length, 1);
  assert.equal(cleaned.compactions.length, 1);

  const metrics = trajectoryMetrics({
    trajectory: {
      cascadeId: CONV_A,
      steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }, { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }],
      generatorMetadata: [{
        stepIndices: [1],
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon',
          streamingDuration: '2s',
          chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '85000', maxContextTokens: '500000' } },
          usage: { responseId: 'r1', inputTokens: '5000', cacheReadTokens: '80000', outputTokens: '400', responseOutputTokens: '400', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' },
        },
      }],
    },
  });
  assert.equal(metrics.contextTrend.points.length, 1);
  assert.equal(metrics.contextTrend.points[0].usedTokens, 85000);

  const dir = await mkdtemp(join(tmpdir(), 'pulse-trend-hist-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const history = new SessionHistory(dir);
  const scope = 'a'.repeat(64);
  await history.save(scope, CONV_A, metrics);
  const loaded = await history.load(scope, CONV_A);
  assert.deepEqual(loaded.metrics.contextTrend, metrics.contextTrend);

  const safe = safeMetrics(metrics, CONV_A);
  const reconciled = reconcileMetrics(safe, { ...safe, contextTrend: null }, new Date().toISOString());
  assert.deepEqual(reconciled.contextTrend, metrics.contextTrend);
});

test('hostContextUsageMetrics and tokenBaseDrilldownMetrics normalize, sanitize, and bucket accurately', () => {
  const usage = hostContextUsageMetrics({
    update: {
      contextWindowUsage: {
        estimatedTokensUsed: '340000',
        maxContextTokens: '500000',
        tokenGroups: [
          { type: 'TOKEN_TYPE_CHAT_MESSAGES', name: 'Chat Messages', numTokens: '300000' },
          { type: 'TOKEN_TYPE_TOOLS', name: 'System tools', numTokens: '14900' },
          { type: 'TOKEN_TYPE_SYSTEM_PROMPT', name: 'System prompt', numTokens: '9700' },
          { type: 'TOKEN_TYPE_MCP_TOOLS', name: 'MCP tools', numTokens: '9000' },
          { type: 'TOKEN_TYPE_SKILLS', name: 'Skills', numTokens: '4400' },
          { type: 'TOKEN_TYPE_RULES', name: 'Rules\u202e\x07', numTokens: '500' },
          { type: 'TOKEN_TYPE_SUBAGENTS', name: 'Subagents', numTokens: '0' },
        ],
      },
    },
  });
  assert.equal(usage.available, true);
  assert.equal(usage.usedTokens, 340000);
  assert.equal(usage.maxTokens, 500000);
  assert.deepEqual(usage.groups.map(g => g.id), ['chatMessages', 'tools', 'systemPrompt', 'mcpTools', 'skills', 'rules', 'other']);
  assert.equal(usage.groups.find(g => g.id === 'rules').name, 'Rules');
  assert.equal(usage.groups.find(g => g.id === 'other').tokens, 1500, 'unaccounted remainder lands cleanly in other');

  const drills = tokenBaseDrilldownMetrics({
    customizationTokenBase: {
      groups: [
        {
          type: 'TOKEN_TYPE_MCP_TOOLS',
          name: 'MCP tools',
          numTokens: 9000,
          children: [
            { name: 'github', numTokens: 6000, children: [{ name: 'search_code', numTokens: 4000 }, { name: 'get_issue\x00', numTokens: 2000 }] },
            { name: 'filesystem', numTokens: 3000 },
          ],
        },
        {
          type: 'TOKEN_TYPE_SKILLS',
          name: 'Skills',
          numTokens: 4400,
          children: [{ name: 'frontend-design', numTokens: 2600 }, { name: 'impeccable', numTokens: 1800 }],
        },
      ],
    },
  });
  assert.equal(drills.length, 2);
  assert.equal(drills[0].id, 'mcpTools');
  assert.deepEqual(drills[0].items, [
    { name: 'github · search_code', tokens: 4000 },
    { name: 'filesystem', tokens: 3000 },
    { name: 'github · get_issue', tokens: 2000 },
  ]);

  const unavailable = combineContextComposition({ hostUsage: null, drilldowns: [] });
  assert.equal(unavailable.available, false);
  assert.deepEqual(unavailable.groups, []);
});

test('AntigravityClient.streamContextWindowUsage reads 1st Connect frame with projection & destroys stream; 403/404 never invalidates server', async t => {
  let mode = 'ok';
  let streamRequests = 0;
  let tokenBaseRequests = 0;
  let serverSawClose = false;

  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      if (req.url.endsWith('/StreamAgentStateUpdates')) {
        streamRequests++;
        if (mode === '403') { res.writeHead(403); res.end(); return; }
        if (mode === '404') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/connect+json' });
        const frame = connectFrame({
          update: {
            hugeUnusedBlob: 'x'.repeat(200_000),
            contextWindowUsage: {
              estimatedTokensUsed: '123456',
              maxContextTokens: '500000',
              tokenGroups: [
                { type: 'TOKEN_TYPE_CHAT_MESSAGES', name: '对话消息', numTokens: '100000' },
                { type: 'TOKEN_TYPE_TOOLS', name: 'System tools', numTokens: '23456' },
              ],
            },
          },
        });
        // Split across multi-byte UTF-8 and header boundaries!
        res.write(frame.subarray(0, 3));
        setTimeout(() => {
          res.write(frame.subarray(3, 50));
          setTimeout(() => {
            res.write(frame.subarray(50));
            // Keep stream intentionally open to verify client destroys it immediately after frame 1
          }, 10);
        }, 10);
        res.on('close', () => { serverSawClose = true; });
        return;
      }
      if (req.url.endsWith('/GetTokenBase')) {
        tokenBaseRequests++;
        if (mode === '403') { res.writeHead(403); res.end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          customizationTokenBase: {
            groups: [{ type: 'TOKEN_TYPE_SKILLS', name: 'Skills', numTokens: 2000, children: [{ name: 'test-skill', numTokens: 2000 }] }],
          },
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const port = server.address().port;
  const endpoint = { port, csrf: 'secret-token', pid: process.pid };
  const client = new AntigravityClient();
  client.server = endpoint;
  client.verifiedServer = endpoint;
  client.discoveredAt = Date.now();

  const rawUsage = await client.streamContextWindowUsage(CONV_A, { timeoutMs: 2000 });
  assert.ok(rawUsage?.update?.contextWindowUsage);
  assert.equal(rawUsage.update.hugeUnusedBlob, undefined, 'unrelated huge fields must be projected out');
  assert.equal(rawUsage.update.contextWindowUsage.tokenGroups[0].name, '对话消息');
  await new Promise(r => setTimeout(r, 40));
  assert.equal(serverSawClose, true, 'stream must be destroyed immediately after receiving frame 1');

  const rawBase = await client.getTokenBase({ timeoutMs: 2000 });
  assert.equal(rawBase.customizationTokenBase.groups[0].name, 'Skills');

  // 403/404 must return null cleanly WITHOUT invalidating client.server
  mode = '403';
  assert.equal(await client.streamAgentStateOnce(CONV_A), null);
  assert.equal(await client.getTokenBase(), null);
  assert.equal(client.server, endpoint, '403 on optional composition RPC must not reset active endpoint');
  assert.equal(client.verifiedServer, endpoint);

  mode = '404';
  assert.equal(await client.streamContextWindowUsage(CONV_A), null);
  assert.equal(client.server, endpoint);
  assert.equal(streamRequests, 3);
  assert.equal(tokenBaseRequests, 2);
});

test('MetricsStore never polls composition when idle, lazily fetches & caches on includeComposition, and clears on identity change', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pulse-store-comp-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  let streamCalls = 0, baseCalls = 0, stepCount = 3;
  let hostSupportsComp = true;
  const fakeClient = {
    server: { pid: 1001, port: 9999, csrf: 't' },
    async discover() { return this.server; },
    async call(method) {
      if (method === 'GetUserStatus') return { userStatus: { email: 'a@example.com' } };
      if (method === 'RetrieveUserQuotaSummary') return { groups: [] };
      return {};
    },
    async trajectory(id) {
      return {
        status: 'CASCADE_RUN_STATUS_IDLE',
        numTotalSteps: stepCount,
        numTotalGeneratorMetadata: 1,
        trajectory: {
          cascadeId: id,
          steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT' }, { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' }],
          generatorMetadata: [{
            stepIndices: [1],
            chatModel: {
              modelDisplayName: 'Gemini 4 Neon',
              streamingDuration: '1.5s',
              chatStartMetadata: { contextWindowMetadata: { estimatedTokensUsed: '250000', maxContextTokens: '500000' } },
              usage: { responseId: 'r1', inputTokens: '5000', cacheReadTokens: '245000', outputTokens: '300', responseOutputTokens: '300', apiProvider: 'API_PROVIDER_GOOGLE_GEMINI' },
            },
          }],
        },
      };
    },
    async streamContextWindowUsage() {
      streamCalls++;
      if (!hostSupportsComp) return null;
      return {
        update: {
          contextWindowUsage: {
            estimatedTokensUsed: '250000',
            maxContextTokens: '500000',
            tokenGroups: [
              { type: 'TOKEN_TYPE_CHAT_MESSAGES', name: 'Chat Messages', numTokens: '200000' },
              { type: 'TOKEN_TYPE_SYSTEM_PROMPT', name: 'System Prompt', numTokens: '50000' },
            ],
          },
        },
      };
    },
    async getTokenBase() {
      baseCalls++;
      if (!hostSupportsComp) return null;
      return { customizationTokenBase: { groups: [{ type: 'TOKEN_TYPE_SKILLS', name: 'Skills', numTokens: 1200, children: [{ name: 'demo', numTokens: 1200 }] }] } };
    },
  };

  const store = new MetricsStore(fakeClient, { history: new SessionHistory(dir), background: null, transcripts: null });
  t.after(() => store.dispose());

  // 1. Normal poll: ZERO composition RPCs, contextComposition is null, trend IS present
  const s1 = await store.snapshot({ conversationId: CONV_A, selectLatest: false });
  assert.equal(streamCalls, 0);
  assert.equal(baseCalls, 0);
  assert.equal(s1.contextComposition, null);
  assert.equal(s1.speed.contextTrend.points.length, 1);

  // 2. Explicit includeComposition: fetches once
  const s2 = await store.snapshot({ conversationId: CONV_A, selectLatest: false, includeComposition: true });
  assert.equal(streamCalls, 1);
  assert.equal(baseCalls, 1);
  assert.equal(s2.contextComposition.available, true);
  assert.equal(s2.contextComposition.conversationId, CONV_A);
  assert.equal(s2.contextComposition.groups.length, 2);
  assert.equal(s2.contextComposition.drilldowns.length, 1);

  // 3. Subsequent normal poll reuses cache with ZERO RPCs; different conversation gets null (no cross-talk!)
  const s3 = await store.snapshot({ conversationId: CONV_A, selectLatest: false });
  assert.equal(streamCalls, 1);
  assert.equal(s3.contextComposition.available, true);
  const sOther = await store.snapshot({ conversationId: CONV_B, selectLatest: false });
  assert.equal(sOther.contextComposition, null);

  // 4. Repeat includeComposition within TTL with unchanged steps hits cache; force=true bypasses cache
  await store.snapshot({ conversationId: CONV_A, selectLatest: false, includeComposition: true });
  assert.equal(streamCalls, 1);
  await store.snapshot({ conversationId: CONV_A, selectLatest: false, includeComposition: true, force: true });
  assert.equal(streamCalls, 2);

  // 5. Identity switch clears cache; unavailable host yields available=false cleanly
  store.applyIdentity('other-account-hash');
  assert.equal(store.compositionCache.size, 0);
  hostSupportsComp = false;
  const sUnavail = await store.snapshot({ conversationId: CONV_A, selectLatest: false, includeComposition: true });
  assert.equal(sUnavail.contextComposition.available, false);
  assert.deepEqual(sUnavail.contextComposition.groups, []);
});

test('contextTrendMetrics extracts cacheHits and USER_INPUT turns, and store returns fullContextTrend only on includeComposition', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ag-full-trend-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const steps = [];
  const generators = [];
  for (let i = 0; i < 80; i++) {
    if (i % 10 === 0) steps.push({ type: 'CORTEX_STEP_TYPE_USER_INPUT' });
    const stepIndex = steps.length;
    steps.push({ type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' });
    const cacheRead = i === 79 ? 9000 : 5000;
    const input = i === 79 ? 1000 : 5000;
    generators.push({
      stepIndices: [stepIndex],
      chatModel: {
        usage: {
          responseId: `r${i}`,
          apiProvider: 'API_PROVIDER_GOOGLE_GEMINI',
          inputTokens: String(input),
          cacheReadTokens: String(cacheRead),
          outputTokens: '200',
        },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: '512000' } },
      },
    });
  }

  // Default stays bounded at 64 points with aligned cacheHits and turns
  const defaultTrend = contextTrendMetrics(steps, generators);
  assert.equal(defaultTrend.totalRequests, 80);
  assert.equal(defaultTrend.points.length, 64);
  assert.equal(defaultTrend.cacheHits.length, 64);
  assert.equal(defaultTrend.cacheHits[0], 0.5);
  assert.equal(defaultTrend.cacheHits.at(-1), 0.9);
  assert.ok(defaultTrend.turns.length >= 6);
  assert.equal(defaultTrend.turns[0].turn, 3); // point 20 -> index 4 in 64-point tail -> turn #3
  assert.equal(defaultTrend.turns[0].pointIndex, 4);

  // Explicit maxPoints preserves full 80-point trajectory
  const full = contextTrendMetrics(steps, generators, { maxPoints: 2048 });
  assert.equal(full.points.length, 80);
  assert.equal(full.cacheHits.length, 80);
  assert.equal(full.turns.length, 8);
  assert.deepEqual(full.turns[0], { pointIndex: 0, turn: 1 });
  assert.deepEqual(full.turns.at(-1), { pointIndex: 70, turn: 8 });

  // safeContextTrend defaults to 64-point cap (with shifted turns/cacheHits) and supports explicit 2048 cap
  const boundedSafe = safeContextTrend(full);
  assert.equal(boundedSafe.points.length, 64);
  assert.equal(boundedSafe.cacheHits.length, 64);
  assert.equal(boundedSafe.cacheHits.at(-1), 0.9);
  assert.deepEqual(boundedSafe.turns[0], { pointIndex: 4, turn: 3 });

  const fullSafe = safeContextTrend(full, { maxPoints: 2048 });
  assert.equal(fullSafe.points.length, 80);
  assert.equal(fullSafe.turns.length, 8);

  // latestHitRate is populated inside cache and preserved by history + rollback
  const raw = { trajectory: { cascadeId: CONV_A, steps, generatorMetadata: generators }, numTotalSteps: steps.length, numTotalGeneratorMetadata: generators.length };
  const m = trajectoryMetrics(raw);
  assert.equal(m.cache.latestHitRate, 0.9);
  assert.ok(Math.abs(m.cache.hitRate - (79 * 5000 + 9000) / (80 * 10000)) < 1e-9);
  const safe = safeMetrics(m, CONV_A);
  assert.equal(safe.cache.latestHitRate, 0.9);
  const rolledBack = reconcileMetrics(safe, { ...safe, cache: { ...safe.cache, measuredRequests: 10, latestHitRate: 0.1 } }, new Date().toISOString());
  assert.equal(rolledBack.cache.latestHitRate, 0.9);

  // MetricsStore Plan A: routine poll omits fullContextTrend (keeps 64 pts); includeComposition returns full 80 pts
  const fakeClient = {
    async discover() { return { pid: 901, port: 4401, csrf: 'tok' }; },
    async call(method) {
      if (method === 'GetUserStatus') return { userStatus: { email: 'a@test.local' } };
      if (method === 'RetrieveUserQuotaSummary') return { groups: [] };
      return {};
    },
    async trajectory() { return raw; },
    async streamContextWindowUsage() { return null; },
    async getTokenBase() { return null; },
  };
  const store = new MetricsStore(fakeClient, { history: new SessionHistory(dir), background: null, transcripts: null });
  t.after(() => store.dispose());

  const routine = await store.snapshot({ conversationId: CONV_A, selectLatest: false });
  assert.equal(routine.speed.contextTrend.points.length, 64);
  assert.equal(routine.fullContextTrend, undefined);
  assert.equal(routine.speed.cache.latestHitRate, 0.9);

  const modal = await store.snapshot({ conversationId: CONV_A, selectLatest: false, includeComposition: true });
  assert.equal(modal.speed.contextTrend.points.length, 64);
  assert.equal(modal.fullContextTrend.points.length, 80);
  assert.equal(modal.fullContextTrend.turns.length, 8);
  assert.equal(modal.fullContextTrend.cacheHits.length, 80);
});
