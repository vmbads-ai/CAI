import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_STATUS = new Set(['ACTIVE', 'REVOKED']);
const ALLOWED_ALG = new Set(['ES256', 'EdDSA', 'RS256']);

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function deny(reason, details = {}) { return { ok: false, status: 'DENY', reason, ...details }; }

function normalizeB64url(input) {
  if (typeof input !== 'string' || !input) return null;
  // accept base64url; tolerate base64
  const s = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? s : s + '='.repeat(4 - (s.length % 4));
  try { Buffer.from(pad, 'base64'); return input; } catch { return null; }
}

export function validateCredentialRecord(record) {
  if (!isPlainObject(record)) return deny('CREDENTIAL_INVALID');
  const required = ['credential_id', 'owner_ref', 'public_key_pem', 'algorithm', 'status', 'rp_id', 'sign_count'];
  for (const k of required) if (!(k in record)) return deny('CREDENTIAL_SCHEMA_MISSING', { field: k });
  if (typeof record.credential_id !== 'string' || !record.credential_id) return deny('CREDENTIAL_ID_INVALID');
  if (typeof record.owner_ref !== 'string' || !record.owner_ref) return deny('OWNER_REF_INVALID');
  if (typeof record.public_key_pem !== 'string' || !record.public_key_pem.includes('BEGIN PUBLIC KEY')) return deny('PUBLIC_KEY_INVALID');
  // private material guard
  if (/BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|PRIVATE KEY-----/i.test(record.public_key_pem)) return deny('PRIVATE_KEY_MATERIAL_FORBIDDEN');
  if (typeof record.algorithm !== 'string' || !ALLOWED_ALG.has(record.algorithm)) return deny('CREDENTIAL_ALG_INVALID');
  if (typeof record.status !== 'string' || !ALLOWED_STATUS.has(record.status)) return deny('CREDENTIAL_STATUS_INVALID');
  if (typeof record.rp_id !== 'string' || !record.rp_id) return deny('CREDENTIAL_RP_ID_INVALID');
  if (!Number.isInteger(record.sign_count) || record.sign_count < 0) return deny('CREDENTIAL_SIGN_COUNT_INVALID');
  if ('expires_at' in record && record.expires_at !== null && record.expires_at !== undefined) {
    if (typeof record.expires_at !== 'string' || Number.isNaN(Date.parse(record.expires_at))) return deny('CREDENTIAL_EXPIRY_INVALID');
  }
  if ('revoked_at' in record && record.revoked_at !== null && record.revoked_at !== undefined) {
    if (typeof record.revoked_at !== 'string' || Number.isNaN(Date.parse(record.revoked_at))) return deny('CREDENTIAL_REVOKED_AT_INVALID');
  }
  return { ok: true };
}

export function loadCredentialStore(storePath) {
  if (typeof storePath !== 'string' || !storePath) return deny('CREDENTIAL_STORE_PATH_INVALID');
  if (!fs.existsSync(storePath)) return deny('CREDENTIAL_STORE_MISSING');
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(storePath, 'utf8')); } catch { return deny('CREDENTIAL_STORE_CORRUPT'); }
  const records = Array.isArray(parsed) ? parsed : parsed?.credentials;
  if (!Array.isArray(records)) return deny('CREDENTIAL_STORE_SCHEMA_INVALID');
  const out = [];
  for (const rec of records) {
    const v = validateCredentialRecord(rec);
    if (!v.ok) return deny('CREDENTIAL_RECORD_INVALID', { field_reason: v.reason, credential_id: rec?.credential_id || null });
    out.push(rec);
  }
  return { ok: true, credentials: out };
}

export function lookupCredential(store, credentialId) {
  if (!store || !Array.isArray(store.credentials)) return deny('CREDENTIAL_STORE_INVALID');
  if (typeof credentialId !== 'string' || !credentialId) return deny('CREDENTIAL_ID_MISSING');
  const rec = store.credentials.find(c => c.credential_id === credentialId);
  if (!rec) return deny('CREDENTIAL_UNKNOWN');
  return { ok: true, credential: rec };
}

export function assertCredentialActive(credential, nowMs = Date.now()) {
  const v = validateCredentialRecord(credential);
  if (!v.ok) return v;
  if (credential.status === 'REVOKED') return deny('CREDENTIAL_REVOKED', { credential_id: credential.credential_id });
  if (credential.status !== 'ACTIVE') return deny('CREDENTIAL_NOT_ACTIVE', { credential_id: credential.credential_id });
  if (credential.expires_at) {
    const exp = Date.parse(credential.expires_at);
    if (!Number.isFinite(exp) || nowMs >= exp) return deny('CREDENTIAL_EXPIRED', { credential_id: credential.credential_id });
  }
  return { ok: true };
}

export function writeCredentialStore(storePath, store) {
  if (typeof storePath !== 'string' || !storePath) return deny('CREDENTIAL_STORE_PATH_INVALID');
  if (!store || !Array.isArray(store.credentials)) return deny('CREDENTIAL_STORE_INVALID');
  for (const rec of store.credentials) {
    const v = validateCredentialRecord(rec);
    if (!v.ok) return v;
  }
  const dir = path.dirname(storePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${storePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ schema: 'cai-owner-credential-store-v1', credentials: store.credentials }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, storePath);
  return { ok: true };
}
