// WS753: khuyến nghị routing theo telemetry vận hành thật (chỉ tư vấn).
// Đủ mẫu FREE -> chọn đúng theo success/duration/tokens/owner; thiếu mẫu
// -> INSUFFICIENT_SAMPLES; PAID/UNKNOWN bị loại; audit tamper fail-closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildTelemetryReport, buildRoutingRecommendation, sanitizeTelemetry, classifyOutcomeClass,
  EXECUTION_AUDIT_DIRNAME, ROUTING_MIN_SAMPLES_DEFAULT,
} from '../local-task-dispatch.mjs';
import { appendIntentRecord, appendResultRecord } from '../dispatch-intent-audit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
let seq = 0;

// Dựng execution-audit hợp lệ (hash-chain thật) với telemetry kiểm soát được.
function seedAudit(t, attempts) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws753-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'ws');
  fs.mkdirSync(workspace, { recursive: true });
  const dir = path.join(workspace, EXECUTION_AUDIT_DIRNAME);
  for (const a of attempts) {
    seq += 1;
    const intentId = `execution_intent_ws753_${seq}`;
    const intent = appendIntentRecord(dir, {
      intent_id: intentId, request_id: `req-ws753-${seq}`, task_id: `T-${seq}`,
      action: 'core_runtime_execute_verify_complete', meta: { trace_id: `tr-${seq}` },
    });
    assert.equal(intent.ok, true, JSON.stringify(intent));
    const { telemetry } = sanitizeTelemetry({
      provider: a.provider, model_id: a.model, model_version: '1',
      stage: a.stage || 'execute', cost_class: a.cost || 'FREE',
      tokens_in: a.tokensIn ?? 100, tokens_out: a.tokensOut ?? 10,
      retry_count: 0, owner_intervention: a.owner === true,
      prompt: 'must not be stored',
    }, { durationMs: a.durationMs ?? 1000, heartbeatCount: 1, attemptCount: 1, tests: [],
      // WS759: telemetry thật qua Core Runtime được ràng buộc danh tính
      // (core_bound); seed mô phỏng đúng đường đó.
      expected: { provider: a.provider, model_id: a.model, cost_class: a.cost || 'FREE' } });
    // PAID: sanitizeTelemetry ghi cost_class PAID vào bản ghi (lỗi ở verify
    // execution); ở đây mô phỏng đúng bản ghi audit FAILED của WS749.
    if (a.cost === 'PAID') telemetry.cost_class = 'PAID';
    if (a.outcome) telemetry.outcome_class = a.outcome;
    if (a.taskType) telemetry.task_type = a.taskType;
    const res = appendResultRecord(dir, {
      intent_id: intentId, status: a.status || 'COMPLETED',
      meta: { trace_id: `tr-${seq}`, task_id: `T-${seq}`, telemetry },
    });
    assert.equal(res.ok, true, JSON.stringify(res));
  }
  return fs.realpathSync(workspace);
}
const many = (n, a) => Array.from({ length: n }, () => ({ ...a }));
const recommend = (workspace, opts = {}) => {
  const r = buildTelemetryReport({ workspacePath: workspace, recommend: true, ...opts });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  return r.report.routing_recommendation;
};

test('WS753 đủ mẫu: success_rate cao nhất thắng, chỉ tư vấn không tự đổi routing', (t) => {
  const ws = seedAudit(t, [
    ...many(5, { provider: 'vaaya', model: 'vaaya-free', durationMs: 900 }),
    ...many(4, { provider: 'slow', model: 'slow-free', durationMs: 100 }),
    { provider: 'slow', model: 'slow-free', durationMs: 100, status: 'FAILED' },
  ]);
  const rec = recommend(ws);
  assert.equal(rec.advisory_only, true);
  assert.equal(rec.auto_apply, false);
  assert.equal(rec.min_samples, ROUTING_MIN_SAMPLES_DEFAULT);
  assert.equal(rec.status, 'RECOMMENDED');
  const st = rec.by_stage[0];
  assert.equal(st.stage, 'execute');
  assert.equal(st.recommended.key, 'vaaya/vaaya-free@1#execute');
  assert.equal(st.recommended.success_rate, 1);
  assert.equal(st.candidates.length, 2);
  assert.equal(JSON.stringify(rec).includes('must not'), false);
});

