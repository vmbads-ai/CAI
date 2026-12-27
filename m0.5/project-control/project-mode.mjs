#!/usr/bin/env node
/**
 * CAI-WORK-707 — Project Mode Foundation.
 *
 * One owner goal in, one verified project report out:
 *
 *   OWNER GOAL -> PROJECT ANALYSIS -> REQUIREMENTS -> TASK DECOMPOSITION
 *     -> BATCH EXECUTION -> EVALUATION -> IMPROVEMENT -> VERIFICATION
 *     -> PROJECT REPORT
 *
 * This is an ORCHESTRATOR over the finished WS701–706 stack, not a new
 * coordinator: execution is WS701 runBatch (+WS702 resume), evaluation
 * and improvement are WS706's sidecar loop, learning stays with the
 * WS675/676 guards, and agent tasks (no `cmd:`) run only through an
 * injected executor whose own gates (e.g. the WS632 coding cycle
 * behind authorizeDispatch) remain authoritative. No new scheduler,
 * router, queue, second ledger, or event bus: the project file is a
 * thin state envelope ({spec, status, history}) pointing at the ONE
 * batch ledger the engine already owns.
 *
 * Hard boundaries:
 * - Default DENY posture: without an injected agent executor, agent
 *   tasks stop the project honestly (COMPLETED_PARTIAL); a `cmd:`
 *   outside the caller's allowlist blocks execution before anything
 *   runs; unmet dependencies block as BLOCKED.
 * - Source of truth stays the batch ledger: project verification is
 *   verifyBatch() + per-criterion acceptance over DONE_VERIFIED tasks.
 *   COMPLETED_VERIFIED requires ALL acceptance criteria met — a green
 *   batch with unmet criteria is COMPLETED_PARTIAL, never relabeled.
 * - Idempotent resume: re-running a finished project returns the
 *   cached report; re-running an interrupted one resumes through
 *   WS702 (stale leases reclaimed, UNKNOWN requeued verify-first).
 * - Budget (cycles / agent calls / wall-clock) is a hard cap inherited
 *   from the spec; exhaustion stops with a named status.
 * - Every artifact (project file, batch ledger, sidecars, loop dir)
 *   lives under the caller-chosen workDir. No production store writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseWorkOrder, decomposeRequirements } from './batch-workorder.mjs';
import { createBatchLedger, loadBatchLedger, verifyBatch, openBatchBoard } from './batch-ledger.mjs';
import { runBatch, makePolicyExecutorForLedger } from './batch-engine.mjs';
import { validateCommandAllowlist } from './command-allowlist.mjs';
import { resumeBatch } from './batch-continuity.mjs';
import { evaluateBatchSidecar, runImprovementLoop } from './automatic-loop.mjs';

export const PROJECT_SCHEMA = 'cai-project-spec-v1';
export const PROJECT_FILE_SCHEMA = 'cai-project-v1';

export const PROJECT_RULES = Object.freeze({
  goal_analysis: 'Goal text is parsed with the WS701 work-order parser (checklist steps, depends-on, cmd:, acceptance:). A plain one-line goal becomes a single requirement. Caller-supplied steps[] win over parsing.',
  acceptance: 'Each acceptance criterion maps to a requirement (requirement_ref) or to the whole batch. MET iff the referenced task is DONE_VERIFIED (no ref: batch DONE_VERIFIED). After a verified improvement batch, an unmet criterion counts as met_via_improvement ONLY when its task was the subject of a pre-improvement bottleneck; dependents stranded behind a covered failure are re-planned into a continuation batch (WS710 B-709-1) and count as met_via_continuation only when that batch verifies DONE_VERIFIED. COMPLETED_VERIFIED requires every criterion met (directly, via improvement, or via continuation) plus a DONE_VERIFIED verification.',
  execution: 'Shell tasks (cmd:) run via WS701 makeShellExecutor in workDir. Agent tasks (no cmd:) run only via the injected agentExecutor; without one the project stops COMPLETED_PARTIAL (never fabricates execution). Allowed-command prefixes (constraints.allowed_command_prefixes) are enforced BEFORE any execution.',
  resume: 'Project state lives in <id>.project.json. Terminal projects return the cached report without re-executing. Interrupted projects resume via WS702 resumeBatch (stale-lease reclaim + UNKNOWN verify-first requeue).',
  budgets: 'spec.budget {cycles_max, agent_calls_max, wall_clock_ms_max} caps the improvement loop; wall-clock also caps the project run. Exhaustion => STOPPED_BUDGET_EXHAUSTED.',
  dependencies: 'spec.dependencies lists other project_ids that must be COMPLETED_VERIFIED (their project files under the same workDir) before this project executes; otherwise BLOCKED, nothing runs.',
});

/* ------------------------------------------------------------------ *
 * WS-A: project specification + validation.                           *
 * ------------------------------------------------------------------ */

