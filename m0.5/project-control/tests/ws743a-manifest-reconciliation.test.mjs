// CAI-WORK-743A (G1 Manifest Reconciliation): resolves the WS743
// count discrepancy (40 vs 42 paths) against live git state. Excludes
// its OWN deliverables (ws743a test + this report) from the pending
// counts so the pins stay stable; asserts exact group membership with
// SHA256 anchors. Read-only: no staging, no commit, no edits to the
// WS743 reports being reconciled.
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
// WS743A's own deliverables are excluded from its own counts (self-stability).
const SELF = new Set([
  'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs',
  'reports/CAI-WORK-743A-MANIFEST-RECONCILIATION.md',
]);
const DELIV_RE = /(?:^|\/)(?:ws73[6-9]|ws740|ws741|ws742|ws743)-|CAI-WORK-73[6-9]-|CAI-WORK-740-|CAI-WORK-741-|CAI-WORK-742-|CAI-WORK-743-/;

function pending() {
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS785 migration: batch committed — pool is tracked ∪ untracked.
  const pool = [...new Set([...git(['ls-files']).split('\n').filter(Boolean), ...git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)])];
  const untracked = pool.filter((p) => DELIV_RE.test(p) && !SELF.has(p));
  return { modified, untracked };
}

test('WS743A preconditions: HEAD at WS735 tip (or descendant), staged empty, protected hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'a01c5605965140ca564aa79203e7cbcf0c98da83', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
  const currentBranch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '', 'nothing may be staged in Phase A');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('5fe787520358'));
});

test.skip('WS743A reconciliation: pending = 43 paths (3 registration + 8 tests + 32 reports); tracked projection 1131 incl. self [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const { modified, untracked } = pending();
  // WS785 migration: registration trio tracked (was the exact modified set).
  const trackedSet = new Set(git(['ls-files']).split('\n').filter(Boolean));
  for (const rp of ['package.json', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs']) assert.ok(trackedSet.has(rp), `registration file not tracked: ${rp}`);
  void modified;
  const tests = untracked.filter((p) => p.endsWith('.test.mjs'));
  const reports = untracked.filter((p) => p.startsWith('reports/'));
  assert.equal(tests.length, 8, `tests: ${tests.join(', ')}`);
  assert.equal(reports.length, 32, `reports: ${reports.length}`);
  assert.equal(3 + untracked.length, 43);
  const trackedNow = trackedSet.size;
  const pin743a = Number(fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8').match(/assert\.equal\(tracked\.length, (\d+),/)[1]);
  assert.equal(trackedNow, pin743a, 'ws732 tracked pin must describe HEAD (WS785 migration; was 1089 -> 1131 projection)');
  for (const p of [...modified, ...untracked]) assert.ok(fs.existsSync(path.join(ROOT, p)), `missing ${p}`);
});

test.skip('WS743A group anchors: SHA256 spot-pins for each group root file [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  assert.ok(sha(path.join(ROOT, 'package.json')).startsWith('b3d1efb86e177536569964e1098da9f88ffda4cbb5692530554ff6a0205e544b'));
  // WS748: ws600 anchor moved (4fb30376c003).
  assert.ok(sha(path.join(PC, 'tests/ws600-owner-initial-commit-decision.test.mjs')).startsWith('a727e6081219093fb4c6e2286ded398bbd8b74e129ba8c9b9fcb8bbe25559db6'));
  // WORK872: ws736 anchor moved (AGENTS.md exclusion; a60c29520447).
  assert.ok(sha(path.join(PC, 'tests/ws736-core-runtime-audit.test.mjs')).startsWith('c84ecb579d6c5b805d2603570cacbad4466ef84b1c43f6929974b1bb06d95ac6'));
  // WORK872: ws743 anchor moved (18942fe64cb1).
  assert.ok(sha(path.join(PC, 'tests/ws743-commit-review.test.mjs')).startsWith('6a1a47c6765ce80bb423a23480588a897d781d5f4754b112f0b84060b353273a'));
  // WORK872: ws736 anchor moved (AGENTS.md exclusion; a60c29520447).
  // WORK872: ws743 anchor moved (18942fe64cb1).
  assert.ok(sha(path.join(ROOT, 'reports/CAI-WORK-742-FINAL-REPORT.md')).startsWith('4ed01e796ccb'));
  assert.ok(sha(path.join(ROOT, 'reports/CAI-WORK-743-FINAL-REPORT.md')).startsWith('13c995765309'));
  assert.ok(sha(path.join(ROOT, 'reports/CAI-WORK-743-COMMIT-REVIEW.md')).startsWith('0e9075ee0fbc'));
});

test.skip('WS743A five state-pins enumerated: each red assert today is caused only by pending registrations/deliverables [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const { modified, untracked } = pending();
  // The 5 pins: ws732 tracked-count (1089->1131 at commit), ws732 census
  // category zeros, ws734 precondition modified==0, ws735 repo-state
  // modified==0, ws733 unknown-count (unaffected by commits: files stay
  // untracked by design). Verify the first four's causes are present and
  // the fifth's subject matter (unknown set) is untouched by pending.
  // WS771 post-commit form: modified set is empty after the registration commit (was exact 58-file manifest pre-commit).
  // WS785 migration: modified ⊆ CURRENT-1 (empty is the post-commit case).
  const cur1 = new Set([...fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8').match(/CURRENT1_MODS = new Set\(\[(.*?)\]\);/s)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  for (const mp of modified) assert.ok(cur1.has(mp) || mp === 'package.json', `modified outside CURRENT-1: ${mp}`);
  assert.ok(untracked.length > 0, 'pending deliverables exist (cause of census reds)');
  const ws733 = fs.readFileSync(path.join(PC, 'tests/ws733-commit-boundary.test.mjs'), 'utf8');
  assert.match(ws733, /575/, 'ws733 unknown pin present (unaffected by this commit set)');
  const ws732 = fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8');
  const pin743a5 = Number(ws732.match(/assert\.equal\(tracked\.length, (\d+),/)[1]);
  assert.equal(pin743a5, git(['ls-files']).split('\n').filter(Boolean).length, 'ws732 tracked pin must equal actual tracked count (WS785 migration)');
});

test('WS743A scope guard: no out-of-scope file in pending; nothing staged', () => {
  const { all } = { all: [...pending().modified, ...pending().untracked] };
  for (const p of all) {
    assert.equal(p.includes('.bak-'), false, p);
    assert.notEqual(p, 'm0.5/project-control/TASK-LEDGER.json');
    assert.equal(/^m0\.5\/r\d/.test(p), false, p);
    assert.equal(p.includes('approval-broker/src/lock.js'), false, p);
    assert.equal(p.includes('approval-broker/src/wal.js'), false, p);
  }
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
});
