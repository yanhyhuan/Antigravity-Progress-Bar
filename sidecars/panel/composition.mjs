// Pure transforms for context composition and per-session occupancy trends.
// No credentials, prompts, or message text enter the public result.
import { actualPromptTokens, isRunningStatus } from './context.mjs';

const count = value => (typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value))) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const cleanText = (value, max = 160) => typeof value === 'string'
  ? value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max)
  : '';

const HOST_GROUP_IDS = new Map([
  ['TOKEN_TYPE_CHAT_MESSAGES', 'chatMessages'],
  ['chat messages', 'chatMessages'],
  ['messages', 'chatMessages'],
  ['TOKEN_TYPE_TOOLS', 'tools'],
  ['tools', 'tools'],
  ['system tools', 'tools'],
  ['TOKEN_TYPE_SYSTEM_PROMPT', 'systemPrompt'],
  ['system prompt', 'systemPrompt'],
  ['TOKEN_TYPE_MCP_TOOLS', 'mcpTools'],
  ['mcp tools', 'mcpTools'],
  ['TOKEN_TYPE_SKILLS', 'skills'],
  ['skills', 'skills'],
  ['TOKEN_TYPE_RULES', 'rules'],
  ['rules', 'rules'],
  ['memory files', 'rules'],
  ['TOKEN_TYPE_SUBAGENTS', 'subagents'],
  ['subagents', 'subagents'],
  ['custom agents', 'subagents'],
  ['TOKEN_TYPE_PLUGINS', 'plugins'],
  ['plugins', 'plugins'],
]);

export const COMPOSITION_GROUP_ORDER = [
  'chatMessages',
  'tools',
  'systemPrompt',
  'mcpTools',
  'skills',
  'rules',
  'subagents',
  'plugins',
  'other',
];

export const DEFAULT_TREND_POINTS = 64;
export const MAX_FULL_TREND_POINTS = 2048;

function isCompactionStep(step) {
  const type = String(step?.type || '');
  if (/COMPACTION|CONTEXT_COMPACTION/.test(type)) return true;
  if (/CHECKPOINT/.test(type)) return true;
  return false;
}

function isUserInputStep(step) {
  return /USER_INPUT/.test(String(step?.type || ''));
}

function requestCacheHitRate(usage) {
  if (!usage || typeof usage !== 'object' || Array.isArray(usage)) return null;
  const input = count(usage.inputTokens);
  if (input === null) return null;
  if ((usage.cacheReadTokens !== undefined && count(usage.cacheReadTokens) === null) ||
      (usage.cacheWriteTokens !== undefined && count(usage.cacheWriteTokens) === null)) return null;
  const read = count(usage.cacheReadTokens) ?? 0;
  const write = count(usage.cacheWriteTokens) ?? 0;
  const total = count(input + read + write);
  if (total === null || total <= 0 || read + write > total) return null;
  const provider = String(usage.apiProvider || '');
  if (!/GOOGLE_GEMINI|OPENAI|ANTHROPIC/.test(provider)) return null;
  return Math.round((read / total) * 10000) / 10000;
}

