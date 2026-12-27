#!/usr/bin/env node
/**
 * CAI-WORK-706 — Automatic Evaluation & Improvement Execution.
 *
 * The self-improvement loop the WS703 report left open (B-703-1):
 *
 *   batch ends -> evaluate (sidecar, idempotent, read-only)
 *     -> bottlenecks -> improvement work order (WS703)
 *     -> execute improvement tasks:
 *          shell tasks   via the EXISTING Batch Engine shell executor
 *          agent tasks   via the EXISTING coding coordinator cycle
 *                        (single authorizeDispatch gate, before-hashes,
 *                         allowlist tests, DF-3 evidence chain)
 *     -> verify improvement batch (WS701 verifyBatch; agent path has its
 *        own DF-3 chain) -> compare before/after -> learn ONLY from
 *        VERIFIED outcomes -> continue within budget or stop + report.
 *
 * Hard boundaries:
 * - No new coordinator/scheduler/router/ledger: evaluation artifacts
 *   live in a sidecar file next to the source ledger; improvement
 *   execution reuses WS701 runBatch / WS632 coding cycle verbatim.
 * - Evaluation can NEVER change the source batch's real completion
 *   state: it is read-only over the ledger; failures land in the
 *   sidecar as EVALUATION_FAILED with the batch conclusion untouched.
 * - Idempotency: the sidecar is keyed by (batch_id, ledger hash,
 *   events hash). Re-running over an unchanged ledger is a cache hit;
 *   resume/retry never duplicates reports or improvement batches.
 * - Agent execution exists ONLY through the coding coordinator cycle
 *   with its single authorizeDispatch gate. The default authorizer
 *   DENYs fail-closed (`AUTHORIZATION_NOT_CONFIGURED`) — this module
 *   never weakens it; an ALLOW must be injected by the caller.
 * - Budget is hard: cycles_max / total agent-calls / wall-clock cap.
 *   Exhaustion or a governance STOP terminates the loop and reports —
 *   it never guesses a success.
 * - Learning: only VERIFIED improvement outcomes are appended to the
 *   experience stream (evidenceSha256 carried); REPORTED/UNVERIFIED
 *   outcomes are recorded with evidenceSha256=null so the WS675/676
 *   guards treat them as unproven (same discipline as WS704).
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluateBatchFile } from './evaluation-engine.mjs';
import { runBatch, makePolicyExecutorForLedger } from './batch-engine.mjs';
import { loadBatchLedger, verifyBatch, createBatchLedger } from './batch-ledger.mjs';
import { openBatchBoard } from './batch-ledger.mjs';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';
import { runCodingCoordinatorCycle } from './local-coding-loop.mjs';
import { isAuthorized } from './controlled-executor.mjs';
import { recordExperience } from './adaptive-experience.mjs';
import { learnModelIntelligence } from './evaluation-engine.mjs';

export const AUTONOMY_LOOP_SCHEMA = 'cai-automatic-loop-v1';
const sha256Hex = (d) => crypto.createHash('sha256').update(d).digest('hex');
const outcomeOf = (report) => {
  // runCodingCoordinatorCycle returns { ok, report: { outcome, task } }.
  const o = report?.report?.outcome || report?.outcome || report?.conclusion || null;
  return typeof o === 'string' ? o : null;
};
const evidenceOf = (report) => {
  const raw = report?.report?.task?.evidence || report?.task?.evidence || report?.evidence || [];
  return (Array.isArray(raw) ? raw : []).filter((e) => e && typeof e.sha256 === 'string' && typeof e.path === 'string')
    .map((e) => ({ path: e.path, sha256: e.sha256 }));
};

export const LOOP_RULES = Object.freeze({
  evaluation_trigger: 'Evaluate when the batch reaches a terminal or resumable state (runBatch/resumeBatch finished). Sidecar key = sha256(ledger bytes) + sha256(events bytes); unchanged inputs => cache hit, no duplicate report.',
  evaluation_isolation: 'Evaluation failure never alters batch completion state. The sidecar records EVALUATION_FAILED {reason}; the ledger conclusion is reported as-is.',
  agent_execution: 'Agent tasks never run a bare agent: they run the existing coding coordinator cycle (analyse hashes -> submit -> coordinator authorizeDispatch gate -> sandboxed runtime apply+tests -> DF-3 evidence). Default authorizer DENYs; no task executes without an injected ALLOW that isAuthorized() passes (incl. audit integrity).',
  learning: 'Only VERIFIED improvement outcomes carry evidenceSha256 into the experience stream. REPORTED/UNVERIFIED land with evidenceSha256=null and can never count as verified (evaluateExperience guard).',
  budgets: 'cycles_max (loop iterations), agent_calls_max (coding cycles), wall_clock_ms_max are hard caps. Exhaustion => STOPPED_BUDGET_EXHAUSTED, reported, no silent continuation.',
  before_after: 'Comparison is over evaluation reports (overall score, dimensions, bottleneck kinds) keyed by batch_id, plus verifyBatch conclusion of the improvement batch itself. Missing baseline => NOT_COMPARABLE, never an invented delta.',
});

/**
 * WS-A: sidecar evaluation keyed by input hashes (idempotent).
 * Writes <ledger>.evaluation.json next to the ledger (never touches the
 * ledger or its event log). Returns { report, sidecar_path, cache_hit,
 * evaluation_error }.
 */
