#!/usr/bin/env node
// WS856: trinh duyet that bam qua /bat-dau + kich ban beta kin 15 phut
// rut gon tu chay (docs/user/KICH-BAN-BETA-KIN-15-PHUT.md), cham tung
// phut. Chromium profile sach cach ly, monitor cach ly scratch (khong
// dung du lieu that), do thoi gian/so bam/loi console, CSP khong chan
// tinh nang, CSRF trang la + DNS rebinding bi chan trong trinh duyet.
// Dung: node scripts/cai-browser-beta15.mjs [--skip-real-model]
//       [--screenshot-dir DIR] [--json-out FILE]
// Can playwright (optionalDependency) + Chromium he thong hoac ban
// playwright tai san. Viec mau/tu do mac dinh chay model free that
// (khong key, khong paid); --skip-real-model bo qua khi het quota.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer } from '../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const skipReal = args.includes('--skip-real-model');
const shotDir = args.includes('--screenshot-dir') ? args[args.indexOf('--screenshot-dir') + 1] : null;
const jsonOut = args.includes('--json-out') ? args[args.indexOf('--json-out') + 1] : null;

let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  try { ({ chromium } = await import(path.join(ROOT, 'node_modules/playwright/index.mjs'))); }
  catch { console.error('Chua co playwright: cai optionalDependency roi chay lai.'); process.exit(2); }
}

const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cai-beta15-'));
const orgDir = path.join(scratch, 'cai-thu'); fs.mkdirSync(orgDir);
for (const [n, c] of [['ghi-chu.txt', 'xin chao'], ['bao-cao.pdf', '%PDF-gia'],
  ['anh-gia.jpg', 'jpg-gia'], ['bang-tinh.csv', 'a,b\n1,2']]) fs.writeFileSync(path.join(orgDir, n), c);
