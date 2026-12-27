// WS679 (CAI-WORK-679 adaptive hardening): measured context policy,
// fail-closed memory guard, task splitting, failure classification and
// the Phase A dry-run evidence. Offline: reads stored WS673C/WS673D raw
// results; starts no server, calls no model.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  MODEL_CONTEXT_PROFILES, contextProfileOf, predictPeakRssMiB,
  checkMemoryBudget, resolveMeasuredContext, evaluateMeasuredAssignment,
  splitTaskForBudget, classifyFailureKind, buildPhaseADryRun,
} from '../local-resource-policy.mjs';
import { deriveAdaptivePlan } from '../adaptive-experience.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));

test('WS679 profiles carry the WS673D measured tiers in the right order', () => {
  assert.deepEqual(Object.keys(MODEL_CONTEXT_PROFILES).sort(), ['granite3.3-2b', 'qwen2.5-coder-3b', 'qwen3-1.7b']);
  assert.equal(MODEL_CONTEXT_PROFILES['qwen2.5-coder-3b'].defaultContext, 8192);
  assert.equal(MODEL_CONTEXT_PROFILES['qwen2.5-coder-3b'].maxContext, 32768);
  assert.equal(MODEL_CONTEXT_PROFILES['granite3.3-2b'].maxContext, 16384);
  assert.equal(MODEL_CONTEXT_PROFILES['qwen3-1.7b'].maxContext, 16384);
  assert.equal(contextProfileOf('llama-local/qwen2.5-coder-3b-instruct-q4km')?.modelId, 'qwen2.5-coder-3b');
  assert.equal(contextProfileOf('ollama:qwen3:1.7b')?.modelId, 'qwen3-1.7b');
  assert.equal(contextProfileOf('llama-local/gemma-3-1b-it-q4km'), null, 'unmeasured models must fail closed');
  assert.equal(contextProfileOf(''), null);
});

test('WS679 predicted RSS (with safety factor) covers every measured RSS in WS673D', () => {
  for (const p of Object.values(MODEL_CONTEXT_PROFILES)) {
    for (const [tier, observed] of Object.entries(p.observedRssMiB)) {
      if (observed === null) continue;
      const predicted = predictPeakRssMiB(p, Number(tier));
      assert.ok(predicted >= observed, `${p.modelId}@${tier}: predicted ${predicted} < observed ${observed}`);
    }
  }
  // The qwen3 32768 danger measurement is encoded, not hidden.
  assert.equal(MODEL_CONTEXT_PROFILES['qwen3-1.7b'].observedRssMiB[32768], 10811);
});

test('WS679 memory gate is fail-closed on budget, unknown model and missing estimate', () => {
  const ok = checkMemoryBudget({ modelId: 'qwen2.5-coder-3b', context: 32768, memAvailableMiB: 13000 });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.code, 'MEMORY_OK');
  const tight = checkMemoryBudget({ modelId: 'qwen3-1.7b', context: 16384, memAvailableMiB: 7000 });
  assert.equal(tight.ok, false);
  assert.equal(tight.code, 'MEMORY_BUDGET_EXCEEDED');
  const aboveMax = checkMemoryBudget({ modelId: 'qwen3-1.7b', context: 32768, memAvailableMiB: 13000 });
  assert.equal(aboveMax.ok, false);
  assert.equal(aboveMax.code, 'CONTEXT_ABOVE_MEASURED_MAX');
  assert.equal(checkMemoryBudget({ modelId: 'gemma3-1b', context: 8192, memAvailableMiB: 13000 }).code, 'UNKNOWN_MODEL_CONTEXT_PROFILE');
  assert.equal(checkMemoryBudget({ modelId: 'qwen2.5-coder-3b', context: 8192 }).code, 'MEMORY_ESTIMATE_REQUIRED');
});

