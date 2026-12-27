import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  validateFreeLlmApiProfile, validateFreeLlmApiBaseUrl, createFreeLlmApiExecutor,
  validateFreeModel, sanitizeTelemetry,
} from '../local-task-dispatch.mjs';

test('WS777 profile allowlist: chi cai-*, cam auto:default tha catalog', () => {
  for (const p of ['cai-small', 'auto:cai-code', 'cai-plan', 'cai-review', 'cai-private']) {
    assert.equal(validateFreeLlmApiProfile(p).ok, true, p);
  }
  for (const p of ['auto:default', 'auto:fast', 'auto:smart', 'default', '', null, 'cai-unknown']) {
    assert.equal(validateFreeLlmApiProfile(p).ok, false, String(p));
  }
  assert.equal(validateFreeLlmApiProfile('cai-small').max_fallbacks, 4);
  assert.equal(validateFreeLlmApiProfile('cai-code').max_fallbacks, 5);
  assert.equal(validateFreeLlmApiProfile('cai-plan').stage, 'plan');
  assert.equal(validateFreeLlmApiProfile('cai-review').stage, 'review');
});

test('WS777 base URL chi loopback http, cam egress/credential trong URL', () => {
  assert.equal(validateFreeLlmApiBaseUrl('http://127.0.0.1:3001/v1').ok, true);
  assert.equal(validateFreeLlmApiBaseUrl('http://localhost:3001').base_url, 'http://localhost:3001/v1');
  for (const u of ['https://api.example.com/v1', 'http://192.168.1.2:3001/v1',
    'http://user:pass@127.0.0.1:3001/v1', 'http://127.0.0.1:3001/admin', 'not-a-url']) {
    assert.equal(validateFreeLlmApiBaseUrl(u).ok, false, u);
  }
});

function mockFetch({ status = 200, routed = 'cloudflare/gpt-oss-20b', trail = '', content = 'OK', finishReason = 'stop' } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: status >= 200 && status < 300, status,
      headers: { get: (n) => n === 'x-routed-via' ? routed : n === 'x-fallback-trail' ? trail : null },
      text: async () => JSON.stringify({
        choices: [{ message: { content }, finish_reason: finishReason }],
        usage: { prompt_tokens: 11, completion_tokens: 3 },
      }),
    };
  };
  return { calls, fetchImpl };
}

test('WS777 executor: header session/idempotency, telemetry routed, artifact redact', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws777-'));
  const { calls, fetchImpl } = mockFetch({ trail: 'kilo/a, cloudflare/b', content: 'done sk-CANARY123456' });
  const exec = createFreeLlmApiExecutor({ profile: 'cai-small', fetchImpl, apiKey: ['test','key','not','real'].join('-') });
  const r = await exec({ task_id: 'T1', description: 'classify', acceptance_criteria: 'ok' },
    { workspace: ws, trace_id: 'tr1' });
  assert.equal(r.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/v1/chat/completions');
  assert.equal(calls[0].opts.headers['x-session-id'], 'T1');
  assert.match(calls[0].opts.headers['idempotency-key'], /^[0-9a-f]{64}$/);
  assert.equal(JSON.parse(calls[0].opts.body).model, 'auto:cai-small');
  assert.equal(r.telemetry.provider, 'freellmapi');
  assert.equal(r.telemetry.model_id, 'cai-small');
  assert.equal(r.telemetry.retry_count, 2);
  assert.equal(r.telemetry.tokens_in, 11);
  const artifact = fs.readFileSync(path.join(ws, r.evidence[0].path), 'utf8');
  assert.match(artifact, /routed_via=cloudflare\/gpt-oss-20b/);
  assert.doesNotMatch(artifact, /CANARY123456/);
  assert.doesNotMatch(artifact, /test-key-not-real/);
  const s = sanitizeTelemetry(r.telemetry, {
    expected: { provider: 'freellmapi', model_id: 'cai-small', cost_class: 'FREE', stage: 'execute' },
  });
  assert.deepEqual(s.errors, []);
  assert.equal(s.telemetry.provenance, 'core_bound');
});

test('WS777 routed Mistral UNKNOWN billing -> fail-closed khong DONE', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws777-'));
  const { fetchImpl } = mockFetch({ routed: 'mistral/ministral-3-8b' });
  const exec = createFreeLlmApiExecutor({ profile: 'cai-small', fetchImpl });
  const r = await exec({ task_id: 'T2', description: 'x', acceptance_criteria: 'y' }, { workspace: ws, trace_id: 'tr2' });
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'FREELLMAPI_ROUTED_UNKNOWN_PROVIDER');
});

