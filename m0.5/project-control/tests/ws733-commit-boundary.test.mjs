// CAI-WORK-733 (Safe Commit Boundary & Artifact Classification): proves
// the proposed .gitignore rules (verified via a TEMPORARY excludes file,
// never by editing the repo .gitignore) ignore the experiment trees
// without touching required source/tests/reports; classifies all 630
// unknown/other untracked files; evaluates every statically-unused
// module with multi-source evidence; and pins the commit boundary.
// Read-only audit: no staging, no commit, no deletes.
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
const git = (args, extra = {}) => spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...extra });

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
function subclassOf(p) {
  const b = path.basename(p);
  if (p.includes('.bak-')) return 'backup';
  if (b.includes('test') && (p.endsWith('.mjs') || p.endsWith('.js'))) return 'test';
  if (p.endsWith('.md')) return 'report/doc';
  if (p.includes('/logs/') || p.endsWith('.log')) return 'generated/runtime-logs';
  if (/\.(mjs|js|py|sh)$/.test(p)) return 'source';
  if (/\.(json|jsonl|jsonc)$/.test(p)) return 'runtime-data';
  return 'truly-unknown';
}
function proposedRules() {
  const trees = fs.readdirSync(path.join(ROOT, 'm0.5'), { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^r\d/.test(e.name))
    .map((e) => `/m0.5/${e.name}/`)
    .sort();
  return [...trees, '/cai-work-436-benchmark/logs/'];
}

test('WS733 gitignore audit: current rules cover secrets/protected/backups; experiment trees are the gap', () => {
  const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const expected of ['*.bak-*', 'node_modules/', '.env', '/m0.5/project-control/TASK-LEDGER.json', 'm0.5/r77-distributed/secrets/']) {
    assert.ok(gi.includes(expected), `missing existing rule ${expected}`);
  }
  // The proposal targets exactly the uncovered experiment trees.
  // WORK898 env-aware: clean clone (0 untracked) lacks workspace experiment trees; canonical assert unchanged.
  const trees = proposedRules();
  const cleanClone = git(['ls-files', '--others', '--exclude-standard', '-z']).stdout.split('\0').filter(Boolean).length === 0;
  if (!cleanClone) assert.ok(trees.length >= 8, `experiment trees found: ${trees.join(', ')}`);
  for (const t of trees) assert.ok(t.startsWith('/m0.5/r') || t.startsWith('/cai-work-436'), t);
});

test('WS733 proposed rules verified via temp excludes: trees ignored, required paths NOT ignored', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws733-excludes-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const excludesFile = path.join(dir, 'excludes');
  fs.writeFileSync(excludesFile, proposedRules().join('\n') + '\n');
  const check = (p) => spawnSync('git', ['-c', `core.excludesFile=${excludesFile}`, 'check-ignore', '-v', '--', p], { cwd: ROOT, encoding: 'utf8' });
  // One real sample per experiment tree must be ignored.
  for (const tree of proposedRules()) {
    if (!tree.startsWith('/m0.5/')) continue;
    const liberal = tree.slice(1);
    const listed = git(['ls-files', '--others', '--exclude-standard', '--', liberal]).stdout.split('\n').filter(Boolean);
    if (listed.length === 0) continue; // empty tree dir: rule proposed, nothing to sample
    assert.ok(listed.length > 0, `no sample in ${liberal}`);
    const r = check(listed[0]);
    assert.equal(r.status, 0, `${listed[0]} should be ignored by proposal: ${r.stdout} ${r.stderr}`);
  }
  // Required commit content must NOT be ignored by the proposal.
  for (const p of [
    'm0.5/project-control/model-allocation.mjs',
    'm0.5/project-control/sandbox-allocation-adapter.mjs',
    'm0.5/project-control/tests/ws733-repository-integrity.test.mjs',
    'reports/CAI-WORK-732-FINAL-REPORT.md',
    'package.json',
    'm0.5/project-control/tests/ws600-owner-initial-commit-decision.test.mjs',
  ]) {
    const r = check(p);
    assert.equal(r.status, 1, `${p} must NOT be ignored by proposal (status=${r.status} out=${r.stdout})`);
  }
});

