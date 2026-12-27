// WS957: Cloudinary Free (25 credit/thang, khong the) — tuyen media tuy chon,
// mac dinh TAT, chi file cong khai/da loc. Tran noi bo 20/25 credit/thang,
// canh bao 80%. Key doc tu env local (file 600), khong log/ghi key.
// 1 credit = 1000 transformations HOAC 1GB storage HOAC 1GB bandwidth.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const CLOUDINARY_FREE_CREDITS = 25;
export const CLOUDINARY_INTERNAL_CAP = 20;
export const CLOUDINARY_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const CLOUDINARY_MAX_VIDEO_BYTES = 100 * 1024 * 1024;

export function cloudinaryEnabled(env = process.env) {
  return env.CAI_CLOUDINARY_ENABLED === '1';
}

function creds(env) {
  const cloudName = env.CLOUDINARY_CLOUD_NAME;
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;
  if (!cloudName || !apiKey || !apiSecret) return null;
  if (!/^[a-z0-9_-]+$/i.test(cloudName)) return null;
  return { cloudName, apiKey, apiSecret };
}

export function cloudinaryStatus(env = process.env) {
  return {
    enabled: cloudinaryEnabled(env),
    configured: Boolean(creds(env)),
    freeCredits: CLOUDINARY_FREE_CREDITS,
    internalCap: CLOUDINARY_INTERNAL_CAP,
  };
}

// Doc 3 file env local 600 trong .cai-agy-bridge, khong in gia tri.
export function loadCloudinaryEnv(dir) {
  const out = {};
  const files = {
    'cloudinary-cloud.env': 'CLOUDINARY_CLOUD_NAME',
    'cloudinary-key.env': 'CLOUDINARY_API_KEY',
    'cloudinary-secret.env': 'CLOUDINARY_API_SECRET',
  };
  for (const [file, name] of Object.entries(files)) {
    try {
      const raw = fs.readFileSync(path.join(dir, file), 'utf8');
      const m = raw.match(new RegExp(`^${name}='([^']*)'`, 'm'))
        || raw.match(new RegExp(`^${name}=(\\S+)`, 'm'));
      if (m) out[name] = m[1];
    } catch { /* chua nhap */ }
  }
  return out;
}

function sign(params, apiSecret) {
  const s = Object.keys(params).sort()
    .map((k) => `${k}=${params[k]}`).join('&') + apiSecret;
  return crypto.createHash('sha1').update(s).digest('hex');
}

function gate({ env, dataClass }) {
  if (!cloudinaryEnabled(env)) return { ok: false, reason: 'CLOUDINARY_DISABLED' };
  if (dataClass !== 'public') return { ok: false, reason: 'CLOUDINARY_PUBLIC_ONLY' };
  const c = creds(env);
  if (!c) return { ok: false, reason: 'CLOUDINARY_NOT_CONFIGURED' };
  return { ok: true, c };
}

// So credit noi bo theo thang (file local), dung truoc khi vuot tran 20.
export function readCreditLedger(ledgerPath, now = Date.now()) {
  const month = new Date(now).toISOString().slice(0, 7);
  try {
    const j = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
    if (j.month === month && Number.isFinite(j.credits)) return j;
  } catch { /* moi */ }
  return { month, credits: 0 };
}

export function reserveCredits(ledgerPath, amount, now = Date.now()) {
  const led = readCreditLedger(ledgerPath, now);
  if (led.credits + amount > CLOUDINARY_INTERNAL_CAP) {
    return { ok: false, reason: 'CLOUDINARY_CREDIT_CAP', used: led.credits };
  }
  led.credits += amount;
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(ledgerPath, JSON.stringify(led) + '\n', { mode: 0o600 });
  return { ok: true, used: led.credits, warn: led.credits >= CLOUDINARY_INTERNAL_CAP * 0.8 };
}

