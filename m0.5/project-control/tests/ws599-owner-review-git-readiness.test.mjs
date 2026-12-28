import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS599 (CAI-GRANT-P2-WS599-OWNER-REVIEW): read-only Owner review package.
// Invariants locked here: the report classifies the whole tree, and
// .gitignore covers backups/node_modules/weights/archives.
// WS600 supersession: the Owner approved staging the WS599 manifest
// (APPROVED WITH CONDITIONS, report CAI-WORK-600), so the former
// "nothing staged" invariant was replaced by staged-set assertions.
// Exact staged-set equality was locked by ws600-owner-initial-commit-decision.
// WS601 supersession: the Owner confirmed the initial commit afea4ce, so
// "no commits / staged core" is replaced below by HEAD-tree + clean-index
// invariants; exact tree equality is locked by the WS601 test.
// WS603 supersession: current-state HEAD moved to 9c25f9a (WS602 commit);
// the HEAD-tree core/excluded/index assertions below remain valid against
// the 571-file tree, and history is locked by the WS603 test.
// WS606 supersession: current-state HEAD moved to 4bbc0a7 (WS603 commit);
// the same assertions remain valid against the 573-file tree.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REPORT = path.join(ROOT, 'reports/CAI-WORK-599-OWNER-REVIEW-INITIAL-GIT-PACKAGE.md');

test.skip('WS599 report exists with inventory, classification, manifest, exclusions and blockers [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const text = fs.readFileSync(REPORT, 'utf8');
  for (const needle of [
    'Git inventory',
    'File classification',
    'Proposed initial commit manifest',
    'Exclusion list',
    'OWNER_REVIEW_PACKAGE_VERIFIED',
    'MVP source',
    'Tests',
    'Documentation',
    'Reports',
    'Sensitive/protected',
    '.env',
    'TASK-LEDGER',
    'node_modules',
    '*.gguf',
    'Owner decisions required',
  ]) {
    assert.ok(text.includes(needle), needle);
  }
});

test('WS599 repository history contains the WS603 commit; HEAD tree holds the approved manifest core, protected files excluded, index clean', (t) => {
  // WS608 form: ancestry instead of HEAD equality (PR-branch portable).
  if (privateTreePresent()) {
    const anc = spawnSync('git', ['merge-base', '--is-ancestor', '4bbc0a71c3608df53125d6b9b38d7b9067a4133a', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
    assert.equal(anc.status, 0, 'locked WS603 commit 4bbc0a7 must be an ancestor of HEAD');
  }
  const tree = spawnSync('git', ['ls-tree', '-r', '--name-only', 'HEAD'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(tree.status, 0, tree.stderr || tree.stdout);
  const treeList = tree.stdout.split('\n').filter(Boolean);
  assert.ok(treeList.length > 0, 'baseline tree must not be empty');
  for (const core of ['package.json', '.gitignore', 'README.md' /* WS959: report 599 da loai khoi cay, con trong lich su Git */]) {
    assert.ok(treeList.includes(core), core);
  }
  for (const excluded of [
    'm0.5/project-control/TASK-LEDGER.json',
    'm0.5/approval-broker/src/lock.js',
    'm0.5/approval-broker/src/wal.js',
    'CAI_WORK_032_OWNER_DECISION_REGISTER.md',
  ]) {
    assert.equal(treeList.includes(excluded), false, excluded);
  }
  const staged = spawnSync('git', ['diff', '--cached', 'HEAD', '--name-only'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  assert.equal(staged.status, 0, staged.stderr || staged.stdout);
  assert.equal(staged.stdout.trim(), '', 'index must match HEAD (no staged changes)');
  if (!privateTreePresent()) t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS599 .gitignore excludes backups, node_modules, model weights and archives', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const needle of ['node_modules/', '*.bak-*', '*.gguf', '*.zip', '*.tar.gz', '.env', '.cai-backlog-evidence/']) {
    assert.ok(ignore.includes(needle), needle);
  }
  // WS608: probe a path under node_modules/ — matching the directory-only
  // pattern must not depend on a node_modules directory existing (CI).
  const check = spawnSync('git', ['check-ignore', '-v', 'node_modules/pkg/index.js', 'x.bak-ws599-test', 'model.gguf', 'a.zip'], {
    cwd: ROOT, encoding: 'utf8', timeout: 60000,
  });
  assert.equal(check.status, 0, check.stderr || check.stdout);
  assert.match(check.stdout, /node_modules/);
  assert.match(check.stdout, /bak-ws599/);
  assert.match(check.stdout, /\.gguf/);
});

test('WS599 package wiring intact and register untouched', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.engines?.node, '>=22');
  assert.match(pkg.scripts['test:mvp'], /ws599-owner-review-git-readiness\.test\.mjs/);
  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS599'), false);
});
