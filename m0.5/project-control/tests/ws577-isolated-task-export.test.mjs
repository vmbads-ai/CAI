import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { exportIsolatedTask } from '../local-task-export.mjs';

// WS577 (CAI-GRANT-P2-WS577-TASK-EXPORT): read-only export of one isolated
// board task, optionally with its de-duplicated dependency closure. A cycle
// or missing dependency in the closure fails closed with no partial export.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-export.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';
const LEASE_SECRET = 'lease-secret-do-not-print';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws577-export-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function runCliAsync(args, cwd = ROOT) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
const now = () => new Date().toISOString();
function row(over = {}) {
  const ts = now();
  return {
    task_id: 'T-1', title: 'Export task', description: 'Export task description', work_package: 'WP',
    priority: 'P2', kind: 'documentation', task_class: 'LIGHT', risk_level: 'LOW',
    estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null, source: 'local-intake',
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: {},
    lease_id: null, lease_expires_at: null, heartbeat_at: null, fencing_token: 7,
    attempt_count: 0, checkpoint: { secretStep: 'do-not-export' }, acceptance_criteria: 'acceptance text',
    outputs: ['out'], evidence: ['ev'], tests: ['t'], created_at: ts, updated_at: ts, completed_at: null,
    state: 'CREATED', legacy_state: 'CREATED', history: [{ at: ts, event: 'SUBMITTED' }],
    handler: null, max_retries: 2,
    ...over,
  };
}
function writeBoard(workspace, tasks) {
  fs.mkdirSync(workspace, { recursive: true });
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  fs.writeFileSync(ledgerPath, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks }, null, 2));
  return ledgerPath;
}
function graphBoard() {
  return [
    row({ task_id: 'D', description: 'leaf dep', state: 'DONE_VERIFIED' }),
    row({ task_id: 'B', description: 'dep b', state: 'RUNNING', dependencies: ['D'], lease_id: LEASE_SECRET, lease_expires_at: new Date(Date.now() + 60000).toISOString(), attempt_count: 2 }),
    row({ task_id: 'C', description: 'dep c', state: 'FAILED', dependencies: ['D'] }),
    row({ task_id: 'A', description: 'root task', state: 'CREATED', dependencies: ['B', 'C'] }),
  ];
}

