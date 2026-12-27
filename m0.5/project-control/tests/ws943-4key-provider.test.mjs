// WS943: 4 key moi Neon/Healthchecks/Better Stack/Cartesia
// verify live 2026-12-26 HTTP 200 trong quota free, chi
// phi 0, khong the. Mock: catalog/registry/key-entry, DENY
// truoc mang 0 request, route hop le cost 0 khong lot key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeNeonPing, routeHealthchecksPing,
  routeBetterstackListMonitors, routeCartesiaTts, neonPing,
  healthchecksPing, cartesiaTts, FREE_PROVIDER_CATALOG,
  recordPaymentConfirmation } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T22:00:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws943-'));
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const jsonRes = (body, status = 200) => ({ ok: status < 300, status,
  headers: { get: () => 'application/json' },
  json: async () => body });

test('ws943 catalog/registry/key-entry 4 provider moi', () => {
  assert.equal(FREE_PROVIDER_CATALOG.neon.cap_units, 8_000);
  assert.equal(FREE_PROVIDER_CATALOG.healthchecks.cap_units, 8_000);
  assert.equal(FREE_PROVIDER_CATALOG.betterstack.cap_units, 800);
  assert.equal(FREE_PROVIDER_CATALOG.cartesia.cap_units, 16_000);
  for (const [env, prov] of [
    ['NEON_DATABASE_URL', 'neon'],
    ['HEALTHCHECKS_PING_URL', 'healthchecks'],
    ['BETTERSTACK_API_KEY', 'betterstack'],
    ['CARTESIA_API_KEY', 'cartesia']]) {
    assert.equal(PROVIDER_ENV_REGISTRY[env].provider, prov);
    assert.equal(PROVIDER_ENV_REGISTRY[env].cost_class, 'FREE');
    assert.equal(KEY_PROVIDERS[prov].envFile, `${prov}.env`);
    assert.equal(KEY_PROVIDERS[prov].envVar, env);
    assert.equal(FREE_PROVIDER_CATALOG[prov].edison_p0, true);
    assert.equal(FREE_PROVIDER_CATALOG[prov].cost_class, 'FREE');
  }
});

test('ws943 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeNeonPing({ dataDir: dir, apiKey: 'k',
    fetchFn, now: NOW });
  assert.equal(r.reason, 'NEON_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  const base = { paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await neonPing({ ...base, apiKey: 'postgres://u:p@evil.example.com/db' });
  assert.equal(r.reason, 'NEON_INPUT_INVALID');
  r = await healthchecksPing({ ...base,
    apiKey: 'https://evil.example.com/' + UUID });
  assert.equal(r.reason, 'HEALTHCHECKS_INPUT_INVALID');
  r = await cartesiaTts({ ...base, apiKey: 'k', text: 'Xin chao',
    voiceId: UUID, model: 'sonic-3.6' });
  assert.equal(r.reason, 'CARTESIA_INPUT_INVALID');
  r = await cartesiaTts({ ...base, apiKey: 'k', text: 'x'.repeat(2001),
    voiceId: UUID });
  assert.equal(r.reason, 'CARTESIA_INPUT_INVALID');
  r = await cartesiaTts({ ...base, apiKey: 'k', text: 'Xin chao',
    voiceId: UUID, dataClass: 'private' });
  assert.equal(r.reason, 'CARTESIA_DATA_CLASS_DENIED');
  assert.equal(counter.n, 0);
});

test('ws943 route hop le cost 0, khong lot key', async () => {
  const dir = tmpDir();
  for (const prov of ['neon', 'healthchecks', 'betterstack', 'cartesia']) {
    recordPaymentConfirmation({ dir, provider: prov,
      confirmed: true, now: NOW });
  }
  const seen = [];
  const fetchFn = async (url, opts) => {
    seen.push({ url: String(url), opts });
    if (String(url).endsWith('/sql')) {
      assert.equal(JSON.parse(opts.body).query, 'SELECT 1 AS ok');
      return jsonRes({ rows: [{ ok: 1 }] });
    }
    if (String(url).startsWith('https://hc-ping.com/')) {
      return { ok: true, status: 200,
        headers: { get: () => 'text/plain' },
        text: async () => 'OK' };
    }
    if (String(url).includes('betterstack')) {
      return jsonRes({ data: [{ attributes: { status: 'up',
        monitor_type: 'status', pronounceable_name: 'rieng',
        url: 'https://rieng.example.com' } }] });
    }
    if (String(url).includes('cartesia')) {
      const wav = Buffer.concat([Buffer.from('RIFF'),
        Buffer.alloc(64)]);
      return { ok: true, status: 200,
        headers: { get: () => 'audio/wav' },
        arrayBuffer: async () => wav.buffer.slice(
          wav.byteOffset, wav.byteOffset + wav.byteLength) };
    }
    throw new Error('unexpected ' + url);
  };
  const conn = 'postgresql://u:p@ep-x-pooler.ap-southeast-1.aws.neon.tech/db';
  let r = await routeNeonPing({ dataDir: dir, apiKey: conn,
    fetchFn, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.cost_usd, 0);
  assert.equal(r.network_calls, 1);
  assert.ok(!JSON.stringify(r).includes("u:p@"));
  const ping = 'https://hc-ping.com/' + UUID;
  r = await routeHealthchecksPing({ dataDir: dir, apiKey: ping,
    fetchFn, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.ping, 'OK');
  assert.ok(!JSON.stringify(r).includes(UUID));
  r = await routeBetterstackListMonitors({ dataDir: dir,
    apiKey: 'bs-key', fetchFn, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.monitor_count, 1);
  assert.deepEqual(r.statuses, ['up']);
  assert.ok(!JSON.stringify(r).includes('rieng'));
  r = await routeCartesiaTts({ dataDir: dir, apiKey: 'ct-key',
    text: 'Xin chào', voiceId: UUID, fetchFn, now: NOW });
  assert.equal(r.ok, true); assert.equal(r.cost_usd, 0);
  assert.equal(r.quota_settled, 8);
  assert.ok(!JSON.stringify(r).includes('ct-key'));
  assert.equal(seen.length, 4);
});
