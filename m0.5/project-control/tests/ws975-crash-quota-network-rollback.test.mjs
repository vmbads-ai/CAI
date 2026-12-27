// WS975-A: crash kill -9 giua viec / het quota / mat mang-chuyen
// tuyen / nang cap-quay lui OpenCode+goi sach. Mock mang, du lieu
// gia, khong secret that. P1 tai hien truoc sua: loi mang/503 o
// provider dau khong chuyen tuyen du nguon ke khoe; tat ca 429
// thieu cau het quota dung mau.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { routeFreeProviderAuto, recordPaymentConfirmation,
  QUOTA_EXHAUSTED_MESSAGE } from '../product-free-providers.mjs';
import { runLifecycleDrill } from '../product-lifecycle.mjs';
import { packageSlim } from '../../../scripts/cai-package-slim.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = Date.parse('2026-12-25T22:56:00+07:00');
const KEY = 'key-gia-ws975-1234567890';
const msgs = [{ role: 'user', content: 'Ke hoach 3 buoc cong khai' }];
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
function chatDir() {
  const dir = tmp('ws975-');
  for (const provider of ['sambanova', 'zai']) {
    recordPaymentConfirmation({ dir, provider, confirmed: true, now: NOW });
  }
  return dir;
}
const okRes = () => ({ ok: true, status: 200,
  headers: { get: () => 'application/json' },
  json: async () => ({ choices: [{ message: { content: 'ok' } }],
    usage: { total_tokens: 5 } }) });
const errRes = (s) => ({ ok: false, status: s,
  headers: { get: () => 'application/json' },
  json: async () => ({ error: 'x' }) });
async function route(dir, fn) {
  const hosts = [];
  const r = await routeFreeProviderAuto({ providers: ['sambanova', 'zai'],
    messages: msgs, purpose: 'plan', dataDir: dir,
    apiKeys: { sambanova: KEY, zai: KEY }, now: NOW,
    fetchFn: async (u) => { const h = new URL(u).host; hosts.push(h); return fn(h); } });
  return { r, hosts };
}

test('ws975 mat mang/503 mot nguon thi chuyen tuyen, 401 thi dung', async () => {
  let { r, hosts } = await route(chatDir(), (h) => {
    if (h.includes('sambanova')) throw new TypeError('fetch failed');
    return okRes();
  });
  assert.equal(r.ok, true); assert.equal(r.provider, 'zai');
  assert.deepEqual(hosts, ['api.sambanova.ai', 'api.z.ai']);
  assert.equal(r.paid_fallback, false);
  ({ r, hosts } = await route(chatDir(),
    (h) => (h.includes('sambanova') ? errRes(503) : okRes())));
  assert.equal(r.ok, true); assert.equal(r.provider, 'zai');
  ({ r, hosts } = await route(chatDir(),
    (h) => (h.includes('sambanova') ? errRes(401) : okRes())));
  assert.equal(r.ok, false); assert.deepEqual(hosts, ['api.sambanova.ai']);
});

test('ws975 mat mang toan bo: dung sau 2 loi mang, bao binh dan', async () => {
  const { r, hosts } = await route(chatDir(),
    () => { throw new TypeError('fetch failed'); });
  assert.equal(r.ok, false); assert.equal(r.network_down, true);
  assert.equal(hosts.length, 2);
  assert.match(r.user_message, /chưa nối được mạng/);
  assert.equal(r.paid_fallback, false);
});

test('ws975 het quota toan bo: dung an toan dung cau mau', async () => {
  const { r } = await route(chatDir(), () => errRes(429));
  assert.equal(r.ok, false); assert.equal(r.quota_exhausted, true);
  assert.equal(r.user_message,
    'Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.');
  assert.equal(r.user_message, QUOTA_EXHAUSTED_MESSAGE);
  assert.equal(r.paid_fallback, false);
});

