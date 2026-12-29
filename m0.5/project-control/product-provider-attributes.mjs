// WS894: thuoc tinh provider/model de loc ngay dau vao + hoc tu
// so lieu dung that (Ethan 2026-12-25). EXTEND catalog WS864/890/
// 891/893, khong subsystem trung. Nguyen tac cung:
// - Cong cung luon thang: ZERO-PAYMENT, lop du lieu, dieu khoan,
//   allowlist model/endpoint, han kiem tra lai. Thuoc tinh hoc
//   duoc chi anh huong loc mem/xep hang, khong bao gio mo cong.
// - Khong biet thi ghi 'unknown', khong bia so.
// - Moi thuoc tinh hoc co source/sample_count/confidence/
//   measured_at/recheck_by; it mau chi xep hang mem, cu thi giam
//   trong so (decay), mau thuan cong cung thi suspect.
// - Khong hoc chat luong tu loi quota/mang (429 chi ghi quota
//   behavior, khong ha diem chat luong).
// - Chia se catalog: opt-in rieng, mac dinh TAT, chi xem truoc
//   ban tong hop an danh tren may; khong gui di dau trong WS894
//   (cong tong hop/repo la quyet dinh rieng cua Ethan, DEFER).
import fs from 'node:fs';
import path from 'node:path';
import { FREE_PROVIDER_CATALOG } from './product-provider-catalog.mjs';

export const ATTRIBUTE_SCHEMA_VERSION = 1;
export const ATTRIBUTE_FIELDS = Object.freeze([
  'kind', 'context_tokens', 'tool_calling', 'vision',
  'strength_code', 'strength_plan', 'strength_review',
  'latency_ms', 'retention', 'training', 'commercial_use',
  'cost_class', 'data_class', 'quota', 'recheck_by',
]);
const KIND_BY_PROVIDER = Object.freeze({
  sambanova: 'chat', zai: 'chat', fpt: 'chat', coderouter: 'chat', anubis: 'chat', routeway: 'chat', tavily: 'search', exa: 'search',
  langsearch: 'search', serper: 'search', firecrawl: 'scrape-search',
  steel: 'scrape', cohere: 'embed-rerank', jina: 'embed-rerank',
  duang: 'mcp-inspect',
});
const COMMERCIAL = Object.freeze({
  cohere: 'prototype-only', jina: 'noncommercial',
});

// Backfill tu catalog that: chi dien dieu da kiem chung, con lai
// 'unknown'. Tra ve mang {provider, model, attributes}.
export function providerAttributes(catalog = FREE_PROVIDER_CATALOG) {
  const out = [];
  for (const cat of Object.values(catalog)) {
    for (const model of cat.models || []) {
      out.push(Object.freeze({
        provider: cat.provider, model,
        attributes: Object.freeze({
          kind: KIND_BY_PROVIDER[cat.provider] || 'unknown',
          context_tokens: 'unknown', tool_calling: 'unknown',
          vision: 'unknown', strength_code: 'unknown',
          strength_plan: 'unknown', strength_review: 'unknown',
          latency_ms: 'unknown', retention: 'unknown',
          training: 'unknown',
          commercial_use: COMMERCIAL[cat.provider] || 'unknown',
          cost_class: cat.cost_class || 'unknown',
          data_class: 'public-filtered',
          quota: cat.internal_cap || cat.free_limit || 'unknown',
          recheck_by: cat.recheck_by || 'unknown',
        }),
      }));
    }
  }
  return Object.freeze(out);
}

const DAY = 24 * 60 * 60 * 1000;
export const LEARNED_MIN_TRUSTED_SAMPLES = 20;
export const LEARNED_RECHECK_DAYS = 60;
// WS896: nguong mau toi thieu de so lieu hoc duoc doi thu tu
// routing that. Duoi nguong nay thu tu mac dinh giu nguyen
// (khong doi vi vai mau dau); tu nguong nay trong so tang dan
// theo confidence (du 20 mau + moi thi trong so day, cu thi
// decay giam dan theo LEARNED_RECHECK_DAYS).
export const LEARNED_ROUTING_MIN_SAMPLES = 5;

