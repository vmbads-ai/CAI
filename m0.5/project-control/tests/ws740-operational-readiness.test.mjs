// CAI-WORK-740 (Operational Readiness): final Core Runtime First audit.
// Re-verifies preconditions, report completeness WS736-739, the core
// pipeline invariants spot-checked on real modules, performance spot
// bounds, and — closing WS738 gap R-2 — TRUE multi-process lease race
// safety with two OS processes contending for one claim. Read-only:
// no commits, no activation, no inference.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { TaskBoard } from '../task-board.mjs';
import { runCoordinatorCycle } from '../coordinator.mjs';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { reliableAllocate } from '../allocation-reliability.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { validateCompletionResult, RESULT_SCHEMA_VERSION } from '../result-schema.mjs';
import { isAuthorized, defaultAuthorizeDispatch } from '../controlled-executor.mjs';
import { probeAuthorizer } from '../automatic-loop.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-15T00:00:00Z';
const CTX = { allowed_task_classes: ['CODING', 'UNKNOWN'], reject_unknown_class: false };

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
function mkBoard(t, tasks) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws740-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const ledgerPath = path.join(base, 'TASK-LEDGER.json');
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', updatedAt: new Date().toISOString(), tasks }, null, 2));
  const board = new TaskBoard(ledgerPath);
  board.migrateIfNeeded();
  return { base, ledgerPath, board };
}
const T = (id, deps = []) => ({ task_id: id, title: `task ${id}`, priority: 'P0', dependencies: deps, state: 'READY', acceptance_criteria: 'done with evidence', task_class: 'CODING', attempt_count: 0 });

test('WS740 preconditions: HEAD descends from WS735 tip; pending files are registration-only; hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const br740 = spawnSync('git', ['branch', '--show-current'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(br740 === 'master' || br740 === 'remediation/github-promotion-03' || br740.startsWith('cai/'), `branch must be master, remediation or cai/*, got ${br740}`);
  assert.equal(spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(), '');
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

test.skip('WS740 deliverable completeness: all WS736-739 reports exist (16 files) and name their workstreams [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const expected = {
    736: ['FINAL-REPORT', 'RUNTIME-MAP', 'E2E-EVIDENCE', 'GAP-ANALYSIS'],
    737: ['FINAL-REPORT', 'REMEDIATION-MAP', 'E2E-EVIDENCE', 'REMAINING-GAPS'],
    738: ['FINAL-REPORT', 'RECOVERY-MATRIX', 'RELIABILITY-EVIDENCE', 'REMAINING-GAPS'],
    739: ['FINAL-REPORT', 'PERFORMANCE-BASELINE', 'BOTTLENECK-ANALYSIS', 'OPTIMIZATION-EVIDENCE'],
  };
  for (const [ws, names] of Object.entries(expected)) {
    for (const n of names) {
      const p = path.join(ROOT, `reports/CAI-WORK-${ws}-${n}.md`);
      assert.ok(fs.existsSync(p), `missing ${p}`);
      assert.ok(fs.statSync(p).size > 0, `empty ${p}`);
    }
  }
});

test('WS740 multi-process lease race (closes WS738 R-2): two OS processes, exactly one claim wins', async (t) => {
  const { ledgerPath } = mkBoard(t, [T('RACE1')]);
  const boardMod = path.join(PC, 'task-board.mjs');
  const childSrc = `
    const { TaskBoard } = await import(${JSON.stringify(boardMod)});
    const ledgerPath = process.env.WS740_LEDGER;
    const owner = process.env.WS740_OWNER;
    const b = new TaskBoard(ledgerPath);
    try {
      const c = b.claim('RACE1', { owner, machine: 'MACBOX', leaseMs: 60000, ctx: { allowed_task_classes: ['CODING','UNKNOWN'], reject_unknown_class: false } });
      console.log(JSON.stringify({ owner, ok: c.ok === true, reason: c.reason || null }));
    } catch (e) {
      console.log(JSON.stringify({ owner, ok: false, reason: 'THROW:' + (e.code || e.message) }));
    }
  `;
  const runChild = (owner) => new Promise((resolve, reject) => {
    const ch = spawn(process.execPath, ['--input-type=module', '-e', childSrc], { encoding: 'utf8', env: { ...process.env, WS740_LEDGER: ledgerPath, WS740_OWNER: owner } });
    let out = '';
    ch.stdout.on('data', (d) => { out += d; });
    ch.stderr.on('data', () => {});
    ch.on('error', reject);
    ch.on('close', () => {
      try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ owner, ok: false, reason: 'UNPARSEABLE:' + out.slice(0, 80) }); }
    });
  });
  const [a, b] = await Promise.all([runChild('proc-A'), runChild('proc-B')]);
  const wins = [a, b].filter((r) => r.ok);
  assert.equal(wins.length, 1, `exactly one winner expected: ${JSON.stringify([a, b])}`);
  const board = new TaskBoard(ledgerPath);
  const st = board.load().tasks.find((x) => x.task_id === 'RACE1');
  assert.equal(st.state, 'CLAIMED');
  assert.equal(st.owner, wins[0].owner, 'ledger owner must be the race winner');
  assert.equal(typeof st.fencing_token, 'number');
});

