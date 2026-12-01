/**
 * Pure Token Analytics Aggregation Engine (ESM, zero dependencies).
 */

export const MODEL_PALETTE = [
  '#D97757',
  '#4E8CE0',
  '#55BF50',
  '#FAB219',
  '#9B72CF',
  '#898781',
];

export const BOOKS = [
  { id: 'time-machine', tokens: 42817, en: 'The Time Machine', zh: '《时间机器》' },
  { id: 'gatsby', tokens: 62800, en: 'The Great Gatsby', zh: '《了不起的盖茨比》' },
  { id: '1984', tokens: 118500, en: '1984', zh: '《1984》' },
  { id: 'moby-dick', tokens: 275000, en: 'Moby-Dick', zh: '《白鲸》' },
  { id: 'war-and-peace', tokens: 783000, en: 'War and Peace', zh: '《战争与和平》' },
];

/**
 * Normalize Unix seconds, Unix milliseconds, or ISO date strings into ms.
 * Antigravity SQLite stores timestamps in Unix seconds (e.g. 1795352496).
 */
export function normalizeTimestampMs(ts) {
  if (ts === null || ts === undefined || ts === '') return 0;
  if (typeof ts === 'string') {
    const trimmed = ts.trim();
    if (!trimmed) return 0;
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
}

export function toLocalDateKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatCompactTokens(n) {
  const v = Math.max(0, Number(n) || 0);
  if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
  return String(Math.round(v));
}

/**
 * Clamp a centered tooltip's horizontal position inside [tipW/2, wrapW - tipW/2].
 */
export function clampTooltipX(rawX, tipW, wrapW) {
  const half = Math.max(0, Number(tipW) || 0) / 2;
  const width = Math.max(0, Number(wrapW) || 0);
  if (width <= 0) return 0;
  if (width <= half * 2) return width / 2;
  const x = Number.isFinite(Number(rawX)) ? Number(rawX) : width / 2;
  return Math.min(width - half, Math.max(half, x));
}

/**
 * Only enable vertical scroll on the home dashboard when content overflows maxH + 2px.
 */
export function shouldEnableDashboardScroll(scrollH, maxH) {
  const s = Number(scrollH);
  const m = Number(maxH);
  if (!Number.isFinite(s) || !Number.isFinite(m) || m <= 0) return false;
  return s > m + 2;
}

export function computeBookEquivalence(totalTokens, locale = 'zh-CN') {
  const tokens = Math.max(0, Number(totalTokens) || 0);
  const isZh = String(locale).toLowerCase().startsWith('zh');
  let chosen = BOOKS[0];
  if (tokens >= BOOKS[4].tokens * 2) chosen = BOOKS[4];
  else if (tokens >= BOOKS[3].tokens * 1.5) chosen = BOOKS[3];
  else if (tokens >= BOOKS[2].tokens * 1.5) chosen = BOOKS[2];
  else if (tokens >= BOOKS[1].tokens * 2) chosen = BOOKS[1];

  const count = tokens / chosen.tokens;
  const countStr = count >= 100 ? Math.round(count).toLocaleString('en-US') : count >= 10 ? count.toFixed(1) : count.toFixed(2);
  const title = isZh ? chosen.zh : chosen.en;
  const text = isZh
    ? `你的 Token 用量相当于 ${countStr} 本${title}`
    : `Your tokens equal ${countStr}× ${title}`;

  return {
    bookId: chosen.id,
    bookTokens: chosen.tokens,
    count,
    countStr,
    title,
    text,
  };
}

export function inferContextWindow(modelName) {
  const m = String(modelName || '').toLowerCase();
  if (m.includes('gemini')) return 1_000_000;
  if (m.includes('claude')) return 200_000;
  if (m.includes('gpt-4') || m.includes('gpt-5') || m.includes('o3') || m.includes('o4')) return 200_000;
  return 200_000;
}

export function classifyCacheTier(rate) {
  const pct = (Number(rate) || 0) * 100;
  if (pct >= 75) return 'high';
  if (pct >= 45) return 'good';
  if (pct >= 20) return 'warn';
  return 'low';
}

function normalizeModelDisplay(model) {
  const raw = String(model || '').trim();
  if (!raw || raw === 'unknown') return 'Unknown';
  return raw;
}

function summarizePeriod(events, sessions, startMs, nowMs) {
  const filteredEvents = startMs > 0
    ? events.filter((e) => e.tsMs >= startMs && e.tsMs <= nowMs + 86_400_000)
    : events;
  const filteredSessions = startMs > 0
    ? sessions.filter((s) => s.lastTsMs >= startMs && s.lastTsMs <= nowMs + 86_400_000)
    : sessions;

  const sessionIds = new Set();
  const activeDaysSet = new Set();
  const hourWeights = new Float64Array(24);
  const byModel = new Map();

  let messages = 0;
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let thinkingTokens = 0;
  let responseTokens = 0;

  for (const ev of filteredEvents) {
    if (ev.sessionId) sessionIds.add(ev.sessionId);
    const total = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
    messages += 1;
    inputTokens += ev.inputTokens;
    cacheReadTokens += ev.cacheReadTokens;
    outputTokens += ev.outputTokens;
    thinkingTokens += ev.thinkingTokens;
    responseTokens += ev.responseTokens;

    if (ev.tsMs > 0) {
      activeDaysSet.add(toLocalDateKey(ev.tsMs));
      const hour = new Date(ev.tsMs).getHours();
      hourWeights[hour] += Math.max(1, total);
    }

    const modelName = normalizeModelDisplay(ev.model);
    let rec = byModel.get(modelName);
    if (!rec) {
      rec = {
        model: modelName,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        messages: 0,
      };
      byModel.set(modelName, rec);
    }
    rec.inputTokens += ev.inputTokens;
    rec.cacheReadTokens += ev.cacheReadTokens;
    rec.outputTokens += ev.outputTokens;
    rec.totalTokens += total;
    rec.messages += 1;
  }

  for (const s of filteredSessions) {
    if (s.id) sessionIds.add(s.id);
    if (s.lastTsMs > 0) {
      activeDaysSet.add(toLocalDateKey(s.lastTsMs));
      const hour = new Date(s.lastTsMs).getHours();
      const weight = Math.max(1, s.totalTokens || s.messageCount || 1);
      hourWeights[hour] += filteredEvents.length === 0 ? weight : Math.max(1, Math.round(weight * 0.25));
    }
    if (filteredEvents.length === 0) {
      messages += Math.max(0, Number(s.messageCount) || 0);
      const t = Math.max(0, Number(s.totalTokens) || 0);
      inputTokens += t;
      const modelName = normalizeModelDisplay(s.model);
      let rec = byModel.get(modelName);
      if (!rec) {
        rec = {
          model: modelName,
          inputTokens: 0,
          cacheReadTokens: 0,
          outputTokens: 0,
          totalTokens: 0,
          messages: 0,
        };
        byModel.set(modelName, rec);
      }
      rec.inputTokens += t;
      rec.totalTokens += t;
      rec.messages += Math.max(1, Number(s.messageCount) || 1);
    }
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;

  let peakHour = null;
  let peakWeight = 0;
  for (let h = 0; h < 24; h++) {
    if (hourWeights[h] > peakWeight) {
      peakWeight = hourWeights[h];
      peakHour = h;
    }
  }

  const models = [...byModel.values()]
    .sort((a, b) => b.totalTokens - a.totalTokens || b.messages - a.messages)
    .map((m, idx) => ({
      ...m,
      inTokens: m.inputTokens + m.cacheReadTokens,
      outTokens: m.outputTokens,
      sharePct: totalTokens > 0 ? (m.totalTokens / totalTokens) * 100 : 0,
      color: MODEL_PALETTE[idx % MODEL_PALETTE.length],
    }));

  const topModel = models[0]?.model || '—';

  return {
    sessions: sessionIds.size,
    messages,
    totalTokens,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    thinkingTokens,
    responseTokens,
    activeDays: activeDaysSet.size,
    peakHour,
    peakHourLabel: peakHour === null ? '—' : `${String(peakHour).padStart(2, '0')}:00`,
    topModel,
    models,
    bookEn: computeBookEquivalence(totalTokens, 'en'),
    bookZh: computeBookEquivalence(totalTokens, 'zh-CN'),
  };
}

export function buildHeatmap26Weeks(events, sessions, nowMs = Date.now()) {
  const dailyTotals = new Map();
  for (const ev of events) {
    if (ev.tsMs <= 0) continue;
    const key = toLocalDateKey(ev.tsMs);
    const total = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
    dailyTotals.set(key, (dailyTotals.get(key) || 0) + total);
  }
  if (events.length === 0) {
    for (const s of sessions) {
      if (s.lastTsMs <= 0) continue;
      const key = toLocalDateKey(s.lastTsMs);
      dailyTotals.set(key, (dailyTotals.get(key) || 0) + Math.max(0, Number(s.totalTokens) || 0));
    }
  }

  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  // Start on Sunday of week -25 (total 26 columns * 7 rows = 182 cells)
  const endWeekSunday = new Date(today);
  endWeekSunday.setDate(today.getDate() - today.getDay());
  const startSunday = new Date(endWeekSunday);
  startSunday.setDate(endWeekSunday.getDate() - 25 * 7);

  const cells = [];
  const nonZero = [];

  for (let col = 0; col < 26; col++) {
    for (let row = 0; row < 7; row++) {
      const d = new Date(startSunday);
      d.setDate(startSunday.getDate() + col * 7 + row);
      const date = toLocalDateKey(d.getTime());
      const tokens = d.getTime() > today.getTime() ? 0 : (dailyTotals.get(date) || 0);
      if (tokens > 0) nonZero.push(tokens);
      cells.push({ date, col, row, dayOfWeek: row, tokens, level: 0 });
    }
  }

  if (nonZero.length > 0) {
    const sorted = [...nonZero].sort((a, b) => a - b);
    const q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
    const q2 = sorted[Math.floor((sorted.length - 1) * 0.5)];
    const q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
    for (const c of cells) {
      if (c.tokens <= 0) c.level = 0;
      else if (c.tokens <= q1) c.level = 1;
      else if (c.tokens <= q2) c.level = 2;
      else if (c.tokens <= q3) c.level = 3;
      else c.level = 4;
    }
  }

  return cells;
}

export function buildDailyModels30d(events, nowMs = Date.now()) {
  const today = new Date(nowMs);
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - 29);
  const startMs = start.getTime();

  const modelTotals = new Map();
  const dayModelMap = new Map();

  for (const ev of events) {
    if (ev.tsMs < startMs || ev.tsMs > nowMs + 86_400_000) continue;
    const dayKey = toLocalDateKey(ev.tsMs);
    const modelName = normalizeModelDisplay(ev.model);
    const total = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
    modelTotals.set(modelName, (modelTotals.get(modelName) || 0) + total);
    if (!dayModelMap.has(dayKey)) dayModelMap.set(dayKey, new Map());
    const dm = dayModelMap.get(dayKey);
    dm.set(modelName, (dm.get(modelName) || 0) + total);
  }

  const rankedModels = [...modelTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  const top5 = rankedModels.slice(0, 5);
  const hasOther = rankedModels.length > 5;

  const seriesNames = hasOther ? [...top5, 'Other'] : [...top5];
  const colorMap = new Map();
  seriesNames.forEach((name, idx) => {
    colorMap.set(name, name === 'Other' ? '#898781' : MODEL_PALETTE[idx % MODEL_PALETTE.length]);
  });

  const days = [];
  let maxDailyTokens = 0;

  for (let i = 0; i < 30; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const date = toLocalDateKey(d.getTime());
    const dm = dayModelMap.get(date) || new Map();
    const segments = [];
    let dayTotal = 0;
    let otherTotal = 0;

    for (const [m, tok] of dm.entries()) {
      dayTotal += tok;
      if (!top5.includes(m)) otherTotal += tok;
    }

    for (const m of top5) {
      const tok = dm.get(m) || 0;
      if (tok > 0) {
        segments.push({ model: m, tokens: tok, color: colorMap.get(m) });
      }
    }
    if (otherTotal > 0) {
      segments.push({ model: 'Other', tokens: otherTotal, color: colorMap.get('Other') });
    }

    if (dayTotal > maxDailyTokens) maxDailyTokens = dayTotal;
    days.push({ date, total: dayTotal, segments });
  }

  return {
    days,
    maxDailyTokens,
    legend: seriesNames.map((name) => ({ model: name, color: colorMap.get(name) })),
  };
}

export function buildSessionsById(events, sessions) {
  const bySession = new Map();
  let totalPromptAll = 0;
  let totalCacheAll = 0;

  for (const ev of events || []) {
    totalPromptAll += ev.inputTokens + ev.cacheReadTokens;
    totalCacheAll += ev.cacheReadTokens;

    const sid = ev.sessionId || 'default';
    let s = bySession.get(sid);
    if (!s) {
      s = {
        sessionId: sid,
        lastTsMs: 0,
        model: 'Unknown',
        steps: 0,
        inputTokens: 0,
        cacheReadTokens: 0,
        outputTokens: 0,
        thinkingTokens: 0,
        responseTokens: 0,
        lastPromptTokens: 0,
        lastInputTokens: 0,
        lastCacheReadTokens: 0,
        lastOutputTokens: 0,
        lastThinkingTokens: 0,
        lastResponseTokens: 0,
      };
      bySession.set(sid, s);
    }
    s.steps += 1;
    s.inputTokens += ev.inputTokens;
    s.cacheReadTokens += ev.cacheReadTokens;
    s.outputTokens += ev.outputTokens;
    s.thinkingTokens += ev.thinkingTokens;
    s.responseTokens += ev.responseTokens;
    if (ev.tsMs >= s.lastTsMs) {
      s.lastTsMs = ev.tsMs;
      if (ev.model) s.model = normalizeModelDisplay(ev.model);
      s.lastPromptTokens = ev.inputTokens + ev.cacheReadTokens + ev.outputTokens;
      s.lastInputTokens = ev.inputTokens;
      s.lastCacheReadTokens = ev.cacheReadTokens;
      s.lastOutputTokens = ev.outputTokens;
      s.lastThinkingTokens = ev.thinkingTokens;
      s.lastResponseTokens = ev.responseTokens;
    }
  }

  const avgCacheHitRate = totalPromptAll > 0 ? totalCacheAll / totalPromptAll : 0;
  const out = {};

  for (const [sid, s] of bySession.entries()) {
    const sessionPrompt = s.inputTokens + s.cacheReadTokens;
    const cacheHitRate = sessionPrompt > 0 ? s.cacheReadTokens / sessionPrompt : 0;
    const lastPrompt = s.lastInputTokens + s.lastCacheReadTokens;
    const lastCacheHitRate = lastPrompt > 0 ? s.lastCacheReadTokens / lastPrompt : 0;
    const contextWindow = inferContextWindow(s.model);
    const contextTokens = s.lastPromptTokens;
    const contextPct = Math.min(100, Math.round((contextTokens / contextWindow) * 1000) / 10);

    out[sid] = {
      sessionId: s.sessionId,
      lastTsMs: s.lastTsMs,
      model: s.model,
      steps: s.steps,
      contextTokens,
      contextWindow,
      contextPct,
      inputTokens: s.inputTokens,
      cacheReadTokens: s.cacheReadTokens,
      outputTokens: s.outputTokens,
      thinkingTokens: s.thinkingTokens,
      responseTokens: s.responseTokens,
      lastInputTokens: s.lastInputTokens,
      lastCacheReadTokens: s.lastCacheReadTokens,
      lastOutputTokens: s.lastOutputTokens,
      lastThinkingTokens: s.lastThinkingTokens,
      lastResponseTokens: s.lastResponseTokens,
      cacheHitRate,
      lastCacheHitRate,
      avgCacheHitRate,
      cacheTier: classifyCacheTier(cacheHitRate),
      lastCacheTier: classifyCacheTier(lastCacheHitRate),
    };
  }

  return out;
}

export function buildLiveSession(events, sessions, precomputedById) {
  const byId = precomputedById || buildSessionsById(events, sessions);
  let latest = null;
  for (const rec of Object.values(byId)) {
    if (!latest || rec.lastTsMs > latest.lastTsMs) latest = rec;
  }

  if (!latest) {
    let totalPromptAll = 0;
    let totalCacheAll = 0;
    for (const ev of events || []) {
      totalPromptAll += ev.inputTokens + ev.cacheReadTokens;
      totalCacheAll += ev.cacheReadTokens;
    }
    const avgCacheHitRate = totalPromptAll > 0 ? totalCacheAll / totalPromptAll : 0;
    const s = [...(sessions || [])].sort((a, b) => b.lastTsMs - a.lastTsMs)[0];
    const model = normalizeModelDisplay(s?.model || 'Claude');
    const contextWindow = inferContextWindow(model);
    return {
      sessionId: s?.id || '',
      model,
      steps: s?.messageCount || 0,
      contextTokens: 0,
      contextWindow,
      contextPct: 0,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      thinkingTokens: 0,
      responseTokens: 0,
      lastInputTokens: 0,
      lastCacheReadTokens: 0,
      lastOutputTokens: 0,
      lastThinkingTokens: 0,
      lastResponseTokens: 0,
      cacheHitRate: 0,
      lastCacheHitRate: 0,
      avgCacheHitRate,
      cacheTier: classifyCacheTier(0),
      lastCacheTier: classifyCacheTier(0),
    };
  }

  return latest;
}

export const DEFAULT_QUOTA_5H_TOKENS = 10_000_000;
export const DEFAULT_QUOTA_7D_TOKENS = 100_000_000;

const FIVE_HOURS_MS = 5 * 3_600_000;
const SEVEN_DAYS_MS = 7 * 86_400_000;

/**
 * Match Claude Desktop's severity thresholds (normal < 75, warning >= 75, critical >= 90).
 */
export function classifyUsageSeverity(pct) {
  const v = Number(pct) || 0;
  if (v >= 90) return 'critical';
  if (v >= 75) return 'warning';
  return 'normal';
}

function resolveQuotaBudget(explicitVal, envKey, fallback) {
  const raw = explicitVal ?? (typeof process !== 'undefined' && process.env ? process.env[envKey] : undefined);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Compute rolling 5-hour and 7-day usage windows from normalized or raw token events.
 */
export function buildUsageLimits(events = [], nowMs = Date.now(), options = {}) {
  const now = normalizeTimestampMs(nowMs) || Date.now();
  const futureBound = now + 86_400_000;
  const start5h = now - FIVE_HOURS_MS;
  const start7d = now - SEVEN_DAYS_MS;

  const budget5h = resolveQuotaBudget(options.quota5hTokens, 'AG_QUOTA_5H_TOKENS', DEFAULT_QUOTA_5H_TOKENS);
  const budget7d = resolveQuotaBudget(options.quota7dTokens, 'AG_QUOTA_7D_TOKENS', DEFAULT_QUOTA_7D_TOKENS);

  let weighted5h = 0;
  let total5h = 0;
  let steps5h = 0;
  let oldest5hTs = Infinity;

  let weighted7d = 0;
  let total7d = 0;
  let steps7d = 0;
  let oldest7dTs = Infinity;

  const byModel7d = new Map();

  for (const ev of events || []) {
    const tsMs = normalizeTimestampMs(ev.tsMs ?? ev.ts ?? ev.created_at ?? ev.lastTs);
    if (tsMs <= 0 || tsMs > futureBound) continue;

    const inTok = Math.max(0, Number(ev.inputTokens ?? ev.input_tokens ?? ev.in) || 0);
    const cacheTok = Math.max(0, Number(ev.cacheReadTokens ?? ev.cache_read_tokens ?? ev.cr) || 0);
    const outTok = Math.max(0, Number(ev.outputTokens ?? ev.output_tokens ?? ev.out) || 0);
    const total = inTok + cacheTok + outTok;
    const weighted = inTok + outTok + Math.round(cacheTok * 0.1);

    if (tsMs >= start5h) {
      weighted5h += weighted;
      total5h += total;
      steps5h += 1;
      if (tsMs < oldest5hTs) oldest5hTs = tsMs;
    }

    if (tsMs >= start7d) {
      weighted7d += weighted;
      total7d += total;
      steps7d += 1;
      if (tsMs < oldest7dTs) oldest7dTs = tsMs;

      const modelName = normalizeModelDisplay(ev.model);
      let rec = byModel7d.get(modelName);
      if (!rec) {
        rec = {
          model: modelName,
          weightedTokens: 0,
          totalTokens: 0,
          steps: 0,
          oldestTsMs: Infinity,
        };
        byModel7d.set(modelName, rec);
      }
      rec.weightedTokens += weighted;
      rec.totalTokens += total;
      rec.steps += 1;
      if (tsMs < rec.oldestTsMs) rec.oldestTsMs = tsMs;
    }
  }

  const pct5h = Math.min(100, Math.max(0, (weighted5h / budget5h) * 100));
  const fiveHour = {
    weightedTokens: weighted5h,
    totalTokens: total5h,
    steps: steps5h,
    budgetTokens: budget5h,
    pct: pct5h,
    severity: classifyUsageSeverity(pct5h),
    resetsAtMs: oldest5hTs < Infinity ? oldest5hTs + FIVE_HOURS_MS : null,
  };

  const pct7d = Math.min(100, Math.max(0, (weighted7d / budget7d) * 100));
  const weeklyAll = {
    weightedTokens: weighted7d,
    totalTokens: total7d,
    steps: steps7d,
    budgetTokens: budget7d,
    pct: pct7d,
    severity: classifyUsageSeverity(pct7d),
    resetsAtMs: oldest7dTs < Infinity ? oldest7dTs + SEVEN_DAYS_MS : null,
  };

  const weeklyModels = [...byModel7d.values()]
    .sort((a, b) => b.weightedTokens - a.weightedTokens || b.totalTokens - a.totalTokens)
    .map((m) => {
      const mPct = Math.min(100, Math.max(0, (m.weightedTokens / budget7d) * 100));
      return {
        model: m.model,
        weightedTokens: m.weightedTokens,
        totalTokens: m.totalTokens,
        steps: m.steps,
        budgetTokens: budget7d,
        pct: mPct,
        severity: classifyUsageSeverity(mPct),
        resetsAtMs: m.oldestTsMs < Infinity ? m.oldestTsMs + SEVEN_DAYS_MS : null,
      };
    });

  const peakPct = Math.max(fiveHour.pct, weeklyAll.pct);
  const peakSeverity = classifyUsageSeverity(peakPct);

  return {
    planLabel: options.planLabel || 'Local',
    fiveHour,
    weeklyAll,
    weeklyModels,
    peakPct,
    peakSeverity,
  };
}

/**
 * Aggregate normalized token events and session records into dashboard payload.
 */
export function aggregateTokenAnalytics(rawEvents = [], rawSessions = [], options = {}) {
  const nowMs = normalizeTimestampMs(options.now) || Date.now();
  const events = (rawEvents || []).map((ev) => ({
    sessionId: String(ev.sessionId || ev.session_id || ev.convId || ''),
    tsMs: normalizeTimestampMs(ev.tsMs ?? ev.ts ?? ev.created_at ?? ev.lastTs),
    model: normalizeModelDisplay(ev.model),
    inputTokens: Math.max(0, Number(ev.inputTokens ?? ev.input_tokens ?? ev.in) || 0),
    cacheReadTokens: Math.max(0, Number(ev.cacheReadTokens ?? ev.cache_read_tokens ?? ev.cr) || 0),
    outputTokens: Math.max(0, Number(ev.outputTokens ?? ev.output_tokens ?? ev.out) || 0),
    thinkingTokens: Math.max(0, Number(ev.thinkingTokens ?? ev.thinking_tokens) || 0),
    responseTokens: Math.max(0, Number(ev.responseTokens ?? ev.response_tokens) || 0),
  }));

  const sessions = (rawSessions || []).map((s) => ({
    id: String(s.id || s.conversation_id || s.sessionId || ''),
    lastTsMs: normalizeTimestampMs(s.lastTsMs ?? s.lastTs ?? s.last_modified_time),
    model: normalizeModelDisplay(s.model),
    messageCount: Math.max(0, Number(s.messageCount ?? s.step_count ?? s.messages) || 0),
    totalTokens: Math.max(0, Number(s.totalTokens ?? s.total_tokens) || 0),
  }));

  const d7Start = new Date(nowMs);
  d7Start.setHours(0, 0, 0, 0);
  d7Start.setDate(d7Start.getDate() - 6);

  const d30Start = new Date(nowMs);
  d30Start.setHours(0, 0, 0, 0);
  d30Start.setDate(d30Start.getDate() - 29);

  const sessionsById = buildSessionsById(events, sessions);

  return {
    generatedAt: nowMs,
    periods: {
      all: summarizePeriod(events, sessions, 0, nowMs),
      '30d': summarizePeriod(events, sessions, d30Start.getTime(), nowMs),
      '7d': summarizePeriod(events, sessions, d7Start.getTime(), nowMs),
    },
    heatmap: buildHeatmap26Weeks(events, sessions, nowMs),
    dailyModels30d: buildDailyModels30d(events, nowMs),
    liveSession: buildLiveSession(events, sessions, sessionsById),
    sessionsById,
    usageLimits: buildUsageLimits(events, nowMs, options),
  };
}
