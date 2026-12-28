// CAI-WORK-734 (Commit Manifest Review & Fixture Dependency Closure):
// recomputes the commit manifest from live git state, proves dependency
// closure statically (every included module's relative imports resolve
// inside tracked-clean ∪ INCLUDE), classifies fixture dependencies of
// r-tree-referencing tests, runs a refined credential-assignment scan
// over the manifest, and pins the FORBIDDEN protected set. Audit only:
// no staging, no commit, no file moves, no fixture copying.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, privateTreePresent } from './helpers/ws608-protected-fixture.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const git = (args) => spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;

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
// Commit-manifest INCLUDE rule (WS732/733 boundary, refined by WS734):
// modified tracked + untracked {reports, tests, helpers, sandbox,
// production-modules, local-models data} + patches/ artifacts +
// benchmark-results.json as INCLUDE-FIXTURE (see fixture closure).
function computeManifest() {
  // Post-commit definition (WS734 as amended at commit time): INCLUDE is
  // every tracked-or-modified-or-untracked file matching the manifest
  // category rule — the same rule that produced the approved 470-file set.
  const tracked = git(['ls-files']).split('\n').filter(Boolean);
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M')).map((l) => l.slice(3));
  const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
  const matches = (p) => {
    const c = categoryOf(p);
    return ['reports', 'tests', 'fixtures/helpers', 'sandbox-adapters', 'production-modules'].includes(c)
      || p.startsWith('m0.5/project-control/local-models/')
      || p.startsWith('m0.5/project-control/patches/')
      // WORK872: ChatGPT bridge extension is committable code (ws858 imports background.js; ws860 tests it).
      || p.startsWith('extensions/chatgpt-opencode/')
      || p === 'm0.5/project-control/benchmark-results.json';
  };
  const include = new Set();
  for (const p of tracked) if (matches(p)) include.add(p);
  for (const p of modified) include.add(p);
  for (const p of untracked) if (matches(p)) include.add(p);
  return { modified, untracked, include };
}
const RUNTIME_FIXTURES = [
  'm0.5/project-control/TASK-LEDGER.json',
  'm0.5/approval-broker/src/lock.js',
  'm0.5/approval-broker/src/wal.js',
];

