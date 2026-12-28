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
//   mailbox-status              trang thai hop thu rieng dang ky (khong mat khau)
//   mailbox-configure <host> <user> [port]
//                               luu cau hinh hop thu rieng; mat khau doc tu
//                               stdin, chi vao kho khoa he dieu hanh
//   mailbox-ledger [n]          so lay ma/link (chi ma bam, khong noi dung thu)
//   mailbox-fetch <trang>       lay ma/link tu hop thu rieng (mac dinh chi
//                               bao co/khong; --for-adapter moi tra ma/link)
//   login <url> [--account <email>] [--headless]
//                               WS1065: King giao viec dang nhap, CAI tu
//                               dien tu kho khoa he dieu hanh trong trinh
//                               duyet rieng; chi in ket qua, khong mat khau.
//                               Exit 0 da dang nhap, 2 cho chu may, 1 loi.
//   browser-status              trang thai trinh duyet CAI/kho khoa (khong bi mat)
//   browser-open [url]          mo trinh duyet CAI de chu may dang nhap Google 1 lan
//   set-default-account <email> email dang ky mac dinh (khong phai mat khau)
//   google-ready on|off         chu may da dang nhap Google trong trinh duyet CAI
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
import {
  saveMailboxConfig, storeMailboxPassword, mailboxStatus,
  fetchSignupCode, readSignupMailLedger,
} from '../../m0.5/project-control/product-signup-mailbox.mjs';
import {
  runBrowserLogin, browserLoginStatus, openCaiBrowser, saveLoginSettings,
} from '../../m0.5/project-control/product-browser-login.mjs';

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
} else if (command === 'mailbox-status') {
  print({ ...mailboxStatus({}), recentLedger: readSignupMailLedger({ limit: 10 }) });
} else if (command === 'mailbox-configure') {
  const [, host, user, port] = process.argv.slice(2);
  const saved = saveMailboxConfig({ config: { host, user, port: port ? Number(port) : undefined } });
  if (!saved.ok) { print(saved); process.exit(1); }
  const password = readStdin().replace(/\r?\n$/, '');
  const stored = password ? storeMailboxPassword({ password }) : { ok: false, reason: 'no-password-given' };
  print({ configSaved: true, passwordStored: stored.ok, backend: stored.backend ?? null, reason: stored.reason ?? null, status: mailboxStatus({}) });
  if (!stored.ok) process.exit(1);
} else if (command === 'mailbox-ledger') {
  print(readSignupMailLedger({ limit: Math.min(200, Number(arg) || 50) }));
} else if (command === 'mailbox-fetch') {
  const site = siteIdFromUrl(arg?.includes('://') ? arg : `https://${arg}`);
  if (!site) { print({ ok: false, reason: 'invalid-site' }); process.exit(1); }
  const result = await fetchSignupCode({ site });
  if (process.argv.includes('--for-adapter')) print(result);
  else print({ ok: result.ok, kind: result.kind, reason: result.reason });
  if (!result.ok) process.exit(1);
} else if (command === 'login') {
  const args = process.argv.slice(3);
  const accountIdx = args.indexOf('--account');
  const result = await runBrowserLogin({
    url: arg,
    account: accountIdx >= 0 ? args[accountIdx + 1] : undefined,
    headless: args.includes('--headless') ? true : null,
  });
  print(result);
  process.exit(result.ok ? 0 : result.status === 'waiting-owner' ? 2 : 1);
} else if (command === 'browser-status') {
  print({
    browserLogin: browserLoginStatus({}),
    keyStore: keyStoreStatus({}),
    walletAllowlist: readWalletAllowlist({}),
    recentLedger: readLoginLedger({ limit: 10 }),
  });
} else if (command === 'browser-open') {
  const result = openCaiBrowser({ url: arg ?? undefined });
  print(result);
  if (!result.ok) process.exit(1);
} else if (command === 'set-default-account') {
  const result = saveLoginSettings({ patch: { defaultAccount: arg ?? null } });
  print(result.ok ? { ok: true, browserLogin: browserLoginStatus({}) } : result);
  if (!result.ok) process.exit(1);
} else if (command === 'google-ready') {
  if (!['on', 'off'].includes(arg)) { print({ ok: false, reason: 'invalid' }); process.exit(64); }
  const result = saveLoginSettings({ patch: { googleReady: arg === 'on' } });
  print(result.ok ? { ok: true, browserLogin: browserLoginStatus({}) } : result);
  if (!result.ok) process.exit(1);
} else {
  process.stderr.write('Dung: cai-auto-login.mjs status|ledger|allow-wallet <trang>|deny-wallet <trang>|create-password <trang>|plan <url>|sign-siwe <url>|extract-code <trang>|mailbox-status|mailbox-configure <host> <user> [port]|mailbox-ledger|mailbox-fetch <trang>|login <url> [--account <email>] [--headless]|browser-status|browser-open [url]|set-default-account <email>|google-ready on|off\n');
  process.exit(64);
}