const newId = (p) => `${p}-${new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;

export function analyzeGoal(goalText, { projectId = null, steps = null, acceptance = null } = {}) {
  let requirements; let warnings = [];
  if (Array.isArray(steps) && steps.length) {
    requirements = steps.map((s, i) => ({
      id: `R${i + 1}`,
      text: String(s.text || s.title || '').trim(),
      depends_on: (s.depends_on || []).filter((d) => typeof d === 'string'),
      command: s.command || null,
      file_ownership: Array.isArray(s.file_ownership) ? s.file_ownership : [],
      inputs: Array.isArray(s.inputs) ? s.inputs : [],
      worker: s.worker || null,
      acceptance: s.acceptance || null,
    })).filter((r) => r.text);
  } else {
    const parsed = parseWorkOrder(String(goalText || ''));
    requirements = parsed.requirements;
    warnings = parsed.warnings || [];
    if (!requirements.length && String(goalText || '').trim()) {
      requirements = [{ id: 'R1', text: String(goalText).trim().slice(0, 500), depends_on: [], command: null, file_ownership: [], worker: null, acceptance: null }];
    }
  }
  return {
    project_id: projectId || newId('PROJ'),
    requirements,
    warnings,
    acceptance_criteria: acceptance || requirements.map((r, i) => ({
      id: `AC${i + 1}`,
      text: r.acceptance || `Requirement ${r.id} demonstrated with checksum-verified evidence.`,
      requirement_ref: r.id,
    })),
  };
}

export function validateProjectSpec(spec) {
  const errors = [];
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return { ok: false, errors: [{ code: 'SPEC_OBJECT_REQUIRED' }] };
  if (spec.schema !== PROJECT_SCHEMA) errors.push({ code: 'SCHEMA_INVALID', field: 'schema', message: `schema must be ${PROJECT_SCHEMA}` });
  if (typeof spec.project_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(spec.project_id)) errors.push({ code: 'PROJECT_ID_INVALID', field: 'project_id' });
  if (typeof spec.goal !== 'string' || !spec.goal.trim()) errors.push({ code: 'GOAL_REQUIRED', field: 'goal' });
  if (!Array.isArray(spec.requirements) || !spec.requirements.length) errors.push({ code: 'REQUIREMENTS_REQUIRED', field: 'requirements' });
  const reqIds = new Set();
  for (const r of spec.requirements || []) {
    if (!r || typeof r.id !== 'string' || !r.id) { errors.push({ code: 'REQUIREMENT_ID_REQUIRED' }); continue; }
    if (reqIds.has(r.id)) errors.push({ code: 'DUPLICATE_REQUIREMENT', field: r.id });
    reqIds.add(r.id);
    if (typeof r.text !== 'string' || !r.text.trim()) errors.push({ code: 'REQUIREMENT_TEXT_REQUIRED', field: r.id });
    if (typeof r.command === 'string' && /[\n\r]/.test(r.command)) errors.push({ code: 'COMMAND_MULTILINE', field: r.id, message: 'multi-line commands would corrupt the generated work order; use a script file instead' });
    for (const d of r.depends_on || []) {
      if (d === r.id) errors.push({ code: 'SELF_DEPENDENCY', field: r.id });
    }
  }
  for (const r of spec.requirements || []) {
    for (const d of r.depends_on || []) {
      if (!reqIds.has(d)) errors.push({ code: 'DANGLING_DEPENDENCY', field: `${r.id}->${d}` });
    }
  }
  const cycle = findCycle(spec.requirements || []);
  if (cycle) errors.push({ code: 'DEPENDENCY_CYCLE', field: cycle.join('->') });
  for (const ac of spec.acceptance_criteria || []) {
    if (ac.requirement_ref && !reqIds.has(ac.requirement_ref)) errors.push({ code: 'ACCEPTANCE_REF_UNKNOWN', field: ac.id || '?', message: `references ${ac.requirement_ref}` });
    if (typeof ac.text !== 'string' || !ac.text.trim()) errors.push({ code: 'ACCEPTANCE_TEXT_REQUIRED', field: ac.id || '?' });
  }
  const b = spec.budget || {};
  for (const k of ['cycles_max', 'agent_calls_max', 'wall_clock_ms_max']) {
    if (b[k] !== undefined && !(Number.isFinite(Number(b[k])) && Number(b[k]) >= 0)) errors.push({ code: 'BUDGET_INVALID', field: `budget.${k}` });
  }
  return { ok: errors.length === 0, errors };
}

function findCycle(reqs) {
  const graph = new Map(reqs.map((r) => [r.id, r.depends_on || []]));
  const state = new Map();
  const stack = [];
  const visit = (n) => {
    if (state.get(n) === 1) return [...stack.slice(stack.indexOf(n)), n];
    if (state.get(n) === 2) return null;
    state.set(n, 1); stack.push(n);
    for (const d of graph.get(n) || []) { const c = visit(d); if (c) return c; }
    stack.pop(); state.set(n, 2);
    return null;
  };
  for (const id of graph.keys()) { const c = visit(id); if (c) return c; }
  return null;
}

export function buildProjectSpec({ goal, projectId = null, steps = null, acceptance = null, scope = null, constraints = {}, budget = {}, dependencies = [], executionPolicy = {} } = {}) {
  const analyzed = analyzeGoal(goal, { projectId, steps, acceptance });
  return {
    schema: PROJECT_SCHEMA,
    project_id: analyzed.project_id,
    goal: String(goal || '').trim() || analyzed.requirements.map((r) => r.text).join('; '),
    scope: scope || 'repository-level isolated workspace',
    requirements: analyzed.requirements,
    acceptance_criteria: analyzed.acceptance_criteria,
    constraints: {
      isolated_workspace_required: constraints.isolated_workspace_required !== false,
      allowed_command_prefixes: Array.isArray(constraints.allowed_command_prefixes) ? constraints.allowed_command_prefixes : null,
      ...constraints,
    },
    budget: {
      cycles_max: budget.cycles_max ?? 2,
      agent_calls_max: budget.agent_calls_max ?? 4,
      wall_clock_ms_max: budget.wall_clock_ms_max ?? 600000,
    },
    dependencies: (dependencies || []).filter((d) => typeof d === 'string'),
    execution_policy: {
      auto_improve: executionPolicy.auto_improve !== false,
      max_attempts: executionPolicy.max_attempts ?? 1,
      concurrency: executionPolicy.concurrency ?? 2,
      require_verification: executionPolicy.require_verification !== false,
      ...executionPolicy,
    },
    status: 'DRAFT',
    analysis_warnings: analyzed.warnings,
  };
}

/* ------------------------------------------------------------------ *
 * Project file persistence (single-writer envelope).                  *
 * ------------------------------------------------------------------ */

export const projectFilePath = (workDir, projectId) => path.join(path.resolve(workDir), `${projectId}.project.json`);
export const projectLedgerPath = (workDir, projectId) => path.join(path.resolve(workDir), `${projectId}-ledger.json`);

function saveProject(workDir, proj) {
  const p = projectFilePath(workDir, proj.spec.project_id);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  // WS712 multi-process guard: a verified terminal envelope is
  // monotonic — a concurrent stale writer must never downgrade
  // COMPLETED_VERIFIED back to a lesser status. Re-read at save time;
  // the on-disk terminal verdict always wins.
  try {
    const existing = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (existing?.spec?.status === 'COMPLETED_VERIFIED' && proj.spec.status !== 'COMPLETED_VERIFIED') return p;
  } catch { /* no existing envelope yet */ }
  const tmp = `${p}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, JSON.stringify(proj, null, 2) + '\n');
  fs.renameSync(tmp, p);
  return p;
}
export function loadProject(workDir, projectId) {
  try { return JSON.parse(fs.readFileSync(projectFilePath(workDir, projectId), 'utf8')); }
  catch { return null; }
}

