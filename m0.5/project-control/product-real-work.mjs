// WS830 (HY-6/HY-12): sap xep file THAT trong thu muc nguoi dung chon +
// nghien cuu web nguon THAT, khép khoang trong WS828 (moi danh sach mau/
// so sanh so lieu dua san). REUSE product-free-task containsSecretPattern,
// product-resilience guardPath/scrubForLog (chan ../symlink/.env),
// product-onboarding stripAccents/platformPaths, product-trust
// redactDiagnostics. Khong trung intake/governance, 0 paid fallback,
// khong xoa file (chi di chuyen), khong dung he thong that ngoai thu muc
// duoc chon. Tom tat web la trich xuat tat dinh tu nguon da tai (khong
// model), moi y kem trich dan kiem chung duoc.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dns from 'node:dns';
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { containsSecretPattern } from './product-free-task.mjs';
import { guardPath, resolveWithinRoot, scrubForLog } from './product-resilience.mjs';
import { platformPaths, stripAccents } from './product-onboarding.mjs';
import { redactDiagnostics } from './product-trust.mjs';

export const ORGANIZE_DIR = 'CAI-sap-xep';
export const STATE_DIR = '.cai-sap-xep';
export const RESEARCH_LIMITS = {
  questionMaxChars: 500, maxUrls: 5, maxBytes: 1024 * 1024,
  timeoutMs: 10000, maxRedirects: 3, quotesPerSource: 3,
};

const sha256Buf = (buf) => createHash('sha256').update(buf).digest('hex');
const CANARY_RE = /\bCANARY[-_][A-Za-z0-9_-]+\b/i;
const hasSecret = (t) => containsSecretPattern(String(t ?? '')) || CANARY_RE.test(String(t ?? ''));

const CATEGORIES = [
  ['Tai lieu', ['.txt', '.md', '.pdf', '.doc', '.docx', '.odt', '.rtf', '.xls', '.xlsx', '.csv', '.ppt', '.pptx']],
  ['Hinh anh', ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.heic']],
  ['Am nhac', ['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac']],
  ['Video', ['.mp4', '.mkv', '.mov', '.avi', '.webm']],
  ['File nen', ['.zip', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar']],
];
export function categoryOf(fileName) {
  const ext = path.extname(String(fileName)).toLowerCase();
  for (const [name, exts] of CATEGORIES) if (exts.includes(ext)) return name;
  return 'Khac';
}
const TEXT_EXTS = new Set(['.txt', '.md', '.csv', '.json', '.log', '.ini', '.cfg', '.yaml', '.yml', '.xml', '.html']);
const SECRET_NAME_RE = /^(\.env($|\.)|.*\.(pem|key|p12|pfx)$|id_(rsa|ed25519|ecdsa)($|\.)|.*credentials.*)$/i;

function guardRoot(rootDir, repoRoot = '') {
  if (!rootDir || !path.isAbsolute(String(rootDir))) {
    return { ok: false, reason: 'DIR_INVALID', notice: 'Bạn chọn một thư mục cụ thể trên máy giúp CAI, ví dụ thư mục Tải về của bạn.' };
  }
  const root = path.resolve(String(rootDir));
  const forbidden = ['/', '/etc', '/usr', '/bin', '/sbin', '/var', '/sys', '/proc', '/dev', '/boot', '/root'];
  // WS967d: so khop khong phan biet hoa/thuong (fs macOS/Windows: /ETC = /etc).
  const isForbidden = (x) => { const lx = x.toLowerCase();
    return forbidden.includes(lx) || forbidden.some((f) => f !== '/' && lx.startsWith(f + path.sep)); };
  if (isForbidden(root)) {
    return { ok: false, reason: 'DIR_SYSTEM', notice: 'Đây là thư mục hệ thống nên CAI không sắp xếp ở đây. Bạn chọn thư mục của riêng bạn giúp CAI.' };
  }
  try { if (fs.lstatSync(root).isSymbolicLink()) {
    return { ok: false, reason: 'DIR_SYMLINK', notice: 'Thư mục bạn chọn là lối tắt trỏ đi nơi khác nên CAI không sắp xếp ở đây. Bạn chọn thư mục thật của riêng bạn giúp CAI.' };
  } } catch { /* realpath ben duoi bao loi */ }
  let real = root;
  try { real = fs.realpathSync(root); } catch {
    return { ok: false, reason: 'DIR_NOT_FOUND', notice: 'CAI chưa thấy thư mục này. Bạn kiểm tra lại đường dẫn giúp CAI.' };
  }
  if (isForbidden(real)) {
    return { ok: false, reason: 'DIR_SYSTEM', notice: 'Đây là thư mục hệ thống nên CAI không sắp xếp ở đây. Bạn chọn thư mục của riêng bạn giúp CAI.' };
  }
  if (repoRoot) {
    let rr = path.resolve(repoRoot);
    try { rr = fs.realpathSync(rr); } catch { /* giu nguyen */ }
    if (real === rr || real.startsWith(rr + path.sep)) {
      return { ok: false, reason: 'DIR_IN_REPO', notice: 'Đây là thư mục chương trình CAI nên CAI không sắp xếp ở đây. Bạn chọn thư mục của riêng bạn giúp CAI.' };
    }
  }
  // WS855: khong sap xep trong thu muc khoa/dang nhap rieng tu ke ca
  // khi duoc chon thang (sao luu se nhan ban noi dung nhay cam).
  if (/(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/i.test(real)) {
    return { ok: false, reason: 'DIR_SENSITIVE', notice: 'Đây là thư mục chứa chìa khóa đăng nhập riêng tư nên CAI không sắp xếp ở đây. Bạn chọn thư mục của riêng bạn giúp CAI.' };
  }
  let st;
  try { st = fs.statSync(real); } catch { st = null; }
  if (!st || !st.isDirectory()) {
    return { ok: false, reason: 'DIR_NOT_FOUND', notice: 'CAI chưa thấy thư mục này. Bạn kiểm tra lại đường dẫn giúp CAI.' };
  }
  return { ok: true, root: real };
}

// WS855 (do that): CAI-sap-xep/.cai-sap-xep la symlink san thi execute
// di chuyen file RA NGOAI thu muc da chon (mkdir/rename theo symlink),
// so hoan tac gia (manifest) chua ../ keo file ngoai vao. Kiem moi
// thanh phan duong dich/so khong phai symlink truoc khi dung file nao.
function symlinkComponent(root, rel) {
  let cur = root;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    cur = path.join(cur, part);
    let lst; try { lst = fs.lstatSync(cur); } catch { return null; }
    if (lst.isSymbolicLink() || !lst.isDirectory()) return part;
  }
  return null;
}
// WS967d: duong dan tu so (manifest/registry) phai la tuong doi sach,
// nam trong root va thu muc cha khong phai symlink (so gia chua ../ hoac
// cha la loi tat keo/xoa file ngoai). Tra rel chuan hoa hoac null.
function safeRecordRel(root, rel, requiredPrefix = '') {
  if (typeof rel !== 'string' || !rel || rel.includes('\\') || path.isAbsolute(rel)) return null;
  const norm = path.posix.normalize(rel);
  if (norm === '.' || norm.startsWith('../') || norm.split('/').includes('..')) return null;
  if (requiredPrefix && !norm.startsWith(requiredPrefix)) return null;
  if (symlinkComponent(root, path.posix.dirname(norm))) return null;
  return norm;
}
function stateDirBlocked(root) {
  return symlinkComponent(root, STATE_DIR) || symlinkComponent(root, ORGANIZE_DIR);
}
// WS855: file chu lon hon 256KB truoc day khong quet secret (canary o
// cuoi file 300KB duoc di chuyen + sao luu). Quet dau+cuoi moi file chu.
function textSampleHasSecret(full, size) {
  const CH = 256 * 1024;
  let fd; try { fd = fs.openSync(full, 'r'); } catch { return false; }
  try {
    const read = (pos, len) => { const b = Buffer.alloc(len); const n = fs.readSync(fd, b, 0, len, pos); return b.toString('utf8', 0, n); };
    if (hasSecret(read(0, Math.min(size, CH)))) return true;
    if (size > CH && hasSecret(read(Math.max(0, size - CH), Math.min(size, CH)))) return true;
    return false;
  } catch { return false; } finally { try { fs.closeSync(fd); } catch { /* bo qua */ } }
}

// Ke hoach xem truoc: chi doc, khong sua gi. Chi file o tang tren cung cua
// thu muc da chon; thu muc con de nguyen. File bi chan (.env/khoa/symlink/
// noi dung co dau vet bi mat) liet ke rieng, khong doc/hien noi dung.
export function organizePlan(rootDir, { repoRoot = '' } = {}) {
  const g = guardRoot(rootDir, repoRoot);
  if (!g.ok) return { ...g, moves: [], blocked: [], skipped: [] };
  const root = g.root;
  if (stateDirBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', moves: [], blocked: [], skipped: [],
      notice: 'Thư mục sắp xếp của CAI ở đây là lối tắt trỏ đi nơi khác nên CAI dừng, không di chuyển file nào. Bạn kiểm tra thư mục CAI-sap-xep giúp CAI.' };
  }
  const moves = []; const blocked = []; const skipped = [];
  const plannedDest = new Set();
  // WS961 P1: xem truoc phai kiem quyen ghi truoc khi nguoi dung xac
  // nhan, khong de den luc chay moi loi. Bit quyen + access that.
  let rootWritable = true;
  try {
    const rst = fs.statSync(root);
    if ((rst.mode & 0o222) === 0) rootWritable = false;
    fs.accessSync(root, fs.constants.W_OK);
  } catch { rootWritable = false; }
  let names = [];
  try { names = fs.readdirSync(root).sort(); } catch {
    return { ok: false, reason: 'DIR_UNREADABLE', notice: 'CAI chưa đọc được thư mục này. Bạn kiểm tra quyền đọc giúp CAI.', moves, blocked, skipped };
  }
  for (const name of names) {
    if (name === ORGANIZE_DIR || name === STATE_DIR) { skipped.push({ name, why: 'thư mục của CAI, để nguyên' }); continue; }
    const full = path.join(root, name);
    let lst;
    try { lst = fs.lstatSync(full); } catch { skipped.push({ name, why: 'không đọc được thông tin file' }); continue; }
    if (lst.isSymbolicLink()) {
      blocked.push({ name, reason: 'SYMLINK_BLOCKED', why: 'lối tắt trỏ đi nơi khác, CAI không đụng vào để tránh ra ngoài thư mục bạn chọn' });
      continue;
    }
    if (lst.isDirectory()) { skipped.push({ name, why: 'thư mục con, để nguyên' }); continue; }
    if (!lst.isFile()) { skipped.push({ name, why: 'không phải file thường' }); continue; }
    // WS967d: hardlink (nlink>1) co the la ten thu hai cua file nhay cam
    // ngoai thu muc (vd khoa rieng); sao luu/di chuyen se nhan ban noi
    // dung do. Chan, de nguyen.
    if (lst.nlink > 1) {
      blocked.push({ name, reason: 'HARDLINK_BLOCKED', why: 'file có nhiều tên trỏ chung một nội dung (có thể là file nhạy cảm nơi khác), CAI không đụng vào' });
      continue;
    }
    if (SECRET_NAME_RE.test(name) || name.startsWith('.') || hasSecret(name)) {
      // WS855: ten file chua canary/secret thi che ten trong bao cao.
      blocked.push({ name: redactDiagnostics(name), reason: 'SECRET_FILE_BLOCKED', why: 'file ẩn hoặc chứa mật khẩu/chìa khóa, CAI không đọc, không di chuyển' });
      continue;
    }
    if ((lst.mode & 0o444) === 0) {
      blocked.push({ name, reason: 'PERMISSION_DENIED', why: 'file chưa cho phép đọc nên CAI không sao lưu/di chuyển được, để nguyên' });
      continue;
    }
    const guard = guardPath({ allowedRoot: root, targetPath: name });
    if (!guard.ok) { blocked.push({ name, reason: guard.reason, why: guard.notice }); continue; }
    // Quet noi dung file chu nho: co dau vet bi mat thi chan, khong hien.
    if (TEXT_EXTS.has(path.extname(name).toLowerCase())) {
      if (textSampleHasSecret(full, lst.size)) {
        blocked.push({ name, reason: 'SECRET_CONTENT_BLOCKED', why: 'nội dung có dấu vết mật khẩu/chìa khóa, CAI chặn và không hiện nội dung' });
        continue;
      }
    }
    const category = categoryOf(name);
    const d = new Date(lst.mtimeMs);
    const month = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const destDirRel = path.join(ORGANIZE_DIR, category, month);
    // Chong ghi de: trung ten o dich (da co tren dia hoac trong ke hoach)
    // thi them hau to -2, -3... khong bao gio ghi de file cu.
    const ext = path.extname(name);
    const stem = ext ? name.slice(0, -ext.length) : name;
    let destName = name; let n = 2;
    while (plannedDest.has(path.join(destDirRel, destName).toLowerCase())
      || fs.existsSync(path.join(root, destDirRel, destName))) {
      destName = `${stem}-${n}${ext}`; n += 1;
    }
    // WS966 bo sung: dich long nhau (loi tat o tang loai/thang) tro
    // ra ngoai thi chan ngay tu xem truoc, khong chi luc thuc thi.
    if (!resolveWithinRoot(root, path.join(destDirRel, destName))) {
      blocked.push({ name, reason: 'SYMLINK_BLOCKED', why: 'thư mục đích là lối tắt trỏ ra ngoài thư mục bạn chọn, CAI không di chuyển file này' });
      continue;
    }
    plannedDest.add(path.join(destDirRel, destName).toLowerCase()); // WS967d va cham hoa/thuong
    moves.push({
      from: name, to: path.join(destDirRel, destName), category, month,
      size: lst.size, renamed: destName !== name,
      plain: `${name} → ${category}/${month}/${destName}${destName !== name ? ' (trùng tên nên CAI thêm hậu tố, không ghi đè)' : ''}`,
    });
  }
  if (!rootWritable) {
    return { ok: false, reason: 'DIR_NOT_WRITABLE', root, moves, blocked, skipped,
      notice: 'Thư mục này chưa cho phép ghi nên CAI chưa sắp xếp được, chưa di chuyển file nào. Bạn chọn thư mục của riêng bạn có quyền ghi, hoặc cấp quyền ghi cho thư mục này rồi xem trước lại.' };
  }
  return {
    ok: true, root, moves, blocked, skipped,
    notice: moves.length
      ? `CAI sẽ di chuyển ${moves.length} file vào thư mục ${ORGANIZE_DIR} theo loại và tháng, không xóa file nào. ${blocked.length} file bị chặn để an toàn, ${skipped.length} mục để nguyên. Bạn xem kỹ rồi bấm xác nhận.`
      : 'Chưa có file nào cần sắp xếp trong thư mục này.',
  };
}

function appendJournal(root, entry) {
  // WS854: nhat ky la phu; dia day ghi khong duoc thi bo qua, khong nem
  // loi che ket qua chinh hay lam sap monitor.
  try {
    const dir = path.join(root, STATE_DIR);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* best effort */ }
    const line = JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n';
    const jf = path.join(dir, 'nhat-ky.jsonl');
    fs.appendFileSync(jf, scrubForLog(line), { mode: 0o600 });
    try { fs.chmodSync(jf, 0o600); } catch { /* best effort */ }
  } catch { /* best effort */ }
}
// WS854: cho trong dia con lai (byte) tai thu muc; khong do duoc thi null
// (khong chan viec vi thieu so do, van co so ghi tu dau + hoan tac).
export function freeDiskBytes(dir, statfs = fs.statfsSync) {
  try {
    if (typeof statfs !== 'function') return null;
    const st = statfs(dir);
    const free = Number(st.bavail) * Number(st.bsize);
    return Number.isFinite(free) ? free : null;
  } catch { return null; }
}
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(data, null, 2) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

// Thuc thi: phai xac nhan ro. Sao luu + checksum TRUOC khi di chuyen,
// di chuyen bang rename (khong xoa), kiem checksum sau, ghi nhat ky viec.
export function executeOrganize(rootDir, { confirmed = false, repoRoot = '', freeBytes = null } = {}) {
  if (confirmed !== true) {
    return { ok: false, reason: 'NEED_CONFIRM', notice: 'Bạn xem trước kế hoạch rồi bấm xác nhận thì CAI mới di chuyển file.' };
  }
  const plan = organizePlan(rootDir, { repoRoot });
  if (!plan.ok) return plan;
  const root = plan.root;
  const id = `sap-xep-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`;
  const stateDir = path.join(root, STATE_DIR);
  const backupDir = path.join(stateDir, `sao-luu-${id}`);
  const done = [];
  // WS854 do that dia day sandbox: sao luu can them dung luong bang tong
  // file; dia gan day thi truoc day di chuyen duoc mot phan roi loi, so
  // chi ghi o cuoi nen Hoan tac bao khong thay so. Nay kiem cho trong
  // TRUOC khi dung file nao: khong du thi dung sach, khong di chuyen gi.
  const backupBytes = plan.moves.reduce((a, m) => a + (m.size || 0), 0);
  const free = freeBytes ?? freeDiskBytes(root);
  if (free !== null && plan.moves.length && free < backupBytes + 65536) {
    return { ok: false, reason: 'DISK_FULL', id, moved: [],
      notice: 'Ổ đĩa đang gần đầy nên CAI chưa sắp xếp, không di chuyển file nào cả. Bạn dọn bớt chỗ trống rồi thử lại giúp CAI.' };
  }
  // WS855: kiem lai symlink o thoi diem thuc thi (ke hoach cu co the da
  // bi thay bang symlink sau khi xem truoc) truoc khi dung file nao.
  if (stateDirBlocked(root)
    || plan.moves.some((m) => symlinkComponent(root, path.dirname(m.to)))) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', id, moved: [],
      notice: 'Thư mục đích là lối tắt trỏ đi nơi khác nên CAI dừng, không di chuyển file nào. Bạn kiểm tra thư mục CAI-sap-xep giúp CAI.' };
  }
  const manifest = { id, root, createdAt: new Date().toISOString(), status: 'in-progress',
    moves: [], planned: plan.moves.map((m) => ({ from: m.from, to: m.to, category: m.category, size: m.size })),
    blocked: plan.blocked.map((b) => ({ name: b.name, reason: b.reason })) };
  const manifestFile = path.join(stateDir, `${id}.json`);
  try {
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    // WS854: ghi so NGAY tu dau va cap nhat sau moi file, de kill/mat
    // dien/dia day giua chung van Hoan tac duoc phan da di chuyen.
    writeJsonAtomic(manifestFile, manifest);
    for (const m of plan.moves) {
      const src = path.join(root, m.from);
      const slst = fs.lstatSync(src);
      if (slst.isSymbolicLink() || !slst.isFile() || slst.nlink > 1) throw new Error('SRC_CHANGED_SYMLINK');
      // WS967d race: mo O_NOFOLLOW + doi chieu inode, doc/sao luu qua fd
      // (file bi thay bang symlink sau lstat khong keo noi dung ngoai vao
      // ban sao luu); kiem lai thanh phan dich sau mkdir, ngay truoc khi
      // di chuyen; link+unlink la nguyen tu khong ghi de dich vua xuat hien.
      const fd = fs.openSync(src, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let before;
      try {
        const fst = fs.fstatSync(fd);
        if (!fst.isFile() || fst.ino !== slst.ino || fst.dev !== slst.dev || fst.nlink > 1) {
          throw new Error('SRC_CHANGED_SYMLINK');
        }
        const data = fs.readFileSync(fd);
        before = sha256Buf(data);
        const backupFile = path.join(backupDir, m.from);
        fs.writeFileSync(backupFile, data, { mode: 0o600, flag: 'wx' });
        if (sha256Buf(fs.readFileSync(backupFile)) !== before) throw new Error('BACKUP_CHECKSUM_MISMATCH');
      } finally { fs.closeSync(fd); }
      const dest = path.join(root, m.to);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (symlinkComponent(root, path.dirname(m.to))) throw new Error('SYMLINK_BLOCKED');
      const slst2 = fs.lstatSync(src);
      if (slst2.isSymbolicLink() || slst2.ino !== slst.ino) throw new Error('SRC_CHANGED_SYMLINK');
      try { fs.linkSync(src, dest); fs.unlinkSync(src); }
      catch (e) {
        if (e.code === 'EEXIST') throw new Error('DEST_EXISTS_NO_OVERWRITE');
        if (e.code !== 'EXDEV' && e.code !== 'EPERM') throw e;
        if (fs.existsSync(dest)) throw new Error('DEST_EXISTS_NO_OVERWRITE');
        fs.renameSync(src, dest);
      }
      const after = sha256Buf(fs.readFileSync(dest));
      if (after !== before) throw new Error('MOVE_CHECKSUM_MISMATCH');
      done.push({ from: m.from, to: m.to, category: m.category, sha256: before, size: m.size });
      manifest.moves = done;
      try { writeJsonAtomic(manifestFile, manifest); } catch { /* so dau da co planned; hoan tac doi chieu dia that */ }
    }
  } catch (e) {
    appendJournal(root, { id, action: 'execute-failed', moved: done.length, error: String(e.message || e).slice(0, 120) });
    // WS961 P1: truoc day bao "van con ban sao luu" ca khi chua di
    // chuyen file nao/sao luu rong. Bao dung so file da sao luu that.
    let backupFiles = 0;
    try { backupFiles = fs.readdirSync(backupDir).length; } catch { backupFiles = 0; }
    const notice = done.length
      ? `CAI gặp lỗi giữa chừng nên đã dừng. ${done.length} file đã di chuyển xong và có ${backupFiles} bản sao lưu. Bạn bấm Hoàn tác để đưa mọi thứ về như cũ.`
      : 'CAI gặp lỗi ngay từ đầu nên đã dừng, chưa di chuyển file nào và chưa có bản sao lưu nào. File gốc của bạn giữ nguyên; bạn kiểm tra quyền ghi/chỗ trống rồi thử lại.';
    return { ok: false, reason: 'EXECUTE_FAILED', id, moved: done, backupFiles,
      errorCode: String(e.code || e.message || 'EXECUTE_FAILED').slice(0, 80), notice };
  }
  manifest.status = 'done'; manifest.moves = done;
  try { writeJsonAtomic(manifestFile, manifest); } catch {
    return { ok: false, reason: 'MANIFEST_WRITE_FAILED', id, moved: done,
      notice: `Đã di chuyển ${done.length} file nhưng CAI chưa ghi được sổ hoàn tác (có thể ổ đĩa đầy). Mã lần sắp xếp là ${id}; bạn dọn chỗ trống rồi bấm Hoàn tác giúp CAI.` };
  }
  appendJournal(root, { id, action: 'execute', moved: done.length, blocked: plan.blocked.length });
  return {
    ok: true, id, moved: done, blocked: plan.blocked, skipped: plan.skipped,
    notice: `Đã sắp xếp xong ${done.length} file, không xóa file nào. Bản sao lưu và dấu vân tay kiểm tra nằm trong ${STATE_DIR}. Không ưng ý bạn bấm Hoàn tác, CAI đưa về nguyên trạng.`,
  };
}

