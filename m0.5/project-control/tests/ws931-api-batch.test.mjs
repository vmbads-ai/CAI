// WS931: Speechify + Cloudflare + LlamaParse free khong the,
// chi du lieu cong khai/da loc; private/paid/model la/tier
// agentic_plus/chua xac nhan DENY truoc mang 0 request; hop le
// (mock) qua route + ledger + xac nhan khong the, chi phi 0,
// key khong lot. Chua co key that: chua verify live.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeSpeechifyTts, routeCloudflareAi,
  routeLlamaparseParse, speechifyTts, cloudflareAiRun,
  llamaparseParse, FREE_PROVIDER_CATALOG,
  recordPaymentConfirmation } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T09:30:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws931-'));
const ACCT = 'a'.repeat(32);

test('ws931 catalog/registry/key-entry 3 provider FREE', () => {
  assert.equal(FREE_PROVIDER_CATALOG.speechify.host, 'api.speechify.ai');
  assert.equal(FREE_PROVIDER_CATALOG.speechify.cap_units, 266_400);
  assert.equal(FREE_PROVIDER_CATALOG.cloudflare.host, 'api.cloudflare.com');
  assert.equal(FREE_PROVIDER_CATALOG.cloudflare.cap_units, 8_000);
  assert.deepEqual([...FREE_PROVIDER_CATALOG.cloudflare.models],
    ['@cf/google/gemma-4-26b-a4b-it', '@cf/baai/bge-m3']);
  assert.equal(FREE_PROVIDER_CATALOG.llamaparse.host,
    'api.cloud.llamaindex.ai');
  assert.equal(FREE_PROVIDER_CATALOG.llamaparse.cap_units, 8_000);
  for (const [env, prov] of [['SPEECHIFY_API_KEY', 'speechify'],
    ['CLOUDFLARE_API_TOKEN', 'cloudflare'],
    ['LLAMAPARSE_API_KEY', 'llamaparse']]) {
    assert.equal(PROVIDER_ENV_REGISTRY[env].provider, prov);
    assert.equal(PROVIDER_ENV_REGISTRY[env].cost_class, 'FREE');
    assert.equal(KEY_PROVIDERS[prov].envFile, `${prov}.env`);
  }
  assert.equal(KEY_PROVIDERS.deepl.envFile, 'deepl.env');
  assert.equal(KEY_PROVIDERS.ocrspace.envFile, 'ocrspace.env');
});

test('ws931 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeSpeechifyTts({ text: 'Xin chao',
    voiceId: 'voice-1', dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'SPEECHIFY_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  const base = { apiKey: 'k', paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await speechifyTts({ ...base, text: 'Xin chao',
    voiceId: 'voice-1', model: 'simba-english' });
  assert.equal(r.reason, 'SPEECHIFY_INPUT_INVALID');
  r = await speechifyTts({ ...base, text: 'x'.repeat(2001),
    voiceId: 'voice-1' });
  assert.equal(r.reason, 'SPEECHIFY_INPUT_INVALID');
  r = await cloudflareAiRun({ ...base,
    model: '@cf/zai-org/glm-5.3', accountId: ACCT,
    messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.reason, 'CLOUDFLARE_INPUT_INVALID');
  // WS932: model da ngung 2026-11-20 phai DENY truoc mang.
  r = await cloudflareAiRun({ ...base,
    model: '@cf/meta/llama-3.2-3b-instruct', accountId: ACCT,
    messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.reason, 'CLOUDFLARE_INPUT_INVALID');
  r = await cloudflareAiRun({ ...base,
    model: '@cf/google/gemma-4-26b-a4b-it', accountId: 'bad',
    messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(r.reason, 'CLOUDFLARE_INPUT_INVALID');
  r = await llamaparseParse({ ...base,
    sourceUrl: 'https://example.com/a.pdf',
    tier: 'agentic_plus', declaredPages: 2 });
  assert.equal(r.reason, 'LLAMAPARSE_INPUT_INVALID');
  r = await llamaparseParse({ ...base,
    sourceUrl: 'http://example.com/a.pdf', declaredPages: 2 });
  assert.equal(r.reason, 'LLAMAPARSE_INPUT_INVALID');
  r = await speechifyTts({ ...base, text: 'Xin chao',
    voiceId: 'voice-1', dataClass: 'private' });
  assert.equal(r.reason, 'SPEECHIFY_DATA_CLASS_DENIED');
  r = await llamaparseParse({ ...base,
    sourceUrl: 'https://example.com/a.pdf', declaredPages: 2,
    paidFallback: true });
  assert.equal(r.reason, 'LLAMAPARSE_PAID_DENIED');
  assert.equal(counter.n, 0);
});

test('ws931 route hop le mock 3 provider: cost 0, khong lot key', async () => {
  const dir = tmpDir();
  for (const prov of ['speechify', 'cloudflare', 'llamaparse']) {
    recordPaymentConfirmation({ dir, provider: prov,
      confirmed: true, now: NOW });
  }
  const key = 'CANARY-ws931-secret-value';
  let r = await routeSpeechifyTts({ text: 'Xin chao the gioi',
    voiceId: 'voice-1', dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url, opts) => {
      assert.equal(url, 'https://api.speechify.ai/v1/audio/speech');
      const body = JSON.parse(opts.body);
      assert.equal(body.model, 'simba-3.5');
      assert.equal(body.language, 'vi-VN');
      return { ok: true, status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ audio_data: 'QUJD' }) }; } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.audio_base64, 'QUJD');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.network_calls, 1);

  r = await routeCloudflareAi({
    model: '@cf/google/gemma-4-26b-a4b-it', accountId: ACCT,
    messages: [{ role: 'user', content: 'Say 42' }],
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url) => {
      assert.equal(url, 'https://api.cloudflare.com/client/v4/'
        + `accounts/${ACCT}/ai/run/@cf/google/gemma-4-26b-a4b-it`);
      return { ok: true, status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ success: true,
          result: { response: '42' } }) }; } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.result.response, '42');
  assert.equal(r.quota_settled, 1_000);

  r = await routeLlamaparseParse({
    sourceUrl: 'https://example.com/a.pdf',
    tier: 'cost_effective', declaredPages: 2,
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url, opts) => {
      assert.equal(url, 'https://api.cloud.llamaindex.ai/api/v2/parse');
      const body = JSON.parse(opts.body);
      assert.equal(body.tier, 'cost_effective');
      assert.equal(body.version, 'latest');
      assert.equal(body.source_url, 'https://example.com/a.pdf');
      return { ok: true, status: 200,
        headers: { get: () => 'application/json' },
        json: async () => ({ id: 'job-1', status: 'PENDING' }) }; } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.job_id, 'job-1');
  assert.equal(r.quota_settled, 6);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
