import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { TaskBoard, validateBoard } from '../task-board.mjs';
import { resolveIsolatedWorkspace, submitLocalTaskFile } from '../local-task-submit.mjs';

// WS574 (CAI-GRANT-P2-WS574-ISOLATED-SUBMISSION): storage-only submission.
// A validated task is appended to an isolated TaskBoard ledger outside the
// repository. No claim/authorization/dispatch/execution may occur.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-submit.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws574-submit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function writeTask(dir, name, value) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  return p;
}
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
const minimalTask = (over = {}) => ({
  id: 'LOCAL-1',
  title: 'Summarize the local MVP handoff',
  kind: 'documentation',
  acceptance: 'Stored once in the isolated workspace',
  ...over,
});
const boardTask = (over = {}) => ({
  task_id: 'WS574-MAIN',
  description: 'Submit a board-style task to isolation',
  work_package: 'LOCAL-MVP',
  priority: 'P1',
  task_class: 'LIGHT',
  assigned_to: 'AUTO',
  dependencies: [],
  required_capabilities: ['read', 'report'],
  required_tools: ['node'],
  required_model_capabilities: [],
  resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 },
  estimated_duration_min: 5,
  estimated_duration_max: 30,
  acceptance_criteria: 'Stored as CREATED for a future flow',
  ...over,
});
function loadIsolated(workspace) {
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  const ledger = new TaskBoard(ledgerPath).load();
  return { ledgerPath, ledger };
}
function assertStoredRow(row) {
  assert.equal(row.state, 'CREATED');
  assert.equal(row.legacy_state, 'CREATED');
  assert.equal(row.owner, null);
  assert.equal(row.lease_id, null);
  assert.equal(row.lease_expires_at, null);
  assert.equal(row.attempt_count, 0);
  assert.deepEqual(row.evidence, []);
  assert.deepEqual(row.outputs, []);
  assert.equal(row.completed_at, null);
  assert.equal(row.history.at(-1).event, 'SUBMITTED');
}

test('WS574 valid task submits to a new isolated workspace outside the repo', (t) => {
  const base = tmpRoot(t);
  const taskFile = writeTask(base, 'task.json', minimalTask());
  const workspace = path.join(base, 'isolated', 'workspace');
  const inputBefore = shaFile(taskFile);
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  const direct = submitLocalTaskFile({ taskPath: taskFile, workspacePath: workspace, cwd: ROOT });
  assert.equal(direct.ok, true, JSON.stringify(direct.error || {}));
  assert.equal(direct.submission.status, 'SUBMITTED');
  assert.equal(direct.submission.board_state, 'CREATED');
  assert.equal(direct.submission.ledger_created, true);

  const r = runCli(['--task', writeTask(base, 'second.json', minimalTask({ id: 'LOCAL-2', title: 'Second task' })), '--workspace', workspace, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.status, 'SUBMITTED');
  assert.equal(out.ledger_created, false);
  assert.equal(out.authorization.granted, false);
  assert.equal(out.authorization.decision, 'NOT_GRANTED');
  assert.equal(out.claimed, false);
  assert.equal(out.dispatched, false);
  assert.equal(out.executed, false);
  assert.equal(out.execution.provider_called, false);
  assert.equal(out.execution.opencode_spawned, false);

  const resolvedWorkspace = fs.realpathSync(workspace);
  assert.equal(out.workspace, resolvedWorkspace);
  assert.equal(out.workspace.startsWith(`${ROOT}/`), false);
  assert.equal(workspace.startsWith(`${ROOT}/`), false);
  assert.equal(out.ledger_path, path.join(resolvedWorkspace, 'TASK-LEDGER.json'));

  const { ledger } = loadIsolated(workspace);
  assert.equal(ledger.schema, 'cai-task-board-v2');
  assert.deepEqual(ledger.tasks.map(x => x.task_id), ['LOCAL-1', 'LOCAL-2']);
  assert.equal(validateBoard(ledger).ok, true);
  for (const row of ledger.tasks) assertStoredRow(row);
  assert.equal(ledger.tasks[0].description, 'Summarize the local MVP handoff');
  assert.equal(ledger.tasks[0].acceptance_criteria, 'Stored once in the isolated workspace');
  assert.equal(ledger.tasks[0].task_class, 'UNKNOWN'); // minimal intake declares none; stored, not dispatchable
  assert.equal(shaFile(taskFile), inputBefore);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS574 human output confirms SUBMITTED only, with no claim/dispatch language granting', (t) => {
  const base = tmpRoot(t);
  const taskFile = writeTask(base, 'task.json', boardTask());
  const workspace = path.join(base, 'ws');
  const r = runCli(['--task', taskFile, '--workspace', workspace]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_TASK_SUBMIT: PASS \(submitted to isolated workspace; not claimed\/dispatched\)/);
  assert.match(r.stdout, /Task ID: WS574-MAIN/);
  assert.match(r.stdout, /Status: SUBMITTED/);
  assert.match(r.stdout, /Board state: CREATED/);
  assert.match(r.stdout, /Authorization: required \(decision: NOT_GRANTED; granted: false\)/);
  assert.match(r.stdout, /Claimed: false {2}Dispatched: false {2}Executed: false/);
});

test('WS574 dependencies must already exist in the isolated workspace', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const dependent = writeTask(base, 'dep.json', boardTask({ task_id: 'WS574-CHILD', dependencies: ['WS574-PARENT'] }));

  const missing = runCli(['--task', dependent, '--workspace', workspace, '--json']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /MISSING_DEPENDENCY/);
  assert.equal(fs.existsSync(path.join(workspace, 'TASK-LEDGER.json')), false);

  const parent = writeTask(base, 'parent.json', boardTask({ task_id: 'WS574-PARENT' }));
  assert.equal(runCli(['--task', parent, '--workspace', workspace]).status, 0);
  const ok = runCli(['--task', dependent, '--workspace', workspace, '--json']);
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const { ledger } = loadIsolated(workspace);
  assert.deepEqual(ledger.tasks.map(x => x.task_id), ['WS574-PARENT', 'WS574-CHILD']);
  assert.deepEqual(ledger.tasks[1].dependencies, ['WS574-PARENT']);
  assert.equal(validateBoard(ledger).ok, true);
});

