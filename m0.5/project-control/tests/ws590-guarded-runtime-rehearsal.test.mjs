import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { submitLocalTaskFile } from '../local-task-submit.mjs';
import { runCoordinatorCycleWithModelAdapter, createCoordinatorModelExecutor } from '../coordinator-model-executor.mjs';
import { TaskBoard } from '../task-board.mjs';

// WS590 (CAI-GRANT-P2-WS590-GUARDED-RUNTIME-REHEARSAL): the full offline
// path MVP submit -> existing coordinator -> authorization gate -> guarded
// runtime (sandbox + intent audit) -> fake OpenCode executable -> adapter
// -> DF-3 -> DONE_VERIFIED, plus the refusal cases. The fake executable is
// a local fixture script; no real OpenCode/provider is ever spawned, and
// the ALLOW authorizer exists only inside this test.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const WRITABLE = '/tmp/cai-mvp-sandbox-test';
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ALLOW_STUB = async () => ({ decision: 'ALLOW', reason: 'WS590_TEST_STUB_ONLY' });

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws590-rehearse-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function fixtureDir(t) {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws590-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function writeFake(dir) {
  const fake = path.join(dir, 'fake-opencode.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const mode = process.env.WS590_MODE || 'success';
const callsPath = process.env.WS590_CALLS_PATH;
const evidencePath = process.env.WS590_EVIDENCE_PATH;
fs.appendFileSync(callsPath, 'x');
let text;
if (mode === 'unknown') {
  text = 'STATUS: UNKNOWN\\nEVIDENCE: ' + evidencePath;
} else if (mode === 'noevidence') {
  text = 'STATUS: COMPLETED';
} else {
  fs.writeFileSync(evidencePath, 'ws590-rehearsal-evidence');
  text = 'STATUS: COMPLETED\\nEVIDENCE: ' + evidencePath;
}
console.log(JSON.stringify({ type: 'text', sessionID: 'ws590-session', part: { text } }));
console.log(JSON.stringify({ type: 'step_finish', sessionID: 'ws590-session', part: { reason: 'stop' } }));
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}
function artifacts(base, label) {
  const stamp = `${process.pid}-${Date.now()}-${label}`;
  const evidencePath = path.join(WRITABLE, `ws590-evidence-${stamp}.txt`);
  const callsPath = path.join(WRITABLE, `ws590-calls-${stamp}.txt`);
  fs.mkdirSync(WRITABLE, { recursive: true });
  return { evidencePath, callsPath };
}
function cleanupArtifacts(a) {
  try { fs.unlinkSync(a.evidencePath); } catch {}
  try { fs.unlinkSync(a.callsPath); } catch {}
}
function submitViaCli(t, base, taskId = 'REHEARSE-1') {
  const taskFile = path.join(base, `${taskId}.json`);
  fs.writeFileSync(taskFile, JSON.stringify({
    task_id: taskId,
    description: 'guarded runtime rehearsal task',
    work_package: 'LOCAL-MVP',
    priority: 'P2',
    task_class: 'LIGHT',
    assigned_to: 'AUTO',
    dependencies: [],
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    acceptance_criteria: 'evidence artifact verified by DF-3',
  }, null, 2));
  const ws = path.join(base, `ws-${taskId}`);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'm0.5/project-control/local-task-submit.mjs'), '--task', taskFile, '--workspace', ws, '--json'], {
    cwd: ROOT, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const sub = JSON.parse(r.stdout);
  return { ws, ledgerPath: sub.ledger_path, taskFile };
}
function submitViaApi(base, taskId) {
  const taskFile = path.join(base, `${taskId}.json`);
  fs.writeFileSync(taskFile, JSON.stringify({
    task_id: taskId,
    description: 'guarded runtime rehearsal task',
    work_package: 'LOCAL-MVP',
    priority: 'P2',
    task_class: 'LIGHT',
    assigned_to: 'AUTO',
    dependencies: [],
    required_capabilities: [],
    required_tools: [],
    required_model_capabilities: [],
    resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
    estimated_duration_min: 5,
    estimated_duration_max: 30,
    acceptance_criteria: 'evidence artifact verified by DF-3',
  }, null, 2));
  const ws = path.join(base, `ws-${taskId}`);
  const sub = submitLocalTaskFile({ taskPath: taskFile, workspacePath: ws });
  assert.equal(sub.ok, true, JSON.stringify(sub.error || {}));
  return { ws, ledgerPath: sub.submission.ledger_path };
}
function baseCycleArgs(ledgerPath, extra = {}) {
  return {
    ledgerPath,
    machine: 'MACBOX',
    owner: 'macbox-coordinator',
    ctx: {},
    maxTasks: 1,
    evidenceRoot: WRITABLE,
    cwd: ROOT,
    sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: WRITABLE },
    taskTimeoutMs: 10000,
    transientRetries: 0,
    ...extra,
  };
}
const loadRow = (ledgerPath, id) => new TaskBoard(ledgerPath).load().tasks.find(x => x.task_id === id);

