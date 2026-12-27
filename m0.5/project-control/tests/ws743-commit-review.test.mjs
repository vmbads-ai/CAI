// CAI-WORK-743 (Owner Commit Review & Scoped Execution) — PHASE A/B ONLY:
// recomputes the exact pending manifest (40 paths), pins per-file
// SHA256 anchors for the review table, enumerates the state-pins that
// must be handled at commit time, and confirms protected hashes /
// clean staging. This round performs NO staging and NO commit;
// execution requires explicit Owner approval per commit group.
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
const DELIVERABLE_RE = /(?:^|\/)(?:ws73[6-9]|ws740|ws741|ws742|ws743)-|CAI-WORK-73[6-9]-|CAI-WORK-740-|CAI-WORK-741-|CAI-WORK-742-|CAI-WORK-743-/;

function pendingSet() {
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  const deliverables = untracked.filter((p) => DELIVERABLE_RE.test(p));
  return { modified, deliverables, all: [...modified, ...deliverables] };
}

test('WS743 preconditions (§A.4): HEAD at WS735 tip, nothing staged, protected hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(spawnSync('git', ['merge-base', '--is-ancestor', 'beca2e0edb2e4eee8d9816b63ee33a1c8bcaa70c', 'HEAD'], { cwd: ROOT }).status, 0);
  const currentBranch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '', 'Phase A/B: nothing may be staged');
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('5fe787520358'));
});