test('WS574 duplicate task_id is rejected without mutating the isolated ledger', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const first = writeTask(base, 'first.json', minimalTask());
  assert.equal(runCli(['--task', first, '--workspace', workspace]).status, 0);
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  const before = shaFile(ledgerPath);

  const dupe = writeTask(base, 'dupe.json', minimalTask({ title: 'Different title, same ID' }));
  const r = runCli(['--task', dupe, '--workspace', workspace, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DUPLICATE_TASK_ID/);
  assert.equal(shaFile(ledgerPath), before);
  assert.equal(loadIsolated(workspace).ledger.tasks.length, 1);
});

test('WS574 invalid task input creates no workspace or ledger', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'never-created');
  const bad = writeTask(base, 'bad.json', {
    ...minimalTask(),
    authorization: { decision: 'ALLOW' },
    state: 'READY',
    command: 'echo must-not-run',
  });
  const r = runCli(['--task', bad, '--workspace', workspace, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INVALID_TASK_INPUT/);
  assert.match(r.stderr, /FORBIDDEN_FIELD/);
  assert.equal(fs.existsSync(workspace), false);
});

test('WS574 workspace inside repo or operational supervisor-state is rejected', (t) => {
  const base = tmpRoot(t);
  const taskFile = writeTask(base, 'task.json', minimalTask());
  const inRepo = path.join(ROOT, '.ws574-reject-workspace');
  try {
    const r1 = runCli(['--task', taskFile, '--workspace', inRepo, '--json']);
    assert.equal(r1.status, 1);
    assert.match(r1.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepo), false);
  } finally {
    fs.rmSync(inRepo, { recursive: true, force: true });
  }

  const operational = path.join(base, 'supervisor-state', 'ws');
  const r2 = runCli(['--task', taskFile, '--workspace', operational, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /WORKSPACE_OPERATIONAL_PATH/);
  assert.equal(fs.existsSync(operational), false);

  const fileWorkspace = writeTask(base, 'a-file', 'x');
  const r3 = runCli(['--task', taskFile, '--workspace', fileWorkspace, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /WORKSPACE_NOT_DIRECTORY/);
});

test('WS574 corrupt or unsupported pre-existing isolated ledger fails closed byte-identical', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  fs.mkdirSync(workspace, { recursive: true });
  const ledgerPath = path.join(workspace, 'TASK-LEDGER.json');
  const taskFile = writeTask(base, 'task.json', minimalTask());

  fs.writeFileSync(ledgerPath, '{corrupt');
  let before = shaFile(ledgerPath);
  const r1 = runCli(['--task', taskFile, '--workspace', workspace, '--json']);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /ISOLATED_LEDGER_CORRUPT/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', tasks: [] }));
  before = shaFile(ledgerPath);
  const r2 = runCli(['--task', taskFile, '--workspace', workspace, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /ISOLATED_LEDGER_SCHEMA_UNSUPPORTED/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(),
    tasks: [{ task_id: 'X', state: 'READY', priority: 'P9', dependencies: [] }],
  }));
  before = shaFile(ledgerPath);
  const r3 = runCli(['--task', taskFile, '--workspace', workspace, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /ISOLATED_LEDGER_INVALID/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS574 secret-like text is redacted in output and in the stored row', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const taskFile = writeTask(base, 'secret.json', {
    id: 'SECRET-1',
    title: `call with api_key=${SECRET}`,
    kind: 'general',
    acceptance: `no leak of ${SECRET}`,
  });
  const r = runCli(['--task', taskFile, '--workspace', workspace, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.stdout.includes(SECRET), false);
  const rawLedger = fs.readFileSync(path.join(workspace, 'TASK-LEDGER.json'), 'utf8');
  assert.equal(rawLedger.includes(SECRET), false);
  assert.match(rawLedger, /REDACTED/);
});