function transition(proj, status, note = null) {
  proj.spec.status = status;
  proj.history.push({ at: new Date().toISOString(), status, note });
}

/**
 * Create (or load existing) project: validate spec, decompose to a
 * WS701 batch, persist envelope. Returns { ok, project, errors }.
 */
export function createProject(spec, { workDir } = {}) {
  const v = validateProjectSpec(spec);
  if (!v.ok) return { ok: false, errors: v.errors, project: null };
  if (!workDir) return { ok: false, errors: [{ code: 'WORKDIR_REQUIRED' }], project: null };
  fs.mkdirSync(path.resolve(workDir), { recursive: true });
  const existing = loadProject(workDir, spec.project_id);
  if (existing) return { ok: true, project: existing, created: false, errors: [] };
  // NOTE: do NOT embed the raw goal here — a markdown goal contains its
  // own checklist lines, which the parser would count a second time
  // (duplicate requirements). The goal lives in spec.goal (envelope);
  // the work order carries only the derived steps.
  const workorder = [
    `# Project ${spec.project_id}`, '',
    '## Steps',
    ...spec.requirements.map((r) => {
      const dep = (r.depends_on || []).length ? ` depends on ${r.depends_on.join(', ')}` : '';
      const files = (r.file_ownership || []).length ? ` files: ${r.file_ownership.join(', ')}` : '';
      const inputs = (r.inputs || []).length ? ` inputs: ${r.inputs.join(', ')}` : '';
      const cmd = r.command ? ` \`cmd: ${r.command}\`` : '';
      const acc = r.acceptance ? ` acceptance: ${r.acceptance}` : '';
      return `- [ ] ${r.text}${dep}${files}${inputs}${cmd}${acc}`;
    }),
  ].join('\n') + '\n';
  const { requirements, warnings } = parseWorkOrder(workorder);
  const { tasks, warnings: dw } = decomposeRequirements(requirements, { batchId: spec.project_id });
  const ledgerPath = projectLedgerPath(workDir, spec.project_id);
  createBatchLedger(ledgerPath, { batchId: spec.project_id, requirements, tasks });
  const proj = {
    schema: PROJECT_FILE_SCHEMA,
    spec: { ...spec, status: 'PLANNED' },
    workorder_markdown: workorder,
    batch: { batch_id: spec.project_id, ledger_path: ledgerPath },
    history: [{ at: new Date().toISOString(), status: 'PLANNED', note: 'decomposed into WS701 batch' }],
    warnings: [...warnings, ...dw],
    last_report: null,
  };
  saveProject(workDir, proj);
  return { ok: true, project: proj, created: true, errors: [] };
}