const server = createMonitorServer(ROOT, {
  historyDir: path.join(scratch, 'history'), resilienceDir: path.join(scratch, 'resilience'),
  personalityDir: path.join(scratch, 'personality'), desktopHome: path.join(scratch, 'home'),
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// Trang la de thu CSRF trong trinh duyet (origin khac site + khac port).
const evil = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><title>evil</title><script>
window.attack=async(t)=>{const out=[];
for(const [u,b] of [[t+'/api/personality',JSON.stringify({action:'rename',name:'HACKED'})],
[t+'/api/history/delete',JSON.stringify({confirmed:true})],
[t+'/api/resilience',JSON.stringify({action:'grant'})],
[t+'/api/free-task',JSON.stringify({prompt:'evil'})]]){
try{const r=await fetch(u,{method:'POST',headers:{'content-type':'text/plain'},body:b});out.push(r.status);}
catch(e){out.push('js-blocked');}}return out.join(' | ');};
<\/script>evil`);
});
await new Promise((r) => evil.listen(0, '127.0.0.1', r));

const exe = process.env.CAI_CHROMIUM || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const ctx = await chromium.launchPersistentContext(path.join(scratch, 'profile'), {
  executablePath: exe, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP evil.test 127.0.0.1'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
const consoleErrs = []; const pageErrs = []; const badResp = []; const failedReq = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrs.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => pageErrs.push(String(e).slice(0, 300)));
page.on('response', (r) => { if (r.status() >= 400) badResp.push(r.status() + ' ' + r.url()); });
page.on('requestfailed', (r) => failedReq.push(r.url() + ' ' + (r.failure()?.errorText || '')));
page.on('dialog', async (d) => { await d.accept(); });

const results = []; let clicks = 0;
async function step(minute, name, fn) {
  const t0 = Date.now(); const c0 = clicks;
  try {
    const note = await fn();
    results.push({ minute, name, ok: true, ms: Date.now() - t0, clicks: clicks - c0, note: String(note ?? '').slice(0, 240) });
  } catch (e) {
    results.push({ minute, name, ok: false, ms: Date.now() - t0, clicks: clicks - c0, note: String(e.message || e).slice(0, 300) });
  }
  const r = results.at(-1);
  console.log(`${r.ok ? 'PASS' : 'FAIL'} [phut ${minute}] ${name} ${r.ms}ms bam=${r.clicks} :: ${r.note}`);
}
const click = async (sel) => { clicks++; await page.click(sel, { timeout: 10000 }); };
const text = async (sel) => (await page.textContent(sel, { timeout: 10000 }))?.trim() ?? '';
const waitFn = (fn, timeout = 30000) => page.waitForFunction(fn, null, { timeout });

await step('1-2', 'Mo /bat-dau lan dau', async () => {
  const r = await page.goto(base + '/bat-dau', { waitUntil: 'load', timeout: 30000 });
  const h1 = await text('h1');
  if (!h1.includes('Bắt đầu')) throw new Error('h1=' + h1);
  if (!(r.headers()['content-security-policy'] || '').includes("default-src 'self'")) throw new Error('thieu CSP');
  return `status=${r.status()} title=${await page.title()}`;
});
if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: path.join(shotDir, 'bat-dau.png') }); }
await step('2-3', 'Cap quyen mot lan luu ben + tai lai trang van nho', async () => {
  await waitFn(() => /Chưa cấp quyền|Đã cấp|chỉ xem/.test(document.getElementById('consentMsg').textContent));
  await click('#agree');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền một lần'));
  await page.reload({ waitUntil: 'load' });
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền một lần'));
  const agree = await text('#agree');
  if (!agree.includes('Đã đồng ý')) throw new Error('agree=' + agree);
  return 'consentMsg=' + (await text('#consentMsg')).slice(0, 90);
});
await step('2-3', 'Chi xem khong sua + cap lai + thu hoi', async () => {
  await click('#viewOnly');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('chỉ xem'));
  await click('#agree');
  await waitFn(() => document.getElementById('consentMsg').textContent.includes('Đã cấp quyền'));
  await click('#resilienceCheck');
  await waitFn(() => document.getElementById('resilienceMsg').textContent.includes('đã cấp một lần'));
  return (await text('#resilienceMsg')).slice(-90);
});
await step('3-5', 'Viec mau an toan tron vong co bang chung', async () => {
  await click('.task');
  await waitFn(() => /Bước/.test(document.getElementById('drillProgress').textContent));
  for (let i = 0; i < 8; i++) {
    if ((await text('#drillResult')).includes('Checksum')) break;
    await click('#drillNext'); await page.waitForTimeout(250);
  }
  const res = await text('#drillResult');
  if (!res.includes('Bằng chứng') || !res.includes('Checksum')) throw new Error('res=' + res.slice(0, 120));
  return (await text('#drillProgress')).slice(0, 90);
});
await step('5-7', 'Dien tap het quota roi lam tiep dung cho', async () => {
  await click('.task'); await page.waitForTimeout(300);
  await click('#drillQuota');
  await waitFn(() => /hết quota|tạm dừng/i.test(document.getElementById('drillProgress').textContent));
  const q = await text('#drillProgress');
  await click('#drillResume'); await page.waitForTimeout(400);
  const after = await text('#drillProgress');
  if (!/làm tiếp|hồi phục/i.test(after)) throw new Error('resume=' + after);
  return 'quota=' + q.slice(0, 70) + ' || resume=' + after.slice(0, 70);
});
if (!skipReal) {
  await step('3-5', 'Viec mau that model free mac dinh', async () => {
    await click('#sampleRun');
    await waitFn(() => !document.getElementById('sampleProgress').textContent.startsWith('CAI đang giao'), 180000);
    const prog = await text('#sampleProgress'); const res = await text('#sampleResult');
    if (!res.includes('Checksum')) throw new Error('prog=' + prog.slice(0, 160));
    return prog.slice(0, 110) + ' resultChars=' + res.length;
  });
  await step('7-9', 'Giao viec tu do that + luu lich su', async () => {
    await page.fill('#freePrompt', 'Tóm tắt thành 3 gạch đầu dòng: Cây xanh giúp làm mát phố, lọc bụi và cho bóng râm. Trồng cây đúng chỗ còn giúp giữ nước mưa và làm nơi ở cho chim.');
    await click('#freeRun');
    await waitFn(() => !document.getElementById('freeProgress').textContent.startsWith('CAI đã nhận'), 180000);
    const prog = await text('#freeProgress'); const res = await text('#freeResult');
    if (!res.includes('Checksum')) throw new Error('prog=' + prog.slice(0, 160));
    return prog.slice(0, 110) + ' resultChars=' + res.length;
  });
  await step('9-10', 'Tim lich su khong dau + mo lai ket qua', async () => {
    await page.fill('#historySearch', 'cay xanh'); await click('#historyFind');
    await waitFn(() => document.querySelectorAll('#historyList button').length > 0);
    clicks++; await page.locator('#historyList button').first().click();
    await waitFn(() => document.getElementById('historyDetail').textContent.length > 50);
    return 'detailChars=' + (await text('#historyDetail')).length;
  });
}
await step('10-11', 'KB het quota + cau ngoai pham vi bao ro', async () => {
  await page.fill('#kbSearch', 'het quota'); await click('#kbFind');
  await waitFn(() => document.getElementById('kbResults').children.length > 0);
  const m1 = await text('#kbMsg');
  await page.fill('#kbSearch', 'nau com ngon'); await click('#kbFind');
  await waitFn(() => document.getElementById('kbMsg').textContent.includes('Chưa tìm thấy'));
  return m1.slice(0, 70) + ' || ' + (await text('#kbMsg')).slice(0, 90);
});
await step('11-12', 'Sap xep file xem truoc/xac nhan/hoan tac nguyen trang', async () => {
  await page.fill('#organizeDir', orgDir); await click('#organizePreview');
  await waitFn(() => document.getElementById('organizePlan').textContent.length > 0);
  if (!(await page.isEnabled('#organizeExecute'))) throw new Error('execute disabled: ' + await text('#organizeMsg'));
  await click('#organizeExecute');
  await waitFn(() => document.getElementById('organizeMsg').textContent.includes('Đã sắp xếp xong'));
  await click('#organizeUndo');
  await waitFn(() => document.getElementById('organizeMsg').textContent.includes('Đã hoàn tác xong'));
  const restored = ['anh-gia.jpg', 'bang-tinh.csv', 'bao-cao.pdf', 'ghi-chu.txt']
    .every((f) => fs.existsSync(path.join(orgDir, f)));
  if (!restored) throw new Error('khong nguyen trang: ' + fs.readdirSync(orgDir).join(','));
  return (await text('#organizeMsg')).slice(0, 110);
});
await step('12-13', 'Toi bi ket co goi bao loi da che', async () => {
  await click('#stuck');
  await waitFn(() => document.getElementById('stuckMsg').textContent.includes('gói báo lỗi'));
  return (await text('#stuckMsg')).slice(0, 110);
});
await step('13-14', 'Chu to + tuong phan + che do nhe', async () => {
  await click('#fontUp'); await click('#contrast'); await click('#lightMode');
  const fs2 = await page.evaluate(() => document.body.style.fontSize);
  const bg = await page.evaluate(() => document.body.style.background);
  await click('#contrast'); await click('#lightMode');
  if (!fs2 || !bg) throw new Error(`fontSize=${fs2} bg=${bg}`);
  return `fontSize=${fs2} bg=${bg}`;
});
await step('13-14', 'Giong chu: nghe thu co phan hoi + mic bam-moi-nghe', async () => {
  await click('#voicePreview');
  await waitFn(() => document.getElementById('heard').textContent.length > 0, 15000);
  const heard1 = await text('#heard'); const native = await text('#voiceNative');
  await click('#mic'); await page.waitForTimeout(900);
  const heard2 = await text('#heard'); const lamp = await text('#lamp');
  await click('#mute');
  return `native=${native.slice(0, 60)} preview=${heard1.slice(0, 60)} mic=${heard2.slice(0, 60)} lamp=${lamp}`;
});
await step('13-14', 'Doi ten + tinh cach + chat chu', async () => {
  await page.fill('#assistantName', 'Be Cai'); await click('#rename');
  await waitFn(() => document.getElementById('floatingSummon').textContent.includes('Be Cai'));
  const heard = await text('#heard');
  await page.selectOption('#personality', 'humorous'); await page.selectOption('#banter', 'medium');
  await click('#savePersonality');
  await waitFn(() => document.getElementById('heard').textContent.includes('Đã lưu cách nói chuyện'));
  await page.fill('#chatText', 'Hôm nay hơi buồn, nói chuyện chút'); await click('#chatSend');
  await waitFn(() => !document.getElementById('chatReply').textContent.startsWith('Trợ lý nghe đây'));
  return `rename=${heard.slice(0, 70)} chat=${(await text('#chatReply')).slice(0, 90)}`;
});
await step('13-14', 'Wake mac dinh tat bat/tat + xoa mau giong', async () => {
  await click('#wake');
  await waitFn(() => document.getElementById('heard').textContent.includes('Đã bật gọi'));
  await click('#wake'); await click('#forgetSpeaker');
  await waitFn(() => document.getElementById('speakerState').textContent.includes('Đã xóa mẫu giọng'));
  return await text('#speakerState');
});
await step('extra', 'May cua toi + dien tap + tu khoi dong scratch', async () => {
  await click('#machineCheck');
  await waitFn(() => !document.getElementById('machineMsg').textContent.startsWith('CAI đang xem'), 60000);
  const mm = await text('#machineMsg');
  await click('#machineDrill');
  await waitFn(() => !document.getElementById('machineMsg').textContent.startsWith('CAI đang diễn tập'), 60000);
  await click('#autostartOn');
  await waitFn(() => document.getElementById('desktopMsg').textContent.includes('Đã bật tự khởi động'));
  await click('#autostartOff');
  await waitFn(() => document.getElementById('desktopMsg').textContent.includes('Đã tắt'));
  return `machine=${mm.slice(0, 70)} autostart=${(await text('#desktopMsg')).slice(0, 60)}`;
});
await step('sec', 'CSP chan script/img ngoai, tinh nang chinh khong bi chan', async () => {
  const before = consoleErrs.length;
  await page.evaluate(() => {
    const s = document.createElement('script'); s.src = 'https://example.com/evil.js'; document.body.appendChild(s);
    const i = document.createElement('img'); i.src = 'https://example.com/x.png'; document.body.appendChild(i);
  });
  await page.waitForTimeout(1200);
  const cspErrs = consoleErrs.slice(before).filter((e) => /Content Security Policy|Refused/i.test(e));
  if (cspErrs.length < 2) throw new Error('cspViolations=' + cspErrs.length);
  const legitCsp = consoleErrs.slice(0, before).filter((e) => /Content Security Policy/i.test(e));
  if (legitCsp.length) throw new Error('CSP chan tinh nang that: ' + legitCsp[0]);
  return 'cspViolationsChuY=' + cspErrs.length + ' cspChanTinhNang=0';
});
await step('sec', 'CSRF trang la trong trinh duyet bi chan, khong doi du lieu', async () => {
  // Thu hoi truoc de grant cua trang la neu lot se lo ngay (false -> true).
  await page.evaluate(async () => { await fetch('/api/resilience', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'revoke' }) }); });
  for (const origin of [`http://localhost:${evil.address().port}`, `http://127.0.0.1:${evil.address().port}`]) {
    const p2 = await ctx.newPage();
    await p2.goto(origin + '/', { waitUntil: 'load' });
    const out = await p2.evaluate((t) => window.attack(t), base);
    if (!out.split(' | ').every((x) => x === 'js-blocked')) throw new Error(origin + ' attack=' + out);
    await p2.close();
  }
  const name = await page.evaluate(async () => (await (await fetch('/api/personality')).json()).settings.name);
  const perm = await page.evaluate(async () => (await (await fetch('/api/resilience')).json()).permission);
  if (name === 'HACKED') throw new Error('ten bi doi boi trang la');
  if (perm.granted !== false) throw new Error('grant cua trang la da lot');
  return `nameAfter=${name} granted=${perm.granted} (trang la khong cap duoc quyen/doi ten/xoa lich su)`;
});
await step('sec', 'DNS rebinding Host la bi 403 trong trinh duyet', async () => {
  const p3 = await ctx.newPage();
  const rr = await p3.goto(`http://evil.test:${server.address().port}/bat-dau`, { waitUntil: 'load' }).catch(() => null);
  const status = rr ? rr.status() : 0;
  const body = (await p3.textContent('body').catch(() => '')) || '';
  await p3.close();
  if (status !== 403 || !body.includes('HOST_NOT_LOOPBACK')) throw new Error(`status=${status} body=${body.slice(0, 120)}`);
  return 'status=403 HOST_NOT_LOOPBACK';
});
if (!skipReal) {
  await step('extra', 'Xoa lich su scratch qua confirm', async () => {
    await click('#historyDeleteAll');
    await waitFn(() => document.getElementById('historyDetail').textContent.includes('Đã xóa toàn bộ lịch sử'));
    return await text('#historyDetail');
  });
}
if (shotDir) await page.screenshot({ path: path.join(shotDir, 'ket-thuc.png') });

const legitConsole = consoleErrs.filter((e) => !/example\.com/.test(e));
const legitFailed = failedReq.filter((e) => !/example\.com/.test(e));
const summary = {
  base, scratch, skipReal, clicks,
  pass: results.filter((r) => r.ok).length, total: results.length,
  consoleErrorsLegit: legitConsole, pageErrors: pageErrs,
  badResponses: badResp, failedRequestsLegit: legitFailed, results,
};
console.log('TONG', summary.pass + '/' + summary.total, 'bam=' + clicks,
  'consoleLoiThat=' + legitConsole.length, 'pageError=' + pageErrs.length,
  'badResp=' + badResp.length, 'failedThat=' + legitFailed.length);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
await ctx.close(); server.close(); evil.close();
process.exit(summary.pass === summary.total && !legitConsole.length && !pageErrs.length ? 0 : 1);
