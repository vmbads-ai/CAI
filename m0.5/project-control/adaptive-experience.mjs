#!/usr/bin/env node
/**
 * WS675 Adaptive Experience Core (pure, minimal, bounded).
 * WS676: + bounded JSONL experience store (versioned, line-integrity,
 *        dedup) + operational-history adapters + deriveAdaptivePlan.
 *
 * One tiny shared learning loop for ALL of CAI — not a new engine or
 * router. It reuses the vocabulary and invariants already proven in
 * the repo:
 *  - operation-recovery.mjs: COMPLETED only with evidence sha256, else
 *    UNKNOWN; never replay, never invent a success.
 *  - result-schema / coordinator: DONE_VERIFIED requires evidence.
 *
 * Data stays with the CALLER: an in-memory array, the JSONL store below,
 * or the stores CAI already writes (decision-records.jsonl,
 * backlog-progress.json, autonomous-report.json) via the adapters. This
 * module only: records a normalized experience, evaluates its evidence
 * quality, retrieves relevant past experience, summarizes bounded
 * aggregates, derives a bounded per-taskType preference PROPOSAL
 * (updatePolicy), and persists/loads through one small bounded store.
 *
 * Cost: O(n) over a hard-bounded list (default 500 entries, FIFO prune).
 * Store: one JSONL file, default cap 2000 lines (hard 20000), per-line
 * sha256 integrity, dedup by evidence (same work recorded twice is one
 * line). No spawn, no model/provider call, no authorization: experience
 * may INFORM a later proposal or a bounded parameter hint, it can never
 * grant dispatch.
 *
 * Experience shape (input): { taskType, modelRef?, capabilities?,
 *   outcome, evidenceSha256?, at? (ISO), source?, metrics? }
 * Outcome vocabulary (input): DONE_VERIFIED | COMPLETED | FAILED |
 *   UNKNOWN | BLOCKED — mapped with the operation-recovery rule:
 *   a success claim WITHOUT a valid evidence sha256 is not VERIFIED.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
export const ADAPTIVE_EXPERIENCE_SCHEMA = 'cai-adaptive-experience-v1';
export const EXPERIENCE_LIMIT_DEFAULT = 500;
export const EXPERIENCE_LIMIT_HARD = 5000;

const SHA256_RE = /^[a-f0-9]{64}$/;
const SUCCESS_OUTCOMES = new Set(['DONE_VERIFIED', 'COMPLETED']);
const KNOWN_OUTCOMES = new Set(['DONE_VERIFIED', 'COMPLETED', 'FAILED', 'UNKNOWN', 'BLOCKED']);
const HALF_LIFE_MS = 30 * 86400000; // evidence freshness, mirrors registry stale_after_days=30

function validSha(v) { return typeof v === 'string' && SHA256_RE.test(v.trim().toLowerCase()); }
// Bounded numeric/boolean metrics a caller may attach for later adaptive
// hints. Unknown keys are dropped; values are clamped — metrics can never
// smuggle unbounded payloads into the store.
function cleanMetrics(m) {
  if (!m || typeof m !== 'object') return null;
  const out = {};
  if (Number.isFinite(Number(m.estimateTokens))) out.estimateTokens = Math.min(Math.max(Math.trunc(Number(m.estimateTokens)), 0), 10_000_000);
  if (Number.isFinite(Number(m.repairsUsed))) out.repairsUsed = Math.min(Math.max(Math.trunc(Number(m.repairsUsed)), 0), 100);
  if (typeof m.split === 'boolean') out.split = m.split;
  return Object.keys(out).length ? out : null;
}
function cleanList(v) {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 64)))].slice(0, 32);
}

/**
 * Classify one experience by outcome + evidence quality.
 * VERIFIED  : success outcome AND valid evidence sha256.
 * REPORTED  : success outcome without provable evidence (claim only).
 * UNVERIFIED: failure/unknown/blocked/invalid — never counts as success.
 */
export function evaluateExperience(exp = {}) {
  const reasons = [];
  const outcome = typeof exp.outcome === 'string' ? exp.outcome.trim().toUpperCase() : null;
  if (!outcome || !KNOWN_OUTCOMES.has(outcome)) reasons.push('UNKNOWN_OUTCOME');
  const hasEvidence = validSha(exp.evidenceSha256 ?? exp.evidence?.sha256);
  if (SUCCESS_OUTCOMES.has(outcome) && !hasEvidence) reasons.push('SUCCESS_WITHOUT_EVIDENCE');
  if (!SUCCESS_OUTCOMES.has(outcome) && hasEvidence) reasons.push('EVIDENCE_ON_NON_SUCCESS');
  const quality = !reasons.includes('UNKNOWN_OUTCOME') && SUCCESS_OUTCOMES.has(outcome) && hasEvidence
    ? 'VERIFIED'
    : (SUCCESS_OUTCOMES.has(outcome) && !reasons.includes('UNKNOWN_OUTCOME') ? 'REPORTED' : 'UNVERIFIED');
  return {
    quality,
    success: quality !== 'UNVERIFIED',
    verified: quality === 'VERIFIED',
    hasEvidence,
    outcome: outcome ?? null,
    reasons,
  };
}

function normalizeExperience(exp = {}, atFallback = null) {
  const evaluation = evaluateExperience(exp);
  if (evaluation.reasons.includes('UNKNOWN_OUTCOME')) return { ok: false, reason: 'UNKNOWN_OUTCOME', evaluation };
  const taskType = typeof exp.taskType === 'string' && exp.taskType.trim() ? exp.taskType.trim().toUpperCase().slice(0, 64) : null;
  if (!taskType) return { ok: false, reason: 'TASK_TYPE_REQUIRED', evaluation };
  const atRaw = typeof exp.at === 'string' && exp.at.trim() ? exp.at.trim() : atFallback;
  const atMs = atRaw ? Date.parse(atRaw) : NaN;
  const record = {
    schema: ADAPTIVE_EXPERIENCE_SCHEMA,
    taskType,
    modelRef: typeof exp.modelRef === 'string' && exp.modelRef.trim() ? exp.modelRef.trim().slice(0, 128) : null,
    capabilities: cleanList(exp.capabilities),
    outcome: evaluation.outcome,
    quality: evaluation.quality,
    evidenceSha256: evaluation.hasEvidence ? String(exp.evidenceSha256 ?? exp.evidence?.sha256).trim().toLowerCase() : null,
    at: Number.isFinite(atMs) ? new Date(atMs).toISOString() : null,
    source: typeof exp.source === 'string' && exp.source.trim() ? exp.source.trim().slice(0, 64) : null,
    metrics: cleanMetrics(exp.metrics),
  };
  return { ok: true, record, evaluation };
}

