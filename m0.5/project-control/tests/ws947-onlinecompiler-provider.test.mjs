// WS947: OnlineCompiler Free verify live 2026-12-26 HTTP
// 200 trong quota free, chi phi 0, khong the. Mock:
// catalog/registry/key-entry, DENY truoc mang 0 request,
// route hop le cost 0 khong lot key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeOnlinecompilerRunCode, onlinecompilerRunCode,
  FREE_PROVIDER_CATALOG, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T23:56:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws947-'));
const jsonRes = (body, status = 200) => ({ ok: status < 300, status,
  headers: { get: () => 'application/json' },
  json: async () => body });

test('ws947 catalog/registry/key-entry OnlineCompiler', () => {
  const cat = FREE_PROVIDER_CATALOG.onlinecompiler;
  assert.equal(cat.cap_units, 80_000);
  assert.equal(cat.host, 'api.onlinecompiler.io');
  assert.equal(cat.cost_class, 'FREE');
  assert.equal(cat.edison_p0, true);
  assert.deepEqual(cat.endpoints, ['/api/run-code-sync/']);
  assert.ok(cat.models.includes('python-3.14'));
  assert.equal(PROVIDER_ENV_REGISTRY.ONLINECOMPILER_API_KEY.provider,
    'onlinecompiler');
  assert.equal(PROVIDER_ENV_REGISTRY.ONLINECOMPILER_API_KEY.cost_class,
    'FREE');
  assert.equal(KEY_PROVIDERS.onlinecompiler.envVar,
    'ONLINECOMPILER_API_KEY');
  assert.equal(KEY_PROVIDERS.onlinecompiler.envFile,
    'onlinecompiler.env');
});

test('ws947 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeOnlinecompilerRunCode({ dataDir: dir,
    apiKey: 'k', code: 'print(1+1)', fetchFn, now: NOW });
  assert.equal(r.reason, 'ONLINECOMPILER_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  const base = { paymentStateConfirmed: true, apiKey: 'k',
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await onlinecompilerRunCode({ ...base, code: 'print(1)',
    compiler: 'ruby-99' });
  assert.equal(r.reason, 'ONLINECOMPILER_INPUT_INVALID');
  r = await onlinecompilerRunCode({ ...base,
    code: 'x'.repeat(65537) });
  assert.equal(r.reason, 'ONLINECOMPILER_INPUT_INVALID');
  r = await onlinecompilerRunCode({ ...base, code: 'print(1)',
    files: [{ name: 'a.txt', content: 'x' }] });
  assert.equal(r.reason, 'ONLINECOMPILER_INPUT_INVALID');
  r = await onlinecompilerRunCode({ ...base, code: 'print(1)',
    dataClass: 'private' });
  assert.equal(r.reason, 'ONLINECOMPILER_DATA_CLASS_DENIED');
  r = await onlinecompilerRunCode({ ...base,
    code: 'api_key = "abcdefgh12345678"' });
  assert.equal(r.reason, 'ONLINECOMPILER_SECRET_DENIED');
  assert.equal(counter.n, 0);
});

test('ws947 route hop le cost 0, khong lot key', async () => {
  const dir = tmpDir();
  recordPaymentConfirmation({ dir, provider: 'onlinecompiler',
    confirmed: true, now: NOW });
  const seen = [];
  const fetchFn = async (url, opts) => {
    seen.push({ url: String(url), opts });
    return jsonRes({ output: '2\n', error: '', status: 'success',
      exit_code: 0, time: '0.0325', memory: '13580',
      truncated: false });
  };
  const r = await routeOnlinecompilerRunCode({ dataDir: dir,
    apiKey: 'oc-test-key', code: 'print(1+1)', fetchFn, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.output, '2\n');
  assert.equal(r.exit_code, 0);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 1);
  assert.equal(r.quota_settled, 1);
  assert.ok(!JSON.stringify(r).includes('oc-test-key'));
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url,
    'https://api.onlinecompiler.io/api/run-code-sync/');
  assert.equal(seen[0].opts.headers.Authorization, 'oc-test-key');
  assert.deepEqual(JSON.parse(seen[0].opts.body),
    { compiler: 'python-3.14', code: 'print(1+1)', input: '' });
});
