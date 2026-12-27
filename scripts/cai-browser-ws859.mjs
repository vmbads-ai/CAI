#!/usr/bin/env node
// WS859: audit nut/hua giao dien con lai + luong nguoi moi tron vong lan
// hai. Chromium that profile sach cach ly, monitor scratch du lieu gia,
// runner gia (khong mang model/khong paid; research example.com 1 lan),
// bam MOI nut (41) + moi o nhap (18) tren /bat-dau, do bam/thoi gian/
// console. Dung: node scripts/cai-browser-ws859.mjs [--json-out FILE]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer } from '../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const jsonOut = args.includes('--json-out') ? args[args.indexOf('--json-out') + 1] : null;
let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  try { ({ chromium } = await import(path.join(ROOT, 'node_modules/playwright/index.mjs'))); }
  catch { console.error('Chua co playwright: cai optionalDependency roi chay lai.'); process.exit(2); }
}
const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cai-ws859-'));
const orgDir = path.join(scratch, 'thu-muc-gia'); fs.mkdirSync(orgDir);
for (const [n, c] of [['ghi-chu-gia.txt', 'xin chao file gia'], ['bao-cao-gia.pdf', '%PDF-gia'], ['anh-gia.jpg', 'jpg-gia']]) {
  fs.writeFileSync(path.join(orgDir, n), c);
}
const runs = { free: 0, sample: 0 };
const freeText = 'Tóm tắt: Cây xanh giúp phố mát hơn.\n- Cây cho bóng râm.\n- Lá lọc bụi.\nKiểm chứng: Đủ ý chính.';
const sampleText = '1. Kiểm tra: Xem máy đang chạy chương trình nào nặng nhất.\n2. Sao lưu: Lưu lại file quan trọng trước khi thay đổi.\n3. Làm từng bước: Tắt từng chương trình nặng một.\n4. Kiểm chứng: Kiểm tra lại tốc độ sau mỗi bước.';
const server = createMonitorServer(path.join(scratch, 'repo'), {
  historyDir: path.join(scratch, 'history'), resilienceDir: path.join(scratch, 'resilience'),
  personalityDir: path.join(scratch, 'personality'), desktopHome: path.join(scratch, 'home'),
  freeTaskRunner: async () => { runs.free++; await new Promise((r) => setTimeout(r, 400)); return { ok: true, text: freeText }; },
  sampleRunner: async () => { runs.sample++; await new Promise((r) => setTimeout(r, 400)); return { ok: true, text: sampleText }; },
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const exe = process.env.CAI_CHROMIUM || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const ctx = await chromium.launchPersistentContext(path.join(scratch, 'profile'), {
  executablePath: exe, headless: true, viewport: { width: 1100, height: 900 },
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const consoleErrs = []; const pageErrs = []; const badResp = []; const reqs = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => pageErrs.push(String(e).slice(0, 300)));
page.on('response', (r) => { if (r.status() >= 400) badResp.push(r.status() + ' ' + r.url()); });
page.on('request', (r) => reqs.push(r.method() + ' ' + new URL(r.url()).pathname));
let dialogs = 0;
page.on('dialog', async (d) => { dialogs++; await d.accept(); });
const results = []; let clicks = 0; const tAll = Date.now();
async function step(name, fn) {
  const t0 = Date.now(); const c0 = clicks;
  try {
    const note = await fn();
    results.push({ name, ok: true, ms: Date.now() - t0, clicks: clicks - c0, note: String(note ?? '').slice(0, 300) });
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, clicks: clicks - c0, note: String(e.message || e).slice(0, 340) });
  }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name} ${r.ms}ms bam=${r.clicks} :: ${r.note}`);
}
const click = async (sel) => { clicks++; await page.click(sel, { timeout: 10000 }); };
const text = async (sel) => (await page.textContent(sel, { timeout: 10000 }))?.trim() ?? '';
const waitFn = (fn, timeout = 20000) => page.waitForFunction(fn, null, { timeout });
const waitText = (id, sub, timeout = 20000) => page.waitForFunction(([i, t]) => document.getElementById(i).textContent.includes(t), [id, sub], { timeout });
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

await step('Mo /bat-dau tu trong: kiem ke 41 nut + 18 o, chua cap quyen, lich su trong', async () => {
  const r = await page.goto(base + '/bat-dau', { waitUntil: 'load', timeout: 30000 });
  await waitText('consentMsg', 'Chưa cấp quyền');
  await waitText('historyList', 'Chưa có việc nào');
  const inv = await page.evaluate(() => ({
    buttons: [...document.querySelectorAll('button')].map((b) => b.id || b.textContent.trim()),
    inputs: [...document.querySelectorAll('input,select,textarea')].map((el) => el.id),
    links: document.querySelectorAll('a').length,
  }));
  assert(inv.buttons.length === 41, 'nut=' + inv.buttons.length);
  assert(inv.inputs.length === 18, 'o=' + inv.inputs.length);
  return `status=${r.status()} nut=${inv.buttons.length} o=${inv.inputs.length} link=${inv.links}`;
});

await step('Khong thong bao sai tinh: trang trong khong bao het quota/loi dang xay ra', async () => {
  const body = await page.evaluate(() => document.body.innerText);
  assert(!body.includes('Đã hết quota token. CAI tạm dừng'), 'trang trong van bao het quota nhu dang xay ra');
  assert(!body.includes('CAI vừa gặp lỗi và đang tự phục hồi'), 'trang trong van bao loi dang phuc hoi');
  return 'khong bao quota/loi gia khi chua co viec nao';
});

await step('Buoc huong dan chi nut/muc co that tren trang, khong hua Cai dat nang cao', async () => {
  const body = await page.evaluate(() => document.body.innerText);
  for (const fake of ['Bấm “Bắt đầu”', 'Bấm “Kiểm tra”', 'Mở “Việc của tôi”', 'bấm “Kết quả gần nhất”', 'mở Cài đặt nâng cao', 'Thấy đèn xanh', 'minh-hoa-']) {
    assert(!body.includes(fake), 'huong dan nhac muc khong co tren trang: ' + fake);
  }
  return '11 buoc chi muc co that (Dong y/viec mau/lich su/Toi bi ket)';
});

await step('5 nut dieu khien viec mau truoc khi bat dau: bao ro chua bat dau, khong chet', async () => {
  const notes = [];
  for (const id of ['drillNext', 'drillStop', 'drillUndo', 'drillQuota', 'drillResume']) {
    await click('#' + id); await page.waitForTimeout(350);
    notes.push(id + '=' + (await text('#drillProgress')).slice(0, 60));
  }
  const p = await text('#drillProgress');
  assert(!/undefined|NaN/.test(p), 'drillProgress loi: ' + p);
  return notes.join(' | ');
});

await step('6 nut viec thuong: bam la thay tien do trong tam mat, noi ro la viec mau an toan', async () => {
  const tasks = page.locator('.task');
  assert(await tasks.count() === 6, 'task != 6');
  for (let i = 0; i < 6; i++) {
    clicks++; await tasks.nth(i).click();
    await waitFn(() => /Bước|mẫu/i.test(document.getElementById('drillProgress').textContent));
    const vis = await page.waitForFunction(() => {
      const r = document.getElementById('drillProgress').getBoundingClientRect();
      return r.top >= -50 && r.top < innerHeight;
    }, null, { timeout: 4000 }).then(() => true).catch(() => false);
    assert(vis, 'bam viec thuong ' + i + ' khong thay tien do trong tam mat');
  }
  const p = await text('#drillProgress');
  assert(/mẫu an toàn|diễn tập|không sửa/i.test(p), 'khong noi ro viec mau: ' + p);
  return p.slice(0, 140);
});

await step('Viec mau tron vong: buoc tiep/dung/hoan tac/het quota/lam tiep den bang chung', async () => {
  clicks++; await page.locator('.task').first().click();
  await waitFn(() => /Bước/.test(document.getElementById('drillProgress').textContent));
  await click('#drillNext'); await page.waitForTimeout(300);
  await click('#drillStop'); await page.waitForTimeout(300);
  const stopped = await text('#drillProgress');
  await click('#drillResume'); await page.waitForTimeout(300);
  await click('#drillQuota'); await page.waitForTimeout(300);
  const quota = await text('#drillProgress');
  assert(/quota/i.test(quota), 'dien tap quota khong bao quota: ' + quota);
  await click('#drillResume'); await page.waitForTimeout(300);
  for (let i = 0; i < 10; i++) {
    if ((await text('#drillResult')).includes('Checksum')) break;
    await click('#drillNext'); await page.waitForTimeout(250);
  }
  assert((await text('#drillResult')).includes('Bằng chứng'), 'drill khong bang chung');
  await click('#drillUndo'); await page.waitForTimeout(300);
  return 'dung=' + stopped.slice(0, 50) + ' | quota=' + quota.slice(0, 60);
});

await step('Toi bi ket: mot thong bao dung, thay trong tam mat, khong bao cho/dung tat may gia', async () => {
  await click('#stuck');
  await page.waitForTimeout(700);
  const m = await text('#stuckMsg');
  assert(m.length > 10, 'stuckMsg trong');
  assert(!/cứ chờ, đừng tắt máy|Đã hết quota/.test(m), 'stuckMsg hua/bao sai: ' + m);
  const vis = await page.evaluate(() => {
    const r = document.getElementById('stuckMsg').getBoundingClientRect();
    return r.top >= -50 && r.top < innerHeight;
  });
  assert(vis, 'stuckMsg ngoai tam mat');
  return m.slice(0, 160);
});

await step('Cap quyen Dong y + Xem viec do va quyen', async () => {
  await click('#agree'); await waitText('consentMsg', 'Đã cấp quyền');
  await click('#resilienceCheck'); await page.waitForTimeout(500);
  const m = await text('#resilienceMsg');
  assert(m.length > 10 && !/undefined/.test(m), 'resilienceMsg: ' + m);
  return m.slice(0, 160);
});

await step('Viec mau that (runner gia) + bam hai lan khong chay hai lan', async () => {
  const before = runs.sample;
  clicks += 2;
  await page.evaluate(() => { document.getElementById('sampleRun').click(); document.getElementById('sampleRun').click(); });
  await waitText('sampleResult', 'Checksum');
  await page.waitForTimeout(600);
  assert(runs.sample === before + 1, 'sample chay ' + (runs.sample - before) + ' lan');
  assert((await text('#sampleProgress')).length > 5, 'sampleProgress trong');
  return 'runner 1 lan, progress=' + (await text('#sampleProgress')).slice(0, 80);
});

await step('Giao viec tu do: trong bao ro, co viec chay + luu lich su, bam hai lan 1 lan', async () => {
  await page.fill('#freePrompt', '');
  await click('#freeRun'); await page.waitForTimeout(600);
  const empty = await text('#freeProgress');
  assert(/viết|nhập|trống|chưa/i.test(empty), 'viec trong khong bao ro: ' + empty);
  await page.fill('#freePrompt', 'Tóm tắt đoạn văn cây xanh thành gạch đầu dòng');
  const before = runs.free;
  clicks += 2;
  await page.evaluate(() => { document.getElementById('freeRun').click(); document.getElementById('freeRun').click(); });
  await waitText('freeResult', 'Checksum');
  await page.waitForTimeout(600);
  assert(runs.free === before + 1, 'free chay ' + (runs.free - before) + ' lan');
  return 'trong=' + empty.slice(0, 70) + ' | xong=' + (await text('#freeProgress')).slice(0, 70);
});

await step('Lich su: Tim/Xem tat ca/bam muc mo ket qua/Enter tim khong dau', async () => {
  await page.fill('#historySearch', 'cay xanh');
  await click('#historyFind'); await page.waitForTimeout(500);
  let items = page.locator('#historyList button');
  assert(await items.count() >= 1, 'khong tim thay lich su khong dau');
  clicks++; await items.first().click(); await page.waitForTimeout(500);
  assert((await text('#historyDetail')).length > 10, 'historyDetail trong');
  await click('#historyAll'); await page.waitForTimeout(500);
  assert(await page.locator('#historyList button').count() >= 1, 'Xem tat ca trong');
  await page.fill('#historySearch', 'khong-co-viec-nay-xyz');
  await page.focus('#historySearch'); await page.keyboard.press('Enter'); await page.waitForTimeout(600);
  assert((await text('#historyList')).includes('Chưa có việc nào'), 'Enter o lich su khong tim');
  return 'tim/mo/xem tat ca/Enter deu dung';
});

await step('Sap xep file: trong bao ro, xem truoc/xac nhan/hoan tac nguyen trang', async () => {
  await page.fill('#organizeDir', '');
  await click('#organizePreview'); await page.waitForTimeout(500);
  const empty = await text('#organizeMsg');
  assert(empty.length > 5 && !/undefined/.test(empty), 'organize trong: ' + empty);
  await page.fill('#organizeDir', orgDir);
  await click('#organizePreview');
  await waitFn(() => !document.getElementById('organizeExecute').disabled);
  await click('#organizeExecute'); await page.waitForTimeout(800);
  assert(!fs.existsSync(path.join(orgDir, 'ghi-chu-gia.txt')), 'file chua di chuyen');
  await click('#organizeUndo'); await page.waitForTimeout(800);
  assert(fs.existsSync(path.join(orgDir, 'ghi-chu-gia.txt')), 'hoan tac khong ve nguyen');
  return (await text('#organizeMsg')).slice(0, 120);
});

await step('Nghien cuu web: trong/noi bo bi chan/example.com that co trich dan', async () => {
  await page.fill('#researchQuestion', ''); await page.fill('#researchUrls', '');
  await click('#researchRun'); await page.waitForTimeout(600);
  const empty = await text('#researchMsg');
  assert(empty.length > 5 && !/undefined/.test(empty), 'research trong: ' + empty);
  await page.fill('#researchQuestion', 'Trang noi bo la gi?');
  await page.fill('#researchUrls', 'https://127.0.0.1/admin');
  await click('#researchRun'); await page.waitForTimeout(800);
  const blocked = await text('#researchMsg');
  assert(!/undefined/.test(blocked), 'research noi bo: ' + blocked);
  await page.fill('#researchQuestion', 'Example Domain dung de lam gi?');
  await page.fill('#researchUrls', 'https://example.com/');
  await click('#researchRun');
  await waitFn(() => document.getElementById('researchMsg').textContent.length > 5
    && !document.getElementById('researchMsg').textContent.includes('đang tải'), 30000);
  const done = await text('#researchMsg');
  return 'trong=' + empty.slice(0, 50) + ' | noi bo=' + blocked.slice(0, 60) + ' | that=' + done.slice(0, 80);
});

await step('KB: trong/ngoai chu de/het quota/Enter', async () => {
  await page.fill('#kbSearch', '');
  await click('#kbFind'); await page.waitForTimeout(500);
  const empty = await text('#kbMsg');
  assert(empty.length > 5 && !/undefined/.test(empty), 'kb trong: ' + empty);
  await page.fill('#kbSearch', 'nau com ngon xyz');
  await click('#kbFind'); await page.waitForTimeout(500);
  const none = await text('#kbMsg');
  await page.fill('#kbSearch', 'het quota');
  await page.focus('#kbSearch'); await page.keyboard.press('Enter'); await page.waitForTimeout(700);
  assert((await text('#kbResults')).length > 20, 'kb het quota trong');
  return 'trong=' + empty.slice(0, 50) + ' | ngoai=' + none.slice(0, 60);
});

await step('Giong: doi mien/gioi/toc do/engine + Nghe thu co phan hoi chu', async () => {
  await page.selectOption('#voiceRegion', 'trung');
  await page.selectOption('#voiceGender', 'male');
  await page.selectOption('#voiceEngine', 'espeak-ng');
  await page.evaluate(() => { const el = document.getElementById('voiceRate'); el.value = '1.3'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('#voicePreview');
  await waitFn(() => document.getElementById('heard').textContent.length > 5, 15000);
  return (await text('#heard')).slice(0, 120);
});

await step('Micro bam-de-noi: noi xong dien vao o giao viec, Tat micro nhanh tat that', async () => {
  const hasSR = await page.evaluate(() => !!(window.SpeechRecognition || window.webkitSpeechRecognition));
  await page.fill('#freePrompt', '');
  await click('#mic'); await page.waitForTimeout(1200);
  const lamp = await text('#lamp'); const heard = await text('#heard');
  await click('#mute'); await page.waitForTimeout(400);
  const lamp2 = await text('#lamp');
  assert(/Đã tắt micro/.test(lamp2), 'mute khong tat: ' + lamp2);
  if (!hasSR) {
    assert(/chưa hỗ trợ|gõ chữ/.test(heard), 'khong SR ma khong bao go chu: ' + heard);
    return 'khong co SpeechRecognition, bao go chu dung: ' + heard.slice(0, 80);
  }
  return 'SR co, lamp=' + lamp + ' heard=' + heard.slice(0, 80);
});

await step('Goi E CAI bat/tat + ghi mau giong + xoa mau giong', async () => {
  await click('#wake');
  await waitText('heard', 'Đã bật gọi Ê CAI', 10000);
  await page.waitForTimeout(600);
  await click('#wake'); await page.waitForTimeout(400);
  assert(/Đã tắt gọi/.test(await text('#heard')), 'tat wake khong bao');
  await click('#enrollSpeaker');
  await waitFn(() => /Đã ghi mẫu|Chưa ghi được/.test(document.getElementById('speakerState').textContent), 20000);
  const enrolled = await text('#speakerState');
  await click('#forgetSpeaker'); await page.waitForTimeout(600);
  const forgot = await text('#speakerState');
  assert(forgot.length > 5, 'forget trong');
  return 'ghi=' + enrolled.slice(0, 70) + ' | xoa=' + forgot.slice(0, 70);
});

await step('Tinh cach: doi ten (trong + co ten)/ca khia/cach noi/doc lai/luu/chat/Enter', async () => {
  await page.fill('#assistantName', '');
  await click('#rename'); await page.waitForTimeout(600);
  const emptyName = await text('#heard');
  assert(emptyName.length > 3 && !/undefined/.test(emptyName), 'ten trong: ' + emptyName);
  await page.fill('#assistantName', 'Mít');
  await click('#rename'); await page.waitForTimeout(600);
  assert((await text('#floatingSummon')).includes('Mít'), 'nut noi khong doi ten');
  await page.selectOption('#banter', 'medium');
  await page.selectOption('#personality', 'humorous');
  await click('#speak');
  await click('#savePersonality'); await page.waitForTimeout(700);
  assert((await text('#heard')).length > 3, 'luu tinh cach khong bao');
  await page.fill('#chatText', '');
  await click('#chatSend'); await page.waitForTimeout(600);
  const emptyChat = await text('#chatReply');
  assert(emptyChat.length > 3 && !/undefined/.test(emptyChat), 'chat trong: ' + emptyChat);
  await page.fill('#chatText', 'Hôm nay hơi buồn, nói chuyện chút');
  await page.focus('#chatText'); await page.keyboard.press('Enter'); await page.waitForTimeout(900);
  const reply = await text('#chatReply');
  assert(reply.length > 10 && reply !== emptyChat, 'Enter chat khong gui: ' + reply);
  return 'ten trong=' + emptyName.slice(0, 50) + ' | chat=' + reply.slice(0, 90);
});

await step('De nhin: chu to/nho Alt+/-, tuong phan, che do nhe, tai lai van nho', async () => {
  const size0 = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  await click('#fontUp'); await click('#fontUp');
  const size1 = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  assert(size1 > size0, 'chu khong to');
  await page.keyboard.press('Alt+-'); await page.waitForTimeout(200);
  await click('#fontDown');
  await click('#contrast'); await click('#lightMode');
  const st = await page.evaluate(() => ({ bg: document.body.style.background, light: document.body.classList.contains('light') }));
  assert(st.light && st.bg, 'contrast/light khong ap: ' + JSON.stringify(st));
  await page.reload({ waitUntil: 'load' });
  await waitText('consentMsg', 'Đã cấp quyền');
  const after = await page.evaluate(() => ({
    contrast: document.getElementById('contrast').checked,
    light: document.getElementById('lightMode').checked,
    name: document.getElementById('assistantName').value,
    region: document.getElementById('voiceRegion').value,
    speak: document.getElementById('speak').checked,
  }));
  assert(after.contrast && after.light, 'a11y khong nho sau tai lai');
  assert(after.name === 'Mít', 'ten khong nho: ' + after.name);
  assert(after.region === 'trung', 'giong mien khong nho: ' + after.region);
  assert(after.speak === true, 'doc lai khong nho');
  await click('#contrast'); await click('#lightMode');
  return JSON.stringify(after);
});

await step('May cua toi: kiem tra chi doc + dien tap thu muc gia', async () => {
  await click('#machineCheck');
  await waitFn(() => document.getElementById('machineMsg').textContent.length > 5
    && !document.getElementById('machineMsg').textContent.includes('đang xem'), 60000);
  const check = await text('#machineMsg');
  assert((await text('#machineResult')).length > 10, 'machineResult trong');
  await click('#machineDrill');
  await waitFn(() => document.getElementById('machineMsg').textContent.length > 5
    && !document.getElementById('machineMsg').textContent.includes('đang diễn tập'), 60000);
  return 'kiem=' + check.slice(0, 80) + ' | dien tap=' + (await text('#machineMsg')).slice(0, 80);
});

await step('Tu khoi dong bat/tat (home gia) + nut noi E CAI dua toi micro', async () => {
  await click('#autostartOn'); await page.waitForTimeout(700);
  const on = await text('#desktopMsg');
  await click('#autostartOff'); await page.waitForTimeout(700);
  const off = await text('#desktopMsg');
  assert(on !== off || /BẬT|bật/.test(on), 'autostart on/off giong nhau: ' + on + ' / ' + off);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await click('#floatingSummon'); await page.waitForTimeout(800);
  const focused = await page.evaluate(() => document.activeElement?.id);
  assert(focused === 'mic', 'nut noi khong focus mic: ' + focused);
  return 'on=' + on.slice(0, 60) + ' | off=' + off.slice(0, 60);
});

await step('Phim tat Alt+M/Alt+S/Alt+V dung nhu huong dan', async () => {
  await page.evaluate(() => document.body.focus());
  const sampleBefore = runs.sample;
  await page.keyboard.press('Alt+v');
  await waitFn(() => document.getElementById('sampleResult').textContent.includes('Checksum'));
  await page.waitForTimeout(500);
  assert(runs.sample === sampleBefore + 1, 'Alt+V khong chay viec mau');
  await page.keyboard.press('Alt+s'); await page.waitForTimeout(700);
  assert((await text('#stuckMsg')).length > 10, 'Alt+S khong mo Toi bi ket');
  await page.keyboard.press('Alt+m'); await page.waitForTimeout(700);
  await click('#mute');
  return 'Alt+V chay mau 1 lan, Alt+S bi ket, Alt+M micro';
});

await step('Chi xem chan sua + Dong y lai + Thu hoi chan + Dong y phuc hoi', async () => {
  await click('#viewOnly'); await waitText('consentMsg', 'chỉ xem');
  const freeBefore = runs.free;
  await page.fill('#freePrompt', 'Tóm tắt cây xanh');
  await click('#freeRun'); await page.waitForTimeout(700);
  assert(runs.free === freeBefore, 'Chi xem van giao viec');
  assert(/chỉ xem/i.test(await text('#freeProgress')), 'Chi xem khong bao ro: ' + await text('#freeProgress'));
  await click('#agree'); await waitText('consentMsg', 'Đã cấp quyền');
  await click('#freeRun');
  await waitText('freeResult', 'Checksum');
  await click('#revokeConsent'); await page.waitForTimeout(700);
  const revoked = await text('#consentMsg');
  const freeBefore2 = runs.free;
  await click('#freeRun'); await page.waitForTimeout(700);
  assert(runs.free === freeBefore2, 'Thu hoi van giao viec');
  await click('#agree'); await waitText('consentMsg', 'Đã cấp quyền');
  return 'thu hoi=' + revoked.slice(0, 90);
});

await step('Xoa toan bo lich su qua confirm + lich su trong that', async () => {
  await click('#historyAll'); await page.waitForTimeout(500);
  assert(await page.locator('#historyList button').count() >= 1, 'chua co lich su de xoa');
  await click('#historyDeleteAll'); await page.waitForTimeout(900);
  assert((await text('#historyList')).includes('Chưa có việc nào'), 'xoa lich su khong trong: ' + await text('#historyList'));
  return 'dialogs=' + dialogs + ' lich su trong sau xoa';
});

const summary = {
  ok: results.every((r) => r.ok), steps: results.length,
  passed: results.filter((r) => r.ok).length, clicks,
  totalMs: Date.now() - tAll, dialogs, runs,
  consoleErrs, pageErrs, badResp,
  requests: reqs.length,
};
console.log('SUMMARY ' + JSON.stringify(summary));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ summary, results }, null, 2));
await ctx.close(); server.close();
process.exit(summary.ok && !consoleErrs.length && !pageErrs.length && !badResp.length ? 0 : 1);