test('WS577 root-only export (human and JSON) carries versioned schema and readiness without mutation', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, graphBoard());
  const before = shaFile(ledgerPath);
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  const json = runCli(['--workspace', ws, '--task', 'A', '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  const exp = JSON.parse(json.stdout);
  assert.equal(exp.schema, 'cai-isolated-task-export-v1');
  assert.equal(exp.export_schema_version, 1);
  assert.equal(exp.mode, 'task_export');
  assert.equal(exp.read_only, true);
  assert.equal(exp.authorization.decision, 'NOT_GRANTED');
  assert.equal(exp.authorization.granted, false);
  assert.equal(exp.task.task_id, 'A');
  assert.equal(exp.task.description, 'root task');
  assert.equal(exp.task.state, 'CREATED');
  assert.equal(exp.task.priority, 'P2');
  assert.deepEqual(exp.task.dependencies, ['B', 'C']);
  assert.deepEqual(exp.dependencies, []);
  assert.deepEqual(exp.dependency_closure, { included: false, root_task_id: 'A', task_ids: ['A'], count: 1 });
  assert.equal(exp.readiness.task_id, 'A');
  assert.equal(exp.readiness.readiness, 'BLOCKED'); // B/RUNNING and C/FAILED are not DONE_VERIFIED
  assert.equal(exp.task.readiness.readiness, 'BLOCKED');
  assert.deepEqual(exp.task.readiness.checks.map(c => c.check), ['schema', 'dependencies', 'capabilities', 'resources', 'handler']);
  // Operational fields are not part of the export shape.
  for (const forbidden of ['lease_id', 'lease_expires_at', 'heartbeat_at', 'fencing_token', 'checkpoint', 'history', 'evidence', 'outputs', 'tests', 'owner']) {
    assert.equal(Object.prototype.hasOwnProperty.call(exp.task, forbidden), false, forbidden);
  }

  const human = runCli(['--workspace', ws, '--task', 'A']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /LOCAL_TASK_EXPORT: PASS \(read-only export\)/);
  assert.match(human.stdout, /Task ID: A/);
  assert.match(human.stdout, /Readiness: BLOCKED/);
  assert.match(human.stdout, /Declared dependencies \(not expanded\): B, C/);

  assert.equal(shaFile(ledgerPath), before);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS577 --include-dependencies exports transitive closure once, in declared DFS order, preserving states', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, graphBoard());
  const before = shaFile(ledgerPath);

  const direct = exportIsolatedTask({ workspacePath: ws, taskId: 'A', includeDependencies: true });
  assert.equal(direct.ok, true, JSON.stringify(direct.error || {}));

  const r = runCli(['--workspace', ws, '--task', 'A', '--include-dependencies', '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const exp = JSON.parse(r.stdout);
  assert.deepEqual(exp.dependency_closure, { included: true, root_task_id: 'A', task_ids: ['A', 'B', 'D', 'C'], count: 4 });
  assert.deepEqual(exp.dependencies.map(d => d.task_id), ['B', 'D', 'C']);
  assert.deepEqual(exp.dependencies.map(d => d.state), ['RUNNING', 'DONE_VERIFIED', 'FAILED']);
  // Diamond dependency D appears exactly once.
  assert.equal(exp.dependencies.filter(d => d.task_id === 'D').length, 1);
  for (const dep of exp.dependencies) {
    // Readiness judges stored data/dependencies, not the dep's own state:
    // B/C/D all have schema-valid rows and DONE_VERIFIED-or-no deps here.
    assert.equal(dep.readiness.readiness, 'READY_FOR_REVIEW');
    assert.equal(Object.prototype.hasOwnProperty.call(dep, 'lease_id'), false);
  }
  assert.equal(r.stdout.includes(LEASE_SECRET), false);

  const human = runCli(['--workspace', ws, '--task', 'A', '--include-dependencies']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /Dependencies in export: 3 \(closure included: true\)/);
  assert.match(human.stdout, /- dependency D \| DONE_VERIFIED/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS577 dependency cycle and self-cycle fail closed only when closure is requested', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [
    row({ task_id: 'X', description: 'x', dependencies: ['Y'], state: 'CREATED' }),
    row({ task_id: 'Y', description: 'y', dependencies: ['X'], state: 'CREATED' }),
    row({ task_id: 'SELF', description: 'self', dependencies: ['SELF'], state: 'CREATED' }),
  ]);
  const before = shaFile(ledgerPath);

  const cyclic = runCli(['--workspace', ws, '--task', 'X', '--include-dependencies', '--json']);
  assert.equal(cyclic.status, 1);
  assert.match(cyclic.stderr, /DEPENDENCY_CYCLE/);
  assert.equal(cyclic.stdout, '');

  const self = runCli(['--workspace', ws, '--task', 'SELF', '--include-dependencies', '--json']);
  assert.equal(self.status, 1);
  assert.match(self.stderr, /DEPENDENCY_CYCLE/);
  assert.equal(self.stdout, '');

  // Root-only export of a cyclic task still works and reports BLOCKED readiness.
  const rootOnly = runCli(['--workspace', ws, '--task', 'X', '--json']);
  assert.equal(rootOnly.status, 0, rootOnly.stderr || rootOnly.stdout);
  assert.equal(JSON.parse(rootOnly.stdout).readiness.readiness, 'BLOCKED');
  assert.equal(shaFile(ledgerPath), before);
});

test('WS577 missing dependency fails closure export closed but root-only export reports BLOCKED readiness', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [row({ task_id: 'ROOT', dependencies: ['GONE'] })]);
  const before = shaFile(ledgerPath);

  const closure = runCli(['--workspace', ws, '--task', 'ROOT', '--include-dependencies', '--json']);
  assert.equal(closure.status, 1);
  assert.match(closure.stderr, /DEPENDENCY_MISSING/);
  assert.equal(closure.stdout, '');

  const rootOnly = runCli(['--workspace', ws, '--task', 'ROOT', '--json']);
  assert.equal(rootOnly.status, 0, rootOnly.stderr || rootOnly.stdout);
  const exp = JSON.parse(rootOnly.stdout);
  assert.equal(exp.readiness.readiness, 'BLOCKED');
  assert.ok(exp.readiness.reasons.some(r => r.code === 'DEPENDENCY_MISSING'));
  assert.equal(shaFile(ledgerPath), before);
});

