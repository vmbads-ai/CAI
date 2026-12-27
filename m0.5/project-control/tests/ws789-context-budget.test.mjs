import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateContextBudget, contextBudgetFor } from '../capability-profile.mjs';
import { validateLocalTaskInput, buildLocalTaskPreview } from '../local-task-intake.mjs';

test('WS789 budget caps by task class/kind', () => {
  assert.equal(contextBudgetFor('VERY_LIGHT'), 4000);
  assert.equal(contextBudgetFor('HEAVY'), 32000);
  assert.equal(contextBudgetFor(null, 'plan'), 16000);
  assert.equal(contextBudgetFor(null, 'general'), 8000);
});
test('WS789 gate fail-closed: above cap, exceeded, raw history, bad refs', () => {
  assert.equal(evaluateContextBudget({}, { taskClass: 'LIGHT', estimatedTokens: 100 }).ok, true);
  assert.ok(evaluateContextBudget({ max_tokens: 99999 }, { taskClass: 'LIGHT' }).reasons.includes('MAX_TOKENS_ABOVE_CLASS_CAP'));
  assert.ok(evaluateContextBudget({}, { taskClass: 'VERY_LIGHT', estimatedTokens: 4001 }).reasons.includes('CONTEXT_BUDGET_EXCEEDED'));
  assert.ok(evaluateContextBudget({ raw_history: true }, {}).reasons.includes('RAW_HISTORY_NOT_ALLOWED'));
  assert.ok(evaluateContextBudget({ kb_refs: ['../secret'] }, {}).reasons.includes('BAD_KB_REFS'));
  assert.ok(evaluateContextBudget({ evidence_refs: [{ ref: 'docs/x.md', hash: 'zz' }] }, {}).reasons.includes('BAD_EVIDENCE_REFS'));
  assert.ok(evaluateContextBudget({ kb_refs: Array(9).fill('a.md') }, {}).reasons.includes('BAD_KB_REFS'));
});
test('WS789 intake packet delta hash, memory no authority, VERIFIED only', () => {
  const r = validateLocalTaskInput({
    task_id: 'ws789-t1', description: 'sua loi nho', acceptance: 'test pass', task_class: 'LIGHT',
    context_budget: { kb_refs: ['reports/CAI-KNOWLEDGE-BASE/03-CURRENT-STATE.md'],
      evidence_refs: [{ ref: 'docs/WS788-EVIDENCE.md', hash: '7c204486' }],
      cache_keys: ['census:7c204486'] },
  });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const pkt = r.task.context_packet;
  assert.equal(pkt.budget_tokens, 8000);
  assert.match(pkt.objective_sha256, /^[0-9a-f]{64}$/);
  assert.equal(pkt.raw_history_allowed, false);
  assert.equal(pkt.memory_authority, false);
  assert.equal(pkt.learn_from, 'VERIFIED_ONLY');
  const preview = buildLocalTaskPreview(r.task);
  assert.equal(preview.task.context_packet.budget_tokens, 8000);
});
test('WS789 intake rejects oversized context and raw history declaration', () => {
  const big = validateLocalTaskInput({
    task_id: 'ws789-t2', description: 'x'.repeat(9000), acceptance: 'y'.repeat(9000), task_class: 'VERY_LIGHT',
  });
  assert.equal(big.ok, false);
  assert.ok(big.errors.some(e => e.code === 'CONTEXT_BUDGET_FAILED'));
  const raw = validateLocalTaskInput({
    task_id: 'ws789-t3', description: 'a', acceptance: 'b', context_budget: { raw_history: true },
  });
  assert.equal(raw.ok, false);
});
test('WS789 packet smaller than raw history baseline (measured)', () => {
  // Baseline: pasting 20k chars history+log ~5000 tokens est.
  // Delta packet JSON for same task stays under 1k chars.
  const r = validateLocalTaskInput({ task_id: 'ws789-t4', description: 'viec nho', acceptance: 'xong', task_class: 'LIGHT' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const packetChars = JSON.stringify(r.task.context_packet).length;
  assert.ok(packetChars < 1000, `packet ${packetChars} chars`);
  assert.ok(r.task.context_packet.estimated_tokens < 100);
});
