import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReuseGate } from '../capability-profile.mjs';
import { validateLocalTaskInput } from '../local-task-intake.mjs';

const surveyed = ['capability-profile.mjs', 'local-task-intake.mjs'];
test('WS787 REUSE/EXTEND pass with survey', () => {
  assert.equal(evaluateReuseGate({ decision: 'REUSE', existing_surveyed: surveyed }).ok, true);
  assert.equal(evaluateReuseGate({ decision: 'EXTEND', existing_surveyed: surveyed, extend_target: 'capability-profile.mjs' }).ok, true);
});
test('WS787 fail-closed: no survey, bad decision, extend unsurveyed', () => {
  assert.equal(evaluateReuseGate({ decision: 'REUSE' }).ok, false);
  assert.equal(evaluateReuseGate({ decision: 'MAYBE', existing_surveyed: surveyed }).ok, false);
  const r = evaluateReuseGate({ decision: 'EXTEND', existing_surveyed: surveyed, extend_target: 'nope.mjs' });
  assert.equal(r.ok, false); assert.ok(r.reasons.includes('EXTEND_TARGET_NOT_SURVEYED'));
});
test('WS787 NEW needs gap/why/benefit/cost/risk; owner-gated defers', () => {
  const base = { decision: 'NEW', existing_surveyed: surveyed, gap: 'g', why_not_extend: 'w', benefit: 'b', cost: 'c', risk: 'r' };
  assert.equal(evaluateReuseGate(base).ok, true);
  assert.equal(evaluateReuseGate({ ...base, gap: '' }).ok, false);
  const gated = evaluateReuseGate({ ...base, owner_gated: true });
  assert.equal(gated.ok, false); assert.ok(gated.reasons.includes('OWNER_GATED_DEFER'));
});
test('WS787 DEFER needs condition', () => {
  assert.equal(evaluateReuseGate({ decision: 'DEFER', existing_surveyed: surveyed }).ok, false);
  assert.equal(evaluateReuseGate({ decision: 'DEFER', existing_surveyed: surveyed, defer_condition: 'Owner duyet D2' }).ok, true);
});
test('WS787 intake accepts valid reuse_gate, rejects invalid', () => {
  const task = { task_id: 'ws787-t1', description: 'them module', acceptance: 'gate pass' };
  const ok = validateLocalTaskInput({ ...task, reuse_gate: { decision: 'EXTEND', existing_surveyed: surveyed, extend_target: 'capability-profile.mjs' } });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.task.reuse_gate.decision, 'EXTEND');
  const bad = validateLocalTaskInput({ ...task, reuse_gate: { decision: 'NEW', existing_surveyed: surveyed } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some(e => e.code === 'REUSE_GATE_FAILED'));
  const none = validateLocalTaskInput(task);
  assert.equal(none.ok, true, JSON.stringify(none.errors));
  assert.equal(none.task.reuse_gate, null);
});
