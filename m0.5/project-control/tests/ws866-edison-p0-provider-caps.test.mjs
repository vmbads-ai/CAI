// WS866: Edison P0 WS864 — phan loai lai, tran 80%, reserve
// worst-case ledger WS809, DENY bien thien/signed/intranet/paywall/
// enrichment/corpus rieng, tu tat payment/terms/402, 429 dung.
// Fetch gia, ledger tam, khong key that, khong mang.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FREE_PROVIDER_CATALOG, sambanovaChat, tavilySearch, cohereEmbed,
  cohereRerank, exaSearch, jinaEmbed, jinaRerank }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';

const NOW = Date.parse('2026-12-25T12:00:00+07:00');
const tmpLedger = () => path.join(
  fs.mkdtempSync(path.join(os.tmpdir(), 'ws866-')), 'quota');
const okFetch = (body) => async () => ({ ok: true, status: 200,
  headers: { get: () => 'application/json' }, json: async () => body });
const base = () => ({ apiKey: 'k', now: NOW, paymentStateConfirmed: true,
  ledgerPath: tmpLedger(), ledgerInit: true });

test('ws866 phan loai + tran 80% catalog/registry khop', () => {
  const expect = {
    sambanova: ['FREE', 'FREE_CONDITIONAL_PREVIEW', 160_000],
    tavily: ['FREE', 'FREE_PERIODIC', 800],
    cohere: ['TRIAL', 'TRIAL_PROTOTYPE_ONLY', 800],
    exa: ['GIFTED', 'FREE_CREDIT_GIFTED_PERIODIC', 2000],
    jina: ['GIFTED', 'GIFTED_TRIAL_FINITE_NONCOMMERCIAL', 9_500_000],
  };
  for (const [p, [cost, cls, cap]] of Object.entries(expect)) {
    const cat = FREE_PROVIDER_CATALOG[p];
    assert.equal(cat.cost_class, cost, p);
    assert.equal(cat.classification, cls, p);
    assert.equal(cat.cap_units, cap, p);
    assert.equal(PROVIDER_ENV_REGISTRY[cat.envVar].cost_class, cost, p);
    assert.equal(PROVIDER_ENV_REGISTRY[cat.envVar].classification, cls, p);
  }
  assert.equal(FREE_PROVIDER_CATALOG.sambanova.cap_requests, 16);
  assert.equal(FREE_PROVIDER_CATALOG.exa.cap_usd, 8);
});

test('ws866 DENY truoc mang: payment/terms/bien thien/signed/intranet/paywall/enrichment/corpus', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('must not call'); };
  const b = base();
  // Chua xac nhan payment/PAYG -> tu tat; payment method -> DENY.
  assert.equal((await tavilySearch({ query: 'linux', apiKey: 'k', now: NOW,
    ledgerPath: b.ledgerPath, ledgerInit: true, fetchFn })).reason,
    'TAVILY_PAYMENT_STATE_UNCONFIRMED');
  assert.equal((await sambanovaChat({ messages: [{ role: 'user', content: 'plan' }],
    ...b, paymentMethodPresent: true, fetchFn })).reason, 'SAMBANOVA_PAID_DENIED');
  assert.equal((await exaSearch({ query: 'linux', ...b,
    billingWarning: true, fetchFn })).reason, 'EXA_PAID_DENIED');
  // Dieu khoan >30 ngay chua review (truoc han recheck) -> tu tat.
  assert.equal((await tavilySearch({ query: 'linux', ...b,
    now: Date.parse('2027-01-30T00:00:00+07:00'), fetchFn })).reason,
    'TAVILY_TERMS_REVIEW_STALE');
  // Endpoint chi phi bien thien tung provider.
  assert.equal((await exaSearch({ query: 'x', ...b, operation: 'agent', fetchFn })).reason,
    'EXA_VARIABLE_COST_ENDPOINT_DENIED');
  assert.equal((await exaSearch({ query: 'x', ...b, websets: true, fetchFn })).reason,
    'EXA_VARIABLE_COST_ENDPOINT_DENIED');
  assert.equal((await tavilySearch({ query: 'x', ...b, operation: 'research', fetchFn })).reason,
    'TAVILY_VARIABLE_COST_ENDPOINT_DENIED');
  assert.equal((await tavilySearch({ query: 'x', ...b, crawl: true, fetchFn })).reason,
    'TAVILY_VARIABLE_COST_ENDPOINT_DENIED');
  assert.equal((await jinaEmbed({ texts: ['x'], ...b, operation: 'reader', fetchFn })).reason,
    'JINA_VARIABLE_COST_ENDPOINT_DENIED');
  // Query/URL token/signed/intranet/paywall/enrichment.
  assert.equal((await exaSearch({ query: 'https://x.example/f?X-Amz-Signature=abc', ...b, fetchFn })).reason,
    'EXA_SECRET_DENIED');
  assert.equal((await tavilySearch({ query: 'http://192.168.1.10/admin', ...b, fetchFn })).reason,
    'TAVILY_INTRANET_DENIED');
  assert.equal((await tavilySearch({ query: 'bypass paywall article', ...b, fetchFn })).reason,
    'TAVILY_PAYWALL_DENIED');
  assert.equal((await exaSearch({ query: 'someone@example.com profile', ...b, fetchFn })).reason,
    'EXA_PERSONAL_ENRICHMENT_DENIED');
  assert.equal((await exaSearch({ query: 'linux', ...b, enrichment: true, fetchFn })).reason,
    'EXA_PERSONAL_ENRICHMENT_DENIED');
  // Corpus rieng + use sai phan loai.
  assert.equal((await jinaEmbed({ texts: ['x'], ...b, corpusClass: 'private', fetchFn })).reason,
    'JINA_PRIVATE_CORPUS_DENIED');
  assert.equal((await cohereEmbed({ texts: ['x'], ...b, dataClass: 'private', fetchFn })).reason,
    'COHERE_DATA_CLASS_DENIED');
  assert.equal((await cohereEmbed({ texts: ['x'], ...b, use: 'beta', fetchFn })).reason,
    'COHERE_USE_DENIED');
  assert.equal((await jinaRerank({ query: 'q', documents: ['d'], ...b,
    use: 'commercial', fetchFn })).reason, 'JINA_USE_DENIED');
  // Tran caller bao + thieu ledger.
  assert.equal((await tavilySearch({ query: 'x', ...b, usedCreditsThisMonth: 800, fetchFn })).reason,
    'TAVILY_FREE_CAP_REACHED');
  assert.equal((await cohereRerank({ query: 'q', documents: ['d'], ...b,
    usedCallsThisMonth: 800, fetchFn })).reason, 'COHERE_FREE_CAP_REACHED');
  assert.equal((await sambanovaChat({ messages: [{ role: 'user', content: 'p' }],
    ...b, usedRequestsToday: 16, fetchFn })).reason, 'SAMBANOVA_FREE_CAP_REACHED');
  assert.equal((await jinaEmbed({ texts: ['x'], ...b, usedTokens: 9_500_000, fetchFn })).reason,
    'JINA_FREE_CAP_REACHED');
  const noLedger = { ...b }; delete noLedger.ledgerPath;
  assert.equal((await tavilySearch({ query: 'x', ...noLedger, fetchFn })).reason,
    'TAVILY_LEDGER_REQUIRED');
  assert.equal(calls, 0);
});

