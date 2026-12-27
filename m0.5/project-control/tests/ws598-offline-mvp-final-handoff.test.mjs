import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packMvpTier } from '../local-mvp-pack.mjs';

// WS598 (CAI-GRANT-P2-WS598-OFFLINE-MVP-HANDOFF): the final handoff document
// is the single entry point a new user needs — following only it (plus the
// linked handoff for detail) runs the whole offline lifecycle from a
// packed-and-moved copy.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const FINAL = path.join(ROOT, 'reports/CAI-WORK-598-OFFLINE-MVP-FINAL-HANDOFF.md');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws598-final-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function runIn(root, script, args, opts = {}) {
  return spawnSync(process.execPath, [path.join(root, 'm0.5/project-control', script), ...args], {
    cwd: root, encoding: 'utf8', timeout: 180000, ...opts,
  });
}
function expectOk(r, label) {
  assert.equal(r.status, 0, `${label}: ${r.stderr || r.stdout}`);
  return r.stdout;
}

test.skip('WS598 final handoff document is complete, honest, and linked from handoff/README [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const text = fs.readFileSync(FINAL, 'utf8');
  for (const needle of [
    'OFFLINE_MVP_FINAL_HANDOFF_VERIFIED',
    'mvp:workflow', 'mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check',
    'mvp:export', 'mvp:import', 'mvp:pack', 'mvp:smoke', 'test:mvp',
    'Node 18', 'NOT_TESTED', 'NOT_GRANTED',
    'local-task.sample.json',
    'ngoài `/tmp`',
  ]) {
    assert.ok(text.includes(needle), needle);
  }
  for (const line of text.split('\n').filter(l => /production-ready/i.test(l))) {
    assert.match(line, /Không|không/, `production-ready claimed without negation: ${line}`);
  }

  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.ok(handoff.includes('CAI-WORK-598-OFFLINE-MVP-FINAL-HANDOFF.md'));
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /LOCAL-MVP-HANDOFF\.md/);

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=20');
  assert.match(pkg.scripts['test:mvp'], /ws598-offline-mvp-final-handoff\.test\.mjs/);
});

test('WS598 following only the final handoff: pack -> move -> checker -> lifecycle from moved copy', (t) => {
  const base = tmpRoot(t);
  const packed = path.join(base, 'packed');
  assert.equal(packMvpTier({ outPath: packed }).ok, true);
  const moved = path.join(base, 'elsewhere', 'final-pack');
  fs.mkdirSync(path.dirname(moved), { recursive: true });
  fs.renameSync(packed, moved);
  assert.equal(fs.existsSync(packed), false);

  expectOk(runIn(moved, 'local-handoff-check.mjs', []), 'checker on moved pack');

  const sampleOut = expectOk(runIn(moved, 'local-mvp-workflow.mjs', ['--sample-task']), 'sample from moved pack');
  const taskFile = path.join(base, 'task.json');
  fs.writeFileSync(taskFile, sampleOut);

  const intake = JSON.parse(expectOk(runIn(moved, 'local-task-intake.mjs', [taskFile, '--json']), 'intake'));
  assert.equal(intake.current_status, 'NOT_SUBMITTED');

  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  expectOk(runIn(moved, 'local-task-submit.mjs', ['--task', taskFile, '--workspace', srcWs]), 'submit');
  const board = JSON.parse(expectOk(runIn(moved, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board'));
  assert.deepEqual(board.tasks.map(x => x.task_id), ['SAMPLE-001']);
  const ready = JSON.parse(expectOk(runIn(moved, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check'));
  assert.equal(ready.task.readiness, 'READY_FOR_REVIEW');
  const pkg = JSON.parse(expectOk(runIn(moved, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--include-dependencies', '--json']), 'export'));
  assert.equal(pkg.schema, 'cai-isolated-task-export-v1');
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  const imp = JSON.parse(expectOk(runIn(moved, 'local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(imp.authorization.granted, false);
  assert.equal(imp.claimed, false);
});

test('WS598 governance untouched: register has no WS598 section; locked WS603 commit is HEAD ancestor', (t) => {
  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS598'), false);
  // WS601 supersession: former "repo has no commits" (git log exit 128)
  // replaced by the post-initial-commit baseline invariant (afea4ce, WS600).
  // WS603 supersession: current-state HEAD moved to 9c25f9a (WS602 commit,
  // parent afea4ce); history is locked by the WS603 test.
  // WS606 supersession: current-state HEAD moved to 4bbc0a7 (WS603 commit,
  // parent 9c25f9a); full chain locked by the WS603 test.
  // WS608 form: ancestry instead of HEAD equality (PR-branch portable).
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', '4bbc0a71c3608df53125d6b9b38d7b9067a4133a', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(anc.status, 0, 'locked WS603 commit 4bbc0a7 must be an ancestor of HEAD');
});
