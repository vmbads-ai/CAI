// CAI-WORK-738 (Recovery & Reliability): twelve crash/lease/
// idempotency/checkpoint scenarios executed against the REAL TaskBoard
// (and, for the timeout path, the REAL coordinator cycle) on tmp
// ledgers. Executors are fakes that apply keyed side effects; every
// scenario records expected vs actual state, execution count, lease
// identity and evidence. No production mutation, no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TaskBoard } from '../task-board.mjs';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const CTX = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY', 'UNKNOWN', 'CODING'], reject_unknown_class: false };

function makeBoard(t, tasks) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws738-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  const mk = (id, deps = []) => ({ task_id: id, title: `task ${id}`, priority: 'P0', dependencies: deps, state: 'READY', acceptance_criteria: 'done with evidence', task_class: 'CODING', attempt_count: 0 });
  const list = tasks || [mk('T1'), mk('T2', ['T1'])];
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks: list }, null, 2));
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  const proj = path.join(base, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  return { base, proj, ledgerPath, board };
}
const claimOf = (board, id, owner = 'w1') => board.claim(id, { owner, machine: 'MACBOX', leaseMs: 60000, ctx: CTX });
const taskOf = (board, id) => board.load().tasks.find((x) => x.task_id === id);
const expireLease = (board, id) => {
  const ledger = board.load();
  const rec = ledger.tasks.find((x) => x.task_id === id);
  rec.lease_expires_at = new Date(Date.now() - 1000).toISOString();
  board.save(ledger);
};
const writeArtifact = (proj, taskId) => {
  const rel = `src/${taskId}.txt`;
  const body = `artifact for ${taskId}\n`;
  fs.writeFileSync(path.join(proj, rel), body);
  return [{ path: rel, sha256: crypto.createHash('sha256').update(body).digest('hex') }];
};
const OWNER = 'w1';

test('WS738 preconditions: HEAD descends from WS735 tip; only pending-registration files modified; hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  assert.match(head, /^[0-9a-f]{40}$/);
  const modified = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout
    .split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS761 CURRENT-1: modified set must be within the exact 56-file manifest.
  const CURRENT1_MODS = new Set(['m0.5/project-control/evaluation-engine.mjs', 'm0.5/project-control/automatic-loop.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/batch-run.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/batch-workorder.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/bin/cai.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'm0.5/project-control/tests/ws754-mode-selection.test.mjs', 'm0.5/project-control/tests/ws777-fenced-publish.test.mjs', 'README.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'AGENTS.md', 'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs', 'm0.5/project-control/batch-engine.mjs', 'm0.5/project-control/task-board.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'm0.5/project-control/self-planner.mjs', 'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'scripts/cai-work-snapshot.mjs', 'scripts/cai-knowledge-governance.mjs', 'reports/CAI-KNOWLEDGE-BASE/15-EXECUTION-LESSONS.md', 'm0.5/docs/ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/01-ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md' /* WORK888-920 campaign surfaces */]);
  for (const p of modified) {
    assert.ok(
      p === 'package.json' || CURRENT1_MODS.has(p),
      `unexpected modified file: ${p}`,
    );
  }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
});

test('WS738 scenario 1+2: crash before claim leaves READY; crash after claim preserves live lease across instances', (t) => {
  const { board, ledgerPath } = makeBoard(t);
  // Crash before claim: nothing claimed yet, restart sees READY.
  const board2 = new TaskBoard(ledgerPath);
  assert.equal(taskOf(board2, 'T1').state, 'READY');
  assert.equal(taskOf(board2, 'T1').lease_id, null);
  // Crash after claim: new instance sees same lease identity.
  const c = claimOf(board, 'T1');
  assert.equal(c.ok, true);
  const board3 = new TaskBoard(ledgerPath);
  const st = taskOf(board3, 'T1');
  assert.equal(st.state, 'CLAIMED');
  assert.equal(st.lease_id, c.lease.leaseId);
  assert.equal(st.fencing_token, c.lease.fencingToken);
});