test('WS777 fallback trail vuot tran + thieu routed-via + HTTP 429', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws777-'));
  const task = { task_id: 'T3', description: 'x', acceptance_criteria: 'y' };
  let m = mockFetch({ trail: 'a/1,b/2,c/3,d/4,e/5' });
  let r = await createFreeLlmApiExecutor({ profile: 'cai-small', fetchImpl: m.fetchImpl })(task, { workspace: ws, trace_id: 't' });
  assert.equal(r.reason, 'FREELLMAPI_FALLBACK_LIMIT_EXCEEDED');
  m = mockFetch({ routed: null });
  r = await createFreeLlmApiExecutor({ profile: 'cai-review', fetchImpl: m.fetchImpl })(task, { workspace: ws, trace_id: 't' });
  assert.equal(r.reason, 'FREELLMAPI_ROUTED_VIA_MISSING');
  assert.equal(r.telemetry.stage, 'review');
  m = mockFetch({ status: 429 });
  r = await createFreeLlmApiExecutor({ profile: 'cai-plan', fetchImpl: m.fetchImpl })(task, { workspace: ws, trace_id: 't' });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'FREELLMAPI_HTTP_429');
  assert.equal(r.telemetry.stage, 'plan');
});

test('WS777 stage mismatch + profile/base sai bi tu choi truoc khi goi', () => {
  assert.throws(() => createFreeLlmApiExecutor({ profile: 'auto:default', fetchImpl: async () => {} }),
    /FREELLMAPI_PROFILE_DENIED/);
  assert.throws(() => createFreeLlmApiExecutor({ profile: 'cai-small', baseUrl: 'https://x.example/v1', fetchImpl: async () => {} }),
    /FREELLMAPI_BASE_URL_NOT_LOOPBACK/);
  assert.throws(() => createFreeLlmApiExecutor({ profile: 'cai-plan', stage: 'execute', fetchImpl: async () => {} }),
    /FREELLMAPI_STAGE_MISMATCH/);
});

test('WS777 Token Harbor :free qua gate FREE, paid/unknown van bi chan', () => {
  for (const m of ['tokenharbor/deepseek-v4-flash:free', 'tokenharbor/deepseek-v4.1-flash:free',
    'tokenharbor/mimo-v2.5:free', 'tokenharbor/mimo-v2.6-flash:free']) {
    assert.equal(validateFreeModel(m).ok, true, m);
  }
  for (const m of ['tokenharbor/deepseek-v4.1-flash', 'opencode/big-pickle', 'mistral/ministral-3-8b']) {
    assert.equal(validateFreeModel(m).ok, false, m);
  }
  const s = sanitizeTelemetry(
    { provider: 'tokenharbor', model_id: 'deepseek-v4.1-flash:free', stage: 'execute', cost_class: 'FREE' },
    { expected: { allowed_models: ['tokenharbor/deepseek-v4.1-flash:free'], cost_class: 'FREE', stage: 'execute' } });
  assert.deepEqual(s.errors, []);
  assert.equal(s.telemetry.provenance, 'core_bound');
});

test('WS782 max_tokens theo profile: small/private 512, plan/review 1024, code 2048', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws782-'));
  const task = { task_id: 'T782', description: 'x', acceptance_criteria: 'y' };
  const want = { 'cai-small': 512, 'cai-private': 512, 'cai-plan': 1024, 'cai-review': 1024, 'cai-code': 2048 };
  for (const [profile, maxTokens] of Object.entries(want)) {
    assert.equal(validateFreeLlmApiProfile(profile).max_tokens, maxTokens, profile);
    const m = mockFetch({});
    const r = await createFreeLlmApiExecutor({ profile, fetchImpl: m.fetchImpl })(task, { workspace: ws, trace_id: 't782' });
    assert.equal(r.ok, true, profile);
    assert.equal(JSON.parse(m.calls[0].opts.body).max_tokens, maxTokens, profile);
  }
});

test('WS782 finish_reason=length -> UNKNOWN fail-closed, khong DONE voi noi dung cat cut', async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws782-'));
  const m = mockFetch({ content: 'partial plan...', finishReason: 'length' });
  const r = await createFreeLlmApiExecutor({ profile: 'cai-plan', fetchImpl: m.fetchImpl })(
    { task_id: 'T782b', description: 'x', acceptance_criteria: 'y' }, { workspace: ws, trace_id: 't782b' });
  assert.equal(r.ok, false);
  assert.equal(r.unknown, true);
  assert.equal(r.reason, 'FREELLMAPI_TRUNCATED');
  assert.equal(r.telemetry.tokens_out, 3);
});
