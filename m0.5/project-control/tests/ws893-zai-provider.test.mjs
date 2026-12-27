// WS893: Z.ai FREE chi glm-4.5-flash/glm-4.7-flash (bang gia chinh
// thuc docs.z.ai Free/Free); model tra phi/private/secret/het han
// DENY truoc mang dem 0 request; hop le (mock) qua routeFreeProvider
// + ledger, chi phi 0, canary/key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, zaiChat, FREE_PROVIDER_CATALOG }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-25T19:45:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws893-'));
const msgs = [{ role: 'user', content: 'What is 17+25? Reply only the number.' }];

test('ws893 catalog/registry/key-entry zai FREE allowlist hep', () => {
  const cat = FREE_PROVIDER_CATALOG.zai;
  assert.equal(cat.host, 'api.z.ai');
  assert.equal(cat.cost_class, 'FREE');
  assert.deepEqual([...cat.models], ['glm-4.5-flash', 'glm-4.7-flash']);
  assert.deepEqual([...cat.endpoints], ['/api/paas/v4/chat/completions']);
  assert.equal(PROVIDER_ENV_REGISTRY.ZAI_API_KEY.provider, 'zai');
  assert.equal(PROVIDER_ENV_REGISTRY.ZAI_API_KEY.host, 'api.z.ai');
  assert.equal(PROVIDER_ENV_REGISTRY.ZAI_API_KEY.cost_class, 'FREE');
  assert.equal(KEY_PROVIDERS.zai.envVar, 'ZAI_API_KEY');
  assert.equal(KEY_PROVIDERS.zai.envFile, 'zai.env');
});

test('ws893 DENY truoc mang 0 request: model tra phi/private/secret/het han', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeFreeProvider({ provider: 'zai', messages: msgs,
    model: 'glm-5.3-flash', dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'ZAI_MODEL_DENIED');
  r = await zaiChat({ messages: msgs, dataClass: 'private', apiKey: 'k',
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn, now: NOW });
  assert.equal(r.reason, 'ZAI_DATA_CLASS_DENIED');
  r = await zaiChat({ messages: [{ role: 'user', content: 'key la ' + ['s','k','-','1234567890abcdefghij'].join('') }],
    apiKey: 'k', ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn, now: NOW });
  assert.equal(r.reason, 'ZAI_SECRET_DENIED');
  r = await zaiChat({ messages: msgs, apiKey: 'k', paidFallback: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn, now: NOW });
  assert.equal(r.reason, 'ZAI_PAID_DENIED');
  r = await zaiChat({ messages: msgs, apiKey: 'k',
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true, fetchFn,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'ZAI_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws893 route hop le mock: 200, chi phi 0, ledger ghi, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://api.z.ai/api/paas/v4/chat/completions');
    const body = JSON.parse(opts.body);
    assert.equal(body.model, 'glm-4.5-flash');
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ model: 'glm-4.5-flash',
        choices: [{ message: { content: '42' } }],
        usage: { total_tokens: 23 } }) }; };
  const r = await routeFreeProvider({ provider: 'zai', messages: msgs,
    dataDir: dir, apiKey: ['CANARY','WS893','gia'].join('-'), fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