test('WS753 tie-break: duration avg thấp, rồi tokens thấp, rồi owner thấp', (t) => {
  const ws = seedAudit(t, [
    ...many(5, { provider: 'a', model: 'a-free', durationMs: 500, tokensIn: 10 }),
    ...many(5, { provider: 'b', model: 'b-free', durationMs: 300, tokensIn: 999 }),
    ...many(5, { provider: 'c', model: 'c-free', durationMs: 300, tokensIn: 10, owner: true }),
    ...many(5, { provider: 'd', model: 'd-free', durationMs: 300, tokensIn: 10 }),
  ]);
  const st = recommend(ws).by_stage[0];
  assert.deepEqual(st.candidates.map(c => c.provider), ['d', 'c', 'b', 'a']);
  assert.equal(st.recommended.provider, 'd');
});

test('WS753 thiếu mẫu -> INSUFFICIENT_SAMPLES; WS759 sàn mẫu 5 không hạ được', (t) => {
  const ws = seedAudit(t, many(4, { provider: 'vaaya', model: 'vaaya-free' }));
  const rec = recommend(ws);
  assert.equal(rec.status, 'INSUFFICIENT_SAMPLES');
  assert.equal(rec.by_stage[0].recommended, null);
  assert.ok(rec.by_stage[0].excluded[0].reasons.includes('INSUFFICIENT_SAMPLES'));
  const low = buildTelemetryReport({ workspacePath: ws, recommend: true, minSamples: 4 });
  assert.equal(low.ok, false);
  assert.equal(low.error.code, 'INVALID_MIN_SAMPLES');
  const bad = buildTelemetryReport({ workspacePath: ws, recommend: true, minSamples: 0 });
  assert.equal(bad.ok, false);
  assert.equal(bad.error.code, 'INVALID_MIN_SAMPLES');
});

test('WS753 PAID/UNKNOWN/GIFTED bị loại dù đủ mẫu và success cao nhất', (t) => {
  const ws = seedAudit(t, [
    ...many(6, { provider: 'paidco', model: 'm1', cost: 'PAID', status: 'FAILED', durationMs: 10 }),
    ...many(6, { provider: 'mystery', model: 'm2', cost: 'UNKNOWN', durationMs: 10 }),
    ...many(6, { provider: 'gift', model: 'm3', cost: 'GIFTED', durationMs: 10 }),
    ...many(5, { provider: 'vaaya', model: 'vaaya-free', durationMs: 5000 }),
    { provider: 'vaaya', model: 'vaaya-free', status: 'FAILED', durationMs: 5000 },
  ]);
  const st = recommend(ws).by_stage[0];
  assert.equal(st.recommended.provider, 'vaaya');
  assert.equal(st.candidates.length, 1);
  for (const p of ['paidco', 'mystery', 'gift']) {
    const ex = st.excluded.find(e => e.provider === p);
    assert.ok(ex && ex.reasons.includes('NON_FREE_COST_CLASS'), p);
  }
});

test('WS753 theo stage: stage khác nhau khuyến nghị riêng, stage trống trung thực', (t) => {
  const ws = seedAudit(t, [
    ...many(5, { provider: 'vaaya', model: 'vaaya-free', stage: 'execute' }),
    ...many(5, { provider: 'plan', model: 'plan-free', stage: 'plan' }),
    ...many(2, { provider: 'rev', model: 'rev-free', stage: 'review' }),
  ]);
  const rec = recommend(ws);
  assert.deepEqual(rec.by_stage.map(s => [s.stage, s.status]), [
    ['execute', 'RECOMMENDED'], ['plan', 'RECOMMENDED'], ['review', 'INSUFFICIENT_SAMPLES'],
  ]);
  const only = recommend(ws, { stage: 'plan' });
  assert.equal(only.by_stage.length, 1);
  assert.equal(only.by_stage[0].recommended.provider, 'plan');
  const empty = recommend(ws, { stage: 'deploy' });
  assert.equal(empty.by_stage[0].status, 'INSUFFICIENT_SAMPLES');
  assert.equal(empty.by_stage[0].recommended, null);
});

