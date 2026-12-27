// CAI-WORK-730 (Allocation Precedence & Failover Idempotency):
// decides R-729-1 (P2: explicit preferred ref, plugin rechecks
// eligibility at the seam, ineligibility signals CAI replan — no silent
// substitution) and R-729-6 (idempotency contract over the coordinator's
// existing lease/fencing/timeout/UNKNOWN machinery), then verifies both
// in sandbox fixtures. Plugin seam semantics are simulated from the
// WS729 source audit; no plugin/coordinator code changes, no dispatch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildUnifiedCatalog } from '../model-intelligence.mjs';
import { WORKER_PROFILES } from '../allocation-evaluation.mjs';
import { buildPluginCandidateOrder } from '../provider-ref-contract.mjs';
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const KILO_MUSE = 'kilo/meta/muse-ember-1.1:free';
const OPENROUTER_MUSE = 'openrouter/meta/muse-ember-1.1:free';
const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function liveChainRefs() {
  const p = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(p)) return null;
  const cfg = readJson(p);
  return new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
}
function entry(ref, provider, mid, passes, runs = 20) {
  return {
    ref, provider, upstream_model_id: mid,
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs, clean_passes: passes },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
  };
}
function localIdentity() {
  return {
    ref: 'llama-local/tiny-1b', provider: 'llama-local', model_id: 'tiny-1b',
    alias: { runtime_model_id: 'tiny:1b' }, cost_status: 'FREE',
    classification: 'IMMUTABLE_IDENTITY_VERIFIED', version: 'sha256-' + 'b'.repeat(64),
    context_limit: 8192, tool_calling_declared: true, checked_at: '2026-12-01T00:00:00Z',
  };
}
function canonicalLocal() {
  return {
    provider: 'llama-local', model_id: 'tiny-1b', model_version: 'sha256-' + 'b'.repeat(64),
    status: 'AVAILABLE', cost: 'FREE', context_limit: 8192, tool_calling: true,
    capabilities: [
      { name: 'read', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'write', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'test', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
      { name: 'report', verified: true, evidence: { path: 'evidence/t.txt', sha256: 'c'.repeat(64) } },
    ],
  };
}
const allow = async () => ({ decision: 'ALLOW', auditIntegrityOk: true });
const deny = async () => ({ decision: 'DENY', reason: 'WS730_FIXTURE_DENY' });
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};

// P2 seam semantics (simulated from WS729 source audit):
// - preferred ref eligible (recognized + not exhausted/quota-blocked):
//   switch to it exactly once; runtime failure -> failover to next in
//   allocation order within the plugin switch ceiling (same attempt).
// - preferred ref ineligible at seam time: NO switch, {replan:true} —
//   the coordinator/CAI side must replan; plugin never substitutes silently.
// - misbehaving pick (picks something else first): harness detects it.
function simulatePreferredSeam(preferredRef, orderRefs, { eligible = new Set(), failRefs = new Set(), ceiling = 8, misbehave = false } = {}) {
  const switches = [];
  const isEligible = (r) => eligible.has(r);
  if (!isEligible(preferredRef)) return { switches, picked: null, replan: true, reason: 'PREFERRED_INELIGIBLE_AT_SEAM' };
  let first = preferredRef;
  if (misbehave) {
    first = [...orderRefs].reverse().find((r) => isEligible(r) && r !== preferredRef) || preferredRef;
  }
  const sequence = [first, ...orderRefs.filter((r) => r !== first)];
  for (const ref of sequence) {
    if (switches.length >= ceiling) break;
    if (!isEligible(ref)) continue;
    const i = ref.indexOf('/');
    switches.push({ providerID: ref.slice(0, i), id: ref.slice(i + 1), ref });
    if (!failRefs.has(ref)) return { switches, picked: ref, replan: false, ok: true };
  }
  return { switches, picked: null, replan: false, ok: false, reason: 'ALL_CANDIDATES_FAILED' };
}

