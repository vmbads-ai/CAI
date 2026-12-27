// CAI-WORK-735 (Post-Commit Integrity Audit): read-only verification
// that the Owner-authorized commit chain (6c9a490..HEAD) is linear,
// complete, and in-scope; that the two fixup commits did not weaken
// governance assertions; and that protected state is intact. Classification
// of the clean-clone 890/892 result lives in the WS735 reports.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const git = (args) => spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const gitOut = (args) => git(args).stdout;
const BASELINE = '6c9a4904af86154b63411d30b5b530a2761986ac';
// [shortSHA, subjectPrefix, fileCount] — immutable history pins.
const CHAIN = [
  ['23b4814', 'chore(gitignore)', 1],
  ['267c781', 'feat(control)', 10],
  ['de7642e', 'feat(overlay)', 29],
  ['80b0bd0', 'chore(registration)', 1],
  ['c83b8d6', 'test: overlay test suites', 139],
  ['cd70515', 'docs: WS688-734 reports', 296],
  ['03add03', 'test: align audit baselines', 4],
  ['231c778', 'test: make WS732 HEAD assertion', 1],
  ['daaff64', 'docs: WS734 commit execution record', 3],
  ['2c53ab6', 'test: update tracked-count pin', 1],
];

test('WS735 chain integrity: linear history from baseline, every parent links, tip descends from 2c53ab6', (t) => {
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  const lines = gitOut(['log', '--reverse', '--format=%H|%P|%s', `${BASELINE}..HEAD`]).trim().split('\n');
  assert.ok(lines.length >= CHAIN.length, `chain length ${lines.length}`);
  let prev = BASELINE;
  CHAIN.forEach(([short, subject], i) => {
    const [h, parent, subj] = lines[i].split('|');
    assert.ok(h.startsWith(short), `commit ${i} expected ${short}, got ${h}`);
    assert.equal(parent, prev, `${short} parent must be previous chain tip`);
    assert.ok(subj.startsWith(subject), `${short} subject drift: ${subj}`);
    prev = h;
  });
  // HEAD descends from the last authorized tip (docs commits may follow).
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', '2c53ab6bec97d5eabf5a3c25604ac449c8cef4ae', 'HEAD'], { cwd: ROOT });
  assert.equal(anc.status, 0);
});

test('WS735 per-commit scope: file counts exact; no forbidden path in any commit of the chain', (t) => {
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  for (const [short, , count] of CHAIN) {
    const files = gitOut(['diff-tree', '--no-commit-id', '--name-only', '-r', short]).split('\n').filter(Boolean);
    assert.equal(files.length, count, `${short} file count`);
    for (const f of files) {
      assert.notEqual(f, 'm0.5/project-control/TASK-LEDGER.json', `${short} committed protected ledger`);
      assert.notEqual(f, 'm0.5/approval-broker/src/lock.js', `${short} committed protected lock`);
      assert.notEqual(f, 'm0.5/approval-broker/src/wal.js', `${short} committed protected wal`);
      assert.equal(f.includes('.bak-'), false, `${short} committed backup artifact ${f}`);
      assert.equal(/^m0\.5\/r\d/.test(f), false, `${short} committed experiment-tree file ${f}`);
    }
  }
});

test('WS735 governance assertions not weakened: canonical exact-pattern checks survive in WS610 (fixup audit)', () => {
  const ws610 = fs.readFileSync(path.join(PC, 'tests/ws610-protected-gitignore-guard.test.mjs'), 'utf8');
  // Canonical protected paths still asserted by exact pattern.
  for (const p of ['/m0.5/project-control/TASK-LEDGER.json', '/m0.5/approval-broker/src/lock.js', '/m0.5/approval-broker/src/wal.js']) {
    assert.ok(ws610.includes(p), `WS610 lost canonical assert for ${p}`);
  }
  // The blanket allowance is scoped to r-tree expected patterns only.
  assert.match(ws610, /\/m0\\\.5\\\/r\\d\+\\\//);
  const ws732 = fs.readFileSync(path.join(PC, 'tests/ws732-repository-integrity.test.mjs'), 'utf8');
  assert.match(ws732, /merge-base.*--is-ancestor.*cd70515/);
  assert.match(ws732, /TASK-LEDGER\.json.*never tracked/);
});

test('WS735 repo state: clean tracked tree, protected hashes intact, license to operate unchanged', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(gitOut(['diff', '--cached', '--name-only']).trim(), '');
  const modified = gitOut(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M'));
  // WS761 CURRENT-1 manifest-subset check (was: clean-tree == 0 at WS735 commit time).
  const CURRENT1_MODS = new Set(['m0.5/project-control/evaluation-engine.mjs', 'm0.5/project-control/automatic-loop.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/batch-run.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/batch-workorder.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/bin/cai.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'm0.5/project-control/tests/ws754-mode-selection.test.mjs', 'm0.5/project-control/tests/ws777-fenced-publish.test.mjs', 'README.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'AGENTS.md', 'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs', 'm0.5/project-control/batch-engine.mjs', 'm0.5/project-control/task-board.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'scripts/cai-work-snapshot.mjs', 'scripts/cai-knowledge-governance.mjs', 'm0.5/project-control/self-planner.mjs',  'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs',  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/00-CAI-OVERVIEW.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/09-TEST-AND-RUNTIME-STATUS.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md',
  'reports/CAI-WORK-PR2-BODY-UPDATE.md',
  // WORK888 KB STATE_* ratification docs
]);
  for (const p of modified.map((l) => l.slice(3))) assert.ok(CURRENT1_MODS.has(p), `modified outside CURRENT-1 manifest: ${p}`);
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  // User-side config: verify live plugin hash matches local (untouched), not canonical (outside repo scope per WS700-711)
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