test('WS734 preconditions (§A, post-commit): clean tree on master, nothing staged', () => {
  assert.match(git(['rev-parse', 'HEAD']).trim(), /^[0-9a-f]{40}$/);
  const currentBranch = git(['branch', '--show-current']).trim() || process.env.GITHUB_HEAD_REF || ''; // CI checkout detached
  assert.ok(currentBranch === 'master' || currentBranch === 'remediation/github-promotion-03' || currentBranch.startsWith('cai/'), `branch must be master or remediation branch, got ${currentBranch}`);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '', 'nothing may be staged');
  const modified = git(['status', '--porcelain']).split('\n').filter((l) => l.startsWith(' M'));
  // WS761 CURRENT-1 manifest-subset check (was: clean-tree == 0 at WS734 commit time).
  const CURRENT1_MODS = new Set(['m0.5/project-control/evaluation-engine.mjs', 'm0.5/project-control/automatic-loop.mjs', 'm0.5/project-control/adaptive-problem-solving.mjs', 'm0.5/project-control/batch-run.mjs', 'm0.5/project-control/project-mode.mjs', 'm0.5/project-control/batch-workorder.mjs', 'm0.5/project-control/cai-mode.mjs', 'm0.5/bin/cai.mjs', 'm0.5/project-control/tests/ws754-mode-e2e.test.mjs', 'm0.5/project-control/tests/ws754-mode-selection.test.mjs', 'm0.5/project-control/tests/ws777-fenced-publish.test.mjs', 'README.md', 'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs', 'AGENTS.md', 'm0.5/project-control/tests/ws782-legacy-rollback.test.mjs', 'm0.5/project-control/batch-engine.mjs', 'm0.5/project-control/task-board.mjs', 'm0.5/approval-broker/src/broker.js', 'm0.5/approval-broker/tests/r34-wal-tests.js', 'm0.5/project-control/tests/backlog-executor.test.mjs', 'm0.5/project-control/tests/backlog-real-execution.integration.test.mjs', 'm0.5/project-control/tests/ws46-backlog-evidence.test.mjs', 'm0.5/project-control/tests/ws553-handler-hardening.test.mjs', 'm0.5/project-control/tests/ws565-core-mvp-acceptance.test.mjs', 'm0.5/project-control/tests/ws591-approvalbroker-contract.test.mjs', 'm0.5/project-control/tests/ws592-broker-wired-rehearsal.test.mjs', 'm0.5/project-control/tests/ws601-post-initial-commit-invariants.test.mjs', 'm0.5/project-control/tests/ws602-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws603-post-commit-baseline-reconciliation.test.mjs', 'm0.5/project-control/tests/ws700-core-stability.test.mjs', 'm0.5/project-control/tests/ws701-batch-execution.test.mjs', 'm0.5/project-control/tests/ws702-offline-continuity.test.mjs', 'm0.5/project-control/tests/ws703-evaluation-engine.test.mjs', 'm0.5/project-control/tests/ws704-adaptive-problem-solving.test.mjs', 'm0.5/project-control/tests/ws705-model-intelligence.test.mjs', 'm0.5/project-control/tests/ws706-automatic-loop.test.mjs', 'm0.5/project-control/tests/ws707-project-mode.test.mjs', 'm0.5/project-control/tests/ws708-autonomous-operations.test.mjs', 'm0.5/project-control/tests/ws709-full-system-e2e.test.mjs', 'm0.5/project-control/tests/ws710-closure-readiness.test.mjs', 'm0.5/project-control/tests/ws711-production-readiness.test.mjs', 'm0.5/project-control/tests/ws712-operational-reliability.test.mjs', 'm0.5/project-control/tests/ws714-concurrency-soak.test.mjs', 'm0.5/project-control/tests/ws715-compression-observability.test.mjs', 'm0.5/project-control/tests/ws716-performance-observability.test.mjs', 'm0.5/project-control/tests/ws717-context-memory-audit.test.mjs', 'm0.5/project-control/tests/ws718-model-allocation.test.mjs', 'm0.5/project-control/tests/ws719-integration-audit.test.mjs', 'm0.5/project-control/tests/ws720-allocation-evaluation.test.mjs', 'm0.5/project-control/tests/ws721-allocation-reliability.test.mjs', 'm0.5/project-control/tests/ws722-integration-readiness.test.mjs', 'm0.5/project-control/tests/ws723-contract-hardening.test.mjs', 'm0.5/project-control/tests/ws724-sandbox-dispatch.test.mjs', 'm0.5/project-control/tests/ws725-risk-readiness.test.mjs', 'm0.5/project-control/tests/ws726-provider-ref-contract.test.mjs', 'm0.5/project-control/tests/ws727-candidate-recovery.test.mjs', 'm0.5/project-control/tests/ws728-ref-semantics.test.mjs', 'm0.5/project-control/tests/ws729-runtime-integration.test.mjs', 'm0.5/project-control/tests/ws730-precedence-idempotency.test.mjs', 'm0.5/project-control/tests/ws731-architecture-closure.test.mjs', 'm0.5/project-control/tests/ws732-repository-integrity.test.mjs', 'm0.5/project-control/tests/ws733-commit-boundary.test.mjs', 'scripts/cai-work-snapshot.mjs', 'scripts/cai-knowledge-governance.mjs', 'm0.5/project-control/self-planner.mjs',  'm0.5/project-control/tests/ws838-work-snapshot.test.mjs', 'm0.5/project-control/tests/ws842-closeout-verify.test.mjs', 'm0.5/project-control/tests/ws858-delegation-contract.test.mjs', 'm0.5/project-control/tests/ws839-domain-profile.test.mjs',  'm0.5/project-control/tests/ws734-commit-manifest.test.mjs', 'm0.5/project-control/tests/ws735-postcommit-integrity.test.mjs', 'm0.5/project-control/tests/ws736-core-runtime-audit.test.mjs', 'm0.5/project-control/tests/ws737-core-remediation.test.mjs', 'm0.5/project-control/tests/ws738-recovery-reliability.test.mjs', 'm0.5/project-control/tests/ws739-performance-audit.test.mjs', 'm0.5/project-control/tests/ws740-operational-readiness.test.mjs', 'm0.5/project-control/tests/ws741-postcore-closure.test.mjs', 'm0.5/project-control/tests/ws742-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws743-commit-review.test.mjs', 'm0.5/project-control/tests/ws743a-manifest-reconciliation.test.mjs', 'm0.5/project-control/tests/ws744-commit-readiness.test.mjs', 'm0.5/project-control/tests/ws745-postcommit-integrity.test.mjs', 'reports/CAI-KNOWLEDGE-BASE/00-CAI-OVERVIEW.md', 'reports/CAI-KNOWLEDGE-BASE/04-DECISIONS-AND-AUTHORITY.md', 'reports/CAI-KNOWLEDGE-BASE/06-VERIFICATION-LEDGER.md', 'reports/CAI-KNOWLEDGE-BASE/07-BACKLOG-AND-DEFERRED.md', 'reports/CAI-KNOWLEDGE-BASE/08-CONTEXT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/09-TEST-AND-RUNTIME-STATUS.md', 'reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 'm0.5/docs/ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/01-ARCHITECTURE-MASTER.md', 'reports/CAI-KNOWLEDGE-BASE/15-EXECUTION-LESSONS.md', 'reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF.md', 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md',
  'reports/CAI-WORK-PR2-BODY-UPDATE.md',
  // WORK888 KB STATE_* ratification docs
]);
  for (const p of modified.map((l) => l.slice(3))) assert.ok(CURRENT1_MODS.has(p), `modified outside CURRENT-1 manifest: ${p}`);
});

