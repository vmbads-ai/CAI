// WS895: hoc thuoc tinh provider noi runtime that - route mock
// ghi state ben vung, 429 chi ghi quota, DENY truoc mang khong
// ghi, state hong phuc hoi, monitor giai thich loi thuong, cong
// cung private van chan, file 0600 khong prompt/key.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProvider, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { LEARNED_STATE_FILE, loadLearnedState,
  recordRuntimeObservation, providerAttributeStatus }
  from '../product-provider-attributes.mjs';
import { createMonitorServer, API_ROUTES }
  from '../../../tools/cai-monitor/cai-monitor.mjs';

const NOW = Date.parse('2026-12-25T21:30:00+07:00');
const PROMPT = 'Ke hoach rieng WS895 khong duoc luu vao so lieu hoc';
const KEY = 'key-gia-ws895-1234567890';
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws895-'));
const chatFetch = (counter, status = 200) => async () => {
  counter.n += 1;
  await new Promise((r) => setTimeout(r, 6));
  return { ok: status === 200, status,
    headers: { get: () => 'application/json' },
    json: async () => (status === 200
      ? { choices: [{ message: { content: 'Ke hoach 3 buoc.' } }],
          usage: { total_tokens: 42 } }
      : { error: 'rate limited' }) };
};
const chat = (dir, fetchFn) => routeFreeProvider({
  provider: 'sambanova', purpose: 'plan',
  messages: [{ role: 'user', content: PROMPT }],
  dataDir: dir, apiKey: KEY, fetchFn, now: NOW });

test('ws895 route success ghi state ben + latency/cost/task, 0600 sach', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'sambanova',
    confirmed: true, now: NOW });
  const r = await chat(dir, chatFetch(counter));
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(counter.n, 1);
  assert.equal(r.trace.learned_recorded, true);
  assert.equal(r.trace.learned_model, 'gpt-oss-120b');
  const file = path.join(dir, LEARNED_STATE_FILE);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(PROMPT) && !raw.includes(KEY),
    'prompt/key lot vao state hoc');
  const data = JSON.parse(raw);
  assert.equal(data.schema, 'cai-provider-attributes-learned-v1');
  assert.equal(data.version, 1);
  const e = loadLearnedState(dir)['sambanova/gpt-oss-120b'];
  assert.equal(e.samples, 1); assert.equal(e.ok, 1);
  assert.equal(e.latency_n, 1); assert.ok(e.latency_sum_ms >= 1);
  assert.equal(e.cost_max_usd, 0);
  assert.deepEqual(e.by_task.plan, { n: 1, ok: 1 });
  // Truong la bi bo: ghi thang obs kem prompt/key khong lot file.
  const rec = recordRuntimeObservation(dir, { provider: 'zai',
    model: 'glm-4.5-flash', task: 'review', ok: true,
    latency_ms: 10, cost_usd: 0, prompt: PROMPT, apiKey: KEY,
    ip: '1.2.3.4', at: new Date(NOW).toISOString() });
  assert.equal(rec.recorded, true);
  const raw2 = fs.readFileSync(file, 'utf8');
  assert.ok(!raw2.includes(PROMPT) && !raw2.includes(KEY)
    && !raw2.includes('1.2.3.4'));
  // Provider/model ngoai catalog khong ghi.
  assert.equal(recordRuntimeObservation(dir, { provider: 'la',
    model: 'x', ok: true }).recorded, false);
});

test('ws895 429 ghi quota, khong ha thanh cong; DENY khong ghi', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'sambanova',
    confirmed: true, now: NOW });
  assert.ok((await chat(dir, chatFetch(counter))).ok);
  const limited = await chat(dir, chatFetch(counter, 429));
  assert.equal(limited.ok, false);
  assert.equal(limited.status, 429);
  assert.equal(limited.trace.learned_recorded, true);
  const e = loadLearnedState(dir)['sambanova/gpt-oss-120b'];
  assert.equal(e.samples, 2); assert.equal(e.ok, 1);
  assert.equal(e.quota_hits, 1);
  assert.deepEqual(e.by_task.plan, { n: 1, ok: 1 },
    '429 khong vao mau chat luong');
  // DENY truoc mang (private + thieu use): 0 call, khong ghi them.
  const dir2 = tmpDir(); const c2 = { n: 0 };
  const priv = await routeFreeProvider({ provider: 'sambanova',
    messages: [{ role: 'user', content: PROMPT }], dataDir: dir2,
    apiKey: KEY, fetchFn: chatFetch(c2), now: NOW,
    dataClass: 'private' });
  assert.equal(priv.ok, false); assert.equal(c2.n, 0);
  assert.equal(priv.learned_recorded, false);
  const noUse = await routeFreeProvider({ provider: 'cohere',
    query: 'linux', dataDir: dir2, apiKey: KEY,
    fetchFn: chatFetch(c2), now: NOW });
  assert.equal(noUse.reason, 'COHERE_USE_DENIED');
  assert.equal(noUse.learned_recorded, false);
  assert.equal(c2.n, 0);
  assert.ok(!fs.existsSync(path.join(dir2, LEARNED_STATE_FILE)),
    'DENY truoc mang van tao state hoc');
});

