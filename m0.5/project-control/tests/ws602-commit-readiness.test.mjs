import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// WS602 (CAI-GRANT-P2-WS602-COMMIT-READINESS): read-only readiness audit
// for the next commit (the WS601 changes). This test locks the proposed
// manifest exactly: 6 tracked-modified files (vs baseline afea4ce) plus
// 4 new working-tree files. WS602 stages and commits nothing.
// WS603 supersession: that manifest is now the committed diff
// afea4ce..9c25f9a, so the historical assertions below compare against
// the two commits directly instead of the pre-commit working tree.
// WS606 supersession: HEAD has since moved to the WS603 commit 4bbc0a7
// (parent 9c25f9a, tree 573); the WS602 manifest stays locked against
// afea4ce..9c25f9a and HEAD is asserted separately below.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const BASELINE = 'afea4ce945186d2b4b8277bf62610383dce27bbc';
const WS602_HEAD = '9c25f9a8511f9822d1538d6485b86d841e4ab61d';
const CURRENT_HEAD = '4bbc0a71c3608df53125d6b9b38d7b9067a4133a';
const EXPECTED_TRACKED_MODS = [
  'docs/LOCAL-MVP-HANDOFF.md',
  'm0.5/project-control/tests/ws597-owner-decision-package.test.mjs',
  'm0.5/project-control/tests/ws598-offline-mvp-final-handoff.test.mjs',
  'm0.5/project-control/tests/ws599-owner-review-git-readiness.test.mjs',
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  'package.json',
];
const EXPECTED_NEW_FILES = [
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  'reports/CAI-WORK-601-POST-INITIAL-COMMIT-INVARIANTS-REPORT.md',
  'reports/CAI-WORK-602-POST-WS601-COMMIT-READINESS.md',
];

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
}

test('WS602 manifest is exactly the committed afea4ce..9c25f9a diff; locked WS603 commit is HEAD ancestor', (t) => {
  if (!privateTreePresent()) { t.skip(PRIVATE_TREE_SKIP_REASON); return; }
  // WS608 form: ancestry + fixed-commit contents instead of HEAD equality.
  const anc = git(['merge-base', '--is-ancestor', CURRENT_HEAD, 'HEAD']);
  assert.equal(anc.status, 0, 'locked WS603 commit 4bbc0a7 must be an ancestor of HEAD (see WS608)');
  const parents = git(['rev-list', '--parents', '-n', '1', CURRENT_HEAD]);
  assert.equal(parents.status, 0, parents.stderr);
  assert.deepEqual(parents.stdout.trim().split(/\s+/), [CURRENT_HEAD, WS602_HEAD], 'locked WS603 commit parent must be the WS602 commit');
  const ws602Parents = git(['rev-list', '--parents', '-n', '1', WS602_HEAD]);
  assert.equal(ws602Parents.status, 0, ws602Parents.stderr);
  assert.deepEqual(ws602Parents.stdout.trim().split(/\s+/), [WS602_HEAD, BASELINE], 'WS602 commit parent must be the afea4ce root');
  const tree = git(['ls-tree', '-r', '--name-only', BASELINE]);
  assert.equal(tree.status, 0, tree.stderr);
  assert.equal(tree.stdout.split('\n').filter(Boolean).length, 567, 'baseline tree holds 567 files');
  const ws602Tree = git(['ls-tree', '-r', '--name-only', WS602_HEAD]);
  assert.equal(ws602Tree.status, 0, ws602Tree.stderr);
  assert.equal(ws602Tree.stdout.split('\n').filter(Boolean).length, 571, 'WS602 tree holds 567 + 4 new files');
  const headTree = git(['ls-tree', '-r', '--name-only', CURRENT_HEAD]);
  assert.equal(headTree.status, 0, headTree.stderr);
  assert.equal(headTree.stdout.split('\n').filter(Boolean).length, 573, 'WS603 commit tree holds 571 + WS603 test/report');

  // Historical WS602 manifest, locked against the two commits directly.
  const committed = git(['diff', '--name-only', BASELINE, WS602_HEAD]);
  assert.equal(committed.status, 0, committed.stderr || committed.stdout);
  assert.deepEqual(
    committed.stdout.split('\n').filter(Boolean).sort(),
    [...EXPECTED_TRACKED_MODS, ...EXPECTED_NEW_FILES].sort(),
  );

  const staged = git(['diff', '--cached', 'HEAD', '--name-only']);
  assert.equal(staged.status, 0, staged.stderr || staged.stdout);
  assert.equal(staged.stdout.trim(), '', 'index must match HEAD (no staged changes)');

  // Working-tree tracked mods now belong to later batches (WS603/WS606); they
  // must stay inside the files those batches reconcile.
  const mods = git(['diff', 'HEAD', '--name-only']);
  assert.equal(mods.status, 0, mods.stderr || mods.stdout);
  const allowedMods = new Set([
    ...EXPECTED_TRACKED_MODS,
    ...EXPECTED_NEW_FILES,
    // Later-batch reconciliation files (WS603 test lock, WP06 hardening).
    'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
    'm0.5/project-control/tests/cai-supervisor.test.mjs',
    // WS607 CI-environment skip guards (test-only).
    'm0.5/project-control/tests/ws568-opencode-cli-preflight.test.mjs',
    'm0.5/project-control/tests/ws569-sandbox-spawn-env.test.mjs',
    // WS608 CI portability fixes.
    '.github/workflows/mvp.yml',
    'm0.5/project-control/local-handoff-check.mjs',
    'm0.5/project-control/tests/ws573-local-task-intake.test.mjs',
    'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md',
    'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md',
    'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', // WORK916 KB pin-forms
    'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', // WORK920
    'scripts/cai-knowledge-governance.mjs', // WORK931
    'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', // WORK921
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
  ]);
  for (const f of mods.stdout.split('\n').filter(Boolean)) {
    assert.ok(allowedMods.has(f), `tracked change outside WS601/WS602 files: ${f}`);
  }

  const proposed = [...EXPECTED_TRACKED_MODS, ...EXPECTED_NEW_FILES];
  const excluded = /(^|\/)TASK-LEDGER\.json$|(^|\/)lock\.js$|(^|\/)wal\.js$|^CAI_WORK_032|(^|\/)\.env$|(^|\/)config\.yaml$|\/secrets\/|\.gguf$|\.zip$|\.tar\.gz$|\.bak-/;
  for (const rel of proposed) {
    assert.equal(excluded.test(rel), false, rel);
    if (rel.startsWith('reports/')) continue; // WS959: report da loai khoi cay, con trong lich su Git
    const st = fs.statSync(path.join(ROOT, rel));
    assert.ok(st.isFile() && st.size > 0 && st.size <= 1024 * 1024, rel);
  }
  // No production runtime source in the proposed commit: tests/docs/reports only.
  const runtime = proposed.filter((f) => f.startsWith('m0.5/project-control/') && !f.includes('/tests/') && !f.endsWith('.md'));
  assert.deepEqual(runtime, []);
});

test.skip('WS602 readiness report and wiring record the approval package; register untouched [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const report = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-602-POST-WS601-COMMIT-READINESS.md'), 'utf8');
  for (const needle of ['WS602_OWNER_COMMIT_REVIEW_READY', BASELINE, '567', 'NOT_TESTED', 'test:mvp', 'Proposed commit manifest']) {
    assert.ok(report.includes(needle), needle);
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws602-commit-readiness\.test\.mjs/);
  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS602'), false, 'WS602 must not append to the Governance Register');
});
