#!/usr/bin/env node
/**
 * WS637 Cognitive Core shadow planning MVP (offline, propose-only);
 * WS638 adds the supervised submit -> TaskBoard -> coordinator-DENY step.
 *
 * Goal -> Observe -> Attention(Plan) -> Validate -> Propose.
 *
 * This is a THIN adapter over machinery that already exists: isolated
 * TaskBoard observation (strict, fail-closed), self-planner
 * (observeState shape / planFromState / validatePlan / classifyBlocker)
 * and continuous-autonomy discovery/prioritization underneath. It emits
 * exactly one structured proposal: either a coding request that the
 * existing coding loop (WS623) can consume unchanged, or a BLOCKED
 * verdict with a coded reason.
 *
 * Hard boundaries:
 * - buildCognitiveProposal submits/dispatches/executes nothing.
 * - WS638 submitCognitiveProposal is the separate, explicit step: it
 *   submits the validated coding request to the ISOLATED TaskBoard via
 *   the existing local-task-submit and runs ONE coordinator cycle with
 *   the default DENY authorizer (executor must never be called). No
 *   ALLOW path exists in this module; authorization stays NOT_GRANTED.
 * - Observation is strict for the isolated ledger: missing/corrupt board
 *   is a coded BLOCKED, never silently treated as "no work".
 * - Trusted registry inputs (gate/candidates/blocker files) are read only
 *   when the caller supplies explicit paths; unreadable supplied files
 *   fail closed instead of degrading to invented defaults.
 * - All user text is redacted with the existing redactSecrets before it
 *   reaches the proposal/report.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TaskBoard, validateBoard } from './task-board.mjs';
import { planFromState, classifyBlocker } from './self-planner.mjs';
import { validateCodingRequest } from './local-coding-loop.mjs';
import { redactSecrets } from './cai-runner.mjs';
import { submitLocalTaskFile } from './local-task-submit.mjs';
import { runCoordinatorCycle } from './coordinator.mjs';
import { defaultAuthorizeDispatch } from './controlled-executor.mjs';

export const COGNITIVE_PROPOSAL_SCHEMA = 'cai-cognitive-proposal-v1';
export const COGNITIVE_TASKBOARD_SCHEMA = 'cai-cognitive-taskboard-integration-v1';

function sha256Hex(data) { return crypto.createHash('sha256').update(data).digest('hex'); }
function shaFile(p) { return sha256Hex(fs.readFileSync(p)); }
function redact(v) { return typeof v === 'string' ? redactSecrets(v) : v; }

function strictReadJson(p, label) {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(p, 'utf8')) };
  } catch (e) {
    return { ok: false, reason: `OBSERVE_${label}_UNREADABLE`, detail: String(e?.message || e).slice(0, 200) };
  }
}

// Strict isolated observation. Unlike self-planner.observeState (lenient,
// for the canonical backlog loop), a missing/corrupt isolated ledger is a
// hard failure here: shadow planning must never invent an empty board.
export function observeIsolatedState({ ledgerPath, progressPath = null, gatePath = null, candidatesPath = null, blockerPath = null } = {}) {
  let ledgerRaw;
  try {
    ledgerRaw = fs.readFileSync(ledgerPath);
  } catch (e) {
    return { ok: false, reason: 'OBSERVE_LEDGER_UNREADABLE', detail: String(e?.message || e).slice(0, 200) };
  }
  let ledger;
  try {
    ledger = JSON.parse(ledgerRaw.toString('utf8'));
  } catch (e) {
    return { ok: false, reason: 'OBSERVE_LEDGER_UNREADABLE', detail: String(e?.message || e).slice(0, 200) };
  }
  const boardCheck = validateBoard(ledger);
  if (!boardCheck.ok) return { ok: false, reason: 'OBSERVE_LEDGER_INVALID', detail: boardCheck.errors };
  let progress = { items: {} };
  if (progressPath) {
    const r = strictReadJson(progressPath, 'PROGRESS');
    if (!r.ok) return r;
    progress = r.value && typeof r.value === 'object' ? r.value : { items: {} };
    if (!progress.items || typeof progress.items !== 'object') progress = { ...progress, items: {} };
  }
  let gate = null;
  if (gatePath) {
    const r = strictReadJson(gatePath, 'GATE');
    if (!r.ok) return r;
    gate = r.value;
  }
  let candidates = null;
  if (candidatesPath) {
    const r = strictReadJson(candidatesPath, 'CANDIDATES');
    if (!r.ok) return r;
    candidates = r.value;
  }
  let blockers = '';
  if (blockerPath) {
    try { blockers = fs.readFileSync(blockerPath, 'utf8'); }
    catch (e) { return { ok: false, reason: 'OBSERVE_BLOCKERS_UNREADABLE', detail: String(e?.message || e).slice(0, 200) }; }
  }
  const stateCounts = {};
  for (const t of ledger.tasks ?? []) stateCounts[t.state] = (stateCounts[t.state] ?? 0) + 1;
  return {
    ok: true,
    state: { ledger, gate, candidates, progress, blockers, observed_at: new Date().toISOString() },
    summary: { ledgerHash: sha256Hex(ledgerRaw), taskCount: (ledger.tasks ?? []).length, stateCounts },
  };
}

export function buildCognitiveProposal({
  root, ledgerPath, goal, goals,
  progressPath = null, gatePath = null, candidatesPath = null, blockerPath = null,
  maxItems = 1,
} = {}) {
  const stages = [];
  const blocked = (reason, detail = null) => {
    stages.push({ stage: 'proposal', ok: false, reason, detail });
    return {
      ok: false, schema: COGNITIVE_PROPOSAL_SCHEMA, status: 'BLOCKED', reason, detail,
      stages, authorization: { granted: false, decision: 'NOT_GRANTED', submitted: false, executed: false },
    };
  };
  const rootAbs = path.resolve(root);
  const goalList = Array.isArray(goals) ? goals : (goal ? [goal] : []);
  if (goalList.length === 0 || goalList.some((g) => !g || typeof g !== 'object' || Array.isArray(g))) {
    return blocked('GOAL_INVALID', 'exactly one goal object is required for the shadow MVP');
  }
  const g0 = goalList[0];

  const observed = observeIsolatedState({ ledgerPath, progressPath, gatePath, candidatesPath, blockerPath });
  if (!observed.ok) return blocked(observed.reason, observed.detail);
  stages.push({ stage: 'observe', ok: true, detail: observed.summary });

  // Attention + plan: reuse self-planner exactly (validatePlan inside).
  const planned = planFromState({ state: observed.state, goals: goalList, maxItems: Math.max(1, maxItems), repoRoot: rootAbs });
  if (!planned.ok) return blocked('PLAN_INVALID', planned.errors);
  const items = planned.plan.items;
  stages.push({ stage: 'plan', ok: true, detail: { itemCount: items.length, ids: items.map((i) => i.id) } });
  if (items.length === 0) return blocked('NO_ELIGIBLE_ITEM', 'planner produced no item (all filtered as blocked/duplicate/seen)');

  const selected = items[0];
  const blockerClass = classifyBlocker(`${selected.title} ${selected.acceptance ?? ''} ${selected.kind ?? ''}`);
  if (blockerClass !== 'UNKNOWN') {
    return blocked(`BLOCKER_${blockerClass.replace(/^BLOCKED_/, '')}`, { item: selected.id, classification: blockerClass });
  }

  // Coding fields come from the originating goal (plan items carry only
  // title/deps/priority/acceptance). Match by derived GOAL- id when
  // possible, else fall back to the single supplied goal.
  const goalForItem = goalList.find((g) => selected.id === `GOAL-${crypto.createHash('sha1').update(String(g.id || g.title || g)).digest('hex').slice(0, 12)}`) ?? g0;
  const candidate = {
    id: goalForItem.id ?? goalForItem.task_id ?? selected.id,
    title: redact(String(selected.title ?? '')),
    description: redact(String(goalForItem.description ?? goalForItem.objective ?? selected.title ?? '')),
    acceptance: redact(String(selected.acceptance ?? goalForItem.acceptance ?? '')),
    files: goalForItem.files,
    testCommand: goalForItem.testCommand,
  };
  const v = validateCodingRequest(candidate);
  if (!v.ok) return blocked('CODING_REQUEST_INVALID', v.errors);

  // Analyse targets read-only: existence + before-hashes as evidence.
  const expectedHashes = {};
  for (const rel of v.request.files) {
    const abs = path.join(rootAbs, rel);
    let st = null;
    try { st = fs.statSync(abs); } catch { /* missing */ }
    if (!st || !st.isFile()) return blocked('TARGET_FILE_NOT_FOUND', rel);
    expectedHashes[rel] = shaFile(abs);
  }
  stages.push({ stage: 'propose', ok: true, detail: { files: v.request.files } });

  return {
    ok: true,
    schema: COGNITIVE_PROPOSAL_SCHEMA,
    status: 'PROPOSED',
    goal: { id: g0.id ?? g0.task_id ?? null, title: redact(String(g0.title ?? g0.description ?? '')) },
    observed: observed.summary,
    plan: { items: items.map((i) => ({ id: i.id, title: redact(String(i.title ?? '')), priority: i.priority, kind: i.kind, deps: i.deps })), errors: planned.errors },
    selected: { id: selected.id, classification: blockerClass },
    codingRequest: { ...v.request, expected_hashes: expectedHashes },
    authorization: { granted: false, decision: 'NOT_GRANTED', submitted: false, executed: false, note: 'shadow proposal only; submission/dispatch remain separate explicit steps' },
    stages,
  };
}

