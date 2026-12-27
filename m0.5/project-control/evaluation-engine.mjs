// CAI-WORK-703 — Continuous Evaluation, Model Intelligence &
// Self-Improvement foundation (WS-A evaluation engine + learning).
//
// Read-only by contract: evaluating a batch NEVER mutates its ledger or
// event log (verified by test). The engine consumes what WS701/WS702
// already persist — the batch ledger (tasks, attempts, evidence,
// history) and the JSONL event log (claims, retries, recovery, network
// waits) — plus, optionally, adaptive-experience entries and a model
// registry. It scores seven explicit dimensions (0-100, rules in
// SCORE_RULES below), detects evidence-backed bottlenecks, and turns
// them into an improvement work order that the EXISTING Batch Engine
// can plan and run (parseWorkOrder -> decomposeRequirements ->
// createBatchLedger -> runBatch). Model intelligence is passive:
// experiences are distilled from finished tasks and folded through the
// proven adaptive-experience guards (minRuns, VERIFIED-only preference,
// NOT_GRANTED proposal). No inference, no dispatch, no daemon.
// ---------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { readJson } from './fs-util.mjs';
import { evaluateExperience, recordExperience, summarizeExperience, updatePolicy } from './adaptive-experience.mjs';
import { validateLocalEvidenceArtifacts } from './result-schema.mjs';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';

export const EVALUATION_SCHEMA = 'cai-evaluation-report-v1';

/** Dimension weights (sum 100). A dimension with no measurable basis is
 *  null (NOT_EVALUATED) and excluded; weights renormalize — an
 *  incomplete batch is never silently scored as perfect. */
export const DIMENSION_WEIGHTS = Object.freeze({
  quality: 25,        // outcome correctness, evidence-verified
  reliability: 20,    // first-try success and graceful failure handling
  performance: 15,    // claim->terminal latency vs budget (event log)
  resources: 10,      // attempt efficiency (spend per terminal task)
  coordination: 10,   // dependency graph health (dangling/blocked)
  maintainability: 10,// evidence + final_result + declared ownership
  governance: 10,     // integrity gaps (done-without-evidence, lost, ...)
});
export const TERMINAL_STATES = Object.freeze(['DONE_VERIFIED', 'FAILED', 'BLOCKED', 'UNKNOWN']);
const DEFAULT_BUDGET_MS = 60000;
const SHA256_RE = /^[a-f0-9]{64}$/i;

export const SCORE_RULES = Object.freeze({
  quality: 'Per terminal task via adaptive-experience evaluation: VERIFIED outcome (success + valid evidence sha256) = 100; REPORTED (success claim without provable evidence) = 60; FAILED = 0; UNKNOWN = 20; BLOCKED = 30. When an evidence root is known (default: ledger directory), artifact bytes are re-hashed at evaluation time with the WS700 DF-3 validators and a tampered/missing artifact downgrades quality to 60 (EVIDENCE_UNVERIFIABLE_AT_EVALUATION). Batch = mean over terminal tasks.',
  reliability: 'Per terminal task: base by state (DONE_VERIFIED 100, BLOCKED 40, UNKNOWN 25, FAILED 0) minus 15 per attempt beyond the first, floored at 0. Batch = mean over terminal tasks.',
  performance: 'Duration = TASK_CLAIMED -> terminal event (TASK_DONE/TASK_FAILED_MAX_ATTEMPTS/TASK_UNKNOWN/TASK_BLOCKED) from the JSONL event log. Band on p50 duration: <= budgetMs (default 60000) = 100; <= 2x budget = 75; <= 5x budget = 50; otherwise 25. No durations -> NOT_EVALUATED.',
  resources: 'Per terminal task by attempt_count: 1 = 100, 2 = 75, 3 = 50, >= 4 = 25. Batch = mean over terminal tasks. (Offline NETWORK_WAIT burns no attempt by WS702 design, so it is not penalised here.)',
  coordination: 'Batch level: 100 - 25 * min(4, dangling dependencies) - 15 * min(4, BLOCKED terminal tasks), floored at 0. No dependencies and nothing blocked = 100.',
  maintainability: 'Per terminal task: evidence present = 50, final_result recorded = 25, file_ownership declared = 25. Batch = mean over terminal tasks.',
  governance: 'Batch level: 100 - 15 * min(4, DONE_VERIFIED-without-evidence) - 10 * min(4, dangling dependencies) - 10 * min(4, lost tasks) - 5 * min(4, orphaned requirements), floored at 0. UNKNOWN is fail-closed correct handling, not a governance violation.',
  overall: 'Weighted mean of non-null dimensions (weights renormalize); requires at least one terminal task — with zero terminal tasks the overall is NOT_EVALUATED (null) even though structural dimensions may be scored. Grades: A >= 90, B >= 80, C >= 70, D >= 60, F < 60.',
});

