#!/usr/bin/env node
// WS837 do that: chan doan chi doc may that + tinh chinh/cai-go/crash
// trong sandbox tam + systemd user scope. Khong sua he thong that,
// khong cai driver that, 0 paid/0 token. In JSON mot dong.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  diagnoseMachine, seedSandboxHome, runSandboxTuning, undoSandboxTuning,
  installUserLocalPackage, uninstallUserLocalPackage, runSupervisedSandboxJob,
} from './product-machine-operator.mjs';

const run = (bin, args, timeout = 60000) => new Promise((resolve) => {
  execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 },
    (err, stdout, stderr) => resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }));
});

const sandbox = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws837-'));
const out = { sandbox, realSystemTouched: false, paid: false, tokens: 0 };
try {
  const t0 = Date.now();
  out.diagnosis = await diagnoseMachine();
  out.diagnosisMs = Date.now() - t0;

  await seedSandboxHome({ sandboxDir: sandbox });
  // Loi tat cache tro ra ngoai phai bi chan (P0), roi khoi phuc de do tiep.
  const cacheDir = path.join(sandbox, 'home', '.cache');
  await fsp.rename(cacheDir, path.join(sandbox, 'cache-real'));
  await fsp.symlink('/etc', cacheDir);
  out.symlinkBlocked = await runSandboxTuning({ sandboxDir: sandbox, confirmed: true });
  await fsp.rm(cacheDir);
  await fsp.rename(path.join(sandbox, 'cache-real'), cacheDir);
  out.tuningNoConfirm = await runSandboxTuning({ sandboxDir: sandbox });
  out.tuning = await runSandboxTuning({ sandboxDir: sandbox, confirmed: true });
  out.undo = await undoSandboxTuning({ sandboxDir: sandbox });
  out.undoAgain = await undoSandboxTuning({ sandboxDir: sandbox });

  // Gioi han tai nguyen that bang systemd user scope cach ly.
  const scope = await run('systemd-run', ['--user', '--scope', '-p', 'MemoryMax=64M',
    '-p', 'CPUQuota=50%', process.execPath, '-e', 'console.log(process.memoryUsage().rss)'], 30000);
  out.systemdScope = { ok: scope.ok, rssBytes: Number(scope.stdout.trim()) || null };

  // Goi Arch chinh thuc nho: tree tu archlinux.org, checksum tu sync db
  // chinh thuc tren may, chu ky pacman-key, cai/gỡ trong sandbox.
  const si = await run('pacman', ['-Si', 'tree'], 15000);
  const version = /Version\s*:\s*(\S+)/.exec(si.stdout)?.[1] ?? '';
  const desc = await run('bsdtar', ['-xOf', '/var/lib/pacman/sync/extra.db', `tree-${version}/desc`], 15000);
  const expectedSha256 = /%SHA256SUM%\n([0-9a-f]{64})/.exec(desc.stdout)?.[1] ?? '';
  const pkgPath = path.join(sandbox, 'tree.pkg.tar.zst');
  const head = await run('curl', ['-sIL', '-o', '/dev/null', '-w', '%{url_effective}',
    'https://archlinux.org/packages/extra/x86_64/tree/download/'], 30000);
  const finalUrl = head.stdout.trim();
  const dl = await run('curl', ['-sL', '-o', pkgPath,
    'https://archlinux.org/packages/extra/x86_64/tree/download/'], 60000);
  const sigPath = `${pkgPath}.sig`;
  const sig = finalUrl.startsWith('https://')
    ? await run('curl', ['-sL', '-o', sigPath, `${finalUrl}.sig`], 30000) : { ok: false };
  out.package = { name: 'tree', version, source: 'archlinux.org', finalHost: (() => { try { return new URL(finalUrl).host; } catch { return ''; } })(),
    expectedSha256, downloaded: dl.ok && fs.existsSync(pkgPath), sigDownloaded: sig.ok };
  if (out.package.downloaded && expectedSha256) {
    out.install = await installUserLocalPackage({ sandboxDir: sandbox, pkgPath,
      sigPath: sig.ok ? sigPath : '', expectedSha256, confirmed: true });
    const bin = path.join(sandbox, 'pkg-root', 'usr', 'bin', 'tree');
    if (fs.existsSync(bin)) {
      const v = await run(bin, ['--version'], 10000);
      out.packageRun = { ok: v.ok, versionLine: (v.stdout || v.stderr).trim().split('\n')[0] };
    }
    // File la trong pkg-root phai song sot qua go (chi xoa dung manifest).
    await fsp.writeFile(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt'), 'giu nguyen\n');
    out.uninstallWithForeign = await uninstallUserLocalPackage({ sandboxDir: sandbox });
    out.foreignIntact = fs.existsSync(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt'));
    await fsp.rm(path.join(sandbox, 'pkg-root', 'file-cua-toi.txt'), { force: true });
    out.uninstallClean = await uninstallUserLocalPackage({ sandboxDir: sandbox });
  }

  out.jobs = {};
  for (const s of ['ok', 'hang', 'crash', 'fail-always', 'network-loss', 'disk-full']) {
    out.jobs[s] = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario: s });
  }
  out.ok = Boolean(out.diagnosis.ok && out.tuning.ok && out.undo.ok
    && out.symlinkBlocked.reason === 'SYMLINK_BLOCKED'
    && out.jobs.hang.doneAll && out.jobs.crash.doneAll
    && out.jobs['fail-always'].safeMode
    && out.jobs['network-loss'].paused === 'network'
    && out.jobs['disk-full'].paused === 'disk-full');
} finally {
  console.log(JSON.stringify(out, null, 1));
  if (!process.argv.includes('--keep')) await fsp.rm(sandbox, { recursive: true, force: true });
}