// Hoan tac: dua tung file ve cho cu, kiem checksum; cho cu bi file khac
// chiem thi them hau to, khong ghi de. Bam lai lan hai khong lam gi them.
export function undoOrganize(rootDir, id, { repoRoot = '' } = {}) {
  const g = guardRoot(rootDir, repoRoot);
  if (!g.ok) return g;
  if (!/^sap-xep-[A-Za-z0-9-]+$/.test(String(id ?? ''))) {
    return { ok: false, reason: 'ID_INVALID', notice: 'CAI chưa rõ lần sắp xếp nào để hoàn tác.' };
  }
  const root = g.root;
  if (stateDirBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', notice: 'Thư mục sổ sắp xếp là lối tắt trỏ đi nơi khác nên CAI chưa hoàn tác. Bạn kiểm tra thư mục CAI-sap-xep giúp CAI.' };
  }
  const manifestFile = path.join(root, STATE_DIR, `${id}.json`);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {
    return { ok: false, reason: 'NOT_FOUND', notice: 'CAI không thấy sổ của lần sắp xếp này nên chưa hoàn tác được.' };
  }
  if (manifest.status === 'undone') {
    return { ok: true, alreadyUndone: true, restored: [], notice: 'Lần sắp xếp này đã hoàn tác rồi, mọi thứ đang như cũ.' };
  }
  const restored = [];
  // WS854: so ghi tu dau co the chi co planned (kill truoc khi cap nhat
  // moves): doi chieu dia that, file nao da o dich moi dua ve, file chua
  // di chuyen (con o cho cu) de nguyen khong bao missing.
  const recorded = Array.isArray(manifest.moves) && manifest.moves.length
    ? manifest.moves : (manifest.planned ?? []);
  for (const m of [...recorded].reverse()) {
    // WS855: so bi sua/gia chua ../ truoc day keo file ngoai thu muc
    // vao (do that victim.txt bi keo). Chi nhan from la ten file tran,
    // to nam trong CAI-sap-xep, file hien tai khong phai symlink.
    const fromOk = typeof m.from === 'string' && m.from && !m.from.includes('/')
      && !m.from.includes('\\') && m.from !== '.' && m.from !== '..';
    const toNorm = typeof m.to === 'string' ? path.posix.normalize(m.to.split('\\').join('/')) : '';
    const toOk = toNorm.startsWith(ORGANIZE_DIR + '/') && !toNorm.split('/').includes('..');
    if (!fromOk || !toOk) {
      restored.push({ from: redactDiagnostics(String(m.to ?? '')), to: redactDiagnostics(String(m.from ?? '')), missing: true, invalid: true });
      continue;
    }
    // WS966 bo sung: duong hien tai that phai trong thu muc da
    // dong y (symlink o thu muc cha keo file ngoai vao khi hoan tac).
    if (!resolveWithinRoot(root, toNorm) || !resolveWithinRoot(root, m.from)) {
      restored.push({ from: redactDiagnostics(String(m.to ?? '')), to: redactDiagnostics(String(m.from ?? '')), missing: true, invalid: true });
      continue;
    }
    const cur = path.join(root, ...toNorm.split('/'));
    // WS967d: thu muc cha cua dich la symlink thi file o ngoai bi keo ve
    // (truoc day chi kiem file cuoi). Kiem moi thanh phan cha.
    if (symlinkComponent(root, path.dirname(toNorm))) {
      restored.push({ from: m.to, to: m.from, missing: true, invalid: true }); continue;
    }
    try { if (fs.lstatSync(cur).isSymbolicLink()) throw new Error('SYMLINK'); }
    catch (e) {
      if (e.message === 'SYMLINK') { restored.push({ from: m.to, to: m.from, missing: true, invalid: true }); continue; }
    }
    if (!fs.existsSync(cur)) {
      if (fs.existsSync(path.join(root, m.from))) { restored.push({ from: m.to, to: m.from, notMoved: true, checksumOk: true }); continue; }
      restored.push({ from: m.to, to: m.from, missing: true }); continue;
    }
    const ext = path.extname(m.from);
    const stem = ext ? m.from.slice(0, -ext.length) : m.from;
    let targetName = m.from; let n = 2;
    while (fs.existsSync(path.join(root, targetName))) { targetName = `${stem}-hoan-tac-${n}${ext}`; n += 1; }
    try {
      fs.renameSync(cur, path.join(root, targetName));
      const sha = sha256Buf(fs.readFileSync(path.join(root, targetName)));
      restored.push({ from: m.to, to: targetName, sha256: sha, checksumOk: m.sha256 ? sha === m.sha256 : true });
    } catch (e) {
      restored.push({ from: m.to, to: m.from, missing: true, error: String(e.code || 'UNDO_FAILED') });
    }
  }
  manifest.status = 'undone';
  manifest.undoneAt = new Date().toISOString();
  try { writeJsonAtomic(manifestFile, manifest); } catch { /* file da ve cho cu; so chua danh dau thi bam lai van an toan */ }
  appendJournal(root, { id, action: 'undo', restored: restored.length });
  const allOk = restored.every((r) => r.missing || r.checksumOk);
  return {
    ok: allOk, id, restored,
    notice: allOk
      ? `Đã hoàn tác xong, ${restored.length} file về chỗ cũ, dấu vân tay khớp nguyên trạng.`
      : 'Hoàn tác xong nhưng có file dấu vân tay chưa khớp, CAI giữ bản sao lưu để bạn kiểm tra.',
  };
}


// ---------- WS897: he thong CAI tu gom thu muc CAI tao trong home ----------
// Ethan chot 2026-12-25: giao he thong CAI tu to chuc, King chi kiem tra.
// REUSE guardRoot/symlinkComponent/writeJsonAtomic o tren, khong subsystem
// trung. Chi phan loai dung danh sach da chot; muc ca nhan/an/he thong/
// repo giu nguyen. Khong xoa, khong ghi de, manifest du de undo tron ven.
export const HOME_CONSOLIDATION_DIR = 'gom-thu-muc-cai';
const HOME_STRAY_FILES = new Set(['=', 'CONDITIONAL', 'PASS', 'asyncio', 'os',
  'time', 'channel_result.txt', 'setup-cai-fix-lan.sh', 'install_chrome.sh']);
const HOME_LINKBACK_DIRS = new Set(['ai-collab', 'ai-system', 'cai-claude-upload',
  'linux-ops', 'linux-setup-hwlab', 'perplexity-opencode-bridge', 'reports']);

function homeCandidate(name) {
  if (/^ws[0-9]/.test(name)) return { group: 'ban-thu-nghiem', symlinkBack: false, kind: 'dir' };
  if (HOME_STRAY_FILES.has(name)) return { group: 'linh-tinh', symlinkBack: false, kind: 'file' };
  if (HOME_LINKBACK_DIRS.has(name)) return { group: 'du-an-va-bao-cao', symlinkBack: true, kind: 'any' };
  if (name.startsWith('chatgpt_export_backup_')) return { group: 'sao-luu', symlinkBack: true, kind: 'any' };
  return null;
}
function homeStateDir(root) { return path.join(root, ORGANIZE_DIR, STATE_DIR); }
function homeDestBlocked(root) {
  return symlinkComponent(root, ORGANIZE_DIR)
    || symlinkComponent(root, path.join(ORGANIZE_DIR, STATE_DIR))
    || symlinkComponent(root, path.join(ORGANIZE_DIR, HOME_CONSOLIDATION_DIR));
}
// Tien trinh dang dung cwd trong muc sap chuyen thi chan muc do (Linux
// /proc; he khac khong co /proc thi bo qua, van con manifest/undo).
function busyCwdPaths(procRoot = '/proc', selfPid = process.pid) {
  const out = [];
  // WS898: loai tru chinh tien trinh goi va chuoi tien trinh cha (shell/
  // terminal cua nguoi dung dang dung trong muc sap gom khong phai chuong
  // trinh khac dang giu muc; rename theo inode, shell di theo). Day la
  // nghi pham linux-ops bi bo qua o lan gom that WS897.
  const own = new Set();
  let cur = Number(selfPid);
  for (let i = 0; i < 64 && cur > 1 && !own.has(cur); i += 1) {
    own.add(cur);
    try {
      const stat = fs.readFileSync(path.join(procRoot, String(cur), 'stat'), 'utf8');
      cur = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch { break; }
  }
  own.add(Number(selfPid));
  let pids = [];
  try { pids = fs.readdirSync(procRoot); } catch { return out; }
  for (const pid of pids) {
    if (!/^[0-9]+$/.test(pid) || own.has(Number(pid))) continue;
    try { out.push(fs.readlinkSync(path.join(procRoot, pid, 'cwd'))); } catch { /* tien trinh da thoat/khong quyen */ }
  }
  return out;
}
const isBusy = (item, cwds) => cwds.some((c) => c === item || c.startsWith(item + path.sep));

// Ke hoach gom home: chi doc. Phan loai tang 1 cua home theo danh sach
// da chot; dich mot moi CAI-sap-xep/gom-thu-muc-cai/<nhom>/<ten>.
export function homeConsolidationPlan(homeDir, { repoRoot = '', procRoot = '/proc', selfPid = process.pid } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return { ...g, moves: [], blocked: [], skipped: [] };
  const root = g.root;
  if (homeDestBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', moves: [], blocked: [], skipped: [],
      notice: 'Thư mục đích gom của CAI là lối tắt trỏ đi nơi khác nên CAI dừng, không di chuyển gì. Bạn kiểm tra thư mục CAI-sap-xep giúp CAI.' };
  }
  let repoReal = '';
  if (repoRoot) { try { repoReal = fs.realpathSync(repoRoot); } catch { repoReal = path.resolve(repoRoot); } }
  const moves = []; const blocked = []; const skipped = [];
  let names = [];
  try { names = fs.readdirSync(root).sort(); } catch {
    return { ok: false, reason: 'DIR_UNREADABLE', notice: 'CAI chưa đọc được thư mục nhà này. Bạn kiểm tra quyền đọc giúp CAI.', moves, blocked, skipped };
  }
  const cwds = busyCwdPaths(procRoot, selfPid);
  for (const name of names) {
    const cand = homeCandidate(name);
    if (!cand || name === ORGANIZE_DIR || name.startsWith('.')) {
      skipped.push({ name, why: name.startsWith('.') ? 'mục ẩn/hệ thống, để nguyên' : 'không thuộc danh sách CAI đã chốt, để nguyên' });
      continue;
    }
    const full = path.join(root, name);
    let lst;
    try { lst = fs.lstatSync(full); } catch { skipped.push({ name, why: 'không đọc được thông tin mục' }); continue; }
    if (lst.isSymbolicLink()) {
      blocked.push({ name, reason: 'SYMLINK_BLOCKED', why: 'lối tắt trỏ đi nơi khác, CAI không đụng vào' });
      continue;
    }
    if ((cand.kind === 'dir' && !lst.isDirectory()) || (cand.kind === 'file' && !lst.isFile())) {
      skipped.push({ name, why: 'không đúng loại đã chốt, để nguyên' });
      continue;
    }
    if (lst.isFile() && lst.nlink > 1) { // WS967d hardlink nhu organize
      blocked.push({ name, reason: 'HARDLINK_BLOCKED', why: 'file có nhiều tên trỏ chung một nội dung, CAI không đụng vào' });
      continue;
    }
    if (repoReal && (repoReal === full || repoReal.startsWith(full + path.sep))) {
      blocked.push({ name, reason: 'DIR_IN_REPO', why: 'mục này chứa chương trình CAI đang chạy, để nguyên' });
      continue;
    }
    const to = path.join(ORGANIZE_DIR, HOME_CONSOLIDATION_DIR, cand.group, name);
    let destExists = false;
    try { fs.lstatSync(path.join(root, to)); destExists = true; } catch { /* dich chua co */ }
    if (destExists) {
      blocked.push({ name, reason: 'DEST_EXISTS', why: 'đích đã có mục cùng tên, CAI không ghi đè' });
      continue;
    }
    if (isBusy(full, cwds)) {
      blocked.push({ name, reason: 'IN_USE', why: 'đang có chương trình dùng thư mục này, để nguyên lần này' });
      continue;
    }
    moves.push({ from: name, to, group: cand.group, symlinkBack: cand.symlinkBack,
      plain: `${name} → ${cand.group}/${name}${cand.symlinkBack ? ' (để lại lối tắt ở chỗ cũ)' : ''}` });
  }
  return { ok: true, root, moves, blocked, skipped,
    destDir: path.join(ORGANIZE_DIR, HOME_CONSOLIDATION_DIR),
    notice: moves.length
      ? `CAI sẽ gom ${moves.length} mục do CAI tạo vào ${ORGANIZE_DIR}/${HOME_CONSOLIDATION_DIR}, không xóa, không ghi đè. ${blocked.length} mục bị chặn để an toàn, ${skipped.length} mục để nguyên. Bạn xem kỹ rồi xác nhận.`
      : 'Chưa có mục nào của CAI cần gom trong thư mục nhà này.' };
}

