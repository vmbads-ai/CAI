// WS797: controlled self-improvement gate — learn VERIFIED only, measured
// benefit, separate branch, regression green, promotion approval, fail-closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateImprovementProposal } from '../adaptive-experience.mjs';

const SHA = 'a'.repeat(64);
const verified = (n) => Array.from({ length: n }, (_, i) => ({
  taskType: 'CODING', quality: 'VERIFIED', evidenceSha256: SHA, outcome: 'DONE_VERIFIED', at: `2026-12-2${i}T00:00:00Z`,
}));
const good = {
  task_type: 'CODING', branch: 'cai/ws797-controlled-improvement-01', touches: [],
  baseline: { tokens: 10000, duration_ms: 60000, operations: 5 },
  after: { tokens: 6000, duration_ms: 40000, operations: 3 },
  regression_tests: { passed: 1083, failed: 0 }, rollback: 'revert commit',
};

test('ws797 promotable only with approval_ref; without it stops at approval gate', () => {
  const ready = evaluateImprovementProposal(verified(3), good);
  assert.equal(ready.status, 'READY_FOR_PROMOTION_APPROVAL');
  assert.equal(ready.promotable, false);
  assert.equal(ready.grants_authorization, false);
  assert.equal(ready.deltas.tokens.delta_pct, -40);
  const ok = evaluateImprovementProposal(verified(3), { ...good, promotion_approval_ref: 'owner-2026-12-24' });
  assert.equal(ok.status, 'PROMOTABLE');
  assert.equal(ok.promotable, true);
});

test('ws797 learns only VERIFIED: infra/quota and REPORTED never count', () => {
  const entries = [
    ...verified(2),
    { taskType: 'CODING', quality: 'VERIFIED', evidenceSha256: SHA, outcome_class: 'infra' },
    { taskType: 'CODING', quality: 'REPORTED', evidenceSha256: null },
    { taskType: 'OTHER', quality: 'VERIFIED', evidenceSha256: SHA },
  ];
  const r = evaluateImprovementProposal(entries, { ...good, promotion_approval_ref: 'x' });
  assert.equal(r.status, 'DEFER');
  assert.ok(r.reasons.includes('INSUFFICIENT_VERIFIED_SAMPLES'));
  assert.equal(r.verified_samples, 2);
  assert.equal(r.excluded_infra, 1);
  assert.equal(r.excluded_unverified, 1);
});

test('ws797 fail-closed: self-grant, master branch, red regression, no benefit, owner touches', () => {
  const e = verified(5);
  assert.equal(evaluateImprovementProposal(e, { ...good, auto_promote: true }).status, 'BLOCKED');
  assert.ok(evaluateImprovementProposal(e, { ...good, branch: 'master' }).reasons.includes('SEPARATE_BRANCH_REQUIRED'));
  assert.ok(evaluateImprovementProposal(e, { ...good, regression_tests: { passed: 10, failed: 1 } }).reasons.includes('REGRESSION_TESTS_NOT_GREEN'));
  assert.ok(evaluateImprovementProposal(e, { ...good, after: { tokens: 10000 } }).reasons.includes('NO_MEASURED_BENEFIT'));
  assert.ok(evaluateImprovementProposal(e, { ...good, after: { tokens: 5000, duration_ms: 90000 } }).reasons.includes('METRIC_REGRESSION_OVER_10PCT'));
  const owner = evaluateImprovementProposal(e, { ...good, touches: ['protected_trio'], promotion_approval_ref: 'x' });
  assert.equal(owner.status, 'OWNER');
  assert.equal(owner.promotable, false);
});
