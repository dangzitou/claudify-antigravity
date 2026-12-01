import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  aggregateTokenAnalytics,
  buildUsageLimits,
  classifyUsageSeverity,
  computeBookEquivalence,
  DEFAULT_QUOTA_5H_TOKENS,
  DEFAULT_QUOTA_7D_TOKENS,
  formatCompactTokens,
  normalizeTimestampMs,
} from '../src/daemon/analytics.mjs';
import { loadAnalytics } from '../src/daemon/token-bridge.mjs';

test('normalizeTimestampMs handles Unix seconds, ms, and ISO strings', () => {
  assert.equal(normalizeTimestampMs(1795352496), 1795352496000);
  assert.equal(normalizeTimestampMs('1795352496'), 1795352496000);
  assert.equal(normalizeTimestampMs(1795352496123), 1795352496123);
  assert.equal(normalizeTimestampMs('2026-11-22T13:01:36Z'), Date.parse('2026-11-22T13:01:36Z'));
  assert.equal(normalizeTimestampMs(null), 0);
});

test('formatCompactTokens formats compact K/M/B units', () => {
  assert.equal(formatCompactTokens(420), '420');
  assert.equal(formatCompactTokens(42817), '42.8K');
  assert.equal(formatCompactTokens(1_500_000), '1.50M');
  assert.equal(formatCompactTokens(2_340_000_000), '2.34B');
});

test('aggregateTokenAnalytics computes periods, 26-week heatmap, peak hour, and models', () => {
  const now = new Date('2026-12-01T15:00:00Z').getTime();
  const dayMs = 86_400_000;
  const peakLocal = new Date(now);
  peakLocal.setHours(14, 15, 0, 0);

  const events = [
    {
      sessionId: 's1',
      ts: Math.floor(peakLocal.getTime() / 1000), // Unix seconds!
      model: 'claude-sonnet-4-5',
      inputTokens: 10_000,
      cacheReadTokens: 30_000,
      outputTokens: 2_817,
      thinkingTokens: 800,
      responseTokens: 2_017,
    },
    {
      sessionId: 's2',
      ts: now - 10 * dayMs,
      model: 'gemini-4-neon',
      inputTokens: 20_000,
      cacheReadTokens: 0,
      outputTokens: 5_000,
      thinkingTokens: 1_000,
      responseTokens: 4_000,
    },
    {
      sessionId: 's3',
      ts: now - 45 * dayMs,
      model: 'claude-opus-4-5',
      inputTokens: 50_000,
      cacheReadTokens: 10_000,
      outputTokens: 10_000,
      thinkingTokens: 3_000,
      responseTokens: 7_000,
    },
  ];

  const sessions = [
    { id: 's1', lastTs: Math.floor(peakLocal.getTime() / 1000), model: 'claude-sonnet-4-5', messageCount: 1, totalTokens: 42_817 },
    { id: 's2', lastTs: now - 10 * dayMs, model: 'gemini-4-neon', messageCount: 1, totalTokens: 25_000 },
    { id: 's3', lastTs: now - 45 * dayMs, model: 'claude-opus-4-5', messageCount: 1, totalTokens: 70_000 },
  ];

  const report = aggregateTokenAnalytics(events, sessions, { now });

  assert.equal(report.periods.all.sessions, 3);
  assert.equal(report.periods.all.messages, 3);
  assert.equal(report.periods.all.totalTokens, 137_817);
  assert.equal(report.periods.all.activeDays, 3);
  assert.equal(report.periods.all.topModel, 'claude-opus-4-5');

  assert.equal(report.periods['30d'].sessions, 2);
  assert.equal(report.periods['30d'].totalTokens, 67_817);

  assert.equal(report.periods['7d'].sessions, 1);
  assert.equal(report.periods['7d'].totalTokens, 42_817);
  assert.equal(report.periods['7d'].peakHour, 14);
  assert.equal(report.periods['7d'].peakHourLabel, '14:00');

  assert.equal(report.heatmap.length, 182);
  assert.equal(report.heatmap[0].row, 0); // Sunday start
  assert.equal(report.heatmap[report.heatmap.length - 1].col, 25);
  assert.equal(report.heatmap[report.heatmap.length - 1].row, 6);

  assert.equal(report.dailyModels30d.days.length, 30);
  const book = computeBookEquivalence(42_817, 'en');
  assert.equal(book.bookId, 'time-machine');
  assert.match(book.text, /1\.00.*Time Machine/);
});

