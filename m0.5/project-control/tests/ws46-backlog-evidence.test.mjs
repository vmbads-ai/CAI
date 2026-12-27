import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { executeItem } from '../backlog-executor.mjs';
import { runBacklogLoop } from '../cai-supervisor.mjs';
import { validateLocalEvidenceArtifacts } from '../result-schema.mjs';

// WS46 (CAI-GRANT-P2-WS46-EVD): backlog handlers emit real artifacts that the
// DF-3 checker verifies from disk; report.only stays fail-closed (DF-5).
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function sha256File(p) { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function tmpDir(pfx = 'ws46-') { return fs.mkdtempSync(path.join(os.tmpdir(), pfx)); }

test('WS46 hashes.verify: success evidence is real artifacts accepted by DF-3 checker', async (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const r = await executeItem({ id: 'A', handler: 'hashes.verify', expected_hashes: {
    'm0.5/approval-broker/src/lock.js': 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0',
    'm0.5/approval-broker/src/wal.js': '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007',
  } }, { root: ROOT });
  assert.equal(r.ok, true);
  assert.equal(r.evidence.length, 2);
  for (const e of r.evidence) {
    assert.equal(typeof e, 'object');
    assert.equal(e.sha256, sha256File(path.join(ROOT, e.path)));
  }
  const chk = validateLocalEvidenceArtifacts({ root: ROOT, evidence: r.evidence, readFile: (p) => fs.readFileSync(p) });
  assert.equal(chk.ok, true);
  assert.equal(chk.artifacts, 2);
});

test('WS46 hashes.verify: tampered file after handler run fails DF-3 recompute (U3)', async () => {
  const d = fs.mkdtempSync(path.join(ROOT, '.ws46-tmp-'));
  try {
    const target = path.join(d, 'victim.txt');
    fs.writeFileSync(target, 'original');
    const rel = path.relative(ROOT, target);
    const r = await executeItem({ id: 'A', handler: 'hashes.verify', files: [rel], expected_hashes: { [rel]: sha256File(target) } }, { root: ROOT });
    assert.equal(r.ok, true);
    fs.writeFileSync(target, 'tampered');
    const chk = validateLocalEvidenceArtifacts({ root: ROOT, evidence: r.evidence, readFile: (p) => fs.readFileSync(p) });
    assert.equal(chk.ok, false);
    assert.ok(chk.reasons.includes('EVIDENCE_SHA256_MISMATCH'));
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('WS46 node.test.file: passing run writes log artifact verifiable from disk', async () => {
  const probeRel = 'm0.5/project-control/tests/ws46-tmp-pass.test.mjs';
  const probeAbs = path.join(ROOT, probeRel);
  fs.writeFileSync(probeAbs, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('probe', () => assert.equal(1, 1));\n");
  try {
    const r = await executeItem({ id: 'T1', handler: 'node.test.file', test_file: probeRel }, { root: ROOT });
    assert.equal(r.ok, true);
    assert.equal(r.evidence.length, 1);
    const [art] = r.evidence;
    assert.equal(typeof art.path, 'string');
    assert.ok(art.path.startsWith('.cai-backlog-evidence/'));
    assert.equal(art.sha256, sha256File(path.join(ROOT, art.path)));
    const chk = validateLocalEvidenceArtifacts({ root: ROOT, evidence: r.evidence, readFile: (p) => fs.readFileSync(p) });
    assert.equal(chk.ok, true);
  } finally {
    try { fs.unlinkSync(probeAbs); } catch {}
  }
});

test('WS47 supervisor path: node.test.file params survive plan normalization', async () => {
  // WS47 (CAI-GRANT-P2-WS47-SUPERVISOR-PLAN) closes the gap recorded by WS46:
  // loadBacklogPlan now carries validated handler params (test_file/files/
  // expected_hashes) through to the executor, so the plan-supplied test file
  // actually runs and evidence lands in <stateDir>/.cai-backlog-evidence.
  const probeRel = 'm0.5/project-control/tests/ws47-tmp-pass.test.mjs';
  const probeAbs = path.join(ROOT, probeRel);
  fs.writeFileSync(probeAbs, "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('probe', () => assert.equal(1, 1));\n");
  const state = fs.mkdtempSync(path.join(ROOT, '.ws47-state-'));
  const planPath = path.join(state, 'plan.json');
  fs.writeFileSync(planPath, JSON.stringify({ items: [{ id: 'N1', title: 'node test', handler: 'node.test.file', test_file: probeRel, deps: [] }] }, null, 2));
  try {
    const r = await runBacklogLoop({ allowLegacyExecutor: true, authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }), root: ROOT, stateDir: state, planPath, maxCycles: 2, maxItemsPerCycle: 1, intervalMs: 1, executor: executeItem });
    assert.equal(r.ok, true);
    assert.equal(r.summary.counts.COMPLETED, 1);
    const prog = JSON.parse(fs.readFileSync(path.join(state, 'backlog-progress.json'), 'utf8'));
    assert.equal(prog.items.N1.status, 'COMPLETED');
    assert.equal(prog.items.N1.evidence.length, 1);
    const relState = path.relative(ROOT, state).split(path.sep).join('/');
    assert.ok(prog.items.N1.evidence[0].path.startsWith(relState + '/.cai-backlog-evidence/'));
    assert.equal(prog.items.N1.evidence[0].sha256, sha256File(path.join(ROOT, prog.items.N1.evidence[0].path)));
  } finally {
    try { fs.unlinkSync(probeAbs); } catch {}
    fs.rmSync(state, { recursive: true, force: true });
  }
});
