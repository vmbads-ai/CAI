// WS896: xep hang hoc mem noi vao chon provider that
// (routeFreeProviderAuto): cong cung loc truoc (DENY/quota het/
// trial het han/private/khong key-xac nhan), it mau khong doi
// thu tu mac dinh, du mau moi doi, du lieu cu giam trong so,
// suspect bi bo qua, het quota 429 chuyen nguon free ke, giai
// thich loi thuong trong trace. Mock toan bo, khong goi that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { routeFreeProviderAuto, recordPaymentConfirmation }
  from '../product-free-providers.mjs';
import { recordObservation, saveLearnedState,
  orderProvidersByLearned, LEARNED_ROUTING_MIN_SAMPLES }
  from '../product-provider-attributes.mjs';

const NOW = Date.parse('2026-12-25T22:56:00+07:00');
const KEY = 'key-gia-ws896-1234567890';
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ws896-'));
const msgs = [{ role: 'user', content: 'Ke hoach 3 buoc cho viec cong khai' }];

// Ghi so lieu hoc gia lap: n mau, ti le ok, tuoi ngay.
function seed(dir, rows) {
  let s = {};
  for (const [provider, model, n, okN, ageDays, extra] of rows) {
    for (let i = 0; i < n; i += 1) {
      s = recordObservation(s, { provider, model, task: 'plan',
        ok: i < okN, latency_ms: 500, cost_usd: 0,
        at: new Date(NOW - ageDays * 86400e3).toISOString(),
        ...(extra || {}) });
    }
  }
  saveLearnedState(dir, s);
  return s;
}
const chatFetch = (hosts, statusByHost = {}) => async (url) => {
  const host = new URL(url).host;
  hosts.push(host);
  const status = statusByHost[host] || 200;
  return { ok: status === 200, status,
    headers: { get: () => 'application/json' },
    json: async () => (status === 200
      ? { choices: [{ message: { content: 'Ke hoach 3 buoc.' } }],
          usage: { total_tokens: 42 } }
      : { error: 'rate limited' }) };
};
function chatDir() {
  const dir = tmpDir();
  for (const provider of ['sambanova', 'zai']) {
    recordPaymentConfirmation({ dir, provider, confirmed: true,
      now: NOW });
  }
  return dir;
}
const chatAuto = (dir, hosts, statusByHost) => routeFreeProviderAuto({
  providers: ['sambanova', 'zai'], messages: msgs, purpose: 'plan',
  dataDir: dir, apiKeys: { sambanova: KEY, zai: KEY },
  fetchFn: chatFetch(hosts, statusByHost), now: NOW });

test('ws896 it mau khong doi thu tu, du mau moi doi', async () => {
  // zai tot hon nhung moi 3 mau (< nguong): mac dinh sambanova.
  let dir = chatDir();
  seed(dir, [['sambanova', 'gpt-oss-120b', 25, 0, 0],
    ['zai', 'glm-4.5-flash', LEARNED_ROUTING_MIN_SAMPLES - 2, 3, 0]]);
  let hosts = [];
  let r = await chatAuto(dir, hosts);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.provider, 'sambanova');
  assert.deepEqual(hosts, ['api.sambanova.ai']);
  assert.match(r.routing.ordered.find((x) => x.provider === 'zai')
    .explanation, /chua du de doi thu tu/);
  // Du mau ca hai: zai thanh cong 100% vuot sambanova 20%.
  dir = chatDir();
  seed(dir, [['sambanova', 'gpt-oss-120b', 25, 5, 0],
    ['zai', 'glm-4.5-flash', 25, 25, 0]]);
  hosts = [];
  r = await chatAuto(dir, hosts);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.provider, 'zai');
  assert.deepEqual(hosts, ['api.z.ai']);
  assert.equal(r.routing.chosen_provider, 'zai');
  assert.match(r.routing_explanation, /Chon zai/);
  assert.match(r.routing_explanation, /thanh cong 100%/);
  assert.equal(r.trace.routing.mode, 'learned-soft');
});

