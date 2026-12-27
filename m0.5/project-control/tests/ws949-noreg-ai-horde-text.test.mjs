import test from 'node:test';
import assert from 'node:assert/strict';
import { aiHordeAnonymousText, AI_HORDE_ANON_KEY,
  AI_HORDE_MIN_INTERVAL_MS, NOREG_CANDIDATES }
  from '../product-noreg-providers.mjs';

const jsonRes = (status, data) => ({ ok: status >= 200 && status < 300,
  status, headers: { get: () => 'application/json' },
  json: async () => data });
let clock = 2000000000000;
const tick = () => { clock += AI_HORDE_MIN_INTERVAL_MS; return clock; };

function happyFetch(seen) {
  return async (url, opts) => {
    seen.push({ url, opts });
    if (opts.method === 'POST' && JSON.parse(opts.body).dry_run) {
      return jsonRes(200, { kudos: 5 });
    }
    if (opts.method === 'POST') return jsonRes(202, { id: 'req-1', kudos: 0 });
    return jsonRes(200, { done: true, faulted: false, kudos: 6,
      generations: [{ text: ' 4', model: 'koboldcpp/test', state: 'ok' }] });
  };
}

test('ws949 candidate shipped, anonymous key is public sentinel', () => {
  assert.equal(AI_HORDE_ANON_KEY, '0000000000');
  assert.equal(NOREG_CANDIDATES.find((c) => c.provider === 'ai-horde')
    .status, 'shipped-noreg-text');
});

test('ws949 dry-run then submit then poll, no real key/cookie', async () => {
  const seen = [];
  const r = await aiHordeAnonymousText({
    prompt: 'Question: What is 2+2? Answer:', maxLength: 16,
    fetchImpl: happyFetch(seen), now: tick(), pollMs: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.text, ' 4');
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.match(r.attribution, /AI Horde/);
  assert.equal(seen.length, 3);
  for (const call of seen) {
    assert.match(call.url, /^https:\/\/aihorde\.net\/api\/v2\//);
    assert.equal(call.opts.headers.apikey, '0000000000');
    assert.ok(!('authorization' in call.opts.headers));
    assert.ok(!('cookie' in call.opts.headers));
  }
  const body = JSON.parse(seen[1].opts.body);
  assert.equal(body.trusted_workers, true);
  assert.equal(body.validated_backends, true);
  assert.equal(body.slow_workers, true);
  assert.equal(body.params.max_length, 16);
});

test('ws949 second call inside interval denied before network', async () => {
  const seen = [];
  const now = tick();
  assert.equal((await aiHordeAnonymousText({ prompt: 'hi',
    fetchImpl: happyFetch(seen), now, pollMs: 1 })).ok, true);
  const r = await aiHordeAnonymousText({ prompt: 'hi again',
    fetchImpl: happyFetch(seen), now: now + 1000, pollMs: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'AI_HORDE_INTERVAL_CAP');
  assert.equal(seen.length, 3);
});

test('ws949 private/secret/contact prompts denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonRes(200, {}); };
  for (const args of [
    { prompt: 'hello', dataClass: 'private' },
    { prompt: 'my api key is abc' },
    { prompt: 'password hunter2' },
    { prompt: 'mail me at a@example.com' },
    { prompt: 'call 0901234567' },
    { prompt: 'hello', maxLength: 512 },
    { prompt: 'hello', models: ['bad model!'] },
  ]) {
    assert.equal((await aiHordeAnonymousText(
      { ...args, fetchImpl, now: tick() })).ok, false);
  }
  assert.equal(calls, 0);
});

test('ws949 kudos upfront / rate limit never paid, no submit after dry fail', async () => {
  let posts = 0;
  const fetchImpl = async () => { posts += 1;
    return jsonRes(403, { rc: 'KudosUpfront' }); };
  const r = await aiHordeAnonymousText({ prompt: 'hello',
    fetchImpl, now: tick() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'AI_HORDE_KUDOS_UPFRONT');
  assert.equal(r.paid_fallback, false);
  assert.equal(posts, 1);
});

test('ws949 faulted and censored generations denied', async () => {
  const faulted = async (url, opts) => opts.method === 'POST'
    ? (JSON.parse(opts.body).dry_run ? jsonRes(200, { kudos: 1 })
      : jsonRes(202, { id: 'r2' }))
    : jsonRes(200, { done: true, faulted: true, generations: [] });
  const r = await aiHordeAnonymousText({ prompt: 'hello',
    fetchImpl: faulted, now: tick(), pollMs: 1 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'AI_HORDE_FAULTED');
});
