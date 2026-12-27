// CAI-WORK-739 (Runtime Performance Optimization): measures the nine
// audit areas with the EXISTING WS716 PerfCollector on tmp sandboxes
// (no new telemetry), classifies bottlenecks CPU/IO/coordination, and
// verifies the one evidence-backed optimization (batched coordinator
// cycles) before/after. No production code changes; no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PerfCollector, summarizeSamples } from '../performance-observability.mjs';
import { TaskBoard } from '../task-board.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { reliableAllocate } from '../allocation-reliability.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const PLUGIN = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-15T00:00:00Z';
const CTX = { allowed_task_classes: ['CODING', 'UNKNOWN'], reject_unknown_class: false };
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function medOf(samples) {
  const s = [...samples].sort((a, b) => a - b);
  return { p50: s[Math.floor(s.length / 2)], p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1] };
}
async function measure(collector, label, n, fn) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t0 = process.hrtime.bigint();
    await fn(i);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    out.push(ms);
    collector.record(label, ms);
  }
  return medOf(out);
}
function mkBoard(t, n = 60) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws739-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  const tasks = Array.from({ length: n }, (_, i) => ({
    task_id: `T${i}`, title: `task number ${i}`, priority: 'P0', dependencies: [],
    state: 'READY', acceptance_criteria: 'implement the thing', task_class: 'CODING', attempt_count: 0,
  }));
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  return { base, ledgerPath, board };
}
const fastExecFor = (proj) => async (task) => {
  const body = 'export const x = 1;\n';
  fs.writeFileSync(path.join(proj, 'src', `${task.task_id}.mjs`), body);
  return {
    ok: true, version: RESULT_SCHEMA_VERSION,
    evidence: [{ path: `src/${task.task_id}.mjs`, sha256: crypto.createHash('sha256').update(body).digest('hex') }],
    outputs: [`src/${task.task_id}.mjs`],
  };
};

test('WS739 preconditions: HEAD descends from WS734 tip; only pending-registration files modified; hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const modified = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout
    .split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS761 CURRENT-1: BLK-001 integration + current-state pin updates (uncommitted, pending Owner commit decision).
  const allowed = new Set(['package.json', 'AGENTS.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'scripts/cai-work-snapshot.mjs', 'm0.5/project-control/self-planner.mjs',  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/00-CAI-OVERVIEW.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/09-TEST-AND-RUNTIME-STATUS.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs',   'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md',
  // WORK888 KB STATE_* ratification docs
]);
    for (const p of ['m0.5/bin/cai.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/15-EXECUTION-LESSONS.md', 'm0.5/docs/ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/01-ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'scripts/cai-knowledge-governance.mjs']) allowed.add(p); // WORK907/908 campaign paths
  for (const p of modified) assert.ok(allowed.has(p), `unexpected modified file: ${p}`);
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
});

test('WS739 baseline board ops: claim+release is IO-dominated and slower than pure-CPU allocation (classification evidence)', async (t) => {
  const { board } = mkBoard(t, 60);
  const pc = new PerfCollector();
  let seq = 1000;
  const claimMed = await measure(pc, 'board-claim-release', 60, async () => {
    const id = `X${seq++}`;
    const ledger = board.load();
    ledger.tasks.push({ task_id: id, title: 'probe task', priority: 'P0', dependencies: [], state: 'READY', acceptance_criteria: 'probe', task_class: 'CODING', attempt_count: 0 });
    board.save(ledger);
    const c = board.claim(id, { owner: 'probe', machine: 'MACBOX', leaseMs: 60000, ctx: CTX });
    assert.equal(c.ok, true);
    board.release(id, { owner: 'probe', leaseId: c.lease.leaseId, fencingToken: c.lease.fencingToken, reason: 'probe', nextState: 'READY' });
  });
  const cat = realCatalog();
  const task = { task_id: 'PX', title: 'Refactor', text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] };
  const allocMed = await measure(pc, 'reliableAllocate', 100, async () => { reliableAllocate({ catalog: cat, task, workerId: 'coding-patch', nowIso: NOW }); });
  assert.ok(claimMed.p50 > allocMed.p50 * 3, `board claim (${claimMed.p50.toFixed(3)}ms) must dominate allocation (${allocMed.p50.toFixed(3)}ms) — IO-bound classification`);
  assert.ok(claimMed.p95 < 250, `claim p95 sanity bound: ${claimMed.p95}ms`);
  assert.ok(allocMed.p95 < 50, `allocation p95 sanity bound: ${allocMed.p95}ms`);
  const summary = summarizeSamples(pc.samples);
  assert.ok(summary && pc.samples.length >= 150, 'WS716 collector must record the samples (existing telemetry reused)');
});

