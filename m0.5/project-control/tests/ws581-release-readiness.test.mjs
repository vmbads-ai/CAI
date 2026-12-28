import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS581 (CAI-GRANT-P2-WS581-MVP-RELEASE-READINESS): offline handoff audit
// invariants — a fresh checkout at any path can follow the docs: ROOT in the
// WS571-WS580 tests is derived from the test file location, engines are
// declared, and every MVP npm script is wired.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('WS581 package declares Node engines and every MVP script', () => {
  assert.equal(pkg.engines?.node, '>=22');
  for (const name of ['mvp:workflow', 'mvp:intake', 'mvp:submit', 'mvp:board', 'mvp:check', 'mvp:export', 'mvp:import', 'mvp:smoke', 'test:mvp']) {
    assert.equal(typeof pkg.scripts?.[name], 'string', name);
    assert.ok(pkg.scripts[name].length > 0, name);
  }
  assert.match(pkg.scripts['test:mvp'], /ws571-local-mvp-e2e\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws580-mvp-workflow-usability\.test\.mjs/);
  assert.match(pkg.scripts['test:mvp'], /ws581-release-readiness\.test\.mjs/);
});

test('WS581 root README and handoff link the sample and workflow entrypoint', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  assert.match(readme, /LOCAL-MVP-HANDOFF\.md/);
  assert.match(readme, /mvp:workflow/);
  assert.match(readme, /mvp:smoke/);
  assert.match(readme, /test:mvp/);
  assert.match(readme, /local-task\.sample\.json/);

  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.match(handoff, /mvp:workflow/);
  assert.match(handoff, /local-task\.sample\.json/);
  assert.match(handoff, /npm run test:mvp/);
});

test('WS581 sample task file exists, matches workflow --sample-task, and passes intake shape', () => {
  const samplePath = path.join(ROOT, 'docs/examples/local-task.sample.json');
  const sample = JSON.parse(fs.readFileSync(samplePath, 'utf8'));
  assert.equal(sample.task_id, 'SAMPLE-001');
  const cli = spawnSync(process.execPath, [
    path.join(ROOT, 'm0.5/project-control/local-mvp-workflow.mjs'), '--sample-task',
  ], { cwd: '/tmp', encoding: 'utf8', timeout: 60000 });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  assert.deepEqual(JSON.parse(cli.stdout), sample);
});

test('WS581 WS571-WS580 tests derive ROOT from their own location (no checkout-specific literal)', () => {
  const files = [
    'ws571-local-mvp-e2e.test.mjs',
    'ws572-mvp-handoff.test.mjs',
    'ws573-local-task-intake.test.mjs',
    'ws574-isolated-submission.test.mjs',
    'ws575-isolated-board-view.test.mjs',
    'ws576-readiness-check.test.mjs',
    'ws577-isolated-task-export.test.mjs',
    'ws578-isolated-task-import.test.mjs',
    'ws579-isolated-mvp-roundtrip.test.mjs',
    'ws580-mvp-workflow-usability.test.mjs',
  ];
  for (const name of files) {
    const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/tests', name), 'utf8');
    assert.equal(src.includes('/home/user/linux-setup'), false, name);
    assert.match(src, /fileURLToPath\(import\.meta\.url\)/, name);
  }
});

test('WS581 workflow guide runs from a foreign cwd via absolute script path', () => {
  const cli = path.join(ROOT, 'm0.5/project-control/local-mvp-workflow.mjs');
  const help = spawnSync(process.execPath, [cli, '--help'], { cwd: '/tmp', encoding: 'utf8', timeout: 60000 });
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /mvp:workflow/);
  const guide = spawnSync(process.execPath, [cli, '--workspace', '/tmp/ws581-never-created-guide-ws', '--json'], { cwd: '/tmp', encoding: 'utf8', timeout: 60000 });
  assert.equal(guide.status, 0, guide.stderr || guide.stdout);
  const parsed = JSON.parse(guide.stdout);
  assert.equal(parsed.stage, 'NOT_CREATED');
  assert.equal(fs.existsSync('/tmp/ws581-never-created-guide-ws'), false);
});
