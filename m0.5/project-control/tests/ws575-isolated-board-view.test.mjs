import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

// WS575 (CAI-GRANT-P2-WS575-BOARD-VIEW): read-only view of an isolated
// TaskBoard workspace. The CLI must never create/migrate/write the ledger,
// claim/authorize/dispatch/execute, or spawn a provider process.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-board-view.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';
const LEASE_SECRET = 'lease-secret-do-not-print';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws575-board-'));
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
    task_id: 'T-1', title: 'Task one', description: 'Task one description', work_package: 'WP',
    priority: 'P2', kind: 'documentation', task_class: 'LIGHT',
    estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null,
    required_capabilities: ['read'], required_tools: ['node'], required_model_capabilities: [],
    resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
    lease_id: null, lease_expires_at: null, heartbeat_at: null,
    attempt_count: 0, checkpoint: null, acceptance_criteria: 'acceptance text',
    outputs: [], evidence: [], tests: [], created_at: ts, updated_at: ts, completed_at: null,
    state: 'CREATED', legacy_state: 'CREATED', history: [],
    ...over,
  };
}
function writeBoard(workspace, tasks) {
  fs.mkdirSync(workspace, { recursive: true });
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  fs.writeFileSync(ledgerPath, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks }, null, 2));
  return ledgerPath;
}
function mixedTasks() {
  return [
    row({ task_id: 'DEP-OK', description: 'Dependency parent', state: 'DONE_VERIFIED', priority: 'P1' }),
    row({ task_id: 'MAIN', description: 'Main task', state: 'CREATED', priority: 'P1', dependencies: ['DEP-OK', 'DEP-MISSING'] }),
    row({ task_id: 'CLAIMED-1', description: 'Claimed task', state: 'CLAIMED', owner: 'someone', lease_id: LEASE_SECRET, lease_expires_at: new Date(Date.now() + 60000).toISOString(), attempt_count: 1 }),
    row({ task_id: 'RUNNING-1', description: 'Running task', state: 'RUNNING', owner: 'someone', lease_id: LEASE_SECRET, lease_expires_at: new Date(Date.now() + 60000).toISOString(), attempt_count: 1 }),
    row({ task_id: 'FAILED-1', description: 'Failed task', state: 'FAILED', priority: 'P3' }),
  ];
}

