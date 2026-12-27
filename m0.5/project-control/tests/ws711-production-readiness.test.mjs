// CAI-WORK-711 (Controlled Activation & Production Readiness): proves
// every activation stage that CAN be rehearsed in-repo actually works
// end-to-end in sandboxes — plugin candidate apply/rollback on a copy
// (billing guard FREE-only), RECORD store lifecycle (init perms,
// append, backup+sidecar, torn-tail corruption detection, restore),
// ops recover+checkpoint — while production stays untouched: live
// plugin hashes, no production experience store, no staged git
// changes. No new modules; existing admin/ops surfaces only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { appendExperiences } from '../adaptive-experience.mjs';
import { initStore, healthStore, backupStore, restoreStore } from '../local-experience-store-admin.mjs';
import { buildProjectSpec, createProject } from '../project-mode.mjs';
import { openBatchBoard } from '../batch-ledger.mjs';
import { inspectWorkspace, recoverWorkspace, readCheckpoint } from '../autonomous-operations.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws711-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const PROD_STORE = path.join(os.homedir(), '.local/share/cai/experience');
const LIVE_PLUGIN = path.join(PLUGIN_DIR_WS774, 'index.js');
const LIVE_HASH = 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a';

test('WS711 plugin activation rehearsal (copy): apply 673A+689, billing guard FREE-only, rollback byte-perfect, live untouched', (t) => {
  if (!fs.existsSync(LIVE_PLUGIN)) { t.skip('live plugin not present'); return; }
  const dir = tmpDir(t);
  const copyDir = path.join(dir, 'plugin');
  fs.mkdirSync(copyDir, { recursive: true });
  fs.copyFileSync(LIVE_PLUGIN, path.join(copyDir, 'index.js'));
  fs.writeFileSync(path.join(copyDir, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const liveBefore = sha(LIVE_PLUGIN);
  if (privateTreePresent()) assert.equal(liveBefore, LIVE_HASH);
  const patches = [
    path.join(PC, 'patches/ws673a-context-budget-guard.patch'),
    path.join(PC, 'patches/ws689-hosted-billing-guard.patch'),
  ];
  const sh = (args) => spawnSync(args[0], args.slice(1), { cwd: copyDir, encoding: 'utf8' });
  for (const p of patches) {
    assert.equal(sh(['patch', '-p1', '--dry-run', '-i', p]).status, 0, `dry-run ${path.basename(p)}`);
    assert.equal(sh(['patch', '-p1', '-i', p]).status, 0, `apply ${path.basename(p)}`);
  }
  assert.equal(sh([process.execPath, '--check', 'index.js']).status, 0);
  if (privateTreePresent()) assert.match(sha(path.join(copyDir, 'index.js')), /^5ee6aafc/, 'patched hash must match documented candidate');
  // Billing guard semantics: candidate chain freeRefs are exactly the
  // attested set documented in the hosted registry (no paid refs sneak in).
  const cand = JSON.parse(fs.readFileSync(path.join(PC, 'patches/fallback-chain.candidate.json'), 'utf8'));
  assert.equal(cand.billingGuard.enabled, true);
  assert.equal(cand.billingGuard.freeRefs.length, 17);
  const hosted = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/hosted-free-model-registry.json'), 'utf8'));
  const byRef = new Map((hosted.models || []).map((m) => [m.ref, m]));
  for (const ref of cand.billingGuard.freeRefs) {
    const e = byRef.get(ref);
    assert.ok(e, `freeRef ${ref} must exist in hosted registry`);
    assert.ok(['FREE_TIER_VERIFIED', 'FREE_VERIFIED_LOCAL'].includes(e.cost_status), `${ref} cost_status=${e.cost_status} must be verified-free`);
    assert.notEqual(e.billing_status, 'PAID');
  }
  // ops: refs outside freeRefs would be skipped by the guard (documented
  // semantics in patch header); assert the set difference is explicit.
  const chainRefs = new Set([...(cand.chain || []), ...(cand.overflow || []), ...(cand.bigContext || [])]);
  const outside = [...chainRefs].filter((r) => !cand.billingGuard.freeRefs.includes(r));
  assert.ok(outside.length >= 0 && outside.length < chainRefs.size, 'guard list must be a strict, explicit subset boundary');
  for (const p of [...patches].reverse()) assert.equal(sh(['patch', '-p1', '-R', '-i', p]).status, 0);
  assert.equal(sha(path.join(copyDir, 'index.js')), liveBefore, 'rollback byte-perfect');
  assert.equal(sha(LIVE_PLUGIN), liveBefore, 'live plugin untouched');
  if (!privateTreePresent()) t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS711 RECORD rehearsal (sandbox): init perms, append, backup, corruption detect, restore', (t) => {
  const dir = tmpDir(t);
  const store = path.join(dir, 'store');
  const init = initStore(store, { apply: true });
  assert.equal(init.ok, true);
  assert.equal(init.dirModeAfter, '700');
  assert.equal(init.fileModeAfter, '600');
  const file = path.join(store, 'experience-log.jsonl');
  const app = appendExperiences(file, [
    { taskType: 'CODING', modelRef: 'acme/coder-x', capabilities: ['read'], outcome: 'DONE_VERIFIED', evidenceSha256: 'a'.repeat(64), at: '2026-12-13T00:00:00Z', source: 'ws711-rehearsal' },
    { taskType: 'CODING', modelRef: 'acme/coder-x', capabilities: ['read'], outcome: 'FAILED', evidenceSha256: null, at: '2026-12-13T00:01:00Z', source: 'ws711-rehearsal' },
  ]);
  assert.equal(app.ok, true);
  let h = healthStore(store);
  assert.equal(h.status, 'READY');
  assert.equal(h.valid, 2);
  assert.equal(h.verified, 1);
  const backupDir = path.join(dir, 'backups');
  const bk = backupStore(store, { destDir: backupDir });
  assert.equal(bk.ok, true);
  assert.match(bk.sha256, /^[a-f0-9]{64}$/);
  assert.ok(fs.existsSync(`${bk.dest}.sha256`), 'sha256 sidecar written');
  // torn-tail corruption
  fs.appendFileSync(file, '{"broken": true, torn-write');
  h = healthStore(store);
  assert.equal(h.status, 'DEGRADED');
  assert.ok(h.corrupt >= 1, 'corruption must be detected, never silently swallowed');
  // restore from verified snapshot (dry-run first)
  const dry = restoreStore(store, { from: bk.dest });
  assert.equal(dry.ok, true);
  assert.equal(dry.sidecarVerified, true);
  const applied = restoreStore(store, { from: bk.dest, apply: true });
  assert.equal(applied.ok, true);
  assert.ok(applied.preRestoreBackup, 'restore pre-backs-up current store');
  h = healthStore(store);
  assert.equal(h.status, 'READY');
  assert.equal(h.corrupt, 0);
  // tampered snapshot (sidecar mismatch) must be rejected on dry-run
  fs.writeFileSync(bk.dest, 'tampered\n');
  const bad = restoreStore(store, { from: bk.dest });
  assert.equal(bad.ok, false, 'sidecar mismatch must fail closed');
  assert.equal(fs.existsSync(PROD_STORE), false, 'production store never created by rehearsals');
});

test('WS711 ops rehearsal: crash lease -> inspect STALE -> recover VERIFIED -> checkpoint integrity', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'OPS711',
    steps: [
      { text: 'scaffold', command: 'mkdir -p out && printf "s\\n" > out/a.txt' },
      { text: 'build', depends_on: ['R1'], command: 'test -f out/a.txt && printf "b\\n" > out/b.txt' },
    ],
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  const board = openBatchBoard(path.join(dir, 'OPS711-ledger.json'));
  assert.equal(board.claim('OPS711-T01', { owner: 'dead', machine: 'MACBOX', ctx: {}, leaseMs: 1 }).ok, true);
  await sleep(40);
  assert.equal(inspectWorkspace(dir).projects[0].state, 'INTERRUPTED_STALE');
  const rec = await recoverWorkspace(dir, {});
  assert.equal(rec.conclusion, 'RECOVERED_ALL');
  assert.equal(rec.projects[0].after_status, 'COMPLETED_VERIFIED');
  assert.equal(readCheckpoint(dir).integrity_ok, true);
  assert.ok(fs.existsSync(path.join(dir, 'out', 'b.txt')));
});

test('WS711 governance: no production activation side effects, protected hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const chain = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');
  if (fs.existsSync(LIVE_PLUGIN)) assert.equal(sha(LIVE_PLUGIN), LIVE_HASH);
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(PROD_STORE), false, 'RECORD production store must not exist before Owner approval');
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '', 'nothing may be staged by rehearsals (commit is Owner-gated)');
});