export function evaluateBatchSidecar(ledgerPath, { eventsPath = null, budgetMs = 60000, registry = null, modelOf = null, force = false } = {}) {
  const abs = path.resolve(ledgerPath);
  let ledgerBytes; let eventsBytes = Buffer.alloc(0);
  try { ledgerBytes = fs.readFileSync(abs); }
  catch (e) { return { report: null, sidecar_path: null, cache_hit: false, evaluation_error: `LEDGER_UNREADABLE:${String(e?.message || e).slice(0, 120)}` }; }
  const evPath = eventsPath ? path.resolve(eventsPath) : `${abs}.events.jsonl`;
  try { eventsBytes = fs.readFileSync(evPath); } catch { /* absent events: still evaluable (durations NOT_EVALUATED) */ }
  const key = {
    ledger_sha256: sha256Hex(ledgerBytes),
    events_sha256: sha256Hex(eventsBytes),
    budget_ms: budgetMs,
  };
  const sidecarPath = `${abs}.evaluation.json`;
  if (!force && fs.existsSync(sidecarPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
      if (prev?.key?.ledger_sha256 === key.ledger_sha256 && prev?.key?.events_sha256 === key.events_sha256 && prev?.key?.budget_ms === key.budget_ms && prev?.report) {
        return { report: prev.report, sidecar_path: sidecarPath, cache_hit: true, evaluation_error: null, key };
      }
    } catch { /* corrupt sidecar: recompute below */ }
  }
  let report; let evaluationError = null;
  try {
    report = evaluateBatchFile(abs, { eventsPath: eventsPath || undefined, budgetMs, registry, modelOf });
  } catch (e) {
    evaluationError = String(e?.message || e).slice(0, 300);
    report = {
      schema: 'cai-batch-evaluation-v1', conclusion: 'EVALUATION_FAILED',
      reason: evaluationError, overall: null, dimensions: {}, bottlenecks: [],
      improvement_workorder: null, tasks: [], groups: { by_module: {}, by_worker: {}, by_section: {} },
    };
  }
  const doc = {
    schema: AUTONOMY_LOOP_SCHEMA, kind: 'evaluation-sidecar',
    batch_id: report?.batch_id || null, key,
    generated_at: new Date().toISOString(), cache_hit: false,
    evaluation_error: evaluationError, report,
  };
  fs.writeFileSync(sidecarPath, JSON.stringify(doc, null, 2) + '\n');
  return { report, sidecar_path: sidecarPath, cache_hit: false, evaluation_error: evaluationError, key };
}

