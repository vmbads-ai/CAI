import test from 'node:test';
import assert from 'node:assert/strict';
import { openMeteoWeather, myMemoryTranslate,
  OPEN_METEO_DAILY_INTERNAL_CAP, MYMEMORY_DAILY_INTERNAL_CHAR_CAP,
} from '../product-noreg-providers.mjs';

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300, status,
  json: async () => body,
});

test('ws944 caps are 80 percent of free limits', () => {
  assert.equal(OPEN_METEO_DAILY_INTERNAL_CAP, 8000);
  assert.equal(MYMEMORY_DAILY_INTERNAL_CHAR_CAP, 4000);
});

test('ws944 open-meteo place weather, attribution, no key', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.includes('geocoding-api')) return jsonRes({ results: [{
      name: 'Thành phố Hồ Chí Minh', latitude: 10.82302,
      longitude: 106.62965, timezone: 'Asia/Ho_Chi_Minh' }] });
    return jsonRes({ timezone: 'Asia/Ho_Chi_Minh',
      current: { temperature_2m: 26.5, weather_code: 0 },
      daily: { temperature_2m_max: [33] } });
  };
  const r = await openMeteoWeather({ place: 'Ho Chi Minh', fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.current.temperature_2m, 26.5);
  assert.match(r.attribution, /Open-Meteo/);
  assert.equal(r.cost_usd, 0);
  assert.equal(r.paid_fallback, false);
  assert.ok(urls.every((u) => !u.includes('apikey')
    && !u.includes('customer-api')));
});

test('ws944 open-meteo bad coord denied', async () => {
  const r = await openMeteoWeather({ latitude: 999, longitude: 0,
    fetchImpl: async () => { throw new Error('no network'); } });
  assert.equal(r.ok, false);
});

test('ws944 mymemory translate, no email/key sent', async () => {
  let seen = '';
  const fetchImpl = async (url) => { seen = url; return jsonRes({
    responseData: { translatedText: 'Xin chào thế giới' },
    quotaFinished: false, responseStatus: 200 }); };
  const r = await myMemoryTranslate({ text: 'Hello world', fetchImpl });
  assert.equal(r.ok, true);
  assert.equal(r.translated_text, 'Xin chào thế giới');
  assert.ok(!seen.includes('de=') && !seen.includes('key='));
  assert.equal(r.cost_usd, 0);
});

test('ws944 mymemory private/secret/long denied before network', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return jsonRes({}); };
  assert.equal((await myMemoryTranslate({ text: 'hi',
    dataClass: 'private', fetchImpl })).ok, false);
  assert.equal((await myMemoryTranslate({
    text: 'sk-' + 'aaaaaaaaaaaaaaaaaaaaaa', fetchImpl })).ok, false);
  assert.equal((await myMemoryTranslate({
    text: 'x'.repeat(501), fetchImpl })).ok, false);
  assert.equal(calls, 0);
});

test('ws944 mymemory quota-finished body is failure', async () => {
  const fetchImpl = async () => jsonRes({
    responseData: { translatedText: 'YOU USED ALL AVAILABLE FREE TRANSLATIONS' },
    quotaFinished: true, responseStatus: 200 });
  const r = await myMemoryTranslate({ text: 'Hello', fetchImpl });
  assert.equal(r.ok, false);
  assert.equal(r.paid_fallback, false);
});