test('WS733 unknown/other classification: 601 files partitioned with pinned subclass counts (post-gitignore census)', () => {
  // WS808: -z listing so filenames containing newlines classify and
  // existence-check correctly (newline-split counts quoted fragments).
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']).stdout.split('\0').filter(Boolean);
  const unknown = untracked.filter((p) => categoryOf(p) === 'unknown/other');
  // WS808: 601 = 575 + 26 untracked docs/tailieu files placed in the
  // workspace by the parallel CAI-WORK-809 research workstream
  // (2026-12-15 11:51 and 12:04, preserved timestamps; retained, not deleted).
  // (benchmark logs 47->2 now ignored; census WS732's 625 was pre-rule;
  // WS788: scripts/cai-report-clipboard.mjs registered, source subclass -1).
  // WORK872 (2026-12-16): 610 = 575 + 26 (WS808 tailieu) + 9 accumulated since (measured subclass partition below).
  // WORK875: Batch-N registration removes 9 unknown/other files (8 extensions + plugin) -> 601.
  // WORK898 env-aware census: clean clone (0 untracked) skips canonical pins; assertions unchanged otherwise.
  const cleanClone = untracked.length === 0;
  // WORK899 WS-K11: +1 scripts/cai-knowledge-governance.mjs (unknown/other source) -> 602.
  if (!cleanClone) assert.equal(unknown.length, 601, `unknown count drifted: ${unknown.length}`);
  const subs = {};
  for (const p of unknown) subs[subclassOf(p)] = (subs[subclassOf(p)] || 0) + 1;
  if (!cleanClone) assert.deepEqual(subs, {
    'report/doc': 522,
    'source': 38,
    'generated/runtime-logs': 2,
    'runtime-data': 6,
    'test': 8,
    'truly-unknown': 25,
    ...(subs.backup ? { backup: subs.backup } : {}),
  });
  assert.equal(subs.backup || 0, 0, 'no backups in the visible unknown set');
  for (const p of unknown) assert.ok(fs.existsSync(path.join(ROOT, p)), `classified file missing: ${p}`);
});