const clamp100 = (n) => Math.max(0, Math.min(100, Math.round(n)));
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const isTerminal = (t) => TERMINAL_STATES.includes(t?.state);
function percentile(sortedAsc, p) {
  if (!sortedAsc.length) return null;
  const i = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
  return sortedAsc[i];
}
function firstSha(task) {
  const ev = (task.evidence || []).find((e) => e && typeof e.sha256 === 'string' && SHA256_RE.test(e.sha256));
  return ev ? ev.sha256.toLowerCase() : null;
}
function gradeOf(score) {
  if (score === null || score === undefined) return null;
  return score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F';
}

/** Per-task dimension scores. Null dimension = not measurable for this
 *  task (non-terminal tasks have no outcome basis; no duration without
 *  a matching claim event). Every score carries its rule basis. */
export function scoreTask(task, { durationMs = null, evidenceRoot = null } = {}) {
  const reasons = [];
  const dims = {};
  const attempts = Number.isInteger(task.attempt_count) ? task.attempt_count : 0;
  if (isTerminal(task)) {
    const outcome = task.state === 'DONE_VERIFIED' ? 'DONE_VERIFIED' : task.state;
    const ev = evaluateExperience({ outcome, evidenceSha256: firstSha(task) });
    dims.quality = ev.quality === 'VERIFIED' ? 100 : ev.quality === 'REPORTED' ? 60
      : task.state === 'FAILED' ? 0 : task.state === 'UNKNOWN' ? 20 : 30;
    if (ev.quality !== 'VERIFIED' && task.state === 'DONE_VERIFIED') reasons.push('DONE_WITHOUT_VERIFIABLE_EVIDENCE');
    // Optional strict re-verification: when an evidence root is known,
    // artifact bytes are re-hashed NOW (DF-3 validators from WS700); a
    // tampered/missing artifact downgrades quality to REPORTED level
    // even if the recorded sha256 looked fine at completion time.
    if (dims.quality === 100 && evidenceRoot && (task.evidence || []).length) {
      const check = validateLocalEvidenceArtifacts({ root: evidenceRoot, evidence: task.evidence, readFile: (p) => fs.readFileSync(p) });
      if (!check.ok) { dims.quality = 60; reasons.push(`EVIDENCE_UNVERIFIABLE_AT_EVALUATION:${check.reasons.join(',')}`); }
    }
    const base = task.state === 'DONE_VERIFIED' ? 100 : task.state === 'BLOCKED' ? 40 : task.state === 'UNKNOWN' ? 25 : 0;
    dims.reliability = clamp100(base - 15 * Math.max(0, attempts - 1));
    dims.resources = attempts <= 1 ? 100 : attempts === 2 ? 75 : attempts === 3 ? 50 : 25;
    dims.maintainability = (Array.isArray(task.evidence) && task.evidence.length ? 50 : 0)
      + (task.final_result ? 25 : 0) + (Array.isArray(task.file_ownership) && task.file_ownership.length ? 25 : 0);
    dims.governance = task.state === 'DONE_VERIFIED' && !(task.evidence || []).length ? 0 : task.state === 'DONE_VERIFIED' ? 100 : 70;
  } else {
    dims.quality = dims.reliability = dims.resources = dims.maintainability = dims.governance = null;
    reasons.push('NOT_TERMINAL');
  }
  if (Number.isFinite(durationMs) && durationMs >= 0) {
    dims.performance = durationMs <= DEFAULT_BUDGET_MS ? 100 : durationMs <= 2 * DEFAULT_BUDGET_MS ? 75 : durationMs <= 5 * DEFAULT_BUDGET_MS ? 50 : 25;
  } else dims.performance = null;
  const picked = Object.entries(dims).filter(([, v]) => v !== null);
  const wsum = picked.reduce((a, [k]) => a + (DIMENSION_WEIGHTS[k] ?? 0), 0);
  const overall = wsum > 0 ? clamp100(picked.reduce((a, [k, v]) => a + v * DIMENSION_WEIGHTS[k], 0) / wsum) : null;
  return {
    task_id: task.task_id, state: task.state, outcome: task.state,
    attempt_count: attempts,
    worker: task.assigned_worker || null,
    section: sectionOf(task, null),
    dimensions: dims, overall, grade: gradeOf(overall), reasons,
    duration_ms: Number.isFinite(durationMs) ? Math.round(durationMs) : null,
  };
}

