import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// WS580 (CAI-GRANT-P2-WS580-MVP-WORKFLOW-USABILITY): the read-only workflow
// guide over the existing WS573-WS578 CLIs, plus the bundled sample task.
// The guide must create/write/execute nothing.
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const CLI = path.join(PC, 'local-mvp-workflow.mjs');
const SAMPLE_FILE = path.join(ROOT, 'docs/examples/local-task.sample.json');
const LEDGER = path.join(PC, 'TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const FORBIDDEN_RESULT_WORDS = /AUTHORIZED|DISPATCHABLE|EXECUTABLE/i;

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws580-workflow-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function runScript(name, args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [path.join(PC, name), ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
function assertUidWordsAbsent(text) {
  assert.equal(FORBIDDEN_RESULT_WORDS.test(text), false, text);
}

test('WS580 sample task matches the bundled file and passes intake', (t) => {
  tmpRoot(t);
  const fromCli = runCli(['--sample-task']);
  assert.equal(fromCli.status, 0, fromCli.stderr || fromCli.stdout);
  assertUidWordsAbsent(fromCli.stdout);
  const sample = JSON.parse(fromCli.stdout);
  const fileSample = JSON.parse(fs.readFileSync(SAMPLE_FILE, 'utf8'));
  assert.deepEqual(sample, fileSample);
  assert.equal(sample.task_id, 'SAMPLE-001');

  const intake = runScript('local-task-intake.mjs', [SAMPLE_FILE, '--json']);
  assert.equal(intake.status, 0, intake.stderr || intake.stdout);
  const preview = JSON.parse(intake.stdout);
  assert.equal(preview.task.task_id, 'SAMPLE-001');
  assert.equal(preview.current_status, 'NOT_SUBMITTED');
});

test('WS580 missing workspace yields a guide with first commands and creates nothing', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'not-created-yet');
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  const json = runCli(['--workspace', ws, '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  assertUidWordsAbsent(json.stdout);
  const guide = JSON.parse(json.stdout);
  assert.equal(guide.schema, 'cai-mvp-workflow-guide-v1');
  assert.equal(guide.read_only, true);
  assert.equal(guide.stage, 'NOT_CREATED');
  assert.equal(guide.workspace_exists, false);
  assert.equal(guide.board_found, false);
  assert.equal(guide.task_count, 0);
  assert.equal(guide.authorization.granted, false);
  assert.deepEqual(guide.steps.map(s => s.step), ['intake', 'submit', 'board', 'check', 'export', 'import']);
  assert.equal(guide.steps[0].status, 'current');
  assert.match(guide.steps[0].command, /local-task-intake\.mjs/);
  assert.match(guide.steps[1].command, /local-task-submit\.mjs/);
  assert.match(guide.steps[1].command, /--workspace/);
  assert.equal(fs.existsSync(ws), false);

  const human = runCli(['--workspace', ws], { cwd: base });
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assertUidWordsAbsent(human.stdout);
  assert.match(human.stdout, /LOCAL_MVP_WORKFLOW: GUIDE \(read-only; nothing was run or written\)/);
  assert.match(human.stdout, /Stage: NOT_CREATED/);
  assert.match(human.stdout, /Sample task:/);
  assert.match(human.stdout, /Authorization: NOT_GRANTED/);
  assert.equal(fs.existsSync(ws), false);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS580 existing empty workspace and empty board guide to submit without creating a ledger', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'empty-ws');
  fs.mkdirSync(ws);
  let guide = JSON.parse(expectOk(runCli(['--workspace', ws, '--json']), 'empty workspace guide'));
  assert.equal(guide.stage, 'WORKSPACE_EMPTY');
  assert.equal(guide.workspace_exists, true);
  assert.equal(guide.board_found, false);
  assert.deepEqual(fs.readdirSync(ws), []);

  fs.writeFileSync(path.join(ws, 'TASK-LEDGER.json'), JSON.stringify({
    schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: new Date().toISOString(), tasks: [],
  }));
  const before = shaFile(path.join(ws, 'TASK-LEDGER.json'));
  guide = JSON.parse(expectOk(runCli(['--workspace', ws, '--json']), 'empty board guide'));
  assert.equal(guide.stage, 'EMPTY_BOARD');
  assert.equal(guide.board_found, true);
  assert.equal(guide.steps.find(s => s.step === 'submit').status, 'pending');
  assert.equal(guide.steps.find(s => s.step === 'intake').status, 'current');
  assert.equal(shaFile(path.join(ws, 'TASK-LEDGER.json')), before);
});

test('WS580 populated board: guide lists tasks/readiness, selected task, and exact next export command', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const submit = runScript('local-task-submit.mjs', ['--task', SAMPLE_FILE, '--workspace', ws, '--json']);
  assert.equal(submit.status, 0, submit.stderr || submit.stdout);

  const guide = JSON.parse(expectOk(runCli(['--workspace', ws, '--json']), 'populated guide'));
  assert.equal(guide.stage, 'HAS_TASKS');
  assert.equal(guide.task_count, 1);
  assert.deepEqual(guide.tasks.map(x => [x.task_id, x.state, x.readiness]), [['SAMPLE-001', 'CREATED', 'READY_FOR_REVIEW']]);
  assert.deepEqual(guide.readiness_counts, { READY_FOR_REVIEW: 1 });
  assert.equal(guide.steps.find(s => s.step === 'intake').status, 'done');
  assert.equal(guide.steps.find(s => s.step === 'submit').status, 'done');
  assert.equal(guide.steps.find(s => s.step === 'export').status, 'current');
  assert.match(guide.steps.find(s => s.step === 'export').command, /--task '?<TASK_ID>'?/);

  const selected = runCli(['--workspace', ws, '--task', 'SAMPLE-001']);
  assert.equal(selected.status, 0, selected.stderr || selected.stdout);
  assertUidWordsAbsent(selected.stdout);
  assert.match(selected.stdout, /Selected task: SAMPLE-001 \(READY_FOR_REVIEW\)/);
  assert.match(selected.stdout, /--task SAMPLE-001/);

  const missing = runCli(['--workspace', ws, '--task', 'NOPE', '--json']);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /TASK_NOT_FOUND/);
  assert.match(missing.stderr, /"fix":/);
  assert.equal(missing.stdout, '');
});

test('WS580 full shortest path from sample file through submit/board/check/export/import in temp workspaces', (t) => {
  const base = tmpRoot(t);
  const srcWs = path.join(base, 'src');
  const dstWs = path.join(base, 'dst');
  const pkgFile = path.join(base, 'export.json');
  const protectedBefore = [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];

  expectOk(runScript('local-task-intake.mjs', [SAMPLE_FILE]), 'intake sample');
  expectOk(runScript('local-task-submit.mjs', ['--task', SAMPLE_FILE, '--workspace', srcWs]), 'submit sample');
  const board = JSON.parse(expectOk(runScript('local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board'));
  assert.equal(board.tasks[0].task_id, 'SAMPLE-001');
  const check = JSON.parse(expectOk(runScript('local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check'));
  assert.equal(check.task.readiness, 'READY_FOR_REVIEW');

  const exportOut = expectOk(runScript('local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export sample');
  fs.writeFileSync(pkgFile, exportOut);
  const pkgBefore = shaFile(pkgFile);

  const imp = JSON.parse(expectOk(runScript('local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import sample'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(shaFile(pkgFile), pkgBefore);

  const guide = JSON.parse(expectOk(runCli(['--workspace', dstWs, '--json']), 'guide destination'));
  assert.equal(guide.stage, 'HAS_TASKS');
  assert.deepEqual(guide.tasks.map(x => x.task_id), ['SAMPLE-001']);
  assert.deepEqual(guide.tasks.map(x => x.state), ['CREATED']);
  assert.deepEqual([hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')], protectedBefore);
});

test('WS580 rerunning submit of the same sample surfaces a short duplicate error', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  assert.equal(runScript('local-task-submit.mjs', ['--task', SAMPLE_FILE, '--workspace', ws]).status, 0);
  const ledgerPath = path.join(ws, 'TASK-LEDGER.json');
  const before = shaFile(ledgerPath);
  const again = runScript('local-task-submit.mjs', ['--task', SAMPLE_FILE, '--workspace', ws, '--json']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /DUPLICATE_TASK_ID|DUPLICATE/);
  assert.equal(shaFile(ledgerPath), before);
});

test('WS580 invalid workspace paths and corrupt board produce short errors with fixes', (t) => {
  const base = tmpRoot(t);
  const inRepoWs = path.join(ROOT, '.ws580-reject-ws');
  try {
    const r1 = runCli(['--workspace', inRepoWs, '--json']);
    assert.equal(r1.status, 1);
    assert.match(r1.stderr, /WORKSPACE_INSIDE_REPO/);
    assert.match(r1.stderr, /"fix":/);
    assert.equal(r1.stdout.includes('    at '), false);
    assert.equal(fs.existsSync(inRepoWs), false);
  } finally { fs.rmSync(inRepoWs, { recursive: true, force: true }); }

  const r2 = runCli(['--workspace', path.join(base, 'supervisor-state', 'ws')]);
  assert.equal(r2.status, 1);
  assert.match(r2.stderr, /WORKSPACE_OPERATIONAL_PATH/);
  assert.match(r2.stdout + r2.stderr, /Fix:/);

  const r3 = runCli(['--workspace', '/']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /WORKSPACE_TOO_BROAD/);

  const corruptWs = path.join(base, 'corrupt');
  fs.mkdirSync(corruptWs);
  fs.writeFileSync(path.join(corruptWs, 'TASK-LEDGER.json'), '{broken');
  const before = shaFile(path.join(corruptWs, 'TASK-LEDGER.json'));
  const r4 = runCli(['--workspace', corruptWs, '--json']);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /BOARD_CORRUPT/);
  assert.match(r4.stderr, /"fix":/);
  assert.equal(r4.stderr.includes('SyntaxError'), false);
  assert.equal(shaFile(path.join(corruptWs, 'TASK-LEDGER.json')), before);
});

test('WS580 usage/help/exit codes and source constraints', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:workflow/);
  assert.match(help.stdout, /--sample-task/);
  assertUidWordsAbsent(help.stdout);

  for (const args of [[], ['--task', 'X'], ['--workspace'], ['--workspace', '/tmp/x', '--bogus'], ['--workspace', '/tmp/x', 'pos']]) {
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
  assert.equal(pkg.scripts['mvp:workflow'], 'node m0.5/project-control/local-mvp-workflow.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws580-mvp-workflow-usability\.test\.mjs/);
});

test('WS580 npm workflow script and sample mode run end to end', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const sampleRun = spawnSync('npm', ['--silent', 'run', 'mvp:workflow', '--', '--sample-task'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(sampleRun.status, 0, sampleRun.stderr || sampleRun.stdout);
  assert.equal(JSON.parse(sampleRun.stdout).task_id, 'SAMPLE-001');

  const guideRun = spawnSync('npm', ['--silent', 'run', 'mvp:workflow', '--', '--workspace', ws, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(guideRun.status, 0, guideRun.stderr || guideRun.stdout);
  assertUidWordsAbsent(guideRun.stdout);
  assert.equal(JSON.parse(guideRun.stdout).stage, 'NOT_CREATED');
  assert.equal(fs.existsSync(ws), false);
});
