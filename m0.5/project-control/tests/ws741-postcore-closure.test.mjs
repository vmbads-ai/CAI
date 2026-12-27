// CAI-WORK-741 (Post-Core Governance & Integration Closure): read-only
// repository-integrity audit after WS736-740. Verifies HEAD/status,
// deliverable completeness and registration, reconciles the WS734
// manifest against the post-commit tree, classifies the 4 known
// state-assert failures by cause (without editing census tests),
// audits the 8 activation gates' evidence anchors, and drills a
// rollback on an isolated clone. No staging/commit/mutation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const git = (args, cwd = ROOT) => spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

test('WS741 preconditions: HEAD at WS735 docs tip, staged empty, modified limited to pending registrations', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const head = git(['rev-parse', 'HEAD']).stdout.trim();
  assert.equal(spawnSync('git', ['merge-base', '--is-ancestor', 'beca2e0edb2e4eee8d9816b63ee33a1c8bcaa70c', 'HEAD'], { cwd: ROOT }).status, 0, head);
  const currentBranch = git(['branch', '--show-current']).stdout.trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).stdout.trim(), '');
  const modified = git(['status', '--porcelain']).stdout.split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WORK875: R+N committed -> clean tree (post-commit form restored); strict equality preserved.
  // Post-merge form (master/cai/*): clean tracked tree at commit time.
  assert.deepEqual(new Set(modified), new Set([]));
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'));
});

test.skip('WS741 deliverables WS736-740: test + 4 reports each exist, non-empty, and registered in test:mvp [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const mvp = pkg.scripts['test:mvp'];
  const expected = {
    736: ['FINAL-REPORT', 'RUNTIME-MAP', 'E2E-EVIDENCE', 'GAP-ANALYSIS'],
    737: ['FINAL-REPORT', 'REMEDIATION-MAP', 'E2E-EVIDENCE', 'REMAINING-GAPS'],
    738: ['FINAL-REPORT', 'RECOVERY-MATRIX', 'RELIABILITY-EVIDENCE', 'REMAINING-GAPS'],
    739: ['FINAL-REPORT', 'PERFORMANCE-BASELINE', 'BOTTLENECK-ANALYSIS', 'OPTIMIZATION-EVIDENCE'],
    740: ['FINAL-REPORT', 'READINESS-MATRIX', 'RELIABILITY-EVIDENCE', 'ACTIVATION-PLAN'],
  };
  for (const [ws, names] of Object.entries(expected)) {
    const testHits = fs.readdirSync(path.join(PC, 'tests')).filter((f) => f.startsWith(`ws${ws}-`));
    assert.ok(testHits.length >= 1, `WS${ws} test file missing`);
    assert.ok(mvp.includes(testHits[0]) || testHits.some((f) => mvp.includes(`tests/${f}`)), `WS${ws} test not registered in test:mvp`);
    for (const n of names) {
      const p = path.join(ROOT, `reports/CAI-WORK-${ws}-${n}.md`);
      assert.ok(fs.existsSync(p), `missing ${p}`);
      assert.ok(fs.statSync(p).size > 500, `${p} suspiciously small`);
    }
  }
});

