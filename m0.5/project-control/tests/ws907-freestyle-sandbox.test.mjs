// WS907: Freestyle sandbox VM free, firewall rong, xoa sau chay,
// DENY truoc mang khi chua xac nhan Free khong the/PAYG.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FREE_PROVIDER_CATALOG, freestyleSandboxTest,
  routeFreestyleSandbox, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

test('ws907 registry + catalog + hop nhap key khop', () => {
  const reg = PROVIDER_ENV_REGISTRY.FREESTYLE_API_KEY;
  assert.equal(reg.provider, 'freestyle');
  assert.equal(reg.host, 'api.freestyle.sh');
  assert.equal(reg.cost_class, 'FREE');
  const cat = FREE_PROVIDER_CATALOG.freestyle;
  assert.equal(cat.envVar, 'FREESTYLE_API_KEY');
  assert.equal(cat.host, reg.host);
  assert.equal(cat.recheck_by, reg.trial_expires_at);
  assert.equal(cat.cap_units, 288000);
  assert.equal(KEY_PROVIDERS.freestyle.envFile, 'freestyle.env');
});

test('ws907 DENY truoc mang, 0 call', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('no'); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws907-'));
  const base = { command: 'echo hi', apiKey: 'k', fetchFn,
    ledgerPath: path.join(dir, 'ledger.json'), ledgerInit: true };
  // Chua xac nhan Free khong the/PAYG -> DENY (edison_p0).
  assert.equal((await freestyleSandboxTest(base)).reason,
    'FREESTYLE_PAYMENT_STATE_UNCONFIRMED');
  const conf = { paymentStateConfirmed: true };
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    dataClass: 'private' })).reason, 'FREESTYLE_DATA_CLASS_DENIED');
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    payAsYouGo: true })).reason, 'FREESTYLE_PAID_DENIED');
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    paymentMethodPresent: true })).reason, 'FREESTYLE_PAID_DENIED');
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    maxRunSeconds: 7200 })).reason, 'FREESTYLE_INPUT_INVALID');
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    timeoutMs: 600000 })).reason, 'FREESTYLE_INPUT_INVALID');
  assert.equal((await freestyleSandboxTest({ ...base, ...conf,
    command: 'echo api_key=abcdefgh12345678' })).reason,
    'FREESTYLE_SECRET_DENIED');
  assert.equal(calls, 0);
  // Route that thieu xac nhan dashboard: 0 mang.
  const r = await routeFreestyleSandbox({ command: 'echo hi',
    dataDir: dir, apiKey: 'k', fetchFn });
  assert.equal(r.ok, false);
  assert.equal(r.network_calls, 0);
  assert.equal(calls, 0);
});

test('ws907 thanh cong fetch gia: tao firewall rong, exec, xoa, cost 0', async () => {
  const seen = [];
  const fetchFn = async (url, opts) => {
    seen.push([url, opts]);
    if (opts.method === 'DELETE') {
      return { ok: true, status: 204, json: async () => { throw 0; },
        text: async () => '', headers: { get: () => '' } };
    }
    const body = JSON.parse(opts.body);
    if (url.endsWith('/v5/vms')) {
      assert.deepEqual(body.firewall, { rules: [] });
      assert.equal(body.autoDeleteSeconds, 0);
      assert.equal(body.automaticRestart, false);
      assert.ok(body.ttlSeconds <= 3900);
      assert.ok(body.maxRunTotalSeconds <= 3600);
      return { ok: true, status: 201,
        json: async () => ({ id: 'vm-test-1' }),
        headers: { get: () => 'application/json' } };
    }
    assert.ok(url.endsWith('/v5/vms/vm-test-1/exec-await'));
    assert.equal(body.command, 'echo cai-freestyle-ok');
    return { ok: true, status: 200,
      json: async () => ({ statusCode: 0, stdout: 'cai-freestyle-ok\n',
        stderr: '' }),
      headers: { get: () => 'application/json' } };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws907-'));
  recordPaymentConfirmation({ dir, provider: 'freestyle', confirmed: true });
  const r = await routeFreestyleSandbox({
    command: 'echo cai-freestyle-ok', dataDir: dir, apiKey: 'k-test',
    fetchFn, maxRunSeconds: 900 });
  assert.equal(r.ok, true);
  assert.equal(r.stdout.trim(), 'cai-freestyle-ok');
  assert.equal(r.vm_deleted, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.network_calls, 3);
  assert.ok(seen.every(([u]) => u.startsWith('https://api.freestyle.sh/v5/')));
  assert.ok(seen.every(([, o]) => o.headers.Authorization === 'Bearer k-test'));
});