test('WS590 success: submit -> guarded sandbox fake -> adapter -> DF-3 -> DONE_VERIFIED with audit trail', async (t) => {
  const base = tmpRoot(t);
  const fix = fixtureDir(t);
  const fake = writeFake(fix);
  const art = artifacts(base, 'success');
  t.after(() => cleanupArtifacts(art));
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
  const { ws, ledgerPath } = submitViaCli(t, base, 'REHEARSE-1');
  const intentAuditDir = path.join(base, 'intent-audit');

  const cycle = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
    opencodeCmd: fake,
    intentAuditDir,
    env: { WS590_MODE: 'success', WS590_CALLS_PATH: art.callsPath, WS590_EVIDENCE_PATH: art.evidencePath },
    authorizeDispatch: ALLOW_STUB,
  }));
  assert.equal(cycle.results[0].action, 'DONE', JSON.stringify(cycle.results));
  assert.equal(fs.readFileSync(art.callsPath, 'utf8'), 'x');

  const row = loadRow(ledgerPath, 'REHEARSE-1');
  assert.equal(row.state, 'DONE_VERIFIED');
  assert.equal(row.owner, null);
  assert.equal(row.lease_id, null);
  assert.equal(row.evidence.length, 1);
  assert.equal(row.evidence[0].path, art.evidencePath);
  assert.equal(row.evidence[0].sha256, shaOf('ws590-rehearsal-evidence'));
  assert.equal(row.evidence[0].sha256, shaFile(art.evidencePath));
  assert.deepEqual(row.history.map(h => h.event), ['SUBMITTED', 'CLAIMED', 'STARTED', 'DONE_VERIFIED']);

  // Intent + result audit on the same board run.
  const auditLines = fs.readFileSync(path.join(intentAuditDir, 'dispatch-intent-audit.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(auditLines.map(x => x.kind), ['INTENT', 'RESULT']);
  assert.equal(auditLines[0].task_id, 'REHEARSE-1');
  assert.equal(auditLines[1].status, 'COMPLETED');

  // Checkpoint beside the single ledger; board lock released afterwards.
  assert.equal(fs.existsSync(`${ledgerPath}.checkpoint.json`), true);
  assert.equal(fs.existsSync(`${ledgerPath}.lock`), false);

  // Board-view reads the same final state.
  const { readIsolatedBoard } = await import('../local-task-board-view.mjs');
  const view = readIsolatedBoard({ workspacePath: ws, taskId: 'REHEARSE-1' });
  assert.equal(view.ok, true, JSON.stringify(view.error || {}));
  assert.equal(view.view.task.state, 'DONE_VERIFIED');

  // Already done: a second cycle is a no-op and never re-spawns the fake.
  const again = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
    opencodeCmd: fake,
    intentAuditDir,
    env: { WS590_MODE: 'success', WS590_CALLS_PATH: art.callsPath, WS590_EVIDENCE_PATH: art.evidencePath },
    authorizeDispatch: async () => { throw new Error('must not authorize completed task'); },
  }));
  assert.equal(again.count, 0);
  assert.equal(fs.readFileSync(art.callsPath, 'utf8'), 'x');
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS590 DENY and PENDING_AUTH never spawn the fake executable', async (t) => {
  for (const decision of ['DENY', 'PENDING_AUTH']) {
    const base = tmpRoot(t);
    const fix = fixtureDir(t);
    const fake = writeFake(fix);
    const art = artifacts(base, decision.toLowerCase());
    t.after(() => cleanupArtifacts(art));
    const { ledgerPath } = submitViaApi(base, `REH-${decision}`);
    const cycle = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
      opencodeCmd: fake,
      intentAuditDir: path.join(base, 'audit'),
      env: { WS590_MODE: 'success', WS590_CALLS_PATH: art.callsPath, WS590_EVIDENCE_PATH: art.evidencePath },
      authorizeDispatch: async () => ({ decision, reason: 'WS590_TEST' }),
    }));
    assert.equal(cycle.results[0].action, 'DENY', decision);
    assert.equal(fs.existsSync(art.callsPath), false, decision);
    const row = loadRow(ledgerPath, `REH-${decision}`);
    assert.equal(row.state, 'READY', decision);
    assert.equal(row.owner, null, decision);
  }
});