function blankEntry(provider, model) {
  return { provider, model, samples: 0, ok: 0, quota_hits: 0,
    latency_sum_ms: 0, latency_n: 0, tool_ok: 0, tool_fail: 0,
    prompt_cap_chars: null, cost_max_usd: 0, by_task: {},
    by_hour: {}, measured_at: null, suspect: false,
    suspect_reason: null };
}

// Ghi mot quan sat tu viec that. obs: {provider, model, task,
// ok, quota_hit, latency_ms, tool_ok, prompt_chars,
// prompt_rejected_too_long, cost_usd, at}. Tra state moi
// (khong sua state cu) de rollback/test de.
export function recordObservation(state, obs) {
  const next = structuredClone(state || {});
  const key = `${obs.provider}/${obs.model}`;
  const e = next[key] || blankEntry(obs.provider, obs.model);
  const at = obs.at || new Date().toISOString();
  e.samples += 1;
  if (obs.quota_hit) e.quota_hits += 1;
  else if (obs.ok) e.ok += 1;
  if (Number.isFinite(obs.latency_ms) && obs.ok) {
    e.latency_sum_ms += obs.latency_ms; e.latency_n += 1;
  }
  if (obs.tool_ok === true) e.tool_ok += 1;
  if (obs.tool_ok === false && !obs.quota_hit) e.tool_fail += 1;
  if (obs.prompt_rejected_too_long
      && Number.isFinite(obs.prompt_chars)) {
    e.prompt_cap_chars = e.prompt_cap_chars === null
      ? obs.prompt_chars
      : Math.min(e.prompt_cap_chars, obs.prompt_chars);
  }
  if (Number.isFinite(obs.cost_usd)) {
    e.cost_max_usd = Math.max(e.cost_max_usd, obs.cost_usd);
    const cat = FREE_PROVIDER_CATALOG[obs.provider];
    if (obs.cost_usd > 0 && cat
        && ['FREE', 'GIFTED', 'TRIAL'].includes(cat.cost_class)) {
      e.suspect = true;
      e.suspect_reason = 'chi phi quan sat > 0 du catalog ghi '
        + cat.cost_class + '; cong cung giu nguyen, can kiem tra lai';
    }
  }
  const task = obs.task || 'unknown';
  e.by_task[task] = e.by_task[task] || { n: 0, ok: 0 };
  if (!obs.quota_hit) {
    e.by_task[task].n += 1;
    if (obs.ok) e.by_task[task].ok += 1;
  }
  const hour = String(new Date(at).getUTCHours());
  e.by_hour[hour] = (e.by_hour[hour] || 0) + 1;
  e.measured_at = at;
  next[key] = e;
  return next;
}

// Thuoc tinh hoc duoc kem do tin cay + decay theo tuoi.
export function learnedAttributes(state, provider, model,
  now = Date.now()) {
  const e = (state || {})[`${provider}/${model}`];
  if (!e) return null;
  const ageDays = Math.max(0,
    (now - Date.parse(e.measured_at)) / DAY);
  const decay = Math.pow(0.5, ageDays / LEARNED_RECHECK_DAYS);
  const confidence = Math.min(1,
    e.samples / LEARNED_MIN_TRUSTED_SAMPLES) * decay;
  const judged = Object.values(e.by_task)
    .reduce((a, t) => a + t.n, 0);
  return Object.freeze({
    provider, model, source: 'telemetry-viec-that',
    sample_count: e.samples,
    confidence: Number(confidence.toFixed(3)),
    trusted: e.samples >= LEARNED_MIN_TRUSTED_SAMPLES
      && ageDays <= LEARNED_RECHECK_DAYS && !e.suspect,
    measured_at: e.measured_at,
    recheck_by: new Date(Date.parse(e.measured_at)
      + LEARNED_RECHECK_DAYS * DAY).toISOString(),
    success_rate: judged ? Number((e.ok / judged).toFixed(3))
      : 'unknown',
    quota_hit_rate: Number((e.quota_hits / e.samples).toFixed(3)),
    latency_ms_avg: e.latency_n
      ? Math.round(e.latency_sum_ms / e.latency_n) : 'unknown',
    tool_success_rate: (e.tool_ok + e.tool_fail)
      ? Number((e.tool_ok / (e.tool_ok + e.tool_fail)).toFixed(3))
      : 'unknown',
    prompt_cap_chars: e.prompt_cap_chars ?? 'unknown',
    cost_max_usd: e.cost_max_usd,
    suspect: e.suspect, suspect_reason: e.suspect_reason,
  });
}

