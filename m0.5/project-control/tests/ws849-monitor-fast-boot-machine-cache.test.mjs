// WS849: khoi dong monitor nhanh trong quota hien tai + /api/machine lan dau.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { collectStatus, createMonitorServer, readPersistedMachineDiagnosis } from '../../../tools/cai-monitor/cai-monitor.mjs';
import { createBootServer, readBootMachineCache } from '../../../tools/cai-monitor/cai-monitor-boot.mjs';
import { diagnoseMachine, machineDiagnosisCacheFile } from '../product-machine-operator.mjs';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../..');
const tmp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws849-'));

function seedMachineCache(home, at) {
  const file = machineDiagnosisCacheFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = { ok: true, scope: 'linux', readOnly: true, realSystemTouched: false,
    autoFix: false, ms: 13100, measuredAt: new Date(at).toISOString(),
    probes: { ramUsedPct: 27, pendingUpdates: 0 },
    findings: [{ key: 'ramUsedPct', title: 'Bo nho', ok: true, value: 27, fix: 'Tot' }],
    proposals: [], probeTimings: null, cached: false, cacheAgeMs: 0,
    failedUnits: [], drivers: [], notice: 'Chi chan doan.' };
  fs.writeFileSync(file, JSON.stringify({ at, result }));
  return result;
}

