import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { evaluateTaskReadiness } from '../local-task-readiness.mjs';

// WS576 (CAI-GRANT-P2-WS576-READINESS-CHECK): offline readiness of stored
// isolated-board data only. Capability/resource sufficiency is never
// guessed without a trusted worker inventory, and authorization is never
// evaluated or granted by this command.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-task-readiness.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const SECRET = 'sk-1234567890SECRETVALUE';
const FORBIDDEN_RESULT_WORDS = /AUTHORIZED|ALLOW|DISPATCHABLE|EXECUTABLE/i;

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws576-check-'));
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
// A row with no requirements at all: every offline check can pass.
function readyRow(over = {}) {
  const ts = now();
  return {
    task_id: 'T-1', title: 'Task one', description: 'Task one description', work_package: 'WP',
    priority: 'P2', kind: 'documentation', task_class: 'LIGHT',
    estimated_duration_min: 5, estimated_duration_max: 30, actual_duration: null,
    dependencies: [], assigned_to: 'AUTO', owner: null,
    required_capabilities: [], required_tools: [], required_model_capabilities: [],
    resource_requirements: {},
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
function checkOf(result, name) {
  return result.checks.find(c => c.check === name);
}
function assertCleanOutput(text) {
  assert.equal(FORBIDDEN_RESULT_WORDS.test(text), false, `readiness output used a forbidden result word: ${text}`);
}

test('WS576 task with no dependencies and no requirements is READY_FOR_REVIEW', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [readyRow()]);
  const before = shaFile(ledgerPath);
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  const json = runCli(['--workspace', ws, '--task', 'T-1', '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  assertCleanOutput(json.stdout);
  const report = JSON.parse(json.stdout);
  assert.equal(report.schema, 'cai-local-readiness-check-v1');
  assert.equal(report.mode, 'readiness_check');
  assert.equal(report.read_only, true);
  assert.equal(report.authorization.decision, 'NOT_GRANTED');
  assert.equal(report.authorization.granted, false);
  assert.equal(report.task.readiness, 'READY_FOR_REVIEW');
  assert.deepEqual(report.task.checks.map(c => c.check), ['schema', 'dependencies', 'capabilities', 'resources', 'handler']);
  assert.ok(report.task.checks.every(c => c.status === 'PASS'));
  assert.deepEqual(report.task.indeterminate_fields, []);
  assert.equal(report.task.authorization.decision, 'NOT_GRANTED');

  const human = runCli(['--workspace', ws, '--task', 'T-1']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assertCleanOutput(human.stdout);
  assert.match(human.stdout, /Readiness: READY_FOR_REVIEW/);
  assert.match(human.stdout, /- dependencies: PASS/);
  assert.match(human.stdout, /Authorization: NOT_GRANTED/);

  assert.equal(shaFile(ledgerPath), before);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS576 dependencies: DONE_VERIFIED passes; CREATED/CLAIMED/RUNNING/FAILED and missing block', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const states = ['DONE_VERIFIED', 'CREATED', 'CLAIMED', 'RUNNING', 'FAILED'];
  const tasks = states.map(s => readyRow({ task_id: `DEP-${s}`, description: `dep ${s}`, state: s }));
  tasks.push(readyRow({ task_id: 'CHILD', description: 'child task', dependencies: [...states.map(s => `DEP-${s}`), 'DEP-GONE'] }));
  const ledgerPath = writeBoard(ws, tasks);
  const before = shaFile(ledgerPath);

  const r = runCli(['--workspace', ws, '--task', 'CHILD', '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assertCleanOutput(r.stdout);
  const child = JSON.parse(r.stdout).task;
  assert.equal(child.readiness, 'BLOCKED');
  const depCheck = checkOf(child, 'dependencies');
  assert.equal(depCheck.status, 'BLOCKED');
  assert.deepEqual(depCheck.dependencies.map(d => [d.task_id, d.present, d.state, d.done_verified]), [
    ['DEP-DONE_VERIFIED', true, 'DONE_VERIFIED', true],
    ['DEP-CREATED', true, 'CREATED', false],
    ['DEP-CLAIMED', true, 'CLAIMED', false],
    ['DEP-RUNNING', true, 'RUNNING', false],
    ['DEP-FAILED', true, 'FAILED', false],
    ['DEP-GONE', false, null, false],
  ]);
  const codes = depCheck.reasons.map(x => x.code);
  assert.equal(codes.filter(c => c === 'DEPENDENCY_NOT_DONE').length, 4);
  assert.equal(codes.filter(c => c === 'DEPENDENCY_MISSING').length, 1);
  assert.equal(shaFile(ledgerPath), before);

  // All deps DONE_VERIFIED -> dependency check passes.
  const ws2 = path.join(base, 'ws2');
  writeBoard(ws2, [
    readyRow({ task_id: 'P1', state: 'DONE_VERIFIED' }),
    readyRow({ task_id: 'C1', dependencies: ['P1'] }),
  ]);
  const ok = runCli(['--workspace', ws2, '--task', 'C1', '--json']);
  assert.equal(ok.status, 0, ok.stderr || ok.stdout);
  const okChild = JSON.parse(ok.stdout).task;
  assert.equal(checkOf(okChild, 'dependencies').status, 'PASS');
  assert.equal(okChild.readiness, 'READY_FOR_REVIEW');
});

test('WS576 list mode aggregates READY_FOR_REVIEW, BLOCKED and NOT_EVALUATED per task', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [
    readyRow({ task_id: 'READY-1' }),
    readyRow({ task_id: 'BLOCKED-1', dependencies: ['GONE'] }),
    readyRow({ task_id: 'UNKNOWN-1', required_capabilities: ['read'] }),
  ]);
  const r = runCli(['--workspace', ws, '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const report = JSON.parse(r.stdout);
  assert.equal(report.count, 3);
  assert.deepEqual(report.tasks.map(x => [x.task_id, x.readiness]), [
    ['READY-1', 'READY_FOR_REVIEW'],
    ['BLOCKED-1', 'BLOCKED'],
    ['UNKNOWN-1', 'NOT_EVALUATED'],
  ]);
  const human = runCli(['--workspace', ws]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assertCleanOutput(human.stdout);
  assert.match(human.stdout, /READY-1 \| READY_FOR_REVIEW/);
  assert.match(human.stdout, /BLOCKED-1 \| BLOCKED/);
  assert.match(human.stdout, /UNKNOWN-1 \| NOT_EVALUATED/);
});

test('WS576 BLOCKED takes precedence over NOT_EVALUATED while indeterminate fields remain listed', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [readyRow({
    task_id: 'MIXED', dependencies: ['GONE'], required_capabilities: ['read'],
    resource_requirements: { ram_mb: 64 },
  })]);
  const r = runCli(['--workspace', ws, '--task', 'MIXED', '--json']);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const result = JSON.parse(r.stdout).task;
  assert.equal(result.readiness, 'BLOCKED');
  assert.equal(checkOf(result, 'dependencies').status, 'BLOCKED');
  assert.equal(checkOf(result, 'capabilities').status, 'NOT_EVALUATED');
  assert.equal(checkOf(result, 'resources').status, 'NOT_EVALUATED');
  assert.ok(result.indeterminate_fields.includes('required_capabilities'));
  assert.ok(result.indeterminate_fields.includes('resource_requirements'));
});

test('WS576 capabilities/tools/model: requirements without inventory are NOT_EVALUATED; invalid values BLOCKED', (t) => {
  const withCaps = evaluateTaskReadiness(readyRow({ required_capabilities: ['read'] }), new Map());
  assert.equal(checkOf(withCaps, 'capabilities').status, 'NOT_EVALUATED');
  assert.equal(withCaps.readiness, 'NOT_EVALUATED');
  assert.deepEqual(withCaps.indeterminate_fields, ['required_capabilities']);
  assert.equal(checkOf(withCaps, 'capabilities').reasons[0].code, 'NO_WORKER_INVENTORY');

  const withTools = evaluateTaskReadiness(readyRow({ required_tools: ['node'] }), new Map());
  assert.equal(checkOf(withTools, 'capabilities').status, 'NOT_EVALUATED');
  assert.ok(withTools.indeterminate_fields.includes('required_tools'));

  const withModel = evaluateTaskReadiness(readyRow({ required_model_capabilities: ['fast'] }), new Map());
  assert.equal(checkOf(withModel, 'capabilities').status, 'NOT_EVALUATED');
  assert.ok(withModel.indeterminate_fields.includes('required_model_capabilities'));

  const none = evaluateTaskReadiness(readyRow(), new Map());
  assert.equal(checkOf(none, 'capabilities').status, 'PASS');

  const unknownCap = evaluateTaskReadiness(readyRow({ required_capabilities: ['bogus-capability'] }), new Map());
  assert.equal(checkOf(unknownCap, 'capabilities').status, 'BLOCKED');
  assert.equal(unknownCap.readiness, 'BLOCKED');
  assert.equal(checkOf(unknownCap, 'capabilities').reasons[0].code, 'UNKNOWN_CAPABILITY');
  assertCleanOutput(JSON.stringify(unknownCap));

  const badType = evaluateTaskReadiness(readyRow({ required_tools: 'node' }), new Map());
  assert.equal(checkOf(badType, 'capabilities').status, 'BLOCKED');
});

test('WS576 resources: positive requirements need inventory; absent is NOT_EVALUATED; invalid BLOCKED; empty PASS', () => {
  const positive = evaluateTaskReadiness(readyRow({ resource_requirements: { ram_mb: 64, cpu_cores: 1, disk_mb: 16 } }), new Map());
  assert.equal(checkOf(positive, 'resources').status, 'NOT_EVALUATED');
  assert.equal(positive.readiness, 'NOT_EVALUATED');
  assert.deepEqual(positive.indeterminate_fields, ['resource_requirements']);

  const empty = evaluateTaskReadiness(readyRow({ resource_requirements: {} }), new Map());
  assert.equal(checkOf(empty, 'resources').status, 'PASS');

  const zeros = evaluateTaskReadiness(readyRow({ resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 } }), new Map());
  assert.equal(checkOf(zeros, 'resources').status, 'PASS');

  const absentRow = readyRow();
  delete absentRow.resource_requirements;
  const absent = evaluateTaskReadiness(absentRow, new Map());
  assert.equal(checkOf(absent, 'resources').status, 'NOT_EVALUATED');
  assert.equal(checkOf(absent, 'resources').reasons[0].code, 'MISSING_RESOURCE_REQUIREMENTS');

  const negative = evaluateTaskReadiness(readyRow({ resource_requirements: { ram_mb: -1 } }), new Map());
  assert.equal(checkOf(negative, 'resources').status, 'BLOCKED');
  assert.equal(checkOf(negative, 'resources').reasons[0].code, 'INVALID_RESOURCE_VALUE');

  const unknownKey = evaluateTaskReadiness(readyRow({ resource_requirements: { gpu: 2 } }), new Map());
  assert.equal(checkOf(unknownKey, 'resources').status, 'BLOCKED');
  assert.equal(checkOf(unknownKey, 'resources').reasons[0].code, 'UNKNOWN_RESOURCE_FIELD');
});

test('WS576 schema fields: missing description/acceptance, bad class, duplicates and self-dep', () => {
  const noDesc = readyRow();
  delete noDesc.description;
  delete noDesc.title;
  assert.equal(checkOf(evaluateTaskReadiness(noDesc, new Map()), 'schema').status, 'BLOCKED');

  const noAcc = readyRow();
  delete noAcc.acceptance_criteria;
  const noAccResult = evaluateTaskReadiness(noAcc, new Map());
  assert.equal(checkOf(noAccResult, 'schema').status, 'BLOCKED');
  assert.ok(noAccResult.reasons.some(r => r.field === 'acceptance_criteria'));

  const unknownClass = evaluateTaskReadiness(readyRow({ task_class: 'UNKNOWN' }), new Map());
  assert.equal(checkOf(unknownClass, 'schema').status, 'NOT_EVALUATED');
  assert.equal(unknownClass.readiness, 'NOT_EVALUATED');
  assert.ok(unknownClass.indeterminate_fields.includes('task_class'));

  const badClass = evaluateTaskReadiness(readyRow({ task_class: 'HUGE' }), new Map());
  assert.equal(checkOf(badClass, 'schema').status, 'BLOCKED');

  const dupDep = evaluateTaskReadiness(readyRow({ dependencies: ['A', 'A'] }), new Map([['A', readyRow({ task_id: 'A', state: 'DONE_VERIFIED' })]]));
  assert.equal(checkOf(dupDep, 'schema').status, 'BLOCKED');
  assert.ok(dupDep.reasons.some(r => r.code === 'DUPLICATE_DEPENDENCY'));

  const selfDep = evaluateTaskReadiness(readyRow({ dependencies: ['T-1'] }), new Map());
  assert.equal(checkOf(selfDep, 'schema').status, 'BLOCKED');
  assert.ok(selfDep.reasons.some(r => r.code === 'SELF_DEPENDENCY'));

  const badRange = evaluateTaskReadiness(readyRow({ estimated_duration_min: 90, estimated_duration_max: 10 }), new Map());
  assert.equal(checkOf(badRange, 'schema').status, 'BLOCKED');

  const badAssign = evaluateTaskReadiness(readyRow({ assigned_to: 'MOON' }), new Map());
  assert.equal(checkOf(badAssign, 'schema').status, 'BLOCKED');
});

test('WS576 handler metadata: valid params PASS; bad paths/names/param-like keys BLOCKED', () => {
  const good = evaluateTaskReadiness(readyRow({
    task_id: 'H-OK', handler: 'hashes.verify',
    files: ['docs/LOCAL-MVP-HANDOFF.md'],
    expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'a'.repeat(64) },
  }), new Map());
  assert.equal(checkOf(good, 'handler').status, 'PASS');
  assert.equal(good.readiness, 'READY_FOR_REVIEW');

  const goodNested = evaluateTaskReadiness(readyRow({
    task_id: 'H-NESTED', handler: 'node.test.file',
    handler_params: { test_file: 'm0.5/project-control/tests/task-board.test.mjs' },
  }), new Map());
  assert.equal(checkOf(goodNested, 'handler').status, 'PASS');

  const badPath = evaluateTaskReadiness(readyRow({
    task_id: 'H-BAD', handler: 'node.test.file', test_file: '/etc/passwd',
  }), new Map());
  assert.equal(checkOf(badPath, 'handler').status, 'BLOCKED');
  assert.equal(badPath.readiness, 'BLOCKED');

  const badHash = evaluateTaskReadiness(readyRow({
    task_id: 'H-HASH', handler: 'hashes.verify',
    expected_hashes: { 'docs/LOCAL-MVP-HANDOFF.md': 'not-a-hash' },
  }), new Map());
  assert.equal(checkOf(badHash, 'handler').status, 'BLOCKED');

  const badName = evaluateTaskReadiness(readyRow({ task_id: 'H-NAME', handler: 'has space' }), new Map());
  assert.equal(checkOf(badName, 'handler').status, 'BLOCKED');

  const paramLike = evaluateTaskReadiness(readyRow({ task_id: 'H-PARAM', handler: 'general', testfile: 'x.mjs' }), new Map());
  assert.equal(checkOf(paramLike, 'handler').status, 'BLOCKED');
  assert.ok(paramLike.reasons.some(r => r.code === 'UNKNOWN_PLAN_ITEM_PARAM'));

  const none = evaluateTaskReadiness(readyRow(), new Map());
  assert.equal(checkOf(none, 'handler').status, 'PASS');
});

test('WS576 task not found, corrupt board, unsupported schema and invalid board fail closed', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [readyRow()]);
  let before = shaFile(ledgerPath);

  const missing = runCli(['--workspace', ws, '--task', 'NOPE', '--json']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /TASK_NOT_FOUND/);
  assert.equal(missing.stdout, '');
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, '{corrupt');
  before = shaFile(ledgerPath);
  const corrupt = runCli(['--workspace', ws, '--json']);
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /BOARD_CORRUPT/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({ version: '1.0', tasks: [] }));
  before = shaFile(ledgerPath);
  const legacy = runCli(['--workspace', ws, '--json']);
  assert.equal(legacy.status, 1);
  assert.match(legacy.stderr, /BOARD_SCHEMA_UNSUPPORTED/);
  assert.equal(shaFile(ledgerPath), before);

  fs.writeFileSync(ledgerPath, JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(),
    tasks: [readyRow({ task_id: 'BAD', priority: 'P9' })],
  }));
  before = shaFile(ledgerPath);
  const invalid = runCli(['--workspace', ws, '--json']);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /BOARD_INVALID/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS576 workspace confinement reuses WS574/575 guards and creates nothing', (t) => {
  const base = tmpRoot(t);
  const missingWs = path.join(base, 'missing');
  const r1 = runCli(['--workspace', missingWs, '--json']);
  assert.equal(r1.status, 1);
  assert.match(r1.stderr, /WORKSPACE_NOT_FOUND/);
  assert.equal(fs.existsSync(missingWs), false);

  const emptyWs = path.join(base, 'empty');
  fs.mkdirSync(emptyWs);
  const r2 = runCli(['--workspace', emptyWs, '--json']);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /LEDGER_NOT_FOUND/);
  assert.deepEqual(fs.readdirSync(emptyWs), []);

  const inRepoWs = path.join(ROOT, '.ws576-reject-ws');
  try {
    const r3 = runCli(['--workspace', inRepoWs, '--json']);
    assert.equal(r3.status, 1);
    assert.match(r3.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally { fs.rmSync(inRepoWs, { recursive: true, force: true }); }

  const r4 = runCli(['--workspace', path.join(base, 'supervisor-state', 'ws'), '--json']);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /WORKSPACE_OPERATIONAL_PATH/);

  const r5 = runCli(['--workspace', '/', '--json']);
  assert.equal(r5.status, 1);
  assert.match(r5.stderr, /WORKSPACE_TOO_BROAD/);

  const linkWs = path.join(base, 'link-ledger');
  fs.mkdirSync(linkWs, { recursive: true });
  const outside = path.join(base, 'outside.json');
  fs.writeFileSync(outside, JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: now(), tasks: [] }));
  fs.symlinkSync(outside, path.join(linkWs, 'TASK-LEDGER.json'), 'file');
  const beforeOutside = shaFile(outside);
  const r6 = runCli(['--workspace', linkWs, '--json']);
  assert.equal(r6.status, 1);
  assert.match(r6.stderr, /ISOLATED_LEDGER_SYMLINK_REJECTED/);
  assert.equal(shaFile(outside), beforeOutside);
});

