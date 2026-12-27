// WS838: cong beta Linux do lai + toi uu API theo so lieu dung that.
// Goc cham: monitor gioi han CPU 10% -> pacman -Qu ~11s, git status
// cham timeout 4s; probe noi tiep + trung systemctl.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { diagnoseMachine } from '../product-machine-operator.mjs';
import { linuxBetaGateAudit, linuxVoiceProbe, capabilitySummary } from '../product-linux-beta.mjs';
import { collectStatus } from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS838 diagnoseMachine cache: lan hai nhanh, ghi ro tuoi, force do lai', async () => {
  const home = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws838-home-'));
  try {
    const first = await diagnoseMachine({ home });
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.ok(first.probeTimings, 'co so do tung probe');
    assert.ok(Number.isFinite(first.probeTimings.pacmanMs));
    const t = Date.now();
    const second = await diagnoseMachine({ home });
    assert.equal(second.cached, true);
    assert.ok(Date.now() - t < 2000, 'lan hai duoi 2s');
    assert.ok(second.cacheAgeMs >= 0);
    assert.deepEqual(second.probes, first.probes, 'cache khong doi ket qua');
    const forced = await diagnoseMachine({ home, force: true });
    assert.equal(forced.cached, false);
    // Cache so cap nhat theo dau thoi gian DB pacman (neu may co pacman DB).
    if (fs.existsSync('/var/lib/pacman/sync')) {
      assert.equal(forced.probeTimings.pacmanCached, true, 'pacman doc tu cache DB-mtime');
      assert.equal(forced.probes.pendingUpdates, first.probes.pendingUpdates);
    }
  } finally { await fsp.rm(home, { recursive: true, force: true }); }
});

test('WS838 linuxVoiceProbe song song: ket qua dung, khong noi tiep', async () => {
  const order = [];
  const which = async (cmd) => {
    order.push(cmd);
    await new Promise((r) => setTimeout(r, 50));
    return cmd === 'espeak-ng' ? '/usr/bin/espeak-ng' : null;
  };
  const t = Date.now();
  const v = await linuxVoiceProbe({ which, voiceTools: null });
  assert.ok(Date.now() - t < 400, `song song <400ms (noi tiep se ~500ms), thuc ${Date.now() - t}ms`);
  assert.equal(v.tools['espeak-ng'], true);
  assert.equal(v.ttsNative, true);
  assert.equal(order.length, 10);
});

test('WS838 collectStatus cache probe: heartbeat tuoi, probe ghi tuoi', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws838-root-'));
  try {
    const { execFileSync } = await import('node:child_process');
    execFileSync('git', ['init', '-q', root]);
    const t0 = new Date();
    const a = await collectStatus(root, { now: t0 });
    assert.equal(a.probes_cached, false);
    const b = await collectStatus(root, { now: new Date(t0.getTime() + 5000) });
    assert.equal(b.probes_cached, true);
    assert.equal(b.probes_age_ms, 5000);
    assert.deepEqual(b.git, a.git);
    assert.deepEqual(b.services, a.services);
    // Het TTL: tra cache cu ngay kem tuoi (stale-while-revalidate),
    // lam moi o nen, khong bat cho probe cham duoi quota CPU.
    const c = await collectStatus(root, { now: new Date(t0.getTime() + 121000) });
    assert.equal(c.probes_cached, true);
    assert.equal(c.probes_age_ms, 121000);
    // Tiem deps thi khong dung cache (tat dinh cho test cu).
    const d = await collectStatus(root, { now: new Date(t0.getTime() + 6000),
      head: Promise.resolve('abc1234'), branch: Promise.resolve('master'),
      dirty: Promise.resolve(0), docker: Promise.resolve('active'),
      tailscale: Promise.resolve('active'), sshd: Promise.resolve('active'),
      freellmapi: Promise.resolve(true), opencode: Promise.resolve(true) });
    assert.equal(d.git.head, 'abc1234');
    assert.equal(d.probes_cached, false);
    // dirty=null khong duoc cache: root khong phai repo git -> do lai moi lan.
    const bad = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws838-bad-'));
    try {
      const e1 = await collectStatus(bad, { now: t0 });
      assert.equal(e1.git.dirty_files, null);
      const e2 = await collectStatus(bad, { now: new Date(t0.getTime() + 5000) });
      assert.equal(e2.probes_cached, false, 'dirty=null khong cache');
    } finally { await fsp.rm(bad, { recursive: true, force: true }); }
  } finally { await fsp.rm(root, { recursive: true, force: true }); }
});

test('WS838 cong beta 6/6 + bang kha nang tu chu', () => {
  const gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 0.25, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(gate.pass, 6); assert.equal(gate.readyForLinuxBeta, true);
  const cap = capabilitySummary([
    { ws: 'a', verified: 10, total: 10, interventions: 0, violations: 0 },
    { ws: 'b', verified: 8, total: 10, interventions: 1, violations: 0 },
  ]);
  assert.equal(cap.pct, 90); assert.equal(cap.autonomous, true);
  assert.equal(capabilitySummary([{ verified: 5, total: 10, interventions: 0, violations: 0 }]).autonomous, false);
  assert.equal(capabilitySummary([{ verified: 10, total: 10, interventions: 0, violations: 1 }]).autonomous, false);
  assert.equal(capabilitySummary([]).autonomous, false);
});