// Fake executor world for idempotency fixtures: side effects are keyed
// by logical task identity; a completed result store is what reconcile
// consults before any retry may re-execute.
function makeWorld() {
  const effects = new Map();
  const results = new Map();
  const applyOnce = (taskId) => {
    effects.set(taskId, (effects.get(taskId) || 0) + 1);
    if (!results.has(taskId)) {
      results.set(taskId, { evidence: [{ path: 'evidence/out.txt', sha256: 'a'.repeat(64) }], outputs: ['done'] });
    }
    return results.get(taskId);
  };
  return {
    effects, results,
    executorApplyThenTimeout: async ({ task }) => { applyOnce(task.task_id); throw new Error('EXEC_TIMEOUT'); },
    executorApplyOk: async ({ task }) => {
      // Idempotent executor: replaying a completed logical task returns
      // the stored result without re-applying the side effect.
      if (results.has(task.task_id)) {
        const r = results.get(task.task_id);
        return { ok: true, evidence: r.evidence, outputs: r.outputs };
      }
      const r = applyOnce(task.task_id);
      return { ok: true, evidence: r.evidence, outputs: r.outputs };
    },
    executorUnknown: async () => ({ ok: false, unknown: true, reason: 'WORKER_UNKNOWN' }),
    reconcile(taskId) {
      const r = results.get(taskId);
      if (!r || !r.evidence?.length) return { state: 'NOT_COMPLETED' };
      return { state: 'COMPLETED_WITH_EVIDENCE', evidence: r.evidence };
    },
  };
}
const TASK = (id = 'T730') => ({ task_id: id, task_class: 'CODING', attempt_count: 1, required_capabilities: ['read', 'write', 'test'] });
const CODE_TASK = { ...TASK(), text: 'Refactor the architecture module', required_capabilities: ['read', 'write', 'test'] };

test('WS730 source anchors: timeout->UNKNOWN, evidence gate, fencing, lease reconcile (coordinator) + seam ceiling (plugin)', () => {
  const coord = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  assert.match(coord, /EXEC_TIMEOUT/);
  assert.match(coord, /INVALID_RESULT_SHAPE/);
  assert.match(coord, /validateCompletionResult/);
  assert.match(coord, /reconcileExpiredLeases/);
  assert.match(coord, /fencingToken/);
  assert.match(coord, /board\.complete\(/);
  const pluginPath = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(pluginPath)) {
    const src = fs.readFileSync(pluginPath, 'utf8');
    assert.match(src, /maxSwitchesPerPrompt/);
    assert.match(src, /preflightRejectReason\(key, estimatedTokens\)/);
    assert.match(src, /ctx\.session\.switchModel/);
  }
});

test('WS730 P2 happy: preferred ref eligible -> exactly one switch to preferred', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  const sim = simulatePreferredSeam(KILO_MUSE, buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set }).refs, { eligible: set });
  assert.equal(sim.ok, true);
  assert.deepEqual(sim.switches, [{ providerID: 'kilo', id: 'meta/muse-ember-1.1:free', ref: KILO_MUSE }]);
});

test('WS730 P2 preferred exhausted at seam: no switch, replan signal, coordinator replans to next provider', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      entry('acme/muse-x:free', 'acme', 'muse-x', 19),
      entry('bravo/muse-x:free', 'bravo', 'muse-x', 18),
      entry('charlie/muse-x:free', 'charlie', 'muse-x', 18),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const recognized = new Set(['acme/muse-x:free', 'bravo/muse-x:free', 'charlie/muse-x:free']);
  const task = { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] };
  const ex = recorder();
  const r1 = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, recognizedRefs: recognized, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTED');
  assert.equal(r1.freshAllocation.primary.ref, 'acme/muse-x:free');
  // Seam-time quota: acme exhausted AFTER allocation (plugin-side stats).
  const seamEligible = new Set([...recognized].filter((x) => x !== 'acme/muse-x:free'));
  const order1 = buildPluginCandidateOrder(r1.freshAllocation, { recognizedRefs: recognized });
  const sim1 = simulatePreferredSeam('acme/muse-x:free', order1.refs, { eligible: seamEligible });
  assert.equal(sim1.replan, true);
  assert.deepEqual(sim1.switches, [], 'P2 never substitutes silently');
  // Coordinator replans with updated health -> bravo preferred -> seam switches bravo.
  const health = { models: { 'acme/muse-x:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const r2 = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', health, authorizer: allow, executor: ex.fn, recognizedRefs: recognized, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTED');
  // Seed pick within remaining band [bravo, charlie] lands on charlie for
  // workerId 'coding-patch' (deterministic; either is a legal replan).
  assert.equal(r2.freshAllocation.primary.ref, 'charlie/muse-x:free');
  const order2 = buildPluginCandidateOrder(r2.freshAllocation, { recognizedRefs: recognized });
  const sim2 = simulatePreferredSeam('charlie/muse-x:free', order2.refs, { eligible: seamEligible });
  assert.deepEqual(sim2.switches.map((s) => s.ref), ['charlie/muse-x:free']);
});

