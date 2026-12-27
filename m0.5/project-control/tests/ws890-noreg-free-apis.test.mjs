// WS890: API free khong the/khong dang ky shipped (Kilo+OVH anonymous)
// + theo doi danh muc awesome-freellm-apis tu cap nhat an toan.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  NO_KEY_PROVIDER_REGISTRY, validateNoKeyProviderRegistry,
  reserveNoKeyProviderSlot,
} from '../local-task-dispatch.mjs';
import {
  buildNoRegConfig, ensureNoRegConfig, parseCatalogReadme, parseCatalogJson,
  diffCatalog, refreshNoRegCatalog, noRegStatus, CATALOG_MAX_BYTES,
  CATALOG_SECONDARY_SOURCES, ovhAnonymousChat,
} from '../product-noreg-providers.mjs';
import { grantSimple, setMode, setAdvancedToggle } from '../product-resilience.mjs';
import { tavilyKeylessSearch, routeFreeProvider,
  recordPaymentConfirmation } from '../product-free-providers.mjs';

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws890-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const README = [
  '| Provider | Models | Access | Max Ctx | Modalities | API Key |',
  '| --- | --- | --- | --- | --- | --- |',
  '| Kilo Code | 16 | No card | 1M | Text | Get Key |',
  '| OVHcloud AI Endpoints | 8 | No card | 262K | Text | Get Key |',
  '| Grok (xAI) | 2 | Card required | 131K | Text | Get Key |',
  '| NewThing AI | 3 | No card | 128K | Text | Get Key |',
].join('\n');

test('ws890 shipped config: Kilo+OVH khong auth, cost 0, khong Mistral/paid', () => {
  const cfg = buildNoRegConfig();
  assert.deepEqual(Object.keys(cfg.providers).sort(), ['kilo', 'ovh', 'vlmrun']);
  const text = JSON.stringify(cfg);
  assert.ok(!/auth|headers|mistral/i.test(text), text);
  // Chi apiKey RONG cho OVH (OpenCode san sang, khong gui Authorization).
  assert.equal(cfg.providers.ovh.settings.apiKey, '');
  assert.ok(!text.includes('apiKey":"') || text.includes('apiKey":""'));
  assert.equal(cfg.providers.ovh.settings.baseURL,
    'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1');
  assert.deepEqual(Object.keys(cfg.providers.ovh.models),
    ['Qwen3.8-27B']);
  for (const p of Object.values(cfg.providers)) {
    for (const m of Object.values(p.models)) {
      assert.deepEqual(m.cost, { input: 0, output: 0 });
    }
  }
  assert.equal(NO_KEY_PROVIDER_REGISTRY.ovh.rate_per_minute, 2);
  // Registry gate chap nhan config shipped cho ca hai provider.
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['ovh/Qwen3.8-27B'], config: cfg }).ok, true);
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['kilo/kilo-auto/free'], config: cfg }).ok, true);
  // Mistral / model ngoai allowlist / auth deu DENY.
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['ovh/Mistral-Small-3.2-24B-Instruct-2506'], config: cfg }).ok, false);
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['ovh/Qwen3.5-9B'], config: cfg }).ok, false);
  // WS906: 2 model OVH het quota anonymous (429) -> DENY.
  for (const dead of ['ovh/gpt-oss-120b', 'ovh/DeepSeek-V4.1-Flash-1017']) {
    assert.equal(validateNoKeyProviderRegistry(
      { models: [dead], config: cfg }).ok, false, dead);
  }
  const withAuth = buildNoRegConfig();
  withAuth.providers.ovh.settings.apiKey = 'literal';
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['ovh/Qwen3.8-27B'], config: withAuth }).reason,
  'NO_KEY_PROVIDER_AUTH_DENIED');
  const extra = buildNoRegConfig();
  extra.providers.ovh.models['Mistral-Small-3.2-24B-Instruct-2506'] = {};
  assert.equal(validateNoKeyProviderRegistry(
    { models: ['ovh/Qwen3.8-27B'], config: extra }).ok, false);
});

