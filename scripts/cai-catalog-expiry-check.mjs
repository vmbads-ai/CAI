#!/usr/bin/env node
// WS1074: kiem han catalog ky (han hien tai 2027-02-10). Chi doc,
// khong ky lai: khoa rieng nam ngoai repo tren may quan tri. Qua
// han: client giu ban tot cuoi, khong tu bat muc moi; script nay de
// lich nhac ky lai truoc han (npm run cai:catalog-check).
// Ma thoat: 0 con han, 1 sap het han (<=14 ngay mac dinh),
// 2 khong doc duoc catalog/tham so sai, 3 da qua han (fail-closed).
// --file=<path> doc catalog tu file (kiem thu ngoai tuyen),
// --now=<ISO> ghim thoi diem kiem (kiem thu bien).
import fs from 'node:fs';

const args = process.argv.slice(2);
let file = null;
let nowMs = Date.now();
for (const arg of args) {
  if (arg.startsWith('--file=')) file = arg.slice(7);
  else if (arg.startsWith('--now=')) {
    nowMs = Date.parse(arg.slice(6));
    if (!Number.isFinite(nowMs)) {
      console.error('CATALOG_INVALID --now khong phai ngay hop le');
      process.exit(2);
    }
  } else {
    console.error(`CATALOG_INVALID tham so la: ${arg}`);
    process.exit(2);
  }
}
const warnDays = Number(process.env.CAI_CATALOG_WARN_DAYS ?? 14);
if (!Number.isFinite(warnDays) || warnDays < 0) {
  console.error('CATALOG_INVALID CAI_CATALOG_WARN_DAYS phai la so >= 0');
  process.exit(2);
}

let catalog;
try {
  if (file) {
    catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  } else {
    const url = process.env.CAI_CATALOG_URL
      || 'https://raw.githubusercontent.com/vmbads-ai/cai-catalog/main/catalog.json';
    const res = await fetch(url);
    if (!res.ok) {
      console.error(`CATALOG_FETCH_FAIL ${res.status}`);
      process.exit(2);
    }
    catalog = await res.json();
  }
} catch (err) {
  console.error(`CATALOG_FETCH_FAIL ${err?.message || err}`);
  process.exit(2);
}

const expiresMs = Date.parse(catalog?.expires_at);
if (!Number.isFinite(expiresMs)) {
  console.error('CATALOG_INVALID thieu/hong expires_at');
  process.exit(2);
}
const daysLeft = Math.floor((expiresMs - nowMs) / 86400000);
console.log(JSON.stringify({
  version: catalog.version ?? null,
  expires_at: catalog.expires_at,
  days_left: daysLeft,
}));
if (daysLeft < 0) {
  console.error(`CATALOG_EXPIRED da qua han ${-daysLeft} ngay, can ky lai catalog`);
  process.exit(3);
}
if (daysLeft <= warnDays) {
  console.error(`CAN KY LAI CATALOG: con ${daysLeft} ngay`);
  process.exit(1);
}
console.log(`CATALOG_OK con ${daysLeft} ngay`);