// Extract bounded per-request context occupancy points, cache hit rates,
// user-turn anchors, and compaction markers directly from already-fetched
// trajectory steps and generatorMetadata. Adds zero RPC calls and zero polling overhead.
export function contextTrendMetrics(steps = [], generators = [], { maxPoints = DEFAULT_TREND_POINTS, status = null } = {}) {
  const rawPoints = [];
  const seen = new Set();
  let lastMaxTokens = null;
  let lastChatIndex = -1;

  const iterable = v => Boolean(v && typeof v !== 'string' && typeof v[Symbol.iterator] === 'function');

  if (iterable(generators)) {
    let index = 0;
    for (const generator of generators) {
      const chat = generator?.chatModel;
      if (!chat || typeof chat !== 'object') { index++; continue; }
      const chatIndex = index;
      lastChatIndex = chatIndex;
      const usage = chat.usage;
      const id = usage?.responseId ? `response:${usage.apiProvider || ''}:${usage.responseId}`
        : usage?.messageId ? `message:${usage.messageId}` : `index:${index}`;
      index++;
      if (seen.has(id)) continue;
      seen.add(id);

      const cwm = chat.chatStartMetadata?.contextWindowMetadata;
      const cwmUsed = count(cwm?.estimatedTokensUsed);
      const cwmMax = count(cwm?.maxContextTokens);
      if (cwmMax > 0) lastMaxTokens = cwmMax;

      const actualUsed = actualPromptTokens(usage);
      const useActual = actualUsed !== null && (actualUsed > 0 || !(cwmUsed > 0));
      const usedTokens = useActual ? actualUsed : cwmUsed;
      if (usedTokens === null) continue;

      const cacheHit = useActual ? requestCacheHitRate(usage) : null;
      const indices = Array.isArray(generator.stepIndices)
        ? generator.stepIndices.filter(n => Number.isInteger(n) && n >= 0)
        : [];
      const maxTokens = cwmMax > 0 ? cwmMax : lastMaxTokens;
      rawPoints.push({
        usedTokens,
        maxTokens: maxTokens > 0 ? maxTokens : null,
        cacheHit,
        anchor: indices.length ? Math.min(...indices) : null,
        actual: useActual,
        chatIndex,
      });
    }
  }

  const hasAnyActual = rawPoints.some(p => p.actual);
  const running = isRunningStatus(status);
  // Ignore failed/aborted historical attempts that carry only a pre-request
  // host estimate once any API-reported usage exists; keep the trailing
  // estimate only while the request is actively running.
  const points = hasAnyActual
    ? rawPoints.filter(p => p.actual || (running && p.chatIndex === lastChatIndex))
    : rawPoints;

  if (!points.length) return null;

  let monotonicAnchors = true;
  let prevAnchor = -1;
  for (const p of points) {
    if (p.anchor !== null) {
      if (p.anchor < prevAnchor) { monotonicAnchors = false; break; }
      prevAnchor = p.anchor;
    }
  }
  let anchorPtr = 0;
  const findPointAfter = stepIdx => {
    if (monotonicAnchors) {
      while (anchorPtr < points.length && (points[anchorPtr].anchor === null || points[anchorPtr].anchor <= stepIdx)) {
        anchorPtr++;
      }
      return anchorPtr < points.length ? anchorPtr : -1;
    }
    return points.findIndex(p => p.anchor !== null && p.anchor > stepIdx);
  };

  const compactions = [];
  const turns = [];
  if (iterable(steps)) {
    let i = 0;
    let turnCount = 0;
    for (const step of steps) {
      const stepIdx = i++;
      if (isCompactionStep(step)) {
        let at = findPointAfter(stepIdx);
        if (at === -1) at = points.length;
        const beforePt = at > 0 ? points[at - 1] : null;
        const afterPt = at < points.length ? points[at] : null;
        // Avoid duplicate markers at the exact same point index from adjacent checkpoint rows.
        if (compactions.length && compactions.at(-1).pointIndex === at) continue;
        compactions.push({
          pointIndex: at,
          beforeTokens: beforePt ? beforePt.usedTokens : null,
          afterTokens: afterPt ? afterPt.usedTokens : null,
          maxTokens: (beforePt?.maxTokens || afterPt?.maxTokens || lastMaxTokens) ?? null,
        });
        continue;
      }
      if (isUserInputStep(step)) {
        turnCount++;
        const at = findPointAfter(stepIdx);
        if (at === -1) continue;
        if (turns.length && turns.at(-1).pointIndex === at) turns.at(-1).turn = turnCount;
        else turns.push({ pointIndex: at, turn: turnCount });
      }
    }
  }

  const limit = Number.isInteger(maxPoints) && maxPoints > 0
    ? Math.min(MAX_FULL_TREND_POINTS, maxPoints)
    : DEFAULT_TREND_POINTS;
  const compactionLimit = limit <= DEFAULT_TREND_POINTS ? 32 : 256;
  const offset = Math.max(0, points.length - limit);
  const sliced = points.slice(offset);
  const slicedPoints = sliced.map(p => ({
    usedTokens: p.usedTokens,
    maxTokens: p.maxTokens,
  }));
  const slicedCacheHits = sliced.map(p => p.cacheHit);
  const hasCacheHits = slicedCacheHits.some(v => v !== null);
  const slicedTurns = turns
    .filter(item => item.pointIndex >= offset)
    .map(item => ({
      pointIndex: item.pointIndex - offset,
      turn: item.turn,
    }));
  const slicedCompactions = compactions
    .filter(c => c.pointIndex >= offset)
    .slice(-compactionLimit)
    .map(c => ({
      pointIndex: c.pointIndex - offset,
      beforeTokens: c.beforeTokens,
      afterTokens: c.afterTokens,
      maxTokens: c.maxTokens,
    }));

  return {
    version: 1,
    totalRequests: points.length,
    totalCompactions: compactions.length,
    points: slicedPoints,
    ...(hasCacheHits ? { cacheHits: slicedCacheHits } : {}),
    ...(slicedTurns.length ? { turns: slicedTurns } : {}),
    compactions: slicedCompactions,
  };
}

