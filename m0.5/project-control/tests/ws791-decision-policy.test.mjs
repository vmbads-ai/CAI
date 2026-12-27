import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateDecisionPolicy } from '../capability-profile.mjs';
import { validateLocalTaskInput } from '../local-task-intake.mjs';

test('WS791 AUTO inside recorded authorization, never a grant', () => {
  const r = evaluateDecisionPolicy({ reversible: true, evidence_level: 'reported' }, { riskLevel: 'MEDIUM' });
  assert.equal(r.ok, true); assert.equal(r.route, 'AUTO');
  assert.equal(r.grants_authorization, false);
  assert.equal(evaluateDecisionPolicy({}, { riskLevel: 'LOW' }).route, 'AUTO');
});
test('WS791 CONSULT advisory delta for high/irreversible/unknown-cost/missing evidence', () => {
  for (const [decl, risk] of [
    [{ reversible: true, evidence_level: 'verified' }, 'HIGH'],
    [{ reversible: false, evidence_level: 'verified' }, 'LOW'],
    [{ reversible: true, evidence_level: 'reported', cost_class: 'UNKNOWN' }, 'LOW'],
    [{ reversible: true }, 'MEDIUM'],
  ]) {
    const r = evaluateDecisionPolicy(decl, { riskLevel: risk });
    assert.equal(r.route, 'CONSULT', JSON.stringify(r));
    assert.equal(r.consult_packet, 'delta_only');
    assert.ok(r.consult_advisory.includes('agy'));
  }
});
test('WS791 OWNER only money/legal/secret/privacy/otp/protected/D2/release/paid/critical', () => {
  for (const t of ['money','legal','secret','privacy','otp','protected_trio','d2_transport','release','paid','force_push','production','irreversible']) {
    assert.equal(evaluateDecisionPolicy({ touches: [t], reversible: true, evidence_level: 'verified' }, { riskLevel: 'LOW' }).route, 'OWNER', t);
  }
  assert.equal(evaluateDecisionPolicy({ cost_class: 'PAID' }, { riskLevel: 'LOW' }).route, 'OWNER');
  assert.equal(evaluateDecisionPolicy({ reversible: true, evidence_level: 'verified' }, { riskLevel: 'CRITICAL' }).route, 'OWNER');
});
test('WS791 fail-closed invalid/self-grant declaration', () => {
  assert.equal(evaluateDecisionPolicy({ route: 'AUTO' }, {}).ok, false);
  assert.equal(evaluateDecisionPolicy({ grants_authorization: true }, {}).route, 'BLOCKED');
  assert.equal(evaluateDecisionPolicy({ touches: ['whatever'] }, {}).ok, false);
  assert.equal(evaluateDecisionPolicy({ consult: ['chatgpt_relay'] }, { riskLevel: 'HIGH' }).ok, false);
});
test('WS791 intake computes route, rejects self-grant, metrics recorded', () => {
  const ok = validateLocalTaskInput({ task_id: 'ws791-t1', description: 'viec quan trong', acceptance: 'evidence',
    risk_level: 'HIGH', decision_policy: { reversible: true, evidence_level: 'verified', consult: ['agy','edison'] } });
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.equal(ok.task.decision_policy.route, 'CONSULT');
  assert.equal(ok.task.decision_policy.grants_authorization, false);
  assert.ok(ok.task.decision_policy.metrics_to_record.includes('owner_interventions'));
  const bad = validateLocalTaskInput({ task_id: 'ws791-t2', description: 'x', acceptance: 'y',
    decision_policy: { route: 'AUTO', auto_decide: true } });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some(e => e.code === 'DECISION_POLICY_FAILED'));
  const own = validateLocalTaskInput({ task_id: 'ws791-t3', description: 'x', acceptance: 'y',
    decision_policy: { touches: ['secret'], reversible: true, evidence_level: 'verified' } });
  assert.equal(own.task.decision_policy.route, 'OWNER');
});