/** Append one experience; the list is FIFO-pruned to a hard bound. Never mutates input. */
export function recordExperience(entries = [], exp = {}, { limit = EXPERIENCE_LIMIT_DEFAULT, nowIso = null } = {}) {
  const cap = Number.isInteger(limit) && limit > 0 ? Math.min(limit, EXPERIENCE_LIMIT_HARD) : EXPERIENCE_LIMIT_DEFAULT;
  const norm = normalizeExperience(exp, nowIso);
  if (!norm.ok) return { ok: false, reason: norm.reason, entries: Array.isArray(entries) ? entries : [], record: null, evaluation: norm.evaluation };
  const prior = (Array.isArray(entries) ? entries : []).filter((e) => e && typeof e === 'object');
  const next = [...prior, norm.record].slice(-cap);
  return { ok: true, reason: null, entries: next, record: norm.record, evaluation: norm.evaluation };
}

function recencyFactor(entry, nowMs) {
  if (!Number.isFinite(nowMs)) return 1;
  const at = entry.at ? Date.parse(entry.at) : NaN;
  if (!Number.isFinite(at)) return 0.5; // undated: neutral-discounted, never boosted
  const age = Math.max(0, nowMs - at);
  return Math.pow(0.5, age / HALF_LIFE_MS);
}

/**
 * Retrieve the most relevant past experience.
 * Relevance = same taskType (when queried) + capability overlap +
 * evidence quality + recency decay. UNVERIFIED entries are excluded:
 * failed/unproven work must not teach "this works".
 */
export function getExperience(entries = [], { taskType = null, modelRef = null, capabilities = [], limit = 5, nowIso = null } = {}) {
  const want = cleanList(capabilities);
  const nowMs = nowIso ? Date.parse(nowIso) : NaN;
  const ranked = [];
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || e.quality === 'UNVERIFIED') continue;
    if (taskType && e.taskType !== String(taskType).toUpperCase()) continue;
    const overlap = want.length ? e.capabilities?.filter((c) => want.includes(c)).length ?? 0 : 0;
    const qualityWeight = e.quality === 'VERIFIED' ? 2 : 1;
    const modelBonus = modelRef && e.modelRef === modelRef ? 1 : 0;
    const score = Number(((qualityWeight + overlap + modelBonus) * recencyFactor(e, nowMs)).toFixed(4));
    ranked.push({ ...e, score });
  }
  ranked.sort((a, b) => b.score - a.score || String(b.at ?? '').localeCompare(String(a.at ?? '')));
  const capN = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 50) : 5;
  return ranked.slice(0, capN);
}

/**
 * Derive a bounded, per-taskType model preference proposal from experience.
 *
 * Merge-friendly by design: only taskTypes with qualifying evidence appear;
 * the caller MERGES the result into its own policy and decides what to adopt.
 *
 * Guards (all hard-bounded):
 *  - minRuns (default 3, cap 50): a model becomes "preferred" for a taskType
 *    only with at least minRuns VERIFIED runs — small samples never become
 *    policy (guards against over-reading 1/1 reliability).
 *  - maxModelsPerTask (default 3, cap 10): preferred list is capped, so the
 *    policy can never grow with the log.
 *  - REPORTED-only models are never preferred (claim without evidence).
 *  - O(n log n) at most, pure, deterministic (stable tie-break by modelRef).
 *
 * Authorization: proposal-only, NOT_GRANTED. Adopting the proposal is a
 * caller/owner decision; dispatch still requires the existing gate.
 */
export function updatePolicy(entries = [], currentPolicy = {}, { minRuns = 3, maxModelsPerTask = 3 } = {}) {
  const floor = Number.isInteger(minRuns) && minRuns > 0 ? Math.min(minRuns, 50) : 3;
  const cap = Number.isInteger(maxModelsPerTask) && maxModelsPerTask > 0 ? Math.min(maxModelsPerTask, 10) : 3;
  const agg = new Map(); // `${taskType}\u0000${modelRef}` -> counters
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || typeof e.taskType !== 'string' || typeof e.modelRef !== 'string' || !e.modelRef) continue;
    const key = `${e.taskType}\u0000${e.modelRef}`;
    const row = agg.get(key) ?? { taskType: e.taskType, modelRef: e.modelRef, runs: 0, verified: 0, reported: 0, latestAt: null };
    row.runs += 1;
    if (e.quality === 'VERIFIED') row.verified += 1;
    else if (e.quality === 'REPORTED') row.reported += 1;
    const at = e.at ? Date.parse(e.at) : NaN;
    if (Number.isFinite(at) && (!row.latestAt || at > row.latestAt)) row.latestAt = at;
    agg.set(key, row);
  }
  const byTask = new Map();
  for (const row of agg.values()) {
    if (row.verified < floor) continue; // small samples never become policy
    const list = byTask.get(row.taskType) ?? [];
    list.push(row);
    byTask.set(row.taskType, list);
  }
  const policy = {};
  const details = {};
  for (const [taskType, rows] of byTask) {
    rows.sort((a, b) => b.verified - a.verified || b.reported - a.reported || (b.latestAt ?? 0) - (a.latestAt ?? 0) || a.modelRef.localeCompare(b.modelRef));
    const top = rows.slice(0, cap);
    policy[taskType] = { preferred: top.map((r) => r.modelRef) };
    details[taskType] = top.map((r) => ({ modelRef: r.modelRef, runs: r.runs, verified: r.verified, reported: r.reported }));
  }
  const prior = currentPolicy && typeof currentPolicy === 'object' ? currentPolicy : {};
  // Merge semantics: a taskType absent from the proposal keeps the caller's
  // existing entry, so "changed" only looks at taskTypes we do propose.
  const changed = Object.keys(policy).some((k) => JSON.stringify(policy[k]) !== JSON.stringify(prior[k] ?? null));
  return {
    schema: ADAPTIVE_EXPERIENCE_SCHEMA,
    changed,
    policy,
    details,
    guards: { minRuns: floor, maxModelsPerTask: cap },
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'proposed preference only; adopting it is a caller/owner decision and dispatch still requires the existing authorization gate' },
  };
}

/** Bounded aggregate view: per taskType and per modelRef verified/reported/unverified counts. */
export function summarizeExperience(entries = []) {
  const byTaskType = new Map();
  const byModel = new Map();
  let total = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || typeof e.taskType !== 'string') continue;
    total += 1;
    const bump = (map, key) => {
      const row = map.get(key) ?? { runs: 0, verified: 0, reported: 0, unverified: 0 };
      row.runs += 1;
      if (e.quality === 'VERIFIED') row.verified += 1;
      else if (e.quality === 'REPORTED') row.reported += 1;
      else row.unverified += 1;
      map.set(key, row);
    };
    bump(byTaskType, e.taskType);
    if (e.modelRef) bump(byModel, e.modelRef);
  }
  const finish = (map) => Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => [k, {
    ...r,
    reliability: r.runs > 0 ? Number((r.verified / r.runs).toFixed(3)) : 0,
  }]));
  return {
    schema: ADAPTIVE_EXPERIENCE_SCHEMA,
    total,
    byTaskType: finish(byTaskType),
    byModel: finish(byModel),
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'experience informs proposals only; dispatch still requires the existing authorization gate' },
  };
}

/* ------------------------------------------------------------------ *
 * WS676 persistent store (one small bounded JSONL file, no database)  *
 * ------------------------------------------------------------------ */