function appendHomeJournal(root, entry) {
  try {
    const dir = homeStateDir(root);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* best effort */ }
    const jf = path.join(dir, 'nhat-ky.jsonl');
    fs.appendFileSync(jf, scrubForLog(JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n'), { mode: 0o600 });
    try { fs.chmodSync(jf, 0o600); } catch { /* best effort */ }
  } catch { /* nhat ky phu, khong che ket qua chinh */ }
}

// Thuc thi gom home: chi khi confirmed=true. Rename tung muc (khong sao
// luu nhan ban thu muc lon), ghi manifest TRUOC va sau moi muc de loi
// giua chung van biet ro muc da chuyen va undo duoc.
export function executeHomeConsolidation(homeDir, { confirmed = false, repoRoot = '', procRoot = '/proc', selfPid = process.pid } = {}) {
  if (confirmed !== true) {
    return { ok: false, reason: 'NEED_CONFIRM', notice: 'Bạn xem trước kế hoạch gom rồi xác nhận thì CAI mới di chuyển.' };
  }
  const plan = homeConsolidationPlan(homeDir, { repoRoot, procRoot, selfPid });
  if (!plan.ok) return plan;
  const root = plan.root;
  const id = `gom-home-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`;
  const stateDir = homeStateDir(root);
  const manifestFile = path.join(stateDir, `${id}.json`);
  const done = [];
  const manifest = { id, root, kind: 'home-consolidation', createdAt: new Date().toISOString(),
    status: 'in-progress', moves: [],
    planned: plan.moves.map((m) => ({ from: m.from, to: m.to, group: m.group, symlinkBack: m.symlinkBack })),
    blocked: plan.blocked.map((b) => ({ name: b.name, reason: b.reason })) };
  try {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(stateDir, 0o700); } catch { /* best effort */ }
    if (homeDestBlocked(root)) throw new Error('SYMLINK_BLOCKED');
    writeJsonAtomic(manifestFile, manifest);
    for (const m of plan.moves) {
      const src = path.join(root, m.from);
      const dest = path.join(root, m.to);
      const slst = fs.lstatSync(src);
      if (slst.isSymbolicLink()) throw new Error('SRC_CHANGED_SYMLINK');
      if (symlinkComponent(root, path.dirname(m.to))) throw new Error('SYMLINK_BLOCKED');
      let destExists = false;
      try { fs.lstatSync(dest); destExists = true; } catch { /* dich chua co */ }
      if (destExists) throw new Error('DEST_EXISTS_NO_OVERWRITE');
      if (isBusy(src, busyCwdPaths(procRoot, selfPid))) throw new Error('IN_USE');
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      // WS967d: kiem lai sau mkdir (race doi thu muc dich thanh symlink/
      // dich vua xuat hien) ngay truoc rename.
      if (symlinkComponent(root, path.dirname(m.to))) throw new Error('SYMLINK_BLOCKED');
      if (fs.lstatSync(src).isSymbolicLink()) throw new Error('SRC_CHANGED_SYMLINK');
      try { fs.lstatSync(dest); throw new Error('DEST_EXISTS_NO_OVERWRITE'); } catch (e) {
        if (e.message === 'DEST_EXISTS_NO_OVERWRITE') throw e; /* dich trong */ }
      fs.renameSync(src, dest);
      const rec = { from: m.from, to: m.to, group: m.group, symlinkBack: false };
      if (m.symlinkBack) {
        try { fs.symlinkSync(dest, src); rec.symlinkBack = true; }
        catch { rec.symlinkError = true; }
      }
      done.push(rec);
      manifest.moves = done;
      try { writeJsonAtomic(manifestFile, manifest); } catch { /* planned da ghi tu dau */ }
    }
  } catch (e) {
    manifest.status = 'failed'; manifest.moves = done;
    manifest.error = String(e.message || e).slice(0, 120);
    try { writeJsonAtomic(manifestFile, manifest); } catch { /* giu loi goc */ }
    appendHomeJournal(root, { id, action: 'execute-home-failed', moved: done.length, error: manifest.error });
    return { ok: false, reason: 'EXECUTE_FAILED', id, moved: done,
      notice: `CAI gặp lỗi giữa chừng nên đã dừng, ${done.length} mục đã gom xong và đã ghi sổ rõ ràng. Bạn bấm hoàn tác để đưa mọi thứ về như cũ.` };
  }
  manifest.status = 'done'; manifest.moves = done;
  try { writeJsonAtomic(manifestFile, manifest); } catch {
    return { ok: false, reason: 'MANIFEST_WRITE_FAILED', id, moved: done,
      notice: `Đã gom ${done.length} mục nhưng CAI chưa ghi được sổ hoàn tác (có thể ổ đĩa đầy). Mã lần gom là ${id}.` };
  }
  appendHomeJournal(root, { id, action: 'execute-home', moved: done.length, blocked: plan.blocked.length });
  return { ok: true, id, moved: done, blocked: plan.blocked, skipped: plan.skipped,
    notice: `Đã gom xong ${done.length} mục vào một mối ${ORGANIZE_DIR}/${HOME_CONSOLIDATION_DIR}, không xóa, không ghi đè mục nào. Không ưng ý bạn bấm Hoàn tác, CAI đưa về nguyên trạng.` };
}

// Hoan tac gom home: go loi tat CAI da tao, dua tung muc ve cho cu,
// khong ghi de. So gia chua ../ hoac dich ngoai khu gom bi chan tung muc.
export function undoHomeConsolidation(homeDir, id, { repoRoot = '' } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  if (!/^gom-home-[A-Za-z0-9-]+$/.test(String(id ?? ''))) {
    return { ok: false, reason: 'ID_INVALID', notice: 'CAI chưa rõ lần gom nào để hoàn tác.' };
  }
  const root = g.root;
  if (homeDestBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', notice: 'Thư mục sổ gom là lối tắt trỏ đi nơi khác nên CAI chưa hoàn tác. Bạn kiểm tra thư mục CAI-sap-xep giúp CAI.' };
  }
  const manifestFile = path.join(homeStateDir(root), `${id}.json`);
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {
    return { ok: false, reason: 'NOT_FOUND', notice: 'CAI không thấy sổ của lần gom này nên chưa hoàn tác được.' };
  }
  if (manifest.status === 'undone') {
    return { ok: true, alreadyUndone: true, restored: [], notice: 'Lần gom này đã hoàn tác rồi, mọi thứ đang như cũ.' };
  }
  const recorded = Array.isArray(manifest.moves) && manifest.moves.length
    ? manifest.moves : (manifest.planned ?? []);
  const restored = [];
  const prefix = `${ORGANIZE_DIR}/${HOME_CONSOLIDATION_DIR}/`;
  for (const m of [...recorded].reverse()) {
    const fromOk = typeof m.from === 'string' && m.from && !m.from.includes('/')
      && !m.from.includes('\\') && m.from !== '.' && m.from !== '..';
    const toNorm = typeof m.to === 'string' ? path.posix.normalize(m.to.split('\\').join('/')) : '';
    const toOk = toNorm.startsWith(prefix) && !toNorm.split('/').includes('..');
    if (!fromOk || !toOk) {
      restored.push({ from: redactDiagnostics(String(m.to ?? '')), to: redactDiagnostics(String(m.from ?? '')), missing: true, invalid: true });
      continue;
    }
    const cur = path.join(root, ...toNorm.split('/'));
    if (symlinkComponent(root, path.dirname(toNorm))) { // WS967d cha la symlink
      restored.push({ from: m.to, to: m.from, missing: true, invalid: true }); continue;
    }
    const target = path.join(root, m.from);
    let curLst = null;
    try { curLst = fs.lstatSync(cur); } catch { /* dich khong con */ }
    if (!curLst) {
      let targetExists = false;
      try { fs.lstatSync(target); targetExists = true; } catch { /* chua ve */ }
      restored.push(targetExists
        ? { from: m.to, to: m.from, notMoved: true }
        : { from: m.to, to: m.from, missing: true });
      continue;
    }
    if (curLst.isSymbolicLink()) {
      restored.push({ from: m.to, to: m.from, missing: true, invalid: true });
      continue;
    }
    let targetLst = null;
    try { targetLst = fs.lstatSync(target); } catch { /* cho cu trong */ }
    if (targetLst) {
      // Chi go dung loi tat CAI da tao (tro thang vao dich da ghi so).
      const ours = m.symlinkBack === true && targetLst.isSymbolicLink()
        && fs.readlinkSync(target) === cur;
      if (!ours) {
        restored.push({ from: m.to, to: m.from, blocked: true, reason: 'DEST_EXISTS' });
        continue;
      }
      fs.unlinkSync(target);
    }
    try {
      fs.renameSync(cur, target);
      restored.push({ from: m.to, to: m.from });
    } catch (e) {
      restored.push({ from: m.to, to: m.from, missing: true, error: String(e.code || 'UNDO_FAILED') });
    }
  }
  const allOk = restored.every((r) => !r.missing && !r.blocked);
  manifest.status = allOk ? 'undone' : 'undo-partial';
  if (allOk) manifest.undoneAt = new Date().toISOString();
  try { writeJsonAtomic(manifestFile, manifest); } catch { /* bam lai van an toan */ }
  appendHomeJournal(root, { id, action: 'undo-home', restored: restored.length, allOk });
  return { ok: allOk, id, restored,
    notice: allOk
      ? `Đã hoàn tác xong, ${restored.length} mục về chỗ cũ, lối tắt CAI tạo đã gỡ.`
      : 'Hoàn tác chưa trọn: có mục bị chặn hoặc không thấy, CAI đã ghi rõ từng mục và không ghi đè gì.' };
}

// ---------- WS898: muc luc tra cuu + xet giu/xoa ngan gom home ----------
// Chi doc metadata: ten/dung luong/ngay/git/dem nhac trong docs. Khong doc
// noi dung file trong ngan gom (nhat la sao-luu rieng tu), khong xoa gi.
function entrySize(full, budget = { left: 500000 }) {
  let bytes = 0; let truncated = false;
  const walk = (p) => {
    if (budget.left-- <= 0) { truncated = true; return; }
    let lst; try { lst = fs.lstatSync(p); } catch { return; }
    if (lst.isSymbolicLink()) return;
    if (lst.isFile()) { bytes += lst.size; return; }
    if (!lst.isDirectory()) return;
    let names = []; try { names = fs.readdirSync(p); } catch { return; }
    for (const n of names) walk(path.join(p, n));
  };
  walk(full);
  return { bytes, truncated };
}
function gitInfo(dir, repoRoot) {
  let hasGit = false;
  try { hasGit = fs.existsSync(path.join(dir, '.git')); } catch { /* khong */ }
  if (!hasGit) return null;
  const run = (cwd, args) => {
    try {
      return { ok: true, out: execFileSync('git', ['-C', cwd, ...args],
        { encoding: 'utf8', timeout: 15000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }).trim() };
    } catch (e) { return { ok: false, code: e.status ?? null, out: String(e.stdout ?? '').trim() }; }
  };
  const head = run(dir, ['rev-parse', '--verify', 'HEAD']);
  const status = run(dir, ['status', '--porcelain']);
  const dirtyFiles = status.ok ? (status.out ? status.out.split('\n').length : 0) : null;
  let inMaster = 'unknown';
  if (head.ok && repoRoot) {
    const known = run(repoRoot, ['cat-file', '-e', `${head.out}^{commit}`]);
    if (known.ok) {
      const anc = run(repoRoot, ['merge-base', '--is-ancestor', head.out, 'origin/master']);
      inMaster = anc.ok ? true : (anc.code === 1 ? false : 'unknown');
    }
  }
  return { head: head.ok ? head.out.slice(0, 8) : null, dirtyFiles, inMaster };
}
function docsMentionCounts(repoRoot, names) {
  const counts = Object.fromEntries(names.map((n) => [n, 0]));
  if (!repoRoot) return counts;
  const docsDir = path.join(repoRoot, 'docs');
  let files = 0;
  const walk = (p) => {
    if (files >= 2000) return;
    let entries = []; try { entries = fs.readdirSync(p, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files >= 2000) return;
      const full = path.join(p, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!e.isFile() || !/\.(md|txt|json)$/i.test(e.name)) continue;
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (st.size > 512 * 1024) continue;
      files += 1;
      let text = ''; try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      for (const n of names) counts[n] += text.split(n).length - 1;
    }
  };
  walk(docsDir);
  return counts;
}
function homeRecommendation(item) {
  const { name, group, git } = item;
  if (group === 'sao-luu' || name.startsWith('chatgpt_export_backup_')) {
    return { keep: 'giu-rieng-tu', why: 'sao lưu riêng tư, giữ ngoài dự án, không đưa vào repo' };
  }
  if (group === 'ban-thu-nghiem') {
    if (git && (git.dirtyFiles > 0 || git.inMaster === false)) {
      return { keep: 'giu-tam', why: 'bản clone còn thay đổi chưa vào Git hoặc mốc chưa trong master, giữ để kiểm tra trước khi xét xóa' };
    }
    return { keep: 'xet-xoa', why: 'bản clone thử nghiệm sạch, mã đã có trong lịch sử Git, xét xóa khi chủ máy chốt' };
  }
  if (name === 'linux-setup-hwlab') {
    return { keep: 'xet-rieng', why: 'dung lượng lớn nhất, xét từng thư mục con trước khi quyết giữ hay dọn' };
  }
  if (group === 'du-an-va-bao-cao') {
    return { keep: 'giu-lau', why: 'bằng chứng/lịch sử xây dựng CAI, giữ để tra cứu, vật lý ngoài repo' };
  }
  if (group === 'linh-tinh') {
    return { keep: 'xet-xoa', why: 'file rơi, ít giá trị tra cứu, xét xóa sau khi chắc chắn không chứa gì quan trọng' };
  }
  return { keep: 'giu-tam', why: 'chưa rõ giá trị, giữ tạm' };
}
const fmtBytes = (b) => {
  if (!Number.isFinite(b)) return '?';
  if (b >= 1e9) return `${(b / 1e9).toFixed(2)} GB`;
  if (b >= 1e6) return `${(b / 1e6).toFixed(1)} MB`;
  if (b >= 1e3) return `${(b / 1e3).toFixed(1)} KB`;
  return `${b} B`;
};

