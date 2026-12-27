import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { TaskBoard, validateBoard } from '../task-board.mjs';
import { exportIsolatedTask } from '../local-task-export.mjs';
import { validateImportPackage, importPackageFile } from '../local-task-import.mjs';

// WS578 (CAI-GRANT-P2-WS578-ISOLATED-TASK-IMPORT): all-or-nothing import of
// a WS577 export package into an isolated TaskBoard workspace through the
// existing locked/atomic TaskBoard persistence. Nothing is overwritten and
// nothing is claimed, authorized, dispatched, or executed.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-import.mjs');
const EXPORT_CLI = path.join(ROOT, 'm0.5/project-control/local-task-export.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws578-import-'));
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
    task_id: 'T-1', title: 'Import task', description: 'Import task description', work_package: 'WP',
    priority: 'P2', kind: 'documentation', task_class: 'LIGHT', risk_level: 'LOW',
    estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null, source: 'local-intake',
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: {},
    lease_id: null, lease_expires_at: null, heartbeat_at: null, fencing_token: 0,
    attempt_count: 0, checkpoint: null, acceptance_criteria: 'acceptance text',
    outputs: [], evidence: [], tests: [], created_at: ts, updated_at: ts, completed_at: null,
    state: 'CREATED', legacy_state: 'CREATED', history: [], handler: null, max_retries: 2,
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
    row({ task_id: 'D', description: 'leaf dep', state: 'DONE_VERIFIED', completed_at: now() }),
    row({ task_id: 'B', description: 'dep b', state: 'RUNNING', dependencies: ['D'], lease_id: 'lease-x', lease_expires_at: new Date(Date.now() + 60000).toISOString(), attempt_count: 2 }),
    row({ task_id: 'C', description: 'dep c', state: 'FAILED', dependencies: ['D'] }),
    row({ task_id: 'A', description: 'root task', state: 'CREATED', dependencies: ['B', 'C'] }),
  ];
}
function exportPackage(sourceWs, taskId, includeDependencies) {
  const result = exportIsolatedTask({ workspacePath: sourceWs, taskId, includeDependencies });
  assert.equal(result.ok, true, JSON.stringify(result.error || {}));
  return result.export;
}
function writePackage(dir, name, pkg) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, typeof pkg === 'string' ? pkg : JSON.stringify(pkg, null, 2));
  return p;
}
function loadBoard(workspace) {
  return new TaskBoard(path.join(workspace, 'TASK-LEDGER.json')).load();
}
function minimalPackage(over = {}) {
  return {
    ok: true,
    schema: 'cai-isolated-task-export-v1',
    export_schema_version: 1,
    mode: 'task_export',
    read_only: true,
    workspace: '/somewhere/else',
    ledger_path: '/somewhere/else/TASK-LEDGER.json',
    authorization: { required: true, granted: false, decision: 'NOT_GRANTED', reason: 'x' },
    task: {
      task_id: 'PKG-1', title: 'Pkg task', description: 'Pkg description', priority: 'P2',
      state: 'DONE_VERIFIED', kind: 'documentation', task_class: 'LIGHT', work_package: 'WP',
      assigned_to: 'AUTO', risk_level: 'LOW', acceptance_criteria: 'stored',
      dependencies: [], required_capabilities: [], required_tools: [], required_model_capabilities: [],
      resource_requirements: {}, estimated_duration_min: 5, estimated_duration_max: 30,
      handler: null, max_retries: 2, source: 'local-intake', created_at: now(), updated_at: now(),
      readiness: { readiness: 'READY_FOR_REVIEW', checks: [], reasons: [], indeterminate_fields: [] },
    },
    dependencies: [],
    dependency_closure: { included: false, root_task_id: 'PKG-1', task_ids: ['PKG-1'], count: 1 },
    readiness: { readiness: 'READY_FOR_REVIEW' },
    ...over,
  };
}