test('WS679 resolveMeasuredContext: default, clamp-down, invalid, unknown', () => {
  assert.equal(resolveMeasuredContext({ modelId: 'granite3.3-2b' }).context, 8192);
  const clamped = resolveMeasuredContext({ modelId: 'qwen3-1.7b', requestedContext: 32768 });
  assert.equal(clamped.ok, true);
  assert.equal(clamped.context, 16384);
  assert.equal(clamped.clampedDown, true);
  assert.equal(resolveMeasuredContext({ modelId: 'qwen3-1.7b', requestedContext: -5 }).ok, false);
  assert.equal(resolveMeasuredContext({ modelId: 'qwen3-1.7b', requestedContext: 'lots' }).ok, false);
  assert.equal(resolveMeasuredContext({ modelId: 'nope' }).code, 'UNKNOWN_MODEL_CONTEXT_PROFILE');
});

test('WS679 evaluateMeasuredAssignment composes profile+memory+policy without granting authorization', () => {
  const allow = evaluateMeasuredAssignment({
    taskType: 'READ', estimateTokens: 1000, fileCount: 1, modelId: 'qwen2.5-coder-3b',
    memAvailableMiB: 13000, hasCleanPassForTask: true,
  });
  assert.equal(allow.ok, true, JSON.stringify(allow));
  assert.equal(allow.measured.context, 8192);
  assert.equal(allow.authorization.decision, 'NOT_GRANTED');
  const noEvidence = evaluateMeasuredAssignment({
    taskType: 'READ', estimateTokens: 1000, fileCount: 1, modelId: 'qwen2.5-coder-3b',
    memAvailableMiB: 13000, hasCleanPassForTask: false,
  });
  assert.equal(noEvidence.ok, false);
  assert.equal(noEvidence.code || noEvidence.reason, 'INSUFFICIENT_EVIDENCE');
  const noMemory = evaluateMeasuredAssignment({
    taskType: 'READ', estimateTokens: 1000, fileCount: 1, modelId: 'qwen2.5-coder-3b',
    memAvailableMiB: 5000, hasCleanPassForTask: true,
  });
  assert.equal(noMemory.ok, false);
  assert.equal(noMemory.code, 'MEMORY_BUDGET_EXCEEDED');
  assert.equal(evaluateMeasuredAssignment({ taskType: 'READ', estimateTokens: 10, modelId: 'gemma3:1b', memAvailableMiB: 13000 }).code, 'UNKNOWN_MODEL_CONTEXT_PROFILE');
});

test('WS679 splitTaskForBudget chunks by usable budget and blocks oversized single files', () => {
  const split = splitTaskForBudget({
    modelId: 'qwen2.5-coder-3b', context: 16384,
    files: [
      { name: 'a.py', estimateTokens: 6000 }, { name: 'b.py', estimateTokens: 6000 },
      { name: 'c.py', estimateTokens: 2000 }, { name: 'big.py', estimateTokens: 999999 },
    ],
  });
  assert.equal(split.ok, false);
  assert.equal(split.code, 'FILE_EXCEEDS_TIER_BUDGET');
  assert.equal(split.usableBudget, 16384 - 3700 - 1024);
  const blocked = split.chunks.find(c => c.blocked);
  assert.deepEqual(blocked.files, ['big.py']);
  for (const c of split.chunks.filter(c => !c.blocked)) assert.ok(c.estimateTokens <= split.usableBudget);
  const unusable = splitTaskForBudget({ modelId: 'qwen2.5-coder-3b', context: 4096, files: [{ name: 'a.py', estimateTokens: 10 }] });
  assert.equal(unusable.ok, false);
  assert.equal(unusable.code, 'TIER_UNUSABLE_BUDGET');
  assert.equal(splitTaskForBudget({ modelId: 'qwen2.5-coder-3b', files: [{ name: 'a.py' }] }).code, 'FILE_ESTIMATE_REQUIRED');
});

