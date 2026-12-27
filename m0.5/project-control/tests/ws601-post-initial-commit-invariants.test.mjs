import { hashTripwire, resolveProtected, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';

// WS601 (CAI-GRANT-P2-WS601-POST-INITIAL-COMMIT): reconcile every 0-commit /
// nothing-staged assumption left over from WS597-WS600. The initial commit
// afea4ce (567 files, Owner-confirmed after WS600) is the new Git baseline.
// These tests lock that baseline explicitly: if HEAD moves outside the
// expected scope they fail with a drift message instead of a stale
// "no commits yet" assertion. Future commits supersede this file
// deliberately; nothing here assumes the repo will forever have one commit.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Historical: the WS600 root commit whose 567-file tree this test locks.
const BASELINE = 'afea4ce945186d2b4b8277bf62610383dce27bbc';
// WS603 supersession: current HEAD is the WS602 commit on top of BASELINE.
// WS606 supersession: current HEAD is the WS603 commit 4bbc0a7 on top of
// the WS602 commit 9c25f9a; the WS602 commit stays locked as PREV_HEAD.
const CURRENT_HEAD = '4bbc0a71c3608df53125d6b9b38d7b9067a4133a';
const PREV_HEAD = '9c25f9a8511f9822d1538d6485b86d841e4ab61d';
const WS601_NEW = new Set([
  // CAI-WORK-700 (WS-A): new shared fs helper, not in the BASELINE tree.
  'm0.5/project-control/fs-util.mjs',
  'm0.5/project-control/batch-workorder.mjs',
  'm0.5/project-control/batch-ledger.mjs',
  'm0.5/project-control/batch-engine.mjs',
  'm0.5/project-control/batch-run.mjs',
  'm0.5/project-control/batch-continuity.mjs',
  'm0.5/project-control/evaluation-engine.mjs',
  'm0.5/project-control/adaptive-problem-solving.mjs',
  'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs',
  'm0.5/project-control/model-intelligence.mjs',
  'm0.5/project-control/tests/ws705-model-intelligence.test.mjs',
  'm0.5/project-control/automatic-loop.mjs',
  'm0.5/project-control/tests/ws706-automatic-loop.test.mjs',
  'm0.5/project-control/project-mode.mjs',
  'm0.5/project-control/tests/ws707-project-mode.test.mjs',
  'm0.5/project-control/autonomous-operations.mjs',
  'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs',
  'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs',
  'm0.5/project-control/tests/ws710-closure-readiness.test.mjs',
  'm0.5/project-control/tests/ws711-production-readiness.test.mjs',
  'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs',
  'm0.5/project-control/performance-observability.mjs',
  'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs',
  'm0.5/project-control/model-allocation.mjs',
  'm0.5/project-control/allocation-evaluation.mjs',
  'm0.5/project-control/allocation-reliability.mjs',
  'm0.5/project-control/sandbox-allocation-adapter.mjs',
  'm0.5/project-control/provider-ref-contract.mjs',
  'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs',
  'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs',
  'm0.5/project-control/tests/ws728-ref-semantics.test.mjs',
  'm0.5/project-control/tests/ws729-runtime-integration.test.mjs',
  'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs',
  'm0.5/project-control/tests/ws731-architecture-closure.test.mjs',
  'm0.5/project-control/tests/ws732-repository-integrity.test.mjs',
  'm0.5/project-control/tests/ws733-commit-boundary.test.mjs',
  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs',
  'reports/CAI-WORK-734-FINAL-REPORT.md',
  'reports/CAI-WORK-734-COMMIT-MANIFEST.md',
  'reports/CAI-WORK-734-FIXTURE-CLOSURE.md',
  'reports/CAI-WORK-734-DEPENDENCY-AUDIT.md',
  'reports/CAI-WORK-734-COMMIT-EXECUTION.md',
  'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs',
  'reports/CAI-WORK-735-FINAL-REPORT.md',
  'reports/CAI-WORK-735-COMMIT-INTEGRITY.md',
  'reports/CAI-WORK-735-GOVERNANCE-ASSERTION-AUDIT.md',
  'reports/CAI-WORK-735-CLEAN-CLONE-INVESTIGATION.md',
  'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs',
  'reports/CAI-WORK-736-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws737-core-remediation.test.mjs',
  'reports/CAI-WORK-737-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs',
  'reports/CAI-WORK-738-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws739-performance-audit.test.mjs',
  'reports/CAI-WORK-739-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws740-operational-readiness.test.mjs',
  'reports/CAI-WORK-740-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws741-postcore-closure.test.mjs',
  'reports/CAI-WORK-741-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws742-commit-readiness.test.mjs',
  'reports/CAI-WORK-742-FINAL-REPORT.md',
  'reports/CAI-WORK-742-COMMIT-MANIFEST.md',
  'reports/CAI-WORK-742-DEPENDENCY-CLOSURE.md',
  'reports/CAI-WORK-742-CLONE-VERIFICATION.md',
  'reports/CAI-WORK-742-OWNER-DECISION.md',
  'm0.5/project-control/tests/ws743-commit-review.test.mjs',
  'reports/CAI-WORK-743-FINAL-REPORT.md',
  'reports/CAI-WORK-743-COMMIT-REVIEW.md',
  'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs',
  'reports/CAI-WORK-743A-MANIFEST-RECONCILIATION.md',
  'm0.5/project-control/tests/ws744-commit-readiness.test.mjs',
  'reports/CAI-WORK-744-FINAL-REPORT.md',
  'reports/CAI-WORK-744-FINAL-MANIFEST.md',
  'reports/CAI-WORK-744-STATE-PIN-CLOSURE.md',
  'reports/CAI-WORK-744-CLONE-VERIFICATION.md',
  'reports/CAI-WORK-744-OWNER-DECISION.md',
  'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs',
  'reports/CAI-WORK-745-FINAL-REPORT.md',
  'reports/CAI-WORK-745-OWNER-AUTHORIZATION.md',
  'reports/CAI-WORK-745-COMMIT-GROUPS.md',
  'reports/CAI-WORK-743-POST-COMMIT-VERIFICATION.md',
  'reports/CAI-WORK-741-REPOSITORY-CLOSURE.md',
  'reports/CAI-WORK-741-ACTIVATION-GATES.md',
  'reports/CAI-WORK-741-INTEGRATION-BOUNDARY.md',
  'reports/CAI-WORK-741-ROLLBACK-PLAN.md',
  'reports/CAI-WORK-740-READINESS-MATRIX.md',
  'reports/CAI-WORK-740-RELIABILITY-EVIDENCE.md',
  'reports/CAI-WORK-740-ACTIVATION-PLAN.md',
  'reports/CAI-WORK-739-PERFORMANCE-BASELINE.md',
  'reports/CAI-WORK-739-BOTTLENECK-ANALYSIS.md',
  'reports/CAI-WORK-739-OPTIMIZATION-EVIDENCE.md',
  'reports/CAI-WORK-738-RECOVERY-MATRIX.md',
  'reports/CAI-WORK-738-RELIABILITY-EVIDENCE.md',
  'reports/CAI-WORK-738-REMAINING-GAPS.md',
  'reports/CAI-WORK-737-REMEDIATION-MAP.md',
  'reports/CAI-WORK-737-E2E-EVIDENCE.md',
  'reports/CAI-WORK-737-REMAINING-GAPS.md',
  'reports/CAI-WORK-736-RUNTIME-MAP.md',
  'reports/CAI-WORK-736-E2E-EVIDENCE.md',
  'reports/CAI-WORK-736-GAP-ANALYSIS.md',
  'reports/CAI-WORK-733-FINAL-REPORT.md',
  'reports/CAI-WORK-733-ARTIFACT-CLASSIFICATION.md',
  'reports/CAI-WORK-733-IGNORE-AUDIT.md',
  'reports/CAI-WORK-733-COMMIT-BOUNDARY.md',
  'reports/CAI-WORK-733-UNUSED-MODULE-AUDIT.md',
  'reports/CAI-WORK-732-FINAL-REPORT.md',
  'reports/CAI-WORK-732-REPOSITORY-INVENTORY.md',
  'reports/CAI-WORK-732-DEPENDENCY-AUDIT.md',
  'reports/CAI-WORK-732-COMMIT-PLAN.md',
  'reports/CAI-WORK-732-ACTIVATION-GATES.md',
  'reports/CAI-WORK-732-ROLLBACK-PLAN.md',
  'reports/CAI-WORK-731-FINAL-REPORT.md',
  'reports/CAI-WORK-731-ARCHITECTURE-MATRIX.md',
  'reports/CAI-WORK-731-E2E-EVIDENCE.md',
  'reports/CAI-WORK-731-OPERATIONAL-RISKS.md',
  'reports/CAI-WORK-731-ACTIVATION-GATES.md',
  'reports/CAI-WORK-730-FINAL-REPORT.md',
  'reports/CAI-WORK-730-PRECEDENCE-DESIGN.md',
  'reports/CAI-WORK-730-IDEMPOTENCY-DESIGN.md',
  'reports/CAI-WORK-730-TEST-RESULTS.md',
  'reports/CAI-WORK-730-RISK-REGISTER.md',
  'reports/CAI-WORK-729-FINAL-REPORT.md',
  'reports/CAI-WORK-729-INTEGRATION-DESIGN.md',
  'reports/CAI-WORK-729-TEST-RESULTS.md',
  'reports/CAI-WORK-729-RISK-REGISTER.md',
  'reports/CAI-WORK-728-FINAL-REPORT.md',
  'reports/CAI-WORK-728-REF-SEMANTICS.md',
  'reports/CAI-WORK-728-EVIDENCE-MATRIX.md',
  'reports/CAI-WORK-728-CONTRACT-DECISION.md',
  'reports/CAI-WORK-728-TEST-RESULTS.md',
  'reports/CAI-WORK-727-FINAL-REPORT.md',
  'reports/CAI-WORK-727-PROVIDER-INVENTORY.md',
  'reports/CAI-WORK-727-COMPATIBILITY-MATRIX.md',
  'reports/CAI-WORK-727-CANDIDATE-RECOVERY.md',
  'reports/CAI-WORK-727-TEST-RESULTS.md',
  'reports/CAI-WORK-726-FINAL-REPORT.md',
  'reports/CAI-WORK-726-REF-INVENTORY.md',
  'reports/CAI-WORK-726-ALIAS-CONTRACT.md',
  'reports/CAI-WORK-726-TEST-RESULTS.md',
  'reports/CAI-WORK-726-BACKLOG.md',
  'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs',
  'm0.5/project-control/tests/ws725-risk-readiness.test.mjs',
  'reports/CAI-WORK-725-FINAL-REPORT.md',
  'reports/CAI-WORK-725-SOURCE-TRACE.md',
  'reports/CAI-WORK-725-RISK-MATRIX.md',
  'reports/CAI-WORK-725-ROLLBACK-DESIGN.md',
  'reports/CAI-WORK-725-INTEGRATION-DECISION.md',
  'reports/CAI-WORK-724-FINAL-REPORT.md',
  'reports/CAI-WORK-724-PIPELINE-INTEGRATION.md',
  'reports/CAI-WORK-724-FAULT-INJECTION.md',
  'reports/CAI-WORK-724-PERFORMANCE.md',
  'reports/CAI-WORK-724-BACKLOG.md',
  'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs',
  'm0.5/project-control/tests/ws722-integration-readiness.test.mjs',
  'm0.5/project-control/tests/ws723-contract-hardening.test.mjs',
  'reports/CAI-WORK-723-FINAL-REPORT.md',
  'reports/CAI-WORK-723-CONTRACT-ANALYSIS.md',
  'reports/CAI-WORK-723-TEST-RESULTS.md',
  'reports/CAI-WORK-723-BACKLOG.md',
  'reports/CAI-WORK-722-FINAL-REPORT.md',
  'reports/CAI-WORK-722-DISPATCH-TRACE.md',
  'reports/CAI-WORK-722-SAFETY-TESTS.md',
  'reports/CAI-WORK-722-INTEGRATION-DECISION.md',
  'reports/CAI-WORK-721-FINAL-REPORT.md',
  'reports/CAI-WORK-721-CONCENTRATION-ANALYSIS.md',
  'reports/CAI-WORK-721-RELIABILITY-POLICY.md',
  'reports/CAI-WORK-721-FALLBACK-TESTS.md',
  'reports/CAI-WORK-721-BACKLOG.md',
  'm0.5/project-control/tests/ws718-model-allocation.test.mjs',
  'm0.5/project-control/tests/ws719-integration-audit.test.mjs',
  'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs',
  'reports/CAI-WORK-720-FINAL-REPORT.md',
  'reports/CAI-WORK-720-WORKER-CAPABILITY-MATRIX.md',
  'reports/CAI-WORK-720-TEST-RESULTS.md',
  'reports/CAI-WORK-720-ALLOCATION-EVALUATION.md',
  'reports/CAI-WORK-720-PERFORMANCE.md',
  'reports/CAI-WORK-720-BACKLOG.md',
  'reports/CAI-WORK-719-FINAL-REPORT.md',
  'reports/CAI-WORK-719-INTEGRATION-MAP.md',
  'reports/CAI-WORK-719-GATE-VERIFICATION.md',
  'reports/CAI-WORK-719-TEST-RESULTS.md',
  'reports/CAI-WORK-719-BACKLOG.md',
  'reports/CAI-WORK-718-ARCHITECTURE.md',
  'reports/CAI-WORK-718-RECOVERY.md',
  'reports/CAI-WORK-718-TEST-RESULTS.md',
  'reports/CAI-WORK-718-BACKLOG.md',
  'reports/CAI-WORK-718-FINAL-REPORT.md',
  'reports/CAI-WORK-717-ARCHITECTURE.md',
  'reports/CAI-WORK-717-RECOVERY.md',
  'reports/CAI-WORK-717-TEST-RESULTS.md',
  'reports/CAI-WORK-717-BACKLOG.md',
  'reports/CAI-WORK-717-FINAL-REPORT.md',
  'm0.5/project-control/performance-observability.mjs',
  'm0.5/project-control/tests/ws716-performance-observability.test.mjs',
  'reports/CAI-WORK-716-ARCHITECTURE.md',
  'reports/CAI-WORK-716-RECOVERY.md',
  'reports/CAI-WORK-716-TEST-RESULTS.md',
  'reports/CAI-WORK-716-BACKLOG.md',
  'reports/CAI-WORK-716-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws715-compression-observability.test.mjs',
  'reports/CAI-WORK-715-ARCHITECTURE.md',
  'reports/CAI-WORK-715-RECOVERY.md',
  'reports/CAI-WORK-715-TEST-RESULTS.md',
  'reports/CAI-WORK-715-BACKLOG.md',
  'reports/CAI-WORK-715-FINAL-REPORT.md',
  'reports/CAI-WORK-714-ARCHITECTURE.md',
  'reports/CAI-WORK-714-RECOVERY.md',
  'reports/CAI-WORK-714-TEST-RESULTS.md',
  'reports/CAI-WORK-714-BACKLOG.md',
  'reports/CAI-WORK-714-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws712-operational-reliability.test.mjs',
  'reports/CAI-WORK-712-ARCHITECTURE.md',
  'reports/CAI-WORK-712-RECOVERY.md',
  'reports/CAI-WORK-712-TEST-RESULTS.md',
  'reports/CAI-WORK-712-BACKLOG.md',
  'reports/CAI-WORK-712-FINAL-REPORT.md',
  'reports/CAI-WORK-711-ARCHITECTURE.md',
  'reports/CAI-WORK-711-RECOVERY.md',
  'reports/CAI-WORK-711-TEST-RESULTS.md',
  'reports/CAI-WORK-711-BACKLOG.md',
  'reports/CAI-WORK-711-FINAL-REPORT.md',
  'reports/CAI-WORK-711-ACTIVATION-READINESS.md',
  'm0.5/project-control/patches/fallback-chain.candidate.json',
  'reports/CAI-WORK-710-ARCHITECTURE.md',
  'reports/CAI-WORK-710-RECOVERY.md',
  'reports/CAI-WORK-710-TEST-RESULTS.md',
  'reports/CAI-WORK-710-BACKLOG.md',
  'reports/CAI-WORK-710-FINAL-REPORT.md',
  'reports/CAI-WORK-710-COMMIT-MANIFEST.md',
  'reports/CAI-WORK-710-ACTIVATION-ROLLBACK-PLAN.md',
  'reports/CAI-WORK-709-ARCHITECTURE.md',
  'reports/CAI-WORK-709-RECOVERY.md',
  'reports/CAI-WORK-709-TEST-RESULTS.md',
  'reports/CAI-WORK-709-BACKLOG.md',
  'reports/CAI-WORK-709-FINAL-REPORT.md',
  'reports/CAI-WORK-708-ARCHITECTURE.md',
  'reports/CAI-WORK-708-RECOVERY.md',
  'reports/CAI-WORK-708-TEST-RESULTS.md',
  'reports/CAI-WORK-708-BACKLOG.md',
  'reports/CAI-WORK-708-FINAL-REPORT.md',
  'reports/CAI-WORK-707-ARCHITECTURE.md',
  'reports/CAI-WORK-707-RECOVERY.md',
  'reports/CAI-WORK-707-TEST-RESULTS.md',
  'reports/CAI-WORK-707-BACKLOG.md',
  'reports/CAI-WORK-707-FINAL-REPORT.md',
  'reports/CAI-WORK-706-ARCHITECTURE.md',
  'reports/CAI-WORK-706-RECOVERY.md',
  'reports/CAI-WORK-706-TEST-RESULTS.md',
  'reports/CAI-WORK-706-BACKLOG.md',
  'reports/CAI-WORK-706-FINAL-REPORT.md',
  'reports/CAI-WORK-705-ARCHITECTURE.md',
  'reports/CAI-WORK-705-RECOVERY.md',
  'reports/CAI-WORK-705-TEST-RESULTS.md',
  'reports/CAI-WORK-705-BACKLOG.md',
  'reports/CAI-WORK-705-FINAL-REPORT.md',
  'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs',
  'm0.5/project-control/tests/ws702-offline-continuity.test.mjs',
  'm0.5/project-control/tests/ws701-batch-execution.test.mjs',
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'reports/CAI-WORK-601-POST-INITIAL-COMMIT-INVARIANTS-REPORT.md',
  // WS602 readiness additions: not in the BASELINE tree.
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  'reports/CAI-WORK-602-POST-WS601-COMMIT-READINESS.md',
  // WS603 reconciliation additions: not in the BASELINE tree.
  'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs',
  'reports/CAI-WORK-603-POST-COMMIT-RECONCILIATION.md',
  // WS604/WS605 reports: not in the BASELINE tree.
  'reports/CAI-WORK-604-GITHUB-INTEGRATION-READINESS.md',
  'reports/CAI-WORK-605-GITHUB-PRIVATE-INTEGRATION.md',
  // WS606 report: not in the BASELINE tree.
  'reports/CAI-WORK-606-ARCHITECTURE-ROADMAP-GAP.md',
  // WS607 report: not in the BASELINE tree.
  'reports/CAI-WORK-607-MINIMAL-CI-NODE-COMPATIBILITY.md',
  // WS608 report: not in the BASELINE tree.
  'reports/CAI-WORK-608-CI-ROOT-CAUSE-FIX.md',
  // WS609 report: not in the BASELINE tree.
  'reports/CAI-WORK-609-GITHUB-CI-VERIFICATION.md',
  // WS610 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws610-protected-gitignore-guard.test.mjs',
  // WS611 report: not in the BASELINE tree.
  'reports/CAI-WORK-611-COMMIT-PUSH-WS610.md',
  // WS612A/B/C audit reports: not in the BASELINE tree.
  'reports/CAI-WORK-612A-GITHUB-ACTIONS-ROOT-CAUSE.md',
  'reports/CAI-WORK-612B-LOG-EVIDENCE-INTAKE.md',
  'reports/CAI-WORK-612C-SANDBOX-CI-ROOT-CAUSE.md',
  // WS613 report: not in the BASELINE tree.
  'reports/CAI-WORK-613-MINIMAL-CI-COMPATIBILITY-FIX.md',
  // WS614 report: not in the BASELINE tree.
  'reports/CAI-WORK-614-CI-RECOVERY-REPORT.md',
  // WS615 report: not in the BASELINE tree.
  'reports/CAI-WORK-615-GITHUB-CLI-INTEGRATION-REPORT.md',
  // WS616 report: not in the BASELINE tree.
  'reports/CAI-WORK-616-PR-MERGE-POST-MERGE-VERIFICATION.md',
  // WS617 report: not in the BASELINE tree.
  'reports/CAI-WORK-617-MASTER-CLEANUP-BASELINE.md',
  // WS618 report: not in the BASELINE tree.
  'reports/CAI-WORK-618-INTEGRATED-SOURCE-CLOSURE.md',
  // WS619 report: not in the BASELINE tree.
  'reports/CAI-WORK-619-INTEGRATED-PORTABILITY.md',
  // WS620 report: not in the BASELINE tree.
  'reports/CAI-WORK-620-NEW-USER-MVP-ACCEPTANCE.md',
  // WS621 report: not in the BASELINE tree.
  'reports/CAI-WORK-621-MVP-BASELINE-FREEZE.md',
  // WS622 report: not in the BASELINE tree.
  'reports/CAI-WORK-622-EVIDENCE-CONSOLIDATION.md',
  // WS623 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws623-coding-loop.test.mjs',
  'reports/CAI-WORK-623-FIRST-CODING-ASSISTANT-LOOP.md',
  'm0.5/project-control/local-coding-loop.mjs',
  // WS624 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws624-owner-approved-promotion.test.mjs',
  // WS625 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws625-full-pipeline.test.mjs',
  // WS626 report: not in the BASELINE tree.
  'reports/CAI-WORK-626-CODING-MVP-FREEZE.md',
  // WS627 report: not in the BASELINE tree.
  'reports/CAI-WORK-627-OWNER-APPROVED-BASELINE-COMMIT.md',
  // WS628 report: not in the BASELINE tree.
  'reports/CAI-WORK-628-PUSH-VERIFIED-CODING-MVP.md',
  // WS629 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws629-coding-mvp-usability.test.mjs',
  // WS632 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws632-core-integration.test.mjs',
  // WS633 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws633-autonomous-hardening.test.mjs',
  // WS634 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws634-sandboxed-tests.test.mjs',
  // WS637 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws637-cognitive-shadow.test.mjs',
  'reports/CAI-WORK-636-COGNITIVE-CORE-AUDIT.md',
  'reports/CAI-WORK-637-COGNITIVE-SHADOW-PLANNING.md',
  'm0.5/project-control/local-cognitive-core.mjs',
  // WS638 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws638-cognitive-taskboard.test.mjs',
  'reports/CAI-WORK-638-COGNITIVE-TASKBOARD-INTEGRATION.md',
  // WS639 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws639-autonomous-coding.test.mjs',
  'reports/CAI-WORK-639-AUTONOMOUS-CODING-MVP.md',
  // WS640 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws640-model-registry.test.mjs',
  'reports/CAI-WORK-640-MODEL-REGISTRY.md',
  'm0.5/project-control/model-registry.mjs',
  // WS641 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws641-task-router.test.mjs',
  'reports/CAI-WORK-641-TASK-INTELLIGENCE-ROUTER.md',
  'm0.5/project-control/task-intelligence-router.mjs',
  // WS642A audit report (previous batch): not in the BASELINE tree.
  'reports/CAI-WORK-642A-SHARED-MODEL-CORE-AUDIT.md',
  // WS642B test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws642b-shared-core.test.mjs',
  'reports/CAI-WORK-642B-SHARED-MODEL-CORE.md',
  'm0.5/project-control/shared-model-core.mjs',
  // WS643 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws643-snapshot-pipeline.test.mjs',
  'reports/CAI-WORK-643-SNAPSHOT-PIPELINE.md',
  'm0.5/project-control/model-snapshot-pipeline.mjs',
  // WS644 test + report + module + inventory: not in the BASELINE tree.
  'm0.5/project-control/tests/ws644-model-inventory.test.mjs',
  'reports/CAI-WORK-644-MODEL-READINESS.md',
  'm0.5/project-control/model-inventory.mjs',
  'm0.5/project-control/model-inventory.json',
  // WS645 test + report + module + operational artifacts: not in the BASELINE tree.
  'm0.5/project-control/tests/ws645-local-identity.test.mjs',
  'reports/CAI-WORK-645-LOCAL-IDENTITY.md',
  'm0.5/project-control/local-model-identity.mjs',
  'm0.5/project-control/local-models/local-model-identities.json',
  'm0.5/project-control/local-models/operational-registry.json',
  'm0.5/project-control/local-models/operational-pins.json',
  'm0.5/project-control/local-models/evidence/llama-local-gemma-3-1b-heretic-q4km.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-gemma-3-1b-it-q4km.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-k2-horizon-1b.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-llama3.2-1b-instruct-q4_0.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-qwen2.5-0.5b-instruct-q4km.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-qwen2.5-0.5b-pollard-iq4xs.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-qwen3-0.6b-q8_0.identity.json',
  'm0.5/project-control/local-models/evidence/llama-local-qwen3-1.7b.identity.json',
  // WS646 test + report + module + gguf audit artifact: not in the BASELINE tree.
  'm0.5/project-control/tests/ws646-gguf-audit.test.mjs',
  'reports/CAI-WORK-646-MODEL-CONTEXT-AUDIT.md',
  'm0.5/project-control/gguf-metadata.mjs',
  'm0.5/project-control/local-models/gguf-metadata.json',
  // WS647 test + report + benchmark evidence: not in the BASELINE tree.
  'm0.5/project-control/tests/ws647-benchmark-evidence.test.mjs',
  'reports/CAI-WORK-647-REAL-FREE-MODEL-BENCHMARK.md',
  'm0.5/project-control/benchmark-results.json',
  // WS648 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws648-benchmark-completion.test.mjs',
  'reports/CAI-WORK-648-BENCHMARK-COMPLETION.md',
  // WS649 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws649-freellm-optimization.test.mjs',
  'reports/CAI-WORK-649-FREELLM-INTELLIGENCE.md',
  // WS650 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws650-prompt-validation.test.mjs',
  'reports/CAI-WORK-650-LOCAL-PROMPT-VALIDATION.md',
  // WS651 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws651-plugin-prototype.test.mjs',
  'reports/CAI-WORK-651-PLUGIN-DEEP-AUDIT.md',
  // WS652 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws652-isolated-integration.test.mjs',
  'reports/CAI-WORK-652-ISOLATED-SHARED-CORE-INTEGRATION.md',
  // WS654 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws654-context-tier-audit.test.mjs',
  'reports/CAI-WORK-654-CONTEXT-TIER-CAPABILITY-AUDIT.md',
  // WS655 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws655-tier-research.test.mjs',
  'reports/CAI-WORK-655-CONTEXT-TIER-DECISION.md',
  // WS655A test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws655a-resource-policy.test.mjs',
  'reports/CAI-WORK-655A-LOCAL-RESOURCE-POLICY.md',
  // WS656 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws656-dispatch-fixture.test.mjs',
  'reports/CAI-WORK-656-DISPATCH-INTEGRATION-READINESS.md',
  // WS657 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws657-policy-dispatch.test.mjs',
  'reports/CAI-WORK-657-RESOURCE-POLICY-DISPATCH.md',
  // WS658 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws658-process-fixture.test.mjs',
  'reports/CAI-WORK-658-E2E-ENFORCEMENT-VERIFICATION.md',
  // WS659 test + report + module: not in the BASELINE tree.
  'm0.5/project-control/tests/ws659-autonomous-cycle.test.mjs',
  'reports/CAI-WORK-659-AUTONOMOUS-CODING-E2E.md',
  // WS660 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws660-decision-consultation.test.mjs',
  'reports/CAI-WORK-660-AUTONOMOUS-DECISION.md',
  // WS661 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws661-selfdev-diagnosis.test.mjs',
  'm0.5/project-control/tests/ws661-diff-only.test.mjs',
  'reports/CAI-WORK-661-SELF-DEVELOPMENT.md',
  // WS662 test + reports + evidence: not in the BASELINE tree.
  'm0.5/project-control/tests/ws662-hosted-benchmark.test.mjs',
  'reports/CAI-WORK-662-HOSTED-FREE-MODEL-BENCHMARK.md',
  'reports/hosted-free-model-benchmark.json',
  // WS663 test + report + registry/candidates artifacts: not in the BASELINE tree.
  'm0.5/project-control/tests/ws663-hosted-registry.test.mjs',
  'reports/CAI-WORK-663-HOSTED-FREE-DISCOVERY.md',
  'reports/hosted-free-model-registry.json',
  'reports/hosted-free-model-candidates.json',
  // WS664 test + report + artifacts: not in the BASELINE tree.
  'm0.5/project-control/tests/ws664-hosted-expansion.test.mjs',
  'reports/CAI-WORK-664-FREE-PROVIDER-EXPANSION.md',
  'reports/hosted-free-provider-inventory.json',
  'reports/hosted-free-benchmark-plan.json',
  // WS665 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws665-discovery-selection.test.mjs',
  'reports/CAI-WORK-665-AUTONOMOUS-MODEL-DISCOVERY.md',
  // WS666 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws666-shadow-selection.test.mjs',
  'reports/CAI-WORK-666-SHADOW-SELECTION-INTEGRATION.md',
  // WS667 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws667-e2e-readiness.test.mjs',
  'reports/CAI-WORK-667-E2E-READINESS.md',
  // WS668 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws668-selfdev-patch.test.mjs',
  'reports/CAI-WORK-668-SELF-DEVELOPMENT-PATCH.md',
  // WS669 test + report + evidence: not in the BASELINE tree.
  'm0.5/project-control/tests/ws669-model-patch.test.mjs',
  'reports/CAI-WORK-669-MODEL-PATCH-VALIDATION.md',
  'reports/model-patch-evidence.json',
  // WS671 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws671-context-budget-recovery.test.mjs',
  'reports/CAI-WORK-671-HOSTED-FREE-RECOVERY.md',
  // WS673A tests + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws673a-context-overflow-failover.test.mjs',
  'm0.5/project-control/tests/ws673-fault-injection-recovery.test.mjs',
  'reports/CAI-WORK-673A-CRITICAL-CONTEXT-FAILOVER-FIX.md',
  // WS673B test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws673b-local-benchmark.test.mjs',
  'reports/CAI-WORK-673B-LOCAL-MODEL-BENCHMARK.md',
  // WS673C test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws673c-realworld-benchmark.test.mjs',
  'reports/CAI-WORK-673C-REAL-WORLD-CODING-BENCHMARK.md',
  // WS673E test + report + schema proposal: not in the BASELINE tree.
  'm0.5/project-control/tests/ws673e-registry-normalization.test.mjs',
  'reports/CAI-WORK-673E-MODEL-REGISTRY-AUDIT.md',
  'reports/ws673e-normalized-schema-proposal.json',
  // WS679 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws679-context-policy.test.mjs',
  'm0.5/project-control/tests/ws680-phaseA-rollout.test.mjs',
  'm0.5/project-control/tests/ws681-integrated-readiness.test.mjs',
  'm0.5/project-control/tests/ws682-measured-resource-provider.test.mjs',
  'm0.5/project-control/local-resource-provider.mjs',
  'reports/CAI-WORK-679-CONTEXT-POLICY-HARDENING.md',
  // WS680 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws680-phaseA-rollout.test.mjs',
  'reports/CAI-WORK-680-PHASE-A-ROLLOUT.md',
  // WS681 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws681-integrated-readiness.test.mjs',
  'reports/CAI-WORK-681-INTEGRATED-READINESS.md',
  // WS682 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws682-measured-resource-provider.test.mjs',
  'reports/CAI-WORK-682-MEASURED-RESOURCE-PROVIDER.md',
  // WS683 report: not in the BASELINE tree.
  'reports/CAI-WORK-683-FINAL-CANDIDATE-PREFLIGHT.md',
  // WS684 report: not in the BASELINE tree.
  'reports/CAI-WORK-684-APPLY-AND-VERIFY.md',
  // WS685 report: not in the BASELINE tree.
  'reports/CAI-WORK-685-FINAL-OVERLAY-AUDIT.md',
  // WS686 report: not in the BASELINE tree.
  'reports/CAI-WORK-686-PHASE-A-COMPLETION.md',
  // WS686 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws686-closure-release.test.mjs',
  'reports/CAI-WORK-686-PHASE-A-COMPLETION.md',
  // WS687 report: not in the BASELINE tree.
  'reports/CAI-WORK-687-OWNER-APPROVED-COMMIT.md',
  // WS688 report: not in the BASELINE tree.
  'reports/CAI-WORK-688-LOCAL-RESTRICTION-POLICY.md',
  // WS688 test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws688-local-restriction-policy.test.mjs',
  'm0.5/project-control/tests/ws689-end-to-end-enforcement.test.mjs',
  'm0.5/project-control/tests/ws690-unified-dispatch.test.mjs',
  'reports/CAI-WORK-690-UNIFIED-DISPATCH.md',
  'reports/CAI-WORK-690-BACKLOG.md',
  'reports/CAI-WORK-689-END-TO-END-POLICY-AUDIT.md',
  'reports/CAI-WORK-689-BACKLOG.md',
  'reports/CAI-WORK-690-UNIFIED-DISPATCH.md',
  'reports/CAI-WORK-690-BACKLOG.md',
  'm0.5/project-control/tests/ws691-default-wiring.test.mjs',
  'reports/CAI-WORK-691-DEFAULT-POLICY-WIRING.md',
  'reports/CAI-WORK-691-BACKLOG.md',
  'm0.5/project-control/tests/ws691-default-wiring.test.mjs',
  'reports/CAI-WORK-691-DEFAULT-POLICY-WIRING.md',
  'reports/CAI-WORK-691-BACKLOG.md',
  'm0.5/project-control/tests/ws692-enforcement-hardening.test.mjs',
  'm0.5/project-control/tests/ws693-context-accounting.test.mjs',
  'm0.5/project-control/tests/ws693b-free-pool.test.mjs',
  'm0.5/project-control/tests/ws693b-context-provenance.test.mjs',
  'm0.5/project-control/tests/ws695-trust-boundary.test.mjs',
  'reports/CAI-WORK-695-TRUST-BOUNDARY.md',
  'reports/CAI-WORK-695-ENFORCEMENT-VERIFICATION.md',
  'reports/CAI-WORK-695-PRODUCTION-READINESS.md',
  'reports/CAI-WORK-695-BACKLOG.md',
  'm0.5/project-control/tests/ws694-closure-verification.test.mjs',
  'reports/CAI-WORK-694-DISPATCH-ENFORCEMENT.md',
  'reports/CAI-WORK-694-FREE-POOL-VERIFICATION.md',
  'reports/CAI-WORK-694-RECOVERY-VERIFICATION.md',
  'reports/CAI-WORK-694-BACKLOG.md',
  'reports/CAI-WORK-693B-AUTONOMOUS-EXECUTION.md',
  'm0.5/project-control/tests/ws694-closure-verification.test.mjs',
  'reports/CAI-WORK-694-DISPATCH-ENFORCEMENT.md',
  'reports/CAI-WORK-694-FREE-POOL-VERIFICATION.md',
  'reports/CAI-WORK-694-RECOVERY-VERIFICATION.md',
  'reports/CAI-WORK-694-BACKLOG.md',
  'm0.5/project-control/tests/ws697-plugin-verification.test.mjs',
  'reports/CAI-WORK-697-PLUGIN-VERIFICATION.md',
  'reports/CAI-WORK-697-ENFORCEMENT-CLOSURE.md',
  'reports/CAI-WORK-697-BACKLOG.md',
  'm0.5/project-control/tests/ws695-trust-boundary.test.mjs',
  'reports/CAI-WORK-695-TRUST-BOUNDARY.md',
  'reports/CAI-WORK-695-ENFORCEMENT-VERIFICATION.md',
  'reports/CAI-WORK-695-PRODUCTION-READINESS.md',
  'reports/CAI-WORK-695-BACKLOG.md',
  'm0.5/project-control/tests/ws696-enforcement-closure.test.mjs',
  'reports/CAI-WORK-696-ENFORCEMENT.md',
  'reports/CAI-WORK-696-ACTIVATION-PREFLIGHT.md',
  'reports/CAI-WORK-696-ROLLBACK.md',
  'reports/CAI-WORK-696-BACKLOG.md',
  'm0.5/project-control/tests/ws697-plugin-verification.test.mjs',
  'reports/CAI-WORK-697-PLUGIN-VERIFICATION.md',
  'reports/CAI-WORK-697-ENFORCEMENT-CLOSURE.md',
  'reports/CAI-WORK-697-BACKLOG.md',
  'm0.5/project-control/tests/ws698-owner-attested-free.test.mjs',
  'reports/CAI-WORK-698-OWNER-FREE-TRUST.md',
  'm0.5/project-control/tests/ws699-live-activation-readiness.test.mjs',
  'reports/CAI-WORK-699-ENFORCEMENT.md',
  'reports/CAI-WORK-699-ACTIVATION-PREFLIGHT.md',
  'reports/CAI-WORK-699-ROLLBACK.md',
  'reports/CAI-WORK-699-BACKLOG.md',
  'reports/CAI-WORK-700-FINAL-REPORT.md',
  'reports/CAI-WORK-700-ARCHITECTURE.md',
  'm0.5/project-control/tests/ws700-core-stability.test.mjs',
  'reports/CAI-WORK-700-AUDIT.md',
  'reports/CAI-WORK-700-TEST-RESULTS.md',
  'reports/CAI-WORK-700-BACKLOG.md',
  'reports/CAI-WORK-700-OWNER-ACTIONS.md',
  'reports/CAI-WORK-701-ARCHITECTURE.md',
  'reports/CAI-WORK-701-TASK-LEDGER.md',
  'reports/CAI-WORK-701-TEST-RESULTS.md',
  'reports/CAI-WORK-701-RECOVERY.md',
  'reports/CAI-WORK-701-BACKLOG.md',
  'reports/CAI-WORK-701-FINAL-REPORT.md',
  'reports/CAI-WORK-702-ARCHITECTURE.md',
  'reports/CAI-WORK-702-RECOVERY.md',
  'reports/CAI-WORK-702-TEST-RESULTS.md',
  'reports/CAI-WORK-702-BACKLOG.md',
  'reports/CAI-WORK-702-FINAL-REPORT.md',
  'reports/CAI-WORK-703-ARCHITECTURE.md',
  'reports/CAI-WORK-703-RECOVERY.md',
  'reports/CAI-WORK-703-TEST-RESULTS.md',
  'reports/CAI-WORK-703-BACKLOG.md',
  'reports/CAI-WORK-703-FINAL-REPORT.md',
  'reports/CAI-WORK-704-ARCHITECTURE.md',
  'reports/CAI-WORK-704-RECOVERY.md',
  'reports/CAI-WORK-704-TEST-RESULTS.md',
  'reports/CAI-WORK-704-BACKLOG.md',
  'reports/CAI-WORK-704-FINAL-REPORT.md',
  'reports/CAI-WORK-RECOVERY-REPORT.md',
  'reports/CAI-WORK-693C-FREE-MODEL-POOL.md',
  'reports/CAI-WORK-693-CONTEXT-ACCOUNTING.md',
  'reports/CAI-WORK-693-AUTONOMOUS-EXECUTION.md',
  'reports/CAI-WORK-693-BACKLOG.md',
  'reports/ws693-real-task-evidence.json',
  'reports/CAI-WORK-692-ENFORCEMENT-HARDENING.md',
  'reports/CAI-WORK-692-BACKLOG.md',
  'reports/CAI-WORK-692-PRODUCTION-READINESS.md',
  'reports/CAI-WORK-688-LOCAL-RESTRICTION-POLICY.md',
  // WS673D test + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws673d-context-benchmark.test.mjs',
  'reports/CAI-WORK-673D-CONTEXT-BENCHMARK.md',
  // WS673H system documentation set: not in the BASELINE tree.
  'docs/system/README.md',
  'docs/system/01-architecture-overview.md',
  'docs/system/02-cai-core.md',
  'docs/system/03-plugin-model-fallback.md',
  'docs/system/04-integration-contract.md',
  'docs/system/05-data-state-evidence.md',
  'docs/system/06-testing-governance-operations.md',
  'docs/system/07-feature-inventory.md',
  'docs/system/08-roadmap.md',
  'reports/CAI-WORK-673H-COMPLETE-SYSTEM-ARCHITECTURE.md',
  // WS674 test + plugin policy patch + report: not in the BASELINE tree.
  'm0.5/project-control/tests/ws674-hosted-free-first.test.mjs',
  'm0.5/project-control/patches/ws674-hosted-free-first.patch',
  'reports/CAI-WORK-674-END-TO-END-MODEL-OPTIMIZATION.md',
  // WS675 adaptive experience module + test + report: not in the BASELINE tree.
  'm0.5/project-control/adaptive-experience.mjs',
  'm0.5/project-control/tests/ws675-adaptive-experience.test.mjs',
  // WS676 persistent experience integration: not in the BASELINE tree.
  'm0.5/project-control/tests/ws676-persistent-experience.test.mjs',
  'reports/CAI-WORK-676-PERSISTENT-EXPERIENCE-INTEGRATION.md',
  // WS677 experience operational readiness: not in the BASELINE tree.
  'm0.5/project-control/tests/ws677-experience-readiness.test.mjs',
  'reports/CAI-WORK-677-ADAPTIVE-EXPERIENCE-OPERATIONAL-READINESS.md',
  // WS678 controlled rollout preparation: not in the BASELINE tree.
  'm0.5/project-control/tests/ws678-controlled-rollout.test.mjs',
  'reports/CAI-WORK-678-CONTROLLED-ROLLOUT-PREP.md',
  // WS679 owner decision & rollout dry-run (report only): not in the BASELINE tree.
  'reports/CAI-WORK-679-OWNER-DECISION.md',
  'reports/CAI-WORK-675-ADAPTIVE-EXPERIENCE-CORE.md',
  'm0.5/project-control/autonomous-coding.mjs',
  'm0.5/project-control/local-resource-policy.mjs',
  'm0.5/project-control/freellm-optimization.mjs',
  'reports/CAI-WORK-634-SANDBOXED-TEST-COMPLETION.md',
  // WS635 report: not in the BASELINE tree.
  'reports/CAI-WORK-635-SANDBOX-FIXTURE-ISOLATION.md',
  'reports/CAI-WORK-633-AUTONOMOUS-CODING-HARDENING.md',
  'reports/CAI-WORK-632-CORE-INTEGRATION-AUTONOMY.md',
  // WS630 report: not in the BASELINE tree.
  'reports/CAI-WORK-630-CODING-MVP-BASELINE-COMMIT.md',
  // WS630A report: not in the BASELINE tree.
  'reports/CAI-WORK-630A-OWNER-APPROVED-COMMIT.md',
  // WS631 report: not in the BASELINE tree.
  'reports/CAI-WORK-631-CODING-MVP-FINALIZATION.md',
  'reports/CAI-WORK-629-CODING-MVP-USABILITY.md',
  'reports/CAI-WORK-625-FULL-CODING-PIPELINE-ACCEPTANCE.md',
  'reports/CAI-WORK-624-OWNER-APPROVED-PROMOTION.md',
  'm0.5/project-control/local-coding-promotion.mjs',
  'reports/CAI-WORK-610-PROTECTED-GITIGNORE-GUARD.md',
  // WS608: dispatch-authorizer added to the integrated tier (was working-tree only).
  'm0.5/project-control/dispatch-authorizer.mjs',
  // WS710 (B-709-4): worker-autonomy enters the MVP tier via dynamic-import
  // closure (coordinator lazy-loads it); not in the BASELINE tree.
  'm0.5/project-control/worker-autonomy.mjs',
  // WS608 helper: new test helper, not in the BASELINE tree.
  'm0.5/project-control/tests/helpers/ws608-protected-fixture.mjs',
  // WS785: post-baseline additions (bin WS601; suites WS754/WS757/WS776-WS782).
  'm0.5/bin/cai',
  'm0.5/bin/cai.mjs',
  'm0.5/project-control/tests/ws754-mode-e2e.test.mjs',
  'm0.5/project-control/tests/ws754-mode-selection.test.mjs',
  'm0.5/project-control/tests/ws757-lock-safety.test.mjs',
  'm0.5/project-control/tests/ws757-wal-recovery.test.mjs',
  'm0.5/project-control/tests/ws776-file-ownership.test.mjs',
  'm0.5/project-control/tests/ws777-fenced-publish.test.mjs',
  'm0.5/project-control/tests/ws778-publish-boundary.test.mjs',
  'm0.5/project-control/tests/ws779-publish-acceptance.test.mjs',
  'm0.5/project-control/tests/ws780-publish-identity.test.mjs',
  'm0.5/project-control/tests/ws781-publish-identity.test.mjs',
  'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs',
  // WORK872 (2026-12-16): post-baseline additions (deepEqual diff evidence vs afea4ce tree).
  'm0.5/project-control/tests/ws835-r3-combined-clipboard.test.mjs',
  'm0.5/project-control/tests/ws838-work-snapshot.test.mjs',
  'm0.5/project-control/tests/ws839-domain-profile.test.mjs',
  'm0.5/project-control/tests/ws842-closeout-verify.test.mjs',
  'm0.5/project-control/tests/ws858-delegation-contract.test.mjs',
  'm0.5/project-control/tests/ws860-extension-runtime.test.mjs',
  'reports/CAI-WORK-OPENCODE-UPGRADE-251-REPORT.md',
  'reports/CAI-WORK-OPENCODE-UPGRADE-251-CAMPAIGN.md',
  'reports/CAI-WORK-OPENCODE-UPGRADE-251-R4-REPORT.md',
]);
const TRACKED_ALLOWLIST = new Set([
  // WS710 (B-709-4): WS587 tier-closure now follows dynamic imports.
  'm0.5/project-control/tests/ws587-mvp-compatibility-closure.test.mjs',
  'package.json',
  'docs/LOCAL-MVP-HANDOFF.md',
  'm0.5/project-control/tests/ws597-owner-decision-package.test.mjs',
  'm0.5/project-control/tests/ws598-offline-mvp-final-handoff.test.mjs',
  'm0.5/project-control/tests/ws599-owner-review-git-readiness.test.mjs',
  'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  // WS603 additionally edits the WS601/WS602 tests themselves.
  'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs',
  'm0.5/project-control/tests/ws602-commit-readiness.test.mjs',
  // WS606 additionally edits the WS603 test and hardens WP06 (test-only).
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
  // WS613 minimal CI compatibility fix (F1 bind + F2 assertion, test-only scope).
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
  // CAI-WORK-700 (WS-A): shared completion validator + fs helpers refactor.
    'm0.5/project-control/controlled-executor.mjs',
    'm0.5/project-control/worker-autonomy.mjs',
    'm0.5/project-control/tests/e04-write-ordering-fsync.test.mjs',
    'm0.5/project-control/result-schema.mjs',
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
  // WS637: self-planner repoRoot passthrough for isolated observation.
  'm0.5/project-control/self-planner.mjs',
  // WS676: supervisor opt-in experience store hydration/append (backlog
  // lifecycle hook only; behaviour unchanged without opts.experienceStore).
  'm0.5/project-control/cai-supervisor.mjs',
  'm0.5/project-control/tests/ws632-core-integration.test.mjs',
  // WS616 post-merge derivation exclusions (no other changes).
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
  'm0.5/project-control/tests/ws686-closure-release.test.mjs',
  'm0.5/project-control/tests/ws680-phaseA-rollout.test.mjs',
  'm0.5/project-control/tests/ws681-integrated-readiness.test.mjs',
  'm0.5/project-control/tests/ws682-measured-resource-provider.test.mjs',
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
    'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', // WORK916: KB pin-forms hậu WORK914 closeout
    'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', // WORK920
    'scripts/cai-knowledge-governance.mjs', // WORK931 loop elimination
    'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', // WORK921 resumable terminal states
  ]);

function git(args) {
  return spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
}
function walk(dir, base = ROOT, out = []) {
  for (const name of fs.readdirSync(dir)) {
    if (name.includes('.bak-')) continue;
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, base, out);
    else out.push(path.relative(base, p));
  }
  return out;
}
// WS967A: manifest lich su dong bang thanh fixture co dinh (cung fixture
// ws600). Truoc day expectedHeadTree quet cay HIEN TAI roi tru danh sach
// loai tru thu cong, nen file moi (vd WS966/PR166) lam test lich su fail
// du cay afea4ce khong doi. Fixture: 567 duong dan cay afea4ce sap xep,
// noi '\n' + '\n' cuoi, sha256 khoa dung tap hop do.
const BASELINE_TREE_SHA256 = '62053fb8f0e1b0024c151f8458ef6b29732abafa7c4ac8d99b13d0a5e58f4198';
function assertBaselineTree(treeList) {
  assert.equal(treeList.length, 567, 'baseline commit must contain exactly 567 files');
  const digest = crypto.createHash('sha256').update(treeList.join('\n') + '\n').digest('hex');
  assert.equal(digest, BASELINE_TREE_SHA256, 'afea4ce tree must equal the frozen WS600 approved manifest exactly');
}

