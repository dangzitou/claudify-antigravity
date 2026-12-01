import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { aggregateTokenAnalytics, normalizeTimestampMs } from './analytics.mjs';

/**
 * Minimal read-only protobuf wire decoder for Antigravity SQLite step metadata blobs.
 * Extracts step timestamp (field 1 -> { f1: unixSec }) and token usage (field 9).
 */
function decodeVarint(buf, state) {
  let result = 0n;
  let shift = 0n;
  while (state.pos < buf.length) {
    const b = buf[state.pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7n;
  }
  return result;
}

function parseWireFields(buf) {
  const fields = [];
  const state = { pos: 0 };
  while (state.pos < buf.length) {
    const key = decodeVarint(buf, state);
    const fn = Number(key >> 3n);
    const wt = Number(key & 7n);
    if (wt === 0) {
      fields.push({ f: fn, t: 'v', v: Number(decodeVarint(buf, state)) });
    } else if (wt === 1) {
      state.pos += 8;
    } else if (wt === 5) {
      state.pos += 4;
    } else if (wt === 2) {
      const len = Number(decodeVarint(buf, state));
      const slice = buf.subarray(state.pos, state.pos + len);
      state.pos += len;
      fields.push({ f: fn, t: 'b', b: slice });
    } else {
      break;
    }
  }
  return fields;
}

function extractStepUsageFromBlob(blob) {
  if (!blob || blob.length === 0) return null;
  const buf = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
  const top = parseWireFields(buf);

  let tsSec = 0;
  const f1 = top.find((x) => x.f === 1 && x.t === 'b');
  if (f1) {
    const tsSub = parseWireFields(f1.b);
    const secField = tsSub.find((x) => x.f === 1 && x.t === 'v');
    if (secField) tsSec = secField.v;
  }

  const f9List = top.filter((x) => x.f === 9 && x.t === 'b');
  if (f9List.length === 0) return null;

  const usages = [];
  for (const item of f9List) {
    const sub = parseWireFields(item.b);
    const getV = (num) => {
      const hit = sub.find((x) => x.f === num && x.t === 'v');
      return hit ? hit.v : 0;
    };
    const modelId = getV(1);
    const inputTokens = getV(2);
    const outputTokens = getV(3);
    const cacheReadTokens = getV(5);
    const thinkingTokens = getV(9);
    const responseTokens = getV(10);
    if (inputTokens + cacheReadTokens + outputTokens > 0) {
      usages.push({
        modelId,
        inputTokens,
        cacheReadTokens,
        outputTokens,
        thinkingTokens,
        responseTokens,
      });
    }
  }

  if (usages.length === 0) return null;
  return { tsMs: normalizeTimestampMs(tsSec), usages };
}

function buildModelNameMapFromTranscript(transcriptPath) {
  const map = new Map();
  if (!existsSync(transcriptPath)) return map;
  try {
    const lines = readFileSync(transcriptPath, 'utf8').split('\n');
    const stepModels = new Map();
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && Number.isFinite(Number(obj.step_index)) && obj.model) {
          stepModels.set(Number(obj.step_index), String(obj.model));
        }
      } catch {
        // Ignore truncated trailing line while Antigravity is streaming
      }
    }
    return stepModels;
  } catch {
    return map;
  }
}

function openReadOnlySqlite(dbPath) {
  try {
    return new DatabaseSync(dbPath, { readOnly: true });
  } catch {
    try {
      const normalized = dbPath.replace(/\\/g, '/');
      const uri = normalized.startsWith('/') ? `file:${normalized}?mode=ro&immutable=1` : `file:/${normalized}?mode=ro&immutable=1`;
      return new DatabaseSync(uri, { readOnly: true });
    } catch {
      return null;
    }
  }
}

function readCustomFlatDb(dbPath) {
  const db = openReadOnlySqlite(dbPath);
  if (!db) return null;
  try {
    const tables = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name),
    );
    if (!tables.has('sessions') && !tables.has('usage_events') && !tables.has('messages')) {
      return null;
    }

    const sessions = [];
    const events = [];

    if (tables.has('sessions')) {
      const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
      const rows = db.prepare('SELECT * FROM sessions').all();
      for (const r of rows) {
        const rawTs = r.lastTs ?? r.last_ts ?? r.last_modified_time ?? r.updated_at ?? r.created_at ?? 0;
        sessions.push({
          id: String(r.id ?? r.session_id ?? r.conversation_id ?? ''),
          lastTs: rawTs,
          model: r.model ?? r.primary_model ?? 'Unknown',
          messageCount: Number(r.messageCount ?? r.message_count ?? r.messages ?? 0) || 0,
          totalTokens: Number(r.totalTokens ?? r.total_tokens ?? 0) || 0,
        });
        if (!tables.has('usage_events') && !tables.has('messages') && cols.has('totalTokens')) {
          events.push({
            sessionId: String(r.id ?? r.session_id ?? ''),
            ts: rawTs,
            model: r.model ?? 'Unknown',
            inputTokens: Number(r.inputTokens ?? r.input_tokens ?? r.totalTokens ?? 0) || 0,
            cacheReadTokens: Number(r.cacheReadTokens ?? r.cache_read_tokens ?? 0) || 0,
            outputTokens: Number(r.outputTokens ?? r.output_tokens ?? 0) || 0,
            thinkingTokens: Number(r.thinkingTokens ?? r.thinking_tokens ?? 0) || 0,
            responseTokens: Number(r.responseTokens ?? r.response_tokens ?? 0) || 0,
          });
        }
      }
    }

    const evTable = tables.has('usage_events') ? 'usage_events' : tables.has('messages') ? 'messages' : '';
    if (evTable) {
      const rows = db.prepare(`SELECT * FROM ${evTable}`).all();
      for (const r of rows) {
        events.push({
          sessionId: String(r.sessionId ?? r.session_id ?? r.convId ?? ''),
          ts: r.ts ?? r.lastTs ?? r.created_at ?? r.timestamp ?? 0,
          model: r.model ?? 'Unknown',
          inputTokens: Number(r.inputTokens ?? r.input_tokens ?? r.in ?? 0) || 0,
          cacheReadTokens: Number(r.cacheReadTokens ?? r.cache_read_tokens ?? r.cr ?? 0) || 0,
          outputTokens: Number(r.outputTokens ?? r.output_tokens ?? r.out ?? 0) || 0,
          thinkingTokens: Number(r.thinkingTokens ?? r.thinking_tokens ?? 0) || 0,
          responseTokens: Number(r.responseTokens ?? r.response_tokens ?? 0) || 0,
        });
      }
    }

    return { events, sessions, source: dbPath };
  } finally {
    db.close();
  }
}