/* ------------------------------------------------------------------ *
 * Agent-task adapter: improvement tasks WITHOUT a `cmd:` run through *
 * the existing coding coordinator cycle. The improvement task text   *
 * becomes the coding request; the caller supplies diffText (produced *
 * by their own agent/model step OUTSIDE this module — no inference   *
 * here) and an authorizeDispatch ALLOW. Denied cycle => the task     *
 * fails closed as UNKNOWN (never fake success).                      *
 * ------------------------------------------------------------------ */

export function makeImprovementAgentExecutor({ root, workspaceRoot, authorizeDispatch, proposeDiff, runTests = true, timeoutMs = 300000, policyDispatch = null, evidenceStageDir = null } = {}) {
  if (!root || !workspaceRoot) throw new Error('makeImprovementAgentExecutor requires root + workspaceRoot');
  if (typeof proposeDiff !== 'function') throw new Error('makeImprovementAgentExecutor requires proposeDiff(task) -> {diffText, files?, title?, testCommand?}');
  return async function improvementAgentExecutor(task) {
    let proposal;
    try { proposal = await proposeDiff(task); }
    catch (e) { return { ok: false, unknown: true, reason: `PROPOSE_DIFF_FAILED:${String(e?.message || e).slice(0, 120)}` }; }
    if (!proposal || typeof proposal !== 'object') return { ok: false, unknown: true, reason: 'PROPOSE_DIFF_INVALID' };
    const files = Array.isArray(proposal.files) && proposal.files.length ? proposal.files : (task.file_ownership || []);
    if (!files.length) return { ok: false, unknown: true, reason: 'AGENT_TASK_NO_FILES' };
    // Batch tasks carry title/description/acceptance_criteria (WS701
    // decompose); support those plus loose {text, acceptance} shapes.
    const acceptanceText = task.acceptance_criteria || task.acceptance || '';
    const request = {
      id: String(task.task_id || 'IMP').replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64),
      title: String(proposal.title || task.title || task.text || task.task_id || 'improvement').slice(0, 200),
      description: String(task.description || task.text || acceptanceText || task.task_id || 'improvement task').slice(0, 2000),
      files,
      testCommand: proposal.testCommand || 'node --test target.test.mjs',
      ...(acceptanceText ? { acceptance: String(acceptanceText).slice(0, 1000) } : {}),
    };
    const cycle = await runCodingCoordinatorCycle({
      root, request, diffText: proposal.diffText ?? null,
      workspace: path.join(workspaceRoot, request.id),
      authorizeDispatch, runTests, timeoutMs,
      ...(policyDispatch ? { policyDispatch } : {}),
    });
    const outcome = outcomeOf(cycle);
    let evidence = evidenceOf(cycle);
    if (outcome === 'DONE_VERIFIED') {
      // The Batch Engine re-verifies evidence under ITS root (DF-3).
      // When a staging dir is configured (the loop passes its workDir),
      // copy the cycle artifacts there byte-identical so the engine's
      // re-hash passes on real files — never fabricate a hash.
      if (evidenceStageDir && evidence.length) {
        evidence = evidence.map((e) => {
          try {
            const src = path.resolve(e.path);
            const rel = path.relative(path.resolve(workspaceRoot), src);
            const destRel = rel.startsWith('..') ? path.basename(src) : rel;
            const dest = path.join(evidenceStageDir, destRel);
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.copyFileSync(src, dest);
            return { path: destRel, sha256: sha256Hex(fs.readFileSync(dest)) };
          } catch { return e; }
        });
      }
      return { ok: true, evidence, outputs: evidence.map((e) => e.path), note: 'coding-cycle DONE_VERIFIED (DF-3 evidence chain)' };
    }
    if (outcome === 'DENIED') return { ok: false, unknown: true, reason: 'AGENT_DENIED_BY_AUTHORIZER', outputs: [] };
    return { ok: false, unknown: true, reason: `AGENT_OUTCOME_${outcome || 'NONE'}`, outputs: [] };
  };
}

