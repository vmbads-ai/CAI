// WS900: kho y tuong/bai hoc truy xuat nhanh.
// 3 lop: ghi nhanh hop thu y tuong -> the bai hoc co khuon -> bai hoc
// verified moi DE XUAT nang quy tac KB (khong tu sua KB chuan).
// Ban goc la file van ban nguoi doc duoc (ideas.jsonl/lessons.jsonl +
// LESSONS.md render); chi muc index.json la chi muc dao nguoc dung lai
// duoc tu ban goc. Khong dung node:sqlite vi Node 18 (CI + nguoi dung)
// chua co (chi tu Node 22.5), khong them dependency. REUSE stripAccents
// (tim tieng Viet khong dau) + containsSecretPattern (chan bi mat).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
// Tu chua (khong import product-* khac): tranh vong import va keo module
// san pham vao tier MVP cua intake. stripAccents cung cong thuc
// product-onboarding; mau bi mat dong bo product-free-task WS855.
const stripAccents = (text) => String(text ?? '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
const SECRET_PATTERNS = [
  /\b(?:sk|gho|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/i,
  /\bCANARY[-_][A-Za-z0-9_-]+\b/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[A-Za-z0-9_-]{20,}\b/,
  /\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /(?:api[_-]?key|token|secret|password|passwd|mat[_ ]?khau|mật khẩu|chia[_ ]?khoa|chìa khóa)\s*[:=]\s*\S+/i,
  /\bAuthorization\s*:\s*\S+/i,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];
const containsSecretPattern = (t) => SECRET_PATTERNS.some((re) => re.test(String(t ?? '')));

export const LESSONS_LIMITS = {
  ideaMaxChars: 2000, fieldMaxChars: 4000, titleMaxChars: 200,
  packetMaxChars: 1500, packetMaxLessons: 3, searchDefaultLimit: 5,
};
export const LESSON_STATUSES = ['candidate', 'verified', 'outdated', 'rejected'];
const CANARY_RE = /\bCANARY[-_][A-Za-z0-9_-]+\b/i;
const STOP = new Set(['la', 'va', 'cua', 'cho', 'khi', 'thi', 'de', 'trong', 'mot', 'cac', 'khong', 'co', 'duoc', 'nay', 'do', 'voi', 'tu', 'den', 'the', 'nao', 'gi', 'hay', 'nen', 'phai', 'da', 'se', 'bi', 've', 'o', 'a']);
const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const hasSecret = (t) => containsSecretPattern(String(t ?? '')) || CANARY_RE.test(String(t ?? ''));
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const normTags = (tags) => [...new Set((Array.isArray(tags) ? tags : String(tags ?? '').split(','))
  .map((t) => stripAccents(clean(t, 60)).replace(/\s+/g, '-')).filter(Boolean))].slice(0, 12);
export function lessonTokens(text) {
  return [...new Set(stripAccents(text).split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !STOP.has(t)))];
}
function vaultDir(dataDir) {
  if (!dataDir || !path.isAbsolute(String(dataDir))) return null;
  return path.join(String(dataDir), 'lessons-vault');
}
function paths(dataDir) {
  const dir = vaultDir(dataDir);
  if (!dir) return null;
  return { dir, ideas: path.join(dir, 'ideas.jsonl'), lessons: path.join(dir, 'lessons.jsonl'),
    md: path.join(dir, 'LESSONS.md'), index: path.join(dir, 'index.json'),
    metrics: path.join(dir, 'metrics.json') };
}
function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); }
function readJsonl(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function writeAtomic(file, text) {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function writeJsonl(file, rows) {
  writeAtomic(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
}
function readMetrics(p) {
  try { return { capture: 0, duplicates: 0, promoted: 0, searches: 0, hits: 0, totalSearchMs: 0, lastSearchMs: 0, ...JSON.parse(fs.readFileSync(p.metrics, 'utf8')) }; }
  catch { return { capture: 0, duplicates: 0, promoted: 0, searches: 0, hits: 0, totalSearchMs: 0, lastSearchMs: 0 }; }
}
function bumpMetrics(p, patch) {
  const m = readMetrics(p);
  for (const [k, v] of Object.entries(patch)) m[k] = (m[k] ?? 0) + v;
  if (patch.lastSearchMs !== undefined) m.lastSearchMs = patch.lastSearchMs;
  writeAtomic(p.metrics, JSON.stringify(m, null, 2) + '\n');
  return m;
}
function renderMarkdown(ideas, lessons) {
  const lines = ['# Kho ý tưởng / bài học của CAI', '',
    'Bản gốc người đọc được. Chỉ mục truy xuất dựng lại được từ file này và các file .jsonl cùng thư mục.', '',
    '## Bài học', ''];
  for (const l of lessons) {
    lines.push(`### [${l.status}] ${l.title}`, '',
      `- Mã: ${l.id} · Tin cậy: ${l.confidence} · Tạo: ${l.createdAt} · Xem lại: ${l.reviewBy || 'chưa đặt'} · Nhãn: ${l.tags.join(', ') || '-'}`,
      `- Bối cảnh: ${l.context}`, `- Quyết định: ${l.decision}`,
      `- Bằng chứng: ${l.evidence}`, `- Áp dụng khi: ${l.applyWhen}`, '');
  }
  lines.push('## Hộp thư ý tưởng chưa chắt lọc', '');
  for (const i of ideas.filter((x) => !x.promotedTo)) {
    lines.push(`- (${i.createdAt}${i.workPackage ? ` · ${i.workPackage}` : ''}) ${i.text}`);
  }
  lines.push('');
  return lines.join('\n');
}
function persist(p, ideas, lessons) {
  writeJsonl(p.ideas, ideas);
  writeJsonl(p.lessons, lessons);
  writeAtomic(p.md, renderMarkdown(ideas, lessons));
  rebuildIndex(p, lessons);
}
function rebuildIndex(p, lessons = readJsonl(p.lessons)) {
  const tokens = {};
  for (const l of lessons) {
    const bag = lessonTokens(`${l.title} ${l.context} ${l.decision} ${l.applyWhen} ${l.tags.join(' ')}`);
    for (const t of bag) (tokens[t] ??= []).push(l.id);
  }
  const index = { schema: 'cai-lessons-index-v1', builtAt: new Date().toISOString(),
    lessonCount: lessons.length, tokens };
  writeAtomic(p.index, JSON.stringify(index) + '\n');
  return index;
}
export function rebuildLessonIndex({ dataDir } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  ensureDir(p.dir);
  const lessons = readJsonl(p.lessons);
  const index = rebuildIndex(p, lessons);
  return { ok: true, lessonCount: index.lessonCount, tokenCount: Object.keys(index.tokens).length };
}
function guardText(fields) {
  for (const [name, value] of Object.entries(fields)) {
    if (hasSecret(value)) return { ok: false, reason: 'SECRET_BLOCKED', field: name,
      notice: 'CAI thấy dấu vết mật khẩu/chìa khóa nên không lưu. Xóa phần đó rồi ghi lại.' };
  }
  return null;
}
export function captureIdea({ dataDir, text, workPackage = '', context = '', tags = [], now = Date.now() } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  const body = clean(text, LESSONS_LIMITS.ideaMaxChars);
  if (body.length < 3) return { ok: false, reason: 'EMPTY', notice: 'Viết rõ ý tưởng giúp CAI.' };
  const blocked = guardText({ text: body, context });
  if (blocked) return blocked;
  ensureDir(p.dir);
  const ideas = readJsonl(p.ideas);
  const hash = sha256(lessonTokens(body).join(' ') || stripAccents(body));
  const dup = ideas.find((i) => i.hash === hash);
  if (dup) { bumpMetrics(p, { duplicates: 1 }); return { ok: true, duplicate: true, idea: dup }; }
  const idea = { id: `idea-${hash.slice(0, 12)}`, text: body, hash,
    workPackage: clean(workPackage, 60), context: clean(context, 500),
    tags: normTags(tags), createdAt: new Date(now).toISOString(), promotedTo: null };
  ideas.push(idea);
  persist(p, ideas, readJsonl(p.lessons));
  bumpMetrics(p, { capture: 1 });
  return { ok: true, duplicate: false, idea };
}
export function promoteIdea({ dataDir, ideaId = '', title, context = '', decision = '',
  evidence = '', applyWhen = '', tags = [], confidence = 0.5, reviewDays = 90,
  status = 'candidate', now = Date.now() } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  const card = { title: clean(title, LESSONS_LIMITS.titleMaxChars),
    context: clean(context, LESSONS_LIMITS.fieldMaxChars),
    decision: clean(decision, LESSONS_LIMITS.fieldMaxChars),
    evidence: clean(evidence, LESSONS_LIMITS.fieldMaxChars),
    applyWhen: clean(applyWhen, LESSONS_LIMITS.fieldMaxChars) };
  if (!card.title || !card.decision) return { ok: false, reason: 'MISSING_FIELD', notice: 'Bài học cần tiêu đề và quyết định.' };
  const blocked = guardText(card);
  if (blocked) return blocked;
  if (!LESSON_STATUSES.includes(status)) return { ok: false, reason: 'STATUS_INVALID' };
  ensureDir(p.dir);
  const ideas = readJsonl(p.ideas);
  const lessons = readJsonl(p.lessons);
  const hash = sha256(lessonTokens(`${card.title} ${card.decision}`).join(' '));
  const dup = lessons.find((l) => l.hash === hash);
  if (dup) { bumpMetrics(p, { duplicates: 1 }); return { ok: true, duplicate: true, lesson: dup }; }
  const lesson = { id: `lesson-${hash.slice(0, 12)}`, hash, ...card,
    tags: normTags(tags), confidence: Math.min(1, Math.max(0, Number(confidence) || 0)),
    createdAt: new Date(now).toISOString(),
    reviewBy: new Date(now + Math.max(1, Number(reviewDays) || 90) * 86400000).toISOString(),
    status, sourceIdeaId: clean(ideaId, 80) || null };
  lessons.push(lesson);
  if (ideaId) {
    const idea = ideas.find((i) => i.id === ideaId);
    if (idea) idea.promotedTo = lesson.id;
  }
  persist(p, ideas, lessons);
  bumpMetrics(p, { promoted: 1 });
  return { ok: true, duplicate: false, lesson };
}
export function updateLessonStatus({ dataDir, id, status, now = Date.now() } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  if (!LESSON_STATUSES.includes(status)) return { ok: false, reason: 'STATUS_INVALID' };
  const lessons = readJsonl(p.lessons);
  const lesson = lessons.find((l) => l.id === id);
  if (!lesson) return { ok: false, reason: 'NOT_FOUND' };
  lesson.status = status;
  lesson.updatedAt = new Date(now).toISOString();
  persist(p, readJsonl(p.ideas), lessons);
  return { ok: true, lesson };
}
export function listLessons({ dataDir, status = '' } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID', lessons: [], ideas: [] };
  const lessons = readJsonl(p.lessons).filter((l) => !status || l.status === status);
  return { ok: true, lessons, ideas: readJsonl(p.ideas), metrics: readMetrics(p) };
}
export function searchLessons({ dataDir, query = '', tags = [], limit = LESSONS_LIMITS.searchDefaultLimit,
  includeOutdated = false, record = true } = {}) {
  const started = performance.now();
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID', results: [] };
  const lessons = readJsonl(p.lessons);
  let index;
  try { index = JSON.parse(fs.readFileSync(p.index, 'utf8')); } catch { index = rebuildIndex(p, lessons); }
  if (index.lessonCount !== lessons.length) index = rebuildIndex(p, lessons);
  const qTokens = lessonTokens(query);
  const wantTags = normTags(tags);
  const scores = new Map();
  for (const t of qTokens) {
    for (const id of index.tokens[t] ?? []) scores.set(id, (scores.get(id) ?? 0) + 1);
  }
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const results = [...scores.entries()]
    .map(([id, hits]) => ({ lesson: byId.get(id), hits }))
    .filter(({ lesson }) => lesson && (includeOutdated || !['outdated', 'rejected'].includes(lesson.status)))
    .filter(({ lesson }) => wantTags.every((t) => lesson.tags.includes(t)))
    .map(({ lesson, hits }) => {
      const titleHits = lessonTokens(lesson.title).filter((t) => qTokens.includes(t)).length;
      const score = Math.round((hits + titleHits * 2 + (lesson.status === 'verified' ? 1 : 0)
        + lesson.confidence) * 100) / 100;
      return { ...lesson, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(20, Number(limit) || LESSONS_LIMITS.searchDefaultLimit)));
  const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
  const metrics = record ? bumpMetrics(p, { searches: 1, hits: results.length ? 1 : 0,
    totalSearchMs: elapsedMs, lastSearchMs: elapsedMs }) : readMetrics(p);
  return { ok: true, results, elapsedMs, metrics };
}
export function lessonsForTask({ dataDir, prompt = '', objective = '',
  limit = LESSONS_LIMITS.packetMaxLessons, maxChars = LESSONS_LIMITS.packetMaxChars, record = true } = {}) {
  const r = searchLessons({ dataDir, query: `${objective} ${prompt}`, limit, record });
  if (!r.ok || !r.results.length) return { ok: r.ok, packet: '', lessons: [], elapsedMs: r.elapsedMs ?? 0 };
  const lines = ['Bài học liên quan từ kho CAI (gợi ý, bài verified mới là chuẩn đã kiểm chứng):'];
  for (const l of r.results) {
    lines.push(`- [${l.status}] ${l.title}: ${l.decision} (áp dụng khi: ${l.applyWhen || 'liên quan'}; bằng chứng: ${l.evidence || 'chưa ghi'})`);
  }
  let packet = lines.join('\n');
  if (packet.length > maxChars) packet = packet.slice(0, maxChars - 1) + '…';
  return { ok: true, packet, lessons: r.results.map((l) => l.id), elapsedMs: r.elapsedMs };
}
export function proposeKbRule({ dataDir, id } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  const lesson = readJsonl(p.lessons).find((l) => l.id === id);
  if (!lesson) return { ok: false, reason: 'NOT_FOUND' };
  if (lesson.status !== 'verified') return { ok: false, reason: 'NOT_VERIFIED',
    notice: 'Chỉ bài học đã kiểm chứng mới đề xuất nâng thành quy tắc KB.' };
  return { ok: true, proposal: `Quy tắc đề xuất (chờ duyệt, chưa sửa KB chuẩn): ${lesson.title} — ${lesson.decision} Áp dụng khi: ${lesson.applyWhen}. Bằng chứng: ${lesson.evidence}.` };
}
export function lessonsSummary({ dataDir } = {}) {
  const p = paths(dataDir);
  if (!p) return { ok: false, reason: 'DATA_DIR_INVALID' };
  const lessons = readJsonl(p.lessons);
  const byStatus = {};
  for (const l of lessons) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1;
  return { ok: true, ideas: readJsonl(p.ideas).length, lessons: lessons.length,
    byStatus, metrics: readMetrics(p),
    notice: `Kho bài học: ${lessons.length} thẻ, ${readJsonl(p.ideas).length} ý tưởng.` };
}
