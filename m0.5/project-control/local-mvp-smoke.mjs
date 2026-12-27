#!/usr/bin/env node
/**
 * WS571 local MVP smoke test (offline, no provider/model calls).
 *
 * Run from any working directory:
 *   node m0.5/project-control/local-mvp-smoke.mjs
 *   npm run mvp:smoke
 *
 * Exit 0 means the coordinator happy path reached DONE_VERIFIED with real
 * DF-3-verified evidence, DENY did not spawn the fake runtime, and a second
 * cycle did not rerun the completed task. Any failure exits 1 with a short
 * reason. All fixture files are created in a temp workspace and removed.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { runCoordinatorCycleWithModelAdapter } from './coordinator-model-executor.mjs';
import { probeSandboxUsable } from './sandbox-profile.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const WRITABLE = '/tmp/cai-mvp-sandbox-test';
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function writeFake(dir) {
  const fake = path.join(dir, 'fake-opencode.mjs');
  fs.writeFileSync(fake, `#!/usr/bin/env node
import fs from 'node:fs';
const callsPath = process.env.WS571_CALLS_PATH;
const evidencePath = process.env.WS571_EVIDENCE_PATH;
fs.appendFileSync(callsPath, 'x');
fs.writeFileSync(evidencePath, 'ws571-smoke-evidence');
const text = 'STATUS: COMPLETED\\nEVIDENCE: ' + evidencePath;
console.log(JSON.stringify({ type: 'text', sessionID: 'ws571-session', part: { text } }));
console.log(JSON.stringify({ type: 'step_finish', sessionID: 'ws571-session', part: { reason: 'stop' } }));
`);
  fs.chmodSync(fake, 0o755);
  return fake;
}

function mkLedger(dir, taskId) {
  const p = path.join(dir, `ledger-${taskId}.json`);
  const now = new Date().toISOString();
  const task = {
    task_id: taskId, description: 'smoke', work_package: 'WP', priority: 'P1',
    estimated_duration_min: 5, estimated_duration_max: 10, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
    task_class: 'LIGHT', lease_id: null, lease_expires_at: null, heartbeat_at: null,
    attempt_count: 0, checkpoint: null, acceptance_criteria: 'evidence recorded', outputs: [], evidence: [], tests: [],
    created_at: now, updated_at: now, completed_at: null, state: 'READY', legacy_state: 'READY', history: [],
  };
  fs.writeFileSync(p, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now, tasks: [task] }, null, 2));
  return p;
}
const readTask = (p, id) => JSON.parse(fs.readFileSync(p, 'utf8')).tasks.find(x => x.task_id === id);

async function main() {
  const dir = fs.mkdtempSync(path.join(ROOT, '.ws571-smoke-'));
  const evidencePath = path.join(WRITABLE, `ws571-evidence-${process.pid}-${Date.now()}.txt`);
  const callsPath = path.join(WRITABLE, `ws571-calls-${process.pid}-${Date.now()}.txt`);
  try {
    fs.mkdirSync(WRITABLE, { recursive: true });
    // WS961 P1: kiem sandbox dung duoc that truoc, loi thi bao nguyen
    // nhan goc (root/container thieu quyen namespace...) thay vi assert
    // chung chung o buoc sau.
    const probe = probeSandboxUsable({ sourceDir: ROOT, writableDir: WRITABLE });
    if (!probe.ok) {
      throw new Error(`sandbox chưa dùng được trên máy này (${probe.reason}): ${probe.detail} `
        + 'Thường gặp khi chạy bằng root hoặc trong container thiếu quyền tạo vùng cách ly; '
        + 'bạn chạy lại bằng người dùng thường, hoặc cấp quyền tạo namespace cho container rồi thử lại.');
    }
    const fake = writeFake(dir);
    const baseArgs = {
      machine: 'MACBOX',
      owner: 'macbox-coordinator',
      ctx: {},
      maxTasks: 1,
      evidenceRoot: '/tmp',
      opencodeCmd: fake,
      cwd: ROOT,
      env: { WS571_EVIDENCE_PATH: evidencePath, WS571_CALLS_PATH: callsPath },
      sandbox: { enabled: true, required: true, sourceDir: ROOT, writableDir: WRITABLE },
      taskTimeoutMs: 10000,
      transientRetries: 0,
    };

    // 1) DENY must not spawn the fake runtime.
    const denyLedger = mkLedger(dir, 'DENY1');
    const deny = await runCoordinatorCycleWithModelAdapter({
      ...baseArgs,
      ledgerPath: denyLedger,
      intentAuditDir: path.join(dir, 'audit-deny'),
      authorizeDispatch: async () => ({ decision: 'DENY', reason: 'SMOKE_DENY' }),
    });
    assert(fs.existsSync(callsPath) === false, 'DENY spawned the fake runtime');
    assert.equal(deny.results[0].action, 'DENY');
    assert.notEqual(readTask(denyLedger, 'DENY1').state, 'DONE_VERIFIED');
    console.log('PASS deny-blocks-spawn');

    // 2) Happy path: ALLOW -> fake spawn -> enriched evidence -> DF-3 -> DONE_VERIFIED.
    const ledger = mkLedger(dir, 'T1');
    const r1 = await runCoordinatorCycleWithModelAdapter({
      ...baseArgs,
      ledgerPath: ledger,
      intentAuditDir: path.join(dir, 'audit-happy'),
      authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'SMOKE_ALLOW' }),
    });
    assert.equal(r1.results[0].action, 'DONE',
      `việc mẫu trong sandbox chưa xong, kết quả gốc: ${JSON.stringify(r1.results[0]).slice(0, 600)}`);
    assert.equal(fs.readFileSync(callsPath, 'utf8'), 'x');
    const done = readTask(ledger, 'T1');
    assert.equal(done.state, 'DONE_VERIFIED');
    assert.equal(done.evidence.length, 1);
    assert.equal(done.evidence[0].path, evidencePath);
    assert.equal(done.evidence[0].sha256, shaFile(evidencePath));
    const audit = fs.readFileSync(path.join(dir, 'audit-happy', 'dispatch-intent-audit.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(audit.map(a => a.kind), ['INTENT', 'RESULT']);
    assert.equal(audit[1].status, 'COMPLETED');
    console.log('PASS happy-path-done-verified');

    // 3) Restart: completed task is not eligible/rerun.
    const r2 = await runCoordinatorCycleWithModelAdapter({
      ...baseArgs,
      ledgerPath: ledger,
      intentAuditDir: path.join(dir, 'audit-restart'),
      authorizeDispatch: async () => { throw new Error('must not authorize completed task'); },
    });
    assert.equal(r2.count, 0);
    assert.equal(fs.readFileSync(callsPath, 'utf8'), 'x');
    assert.equal(readTask(ledger, 'T1').state, 'DONE_VERIFIED');
    console.log('PASS restart-no-rerun');

    console.log('LOCAL_MVP_SMOKE: PASS');
    return 0;
  } finally {
    try { fs.unlinkSync(evidencePath); } catch {}
    try { fs.unlinkSync(callsPath); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log([
      'Usage: node m0.5/project-control/local-mvp-smoke.mjs [--help]',
      '  Offline local MVP smoke fixture (no provider/model calls).',
      '  Exit 0 = PASS, exit 1 = FAIL with a short reason.',
      '  Equivalent npm command from repo root: npm run mvp:smoke',
    ].join('\n'));
  } else {
    const major = Number(String(process.versions.node || '').split('.')[0]);
    if (!Number.isInteger(major) || major < 18) {
      console.error(`LOCAL_MVP_SMOKE: FAIL Node >=18 required (found ${process.version})`);
      process.exitCode = 1;
    } else {
      main().then(
        (code) => { process.exitCode = code; },
        (error) => {
          console.error(`LOCAL_MVP_SMOKE: FAIL ${String(error?.message || error)}`);
          process.exitCode = 1;
        },
      );
    }
  }
}
