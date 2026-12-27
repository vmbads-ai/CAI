import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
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

// WS585 (CAI-GRANT-P2-WS585-OFFLINE-MVP-PACKAGER): `mvp:pack` copies exactly
// HANDOFF_TIERS.mvp into a fresh directory outside the repo and verifies it.
// The packed copy must run the whole offline lifecycle on its own.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-mvp-pack.mjs');
const LEDGER = path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json');
const LOCK = path.join(ROOT, 'm0.5/approval-broker/src/lock.js');
const WAL = path.join(ROOT, 'm0.5/approval-broker/src/wal.js');
const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws585-pack-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 120000 });
}
function runIn(copyRoot, script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(copyRoot, 'm0.5/project-control', script), ...args], {
    cwd: copyRoot, encoding: 'utf8', timeout: 120000, ...opts,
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
function protectedHashes() {
  return [hashTripwire(LEDGER, 'ledger'), hashTripwire(LOCK, 'lock'), hashTripwire(WAL, 'wal')];
}

test('WS585 pack copies exactly the tier-mvp manifest and verifies it', (t) => {
  const base = tmpRoot(t);
  const out = path.join(base, 'packed-mvp');
  const protectedBefore = protectedHashes();
  const sourceHashes = new Map(HANDOFF_TIERS.mvp.map(rel => [rel, shaFile(path.join(ROOT, rel))]));

  const json = runCli(['--out', out, '--json']);
  assert.equal(json.status, 0, json.stderr || json.stdout);
  const pack = JSON.parse(json.stdout);
  assert.equal(pack.schema, 'cai-offline-mvp-pack-v1');
  assert.equal(pack.mode, 'mvp_pack');
  assert.equal(pack.tier, 'mvp');
  assert.equal(pack.files_copied, HANDOFF_TIERS.mvp.length);
  assert.deepEqual(pack.files, [...HANDOFF_TIERS.mvp]);
  assert.equal(pack.checker.ok, true);
  assert.equal(pack.checker.missing_count, 0);
  assert.equal(pack.authorization.granted, false);
  assert.equal(pack.claimed, undefined);

  // Exactly the manifest files, byte-identical to the source.
  assert.deepEqual(listFiles(out), [...HANDOFF_TIERS.mvp].sort());
  for (const [rel, hash] of sourceHashes) {
    assert.equal(shaFile(path.join(out, rel)), hash, rel);
  }
  // No integrated-tier or operational extras leaked in.
  assert.deepEqual(listFiles(path.join(out, 'm0.5/project-control/tests')), ['helpers/ws44-evidence.mjs']);
  assert.equal(fs.existsSync(path.join(out, 'm0.5/approval-broker')), false);
  assert.equal(fs.existsSync(path.join(out, 'reports')), false);
  assert.deepEqual(protectedHashes(), protectedBefore);

  const human = runCli(['--out', path.join(base, 'packed-human')]);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /LOCAL_MVP_PACK: PASS \(tier-mvp package created and verified\)/);
  assert.match(human.stdout, new RegExp(`Files copied: ${HANDOFF_TIERS.mvp.length}`));
});

