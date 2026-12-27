// WS688 (CAI-WORK-688 post-Phase-A policy): mandated hosted-FREE-first /
// local-last-resort model policy. Unit-tests the billing taxonomy
// (UNKNOWN identity vs capability vs billing vs quota vs PAID), the local
// 8192 hard cap and small-task rules, outcome records, and the coding-loop
// dispatch integration. No inference, no benchmark, no production store.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  classifyModelUnknown, evaluateHostedAssignment, evaluateLocalLastResort,
  buildOutcomeRecord,
} from '../local-resource-policy.mjs';
import { runCodingCoordinatorCycle } from '../local-coding-loop.mjs';

const shaFile = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const MEM_OK = 13000;

test('WS688 billing taxonomy: identity unknown is allowed, billing unknown/paid always deny', () => {
  const known = classifyModelUnknown({ billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: true });
  assert.deepEqual([known.ok, known.category], [true, 'KNOWN_FREE']);
  const unknownId = classifyModelUnknown({ billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true });
  assert.deepEqual([unknownId.ok, unknownId.category], [true, 'UNKNOWN_MODEL_IDENTITY']);
  const unknownCap = classifyModelUnknown({ billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: false });
  assert.deepEqual([unknownCap.ok, unknownCap.category], [true, 'UNKNOWN_CAPABILITY']);
  const paid = classifyModelUnknown({ billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true });
  assert.deepEqual([paid.ok, paid.code], [false, 'PAID_MODEL']);
  const unverified = classifyModelUnknown({ billingTier: 'FREE', costVerified: false, identityKnown: true, capabilityKnown: true });
  assert.deepEqual([unverified.ok, unverified.code], [false, 'UNKNOWN_BILLING']);
  const unknownTier = classifyModelUnknown({ billingTier: 'UNKNOWN', costVerified: true, identityKnown: true, capabilityKnown: true });
  assert.deepEqual([unknownTier.ok, unknownTier.code], [false, 'UNKNOWN_BILLING']);
  const escalate = classifyModelUnknown({ billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: false, mayEscalateToPaid: true });
  assert.deepEqual([escalate.ok, escalate.code], [false, 'UNKNOWN_QUOTA_RISK']);
  assert.equal(classifyModelUnknown({}).code, 'UNKNOWN_BILLING', 'missing billing info fails closed');
});

test('WS688 hosted assignment: unknown identity allowed within controlled budget; paid/escalation denied', () => {
  const base = { taskType: 'CODING', estimateTokens: 500, fileCount: 1, model: { servingContext: 32768, hasCleanPassForTask: true } };
  const freeUnknownId = evaluateHostedAssignment({ ...base, hosting: { billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true } });
  assert.equal(freeUnknownId.ok, true, JSON.stringify(freeUnknownId));
  assert.equal(freeUnknownId.hosted.category, 'UNKNOWN_MODEL_IDENTITY');
  assert.equal(freeUnknownId.authorization.decision, 'NOT_GRANTED');

  const unknownCapSmall = evaluateHostedAssignment({ ...base, hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: false } });
  assert.equal(unknownCapSmall.ok, true, JSON.stringify(unknownCapSmall));

  const unknownCapBig = evaluateHostedAssignment({ ...base, estimateTokens: 9000, hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: false } });
  assert.equal(unknownCapBig.ok, false);
  assert.equal(unknownCapBig.code, 'UNKNOWN_CAPABILITY_REQUIRES_SMALL_TASK');

  const paid = evaluateHostedAssignment({ ...base, hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true } });
  assert.equal(paid.code, 'PAID_MODEL');
  const escalate = evaluateHostedAssignment({ ...base, hosting: { billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true, mayEscalateToPaid: true } });
  assert.equal(escalate.code, 'UNKNOWN_QUOTA_RISK');
});