function sectionOf(task, reqById) {
  const fromReq = reqById?.get?.(task.requirement_ref)?.section;
  if (fromReq) return fromReq;
  const created = (task.history || []).find((h) => h.event === 'CREATED');
  return created?.section || '(root)';
}

/** Parse an event source (array, or JSONL file path). Malformed lines
 *  (e.g. a torn final line after power loss) are counted and skipped,
 *  never fatal — recovery compatibility by construction. */
export function parseEvents(source) {
  let list = [];
  let malformed = 0;
  if (Array.isArray(source)) list = source.filter((e) => e && typeof e === 'object');
  else if (typeof source === 'string' && source) {
    let text = '';
    try { text = fs.readFileSync(source, 'utf8'); } catch { return { events: [], malformed_lines: 0, source_found: false }; }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { const e = JSON.parse(line); if (e && typeof e === 'object') list.push(e); else malformed += 1; }
      catch { malformed += 1; }
    }
    return { events: list, malformed_lines: malformed, source_found: true };
  }
  return { events: list, malformed_lines: malformed, source_found: true };
}

const TERMINAL_EVENTS = new Set(['TASK_DONE', 'TASK_FAILED_MAX_ATTEMPTS', 'TASK_UNKNOWN', 'TASK_BLOCKED']);

/** End-to-end pipeline metrics from the event log: durations, retries,
 *  recovery, network waits, invalid shapes — the coordination and
 *  latency evidence behind the performance dimension. */
export function evaluatePipeline(events) {
  const counts = {};
  const claims = new Map(); // task_id -> FIFO[{ts}]
  const durations = [];
  const perTask = {};
  const bump = (id, k) => { if (!id) return; perTask[id] = perTask[id] || {}; perTask[id][k] = (perTask[id][k] || 0) + 1; };
  for (const e of events) {
    if (!e.event) continue;
    counts[e.event] = (counts[e.event] || 0) + 1;
    const id = e.task_id || null;
    if (e.event === 'TASK_CLAIMED' && id) {
      if (!claims.has(id)) claims.set(id, []);
      claims.get(id).push(e.ts);
    } else if (TERMINAL_EVENTS.has(e.event) && id) {
      const q = claims.get(id);
      if (q && q.length) {
        const start = Date.parse(q.shift());
        const end = Date.parse(e.ts);
        if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
          durations.push({ task_id: id, duration_ms: end - start });
          bump(id, 'durations'); perTask[id].last_duration_ms = end - start; perTask[id].total_duration_ms = (perTask[id].total_duration_ms || 0) + (end - start);
        }
      }
    } else if (e.event === 'TASK_INVALID_SHAPE') bump(id, 'invalid_shape');
    else if (e.event === 'NETWORK_WAIT') bump(id, 'network_wait');
    else if (e.event === 'BATCH_RECOVERED_TASK') bump(id, 'recovered');
    else if (e.event === 'TASK_RETRY_SCHEDULED') bump(id, 'retry_scheduled');
    else if (e.event === 'IDEMPOTENT_REPLAY') bump(id, 'idempotent_replay');
    else if (e.event === 'CHECKPOINT_INVALID_DISCARDED') bump(id, 'checkpoint_invalid');
  }
  durations.sort((a, b) => a.duration_ms - b.duration_ms);
  const values = durations.map((d) => d.duration_ms);
  return {
    event_counts: counts,
    total_events: events.length,
    claims_total: counts.TASK_CLAIMED || 0,
    retries_total: counts.TASK_RETRY_SCHEDULED || 0,
    recoveries_total: counts.BATCH_RECOVERED_TASK || 0,
    network_waits_total: counts.NETWORK_WAIT || 0,
    durations_ms: {
      n: values.length,
      p50: percentile(values, 50),
      p95: percentile(values, 95),
      max: values.length ? values[values.length - 1] : null,
      mean: values.length ? Math.round(mean(values)) : null,
    },
    per_task: perTask,
  };
}

/** Passive model intelligence: distil finished tasks into bounded
 *  adaptive experiences (same normalization/guards as the learning
 *  loop), then summarize + propose preferences. Proposal only —
 *  adopting it stays a caller/Owner decision (NOT_GRANTED). */