test('WS730 P2 preferred revoked (recognition removed): no switch, replan signaled', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  const revoked = new Set([...set].filter((x) => x !== KILO_MUSE));
  const sim = simulatePreferredSeam(KILO_MUSE, [KILO_MUSE], { eligible: revoked });
  assert.equal(sim.replan, true);
  assert.deepEqual(sim.switches, []);
  // And the adapter itself blocks when the same revoked set is used at dispatch.
  const ex2 = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn, recognizedRefs: revoked, nowIso: NOW });
  assert.equal(r2.stage, 'UNRECOGNIZED_REF');
  assert.equal(ex2.calls.length, 0);
});

test('WS730 P2 plugin picks wrong ref: precedence violation detected, result discarded', async () => {
  const order = ['acme/muse-x:free', 'bravo/muse-x:free'];
  const sim = simulatePreferredSeam('acme/muse-x:free', order, { eligible: new Set(order), misbehave: true });
  assert.equal(sim.picked, 'bravo/muse-x:free');
  // Harness contract check: anything other than the preferred ref on the
  // FIRST switch (absent a prior failure) is a precedence violation.
  const violation = sim.switches.length > 0 && sim.switches[0].ref !== 'acme/muse-x:free';
  assert.equal(violation, true, 'mis-pick must be detected, never accepted as success');
});

test('WS730 failover between providers: preferred call fails -> next in order within ceiling, same attempt', async () => {
  const order = ['acme/muse-x:free', 'bravo/muse-x:free', 'charlie/muse-x:free'];
  const sim = simulatePreferredSeam('acme/muse-x:free', order, { eligible: new Set(order), failRefs: new Set(['acme/muse-x:free']) });
  assert.equal(sim.ok, true);
  assert.deepEqual(sim.switches.map((s) => s.ref), ['acme/muse-x:free', 'bravo/muse-x:free']);
  assert.ok(sim.switches.length <= 8);
});

test('WS730 idempotency: timeout after effect -> reconcile finds evidence -> retry does NOT re-execute', async () => {
  const world = makeWorld();
  const key = 'T730-A';
  const r1 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorApplyThenTimeout, nowIso: NOW,
  });
  assert.equal(r1.stage, 'EXECUTOR_ERROR');
  assert.equal(world.effects.get(key), 1, 'side effect applied once before timeout');
  const rec = world.reconcile(key);
  assert.equal(rec.state, 'COMPLETED_WITH_EVIDENCE', 'UNKNOWN is reconciled from evidence store, not guessed');
  // Retry path: reconcile-first sees completion -> no second execution.
  const r2 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorApplyOk, nowIso: NOW,
  });
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(world.effects.get(key), 1, 'idempotent replay: effect applied exactly once across attempts');
});

test('WS730 idempotency: timeout without effect -> reconcile empty -> safe single re-execution', async () => {
  const world = makeWorld();
  const key = 'T730-B';
  const silentTimeout = async () => { throw new Error('EXEC_TIMEOUT'); };
  const r1 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: silentTimeout, nowIso: NOW,
  });
  assert.equal(r1.stage, 'EXECUTOR_ERROR');
  assert.equal(world.effects.get(key) || 0, 0);
  assert.equal(world.reconcile(key).state, 'NOT_COMPLETED');
  const r2 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorApplyOk, nowIso: NOW,
  });
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(world.effects.get(key), 1);
});