test('WS688 local last-resort: 8192 hard cap, small tasks only, evidence and memory required', () => {
  const okRead = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 500, fileCount: 1, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK });
  assert.equal(okRead.ok, true, JSON.stringify(okRead));
  assert.equal(okRead.serving_context, 8192);
  const okCoding = evaluateLocalLastResort({ taskType: 'CODING', estimateTokens: 1000, fileCount: 2, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK, hasCleanPassForTask: true });
  assert.equal(okCoding.ok, true, JSON.stringify(okCoding));

  const aboveCap = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, modelId: 'qwen2.5-coder-3b', requestedContext: 16384, memAvailableMiB: MEM_OK });
  assert.equal(aboveCap.ok, false);
  assert.equal(aboveCap.code, 'LOCAL_CONTEXT_ABOVE_8192');

  const tooLarge = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 5000, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK });
  assert.equal(tooLarge.code, 'LOCAL_TASK_TOO_LARGE');

  const tooComplex = evaluateLocalLastResort({ taskType: 'CODING', estimateTokens: 100, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK, hasCleanPassForTask: true, complex: true });
  assert.equal(tooComplex.code, 'LOCAL_TASK_TOO_COMPLEX');

  const noEvidence = evaluateLocalLastResort({ taskType: 'CODING', estimateTokens: 100, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK, hasCleanPassForTask: false });
  assert.equal(noEvidence.code, 'INSUFFICIENT_EVIDENCE');

  const noProfile = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, modelId: 'gemma3-1b', memAvailableMiB: MEM_OK });
  assert.equal(noProfile.code, 'UNKNOWN_MODEL_CONTEXT_PROFILE');

  const noMemory = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, modelId: 'qwen3-1.7b', memAvailableMiB: 6000 });
  assert.equal(noMemory.code, 'MEMORY_BUDGET_EXCEEDED');

  const manyFiles = evaluateLocalLastResort({ taskType: 'READ', estimateTokens: 100, fileCount: 9, modelId: 'qwen2.5-coder-3b', memAvailableMiB: MEM_OK });
  assert.equal(manyFiles.code, 'REQUIRES_SPLIT');

  for (const r of [okRead, okCoding, aboveCap, tooLarge, tooComplex, noEvidence, noProfile, noMemory, manyFiles]) {
    assert.equal(r.authorization.decision, 'NOT_GRANTED');
  }
});

test('WS688 outcome record: allowlisted fields only, no credential surface', () => {
  const rec = buildOutcomeRecord({
    taskType: 'coding', provider: 'openrouter', modelRef: 'meta/muse-ember-1.1:free',
    outcome: 'DONE_VERIFIED', latencyMs: 1234.7, servingContext: 8192, estimateTokens: 900,
    evidenceSha256: 'A'.repeat(64), at: '2026-12-13T00:00:00.000Z', source: 'ws688-test',
    apiKey: 'sk-should-not-appear', password: 'nope', token: 'xyz',
  });
  assert.equal(rec.taskType, 'CODING');
  assert.equal(rec.modelRef, 'openrouter/meta/muse-ember-1.1:free');
  assert.equal(rec.metrics.latencyMs, 1235);
  assert.equal(rec.evidenceSha256, 'a'.repeat(64));
  const serialized = JSON.stringify(rec);
  assert.doesNotMatch(serialized, /sk-should-not-appear|\"password\"|\"token\"|\"apiKey\"/);
  assert.deepEqual(Object.keys(rec).sort(), ['at', 'evidenceSha256', 'failureKind', 'metrics', 'modelRef', 'outcome', 'schema', 'source', 'taskType']);
  const fail = buildOutcomeRecord({ taskType: 'REPAIR', provider: 'prov', modelRef: 'x/y', outcome: 'FAILED', failureKind: 'MODEL_LOGIC', latencyMs: 10 });
  assert.equal(fail.failureKind, 'MODEL_LOGIC');
  assert.equal(buildOutcomeRecord({ outcome: 'DONE_VERIFIED' }), null, 'taskType required');
});

// Loop fixture (ws657 shape) against repo modules.
const CALC_SRC = 'export function add(a, b) { return a - b; }\n';
const CALC_TEST = [
  "import test from 'node:test';", "import assert from 'node:assert/strict';",
  "import { add } from '../src/calc.mjs';", "test('add', () => { assert.equal(add(2, 3), 5); });", '',
].join('\n');
const GOOD_DIFF = [
  'diff --git a/src/calc.mjs b/src/calc.mjs', '--- a/src/calc.mjs', '+++ b/src/calc.mjs',
  '@@ -1 +1 @@', '-export function add(a, b) { return a - b; }', '+export function add(a, b) { return a + b; }', '',
].join('\n');
const REQUEST = { id: 'WS688-1', title: 'Fix add() bug', description: 'add(a,b) must return a+b.', files: ['src/calc.mjs'], testCommand: 'node --test tests/calc.test.mjs' };
const STUB_ALLOW = async () => ({ decision: 'ALLOW', reason: 'WS688_TEST_STUB' });

function makeRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'ws688-repo-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'src/calc.mjs'), CALC_SRC);
  fs.writeFileSync(path.join(repo, 'tests/calc.test.mjs'), CALC_TEST);
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'ws688-fixture', type: 'module', private: true }) + '\n');
  const env = { ...process.env, HOME: repo };
  const git = (a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', timeout: 60000, env });
  git(['init', '-q', '-b', 'main']); git(['config', 'user.email', 't@t.local']); git(['config', 'user.name', 't']);
  git(['add', '-A']); git(['commit', '-qm', 'base']);
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ws688-ws-'));
  t.after(() => fs.rmSync(ws, { recursive: true, force: true }));
  return { repo, ws };
}
const stagesOf = (r) => r.report?.stages ?? r.stages;

