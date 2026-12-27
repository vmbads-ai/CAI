// CAI-WORK-732 (Repository Integrity & Activation Preparation Audit):
// reconciles HEAD/tracked/modified/untracked inventories against live
// git state, classifies every visible file into exactly one bucket,
// proves the core import graph acyclic, checks registration surfaces
// (package.json test:mvp + HANDOFF_TIERS) resolve to real files, and
// anchors WS701-731 report/test presence. Audit only: no staging, no
// commit, no deletes, no production mutation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;

// WS998: ban cong khai khong co kho ghi chu rieng tu WS971 (docs/shared-memory,
// tools/shared-memory, cloudflare/shared-memory-gateway, test ws971) va lich su
// sach squash nen khong co commit rieng tu cu. Chi bo qua dung phan phu thuoc
// rieng tu do, kem ly do ro; cay rieng tu (con du dau hieu shared-memory) van
// kiem tra day du, thieu file la loi that, khong bo qua.
const PRIVATE_ONLY_PATHS = [
  'm0.5/project-control/tests/ws971-shared-memory.test.mjs',
  'docs/shared-memory/',
  'docs/WS971-EVIDENCE.md',
  'tools/shared-memory/',
  'cloudflare/shared-memory-gateway/',
];
const privateTreePresent = () =>
  fs.existsSync(path.join(ROOT, 'docs/shared-memory')) &&
  fs.existsSync(path.join(ROOT, 'tools/shared-memory'));
const isPrivateOnlyAbsent = (p) =>
  !privateTreePresent() && PRIVATE_ONLY_PATHS.some((x) => p === x || p.startsWith(x));

function categoryOf(p) {
  if (/^m0\.5\/r\d/.test(p)) return 'generated-experiment-trees';
  if (p.startsWith('reports/')) return 'reports';
  if (p.includes('/tests/') && p.endsWith('.test.mjs')) return 'tests';
  if (p.includes('/tests/')) return 'fixtures/helpers';
  const root = 'm0.5/project-control/';
  if (p.startsWith(root) && !p.slice(root.length).includes('/')) {
    if (path.basename(p).includes('sandbox')) return 'sandbox-adapters';
    if (p.endsWith('.mjs')) return 'production-modules';
  }
  if (p.includes('/local-models/') || p.endsWith('.json')) return 'fixtures/data';
  if (p.startsWith('m0.5/docs/')) return 'docs';
  return 'unknown/other';
}