export async function cloudinaryUsage({ env = process.env, fetchFn = fetch } = {}) {
  const c = creds(env);
  if (!c) return { ok: false, reason: 'CLOUDINARY_NOT_CONFIGURED' };
  const auth = Buffer.from(`${c.apiKey}:${c.apiSecret}`).toString('base64');
  const res = await fetchFn(
    `https://api.cloudinary.com/v1_1/${c.cloudName}/usage`,
    { headers: { Authorization: `Basic ${auth}` } });
  if (!res.ok) return { ok: false, reason: 'CLOUDINARY_USAGE_HTTP_' + res.status };
  const j = await res.json();
  return {
    ok: true,
    plan: j.plan ?? null,
    creditsUsed: j.credits?.usage ?? null,
    creditsLimit: j.credits?.limit ?? null,
    transformations: j.transformations?.usage ?? null,
    storageBytes: j.storage?.usage ?? null,
    bandwidthBytes: j.bandwidth?.usage ?? null,
  };
}

// Tai anh/video cong khai (Buffer hoac data URI), tra secure_url + link bien doi.
export async function cloudinaryUploadPublic({
  env = process.env, dataClass = 'public', buffer, mime = 'image/png',
  publicId, resourceType = 'image', ledgerPath, fetchFn = fetch, now,
} = {}) {
  const g = gate({ env, dataClass });
  if (!g.ok) return g;
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return { ok: false, reason: 'CLOUDINARY_INPUT_INVALID' };
  }
  const max = resourceType === 'video'
    ? CLOUDINARY_MAX_VIDEO_BYTES : CLOUDINARY_MAX_IMAGE_BYTES;
  if (buffer.length > max) return { ok: false, reason: 'CLOUDINARY_FILE_TOO_BIG' };
  if (ledgerPath) {
    // Uoc luong credit: dung luong GB + 0.001 cho 1 transformation.
    const est = buffer.length / 1e9 + 0.001;
    const r = reserveCredits(ledgerPath, est, now);
    if (!r.ok) return r;
  }
  const timestamp = Math.floor((now ?? Date.now()) / 1000);
  const params = { timestamp };
  if (publicId) params.public_id = publicId;
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), 'upload');
  form.append('api_key', g.c.apiKey);
  form.append('timestamp', String(timestamp));
  if (publicId) form.append('public_id', publicId);
  form.append('signature', sign(params, g.c.apiSecret));
  const res = await fetchFn(
    `https://api.cloudinary.com/v1_1/${g.c.cloudName}/${resourceType}/upload`,
    { method: 'POST', body: form });
  if (!res.ok) return { ok: false, reason: 'CLOUDINARY_UPLOAD_HTTP_' + res.status };
  const j = await res.json();
  return {
    ok: true,
    publicId: j.public_id,
    secureUrl: j.secure_url,
    width: j.width ?? null,
    height: j.height ?? null,
    bytes: j.bytes ?? null,
    transformedUrl: resourceType === 'image'
      ? `https://res.cloudinary.com/${g.c.cloudName}/image/upload/w_400/${j.public_id}.${j.format}`
      : null,
  };
}

export async function cloudinaryDestroy({
  env = process.env, publicId, resourceType = 'image', fetchFn = fetch, now,
} = {}) {
  const c = creds(env);
  if (!c) return { ok: false, reason: 'CLOUDINARY_NOT_CONFIGURED' };
  const timestamp = Math.floor((now ?? Date.now()) / 1000);
  const params = { public_id: publicId, timestamp };
  const form = new FormData();
  form.append('public_id', publicId);
  form.append('api_key', c.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', sign(params, c.apiSecret));
  const res = await fetchFn(
    `https://api.cloudinary.com/v1_1/${c.cloudName}/${resourceType}/destroy`,
    { method: 'POST', body: form });
  if (!res.ok) return { ok: false, reason: 'CLOUDINARY_DESTROY_HTTP_' + res.status };
  const j = await res.json();
  return { ok: j.result === 'ok', result: j.result ?? null };
}