test('WS590 UNKNOWN model result and missing evidence never become DONE', async (t) => {
  for (const mode of ['unknown', 'noevidence']) {
    const base = tmpRoot(t);
    const fix = fixtureDir(t);
    const fake = writeFake(fix);
    const art = artifacts(base, mode);
    t.after(() => cleanupArtifacts(art));
    const taskId = `REH-${mode.toUpperCase()}`;
    const { ledgerPath } = submitViaApi(base, taskId);
    const cycle = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
      opencodeCmd: fake,
      intentAuditDir: path.join(base, 'audit'),
      env: { WS590_MODE: mode, WS590_CALLS_PATH: art.callsPath, WS590_EVIDENCE_PATH: art.evidencePath },
      authorizeDispatch: ALLOW_STUB,
    }));
    assert.notEqual(cycle.results[0].action, 'DONE', mode);
    assert.equal(fs.readFileSync(art.callsPath, 'utf8'), 'x', `${mode}: fake ran once inside sandbox`);
    const row = loadRow(ledgerPath, taskId);
    assert.notEqual(row.state, 'DONE_VERIFIED', mode);
    assert.equal(row.state, 'UNKNOWN', mode);
  }
});

test('WS590 missing sandbox is refused by the composition guard before any spawn', async (t) => {
  const base = tmpRoot(t);
  const fix = fixtureDir(t);
  const fake = writeFake(fix);
  const art = artifacts(base, 'nosandbox');
  t.after(() => cleanupArtifacts(art));
  const { ledgerPath } = submitViaApi(base, 'REH-NOSBX');

  // No sandbox + no intent audit: composition throws before any cycle.
  assert.throws(
    () => createCoordinatorModelExecutor({ opencodeCmd: fake }),
    /RUNTIME_GUARD_REQUIRED/,
  );

  // Sandbox required but not enabled, with an injected counting runtime:
  // the guarded runtime refuses before invoking it.
  let runtimeCalls = 0;
  const cycle = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
    runtimeExecutor: async () => { runtimeCalls++; return { ok: true, evidence: [], outputs: [] }; },
    sandbox: { enabled: false, required: true, sourceDir: ROOT, writableDir: WRITABLE },
    intentAuditDir: path.join(base, 'audit'),
    authorizeDispatch: ALLOW_STUB,
  }));
  assert.equal(runtimeCalls, 0);
  assert.notEqual(cycle.results[0].action, 'DONE');
  assert.equal(fs.existsSync(art.callsPath), false);
  assert.notEqual(loadRow(ledgerPath, 'REH-NOSBX').state, 'DONE_VERIFIED');
});

