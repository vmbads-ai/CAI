// WS865: LangSearch/Duang/Serper/Firecrawl registry + gate
// ZERO-PAYMENT truoc mang, fetch gia, khong key that.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_PROVIDER_CATALOG, langsearchSearch, duangMcp, serperSearch,
  firecrawlScrape, firecrawlSearch } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY, validateProviderEnvRegistry }
  from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

const envRef = (n) => ['{env:', n, '}'].join('');
const EXPECT = {
  langsearch: ['LANGSEARCH_API_KEY', 'api.langsearch.com', 'FREE'],
  duang: ['DUANG_API_KEY', 'api.duang.ai', 'GIFTED'],
  serper: ['SERPER_API_KEY', 'google.serper.dev', 'GIFTED'],
  firecrawl: ['FIRECRAWL_API_KEY', 'api.firecrawl.dev', 'FREE'],
};

test('ws865 registry + catalog + hop nhap key khop, host la/het han DENY', () => {
  for (const [provider, [envVar, host, cost]] of Object.entries(EXPECT)) {
    const reg = PROVIDER_ENV_REGISTRY[envVar];
    assert.equal(reg.provider, provider);
    assert.equal(reg.host, host);
    assert.equal(reg.cost_class, cost);
    assert.ok(Date.parse(reg.trial_expires_at) > Date.parse('2026-12-25T00:00:00+07:00'));
    const cat = FREE_PROVIDER_CATALOG[provider];
    assert.equal(cat.envVar, envVar);
    assert.equal(cat.host, host);
    assert.equal(cat.cost_class, cost);
    assert.equal(cat.recheck_by, reg.trial_expires_at);
    assert.equal(KEY_PROVIDERS[provider].envVar, envVar);
    const cfg = (baseURL) => ({ provider: { [provider]: { options: { baseURL, apiKey: envRef(envVar) } } } });
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg(`https://${host}/v1`) }).ok, true, provider);
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg('https://evil.example.com/v1') }).reason,
      'PROVIDER_CONFIG_HOST_MISMATCH', provider);
    assert.equal(validateProviderEnvRegistry({ envNames: [envVar],
      models: [`${provider}/x`], costClass: cost,
      config: cfg(`https://${host}/v1`),
      nowMs: Date.parse(reg.trial_expires_at) + 1 }).reason, 'TRIAL_EXPIRED', provider);
  }
});

