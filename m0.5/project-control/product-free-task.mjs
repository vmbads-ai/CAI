// WS827: giao viec TU DO qua /bat-dau co kiem chung + lich su/tim lai ket qua.
// REUSE product-sample-task (OpenCode model free mac dinh khong key, HOME cach
// ly, bo bien key, quota notice), product-trust redactDiagnostics,
// product-onboarding platformPaths/stripAccents. Khong module trung
// intake/governance: day la lop san pham giao viec don gian cho nguoi moi,
// chi du lieu cong khai/da loc, khong paid fallback, khong key rieng.
// Prompt co dau vet mat khau/chia khoa bi CHAN truoc khi gui model va khong
// luu nguyen van vao lich su. Verifier doc lap tat dinh (khong hoi lai model).
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_FREE_MODEL, isDefaultFreeModel, opencodeSampleRunner, classifySampleFailure,
} from './product-sample-task.mjs';
import { platformPaths, stripAccents } from './product-onboarding.mjs';
import { redactDiagnostics } from './product-trust.mjs';

export const FREE_TASK_LIMITS = {
  promptMinChars: 3, promptMaxChars: 2000, resultMaxChars: 8000, historyMaxEntries: 200,
};

// WS855 audit canary: truoc day chi bat sk/ghp/xox + dang khoa=gia-tri;
// canary tran, AKIA/AIza/hf_/glpat/JWT va "mat khau la X" lot qua moi
// dau vao (free-task/research/organize/resilience dung chung ham nay).
const SECRET_PATTERNS = [
  /\b(?:sk|gho|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/i,
  /\bCANARY[-_][A-Za-z0-9_-]+\b/i,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\bAIza[A-Za-z0-9_-]{20,}\b/,
  /\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/i,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /(?:api[_-]?key|token|secret|password|passwd|mat[_ ]?khau|mật khẩu|chia[_ ]?khoa|chìa khóa)\s*[:=]\s*\S+/i,
  /(?:password|passwd|mat[_ ]?khau|mật khẩu|api[_-]?key|token|secret)\s+(?:la|là|is)\s+(?!gi\b|gì\b|what\b|required\b|needed\b|empty\b|trong\b|trống\b)\S{6,}/i,
  /\bAuthorization\s*:\s*\S+/i,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/@:]+:[^\s/@]+@/i,
];

export function containsSecretPattern(text = '') {
  const t = String(text ?? '');
  return SECRET_PATTERNS.some((re) => re.test(t));
}

export function validateFreeTaskPrompt(prompt = '') {
  const clean = String(prompt ?? '').trim();
  if (clean.length < FREE_TASK_LIMITS.promptMinChars) {
    return { ok: false, reason: 'EMPTY', prompt: clean,
      notice: 'Bạn viết rõ việc muốn CAI làm giúp nhé, ví dụ: "Tóm tắt đoạn này thành 5 gạch đầu dòng: ...".' };
  }
  if (clean.length > FREE_TASK_LIMITS.promptMaxChars) {
    return { ok: false, reason: 'TOO_LONG', prompt: clean,
      notice: `Việc hơi dài (tối đa ${FREE_TASK_LIMITS.promptMaxChars} ký tự). Bạn rút gọn hoặc chia thành việc nhỏ hơn giúp CAI.` };
  }
  if (containsSecretPattern(clean)) {
    return { ok: false, reason: 'SECRET_BLOCKED', prompt: clean,
      notice: 'CAI thấy trong nội dung có dấu vết mật khẩu hoặc chìa khóa nên đã dừng, không gửi đi đâu. Bạn xóa phần đó rồi giao lại giúp CAI. Chỉ giao dữ liệu công khai hoặc đã lọc.' };
  }
  return { ok: true, prompt: clean };
}