export function homeConsolidationIndex(homeDir, { repoRoot = '' } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return { ...g, items: [] };
  const root = g.root;
  const hubRel = path.join(ORGANIZE_DIR, HOME_CONSOLIDATION_DIR);
  const hub = path.join(root, hubRel);
  // Manifest WS897 gan nhat (chi doc so, khong doc noi dung muc da gom).
  let manifest = null;
  try {
    const stateDir = homeStateDir(root);
    const files = fs.readdirSync(stateDir).filter((f) => /^gom-home-.*\.json$/.test(f)).sort();
    if (files.length) manifest = JSON.parse(fs.readFileSync(path.join(stateDir, files[files.length - 1]), 'utf8'));
  } catch { manifest = null; }
  const blockedByName = Object.fromEntries((manifest?.blocked ?? []).map((b) => [b.name, b.reason]));
  const raw = [];
  const groups = ['ban-thu-nghiem', 'du-an-va-bao-cao', 'sao-luu', 'linh-tinh'];
  for (const group of groups) {
    let names = [];
    try { names = fs.readdirSync(path.join(hub, group)).sort(); } catch { continue; }
    for (const name of names) {
      raw.push({ name, group, status: 'da-gom',
        currentPath: path.join(hubRel, group, name), oldPath: name });
    }
  }
  // Muc thuoc danh sach phan loai con o home (vd linux-ops bi bo qua).
  let homeNames = [];
  try { homeNames = fs.readdirSync(root).sort(); } catch {
    return { ok: false, reason: 'DIR_UNREADABLE', items: [],
      notice: 'CAI chưa đọc được thư mục nhà này nên chưa lập được mục lục.' };
  }
  for (const name of homeNames) {
    const cand = homeCandidate(name);
    if (!cand || name.startsWith('.')) continue;
    let lst; try { lst = fs.lstatSync(path.join(root, name)); } catch { continue; }
    if (lst.isSymbolicLink()) continue; // loi tat cho cu cua muc da gom
    raw.push({ name, group: cand.group, status: 'chua-gom',
      currentPath: name, oldPath: name,
      blockedReason: blockedByName[name] ?? null });
  }
  const mentions = docsMentionCounts(repoRoot, raw.map((r) => r.name));
  const items = raw.map((r) => {
    const full = path.join(root, r.currentPath);
    let lst = null; try { lst = fs.lstatSync(full); } catch { /* mat */ }
    const size = lst ? entrySize(full) : { bytes: 0, truncated: false };
    const git = lst?.isDirectory() ? gitInfo(full, repoRoot) : null;
    const item = { ...r,
      type: lst ? (lst.isDirectory() ? 'dir' : 'file') : 'missing',
      bytes: size.bytes, size: fmtBytes(size.bytes), sizeTruncated: size.truncated,
      modifiedAt: lst ? lst.mtime.toISOString() : null,
      git, docsMentions: mentions[r.name] ?? 0 };
    Object.assign(item, homeRecommendation(item));
    if (r.name === 'linux-setup-hwlab' && lst?.isDirectory()) {
      item.children = [];
      let childNames = [];
      try { childNames = fs.readdirSync(full).sort(); } catch { /* khong doc duoc */ }
      for (const c of childNames) {
        const cfull = path.join(full, c);
        let clst = null; try { clst = fs.lstatSync(cfull); } catch { continue; }
        if (clst.isSymbolicLink()) continue;
        const cs = entrySize(cfull);
        item.children.push({ name: c, type: clst.isDirectory() ? 'dir' : 'file',
          bytes: cs.bytes, size: fmtBytes(cs.bytes) });
      }
      item.children.sort((a, b) => b.bytes - a.bytes);
    }
    return item;
  });
  const ws = items.filter((i) => i.group === 'ban-thu-nghiem');
  const wsSummary = {
    count: ws.length,
    bytes: ws.reduce((s, i) => s + i.bytes, 0),
    clean: ws.filter((i) => i.git && i.git.dirtyFiles === 0).length,
    dirty: ws.filter((i) => i.git && i.git.dirtyFiles > 0).length,
    inMaster: ws.filter((i) => i.git?.inMaster === true).length,
    notInMaster: ws.filter((i) => i.git?.inMaster === false).length,
    unknownGit: ws.filter((i) => !i.git || i.git.inMaster === 'unknown').length,
  };
  wsSummary.size = fmtBytes(wsSummary.bytes);
  return { ok: true, root, hub: hubRel, generatedAt: new Date().toISOString(),
    manifestId: manifest?.id ?? null, items, wsSummary,
    totalBytes: items.reduce((s, i) => s + i.bytes, 0),
    notice: `Mục lục có ${items.length} mục, tổng ${fmtBytes(items.reduce((s, i) => s + i.bytes, 0))}. CAI chỉ đọc thông tin ngoài, không đọc nội dung và không xóa gì.` };
}

export function renderHomeConsolidationIndex(index) {
  if (!index?.ok) return `# Mục lục ngăn gom thư mục CAI\n\nChưa lập được: ${index?.notice ?? 'không rõ lý do'}\n`;
  const esc = (s) => String(s ?? '').replace(/\|/g, '\\|');
  const lines = [
    '# Mục lục tra cứu ngăn gom thư mục CAI (WS898)',
    '',
    `Lập lúc ${index.generatedAt}. Vật lý nằm ngoài repo tại \`${index.hub}\`;`,
    'mục lục này nằm trong dự án để tra cứu. CAI chỉ đọc thông tin ngoài',
    '(tên, dung lượng, ngày, Git, số lần nhắc trong docs), không đọc nội dung.',
    '',
    `Tổng ${index.items.length} mục, ${fmtBytes(index.totalBytes)}. ` +
      `Bản clone thử nghiệm: ${index.wsSummary.count} bản, ${index.wsSummary.size}, ` +
      `${index.wsSummary.clean} sạch, ${index.wsSummary.dirty} còn thay đổi, ` +
      `${index.wsSummary.inMaster} mốc đã trong master, ${index.wsSummary.notInMaster} chưa, ` +
      `${index.wsSummary.unknownGit} chưa rõ.`,
    '',
    '| Mục | Ngăn | Trạng thái | Dung lượng | Sửa lần cuối | Git | Nhắc trong docs | Khuyến nghị | Lý do |',
    '|---|---|---|---:|---|---|---:|---|---|',
  ];
  for (const i of index.items) {
    const git = i.git ? `${i.git.head ?? '?'}${i.git.dirtyFiles ? `, bẩn ${i.git.dirtyFiles}` : ', sạch'}${i.git.inMaster === true ? ', trong master' : i.git.inMaster === false ? ', chưa trong master' : ''}` : '—';
    lines.push(`| ${esc(i.name)} | ${esc(i.group)} | ${esc(i.status)}${i.blockedReason ? ` (${esc(i.blockedReason)})` : ''} | ${i.size} | ${(i.modifiedAt ?? '').slice(0, 10)} | ${esc(git)} | ${i.docsMentions} | ${esc(i.keep)} | ${esc(i.why)} |`);
  }
  const hw = index.items.find((i) => i.name === 'linux-setup-hwlab');
  if (hw?.children?.length) {
    lines.push('', '## linux-setup-hwlab: thư mục con cấp 1 theo dung lượng', '');
    for (const c of hw.children) lines.push(`- ${c.name} (${c.type}): ${c.size}`);
  }
  lines.push('', 'Chưa xóa mục nào ở bước mục lục. Xóa chỉ khi chủ máy chốt danh sách riêng.', '');
  return lines.join('\n');
}

export function writeHomeConsolidationIndex(homeDir, { repoRoot = '', outPath = '' } = {}) {
  if (!outPath || !path.isAbsolute(String(outPath))) {
    return { ok: false, reason: 'OUTPATH_INVALID', notice: 'Bạn cho CAI đường dẫn file mục lục cụ thể giúp CAI.' };
  }
  const out = path.resolve(String(outPath));
  if (/(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/.test(out)
    || ['/etc', '/usr', '/bin', '/sbin', '/var', '/sys', '/proc', '/dev', '/boot', '/root']
      .some((f) => out === f || out.startsWith(f + path.sep))) {
    return { ok: false, reason: 'OUTPATH_SENSITIVE', notice: 'CAI không ghi mục lục vào thư mục hệ thống hoặc thư mục chìa khóa.' };
  }
  const index = homeConsolidationIndex(homeDir, { repoRoot });
  if (!index.ok) return index;
  const md = renderHomeConsolidationIndex(index);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmpFile = `${out}.tmp-${randomUUID().slice(0, 8)}`;
  fs.writeFileSync(tmpFile, md, { mode: 0o644 });
  fs.renameSync(tmpFile, out);
  return { ok: true, outPath: out, items: index.items.length,
    totalBytes: index.totalBytes, wsSummary: index.wsSummary,
    notConsolidated: index.items.filter((i) => i.status === 'chua-gom').map((i) => i.name),
    notice: `Đã ghi mục lục ${index.items.length} mục vào ${out}.` };
}


// ---------- WS899: vong doi file tu dong tu dau ----------
// Ethan chot 2026-12-26: CAI tu dong moi thu, khong de nguoi phat hien
// roi moi yeu cau. Cong tao co khai bao + so dang ky nguon goc + han giu
// theo loai/gia tri + quet dinh ky + cach ly 30 ngay truoc xoa. Xoa that
// chi sau duyet danh sach, ghi so da xoa. Rieng tu/duy nhat/bang chung
// khong tu xoa. REUSE guard/symlink/manifest/journal WS897-898.
export const LIFECYCLE_GROUPS = {
  'ban-thu-nghiem': { retentionDays: 30, label: 'bản thử nghiệm' },
  'du-an-va-bao-cao': { retentionDays: null, label: 'dự án/bằng chứng giữ lâu' },
  'sao-luu': { retentionDays: null, label: 'sao lưu riêng tư' },
  'linh-tinh': { retentionDays: 7, label: 'file rơi' },
  'tam': { retentionDays: 7, label: 'tạm/cache tái tạo được' },
};
export const LIFECYCLE_DEFAULTS = {
  scatteredThreshold: 10,
  tempBudgetBytes: 500 * 1024 * 1024,
  quarantineDays: 30,
};
const KIND_TO_GROUP = {
  experiment: 'ban-thu-nghiem', test: 'ban-thu-nghiem', clone: 'ban-thu-nghiem',
  'ban-thu-nghiem': 'ban-thu-nghiem',
  evidence: 'du-an-va-bao-cao', report: 'du-an-va-bao-cao', project: 'du-an-va-bao-cao',
  'du-an-va-bao-cao': 'du-an-va-bao-cao',
  backup: 'sao-luu', private: 'sao-luu', 'sao-luu': 'sao-luu',
  stray: 'linh-tinh', misc: 'linh-tinh', 'linh-tinh': 'linh-tinh',
  cache: 'tam', temp: 'tam', tmp: 'tam', tam: 'tam',
};
const PROTECTED_VALUES = new Set(['evidence', 'unique', 'private']);
const DAY_MS = 24 * 60 * 60 * 1000;
const lifecycleNow = (now) => {
  const t = now ? new Date(now).getTime() : Date.now();
  return Number.isFinite(t) ? t : Date.now();
};
function lifecycleGroup(kind, value) {
  if (value === 'private') return 'sao-luu';
  if (value === 'evidence' || value === 'unique') return 'du-an-va-bao-cao';
  if (value === 'regenerable') return 'tam';
  return KIND_TO_GROUP[String(kind ?? '').toLowerCase()] ?? 'tam';
}
function retentionFor(group, value, explicit) {
  if (PROTECTED_VALUES.has(value)) return null;
  if (explicit !== undefined && explicit !== null) {
    const n = Number(explicit);
    return Number.isFinite(n) && n >= 0 ? n : LIFECYCLE_GROUPS[group].retentionDays;
  }
  if (value === 'regenerable') return 1;
  return LIFECYCLE_GROUPS[group].retentionDays;
}
function registryFile(root) { return path.join(homeStateDir(root), 'registry.json'); }
function quarantineFile(root) { return path.join(homeStateDir(root), 'quarantine.json'); }
function lifecycleDestBlocked(root) {
  return homeDestBlocked(root)
    || symlinkComponent(root, path.join(ORGANIZE_DIR, 'cach-ly'));
}
function emptyRegistry() {
  return { schema: 'cai-file-lifecycle-registry-v1', entries: [], purged: [] };
}
function loadRegistry(root) {
  try {
    const data = JSON.parse(fs.readFileSync(registryFile(root), 'utf8'));
    if (data && Array.isArray(data.entries)) {
      return { schema: data.schema ?? emptyRegistry().schema,
        entries: data.entries, purged: Array.isArray(data.purged) ? data.purged : [] };
    }
  } catch { /* chua co so */ }
  return emptyRegistry();
}
function loadQuarantine(root) {
  try {
    const data = JSON.parse(fs.readFileSync(quarantineFile(root), 'utf8'));
    if (data && Array.isArray(data.items)) return data;
  } catch { /* chua co */ }
  return { schema: 'cai-file-lifecycle-quarantine-v1', items: [] };
}
// Khoa ghi don gian: file lock tao doc quyen, cho ngan, khoa cu >30s thi
// pha (tien trinh giu khoa da chet). Dong bo vi cac ham organize dong bo.
function withRegistryLock(root, fn) {
  const dir = homeStateDir(root);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* best effort */ }
  const lock = path.join(dir, 'registry.lock');
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      const fd = fs.openSync(lock, 'wx', 0o600);
      try { return fn(); } finally {
        try { fs.closeSync(fd); } catch { /* da dong */ }
        try { fs.unlinkSync(lock); } catch { /* da go */ }
      }
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let stale = false;
      try { stale = Date.now() - fs.statSync(lock).mtimeMs > 30000; } catch { stale = true; }
      if (stale) { try { fs.unlinkSync(lock); } catch { /* dua nhau */ } continue; }
      if (Date.now() > deadline) throw new Error('REGISTRY_LOCK_TIMEOUT');
      const until = Date.now() + 25;
      while (Date.now() < until) { /* cho ngan dong bo */ }
    }
  }
}
function saveRegistry(root, reg) { writeJsonAtomic(registryFile(root), reg); }
function relInsideHome(root, p) {
  const abs = path.isAbsolute(String(p)) ? path.resolve(String(p)) : path.resolve(root, String(p));
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) return null;
  return { abs, rel: rel.split(path.sep).join('/') };
}
const entryIdFor = (rel) => `lc-${sha256Buf(Buffer.from(rel)).slice(0, 12)}`;
function cleanField(v, max = 200) {
  return scrubForLog(String(v ?? '')).slice(0, max).trim();
}