test('ws890 tran noi bo OVH 2/phut/model', () => {
  const t0 = 1_800_000_000_000;
  assert.equal(reserveNoKeyProviderSlot('ovh', 'Qwen3.8-27B', t0).ok, true);
  assert.equal(reserveNoKeyProviderSlot('ovh', 'Qwen3.8-27B', t0 + 1000).ok, true);
  const third = reserveNoKeyProviderSlot('ovh', 'Qwen3.8-27B', t0 + 2000);
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'NO_KEY_RATE_LIMIT_LOCAL');
  assert.ok(third.waitMs > 0 && third.waitMs <= 60000);
  // Sau 60s suat hoi.
  assert.equal(reserveNoKeyProviderSlot('ovh', 'Qwen3.8-27B', t0 + 61000).ok, true);
});

test('ws890 parser + diff: metadata vetted, moi chi candidate', () => {
  const parsed = parseCatalogReadme(README);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows.length, 4);
  const diff = diffCatalog(parsed.rows);
  assert.deepEqual(diff.disabled, []);
  assert.equal(diff.vetted.ovh.models, 8);
  assert.equal(diff.vetted.kilo.access, 'No card');
  assert.deepEqual(diff.candidates.map((c) => c.name), ['Grok (xAI)', 'NewThing AI']);
  assert.ok(diff.candidates.every((c) => c.status === 'candidate-pending-vetting'));
  // Provider moi khong bao gio vao config shipped.
  assert.ok(!JSON.stringify(buildNoRegConfig()).includes('NewThing'));
});

test('ws890 dong thuan: chi nguon chinh bao thi suspect, +1 kho phu thi tu tat', () => {
  const carded = README.replace('| OVHcloud AI Endpoints | 8 | No card |',
    '| OVHcloud AI Endpoints | 8 | Card required |');
  // Chi nguon chinh: suspect, chua tat (tranh tat oan).
  const d0 = diffCatalog(parseCatalogReadme(carded).rows);
  assert.deepEqual(d0.disabled, []);
  assert.deepEqual(d0.suspect, ['ovh']);
  // Kho phu cung bao OVH can the: tu tat fail-closed.
  const secondary = parseCatalogJson(JSON.stringify({ providers: [
    { name: 'OVHcloud', access: 'card required' },
    { name: 'Kilo Code', access: 'no card', anonymous_access: true },
    { name: 'NewThing AI', access: 'no card' },
  ] })).rows;
  const d1 = diffCatalog(parseCatalogReadme(carded).rows, [secondary]);
  assert.deepEqual(d1.disabled, ['ovh']);
  assert.equal(d1.vetted.ovh.disabledReason, 'access-changed-card-or-paid');
  assert.equal(d1.vetted.ovh.sourcesAgreeing, 2);
  const removed = README.split('\n').filter((l) => !l.includes('Kilo Code')).join('\n');
  const d2 = diffCatalog(parseCatalogReadme(removed).rows,
    [[{ name: 'OVHcloud AI Endpoints', models: 8, access: 'no card' }]]);
  assert.deepEqual(d2.disabled, ['kilo']);
  const cfg = buildNoRegConfig({ disabled: d1.disabled });
  assert.deepEqual(Object.keys(cfg.providers), ['kilo', 'vlmrun']); // WS934: vlmrun khong trong bang danh muc chinh, khong bi tat theo OVH
  // Candidate >=2 nguon duoc uu tien cao, van khong tu bat.
  const d3 = diffCatalog(parseCatalogReadme(README).rows, [secondary]);
  const nt = d3.candidates.find((c) => c.name === 'NewThing AI');
  assert.equal(nt.sources, 2);
  assert.equal(nt.priority, 'high');
  assert.equal(CATALOG_SECONDARY_SOURCES.length, 3);
});

