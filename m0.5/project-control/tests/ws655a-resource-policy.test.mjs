// WS655A (CAI-WORK-655A-LOCAL-MODEL-RESOURCE-POLICY): fixture tests for
// the local resource policy and hosted-FREE gate, grounded in the
// 53-row benchmark evidence. No inference is run; timeout evidence is
// read from recorded latencies, checkpoint behavior is pure-function.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { evaluateLocalAssignment, evaluateHostedFreeEligibility, POLICY } from '../local-resource-policy.mjs';
import { sha256FileStreaming } from '../local-model-identity.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PC = path.join(HERE, '..');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

test('WS655A policy: small task within budget passes at 5-minute default; checkpoint preserved byte-identical', () => {
  const checkpoint = { phase: 'repair', attempt: 1 };
  const r = evaluateLocalAssignment({
    taskType: 'READ', estimateTokens: 6000, fileCount: 1, checkpoint,
    model: { servingContext: 8192, hasCleanPassForTask: true },
  });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.tier, 'A');
  assert.equal(r.timeout_ms, 300_000);
  assert.equal(r.timeout_kind, 'default');
  assert.deepEqual(r.checkpoint, checkpoint);
  assert.equal(r.checkpoint_sha256.length, 64);
  assert.ok(/^[a-f0-9]{64}$/.test(r.checkpoint_sha256));
  // CODING/REPAIR get the exception timeout only with clean evidence.
  const coding = evaluateLocalAssignment({
    taskType: 'CODING', estimateTokens: 12000, fileCount: 2, checkpoint,
    model: { servingContext: 16384, hasCleanPassForTask: true },
  });
  assert.equal(coding.ok, true);
  assert.equal(coding.timeout_ms, 600_000);
});

test('WS655A policy fail-closed: oversize requires split, context mismatch, missing evidence, unknown task', () => {
  const big = evaluateLocalAssignment({
    taskType: 'RESEARCH', estimateTokens: 50000, fileCount: 2,
    model: { servingContext: 8192, hasCleanPassForTask: true },
  });
  assert.equal(big.ok, false);
  assert.equal(big.reason, 'REQUIRES_SPLIT');
  const mismatch = evaluateLocalAssignment({
    taskType: 'READ', estimateTokens: 3000, fileCount: 1,
    model: { servingContext: 4096, hasCleanPassForTask: true },
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'CONTEXT_MISMATCH');
  const noEvidence = evaluateLocalAssignment({
    taskType: 'TESTING', estimateTokens: 4000, fileCount: 1,
    model: { servingContext: 8192, hasCleanPassForTask: false },
  });
  assert.equal(noEvidence.reason, 'INSUFFICIENT_EVIDENCE');
  assert.equal(evaluateLocalAssignment({ taskType: 'WIZARDRY', estimateTokens: 100, model: { servingContext: 99999, hasCleanPassForTask: true } }).ok, false);
  // Policy constants themselves: no auto-grow, bounded redispatch, local is last resort.
  assert.equal(POLICY.autoGrowContext, false);
  assert.equal(POLICY.maxRedispatches, 1);
  assert.equal(POLICY.lastResortAfterHostedFree, true);
  assert.equal(POLICY.defaultTimeoutMs, 300_000);
  assert.equal(POLICY.exceptionTimeoutMs, 600_000);
});

test('WS655A timeout evidence: recorded latencies vs the 5-minute default and 10-minute exception', () => {
  const bench = JSON.parse(fs.readFileSync(path.join(PC, 'benchmark-results.json'), 'utf8'));
  const rows = bench.rows;
  assert.equal(rows.length, 53);
  const timedOut = rows.filter((r) => r.timed_out);
  assert.ok(timedOut.length >= 7);
  for (const r of timedOut) assert.ok(r.latency_ms >= 300_000, `${r.ref} ${r.task} timeout latency`);
  // Every clean pass finished within the default budget.
  for (const r of rows.filter((x) => x.pass_clean)) {
    assert.ok(r.latency_ms <= POLICY.defaultTimeoutMs, `${r.ref} ${r.task} clean pass exceeded default timeout`);
  }
  // The slowest clean pass still fits the default: k2 CODING retry at 163s is the max coding clean.
  const codingClean = rows.filter((r) => r.pass_clean && (r.task === 'CODING' || r.task === 'REPAIR'));
  assert.ok(codingClean.length >= 2);
  assert.ok(Math.max(...codingClean.map((r) => r.latency_ms)) <= POLICY.defaultTimeoutMs);
});

test('WS655A hosted FREE gate: zero price alone never admits; all six criteria required', () => {
  const priceOnly = evaluateHostedFreeEligibility({ priceZeroPublished: true });
  assert.equal(priceOnly.ok, false);
  assert.deepEqual(priceOnly.missing.sort(), [
    'opencode_compatible', 'privacy_reviewed', 'tool_calling_verified', 'unique_identity_known'.replace('unique', 'upstream'), 'usage_limits_known',
  ].sort());
  const full = evaluateHostedFreeEligibility({
    priceZeroPublished: true, usageLimitsKnown: true, toolCallingVerified: true,
    upstreamIdentityKnown: true, privacyReviewed: true, opencodeCompatible: true,
  });
  assert.equal(full.ok, true);
  assert.equal(full.authorization.decision, 'NOT_GRANTED');
  // sha helper import sanity (streaming hash used by identity builder).
  assert.equal(typeof sha256FileStreaming, 'function');
});