export function extractExperiences(ledger, { modelOf = null } = {}) {
  let entries = [];
  const skipped = [];
  for (const t of ledger?.tasks || []) {
    if (!isTerminal(t)) continue;
    const modelRef = (typeof modelOf === 'function' ? modelOf(t) : null) ?? t.model_ref ?? null;
    const exp = {
      taskType: t.task_class || 'LIGHT',
      modelRef: typeof modelRef === 'string' && modelRef.trim() ? modelRef.trim() : null,
      capabilities: Array.isArray(t.required_capabilities) ? t.required_capabilities : [],
      outcome: t.state,
      evidenceSha256: firstSha(t),
      at: t.completed_at || t.updated_at || null,
      source: 'batch-evaluation',
      metrics: { repairsUsed: Math.max(0, (t.attempt_count || 1) - 1) },
    };
    const r = recordExperience(entries, exp);
    if (r.ok) entries = r.entries;
    else skipped.push({ task_id: t.task_id, reason: r.reason });
  }
  return { entries, skipped };
}

function registryModelIds(registry) {
  if (!registry) return null;
  const rows = Array.isArray(registry) ? registry
    : Array.isArray(registry.models) ? registry.models
    : Array.isArray(registry.entries) ? registry.entries : [];
  const ids = new Set();
  for (const m of rows) {
    if (!m || typeof m !== 'object') continue;
    const provider = m.provider || null;
    const modelId = m.model_id || m.modelId || m.id || null;
    if (provider && modelId) ids.add(`${provider}/${modelId}`);
    if (modelId) ids.add(String(modelId));
    if (m.ref) ids.add(String(m.ref));
  }
  return ids.size ? ids : null;
}

export function learnModelIntelligence(entries, { registry = null, minRuns = 3 } = {}) {
  const summary = summarizeExperience(entries);
  const policy = updatePolicy(entries, {}, { minRuns });
  const ids = registryModelIds(registry);
  const referenced = Object.keys(summary.byModel).sort();
  const unregistered = ids ? referenced.filter((r) => !ids.has(r) && !ids.has(String(r).split('/').pop())) : [];
  return {
    summary,
    policy_proposal: policy,
    registry_check: ids
      ? { registered_in_registry: referenced.filter((r) => !unregistered.includes(r)), unregistered, registry_size: ids.size }
      : { registered_in_registry: [], unregistered: [], registry_size: 0, note: 'no registry supplied; usage cannot be cross-checked' },
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'learned preferences are proposals; dispatch still requires the existing authorization gate' },
  };
}

function ledgerGaps(ledger) {
  const tasks = ledger?.tasks || [];
  const byId = new Map(tasks.map((t) => [t.task_id, t]));
  const covered = new Set(tasks.map((t) => t.requirement_ref));
  const dangling = [];
  for (const t of tasks) for (const d of t.dependencies || []) if (!byId.has(d)) dangling.push({ task_id: t.task_id, missing: d });
  return {
    lost_tasks: (ledger?.task_manifest || []).filter((id) => !byId.has(id)),
    orphaned_requirements: (ledger?.requirements || []).filter((r) => !covered.has(r.id)).map((r) => r.id),
    dangling_dependencies: dangling,
    done_without_evidence: tasks.filter((t) => t.state === 'DONE_VERIFIED' && !(t.evidence || []).length).map((t) => t.task_id),
  };
}

const SEVERITY_RANK = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };

/** Evidence-driven bottleneck detection. Each bottleneck names its
 *  subject, the measured evidence behind it, the dimension it drags,
 *  and a concrete suggested action — no vibes, no invented causes. */
