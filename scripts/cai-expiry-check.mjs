#!/usr/bin/env node
// WS1076: mot lenh canh han duy nhat cho lich tu van hanh theo gio:
// PSL (WS1073, khong mang) + catalog ky (WS1074, chi doc). Truoc day
// phai nho chay hai lenh rieng, de sot mot trong hai. Script nay chi
// goi lai hai script con, khong tu xet han, khong ghi file, khong ky
// lai gi. Ma thoat gop fail-closed, xau nhat thang:
//   3 catalog da qua han (can ky lai ngay)
//   2 bat ky phan nao hong/khong doc duoc/tham so sai
//   1 sap het han: catalog con <=14 ngay hoac PSL qua han 90 ngay
//   0 ca hai con han (EXPIRY_OK)
// Tham so kiem thu ngoai tuyen: --now=YYYY-MM-DD (ghim ngay cho ca
// hai), --catalog-file=<file>, --psl-data=<file>. Tham so la bi tu
// choi (ma 2) thay vi am tham bo qua.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

let nowDay = null;
let catalogFile = null;
let pslData = null;
for (const arg of process.argv.slice(2)) {
  if (arg.startsWith('--now=')) {
    nowDay = arg.slice(6);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nowDay)
      || Number.isNaN(Date.parse(`${nowDay}T00:00:00Z`))) {
      console.error('EXPIRY_INVALID --now phai la YYYY-MM-DD');
      process.exit(2);
    }
  } else if (arg.startsWith('--catalog-file=')) {
    catalogFile = arg.slice(15);
    if (!catalogFile) {
      console.error('EXPIRY_INVALID --catalog-file trong');
      process.exit(2);
    }
  } else if (arg.startsWith('--psl-data=')) {
    pslData = arg.slice(11);
    if (!pslData) {
      console.error('EXPIRY_INVALID --psl-data trong');
      process.exit(2);
    }
  } else {
    console.error(`EXPIRY_INVALID tham so la: ${arg}`);
    process.exit(2);
  }
}

function runChild(script, args) {
  const r = spawnSync(process.execPath, [path.join(here, script), ...args], {
    encoding: 'utf8',
    timeout: 60000,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  // Loi khoi dong/timeout: coi la hong (2), khong coi la con han.
  if (r.error || typeof r.status !== 'number') return 2;
  return r.status;
}

const pslArgs = ['--check'];
if (nowDay) pslArgs.push(`--now=${nowDay}`);
if (pslData) pslArgs.push(`--data=${pslData}`);
const pslCode = runChild('cai-update-public-suffix.mjs', pslArgs);

const catalogArgs = [];
if (catalogFile) catalogArgs.push(`--file=${catalogFile}`);
if (nowDay) catalogArgs.push(`--now=${nowDay}T00:00:00Z`);
const catalogCode = runChild('cai-catalog-expiry-check.mjs', catalogArgs);

let code;
if (catalogCode === 3) code = 3;
else if (pslCode === 2 || catalogCode === 2
  || pslCode < 0 || pslCode > 2 || catalogCode < 0 || catalogCode > 3) code = 2;
else if (pslCode === 1 || catalogCode === 1) code = 1;
else code = 0;

const label = ['EXPIRY_OK', 'EXPIRY_WARN', 'EXPIRY_INVALID', 'EXPIRY_EXPIRED'][code];
console.log(`${label} psl=${pslCode} catalog=${catalogCode}`);
process.exit(code);
