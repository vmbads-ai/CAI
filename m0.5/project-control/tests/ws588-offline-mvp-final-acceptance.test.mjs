import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { packMvpTier } from '../local-mvp-pack.mjs';

// WS588 (CAI-GRANT-P2-WS588-OFFLINE-MVP-FINALIZATION): final acceptance of
// the offline MVP as a new user would experience it — pack from the source
// tree, move the package, then run checker/smoke and the whole lifecycle
// from the moved package only. CLIs keep consistent --help (0), usage (2),
// and coded short errors (1) conventions.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws588-final-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runScript(root, script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(root, 'm0.5/project-control', script), ...args], {
    cwd: root, encoding: 'utf8', timeout: 180000, ...opts,
  });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}
function listFiles(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) listFiles(p, base, out);
    else out.push(path.relative(base, p));
  }
  return out.sort();
}

const HELP_CLIS = [
  'local-mvp-smoke.mjs', 'local-mvp-workflow.mjs', 'local-mvp-pack.mjs',
  'local-task-intake.mjs', 'local-task-submit.mjs', 'local-task-board-view.mjs',
  'local-task-readiness.mjs', 'local-task-export.mjs', 'local-task-import.mjs',
  'local-handoff-check.mjs',
];
const USAGE_CLIS = HELP_CLIS.filter(n => n !== 'local-mvp-smoke.mjs' && n !== 'local-handoff-check.mjs');

test('WS588 every MVP CLI: --help exits 0 with Usage; missing args exit 2 with coded usage error', () => {
  for (const script of HELP_CLIS) {
    const help = runScript(ROOT, script, ['--help']);
    assert.equal(help.status, 0, `${script} --help: ${help.stderr || help.stdout}`);
    assert.match(help.stdout, /Usage:/, script);
  }
  for (const script of USAGE_CLIS) {
    const r = runScript(ROOT, script, []);
    assert.equal(r.status, 2, `${script} no-args exit=${r.status}`);
    assert.match(r.stderr, /USAGE_ERROR/, script);
    assert.equal(r.stderr.includes('    at '), false, script);
  }
  // Documented exceptions: smoke with no args runs its fixture; checker
  // with no args runs the default mvp tier check.
  const checkerDefault = runScript(ROOT, 'local-handoff-check.mjs', []);
  assert.equal(checkerDefault.status, 0, checkerDefault.stderr || checkerDefault.stdout);
  assert.match(checkerDefault.stdout, /PASS \(tier mvp, read-only\)/);
});

