import test from 'node:test';
import assert from 'node:assert/strict';
import { wikipediaLookup, WIKIPEDIA_MIN_INTERVAL_MS,
  WIKIPEDIA_USER_AGENT, NOREG_CANDIDATES }
  from '../product-noreg-providers.mjs';

const jsonRes = (status, data, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => data });
let clock = 2100000000000;
const tick = () => { clock += WIKIPEDIA_MIN_INTERVAL_MS; return clock; };

const wikiPage = { query: { pages: [
  { index: 2, title: 'Trang hai', extract: 'Tom tat hai',
    fullurl: 'https://vi.wikipedia.org/wiki/Trang_hai',
    pageprops: { wikibase_item: 'Q2' } },
  { index: 1, title: 'Hà Nội', extract: 'Hà Nội là thủ đô.',
    fullurl: 'https://vi.wikipedia.org/wiki/H%C3%A0_N%E1%BB%99i',
    pageprops: { wikibase_item: 'Q1858' } },
] } };

test('ws950 candidate shipped, user-agent identifies CAI', () => {
  assert.match(WIKIPEDIA_USER_AGENT, /^CAI-bot\/1\.0 \(https:\/\//);
  assert.equal(NOREG_CANDIDATES.find((c) => c.provider === 'wikipedia')
    .status, 'shipped-noreg-lookup');
});

test('ws950 wikipedia search+summary sorted, no key/cookie/auth', async () => {
  const seen = [];
  const r = await wikipediaLookup({ query: 'Hà Nội', limit: 2,
    fetchImpl: async (url, opts) => { seen.push({ url, opts });
      return jsonRes(200, wikiPage); }, now: tick() });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].title, 'Hà Nội');
  assert.equal(r.results[0].wikidata_id, 'Q1858');
  assert.match(r.results[0].summary, /thủ đô/);
  assert.equal(r.license, 'CC BY-SA');
  assert.match(r.attribution, /CC BY-SA/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.equal(seen.length, 1);
  assert.match(seen[0].url, /^https:\/\/vi\.wikipedia\.org\/w\/api\.php\?/);
  assert.match(seen[0].url, /maxlag=5/);
  assert.equal(seen[0].opts.headers['user-agent'], WIKIPEDIA_USER_AGENT);
  assert.equal(seen[0].opts.headers['accept-encoding'], 'gzip');
  assert.ok(!('authorization' in seen[0].opts.headers));
  assert.ok(!('cookie' in seen[0].opts.headers));
});

test('ws950 wikidata search returns QID with CC0 attribution', async () => {
  const seen = [];
  const r = await wikipediaLookup({ query: 'Hà Nội',
    source: 'wikidata', limit: 1,
    fetchImpl: async (url, opts) => { seen.push({ url, opts });
      return jsonRes(200, { search: [{ id: 'Q1858', label: 'Hanoi',
        description: 'capital of Vietnam' }] }); }, now: tick() });
  assert.equal(r.ok, true);
  assert.equal(r.results[0].wikidata_id, 'Q1858');
  assert.equal(r.results[0].url, 'https://www.wikidata.org/wiki/Q1858');
  assert.equal(r.license, 'CC0');
  assert.match(seen[0].url, /^https:\/\/www\.wikidata\.org\/w\/api\.php\?/);
});

test('ws950 second call inside interval denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1;
    return jsonRes(200, wikiPage); };
  const now = tick();
  assert.equal((await wikipediaLookup({ query: 'Hà Nội',
    fetchImpl, now })).ok, true);
  const r = await wikipediaLookup({ query: 'Huế', fetchImpl,
    now: now + 100 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'WIKIPEDIA_INTERVAL_CAP');
  assert.equal(calls, 1);
});

test('ws950 private/secret/contact/bad params denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonRes(200, {}); };
  for (const args of [
    { query: 'Hà Nội', dataClass: 'private' },
    { query: 'my api key is abc' },
    { query: 'password hunter2' },
    { query: 'mail me at a@example.com' },
    { query: 'call 0901234567' },
    { query: 'x'.repeat(201) },
    { query: 'Hà Nội', lang: 'fr' },
    { query: 'Hà Nội', source: 'enterprise' },
    { query: 'Hà Nội', limit: 6 },
  ]) {
    assert.equal((await wikipediaLookup(
      { ...args, fetchImpl, now: tick() })).ok, false);
  }
  assert.equal(calls, 0);
});

test('ws950 rate limit is error with retry-after, never paid', async () => {
  const r = await wikipediaLookup({ query: 'Hà Nội',
    fetchImpl: async () => jsonRes(429, {}, { 'retry-after': '30' }),
    now: tick() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'WIKIPEDIA_RATE_LIMITED');
  assert.equal(r.retry_after_s, 30);
  assert.equal(r.paid_fallback, false);
});