test('WS577 readiness summary is attached for NOT_EVALUATED and schema-blocked rows without hiding them', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const noAcc = row({ task_id: 'NOACC' });
  delete noAcc.acceptance_criteria;
  writeBoard(ws, [
    row({ task_id: 'NEEDS-INV', required_capabilities: ['read'], resource_requirements: { ram_mb: 64 } }),
    noAcc,
  ]);

  const needsInv = runCli(['--workspace', ws, '--task', 'NEEDS-INV', '--json']);
  assert.equal(needsInv.status, 0, needsInv.stderr || needsInv.stdout);
  const e1 = JSON.parse(needsInv.stdout);
  assert.equal(e1.readiness.readiness, 'NOT_EVALUATED');
  assert.ok(e1.readiness.indeterminate_fields.includes('required_capabilities'));
  assert.ok(e1.readiness.indeterminate_fields.includes('resource_requirements'));
  assert.equal(e1.task.readiness.readiness, 'NOT_EVALUATED');

  const bad = runCli(['--workspace', ws, '--task', 'NOACC', '--json']);
  assert.equal(bad.status, 0, bad.stderr || bad.stdout);
  const e2 = JSON.parse(bad.stdout);
  assert.equal(e2.readiness.readiness, 'BLOCKED');
  assert.ok(e2.readiness.reasons.some(r => r.field === 'acceptance_criteria'));
  assert.equal(e2.task.acceptance_criteria, '');
});

test('WS577 handler params are exported canonicalized; nested handler_params are flattened', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [
    row({
      task_id: 'H-FLAT', handler: 'hashes.verify',
      files: ['docs/LOCAL-MVP-HANDOFF.md'],
      expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'C'.repeat(64) },
    }),
    row({
      task_id: 'H-NESTED', handler: 'node.test.file',
      handler_params: { test_file: 'm0.5/project-control/tests/task-board.test.mjs' },
    }),
  ]);
  const flat = JSON.parse(runCli(['--workspace', ws, '--task', 'H-FLAT', '--json']).stdout);
  assert.equal(flat.task.handler, 'hashes.verify');
  assert.deepEqual(flat.task.handler_params, {
    files: ['docs/LOCAL-MVP-HANDOFF.md'],
    expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'c'.repeat(64) },
  });
  const nested = JSON.parse(runCli(['--workspace', ws, '--task', 'H-NESTED', '--json']).stdout);
  assert.deepEqual(nested.task.handler_params, { test_file: 'm0.5/project-control/tests/task-board.test.mjs' });
});

test('WS577 secret-like text is redacted while real dependency IDs and states are preserved', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [
    row({ task_id: 'DEP-SECRET-OK', description: 'dep', state: 'DONE_VERIFIED' }),
    row({
      task_id: 'SECRET-ROOT',
      description: `leak ${SECRET}`,
      acceptance_criteria: `token Bearer ${SECRET}`,
      dependencies: ['DEP-SECRET-OK'],
      lease_id: LEASE_SECRET,
      lease_expires_at: new Date(Date.now() + 60000).toISOString(),
      state: 'RUNNING',
    }),
  ]);
  const r = runCli(['--workspace', ws, '--task', 'SECRET-ROOT', '--include-dependencies', '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.stdout.includes(SECRET), false);
  assert.equal(r.stdout.includes(LEASE_SECRET), false);
  assert.match(r.stdout, /REDACTED/);
  const exp = JSON.parse(r.stdout);
  assert.deepEqual(exp.task.dependencies, ['DEP-SECRET-OK']);
  assert.equal(exp.dependencies[0].task_id, 'DEP-SECRET-OK');
  assert.equal(exp.dependencies[0].state, 'DONE_VERIFIED');

  const direct = exportIsolatedTask({ workspacePath: ws, taskId: 'SECRET-ROOT', includeDependencies: true });
  assert.equal(JSON.stringify(direct.export).includes(SECRET), false);
});