test.skip('WS743 manifest exactness (§A.2-3, as reconciled by WS743A): 43 paths = 3 registration + 8 tests + 32 reports; anchors hash-pinned [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const { modified, deliverables, all } = pendingManifestSafe();
  // WS785 migration: modified must stay inside the living CURRENT-1
  // manifest parsed from ws732 (was: exact 58-file equality pre-commit).
  const cur1 = new Set([...fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8').match(/CURRENT1_MODS = new Set\(\[(.*?)\]\);/s)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
  for (const mp of modified) assert.ok(cur1.has(mp) || mp === 'package.json', `modified outside CURRENT-1 manifest: ${mp}`);
  const REG3 = ['package.json', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs'];
  const trackedNow743 = new Set(git(['ls-files']).split('\n').filter(Boolean));
  for (const rp of REG3) assert.ok(trackedNow743.has(rp), `registration file not tracked: ${rp}`);

  const tests = deliverables.filter((p) => p.endsWith('.test.mjs'));
  const reports = deliverables.filter((p) => p.startsWith('reports/'));
  assert.equal(tests.length, 8, `test deliverables: ${tests.join(', ')}`);
  assert.equal(reports.length, 32, `report deliverables: ${reports.length}`);
  assert.equal(new Set([...REG3, ...deliverables]).size, 43);
  for (const p of all) assert.ok(fs.existsSync(path.join(ROOT, p)), `manifest file missing: ${p}`);
  // SHA256 anchors recorded in COMMIT-REVIEW (drift guards for review).
  assert.ok(sha(path.join(ROOT, 'package.json')).startsWith('5c7ab402bf5e28cdc6c8c0b63e1c70a9946949b98f269d209f013270f11e88d6'));
  // WS748: ws600 anchor moved (post-baseline deletions added; new sha 4fb30376c003).
  assert.ok(sha(path.join(PC, 'tests/ws600-owner-initial-commit-decision.test.mjs')).startsWith('a727e6081219093fb4c6e2286ded398bbd8b74e129ba8c9b9fcb8bbe25559db6'));
  assert.ok(sha(path.join(ROOT, 'reports/CAI-WORK-742-FINAL-REPORT.md')).startsWith('4ed01e796ccb'));
  assert.ok(sha(path.join(PC, 'tests/ws742-commit-readiness.test.mjs')).startsWith('5d33476055f7faca9479214ce1513b10e102b582cfb90bc92a50cff0cc7af2a2'));
  // FORBIDDEN set stays out.
  for (const p of all) {
    assert.equal(p.includes('.bak-'), false, p);
    assert.notEqual(p, 'm0.5/project-control/TASK-LEDGER.json');
    assert.equal(/^m0\.5\/r\d/.test(p), false, p);
  }
});
function pendingManifestSafe() {
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS785 migration: the batch is committed; pool is tracked ∪ untracked
  // (same deliverable paths, now mostly tracked).
  const untracked = [...new Set([...git(['ls-files']).split('\n').filter(Boolean), ...git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)])];
  const deliverables = untracked.filter((p) => DELIVERABLE_RE.test(p));
  return { modified, deliverables, all: [...modified, ...deliverables] };
}

test('WS743 state-pin inventory (§A.5): pins that must move at commit time are enumerated and currently truthful', () => {
  const ws732 = fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8');
  // WS785 migration: pin must describe the current HEAD tree (was 1089).
  const pin743 = Number(ws732.match(/assert\.equal\(tracked\.length, (\d+),/)[1]);
  // WS967A: pin chi khoa tren repo du lich su; clone squash/public (thieu afea4ce) bo qua assert pin.
  if (spawnSync('git', ['cat-file', '-e', 'afea4ce945186d2b4b8277bf62610383dce27bbc^{commit}'], { cwd: ROOT }).status === 0) assert.equal(pin743, git(['ls-files']).split('\n').filter(Boolean).length, 'ws732 tracked pin must equal actual tracked count');
  // WORK872: ws732 tests pin moved 0 -> 2 (ws858/ws860 untracked tests, WORK871).
  // WORK875: ws732 tests pin back to 0 (ws858/ws860 registered by R+N commit).
  assert.match(ws732, /counts\['tests'\] \|\| 0, 0/);
  const ws734 = fs.readFileSync(path.join(PC, 'tests/ws734-commit-manifest.test.mjs'), 'utf8');
  assert.match(ws734, /CURRENT1_MODS/, 'WS734 CURRENT-1 subset form present (WS785 migration)');
  const ws735 = fs.readFileSync(path.join(PC, 'tests/ws735-postcommit-integrity.test.mjs'), 'utf8');
  assert.match(ws735, /CURRENT1_MODS/, 'WS735 CURRENT-1 subset form present (WS785 migration)');
});

test('WS743 dependency spot-check: pending test files import only tracked/pending modules', () => {
  const { deliverables, all } = pendingManifestSafe();
  const tracked = new Set(git(['ls-files']).split('\n').filter(Boolean));
  const allowed = new Set([...tracked, ...all]);
  const impRe = /(?:from|import|require\(|import\()\s*\(?\s*['"](\.[^'"]+)['"]/g;
  const unresolved = [];
  for (const p of deliverables) {
    if (!p.endsWith('.test.mjs')) continue;
    const src = fs.readFileSync(path.join(ROOT, p), 'utf8');
    for (const m of src.matchAll(impRe)) {
      const spec = m[1];
      if (/[*\\[\]]/.test(spec)) continue;
      const target = path.normalize(path.join(path.dirname(p), spec)).replace(/\\/g, '/');
      const cands = [target, `${target}.mjs`, `${target}.js`, path.join(target, 'index.mjs').replace(/\\/g, '/')];
      if (cands.some((c) => allowed.has(c))) continue;
      if (!cands.some((c) => fs.existsSync(path.join(ROOT, c)))) continue; // generated-fixture pattern (classified in WS734)
      unresolved.push(`${p} -> ${spec}`);
    }
  }
  assert.deepEqual(unresolved, [], `unresolved: ${unresolved.slice(0, 6).join(' | ')}`);
});

test('WS743 governance: plugin live untouched, RECORD store absent, nothing staged', () => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  // User-side config: verify live plugin hash matches local (untouched), not canonical (outside repo scope per WS700-711)
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '', 'Phase A/B must stage nothing');
});