test('ws866 reserve truoc mang + settle actual; loi sau gui tinh worst-case', async () => {
  const b = base();
  const tav = await tavilySearch({ query: 'linux', ...b,
    fetchFn: okFetch({ results: [{ title: 't', url: 'https://example.com', content: 'c', score: 1 }] }) });
  assert.equal(tav.ok, true); assert.equal(tav.settled, true);
  assert.equal(tav.routed_via, 'tavily:FREE_PERIODIC');
  const exa = await exaSearch({ query: 'linux', ...b,
    fetchFn: okFetch({ results: [{ title: 't', url: 'https://example.com', highlights: [] }] }) });
  assert.equal(exa.cost_class, 'GIFTED');
  assert.equal(exa.routed_via, 'exa:FREE_CREDIT_GIFTED_PERIODIC');
  // Ledger thang: file tach provider+ky, entry settled dung 1.
  const files = fs.readdirSync(path.dirname(b.ledgerPath));
  assert.ok(files.some((f) => f.includes('.tavily.2026-12.')), files.join(','));
  assert.ok(files.some((f) => f.includes('.exa.2026-12.')), files.join(','));
  // Timeout/network sau gui: reserve giu nguyen pending = worst-case.
  const b2 = base();
  const boom = async () => { throw new Error('timeout'); };
  const fail = await jinaEmbed({ texts: ['hello world'], ...b2, fetchFn: boom });
  assert.equal(fail.ok, false); assert.equal(fail.quota_settled, false);
  assert.equal(fail.quota_reserved_worst, 11);
  const jinaFile = fs.readdirSync(path.dirname(b2.ledgerPath))
    .find((f) => f.includes('.jina.lifetime.'));
  const ledger = JSON.parse(fs.readFileSync(
    path.join(path.dirname(b2.ledgerPath), jinaFile), 'utf8'));
  assert.equal(ledger.totals.pending_tokens, 11);
  assert.equal(ledger.entries[0].status, 'reserved');
  // 429 dung provider, 402 tu tat, khong fallback paid, reserve tinh du.
  const mk = (status) => async () => ({ ok: false, status,
    headers: { get: () => 'application/json' }, json: async () => ({}) });
  const r429 = await tavilySearch({ query: 'x', ...base(), fetchFn: mk(429) });
  assert.equal(r429.reason, 'TAVILY_RATE_LIMITED');
  assert.equal(r429.stop_provider, true); assert.equal(r429.paid_fallback, false);
  const r402 = await exaSearch({ query: 'x', ...base(), fetchFn: mk(402) });
  assert.equal(r402.reason, 'EXA_BILLING_DENIED');
  assert.equal(r402.auto_disable, true); assert.equal(r402.paid_fallback, false);
});

test('ws866 tran ledger nguyen tu: SambaNova 16 req/ngay/model, Tavily cap thang', async () => {
  const b = base();
  const chatFetch = okFetch({ choices: [{ message: { content: 'ok' } }],
    usage: { total_tokens: 5 } });
  for (let i = 0; i < 16; i += 1) {
    const r = await sambanovaChat({ messages: [{ role: 'user', content: 'plan' }],
      ...b, fetchFn: chatFetch });
    assert.equal(r.ok, true, `req ${i + 1}`);
    assert.equal(r.routed_via, 'sambanova:FREE_CONDITIONAL_PREVIEW');
  }
  let calls = 0;
  const r17 = await sambanovaChat({ messages: [{ role: 'user', content: 'plan' }],
    ...b, fetchFn: async () => { calls += 1; throw new Error('must not call'); } });
  assert.equal(r17.reason, 'SAMBANOVA_FREE_CAP_REACHED');
  assert.equal(calls, 0);
  // Model khac cung ngay co ledger rieng.
  const other = await sambanovaChat({ messages: [{ role: 'user', content: 'plan' }],
    model: 'gemma-4-31B-it', ...b, fetchFn: chatFetch });
  assert.equal(other.ok, true);
});
