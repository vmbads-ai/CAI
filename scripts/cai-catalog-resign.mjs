#!/usr/bin/env node
// WS967: ky lai catalog dich vu (Ed25519) truoc han 14 ngay.
// Khoa rieng NGOAI repo (~/.config/cai-catalog/, quyen 600), khong
// in gia tri. Fail-closed: ban hien tai phai qua verify chu ky ghim
// truoc khi ky lai; ban moi phai qua verifyServiceCatalog truoc khi
// ghi; ghi nguyen tu tmp->rename, loi thi giu ban tot cuoi nguyen ven.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, createPrivateKey, sign as edSign } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  canonicalCatalogPayload, verifyServiceCatalog,
  SERVICE_CATALOG_KEY_ID, SERVICE_CATALOG_PUBLIC_KEY_PEM, SERVICE_CATALOG_URL,
} from '../m0.5/project-control/product-service-catalog.mjs';

export function resignCatalog(catalog, {
  privateKeyPem, publicKeyPem = SERVICE_CATALOG_PUBLIC_KEY_PEM,
  keyId = SERVICE_CATALOG_KEY_ID, nowMs = Date.now(), days = 14,
} = {}) {
  // Ban cu phai that (chu ky ghim) ke ca khi da qua han: verify voi
  // nowMs = generated_at de chi kiem chu ky/schema, khong kiem han.
  const genMs = Date.parse(catalog?.generated_at);
  const before = verifyServiceCatalog(catalog, {
    nowMs: Number.isFinite(genMs) ? genMs : nowMs,
    highestSeenVersion: 0, publicKeyPem, keyId,
  });
  if (!before.ok) throw new Error(`CATALOG_CURRENT_INVALID:${before.reason}`);
  const next = {
    ...catalog,
    version: Math.max(Math.floor(nowMs / 1000), catalog.version + 1),
    generated_at: new Date(nowMs).toISOString(),
    expires_at: new Date(nowMs + days * 86400000).toISOString(),
  };
  delete next.sha256; delete next.signature;
  next.signature_alg = 'ed25519';
  next.key_id = keyId;
  const payload = canonicalCatalogPayload(next);
  next.sha256 = createHash('sha256').update(payload).digest('hex');
  next.signature = edSign(null, Buffer.from(payload),
    createPrivateKey(privateKeyPem)).toString('base64');
  const after = verifyServiceCatalog(next, {
    nowMs, highestSeenVersion: catalog.version, publicKeyPem, keyId,
  });
  if (!after.ok) throw new Error(`CATALOG_RESIGNED_INVALID:${after.reason}`);
  return next;
}

async function main(argv) {
  const arg = (name, dflt) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : dflt;
  };
  const inSpec = arg('--in', SERVICE_CATALOG_URL);
  const outFile = arg('--out', null);
  const keyFile = arg('--key',
    path.join(os.homedir(), '.config/cai-catalog/catalog-signing-key.pem'));
  const days = Number(arg('--days', '14'));
  const st = fs.statSync(keyFile);
  if ((st.mode & 0o077) !== 0) throw new Error('KEY_PERMS_NOT_600');
  const catalog = /^https:/.test(inSpec)
    ? await (await fetch(inSpec)).json()
    : JSON.parse(fs.readFileSync(inSpec, 'utf8'));
  const next = resignCatalog(catalog, {
    privateKeyPem: fs.readFileSync(keyFile, 'utf8'), days,
  });
  const text = JSON.stringify(next, null, 2) + '\n';
  if (outFile) {
    const tmp = `${outFile}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, text, { mode: 0o644 });
    fs.renameSync(tmp, outFile);
  } else process.stdout.write(text);
  console.error(JSON.stringify({
    version: next.version, expires_at: next.expires_at,
    entries: next.entries.length,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(String(e.message || e)); process.exit(1);
  });
}
