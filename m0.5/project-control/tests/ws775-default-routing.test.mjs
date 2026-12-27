// WS775: routing mặc định DeepSeek free (Owner duyệt 2026-12-24).
// Không khai --model -> primary deepseek-v4.1-flash-free + fallback chỉ
// FREE; model UNKNOWN/PAID trong chuỗi bị từ chối toàn bộ trước spawn
// (ZERO-PAYMENT); fallback chỉ khi exit != 0 rõ ràng, timeout UNKNOWN
// không fallback; telemetry core_bound theo tập allowed_models.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  createOpenCodeExecutor, resolveModelRouting, sanitizeTelemetry,
  buildRoutingRecommendation, MAX_CHILD_OUTPUT_BYTES,
  DEFAULT_FREE_MODEL, DEFAULT_FREE_FALLBACK_MODELS,
} from '../local-task-dispatch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

function fakeSpawnSeq(captured, exits) {
  let call = 0;
  return (command, args, opts) => {
    captured.push({ command, args, cwd: opts.cwd });
    const exit = exits[Math.min(call, exits.length - 1)];
    call += 1;
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      child.stdout.emit('data', '{"usage":{"input":10,"output":5}}\n');
      child.emit('close', exit);
    });
    return child;
  };
}
const task = { task_id: 'WS775-1', description: 'routing test', acceptance_criteria: 'ok', file_ownership: ['artifacts/'] };
function tmpWs(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws775-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('WS775 mặc định: DeepSeek free primary, fallback chỉ FREE đã có telemetry', () => {
  assert.equal(DEFAULT_FREE_MODEL, 'opencode/deepseek-v4.1-flash-free');
  const r = resolveModelRouting({});
  assert.equal(r.ok, true);
  assert.equal(r.model, 'opencode/deepseek-v4.1-flash-free');
  assert.deepEqual(r.fallback_models, [...DEFAULT_FREE_FALLBACK_MODELS]);
  assert.equal(r.fallback_models[0], 'opencode/hy4-flash-free', 'WS910 Hy4 free dung dau fallback tan dung quota khuyen mai');
  assert.ok(r.chain.every((m) => m.endsWith('-free')), 'mọi model trong chuỗi đều -free');
  assert.equal(r.cost_class, 'FREE');
  assert.equal(r.zero_payment, true);
  // Vendor chain cũng chứa DeepSeek free (đối chiếu model id thật).
  const chain = JSON.parse(fs.readFileSync(path.join(ROOT, 'vendor-model-fallback/fallback-chain.json'), 'utf8'));
  assert.equal(chain.zeroPaymentOnly, true);
  assert.ok(chain.chain.includes('opencode/deepseek-v4.1-flash-free'));
  for (const m of r.chain) assert.ok(chain.chain.includes(m), `${m} có trong vendor chain`);
});

test('WS775 ZERO-PAYMENT: model UNKNOWN/PAID ở primary hoặc fallback bị từ chối toàn bộ', () => {
  assert.equal(resolveModelRouting({ model: 'openai/gpt-5' }).reason, 'MODEL_COST_UNKNOWN_DENIED');
  assert.equal(resolveModelRouting({ fallbackModels: ['openai/gpt-5'] }).ok, false);
  assert.equal(resolveModelRouting({ model: 'opencode/deepseek-v4.1-flash-free', fallbackModels: ['google/gemini-3.5-flash'] }).ok, false);
  assert.throws(() => createOpenCodeExecutor({ fallbackModels: ['openai/gpt-5'] }), /MODEL_COST_UNKNOWN_DENIED/);
  // Model tường minh không khai fallback -> đúng 1 model (semantics cũ).
  const single = resolveModelRouting({ model: 'opencode/nemotron-3.5-lightning-free' });
  assert.deepEqual(single.chain, ['opencode/nemotron-3.5-lightning-free']);
});

test('WS775 executor mặc định chạy DeepSeek trước, exit!=0 mới fallback FREE kế tiếp', async (t) => {
  const ws = tmpWs(t);
  const captured = [];
  const executor = createOpenCodeExecutor({ spawnImpl: fakeSpawnSeq(captured, [1, 0]) });
  const r = await executor(task, { workspace: ws, trace_id: 'tr-ws775' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(captured.length, 2);
  assert.ok(captured[0].args.includes('opencode/deepseek-v4.1-flash-free'));
  assert.ok(captured[1].args.includes('opencode/hy4-flash-free'));
  assert.equal(captured.some((c) => c.args.includes('--auto')), false);
  assert.equal(r.telemetry.provider, 'opencode');
  assert.equal(r.telemetry.model_id, 'hy4-flash-free');
  assert.equal(r.telemetry.cost_class, 'FREE');
  assert.equal(r.telemetry.retry_count, 1);
});

test('WS775 toàn chuỗi FREE exit!=0 -> FAILED, không model paid nào được spawn', async (t) => {
  const ws = tmpWs(t);
  const captured = [];
  const executor = createOpenCodeExecutor({ spawnImpl: fakeSpawnSeq(captured, [1, 1, 1, 1, 1, 0]) });
  const r = await executor(task, { workspace: ws, trace_id: 'tr-ws775b' });
  assert.equal(r.ok, false);
  assert.match(r.reason, /OPENCODE_EXIT_1/);
  assert.equal(captured.length, 5, 'primary + 4 fallback FREE, dừng ở đó');
  const models = captured.map((c) => c.args[c.args.indexOf('--model') + 1]);
  assert.ok(models.every((m) => m.endsWith('-free')));
});

test('WS775 telemetry core_bound theo allowed_models; ngoài tập bị mismatch', () => {
  const routing = resolveModelRouting({});
  const ok = sanitizeTelemetry(
    { provider: 'opencode', model_id: 'mimo-v2.6-flash-free', stage: 'execute', cost_class: 'FREE' },
    { expected: { allowed_models: routing.chain, cost_class: 'FREE', stage: 'execute' } },
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.telemetry.provenance, 'core_bound');
  const bad = sanitizeTelemetry(
    { provider: 'openai', model_id: 'gpt-5', stage: 'execute', cost_class: 'FREE' },
    { expected: { allowed_models: routing.chain, cost_class: 'FREE', stage: 'execute' } },
  );
  assert.ok(bad.errors.some((e) => e.startsWith('TELEMETRY_IDENTITY_MISMATCH')));
  const paid = sanitizeTelemetry(
    { provider: 'opencode', model_id: 'deepseek-v4.1-flash-free', stage: 'execute', cost_class: 'PAID' },
    { expected: { allowed_models: routing.chain, cost_class: 'FREE', stage: 'execute' } },
  );
  assert.ok(paid.errors.includes('TELEMETRY_PAID_COST_CLASS'));
});

test('WS775 khuyến nghị telemetry vẫn advisory, không tự áp routing', () => {
  const rec = buildRoutingRecommendation([]);
  assert.equal(rec.advisory_only, true);
  assert.equal(rec.auto_apply, false);
});

test('WS775 CLI --opencode-executor không --model: qua gate routing, thiếu verifier vẫn fail-closed', async (t) => {
  const ws = tmpWs(t);
  const cli = path.join(ROOT, 'm0.5/project-control/local-task-dispatch.mjs');
  const r = spawnSync(process.execPath, [cli, 'execute', '--workspace', ws,
    '--task-id', 'WS775-1', '--worker', 'worker-a', '--lease-id', 'lease-x',
    '--fencing-token', '1', '--opencode-executor', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /ACCEPTANCE_VERIFIER_REQUIRED/);
  const bad = spawnSync(process.execPath, [cli, 'execute', '--workspace', ws,
    '--task-id', 'WS775-1', '--worker', 'worker-a', '--lease-id', 'lease-x',
    '--fencing-token', '1', '--opencode-executor', '--fallback-model', 'openai/gpt-5', '--json'], { encoding: 'utf8' });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /MODEL_COST_UNKNOWN_DENIED/);
});

test('WS782 FB04 timeout la UNKNOWN va khong fallback sang model ke tiep', async (t) => {
  const ws = tmpWs(t);
  const captured = [];
  const hangSpawn = (command, args, opts) => {
    captured.push({ command, args, cwd: opts.cwd });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { setImmediate(() => child.emit('close', null)); };
    return child;
  };
  const executor = createOpenCodeExecutor({ spawnImpl: hangSpawn, timeoutMs: 50 });
  // Node 18: timer trong runChildBounded la unref va fake child khong
  // giu handle nao -> event loop het truoc timeout. Giu 1 interval ref
  // trong luc cho de test khong bi cancelledByParent tren CI Node 18.
  const keepAlive = setInterval(() => {}, 10);
  let r;
  try { r = await executor(task, { workspace: ws, trace_id: 'tr-ws782-fb04' }); }
  finally { clearInterval(keepAlive); }
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'OPENCODE_TIMEOUT');
  assert.equal(captured.length, 1, 'timeout khong fallback: chi primary duoc spawn');
});

test('WS785 OPENCODE_OUTPUT_LIMIT la UNKNOWN va khong fallback sang model ke tiep', async (t) => {
  const ws = tmpWs(t);
  const captured = [];
  let kills = 0;
  const floodSpawn = (command, args, opts) => {
    captured.push({ command, args, cwd: opts.cwd });
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { kills += 1; setImmediate(() => child.emit('close', null)); };
    setImmediate(() => {
      // Vuot tran output 2MiB trong 1 chunk: runChildBounded phai kill
      // va danh dau outputExceeded, executor tra UNKNOWN ngay.
      child.stdout.emit('data', Buffer.alloc(MAX_CHILD_OUTPUT_BYTES + 1, 0x61));
    });
    return child;
  };
  const executor = createOpenCodeExecutor({ spawnImpl: floodSpawn, timeoutMs: 5000 });
  const keepAlive = setInterval(() => {}, 10);
  let r;
  try { r = await executor(task, { workspace: ws, trace_id: 'tr-ws785-output-limit' }); }
  finally { clearInterval(keepAlive); }
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'OPENCODE_OUTPUT_LIMIT');
  assert.equal(r.telemetry.retry_count, 0);
  assert.ok(kills >= 1, 'child vuot tran output phai bi kill');
  assert.equal(captured.length, 1, 'output-limit khong fallback: chi primary duoc spawn');
  assert.equal(fs.existsSync(path.join(ws, 'artifacts', `${task.task_id}-opencode-result.txt`)), false,
    'UNKNOWN khong ghi artifact ket qua');
});
