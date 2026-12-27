// WS875: caller dung muc dich cohere (TRIAL prototype embed/rerank,
// danh gia thoi, khong mac dinh/chat) + jina (finite noncommercial
// embed/rerank, khong reader) qua routeFreeProvider: thieu use/key/
// xac nhan/ledger, het han, vuot tran -> DENY truoc mang dem 0
// request; hop le (mock) qua + ledger ben vung; canary/key khong lot
// ket qua/trace/ledger. Key chi doc file env local.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, recordPaymentConfirmation,
  readLocalProviderKey, FREE_PROVIDER_CATALOG }
  from '../product-free-providers.mjs';

const NOW = Date.parse('2026-12-25T12:00:00+07:00');
const CANARY = ['CANARY', 'WS875', 'gia'].join('-');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws875-'));
const okFetch = (body, counter) => async () => { counter.n += 1;
  return { ok: true, status: 200, headers: { get: () => 'application/json' },
    json: async () => body }; };

test('ws875 DENY truoc mang 0 request: use/operation/key/xac nhan/het han/tran', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  const fetchFn = okFetch({}, counter);
  const base = { dataDir: dir, apiKey: 'k', fetchFn, now: NOW,
    operation: 'embed', texts: ['linux la he dieu hanh'] };
  let r = await routeFreeProvider({ provider: 'cohere', ...base });
  assert.equal(r.reason, 'COHERE_USE_DENIED');
  r = await routeFreeProvider({ provider: 'jina', use: 'commercial', ...base });
  assert.equal(r.reason, 'JINA_USE_DENIED');
  r = await routeFreeProvider({ provider: 'cohere', use: 'prototype',
    ...base, operation: 'chat' });
  assert.equal(r.reason, 'COHERE_OPERATION_DENIED');
  r = await routeFreeProvider({ provider: 'jina', use: 'noncommercial',
    ...base, operation: 'reader' });
  assert.equal(r.reason, 'JINA_OPERATION_DENIED');
  // Chua xac nhan khong-the/PAYG-tat -> fail-closed.
  r = await routeFreeProvider({ provider: 'cohere', use: 'prototype', ...base });
  assert.equal(r.reason, 'COHERE_PAYMENT_STATE_UNCONFIRMED');
  recordPaymentConfirmation({ dir, provider: 'cohere', confirmed: true, now: NOW });
  recordPaymentConfirmation({ dir, provider: 'jina', confirmed: true, now: NOW });
  // Thieu key (keyDir rong) -> DENY, khong doc key noi khac.
  r = await routeFreeProvider({ provider: 'jina', use: 'noncommercial',
    ...base, apiKey: undefined, keyDir: tmpDir() });
  assert.equal(r.reason, 'JINA_NO_KEY');
  // Thieu ledger/dataDir -> DENY.
  r = await routeFreeProvider({ provider: 'cohere', use: 'prototype',
    ...base, dataDir: undefined });
  assert.equal(r.reason, 'COHERE_LEDGER_REQUIRED');
  // Vuot tran req/input -> DENY.
  r = await routeFreeProvider({ provider: 'cohere', use: 'prototype',
    ...base, texts: Array(33).fill('x') });
  assert.equal(r.reason, 'COHERE_INPUT_INVALID');
  // Het han kiem tra lai/dieu khoan cu -> tu tat DENY.
  r = await routeFreeProvider({ provider: 'jina', use: 'noncommercial',
    ...base, now: Date.parse('2027-04-01T00:00:00+07:00') });
  assert.ok(['JINA_RECHECK_EXPIRED', 'JINA_TERMS_REVIEW_STALE',
    'JINA_PAYMENT_STATE_UNCONFIRMED'].includes(r.reason), r.reason);
  assert.equal(counter.n, 0);
  assert.equal(FREE_PROVIDER_CATALOG.cohere.cost_class, 'TRIAL');
  assert.equal(FREE_PROVIDER_CATALOG.jina.quota_period, 'lifetime');
});

test('ws875 hop le qua caller (mock): ledger ghi, key tu file env local, canary sach', async () => {
  const dir = tmpDir(); const keyDir = tmpDir();
  fs.writeFileSync(path.join(keyDir, 'cohere.env'),
    `COHERE_API_KEY=${CANARY}\n`, { mode: 0o600 });
  assert.equal(readLocalProviderKey({ keyDir, provider: 'cohere' }), CANARY);
  assert.equal(readLocalProviderKey({ keyDir, provider: 'jina' }), undefined);
  recordPaymentConfirmation({ dir, provider: 'cohere', confirmed: true, now: NOW });
  recordPaymentConfirmation({ dir, provider: 'jina', confirmed: true, now: NOW });
  const c1 = { n: 0 };
  const r = await routeFreeProvider({ provider: 'cohere', use: 'prototype',
    operation: 'embed', texts: ['linux'], dataDir: dir, keyDir, now: NOW,
    fetchFn: okFetch({ embeddings: { float: [[0.1, 0.2]] },
      note: CANARY }, c1) });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.network_calls, 1);
  assert.equal(r.cost_class, 'TRIAL'); assert.equal(r.cost_usd, 0);
  assert.ok(!JSON.stringify(r).includes(CANARY), 'canary/key lot ket qua-trace');
  const c2 = { n: 0 };
  const j = await routeFreeProvider({ provider: 'jina', use: 'noncommercial',
    operation: 'rerank', query: 'linux', documents: ['linux kernel', 'banh mi'],
    dataDir: dir, apiKey: CANARY, now: NOW,
    fetchFn: okFetch({ results: [{ index: 0, relevance_score: 0.9 }],
      usage: { total_tokens: 12 } }, c2) });
  assert.ok(j.ok, JSON.stringify(j)); assert.equal(j.network_calls, 1);
  assert.ok(!JSON.stringify(j).includes(CANARY));
  const ledgers = fs.readdirSync(dir).filter((f) => f.startsWith('provider-quota-ledger'));
  assert.ok(ledgers.length >= 2, 'ledger cohere+jina phai ghi ben vung');
  assert.ok(!ledgers.some((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(CANARY)));
});