test('WS577 task not found, corrupt/unsupported/invalid boards fail closed', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [row()]);
  let before = shaFile(ledgerPath);

  const missing = runCli(['--workspace', ws, '--task', 'NOPE', '--json']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /TASK_NOT_FOUND/);
  assert.equal(missing.stdout, '');
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, '{corrupt');
  before = shaFile(ledgerPath);
  const corrupt = runCli(['--workspace', ws, '--task', 'T-1', '--json']);
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /BOARD_CORRUPT/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', tasks: [] }));
  before = shaFile(ledgerPath);
  const legacy = runCli(['--workspace', ws, '--task', 'T-1', '--json']);
  assert.equal(legacy.status, 1);
  assert.match(legacy.stderr, /BOARD_SCHEMA_UNSUPPORTED/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(),
    tasks: [row({ task_id: 'BAD', priority: 'P9' })],
  }));
  before = shaFile(ledgerPath);
  const invalid = runCli(['--workspace', ws, '--task', 'BAD', '--json']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /BOARD_INVALID/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS577 workspace confinement reuses WS574/575 guards and creates nothing', (t) => {
  const base = tmpRoot(t);
  const missingWs = path.join(base, 'missing');
  const r1 = runCli(['--workspace', missingWs, '--task', 'T-1', '--json']);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /WORKSPACE_NOT_FOUND/);
  assert.equal(fs.existsSync(missingWs), false);

  const emptyWs = path.join(base, 'empty');
  fs.mkdirSync(emptyWs);
  const r2 = runCli(['--workspace', emptyWs, '--task', 'T-1', '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /LEDGER_NOT_FOUND/);
  assert.deepEqual(fs.readdirSync(emptyWs), []);

  const inRepoWs = path.join(ROOT, '.ws577-reject-ws');
  try {
    const r3 = runCli(['--workspace', inRepoWs, '--task', 'T-1', '--json']);
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally { fs.rmSync(inRepoWs, { recursive: true, force: true }); }

  const r4 = runCli(['--workspace', path.join(base, 'supervisor-state', 'ws'), '--task', 'T-1', '--json']);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /WORKSPACE_OPERATIONAL_PATH/);

  const linkWs = path.join(base, 'link-ledger');
  fs.mkdirSync(linkWs, { recursive: true });
  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks: [row()] }));
  fs.symlinkSync(outside, path.join(linkWs, 'TASK-LEDGER.json'), 'file');
  const beforeOutside = shaFile(outside);
  const r5 = runCli(['--workspace', linkWs, '--task', 'T-1', '--json']);
  assert.equal(r5.status, 1);
  assert.match(r5.stderr, /ISOLATED_LEDGER_SYMLINK_REJECTED/);
  assert.equal(shaFile(outside), beforeOutside);
});

test('WS577 two concurrent exports pass and leave ledger byte-identical', async (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, graphBoard());
  const before = shaFile(ledgerPath);
  const [a, b] = await Promise.all([
    runCliAsync(['--workspace', ws, '--task', 'A', '--include-dependencies', '--json']),
    runCliAsync(['--workspace', ws, '--task', 'B', '--json']),
  ]);
  assert.equal(a.code, 0, a.stderr || a.stdout);
  assert.equal(b.code, 0, b.stderr || b.stdout);
  assert.deepEqual(JSON.parse(a.stdout).dependency_closure.task_ids, ['A', 'B', 'D', 'C']);
  assert.equal(JSON.parse(b.stdout).task.task_id, 'B');
  assert.equal(shaFile(ledgerPath), before);
});

test('WS577 usage errors exit 2, help exits 0, and source uses no execution/write API', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:export/);
  for (const args of [
    [],
    ['--workspace', '/tmp/x'],
    ['--task', 'T-1'],
    ['--workspace'],
    ['--task'],
    ['--workspace', '/tmp/x', '--task', 'T-1', '--bogus'],
    ['--workspace', '/tmp/x', '--task', 'T-1', 'positional'],
  ]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }

  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /\.save\(|\.claim\(|\.recordEvent\(|migrateIfNeeded\(|runCoordinatorCycle|defaultAuthorizeDispatch|makeOpenCodeExecutor|writeFileSync|appendFileSync/);
  assert.match(src, /loadIsolatedBoardLedger/);
  assert.match(src, /evaluateTaskReadiness/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:export'], 'node m0.5/project-control/local-task-export.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws577-isolated-task-export\.test\.mjs/);
});

test('WS577 npm export script runs the CLI end to end', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, graphBoard());
  const before = shaFile(ledgerPath);
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:export', '--', '--workspace', ws, '--task', 'A', '--include-dependencies', '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const exp = JSON.parse(r.stdout);
  assert.equal(exp.schema, 'cai-isolated-task-export-v1');
  assert.deepEqual(exp.dependency_closure.task_ids, ['A', 'B', 'D', 'C']);
  assert.equal(shaFile(ledgerPath), before);
});
