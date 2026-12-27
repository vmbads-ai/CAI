#!/usr/bin/env node
// Kiem han catalog ky (han hien tai 2027-02-10, WS1021 ky lai 45 ngay). Chi doc, khong ky lai:
// khoa rieng nam ngoai repo tren may quan tri. Qua han: client giu ban
// tot cuoi, khong tu bat muc moi; script nay de lich nhac ky lai truoc han.
const url = process.env.CAI_CATALOG_URL
  || 'https://raw.githubusercontent.com/vmbads-ai/cai-catalog/main/catalog.json';
const warnDays = Number(process.env.CAI_CATALOG_WARN_DAYS || 14);
const res = await fetch(url);
if (!res.ok) { console.error(`catalog fetch ${res.status}`); process.exit(2); }
const catalog = await res.json();
const expiresMs = Date.parse(catalog.expires_at);
const daysLeft = Math.floor((expiresMs - Date.now()) / 86400000);
console.log(JSON.stringify({ version: catalog.version, expires_at: catalog.expires_at, days_left: daysLeft }));
if (!Number.isFinite(expiresMs) || daysLeft < 0) process.exit(3);
if (daysLeft <= warnDays) { console.error(`CAN KY LAI CATALOG: con ${daysLeft} ngay`); process.exit(1); }