// Boc yeu cau tu do thanh dang ket qua co cau truc de verifier tat dinh kiem
// duoc ma khong can hoi lai model.
export function buildFreeTaskPrompt(userPrompt) {
  return 'Bạn là trợ lý CAI. Làm đúng việc người dùng giao dưới đây bằng tiếng Việt bình dân, '
    + 'câu ngắn, dễ hiểu. Chỉ dùng thông tin trong yêu cầu; thiếu thông tin quan trọng thì nói rõ còn thiếu gì, không đoán bừa. '
    + 'Trả lời đúng dạng sau, không thêm lời mở đầu ngoài dạng này:\n'
    + 'Tóm tắt: <một câu ngắn nói kết quả chính>\n'
    + '<nội dung kết quả, có thể nhiều dòng>\n'
    + 'Kiểm chứng: <một câu nói cách tự kiểm lại kết quả hoặc điều đã chắc chắn>\n'
    + '--- Việc được giao ---\n' + String(userPrompt).trim();
}

// Verifier doc lap: tat dinh tren ket qua, khong tu cham bang cung model.
export function verifyFreeTaskOutput(text = '') {
  const clean = String(text).replace(/\x1b\[[0-9;]*m/g, '').trim();
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  const plain = stripAccents(clean);
  const checks = [
    ['Có dòng Tóm tắt ở đầu', lines.length > 0 && /^tom tat\s*:/.test(stripAccents(lines[0]))],
    ['Có dòng Kiểm chứng ở cuối', lines.length > 1 && /^kiem chung\s*:/.test(stripAccents(lines[lines.length - 1]))],
    ['Có nội dung kết quả ở giữa', lines.length >= 3],
    ['Không chứa mật khẩu/chìa khóa', !containsSecretPattern(clean)],
    ['Độ dài vừa phải, dễ đọc', clean.length >= 40 && clean.length <= FREE_TASK_LIMITS.resultMaxChars],
  ];
  return {
    ok: checks.every(([, ok]) => ok),
    checks: checks.map(([label, ok]) => `${ok ? 'Đạt' : 'Chưa đạt'}: ${label}`),
    sha256: createHash('sha256').update(clean).digest('hex'),
    text: clean,
  };
}

// Thu muc lich su: du lieu nguoi dung tach khoi repo (onboarding paths),
// ghi de duoc bang CAI_HISTORY_DIR / tham so de test cach ly trong tmp.
export function historyDirFor({ platform = process.platform, home = os.homedir(), env = process.env, dataDir = '' } = {}) {
  if (dataDir) return dataDir;
  if (env?.CAI_HISTORY_DIR) return env.CAI_HISTORY_DIR;
  const paths = platformPaths(platform, { home, env });
  // WS841: noi duong theo platform DICH, khong theo may dang chay test
  // (path.join tren Windows bien duong linux thanh \\home\\...).
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (!paths.ok) return p.join(home, '.local', 'share', 'cai', 'Viec cua toi', 'Ket qua', 'lich-su');
  return p.join(paths.resultsDir, 'lich-su');
}

function historyFile(dir) { return path.join(dir, 'lich-su-viec.json'); }

function insideRepo(dir, repoRoot) {
  if (!repoRoot) return false;
  const d = path.resolve(dir); const r = path.resolve(repoRoot);
  return d === r || d.startsWith(r + path.sep);
}

export function readHistory(dir) {
  try {
    const raw = fs.readFileSync(historyFile(dir), 'utf8');
    const data = JSON.parse(raw);
    const entries = Array.isArray(data?.entries) ? data.entries : [];
    return { ok: true, entries };
  } catch (e) {
    if (e.code === 'ENOENT') return { ok: true, entries: [] };
    return { ok: false, entries: [], reason: 'HISTORY_CORRUPT',
      notice: 'File lịch sử bị hỏng nên CAI chưa đọc được. Việc mới vẫn làm được; bạn có thể xóa lịch sử để bắt đầu lại.' };
  }
}

// Ghi nguyen tu: file tam + fsync + rename, quyen 0600, thu muc 0700.
function writeHistory(dir, entries, repoRoot) {
  if (insideRepo(dir, repoRoot)) {
    return { ok: false, reason: 'HISTORY_IN_REPO',
      notice: 'CAI không lưu lịch sử trong thư mục chương trình. Lịch sử nằm ở thư mục dữ liệu của bạn.' };
  }
  const tmp = path.join(dir, `.lich-su-viec.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify({ version: 1, entries }, null, 2) + '\n');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, historyFile(dir));
    try { const dfd = fs.openSync(dir, 'r'); fs.fsyncSync(dfd); fs.closeSync(dfd); } catch { /* best effort */ }
    return { ok: true };
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    return { ok: false, reason: e.code === 'EACCES' || e.code === 'EPERM' ? 'HISTORY_NOT_WRITABLE' : 'HISTORY_WRITE_FAILED',
      notice: 'CAI chưa lưu được lịch sử trên máy này. Kết quả vẫn hiện ở trên; bạn bấm Cần giúp đỡ để CAI chỉ cách sửa.' };
  }
}

const STATUS_LABEL = {
  done_verified: 'đã xong đã kiểm chứng', failed: 'chưa xong thất bại',
  'quota-paused': 'hết quota tạm dừng chờ hồi phục', blocked: 'bị chặn an toàn',
};

// WS854: file lich su hong (mat dien giua ghi, dia day) thi cach ly ban
// hong sang file rieng de con cuu duoc, khong ghi de mat viec cu lang le.
export function quarantineCorruptHistory(dir) {
  const file = historyFile(dir);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(dir, `lich-su-viec.hong-${stamp}.json`);
  try { fs.renameSync(file, dest); return dest; } catch { return null; }
}

export function appendHistory(dir, entry, { repoRoot = '' } = {}) {
  const cur = readHistory(dir);
  const quarantined = cur.ok ? null : quarantineCorruptHistory(dir);
  const entries = [...cur.entries, entry].slice(-FREE_TASK_LIMITS.historyMaxEntries);
  const w = writeHistory(dir, entries, repoRoot);
  return { ...w, quarantined, entries: w.ok ? entries : cur.entries };
}

// Tim khong dau + tu thuong: moi tu trong cau tim phai khop (khong dau) trong
// yeu cau/ket qua/trang thai/ngay. Tu doi thuong: xong, het quota, that bai.
export function searchHistory(entries = [], query = '') {
  const q = stripAccents(query);
  const sorted = [...entries].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!q) return sorted;
  const tokens = q.split(/\s+/).filter(Boolean);
  return sorted.filter((e) => {
    const hay = stripAccents([e.prompt, e.result, e.status, STATUS_LABEL[e.status] ?? '',
      String(e.createdAt ?? '').slice(0, 10)].join('\n'));
    return tokens.every((t) => hay.includes(t));
  });
}

export function getHistoryEntry(entries = [], id = '') {
  return entries.find((e) => e.id === id) ?? null;
}

// Xoa lich su (mot muc hoac tat ca) chi khi da xac nhan ro.
export function deleteHistory(dir, { id = '', confirmed = false, repoRoot = '' } = {}) {
  if (confirmed !== true) {
    return { ok: false, reason: 'CONFIRM_REQUIRED',
      notice: 'Xóa lịch sử là không lấy lại được. Bạn xác nhận chắc chắn muốn xóa giúp CAI.' };
  }
  const cur = readHistory(dir);
  if (!cur.ok && !id) quarantineCorruptHistory(dir);
  const entries = id ? cur.entries.filter((e) => e.id !== id) : [];
  if (id && entries.length === cur.entries.length) {
    return { ok: false, reason: 'NOT_FOUND', notice: 'CAI không tìm thấy mục lịch sử này, có thể đã xóa rồi.' };
  }
  const w = writeHistory(dir, entries, repoRoot);
  if (!w.ok) return w;
  return { ok: true, deleted: cur.entries.length - entries.length, entries,
    notice: id ? 'Đã xóa mục lịch sử này.' : 'Đã xóa toàn bộ lịch sử việc.' };
}

function scrubbedEntryPrompt(validation) {
  if (validation.reason === 'SECRET_BLOCKED') return '[đã chặn: nội dung có dấu vết mật khẩu/chìa khóa, CAI không lưu nguyên văn]';
  return redactDiagnostics(validation.prompt.slice(0, FREE_TASK_LIMITS.promptMaxChars));
}

export async function runFreeTask({
  prompt = '', runner = opencodeSampleRunner, model = DEFAULT_FREE_MODEL,
  historyDir = historyDirFor(), repoRoot = '', now = () => new Date(),
} = {}) {
  const started = Date.now();
  const validation = validateFreeTaskPrompt(prompt);
  const base = {
    id: randomUUID(), createdAt: now().toISOString(), model,
    prompt: scrubbedEntryPrompt(validation),
    keyUsed: false, paidFallback: false, dataClass: 'public-or-filtered',
  };
  const finish = (outcome) => {
    const entry = { ...base, ...outcome, durationMs: Date.now() - started };
    if (entry.result) entry.result = redactDiagnostics(entry.result);
    const saved = appendHistory(historyDir, entry, { repoRoot });
    return { ...entry, historySaved: saved.ok,
      notice: saved.ok ? entry.notice : `${entry.notice} ${saved.notice}` };
  };

  if (!validation.ok) {
    return finish({ status: 'blocked', reason: validation.reason, attempts: 0, notice: validation.notice });
  }
  if (!isDefaultFreeModel(model)) {
    return finish({ status: 'blocked', reason: 'MODEL_NOT_FREE_DEFAULT', attempts: 0,
      notice: 'CAI chỉ dùng model miễn phí mặc định của OpenCode cho việc này, không dùng model trả tiền hay chìa khóa riêng.' });
  }

  let attempts = 0; let lastVerify = null;
  while (attempts < 2) {
    attempts += 1;
    // WS854: runner nem loi (dia day khi tao scratch, spawn loi) -> phan
    // loai nhu loi runner thuong, luu lich su, khong treo/sap monitor.
    let r;
    try { r = await runner({ model, prompt: buildFreeTaskPrompt(validation.prompt) }); }
    catch (e) { r = { ok: false, error: String(e?.code || '') + ' ' + String(e?.message || e) }; }
    if (!r.ok) {
      const c = classifySampleFailure(r.error);
      return finish({ status: c.status, attempts, paidFallback: false,
        notice: c.notice.replaceAll('việc mẫu', 'việc này').replaceAll('Việc mẫu', 'Việc này') });
    }
    lastVerify = verifyFreeTaskOutput(r.text);
    if (lastVerify.ok) {
      return finish({ status: 'done_verified', attempts, result: lastVerify.text,
        evidence: { sha256: lastVerify.sha256, checks: lastVerify.checks },
        notice: 'Đã xong bằng model miễn phí mặc định, không cần chìa khóa. Kết quả đã qua kiểm chứng độc lập và đã lưu vào lịch sử để tìm lại.' });
    }
    // Kiem chung chua dat: thu lai mot lan duy nhat, khong doi model tra tien.
  }
  return finish({ status: 'failed', attempts,
    evidence: { sha256: lastVerify.sha256, checks: lastVerify.checks },
    notice: 'Model miễn phí đã trả lời nhưng kiểm chứng chưa đạt nên CAI không nhận kết quả này. Bạn viết rõ hơn rồi giao lại, hoặc bấm Cần giúp đỡ.' });
}

// WS1052: Hoi nhanh tra loi that bang model mien phi, khong cau mau
// tinh cach, khong dang Tóm tắt/Kiểm chứng nang ne, khong luu lich su
// viec. Loi thi tra nguyen nhan phan loai + cach thu lai, khong xin loi chung.
// WS1053: giu ngu canh toi da 6 luot gan nhat de cau tiep noi
// ("noi ro hon", "the con cai kia") hieu dung; bo luot chua secret.
export function cleanChatHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-6).map((m) => ({
    role: m?.role === 'cai' ? 'cai' : 'me',
    text: String(m?.text ?? '').trim().slice(0, 600),
  })).filter((m) => m.text && !containsSecretPattern(m.text));
}
export function buildChatPrompt(userText, history = []) {
  const past = cleanChatHistory(history)
    .map((m) => (m.role === 'me' ? 'Bạn: ' : 'CAI: ') + m.text).join('\n');
  return 'Bạn là trợ lý CAI. Trả lời bằng tiếng Việt bình dân, ngắn gọn, '
    + 'đúng trọng tâm, thường 1-4 câu. Câu mới có thể là câu tiếp nối, hãy '
    + 'hiểu theo hội thoại trước. Bám đúng ý câu mới, nêu kết luận trước; '
    + 'mơ hồ hoặc thiếu dữ kiện thì hỏi lại một câu ngắn thay vì trả chung chung. '
    + 'Không lặp lời chào hay xin lỗi chung. '
    + 'Không biết chắc thì nói rõ chưa chắc, không đoán bừa. Không thêm '
    + 'lời mở đầu kiểu "Tóm tắt:" hay "Kiểm chứng:".\n'
    + (past ? '--- Hội thoại trước ---\n' + past + '\n' : '')
    + '--- Câu mới ---\n' + String(userText).trim();
}
export async function runChatAnswer({
  text = '', history = [], runner = opencodeSampleRunner, model = DEFAULT_FREE_MODEL,
} = {}) {
  const validation = validateFreeTaskPrompt(text);
  if (!validation.ok) return { ok: false, status: 'blocked', reason: validation.reason, notice: validation.notice };
  if (!isDefaultFreeModel(model)) return { ok: false, status: 'blocked', reason: 'MODEL_NOT_FREE_DEFAULT',
    notice: 'CAI chỉ dùng model miễn phí mặc định cho hỏi đáp, không dùng model trả tiền hay chìa khóa riêng.' };
  let r;
  try { r = await runner({ model, prompt: buildChatPrompt(validation.prompt, history) }); }
  catch (e) { r = { ok: false, error: String(e?.code || '') + ' ' + String(e?.message || e) }; }
  if (!r.ok) {
    const c = classifySampleFailure(r.error);
    return { ok: false, status: c.status,
      notice: c.notice.replaceAll('việc mẫu', 'câu hỏi này').replaceAll('Việc mẫu', 'Câu hỏi này')
        + ' Bạn bấm Gửi lại sau ít giây giúp CAI.' };
  }
  let clean = redactDiagnostics(String(r.text ?? '').replace(/\x1b\[[0-9;]*m/g, '').trim());
  // WS1053: model doi khi mo dau bang chao/xin loi mau moi luot; bo
  // phan mo dau do neu phia sau con noi dung that.
  for (let i = 0; i < 3; i++) {
    const before = clean;
    clean = clean.replace(/^(xin chào|chào bạn|chào|hello|hi)[!.,\s]+(?=\S)/i, '')
      .replace(/^[^.!?\n]*(nghe rõ|cứ giao việc|xin lỗi vì việc chưa trôi)[^.!?\n]*[.!?]\s*/i, '')
      .trim();
    if (clean === before) break;
  }
  if (!clean || containsSecretPattern(clean)) {
    return { ok: false, status: 'failed',
      notice: 'Model miễn phí chưa trả lời được câu này (trả về trống hoặc nội dung không an toàn). Bạn hỏi lại ngắn hơn giúp CAI.' };
  }
  return { ok: true, status: 'answered', text: clean.slice(0, 4000), model,
    keyUsed: false, paidFallback: false };
}

if (process.argv[1] && process.argv[1].endsWith('product-free-task.mjs')) {
  const args = process.argv.slice(2);
  const dirFlag = args.indexOf('--history-dir');
  const historyDir = dirFlag >= 0 ? args[dirFlag + 1] : historyDirFor();
  const searchFlag = args.indexOf('--search');
  if (searchFlag >= 0) {
    const { entries } = readHistory(historyDir);
    console.log(JSON.stringify(searchHistory(entries, args[searchFlag + 1] ?? '')
      .map((e) => ({ id: e.id, createdAt: e.createdAt, status: e.status, prompt: e.prompt })), null, 2));
    process.exit(0);
  }
  const prompt = args.filter((a, i) => dirFlag < 0 || (i !== dirFlag && i !== dirFlag + 1)).join(' ');
  const r = await runFreeTask({ prompt, historyDir });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.status === 'done_verified' ? 0 : 2);
}
