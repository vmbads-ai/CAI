// WS906: CodeRouter TokenWatt TRIAL promo mien phi den
// 2027-01-06T00:00:00Z, allowlist DUY NHAT 5 model tokenwatt goi
// dung ten (auto/smart/model tra phi DENY truoc mang). Direct
// mode co prepaid credit qua 100 req/ngay dung chung bi tinh gia
// list nen route bat buoc xac nhan khong prepaid credit/PAYG con
// han; thieu/model tra phi/private/secret/paid/het han/tran DENY
// truoc mang dem 0 request. Hop le (mock) qua routeFreeProvider
// + Auto mac dinh + ledger dung chung 5 model, header
// x-coderouter-cost 0 + promo tokenwatt-free, canary/key khong
// lot; cost header >0/thieu thi paid guard fail-closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, routeFreeProviderAuto, coderouterChat,
  recordPaymentConfirmation, FREE_PROVIDER_CATALOG }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';
import { providerAttributes } from '../product-provider-attributes.mjs';

const NOW = Date.parse('2026-12-26T02:00:00+07:00');
const MODELS = ['tokenwatt-qwen3.8-27b', 'tokenwatt-qwen3.8-27b-pi',
  'tokenwatt-qwen3.8-27b-opencode', 'tokenwatt-qwen3.8-27b-hermes',
  'tokenwatt-qwen3.6-35b-a3b'];
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws906-'));
const msgs = [{ role: 'user', content: 'What is 17+25? Reply only the number.' }];
const okFetch = (counter, headers = {}) => async (url, opts) => {
  counter.n += 1;
  assert.equal(url, 'https://www.coderouter.io/api/v1/chat/completions');
  const body = JSON.parse(opts.body);
  assert.ok(MODELS.includes(body.model), body.model);
  const map = { 'content-type': 'application/json',
    'x-coderouter-cost': '0.000000', 'x-coderouter-promo': 'tokenwatt-free',
    'x-coderouter-model': body.model, ...headers };
  return { ok: true, status: 200,
    headers: { get: (h) => map[String(h).toLowerCase()] ?? null },
    json: async () => ({ model: body.model,
      choices: [{ message: { content: '42' } }],
      usage: { total_tokens: 22 } }) };
};

test('ws906 catalog/registry/key-entry/attributes coderouter TRIAL 5 model tokenwatt', () => {
  const cat = FREE_PROVIDER_CATALOG.coderouter;
  assert.equal(cat.host, 'www.coderouter.io');
  assert.equal(cat.cost_class, 'TRIAL');
  assert.equal(cat.classification, 'TRIAL_PROMO_FREE');
  assert.equal(cat.edison_p0, true);
  assert.deepEqual([...cat.models], MODELS);
  assert.deepEqual([...cat.endpoints], ['/api/v1/chat/completions']);
  assert.equal(cat.cap_requests, 80);
  assert.equal(cat.cap_units, 800_000);
  assert.equal(cat.shared_daily_cap, true);
  assert.equal(cat.recheck_by, '2027-01-06T00:00:00Z');
  assert.equal(PROVIDER_ENV_REGISTRY.CODEROUTER_API_KEY.provider, 'coderouter');
  assert.equal(PROVIDER_ENV_REGISTRY.CODEROUTER_API_KEY.host, 'www.coderouter.io');
  assert.equal(PROVIDER_ENV_REGISTRY.CODEROUTER_API_KEY.cost_class, 'TRIAL');
  assert.equal(PROVIDER_ENV_REGISTRY.CODEROUTER_API_KEY.trial_expires_at,
    '2027-01-06T00:00:00Z');
  assert.equal(KEY_PROVIDERS.coderouter.label, 'CodeRouter');
  assert.equal(KEY_PROVIDERS.coderouter.envVar, 'CODEROUTER_API_KEY');
  assert.equal(KEY_PROVIDERS.coderouter.envFile, 'coderouter.env');
  const attrs = providerAttributes().filter((a) => a.provider === 'coderouter');
  assert.equal(attrs.length, 5);
  assert.ok(attrs.every((a) => a.attributes.kind === 'chat'
    && a.attributes.cost_class === 'TRIAL'));
});