test('WS576 secret-like text is redacted from readiness output', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  writeBoard(ws, [readyRow({
    task_id: 'SECRET-1',
    description: `leak ${SECRET}`,
    acceptance_criteria: `token Bearer ${SECRET}`,
    dependencies: [`DEP-${SECRET}`],
  })]);
  const human = runCli(['--workspace', ws, '--task', 'SECRET-1']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assertCleanOutput(human.stdout);
  assert.equal(human.stdout.includes(SECRET), false);
  assert.match(human.stdout, /REDACTED/);
  const json = runCli(['--workspace', ws, '--task', 'SECRET-1', '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  assertCleanOutput(json.stdout);
  assert.equal(json.stdout.includes(SECRET), false);
  assert.equal(JSON.parse(json.stdout).task.readiness, 'BLOCKED');
});

test('WS576 two concurrent checks pass and leave ledger byte-identical', async (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [readyRow(), readyRow({ task_id: 'T-2', dependencies: ['T-1'] })]);
  const before = shaFile(ledgerPath);
  const [a, b] = await Promise.all([
    runCliAsync(['--workspace', ws, '--json']),
    runCliAsync(['--workspace', ws, '--task', 'T-2', '--json']),
  ]);
  assert.equal(a.code, 0, a.stderr || a.stdout);
  assert.equal(b.code, 0, b.stderr || b.stdout);
  assertCleanOutput(a.stdout);
  assertCleanOutput(b.stdout);
  assert.equal(JSON.parse(a.stdout).count, 2);
  assert.equal(JSON.parse(b.stdout).task.readiness, 'BLOCKED'); // dep T-1 is CREATED, not DONE_VERIFIED
  assert.equal(shaFile(ledgerPath), before);
});

test('WS576 usage errors exit 2, help exits 0, and source uses no execution API', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:check/);
  assertCleanOutput(help.stdout);
  for (const args of [[], ['--task', 'T-1'], ['--workspace'], ['--workspace', '/tmp/x', '--bogus'], ['--workspace', '/tmp/x', 'pos']]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }

  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /\.save\(|\.claim\(|\.recordEvent\(|migrateIfNeeded\(|runCoordinatorCycle|defaultAuthorizeDispatch|makeOpenCodeExecutor/);
  assert.match(src, /loadIsolatedBoardLedger/);
  assert.match(src, /evaluateTaskReadiness/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:check'], 'node m0.5/project-control/local-task-readiness.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws576-readiness-check\.test\.mjs/);
});

test('WS576 npm check script runs the CLI end to end', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const ledgerPath = writeBoard(ws, [readyRow()]);
  const before = shaFile(ledgerPath);
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:check', '--', '--workspace', ws, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assertCleanOutput(r.stdout);
  assert.equal(JSON.parse(r.stdout).tasks[0].readiness, 'READY_FOR_REVIEW');
  assert.equal(shaFile(ledgerPath), before);
});