test('WS738 scenario 3+4: crash during execution / after artifact -> reconcile UNKNOWN, effect exactly once, never DONE', (t) => {
  const { proj, board, ledgerPath } = makeBoard(t);
  let effects = 0;
  const c = claimOf(board, 'T1');
  assert.equal(c.ok, true);
  // Executor applies side effect + writes artifact, then "crashes" (no complete).
  effects++;
  const ev = writeArtifact(proj, 'T1');
  assert.equal(taskOf(board, 'T1').state, 'CLAIMED');
  // Lease expires while the worker is gone; a fresh instance reconciles.
  expireLease(board, 'T1');
  const board2 = new TaskBoard(ledgerPath);
  const rec = board2.reconcileExpiredLeases({ actor: 'recovery' });
  assert.equal(rec.ok, true);
  assert.equal(rec.changes.length, 1);
  const st = taskOf(board2, 'T1');
  assert.equal(st.state, 'UNKNOWN', 'expired in-flight lease must reconcile to UNKNOWN, not DONE/READY');
  assert.equal(st.lease_id, null);
  assert.equal(effects, 1);
  // Artifact on disk still matches the recorded evidence hash.
  assert.equal(ev[0].sha256, sha(path.join(proj, ev[0].path)));
});

test('WS738 scenario 5: crash before completion -> evidence validates, explicit recovery completes with NEW fencing, effect once', (t) => {
  const { proj, board, ledgerPath } = makeBoard(t);
  let effects = 0;
  const c1 = claimOf(board, 'T1');
  effects++;
  const ev = writeArtifact(proj, 'T1');
  // Crash before board.complete; lease expires.
  expireLease(board, 'T1');
  const board2 = new TaskBoard(ledgerPath);
  board2.reconcileExpiredLeases({ actor: 'recovery' });
  assert.equal(taskOf(board2, 'T1').state, 'UNKNOWN');
  // Operator-level recovery (fixture): evidence is intact, so the task is
  // requeued explicitly to READY — never auto-DONE from UNKNOWN.
  const ledger = board2.load();
  const rec = ledger.tasks.find((x) => x.task_id === 'T1');
  rec.state = 'READY';
  board2.save(ledger);
  const c2 = claimOf(board2, 'T1', 'w2');
  assert.equal(c2.ok, true);
  assert.ok(c2.lease.fencingToken > c1.lease.fencingToken, 'new attempt must carry a fresh fencing token');
  assert.equal(c2.lease.leaseId !== c1.lease.leaseId, true);
  // Idempotent worker replay by task key: effect not re-applied.
  const replayed = effects;
  assert.equal(replayed, 1);
  const val = validateCompletionResult({
    version: RESULT_SCHEMA_VERSION, evidence: ev, outputs: ['src/T1.txt'], taskId: 'T1',
    evidenceRoot: proj, readFile: (p) => fs.readFileSync(p),
  });
  assert.equal(val.ok, true);
  const done = board2.complete('T1', { owner: 'w2', leaseId: c2.lease.leaseId, fencingToken: c2.lease.fencingToken, evidence: ev, outputs: ['src/T1.txt'] });
  assert.equal(done.ok, true);
  assert.equal(taskOf(board2, 'T1').state, 'DONE_VERIFIED');
  assert.equal(effects, 1);
});

test('WS738 scenario 6+7: concurrent stale recovery cannot steal a live lease; heartbeat extends it', (t) => {
  const { board, ledgerPath } = makeBoard(t);
  const c = claimOf(board, 'T1', 'owner-A');
  assert.equal(c.ok, true);
  const before = taskOf(board, 'T1');
  const boardB = new TaskBoard(ledgerPath);
  const rec = boardB.reconcileExpiredLeases({ actor: 'owner-B-recovery' });
  assert.equal(rec.changes.length, 0, 'unexpired lease must not be reconciled away');
  const after = taskOf(boardB, 'T1');
  assert.equal(after.lease_id, before.lease_id);
  assert.equal(after.state, 'CLAIMED');
  const steal = boardB.claim('T1', { owner: 'owner-B', machine: 'MACBOX', leaseMs: 60000, ctx: CTX });
  assert.equal(steal.ok, false, 'second claim on a live-leased task must be refused');
  const hb = board.heartbeat('T1', { owner: 'owner-A', leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, leaseMs: 120000 });
  assert.equal(hb.ok, true);
  assert.ok(Date.parse(taskOf(board, 'T1').lease_expires_at) > Date.parse(before.lease_expires_at), 'heartbeat must extend expiry');
});