// ---------------------------------------------------------------------------
// WS638: proposal -> isolated TaskBoard -> coordinator DENY (supervised,
// no execution). Thin wiring over the existing submit/coordinator path
// (same board-task shape as WS632 runCodingCoordinatorCycle). The board
// row carries only files + expected_hashes handler params: testCommand
// and any diff stay OUTSIDE the board (proposal/workspace only).
// ---------------------------------------------------------------------------

function sameStringArray(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
}
function sameHashMap(a, b) {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ak = Object.keys(a).sort(); const bk = Object.keys(b).sort();
  return ak.length === bk.length && ak.every((k, i) => k === bk[i] && String(a[k]).toLowerCase() === String(b[k]).toLowerCase());
}

// Re-verify a WS637 proposal before any submission: schema/status,
// blocker classification, coding-request validity, and before-hashes
// recomputed against the CURRENT target files (drift -> BLOCKED).
export function verifyCognitiveProposal(proposal, root) {
  if (!proposal || typeof proposal !== 'object' || Array.isArray(proposal)) {
    return { ok: false, reason: 'PROPOSAL_INVALID', detail: 'proposal must be a JSON object' };
  }
  if (proposal.schema !== COGNITIVE_PROPOSAL_SCHEMA) {
    return { ok: false, reason: 'PROPOSAL_SCHEMA_INVALID', detail: proposal.schema ?? null };
  }
  if (proposal.ok !== true || proposal.status !== 'PROPOSED') {
    return { ok: false, reason: proposal.reason || 'PROPOSAL_NOT_PROPOSED', detail: proposal.detail ?? null };
  }
  const classification = proposal.selected?.classification;
  if (classification !== undefined && classification !== 'UNKNOWN') {
    return { ok: false, reason: `BLOCKER_${String(classification).replace(/^BLOCKED_/, '')}`, detail: { classification } };
  }
  const cr = proposal.codingRequest;
  if (!cr || typeof cr !== 'object' || Array.isArray(cr)) {
    return { ok: false, reason: 'CODING_REQUEST_MISSING', detail: null };
  }
  // validateCodingRequest rejects unknown fields; expected_hashes is a
  // proposal-side evidence field, so strip it for re-validation only.
  const { expected_hashes: _strip, ...requestOnly } = cr;
  const v = validateCodingRequest(requestOnly);
  if (!v.ok) return { ok: false, reason: 'CODING_REQUEST_INVALID', detail: v.errors };
  if (!v.request.id) return { ok: false, reason: 'PROPOSAL_TASK_ID_MISSING', detail: null };
  const rootAbs = path.resolve(root);
  const expected = cr.expected_hashes;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    return { ok: false, reason: 'EXPECTED_HASHES_MISSING', detail: null };
  }
  const recomputed = {};
  for (const rel of v.request.files) {
    const abs = path.join(rootAbs, rel);
    let st = null;
    try { st = fs.statSync(abs); } catch { /* missing */ }
    if (!st || !st.isFile()) return { ok: false, reason: 'TARGET_FILE_NOT_FOUND', detail: rel };
    recomputed[rel] = shaFile(abs);
    const claimed = expected[rel];
    if (typeof claimed !== 'string' || !/^[a-f0-9]{64}$/i.test(claimed)) {
      return { ok: false, reason: 'EXPECTED_HASH_INVALID', detail: rel };
    }
    if (claimed.toLowerCase() !== recomputed[rel]) {
      return { ok: false, reason: 'EXPECTED_HASH_DRIFT', detail: { file: rel, claimed: claimed.toLowerCase(), recomputed: recomputed[rel] } };
    }
  }
  if (!sameHashMap(expected, recomputed)) {
    return { ok: false, reason: 'EXPECTED_HASH_DRIFT', detail: 'expected_hashes keys do not match declared files' };
  }
  return { ok: true, request: v.request, expectedHashes: recomputed };
}