const HARD_DENY_COST = new Set(['PAID', 'DENY', 'UNKNOWN']);
const COST_TIER = { FREE: 0, GIFTED: 1, TRIAL: 2 };

// Loc cung truoc, xep hang mem sau; giai thich bang loi thuong.
// task: {kind, data_class}. candidates: providerAttributes().
export function rankProviders({ candidates, task = {},
  learned = {}, now = Date.now() } = {}) {
  const rows = [];
  for (const c of candidates || providerAttributes()) {
    const a = c.attributes;
    const reasons = [];
    let hardDeny = null;
    if (HARD_DENY_COST.has(a.cost_class)) {
      hardDeny = 'chi phi khong ro/tra phi (' + a.cost_class
        + ') nen cong cung chan';
    } else if (task.data_class && task.data_class !== 'public'
        && task.data_class !== 'public-filtered') {
      hardDeny = 'du lieu khong phai cong khai/da loc nen chan';
    } else if (a.recheck_by !== 'unknown'
        && Date.parse(a.recheck_by) < now) {
      hardDeny = 'da qua han kiem tra lai dieu khoan nen tam tat';
    } else if (task.kind && a.kind !== task.kind
        && !a.kind.includes(task.kind)) {
      hardDeny = 'khong dung loai viec (' + a.kind + ')';
    }
    if (hardDeny) {
      rows.push({ ...c, score: null, chosen: false,
        explanation: 'Loai ' + c.provider + '/' + c.model
          + ': ' + hardDeny + '.' });
      continue;
    }
    const l = learnedAttributes(learned, c.provider, c.model, now);
    let score = a.cost_class === 'FREE' ? 30
      : a.cost_class === 'GIFTED' ? 20 : 10;
    reasons.push('chi phi ' + a.cost_class);
    if (l && !l.suspect
        && l.sample_count < LEARNED_ROUTING_MIN_SAMPLES) {
      // WS896: it mau thi khong doi thu tu, ghi ro ly do.
      reasons.push('moi co ' + l.sample_count + '/'
        + LEARNED_ROUTING_MIN_SAMPLES
        + ' mau hoc, chua du de doi thu tu');
    } else if (l && !l.suspect) {
      const w = l.confidence;
      if (l.success_rate !== 'unknown') {
        score += 40 * w * l.success_rate;
        reasons.push('thanh cong ' + Math.round(l.success_rate * 100)
          + '% tren ' + l.sample_count + ' mau');
      }
      if (l.latency_ms_avg !== 'unknown') {
        score += Math.max(0, 10 - l.latency_ms_avg / 1000) * w;
        reasons.push('trung binh ' + l.latency_ms_avg + 'ms');
      }
      score -= 15 * w * l.quota_hit_rate;
      if (l.quota_hit_rate > 0) {
        reasons.push('hay het quota ('
          + Math.round(l.quota_hit_rate * 100) + '%)');
      }
    } else if (l?.suspect) {
      reasons.push('so lieu hoc dang suspect, khong dung de xep hang');
    } else {
      reasons.push('chua co so lieu hoc, xep theo chi phi');
    }
    rows.push({ ...c, score: Number(score.toFixed(2)),
      chosen: false,
      explanation: c.provider + '/' + c.model + ': '
        + reasons.join(', ') + '.' });
  }
  // WS1068: hang chi phi FREE > GIFTED > TRIAL la cong cung;
  // diem hoc chi xep trong cung hang.
  const eligible = rows.filter((r) => r.score !== null)
    .sort((x, y) => ((COST_TIER[x.attributes.cost_class] ?? 3)
      - (COST_TIER[y.attributes.cost_class] ?? 3))
      || (y.score - x.score));
  if (eligible[0]) eligible[0].chosen = true;
  return Object.freeze({
    chosen: eligible[0] || null,
    ranked: Object.freeze(eligible),
    excluded: Object.freeze(rows.filter((r) => r.score === null)),
  });
}

