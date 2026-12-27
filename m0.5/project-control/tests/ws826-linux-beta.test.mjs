// WS826: beta noi bo Linux-first. Test tat dinh, khong mang, khong paid.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  linuxBetaGateAudit, linuxMachineDiagnosis, linuxVoiceProbe,
  runLinuxCleanupDrill, runLinuxInstallSampleDrill,
} from '../product-linux-beta.mjs';

const git = (args, cwd) => new Promise((resolve, reject) => {
  execFile('git', args, { cwd, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@local', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@local' } },
    (err, stdout) => (err ? reject(err) : resolve(stdout)));
});
const fakeRunner = async () => ({ ok: true, text: '1. Kiểm tra: máy và việc mẫu.\n2. Sao lưu: giữ bản sao an toàn.\n3. Làm từng bước: chậm rãi.\n4. Kiểm chứng: xem kết quả.' });

test('ws826 cong beta Linux: du bang chung Linux thi 6/6, Win/mac deferred khong chan', () => {
  const audit = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: 3.5, manualConfig: false, sampleVerified: true },
    suite: { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true },
    upgradeRollback: { isolatedLinux: true, ok: true },
  });
  assert.equal(audit.scope, 'linux');
  assert.equal(audit.pass, 6);
  assert.equal(audit.readyForLinuxBeta, true);
  assert.ok(audit.deferred.some((d) => /Windows/.test(d)));
  const missing = linuxBetaGateAudit({});
  assert.equal(missing.readyForLinuxBeta, false);
  assert.ok(missing.unverified >= 4, 'thieu bang chung la unverified, khong tu tick');
});

test('ws826 dien tap cai + viec mau Linux cach ly do thoi gian, khong sua config tay', async () => {
  const base = await mkdtemp(path.join(os.tmpdir(), 'cai-ws826-'));
  const src = path.join(base, 'src');
  await git(['init', '-q', '-b', 'master', src]);
  await writeFile(path.join(src, 'README.md'), 'CAI\n');
  await git(['add', '.'], src);
  await git(['commit', '-qm', 'init'], src);
  const r = await runLinuxInstallSampleDrill({
    sandboxDir: path.join(base, 'sandbox'), source: src, ref: 'master',
    allowLocalSource: true, sampleRunner: fakeRunner,
  });
  assert.equal(r.ok, true, JSON.stringify(r.steps));
  assert.equal(r.gate15m, true);
  assert.equal(r.manualConfig, false);
  assert.equal(r.interventions, 0);
  assert.equal(r.keyUsed, false);
  assert.equal(r.realSystemTouched, false);
  assert.ok(r.minutes <= 15);
  const outside = await runLinuxInstallSampleDrill({ sandboxDir: os.homedir(), sampleRunner: fakeRunner });
  assert.equal(outside.ok, false, 'tu choi ngoai thu muc tam');
});

test('ws826 probe giong noi Linux noi that cong cu thieu, 0 token khi cho', async () => {
  const none = await linuxVoiceProbe({ which: async () => null });
  assert.equal(none.ttsNative, false);
  assert.equal(none.asrNative, false);
  assert.equal(none.tokensWhileWaiting, 0);
  assert.equal(none.wakeDefaultOff, true);
  assert.match(none.notice, /chưa có bộ đọc\/nghe/);
  const some = await linuxVoiceProbe({ which: async (c) => (['arecord', 'espeak-ng'].includes(c) ? `/usr/bin/${c}` : null) });
  assert.equal(some.ttsNative, true);
  assert.equal(some.micCapture, true);
  assert.equal(some.corpusOk, true);
});

test('ws826 chan doan may Linux chi de xuat + don tam do truoc/sau trong sandbox', async () => {
  const diag = await linuxMachineDiagnosis({ probes: { diskFreeGb: 1, ramUsedPct: 95, failedUserUnits: 2, load1: 0.5 } });
  assert.equal(diag.realSystemTouched, false);
  assert.ok(diag.findings.some((f) => f.key === 'diskFreeGb' && f.ok === false));
  assert.ok(diag.findings.some((f) => f.key === 'failedUserUnits' && f.ok === false));
  const base = await mkdtemp(path.join(os.tmpdir(), 'cai-ws826-clean-'));
  const clean = await runLinuxCleanupDrill({ sandboxDir: base });
  assert.equal(clean.ok, true);
  assert.equal(clean.before.files, 20);
  assert.equal(clean.after.files, 0);
  assert.equal(clean.realSystemTouched, false);
});