export function detectBottlenecks({ ledger, scored, pipeline, gaps, models = null, thresholds = {} }) {
  const th = {
    retryAttempts: 2, longDurationVsMedian: 3, longDurationFloorMs: DEFAULT_BUDGET_MS,
    invalidShapeRepeat: 2, networkWaitRepeat: 3, recoveryRepeat: 2, ...thresholds,
  };
  const out = [];
  const durations = Object.entries(pipeline.per_task || {})
    .filter(([, v]) => Number.isFinite(v.last_duration_ms)).map(([, v]) => v.last_duration_ms).sort((a, b) => a - b);
  const median = percentile(durations, 50);
  const taskById = new Map((ledger?.tasks || []).map((t) => [t.task_id, t]));
  const scoreById = new Map((scored || []).map((s) => [s.task_id, s]));
  for (const t of ledger?.tasks || []) {
    const s = scoreById.get(t.task_id);
    const pt = pipeline.per_task?.[t.task_id] || {};
    const ev = { state: t.state, attempt_count: t.attempt_count, evidence_count: (t.evidence || []).length };
    if (t.state === 'DONE_VERIFIED' && !(t.evidence || []).length)
      out.push({ kind: 'MISSING_EVIDENCE', severity: 'CRITICAL', subject: t.task_id, dimension: 'governance', evidence: ev, suggested_action: 'Attach checksum-verified evidence or revert the task to a non-terminal state; DONE without evidence violates DF-3.' });
    if (t.state === 'FAILED')
      out.push({ kind: 'FAILED_TASK', severity: 'HIGH', subject: t.task_id, dimension: 'quality', evidence: ev, suggested_action: 'Inspect the executor failure for this task, fix the root cause, then re-plan it; do not blind-retry.' });
    if (t.state === 'UNKNOWN')
      out.push({ kind: 'UNKNOWN_TASK', severity: 'HIGH', subject: t.task_id, dimension: 'reliability', evidence: ev, suggested_action: 'Verify the side effect manually (checkpoint/outcome unknown), then resume with verify-before-retry.' });
    if (t.state === 'BLOCKED')
      out.push({ kind: 'BLOCKED_TASK', severity: 'MEDIUM', subject: t.task_id, dimension: 'coordination', evidence: ev, suggested_action: 'Name the external blocker and its owner; unblock by resolving the dependency or accepting a documented waiver.' });
    if (isTerminal(t) && t.state === 'DONE_VERIFIED' && (t.attempt_count || 0) >= th.retryAttempts)
      out.push({ kind: 'RETRY_HEAVY', severity: 'MEDIUM', subject: t.task_id, dimension: 'reliability', evidence: ev, suggested_action: `Task needed ${t.attempt_count} attempts; add a fast fail-check or fix the transient cause before re-running similar work.` });
    if ((pt.invalid_shape || 0) >= th.invalidShapeRepeat)
      out.push({ kind: 'INVALID_SHAPE_REPEAT', severity: 'MEDIUM', subject: t.task_id, dimension: 'quality', evidence: { ...ev, invalid_shape_events: pt.invalid_shape }, suggested_action: 'Executor is returning malformed results; tighten the result contract at the producer, not with retries.' });
    if ((pt.network_wait || 0) >= th.networkWaitRepeat)
      out.push({ kind: 'NETWORK_WAIT_HEAVY', severity: 'LOW', subject: t.task_id, dimension: 'performance', evidence: { ...ev, network_wait_events: pt.network_wait }, suggested_action: 'Hosted work waited on the network repeatedly; check connectivity stability or reclassify to local if the task allows it.' });
    if ((pt.recovered || 0) >= th.recoveryRepeat)
      out.push({ kind: 'REPEAT_RECOVERY', severity: 'MEDIUM', subject: t.task_id, dimension: 'reliability', evidence: { ...ev, recovery_events: pt.recovered }, suggested_action: 'This task was interrupted repeatedly; look for a hang/timeout/lease problem instead of recovering it again.' });
    if (median !== null && Number.isFinite(s?.duration_ms) && s.duration_ms > Math.max(th.longDurationVsMedian * median, th.longDurationFloorMs))
      out.push({ kind: 'LONG_DURATION', severity: 'MEDIUM', subject: t.task_id, dimension: 'performance', evidence: { ...ev, duration_ms: s.duration_ms, median_ms: median }, suggested_action: 'Task ran far longer than the batch median; profile or split it before the next similar run.' });
    void taskById;
  }
  for (const d of gaps.dangling_dependencies)
    out.push({ kind: 'DANGLING_DEPENDENCY', severity: 'HIGH', subject: d.task_id, dimension: 'coordination', evidence: { missing: d.missing }, suggested_action: `Dependency ${d.missing} does not exist in the ledger; fix the plan or remove the edge explicitly.` });
  for (const id of gaps.lost_tasks)
    out.push({ kind: 'LOST_TASK', severity: 'CRITICAL', subject: id, dimension: 'governance', evidence: { in_manifest: true }, suggested_action: 'Task vanished from the board after planning; restore it from the manifest or record an explicit waiver.' });
  for (const id of gaps.orphaned_requirements)
    out.push({ kind: 'ORPHANED_REQUIREMENT', severity: 'HIGH', subject: id, dimension: 'governance', evidence: { requirement: id }, suggested_action: 'Requirement has no covering task; decompose it into a task before claiming completion.' });
  for (const ref of models?.registry_check?.unregistered || [])
    out.push({ kind: 'UNREGISTERED_MODEL', severity: 'MEDIUM', subject: ref, dimension: 'quality', evidence: { model_ref: ref }, suggested_action: 'Work was attributed to a model absent from the registry; register it with evidence or stop attributing outcomes to it.' });
  out.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.kind.localeCompare(b.kind) || String(a.subject).localeCompare(String(b.subject)));
  return out.map((b, i) => ({ id: `BN-${String(i + 1).padStart(2, '0')}`, ...b }));
}

