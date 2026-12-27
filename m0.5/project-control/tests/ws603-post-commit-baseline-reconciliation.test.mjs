import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS603 (CAI-GRANT-P2-WS603-POST-COMMIT-RECONCILIATION): after the WS602
// commit 9c25f9a landed on the WS600 root afea4ce, lock the new baseline
// explicitly. Historical assertions in WS600/WS601 stay anchored to
// afea4ce; current-state assertions in WS597-WS602 now expect 9c25f9a.
// If HEAD moves again these tests fail with a drift message instead of a
// stale assumption; a later batch reconciles deliberately.
// WS606 supersession: HEAD moved to the WS603 commit 4bbc0a7 (parent
// 9c25f9a) when WS605 committed the WS603 reconciliation and pushed it to
// GitHub Private. This file now locks the full 3-commit chain; the WS603
// commit diff itself (9c25f9a..4bbc0a7) is the 10-file WS603 manifest.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PREV = 'afea4ce945186d2b4b8277bf62610383dce27bbc';
const MID = '9c25f9a8511f9822d1538d6485b86d841e4ab61d';
const CURRENT = '4bbc0a71c3608df53125d6b9b38d7b9067a4133a';
const COMMIT_602_FILES = [
  'docs/LOCAL-MVP-HANDOFF.md',
  'm0.5/project-control/tests/ws597-owner-decision-package.test.mjs',
  'm0.5/project-control/tests/ws598-offline-mvp-final-handoff.test.mjs',
  'm0.5/project-control/tests/ws599-owner-review-git-readiness.test.mjs',
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  'package.json',
  'reports/CAI-WORK-601-POST-INITIAL-COMMIT-INVARIANTS-REPORT.md',
  'reports/CAI-WORK-602-POST-WS601-COMMIT-READINESS.md',
];
const WS603_TRACKED_ALLOWLIST = new Set([
  'package.json',
  'docs/LOCAL-MVP-HANDOFF.md',
  'm0.5/project-control/tests/ws597-owner-decision-package.test.mjs',
  'm0.5/project-control/tests/ws598-offline-mvp-final-handoff.test.mjs',
  'm0.5/project-control/tests/ws599-owner-review-git-readiness.test.mjs',
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  // WS606 additionally edits this test file and hardens WP06 (test-only).
  'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
  'm0.5/project-control/tests/cai-supervisor.test.mjs',
  // WS607 additionally adds CI-environment skip guards (test-only).
  'm0.5/project-control/tests/ws568-opencode-cli-preflight.test.mjs',
  'm0.5/project-control/tests/ws569-sandbox-spawn-env.test.mjs',
  // WS608 CI portability fixes (tests + handoff tiers + workflow only).
  '.github/workflows/mvp.yml',
  'm0.5/project-control/local-handoff-check.mjs',
  'm0.5/project-control/tests/ws573-local-task-intake.test.mjs',
  'm0.5/project-control/tests/ws574-isolated-submission.test.mjs',
  'm0.5/project-control/tests/ws575-isolated-board-view.test.mjs',
  'm0.5/project-control/tests/ws576-readiness-check.test.mjs',
  'm0.5/project-control/tests/ws577-isolated-task-export.test.mjs',
  'm0.5/project-control/tests/ws578-isolated-task-import.test.mjs',
  'm0.5/project-control/tests/ws579-isolated-mvp-roundtrip.test.mjs',
  'm0.5/project-control/tests/ws580-mvp-workflow-usability.test.mjs',
  'm0.5/project-control/tests/ws583-offline-handoff-package.test.mjs',
  'm0.5/project-control/tests/ws585-offline-mvp-packager.test.mjs',
  'm0.5/project-control/tests/ws589-orchestration-integration.test.mjs',
  'm0.5/project-control/tests/ws590-guarded-runtime-rehearsal.test.mjs',
  'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs',
  'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs',
  'm0.5/project-control/tests/ws732-repository-integrity.test.mjs',
  'm0.5/project-control/tests/ws700-core-stability.test.mjs',
  'm0.5/project-control/tests/ws701-batch-execution.test.mjs',
  // WS761 CURRENT-1 (cont.): remaining WS761 remediation-patch files.
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
  'm0.5/project-control/tests/ws702-offline-continuity.test.mjs',
  'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs',
  'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs',
  'm0.5/project-control/tests/ws705-model-intelligence.test.mjs',
  'm0.5/project-control/tests/ws706-automatic-loop.test.mjs',
  'm0.5/project-control/tests/ws707-project-mode.test.mjs',
  'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs',
  'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs',
  'm0.5/project-control/tests/ws710-closure-readiness.test.mjs',
  'm0.5/project-control/tests/ws711-production-readiness.test.mjs',
  'm0.5/project-control/tests/ws712-operational-reliability.test.mjs',
  'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs',
  'm0.5/project-control/tests/ws715-compression-observability.test.mjs',
  'm0.5/project-control/tests/ws716-performance-observability.test.mjs',
  'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs',
  'm0.5/project-control/tests/ws718-model-allocation.test.mjs',
  'm0.5/project-control/tests/ws719-integration-audit.test.mjs',
  'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs',
  'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs',
  'm0.5/project-control/tests/ws722-integration-readiness.test.mjs',
  'm0.5/project-control/tests/ws723-contract-hardening.test.mjs',
  'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs',
  'm0.5/project-control/tests/ws725-risk-readiness.test.mjs',
  'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs',
  'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs',
  'm0.5/project-control/tests/ws728-ref-semantics.test.mjs',
  'm0.5/project-control/tests/ws729-runtime-integration.test.mjs',
  'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs',
  'm0.5/project-control/tests/ws731-architecture-closure.test.mjs',
  'm0.5/project-control/tests/ws733-commit-boundary.test.mjs',
  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs',
  'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs',
  'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs',
  'm0.5/project-control/tests/ws737-core-remediation.test.mjs',
  'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs',
  'm0.5/project-control/tests/ws739-performance-audit.test.mjs',
  'm0.5/project-control/tests/ws740-operational-readiness.test.mjs',
  'm0.5/project-control/tests/ws741-postcore-closure.test.mjs',
  'm0.5/project-control/tests/ws742-commit-readiness.test.mjs',
  'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs',
  'm0.5/project-control/tests/ws743-commit-review.test.mjs',
  'm0.5/project-control/tests/ws744-commit-readiness.test.mjs',
  'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs',
  'm0.5/project-control/tests/ws593-owner-decision-readiness.test.mjs',
  'm0.5/project-control/tests/ws594-offline-recovery-compat.test.mjs',
  // WS610 guard hardening.
  '.gitignore',
  // WS613 minimal CI compatibility fix (F1 bind + F2 assertion).
  'm0.5/project-control/sandbox-profile.mjs',
  'm0.5/project-control/tests/ws567-sandbox-system-binds.test.mjs',
  // WS615: ws582 wrapper assertion follows the ws567 transparent skips.
  'm0.5/project-control/tests/ws582-integrated-test-portability.test.mjs',
  // WS619 portability guards/fixtures (canonical-bound tests).
  'm0.5/project-control/tests/helpers/ws608-protected-fixture.mjs',
  'm0.5/project-control/tests/b12-schema-migration.test.mjs',
  'm0.5/project-control/tests/backlog-executor.test.mjs',
  'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs',
  'm0.5/project-control/tests/blk010-recovery.test.mjs',
  'm0.5/project-control/tests/cai-supervisor.test.mjs',
  'm0.5/project-control/tests/core-e2e.integration.test.mjs',
  'm0.5/project-control/tests/e04-write-ordering-fsync.test.mjs',
  'm0.5/project-control/tests/e05-approval-identity.test.mjs',
  'm0.5/project-control/tests/f-dispatch-gate.test.mjs',
  'm0.5/project-control/tests/f04-path-containment.test.mjs',
  'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs',
  'm0.5/project-control/tests/ws552-isolated-downgrade.test.mjs',
  'm0.5/project-control/tests/ws553-handler-hardening.test.mjs',
  'm0.5/project-control/tests/ws554-snapshot-continuity.test.mjs',
  'm0.5/project-control/tests/ws558-rollback-proof.test.mjs',
  'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs',
  'm0.5/project-control/tests/state-durability-fsync.test.mjs',
  'm0.5/project-control/tests/t13-delegation-dispatch-authorizer.test.mjs',
  'm0.5/project-control/tests/ws49-evidence-retention.test.mjs',
  // WS633: sandbox tmpfs-before-source bind order fix.
  'm0.5/project-control/sandbox-profile.mjs',
  // WS632: evidenceRoot passthrough in runMacboxAutonomousCycle.
  'm0.5/project-control/coordinator.mjs',
  // WS633: sandboxed retest in promotion.
  'm0.5/project-control/local-coding-promotion.mjs',
  // WS634: npm-kind expectation follows sandboxed execution.
  'm0.5/project-control/tests/ws633-autonomous-hardening.test.mjs',
  // WS635: ws586 symlink-escape subcode branches on /etc/hosts visibility.
  'm0.5/project-control/tests/ws586-mvp-portability.test.mjs',
  'm0.5/project-control/tests/backlog-executor.test.mjs',
  'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs',
  'm0.5/project-control/tests/backlog-task-class-failclosed.test.mjs',
  'm0.5/project-control/tests/cai-backlog-runner.test.mjs',
  'm0.5/project-control/tests/continuous-execution-cai.test.mjs',
  'm0.5/project-control/tests/f-dispatch-gate.test.mjs',
  'm0.5/project-control/tests/g06-reconcile-before-retry.test.mjs',
  'm0.5/project-control/tests/g11-checkpoint-resume.test.mjs',
  'm0.5/project-control/tests/h02-durability-crash.test.mjs',
  'm0.5/project-control/tests/h09-checkpoint-resume.test.mjs',
  'm0.5/project-control/tests/h11-pid-reuse.test.mjs',
  'm0.5/project-control/tests/phase1-autonomous-operation.test.mjs',
  'm0.5/project-control/tests/self-planning.test.mjs',
  'm0.5/project-control/tests/t15-delegation-execution-gate.test.mjs',
  'm0.5/project-control/tests/wp02-checkpoint-corruption.test.mjs',
  'm0.5/project-control/tests/wp02-checkpoint-durability.test.mjs',
  'm0.5/project-control/tests/wp02-result-schema-enforcement.test.mjs',
  'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs',
  'm0.5/project-control/tests/ws47-supervisor-plan.test.mjs',
  'm0.5/project-control/tests/ws49-evidence-retention.test.mjs',
  'm0.5/project-control/tests/ws49-snapshot-compatibility.test.mjs',
  'm0.5/project-control/tests/ws553-handler-hardening.test.mjs',
  'm0.5/project-control/tests/ws556-snapshot-migration.test.mjs',
  'm0.5/project-control/tests/ws557-claimed-quarantine.test.mjs',
  'm0.5/project-control/tests/ws558-rollback-proof.test.mjs',
  'm0.5/project-control/tests/ws559-param-continuity.test.mjs',
  'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs',
  'm0.5/project-control/tests/ws554-snapshot-continuity.test.mjs',
  'm0.5/project-control/tests/ws680-phaseA-rollout.test.mjs',
  'm0.5/project-control/tests/ws681-integrated-readiness.test.mjs',
  'm0.5/project-control/tests/ws682-measured-resource-provider.test.mjs',
  // WS637: self-planner repoRoot passthrough for isolated observation.
  'm0.5/project-control/self-planner.mjs',
  // WS676: supervisor opt-in experience store hydration/append
  // (backlog lifecycle hook only; unchanged without opts.experienceStore).
  'm0.5/project-control/cai-supervisor.mjs',
  'm0.5/project-control/tests/ws632-core-integration.test.mjs',
  // WS616 post-merge derivation exclusions.
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  // WS621 baseline freeze documentation consistency.
  'README.md',
  // WS629 usability fix (coded loop failure messages).
  'm0.5/project-control/local-coding-loop.mjs',
  // WS624: scrubEnv export reused by the promotion module.
  'm0.5/project-control/local-coding-loop.mjs',
  'm0.5/project-control/local-resource-policy.mjs',
  'm0.5/project-control/autonomous-coding.mjs',
  'm0.5/project-control/cai-runner.mjs',
  'm0.5/project-control/controlled-executor.mjs',
  'm0.5/project-control/worker-autonomy.mjs',
  'm0.5/project-control/result-schema.mjs',
  'm0.5/project-control/tests/e04-write-ordering-fsync.test.mjs',
  'm0.5/project-control/tests/ws686-closure-release.test.mjs',
  // WS710 (B-709-4): WS587 tier-closure follows dynamic imports.
  'm0.5/project-control/tests/ws587-mvp-compatibility-closure.test.mjs',
  // CAI-CONFIG-002: report-clipboard operating note in AGENTS.md.
  'AGENTS.md',
  // WS761 CURRENT-1: BLK-001 integration + current-state pin updates (uncommitted, pending Owner commit decision).
  'm0.5/approval-broker/src/broker.js',
  'm0.5/approval-broker/tests/r34-wal-tests.js',
  'm0.5/project-control/tests/backlog-executor.test.mjs',
  'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs',
  'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs',
  'm0.5/project-control/tests/ws553-handler-hardening.test.mjs',
  'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs',
  'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs',
  'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs',
    'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md',
    'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md',
    'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', // WORK916
    'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', // WORK920
    'scripts/cai-knowledge-governance.mjs', // WORK931
    'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', // WORK921 resumable terminal states
  ]);

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
}
function treeList(ref) {
  const r = git(['ls-tree', '-r', '--name-only', ref]);
  assert.equal(r.status, 0, r.stderr || r.stdout);
  return r.stdout.split('\n').filter(Boolean).sort();
}