test('WS753 audit tamper -> fail-closed, không khuyến nghị; CLI --recommend', (t) => {
  const ws = seedAudit(t, many(5, { provider: 'vaaya', model: 'vaaya-free' }));
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const ok = spawnSync(process.execPath,
    [cli, 'telemetry', '--workspace', ws, '--recommend', '--stage', 'execute', '--json'],
    { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).routing_recommendation.by_stage[0].recommended.provider, 'vaaya');
  const file = path.join(ws, EXECUTION_AUDIT_DIRNAME, 'dispatch-intent-audit.jsonl');
  const raw = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, raw.replace('vaaya-free', 'vaaya-paid'));
  const r = buildTelemetryReport({ workspacePath: ws, recommend: true });
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'EXECUTION_AUDIT_TAMPERED');
  const bad = spawnSync(process.execPath,
    [cli, 'telemetry', '--workspace', ws, '--recommend', '--json'], { encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
});

test('WS753 pure: buildRoutingRecommendation rỗng -> INSUFFICIENT_SAMPLES', () => {
  const rec = buildRoutingRecommendation([]);
  assert.equal(rec.status, 'INSUFFICIENT_SAMPLES');
  assert.deepEqual(rec.by_stage, []);
  assert.equal(rec.auto_apply, false);
});


test('WS788 classifyOutcomeClass: quota/mang=infra, timeout=unknown, verify=quality', () => {
  assert.equal(classifyOutcomeClass('COMPLETED', ''), 'completed');
  assert.equal(classifyOutcomeClass('FAILED', 'FREELLMAPI_HTTP_429'), 'infra');
  assert.equal(classifyOutcomeClass('FAILED', 'OPENCODE_EXIT_1: quota exceeded'), 'infra');
  assert.equal(classifyOutcomeClass('FAILED', 'FREELLMAPI_UNREACHABLE'), 'infra');
  assert.equal(classifyOutcomeClass('UNKNOWN', 'OPENCODE_TIMEOUT'), 'unknown');
  assert.equal(classifyOutcomeClass('FAILED', 'VERIFY_FAILED:TESTS_NOT_ALL_PASSED'), 'quality');
  assert.equal(classifyOutcomeClass('BLOCKED', 'FREELLMAPI_PROFILE_DENIED'), 'blocked');
});

test('WS788 quality rate loai infra/unknown khoi hoc chat luong, bottleneck advisory', (t) => {
  const ws = seedAudit(t, [
    // Model A: 5 completed + 5 infra quota -> quality 1.0, success tho 0.5
    ...many(5, { provider: 'a', model: 'a-free', outcome: 'completed', taskType: 'code' }),
    ...many(5, { provider: 'a', model: 'a-free', outcome: 'infra', status: 'FAILED', taskType: 'code' }),
    // Model B: 4 completed + 1 quality fail -> quality 0.8, success tho 0.8
    ...many(4, { provider: 'b', model: 'b-free', outcome: 'completed', taskType: 'plan' }),
    { provider: 'b', model: 'b-free', outcome: 'quality', status: 'FAILED', taskType: 'plan' },
  ]);
  const r = buildTelemetryReport({ workspacePath: ws, recommend: true });
  assert.equal(r.ok, true, JSON.stringify(r.error || {}));
  const qa = r.report.quality_advisory;
  assert.equal(qa.advisory_only, true);
  assert.equal(qa.auto_apply, false);
  const ga = qa.by_model_stage.find(g => g.key.startsWith('a/'));
  assert.equal(ga.quality_success_rate, 1);
  assert.equal(ga.infra_rate, 0.5);
  assert.equal(ga.bottleneck, 'quota_or_network');
  assert.equal(ga.task_types.code, 10);
  const rec = r.report.routing_recommendation;
  assert.equal(rec.auto_apply, false);
  // A thang nho quality rate du success tho thap hon B
  assert.equal(rec.by_stage[0].recommended.key, 'a/a-free@1#execute');
  assert.equal(rec.by_stage[0].recommended.quality_success_rate, 1);
});