test('WS849 diagnoseMachine cache ben: tra ngay kem tuoi that, khong gia moi', async () => {
  const home = await tmp();
  try {
    const at = Date.now() - 120000;
    seedMachineCache(home, at);
    const t = Date.now();
    const d = await diagnoseMachine({ home, cacheTtlMs: 3600000 });
    assert.ok(Date.now() - t < 1000, 'request dau sau restart nhanh');
    assert.equal(d.cached, true);
    assert.ok(d.cacheAgeMs >= 119000, 'tuoi that 120s');
    assert.equal(d.measuredAt, new Date(at).toISOString(), 'moc do goc giu nguyen');
    assert.match(d.notice, /Số đo cách đây 1\d\d giây/, 'notice ghi tuoi binh dan');
    assert.equal(d.probes.ramUsedPct, 27);
    const boot = await readBootMachineCache(home);
    assert.equal(boot.cached, true);
    assert.ok(boot.cacheAgeMs >= 119000);
    assert.equal(readPersistedMachineDiagnosis(home).at, at, 'monitor doc cung dinh dang cache');
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS849 diagnoseMachine SWR: so cu kem tuoi + lam moi nen ghi cache moi', async () => {
  const home = await tmp();
  try {
    const at = Date.now() - 3600000;
    seedMachineCache(home, at);
    const d = await diagnoseMachine({ home, cacheTtlMs: 1000, refreshDelayMs: 0 });
    assert.equal(d.cached, true);
    assert.ok(d.cacheAgeMs >= 3599000);
    assert.match(d.notice, /đang làm mới nền/);
    const deadline = Date.now() + 30000;
    let saved = null;
    while (Date.now() < deadline) {
      saved = JSON.parse(fs.readFileSync(machineDiagnosisCacheFile(home), 'utf8'));
      if (saved.at > at) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.ok(saved.at > at, 'probe nen da ghi cache ben moi');
    assert.equal(saved.result.cached, false);
    assert.ok(saved.result.measuredAt, 'co moc do moi');
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS849 diagnoseMachine single-flight: dong thoi dung chung mot luot probe', async () => {
  const home = await tmp();
  try {
    const [a, b] = await Promise.all([
      diagnoseMachine({ home, force: true }),
      diagnoseMachine({ home, force: true }),
    ]);
    assert.equal(a.measuredAt, b.measuredAt);
    assert.deepEqual(a.probes, b.probes);
    assert.ok(fs.existsSync(machineDiagnosisCacheFile(home)), 'probe that ghi cache ben');
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS849 /api/machine cache ben qua monitor: nhanh, tuoi that, findings nguyen', async () => {
  const root = await tmp(); const home = await tmp();
  seedMachineCache(home, Date.now() - 300000);
  const srv = createMonitorServer(root, { desktopHome: home, probeCacheFile: null });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const t = Date.now();
    const d = await (await fetch('http://127.0.0.1:' + srv.address().port + '/api/machine')).json();
    assert.ok(Date.now() - t < 1000);
    assert.equal(d.cached, true);
    assert.ok(d.cacheAgeMs >= 299000);
    assert.match(d.notice, /Số đo cách đây 3\d\d giây/);
    assert.equal(d.findings[0].value, 27, 'chinh xac khong doi, chi ghi tuoi');
  } finally { srv.close(); await fsp.rm(root, { recursive: true, force: true }); await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS849 boot nhanh: trang cho + machine cache truoc core, request xep hang nguyen body', async () => {
  const root = await tmp(); const home = await tmp();
  seedMachineCache(home, Date.now() - 60000);
  const coreLoader = async () => {
    await new Promise((r) => setTimeout(r, 400));
    return { createMonitorServer: () => http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ core: true, url: req.url, body })); });
    }) };
  };
  const srv = createBootServer({ root, home, prewarm: false, coreLoader, coreLoadDelayMs: 0 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const base = 'http://127.0.0.1:' + srv.address().port;
    const loading = await (await fetch(base + '/')).text();
    assert.match(loading, /Đang khởi động/, 'trang chu tra ngay khi core chua san sang');
    const machine = await (await fetch(base + '/api/machine')).json();
    assert.equal(machine.cached, true, 'machine cache truoc khi core san sang');
    assert.ok(machine.cacheAgeMs >= 59000);
    const queued = await (await fetch(base + '/api/echo', { method: 'POST', body: '{"x":1}' })).json();
    assert.deepEqual(queued, { core: true, url: '/api/echo', body: '{"x":1}' }, 'body POST nguyen ven qua hang doi');
    const after = await (await fetch(base + '/')).json();
    assert.equal(after.core, true, 'core san sang thi giao thang');
  } finally { srv.close(); await fsp.rm(root, { recursive: true, force: true }); await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS849 lazy-import: monitor chi import tinh onboarding, boot chi node:net', () => {
  const monitor = fs.readFileSync(path.join(ROOT, 'tools/cai-monitor/cai-monitor.mjs'), 'utf8');
  const staticProduct = [...monitor.matchAll(/^import .*from '([^']*product-[^']*)';/gm)].map((m) => m[1]);
  // WS1017: product-time-stretch thuan 6,3KB khong dependency, import tinh de nhung ham WSOLA vao trang; module nang van lazy.
  assert.deepEqual(staticProduct, ['../../m0.5/project-control/product-onboarding.mjs', '../../m0.5/project-control/product-time-stretch.mjs'],
    'module nang nap lazy theo route, khong chan boot');
  assert.ok(!/^import .*local-task-dispatch/m.test(monitor), 'dispatch 161KB khong import tinh');
  const boot = fs.readFileSync(path.join(ROOT, 'tools/cai-monitor/cai-monitor-boot.mjs'), 'utf8');
  const bootImports = [...boot.matchAll(/^import .*from '([^']*)';/gm)].map((m) => m[1]);
  assert.deepEqual(bootImports, ['node:net'], 'boot nghe ngay, khong nap http/module nang');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['cai:start'], /cai-monitor-boot\.mjs/, 'cai:start dung boot nhanh');
});

test('WS849 trial prune nen: khong chan status, van loai provider het han + bao trial_pruned', async () => {
  const root = await tmp();
  try {
    fs.writeFileSync(path.join(root, 'opencode.json'), JSON.stringify({
      provider: { claudemi: { options: {} }, keepme: { options: {} } }, model: 'claudemi/x',
    }));
    const future = new Date('2028-01-01T00:00:00Z');
    const first = await collectStatus(root, { now: future, probeCacheFile: null, trialPruneDelayMs: 0 });
    assert.deepEqual(first.trial_pruned, [], 'lan dau khong cho prune (boot nhanh)');
    const deadline = Date.now() + 10000;
    let cfg = null;
    while (Date.now() < deadline) {
      cfg = JSON.parse(fs.readFileSync(path.join(root, 'opencode.json'), 'utf8'));
      if (!cfg.provider.claudemi) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(!cfg.provider.claudemi, 'provider trial het han bi loai o nen');
    assert.ok(cfg.provider.keepme, 'provider khac giu nguyen');
    const second = await collectStatus(root, { now: future, probeCacheFile: null, trialPruneDelayMs: 60000 });
    assert.ok(second.trial_pruned.includes('claudemi'), 'ket qua prune bao o status ke tiep');
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});