test('ws906 DENY truoc mang 0 request: chua xac nhan/auto/smart/tra phi/private/secret/paid/het han/tran', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  // Chua xac nhan khong prepaid credit/PAYG: route + Auto DENY.
  let r = await routeFreeProvider({ provider: 'coderouter', messages: msgs,
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'CODEROUTER_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  assert.equal(r.paid_fallback, false);
  r = await routeFreeProviderAuto({ providers: ['coderouter'], messages: msgs,
    dataDir: dir, apiKeys: { coderouter: 'k' }, fetchFn, now: NOW });
  assert.equal(r.reason, 'NO_ELIGIBLE_FREE_PROVIDER');
  assert.equal(r.network_calls, 0);
  assert.match(r.routing.excluded[0].explanation, /xac nhan/);
  // Xac nhan roi: auto/smart/model tra phi van DENY truoc mang.
  recordPaymentConfirmation({ dir, provider: 'coderouter', confirmed: true, now: NOW });
  for (const model of ['auto', 'smart', 'coderouter-auto', 'gpt-5',
    'qwen3.8-27b', 'tokenwatt-qwen3.8-27b-ultra']) {
    r = await routeFreeProvider({ provider: 'coderouter', messages: msgs, model,
      dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
    assert.equal(r.reason, 'CODEROUTER_MODEL_DENIED', model);
    assert.equal(r.network_calls, 0, model);
  }
  const direct = { ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW, paymentStateConfirmed: true };
  r = await coderouterChat({ messages: msgs, dataClass: 'private', apiKey: 'k', ...direct });
  assert.equal(r.reason, 'CODEROUTER_DATA_CLASS_DENIED');
  r = await coderouterChat({ messages: [{ role: 'user',
    content: 'key la ' + ['c', 'r', '_', '1234567890abcdefghij'].join('') }],
    apiKey: 'k', ...direct });
  assert.equal(r.reason, 'CODEROUTER_SECRET_DENIED');
  r = await coderouterChat({ messages: msgs, apiKey: 'k', paidFallback: true, ...direct });
  assert.equal(r.reason, 'CODEROUTER_PAID_DENIED');
  r = await coderouterChat({ messages: msgs, apiKey: 'k', payAsYouGo: true, ...direct });
  assert.equal(r.reason, 'CODEROUTER_PAID_DENIED');
  r = await coderouterChat({ messages: msgs, apiKey: 'k', paymentMethodPresent: true, ...direct });
  assert.equal(r.reason, 'CODEROUTER_PAID_DENIED');
  // Het promo dung moc 2027-01-06T00:00:00Z: DENY cung.
  r = await coderouterChat({ messages: msgs, apiKey: 'k', ...direct,
    now: Date.parse('2027-01-06T00:00:00Z') });
  assert.equal(r.reason, 'CODEROUTER_RECHECK_EXPIRED');
  // Tran noi bo 80 req/ngay + 800k token/ngay dung chung.
  r = await coderouterChat({ messages: msgs, apiKey: 'k', usedRequestsToday: 80, ...direct });
  assert.equal(r.reason, 'CODEROUTER_FREE_CAP_REACHED');
  r = await coderouterChat({ messages: msgs, apiKey: 'k', usedTokensToday: 795_000, ...direct });
  assert.equal(r.reason, 'CODEROUTER_FREE_CAP_REACHED');
  r = await coderouterChat({ messages: msgs, apiKey: 'k', maxTokens: 4097, ...direct });
  assert.equal(r.reason, 'CODEROUTER_INPUT_INVALID');
  assert.equal(counter.n, 0);
});

test('ws906 route + Auto mac dinh hop le mock: cost header 0, ledger dung chung, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'coderouter', confirmed: true, now: NOW });
  const fetchFn = okFetch(counter);
  const fakeKey = ['CANARY', 'WS906', 'gia'].join('-');
  let r = await routeFreeProvider({ provider: 'coderouter', messages: msgs,
    dataDir: dir, apiKey: fakeKey, fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.content, '42');
  assert.equal(r.model, 'tokenwatt-qwen3.8-27b-opencode');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.cost_header_usd, 0);
  assert.equal(r.promo, 'tokenwatt-free');
  assert.equal(r.cost_class, 'TRIAL');
  assert.equal(r.paid_fallback, false);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
  // Model khac trong allowlist dung CHUNG 1 ledger/ngay (khong
  // tach theo model) de tran 80 req dung chung khong bi vuot.
  r = await routeFreeProvider({ provider: 'coderouter', messages: msgs,
    model: 'tokenwatt-qwen3.6-35b-a3b',
    dataDir: dir, apiKey: fakeKey, fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  const ledgers = fs.readdirSync(dir)
    .filter((f) => f.includes('.coderouter.'));
  assert.equal(ledgers.length, 1, ledgers.join(','));
  // Auto mac dinh chat sambanova->zai->coderouter: chi coderouter
  // co key + xac nhan thi chon coderouter.
  r = await routeFreeProviderAuto({ messages: msgs,
    dataDir: dir, apiKeys: { coderouter: fakeKey }, fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.routing.chosen_provider, 'coderouter');
  assert.equal(counter.n, 3);
});

test('ws906 paid guard: cost header >0 hoac thieu promo thi fail-closed', async () => {
  for (const headers of [{ 'x-coderouter-cost': '0.001200' },
    { 'x-coderouter-cost': null }, { 'x-coderouter-promo': null },
    { 'x-coderouter-model': 'gpt-5' }]) {
    const dir = tmpDir(); const counter = { n: 0 };
    const r = await coderouterChat({ messages: msgs, apiKey: 'k',
      ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
      fetchFn: okFetch(counter, headers), now: NOW,
      paymentStateConfirmed: true });
    assert.equal(r.ok, false, JSON.stringify(headers));
    assert.equal(r.reason, 'CODEROUTER_PAID_COST_DENIED', JSON.stringify(headers));
    assert.equal(r.paid_fallback, false);
    assert.equal(r.quota_settled, false);
    assert.equal(counter.n, 1);
  }
});
