// WS961: hoi quy 9 muc P1 beta (Sunny+Edison) tren master sau goi
// ws942-960. Moi muc mot test: thieu OpenCode/npm giu nguyen nhan goc,
// smoke sandbox bao loi goc, --help khong mo may chu, chu thuong
// (nut Can giup do), goi bao loi day du, kill -9 khong mat tien do im
// lang, sap xep file kiem quyen truoc + bao sao luu trung thuc, tai
// lieu lan dau khop goi nen that.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifySampleFailure, runSampleTask } from '../product-sample-task.mjs';
import { plainErrorNotice, plainErrorAudit } from '../product-beta-audit.mjs';
import { doctor, stuckReport } from '../product-onboarding.mjs';
import { probeSandboxUsable } from '../sandbox-profile.mjs';
import { createJob, resilienceSummary } from '../product-resilience.mjs';
import { organizePlan, executeOrganize } from '../product-real-work.mjs';
import { createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws961-'));

test('WS961-1 thieu OpenCode giu nguyen nhan goc, khong bao chung chung', async () => {
  for (const raw of ['spawn opencode ENOENT', 'opencode: command not found',
    'Không tìm thấy OpenCode đáng tin trên máy (thiếu, sai chủ sở hữu)']) {
    const f = classifySampleFailure(raw);
    assert.equal(f.reason, 'OPENCODE_MISSING', raw);
    assert.match(f.notice, /chưa có OpenCode/);
    assert.match(f.notice, /cài OpenCode chính thức/i);
    assert.doesNotMatch(f.notice, /Tôi bị kẹt/);
    assert.equal(plainErrorNotice(raw).reason, 'OPENCODE_MISSING', raw);
  }
  const r = await runSampleTask({ runner: async () => ({ ok: false, error: 'spawn opencode ENOENT' }) });
  assert.equal(r.reason, 'OPENCODE_MISSING');
  assert.match(r.notice, /OpenCode/);
});

test('WS961-3 thieu npm noi ro npm di kem Node.js', () => {
  const f = classifySampleFailure('npm: command not found');
  assert.equal(f.reason, 'NPM_MISSING');
  assert.match(f.notice, /npm.*đi kèm Node\.js/);
  assert.match(f.notice, /nodejs\.org/);
  assert.equal(plainErrorNotice('npm: command not found').reason, 'NPM_MISSING');
  assert.equal(plainErrorAudit().ok, true);
  const d = doctor({ platform: 'linux', probes: { opencode: true, git: true, node: true, npm: false, disk: true, network: true } });
  const npm = d.checks.find((c) => c.id === 'npm');
  assert.ok(npm && npm.ok === false);
  assert.match(npm.message, /đi kèm sẵn khi cài Node\.js/);
});

test('WS961-2 probe sandbox tra loi goc thay vi nuot loi', () => {
  const bad = probeSandboxUsable({ sourceDir: ROOT, writableDir: '/tmp/cai-mvp-sandbox-test', bwrapPath: '/khong-co/bwrap-ws961' });
  assert.equal(bad.ok, false);
  assert.ok(bad.detail.length > 0, 'phai co chi tiet loi goc');
  const smoke = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/local-mvp-smoke.mjs'), 'utf8');
  assert.match(smoke, /probeSandboxUsable/);
  assert.match(smoke, /root hoặc trong container/);
});

test('WS961-4 --help in huong dan, khong mo may chu', () => {
  for (const rel of ['tools/cai-app/cai-app.mjs', 'tools/cai-monitor/cai-monitor-boot.mjs']) {
    const r = spawnSync(process.execPath, [path.join(ROOT, rel), '--help'],
      { encoding: 'utf8', timeout: 15000, env: { ...process.env, CAI_MONITOR_PORT: '0' } });
    assert.equal(r.status, 0, `${rel}: ${r.stderr}`);
    assert.match(r.stdout, /cách dùng/);
    assert.doesNotMatch(r.stdout, /CAI Monitor: http/);
  }
});

test('WS961-5/6 nut Can giup do + goi bao loi day du, che secret', () => {
  const monitor = fs.readFileSync(path.join(ROOT, 'tools/cai-monitor/cai-monitor.mjs'), 'utf8');
  assert.match(monitor, /id="stuck">Cần giúp đỡ</);
  assert.doesNotMatch(monitor, />Tôi bị kẹt</);
  const canary = 'sk-' + 'x'.repeat(24);
  const r = stuckReport({ screen: 'bat-dau', error: `loi api_key=${canary}`, platform: 'linux', version: 'ws961', step: 'viec mau' });
  assert.equal(r.secretsIncluded, false);
  assert.ok(!JSON.stringify(r).includes(canary));
  assert.equal(r.version, 'ws961');
  assert.ok(Array.isArray(r.tryFirst) && r.tryFirst.length >= 3);
  assert.match(r.sendThis, /Gửi nguyên gói/);
  assert.match(r.doNotSend, /Không gửi.*mật khẩu.*OTP/);
  assert.ok(r.at);
});

test('WS961-7 kill -9 giua viec: tom tat bao viec bi ngat, khong im lang', () => {
  const dir = tmp();
  try {
    const c = createJob(dir, { id: 'ws961job', title: 'Viec mau' });
    assert.equal(c.ok, true);
    const file = path.join(dir, 'viec-ws961job.json');
    const job = JSON.parse(fs.readFileSync(file, 'utf8'));
    job.status = 'running'; // nhu so con lai sau kill -9 giua buoc
    job.steps[0].status = 'verified';
    fs.writeFileSync(file, JSON.stringify(job));
    const s = resilienceSummary(dir);
    assert.equal(s.jobs.interrupted, 1);
    assert.match(s.notices.join(' '), /bị đóng đột ngột/);
    assert.doesNotMatch(s.notices.join(' '), /Không có việc dở nào đang chờ/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('WS961-7b tien do viec mau ben qua khoi dong lai monitor', async () => {
  const dir = tmp();
  const start = async () => {
    const server = createMonitorServer(ROOT, { resilienceDir: dir });
    await new Promise((res) => server.listen(0, '127.0.0.1', res));
    return server;
  };
  let server = await start();
  try {
    const post = (srv) => async (body) => (await fetch(`http://127.0.0.1:${srv.address().port}/api/drill`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })).json();
    await fetch(`http://127.0.0.1:${server.address().port}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
    let s = await post(server)({ type: 'start', task: 'Việc mẫu WS961' });
    s = await post(server)({ type: 'advance' });
    assert.equal(s.step, 2);
    await new Promise((res) => server.close(res));
    server = await start(); // mo phong khoi dong lai sau kill -9
    const got = await (await fetch(`http://127.0.0.1:${server.address().port}/api/drill`)).json();
    assert.equal(got.status, 'running');
    assert.equal(got.step, 2);
    assert.match(got.notice, /khởi động lại.*không bị đặt lại/);
  } finally {
    await new Promise((res) => server.close(res));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WS961-8 xem truoc kiem quyen ghi truoc; loi dau bao chua co sao luu', () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'a.txt'), 'noi dung thuong');
    fs.chmodSync(dir, 0o555);
    const plan = organizePlan(dir);
    assert.equal(plan.ok, false);
    assert.equal(plan.reason, 'DIR_NOT_WRITABLE');
    assert.match(plan.notice, /chưa cho phép ghi/);
    assert.equal(plan.moves.length, 1, 'van liet ke ke hoach de nguoi dung xem');
    const ex = executeOrganize(dir, { confirmed: true });
    assert.equal(ex.ok, false);
    assert.ok(!fs.existsSync(path.join(dir, 'CAI-sap-xep')), 'khong di chuyen gi');
    fs.chmodSync(dir, 0o755);
    // File khong doc duoc: bi chan ngay o xem truoc.
    fs.writeFileSync(path.join(dir, 'b.txt'), 'x');
    fs.chmodSync(path.join(dir, 'b.txt'), 0o000);
    const plan2 = organizePlan(dir);
    assert.ok(plan2.blocked.some((b) => b.name === 'b.txt' && b.reason === 'PERMISSION_DENIED'));
    fs.chmodSync(path.join(dir, 'b.txt'), 0o644);
  } finally {
    try { fs.chmodSync(dir, 0o755); } catch { /* bo qua */ }
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const src = fs.readFileSync(path.join(ROOT, 'm0.5/project-control/product-real-work.mjs'), 'utf8');
  assert.match(src, /chưa có bản sao lưu nào/);
});

test('WS961-9 tai lieu lan dau khop goi nen that, khong hua clone ban on dinh', () => {
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const guide = fs.readFileSync(path.join(ROOT, 'docs/user/HUONG-DAN-BAT-DAU.md'), 'utf8');
  const pack = fs.readFileSync(path.join(ROOT, 'docs/user/GOI-CAI-GON.md'), 'utf8');
  for (const doc of [readme, guide]) {
    assert.match(doc, /cai-slim-/);
    assert.match(doc, /không cần\s+Git/);
    assert.doesNotMatch(doc, /clone repo CAI chính thức, lấy bản ổn định đã ghim/);
    assert.doesNotMatch(doc, /để OpenCode clone repo/);
  }
  assert.match(pack, /Giải nén `cai-slim-/);
  assert.match(pack, /node tools\/cai-app\/cai-app\.mjs/);
});