test('WS578 closure package round-trips into a fresh isolated workspace, reset to CREATED', (t) => {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source');
  writeBoard(sourceWs, graphBoard());
  const pkg = exportPackage(sourceWs, 'A', true);
  const pkgFile = writePackage(base, 'export.json', pkg);
  const targetWs = path.join(base, 'target');
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
  const pkgBefore = shaFile(pkgFile);

  const direct = importPackageFile({ filePath: pkgFile, workspacePath: targetWs, cwd: ROOT });
  assert.equal(direct.ok, true, JSON.stringify(direct.error || {}));
  assert.equal(direct.import.status, 'IMPORTED');
  assert.equal(direct.import.ledger_created, true);
  assert.deepEqual(direct.import.imported_task_ids, ['A', 'B', 'D', 'C']);
  assert.equal(direct.import.authorization.decision, 'NOT_GRANTED');
  assert.equal(direct.import.authorization.granted, false);
  assert.equal(direct.import.claimed, false);
  assert.equal(direct.import.dispatched, false);
  assert.equal(direct.import.executed, false);
  // After import, B/C are CREATED (not DONE_VERIFIED), so root readiness is BLOCKED.
  assert.equal(direct.import.readiness.readiness, 'BLOCKED');

  const ledger = loadBoard(targetWs);
  assert.equal(ledger.schema, 'cai-task-board-v2');
  assert.deepEqual(ledger.tasks.map(x => x.task_id), ['A', 'B', 'D', 'C']);
  assert.equal(validateBoard(ledger).ok, true);
  for (const r of ledger.tasks) {
    assert.equal(r.state, 'CREATED', r.task_id);
    assert.equal(r.owner, null);
    assert.equal(r.lease_id, null);
    assert.equal(r.attempt_count, 0);
    assert.deepEqual(r.evidence, []);
    assert.equal(r.completed_at, null);
    assert.equal(r.history.at(-1).event, 'IMPORTED');
  }
  const byId = new Map(ledger.tasks.map(x => [x.task_id, x]));
  assert.equal(byId.get('B').history.at(-1).source_state, 'RUNNING');
  assert.equal(byId.get('D').history.at(-1).source_state, 'DONE_VERIFIED');
  assert.deepEqual(byId.get('A').dependencies, ['B', 'C']);
  assert.equal(byId.get('A').description, 'root task');
  assert.equal(shaFile(pkgFile), pkgBefore);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);

  // Human + JSON via CLI on a second root-only package.
  const rootPkgFile = writePackage(base, 'root-export.json', exportPackage(sourceWs, 'D', false));
  const target2 = path.join(base, 'target2');
  const human = runCli(['--workspace', target2, '--file', rootPkgFile]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /LOCAL_TASK_IMPORT: PASS \(imported to isolated workspace; not claimed\/dispatched\)/);
  assert.match(human.stdout, /Imported tasks: 1 \(D\)/);
  assert.match(human.stdout, /Root readiness after import: READY_FOR_REVIEW/);
});

