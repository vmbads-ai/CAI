import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { isAuthorized } from '../controlled-executor.mjs';

// WS594 (CAI-GRANT-P2-WS594-OFFLINE-RECOVERY-COMPAT): broker state/WAL/
// dispatch-audit backup-restore-recovery on temp fixtures only, plus a
// static Node>=18 compatibility audit of the tier runtime files. Node 18
// execution itself is NOT_TESTED here (no Node 18 binary on this machine).
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// WS608: broker/WAL/lock recovery tests are environment-bound (protected
// files never committed); dynamic-import only where present. The static
// compat-audit and wiring tests below always run.
const BROKER_ENV_OK = brokerEnvAvailable();
let ApprovalBroker, loadAllowlist, MockWAL, acquireLockSync, releaseLockSync, verifyDispatchAuditStore;
if (BROKER_ENV_OK) {
  ({ ApprovalBroker, loadAllowlist } = await import('../../approval-broker/src/broker.js'));
  ({ MockWAL } = await import('../../approval-broker/src/wal.js'));
  ({ acquireLockSync, releaseLockSync } = await import('../../approval-broker/src/lock.js'));
  ({ verifyDispatchAuditStore } = await import('../../approval-broker/src/broker-audit-bridge.mjs'));
}
const testBroker = (name, fn) => test(name, async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  return fn(t);
});
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws594-recovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const ALLOWLIST = {
  actions: {
    'dispatch.task': {
      required: ['task_id', 'worker_id', 'machine'],
      params: { task_id: { type: 'string' }, worker_id: { type: 'string' }, machine: { type: 'string' } },
      executionClass: 'opencode_runtime',
    },
  },
};
function brokerPaths(base, label) {
  const dir = path.join(base, label);
  fs.mkdirSync(dir, { recursive: true });
  const allowPath = path.join(dir, 'allowlist.json');
  fs.writeFileSync(allowPath, JSON.stringify(ALLOWLIST));
  return {
    dir,
    allowPath,
    logDir: path.join(dir, 'audit'),
    stateFile: path.join(dir, 'state.json'),
    walFile: path.join(dir, 'wal.jsonl'),
    lockFile: path.join(dir, 'broker.lock'),
  };
}
async function makeBroker(paths, now = () => 1_000_000) {
  return ApprovalBroker.create({
    allowlist: await loadAllowlist(paths.allowPath),
    logDir: paths.logDir,
    stateFile: paths.stateFile,
    walFile: paths.walFile,
    lockFile: paths.lockFile,
    ttlMs: 60_000,
    now,
  });
}
const validRequest = (over = {}) => ({
  requestId: 'req-ws594-1',
  actionId: 'dispatch.task',
  params: { task_id: 'INT-1', worker_id: 'macbox-coordinator', machine: 'MACBOX' },
  reason: 'ws594 recovery probe',
  sessionId: 's1', workspaceId: 'w1', requesterId: 'macbox-coordinator', policyVersion: 'v1',
  ...over,
});
function snapshotHashes(paths) {
  return {
    state: shaFile(paths.stateFile),
    wal: shaFile(paths.walFile),
    dispatchAudit: shaFile(path.join(paths.logDir, 'dispatch-audit/dispatch-audit.jsonl')),
    checkpoint: shaFile(path.join(paths.logDir, 'dispatch-audit/dispatch-audit.checkpoint.json')),
  };
}
function dailyAuditName(logDir) {
  // Broker writes audit-<YYYY-MM-DD>.jsonl for the current day; discover the
  // actual name instead of hardcoding one calendar date (WS600 fix: the
  // former 'audit-2026-12-10.jsonl' literal failed on every later date).
  const name = fs.readdirSync(logDir).find((n) => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n));
  assert.ok(name, 'daily audit file present in logDir');
  return name;
}
function backupBroker(paths, backupDir) {
  fs.mkdirSync(backupDir, { recursive: true });
  fs.copyFileSync(paths.stateFile, path.join(backupDir, 'state.json'));
  fs.copyFileSync(paths.walFile, path.join(backupDir, 'wal.jsonl'));
  fs.cpSync(path.join(paths.logDir, 'dispatch-audit'), path.join(backupDir, 'dispatch-audit'), { recursive: true });
  const auditName = dailyAuditName(paths.logDir);
  fs.cpSync(path.join(paths.logDir, auditName), path.join(backupDir, auditName));
  return auditName;
}
function restoreBroker(backupDir, destPaths, auditName) {
  fs.mkdirSync(path.dirname(destPaths.stateFile), { recursive: true });
  fs.copyFileSync(path.join(backupDir, 'state.json'), destPaths.stateFile);
  fs.copyFileSync(path.join(backupDir, 'wal.jsonl'), destPaths.walFile);
  fs.cpSync(path.join(backupDir, 'dispatch-audit'), path.join(destPaths.logDir, 'dispatch-audit'), { recursive: true });
  fs.cpSync(path.join(backupDir, auditName), path.join(destPaths.logDir, auditName));
}

