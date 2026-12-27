import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';

// WS584 (CAI-GRANT-P2-WS584-NEW-USER-MVP-ACCEPTANCE): a new user with only
// the tier-MVP copy can follow README/handoff and complete the offline
// lifecycle. The copy is built strictly from HANDOFF_TIERS.mvp.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws584-newuser-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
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
function makeTierCopy(t, { underRoot = false } = {}) {
  const base = underRoot
    ? fs.mkdtempSync(path.join(ROOT, '.ws584-copy-'))
    : tmpRoot(t);
  if (underRoot) t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const copy = path.join(base, 'checkout');
  for (const rel of HANDOFF_TIERS.mvp) {
    const src = path.join(ROOT, rel);
    const dst = path.join(copy, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  return { base, copy };
}

test('WS584 tier-MVP closure is complete (no transitive runtime module missing)', () => {
  for (const required of [
    'm0.5/project-control/continuous-autonomy.mjs',
    'm0.5/project-control/evidence-retention.mjs',
    'm0.5/r77-distributed/src/recovery-decision.js',
    'm0.5/r77-distributed/package.json',
    'm0.5/lib/package.json',
    'm0.5/cpea-v2/privileged-gateway/audit.mjs',
    'm0.5/cpea-v2/privileged-gateway/cai-integration.mjs',
    'm0.5/cpea-v2/privileged-gateway/executor.mjs',
    'm0.5/cpea-v2/privileged-gateway/policy.mjs',
    'm0.5/cpea-v2/privileged-gateway/request-store.mjs',
    'm0.5/cpea-v2/privileged-gateway/validator.mjs',
    'm0.5/project-control/local-handoff-check.mjs',
  ]) {
    assert.ok(HANDOFF_TIERS.mvp.includes(required), required);
  }
  for (const doc of ['README.md', 'docs/LOCAL-MVP-HANDOFF.md']) {
    const text = fs.readFileSync(path.join(ROOT, doc), 'utf8');
    assert.equal(text.includes('/home/user/linux-setup'), false, doc);
  }
});

test('WS584 new user completes intake->submit->board->check->export->import from a tier-MVP copy', (t) => {
  const { base, copy } = makeTierCopy(t);
  const srcWs = path.join(base, 'ws-src');
  const dstWs = path.join(base, 'ws-dst');
  const sample = path.join(copy, 'docs/examples/local-task.sample.json');

  const check = expectOk(runIn(copy, 'local-handoff-check.mjs', []), 'checker in copy');
  assert.match(check, /PASS \(tier mvp, read-only\)/);
  assert.match(check, new RegExp(`Required: ${HANDOFF_TIERS.mvp.length}`));

  const sampleOut = expectOk(runIn(copy, 'local-mvp-workflow.mjs', ['--sample-task']), 'sample task');
  assert.equal(JSON.parse(sampleOut).task_id, 'SAMPLE-001');
  const taskCopy = path.join(base, 'task.json');
  fs.writeFileSync(taskCopy, sampleOut);

  const intake = JSON.parse(expectOk(runIn(copy, 'local-task-intake.mjs', [taskCopy, '--json']), 'intake'));
  assert.equal(intake.current_status, 'NOT_SUBMITTED');
  assert.equal(intake.authorization.granted, false);

  expectOk(runIn(copy, 'local-task-submit.mjs', ['--task', taskCopy, '--workspace', srcWs]), 'submit');

  const board = JSON.parse(expectOk(runIn(copy, 'local-task-board-view.mjs', ['--workspace', srcWs, '--json']), 'board'));
  assert.deepEqual(board.tasks.map(x => [x.task_id, x.state]), [['SAMPLE-001', 'CREATED']]);

  const readiness = JSON.parse(expectOk(runIn(copy, 'local-task-readiness.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'check'));
  assert.equal(readiness.task.readiness, 'READY_FOR_REVIEW');
  assert.equal(readiness.task.authorization.granted, false);

  const pkg = JSON.parse(expectOk(runIn(copy, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'SAMPLE-001', '--json']), 'export'));
  assert.equal(pkg.schema, 'cai-isolated-task-export-v1');
  const pkgFile = path.join(base, 'export.json');
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));

  const imp = JSON.parse(expectOk(runIn(copy, 'local-task-import.mjs', ['--workspace', dstWs, '--file', pkgFile, '--json']), 'import'));
  assert.equal(imp.status, 'IMPORTED');
  assert.equal(imp.authorization.granted, false);

  const guide = JSON.parse(expectOk(runIn(copy, 'local-mvp-workflow.mjs', ['--workspace', dstWs, '--json']), 'guide dest'));
  assert.equal(guide.stage, 'HAS_TASKS');
  assert.deepEqual(guide.tasks.map(x => x.task_id), ['SAMPLE-001']);
});

test('WS584 smoke also runs inside the tier-MVP copy', (t) => {
  // Outside /tmp: the smoke sandbox mounts a tmpfs over /tmp, which would
  // hide a sourceDir located there (documented handoff limitation).
  const { copy } = makeTierCopy(t, { underRoot: true });
  const r = runIn(copy, 'local-mvp-smoke.mjs', []);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  assert.match(r.stdout, /LOCAL_MVP_SMOKE: PASS/);
});

test('WS584 common new-user errors are short, coded, and create nothing', (t) => {
  const { base, copy } = makeTierCopy(t);
  const srcWs = path.join(base, 'ws-src');
  const badSchema = path.join(base, 'bad-schema.json');
  fs.writeFileSync(badSchema, JSON.stringify({ task_id: 'X' }));
  const broken = path.join(base, 'broken.json');
  fs.writeFileSync(broken, '{broken');
  const child = path.join(base, 'child.json');
  fs.writeFileSync(child, JSON.stringify({ id: 'CHILD', title: 'c', acceptance: 'a', deps: ['PARENT'] }));

  const cases = [
    ['intake missing file', runIn(copy, 'local-task-intake.mjs', [path.join(base, 'nope.json')]), /INPUT_NOT_FOUND/],
    ['intake bad schema', runIn(copy, 'local-task-intake.mjs', [badSchema]), /INVALID_TASK_INPUT/],
    ['intake broken json', runIn(copy, 'local-task-intake.mjs', [broken]), /INVALID_JSON/],
    ['submit inside repo', runIn(copy, 'local-task-submit.mjs', ['--task', path.join(copy, 'docs/examples/local-task.sample.json'), '--workspace', path.join(copy, 'ws')]), /WORKSPACE_INSIDE_REPO/],
    ['submit missing dependency', runIn(copy, 'local-task-submit.mjs', ['--task', child, '--workspace', path.join(base, 'ws-child')]), /MISSING_DEPENDENCY/],
    ['export unknown task', runIn(copy, 'local-task-export.mjs', ['--workspace', srcWs, '--task', 'NOPE']), /WORKSPACE_NOT_FOUND|TASK_NOT_FOUND/],
    ['import missing file', runIn(copy, 'local-task-import.mjs', ['--workspace', path.join(base, 'ws-dst'), '--file', path.join(base, 'nope.json')]), /INPUT_NOT_FOUND/],
  ];
  for (const [label, r, pattern] of cases) {
    assert.equal(r.status, 1, label);
    assert.match(r.stderr, pattern, label);
    assert.equal(r.stderr.includes('    at '), false, `${label} leaked a stack trace`);
    assert.equal(r.stderr.includes('SyntaxError'), false, label);
  }
  assert.equal(fs.existsSync(path.join(base, 'ws-child')), false);
  assert.equal(fs.existsSync(path.join(copy, 'ws')), false);

  // Duplicate after a successful submit is a short coded error, no overwrite.
  const sample = path.join(copy, 'docs/examples/local-task.sample.json');
  expectOk(runIn(copy, 'local-task-submit.mjs', ['--task', sample, '--workspace', srcWs]), 'first submit');
  const dup = runIn(copy, 'local-task-submit.mjs', ['--task', sample, '--workspace', srcWs]);
  assert.equal(dup.status, 1);
  assert.match(dup.stderr, /DUPLICATE_REQUEST_ID/);
});

test('WS584 checker on an empty root names every missing path and creates nothing', (t) => {
  const base = tmpRoot(t);
  const empty = path.join(base, 'empty');
  const r = runIn(ROOT, 'local-handoff-check.mjs', ['--root', empty, '--json']);
  assert.equal(r.status, 1);
  const report = JSON.parse(r.stderr);
  assert.equal(report.ok, false);
  assert.equal(report.missing_count, HANDOFF_TIERS.mvp.length);
  assert.ok(report.missing.includes('m0.5/project-control/task-board.mjs'));
  assert.equal(fs.existsSync(empty), false);
});