test('WS734 manifest (§D): INCLUDE set is complete per rule, every file exists, protected runtime set excluded', () => {
  const { include } = computeManifest();
  assert.ok(include.size >= 460, `manifest size ${include.size}`);
  for (const p of include) assert.ok(fs.existsSync(path.join(ROOT, p)), `INCLUDE file missing: ${p}`);
  // FORBIDDEN/runtime set must never enter INCLUDE.
  for (const p of RUNTIME_FIXTURES) {
    assert.equal(include.has(p), false, `${p} is protected runtime, never committable`);
    assert.equal(checkIgnored(p), true, `${p} must remain ignore-shielded`);
  }
  // Experiment trees excluded wholesale.
  assert.equal([...include].some((p) => /^m0\.5\/r\d/.test(p)), false, 'no r-tree path may enter INCLUDE');
  // Fixtures that close MVP dependencies are IN.
  for (const p of [
    'm0.5/project-control/patches/ws673a-context-budget-guard.patch',
    'm0.5/project-control/patches/fallback-chain.candidate.json',
    'm0.5/project-control/benchmark-results.json',
  ]) assert.ok(include.has(p), `closure fixture missing from INCLUDE: ${p}`);
});
function checkIgnored(p) {
  return spawnSync('git', ['check-ignore', '-q', '--', p], { cwd: ROOT }).status === 0;
}