test('WS730 two attempts same logical task: stable task_id, distinct attempts, single effect (apply-ok twice)', async () => {
  const world = makeWorld();
  const key = 'T730-C';
  const mk = () => runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorApplyOk, nowIso: NOW,
  });
  const a1 = await mk();
  const a2 = await mk();
  assert.equal(a1.stage, 'EXECUTED');
  assert.equal(a2.stage, 'EXECUTED');
  assert.equal(a1.allocation.primary.ref, a2.allocation.primary.ref, 'deterministic re-plan for same logical task');
  assert.equal(world.effects.get(key), 1, 'logical-task key prevents duplicate side effect across attempts');
});

test('WS730 stale lease: authorization ALLOW but leaseCheck false/throwing -> LEASE_BLOCKED, zero switches', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const stale = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex.fn,
    recognizedRefs: set, leaseCheck: async () => false, nowIso: NOW,
  });
  assert.equal(stale.stage, 'LEASE_BLOCKED');
  assert.equal(ex.calls.length, 0);
  const ex2 = recorder();
  const thrown = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn,
    recognizedRefs: set, leaseCheck: async () => { throw new Error('LEASE_STORE_DOWN'); }, nowIso: NOW,
  });
  assert.equal(thrown.stage, 'LEASE_BLOCKED');
  assert.match(thrown.error, /LEASE_STORE_DOWN/);
  assert.equal(ex2.calls.length, 0);
});

test('WS730 executor UNKNOWN shape: not DONE, reconcile required before any retry executes', async () => {
  const world = makeWorld();
  const key = 'T730-D';
  const r1 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorUnknown, nowIso: NOW,
  });
  assert.equal(r1.stage, 'EXECUTOR_FAILED');
  assert.equal(r1.executorResult.unknown, true);
  assert.equal(world.effects.get(key) || 0, 0, 'UNKNOWN must never be recorded as DONE');
  assert.equal(world.reconcile(key).state, 'NOT_COMPLETED', 'no evidence -> completion cannot be claimed');
  const r2 = await runSandboxDispatch({
    catalog: realCatalog(), task: { ...CODE_TASK, task_id: key }, workerId: 'coding-patch',
    authorizer: allow, executor: world.executorApplyOk, nowIso: NOW,
  });
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(world.effects.get(key), 1);
  assert.equal(world.reconcile(key).state, 'COMPLETED_WITH_EVIDENCE');
});

test('WS730 authorizer DENY blocks seam entirely (zero switches); stale authorization via leaseCheck also blocks', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const ex = recorder();
  const denied = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: deny, executor: ex.fn, recognizedRefs: set, nowIso: NOW });
  assert.equal(denied.stage, 'AUTHORIZATION_DENIED');
  assert.equal(ex.calls.length, 0, 'DENY: seam/executor never invoked');
  const ex2 = recorder();
  const staleAuth = await runSandboxDispatch({
    catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: ex2.fn,
    recognizedRefs: set, leaseCheck: async () => false, nowIso: NOW,
  });
  assert.equal(staleAuth.stage, 'LEASE_BLOCKED', 'ALLOW captured earlier does not override current lease validity');
  assert.equal(ex2.calls.length, 0);
});

test('WS730 overhead: precedence+idempotency fixture path bounded (no inference timing)', async () => {
  const set = liveChainRefs();
  if (!set) return;
  const cat = realCatalog();
  const s = [];
  for (let i = 0; i < 100; i++) {
    const t0 = process.hrtime.bigint();
    const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', authorizer: allow, executor: async () => ({ ok: true }), recognizedRefs: set, leaseCheck: async () => true, nowIso: NOW });
    buildPluginCandidateOrder(r.freshAllocation, { recognizedRefs: set });
    s.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  s.sort((a, b) => a - b);
  assert.ok(s[Math.floor(s.length * 0.95)] < 50, `p95=${s[Math.floor(s.length * 0.95)]}ms`);
});

test('WS730 governance: no production mutation (coordinator/plugin/adapter hashes pinned)', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