test('WS588 final acceptance: pack -> move -> checker -> smoke -> full lifecycle from moved package', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  const packedResult = packMvpTier({ outPath: packed });
  assert.equal(packedResult.ok, true, JSON.stringify(packedResult.error || {}));
  assert.deepEqual(listFiles(packed), [...HANDOFF_TIERS.mvp].sort());

  const moved = path.join(base, 'moved', 'final-package');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(packed, moved);
  assert.equal(fs.existsSync(packed), false);
  // Byte-identical to source for every manifest file.
  for (const rel of HANDOFF_TIERS.mvp) {
    assert.equal(shaFile(path.join(moved, rel)), shaFile(path.join(ROOT, rel)), rel);
  }

  const runMoved = (script, args) => runScript(moved, script, args);
  expectOk(runMoved('local-handoff-check.mjs', []), 'checker in moved pack');

  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  const sampleOut = expectOk(runScript(moved, 'local-mvp-workflow.mjs', ['--sample-task']), 'sample from moved pack');
  const taskFile = path.join(base, 'task.json');
  fs.writeFileSync(taskFile, sampleOut);

  expectOk(runScript(moved, 'local-task-intake.mjs', [taskFile, '--json']), 'intake from moved pack');
  expectOk(runScript(moved, 'local-task-submit.mjs', ['--task', taskFile, '--workspace', srcWs]), 'submit from moved pack');
  const board = JSON.parse(expectOk(runScript(moved, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board from moved pack'));
  assert.deepEqual(board.tasks.map(x => x.task_id), ['SAMPLE-001']);
  const ready = JSON.parse(expectOk(runScript(moved, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check from moved pack'));
  assert.equal(ready.task.readiness, 'READY_FOR_REVIEW');
  const pkg = JSON.parse(expectOk(runMoved('local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export from moved pack'));
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  const imp = JSON.parse(expectOk(runMoved('local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import from moved pack'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(imp.authorization.granted, false);
  assert.equal(imp.claimed, false);
});

test('WS588 smoke runs from a relocated pack outside /tmp', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  const relocatedBase = fs.mkdtempSync(path.join(ROOT, '.ws588-smoke-'));
  t.after(() => fs.rmSync(relocatedBase, { recursive: true, force: true }));
  const relocated = path.join(relocatedBase, 'pack');
  fs.cpSync(packed, relocated, { recursive: true });
  const r = runScript(relocated, 'local-mvp-smoke.mjs', []);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_MVP_SMOKE: PASS/);
});

test('WS588 common errors stay short and coded across the lifecycle CLIs', (t) => {
  const base = tmpRoot(t);
  const ws = path.join(base, 'ws');
  const sample = path.join(ROOT, 'docs/examples/local-task.sample.json');
  expectOk(runScript(ROOT, 'local-task-submit.mjs', ['--task', sample, '--workspace', ws]), 'seed submit');

  const cases = [
    ['intake missing', runScript(ROOT, 'local-task-intake.mjs', [path.join(base, 'nope.json')]), /INPUT_NOT_FOUND/],
    ['submit duplicate', runScript(ROOT, 'local-task-submit.mjs', ['--task', sample, '--workspace', ws]), /DUPLICATE_REQUEST_ID/],
    ['export unknown task', runScript(ROOT, 'local-task-export.mjs', ['--workspace', ws, '--task', 'NOPE']), /TASK_NOT_FOUND/],
    ['import missing file', runScript(ROOT, 'local-task-import.mjs', ['--workspace', path.join(base, 'dst'), '--file', path.join(base, 'nope.json')]), /INPUT_NOT_FOUND/],
    ['pack dest exists', runScript(ROOT, 'local-mvp-pack.mjs', ['--out', base]), /OUTPUT_ALREADY_EXISTS/],
    ['workflow unknown flag', runScript(ROOT, 'local-mvp-workflow.mjs', ['--workspace', ws, '--bogus']), /USAGE_ERROR/],
  ];
  for (const [label, r, pattern] of cases) {
    assert.notEqual(r.status, 0, label);
    assert.match(r.stderr, pattern, label);
    assert.equal(r.stderr.includes('    at '), false, `${label} leaked stack trace`);
    assert.equal(r.stderr.includes('ENOENT:'), false, label);
  }

  const guide = JSON.parse(expectOk(runScript(ROOT, 'local-mvp-workflow.mjs', ['--workspace', ws, '--json']), 'workflow guide'));
  assert.equal(guide.stage, 'HAS_TASKS');
  assert.equal(guide.authorization.granted, false);
});

test('WS588 handoff documents common errors and Node status; package metadata is final', () => {
  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.match(handoff, /Lỗi thường gặp và cách sửa/);
  assert.match(handoff, /DUPLICATE_REQUEST_ID/);
  assert.match(handoff, /MISSING_DEPENDENCY/);
  assert.match(handoff, /Node 20 trở xuống đã hết hỗ trợ bảo mật/);
  assert.equal(handoff.includes('/home/user/linux-setup'), false);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=22');
  for (const name of ['mvp:workflow', 'mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check', 'mvp:export', 'mvp:import', 'mvp:pack', 'mvp:smoke', 'test:mvp']) {
    assert.equal(typeof pkg.scripts?.[name], 'string', name);
  }
  assert.match(pkg.scripts['test:mvp'], /ws588-offline-mvp-final-acceptance\.test\.mjs/);
  const major = Number(String(process.versions.node || '').split('.')[0]);
  assert.ok(Number.isInteger(major) && major >= 18, `runtime node ${process.version}`);
});