test('ws890 refresh: ghi state+config, loi mang/parse/qua co giu ban tot cuoi', async (t) => {
  const dir = tmp(t);
  grantSimple(dir);
  const okFetch = async (url) => ({
    ok: true, status: 200,
    text: async () => (url.endsWith('status.json') ? '{"ok":true}'
      : url.endsWith('.json')
        ? JSON.stringify([{ name: 'OVHcloud', access: 'no card' },
          { name: 'Kilo Code', access: 'no card' }])
        : README),
  });
  const r1 = await refreshNoRegCatalog({ dir, fetchImpl: okFetch, force: true });
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.state.providersInCatalog, 4);
  assert.ok(fs.existsSync(path.join(dir, 'opencode-noreg.json')));
  assert.ok(r1.config.sha256.length === 64);
  // Chua du 6 gio thi khong fetch lai.
  let calls = 0;
  const counting = async () => { calls++; throw new Error('must not fetch'); };
  const r2 = await refreshNoRegCatalog({ dir, fetchImpl: counting });
  assert.equal(r2.skipped, true);
  assert.equal(calls, 0);
  // Loi mang / parse hong / qua co: giu state cu.
  for (const bad of [
    async () => { throw new Error('down'); },
    async () => ({ ok: true, status: 200, text: async () => 'khong co bang' }),
    async () => ({ ok: true, status: 200, text: async () => 'x'.repeat(CATALOG_MAX_BYTES + 1) }),
  ]) {
    const r = await refreshNoRegCatalog({ dir, fetchImpl: bad, force: true });
    assert.equal(r.ok, false);
    assert.equal(r.keptLastGood, true);
    assert.equal(r.state.readmeSha256, r1.state.readmeSha256);
  }
  // Timeout giu ban cu.
  const slow = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort',
      () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
  });
  const rt = await refreshNoRegCatalog(
    { dir, fetchImpl: slow, force: true, timeoutMs: 20 });
  assert.equal(rt.reason, 'CATALOG_TIMEOUT');
  assert.equal(rt.keptLastGood, true);
});

test('ws890 refresh ton trong quyen: chua cap / tat mang Nang cao thi khong fetch', async (t) => {
  const dir = tmp(t);
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('must not fetch'); };
  const r1 = await refreshNoRegCatalog({ dir, fetchImpl, force: true });
  assert.equal(r1.ok, false);
  assert.equal(calls, 0);
  grantSimple(dir);
  setMode(dir, 'advanced');
  setAdvancedToggle(dir, 'network', false);
  const r2 = await refreshNoRegCatalog({ dir, fetchImpl, force: true });
  assert.equal(r2.ok, false);
  assert.equal(calls, 0);
});

test('ws890 ensure config + status tieng Viet, candidate khong tu bat', (t) => {
  const dir = tmp(t);
  const cfg = ensureNoRegConfig(dir);
  assert.deepEqual(cfg.providers.sort(), ['kilo', 'ovh', 'vlmrun']);
  const st = noRegStatus(dir);
  assert.equal(st.registrationRequired, false);
  assert.equal(st.cardRequired, false);
  assert.equal(st.paidFallback, false);
  assert.ok(st.providers.every((p) => p.enabled));
  assert.ok(st.candidates.some((c) => c.provider === 'ai-horde'
    && c.status === 'shipped-noreg-text'));
  assert.ok(st.candidates.some((c) => c.provider === 'llm7'));
  assert.match(st.notice, /không cần thẻ, không cần đăng ký/);
});

