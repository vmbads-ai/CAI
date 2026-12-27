#!/usr/bin/env node
/**
 * CAI-WORK-754 — execution-mode selection layer (auto / batch / project).
 *
 * This module is a SELECTOR, not an execution engine. All execution is
 * delegated to the existing Core Runtime stack:
 *   - batch   -> WS701 batch-engine (`runBatch`) over a WS701 batch ledger
 *   - project -> WS707 project-mode (`runProject`) over the SAME batch stack
 * No parallel dispatcher, queue or coordinator is created here.
 *
 * Modes (Owner-approved addendum):
 *   AUTO    — default. Classifies the goal/task text and selects a mode.
 *   BATCH   — explicit Batch Mode: bounded work order, defined scope, honest
 *             acceptance via `verifyBatch`. Tasks beyond the scope cap are
 *             recorded in the persisted ledger as BLOCKED with the explicit
 *             reason OUT_OF_SCOPE_MAX_ITEMS (the engine never claims them and
 *             verifyBatch names them as gaps); resume releases them back to
 *             READY so the backlog drains in the next batch.
 *   PROJECT — explicit Project Mode: multiple sequential steps/milestones,
 *             dependency gating, persistent project envelope + ledger,
 *             verify-first resume (WS702), idempotent terminal runs.
 *
 * Rules enforced:
 *   1. AUTO is the default when nothing else is given.
 *   2. Explicit user mode (CLI `--mode` / `explicitMode`) overrides the
 *      classifier output AND a natural-language instruction.
 *   3. Mode selection NEVER overrides authorization or safety policies:
 *      this module never returns ALLOW/DENY, never calls a broker, and
 *      execution still passes through every existing gate (command
 *      allowlist, dependency gate, authorizeDispatch, budgets).
 *   4. Both modes run on the same Core Runtime (batch-engine).
 *   5. Unknown/invalid modes fail CLOSED — never a silent guess.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';
import { createBatchLedger, openBatchBoard, loadBatchLedger, verifyBatch } from './batch-ledger.mjs';
import { runBatch, makeShellExecutor, makeStagedExecutorForLedger } from './batch-engine.mjs';
import { buildProjectSpec, createProject, loadProject, runProject } from './project-mode.mjs';
import { classifyRootCause, executeDeterministicRepair } from './adaptive-problem-solving.mjs'; // WORK907 diagnosis + WORK908 deterministic repair (opt-in)

export const MODES = Object.freeze({ AUTO: 'auto', BATCH: 'batch', PROJECT: 'project' });
export const EXECUTION_MODES = Object.freeze([MODES.BATCH, MODES.PROJECT]);
export const MODE_SELECTION_SCHEMA = 'cai-mode-selection-v1';

/** Fail-closed: only the three Owner-approved modes exist. */
export function validateMode(mode) {
  const m = typeof mode === 'string' ? mode.trim().toLowerCase() : '';
  if (Object.hasOwn(MODES, m.toUpperCase())) return { ok: true, mode: MODES[m.toUpperCase()] };
  return { ok: false, code: 'MODE_INVALID', allowed: [...EXECUTION_MODES, MODES.AUTO], mode: m || null };
}

/**
 * Diacritic-insensitive normalization: "Chạy tự động" === "chay tu dong".
 * Rule-based and offline — no inference is ever performed (BLK-004).
 * Note: Đ/đ (D with stroke) does not decompose under NFD, so it is
 * mapped explicitly before combining marks are stripped.
 */
