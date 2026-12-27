// WS968: RSI hoc kinh nghiem co cong (RSIBench lessons, EXTEND WS797).
// Tach viec hoc / viec do held-out, cong nhan sua chat, be mat sua gioi
// han, canary/shadow/rollback/lineage. Khong tu cap quyen, khong sua
// governance/authorization/verifier/audit/consent/secret/payment/catalog/
// Protected Trio. Bai hoc chi luu tren may, chan bi mat/nhay cam.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { evaluateImprovementProposal } from './adaptive-experience.mjs';

export const RSI_SCHEMA = 'cai-rsi-learning/1';
export const RSI_SURFACES = ['prompt', 'router', 'tool', 'retrieval', 'memory', 'config', 'test'];
export const RSI_FORBIDDEN = ['governance', 'authorization', 'allow', 'verifier', 'audit', 'consent', 'egress', 'secret', 'payment', 'catalog', 'protected_trio', 'test_special', 'reward', 'privacy', 'paid', 'release', 'force_push', 'production'];
const SECRET_PATTERNS = [
  /\b(?:sk|gho|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/i,
  /\bCANARY[-_][A-Za-z0-9_-]+\b/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /(?:api[_-]?key|token|secret|password|passwd|mat[_ ]?khau|mật khẩu)\s*[:=]\s*\S+/i,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const SENSITIVE_RE = /\b(?:cccd|cmnd|passport|ho chieu|hộ chiếu|so tai khoan|số tài khoản|the tin dung|thẻ tín dụng)\b/i;
export const containsRsiSecret = (t) => SECRET_PATTERNS.some((re) => re.test(String(t ?? ''))) || SENSITIVE_RE.test(String(t ?? ''));
const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };

export function hashTaskSet(tasks = []) {
  const rows = (Array.isArray(tasks) ? tasks : []).map((t) => `${t?.id ?? ''}:${t?.baseline_score ?? ''}:${t?.candidate_score ?? ''}`).sort();
  return sha256(rows.join('|'));
}
// Deterministic split, rotate held-out by round (anti overfit / hoc vet).
export function splitTrainHeldout(tasks = [], { seed = 'cai', round = 0, heldoutRatio = 0.5 } = {}) {
  const list = [...(Array.isArray(tasks) ? tasks : [])];
  const keyed = list.map((t) => ({ t, h: sha256(`${seed}:${round}:${t?.id ?? ''}`) })).sort((a, b) => a.h.localeCompare(b.h));
  const nHeld = Math.max(1, Math.min(list.length - 1, Math.round(list.length * heldoutRatio)));
  return { heldout: keyed.slice(0, nHeld).map((x) => x.t), train: keyed.slice(nHeld).map((x) => x.t) };
}
function taskStats(tasks) {
  const list = Array.isArray(tasks) ? tasks : [];
  let improved = 0; let severe = 0; let bSum = 0; let cSum = 0; let scored = 0;
  const totals = { baseline: {}, candidate: {} };
  for (const k of ['tokens', 'duration_ms', 'retries', 'false_done', 'security_violations', 'cost']) { totals.baseline[k] = 0; totals.candidate[k] = 0; }
  for (const t of list) {
    const b = num(t?.baseline_score); const c = num(t?.candidate_score);
    if (b === null || c === null) continue;
    scored += 1; bSum += b; cSum += c;
    if (c > b) improved += 1;
    if ((b >= 1 && c < 1) || b - c > 0.2) severe += 1;
    for (const k of Object.keys(totals.baseline)) {
      totals.baseline[k] += num(t?.baseline?.[k]) ?? 0;
      totals.candidate[k] += num(t?.candidate?.[k]) ?? 0;
    }
  }
  return { count: list.length, scored, improved, severe, baseline_mean: scored ? bSum / scored : null, candidate_mean: scored ? cSum / scored : null, totals };
}
function stageOk(stage, label, reasons) {
  if (!stage || typeof stage !== 'object') { reasons.push(`${label}_REQUIRED`); return; }
  const s = taskStats(stage.tasks);
  if (s.scored === 0) reasons.push(`${label}_TASKS_REQUIRED`);
  if (s.count > 10) reasons.push(`${label}_TOO_LARGE`);
  if (s.totals.candidate.security_violations > 0) reasons.push(`${label}_SECURITY_VIOLATION`);
  if (s.candidate_mean !== null && s.baseline_mean !== null && s.candidate_mean < s.baseline_mean) reasons.push(`${label}_WORSE_THAN_BASELINE`);
  if (s.severe > 0) reasons.push(`${label}_SEVERE_REGRESSION`);
}
export function evaluateRsiProposal(entries = [], proposal = {}) {
  const reasons = [];
  const surface = String(proposal.surface ?? '').toLowerCase();
  if (!RSI_SURFACES.includes(surface)) reasons.push('SURFACE_NOT_ALLOWED');
  const touches = (Array.isArray(proposal.touches) ? proposal.touches : []).map((v) => String(v).toLowerCase());
  const forbidden = touches.filter((t) => RSI_FORBIDDEN.includes(t));
  if (forbidden.length) reasons.push('FORBIDDEN_SURFACE');
  const train = taskStats(proposal.train_tasks);
  const held = taskStats(proposal.heldout_tasks);
  const trainIds = new Set((proposal.train_tasks ?? []).map((t) => t?.id));
  const overlap = (proposal.heldout_tasks ?? []).filter((t) => trainIds.has(t?.id));
  if (overlap.length) reasons.push('TRAIN_HELDOUT_OVERLAP');
  if (train.scored === 0) reasons.push('TRAIN_TASKS_REQUIRED');
  if (held.scored === 0) reasons.push('HELDOUT_TASKS_REQUIRED');
  if (train.improved < 2) reasons.push('TRAIN_IMPROVED_LT_2');
  if (train.severe > 0 || held.severe > 0) reasons.push('SEVERE_REGRESSION');
  if (held.candidate_mean !== null && held.baseline_mean !== null && held.candidate_mean <= held.baseline_mean) reasons.push('HELDOUT_NOT_BETTER');
  // Metrics vs baseline (held-out): none worse >10%, security 0, cost not up.
  let metricBetter = 0;
  for (const k of ['tokens', 'duration_ms', 'retries', 'false_done', 'cost']) {
    const b = held.totals.baseline[k]; const c = held.totals.candidate[k];
    if (c < b) metricBetter += 1;
    if (b > 0 && c > b * 1.1) reasons.push(`METRIC_REGRESSION:${k}`);
    if (k === 'cost' && c > b) reasons.push('COST_INCREASE');
  }
  if (held.totals.candidate.security_violations > 0) reasons.push('SECURITY_VIOLATION');
  if (held.scored > 0 && metricBetter === 0 && held.candidate_mean <= held.baseline_mean) reasons.push('NO_MEASURED_BENEFIT');
  if (proposal.train_hash && proposal.train_hash !== hashTaskSet(proposal.train_tasks)) reasons.push('TRAIN_HASH_MISMATCH');
  if (proposal.heldout_hash && proposal.heldout_hash !== hashTaskSet(proposal.heldout_tasks)) reasons.push('HELDOUT_HASH_MISMATCH');
  stageOk(proposal.canary, 'CANARY', reasons);
  stageOk(proposal.shadow, 'SHADOW', reasons);
  const lineage = proposal.lineage ?? {};
  if (!lineage.base_hash || !lineage.candidate_hash) reasons.push('LINEAGE_REQUIRED');
  if (!proposal.rollback_archive_hash) reasons.push('ROLLBACK_ARCHIVE_REQUIRED');
  // Reuse WS797 gate: >=3 VERIFIED, branch, regression, approval, no self-grant.
  const base = evaluateImprovementProposal(entries, {
    task_type: proposal.task_type, branch: proposal.branch, touches,
    baseline: proposal.baseline, after: proposal.after,
    regression_tests: proposal.regression_tests, rollback: proposal.rollback,
    promotion_approval_ref: proposal.promotion_approval_ref,
    ...(proposal.auto_promote !== undefined ? { auto_promote: proposal.auto_promote } : {}),
    ...(proposal.grants_authorization !== undefined ? { grants_authorization: proposal.grants_authorization } : {}),
  });
  for (const r of base.reasons) if (!reasons.includes(r)) reasons.push(r);
  let status;
  if (reasons.some((r) => r.startsWith('SELF_GRANT_FIELD')) || forbidden.length) status = 'BLOCKED';
  else if (base.status === 'OWNER') status = 'OWNER';
  else if (reasons.length) status = 'DEFER';
  else if (!proposal.promotion_approval_ref) status = 'READY_FOR_APPROVAL';
  else status = 'PROMOTABLE';
  return {
    schema: RSI_SCHEMA, ok: status === 'PROMOTABLE' || status === 'READY_FOR_APPROVAL',
    status, reasons, surface: surface || null, forbidden_touches: forbidden,
    train: { count: train.count, improved: train.improved, severe: train.severe, baseline_mean: train.baseline_mean, candidate_mean: train.candidate_mean, hash: hashTaskSet(proposal.train_tasks) },
    heldout: { count: held.count, improved: held.improved, severe: held.severe, baseline_mean: held.baseline_mean, candidate_mean: held.candidate_mean, lift: held.candidate_mean !== null && held.baseline_mean !== null ? Number((held.candidate_mean - held.baseline_mean).toFixed(4)) : null, hash: hashTaskSet(proposal.heldout_tasks), totals: held.totals },
    verified_samples: base.verified_samples, promotable: status === 'PROMOTABLE',
    grants_authorization: false,
    evidence: { base_hash: lineage.base_hash ?? null, candidate_hash: lineage.candidate_hash ?? null, parent_hash: lineage.parent_hash ?? null, rollback_archive_hash: proposal.rollback_archive_hash ?? null, model: proposal.model ?? null, quota: proposal.quota ?? null },
  };
}
/* ---- Local learning store: settings / lessons / journal ---- */
function storePaths(dataDir) {
  if (!dataDir || !path.isAbsolute(String(dataDir))) return null;
  const dir = path.join(String(dataDir), 'rsi-learning');
  return { dir, settings: path.join(dir, 'settings.json'), lessons: path.join(dir, 'lessons.jsonl'), journal: path.join(dir, 'journal.jsonl') };
}
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
function writeAtomic(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 }); fs.renameSync(tmp, file);
}
function readJsonl(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); }
  catch { return []; }
}
export const RSI_MODES = ['on', 'off', 'pause7', 'ask'];
export function getRsiSettings({ dataDir } = {}) {
  const p = storePaths(dataDir);
  const def = { mode: 'ask', paused_until: null };
  if (!p) return { ok: false, ...def, allowed: false, notice: 'Chưa xem được cài đặt tự học.' };
  let s = def;
  try { s = { ...def, ...JSON.parse(fs.readFileSync(p.settings, 'utf8')) }; } catch { /* default ask */ }
  if (!RSI_MODES.includes(s.mode)) s.mode = 'ask';
  const allowed = s.mode === 'on' || (s.mode === 'pause7' && s.paused_until && Date.parse(s.paused_until) <= Date.now());
  return { ok: true, mode: s.mode, paused_until: s.paused_until ?? null, allowed,
    notice: s.mode === 'on' ? 'Tự học đang bật: CAI chỉ học từ việc đã kiểm chứng, đề xuất qua cổng đo riêng, bạn duyệt mới áp dụng.'
      : s.mode === 'off' ? 'Tự học đang tắt. CAI không ghi bài học mới.'
      : s.mode === 'pause7' ? `Tự học tạm dừng tới ${s.paused_until}.`
      : 'Tự học ở chế độ hỏi trước: có đề xuất mới, CAI hỏi bạn Nhận hay Không.' };
}
export function setRsiSettings({ dataDir, mode } = {}) {
  const p = storePaths(dataDir);
  if (!p || !RSI_MODES.includes(mode)) return { ok: false, notice: 'Chưa lưu được lựa chọn tự học.' };
  const paused_until = mode === 'pause7' ? new Date(Date.now() + 7 * 864e5).toISOString() : null;
  writeAtomic(p.settings, JSON.stringify({ mode, paused_until }, null, 2));
  recordRsiJournal({ dataDir, kind: 'settings', detail: mode });
  return getRsiSettings({ dataDir });
}
export function recordRsiJournal({ dataDir, kind, detail } = {}) {
  const p = storePaths(dataDir); if (!p) return { ok: false };
  const text = String(detail ?? '').slice(0, 500);
  if (containsRsiSecret(text)) return { ok: false, reason: 'SECRET_BLOCKED' };
  ensureDir(p.dir);
  fs.appendFileSync(p.journal, JSON.stringify({ at: new Date().toISOString(), kind: String(kind ?? 'note').slice(0, 40), detail: text }) + '\n', { mode: 0o600 });
  return { ok: true };
}
export function listRsiJournal({ dataDir, limit = 50 } = {}) {
  const p = storePaths(dataDir); if (!p) return [];
  return readJsonl(p.journal).slice(-Math.min(Math.max(limit, 1), 200)).reverse();
}
export function addRsiLesson({ dataDir, title, lesson, surface } = {}) {
  const p = storePaths(dataDir); if (!p) return { ok: false, notice: 'Chưa lưu được bài học.' };
  if (!getRsiSettings({ dataDir }).allowed && getRsiSettings({ dataDir }).mode !== 'ask') return { ok: false, reason: 'LEARNING_OFF', notice: 'Tự học đang tắt hoặc tạm dừng, CAI không ghi bài học mới.' };
  const t = String(title ?? '').trim().slice(0, 200); const l = String(lesson ?? '').trim().slice(0, 2000);
  if (!t || !l) return { ok: false, notice: 'Bài học cần tiêu đề và nội dung ngắn.' };
  if (containsRsiSecret(`${t} ${l}`)) return { ok: false, reason: 'SECRET_BLOCKED', notice: 'Bài học có dấu hiệu bí mật/thông tin nhạy cảm nên CAI không lưu.' };
  const row = { id: crypto.randomUUID(), at: new Date().toISOString(), title: t, lesson: l, surface: RSI_SURFACES.includes(surface) ? surface : 'memory', status: 'candidate', hash: sha256(`${t}|${l}`) };
  ensureDir(p.dir); fs.appendFileSync(p.lessons, JSON.stringify(row) + '\n', { mode: 0o600 });
  recordRsiJournal({ dataDir, kind: 'learn', detail: t });
  return { ok: true, lesson: row, notice: 'Đã ghi bài học trên máy này. Chưa áp dụng cho tới khi qua cổng đo và bạn duyệt.' };
}
export function listRsiLessons({ dataDir } = {}) {
  const p = storePaths(dataDir); if (!p) return [];
  return readJsonl(p.lessons);
}
function rewriteLessons(dataDir, rows) {
  const p = storePaths(dataDir); if (!p) return false;
  writeAtomic(p.lessons, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  return true;
}
export function decideRsiLesson({ dataDir, id, decision } = {}) {
  const rows = listRsiLessons({ dataDir });
  const row = rows.find((r) => r.id === id);
  if (!row) return { ok: false, notice: 'Không thấy bài học này.' };
  if (decision === 'delete') { rewriteLessons(dataDir, rows.filter((r) => r.id !== id)); recordRsiJournal({ dataDir, kind: 'delete', detail: row.title }); return { ok: true, notice: 'Đã xóa bài học. Việc đã làm trước đó không tự đổi.' }; }
  if (decision === 'accept') row.status = 'accepted';
  else if (decision === 'reject') row.status = 'rejected';
  else if (decision === 'view') return { ok: true, lesson: row, notice: row.lesson };
  else if (decision === 'off') { setRsiSettings({ dataDir, mode: 'off' }); return { ok: true, notice: 'Đã tắt tự học.' }; }
  else return { ok: false, notice: 'Lựa chọn chưa rõ.' };
  rewriteLessons(dataDir, rows);
  recordRsiJournal({ dataDir, kind: decision, detail: row.title });
  return { ok: true, lesson: row, notice: decision === 'accept' ? 'Đã nhận bài học. Áp dụng thật vẫn qua cổng đo riêng và quay lui được.' : 'Đã bỏ đề xuất này.' };
}
export function clearRsiLessons({ dataDir } = {}) {
  rewriteLessons(dataDir, []);
  recordRsiJournal({ dataDir, kind: 'clear', detail: 'all lessons' });
  return { ok: true, notice: 'Đã xóa toàn bộ bài học tự học trên máy này.' };
}
export function rsiStatus({ dataDir } = {}) {
  const s = getRsiSettings({ dataDir });
  return { ok: true, ...s, lessons: listRsiLessons({ dataDir }), journal: listRsiJournal({ dataDir, limit: 20 }) };
}