/* ------------------------------------------------------------------ *
 * Acceptance evaluation over the batch ledger.                        *
 * ------------------------------------------------------------------ */

export function evaluateAcceptance(spec, ledger) {
  const byReq = new Map((ledger?.tasks || []).map((t) => [t.requirement_ref, t]));
  const criteria = (spec.acceptance_criteria || []).map((ac) => {
    const task = ac.requirement_ref ? byReq.get(ac.requirement_ref) : null;
    const met = ac.requirement_ref
      ? !!task && task.state === 'DONE_VERIFIED'
      : (ledger?.tasks || []).every((t) => t.state === 'DONE_VERIFIED') && (ledger?.tasks || []).length > 0;
    return {
      id: ac.id, text: ac.text, requirement_ref: ac.requirement_ref || null,
      task_id: task?.task_id || null, task_state: task?.state || null,
      met, evidence_count: (task?.evidence || []).length || 0,
    };
  });
  return { criteria, all_met: criteria.length > 0 && criteria.every((c) => c.met), met_count: criteria.filter((c) => c.met).length };
}

/* ------------------------------------------------------------------ *
 * WS-C..H: end-to-end project run.                                    *
 * ------------------------------------------------------------------ */

// WORK921: COMPLETED_PARTIAL and STOPPED_BUDGET_EXHAUSTED are RESUMABLE, not
// terminal — a later invocation (new OpenCode session / supervisor cycle)
// re-enters via WS702 resume + a fresh improvement-loop budget instead of
// returning the cached partial verdict forever. Only COMPLETED_VERIFIED
// (verify-first), BLOCKED and STOPPED_INVALID_SPEC are cache-terminal.
const TERMINAL_PROJECT = new Set(['COMPLETED_VERIFIED', 'BLOCKED', 'STOPPED_INVALID_SPEC']);

