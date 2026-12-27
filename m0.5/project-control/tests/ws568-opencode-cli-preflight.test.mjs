import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  APPROVED_SYSTEM_EXECUTABLES,
  APPROVED_WRITABLE_DIR,
  buildBwrapArgs,
  runSandboxedCommand,
} from '../sandbox-profile.mjs';
import { runCoordinatorCycleWithModelAdapter } from '../coordinator-model-executor.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

// WS568 (CAI-GRANT-P2-WS568-OPENCODE-CLI-PREFLIGHT): real OpenCode binary is
// exercised only with --version/--help inside the repo-scoped WS567 sandbox.
// No provider/model request, no AI session/task, no live dispatch.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OPENCODE = '/usr/bin/opencode';

// WS607 minimal-CI handling: tests that exercise the REAL OpenCode binary
// are environment-bound. Where the binary is absent (e.g. GitHub-hosted CI
// runners) they SKIP transparently — never fake-pass, never deleted — and
// remain fully runnable where OpenCode is installed (`npm run test:opencode-env`).
const OPENCODE_AVAILABLE = (() => {
  try { fs.accessSync(OPENCODE, fs.constants.X_OK); return true; } catch { return false; }
})();
const OPENCODE_SKIP_REASON = 'WS568_SKIP_REAL_OPENCODE: /usr/bin/opencode not present on this host (hosted CI); run `npm run test:opencode-env` where OpenCode is installed';

function shaFile(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function writableNames() {
  // Other test files run in parallel and share the approved writable dir;
  // only this file's ws568-* artifacts are relevant to the assertion.
  return fs.readdirSync(APPROVED_WRITABLE_DIR).filter(name => name.startsWith('ws568-')).sort();
}
function runReal(args, timeoutMs = 15000) {
  return runSandboxedCommand({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: args,
    timeoutMs,
    env: {
      PATH: process.env.PATH || '/usr/bin:/bin',
      HOME: '/tmp',
      XDG_DATA_HOME: '/tmp/xdg-data',
      XDG_CACHE_HOME: '/tmp/xdg-cache',
      XDG_CONFIG_HOME: '/tmp/xdg-config',
      XDG_STATE_HOME: '/tmp/xdg-state',
    },
  });
}

test('WS568 real OpenCode binary exists, is allowlisted and has a stable hash', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip(OPENCODE_SKIP_REASON); return; }
  assert.ok(APPROVED_SYSTEM_EXECUTABLES.includes(OPENCODE));
  assert.equal(fs.statSync(OPENCODE).isFile(), true);
  fs.accessSync(OPENCODE, fs.constants.X_OK);
  assert.match(shaFile(OPENCODE), /^[a-f0-9]{64}$/);
});

test('WS568 opencode --version runs in repo-scoped sandbox without network', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip(OPENCODE_SKIP_REASON); return; }
  const built = buildBwrapArgs({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: ['--version'],
  });
  assert.equal(built.ok, true);
  assert.ok(built.args.includes('--unshare-net'));
  const before = writableNames();
  const started = Date.now();
  const r = runReal(['--version']);
  const elapsed = Date.now() - started;
  assert.equal(r.ok, true, r.stderr || JSON.stringify(r));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /opencode/);
  assert.match(r.stdout, /2\./);
  assert.ok(elapsed < 15000);
  assert.deepEqual(writableNames(), before);
});

test('WS568 opencode --help runs in repo-scoped sandbox and writes nothing to writableDir', (t) => {
  if (!OPENCODE_AVAILABLE) { t.skip(OPENCODE_SKIP_REASON); return; }
  const before = writableNames();
  const r = runReal(['--help']);
  assert.equal(r.ok, true, r.stderr || JSON.stringify(r));
  assert.equal(r.status, 0);
  assert.match(r.stdout, /opencode/i);
  assert.match(r.stdout, /Usage|usage|Commands|completions|run/i);
  assert.deepEqual(writableNames(), before);
});

test('WS568 network remains disabled inside sandbox', async () => {
  const r = runSandboxedCommand({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: '/usr/bin/node',
    commandArgs: ['-e', "fetch('http://1.1.1.1', {signal: AbortSignal.timeout(800)}).then(()=>console.log('NET_OK')).catch(()=>console.log('NET_BLOCKED'))"],
    timeoutMs: 5000,
    env: { PATH: '/usr/bin:/bin' },
  });
  assert.match(r.stdout, /NET_BLOCKED/);
  assert.doesNotMatch(r.stdout, /NET_OK/);
});

test('WS568 non-allowlisted command and broad sourceDir remain rejected', () => {
  const badCmd = buildBwrapArgs({
    sourceDir: ROOT,
    writableDir: APPROVED_WRITABLE_DIR,
    command: '/usr/bin/true',
    commandArgs: [],
  });
  assert.equal(badCmd.ok, false);
  assert.equal(badCmd.reason, 'COMMAND_NOT_ALLOWLISTED');

  const broad = buildBwrapArgs({
    sourceDir: '/',
    writableDir: APPROVED_WRITABLE_DIR,
    command: OPENCODE,
    commandArgs: ['--version'],
  });
  assert.equal(broad.ok, false);
  assert.equal(broad.reason, 'SOURCE_DIR_TOO_BROAD');
});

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

test('WS568 adapter composition with mock runtime: DENY blocks spawn, ALLOW completes with verified evidence', async () => {
  for (const mode of ['deny', 'allow']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws568-adapter-'));
    let calls = 0;
    try {
      const r = await runCoordinatorCycleWithModelAdapter({
        ledgerPath: mkLedger(dir),
        machine: 'MACBOX',
        owner: 'macbox-coordinator',
        ctx: {},
        maxTasks: 1,
        runtimeExecutor: async () => { calls++; return { ok: true, evidence: [__ws44Evidence('ws568')] }; },
        authorizeDispatch: async () => mode === 'deny'
          ? { decision: 'DENY', reason: 'TEST_DENY' }
          : { decision: 'ALLOW', reason: 'TEST_ALLOW' },
        intentAuditDir: path.join(dir, 'audit'),
        sandbox: { required: false, enabled: false },
      });
      const task = JSON.parse(fs.readFileSync(path.join(dir, 'TASK-LEDGER.json'), 'utf8')).tasks[0];
      if (mode === 'deny') {
        assert.equal(calls, 0);
        assert.equal(r.results[0].action, 'DENY');
        assert.notEqual(task.state, 'DONE_VERIFIED');
      } else {
        assert.equal(calls, 1);
        assert.equal(task.state, 'DONE_VERIFIED');
        assert.equal(task.evidence.length, 1);
        assert.equal(task.evidence[0].sha256, shaFile(task.evidence[0].path));
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});
