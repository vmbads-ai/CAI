// WS923: Daytona sandbox credit tang, networkBlockAll, xoa sau
// chay, DENY truoc mang khi chua xac nhan khong the/PAYG.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FREE_PROVIDER_CATALOG, daytonaSandboxTest,
  routeDaytonaSandbox, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

test('ws923 registry + catalog + hop nhap key khop', () => {
  const reg = PROVIDER_ENV_REGISTRY.DAYTONA_API_KEY;
  assert.equal(reg.provider, 'daytona');
  assert.equal(reg.host, 'app.daytona.io');
  assert.equal(reg.cost_class, 'GIFTED');
  const cat = FREE_PROVIDER_CATALOG.daytona;
  assert.equal(cat.envVar, 'DAYTONA_API_KEY');
  assert.equal(cat.host, reg.host);
  assert.equal(cat.recheck_by, reg.trial_expires_at);
  assert.equal(cat.cap_units, 16000);
  assert.equal(KEY_PROVIDERS.daytona.envFile, 'daytona.env');
});

test('ws923 DENY truoc mang, 0 call', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('no'); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws923-'));
  const base = { command: 'echo hi', apiKey: 'k', fetchFn,
    ledgerPath: path.join(dir, 'ledger.json'), ledgerInit: true };
  assert.equal((await daytonaSandboxTest(base)).reason,
    'DAYTONA_PAYMENT_STATE_UNCONFIRMED');
  const conf = { paymentStateConfirmed: true };
  assert.equal((await daytonaSandboxTest({ ...base, ...conf,
    dataClass: 'private' })).reason, 'DAYTONA_DATA_CLASS_DENIED');
  assert.equal((await daytonaSandboxTest({ ...base, ...conf,
    payAsYouGo: true })).reason, 'DAYTONA_PAID_DENIED');
  assert.equal((await daytonaSandboxTest({ ...base, ...conf,
    maxRunSeconds: 7200 })).reason, 'DAYTONA_INPUT_INVALID');
  assert.equal(calls, 0);
  const r = await routeDaytonaSandbox({ command: 'echo hi',
    dataDir: dir, apiKey: 'k', fetchFn });
  assert.equal(r.ok, false);
  assert.equal(r.network_calls, 0);
  assert.equal(calls, 0);
});

test('ws923 thanh cong fetch gia: tao block mang, exec, xoa, cost 0', async () => {
  const seen = [];
  const fetchFn = async (url, opts) => {
    seen.push([url, opts]);
    const json = (obj, status = 200) => ({ ok: status < 300, status,
      json: async () => obj, headers: { get: () => 'application/json' } });
    if (opts.method === 'DELETE') return json({}, 200);
    if (url === 'https://app.daytona.io/api/sandbox') {
      const body = JSON.parse(opts.body);
      assert.equal(body.networkBlockAll, true);
      assert.equal(body.public, false);
      assert.ok(body.ttlMinutes <= 65);
      return json({ id: 'sb-test-1', state: 'started',
        toolboxProxyUrl: 'https://proxy.app.daytona.io/toolbox' });
    }
    assert.ok(url.endsWith('/toolbox/sb-test-1/process/execute'));
    assert.equal(JSON.parse(opts.body).command, 'echo cai-daytona-ok');
    return json({ exitCode: 0, result: 'cai-daytona-ok\n' });
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws923-'));
  recordPaymentConfirmation({ dir, provider: 'daytona', confirmed: true });
  const r = await routeDaytonaSandbox({
    command: 'echo cai-daytona-ok', dataDir: dir, apiKey: 'k-test',
    fetchFn, maxRunSeconds: 900 });
  assert.equal(r.ok, true);
  assert.equal(r.stdout.trim(), 'cai-daytona-ok');
  assert.equal(r.sandbox_deleted, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 3);
  assert.ok(seen.every(([, o]) => o.headers.Authorization === 'Bearer k-test'));
});
