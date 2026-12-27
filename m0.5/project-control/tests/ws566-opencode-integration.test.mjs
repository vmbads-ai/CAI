import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { runCaiRunner } from '../cai-runner.mjs';

// WS566 (CAI-GRANT-P2-WS566-OPENCODE-INTEGRATION): local fixture integration
// OpenCode adapter -> explicit plan/task -> supervisor/coordinator ->
// controlled/model executor -> result/evidence -> completion. The fake
// OpenCode executable is a local script; no provider/model is called.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ALLOW = async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' });
const shaOf = (s) => crypto.createHash('sha256').update(s).digest('hex');
const shaFile = (p) => shaOf(fs.readFileSync(p));
const SANDBOX_WRITABLE = '/tmp/cai-mvp-sandbox-test';

function fixtureDir() {
  return fs.mkdtempSync(path.join(ROOT, '.ws566-fixture-'));
}
function writeFakeOpenCode(dir) {
  const fake = path.join(dir, 'fake-opencode.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const mode = process.env.WS566_MODE || 'completed';
const evidencePath = process.env.WS566_EVIDENCE_PATH;
const callsPath = process.env.WS566_CALLS_PATH;
try { fs.appendFileSync(callsPath, 'x'); } catch {}
if (mode === 'timeout') {
  await new Promise((resolve) => setTimeout(resolve, 5000));
}
let text = '';
if (mode === 'completed' || mode === 'secret') {
  fs.writeFileSync(evidencePath, 'ws566-evidence');
  text = 'STATUS: COMPLETED\\nEVIDENCE: ' + evidencePath;
  if (mode === 'secret') text += '\\napi_key=sk-1234567890SECRET';
} else if (mode === 'blocked') {
  text = 'STATUS: BLOCKED\\nEVIDENCE: none';
} else if (mode === 'unknown') {
  text = 'STATUS: UNKNOWN\\nEVIDENCE: none';
} else if (mode === 'failed') {
  text = 'STATUS: FAILED\\nEVIDENCE: none';
} else if (mode === 'noevidence') {
  text = 'STATUS: COMPLETED';
}
console.log(JSON.stringify({ type: 'text', sessionID: 'ws566-session', part: { text } }));
console.log(JSON.stringify({ type: 'step_finish', sessionID: 'ws566-session', part: { reason: 'stop' } }));
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}
function mkLedger(dir) {
  const p = path.join(dir, 'TASK-LEDGER.json');
  const now = new Date().toISOString();
  const task = {
    task_id: 'T1', description: 't', work_package: 'WP', priority: 'P1',
    estimated_duration_min: 5, estimated_duration_max: 10, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
    task_class: 'LIGHT', lease_id: null, lease_expires_at: null, heartbeat_at: null,
    attempt_count: 0, checkpoint: null, acceptance_criteria: 'a', outputs: [], evidence: [], tests: [],
    created_at: now, updated_at: now, completed_at: null, state: 'READY', legacy_state: 'READY', history: [],
  };
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now, tasks: [task] }, null, 2));
  return p;
}
function readTask(p) { return JSON.parse(fs.readFileSync(p, 'utf8')).tasks.find(x => x.task_id === 'T1'); }
function uniqueSandboxFile(tag) {
  return path.join(SANDBOX_WRITABLE, `ws566-${tag}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.txt`);
}
function cleanupFiles(files) {
  for (const f of files) { try { fs.unlinkSync(f); } catch {} }
}

async function runFakeCoordinator(dir, mode, { authorizeDispatch = ALLOW, timeoutMs = 5000 } = {}) {
  const fake = writeFakeOpenCode(dir);
  const evidencePath = uniqueSandboxFile(`evidence-${mode}`);
  const callsPath = uniqueSandboxFile(`calls-${mode}`);
  const ledgerPath = mkLedger(dir);
  const auditDir = path.join(dir, `audit-${mode}`);
  const logPath = path.join(dir, `opencode-${mode}.log.jsonl`);
  const r = await runCoordinatorCycleWithModelAdapter({
    ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
    evidenceRoot: '/tmp',
    opencodeCmd: fake,
    cwd: ROOT,
    env: { WS566_MODE: mode, WS566_EVIDENCE_PATH: evidencePath, WS566_CALLS_PATH: callsPath },
    taskTimeoutMs: timeoutMs,
    transientRetries: 0,
    logPath,
    sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: SANDBOX_WRITABLE },
    intentAuditDir: auditDir,
    authorizeDispatch,
  });
  return { r, task: readTask(ledgerPath), evidencePath, callsPath, auditDir, logPath, ledgerPath };
}

