// WS864: cong ZERO-PAYMENT cho 5 provider free/trial Ethan da dang ky
// khong the (2026-12-25): SambaNova, Tavily, Cohere Trial, Exa, Jina.
// REUSE mau product-voyage-embedding.mjs (WS859): host co dinh, allowlist
// hep, DENY truoc mang cho du lieu private/secret, model/endpoint ngoai
// allowlist, paid/PAYG/auto-recharge/auto top-up, het han kiem tra lai.
// Chi du lieu cong khai/da loc. Tran noi bo luon duoi han muc free.
// Key chi tu env local (hop nhap key WS861), khong log/in key, khong
// paid fallback/top-up/gia han. Het han noi bo thi DENY + loai khoi
// routing (WS835), chi mo lai sau khi kiem tra lai dieu khoan/gia.
// WS866 (Edison review doc lap WS864, P0 truoc routing that): phan
// loai lai + tran noi bo toi da 80% quota + reserve worst-case
// nguyen tu truoc mang REUSE ledger WS809 (local-task-dispatch),
// crash/timeout/HTTP loi sau khi gui tinh du worst-case (khong
// settle hoan, khong retry mu), khong tinh duoc worst-case thi
// DENY. Endpoint chi phi bien thien, query/URL token/signed/
// intranet/paywall, enrichment ca nhan, corpus rieng: DENY.
// Tu tat khi het han/dieu khoan >30 ngay chua review/payment-PAYG
// khong xac nhan duoc/402-billing warning; 429 dung provider,
// khong fallback paid.
import fs from 'node:fs';
import path from 'node:path';
import { reserveTrialSpendDurable, settleTrialSpendDurable }
  from './local-task-dispatch.mjs';