test('WS578 root-only package can use dependencies already present in the target', (t) => {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source');
  writeBoard(sourceWs, [
    row({ task_id: 'PARENT', state: 'DONE_VERIFIED' }),
    row({ task_id: 'CHILD', dependencies: ['PARENT'] }),
  ]);
  const targetWs = path.join(base, 'target');

  const parentFile = writePackage(base, 'parent.json', exportPackage(sourceWs, 'PARENT', false));
  const childFile = writePackage(base, 'child.json', exportPackage(sourceWs, 'CHILD', false));
  assert.equal(runCli(['--workspace', targetWs, '--file', parentFile]).status, 0);
  const r = runCli(['--workspace', targetWs, '--file', childFile, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const imp = JSON.parse(r.stdout);
  assert.deepEqual(imp.imported_task_ids, ['CHILD']);
  assert.equal(imp.ledger_created, false);
  assert.equal(imp.closure_included, false);
  assert.deepEqual(loadBoard(targetWs).tasks.map(x => x.task_id), ['PARENT', 'CHILD']);
});

test('WS578 missing dependency fails before writing anything (no workspace/ledger created)', (t) => {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source');
  writeBoard(sourceWs, [row({ task_id: 'CHILD', dependencies: ['PARENT'] })]);
  // Handcraft a board with a dangling dep by writing the ledger directly is
  // blocked by validateBoard in export, so build the package manually.
  const pkg = minimalPackage();
  pkg.task.task_id = 'CHILD';
  pkg.task.dependencies = ['PARENT'];
  pkg.dependency_closure = { included: false, root_task_id: 'CHILD', task_ids: ['CHILD'], count: 1 };
  const pkgFile = writePackage(base, 'child.json', pkg);
  const targetWs = path.join(base, 'target');

  const r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DEPENDENCY_MISSING/);
  assert.equal(r.stdout, '');
  assert.equal(fs.existsSync(path.join(targetWs, 'TASK-LEDGER.json')), false);
  assert.equal(fs.existsSync(targetWs), false);
});

test('WS578 duplicate IDs (target and in-package) are rejected without overwrite or mutation', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  const ledgerPath = writeBoard(targetWs, [row({ task_id: 'PKG-1', description: 'original row' })]);
  const before = shaFile(ledgerPath);

  const pkgFile = writePackage(base, 'pkg.json', minimalPackage());
  const r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /DUPLICATE_TASK_ID/);
  assert.equal(shaFile(ledgerPath), before);
  assert.equal(loadBoard(targetWs).tasks[0].description, 'original row');

  const dupPkg = minimalPackage();
  dupPkg.dependencies = [structuredClone(dupPkg.task)];
  dupPkg.dependency_closure = { included: true, root_task_id: 'PKG-1', task_ids: ['PKG-1', 'PKG-1'], count: 2 };
  const checked = validateImportPackage(dupPkg);
  assert.equal(checked.ok, false);
  assert.match(checked.errors.map(e => e.code).join(','), /DUPLICATE|PACKAGE_DUPLICATE/);
});

test('WS578 closure integrity: cycle, missing transitive dep and unreachable tasks fail closed', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');

  const cyclic = minimalPackage();
  cyclic.task.task_id = 'X';
  cyclic.task.dependencies = ['Y'];
  cyclic.dependencies = [{ ...structuredClone(cyclic.task), task_id: 'Y', dependencies: ['X'] }];
  cyclic.dependency_closure = { included: true, root_task_id: 'X', task_ids: ['X', 'Y'], count: 2 };
  const cf = writePackage(base, 'cyclic.json', cyclic);
  let r = runCli(['--workspace', targetWs, '--file', cf, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PACKAGE_DEPENDENCY_CYCLE/);
  assert.equal(fs.existsSync(targetWs), false);

  const missing = minimalPackage();
  missing.task.task_id = 'X';
  missing.task.dependencies = ['Y'];
  missing.dependencies = [{ ...structuredClone(missing.task), task_id: 'Y', dependencies: ['GONE'] }];
  missing.dependency_closure = { included: true, root_task_id: 'X', task_ids: ['X', 'Y'], count: 2 };
  const mf = writePackage(base, 'missing.json', missing);
  r = runCli(['--workspace', targetWs, '--file', mf, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /PACKAGE_DEPENDENCY_MISSING/);
  assert.equal(fs.existsSync(targetWs), false);

  const extra = minimalPackage();
  extra.dependencies = [{ ...structuredClone(extra.task), task_id: 'EXTRA', dependencies: [] }];
  extra.dependency_closure = { included: true, root_task_id: 'PKG-1', task_ids: ['PKG-1', 'EXTRA'], count: 2 };
  const ef = writePackage(base, 'extra.json', extra);
  r = runCli(['--workspace', targetWs, '--file', ef, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /CLOSURE_MISMATCH/);
  assert.equal(fs.existsSync(targetWs), false);
});

test('WS578 package validation rejects wrong schema, auth claims, operational fields and bad handler/fields', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  const cases = [];
  const wrongVersion = minimalPackage({ export_schema_version: 2 });
  cases.push(['wrong-version.json', wrongVersion, /PACKAGE_SCHEMA_UNSUPPORTED/]);
  const wrongSchema = minimalPackage({ schema: 'other-v1' });
  cases.push(['wrong-schema.json', wrongSchema, /PACKAGE_SCHEMA_UNSUPPORTED/]);
  const authClaim = minimalPackage({ authorization: { required: true, granted: true, decision: 'ALLOW' } });
  cases.push(['auth.json', authClaim, /FORBIDDEN_AUTHORIZATION_CLAIM/]);
  const lease = minimalPackage();
  lease.task.lease_id = LEASE_X;
  cases.push(['lease.json', lease, /FORBIDDEN_FIELD/]);
  const badHandler = minimalPackage();
  badHandler.task.handler = 'node.test.file';
  badHandler.task.test_file = '/etc/passwd';
  cases.push(['handler.json', badHandler, /MALFORMED_PLAN_ITEM_PARAM/]);
  const noAcc = minimalPackage();
  delete noAcc.task.acceptance_criteria;
  cases.push(['noacc.json', noAcc, /MISSING_FIELD/]);
  const unknownTop = minimalPackage({ surprise: 1 });
  cases.push(['unknown.json', unknownTop, /UNKNOWN_FIELD/]);

  for (const [name, pkg, pattern] of cases) {
    const f = writePackage(base, name, pkg);
    const r = runCli(['--workspace', targetWs, '--file', f, '--json']);
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, pattern, name);
    assert.equal(r.stdout, '', name);
    assert.equal(fs.existsSync(targetWs), false, name);
  }
});
const LEASE_X = 'lease-secret-do-not-import';

