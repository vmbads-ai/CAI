// WS911: Routeway FREE 6 model duoi :free (docs chinh thuc
// 2026-12-26, 200 req/ngay dung chung, khong the/so du); model
// khong hau to :free la PAYG nen DENY truoc mang 0 request cung
// private/secret/paid/het han/chua xac nhan; hop le (mock) qua
// routeFreeProvider + ledger dung chung + xac nhan khong nap
// tien, chi phi 0, canary/key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, routewayChat, FREE_PROVIDER_CATALOG,
  recordPaymentConfirmation } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T03:25:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws911-'));
const msgs = [{ role: 'user', content: 'What is 17+25? Reply only the number.' }];

test('ws911 catalog/registry/key-entry routeway FREE allowlist 6 model :free', () => {
  const cat = FREE_PROVIDER_CATALOG.routeway;
  assert.equal(cat.host, 'api.routeway.ai');
  assert.equal(cat.cost_class, 'FREE');
  assert.equal(cat.models.length, 6);
  assert.ok(cat.models.every((m) => m.endsWith(':free')));
  assert.ok(cat.models.includes('gemma-4-26b-a4b-it-chimerax:free'));
  assert.deepEqual([...cat.endpoints], ['/v1/chat/completions']);
  assert.equal(cat.shared_daily_cap, true);
  assert.equal(PROVIDER_ENV_REGISTRY.ROUTEWAY_API_KEY.provider, 'routeway');
  assert.equal(PROVIDER_ENV_REGISTRY.ROUTEWAY_API_KEY.host, 'api.routeway.ai');
  assert.equal(PROVIDER_ENV_REGISTRY.ROUTEWAY_API_KEY.cost_class, 'FREE');
  assert.equal(KEY_PROVIDERS.routeway.envVar, 'ROUTEWAY_API_KEY');
  assert.equal(KEY_PROVIDERS.routeway.envFile, 'routeway.env');
});

test('ws911 DENY truoc mang 0 request: PAYG/private/secret/paid/het han/chua xac nhan', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeFreeProvider({ provider: 'routeway', messages: msgs,
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'ROUTEWAY_PAYMENT_STATE_UNCONFIRMED');
  recordPaymentConfirmation({ dir, provider: 'routeway', confirmed: true,
    now: NOW });
  // Model PAYG khong hau to :free (ban tra phi cua cung model).
  r = await routeFreeProvider({ provider: 'routeway', messages: msgs,
    model: 'gemma-4-26b-a4b-it-chimerax', dataDir: dir, apiKey: 'k',
    fetchFn, now: NOW });
  assert.equal(r.reason, 'ROUTEWAY_MODEL_DENIED');
  const base = { messages: msgs, apiKey: 'k', paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn, now: NOW };
  r = await routewayChat({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'ROUTEWAY_DATA_CLASS_DENIED');
  r = await routewayChat({ ...base,
    messages: [{ role: 'user',
      content: 'key la ' + ['s', 'k', '-', '1234567890abcdefghij'].join('') }] });
  assert.equal(r.reason, 'ROUTEWAY_SECRET_DENIED');
  r = await routewayChat({ ...base, paidFallback: true });
  assert.equal(r.reason, 'ROUTEWAY_PAID_DENIED');
  r = await routewayChat({ ...base,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'ROUTEWAY_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws911 route hop le mock: 200, chi phi 0, ledger ghi, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'routeway', confirmed: true,
    now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://api.routeway.ai/v1/chat/completions');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'gemma-4-26b-a4b-it-chimerax:free');
    return { ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ model: 'gemma-4-26b-a4b-it-chimerax:free',
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 30 } }) }; };
  const r = await routeFreeProvider({ provider: 'routeway', messages: msgs,
    dataDir: dir, apiKey: ['CANARY', 'WS911', 'gia'].join('-'),
    fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