test('ws865 DENY truoc mang: private/secret/paid/tool la/tran/url rieng, 0 call', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('must not call'); };
  assert.equal((await langsearchSearch({ query: 'x', contents: { text: true }, apiKey: 'k', fetchFn })).reason, 'LANGSEARCH_CONTENTS_DENIED');
  assert.equal((await langsearchSearch({ query: 'x', count: 50, apiKey: 'k', fetchFn })).reason, 'LANGSEARCH_INPUT_INVALID');
  assert.equal((await langsearchSearch({ query: 'x', usedRequestsToday: 100, apiKey: 'k', fetchFn })).reason, 'LANGSEARCH_FREE_CAP_REACHED');
  assert.equal((await langsearchSearch({ query: 'x', dataClass: 'private', apiKey: 'k', fetchFn })).reason, 'LANGSEARCH_DATA_CLASS_DENIED');
  assert.equal((await duangMcp({ tool: 'call', args: { capability: 'google.serp.organic' }, apiKey: 'k', fetchFn })).reason, 'DUANG_TOOL_DENIED');
  assert.equal((await duangMcp({ tool: 'connect_account', apiKey: 'k', fetchFn })).reason, 'DUANG_TOOL_DENIED');
  assert.equal((await duangMcp({ tool: 'discover', usedUsd: 0.8, apiKey: 'k', fetchFn })).reason, 'DUANG_FREE_CAP_REACHED');
  assert.equal((await duangMcp({ tool: 'discover', autoRecharge: true, apiKey: 'k', fetchFn })).reason, 'DUANG_PAID_DENIED');
  assert.equal((await serperSearch({ query: 'x', endpoint: 'maps', apiKey: 'k', fetchFn })).reason, 'SERPER_ENDPOINT_DENIED');
  assert.equal((await serperSearch({ query: 'x', num: 100, apiKey: 'k', fetchFn })).reason, 'SERPER_INPUT_INVALID');
  assert.equal((await serperSearch({ query: 'x', usedCredits: 2000, apiKey: 'k', fetchFn })).reason, 'SERPER_FREE_CAP_REACHED');
  assert.equal((await firecrawlScrape({ url: 'https://example.com', formats: ['json'], apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_FORMAT_DENIED');
  assert.equal((await firecrawlScrape({ url: 'http://localhost:49380/bat-dau', apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_URL_DENIED');
  assert.equal((await firecrawlScrape({ url: 'https://192.168.1.2/admin', apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_URL_DENIED');
  assert.equal((await firecrawlScrape({ url: 'https://example.com/?token=abc', apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_URL_DENIED');
  assert.equal((await firecrawlSearch({ query: 'x', usedCreditsThisMonth: 799, apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_FREE_CAP_REACHED');
  assert.equal((await firecrawlSearch({ query: 'x', payAsYouGo: true, apiKey: 'k', fetchFn })).reason, 'FIRECRAWL_PAID_DENIED');
  const secret = ['sk-', 'a'.repeat(20)].join('');
  assert.equal((await serperSearch({ query: secret, apiKey: 'k', fetchFn })).reason, 'SERPER_SECRET_DENIED');
  assert.equal((await langsearchSearch({ query: 'x', apiKey: '', fetchFn })).reason, 'LANGSEARCH_NO_KEY');
  assert.equal((await serperSearch({ query: 'x', apiKey: 'k', fetchFn,
    now: Date.parse('2027-02-24T00:00:00+07:00') })).reason, 'SERPER_RECHECK_EXPIRED');
  assert.equal(calls, 0);
});

test('ws865 thanh cong fetch gia: host co dinh, cost 0, dung hinh dang', async () => {
  const seen = [];
  const mk = (body) => async (url, opts) => {
    seen.push([url, opts]);
    return { ok: true, status: 200, json: async () => body };
  };
  const ls = await langsearchSearch({ query: 'linux', apiKey: 'k',
    fetchFn: mk({ code: 200, data: { webPages: { value: [
      { name: 't', url: 'https://example.com', snippet: 's' }] } },
      usage: { input_tokens: 2, output_tokens: 9 } }) });
  assert.equal(ls.ok, true); assert.equal(ls.cost_usd, 0); assert.equal(ls.tokens, 11);
  const du = await duangMcp({ tool: 'initialize', apiKey: 'k',
    fetchFn: mk({ jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'duang' } } }) });
  assert.equal(du.ok, true); assert.equal(du.cost_class, 'GIFTED');
  assert.equal(du.result.serverInfo.name, 'duang');
  const se = await serperSearch({ query: 'linux', apiKey: 'k',
    fetchFn: mk({ organic: [{ title: 't', link: 'https://example.com', snippet: 's' }],
      credits: 1 }) });
  assert.equal(se.ok, true); assert.equal(se.credits, 1);
  const fc = await firecrawlScrape({ url: 'https://example.com', apiKey: 'k',
    fetchFn: mk({ success: true, data: { markdown: '# Example',
      metadata: { creditsUsed: 1 } } }) });
  assert.equal(fc.ok, true); assert.equal(fc.credits, 1);
  const fs2 = await firecrawlSearch({ query: 'linux', apiKey: 'k',
    fetchFn: mk({ success: true, data: { web: [
      { title: 't', url: 'https://example.com', description: 'd' }] } }) });
  assert.equal(fs2.ok, true); assert.equal(fs2.credits, 2);
  assert.deepEqual(seen.map(([u]) => u), [
    'https://api.langsearch.com/v1/web-search',
    'https://api.duang.ai/mcp',
    'https://google.serper.dev/search',
    'https://api.firecrawl.dev/v2/scrape',
    'https://api.firecrawl.dev/v2/search',
  ]);
  assert.equal(seen[2][1].headers['x-api-key'], 'k');
  assert.equal(seen[1][1].headers.Accept, 'application/json, text/event-stream');
  assert.equal(JSON.parse(seen[0][1].body).count, 5);
  assert.equal(JSON.parse(seen[3][1].body).formats[0], 'markdown');
});