test('WS603 locked chain WS603<-WS602<-afea4ce is HEAD ancestry; history and manifests preserved', (t) => {
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  // WS608 form: ancestry + locked-commit contents instead of HEAD equality
  // (PR-branch descendants of the locked commits are the expected shape).
  const anc = git(['merge-base', '--is-ancestor', CURRENT, 'HEAD']);
  assert.equal(anc.status, 0, `locked WS603 commit ${CURRENT} must be an ancestor of HEAD; reconcile deliberately`);
  const parents = git(['rev-list', '--parents', '-n', '1', CURRENT]);
  assert.equal(parents.status, 0, parents.stderr);
  assert.deepEqual(parents.stdout.trim().split(/\s+/), [CURRENT, MID], 'locked WS603 commit parent must be the WS602 commit');
  const midParents = git(['rev-list', '--parents', '-n', '1', MID]);
  assert.equal(midParents.status, 0, midParents.stderr);
  assert.deepEqual(midParents.stdout.trim().split(/\s+/), [MID, PREV], 'WS602 commit parent must be the afea4ce root');
  const rootParents = git(['rev-list', '--parents', '-n', '1', PREV]);
  assert.equal(rootParents.stdout.trim().split(/\s+/).length, 1, 'afea4ce must remain the root commit');

  const log = git(['log', '--format=%s']);
  assert.equal(log.status, 0, log.stderr);
  assert.ok(log.stdout.includes('Initial commit: CAI offline MVP baseline (CAI-WORK-600)'), 'WS600 history preserved');
  assert.ok(log.stdout.includes('Reconcile post-initial-commit invariants (CAI-WORK-601/602)'), 'WS602 history preserved');
  assert.ok(log.stdout.includes('Reconcile post-commit baseline (CAI-WORK-603)'), 'WS603/WS605 history preserved');

  const prevTree = treeList(PREV);
  assert.equal(prevTree.length, 567, 'root tree still holds 567 files');
  assert.ok(prevTree.includes('reports/CAI-WORK-600-OWNER-INITIAL-COMMIT-DECISION-REPORT.md'), 'WS600 report in root tree');
  const midTree = treeList(MID);
  assert.equal(midTree.length, 571, 'WS602 tree still holds 571 files');
  assert.ok(midTree.includes('reports/CAI-WORK-601-POST-INITIAL-COMMIT-INVARIANTS-REPORT.md'), 'WS601 report in WS602 tree');
  assert.ok(midTree.includes('reports/CAI-WORK-602-POST-WS601-COMMIT-READINESS.md'), 'WS602 report in WS602 tree');
  const headTree = treeList(CURRENT);
  assert.equal(headTree.length, 573, 'locked WS603 tree holds 571 + WS603 test/report');
  assert.ok(headTree.includes('reports/CAI-WORK-603-POST-COMMIT-RECONCILIATION.md'), 'WS603 report in HEAD tree');

  // WS602 manifest stays locked against afea4ce..9c25f9a (10 files).
  const diff602 = git(['diff', '--name-only', PREV, MID]);
  assert.equal(diff602.status, 0, diff602.stderr || diff602.stdout);
  assert.deepEqual(diff602.stdout.split('\n').filter(Boolean).sort(), [...COMMIT_602_FILES].sort());
  // Full chain diff afea4ce..locked WS603 commit adds exactly the WS603
  // test and report (WS608: locked at CURRENT, not the moving HEAD).
  const diff = git(['diff', '--name-only', PREV, CURRENT]);
  assert.equal(diff.status, 0, diff.stderr || diff.stdout);
  assert.deepEqual(
    diff.stdout.split('\n').filter(Boolean).sort(),
    [...COMMIT_602_FILES,
      'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
      'reports/CAI-WORK-603-POST-COMMIT-RECONCILIATION.md'].sort(),
  );

  const excluded = /(^|\/)TASK-LEDGER\.json$|(^|\/)lock\.js$|(^|\/)wal\.js$|^CAI_WORK_032|(^|\/)\.env$|(^|\/)config\.yaml$|\/secrets\/|\.gguf$|\.zip$|\.tar\.gz$|\.bak-/;
  assert.deepEqual(headTree.filter((f) => excluded.test(f)), []);
});

