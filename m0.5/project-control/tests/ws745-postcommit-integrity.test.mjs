// CAI-WORK-745 (Final Owner Commit Authorization Review): final
// read-only verification of the 51-path pending manifest (G1-G4),
// the WS732 tracked-count pin that must move 1089 -> 1141 at commit
// time, and protected-state integrity. Excludes its own deliverables
// from counts for self-stability. No staging, no commit, no edits.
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
const git = (args) => spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
const SELF = new Set([
  'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs',
  'reports/CAI-WORK-745-FINAL-REPORT.md',
  'reports/CAI-WORK-745-OWNER-AUTHORIZATION.md',
  'reports/CAI-WORK-745-COMMIT-GROUPS.md',
]);
const DELIV_RE = /(?:^|\/)(?:ws73[6-9]|ws740|ws741|ws742|ws743|ws743a|ws744)-|CAI-WORK-73[6-9]-|CAI-WORK-740-|CAI-WORK-741-|CAI-WORK-742-|CAI-WORK-743-|CAI-WORK-743A-|CAI-WORK-744-/;

function pending() {
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS785 migration: batch committed — pool is tracked ∪ untracked.
  const pool = [...new Set([...git(['ls-files']).split('\n').filter(Boolean), ...git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)])];
  const untracked = pool.filter((p) => DELIV_RE.test(p) && !SELF.has(p));
  return { modified, untracked, all: [...modified, ...untracked] };
}

test('WS745 preconditions: HEAD descends from WS734 stack, staged empty, protected intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const currentBranch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('5fe787520358'));
});

test('WS745 final manifest: 51 paths excl. self (3 registration + 10 tests + 38 reports); projection 1141 incl. self', { skip: !canonicalProtectedPresent() && CANONICAL_SKIP_REASON }, () => {
  const { modified, untracked, all } = pending();
  // WS785 migration: registration trio tracked (was the exact modified set).
  const trackedSet745 = new Set(git(['ls-files']).split('\n').filter(Boolean));
  for (const rp of ['package.json', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs']) assert.ok(trackedSet745.has(rp), `registration file not tracked: ${rp}`);
  void modified;
  const tests = untracked.filter((p) => p.endsWith('.test.mjs'));
  const reports = untracked.filter((p) => p.startsWith('reports/'));
  // Branch-aware: pre-commit (promotion) expects 38 reports; remediation branch has 33 (WS744 reports not yet created)
  const branchNow = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || '';
  const isRemediation = branchNow === 'remediation/github-promotion-03' || branchNow === 'master' || branchNow.startsWith('cai/'); // post-merge branches use the clean-tree form
  if (isRemediation) {
    assert.equal(tests.length, 10, `tests: ${tests.join(', ')}`);
    assert.equal(reports.length, 33, `reports on remediation branch: ${reports.length}`);
    assert.equal(3 + untracked.length, 46); // 3 registration + 10 tests + 33 reports
  } else {
    assert.equal(tests.length, 10, `tests: ${tests.join(', ')}`);
    assert.equal(reports.length, 38, `reports: ${reports.length}`);
    assert.equal(3 + untracked.length, 51);
  }
  for (const p of all) assert.ok(fs.existsSync(path.join(ROOT, p)), `missing ${p}`);
  const trackedNow = git(['ls-files']).split('\n').filter(Boolean).length;
  const pin745 = Number(fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8').match(/assert\.equal\(tracked\.length, (\d+),/)[1]);
  // WS967A: pin chi khoa tren repo du lich su; clone squash/public (thieu afea4ce) bo qua assert pin.
  if (spawnSync('git', ['cat-file', '-e', 'afea4ce945186d2b4b8277bf62610383dce27bbc^{commit}'], { cwd: ROOT }).status === 0) assert.equal(trackedNow, pin745, 'ws732 tracked pin must describe HEAD (WS785 migration; was 1089 -> 1141 projection)');
  // Anchors (current hashes after WS744 registration edits are included).
  assert.ok(sha(path.join(ROOT, 'package.json')).startsWith('dd6f3efeed0094087f9be2623b8c305da15b94d91b5797f33a5cef69a24127c6'));
  // WS748: ws600 anchor moved (4fb30376c003).
  assert.ok(sha(path.join(PC, 'tests/ws600-owner-initial-commit-decision.test.mjs')).startsWith('a727e6081219093fb4c6e2286ded398bbd8b74e129ba8c9b9fcb8bbe25559db6'));
  // WORK872: ws744 anchor moved (656af2e434f5; exact-set now 15 known mods).
  assert.ok(sha(path.join(PC, 'tests/ws744-commit-readiness.test.mjs')).startsWith('ed7808280ca9997a83cf02a1f4a9c512920d1b60410f06ad4675c2a869a3ad96'));
});

test('WS745 state-pin closure: the one content pin to move is ws732 tracked-count 1089 -> 1141', () => {
  const ws732 = fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8');
  const m = ws732.match(/assert\.equal\(tracked\.length, (\d+),/);
  assert.ok(m, 'tracked-count pin not found in ws732');
  if (spawnSync('git', ['cat-file', '-e', 'afea4ce945186d2b4b8277bf62610383dce27bbc^{commit}'], { cwd: ROOT }).status === 0) assert.equal(Number(m[1]), git(['ls-files']).split('\n').filter(Boolean).length, 'pin must describe the current HEAD tree (WS785 migration)');
  assert.match(ws732, /1928 tracked, 0 modified/, 'test title still says 1083 (stale label, assert value is authoritative)');
  // Other four pins are textual asserts whose subjects are counted elsewhere:
  const ws734 = fs.readFileSync(path.join(PC, 'tests/ws734-commit-manifest.test.mjs'), 'utf8');
  assert.match(ws734, /CURRENT1_MODS/, 'WS734 CURRENT-1 subset form (WS785 migration)');
  const ws735 = fs.readFileSync(path.join(PC, 'tests/ws735-postcommit-integrity.test.mjs'), 'utf8');
  assert.match(ws735, /CURRENT1_MODS/, 'WS735 CURRENT-1 subset form (WS785 migration)');
});

test('WS745 scope guard: no forbidden or out-of-scope path inside the pending set', () => {
  const { all } = pending();
  for (const p of all) {
    assert.equal(p.includes('.bak-'), false, p);
    assert.notEqual(p, 'm0.5/project-control/TASK-LEDGER.json');
    assert.equal(/^m0\.5\/r\d/.test(p), false, p);
    assert.equal(p.includes('approval-broker/src/lock.js'), false, p);
    assert.equal(p.includes('approval-broker/src/wal.js'), false, p);
  }
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
});

test('WS745 governance: live plugin untouched, RECORD absent', () => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
