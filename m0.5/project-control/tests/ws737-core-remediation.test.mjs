// CAI-WORK-737 (Core Runtime Remediation): exercises the REAL
// coordinator cycle (claim -> TOCTOU precheck -> authorizeDispatch ->
// executor -> evidence validate -> board.complete/release) on a tmp
// TaskBoard in sandbox, with allocation wired at the two real seams:
// preDispatchHook (allocation BEFORE authorization, WS722 order) and
// the executor (adapter freshness + recognition at dispatch).
// No production code changes: coordinator is used as-is via its
// documented injection points. Fake workers only; no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { reliableAllocate } from '../allocation-reliability.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-15T00:00:00Z';
const CTX = { allowed_task_classes: ['LIGHT', 'VERY_LIGHT', 'MEDIUM', 'HEAVY', 'UNKNOWN', 'CODING'], reject_unknown_class: false };

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveChainRefs() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) {
    // Clean CI has no developer-local OpenCode plugin. Use the tracked
    // hosted registry as the recognized-ref fixture; the recognition
    // gate itself remains exact and fail-closed.
    const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
    return new Set((registry.models || []).map((m) => typeof m.ref === 'string' ? m.ref.replace(/^openrouter\//, 'kilo/') : m.ref).filter((x) => typeof x === 'string'));
  }
  const cfg = readJson(p);
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const deny = async () => ({ decision: 'DENY', reason: 'WS737_FIXTURE_DENY' });
const fileEvidence = (root, rel) => ({
  path: rel,
  sha256: crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex'),
});

function makeProject(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws737-e2e-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const proj = path.join(base, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  fs.mkdirSync(path.join(proj, 'tests'), { recursive: true });
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  const tasks = [
    { task_id: 'P1', title: 'Scaffold calc module', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'src/calc.mjs exists with add function', task_class: 'CODING', attempt_count: 0 },
    { task_id: 'P2', title: 'Write calc tests', priority: 'P0', dependencies: ['P1'], state: 'READY', acceptance_criteria: 'tests/calc.test.mjs exists', task_class: 'CODING', attempt_count: 0 },
    { task_id: 'P3', title: 'Fix calc and verify', priority: 'P0', dependencies: ['P1', 'P2'], state: 'READY', acceptance_criteria: 'all project tests pass', task_class: 'CODING', attempt_count: 0 },
  ];
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  return { base, proj, ledgerPath };
}
const allocTaskOf = (task) => ({
  task_id: task.task_id, title: task.title, text: `${task.title}: ${task.acceptance_criteria}`,
  task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1,
});

// Coordinator executor backed by the sandbox adapter: allocation runs
// inside the executor seam (freshness + recognition rechecked there);
// the coordinator's own authorizeDispatch already gated execution.
function adapterExecutor({ catalog, recognizedRefs, workerImpl, orderLog, health = null, seen = null }) {
  return async (task, lease, ctx) => {
    orderLog?.push(`execute:${task.task_id}`);
    const r = await runSandboxDispatch({
      catalog, task: allocTaskOf(task), workerId: 'coding-patch', health,
      authorizer: allow, executor: workerImpl, recognizedRefs, nowIso: NOW,
    });
    if (r.stage !== 'EXECUTED') {
      // Known worker failure (EXECUTOR_FAILED with ok:false) propagates
      // as a known failure so the coordinator releases READY for retry;
      // adapter-level blocks (DENY-side/UNAVAILABLE/etc.) stay UNKNOWN.
      if (r.stage === 'EXECUTOR_FAILED') {
        return { ok: false, reason: r.executorResult?.reason || 'EXEC_FAIL', outputs: [], evidence: [] };
      }
      return { ok: false, unknown: true, reason: `ADAPTER_${r.stage}`, outputs: [], evidence: [] };
    }
    if (seen) seen.push(r.freshAllocation.primary.ref);
    return {
      ok: true, version: RESULT_SCHEMA_VERSION,
      evidence: r.executorResult.evidence, outputs: r.executorResult.outputs,
      note: `primary=${r.freshAllocation.primary.ref}`,
    };
  };
}
const cycle = (opts) => runCoordinatorCycle({
  machine: 'MACBOX', owner: 'ws737-coordinator', ctx: CTX, maxTasks: 1, evidenceRoot: opts.proj, ...opts,
});

test('WS737 preconditions: HEAD descends from WS735 tip; only WS736 registration files modified; hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const modified = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout
    .split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WORK872: AGENTS.md (WS835 contract) + WORK871/872 test-baseline repairs are known legitimate modifications.
  const allowed = new Set(['package.json', 'AGENTS.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'scripts/cai-work-snapshot.mjs', 'm0.5/project-control/self-planner.mjs', 'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/00-CAI-OVERVIEW.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/09-TEST-AND-RUNTIME-STATUS.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs',   'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md']); // WORK888 KB ratification docs
  // WS737's own registration edits are also pending by design.
  allowed.add('m0.5/project-control/tests/ws732-repository-integrity.test.mjs');
  // WS761 CURRENT-1: BLK-001 integration + current-state pin updates (uncommitted, pending Owner commit decision).
  for (const p of ['m0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'scripts/cai-knowledge-governance.mjs']) allowed.add(p);
    for (const p of ['m0.5/bin/cai.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/15-EXECUTION-LESSONS.md', 'm0.5/docs/ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/01-ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md']) allowed.add(p); // WORK907/908 campaign paths
  for (const p of modified) assert.ok(allowed.has(p), `unexpected modified file beyond pending deliverables: ${p}`);
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
});

test('WS737 coordinator integration: real cycle runs allocation-before-authorize (hook) then adapter executor; task completes DONE_VERIFIED', async (t) => {
  const { proj, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  const recognized = liveChainRefs();
  const order = [];
  let effects = 0;
  const worker = async ({ task }) => {
    effects++;
    const rel = 'src/calc.mjs';
    fs.writeFileSync(path.join(proj, rel), 'export function add(a, b) { return a + b; }\n');
    return { ok: true, evidence: [fileEvidence(proj, rel)], outputs: [rel] };
  };
  const planned = new Map();
  const preDispatchHook = async ({ task }) => {
    const a = reliableAllocate({ catalog, task: allocTaskOf(task), workerId: 'coding-patch', nowIso: NOW });
    planned.set(task.task_id, a);
    order.push(`allocate:${task.task_id}:${a.primary?.ref}`);
  };
  const authz = async (req) => { order.push('authorize'); return { decision: 'ALLOW', auditIntegrityOk: true }; };
  const seen = [];
  const executor = adapterExecutor({ catalog, recognizedRefs: recognized, workerImpl: worker, orderLog: order, seen });
  const out = await cycle({ ledgerPath, proj, executor, preDispatchHook, authorizeDispatch: authz });
  assert.equal(out.ok, true);
  assert.equal(out.results[0].action, 'DONE');
  assert.equal(effects, 1);
  // Allocation (hook) strictly before authorization, authorization before execution.
  const allocIdx = order.findIndex((s) => s.startsWith('allocate:P1'));
  const authIdx = order.indexOf('authorize');
  const execIdx = order.indexOf('execute:P1');
  assert.ok(allocIdx > -1 && authIdx > allocIdx && execIdx > authIdx, `order=${order.join(' | ')}`);
  assert.match(order[allocIdx], /openrouter\/meta\/muse-ember-1\.1:free/, 'hook plans openrouter primary pre-authorization');
  const { TaskBoard } = await import('../task-board.mjs');
  const states = Object.fromEntries(new TaskBoard(ledgerPath).load().tasks.map((x) => [x.task_id, x.state]));
  assert.equal(states.P1, 'DONE_VERIFIED');
  // Recognition recovery happens inside the executor seam (adapter):
  // the primary actually executed (fresh allocation) is the kilo route.
  assert.deepEqual(seen, ['kilo/meta/muse-ember-1.1:free']);
});

test('WS737 authorization boundary: coordinator DENY -> executor never called, claim released READY', async (t) => {
  const { proj, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  let effects = 0;
  const worker = async () => { effects++; return { ok: true, evidence: [], outputs: [] }; };
  const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: worker });
  const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: deny });
  assert.equal(out.results[0].action, 'DENY');
  assert.equal(out.results[0].reason, 'WS737_FIXTURE_DENY');
  assert.equal(effects, 0);
  const { TaskBoard } = await import('../task-board.mjs');
  const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
  assert.equal(st.state, 'READY');
});

test('WS737 stale authorization via TOCTOU: hook releases lease -> cycle DENY TOCTOU_PRECHECK_FAILED, executor silent', async (t) => {
  const { proj, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  let effects = 0;
  const worker = async () => { effects++; return { ok: true, evidence: [], outputs: [] }; };
  const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: worker });
  // Simulate lease loss between claim and authorization: the hook
  // releases with the claim's own fencing (as an external expiry would).
  const sabotageHook = async ({ board, task, claim }) => {
    board.release(task.task_id, { owner: 'ws737-coordinator', leaseId: claim.lease.leaseId, fencingToken: claim.lease.fencingToken, reason: 'SIMULATED_EXPIRY', nextState: 'READY' });
  };
  const out = await cycle({ ledgerPath, proj, executor, preDispatchHook: sabotageHook, authorizeDispatch: allow });
  assert.equal(out.results[0].action, 'DENY');
  assert.equal(out.results[0].reason, 'TOCTOU_PRECHECK_FAILED');
  assert.equal(effects, 0);
});

test('WS737 worker contract: malformed executor results become UNKNOWN, never DONE', async (t) => {
  const catalog = realCatalog();
  const variants = [
    ['missing-version', async () => ({ ok: true, evidence: [{ path: 'src/calc.mjs', sha256: 'a'.repeat(64) }], outputs: ['src/calc.mjs'] })],
    ['empty-evidence', async () => ({ ok: true, version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [] })],
    ['unknown-shape', async () => ({ ok: false, unknown: true, reason: 'WORKER_UNKNOWN', outputs: [], evidence: [] })],
  ];
  for (const [name, impl] of variants) {
    const { proj, ledgerPath } = makeProject(t);
    fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'src/calc.mjs'), 'export function add(a,b){return a+b;}\n');
    const executor = async (task, lease, ctx) => {
      const r = await runSandboxDispatch({
        catalog, task: allocTaskOf(task), workerId: 'coding-patch', authorizer: allow,
        executor: impl, recognizedRefs: liveChainRefs(), nowIso: NOW,
      });
      if (r.stage !== 'EXECUTED') return { ok: false, unknown: true, reason: `ADAPTER_${r.stage}`, outputs: [], evidence: [] };
      return { ...r.executorResult, version: r.executorResult.version ?? (name === 'missing-version' ? undefined : RESULT_SCHEMA_VERSION) };
    };
    const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow });
    assert.equal(out.results[0].action, 'UNKNOWN', `${name}: action=${out.results[0].action} reason=${out.results[0].reason}`);
    const { TaskBoard } = await import('../task-board.mjs');
    const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
    assert.notEqual(st.state, 'DONE_VERIFIED', `${name}: malformed result must never complete`);
  }
});

