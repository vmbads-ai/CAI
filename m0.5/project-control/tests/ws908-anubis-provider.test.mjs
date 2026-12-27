// WS908: Anubis Router FREE 12 model (catalog chinh thuc
// 2026-12-25, khong the/khong credit, quota ngay/model); model
// tra phi/private/secret/paid/het han DENY truoc mang 0 request;
// hop le (mock) qua routeFreeProvider + ledger + xac nhan khong
// nap tien, chi phi 0, canary/key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, anubisChat, FREE_PROVIDER_CATALOG,
  recordPaymentConfirmation } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T02:45:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws908-'));
const msgs = [{ role: 'user', content: 'What is 17+25? Reply only the number.' }];

test('ws908 catalog/registry/key-entry anubis FREE allowlist 12 model', () => {
  const cat = FREE_PROVIDER_CATALOG.anubis;
  assert.equal(cat.host, 'api.anubisrouter.com');
  assert.equal(cat.cost_class, 'FREE');
  assert.equal(cat.models.length, 12);
  assert.ok(cat.models.includes('qwen/qwen3-coder-plus'));
  assert.ok(!cat.models.some((m) => m.startsWith('anthropic/')
    || m.startsWith('openai/') || m.startsWith('deepseek/')));
  assert.deepEqual([...cat.endpoints], ['/v1/chat/completions']);
  assert.equal(PROVIDER_ENV_REGISTRY.ANUBIS_API_KEY.provider, 'anubis');
  assert.equal(PROVIDER_ENV_REGISTRY.ANUBIS_API_KEY.host,
    'api.anubisrouter.com');
  assert.equal(PROVIDER_ENV_REGISTRY.ANUBIS_API_KEY.cost_class, 'FREE');
  assert.equal(KEY_PROVIDERS.anubis.envVar, 'ANUBIS_API_KEY');
  assert.equal(KEY_PROVIDERS.anubis.envFile, 'anubis.env');
});

test('ws908 DENY truoc mang 0 request: model tra phi/private/secret/paid/het han/chua xac nhan', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeFreeProvider({ provider: 'anubis', messages: msgs,
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'ANUBIS_PAYMENT_STATE_UNCONFIRMED');
  recordPaymentConfirmation({ dir, provider: 'anubis', confirmed: true,
    now: NOW });
  r = await routeFreeProvider({ provider: 'anubis', messages: msgs,
    model: 'anthropic/claude-sonnet-5.5', dataDir: dir, apiKey: 'k',
    fetchFn, now: NOW });
  assert.equal(r.reason, 'ANUBIS_MODEL_DENIED');
  const base = { messages: msgs, apiKey: 'k', paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn, now: NOW };
  r = await anubisChat({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'ANUBIS_DATA_CLASS_DENIED');
  r = await anubisChat({ ...base,
    messages: [{ role: 'user',
      content: 'key la ' + ['s', 'k', '-', '1234567890abcdefghij'].join('') }] });
  assert.equal(r.reason, 'ANUBIS_SECRET_DENIED');
  r = await anubisChat({ ...base, paidFallback: true });
  assert.equal(r.reason, 'ANUBIS_PAID_DENIED');
  r = await anubisChat({ ...base,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'ANUBIS_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws908 route hop le mock: 200, chi phi 0, ledger ghi, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'anubis', confirmed: true,
    now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://api.anubisrouter.com/v1/chat/completions');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'qwen/qwen3-coder-plus');
    return { ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ model: 'qwen/qwen3-coder-plus',
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 23 } }) }; };
  const r = await routeFreeProvider({ provider: 'anubis', messages: msgs,
    dataDir: dir, apiKey: ['CANARY', 'WS908', 'gia'].join('-'),
    fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