export async function runProject({
  workDir, projectId, spec = null,
  shellExecutor = null, agentExecutor = null,
  entries = [],
  probe = null, networkWaitMaxMs = 0,
} = {}) {
  const started = Date.now();
  let proj = projectId ? loadProject(workDir, projectId) : null;
  if (!proj && spec) {
    const created = createProject(spec, { workDir });
    if (!created.ok) return { ok: false, conclusion: 'STOPPED_INVALID_SPEC', errors: created.errors, project: null };
    proj = created.project;
  }
  if (!proj) return { ok: false, conclusion: 'BLOCKED', errors: [{ code: 'PROJECT_NOT_FOUND' }], project: null };
  const { spec: s } = proj;
  const ledgerPath = proj.batch.ledger_path;
  const wallMax = Number(s.budget?.wall_clock_ms_max ?? 600000);
  const overBudget = () => (Date.now() - started) > wallMax;

  // Idempotent: terminal project -> cached report, zero re-execution.
  // WS816 verify-first: a COMPLETED_VERIFIED cache hit must still prove
  // its checkpoint — if the batch ledger is missing/corrupt or no
  // longer verifies DONE_VERIFIED, fail CLOSED (BLOCKED) instead of
  // replaying a stale envelope verdict. The on-disk terminal envelope
  // is deliberately NOT downgraded here (WS712 monotonic guard); this
  // run simply cannot attest COMPLETED_VERIFIED.
  if (TERMINAL_PROJECT.has(s.status) && proj.last_report) {
    if (s.status === 'COMPLETED_VERIFIED') {
      let checkpointOk = false;
      try { checkpointOk = verifyBatch(ledgerPath)?.conclusion === 'DONE_VERIFIED'; } catch { checkpointOk = false; }
      if (!checkpointOk) {
        return {
          ok: false,
          conclusion: 'BLOCKED',
          project: proj,
          report: { conclusion: 'BLOCKED', reason: 'CHECKPOINT_INVALID', acceptance: null, evaluation: null, improvement: null },
          cache_hit: false,
          errors: [{ code: 'CHECKPOINT_INVALID', ledger_path: ledgerPath }],
        };
      }
    }
    return { ok: s.status === 'COMPLETED_VERIFIED', conclusion: s.status, project: proj, report: proj.last_report, cache_hit: true };
  }

  // Dependency gate (fail-closed before anything runs).
  for (const depId of s.dependencies || []) {
    const dep = loadProject(workDir, depId);
    if (!dep || dep.spec.status !== 'COMPLETED_VERIFIED') {
      transition(proj, 'BLOCKED', `dependency ${depId} not COMPLETED_VERIFIED (status=${dep?.spec?.status || 'MISSING'})`);
      saveProject(workDir, proj);
      const report = { conclusion: 'BLOCKED', reason: `DEPENDENCY_NOT_READY:${depId}`, acceptance: null, evaluation: null, improvement: null };
      proj.last_report = report; saveProject(workDir, proj);
      return { ok: false, conclusion: 'BLOCKED', project: proj, report };
    }
  }

  // Command allowlist gate (before execution).
  const ledger0 = loadBatchLedger(ledgerPath);
  const prefixes = s.constraints?.allowed_command_prefixes;
  if (Array.isArray(prefixes) && prefixes.length) {
    // WS966 bo sung: kiem argv tung doan theo token, khong tien to chuoi.
    const violations = (ledger0.tasks || []).filter((t) => t.command
      && !validateCommandAllowlist(String(t.command), prefixes).ok);
    if (violations.length) {
      transition(proj, 'BLOCKED', `command not in allowlist: ${violations.map((t) => t.task_id).join(',')}`);
      const report = { conclusion: 'BLOCKED', reason: 'COMMAND_NOT_ALLOWLISTED', violations: violations.map((t) => ({ task_id: t.task_id, command: t.command })), acceptance: null, evaluation: null, improvement: null };
      proj.last_report = report; saveProject(workDir, proj);
      return { ok: false, conclusion: 'BLOCKED', project: proj, report };
    }
  }

  // WS790 unified policy: PROJECT defaults to the STAGED executor when
  // every shell task declares outputs (contract-complete); prior
  // milestones' published outputs materialize per invocation. Otherwise
  // (undeclared shell tasks sharing the workspace) legacy direct is kept.
  const shellExec = shellExecutor
    || makePolicyExecutorForLedger(ledgerPath, path.resolve(workDir));
  const combinedExecutor = async (task, ctx) => {
    if (task.command) return shellExec(task, ctx);
    if (!agentExecutor) return { ok: false, unknown: true, reason: 'AGENT_EXECUTOR_NOT_CONFIGURED' };
    return agentExecutor(task, ctx);
  };

  transition(proj, 'RUNNING', 'batch execution');
  saveProject(workDir, proj);
  let run;
  const hasClaimed = (ledger0.tasks || []).some((t) => ['CLAIMED', 'RUNNING', 'VERIFYING'].includes(t.state));
  // WS708: UNKNOWN tasks also take the resume path — WS702 requeues them
  // verify-first (valid checkpoint => idempotent replay without
  // re-execution; unproven => fresh execution). Plain runBatch would
  // never claim UNKNOWN tasks, silently stranding them.
  const hasUnknown = (ledger0.tasks || []).some((t) => t.state === 'UNKNOWN');
  if (hasClaimed || hasUnknown || s.status !== 'PLANNED') {
    // Interrupted earlier run: WS702 resume (reclaim + verify-first).
    const resumed = await resumeBatch({ ledgerPath, executor: combinedExecutor, concurrency: s.execution_policy?.concurrency ?? 2, maxAttempts: s.execution_policy?.max_attempts ?? 1, evidenceRoot: path.resolve(workDir), probe, networkWaitMaxMs });
    run = resumed.run;
  } else {
    run = await runBatch({ ledgerPath, executor: combinedExecutor, concurrency: s.execution_policy?.concurrency ?? 2, maxAttempts: s.execution_policy?.max_attempts ?? 1, evidenceRoot: path.resolve(workDir), networkProbe: probe, networkWaitMaxMs });
  }
  let verification = verifyBatch(ledgerPath);
  let improvement = null;

  const finish = (conclusion, extra = {}) => {
    transition(proj, conclusion, extra.note || null);
    const ledger = loadBatchLedger(ledgerPath);
    // Caller may supply a pre-annotated acceptance (met_via_improvement
    // mapping); otherwise judge strictly on task states.
    const acceptance = extra.acceptance || evaluateAcceptance(s, ledger);
    const ev = evaluateBatchSidecar(ledgerPath, {});
    const report = {
      schema: PROJECT_FILE_SCHEMA,
      project_id: s.project_id, goal: s.goal,
      conclusion, cache_hit: false,
      batch: { conclusion: verification.conclusion, gaps: verification.gaps },
      acceptance,
      evaluation: ev.report ? { conclusion: ev.report.conclusion, overall: ev.report.overall, bottlenecks: (ev.report.bottlenecks || []).map((b) => b.kind), sidecar: ev.sidecar_path, cache_hit: ev.cache_hit } : null,
      improvement,
      learning: improvement ? improvement.learning : null,
      wall_clock_ms: Date.now() - started,
      authorization: { granted: false, decision: 'NOT_GRANTED', note: 'project mode orchestrates existing gates; dispatch authority unchanged' },
      ...extra.report,
    };
    proj.last_report = report;
    saveProject(workDir, proj);
    return { ok: conclusion === 'COMPLETED_VERIFIED', conclusion, project: proj, report };
  };

  if (overBudget()) return finish('STOPPED_BUDGET_EXHAUSTED', { note: 'wall-clock budget exhausted during execution' });

  if (verification.conclusion === 'DONE_VERIFIED') {
    const ledger = loadBatchLedger(ledgerPath);
    const acc = evaluateAcceptance(s, ledger);
    return finish(acc.all_met ? 'COMPLETED_VERIFIED' : 'COMPLETED_PARTIAL', { note: acc.all_met ? 'batch verified + all acceptance met' : 'batch verified but acceptance unmet' });
  }

  // Not verified: try the WS706 improvement loop when policy allows.
  if (s.execution_policy?.auto_improve !== false && !overBudget()) {
    transition(proj, 'RUNNING', 'improvement loop');
    saveProject(workDir, proj);
    // Pre-improvement bottleneck subjects (for met_via_improvement mapping).
    const preEv = evaluateBatchSidecar(ledgerPath, {});
    const coveredTaskIds = new Set((preEv.report?.bottlenecks || []).map((b) => b.subject).filter(Boolean));
    improvement = await runImprovementLoop({
      ledgerPath, workDir: path.join(path.resolve(workDir), `${s.project_id}-loop`),
      cyclesMax: s.budget?.cycles_max ?? 2,
      agentCallsMax: s.budget?.agent_calls_max ?? 4,
      wallClockMsMax: Math.max(1, wallMax - (Date.now() - started)),
      agentExecutor: agentExecutor || null,
      shellExecutor: shellExec,
      maxAttempts: s.execution_policy?.max_attempts ?? 1,
      concurrency: s.execution_policy?.concurrency ?? 2,
      entries,
    });
    proj.entries = improvement.entries;
    if (improvement.conclusion === 'COMPLETED_IMPROVED') {
      // Improvement batch verified. A criterion counts only if met
      // directly OR covered: its task was a pre-improvement bottleneck
      // subject and the improvement batch is DONE_VERIFIED. Annotate
      // met_via_improvement so the report never hides the distinction.
      const ledger = loadBatchLedger(ledgerPath);
      const acc = evaluateAcceptance(s, ledger);
      for (const c of acc.criteria) if (!c.met && c.task_id && coveredTaskIds.has(c.task_id)) c.met_via_improvement = true;
      // WS710 (B-709-1): dependents stranded behind a covered failure
      // (source ledger is immutable, so they can never run there) are
      // re-planned into a continuation batch — only when every
      // dependency is DONE_VERIFIED or covered, and only tasks this
      // run can actually execute (cmd present, or an agent executor).
      let continuation = null;
      if (!overBudget()) {
        const byTaskId = new Map((ledger.tasks || []).map((t) => [t.task_id, t]));
        const runnable = (t) => !!t.command || !!agentExecutor;
        const satisfied = (depId) => {
          const dt = byTaskId.get(depId);
          return !!dt && (dt.state === 'DONE_VERIFIED' || coveredTaskIds.has(depId));
        };
        const contSet = new Set();
        let grew = true;
        while (grew) {
          grew = false;
          for (const t of ledger.tasks || []) {
            if (contSet.has(t.task_id) || t.state === 'DONE_VERIFIED') continue;
            if (!runnable(t)) continue;
            const crit = acc.criteria.find((c) => c.task_id === t.task_id);
            if (crit && (crit.met || crit.met_via_improvement)) continue;
            const depsOk = (t.dependencies || []).every((d) => satisfied(d) || contSet.has(d));
            if (depsOk) { contSet.add(t.task_id); grew = true; }
          }
        }
        if (contSet.size) {
          const contTasks = (ledger.tasks || []).filter((t) => contSet.has(t.task_id));
          const remap = new Map(contTasks.map((t, i) => [t.task_id, `R${i + 1}`]));
          const contReqs = contTasks.map((t, i) => ({
            id: `R${i + 1}`, text: t.description || t.title || t.task_id,
            depends_on: (t.dependencies || []).filter((d) => remap.has(d)).map((d) => remap.get(d)),
            command: t.command || null,
            file_ownership: t.file_ownership || [],
            worker: t.assigned_worker && t.assigned_worker !== 'AUTO' ? t.assigned_worker : null,
            acceptance: t.acceptance_criteria || null,
          }));
          const contBatchId = `${s.project_id}-CONT`;
          const contLedger = path.join(path.resolve(workDir), `${contBatchId}-ledger.json`);
          const { requirements: cReqs } = parseWorkOrder([
            `# Continuation for ${s.project_id}`, '', '## Steps',
            ...contReqs.map((r) => `- [ ] ${r.text}${r.depends_on.length ? ` depends on ${r.depends_on.join(', ')}` : ''}${r.command ? ` \`cmd: ${r.command}\`` : ''}`),
          ].join('\n') + '\n');
          const { tasks: cTasks } = decomposeRequirements(cReqs, { batchId: contBatchId });
          createBatchLedger(contLedger, { batchId: contBatchId, requirements: cReqs, tasks: cTasks });
          const contRun = await runBatch({
            ledgerPath: contLedger, executor: combinedExecutor,
            concurrency: s.execution_policy?.concurrency ?? 2,
            maxAttempts: s.execution_policy?.max_attempts ?? 1,
            evidenceRoot: path.resolve(workDir),
          });
          const contVerification = verifyBatch(contLedger);
          const contLedgerObj = loadBatchLedger(contLedger);
          continuation = { batch_id: contBatchId, ledger: contLedger, conclusion: contVerification.conclusion, tasks: contTasks.length, stats: contRun.stats };
          if (contVerification.conclusion === 'DONE_VERIFIED') {
            const doneByRef = new Map((contLedgerObj.tasks || []).map((t) => [t.requirement_ref, t]));
            for (const c of acc.criteria) {
              if (c.met || c.met_via_improvement) continue;
              const orig = byTaskId.get(c.task_id);
              const idx = contTasks.findIndex((t) => t.task_id === c.task_id);
              const ct = idx >= 0 ? doneByRef.get(`R${idx + 1}`) : null;
              if (ct?.state === 'DONE_VERIFIED') c.met_via_continuation = true;
              void orig;
            }
          }
        }
      }
      acc.all_met = acc.criteria.every((c) => c.met || c.met_via_improvement || c.met_via_continuation);
      acc.met_count = acc.criteria.filter((c) => c.met || c.met_via_improvement || c.met_via_continuation).length;
      return finish(acc.all_met ? 'COMPLETED_VERIFIED' : 'COMPLETED_PARTIAL', { note: 'improvement batch DONE_VERIFIED; acceptance judged with met_via_improvement/continuation mapping', acceptance: acc, report: { continuation } });
    }
    if (improvement.conclusion === 'STOPPED_BUDGET_EXHAUSTED') return finish('STOPPED_BUDGET_EXHAUSTED', { note: 'improvement loop budget exhausted' });
    return finish('COMPLETED_PARTIAL', { note: `improvement stopped: ${improvement.conclusion}` });
  }
  return finish('COMPLETED_PARTIAL', { note: 'not verified; auto-improve disabled or unavailable' });
}

/**
 * Human-readable project report (Vietnamese), from a finished run.
 */
export function buildProjectReportMarkdown(report) {
  if (!report) return '# Project Report\n\n(Chưa có báo cáo — project chưa chạy.)\n';
  const acc = report.acceptance;
  const lines = [
    `# Project Report — ${report.project_id}`,
    '',
    `- **Mục tiêu:** ${report.goal}`,
    `- **Kết luận:** ${report.conclusion}`,
    `- **Batch:** ${report.batch?.conclusion || '?'}` + (report.batch?.gaps?.length ? ` (gaps: ${report.batch.gaps.join('; ')})` : ''),
    `- **Evaluation:** ${report.evaluation ? `${report.evaluation.conclusion} overall=${report.evaluation.overall?.score ?? 'null'}` : 'chưa đánh giá'}`,
    `- **Thời gian:** ${report.wall_clock_ms ?? '?'}ms`,
    '',
    '## Acceptance criteria',
  ];
  if (acc) for (const c of acc.criteria) lines.push(`- [${c.met || c.met_via_improvement || c.met_via_continuation ? 'x' : ' '}] ${c.id} (${c.requirement_ref || 'toàn batch'}): ${c.text} — task=${c.task_id || '-'} state=${c.task_state || '-'} evidence=${c.evidence_count}${c.met_via_improvement ? ' (đạt qua improvement đã verify)' : ''}${c.met_via_continuation ? ' (đạt qua continuation batch đã verify)' : ''}${!c.met && !c.met_via_improvement && !c.met_via_continuation ? ' (CHƯA ĐẠT)' : ''}`);
  else lines.push('- (chưa chấm)');
  lines.push('', '## Bottlenecks & improvement');
  if (report.evaluation?.bottlenecks?.length) for (const b of report.evaluation.bottlenecks) lines.push(`- ${b}`);
  else lines.push('- Không có bottleneck.');
  if (report.improvement) lines.push(`- Improvement loop: ${report.improvement.conclusion} (verified_learned=${report.improvement.learning?.verified_learned ?? 0})`);
  if (report.continuation) lines.push(`- Continuation batch: ${report.continuation.batch_id} → ${report.continuation.conclusion} (${report.continuation.tasks} tasks)`);
  lines.push('', '## Governance', '- Authorization: NOT_GRANTED (dispatch authority unchanged; agent tasks require an injected executor behind existing gates).', `- Learning (VERIFIED only): ${report.learning?.verified_learned ?? 0} entries.`);
  return lines.join('\n') + '\n';
}
