import test from 'node:test';
import assert from 'node:assert/strict';
import { pollinationsAnonymousImage,
  POLLINATIONS_IMAGE_MIN_INTERVAL_MS } from '../product-noreg-providers.mjs';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
const imgRes = (status = 200) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => k === 'content-type' ? 'image/jpeg'
    : k === 'x-model-used' ? 'sana' : null },
  arrayBuffer: async () => jpeg.buffer.slice(
    jpeg.byteOffset, jpeg.byteOffset + jpeg.length),
});
let clock = 1000000000000;
const tick = () => { clock += POLLINATIONS_IMAGE_MIN_INTERVAL_MS; return clock; };

test('ws948 internal interval is 80 percent rate of 45s', () => {
  assert.equal(POLLINATIONS_IMAGE_MIN_INTERVAL_MS, 57000);
});

test('ws948 creates image, no auth header, safe on, attribution', async () => {
  let seenUrl = ''; let seenOpts = null;
  const fetchImpl = async (url, opts) => {
    seenUrl = url; seenOpts = opts; return imgRes();
  };
  const r = await pollinationsAnonymousImage({
    prompt: 'a small red paper boat', width: 256, height: 256,
    seed: 94827, fetchImpl, now: tick() });
  assert.equal(r.ok, true);
  assert.equal(r.image_bytes, jpeg.length);
  assert.match(seenUrl, /^https:\/\/image\.pollinations\.ai\/prompt\//);
  assert.match(seenUrl, /seed=94827&safe=true/);
  assert.ok(!('authorization' in seenOpts.headers));
  assert.ok(!('cookie' in seenOpts.headers));
  assert.match(r.attribution, /Pollinations/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
});

test('ws948 second call inside interval denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return imgRes(); };
  const now = tick();
  assert.equal((await pollinationsAnonymousImage({
    prompt: 'a cat', fetchImpl, now })).ok, true);
  const r = await pollinationsAnonymousImage({
    prompt: 'a dog', fetchImpl, now: now + 1000 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'POLLINATIONS_INTERVAL_CAP');
  assert.equal(calls, 1);
});

test('ws948 private/secret prompts and bad size denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return imgRes(); };
  for (const args of [
    { prompt: 'a cat', dataClass: 'private' },
    { prompt: 'my api key is abc' },
    { prompt: 'password hunter2 portrait' },
    { prompt: 'a cat', width: 1024, height: 1024 },
    { prompt: 'a cat', seed: -1 },
  ]) {
    assert.equal((await pollinationsAnonymousImage(
      { ...args, fetchImpl, now: tick() })).ok, false);
  }
  assert.equal(calls, 0);
});

test('ws948 402 and 429 are failure, never paid', async () => {
  for (const status of [402, 429]) {
    const r = await pollinationsAnonymousImage({ prompt: 'a cat',
      fetchImpl: async () => imgRes(status), now: tick() });
    assert.equal(r.ok, false);
    assert.equal(r.reason, 'POLLINATIONS_RATE_LIMITED');
    assert.equal(r.status, status);
    assert.equal(r.paid_fallback, false);
  }
});

test('ws948 non-jpeg response denied', async () => {
  const bad = Buffer.from('<html>nope</html>');
  const r = await pollinationsAnonymousImage({ prompt: 'a cat',
    fetchImpl: async () => ({ ok: true, status: 200,
      headers: { get: () => 'text/html' },
      arrayBuffer: async () => bad.buffer.slice(
        bad.byteOffset, bad.byteOffset + bad.length) }),
    now: tick() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'POLLINATIONS_IMAGE_INVALID');
});