/**
 * Read Antigravity Desktop SQLite conversation DBs + transcript metadata in strict read-only mode.
 */
export function readAntigravityTokenData(options = {}) {
  const dbOverride = options.dbPath || process.env.AG_TOKEN_DB || '';
  if (dbOverride && existsSync(dbOverride)) {
    const custom = readCustomFlatDb(dbOverride);
    if (custom) return custom;
  }

  const agDir = options.antigravityDir || join(homedir(), '.gemini', 'antigravity');
  const convDir = join(agDir, 'conversations');
  const brainDir = join(agDir, 'brain');
  const summaryDbPath = join(agDir, 'conversation_summaries.db');

  const sessions = [];
  const events = [];
  const modelIdNames = new Map();

  if (existsSync(summaryDbPath)) {
    const sdb = openReadOnlySqlite(summaryDbPath);
    if (sdb) {
      try {
        const rows = sdb
          .prepare('SELECT conversation_id, step_count, last_modified_time FROM conversation_summaries')
          .all();
        for (const r of rows) {
          sessions.push({
            id: r.conversation_id,
            lastTs: r.last_modified_time,
            model: 'Unknown',
            messageCount: r.step_count,
            totalTokens: 0,
          });
        }
      } catch {
        // Ignore schema drift gracefully
      } finally {
        sdb.close();
      }
    }
  }

  if (existsSync(convDir)) {
    let files = [];
    try {
      files = readdirSync(convDir).filter((f) => f.endsWith('.db')).sort();
    } catch {
      files = [];
    }

    for (const file of files) {
      const convId = basename(file, '.db');
      const fullDbPath = join(convDir, file);
      const transcriptPath = join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
      const stepModelMap = buildModelNameMapFromTranscript(transcriptPath);

      const cdb = openReadOnlySqlite(fullDbPath);
      if (!cdb) continue;
      try {
        const rows = cdb
          .prepare('SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL')
          .all();
        let convLastTs = 0;
        let convSteps = 0;
        let convTokens = 0;
        let convModel = 'Unknown';

        for (const row of rows) {
          const parsed = extractStepUsageFromBlob(row.metadata);
          if (!parsed) continue;
          const stepIdx = Number(row.idx);
          const transcriptModel = stepModelMap.get(stepIdx) || '';
          for (const u of parsed.usages) {
            if (transcriptModel && u.modelId) {
              modelIdNames.set(u.modelId, transcriptModel);
            }
            const resolvedModel = transcriptModel || modelIdNames.get(u.modelId) || (u.modelId ? `model-${u.modelId}` : 'Unknown');
            convModel = resolvedModel;
            convSteps += 1;
            convTokens += u.inputTokens + u.cacheReadTokens + u.outputTokens;
            if (parsed.tsMs > convLastTs) convLastTs = parsed.tsMs;
            events.push({
              sessionId: convId,
              tsMs: parsed.tsMs,
              model: resolvedModel,
              inputTokens: u.inputTokens,
              cacheReadTokens: u.cacheReadTokens,
              outputTokens: u.outputTokens,
              thinkingTokens: u.thinkingTokens,
              responseTokens: u.responseTokens,
            });
          }
        }

        const existingSession = sessions.find((s) => s.id === convId);
        if (existingSession) {
          if (convLastTs > 0) existingSession.lastTs = convLastTs;
          if (convModel !== 'Unknown') existingSession.model = convModel;
          if (convSteps > 0) existingSession.messageCount = convSteps;
          existingSession.totalTokens = convTokens;
        } else if (convSteps > 0) {
          sessions.push({
            id: convId,
            lastTs: convLastTs,
            model: convModel,
            messageCount: convSteps,
            totalTokens: convTokens,
          });
        }
      } catch {
        // Ignore single unreadable DB without blocking others
      } finally {
        cdb.close();
      }
    }
  }

  return { events, sessions, source: agDir };
}

export function loadAnalytics(options = {}) {
  const { events, sessions, source } = readAntigravityTokenData(options);
  const analytics = aggregateTokenAnalytics(events, sessions, { now: options.now });
  return {
    ...analytics,
    source,
    eventCount: events.length,
    sessionCount: sessions.length,
  };
}

export function createTokenBridge(options = {}) {
  let cached = null;
  let lastLoadedAt = 0;
  const minIntervalMs = options.cacheMs ?? 2000;

  return {
    getSnapshot(force = false) {
      const now = Date.now();
      if (!force && cached && now - lastLoadedAt < minIntervalMs) {
        return cached;
      }
      cached = loadAnalytics(options);
      lastLoadedAt = now;
      return cached;
    },
  };
}