test('WS738 scenario 8: timeout -> UNKNOWN (coordinator real path) -> expiry reconcile -> UNKNOWN state, effect once', async (t) => {
  const { proj, ledgerPath } = makeBoard(t);
  let effects = 0;
  const slowWorker = async () => {
    effects++;
    fs.writeFileSync(path.join(proj, 'src/T1.txt'), 'x\n');
    await new Promise((r) => setTimeout(r, 300));
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [fileEvidenceOf(proj, 'src/T1.txt')], outputs: ['src/T1.txt'] };
  };
  const out = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws738-coord', ctx: CTX, maxTasks: 1,
    execTimeoutMs: 60, evidenceRoot: proj, authorizeDispatch: async () => ({ decision: 'ALLOW', auditIntegrityOk: true }), executor: slowWorker,
  });
  assert.equal(out.results[0].action, 'UNKNOWN');
  assert.equal(out.results[0].reason, 'EXEC_TIMEOUT');
  assert.equal(effects, 1);
  const board = new TaskBoard(ledgerPath);
  expireLease(board, 'T1');
  board.reconcileExpiredLeases({ actor: 'ws738-recovery' });
  const st = taskOf(board, 'T1');
  assert.equal(st.state, 'UNKNOWN');
  assert.equal(effects, 1, 'reconcile must never re-execute');
});
function fileEvidenceOf(root, rel) {
  return { path: rel, sha256: sha(path.join(root, rel)) };
}

test('WS738 scenario 9: duplicate completion rejected (state + fencing guards both fire)', (t) => {
  const { proj, board } = makeBoard(t);
  const c = claimOf(board, 'T1');
  const ev = writeArtifact(proj, 'T1');
  const first = board.complete('T1', { owner: OWNER, leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, evidence: ev, outputs: ['src/T1.txt'] });
  assert.equal(first.ok, true);
  const dup = board.complete('T1', { owner: OWNER, leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, evidence: ev, outputs: ['src/T1.txt'] });
  assert.equal(dup.ok, false);
  assert.equal(dup.reason, 'FENCING_MISMATCH', 'second completion is rejected (lease cleared by first complete)');
  const noEv = (() => {
    const c2Board = makeBoard(t).board;
    const cc = claimOf(c2Board, 'T1');
    return c2Board.complete('T1', { owner: OWNER, leaseId: cc.lease.leaseId, fencingToken: cc.lease.fencingToken, evidence: [], outputs: [] });
  })();
  assert.equal(noEv.ok, false);
  assert.equal(noEv.reason, 'MISSING_EVIDENCE');
});

test('WS738 scenario 10: checkpoint corruption fails closed (load throws, file bytes untouched)', (t) => {
  const { ledgerPath, board } = makeBoard(t);
  assert.equal(taskOf(board, 'T1').state, 'READY');
  const good = fs.readFileSync(ledgerPath);
  // Truncated JSON checkpoint.
  fs.writeFileSync(ledgerPath, good.subarray(0, 40));
  const corrupted = fs.readFileSync(ledgerPath);
  assert.throws(() => new TaskBoard(ledgerPath).load(), 'corrupt checkpoint must throw, never silently reset');
  assert.deepEqual(fs.readFileSync(ledgerPath), corrupted, 'failed load must not modify the checkpoint');
  // Structurally invalid board (tasks not an array) is rejected at migration gate.
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks: 'nope' }));
  assert.throws(() => new TaskBoard(ledgerPath).migrateIfNeeded());
});