test('WS585 packed copy runs the full offline lifecycle on its own', (t) => {
  const base = tmpRoot(t);
  const out = path.join(base, 'packed');
  expectOk(runIn(ROOT, 'local-mvp-pack.mjs', ['--out', out]), 'pack from test cwd');

  const check = expectOk(runIn(out, 'local-handoff-check.mjs', []), 'checker in package');
  assert.match(check, /PASS \(tier mvp, read-only\)/);

  const sample = path.join(out, 'docs/examples/local-task.sample.json');
  const taskCopy = path.join(base, 'task.json');
  fs.writeFileSync(taskCopy, expectOk(runIn(out, 'local-mvp-workflow.mjs', ['--sample-task']), 'sample'));

  const intake = JSON.parse(expectOk(runIn(out, 'local-task-intake.mjs', [taskCopy, '--json']), 'intake'));
  assert.equal(intake.current_status, 'NOT_SUBMITTED');

  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  expectOk(runIn(out, 'local-task-submit.mjs', ['--task', taskCopy, '--workspace', srcWs]), 'submit');

  const board = JSON.parse(expectOk(runIn(out, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board'));
  assert.deepEqual(board.tasks.map(x => x.task_id), ['SAMPLE-001']);

  const readiness = JSON.parse(expectOk(runIn(out, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check'));
  assert.equal(readiness.task.readiness, 'READY_FOR_REVIEW');

  const pkg = JSON.parse(expectOk(runIn(out, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export'));
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  const pkgBefore = shaFile(pkgFile);

  const imp = JSON.parse(expectOk(runIn(out, 'local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(shaFile(pkgFile), pkgBefore);
});

test('WS585 existing destination, in-repo destination and root destination are refused without changes', (t) => {
  const base = tmpRoot(t);
  const out = path.join(base, 'packed');
  expectOk(runCli(['--out', out]), 'first pack');
  const before = shaFile(path.join(out, 'package.json'));

  const again = runCli(['--out', out, '--json']);
  assert.equal(again.status, 1);
  assert.match(again.stderr, /OUTPUT_ALREADY_EXISTS/);
  assert.equal(shaFile(path.join(out, 'package.json')), before);

  const inRepo = path.join(ROOT, '.ws585-reject-pack');
  try {
    const r2 = runCli(['--out', inRepo, '--json']);
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /OUTPUT_INSIDE_SOURCE/);
    assert.equal(fs.existsSync(inRepo), false);
  } finally { fs.rmSync(inRepo, { recursive: true, force: true }); }

  const r3 = runCli(['--out', ROOT, '--json']);
  assert.equal(r3.status, 1);
  assert.match(r3.stderr, /OUTPUT_INSIDE_SOURCE|OUTPUT_EQUALS_SOURCE/);

  const r4 = runCli(['--out', '/', '--json']);
  assert.equal(r4.status, 1);
  assert.match(r4.stderr, /OUTPUT_TOO_BROAD/);
});

test('WS585 incomplete source fails closed naming the missing file and creates no output', (t) => {
  const base = tmpRoot(t);
  const fakeRoot = path.join(base, 'incomplete-src');
  fs.mkdirSync(path.join(fakeRoot, 'm0.5/project-control'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'm0.5/project-control/local-mvp-pack.mjs'), path.join(fakeRoot, 'm0.5/project-control/local-mvp-pack.mjs'));
  fs.copyFileSync(path.join(ROOT, 'm0.5/project-control/local-handoff-check.mjs'), path.join(fakeRoot, 'm0.5/project-control/local-handoff-check.mjs'));
  const out = path.join(base, 'should-not-exist');
  const r = spawnSync(process.execPath, [path.join(fakeRoot, 'm0.5/project-control/local-mvp-pack.mjs'), '--out', out, '--json'], {
    cwd: fakeRoot, encoding: 'utf8', timeout: 120000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /SOURCE_INCOMPLETE/);
  assert.match(r.stderr, /package\.json/);
  assert.equal(fs.existsSync(out), false);
});

test('WS585 usage errors exit 2, help exits 0, and source has no execution/write-to-source API', (t) => {
  tmpRoot(t);
  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:pack/);
  for (const args of [[], ['--out'], ['--bogus'], ['--out', '/tmp/x', 'positional']]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR/);
  }

  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /\.claim\(|runCoordinatorCycle|makeOpenCodeExecutor|defaultAuthorizeDispatch/);
  assert.match(src, /HANDOFF_TIERS\.mvp/);
  assert.match(src, /checkHandoffPackage/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['mvp:pack'], 'node m0.5/project-control/local-mvp-pack.mjs');
  assert.match(pkg.scripts['test:mvp'], /ws585-offline-mvp-packager\.test\.mjs/);
});

test('WS585 npm pack script runs end to end', (t) => {
  const base = tmpRoot(t);
  const out = path.join(base, 'npm-packed');
  const r = spawnSync('npm', ['--silent', 'run', 'mvp:pack', '--', '--out', out, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const pack = JSON.parse(r.stdout);
  assert.equal(pack.files_copied, HANDOFF_TIERS.mvp.length);
  assert.equal(fs.existsSync(path.join(out, 'm0.5/project-control/local-mvp-pack.mjs')), true);
});