// Cong tao: khai bao muc CAI sap/da tao. Khong khai bao loai/muc dich thi
// vao ngan tam han mac dinh. Tra noi dat chuan de noi goi dat dung cho
// ngay tu dau; ham nay chi ghi so, khong di chuyen file.
export function registerCreatedPath({ path: p, kind = '', purpose = '', workPackage = '',
  retentionDays, value = '', homeDir, repoRoot = '', now } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  if (lifecycleDestBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', notice: 'Thư mục sổ của CAI là lối tắt trỏ đi nơi khác nên CAI dừng, không ghi sổ.' };
  }
  if (hasSecret(purpose) || hasSecret(workPackage)) {
    return { ok: false, reason: 'SECRET_BLOCKED', notice: 'Mục đích khai báo có dấu vết bí mật nên CAI không ghi vào sổ. Bạn viết lại ngắn gọn, không kèm chìa khóa.' };
  }
  const inside = relInsideHome(root, p ?? '');
  if (!inside) {
    return { ok: false, reason: 'PATH_OUTSIDE_HOME', notice: 'CAI chỉ đăng ký mục nằm trong thư mục nhà của bạn.' };
  }
  if (/(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/.test(inside.rel)) {
    return { ok: false, reason: 'DIR_SENSITIVE', notice: 'Đây là thư mục chìa khóa riêng tư, CAI không đăng ký và không đụng vào.' };
  }
  let repoReal = '';
  if (repoRoot) { try { repoReal = fs.realpathSync(repoRoot); } catch { repoReal = path.resolve(repoRoot); } }
  if (repoReal && (inside.abs === repoReal || inside.abs.startsWith(repoReal + path.sep))) {
    return { ok: false, reason: 'DIR_IN_REPO', notice: 'Mục nằm trong chương trình CAI, đã có Git quản lý nên không đăng ký vòng đời home.' };
  }
  const declared = Boolean(kind || purpose);
  const group = declared ? lifecycleGroup(kind, value) : 'tam';
  const retention = retentionFor(group, value, retentionDays);
  const nowMs = lifecycleNow(now);
  const name = path.basename(inside.abs);
  const standardRel = `${ORGANIZE_DIR}/${HOME_CONSOLIDATION_DIR}/${group}/${name}`;
  const entry = {
    id: entryIdFor(inside.rel), path: inside.rel, name, group,
    kind: cleanField(kind || (declared ? group : 'undeclared'), 64),
    purpose: cleanField(purpose), workPackage: cleanField(workPackage, 64),
    value: PROTECTED_VALUES.has(value) || value === 'regenerable' ? value : 'normal',
    retentionDays: retention,
    registeredAt: new Date(nowMs).toISOString(),
    expiresAt: retention === null ? null : new Date(nowMs + retention * DAY_MS).toISOString(),
    status: 'active', declared,
  };
  try {
    withRegistryLock(root, () => {
      const reg = loadRegistry(root);
      const i = reg.entries.findIndex((e) => e.id === entry.id);
      if (i >= 0) reg.entries[i] = { ...reg.entries[i], ...entry,
        registeredAt: reg.entries[i].registeredAt ?? entry.registeredAt };
      else reg.entries.push(entry);
      saveRegistry(root, reg);
    });
  } catch (e) {
    return { ok: false, reason: 'REGISTRY_WRITE_FAILED', notice: `CAI chưa ghi được sổ đăng ký (${String(e.message || e).slice(0, 60)}).` };
  }
  appendHomeJournal(root, { action: 'register-created', id: entry.id, group });
  return { ok: true, entry, standardPath: path.join(root, standardRel),
    compliant: inside.rel === standardRel,
    notice: declared
      ? `Đã đăng ký ${name} vào sổ vòng đời, ngăn chuẩn ${group}${retention === null ? ', giữ lâu không tự hết hạn' : `, hạn giữ ${retention} ngày`}.`
      : `Mục chưa khai báo nên CAI xếp vào ngăn tạm, hạn giữ ${retention} ngày rồi tự cách ly nếu không ai nhận.` };
}

// Dang ky nguoc tu ngan gom WS897 + muc luc WS898: muc cu vao so voi han
// giu theo loai, tinh tu ngay sua cuoi (khong phat han moi tu hom nay
// cho muc da cu). Chi ghi so, khong di chuyen.
export function backfillRegistry(homeDir, { repoRoot = '', now, index = null } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  if (lifecycleDestBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', notice: 'Thư mục sổ của CAI là lối tắt trỏ đi nơi khác nên CAI dừng.' };
  }
  const idx = index?.ok ? index : homeConsolidationIndex(root, { repoRoot });
  if (!idx.ok) return idx;
  const nowMs = lifecycleNow(now);
  let added = 0; let kept = 0;
  try {
    withRegistryLock(root, () => {
      const reg = loadRegistry(root);
      const byId = new Map(reg.entries.map((e) => [e.id, e]));
      for (const item of idx.items) {
        const rel = item.currentPath.split(path.sep).join('/');
        const id = entryIdFor(rel);
        if (byId.has(id)) { kept += 1; continue; }
        const value = item.keep === 'giu-rieng-tu' ? 'private'
          : item.keep === 'giu-lau' ? 'evidence' : 'normal';
        const retention = retentionFor(item.group, value);
        const baseMs = item.modifiedAt ? new Date(item.modifiedAt).getTime() : nowMs;
        const entry = {
          id, path: rel, name: item.name, group: item.group, kind: item.group,
          purpose: cleanField(`Đăng ký ngược WS899: ${item.why ?? ''}`),
          workPackage: 'WS899-backfill', value, retentionDays: retention,
          registeredAt: new Date(nowMs).toISOString(),
          expiresAt: retention === null ? null
            : new Date((Number.isFinite(baseMs) ? baseMs : nowMs) + retention * DAY_MS).toISOString(),
          status: 'active', declared: true, backfilled: true,
          recommendation: item.keep ?? null,
        };
        reg.entries.push(entry); byId.set(id, entry); added += 1;
      }
      saveRegistry(root, reg);
    });
  } catch (e) {
    return { ok: false, reason: 'REGISTRY_WRITE_FAILED', notice: `CAI chưa ghi được sổ đăng ký (${String(e.message || e).slice(0, 60)}).` };
  }
  appendHomeJournal(root, { action: 'backfill-registry', added, kept });
  return { ok: true, added, kept, total: added + kept,
    notice: `Đã đăng ký ngược ${added} mục cũ vào sổ vòng đời, ${kept} mục đã có sẵn trong sổ.` };
}

function lifecycleConfig(config = {}) {
  return {
    scatteredThreshold: Number.isFinite(config.scatteredThreshold)
      ? config.scatteredThreshold : LIFECYCLE_DEFAULTS.scatteredThreshold,
    tempBudgetBytes: Number.isFinite(config.tempBudgetBytes)
      ? config.tempBudgetBytes : LIFECYCLE_DEFAULTS.tempBudgetBytes,
    quarantineDays: Number.isFinite(config.quarantineDays)
      ? config.quarantineDays : LIFECYCLE_DEFAULTS.quarantineDays,
  };
}

// Quet dinh ky: CHI DOC. Phat hien muc CAI rai o home, muc qua han trong
// so, muc mo coi (so co ma dia khong), trung ten+dung luong, ngan tam
// vuot ngan sach. Tach hanh dong chac chan (tu gom/cach ly duoc) va muc
// can nguoi quyet (ban git, trung lap, mo coi, rieng tu).
export function scanFileLifecycle(homeDir, { repoRoot = '', now, config = {} } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return { ...g, metrics: null };
  const root = g.root;
  const cfg = lifecycleConfig(config);
  const nowMs = lifecycleNow(now);
  let names = [];
  try { names = fs.readdirSync(root).sort(); } catch {
    return { ok: false, reason: 'DIR_UNREADABLE', metrics: null,
      notice: 'CAI chưa đọc được thư mục nhà này nên chưa quét được vòng đời file.' };
  }
  const plan = homeConsolidationPlan(root, { repoRoot });
  const scattered = plan.ok ? plan.moves.map((m) => m.from) : [];
  const reg = loadRegistry(root);
  const expired = []; const orphaned = []; const needsHuman = [];
  const sizeBudget = { left: 200000 };
  const sized = [];
  for (const e of reg.entries) {
    if (e.status !== 'active') continue;
    const full = path.join(root, ...String(e.path).split('/'));
    let lst = null; try { lst = fs.lstatSync(full); } catch { /* mo coi */ }
    if (!lst) { orphaned.push({ id: e.id, name: e.name, path: e.path }); continue; }
    if (lst.isSymbolicLink()) continue;
    const size = entrySize(full, sizeBudget);
    sized.push({ id: e.id, name: e.name, bytes: size.bytes, group: e.group });
    const due = e.retentionDays !== null && e.expiresAt
      && new Date(e.expiresAt).getTime() <= nowMs;
    if (!due) continue;
    if (PROTECTED_VALUES.has(e.value)) {
      needsHuman.push({ id: e.id, name: e.name, why: 'mục được bảo vệ (bằng chứng/duy nhất/riêng tư), không tự cách ly/xóa' });
      continue;
    }
    let dirty = false;
    if (lst.isDirectory() && fs.existsSync(path.join(full, '.git'))) {
      const git = gitInfo(full, repoRoot);
      dirty = Boolean(git && (git.dirtyFiles > 0 || git.inMaster === false));
    }
    if (dirty) {
      needsHuman.push({ id: e.id, name: e.name, why: 'bản clone còn thay đổi chưa vào Git hoặc mốc chưa trong master' });
    } else {
      expired.push({ id: e.id, name: e.name, path: e.path, group: e.group,
        expiresAt: e.expiresAt, bytes: size.bytes });
    }
  }
  const dupKey = new Map();
  for (const s of sized) {
    if (!s.bytes) continue;
    const k = `${s.name}:${s.bytes}`;
    dupKey.set(k, [...(dupKey.get(k) ?? []), s]);
  }
  const duplicates = [...dupKey.values()].filter((v) => v.length > 1)
    .map((v) => ({ name: v[0].name, bytes: v[0].bytes, ids: v.map((x) => x.id) }));
  for (const d of duplicates) {
    needsHuman.push({ name: d.name, why: `${d.ids.length} mục trùng tên và dung lượng ${fmtBytes(d.bytes)}, cần người chốt bản giữ` });
  }
  for (const o of orphaned) {
    needsHuman.push({ id: o.id, name: o.name, why: 'sổ có mà đĩa không còn, cần người xác nhận gỡ khỏi sổ' });
  }
  const tempBytes = sized.filter((s) => s.group === 'tam')
    .reduce((sum, s) => sum + s.bytes, 0);
  const quarantine = loadQuarantine(root);
  const quarantineBytes = quarantine.items
    .filter((i) => i.status === 'quarantined')
    .reduce((sum, i) => sum + (i.bytes ?? 0), 0);
  const metrics = {
    scattered: scattered.length,
    scatteredOverThreshold: scattered.length > cfg.scatteredThreshold,
    registered: reg.entries.filter((e) => e.status === 'active').length,
    expired: expired.length,
    expiredBytes: expired.reduce((s, e) => s + e.bytes, 0),
    orphaned: orphaned.length,
    duplicates: duplicates.length,
    tempBytes, tempOverBudget: tempBytes > cfg.tempBudgetBytes,
    quarantineItems: quarantine.items.filter((i) => i.status === 'quarantined').length,
    quarantineBytes,
    needsHuman: needsHuman.length,
  };
  const certain = [
    ...scattered.map((name) => ({ action: 'consolidate', name })),
    ...expired.map((e) => ({ action: 'quarantine', id: e.id, name: e.name })),
  ];
  const summary = `Quét vòng đời: ${metrics.scattered} mục CAI rải ở nhà, `
    + `${metrics.expired} mục quá hạn (${fmtBytes(metrics.expiredBytes)}), `
    + `${metrics.quarantineItems} mục đang cách ly, ${metrics.needsHuman} mục cần bạn quyết.`;
  return { ok: true, root, scannedAt: new Date(nowMs).toISOString(), config: cfg,
    scattered, expired, orphaned, duplicates, needsHuman, certain, metrics,
    summary, notice: summary };
}

// Chay vong doi: chi khi confirmed. Tu gom muc chac chan (reuse WS897),
// dua qua han vao cach ly 30 ngay. KHONG xoa that o buoc nay.
export function runFileLifecycle(homeDir, { confirmed = false, repoRoot = '', now,
  config = {}, procRoot = '/proc', selfPid = process.pid } = {}) {
  if (confirmed !== true) {
    return { ok: false, reason: 'NEED_CONFIRM', notice: 'Bạn xem kết quả quét rồi xác nhận thì CAI mới gom và cách ly.' };
  }
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  if (lifecycleDestBlocked(root)) {
    return { ok: false, reason: 'SYMLINK_BLOCKED', notice: 'Thư mục sổ/cách ly của CAI là lối tắt trỏ đi nơi khác nên CAI dừng, không di chuyển gì.' };
  }
  const cfg = lifecycleConfig(config);
  const nowMs = lifecycleNow(now);
  const backfill = backfillRegistry(root, { repoRoot, now: nowMs });
  if (!backfill.ok) return backfill;
  const before = scanFileLifecycle(root, { repoRoot, now: nowMs, config: cfg });
  if (!before.ok) return before;
  let consolidated = [];
  if (before.scattered.length) {
    const r = executeHomeConsolidation(root, { confirmed: true, repoRoot, procRoot, selfPid });
    if (!r.ok && !r.moved?.length) return r;
    consolidated = r.moved ?? [];
    // Muc vua gom vao so ngay (nguon goc tu dau cho lan sau).
    for (const m of consolidated) {
      registerCreatedPath({ path: path.join(root, m.to), kind: m.group,
        purpose: 'Gom tự động WS899', workPackage: 'WS899',
        homeDir: root, repoRoot, now: nowMs });
    }
  }
  const scan = scanFileLifecycle(root, { repoRoot, now: nowMs, config: cfg });
  const quarantined = []; const blocked = [];
  try {
    withRegistryLock(root, () => {
      const reg = loadRegistry(root);
      const quar = loadQuarantine(root);
      const quarDir = path.join(root, ORGANIZE_DIR, 'cach-ly');
      for (const e of scan.expired) {
        const entry = reg.entries.find((x) => x.id === e.id);
        if (!entry || entry.status !== 'active' || PROTECTED_VALUES.has(entry.value)) {
          blocked.push({ id: e.id, name: e.name, why: 'mục được bảo vệ hoặc không còn hoạt động' });
          continue;
        }
        const src = path.join(root, ...String(entry.path).split('/'));
        let lst = null; try { lst = fs.lstatSync(src); } catch { /* mat */ }
        if (!lst || lst.isSymbolicLink()) {
          blocked.push({ id: e.id, name: e.name, why: 'mục không còn trên đĩa hoặc là lối tắt' });
          continue;
        }
        if (symlinkComponent(root, path.join(ORGANIZE_DIR, 'cach-ly'))) {
          blocked.push({ id: e.id, name: e.name, why: 'ngăn cách ly là lối tắt, dừng để an toàn' });
          continue;
        }
        fs.mkdirSync(quarDir, { recursive: true, mode: 0o700 });
        const destName = `${entry.id}-${entry.name}`;
        const dest = path.join(quarDir, destName);
        let destExists = false;
        try { fs.lstatSync(dest); destExists = true; } catch { /* trong */ }
        if (destExists) {
          blocked.push({ id: e.id, name: e.name, why: 'ngăn cách ly đã có mục cùng mã, không ghi đè' });
          continue;
        }
        // Go loi tat cho cu neu tro thang vao muc sap cach ly.
        let removedSymlink = null;
        const homeLink = path.join(root, entry.name);
        try {
          const ll = fs.lstatSync(homeLink);
          if (ll.isSymbolicLink() && fs.readlinkSync(homeLink) === src) {
            fs.unlinkSync(homeLink); removedSymlink = entry.name;
          }
        } catch { /* khong co loi tat */ }
        fs.renameSync(src, dest);
        const item = {
          id: entry.id, name: entry.name, group: entry.group, value: entry.value,
          originalPath: entry.path,
          quarantinePath: `${ORGANIZE_DIR}/cach-ly/${destName}`,
          removedSymlink, bytes: e.bytes,
          quarantinedAt: new Date(nowMs).toISOString(),
          purgeAfter: new Date(nowMs + cfg.quarantineDays * DAY_MS).toISOString(),
          reason: `quá hạn giữ ${entry.retentionDays} ngày (hết hạn ${entry.expiresAt})`,
          status: 'quarantined',
        };
        quar.items.push(item);
        entry.status = 'quarantined';
        quarantined.push(item);
      }
      writeJsonAtomic(quarantineFile(root), quar);
      saveRegistry(root, reg);
    });
  } catch (e) {
    return { ok: false, reason: 'LIFECYCLE_FAILED', consolidated, quarantined,
      notice: `CAI gặp lỗi giữa chừng nên đã dừng (${String(e.message || e).slice(0, 60)}). Mục đã cách ly vẫn khôi phục được.` };
  }
  appendHomeJournal(root, { action: 'run-lifecycle',
    consolidated: consolidated.length, quarantined: quarantined.length });
  const after = scanFileLifecycle(root, { repoRoot, now: nowMs, config: cfg });
  const summary = `Đã gom ${consolidated.length} mục, cách ly ${quarantined.length} mục quá hạn `
    + `(${fmtBytes(quarantined.reduce((s, i) => s + (i.bytes ?? 0), 0))}, giữ ${cfg.quarantineDays} ngày mới xét xóa), `
    + `${after.metrics?.needsHuman ?? 0} mục cần bạn quyết. Chưa xóa thật mục nào.`;
  return { ok: true, consolidated, quarantined, blocked,
    needsHuman: after.needsHuman, metrics: after.metrics, summary, notice: summary };
}

// Khoi phuc tu cach ly ve dung cho cu, khong ghi de.
export function restoreQuarantined(homeDir, ids, { repoRoot = '' } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  if (!wanted.size) {
    return { ok: false, reason: 'IDS_REQUIRED', notice: 'Bạn cho CAI mã mục cách ly cần khôi phục giúp CAI.' };
  }
  const restored = []; const blocked = [];
  try {
    withRegistryLock(root, () => {
      const reg = loadRegistry(root);
      const quar = loadQuarantine(root);
      for (const item of quar.items) {
        if (!wanted.has(item.id) || item.status !== 'quarantined') continue;
        const srcRel = safeRecordRel(root, item.quarantinePath, `${ORGANIZE_DIR}/cach-ly/`);
        const destRel = safeRecordRel(root, item.originalPath);
        if (!srcRel || !destRel) {
          blocked.push({ id: item.id, name: item.name, why: 'đường dẫn trong sổ không hợp lệ hoặc qua lối tắt, dừng để an toàn' });
          continue;
        }
        const src = path.join(root, ...srcRel.split('/'));
        const dest = path.join(root, ...destRel.split('/'));
        let destExists = false;
        try { fs.lstatSync(dest); destExists = true; } catch { /* trong */ }
        let srcExists = false;
        try { fs.lstatSync(src); srcExists = true; } catch { /* mat */ }
        if (!srcExists || destExists) {
          blocked.push({ id: item.id, name: item.name,
            why: !srcExists ? 'mục cách ly không còn trên đĩa' : 'chỗ cũ đã có mục khác, không ghi đè' });
          continue;
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (symlinkComponent(root, path.posix.dirname(destRel))
          || fs.lstatSync(src).isSymbolicLink()) {
          blocked.push({ id: item.id, name: item.name, why: 'đường khôi phục qua lối tắt, dừng để an toàn' });
          continue;
        }
        fs.renameSync(src, dest);
        if (item.removedSymlink) {
          try { fs.symlinkSync(dest, path.join(root, item.removedSymlink)); } catch { /* loi tat phu */ }
        }
        item.status = 'restored';
        item.restoredAt = new Date().toISOString();
        const entry = reg.entries.find((e) => e.id === item.id);
        if (entry) entry.status = 'active';
        restored.push({ id: item.id, name: item.name, to: item.originalPath });
      }
      writeJsonAtomic(quarantineFile(root), quar);
      saveRegistry(root, reg);
    });
  } catch (e) {
    return { ok: false, reason: 'RESTORE_FAILED', restored, blocked,
      notice: `CAI chưa khôi phục trọn (${String(e.message || e).slice(0, 60)}).` };
  }
  appendHomeJournal(root, { action: 'restore-quarantine', restored: restored.length });
  return { ok: blocked.length === 0, restored, blocked,
    notice: `Đã khôi phục ${restored.length} mục về chỗ cũ${blocked.length ? `, ${blocked.length} mục bị chặn để an toàn` : ''}.` };
}

function cheapHash(full, lst) {
  if (lst.isFile()) {
    // File nho bam noi dung; file lon bam kich thuoc+ngay de re.
    if (lst.size <= 8 * 1024 * 1024) return sha256Buf(fs.readFileSync(full));
    return sha256Buf(Buffer.from(`${lst.size}:${lst.mtimeMs}`));
  }
  const parts = [];
  const walk = (p, rel) => {
    if (parts.length >= 100000) return;
    let names = []; try { names = fs.readdirSync(p).sort(); } catch { return; }
    for (const n of names) {
      const c = path.join(p, n); const r = rel ? `${rel}/${n}` : n;
      let cl = null; try { cl = fs.lstatSync(c); } catch { continue; }
      if (cl.isSymbolicLink()) { parts.push(`${r}:link`); continue; }
      if (cl.isDirectory()) walk(c, r);
      else parts.push(`${r}:${cl.size}`);
    }
  };
  walk(full, '');
  return sha256Buf(Buffer.from(parts.join('\n')));
}

// Xoa that: CHI muc cach ly da du han + nam trong danh sach duyet.
// Rieng tu/duy nhat/bang chung khong bao gio purge qua duong nay.
export function executeQuarantinePurge(homeDir, { approvedIds = [], repoRoot = '', now } = {}) {
  const g = guardRoot(homeDir, repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  const approved = new Set((Array.isArray(approvedIds) ? approvedIds : []).map(String));
  if (!approved.size) {
    return { ok: false, reason: 'APPROVAL_REQUIRED',
      notice: 'Xóa thật cần danh sách mục bạn đã duyệt. CAI chưa xóa gì.' };
  }
  const nowMs = lifecycleNow(now);
  const purged = []; const blocked = [];
  try {
    withRegistryLock(root, () => {
      const reg = loadRegistry(root);
      const quar = loadQuarantine(root);
      for (const id of approved) {
        const item = quar.items.find((i) => i.id === id && i.status === 'quarantined');
        if (!item) {
          blocked.push({ id, why: 'không thấy mục cách ly này' });
          continue;
        }
        if (PROTECTED_VALUES.has(item.value)) {
          blocked.push({ id, name: item.name, why: 'mục được bảo vệ (bằng chứng/duy nhất/riêng tư), không xóa qua đường tự động' });
          continue;
        }
        if (new Date(item.purgeAfter).getTime() > nowMs) {
          blocked.push({ id, name: item.name,
            why: `chưa đủ thời gian cách ly, xét xóa sau ${String(item.purgeAfter).slice(0, 10)}` });
          continue;
        }
        const full = path.join(root, ...String(item.quarantinePath).split('/'));
        const relCheck = relInsideHome(root, full);
        if (!relCheck || !relCheck.rel.startsWith(`${ORGANIZE_DIR}/cach-ly/`)
          || !safeRecordRel(root, item.quarantinePath, `${ORGANIZE_DIR}/cach-ly/`)) {
          blocked.push({ id, name: item.name, why: 'đường dẫn cách ly không hợp lệ, dừng để an toàn' });
          continue;
        }
        let lst = null; try { lst = fs.lstatSync(full); } catch { /* mat */ }
        if (!lst || lst.isSymbolicLink()) {
          blocked.push({ id, name: item.name, why: 'mục cách ly không còn trên đĩa hoặc là lối tắt' });
          continue;
        }
        const hash = cheapHash(full, lst);
        fs.rmSync(full, { recursive: true, force: false });
        item.status = 'purged';
        item.purgedAt = new Date(nowMs).toISOString();
        const record = { id: item.id, name: item.name, group: item.group,
          originalPath: item.originalPath, bytes: item.bytes ?? 0, sha256: hash,
          reason: item.reason, quarantinedAt: item.quarantinedAt,
          purgedAt: item.purgedAt };
        reg.purged.push(record);
        const entry = reg.entries.find((e) => e.id === item.id);
        if (entry) entry.status = 'purged';
        purged.push(record);
      }
      writeJsonAtomic(quarantineFile(root), quar);
      saveRegistry(root, reg);
    });
  } catch (e) {
    return { ok: false, reason: 'PURGE_FAILED', purged, blocked,
      notice: `CAI gặp lỗi khi xóa nên đã dừng (${String(e.message || e).slice(0, 60)}). Mục đã xóa đều có ghi sổ.` };
  }
  appendHomeJournal(root, { action: 'purge-quarantine', purged: purged.length, blocked: blocked.length });
  const freed = purged.reduce((s, p) => s + (p.bytes ?? 0), 0);
  return { ok: true, purged, blocked, freedBytes: freed,
    notice: `Đã xóa thật ${purged.length} mục đã duyệt, giải phóng ${fmtBytes(freed)}, đã ghi sổ đầy đủ.${blocked.length ? ` ${blocked.length} mục bị chặn để an toàn.` : ''}` };
}


// ---------- WS901: vong doi file TRONG repo (linux-setup -> cai-system) ----------
// Ethan chot 2026-12-26. WS899 guard chan quet trong repo nen anh VM/trial
// nam ngoai han giu (.cai-vm 39GB, .local-trial 3.4GB do that). Duong rieng
// nay chi cham muc ignored/sinh ra: tracked source KHONG BAO GIO thanh ung
// vien, reports/docs bang chung giu lau, untracked chi liet ke can quyet.
// Execute dua vao cach ly truoc (khoi phuc duoc), chi cache tai tao duoc
// moi xoa thang khi duyet ro. Khong xoa that gi ngoai duong do.
export const REPO_LIFECYCLE_DIR = '.cai-repo-lifecycle';
const REPO_UNTRACKED_DECIDE = new Set([
  'cai-home-inventory.sh', 'cai-home-organize.sh', 'home-inventory-2026-12-25.txt',
  'ws897-task.json', 'config', 'task.json', 'docs/MUSE_DESK_by_CAI.md',
  'scripts/setup_muse_desk.sh', 'docs/WS898-HOME-INDEX.md',
]);
const REPO_GENERATED_KNOWN = [
  'm0.5/project-control/supervisor-state', 'm0.5/project-control/archives',
  'm0.5/project-control/reports', 'm0.5/reports',
  '.cai-backlog-evidence', '.playwright-mcp', '.cai-agy', '.cai-agy-bridge',
];
const REPO_REGENERABLE = new Set(['.venv', 'node_modules', '__pycache__', '.cache', '.npm']);

function guardRepoRoot(repoRoot) {
  if (!repoRoot || !path.isAbsolute(String(repoRoot))) {
    return { ok: false, reason: 'DIR_INVALID', notice: 'Bạn cho CAI đường dẫn thư mục dự án cụ thể giúp CAI.' };
  }
  const root = path.resolve(String(repoRoot));
  const forbidden = ['/', '/etc', '/usr', '/bin', '/sbin', '/var', '/sys', '/proc', '/dev', '/boot', '/root'];
  if (forbidden.includes(root)) {
    return { ok: false, reason: 'DIR_SYSTEM', notice: 'Đây là thư mục hệ thống nên CAI không quét vòng đời ở đây.' };
  }
  try { if (fs.lstatSync(root).isSymbolicLink()) {
    return { ok: false, reason: 'DIR_SYMLINK', notice: 'Thư mục bạn chọn là lối tắt trỏ đi nơi khác nên CAI không sắp xếp ở đây. Bạn chọn thư mục thật của riêng bạn giúp CAI.' };
  } } catch { /* realpath ben duoi bao loi */ }
  let real = root;
  try { real = fs.realpathSync(root); } catch {
    return { ok: false, reason: 'DIR_NOT_FOUND', notice: 'CAI chưa thấy thư mục dự án này.' };
  }
  let st = null;
  try { st = fs.statSync(real); } catch { /* duoi */ }
  if (!st || !st.isDirectory()) {
    return { ok: false, reason: 'DIR_NOT_FOUND', notice: 'CAI chưa thấy thư mục dự án này.' };
  }
  if (!fs.existsSync(path.join(real, '.git'))) {
    return { ok: false, reason: 'NOT_A_REPO', notice: 'Thư mục này không phải kho dự án Git nên CAI không quét vòng đời trong repo ở đây.' };
  }
  return { ok: true, root: real };
}
function gitList(root, args) {
  try {
    const out = execFileSync('git', ['-C', root, ...args],
      { encoding: 'utf8', timeout: 30000, maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
    return out.split('\0').filter(Boolean);
  } catch { return []; }
}
// Tien trinh khac dang dung cwd hoac cmdline chua duong dan muc -> dang ban
// (anh VM dang chay). Loai tru chinh tien trinh goi + chuoi cha nhu WS898.
function busyRepoPaths(procRoot = '/proc', selfPid = process.pid) {
  const own = new Set();
  let cur = Number(selfPid);
  for (let i = 0; i < 64 && cur > 1 && !own.has(cur); i += 1) {
    own.add(cur);
    try {
      const stat = fs.readFileSync(path.join(procRoot, String(cur), 'stat'), 'utf8');
      cur = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
    } catch { break; }
  }
  own.add(Number(selfPid));
  const hits = [];
  let pids = [];
  try { pids = fs.readdirSync(procRoot); } catch { return hits; }
  for (const pid of pids) {
    if (!/^[0-9]+$/.test(pid) || own.has(Number(pid))) continue;
    try { hits.push(fs.readlinkSync(path.join(procRoot, pid, 'cwd'))); } catch { /* thoat/khong quyen */ }
    try {
      const cmd = fs.readFileSync(path.join(procRoot, pid, 'cmdline'), 'utf8');
      for (const part of cmd.split('\0')) if (part.startsWith('/')) hits.push(part);
    } catch { /* thoat/khong quyen */ }
  }
  return hits;
}
const repoItemId = (rel) => `repo-${sha256Buf(Buffer.from(rel)).slice(0, 12)}`;

function repoClassify(rel, name, { tracked, untrackedDecide, busy, ageDays }) {
  if (rel === '.git' || rel === REPO_LIFECYCLE_DIR) {
    return { kind: 'he-thong-repo', recommendation: 'giu-lau', candidate: false,
      why: 'phần lõi của kho dự án/sổ vòng đời, không đụng' };
  }
  if (untrackedDecide) {
    return { kind: 'untracked-can-quyet', recommendation: 'can-quyet', candidate: false,
      why: 'file chưa vào Git cần chủ máy quyết commit hay bỏ, CAI chỉ liệt kê' };
  }
  if (rel === 'reports' || rel === 'docs' || rel.startsWith('reports/') || rel.startsWith('docs/')) {
    return { kind: 'bang-chung', recommendation: 'giu-lau', candidate: false,
      why: 'bằng chứng/tài liệu xây dựng CAI, giữ lâu để tra cứu' };
  }
  if (rel.startsWith('.cai-vm/')) {
    if (busy) return { kind: 'anh-vm', recommendation: 'can-nguoi', candidate: false,
      why: 'ảnh máy ảo đang có tiến trình dùng, không cách ly khi đang chạy' };
    if (ageDays > 30) return { kind: 'anh-vm', recommendation: 'cach-ly', candidate: true,
      why: 'ảnh máy ảo của đợt kiểm thử cũ hơn 30 ngày, cách ly rồi duyệt xóa một lượt' };
    return { kind: 'anh-vm', recommendation: 'can-quyet', candidate: false,
      why: 'ảnh máy ảo còn mới, đợt kiểm thử có thể chưa đóng, cần người xác nhận' };
  }
  if (rel === '.cai-vm') {
    return { kind: 'anh-vm', recommendation: 'can-quyet', candidate: false,
      why: 'ngăn ảnh máy ảo, xét từng ảnh con bên trong' };
  }
  if (REPO_REGENERABLE.has(name)) {
    return { kind: 'cache-tai-tao', recommendation: 'xet-xoa', candidate: true, regenerable: true,
      why: 'môi trường/cache tái tạo được từ mã nguồn, xét xóa khi duyệt rõ' };
  }
  if (rel === '.local-trial' || rel.startsWith('.local-trial/')) {
    return { kind: 'thu-nghiem-local', recommendation: 'can-quyet', candidate: false,
      why: 'thử nghiệm local (model/công cụ tải về), cần người quyết còn dùng không' };
  }
  if (/benchmark/i.test(name)) {
    if (ageDays > 30) return { kind: 'benchmark-cu', recommendation: 'cach-ly', candidate: true,
      why: 'kết quả benchmark cũ hơn 30 ngày, cách ly rồi duyệt xóa' };
    return { kind: 'benchmark-cu', recommendation: 'can-quyet', candidate: false,
      why: 'benchmark còn mới, cần người xác nhận đợt đã đóng' };
  }
  if (REPO_GENERATED_KNOWN.includes(rel)) {
    return { kind: 'sinh-ra', recommendation: 'can-quyet', candidate: false,
      why: 'trạng thái/báo cáo sinh ra khi chạy, xét theo retention riêng trước khi dọn' };
  }
  if (tracked) {
    return { kind: 'ma-nguon', recommendation: 'giu-lau', candidate: false,
      why: 'mã nguồn Git quản lý, không bao giờ vào danh sách dọn' };
  }
  return { kind: 'ignored-khac', recommendation: 'can-quyet', candidate: false,
    why: 'mục sinh ra chưa rõ giá trị, cần người quyết' };
}

// Quet chi doc trong repo: phan loai cap 1 + anh VM con + muc sinh ra da
// biet. Khong doc noi dung file (chi ten/dung luong/ngay/Git metadata).
export function repoLifecycleScan(repoRoot, { now, procRoot = '/proc', selfPid = process.pid } = {}) {
  const g = guardRepoRoot(repoRoot);
  if (!g.ok) return { ...g, items: [], metrics: null };
  const root = g.root;
  const nowMs = lifecycleNow(now);
  const trackedList = gitList(root, ['ls-files', '-z']);
  const untrackedList = gitList(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  const ignoredList = gitList(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z']);
  const trackedSet = new Set(trackedList);
  const isTracked = (rel) => trackedSet.has(rel)
    || trackedList.some((t) => t.startsWith(`${rel}/`));
  const busyHits = busyRepoPaths(procRoot, selfPid);
  const rels = new Set();
  let top = [];
  try { top = fs.readdirSync(root); } catch { top = []; }
  for (const n of top) rels.add(n);
  for (const parent of ['.cai-vm', '.local-trial']) {
    try {
      for (const n of fs.readdirSync(path.join(root, parent))) rels.add(`${parent}/${n}`);
    } catch { /* khong co */ }
  }
  for (const rel of REPO_GENERATED_KNOWN) {
    if (fs.existsSync(path.join(root, ...rel.split('/')))) rels.add(rel);
  }
  for (const rel of REPO_UNTRACKED_DECIDE) {
    if (fs.existsSync(path.join(root, ...rel.split('/')))) rels.add(rel);
  }
  const items = [];
  for (const rel of [...rels].sort()) {
    const full = path.join(root, ...rel.split('/'));
    let lst = null;
    try { lst = fs.lstatSync(full); } catch { continue; }
    const name = rel.split('/').pop();
    const size = lst.isSymbolicLink() ? { bytes: 0, truncated: false } : entrySize(full);
    const ageDays = Math.max(0, Math.floor((nowMs - lst.mtimeMs) / DAY_MS));
    const busy = busyHits.some((h) => h === full || h.startsWith(full + path.sep));
    const cls = repoClassify(rel, name, {
      tracked: isTracked(rel), untrackedDecide: REPO_UNTRACKED_DECIDE.has(rel), busy, ageDays,
    });
    // Luoi cung cuoi: tracked khong bao gio la ung vien, ke ca phan loai sai.
    const candidate = cls.candidate === true && !isTracked(rel) && !busy
      && rel !== '.git' && !rel.startsWith(`${REPO_LIFECYCLE_DIR}/`);
    const batch = (rel.match(/ws(\d+)/i) ?? [])[0] ?? null;
    items.push({
      id: repoItemId(rel), path: rel, name, kind: cls.kind,
      recommendation: cls.recommendation, candidate,
      regenerable: cls.regenerable === true, why: cls.why,
      bytes: size.bytes, size: fmtBytes(size.bytes), sizeTruncated: size.truncated,
      modifiedAt: new Date(lst.mtimeMs).toISOString(), ageDays,
      tracked: isTracked(rel), busy, batch,
      symlink: lst.isSymbolicLink(),
    });
  }
  const cand = items.filter((i) => i.candidate);
  const metrics = {
    trackedFiles: trackedList.length,
    untrackedFiles: untrackedList.length,
    ignoredFiles: ignoredList.length,
    items: items.length,
    candidateItems: cand.length,
    candidateBytes: cand.reduce((s, i) => s + i.bytes, 0),
    vmBytes: items.filter((i) => i.path.startsWith('.cai-vm/')).reduce((s, i) => s + i.bytes, 0),
    regenerableBytes: cand.filter((i) => i.regenerable).reduce((s, i) => s + i.bytes, 0),
    needsHuman: items.filter((i) => ['can-quyet', 'can-nguoi'].includes(i.recommendation)).length,
    busyItems: items.filter((i) => i.busy).length,
  };
  const summary = `Quét trong dự án: ${metrics.trackedFiles} file mã nguồn giữ nguyên, `
    + `${cand.length} mục ứng viên cách ly/xét xóa (${fmtBytes(metrics.candidateBytes)}), `
    + `ảnh máy ảo ${fmtBytes(metrics.vmBytes)}, ${metrics.needsHuman} mục cần bạn quyết. Chưa di chuyển hay xóa gì.`;
  return { ok: true, repoRoot: root, scannedAt: new Date(nowMs).toISOString(),
    items, metrics, summary, notice: summary };
}

// Ke hoach duyet mot luot: chi ung vien cach-ly/xet-xoa, tong dung luong.
export function buildRepoCleanupPlan(repoRoot, opts = {}) {
  const scan = repoLifecycleScan(repoRoot, opts);
  if (!scan.ok) return { ...scan, candidates: [] };
  const candidates = scan.items.filter((i) => i.candidate);
  const byKind = {};
  for (const c of candidates) {
    byKind[c.kind] = byKind[c.kind] ?? { items: 0, bytes: 0 };
    byKind[c.kind].items += 1; byKind[c.kind].bytes += c.bytes;
  }
  const planId = `repo-plan-${sha256Buf(Buffer.from(
    candidates.map((c) => `${c.id}:${c.bytes}`).join('\n'))).slice(0, 12)}`;
  const totalBytes = candidates.reduce((s, c) => s + c.bytes, 0);
  const summary = `Kế hoạch dọn trong dự án: ${candidates.length} mục, dự kiến giải phóng `
    + `${fmtBytes(totalBytes)} sau cách ly và duyệt xóa. Mã nguồn và bằng chứng không nằm trong kế hoạch.`;
  return { ok: true, planId, candidates, byKind, totalBytes,
    needsHuman: scan.items.filter((i) => ['can-quyet', 'can-nguoi'].includes(i.recommendation)),
    metrics: scan.metrics, summary, notice: summary };
}

function repoStateFile(root) { return path.join(root, REPO_LIFECYCLE_DIR, 'quarantine.json'); }
function loadRepoQuarantine(root) {
  try {
    const data = JSON.parse(fs.readFileSync(repoStateFile(root), 'utf8'));
    if (data && Array.isArray(data.items)) return data;
  } catch { /* chua co */ }
  return { schema: 'cai-repo-lifecycle-quarantine-v1', items: [], purged: [] };
}

// Execute: chi id da duyet + xac nhan. Mac dinh cach ly (khoi phuc duoc);
// chi cache tai tao duoc moi xoa thang khi allowRegenerableDelete=true.
export function executeRepoCleanup(repoRoot, { approvedIds = [], confirmed = false,
  allowRegenerableDelete = false, now, procRoot = '/proc', selfPid = process.pid } = {}) {
  if (confirmed !== true) {
    return { ok: false, reason: 'NEED_CONFIRM',
      notice: 'Bạn xem kế hoạch dọn rồi xác nhận thì CAI mới cách ly.' };
  }
  const approved = new Set((Array.isArray(approvedIds) ? approvedIds : []).map(String));
  if (!approved.size) {
    return { ok: false, reason: 'APPROVAL_REQUIRED',
      notice: 'Dọn trong dự án cần danh sách mục bạn đã duyệt. CAI chưa làm gì.' };
  }
  const scan = repoLifecycleScan(repoRoot, { now, procRoot, selfPid });
  if (!scan.ok) return scan;
  const root = scan.repoRoot;
  const nowMs = lifecycleNow(now);
  const byId = new Map(scan.items.map((i) => [i.id, i]));
  const quarantined = []; const deleted = []; const blocked = [];
  const state = loadRepoQuarantine(root);
  const quarDir = path.join(root, REPO_LIFECYCLE_DIR, 'cach-ly');
  if (symlinkComponent(root, REPO_LIFECYCLE_DIR)
    || symlinkComponent(root, path.join(REPO_LIFECYCLE_DIR, 'cach-ly'))) {
    return { ok: false, reason: 'SYMLINK_BLOCKED',
      notice: 'Ngăn cách ly trong dự án là lối tắt trỏ đi nơi khác nên CAI dừng, không di chuyển gì.' };
  }
  for (const id of approved) {
    const item = byId.get(id);
    if (!item) { blocked.push({ id, why: 'không thấy mục này trong lần quét mới nhất' }); continue; }
    if (item.tracked) { blocked.push({ id, path: item.path, why: 'mã nguồn Git quản lý, không bao giờ dọn' }); continue; }
    if (item.busy) { blocked.push({ id, path: item.path, why: 'đang có tiến trình dùng, không cách ly khi đang chạy' }); continue; }
    if (!item.candidate) { blocked.push({ id, path: item.path, why: `khuyến nghị hiện tại là ${item.recommendation}, không nằm trong kế hoạch dọn` }); continue; }
    const src = path.join(root, ...item.path.split('/'));
    let lst = null;
    try { lst = fs.lstatSync(src); } catch { /* mat */ }
    if (!lst || lst.isSymbolicLink()) {
      blocked.push({ id, path: item.path, why: 'mục không còn trên đĩa hoặc là lối tắt' }); continue;
    }
    if (item.regenerable && allowRegenerableDelete === true) {
      const hash = cheapHash(src, lst);
      fs.rmSync(src, { recursive: true, force: false });
      const record = { id, path: item.path, kind: item.kind, bytes: item.bytes,
        sha256: hash, reason: item.why, deletedAt: new Date(nowMs).toISOString() };
      state.purged.push(record); deleted.push(record);
      continue;
    }
    fs.mkdirSync(quarDir, { recursive: true, mode: 0o700 });
    const destName = `${id}-${item.name}`;
    const dest = path.join(quarDir, destName);
    let destExists = false;
    try { fs.lstatSync(dest); destExists = true; } catch { /* trong */ }
    if (destExists) { blocked.push({ id, path: item.path, why: 'ngăn cách ly đã có mục cùng mã, không ghi đè' }); continue; }
    fs.renameSync(src, dest);
    const record = { id, path: item.path, kind: item.kind, bytes: item.bytes,
      quarantinePath: `${REPO_LIFECYCLE_DIR}/cach-ly/${destName}`,
      reason: item.why, quarantinedAt: new Date(nowMs).toISOString(),
      purgeAfter: new Date(nowMs + LIFECYCLE_DEFAULTS.quarantineDays * DAY_MS).toISOString(),
      status: 'quarantined' };
    state.items.push(record); quarantined.push(record);
  }
  fs.mkdirSync(path.join(root, REPO_LIFECYCLE_DIR), { recursive: true, mode: 0o700 });
  writeJsonAtomic(repoStateFile(root), state);
  const freed = deleted.reduce((s, d) => s + d.bytes, 0);
  const summary = `Đã cách ly ${quarantined.length} mục trong dự án (khôi phục được, `
    + `${LIFECYCLE_DEFAULTS.quarantineDays} ngày mới xét xóa), xóa thẳng ${deleted.length} mục cache tái tạo đã duyệt `
    + `(${fmtBytes(freed)})${blocked.length ? `, ${blocked.length} mục bị chặn để an toàn` : ''}.`;
  return { ok: true, quarantined, deleted, blocked, freedBytes: freed, summary, notice: summary };
}

// Khoi phuc tu cach ly trong repo ve dung cho cu, khong ghi de.
export function restoreRepoQuarantined(repoRoot, ids) {
  const g = guardRepoRoot(repoRoot);
  if (!g.ok) return g;
  const root = g.root;
  const wanted = new Set((Array.isArray(ids) ? ids : [ids]).map(String));
  if (!wanted.size) {
    return { ok: false, reason: 'IDS_REQUIRED', notice: 'Bạn cho CAI mã mục cách ly cần khôi phục giúp CAI.' };
  }
  const state = loadRepoQuarantine(root);
  const restored = []; const blocked = [];
  for (const item of state.items) {
    if (!wanted.has(item.id) || item.status !== 'quarantined') continue;
    const srcRel = safeRecordRel(root, item.quarantinePath, `${REPO_LIFECYCLE_DIR}/cach-ly/`);
    const destRel = safeRecordRel(root, item.path);
    if (!srcRel || !destRel) {
      blocked.push({ id: item.id, path: item.path, why: 'đường dẫn trong sổ không hợp lệ hoặc qua lối tắt, dừng để an toàn' });
      continue;
    }
    const src = path.join(root, ...srcRel.split('/'));
    const dest = path.join(root, ...destRel.split('/'));
    let srcExists = false; let destExists = false;
    try { fs.lstatSync(src); srcExists = true; } catch { /* mat */ }
    try { fs.lstatSync(dest); destExists = true; } catch { /* trong */ }
    if (!srcExists || destExists) {
      blocked.push({ id: item.id, path: item.path,
        why: !srcExists ? 'mục cách ly không còn trên đĩa' : 'chỗ cũ đã có mục khác, không ghi đè' });
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (symlinkComponent(root, path.posix.dirname(destRel))
      || fs.lstatSync(src).isSymbolicLink()) {
      blocked.push({ id: item.id, path: item.path, why: 'đường khôi phục qua lối tắt, dừng để an toàn' });
      continue;
    }
    fs.renameSync(src, dest);
    item.status = 'restored';
    item.restoredAt = new Date().toISOString();
    restored.push({ id: item.id, path: item.path });
  }
  writeJsonAtomic(repoStateFile(root), state);
  return { ok: blocked.length === 0, restored, blocked,
    notice: `Đã khôi phục ${restored.length} mục về chỗ cũ trong dự án${blocked.length ? `, ${blocked.length} mục bị chặn để an toàn` : ''}.` };
}

// ---------- Nghien cuu web nguon that ----------
export function isPrivateIp(ip) {
  // WS855 (do that): truoc thieu 100.64/10 (CGNAT/Tailscale), IPv6
  // mapped dang hex (::ffff:7f00:1, ::ffff:ac10:1) va NAT64
  // 64:ff9b::/96 nhung IPv4 noi bo -> SSRF toi mang nha/tailnet.
  const s = String(ip ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(s)) {
    const [a, b, c] = s.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224
      || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 31 && c === 196)
      || (a === 192 && b === 175 && c === 48)
      // WS999 red-team: dai dac biet IANA con thieu (AMT/AS112 anycast).
      || (a === 192 && b === 52 && c === 193) || (a === 192 && b === 12 && c === 109); // WS967d dai dac biet 6to4-relay/AMT/AS112
  }
  if (net.isIPv6(s)) {
    // Mo rong thanh 8 nhom 16-bit (ke ca duoi IPv4) roi xet theo tien to.
    let t = s;
    const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(t);
    if (v4) {
      const hi = ((+v4[1] << 8) | +v4[2]).toString(16);
      const lo = ((+v4[3] << 8) | +v4[4]).toString(16);
      t = t.slice(0, v4.index) + hi + ':' + lo;
    }
    const [left, right] = t.split('::');
    const lg = left ? left.split(':').filter(Boolean) : [];
    const rg = right ? right.split(':').filter(Boolean) : [];
    const groups = t.includes('::')
      ? [...lg, ...Array(Math.max(0, 8 - lg.length - rg.length)).fill('0'), ...rg]
      : lg;
    if (groups.length !== 8) return true;
    const g = groups.map((x) => parseInt(x, 16));
    if (g.some((x) => !Number.isFinite(x))) return true;
    const embeddedV4 = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join('.');
    if (g.every((x) => x === 0)) return true; // ::
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((g[0] & 0xffc0) === 0xfec0) return true; // WS967d fec0::/10 site-local (cu)
    if (g[0] === 0x2001 && g[1] === 0x0000) return true; // WS967d Teredo 2001::/32 nhung IPv4
    if (g[0] === 0x2001 && g[1] === 0x0002) return true; // 2001:2::/48 benchmarking
    if (g[0] === 0x2001 && (g[1] & 0xfff0) === 0x0020) return true; // 2001:20::/28 ORCHIDv2
    if (g[0] === 0x5f00) return true; // 5f00::/16 SRv6 SID
    if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
    if ((g[0] & 0xff00) === 0xff00) return true; // multicast
    if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // documentation
    if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
    // WS999 red-team: AMT 2001:3::/32, AS112 2001:4:112::/48,
    // port-control 2001:1::/48, tai lieu 3fff::/20.
    if (g[0] === 0x2001 && g[1] === 0x0003) return true;
    if (g[0] === 0x2001 && g[1] === 0x0004 && g[2] === 0x0112) return true;
    if (g[0] === 0x2001 && g[1] === 0x0001) return true;
    if ((g[0] & 0xfff0) === 0x3ff0) return true; // 100::/64 discard
    // IPv4-mapped ::ffff:a.b.c.d (ke dang hex) + NAT64 64:ff9b::/96,
    // 64:ff9b:1::/48 va 6to4 2002::/16 nhung IPv4: xet IPv4 nhung.
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return isPrivateIp(embeddedV4);
    if (g[0] === 0x0064 && g[1] === 0xff9b) return isPrivateIp(embeddedV4);
    if (g[0] === 0x2002) return isPrivateIp([g[1] >> 8, g[1] & 255, g[2] >> 8, g[2] & 255].join('.'));
    return false;
  }
  return true; // khong phai IP hop le thi coi nhu khong an toan
}

export function validateResearchUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? '')); } catch {
    return { ok: false, reason: 'URL_INVALID', notice: 'Đường dẫn nguồn chưa đúng dạng. Bạn dán đường dẫn bắt đầu bằng https:// giúp CAI.' };
  }
  if (u.protocol !== 'https:') {
    return { ok: false, reason: 'URL_NOT_HTTPS', notice: 'CAI chỉ đọc nguồn https công khai để an toàn. Bạn đổi sang đường dẫn https:// giúp CAI.' };
  }
  if (u.username || u.password) {
    return { ok: false, reason: 'URL_CREDENTIALS', notice: 'Đường dẫn có chứa mật khẩu nên CAI chặn, không tải.' };
  }
  // WS855: secret/canary trong query/fragment truoc day bi echo nguyen
  // van o failures/citations. Chan truoc, khong echo duong dan.
  if (hasSecret(String(raw ?? ''))) {
    return { ok: false, reason: 'SECRET_BLOCKED', notice: 'Đường dẫn nguồn có dấu vết mật khẩu/chìa khóa nên CAI chặn, không tải và không lưu đường dẫn đó. Bạn bỏ phần chìa khóa rồi dán lại giúp CAI.' };
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: 'SSRF_BLOCKED', notice: 'Đây là địa chỉ nội bộ trong máy/mạng nhà nên CAI chặn, chỉ đọc nguồn công khai trên mạng.' };
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    return { ok: false, reason: 'SSRF_BLOCKED', notice: 'Đây là địa chỉ nội bộ nên CAI chặn, chỉ đọc nguồn công khai trên mạng.' };
  }
  return { ok: true, url: u.toString(), host };
}

// Tai that bang https, DNS duoc kiem tra truoc khi noi (lookup rieng:
// dia chi phan giai ra noi bo thi chan), chuyen huong kiem tra lai tung
// buoc, gioi han kich thuoc/thoi gian. Khong paid fallback.
function fetchHttps(urlStr, { timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lookup = (hostname, options, callback) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
        if (err) return callback(err);
        if (!addresses.length || addresses.some((a) => isPrivateIp(a.address))) {
          const e = new Error('SSRF_DNS_PRIVATE'); e.code = 'SSRF_DNS_PRIVATE';
          return callback(e);
        }
        if (options && options.all) return callback(null, addresses);
        return callback(null, addresses[0].address, addresses[0].family);
      });
    };
    // WS854: han tong the, khong chi timeout khong hoat dong: trang nho
    // giot cham mai khong treo viec nghien cuu vo han.
    const deadline = setTimeout(() => { req.destroy(); reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })); }, timeoutMs * 2);
    const req = https.request(u, {
      method: 'GET', lookup, timeout: timeoutMs,
      headers: { 'user-agent': 'CAI-research/1.0 (local, public sources only)', accept: 'text/html,text/plain,*/*;q=0.5' },
    }, (res) => {
      const chunks = []; let total = 0;
      res.on('data', (c) => {
        total += c.length;
        if (total > maxBytes) { req.destroy(); reject(Object.assign(new Error('TOO_LARGE'), { code: 'TOO_LARGE' })); return; }
        chunks.push(c);
      });
      res.on('error', (e) => { clearTimeout(deadline); reject(e); });
      res.on('end', () => { clearTimeout(deadline); resolve({
        status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }); });
    });
    req.on('timeout', () => { clearTimeout(deadline); req.destroy(); reject(Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' })); });
    req.on('error', (e) => { clearTimeout(deadline); reject(e); });
    req.end();
  });
}

