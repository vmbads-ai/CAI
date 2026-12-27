// WS924: Deepgram GIFTED credit 200 USD khong the, chi nova-3
// chep loi audio cong khai/da loc; model khac/private/secret/
// signed/paid/het han/chua xac nhan DENY truoc mang 0 request;
// hop le (mock) qua routeDeepgramTranscribe + ledger tron doi
// + xac nhan khong the, chi phi 0, key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeDeepgramTranscribe, deepgramTranscribe,
  FREE_PROVIDER_CATALOG, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T06:42:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws924-'));
const URL_OK = 'https://dpgr.am/spacewalk.wav';

test('ws924 catalog/registry/key-entry deepgram GIFTED nova-3', () => {
  const cat = FREE_PROVIDER_CATALOG.deepgram;
  assert.equal(cat.host, 'api.deepgram.com');
  assert.equal(cat.cost_class, 'GIFTED');
  assert.deepEqual([...cat.models], ['nova-3']);
  assert.deepEqual([...cat.endpoints], ['/v1/listen']);
  assert.equal(cat.quota_period, 'lifetime');
  assert.equal(cat.cap_units, 2_064_000);
  assert.equal(PROVIDER_ENV_REGISTRY.DEEPGRAM_API_KEY.provider, 'deepgram');
  assert.equal(PROVIDER_ENV_REGISTRY.DEEPGRAM_API_KEY.cost_class, 'GIFTED');
  assert.equal(KEY_PROVIDERS.deepgram.envVar, 'DEEPGRAM_API_KEY');
  assert.equal(KEY_PROVIDERS.deepgram.envFile, 'deepgram.env');
});

test('ws924 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeDeepgramTranscribe({ audioUrl: URL_OK,
    maxDurationSeconds: 60, dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'DEEPGRAM_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  recordPaymentConfirmation({ dir, provider: 'deepgram',
    confirmed: true, now: NOW });
  const base = { audioUrl: URL_OK, maxDurationSeconds: 60, apiKey: 'k',
    paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await deepgramTranscribe({ ...base, model: 'nova-2' });
  assert.equal(r.reason, 'DEEPGRAM_MODEL_DENIED');
  r = await deepgramTranscribe({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'DEEPGRAM_DATA_CLASS_DENIED');
  r = await deepgramTranscribe({ ...base,
    audioUrl: 'https://example.com/a.wav?token=abc123' });
  assert.equal(r.reason, 'DEEPGRAM_SECRET_DENIED');
  r = await deepgramTranscribe({ ...base,
    audioUrl: 'http://example.com/a.wav' });
  assert.equal(r.reason, 'DEEPGRAM_INPUT_INVALID');
  r = await deepgramTranscribe({ ...base, maxDurationSeconds: 99999 });
  assert.equal(r.reason, 'DEEPGRAM_INPUT_INVALID');
  r = await deepgramTranscribe({ ...base, paidFallback: true });
  assert.equal(r.reason, 'DEEPGRAM_PAID_DENIED');
  r = await deepgramTranscribe({ ...base,
    now: Date.parse('2028-01-01T00:00:00+07:00') });
  assert.equal(r.reason, 'DEEPGRAM_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws924 route hop le mock: 200, chi phi 0, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'deepgram',
    confirmed: true, now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.ok(url.startsWith(
      'https://api.deepgram.com/v1/listen?model=nova-3'));
    assert.ok(opts.headers.Authorization.startsWith('Token '));
    assert.equal(JSON.parse(opts.body).url, URL_OK);
    return { ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ metadata: { duration: 25.93 },
        results: { channels: [{ alternatives: [
          { transcript: 'spacewalk transcript' }] }] } }) }; };
  const r = await routeDeepgramTranscribe({ audioUrl: URL_OK,
    maxDurationSeconds: 60, dataDir: dir,
    apiKey: ['CANARY', 'WS924', 'gia'].join('-'), fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.transcript, 'spacewalk transcript');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 1);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
