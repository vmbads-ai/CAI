import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { translateShortText, apertiumTranslate,
  APERTIUM_DAILY_INTERNAL_CHAR_CAP } from '../product-noreg-providers.mjs';

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => body,
});
let day = 0;
const now = () => Date.UTC(2027, 0, 1 + (day += 1));

test('ws1024 mymemory first, no email/key sent', async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return jsonRes({
    responseData: { translatedText: 'Xin chào thế giới' },
    quotaFinished: false, responseStatus: 200 }); };
  const r = await translateShortText({ text: 'Hello world', fetchImpl, now: now() });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'mymemory');
  assert.equal(r.fallback_used, false);
  assert.equal(urls.length, 1);
  assert.ok(!urls[0].includes('de=') && !urls[0].includes('key='));
  assert.equal(r.paid_fallback, false);
});

test('ws1024 quota exhausted switches to apertium', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('mymemory')) return jsonRes({
      responseData: { translatedText: 'YOU USED ALL AVAILABLE FREE TRANSLATIONS' },
      quotaFinished: true, responseStatus: 200 });
    return jsonRes({ responseData: { translatedText: 'hola Mundo' },
      responseStatus: 200 });
  };
  const r = await translateShortText({ text: 'hello world', from: 'en',
    to: 'es', fetchImpl, now: now() });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'apertium');
  assert.equal(r.fallback_used, true);
  assert.equal(r.translated_text, 'hola Mundo');
  assert.ok(urls[1].includes('apertium.org/apy/translate'));
  assert.ok(urls.every((u) => !u.includes('de=') && !u.includes('key=')));
});

test('ws1024 vietnamese fallback uses anonymous free AI', async () => {
  const urls = [];
  const fetchImpl = async (url, opts) => {
    urls.push(url);
    if (url.includes('mymemory')) return jsonRes({
      responseData: { translatedText: '' }, quotaFinished: true,
      responseStatus: 200 });
    assert.ok(!url.includes('apertium'), 'no vie pair, skip apertium');
    const body = JSON.parse(opts.body);
    assert.match(body.messages[0].content, /Translate/);
    return jsonRes({ choices: [{ message: { content: 'Xin chào' } }] });
  };
  const r = await translateShortText({ text: 'Hello', from: 'en', to: 'vi',
    fetchImpl, now: now() });
  assert.equal(r.ok, true);
  assert.equal(r.provider, 'ovh');
  assert.equal(r.fallback_used, true);
  assert.equal(r.translated_text, 'Xin chào');
  assert.equal(r.cost_usd, 0);
});

test('ws1024 all free routes fail: plain notice, no paid fallback', async () => {
  const fetchImpl = async () => jsonRes({}, 429);
  const r = await translateShortText({ text: 'Hello', from: 'en', to: 'vi',
    fetchImpl, now: now() });
  assert.equal(r.ok, false);
  assert.equal(r.paid_fallback, false);
  assert.match(r.notice, /không chuyển sang dịch vụ trả phí/);
  assert.ok(r.attempts.length >= 2);
});

test('ws1024 secret/private/long/same-lang denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonRes({}); };
  assert.equal((await translateShortText({ text: 'hi',
    dataClass: 'private', fetchImpl, now: now() })).ok, false);
  assert.equal((await translateShortText({
    text: 'sk-' + 'a'.repeat(22), fetchImpl, now: now() })).ok, false);
  assert.equal((await translateShortText({
    text: 'x'.repeat(501), fetchImpl, now: now() })).ok, false);
  assert.equal((await translateShortText({ text: 'hi', from: 'vi',
    to: 'vi', fetchImpl, now: now() })).ok, false);
  assert.equal(calls, 0);
});

test('ws1024 apertium cap and unsupported pair', async () => {
  assert.equal(APERTIUM_DAILY_INTERNAL_CHAR_CAP, 20000);
  const r = await apertiumTranslate({ text: 'Hello', from: 'en', to: 'vi',
    fetchImpl: async () => { throw new Error('no network'); }, now: now() });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'APERTIUM_PAIR_UNSUPPORTED');
});

test('ws1024 monitor wires chat translate and api (WS1029 bo the rieng)', () => {
  const src = fs.readFileSync(new URL(
    '../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("'/api/translate': ['POST']"));
  assert.ok(!src.includes('dich-doan-ngan'));
  assert.ok(!src.includes('Dịch đoạn ngắn'));
  assert.ok(src.includes('id="trBar"'));
  assert.ok(src.includes('id="trGo"'));
  assert.ok(src.includes('caiAddChat("cai",r.ok?r.translated_text'));
  assert.ok(src.includes('translateShortText'));
  assert.ok(src.includes('không gửi email'));
});