// WS896: sap thu tu thu provider cho routing that. Caller
// (routeFreeProviderAuto) da loc cung truoc (ZERO-PAYMENT,
// allowlist, lop du lieu, quota con, han kiem tra, key/xac
// nhan); ham nay chi doi thu tu MEM trong nhom da qua cong
// cung bang so lieu hoc, va tu kiem tra lai cong cung catalog
// (chi phi DENY/PAID/UNKNOWN, qua han kiem tra lai, du lieu
// khong cong khai/da loc) de so lieu hoc tot khong bao gio mo
// cong. WS1068: hang chi phi la cong cung thu tu FREE >
// GIFTED > TRIAL (dien tap thay TRIAL dung truoc FREE vi thu
// tu caller/diem hoc); so lieu hoc chi doi thu tu TRONG cung
// hang chi phi, khong bao gio vuot hang. Trong cung hang:
// it mau (< LEARNED_ROUTING_MIN_SAMPLES), suspect, hoac chua co
// so lieu thi diem hoc = 0 nen thu tu mac dinh giu nguyen; du
// mau thi trong so = confidence (tang theo mau, giam theo tuoi
// du lieu). Giai thich loi thuong tung dong.
export function orderProvidersByLearned({ candidates = [],
  learned = {}, dataClass = 'public', now = Date.now(),
  minSamples = LEARNED_ROUTING_MIN_SAMPLES } = {}) {
  const ordered = [];
  const excluded = [];
  (candidates || []).forEach((c, index) => {
    const provider = c?.provider;
    const model = c?.model;
    const cat = FREE_PROVIDER_CATALOG[provider];
    let hardDeny = null;
    if (!cat || !cat.models.includes(model)) {
      hardDeny = 'provider/model ngoai allowlist nen cong cung chan';
    } else if (HARD_DENY_COST.has(cat.cost_class)) {
      hardDeny = 'chi phi khong ro/tra phi (' + cat.cost_class
        + ') nen cong cung chan';
    } else if (!['public', 'filtered', 'public-filtered']
        .includes(dataClass)) {
      hardDeny = 'du lieu khong phai cong khai/da loc nen chan';
    } else if (Date.parse(cat.recheck_by) <= now) {
      hardDeny = 'da qua han kiem tra lai dieu khoan nen tam tat';
    }
    if (hardDeny) {
      excluded.push(Object.freeze({ provider, model,
        default_index: index, score: null, learned_used: false,
        explanation: 'Loai ' + provider + '/' + model + ': '
          + hardDeny + '.' }));
      return;
    }
    const l = learnedAttributes(learned, provider, model, now);
    let score = 0;
    let learnedUsed = false;
    const reasons = ['da qua cong cung (chi phi '
      + cat.cost_class + ', du lieu cong khai/da loc)'];
    if (!l) {
      reasons.push('chua co so lieu hoc, giu thu tu mac dinh');
    } else if (l.suspect) {
      reasons.push('so lieu hoc dang suspect ('
        + (l.suspect_reason || 'mau thuan cong cung')
        + '), bo qua so lieu hoc, giu thu tu mac dinh');
    } else if (l.sample_count < minSamples) {
      reasons.push('moi co ' + l.sample_count + '/' + minSamples
        + ' mau hoc, chua du de doi thu tu mac dinh');
    } else {
      learnedUsed = true;
      const w = l.confidence;
      if (l.success_rate !== 'unknown') {
        score += 40 * w * l.success_rate;
        reasons.push('thanh cong '
          + Math.round(l.success_rate * 100) + '% tren '
          + l.sample_count + ' mau');
      }
      if (l.latency_ms_avg !== 'unknown') {
        score += Math.max(0, 10 - l.latency_ms_avg / 1000) * w;
        reasons.push('trung binh ' + l.latency_ms_avg + 'ms');
      }
      score -= 15 * w * l.quota_hit_rate;
      if (l.quota_hit_rate > 0) {
        reasons.push('hay het quota ('
          + Math.round(l.quota_hit_rate * 100) + '%)');
      }
      const ageDays = Math.max(0,
        (now - Date.parse(l.measured_at)) / DAY);
      reasons.push(ageDays > LEARNED_RECHECK_DAYS
        ? 'so lieu cu ' + Math.round(ageDays)
          + ' ngay nen trong so da giam con '
          + Math.round(w * 100) + '%'
        : 'trong so hoc ' + Math.round(w * 100) + '%');
    }
    ordered.push(Object.freeze({ provider, model,
      cost_class: cat.cost_class,
      cost_tier: COST_TIER[cat.cost_class] ?? 3,
      default_index: index, score: Number(score.toFixed(2)),
      learned_used: learnedUsed,
      sample_count: l?.sample_count ?? 0,
      confidence: l?.confidence ?? 0,
      explanation: provider + '/' + model + ': '
        + reasons.join(', ') + '.' }));
  });
  // WS1068: hang chi phi truoc (FREE > GIFTED > TRIAL), roi diem
  // hoc trong cung hang; bang diem thi thu tu mac dinh thang.
  ordered.sort((x, y) => (x.cost_tier - y.cost_tier)
    || (y.score - x.score)
    || (x.default_index - y.default_index));
  return Object.freeze({ ordered: Object.freeze(ordered),
    excluded: Object.freeze(excluded),
    min_samples: minSamples });
}