test('ws975 kill -9 giua goi provider: so quota khong hong, chay lai duoc', async (t) => {
  const dir = chatDir();
  const marker = path.join(dir, 'started.txt');
  const childFile = path.join(dir, 'child.mjs');
  fs.writeFileSync(childFile, `
import fs from 'node:fs';
import { routeFreeProviderAuto } from ${JSON.stringify(path.join(ROOT, 'm0.5/project-control/product-free-providers.mjs'))};
await routeFreeProviderAuto({ providers: ['sambanova'],
  messages: [{ role: 'user', content: 'Ke hoach 3 buoc cong khai' }],
  purpose: 'plan', dataDir: ${JSON.stringify(dir)}, now: ${NOW},
  apiKeys: { sambanova: ${JSON.stringify(KEY)} },
  fetchFn: async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'x');
    setInterval(() => {}, 1000); await new Promise(() => {}); } });
`);
  const child = spawn(process.execPath, [childFile], { stdio: 'ignore' });
  t.after(() => { try { child.kill('SIGKILL'); } catch {} });
  for (let i = 0; i < 100 && !fs.existsSync(marker); i += 1) {
    await new Promise((res) => setTimeout(res, 50));
  }
  assert.ok(fs.existsSync(marker), 'child da vao goi provider');
  child.kill('SIGKILL');
  await new Promise((res) => child.on('exit', res));
  // Moi file so quota con doc duoc JSON (khong rach giua chung).
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    assert.doesNotThrow(() => JSON.parse(
      fs.readFileSync(path.join(dir, f), 'utf8')), f);
  }
  const { r } = await route(dir, () => okRes());
  assert.equal(r.ok, true, JSON.stringify(r.reason));
});

test('ws975 nang cap-quay lui goi sach + OpenCode, du lieu nguyen', async () => {
  const src = tmp('ws975-src-');
  const env = { ...process.env, HOME: src, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@local',
    GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@local' };
  const g = (...a) => execFileSync('git', a, { cwd: src, env, encoding: 'utf8' }).trim();
  g('init', '-q');
  fs.writeFileSync(path.join(src, 'version.txt'), 'cu\n');
  fs.writeFileSync(path.join(src, 'LICENSE'), 'x\n');
  g('add', '.'); g('commit', '-qm', 'cu');
  const fromRef = g('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(src, 'version.txt'), 'moi\n');
  g('add', '.'); g('commit', '-qm', 'moi');
  const toRef = g('rev-parse', 'HEAD');
  const drill = await runLifecycleDrill({ sandboxDir: tmp('ws975-box-'),
    source: src, fromRef, toRef, allowLocalSource: true });
  assert.equal(drill.ok, true, JSON.stringify(drill.steps));
  assert.equal(drill.dataIntact, true);
  assert.deepEqual(drill.steps.map((s) => s.id),
    ['install', 'sample', 'upgrade', 'rollback', 'uninstall', 'reinstall']);
  // Goi sach kem OpenCode gia: nang cap v2 roi quay lui v1,
  // manifest ghi dung phien ban + hash khac nhau, khong secret.
  const fakeOc = (v) => {
    const f = path.join(tmp('ws975-oc-'), 'opencode');
    fs.writeFileSync(f, `#!/bin/sh\necho "opencode v${v}"\n`, { mode: 0o755 });
    return f;
  };
  const m2 = packageSlim(src, tmp('ws975-pkg2-'), { opencodePath: fakeOc('2.0.0') });
  const m1 = packageSlim(src, tmp('ws975-pkg1-'), { opencodePath: fakeOc('1.0.0') });
  assert.equal(m2.opencode.version, 'opencode v2.0.0');
  assert.equal(m1.opencode.version, 'opencode v1.0.0');
  assert.notEqual(m2.opencode.raw_sha256, m1.opencode.raw_sha256);
  assert.ok(!JSON.stringify([m1, m2]).includes(KEY));
});