export function normalizeText(text) {
  return String(text ?? '')
    .replace(/[Đđ]/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ *
 * Natural-language instruction rules (deterministic, exact match on  *
 * the normalized text after stripping polite fillers).               *
 * ------------------------------------------------------------------ */
const INSTRUCTION_RULES = Object.freeze([
  {
    id: 'NL_AUTO', mode: MODES.AUTO, action: 'start',
    pattern: /^(chay tu dong|chay o che do tu dong|run auto( mode)?|auto( mode)?|automatic( mode)?)$/,
  },
  {
    id: 'NL_BATCH', mode: MODES.BATCH, action: 'start',
    pattern: /^(chay o (che do )?batch( mode)?|run (in )?batch( mode)?|batch( mode)?)$/,
  },
  {
    id: 'NL_PROJECT', mode: MODES.PROJECT, action: 'start',
    pattern: /^(chay o (che do )?project( mode)?|run (in )?project( mode)?|project( mode)?)$/,
  },
  {
    id: 'NL_PROJECT_RESUME', mode: MODES.PROJECT, action: 'resume',
    pattern: /^(tiep tuc project hien tai|tiep tuc du an hien tai|continue (the )?current project|resume (the )?current project|resume project)$/,
  },
  {
    id: 'NL_BATCH_RESUME', mode: MODES.BATCH, action: 'resume',
    pattern: /^(resume batch hien tai|tiep tuc batch hien tai|resume (the )?current batch|continue (the )?current batch|resume batch)$/,
  },
]);

const FILLER = /^(hay |vui long |please |hey |ok )\s*/;

export function parseInstruction(text) {
  const normalized = normalizeText(String(text ?? '')).replace(FILLER, '');
  if (!normalized) return { matched: false, reason: 'EMPTY_INSTRUCTION', normalized };
  for (const rule of INSTRUCTION_RULES) {
    if (rule.pattern.test(normalized)) {
      return { matched: true, rule_id: rule.id, mode: rule.mode, action: rule.action, normalized };
    }
  }
  return { matched: false, reason: 'NO_RULE_MATCHED', normalized };
}

export const INSTRUCTION_CATALOG = Object.freeze(INSTRUCTION_RULES.map((r) => ({ id: r.id, mode: r.mode, action: r.action })));

/* ------------------------------------------------------------------ *
 * AUTO classifier — deterministic signal scoring, fully offline.      *
 * ------------------------------------------------------------------ */
const PROJECT_SIGNALS = Object.freeze([
  { id: 'milestone', re: /(^|\n)\s*#{1,6}\s*(milestone|mốc|giai đoạn)\b/i },
  { id: 'multi_batch', re: /multi[- ]batch|sequential batches|nhieu dot|nhiều đợt/i },
  { id: 'dependency', re: /depends on|phụ thuộc|phu thuoc/i },
  { id: 'project_word', re: /\bproject\b|\bdự án\b|\bdu an\b/i },
  { id: 'budget', re: /\bbudget\b|ngân sách|ngan sach/i },
  { id: 'persistent_backlog', re: /persistent|backlog|lưu trữ|luu tru/i },
]);
const BATCH_SIGNALS = Object.freeze([
  { id: 'checklist_steps', re: /^\s*- \[ \]/m },
  { id: 'work_order', re: /work ?order|phân công|phan cong/i },
  { id: 'batch_word', re: /\bbatch\b|\bđợt\b|\bdot\b/i },
  { id: 'cmd_directive', re: /`?cmd:/i },
  { id: 'plain_goal', re: /\S/ }, // any non-empty text is at least a batch candidate
]);

function scoreSignals(text, rules) {
  const hits = [];
  for (const r of rules) if (r.re.test(text)) hits.push(r.id);
  return hits;
}

export function classifyMode({ goal = '', text = '' } = {}) {
  const haystack = String(goal || text || '');
  const projectHits = scoreSignals(haystack, PROJECT_SIGNALS);
  const batchHits = scoreSignals(haystack, BATCH_SIGNALS);
  // >1 checklist step with a dependency, or explicit project markers with
  // more weight than batch markers, means the bounded Batch Mode is not
  // the right vehicle: sequence it as a project instead.
  const stepCount = (haystack.match(/^\s*- \[ \]/gm) || []).length;
  const sequential = /depends on|phụ thuộc|phu thuoc/i.test(haystack) && stepCount > 1;
  let mode = MODES.BATCH;
  let reason = 'default_bounded_batch';
  if (projectHits.length > 0 && (projectHits.length >= batchHits.length || sequential)) {
    mode = MODES.PROJECT;
    reason = sequential ? 'sequential_dependent_steps' : 'project_signals_dominate';
  }
  return {
    mode,
    source: 'classifier',
    reason,
    scores: { project: projectHits.length, batch: batchHits.length },
    signals: { project: projectHits, batch: batchHits },
    steps_detected: stepCount,
    sequential_dependency: sequential,
  };
}

/* ------------------------------------------------------------------ *
 * resolveMode — precedence: explicit > instruction > classifier >     *
 * default(AUTO). Authorization is structurally out of scope.         *
 * ------------------------------------------------------------------ */
export function resolveMode({ explicitMode = null, instruction = null, goal = '', text = '' } = {}) {
  const classifier = classifyMode({ goal, text });
  const parsed = parseInstruction(instruction);
  const base = {
    schema: MODE_SELECTION_SCHEMA,
    classifier,
    instruction: parsed.matched
      ? { rule_id: parsed.rule_id, mode: parsed.mode, action: parsed.action, normalized: parsed.normalized }
      : null,
  };

  // Rule 3 (safety): mode selection can never carry an authorization
  // decision. Any caller-supplied authorization-ish field is ignored.
  const GUARD = Object.freeze({ authorization: 'NOT_AFFECTED_BY_MODE' });

  if (explicitMode !== null && explicitMode !== undefined && String(explicitMode).trim() !== '') {
    const v = validateMode(explicitMode);
    if (!v.ok) {
      return { ...base, ...GUARD, valid: false, code: v.code, mode: null, source: 'explicit', allowed: v.allowed };
    }
    // WS816: explicit AUTO means "classify for me" — a matched NL
    // instruction is part of that classification, so it delegates
    // (mode + action, incl. resume) instead of being swallowed by the
    // AUTO branch. A concrete explicit mode still wins (WS754-8).
    if (v.mode === MODES.AUTO && parsed.matched) {
      return {
        ...base, ...GUARD,
        valid: true,
        mode: parsed.mode,
        source: 'instruction',
        action: parsed.action,
        overrides_classifier: classifier.mode !== parsed.mode,
        overrides_instruction: false,
        note: 'explicit AUTO delegates to the natural-language instruction; authorization and safety policies unchanged',
      };
    }
    return {
      ...base, ...GUARD,
      valid: true,
      mode: v.mode,
      source: 'explicit',
      action: parsed.matched && parsed.mode === v.mode ? parsed.action : 'start',
      overrides_classifier: classifier.mode !== v.mode || classifier.source === 'classifier',
      overrides_instruction: parsed.matched && parsed.mode !== v.mode,
      note: 'explicit mode wins over classifier/instruction; authorization and safety policies unchanged',
    };
  }
  if (parsed.matched) {
    return {
      ...base, ...GUARD,
      valid: true,
      mode: parsed.mode,
      source: 'instruction',
      action: parsed.action,
      overrides_classifier: classifier.mode !== parsed.mode,
      overrides_instruction: false,
      note: parsed.action === 'resume' ? 'instruction requests resume of an existing run' : null,
    };
  }
  if (String(goal || text || '').trim()) {
    return { ...base, ...GUARD, valid: true, mode: classifier.mode, source: 'classifier', action: 'start', overrides_classifier: false, overrides_instruction: false };
  }
  // Rule 1: AUTO is the default — with no input at all, AUTO (classifier,
  // empty goal) resolves to the bounded batch default.
  return {
    ...base, ...GUARD,
    valid: true,
    mode: classifier.mode,
    source: 'default',
    action: 'start',
    overrides_classifier: false,
    overrides_instruction: false,
    note: 'AUTO is default; no instruction/goal given, classifier on empty input selects bounded batch',
  };
}

/* ------------------------------------------------------------------ *
 * Thin delegation to the EXISTING Core Runtime. No new engine.       *
 * ------------------------------------------------------------------ */

/** Fail-closed executor: no shell, no agent — nothing runs by default. */
export const noneExecutor = async (task) => ({ ok: false, unknown: true, reason: task?.command ? 'SHELL_EXECUTION_NOT_ENABLED' : 'AGENT_EXECUTOR_NOT_CONFIGURED' });

/** Command allowlist gate (mirrors project-mode constraints semantics). */
export function gateShellExecutor(executor, { allowedCommandPrefixes = [] } = {}) {
  const prefixes = Array.isArray(allowedCommandPrefixes) ? allowedCommandPrefixes.filter((p) => typeof p === 'string' && p.trim()) : [];
  return async (task, ctx) => {
    const cmd = String(task?.command || '').trim();
    if (!cmd) return executor(task, ctx); // agent tasks pass through unchanged
    // Fail closed: an empty allowlist blocks EVERY command (enabling an
    // executor without an allowlist is a usage error, not a licence).
    if (prefixes.length === 0 || !prefixes.some((p) => cmd.startsWith(p.trim()))) {
      return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED', evidence: [], outputs: [] };
    }
    return executor(task, ctx);
  };
}

/**
 * Release tasks a previous batch deferred as OUT_OF_SCOPE_MAX_ITEMS back
 * to READY under the board lock (persistent backlog drain). Only tasks
 * carrying the explicit deferral marker are touched — nothing else is
 * reset, and every release is recorded in task history.
 */
export function releaseDeferredTasks(ledgerPath) {
  const board = openBatchBoard(ledgerPath);
  const released = [];
  board.withLock(() => {
    const ledger = board.load();
    for (const t of ledger.tasks || []) {
      if (t.state === 'BLOCKED' && t.deferred === true && t.blocked_reason === 'OUT_OF_SCOPE_MAX_ITEMS') {
        t.state = 'READY';
        t.deferred = false;
        t.blocked_reason = null;
        t.next_attempt_at = null;
        t.updated_at = new Date().toISOString();
        t.history = Array.isArray(t.history) ? t.history : [];
        t.history.push({ at: t.updated_at, event: 'RELEASED_FROM_DEFERRED_SCOPE' });
        released.push({ task_id: t.task_id, state: t.state });
      }
    }
    if (released.length) board.save(ledger);
  });
  return released;
}

// WORK907 adaptive diagnosis (opt-in): classify FAILED/BLOCKED tasks via the
// existing adaptive-problem-solving module and attach as failure_analysis.
// Diagnosis only — never patches, never retries differently, never fails the run.
function attachFailureAnalysis(result, enabled) {
  if (!enabled || !result || result.ok) return result;
  try {
    const ledgerPath = result.ledger_path;
    if (!ledgerPath) return result;
    const ledger = loadBatchLedger(ledgerPath);
    if (!ledger) return result;
    const failed = (ledger.tasks || []).filter((t) => t.state === 'FAILED' || t.state === 'BLOCKED');
    if (!failed.length) return result;
    const failure_analysis = failed.map((t) => {
      const c = classifyRootCause(t, { ledger });
      return { task_id: t.task_id, primary: c.primary, causes: c.causes.map((x) => x.cause) };
    });
    return { ...result, failure_analysis };
  } catch { return result; }
}


// WORK908 deterministic repair orchestration (opt-in, existing engines only):
// after an honest FAILED/BLOCKED result, run the adaptive module's safe
// deterministic repair (ownership + sandbox validation + backup/publish or
// rollback), then re-run the SAME goal fresh (repair disabled) so the final
// conclusion comes only from a new verified execution. No new engine, no
// model dispatch, no relaxed acceptance.
async function maybeRepairAndRerun(result, { enabled = false, diagnoseEnabled = false, plan = null, root, allowedCommandPrefixes = [], rerun = null } = {}) {
  const diagnosed = attachFailureAnalysis(result, diagnoseEnabled);
  if (!enabled || !diagnosed || diagnosed.ok) return diagnosed;
  const blocked = (reason) => ({
    ...diagnosed,
    repair_report: {
      schema: 'cai-deterministic-repair-v1', ok: false, decision: 'BLOCKED', reasons: [reason],
      authorization: { decision: 'NOT_GRANTED', scope: 'deterministic caller-supplied patch within declared task ownership; no model dispatch' },
    },
  });
  if (!plan) return blocked('REPAIR_PLAN_REQUIRED');
  if (!diagnosed.ledger_path) return blocked('LEDGER_PATH_REQUIRED_FOR_REPAIR');
  if (!rerun) return blocked('REPAIR_REQUIRES_FRESH_GOAL');
  let repair;
  try {
    const ledger = loadBatchLedger(diagnosed.ledger_path);
    repair = await executeDeterministicRepair({ root, ledger, operations: plan, allowedCommandPrefixes });
  } catch (e) {
    return blocked(`REPAIR_ERROR:${String(e?.message || e)}`);
  }
  if (!repair?.ok) return { ...diagnosed, repair_report: repair };
  let fresh;
  try { fresh = await rerun(); } catch (e) {
    return { ...diagnosed, repair_report: repair, repair_rerun: { ok: false, reason: `RERUN_ERROR:${String(e?.message || e)}` } };
  }
  if (!fresh) return { ...diagnosed, repair_report: repair, repair_rerun: { ok: false, reason: 'RERUN_NOT_ATTEMPTED' } };
  return {
    ...fresh,
    repair_report: repair,
    original_result: { conclusion: diagnosed.conclusion ?? null, ok: diagnosed.ok === true, ledger_path: diagnosed.ledger_path },
  };
}

// WS790 recovery-first: one clear recovery report on every resume path.
// Fail-closed states stay BLOCKED; a verified resume never replays
// completed side effects (engine verify-first/idempotent, WS702/WS754).
function recoveryReport(status, startedAt, extra = {}) {
  return {
    action: 'resume', status,
    duration_ms: Math.max(0, Date.now() - startedAt),
    side_effects: status === 'BLOCKED' ? 'none' : 'unfinished_tasks_only',
    rollback: 'checkpoint/ledger giu nguyen; resume lai sau khi sua nguyen nhan, khong reset trang thai',
    ...extra,
  };
}

export async function runBatchMode({
  goal = null, workDir = process.cwd(), batchId = null,
  maxItems = null, allowedCommandPrefixes = [], executor = null,
  concurrency = 2, maxAttempts = 3, resume = false, adaptiveDiagnose = false, adaptiveRepair = false, repairPlan = null,
} = {}) {
  if (!String(goal || '').trim() && !resume) return { ok: false, mode: MODES.BATCH, conclusion: 'BLOCKED', reason: 'GOAL_REQUIRED' };
  const root = path.resolve(workDir);
  const resumeStartedAt = Date.now();
  fs.mkdirSync(root, { recursive: true });
  const workOrderPath = path.join(root, `${batchId || 'batch'}-workorder.md`);
  let ledgerPath, deferred = [];
  if (resume) {
    if (!batchId) return { ok: false, mode: MODES.BATCH, conclusion: 'BLOCKED', reason: 'BATCH_ID_REQUIRED_FOR_RESUME', recovery: recoveryReport('BLOCKED', resumeStartedAt, { reason: 'BATCH_ID_REQUIRED_FOR_RESUME', next_action: 'cai resume --batch-id <id> --workdir <dir>' }) };
    ledgerPath = path.join(root, `${batchId}-ledger.json`);
    if (!fs.existsSync(ledgerPath)) return { ok: false, mode: MODES.BATCH, conclusion: 'BLOCKED', reason: 'BATCH_NOT_FOUND', ledger_path: ledgerPath, recovery: recoveryReport('BLOCKED', resumeStartedAt, { reason: 'BATCH_NOT_FOUND', next_action: 'kiem tra batch-id/workdir hoac khoi phuc ledger tu backup' }) };
    // WS816: a corrupt/unreadable checkpoint fails closed with an
    // honest BLOCKED result instead of a raw JSON parse throw.
    if (!loadBatchLedger(ledgerPath)) return { ok: false, mode: MODES.BATCH, conclusion: 'BLOCKED', reason: 'LEDGER_INVALID', ledger_path: ledgerPath, recovery: recoveryReport('BLOCKED', resumeStartedAt, { reason: 'LEDGER_INVALID', next_action: 'khoi phuc ledger tu backup/checkpoint, khong gia DONE' }) };
    if (goal) fs.writeFileSync(workOrderPath, goal);
    // Resume drains the persistent backlog: tasks a previous batch
    // deferred as OUT_OF_SCOPE return to READY under the board lock.
    // The release is explicit and recorded — never an implicit reset.
    const released = releaseDeferredTasks(ledgerPath);
    deferred = released.map((t) => t.task_id);
  } else {
    fs.writeFileSync(workOrderPath, goal);
    const { requirements, warnings } = parseWorkOrder(goal);
    const id = batchId || `BATCH-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}`;
    const { tasks } = decomposeRequirements(requirements, { batchId: id });
    // Defined scope: the ledger keeps EVERY requirement and EVERY task
    // (the WS701 coverage invariant forbids dropping them), but tasks
    // beyond maxItems are admitted as DEFERRED — state BLOCKED with the
    // explicit reason OUT_OF_SCOPE_MAX_ITEMS, so the engine never claims
    // them, verifyBatch reports them as unverified gaps (honest
    // acceptance), and the next batch's resume releases them.
    if (Number.isFinite(maxItems) && maxItems > 0 && tasks.length > maxItems) {
      for (const t of tasks.slice(maxItems)) {
        t.state = 'BLOCKED';
        t.deferred = true;
        t.blocked_reason = 'OUT_OF_SCOPE_MAX_ITEMS';
      }
      deferred = tasks.slice(maxItems).map((t) => t.task_id);
    }
    ledgerPath = path.join(root, `${id}-ledger.json`);
    createBatchLedger(ledgerPath, { batchId: id, workOrderPath, requirements, tasks });
  }
  // WS789 staged adoption: when the caller enables shell execution via the
  // command allowlist but does NOT inject an executor, cai-mode constructs
  // the STAGED executor (quarantine + materialized declared inputs +
  // fenced publish) instead of the legacy direct shell executor. The
  // materialize list is the union of `inputs:` declarations across the
  // batch's tasks. Callers that inject an executor keep their exact
  // semantics — the legacy direct path remains available by injection
  // (e.g. PROJECT sequential workspace-sharing steps in project-mode).
  let effExecutor;
  if (executor) {
    effExecutor = gateShellExecutor(executor, { allowedCommandPrefixes });
  } else if (allowedCommandPrefixes.length) {
    effExecutor = gateShellExecutor(makeStagedExecutorForLedger(ledgerPath, root), { allowedCommandPrefixes });
  } else {
    effExecutor = gateShellExecutor(noneExecutor, { allowedCommandPrefixes });
  }
  const run = await runBatch({ ledgerPath, executor: effExecutor, concurrency, maxAttempts });
  const verification = verifyBatch(ledgerPath);
  const acceptance = {
    met: verification.conclusion === 'DONE_VERIFIED',
    conclusion: verification.conclusion,
    requirements_verified: verification.requirements_verified,
    requirements_total: verification.requirements_total,
    gaps: verification.gaps,
  };
  const batchResult = {
    ok: acceptance.met,
    mode: MODES.BATCH,
    engine: 'batch-engine (WS701)',
    conclusion: verification.conclusion,
    acceptance,
    batch_id: loadBatchLedger(ledgerPath)?.batch?.id ?? null,
    ledger_path: ledgerPath,
    work_order_path: workOrderPath,
    deferred_tasks: deferred,
    scope: {
      max_items: Number.isFinite(maxItems) && maxItems > 0 ? maxItems : null,
      requirements_admitted: verification.requirements_total,
      deferred_count: deferred.length,
    },
    run_stats: run?.stats ?? null,
    verification,
    recovery: resume ? recoveryReport(acceptance.met ? 'RECOVERED_VERIFIED' : 'RECOVERED_INCOMPLETE', resumeStartedAt, { deferred_released: deferred.length, conclusion: verification.conclusion }) : null,
  };
  const effectiveDiagnose = adaptiveDiagnose || adaptiveRepair;
  return maybeRepairAndRerun(batchResult, {
    enabled: adaptiveRepair, diagnoseEnabled: effectiveDiagnose, plan: repairPlan, root,
    allowedCommandPrefixes,
    rerun: resume ? null : async () => {
      const baseId = batchId || batchResult.batch_id || 'BATCH';
      const rerunBatchId = `${String(baseId).slice(0, 72)}-R1`;
      return runBatchMode({
        goal, workDir: root, batchId: rerunBatchId, maxItems, allowedCommandPrefixes, executor,
        concurrency, maxAttempts, resume: false,
        adaptiveDiagnose: effectiveDiagnose, adaptiveRepair: false, repairPlan: null,
      });
    },
  });
}

export async function runProjectMode({
  goal = null, workDir = process.cwd(), projectId = null,
  steps = null, acceptance = null, scope = null, constraints = {}, budget = {},
  dependencies = [], executionPolicy = {}, agentExecutor = null, shellExecutor = null, resume = false, adaptiveDiagnose = false, adaptiveRepair = false, repairPlan = null, allowedCommandPrefixes = [],
} = {}) {
  const root = path.resolve(workDir);
  const effectiveConstraints = {
    ...constraints,
    allowed_command_prefixes: (Array.isArray(constraints.allowed_command_prefixes) && constraints.allowed_command_prefixes.length)
      ? constraints.allowed_command_prefixes
      : (Array.isArray(allowedCommandPrefixes) && allowedCommandPrefixes.length ? allowedCommandPrefixes : null),
  };
  if (resume) {
    const resumeStartedAt = Date.now();
    if (!projectId) return { ok: false, mode: MODES.PROJECT, conclusion: 'BLOCKED', reason: 'PROJECT_ID_REQUIRED_FOR_RESUME', recovery: recoveryReport('BLOCKED', resumeStartedAt, { reason: 'PROJECT_ID_REQUIRED_FOR_RESUME', next_action: 'cai resume --project-id <id> --workdir <dir>' }) };
    if (!loadProject(root, projectId)) return { ok: false, mode: MODES.PROJECT, conclusion: 'BLOCKED', reason: 'PROJECT_NOT_FOUND', project_id: projectId, recovery: recoveryReport('BLOCKED', resumeStartedAt, { reason: 'PROJECT_NOT_FOUND', next_action: 'kiem tra project-id/workdir hoac khoi phuc tu backup' }) };
    const r = await runProject({ workDir: root, projectId, agentExecutor, shellExecutor });
    r.recovery = recoveryReport(r.ok ? 'RECOVERED_VERIFIED' : (r.conclusion === 'BLOCKED' ? 'BLOCKED' : 'RECOVERED_INCOMPLETE'), resumeStartedAt, { conclusion: r.conclusion ?? null, reason: r.report?.reason ?? null, cache_hit: r.cache_hit === true });
    const effectiveDiagnoseResume = adaptiveDiagnose || adaptiveRepair;
    return maybeRepairAndRerun(withProjectTag(r), {
      enabled: adaptiveRepair, diagnoseEnabled: effectiveDiagnoseResume, plan: repairPlan, root,
      allowedCommandPrefixes: effectiveConstraints.allowed_command_prefixes || [], rerun: null,
    });
  }
  if (!String(goal || '').trim()) return { ok: false, mode: MODES.PROJECT, conclusion: 'BLOCKED', reason: 'GOAL_REQUIRED' };
  const spec = buildProjectSpec({ goal, projectId, steps, acceptance, scope, constraints: effectiveConstraints, budget, dependencies, executionPolicy });
  const created = createProject(spec, { workDir: root });
  if (!created.ok) return { ok: false, mode: MODES.PROJECT, conclusion: 'STOPPED_INVALID_SPEC', errors: created.errors, project_id: spec.project_id };
  const r = await runProject({ workDir: root, projectId: spec.project_id, agentExecutor, shellExecutor });
  const effectiveDiagnose = adaptiveDiagnose || adaptiveRepair;
  return maybeRepairAndRerun(withProjectTag(r, { project_id: spec.project_id, ledger_path: created.project?.batch?.ledger_path }), {
    enabled: adaptiveRepair, diagnoseEnabled: effectiveDiagnose, plan: repairPlan, root,
    allowedCommandPrefixes: effectiveConstraints.allowed_command_prefixes || [],
    rerun: async () => {
      const baseProjectId = spec.project_id || 'PROJ-REPAIR';
      let rerunProjectId = `${String(baseProjectId).slice(0, 61)}-R1`;
      if (rerunProjectId.length > 64) rerunProjectId = rerunProjectId.slice(0, 64);
      return runProjectMode({
        goal, workDir: root, projectId: rerunProjectId, steps, acceptance, scope, constraints: effectiveConstraints, budget,
        dependencies, executionPolicy, agentExecutor, shellExecutor, resume: false,
        adaptiveDiagnose: effectiveDiagnose, adaptiveRepair: false, repairPlan: null,
      });
    },
  });
}

function withProjectTag(r, extra = {}) {
  const specReqs = r.project?.spec?.requirements || [];
  return {
    ok: r.ok === true,
    mode: MODES.PROJECT,
    engine: 'project-mode (WS707) -> batch-engine (WS701)',
    conclusion: r.conclusion,
    conclusion_reason: r.report?.reason ?? null,
    acceptance: r.acceptance ?? null,
    project_id: extra.project_id ?? r.project?.spec?.project_id ?? null,
    ledger_path: extra.ledger_path ?? r.project?.batch?.ledger_path ?? null,
    milestones: [...new Set(specReqs.map((rq) => rq.section).filter(Boolean))],
    project_file: r.project?.spec?.project_id ? path.join(path.resolve(r.project ? (extra.workDir || process.cwd()) : '.'), `${r.project.spec.project_id}.project.json`) : null,
    cache_hit: r.cache_hit === true,
    recovery: r.recovery ?? null,
    report: r.report ?? null,
    errors: r.errors ?? null,
  };
}

/**
 * Dispatch by selection. AUTO resolves through the classifier ON THE GOAL
 * (an explicit AUTO means "classify for me"), then delegates.
 */
export async function runByMode(selection, opts = {}) {
  if (!selection || selection.valid !== true) {
    return { ok: false, mode: null, conclusion: 'BLOCKED', reason: 'MODE_SELECTION_INVALID', code: selection?.code ?? 'MODE_SELECTION_INVALID' };
  }
  // WS816: a resume action carried by the selection (NL instruction or
  // explicit mode matching it) must reach the runtime — previously it
  // was dropped here and resume only worked via opts.resume / --resume.
  const effectiveOpts = selection.action === 'resume' ? { ...opts, resume: true } : opts;
  let mode = selection.mode;
  let classifierNote = null;
  if (mode === MODES.AUTO) {
    const c = classifyMode({ goal: effectiveOpts.goal || '' });
    mode = c.mode;
    classifierNote = c;
  }
  if (mode === MODES.BATCH) {
    const r = await runBatchMode(effectiveOpts);
    return { ...r, requested_mode: selection.mode, executed_mode: MODES.BATCH, source: selection.source, classifier: classifierNote };
  }
  if (mode === MODES.PROJECT) {
    const r = await runProjectMode(effectiveOpts);
    return { ...r, requested_mode: selection.mode, executed_mode: MODES.PROJECT, source: selection.source, classifier: classifierNote };
  }
  return { ok: false, mode, conclusion: 'BLOCKED', reason: 'MODE_NOT_EXECUTABLE', allowed: [...EXECUTION_MODES] };
}

/** Convenience: resolve + run in one call (CLI path). */
export async function selectAndRun({ explicitMode = null, instruction = null, goal = '', ...opts } = {}) {
  const selection = resolveMode({ explicitMode, instruction, goal });
  if (!selection.valid) return { selection, result: { ok: false, mode: null, conclusion: 'BLOCKED', reason: selection.code } };
  const result = await runByMode(selection, { goal, ...opts });
  return { selection, result };
}