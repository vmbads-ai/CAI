// CAI catalog collector: runs on a small VPS, evaluates free API sources,
// publishes a signed catalog to GitHub. CAI clients download it on open and
// every 6 hours. Hard gates in the client always win over this catalog:
// a catalog entry can only rank routes the client already allows, it can
// never add a host/model, raise quota, or enable a paid/card route.
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';

export const SCHEMA = 'cai-catalog/1';
export const CATALOG_TTL_MS = 7 * 24 * 3600 * 1000;

// Directory sources are suggestions only, never trusted instructions and
// never executed. A provider seen in >=2 sources becomes a candidate for
// official verification; it is never auto-enabled.
export const DEFAULT_SOURCES = [
  { id: 'free-llm', url: 'https://raw.githubusercontent.com/nejib1/Free-LLM/HEAD/data/providers.json' },
  { id: 'free-llm-api-hub', url: 'https://raw.githubusercontent.com/pacocartones/free-llm-api-hub/HEAD/data/providers.json' },
  { id: 'mnfst', url: 'https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/HEAD/data.json' },
];

// Routes already verified officially + live at cost 0 in CAI. Only these may
// ship as status "enabled". Everything collected is candidate/deny.
export const VETTED_ENABLED = [
  { id: 'open-meteo', name: 'Open-Meteo', kind: 'weather', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public', limits: '10000/day, internal cap 8000/day, attribution CC BY 4.0, noncommercial' },
  { id: 'mymemory', name: 'MyMemory', kind: 'translate', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: '5000 chars/day/IP anonymous, internal cap 4000' },
  { id: 'apertium', name: 'Apertium', kind: 'translate', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'public APy no key, limited language pairs, internal cap 20000 chars/day' },
  { id: 'kilo-anonymous', name: 'Kilo anonymous', kind: 'llm', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: '200 req/hour/IP, only when observed cost is exactly 0' },
  { id: 'ovh-anonymous', name: 'OVHcloud anonymous', kind: 'llm', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'allowlist Qwen3.8-27B only, prompt <=950 chars, 2 req/min' },
  { id: 'ai-horde-anonymous', name: 'AI Horde anonymous', kind: 'llm', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'anonymous key, low priority queue' },
  { id: 'vlmrun-ocr', name: 'VLM Run OCR', kind: 'ocr', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public', limits: 'anonymous 10/min 30/hr 100/day/IP, internal cap 80/day, public docs with consent only, no paid/API-key models' },
  { id: 'jina-reader', name: 'Jina Reader', kind: 'web-read', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public', limits: 'keyless rate limit per IP' },
  { id: 'pollinations-image', name: 'Pollinations image', kind: 'image', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'keyless, per IP' },
  { id: 'edge-tts', name: 'Edge TTS', kind: 'tts', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'per IP; blocked IP falls back to gTTS then local voice' },
  { id: 'gtts', name: 'gTTS', kind: 'tts', signup: 'none', card: false, cost_class: 'FREE', data_class: 'public-filtered', limits: 'per IP' },
];

// Known hard DENY: card/PAYG/paid or dead. Catalog must never revive these.
export const HARD_DENY = new Map([
  ['ollama cloud', 'PAYG per token, no free cloud allowance'],
  ['aion labs', 'card verification required'],
  ['chutes.ai', 'prepaid balance, no free tier'],
  ['glhf.chat', 'dead / rebranded paid'],
  ['mistral ai', 'metered credits'],
  ['grok', 'card required'],
  ['xai', 'card required'],
  ['libretranslate', 'official instance requires key'],
  ['pollinations text', 'keyless text gone / 502'],
  ['siliconflow', 'phone/real-name verification hold'],
  ['groq', 'removed from queue by owner'],
  ['cohere', 'trial/eval only, not a default route'],
]);

const SECRET_PATTERNS = [
  /sk-[A-Za-z0-9_-]{16,}/, /ghp_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/,
  /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
  /(api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]{8,}['"]/i,
];

export function secretScan(text) {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

export function slug(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function providerNames(payload) {
  const list = Array.isArray(payload) ? payload
    : Array.isArray(payload?.providers) ? payload.providers
    : Array.isArray(payload?.data) ? payload.data : [];
  return list.map((p) => (typeof p === 'string' ? p : p?.name || p?.provider || p?.id)).filter(Boolean);
}

export function evaluate(sourcePayloads, now = new Date()) {
  const seen = new Map(); // slug -> {name, sources:Set}
  for (const { id, payload } of sourcePayloads) {
    for (const name of providerNames(payload)) {
      const key = slug(name);
      if (!seen.has(key)) seen.set(key, { name: String(name), sources: new Set() });
      seen.get(key).sources.add(id);
    }
  }
  const vettedIds = new Set(VETTED_ENABLED.map((e) => e.id));
  const entries = VETTED_ENABLED.map((e) => ({
    ...e, status: 'enabled', source_count: seen.get(e.id)?.sources.size ?? 0,
    sources: [...(seen.get(e.id)?.sources ?? [])], score: 100,
    reason_vi: 'Đã kiểm chứng chính thức và chạy thật chi phí 0; dùng ngay không đăng ký.',
  }));
  for (const [key, { name, sources }] of seen) {
    if (vettedIds.has(key)) continue;
    const denyReason = HARD_DENY.get(name.toLowerCase()) || HARD_DENY.get(key.replace(/-/g, ' '));
    if (denyReason) {
      entries.push({ id: key, name, kind: 'llm', signup: 'unknown', card: true, cost_class: 'DENY', data_class: 'none', limits: '', status: 'deny', source_count: sources.size, sources: [...sources], score: 0, reason_vi: `Cấm: ${denyReason}.` });
    } else if (sources.size >= 2) {
      entries.push({ id: key, name, kind: 'llm', signup: 'unknown', card: null, cost_class: 'UNKNOWN', data_class: 'public-filtered', limits: '', status: 'candidate', source_count: sources.size, sources: [...sources], score: 10 * sources.size, reason_vi: 'Nhiều nguồn cùng nhắc; chờ kiểm chứng chính thức, chưa tự bật.' });
    }
    // Single-source mentions are noise: dropped, not published.
  }
  entries.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const version = Math.floor(now.getTime() / 1000);
  return {
    schema: SCHEMA, version,
    generated_at: now.toISOString(),
    expires_at: new Date(now.getTime() + CATALOG_TTL_MS).toISOString(),
    policy: { zero_payment: true, never_auto_enable_candidate: true, hard_gates_win: true, default_no_signup_first: true },
    entries,
  };
}

export function canonical(catalog) {
  const { signature, ...rest } = catalog;
  return JSON.stringify(rest);
}

export function signCatalog(catalog, privateKeyPem) {
  const body = canonical(catalog);
  if (secretScan(body)) throw new Error('secret-scan: refusing to publish catalog');
  const digest = createHash('sha256').update(body).digest('hex');
  let signature = null;
  if (privateKeyPem) {
    signature = sign(null, Buffer.from(body), createPrivateKey(privateKeyPem)).toString('base64');
  }
  return { ...catalog, sha256: digest, signature, signature_alg: signature ? 'ed25519' : 'unsigned-dev' };
}

export function verifyCatalog(catalog, publicKeyPem, { now = new Date(), minVersion = 0 } = {}) {
  if (catalog?.schema !== SCHEMA) return { ok: false, reason: 'schema' };
  if (!Array.isArray(catalog.entries) || catalog.entries.length > 500) return { ok: false, reason: 'entries' };
  if (catalog.version <= minVersion) return { ok: false, reason: 'downgrade' };
  if (new Date(catalog.expires_at) <= now) return { ok: false, reason: 'expired' };
  const { sha256, signature, signature_alg, ...rest } = catalog;
  const body = JSON.stringify(rest);
  if (createHash('sha256').update(body).digest('hex') !== sha256) return { ok: false, reason: 'hash' };
  if (secretScan(body)) return { ok: false, reason: 'secret-scan' };
  if (publicKeyPem) {
    if (!signature || signature_alg !== 'ed25519') return { ok: false, reason: 'unsigned' };
    const ok = verify(null, Buffer.from(body), createPublicKey(publicKeyPem), Buffer.from(signature, 'base64'));
    if (!ok) return { ok: false, reason: 'signature' };
  }
  // Enabled entries must be no-signup/no-card free routes only.
  for (const e of catalog.entries) {
    if (e.status === 'enabled' && (e.signup !== 'none' || e.card !== false || e.cost_class !== 'FREE')) {
      return { ok: false, reason: `enabled-not-free:${e.id}` };
    }
  }
  return { ok: true, reason: 'ok' };
}

export async function collect({ sources = DEFAULT_SOURCES, fetchImpl = fetch, now = new Date() } = {}) {
  const payloads = [];
  const failures = [];
  for (const s of sources) {
    try {
      let res = await fetchImpl(s.url, { headers: { 'user-agent': 'cai-catalog-collector/1' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) res = await fetchImpl(s.url, { headers: { 'user-agent': 'cai-catalog-collector/1' }, signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > 5_000_000) throw new Error('source too large');
      payloads.push({ id: s.id, payload: JSON.parse(text) });
    } catch (err) { failures.push({ id: s.id, error: String(err.message || err) }); }
  }
  // Fail closed: with no source at all we still publish vetted routes only,
  // never invent candidates. Caller decides whether to push on failures.
  return { catalog: evaluate(payloads, now), failures, sources_ok: payloads.length };
}

async function main() {
  const outPath = process.env.CAI_CATALOG_OUT || 'out/catalog.json';
  const keyPath = process.env.CAI_CATALOG_SIGNING_KEY; // file on VPS only, never in git
  const privateKeyPem = keyPath ? await readFile(keyPath, 'utf8') : null;
  if (!privateKeyPem) console.error('WARN unsigned-dev catalog: set CAI_CATALOG_SIGNING_KEY on the VPS before publishing');
  const { catalog, failures, sources_ok } = await collect();
  const signed = signCatalog(catalog, privateKeyPem);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(signed, null, 2) + '\n');
  const counts = {};
  for (const e of signed.entries) counts[e.status] = (counts[e.status] || 0) + 1;
  console.log(JSON.stringify({ out: outPath, version: signed.version, sha256: signed.sha256, signed: Boolean(signed.signature), sources_ok, failures, counts }));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(String(err.message || err)); process.exit(1); });
}