test('ws895 state hong/sai schema phuc hoi; loi ghi khong hong ket qua', async () => {
  const dir = tmpDir(); const counter = { n: 0 };
  recordPaymentConfirmation({ dir, provider: 'sambanova',
    confirmed: true, now: NOW });
  fs.writeFileSync(path.join(dir, LEARNED_STATE_FILE), '{hong');
  assert.deepEqual(loadLearnedState(dir), {});
  const r = await chat(dir, chatFetch(counter));
  assert.ok(r.ok); assert.equal(r.trace.learned_recorded, true);
  assert.equal(loadLearnedState(dir)['sambanova/gpt-oss-120b']
    .samples, 1);
  fs.writeFileSync(path.join(dir, LEARNED_STATE_FILE),
    JSON.stringify({ schema: 'la', version: 99, entries: {} }));
  assert.deepEqual(loadLearnedState(dir), {});
  // File state la thu muc: ghi that bai nhung provider van ok.
  const dir2 = tmpDir();
  recordPaymentConfirmation({ dir: dir2, provider: 'sambanova',
    confirmed: true, now: NOW });
  fs.mkdirSync(path.join(dir2, LEARNED_STATE_FILE));
  const r2 = await chat(dir2, chatFetch(counter));
  assert.ok(r2.ok, JSON.stringify(r2));
  assert.equal(r2.trace.learned_recorded, false);
  assert.ok(r2.trace.learned_reason.length > 0);
});

test('ws895 monitor endpoint + status giai thich, cong cung private', async () => {
  assert.deepEqual(API_ROUTES['/api/provider-attributes'], ['GET']);
  const home = tmpDir();
  const dataDir = path.join(home, '.local', 'share', 'cai');
  for (let i = 0; i < 3; i += 1) {
    recordRuntimeObservation(dataDir, { provider: 'zai',
      model: 'glm-4.5-flash', task: 'plan', ok: true,
      latency_ms: 500, cost_usd: 0,
      at: new Date(NOW).toISOString() });
  }
  const st = providerAttributeStatus(dataDir,
    { kind: 'chat', now: NOW });
  assert.equal(st.ok, true);
  assert.ok(st.ranked.length >= 2);
  assert.ok(st.chosen.explanation.length > 10);
  const zai = st.ranked.find((x) => x.provider === 'zai');
  assert.equal(zai.learned.sample_count, 3);
  assert.equal(zai.learned.success_rate, 1);
  // WS896: 3 mau < nguong 5 thi chua doi thu tu, giai thich ro.
  assert.match(zai.explanation, /moi co 3\/5 mau hoc/);
  assert.ok(!JSON.stringify(st).includes(PROMPT)
    && !JSON.stringify(st).includes(KEY));
  // Cong cung: du lieu private chan het, hoc tot khong mo cong.
  const priv = providerAttributeStatus(dataDir,
    { kind: 'chat', dataClass: 'private', now: NOW });
  assert.equal(priv.chosen, null); assert.equal(priv.ranked.length, 0);
  assert.equal(providerAttributeStatus(dataDir,
    { kind: 'la', now: NOW }).ok, false);
  // Endpoint that tren loopback.
  const server = createMonitorServer(tmpDir(), { desktopHome: home });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const port = server.address().port;
    const res = await fetch(
      `http://127.0.0.1:${port}/api/provider-attributes?kind=chat`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true); assert.equal(body.kind, 'chat');
    assert.ok(body.ranked.some((x) => x.provider === 'zai'
      && x.learned?.sample_count === 3));
    const bad = await (await fetch(
      `http://127.0.0.1:${port}/api/provider-attributes?kind=la`))
      .json();
    assert.equal(bad.ok, false);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