async function fetchSource(urlStr, { fetchImpl, timeoutMs, maxBytes, maxRedirects }) {
  let current = urlStr;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const v = validateResearchUrl(current);
    if (!v.ok) return v;
    const r = fetchImpl
      ? await fetchImpl(v.url, { timeoutMs, maxBytes })
      : await fetchHttps(v.url, { timeoutMs, maxBytes });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const loc = r.headers?.location;
      if (!loc) return { ok: false, reason: 'FETCH_FAILED', notice: 'Nguồn chuyển hướng mà không rõ đi đâu nên CAI dừng.' };
      current = new URL(loc, v.url).toString();
      continue;
    }
    if (r.status < 200 || r.status >= 300) {
      return { ok: false, reason: 'FETCH_FAILED', status: r.status, notice: `Nguồn trả lỗi ${r.status} nên CAI chưa đọc được. Bạn kiểm tra lại đường dẫn giúp CAI.` };
    }
    const body = String(r.body ?? '');
    if (Buffer.byteLength(body) > maxBytes) {
      return { ok: false, reason: 'TOO_LARGE', notice: 'Trang nguồn quá lớn nên CAI dừng để nhẹ máy. Bạn chọn trang gọn hơn giúp CAI.' };
    }
    return { ok: true, url: v.url, finalUrl: v.url, status: r.status, body, fetchedAt: new Date().toISOString() };
  }
  return { ok: false, reason: 'TOO_MANY_REDIRECTS', notice: 'Nguồn chuyển hướng quá nhiều lần nên CAI dừng.' };
}

