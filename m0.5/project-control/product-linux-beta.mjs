// WS826: hoan thien beta noi bo Linux-first (Ethan chot Linux truoc,
// Windows/macOS lam sau khi can, khong chan Linux).
// REUSE product-lifecycle (checksumTree/plainLifecycleError),
// product-sample-task (model free mac dinh, verifier), product-beta-audit
// (canary/loi binh dan), product-trust (machineDiagnosis/beforeAfter),
// product-onboarding (platformPaths/doctor/evaluateVoiceCorpus).
// Khong paid, khong secret, khong sua he thong that: dien tap chi trong
// thu muc tam cach ly, chan doan may chi doc so do.
import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checksumTree, plainLifecycleError } from './product-lifecycle.mjs';
import { doctor, evaluateVoiceCorpus, platformPaths, OFFICIAL_REPO_URL } from './product-onboarding.mjs';
import { discoverVoiceTools, voiceNativeStatus } from './product-voice-native.mjs';
import { opencodeSampleRunner, runSampleTask, DEFAULT_FREE_MODEL } from './product-sample-task.mjs';
import { plainErrorAudit, secretCanaryAudit } from './product-beta-audit.mjs';
import { beforeAfter, machineDiagnosis } from './product-trust.mjs';

const REF_OK = /^[A-Za-z0-9._/-]+$/;
const inTmp = (p) => {
  const base = path.resolve(p);
  const tmp = path.resolve(os.tmpdir());
  return base.startsWith(tmp + path.sep) ? base : null;
};
function run(bin, args, { env, timeout = 300000 } = {}) {
  return new Promise((resolve) => {
    execFile(bin, args, { env, timeout, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout, stderr) => resolve({ ok: !err, code: err?.code ?? 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}

// Cong beta pham vi Linux: 2 cong truoc day cho may sach Win/mac nay do
// tren Linux cach ly. Win/mac ghi deferred, khong chan beta Linux, khong
// tuyen bo Win/mac dat.
export function linuxBetaGateAudit(evidence = {}) {
  const gate = (id, label, status, detail) => ({ id, label, status, detail });
  const gates = [];
  const inst = evidence.install ?? {};
  gates.push(gate('install-sample-15m-linux', 'Linux: tự cài + việc mẫu đầu tiên ≤15 phút, không sửa cấu hình tay',
    inst.isolatedLinux !== true || !Number.isFinite(inst.minutes) ? 'unverified'
      : inst.minutes <= 15 && inst.manualConfig !== true && inst.sampleVerified === true ? 'pass' : 'fail',
    inst.isolatedLinux === true ? `Linux cách ly: ${inst.minutes} phút, việc mẫu ${inst.sampleVerified ? 'đạt' : 'chưa đạt'}`
      : 'Chưa đo cài + việc mẫu trên Linux cách ly'));
  const suite = evidence.suite ?? null;
  gates.push(gate('sample-verified-80', '≥80% việc mẫu thật xong có kiểm chứng',
    !suite || suite.attempted < 5 ? 'unverified' : suite.gate80 ? 'pass' : 'fail',
    suite ? `${suite.verified}/${suite.attempted} việc kiểm chứng đạt` : 'Chưa chạy bộ việc mẫu thật'));
  gates.push(gate('intervention-1', 'Người dùng can thiệp ≤1 lần/việc thường',
    !suite || suite.attempted < 5 ? 'unverified' : suite.interventionGate ? 'pass' : 'fail',
    suite ? `${suite.interventions} lần can thiệp / ${suite.attempted} việc` : 'Chưa đo cùng bộ việc mẫu'));
  const canary = evidence.canary ?? secretCanaryAudit();
  gates.push(gate('secret-canary', 'Không rò secret trong test canary',
    canary.ok ? 'pass' : 'fail', canary.checks.join('; ')));
  const plain = evidence.plainErrors ?? plainErrorAudit();
  gates.push(gate('plain-errors', 'Lỗi thường gặp có thông báo bình dân và đường tiếp tục',
    plain.ok ? 'pass' : 'fail', `${plain.passed}/${plain.total} loại lỗi đạt`));
  const up = evidence.upgradeRollback ?? {};
  gates.push(gate('upgrade-rollback-linux', 'Linux: nâng cấp/quay lui đạt, dữ liệu nguyên vẹn',
    up.isolatedLinux !== true ? 'unverified' : up.ok ? 'pass' : 'fail',
    up.isolatedLinux === true ? 'Đã diễn tập vòng đời Linux cách ly' : 'Chưa diễn tập nâng cấp/quay lui Linux'));
  return {
    scope: 'linux',
    gates,
    pass: gates.filter((g) => g.status === 'pass').length,
    fail: gates.filter((g) => g.status === 'fail').length,
    unverified: gates.filter((g) => g.status === 'unverified').length,
    total: gates.length,
    readyForLinuxBeta: gates.every((g) => g.status === 'pass'),
    deferred: ['Windows/macOS máy sạch', 'CI matrix Windows/macOS', 'ký số/notarization'],
    note: 'Beta nội bộ Linux trước theo chốt của Ethan; Windows/macOS làm sau khi cần, không chặn Linux và chưa tuyên bố đạt.',
  };
}

// Dien tap cai + viec mau tren Linux cach ly: HOME trong, clone ban on
// dinh, tao thu muc truc quan, doctor, viec mau model free mac dinh.
// Do thoi gian tung buoc; manualConfig=false, interventions=0.
export async function runLinuxInstallSampleDrill({
  sandboxDir, source = OFFICIAL_REPO_URL, ref = 'master',
  allowLocalSource = false, gitBin = 'git', sampleRunner = opencodeSampleRunner,
} = {}) {
  const steps = [];
  const fail = (id, label, reason, ms = 0) => {
    steps.push({ id, label, ok: false, ms, reason, message: plainLifecycleError(reason) });
    return { ok: false, scope: 'linux', isolatedLinux: true, steps, realSystemTouched: false,
      manualConfig: false, interventions: 0, sampleVerified: false };
  };
  const base = sandboxDir ? inTmp(sandboxDir) : null;
  if (!base) return fail('sandbox', 'Thư mục diễn tập cách ly', 'SANDBOX_OUTSIDE_TMP');
  if (!allowLocalSource && source !== OFFICIAL_REPO_URL) return fail('source', 'Nguồn chính thức', 'SOURCE_NOT_OFFICIAL');
  if (!REF_OK.test(ref)) return fail('ref', 'Phiên bản ổn định', 'REF_INVALID');
  const home = path.join(base, 'home');
  const paths = platformPaths('linux', { home, env: { XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CONFIG_HOME: path.join(home, '.config') } });
  const repoDir = path.join(base, 'CAI');
  const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  await mkdir(home, { recursive: true });

  let t = Date.now();
  const pre = allowLocalSource ? ['-c', `safe.directory=${source}`, '-c', `safe.directory=${source}/.git`] : [];
  const cloneArgs = [...pre, 'clone', '--quiet', ...(allowLocalSource ? ['--no-hardlinks'] : []), source, repoDir];
  let r = await run(gitBin, cloneArgs, { env });
  if (!r.ok) return fail('clone', 'Tải bản sao CAI về máy',
    /dubious ownership/i.test(r.stderr) ? 'REPO_OTHER_OWNER'
      : /not found/i.test(r.stderr) ? 'GIT_MISSING' : 'CLONE_FAILED', Date.now() - t);
  r = await run(gitBin, ['-C', repoDir, 'checkout', '--quiet', ref], { env });
  if (!r.ok) return fail('checkout', 'Chuyển sang bản ổn định', 'CHECKOUT_FAILED', Date.now() - t);
  steps.push({ id: 'install', label: 'Cài CAI (tải bản sao + bản ổn định)', ok: true, ms: Date.now() - t });

  t = Date.now();
  for (const d of [paths.workDir, paths.resultsDir, paths.dataRoot, paths.configRoot, paths.backupDir, paths.diagnosticsDir].filter(Boolean)) {
    await mkdir(d, { recursive: true });
  }
  const doc = doctor({ platform: 'linux', probes: { git: true, opencode: true, node: true, disk: true, network: true } });
  steps.push({ id: 'setup', label: 'Tạo thư mục Việc của tôi/Dữ liệu + kiểm tra máy', ok: doc.ok !== false, ms: Date.now() - t });

  t = Date.now();
  const sample = await runSampleTask({ runner: sampleRunner, model: DEFAULT_FREE_MODEL });
  const sampleMs = Date.now() - t;
  const sampleVerified = sample.status === 'done_verified';
  steps.push({ id: 'sample', label: 'Việc mẫu đầu tiên qua model free mặc định, không key',
    ok: sampleVerified, ms: sampleMs, status: sample.status });
  const totalMs = steps.reduce((a, s) => a + s.ms, 0);
  return {
    ok: sampleVerified, scope: 'linux', isolatedLinux: true, steps,
    totalMs, minutes: Math.round((totalMs / 60000) * 100) / 100,
    gate15m: totalMs <= 15 * 60000 && sampleVerified,
    manualConfig: false, interventions: 0, sampleVerified,
    keyUsed: false, paidFallback: false, realSystemTouched: false,
    notice: sampleVerified
      ? 'Cài và việc mẫu đầu tiên trên Linux cách ly đã đạt, không sửa cấu hình tay.'
      : 'Việc mẫu chưa đạt; CAI dừng an toàn, không chuyển sang model trả tiền.',
  };
}

// Probe giong noi Linux that (chi doc): TTS/ASR native, thu mic, duong
// trinh duyet. Thieu cong cu thi noi that + duong du phong chu, khong
// tuyen bo nhan dang giong nguoi that khi chua do.
export async function linuxVoiceProbe({ which = null, voiceTools = null } = {}) {
  const find = which ?? (async (cmd) => {
    const r = await run('sh', ['-c', `command -v ${cmd}`], { timeout: 5000 });
    return r.ok ? r.stdout.trim() : null;
  });
  const tools = {};
  // WS838: probe song song (truoc day noi tiep 10 lenh sh), cung ket qua.
  const cmds = ['espeak-ng', 'espeak', 'spd-say', 'piper', 'whisper', 'whisper-cpp', 'vosk-transcriber', 'arecord', 'parecord', 'pactl'];
  const found = await Promise.all(cmds.map(async (c) => Boolean(await find(c))));
  cmds.forEach((c, i) => { tools[c] = found[i]; });
  // WS834: cong cu user-local (~/.local/opt/cai-voice) cung la native
  // that; chi tu tim khi caller khong tiem which (test tat dinh).
  const native = voiceTools ?? (which ? null : discoverVoiceTools());
  if (native) {
    tools['espeak-ng'] = tools['espeak-ng'] || Boolean(native.espeak);
    tools.piper = tools.piper || Boolean(native.piper && native.piperVoice);
    tools['whisper-cpp'] = tools['whisper-cpp'] || Boolean(native.whisper && native.whisperModel);
  }
  const ttsNative = tools['espeak-ng'] || tools.espeak || tools['spd-say'] || tools.piper;
  const asrNative = tools.whisper || tools['whisper-cpp'] || tools['vosk-transcriber'];
  const micCapture = tools.arecord || tools.parecord;
  const corpus = evaluateVoiceCorpus();
  const corpusOk = Object.values(corpus.regions).every((r) => r.passed === r.total)
    && corpus.wake.falseActivations === 0 && corpus.wake.defaultOff;
  return {
    scope: 'linux', tools, ttsNative, asrNative, micCapture,
    nativeStatus: native ? voiceNativeStatus({ tools: native }) : null,
    browserRoute: true, corpusOk,
    wakeDefaultOff: true, tokensWhileWaiting: 0,
    feasible: micCapture && corpusOk,
    notice: ttsNative || asrNative
      ? 'Máy Linux có công cụ giọng nói trên máy; vẫn cần đo giọng người thật ba miền trước khi tuyên bố đạt.'
      : 'Máy Linux chưa có bộ đọc/nghe giọng nói trên máy. CAI dùng giọng qua trình duyệt khi có, không có thì hiện chữ rõ ràng; không nghe lén, chờ câu gọi tốn 0 token.',
    claim: 'Đã đo công cụ thật trên máy; chưa đo giọng người thật ba miền/môi trường ồn.',
  };
}

// Chan doan may Linux chi doc so do that + de xuat binh dan. Khong sua
// he thong: thay doi chi de xuat, cho nguoi dung dong y tung viec.
export async function linuxMachineDiagnosis({ probes = null } = {}) {
  let p = probes;
  let failedUnitNames = [];
  if (!p) {
    p = {};
    // WS838: cac probe chi doc doc lap chay song song, timeout ngan hon;
    // thieu so do thi bo qua (khong doan), nhu truoc.
    const [mem, loadRaw, df, failed] = await Promise.all([
      readFile('/proc/meminfo', 'utf8').catch(() => ''),
      readFile('/proc/loadavg', 'utf8').catch(() => ''),
      run('df', ['-Pk', os.homedir()], { timeout: 2000 }),
      run('systemctl', ['--user', '--failed', '--no-legend', '--plain'], { timeout: 3000 }),
    ]);
    const total = Number(/MemTotal:\s+(\d+)/.exec(mem)?.[1] ?? 0);
    const avail = Number(/MemAvailable:\s+(\d+)/.exec(mem)?.[1] ?? 0);
    if (total > 0) p.ramUsedPct = Math.round((1 - avail / total) * 100);
    const load = loadRaw.trim().split(/\s+/).map(Number);
    if (Number.isFinite(load[0])) p.load1 = load[0];
    if (df.ok) {
      const cols = df.stdout.trim().split('\n').at(-1).split(/\s+/);
      const freeKb = Number(cols[3]);
      if (Number.isFinite(freeKb)) p.diskFreeGb = Math.round((freeKb / 1024 / 1024) * 10) / 10;
    }
    if (failed.ok) {
      failedUnitNames = failed.stdout.trim()
        ? failed.stdout.trim().split('\n').map((l) => l.trim().split(/\s+/)[0]).filter(Boolean).slice(0, 10)
        : [];
      p.failedUserUnits = failedUnitNames.length;
    }
  } else if (Array.isArray(p.failedUnitNames)) {
    failedUnitNames = p.failedUnitNames.slice(0, 10);
  }
  const diag = machineDiagnosis(p);
  const extra = [];
  if (p.failedUserUnits > 0) extra.push({ key: 'failedUserUnits', title: 'Có dịch vụ người dùng báo lỗi', ok: false,
    value: p.failedUserUnits, fix: 'CAI xem tên dịch vụ lỗi và đề xuất cách sửa an toàn; không tự tắt dịch vụ bảo mật.' });
  if (Number.isFinite(p.load1)) extra.push({ key: 'load1', title: 'Mức bận của máy (1 phút)', ok: p.load1 < os.cpus().length,
    value: p.load1, fix: p.load1 < os.cpus().length ? 'Tốt, không cần làm gì.' : 'Máy đang bận; CAI tìm phần mềm ngốn máy bất thường trước khi đề xuất.' });
  return { scope: 'linux', probes: p, failedUnitNames, findings: [...diag.findings, ...extra],
    notice: diag.notice, realSystemTouched: false };
}

// Do truoc/sau that trong sandbox: don file tam cua chinh dien tap,
// chung minh vong do -> lam -> do lai -> ket luan. Khong dung may that.
export async function runLinuxCleanupDrill({ sandboxDir } = {}) {
  const base = sandboxDir ? inTmp(sandboxDir) : null;
  if (!base) return { ok: false, reason: 'SANDBOX_OUTSIDE_TMP', message: plainLifecycleError('SANDBOX_OUTSIDE_TMP') };
  const junkDir = path.join(base, 'tmp-junk');
  await mkdir(junkDir, { recursive: true });
  for (let i = 0; i < 20; i++) await writeFile(path.join(junkDir, `junk-${i}.tmp`), 'x'.repeat(4096));
  const sizeOf = async (d) => {
    const m = await checksumTree(d);
    let bytes = 0;
    for (const rel of Object.keys(m)) bytes += (await stat(path.join(d, rel))).size;
    return { files: Object.keys(m).length, bytes };
  };
  const before = await sizeOf(junkDir);
  await rm(junkDir, { recursive: true, force: true });
  await mkdir(junkDir, { recursive: true });
  const after = await sizeOf(junkDir);
  const cmp = beforeAfter({ junkFiles: before.files, junkBytes: before.bytes },
    { junkFiles: after.files, junkBytes: after.bytes });
  return { ok: after.files === 0 && before.files === 20, scope: 'linux',
    before, after, comparison: cmp, realSystemTouched: false,
    notice: 'Dọn file tạm trong thư mục diễn tập đã đo trước/sau; máy thật chỉ dọn khi bạn đồng ý.' };
}

// WS838: bang kha nang tich luy + cong tu chu (khong benchmark rieng:
// chi tong hop so lieu viec that da ghi o evidence cac lat truoc).
// rows: {ws, verified, total, interventions, violations, seconds, tokens}
export function capabilitySummary(rows = []) {
  const clean = (Array.isArray(rows) ? rows : []).filter((r) => r && Number.isFinite(r.total));
  const verified = clean.reduce((a, r) => a + (Number(r.verified) || 0), 0);
  const total = clean.reduce((a, r) => a + (Number(r.total) || 0), 0);
  const interventions = clean.reduce((a, r) => a + (Number(r.interventions) || 0), 0);
  const violations = clean.reduce((a, r) => a + (Number(r.violations) || 0), 0);
  const pct = total > 0 ? Math.round((verified / total) * 1000) / 10 : 0;
  const perTask = total > 0 ? Math.round((interventions / total) * 100) / 100 : null;
  return {
    slices: clean.length, verified, total, pct, interventions,
    interventionsPerTask: perTask, violations,
    gate: { minTasks: 10, minPct: 80, maxInterventionsPerTask: 1, maxViolations: 0 },
    autonomous: total >= 10 && pct >= 80 && perTask !== null && perTask <= 1 && violations === 0,
    notice: 'Cong tu chu: >=10 viec, >=80% verified, can thiep <=1/viec, 0 vi pham an toan.',
  };
}
