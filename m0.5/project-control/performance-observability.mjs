#!/usr/bin/env node
/**
 * CAI-WORK-716 — Continuous Performance Observability & Adaptive
 * Optimization (passive measurement layer).
 *
 * Accumulates REAL timing evidence from normal CAI operations and
 * turns it into bottleneck / regression signals. Design constraints:
 * - PASSIVE ONLY: measures existing operations; starts nothing, polls
 *   nothing, spawns nothing, calls no inference. A sample is recorded
 *   only when a caller explicitly wraps a call (`timed`) or records
 *   one (`collector.record`). No auto-instrumentation, no daemon.
 * - CHEAP: the wrapper is two clock reads + array push (measured
 *   overhead is asserted < 1% of a 20ms operation in tests). Samples
 *   can be persisted by the CALLER to a JSONL file it chooses
 *   (`appendSamples`); this module never writes on its own initiative
 *   beyond an explicit call.
 * - DECISIONS ARE GUARDED: a regression is only flagged when the
 *   worsening is both material (>= thresholdRatio) and supported by
 *   enough samples (minSamples) — one slow run never rewrites policy.
 *   Proposals are data, never dispatch authority (NOT_GRANTED).
 *
 * This is an observability layer over WS701–715, not a profiler
 * framework: no sampling profiler, no tracing spans, no new
 * coordinator/scheduler.
 */
import fs from 'node:fs';
import path from 'node:path';

export const PERF_SCHEMA = 'cai-performance-observability-v1';

export const PERF_RULES = Object.freeze({
  measurement: 'Samples are recorded only via explicit timed()/record() calls around existing operations. No background polling, no inference, no spawning. Overhead budget: <1% of a 20ms operation (asserted in tests).',
  statistics: 'Per-label summaries report n, min, p50, p95, max, mean. Percentiles are nearest-rank on sorted samples. Empty label -> nulls, never fabricated zeros.',
  regression: 'A regression is flagged only when after.p50 exceeds before.p50 by >= thresholdRatio (default 1.3) AND both sides have >= minSamples (default 3) samples. Single-sample spikes are noise, not signal.',
  budgets: 'Budget check compares p95 against a per-label budget map; missing budget = unchecked, missing samples = NOT_MEASURED. Budgets are proposals from data, never dispatch gates.',
  persistence: 'appendSamples writes JSONL only when the caller passes an explicit file path. No default paths, no home-directory writes inside this module.',
});

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * In-memory sample collector. `record(label, ms, meta?)` appends one
 * sample; `timed(label, fn)` wraps sync/async fn and records duration.
 */
export class PerfCollector {
  constructor({ now = () => Date.now() } = {}) {
    this._now = now;
    this.samples = [];
  }
  record(label, ms, meta = null) {
    const sample = { label: String(label), ms: Number(ms), at: new Date(this._now()).toISOString(), ...(meta ? { meta } : {}) };
    if (!Number.isFinite(sample.ms) || sample.ms < 0) return null;
    this.samples.push(sample);
    return sample;
  }
  async timed(label, fn) {
    const t0 = performance.now();
    try {
      const result = await fn();
      this.record(label, performance.now() - t0);
      return result;
    } catch (e) {
      this.record(label, performance.now() - t0, { error: String(e?.message || e).slice(0, 120) });
      throw e;
    }
  }
  clear(label = null) {
    this.samples = label ? this.samples.filter((s) => s.label !== label) : [];
  }
  labels() {
    return [...new Set(this.samples.map((s) => s.label))].sort();
  }
  forLabel(label) {
    return this.samples.filter((s) => s.label === label).map((s) => s.ms).sort((a, b) => a - b);
  }
}

/** Shared default collector (opt-in recording by callers). */
export const defaultCollector = new PerfCollector();

export async function timed(label, fn, collector = defaultCollector) {
  return collector.timed(label, fn);
}

