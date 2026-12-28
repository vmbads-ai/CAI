#!/usr/bin/env node
// WS1061 CLI: tu dang nhap/xac nhan khi chu may vang mat.
// Lenh (khong lenh nao in mat khau/khoa vi/ma xac minh):
//   status                      trang thai kho khoa + danh sach ky vi + so gan day
//   ledger [n]                  xem so dang nhap/ky gan day
//   allow-wallet <trang>        cho phep ky dang nhap vi cho trang (chu may quyet)
//   deny-wallet <trang>         go trang khoi danh sach ky vi
//   create-password <trang>     tao mat khau manh rieng va luu kho khoa
//   plan <url>                  doc tin hieu trang JSON tu stdin, in ke hoach
//   sign-siwe <url>             doc thong diep SIWE tu stdin, ky neu dat kiem
//   extract-code <trang>        doc thu JSON tu stdin, in trang thai boc ma
//                               (ma chi tra cho tien trinh goi qua stdout noi bo
//                               khi co --for-adapter; mac dinh chi bao co/khong)
import fs from 'node:fs';
import {
  planAutoLogin, createSitePassword, readLoginLedger, readWalletAllowlist,
  setWalletAllowlist, signWalletLoginAbsent, extractEmailCode, siteIdFromUrl,
  lookupLoginSecret,
} from '../../m0.5/project-control/product-auto-login.mjs';
import { keyStoreStatus } from '../../m0.5/project-control/product-key-store.mjs';

const [command, arg] = process.argv.slice(2);
const print = (obj) => process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`);
const readStdin = () => fs.readFileSync(0, 'utf8');

if (command === 'status') {
  const allow = readWalletAllowlist({});
  print({
    keyStore: keyStoreStatus({}),
    walletAllowlist: allow,
    recentLedger: readLoginLedger({ limit: 10 }),
  });
} else if (command === 'ledger') {
  print(readLoginLedger({ limit: Math.min(200, Number(arg) || 50) }));
} else if (command === 'allow-wallet' || command === 'deny-wallet') {
  const site = siteIdFromUrl(arg?.includes('://') ? arg : `https://${arg}`);
  if (!site) { print({ ok: false, reason: 'invalid-site' }); process.exit(1); }
  const current = readWalletAllowlist({});
  const sites = command === 'allow-wallet'
    ? [...new Set([...current.walletSites, site])]
    : current.walletSites.filter((s) => s !== site);
  print({ ok: true, ...setWalletAllowlist({ walletSites: sites }) });
} else if (command === 'create-password') {
  const site = siteIdFromUrl(arg?.includes('://') ? arg : `https://${arg}`);
  if (!site) { print({ ok: false, reason: 'invalid-site' }); process.exit(1); }
  print({ site, ...createSitePassword({ site }) });
} else if (command === 'plan') {
  const input = JSON.parse(readStdin() || '{}');
  const allow = readWalletAllowlist({});
  const site = siteIdFromUrl(arg);
  print(planAutoLogin({
    pageUrl: arg,
    signals: input.signals ?? {},
    available: input.available ?? [],
    googleSignedIn: input.googleSignedIn === true,
    emailReaderReady: input.emailReaderReady === true,
    hasSavedPassword: site ? lookupLoginSecret({ site, kind: 'password' }).ok : false,
    allowedWalletSites: allow.walletSites,
    hasWalletKey: site ? lookupLoginSecret({ site, kind: 'wallet-key', osOnly: true }).ok : false,
  }));
} else if (command === 'sign-siwe') {
  const allow = readWalletAllowlist({});
  const result = signWalletLoginAbsent({
    message: readStdin(), pageUrl: arg,
    allowedSites: allow.walletSites, allowedChainIds: allow.chainIds,
  });
  print(result);
  if (!result.ok) process.exit(1);
} else if (command === 'extract-code') {
  const mail = JSON.parse(readStdin() || '{}');
  const result = extractEmailCode({ ...mail, site: arg });
  if (process.argv.includes('--for-adapter')) print(result);
  else print({ ok: result.ok, reason: result.reason, codeLength: result.code?.length ?? 0 });
  if (!result.ok) process.exit(1);
} else {
  process.stderr.write('Dung: cai-auto-login.mjs status|ledger|allow-wallet <trang>|deny-wallet <trang>|create-password <trang>|plan <url>|sign-siwe <url>|extract-code <trang>\n');
  process.exit(64);
}