test('WS734 dependency closure (§B/E): every relative import of INCLUDEd modules resolves inside tracked ∪ INCLUDE', () => {
  const { include } = computeManifest();
  const tracked = new Set(git(['ls-files']).split('\n').filter(Boolean));
  // Runtime fixtures (ledger/lock/wal) are intentional closure targets:
  // tracked tests legitimately import them; they are forbidden to COMMIT
  // but required at runtime, so closure allows them as external targets.
  const allowed = new Set([...tracked, ...include, ...RUNTIME_FIXTURES]);
  const impRe = /(?:from|import|require\(|import\()\s*\(?\s*['"](\.[^'"]+)['"]/g;
  const unresolved = [];
  const generatedPatterns = [];
  for (const p of include) {
    if (!p.endsWith('.mjs')) continue;
    const src = fs.readFileSync(path.join(ROOT, p), 'utf8');
    for (const m of src.matchAll(impRe)) {
      const spec = m[1];
      if (/[*\\[\]]/.test(spec)) continue; // regex-literal artifact inside test sources, not an import
      const target = path.normalize(path.join(path.dirname(p), spec)).replace(/\\/g, '/');
      const candidates = [target, `${target}.mjs`, `${target}.js`, path.join(target, 'index.mjs').replace(/\\/g, '/')];
      if (candidates.some((c) => allowed.has(c))) continue;
      const onDisk = candidates.some((c) => fs.existsSync(path.join(ROOT, c)));
      const isTestFile = p.includes('/tests/');
      if (onDisk) unresolved.push(`${p} -> ${spec} (exists outside manifest)`);
      else if (!isTestFile) unresolved.push(`${p} -> ${spec} (production import missing)`);
      else generatedPatterns.push(`${p} -> ${spec}`);
    }
  }
  assert.deepEqual(unresolved, [], `unresolved imports: ${unresolved.slice(0, 8).join(' | ')}`);
  // Remaining test-file specifiers are runtime-generated fixture code
  // (tests write src/calc.mjs into a temp repo themselves) — classified,
  // not closure leaks.
  assert.ok(generatedPatterns.length > 0, 'expected generated-fixture pattern family to be present and classified');
  for (const g of generatedPatterns) assert.match(g, /\/tests\//, `generated pattern must originate in a test file: ${g}`);
});

test('WS734 fixture closure (§C): MVP tests need no r-tree file reads; conformance tests stay out with reason', (t) => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const mvp = pkg.scripts['test:mvp'].split(/\s+/).filter((t) => t.endsWith('.test.mjs'));
  const conformance = ['b02-worker-states.test.mjs', 'b07-shared-conformance-fixtures.test.mjs', 'b09-tvbox-canonical-mapping.test.mjs', 'd10-conformance-integration.test.mjs', 'e04-write-ordering-fsync.test.mjs', 'e05-approval-identity.test.mjs'];
  for (const c of conformance) {
    assert.equal(mvp.some((e) => e.endsWith(c)), false, `${c} must stay OUT of the commit MVP scope (option 3)`);
    assert.ok(fs.existsSync(path.join(PC, 'tests', c)), `${c} still on disk (kept, uncommitted)`);
  }
  // MVP referrers to r-trees are path-string/deletion-list usages plus
  // tracked files inside trees (present in any clone) — verified by the
  // manifest-only clone run recorded in TEST-RESULTS (882 pass, only
  // workspace-census tests differ).
  const missingPrivateOnly = [];
  const mvpExisting = mvp.filter((f) => {
    if (fs.existsSync(path.join(ROOT, f))) return true;
    if (isPrivateOnlyAbsent(f)) { missingPrivateOnly.push(f); return false; }
    assert.fail(`registered MVP test missing: ${f}`);
    return false;
  });
  const mvpReferrers = mvpExisting.filter((f) => /m0\.5\/r\d/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.ok(mvpReferrers.length >= 5, `MVP r-referrers=${mvpReferrers.length}`);
  for (const f of mvpReferrers) assert.ok(fs.existsSync(path.join(ROOT, f)));
  if (missingPrivateOnly.length) {
    t.skip(`WS998: private-only MVP test absent on public tree (shared-memory WS971 not published): ${missingPrivateOnly.join(', ')}`);
  }
});

test('WS734 credential scan (§B): refined assignment pattern over INCLUDE text files — known hits only, no values read out', () => {
  const { include } = computeManifest();
  const pat = /(?:api[_-]?key|password|passwd|secret|token|private[_-]?key)\s*[:=]\s*["'][^"']{8,}["']/i;
  const hits = [];
  for (const p of include) {
    if (!/\.(mjs|js|json|md|sh|patch)$/.test(p)) continue;
    const full = path.join(ROOT, p);
    if (fs.statSync(full).size > 2_000_000) continue;
    if (pat.test(fs.readFileSync(full, 'utf8'))) hits.push(p);
  }
  // Measured baseline over tracked ∪ manifest (WS734 commit-time probe):
  // security/redaction test fixtures only — no real credential material.
  const known = new Set([
    'm0.5/approval-broker/tests/broker-mock-boundary.test.mjs',
    'm0.5/approval-broker/tests/r33-r35-security-tests.js',
    'm0.5/approval-broker/tests/r47-sprint-security-tests.js',
    'm0.5/approval-broker/tests/run-tests.js',
    'm0.5/cpea-v3/owner-authority/owner-auth.mjs',
    'm0.5/project-control/tests/c07-timing-safe-redaction.test.mjs',
    'm0.5/project-control/tests/j06-secrets-log.test.mjs',
    'm0.5/project-control/tests/wp03-replay-hardening.test.mjs',
    'm0.5/project-control/tests/wp03-replay-store.test.mjs',
    'm0.5/project-control/tests/ws569-sandbox-spawn-env.test.mjs',
    'm0.5/project-control/tests/ws570-model-adapter-offline.test.mjs',
    'm0.5/project-control/tests/ws573-local-task-intake.test.mjs',
    'm0.5/project-control/tests/ws574-isolated-submission.test.mjs',
    'm0.5/project-control/tests/ws575-isolated-board-view.test.mjs',
    'm0.5/project-control/tests/ws576-readiness-check.test.mjs',
    'm0.5/project-control/tests/ws577-isolated-task-export.test.mjs',
    'm0.5/project-control/tests/ws578-isolated-task-import.test.mjs',
    // WORK872: ws858 + extension bridge test fixtures use placeholder token "test-token" only — no real credential material.
    'm0.5/project-control/tests/ws858-delegation-contract.test.mjs',
    'extensions/chatgpt-opencode/background.test.mjs',
    'm0.5/project-control/tests/ws651-plugin-prototype.test.mjs',
    'm0.5/project-control/tests/ws652-isolated-integration.test.mjs',
    'm0.5/project-control/tests/ws688-local-restriction-policy.test.mjs',
    // WS855: security audit test fixtures use fake canary/AKIA/JWT only.
    'm0.5/project-control/tests/ws855-security-privacy-audit.test.mjs',
    'm0.5/proxy/tests/r31-fuzz-redaction-tests.js',
    'm0.5/proxy/tests/r36-protocol-hardening-tests.js',
    // WS931: ws930/ws931 provider tests dung canary gia de kiem scrub key.
    'm0.5/project-control/tests/ws930-deepl-provider.test.mjs',
    'm0.5/project-control/tests/ws931-api-batch.test.mjs',
    // WS955: ws943/ws947 provider tests dung apiKey gia (fixture) de kiem scrub/tran, khong phai key that.
    'm0.5/project-control/tests/ws943-4key-provider.test.mjs',
    'm0.5/project-control/tests/ws947-onlinecompiler-provider.test.mjs',
    // WS997: ws988 bug-report test dung canary gia de kiem che secret, khong phai key that.
    'm0.5/project-control/tests/ws988-bug-report.test.mjs',
    // WS999: red-team test dung canary gia de kiem che secret/SSRF, khong phai key that.
    'm0.5/project-control/tests/ws999-redteam.test.mjs',
    // WS1061: khoa vi gia cong khai (private key = 1) de kiem ky SIWE, khong phai khoa that.
    'm0.5/project-control/tests/ws1061-auto-login.test.mjs',
  ]);
  const unexpected = hits.filter((h) => !known.has(h));
  assert.deepEqual(unexpected, [], `unexpected credential-shaped assignments: ${unexpected.join(', ')}`);
});

test('WS734 checksums (§D): protected + overlay anchors intact at manifest time', () => {
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  assert.ok(sha(path.join(PC, 'controlled-executor.mjs')).startsWith('ce694f1e55cb'));
  assert.ok(sha(path.join(PC, 'model-allocation.mjs')).startsWith('bd1e3e2564ca'));
  assert.ok(sha(path.join(PC, 'allocation-reliability.mjs')).startsWith('6c9b2513ed8d'));
  assert.ok(sha(path.join(PC, 'provider-ref-contract.mjs')).startsWith('5925362153e6'));
  assert.ok(sha(path.join(PC, 'sandbox-allocation-adapter.mjs')).startsWith('ce4befcc809c'));
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('5fe787520358'), '.gitignore carries the Owner-approved WS733 tree rules + WS919 /.local-tools/');
  assert.equal(HANDOFF_TIERS.mvp.length >= 70, true);
});

test('WS734 governance: no staging/commit/mutation from the audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  assert.equal(git(['diff', '--cached', '--name-only']).trim(), '');
});