/** Gate check for a pre-flight authorization probe (documented, testable). */
export async function probeAuthorizer(authorizeDispatch, request = { requestId: 'ws706-probe' }) {
  if (typeof authorizeDispatch !== 'function') return { ok: false, reason: 'NO_AUTHORIZER' };
  const res = await authorizeDispatch(request);
  return { ok: isAuthorized(res), decision: res?.decision || null, reason: res?.reason || null };
}

/* ------------------------------------------------------------------ *
 * Before/after comparison + learning fold.                            *
 * ------------------------------------------------------------------ */

export function compareReports(before, after) {
  if (!before || !after || before.overall?.score == null || after.overall?.score == null) {
    return { comparable: false, reason: 'NOT_COMPARABLE', delta_overall: null };
  }
  const kinds = (r) => new Set((r.bottlenecks || []).map((b) => b.kind));
  const b = kinds(before); const a = kinds(after);
  const resolved = [...b].filter((k) => !a.has(k)).sort();
  const introduced = [...a].filter((k) => !b.has(k)).sort();
  return {
    comparable: true,
    before_score: before.overall.score, after_score: after.overall.score,
    delta_overall: Number((after.overall.score - before.overall.score).toFixed(2)),
    bottleneck_kinds_resolved: resolved, bottleneck_kinds_introduced: introduced,
  };
}

export function learnVerifiedImprovement(entries, { task, outcome, evidence = [], quality } = {}) {
  const verified = quality === 'VERIFIED' || (quality == null && outcome === 'DONE_VERIFIED' && (evidence || []).some((e) => e && typeof e.sha256 === 'string'));
  const exp = {
    taskType: String(task?.task_class || task?.worker || 'IMPROVEMENT').toUpperCase(),
    modelRef: task?.model_ref || null,
    capabilities: task?.required_capabilities || [],
    outcome, evidenceSha256: verified ? ((evidence || []).find((e) => e && typeof e.sha256 === 'string')?.sha256 || null) : null,
    at: new Date().toISOString(), source: 'automatic-loop',
    metrics: { repairsUsed: Math.max(0, (task?.attempt_count || 1) - 1) },
  };
  const r = recordExperience(entries, exp);
  return { ok: r.ok, reason: r.reason, entries: r.entries, record: r.record, quality: r.evaluation?.quality || null, counted_verified: verified };
}

/* ------------------------------------------------------------------ *
 * The improvement loop.                                              *
 * ------------------------------------------------------------------ */

function planFromWorkOrder(workorder, { batchId, ledgerPath }) {
  const { requirements, warnings } = parseWorkOrder(workorder.markdown);
  const { tasks, warnings: dw } = decomposeRequirements(requirements, { batchId });
  createBatchLedger(ledgerPath, { batchId, requirements, tasks });
  return { requirements, tasks, warnings: [...warnings, ...dw] };
}

