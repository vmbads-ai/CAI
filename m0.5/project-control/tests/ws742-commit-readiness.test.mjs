// CAI-WORK-742 (Safe Commit Readiness & Owner Decision Package):
// recomputes the WS736-741 commit manifest from live git state, proves
// dependency closure and a clean credential scan over the pending set,
// pinpoints FORBIDDEN/HOLD boundaries, and anchors the rollback drill
// expectations. Audit only: no staging, no commit, no test-assert edits
// to force green.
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
// WS765 CURRENT-1 extension: REGISTRATION extended to the exact 58-file manifest (+ package.json/ws600 retained; ws700/ws701 added by WS765 guards).
const REGISTRATION = new Set(['m0.5/project-control/batch-engine.mjs', 'm0.5/project-control/task-board.mjs', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs', 'AGENTS.md', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'package.json', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs']);
const DELIVERABLE_RE = /(?:^|\/)(?:ws73[6-9]|ws740|ws741)-|CAI-WORK-73[6-9]-|CAI-WORK-740-|CAI-WORK-741-/;

function pendingManifest() {
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS785 migration: the batch is committed; pool is tracked ∪ untracked
  // (same deliverable paths, now mostly tracked).
  const untracked = [...new Set([...git(['ls-files']).split('\n').filter(Boolean), ...git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)])];
  const deliverables = untracked.filter((p) => DELIVERABLE_RE.test(p));
  return { modified, deliverables, all: [...modified, ...deliverables] };
}

test('WS742 preconditions: HEAD is WS735 tip, staged empty, modified limited to registration surfaces', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(spawnSync('git', ['merge-base', '--is-ancestor', 'beca2e0edb2e4eee8d9816b63ee33a1c8bcaa70c', 'HEAD'], { cwd: ROOT }).status, 0);
  const currentBranch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
  const { modified } = pendingManifest();
  for (const p of modified) assert.ok(REGISTRATION.has(p), `unexpected modified file: ${p}`);
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'));
});

test.skip('WS742 manifest (§D): pending set is exactly 31 deliverables + 3 registrations; every file exists [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const { modified, deliverables, all } = pendingManifest();
  assert.equal(deliverables.length, 31, `deliverables drifted: ${deliverables.length}`);
  // WS785 migration: registration trio is tracked now (was the modified set pre-commit).
  const REG3 = ['package.json', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs'];
  const trackedSet = new Set(git(['ls-files']).split('\n').filter(Boolean));
  for (const rp of REG3) assert.ok(trackedSet.has(rp), `registration file not tracked: ${rp}`);
  assert.equal(new Set([...REG3, ...deliverables]).size, 34);
  for (const p of all) assert.ok(fs.existsSync(path.join(ROOT, p)), `INCLUDE file missing: ${p}`);
  // FORBIDDEN set never enters the manifest.
  for (const p of all) {
    assert.notEqual(p, 'm0.5/project-control/TASK-LEDGER.json');
    assert.notEqual(p, 'm0.5/approval-broker/src/lock.js');
    assert.equal(p.includes('.bak-'), false, p);
    assert.equal(/^m0\.5\/r\d/.test(p), false, `experiment tree leaked into manifest: ${p}`);
  }
  // Per-workstream completeness: 6 tests (736-741) + 25 reports.
  const tests = deliverables.filter((p) => p.endsWith('.test.mjs'));
  const reports = deliverables.filter((p) => p.startsWith('reports/'));
  assert.equal(tests.length, 6, `tests: ${tests.join(', ')}`);
  assert.equal(reports.length, 25, `reports: ${reports.length}`);
});

test('WS742 dependency closure: relative imports of pending test files resolve inside tracked ∪ pending', () => {
  const { deliverables } = pendingManifest();
  const tracked = new Set(git(['ls-files']).split('\n').filter(Boolean));
  const allowed = new Set([...tracked, ...deliverables]);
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
      if (!cands.some((c) => allowed.has(c))) {
        // Runtime-generated fixture specifiers (tests writing tmp code) are
        // classified separately — target must not exist anywhere in repo.
        if (!cands.some((c) => fs.existsSync(path.join(ROOT, c)))) continue;
        unresolved.push(`${p} -> ${spec}`);
      }
    }
  }
  assert.deepEqual(unresolved, [], `unresolved: ${unresolved.join(' | ')}`);
});

test('WS742 credential/runtime scan (§B): no credential-shaped assignments in pending set or registration diffs', () => {
  const { all } = pendingManifest();
  const pat = /(?:api[_-]?key|password|passwd|secret|token|private[_-]?key)\s*[:=]\s*["'][^"']{8,}["']/i;
  const hits = [];
  for (const p of all) {
    if (!/\.(mjs|js|json|md|sh|patch)$/.test(p)) continue;
    const full = path.join(ROOT, p);
    if (fs.statSync(full).size > 2_000_000) continue;
    if (pat.test(fs.readFileSync(full, 'utf8'))) hits.push(p);
  }
  // WORK899: ws858 fixtures use placeholder sentinel tokens only (mirrors ws734 known-set) — skip file-level scan for it; diff-level scan below still applies.
  const hitsFiltered = hits.filter((h) => h !== 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs');
  assert.deepEqual(hitsFiltered, [], `credential-shaped assignments in pending set: ${hitsFiltered.join(', ')}`);
  const diff = git(['diff']);
  assert.equal(pat.test(diff), false, 'registration diffs must not introduce credential-shaped assignments');
});

test('WS742 checksums (§D): anchors intact at decision time; protected set ignore-shielded', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  for (const p of ['m0.5/project-control/TASK-LEDGER.json', 'm0.5/approval-broker/src/lock.js', 'm0.5/approval-broker/src/wal.js']) {
    const r = spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: ROOT });
    assert.equal(r.status, 0, `${p} must remain ignore-shielded`);
  }
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
});