export function safeContextTrend(value, { maxPoints = DEFAULT_TREND_POINTS } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.version !== undefined && value.version !== 1) return null;
  if (!Array.isArray(value.points) || !value.points.length) return null;
  const limit = Number.isInteger(maxPoints) && maxPoints > 0
    ? Math.min(MAX_FULL_TREND_POINTS, maxPoints)
    : DEFAULT_TREND_POINTS;
  const compactionLimit = limit <= DEFAULT_TREND_POINTS ? 32 : 256;
  const rawPoints = value.points;
  const sliceStart = Math.max(0, rawPoints.length - limit);
  const rawCacheHits = Array.isArray(value.cacheHits) ? value.cacheHits : null;
  const cacheTailOffset = rawCacheHits && rawCacheHits.length >= rawPoints.length
    ? rawCacheHits.length - rawPoints.length
    : 0;
  const points = [];
  const cacheHits = [];
  let hasCacheHits = false;
  for (let i = sliceStart; i < rawPoints.length; i++) {
    const item = rawPoints[i];
    if (!item || typeof item !== 'object') continue;
    const usedTokens = count(item.usedTokens);
    if (usedTokens === null) continue;
    const rawMax = item.maxTokens === null || item.maxTokens === undefined ? null : count(item.maxTokens);
    points.push({ usedTokens, maxTokens: rawMax > 0 ? rawMax : null });
    const rawHit = rawCacheHits ? rawCacheHits[cacheTailOffset + i] : null;
    const hit = typeof rawHit === 'number' && Number.isFinite(rawHit) && rawHit >= 0 && rawHit <= 1
      ? Math.round(rawHit * 10000) / 10000
      : null;
    cacheHits.push(hit);
    if (hit !== null) hasCacheHits = true;
  }
  if (!points.length) return null;
  const compactions = [];
  if (Array.isArray(value.compactions)) {
    for (const item of value.compactions.slice(-compactionLimit)) {
      if (!item || typeof item !== 'object') continue;
      const rawPointIndex = count(item.pointIndex);
      if (rawPointIndex === null) continue;
      const pointIndex = rawPointIndex - sliceStart;
      if (pointIndex < 0 || pointIndex > points.length) continue;
      const beforeTokens = item.beforeTokens === null || item.beforeTokens === undefined ? null : count(item.beforeTokens);
      const afterTokens = item.afterTokens === null || item.afterTokens === undefined ? null : count(item.afterTokens);
      const rawMax = item.maxTokens === null || item.maxTokens === undefined ? null : count(item.maxTokens);
      compactions.push({ pointIndex, beforeTokens, afterTokens, maxTokens: rawMax > 0 ? rawMax : null });
    }
  }
  const turnsByPoint = new Map();
  if (Array.isArray(value.turns)) {
    for (const item of value.turns) {
      if (!item || typeof item !== 'object') continue;
      const rawPointIndex = count(item.pointIndex);
      const turn = count(item.turn);
      if (rawPointIndex === null || turn === null || turn < 1) continue;
      const pointIndex = rawPointIndex - sliceStart;
      if (pointIndex < 0 || pointIndex >= points.length) continue;
      turnsByPoint.set(pointIndex, turn);
    }
  }
  const turns = [...turnsByPoint.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([pointIndex, turn]) => ({ pointIndex, turn }));
  const totalRequests = count(value.totalRequests);
  const totalCompactions = count(value.totalCompactions);
  return {
    version: 1,
    totalRequests: totalRequests !== null && totalRequests >= points.length ? totalRequests : points.length,
    totalCompactions: totalCompactions !== null && totalCompactions >= compactions.length ? totalCompactions : compactions.length,
    points,
    ...(hasCacheHits ? { cacheHits } : {}),
    ...(turns.length ? { turns } : {}),
    compactions,
  };
}

