import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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
// WS600 manifest derivation, minus post-baseline additions. Must equal
// the BASELINE (afea4ce) tree exactly (WS603: historical assertion).
function expectedHeadTree() {
  const files = new Set([
    '.gitignore', 'package.json', 'package-lock.json', 'README.md', 'AGENTS.md',
    'm0.5/CAI-VALIDATED-CANDIDATES.json',
    'm0.5/CAI-TEST-MANIFEST.json',
    'm0.5/CAI-E05-APPROVAL-AUDIT.md',
    'm0.5/CAI-BLOCKER-REGISTER.md',
    'm0.5/project-control/ACCEPTANCE-MATRIX.md',
    'm0.5/project-control/DEPENDENCY-GRAPH.md',
  ]);
  for (const rel of HANDOFF_TIERS.mvp) {
    if (rel === 'm0.5/project-control/TASK-LEDGER.json') continue;
    files.add(rel);
  }
  const addTree = (relDir) => {
    const abs = path.join(ROOT, relDir);
    if (!fs.existsSync(abs)) return;
    for (const rel of walk(abs, ROOT)) files.add(rel);
  };
  addTree('docs');
  addTree('m0.5/lib');
  addTree('m0.5/cpea-v2');
  addTree('m0.5/cpea-v3');
  addTree('m0.5/r72-distributed/src');
  addTree('m0.5/r76-distributed');
  addTree('m0.5/r77-distributed/src');
  addTree('m0.5/r77-distributed/tests');
  addTree('m0.5/redbox-adapter');
  addTree('m0.5/redbox-connector');
  addTree('m0.5/bin');
  addTree('m0.5/project-control/tests');
  addTree('m0.5/approval-broker/tests');
  for (const rel of walk(path.join(ROOT, 'm0.5/approval-broker/src'), ROOT)) {
    if (rel === 'm0.5/approval-broker/src/lock.js' || rel === 'm0.5/approval-broker/src/wal.js') continue;
    files.add(rel);
  }
  for (const rel of [
    'm0.5/r77-distributed/package.json',
    'm0.5/r77-distributed/p0-006-handoff-live.mjs',
    'm0.5/approval-broker/config/allowlist.json',
  ]) files.add(rel);
  for (const name of fs.readdirSync(path.join(ROOT, 'reports'))) {
    // WS785 migration: afea4ce contains only reports with workstream
    // number <= 600 (verified via git ls-tree); newer reports are
    // post-baseline by definition, whatever else lands in reports/.
    const wm = /^CAI-WORK-(\d+)-/.exec(name);
    if (wm && Number(wm[1]) > 600) continue;
    if (name.startsWith('CAI-WORK-') && name.endsWith('.md')) files.add(`reports/${name}`);
  }
  files.delete('m0.5/project-control/TASK-LEDGER.json');
  // WS808: docs/tailieu/ is post-baseline (absent from the afea4ce tree).
  if (fs.existsSync(path.join(ROOT, 'docs/tailieu'))) {
    for (const rel of walk(path.join(ROOT, 'docs/tailieu'), ROOT)) files.delete(rel);
  }
  for (const rel of WS601_NEW) files.delete(rel);
  // Post-baseline remediation reports/tests (PR #2): present in HEAD tree,
  // absent from the locked afea4ce baseline manifest.
  files.delete('m0.5/project-control/tests/ws999-final-reconciliation.test.mjs');
  files.delete('m0.5/project-control/tests/ws1000-handoff-deprecation.test.mjs');
  files.delete('m0.5/project-control/tests/ws1001-architecture-kb-documentation.test.mjs');
  files.delete('reports/CAI-WORK-PR2-BODY-UPDATE.md');
  files.delete('reports/CAI-WORK-BASIC-FOUNDATION-07-REPORT.md');
  files.delete('reports/CAI-WORK-CI-36-FAILURES-DECISION-REGISTER-11-REPORT.md');
  files.delete('reports/CAI-WORK-CI-36-FINAL-REPORT.md');
  files.delete('reports/CAI-WORK-CI-36-RECONCILE-12-REPORT.md');
  files.delete('reports/CAI-WORK-LOG-OBSERVABILITY-08-REPORT.md');
  files.delete('reports/CAI-WORK-MODEL-OPTIMIZATION-LESSONS-AUDIT-09-REPORT.md');
  files.delete('reports/CAI-WORK-PR2-CI-GREEN-05-REPORT.md');
  files.delete('reports/CAI-WORK-PR2-CI-GREEN-06-REPORT.md');
  files.delete('reports/CAI-WORK-R1-BASELINE-CI-GREEN-10-REPORT.md');
  // Post-baseline intake gate (foundation-next-02, WS746): present in HEAD
  // tree, absent from the locked afea4ce baseline manifest.
  files.delete('m0.5/project-control/tests/ws746-intake-gate.test.mjs');
  files.delete('.opencode/commands/cai-intake.md');
  // Post-baseline dispatch/trace (foundation-next-03, WS747).
  files.delete('m0.5/project-control/local-task-dispatch.mjs');
  files.delete('m0.5/project-control/tests/ws747-dispatch-trace.test.mjs');
  // Post-baseline execute/verify/complete (foundation-next-04, WS748).
  files.delete('m0.5/project-control/tests/ws748-execute-verify-complete.test.mjs');
  files.delete('m0.5/project-control/tests/ws749-operational-telemetry.test.mjs');
  files.delete('m0.5/project-control/tests/ws750-opencode-executor.test.mjs');
  files.delete('m0.5/project-control/archive-rotation.mjs');
  files.delete('m0.5/project-control/local-archive-rotation.mjs');
  files.delete('m0.5/project-control/tests/ws751-archive-rotation.test.mjs');
  files.delete('docs/SMALL-DEVICE-WORKER.md');
  files.delete('m0.5/project-control/tests/ws753-routing-recommendation.test.mjs');
  files.delete('m0.5/project-control/small-device-worker-contract.mjs');
  files.delete('m0.5/project-control/tests/ws755-small-device-worker-contract.test.mjs');
  files.delete('docs/P0-DECISION-LOG.md');
  files.delete('docs/P0-EVIDENCE-A-SKIPPED-AUDIT.md');
  files.delete('docs/P0-EVIDENCE-B-OFFLINE-CLEAN.md');
  files.delete('m0.5/project-control/tests/ws756-p0-hardening.test.mjs');
  files.delete('docs/WS757-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws757-crash-recovery.test.mjs');
  files.delete('docs/WS758-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws758-acceptance-verifier.test.mjs');
  files.delete('docs/WS759-EVIDENCE.md');
  files.delete('docs/WS760-EVIDENCE.md');
  files.delete('docs/WS761-EVIDENCE.md');
  files.delete('docs/WS762-EVIDENCE.md');
  files.delete('m0.5/project-control/git-evidence-manifest.mjs');
  files.delete('m0.5/project-control/tests/ws762-git-evidence-manifest.test.mjs');
  files.delete('docs/WS763-EVIDENCE.md');
  files.delete('docs/WS764-EVIDENCE.md');
  files.delete('docs/WS765-EVIDENCE.md');
  files.delete('docs/WS766-EVIDENCE.md');
  files.delete('docs/WS767-EVIDENCE.md');
  files.delete('docs/WS768-EVIDENCE.md');
  files.delete('docs/WS769-EVIDENCE.md');
  files.delete('docs/WS770-EVIDENCE.md');
  files.delete('docs/WS771-EVIDENCE.md');
  files.delete('docs/WS772-EVIDENCE.md');
  files.delete('docs/WS773-EVIDENCE.md');
  files.delete('docs/WS774-EVIDENCE.md');
  files.delete('docs/WS775-EVIDENCE.md');
  files.delete('docs/WS776-EVIDENCE.md');
  files.delete('docs/WS777-EVIDENCE.md');
  files.delete('docs/WS779-EVIDENCE.md');
  files.delete('docs/WS780-EVIDENCE.md');
  files.delete('docs/WS781-EVIDENCE.md');
  files.delete('docs/WS782-EVIDENCE.md');
  files.delete('tools/agy-bridge/README.md');
  files.delete('tools/agy-bridge/cai-agy');
  files.delete('tools/agy-bridge/install-cai-agy.sh');
  files.delete('docs/WS783-EVIDENCE.md');
  files.delete('docs/WS785-EVIDENCE.md');
  files.delete('docs/WS786-EVIDENCE.md');
  files.delete('docs/WS787-EVIDENCE.md');
  files.delete('docs/WS788-EVIDENCE.md');
  files.delete('docs/WS789-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws789-context-budget.test.mjs');
  files.delete('docs/WS790-EVIDENCE.md');
  files.delete('docs/WS791-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws791-decision-policy.test.mjs');
  files.delete('docs/WS792-EVIDENCE.md');
  files.delete('docs/WS793-EVIDENCE.md');
  files.delete('docs/WS794-EVIDENCE.md');
  files.delete('docs/WS795-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws795-feature-inventory.test.mjs');
  files.delete('docs/WS796-EVIDENCE.md');
  files.delete('docs/WS798-EVIDENCE.md');
  files.delete('docs/WS801-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws801-bun-rust-embedding-defer.test.mjs');
  files.delete('docs/WS802-EVIDENCE.md');
  files.delete('docs/WS803-EVIDENCE.md');
  files.delete('docs/WS804-EVIDENCE.md');
  files.delete('docs/WS805-EVIDENCE.md');
  files.delete('docs/WS808-EVIDENCE.md');
  files.delete('docs/WS809-EVIDENCE.md');
  files.delete('docs/WS810-EVIDENCE.md');
  files.delete('m0.5/project-control/product-onboarding.mjs');
  files.delete('m0.5/project-control/tests/ws810-product-onboarding.test.mjs');
  files.delete('docs/user/HUONG-DAN-BAT-DAU.md');
  files.delete('docs/user/TRO-GIUP-KB.md');
  files.delete('docs/CI-PRODUCT-MATRIX.md');
  files.delete('docs/WS813-EVIDENCE.md');
  files.delete('docs/WS823-EVIDENCE.md');
  files.delete('docs/WS824-EVIDENCE.md');
  files.delete('docs/WS825-EVIDENCE.md');
  files.delete('docs/WS826-EVIDENCE.md');
  files.delete('docs/user/BETA-LINUX.md');
  files.delete('m0.5/project-control/product-linux-beta.mjs');
  files.delete('m0.5/project-control/tests/ws826-linux-beta.test.mjs');
  files.delete('docs/WS828-EVIDENCE.md');
  files.delete('m0.5/project-control/product-daily-use.mjs');
  files.delete('m0.5/project-control/tests/ws828-daily-use.test.mjs');
  files.delete('docs/WS835-EVIDENCE.md');
  files.delete('docs/WS839-EVIDENCE.md');
  files.delete('docs/WS837-EVIDENCE.md');
  files.delete('docs/WS838-EVIDENCE.md');
  files.delete('m0.5/project-control/beta-gate-measure.mjs');
  files.delete('m0.5/project-control/tests/ws838-beta-gate-perf.test.mjs');
  files.delete('docs/user/MAY-CUA-TOI.md');
  files.delete('m0.5/project-control/machine-operator-measure.mjs');
  files.delete('m0.5/project-control/product-machine-operator.mjs');
  files.delete('m0.5/project-control/tests/ws837-machine-operator.test.mjs');
  files.delete('docs/WS836-EVIDENCE.md');
  files.delete('docs/WS840-EVIDENCE.md');
  files.delete('docs/WS841-EVIDENCE.md');
  files.delete('docs/user/images/bat-dau-windows.png');
  files.delete('docs/user/CAI-TREN-WINDOWS.md');
  files.delete('m0.5/project-control/tests/ws841-windows-vm.test.mjs');
  files.delete('docs/WS842-EVIDENCE.md');
  files.delete('docs/WS843-EVIDENCE.md');
  files.delete('docs/WS845-EVIDENCE.md');
  files.delete('docs/WS844-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws844-voice-wake.test.mjs');
  files.delete('docs/WS846-EVIDENCE.md');
  files.delete('docs/user/QUYET-DINH-BETA-KIN.md');
  files.delete('m0.5/project-control/tests/ws846-beta-readiness.test.mjs');
  files.delete('docs/WS847-EVIDENCE.md');
  files.delete('scripts/cai-delta-packet.mjs');
  files.delete('m0.5/project-control/tests/ws847-resource-optimization.test.mjs');
  files.delete('docs/WS848-EVIDENCE.md');
  files.delete('docs/WS849-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws849-monitor-fast-boot-machine-cache.test.mjs');
  files.delete('tools/cai-monitor/cai-monitor-boot.mjs');
  files.delete('docs/WS852-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws852-midplan-audit.test.mjs');
  files.delete('m0.5/project-control/tests/ws848-status-cold-daily-durability.test.mjs');
  files.delete('docs/WS850-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws850-voice-noise-speaker.test.mjs');
  files.delete('m0.5/project-control/voice-noise-speaker-measure.mjs');
  files.delete('docs/WS852-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws852-pi-optimization.test.mjs');
  files.delete('docs/WS853-EVIDENCE.md');
  files.delete('docs/user/KICH-BAN-BETA-KIN-15-PHUT.md');
  files.delete('docs/user/images/08-loi-thuong-gap-linux.png');
  files.delete('docs/user/images/09-het-quota-linux.png');
  files.delete('docs/user/images/10-toi-bi-ket-linux.png');
  files.delete('docs/user/images/11-khong-tim-thay-linux.png');
  files.delete('m0.5/project-control/tests/ws853-api-404-kb-beta.test.mjs');
  files.delete('docs/WS854-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws854-long-day-durability.test.mjs');
  files.delete('docs/WS855-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws855-security-privacy-audit.test.mjs');
  files.delete('docs/WS856-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws856-browser-beta15.test.mjs');
  files.delete('scripts/cai-browser-beta15.mjs');
  files.delete('docs/WS857-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws857-product-gap-audit.test.mjs');
  files.delete('docs/WS861-EVIDENCE.md');
  files.delete('docs/WS865-EVIDENCE.md');
  files.delete('docs/WS866-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws866-edison-p0-provider-caps.test.mjs');
  files.delete('docs/WS867-EVIDENCE.md');
  files.delete('docs/user/RUNBOOK-SU-CO.md');
  files.delete('m0.5/project-control/tests/ws867-p0-single-head.test.mjs');
  files.delete('docs/WS868-EVIDENCE.md');
  files.delete('docs/WS869-EVIDENCE.md');
  files.delete('docs/WS870-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws870-provider-caller.test.mjs');
  files.delete('docs/WS871-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws871-ubuntu-vm-matrix.test.mjs');
  files.delete('docs/WS872-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws872-fedora-vm-matrix.test.mjs');
  files.delete('docs/WS873-EVIDENCE.md');
  files.delete('docs/WS874-EVIDENCE.md');
  files.delete('docs/WS875-EVIDENCE.md');
  files.delete('docs/WS876-EVIDENCE.md');
  files.delete('docs/WS877-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws873-arch-vm-matrix.test.mjs');
  files.delete('m0.5/project-control/tests/ws874-weak-vm-matrix.test.mjs');
  files.delete('m0.5/project-control/tests/ws875-cohere-jina-caller.test.mjs');
  files.delete('m0.5/project-control/tests/ws876-personality-conversation.test.mjs');
  files.delete('m0.5/project-control/tests/ws877-kb-a11y-measure.test.mjs');
  files.delete('docs/WS878-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws878-strong-vm-matrix.test.mjs');
  files.delete('docs/WS879-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws879-real-file-web-measure.test.mjs');
  files.delete('docs/WS880-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws880-interruption-permission-vm.test.mjs');
  files.delete('docs/WS881-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws881-voice-native-measure.test.mjs');
  files.delete('docs/WS882-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws882-browser-tray-autostart.test.mjs');
  files.delete('docs/WS883-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws883-machine-vm.test.mjs');
  files.delete('docs/WS884-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws884-resource-optimization.test.mjs');
  files.delete('scripts/cai-census-cascade.mjs');
  files.delete('docs/WS885-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws885-beta-refreeze-p0.test.mjs');
  files.delete('docs/WS886-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws886-windows-vm-recheck.test.mjs');
  files.delete('docs/WS887-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws887-license-secret-readiness.test.mjs');
  files.delete('docs/WS888-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws888-beta-freeze.test.mjs');
  files.delete('scripts/cai-beta-freeze.mjs');
  files.delete('docs/WS890-EVIDENCE.md');
  files.delete('m0.5/project-control/product-noreg-providers.mjs');
  files.delete('m0.5/project-control/tests/ws890-noreg-free-apis.test.mjs');
  files.delete('docs/WS893-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws893-zai-provider.test.mjs');
  files.delete('docs/WS891-EVIDENCE.md');
  files.delete('docs/WS894-EVIDENCE.md');
  files.delete('m0.5/project-control/product-provider-attributes.mjs');
  files.delete('m0.5/project-control/tests/ws894-provider-attributes.test.mjs');
  files.delete('m0.5/project-control/tests/ws891-steel.test.mjs');
  files.delete('docs/WS895-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws895-provider-runtime-learning.test.mjs');
  files.delete('m0.5/project-control/product-provider-catalog.mjs');
  files.delete('docs/WS896-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws896-learned-routing.test.mjs');
  files.delete('docs/WS897-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws897-home-consolidation.test.mjs');
  files.delete('docs/WS898-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws898-home-index.test.mjs');
  files.delete('docs/WS899-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws899-home-lifecycle.test.mjs');
  files.delete('docs/WS900-EVIDENCE.md');
  files.delete('m0.5/project-control/product-lessons-vault.mjs');
  files.delete('m0.5/project-control/tests/ws900-lessons-vault.test.mjs');
  files.delete('docs/WS901-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws901-repo-lifecycle.test.mjs');
  files.delete('docs/WS903-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws903-gonka-broker.test.mjs');
  files.delete('docs/WS904-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws904-fpt-provider.test.mjs');
  files.delete('docs/WS906-EVIDENCE.md');
  files.delete('docs/WS906-CODEROUTER-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws906-coderouter-provider.test.mjs');
  files.delete('docs/WS907-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws907-freestyle-sandbox.test.mjs');
  files.delete('docs/WS908-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws908-anubis-provider.test.mjs');
  files.delete('docs/WS909-EVIDENCE.md');
  files.delete('docs/WS911-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws911-routeway-provider.test.mjs');
  files.delete('docs/CAI-HANDOFF.md');
  files.delete('docs/WS910-EVIDENCE.md');
  files.delete('docs/WS912-EVIDENCE.md');
  files.delete('docs/WS913-EVIDENCE.md');
  files.delete('docs/WS914-EVIDENCE.md');
  files.delete('docs/WS915-EVIDENCE.md');
  files.delete('docs/user/images/cai-logo.svg');
  files.delete('m0.5/project-control/tests/ws912-ovh-sdxl.test.mjs');
  files.delete('m0.5/project-control/tests/ws913-guide-images-hq.test.mjs');
  files.delete('m0.5/project-control/tests/ws914-cai-logo.test.mjs');
  files.delete('scripts/cai-guide-images-hq.mjs');
  files.delete('scripts/cai-handoff-snapshot.mjs');
  files.delete('tools/cai-browser-extension/icon16.png');
  files.delete('tools/cai-browser-extension/icon32.png');
  files.delete('tools/cai-browser-extension/icon48.png');
  files.delete('docs/WS917-EVIDENCE.md');
  files.delete('scripts/cai-obscura-read.sh');
  files.delete('scripts/cai-obscura-install.sh');
  files.delete('docs/WS919-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws919-obscura-read.test.mjs');
  files.delete('m0.5/project-control/product-unified-app.mjs');
  files.delete('tools/cai-app/cai-app.mjs');
  files.delete('m0.5/project-control/tests/ws920-unified-app.test.mjs');
  files.delete('docs/user/UNG-DUNG-CAI.md');
  files.delete('docs/WS920-EVIDENCE.md');
  files.delete('docs/WS923-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws923-daytona-sandbox.test.mjs');
  files.delete('docs/WS922-EVIDENCE.md');
  files.delete('docs/WS924-EVIDENCE.md');
  files.delete('docs/WS928-EVIDENCE.md');
  files.delete('docs/WS929-EVIDENCE.md');
  files.delete('docs/user/GOI-CAI-GON.md');
  files.delete('m0.5/project-control/tests/ws922-package-slim.test.mjs');
  files.delete('m0.5/project-control/tests/ws924-deepgram-provider.test.mjs');
  files.delete('m0.5/project-control/tests/ws928-tauri-shell.test.mjs');
  files.delete('m0.5/project-control/tests/ws929-ocrspace-provider.test.mjs');
  files.delete('scripts/cai-package-slim.mjs');
  files.delete('tools/cai-app/tauri/.gitignore');
  files.delete('tools/cai-app/tauri/README.md');
  files.delete('tools/cai-app/tauri/build-appimage.sh');
  files.delete('tools/cai-app/tauri/dist/index.html');
  files.delete('tools/cai-app/tauri/install-shell.sh');
  files.delete('tools/cai-app/tauri/src-tauri/Cargo.lock');
  files.delete('tools/cai-app/tauri/src-tauri/Cargo.toml');
  files.delete('tools/cai-app/tauri/src-tauri/build.rs');
  files.delete('tools/cai-app/tauri/src-tauri/capabilities/default.json');
  files.delete('tools/cai-app/tauri/src-tauri/icons/icon.png');
  files.delete('tools/cai-app/tauri/src-tauri/src/main.rs');
  files.delete('tools/cai-app/tauri/src-tauri/tauri.conf.json');
  files.delete('docs/WS931-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws931-api-batch.test.mjs');
  files.delete('docs/WS930-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws930-deepl-provider.test.mjs');
  files.delete('docs/WS932-EVIDENCE.md');
  files.delete('docs/WS934-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws934-vlmrun-anonymous.test.mjs');
  files.delete('docs/WS936-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws936-5key-provider.test.mjs');
  files.delete('docs/WS943-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws943-4key-provider.test.mjs');
  files.delete('docs/WS944-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws944-noreg-weather-translate.test.mjs');
  files.delete('docs/WS945-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws945-noreg-reader.test.mjs');
  files.delete('docs/WS947-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws947-onlinecompiler-provider.test.mjs');
  files.delete('docs/WS948-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws948-noreg-pollinations-image.test.mjs');
  files.delete('docs/WS949-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws949-noreg-ai-horde-text.test.mjs');
  files.delete('docs/WS950-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws950-noreg-wikipedia-lookup.test.mjs');
  files.delete('docs/WS951-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws951-noreg-nominatim-place.test.mjs');
  files.delete('docs/WS952-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws952-vieneu-tts.test.mjs');
  files.delete('docs/WS953-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws953-story-cast.test.mjs');
  files.delete('docs/WS954-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws954-story-reader.test.mjs');
  files.delete('docs/WS956-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws956-tts-3engines.test.mjs');
  files.delete('m0.5/project-control/tests/ws957-cloudinary.test.mjs');
  files.delete('docs/WS958-EVIDENCE.md');
  files.delete('docs/WS960-EVIDENCE.md');
  files.delete('m0.5/project-control/product-service-catalog.mjs');
  files.delete('m0.5/project-control/tests/ws960-service-catalog.test.mjs');
  files.delete('m0.5/project-control/tests/ws961-beta-p1.test.mjs');
  files.delete('docs/WS963-EVIDENCE.md');
  files.delete('m0.5/project-control/product-user-paid-api.mjs');
  files.delete('m0.5/project-control/tests/ws963-user-paid-api.test.mjs');
  files.delete('docs/WS966-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws966-p0-security.test.mjs');
  files.delete('docs/TEST-INVENTORY.md');
  files.delete('docs/evidence/WS966-INTEGRITY-TRIAGE.md');
  files.delete('docs/release/BETA-CHECKLIST.md');
  files.delete('m0.5/cpea-v2/SCOPE-NOTE.md');
  files.delete('m0.5/cpea-v3/SCOPE-NOTE.md');
  files.delete('m0.5/project-control/command-allowlist.mjs');
  files.delete('m0.5/project-control/tests/ws966-integrity-triage.test.mjs');
  files.delete('m0.5/redbox-adapter/SCOPE-NOTE.md');
  files.delete('m0.5/redbox-connector/SCOPE-NOTE.md');
  files.delete('docs/evidence/WS968-EVIDENCE.md');
  files.delete('m0.5/project-control/product-rsi-learning.mjs');
  files.delete('m0.5/project-control/tests/ws968-rsi-learning.test.mjs');
  files.delete('docs/user/BETA-KIN-2-NGUOI.md');
  files.delete('m0.5/project-control/tests/ws869-beta-p0-two-testers.test.mjs');
  files.delete('m0.5/project-control/tests/ws868-clean-vm-current-head.test.mjs');
  files.delete('m0.5/project-control/tests/ws865-search-providers.test.mjs');
  files.delete('m0.5/project-control/product-key-entry.mjs');
  files.delete('m0.5/project-control/tests/ws861-key-popup.test.mjs');
  files.delete('tools/cai-key/README.md');
  files.delete('tools/cai-key/cai-key-agent.py');
  files.delete('tools/cai-key/cai-key-request.mjs');
  files.delete('tools/cai-key/install-cai-key-agent.sh');
  files.delete('docs/WS858-EVIDENCE.md');
  files.delete('scripts/cai-browser-ws858.mjs');
  files.delete('m0.5/project-control/tests/ws858-docs-images-a11y-viewonly.test.mjs');
  files.delete('docs/WS859-EVIDENCE.md');
  files.delete('scripts/cai-browser-ws859.mjs');
  files.delete('m0.5/project-control/tests/ws859-ui-audit-newuser.test.mjs');
  files.delete('m0.5/project-control/product-voyage-embedding.mjs');
  files.delete('m0.5/project-control/tests/ws859-voyage-embedding.test.mjs');
  files.delete('docs/WS864-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws865-search-providers.test.mjs');
  files.delete('m0.5/project-control/product-free-providers.mjs');
  files.delete('m0.5/project-control/tests/ws864-free-providers.test.mjs');
  files.delete('docs/WS859-EVIDENCE.md');
  files.delete('docs/user/images/12-audit-cong-beta-linux.png');
  files.delete('docs/user/images/13-beta-linux.png');
  files.delete('docs/user/images/14-beta-noi-bo-linux.png');
  files.delete('docs/user/images/15-cap-nhat-quay-lui-linux.png');
  files.delete('docs/user/images/16-gian-doan-quyen-linux.png');
  files.delete('docs/user/images/17-giao-viec-tu-do-linux.png');
  files.delete('docs/user/images/18-giong-noi-linux.png');
  files.delete('docs/user/images/19-kich-ban-beta-15-phut-linux.png');
  files.delete('docs/user/images/20-may-cua-toi-linux.png');
  files.delete('docs/user/images/21-quyet-dinh-beta-linux.png');
  files.delete('docs/user/images/22-sap-xep-file-web-linux.png');
  files.delete('docs/user/images/23-tinh-cach-doi-ten-linux.png');
  files.delete('m0.5/project-control/product-cai-desk.mjs');
  files.delete('m0.5/project-control/tests/ws843-cai-desk.test.mjs');
  files.delete('tools/cai-desk/README.md');
  files.delete('tools/cai-desk/cai-desk.mjs');
  files.delete('docs/user/GOI-CAI-TREN-LINUX.md');
  files.delete('docs/user/images/cai-extension-popup.png');
  files.delete('m0.5/project-control/desktop-summon-measure.mjs');
  files.delete('m0.5/project-control/product-desktop-summon.mjs');
  files.delete('m0.5/project-control/tests/ws836-desktop-summon.test.mjs');
  files.delete('tools/cai-browser-extension/icon128.png');
  files.delete('tools/cai-tray/cai-tray.py');
  files.delete('tools/cai-tray/status-notifier-watcher-measure.py');
  files.delete('docs/WS834-EVIDENCE.md');
  files.delete('docs/user/GIONG-NOI-TREN-MAY.md');
  files.delete('m0.5/project-control/product-voice-native.mjs');
  files.delete('m0.5/project-control/voice-native-measure.mjs');
  files.delete('m0.5/project-control/tests/ws834-voice-native.test.mjs');
  files.delete('docs/WS833-EVIDENCE.md');
  files.delete('docs/user/TINH-CACH-CA-KHIA-DOI-TEN.md');
  files.delete('m0.5/project-control/product-personality.mjs');
  files.delete('m0.5/project-control/tests/ws833-personality-measure.test.mjs');
  files.delete('docs/WS832-EVIDENCE.md');
  files.delete('docs/user/TIM-TRO-GIUP-DE-TIEP-CAN.md');
  files.delete('docs/user/images/01-bat-dau-linux.png');
  files.delete('docs/user/images/02-giao-viec-linux.png');
  files.delete('docs/user/images/03-lich-su-linux.png');
  files.delete('docs/user/images/04-viec-do-quyen-linux.png');
  files.delete('docs/user/images/05-sap-xep-web-linux.png');
  files.delete('docs/user/images/06-toi-bi-ket-linux.png');
  files.delete('docs/user/images/07-tro-giup-kb-linux.png');
  files.delete('m0.5/project-control/product-kb-access.mjs');
  files.delete('m0.5/project-control/tests/ws832-docs-kb-accessibility.test.mjs');
  files.delete('docs/WS830-EVIDENCE.md');
  files.delete('docs/user/SAP-XEP-FILE-WEB.md');
  files.delete('m0.5/project-control/product-real-work.mjs');
  files.delete('m0.5/project-control/tests/ws830-real-file-web.test.mjs');
  files.delete('docs/WS829-EVIDENCE.md');
  files.delete('docs/user/GIAN-DOAN-QUYEN.md');
  files.delete('m0.5/project-control/product-resilience.mjs');
  files.delete('m0.5/project-control/tests/ws829-resilience-permission.test.mjs');
  files.delete('docs/WS827-EVIDENCE.md');
  files.delete('docs/user/GIAO-VIEC-TU-DO.md');
  files.delete('m0.5/project-control/product-free-task.mjs');
  files.delete('m0.5/project-control/tests/ws827-free-task-history.test.mjs');
  files.delete('docs/user/CAP-NHAT-QUAY-LUI.md');
  files.delete('m0.5/project-control/product-lifecycle.mjs');
  files.delete('m0.5/project-control/tests/ws825-lifecycle-drill.test.mjs');
  files.delete('docs/user/AUDIT-CONG-BETA.md');
  files.delete('m0.5/project-control/product-beta-audit.mjs');
  files.delete('m0.5/project-control/tests/ws824-beta-audit.test.mjs');
  files.delete('docs/user/images/cai-extension.svg');
  files.delete('m0.5/project-control/tests/ws823-extension-voice-recovery.test.mjs');
  files.delete('tools/cai-browser-extension/manifest.json');
  files.delete('tools/cai-browser-extension/popup.html');
  files.delete('tools/cai-browser-extension/popup.js');
  files.delete('tools/cai-browser-extension/README.md');
  files.delete('docs/WS815-EVIDENCE.md');
  files.delete('m0.5/project-control/product-launcher.mjs');
  files.delete('m0.5/project-control/product-sample-task.mjs');
  files.delete('m0.5/project-control/tests/ws815-sample-launcher-a11y.test.mjs');
  files.delete('docs/user/BETA-NOI-BO.md');
  files.delete('docs/user/images/bat-dau-linux.png');
  files.delete('m0.5/project-control/product-drill.mjs');
  files.delete('m0.5/project-control/tests/ws813-product-drill.test.mjs');
  files.delete('THIRD-PARTY-NOTICES.md');
  files.delete('docs/LICENSE-AUDIT-WS811.md');
  files.delete('docs/WS811-EVIDENCE.md');
  files.delete('m0.5/project-control/product-trust.mjs');
  files.delete('m0.5/project-control/tests/ws811-product-trust.test.mjs');
  files.delete('m0.5/project-control/tests/ws812-machine-operator-safe.test.mjs');
  files.delete('m0.5/project-control/tests/ws809-trial-spend-cap-scratch-home.test.mjs');
  files.delete('m0.5/project-control/tests/ws808-scrub-encoded-artifact-scan.test.mjs');
  files.delete('m0.5/project-control/tests/ws805-provider-registry.test.mjs');
  files.delete('m0.5/project-control/tests/ws802-security-tests-review.test.mjs');
  files.delete('docs/WS799-EVIDENCE.md');
  files.delete('docs/WS797-EVIDENCE.md');
  files.delete('docs/WS798-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws798-plugin-context-guard.test.mjs');
  files.delete('vendor-model-fallback/plugin-pin.json');
  files.delete('tools/cai-monitor/fix-vendor-acl.sh');
  files.delete('m0.5/project-control/tests/ws797-controlled-improvement.test.mjs');
  files.delete('m0.5/project-control/tests/ws796-provider-env.test.mjs');
  files.delete('m0.5/project-control/tests/ws794-observability.test.mjs');
  files.delete('tools/cai-monitor/fix-monitor-acl.sh');
  files.delete('m0.5/project-control/tests/ws793-tvbox-worker.test.mjs');
  files.delete('m0.5/project-control/tests/ws792-legacy-direct.test.mjs');
  files.delete('m0.5/project-control/tests/ws790-recovery-first.test.mjs');
  files.delete('m0.5/project-control/tests/ws787-reuse-gate.test.mjs');
  files.delete('m0.5/project-control/tests/ws783-cai-monitor.test.mjs');
  files.delete('tools/cai-monitor/README.md');
  files.delete('tools/cai-monitor/cai-monitor.mjs');
  files.delete('m0.5/project-control/tests/ws777-freellmapi-control.test.mjs');
  files.delete('m0.5/project-control/tests/ws775-default-routing.test.mjs');
  files.delete('vendor-model-fallback/fallback-chain.json');
  files.delete('vendor-model-fallback/index.js');
  files.delete('vendor-model-fallback/shared-model-core.mjs');
  files.delete('vendor-model-fallback/shared-snapshot.json');
  files.delete('m0.5/project-control/tests/ws767-stage-telemetry.test.mjs');
  files.delete('m0.5/project-control/tests/ws759-p1-hardening.test.mjs');
  files.delete('LICENSE');
  files.delete('NOTICE');
  files.delete('docs/WS851-EVIDENCE.md');
  files.delete('m0.5/project-control/tests/ws851-open-license.test.mjs');
  // WS959: 185 file baseline afea4ce (reports/docs/log noi bo) da loai khoi
  // cay hien tai de don repo; manifest lich su van khoa dung cay afea4ce.
  for (const rel of 'docs/CAI-M0.5-24X7-AUTONOMY-SPEC.md docs/CAI-M0.5-24X7-USER-SPACE-MODE-RESPONSE.md docs/CAI-M0.5-AUTONOMOUS-PLAN.md docs/CAI-M0.5-AUTONOMOUS-SAFETY-VERIFICATION-V2.md docs/CAI-M0.5-AUTONOMOUS-SAFETY-VERIFICATION.md docs/CAI-M0.5-BLK-001-REVIEW.md docs/CAI-M0.5-BLK-002-GOV-001-REVIEW.md docs/CAI-M0.5-BLK-004-REVIEW.md docs/CAI-M0.5-BLOCKER-RECONCILIATION.md docs/CAI-M0.5-BLOCKER-REVIEW-EVIDENCE-NO-UNBLOCK.md docs/CAI-M0.5-Batch02-Update-2026-12-03.md docs/CAI-M0.5-Batch03-Update-2026-12-03.md docs/CAI-M0.5-Batch04-Update-2026-12-03.md docs/CAI-M0.5-Batch05-Update-2026-12-03.md docs/CAI-M0.5-Batch07-Update-2026-12-03.md docs/CAI-M0.5-DEFAULT-INTAKE-ASSIGNMENT-POLICY.md docs/CAI-M0.5-DESIGN-REVIEW-GAPS-AND-PLAN.md docs/CAI-M0.5-F01-K06-L02-M05-DEEP-CLASSIFICATION-BASIS.md docs/CAI-M0.5-F01-K06-L02-M05-REVIEW.md docs/CAI-M0.5-FOUR-GROUP-REVIEW-ROADMAP.md docs/CAI-M0.5-FULL-PROJECT-REVIEW.md docs/CAI-M0.5-GOV-001-ARTIFACT-VERIFICATION.md docs/CAI-M0.5-GOVERNANCE-RECLASSIFICATION-REQUIREMENTS.md docs/CAI-M0.5-HANDOVER-BRIEF.md docs/CAI-M0.5-LISTREADY-SCAN.md docs/CAI-M0.5-OFFICIAL-IMPLEMENTATION-DESIGN.md docs/CAI-M0.5-P1-KEEPALIVE-P2-CAPABILITY-RUN.md docs/CAI-M0.5-P1-P2-AUTONOMY-CAPABILITY-VERIFICATION.md docs/CAI-M0.5-REDBOX-AUTH-HARDENING.md docs/CAI-M0.5-REDBOX-FAILCLOSED-REVIEW.md docs/CAI-M0.5-REDBOX-FILEBRIDGE-VERIFICATION.md docs/CAI-M0.5-REDBOX-OPENCODE-V243-CONNECTIVITY.md docs/CAI-M0.5-REDBOX-OPTIMIZATION-SCOPE.md docs/CAI-M0.5-REDBOX-SSH-8022-PREFLIGHT-BLOCKED.md docs/CAI-M0.5-REDBOX-TERMUX-INSTALL-BLOCKED.md docs/CAI-M0.5-REDBOX-TERMUX-INSTALL-PROGRESS.md docs/CAI-M0.5-REDBOX-TERMUX-SSH-ARCHITECTURE.md docs/CAI-M0.5-SAFE-OPERATING-STATE.md docs/CAI-M0.5-SESSION-2026-12-03-B02-AUDIT.md docs/CAI-M0.5-SINGLE-WRITER-ADMIN-LOCKING.md docs/CAI-M0.5-TASKCLASS-F01-K06-L02-M05-CHECK.md docs/CAI-M0.5-THREE-GATES-VERIFICATION.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-FINAL.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V10.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V11.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V12.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V13.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V14.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V15.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V16.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V17.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V18.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V19.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V2.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V20.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V21.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V22.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V23.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V24.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V25.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V26.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V27.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V28.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V29.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V3.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V30.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V31.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V32.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V33.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V34.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V35.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V36.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V37.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V38.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V39.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V4.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V40.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V41.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V42.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V43.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V44.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V45.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V46.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V47.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V48.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V49.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V5.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V50.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V51.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V52.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V53.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V54.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V55.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V56.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V57.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V58.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V59.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V6.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V7.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V8.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT-V9.md docs/CAI-M0.5-ULTRA-COMPACT-REPORT.md docs/CAI_M0.5_FINAL_CLEANUP.md docs/CAI_M0.5_TVBOX_RESTRICTION.md m0.5/r76-distributed/evidence/r72-regression.log m0.5/r76-distributed/evidence/r75-preservation.log m0.5/r76-distributed/evidence/r76-hardening.log reports/CAI-WORK-524-REPORT.md reports/CAI-WORK-525-REPORT.md reports/CAI-WORK-526-REPORT.md reports/CAI-WORK-527-REPORT.md reports/CAI-WORK-529-REPORT.md reports/CAI-WORK-530-REPORT.md reports/CAI-WORK-531-REPORT.md reports/CAI-WORK-532-REPORT.md reports/CAI-WORK-533-EXECUTION-PLAN.md reports/CAI-WORK-534-OWNER-APPROVAL-PACKAGE.md reports/CAI-WORK-535-OWNER-APPROVAL-RECORD.md reports/CAI-WORK-536-OWNER-DECISION-CONSOLIDATION.md reports/CAI-WORK-537-OWNER-DECISION-CLARIFICATION.md reports/CAI-WORK-538-ASSISTANT-RECOMMENDATION-RECORD.md reports/CAI-WORK-539-REPORT.md reports/CAI-WORK-540-REPORT.md reports/CAI-WORK-541-OWNER-DECISION-AND-GRANT-PACKAGE.md reports/CAI-WORK-542-REPORT.md reports/CAI-WORK-543-POST-IMPLEMENTATION-VALIDATION.md reports/CAI-WORK-544-OWNER-AMENDMENT-DESIGN-APPROVAL-PACKAGE.md reports/CAI-WORK-545-OWNER-DECISION-GRANT-RECORD.md reports/CAI-WORK-545-WS44-IMPLEMENTATION-REPORT.md reports/CAI-WORK-546-BACKLOG-EVIDENCE-REPORT.md reports/CAI-WORK-547-SUPERVISOR-PLAN-REPORT.md reports/CAI-WORK-548-POST-WS47-VALIDATION-REPORT.md reports/CAI-WORK-549-EVIDENCE-RETENTION-REPORT.md reports/CAI-WORK-550-POST-WS49-ARCHITECTURE-CONSOLIDATION.md reports/CAI-WORK-551-REGISTER-CONSOLIDATION-REPORT.md reports/CAI-WORK-552-ISOLATED-DOWNGRADE-VERIFICATION.md reports/CAI-WORK-553-HANDLER-PARAMETER-HARDENING-REPORT.md reports/CAI-WORK-554-SNAPSHOT-CONTINUITY-REPORT.md reports/CAI-WORK-555-EVIDENCE-RETENTION-POLICY-REPORT.md reports/CAI-WORK-556-SNAPSHOT-MIGRATION-REPORT.md reports/CAI-WORK-557-CLAIMED-QUARANTINE-REPORT.md reports/CAI-WORK-558-ROLLBACK-PROOF-REPORT.md reports/CAI-WORK-559-PARAM-CONTINUITY-REPORT.md reports/CAI-WORK-560-OPERATIONAL-RETENTION-PREFLIGHT.md reports/CAI-WORK-561-ARCHITECTURE-CONSOLIDATION-REPORT.md reports/CAI-WORK-562-RELEASE-READINESS-REPORT.md reports/CAI-WORK-563-FINAL-IMPLEMENTATION-ROADMAP.md reports/CAI-WORK-564-GOVERNANCE-CLOSURE-REPORT.md reports/CAI-WORK-564-MVP-BASELINE-MANIFEST.md reports/CAI-WORK-565-CORE-MVP-ACCEPTANCE-REPORT.md reports/CAI-WORK-566-OPENCODE-INTEGRATION-REPORT.md reports/CAI-WORK-567-SANDBOX-SYSTEM-BINDS-REPORT.md reports/CAI-WORK-568-OPENCODE-CLI-PREFLIGHT-REPORT.md reports/CAI-WORK-569-SPAWN-ENV-HARDENING-REPORT.md reports/CAI-WORK-570-MODEL-ADAPTER-OFFLINE-ACCEPTANCE.md reports/CAI-WORK-571-LOCAL-MVP-E2E-ACCEPTANCE.md reports/CAI-WORK-572-MVP-HANDOFF-REPORT.md reports/CAI-WORK-573-LOCAL-TASK-INTAKE-REPORT.md reports/CAI-WORK-574-ISOLATED-SUBMISSION-REPORT.md reports/CAI-WORK-575-ISOLATED-BOARD-VIEW-REPORT.md reports/CAI-WORK-576-READINESS-CHECK-REPORT.md reports/CAI-WORK-577-ISOLATED-TASK-EXPORT-REPORT.md reports/CAI-WORK-578-ISOLATED-TASK-IMPORT-REPORT.md reports/CAI-WORK-579-ISOLATED-MVP-ROUNDTRIP-E2E-REPORT.md reports/CAI-WORK-580-MVP-WORKFLOW-USABILITY-REPORT.md reports/CAI-WORK-581-MVP-RELEASE-READINESS-REPORT.md reports/CAI-WORK-582-INTEGRATED-TEST-PORTABILITY-REPORT.md reports/CAI-WORK-583-OFFLINE-HANDOFF-PACKAGE-AUDIT-REPORT.md reports/CAI-WORK-584-NEW-USER-MVP-ACCEPTANCE-REPORT.md reports/CAI-WORK-585-OFFLINE-MVP-PACKAGER-REPORT.md reports/CAI-WORK-586-MVP-PORTABILITY-REPORT.md reports/CAI-WORK-587-MVP-COMPATIBILITY-CLOSURE-REPORT.md reports/CAI-WORK-588-OFFLINE-MVP-FINALIZATION-REPORT.md reports/CAI-WORK-589-ORCHESTRATION-INTEGRATION-REPORT.md reports/CAI-WORK-590-GUARDED-RUNTIME-REHEARSAL-REPORT.md reports/CAI-WORK-591-APPROVALBROKER-INTEGRATION-READINESS-REPORT.md reports/CAI-WORK-592-BROKER-WIRED-DISPATCH-REHEARSAL-REPORT.md reports/CAI-WORK-593-OWNER-DECISION-ACTIVATION-READINESS.md reports/CAI-WORK-594-OFFLINE-RECOVERY-NODE-COMPAT-REPORT.md reports/CAI-WORK-595-FULL-NODE18-TEST-COMPAT-REPORT.md reports/CAI-WORK-596-GATEWAY-CWD-PREFIX-PORTABILITY-REPORT.md reports/CAI-WORK-597-CONSOLIDATED-OWNER-DECISION-PACKAGE.md reports/CAI-WORK-598-OFFLINE-MVP-FINAL-HANDOFF.md reports/CAI-WORK-599-OWNER-REVIEW-INITIAL-GIT-PACKAGE.md reports/CAI-WORK-600-OWNER-INITIAL-COMMIT-DECISION-REPORT.md'.split(' ')) files.add(rel);
  files.delete('docs/WS959-EVIDENCE.md');
  return [...files].sort();
}

test('WS601 baseline afea4ce is the root commit with exactly the approved 567-file tree; locked WS603 commit is HEAD ancestor', () => {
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
  assert.equal(treeList.length, 567, 'baseline commit must contain exactly 567 files');
  assert.deepEqual(treeList, expectedHeadTree());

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