function bucketLatency(ms) {
  if (ms === 'unknown') return 'unknown';
  return ms < 1000 ? '<1s' : ms < 3000 ? '1-3s'
    : ms < 10000 ? '3-10s' : '>10s';
}
function weekOf(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

// Xem truoc ban tong hop an danh de chia se. Mac dinh TAT:
// optIn khong phai true thi khong tao gi. Chi bucket + tuan +
// so mau; duoi nguong mau thi bo qua. Khong prompt/noi dung/
// key/IP/danh tinh/thoi gian chinh xac. Khong gui di dau.
export function buildSharePreview(state, { optIn = false,
  minSamples = LEARNED_MIN_TRUSTED_SAMPLES, now = Date.now() } = {}) {
  if (optIn !== true) {
    return Object.freeze({ enabled: false, entries: Object.freeze([]),
      note: 'Chia se thuoc tinh hoc duoc dang tat (mac dinh). '
        + 'Bat tuy chon rieng moi xem truoc duoc ban tong hop.' });
  }
  const entries = [];
  for (const e of Object.values(state || {})) {
    if (e.samples < minSamples || e.suspect) continue;
    const l = learnedAttributes(state, e.provider, e.model, now);
    entries.push(Object.freeze({
      provider: e.provider, model: e.model,
      week: weekOf(e.measured_at),
      sample_bucket: e.samples >= 100 ? '100+' : '20-99',
      success_bucket: l.success_rate === 'unknown' ? 'unknown'
        : l.success_rate >= 0.9 ? '>=90%'
        : l.success_rate >= 0.7 ? '70-90%' : '<70%',
      latency_bucket: bucketLatency(l.latency_ms_avg),
      prompt_cap_chars: l.prompt_cap_chars,
    }));
  }
  return Object.freeze({ enabled: true,
    entries: Object.freeze(entries),
    note: 'Ban xem truoc tren may, chua gui di dau. Cong tong hop/'
      + 'repo chia se la quyet dinh rieng cua Ethan (DEFER).' });
}

// WS895: noi hoc WS894 vao runtime that. Store ben vung trong
// dataDir (cung cho ledger quota + xac nhan thanh toan), ghi
// nguyen tu mode 0600, chi so lieu tong hop: khong prompt/noi
// dung/key/IP/danh tinh. State hong/thieu/sai schema thi ve {}
// an toan (khong chan provider, khong bia so lieu cu).
export const LEARNED_STATE_FILE = 'provider-attributes-learned.json';
export const LEARNED_STATE_SCHEMA = 'cai-provider-attributes-learned-v1';
const TASK_RE = /^[a-z0-9_-]{1,32}$/;
const num = (v, max = 1e12) => (Number.isFinite(v) && v >= 0
  ? Math.min(v, max) : 0);
const int = (v, max = 1e9) => Math.floor(num(v, max));

// Chi giu truong tong hop da biet, ep kieu/so; truong la (prompt,
// key, ip...) bi bo ke ca khi file bi sua tay chen vao.
function sanitizeEntry(key, e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
  const cat = FREE_PROVIDER_CATALOG[e.provider];
  if (!cat || !cat.models.includes(e.model)
      || key !== `${e.provider}/${e.model}`) return null;
  const byTask = {};
  for (const [t, v] of Object.entries(e.by_task || {})) {
    if (TASK_RE.test(t) && v && typeof v === 'object') {
      byTask[t] = { n: int(v.n), ok: Math.min(int(v.ok), int(v.n)) };
    }
  }
  const byHour = {};
  for (const [h, v] of Object.entries(e.by_hour || {})) {
    if (/^([0-9]|1[0-9]|2[0-3])$/.test(h)) byHour[h] = int(v);
  }
  const measured = Date.parse(e.measured_at ?? '');
  return { provider: e.provider, model: e.model,
    samples: int(e.samples), ok: int(e.ok),
    quota_hits: int(e.quota_hits),
    latency_sum_ms: num(e.latency_sum_ms), latency_n: int(e.latency_n),
    tool_ok: int(e.tool_ok), tool_fail: int(e.tool_fail),
    prompt_cap_chars: Number.isFinite(e.prompt_cap_chars)
      ? int(e.prompt_cap_chars, 1e7) : null,
    cost_max_usd: num(e.cost_max_usd, 1e6),
    by_task: byTask, by_hour: byHour,
    measured_at: Number.isFinite(measured)
      ? new Date(measured).toISOString() : null,
    suspect: e.suspect === true,
    suspect_reason: e.suspect === true
      && typeof e.suspect_reason === 'string'
      ? e.suspect_reason.slice(0, 200) : null };
}

export function loadLearnedState(dataDir) {
  if (!dataDir || !path.isAbsolute(dataDir)) return {};
  let data;
  try {
    data = JSON.parse(fs.readFileSync(
      path.join(dataDir, LEARNED_STATE_FILE), 'utf8'));
  } catch { return {}; }
  if (!data || data.schema !== LEARNED_STATE_SCHEMA
      || data.version !== ATTRIBUTE_SCHEMA_VERSION
      || !data.entries || typeof data.entries !== 'object'
      || Array.isArray(data.entries)) return {};
  const out = {};
  for (const [key, e] of Object.entries(data.entries)) {
    const clean = sanitizeEntry(key, e);
    if (clean && clean.samples > 0) out[key] = clean;
  }
  return out;
}

export function saveLearnedState(dataDir, state) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const entries = {};
  for (const [key, e] of Object.entries(state || {})) {
    const clean = sanitizeEntry(key, e);
    if (clean) entries[key] = clean;
  }
  const file = path.join(dataDir, LEARNED_STATE_FILE);
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({
    schema: LEARNED_STATE_SCHEMA, version: ATTRIBUTE_SCHEMA_VERSION,
    entries }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, 0o600);
  return { ok: true, file: LEARNED_STATE_FILE };
}

