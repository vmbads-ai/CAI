// CAI-WORK-725 (Production Integration Risk & Readiness Assessment):
// reads the REAL coordinator/authorizer/plugin sources to pin the
// dispatch trace, then exercises the 10 risk scenarios of §C against
// the sandbox adapter in fixtures. Audit only: no production mutation,
// no dispatch, no inference. Every risk is either proven by fixture or
// recorded as a documented gap with its integration-contract clause.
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
import { runSandboxDispatch } from '../sandbox-allocation-adapter.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const NOW = '2026-12-14T00:00:00Z';
const coding = WORKER_PROFILES.find((p) => p.id === 'coding-patch');
const debugging = WORKER_PROFILES.find((p) => p.id === 'debugging');

function realCatalog() {
  return buildUnifiedCatalog({
    hosted: readJson(path.join(ROOT, 'reports/hosted-free-model-registry.json')).models,
    localIdentities: readJson(path.join(PC, 'local-models/local-model-identities.json')).identities,
    canonical: readJson(path.join(PC, 'local-models/operational-registry.json')).models,
  });
}
function hostedEntry(over = {}) {
  return {
    ref: 'acme/coder-x', provider: 'acme', upstream_model_id: 'coder-x',
    cost_status: 'FREE_TIER_VERIFIED', status: null, tool_calling: true,
    context_limit: 128000,
    capability_evidence: { verified_capabilities_from_benchmark: ['read', 'write', 'test'], clean_tasks: ['CODING'] },
    benchmark_history: { runs: 10, clean_passes: 9 },
    evidence_at: '2026-12-01T00:00:00Z', stale_after_days: 365,
    ...over,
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
const recorder = () => {
  const calls = [];
  const fn = async (arg) => { calls.push(arg); return { ok: true }; };
  return { calls, fn };
};
const kiloDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };

test('WS725 source trace anchors: coordinator gate order, DENY recovery, evidence after executor', () => {
  const coord = fs.readFileSync(path.join(PC, 'coordinator.mjs'), 'utf8');
  const authIdx = coord.indexOf('await authorizeDispatch(');
  const checkIdx = coord.indexOf('if (!isAuthorized(authResult))');
  const execIdx = coord.indexOf('executor(task, claim.lease');
  assert.ok(authIdx > 0 && checkIdx > authIdx && execIdx > checkIdx);
  assert.match(coord, /AUTHORIZATION_ERROR/);
  assert.match(coord, /DISPATCH_DENIED_AUTH/);
  assert.match(coord, /validateCompletionResult/);
  assert.match(coord, /board\.complete\(/);
  assert.match(coord, /INVALID_RESULT_SHAPE/);
  const ce = fs.readFileSync(path.join(PC, 'controlled-executor.mjs'), 'utf8');
  assert.match(ce, /AUTHORIZATION_NOT_CONFIGURED/);
  assert.match(ce, /auditIntegrityOk !== false/);
  assert.match(ce, /appendAudit/);
  const adapter = fs.readFileSync(path.join(PC, 'sandbox-allocation-adapter.mjs'), 'utf8');
  for (const banned of ['spawn(', "from 'node:child_process'", 'board.claim', 'fetch(', 'writeFileSync']) {
    assert.equal(adapter.includes(banned), false, `adapter must not contain ${banned}`);
  }
});

test('WS725 risk 1: allocation changes AFTER authorization is caught by freshness re-check', async () => {
  const cat = realCatalog();
  const sharedHealth = { models: {}, routes: {} };
  const mutatingAllow = async () => {
    sharedHealth.models['kilo/meta/muse-ember-1.1:free'] = { verdict: 'QUOTA_EXHAUSTED' };
    return { decision: 'ALLOW', auditIntegrityOk: true };
  };
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', healthAtDispatch: sharedHealth, authorizer: mutatingAllow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.allocation.primary.ref, 'kilo/meta/muse-ember-1.1:free');
  assert.equal(r.stage, 'STALE_REPLAN');
  assert.equal(ex.calls.length, 0, 'post-authorization change must block execution');
});

test('WS725 risk 2: provider unavailable immediately before executor -> blocked, no duplicate side effect', async () => {
  const cat = realCatalog();
  const bothDown = { models: { 'kilo/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' }, 'openrouter/meta/muse-ember-1.1:free': { verdict: 'QUOTA_EXHAUSTED' } }, routes: {} };
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: debugging.task, workerId: 'debugging', healthAtDispatch: bothDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.freshAllocation.decision, 'UNAVAILABLE');
  assert.equal(r.stage, 'STALE_REPLAN');
  assert.equal(ex.calls.length, 0);
});

