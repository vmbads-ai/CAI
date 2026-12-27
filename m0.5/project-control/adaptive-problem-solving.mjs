// CAI-WORK-704 — Adaptive Problem Solving & Evidence-Based Strategy
// Optimization.
//
// Sits ON TOP of the WS701-703 stack, reusing its contracts instead of
// duplicating them:
//   * difficulty signals come from the batch ledger + JSONL event log
//     (same counters WS703's evaluatePipeline already derives),
//   * UNKNOWN proof reuses WS702 classifyInterrupted (checkpoint
//     verify-before-retry), never a second recovery path,
//   * model-backed strategies are ranked/filtered by WS640
//     selectModelForTask / checkModelUsable (FREE+AVAILABLE+verified
//     capabilities only; PAID/UNKNOWN/unregistered are excluded, never
//     assumed safe),
//   * learning folds outcomes through the WS675/676 adaptive-experience
//     guards (recordExperience/summarizeExperience/updatePolicy):
//     unverified "successes" are REPORTED/UNVERIFIED and can never win
//     a selection or become policy,
//   * the winning strategy is executed as an ordinary WS701 batch
//     (parse -> decompose -> createBatchLedger -> runBatch -> verify),
//     in its own ledger — the source batch is never mutated.
//
// Hard boundaries: no new coordinator/scheduler/router/ledger/queue/
// fallback/event bus; no inference (model strategies are *selected*,
// never invoked here); experiments run only inside per-strategy
// sandbox directories under a caller-chosen root; budgets (strategy
// count, experiment count) are hard caps; when no strategy produces
// VERIFIED evidence inside the sandbox, the solver STOPS and reports
// NO_SAFE_SOLUTION instead of guessing.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { classifyInterrupted } from './batch-continuity.mjs';
import { evaluatePipeline, parseEvents, TERMINAL_STATES } from './evaluation-engine.mjs';
import { evaluateExperience, recordExperience, summarizeExperience, updatePolicy } from './adaptive-experience.mjs';
import { selectModelForTask, checkModelUsable } from './model-registry.mjs';
import { validateLocalEvidenceArtifacts } from './result-schema.mjs';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';
import { createBatchLedger } from './batch-ledger.mjs';
import { runBatch } from './batch-engine.mjs';
import { loadBatchLedger, verifyBatch } from './batch-ledger.mjs';

export const AUTONOMY_SCHEMA = 'cai-adaptive-problem-solving-v1';
const SHA256_RE = /^[a-f0-9]{64}$/i;
const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const isTerminal = (t) => TERMINAL_STATES.includes(t?.state);

/** Documented difficulty thresholds (test-locked). */
export const DIFFICULTY_RULES = Object.freeze({
  failed_terminal: 'FAILED is terminal-failure: always HARD (budget exhausted without success).',
  unknown_unproven: 'UNKNOWN without a VALID checkpoint proof (WS702 classifyInterrupted) is HARD: outcome unknowable without verification.',
  blocked_terminal: 'BLOCKED terminal is HARD: an external condition must be named, not retried.',
  retry_heavy: 'DONE_VERIFIED/FAILED/BLOCKED/UNKNOWN with attempt_count >= 3 is HARD (repeated failure before any outcome).',
  invalid_shape_repeat: '>= 2 TASK_INVALID_SHAPE events for the task is HARD (result-contract problem, not transient).',
  recovery_repeat: '>= 2 BATCH_RECOVERED_TASK events is HARD (hang/timeout/lease instability).',
  long_duration: 'last claim->terminal duration > 3x batch median AND > 60s floor is HARD (oversized/slow).',
  done_without_evidence: 'DONE_VERIFIED with no evidence is HARD (DF-3 violation: outcome unprovable).',
});

export const ROOT_CAUSE_RULES = Object.freeze({
  precedence: 'MISSING_EVIDENCE > INVALID_RESULT_CONTRACT > DEPENDENCY_BLOCKED > UNVERIFIED_OUTCOME > MODEL_OR_CAPABILITY > OVERSIZED_TASK > TRANSIENT_INFRA > EXECUTOR_FAILURE',
  MISSING_EVIDENCE: 'DONE_VERIFIED but evidence absent/empty — the recorded success is unprovable.',
  INVALID_RESULT_CONTRACT: 'Repeated TASK_INVALID_SHAPE events: the producer returns results the DF-3 validator rejects.',
  DEPENDENCY_BLOCKED: 'A dependency is not DONE_VERIFIED (FAILED/BLOCKED/UNKNOWN/missing), so this task can never legitimately complete.',
  UNVERIFIED_OUTCOME: 'UNKNOWN state: EXEC_TIMEOUT or executor-reported unknown; checkpoint proof absent/invalid (WS702).',
  MODEL_OR_CAPABILITY: 'Task attributes work to a model missing from the registry, or history shows capability/authorization denials.',
  OVERSIZED_TASK: 'Duration outlier vs batch median: work is too big/slow for one attempt.',
  TRANSIENT_INFRA: 'Network waits and/or crash recoveries dominate the history; failures correlate with infrastructure, not the task logic.',
  EXECUTOR_FAILURE: 'Executor returned failure reasons (COMMAND_EXIT_*, EXEC_FAILED) with attempts exhausted and no contract/infra pattern.',
});

/**
 * WS-A: difficulty detection over the whole ledger. A task is HARD if
 * any DIFFICULTY_RULES trigger fires; each trigger is kept as evidence.
 * Healthy DONE_VERIFIED tasks (1-2 attempts, evidence present) are never
 * flagged. Returns [{ task, signals[], difficulty }].
 */
