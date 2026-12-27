import test from 'node:test';
import assert from 'node:assert/strict';
import { nominatimPlaceSearch, NOMINATIM_MIN_INTERVAL_MS,
  NOMINATIM_USER_AGENT, NOMINATIM_ATTRIBUTION, NOREG_CANDIDATES }
  from '../product-noreg-providers.mjs';

const jsonRes = (status, data, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => data });
let clock = 2200000000000;
const tick = () => { clock += NOMINATIM_MIN_INTERVAL_MS; return clock; };

const place = [{ place_id: 239240762, osm_type: 'relation',
  osm_id: 1903516, lat: '21.0283334', lon: '105.8540410',
  category: 'boundary', type: 'administrative', name: 'Hà Nội',
  display_name: 'Hà Nội, Việt Nam' }];

test('ws951 candidate shipped, user-agent identifies CAI', () => {
  assert.match(NOMINATIM_USER_AGENT, /^CAI-bot\/1\.0 \(https:\/\//);
  assert.match(NOMINATIM_ATTRIBUTION, /OpenStreetMap contributors, ODbL/);
  assert.equal(NOREG_CANDIDATES.find((c) => c.provider === 'nominatim')
    .status, 'shipped-noreg-place');
});

test('ws951 place search, attribution, no key/cookie/auth', async () => {
  const seen = [];
  const r = await nominatimPlaceSearch({ query: 'Hà Nội', limit: 3,
    fetchImpl: async (url, opts) => { seen.push({ url, opts });
      return jsonRes(200, place); }, now: tick() });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].name, 'Hà Nội');
  assert.equal(r.results[0].lat, 21.0283334);
  assert.equal(r.results[0].lon, 105.8540410);
  assert.equal(r.results[0].url,
    'https://www.openstreetmap.org/relation/1903516');
  assert.equal(r.license, 'ODbL 1.0');
  assert.match(r.attribution, /© OpenStreetMap contributors/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(r.cached, false);
  assert.equal(seen.length, 1);
  assert.match(seen[0].url,
    /^https:\/\/nominatim\.openstreetmap\.org\/search\?/);
  assert.match(seen[0].url, /limit=3/);
  assert.equal(seen[0].opts.headers['user-agent'], NOMINATIM_USER_AGENT);
  assert.match(seen[0].opts.headers.referer, /^https:\/\//);
  assert.ok(!('authorization' in seen[0].opts.headers));
  assert.ok(!('cookie' in seen[0].opts.headers));
});

test('ws951 repeated query served from cache, no network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1;
    return jsonRes(200, place); };
  const now = tick();
  assert.equal((await nominatimPlaceSearch({ query: 'Huế',
    fetchImpl, now })).ok, true);
  const r = await nominatimPlaceSearch({ query: 'Huế', fetchImpl,
    now: now + 10 });
  assert.equal(r.ok, true);
  assert.equal(r.cached, true);
  assert.equal(calls, 1);
});

test('ws951 different query inside interval denied before network',
  async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1;
      return jsonRes(200, place); };
    const now = tick();
    assert.equal((await nominatimPlaceSearch({ query: 'Đà Nẵng',
      fetchImpl, now })).ok, true);
    const r = await nominatimPlaceSearch({ query: 'Cần Thơ',
      fetchImpl, now: now + 100 });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'NOMINATIM_INTERVAL_CAP');
    assert.equal(calls, 1);
  });

test('ws951 private/secret/contact/bad params denied before network',
  async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1;
      return jsonRes(200, []); };
    for (const args of [
      { query: 'Hà Nội', dataClass: 'private' },
      { query: 'my api key is abc' },
      { query: 'password hunter2' },
      { query: 'mail me at a@example.com' },
      { query: 'call 0901234567' },
      { query: 'x'.repeat(201) },
      { query: 'Hà Nội', lang: 'fr' },
      { query: 'Hà Nội', limit: 6 },
      { query: 'Hà Nội', limit: 0 },
    ]) {
      assert.equal((await nominatimPlaceSearch(
        { ...args, fetchImpl, now: tick() })).ok, false);
    }
    assert.equal(calls, 0);
  });

test('ws951 rate limit/blocked is error, never paid, no retry',
  async () => {
    let calls = 0;
    const r = await nominatimPlaceSearch({ query: 'Nha Trang',
      fetchImpl: async () => { calls += 1;
        return jsonRes(429, {}, { 'retry-after': '30' }); },
      now: tick() });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'NOMINATIM_RATE_LIMITED');
    assert.equal(r.retry_after_s, 30);
    assert.equal(r.paid_fallback, false);
    assert.equal(calls, 1);
    const b = await nominatimPlaceSearch({ query: 'Đà Lạt',
      fetchImpl: async () => jsonRes(403, {}), now: tick() });
    assert.equal(b.reason, 'NOMINATIM_BLOCKED');
    assert.equal(b.paid_fallback, false);
  });