test('WS688 loop: local model above 8192 is denied at measured-gate, nothing submitted', async (t) => {
  const { repo, ws } = makeRepo(t);
  const r = await runCodingCoordinatorCycle({
    root: repo, request: REQUEST, diffText: GOOD_DIFF, workspace: ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: { servingContext: 16384, hasCleanPassForTask: true, modelId: 'qwen2.5-coder-3b', memAvailableMiB: 13000 },
  });
  assert.equal(r.ok, false);
  assert.equal(stagesOf(r).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(r).at(-1).reason, 'LOCAL_CONTEXT_ABOVE_8192');
  assert.equal(fs.existsSync(path.join(ws, 'TASK-LEDGER.json')), false);
});

test('WS688 loop: hosted FREE with UNKNOWN identity is allowed; PAID and unverified billing denied', async (t) => {
  const fx1 = makeRepo(t);
  const allowed = await runCodingCoordinatorCycle({
    root: fx1.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx1.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: {
      servingContext: 32768, hasCleanPassForTask: true,
      hostedRef: 'openrouter/meta/muse-ember-1.1:free',
      hosting: { billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true },
    },
  });
  assert.equal(allowed.ok, true, JSON.stringify(stagesOf(allowed)));
  const mg = stagesOf(allowed).find(s => s.stage === 'measured-gate');
  assert.ok(mg);
  assert.equal(mg.detail.hosted_category, 'UNKNOWN_MODEL_IDENTITY');

  const fx2 = makeRepo(t);
  const paid = await runCodingCoordinatorCycle({
    root: fx2.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx2.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: {
      servingContext: 32768, hasCleanPassForTask: true,
      hostedRef: 'prov/paid-model',
      hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true },
    },
  });
  assert.equal(paid.ok, false);
  assert.equal(stagesOf(paid).at(-1).stage, 'measured-gate');
  assert.equal(stagesOf(paid).at(-1).reason, 'PAID_MODEL');

  const fx3 = makeRepo(t);
  const unverified = await runCodingCoordinatorCycle({
    root: fx3.repo, request: REQUEST, diffText: GOOD_DIFF, workspace: fx3.ws,
    runTests: true, authorizeDispatch: STUB_ALLOW,
    policyDispatch: {
      servingContext: 32768, hasCleanPassForTask: true,
      hostedRef: 'prov/mystery',
      hosting: { billingTier: 'FREE', costVerified: false, identityKnown: false, capabilityKnown: false },
    },
  });
  assert.equal(unverified.ok, false);
  assert.equal(stagesOf(unverified).at(-1).reason, 'UNKNOWN_BILLING');
});
