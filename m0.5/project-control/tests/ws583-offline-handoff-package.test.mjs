import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS, checkHandoffPackage } from '../local-handoff-check.mjs';

// WS583 (CAI-GRANT-P2-WS583-HANDOFF-PACKAGE-AUDIT): the offline handoff
// package is structurally checkable. MVP tier is the minimal runtime path;
// integrated tier adds everything the full test suites read. The checker
// itself is read-only and creates nothing.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT, 'm0.5/project-control/local-handoff-check.mjs');
function runCli(args, { cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 60000 });
}

test('WS583 both tiers pass on this checkout and are read-only', () => {
  for (const tier of ['mvp', 'integrated']) {
    const r = checkHandoffPackage({ root: ROOT, tier });
    assert.equal(r.ok, true, `${tier}: ${JSON.stringify(r.report?.missing || r.error)}`);
    assert.equal(r.report.tier, tier);
    assert.equal(r.report.read_only, true);
    assert.equal(r.report.missing_count, 0);
    assert.equal(r.report.authorization.granted, false);
    assert.equal(r.report.authorization.decision, 'NOT_GRANTED');
  }
  const human = runCli(['--tier', 'integrated']);
  assert.equal(human.status, 0, human.stderr || human.stdout);
  assert.match(human.stdout, /LOCAL_HANDOFF_CHECK: PASS \(tier integrated, read-only\)/);
});

test('WS583 tier lists distinguish MVP-minimal from full integrated requirements', () => {
  const mvp = HANDOFF_TIERS.mvp;
  const integratedOnly = HANDOFF_TIERS.integrated.filter(p => !mvp.includes(p));
  // MVP tier must stay lean: no broker/distributed test trees required.
  assert.equal(mvp.some(p => p.startsWith('m0.5/approval-broker/tests')), false);
  assert.equal(mvp.some(p => p.startsWith('m0.5/r76-distributed')), false);
  assert.ok(mvp.includes('m0.5/project-control/local-task-board-view.mjs'));
  // WS608: operational ledger is never committed and cannot be required by
  // a portable tier; dispatch-authorizer (broker adapter) is required.
  assert.equal(mvp.includes('m0.5/project-control/TASK-LEDGER.json'), false);
  assert.equal(HANDOFF_TIERS.integrated.includes('m0.5/project-control/TASK-LEDGER.json'), false);
  // dispatch-authorizer imports the broker runtime -> integrated tier only
  // (keeps the mvp tier import-closed; see WS587 closure test).
  assert.equal(mvp.includes('m0.5/project-control/dispatch-authorizer.mjs'), false);
  assert.ok(HANDOFF_TIERS.integrated.includes('m0.5/project-control/dispatch-authorizer.mjs'));
  assert.ok(mvp.includes('docs/examples/local-task.sample.json'));
  assert.ok(mvp.includes('m0.5/project-control/local-handoff-check.mjs'));
  // Integrated tier adds the fixture/artifact surface the older suites read.
  for (const p of [
    'm0.5/CAI-VALIDATED-CANDIDATES.json',
    'm0.5/CAI-TEST-MANIFEST.json',
    'm0.5/r76-distributed/tests/r76-hardening.test.mjs',
    'm0.5/redbox-connector/connector.mjs',
    'm0.5/bin/cai-audit-durability.mjs',
    'package-lock.json',
  ]) {
    assert.ok(HANDOFF_TIERS.integrated.includes(p), p);
  }
  assert.ok(integratedOnly.length > 0);
});

test('WS583 missing directories are reported by name and nothing is created', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws583-check-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const empty = checkHandoffPackage({ root: base, tier: 'mvp' });
  assert.equal(empty.ok, false);
  assert.equal(empty.exitCode, 1);
  assert.equal(empty.report.missing_count, empty.report.required_count);
  assert.ok(empty.report.missing.includes('m0.5/project-control/task-board.mjs'));
  assert.ok(empty.report.missing.includes('docs/examples/local-task.sample.json'));

  const cliRun = runCli(['--root', base, '--json']);
  assert.equal(cliRun.status, 1);
  const report = JSON.parse(cliRun.stderr);
  assert.equal(report.ok, false);
  assert.equal(report.missing_count, report.required_count);
  assert.deepEqual(fs.readdirSync(base), []);

  // Each required directory present-but-empty still reports its files missing.
  fs.mkdirSync(path.join(base, 'm0.5/project-control'), { recursive: true });
  const partial = checkHandoffPackage({ root: base, tier: 'mvp' });
  assert.equal(partial.ok, false);
  assert.ok(partial.report.missing.includes('m0.5/project-control/task-board.mjs'));
  assert.equal(partial.report.missing.includes('m0.5/project-control'), false);
});

test('WS583 unknown tier and usage errors fail closed with exit 2', (t) => {
  fs.mkdtempSync(path.join(os.tmpdir(), 'ws583-tier-'));
  const bad = checkHandoffPackage({ root: ROOT, tier: 'everything' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'UNKNOWN_TIER');

  const help = runCli(['--help']);
  assert.equal(help.status, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /--tier mvp\|integrated/);

  for (const args of [['--tier'], ['--root'], ['--tier', 'bogus'], ['--bogus'], ['positional']]) {
    const r = runCli(args);
    assert.equal(r.status, 2, `args=${JSON.stringify(args)}`);
    assert.match(r.stderr, /USAGE_ERROR|--tier must be/);
  }
});

test('WS583 checker source spawns nothing and writes nothing', () => {
  const src = fs.readFileSync(CLI, 'utf8');
  assert.doesNotMatch(src, /child_process|spawnSync|execSync|execFile/);
  assert.doesNotMatch(src, /writeFileSync|appendFileSync|mkdirSync|rmSync|renameSync/);
  assert.match(src, /HANDOFF_TIERS/);
});

test('WS583 package scripts include the checker path via test:mvp wiring', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws583-offline-handoff-package\.test\.mjs/);
  assert.equal(pkg.scripts['mvp:workflow'], 'node m0.5/project-control/local-mvp-workflow.mjs');
});
