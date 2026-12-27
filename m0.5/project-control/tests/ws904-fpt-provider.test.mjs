// WS904: FPT AI Factory FREE co dieu kien, allowlist DUY NHAT
// GLM-5.4 ($0.00/$0.00 bang gia factory.fpt.ai/pricing;
// Z.ai:GLM-5.4 $1.40/$4.40 va model khac tra phi). $0 co the la
// khuyen mai (FPT thuong can credits/nap tien) nen route bat buoc
// xac nhan khong nap tien/PAYG con han; thieu/model tra phi/
// private/secret/paid/het han DENY truoc mang dem 0 request.
// Hop le (mock) qua routeFreeProvider + Auto + ledger, chi phi 0,
// response model GLM-5.3 ghi lai, canary/key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, routeFreeProviderAuto, fptChat,
  recordPaymentConfirmation, FREE_PROVIDER_CATALOG }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T02:00:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws904-'));
const msgs = [{ role: 'user', content: 'What is 17+25? Reply only the number.' }];

test('ws904 catalog/registry/key-entry fpt FREE allowlist duy nhat GLM-5.4', () => {
  const cat = FREE_PROVIDER_CATALOG.fpt;
  assert.equal(cat.host, 'token-api.fpt.ai');
  assert.equal(cat.cost_class, 'FREE');
  assert.equal(cat.edison_p0, true);
  assert.deepEqual([...cat.models], ['GLM-5.4']);
  assert.deepEqual([...cat.endpoints], ['/v1/chat/completions']);
  assert.equal(cat.recheck_by, '2027-02-23T23:59:59+07:00');
  assert.equal(PROVIDER_ENV_REGISTRY.FPT_API_KEY.provider, 'fpt');
  assert.equal(PROVIDER_ENV_REGISTRY.FPT_API_KEY.host, 'token-api.fpt.ai');
  assert.equal(PROVIDER_ENV_REGISTRY.FPT_API_KEY.cost_class, 'FREE');
  assert.equal(KEY_PROVIDERS.fpt.label, 'FPT AI Factory');
  assert.equal(KEY_PROVIDERS.fpt.envVar, 'FPT_API_KEY');
  assert.equal(KEY_PROVIDERS.fpt.envFile, 'fpt.env');
});

test('ws904 DENY truoc mang 0 request: chua xac nhan/model tra phi/private/secret/paid/het han', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  // Chua xac nhan khong nap tien/PAYG: route + Auto deu DENY.
  let r = await routeFreeProvider({ provider: 'fpt', messages: msgs,
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'FPT_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  assert.equal(r.paid_fallback, false);
  r = await routeFreeProviderAuto({ providers: ['fpt'], messages: msgs,
    dataDir: dir, apiKeys: { fpt: 'k' }, fetchFn, now: NOW });
  assert.equal(r.reason, 'NO_ELIGIBLE_FREE_PROVIDER');
  assert.equal(r.network_calls, 0);
  assert.match(r.routing.excluded[0].explanation, /xac nhan/);
  // Xac nhan roi: model tra phi (ke ca Z.ai:GLM-5.4) van DENY.
  recordPaymentConfirmation({ dir, provider: 'fpt', confirmed: true, now: NOW });
  for (const model of ['Z.ai:GLM-5.4', 'GLM-5.3', 'gpt-5']) {
    r = await routeFreeProvider({ provider: 'fpt', messages: msgs, model,
      dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
    assert.equal(r.reason, 'FPT_MODEL_DENIED', model);
  }
  const direct = { ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW, paymentStateConfirmed: true };
  r = await fptChat({ messages: msgs, dataClass: 'private', apiKey: 'k', ...direct });
  assert.equal(r.reason, 'FPT_DATA_CLASS_DENIED');
  r = await fptChat({ messages: [{ role: 'user',
    content: 'key la ' + ['s', 'k', '-', '1234567890abcdefghij'].join('') }],
    apiKey: 'k', ...direct });
  assert.equal(r.reason, 'FPT_SECRET_DENIED');
  r = await fptChat({ messages: msgs, apiKey: 'k', paidFallback: true, ...direct });
  assert.equal(r.reason, 'FPT_PAID_DENIED');
  r = await fptChat({ messages: msgs, apiKey: 'k', payAsYouGo: true, ...direct });
  assert.equal(r.reason, 'FPT_PAID_DENIED');
  r = await fptChat({ messages: msgs, apiKey: 'k', ...direct,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'FPT_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws904 route + Auto hop le mock: 200, chi phi 0, ledger ghi, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'fpt', confirmed: true, now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://token-api.fpt.ai/v1/chat/completions');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'GLM-5.4');
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ model: 'GLM-5.3',
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 41 } }) }; };
  const fakeKey = ['CANARY', 'WS904', 'gia'].join('-');
  let r = await routeFreeProvider({ provider: 'fpt', messages: msgs,
    dataDir: dir, apiKey: fakeKey, fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.model, 'GLM-5.4');
  assert.equal(r.response_model, 'GLM-5.3');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
  r = await routeFreeProviderAuto({ providers: ['fpt'], messages: msgs,
    dataDir: dir, apiKeys: { fpt: fakeKey }, fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.routing.chosen_provider, 'fpt');
  assert.equal(counter.n, 2);
});