const IMPROVEMENT_TEMPLATES = {
  MISSING_EVIDENCE: (b) => [`Restore evidence integrity for ${b.subject}`, 'DONE_VERIFIED task carries checksum-verified evidence (DF-3) or is honestly reverted; a re-check finds 0 MISSING_EVIDENCE bottlenecks.'],
  FAILED_TASK: (b) => [`Root-cause and fix failed task ${b.subject}`, 'Root cause identified and fixed; the re-planned task completes DONE_VERIFIED with evidence in one attempt or fails with a new, named reason.'],
  UNKNOWN_TASK: (b) => [`Verify and resolve UNKNOWN task ${b.subject}`, 'Side effect verified against checkpoint/evidence; task ends DONE_VERIFIED by replay or is honestly re-run — never blind-DONE.'],
  BLOCKED_TASK: (b) => [`Unblock task ${b.subject}`, 'External blocker named with owner, or a documented waiver recorded; task is READY or formally waived.'],
  RETRY_HEAVY: (b) => [`Reduce retries for ${b.subject}`, 'Transient cause fixed or a fast pre-check added; similar task completes within the attempt budget without repeated retries.'],
  INVALID_SHAPE_REPEAT: (b) => [`Fix executor result contract for ${b.subject}`, 'Executor returns schema-valid results with checksum-verified evidence; zero TASK_INVALID_SHAPE events on re-run.'],
  NETWORK_WAIT_HEAVY: (b) => [`Stabilise connectivity path for ${b.subject}`, 'Hosted task completes without repeated NETWORK_WAIT, or is reclassified LOCAL with justification.'],
  REPEAT_RECOVERY: (b) => [`Stop repeat interruptions of ${b.subject}`, 'Hang/timeout/lease root cause fixed; task completes without a second recovery.'],
  LONG_DURATION: (b) => [`Profile and split slow task ${b.subject}`, 'Duration root cause named; task either split into smaller tasks or completes within 3x the batch median.'],
  DANGLING_DEPENDENCY: (b) => [`Repair dangling dependency of ${b.subject}`, 'Dependency graph validates: every dependency references an existing task.'],
  LOST_TASK: (b) => [`Restore lost task ${b.subject}`, 'Task restored from manifest or explicitly waived; verifyBatch reports 0 lost tasks.'],
  ORPHANED_REQUIREMENT: (b) => [`Decompose orphaned requirement ${b.subject}`, 'Requirement covered by a task that reaches DONE_VERIFIED or an honest terminal state.'],
  UNREGISTERED_MODEL: (b) => [`Register or de-attribute model ${b.subject}`, 'Model present in the registry with evidence, or outcomes no longer attributed to it.'],
};

/** Turn bottlenecks into a Batch-Engine work order (markdown the WS701
 *  parser understands) plus planned tasks via the existing
 *  decomposition — closing the loop: evaluation -> improvement batch. */
export function generateImprovementWorkOrder(bottlenecks, { sourceBatchId = 'BATCH', improvementBatchId = null, maxTasks = 50, ownershipBySubject = null } = {}) {
  const batchId = improvementBatchId || `IMP-${sourceBatchId}`;
  const picked = (bottlenecks || []).slice(0, Math.max(1, Math.min(200, maxTasks | 0 || 50)));
  const lines = [`# Improvement tasks from batch ${sourceBatchId} (CAI-WORK-703)`, ''];
  for (const b of picked) {
    const [text, acceptance] = (IMPROVEMENT_TEMPLATES[b.kind] || [(b) => [`Improve ${b.subject}`, 'Bottleneck resolved with evidence.']][0])(b);
    // WS806 contract completion (exact, never guessed): when the
    // bottleneck subject task declares file ownership in the source
    // ledger, carry that exact declaration into the improvement task so
    // staged publication/provenance apply. No mapping -> no files:
    // (unchanged legacy semantics for that task).
    const owned = ownershipBySubject?.get ? ownershipBySubject.get(b.subject) : ownershipBySubject?.[b.subject];
    const filesPart = Array.isArray(owned) && owned.length ? ` files: ${owned.join(', ')}` : '';
    lines.push(`- [ ] [${b.id}/${b.kind}/${b.severity}] ${text}${filesPart} acceptance: ${acceptance}`);
  }
  if (!picked.length) lines.push('- [ ] No bottlenecks detected acceptance: Re-run evaluation and confirm an empty bottleneck list with evidence.');
  const markdown = lines.join('\n') + '\n';
  const { requirements, warnings } = parseWorkOrder(markdown);
  const { tasks, warnings: decompWarnings } = decomposeRequirements(requirements, { batchId });
  return { batch_id: batchId, markdown, requirements, tasks, warnings: [...warnings, ...decompWarnings], bottleneck_count: picked.length };
}

