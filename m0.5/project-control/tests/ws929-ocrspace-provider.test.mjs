// WS929: OCR.space FREE Engine 2 anh cong khai/da loc;
// engine khac/private/secret/signed/paid/qua 1MB/het han/
// chua xac nhan DENY truoc mang 0 request; hop le (mock)
// qua routeOcrSpaceParse + ledger ngay + xac nhan khong
// the, chi phi 0, key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeOcrSpaceParse, ocrSpaceParse,
  FREE_PROVIDER_CATALOG, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';
const NOW = Date.parse('2026-12-26T09:04:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws929-'));
const URL_OK = 'https://example.com/anh-chu.png';
test('ws929 catalog/registry/key-entry ocrspace FREE engine-2', () => {
  const cat = FREE_PROVIDER_CATALOG.ocrspace;
  assert.equal(cat.host, 'api.ocr.space');
  assert.equal(cat.cost_class, 'FREE');
  assert.deepEqual([...cat.models], ['engine-2']);
  assert.deepEqual([...cat.endpoints], ['/parse/image']);
  assert.equal(cat.quota_period, 'day');
  assert.equal(cat.cap_units, 400);
  assert.equal(PROVIDER_ENV_REGISTRY.OCR_SPACE_API_KEY.provider, 'ocrspace');
  assert.equal(KEY_PROVIDERS.ocrspace.envVar, 'OCR_SPACE_API_KEY');
  assert.equal(KEY_PROVIDERS.ocrspace.envFile, 'ocrspace.env');
  assert.equal(KEY_PROVIDERS.deepgram.envFile, 'deepgram.env');
});
test('ws929 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeOcrSpaceParse({ imageUrl: URL_OK,
    declaredBytes: 1000, dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'OCRSPACE_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  recordPaymentConfirmation({ dir, provider: 'ocrspace', confirmed: true, now: NOW });
  const base = { imageUrl: URL_OK, declaredBytes: 1000, apiKey: 'k',
    paymentStateConfirmed: true, ledgerPath: path.join(dir, 'l.json'),
    ledgerInit: true, fetchFn, now: NOW };
  r = await ocrSpaceParse({ ...base, engine: 3 });
  assert.equal(r.reason, 'OCRSPACE_ENGINE_DENIED');
  r = await ocrSpaceParse({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'OCRSPACE_DATA_CLASS_DENIED');
  r = await ocrSpaceParse({ ...base, imageUrl: 'https://example.com/a.png?token=abc123456789' });
  assert.equal(r.reason, 'OCRSPACE_SECRET_DENIED');
  r = await ocrSpaceParse({ ...base, imageUrl: 'http://example.com/a.png' });
  assert.equal(r.reason, 'OCRSPACE_INPUT_INVALID');
  r = await ocrSpaceParse({ ...base, declaredBytes: 2000000 });
  assert.equal(r.reason, 'OCRSPACE_INPUT_INVALID');
  r = await ocrSpaceParse({ ...base, paidFallback: true });
  assert.equal(r.reason, 'OCRSPACE_PAID_DENIED');
  r = await ocrSpaceParse({ ...base, now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'OCRSPACE_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});
test('ws929 route hop le mock: 200, chi phi 0, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'ocrspace', confirmed: true, now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://api.ocr.space/parse/image');
    assert.ok(opts.headers.apikey.includes('CANARY'));
    const body = new URLSearchParams(opts.body);
    assert.equal(body.get('url'), URL_OK);
    assert.equal(body.get('OCREngine'), '2');
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ IsErroredOnProcessing: false,
        ParsedResults: [{ ParsedText: 'Xin chao CAI' }] }) }; };
  const r = await routeOcrSpaceParse({ imageUrl: URL_OK, declaredBytes: 1000,
    dataDir: dir, apiKey: ['CANARY', 'ocr', 'key', '1234567890'].join('-'), fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.text, 'Xin chao CAI');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
