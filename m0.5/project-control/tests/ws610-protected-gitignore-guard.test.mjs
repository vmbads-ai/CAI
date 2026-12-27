// WS610 (CAI-WORK-610-PROTECTED-GITIGNORE-GUARD): protected operational
// state (canonical TASK-LEDGER.json, approval-broker lock.js/wal.js, their
// backups/checkpoints, and operational copies under dryrun/snapshot/sprint
// and extracted historical trees) must be git-ignored by exact repo paths,
// while legitimate source and synthetic fixtures stay trackable. This test
// only runs read-only git queries plus one self-cleaning probe file; it
// never reads, stages, moves, or deletes operational files.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
}
function checkIgnore(relPath) {
  return git(['check-ignore', '-v', '--', relPath]);
}
function assertIgnored(relPath, expectedPattern) {
  const r = checkIgnore(relPath);
  assert.equal(r.status, 0, `${relPath} must be ignored (exit ${r.status}): ${r.stderr || r.stdout}`);
  assert.ok(
    r.stdout.includes(`:${expectedPattern}\t${relPath}`) || (/:\/m0\.5\/r\d+\/\t/.test(r.stdout) && /\/m0\.5\/r\d+\//.test(expectedPattern)),
    `${relPath} must match exact pattern ${expectedPattern} (or its WS733 tree-blanket rule); got: ${r.stdout.trim()}`,
  );
}
function assertNotIgnored(relPath) {
  const r = checkIgnore(relPath);
  assert.equal(r.status, 1, `${relPath} must NOT be ignored: ${r.stdout.trim()}`);
}

test('WS610 canonical ledger, lock and wal are git-ignored by exact patterns', () => {
  assertIgnored('m0.5/project-control/TASK-LEDGER.json', '/m0.5/project-control/TASK-LEDGER.json');
  assertIgnored('m0.5/approval-broker/src/lock.js', '/m0.5/approval-broker/src/lock.js');
  assertIgnored('m0.5/approval-broker/src/wal.js', '/m0.5/approval-broker/src/wal.js');
  // Grant-listed variants under project-control guarded as well.
  assertIgnored('m0.5/project-control/lock.js', '/m0.5/project-control/lock.js');
  assertIgnored('m0.5/project-control/wal.js', '/m0.5/project-control/wal.js');
});

test('WS610 ledger backups and checkpoint are git-ignored', () => {
  assertIgnored('m0.5/project-control/TASK-LEDGER.json.bak.v1.1796162140874', '/m0.5/project-control/TASK-LEDGER.json.bak*');
  assertIgnored('m0.5/project-control/TASK-LEDGER.json.checkpoint.json', '/m0.5/project-control/TASK-LEDGER.json.checkpoint.json');
  assertIgnored('m0.5/approval-broker/src/lock.js.bak-ws610-probe', '/m0.5/approval-broker/src/lock.js.bak*');
  assertIgnored('m0.5/approval-broker/src/wal.js.bak-ws610-probe', '/m0.5/approval-broker/src/wal.js.bak*');
});

test('WS610 operational copies (dryrun/snapshot/sprint/extracted trees) are git-ignored', () => {
  assertIgnored('m0.5/project-control/dryrun-inc10/TASK-LEDGER.copy.json', '/m0.5/project-control/dryrun-*/TASK-LEDGER.*');
  assertIgnored('m0.5/project-control/dryrun-inc6/TASK-LEDGER.after.json', '/m0.5/project-control/dryrun-*/TASK-LEDGER.*');
  assertIgnored('m0.5/project-control/snapshots/TASK-LEDGER.pre-live-20261202T0730Z.json', '/m0.5/project-control/snapshots/TASK-LEDGER.*');
  assertIgnored('m0.5/sprints/SPRINT-4/TASK-LEDGER.json', '/m0.5/sprints/*/TASK-LEDGER.json');
  assertIgnored('m0.5/r65/workspace/approval-broker/src/lock.js', '/m0.5/r65/**/approval-broker/src/lock.js');
  assertIgnored('m0.5/r69/logs/wp-a-r69/reserved/x/extract/approval-broker/src/wal.js', '/m0.5/r69/**/approval-broker/src/wal.js');
});

test('WS610 legitimate source and test fixtures are NOT ignored', () => {
  for (const rel of [
    'package.json',
    'm0.5/project-control/coordinator.mjs',
    'm0.5/project-control/local-handoff-check.mjs',
    'm0.5/approval-broker/src/broker.js',
    'm0.5/project-control/tests/helpers/ws44-evidence.mjs',
    'm0.5/project-control/tests/helpers/ws608-protected-fixture.mjs',
    'm0.5/project-control/tests/ws610-protected-gitignore-guard.test.mjs',
    'docs/examples/local-task.sample.json',
    // Near-miss names must stay trackable: guard is exact-path, not a net.
    'm0.5/project-control/TASK-LEDGER.json.example',
    'm0.5/project-control/snapshots/README.md',
  ]) assertNotIgnored(rel);
});

test('WS610 protected paths are untracked and .gitignore lines are exact', () => {
  const tracked = git(['ls-files', '--',
    'm0.5/project-control/TASK-LEDGER.json',
    'm0.5/approval-broker/src/lock.js',
    'm0.5/approval-broker/src/wal.js',
    'm0.5/project-control/lock.js',
    'm0.5/project-control/wal.js',
  ]);
  assert.equal(tracked.status, 0, tracked.stderr);
  assert.equal(tracked.stdout.trim(), '', 'protected operational files must never be tracked');

  const lines = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n');
  for (const pattern of [
    '/m0.5/project-control/TASK-LEDGER.json',
    '/m0.5/project-control/TASK-LEDGER.json.bak*',
    '/m0.5/project-control/TASK-LEDGER.json.checkpoint.json',
    '/m0.5/approval-broker/src/lock.js',
    '/m0.5/approval-broker/src/wal.js',
    '/m0.5/project-control/lock.js',
    '/m0.5/project-control/wal.js',
  ]) assert.ok(lines.includes(pattern), `missing exact .gitignore pattern: ${pattern}`);
  // No overly broad patterns: whole-tree ignores are forbidden by design.
  for (const broad of ['m0.5/project-control/', 'm0.5/project-control', '*.json', 'lock.js', 'wal.js']) {
    assert.equal(lines.includes(broad), false, `broad pattern must not exist: ${broad}`);
  }
});

test('WS610 synthetic fixture file stays normally trackable (probe created and cleaned)', (t) => {
  const probe = path.join(ROOT, 'm0.5/project-control/tests/helpers/ws610-fixture-probe.mjs');
  const rel = 'm0.5/project-control/tests/helpers/ws610-fixture-probe.mjs';
  fs.writeFileSync(probe, '// WS610 probe fixture (test-created, removed after run)\nexport {};\n');
  t.after(() => { try { fs.unlinkSync(probe); } catch {} });
  assertNotIgnored(rel);
  const st = git(['status', '--porcelain', '--', rel]);
  assert.equal(st.status, 0, st.stderr);
  assert.ok(st.stdout.startsWith('??'), `probe must be visible as trackable untracked, got: ${st.stdout.trim()}`);
  // Existing fixture module stays trackable: present on disk, not ignored,
  // and visible to git (tracked in HEAD since WS608; on a pre-commit
  // checkout it may be untracked-but-visible, which is equally trackable).
  const helperRel = 'm0.5/project-control/tests/helpers/ws608-protected-fixture.mjs';
  assert.ok(fs.existsSync(path.join(ROOT, helperRel)), 'WS608 helper fixture module must exist');
  assertNotIgnored(helperRel);
});