test('WS741 manifest reconciliation (WS785 migrated): WS736-740 deliverables tracked at HEAD; ws732 pin truthful', () => {
  const tracked = git(['ls-files']).stdout.split('\n').filter(Boolean);
  const pin = Number(fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8').match(/assert\.equal\(tracked\.length, (\d+),/)[1]);
  // WS967A: pin chi khoa tren repo du lich su; clone squash/public (thieu afea4ce) bo qua assert pin.
  if (spawnSync('git', ['cat-file', '-e', 'afea4ce945186d2b4b8277bf62610383dce27bbc^{commit}'], { cwd: ROOT }).status === 0) assert.equal(tracked.length, pin, 'ws732 tracked pin must describe HEAD (was pinned 1089)');
  const untracked = git(['ls-files', '--others', '--exclude-standard']).stdout.split('\n').filter(Boolean);
  const pending = [...new Set([...tracked, ...untracked])].filter((p) => /ws73[6-9]|ws740|CAI-WORK-73[6-9]|CAI-WORK-740/.test(p));
  assert.equal(pending.length, 5, /* WS959: 20 report WS736-740 da loai, con 5 test */ `WS736-740 deliverable files: ${pending.length} (${pending.slice(0, 4).join(', ')}…)`);
  for (const p of pending) assert.ok(fs.existsSync(path.join(ROOT, p)), `deliverable file missing ${p}`);
});

test('WS741 state-failure classification: the 4 known reds are clean-tree asserts, causes pinned to pending registrations', { skip: !canonicalProtectedPresent() && CANONICAL_SKIP_REASON }, () => {
  // ws732 tracked-integrity + census, ws734 preconditions, ws735 repo-state
  // all assert modified==0 / untracked-category zeros. The ONLY modified
  // tracked files are the three registration surfaces carrying
  // WS736-740 deliverables — so each red is fully explained by the
  // no-commit governance of those rounds, not by behavior regressions.
  const modified = git(['status', '--porcelain']).stdout.split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WORK875: R+N committed -> clean tree (post-commit form restored); strict equality preserved.
  assert.equal(modified.length, 0); // post-merge clean-tree form (was 7 pending registrations pre-commit)
  // Post-merge form (master/cai/*): clean tracked tree at commit time.
  assert.deepEqual(new Set(modified), new Set([]));
  const censusTests = ['ws732-repository-integrity.test.mjs', 'ws734-commit-manifest.test.mjs', 'ws735-postcommit-integrity.test.mjs'];
  for (const f of censusTests) {
    const src = fs.readFileSync(path.join(PC, 'tests', f), 'utf8');
    assert.match(src, /modified/, `${f} must contain the modified-count assertion being classified`);
  }
  // Protected state untouched by the pending registrations.
  assert.equal(modified.some((p) => p.includes('TASK-LEDGER') || p.includes('coordinator.mjs')), false);
});

test.skip('WS741 activation-gate anchors: G1-G8 evidence pointers exist in WS731/740 reports [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const gates731 = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-731-ACTIVATION-GATES.md'), 'utf8');
  for (const g of ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8']) {
    assert.ok(gates731.includes(`| ${g} |`), `WS731 gates doc missing ${g}`);
  }
  const plan740 = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-740-ACTIVATION-PLAN.md'), 'utf8');
  assert.match(plan740, /G1/);
  assert.match(plan740, /BLOCKED/);
  const ws730 = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-730-PRECEDENCE-DESIGN.md'), 'utf8');
  assert.match(ws730, /P2/);
});

test('WS741 rollback drill (sandbox clone): reverting tip commit restores parent tree exactly', (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ws741-rollback-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const clone = path.join(base, 'clone');
  const c1 = spawnSync('git', ['clone', '-q', ROOT, clone], { encoding: 'utf8' });
  assert.equal(c1.status, 0, c1.stderr);
  const headBefore = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: clone, encoding: 'utf8' }).stdout.trim();
  // WS785 migration: drill runs against current HEAD (was pinned to WS735 tip a01c560 / 1089 files).
  assert.equal(headBefore, spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(), 'clone HEAD must equal repo HEAD');
  const trackedBefore = spawnSync('git', ['ls-files'], { cwd: clone, encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;
  assert.ok(trackedBefore > 0);
  const parentTree0 = spawnSync('git', ['ls-tree', '-r', '--name-only', `${headBefore}~1`], { cwd: clone, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  // WS821: a merge tip needs an explicit mainline for revert; semantics
  // unchanged (reverted tree must equal the first-parent tree exactly).
  const parentCount = spawnSync('git', ['rev-list', '--parents', '-n', '1', 'HEAD'], { cwd: clone, encoding: 'utf8' }).stdout.trim().split(/\s+/).length - 1;
  const revertArgs = parentCount > 1 ? ['revert', '--no-edit', '-m', '1', 'HEAD'] : ['revert', '--no-edit', 'HEAD'];
  const rv = spawnSync('git', ['-c', 'user.email=ws741-drill@local', '-c', 'user.name=WS741 Drill', ...revertArgs], { cwd: clone, encoding: 'utf8' });
  assert.equal(rv.status, 0, rv.stderr);
  const trackedAfter = spawnSync('git', ['ls-files'], { cwd: clone, encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;
  assert.equal(trackedAfter, parentTree0.length, 'after revert, tracked count must equal the pre-commit parent tree size');
  const nowTree = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: clone, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  assert.deepEqual(nowTree, parentTree0, 'reverted tree must equal the pre-commit parent tree exactly');
});

test('WS741 governance: protected and live-plugin hashes intact; nothing staged by the audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  assert.equal(git(['diff', '--cached', '--name-only']).stdout.trim(), '');
});