test('WS574 handler params survive into the stored isolated row', (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const taskFile = writeTask(base, 'handler.json', boardTask({
    task_id: 'WS574-HANDLER',
    handler: 'hashes.verify',
    files: ['docs/LOCAL-MVP-HANDOFF.md'],
    expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'B'.repeat(64) },
  }));
  const r = runCli(['--task', taskFile, '--workspace', workspace, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const { ledger } = loadIsolated(workspace);
  assert.equal(ledger.tasks[0].handler, 'hashes.verify');
  assert.deepEqual(ledger.tasks[0].files, ['docs/LOCAL-MVP-HANDOFF.md']);
  assert.equal(ledger.tasks[0].expected_hashes['docs/LOCAL-MVP-HANDOFF.md'], 'b'.repeat(64));
});

test('WS574 concurrent submissions to one workspace serialize through TaskBoard lock', async (t) => {
  const base = tmpRoot(t);
  const workspace = path.join(base, 'ws');
  const a = writeTask(base, 'a.json', minimalTask({ id: 'CONC-A', title: 'A' }));
  const b = writeTask(base, 'b.json', minimalTask({ id: 'CONC-B', title: 'B' }));
  const { spawn } = await import('node:child_process');
  const runAsync = (args) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr += d; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
  const [ra, rb] = await Promise.all([
    runAsync(['--task', a, '--workspace', workspace, '--json']),
    runAsync(['--task', b, '--workspace', workspace, '--json']),
  ]);
  assert.equal(ra.code, 0, ra.stderr || ra.stdout);
  assert.equal(rb.code, 0, rb.stderr || rb.stdout);
  const { ledger } = loadIsolated(workspace);
  assert.deepEqual(ledger.tasks.map(x => x.task_id).sort(), ['CONC-A', 'CONC-B']);
  assert.equal(validateBoard(ledger).ok, true);

  const same1 = writeTask(base, 'same1.json', minimalTask({ id: 'CONC-SAME' }));
  const same2 = writeTask(base, 'same2.json', minimalTask({ id: 'CONC-SAME', title: 'Same ID contender' }));
  const [s1, s2] = await Promise.all([
    runAsync(['--task', same1, '--workspace', workspace, '--json']),
    runAsync(['--task', same2, '--workspace', workspace, '--json']),
  ]);
  assert.deepEqual([s1.code, s2.code].sort(), [0, 1]);
  const loser = s1.code !== 0 ? s1 : s2;
  assert.match(loser.stderr, /DUPLICATE_TASK_ID/);
  const after = loadIsolated(workspace).ledger;
  assert.equal(after.tasks.filter(x => x.task_id === 'CONC-SAME').length, 1);
  assert.equal(validateBoard(after).ok, true);
});

test('WS574 usage errors exit 2, help exits 0, and relative workspace works from another cwd', (t) => {
  const base = tmpRoot(t);
  const taskFile = writeTask(base, 'task.json', minimalTask());
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:submit/);

  for (const args of [
    [],
    ['--task', taskFile],
    ['--workspace', path.join(base, 'ws')],
    ['--task', taskFile, '--workspace', path.join(base, 'ws'), '--bogus'],
    ['--task'],
  ]) {
    const r = runCli(args, { cwd: base });
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }

  const rel = runCli(['--task', path.basename(taskFile), '--workspace', 'relative-ws', '--json'], { cwd: base });
  assert.equal(rel.status, 0, rel.stderr || rel.stdout);
  const out = JSON.parse(rel.stdout);
  assert.equal(out.workspace.startsWith(`${ROOT}/`), false);
  assert.equal(fs.existsSync(path.join(base, 'relative-ws', 'TASK-LEDGER.json')), true);
});

test('WS574 npm submit script and exported workspace resolver enforce isolation', (t) => {
  const base = tmpRoot(t);
  const taskFile = writeTask(base, 'task.json', minimalTask());
  const workspace = path.join(base, 'npm-ws');
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:submit', '--', '--task', taskFile, '--workspace', workspace, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(JSON.parse(r.stdout).status, 'SUBMITTED');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:submit'], 'node m0.5/project-control/local-task-submit.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws574-isolated-submission\.test\.mjs/);

  assert.equal(resolveIsolatedWorkspace(path.join(base, 'ok-ws')).ok, true);
  assert.equal(resolveIsolatedWorkspace(ROOT).error.code, 'WORKSPACE_INSIDE_REPO');
  assert.equal(resolveIsolatedWorkspace(path.join(ROOT, 'm0.5/project-control')).error.code, 'WORKSPACE_INSIDE_REPO');
  assert.equal(resolveIsolatedWorkspace('/').error.code, 'WORKSPACE_TOO_BROAD');
});
