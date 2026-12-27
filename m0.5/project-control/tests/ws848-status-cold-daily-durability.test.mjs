// WS848: status nguoi <500ms sau khoi dong + do ben dung hang ngay.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { collectStatus, createMonitorServer, probeCacheFileFor } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { sampleSpawnCommand, runSampleTask } from '../product-sample-task.mjs';
import { runFreeTask } from '../product-free-task.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');

async function gitRoot() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws848-root-'));
  execFileSync('git', ['init', '-q', root]);
  execFileSync('git', ['-C', root, 'config', 'user.email', 'ws848@example.invalid']);
  execFileSync('git', ['-C', root, 'config', 'user.name', 'WS848']);
  fs.writeFileSync(path.join(root, 'a.txt'), 'a\n');
  execFileSync('git', ['-C', root, 'add', 'a.txt']);
  execFileSync('git', ['-C', root, 'commit', '-qm', 'init']);
  return root;
}

test('WS848 cache probe ben qua restart: tra ngay kem tuoi, lam moi nen, head tuoi', async () => {
  const root = await gitRoot();
  try {
    const file = probeCacheFileFor(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const oldAt = Date.now() - 60000;
    // dirty=99 la so cu co chu y: phai tra kem tuoi 60s, khong gia la moi.
    fs.writeFileSync(file, JSON.stringify({ at: oldAt,
      values: ['deadbeef', 'master', 99, 'active', 'active', 'inactive', true, false] }));
    const s = await collectStatus(root, { persistedRefreshDelayMs: 0 });
    assert.equal(s.probes_cached, true);
    assert.ok(s.probes_age_ms >= 59000, 'ghi tuoi cache ben trung thuc');
    assert.equal(s.git.dirty_files, 99, 'so cu ghi ro tuoi, khong bia so moi');
    assert.notEqual(s.git.head, 'deadbeef', 'head doc tuoi tu .git, khong lay cache cu');
    assert.equal(s.services.ssh, 'down');
    // Lam moi nen xong thi cache ben ghi so that (dirty=1 vi .cai-agy chua ignore o root tam... a.txt sach)
    await new Promise((r) => setTimeout(r, 1500));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(saved.at > oldAt, 'probe nen da ghi cache ben moi');
    assert.notEqual(saved.values[2], 99, 'dirty da do lai that');
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});

test('WS848 single-flight: request dong thoi dung chung mot luot probe', async () => {
  const root = await gitRoot();
  try {
    const [a, b] = await Promise.all([
      collectStatus(root, { probeCacheFile: null }),
      collectStatus(root, { probeCacheFile: null }),
    ]);
    assert.equal(a.measured_at, b.measured_at, 'cung mot luot probe, khong spawn trung');
    assert.equal(a.git.dirty_files, 0);
    assert.equal(b.git.head, a.git.head);
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});

test('WS848 /api/status SWR: tuoi probe cong don, khong dong bang', async () => {
  const root = await gitRoot();
  const srv = createMonitorServer(root, { cacheMs: 60000 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const a = await (await fetch(base + '/api/status')).json();
    assert.ok(Number.isFinite(a.status_age_ms) && a.status_age_ms >= 0);
    await new Promise((r) => setTimeout(r, 120));
    const b = await (await fetch(base + '/api/status')).json();
    assert.ok(b.status_age_ms > a.status_age_ms, 'tuoi cache server tang that');
    if (b.probes_cached) assert.ok(b.probes_age_ms >= a.probes_age_ms, 'tuoi probe khong dong bang');
    assert.equal(b.git.head, a.git.head);
  } finally { srv.close(); await fsp.rm(root, { recursive: true, force: true }); }
});

test('WS848 OpenCode scope rieng tren Linux, lui spawn thang khi khong systemd', () => {
  const linux = sampleSpawnCommand({ platform: 'linux', exists: () => true });
  assert.match(linux.cmd, /systemd-run/);
  assert.ok(linux.prefix.includes('MemoryMax=1G'), 'tran RAM rieng, khong ke thua 128M monitor');
  const noSystemd = sampleSpawnCommand({ platform: 'linux', exists: () => false });
  assert.equal(noSystemd.cmd, 'opencode');
  const win = sampleSpawnCommand({ platform: 'win32', exists: () => true });
  assert.equal(win.cmd, 'opencode');
});

test('WS848 het quota gia lap: dung an toan, khong paid fallback, luu lich su', async () => {
  const runner = async () => ({ ok: false, error: '429 rate limit quota exceeded' });
  const sample = await runSampleTask({ runner });
  assert.equal(sample.status, 'quota-paused');
  assert.equal(sample.paidFallback, false);
  const hist = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws848-hist-'));
  try {
    const free = await runFreeTask({ prompt: 'Tom tat ngan ve sao luu du lieu', runner, historyDir: hist });
    assert.equal(free.status, 'quota-paused');
    assert.equal(free.paidFallback, false);
    assert.equal(free.historySaved, true, 'het quota van luu lich su de tiep tuc sau');
  } finally { await fsp.rm(hist, { recursive: true, force: true }); }
});

test.skip('WS848 evidence: so do nguoi truoc/sau + OOM + dien tap + rollback [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const e = fs.readFileSync(path.join(ROOT, 'docs/WS848-EVIDENCE.md'), 'utf8');
  for (const s of ['7,37', 'single-flight', 'cache bền', 'OOM', 'systemd-run',
    'quota-paused', 'restart', 'rollback', 'REUSE', 'EXTEND', 'DEFER'])
    assert.ok(e.toLowerCase().includes(s.toLowerCase()), 'evidence thieu ' + s);
});