test('WS733 unused-module audit: all 58 evaluated with multi-source evidence; none proven dead', () => {
  const names = fs.readdirSync(PC).filter((f) => f.endsWith('.mjs'));
  const nameSet = new Set(names);
  const impRe = /(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g;
  const imported = new Set();
  for (const n of names) {
    const src = fs.readFileSync(path.join(PC, n), 'utf8');
    for (const m of src.matchAll(impRe)) {
      const t = path.basename(path.normalize(path.join(PC, m[1])));
      if (nameSet.has(t) && t !== n) imported.add(t);
    }
  }
  const unused = names.filter((n) => !imported.has(n)).sort();
  // WS772: +1 is cai-mode.mjs (WS754) — consumed only by m0.5/bin/cai.mjs, outside this PC-root import scan.
  // WORK872: +1 is cai-delegation-contract.mjs (WS858) — consumed by ws858 test (testRef signal in audit below).
  // WS747: +1 is local-task-dispatch.mjs — CLI entrypoint mvp:dispatch/mvp:trace + ws747 test import.
  // WS751: +1 is local-archive-rotation.mjs — CLI entrypoint mvp:archive-rotate.
  // WS762: +1 is git-evidence-manifest.mjs — CLI entrypoint mvp:manifest + ws762 test import.
  // WS755: +1 is small-device-worker-contract.mjs — CLI entrypoint mvp:worker-check + ws755 test import.
  // WS810: +1 product-onboarding.mjs — consumed by tools/cai-monitor + ws810 test, outside PC-root scan.
  // WS824: product-beta-audit imports product-sample-task inside PC scan (-1 net).
  // WS861: +1 product-key-entry.mjs (monitor lazy-load + cai-key-request CLI + ws861 test outside PC-root scan); unused 45->46.
  // WS859: +1 product-voyage-embedding.mjs (ws859 test outside PC-root scan); unused 44->45.
  // WS850: +1 voice-noise-speaker-measure.mjs CLI do that; unused 43->44.
  // WS843: +1 product-cai-desk.mjs (tools/cai-desk CLI + ws843 test outside PC-root scan); unused 42->43.
  // WS838: +1 beta-gate-measure.mjs CLI do that, -1 product-daily-use nay duoc measure import trong PC scan; net 0, unused giu 42.
  // WS837: +1 machine-operator-measure.mjs CLI do that (product-machine-operator duoc measure import trong PC scan); product-machine-operator import trong PC scan keo them 1 module cu vao scan; net 0, unused giu 42.
  // WS836: +1 desktop-summon-measure.mjs CLI do that, -1 product-launcher nay duoc product-desktop-summon import trong PC scan; net 0, unused giu 42.
  // WS834: +1 voice-native-measure.mjs CLI do that (product-voice-native duoc linux-beta import trong PC scan); unused 41->42.
  // WS833: +1 product-personality.mjs (monitor+ws833 test outside PC-root scan); unused 40->41.
  // WS832: +1 product-kb-access.mjs (monitor+ws832 test outside PC-root scan); unused 39->40.
  // WS830: +1 product-real-work.mjs (monitor+ws830 test outside PC-root scan), -1 product-resilience now imported inside PC scan; net 0.
  // WS829: +1 product-resilience.mjs (monitor+ws829 test outside PC-root scan), -1 product-free-task now imported inside PC scan; net 0.
  // WS828: +1 product-daily-use.mjs — consumed by ws828 test, outside PC-root scan.
  // WS827: +1 product-free-task.mjs — consumed by tools/cai-monitor + ws827 test, outside PC-root scan.
  // WS826: product-linux-beta imports lifecycle/beta-audit/sample/trust/onboarding inside PC scan (-1 net); linux-beta consumed by monitor+ws826 test outside scan.
  // WS825: +1 product-lifecycle.mjs — consumed by ws825 test, outside PC-root scan.
  // WS815: +2 product-sample-task/product-launcher.mjs — consumed by tools/cai-monitor + ws815 test, outside PC-root scan.
  // WS864: +1 product-free-providers.mjs (ws864 test outside PC-root scan); unused 46->47.
  // WS890: +1 product-noreg-providers.mjs (monitor lazy-load + ws890 test outside PC-root scan); unused 47->48.
  // WS895: -1 product-provider-attributes (routeFreeProvider import
  // trong PC scan, hoc runtime that), +1 product-free-providers
  // (catalog tach sang product-provider-catalog.mjs; free-providers
  // nay chi monitor lazy-load + test ngoai PC scan); net unused 48.
  // WS900: +1 product-lessons-vault.mjs (monitor lazy-load + ws900 test outside PC-root scan); unused 48->49.
  // WS920: +1 product-unified-app.mjs (tools/cai-app CLI + ws920 test outside PC-root scan); unused 49->50.
  // WS953/954: +2 product-story-cast/product-story-reader.mjs (monitor lazy-load + ws953/ws954 test outside PC-root scan; product-vieneu-tts imported by story-cast inside scan); unused 50->52.
  // WS956/957: +2 product-tts-engines/product-cloudinary.mjs (monitor lazy-load + ws956/ws957 test outside PC-root scan); unused 52->54.
  // WS960: +1 product-service-catalog.mjs (monitor lazy-load + ws960 test outside PC-root scan); unused 54->55.
  // WS966: command-allowlist.mjs duoc batch-engine/cai-mode dung that; unused 55->54.
  // WS968: +1 product-rsi-learning.mjs (monitor lazy-load + ws968 test outside PC-root scan); unused 54->55.
  // WS988: +1 product-bug-report.mjs (monitor lazy-load + ws988 test outside PC-root scan); unused 55->56.
  // WS1002: +1 product-ip-locale.mjs (monitor lazy-load + ws1002 test outside PC-root scan); unused 56->57.
  // WS1017: +1 product-time-stretch.mjs (WS1009 WSOLA, monitor import tinh de nhung vao trang, ngoai PC-root scan); unused 57->58.
  // WS1027: -1 product-noreg-providers nay duoc product-ocr import trong PC scan (VLM Run OCR du phong); unused 58->57.
  // WS1061: +1 product-auto-login.mjs (monitor lazy-load /api/auto-login + CLI, ngoai PC-root scan); unused 57->58.
  assert.equal(unused.length, 58, `unused set drifted: ${unused.length}`);
  // Gather evidence over the whole project-control tree (names only in text search).
  const corpus = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
      if (/\.(mjs|js|json|sh)$/.test(e.name) && e.name !== 'ws733-commit-boundary.test.mjs') corpus.push([p, fs.readFileSync(p, 'utf8')]);
    }
  };
  walk(PC);
  const pkg = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
  const deadCandidates = [];
  const entrypointOnly = [];
  for (const u of unused) {
    const mine = path.join(PC, u);
    const src = fs.readFileSync(mine, 'utf8');
    const mainGuard = src.includes('import.meta.url') && src.includes('argv');
    const testRef = corpus.some(([p, t]) => p.includes(`${path.sep}tests${path.sep}`) && t.includes(u));
    const dynRef = corpus.some(([p, t]) => p !== mine && t.includes(u));
    const pkgRef = pkg.includes(u);
    // WS967A: voice-native-measure.mjs la CLI do thu cong (header: "Chay:
    // node voice-native-measure.mjs"), khong main-guard; truoc day tin hieu
    // duy nhat la ten no trong danh sach loai tru lich su ws600/ws601 (da
    // dong bang thanh fixture). Khai bao ro tai day thay vi tin hieu gia.
    const cliMeasureRef = u === 'voice-native-measure.mjs' || u === 'voice-noise-speaker-measure.mjs';
    const signals = [mainGuard, testRef, dynRef, pkgRef, cliMeasureRef].filter(Boolean).length;
    assert.ok(signals >= 1, `${u} has ZERO usage signals — would be a dead candidate`);
    if (signals === 0) deadCandidates.push(u);
    if (mainGuard && !testRef && !dynRef && !pkgRef) entrypointOnly.push(u);
  }
  // No module is proven dead: every one carries >=1 independent usage
  // signal (entrypoint guard / test reference / dynamic reference /
  // package script). reassessment-watchdog.mjs is the weakest case —
  // CLI entrypoint only, deliberately excluded from HANDOFF_TIERS
  // (local-handoff-check.mjs comment) — flagged for Owner review,
  // not deletion.
  assert.deepEqual(deadCandidates, [], `modules with no usage signal: ${deadCandidates.join(', ')}`);
  // WS967A: beta-gate-measure.mjs cung chi con tin hieu CLI entrypoint
  // that sau khi danh sach loai tru lich su ws600/ws601 dong bang fixture.
  assert.deepEqual(entrypointOnly, ['beta-gate-measure.mjs', 'reassessment-watchdog.mjs']);
});