test('WS575 empty board lists zero tasks in human and JSON modes without mutation', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'empty-ws');
  const ledgerPath = writeBoard(ws, []);
  const before = shaFile(ledgerPath);
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  const human = runCli(['--workspace', ws]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /LOCAL_BOARD_VIEW: PASS \(read-only\)/);
  assert.match(human.stdout, /Tasks: 0/);
  assert.match(human.stdout, /\(no tasks\)/);

  const json = runCli(['--workspace', ws, '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  const view = JSON.parse(json.stdout);
  assert.equal(view.schema, 'cai-local-board-view-v1');
  assert.equal(view.mode, 'board_view');
  assert.equal(view.read_only, true);
  assert.equal(view.count, 0);
  assert.deepEqual(view.tasks, []);
  assert.equal(view.authorization.decision, 'NOT_GRANTED');
  assert.equal(view.authorization.granted, false);
  assert.equal(shaFile(ledgerPath), before);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS575 list shows multiple tasks with actual states and dependency resolution', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, mixedTasks());
  const before = shaFile(ledgerPath);

  const r = runCli(['--workspace', ws, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const view = JSON.parse(r.stdout);
  assert.equal(view.count, 5);
  assert.deepEqual(view.tasks.map(x => x.task_id), ['DEP-OK', 'MAIN', 'CLAIMED-1', 'RUNNING-1', 'FAILED-1']);
  assert.deepEqual(view.tasks.map(x => x.state), ['DONE_VERIFIED', 'CREATED', 'CLAIMED', 'RUNNING', 'FAILED']);
  const main = view.tasks.find(x => x.task_id === 'MAIN');
  assert.equal(main.description, 'Main task');
  assert.equal(main.priority, 'P1');
  assert.equal(main.state, 'CREATED');
  assert.deepEqual(main.dependencies, ['DEP-OK', 'DEP-MISSING']);
  assert.equal(main.dependencies_resolved, false);
  assert.equal(main.dependencies_satisfied, false);
  assert.equal(main.resolved_count, 1);
  assert.equal(main.total_count, 2);

  const human = runCli(['--workspace', ws]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /- MAIN \| P1 \| CREATED \| Main task \| deps: unresolved \(1\/2\)/);
  assert.match(human.stdout, /- DEP-OK \| P1 \| DONE_VERIFIED/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS575 detail shows dependencies resolved/unresolved, auth NOT_GRANTED and no runnable inference', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, mixedTasks());
  const before = shaFile(ledgerPath);

  const r = runCli(['--workspace', ws, '--task', 'MAIN', '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const view = JSON.parse(r.stdout);
  assert.equal(view.task.task_id, 'MAIN');
  assert.equal(view.task.state, 'CREATED');
  assert.equal(view.task.task_class, 'LIGHT');
  assert.equal(view.task.kind, 'documentation');
  assert.equal(view.task.acceptance_criteria, 'acceptance text');
  assert.deepEqual(view.task.dependencies, [
    { task_id: 'DEP-OK', present: true, resolved: true, state: 'DONE_VERIFIED', done_verified: true },
    { task_id: 'DEP-MISSING', present: false, resolved: false, state: null, done_verified: false },
  ]);
  assert.equal(view.task.dependencies_resolved, false);
  assert.equal(view.task.dependencies_satisfied, false);
  assert.equal(view.task.authorization.decision, 'NOT_GRANTED');
  assert.equal(view.task.authorization.granted, false);
  assert.equal(view.task.eligibility, 'NOT_EVALUATED');
  assert.equal(view.task.dispatch_evaluated, false);

  const satisfied = runCli(['--workspace', ws, '--task', 'CLAIMED-1', '--json']);
  assert.equal(satisfied.status, 0, satisfied.stderr || satisfied.stdout);
  const claimed = JSON.parse(satisfied.stdout).task;
  assert.equal(claimed.state, 'CLAIMED');
  assert.equal(claimed.lease_present, true);
  assert.equal(claimed.authorization.decision, 'NOT_GRANTED');
  assert.equal(satisfied.stdout.includes(LEASE_SECRET), false);

  const human = runCli(['--workspace', ws, '--task', 'MAIN']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /DEP-OK: present \(DONE_VERIFIED\), DONE_VERIFIED/);
  assert.match(human.stdout, /DEP-MISSING: missing \(unresolved\)/);
  assert.match(human.stdout, /Eligibility: NOT_EVALUATED \(state alone never implies dispatchable\)/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS575 detail for a nonexistent task fails closed without mutation', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [row()]);
  const before = shaFile(ledgerPath);
  const r = runCli(['--workspace', ws, '--task', 'NOPE', '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /TASK_NOT_FOUND/);
  assert.equal(r.stdout, '');
  assert.equal(shaFile(ledgerPath), before);
});

test('WS575 missing workspace or missing ledger is not created', (t) => {
  const base = tmpRoot(t);
  const missingWs = path.join(base, 'missing-ws');
  const r1 = runCli(['--workspace', missingWs, '--json']);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /WORKSPACE_NOT_FOUND/);
  assert.equal(fs.existsSync(missingWs), false);

  const emptyWs = path.join(base, 'empty-ws');
  fs.mkdirSync(emptyWs);
  const r2 = runCli(['--workspace', emptyWs, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /LEDGER_NOT_FOUND/);
  assert.deepEqual(fs.readdirSync(emptyWs), []);
});

test('WS575 corrupt, unsupported-schema and invalid boards fail closed byte-identical', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  fs.mkdirSync(ws, { recursive: true });
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');

  fs.writeFileSync(ledgerPath, '{corrupt');
  let before = shaFile(ledgerPath);
  const r1 = runCli(['--workspace', ws, '--json']);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /BOARD_CORRUPT/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', tasks: [] }));
  before = shaFile(ledgerPath);
  const r2 = runCli(['--workspace', ws, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /BOARD_SCHEMA_UNSUPPORTED/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(),
    tasks: [row({ task_id: 'BAD', priority: 'P9' })],
  }));
  before = shaFile(ledgerPath);
  const r3 = runCli(['--workspace', ws, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /BOARD_INVALID/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS575 workspace confinement rejects repo, operational, root, traversal and unsafe symlinks', (t) => {
  const base = tmpRoot(t);
  const goodWs = path.join(base, 'good');
  writeBoard(goodWs, [row()]);

  const inRepoWs = path.join(ROOT, '.ws575-reject-ws');
  try {
    const r1 = runCli(['--workspace', inRepoWs, '--json']);
    assert.equal(r1.status, 1);
    assert.match(r1.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally { fs.rmSync(inRepoWs, { recursive: true, force: true }); }

  const r2 = runCli(['--workspace', path.join(base, 'supervisor-state', 'ws'), '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /WORKSPACE_OPERATIONAL_PATH/);

  const r3 = runCli(['--workspace', '/', '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /WORKSPACE_TOO_BROAD/);

  const traversalToRepo = path.join(base, '..', '..', ROOT.slice(1));
  const r4 = runCli(['--workspace', traversalToRepo, '--json']);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /WORKSPACE_INSIDE_REPO/);

  const fileWs = path.join(base, 'a-file');
  fs.writeFileSync(fileWs, 'x');
  const r5 = runCli(['--workspace', fileWs, '--json']);
  assert.equal(r5.status, 1);
  assert.match(r5.stderr, /WORKSPACE_NOT_DIRECTORY/);

  const linkWs = path.join(base, 'link-to-repo');
  fs.symlinkSync(path.join(ROOT, 'm0.5/project-control'), linkWs, 'dir');
  const r6 = runCli(['--workspace', linkWs, '--json']);
  assert.equal(r6.status, 1);
  assert.match(r6.stderr, /WORKSPACE_INSIDE_REPO/);

  const linkLedgerWs = path.join(base, 'link-ledger-ws');
  fs.mkdirSync(linkLedgerWs, { recursive: true });
  const outsideLedger = path.join(base, 'outside-ledger.json');
  fs.writeFileSync(outsideLedger, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks: [] }));
  fs.symlinkSync(outsideLedger, path.join(linkLedgerWs, 'TASK-LEDGER.json'), 'file');
  const beforeOutside = shaFile(outsideLedger);
  const r7 = runCli(['--workspace', linkLedgerWs, '--json']);
  assert.equal(r7.status, 1);
  assert.match(r7.stderr, /ISOLATED_LEDGER_SYMLINK_REJECTED/);
  assert.equal(shaFile(outsideLedger), beforeOutside);
});

test('WS575 secret-like board text and lease identifiers are not printed', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [row({
    task_id: 'SECRET-TASK',
    description: `leak ${SECRET}`,
    acceptance_criteria: `token Bearer ${SECRET}`,
    owner: 'worker-1',
    lease_id: LEASE_SECRET,
    lease_expires_at: new Date(Date.now() + 60000).toISOString(),
    state: 'RUNNING',
  })]);
  const list = runCli(['--workspace', ws, '--json']);
  assert.equal(list.status, 0, list.stderr || list.stdout);
  assert.equal(list.stdout.includes(SECRET), false);
  assert.equal(list.stdout.includes(LEASE_SECRET), false);
  const detail = runCli(['--workspace', ws, '--task', 'SECRET-TASK', '--json']);
  assert.equal(detail.status, 0, detail.stderr || detail.stdout);
  assert.equal(detail.stdout.includes(SECRET), false);
  assert.equal(detail.stdout.includes(LEASE_SECRET), false);
  assert.match(detail.stdout, /REDACTED/);
  assert.equal(JSON.parse(detail.stdout).task.lease_present, true);
});

test('WS575 two concurrent reads pass and leave the ledger byte-identical', async (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, mixedTasks());
  const before = shaFile(ledgerPath);
  const [a, b] = await Promise.all([
    runCliAsync(['--workspace', ws, '--json']),
    runCliAsync(['--workspace', ws, '--task', 'MAIN', '--json']),
  ]);
  assert.equal(a.code, 0, a.stderr || a.stdout);
  assert.equal(b.code, 0, b.stderr || b.stdout);
  assert.equal(JSON.parse(a.stdout).count, 5);
  assert.equal(JSON.parse(b.stdout).task.task_id, 'MAIN');
  assert.equal(shaFile(ledgerPath), before);
});

test('WS575 usage errors exit 2 and help exits 0', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:board/);
  for (const args of [
    [],
    ['--task', 'T-1'],
    ['--workspace'],
    ['--workspace', '/tmp/x', '--bogus'],
    ['--workspace', '/tmp/x', 'positional'],
  ]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }
});

test('WS575 CLI source spawns nothing and npm script is wired', (t) => {
  const base = tmpRoot(t);
  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /\.save\(|\.claim\(|migrateIfNeeded\(/);
  assert.match(src, /new TaskBoard\(ledgerPath\)\.load\(\)/);
  assert.match(src, /validateBoard\(ledger\)/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:board'], 'node m0.5/project-control/local-task-board-view.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws575-isolated-board-view\.test\.mjs/);

  const ws = path.join(base, 'ws');
  writeBoard(ws, [row()]);
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:board', '--', '--workspace', ws, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(JSON.parse(r.stdout).count, 1);
});