test('dailyModels30d groups models beyond top 5 into Other', () => {
  const now = new Date('2026-12-01T12:00:00Z').getTime();
  const events = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((m, idx) => ({
    sessionId: 's',
    ts: now,
    model: m,
    inputTokens: (10 - idx) * 1000,
    cacheReadTokens: 0,
    outputTokens: 0,
  }));
  const report = aggregateTokenAnalytics(events, [], { now });
  const legendNames = report.dailyModels30d.legend.map((l) => l.model);
  assert.equal(legendNames.length, 6);
  assert.equal(legendNames[5], 'Other');
});

test('loadAnalytics reads custom SQLite DB read-only with Unix-second lastTs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ag-token-db-'));
  const dbPath = join(dir, 'tokens.sqlite');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, lastTs INTEGER, model TEXT, messageCount INTEGER, totalTokens INTEGER);
    `);
    const nowSec = Math.floor(Date.now() / 1000);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?)').run('sess-1', nowSec, 'claude-sonnet-4-5', 12, 85634);
    db.close();

    const snap = loadAnalytics({ dbPath });
    assert.equal(snap.periods.all.sessions, 1);
    assert.equal(snap.periods.all.totalTokens, 85634);
    assert.equal(snap.periods.all.peakHour, new Date(nowSec * 1000).getHours());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('usageLimits computes rolling 5h/7d windows, weighted tokens, resetsAtMs, and severity thresholds', () => {
  const now = new Date('2026-12-01T15:00:00Z').getTime();
  const hourMs = 3_600_000;
  const dayMs = 86_400_000;
  const tsWithin5h = now - 2 * hourMs;
  const ts3dAgo = now - 3 * dayMs;
  const ts10dAgo = now - 10 * dayMs;

  const events = [
    {
      sessionId: 's5h',
      ts: tsWithin5h,
      model: 'claude-sonnet-4-5',
      inputTokens: 4_000_000,
      cacheReadTokens: 10_000_000, // 0.1 weight => 1_000_000 => weighted = 6_000_000
      outputTokens: 1_000_000,
    },
    {
      sessionId: 's3d',
      ts: ts3dAgo,
      model: 'claude-opus-4-5',
      inputTokens: 10_000_000,
      cacheReadTokens: 0,
      outputTokens: 5_000_000, // weighted = 15_000_000
    },
    {
      sessionId: 's10d',
      ts: ts10dAgo,
      model: 'claude-opus-4-5',
      inputTokens: 50_000_000,
      cacheReadTokens: 0,
      outputTokens: 0, // outside 7d window
    },
  ];

  const report = aggregateTokenAnalytics(events, [], {
    now,
    quota5hTokens: DEFAULT_QUOTA_5H_TOKENS,
    quota7dTokens: DEFAULT_QUOTA_7D_TOKENS,
  });

  const ul = report.usageLimits;
  assert.ok(ul);
  assert.equal(ul.fiveHour.weightedTokens, 6_000_000);
  assert.equal(ul.fiveHour.pct, 60);
  assert.equal(ul.fiveHour.severity, 'normal');
  assert.equal(ul.fiveHour.resetsAtMs, tsWithin5h + 5 * hourMs);

  assert.equal(ul.weeklyAll.weightedTokens, 21_000_000);
  assert.equal(ul.weeklyAll.pct, 21);
  assert.equal(ul.weeklyAll.severity, 'normal');
  assert.equal(ul.weeklyAll.resetsAtMs, ts3dAgo + 7 * dayMs);

  assert.equal(ul.weeklyModels.length, 2);
  assert.equal(ul.weeklyModels[0].model, 'claude-opus-4-5');
  assert.equal(ul.weeklyModels[0].weightedTokens, 15_000_000);

  assert.equal(classifyUsageSeverity(74.9), 'normal');
  assert.equal(classifyUsageSeverity(75), 'warning');
  assert.equal(classifyUsageSeverity(89.9), 'warning');
  assert.equal(classifyUsageSeverity(90), 'critical');

  const empty = buildUsageLimits([], now);
  assert.equal(empty.fiveHour.pct, 0);
  assert.equal(empty.fiveHour.resetsAtMs, null);
  assert.equal(empty.weeklyAll.pct, 0);
  assert.equal(empty.weeklyAll.resetsAtMs, null);
});

test('liveSession tracks latest-step context breakdown separately from cumulative session totals', () => {
  const now = new Date('2026-12-01T15:00:00Z').getTime();
  const events = [
    {
      sessionId: 's-multi',
      ts: now - 60_000,
      model: 'gemini-4-hydrogen-high',
      inputTokens: 10_000,
      cacheReadTokens: 80_000,
      outputTokens: 2_000,
      thinkingTokens: 500,
      responseTokens: 1_500,
    },
    {
      sessionId: 's-multi',
      ts: now - 10_000,
      model: 'gemini-4-hydrogen-high',
      inputTokens: 12_000,
      cacheReadTokens: 100_000,
      outputTokens: 3_000,
      thinkingTokens: 1_000,
      responseTokens: 2_000,
    },
  ];
  const report = aggregateTokenAnalytics(events, [], { now });
  const ls = report.liveSession;
  assert.equal(ls.inputTokens, 22_000);
  assert.equal(ls.cacheReadTokens, 180_000);
  assert.equal(ls.lastInputTokens, 12_000);
  assert.equal(ls.lastCacheReadTokens, 100_000);
  assert.equal(ls.lastOutputTokens, 3_000);
  assert.equal(ls.lastThinkingTokens, 1_000);
  assert.equal(ls.lastResponseTokens, 2_000);
  assert.equal(
    ls.lastInputTokens + ls.lastCacheReadTokens + ls.lastThinkingTokens + ls.lastResponseTokens,
    ls.contextTokens,
  );
});

test('sessionsById isolates per-conversation context and computes lastCacheHitRate vs session cacheHitRate', () => {
  const now = new Date('2026-12-01T15:00:00Z').getTime();
  const events = [
    {
      sessionId: 'conv-a',
      ts: now - 120_000,
      model: 'gemini-4-neon-high',
      inputTokens: 100_000,
      cacheReadTokens: 0,
      outputTokens: 2_000,
    },
    {
      sessionId: 'conv-a',
      ts: now - 60_000,
      model: 'gemini-4-neon-high',
      inputTokens: 10_000,
      cacheReadTokens: 90_000,
      outputTokens: 1_000,
    },
    {
      sessionId: 'conv-b',
      ts: now - 10_000,
      model: 'gemini-4-hydrogen-high',
      inputTokens: 5_000,
      cacheReadTokens: 45_000,
      outputTokens: 500,
    },
  ];
  const report = aggregateTokenAnalytics(events, [], { now });
  const a = report.sessionsById['conv-a'];
  const b = report.sessionsById['conv-b'];
  assert.ok(a && b);
  assert.equal(a.contextTokens, 101_000);
  assert.equal(a.contextPct, 10.1);
  assert.equal(a.lastCacheHitRate, 0.9);
  assert.equal(a.cacheHitRate, 90_000 / 200_000);
  assert.equal(b.contextTokens, 50_500);
  assert.equal(b.contextPct, 5.1);
  assert.equal(report.liveSession.sessionId, 'conv-b');
});