export function detectDifficulty(ledger, { events = [], evidenceRoot = null, thresholds = {} } = {}) {
  const th = { retryAttempts: 3, invalidShape: 2, recovery: 2, durationVsMedian: 3, durationFloorMs: 60000, ...thresholds };
  const pipeline = evaluatePipeline(Array.isArray(events) ? events : parseEvents(events).events);
  const durations = Object.values(pipeline.per_task).filter((v) => Number.isFinite(v.last_duration_ms)).map((v) => v.last_duration_ms).sort((a, b) => a - b);
  const median = durations.length ? durations[Math.min(durations.length - 1, Math.ceil(durations.length / 2) - 1)] : null;
  const interrupted = classifyInterrupted(ledger || {}, { evidenceRoot });
  const unproven = new Set((interrupted.unknown_without_proof || []).map((x) => x.task_id));
  const hard = [];
  for (const task of ledger?.tasks || []) {
    const signals = [];
    const pt = pipeline.per_task[task.task_id] || {};
    if (task.state === 'DONE_VERIFIED' && !(task.evidence || []).length) signals.push('done_without_evidence');
    if (task.state === 'FAILED') signals.push('failed_terminal');
    if (task.state === 'UNKNOWN' && unproven.has(task.task_id)) signals.push('unknown_unproven');
    else if (task.state === 'UNKNOWN') signals.push('unknown_unproven'); // no root/proof info at all: still unproven
    if (task.state === 'BLOCKED') signals.push('blocked_terminal');
    if ((task.attempt_count || 0) >= th.retryAttempts && task.state !== 'DONE_VERIFIED') signals.push('retry_heavy');
    if ((pt.invalid_shape || 0) >= th.invalidShape) signals.push('invalid_shape_repeat');
    if ((pt.recovered || 0) >= th.recovery) signals.push('recovery_repeat');
    if (median !== null && Number.isFinite(pt.last_duration_ms) && pt.last_duration_ms > Math.max(th.durationVsMedian * median, th.durationFloorMs)) signals.push('long_duration');
    if (signals.length) hard.push({ task, signals: [...new Set(signals)], per_task: pt, median_duration_ms: median });
  }
  return { hard, pipeline, interrupted };
}

/**
 * WS-B: deterministic root-cause classification from recorded evidence
 * only (ledger fields, dependency states, WS702 interruption classes,
 * WS703 pipeline counters, history reasons). Primary cause follows the
 * documented precedence; every matched cause is listed with its
 * evidence, so a human can audit why the solver chose as it did.
 */
export function classifyRootCause(task, { ledger = null, pipeline = null, interrupted = null, registryIds = null } = {}) {
  const causes = [];
  const pt = pipeline?.per_task?.[task.task_id] || {};
  const byId = new Map((ledger?.tasks || []).map((t) => [t.task_id, t]));
  const badDeps = (task.dependencies || []).filter((d) => !byId.has(d) || byId.get(d).state !== 'DONE_VERIFIED');
  const historyText = (task.history || []).map((h) => `${h.event || ''}:${h.reason || h.detail || ''}`).join(' ');
  const unproven = (interrupted?.unknown_without_proof || []).some((x) => x.task_id === task.task_id);

  if (task.state === 'DONE_VERIFIED' && !(task.evidence || []).length)
    causes.push({ cause: 'MISSING_EVIDENCE', evidence: { state: task.state, evidence_count: 0 } });
  if ((pt.invalid_shape || 0) >= 1)
    causes.push({ cause: 'INVALID_RESULT_CONTRACT', evidence: { invalid_shape_events: pt.invalid_shape } });
  if (badDeps.length)
    causes.push({ cause: 'DEPENDENCY_BLOCKED', evidence: { unmet_dependencies: badDeps.map((d) => ({ dependency: d, state: byId.get(d)?.state || 'MISSING' })) } });
  if (task.state === 'UNKNOWN' || unproven)
    causes.push({ cause: 'UNVERIFIED_OUTCOME', evidence: { state: task.state, checkpoint: task.checkpoint ? 'PRESENT_UNPROVEN' : 'ABSENT', checkpoint_invalid_events: pt.checkpoint_invalid || 0 } });
  const modelRef = task.model_ref || null;
  const modelAbsent = modelRef && registryIds && !registryIds.has(modelRef) && !registryIds.has(String(modelRef).split('/').pop());
  const capDenied = /CAPABILITY|UNAUTHORIZED|NOT_AUTHORIZED|DENY/i.test(historyText);
  if (modelAbsent || capDenied)
    causes.push({ cause: 'MODEL_OR_CAPABILITY', evidence: { model_ref: modelRef, registered: modelRef ? !modelAbsent : null, capability_denial_in_history: capDenied } });
  if (Number.isFinite(pt.last_duration_ms) && pt.last_duration_ms > 180000)
    causes.push({ cause: 'OVERSIZED_TASK', evidence: { last_duration_ms: pt.last_duration_ms } });
  if ((pt.network_wait || 0) >= 1 || (pt.recovered || 0) >= 1 || /EXEC_TIMEOUT|NETWORK/i.test(historyText))
    causes.push({ cause: 'TRANSIENT_INFRA', evidence: { network_wait_events: pt.network_wait || 0, recovery_events: pt.recovered || 0 } });
  if (!causes.length)
    causes.push({ cause: 'EXECUTOR_FAILURE', evidence: { state: task.state, attempt_count: task.attempt_count || 0, history_tail: (task.history || []).slice(-3).map((h) => h.event) } });

  const order = ['MISSING_EVIDENCE', 'INVALID_RESULT_CONTRACT', 'DEPENDENCY_BLOCKED', 'UNVERIFIED_OUTCOME', 'MODEL_OR_CAPABILITY', 'OVERSIZED_TASK', 'TRANSIENT_INFRA', 'EXECUTOR_FAILURE'];
  const primary = order.find((c) => causes.some((x) => x.cause === c)) || causes[0].cause;
  return { primary, causes };
}