test('WS601 baseline afea4ce is the root commit with exactly the approved 567-file tree; locked WS603 commit is HEAD ancestor', (t) => {
  // WS967A/WS998: clone squash/public khong co lich su rieng tu thi skip
  // ro ly do (object cu sot lai trong kho local cung khong phai to tien).
  if (!privateTreePresent() || git(['cat-file', '-e', `${BASELINE}^{commit}`]).status !== 0) {
    t.skip(PRIVATE_TREE_SKIP_REASON);
    return;
  }
  // WS608 form: ancestry + locked-commit contents instead of HEAD equality
  // (a PR branch HEAD is a descendant of the locked commits, by design).
  const anc = git(['merge-base', '--is-ancestor', CURRENT_HEAD, 'HEAD']);
  assert.equal(anc.status, 0, `locked WS603 commit ${CURRENT_HEAD} must be an ancestor of HEAD; reconcile invariants deliberately`);
  const parents = git(['rev-list', '--parents', '-n', '1', CURRENT_HEAD]);
  assert.equal(parents.status, 0, parents.stderr);
  assert.deepEqual(parents.stdout.trim().split(/\s+/), [CURRENT_HEAD, PREV_HEAD], 'locked WS603 commit parent must be the WS602 commit');
  const prevParents = git(['rev-list', '--parents', '-n', '1', PREV_HEAD]);
  assert.equal(prevParents.status, 0, prevParents.stderr);
  assert.deepEqual(prevParents.stdout.trim().split(/\s+/), [PREV_HEAD, BASELINE], 'WS602 commit parent must be the afea4ce root');
  const rootParents = git(['rev-list', '--parents', '-n', '1', BASELINE]);
  assert.equal(rootParents.status, 0, rootParents.stderr);
  assert.equal(rootParents.stdout.trim().split(/\s+/).length, 1, 'baseline commit must be a root commit');

  const tree = git(['ls-tree', '-r', '--name-only', BASELINE]);
  assert.equal(tree.status, 0, tree.stderr);
  const treeList = tree.stdout.split('\n').filter(Boolean).sort();
  assertBaselineTree(treeList);

  const excluded = /(^|\/)TASK-LEDGER\.json$|(^|\/)lock\.js$|(^|\/)wal\.js$|^CAI_WORK_032|(^|\/)\.env$|(^|\/)config\.yaml$|\/secrets\/|\.gguf$|\.zip$|\.tar\.gz$|\.bak-/;
  assert.deepEqual(treeList.filter((f) => excluded.test(f)), []);
  // WS608: exclusion check locked against the WS603 commit tree (fixed),
  // not the moving HEAD tree.
  const headTree = git(['ls-tree', '-r', '--name-only', CURRENT_HEAD]);
  assert.equal(headTree.status, 0, headTree.stderr);
  assert.deepEqual(headTree.stdout.split('\n').filter(Boolean).filter((f) => excluded.test(f)), []);
});