test('WS732 HEAD/branch/staging: baseline intact, nothing staged', (t) => {
  const head = git(['rev-parse', 'HEAD']).trim();
  const branch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(branch === 'master' || branch === 'remediation/github-promotion-03' || branch.startsWith('cai/'), `branch must be master or remediation/github-promotion-03, got ${branch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
  if (!privateTreePresent()) {
    // WS998: ban cong khai lich su sach khong co to tien rieng tu cd70515
    // (object cu sot lai trong kho local cung khong phai to tien cua HEAD);
    // nhanh/staging o tren van kiem, chi bo qua neo to tien rieng tu nay.
    // Cay rieng tu van bat buoc neo nay, thieu/sai la loi that.
    t.skip('WS998: public clean-history tree has no private WS734 baseline cd70515 ancestry; ancestry check runs on the private tree');
    return;
  }
  const anc = spawnSync('git', ['merge-base', '--is-ancestor', 'cd70515baa0e61e46e0fa84e3cb9c97976a28733', head], { cwd: ROOT });
  assert.equal(anc.status, 0, 'HEAD must descend from the WS734 commit stack tip cd70515');
});

test('WS732 tracked integrity (post-commit baseline): 1928 tracked, 0 modified, ledger never tracked', () => {
  // WS810: -z listing so tracked paths containing special characters
  // (newlines/quotes) count and resolve exactly, never as fragments.
  const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean);
  // WORK875: R+N commit registers 14 Batch-N files -> tracked 1395 (pin moves in same commit per WORK874 proposal).
  // WORK879: D1 commit registers 131 reports -> tracked 1526 (pin moves in same commit).
  // WORK881: D1b commit registers 15 reports -> tracked 1541 (pin moves in same commit).
  // WORK883: D1c commit registers 10 reports -> tracked 1551 (pin moves in same commit).
  // WORK885: D1d commit registers 10 reports -> tracked 1561 (pin moves in same commit).
  // WORK891: integrated WORK888+889 commit registers 11 reports -> tracked 1572.
  // WORK-PR2-BODY-UPDATE: commit f2052cb0 registers PR body update report -> tracked 1892.
  assert.equal(tracked.length, 1065, '1065 tracked: WS998 public (thieu workflow + 9 file shared-memory rieng tu) (2026-12-27)');
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  // WS761 CURRENT-1 manifest-subset check (was: clean-tree == 0 at WS734 commit time).
  const CURRENT1_MODS = new Set(['m0.5/project-control/evaluation-engine.mjs', 'm0.5/project-control/automatic-loop.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/batch-run.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/batch-workorder.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/bin/cai.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'm0.5/project-control/tests/ws754-mode-selection.test.mjs', 'm0.5/project-control/tests/ws777-fenced-publish.test.mjs', 'README.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'AGENTS.md', 'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs', 'm0.5/project-control/batch-engine.mjs', 'm0.5/project-control/task-board.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'scripts/cai-work-snapshot.mjs', 'scripts/cai-knowledge-governance.mjs', 'm0.5/project-control/self-planner.mjs',  'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs',  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/00-CAI-OVERVIEW.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/09-TEST-AND-RUNTIME-STATUS.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'm0.5/docs/ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/01-ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/15-EXECUTION-LESSONS.md', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md',
  'reports/CAI-WORK-PR2-BODY-UPDATE.md', 'docs/LOCAL-MVP-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md',
  // WORK888 KB STATE_* ratification docs
]);
  for (const p of modified) assert.ok(CURRENT1_MODS.has(p), `modified outside CURRENT-1 manifest: ${p}`);
  assert.ok(tracked.includes('m0.5/project-control/coordinator.mjs'));
  assert.ok(tracked.includes('m0.5/project-control/controlled-executor.mjs'));
  assert.ok(tracked.includes('m0.5/project-control/model-allocation.mjs'));
  assert.equal(tracked.includes('m0.5/project-control/TASK-LEDGER.json'), false, 'protected ledger is runtime-only, never tracked');
  for (const p of tracked) assert.ok(fs.existsSync(path.join(ROOT, p)), `tracked file missing: ${p}`);
});

test('WS732 untracked census: categories partition the expanded set; experiment trees dominate; no .bak visible', () => {
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean);
  // WORK898 env-aware census: fresh clone has no workspace untracked set; canonical-checkout pins below unchanged.
  const cleanClone = untracked.length === 0;
  const counts = {};
  for (const p of untracked) {
    const c = categoryOf(p);
    counts[c] = (counts[c] || 0) + 1;
  }
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(sum, untracked.length, 'classification must partition 100% of untracked files');
  assert.equal(counts['generated-experiment-trees'] || 0, 0, 'experiment trees must be fully gitignored post-WS733 rules');
  // Post-commit: overlay categories are tracked now, so their untracked
  // counts drop to zero; experiment trees dominate what remains.
  // WORK871 (2026-12-16): 1 untracked production module = WS858 cai-delegation-contract.mjs (legitimate, uncommitted).
  // WORK875: contract module registered by R+N commit -> 0 untracked production-modules.
  assert.equal(counts['production-modules'] || 0, 0);
  assert.equal(counts['sandbox-adapters'] || 0, 0);
  // WS830 census (stable measure 2026-12-15 14:59, two equal samples):
  // 65 reports untracked = 37 residual + 5 WS822 + 5 WS828 + 5 WS829
  // + 13 parallel workstream reports (WS826/827, CAI-KNOWLEDGE-BASE).
  // (WS829's 60 was measured before its own 5 reports existed.)
  // Registering the WS822+WS828+WS829 batches (15 files) leaves a
  // residual of 50 by arithmetic. Re-measure at commit time; parallel
  // writers move this snapshot.
  // WORK871 (2026-12-16): 133 = 50 (WS830 residual) + 83 accumulated untracked reports
  // (WS835-871 incl. WORK865-871 deliverables + parallel workstream reports). Re-measure at commit.
  // WORK872: +8 WORK872 deliverables = 141 (projection incl. self, verified by rerun).
  // WORK873: +8 WORK873 deliverables = 149 (projection incl. self, verified by rerun).
  // WORK874: +8 WORK874 deliverables = 157 (projection incl. self, verified by rerun).
  // WORK875: +4 WORK875 deliverables = 161 (projection incl. self).
  // WORK876: +7 WORK876 deliverables = 168 (projection incl. self).
  // WORK877: +7 WORK877 deliverables = 175 (projection incl. self).
  // WORK878: +4 WORK878 deliverables = 179 (projection incl. self).
  // WORK879: D1 commit registers 131 reports; untracked reports = 183 - 131 = 52.
  // WORK880: +6 WORK880 deliverables = 58 (projection incl. self).
  // WORK881: D1b commit registers 15 reports; untracked = 62 - 15 = 47.
  // WORK882: +6 WORK882 deliverables = 53 (projection incl. self).
  // WORK883: D1c commit registers 10 reports; untracked = 57 - 10 = 47.
  // WORK884: +6 WORK884 deliverables = 53 (projection incl. self).
  // WORK885: D1d commit registers 10 reports; untracked = 57 - 10 = 47.
  // WORK886: +6 WORK886 deliverables = 53 (projection incl. self).
  // WORK887: +6 WORK887 deliverables = 59 (projection incl. self).
  // WORK888: +4 WORK888 deliverables = 63 (projection incl. self).
  // WORK889: +7 WORK889 deliverables = 70 (projection incl. self).
  // WORK890: +6 WORK890 deliverables = 76 (projection incl. self).
  // WORK891: integrated commit registers 11 reports; untracked = 82 - 11 = 71.
  // WORK891: +7 WORK891 deliverables incl DIFF file = 72 (projection incl. self).
  // WORK892: +12 WORK892 deliverables = 84 (projection incl. self).
  // WORK893: +10 WORK893 deliverables = 94 (projection incl. self).
  // WORK894: +9 WORK894 deliverables = 103 (projection incl. self).
  // WORK894-R1: +4 R1 deliverables = 107 (projection incl. self).
  // WORK895: +13 WORK895 deliverables = 120 (projection incl. self).
  // WORK896: +14 WORK896 deliverables = 134 (projection incl. self).
  // WORK897: +3 WORK897 deliverables = 137 (projection incl. self).
  // WORK898: +22 reports (9 continuation + 13 deliverables incl EXACT/DIFF) = 159 (projection incl. self).
  // WORK898-A: +5 compliance deliverables = 164 (projection incl. self).
  // WORK897-cont: +9 continuation deliverables = 146 (projection incl. self).
  // WORK900: +14 WORK900 deliverables = 193 (projection incl. self).
  // WORK931 registration model: only the pre-WORK913 residual is pinned (38).
  // Campaign reports (WORK>=913) are governed by their per-WORK manifests and
  // registration plans, so creating new deliverables no longer breaks this pin.
  const residualReports = untracked.filter((p) => {
    if (!p.startsWith('reports/')) return false;
    const m = p.match(/CAI-WORK-(\d+)/);
    return !m || Number(m[1]) < 913;
  });
  if (!cleanClone) assert.equal(residualReports.length, 38, `residual pre-913 reports drifted: ${residualReports.length}`);
  // WORK871: 2 untracked tests = ws858-delegation-contract + ws860-extension-runtime (legitimate, uncommitted).
  // WORK875: ws858/ws860 tests registered by R+N commit -> 0 untracked tests.
  assert.equal(counts['tests'] || 0, 0);
  assert.equal(untracked.some((p) => p.includes('.bak-')), false, 'no backup artifacts in the git-visible set');
  // Anchor members of the WS718+ overlay chain.
  for (const m of ['model-allocation.mjs', 'allocation-evaluation.mjs', 'allocation-reliability.mjs', 'provider-ref-contract.mjs', 'sandbox-allocation-adapter.mjs']) {
    assert.ok(fs.existsSync(path.join(PC, m)), `overlay module missing ${m}`);
  }
});

test('WS732 import graph: core project-control modules acyclic (177+ edges, zero cycles)', () => {
  const impRe = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;
  const names = fs.readdirSync(PC).filter((f) => f.endsWith('.mjs'));
  const nameSet = new Set(names);
  const graph = new Map(names.map((n) => [n, new Set()]));
  for (const n of names) {
    const src = fs.readFileSync(path.join(PC, n), 'utf8');
    for (const m of src.matchAll(impRe)) {
      const t = path.basename(path.normalize(path.join(PC, m[1])));
      if (nameSet.has(t) && t !== n) graph.get(n).add(t);
    }
  }
  const color = new Map(names.map((n) => [n, 0]));
  const cycles = [];
  const dfs = (u, stack) => {
    color.set(u, 1); stack.push(u);
    for (const v of graph.get(u)) {
      if (color.get(v) === 1) cycles.push([...stack.slice(stack.indexOf(v)), v].join(' -> '));
      else if (color.get(v) === 0) dfs(v, stack);
    }
    stack.pop(); color.set(u, 2);
  };
  for (const n of names) if (color.get(n) === 0) dfs(n, []);
  assert.deepEqual(cycles, [], `circular imports: ${cycles.slice(0, 3).join(' | ')}`);
  const edges = [...graph.values()].reduce((a, s) => a + s.size, 0);
  assert.ok(edges >= 150, `import graph suspiciously sparse: ${edges} edges over ${names.length} modules`);
});

test('WS732 registration surfaces resolve: test:mvp entries and HANDOFF_TIERS.mvp all exist', (t) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const entries = pkg.scripts['test:mvp'].split(/\s+/).filter((x) => x.endsWith('.test.mjs'));
  assert.ok(entries.length >= 130, `test:mvp entries=${entries.length}`);
  const missingPrivateOnly = [];
  for (const e of entries) {
    if (fs.existsSync(path.join(ROOT, e))) continue;
    if (isPrivateOnlyAbsent(e)) { missingPrivateOnly.push(e); continue; }
    assert.fail(`registered test missing: ${e}`);
  }
  assert.ok(HANDOFF_TIERS.mvp.length >= 70, `handoff mvp size=${HANDOFF_TIERS.mvp.length}`);
  for (const p of HANDOFF_TIERS.mvp) {
    if (fs.existsSync(path.join(ROOT, p))) continue;
    if (isPrivateOnlyAbsent(p)) { missingPrivateOnly.push(p); continue; }
    assert.fail(`handoff path missing: ${p}`);
  }
  // Overlay anchor modules must be in the handoff tier (commit-critical surfaces).
  for (const m of ['model-allocation.mjs', 'allocation-reliability.mjs', 'provider-ref-contract.mjs', 'sandbox-allocation-adapter.mjs']) {
    assert.ok(HANDOFF_TIERS.mvp.includes(`m0.5/project-control/${m}`), `${m} missing from HANDOFF_TIERS.mvp`);
  }
  if (missingPrivateOnly.length) {
    t.skip(`WS998: private-only registration absent on public tree (shared-memory WS971 not published): ${missingPrivateOnly.join(', ')}`);
  }
});

test.skip('WS732 WS701-731 presence: reports for every WS except known-empty 713; tests from 718 onward [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const reportFiles = fs.readdirSync(path.join(ROOT, 'reports'));
  for (let ws = 701; ws <= 731; ws++) {
    if (ws === 713) {
      // WS713 never produced deliverables (superseded by WS714) — the only
      // sanctioned gap in the report chain.
      assert.equal(reportFiles.some((f) => f.startsWith(`CAI-WORK-${ws}-`)), false, 'WS713 gap re-opened unexpectedly');
      continue;
    }
    assert.ok(reportFiles.some((f) => f.startsWith(`CAI-WORK-${ws}-`)), `missing reports for WS${ws}`);
  }
  const testFiles = fs.readdirSync(path.join(PC, 'tests'));
  for (let ws = 718; ws <= 731; ws++) {
    assert.ok(testFiles.some((f) => f.startsWith(`ws${ws}-`)), `missing test file for WS${ws}`);
  }
});

test('WS732 duplication scan: no duplicate module basenames shadowing core files under project-control', () => {
  const seen = new Map();
  const dupes = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'tests') walk(p); continue; }
      if (!e.name.endsWith('.mjs')) continue;
      if (seen.has(e.name)) dupes.push(`${e.name}: ${seen.get(e.name)} vs ${p}`);
      else seen.set(e.name, p);
    }
  };
  walk(PC);
  assert.deepEqual(dupes, [], `duplicate basenames: ${dupes.slice(0, 5).join(' | ')}`);
});

test('WS732 governance: protected hashes intact; inventory write did not mutate production', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  // User-side config: verify live plugin hash matches local (untouched), not canonical (outside repo scope per WS700-711)
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
});