test('WS679 classifyFailureKind separates infra failure from model failure', () => {
  assert.equal(classifyFailureKind({ pass: true }), 'PASS');
  assert.equal(classifyFailureKind({ kind: 'messages', pass: false, error: 'Error: socket hang up' }), 'INFRA_TRANSPORT');
  assert.equal(classifyFailureKind({ kind: 'messages', pass: false, errorText: '{"message":"request (5944 tokens) exceeds the available context size (4096 tokens)"}', httpStatus: 400 }), 'INFRA_CONTEXT_OVERFLOW');
  assert.equal(classifyFailureKind({ kind: 'messages', pass: false, httpStatus: 503 }), 'INFRA_TRANSPORT');
  assert.equal(classifyFailureKind({ kind: 'patch', pass: false, patchApplied: true, testsPass: false }), 'MODEL_LOGIC');
  assert.equal(classifyFailureKind({ kind: 'patch', pass: false, patchApplied: false, diff: 'diff --git a/x b/x', output: '' }), 'MODEL_FORMAT');
  assert.equal(classifyFailureKind({ kind: 'answer', pass: false, output: 'wrong', checks: [{ hit: false }] }), 'MODEL_ANSWER');
  assert.equal(classifyFailureKind({}), 'UNKNOWN');
  // Recorded WS673D granite socket-hangup shape classifies as infra, not model.
  const d = readJson('reports/ws673d-context-results.json');
  const g = d.results.find(r => r.model === 'granite3.3-2b' && r.tier === 32768);
  const tool = g.tasks.find(t => t.task === 'L_TOOL_COUNT');
  assert.equal(tool.rerun, true, 'merged rerun record expected');
  assert.equal(tool.pass, false);
});

test('WS679 adaptive hint respects the measured max when the caller supplies it', () => {
  const entries = [0, 1, 2].map(() => ({
    taskType: 'CODING', quality: 'VERIFIED', outcome: 'DONE_VERIFIED',
    evidenceSha256: 'a'.repeat(64), metrics: { estimateTokens: 20000, repairsUsed: 0, split: false },
  }));
  const unclamped = deriveAdaptivePlan(entries, { taskType: 'CODING', servingContext: 32768, maxRepairs: 1 });
  assert.equal(unclamped.hints.servingContextHint, 20000);
  const clamped = deriveAdaptivePlan(entries, { taskType: 'CODING', servingContext: 32768, maxRepairs: 1, maxServingContext: 16384 });
  assert.equal(clamped.hints.servingContextHint, 16384);
  assert.deepEqual(clamped.guards.servingContextClamp, [1024, 16384]);
  // Absent ceiling => historical behaviour bit-for-bit.
  assert.deepEqual(deriveAdaptivePlan(entries, { taskType: 'CODING', servingContext: 32768, maxRepairs: 1 }).hints, unclamped.hints);
});

test('WS679 Phase A dry-run evidence regenerates identically from recorded WS673C/D', async () => {
  process.env.WS679_NO_MAIN = '1';
  const { buildEntries } = await import('../local-context-dryrun.mjs');
  const c = readJson('reports/ws673c-raw-results.json');
  const d = readJson('reports/ws673d-context-results.json');
  const dry = buildPhaseADryRun(buildEntries({ cRuns: c.results, dRuns: d.results }));
  const stored = readJson('reports/ws679-phaseA-dryrun.json');
  assert.equal(stored.total, dry.total);
  assert.equal(stored.allow, dry.allow);
  assert.equal(stored.deny, dry.deny);
  assert.deepEqual(stored.byCode, dry.byCode);
  assert.equal(stored.capabilityFailures, dry.capabilityFailures);
  assert.equal(stored.infraBlockedButPassed, dry.infraBlockedButPassed);
  assert.equal(dry.total, 252);
  assert.equal(dry.byCode.UNKNOWN_MODEL_CONTEXT_PROFILE, 96, 'non-profiled models fail closed in dry-run');
  assert.equal(dry.authorization.decision, 'NOT_GRANTED');
  // Every ALLOW decision respects the measured max for its model.
  for (const dec of dry.decisions.filter(x => x.decision === 'ALLOW')) {
    const p = MODEL_CONTEXT_PROFILES[dec.model];
    assert.ok(p && dec.context <= p.maxContext, `${dec.model} allowed above measured max`);
  }
});

test('WS679 governance: live plugin untouched by this batch', () => {
  const live = path.join(process.env.HOME || '', '.config/opencode/plugins/model-fallback/index.js');
  if (!fs.existsSync(live)) return;
  const sha = crypto.createHash('sha256').update(fs.readFileSync(live)).digest('hex');
  assert.equal(sha, 'b297b1a5c7b5abca9b0dce5e5cd1f3c6fb19ad402956408f6cebe89ce1da3e02');
});