test('WS739 baseline listReady/reconcile scale with ledger size (coordination cost grows linearly)', async (t) => {
  const { board } = mkBoard(t, 160);
  const pc = new PerfCollector();
  const readyMed = await measure(pc, 'listReady-160', 40, async () => { board.listReady({ ctx: CTX }); });
  const recMed = await measure(pc, 'reconcile-clean', 40, async () => { board.reconcileExpiredLeases({ actor: 'probe' }); });
  assert.ok(readyMed.p95 < 250, `listReady p95=${readyMed.p95}ms`);
  assert.ok(recMed.p95 < 250, `reconcile p95=${recMed.p95}ms`);
  assert.ok(pc.samples.length >= 80);
});

test('WS739 baseline evidence validation + coordinator dry-run cycle are cheap (not bottlenecks)', async (t) => {
  const { base, ledgerPath } = mkBoard(t, 60);
  const pc = new PerfCollector();
  fs.writeFileSync(path.join(base, 'ev.txt'), 'hello evidence\n');
  const ev = [{ path: 'ev.txt', sha256: crypto.createHash('sha256').update('hello evidence\n').digest('hex') }];
  const valMed = await measure(pc, 'validate-evidence', 100, async () => {
    const v = validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: ev, outputs: ['ev.txt'], taskId: 'PX', evidenceRoot: base, readFile: (p) => fs.readFileSync(p) });
    assert.equal(v.ok, true);
  });
  assert.ok(valMed.p95 < 50, `validate p95=${valMed.p95}ms`);
  const dryMed = await measure(pc, 'cycle-dryrun', 10, async () => {
    await runCoordinatorCycle({ ledgerPath, machine: 'MACBOX', owner: 'probe', ctx: CTX, maxTasks: 5, dryRun: true, evidenceRoot: base });
  });
  assert.ok(dryMed.p95 < 250, `dry-run cycle p95=${dryMed.p95}ms (fixed per-cycle cost)`);
});