test('WS590 wrong-hash and out-of-root evidence are rejected by DF-3 (injected runtime)', async (t) => {
  const base = tmpRoot(t);
  const evDir = path.join(base, 'evidence-root');
  fs.mkdirSync(evDir, { recursive: true });
  const goodPath = path.join(evDir, 'good.txt');
  fs.writeFileSync(goodPath, 'real-evidence-bytes');
  const goodSha = shaFile(goodPath);
  const outsidePath = path.join(base, 'outside.txt');
  fs.writeFileSync(outsidePath, 'outside-evidence');
  const outsideSha = shaFile(outsidePath);

  const cases = [
    ['WRONGHASH', [{ path: goodPath, sha256: '0'.repeat(64) }]],
    ['ESCAPE', [{ path: outsidePath, sha256: outsideSha }]],
  ];
  for (const [label, evidence] of cases) {
    const taskId = `REH-${label}`;
    const { ledgerPath } = submitViaApi(base, taskId);
    const cycle = await runCoordinatorCycleWithModelAdapter({
      ...baseCycleArgs(ledgerPath, {
        evidenceRoot: evDir,
        runtimeExecutor: async () => ({ ok: true, version: 'cai-result-v1', evidence, outputs: [] }),
        intentAuditDir: path.join(base, `audit-${label}`),
        authorizeDispatch: ALLOW_STUB,
      }),
    });
    assert.notEqual(cycle.results[0].action, 'DONE', label);
    const row = loadRow(ledgerPath, taskId);
    assert.notEqual(row.state, 'DONE_VERIFIED', label);
    assert.ok(row.history.some(h => h.event === 'UNKNOWN'), label);
  }
  // Sanity: the same evidence with the correct hash and inside root passes.
  const { ledgerPath } = submitViaApi(base, 'REH-GOODHASH');
  const okCycle = await runCoordinatorCycleWithModelAdapter({
    ...baseCycleArgs(ledgerPath, {
      evidenceRoot: evDir,
      runtimeExecutor: async () => ({ ok: true, version: 'cai-result-v1', evidence: [{ path: goodPath, sha256: goodSha }], outputs: [] }),
      intentAuditDir: path.join(base, 'audit-good'),
      authorizeDispatch: ALLOW_STUB,
    }),
  });
  assert.equal(okCycle.results[0].action, 'DONE');
});

test('WS590 broken intent audit refuses the side effect instead of bypassing the guard', async (t) => {
  const base = tmpRoot(t);
  const fix = fixtureDir(t);
  const fake = writeFake(fix);
  const art = artifacts(base, 'badaudit');
  t.after(() => cleanupArtifacts(art));
  const { ledgerPath } = submitViaApi(base, 'REH-BADAUDIT');
  const auditFile = path.join(base, 'audit-is-a-file');
  fs.writeFileSync(auditFile, 'not a directory');

  const cycle = await runCoordinatorCycleWithModelAdapter(baseCycleArgs(ledgerPath, {
    opencodeCmd: fake,
    intentAuditDir: auditFile,
    env: { WS590_MODE: 'success', WS590_CALLS_PATH: art.callsPath, WS590_EVIDENCE_PATH: art.evidencePath },
    authorizeDispatch: ALLOW_STUB,
  }));
  assert.notEqual(cycle.results[0].action, 'DONE');
  assert.equal(fs.existsSync(art.callsPath), false);
  const row = loadRow(ledgerPath, 'REH-BADAUDIT');
  assert.notEqual(row.state, 'DONE_VERIFIED');
  assert.ok(row.history.some(h => h.event === 'UNKNOWN' || h.event === 'DISPATCH_DENIED_AUTH' || h.event === 'RELEASED'));
});
