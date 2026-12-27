import test from 'node:test';
import assert from 'node:assert/strict';
import { adaptModelResult, createModelAdapterExecutor, mapTaskToRuntimeItem } from '../model-adapter.mjs';

test('1. COMPLETED with evidence is preserved', () => {
  const r = adaptModelResult({ ok: true, version:'cai-result-v1', evidence: ['e1'], note: 'ok' }, { taskId: 'T1' });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'COMPLETED');
  assert.deepEqual(r.evidence, ['e1']);
  assert.equal(r.task_id, 'T1');
  assert.equal(r.unknown, false);
  assert.equal(r.blocked, false);
});

test('2. COMPLETED missing evidence does not become DONE', () => {
  const r = adaptModelResult({ ok: true, version:'cai-result-v1', evidence: [], note: 'nope' }, { taskId: 'T2' });
  assert.equal(r.ok, false);
  assert.notEqual(r.status, 'COMPLETED');
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.reason, 'MISSING_EVIDENCE');
  assert.equal(r.unknown, true);
});

test('3. BLOCKED is preserved', () => {
  const r = adaptModelResult({ ok: false, blocked: true, reason: 'BLOCKED', evidence: [] }, { taskId: 'T3' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'BLOCKED');
  assert.equal(r.blocked, true);
  assert.equal(r.unknown, false);
  assert.equal(r.nextState, 'BLOCKED');
});

test('4. UNKNOWN is preserved', () => {
  const r = adaptModelResult({ ok: false, unknown: true, reason: 'UNKNOWN_X', evidence: [] }, { taskId: 'T4' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.unknown, true);
  assert.equal(r.blocked, false);
  assert.notEqual(r.nextState, 'DONE_VERIFIED');
  assert.notEqual(r.nextState, 'READY');
});

test('5. FAILED is preserved', () => {
  const r = adaptModelResult({ ok: false, reason: 'FAILED_X', evidence: [] }, { taskId: 'T5' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'FAILED');
  assert.equal(r.unknown, false);
  assert.equal(r.blocked, false);
  assert.equal(r.nextState, 'READY');
});

test('6. Timeout fails closed as UNKNOWN', () => {
  const r = adaptModelResult({ ok: false, unknown: true, reason: 'TIMEOUT', evidence: [] }, { taskId: 'T6' });
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'TIMEOUT');
});

test('7. Unparseable output fails closed', () => {
  const r = adaptModelResult(null, { taskId: 'T7' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.reason, 'UNPARSEABLE_RESULT');
  assert.equal(r.unknown, true);
});

test('8. Executor exception fails closed', async () => {
  const exec = createModelAdapterExecutor({ runtimeExecutor: async () => { throw new Error('boom'); } });
  const r = await exec({ task_id: 'T8', title: 't' }, {}, {});
  assert.equal(r.ok, false);
  assert.equal(r.status, 'UNKNOWN');
  assert.equal(r.reason, 'EXECUTOR_EXCEPTION');
  assert.equal(r.task_id, 'T8');
});

test('9. Task-to-runtime input mapping', async () => {
  let seen;
  const exec = createModelAdapterExecutor({ runtimeExecutor: async (item) => { seen = item; return { ok: true, version:'cai-result-v1', evidence: ['ev'] }; } });
  const task = { task_id: 'T9', title: 'Title', task_class: 'LIGHT', acceptance_criteria: 'AC', description: 'desc' };
  const r = await exec(task, { leaseId: 'L1' }, { owner: 'o' });
  assert.equal(seen.id, 'T9');
  assert.equal(seen.title, 'Title');
  assert.equal(seen.kind, 'LIGHT');
  assert.equal(seen.acceptance, 'AC');
  assert.equal(seen.description, 'desc');
  assert.equal(r.status, 'COMPLETED');
});

test('10. Runtime-to-coordinator result mapping includes required fields', () => {
  const r = adaptModelResult({ ok: false, reason: 'FAILED_X', evidence: ['e'], outputs: [{x:1}] }, { taskId: 'T10' });
  assert.equal(r.task_id, 'T10');
  assert.deepEqual(r.evidence, ['e']);
  assert.deepEqual(r.outputs, [{x:1}]);
  assert.equal(typeof r.status, 'string');
  assert.equal(typeof r.ok, 'boolean');
});
