// CAI-WORK-710 (Integration Closure & Owner Approval Readiness):
// closes WS709's two residuals with proof — B-709-1 (mid-chain
// improvement seam: dependents stranded behind a covered failure now
// re-plan into a verified continuation batch) and B-709-4 (MVP tier
// dynamic-import closure: dispatch-authorizer/broker/worker-autonomy/
// redbox capability registered, WS587 follows dynamic imports) —
// plus an independent plugin-candidate audit on a COPY (live plugin
// untouched) and governance invariants. No commit, no activation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeImprovementAgentExecutor } from '../automatic-loop.mjs';
import { buildProjectSpec, createProject, runProject } from '../project-mode.mjs';
import { HANDOFF_TIERS } from '../local-handoff-check.mjs';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, privateTreePresent, PRIVATE_TREE_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function tmpDir(t) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ws710-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}
const allowAll = async (req) => ({ decision: 'ALLOW', reason: 'TEST_ALLOW', requestId: req?.requestId, auditRef: 'test-audit', auditIntegrityOk: true });
function makeFixtureRepo(dir) {
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src/target.txt'), 'before\n');
  fs.writeFileSync(path.join(dir, 'target.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport fs from 'node:fs';\ntest('target updated', () => { assert.equal(fs.readFileSync('src/target.txt', 'utf8'), 'after\\n'); });\n");
  return dir;
}

test('WS710 B-709-1: mid-chain failure fixed by improvement, dependent completes via continuation', async (t) => {
  const dir = tmpDir(t);
  const repo = makeFixtureRepo(path.join(dir, 'repo'));
  const spec = buildProjectSpec({
    goal: 'ship chain', projectId: 'CHAIN710',
    steps: [
      { text: 'scaffold', command: 'mkdir -p out && printf "scaffold\\n" > out/a.txt' },
      { text: 'broken build', depends_on: ['R1'], command: 'exit 3' },
      { text: 'finalize', depends_on: ['R2'], command: 'test -f out/a.txt && printf "done\\n" > out/b.txt' },
    ],
  });
  assert.equal(createProject(spec, { workDir: dir }).ok, true);
  const agentExecutor = makeImprovementAgentExecutor({
    root: repo, workspaceRoot: path.join(dir, 'ws'),
    authorizeDispatch: allowAll,
    proposeDiff: async () => ({ diffText: '--- a/src/target.txt\n+++ b/src/target.txt\n@@ -1 +1 @@\n-before\n+after\n', files: ['src/target.txt'], title: 'fix build', testCommand: 'node --test target.test.mjs' }),
    evidenceStageDir: path.join(dir, 'CHAIN710-loop'),
  });
  const res = await runProject({ workDir: dir, projectId: 'CHAIN710', agentExecutor });
  assert.equal(res.conclusion, 'COMPLETED_VERIFIED', JSON.stringify(res.report?.acceptance));
  const ac = res.report.acceptance;
  assert.equal(ac.criteria.find((c) => c.id === 'AC1').met, true);
  assert.equal(ac.criteria.find((c) => c.id === 'AC2').met_via_improvement, true);
  const ac3 = ac.criteria.find((c) => c.id === 'AC3');
  assert.equal(ac3.met, false, 'source task stays unexecuted (immutable source)');
  assert.equal(ac3.met_via_continuation, true, 'dependent completed via continuation batch');
  assert.ok(res.report.continuation, 'continuation recorded in report');
  assert.equal(res.report.continuation.conclusion, 'DONE_VERIFIED');
  assert.equal(fs.existsSync(path.join(dir, 'out', 'b.txt')), true, 'dependent really executed');
});

test('WS710 B-709-1 negative: without agent executor the chain stays honestly PARTIAL', async (t) => {
  const dir = tmpDir(t);
  const spec = buildProjectSpec({
    goal: 'g', projectId: 'CHAIN710N',
    steps: [
      { text: 'scaffold', command: 'mkdir -p out && printf "s\\n" > out/a.txt' },
      { text: 'broken', depends_on: ['R1'], command: 'exit 3' },
      { text: 'finalize', depends_on: ['R2'], command: 'test -f out/a.txt && printf "d\\n" > out/b.txt' },
    ],
  });
  createProject(spec, { workDir: dir });
  const res = await runProject({ workDir: dir, projectId: 'CHAIN710N' });
  assert.equal(res.conclusion, 'COMPLETED_PARTIAL', JSON.stringify(res.report?.acceptance));
  assert.notEqual(res.report.continuation?.conclusion, 'DONE_VERIFIED');
});

test('WS710 B-709-4: dynamic closure covered — static stays in lean MVP tier, dynamic may reach integrated only', () => {
  // WS608 design (asserted by WS583): dispatch-authorizer/broker chain
  // is integrated-only so the MVP tier stays import-closed. B-709-4 is
  // closed by making WS587 follow dynamic imports under that rule —
  // not by bloating the MVP tier (an earlier attempt broke WS583/585
  // and WS587 static closure, and was reverted).
  const tier = new Set(HANDOFF_TIERS.mvp);
  const integrated = new Set(HANDOFF_TIERS.integrated);
  assert.equal(tier.has('m0.5/project-control/dispatch-authorizer.mjs'), false, 'lean-tier design retained');
  assert.ok(integrated.has('m0.5/project-control/dispatch-authorizer.mjs'));
  const resolveRel = (fromAbs, spec) => path.resolve(path.dirname(fromAbs), spec).slice(ROOT.length + 1);
  const edgesOf = (rel) => {
    const abs = path.join(ROOT, rel);
    const text = fs.readFileSync(abs, 'utf8');
    return [...text.matchAll(/(?:from\s+|import\s*\(\s*)'(\.[^']+)'/g)].map((m) => resolveRel(abs, m[1]));
  };
  const seen = new Set(); const stack = [...tier].filter((x) => x.endsWith('.mjs'));
  while (stack.length) {
    const rel = stack.pop(); if (seen.has(rel)) continue; seen.add(rel);
    for (const t of edgesOf(rel)) if (!seen.has(t)) stack.push(t);
  }
  assert.deepEqual([...seen].filter((x) => !tier.has(x) && !integrated.has(x)), [], 'dynamic closure may reach integrated tier only');
  // and the lazy targets really are the registered integrated files
  for (const f of ['m0.5/project-control/worker-autonomy.mjs', 'm0.5/redbox-adapter/worker-capability-report.mjs', 'm0.5/approval-broker/src/broker.js']) {
    assert.ok(seen.has(f) && integrated.has(f), `${f} must be reached dynamically and registered integrated`);
  }
});

test('WS710 plugin candidate audit: patches apply on a COPY, hashes match, rollback byte-perfect, live untouched', (t) => {
  const liveDir = PLUGIN_DIR_WS774;
  const liveIndex = path.join(liveDir, 'index.js');
  if (!fs.existsSync(liveIndex)) { t.skip('live plugin not present'); return; }
  const patches = [
    path.join(PC, 'patches/ws673a-context-budget-guard.patch'),
    path.join(PC, 'patches/ws689-hosted-billing-guard.patch'),
  ];
  for (const p of patches) assert.ok(fs.existsSync(p), p);
  const liveBefore = sha(liveIndex);
  if (privateTreePresent()) assert.equal(liveBefore, 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  const dir = tmpDir(t);
  const copy = path.join(dir, 'plugin');
  fs.mkdirSync(copy, { recursive: true });
  fs.copyFileSync(liveIndex, path.join(copy, 'index.js'));
  fs.writeFileSync(path.join(copy, 'package.json'), '{"type":"module"}\n'); // WS774: plugin index.js is ESM; Node 18 needs explicit type
  const sh = (args, cwd) => spawnSync(args[0], args.slice(1), { cwd, encoding: 'utf8' });
  for (const p of patches) {
    const dry = sh(['patch', '-p1', '--dry-run', '-i', p], copy);
    assert.equal(dry.status, 0, `dry-run ${path.basename(p)}: ${dry.stderr}`);
    const apply = sh(['patch', '-p1', '-i', p], copy);
    assert.equal(apply.status, 0, `apply ${path.basename(p)}: ${apply.stderr}`);
  }
  const chk = sh([process.execPath, '--check', 'index.js'], copy);
  assert.equal(chk.status, 0, chk.stderr);
  const patchedHash = sha(path.join(copy, 'index.js'));
  if (privateTreePresent()) assert.match(patchedHash, /^5ee6aafc/, `patched index.js must hash to 5ee6aafc…, got ${patchedHash.slice(0, 12)}`);
  // rollback in reverse restores the live bytes exactly
  for (const p of [...patches].reverse()) {
    const rb = sh(['patch', '-p1', '-R', '-i', p], copy);
    assert.equal(rb.status, 0, `rollback ${path.basename(p)}: ${rb.stderr}`);
  }
  assert.equal(sha(path.join(copy, 'index.js')), liveBefore, 'rollback must be byte-perfect');
  // candidate chain preserved in-repo matches the documented hash
  const cand = path.join(PC, 'patches/fallback-chain.candidate.json');
  assert.ok(fs.existsSync(cand), 'candidate chain must be preserved in repo');
  assert.match(sha(cand), /^1c025708/, `candidate chain must hash to 1c025708…, got ${sha(cand).slice(0, 12)}`);
  const candJson = JSON.parse(fs.readFileSync(cand, 'utf8'));
  assert.equal(candJson.billingGuard?.enabled, true);
  assert.equal(candJson.billingGuard?.freeRefs?.length, 17);
  // live plugin never touched
  assert.equal(sha(liveIndex), liveBefore);
  if (!privateTreePresent()) t.skip(PRIVATE_TREE_SKIP_REASON);
});

test('WS710 wiring + governance: protected invariants, no production activation', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = path.join(PLUGIN_DIR_WS774, 'index.js');
  const chain = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const projMod = fs.readFileSync(path.join(PC, 'project-mode.mjs'), 'utf8');
  assert.match(projMod, /met_via_continuation/);
  assert.match(projMod, /continuation/);
});
