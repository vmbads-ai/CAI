import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import {
  RECOVERY_NOTICE, diagnoseMachine, driverProposal, seedSandboxHome,
  runSandboxTuning, undoSandboxTuning, validateTarEntries, verifyPackageFile,
  installUserLocalPackage, uninstallUserLocalPackage, runSupervisedSandboxJob,
} from '../product-machine-operator.mjs';

const tmp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws837-test-'));
const run = (bin, args) => new Promise((res) => execFile(bin, args,
  (err, stdout, stderr) => res({ ok: !err, stdout: String(stdout), stderr: String(stderr) })));

test('WS837 chan doan chi doc: de xuat binh dan, khong tu sua, driver nguon chinh thuc', async () => {
  const d = await diagnoseMachine({ probes: { ramUsedPct: 95, diskFreeGb: 1, pendingUpdates: 12,
    startupApps: 30, failedUserUnits: 2, failedUnitNames: ['a.service', 'b.service'],
    driverErrors: 1, load1: 99,
    drivers: [{ device: 'NVIDIA GPU', driver: 'nouveau' }] } });
  assert.equal(d.readOnly, true); assert.equal(d.autoFix, false);
  assert.equal(d.realSystemTouched, false);
  assert.ok(d.proposals.length >= 5);
  assert.ok(d.proposals.every((p) => p.autoFix === false && p.consentRequired && p.backupFirst));
  assert.match(d.notice, /không tự sửa máy thật/);
  assert.equal(d.drivers[0].proposal.installAllowed, false);
  assert.match(d.drivers[0].proposal.officialSource, /nvidia\.com/);
  const drv = driverProposal({ vendor: 'intel', driver: 'i915', errors: 2 });
  assert.match(drv.officialSource, /intel\.com/);
  assert.match(drv.notice, /không tự cài driver thật/);
  assert.equal(driverProposal({ vendor: 'la', errors: 0 }).officialSource, null);
});

test('WS837 tinh chinh sandbox: don rac/tat tu khoi dong/gioi han, hoan tac checksum nguyen trang', async () => {
  const sandbox = await tmp();
  try {
    await seedSandboxHome({ sandboxDir: sandbox });
    const noConfirm = await runSandboxTuning({ sandboxDir: sandbox });
    assert.equal(noConfirm.reason, 'CONFIRM_REQUIRED');
    const r = await runSandboxTuning({ sandboxDir: sandbox, confirmed: true });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.before.junkFiles, 16); assert.equal(r.after.junkFiles, 0);
    assert.ok(r.before.junkBytes > 100000); assert.equal(r.after.junkBytes, 0);
    assert.equal(r.before.autostartEnabled, 1); assert.equal(r.after.autostartEnabled, 0);
    assert.equal(r.keepIntact, true);
    assert.ok(r.comparison.rows.find((x) => x.key === 'junkBytes').delta < 0);
    const undo = await undoSandboxTuning({ sandboxDir: sandbox });
    assert.equal(undo.ok, true, JSON.stringify(undo));
    assert.equal(undo.checksumVerified, true);
    assert.ok(fs.existsSync(path.join(sandbox, 'home', '.cache', 'app', 'junk-0.tmp')));
    assert.ok(fs.existsSync(path.join(sandbox, 'home', '.config', 'autostart', 'app-gia.desktop')));
    assert.equal(fs.existsSync(path.join(sandbox, 'home', '.config', 'cai-resource-limit.conf')), false);
    const undo2 = await undoSandboxTuning({ sandboxDir: sandbox });
    assert.equal(undo2.ok, true, 'hoan tac lap lai van nguyen trang');
  } finally { await fsp.rm(sandbox, { recursive: true, force: true }); }
});

test('WS837 chan sandbox ngoai tmp + symlink cache tro ra ngoai', async () => {
  assert.equal((await runSandboxTuning({ sandboxDir: '/etc', confirmed: true })).reason, 'SANDBOX_OUTSIDE_TMP');
  assert.equal((await seedSandboxHome({ sandboxDir: '/home' })).reason, 'SANDBOX_OUTSIDE_TMP');
  const sandbox = await tmp();
  try {
    await seedSandboxHome({ sandboxDir: sandbox });
    const cacheDir = path.join(sandbox, 'home', '.cache');
    await fsp.rename(cacheDir, path.join(sandbox, 'cache-real'));
    await fsp.symlink('/etc', cacheDir);
    const r = await runSandboxTuning({ sandboxDir: sandbox, confirmed: true });
    assert.equal(r.reason, 'SYMLINK_BLOCKED');
    assert.ok(fs.existsSync(path.join(sandbox, 'cache-real', 'giu-lai.txt')));
  } finally { await fsp.rm(sandbox, { recursive: true, force: true }); }
});