export const EXPERIENCE_STORE_SCHEMA = 'cai-experience-store-v1';
export const EXPERIENCE_STORE_VERSION = 1;
export const EXPERIENCE_STORE_FILE_DEFAULT = 'experience-log.jsonl';
export const EXPERIENCE_STORE_LINES_DEFAULT = 2000;
export const EXPERIENCE_STORE_LINES_HARD = 20000;
export const EXPERIENCE_STORE_MAX_BYTES = 32 * 1024 * 1024; // refuse to read/append beyond this
export const EXPERIENCE_STORE_LOCK_TIMEOUT_MS = 2000;
const EXPERIENCE_STORE_LOCK_STALE_MS = 30000;

const canonicalJson = (v) => JSON.stringify(v, (_k, val) => (val && typeof val === 'object' && !Array.isArray(val)
  ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, val[k]]))
  : val));
const lineSha = (record) => crypto.createHash('sha256').update(canonicalJson(record)).digest('hex');
// Dedup key: identical evidence (sha) is the same work; evidence-less
// records dedup on their identity + timestamp (a retry at another time
// is a distinct event, still bounded by the store cap).
const dedupeKey = (r) => r.evidenceSha256 || `${r.taskType}|${r.modelRef || ''}|${r.outcome}|${r.quality}|${r.at || ''}`;
const storeCap = (v) => (Number.isInteger(v) && v > 0 ? Math.min(v, EXPERIENCE_STORE_LINES_HARD) : EXPERIENCE_STORE_LINES_DEFAULT);

function resolveStoreFile(file) {
  if (typeof file !== 'string' || !file.trim()) return null;
  return path.resolve(file.trim());
}

function sleepSync(ms) {
  if (ms > 0 && typeof Atomics !== 'undefined' && typeof Atomics.wait === 'function') {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  }
}

// Cross-process advisory lock for writers only. Readers never lock: they see
// either the old file or an atomically renamed replacement. A lock older
// than the stale bound is presumed abandoned by a crashed writer and broken.
function acquireStoreLock(abs, lockTimeoutMs = EXPERIENCE_STORE_LOCK_TIMEOUT_MS) {
  const lockDir = `${abs}.lock`;
  const timeout = Number.isInteger(lockTimeoutMs) && lockTimeoutMs >= 0
    ? Math.min(lockTimeoutMs, 10000) : EXPERIENCE_STORE_LOCK_TIMEOUT_MS;
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      fs.mkdirSync(lockDir, { recursive: false, mode: 0o700 });
      return { ok: true, lockDir, release: () => { try { fs.rmSync(lockDir, { recursive: true, force: true }); } catch { /* best effort */ } } };
    } catch (e) {
      if (e?.code !== 'EEXIST') return { ok: false, reason: 'STORE_IO_ERROR', error: String(e?.message || e).slice(0, 200), lockDir };
      try {
        const st = fs.statSync(lockDir);
        if (Date.now() - st.mtimeMs > EXPERIENCE_STORE_LOCK_STALE_MS) {
          fs.rmSync(lockDir, { recursive: true, force: true });
          continue;
        }
      } catch { /* lock vanished between attempts: retry immediately */ }
      if (Date.now() >= deadline) return { ok: false, reason: 'STORE_LOCK_TIMEOUT', lockDir };
      sleepSync(Math.min(10, Math.max(1, deadline - Date.now())));
    }
  }
}

