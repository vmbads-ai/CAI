// WS936: 5 key moi (Speechify da co code WS931 + Mapricot/
// Creatomate/Browserless/Zilliz) verify live 2026-12-26
// HTTP 200/202 trong quota free, chi phi 0, khong the.
// Mock: catalog/registry/key-entry, DENY truoc mang 0
// request (chua xac nhan/private/paid/input la), route hop
// le cost 0 khong lot key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeMapricotGeocode, routeCreatomateRenderImage,
  routeBrowserlessContent, routeZillizDescribeCluster,
  routeZillizListCollections, mapricotGeocode,
  creatomateRenderImage, browserlessContent,
  zillizListCollections, FREE_PROVIDER_CATALOG,
  recordPaymentConfirmation } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY } from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const NOW = Date.parse('2026-12-26T17:30:00+07:00');
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws936-'));
const jsonRes = (body, status = 200) => ({ ok: status < 300, status,
  headers: { get: () => 'application/json' },
  json: async () => body });

test('ws936 catalog/registry/key-entry 4 provider moi', () => {
  assert.equal(FREE_PROVIDER_CATALOG.mapricot.cap_units, 200_000);
  assert.equal(FREE_PROVIDER_CATALOG.creatomate.cap_units, 40);
  assert.equal(FREE_PROVIDER_CATALOG.creatomate.cost_class, 'GIFTED');
  assert.equal(FREE_PROVIDER_CATALOG.browserless.cap_units, 800);
  assert.equal(FREE_PROVIDER_CATALOG.zilliz.cap_units, 2_000_000);
  for (const [env, prov, cc] of [
    ['MAPRICOT_API_KEY', 'mapricot', 'FREE'],
    ['CREATOMATE_API_KEY', 'creatomate', 'GIFTED'],
    ['BROWSERLESS_API_KEY', 'browserless', 'FREE'],
    ['ZILLIZ_API_KEY', 'zilliz', 'FREE'],
    ['SPEECHIFY_API_KEY', 'speechify', 'FREE']]) {
    assert.equal(PROVIDER_ENV_REGISTRY[env].provider, prov);
    assert.equal(PROVIDER_ENV_REGISTRY[env].cost_class, cc);
    assert.equal(KEY_PROVIDERS[prov].envFile, `${prov}.env`);
    assert.equal(FREE_PROVIDER_CATALOG[prov].edison_p0, true);
  }
});

test('ws936 DENY truoc mang 0 request', async () => {
  const counter = { n: 0 };
  const fetchFn = async () => { counter.n += 1; throw new Error('no'); };
  const dir = tmpDir();
  let r = await routeMapricotGeocode({ query: 'Ha Noi',
    dataDir: dir, apiKey: 'k', fetchFn, now: NOW });
  assert.equal(r.reason, 'MAPRICOT_PAYMENT_STATE_UNCONFIRMED');
  assert.equal(r.network_calls, 0);
  const base = { apiKey: 'k', paymentStateConfirmed: true,
    ledgerPath: path.join(dir, 'l.json'), ledgerInit: true,
    fetchFn, now: NOW };
  r = await mapricotGeocode({ ...base, query: 'x'.repeat(201) });
  assert.equal(r.reason, 'MAPRICOT_INPUT_INVALID');
  r = await creatomateRenderImage({ ...base, source: {
    output_format: 'mp4', width: 480, height: 270,
    elements: [{ type: 'text', text: 'hi' }] } });
  assert.equal(r.reason, 'CREATOMATE_INPUT_INVALID');
  r = await creatomateRenderImage({ ...base, source: {
    output_format: 'png', width: 1920, height: 1080,
    elements: [{ type: 'text', text: 'hi' }] } });
  assert.equal(r.reason, 'CREATOMATE_INPUT_INVALID');
  r = await creatomateRenderImage({ ...base, source: {
    output_format: 'png', width: 480, height: 270,
    elements: [{ type: 'video', text: 'hi' }] } });
  assert.equal(r.reason, 'CREATOMATE_INPUT_INVALID');
  r = await browserlessContent({ ...base,
    url: 'http://127.0.0.1/admin' });
  assert.equal(r.reason, 'BROWSERLESS_INTRANET_DENIED');
  r = await browserlessContent({ ...base,
    url: 'https://example.com', dataClass: 'private' });
  assert.equal(r.reason, 'BROWSERLESS_DATA_CLASS_DENIED');
  r = await zillizListCollections({ ...base,
    clusterEndpoint: 'https://evil.example.com' });
  assert.equal(r.reason, 'ZILLIZ_INPUT_INVALID');
  r = await mapricotGeocode({ ...base, query: 'Ha Noi',
    paidFallback: true });
  assert.equal(r.reason, 'MAPRICOT_PAID_DENIED');
  assert.equal(counter.n, 0);
});

test('ws936 route hop le mock 4 provider: cost 0, khong lot key', async () => {
  const dir = tmpDir();
  for (const prov of ['mapricot', 'creatomate', 'browserless', 'zilliz']) {
    recordPaymentConfirmation({ dir, provider: prov,
      confirmed: true, now: NOW });
  }
  const key = 'CANARY-ws936-secret-value';
  let r = await routeMapricotGeocode({ query: 'Ho Chi Minh',
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url, opts) => {
      assert.ok(url.startsWith(
        'https://api.mapricot.com/geocoding/v1/search?q='));
      assert.equal(opts.method, 'GET');
      return jsonRes({ attribution: 'Mapricot', results: [
        { name: 'Ho Chi Minh', label: 'HCMC', lat: 10.8, lon: 106.6,
          type: 'locality' }] }); } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.results[0].lat, 10.8);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.quota_settled, 1);

  r = await routeCreatomateRenderImage({ source: {
      output_format: 'png', width: 480, height: 270,
      elements: [{ type: 'text', text: 'CAI 42', font_size: 48 }] },
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url) => {
      assert.equal(url, 'https://api.creatomate.com/v2/renders');
      return jsonRes({ id: 'r1', status: 'planned',
        url: 'https://cdn.example/r1.png' }, 202); } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.render_status, 'planned');
  assert.equal(r.quota_settled, 1);

  r = await routeBrowserlessContent({ url: 'https://example.com',
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url, opts) => {
      assert.equal(url, 'https://production-sfo.browserless.io/content');
      assert.deepEqual(JSON.parse(opts.body),
        { url: 'https://example.com' });
      return { ok: true, status: 200,
        headers: { get: () => 'text/html' },
        text: async () => '<title>Example Domain</title>' }; } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.html.includes('Example Domain'));
  assert.equal(r.quota_settled, 4);

  r = await routeZillizDescribeCluster({
    clusterId: 'in03-abc123', dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url) => {
      assert.equal(url,
        'https://api.cloud.zilliz.com/v2/clusters/in03-abc123');
      return jsonRes({ code: 0, data: { clusterId: 'in03-abc123',
        status: 'RUNNING', plan: 'Serverless',
        connectAddress: 'https://in03-abc123.serverless.aws-eu-central-1.cloud.zilliz.com' } }); } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.cluster_status, 'RUNNING');

  r = await routeZillizListCollections({
    clusterEndpoint: 'https://in03-abc123.serverless.aws-eu-central-1.cloud.zilliz.com',
    dataDir: dir, apiKey: key, now: NOW,
    fetchFn: async (url) => {
      assert.equal(url, 'https://in03-abc123.serverless.'
        + 'aws-eu-central-1.cloud.zilliz.com/v2/vectordb/collections/list');
      return jsonRes({ code: 0, data: [] }); } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.collections, []);
  assert.ok(!JSON.stringify(r).includes('CANARY'));
});