// Pure whitelist conversion proposal -> local-task-intake board task
// (WS632 shape). testCommand/diff are deliberately NOT copied.
export function proposalToBoardTask(proposal, verified) {
  const req = verified.request;
  const prio = proposal.plan?.items?.find((i) => i.id === proposal.selected?.id)?.priority;
  return {
    task_id: req.id,
    title: redact(String(req.title ?? '')),
    description: redact(String(req.description ?? '')),
    work_package: 'LOCAL-MVP',
    priority: ['P0', 'P1', 'P2', 'P3'].includes(prio) ? prio : 'P2',
    kind: 'coding',
    task_class: 'LIGHT',
    acceptance_criteria: redact(String(req.acceptance ?? 'coding diff applied in isolation and allowlisted tests pass; evidence hash-verified')),
    assigned_to: 'AUTO',
    dependencies: [],
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    files: [...req.files],
    expected_hashes: { ...verified.expectedHashes },
  };
}

export async function submitCognitiveProposal({ proposal, root, workspacePath } = {}) {
  const stages = [];
  let executorCallCount = 0;
  const blocked = (reason, detail = null) => {
    stages.push({ stage: 'submit-cognitive', ok: false, reason, detail });
    return {
      ok: false, schema: COGNITIVE_TASKBOARD_SCHEMA, status: 'BLOCKED', reason, detail, stages,
      executorCallCount,
      authorization: { granted: false, decision: 'NOT_GRANTED', submitted: false, executed: executorCallCount > 0 },
    };
  };
  const rootAbs = path.resolve(root);
  const verified = verifyCognitiveProposal(proposal, rootAbs);
  if (!verified.ok) return blocked(verified.reason, verified.detail);
  const boardTask = proposalToBoardTask(proposal, verified);
  stages.push({
    stage: 'verify-proposal', ok: true,
    detail: { task_id: boardTask.task_id, files: boardTask.files, hashCount: Object.keys(boardTask.expected_hashes).length, testCommandInBoard: false, diffInBoard: false },
  });

  const workspaceAbs = path.resolve(workspacePath);
  fs.mkdirSync(workspaceAbs, { recursive: true });
  const taskPath = path.join(workspaceAbs, 'cognitive-task.json');
  fs.writeFileSync(taskPath, `${JSON.stringify(boardTask, null, 2)}\n`);
  const sub = submitLocalTaskFile({ taskPath, workspacePath: workspaceAbs, cwd: rootAbs });
  if (!sub.ok) return blocked(sub.error?.code ?? 'SUBMIT_FAILED', sub.error?.message ?? null);
  stages.push({ stage: 'submit', ok: true, detail: { task_id: boardTask.task_id, ledgerPath: sub.submission.ledger_path } });
  const ledgerPath = sub.submission.ledger_path;

  // Read the board back and prove exactly the intended row landed.
  const row0 = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === boardTask.task_id) ?? null;
  const readbackOk = !!row0
    && row0.state === 'CREATED' && row0.owner === null && row0.lease_id === null
    && sameStringArray(row0.files, boardTask.files)
    && sameHashMap(row0.expected_hashes, boardTask.expected_hashes)
    && !Object.prototype.hasOwnProperty.call(row0, 'testCommand')
    && !Object.prototype.hasOwnProperty.call(row0, 'diff');
  if (!readbackOk) {
    return blocked('SUBMIT_READBACK_MISMATCH', row0 ? { state: row0.state, files: row0.files ?? null } : 'task not found after submit');
  }
  stages.push({ stage: 'readback', ok: true, detail: { task_id: row0.task_id, state: row0.state, history: (row0.history ?? []).map((h) => h.event) } });

  // One coordinator cycle through the EXISTING gate with the default
  // DENY authorizer. The counting executor proves non-execution: under
  // DENY the coordinator must release the claim without calling it.
  const executor = async () => {
    executorCallCount += 1;
    return { ok: false, unknown: true, reason: 'EXECUTOR_CALLED_UNDER_DENY', evidence: [], outputs: [] };
  };
  const cycle = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
    executor, authorizeDispatch: defaultAuthorizeDispatch, evidenceRoot: workspaceAbs,
  });
  const finalRow = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === boardTask.task_id) ?? null;
  const result = (cycle.results ?? []).find((r) => r.task_id === boardTask.task_id) ?? null;
  const denied = result?.action === 'DENY' && executorCallCount === 0 && finalRow?.state === 'READY';
  stages.push({ stage: 'coordinator-cycle', ok: denied, detail: { action: result?.action ?? null, reason: result?.reason ?? null, executorCallCount } });
  if (!denied) {
    return {
      ok: false, schema: COGNITIVE_TASKBOARD_SCHEMA, status: 'BLOCKED',
      reason: 'COORDINATOR_NOT_DENIED',
      detail: { action: result?.action ?? null, state: finalRow?.state ?? null, executorCallCount },
      stages, submission: sub.submission, coordinator: cycle, executorCallCount,
      authorization: { granted: false, decision: 'NOT_GRANTED', submitted: true, executed: executorCallCount > 0 },
    };
  }
  return {
    ok: true,
    schema: COGNITIVE_TASKBOARD_SCHEMA,
    status: 'SUBMITTED_DENIED',
    taskId: boardTask.task_id,
    submission: sub.submission,
    boardTask: { task_id: boardTask.task_id, files: boardTask.files, expected_hashes: boardTask.expected_hashes },
    readback: { state: row0.state, history: (row0.history ?? []).map((h) => h.event) },
    task: finalRow ? { task_id: finalRow.task_id, state: finalRow.state, evidence: finalRow.evidence ?? [], history: (finalRow.history ?? []).map((h) => h.event) } : null,
    coordinator: cycle,
    executorCallCount,
    intentAuditDirCreated: fs.existsSync(path.join(workspaceAbs, 'intent-audit')),
    authorization: {
      granted: false, decision: 'NOT_GRANTED',
      coordinatorDecision: result.decision ?? 'DENY',
      reason: result.reason ?? 'AUTHORIZATION_NOT_CONFIGURED',
      note: 'default authorizer DENY; task released to READY without execution',
    },
    stages,
  };
}

