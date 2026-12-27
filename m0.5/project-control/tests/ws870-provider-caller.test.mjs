// WS870: caller that routing WS866 - routeFreeProvider cap ledgerPath
// ben vung + xac nhan thanh toan tu file local, DENY truoc mang (dem
// request), researchWeb khong URL di qua caller, canary khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, recordPaymentConfirmation,
  readPaymentConfirmation } from '../product-free-providers.mjs';
import { researchWeb } from '../product-real-work.mjs';

const NOW = Date.parse('2026-12-25T12:00:00+07:00');
const CANARY = ['CANARY', 'WS870', 'gia'].join('-');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws870-'));
const okFetch = (body, counter) => async () => { counter.n += 1;
  return { ok: true, status: 200, headers: { get: () => 'application/json' },
    json: async () => body }; };

test('ws870 thieu xac nhan/ledger/provider la: DENY truoc mang, 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = okFetch({ results: [{ title: 'x', url: 'https://example.com', content: 'y' }] }, counter);
  const dir = tmpDir();
  // WS890: chua xac nhan thanh toan thi chi di keyless khong
  // tai khoan/key/the, khong dung key chua xac nhan.
  let r = await routeFreeProvider({ provider: 'tavily', query: 'linux',
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.keyless, true);
  assert.equal(r.network_calls, 1); assert.equal(counter.n, 1);
  counter.n = 0;
  // Thieu dataDir/ledger -> DENY truoc mang.
  r = await routeFreeProvider({ provider: 'tavily', query: 'linux',
    apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'TAVILY_LEDGER_REQUIRED'); assert.equal(counter.n, 0);
  // WS875: cohere khong khai use prototype -> DENY truoc mang.
  recordPaymentConfirmation({ dir, provider: 'cohere', confirmed: true, now: NOW });
  r = await routeFreeProvider({ provider: 'cohere', query: 'linux',
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'COHERE_USE_DENIED'); assert.equal(counter.n, 0);
  // Xac nhan het han 30 ngay / file hong -> khong con hieu luc.
  recordPaymentConfirmation({ dir, provider: 'tavily', confirmed: true, now: NOW });
  assert.ok(readPaymentConfirmation({ dir, provider: 'tavily', now: NOW }).confirmed);
  assert.equal(readPaymentConfirmation({ dir, provider: 'tavily',
    now: NOW + 31 * 24 * 3600 * 1000 }).confirmed, false);
  fs.writeFileSync(path.join(dir, 'provider-payment-confirmations.json'), '{hong');
  assert.equal(readPaymentConfirmation({ dir, provider: 'tavily', now: NOW }).confirmed, false);
  r = await routeFreeProvider({ provider: 'sambanova',
    messages: [{ role: 'user', content: 'plan' }], dataDir: dir,
    apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'SAMBANOVA_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(counter.n, 0);
});

test('ws870 FREE hop le qua caller: ledger ghi, trace sach, canary khong lot', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'tavily', confirmed: true, now: NOW });
  assert.equal(fs.statSync(path.join(dir,
    'provider-payment-confirmations.json')).mode & 0o777, 0o600);
  const fetchFn = okFetch({ results: [{ title: 'Node', url: 'https://nodejs.org/',
    content: `Node.js LTS ${CANARY} ban on dinh dai han cho nguoi dung.` }] }, counter);
  const r = await routeFreeProvider({ provider: 'tavily', query: 'Node.js LTS',
    dataDir: dir, apiKey: CANARY, fetchFn, now: NOW });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(r.network_calls, 1);
  // WS890 keyless truoc de giu quota key rieng.
  assert.equal(r.keyless, true);
  assert.equal(r.routed_via, 'tavily:FREE_KEYLESS_LIGHT');
  assert.equal(r.trace.payment_confirmation, 'confirmed');
  assert.ok(!JSON.stringify(r).includes(CANARY), 'canary/key lot ket qua-trace');
  const ledgers = fs.readdirSync(dir).filter((f) => f.startsWith('provider-quota-ledger'));
  // Keyless khong tieu quota key nen khong ghi ledger quota.
  assert.equal(ledgers.length, 0);
  assert.ok(!ledgers.some((f) => fs.readFileSync(path.join(dir, f), 'utf8').includes(CANARY)));
  // Chat model FREE cung qua caller + ledger.
  recordPaymentConfirmation({ dir, provider: 'sambanova', confirmed: true, now: NOW });
  const c2 = { n: 0 };
  const chat = await routeFreeProvider({ provider: 'sambanova',
    messages: [{ role: 'user', content: 'Lap ke hoach ngan' }], dataDir: dir,
    apiKey: 'k', now: NOW,
    fetchFn: okFetch({ choices: [{ message: { content: 'Ke hoach 3 buoc.' } }],
      usage: { total_tokens: 42 } }, c2) });
  assert.ok(chat.ok, JSON.stringify(chat)); assert.equal(chat.network_calls, 1);
  assert.equal(chat.cost_class, 'FREE');
});

test('ws870 researchWeb khong URL di qua caller that, DENY khong ra mang', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  const providerSearch = (q) => routeFreeProvider({ provider: 'tavily',
    query: q, dataDir: dir, apiKey: 'k', now: NOW,
    fetchFn: okFetch({ results: [{ title: 'Node', url: 'https://nodejs.org/',
      content: 'Node.js la moi truong chay JavaScript ngoai trinh duyet, ban LTS on dinh.' }] }, counter) });
  // WS890 chua xac nhan: research di keyless khong dang ky.
  let r = await researchWeb({ question: 'Node.js dung de lam gi?' }, { providerSearch });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.network_calls, 1); assert.equal(counter.n, 1);
  assert.equal(r.paidFallback, false);
  counter.n = 0;
  // Xac nhan roi: qua, co trich dan + trace, canary khong lot.
  recordPaymentConfirmation({ dir, provider: 'tavily', confirmed: true, now: NOW });
  r = await researchWeb({ question: 'Node.js dung de lam gi?' }, { providerSearch });
  assert.ok(r.ok, JSON.stringify(r)); assert.equal(counter.n, 1);
  assert.ok(r.citations.length >= 1 && r.evidence.ok);
  assert.ok(!JSON.stringify(r).includes(CANARY));
  // Khong caller + khong URL: giu hanh vi cu, khong tu goi mang.
  r = await researchWeb({ question: 'Node.js dung de lam gi?' });
  assert.equal(r.reason, 'URLS_INVALID');
});