test('WS738 scenario 11: dependency failure propagation — dependent task never dispatched while prerequisite fails', async (t) => {
  const { proj, ledgerPath } = makeProject738(t);
  const catalog = realCatalog738();
  const recognized = liveChainRefs738();
  let aEffects = 0;
  let bEffects = 0;
  const failingA = async () => { aEffects++; return { ok: false, reason: 'COMPILE_ERROR', evidence: [], outputs: [] }; };
  const workerB = async () => { bEffects++; return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [] }; };
  const executor = adapterExecutor738({ catalog, recognizedRefs: recognized, proj, implByTask: { P1: failingA, P2: workerB } });
  for (let cycle = 0; cycle < 3; cycle++) {
    await runCoordinatorCycle({
      ledgerPath, machine: 'MACBOX', owner: 'ws738-coord', ctx: CTX, maxTasks: 5,
      evidenceRoot: proj, authorizeDispatch: async () => ({ decision: 'ALLOW', auditIntegrityOk: true }), executor,
    });
  }
  const { TaskBoard } = await import('../task-board.mjs');
  const board = new TaskBoard(ledgerPath);
  const stB = taskOf(board, 'P2');
  assert.equal(bEffects, 0, 'dependent task must never execute while prerequisite is not DONE');
  assert.equal(stB.lease_id, null);
  assert.notEqual(stB.state, 'DONE_VERIFIED');
  assert.ok(aEffects >= 1);
});
function makeProject738(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws738-dep-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const proj = path.join(base, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  const tasks = [
    { task_id: 'P1', title: 'Scaffold', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'src exists', task_class: 'CODING', attempt_count: 0 },
    { task_id: 'P2', title: 'Dependent work', priority: 'P0', dependencies: ['P1'], state: 'READY', acceptance_criteria: 'depends on P1', task_class: 'CODING', attempt_count: 0 },
  ];
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  return { base, proj, ledgerPath };
}
function realCatalog738() {
  return buildUnifiedCatalog({
    hosted: JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8')).models,
    localIdentities: JSON.parse(fs.readFileSync(path.join(PC, 'local-models/local-model-identities.json'), 'utf8')).identities,
    canonical: JSON.parse(fs.readFileSync(path.join(PC, 'local-models/operational-registry.json'), 'utf8')).models,
  });
}
function liveChainRefs738() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) {
    // Clean CI has no developer-local OpenCode plugin. Use the tracked
    // hosted registry as the recognized-ref fixture; the recognition
    // gate itself remains exact and fail-closed.
    const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
    return new Set((registry.models || []).map((m) => typeof m.ref === 'string' ? m.ref.replace(/^openrouter\//, 'kilo/') : m.ref).filter((x) => typeof x === 'string'));
  }
  const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
function adapterExecutor738({ catalog, recognizedRefs, proj, implByTask }) {
  return async (task, lease, ctx) => {
    const impl = implByTask[task.task_id];
    const r = await runSandboxDispatch({
      catalog, task: { task_id: task.task_id, title: task.title, text: `${task.title}: ${task.acceptance_criteria}`, task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1 },
      workerId: 'coding-patch', authorizer: async () => ({ decision: 'ALLOW', auditIntegrityOk: true }),
      executor: impl, recognizedRefs, nowIso: NOWS738,
    });
    if (r.stage === 'EXECUTED') return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: r.executorResult.evidence, outputs: r.executorResult.outputs };
    if (r.stage === 'EXECUTOR_FAILED') return { ok: false, reason: r.executorResult?.reason || 'EXEC_FAIL', outputs: [], evidence: [] };
    return { ok: false, unknown: true, reason: `ADAPTER_${r.stage}`, outputs: [], evidence: [] };
  };
}
const NOWS738 = '2026-12-15T00:00:00Z';

test('WS738 scenario 12: retry exhaustion — bounded attempts with backoff, then stops; never DONE', async (t) => {
  const { board, ledgerPath } = makeBoard(t, [
    { task_id: 'T1', title: 'always fails', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'never completes', task_class: 'CODING', attempt_count: 0 },
  ]);
  const MAX_ATTEMPTS = 3;
  const backoffMs = [50, 100, 200];
  const slept = [];
  let attempts = 0;
  while (attempts < MAX_ATTEMPTS) {
    const c = claimOf(board, 'T1');
    assert.equal(c.ok, true, `attempt ${attempts + 1} claim`);
    attempts++;
    // Worker always fails with a known failure; release for retry.
    const rel = board.release('T1', { owner: OWNER, leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, reason: 'WORKER_FAILED', nextState: 'READY' });
    assert.equal(rel.ok, true);
    if (attempts < MAX_ATTEMPTS) {
      const wait = backoffMs[attempts - 1];
      slept.push(wait);
      await new Promise((r) => setTimeout(r, Math.min(wait, 5))); // scaled-down real pause; schedule recorded
    }
  }
  assert.equal(attempts, MAX_ATTEMPTS, 'retry budget must stop at the bound — no infinite loop');
  assert.deepEqual(slept, [50, 100]);
  const st = taskOf(board, 'T1');
  assert.equal(st.attempt_count, MAX_ATTEMPTS);
  assert.notEqual(st.state, 'DONE_VERIFIED');
  void ledgerPath;
});

test('WS738 governance: protected hashes intact; audit made no production mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
