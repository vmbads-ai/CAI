#!/usr/bin/env node
// WS858: Chromium that (profile sach cach ly, monitor scratch, du lieu
// gia, runner gia khong mang/khong paid) chup 12 muc tuong ung 12 doc
// user chua anh + bam Chi xem/Dong y/Thu hoi kiem chan sua that +
// aria-label/ban phim DOM. Dung:
//   node scripts/cai-browser-ws858.mjs [--screenshot-dir DIR] [--json-out FILE]
// Can playwright (optionalDependency) + Chromium he thong.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer } from '../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const shotDir = args.includes('--screenshot-dir') ? args[args.indexOf('--screenshot-dir') + 1] : null;
const jsonOut = args.includes('--json-out') ? args[args.indexOf('--json-out') + 1] : null;

let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  try { ({ chromium } = await import(path.join(ROOT, 'node_modules/playwright/index.mjs'))); }
  catch { console.error('Chua co playwright: cai optionalDependency roi chay lai.'); process.exit(2); }
}

const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cai-ws858-'));
const orgDir = path.join(scratch, 'thu-muc-gia'); fs.mkdirSync(orgDir);
for (const [n, c] of [['ghi-chu-gia.txt', 'xin chao, day la file gia de minh hoa'],
  ['bao-cao-gia.pdf', '%PDF-gia'], ['anh-gia.jpg', 'jpg-gia']]) {
  fs.writeFileSync(path.join(orgDir, n), c);
}
const runs = { free: 0, sample: 0 };
const freeText = 'Tóm tắt: Cây xanh giúp phố mát hơn và sạch hơn.\n'
  + '- Cây cho bóng râm, làm mát phố.\n- Lá cây lọc bụi trong không khí.\n'
  + '- Rễ cây giữ nước mưa, chim có chỗ ở.\n'
  + 'Kiểm chứng: Đủ 3 gạch đầu dòng và giữ ý chính của đoạn gốc.';
const sampleText = '1. Kiểm tra: Xem máy đang chạy chương trình nào nặng nhất.\n'
  + '2. Sao lưu: Lưu lại file quan trọng trước khi thay đổi bất cứ điều gì.\n'
  + '3. Làm từng bước: Tắt từng chương trình nặng một, chờ xem máy có nhẹ hơn không.\n'
  + '4. Kiểm chứng: Kiểm tra lại tốc độ mở chương trình sau mỗi bước.';
