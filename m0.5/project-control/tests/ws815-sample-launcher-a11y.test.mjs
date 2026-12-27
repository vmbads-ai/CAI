import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_FREE_MODEL, isDefaultFreeModel, verifySampleOutput, classifySampleFailure,
  sampleEnv, runSampleTask, SAMPLE_TASK,
} from '../product-sample-task.mjs';
import { launcherPlan, linuxDesktopEntry, accessibilityProfile, contrastRatio, START_URL } from '../product-launcher.mjs';
import { renderStartHtml, createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const GOOD = [
  '1. Kiểm tra: Xem máy chậm từ lúc nào và ổ đĩa còn trống không.',
  '2. Sao lưu: Chép giấy tờ quan trọng ra USB trước khi thay đổi.',
  '3. Làm từng bước: Làm một việc rồi xem máy có ổn không.',
  '4. Kiểm chứng: Mở lại thấy máy nhanh hơn và không báo lỗi.',
].join('\n');

test('WS815 viec mau: chi model free mac dinh, verifier doc lap', () => {
  assert.equal(isDefaultFreeModel(DEFAULT_FREE_MODEL), true);
  assert.equal(isDefaultFreeModel('opencode/gpt-5'), false);
  assert.equal(isDefaultFreeModel('openai/gpt-5-free'), false);
  assert.equal(SAMPLE_TASK.dataClass, 'public');
  const v = verifySampleOutput(GOOD);
  assert.equal(v.ok, true); assert.match(v.sha256, /^[0-9a-f]{64}$/);
  assert.equal(verifySampleOutput('1. Kiểm tra: a\n2. Làm: b').ok, false);
  assert.equal(verifySampleOutput(GOOD + '\napi_key=sk-abcdefgh12345678').ok, false);
});

test('WS815 runSampleTask: done_verified, het quota dung an toan, khong paid/key', async () => {
  const ok = await runSampleTask({ runner: async () => ({ ok: true, text: GOOD }) });
  assert.equal(ok.status, 'done_verified'); assert.equal(ok.keyUsed, false); assert.equal(ok.paidFallback, false);
  const quota = await runSampleTask({ runner: async () => ({ ok: false, error: '429 rate limit quota' }) });
  assert.equal(quota.status, 'quota-paused'); assert.equal(quota.paidFallback, false);
  assert.match(quota.notice, /Đã hết quota token\. CAI tạm dừng và chờ lượt hồi phục\./);
  const blocked = await runSampleTask({ model: 'openai/gpt-5', runner: async () => ({ ok: true, text: GOOD }) });
  assert.equal(blocked.status, 'blocked');
  assert.match(classifySampleFailure('401 unauthorized api key').notice, /không xin chìa khóa/);
});

test('WS815 moi truong sach: bo key/token, HOME cach ly theo he', () => {
  const env = sampleEnv('/tmp/scratch-x', { PATH: '/usr/bin', OPENAI_API_KEY: 'x', MY_TOKEN: 'y', LANG: 'vi' }, 'linux');
  assert.equal(env.OPENAI_API_KEY, undefined); assert.equal(env.MY_TOKEN, undefined);
  assert.equal(env.HOME, '/tmp/scratch-x'); assert.equal(env.PATH, '/usr/bin');
  const win = sampleEnv('C:\\scratch', {}, 'win32');
  assert.match(win.APPDATA, /AppData/); assert.equal(win.USERPROFILE, 'C:\\scratch');
});

test('WS815 launcher Linux goi /bat-dau; Win/mac thiet ke chua tuyen bo dat', () => {
  const entry = linuxDesktopEntry();
  assert.match(entry, /\[Desktop Entry\]/); assert.ok(entry.includes(`Exec=xdg-open ${START_URL}`));
  const linux = launcherPlan('linux');
  assert.equal(linux.widget.kind, 'desktop-entry'); assert.equal(linux.autostart.default, 'off');
  assert.equal(linux.wakeWordDefault, 'off');
  for (const p of ['win32', 'darwin']) {
    const plan = launcherPlan(p);
    assert.equal(plan.verified, false); assert.ok(plan.tray.note.includes('chờ máy'));
    assert.equal(plan.floatingButton.inPage, true);
  }
});

test('WS815 de tiep can + che do nhe: tuong phan WCAG, chu to, gioi han tai nguyen', () => {
  assert.ok(contrastRatio('#1a1a1a', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#000000', '#ffffff') >= 7);
  const a = accessibilityProfile({ fontScale: 1.4, highContrast: true, lightMode: true });
  assert.equal(a.wcagAA, true); assert.ok(a.fontSizeRem > 1.5); assert.ok(a.buttonMinHeightPx >= 64);
  assert.equal(a.refreshMs, 120000); assert.equal(a.maxConcurrentTasks, 1); assert.equal(a.animations, 'none');
  assert.ok(a.shortcuts.some((s) => s.keys === 'Alt+M'));
  assert.equal(accessibilityProfile({ fontScale: 9 }).fontScale, 1.6);
});

test('WS815 /bat-dau co nut noi, dieu khien de tiep can, viec mau that; /api/sample tron vong', async () => {
  const html = renderStartHtml('linux');
  for (const id of ['floatingSummon', 'fontUp', 'fontDown', 'contrast', 'lightMode', 'sampleRun', 'sampleProgress']) {
    assert.ok(html.includes(`id="${id}"`) || html.includes(`id=${id}`), id);
  }
  assert.match(html, /bộ não AI miễn phí mặc định/); assert.match(html, /Alt\+M/);
  const server = createMonitorServer(process.cwd(), { resilienceDir: fs.mkdtempSync(path.join(os.tmpdir(),'cai-ws815-')), sampleRunner: async () => ({ ok: true, text: GOOD }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fetch(`http://127.0.0.1:${server.address().port}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
    const port = server.address().port;
    const res = await fetch(`http://127.0.0.1:${port}/api/sample`, { method: 'POST' });
    const body = await res.json();
    assert.equal(body.status, 'done_verified'); assert.equal(body.keyUsed, false);
    const launcher = await (await fetch(`http://127.0.0.1:${port}/api/launcher`)).json();
    assert.equal(launcher.accessibility.wcagAA, true);
  } finally { server.close(); }
});