// Ghi mot quan sat runtime that (routeFreeProvider goi sau khi co
// network call). Chi nhan provider/model trong catalog, chi lay
// truong tong hop; loi ghi tra recorded:false, khong nem loi de
// khong lam hong ket qua provider. Khoa ghi don gian chong ghi
// de nhau; khoa cu >30s (tien trinh chet) thi don.
export function recordRuntimeObservation(dataDir, obs = {}) {
  const cat = FREE_PROVIDER_CATALOG[obs.provider];
  if (!dataDir || !path.isAbsolute(dataDir)) {
    return { recorded: false, reason: 'thieu dataDir tuyet doi' };
  }
  if (!cat || !cat.models.includes(obs.model)) {
    return { recorded: false,
      reason: 'provider/model ngoai catalog' };
  }
  const lock = path.join(dataDir, `${LEARNED_STATE_FILE}.lock`);
  let fd = null;
  try {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    try { fd = fs.openSync(lock, 'wx', 0o600); } catch {
      const st = fs.statSync(lock);
      if (Date.now() - st.mtimeMs <= 30_000) {
        return { recorded: false,
          reason: 'dang ghi so lieu khac, bo qua mau nay' };
      }
      fs.unlinkSync(lock);
      fd = fs.openSync(lock, 'wx', 0o600);
    }
    const clean = {
      provider: obs.provider, model: obs.model,
      task: TASK_RE.test(String(obs.task || ''))
        ? String(obs.task) : 'unknown',
      ok: obs.ok === true, quota_hit: obs.quota_hit === true,
      latency_ms: Number.isFinite(obs.latency_ms)
        ? num(obs.latency_ms, 3_600_000) : undefined,
      tool_ok: typeof obs.tool_ok === 'boolean'
        ? obs.tool_ok : undefined,
      prompt_chars: Number.isFinite(obs.prompt_chars)
        ? int(obs.prompt_chars, 1e7) : undefined,
      prompt_rejected_too_long:
        obs.prompt_rejected_too_long === true,
      cost_usd: Number.isFinite(obs.cost_usd)
        ? num(obs.cost_usd, 1e6) : undefined,
      at: Number.isFinite(Date.parse(obs.at ?? ''))
        ? new Date(obs.at).toISOString()
        : new Date().toISOString(),
    };
    const next = recordObservation(loadLearnedState(dataDir), clean);
    saveLearnedState(dataDir, next);
    return { recorded: true, provider: clean.provider,
      model: clean.model,
      sample_count: next[`${clean.provider}/${clean.model}`].samples };
  } catch (err) {
    return { recorded: false,
      reason: 'ghi so lieu hoc that bai (' + (err?.code || 'loi')
        + '), ket qua provider giu nguyen' };
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch { /* xong */ } }
    if (fd !== null) { try { fs.unlinkSync(lock); } catch { /* xong */ } }
  }
}

