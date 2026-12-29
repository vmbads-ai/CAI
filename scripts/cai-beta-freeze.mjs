// WS888: dong bang goi beta kin 2 nguoi tu HEAD sach, 1 lenh lap lai duoc.
// Dung: node scripts/cai-beta-freeze.mjs --out <thu-muc-moi> [--supersedes <commit>]
//       [--pr N --ci-run N]  (chi dong goi ung vien, KHONG moi/gui/release)
// WS1020: goi chia se loai tru noi dung rieng tu theo so PRIVATE_ONLY dung
// chung voi cai-test-mvp.mjs (test rieng tu + dau hieu tinh nang), roi quet
// fail-closed phan con lai: duong dan giong rieng tu chua dang ky, email ca
// nhan, secret that (canary gia trong test duoc phan loai rieng) thi huy
// dong goi va bao ro file, khong tao goi nua chung.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PRIVATE_ONLY_PATHS, isPrivateOnlyPath } from './cai-test-mvp.mjs';

// .env.example/.sample/.template la mau an toan duoc phep; .env that va
// bien the (.env.local...) bi chan.
const FORBIDDEN = /(^|\/)\.env(?!\.(example|sample|template)$)($|\.)|\.pem$|\.key$|\.keystore$|\.jks$|\.p12$|\.pfx$|id_rsa|\.qcow2$|\.iso$|\.gguf$|\.exe$|\.dll$|\.so$/;
// Duong dan con dau hieu rieng tu ma chua dang ky trong so PRIVATE_ONLY:
// khong tu loai, dung dong goi de dang ky/xu ly ro rang truoc.
const PRIVATE_PATH_PATTERN = /(^|\/)(shared-memory|ws971)([\/._-]|$)/i;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_RE = /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{20,}/g;
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|zip|gz|tar|pdf|mp3|mp4|wav|ogg)$/i;

// Email gia/canary dung trong test va tai lieu mau, khong phai ca nhan.
function isFakeEmail(email) {
  const e = email.toLowerCase();
  const at = e.lastIndexOf('@');
  const local = e.slice(0, at);
  const domain = e.slice(at + 1);
  if (domain.endsWith('.local') || domain.endsWith('.invalid') || domain.endsWith('.example')) return true;
  if (domain.startsWith('example.') || domain.includes('.example.')) return true;
  if (['example.com', 'b.com', 'y.com'].includes(domain)) return true;
  if (['pass', 'pass123', 'a', 'x', 'p', 't', 'someone'].includes(local)) return true;
  // Dia chi he thong khong tra loi (WS1072): nguoi gui tu dong, khong phai
  // ca nhan; test hau to mien dung noreply@<mien mau> de kiem nguoi gui.
  if (['noreply', 'no-reply', 'do-not-reply', 'donotreply'].includes(local)) return true;
  // Nhan example o bat ky vi tri nao trong mien (example.co.uk, mail.example.*)
  if (domain.split('.').includes('example')) return true;
  if (local.endsWith('pass')) return true; // mat khau mau trong URL test
  if (domain.endsWith('ingest.sentry.io') || domain.endsWith('ingest.us.sentry.io')) return true; // DSN beta cong khai, khong phai email
  if (domain === 'github.com' && (local === 'git' || local.endsWith('-git'))) return true; // ssh url
  if (/^\.+$/.test(local) || domain.startsWith('.')) return true; // placeholder ...@....sentry.io
  return false;
}

// Token canary gia: tu no chua dau hieu gia, lap ky tu, hoac dong chua no
// ghi ro canary/fake/dummy/example/placeholder. Con lai coi la secret that.
function isCanarySecret(token, line) {
  if (/fake|canary|dummy|example|placeholder|redact|sample|xxxx|1234|abcd/i.test(token)) return true;
  const body = token.replace(/^(ghp_|github_pat_|AKIA|AIza|sk-(?:ant-)?|xox[baprs]-)/, '');
  if (body.length >= 8 && new Set(body).size <= 3) return true;
  if (/canary|fake|dummy|placeholder/i.test(line)) return true;
  return false;
}

