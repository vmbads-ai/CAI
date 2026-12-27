// WS922: dong goi CAI gon cho nguoi dung cuoi + OpenCode tuy chon kem theo.
// Loai bo phan khong can khi chay: reports/, tests, evidence WS*, .github.
// OpenCode la 1 file chay duy nhat (Bun nhung san): KHONG strip/cat file —
// do that 2026-12-26 strip lam mat phan nhung, file chi con la Bun 1.4.5,
// khong con la OpenCode. Cach nhe dung la nen xz khi dong goi, giai nen
// khi cai, giu nguyen binary + kiem tra --version truoc/sau.
// Dung: node scripts/cai-package-slim.mjs --out <thu-muc-moi>
//        [--opencode /duong/dan/opencode]  (bo qua = goi CAI khong OpenCode)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const SLIM_EXCLUDES = [
  'reports',
  'm0.5/project-control/tests',
  'docs/WS*-EVIDENCE.md',
  '.github',
];
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const has = (cmd) => {
  try { execFileSync('sh', ['-c', `command -v ${cmd}`], { stdio: 'ignore' }); return true; }
  catch { return false; }
};

export function opencodeVersion(binPath) {
  const out = execFileSync(binPath, ['--version'], { encoding: 'utf8', timeout: 30000 }).trim();
  // Ban da strip/cat hong se in phien ban Bun (vd "1.4.5"), khong co chu
  // opencode -> chan ngay, khong dong goi file hong.
  if (!/opencode/i.test(out)) throw new Error(`OPENCODE_VERSION_MISMATCH: ${out}`);
  return out;
}

export function packageSlim(root, outDir, { opencodePath = null } = {}) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--untracked-files=no')) {
    throw new Error('PACKAGE_DIRTY_TREE: cay tracked chua sach, dung dong goi');
  }
  const commit = git('rev-parse', 'HEAD');
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).length) {
    throw new Error('PACKAGE_OUT_EXISTS: thu muc dich khong rong');
  }
  fs.mkdirSync(outDir, { recursive: true });

  const caiArtifact = `cai-slim-${commit.slice(0, 9)}.tar.gz`;
  const pathspecs = ['.', ...SLIM_EXCLUDES.map((p) => `:(exclude)${p}`)];
  execFileSync('git', ['archive', '--format=tar.gz', '-o', path.join(outDir, caiArtifact), 'HEAD', '--', ...pathspecs], { cwd: root });
  const caiBuf = fs.readFileSync(path.join(outDir, caiArtifact));

  let opencode = null;
  if (opencodePath) {
    const version = opencodeVersion(opencodePath);
    const raw = fs.readFileSync(opencodePath);
    const useXz = has('xz');
    const name = useXz ? 'opencode.xz' : 'opencode.gz';
    const comp = useXz
      ? execFileSync('xz', ['-9e', '-c', opencodePath], { maxBuffer: 1024 * 1024 * 1024 })
      : execFileSync('gzip', ['-9', '-c', opencodePath], { maxBuffer: 1024 * 1024 * 1024 });
    fs.writeFileSync(path.join(outDir, name), comp);
    opencode = {
      version, artifact: name, compressor: useXz ? 'xz -9e' : 'gzip -9',
      raw_bytes: raw.length, compressed_bytes: comp.length,
      raw_sha256: sha256(raw), compressed_sha256: sha256(comp),
      note: 'Giu nguyen binary chinh thuc, khong strip/cat (strip lam hong phan nhung). Giai nen khi cai, kiem tra opencode --version.',
    };
  }

  for (const f of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) {
    if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(outDir, f));
  }
  const readme = [
    '# Goi CAI gon', '',
    `- Commit: ${commit}`,
    `- Phan CAI: ${caiArtifact} (${caiBuf.length} byte), da loai reports/tests/evidence khong can khi chay.`,
    opencode
      ? `- OpenCode kem theo: ${opencode.artifact} (${opencode.compressed_bytes} byte nen, ${opencode.raw_bytes} byte khi giai nen, ${opencode.version}). Giai nen thanh file opencode, cap quyen chay, kiem tra opencode --version.`
      : '- Goi nay khong kem OpenCode: cai OpenCode chinh thuc rieng, hoac dung goi co kem OpenCode.',
    '- Khong cat/got file OpenCode: lam vay se hong phan nhung, khong con chay duoc.',
    '- Giay phep CAI: PolyForm Noncommercial 1.0.0. OpenCode giu giay phep rieng (MIT), xem THIRD-PARTY-NOTICES.md.',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'README-GOI-GON.md'), readme);

  const files = fs.readdirSync(outDir).sort();
  const manifest = {
    package: 'cai-slim', commit, excludes: SLIM_EXCLUDES,
    cai: { artifact: caiArtifact, bytes: caiBuf.length, sha256: sha256(caiBuf) },
    opencode,
    total_bytes: files.reduce((s, f) => s + fs.statSync(path.join(outDir, f)).size, 0),
    created: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(outDir, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n');
  const sums = [...files, 'MANIFEST.json'].sort()
    .map((f) => `${sha256(fs.readFileSync(path.join(outDir, f)))}  ${f}`).join('\n') + '\n';
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), sums);
  manifest.total_bytes += fs.statSync(path.join(outDir, 'MANIFEST.json')).size
    + fs.statSync(path.join(outDir, 'SHA256SUMS')).size;
  return manifest;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const a = process.argv.slice(2);
  const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const out = get('--out');
  if (!out) { console.error('PACKAGE_OUT_REQUIRED'); process.exit(2); }
  try {
    const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const m = packageSlim(root, path.resolve(out), { opencodePath: get('--opencode') });
    console.log(JSON.stringify({ ok: true, commit: m.commit, cai_bytes: m.cai.bytes,
      opencode: m.opencode && { version: m.opencode.version, raw_bytes: m.opencode.raw_bytes, compressed_bytes: m.opencode.compressed_bytes },
      total_bytes: m.total_bytes }));
  } catch (e) { console.error(String(e.message || e)); process.exit(1); }
}