test('WS725 risk 3: quota exhausted between plan and dispatch, primary unchanged -> executes fresh primary', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', healthAtDispatch: kiloDown, authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.deepEqual(ex.calls.map((c) => c.allocation.primary.ref), ['openrouter/meta/muse-ember-1.1:free']);
});

test('WS725 risk 4: lease expired/invalid at invocation -> LEASE_BLOCKED fail-closed', async () => {
  const cat = realCatalog();
  const base = { catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, nowIso: NOW };
  let ex = recorder();
  let r = await runSandboxDispatch({ ...base, executor: ex.fn, leaseCheck: async () => false });
  assert.equal(r.stage, 'LEASE_BLOCKED');
  assert.equal(ex.calls.length, 0);
  ex = recorder();
  r = await runSandboxDispatch({ ...base, executor: ex.fn, leaseCheck: async () => { throw new Error('LEASE_STORE_DOWN'); } });
  assert.equal(r.stage, 'LEASE_BLOCKED');
  assert.match(r.error, /LEASE_STORE_DOWN/);
  assert.equal(ex.calls.length, 0);
  ex = recorder();
  r = await runSandboxDispatch({ ...base, executor: ex.fn, leaseCheck: 'yes' });
  assert.equal(r.stage, 'LEASE_BLOCKED');
  assert.equal(ex.calls.length, 0);
  ex = recorder();
  r = await runSandboxDispatch({ ...base, executor: ex.fn, leaseCheck: async () => true });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls.length, 1);
});

test('WS725 risk 5: retry after executor timeout — documented duplicate-execution window, re-plan required', async () => {
  const cat = realCatalog();
  const attempts = [];
  let n = 0;
  const flaky = async ({ allocation }) => {
    n++; attempts.push(allocation.primary.ref);
    if (n === 1) throw new Error('EXECUTOR_TIMEOUT');
    return { ok: true };
  };
  const r1 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: flaky, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTOR_ERROR');
  assert.match(r1.error, /EXECUTOR_TIMEOUT/);
  const r2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: flaky, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTED');
  // Duplication risk is real in sandbox semantics: the first attempt may
  // have done side effects before timing out. In production the
  // coordinator's lease/fencing + UNKNOWN handling owns this — the
  // adapter is stateless and must be paired with that contract clause.
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
});

test('WS725 risk 6: broker audit write failure (authorizer throws) -> AUTHORIZATION_DENIED, error recorded', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const auditBoom = async () => { throw new Error('AUDIT_IO_FAIL'); };
  const r = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: auditBoom, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'AUTHORIZATION_DENIED');
  assert.match(r.error, /AUDIT_IO_FAIL/);
  assert.equal(ex.calls.length, 0);
});

test('WS725 risk 7: plugin ref recognition — kilo muse recognized, openrouter muse NOT in live chain (documented gap)', () => {
  const chainPath = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (!fs.existsSync(chainPath)) return; // same guard pattern as live-plugin hash checks
  const cfg = readJson(chainPath);
  const refs = new Set([...(cfg.chain || []), ...(cfg.overflow || []), ...(cfg.bigContext || [])].filter((x) => typeof x === 'string'));
  assert.equal(refs.has('kilo/meta/muse-ember-1.1:free'), true, 'kilo muse must be plugin-recognized');
  // DOCUMENTED GAP (B-725-1): registry ref for the openrouter muse is absent
  // from the plugin chain lists — activation needs a recognition/alias
  // contract before dispatching that ref through the plugin seam.
  assert.equal(refs.has('openrouter/meta/muse-ember-1.1:free'), false, 'drift guard: update WS725 docs if chain gains this ref');
});

