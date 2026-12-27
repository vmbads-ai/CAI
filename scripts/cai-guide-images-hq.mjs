#!/usr/bin/env node
// WS913: chup lai anh huong dan tu giao dien that o deviceScaleFactor=2
// (net gap doi tren man hinh Retina/zoom 200%), monitor cach ly scratch,
// khong du lieu rieng tu/secret, khong model/paid. Anh trang thai dac biet
// (loi/quota/beta) giu nguyen vi can dung trang thai do moi chup trung thuc.
// Dung: node scripts/cai-guide-images-hq.mjs [--out DIR]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMonitorServer } from '../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outDir = args.includes('--out') ? args[args.indexOf('--out') + 1]
  : path.join(ROOT, 'docs/user/images');
fs.mkdirSync(outDir, { recursive: true });

let chromium;
try { ({ chromium } = await import('playwright')); }
catch {
  try { ({ chromium } = await import(path.join(ROOT, 'node_modules/playwright/index.mjs'))); }
  catch { console.error('Chua co playwright'); process.exit(2); }
}

const scratch = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'cai-guide-hq-'));
const server = createMonitorServer(ROOT, {
  historyDir: path.join(scratch, 'history'), resilienceDir: path.join(scratch, 'resilience'),
  personalityDir: path.join(scratch, 'personality'), desktopHome: path.join(scratch, 'home'),
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const exe = process.env.CAI_CHROMIUM || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const ctx = await chromium.launchPersistentContext(path.join(scratch, 'profile'), {
  executablePath: exe, headless: true,
  viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = ctx.pages()[0] ?? await ctx.newPage();
await page.goto(base + '/bat-dau', { waitUntil: 'load', timeout: 30000 });
await page.waitForTimeout(800);

// Anh muc chinh: chup dung the section that, net 2x.
const shots = [
  ['01-bat-dau-linux.png', '#bat-dau'],
  ['02-giao-viec-linux.png', '#giao-viec'],
  ['03-lich-su-linux.png', '#lich-su'],
  ['04-viec-do-quyen-linux.png', '#viec-do'],
  ['05-sap-xep-web-linux.png', '#sap-xep'],
  ['06-toi-bi-ket-linux.png', '#bi-ket'],
  ['07-tro-giup-kb-linux.png', '#tro-giup'],
  ['17-giao-viec-tu-do-linux.png', '#giao-viec'],
  ['18-giong-noi-linux.png', '#noi'],
  ['20-may-cua-toi-linux.png', '#may-cua-toi'],
  ['22-sap-xep-file-web-linux.png', '#sap-xep'],
  ['23-tinh-cach-doi-ten-linux.png', '#noi'],
];
const done = [];
for (const [file, sel] of shots) {
  const el = await page.$(sel);
  if (!el) { console.log('SKIP thieu muc', sel, file); continue; }
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const p = path.join(outDir, file);
  await el.screenshot({ path: p });
  done.push(`${file} ${fs.statSync(p).size}B`);
  console.log('SHOT', done.at(-1));
}
// Anh toan trang bat dau 2x.
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(200);
const full = path.join(outDir, 'bat-dau-linux.png');
await page.screenshot({ path: full, fullPage: false });
console.log('SHOT bat-dau-linux.png', fs.statSync(full).size + 'B');
console.log(JSON.stringify({ ok: done.length >= 10, shots: done.length + 1, outDir }));
await ctx.close();
server.close();
fs.rmSync(scratch, { recursive: true, force: true });