// End-to-end supervised DENY flow: Goal -> Observe -> Plan -> Propose
// (WS637) -> Submit -> TaskBoard -> Coordinator DENY (WS638).
export async function runCognitiveTaskBoardIntegration({
  root, workspacePath, ledgerPath,
  goal, goals, progressPath = null, gatePath = null, candidatesPath = null, blockerPath = null, maxItems = 1,
} = {}) {
  const workspaceAbs = path.resolve(workspacePath);
  const ledgerAbs = path.resolve(ledgerPath ?? path.join(workspaceAbs, 'TASK-LEDGER.json'));
  if (ledgerAbs !== path.join(workspaceAbs, 'TASK-LEDGER.json')) {
    return {
      ok: false, schema: COGNITIVE_TASKBOARD_SCHEMA, status: 'BLOCKED',
      reason: 'WORKSPACE_LEDGER_MISMATCH',
      detail: 'ledgerPath must be <workspacePath>/TASK-LEDGER.json (observe and submit must target the same isolated board)',
      stages: [], executorCallCount: 0,
      authorization: { granted: false, decision: 'NOT_GRANTED', submitted: false, executed: false },
    };
  }
  const proposal = buildCognitiveProposal({
    root, ledgerPath: ledgerAbs, goal, goals, progressPath, gatePath, candidatesPath, blockerPath, maxItems,
  });
  if (!proposal.ok) {
    return {
      ok: false, schema: COGNITIVE_TASKBOARD_SCHEMA, status: 'BLOCKED',
      reason: proposal.reason, detail: proposal.detail ?? null,
      proposal: { status: proposal.status, stages: proposal.stages },
      stages: proposal.stages, executorCallCount: 0,
      authorization: { granted: false, decision: 'NOT_GRANTED', submitted: false, executed: false },
    };
  }
  const result = await submitCognitiveProposal({ proposal, root, workspacePath: workspaceAbs });
  return { ...result, proposal: { status: proposal.status, codingRequest: proposal.codingRequest } };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/local-cognitive-core.mjs --goal <goal.json> --ledger <isolated TASK-LEDGER.json> [--root <repo>] [--progress <progress.json>] [--gate <gate.json>] [--candidates <registry.json>] [--blocker <blockers.md>] [--out <proposal.json>] [--json]',
    '       node m0.5/project-control/local-cognitive-core.mjs --goal <goal.json> --ledger <isolated-dir>/TASK-LEDGER.json --submit --workspace <isolated-dir> [--root <repo>] [--json]',
    '  Shadow planning (WS637): observe -> plan -> validate -> propose.',
    '  Prints (and optionally writes) one proposal JSON. Submits nothing, executes nothing.',
    '  --submit (WS638): submit proposal to the isolated TaskBoard and run ONE',
    '  coordinator cycle with the default DENY authorizer (executor never called).',
    '  Exit 0 = PROPOSED/SUBMITTED_DENIED, 1 = BLOCKED, 2 = usage error.',
  ].join('\n'));
}
async function main(argv) {
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes('--help') || !get('--goal') || !get('--ledger')) { usage(); return argv.includes('--help') ? 0 : 2; }
  let goals;
  try {
    const raw = JSON.parse(fs.readFileSync(get('--goal'), 'utf8'));
    goals = Array.isArray(raw) ? raw : (Array.isArray(raw.goals) ? raw.goals : [raw.goal ?? raw]);
  } catch (e) {
    console.log(`LOCAL_COGNITIVE_CORE: BLOCKED GOAL_UNREADABLE: ${String(e.message || e).slice(0, 200)}`);
    return 1;
  }
  const root = path.resolve(get('--root') ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'));
  const outPathEarly = get('--out');
  const resolveOut = () => {
    if (!outPathEarly) return null;
    const outAbs = path.resolve(outPathEarly);
    const rel = path.relative(root, outAbs);
    if (rel === '' || !rel.startsWith('..')) return 'INSIDE_REPO';
    return outAbs;
  };
  if (argv.includes('--submit')) {
    if (!get('--workspace')) { usage(); return 2; }
    const result = await runCognitiveTaskBoardIntegration({
      root, workspacePath: path.resolve(get('--workspace')), ledgerPath: path.resolve(get('--ledger')), goals,
      progressPath: get('--progress'), gatePath: get('--gate'),
      candidatesPath: get('--candidates'), blockerPath: get('--blocker'),
    });
    const outAbs = resolveOut();
    if (outAbs === 'INSIDE_REPO') {
      console.log('LOCAL_COGNITIVE_CORE: BLOCKED OUT_INSIDE_REPO: --out must be outside the repository');
      return 1;
    }
    if (outAbs) {
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, `${JSON.stringify(result, null, 2)}\n`);
      console.log(`LOCAL_COGNITIVE_CORE: ${result.status} (written to ${outPathEarly})`);
    } else if (argv.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.ok) {
      console.log(`LOCAL_COGNITIVE_CORE: SUBMITTED_DENIED task=${result.taskId} executorCalls=${result.executorCallCount} authorization=${result.authorization.decision}`);
    } else {
      console.log(`LOCAL_COGNITIVE_CORE: BLOCKED ${result.reason}: ${JSON.stringify(result.detail ?? null).slice(0, 300)}`);
    }
    return result.ok ? 0 : 1;
  }
  const proposal = buildCognitiveProposal({
    root, ledgerPath: path.resolve(get('--ledger')), goals,
    progressPath: get('--progress'), gatePath: get('--gate'),
    candidatesPath: get('--candidates'), blockerPath: get('--blocker'),
  });
  const outPath = get('--out');
  if (outPath) {
    const outAbs = path.resolve(outPath);
    const rel = path.relative(root, outAbs);
    if (rel === '' || !rel.startsWith('..')) {
      console.log('LOCAL_COGNITIVE_CORE: BLOCKED OUT_INSIDE_REPO: --out must be outside the repository');
      return 1;
    }
    fs.mkdirSync(path.dirname(outAbs), { recursive: true });
    fs.writeFileSync(outAbs, `${JSON.stringify(proposal, null, 2)}\n`);
  }
  if (argv.includes('--json') || outPath) {
    if (!outPath) console.log(JSON.stringify(proposal, null, 2));
    else console.log(`LOCAL_COGNITIVE_CORE: ${proposal.status} (written to ${outPath})`);
  } else if (proposal.ok) {
    console.log(`LOCAL_COGNITIVE_CORE: PROPOSED task=${proposal.codingRequest.id} files=${proposal.codingRequest.files.join(',')}`);
  } else {
    console.log(`LOCAL_COGNITIVE_CORE: BLOCKED ${proposal.reason}: ${JSON.stringify(proposal.detail ?? null).slice(0, 300)}`);
  }
  return proposal.ok ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => {
    console.log(`LOCAL_COGNITIVE_CORE: BLOCKED UNEXPECTED: ${String(e?.message || e).slice(0, 200)}`);
    process.exitCode = 1;
  });
}