test('WS725 risk 7b: unknown-provider ref executes in sandbox (recognition gate is a contract clause, not adapter behavior)', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [hostedEntry({ ref: 'nosuch/model-x:free', provider: 'nosuch', upstream_model_id: 'model-x' })],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const r = await runSandboxDispatch({ catalog: cat, task: { text: 'Refactor the architecture module', task_class: 'CODING' }, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  assert.equal(ex.calls[0].allocation.primary.ref, 'nosuch/model-x:free');
});

test('WS725 risk 8: quota scope degenerate (same provider) degrades diversity, never authority or identity', async () => {
  const cat = buildUnifiedCatalog({
    hosted: [
      hostedEntry({ ref: 'acme/m1', upstream_model_id: 'm1' }),
      hostedEntry({ ref: 'acme/m2', upstream_model_id: 'm2' }),
    ],
    localIdentities: [localIdentity()], canonical: [canonicalLocal()],
  });
  const ex = recorder();
  const task = { text: 'Refactor the architecture module', task_class: 'CODING', required_capabilities: ['read', 'write', 'test'] };
  const r = await runSandboxDispatch({ catalog: cat, task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r.stage, 'EXECUTED');
  const primary = ex.calls[0].allocation.primary;
  assert.ok(primary.ref.startsWith('acme/'), 'model identity (ref) must be exact');
  for (const fb of r.freshAllocation.fallbacks) {
    assert.notEqual(fb.quota_scope, primary.quota_scope, 'spread invariant: fallbacks never share primary scope');
  }
});

test('WS725 risk 9: recovery after interruption — stateless adapter re-plans, nothing stale carried over', async () => {
  const cat = realCatalog();
  const seen = [];
  const crashy = async ({ allocation }) => { seen.push(allocation.primary.ref); throw new Error('PROCESS_EXIT_SIM'); };
  const r1 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: crashy, nowIso: NOW });
  assert.equal(r1.stage, 'EXECUTOR_ERROR');
  assert.equal(r1.allocation.authorization.decision, 'NOT_GRANTED');
  const ex = recorder();
  const r2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, nowIso: NOW });
  assert.equal(r2.stage, 'EXECUTED');
  assert.equal(ex.calls[0].allocation.primary.ref, r2.freshAllocation.primary.ref);
  assert.equal(r2.allocation.authorization.decision, 'NOT_GRANTED', 'recovery mints no authority');
  assert.equal(seen.length, 1);
});

test('WS725 risk 10 + §D: rollback gate default-off semantics — disabled adapter is fully inert', async () => {
  const cat = realCatalog();
  const ex = recorder();
  const off = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, integrationEnabled: false, nowIso: NOW });
  assert.equal(off.stage, 'INTEGRATION_DISABLED');
  assert.equal(off.allocation, null, 'gate OFF: no allocation computed (legacy path untouched)');
  assert.equal(ex.calls.length, 0);
  // Gate takes precedence over every other stage (even DENY/NO_AUTHORIZER).
  const off2 = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: null, executor: ex.fn, integrationEnabled: false, nowIso: NOW });
  assert.equal(off2.stage, 'INTEGRATION_DISABLED');
  const on = await runSandboxDispatch({ catalog: cat, task: coding.task, workerId: 'coding-patch', authorizer: allow, executor: ex.fn, integrationEnabled: true, nowIso: NOW });
  assert.equal(on.stage, 'EXECUTED');
  assert.equal(ex.calls.length, 1);
});

test('WS725 governance: production files untouched, adapter anchor updated, no mutation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'), 'adapter as hardened by WS727 (candidate recovery)');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '5f903747fdad4de1d30b902e2a85313a6d5be7d2813bc3a6c1e09a784d3bef43');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
