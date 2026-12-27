// WS930: DeepL Developer 1 trieu ky tu mot lan khong the, chi
// dich van ban cong khai/da loc; private/secret/paid/het han/
// chua xac nhan/ngon ngu la DENY truoc mang 0 request; hop le
// (mock) qua routeDeeplTranslate + ledger tron doi + xac nhan
// khong the, chi phi 0, key khong lot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeDeeplTranslate, deeplTranslate,
  FREE_PROVIDER_CATALOG, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T09:05:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws930-'));

test('ws930 catalog/registry/key-entry deepl GIFTED translate', () => {
  const cat = FREE_PROVIDER_CATALOG.deepl;
  assert.equal(cat.host, 'api-free.deepl.com');
  assert.equal(cat.cost_class, 'GIFTED');
  assert.deepEqual([...cat.endpoints], ['/v2/translate']);
  assert.equal(cat.quota_period, 'lifetime');
  assert.equal(cat.cap_units, 800_000);
  assert.equal(PROVIDER_ENV_REGISTRY.DEEPL_API_KEY.provider, 'deepl');
  assert.equal(PROVIDER_ENV_REGISTRY.DEEPL_API_KEY.cost_class, 'GIFTED');
  assert.equal(KEY_PROVIDERS.deepl.envVar, 'DEEPL_API_KEY');
  assert.equal(KEY_PROVIDERS.deepl.envFile, 'deepl.env');
  assert.equal(KEY_PROVIDERS.deepgram.envFile, 'deepgram.env');
});

test('ws930 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeDeeplTranslate({ text: 'Hello world',
    targetLang: 'VI', dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'DEEPL_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  recordPaymentConfirmation({ dir, provider: 'deepl',
    confirmed: true, now: NOW });
  const base = { text: 'Hello world', targetLang: 'VI', apiKey: 'k',
    paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await deeplTranslate({ ...base, dataClass: 'private' });
  assert.equal(r.reason, 'DEEPL_DATA_CLASS_DENIED');
  r = await deeplTranslate({ ...base, targetLang: 'XX' });
  assert.equal(r.reason, 'DEEPL_INPUT_INVALID');
  r = await deeplTranslate({ ...base, text: 'x'.repeat(10001) });
  assert.equal(r.reason, 'DEEPL_INPUT_INVALID');
  r = await deeplTranslate({ ...base, paidFallback: true });
  assert.equal(r.reason, 'DEEPL_PAID_DENIED');
  r = await deeplTranslate({ ...base,
    now: Date.parse('2027-03-01T00:00:00+07:00') });
  assert.equal(r.reason, 'DEEPL_RECHECK_EXPIRED');
  assert.equal(counter.n, 0);
});

test('ws930 route hop le mock: 200, chi phi 0, khong lot key', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'deepl',
    confirmed: true, now: NOW });
  const fetchFn = async (url, opts) => { counter.n += 1;
    assert.equal(url, 'https://api-free.deepl.com/v2/translate');
    assert.ok(opts.headers.Authorization.startsWith('DeepL-Auth-Key '));
    const body = JSON.parse(opts.body);
    assert.deepEqual(body.text, ['Hello world']);
    assert.equal(body.target_lang, 'VI');
    return { ok: true, status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ billed_characters: 11,
        translations: [{ detected_source_language: 'EN',
          text: 'Xin chao the gioi' }] }) }; };
  const r = await routeDeeplTranslate({ text: 'Hello world',
    targetLang: 'VI', dataDir: dir,
    apiKey: 'CANARY-deepl-key-1234567890', fetchFn, now: NOW });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.translations, ['Xin chao the gioi']);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 1);
  assert.equal(r.quota_settled, 11);
  assert.equal(counter.n, 1);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