export async function runImprovementLoop({
  ledgerPath, workDir,
  cyclesMax = 2, agentCallsMax = 4, wallClockMsMax = 600000,
  agentExecutor = null, shellExecutor = null,
  authorizerProbe = null, // async () => ({ok}) pre-flight; default: probe default authorizer via adapter if provided
  entries = [], registry = null, budgetMs = 60000,
  maxAttempts = 1, concurrency = 1,
  executeShell = true,
} = {}) {
  const started = Date.now();
  const report = {
    schema: AUTONOMY_LOOP_SCHEMA,
    ledger_path: path.resolve(ledgerPath),
    cycles: [], learning: { entries_before: entries.length, entries_after: entries.length, verified_learned: 0, rejected: 0 },
    conclusion: 'RUNNING', evaluations: [],
  };
  let nextEntries = entries;
  const budgetExhausted = () => cyclesMax <= 0 || agentCallsMax < 0 || (Date.now() - started) > wallClockMsMax;
  let prevReport = null;
  for (let cycle = 1; cycle <= cyclesMax; cycle++) {
    if ((Date.now() - started) > wallClockMsMax) { report.conclusion = 'STOPPED_BUDGET_EXHAUSTED'; break; }
    const ev = evaluateBatchSidecar(ledgerPath, { budgetMs, registry });
    const cyc = { cycle, cache_hit: ev.cache_hit, evaluation_error: ev.evaluation_error, batch_conclusion: ev.report?.conclusion || null, overall: ev.report?.overall?.score ?? null, bottlenecks: (ev.report?.bottlenecks || []).map((b) => b.kind) };
    report.evaluations.push({ cycle, sidecar: ev.sidecar_path, cache_hit: ev.cache_hit, conclusion: ev.report?.conclusion, overall: ev.report?.overall ?? null });
    if (ev.evaluation_error || !ev.report || ev.report.conclusion === 'BLOCKED' || ev.report.conclusion === 'NOT_EVALUATED') {
      cyc.decision = ev.evaluation_error ? 'EVALUATION_FAILED_STOP' : 'NOT_EVALUABLE_STOP';
      report.cycles.push(cyc);
      report.conclusion = cyc.decision === 'EVALUATION_FAILED_STOP' ? 'STOPPED_EVALUATION_FAILED' : 'STOPPED_NOT_EVALUABLE';
      break;
    }
    const wo = ev.report.improvement_workorder;
    // WS703 report carries task_count (tasks[] only in the generator's
    // return); "No bottlenecks detected" workorders have task_count 1
    // too — gate on bottleneck_count via the bottleneck list itself.
    const hasBottlenecks = (ev.report.bottlenecks || []).length > 0;
    if (!wo || !hasBottlenecks) {
      cyc.decision = 'NO_BOTTLENECKS';
      report.cycles.push(cyc);
      report.conclusion = prevReport ? 'COMPLETED_IMPROVED' : 'COMPLETED_NO_IMPROVEMENT_NEEDED';
      break;
    }
    if (agentCallsMax <= 0 && !executeShell) { cyc.decision = 'BUDGET_AGENT_CALLS'; report.cycles.push(cyc); report.conclusion = 'STOPPED_BUDGET_EXHAUSTED'; break; }
    // Plan the improvement batch (WS701) — source ledger untouched.
    const impBatchId = wo.batch_id || `IMP-${cycle}-${ev.report.batch_id || 'BATCH'}`;
    const impLedger = path.join(workDir, `${impBatchId}-ledger.json`);
    fs.mkdirSync(workDir, { recursive: true });
    const planned = planFromWorkOrder(wo, { batchId: impBatchId, ledgerPath: impLedger });
    const tasks = planned.tasks;
    const hasAgentTasks = tasks.some((t) => !t.command);
    const hasShellTasks = tasks.some((t) => t.command);
    cyc.improvement = { batch_id: impBatchId, ledger: impLedger, tasks: tasks.length, agent_tasks: tasks.filter((t) => !t.command).length, shell_tasks: tasks.filter((t) => t.command).length };
    if (hasAgentTasks && !agentExecutor) {
      cyc.decision = 'AGENT_EXECUTOR_REQUIRED_STOP';
      report.cycles.push(cyc);
      report.conclusion = 'STOPPED_AGENT_EXECUTOR_REQUIRED';
      break;
    }
    // Pre-flight authorizer probe for agent tasks (documented gate).
    if (hasAgentTasks && authorizerProbe) {
      const probe = await authorizerProbe(tasks.find((t) => !t.command));
      cyc.authorizer_probe = probe;
      if (!probe.ok) {
        // Still attempt the batch: the cycle itself DENYs fail-closed and
        // the task lands UNKNOWN — governance stop, reported honestly.
        cyc.decision = 'AUTHORIZER_DENY_WILL_FAIL_CLOSED';
      }
    }
    if (agentCallsMax <= 0 && hasAgentTasks) { cyc.decision = 'BUDGET_AGENT_CALLS'; report.cycles.push(cyc); report.conclusion = 'STOPPED_BUDGET_EXHAUSTED'; break; }
    // WS792 migration: without an injected shell executor, shell tasks use
    // the unified policy — staged (ledger-staged, materialized inputs)
    // when the improvement batch is contract-complete, else legacy direct.
    // Shell-only cycles omit the executor so runBatch records the policy
    // event itself (STAGED_DEFAULT / LEGACY_DIRECT_DEFAULT).
    const defaultShellExecutor = () => makePolicyExecutorForLedger(impLedger, workDir);
    const executor = hasShellTasks && !hasAgentTasks
      ? (shellExecutor || undefined)
      : async (task, ctx) => {
          if (task.command) {
            const sh = shellExecutor || defaultShellExecutor();
            return sh(task, ctx);
          }
          if (!agentExecutor) return { ok: false, unknown: true, reason: 'AGENT_EXECUTOR_NOT_CONFIGURED' };
          agentCallsMax -= 1;
          return agentExecutor(task, ctx);
        };
    const evidenceRoot = workDir;
    const run = await runBatch({ ledgerPath: impLedger, executor, concurrency, maxAttempts, evidenceRoot });
    const verification = verifyBatch(impLedger);
    cyc.improvement.conclusion = verification.conclusion;
    cyc.improvement.stats = run.stats;
    // Learn ONLY verified outcomes (DF-3 evidence re-checked by engine).
    const impLedgerObj = loadBatchLedger(impLedger);
    for (const t of impLedgerObj.tasks) {
      const isVerified = t.state === 'DONE_VERIFIED' && (t.evidence || []).length > 0;
      const l = learnVerifiedImprovement(nextEntries, {
        task: t, outcome: isVerified ? 'DONE_VERIFIED' : (t.state === 'FAILED' ? 'FAILED' : 'UNKNOWN'),
        evidence: t.evidence || [], quality: isVerified ? 'VERIFIED' : undefined,
      });
      if (l.ok) { nextEntries = l.entries; if (l.counted_verified) report.learning.verified_learned += 1; }
      else report.learning.rejected += 1;
    }
    report.learning.entries_after = nextEntries.length;
    // Before/after: re-evaluate the SOURCE batch is pointless (source
    // untouched) — compare source report vs improvement-batch report.
    const afterEv = evaluateBatchSidecar(impLedger, { budgetMs, registry });
    cyc.comparison = compareReports(ev.report, afterEv.report);
    cyc.decision = verification.conclusion === 'DONE_VERIFIED' ? 'IMPROVED_VERIFIED' : 'IMPROVEMENT_INCOMPLETE';
    report.cycles.push(cyc);
    prevReport = afterEv.report;
    if (verification.conclusion !== 'DONE_VERIFIED') {
      report.conclusion = 'STOPPED_IMPROVEMENT_INCOMPLETE';
      break;
    }
    report.conclusion = 'COMPLETED_IMPROVED';
    // loop continues if budget remains and bottlenecks persist in source
    // (source is immutable, so usually stops next cycle on cache+same WO;
    // break to avoid re-executing the same improvement batch idempotently)
    break;
  }
  if (report.conclusion === 'RUNNING') report.conclusion = 'STOPPED_BUDGET_EXHAUSTED';
  report.entries = nextEntries;
  report.model_intelligence = learnModelIntelligence(nextEntries, { registry });
  report.wall_clock_ms = Date.now() - started;
  report.authorization = { granted: false, decision: 'NOT_GRANTED', note: 'loop is proposal+execution under existing gates; agent dispatch still requires an authorized authorizeDispatch ALLOW' };
  return report;
}

/* ------------------------------------------------------------------ *
 * CLI helpers (used by batch-run.mjs `loop`).                         *
 * ------------------------------------------------------------------ */

export function loopSummary(report) {
  return {
    conclusion: report.conclusion,
    cycles: (report.cycles || []).map((c) => ({
      cycle: c.cycle, decision: c.decision, overall: c.overall,
      bottlenecks: c.bottlenecks,
      improvement: c.improvement ? { batch_id: c.improvement.batch_id, conclusion: c.improvement.conclusion, tasks: c.improvement.tasks } : null,
      comparison: c.comparison || null,
    })),
    learning: report.learning,
  };
}