const KNOWN_KINDS = new Set(['chat', 'search', 'scrape',
  'scrape-search', 'embed-rerank', 'mcp-inspect']);

// Trang thai xep hang cho monitor: loc cung truoc, xep hang mem
// sau, giai thich loi thuong; chi so lieu tong hop da hoc.
export function providerAttributeStatus(dataDir,
  { kind, dataClass = 'public', now = Date.now() } = {}) {
  if (kind !== undefined && !KNOWN_KINDS.has(kind)) {
    return { ok: false, reason: 'KIND_INVALID',
      notice: 'Loai viec khong ro. Chon chat, search, scrape, '
        + 'scrape-search, embed-rerank hoac mcp-inspect.',
      chosen: null, ranked: [], excluded: [] };
  }
  const learned = loadLearnedState(dataDir);
  const r = rankProviders({ task: { kind, data_class: dataClass },
    learned, now });
  const row = (x) => ({ provider: x.provider, model: x.model,
    kind: x.attributes.kind, cost_class: x.attributes.cost_class,
    score: x.score, chosen: x.chosen, explanation: x.explanation,
    learned: learnedAttributes(learned, x.provider, x.model, now) });
  return { ok: true, kind: kind ?? 'tat-ca',
    routing_min_samples: LEARNED_ROUTING_MIN_SAMPLES,
    notice: 'Xep hang tu so lieu dung that tren may nay; cong cung '
      + 'chi phi/du lieu/han kiem tra luon thang so lieu hoc. '
      + 'Routing that chi doi thu tu mem khi du '
      + LEARNED_ROUTING_MIN_SAMPLES + ' mau hoc tro len, it mau '
      + 'thi giu thu tu mac dinh. '
      + 'Khong chua prompt, key hay noi dung viec.',
    chosen: r.chosen ? row(r.chosen) : null,
    ranked: r.ranked.map(row), excluded: r.excluded.map(row) };
}