export function extractText(html) {
  let t = String(html ?? '');
  t = t.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ');
  t = t.replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
  t = t.replace(/<[^>]+>/g, ' ');
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  t = t.replace(/&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, e) => {
    if (e.startsWith('#x')) { const n = parseInt(e.slice(2), 16); return Number.isFinite(n) ? String.fromCodePoint(n) : ' '; }
    if (e.startsWith('#')) { const n = parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : ' '; }
    return entities[e.toLowerCase()] ?? ' ';
  });
  return t.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length > 1).join('\n');
}

function pickQuotes(question, text, max) {
  const keywords = [...new Set(stripAccents(question).split(/[^a-z0-9]+/).filter((w) => w.length > 3))];
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim())
    .filter((s) => s.length >= 50 && s.length <= 400 && !s.includes('|') && !/[{}]/.test(s) && !s.includes('=>') && !hasSecret(s));
  const scored = sentences.map((s, i) => {
    const plain = stripAccents(s);
    return { s, i, score: keywords.filter((k) => plain.includes(k)).length * 10 + Math.min(s.length, 200) / 50 };
  });
  const picked = scored.filter((x) => x.score >= 10).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, max);
  const chosen = (picked.length ? picked : scored.slice(0, max)).sort((a, b) => a.i - b.i);
  return chosen.map((x) => x.s);
}