test('ws896 cong cung thang so lieu hoc tot', async () => {
  // Private: khong provider nao duoc chon du hoc tot, 0 mang.
  let dir = chatDir();
  seed(dir, [['zai', 'glm-4.5-flash', 30, 30, 0]]);
  let hosts = [];
  let r = await routeFreeProviderAuto({ providers: ['sambanova', 'zai'],
    messages: msgs, dataDir: dir, dataClass: 'private',
    apiKeys: { sambanova: KEY, zai: KEY },
    fetchFn: chatFetch(hosts), now: NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'NO_ELIGIBLE_FREE_PROVIDER');
  assert.equal(hosts.length, 0);
  assert.ok(r.routing.excluded.every((x) =>
    /cong khai/.test(x.explanation)));
  // Het quota ledger ky nay: zai hoc tot van bi loai truoc.
  dir = chatDir();
  seed(dir, [['zai', 'glm-4.5-flash', 30, 30, 0]]);
  const day = new Date(NOW).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir,
    `provider-quota-ledger.json.zai.${day}.glm-4.5-flash.json`),
    JSON.stringify({ schema: 'cai-trial-spend-ledger-v1',
      entries: [{ id: 'x1', at: new Date(NOW).toISOString(),
        provider: 'zai', model: 'glm-4.5-flash', stage: 'plan',
        reserved: 160000, settled_tokens: 160000,
        status: 'settled' }],
      totals: { committed_tokens: 160000, pending_tokens: 0,
        total_tokens: 160000 } }));
  hosts = [];
  r = await chatAuto(dir, hosts);
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.provider, 'sambanova');
  assert.match(r.routing.excluded[0].explanation, /het quota/);
  // Qua han kiem tra lai (trial/free het han): tat ca bi loai.
  hosts = [];
  r = await routeFreeProviderAuto({ providers: ['sambanova', 'zai'],
    messages: msgs, dataDir: dir,
    apiKeys: { sambanova: KEY, zai: KEY },
    fetchFn: chatFetch(hosts),
    now: Date.parse('2027-06-01T00:00:00+07:00') });
  assert.equal(r.ok, false);
  assert.equal(hosts.length, 0);
  assert.ok(r.routing.excluded.some((x) =>
    /qua han kiem tra lai/.test(x.explanation)));
  // Khong key/xac nhan: loai truoc mang.
  dir = tmpDir();
  hosts = [];
  r = await routeFreeProviderAuto({ providers: ['sambanova', 'zai'],
    messages: msgs, dataDir: dir, apiKeys: {},
    fetchFn: chatFetch(hosts), now: NOW });
  assert.equal(r.ok, false);
  assert.equal(hosts.length, 0);
  // Model ngoai allowlist + provider ngoai routing: loai.
  const ord = orderProvidersByLearned({ candidates: [
    { provider: 'zai', model: 'glm-tra-phi' },
    { provider: 'steel', model: 'scrape-markdown' },
    { provider: 'tavily', model: 'search-basic' }],
    learned: {}, now: NOW });
  // WS1068: hang chi phi FREE (tavily) truoc GIFTED (steel),
  // du caller dua steel truoc.
  assert.deepEqual(ord.ordered.map((x) => x.provider),
    ['tavily', 'steel']);
  assert.equal(ord.excluded.length, 1);
  assert.match(ord.excluded[0].explanation, /allowlist/);
  // Provider ngoai duong routing free (steel scrape) bi auto loai.
  hosts = [];
  r = await routeFreeProviderAuto({ providers: ['steel'],
    query: 'https://example.com', dataDir: chatDir(),
    apiKeys: { steel: KEY }, fetchFn: chatFetch(hosts), now: NOW });
  assert.equal(r.ok, false);
  assert.equal(hosts.length, 0);
});

test('ws896 du lieu cu giam trong so, suspect bo qua', () => {
  const cands = [{ provider: 'sambanova', model: 'gpt-oss-120b' },
    { provider: 'zai', model: 'glm-4.5-flash' }];
  // Moi: zai tot vuot len truoc.
  let s = seed(tmpDir(), [['sambanova', 'gpt-oss-120b', 25, 20, 0],
    ['zai', 'glm-4.5-flash', 25, 25, 0]]);
  let ord = orderProvidersByLearned({ candidates: cands,
    learned: s, now: NOW });
  assert.equal(ord.ordered[0].provider, 'zai');
  const freshScore = ord.ordered[0].score;
  // Ca hai cu 240 ngay: trong so giam manh, diem gan 0,
  // giai thich noi ro so lieu cu.
  s = seed(tmpDir(), [['sambanova', 'gpt-oss-120b', 25, 20, 240],
    ['zai', 'glm-4.5-flash', 25, 25, 240]]);
  ord = orderProvidersByLearned({ candidates: cands,
    learned: s, now: NOW });
  const zaiRow = ord.ordered.find((x) => x.provider === 'zai');
  assert.ok(zaiRow.score < freshScore / 8,
    `${zaiRow.score} vs ${freshScore}`);
  assert.match(zaiRow.explanation, /so lieu cu 240 ngay/);
  // Suspect (chi phi >0 tren FREE): bo qua so lieu hoc, diem 0,
  // thu tu mac dinh giu nguyen du thanh cong 100%.
  s = seed(tmpDir(), [['zai', 'glm-4.5-flash', 25, 25, 0,
    { cost_usd: 0.01 }]]);
  ord = orderProvidersByLearned({ candidates: cands,
    learned: s, now: NOW });
  assert.equal(ord.ordered[0].provider, 'sambanova');
  const suspectRow = ord.ordered.find((x) => x.provider === 'zai');
  assert.equal(suspectRow.score, 0);
  assert.equal(suspectRow.learned_used, false);
  assert.match(suspectRow.explanation, /suspect/);
});

test('ws896 het quota 429 chuyen nguon free ke, khong paid', async () => {
  const dir = chatDir();
  const hosts = [];
  const r = await chatAuto(dir, hosts,
    { 'api.sambanova.ai': 429 });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.provider, 'zai');
  assert.deepEqual(hosts, ['api.sambanova.ai', 'api.z.ai']);
  assert.equal(r.paid_fallback, false);
  assert.deepEqual(r.routing.attempts.map((a) => a.provider),
    ['sambanova', 'zai']);
  assert.equal(r.network_calls, 2);
  // Loi dau vao (secret trong prompt): dung ngay, khong thu ke.
  const hosts2 = [];
  const bad = await routeFreeProviderAuto({
    providers: ['sambanova', 'zai'],
    messages: [{ role: 'user',
      content: 'api_key=abcdefgh12345678 dung khong' }],
    dataDir: chatDir(), apiKeys: { sambanova: KEY, zai: KEY },
    fetchFn: chatFetch(hosts2), now: NOW });
  assert.equal(bad.ok, false);
  assert.equal(hosts2.length, 0);
  assert.equal(bad.routing.attempts.length, 1);
});