test('WS603 index matches HEAD and tracked working-tree changes stay inside the WS603 allowlist', () => {
  const staged = git(['diff', '--cached', 'HEAD', '--name-only']);
  assert.equal(staged.status, 0, staged.stderr || staged.stdout);
  assert.equal(staged.stdout.trim(), '', 'index must have no staged changes (WS603 stages nothing)');
  const mods = git(['diff', 'HEAD', '--name-only']);
  assert.equal(mods.status, 0, mods.stderr || mods.stdout);
  for (const f of mods.stdout.split('\n').filter(Boolean)) {
    assert.ok(WS603_TRACKED_ALLOWLIST.has(f), `tracked change outside WS603 allowlist: ${f}`);
  }
});

test.skip('WS603 docs, wiring and report record the reconciled baseline and backlog; register untouched [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.ok(handoff.includes(CURRENT), 'handoff must name the current baseline');
  assert.ok(handoff.includes(MID), 'handoff must retain the WS602 commit');
  assert.ok(handoff.includes(PREV), 'handoff must retain the root commit');
  assert.ok(handoff.includes('573 file'), 'handoff must state the HEAD tree size');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws603-post-commit-baseline-reconciliation\.test\.mjs/);

  const report = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-603-POST-COMMIT-RECONCILIATION.md'), 'utf8');
  // Historical WS603 report: it records the then-current baseline MID.
  for (const needle of ['POST_COMMIT_BASELINE_RECONCILIATION_VERIFIED', MID, PREV, 'NOT_TESTED', 'WP06', 'NEEDS_OWNER_TARGET']) {
    assert.ok(report.includes(needle), needle);
  }

  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS603'), false, 'WS603 must not append to the Governance Register');
});