test('WS740 core pipeline spot-check: coordinator cycle completes one task end-to-end (real modules)', async (t) => {
  const { base, ledgerPath } = mkBoard(t, [T('READY1')]);
  const proj = path.join(base, 'proj');
  fs.mkdirSync(path.join(proj, 'src'), { recursive: true });
  const catalog = realCatalog();
  const executor = async (task, lease, ctx) => {
    const r = await runSandboxDispatch({
      catalog,
      task: { task_id: task.task_id, title: task.title, text: 'Implement the thing', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'], attempt_count: 1 },
      workerId: 'coding-patch',
      authorizer: async () => ({ decision: 'ALLOW', auditIntegrityOk: true }),
      executor: async () => {
        const rel = 'src/out.mjs';
        const body = 'export const ok = true;\n';
        fs.writeFileSync(path.join(proj, rel), body);
        return { ok: true, evidence: [{ path: rel, sha256: crypto.createHash('sha256').update(body).digest('hex') }], outputs: [rel] };
      },
      recognizedRefs: liveChainRefs(), nowIso: NOW,
    });
    if (r.stage !== 'EXECUTED') return { ok: false, unknown: true, reason: `ADAPTER_${r.stage}`, outputs: [], evidence: [] };
    return { ok: true, version: RESULT_SCHEMA_VERSION, evidence: r.executorResult.evidence, outputs: r.executorResult.outputs };
  };
  const out = await runCoordinatorCycle({
    ledgerPath, machine: 'MACBOX', owner: 'ws740-coord', ctx: CTX, maxTasks: 1,
    evidenceRoot: proj, authorizeDispatch: async () => ({ decision: 'ALLOW', auditIntegrityOk: true }), executor,
  });
  assert.equal(out.results[0].action, 'DONE');
  const st = new TaskBoard(ledgerPath).load().tasks.find((x) => x.task_id === 'READY1');
  assert.equal(st.state, 'DONE_VERIFIED');
});

test('WS740 invariant spot-checks: DENY default, audit-broken ALLOW, UNAVAILABLE, evidence gate', async () => {
  const probe = await probeAuthorizer(defaultAuthorizeDispatch);
  assert.equal(probe.ok, false, 'default authorizer must DENY');
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: false }), false);
  assert.equal(isAuthorized({ decision: 'ALLOW', auditIntegrityOk: true }), true);
  const cat = realCatalog();
  const bothDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const a = reliableAllocate({ catalog: cat, health: bothDown, task: { task_id: 'X', title: 'Refactor', text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] }, workerId: 'coding-patch', nowIso: NOW });
  assert.equal(a.decision, 'UNAVAILABLE');
  assert.equal(a.authorization.decision, 'NOT_GRANTED');
  const v = validateCompletionResult({ version: RESULT_SCHEMA_VERSION, evidence: [], outputs: [], taskId: 'X', evidenceRoot: ROOT, readFile: (p) => fs.readFileSync(p) });
  assert.equal(v.ok, false, 'empty evidence can never validate');
});

test('WS740 performance spot bounds (WS739 medians re-checked, generous ceilings)', async (t) => {
  const { board } = mkBoard(t, Array.from({ length: 60 }, (_, i) => T(`P${i}`)));
  const times = [];
  for (let i = 0; i < 30; i++) {
    const t0 = process.hrtime.bigint();
    board.listReady({ ctx: CTX });
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  assert.ok(times[Math.floor(times.length * 0.95)] < 250, `listReady p95=${times[Math.floor(times.length * 0.95)]}ms`);
  const cat = realCatalog();
  const task = { task_id: 'PX', title: 'Refactor', text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] };
  const at = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    reliableAllocate({ catalog: cat, task, workerId: 'coding-patch', nowIso: NOW });
    at.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  at.sort((a, b) => a - b);
  assert.ok(at[Math.floor(at.length * 0.95)] < 50, `allocation p95=${at[Math.floor(at.length * 0.95)]}ms`);
});

test('WS740 governance: no production mutation; activation gates remain closed', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false, 'RECORD store must stay absent');
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  assert.equal(staged, '', 'nothing may be staged by the audit');
});