// Normalize 1st-frame StreamAgentStateUpdates contextWindowUsage.tokenGroups[].
export function hostContextUsageMetrics(input) {
  const root = input?.contextWindowUsage && typeof input.contextWindowUsage === 'object'
    ? input.contextWindowUsage
    : input?.update?.contextWindowUsage && typeof input.update.contextWindowUsage === 'object'
      ? input.update.contextWindowUsage
      : input;
  if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
  const usedTokens = count(root.estimatedTokensUsed ?? root.usedTokens);
  const rawMax = count(root.maxContextTokens ?? root.maxTokens);
  const maxTokens = rawMax > 0 ? rawMax : null;
  if (usedTokens === null || !Array.isArray(root.tokenGroups)) return null;

  const byId = new Map();
  for (const raw of root.tokenGroups) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const type = cleanText(raw.type, 48);
    const name = cleanText(raw.name, 64);
    const id = HOST_GROUP_IDS.get(type) || HOST_GROUP_IDS.get(name.toLowerCase()) || 'other';
    const tokens = count(raw.numTokens ?? raw.tokens);
    if (tokens === null) continue;
    const prev = byId.get(id);
    byId.set(id, { id, name: prev?.name || name || id, tokens: (prev?.tokens || 0) + tokens });
  }
  if (!byId.size) return null;

  const accounted = [...byId.values()].reduce((sum, g) => sum + g.tokens, 0);
  if (usedTokens > accounted) {
    const prevOther = byId.get('other');
    const diff = usedTokens - accounted;
    byId.set('other', { id: 'other', name: prevOther?.name || 'Other', tokens: (prevOther?.tokens || 0) + diff });
  }

  const groups = COMPOSITION_GROUP_ORDER
    .map(id => byId.get(id))
    .filter(g => g && g.tokens > 0);
  if (!groups.length) return null;

  return {
    version: 1,
    available: true,
    source: 'StreamAgentStateUpdates',
    usedTokens,
    maxTokens,
    groups,
  };
}

function flattenChildren(items, prefix = '', depth = 0, out = []) {
  if (!Array.isArray(items) || depth > 2 || out.length >= 64) return out;
  for (const item of items) {
    if (out.length >= 64) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const name = cleanText(item.name, 160);
    const tokens = count(item.numTokens ?? item.tokens);
    const children = Array.isArray(item.children) ? item.children : [];
    const label = prefix && name ? `${prefix} · ${name}` : name;
    if (children.length && depth < 1) {
      const beforeLen = out.length;
      flattenChildren(children, name, depth + 1, out);
      if (out.length === beforeLen && label && tokens !== null && tokens > 0) {
        out.push({ name: label, tokens });
      }
    } else if (label && tokens !== null && tokens > 0) {
      out.push({ name: label, tokens });
    }
  }
  return out;
}

// Sanitize GetTokenBase customizationTokenBase into bounded per-category drilldowns.
export function tokenBaseDrilldownMetrics(response) {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
  const base = response.customizationTokenBase;
  if (!base || typeof base !== 'object' || Array.isArray(base) || !Array.isArray(base.groups)) return null;
  const byId = new Map();
  for (const group of base.groups) {
    if (!group || typeof group !== 'object' || Array.isArray(group)) continue;
    const type = cleanText(group.type, 48);
    const name = cleanText(group.name, 64);
    const id = HOST_GROUP_IDS.get(type) || HOST_GROUP_IDS.get(name.toLowerCase());
    if (!id) continue;
    const rawChildren = Array.isArray(group.children) ? group.children : [];
    const items = flattenChildren(rawChildren, '', 0, []);
    const groupTokens = count(group.numTokens ?? group.tokens) ?? items.reduce((s, it) => s + it.tokens, 0);
    if (!items.length && !(groupTokens > 0)) continue;
    const prev = byId.get(id);
    const mergedItems = [...(prev?.items || []), ...items]
      .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))
      .slice(0, 64);
    const totalCount = (prev?.count || 0) + (rawChildren.length || items.length);
    byId.set(id, {
      id,
      name: prev?.name || name || id,
      tokens: (prev?.tokens || 0) + groupTokens,
      count: totalCount || mergedItems.length,
      items: mergedItems,
    });
  }
  const drilldowns = COMPOSITION_GROUP_ORDER.map(id => byId.get(id)).filter(Boolean);
  return drilldowns.length ? drilldowns : null;
}

export function combineContextComposition({ hostUsage = null, drilldowns = null, fetchedAt = null } = {}) {
  const safeFetchedAt = typeof fetchedAt === 'string' && Number.isFinite(Date.parse(fetchedAt))
    ? new Date(fetchedAt).toISOString()
    : new Date().toISOString();
  const safeDrills = Array.isArray(drilldowns) ? drilldowns : [];
  if (!hostUsage || !hostUsage.available || !Array.isArray(hostUsage.groups) || !hostUsage.groups.length) {
    return {
      version: 1,
      available: false,
      source: null,
      usedTokens: null,
      maxTokens: null,
      groups: [],
      drilldowns: safeDrills,
      fetchedAt: safeFetchedAt,
    };
  }
  return {
    version: 1,
    available: true,
    source: hostUsage.source || 'StreamAgentStateUpdates',
    usedTokens: hostUsage.usedTokens,
    maxTokens: hostUsage.maxTokens,
    groups: hostUsage.groups,
    drilldowns: safeDrills,
    fetchedAt: safeFetchedAt,
  };
}