testBroker('WS594 backup -> restore recovers broker state, WAL and dispatch audit byte-identically', async (t) => {
  const base = tmpRoot(t);
  const src = brokerPaths(base, 'src');
  const broker = await makeBroker(src);
  const res = await broker.authorizeDispatch(validRequest());
  assert.equal(res.decision, 'DENY');
  assert.equal(res.status, 'PENDING_OWNER_APPROVAL');
  const before = snapshotHashes(src);

  const backupDir = path.join(base, 'backup');
  const auditName = backupBroker(src, backupDir);
  assert.equal(shaFile(path.join(backupDir, 'state.json')), before.state);
  assert.equal(shaFile(path.join(backupDir, 'wal.jsonl')), before.wal);
  assert.equal(shaFile(path.join(backupDir, 'dispatch-audit/dispatch-audit.jsonl')), before.dispatchAudit);

  const dst = brokerPaths(base, 'restored');
  fs.writeFileSync(dst.allowPath, JSON.stringify(ALLOWLIST));
  restoreBroker(backupDir, dst, auditName);
  assert.deepEqual(snapshotHashes(dst), before);

  const recovered = await makeBroker(dst);
  const record = recovered.getRequest('req-ws594-1');
  assert.ok(record, 'restored broker loads the pending request');
  assert.equal(record.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(record.fingerprint, res.fingerprint);

  const wal = await new MockWAL(dst.walFile).load();
  assert.equal(wal.ok, true);
  assert.deepEqual(wal.entries.map(e => e.kind), ['BEGIN', 'ABORT']);

  const auditCheck = verifyDispatchAuditStore(path.join(dst.logDir, 'dispatch-audit'));
  assert.equal(auditCheck.ok, true);
  assert.equal(auditCheck.status, 'OK');

  // Recovered broker still only DENYs; nothing became authorized by restore.
  const again = await recovered.authorizeDispatch(validRequest({ requestId: 'req-ws594-2' }));
  assert.equal(again.decision, 'DENY');
  assert.equal(isAuthorized(again), false);
});

testBroker('WS594 corrupt state fails closed at load; missing state starts empty but still DENY', async (t) => {
  const base = tmpRoot(t);
  const corrupt = brokerPaths(base, 'corrupt');
  fs.writeFileSync(corrupt.stateFile, '{corrupt-json');
  await assert.rejects(() => makeBroker(corrupt));

  const fresh = brokerPaths(base, 'fresh');
  const broker = await makeBroker(fresh);
  assert.equal(broker.getRequest('req-ws594-1'), null);
  const res = await broker.authorizeDispatch(validRequest());
  assert.equal(res.decision, 'DENY');
  assert.equal(isAuthorized(res), false);
});

testBroker('WS594 corrupt WAL and tampered dispatch audit are detected fail-closed', async (t) => {
  const base = tmpRoot(t);
  const src = brokerPaths(base, 'src');
  const broker = await makeBroker(src);
  await broker.authorizeDispatch(validRequest());

  // Corrupt WAL tail: load() reports the exact failure.
  fs.appendFileSync(src.walFile, 'not-json\n');
  const walBad = await new MockWAL(src.walFile).load();
  assert.equal(walBad.ok, false);
  assert.equal(walBad.error, 'WAL_INVALID_JSON');

  // Tamper a checksum in a fresh copy of the WAL: checksum mismatch detected.
  const src2 = brokerPaths(base, 'src2');
  const broker2 = await makeBroker(src2);
  await broker2.authorizeDispatch(validRequest({ requestId: 'req-ws594-wal' }));
  const walText = fs.readFileSync(src2.walFile, 'utf8');
  const tampered = walText.replace('"BEGIN"', '"BEGIX"');
  assert.notEqual(tampered, walText);
  fs.writeFileSync(src2.walFile, tampered);
  const walTampered = await new MockWAL(src2.walFile).load();
  assert.equal(walTampered.ok, false);
  assert.equal(walTampered.error, 'WAL_CHECKSUM_MISMATCH');

  // Tamper dispatch audit content: hash-chain verification blocks.
  const auditPath = path.join(src.logDir, 'dispatch-audit/dispatch-audit.jsonl');
  const auditText = fs.readFileSync(auditPath, 'utf8');
  fs.writeFileSync(auditPath, auditText.replace('PENDING_OWNER_APPROVAL', 'PENDING_OWNER_APPROVAX'));
  const auditCheck = verifyDispatchAuditStore(path.join(src.logDir, 'dispatch-audit'));
  assert.equal(auditCheck.ok, false);
  assert.equal(auditCheck.status, 'BLOCKED');

  // And a broker pointed at the tampered audit still only DENYs.
  const res = await broker.authorizeDispatch(validRequest({ requestId: 'req-ws594-after-tamper' }));
  assert.equal(res.decision, 'DENY');
  assert.equal(isAuthorized(res), false);
});

testBroker('WS594 lock is single-writer: second acquire times out, release frees it', (t) => {
  const base = tmpRoot(t);
  const lockFile = path.join(base, 'broker.lock');
  const token = acquireLockSync(lockFile, { timeoutMs: 1000, staleMs: 60_000 });
  assert.equal(typeof token, 'string');
  assert.throws(
    () => acquireLockSync(lockFile, { timeoutMs: 60, staleMs: 60_000 }),
    /LOCK_TIMEOUT/,
  );
  releaseLockSync(lockFile, token);
  assert.equal(fs.existsSync(lockFile), false);
  const token2 = acquireLockSync(lockFile, { timeoutMs: 1000, staleMs: 60_000 });
  releaseLockSync(lockFile, token2);
  assert.equal(fs.existsSync(lockFile), false);
});

test('WS594 tier runtime files use no post-Node-18 APIs (static compat audit)', () => {
  const runtimeFiles = HANDOFF_TIERS.mvp.filter(p => p.endsWith('.mjs') || p.endsWith('.js'));
  const banned = [
    /import\.meta\.dirname/,
    /Object\.groupBy/,
    /Promise\.withResolvers/,
    /Array\.fromAsync/,
    /\.toReversed\(/,
    /\.toSorted\(/,
    /\.findLast\(/,
  ];
  for (const rel of runtimeFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    for (const pattern of banned) assert.doesNotMatch(src, pattern, `${rel} matches ${pattern}`);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=22');
  const major = Number(String(process.versions.node || '').split('.')[0]);
  assert.ok(Number.isInteger(major) && major >= 18, `runtime node ${process.version} (Node 18 itself: NOT_TESTED, no binary present)`);
});

test('WS594 smoke and test:mvp wiring remain intact after recovery tooling', (t) => {
  tmpRoot(t);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws594-offline-recovery-compat\.test\.mjs/);
  const smoke = spawnSync(process.execPath, [path.join(ROOT, 'm0.5/project-control/local-mvp-smoke.mjs')], {
    cwd: ROOT, encoding: 'utf8', timeout: 180000,
  });
  assert.equal(smoke.status, 0, smoke.stderr || smoke.stdout);
  assert.match(smoke.stdout, /LOCAL_MVP_SMOKE: PASS/);
});