test('WS566 fake OpenCode executable completes through coordinator adapter with verified evidence', async () => {
  const dir = fixtureDir();
  let evidencePath = null;
  let callsPath = null;
  try {
    const out = await runFakeCoordinator(dir, 'completed');
    ({ evidencePath, callsPath } = out);
    assert.equal(fs.readFileSync(callsPath, 'utf8'), 'x');
    assert.equal(out.r.results[0].action, 'DONE');
    assert.equal(out.task.state, 'DONE_VERIFIED');
    assert.equal(out.task.evidence.length, 1);
    assert.equal(out.task.evidence[0].path, evidencePath);
    assert.equal(out.task.evidence[0].sha256, shaFile(evidencePath));
    const audit = fs.readFileSync(path.join(out.auditDir, 'dispatch-intent-audit.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(audit.map(a => a.kind), ['INTENT', 'RESULT']);
    assert.equal(audit[1].status, 'COMPLETED');

    // Restart/second cycle: DONE_VERIFIED task is not eligible again.
    const r2 = await runCoordinatorCycleWithModelAdapter({
      ledgerPath: out.ledgerPath, machine: 'MACBOX', owner: 'macbox-coordinator', ctx: {}, maxTasks: 1,
      evidenceRoot: '/tmp', opencodeCmd: writeFakeOpenCode(dir), cwd: ROOT,
      env: { WS566_MODE: 'completed', WS566_EVIDENCE_PATH: evidencePath, WS566_CALLS_PATH: callsPath },
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: SANDBOX_WRITABLE },
      intentAuditDir: path.join(dir, 'audit-second'),
      authorizeDispatch: async () => { throw new Error('must not authorize a done task'); },
    });
    assert.equal(r2.count, 0);
    assert.equal(fs.readFileSync(callsPath, 'utf8'), 'x');
    assert.equal(readTask(out.ledgerPath).state, 'DONE_VERIFIED');
  } finally {
    cleanupFiles([evidencePath, callsPath]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS566 fake OpenCode blocked/unknown/failed/no-evidence/timeout never create DONE', async () => {
  const expectations = [
    ['blocked', 'BLOCKED', 'BLOCKED'],
    ['unknown', 'UNKNOWN', 'UNKNOWN'],
    ['failed', 'RELEASED', 'READY'],
    ['noevidence', 'UNKNOWN', 'UNKNOWN'],
    ['timeout', 'UNKNOWN', 'UNKNOWN'],
  ];
  for (const [mode, action, state] of expectations) {
    const dir = fixtureDir();
    let evidencePath = null;
    let callsPath = null;
    try {
      const out = await runFakeCoordinator(dir, mode, { timeoutMs: mode === 'timeout' ? 300 : 5000 });
      ({ evidencePath, callsPath } = out);
      assert.equal(out.r.results[0].action, action, mode);
      assert.equal(out.task.state, state, mode);
      assert.notEqual(out.task.state, 'DONE_VERIFIED', mode);
      assert.equal(fs.readFileSync(callsPath, 'utf8').length >= 1, true, mode);
    } finally {
      cleanupFiles([evidencePath, callsPath]);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('WS566 authorization DENY prevents fake OpenCode spawn', async () => {
  const dir = fixtureDir();
  let evidencePath = null;
  let callsPath = null;
  try {
    const out = await runFakeCoordinator(dir, 'completed', { authorizeDispatch: async () => ({ decision: 'DENY', reason: 'NO' }) });
    ({ evidencePath, callsPath } = out);
    assert.equal(out.r.results[0].action, 'DENY');
    assert.equal(out.task.state, 'READY');
    assert.equal(fs.existsSync(callsPath), false);
  } finally {
    cleanupFiles([evidencePath, callsPath]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS566 OpenCode output secret is not leaked into result/task/log', async () => {
  const dir = fixtureDir();
  let evidencePath = null;
  let callsPath = null;
  try {
    const out = await runFakeCoordinator(dir, 'secret');
    ({ evidencePath, callsPath } = out);
    assert.equal(out.task.state, 'DONE_VERIFIED');
    const combined = JSON.stringify({ r: out.r, task: out.task }) + fs.readFileSync(out.logPath, 'utf8');
    assert.equal(combined.includes('sk-1234567890SECRET'), false);
  } finally {
    cleanupFiles([evidencePath, callsPath]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS566 runCaiRunner accepts structured plan and restart does not rerun COMPLETED', async () => {
  const dir = fixtureDir();
  const state = path.join(dir, 'state');
  const planPath = path.join(dir, 'plan.json');
  const evidenceAbs = path.join(dir, 'evidence.txt');
  fs.mkdirSync(path.dirname(evidenceAbs), { recursive: true });
  fs.writeFileSync(evidenceAbs, 'runner-evidence');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'A', title: 'adapter task', deps: [], handler: 'opencode.local', acceptance: 'evidence recorded' }] }, null, 2));
  let calls = 0;
  try {
    const r1 = await runCaiRunner({
      authorizeDispatch: ALLOW, root: ROOT, stateDir: state, planPath, maxCycles: 3, maxItemsPerCycle: 1, intervalMs: 1,
      executor: async (item) => {
        calls++;
        assert.equal(item.id, 'A');
        assert.equal(item.handler, 'opencode.local');
        return { ok: true, version: 'cai-result-v1', evidence: [{ path: path.relative(ROOT, evidenceAbs).split(path.sep).join('/'), sha256: shaOf('runner-evidence') }] };
      },
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.summary.counts.COMPLETED, 1);
    assert.equal(calls, 1);
    const prog = JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8'));
    assert.equal(prog.items.A.status, 'COMPLETED');
    const r2 = await runCaiRunner({
      authorizeDispatch: async () => { throw new Error('must not authorize completed item'); },
      root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1,
      executor: async () => { calls++; return { ok: true }; },
    });
    assert.equal(r2.ok, true);
    assert.equal(calls, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