// Quet phan se vao goi chia se. Tra ve [{file, kind}] khong kem gia tri.
export function scanShareableFiles(root, files) {
  const violations = [];
  for (const f of files) {
    if (PRIVATE_PATH_PATTERN.test(f)) violations.push({ file: f, kind: 'private-path-unregistered' });
    if (BINARY_EXT.test(f)) continue;
    let buf;
    try { buf = fs.readFileSync(path.join(root, f)); } catch { violations.push({ file: f, kind: 'unreadable' }); continue; }
    if (buf.subarray(0, 8192).includes(0)) continue; // nhi phan
    const text = buf.toString('utf8');
    for (const email of text.match(EMAIL_RE) || []) {
      if (!isFakeEmail(email)) { violations.push({ file: f, kind: 'personal-email' }); break; }
    }
    for (const line of text.split('\\n')) {
      const hit = (line.match(SECRET_RE) || []).some((tok) => !isCanarySecret(tok, line));
      if (hit) { violations.push({ file: f, kind: 'secret' }); break; }
    }
  }
  return violations;
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function freezeBeta(root, outDir, { supersedes = '', pr = null, ciRun = null } = {}) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain')) throw new Error('FREEZE_DIRTY_TREE: cay chua sach, dung dong bang');
  const commit = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const tracked = git('ls-files').split('\n').filter(Boolean);
  const bad = tracked.filter((f) => FORBIDDEN.test(f));
  if (bad.length) throw new Error(`FREEZE_FORBIDDEN_TRACKED: ${bad.join(',')}`);
  // WS1020: loai noi dung rieng tu theo so dung chung, quet fail-closed phan con lai.
  const excluded = tracked.filter((f) => isPrivateOnlyPath(f));
  const included = tracked.filter((f) => !isPrivateOnlyPath(f));
  const violations = scanShareableFiles(root, included);
  if (violations.length) {
    throw new Error(`FREEZE_PRIVATE_OR_SECRET_IN_PACKAGE: ${violations.map((v) => `${v.file}(${v.kind})`).join(',')}`);
  }
  for (const f of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) {
    if (!tracked.includes(f)) throw new Error(`FREEZE_MISSING_${f}`);
  }
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) throw new Error('FREEZE_OUT_EXISTS: thu muc dich khong rong');
  fs.mkdirSync(outDir, { recursive: true });
  const artifact = `cai-beta-${commit}.tar.gz`;
  const excludes = PRIVATE_ONLY_PATHS.map((p) => `:(exclude)${p}`);
  execFileSync('git', ['archive', '--format=tar.gz', '-o', path.join(outDir, artifact), 'HEAD', '--', '.', ...excludes], { cwd: root });
  // Kiem lai danh sach trong goi: khong file rieng tu, du so file chia se.
  const listing = execFileSync('tar', ['-tzf', path.join(outDir, artifact)], { encoding: 'utf8' })
    .split('\n').map((x) => x.replace(/\/$/, '')).filter((x) => x && !x.endsWith('/'));
  const leaked = listing.filter((f) => isPrivateOnlyPath(f) || PRIVATE_PATH_PATTERN.test(f));
  const listedFiles = listing.filter((f) => included.includes(f));
  if (leaked.length || listedFiles.length !== included.length) {
    fs.rmSync(path.join(outDir, artifact), { force: true });
    throw new Error(`FREEZE_ARCHIVE_MISMATCH: leaked=${leaked.join(',')} listed=${listedFiles.length}/${included.length}`);
  }
  const artBuf = fs.readFileSync(path.join(outDir, artifact));
  for (const f of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) fs.copyFileSync(path.join(root, f), path.join(outDir, f));
  const readme = [
    '# CAI beta kin 2 nguoi — doc truoc khi dung', '',
    'Goi nay la ban dong bang ung vien, CHUA moi ai. Chi dung khi Ethan',
    'gui thu moi ghi dung ma commit trong MANIFEST.json.', '',
    '## Kiem tra dung ban',
    '- Tinh SHA-256 cua file .tar.gz, phai khop `artifact_sha256` trong',
    '  MANIFEST.json. Lech: dung, bao lai, khong dung.',
    '- Giay phep: PolyForm Noncommercial 1.0.0 — phi thuong mai mien phi,',
    '  thuong mai can Ethan cho phep bang van ban. Thanh phan ben thu ba:',
    '  xem THIRD-PARTY-NOTICES.md kem goi.', '',
    '## Key luu plain 0600 — gioi han va xac nhan truoc khi nhap',
    '- Key luu dang plain (khong ma hoa keyring) trong file rieng quyen',
    '  0600, chi tai khoan cua ban doc. Ai vao duoc tai khoan cua ban',
    '  hoac co quyen root thi doc duoc key.',
    '- TRUOC khi nhap key, ban phai xac nhan da hieu 3 dieu: (1) chi dung',
    '  key mien phi/thu nghiem, khong gan phuong thuc thanh toan;',
    '  (2) khoa man hinh, dung tai khoan rieng tren may; (3) nghi lo key',
    '  thi thu hoi ngay tren trang nha cung cap va bao Ethan.',
    '- Chua xac nhan thi khong nhap key — CAI van chay viec mau bang',
    '  model mien phi mac dinh, khong can key.', '',
    '## Nha cung cap tat mac dinh, bat la tu chon',
    '- Mac dinh khong provider tra phi, khong tu nap tien (ZERO-PAYMENT).',
    '  Model mien phi mac dinh qua OpenCode chi gui noi dung viec khi ban',
    '  dong y lan dau (opt-in) va tu giao viec.',
    '- Provider/key them la tuy chon cua ban, tat cho toi khi ban tu bat',
    '  va nhap key. Het quota: CAI dung an toan, khong chuyen sang tra phi.',
    '- Viec nhay cam/rieng tu: khong giao cho model mien phi.', '',
    '## Nhiem vu, thoi han, kenh bao loi',
    '- Nhiem vu: kich ban 15 phut dau (docs/user/KICH-BAN-BETA-KIN-15-PHUT.md',
    '  trong goi) + dung viec that hang ngay, ghi cho vuong.',
    '- Thoi han: Ethan ghi ngay bat dau/ket thuc trong thu moi (de xuat',
    '  14 ngay). Het han hoac dung beta: thu hoi ho so, xoa key tren may',
    '  va tren trang nha cung cap.',
    '- Kenh bao loi: nut "Toi bi ket" trong CAI (goi chan doan da che',
    '  key, ban xem truoc khi gui) + nhan truc tiep Ethan qua kenh da moi.',
    '  Khong bao gio gui mat khau/OTP/key kem bao loi.',
    '- Dung ngay va bao Ethan khi: nghi lo key, mat/hong du lieu, bi tru',
    '  tien, crash lap khong tu phuc hoi, khong cai/giao viec duoc.', '',
    '## Ban dong bang nay',
    `- Commit: ${commit} (tree ${tree}).`,
    supersedes ? `- Thay the goi cu ${supersedes}: KHONG dung goi cu de moi nua.` : '- Khong co goi cu nao duoc thay the.',
    '- Binary OpenCode chi chay khi dang tin: dung chu so huu, quyen thuc',
    '  thi, khong ghi mo; symlink la/sai chu bi chan (DENY).', '',
    '## Pham vi distro da kiem chung',
    '- Da test dat: Debian 13, Ubuntu 24.04.5 LTS, Fedora 45, Arch',
    '  snapshot; may yeu 1 CPU/1 GB RAM dat, may manh 4 CPU/4 GB dat.',
    '  Windows 11 evaluation VM: test duong Windows dat, chua phai may',
    '  Windows that/driver that.',
    '- Ngoai ma tran tren la best-effort: co gang ho tro nhung chua bao',
    '  dam; gap loi thi dung va bao Ethan.', '',
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'README-BETA.md'), readme);
  const manifest = {
    package: 'cai-beta-kin-2-nguoi',
    status: 'frozen-candidate-not-invited-not-sent',
    commit, tree, tracked_files: included.length,
    excluded_private_files: excluded,
    shareable_scan: 'WS1020: 0 private-path/email-ca-nhan/secret-that trong phan chia se (canary gia da phan loai)',
    artifact, artifact_sha256: sha256(artBuf), artifact_bytes: artBuf.length,
    ci: pr || ciRun ? { pr, run: ciRun, note: 'kiem thay the tren may Ethan (test dich + neo xanh truoc merge); Actions het han muc nen khong tuyen bo CI xanh; commit dong bang la merge commit' } : null,
    supersedes: supersedes ? `${supersedes} (khong moi goi cu)` : null,
    distro_scope: 'Debian 13, Ubuntu 24.04.5 LTS, Fedora 45, Arch snapshot; may yeu 1CPU/1GB dat; Windows 11 evaluation VM dat muc do duoc; ngoai ma tran best-effort',
    license: 'PolyForm Noncommercial 1.0.0 (LICENSE + NOTICE + THIRD-PARTY-NOTICES.md kem goi)',
    testers: 2,
    created: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
  const sums = [artifact, 'LICENSE', 'NOTICE', 'README-BETA.md', 'THIRD-PARTY-NOTICES.md', 'MANIFEST.json']
    .map((f) => `${sha256(fs.readFileSync(path.join(outDir, f)))}  ${f}`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sums);
  return manifest;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const out = get('--out');
  if (!out) { console.error('FREEZE_OUT_REQUIRED'); process.exit(2); }
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const m = freezeBeta(root, path.resolve(out), {
      supersedes: get('--supersedes') || '', pr: get('--pr') ? Number(get('--pr')) : null,
      ciRun: get('--ci-run') ? Number(get('--ci-run')) : null,
    });
    console.log(JSON.stringify({ ok: true, commit: m.commit, tracked: m.tracked_files, excluded_private: m.excluded_private_files.length, artifact: m.artifact, sha256: m.artifact_sha256, bytes: m.artifact_bytes }));
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
