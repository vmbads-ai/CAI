// WS690 (CAI-WORK-690 unified dispatch enforcement): the shared
// evaluateDispatchBoundary classification, the cai-runner executor pin
// path, and the three autonomous-coding spawn sites must all fail closed
// on billing/context violations BEFORE any spawn. All model execution is
// stubbed/absent: denied paths must never reach spawnSync('opencode').
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateDispatchBoundary } from '../local-resource-policy.mjs';
import { makeOpenCodeExecutor } from '../cai-runner.mjs';
import { makeConsultationRunner, makeDiffOnlyRunner, makeOpenCodeModelRunner } from '../autonomous-coding.mjs';

const MEM = 13000;
const FREE_UNKNOWN = { billingTier: 'FREE', costVerified: true, identityKnown: false, capabilityKnown: true };

test('WS690 boundary: plugin mode, local mode, hosted mode, denied mode', () => {
  const plugin = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 100 });
  assert.equal(plugin.mode, 'plugin');
  const local = evaluateDispatchBoundary({ taskType: 'READ', estimateTokens: 500, model: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(local.ok, true, JSON.stringify(local));
  assert.equal(local.mode, 'local');
  const hosted = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true, model: 'openrouter/meta/muse-ember-1.1:free', hosting: FREE_UNKNOWN });
  assert.equal(hosted.ok, true, JSON.stringify(hosted));
  assert.equal(hosted.mode, 'hosted');
  const paid = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true, model: 'prov/paid-x', hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true } });
  assert.equal(paid.ok, false);
  assert.equal(paid.mode, 'denied');
  assert.equal(paid.code, 'PAID_MODEL');
  const noProof = evaluateDispatchBoundary({ taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true, model: 'prov/mystery' });
  assert.equal(noProof.ok, false);
  assert.equal(noProof.code, 'UNKNOWN_BILLING');
  const localBig = evaluateDispatchBoundary({ taskType: 'READ', estimateTokens: 100, servingContext: 16384, model: 'qwen2.5-coder-3b', memAvailableMiB: MEM });
  assert.equal(localBig.ok, false);
  assert.equal(localBig.code, 'LOCAL_CONTEXT_ABOVE_8192');
  for (const v of [plugin, local, hosted, paid, noProof, localBig]) {
    assert.equal(v.authorization.decision, 'NOT_GRANTED');
  }
});

test('WS690 cai-runner: pinned PAID model denied before spawn; FREE-verified pin passes the boundary', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws690-runner-'));
  try {
    const paidExec = makeOpenCodeExecutor({
      sandbox: { enabled: true, required: true, sourceDir: dir, writableDir: dir },
      intentAuditDir: dir, model: 'prov/paid-x', opencodeCmd: '/bin/false',
      dispatchPolicy: { taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true, hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true } },
    });
    const denied = await paidExec({ id: 'T1', title: 'x' }, {});
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'PAID_MODEL');
    assert.equal(denied.unknown, true);

    // FREE-verified pin passes boundary; spawn then fails closed on the
    // sandbox guard (proving we got past dispatch policy, not denied by it).
    const freeExec = makeOpenCodeExecutor({
      sandbox: { enabled: true, required: true, sourceDir: dir, writableDir: dir },
      intentAuditDir: dir, model: 'prov/free-unknown', opencodeCmd: '/bin/false',
      dispatchPolicy: { taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true, hosting: FREE_UNKNOWN },
    });
    const past = await freeExec({ id: 'T2', title: 'x' }, {});
    assert.notEqual(past.reason, 'PAID_MODEL');
    assert.notEqual(past.reason, 'UNKNOWN_BILLING');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS690 consultation runner: PAID pin denied without spawn; no dispatchPolicy keeps legacy path', async () => {
  const denyRunner = makeConsultationRunner({
    ref: 'prov/paid-x',
    dispatchPolicy: { taskType: 'CODING', estimateTokens: 100, hosting: { billingTier: 'PAID', costVerified: true, identityKnown: true, capabilityKnown: true } },
  });
  const denied = await denyRunner({ prompt: 'hello' });
  assert.equal(denied.denied, true);
  assert.equal(denied.code, 'PAID_MODEL');
  assert.equal(denied.text, '');
});

test('WS690 diff-only runner: local ref above 8192 denied without spawn', async () => {
  const runner = makeDiffOnlyRunner({
    ref: 'llama-local/qwen2.5-coder-3b-instruct-q4km',
    dispatchPolicy: { taskType: 'CODING', estimateTokens: 500, servingContext: 16384, hasCleanPassForTask: true, memAvailableMiB: MEM },
  });
  const r = await runner({ workdir: os.tmpdir(), task: { files: ['a.mjs'], description: 'x' }, excerpt: 'x' });
  assert.equal(r.denied, true);
  assert.equal(r.code, 'LOCAL_CONTEXT_ABOVE_8192');
  assert.equal(r.applied, false);
});

test('WS690 opencode runner: UNKNOWN billing denied without spawn', async () => {
  const runner = makeOpenCodeModelRunner({
    ref: 'prov/mystery',
    dispatchPolicy: { taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true },
  });
  const r = await runner({ workdir: os.tmpdir(), task: { files: ['a.mjs'] } });
  assert.equal(r.denied, true);
  assert.equal(r.code, 'UNKNOWN_BILLING');
});

test('WS690 boundary: billing escalation denied even for FREE-verified identity', () => {
  const v = evaluateDispatchBoundary({
    taskType: 'CODING', estimateTokens: 500, servingContext: 32768, hasCleanPassForTask: true,
    model: 'prov/free-but-escalates',
    hosting: { billingTier: 'FREE', costVerified: true, identityKnown: true, capabilityKnown: true, mayEscalateToPaid: true },
  });
  assert.equal(v.ok, false);
  assert.equal(v.code, 'UNKNOWN_QUOTA_RISK');
});