// Verifier tat dinh: trich dan phai nam nguyen van trong nguon da tai,
// checksum khop noi dung da tai, URL thuoc danh sach nguon. Khong bia nguon.
export function verifyResearch(result, sources = []) {
  const checks = [];
  const byUrl = new Map(sources.map((s) => [s.url, s]));
  const citations = result?.citations ?? [];
  checks.push(['Có ít nhất một trích dẫn', citations.length > 0]);
  checks.push(['Mọi trích dẫn thuộc nguồn đã tải thật', citations.every((c) => byUrl.has(c.url))]);
  checks.push(['Trích dẫn khớp nguyên văn nguồn đã tải',
    citations.every((c) => byUrl.get(c.url)?.text?.includes(c.quote))]);
  checks.push(['Checksum khớp nội dung đã tải',
    citations.every((c) => byUrl.get(c.url)
      && c.sha256 === createHash('sha256').update(byUrl.get(c.url).text).digest('hex'))]);
  checks.push(['Có thời điểm tải', citations.every((c) => Boolean(c.fetchedAt))]);
  checks.push(['Không chứa mật khẩu/chìa khóa', !hasSecret(JSON.stringify(result ?? {}))]);
  checks.push(['Không trả phí dự phòng', result?.paidFallback === false]);
  return { ok: checks.every(([, ok]) => ok), checks: checks.map(([l, ok]) => `${ok ? 'Đạt' : 'Chưa đạt'}: ${l}`) };
}

export async function researchWeb({ question = '', urls = [] } = {}, {
  fetchImpl = null, timeoutMs = RESEARCH_LIMITS.timeoutMs, maxBytes = RESEARCH_LIMITS.maxBytes,
  providerSearch = null,
} = {}) {
  const q = String(question ?? '').trim();
  if (q.length < 3 || q.length > RESEARCH_LIMITS.questionMaxChars) {
    return { ok: false, reason: 'QUESTION_INVALID', paidFallback: false, notice: 'Bạn viết câu hỏi ngắn gọn giúp CAI, ví dụ: Node.js bản mới có gì đáng chú ý?' };
  }
  if (hasSecret(q)) {
    return { ok: false, reason: 'SECRET_BLOCKED', paidFallback: false, notice: 'Câu hỏi có dấu vết mật khẩu/chìa khóa nên CAI chặn, không gửi đi đâu. Bạn xóa phần đó rồi hỏi lại giúp CAI.' };
  }
  const list = (Array.isArray(urls) ? urls : [urls]).map((u) => String(u ?? '').trim()).filter(Boolean);
  // WS870: khong dan URL thi di qua caller provider that (routeFreeProvider
  // WS866 gate: ledger + xac nhan thanh toan, DENY truoc mang). Khong co
  // caller thi giu nguyen yeu cau dan URL, khong tu goi mang.
  if (!list.length && typeof providerSearch === 'function') {
    const r = await providerSearch(q);
    if (!r?.ok) {
      return { ok: false, reason: r?.reason ?? 'PROVIDER_DENIED', paidFallback: false,
        network_calls: r?.network_calls ?? 0, trace: r?.trace ?? null,
        notice: r?.notice ?? 'CAI chưa tìm kiếm tự động được: nguồn miễn phí không cần đăng ký chưa dùng được lúc này, bạn dán đường dẫn nguồn giúp CAI. CAI không tự chuyển sang dịch vụ trả phí.' };
    }
    const fetchedAt = new Date().toISOString();
    const sources = []; const citations = [];
    for (const item of (r.results ?? [])) {
      const text = redactDiagnostics(String(item.content
        ?? (Array.isArray(item.highlights) ? item.highlights.join(' ') : '')).trim());
      if (!text || !validateResearchUrl(String(item.url ?? '')).ok) continue;
      const sha256 = createHash('sha256').update(text).digest('hex');
      sources.push({ url: item.url, fetchedAt, text, sha256, chars: text.length });
      citations.push({ quote: text.slice(0, 400), url: item.url, fetchedAt, sha256 });
      // Trich dan phai khop nguyen van nguon: cat quote trong text da luu.
      sources[sources.length - 1].text = citations[citations.length - 1].quote;
      sources[sources.length - 1].sha256 = createHash('sha256')
        .update(citations[citations.length - 1].quote).digest('hex');
      citations[citations.length - 1].sha256 = sources[sources.length - 1].sha256;
      sources[sources.length - 1].chars = citations[citations.length - 1].quote.length;
    }
    if (!sources.length) {
      return { ok: false, reason: 'PROVIDER_RESPONSE_INVALID', paidFallback: false,
        network_calls: r.network_calls ?? 0, trace: r.trace ?? null,
        notice: 'Kết quả tìm kiếm chưa dùng được nên CAI không đưa ra như kết quả chắc chắn. Bạn dán đường dẫn nguồn giúp CAI.' };
    }
    const result = { ok: true, paidFallback: false, question: q,
      summary: `Tóm tắt từ ${sources.length} nguồn tìm được:\n`
        + citations.map((c, i) => `${i + 1}. ${c.quote} [Nguồn: ${c.url}, tải lúc ${c.fetchedAt}]`).join('\n'),
      citations,
      sources: sources.map(({ url, fetchedAt: f, sha256, chars }) => ({ url, fetchedAt: f, sha256, chars })),
      failures: [], network_calls: r.network_calls ?? 0, trace: r.trace ?? null,
      notice: `Đã tìm bằng ${r.trace?.routed_via ?? 'provider miễn phí'} trong hạn mức miễn phí, không trả phí dự phòng. Mỗi ý có trích dẫn để bạn kiểm lại.` };
    result.evidence = verifyResearch(result, sources);
    result.ok = result.evidence.ok;
    if (!result.ok) result.notice = 'Bản tóm tắt chưa qua kiểm chứng trích dẫn nên CAI không đưa ra như kết quả chắc chắn.';
    return result;
  }
  if (!list.length || list.length > RESEARCH_LIMITS.maxUrls) {
    return { ok: false, reason: 'URLS_INVALID', paidFallback: false, notice: `Bạn dán từ 1 đến ${RESEARCH_LIMITS.maxUrls} đường dẫn nguồn công khai https giúp CAI.` };
  }
  for (const raw of list) {
    const v = validateResearchUrl(raw);
    if (!v.ok) return { ...v, paidFallback: false };
  }
  const sources = []; const failures = [];
  for (const raw of list) {
    try {
      // WS854: mang chap chon thi thu lai mot lan duy nhat khi loi mang
      // tam thoi (khong retry SSRF/trang qua lon/404), khong dot quota.
      let r;
      try {
        r = await fetchSource(raw, { fetchImpl, timeoutMs, maxBytes, maxRedirects: RESEARCH_LIMITS.maxRedirects });
      } catch (e1) {
        if (['SSRF_DNS_PRIVATE', 'TOO_LARGE'].includes(String(e1.code || ''))) throw e1;
        r = await fetchSource(raw, { fetchImpl, timeoutMs, maxBytes, maxRedirects: RESEARCH_LIMITS.maxRedirects });
      }
      if (!r.ok) { failures.push({ url: redactDiagnostics(raw), reason: r.reason, notice: r.notice }); continue; }
      const text = extractText(r.body);
      if (text.length < 80) { failures.push({ url: redactDiagnostics(raw), reason: 'EMPTY', notice: 'Trang nguồn gần như trống nên CAI chưa tóm tắt được.' }); continue; }
      sources.push({
        url: r.finalUrl, fetchedAt: r.fetchedAt, text,
        sha256: createHash('sha256').update(text).digest('hex'), chars: text.length,
      });
    } catch (e) {
      const code = String(e.code || '');
      failures.push({
        url: redactDiagnostics(raw), reason: code === 'SSRF_DNS_PRIVATE' ? 'SSRF_BLOCKED' : 'FETCH_FAILED',
        notice: code === 'SSRF_DNS_PRIVATE'
          ? 'Địa chỉ này phân giải ra mạng nội bộ nên CAI chặn, chỉ đọc nguồn công khai.'
          : code === 'TIMEOUT'
            ? 'Nguồn tải quá lâu nên CAI dừng. Mạng có thể đang chậm, bạn thử lại sau giúp CAI.'
            : 'CAI chưa tải được nguồn này, có thể mất mạng hoặc trang đang lỗi. CAI không tự chuyển sang dịch vụ trả phí. Bạn kiểm tra mạng rồi thử lại giúp CAI.',
      });
    }
  }
  if (!sources.length) {
    return { ok: false, reason: failures[0]?.reason ?? 'FETCH_FAILED', paidFallback: false, failures,
      notice: failures[0]?.notice ?? 'CAI chưa tải được nguồn nào. Bạn kiểm tra mạng rồi thử lại giúp CAI.' };
  }
  const citations = [];
  for (const s of sources) {
    for (const quote of pickQuotes(q, s.text, RESEARCH_LIMITS.quotesPerSource)) {
      citations.push({ quote: redactDiagnostics(quote), url: s.url, fetchedAt: s.fetchedAt, sha256: s.sha256 });
    }
  }
  const summaryLines = citations.map((c, i) => `${i + 1}. ${c.quote} [Nguồn: ${c.url}, tải lúc ${c.fetchedAt}]`);
  const result = {
    ok: true, paidFallback: false, question: q,
    summary: `Tóm tắt từ ${sources.length} nguồn đã tải thật:\n${summaryLines.join('\n')}`,
    citations,
    sources: sources.map(({ url, fetchedAt, sha256, chars }) => ({ url, fetchedAt, sha256, chars })),
    failures,
    notice: failures.length
      ? `Đã tóm tắt từ ${sources.length} nguồn tải được, ${failures.length} nguồn lỗi CAI đã ghi rõ. Mỗi ý đều có trích dẫn để bạn kiểm lại.`
      : `Đã tóm tắt từ ${sources.length} nguồn tải thật. Mỗi ý đều có trích dẫn, thời điểm tải và dấu vân tay nội dung để bạn kiểm lại.`,
  };
  result.evidence = verifyResearch(result, sources);
  result.ok = result.evidence.ok;
  if (!result.ok) result.notice = 'Bản tóm tắt chưa qua kiểm chứng trích dẫn nên CAI không đưa ra như kết quả chắc chắn.';
  return result;
}

export function realWorkSummary() {
  const paths = platformPaths(process.platform, { home: os.homedir(), env: process.env });
  return {
    ok: true, paidFallback: false,
    organize: 'Chọn thư mục của bạn, xem trước kế hoạch, xác nhận mới di chuyển theo loại/tháng, có sao lưu và hoàn tác, không xóa file.',
    research: 'Dán câu hỏi và đường dẫn nguồn https công khai, CAI tải thật, tóm tắt kèm trích dẫn kiểm chứng được.',
    suggestedDir: paths.ok ? path.join(os.homedir(), 'Downloads') : '',
  };
}