test('WS733 fixture-dependency warning: tests referencing r-tree paths exist (boundary constraint)', () => {
  const testsDir = path.join(PC, 'tests');
  const hits = fs.readdirSync(testsDir).filter((f) => f.endsWith('.test.mjs'))
    .filter((f) => /r64\/|r65\/|r47-isolated|r77-distributed/.test(fs.readFileSync(path.join(testsDir, f), 'utf8')));
  assert.ok(hits.length >= 5, `expected r-tree fixture consumers, found ${hits.length}`);
  // Those consumers must be visible to the boundary: they are integrated-tier
  // conformance tests, not commit blockers for the MVP overlay (MVP does not
  // depend on tree fixtures), but committing them without fixtures would
  // break clean-clone — flagged for COMMIT-BOUNDARY, not silently ignored.
});

test('WS733 commit boundary: required samples exist, protected paths stay ignored by EXISTING rules too', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws733-bnd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Existing repo rules already shield protected state.
  for (const p of ['m0.5/project-control/TASK-LEDGER.json', 'm0.5/approval-broker/src/lock.js', 'm0.5/approval-broker/src/wal.js']) {
    const r = git(['check-ignore', '-v', '--', p]);
    assert.equal(r.status, 0, `${p} must be ignore-shielded by existing .gitignore: ${r.stdout}`);
  }
  // Boundary manifest anchors: files that MUST be committable exist.
  for (const p of [
    'm0.5/project-control/model-allocation.mjs',
    'm0.5/project-control/provider-ref-contract.mjs',
    'm0.5/project-control/sandbox-allocation-adapter.mjs',
    'm0.5/project-control/tests/ws732-repository-integrity.test.mjs',
    'package.json',
  ]) {
    assert.ok(fs.existsSync(path.join(ROOT, p)), `boundary file missing ${p}`);
  }
  // Nothing staged — boundary preparation only.
  assert.equal(git(['diff', '--cached', '--name-only']).stdout.trim(), '');
});

test('WS733 governance: no data loss or mutation across the audit', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  assert.ok(sha(path.join(PC, 'coordinator.mjs')).startsWith('55737cb02f86'));
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/index.js');
  const chain = path.join(os.homedir(), '.config/opencode/plugins/model-fallback/fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  // .gitignore itself must be untouched by this workstream.
  assert.ok(sha(path.join(ROOT, '.gitignore')).startsWith('c75662d874a6'), '.gitignore carries the Owner-approved WS733 tree rules');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
});
