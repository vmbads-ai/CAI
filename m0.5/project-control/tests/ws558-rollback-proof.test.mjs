import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { appendCompletionManifest } from '../evidence-retention.mjs';

// WS558 (CAI-GRANT-TEST-WS558-ROLLBACK-PROOF): execute source/state rollback
// only inside an isolated /tmp/opencode fixture. Production files are read
// for hashing/copying into the fixture; they are never written.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BASE = fs.existsSync('/tmp/opencode') ? '/tmp/opencode' : os.tmpdir();
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const LOCK_REL = 'm0.5/approval-broker/src/lock.js';
const LOCK_HASH = 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0';
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const relPosix = (root, abs) => path.relative(root, abs).split(path.sep).join('/');

const SUPERVISOR_CHAIN = [
  { batch: 'WS557', backup: 'm0.5/project-control/cai-supervisor.mjs.bak-ws557-20261210T222614', expected: 'b7511a6d6030a8d2beb8c3bb4704ef2d5125e4975e6ff4b27ff893a3c335367e' },
  { batch: 'WS555', backup: 'm0.5/project-control/cai-supervisor.mjs.bak-ws555-20261210T221216', expected: '9768c17661e892f69d9aeca0d034375677bd72164eedf47a99f00a9e09d35896' },
  { batch: 'WS554', backup: 'm0.5/project-control/cai-supervisor.mjs.bak-ws554-20261210T220431', expected: '36f3e3b4239d96057d4cdfa031be6c1f5909e19986a149edf35929a946c98aff' },
  { batch: 'WS553', backup: 'm0.5/project-control/cai-supervisor.mjs.bak-ws553-20261210T215533', expected: '19c2055a084802dae9591b5f03ad37b60cbb092e76a2581bf5678864e8b8933f' },
];
const RUNBOOK_CHAIN = [
  { batch: 'WS557', backup: 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md.bak-ws557-20261210T222614', expected: 'e8d356acade4e3744f9c08a78798d318ad71616940162749ed00a530d084c03a' },
  { batch: 'WS555', backup: 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md.bak-ws555-20261210T221216', expected: '9eef4c9f518c062b2e3bb0e0a8c3c5754bccebbb597b0c8a48c39eb0e7790cfe' },
  { batch: 'WS554', backup: 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md.bak-ws554-20261210T220431', expected: '64cea276b338cbb8179c46ea985e0091cbbda131066073ca691d9e08a66a5cbd' },
  { batch: 'WS553', backup: 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md.bak-ws553-20261210T215533', expected: 'ffb61bebf2633d0cc66834034bcd92886d90c31edb72eff659db15d221b4f6f6' },
];
const SINGLE_RESTORES = [
  { rel: 'm0.5/project-control/backlog-executor.mjs', backup: 'm0.5/project-control/backlog-executor.mjs.bak-ws553-20261210T215533', expected: 'e86830a80f5e0fd7b6d44909825bd3799aba7dd37741d9e5e15f9b8a368cb99f' },
  { rel: 'm0.5/project-control/evidence-retention.mjs', backup: 'm0.5/project-control/evidence-retention.mjs.bak-ws555-20261210T221216', expected: '7c0484b8404ba1baf9a534cf5264a5b6c9fa95f8e1c1b8d813db50ad7596c003' },
  { rel: 'm0.5/project-control/tests/ws49-evidence-retention.test.mjs', backup: 'm0.5/project-control/tests/ws49-evidence-retention.test.mjs.bak-ws555-20261210T221216', expected: 'afa7dfe2e903f3c116d18793bc5efd5b74e852fc0287a9c7108466f69c418ea0' },
  { rel: 'm0.5/project-control/tests/ws49-snapshot-compatibility.test.mjs', backup: 'm0.5/project-control/tests/ws49-snapshot-compatibility.test.mjs.bak-ws554-20261210T220431', expected: 'f8c414c31f63ffd1df0902ecfa5d7ca8db50314e47c10614625958ff630165b4' },
  { rel: 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', backup: 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs.bak-ws554-20261210T220431', expected: '54cc74c0add75ae6084707107369de20a9ef4b147455951368106ef0b6a2dfe0' },
  { rel: 'm0.5/project-control/tests/ws556-snapshot-migration.test.mjs', backup: 'm0.5/project-control/tests/ws556-snapshot-migration.test.mjs.bak-ws557-20261210T222614', expected: '8e205539e61a95403853849b36580e89999b76bf3fd2a4ad46431e9e0d3a623d' },
];
const ADDED_FILES = [
  'm0.5/project-control/handler-params.mjs',
  'm0.5/project-control/tests/ws554-snapshot-continuity.test.mjs',
  'm0.5/project-control/tests/ws555-evidence-retention-policy.test.mjs',
  'm0.5/project-control/tests/ws557-claimed-quarantine.test.mjs',
];

function fixtureRoot() {
  return fs.mkdtempSync(path.join(BASE, 'ws558-'));
}
function restoreChain(fixtureWorkspace, rel, chain) {
  const prodAbs = path.join(ROOT, rel);
  const fixtureAbs = path.join(fixtureWorkspace, rel);
  fs.mkdirSync(path.dirname(fixtureAbs), { recursive: true });
  fs.copyFileSync(prodAbs, fixtureAbs);
  const currentHash = shaFile(fixtureAbs);
  for (const step of chain) {
    const backupAbs = path.join(ROOT, step.backup);
    assert.equal(fs.existsSync(backupAbs), true, `missing backup ${step.backup}`);
    assert.equal(shaFile(backupAbs), step.expected, `backup hash mismatch for ${step.batch} ${step.backup}`);
    fs.copyFileSync(backupAbs, fixtureAbs);
    assert.equal(shaFile(fixtureAbs), step.expected, `${step.batch} restore hash for ${rel}`);
    assert.equal(fs.readFileSync(fixtureAbs).equals(fs.readFileSync(backupAbs)), true, `${step.batch} restore bytes for ${rel}`);
  }
  return currentHash;
}

test('WS558 supervisor rollback chain restores each prehash in fixture only', (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs.bak-ws557-20261210T222614'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const dir = fixtureRoot();
  try {
    const workspace = path.join(dir, 'workspace');
    const current = restoreChain(workspace, 'm0.5/project-control/cai-supervisor.mjs', SUPERVISOR_CHAIN);
    assert.equal(current, shaFile(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs')));
    assert.equal(shaFile(path.join(workspace, 'm0.5/project-control/cai-supervisor.mjs')), SUPERVISOR_CHAIN.at(-1).expected);
    // Production file was only read; its hash remains the current WS557 hash.
    assert.equal(shaFile(path.join(ROOT, 'm0.5/project-control/cai-supervisor.mjs')), current);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS558 runbook rollback chain restores each prehash in fixture only', (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md.bak-ws557-20261210T222614'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const dir = fixtureRoot();
  try {
    const workspace = path.join(dir, 'workspace');
    const rel = 'm0.5/project-control/EVIDENCE_RETENTION_AND_SNAPSHOT_COMPATIBILITY.md';
    const current = restoreChain(workspace, rel, RUNBOOK_CHAIN);
    assert.equal(current, shaFile(path.join(ROOT, rel)));
    assert.equal(shaFile(path.join(workspace, rel)), RUNBOOK_CHAIN.at(-1).expected);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS558 single-file restores and added-file removals work in fixture only', (t) => {
  if (!fs.existsSync(path.join(ROOT, 'm0.5/project-control/backlog-executor.mjs.bak-ws553-20261210T215533'))) { t.skip('WS619_SKIP_MISSING_BACKUP_FIXTURE: historical backup fixture absent (canonical checkout only)'); return; }
  const dir = fixtureRoot();
  try {
    const workspace = path.join(dir, 'workspace');
    for (const spec of SINGLE_RESTORES) {
      const prodAbs = path.join(ROOT, spec.rel);
      const backupAbs = path.join(ROOT, spec.backup);
      const fixtureAbs = path.join(workspace, spec.rel);
      assert.equal(fs.existsSync(backupAbs), true, `missing backup ${spec.backup}`);
      assert.equal(shaFile(backupAbs), spec.expected, `backup hash mismatch ${spec.backup}`);
      fs.mkdirSync(path.dirname(fixtureAbs), { recursive: true });
      fs.copyFileSync(prodAbs, fixtureAbs);
      fs.copyFileSync(backupAbs, fixtureAbs);
      assert.equal(shaFile(fixtureAbs), spec.expected, `restore hash ${spec.rel}`);
      assert.equal(fs.readFileSync(fixtureAbs).equals(fs.readFileSync(backupAbs)), true);
    }
    for (const rel of ADDED_FILES) {
      const fixtureAbs = path.join(workspace, rel);
      fs.mkdirSync(path.dirname(fixtureAbs), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), fixtureAbs);
      assert.equal(fs.existsSync(fixtureAbs), true);
      fs.unlinkSync(fixtureAbs); // rollback of an added file in the fixture
      assert.equal(fs.existsSync(fixtureAbs), false);
      assert.equal(fs.existsSync(path.join(ROOT, rel)), true, 'production added file must remain');
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

function fingerprint(planPath, items) {
  const mapped = items.map(it => {
    const base = { id: it.id, title: it.title, deps: it.deps, blocked: !!it.blocked, kind: it.kind, handler: it.handler || null };
    const hp = { expected_hashes: { [LOCK_REL]: LOCK_HASH } };
    return { ...base, handler_params: hp };
  });
  return shaOf(JSON.stringify({ planPath: path.resolve(planPath), items: mapped }));
}
function normalizedItem(id) {
  return {
    id, title: id.toLowerCase(), deps: [], priority: 'P2', risk: 'LOW', kind: 'general',
    handler: 'hashes.verify', task_class: null, required_capabilities: [], required_tools: [],
    required_model_capabilities: [], resource_requirements: {}, acceptance: '', blocked: false,
    blocker_reason: null, max_retries: 2, expected_hashes: { [LOCK_REL]: LOCK_HASH },
  };
}

test('WS558 restored snapshot/evidence state preserves COMPLETED and quarantines in-flight items', async () => {
  const dir = fixtureRoot();
  const workspace = path.join(dir, 'workspace');
  const stateOriginal = path.join(workspace, 'state-original');
  const stateRestored = path.join(workspace, 'state-restored');
  const planPath = path.join(workspace, 'plan.json');
  try {
    fs.mkdirSync(path.join(stateOriginal, '.cai-backlog-evidence'), { recursive: true });
    const evidenceAbs = path.join(stateOriginal, '.cai-backlog-evidence', 'c.log');
    fs.writeFileSync(evidenceAbs, 'completed-evidence');
    const evidenceRel = relPosix(workspace, evidenceAbs);
    const evidenceHash = shaOf('completed-evidence');
    appendCompletionManifest({
      root: workspace, stateDir: stateOriginal, itemId: 'C',
      evidence: [{ path: evidenceRel, sha256: evidenceHash }], status: 'COMPLETED',
      now: new Date('2026-12-10T00:00:00.000Z'),
    });
    const planItems = ['A', 'B', 'C', 'D'].map(id => ({
      id, title: id.toLowerCase(), deps: [], handler: 'hashes.verify', expected_hashes: { [LOCK_REL]: LOCK_HASH },
    }));
    const snapItems = ['A', 'B', 'C', 'D'].map(normalizedItem);
    fs.writeFileSync(planPath, JSON.stringify({ items: planItems }, null, 2));
    const fp = fingerprint(planPath, snapItems);
    fs.writeFileSync(path.join(stateOriginal, 'backlog-plan.snapshot.json'), JSON.stringify({
      version: 2, snapshot_version: 2, fingerprint_version: 2, plan_fingerprint: fp,
      updated_at: '2026-12-10T00:00:00.000Z', items: snapItems,
    }, null, 2));
    fs.writeFileSync(path.join(stateOriginal, 'backlog-progress.json'), JSON.stringify({
      version: 1, updated_at: '2026-12-10T00:00:00.000Z', plan_fingerprint: fp,
      fingerprint_version: 2, snapshot_version: 2,
      items: {
        A: { status: 'CLAIMED', attempts: 1, evidence: [], last_error: null, blocker_reason: null },
        B: { status: 'RUNNING', attempts: 1, evidence: [], last_error: null, blocker_reason: null },
        C: { status: 'COMPLETED', attempts: 1, evidence: [{ path: evidenceRel, sha256: evidenceHash }], last_error: null, blocker_reason: null },
        D: { status: 'PENDING', attempts: 0, evidence: [], last_error: null, blocker_reason: null },
      },
    }, null, 2));

    const beforeOriginalProgress = shaFile(path.join(stateOriginal, 'backlog-progress.json'));
    const beforeOriginalSnapshot = shaFile(path.join(stateOriginal, 'backlog-plan.snapshot.json'));
    const beforeOriginalEvidence = shaFile(evidenceAbs);
    fs.cpSync(stateOriginal, stateRestored, { recursive: true });

    const calls = [];
    const r = await runBacklogLoop({ allowLegacyExecutor: true,
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
      root: workspace, stateDir: stateRestored, planPath, maxCycles: 3, maxItemsPerCycle: 4, intervalMs: 1, waitingBackoffMs: 1,
      executor: async (item) => { calls.push(item.id); return { ok: false, blocked: true, reason: 'WS558_SPY_BLOCKED' }; },
    });
    assert.equal(r.ok, true);
    assert.deepEqual(calls, ['D']);
    assert.deepEqual(r.crash_orphans, ['A', 'B']);
    const prog = readJson(path.join(stateRestored, 'backlog-progress.json'));
    assert.equal(prog.items.A.status, 'BLOCKED');
    assert.equal(prog.items.A.blocker_reason, 'CLAIMED_IN_FLIGHT_QUARANTINED');
    assert.equal(prog.items.A.attempts, 1);
    assert.equal(prog.items.B.status, 'BLOCKED');
    assert.equal(prog.items.B.blocker_reason, 'CRASH_DURING_EXECUTION_UNKNOWN');
    assert.equal(prog.items.B.attempts, 1);
    assert.equal(prog.items.C.status, 'COMPLETED');
    assert.equal(prog.items.C.attempts, 1);
    assert.equal(prog.items.D.attempts, 1);
    assert.equal(prog.items.D.last_error, 'WS558_SPY_BLOCKED');

    const restoredEvidence = path.join(stateRestored, '.cai-backlog-evidence', 'c.log');
    assert.equal(shaFile(restoredEvidence), beforeOriginalEvidence);
    assert.equal(fs.existsSync(path.join(stateRestored, 'evidence-manifest.json')), true);
    // The original fixture state was not the run target and remains untouched.
    assert.equal(shaFile(path.join(stateOriginal, 'backlog-progress.json')), beforeOriginalProgress);
    assert.equal(shaFile(path.join(stateOriginal, 'backlog-plan.snapshot.json')), beforeOriginalSnapshot);
    assert.equal(shaFile(evidenceAbs), beforeOriginalEvidence);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