test('WS601 index matches HEAD and tracked working-tree changes stay inside the WS601 allowlist', () => {
  const staged = git(['diff', '--cached', 'HEAD', '--name-only']);
  assert.equal(staged.status, 0, staged.stderr || staged.stdout);
  assert.equal(staged.stdout.trim(), '', 'index must have no staged changes (WS601 does not stage)');

  const mods = git(['diff', 'HEAD', '--name-only']);
  assert.equal(mods.status, 0, mods.stderr || mods.stdout);
  const modList = mods.stdout.split('\n').filter(Boolean);
  for (const f of modList) {
    assert.ok(TRACKED_ALLOWLIST.has(f), `tracked change outside WS601 allowlist: ${f}`);
  }
});

test.skip('WS601 docs, wiring and report record the post-commit baseline; register untouched [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const handoff = fs.readFileSync(path.join(ROOT, 'docs/LOCAL-MVP-HANDOFF.md'), 'utf8');
  assert.ok(handoff.includes(BASELINE), 'handoff must name the baseline commit');
  assert.ok(handoff.includes('567 file'), 'handoff must state the baseline file count');
  assert.equal(handoff.includes('chưa commit theo baseline'), false, 'stale pre-commit claim must be gone');

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws601-post-initial-commit-invariants\.test\.mjs/);

  const report = fs.readFileSync(path.join(ROOT, 'reports/CAI-WORK-601-POST-INITIAL-COMMIT-INVARIANTS-REPORT.md'), 'utf8');
  for (const needle of ['POST_INITIAL_COMMIT_INVARIANTS_VERIFIED', BASELINE, '567', 'NOT_TESTED', 'test:mvp']) {
    assert.ok(report.includes(needle), needle);
  }

  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS601'), false, 'WS601 must not append to the Governance Register');
});