function fsyncDirBestEffort(dir) {
  let fd = null;
  try { fd = fs.openSync(dir, 'r'); fs.fsyncSync(fd); } catch { /* durability is best-effort on exotic filesystems */ }
  finally { if (fd !== null) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
}

function appendTextDurable(abs, text) {
  const fd = fs.openSync(abs, 'a', 0o600);
  try {
    let off = 0;
    while (off < text.length) off += fs.writeSync(fd, text, off, text.length - off);
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

function rewriteLinesDurable(abs, lines) {
  const tmp = `${abs}.tmp-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  try {
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      const text = lines.length ? `${lines.join('\n')}\n` : '';
      let off = 0;
      while (off < text.length) off += fs.writeSync(fd, text, off, text.length - off);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, abs);
    fsyncDirBestEffort(path.dirname(abs));
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

// A stored line is trusted only when schema, version, record shape and the
// per-line integrity sha ALL agree. normalizeExperience is the canonical
// record shape: any drift (tampered quality, smuggled fields, over-long
// values) makes the line corrupt, never "mostly valid".
function parseStoreLine(line) {
  let parsed;
  try { parsed = JSON.parse(line); } catch { return { ok: false, reason: 'BAD_JSON' }; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'BAD_JSON' };
  if (parsed.schema !== EXPERIENCE_STORE_SCHEMA) return { ok: false, reason: 'SCHEMA_MISMATCH' };
  if (parsed.version !== EXPERIENCE_STORE_VERSION) return { ok: false, reason: 'VERSION_MISMATCH' };
  if (!parsed.record || typeof parsed.record !== 'object' || Array.isArray(parsed.record)) return { ok: false, reason: 'RECORD_INVALID' };
  if (!validSha(parsed.line_sha256) || lineSha(parsed.record) !== parsed.line_sha256) return { ok: false, reason: 'INTEGRITY_MISMATCH' };
  const norm = normalizeExperience(parsed.record);
  if (!norm.ok || canonicalJson(norm.record) !== canonicalJson(parsed.record)) return { ok: false, reason: 'RECORD_INVALID' };
  return { ok: true, record: parsed.record, parsed };
}

function readStoreLines(file) {
  if (!fs.existsSync(file)) return { ok: true, exists: false, lines: [], bytes: 0, endsWithNewline: true };
  const st = fs.statSync(file);
  if (!st.isFile()) return { ok: false, reason: 'STORE_NOT_A_FILE', exists: true, lines: [], bytes: st.size };
  if (st.size > EXPERIENCE_STORE_MAX_BYTES) return { ok: false, reason: 'STORE_TOO_LARGE', exists: true, lines: [], bytes: st.size };
  const text = fs.readFileSync(file, 'utf8');
  return { ok: true, exists: true, lines: text.split('\n').filter(Boolean), bytes: st.size, endsWithNewline: text.length === 0 || text.endsWith('\n') };
}

/**
 * Append normalized experiences to the shared store.
 * Fail-closed on store corruption of format we cannot extend; dedups
 * identical work; prunes oldest-first beyond the cap (atomic rewrite).
 * Returns counts — never throws for per-record problems.
 */
export function appendExperiences(file, exps = [], { limit = EXPERIENCE_STORE_LINES_DEFAULT, nowIso = null, source = null, lockTimeoutMs = EXPERIENCE_STORE_LOCK_TIMEOUT_MS } = {}) {
  const abs = resolveStoreFile(file);
  if (!abs) return { ok: false, reason: 'STORE_PATH_REQUIRED' };
  const cap = storeCap(limit);
  let lock = null;
  try {
    fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
    lock = acquireStoreLock(abs, lockTimeoutMs);
    if (!lock.ok) return { ok: false, reason: lock.reason, error: lock.error || null, file: abs };
    const existing = readStoreLines(abs);
    if (!existing.ok) return { ok: false, reason: existing.reason, file: abs, bytes: existing.bytes || 0 };
    const seen = new Set();
    const kept = [];
    let validExisting = 0;
    let corruptExisting = 0;
    let duplicateExisting = 0;
    const corruptReasons = {};
    for (const line of existing.lines) {
      const parsed = parseStoreLine(line);
      if (parsed.ok) {
        validExisting += 1;
        const key = dedupeKey(parsed.record);
        if (seen.has(key)) duplicateExisting += 1;
        else seen.add(key);
      } else {
        corruptExisting += 1;
        corruptReasons[parsed.reason] = (corruptReasons[parsed.reason] || 0) + 1;
      }
      // Every pre-existing line is preserved verbatim (valid or not):
      // appending never silently destroys history; repair is explicit.
      kept.push(line);
    }
    let appended = 0;
    let duplicates = 0;
    let skipped = 0;
    const newLines = [];
    for (const exp of Array.isArray(exps) ? exps : []) {
      const norm = normalizeExperience({ ...exp, source: exp.source || source }, nowIso);
      if (!norm.ok) { skipped += 1; continue; }
      const key = dedupeKey(norm.record);
      if (seen.has(key)) { duplicates += 1; continue; }
      seen.add(key);
      const line = { schema: EXPERIENCE_STORE_SCHEMA, version: EXPERIENCE_STORE_VERSION, record: norm.record, line_sha256: lineSha(norm.record) };
      newLines.push(`${JSON.stringify(line)}\n`);
      appended += 1;
    }
    let pruned = 0;
    let finalLineCount = kept.length;
    if (newLines.length) {
      const all = [...kept, ...newLines.map((l) => l.trimEnd())];
      const finalLines = all.length > cap ? all.slice(all.length - cap) : all;
      pruned = all.length - finalLines.length;
      const finalBytes = finalLines.length ? Buffer.byteLength(`${finalLines.join('\n')}\n`) : 0;
      if (finalBytes > EXPERIENCE_STORE_MAX_BYTES) {
        return { ok: false, reason: 'STORE_TOO_LARGE', file: abs, appended: 0, duplicates, skipped, pruned: 0, lines: kept.length, bytes: existing.bytes || 0, corrupt: corruptExisting, corruptReasons, validExisting, duplicateExisting };
      }
      if (finalLines.length === kept.length && pruned === 0) {
        // Fast path: append-only. A missing trailing newline (crash mid-write
        // or hand-edited tail) is separated first so the partial line stays
        // exactly one quarantined line instead of swallowing the new record.
        const separator = existing.exists && existing.bytes > 0 && !existing.endsWithNewline ? '\n' : '';
        appendTextDurable(abs, `${separator}${newLines.join('')}`);
      } else {
        rewriteLinesDurable(abs, finalLines);
      }
      finalLineCount = finalLines.length;
    }
    const bytes = fs.existsSync(abs) ? fs.statSync(abs).size : 0;
    return { ok: true, file: abs, appended, duplicates, skipped, pruned, lines: finalLineCount, bytes, corrupt: corruptExisting, corruptReasons, validExisting, duplicateExisting };
  } catch (e) {
    return { ok: false, reason: 'STORE_IO_ERROR', error: String(e?.message || e).slice(0, 200), file: abs };
  } finally {
    lock?.release?.();
  }
}

/**
 * Load experiences from the shared store. Lines whose integrity sha does
 * not verify are quarantined (fail-closed: never trusted, always reported).
 */
export function loadExperiences(file, { limit = EXPERIENCE_STORE_LINES_DEFAULT } = {}) {
  const abs = resolveStoreFile(file);
  if (!abs) return { ok: false, reason: 'STORE_PATH_REQUIRED', entries: [], corrupt: 0, corruptReasons: {}, valid: 0, duplicates: 0 };
  const cap = storeCap(limit);
  try {
    const existing = readStoreLines(abs);
    if (!existing.ok) return { ok: false, reason: existing.reason, file: abs, entries: [], corrupt: 0, corruptReasons: {}, valid: 0, duplicates: 0, bytes: existing.bytes || 0 };
    const entries = [];
    const seen = new Set();
    let corrupt = 0;
    let duplicates = 0;
    const corruptReasons = {};
    for (const line of existing.lines) {
      const parsed = parseStoreLine(line);
      if (!parsed.ok) {
        corrupt += 1;
        corruptReasons[parsed.reason] = (corruptReasons[parsed.reason] || 0) + 1;
        continue;
      }
      // Identical evidence is one experience however it reached the file:
      // externally duplicated lines never double-count toward policy.
      const key = dedupeKey(parsed.record);
      if (seen.has(key)) { duplicates += 1; continue; }
      seen.add(key);
      entries.push(parsed.record);
    }
    return { ok: true, file: abs, entries: entries.slice(-cap), lines: existing.lines.length, corrupt, corruptReasons, valid: entries.length, duplicates, bytes: existing.bytes, missing: !existing.exists };
  } catch (e) {
    return { ok: false, reason: 'STORE_IO_ERROR', error: String(e?.message || e).slice(0, 200), file: abs, entries: [], corrupt: 0, corruptReasons: {}, valid: 0, duplicates: 0 };
  }
}

/**
 * Read-only operational health of the shared store. Never writes, never
 * trusts a corrupt line. Status: EMPTY (no file / no lines) | READY
 * (valid lines only, within bounds) | DEGRADED (usable valid data exists
 * but corruption, duplicates or an over-cap file were found) | BLOCKED
 * (cannot be read safely: too large, not a file, I/O error).
 */
export function inspectExperienceStore(file, { limit = EXPERIENCE_STORE_LINES_DEFAULT } = {}) {
  const abs = resolveStoreFile(file);
  if (!abs) return { ok: false, status: 'BLOCKED', reason: 'STORE_PATH_REQUIRED', file: null, exists: false, bytes: 0, lines: 0, valid: 0, corrupt: 0, corruptReasons: {}, duplicates: 0, cap: storeCap(limit), maxBytes: EXPERIENCE_STORE_MAX_BYTES };
  const cap = storeCap(limit);
  try {
    const existing = readStoreLines(abs);
    if (!existing.ok) return { ok: false, status: 'BLOCKED', reason: existing.reason, file: abs, exists: existing.exists, bytes: existing.bytes || 0, lines: 0, valid: 0, corrupt: 0, corruptReasons: {}, duplicates: 0, cap, maxBytes: EXPERIENCE_STORE_MAX_BYTES };
    const seen = new Set();
    let valid = 0;
    let corrupt = 0;
    let duplicates = 0;
    const corruptReasons = {};
    let oldestAt = null;
    let newestAt = null;
    let verified = 0;
    for (const line of existing.lines) {
      const parsed = parseStoreLine(line);
      if (!parsed.ok) {
        corrupt += 1;
        corruptReasons[parsed.reason] = (corruptReasons[parsed.reason] || 0) + 1;
        continue;
      }
      valid += 1;
      if (parsed.record.quality === 'VERIFIED') verified += 1;
      const key = dedupeKey(parsed.record);
      if (seen.has(key)) duplicates += 1;
      else {
        seen.add(key);
        if (parsed.record.at) {
          if (!oldestAt || parsed.record.at < oldestAt) oldestAt = parsed.record.at;
          if (!newestAt || parsed.record.at > newestAt) newestAt = parsed.record.at;
        }
      }
    }
    const overCap = existing.lines.length > cap;
    const status = !existing.exists || existing.lines.length === 0 ? 'EMPTY'
      : (corrupt > 0 || duplicates > 0 || overCap) ? 'DEGRADED' : 'READY';
    return {
      ok: status !== 'BLOCKED', status, reason: null, file: abs, exists: existing.exists,
      bytes: existing.bytes, lines: existing.lines.length, valid, verified, corrupt, corruptReasons,
      duplicates, cap, maxBytes: EXPERIENCE_STORE_MAX_BYTES, overCap, oldestAt, newestAt,
      endsWithNewline: existing.endsWithNewline,
    };
  } catch (e) {
    return { ok: false, status: 'BLOCKED', reason: 'STORE_IO_ERROR', error: String(e?.message || e).slice(0, 200), file: abs, exists: false, bytes: 0, lines: 0, valid: 0, corrupt: 0, corruptReasons: {}, duplicates: 0, cap, maxBytes: EXPERIENCE_STORE_MAX_BYTES };
  }
}

/**
 * Explicit, opt-in store repair: keep every valid unique line (original
 * order), drop corrupt/duplicate lines, prune to the cap, rewrite
 * atomically. Valid data is never lost. Dry-run (default) writes nothing.
 * Appending never calls this implicitly.
 */
export function repairExperienceStore(file, { limit = EXPERIENCE_STORE_LINES_DEFAULT, dryRun = true, lockTimeoutMs = EXPERIENCE_STORE_LOCK_TIMEOUT_MS } = {}) {
  const abs = resolveStoreFile(file);
  if (!abs) return { ok: false, reason: 'STORE_PATH_REQUIRED', dryRun: dryRun !== false };
  const cap = storeCap(limit);
  const apply = dryRun === false;
  let lock = null;
  try {
    const existing = readStoreLines(abs);
    if (!existing.ok) return { ok: false, reason: existing.reason, file: abs, dryRun: !apply, bytes: existing.bytes || 0 };
    if (!existing.exists) return { ok: true, file: abs, dryRun: !apply, repaired: false, unchanged: true, kept: 0, removedCorrupt: 0, removedDuplicates: 0, pruned: 0, corruptReasons: {} };
    if (apply) {
      lock = acquireStoreLock(abs, lockTimeoutMs);
      if (!lock.ok) return { ok: false, reason: lock.reason, error: lock.error || null, file: abs, dryRun: false };
    }
    // Re-read under the lock when applying, so repair cannot race a writer.
    const current = apply ? readStoreLines(abs) : existing;
    if (!current.ok) return { ok: false, reason: current.reason, file: abs, dryRun: !apply, bytes: current.bytes || 0 };
    const seen = new Set();
    const keptLines = [];
    let removedCorrupt = 0;
    let removedDuplicates = 0;
    const corruptReasons = {};
    for (const line of current.lines) {
      const parsed = parseStoreLine(line);
      if (!parsed.ok) {
        removedCorrupt += 1;
        corruptReasons[parsed.reason] = (corruptReasons[parsed.reason] || 0) + 1;
        continue;
      }
      const key = dedupeKey(parsed.record);
      if (seen.has(key)) { removedDuplicates += 1; continue; }
      seen.add(key);
      keptLines.push(line);
    }
    const finalLines = keptLines.length > cap ? keptLines.slice(keptLines.length - cap) : keptLines;
    const pruned = keptLines.length - finalLines.length;
    const changed = removedCorrupt > 0 || removedDuplicates > 0 || pruned > 0 || !current.endsWithNewline;
    if (apply && changed) rewriteLinesDurable(abs, finalLines);
    return {
      ok: true, file: abs, dryRun: !apply, repaired: apply && changed, unchanged: !changed,
      kept: finalLines.length, removedCorrupt, removedDuplicates, pruned, corruptReasons,
      bytes: apply && changed ? (fs.existsSync(abs) ? fs.statSync(abs).size : 0) : current.bytes,
    };
  } catch (e) {
    return { ok: false, reason: 'STORE_IO_ERROR', error: String(e?.message || e).slice(0, 200), file: abs, dryRun: !apply };
  } finally {
    lock?.release?.();
  }
}

/**
 * Rollout-readiness assessment over inspectExperienceStore. Pure report:
 * enabling experience in production stays an Owner decision (this never
 * grants anything and disables nothing by itself).
 */
export function assessExperienceReadiness(file, { limit = EXPERIENCE_STORE_LINES_DEFAULT } = {}) {
  const health = inspectExperienceStore(file, { limit });
  const checks = {
    readable: health.status !== 'BLOCKED',
    integrity: health.corrupt === 0,
    withinByteLimit: health.bytes <= health.maxBytes,
    withinLineCap: !health.overCap,
    noDuplicateLines: health.duplicates === 0,
    hasValidEntries: health.valid > 0,
    hasVerifiedEntries: health.verified > 0,
  };
  const operationallyReady = checks.readable && checks.integrity && checks.withinByteLimit && checks.withinLineCap && checks.noDuplicateLines;
  return {
    schema: EXPERIENCE_STORE_SCHEMA,
    version: EXPERIENCE_STORE_VERSION,
    file: health.file,
    status: health.status,
    operationallyReady,
    evidenceReady: checks.hasVerifiedEntries,
    checks,
    health,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'readiness assessment only; enabling adaptive experience in production remains an Owner rollout decision' },
  };
}

/* ---------------- WS678 controlled-rollout modes + health gates ---------------- *
 * Three modes, default OFF (production stays OFF until the Owner rolls out):
 *   OFF      — no read, no write (byte-identical legacy behaviour)
 *   RECORD   — append outcomes only; preference/hints stay proposal-only
 *              (Phase A)
 *   ADAPTIVE — RECORD + bounded hints/preference proposals (Phase B/C)
 * Callers select a mode by passing `mode` inside their existing opts object.
 * Legacy opts without `mode` keep their WS675–677 semantics exactly, so every
 * existing caller/test is unaffected. Health gating is explicit and bounded:
 * signum/blocked stores disable adaptive proposals; degraded stores allow
 * record-only and suppress hints. Nothing here grants dispatch. */

export const EXPERIENCE_MODES = Object.freeze(['OFF', 'RECORD', 'ADAPTIVE']);

function normalizeExperienceMode(value) {
  if (typeof value !== 'string') return null;
  const upper = value.trim().toUpperCase();
  return EXPERIENCE_MODES.includes(upper) ? upper : null;
}

function resolveStorePath(store, defaultStoreDir = null) {
  if (typeof store === 'string' && store.trim()) return path.resolve(store.trim());
  if (typeof defaultStoreDir === 'string' && defaultStoreDir.trim()) {
    return path.resolve(defaultStoreDir.trim(), EXPERIENCE_STORE_FILE_DEFAULT);
  }
  return null;
}

/**
 * Resolve a caller's experience opts into a rollout mode without a config
 * framework. `opts` is the caller's existing object (experienceOpts /
 * supervisor opts). Returns null when opts is absent (legacy: off). Unknown
 * modes fail closed to OFF. `defaultStoreDir` + `store` support one shared
 * store path for every component during rollout.
 */
export function resolveExperienceMode(opts, { defaultStoreDir = null } = {}) {
  if (!opts || typeof opts !== 'object') return null;
  const mode = normalizeExperienceMode(opts.mode);
  if (mode) {
    const store = resolveStorePath(opts.store, defaultStoreDir);
    return {
      mode,
      store,
      limit: opts.limit,
      readEnabled: mode !== 'OFF',
      writeEnabled: mode !== 'OFF',
      hintsEnabled: mode === 'ADAPTIVE',
      preferenceEnabled: mode === 'ADAPTIVE',
      authorization: { granted: false, decision: 'NOT_GRANTED' },
    };
  }
  // A declared but invalid mode fails CLOSED to OFF (never silently legacy):
  // a typo must not re-enable read/write the caller did not ask for.
  if (opts.mode !== undefined && opts.mode !== null) {
    const store = resolveStorePath(opts.store, defaultStoreDir);
    return {
      mode: 'OFF', store, limit: opts.limit, invalidMode: String(opts.mode).slice(0, 40),
      readEnabled: false, writeEnabled: false, hintsEnabled: false, preferenceEnabled: false,
      authorization: { granted: false, decision: 'NOT_GRANTED' },
    };
  }
  // Legacy path: no mode declared — preserve WS675–677 behaviour exactly.
  const hasStore = typeof opts.store === 'string' && opts.store.trim();
  const hasSupervisorStore = typeof opts.experienceStore === 'string' && opts.experienceStore.trim();
  if (!hasStore && !hasSupervisorStore) return null;
  const store = resolveStorePath(opts.store || opts.experienceStore, defaultStoreDir);
  return {
    mode: 'LEGACY',
    store,
    limit: opts.limit ?? opts.experienceLimit,
    readEnabled: true,
    writeEnabled: true,
    hintsEnabled: opts.adaptive === true,
    preferenceEnabled: true,
    authorization: { granted: false, decision: 'NOT_GRANTED' },
  };
}

/**
 * Health gate for adaptive proposals. Pure decision over an
 * inspectExperienceStore result: BLOCKED/oversized ⇒ no read, no write, no
 * hints; DEGRADED ⇒ record-only (hints/preference suppressed, valid data
 * still appended); READY/EMPTY ⇒ full mode applies. Always proposal-only.
 */
export function evaluateExperienceGate(modeInfo, health) {
  const authorization = { granted: false, decision: 'NOT_GRANTED' };
  if (!modeInfo) return { mode: 'OFF', allowed: false, reason: 'NO_OPTS', read: false, write: false, hints: false, preference: false, authorization };
  const { mode, readEnabled, writeEnabled, hintsEnabled, preferenceEnabled } = modeInfo;
  if (mode === 'OFF') return { mode, allowed: false, reason: 'MODE_OFF', read: false, write: false, hints: false, preference: false, authorization };
  const status = health && typeof health === 'object' ? health.status : null;
  // LEGACY (no mode declared): never restrict a WS675–677 caller. The store's
  // own fail-closed load/append already handles corrupt/oversized data, and
  // hints keep following the caller's own `adaptive` flag. This is what keeps
  // every pre-WS678 caller and test byte-identical.
  if (mode === 'LEGACY') {
    return {
      mode, allowed: true, reason: status === 'DEGRADED' ? 'LEGACY_DEGRADED' : 'LEGACY_FULL',
      read: true, write: true, hints: hintsEnabled, preference: true, authorization,
    };
  }
  if (status === 'BLOCKED' || health?.reason === 'STORE_TOO_LARGE') {
    return { mode, allowed: false, reason: 'STORE_BLOCKED', read: false, write: false, hints: false, preference: false, authorization };
  }
  if (status === 'DEGRADED') {
    return { mode, allowed: true, reason: 'DEGRADED_RECORD_ONLY', read: readEnabled, write: writeEnabled, hints: false, preference: false, authorization };
  }
  return {
    mode, allowed: true, reason: 'HEALTH_OK',
    read: readEnabled, write: writeEnabled, hints: hintsEnabled, preference: preferenceEnabled, authorization,
  };
}

/** One-call snapshot for callers: mode + gate + health (+readiness when cheap). */
export function experienceRolloutSnapshot(opts, { defaultStoreDir = null } = {}) {
  const modeInfo = resolveExperienceMode(opts, { defaultStoreDir });
  if (!modeInfo) return { mode: 'OFF', gate: evaluateExperienceGate(null, null), health: null, readiness: null };
  if (!modeInfo.store) return { mode: modeInfo.mode, gate: { ...evaluateExperienceGate(modeInfo, null), allowed: false, reason: 'STORE_PATH_REQUIRED' }, health: null, readiness: null };
  const health = inspectExperienceStore(modeInfo.store, { limit: modeInfo.limit });
  const gate = evaluateExperienceGate(modeInfo, health);
  return {
    mode: modeInfo.mode, store: modeInfo.store, limit: modeInfo.limit,
    gate, health,
    readiness: assessExperienceReadiness(modeInfo.store, { limit: modeInfo.limit }),
  };
}

/* ---------------- operational-history adapters (reuse, no new store) ---------------- */

/** autonomous-report.json / cycle report -> experience input (evidence = diff sha). */
export function experienceFromCycleReport(report = {}, { taskType = 'CODING', modelRef = null, source = 'autonomous-report' } = {}) {
  const rawOutcome = String(report?.status || report?.outcome || report?.verify?.outcome || '').trim().toUpperCase();
  const verifiedClaim = rawOutcome === 'DONE_VERIFIED';
  const evidenceCandidates = [
    report?.diff_sha256,
    report?.final_diff_sha256,
    report?.evidenceSha256,
    report?.evidence?.sha256,
    ...(Array.isArray(report?.task?.evidence) ? report.task.evidence.map((e) => e?.sha256) : []),
    ...(Array.isArray(report?.evidence) ? report.evidence.map((e) => e?.sha256) : []),
  ];
  const evidenceSha256 = verifiedClaim ? (evidenceCandidates.find((v) => validSha(v)) || null) : null;
  // A DONE_VERIFIED claim without any evidence sha stays a REPORTED claim
  // (COMPLETED), never a failure and never VERIFIED. Denied/unknown worker
  // outcomes stay UNKNOWN.
  const outcome = verifiedClaim ? (evidenceSha256 ? 'DONE_VERIFIED' : 'COMPLETED')
    : rawOutcome === 'COMPLETED' || rawOutcome === 'FAILED' || rawOutcome === 'BLOCKED' ? rawOutcome
    : 'UNKNOWN';
  return {
    taskType,
    modelRef: modelRef || report?.selected_model || report?.selectedModel || null,
    outcome,
    evidenceSha256,
    at: report?.at || report?.finished_at || report?.generated_at || null,
    source,
  };
}

/** decision-records.jsonl line -> experience input (line sha is the evidence). */
export function experienceFromDecisionRecord(rec = {}, { taskType = 'CODING', source = 'decision-records.jsonl' } = {}) {
  return {
    taskType,
    modelRef: rec.chosen_ref || null,
    outcome: 'COMPLETED',
    evidenceSha256: rec.line_sha256 || null,
    at: rec.at || null,
    source,
  };
}

/** supervisor backlog-progress.json -> experience inputs (evidence strings are not shas => REPORTED/UNVERIFIED). */
export function experiencesFromBacklogProgress(progress = {}, { taskType = 'BACKLOG', source = 'backlog-progress' } = {}) {
  const items = progress?.items && typeof progress.items === 'object' ? progress.items : {};
  const out = [];
  for (const [id, item] of Object.entries(items)) {
    const status = String(item?.status || '').toUpperCase();
    const ok = item?.last_result?.ok === true;
    let outcome = 'UNKNOWN';
    if (status === 'COMPLETED' && ok) outcome = 'COMPLETED';
    else if (status === 'COMPLETED') outcome = 'FAILED';
    else if (status === 'FAILED' || status === 'BLOCKED') outcome = status;
    out.push({
      taskType,
      modelRef: null,
      outcome,
      evidenceSha256: null, // backlog evidence are report refs, not shas: never claimed as VERIFIED
      at: item?.finished_at || item?.started_at || null,
      source,
      metrics: null,
      ...(id ? { source: `${source}:${String(id).slice(0, 48)}` } : {}),
    });
  }
  return out;
}

/**
 * One-call hydration of the shared store from existing operational
 * history. Idempotent: dedup makes a second run a no-op ("no update
 * when the data carries nothing new"). No new store is created.
 */
export function hydrateExperienceStore(file, sources = [], opts = {}) {
  const exps = [];
  for (const s of Array.isArray(sources) ? sources : []) {
    if (s?.type === 'cycleReport') exps.push(experienceFromCycleReport(s.report, s));
    else if (s?.type === 'cycleReports') for (const r of s.reports || []) exps.push(experienceFromCycleReport(r, s));
    else if (s?.type === 'decisionRecords') for (const l of s.lines || []) exps.push(experienceFromDecisionRecord(l, s));
    else if (s?.type === 'backlogProgress') exps.push(...experiencesFromBacklogProgress(s.progress, s));
    else if (s?.type === 'raw') exps.push(...(s.exps || []));
  }
  return appendExperiences(file, exps, opts);
}

/* ---------------- WS676 adaptive execution (bounded, deterministic, rollback-able) ---------------- */

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

/**
 * Derive bounded, deterministic, evidence-backed execution hints.
 *
 * Every hint requires at least `minRuns` VERIFIED runs that carry the
 * metric; otherwise the hint is null and the caller keeps its default.
 * Hints are CLAMPED to the caller's own bounds (never inflate the
 * context budget, never exceed the repair allowance) — they can only
 * choose within the existing policy envelope. Proposal-only:
 * authorization stays NOT_GRANTED; adopting is the caller's decision
 * and is recorded (experience.applied) so it can be rolled back.
 */
export function deriveAdaptivePlan(entries = [], {
  taskType = null, capabilities = [], servingContext = 0, estimateTokens = 0,
  maxRepairs = 1, minRuns = 3, nowIso = null, maxServingContext = null,
} = {}) {
  const floor = Number.isInteger(minRuns) && minRuns > 0 ? Math.min(minRuns, 50) : 3;
  const tt = taskType ? String(taskType).toUpperCase() : null;
  const pool = (Array.isArray(entries) ? entries : []).filter((e) => e && typeof e === 'object'
    && e.quality === 'VERIFIED' && (!tt || e.taskType === tt) && e.metrics && typeof e.metrics === 'object');
  const basisOf = (xs) => ({
    runs: xs.length,
    evidence: [...new Set(xs.map((e) => e.evidenceSha256).filter(Boolean))].slice(0, 3),
  });
  const withMetric = (k) => pool.filter((e) => e.metrics && e.metrics[k] !== undefined);

  // Context estimate: median of past VERIFIED estimates, clamped to [1KiB, servingContext] — never inflates.
  // WS679: callers may additionally pass maxServingContext (measured per-model
  // ceiling from local-resource-policy); the hint then never exceeds it.
  // Absent => historical behaviour (clamp to servingContext only).
  let servingContextHint = null;
  const ceiling = Number.isFinite(servingContext) && servingContext > 0
    ? (Number.isFinite(maxServingContext) && maxServingContext > 0 ? Math.min(servingContext, maxServingContext) : servingContext)
    : 0;
  const est = withMetric('estimateTokens').map((e) => e.metrics.estimateTokens);
  if (est.length >= floor && ceiling > 0) {
    servingContextHint = Math.min(Math.max(median(est), 1024), ceiling);
  }
  // Repair budget: majority of past VERIFIED repairsUsed, clamped to [0, maxRepairs] — never weakens the gate.
  let repairBudgetHint = null;
  const rep = withMetric('repairsUsed').map((e) => e.metrics.repairsUsed);
  if (rep.length >= floor) {
    const counts = new Map();
    for (const r of rep) counts.set(r, (counts.get(r) || 0) + 1);
    const best = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
    repairBudgetHint = Math.min(Math.max(best[0], 0), Number.isInteger(maxRepairs) && maxRepairs >= 0 ? maxRepairs : 1);
  }
  // Decomposition split: majority of past VERIFIED runs that recorded the flag (tie => no split, conservative).
  let splitHint = null;
  const sp = withMetric('split').map((e) => e.metrics.split);
  if (sp.length >= floor) {
    const yes = sp.filter(Boolean).length;
    splitHint = yes * 2 > sp.length ? true : (yes * 2 < sp.length ? false : null);
  }
  // Model preference: the bounded updatePolicy proposal for this taskType.
  const proposal = updatePolicy(entries, {}, { minRuns: floor });
  const modelPreference = tt && proposal.policy[tt] ? proposal.policy[tt].preferred[0] : null;

  const changed = servingContextHint !== null || repairBudgetHint !== null || splitHint !== null || modelPreference !== null;
  return {
    schema: ADAPTIVE_EXPERIENCE_SCHEMA,
    changed,
    hints: {
      servingContextHint,
      repairBudgetHint,
      splitHint,
      modelPreference,
    },
    basis: {
      servingContext: basisOf(withMetric('estimateTokens')),
      repairs: basisOf(withMetric('repairsUsed')),
      split: basisOf(withMetric('split')),
      model: modelPreference ? { runs: proposal.details[tt][0].runs, verified: proposal.details[tt][0].verified } : null,
    },
    guards: { minRuns: floor, maxModelsPerTask: proposal.guards.maxModelsPerTask, servingContextClamp: [1024, ceiling], repairClamp: [0, Number.isInteger(maxRepairs) && maxRepairs >= 0 ? maxRepairs : 1] },
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'bounded execution hints only; verification, acceptance criteria and the authorization gate are unchanged and adopting is caller-controlled (recorded for rollback)' },
  };
}

/* ------------------------------------------------------------------ *
 * WS797 controlled self-improvement gate (EXTEND, no new module).
 * A proposal may learn ONLY from VERIFIED experience of its taskType:
 * REPORTED/UNVERIFIED and infra outcomes (quota/network, WS788
 * outcome_class) never teach. Promotion needs measured before/after
 * benefit, a separate branch, passing regression tests, a rollback
 * note and an approval_ref; without approval it stops at
 * READY_FOR_PROMOTION_APPROVAL. Self-grant fields fail closed and
 * owner-gated touches (Protected Trio/Governance/secret/paid/D2/
 * release/force-push) route to OWNER, never auto-promotable.
 * grants_authorization is always false: merging stays with the
 * existing PR/CI gate.
 * ------------------------------------------------------------------ */
export const IMPROVEMENT_MIN_VERIFIED_DEFAULT = 3;
const IMPROVEMENT_OWNER_TOUCHES = new Set(['protected_trio', 'governance', 'secret', 'privacy', 'paid', 'd2_transport', 'release', 'force_push', 'production', 'money', 'legal', 'otp', 'irreversible']);
const IMPROVEMENT_METRICS = ['tokens', 'duration_ms', 'operations', 'retries', 'owner_interventions'];
function metricPair(baseline, after) {
  const deltas = {};
  let improved = 0; let regressed = 0;
  for (const k of IMPROVEMENT_METRICS) {
    const b = Number(baseline?.[k]); const a = Number(after?.[k]);
    if (!Number.isFinite(b) || !Number.isFinite(a) || b < 0 || a < 0) continue;
    const pct = b > 0 ? Number((((a - b) / b) * 100).toFixed(1)) : (a > 0 ? 100 : 0);
    deltas[k] = { baseline: b, after: a, delta_pct: pct };
    if (a < b) improved += 1;
    if (pct > 10) regressed += 1; // >10% worse on any axis blocks promotion
  }
  return { deltas, improved, regressed, measured: Object.keys(deltas).length };
}
export function evaluateImprovementProposal(entries = [], proposal = {}, { minVerified = IMPROVEMENT_MIN_VERIFIED_DEFAULT } = {}) {
  const reasons = [];
  const floor = Number.isInteger(minVerified) && minVerified > 0 ? Math.min(minVerified, 50) : IMPROVEMENT_MIN_VERIFIED_DEFAULT;
  for (const f of ['approved', 'grants_authorization', 'auto_promote', 'promote', 'route', 'allow']) {
    if (proposal[f] !== undefined) reasons.push(`SELF_GRANT_FIELD:${f}`);
  }
  const taskType = typeof proposal.task_type === 'string' && proposal.task_type.trim() ? proposal.task_type.trim().toUpperCase().slice(0, 64) : null;
  if (!taskType) reasons.push('TASK_TYPE_REQUIRED');
  const branch = typeof proposal.branch === 'string' ? proposal.branch.trim() : '';
  if (!branch || branch === 'master' || branch === 'main' || !/^[A-Za-z0-9._/-]+$/.test(branch)) reasons.push('SEPARATE_BRANCH_REQUIRED');
  const touches = Array.isArray(proposal.touches) ? proposal.touches.map((v) => String(v).toLowerCase()) : [];
  if (proposal.touches !== undefined && !Array.isArray(proposal.touches)) reasons.push('BAD_TOUCHES');
  const ownerTouches = touches.filter((t) => IMPROVEMENT_OWNER_TOUCHES.has(t));
  const rollback = typeof proposal.rollback === 'string' && proposal.rollback.trim() ? proposal.rollback.trim().slice(0, 200) : null;
  if (!rollback) reasons.push('ROLLBACK_REQUIRED');
  const reg = proposal.regression_tests && typeof proposal.regression_tests === 'object' ? proposal.regression_tests : null;
  const regPassed = Number(reg?.passed); const regFailed = Number(reg?.failed);
  if (!reg || !Number.isInteger(regPassed) || regPassed <= 0 || !Number.isInteger(regFailed) || regFailed !== 0) reasons.push('REGRESSION_TESTS_NOT_GREEN');
  // Learn only from VERIFIED outcomes of this taskType; infra/unknown/
  // blocked (quota/network) and REPORTED claims are excluded, counted.
  let verified = 0; let excludedInfra = 0; let excludedUnverified = 0;
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object' || !taskType || e.taskType !== taskType) continue;
    const oc = typeof e.outcome_class === 'string' ? e.outcome_class.toLowerCase() : null;
    if (oc === 'infra' || oc === 'unknown' || oc === 'blocked') { excludedInfra += 1; continue; }
    if (e.quality === 'VERIFIED' && validSha(e.evidenceSha256)) verified += 1;
    else excludedUnverified += 1;
  }
  if (verified < floor) reasons.push('INSUFFICIENT_VERIFIED_SAMPLES');
  const m = metricPair(proposal.baseline, proposal.after);
  if (m.measured === 0) reasons.push('BEFORE_AFTER_METRICS_REQUIRED');
  else if (m.improved === 0) reasons.push('NO_MEASURED_BENEFIT');
  else if (m.regressed > 0) reasons.push('METRIC_REGRESSION_OVER_10PCT');
  const approvalRef = typeof proposal.promotion_approval_ref === 'string' && proposal.promotion_approval_ref.trim()
    ? proposal.promotion_approval_ref.trim().slice(0, 128) : null;
  let status;
  if (reasons.some((r) => r.startsWith('SELF_GRANT_FIELD'))) status = 'BLOCKED';
  else if (ownerTouches.length > 0) status = 'OWNER';
  else if (reasons.length > 0) status = 'DEFER';
  else if (!approvalRef) status = 'READY_FOR_PROMOTION_APPROVAL';
  else status = 'PROMOTABLE';
  return {
    schema: ADAPTIVE_EXPERIENCE_SCHEMA,
    ok: status === 'PROMOTABLE' || status === 'READY_FOR_PROMOTION_APPROVAL',
    status, reasons,
    task_type: taskType, branch: branch || null,
    learn_from: 'VERIFIED_ONLY',
    verified_samples: verified, min_verified: floor,
    excluded_infra: excludedInfra, excluded_unverified: excludedUnverified,
    deltas: m.deltas, rollback,
    regression_tests: reg ? { passed: regPassed, failed: regFailed } : null,
    owner_touches: ownerTouches,
    promotion_approval_ref: approvalRef,
    promotable: status === 'PROMOTABLE',
    grants_authorization: false,
    metrics_to_record: ['improvement_status', 'verified_samples', 'tokens', 'duration_ms', 'operations', 'rework'],
  };
}