export function summarizeSamples(samples) {
  const byLabel = new Map();
  for (const s of samples || []) {
    if (!s || typeof s.label !== 'string' || !Number.isFinite(Number(s.ms))) continue;
    if (!byLabel.has(s.label)) byLabel.set(s.label, []);
    byLabel.get(s.label).push(Number(s.ms));
  }
  const labels = {};
  for (const [label, arr] of [...byLabel.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = [...arr].sort((a, b) => a - b);
    labels[label] = {
      n: sorted.length,
      min: sorted[0],
      p50: percentile(sorted, 50),
      p95: percentile(sorted, 95),
      max: sorted[sorted.length - 1],
      mean: Number((sorted.reduce((a, b) => a + b, 0) / sorted.length).toFixed(3)),
    };
  }
  return { schema: PERF_SCHEMA, generated_at: new Date().toISOString(), labels };
}

export function percentileOf(values, p) {
  return percentile([...values].sort((a, b) => a - b), p);
}

/**
 * Regression detection between two summaries (or raw sample arrays).
 * Returns per-label verdicts; only material+sampled worsenings flag.
 */
export function detectRegressions(before, after, { thresholdRatio = 1.3, minSamples = 3 } = {}) {
  const b = before?.labels ? before : summarizeSamples(before);
  const a = after?.labels ? after : summarizeSamples(after);
  const labels = [...new Set([...Object.keys(b.labels), ...Object.keys(a.labels)])].sort();
  const verdicts = [];
  for (const label of labels) {
    const bb = b.labels[label]; const aa = a.labels[label];
    if (!bb || !aa) { verdicts.push({ label, verdict: 'NOT_COMPARABLE', reason: !bb ? 'NO_BASELINE' : 'NO_CURRENT' }); continue; }
    if (bb.n < minSamples || aa.n < minSamples) { verdicts.push({ label, verdict: 'INSUFFICIENT_SAMPLES', before_p50: bb.p50, after_p50: aa.p50 }); continue; }
    const ratio = bb.p50 > 0 ? aa.p50 / bb.p50 : (aa.p50 > 0 ? Infinity : 1);
    verdicts.push({
      label,
      verdict: ratio >= thresholdRatio ? 'REGRESSED' : (ratio <= 1 / thresholdRatio ? 'IMPROVED' : 'STABLE'),
      before_p50: bb.p50, after_p50: aa.p50,
      ratio: Number.isFinite(ratio) ? Number(ratio.toFixed(3)) : null,
    });
  }
  return { schema: PERF_SCHEMA, threshold_ratio: thresholdRatio, min_samples: minSamples, verdicts };
}

/** Check p95 against per-label budgets (ms). Missing data = NOT_MEASURED. */
export function checkBudgets(summary, budgets = {}) {
  const results = [];
  for (const [label, p] of Object.entries(budgets || {})) {
    const s = summary?.labels?.[label];
    if (!s) { results.push({ label, verdict: 'NOT_MEASURED', budget_ms: p }); continue; }
    results.push({ label, verdict: s.p95 <= p ? 'WITHIN_BUDGET' : 'OVER_BUDGET', p95: s.p95, budget_ms: p, over_by_ms: s.p95 > p ? Number((s.p95 - p).toFixed(2)) : 0 });
  }
  return { schema: PERF_SCHEMA, results };
}

/** Bottlenecks: labels ranked by p95 contribution (top entries first). */
export function topBottlenecks(summary, { limit = 5 } = {}) {
  return Object.entries(summary?.labels || {})
    .map(([label, s]) => ({ label, p95: s.p95, p50: s.p50, n: s.n }))
    .sort((a, b2) => b2.p95 - a.p95)
    .slice(0, Math.max(1, limit));
}

/** Explicit caller-chosen JSONL persistence (never implicit). */
export function appendSamples(filePath, samples) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const lines = (samples || []).map((s) => JSON.stringify(s)).join('\n');
  if (lines) fs.appendFileSync(abs, lines + '\n');
  return { ok: true, file: abs, appended: (samples || []).length };
}
export function loadSamples(filePath) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) return [];
  return fs.readFileSync(abs, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
