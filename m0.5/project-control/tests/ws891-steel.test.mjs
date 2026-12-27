// WS891: Steel.dev GIFTED $30 credit/90 ngay, chi scrape markdown
// cong khai, DENY truoc mang proxy/captcha/session/private/paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FREE_PROVIDER_CATALOG, steelScrape } from '../product-free-providers.mjs';
import { PROVIDER_ENV_REGISTRY, validateProviderEnvRegistry }
  from '../local-task-dispatch.mjs';
import { KEY_PROVIDERS } from '../product-key-entry.mjs';

test('ws891 registry + catalog + hop nhap key khop, host la/het han DENY', () => {
  const reg = PROVIDER_ENV_REGISTRY.STEEL_API_KEY;
  assert.equal(reg.provider, 'steel');
  assert.equal(reg.host, 'api.steel.dev');
  assert.equal(reg.cost_class, 'GIFTED');
  const cat = FREE_PROVIDER_CATALOG.steel;
  assert.equal(cat.envVar, 'STEEL_API_KEY');
  assert.equal(cat.host, 'api.steel.dev');
  assert.equal(cat.cost_class, 'GIFTED');
  assert.equal(cat.recheck_by, reg.trial_expires_at);
  assert.equal(KEY_PROVIDERS.steel.envVar, 'STEEL_API_KEY');
  const envRef = ['{env:', 'STEEL_API_KEY', '}'].join('');
  const cfg = (baseURL) => ({ provider: { steel: { options: { baseURL, apiKey: envRef } } } });
  assert.equal(validateProviderEnvRegistry({ envNames: ['STEEL_API_KEY'],
    models: ['steel/x'], costClass: 'GIFTED',
    config: cfg('https://api.steel.dev/v1') }).ok, true);
  assert.equal(validateProviderEnvRegistry({ envNames: ['STEEL_API_KEY'],
    models: ['steel/x'], costClass: 'GIFTED',
    config: cfg('https://evil.example.com/v1') }).reason,
    'PROVIDER_CONFIG_HOST_MISMATCH');
  assert.equal(validateProviderEnvRegistry({ envNames: ['STEEL_API_KEY'],
    models: ['steel/x'], costClass: 'GIFTED',
    config: cfg('https://api.steel.dev/v1'),
    nowMs: Date.parse(reg.trial_expires_at) + 1 }).reason, 'TRIAL_EXPIRED');
});

test('ws891 DENY truoc mang, 0 call', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('must not call'); };
  const base = { url: 'https://example.com', apiKey: 'k', fetchFn };
  assert.equal((await steelScrape({ ...base, useProxy: true })).reason, 'STEEL_FEATURE_DENIED');
  assert.equal((await steelScrape({ ...base, captcha: true })).reason, 'STEEL_FEATURE_DENIED');
  assert.equal((await steelScrape({ ...base, session: true })).reason, 'STEEL_FEATURE_DENIED');
  assert.equal((await steelScrape({ ...base, screenshot: true })).reason, 'STEEL_FEATURE_DENIED');
  assert.equal((await steelScrape({ ...base, format: ['html'] })).reason, 'STEEL_FORMAT_DENIED');
  assert.equal((await steelScrape({ ...base, url: 'http://localhost:49380/' })).reason, 'STEEL_URL_DENIED');
  assert.equal((await steelScrape({ ...base, url: 'https://192.168.1.2/admin' })).reason, 'STEEL_URL_DENIED');
  assert.equal((await steelScrape({ ...base, usedCalls: 1000 })).reason, 'STEEL_FREE_CAP_REACHED');
  assert.equal((await steelScrape({ ...base, dataClass: 'private' })).reason, 'STEEL_DATA_CLASS_DENIED');
  assert.equal((await steelScrape({ ...base, payAsYouGo: true })).reason, 'STEEL_PAID_DENIED');
  assert.equal((await steelScrape({ ...base, apiKey: '' })).reason, 'STEEL_NO_KEY');
  assert.equal((await steelScrape({ ...base,
    now: Date.parse('2027-03-26T00:00:00+07:00') })).reason, 'STEEL_RECHECK_EXPIRED');
  assert.equal(calls, 0);
});

test('ws891 thanh cong fetch gia: host co dinh, header steel-api-key, cost 0', async () => {
  const seen = [];
  const fetchFn = async (url, opts) => {
    seen.push([url, opts]);
    return { ok: true, status: 200, json: async () => ({
      content: { markdown: '# Example Domain' },
      metadata: { title: 'Example Domain', statusCode: 200 } }) };
  };
  const r = await steelScrape({ url: 'https://example.com', apiKey: 'k', fetchFn });
  assert.equal(r.ok, true);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.cost_class, 'GIFTED');
  assert.equal(r.title, 'Example Domain');
  assert.equal(seen[0][0], 'https://api.steel.dev/v1/scrape');
  assert.equal(seen[0][1].headers['steel-api-key'], 'k');
  const body = JSON.parse(seen[0][1].body);
  assert.deepEqual(body.format, ['markdown']);
  assert.equal(body.useProxy, false);
  assert.equal(body.screenshot, false);
});