/**
 * Build the full evaluation report. Read-only: loads the ledger and
 * event log, never writes them. Missing ledger -> BLOCKED report
 * (never throws), so callers/CLI can fail closed on `conclusion`.
 */
export function buildEvaluationReport({
  ledgerPath = null, ledger = null, events = null, eventsPath = null,
  evidenceRoot = null, priorExperiences = [], registry = null, modelOf = null,
  budgetMs = DEFAULT_BUDGET_MS, thresholds = {}, nowMs = Date.now(),
} = {}) {
  const resolvedLedger = ledger || (ledgerPath ? readJson(ledgerPath, null) : null);
  if (!resolvedLedger || !Array.isArray(resolvedLedger.tasks)) {
    return {
      schema: EVALUATION_SCHEMA, generated_at: new Date(nowMs).toISOString(),
      batch_id: null, conclusion: 'BLOCKED', reason: 'LEDGER_NOT_FOUND_OR_INVALID',
      overall: null, dimensions: {}, tasks: [], groups: { by_module: {}, by_worker: {}, by_section: {} },
      pipeline: null, models: null, bottlenecks: [], improvement_workorder: null,
    };
  }
  const evPath = eventsPath || (events ? null : ledgerPath ? `${ledgerPath}.events.jsonl` : null);
  const parsed = events ? parseEvents(events) : evPath ? parseEvents(evPath) : { events: [], malformed_lines: 0, source_found: false };
  const pipeline = evaluatePipeline(parsed.events);
  const gaps = ledgerGaps(resolvedLedger);
  const reqById = new Map((resolvedLedger.requirements || []).map((r) => [r.id, r]));
  const lastDuration = new Map();
  for (const [id, v] of Object.entries(pipeline.per_task)) if (Number.isFinite(v.last_duration_ms)) lastDuration.set(id, v.last_duration_ms);

  const scored = resolvedLedger.tasks.map((t) => {
    const s = scoreTask(t, { durationMs: lastDuration.get(t.task_id) ?? null, evidenceRoot: evidenceRoot || (ledgerPath ? path.dirname(path.resolve(ledgerPath)) : null) });
    return { ...s, section: sectionOf(t, reqById), file_ownership: t.file_ownership || [] };
  });
  const terminal = scored.filter((s) => TERMINAL_STATES.includes(s.state));
  const dim = (name, values) => ({ score: values.length ? clamp100(mean(values)) : null, weight: DIMENSION_WEIGHTS[name], basis: values.length ? `${values.length} scored task(s)` : 'NOT_EVALUATED' });
  const p50 = pipeline.durations_ms.p50;
  const performance = p50 === null ? null
    : p50 <= budgetMs ? 100 : p50 <= 2 * budgetMs ? 75 : p50 <= 5 * budgetMs ? 50 : 25;
  const coordination = clamp100(100 - 25 * Math.min(4, gaps.dangling_dependencies.length) - 15 * Math.min(4, terminal.filter((s) => s.state === 'BLOCKED').length));
  const governance = clamp100(100 - 15 * Math.min(4, gaps.done_without_evidence.length) - 10 * Math.min(4, gaps.dangling_dependencies.length)
    - 10 * Math.min(4, gaps.lost_tasks.length) - 5 * Math.min(4, gaps.orphaned_requirements.length));
  const dimensions = {
    quality: dim('quality', terminal.map((s) => s.dimensions.quality).filter((v) => v !== null)),
    reliability: dim('reliability', terminal.map((s) => s.dimensions.reliability).filter((v) => v !== null)),
    performance: { score: performance, weight: DIMENSION_WEIGHTS.performance, basis: p50 === null ? 'NOT_EVALUATED (no claim->terminal durations in event log)' : `p50 ${p50}ms vs budget ${budgetMs}ms (n=${pipeline.durations_ms.n})` },
    resources: dim('resources', terminal.map((s) => s.dimensions.resources).filter((v) => v !== null)),
    coordination: { score: coordination, weight: DIMENSION_WEIGHTS.coordination, basis: `${gaps.dangling_dependencies.length} dangling, ${terminal.filter((s) => s.state === 'BLOCKED').length} blocked terminal` },
    maintainability: dim('maintainability', terminal.map((s) => s.dimensions.maintainability).filter((v) => v !== null)),
    governance: { score: governance, weight: DIMENSION_WEIGHTS.governance, basis: `${gaps.done_without_evidence.length} done-no-evidence, ${gaps.lost_tasks.length} lost, ${gaps.orphaned_requirements.length} orphaned` },
  };
  const live = Object.entries(dimensions).filter(([, d]) => d.score !== null);
  const wsum = live.reduce((a, [, d]) => a + d.weight, 0);
  // Overall requires an outcome basis: a batch with zero terminal tasks
  // has structural scores (coordination/governance) but no measurable
  // outcome, so its overall is NOT_EVALUATED (null), never a fake 100.
  const overallScore = terminal.length && wsum ? clamp100(live.reduce((a, [, d]) => a + d.score * d.weight, 0) / wsum) : null;

  const group = (keyOf) => {
    const map = new Map();
    for (const s of scored) {
      for (const key of keyOf(s)) {
        const row = map.get(key) || { tasks: 0, terminal: 0, done_verified: 0, failed: 0, unknown: 0, blocked: 0, attempts_total: 0, overall_sum: 0, overall_n: 0 };
        row.tasks += 1;
        if (TERMINAL_STATES.includes(s.state)) row.terminal += 1;
        if (s.state === 'DONE_VERIFIED') row.done_verified += 1;
        if (s.state === 'FAILED') row.failed += 1;
        if (s.state === 'UNKNOWN') row.unknown += 1;
        if (s.state === 'BLOCKED') row.blocked += 1;
        row.attempts_total += s.attempt_count || 0;
        if (s.overall !== null) { row.overall_sum += s.overall; row.overall_n += 1; }
        map.set(key, row);
      }
    }
    return Object.fromEntries([...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, r]) => [k, {
      tasks: r.tasks, terminal: r.terminal, done_verified: r.done_verified, failed: r.failed, unknown: r.unknown, blocked: r.blocked,
      attempts_total: r.attempts_total,
      score: r.overall_n ? clamp100(r.overall_sum / r.overall_n) : null,
    }]));
  };
  const groups = {
    by_module: group((s) => (s.file_ownership?.length ? s.file_ownership : ['(unowned)'])),
    by_worker: group((s) => [s.worker || '(unassigned)']),
    by_section: group((s) => [s.section || '(root)']),
  };

  const extracted = extractExperiences(resolvedLedger, { modelOf });
  const allEntries = [...(Array.isArray(priorExperiences) ? priorExperiences : []), ...extracted.entries];
  const models = learnModelIntelligence(allEntries, { registry });
  models.extracted_from_batch = extracted.entries.length;
  models.extracted_skipped = extracted.skipped;

  const bottlenecks = detectBottlenecks({ ledger: resolvedLedger, scored, pipeline, gaps, models, thresholds });
  const sourceBatchId = resolvedLedger.batch?.id || 'BATCH';
  const ownershipBySubject = new Map((resolvedLedger.tasks || []).map((t) => [t.task_id, t.file_ownership || []]));
  const improvement = generateImprovementWorkOrder(bottlenecks, { sourceBatchId, ownershipBySubject });
  // Evidence re-verification (when a root is known) already happened
  // inside scoreTask via the WS700 DF-3 validators.

  return {
    schema: EVALUATION_SCHEMA,
    generated_at: new Date(nowMs).toISOString(),
    batch_id: sourceBatchId,
    conclusion: overallScore === null ? 'NOT_EVALUATED' : 'EVALUATED',
    overall: { score: overallScore, grade: gradeOf(overallScore) },
    dimensions,
    score_rules: SCORE_RULES,
    source: {
      ledger_path: ledgerPath ? path.resolve(ledgerPath) : null,
      events_path: evPath ? path.resolve(evPath) : null,
      events_found: parsed.source_found,
      malformed_event_lines: parsed.malformed_lines,
      tasks_total: resolvedLedger.tasks.length,
      tasks_terminal: terminal.length,
      requirements_total: (resolvedLedger.requirements || []).length,
    },
    gaps,
    tasks: scored,
    groups,
    pipeline,
    models,
    bottlenecks,
    improvement_workorder: {
      batch_id: improvement.batch_id,
      task_count: improvement.tasks.length,
      markdown: improvement.markdown,
    },
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'evaluation is read-only and advisory; executing improvement tasks still requires the normal batch/dispatch gates' },
  };
}

/** Convenience: load + evaluate from disk (CLI path). */
export function evaluateBatchFile(ledgerPath, opts = {}) {
  return buildEvaluationReport({ ledgerPath: path.resolve(ledgerPath), ...opts });
}