import { FREE_PROVIDER_CATALOG } from './product-provider-catalog.mjs';
export { FREE_PROVIDER_CATALOG };
const SECRET_RE = /(cr_[A-Za-z0-9_-]{16,}|gnk-prx-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|tvly-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{16,}|(api[_-]?key|access[_-]?token|password|passwd)\s*[:=]\s*\S{8,})/i;
// WS866: URL/query chua token/signed, intranet, paywall -> DENY.
const SIGNED_RE = /([?&](x-amz-signature|x-goog-signature|signature|sig|token|access_token|api_key|apikey|key|auth|expires|policy)=|signed[_-]?url)/i;
const INTRANET_RE = /(https?:\/\/)?(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|[a-z0-9-]+\.(local|internal|lan|intranet|corp|home)([:\/?#\s]|$)|metadata\.google\.internal)/i;
const PAYWALL_RE = /(paywall|bypass[^.]{0,24}(paywall|subscription|login)|vuot[^.]{0,24}(paywall|tuong lua thanh toan))/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
// Endpoint/operation chi phi bien thien (khong worst-case co dinh).
const VARIABLE_OPS = new Set(['agent', 'websets', 'webset', 'enrichment',
  'research', 'deep-research', 'crawl', 'extract', 'map', 'reader',
  'grounding', 'search-grounding', 'contents', 'answer', 'advanced']);
const ALLOWED_OPS = {
  zai: new Set(['chat', 'chat/completions', '/api/paas/v4/chat/completions']),
  gonkabroker: new Set(['chat', 'chat/completions', '/v1/chat/completions']),
  fpt: new Set(['chat', 'chat/completions', '/v1/chat/completions']),
  coderouter: new Set(['chat', 'chat/completions', '/api/v1/chat/completions']),
  anubis: new Set(['chat', 'chat/completions', '/v1/chat/completions']),
  routeway: new Set(['chat', 'chat/completions', '/v1/chat/completions']),
  deepgram: new Set(['listen', '/v1/listen']),
  ocrspace: new Set(['parse', '/parse/image']),
  deepl: new Set(['translate', '/v2/translate']),
  speechify: new Set(['speech', '/v1/audio/speech']),
  cloudflare: new Set(['run', 'ai/run']),
  llamaparse: new Set(['parse', '/api/v2/parse']),
  mapricot: new Set(['geocode', '/geocoding/v1/search']),
  creatomate: new Set(['render', '/v2/renders']),
  browserless: new Set(['content', '/content']),
  zilliz: new Set(['describe', 'list-collections', '/v2/vectordb/collections/list']),
  neon: new Set(['ping', '/sql']),
  healthchecks: new Set(['ping']),
  betterstack: new Set(['list-monitors', '/api/v2/monitors']),
  cartesia: new Set(['tts', '/tts/bytes']),
  onlinecompiler: new Set(['run-code', '/api/run-code-sync/']),
  sambanova: new Set(['chat', 'chat/completions', '/v1/chat/completions']),
  tavily: new Set(['search', 'search-basic', '/search']),
  cohere: new Set(['embed', 'rerank', '/v2/embed', '/v2/rerank']),
  exa: new Set(['search', 'search-lite', '/search']),
  jina: new Set(['embeddings', 'rerank', '/v1/embeddings', '/v1/rerank']),
};
const TERMS_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function gate(provider, { dataClass = 'public', apiKey, keyless = false, texts = [], now = Date.now(),
  payAsYouGo = false, autoRecharge = false, autoTopUp = false, paidFallback = false,
  paymentMethodPresent = false, paymentStateConfirmed, billingWarning = false,
  endpoint, operation, feature, enrichment = false, corpusClass,
  ...rest } = {}) {
  const P = provider.toUpperCase();
  const cat = FREE_PROVIDER_CATALOG[provider];
  if (!cat) return { ok: false, reason: 'PROVIDER_UNKNOWN' };
  const meta = { provider, cost_class: cat.cost_class,
    classification: cat.classification || cat.cost_class,
    routed_via: `${provider}:${cat.classification || cat.cost_class}` };
  if (payAsYouGo || autoRecharge || autoTopUp || paidFallback
    || paymentMethodPresent || billingWarning) {
    return { ok: false, reason: `${P}_PAID_DENIED`, auto_disable: true, ...meta };
  }
  // WS890: Tavily keyless khong tai khoan/key/the (docs chinh thuc
  // docs.tavily.com/documentation/keyless): khong co payment state
  // de xac nhan, chi search basic nhe, cam x402/tra tien/PAYG.
  if (cat.edison_p0 && !keyless && paymentStateConfirmed !== true) {
    // Khong xac nhan duoc khong-the/PAYG-tat thi tu tat (fail-closed).
    return { ok: false, reason: `${P}_PAYMENT_STATE_UNCONFIRMED`,
      auto_disable: true, ...meta };
  }
  const op = String(operation ?? endpoint ?? feature ?? '').toLowerCase();
  if (op && !(ALLOWED_OPS[provider]?.has(op) || cat.endpoints.includes(op))) {
    return { ok: false, reason: `${P}_VARIABLE_COST_ENDPOINT_DENIED`, ...meta };
  }
  for (const k of ['agent', 'websets', 'enrichment', 'research', 'crawl',
    'extract', 'map', 'reader', 'grounding', 'deepResearch']) {
    if (rest[k] === true || (k === 'enrichment' && enrichment === true)) {
      return { ok: false, reason: k === 'enrichment'
        ? `${P}_PERSONAL_ENRICHMENT_DENIED`
        : `${P}_VARIABLE_COST_ENDPOINT_DENIED`, ...meta };
    }
  }
  if (corpusClass !== undefined && !['public', 'filtered'].includes(corpusClass)) {
    return { ok: false, reason: `${P}_PRIVATE_CORPUS_DENIED`, ...meta };
  }
  if (!['public', 'filtered'].includes(dataClass)) {
    return { ok: false, reason: `${P}_DATA_CLASS_DENIED`, ...meta };
  }
  if (!apiKey && !keyless) return { ok: false, reason: `${P}_NO_KEY`, ...meta };
  if (Date.parse(cat.recheck_by) <= now) {
    return { ok: false, reason: `${P}_RECHECK_EXPIRED`, recheck_by: cat.recheck_by, ...meta };
  }
  if (cat.edison_p0 && now - Date.parse(cat.terms_reviewed_at) > TERMS_MAX_AGE_MS) {
    return { ok: false, reason: `${P}_TERMS_REVIEW_STALE`, auto_disable: true,
      terms_reviewed_at: cat.terms_reviewed_at, ...meta };
  }
  if (!Array.isArray(texts) || !texts.length
    || texts.some((t) => typeof t !== 'string' || !t.trim())) {
    return { ok: false, reason: `${P}_INPUT_INVALID`, ...meta };
  }
  if (texts.some((t) => SECRET_RE.test(t) || (cat.edison_p0 && SIGNED_RE.test(t)))) {
    return { ok: false, reason: `${P}_SECRET_DENIED`, ...meta };
  }
  if (cat.edison_p0 && texts.some((t) => INTRANET_RE.test(t))) {
    return { ok: false, reason: `${P}_INTRANET_DENIED`, ...meta };
  }
  if (cat.edison_p0 && texts.some((t) => PAYWALL_RE.test(t))) {
    return { ok: false, reason: `${P}_PAYWALL_DENIED`, ...meta };
  }
  if (['tavily', 'exa'].includes(provider) && texts.some((t) => EMAIL_RE.test(t))) {
    return { ok: false, reason: `${P}_PERSONAL_ENRICHMENT_DENIED`, ...meta };
  }
  return { ok: true, cat, meta };
}

// WS866 reserve worst-case: REUSE ledger ben vung WS809 (khoa doc
// quyen + ghi nguyen tu + reserve mo coi tinh du). File ledger tach
// theo provider + ky quota (ngay/thang UTC, Jina tron doi) tu
// ledgerPath goc caller cap; thieu ledger thi DENY truoc mang.
function periodKey(cat, now, model) {
  const iso = new Date(now).toISOString();
  if (cat.quota_period === 'lifetime') return 'lifetime';
  // WS906: shared_daily_cap (CodeRouter 100 req/ngay dung chung
  // 5 model) -> 1 ledger/ngay khong tach model, tranh vuot han
  // dung chung qua duong doi model.
  if (cat.quota_period === 'day') {
    // WS908: model co dau '/' phai lam sach cho ten file ledger.
    return cat.shared_daily_cap ? iso.slice(0, 10)
      : `${iso.slice(0, 10)}.${String(model).replace(/[^A-Za-z0-9._-]+/g, '-')}`;
  }
  return iso.slice(0, 7);
}
async function reserveWorst(provider, cat, { ledgerPath, ledgerInit = false,
  now = Date.now(), model, stage, worst } = {}) {
  const P = provider.toUpperCase();
  if (!Number.isInteger(worst) || worst < 1) {
    return { ok: false, reason: `${P}_WORST_CASE_UNKNOWN` };
  }
  if (worst > cat.cap_units) return { ok: false, reason: `${P}_FREE_CAP_REACHED` };
  if (typeof ledgerPath !== 'string' || !path.isAbsolute(ledgerPath)) {
    return { ok: false, reason: `${P}_LEDGER_REQUIRED` };
  }
  const file = `${ledgerPath}.${provider}.${periodKey(cat, now, model)}.json`;
  const r = await reserveTrialSpendDurable({ ledgerPath: file,
    capTokens: cat.cap_units, reserveTokens: worst, provider,
    model: String(model), stage: String(stage), ledgerInit,
    at: new Date(now).toISOString() });
  if (!r.ok) {
    return { ok: false, ledger_reason: r.reason,
      reason: r.reason === 'TRIAL_SPEND_CAP_EXCEEDED'
        ? `${P}_FREE_CAP_REACHED` : `${P}_LEDGER_DENIED` };
  }
  return { ok: true, id: r.id, file, worst, cap: cat.cap_units };
}
async function settleActual(provider, res, actual) {
  // actual null/khong ro: khong settle, reserve tinh du worst-case.
  if (!Number.isInteger(actual) || actual < 0) {
    return { settled: false, quota_reserved_worst: res.worst };
  }
  const r = await settleTrialSpendDurable({ ledgerPath: res.file,
    id: res.id, tokensIn: actual, tokensOut: 0, promptChars: 0 });
  if (!r.ok) return { settled: false, settle_reason: r.reason,
    quota_reserved_worst: res.worst };
  return { settled: true, quota_settled: actual, quota_cap: res.cap };
}
const byteLen = (t) => Buffer.byteLength(String(t), 'utf8');

async function call(provider, path, payload, { apiKey, fetchFn = fetch, timeoutMs = 30000, authHeader, authPrefix = 'Bearer', accept, keyless = false, method = 'POST', form = false, host, rawText = false, rawBytes = false, noAuth = false, extraHeaders } = {}) {
  const cat = FREE_PROVIDER_CATALOG[provider];
  // WS907: endpoint mau {id} (Freestyle VM) chi khop id an toan.
  const allowedPath = cat.endpoints.some((e) => e === path
    // WS924: endpoint co query co dinh (Deepgram /v1/listen?...)
    // chi khop dung endpoint + '?' + query an toan.
    || (path.startsWith(e + '?')
      && /^[A-Za-z0-9_=&%+.-]+$/.test(path.slice(e.length + 1)))
    || ((e.includes('{id}') || e.includes('{model}')) && new RegExp('^'
      + e.replace(/[.+^$()|[\]\\]/g, '\\$&')
        .replace('{id}', '[A-Za-z0-9][A-Za-z0-9._-]{0,127}')
        .replace('{model}', '@cf/[A-Za-z0-9][A-Za-z0-9._/-]{0,127}')
      + '$').test(path)));
  if (!allowedPath) return { ok: false, reason: `${provider.toUpperCase()}_ENDPOINT_DENIED` };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' };
    if (accept) headers.Accept = accept;
    if (extraHeaders) Object.assign(headers, extraHeaders);
    if (keyless) headers["X-Tavily-Access-Mode"] = "keyless";
    else if (noAuth) { /* WS943: credential nam trong path (ping URL) */ }
    else if (authHeader) headers[authHeader] = apiKey;
    else headers.Authorization = `${authPrefix} ${apiKey}`;
    const res = await fetchFn(`https://${host || cat.host}${path}`, {
      method, headers, signal: ctrl.signal,
      ...(payload === undefined ? {} : { body: form ? new URLSearchParams(payload).toString() : JSON.stringify(payload) }),
    });
    // WS906: chi CodeRouter can header chi phi/promo/model de
    // paid guard (x-coderouter-cost phai dung 0); provider khac
    // khong doi hinh dang ket qua.
    const responseHeaders = {};
    if (provider === 'coderouter') {
      for (const h of ['x-coderouter-cost', 'x-coderouter-promo', 'x-coderouter-model']) {
        const v = res.headers?.get?.(h);
        if (v !== undefined && v !== null) responseHeaders[h] = String(v);
      }
    }
    const ctype = res.headers?.get?.('content-type') || '';
    // WS936: rawText (Browserless /content tra HTML) doc thang
    // text, khong ep JSON; cat 200k ky tu tranh phinh ket qua.
    let data = rawBytes ? { bytes_base64: Buffer.from(await res.arrayBuffer()).toString('base64') }
      : rawText ? { text: (await res.text().catch(() => '')).slice(0, 200000) }
      : ctype.includes('text/event-stream')
      ? null : await res.json().catch(() => null);
    if (data === null && typeof res.text === 'function') {
      const txt = await res.text().catch(() => '');
      const line = txt.split('\n').find((l) => l.startsWith('data:'));
      try { data = JSON.parse(line ? line.slice(5).trim() : txt); } catch { data = {}; }
    }
    if (data === null) data = {};
    if (!res.ok) {
      const P = provider.toUpperCase();
      if (res.status === 402) return { ok: false, reason: `${P}_BILLING_DENIED`,
        status: 402, auto_disable: true, stop_provider: true, paid_fallback: false };
      if (res.status === 429) return { ok: false, reason: `${P}_RATE_LIMITED`,
        status: 429, stop_provider: true, paid_fallback: false };
      return { ok: false, reason: `${P}_HTTP_ERROR`, status: res.status };
    }
    return { ok: true, status: res.status, data,
      ...(provider === 'coderouter' ? { response_headers: responseHeaders } : {}),
      cost_usd: 0, cost_class: cat.cost_class,
      classification: cat.classification || cat.cost_class,
      routed_via: `${provider}:${cat.classification || cat.cost_class}`, provider };
  } catch {
    return { ok: false, reason: `${provider.toUpperCase()}_NETWORK_ERROR` };
  } finally { clearTimeout(timer); }
}


// WS924: Deepgram chep loi GIFTED credit 200 USD khong the
// (verify that 2026-12-26: nova-3 HTTP 200 mau cong khai
// spacewalk.wav 25,9s, transcript 336 ky tu). Allowlist duy
// nhat nova-3 + endpoint /v1/listen; TTS/voice-agent/add-on
// tinh phi rieng DENY truoc mang. Chi URL https cong khai
// (signed/intranet/private/secret DENY o gate), maxDuration
// Seconds khai truoc de reserve worst-case tron doi credit,
// settle theo duration that; het credit 402 dung an toan,
// khong paid fallback/gan the. Audio rieng tu mac dinh o lai
// may (ASR local), Deepgram chi file Ethan chon gui.
export async function deepgramTranscribe({ audioUrl, model = 'nova-3',
  language, maxDurationSeconds, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.DEEPGRAM_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const texts = typeof audioUrl === 'string' && audioUrl ? [audioUrl] : [];
  const g = gate('deepgram', { dataClass, apiKey, texts, now,
    operation: 'listen', ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) {
    return { ok: false, reason: 'DEEPGRAM_MODEL_DENIED', model };
  }
  let u;
  try { u = new URL(audioUrl); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || u.username || u.password) {
    return { ok: false, reason: 'DEEPGRAM_INPUT_INVALID' };
  }
  if (language !== undefined
      && !['vi', 'en', 'multi'].includes(language)) {
    return { ok: false, reason: 'DEEPGRAM_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxDurationSeconds)
      || maxDurationSeconds < 1 || maxDurationSeconds > 1800) {
    return { ok: false, reason: 'DEEPGRAM_INPUT_INVALID' };
  }
  const res = await reserveWorst('deepgram', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'transcribe',
      worst: maxDurationSeconds });
  if (!res.ok) return { ...res, ...g.meta };
  const q = new URLSearchParams({ model, smart_format: 'true' });
  if (language) q.set('language', language);
  const r = await call('deepgram', '/v1/listen?' + q.toString(),
    { url: audioUrl }, { apiKey, fetchFn, authPrefix: 'Token',
      timeoutMs: 120000 });
  if (!r.ok) return { ...r, quota_reserved_worst: maxDurationSeconds,
    quota_settled: false, paid_fallback: false };
  const alt = r.data?.results?.channels?.[0]?.alternatives?.[0];
  const transcript = alt?.transcript;
  if (typeof transcript !== 'string') {
    return { ok: false, reason: 'DEEPGRAM_RESPONSE_INVALID',
      quota_reserved_worst: maxDurationSeconds, quota_settled: false };
  }
  const duration = Number(r.data?.metadata?.duration);
  const actual = Number.isFinite(duration) && duration > 0
    ? Math.min(maxDurationSeconds, Math.ceil(duration)) : null;
  const st = await settleActual('deepgram', res, actual);
  return { ok: true, provider: 'deepgram', model, transcript,
    duration_seconds: Number.isFinite(duration) ? duration : null,
    cost_usd: 0, cost_class: 'GIFTED',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS929: OCR.space FREE doc chu tu anh (25.000 luot/thang,
// 500/ngay/IP, khong the). Allowlist duy nhat Engine 2 +
// /parse/image; Engine 3 (ha tang doi tac)/PRO DENY truoc
// mang. Chi URL https cong khai/da loc khai truoc <=1MB,
// private/secret/signed/intranet DENY o gate, reserve
// worst-case 1 luot/ngay ledger, het quota 429 dung an
// toan, khong paid fallback/nang PRO.
export async function ocrSpaceParse({ imageUrl, engine = 2,
  language = 'vie', declaredBytes, ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.OCR_SPACE_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const texts = typeof imageUrl === 'string' && imageUrl ? [imageUrl] : [];
  const g = gate('ocrspace', { dataClass, apiKey, texts, now,
    operation: 'parse', ...paid });
  if (!g.ok) return g;
  if (engine !== 2) {
    return { ok: false, reason: 'OCRSPACE_ENGINE_DENIED', engine };
  }
  let u;
  try { u = new URL(imageUrl); } catch { u = null; }
  if (!u || u.protocol !== 'https:' || u.username || u.password) {
    return { ok: false, reason: 'OCRSPACE_INPUT_INVALID' };
  }
  if (!['vie', 'eng'].includes(language)) {
    return { ok: false, reason: 'OCRSPACE_INPUT_INVALID' };
  }
  if (!Number.isInteger(declaredBytes)
      || declaredBytes < 1 || declaredBytes > 1048576) {
    return { ok: false, reason: 'OCRSPACE_INPUT_INVALID' };
  }
  const res = await reserveWorst('ocrspace', g.cat,
    { ledgerPath, ledgerInit, now, model: 'engine-2',
      stage: 'ocr', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('ocrspace', '/parse/image',
    { url: imageUrl, OCREngine: '2', language,
      isOverlayRequired: 'false', scale: 'true' },
    { apiKey, fetchFn, authHeader: 'apikey', form: true,
      timeoutMs: 60000 });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (r.data?.IsErroredOnProcessing) {
    return { ok: false, reason: 'OCRSPACE_PROCESSING_ERROR',
      quota_reserved_worst: 1, quota_settled: false,
      paid_fallback: false };
  }
  const text = r.data?.ParsedResults?.[0]?.ParsedText;
  if (typeof text !== 'string') {
    return { ok: false, reason: 'OCRSPACE_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('ocrspace', res, 1);
  return { ok: true, provider: 'ocrspace', model: 'engine-2',
    text, cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS930: DeepL dich GIFTED 1 trieu ky tu mot lan khong the
// (dang ky kiem chung 2026-12-26). Allowlist duy nhat
// /v2/translate host api-free.deepl.com; dich file/glossary/
// style/goi tra phi DENY truoc mang. Dieu khoan Developer cam
// du lieu ca nhan -> chi van ban cong khai/da loc. Reserve
// worst-case tong ky tu gui tron doi credit, settle theo
// billed_characters neu co; het ky tu dung an toan, khong
// paid fallback/nang Growth/gan the.
const DEEPL_LANGS = new Set(['VI', 'EN', 'EN-US', 'EN-GB', 'JA',
  'KO', 'ZH', 'ZH-HANS', 'ZH-HANT', 'FR', 'DE', 'ES', 'RU',
  'PT', 'PT-BR', 'PT-PT', 'IT', 'NL', 'PL', 'ID', 'TH', 'AR',
  'BG', 'CS', 'DA', 'EL', 'ET', 'FI', 'HU', 'LT', 'LV', 'NB',
  'RO', 'SK', 'SL', 'SV', 'TR', 'UK']);
export async function deeplTranslate({ text, texts,
  targetLang = 'VI', sourceLang, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.DEEPL_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const list = Array.isArray(texts) ? texts
    : (typeof text === 'string' && text ? [text] : []);
  const g = gate('deepl', { dataClass, apiKey, texts: list, now,
    operation: 'translate', ...paid });
  if (!g.ok) return g;
  const target = String(targetLang).toUpperCase();
  const source = sourceLang === undefined ? undefined
    : String(sourceLang).toUpperCase();
  if (!DEEPL_LANGS.has(target)
      || (source !== undefined && !DEEPL_LANGS.has(source))) {
    return { ok: false, reason: 'DEEPL_INPUT_INVALID' };
  }
  const worst = list.reduce((n, t) => n + [...t].length, 0);
  if (worst < 1 || worst > 10_000) {
    return { ok: false, reason: 'DEEPL_INPUT_INVALID' };
  }
  const res = await reserveWorst('deepl', g.cat,
    { ledgerPath, ledgerInit, now, model: 'deepl-api-developer',
      stage: 'translate', worst });
  if (!res.ok) return { ...res, ...g.meta };
  const payload = { text: list, target_lang: target };
  if (source) payload.source_lang = source;
  const r = await call('deepl', '/v2/translate', payload,
    { apiKey, fetchFn, authPrefix: 'DeepL-Auth-Key',
      timeoutMs: 60000 });
  if (!r.ok) return { ...r, quota_reserved_worst: worst,
    quota_settled: false, paid_fallback: false };
  const out = r.data?.translations;
  if (!Array.isArray(out) || out.length !== list.length
      || out.some((x) => typeof x?.text !== 'string')) {
    return { ok: false, reason: 'DEEPL_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const billed = Number(r.data?.billed_characters);
  const actual = Number.isInteger(billed) && billed >= 0
    ? Math.min(worst, billed) : worst;
  const st = await settleActual('deepl', res, actual);
  return { ok: true, provider: 'deepl',
    translations: out.map((x) => x.text),
    detected_source_language:
      out[0]?.detected_source_language ?? null,
    target_lang: target, cost_usd: 0, cost_class: 'GIFTED',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS931: Speechify TTS tieng Viet free (simba-3.5, vi-VN).
// Allowlist duy nhat model + /v1/audio/speech; voice cloning/
// studio/goi tra phi DENY truoc mang. Reserve worst-case theo
// ky tu gui, settle cung so (khong tin so lieu tu bao cao).
export async function speechifyTts({ text, voiceId,
  language = 'vi-VN', model = 'simba-3.5', ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.SPEECHIFY_API_KEY, fetchFn, now,
  ...paid } = {}) {
  const g = gate('speechify', { dataClass, apiKey,
    texts: typeof text === 'string' && text ? [text] : [],
    now, operation: 'speech', ...paid });
  if (!g.ok) return g;
  if (model !== 'simba-3.5' || language !== 'vi-VN'
      || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(String(voiceId ?? ''))) {
    return { ok: false, reason: 'SPEECHIFY_INPUT_INVALID' };
  }
  const worst = [...text].length;
  if (worst < 1 || worst > 2_000) {
    return { ok: false, reason: 'SPEECHIFY_INPUT_INVALID' };
  }
  const res = await reserveWorst('speechify', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'speech', worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('speechify', '/v1/audio/speech',
    { input: text, voice_id: voiceId, model, language,
      audio_format: 'mp3' },
    { apiKey, fetchFn, timeoutMs: 60000 });
  if (!r.ok) return { ...r, quota_reserved_worst: worst,
    quota_settled: false, paid_fallback: false };
  const audio = r.data?.audio_data;
  if (typeof audio !== 'string' || !audio) {
    return { ok: false, reason: 'SPEECHIFY_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const st = await settleActual('speechify', res, worst);
  return { ok: true, provider: 'speechify', model,
    language, audio_base64: audio, audio_format: 'mp3',
    chars: worst, cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS931/WS932: Cloudflare Workers AI free viec nho. Allowlist
// chat gemma-4-26b-a4b-it (llama-3.2-3b ngung 2026-11-20,
// HTTP 410/5028; Cloudflare khuyen nghi gemma cho nhu cau nho,
// ~9.091 neurons/M token vao + 27.273/M ra nen reserve 1.000
// bao thu rat rong cho gioi han 8.000 byte + 1.024 token ra)
// + embedding bge-m3; model Workers Paid-only DENY truoc
// mang. Reserve co dinh 1.000 neurons/luot (worst-case bao
// thu cho viec nho, tran ngay 8.000 = toi da 8 luot/ngay).
const CLOUDFLARE_MODELS = new Set([
  '@cf/google/gemma-4-26b-a4b-it', '@cf/baai/bge-m3']);
export async function cloudflareAiRun({ model, messages, texts,
  accountId, maxTokens = 256, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.CLOUDFLARE_API_TOKEN,
  fetchFn, now, ...paid } = {}) {
  const isEmbed = model === '@cf/baai/bge-m3';
  const list = isEmbed
    ? (Array.isArray(texts) ? texts : [])
    : (Array.isArray(messages)
      ? messages.map((m) => m?.content) : []);
  const g = gate('cloudflare', { dataClass, apiKey, texts: list,
    now, operation: 'run', ...paid });
  if (!g.ok) return g;
  if (!CLOUDFLARE_MODELS.has(model)
      || !/^[a-f0-9]{32}$/.test(String(accountId ?? ''))
      || !Number.isInteger(maxTokens) || maxTokens < 1
      || maxTokens > 1024
      || list.reduce((n, t) => n + byteLen(t ?? ''), 0) > 8_000
      || (!isEmbed && messages.some((m) =>
        !['system', 'user', 'assistant'].includes(m?.role)))) {
    return { ok: false, reason: 'CLOUDFLARE_INPUT_INVALID' };
  }
  const worst = 1_000;
  const res = await reserveWorst('cloudflare', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'run', worst });
  if (!res.ok) return { ...res, ...g.meta };
  const payload = isEmbed ? { text: list }
    : { messages, max_tokens: maxTokens };
  const r = await call('cloudflare',
    `/client/v4/accounts/${accountId}/ai/run/${model}`,
    payload, { apiKey, fetchFn, timeoutMs: 60000 });
  if (!r.ok) return { ...r, quota_reserved_worst: worst,
    quota_settled: false, paid_fallback: false };
  if (r.data?.success !== true || !r.data?.result) {
    return { ok: false, reason: 'CLOUDFLARE_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const st = await settleActual('cloudflare', res, worst);
  return { ok: true, provider: 'cloudflare', model,
    result: r.data.result, cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS931: LlamaParse doc tai lieu free, chi tier fast/
// cost_effective + URL https cong khai/da loc khai truoc so
// trang; agentic_plus/upload file rieng DENY truoc mang.
const LLAMAPARSE_TIER_CREDITS = { fast: 1, cost_effective: 3 };
export async function llamaparseParse({ sourceUrl,
  tier = 'cost_effective', declaredPages, ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.LLAMAPARSE_API_KEY, fetchFn, now,
  ...paid } = {}) {
  const g = gate('llamaparse', { dataClass, apiKey,
    texts: typeof sourceUrl === 'string' && sourceUrl
      ? [sourceUrl] : [],
    now, operation: 'parse', ...paid });
  if (!g.ok) return g;
  if (!(tier in LLAMAPARSE_TIER_CREDITS)
      || !/^https:\/\//.test(sourceUrl)
      || !Number.isInteger(declaredPages) || declaredPages < 1
      || declaredPages > 100) {
    return { ok: false, reason: 'LLAMAPARSE_INPUT_INVALID' };
  }
  const worst = declaredPages * LLAMAPARSE_TIER_CREDITS[tier];
  const res = await reserveWorst('llamaparse', g.cat,
    { ledgerPath, ledgerInit, now, model: tier, stage: 'parse',
      worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('llamaparse', '/api/v2/parse',
    { source_url: sourceUrl, tier, version: 'latest' },
    { apiKey, fetchFn, timeoutMs: 120000 });
  if (!r.ok) return { ...r, quota_reserved_worst: worst,
    quota_settled: false, paid_fallback: false };
  const jobId = r.data?.id ?? r.data?.job_id;
  if (typeof jobId !== 'string' || !jobId) {
    return { ok: false, reason: 'LLAMAPARSE_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const st = await settleActual('llamaparse', res, worst);
  return { ok: true, provider: 'llamaparse', tier,
    job_id: jobId, job_status: r.data?.status ?? null,
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}


// WS936: Mapricot geocoding FREE, chi search q cong khai.
export async function mapricotGeocode({ query, limit = 5,
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.MAPRICOT_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('mapricot', { dataClass, apiKey,
    texts: typeof query === 'string' && query ? [query] : [],
    now, operation: 'geocode', ...paid });
  if (!g.ok) return g;
  if ([...query].length > 200 || !Number.isInteger(limit)
      || limit < 1 || limit > 5) {
    return { ok: false, reason: 'MAPRICOT_INPUT_INVALID' };
  }
  const res = await reserveWorst('mapricot', g.cat,
    { ledgerPath, ledgerInit, now, model: 'geocoding-search',
      stage: 'geocode', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const q = encodeURIComponent(query)
    .replace(/[!~*'()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const r = await call('mapricot',
    `/geocoding/v1/search?q=${q}&limit=${limit}&lang=vi`,
    undefined, { apiKey, fetchFn, method: 'GET', timeoutMs: 30000 });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  const results = r.data?.results;
  if (!Array.isArray(results)) {
    return { ok: false, reason: 'MAPRICOT_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('mapricot', res, 1);
  return { ok: true, provider: 'mapricot',
    results: results.map((x) => ({ name: x.name ?? null,
      label: x.label ?? null, lat: x.lat ?? null, lon: x.lon ?? null,
      type: x.type ?? null })),
    attribution: r.data?.attribution ?? null,
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS936: Creatomate chi render ANH source chu <=480px
// (1 credit/anh, worst-case co dinh); video/template/
// webhook/element tai nguyen ngoai DENY truoc mang.
export async function creatomateRenderImage({ source,
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.CREATOMATE_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(source?.elements)
    ? source.elements.map((e) => e?.text).filter((t) => typeof t === 'string')
    : [];
  const g = gate('creatomate', { dataClass, apiKey, texts,
    now, operation: 'render', ...paid });
  if (!g.ok) return g;
  const els = source.elements;
  if (!['png', 'jpg'].includes(source.output_format)
      || !Number.isInteger(source.width) || source.width < 16
      || source.width > 480 || !Number.isInteger(source.height)
      || source.height < 16 || source.height > 480
      || els.length < 1 || els.length > 20
      || els.some((e) => e?.type !== 'text'
        || typeof e.text !== 'string' || !e.text.trim()
        || [...e.text].length > 500
        || Object.keys(e).some((k) => !['type', 'text', 'font_size',
          'fill_color', 'x', 'y', 'width', 'height'].includes(k)))) {
    return { ok: false, reason: 'CREATOMATE_INPUT_INVALID' };
  }
  const res = await reserveWorst('creatomate', g.cat,
    { ledgerPath, ledgerInit, now, model: 'image-render',
      stage: 'render', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('creatomate', '/v2/renders', { source },
    { apiKey, fetchFn, timeoutMs: 60000 });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  const item = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!item?.id || !item?.status) {
    return { ok: false, reason: 'CREATOMATE_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('creatomate', res, 1);
  return { ok: true, provider: 'creatomate', render_id: item.id,
    render_status: item.status, url: item.url ?? null,
    cost_usd: 0, cost_class: 'GIFTED',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS936: Browserless chi /content trang https cong khai,
// reserve 4 units (tran phien free 2 phut); captcha/proxy/
// unblock/function/dang nhap khong co duong vao o ham nay.
export async function browserlessContent({ url,
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.BROWSERLESS_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('browserless', { dataClass, apiKey,
    texts: typeof url === 'string' && url ? [url] : [],
    now, operation: 'content', ...paid });
  if (!g.ok) return g;
  if (!publicHttpsUrl(url)) {
    return { ok: false, reason: 'BROWSERLESS_URL_DENIED' };
  }
  const res = await reserveWorst('browserless', g.cat,
    { ledgerPath, ledgerInit, now, model: 'content',
      stage: 'content', worst: 4 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('browserless', '/content', { url },
    { apiKey, fetchFn, timeoutMs: 120000, rawText: true });
  if (!r.ok) return { ...r, quota_reserved_worst: 4,
    quota_settled: false, paid_fallback: false };
  const html = r.data?.text;
  if (typeof html !== 'string' || !html) {
    return { ok: false, reason: 'BROWSERLESS_RESPONSE_INVALID',
      quota_reserved_worst: 4, quota_settled: false };
  }
  const st = await settleActual('browserless', res, 4);
  return { ok: true, provider: 'browserless', html,
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS936: Zilliz chi doc: describe cluster (control plane)
// + list collections (data plane serverless). Ghi/xoa/
// search du lieu DENY o ban nay; host data plane chi dang
// *.serverless.*.cloud.zilliz.com.
export async function zillizDescribeCluster({ clusterId,
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.ZILLIZ_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('zilliz', { dataClass, apiKey,
    texts: typeof clusterId === 'string' && clusterId ? [clusterId] : [],
    now, operation: 'describe', ...paid });
  if (!g.ok) return g;
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(clusterId)) {
    return { ok: false, reason: 'ZILLIZ_INPUT_INVALID' };
  }
  const res = await reserveWorst('zilliz', g.cat,
    { ledgerPath, ledgerInit, now, model: 'free-cluster',
      stage: 'describe', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('zilliz', `/v2/clusters/${clusterId}`,
    undefined, { apiKey, fetchFn, method: 'GET', timeoutMs: 30000 });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  const d = r.data?.data;
  if (r.data?.code !== 0 || !d?.clusterId) {
    return { ok: false, reason: 'ZILLIZ_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('zilliz', res, 1);
  return { ok: true, provider: 'zilliz', cluster_id: d.clusterId,
    cluster_status: d.status ?? null, plan: d.plan ?? null,
    endpoint: d.connectAddress ?? null,
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}
export async function zillizListCollections({ clusterEndpoint,
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.ZILLIZ_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('zilliz', { dataClass, apiKey,
    texts: typeof clusterEndpoint === 'string' && clusterEndpoint
      ? [clusterEndpoint] : [],
    now, operation: 'list-collections', ...paid });
  if (!g.ok) return g;
  const m = String(clusterEndpoint).match(
    /^https:\/\/([a-z0-9-]+\.serverless\.[a-z0-9-]+\.cloud\.zilliz\.com)$/);
  if (!m) return { ok: false, reason: 'ZILLIZ_INPUT_INVALID' };
  const res = await reserveWorst('zilliz', g.cat,
    { ledgerPath, ledgerInit, now, model: 'free-cluster',
      stage: 'list-collections', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('zilliz', '/v2/vectordb/collections/list', {},
    { apiKey, fetchFn, timeoutMs: 30000, host: m[1] });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (r.data?.code !== 0 || !Array.isArray(r.data?.data)) {
    return { ok: false, reason: 'ZILLIZ_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('zilliz', res, 1);
  return { ok: true, provider: 'zilliz',
    collections: r.data.data.map(String),
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}


// WS943: Neon chi ping SELECT 1 co dinh qua HTTP SQL (doc,
// khong ghi/xoa/DDL); host suy tu connection string local
// chi dang *.aws.neon.tech, chuoi ket noi khong vao ket qua.
export async function neonPing({ ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.NEON_DATABASE_URL,
  fetchFn, now, ...paid } = {}) {
  const g = gate('neon', { dataClass, apiKey, texts: ['select 1'],
    now, operation: 'ping', ...paid });
  if (!g.ok) return g;
  let host;
  try {
    const u = new URL(apiKey);
    if (!/^postgres(ql)?:$/.test(u.protocol)
        || !/^ep-[a-z0-9-]+(\.[a-z0-9-]+)*\.aws\.neon\.tech$/.test(u.hostname)) {
      return { ok: false, reason: 'NEON_INPUT_INVALID' };
    }
    host = u.hostname;
  } catch { return { ok: false, reason: 'NEON_INPUT_INVALID' }; }
  const res = await reserveWorst('neon', g.cat,
    { ledgerPath, ledgerInit, now, model: 'postgres-select-1',
      stage: 'ping', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('neon', '/sql',
    { query: 'SELECT 1 AS ok', params: [] },
    { apiKey, fetchFn, timeoutMs: 60000, host,
      authHeader: 'Neon-Connection-String' });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (r.data?.rows?.[0]?.ok !== 1) {
    return { ok: false, reason: 'NEON_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('neon', res, 1);
  return { ok: true, provider: 'neon', ping: 'select-1',
    region: host.split('.').slice(-4).join('.'),
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS943: Healthchecks chi ping dung check da tao (GET
// hc-ping.com/<uuid>); ping URL la bi mat local, khong vao
// ket qua/log. Tao/xoa check DENY o ban nay.
export async function healthchecksPing({ ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.HEALTHCHECKS_PING_URL,
  fetchFn, now, ...paid } = {}) {
  const g = gate('healthchecks', { dataClass, apiKey,
    texts: ['ping'], now, operation: 'ping', ...paid });
  if (!g.ok) return g;
  let id;
  try {
    const u = new URL(apiKey);
    const m = u.pathname.match(
      /^\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
    if (u.protocol !== 'https:' || u.hostname !== 'hc-ping.com' || !m) {
      return { ok: false, reason: 'HEALTHCHECKS_INPUT_INVALID' };
    }
    id = m[1];
  } catch { return { ok: false, reason: 'HEALTHCHECKS_INPUT_INVALID' }; }
  const res = await reserveWorst('healthchecks', g.cat,
    { ledgerPath, ledgerInit, now, model: 'ping',
      stage: 'ping', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('healthchecks', `/${id}`, undefined,
    { apiKey, fetchFn, method: 'GET', timeoutMs: 30000,
      noAuth: true, rawText: true });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (!String(r.data?.text || '').startsWith('OK')) {
    return { ok: false, reason: 'HEALTHCHECKS_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('healthchecks', res, 1);
  return { ok: true, provider: 'healthchecks', ping: 'OK',
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS943: Better Stack chi doc danh sach monitor, tra so
// luong + trang thai/loai (khong ten/URL rieng); ghi/xoa,
// logs/traces PAYG, responder DENY o ban nay.
export async function betterstackListMonitors({ ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.BETTERSTACK_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const g = gate('betterstack', { dataClass, apiKey,
    texts: ['monitors'], now, operation: 'list-monitors', ...paid });
  if (!g.ok) return g;
  const res = await reserveWorst('betterstack', g.cat,
    { ledgerPath, ledgerInit, now, model: 'monitors-list',
      stage: 'list-monitors', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('betterstack', '/api/v2/monitors', undefined,
    { apiKey, fetchFn, method: 'GET', timeoutMs: 30000 });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (!Array.isArray(r.data?.data)) {
    return { ok: false, reason: 'BETTERSTACK_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('betterstack', res, 1);
  return { ok: true, provider: 'betterstack',
    monitor_count: r.data.data.length,
    statuses: r.data.data.map((m) => m.attributes?.status ?? null),
    types: r.data.data.map((m) => m.attributes?.monitor_type ?? null),
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS943: Cartesia chi TTS sonic-3 (1 credit/ky tu, reserve
// dung so ky tu); voice agent/clone/STT DENY. Free khong
// thuong mai, chi noi dung cong khai/da loc.
export async function cartesiaTts({ text, voiceId,
  language = 'vi', model = 'sonic-3', ledgerPath,
  ledgerInit = false, dataClass = 'public',
  apiKey = process.env.CARTESIA_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const g = gate('cartesia', { dataClass, apiKey,
    texts: typeof text === 'string' && text ? [text] : [],
    now, operation: 'tts', ...paid });
  if (!g.ok) return g;
  const chars = [...text].length;
  if (model !== 'sonic-3' || !['vi', 'en'].includes(language)
      || chars > 2000
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        .test(String(voiceId || ''))) {
    return { ok: false, reason: 'CARTESIA_INPUT_INVALID' };
  }
  const res = await reserveWorst('cartesia', g.cat,
    { ledgerPath, ledgerInit, now, model,
      stage: 'tts', worst: chars });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('cartesia', '/tts/bytes',
    { model_id: model, transcript: text,
      voice: { mode: 'id', id: voiceId }, language,
      output_format: { container: 'wav', encoding: 'pcm_s16le',
        sample_rate: 44100 } },
    { apiKey, fetchFn, timeoutMs: 60000, authHeader: 'X-API-Key',
      extraHeaders: { 'Cartesia-Version': '2025-04-16' },
      rawBytes: true });
  if (!r.ok) return { ...r, quota_reserved_worst: chars,
    quota_settled: false, paid_fallback: false };
  const b64 = r.data?.bytes_base64;
  if (typeof b64 !== 'string'
      || Buffer.from(b64.slice(0, 16), 'base64').toString('latin1')
        .slice(0, 4) !== 'RIFF') {
    return { ok: false, reason: 'CARTESIA_RESPONSE_INVALID',
      quota_reserved_worst: chars, quota_settled: false };
  }
  const st = await settleActual('cartesia', res, chars);
  return { ok: true, provider: 'cartesia', model, language,
    audio_base64: b64, audio_format: 'wav',
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

// WS947: OnlineCompiler chi chay code cong khai/da loc qua
// POST /api/run-code-sync/ (1 run/luot, reserve 1). Allowlist
// compiler hep; run-tests/judge/MCP/widget/async callback/
// files/args/memory_limit DENY truoc mang. Code/output luu
// trong lich su chay cua tai khoan nen private/secret DENY
// o gate. Tran noi bo 80.000/100.000 runs/thang + 48/phut
// trong tien trinh (80% cua 60/phut); vuot han phia provider
// la HTTP 429 khong charge, khong paid fallback.
const ONLINECOMPILER_RUN_TIMES = [];
export async function onlinecompilerRunCode({ code, input = '',
  compiler = 'python-3.14', ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.ONLINECOMPILER_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const texts = typeof code === 'string' && code
    ? [code, ...(input ? [String(input)] : [])] : [];
  const g = gate('onlinecompiler', { dataClass, apiKey, texts,
    now, operation: 'run-code', ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(compiler)
      || typeof input !== 'string'
      || byteLen(code) > 65536 || byteLen(input) > 65536
      || ['files', 'args', 'memory_limit', 'memoryLimit',
        'callback', 'tests', 'suite'].some((k) => paid[k] !== undefined)) {
    return { ok: false, reason: 'ONLINECOMPILER_INPUT_INVALID' };
  }
  const t = now ?? Date.now();
  while (ONLINECOMPILER_RUN_TIMES.length
      && t - ONLINECOMPILER_RUN_TIMES[0] >= 60000) {
    ONLINECOMPILER_RUN_TIMES.shift();
  }
  if (ONLINECOMPILER_RUN_TIMES.length >= 48) {
    return { ok: false, reason: 'ONLINECOMPILER_RATE_LIMITED',
      stop_provider: true, paid_fallback: false, ...g.meta };
  }
  const res = await reserveWorst('onlinecompiler', g.cat,
    { ledgerPath, ledgerInit, now, model: compiler,
      stage: 'run-code', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  ONLINECOMPILER_RUN_TIMES.push(t);
  const r = await call('onlinecompiler', '/api/run-code-sync/',
    { compiler, code, input },
    { apiKey, fetchFn, timeoutMs: 60000,
      authHeader: 'Authorization' });
  if (!r.ok) return { ...r, quota_reserved_worst: 1,
    quota_settled: false, paid_fallback: false };
  if (typeof r.data?.output !== 'string'
      || !Number.isInteger(r.data?.exit_code)) {
    return { ok: false, reason: 'ONLINECOMPILER_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('onlinecompiler', res, 1);
  return { ok: true, provider: 'onlinecompiler', compiler,
    output: r.data.output.slice(0, 65536),
    error: String(r.data.error || '').slice(0, 65536),
    run_status: r.data.status ?? null,
    exit_code: r.data.exit_code,
    time_seconds: r.data.time ?? null,
    memory_kb: r.data.memory ?? null,
    truncated: r.data.truncated === true,
    cost_usd: 0, cost_class: 'FREE',
    classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status,
    paid_fallback: false };
}

export async function sambanovaChat({ messages, model = 'gpt-oss-120b', purpose = 'plan',
  maxTokens = 1024, usedRequestsToday = 0, usedTokensToday = 0,
  ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.SAMBANOVA_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('sambanova', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) return { ok: false, reason: 'SAMBANOVA_MODEL_DENIED', model };
  if (!['plan', 'review'].includes(purpose)) return { ok: false, reason: 'SAMBANOVA_PURPOSE_DENIED' };
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'SAMBANOVA_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'SAMBANOVA_INPUT_INVALID' };
  }
  // Worst-case: prompt tinh 1 token/byte + max_tokens; san 10k/req
  // de ledger 1 chieu chan ca 16 req/ngay (16x10k = tran 160k).
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  if (Number(usedRequestsToday) >= 16 || Number(usedTokensToday) + worst > 160_000) {
    return { ok: false, reason: 'SAMBANOVA_FREE_CAP_REACHED', model };
  }
  const res = await reserveWorst('sambanova', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('sambanova', '/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'SAMBANOVA_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('sambanova', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'sambanova', model, content,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function zaiChat({ messages, model = 'glm-4.5-flash', purpose = 'plan',
  maxTokens = 1024, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.ZAI_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('zai', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) return { ok: false, reason: 'ZAI_MODEL_DENIED', model };
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'ZAI_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'ZAI_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'ZAI_INPUT_INVALID' };
  }
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  const res = await reserveWorst('zai', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('zai', '/api/paas/v4/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false,
      thinking: { type: 'disabled' } }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'ZAI_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('zai', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'zai', model, content,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

// WS903: Gonka Broker FREE thang (SMS, khong the, free tieu
// truoc paid). Allowlist 3 model mo; GPT/Claude/model khac tra
// phi tren cung key -> DENY truoc mang. edison_p0: thieu xac
// nhan khong nap tien/PAYG thi DENY (khong API so du de tu kiem
// tra paid balance). Tran 800k token/thang reserve worst-case.
export async function gonkaChat({ messages,
  model = 'deepseek-ai/DeepSeek-V4-Flash-0731', purpose = 'plan',
  maxTokens = 1024, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.GONKABROKER_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('gonkabroker', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) {
    return { ok: false, reason: 'GONKABROKER_MODEL_DENIED', model };
  }
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'GONKABROKER_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'GONKABROKER_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'GONKABROKER_INPUT_INVALID' };
  }
  const worst = Math.max(1000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  const res = await reserveWorst('gonkabroker', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('gonkabroker', '/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false },
    { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'GONKABROKER_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('gonkabroker', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(1000, usage) : null);
  return { ok: true, provider: 'gonkabroker', model, content,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function anubisChat({ messages, model = 'qwen/qwen3-coder-plus',
  purpose = 'plan', maxTokens = 1024, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.ANUBIS_API_KEY, fetchFn, now,
  ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('anubis', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) {
    return { ok: false, reason: 'ANUBIS_MODEL_DENIED', model };
  }
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'ANUBIS_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'ANUBIS_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'ANUBIS_INPUT_INVALID' };
  }
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  const res = await reserveWorst('anubis', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('anubis', '/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false },
    { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'ANUBIS_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('anubis', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'anubis', model, content,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

// WS911: Routeway, allowlist DUY NHAT 6 model duoi :free do that
// 2026-12-26 (pricing 0); model khong hau to :free la PAYG nen
// DENY truoc mang. edison_p0 trong catalog -> gate bat buoc xac
// nhan khong nap tien/so du PAYG con han (routeFreeProvider/Auto),
// thieu thi DENY 0 request. Tran dung chung 200 req/ngay nen
// ledger shared_daily_cap, san worst-case 10k token/req.
export async function routewayChat({ messages, model = 'gemma-4-26b-a4b-it-chimerax:free',
  purpose = 'plan', maxTokens = 1024, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.ROUTEWAY_API_KEY, fetchFn, now,
  ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('routeway', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model) || !model.endsWith(':free')) {
    return { ok: false, reason: 'ROUTEWAY_MODEL_DENIED', model };
  }
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'ROUTEWAY_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'ROUTEWAY_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'ROUTEWAY_INPUT_INVALID' };
  }
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  const res = await reserveWorst('routeway', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('routeway', '/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false },
    { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'ROUTEWAY_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('routeway', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'routeway', model, content,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}


// WS904: FPT AI Factory, allowlist DUY NHAT GLM-5.4 ($0.00/$0.00
// bang gia chinh thuc); Z.ai:GLM-5.4 ($1.40/$4.40) va moi model
// khac DENY truoc mang. edison_p0 trong catalog -> gate bat buoc
// paymentStateConfirmed (xac nhan khong nap tien/PAYG con han qua
// routeFreeProvider/Auto), thieu thi DENY 0 request. Verify that
// ~110s/lan nen timeout rieng 180s; response model co the ghi
// GLM-5.3 (khong tu choi, ghi lai response_model de doi chieu).
export async function fptChat({ messages, model = 'GLM-5.4', purpose = 'plan',
  maxTokens = 1024, ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.FPT_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('fpt', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) return { ok: false, reason: 'FPT_MODEL_DENIED', model };
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'FPT_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'FPT_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'FPT_INPUT_INVALID' };
  }
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  const res = await reserveWorst('fpt', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('fpt', '/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false },
    { apiKey, fetchFn, timeoutMs: 180_000 });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'FPT_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('fpt', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'fpt', model, content,
    response_model: typeof r.data?.model === 'string' ? r.data.model : null,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

// WS906: CodeRouter TokenWatt promo, allowlist DUY NHAT 5 model
// tokenwatt goi dung ten (smart routing/auto/model tra phi DENY
// truoc mang). edison_p0 trong catalog -> gate bat buoc
// paymentStateConfirmed (xac nhan khong prepaid credit/PAYG con
// han qua routeFreeProvider/Auto), thieu thi DENY 0 request: co
// prepaid credit thi qua 100 req/ngay dung chung Direct mode bi
// tinh gia list. Tran noi bo 80 req + 800k token/ngay DUNG CHUNG
// 5 model (shared_daily_cap -> 1 ledger/ngay, san 10k/req nen
// ledger 1 chieu chan ca so req). Sau 2027-01-06T00:00:00Z gate
// DENY cung (recheck_by = het promo, gia list sau do). Response
// phai co header x-coderouter-cost dung 0 + promo tokenwatt-free
// + model header (neu co) trong allowlist, khong thi coi la
// paid guard fail-closed, khong settle hoan quota.
export async function coderouterChat({ messages, model = 'tokenwatt-qwen3.8-27b-opencode',
  purpose = 'plan', maxTokens = 1024, usedRequestsToday = 0, usedTokensToday = 0,
  ledgerPath, ledgerInit = false,
  dataClass = 'public', apiKey = process.env.CODEROUTER_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = Array.isArray(messages) ? messages.map((m) => m?.content) : [];
  const g = gate('coderouter', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (!g.cat.models.includes(model)) return { ok: false, reason: 'CODEROUTER_MODEL_DENIED', model };
  if (!['plan', 'review', 'code', 'small'].includes(purpose)) {
    return { ok: false, reason: 'CODEROUTER_PURPOSE_DENIED' };
  }
  if (messages.some((m) => !['system', 'user', 'assistant'].includes(m?.role))) {
    return { ok: false, reason: 'CODEROUTER_INPUT_INVALID' };
  }
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 4096) {
    return { ok: false, reason: 'CODEROUTER_INPUT_INVALID' };
  }
  const worst = Math.max(10_000,
    texts.reduce((a, t) => a + byteLen(t), 0) + maxTokens);
  if (Number(usedRequestsToday) >= 80 || Number(usedTokensToday) + worst > 800_000) {
    return { ok: false, reason: 'CODEROUTER_FREE_CAP_REACHED', model };
  }
  const res = await reserveWorst('coderouter', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: purpose, worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('coderouter', '/api/v1/chat/completions',
    { model, messages, max_tokens: maxTokens, stream: false }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const rh = r.response_headers || {};
  const costRaw = rh['x-coderouter-cost'];
  const headerModel = rh['x-coderouter-model'];
  if (costRaw === undefined || Number(costRaw) !== 0
      || rh['x-coderouter-promo'] !== 'tokenwatt-free'
      || (headerModel !== undefined && !g.cat.models.includes(headerModel))) {
    return { ok: false, reason: 'CODEROUTER_PAID_COST_DENIED',
      auto_disable: true, stop_provider: true, paid_fallback: false,
      quota_reserved_worst: worst, quota_settled: false, ...g.meta };
  }
  const content = r.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content) {
    return { ok: false, reason: 'CODEROUTER_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('coderouter', res,
    Number.isInteger(usage) && usage > 0 ? Math.max(10_000, usage) : null);
  return { ok: true, provider: 'coderouter', model, content,
    response_model: typeof r.data?.model === 'string' ? r.data.model : null,
    promo: rh['x-coderouter-promo'], cost_header_usd: 0,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'TRIAL', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function tavilySearch({ query, searchDepth = 'basic', maxResults = 5,
  usedCreditsThisMonth = 0, ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.TAVILY_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('tavily', { dataClass, apiKey, texts: [query], now, ...paid });
  if (!g.ok) return g;
  if (searchDepth !== 'basic') return { ok: false, reason: 'TAVILY_DEPTH_DENIED' };
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 5) {
    return { ok: false, reason: 'TAVILY_INPUT_INVALID' };
  }
  if (Number(usedCreditsThisMonth) >= 800) return { ok: false, reason: 'TAVILY_FREE_CAP_REACHED' };
  const res = await reserveWorst('tavily', g.cat,
    { ledgerPath, ledgerInit, now, model: 'search-basic', stage: 'search', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('tavily', '/search', { query, search_depth: 'basic',
    max_results: maxResults, include_answer: false, include_raw_content: false },
    { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: 1, quota_settled: false };
  const results = (r.data?.results || []).map((x) => ({
    title: x.title, url: x.url, content: x.content, score: x.score }));
  if (!results.length) return { ok: false, reason: 'TAVILY_RESPONSE_INVALID',
    quota_reserved_worst: 1, quota_settled: false };
  const st = await settleActual('tavily', res, 1);
  return { ok: true, provider: 'tavily', results, credits: 1,
    cost_usd: 0, cost_class: 'FREE', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

// WS890: Tavily keyless cho nguoi dung cuoi (Ethan 2026-12-25):
// khong tai khoan/key/the, chi /search basic nhe, tran mien phi
// khong cong bo (exploration/light use). /extract DEFER (chua chac
// chong SSRF duong fetch hien co), /crawl/map/research can key.
// Cam x402/tra tien/PAYG, retry vong lap, xoay IP/ne tran.
export async function tavilyKeylessSearch({ query, maxResults = 5,
  dataClass = 'public', fetchFn, now, ...paid } = {}) {
  const g = gate('tavily', { dataClass, keyless: true, texts: [query], now, ...paid });
  if (!g.ok) return { ...g, keyless: true };
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 5) {
    return { ok: false, reason: 'TAVILY_INPUT_INVALID', keyless: true };
  }
  const r = await call('tavily', '/search', { query, search_depth: 'basic',
    max_results: maxResults, include_answer: false, include_raw_content: false },
    { fetchFn, keyless: true });
  if (!r.ok) {
    return { ...r, keyless: true, paid_fallback: false,
      notice: r.status === 429
        ? 'Nguồn tìm kiếm miễn phí không cần đăng ký đã chạm trần nhẹ lúc này. '
          + 'Bạn chờ ít phút, hoặc tạo key Tavily miễn phí (1.000 lượt/tháng, không cần thẻ) '
          + 'rồi nhập vào CAI để tìm tiếp. CAI không trả tiền thay bạn.'
        : 'Nguồn tìm kiếm miễn phí chưa trả lời được, CAI không chuyển sang dịch vụ trả phí.' };
  }
  const results = (r.data?.results || []).map((x) => ({
    title: x.title, url: x.url, content: x.content, score: x.score }));
  if (!results.length) return { ok: false, reason: 'TAVILY_RESPONSE_INVALID', keyless: true };
  return { ok: true, provider: 'tavily', keyless: true, results, credits: 0,
    cost_usd: 0, cost_class: 'FREE', classification: 'FREE_KEYLESS_LIGHT',
    routed_via: 'tavily:FREE_KEYLESS_LIGHT', status: r.status };
}

export async function cohereEmbed({ texts, model = 'embed-v4.0', inputType = 'search_document',
  use = 'prototype', usedCallsThisMonth = 0, ledgerPath, ledgerInit = false,
  dataClass = 'public',
  apiKey = process.env.COHERE_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('cohere', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (model !== 'embed-v4.0') return { ok: false, reason: 'COHERE_MODEL_DENIED', model };
  if (use !== 'prototype') return { ok: false, reason: 'COHERE_USE_DENIED' };
  if (!['search_document', 'search_query'].includes(inputType)) {
    return { ok: false, reason: 'COHERE_INPUT_INVALID' };
  }
  if (Number(usedCallsThisMonth) >= 800) return { ok: false, reason: 'COHERE_FREE_CAP_REACHED' };
  const res = await reserveWorst('cohere', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'embed', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('cohere', '/v2/embed', { model, texts, input_type: inputType,
    embedding_types: ['float'] }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: 1, quota_settled: false };
  const embeddings = r.data?.embeddings?.float;
  if (!Array.isArray(embeddings) || embeddings.length !== texts.length) {
    return { ok: false, reason: 'COHERE_RESPONSE_INVALID',
      quota_reserved_worst: 1, quota_settled: false };
  }
  const st = await settleActual('cohere', res, 1);
  return { ok: true, provider: 'cohere', model, embeddings, dims: embeddings[0].length,
    cost_usd: 0, cost_class: 'TRIAL', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function cohereRerank({ query, documents, model = 'rerank-v3.5', topN,
  use = 'prototype', usedCallsThisMonth = 0, ledgerPath, ledgerInit = false,
  dataClass = 'public',
  apiKey = process.env.COHERE_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = [query, ...(Array.isArray(documents) ? documents : [])];
  const g = gate('cohere', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (model !== 'rerank-v3.5') return { ok: false, reason: 'COHERE_MODEL_DENIED', model };
  if (use !== 'prototype') return { ok: false, reason: 'COHERE_USE_DENIED' };
  if (Number(usedCallsThisMonth) >= 800) return { ok: false, reason: 'COHERE_FREE_CAP_REACHED' };
  const res = await reserveWorst('cohere', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'rerank', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('cohere', '/v2/rerank', { model, query, documents,
    ...(topN ? { top_n: Math.min(topN, documents.length) } : {}) }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: 1, quota_settled: false };
  const results = (r.data?.results || []).map((x) => ({
    index: x.index, relevance_score: x.relevance_score }));
  if (!results.length) return { ok: false, reason: 'COHERE_RESPONSE_INVALID',
    quota_reserved_worst: 1, quota_settled: false };
  const st = await settleActual('cohere', res, 1);
  return { ok: true, provider: 'cohere', model, results,
    cost_usd: 0, cost_class: 'TRIAL', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function exaSearch({ query, type = 'lite', numResults = 5,
  usedSearchesThisMonth = 0, ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.EXA_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('exa', { dataClass, apiKey, texts: [query], now, ...paid });
  if (!g.ok) return g;
  if (type !== 'lite') return { ok: false, reason: 'EXA_TYPE_DENIED' };
  if (!Number.isInteger(numResults) || numResults < 1 || numResults > 10) {
    return { ok: false, reason: 'EXA_INPUT_INVALID' };
  }
  if (Number(usedSearchesThisMonth) >= 2000) return { ok: false, reason: 'EXA_FREE_CAP_REACHED' };
  const res = await reserveWorst('exa', g.cat,
    { ledgerPath, ledgerInit, now, model: 'search-lite', stage: 'search', worst: 1 });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('exa', '/search', { query, type: 'lite', numResults,
    contents: { highlights: true } }, { apiKey, fetchFn, authHeader: 'x-api-key' });
  if (!r.ok) return { ...r, quota_reserved_worst: 1, quota_settled: false };
  const results = (r.data?.results || []).map((x) => ({
    title: x.title, url: x.url, highlights: x.highlights || [] }));
  if (!results.length) return { ok: false, reason: 'EXA_RESPONSE_INVALID',
    quota_reserved_worst: 1, quota_settled: false };
  const st = await settleActual('exa', res, 1);
  return { ok: true, provider: 'exa', results,
    cost_usd: 0, cost_class: 'GIFTED', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function jinaEmbed({ texts, model = 'jina-embeddings-v5-text-small',
  task = 'retrieval.passage', usedTokens = 0, use = 'noncommercial',
  ledgerPath, ledgerInit = false, dataClass = 'public',
  apiKey = process.env.JINA_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('jina', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (model !== 'jina-embeddings-v5-text-small') return { ok: false, reason: 'JINA_MODEL_DENIED', model };
  if (!['retrieval.passage', 'retrieval.query'].includes(task)) {
    return { ok: false, reason: 'JINA_INPUT_INVALID' };
  }
  if (use !== 'noncommercial') return { ok: false, reason: 'JINA_USE_DENIED' };
  const worst = Math.max(1, texts.reduce((a, t) => a + byteLen(t), 0));
  if (Number(usedTokens) + worst > 9_500_000) return { ok: false, reason: 'JINA_FREE_CAP_REACHED' };
  const res = await reserveWorst('jina', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'embed', worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('jina', '/v1/embeddings', { model, task, input: texts }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const embeddings = [...(r.data?.data || [])].sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
  if (embeddings.length !== texts.length || embeddings.some((e) => !Array.isArray(e) || !e.length)) {
    return { ok: false, reason: 'JINA_RESPONSE_INVALID',
      quota_reserved_worst: worst, quota_settled: false };
  }
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('jina', res,
    Number.isInteger(usage) && usage > 0 ? usage : null);
  return { ok: true, provider: 'jina', model, embeddings, dims: embeddings[0].length,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'GIFTED', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

export async function jinaRerank({ query, documents, model = 'jina-reranker-v3.5',
  usedTokens = 0, use = 'noncommercial', ledgerPath, ledgerInit = false,
  dataClass = 'public',
  apiKey = process.env.JINA_API_KEY, fetchFn, now, ...paid } = {}) {
  const texts = [query, ...(Array.isArray(documents) ? documents : [])];
  const g = gate('jina', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  if (model !== 'jina-reranker-v3.5') return { ok: false, reason: 'JINA_MODEL_DENIED', model };
  if (use !== 'noncommercial') return { ok: false, reason: 'JINA_USE_DENIED' };
  const worst = Math.max(1, texts.reduce((a, t) => a + byteLen(t), 0));
  if (Number(usedTokens) + worst > 9_500_000) return { ok: false, reason: 'JINA_FREE_CAP_REACHED' };
  const res = await reserveWorst('jina', g.cat,
    { ledgerPath, ledgerInit, now, model, stage: 'rerank', worst });
  if (!res.ok) return { ...res, ...g.meta };
  const r = await call('jina', '/v1/rerank', { model, query, documents }, { apiKey, fetchFn });
  if (!r.ok) return { ...r, quota_reserved_worst: worst, quota_settled: false };
  const results = [...(r.data?.results || [])]
    .map((x) => ({ index: x.index, relevance_score: x.relevance_score }))
    .sort((a, b) => b.relevance_score - a.relevance_score);
  if (!results.length) return { ok: false, reason: 'JINA_RESPONSE_INVALID',
    quota_reserved_worst: worst, quota_settled: false };
  const usage = Number(r.data?.usage?.total_tokens);
  const st = await settleActual('jina', res,
    Number.isInteger(usage) && usage > 0 ? usage : null);
  return { ok: true, provider: 'jina', model, results,
    tokens: Number(r.data?.usage?.total_tokens || 0),
    cost_usd: 0, cost_class: 'GIFTED', classification: g.cat.classification,
    routed_via: g.meta.routed_via, ...st, status: r.status };
}

// WS865: LangSearch/Duang/Serper/Firecrawl — cung gate ZERO-PAYMENT.
export async function langsearchSearch({ query, count = 5, usedRequestsToday = 0,
  contents, dataClass = 'public', apiKey = process.env.LANGSEARCH_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const g = gate('langsearch', { dataClass, apiKey, texts: [query], now, ...paid });
  if (!g.ok) return g;
  if (contents !== undefined) return { ok: false, reason: 'LANGSEARCH_CONTENTS_DENIED' };
  if (!Number.isInteger(count) || count < 1 || count > 5) {
    return { ok: false, reason: 'LANGSEARCH_INPUT_INVALID' };
  }
  if (Number(usedRequestsToday) >= 100) return { ok: false, reason: 'LANGSEARCH_FREE_CAP_REACHED' };
  const r = await call('langsearch', '/v1/web-search', { query, count }, { apiKey, fetchFn });
  if (!r.ok) return r;
  const results = (r.data?.data?.webPages?.value || []).map((x) => ({
    title: x.name, url: x.url, snippet: x.snippet }));
  if (!results.length) return { ok: false, reason: 'LANGSEARCH_RESPONSE_INVALID' };
  return { ok: true, provider: 'langsearch', results,
    tokens: Number(r.data?.usage?.input_tokens || 0) + Number(r.data?.usage?.output_tokens || 0),
    cost_usd: 0, cost_class: 'FREE', status: r.status };
}

export async function duangMcp({ tool = 'discover', args = {}, usedUsd = 0,
  dataClass = 'public', apiKey = process.env.DUANG_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const texts = [JSON.stringify(args ?? {})];
  const g = gate('duang', { dataClass, apiKey, texts, now, ...paid });
  if (!g.ok) return g;
  // Chi kham pha/inspect (khong dot credit); call data tra phi theo
  // capability chua co tran worst-case nen DENY (Edison WS864 gate).
  if (!['initialize', 'tools/list', 'discover', 'inspect'].includes(tool)) {
    return { ok: false, reason: 'DUANG_TOOL_DENIED', tool };
  }
  if (Number(usedUsd) >= 0.8) return { ok: false, reason: 'DUANG_FREE_CAP_REACHED' };
  const payload = tool === 'initialize'
    ? { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-03-26', capabilities: {},
        clientInfo: { name: 'cai', version: '1' } } }
    : tool === 'tools/list'
      ? { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
      : { jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: tool, arguments: args } };
  const r = await call('duang', '/mcp', payload,
    { apiKey, fetchFn, accept: 'application/json, text/event-stream' });
  if (!r.ok) return r;
  if (r.data?.error) return { ok: false, reason: 'DUANG_MCP_ERROR', status: r.status };
  return { ok: true, provider: 'duang', tool, result: r.data?.result ?? null,
    cost_usd: 0, cost_class: 'GIFTED', status: r.status };
}

export async function serperSearch({ query, num = 10, usedCredits = 0, endpoint = 'search',
  dataClass = 'public', apiKey = process.env.SERPER_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const g = gate('serper', { dataClass, apiKey, texts: [query], now, ...paid });
  if (!g.ok) return g;
  if (endpoint !== 'search') return { ok: false, reason: 'SERPER_ENDPOINT_DENIED', endpoint };
  if (!Number.isInteger(num) || num < 1 || num > 10) {
    return { ok: false, reason: 'SERPER_INPUT_INVALID' };
  }
  if (Number(usedCredits) >= 2000) return { ok: false, reason: 'SERPER_FREE_CAP_REACHED' };
  const r = await call('serper', '/search', { q: query, num },
    { apiKey, fetchFn, authHeader: 'x-api-key' });
  if (!r.ok) return r;
  const results = (r.data?.organic || []).map((x) => ({
    title: x.title, url: x.link, snippet: x.snippet }));
  if (!results.length) return { ok: false, reason: 'SERPER_RESPONSE_INVALID' };
  return { ok: true, provider: 'serper', results,
    credits: Number(r.data?.credits || 1),
    cost_usd: 0, cost_class: 'GIFTED', status: r.status };
}

function publicHttpsUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')
    || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return null;
  if (/[?&](token|api[_-]?key|access_token|signature|sig)=/i.test(u.search)) return null;
  return u;
}

export async function firecrawlScrape({ url, formats = ['markdown'],
  usedCreditsThisMonth = 0, dataClass = 'public',
  apiKey = process.env.FIRECRAWL_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('firecrawl', { dataClass, apiKey, texts: [url], now, ...paid });
  if (!g.ok) return g;
  if (!Array.isArray(formats) || formats.length !== 1 || formats[0] !== 'markdown') {
    return { ok: false, reason: 'FIRECRAWL_FORMAT_DENIED' };
  }
  if (!publicHttpsUrl(url)) return { ok: false, reason: 'FIRECRAWL_URL_DENIED' };
  if (Number(usedCreditsThisMonth) >= 800) return { ok: false, reason: 'FIRECRAWL_FREE_CAP_REACHED' };
  const r = await call('firecrawl', '/v2/scrape',
    { url, formats: ['markdown'], onlyMainContent: true }, { apiKey, fetchFn });
  if (!r.ok) return r;
  const markdown = r.data?.data?.markdown;
  if (typeof markdown !== 'string' || !markdown) {
    return { ok: false, reason: 'FIRECRAWL_RESPONSE_INVALID' };
  }
  return { ok: true, provider: 'firecrawl', markdown,
    credits: Number(r.data?.data?.metadata?.creditsUsed || 1),
    cost_usd: 0, cost_class: 'FREE', status: r.status };
}

export async function firecrawlSearch({ query, limit = 5, usedCreditsThisMonth = 0,
  dataClass = 'public', apiKey = process.env.FIRECRAWL_API_KEY,
  fetchFn, now, ...paid } = {}) {
  const g = gate('firecrawl', { dataClass, apiKey, texts: [query], now, ...paid });
  if (!g.ok) return g;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
    return { ok: false, reason: 'FIRECRAWL_INPUT_INVALID' };
  }
  if (Number(usedCreditsThisMonth) + 2 > 800) return { ok: false, reason: 'FIRECRAWL_FREE_CAP_REACHED' };
  const r = await call('firecrawl', '/v2/search', { query, limit }, { apiKey, fetchFn });
  if (!r.ok) return r;
  const web = r.data?.data?.web || r.data?.data || [];
  const results = (Array.isArray(web) ? web : []).map((x) => ({
    title: x.title, url: x.url, snippet: x.description || x.snippet }));
  if (!results.length) return { ok: false, reason: 'FIRECRAWL_RESPONSE_INVALID' };
  return { ok: true, provider: 'firecrawl', results, credits: 2,
    cost_usd: 0, cost_class: 'FREE', status: r.status };
}

export async function steelScrape({ url, format = ['markdown'],
  useProxy = false, screenshot = false, pdf = false, session = false,
  captcha = false, usedCalls = 0, dataClass = 'public',
  apiKey = process.env.STEEL_API_KEY, fetchFn, now, ...paid } = {}) {
  const g = gate('steel', { dataClass, apiKey, texts: [url], now, ...paid });
  if (!g.ok) return g;
  if (useProxy || screenshot || pdf || session || captcha) {
    return { ok: false, reason: 'STEEL_FEATURE_DENIED' };
  }
  if (!Array.isArray(format) || format.length !== 1 || format[0] !== 'markdown') {
    return { ok: false, reason: 'STEEL_FORMAT_DENIED' };
  }
  if (!publicHttpsUrl(url)) return { ok: false, reason: 'STEEL_URL_DENIED' };
  if (Number(usedCalls) >= 1000) return { ok: false, reason: 'STEEL_FREE_CAP_REACHED' };
  const r = await call('steel', '/v1/scrape',
    { url, format: ['markdown'], useProxy: false, screenshot: false, pdf: false },
    { apiKey, fetchFn, authHeader: 'steel-api-key' });
  if (!r.ok) return r;
  const markdown = r.data?.content?.markdown;
  if (typeof markdown !== 'string' || !markdown) {
    return { ok: false, reason: 'STEEL_RESPONSE_INVALID' };
  }
  return { ok: true, provider: 'steel', markdown,
    title: r.data?.metadata?.title || null,
    page_status: r.data?.metadata?.statusCode || null,
    calls: 1, cost_usd: 0, cost_class: 'GIFTED', status: r.status };
}


// WS907: Freestyle sandbox VM kiem thu. Tao 1 VM mac dinh
// 4 vCPU/8GiB, firewall rong (khong mang ra/vao), TTL +
// maxRunTotal khoa, exec 1 lenh, xoa VM trong finally ke ca
// loi. Reserve worst-case 4 vCPU x maxRunSeconds vao ledger
// thang truoc mang; loi sau khi tao tinh du worst-case.
// Gate edison_p0: thieu xac nhan Free khong the/PAYG thi DENY
// truoc mang (key don le khong chung minh duoc goi Free).
export async function freestyleSandboxTest({ command, timeoutMs = 60000,
  maxRunSeconds = 900, dataClass = 'public', ledgerPath,
  ledgerInit = false, apiKey, fetchFn, now = Date.now(), ...paid } = {}) {
  const g = gate('freestyle', { dataClass, apiKey, texts: [command],
    now, operation: '/v5/vms', ...paid });
  if (!g.ok) return g;
  if (typeof command !== 'string' || command.length > 8000
    || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000
    || !Number.isInteger(maxRunSeconds) || maxRunSeconds < 60
    || maxRunSeconds > 3600) {
    return { ok: false, reason: 'FREESTYLE_INPUT_INVALID' };
  }
  const worst = 4 * maxRunSeconds;
  const res = await reserveWorst('freestyle', g.cat, { ledgerPath,
    ledgerInit, now, model: 'vm-default-4vcpu-8gib',
    stage: 'sandbox-test', worst });
  if (!res.ok) return res;
  const slug = `cai-test-${now.toString(36)}`;
  const startedAt = Date.now();
  const created = await call('freestyle', '/v5/vms', {
    slug, firewall: { rules: [] }, ttlSeconds: maxRunSeconds + 300,
    maxRunTotalSeconds: maxRunSeconds, idleTimeoutSeconds: 300,
    autoDeleteSeconds: 0, automaticRestart: false,
    metadata: { cai: 'ws907', purpose: 'sandbox-test' },
  }, { apiKey, fetchFn, timeoutMs: 60000 });
  if (!created.ok) return { ...created, quota_reserved_worst: worst };
  const vmId = String(created.data?.id || created.data?.vmId || slug);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(vmId)) {
    return { ok: false, reason: 'FREESTYLE_RESPONSE_INVALID',
      quota_reserved_worst: worst };
  }
  let exec; let deleted = false;
  try {
    exec = await call('freestyle', `/v5/vms/${vmId}/exec-await`,
      { command, timeoutMs }, { apiKey, fetchFn, timeoutMs: timeoutMs + 30000 });
  } finally {
    const del = await call('freestyle', `/v5/vms/${vmId}`, undefined,
      { apiKey, fetchFn, timeoutMs: 60000, method: 'DELETE' });
    deleted = del.ok === true || del.status === 404;
  }
  if (!exec.ok) return { ...exec, vm_deleted: deleted,
    quota_reserved_worst: worst };
  const elapsed = Math.max(1, Math.ceil((Date.now() - startedAt) / 1000));
  const settled = await settleActual('freestyle', res,
    Math.min(worst, 4 * elapsed));
  const statusCode = Number.isInteger(exec.data?.statusCode)
    ? exec.data.statusCode : null;
  return { ok: statusCode === 0, provider: 'freestyle', vm_id: vmId,
    vm_deleted: deleted, statusCode,
    stdout: String(exec.data?.stdout ?? '').slice(0, 20000),
    stderr: String(exec.data?.stderr ?? '').slice(0, 20000),
    cost_usd: 0, cost_class: 'FREE', paid_fallback: false, ...settled };
}

// Duong goi that: key tu file local + xac nhan dashboard Free
// khong the/PAYG con han 30 ngay, thieu thi DENY 0 mang.
export async function routeFreestyleSandbox({ command, timeoutMs,
  maxRunSeconds, dataDir, keyDir, apiKey, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'FREESTYLE_LEDGER_REQUIRED',
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider: 'freestyle' });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider: 'freestyle', now });
  let networkCalls = 0;
  const countingFetch = async (...args) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...args);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await freestyleSandboxTest({ command, timeoutMs,
    maxRunSeconds, dataClass, apiKey, fetchFn: countingFetch, now,
    ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false };
}


// WS923: Daytona sandbox kiem thu tu credit tang 200 USD.
// Tao 1 sandbox mac dinh, networkBlockAll (khong mang ra),
// public=false, ttl + autoStop khoa, exec 1 lenh qua toolbox
// proxy chinh thuc, xoa trong finally ke ca loi. Reserve
// worst-case (gia toi da 4 vCPU/8GiB) vao ledger tron doi
// truoc mang; loi sau khi tao tinh du worst-case. Gate
// edison_p0: thieu xac nhan khong the/PAYG thi DENY truoc
// mang (het credit Daytona chuyen PAYG).
export async function daytonaSandboxTest({ command, timeoutMs = 60000,
  maxRunSeconds = 900, dataClass = 'public', ledgerPath,
  ledgerInit = false, apiKey, fetchFn, now = Date.now(), ...paid } = {}) {
  const g = gate('daytona', { dataClass, apiKey, texts: [command],
    now, operation: '/api/sandbox', ...paid });
  if (!g.ok) return g;
  if (typeof command !== 'string' || command.length > 8000
    || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 300000
    || !Number.isInteger(maxRunSeconds) || maxRunSeconds < 60
    || maxRunSeconds > 3600) {
    return { ok: false, reason: 'DAYTONA_INPUT_INVALID' };
  }
  // Worst-case cent-USD: (4*0.0504 + 8*0.0162) USD/gio.
  const worst = Math.max(1, Math.ceil(33.12 * maxRunSeconds / 3600));
  const res = await reserveWorst('daytona', g.cat, { ledgerPath,
    ledgerInit, now, model: 'sandbox-default',
    stage: 'sandbox-test', worst });
  if (!res.ok) return res;
  const startedAt = Date.now();
  const created = await call('daytona', '/api/sandbox', {
    name: `cai-test-${now.toString(36)}`,
    autoStopInterval: Math.max(1, Math.ceil(maxRunSeconds / 60)),
    autoDeleteInterval: 0,
    ttlMinutes: Math.ceil(maxRunSeconds / 60) + 5,
    networkBlockAll: true, public: false,
    labels: { cai: 'ws923', purpose: 'sandbox-test' },
  }, { apiKey, fetchFn, timeoutMs: 60000 });
  if (!created.ok) return { ...created, quota_reserved_worst: worst };
  const id = String(created.data?.id || '');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)) {
    return { ok: false, reason: 'DAYTONA_RESPONSE_INVALID',
      quota_reserved_worst: worst };
  }
  let exec = null; let deleted = false; let state = created.data?.state;
  let proxy = created.data?.toolboxProxyUrl;
  try {
    const doFetch = fetchFn ?? fetch;
    for (let i = 0; i < 30 && state !== 'started'; i += 1) {
      await new Promise((r) => setTimeout(r, 2000));
      const got = await call('daytona', `/api/sandbox/${id}`, undefined,
        { apiKey, fetchFn, timeoutMs: 30000, method: 'GET' });
      if (!got.ok) { exec = got; break; }
      state = got.data?.state; proxy = got.data?.toolboxProxyUrl || proxy;
      if (['error', 'stopped', 'destroyed'].includes(state)) break;
    }
    if (!exec && state === 'started') {
      let proxyUrl;
      try { proxyUrl = new URL(proxy || 'https://proxy.app.daytona.io/toolbox'); }
      catch { proxyUrl = null; }
      if (!proxyUrl || proxyUrl.protocol !== 'https:'
        || proxyUrl.hostname !== 'proxy.app.daytona.io') {
        exec = { ok: false, reason: 'DAYTONA_PROXY_DENIED' };
      } else {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs + 30000);
        try {
          const r = await doFetch(`${proxyUrl.origin}${proxyUrl.pathname.replace(/\/$/, '')}/${id}/process/execute`, {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}` },
            body: JSON.stringify({ command,
              timeout: Math.ceil(timeoutMs / 1000) }),
          });
          const data = await r.json().catch(() => ({}));
          exec = r.ok ? { ok: true, status: r.status, data }
            : { ok: false, reason: r.status === 402
              ? 'DAYTONA_BILLING_DENIED' : 'DAYTONA_HTTP_ERROR',
              status: r.status };
        } catch { exec = { ok: false, reason: 'DAYTONA_NETWORK_ERROR' }; }
        finally { clearTimeout(timer); }
      }
    } else if (!exec) {
      exec = { ok: false, reason: 'DAYTONA_NOT_STARTED', state };
    }
  } finally {
    const del = await call('daytona', `/api/sandbox/${id}`, undefined,
      { apiKey, fetchFn, timeoutMs: 60000, method: 'DELETE' });
    deleted = del.ok === true || del.status === 404;
  }
  if (!exec.ok) return { ...exec, sandbox_deleted: deleted,
    quota_reserved_worst: worst };
  const elapsed = Math.max(1, Math.ceil((Date.now() - startedAt) / 1000));
  const settled = await settleActual('daytona', res,
    Math.min(worst, Math.max(1, Math.ceil(33.12 * elapsed / 3600))));
  const exitCode = Number.isInteger(exec.data?.exitCode)
    ? exec.data.exitCode : null;
  return { ok: exitCode === 0, provider: 'daytona', sandbox_id: id,
    sandbox_deleted: deleted, exitCode,
    stdout: String(exec.data?.result ?? '').slice(0, 20000),
    cost_usd: 0, cost_class: 'GIFTED', paid_fallback: false, ...settled };
}

export async function routeDaytonaSandbox({ command, timeoutMs,
  maxRunSeconds, dataDir, keyDir, apiKey, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'DAYTONA_LEDGER_REQUIRED',
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider: 'daytona' });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider: 'daytona', now });
  let networkCalls = 0;
  const countingFetch = async (...args) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...args);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await daytonaSandboxTest({ command, timeoutMs,
    maxRunSeconds, dataClass, apiKey, fetchFn: countingFetch, now,
    ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false };
}

// WS870: caller that cho routing WS866 (truoc day chi test goi thang
// ham provider, duong chay that chua cap ledgerPath + xac nhan thanh
// toan). EXTEND module nay, khong module moi: caller suy ledgerPath
// ben vung tu dataDir, doc xac nhan "khong the/PAYG tat" nguoi dung
// da xac nhan tren dashboard (file local, het han 30 ngay nhu han
// review dieu khoan), thieu/het han/hong thi DENY truoc mang
// (network_calls=0), khong tu bia xac nhan. Ket qua scrub canary/
// secret + key truoc khi tra ve de log/trace khong lot.
export const PAYMENT_CONFIRMATION_FILE = 'provider-payment-confirmations.json';
const CONFIRMATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const ROUTABLE = { tavily: 'search', exa: 'search', sambanova: 'chat', zai: 'chat',
  gonkabroker: 'chat', fpt: 'chat', coderouter: 'chat',
  anubis: 'chat', routeway: 'chat',
  // WS875: cohere/jina chi qua caller khi khai ro dung muc dich
  // (cohere prototype danh gia, jina noncommercial), khong mac dinh.
  cohere: 'embed/rerank', jina: 'embed/rerank' };
const PURPOSE_USE = { cohere: 'prototype', jina: 'noncommercial' };

// WS875: key chi doc tu file env local <keyDir>/<provider>.env
// (hop nhap key), khong log/tra ve gia tri; thieu/hong = undefined
// de gate DENY truoc mang.
export function readLocalProviderKey({ keyDir, provider } = {}) {
  const cat = FREE_PROVIDER_CATALOG[provider];
  if (!cat || !keyDir || !path.isAbsolute(keyDir)) return undefined;
  try {
    const text = fs.readFileSync(path.join(keyDir, `${provider}.env`), 'utf8');
    const m = text.match(new RegExp(`^${cat.envVar}=(.+)$`, 'm'));
    const v = m?.[1]?.trim().replace(/^["']|["']$/g, '');
    return v || undefined;
  } catch { return undefined; }
}

export function readPaymentConfirmation({ dir, provider, now = Date.now() } = {}) {
  const deny = (reason) => ({ confirmed: false, reason });
  if (!dir || !path.isAbsolute(dir) || !FREE_PROVIDER_CATALOG[provider]) {
    return deny('PAYMENT_CONFIRMATION_INVALID');
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(path.join(dir, PAYMENT_CONFIRMATION_FILE), 'utf8')); }
  catch { return deny('PAYMENT_CONFIRMATION_MISSING'); }
  const e = data?.providers?.[provider];
  const at = Date.parse(e?.confirmed_at ?? '');
  if (e?.payment_state_confirmed !== true || e?.payment_method_present !== false
    || e?.pay_as_you_go !== false || !Number.isFinite(at)
    || at > now || now - at > CONFIRMATION_MAX_AGE_MS) {
    return deny('PAYMENT_CONFIRMATION_STALE_OR_INVALID');
  }
  return { confirmed: true, confirmed_at: e.confirmed_at };
}

export function recordPaymentConfirmation({ dir, provider, confirmed,
  now = Date.now() } = {}) {
  if (!dir || !path.isAbsolute(dir) || !FREE_PROVIDER_CATALOG[provider]) {
    return { ok: false, reason: 'PAYMENT_CONFIRMATION_INVALID' };
  }
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, PAYMENT_CONFIRMATION_FILE);
  let data = { schema: 'cai-provider-payment-confirmations-v1', providers: {} };
  try {
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (old && typeof old.providers === 'object') data = old;
  } catch { /* chua co/hong: ghi lai sach, khong giu xac nhan mo coi */ }
  if (confirmed === true) {
    data.providers[provider] = { payment_state_confirmed: true,
      payment_method_present: false, pay_as_you_go: false,
      confirmed_at: new Date(now).toISOString(), source: 'user-dashboard-check' };
  } else {
    delete data.providers[provider];
  }
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file); fs.chmodSync(file, 0o600);
  return { ok: true, provider, confirmed: confirmed === true };
}


// WS924: duong goi that Deepgram (mau routeFreestyleSandbox):
// dataDir tuyet doi cho ledger tron doi + xac nhan khong the/
// PAYG con han, key tu file local deepgram.env, thieu xac
// nhan thi DENY truoc mang network_calls=0, ket qua scrub key.
export async function routeDeepgramTranscribe({ audioUrl, model,
  language, maxDurationSeconds, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'DEEPGRAM_LEDGER_REQUIRED',
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider: 'deepgram' });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider: 'deepgram', now });
  let networkCalls = 0;
  const countingFetch = async (...args) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...args);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await deepgramTranscribe({ audioUrl, model, language,
    maxDurationSeconds, dataClass, apiKey, fetchFn: countingFetch,
    now, ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false };
}

// WS929: duong goi that OCR.space (mau routeDeepgramTranscribe):
// ledger ngay + xac nhan khong the/PAYG con han, key tu file
// local ocrspace.env, thieu xac nhan DENY truoc mang
// network_calls=0, ket qua scrub key.
export async function routeOcrSpaceParse({ imageUrl, engine,
  language, declaredBytes, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'OCRSPACE_LEDGER_REQUIRED',
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider: 'ocrspace' });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider: 'ocrspace', now });
  let networkCalls = 0;
  const countingFetch = async (...args) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...args);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await ocrSpaceParse({ imageUrl, engine, language,
    declaredBytes, dataClass, apiKey, fetchFn: countingFetch,
    now, ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false };
}

// WS931: duong goi that 3 provider (mau routeDeeplTranslate):
// ledger + xac nhan khong the/PAYG con han, key tu file local,
// thieu xac nhan DENY truoc mang network_calls=0, scrub key.
async function routeWs931(provider, fn, args, { dataDir, apiKey,
  keyDir, fetchFn, now, dataClass }) {
  const P = provider.toUpperCase();
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: `${P}_LEDGER_REQUIRED`,
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider, now });
  let networkCalls = 0;
  const countingFetch = async (...a) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...a);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await fn({ ...args, dataClass, apiKey,
    fetchFn: countingFetch, now,
    ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true,
    paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey),
    network_calls: networkCalls, paid_fallback: false };
}
export async function routeSpeechifyTts({ text, voiceId,
  language, model, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  return routeWs931('speechify', speechifyTts,
    { text, voiceId, language, model },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeCloudflareAi({ model, messages,
  texts, accountId, maxTokens, dataDir, apiKey, keyDir,
  fetchFn, now = Date.now(), dataClass = 'public' } = {}) {
  // account_id luu cung file cloudflare.env (khong phai secret).
  if (!accountId && keyDir && path.isAbsolute(keyDir)) {
    try {
      const t = fs.readFileSync(
        path.join(keyDir, 'cloudflare.env'), 'utf8');
      accountId = t.match(/^CLOUDFLARE_ACCOUNT_ID=(.+)$/m)
        ?.[1]?.trim().replace(/^["']|["']$/g, '');
    } catch { /* thieu: ham chinh DENY truoc mang */ }
  }
  return routeWs931('cloudflare', cloudflareAiRun,
    { model, messages, texts, accountId, maxTokens },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeLlamaparseParse({ sourceUrl, tier,
  declaredPages, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  return routeWs931('llamaparse', llamaparseParse,
    { sourceUrl, tier, declaredPages },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}


// WS936: duong goi that 4 provider moi (mau routeWs931).
export async function routeMapricotGeocode({ query, limit,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('mapricot', mapricotGeocode, { query, limit },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeCreatomateRenderImage({ source,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('creatomate', creatomateRenderImage, { source },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeBrowserlessContent({ url,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('browserless', browserlessContent, { url },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeZillizDescribeCluster({ clusterId,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('zilliz', zillizDescribeCluster, { clusterId },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeZillizListCollections({ clusterEndpoint,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('zilliz', zillizListCollections,
    { clusterEndpoint },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}


// WS943: duong goi that 4 provider moi (mau routeWs931).
export async function routeNeonPing({ dataDir, apiKey, keyDir,
  fetchFn, now = Date.now(), dataClass = 'public' } = {}) {
  return routeWs931('neon', neonPing, {},
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeHealthchecksPing({ dataDir, apiKey,
  keyDir, fetchFn, now = Date.now(), dataClass = 'public' } = {}) {
  return routeWs931('healthchecks', healthchecksPing, {},
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeBetterstackListMonitors({ dataDir,
  apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('betterstack', betterstackListMonitors, {},
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}
export async function routeCartesiaTts({ text, voiceId, language,
  model, dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public' } = {}) {
  return routeWs931('cartesia', cartesiaTts,
    { text, voiceId, language, model },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}

// WS947: duong goi that OnlineCompiler (mau routeWs931).
export async function routeOnlinecompilerRunCode({ code, input,
  compiler, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  return routeWs931('onlinecompiler', onlinecompilerRunCode,
    { code, input, compiler },
    { dataDir, apiKey, keyDir, fetchFn, now, dataClass });
}

function scrubResult(value, apiKey) {
  let text = JSON.stringify(value ?? {});
  if (apiKey && String(apiKey).length >= 8) text = text.split(String(apiKey)).join('[redacted]');
  text = text.replace(/CANARY[-_][A-Za-z0-9_-]+/gi, '[redacted]')
    .replace(/(cr_[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|tvly-[A-Za-z0-9_-]{16,}|Bearer\s+[A-Za-z0-9._-]{16,})/g, '[redacted]');
  try { return JSON.parse(text); } catch { return { ok: false, reason: 'RESULT_SCRUB_FAILED' }; }
}

// WS896: model mac dinh dung theo provider+operation (dung ca
// cho ghi so lieu hoc WS895 lan xep thu tu mem WS896).
function defaultModelFor(provider, operation, model) {
  return { tavily: 'search-basic', exa: 'search-lite',
    sambanova: 'gpt-oss-120b', zai: model || 'glm-4.5-flash',
    gonkabroker: model || 'deepseek-ai/DeepSeek-V4-Flash-0731', fpt: 'GLM-5.4',
    coderouter: model || 'tokenwatt-qwen3.8-27b-opencode',
    anubis: model || 'qwen/qwen3-coder-plus',
    routeway: model || 'gemma-4-26b-a4b-it-chimerax:free',
    cohere: operation === 'rerank' ? 'rerank-v3.5' : 'embed-v4.0',
    jina: operation === 'rerank' ? 'jina-reranker-v3.5'
      : 'jina-embeddings-v5-text-small' }[provider];
}

// WS896: quota con trong ledger ben vung cua ky hien tai (doc
// thuan, khong reserve). Chua co file = chua dung ky nay, con
// quota; file hong/sai schema = fail-closed coi nhu het (route
// that cung DENY ledger); tong da dung + dang giu >= tran noi
// bo thi het quota, loai truoc khi xep hang mem.
function ledgerQuotaRemaining(provider, cat, { dataDir, now, model }) {
  const file = path.join(dataDir,
    `provider-quota-ledger.json.${provider}.`
    + `${periodKey(cat, now, model)}.json`);
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    return err?.code === 'ENOENT'
      ? { remaining: true, used: 0, cap: cat.cap_units }
      : { remaining: false, reason: 'ledger quota hong, tam loai' };
  }
  if (!data || data.schema !== 'cai-trial-spend-ledger-v1'
      || !Array.isArray(data.entries)) {
    return { remaining: false, reason: 'ledger quota sai schema, tam loai' };
  }
  let used = 0;
  for (const e of data.entries) {
    const v = e?.status === 'settled' ? e.settled_tokens : e?.reserved;
    if (!Number.isInteger(v) || v < 0) {
      return { remaining: false,
        reason: 'ledger quota co muc khong hop le, tam loai' };
    }
    used += v;
  }
  return { remaining: used < cat.cap_units, used, cap: cat.cap_units };
}

// Duong goi that duy nhat cho search/chat free + WS875 embed/rerank
// cohere (TRIAL prototype, danh gia thoi) / jina (finite
// noncommercial): bat buoc dataDir tuyet doi (ledger ben vung) +
// xac nhan thanh toan con han + khai ro use dung muc dich; chat
// cohere/reader jina/provider khac DENY truoc mang o caller nay.
// WS930: duong goi that DeepL (mau routeDeepgramTranscribe):
// dataDir tuyet doi cho ledger tron doi + xac nhan khong the/
// PAYG con han, key tu file local deepl.env, thieu xac nhan
// thi DENY truoc mang network_calls=0, ket qua scrub key.
export async function routeDeeplTranslate({ text, texts,
  targetLang, sourceLang, dataDir, apiKey, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public' } = {}) {
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: 'DEEPL_LEDGER_REQUIRED',
      network_calls: 0, paid_fallback: false };
  }
  if (!apiKey && keyDir) {
    apiKey = readLocalProviderKey({ keyDir, provider: 'deepl' });
  }
  const conf = readPaymentConfirmation({ dir: dataDir,
    provider: 'deepl', now });
  let networkCalls = 0;
  const countingFetch = async (...args) => {
    networkCalls += 1; return (fetchFn ?? fetch)(...args);
  };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const r = await deeplTranslate({ text, texts, targetLang,
    sourceLang, dataClass, apiKey, fetchFn: countingFetch,
    now, ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, paymentStateConfirmed: conf.confirmed === true });
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false };
}

export async function routeFreeProvider({ provider = 'tavily', query, messages,
  purpose = 'plan', operation, texts, documents, use, model,
  dataDir, apiKey, keyDir, fetchFn, now = Date.now(),
  dataClass = 'public', permissionDir = null } = {}) {
  const P = String(provider).toUpperCase();
  const cat = FREE_PROVIDER_CATALOG[provider];
  const meta = cat ? { provider, cost_class: cat.cost_class,
    classification: cat.classification || cat.cost_class,
    routed_via: `${provider}:${cat.classification || cat.cost_class}` } : { provider };
  // WS895: DENY truoc mang khong ghi so lieu hoc chat luong.
  const noLearn = { learned_recorded: false,
    learned_reason: 'khong co goi mang (DENY truoc mang)' };
  if (!ROUTABLE[provider]) {
    return { ok: false, reason: `${P}_ROUTE_DENIED`, network_calls: 0,
      paid_fallback: false, ...noLearn, ...meta };
  }
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { ok: false, reason: `${P}_LEDGER_REQUIRED`, network_calls: 0,
      paid_fallback: false, ...noLearn, ...meta };
  }
  // WS875: khong khai dung muc dich / operation ngoai embed-rerank /
  // input vuot tran req thi DENY truoc mang (khong mac dinh).
  if (PURPOSE_USE[provider]) {
    if (use !== PURPOSE_USE[provider]) {
      return { ok: false, reason: `${P}_USE_DENIED`, network_calls: 0,
        paid_fallback: false, ...noLearn, ...meta };
    }
    if (!['embed', 'rerank'].includes(operation)) {
      return { ok: false, reason: `${P}_OPERATION_DENIED`, network_calls: 0,
        paid_fallback: false, ...noLearn, ...meta };
    }
    const items = operation === 'embed' ? texts : documents;
    if (!Array.isArray(items) || !items.length || items.length > 32
      || items.some((t) => typeof t !== 'string' || !t.trim() || t.length > 8000)
      || (operation === 'rerank' && (typeof query !== 'string' || !query.trim()
        || query.length > 8000))) {
      return { ok: false, reason: `${P}_INPUT_INVALID`, network_calls: 0,
        paid_fallback: false, ...noLearn, ...meta };
    }
  }
  // WS890: ton trong quyen mang/egress khi caller cap permissionDir.
  if (permissionDir) {
    const { checkPermission } = await import('./product-resilience.mjs');
    const perm = checkPermission(permissionDir, 'network');
    if (!perm.allowed) {
      return { ok: false, reason: `${P}_${perm.reason}`, network_calls: 0,
        paid_fallback: false, notice: perm.notice, ...noLearn, ...meta };
    }
  }
  if (!apiKey && keyDir) apiKey = readLocalProviderKey({ keyDir, provider });
  const conf = readPaymentConfirmation({ dir: dataDir, provider, now });
  let networkCalls = 0;
  const countingFetch = async (...args) => { networkCalls += 1; return (fetchFn ?? fetch)(...args); };
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const common = { ledgerPath: path.join(dataDir, 'provider-quota-ledger.json'),
    ledgerInit: true, dataClass, apiKey, fetchFn: countingFetch, now,
    paymentStateConfirmed: conf.confirmed === true };
  // WS890: Tavily uu tien keyless nhe de giu quota key rieng; cham
  // tran 429 thi chuyen key free cua chinh nguoi dung neu da nhap +
  // xac nhan thanh toan, khong key thi bao binh dan (notice keyless).
  // WS895: do latency quanh dispatch that; prompt chi do dai,
  // khong noi dung. Model mac dinh dung theo provider+operation.
  const promptChars = [query,
    ...(Array.isArray(messages) ? messages.map((m) => m?.content) : []),
    ...(Array.isArray(texts) ? texts : []),
    ...(Array.isArray(documents) ? documents : [])]
    .reduce((a, t) => a + (typeof t === 'string' ? t.length : 0), 0);
  const defaultModel = defaultModelFor(provider, operation, model);
  const startedAt = performance.now();
  let r;
  if (provider === 'tavily') {
    r = await tavilyKeylessSearch({ query, dataClass, fetchFn: countingFetch, now });
    if (!r.ok && r.status === 429 && apiKey && conf.confirmed === true) {
      r = await tavilySearch({ query, ...common });
      if (r.ok) r = { ...r, keyless: false, keyless_rate_limited: true };
    }
  } else r = provider === 'exa' ? await exaSearch({ query, ...common })
    : provider === 'sambanova' ? await sambanovaChat({ messages, purpose, ...common })
    : provider === 'zai' ? await zaiChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'gonkabroker' ? await gonkaChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'fpt' ? await fptChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'coderouter' ? await coderouterChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'anubis' ? await anubisChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'routeway' ? await routewayChat({ messages, purpose, ...(model ? { model } : {}), ...common })
    : provider === 'cohere' && operation === 'embed'
      ? await cohereEmbed({ texts, use, ...(model ? { model } : {}), ...common })
    : provider === 'cohere'
      ? await cohereRerank({ query, documents, use, ...(model ? { model } : {}), ...common })
    : operation === 'embed'
      ? await jinaEmbed({ texts, use, ...(model ? { model } : {}), ...common })
      : await jinaRerank({ query, documents, use, ...(model ? { model } : {}), ...common });
  // WS895: chi ghi quan sat khi that su co network call (gate
  // DENY trong ham provider = 0 call thi khong hoc chat luong).
  // Dynamic import tranh vong import (attributes doc catalog o
  // module nay). Loi ghi so lieu khong lam hong ket qua provider.
  let learned = { learned_recorded: false,
    learned_reason: 'khong co goi mang (DENY truoc mang)' };
  if (networkCalls > 0) {
    try {
      const { recordRuntimeObservation } = await import(
        './product-provider-attributes.mjs');
      const rec = recordRuntimeObservation(dataDir, {
        provider,
        model: cat.models.includes(r?.model) ? r.model : defaultModel,
        task: ['sambanova', 'zai', 'gonkabroker', 'fpt', 'coderouter', 'anubis', 'routeway'].includes(provider) ? purpose
          : (operation || 'search'),
        ok: r?.ok === true,
        quota_hit: r?.status === 429
          || /RATE_LIMITED/.test(String(r?.reason || '')),
        latency_ms: Math.round(performance.now() - startedAt),
        prompt_chars: promptChars,
        ...(Number.isFinite(r?.cost_usd)
          ? { cost_usd: r.cost_usd } : {}),
        at: new Date(now).toISOString(),
      });
      learned = rec.recorded
        ? { learned_recorded: true, learned_model: rec.model,
            learned_samples: rec.sample_count }
        : { learned_recorded: false, learned_reason: rec.reason };
    } catch {
      learned = { learned_recorded: false,
        learned_reason: 'ghi so lieu hoc that bai, '
          + 'ket qua provider giu nguyen' };
    }
  }
  return { ...scrubResult(r, apiKey), network_calls: networkCalls,
    paid_fallback: false, ...learned,
    trace: { ...meta, ledger_file: 'provider-quota-ledger.json',
      payment_confirmation: conf.confirmed ? 'confirmed' : conf.reason,
      ...learned } };
}

// WS896: chon provider tu dong theo xep hang hoc MEM. Thu tu
// mac dinh = providers caller dua (mac dinh theo loai viec:
// chat sambanova->zai->gonkabroker->anubis->routeway->fpt->
// coderouter (WS1068: FREE truoc TRIAL coderouter, promo het
// 2027-01-06; fpt cham ~110s nen cuoi nhom FREE; tat ca
// edison_p0 can xac nhan khong nap tien/PAYG con han),
// search tavily->exa, embed/rerank jina(GIFTED)->cohere(TRIAL). Loc CUNG truoc khi xep hang, khong mang:
// routable + allowlist model, chi phi FREE/GIFTED/TRIAL, du
// lieu cong khai/da loc, con han kiem tra lai + dieu khoan
// chua cu (edison_p0), dung muc dich cohere/jina, quota ledger
// ky nay con, co key (tru tavily keyless) va xac nhan thanh
// toan con han (edison_p0, tru tavily keyless). Provider DENY/
// het quota/trial het han bi loai truoc, so lieu hoc tot cung
// khong mo cong. Chi nhom da qua cong cung moi duoc
// orderProvidersByLearned doi thu tu mem (it mau/suspect giu
// thu tu mac dinh). Thu lan luot theo thu tu do; chi chuyen
// provider ke khi bi chan truoc mang vi ly do rieng provider
// (key/xac nhan/quota/ledger/han) hoac het quota 429/tran free;
// loi du lieu dau vao/secret/mang thi dung ngay, khong thu mu,
// khong paid fallback. Trace ghi thu tu + ly do loi thuong.
// WS1068: phan hoi hong cua mot nguon (RESPONSE_INVALID) la loi
// rieng nguon do -> chuyen nguon free ke, khong dung ca viec.
const AUTO_FALLBACK_RE = /(NO_KEY|PAYMENT_STATE|FREE_CAP_REACHED|RATE_LIMITED|LEDGER|RECHECK_EXPIRED|TERMS_REVIEW_STALE|ROUTE_DENIED|USE_DENIED|OPERATION_DENIED|RESPONSE_INVALID)/;
// WS975: loi mang/5xx cua MOT provider (may chu do, DNS rieng)
// thi chuyen tuyen free ke, khong dung o nguon dau. Nhung 2 loi
// mang lien tiep = nhieu kha nang mat mang tai may: dung ngay
// bao binh dan, khong thu het 7 nguon x 30 giay timeout.
// 4xx (401/403...) giu dung: loi khoa/quyen can nguoi xem.
export const QUOTA_EXHAUSTED_MESSAGE =
  'Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục.';
export const NETWORK_DOWN_MESSAGE =
  'CAI chưa nối được mạng tới các dịch vụ miễn phí. '
  + 'Việc của bạn đã lưu nguyên; kiểm tra mạng rồi thử lại.';
// WS1068: het quota lan loi mang/so hong thi van dung an toan va
// noi loi thuong co duong thu lai, khong de trong user_message.
export const FREE_UNAVAILABLE_MESSAGE =
  'Các dịch vụ miễn phí chưa dùng được lúc này (hết lượt miễn phí '
  + 'hoặc lỗi kết nối). Việc của bạn đã lưu nguyên, CAI không chuyển '
  + 'sang dịch vụ trả phí; chờ một lúc rồi thử lại.';
const isNetworkFail = (r) => /_NETWORK_ERROR$/.test(String(r?.reason || ''));
const isServerFail = (r) => /_HTTP_ERROR$/.test(String(r?.reason || ''))
  && Number(r?.status) >= 500;
const isQuotaFail = (r) => /(RATE_LIMITED|FREE_CAP_REACHED)$/
  .test(String(r?.reason || ''));
export async function routeFreeProviderAuto({ providers, query,
  messages, purpose = 'plan', operation, texts, documents, use,
  model, dataDir, apiKey, apiKeys = {}, keyDir, fetchFn,
  now = Date.now(), dataClass = 'public',
  permissionDir = null } = {}) {
  const defaults = operation && ['embed', 'rerank'].includes(operation)
    ? ['jina', 'cohere']
    : Array.isArray(messages)
      ? ['sambanova', 'zai', 'gonkabroker', 'anubis', 'routeway', 'fpt', 'coderouter']
      : ['tavily', 'exa'];
  const wanted = (Array.isArray(providers) && providers.length
    ? providers : defaults)
    .map((p) => (typeof p === 'string' ? { provider: p } : p || {}))
    .filter((p, i, arr) => p.provider
      && arr.findIndex((x) => x.provider === p.provider) === i);
  const excluded = [];
  const eligible = [];
  const keyFor = (provider) => apiKeys[provider]
    ?? (wanted.length === 1 ? apiKey : undefined)
    ?? (keyDir ? readLocalProviderKey({ keyDir, provider })
      : undefined);
  for (const cand of wanted) {
    const { provider } = cand;
    const cat = FREE_PROVIDER_CATALOG[provider];
    const candModel = cand.model
      || defaultModelFor(provider, operation, model);
    const deny = (reason) => excluded.push(Object.freeze({
      provider, model: candModel ?? null, learned_used: false,
      explanation: 'Loai ' + provider + ': ' + reason + '.' }));
    if (!ROUTABLE[provider] || !cat) {
      deny('khong nam trong duong routing free da duyet'); continue;
    }
    if (!cat.models.includes(candModel)) {
      deny('model ngoai allowlist nen cong cung chan'); continue;
    }
    if (!['FREE', 'GIFTED', 'TRIAL'].includes(cat.cost_class)) {
      deny('chi phi ' + cat.cost_class
        + ' khong qua cong ZERO-PAYMENT'); continue;
    }
    if (!['public', 'filtered'].includes(dataClass)) {
      deny('du lieu khong phai cong khai/da loc'); continue;
    }
    if (Date.parse(cat.recheck_by) <= now) {
      deny('da qua han kiem tra lai dieu khoan (trial/free het '
        + 'han thi tat, khong gia han tra phi)'); continue;
    }
    if (cat.edison_p0
        && now - Date.parse(cat.terms_reviewed_at)
          > TERMS_MAX_AGE_MS) {
      deny('dieu khoan qua 30 ngay chua kiem tra lai'); continue;
    }
    if (PURPOSE_USE[provider] && use !== PURPOSE_USE[provider]) {
      deny('chua khai dung muc dich ' + PURPOSE_USE[provider]);
      continue;
    }
    if (PURPOSE_USE[provider]
        && !['embed', 'rerank'].includes(operation)) {
      deny('operation ngoai embed/rerank da duyet'); continue;
    }
    if (!dataDir || !path.isAbsolute(dataDir)) {
      deny('thieu dataDir tuyet doi cho ledger quota'); continue;
    }
    // Tavily keyless khong dung ledger/key/xac nhan (WS890);
    // provider khac phai con quota ledger + key + xac nhan.
    if (provider !== 'tavily') {
      const quota = ledgerQuotaRemaining(provider, cat,
        { dataDir, now, model: candModel });
      if (!quota.remaining) {
        deny(quota.reason || ('het quota free ky nay ('
          + quota.used + '/' + quota.cap + ')')); continue;
      }
      if (!keyFor(provider)) {
        deny('chua co key local'); continue;
      }
      if (cat.edison_p0 && readPaymentConfirmation(
          { dir: dataDir, provider, now }).confirmed !== true) {
        deny('chua xac nhan khong the/PAYG tat con han'); continue;
      }
    }
    eligible.push({ provider, model: candModel });
  }
  let ordering = { ordered: [], excluded: [], min_samples: null };
  try {
    const attrs = await import('./product-provider-attributes.mjs');
    ordering = attrs.orderProvidersByLearned({ candidates: eligible,
      learned: attrs.loadLearnedState(dataDir), dataClass, now });
  } catch {
    // Loi doc so lieu hoc: giu thu tu mac dinh, cong cung van
    // do routeFreeProvider giu o tung lan thu.
    ordering = { min_samples: null, excluded: [],
      ordered: eligible.map((c, index) => Object.freeze({
        ...c, default_index: index, score: 0, learned_used: false,
        sample_count: 0, confidence: 0,
        explanation: c.provider + '/' + c.model
          + ': khong doc duoc so lieu hoc, giu thu tu mac dinh.' })) };
  }
  const allExcluded = [...excluded, ...ordering.excluded];
  const routing = { mode: 'learned-soft',
    min_samples: ordering.min_samples,
    ordered: ordering.ordered.map((r) => ({
      provider: r.provider, model: r.model, score: r.score,
      learned_used: r.learned_used, sample_count: r.sample_count,
      explanation: r.explanation })),
    excluded: allExcluded.map((r) => ({ provider: r.provider,
      model: r.model, explanation: r.explanation })),
    attempts: [] };
  if (!ordering.ordered.length) {
    const allQuota = allExcluded.length > 0 && allExcluded.every(
      (x) => /het quota/.test(x.explanation));
    return { ok: false, reason: 'NO_ELIGIBLE_FREE_PROVIDER',
      ...(allQuota ? { quota_exhausted: true,
        user_message: QUOTA_EXHAUSTED_MESSAGE,
        notice: QUOTA_EXHAUSTED_MESSAGE }
        : { user_message: FREE_UNAVAILABLE_MESSAGE,
          notice: FREE_UNAVAILABLE_MESSAGE }),
      network_calls: 0, paid_fallback: false,
      learned_recorded: false,
      learned_reason: 'khong co goi mang (khong provider nao '
        + 'qua cong cung)',
      routing,
      routing_explanation: 'Khong provider free nao qua cong '
        + 'cung luc nay. ' + allExcluded.map((r) => r.explanation)
          .join(' ') };
  }
  let totalNetwork = 0;
  let last = null;
  const failures = [];
  let consecutiveNetwork = 0;
  for (const cand of ordering.ordered) {
    const r = await routeFreeProvider({ provider: cand.provider,
      query, messages, purpose, operation, texts, documents, use,
      model: cand.model, dataDir, apiKey: keyFor(cand.provider),
      keyDir, fetchFn, now, dataClass, permissionDir });
    totalNetwork += r.network_calls || 0;
    routing.attempts.push({ provider: cand.provider, ok: r.ok,
      reason: r.reason ?? null, network_calls: r.network_calls || 0 });
    last = r;
    if (r.ok) {
      routing.chosen_provider = cand.provider;
      return { ...r, network_calls: totalNetwork, routing,
        routing_explanation: 'Chon ' + cand.provider + ': '
          + cand.explanation
          + (allExcluded.length ? ' ' + allExcluded
            .map((x) => x.explanation).join(' ') : ''),
        trace: { ...(r.trace || {}), routing } };
    }
    failures.push(r);
    consecutiveNetwork = isNetworkFail(r) ? consecutiveNetwork + 1 : 0;
    if (consecutiveNetwork >= 2) break;
    if (!AUTO_FALLBACK_RE.test(String(r.reason || ''))
      && !isNetworkFail(r) && !isServerFail(r)) break;
  }
  routing.chosen_provider = null;
  const quotaOut = failures.length > 0 && failures.every(isQuotaFail);
  const networkDown = consecutiveNetwork >= 2;
  // WS1068: het quota mot phan + loi mang/may chu phan con lai:
  // van bao dung mau het quota khi moi loi deu la quota/mang/5xx
  // va co it nhat mot loi quota (khong nguon free nao dung duoc).
  const quotaMixed = !quotaOut && failures.some(isQuotaFail)
    && failures.every((r) => isQuotaFail(r) || isNetworkFail(r)
      || isServerFail(r));
  return { ...last, network_calls: totalNetwork, routing,
    ...(quotaOut || quotaMixed ? { quota_exhausted: true,
      user_message: QUOTA_EXHAUSTED_MESSAGE,
      notice: QUOTA_EXHAUSTED_MESSAGE } : {}),
    ...(networkDown && !quotaMixed ? { network_down: true,
      user_message: NETWORK_DOWN_MESSAGE,
      notice: NETWORK_DOWN_MESSAGE } : {}),
    ...(!quotaOut && !quotaMixed && !networkDown
      && failures.length > 0
      && failures.every((r) => isNetworkFail(r) || isServerFail(r)
        || AUTO_FALLBACK_RE.test(String(r.reason || '')))
      ? { user_message: FREE_UNAVAILABLE_MESSAGE,
        notice: FREE_UNAVAILABLE_MESSAGE } : {}),
    routing_explanation: 'Da thu theo thu tu mem ('
      + ordering.ordered.map((r) => r.provider).join(' -> ')
      + ') nhung chua duoc; khong chuyen sang dich vu tra phi. '
      + ordering.ordered.map((r) => r.explanation).join(' '),
    trace: { ...(last?.trace || {}), routing } };
}