test('WS837 cai/go goi user-local: checksum, chan duong dan thoat, go dung manifest', async () => {
  assert.equal(validateTarEntries(['usr/bin/x', '../evil']).ok, false);
  assert.equal(validateTarEntries(['/etc/passwd']).ok, false);
  assert.equal(validateTarEntries(['usr/bin/x', '.PKGINFO']).ok, true);
  const sandbox = await tmp();
  try {
    const src = path.join(sandbox, 'src', 'usr', 'bin');
    await fsp.mkdir(src, { recursive: true });
    await fsp.writeFile(path.join(src, 'hello-cai'), '#!/bin/sh\necho xin-chao-cai\n', { mode: 0o755 });
    await fsp.writeFile(path.join(sandbox, 'src', '.PKGINFO'), 'pkgname = hello-cai\n');
    const pkgPath = path.join(sandbox, 'hello-cai.pkg.tar.gz');
    const tar = await run('tar', ['-czf', pkgPath, '-C', path.join(sandbox, 'src'), '.']);
    assert.equal(tar.ok, true, tar.stderr);
    const { createHash } = await import('node:crypto');
    const sha = createHash('sha256').update(await fsp.readFile(pkgPath)).digest('hex');
    const bad = await installUserLocalPackage({ sandboxDir: sandbox, pkgPath,
      expectedSha256: '0'.repeat(64), confirmed: true });
    assert.equal(bad.reason, 'VERIFY_FAILED');
    const v = await verifyPackageFile({ pkgPath, expectedSha256: sha });
    assert.equal(v.ok, true); assert.equal(v.checksumOk, true);
    const inst = await installUserLocalPackage({ sandboxDir: sandbox, pkgPath,
      expectedSha256: sha, confirmed: true });
    assert.equal(inst.ok, true, JSON.stringify(inst));
    const binRun = await run('sh', [path.join(sandbox, 'pkg-root', 'usr', 'bin', 'hello-cai')]);
    assert.match(binRun.stdout, /xin-chao-cai/);
    await fsp.writeFile(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt'), 'giu\n');
    const un = await uninstallUserLocalPackage({ sandboxDir: sandbox });
    assert.equal(un.ok, false, 'con file la thi bao ro, khong xoa bua');
    assert.ok(fs.existsSync(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt')));
    assert.equal(fs.existsSync(path.join(sandbox, 'pkg-root', 'usr', 'bin', 'hello-cai')), false);
    await fsp.rm(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt'));
    const un2 = await uninstallUserLocalPackage({ sandboxDir: sandbox });
    assert.equal(un2.ok, true); assert.deepEqual(un2.remaining, []);
  } finally { await fsp.rm(sandbox, { recursive: true, force: true }); }
});

test('WS837 treo/crash tien trinh con: heartbeat phat hien, bao dung mau, tiep tuc khong trung', async () => {
  const sandbox = await tmp();
  try {
    for (const scenario of ['hang', 'crash']) {
      const r = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario });
      assert.equal(r.ok, true, `${scenario}: ${JSON.stringify(r.events)}`);
      assert.equal(r.doneAll, true);
      assert.equal(r.noDuplicate, true);
      assert.equal(r.failures, 1);
      assert.equal(r.events[0].notice, RECOVERY_NOTICE);
      assert.match(r.notice, /CAI vừa gặp lỗi và đang tự phục hồi\. Bạn cứ chờ, đừng tắt máy\./);
      assert.equal(r.journal.attempts, 2);
    }
  } finally { await fsp.rm(sandbox, { recursive: true, force: true }); }
});

test('WS837 loi lap 3 lan duong an toan + mat mang/het dia bao binh dan', async () => {
  const sandbox = await tmp();
  try {
    const fail = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario: 'fail-always' });
    assert.equal(fail.safeMode, true); assert.equal(fail.failures, 3);
    assert.match(fail.notice, /ổn định gần nhất/);
    const net = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario: 'network-loss' });
    assert.equal(net.paused, 'network'); assert.match(net.notice, /Mất mạng/);
    assert.deepEqual(net.journal.done, [1, 2]);
    const disk = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario: 'disk-full' });
    assert.equal(disk.paused, 'disk-full'); assert.match(disk.notice, /Ổ đĩa đã đầy/);
    assert.match(disk.notice, /không xóa file của bạn/);
  } finally { await fsp.rm(sandbox, { recursive: true, force: true }); }
});

test('WS837 monitor /bat-dau co muc May cua toi + script client parse duoc', async () => {
  const { renderStartHtml } = await import('../../../tools/cai-monitor/cai-monitor.mjs');
  const html = renderStartHtml('linux');
  assert.match(html, /id="may-cua-toi"/);
  assert.match(html, /Kiểm tra máy giúp tôi/);
  assert.match(html, /không tự sửa máy thật hay cài driver/); // WS1017: chu hien tai, giu nguyen y nghia
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 1, 'phai co script client');
  for (const script of scripts) {
    assert.doesNotThrow(() => new Function(script), 'script client phai parse (hoi quy WS832)');
  }
  const { searchKb } = await import('../product-kb-access.mjs');
  assert.equal(searchKb('may cham o dia day driver loi').results[0].id, 'may-cham-day-dia');
});

// machine-operator-measure.mjs la CLI do that WS837 (chan doan that + sandbox), chay tay khi can bang chung.