const server = createMonitorServer(path.join(scratch, 'repo'), {
  historyDir: path.join(scratch, 'history'), resilienceDir: path.join(scratch, 'resilience'),
  personalityDir: path.join(scratch, 'personality'), desktopHome: path.join(scratch, 'home'),
  freeTaskRunner: async () => { runs.free++; return { ok: true, text: freeText }; },
  sampleRunner: async () => { runs.sample++; return { ok: true, text: sampleText }; },
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const exe = process.env.CAI_CHROMIUM || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const ctx = await chromium.launchPersistentContext(path.join(scratch, 'profile'), {
  executablePath: exe, headless: true, viewport: { width: 1100, height: 900 },
  args: ['--no-sandbox', '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const consoleErrs = []; const pageErrs = []; const badResp = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => pageErrs.push(String(e).slice(0, 300)));
page.on('response', (r) => { if (r.status() >= 400) badResp.push(r.status() + ' ' + r.url()); });
let dialogs = 0;
page.on('dialog', async (d) => { dialogs++; await d.accept(); });

const results = []; let clicks = 0; const shots = [];
async function step(name, fn) {
  const t0 = Date.now(); const c0 = clicks;
  try {
    const note = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, clicks: clicks - c0, note: String(note ?? '').slice(0, 260) });
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, clicks: clicks - c0, note: String(e.message || e).slice(0, 320) });
  }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${r.ms}ms bam=${r.clicks} :: ${r.note}`);
}
const click = async (sel) => { clicks++; await page.click(sel, { timeout: 10000 }); };
const text = async (sel) => (await page.textContent(sel, { timeout: 10000 }))?.trim() ?? '';
const waitFn = (fn, timeout = 20000) => page.waitForFunction(fn, null, { timeout });
const waitText = (id, sub, timeout = 20000) => page.waitForFunction(([i, t]) => document.getElementById(i).textContent.includes(t), [id, sub], { timeout });
const section = (h2) => page.locator(`section:has(> h2:text-is("${h2}"))`);
async function shot(name, locator, clip) {
  if (!shotDir) return;
  fs.mkdirSync(shotDir, { recursive: true });
  const file = path.join(shotDir, name);
  if (clip) await page.screenshot({ path: file, clip });
  else await locator.screenshot({ path: file });
  shots.push(name + ' ' + fs.statSync(file).size + 'B');
}
const VIEW_ONLY = 'chỉ xem, không sửa';

await step('Mo /bat-dau, chua cap quyen, chup QUYET-DINH', async () => {
  const r = await page.goto(base + '/bat-dau', { waitUntil: 'load', timeout: 30000 });
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Chưa cấp quyền'));
  await shot('21-quyet-dinh-beta-linux.png', page.locator('#bat-dau'));
  return 'status=' + r.status() + ' title=' + (await page.title());
});

await step('Aria-label + nhan chu moi o nhap (DOM trinh doc man hinh)', async () => {
  const audit = await page.evaluate(() => [...document.querySelectorAll('input,select,textarea')].map((el) => ({
    id: el.id, tag: el.tagName, type: el.type || '',
    aria: el.getAttribute('aria-label') || '',
    label: (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent.trim())
      || el.closest('label')?.textContent.trim() || '',
    placeholder: el.getAttribute('placeholder') || '',
  })));
  const noAria = audit.filter((x) => !x.aria);
  const noName = audit.filter((x) => !x.aria && !x.label && !x.placeholder);
  if (noAria.length) throw new Error('thieu aria-label: ' + noAria.map((x) => x.id).join(','));
  if (noName.length) throw new Error('khong ten doc duoc: ' + noName.map((x) => x.id).join(','));
  return audit.length + ' o nhap, 0 thieu aria-label, 0 khong ten';
});

await step('Ban phim Tab toi duoc 5 o + Space/Enter dung duoc', async () => {
  await page.evaluate(() => document.body.focus());
  const seen = [];
  for (let i = 0; i < 90; i++) {
    await page.keyboard.press('Tab');
    const id = await page.evaluate(() => document.activeElement?.id || '');
    if (id) seen.push(id);
    if (['wake', 'speak', 'contrast', 'lightMode', 'historySearch'].every((x) => seen.includes(x))) break;
  }
  const missing = ['wake', 'speak', 'contrast', 'lightMode', 'historySearch'].filter((x) => !seen.includes(x));
  if (missing.length) throw new Error('Tab khong toi: ' + missing.join(','));
  await page.focus('#contrast'); await page.keyboard.press('Space');
  const contrastOn = await page.evaluate(() => document.getElementById('contrast').checked);
  await page.keyboard.press('Space');
  await page.fill('#kbSearch', 'het quota'); await page.focus('#kbSearch');
  await page.keyboard.press('Enter');
  await waitFn(() => document.getElementById('kbResults').children.length > 0);
  if (!contrastOn) throw new Error('Space khong bat duoc tuong phan cao');
  return 'Tab qua ' + seen.length + ' diem dung, Space bat/tat duoc, Enter tim tro giup duoc';
});

await step('Dong y cap quyen + chup BETA-LINUX/KICH-BAN', async () => {
  await click('#agree');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền một lần'));
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200);
  await shot('13-beta-linux.png', null, { x: 0, y: 0, width: 1100, height: 720 });
  await shot('19-kich-ban-beta-15-phut-linux.png', section('Việc thường, bấm là bắt đầu'));
  return await text('#consentMsg');
});

await step('Viec mau (runner gia) + chup BETA-NOI-BO', async () => {
  await click('#sampleRun');
  await waitFn(() => document.getElementById('sampleResult').textContent.includes('Checksum'));
  await shot('14-beta-noi-bo-linux.png', section('Việc mẫu thật bằng model miễn phí mặc định'));
  return (await text('#sampleProgress')).slice(0, 90) + ' runs.sample=' + runs.sample;
});

await step('Giao viec tu do du lieu gia + chup GIAO-VIEC/CAP-NHAT(lich su con)', async () => {
  await page.fill('#freePrompt', 'Tóm tắt thành 3 gạch đầu dòng: Cây xanh giúp làm mát phố, lọc bụi và cho bóng râm. Trồng cây đúng chỗ còn giúp giữ nước mưa và làm nơi ở cho chim.');
  await click('#freeRun');
  await waitFn(() => document.getElementById('freeResult').textContent.includes('Checksum'));
  await shot('17-giao-viec-tu-do-linux.png', page.locator('#giao-viec'));
  await page.fill('#historySearch', 'cay xanh'); await click('#historyFind');
  await waitFn(() => document.querySelectorAll('#historyList button').length > 0);
  await shot('15-cap-nhat-quay-lui-linux.png', page.locator('#lich-su'));
  return 'runs.free=' + runs.free + ' lich su thay viec vua giao';
});

await step('Xem truoc sap xep thu muc gia + chup SAP-XEP', async () => {
  await page.fill('#organizeDir', orgDir); await click('#organizePreview');
  await waitFn(() => !document.getElementById('organizeExecute').disabled);
  await shot('22-sap-xep-file-web-linux.png', page.locator('#sap-xep'));
  return (await text('#organizePlan')).split('\n').length + ' dong ke hoach, file chua di chuyen: '
    + fs.readdirSync(orgDir).sort().join(',');
});

await step('Dien tap may thu muc gia + chup MAY-CUA-TOI', async () => {
  await click('#machineDrill');
  await waitFn(() => document.getElementById('machineMsg').textContent.length > 10
    && !document.getElementById('machineMsg').textContent.includes('đang diễn tập'));
  await shot('20-may-cua-toi-linux.png', page.locator('#may-cua-toi'));
  return (await text('#machineMsg')).slice(0, 120);
});

await step('Giong noi + tinh cach (chat gia) + chup GIONG-NOI/TINH-CACH', async () => {
  await page.locator('#noi').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const noiBox = await page.locator('#noi').boundingBox();
  await shot('18-giong-noi-linux.png', null,
    { x: Math.max(0, noiBox.x), y: Math.max(0, noiBox.y), width: Math.min(1100, noiBox.width), height: 430 });
  await page.fill('#chatText', 'Xong việc rồi, mừng quá!'); await click('#chatSend');
  await waitFn(() => document.getElementById('chatReply').textContent.length > 20
    && !document.getElementById('chatReply').textContent.includes('Trợ lý nghe đây'));
  await page.locator('#assistantName').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const aBox = await page.locator('#assistantName').boundingBox();
  const rBox = await page.locator('#chatReply').boundingBox();
  const y = Math.max(0, Math.min(aBox.y, rBox.y) - 70);
  await shot('23-tinh-cach-doi-ten-linux.png', null,
    { x: 0, y, width: 1100, height: Math.min(900 - y, Math.max(aBox.y, rBox.y) - y + 130) });
  return 'chatReply=' + (await text('#chatReply')).slice(0, 90);
});

await step('Viec mau an toan tron vong + chup AUDIT-CONG-BETA', async () => {
  clicks++; await page.locator('.task').first().click();
  await waitFn(() => /Bước/.test(document.getElementById('drillProgress').textContent));
  for (let i = 0; i < 8; i++) {
    if ((await text('#drillResult')).includes('Checksum')) break;
    await click('#drillNext'); await page.waitForTimeout(250);
  }
  if (!(await text('#drillResult')).includes('Bằng chứng')) throw new Error('drill khong co bang chung');
  await shot('12-audit-cong-beta-linux.png', section('Việc mẫu an toàn, làm thử trọn vòng'));
  return await text('#drillProgress');
});

await step('Da Dong y bat goi Ê CAI that (micro gia) + Tat micro nhanh tat han', async () => {
  await click('#wake');
  await waitText('heard', 'Đã bật gọi Ê CAI', 10000);
  await page.waitForTimeout(3200); // du 1 chunk 2,5 giay gui khop cau goi tren may
  const on = await page.evaluate(() => document.getElementById('wake').checked);
  if (!on) throw new Error('wake tu tat khi da Dong y, heard=' + (await text('#heard')));
  await click('#mute');
  await page.waitForTimeout(300);
  const off = await page.evaluate(() => document.getElementById('wake').checked);
  if (off) throw new Error('Tat micro nhanh khong tat wake');
  return 'bat duoc khi Dong y, chunk im lang khong mo nghe lenh, Tat micro nhanh tat han';
});

await step('Bam Chi xem that + chup GIAN-DOAN-QUYEN', async () => {
  await click('#viewOnly');
  await waitText('consentMsg', VIEW_ONLY);
  await click('#resilienceCheck');
  await waitFn(() => document.getElementById('resilienceMsg').textContent.length > 10);
  await shot('16-gian-doan-quyen-linux.png', page.locator('#viec-do'));
  return await text('#consentMsg');
});

await step('Chi xem chan sap xep file (file khong doi, nut con bam lai duoc)', async () => {
  const before = fs.readdirSync(orgDir).sort().join(',');
  await click('#organizeExecute'); // dialog tu dong chap nhan
  await waitText('organizeMsg', VIEW_ONLY);
  const after = fs.readdirSync(orgDir).sort().join(',');
  const stillEnabled = await page.evaluate(() => !document.getElementById('organizeExecute').disabled);
  if (before !== after) throw new Error('file bi di chuyen khi chi xem: ' + after);
  if (!stillEnabled) throw new Error('nut Xac nhan sap xep bi tat sau khi chan, Dong y xong khong bam lai duoc');
  return 'file giu nguyen ' + after + ', nut con bat';
});

await step('Chi xem chan xoa lich su + giao viec (runner 0 lan them)', async () => {
  const freeBefore = runs.free;
  await click('#historyDeleteAll');
  await waitText('historyDetail', VIEW_ONLY);
  await page.waitForTimeout(300);
  const entries = await page.evaluate(() => document.querySelectorAll('#historyList button').length);
  await click('#freeRun');
  await waitText('freeProgress', VIEW_ONLY);
  if (!entries) throw new Error('lich su bi xoa khi chi xem');
  if (runs.free !== freeBefore) throw new Error('runner chay khi chi xem');
  return 'lich su con ' + entries + ' muc, runs.free giu ' + runs.free;
});

await step('Chi xem chan viec mau an toan, khong hien undefined', async () => {
  clicks++; await page.locator('.task').first().click();
  await waitText('drillProgress', VIEW_ONLY);
  const prog = await text('#drillProgress');
  if (prog.includes('undefined')) throw new Error('drillProgress co undefined: ' + prog);
  return prog.slice(0, 110);
});

await step('Chi xem khong bat duoc goi Ê CAI (khong bao da bat gia)', async () => {
  await click('#wake');
  await page.waitForTimeout(900);
  const st = await page.evaluate(() => ({
    checked: document.getElementById('wake').checked,
    heard: document.getElementById('heard').textContent,
  }));
  if (st.checked) throw new Error('wake van tick khi chi xem, heard=' + st.heard);
  if (!st.heard.includes(VIEW_ONLY)) throw new Error('heard khong bao chi xem: ' + st.heard);
  return 'wake tu bo tick, heard=' + st.heard.slice(0, 90);
});

await step('Chi xem ghi mau giong bi chan ngay, khong ghi am 6 giay', async () => {
  const t0 = Date.now();
  await click('#enrollSpeaker');
  await waitText('speakerState', VIEW_ONLY, 4000);
  const ms = Date.now() - t0;
  if (ms > 3500) throw new Error('chan cham ' + ms + 'ms, da ghi am truoc khi chan');
  return 'chan sau ' + ms + 'ms: ' + (await text('#speakerState')).slice(0, 80);
});

await step('Dong y lai lam duoc ngay: giao viec + sap xep + hoan tac', async () => {
  await click('#agree');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền'));
  const freeBefore = runs.free;
  await click('#freeRun');
  await waitFn(() => document.getElementById('freeResult').textContent.includes('Checksum'));
  if (runs.free !== freeBefore + 1) throw new Error('giao viec sau Dong y khong chay');
  await click('#organizeExecute');
  await waitFn(() => !document.getElementById('organizeUndo').disabled);
  const moved = fs.readdirSync(orgDir);
  if (!moved.includes('CAI-sap-xep')) throw new Error('sap xep sau Dong y khong di chuyen: ' + moved.join(','));
  await click('#organizeUndo');
  await waitFn(() => document.getElementById('organizeMsg').textContent.includes('Hoàn tác')
    || document.getElementById('organizeUndo').disabled);
  const back = fs.readdirSync(orgDir).sort().join(',');
  if (!back.includes('ghi-chu-gia.txt')) throw new Error('hoan tac khong dua file ve: ' + back);
  return 'giao viec chay, sap xep di chuyen that, hoan tac ve ' + back;
});

await step('Thu hoi quyen chan ngay giao viec + xoa lich su', async () => {
  await click('#revokeConsent');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã thu hồi quyền'));
  const freeBefore = runs.free;
  await click('#freeRun');
  await waitText('freeProgress', VIEW_ONLY);
  await click('#historyDeleteAll');
  await waitText('historyDetail', VIEW_ONLY);
  if (runs.free !== freeBefore) throw new Error('runner chay sau thu hoi');
  await click('#agree');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền'));
  return 'thu hoi chan that, Dong y lai duoc';
});

const summary = {
  ok: results.every((r) => r.ok) && !consoleErrs.length && !pageErrs.length,
  passed: results.filter((r) => r.ok).length, total: results.length,
  clicks, dialogs, runs, shots,
  consoleErrs, pageErrs, badResp: badResp.slice(0, 10),
  results,
};
console.log(JSON.stringify({ ok: summary.ok, passed: summary.passed, total: summary.total,
  clicks, dialogs, runs, shots, consoleErrs, pageErrs, badResp: summary.badResp }, null, 2));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 2));
await ctx.close(); server.closeAllConnections?.(); server.close();
fs.rmSync(scratch, { recursive: true, force: true });
process.exit(summary.ok ? 0 : 1);