test('ws890 Tavily keyless: khong Authorization, 429 bao binh dan, cam x402', async () => {
  let seen;
  const okFetch = async (url, opts) => {
    seen = { url, headers: opts.headers, body: JSON.parse(opts.body) };
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ results: [{ title: 'A', url: 'https://example.com',
        content: 'noi dung', score: 0.9 }] }) };
  };
  const r = await tavilyKeylessSearch({ query: 'Node.js LTS moi nhat', fetchFn: okFetch });
  assert.equal(r.ok, true);
  assert.equal(r.keyless, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(seen.headers['X-Tavily-Access-Mode'], 'keyless');
  assert.equal(seen.headers.Authorization, undefined);
  assert.equal(seen.body.search_depth, 'basic');
  const cap = await tavilyKeylessSearch({ query: 'abc def',
    fetchFn: async () => ({ ok: false, status: 429,
      headers: { get: () => 'application/json' },
      json: async () => ({ error: { code: 'ip_rate_limit_exceeded' } }) }) });
  assert.equal(cap.ok, false);
  assert.match(cap.notice, /chạm trần/);
  assert.match(cap.notice, /không cần thẻ/);
  assert.equal(cap.paid_fallback, false);
  // Query chua secret bi chan truoc mang.
  let calls = 0;
  const denied = await tavilyKeylessSearch({ query: 'key ' + ['tvly', 'abcdefghijklmnop1234'].join('-'),
    fetchFn: async () => { calls++; throw new Error('no'); } });
  assert.equal(denied.ok, false);
  assert.equal(calls, 0);
});

test('ws890 route Tavily: keyless truoc, 429 moi dung key free cua nguoi dung', async (t) => {
  const dir = tmp(t);
  const headers = [];
  const fetchFn = async (url, opts) => {
    headers.push(opts.headers);
    if (opts.headers['X-Tavily-Access-Mode'] === 'keyless') {
      return { ok: false, status: 429, headers: { get: () => 'application/json' },
        json: async () => ({ error: { code: 'ip_rate_limit_exceeded' } }) };
    }
    return { ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ results: [{ title: 'A', url: 'https://example.com',
        content: 'noi dung', score: 1 }] }) };
  };
  // Khong key: chi keyless, bao binh dan, khong paid fallback.
  const r1 = await routeFreeProvider({ provider: 'tavily', query: 'tin cong nghe',
    dataDir: dir, fetchFn });
  assert.equal(r1.ok, false);
  assert.equal(r1.network_calls, 1);
  assert.match(r1.notice, /chạm trần/);
  assert.equal(r1.paid_fallback, false);
  // Co key free + xac nhan: 429 keyless xong moi dung key.
  recordPaymentConfirmation({ dir, provider: 'tavily', confirmed: true });
  const r2 = await routeFreeProvider({ provider: 'tavily', query: 'tin cong nghe',
    dataDir: dir, apiKey: ['tvly', 'test-key-not-real'].join('-'), fetchFn });
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(r2.keyless_rate_limited, true);
  assert.equal(r2.network_calls, 2);
  assert.ok(headers[2].Authorization?.startsWith('Bearer '));
  assert.ok(!JSON.stringify(r2).includes(['tvly', 'test-key-not-real'].join('-')));
});

test('ws890 OVH caller truc tiep: prompt ngan, khong auth, Mistral/dai/secret DENY', async () => {
  let seen;
  const okFetch = async (url, opts) => {
    seen = { url, headers: opts.headers, body: JSON.parse(opts.body) };
    return { ok: true, status: 200,
      json: async () => ({ choices: [{ message: { content: 'OK' } }],
        usage: { total_tokens: 10 } }) };
  };
  const r = await ovhAnonymousChat({ prompt: 'hoi ngan', model: 'Qwen3.8-27B',
    fetchImpl: okFetch });
  assert.equal(r.ok, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(seen.headers.Authorization, undefined);
  assert.ok(seen.url.startsWith('https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/'));
  for (const bad of [
    { prompt: 'x'.repeat(951) },
    { prompt: 'hoi', model: 'Mistral-Small-3.2-24B-Instruct-2506' },
    { prompt: 'hoi', model: 'gpt-oss-120b' },
    { prompt: 'hoi', model: 'DeepSeek-V4.1-Flash-1017' },
    { prompt: 'key ' + ['sk', 'abcdefghijklmnop1234'].join('-') },
    { prompt: 'hoi', dataClass: 'private' },
  ]) {
    const d = await ovhAnonymousChat({ ...bad,
      fetchImpl: async () => { throw new Error('must not fetch'); } });
    assert.equal(d.ok, false, JSON.stringify(bad));
    assert.equal(d.paid_fallback, false);
  }
});