test('WS737 failure propagation: executor throw -> UNKNOWN event, claim not completed; ok:false -> RELEASED', async (t) => {
  const catalog = realCatalog();
  // Throwing worker (through adapter executor seam).
  {
    const { proj, ledgerPath } = makeProject(t);
    const boom = async () => { throw new Error('WORKER_CRASH'); };
    const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: boom });
    const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow });
    assert.equal(out.results[0].action, 'UNKNOWN');
    const { TaskBoard } = await import('../task-board.mjs');
    const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
    assert.notEqual(st.state, 'DONE_VERIFIED');
  }
  // Known failure result -> release back to READY for retry.
  {
    const { proj, ledgerPath } = makeProject(t);
    const failing = async () => ({ ok: false, reason: 'COMPILE_ERROR', evidence: [], outputs: [] });
    const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: failing });
    const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow });
    assert.equal(out.results[0].action, 'RELEASED');
    const { TaskBoard } = await import('../task-board.mjs');
    const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
    assert.equal(st.state, 'READY');
  }
});

test('WS737 evidence consistency: tampered evidence hash -> INVALID_RESULT_SHAPE UNKNOWN, task not DONE', async (t) => {
  const { proj, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  const tamperWorker = async () => {
    fs.writeFileSync(path.join(proj, 'src/calc.mjs'), 'export function add(a,b){return a+b;}\n');
    // Claim a hash that does not match the bytes on disk.
    return { ok: true, evidence: [{ path: 'src/calc.mjs', sha256: 'f'.repeat(64) }], outputs: ['src/calc.mjs'] };
  };
  const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: tamperWorker });
  const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow });
  assert.equal(out.results[0].action, 'UNKNOWN');
  assert.equal(out.results[0].reason, 'INVALID_RESULT_SHAPE');
  const { TaskBoard } = await import('../task-board.mjs');
  const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
  assert.notEqual(st.state, 'DONE_VERIFIED');
});

