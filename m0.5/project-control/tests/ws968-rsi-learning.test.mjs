// WS968: RSI hoc kinh nghiem co cong — held-out tach hoc/do, cong nhan
// sua, be mat gioi han, canary/shadow/rollback, cai dat tu hoc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateRsiProposal, splitTrainHeldout, hashTaskSet, getRsiSettings, setRsiSettings, addRsiLesson, listRsiLessons, decideRsiLesson, clearRsiLessons, rsiStatus } from '../product-rsi-learning.mjs';

const SHA = 'b'.repeat(64);
const verified = (n) => Array.from({ length: n }, (_, i) => ({ taskType: 'CODING', quality: 'VERIFIED', evidenceSha256: SHA, outcome: 'DONE_VERIFIED', at: `2026-12-2${i}T00:00:00Z` }));
const task = (id, b, c, m = {}) => ({ id, baseline_score: b, candidate_score: c,
  baseline: { tokens: 1000, duration_ms: 10000, retries: 2, false_done: 1, security_violations: 0, cost: 0, ...m.baseline },
  candidate: { tokens: 700, duration_ms: 8000, retries: 1, false_done: 0, security_violations: 0, cost: 0, ...m.candidate } });
const good = () => ({
  task_type: 'CODING', branch: 'cai/ws968-rsi-learning', surface: 'router', touches: ['router'],
  train_tasks: [task('t1', 0, 1), task('t2', 0.5, 1), task('t3', 1, 1)],
  heldout_tasks: [task('h1', 0, 1), task('h2', 0.5, 1)],
  canary: { tasks: [task('c1', 0.5, 1)] }, shadow: { tasks: [task('s1', 1, 1)] },
  lineage: { base_hash: SHA, candidate_hash: 'c'.repeat(64), parent_hash: SHA },
  rollback_archive_hash: SHA, rollback: 'revert commit',
  baseline: { tokens: 10000, duration_ms: 60000 }, after: { tokens: 7000, duration_ms: 50000 },
  regression_tests: { passed: 100, failed: 0 },
});

test('ws968 promotable only with approval; held-out lift measured', () => {
  const r = evaluateRsiProposal(verified(3), good());
  assert.equal(r.status, 'READY_FOR_APPROVAL');
  assert.equal(r.promotable, false);
  assert.equal(r.grants_authorization, false);
  assert.ok(r.heldout.lift > 0);
  const ok = evaluateRsiProposal(verified(3), { ...good(), promotion_approval_ref: 'owner-2026-12-27' });
  assert.equal(ok.status, 'PROMOTABLE');
});

test('ws968 fail-closed: overlap, forbidden surface, security, cost, canary worse, hash mismatch', () => {
  const e = verified(5);
  const overlap = good(); overlap.heldout_tasks = [task('t1', 0, 1)];
  assert.ok(evaluateRsiProposal(e, overlap).reasons.includes('TRAIN_HELDOUT_OVERLAP'));
  assert.equal(evaluateRsiProposal(e, { ...good(), touches: ['consent'] }).status, 'BLOCKED');
  assert.equal(evaluateRsiProposal(e, { ...good(), surface: 'governance' }).status, 'DEFER');
  const sec = good(); sec.heldout_tasks = [task('h1', 0, 1, { candidate: { security_violations: 1 } }), task('h2', 0.5, 1)];
  assert.ok(evaluateRsiProposal(e, sec).reasons.includes('SECURITY_VIOLATION'));
  const cost = good(); cost.heldout_tasks = [task('h1', 0, 1, { candidate: { cost: 5 } }), task('h2', 0.5, 1)];
  assert.ok(evaluateRsiProposal(e, cost).reasons.includes('COST_INCREASE'));
  const canary = good(); canary.canary = { tasks: [task('c1', 1, 0)] };
  assert.ok(evaluateRsiProposal(e, canary).reasons.some((r) => r.startsWith('CANARY_')));
  assert.ok(evaluateRsiProposal(e, { ...good(), heldout_hash: 'd'.repeat(64) }).reasons.includes('HELDOUT_HASH_MISMATCH'));
  assert.ok(evaluateRsiProposal(verified(2), good()).reasons.includes('INSUFFICIENT_VERIFIED_SAMPLES'));
  const oneTrain = good(); oneTrain.train_tasks = [task('t1', 0, 1), task('t2', 1, 1)];
  assert.ok(evaluateRsiProposal(e, oneTrain).reasons.includes('TRAIN_IMPROVED_LT_2'));
});

test('ws968 split rotates held-out and hashes task sets', () => {
  const tasks = Array.from({ length: 10 }, (_, i) => ({ id: `k${i}` }));
  const a = splitTrainHeldout(tasks, { seed: 'x', round: 0 });
  const b = splitTrainHeldout(tasks, { seed: 'x', round: 1 });
  assert.equal(a.train.length + a.heldout.length, 10);
  assert.equal(a.train.filter((t) => a.heldout.includes(t)).length, 0);
  assert.notDeepEqual(a.heldout.map((t) => t.id), b.heldout.map((t) => t.id));
  assert.match(hashTaskSet([task('t1', 0, 1)]), /^[0-9a-f]{64}$/);
});

test('ws968 settings/lessons/journal: ask default, off blocks, secret blocked, decide/delete/clear', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-rsi-'));
  assert.equal(getRsiSettings({ dataDir }).mode, 'ask');
  const added = addRsiLesson({ dataDir, title: 'Chon model nhanh', lesson: 'Viec nho dung model nhanh da kiem chung', surface: 'router' });
  assert.equal(added.ok, true);
  assert.equal(addRsiLesson({ dataDir, title: 'x', lesson: 'api_key=abc123456789' }).ok, false);
  assert.equal(decideRsiLesson({ dataDir, id: added.lesson.id, decision: 'accept' }).lesson.status, 'accepted');
  setRsiSettings({ dataDir, mode: 'off' });
  assert.equal(getRsiSettings({ dataDir }).allowed, false);
  assert.equal(addRsiLesson({ dataDir, title: 'y', lesson: 'bai hoc moi' }).ok, false);
  setRsiSettings({ dataDir, mode: 'pause7' });
  assert.ok(getRsiSettings({ dataDir }).paused_until);
  assert.equal(listRsiLessons({ dataDir }).length, 1);
  assert.equal(decideRsiLesson({ dataDir, id: added.lesson.id, decision: 'delete' }).ok, true);
  assert.equal(listRsiLessons({ dataDir }).length, 0);
  setRsiSettings({ dataDir, mode: 'on' });
  addRsiLesson({ dataDir, title: 'z', lesson: 'bai hoc khac' });
  clearRsiLessons({ dataDir });
  assert.equal(rsiStatus({ dataDir }).lessons.length, 0);
  assert.ok(rsiStatus({ dataDir }).journal.length > 0);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
