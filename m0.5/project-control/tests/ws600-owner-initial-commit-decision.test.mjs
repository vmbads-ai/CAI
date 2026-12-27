import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';

// WS600 (CAI-GRANT-P2-WS600-OWNER-INITIAL-COMMIT-DECISION): the committed
// HEAD tree must contain exactly the Owner-approved initial-commit manifest
// from WS599 (minus the explicitly excluded operational ledger, protected
// broker files and governance register).
// WS601 supersession: after the Owner confirmed the initial commit afea4ce,
// "staged index equals manifest / no commit exists" became "HEAD tree
// equals manifest / HEAD is the baseline root commit". The WS600 report is
// a point-in-time record and still contains its original pre-commit wording.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
}
// WS967A: manifest lich su dong bang thanh fixture co dinh. Truoc day
// expectedManifest/expectedHeadTree quet cay HIEN TAI roi tru danh sach
// loai tru thu cong, nen moi file moi trong thu muc duoc quet (vd 9 file
// WS966/PR166) lam test lich su fail du cay afea4ce khong doi. Fixture:
// 567 duong dan cua cay afea4ce, sap xep, noi bang '\n' + '\n' cuoi,
// sha256 khoa dung tap hop do; file moi o HEAD khong anh huong nua.
const BASELINE_TREE_SHA256 = '62053fb8f0e1b0024c151f8458ef6b29732abafa7c4ac8d99b13d0a5e58f4198';
function baselinePresent(sha) {
  return git(['cat-file', '-e', `${sha}^{commit}`]).status === 0;
}
function assertBaselineTree(treeList) {
  assert.equal(treeList.length, 567, 'baseline commit must contain exactly 567 files');
  const digest = crypto.createHash('sha256').update(treeList.join('\n') + '\n').digest('hex');
  assert.equal(digest, BASELINE_TREE_SHA256, 'afea4ce tree must equal the frozen WS600 approved manifest exactly');
  for (const excluded of ['m0.5/project-control/TASK-LEDGER.json', 'm0.5/approval-broker/src/lock.js', 'm0.5/approval-broker/src/wal.js']) {
    assert.ok(!treeList.includes(excluded), `excluded path must stay out of baseline: ${excluded}`);
  }
}

test('WS600 afea4ce tree equals the approved manifest exactly (ledger/register/protected excluded)', (t) => {
  // WS603: historical assertion kept against the afea4ce commit itself;
  // HEAD has since moved to 9c25f9a, then 4bbc0a7 (asserted in the next test).
  // WS967A: clone squash/public khong co lich su day du thi skip ro ly do,
  // khong fail gia; repo du lich su van khoa dung fixture.
  if (!baselinePresent('afea4ce945186d2b4b8277bf62610383dce27bbc')) {
    t.skip('WS967A: baseline afea4ce absent (squash/public clone without full history)');
    return;
  }
  const tree = git(['ls-tree', '-r', '--name-only', 'afea4ce945186d2b4b8277bf62610383dce27bbc']);
  assert.equal(tree.status, 0, tree.stderr || tree.stdout);
  assertBaselineTree(tree.stdout.split('\n').filter(Boolean).sort());
});

test.skip('WS600 history contains the WS603 commit (parent 9c25f9a locked) and decision report records the conditional approval [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  // WS608 form: locked commit must be an ancestor of HEAD; its parentage
  // and contents are locked at the fixed SHAs (WS601/WS602/WS603 tests).
  const anc = git(['merge-base', '--is-ancestor', '4bbc0a71c3608df53125d6b9b38d7b9067a4133a', 'HEAD']);
  assert.equal(anc.status, 0, 'locked WS603 commit 4bbc0a7 must be an ancestor of HEAD');

  const report = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-600-OWNER-INITIAL-COMMIT-DECISION-REPORT.md'), 'utf8');
  for (const needle of [
    'OWNER_INITIAL_COMMIT_STAGED_READY',
    'APPROVED WITH CONDITIONS',
    'Chưa tạo commit',
    'EXCLUDED',
    'NOT_TESTED',
    'test:mvp',
  ]) {
    assert.ok(report.includes(needle), needle);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws600-owner-initial-commit-decision\.test\.mjs/);
});