test('WS737 timeout + reconcile: coordinator timeout records UNKNOWN; effect applied once; expiry reconcile -> UNKNOWN state requires explicit retry decision', async (t) => {
  const { proj, ledgerPath } = makeProject(t);
  const catalog = realCatalog();
  const effects = new Map();
  const slowWorker = async ({ task }) => {
    effects.set(task.task_id, (effects.get(task.task_id) || 0) + 1);
    fs.writeFileSync(path.join(proj, 'src/calc.mjs'), 'export function add(a,b){return a+b;}\n');
    await new Promise((r) => setTimeout(r, 300)); // ignores abort signal (worst case)
    return { ok: true, evidence: [fileEvidence(proj, 'src/calc.mjs')], outputs: ['src/calc.mjs'] };
  };
  const executor = adapterExecutor({ catalog, recognizedRefs: liveChainRefs(), workerImpl: slowWorker });
  const out = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow, execTimeoutMs: 60 });
  assert.equal(out.results[0].action, 'UNKNOWN');
  assert.equal(out.results[0].reason, 'EXEC_TIMEOUT');
  assert.equal(effects.get('P1'), 1, 'effect applied once despite timeout ambiguity');
  const { TaskBoard } = await import('../task-board.mjs');
  const board = new TaskBoard(ledgerPath);
  const st1 = board.load().tasks.find((x) => x.task_id === 'P1');
  assert.notEqual(st1.state, 'DONE_VERIFIED', 'timeout must never complete');
  // Expire the lease in the ledger (tmp fixture manipulation), then a fresh
  // cycle reconciles CLAIMED->UNKNOWN (fail-closed) instead of dispatching.
  const ledger = board.load();
  const rec = ledger.tasks.find((x) => x.task_id === 'P1');
  rec.lease_expires_at = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2));
  const out2 = await cycle({ ledgerPath, proj, executor, authorizeDispatch: allow, execTimeoutMs: 60 });
  const st2 = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'P1');
  assert.equal(st2.state, 'UNKNOWN', 'expired lease reconciles to UNKNOWN, not READY/DONE');
  assert.equal(effects.get('P1'), 1, 'no duplicate execution during reconcile window');
  void out2;
});

test('WS737 governance: no production mutation (coordinator/plugin hashes pinned)', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
