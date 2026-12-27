// WS827: giao viec tu do co kiem chung + lich su/tim lai. Tat dinh, khong mang.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  validateFreeTaskPrompt, verifyFreeTaskOutput, runFreeTask,
  readHistory, searchHistory, getHistoryEntry, deleteHistory, historyDirFor,
} from '../product-free-task.mjs';
import { renderStartHtml, createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const CANARY = 'sk-canary827secretvalue';
const goodText = 'Tóm tắt: Đã tóm tắt đoạn văn thành 3 ý chính.\n'
  + '- Ý một về tiết kiệm điện.\n- Ý hai về tắt thiết bị chờ.\n- Ý ba về dùng đèn LED.\n'
  + 'Kiểm chứng: Đủ 3 gạch đầu dòng và giữ ý chính của đoạn gốc.';
const tmpDir = () => mkdtemp(path.join(os.tmpdir(), 'cai-ws827-'));

test('ws827 validate: rong/dai/secret bi chan truoc khi gui model, canary khong lot', async () => {
  assert.equal(validateFreeTaskPrompt('  ').reason, 'EMPTY');
  assert.equal(validateFreeTaskPrompt('a'.repeat(2001)).reason, 'TOO_LONG');
  assert.equal(validateFreeTaskPrompt(`giup toi voi key ${CANARY}`).reason, 'SECRET_BLOCKED');
  assert.equal(validateFreeTaskPrompt('password: abc12345').reason, 'SECRET_BLOCKED');
  assert.equal(validateFreeTaskPrompt('Tóm tắt đoạn văn công khai này').ok, true);

  const dir = await tmpDir();
  let calls = 0;
  const r = await runFreeTask({
    prompt: `dung chia khoa ${CANARY} de lam viec`, historyDir: dir,
    runner: async () => { calls += 1; return { ok: true, text: goodText }; },
  });
  assert.equal(r.status, 'blocked');
  assert.equal(calls, 0, 'khong gui model khi co dau vet secret');
  const raw = fs.readFileSync(path.join(dir, 'lich-su-viec.json'), 'utf8');
  assert.ok(!raw.includes(CANARY), 'canary khong vao lich su');
  assert.ok(!JSON.stringify(r).includes(CANARY));
});

test('ws827 viec tu do done_verified + verifier doc lap + lich su tim khong dau/mo lai/xoa xac nhan', async () => {
  const dir = await tmpDir();
  const r = await runFreeTask({
    prompt: 'Tóm tắt đoạn văn công khai về tiết kiệm điện thành 3 gạch đầu dòng',
    historyDir: dir, runner: async () => ({ ok: true, text: goodText }),
  });
  assert.equal(r.status, 'done_verified');
  assert.equal(r.keyUsed, false);
  assert.equal(r.paidFallback, false);
  assert.equal(r.historySaved, true);
  assert.equal(r.evidence.sha256, createHash('sha256').update(goodText).digest('hex'));
  assert.ok(r.evidence.checks.every((c) => c.startsWith('Đạt')));

  // Doc lai tu dia (mo phong khoi dong lai): tim khong dau + tu thuong.
  const { entries } = readHistory(dir);
  assert.equal(entries.length, 1);
  assert.equal(searchHistory(entries, 'tiet kiem dien').length, 1);
  assert.equal(searchHistory(entries, 'xong').length, 1);
  assert.equal(searchHistory(entries, 'khong co tu nay').length, 0);
  const reopened = getHistoryEntry(entries, r.id);
  assert.equal(reopened.result, goodText);
  assert.equal(reopened.evidence.sha256, r.evidence.sha256);

  const noConfirm = deleteHistory(dir, { id: r.id });
  assert.equal(noConfirm.ok, false);
  assert.equal(noConfirm.reason, 'CONFIRM_REQUIRED');
  assert.equal(readHistory(dir).entries.length, 1);
  const deleted = deleteHistory(dir, { id: r.id, confirmed: true });
  assert.equal(deleted.ok, true);
  assert.equal(readHistory(dir).entries.length, 0);
});

test('ws827 het quota dung an toan khong paid fallback; kiem chung hong thu lai 1 lan roi failed', async () => {
  const dir = await tmpDir();
  const quota = await runFreeTask({
    prompt: 'Soạn thư mời họp công khai', historyDir: dir,
    runner: async () => ({ ok: false, error: '429 rate limit quota' }),
  });
  assert.equal(quota.status, 'quota-paused');
  assert.equal(quota.paidFallback, false);
  assert.match(quota.notice, /Đã hết quota token/);
  assert.equal(searchHistory(readHistory(dir).entries, 'het quota').length, 1);

  let calls = 0;
  const bad = await runFreeTask({
    prompt: 'Dịch đoạn ngắn công khai', historyDir: dir,
    runner: async () => { calls += 1; return { ok: true, text: 'tra loi thieu cau truc' }; },
  });
  assert.equal(bad.status, 'failed');
  assert.equal(bad.attempts, 2);
  assert.equal(calls, 2);
  assert.ok(bad.evidence.checks.some((c) => c.startsWith('Chưa đạt')));

  const leak = verifyFreeTaskOutput(`Tóm tắt: x\nnoi dung ${CANARY} o day dai du\nKiểm chứng: y`);
  assert.equal(leak.ok, false, 'ket qua chua secret khong qua kiem chung');
});

test('ws827 lich su: hong bao binh dan, tu choi ghi trong repo, duong dan du lieu nguoi dung', async () => {
  const dir = await tmpDir();
  fs.writeFileSync(path.join(dir, 'lich-su-viec.json'), '{hong');
  const corrupt = readHistory(dir);
  assert.equal(corrupt.ok, false);
  assert.match(corrupt.notice, /lịch sử bị hỏng/);

  const repo = await tmpDir();
  const r = await runFreeTask({
    prompt: 'Lập kế hoạch tuần công khai', historyDir: path.join(repo, 'lich-su'),
    repoRoot: repo, runner: async () => ({ ok: true, text: goodText }),
  });
  assert.equal(r.status, 'done_verified');
  assert.equal(r.historySaved, false, 'runtime khong ghi lich su vao repo');
  assert.match(r.notice, /không lưu lịch sử trong thư mục chương trình/);

  const linuxDir = historyDirFor({ platform: 'linux', home: '/home/nguoi-dung', env: {} });
  assert.match(linuxDir, /\.local\/share\/cai\/Viec cua toi\/Ket qua\/lich-su$/);
});

test('ws827 monitor HTTP: POST /api/free-task + GET /api/history?q= + xoa xac nhan + UI /bat-dau', async () => {
  const root = await tmpDir();
  const dir = await tmpDir();
  const server = createMonitorServer(root, {
    cacheMs: 1, historyDir: dir, resilienceDir: await tmpDir(),
    freeTaskRunner: async () => ({ ok: true, text: goodText }),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fetch(`${base}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
    const posted = await (await fetch(`${base}/api/free-task`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: 'Tóm tắt đoạn văn về tiết kiệm điện' }),
    })).json();
    assert.equal(posted.status, 'done_verified');

    const found = await (await fetch(`${base}/api/history?q=${encodeURIComponent('tiet kiem')}`)).json();
    assert.equal(found.entries.length, 1);
    assert.equal(found.entries[0].id, posted.id);
    const reopened = await (await fetch(`${base}/api/history?id=${posted.id}`)).json();
    assert.equal(reopened.entry.result, goodText);

    const noConfirm = await (await fetch(`${base}/api/history/delete`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: posted.id }),
    })).json();
    assert.equal(noConfirm.ok, false);
    const confirmed = await (await fetch(`${base}/api/history/delete`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: posted.id, confirmed: true }),
    })).json();
    assert.equal(confirmed.ok, true);
    const after = await (await fetch(`${base}/api/history`)).json();
    assert.equal(after.entries.length, 0);

    const html = renderStartHtml('linux');
    assert.match(html, /Giao việc tự do/);
    assert.match(html, /Nhiệm vụ đã làm/);
    assert.match(html, /id="freePrompt"/);
    assert.match(html, /id="historySearch"/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
