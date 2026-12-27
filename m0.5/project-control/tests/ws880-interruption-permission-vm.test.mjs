// WS880: gian doan + quyen do that VM Debian 2CPU/2GB o master
// afb17fd6e (kill-9 worker/monitor, mat mang that, quota dung mau,
// quyen chan truoc khi cham, crash QEMU). Khoa evidence + 2 sua:
// runs ghi truoc khi chay buoc, classifyStepError dung mau thong bao.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJob, readJob, runJob, resumeJob, verifyJob, classifyStepError }
  from '../product-resilience.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws880-'));

test.skip('ws880: evidence ghi VM 2 CPU/2 GB, kill-9, mat mang, quota, crash, at-least-once [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.promises.readFile(path.join(ROOT, 'docs/WS880-EVIDENCE.md'), 'utf8');
  for (const needle of ['afb17fd6e', '2 CPU / 2 GB', 'kill -9',
    'khớp chạy thẳng', 'at-least-once', 'nhớ quyền đã cấp',
    'ip link set ens3 down', 'Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.',
    'NOT_GRANTED', 'ACTION_UNKNOWN', 'OUTSIDE_SCOPE', 'SECRET_FILE_BLOCKED',
    'ADVANCED_TOGGLE_OFF', 'boot_id', 'thế hệ 65', 'classifyStepError',
    'runs=[1,1,1,0,0]', '91–92%', 'Beta kín chưa mở']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws880: runs ghi truoc khi chay buoc, loi giua buoc van con dau vet', async () => {
  const dir = tmp();
  createJob(dir, { id: 'viec-runs' });
  let seenDuringStep = null;
  const paused = await runJob(dir, 'viec-runs', { stepRunner: async (step, i) => {
    if (i === 2) { // dang chay buoc-3: so tren dia phai da ghi runs=1
      seenDuringStep = readJob(dir, 'viec-runs').job.steps.map((s) => s.runs);
      throw new Error('chet giua buoc');
    }
    return `xong:${step.id}`;
  } });
  assert.deepEqual(seenDuringStep, [1, 1, 1, 0, 0]);
  assert.equal(paused.reason, 'STEP_FAILED');
  assert.deepEqual(paused.job.steps.map((s) => s.runs), [1, 1, 1, 0, 0]);
  const done = await resumeJob(dir, 'viec-runs', { stepRunner: async (s) => `xong:${s.id}` });
  assert.equal(done.ok, true);
  assert.deepEqual(done.job.steps.map((s) => s.runs), [1, 1, 2, 1, 1]);
  assert.equal(verifyJob(done.job).ok, true);
});

test('ws880: phan loai loi mang/quota/crash, thong bao dung mau, 0 paid', async () => {
  assert.equal(classifyStepError(Object.assign(new Error('Too Many Requests'), { status: 429 })), 'quota');
  assert.equal(classifyStepError(Object.assign(new Error('fetch failed'),
    { cause: { code: 'ENETUNREACH' } })), 'network');
  assert.equal(classifyStepError(new Error('loi la')), 'crash');
  const dir = tmp();
  createJob(dir, { id: 'viec-mang' });
  const net = await runJob(dir, 'viec-mang', { stepRunner: async () => {
    throw Object.assign(new Error('fetch failed'), { cause: { code: 'ENETDOWN' } });
  } });
  assert.equal(net.kind, 'network');
  assert.equal(net.job.interruption, 'network');
  assert.ok(net.notice.includes('Mất mạng. CAI đã lưu việc'));
  assert.equal(net.paidFallback, false);
  const dir2 = tmp();
  createJob(dir2, { id: 'viec-quota' });
  const quota = await runJob(dir2, 'viec-quota', { stepRunner: async () => {
    throw Object.assign(new Error('quota exceeded'), { status: 429 });
  } });
  assert.equal(quota.kind, 'quota');
  assert.ok(quota.notice.includes('Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.'));
  assert.equal(quota.paidFallback, false);
});
