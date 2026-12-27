import test from 'node:test';
import assert from 'node:assert/strict';
import { jinaReaderRead, JINA_READER_PER_MIN_INTERNAL_CAP,
  JINA_READER_MAX_CHARS } from '../product-noreg-providers.mjs';

const textRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  text: async () => body,
});

test('ws945 cap is 80 percent of 20 per minute', () => {
  assert.equal(JINA_READER_PER_MIN_INTERNAL_CAP, 16);
  assert.equal(JINA_READER_MAX_CHARS, 200000);
});

test('ws945 reads public page, no auth header, attribution', async () => {
  let seenUrl = ''; let seenOpts = null;
  const fetchImpl = async (url, opts) => {
    seenUrl = url; seenOpts = opts;
    return textRes('Title: Example Domain\n\nMarkdown Content:\nHello');
  };
  const r = await jinaReaderRead({ url: 'https://example.com/', fetchImpl });
  assert.equal(r.ok, true);
  assert.match(r.markdown, /Example Domain/);
  assert.equal(seenUrl, 'https://r.jina.ai/https://example.com/');
  assert.ok(!('authorization' in seenOpts.headers));
  assert.ok(!('cookie' in seenOpts.headers));
  assert.match(r.attribution, /Jina Reader/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
});

test('ws945 private/secret/internal urls denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return textRes('x'); };
  assert.equal((await jinaReaderRead({ url: 'https://example.com/',
    dataClass: 'private', fetchImpl })).ok, false);
  assert.equal((await jinaReaderRead({
    url: 'https://example.com/?token=abc', fetchImpl })).ok, false);
  assert.equal((await jinaReaderRead({
    url: 'https://user:pass@example.com/', fetchImpl })).ok, false);
  assert.equal((await jinaReaderRead({
    url: 'http://127.0.0.1:49380/', fetchImpl })).ok, false);
  assert.equal((await jinaReaderRead({
    url: 'http://192.168.1.2/admin', fetchImpl })).ok, false);
  assert.equal((await jinaReaderRead({
    url: 'file:///etc/passwd', fetchImpl })).ok, false);
  assert.equal(calls, 0);
});

test('ws945 429 is failure without paid fallback', async () => {
  const r = await jinaReaderRead({ url: 'https://example.org/',
    fetchImpl: async () => textRes('rate limited', 429) });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'JINA_RATE_LIMITED');
  assert.equal(r.paid_fallback, false);
});

test('ws945 long content truncated at cap', async () => {
  const r = await jinaReaderRead({ url: 'https://example.net/',
    fetchImpl: async () => textRes('a'.repeat(JINA_READER_MAX_CHARS + 10)) });
  assert.equal(r.ok, true);
  assert.equal(r.truncated, true);
  assert.equal(r.chars, JINA_READER_MAX_CHARS);
});