const STRATEGY_TEMPLATES = {
  MISSING_EVIDENCE: [
    { kind: 'evidence-restore', name: 'Re-derive the artifact and attach checksum evidence', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Re-run the producing command and record a DF-3 artifact; never fabricate a hash.' },
    { kind: 'honest-revert', name: 'Revert to non-terminal and re-execute under the engine', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Downgrade DONE_VERIFIED to READY so the engine re-verifies honestly.' },
  ],
  INVALID_RESULT_CONTRACT: [
    { kind: 'contract-fix', name: 'Fix the producer to return schema-valid results', sideEffectRisk: 'medium', needsModel: false, command: null, note: 'Result must pass validateCompletionResult (DF-3) on the first attempt.' },
    { kind: 'simplify-artifact', name: 'Produce a minimal valid evidence artifact', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Shrink output shape so the validator accepts it; content requirements unchanged.' },
  ],
  DEPENDENCY_BLOCKED: [
    { kind: 'sequence-deps-first', name: 'Execute unmet dependencies first, then this task', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Re-plan with dependencies as preceding tasks in the same batch.' },
    { kind: 'owner-waiver', name: 'Request Owner waiver for the blocked dependency', sideEffectRisk: 'high', needsModel: false, command: null, note: 'Requires Owner decision; never auto-selected.' },
  ],
  UNVERIFIED_OUTCOME: [
    { kind: 'verify-replay', name: 'Verify checkpoint/evidence, replay idempotently if valid', sideEffectRisk: 'low', needsModel: false, command: null, note: 'WS702 path: valid checkpoint -> complete without re-executing side effects.' },
    { kind: 'manual-verify', name: 'Manually verify the side effect, then record the outcome', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Human/operator inspection of the produced artifact before any retry.' },
  ],
  MODEL_OR_CAPABILITY: [
    { kind: 'model-swap', name: 'Swap to an eligible registered model (WS640 selection)', sideEffectRisk: 'medium', needsModel: true, command: null, note: 'Only FREE+AVAILABLE models with verified capabilities are eligible.' },
    { kind: 'capability-restrict', name: 'Restrict required capabilities to the verified set', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Drop unverifiable requirements instead of shopping for a model.' },
  ],
  OVERSIZED_TASK: [
    { kind: 'split-task', name: 'Split into smaller sequential tasks', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Each piece completes within one attempt budget.' },
    { kind: 'raise-budget', name: 'Raise the per-attempt time budget for this task', sideEffectRisk: 'medium', needsModel: false, command: null, note: 'Only with a measured duration profile, never blindly.' },
  ],
  TRANSIENT_INFRA: [
    { kind: 'precheck-fix', name: 'Preflight the transient cause, then run the original command', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Warm-up/precheck step absorbs the transient failure mode.' },
    { kind: 'retry-backoff', name: 'Retry with durable exponential backoff', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Engine-native retry; bounded by attempt budget.' },
  ],
  EXECUTOR_FAILURE: [
    { kind: 'precheck-fix', name: 'Preflight (warm the transient precondition) + run the original command', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Isolate whether the failure is environmental before changing logic. In the sandbox runner this executes the task command prefixed with a precondition warmup (touch ready.flag / mkdir out).' },
    { kind: 'split-task', name: 'Split the task at the failure point', sideEffectRisk: 'low', needsModel: false, command: null, note: 'Smaller steps expose the failing sub-step.' },
    { kind: 'model-backed', name: 'Delegate to an eligible registered model', sideEffectRisk: 'medium', needsModel: true, command: null, note: 'Model must pass WS640 usability (FREE, AVAILABLE, verified caps).' },
  ],
};

/**
 * WS-C: generate materially different strategies for the primary root
 * cause, filtered by hard safety rules:
 *  - Owner-dependent strategies (sideEffectRisk 'high') are listed but
 *    marked autoExecutable=false and can never be selected.
 *  - Model-backed strategies require an eligible model from WS640
 *    selectModelForTask (verified capabilities, FREE cost, AVAILABLE);
 *    with no registry or no eligible model they are excluded with the
 *    reason recorded — never silently assumed usable.
 *  - The list is capped at maxStrategies (budget).
 */
export function generateStrategies(task, rootCause, { registry = null, models = null, maxStrategies = 4, taskType = null } = {}) {
  const cap = Math.max(1, Math.min(8, maxStrategies | 0 || 4));
  const templates = STRATEGY_TEMPLATES[rootCause] || STRATEGY_TEMPLATES.EXECUTOR_FAILURE;
  const modelRows = models || (registry ? (Array.isArray(registry) ? registry : registry.models || registry.entries || []) : null);
  const excluded = [];
  const strategies = [];
  for (const t of templates) {
    const s = {
      id: `${t.kind}`, kind: t.kind, name: t.name, root_cause: rootCause,
      description: t.note, side_effect_risk: t.sideEffectRisk,
      needs_model: !!t.needsModel, model_ref: null, command: t.command || null,
      auto_executable: t.sideEffectRisk !== 'high',
    };
    if (t.needsModel) {
      if (!modelRows) { excluded.push({ kind: t.kind, reason: 'NO_REGISTRY_SUPPLIED' }); continue; }
      const sel = selectModelForTask(modelRows, {
        taskType: taskType || task.task_class || 'CODING',
        requiredCapabilities: task.required_capabilities || [],
        nowIso: new Date().toISOString(),
      });
      if (!sel.selected) { excluded.push({ kind: t.kind, reason: `NO_ELIGIBLE_MODEL:${(sel.ranked[0]?.reasons || ['UNKNOWN']).join(',')}` }); continue; }
      s.model_ref = sel.selected.ref;
      s.model_selection = { reliability: sel.selected.reliability, context_limit: sel.selected.context_limit };
    }
    if (strategies.length >= cap) {
      // Budget transparency: candidates dropped by the cap are recorded
      // (never silently skipped) so raising maxStrategies is auditable.
      excluded.push({ kind: t.kind, reason: 'STRATEGY_BUDGET_EXHAUSTED' });
      continue;
    }
    strategies.push(s);
  }
  return { strategies: strategies.slice(0, cap), excluded, budget: { max_strategies: cap } };
}

/**
 * Default experiment runner: executes natively, no model injection.
 * Shell strategies run their command inside the sandbox dir; other
 * kinds run the task's own command (when present) in the sandbox.
 * Returns the engine-shaped result { ok, evidence, outputs, reason }.
 */
export function makeSandboxShellRunner({ executorCmdTimeoutMs = 30000 } = {}) {
  return async (task, strategy, sandboxDir) => {
    let cmd = strategy.command || null;
    if (!cmd && task.command) {
      // Strategy-aware default: precheck-fix warms the common transient
      // preconditions (flag file + out dir) before the original command;
      // every other kind replays the original command unchanged, so the
      // experiment isolates exactly the strategy's difference.
      cmd = strategy.kind === 'precheck-fix'
        ? `mkdir -p out && touch out/ready.flag && ${task.command}`
        : task.command;
    }
    if (!cmd) return { ok: false, reason: 'NO_EXECUTABLE_COMMAND' };
    const res = spawnSync('sh', ['-c', cmd], { cwd: sandboxDir, timeout: executorCmdTimeoutMs, encoding: 'utf8' });
    const rel = 'experiment.log';
    const content = `${res.stdout || ''}${res.stderr || ''}\n[exit=${res.status}]\n`;
    fs.writeFileSync(path.join(sandboxDir, rel), content);
    const ok = res.status === 0;
    return {
      ok, reason: ok ? null : `EXIT_${res.status}`,
      evidence: ok ? [{ path: rel, sha256: sha256(path.join(sandboxDir, rel)) }] : [],
      outputs: [rel],
    };
  };
}

function firstEvidenceSha(result) {
  const ev = (result?.evidence || []).find((e) => e && typeof e.sha256 === 'string' && SHA256_RE.test(e.sha256));
  return ev ? String(ev.sha256).toLowerCase() : null;
}

/**
 * WS-D: run controlled experiments — one sandbox directory per
 * strategy under `root`, hard-capped by maxExperiments. Evidence is
 * re-verified with the WS700 DF-3 validators against the sandbox dir;
 * artifacts outside the sandbox (or missing/tampered) score REPORTED,
 * never VERIFIED. Auto-execution safety: high-risk strategies are
 * skipped (recorded), never run.
 */
export async function runExperiments({ root, task, strategies, runner, maxExperiments = 4, timeoutMs = 30000 } = {}) {
  if (!runner) throw new Error('runExperiments requires a runner');
  const budget = Math.max(0, Math.min(16, maxExperiments | 0 || 0));
  const results = [];
  const skipped = [];
  fs.mkdirSync(root, { recursive: true });
  for (const s of strategies) {
    // Safety first: a high-risk strategy is recorded as skipped for
    // safety regardless of budget position — never re-labeled by budget.
    if (!s.auto_executable) { skipped.push({ strategy: s.kind, reason: 'NOT_AUTO_EXECUTABLE', side_effect_risk: s.side_effect_risk }); continue; }
    if (results.length >= budget) { skipped.push({ strategy: s.kind, reason: 'EXPERIMENT_BUDGET_EXHAUSTED' }); continue; }
    const dir = path.join(root, `exp-${s.kind}`);
    fs.mkdirSync(dir, { recursive: true });
    const started = Date.now();
    let raw;
    try {
      raw = await Promise.race([
        Promise.resolve().then(() => runner(task, s, dir)),
        new Promise((_, rej) => setTimeout(() => rej(new Error('EXPERIMENT_TIMEOUT')), Math.max(1, timeoutMs))),
      ]);
    } catch (e) { raw = { ok: false, reason: String(e?.message || e) }; }
    let quality = 'UNVERIFIED'; let evReasons = [];
    if (raw?.ok) {
      const check = validateLocalEvidenceArtifacts({ root: dir, evidence: raw.evidence || [], readFile: (p) => fs.readFileSync(p) });
      if (check.ok) quality = 'VERIFIED'; else { quality = 'REPORTED'; evReasons = check.reasons; }
    }
    const exp = evaluateExperience({ outcome: raw?.ok ? 'DONE_VERIFIED' : 'FAILED', evidenceSha256: firstEvidenceSha(raw) });
    results.push({
      strategy: s.kind, name: s.name, kind: s.kind, sandbox: dir,
      ok: !!raw?.ok, reason: raw?.reason || null,
      quality: quality === 'VERIFIED' ? 'VERIFIED' : exp.quality,
      evidence_reasons: evReasons,
      evidence: (raw?.evidence || []).map((e) => ({ path: e.path, sha256: e.sha256 })),
      duration_ms: Date.now() - started,
      model_ref: s.model_ref || null,
    });
  }
  return { results, skipped, budget: { max_experiments: budget } };
}

/**
 * WS-E: evidence-based selection. Only experiments with VERIFIED
 * evidence (DF-3 re-checked in the sandbox) and auto-executable safety
 * can win. Ranking: learned reliability for the strategy's taskType
 * (summarizeExperience over prior+recorded entries), then duration.
 * `unverifiedPositives` (ok:true but not VERIFIED) are counted and can
 * never win — the learning guard rejects them by construction.
 */
export function selectBestStrategy(experimentResults, { entries = [] } = {}) {
  const summary = summarizeExperience(entries);
  const reliabilityOf = (kind) => summary.byTaskType[`STRATEGY:${kind}`]?.reliability ?? 0;
  const candidates = [];
  const rejected = [];
  for (const r of experimentResults || []) {
    if (r.quality === 'VERIFIED') candidates.push(r);
    else rejected.push({ strategy: r.kind, quality: r.quality, reason: r.ok ? 'UNVERIFIED_POSITIVE_CANNOT_WIN' : (r.reason || 'NOT_VERIFIED') });
  }
  candidates.sort((a, b) =>
    reliabilityOf(b.kind) - reliabilityOf(a.kind) ||
    a.duration_ms - b.duration_ms ||
    a.kind.localeCompare(b.kind));
  const winner = candidates[0] || null;
  return {
    decision: winner ? 'SELECTED' : 'NO_SAFE_SOLUTION',
    winner: winner ? winner.kind : null,
    winner_result: winner,
    ranked: candidates.map((c) => c.kind),
    rejected,
    note: winner
      ? 'Selected on VERIFIED sandbox evidence; unverified positives cannot win.'
      : 'No strategy produced VERIFIED evidence within budget; stopping safely instead of guessing.',
  };
}

/**
 * WORK908 deterministic repair execution (existing module, no new engine).
 *
 * Contract: the caller supplies an explicit operation {file, find, replace}
 * for a FAILED/BLOCKED task. The repair may publish ONLY when every gate
 * passes: root-cause/strategy context is recorded, no model dispatch is
 * requested, the target is exactly in the task's declared file_ownership,
 * the target is a regular non-symlink text file inside the work root, the
 * find string occurs exactly the declared number of times, and the
 * validation command (every segment allowlisted) passes in a sandbox copy
 * first. Publish re-checks the original hash (TOCTOU guard), backs up the
 * original under .cai-repair/<id>/backup, writes atomically, and rolls back
 * all files from backup if any publish step fails. Raw find/replace strings
 * are never stored in the report (hashes/lengths only).
 */
export const REPAIR_SCHEMA = 'cai-deterministic-repair-v1';
const REPAIR_FORBIDDEN_BASENAMES = new Set(['TASK-LEDGER.json', 'lock.js', 'wal.js']);
const sha256Text = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

function normalizeRepairRelPath(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim().replace(/\\/g, '/');
  if (!raw || raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw)) return null;
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!parts.length) return null; parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

function countTextOccurrences(haystack, needle) {
  if (!needle) return 0;
  let n = 0; let i = 0;
  while ((i = haystack.indexOf(needle, i)) >= 0) { n += 1; i += needle.length; }
  return n;
}

function repairValidationCommandCheck(command, allowedPrefixes) {
  if (typeof command !== 'string' || !command.trim()) return { ok: false, reason: 'VALIDATION_COMMAND_REQUIRED' };
  if (/[\r\n]/.test(command) || command.includes('$(') || command.includes('`') || /(^|\s)\.\.\//.test(command)) {
    return { ok: false, reason: 'VALIDATION_COMMAND_REJECTED' };
  }
  const segments = command.split(/&&|\|\||;/).map((s) => s.trim()).filter(Boolean);
  if (!segments.length) return { ok: false, reason: 'VALIDATION_COMMAND_REQUIRED' };
  const allowed = new Set((allowedPrefixes || []).map((p) => String(p).trim().replace(/^\.\//, '')).filter(Boolean));
  for (const seg of segments) {
    const first = seg.split(/\s+/)[0].replace(/^\.\//, '');
    if (!allowed.has(first)) return { ok: false, reason: `VALIDATION_PREFIX_NOT_ALLOWED:${first}` };
  }
  return { ok: true };
}

function copyRepairPath(rootAbs, rel, sandboxAbs, state) {
  const src = path.join(rootAbs, ...rel.split('/'));
  let st;
  try { st = fs.lstatSync(src); } catch { return 'missing'; }
  if (st.isSymbolicLink()) throw new Error(`SYMLINK_REJECTED:${rel}`);
  const dst = path.join(sandboxAbs, ...rel.split('/'));
  if (st.isFile()) {
    state.files += 1; state.bytes += st.size;
    if (state.files > 5000 || state.bytes > 64 * 1024 * 1024) throw new Error('SANDBOX_COPY_BUDGET_EXCEEDED');
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    return 'copied';
  }
  if (st.isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const name of fs.readdirSync(src).sort()) copyRepairPath(rootAbs, `${rel}/${name}`, sandboxAbs, state);
    return 'copied';
  }
  throw new Error(`UNSUPPORTED_FILE_TYPE:${rel}`);
}

function writeRepairFileAtomic(abs, content, mode) {
  const tmp = `${abs}.repair-tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, content);
  if (Number.isFinite(mode)) fs.chmodSync(tmp, mode & 0o7777);
  fs.renameSync(tmp, abs);
}

export async function executeDeterministicRepair({
  root, ledger, operations, allowedCommandPrefixes = [], timeoutMs = 30000, repairId = null,
} = {}) {
  const rootAbs = path.resolve(root || '.');
  const repairIdSafe = String(repairId || `repair-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`)
    .replace(/[^A-Za-z0-9_.-]+/g, '-').slice(0, 80) || 'repair';
  const repairDirAbs = path.join(rootAbs, '.cai-repair', repairIdSafe);
  const sandboxAbs = path.join(repairDirAbs, 'sandbox');
  const backupAbs = path.join(repairDirAbs, 'backup');
  const relRepairDir = `.cai-repair/${repairIdSafe}`;
  const report = {
    schema: REPAIR_SCHEMA, ok: false, decision: 'BLOCKED', repair_id: repairIdSafe,
    started_at: new Date().toISOString(), root: '.', repair_dir: relRepairDir,
    sandbox_dir: `${relRepairDir}/sandbox`, backup_dir: `${relRepairDir}/backup`,
    report_path: `${relRepairDir}/repair-report.json`,
    authorization: {
      decision: 'NOT_GRANTED',
      scope: 'deterministic caller-supplied patch within declared task ownership; no model dispatch',
    },
    operations: [], validations: [], reasons: [],
  };
  const finish = (ok, decision, reasons = []) => {
    report.ok = ok; report.decision = decision;
    if (reasons.length) report.reasons = reasons;
    report.finished_at = new Date().toISOString();
    try {
      fs.mkdirSync(repairDirAbs, { recursive: true });
      fs.writeFileSync(path.join(repairDirAbs, 'repair-report.json'), `${JSON.stringify(report, null, 2)}\n`);
    } catch { /* report persistence is best-effort on early failures; result still returned */ }
    return report;
  };
  try {
    fs.mkdirSync(sandboxAbs, { recursive: true });
    fs.mkdirSync(backupAbs, { recursive: true });
  } catch (e) {
    return finish(false, 'BLOCKED', [`REPAIR_DIR_FAILED:${e.message}`]);
  }
  if (!ledger || !Array.isArray(ledger.tasks)) return finish(false, 'BLOCKED', ['LEDGER_REQUIRED']);
  const rawOps = Array.isArray(operations) ? operations
    : (operations && Array.isArray(operations.operations) ? operations.operations
      : (operations && typeof operations === 'object' ? [operations] : []));
  if (!rawOps.length) return finish(false, 'BLOCKED', ['REPAIR_PLAN_REQUIRED']);

  const byId = new Map(ledger.tasks.map((t) => [t.task_id, t]));
  const byReq = new Map();
  for (const t of ledger.tasks) if (t.requirement_ref && !byReq.has(t.requirement_ref)) byReq.set(t.requirement_ref, t);
  const prepared = [];
  const prepReasons = [];

  for (const [idx, opRaw] of rawOps.entries()) {
    const op = opRaw && typeof opRaw === 'object' ? opRaw : {};
    const fileNorm = normalizeRepairRelPath(op.file);
    let task = (op.task_id && byId.get(op.task_id))
      || (op.requirement_ref && byReq.get(op.requirement_ref))
      || (op.task_suffix ? [...byId.values()].find((t) => String(t.task_id).endsWith(String(op.task_suffix))) : null)
      || null;
    if (!task && fileNorm) {
      const matches = [...byId.values()].filter((t) => ['FAILED', 'BLOCKED'].includes(t.state)
        && (t.file_ownership || []).map(normalizeRepairRelPath).includes(fileNorm));
      if (matches.length === 1) task = matches[0];
    }
    const rec = {
      index: idx, id: op.id || null, task_id: task?.task_id || op.task_id || null,
      file: fileNorm || String(op.file || ''),
      find_sha256: typeof op.find === 'string' ? sha256Text(op.find) : null,
      find_length: typeof op.find === 'string' ? op.find.length : null,
      replace_sha256: typeof op.replace === 'string' ? sha256Text(op.replace) : null,
      replace_length: typeof op.replace === 'string' ? op.replace.length : null,
      reasons: [],
    };
    report.operations.push(rec);
    const reject = (reason) => { rec.reasons.push(reason); prepReasons.push(`${rec.task_id || `op${idx}`}:${reason}`); };
    if (!task) { reject('TASK_NOT_FOUND'); continue; }
    const classification = classifyRootCause(task, { ledger });
    rec.root_cause_primary = classification.primary;
    rec.causes = classification.causes.map((c) => c.cause);
    rec.strategies = generateStrategies(task, classification.primary, {}).strategies
      .filter((s) => s.auto_executable).map((s) => s.kind);
    if (!['FAILED', 'BLOCKED'].includes(task.state)) reject('TASK_NOT_FAILED_OR_BLOCKED');
    if (op.needs_model === true) reject('MODEL_DISPATCH_NOT_GRANTED');
    if (op.root_cause && op.root_cause !== classification.primary && !rec.causes.includes(op.root_cause)) reject('ROOT_CAUSE_MISMATCH');
    let targetAbs = null; let beforeContent = null; let beforeStat = null;
    if (!fileNorm) {
      reject('PATH_INVALID');
    } else {
      const base = path.posix.basename(fileNorm);
      const forbidden = REPAIR_FORBIDDEN_BASENAMES.has(base)
        || fileNorm.split('/').includes('.git')
        || fileNorm.split('/')[0] === '.cai-repair'
        || fileNorm.endsWith('.events.jsonl');
      if (forbidden) reject('FORBIDDEN_PATH');
      const owned = (task.file_ownership || []).map(normalizeRepairRelPath);
      if (!owned.includes(fileNorm)) reject('OWNERSHIP_NOT_DECLARED');
      targetAbs = path.join(rootAbs, ...fileNorm.split('/'));
      if (!targetAbs.startsWith(rootAbs + path.sep)) reject('PATH_OUTSIDE_ROOT');
    }
    const occurrences = op.occurrences === undefined ? 1 : Number(op.occurrences);
    if (!Number.isInteger(occurrences) || occurrences < 1 || occurrences > 10) reject('OCCURRENCES_INVALID');
    if (typeof op.find !== 'string' || !op.find) reject('FIND_REQUIRED');
    if (op.replace !== undefined && typeof op.replace !== 'string') reject('REPLACE_INVALID');
    const validationCommand = op.validation_command || op.validationCommand || op.test_command || op.testCommand || task.command || null;
    const vcheck = repairValidationCommandCheck(validationCommand, allowedCommandPrefixes);
    if (!vcheck.ok) reject(vcheck.reason);
    if (fileNorm && targetAbs && !rec.reasons.length) {
      try {
        beforeStat = fs.lstatSync(targetAbs);
        if (beforeStat.isSymbolicLink() || !beforeStat.isFile()) reject('TARGET_NOT_REGULAR_FILE');
      } catch { reject('TARGET_MISSING'); }
    }
    if (fileNorm && targetAbs && !rec.reasons.length) {
      beforeContent = fs.readFileSync(targetAbs, 'utf8');
      if (beforeContent.includes('\0')) reject('TARGET_BINARY_REJECTED');
      else {
        const found = countTextOccurrences(beforeContent, op.find);
        if (found !== occurrences) reject(`OCCURRENCE_COUNT_MISMATCH:${found}!=${occurrences}`);
      }
    }
    if (rec.reasons.length) continue;
    rec.before_sha256 = sha256Text(beforeContent);
    prepared.push({
      rec, op, task, fileNorm, targetAbs, beforeHash: rec.before_sha256, mode: beforeStat.mode,
      validationCommand, occurrences, find: op.find, replace: op.replace ?? '',
    });
  }
  if (prepReasons.length || prepared.length !== rawOps.length) {
    return finish(false, 'BLOCKED', prepReasons.length ? prepReasons : ['REPAIR_PREPARATION_FAILED']);
  }

  const copyRels = new Set();
  for (const p of prepared) {
    for (const relRaw of [...(p.task.inputs || []), ...(p.task.file_ownership || []), p.fileNorm]) {
      const rel = normalizeRepairRelPath(relRaw);
      if (rel && rel.split('/')[0] !== '.cai-repair') copyRels.add(rel);
    }
  }
  const copyState = { files: 0, bytes: 0 };
  report.sandbox_copied = []; report.sandbox_skipped = [];
  try {
    for (const rel of [...copyRels].sort()) {
      const r = copyRepairPath(rootAbs, rel, sandboxAbs, copyState);
      (r === 'copied' ? report.sandbox_copied : report.sandbox_skipped).push(rel);
    }
  } catch (e) {
    return finish(false, 'BLOCKED', [`SANDBOX_COPY_REJECTED:${e.message}`]);
  }

  for (const p of prepared) {
    const sandboxFile = path.join(sandboxAbs, ...p.fileNorm.split('/'));
    if (!fs.existsSync(sandboxFile)) return finish(false, 'BLOCKED', [`SANDBOX_TARGET_MISSING:${p.fileNorm}`]);
    const content = fs.readFileSync(sandboxFile, 'utf8');
    const found = countTextOccurrences(content, p.find);
    if (found !== p.occurrences) return finish(false, 'BLOCKED', [`SANDBOX_OCCURRENCE_COUNT_MISMATCH:${p.fileNorm}:${found}!=${p.occurrences}`]);
    fs.writeFileSync(sandboxFile, content.split(p.find).join(p.replace));
    p.rec.after_sha256 = sha256Text(fs.readFileSync(sandboxFile, 'utf8'));
  }

  for (const [idx, p] of prepared.entries()) {
    const validationEnv = { ...process.env };
    delete validationEnv.NODE_TEST_CONTEXT; // never let a parent test runner turn validation into a recursive-run skip
    const res = spawnSync('sh', ['-c', p.validationCommand], { cwd: sandboxAbs, timeout: timeoutMs, encoding: 'utf8', env: validationEnv });
    const logContent = `${res.stdout || ''}${res.stderr || ''}\n[exit=${res.status}]\n`;
    const logRel = `validation-${idx}.log`;
    fs.writeFileSync(path.join(repairDirAbs, logRel), logContent);
    const validation = {
      task_id: p.rec.task_id, file: p.fileNorm, command: p.validationCommand,
      exit_code: res.status, ok: res.status === 0,
      log_path: `${relRepairDir}/${logRel}`, sha256: sha256Text(logContent),
    };
    p.rec.validation = validation;
    report.validations.push(validation);
    if (!validation.ok) return finish(false, 'BLOCKED', [`VALIDATION_FAILED:${p.rec.task_id}:EXIT_${res.status}`]);
  }

  const byFile = new Map();
  for (const p of prepared) {
    const existing = byFile.get(p.fileNorm);
    if (existing && existing.beforeHash !== p.beforeHash) return finish(false, 'BLOCKED', [`TARGET_CHANGED:${p.fileNorm}`]);
    if (!existing) {
      const sandboxFile = path.join(sandboxAbs, ...p.fileNorm.split('/'));
      const afterContent = fs.readFileSync(sandboxFile, 'utf8');
      byFile.set(p.fileNorm, {
        fileNorm: p.fileNorm, abs: p.targetAbs, beforeHash: p.beforeHash, mode: p.mode,
        afterContent, afterHash: sha256Text(afterContent), backupAbs: null, backupPath: null,
      });
    }
  }
  const published = [];
  try {
    for (const item of byFile.values()) {
      if (sha256(path.join(rootAbs, ...item.fileNorm.split('/'))) !== item.beforeHash) throw new Error(`TARGET_CHANGED:${item.fileNorm}`);
    }
    for (const item of byFile.values()) {
      const backupTarget = path.join(backupAbs, ...item.fileNorm.split('/'));
      fs.mkdirSync(path.dirname(backupTarget), { recursive: true });
      fs.copyFileSync(item.abs, backupTarget);
      item.backupAbs = backupTarget;
      item.backupPath = `${relRepairDir}/backup/${item.fileNorm}`;
      if (sha256(backupTarget) !== item.beforeHash) throw new Error(`BACKUP_HASH_MISMATCH:${item.fileNorm}`);
    }
    for (const item of byFile.values()) {
      writeRepairFileAtomic(item.abs, item.afterContent, item.mode);
      published.push(item);
      if (sha256(item.abs) !== item.afterHash) throw new Error(`PUBLISH_HASH_MISMATCH:${item.fileNorm}`);
    }
  } catch (e) {
    for (const item of byFile.values()) {
      if (item.backupAbs && fs.existsSync(item.backupAbs)) {
        try { fs.copyFileSync(item.backupAbs, item.abs); fs.chmodSync(item.abs, item.mode & 0o7777); } catch { /* best-effort rollback */ }
      }
    }
    return finish(false, 'BLOCKED', [`PUBLISH_FAILED_ROLLED_BACK:${e.message}`]);
  }
  for (const p of prepared) {
    const item = byFile.get(p.fileNorm);
    p.rec.after_sha256 = item.afterHash;
    p.rec.backup_path = item.backupPath;
    p.rec.backup_sha256 = item.beforeHash;
  }
  return finish(true, 'REPAIRED', []);
}

/**
 * Learn one experiment outcome into the adaptive-experience stream.
 * Uses the original taskType vocabulary prefixed with the strategy kind
 * so per-strategy reliability can be summarized later. Unverified
 * positives land as REPORTED and never count as verified (guard): only
 * experiments whose evidence was re-verified (DF-3, VERIFIED quality)
 * carry their evidence hash into the learning record — anything else is
 * recorded with evidenceSha256 null so REPO_ENFORCED guards treat the
 * outcome as unproven, even when the reported hash is shape-valid.
 */
export function learnFromExperiment(entries, { task, strategyKind, result, modelRef = null } = {}) {
  const reported = (result?.evidence || []).find((e) => e && typeof e.sha256 === 'string')?.sha256 || null;
  const exp = {
    taskType: `STRATEGY:${String(strategyKind || 'UNKNOWN').toUpperCase()}`,
    modelRef: modelRef || result?.model_ref || task?.model_ref || null,
    capabilities: task?.required_capabilities || [],
    outcome: result?.ok ? 'DONE_VERIFIED' : 'FAILED',
    evidenceSha256: result?.quality === 'VERIFIED' ? reported : null,
    at: new Date().toISOString(),
    source: 'adaptive-problem-solving',
    metrics: { repairsUsed: Math.max(0, (task?.attempt_count || 1) - 1) },
  };
  const r = recordExperience(entries, exp);
  return { ok: r.ok, reason: r.reason, entries: r.entries, record: r.record, quality: r.evaluation?.quality || null };
}

/**
 * WS-F: build the solution work order (WS701 markdown) encoding the
 * winning strategy plus a learning-record follow-up task. Shell
 * strategies carry their command; agent/model strategies carry an
 * explicit worker directive and no fabricated shell command.
 */
export function buildSolutionWorkOrder({ task, rootCause, winner, strategy = null, batchId = null } = {}) {
  const bid = batchId || `SOL-${task.task_id}`;
  const lines = [
    `# Adaptive solution for ${task.task_id} (root cause: ${rootCause})`, '',
    '## Steps',
  ];
  const cmd = strategy?.command || null;
  const applyText = `Apply winning strategy ${winner?.kind || strategy?.kind} (${winner?.name || strategy?.name || ''}) for ${task.task_id}`
    + (cmd ? ` \`cmd: ${cmd}\`` : ` worker: ${strategy?.model_ref ? 'model-executor' : 'AUTO'}`)
    + ` acceptance: Sandbox experiment produced VERIFIED evidence (sha256 recorded); re-run completes DONE_VERIFIED or fails with a new named reason.`;
  lines.push(`- [ ] ${applyText}`);
  lines.push(`- [ ] Record strategy outcome for ${task.task_id} \`cmd: true\` acceptance: Lesson appended via adaptive-experience (VERIFIED only counts as verified; unverified positives rejected).`);
  const markdown = lines.join('\n') + '\n';
  const { requirements, warnings } = parseWorkOrder(markdown);
  const { tasks, warnings: decompWarnings } = decomposeRequirements(requirements, { batchId: bid });
  // WS806 contract completion (exact, never guessed): the apply step owns
  // precisely the source task's declared outputs; the record step's only
  // output is the engine artifact log the staged executor always
  // publishes for it. When the source task declares ownership the
  // solution batch is contract-complete and runs staged; otherwise it
  // keeps the legacy fallback unchanged.
  if (Array.isArray(task.file_ownership) && task.file_ownership.length && tasks[0]) {
    tasks[0].file_ownership = [...task.file_ownership];
  }
  if (tasks[1]) tasks[1].file_ownership = [`artifacts/${tasks[1].task_id}.log`];
  return { batch_id: bid, markdown, requirements, tasks, warnings: [...warnings, ...decompWarnings] };
}

/**
 * End-to-end solver for one hard task:
 *   classify -> generate (budget+ safety filtered) -> sandbox
 *   experiments (budget-capped) -> evidence-based selection -> learn all
 *   outcomes -> (optionally) execute the winner as a WS701 batch.
 * Stops safely with NO_SAFE_SOLUTION when nothing verifies.
 */
export async function solveHardTask({
  task, ledger = null, events = [], evidenceRoot = null, registry = null, models = null,
  entries = [], taskType = null, sandboxRoot, runner,
  maxStrategies = 4, maxExperiments = 4, timeoutMs = 30000,
  executeWinner = false, solutionCwd = null, solutionBatchId = null,
} = {}) {
  if (!task) throw new Error('solveHardTask requires a task');
  if (!runner) throw new Error('solveHardTask requires a runner');
  const pipeline = evaluatePipeline(Array.isArray(events) ? events : parseEvents(events).events);
  const interrupted = classifyInterrupted(ledger || { tasks: [task] }, { evidenceRoot });
  const registryIds = registry ? new Set((models || (Array.isArray(registry) ? registry : registry.models || registry.entries || [])).flatMap((m) => {
    const ids = [];
    if (m?.provider && m?.model_id) ids.push(`${m.provider}/${m.model_id}`);
    if (m?.model_id) ids.push(String(m.model_id));
    if (m?.ref) ids.push(String(m.ref));
    return ids;
  })) : null;
  const { primary, causes } = classifyRootCause(task, { ledger, pipeline, interrupted, registryIds });
  const { strategies, excluded } = generateStrategies(task, primary, { registry, models, maxStrategies, taskType });
  const exp = await runExperiments({ root: sandboxRoot, task, strategies, runner, maxExperiments, timeoutMs });
  const selection = selectBestStrategy(exp.results, { entries });
  let learned = { errors: [] };
  let nextEntries = entries;
  for (const r of exp.results) {
    const l = learnFromExperiment(nextEntries, { task, strategyKind: r.kind, result: r });
    if (l.ok) nextEntries = l.entries; else learned.errors.push({ strategy: r.kind, reason: l.reason });
    r.learned_quality = l.quality;
  }
  const report = {
    schema: AUTONOMY_SCHEMA,
    task_id: task.task_id,
    root_cause: primary,
    root_causes: causes,
    strategies,
    strategies_excluded: excluded,
    experiments: exp.results,
    experiments_skipped: exp.skipped,
    selection,
    learning: {
      entries_before: entries.length,
      entries_after: nextEntries.length,
      policy_proposal: updatePolicy(nextEntries, {}, {}),
      errors: learned.errors,
    },
    execution: null,
  };
  if (selection.decision === 'SELECTED' && executeWinner) {
    const winnerStrategy = strategies.find((s) => s.kind === selection.winner) || null;
    // The work order must encode the command that actually verified in
    // the sandbox (strategy-aware default), not a bare strategy name —
    // otherwise the Batch Engine re-runs the original failing command.
    const effectiveCommand = winnerStrategy?.command
      || (winnerStrategy?.kind === 'precheck-fix' && task.command
        ? `mkdir -p out && touch out/ready.flag && ${task.command}`
        : task.command || null);
    const wo = buildSolutionWorkOrder({
      task, rootCause: primary, winner: selection.winner_result,
      strategy: winnerStrategy ? { ...winnerStrategy, command: effectiveCommand } : null,
      batchId: solutionBatchId,
    });
    const cwd = solutionCwd || sandboxRoot;
    const solLedger = path.join(cwd, `${wo.batch_id}-ledger.json`);
    createBatchLedger(solLedger, { batchId: wo.batch_id, requirements: wo.requirements, tasks: wo.tasks });
    // WS792 migration: no explicit executor — runBatch's unified policy
    // applies (staged when contract-complete, else legacy direct in cwd;
    // solution tasks currently declare no file_ownership, so semantics
    // are preserved and the EXECUTION_POLICY event records the choice).
    const run = await runBatch({
      ledgerPath: solLedger,
      concurrency: 1, evidenceRoot: cwd,
    });
    report.execution = {
      batch_id: wo.batch_id, ledger: solLedger, workorder: wo.markdown,
      conclusion: verifyBatch(solLedger).conclusion,
      stats: run.stats,
    };
  }
  report.entries = nextEntries;
  return report;
}

/**
 * Solve every HARD task in a batch ledger (read-only on the source).
 * Learns across tasks within the run (entries thread through), so a
 * strategy proven on one task informs selection on the next.
 */
export async function solveBatch({
  ledgerPath, sandboxRoot, runner, registry = null, models = null, entries = [],
  maxStrategies = 4, maxExperiments = 4, timeoutMs = 30000,
  executeWinners = false, solutionCwd = null, taskType = null,
} = {}) {
  const ledger = ledgerPath ? loadBatchLedger(ledgerPath) : null;
  if (!ledger || !Array.isArray(ledger.tasks)) {
    return { schema: AUTONOMY_SCHEMA, conclusion: 'BLOCKED', reason: 'LEDGER_NOT_FOUND_OR_INVALID', hard_tasks: [], solutions: [] };
  }
  const eventsPath = `${ledgerPath}.events.jsonl`;
  const parsed = parseEvents(eventsPath);
  const evidenceRoot = path.dirname(path.resolve(ledgerPath));
  const { hard } = detectDifficulty(ledger, { events: parsed.events, evidenceRoot });
  let currentEntries = entries;
  const solutions = [];
  for (const h of hard) {
    const rep = await solveHardTask({
      task: h.task, ledger, events: parsed.events, evidenceRoot, registry, models,
      entries: currentEntries, taskType,
      sandboxRoot: path.join(sandboxRoot, h.task.task_id),
      runner, maxStrategies, maxExperiments, timeoutMs,
      executeWinner: executeWinners, solutionCwd: solutionCwd ? path.join(solutionCwd, h.task.task_id) : null,
      solutionBatchId: `SOL-${h.task.task_id}`,
    });
    currentEntries = rep.entries;
    const { entries: _drop, ...pub } = rep;
    solutions.push({ signals: h.signals, ...pub });
  }
  const stopped = solutions.filter((s) => s.selection.decision === 'NO_SAFE_SOLUTION');
  return {
    schema: AUTONOMY_SCHEMA,
    conclusion: stopped.length ? 'STOPPED_NO_SAFE_SOLUTION' : hard.length ? 'SOLVED' : 'NO_HARD_TASKS',
    batch_id: ledger.batch?.id ?? null,
    hard_tasks: hard.map((h) => ({ task_id: h.task.task_id, signals: h.signals })),
    solutions,
    learning: {
      entries_before: entries.length,
      entries_after: currentEntries.length,
      policy_proposal: updatePolicy(currentEntries, {}, {}),
    },
    entries: currentEntries,
    authorization: { granted: false, decision: 'NOT_GRANTED', note: 'solver selects and experiments only; production execution still requires the normal dispatch/authorization gates' },
  };
}
