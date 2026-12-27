// WS903: Gonka Broker FREE thang, allowlist 3 model mo; model tra
// phi/private/secret/thieu xac nhan khong nap tien/het han DENY
// truoc mang 0 request; hop le (mock + xac nhan) qua
// routeFreeProvider + ledger, chi phi 0, canary/key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, gonkaChat, recordPaymentConfirmation,
  FREE_PROVIDER_CATALOG } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T02:00:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws903-'));
const msgs = [{ role: 'user', content: 'Reply only: 42' }];

test('ws903 catalog/registry/key-entry gonka FREE allowlist hep', () => {
  const cat = FREE_PROVIDER_CATALOG.gonkabroker;
  assert.equal(cat.host, 'proxy.gonkabroker.com');
  assert.equal(cat.cost_class, 'FREE');
  assert.equal(cat.cap_units, 800_000);
  assert.deepEqual([...cat.models], ['deepseek-ai/DeepSeek-V4-Flash-0731',
    'zai-org/GLM-5.3-Flash', 'MiniMaxAI/MiniMax-M2.7']);
  assert.deepEqual([...cat.endpoints], ['/v1/chat/completions']);
  assert.equal(PROVIDER_ENV_REGISTRY.GONKABROKER_API_KEY.provider, 'gonkabroker');
  assert.equal(PROVIDER_ENV_REGISTRY.GONKABROKER_API_KEY.host, 'proxy.gonkabroker.com');
  assert.equal(PROVIDER_ENV_REGISTRY.GONKABROKER_API_KEY.cost_class, 'FREE');
  assert.equal(KEY_PROVIDERS.gonkabroker.envVar, 'GONKABROKER_API_KEY');
  assert.equal(KEY_PROVIDERS.gonkabroker.envFile, 'gonkabroker.env');
});

test('ws903 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  const base = { messages: msgs, apiKey: 'k', fetchFn, now: NOW,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    paymentStateConfirmed: true };
  let r = await gonkaChat({ ...base, paymentStateConfirmed: undefined });
  assert.equal(r.reason, 'GONKABROKER_PAYMENT_STATE_UNCONFIRMED');
  r = await gonkaChat({ ...base, model: 'openai/gpt-5.6-terra' });
  assert.equal(r.reason, 'GONKABROKER_MODEL_DENIED');
  r = await gonkaChat({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'GONKABROKER_DATA_CLASS_DENIED');
  r = await gonkaChat({ ...base, messages: [{ role: 'user',
    content: 'key ' + ['gnk','prx','1234567890abcdefghij'].join('-') }] });
  assert.equal(r.reason, 'GONKABROKER_SECRET_DENIED');
  r = await gonkaChat({ ...base, paidFallback: true });
  assert.equal(r.reason, 'GONKABROKER_PAID_DENIED');
  r = await gonkaChat({ ...base,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'GONKABROKER_RECHECK_EXPIRED');
  r = await routeFreeProvider({ provider: 'gonkabroker', messages: msgs,
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'GONKABROKER_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  assert.equal(counter.n, 0);
});

test('ws903 route hop le mock: 200, chi phi 0, ledger, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'gonkabroker',
    confirmed: true, now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://proxy.gonkabroker.com/v1/chat/completions');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'deepseek-ai/DeepSeek-V4-Flash-0731');
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ model: body.model,
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 11 } }) }; };
  const r = await routeFreeProvider({ provider: 'gonkabroker',
    messages: msgs, dataDir: dir,
    apiKey: ['CANARY','WS903','gia'].join('-'), fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