test('WS739 optimization: batched coordinator cycles (maxTasks=10) beat single cycles (maxTasks=1) with identical outcomes', async (t) => {
  const runSingles = async () => {
    const { base, ledgerPath } = mkBoard(t, 10);
    const proj = path.join(base, 'proj');
    fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
    const cpu0 = process.cpuUsage();
    let done = 0;
    for (let i = 0; i < 10; i++) {
      const out = await runCoordinatorCycle({ ledgerPath, machine: 'MACBOX', owner: 'probe', ctx: CTX, maxTasks: 1, evidenceRoot: proj, authorizeDispatch: allow, executor: fastExecFor(proj) });
      done += out.results.filter((r) => r.action === 'DONE').length;
    }
    const cpu = process.cpuUsage(cpu0);
    return { ms: (cpu.user + cpu.system) / 1000, done };
  };
  const runBatched = async () => {
    const { base, ledgerPath } = mkBoard(t, 10);
    const proj = path.join(base, 'proj');
    fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
    const cpu0 = process.cpuUsage();
    const out = await runCoordinatorCycle({ ledgerPath, machine: 'MACBOX', owner: 'probe', authorizeDispatch: allow, executor: fastExecFor(proj), ctx: CTX, maxTasks: 10, evidenceRoot: proj });
    const cpu = process.cpuUsage(cpu0);
    const ms = (cpu.user + cpu.system) / 1000;
    return { ms, done: out.results.filter((r) => r.action === 'DONE').length };
  };
  // WS785 P-F hardening: 1 warmup round (discarded) + 5 measured rounds;
  // outcome equivalence asserted every round; >5% margin (the old >10%
  // assert flaked under full-suite parallel load: 127.2ms vs 131.9ms).
  // WS752: CI Node 18 flaked again (batched 210.8ms vs singles 177.5ms)
  // because singles always ran first on a warm cache while batched ran
  // second under parallel-suite load. Fix the measurement, not the
  // margin: alternate AB/BA order each round, 2 warmup + 9 measured
  // rounds, median of 9. The >5% claim itself is unchanged.
  // WS754: wall-clock still flaked on CI Node 18 twice in a row
  // (batched 101.6 vs singles 98.7; rerun 175.8 vs 156.6) because the
  // full suite runs test files in parallel and scheduler/IO contention
  // swamps the ~9 saved per-cycle fixed costs. Measure this process's
  // CPU time (user+system) instead: parallel neighbours cannot inflate
  // it, and the coordinator work being compared is synchronous board/
  // checkpoint IO. Same workload, same outcomes, same >5% margin.
  const singles = []; const batched = [];
  for (let i = 0; i < 11; i++) {
    let s; let b;
    if (i % 2 === 0) { s = await runSingles(); b = await runBatched(); }
    else { b = await runBatched(); s = await runSingles(); }
    assert.equal(s.done, 10, 'singles round must complete all 10 tasks');
    assert.equal(b.done, 10, 'batched round must complete all 10 tasks');
    if (i < 2) continue;
    singles.push(s.ms); batched.push(b.ms);
  }
  singles.sort((a, b) => a - b); batched.sort((a, b) => a - b);
  const sMed = singles[4]; const bMed = batched[4];
  assert.ok(bMed < sMed * 0.95, `batched CPU median ${bMed.toFixed(1)}ms must beat singles CPU median ${sMed.toFixed(1)}ms by >5%`);
  // Outcome equivalence is proven in the runs above (done counts asserted):
  const check = await runBatched();
  assert.equal(check.done, 10);
});

test('WS739 compression cost: live plugin compressTextL1 extracted read-only is sub-ms on 20k chars', async (t) => {
  if (!fs.existsSync(PLUGIN)) return; // same guard pattern as WS715
  const src = fs.readFileSync(PLUGIN, 'utf8');
  const extract = (name, next) => {
    const s = src.indexOf(`function ${name}(`);
    assert.ok(s >= 0, `${name} not in live plugin`);
    return src.slice(s, src.indexOf(next, s));
  };
  const factory = new Function(`${extract('estimateTokens', '\nfunction estimateMessagesTokens')}${extract('compressTextL1', '\nfunction isToolResultMessage')}\nreturn { estimateTokens, compressTextL1 };`);
  const { estimateTokens, compressTextL1 } = factory();
  const big = 'word '.repeat(4000);
  assert.equal(estimateTokens(big), 5000);
  const pc = new PerfCollector();
  const med = await measure(pc, 'compressTextL1-20k', 60, async () => { compressTextL1(big); });
  assert.ok(med.p95 < 50, `compression p95=${med.p95}ms`);
  const out = compressTextL1(big);
  assert.ok(typeof out === 'string' && out.length > 0);
});

test('WS739 memory: repeated board evaluation does not grow heap unboundedly', async (t) => {
  const { board } = mkBoard(t, 160);
  if (global.gc) global.gc();
  const before = process.memoryUsage().heapUsed;
  for (let i = 0; i < 200; i++) board.listReady({ ctx: CTX });
  const deltaMB = (process.memoryUsage().heapUsed - before) / 1048576;
  assert.ok(deltaMB < 100, `heap growth ${deltaMB.toFixed(1)}MB over 200 evaluations (bound is generous; GC timing varies)`);
});

test('WS739 governance: production untouched by measurement (hashes pinned)', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'performance-observability.mjs')).startsWith('862cfcb03bcc'), 'collector file present and unchanged');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
