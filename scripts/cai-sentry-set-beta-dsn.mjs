#!/usr/bin/env node
// Gan DSN Sentry mac dinh cho ban beta CAI (Ethan dan MOT lan).
// DSN la khoa gui loi cong khai cua project Sentry, khong phai khoa bi mat:
// nam trong ban beta de moi nguoi dung chi can tick dong y gui loi da loc.
// Dung: node scripts/cai-sentry-set-beta-dsn.mjs   (roi dan DSN, Enter)
//    hoac CAI_SENTRY_DSN=<dsn> node scripts/cai-sentry-set-beta-dsn.mjs
// Khong in DSN ra man hinh/log. Sau khi gan: commit + dong bo public + dong
// goi beta; nguoi dung khong phai dan ma nua.
import fs from 'node:fs';
import readline from 'node:readline';
import { parseDsn } from '../m0.5/project-control/product-sentry.mjs';

const file = new URL('../m0.5/project-control/sentry-default.json', import.meta.url);
async function readDsn() {
  if (process.env.CAI_SENTRY_DSN?.trim()) return process.env.CAI_SENTRY_DSN.trim();
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise((resolve) => rl.question('Dan DSN Sentry cua project cai-beta roi Enter: ', resolve));
  rl.close();
  return String(answer ?? '').trim();
}
const dsn = await readDsn();
try { parseDsn(dsn); } catch { console.error('DSN khong hop le (chi nhan https://...@....sentry.io/<so>). Chua ghi gi.'); process.exit(1); }
const note = 'DSN Sentry mac dinh cua ban beta CAI (khoa gui loi cong khai, khong phai khoa bi mat). Moi nguoi dung beta chi can tick dong y gui loi da loc, khong phai dan ma.';
fs.writeFileSync(file, JSON.stringify({ dsn, _note: note }, null, 2) + '\n');
console.log('Da gan DSN mac dinh cho ban beta. Buoc tiep: commit, dong bo public, dong goi beta. Nguoi dung chi tick dong y trong Nang cao > Tu bao loi.');