test('WS578 corrupt JSON, missing package, wrong extension and operational source path fail closed', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  const corrupt = writePackage(base, 'broken.json', '{nope');
  let r = runCli(['--workspace', targetWs, '--file', corrupt, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INVALID_JSON/);

  r = runCli(['--workspace', targetWs, '--file', path.join(base, 'nope.json'), '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INPUT_NOT_FOUND/);

  const txt = writePackage(base, 'pkg.txt', minimalPackage());
  r = runCli(['--workspace', targetWs, '--file', txt, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /INPUT_FILE_MUST_BE_JSON/);

  const beforeProtected = hashTripwire(LEDGER, 'ledger');
  r = runCli(['--workspace', targetWs, '--file', LEDGER, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /OPERATIONAL_PATH_REJECTED/);
  assert.equal(hashTripwire(LEDGER, 'ledger'), beforeProtected);
  assert.equal(fs.existsSync(targetWs), false);
});

test('WS578 corrupt/unsupported/invalid target ledger fails closed byte-identical', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  fs.mkdirSync(targetWs, { recursive: true });
  const ledgerPath = path.join(targetWs, 'TASK-LEDGER.json');
  const pkgFile = writePackage(base, 'pkg.json', minimalPackage());

  fs.writeFileSync(ledgerPath, '{corrupt');
  let before = shaFile(ledgerPath);
  let r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ISOLATED_LEDGER_CORRUPT/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', tasks: [] }));
  before = shaFile(ledgerPath);
  r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ISOLATED_LEDGER_SCHEMA_UNSUPPORTED/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(),
    tasks: [row({ task_id: 'BAD', priority: 'P9' })],
  }));
  before = shaFile(ledgerPath);
  r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ISOLATED_LEDGER_INVALID/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS578 workspace confinement rejects repo, supervisor-state and ledger symlink targets', (t) => {
  const base = tmpRoot(t);
  const pkgFile = writePackage(base, 'pkg.json', minimalPackage());

  const inRepoWs = path.join(ROOT, '.ws578-reject-ws');
  try {
    const r1 = runCli(['--workspace', inRepoWs, '--file', pkgFile, '--json']);
    assert.equal(r1.status, 1);
    assert.match(r1.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally { fs.rmSync(inRepoWs, { recursive: true, force: true }); }

  const r2 = runCli(['--workspace', path.join(base, 'supervisor-state', 'ws'), '--file', pkgFile, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /WORKSPACE_OPERATIONAL_PATH/);

  const linkWs = path.join(base, 'link-ledger');
  fs.mkdirSync(linkWs, { recursive: true });
  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks: [] }));
  fs.symlinkSync(outside, path.join(linkWs, 'TASK-LEDGER.json'), 'file');
  const beforeOutside = shaFile(outside);
  const r3 = runCli(['--workspace', linkWs, '--file', pkgFile, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /ISOLATED_LEDGER_SYMLINK_REJECTED/);
  assert.equal(shaFile(outside), beforeOutside);
});

test('WS578 handler params (flat and nested) survive import; secret text is redacted in storage', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  const pkg = minimalPackage();
  pkg.task.task_id = 'H-1';
  pkg.task.handler = 'hashes.verify';
  pkg.task.files = ['docs/LOCAL-MVP-HANDOFF.md'];
  pkg.task.expected_hashes = { 'docs/LOCAL-MVP-HANDOFF.md': 'D'.repeat(64) };
  pkg.task.description = `leak ${SECRET}`;
  pkg.dependency_closure = { included: false, root_task_id: 'H-1', task_ids: ['H-1'], count: 1 };
  const pkgFile = writePackage(base, 'handler.json', pkg);

  const r = runCli(['--workspace', targetWs, '--file', pkgFile, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.equal(r.stdout.includes(SECRET), false);
  const stored = loadBoard(targetWs).tasks[0];
  assert.equal(stored.handler, 'hashes.verify');
  assert.deepEqual(stored.files, ['docs/LOCAL-MVP-HANDOFF.md']);
  assert.equal(stored.expected_hashes['docs/LOCAL-MVP-HANDOFF.md'], 'd'.repeat(64));
  assert.equal(stored.description.includes(SECRET), false);
  const raw = fs.readFileSync(path.join(targetWs, 'TASK-LEDGER.json'), 'utf8');
  assert.equal(raw.includes(SECRET), false);
});

test('WS578 concurrent imports of one package serialize: exactly one succeeds', async (t) => {
  const base = tmpRoot(t);
  const sourceWs = path.join(base, 'source');
  writeBoard(sourceWs, graphBoard());
  const pkgFile = writePackage(base, 'export.json', exportPackage(sourceWs, 'A', true));
  const targetWs = path.join(base, 'target');

  const [a, b] = await Promise.all([
    runCliAsync(['--workspace', targetWs, '--file', pkgFile, '--json']),
    runCliAsync(['--workspace', targetWs, '--file', pkgFile, '--json']),
  ]);
  assert.deepEqual([a.code, b.code].sort(), [0, 1]);
  const loser = a.code !== 0 ? a : b;
  assert.match(loser.stderr, /DUPLICATE_TASK_ID/);
  const ledger = loadBoard(targetWs);
  assert.deepEqual(ledger.tasks.map(x => x.task_id), ['A', 'B', 'D', 'C']);
  assert.equal(validateBoard(ledger).ok, true);
});

test('WS578 usage errors exit 2, help exits 0, source has no execution API, npm script wired', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:import/);
  for (const args of [
    [],
    ['--workspace', '/tmp/x'],
    ['--file', '/tmp/x.json'],
    ['--workspace'],
    ['--file'],
    ['--workspace', '/tmp/x', '--file', '/tmp/x.json', '--bogus'],
    ['--workspace', '/tmp/x', '--file', '/tmp/x.json', 'positional'],
  ]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }

  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /\.claim\(|\.recordEvent\(|migrateIfNeeded\(|runCoordinatorCycle|defaultAuthorizeDispatch|makeOpenCodeExecutor/);
  assert.match(src, /board\.withLock/);
  assert.match(src, /board\.save\(ledger\)/);
  assert.match(src, /validateBoard\(ledger\)/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:import'], 'node m0.5/project-control/local-task-import.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws578-isolated-task-import\.test\.mjs/);
});

test('WS578 npm import script runs the CLI end to end', (t) => {
  const base = tmpRoot(t);
  const targetWs = path.join(base, 'target');
  const pkgFile = writePackage(base, 'pkg.json', minimalPackage());
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:import', '--', '--workspace', targetWs, '--file', pkgFile, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const imp = JSON.parse(r.stdout);
  assert.equal(imp.schema, 'cai-isolated-task-import-v1');
  assert.deepEqual(imp.imported_task_ids, ['PKG-1']);
  // Source state DONE_VERIFIED is never trusted: stored row is CREATED.
  const stored = loadBoard(targetWs).tasks[0];
  assert.equal(stored.state, 'CREATED');
  assert.equal(stored.completed_at, null);
});
