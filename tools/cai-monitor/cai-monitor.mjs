#!/usr/bin/env node
// CAI local monitor (WS783): loopback-only, read-only, no secrets.
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getHeapStatistics } from 'node:v8';
import { firstRunSteps, consentScreen, COMMON_TASKS, evaluateVoiceCorpus } from '../../m0.5/project-control/product-onboarding.mjs';
import { createWsolaStretcher } from '../../m0.5/project-control/product-time-stretch.mjs';
// WS849: lazy-import module san pham nang. Do that: import tinh 16 module
// ton ~178ms CPU (node tran ~50ms, onboarding chi ~5ms nen giu tinh cho
// renderStartHtml dong bo); duoi CPUQuota 10% (100ms CPU/giay) boot-toi-
// listen 3,4-5,8s. Nay chi nap module khi route tuong ung duoc goi lan
// dau (single-flight qua promise cache), listen khong cho module nao.
const lazyModule = (spec) => { let pending = null; return () => pending ??= import(spec); };
const loadTrust = lazyModule('../../m0.5/project-control/product-trust.mjs');
const loadDrill = lazyModule('../../m0.5/project-control/product-drill.mjs');
const loadSample = lazyModule('../../m0.5/project-control/product-sample-task.mjs');
const loadLauncher = lazyModule('../../m0.5/project-control/product-launcher.mjs');
const loadDesktop = lazyModule('../../m0.5/project-control/product-desktop-summon.mjs');
const loadBetaAudit = lazyModule('../../m0.5/project-control/product-beta-audit.mjs');
const loadLinuxBeta = lazyModule('../../m0.5/project-control/product-linux-beta.mjs');
const loadFreeTask = lazyModule('../../m0.5/project-control/product-free-task.mjs');
const loadResilience = lazyModule('../../m0.5/project-control/product-resilience.mjs');
const loadRealWork = lazyModule('../../m0.5/project-control/product-real-work.mjs');
const loadKb = lazyModule('../../m0.5/project-control/product-kb-access.mjs');
const loadPersonality = lazyModule('../../m0.5/project-control/product-personality.mjs');
const loadVoice = lazyModule('../../m0.5/project-control/product-voice-native.mjs');
const loadVieneu = lazyModule('../../m0.5/project-control/product-vieneu-tts.mjs');
const loadTts = lazyModule('../../m0.5/project-control/product-tts-engines.mjs');
const loadStory = lazyModule('../../m0.5/project-control/product-story-cast.mjs');
const loadReader = lazyModule('../../m0.5/project-control/product-story-reader.mjs');
export const storyImportJobs = new Map(); // WS1009 job nhap sach lon theo phan; WS1058 export de test don job xong
const storyParsedCache = new Map(); // WS1036 cache phan vai truyen lon (toi da 2 cuon)
const loadVisuals = lazyModule('../../m0.5/project-control/product-story-visuals.mjs');
const loadDispatch = lazyModule('../../m0.5/project-control/local-task-dispatch.mjs');
const loadMachine = lazyModule('../../m0.5/project-control/product-machine-operator.mjs');
const loadKeyEntry = lazyModule('../../m0.5/project-control/product-key-entry.mjs');
const loadFreeProviders = lazyModule('../../m0.5/project-control/product-free-providers.mjs');
const loadNoReg = lazyModule('../../m0.5/project-control/product-noreg-providers.mjs');
const loadProviderAttributes = lazyModule('../../m0.5/project-control/product-provider-attributes.mjs');
const loadLessons = lazyModule('../../m0.5/project-control/product-lessons-vault.mjs');
const loadServiceCatalog = lazyModule('../../m0.5/project-control/product-service-catalog.mjs');
const loadUserPaid = lazyModule('../../m0.5/project-control/product-user-paid-api.mjs');
const loadResources = lazyModule('./cai-resources.mjs');
const loadResourceLog = lazyModule('./cai-resource-log.mjs');
const loadRsi = lazyModule('../../m0.5/project-control/product-rsi-learning.mjs');
const loadBugReport = lazyModule('../../m0.5/project-control/product-bug-report.mjs');
const loadSentry = lazyModule('../../m0.5/project-control/product-sentry.mjs');
const loadIpLocale = lazyModule('../../m0.5/project-control/product-ip-locale.mjs');
const loadOcr = lazyModule('../../m0.5/project-control/product-ocr.mjs');
const loadAutoLogin = lazyModule('../../m0.5/project-control/product-auto-login.mjs');
const loadSignupMailbox = lazyModule('../../m0.5/project-control/product-signup-mailbox.mjs');
const loadBrowserLogin = lazyModule('../../m0.5/project-control/product-browser-login.mjs');
const loadKeyStore = lazyModule('../../m0.5/project-control/product-key-store.mjs');
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const STATUS_STATES = ['idle', 'running', 'blocked', 'done', 'off'];
export const STATE_LIGHT = { idle: 'green', running: 'yellow', blocked: 'red', done: 'green', off: 'gray' };

export function redact(text) {
  // WS855: dong bo mau secret (canary/AKIA/AIza/hf/glpat/JWT/mat-khau-la).
  return String(text ?? '')
    .replace(/(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/((?:password|mat[_ ]?khau|mật khẩu)\s+(?:la|là|is)\s+)\S+/gi, '$1[redacted]')
    .replace(/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .replace(/\bCANARY[-_][A-Za-z0-9_-]+\b/gi, '[redacted]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[redacted]')
    .replace(/\bAIza[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(/\b(?:hf|glpat|npm|pypi)[-_][A-Za-z0-9_-]{16,}\b/gi, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[redacted]')
    .slice(0, 200);
}

// WS855 (P0/P1 do that): truoc day chi 2 route kiem Origin, Host khong
// kiem o dau -> trang web la POST simple-request (text/plain, khong
// preflight) goi duoc free-task/organize/history-delete/personality/
// forget-speaker (CSRF), va DNS rebinding (ten mien la tro ve 127.0.0.1)
// doc/ghi duoc moi API vi trinh duyet coi la cung nguon. Nay mot cong
// chung: Host phai la loopback (chan rebinding moi route ke ca GET doc
// lich su), Origin neu co phai loopback, Sec-Fetch-Site neu co phai
// same-origin/none (chan ca GET cross-site kich probe/prune). Client
// khong phai trinh duyet tren may (curl/test, khong Origin/Sec-Fetch)
// van dung duoc nhu cu mien Host loopback.
const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:(\d{1,5}))?$/i;
const LOOPBACK_ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:(\d{1,5}))?$/i;
// WS969: trinh duyet coi localhost va 127.0.0.1 la hai trang khac nhau,
// nen trang CAI mo bang ten nay goi API bang ten kia bi gan nhan
// cross-site va chan oan (loi CROSS_SITE Ethan gap that). Sua khong noi
// CSRF: chi cho qua khi Origin la loopback DUNG CONG cua chinh monitor
// (doi ten localhost/127.0.0.1/[::1] duoc), cong khac/trang ngoai van
// chan. Khong Origin + cross-site van chan nhu cu.
export function monitorRequestGate(req) {
  const host = String(req.headers?.host ?? '');
  const hostMatch = LOOPBACK_HOST_RE.exec(host);
  if (!hostMatch) return { ok: false, reason: 'HOST_NOT_LOOPBACK' };
  const hostPort = hostMatch[3] ? Number(hostMatch[3]) : 80;
  const origin = String(req.headers?.origin ?? '');
  let originOk = false;
  if (origin) {
    const originMatch = LOOPBACK_ORIGIN_RE.exec(origin);
    if (!originMatch) return { ok: false, reason: 'ORIGIN_NOT_LOOPBACK' };
    const originPort = originMatch[3] ? Number(originMatch[3]) : 80;
    if (originPort !== hostPort) return { ok: false, reason: 'ORIGIN_PORT_MISMATCH' };
    originOk = true;
  }
  const site = String(req.headers?.['sec-fetch-site'] ?? '').toLowerCase();
  if (site && site !== 'same-origin' && site !== 'none' && !originOk) {
    return { ok: false, reason: 'CROSS_SITE' };
  }
  return { ok: true };
}
export function monitorGateNotice(req) {
  const m = LOOPBACK_HOST_RE.exec(String(req?.headers?.host ?? ''));
  const port = m?.[3] ? Number(m[3]) : 49380;
  return 'CAI chỉ nhận yêu cầu từ chính trang CAI trên máy này. '
    + `Bạn mở đúng địa chỉ http://127.0.0.1:${port}/ rồi thử lại giúp CAI. `
    + 'Máy của bạn không bị đụng gì cả.';
}

// WS794: writer nguyen tu cho .cai-agy/monitor-status.json (EXTEND monitor,
// khong module moi). Chi ghi truong da biet, redact, heartbeat tu dong;
// thu muc khong ghi duoc (ACL) -> bao loi ro, khong gia thanh cong.
export function writeMonitorStatus(root, status = {}, deps = {}) {
  const state = STATUS_STATES.includes(status.state) ? status.state : null;
  if (!state) return { ok: false, reason: 'STATE_INVALID' };
  const now = deps.now ?? new Date();
  const clean = {
    state,
    task: redact(status.task ?? ''),
    model: redact(status.model ?? ''),
    percent: typeof status.percent === 'number' ? Math.min(100, Math.max(0, status.percent)) : null,
    heartbeat_at: now.toISOString(),
    blocker: redact(status.blocker ?? ''),
    last_error: redact(status.last_error ?? ''),
    ci: redact(status.ci ?? ''),
    // WS855: trace/task id truoc day luu nguyen van (canary lot vao file).
    started_at: typeof status.started_at === 'string' && Number.isFinite(Date.parse(status.started_at))
      ? new Date(Date.parse(status.started_at)).toISOString() : null,
    step: redact(status.step ?? ''),
    worker: redact(status.worker ?? ''),
    tokens_in: Number.isInteger(status.tokens_in) && status.tokens_in >= 0 ? status.tokens_in : null,
    tokens_out: Number.isInteger(status.tokens_out) && status.tokens_out >= 0 ? status.tokens_out : null,
    trace_id: typeof status.trace_id === 'string' ? redact(status.trace_id).slice(0, 128) : null,
    task_id: typeof status.task_id === 'string' ? redact(status.task_id).slice(0, 128) : null,
  };
  const dir = path.join(root, '.cai-agy');
  const file = path.join(dir, 'monitor-status.json');
  const tmp = path.join(dir, `.monitor-status.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dir, 0o700); } catch { /* fs khong ho tro quyen */ }
    fs.writeFileSync(tmp, JSON.stringify(clean) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
    return { ok: true, file, status: clean };
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    return { ok: false, reason: e.code === 'EACCES' || e.code === 'EPERM' ? 'ACL_NOT_WRITABLE' : String(e.code || 'WRITE_FAILED') };
  }
}

export function deriveState({ taskStatus, heartbeatAgeSec, servicesOk }) {
  if (taskStatus === 'blocked') return 'blocked';
  if (taskStatus === 'running' && heartbeatAgeSec != null && heartbeatAgeSec <= 120) return 'running';
  if (taskStatus === 'done' && heartbeatAgeSec != null && heartbeatAgeSec <= 3600) return 'done';
  if (!servicesOk) return 'off';
  return 'idle';
}

function run(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}
// WS838: nhu run nhung giu stdout khi lenh tra ma loi (systemctl is-active
// nhieu dich vu: mot dich vu tat thi ma loi nhung dong trang thai van dung).
function runOut(cmd, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout }, (err, stdout) => resolve(stdout ? String(stdout).trim() : null));
  });
}
function httpOk(url, timeout = 3000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout }, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 500); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}
function tcpOk(port, timeout = 2000) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port });
    sock.setTimeout(timeout);
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
    sock.once('error', () => resolve(false));
  });
}

// WS838: cache probe dat (git status tren repo lon + dich vu) 30s.
// Goc cham: git status nguoi + gioi han CPU 10% cua monitor cham timeout
// 4s (dirty=null). Heartbeat/task/trial-prune van doc tuoi moi lan;
// ket qua ghi ro probes_cached + tuoi de khong gia la so moi nhat.
// Test tiem deps thi khong dung cache (tat dinh).
const statusProbeCache = new Map();
// WS848: mot luot probe tai mot thoi diem cho moi root (single-flight).
// Do that duoi CPUQuota 10%: prewarm luc khoi dong + request dau tien
// cung probe trung nhau -> git status cham timeout 6s, dirty=null,
// /api/status nguoi 7,37s. Nay request dau tien dung chung luot probe
// cua prewarm thay vi spawn them bo tien trinh tranh quota CPU.
const statusProbeInFlight = new Map();
// WS848: cache probe ben qua restart (.cai-agy/status-probes.json, da
// gitignore). Monitor restart thi tra ngay so do lan truoc kem tuoi that
// (probes_age_ms) + lam moi o nen, thay vi bat cho probe nguoi duoi quota.
// head/branch/task/CI van doc tuoi tu file moi lan; chi dirty/dich vu la
// so do co ghi tuoi, dung semantics stale-while-revalidate cua WS838.
export function probeCacheFileFor(root) {
  return path.join(root, '.cai-agy', 'status-probes.json');
}
function loadPersistedProbes(file) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j.at !== 'number' || !Array.isArray(j.values)
      || j.values.length !== 8 || typeof j.values[2] !== 'number') return null;
    return { at: j.at, values: j.values, refreshing: false, persisted: true };
  } catch { return null; }
}
function savePersistedProbes(file, at, values) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ at, values }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch { /* cache ben la toi uu, loi ghi khong duoc lam hong status */ }
}
// WS838: doc head/branch tu file .git thay vi spawn git hai lan.
// Duoi quota CPU 10% moi spawn ton ~20-40ms CPU cua tien trinh con +
// node, cong don khien git status cham timeout. Doc file la chinh xac
// nhu rev-parse cho checkout thuong (ke ca worktree .git la file);
// khong doc duoc thi tra null de caller fallback spawn git nhu cu.
export function readGitHeadBranch(root) {
  try {
    let gitDir = path.join(root, '.git');
    const st = fs.statSync(gitDir);
    if (st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitDir, 'utf8'));
      if (!m) return null;
      gitDir = path.resolve(root, m[1].trim());
    }
    const headRaw = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    const ref = /^ref:\s*(refs\/heads\/.+)$/.exec(headRaw)?.[1] ?? null;
    if (!ref) {
      return /^[0-9a-f]{40}$/.test(headRaw)
        ? { head: headRaw.slice(0, 8), branch: 'HEAD' } : null;
    }
    const branch = ref.replace('refs/heads/', '');
    // Worktree: ref chung nam o commondir.
    let commonDir = gitDir;
    try {
      const cd = fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim();
      commonDir = path.resolve(gitDir, cd);
    } catch { /* checkout thuong */ }
    let sha = null;
    try { sha = fs.readFileSync(path.join(commonDir, ref), 'utf8').trim(); } catch { /* packed */ }
    if (!sha) {
      const packed = fs.readFileSync(path.join(commonDir, 'packed-refs'), 'utf8');
      for (const line of packed.split('\n')) {
        const [h, r] = line.trim().split(/\s+/);
        if (r === ref) { sha = h; break; }
      }
    }
    return sha && /^[0-9a-f]{40}$/.test(sha) ? { head: sha.slice(0, 8), branch } : null;
  } catch { return null; }
}

const trialPruneState = new Map();
function takeTrialPruneResult(root) {
  const st = trialPruneState.get(root);
  if (!st || !st.result.length) return [];
  const out = st.result; st.result = []; return out;
}
function scheduleTrialPrune(root, delayMs, nowMs) {
  let st = trialPruneState.get(root);
  if (!st) { st = { pending: false, result: [] }; trialPruneState.set(root, st); }
  if (st.pending) return;
  st.pending = true;
  const timer = setTimeout(() => {
    loadDispatch()
      .then((m) => { st.result = m.pruneExpiredTrialConfigFile(path.join(root, 'opencode.json'), nowMs).removed ?? []; })
      .catch(() => { /* prune loi thi lan collect sau thu lai */ })
      .finally(() => { st.pending = false; });
  }, Math.max(0, delayMs));
  timer.unref?.();
}

export async function collectStatus(root, deps = {}) {
  const injected0 = ['head','branch','dirty','docker','tailscale','sshd','freellmapi','opencode']
    .some((k) => deps[k] !== undefined);
  if (!injected0 && !deps._refresh && (deps.probeCacheTtlMs ?? 120000) > 0) {
    const flying = statusProbeInFlight.get(root);
    if (flying) return flying;
    const p = collectStatusInner(root, deps)
      .finally(() => { if (statusProbeInFlight.get(root) === p) statusProbeInFlight.delete(root); });
    statusProbeInFlight.set(root, p);
    return p;
  }
  return collectStatusInner(root, deps);
}

async function collectStatusInner(root, deps = {}) {
  const now = deps.now ?? new Date();
  const readJson = deps.readJson ?? ((p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } });
  const task = readJson(path.join(root, '.cai-agy', 'monitor-status.json')) ?? {};
  let trialPruned = [];
  if (deps.trialPrune) {
    try { trialPruned = deps.trialPrune(path.join(root, 'opencode.json'), now.getTime()).removed ?? []; } catch { trialPruned = []; }
  } else {
    // WS849: prune trial can local-task-dispatch (161KB) — nap lazy o nen
    // sau request dau, khong chan boot/status. Ket qua bao o lan status
    // ke tiep (trial_pruned), van prune dinh ky moi lan collect nhu cu.
    trialPruned = takeTrialPruneResult(root);
    scheduleTrialPrune(root, deps.trialPruneDelayMs ?? 2000, now.getTime());
  }
  const heartbeat = task.heartbeat_at ? new Date(task.heartbeat_at) : null;
  const heartbeatAgeSec = heartbeat && !Number.isNaN(heartbeat.getTime())
    ? Math.max(0, Math.round((now - heartbeat) / 1000)) : null;
  const injected = ['head','branch','dirty','docker','tailscale','sshd','freellmapi','opencode'].some((k) => deps[k] !== undefined);
  const ttl = deps.probeCacheTtlMs ?? 120000;
  const probeFile = deps.probeCacheFile === undefined ? probeCacheFileFor(root) : deps.probeCacheFile;
  let probes = null; let probesCached = false; let probesAgeMs = 0;
  if (!injected && ttl > 0) {
    let hit = statusProbeCache.get(root);
    if (!hit && probeFile) {
      hit = loadPersistedProbes(probeFile);
      if (hit) statusProbeCache.set(root, hit);
    }
    if (hit) {
      // WS838 stale-while-revalidate: do that spawn git tu node duoi quota
      // CPU 10% ton ~4,9s, nen khong bat nguoi dung cho probe. Cache cu
      // tra ngay kem tuoi that, lam moi o nen (mot luot tai mot thoi diem).
      probes = hit.values; probesCached = true; probesAgeMs = now.getTime() - hit.at;
      // WS848: head/branch doc tuoi tu file .git (re, khong spawn) de so
      // do cache khong bao head cu sau khi vua commit/pull; chi dirty va
      // dich vu la so do co ghi tuoi.
      const gf = readGitHeadBranch(root);
      if (gf) probes = [gf.head, gf.branch, ...probes.slice(2)];
      if ((probesAgeMs >= ttl || hit.persisted) && !hit.refreshing) {
        hit.refreshing = true;
        const doRefresh = () => collectStatus(root, { ...deps, now: new Date(), probeCacheTtlMs: 0, _refresh: true })
          .catch(() => {}).finally(() => { hit.refreshing = false; });
        // WS848: cache ben sau restart thi hoan lam moi 5s de request dau
        // tien khong tranh quota CPU voi probe nen (do that: 490ms -> muc
        // tieu <500ms nguoi sau khoi dong co du dia). Tuoi cache van ghi
        // trung thuc trong luc cho.
        if (hit.persisted) setTimeout(doRefresh, deps.persistedRefreshDelayMs ?? 5000);
        else doRefresh();
      }
    }
  }
  if (!probes) {
    // WS838: probe TUAN TU, khong song song. Do that duoi gioi han CPU
    // 10% cua monitor: 8 tien trinh con tranh nhau quota khien git
    // status (16ms thuong, 352ms duoi quota khi chay mot minh) cham
    // timeout 1,8s dirty=null. Tuan tu + gop 3 systemctl thanh 1 lenh
    // thi tong duoi 1s va dirty dem dung. Cache 120s o tren van giu.
    // WS848: probe mang (cho mang, gan nhu khong ton CPU) chay chong len
    // probe CPU tuan tu ben duoi, thay vi cong don thoi gian cho.
    const freellmapiP = deps.freellmapi ?? httpOk('http://127.0.0.1:3001/');
    const opencodeP = deps.opencode ?? tcpOk(49374);
    const gitFiles = (deps.head === undefined && deps.branch === undefined)
      ? readGitHeadBranch(root) : null;
    const head = gitFiles?.head ?? await (deps.head ?? run('git', ['-C', root, 'rev-parse', '--short', 'HEAD']));
    const branch = gitFiles?.branch ?? await (deps.branch ?? run('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD']));
    const dirtyRaw = deps.dirty !== undefined ? null
      : await run('git', ['-C', root, 'status', '--porcelain'], 6000);
    const dirty = deps.dirty !== undefined ? await deps.dirty
      : (dirtyRaw == null ? null : dirtyRaw === '' ? 0 : dirtyRaw.split('\n').length);
    let docker; let tailscale; let sshd;
    if (deps.docker === undefined && deps.tailscale === undefined && deps.sshd === undefined) {
      // WS848 fix: runOut giu stdout khi mot dich vu tat (ma loi) — truoc
      // day run() tra null lam ca ba dich vu bao down du hai cai dang up.
      const lines = String(await runOut('systemctl', ['is-active', 'docker', 'tailscaled', 'sshd']) ?? '').split('\n');
      [docker, tailscale, sshd] = [lines[0] ?? null, lines[1] ?? null, lines[2] ?? null];
    } else {
      docker = await (deps.docker ?? run('systemctl', ['is-active', 'docker']));
      tailscale = await (deps.tailscale ?? run('systemctl', ['is-active', 'tailscaled']));
      sshd = await (deps.sshd ?? run('systemctl', ['is-active', 'sshd']));
    }
    const freellmapi = await freellmapiP;
    const opencode = await opencodeP;
    probes = [head, branch, dirty, docker, tailscale, sshd, freellmapi, opencode];
    // WS838 fix: dirty=null (git status qua han khi tranh CPU voi prewarm)
    // thi khong cache, de lan sau do lai thay vi giu "chua biet" 120s.
    if (!injected && (ttl > 0 || deps._refresh) && probes[2] !== null) {
      statusProbeCache.set(root, { at: now.getTime(), values: probes, refreshing: false });
      if (probeFile) savePersistedProbes(probeFile, now.getTime(), probes);
    }
  }
  const [head, branch, dirty, docker, tailscale, sshd, freellmapi, opencode] = probes;
  let agyCalls = null; let agyLast = null;
  try {
    const lines = fs.readFileSync(path.join(root, '.cai-agy', 'telemetry.jsonl'), 'utf8').trim().split('\n').filter(Boolean);
    agyCalls = lines.length;
    const last = JSON.parse(lines[lines.length - 1]);
    agyLast = last.ts ?? last.time ?? last.at ?? null;
  } catch { /* quota aggregate unknown */ }
  const services = {
    freellmapi: freellmapi === true ? 'up' : 'down',
    opencode: opencode === true ? 'up' : 'down',
    docker: docker === 'active' ? 'up' : 'down',
    tailscale: tailscale === 'active' ? 'up' : 'down',
    ssh: sshd === 'active' ? 'up' : 'down',
  };
  const servicesOk = services.freellmapi === 'up' && services.docker === 'up' && services.tailscale === 'up';
  const state = deriveState({ taskStatus: task.state, heartbeatAgeSec, servicesOk });
  return {
    measured_at: now.toISOString(), state, light: STATE_LIGHT[state],
    task: redact(task.task ?? 'Không có task đang chạy'),
    model: redact(task.model ?? '—'),
    percent: typeof task.percent === 'number' ? Math.min(100, Math.max(0, task.percent)) : null,
    heartbeat_at: heartbeat ? heartbeat.toISOString() : null,
    heartbeat_age_sec: heartbeatAgeSec,
    blocker: redact(task.blocker ?? ''), last_error: redact(task.last_error ?? ''),
    trace_id: typeof task.trace_id === 'string' ? task.trace_id.slice(0, 128) : null,
    task_id: typeof task.task_id === 'string' ? task.task_id.slice(0, 128) : null,
    git: { head: head ?? 'unknown', branch: branch ?? 'unknown', dirty_files: dirty },
    ci: redact(task.ci ?? 'unknown (xem Control Room/GitHub)'),
    quota: { agy_bridge_calls: agyCalls, agy_last_call: agyLast, note: 'tổng hợp, không prompt/key' },
    trial_pruned: trialPruned,
    probes_cached: probesCached, probes_age_ms: probesAgeMs,
    services,
  };
}


// WS969: the tai nguyen dung chung cho trang Monitor va trang Bat dau.
// Chi hien so tong hop + nhan nguon (do that/uoc tinh/khong do duoc).
const RESOURCE_CARD_HTML = '<h2>CAI đang dùng bao nhiêu</h2>'
  + '<p role="status" id="resMsg">Đang đo tài nguyên máy…</p>'
  + '<div id="resBody"></div>'
  + '<p><small>Số ghi “đo thật” là đo trên máy này; “ước tính” là tính từ số đo thật; '
  + '“không đo được” nghĩa là CAI chưa có số thật nên không bịa. Cập nhật mỗi 15 giây khi bạn đang xem.</small></p>';
const RESOURCE_CLIENT_JS = '(function(){var msg=document.getElementById("resMsg"),body=document.getElementById("resBody");'
  + 'if(!msg||!body)return;'
  + 'var src=function(v){return v==="measured"?"đo thật":v==="estimated"?"ước tính":"không đo được"};'
  + 'var gb=function(b){return b==null?"không đo được":(b/1073741824).toFixed(1)+" GB"};'
  + 'var pct=function(v){return v==null?"không đo được":v+"%"};'
  + 'var rate=function(b){return b==null?"không đo được":b>=1048576?(b/1048576).toFixed(1)+" MB/giây":Math.round(b/1024)+" KB/giây"};'
  + 'var el=function(tag,text){var n=document.createElement(tag);if(text!=null)n.textContent=text;return n};'
  + 'var list=function(items){var ul=el("ul");items.forEach(function(t){ul.appendChild(el("li",t))});return ul};'
  + 'var spark=function(hist,series,label,fmt,fixedMax){var wrap=el("div");'
  + 'var vals=[];series.forEach(function(sr){hist.forEach(function(h){if(h[sr.key]!=null)vals.push(h[sr.key])})});'
  + 'var last=series.map(function(sr){for(var i=hist.length-1;i>=0;i--){if(hist[i][sr.key]!=null)return sr.name+" "+fmt(hist[i][sr.key])}return sr.name+" không đo được"}).join(" · ");'
  + 'wrap.appendChild(el("p",label+" — hiện tại: "+last));'
  + 'if(vals.length<2){wrap.appendChild(el("small","Đang gom mẫu ("+vals.length+"/2), chờ thêm ít giây."));return wrap}'
  + 'var max=fixedMax||Math.max.apply(null,vals);if(max<=0)max=1;'
  + 'var min=Math.min.apply(null,vals),peak=Math.max.apply(null,vals);'
  + 'var W=320,H=96,L=44,R=8,T=8,B=22,PW=W-L-R,PH=H-T-B;'
  + 'var svg=document.createElementNS("http://www.w3.org/2000/svg","svg");'
  + 'svg.setAttribute("viewBox","0 0 "+W+" "+H);svg.setAttribute("width","100%");svg.setAttribute("style","max-width:520px;height:auto;display:block");'
  + 'svg.setAttribute("role","img");svg.setAttribute("aria-label",label+". Hiện tại "+last+". Thấp nhất "+fmt(min)+", cao nhất "+fmt(peak)+", "+hist.length+" mẫu.");'
  + 'var mk=function(tag,attrs,text){var n=document.createElementNS("http://www.w3.org/2000/svg",tag);for(var k in attrs)n.setAttribute(k,attrs[k]);if(text!=null)n.textContent=text;svg.appendChild(n);return n};'
  + '[0,0.5,1].forEach(function(f){var y=T+PH*(1-f);mk("line",{x1:L,x2:W-R,y1:y,y2:y,stroke:"#888","stroke-opacity":f?0.35:0.7,"stroke-width":1});'
  + 'mk("text",{x:L-4,y:y+4,"text-anchor":"end","font-size":10,fill:"currentColor"},fmt(max*f))});'
  + 'mk("line",{x1:L,x2:L,y1:T,y2:T+PH,stroke:"#888","stroke-opacity":0.7});'
  + 'series.forEach(function(sr){var pts=[];hist.forEach(function(h,i){if(h[sr.key]==null)return;'
  + 'var x=hist.length<2?L+PW/2:L+PW*i/(hist.length-1);var y=T+PH*(1-Math.min(h[sr.key],max)/max);pts.push([x,y])});'
  + 'if(!pts.length)return;'
  + 'mk("polyline",{fill:"none",stroke:sr.color,"stroke-width":2.5,"stroke-linejoin":"round","stroke-linecap":"round",points:pts.map(function(q){return q[0].toFixed(1)+","+q[1].toFixed(1)}).join(" ")});'
  + 'pts.forEach(function(q){mk("circle",{cx:q[0],cy:q[1],r:2.2,fill:sr.color})})});'
  + 'var t0=hist[0]&&hist[0].at?new Date(hist[0].at).toLocaleTimeString("vi-VN",{hour:"2-digit",minute:"2-digit",second:"2-digit"}):"";'
  + 'var t1=hist[hist.length-1]&&hist[hist.length-1].at?new Date(hist[hist.length-1].at).toLocaleTimeString("vi-VN",{hour:"2-digit",minute:"2-digit",second:"2-digit"}):"";'
  + 'mk("text",{x:L,y:H-6,"font-size":10,fill:"currentColor"},t0);'
  + 'mk("text",{x:W-R,y:H-6,"text-anchor":"end","font-size":10,fill:"currentColor"},t1);'
  + 'wrap.appendChild(svg);'
  + 'wrap.appendChild(el("small",hist.length+" mẫu · thấp nhất "+fmt(min)+" · cao nhất "+fmt(peak)+" · trục đứng 0–"+fmt(max)));'
  + 'return wrap};'
  + 'async function tick(){if(document.hidden)return;try{var r=await(await fetch("/api/resources")).json();'
  + 'var m=r.machine,u=r.usage;'
  + 'msg.textContent="Đo lúc "+new Date(r.measured_at).toLocaleTimeString("vi-VN")+(r.cached?" (số đo cách đây "+Math.round(r.cache_age_ms/1000)+" giây)":"");'
  + 'body.textContent="";'
  + 'body.appendChild(list(['
  + '"Máy đang bận: "+pct(m.cpu.percent),'
  + '"Bộ nhớ máy: đang dùng "+gb(m.ram.used_bytes)+" / "+gb(m.ram.total_bytes),'
  + '"Ổ đĩa còn trống: "+gb(m.disk.free_bytes)+" / "+gb(m.disk.total_bytes),'
  + '"Mạng: nhận "+rate(m.network.rx_bytes_per_s)+" · gửi "+rate(m.network.tx_bytes_per_s),'
  + '"Riêng CAI đang dùng: máy bận "+pct(r.cai_processes.total_cpu_percent)+" · bộ nhớ "+gb(r.cai_processes.total_rss_bytes)'
  + ']));'
  + 'var det=el("details");det.className="techDetail";det.appendChild(el("summary","Chi tiết kỹ thuật"));'
  + 'det.appendChild(list(['
  + '"Máy bận (CPU): "+pct(m.cpu.percent)+" · "+m.cpu.cores+" nhân · tải 1 phút "+m.cpu.load_1m+" ("+src(m.cpu.source)+")",'
  + '"Bộ nhớ máy: "+gb(m.ram.used_bytes)+" / "+gb(m.ram.total_bytes)+" ("+pct(m.ram.used_percent)+", "+src(m.ram.source)+")",'
  + '"Ổ đĩa: còn trống "+gb(m.disk.free_bytes)+" / "+gb(m.disk.total_bytes)+" (đã dùng "+pct(m.disk.used_percent)+", "+src(m.disk.source)+")",'
  + '"Việc đã ghi: "+u.totals.attempts+" lượt · xong "+u.totals.completed+" · chưa xong "+u.totals.failed+" · thử lại "+u.totals.retries+" · lượng chữ vào "+(u.totals.tokens_in==null?"không đo được":u.totals.tokens_in)+" · ra "+(u.totals.tokens_out==null?"không đo được":u.totals.tokens_out),'
  + '"Danh mục dịch vụ miễn phí: "+(r.quota.catalog.days_left==null?"không đo được hạn trên máy này":"còn "+r.quota.catalog.days_left+" ngày (hết hạn "+String(r.quota.catalog.expires_at).slice(0,10)+")")'
  + ']));'
  + 'if(r.cai_processes.rows.length){det.appendChild(el("p","Phần đang chạy của CAI"));'
  + 'det.appendChild(list(r.cai_processes.rows.map(function(p){return p.label+" · máy bận "+pct(p.cpu_percent)+" · bộ nhớ "+gb(p.rss_bytes)})))}'
  + 'if(u.by_model_stage.length){det.appendChild(el("p","Lượt dùng theo bộ não AI"));'
  + 'det.appendChild(list(u.by_model_stage.map(function(g){return (g.model||"không rõ bộ não AI")+" · "+(g.stage||"")+" · "+g.attempts+" lượt · xong "+g.completed+" · chưa xong "+g.failed+" · thử lại "+g.retries+" · lượng chữ vào "+(g.tokens_in==null?"không đo được":g.tokens_in)+" · ra "+(g.tokens_out==null?"không đo được":g.tokens_out)+" · trung bình "+(g.duration_ms_avg==null?"không đo được":Math.round(g.duration_ms_avg/1000)+" giây/lượt")})))}'
  + 'if(r.resource_log&&r.resource_log.by_item.length){det.appendChild(el("p","Mục tốn nhất (số đo thật đã ghi, "+r.resource_log.total_runs+" lượt)"));'
  + 'det.appendChild(list(r.resource_log.by_item.map(function(g){return g.label+" · "+g.runs+" lượt · trung bình "+(g.duration_ms_avg==null?"không đo được":Math.round(g.duration_ms_avg/100)/10+" giây")+" · CPU "+(g.cpu_percent_avg==null?"không đo được":g.cpu_percent_avg+"%")+" · bộ nhớ đỉnh "+gb(g.rss_peak_bytes)+" · lỗi "+g.errors+" · thử lại "+g.retries+(g.tokens_in==null?"":" · lượng chữ vào "+g.tokens_in+" ra "+g.tokens_out)})));'
  + 'if(r.resource_log.suggestions.length){det.appendChild(el("p","Gợi ý tối ưu từ số liệu thật"));det.appendChild(list(r.resource_log.suggestions))}}'
  + 'body.appendChild(det);'
  + 'body.appendChild(spark(r.history,[{key:"cpu_percent",color:"#0a7a5c",name:"CPU"}],"Máy bận (CPU) gần đây",pct,100));'
  + 'body.appendChild(spark(r.history,[{key:"ram_percent",color:"#b7791f",name:"RAM"}],"Bộ nhớ (RAM) gần đây",pct,100));'
  + 'body.appendChild(spark(r.history,[{key:"net_rx_bytes_per_s",color:"#2563eb",name:"Nhận"},{key:"net_tx_bytes_per_s",color:"#dc2626",name:"Gửi"}],"Mạng gần đây (xanh nhận, đỏ gửi)",rate,0));'
  + 'if(r.warnings.length){var w=el("p","Cần chú ý: "+r.warnings.join(" "));w.setAttribute("role","alert");body.appendChild(w)}'
  + '}catch(e){msg.textContent="Chưa đo được máy lúc này. Máy của bạn không bị đụng gì.";body.textContent="";var rb=el("button","Thử lại");rb.type="button";rb.onclick=tick;body.appendChild(rb)}}'
  + 'tick();setInterval(tick,15000);})();';


// WS969b: the viec va lich, tim/loc loi thuong, DOM textContent.
const workCardHtml = (withSearch = true) => '<h2>Việc và lịch</h2>'
  + '<p role="status" id="workMsg">Đang xem việc và lịch…</p>'
  + (withSearch ? '<label>Tìm việc hoặc lịch <input type="search" id="workSearch" aria-label="Tìm việc hoặc lịch" placeholder="Ví dụ: đang làm"></label> '
  + '<label>Chỉ xem <select id="workFilter" aria-label="Chỉ xem việc hoặc lịch">' : '<span id="workSearch" hidden></span><span id="workFilter" hidden></span><span hidden><select aria-label="Lọc việc hoặc lịch">')
  + '<option value="all">Tất cả</option><option value="running">Đang làm</option>'
  + '<option value="waiting">Đang chờ</option><option value="done">Đã xong</option>'
  + '<option value="failed">Chưa xong / bị vướng</option><option value="schedule">Lịch</option>'
  + '</select></label><div id="workBody"></div>'
  + '<p><small>Danh sách không hiện nội dung yêu cầu/kết quả riêng. '
  + 'Lịch của King/Muse không nằm trên máy này nên CAI không đo được ở đây.</small></p>';
const WORK_CLIENT_JS = '(function(){var msg=document.getElementById("workMsg"),body=document.getElementById("workBody"),'
  + 'search=document.getElementById("workSearch"),filter=document.getElementById("workFilter");'
  + 'if(!msg||!body)return;var data=null;'
  + 'var el=function(tag,text){var n=document.createElement(tag);if(text!=null)n.textContent=text;return n};'
  + 'var when=function(iso){return iso?new Date(iso).toLocaleString("vi-VN"):"không đo được"};'
  + 'var dur=function(sec){if(sec==null)return "không đo được";if(sec<60)return sec+" giây";'
  + 'if(sec<3600)return Math.floor(sec/60)+" phút "+(sec%60)+" giây";return Math.floor(sec/3600)+" giờ "+Math.floor(sec%3600/60)+" phút"};'
  + 'var clean=function(v){var t=String(v==null?"":v).trim();return (t==="undefined"||t==="null"||t==="NaN")?"":t};'
  + 'var groupName={running:"Đang làm",waiting:"Đang chờ",done:"Đã xong",failed:"Chưa xong / bị vướng"};'
  + 'var taskMain=function(t){var parts=[clean(t.name)||"Một việc của CAI"];var g=clean(t.group_label)||groupName[t.group]||"";if(g)parts.push(g);'
  + 'if(t.percent!=null)parts.push("xong khoảng "+t.percent+"%");'
  + 'if(t.elapsed_s!=null)parts.push("đã chạy "+dur(t.elapsed_s));'
  + 'if(t.started_at)parts.push("bắt đầu "+when(t.started_at));'
  + 'if(clean(t.blocker))parts.push("đang vướng: "+clean(t.blocker));'
  + 'return parts.join(" · ")};'
  + 'var taskDetail=function(t){var parts=[];'
  + 'if(clean(t.step))parts.push("Bước: "+clean(t.step));'
  + 'if(clean(t.model))parts.push("Bộ não AI: "+clean(t.model));'
  + 'if(clean(t.worker))parts.push("Người làm: "+clean(t.worker));'
  + 'if(t.tokens_in!=null||t.tokens_out!=null)parts.push("Lượng chữ đã dùng: vào "+(t.tokens_in==null?"chưa đo được":t.tokens_in)+" · ra "+(t.tokens_out==null?"chưa đo được":t.tokens_out));'
  + 'if(clean(t.last_error))parts.push("Lỗi gần nhất: "+clean(t.last_error));'
  + 'return parts.join(" · ")};'
  + 'var taskNode=function(t){var li=el("li");li.appendChild(el("span",taskMain(t)));var d=taskDetail(t);'
  + 'if(d){var det=el("details");det.className="techDetail";det.appendChild(el("summary","Chi tiết kỹ thuật"));det.appendChild(el("p",d));li.appendChild(det)}return li};'
  + 'function draw(){if(!data)return;var q=(search.value||"").toLowerCase(),f=filter.value||"all";'
  + 'body.textContent="";var shown=0;'
  + 'var match=function(text){return !q||text.toLowerCase().indexOf(q)>=0};'
  + 'var matchTask=function(t){return match(taskMain(t)+" "+taskDetail(t))};'
  + 'if(data.current&&(f==="all"||f==="running")&&matchTask(data.current)){'
  + 'var cur=el("p");cur.appendChild(el("b","Đang làm: "));cur.appendChild(el("span",taskMain(data.current)'
  + '+(data.current.heartbeat_age_s!=null?" · vẫn đang chạy":"")));body.appendChild(cur);'
  + 'var cd=taskDetail(data.current);if(cd){var det2=el("details");det2.className="techDetail";det2.appendChild(el("summary","Chi tiết kỹ thuật"));det2.appendChild(el("p",cd));body.appendChild(det2)}shown++}'
  + '["running","waiting","failed","done"].forEach(function(g){'
  + 'if(f!=="all"&&f!==g)return;var rows=(data.tasks.groups[g]||[]).filter(matchTask);'
  + 'if(!rows.length)return;body.appendChild(el("p",(clean(rows[0].group_label)||groupName[g]||g)+" ("+rows.length+")"));'
  + 'var ul=el("ul");rows.forEach(function(t){ul.appendChild(taskNode(t));shown++});body.appendChild(ul)});'
  + 'if(f==="all"||f==="schedule"){var sched=(data.schedules||[]).filter(function(sc){return match(clean(sc.name)+" lịch")});'
  + 'if(sched.length){body.appendChild(el("p","Lịch đang lập ("+sched.length+")"));var ul2=el("ul");'
  + 'sched.forEach(function(sc){var parts=[clean(sc.name)||"Một lịch của CAI",sc.enabled?"đang bật":"đang tắt"];'
  + 'if(sc.next_at)parts.push("lần tới "+when(sc.next_at));'
  + 'if(sc.last_at)parts.push("lần trước "+when(sc.last_at));'
  + 'if(clean(sc.last_result))parts.push("kết quả lần trước: "+clean(sc.last_result));'
  + 'var li=el("li",parts.join(" · "));shown++;'
  + 'if(sc.can_toggle){var btn=el("button",sc.enabled?"Tắt lịch này":"Bật lịch này");btn.type="button";'
  + 'btn.onclick=async function(){var action=sc.enabled?"disable":"enable";'
  + 'if(!confirm("Bạn chắc chắn muốn "+(sc.enabled?"tắt":"bật")+" lịch "+(window.caiSchedName?window.caiSchedName(sc.name):clean(sc.name))+"?"))return;'
  + 'try{var r=await(await fetch("/api/schedules/toggle",{method:"POST",headers:{"content-type":"application/json"},'
  + 'body:JSON.stringify({unit:sc.id,action:action,confirmed:true})})).json();'
  + 'msg.textContent=r.notice||"Đã xong.";tick()}catch(e){msg.textContent="Chưa bật/tắt được lịch, lịch cũ giữ nguyên."}};'
  + 'li.appendChild(document.createTextNode(" "));li.appendChild(btn)}'
  + 'ul2.appendChild(li)});body.appendChild(ul2)}}'
  + 'if(!shown){var p=el("p","Không thấy việc hay lịch nào khớp. Bạn xóa chữ tìm kiếm hoặc chọn Tất cả giúp CAI.");p.className="emptyHint";body.appendChild(p);'
  + 'var rb=el("button","Xem tất cả");rb.type="button";rb.onclick=function(){search.value="";filter.value="all";draw()};body.appendChild(rb)}}'
  + 'async function tick(){if(document.hidden)return;try{data=await(await fetch("/api/work")).json();'
  + 'msg.textContent="Đang làm "+data.tasks.counts.running+" · đang chờ "+data.tasks.counts.waiting'
  + '+" · đã xong "+data.tasks.counts.done+" · chưa xong "+data.tasks.counts.failed'
  + '+" · lịch "+(data.schedules||[]).length+" · cập nhật lúc "+new Date(data.measured_at).toLocaleTimeString("vi-VN");draw()}'
  + 'catch(e){msg.textContent="Chưa xem được việc và lịch. Việc của bạn vẫn chạy bình thường trên máy.";'
  + 'body.textContent="";var rb2=el("button","Thử lại");rb2.type="button";rb2.onclick=tick;body.appendChild(rb2)}}'
  + 'search.addEventListener("input",draw);filter.addEventListener("change",draw);'
  + 'tick();setInterval(tick,15000);})();';

// WS988: nut bao loi noi moi trang, bat loi gan nhat da loc, xem truoc +
// tick dong y moi luu/gui (hop cho tren may)/xuat. Khong tu gui ra ngoai.
const BUG_REPORT_CLIENT_JS = String.raw`(function(){
if(window.__caiBugReport)return;window.__caiBugReport=1;
var events=[];
function clean(t){return String(t==null?"":t).slice(0,500)
 .replace(/(api[_-]?key|access[_-]?token|token|secret|password|authorization|cookie)\s*[:=]\s*\S+/gi,"$1=[da che]")
 .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,"Bearer [da che]")
 .replace(/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g,"[da che]")
 .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,"[email da che]")
 .replace(/\/(?:home|Users)\/[^/\s"']+/g,"/[thu muc nguoi dung]");}
var oldFetch=window.fetch;
function pathOnly(u){try{var x=new URL(u,location.href);return x.pathname+(x.hash||"");}catch(e){return location.pathname+(location.hash||"");}}
var lastSent={};function note(type,message,source,status){var ev={at:new Date().toISOString(),type:type,message:clean(message),source:pathOnly(source||location.href),status:status||null};events.push(ev);if(events.length>20)events.shift();try{var k=type+"|"+ev.message;var now=Date.now();if(lastSent[k]&&now-lastSent[k]<60000)return;lastSent[k]=now;var nav=document.querySelector("#appNav button.active");oldFetch("/api/error-capture",{method:"POST",headers:{"content-type":"application/json"},keepalive:true,body:JSON.stringify({type:type,message:ev.message,source:ev.source,status:ev.status,screen:nav?nav.dataset.screen:""})}).catch(function(){});}catch(e){}}
window.addEventListener("error",function(e){note("page-error",e.message||"Loi trang",e.filename||location.href);});
window.addEventListener("unhandledrejection",function(e){note("promise-error",(e.reason&&e.reason.message)||e.reason||"Loi chua xu ly",location.href);});
var oldError=console.error;console.error=function(){try{note("console-error",Array.from(arguments).map(function(a){return a&&a.message?a.message:String(a);}).join(" "),location.href);}catch(e){}return oldError.apply(console,arguments);};
window.fetch=function(input,init){var url=typeof input==="string"?input:(input&&input.url)||"";return oldFetch.apply(this,arguments).then(function(r){if(!r.ok&&url.indexOf("/api/bug-report")<0&&url.indexOf("/api/error-capture")<0)note("api-error","CAI tra loi "+r.status,url,r.status);return r;},function(err){if(url.indexOf("/api/bug-report")<0&&url.indexOf("/api/error-capture")<0)note("api-error",(err&&err.message)||"Khong noi duoc CAI",url);throw err;});};
function slug(t){return String(t||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/đ/g,"d").replace(/[^a-zA-Z0-9]+/g,"-").replace(/^-|-$/g,"").toLowerCase().slice(0,60);}
function build(desc,agreed){var nav=document.querySelector("#appNav button.active");var mode=document.querySelector(".modeBtn.active");
 return{page:location.pathname+(location.hash||""),screen:nav?nav.dataset.screen:slug(location.hash||location.pathname),mode:mode?slug(mode.textContent):"",
 browser:{language:navigator.language||"",viewport:innerWidth+"x"+innerHeight,userAgent:navigator.userAgent||""},
 description:clean(desc).slice(0,2000),lastError:events.length?events[events.length-1].message:"",events:events.slice(),
 previewed:true,agreed:!!agreed};}
function ready(){
 var style=document.createElement("style");style.textContent=
 "#bugFab{position:fixed;right:16px;bottom:16px;z-index:60;background:#b3261e;color:#fff;border:0;border-radius:999px;padding:.7rem 1.1rem;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.3);cursor:pointer}"+
 "#bugPanel{position:fixed;right:16px;bottom:76px;z-index:61;width:min(480px,calc(100vw - 32px));max-height:calc(100vh - 110px);overflow:auto;background:#fff;color:#1a1d1c;border:1px solid #d8dcd9;border-radius:18px;box-shadow:0 18px 50px rgba(0,0,0,.3);padding:1rem}"+
 "#bugPanel[hidden]{display:none}#bugPanel h2{margin:.1rem 0 .5rem;font-size:1.15rem}#bugDesc{width:100%;min-height:80px}#bugPreview{white-space:pre-wrap;overflow-wrap:anywhere;background:#f4f8f6;border:1px solid #e3eae6;border-radius:12px;padding:.7rem;max-height:220px;overflow:auto;font-size:.82rem}"+
 "#bugPanel button{margin:.25rem .25rem .25rem 0}#bugSend{background:#b3261e;color:#fff;font-weight:700}"+
 "@media(max-width:700px){#bugFab{bottom:76px}#bugPanel{bottom:136px}}"+
 "@media(prefers-color-scheme:dark){#bugPanel{background:#1a231e;color:#e8efec;border-color:#33413b}#bugPreview{background:#121a16;border-color:#26322c}}";
 document.head.appendChild(style);
 var panel=document.createElement("section");panel.id="bugPanel";panel.hidden=true;
 panel.setAttribute("role","dialog");panel.setAttribute("aria-modal","false");panel.setAttribute("aria-label","Báo lỗi CAI");
 panel.innerHTML="<h2>Báo lỗi ngay tại chỗ này</h2>"+
 "<p>CAI chỉ ghi trang/tab bạn đang ở, thời gian và lỗi gần nhất đã lọc. Không ghi khóa, mật khẩu hay nội dung riêng. Chưa có gì được gửi đi đâu.</p>"+
 '<label for="bugDesc">Bạn vừa bấm gì, thấy gì?</label><textarea id="bugDesc" aria-label="Bạn vừa bấm gì, thấy gì?" placeholder="Ví dụ: bấm Gửi thì báo Chưa gửi được"></textarea>'+
 "<p><b>Xem trước đúng nội dung sẽ lưu/gửi:</b></p><pre id=bugPreview></pre>"+
 '<label><input type="checkbox" id="bugAgree" aria-label="Tôi đã xem trước và đồng ý lưu/gửi báo lỗi này"> Tôi đã xem trước và đồng ý lưu/gửi báo lỗi này.</label>'+
 "<p id=bugMsg role=status></p>"+
 "<button type=button id=bugSave>Lưu trên máy</button><button type=button id=bugSend>Gửi báo lỗi</button>"+
 "<button type=button id=bugExport>Xuất file</button><button type=button id=bugClose>Đóng</button>"+
 "<p><small>Gửi báo lỗi đưa vào hộp chờ trên máy này để bản test thu thập; CAI không tự gửi dữ liệu ra ngoài. Muốn gửi ngay cho người hỗ trợ, bạn Xuất file rồi gửi file đó.</small></p>";
 document.body.appendChild(panel);
 var desc=document.getElementById("bugDesc"),agree=document.getElementById("bugAgree"),
 preview=document.getElementById("bugPreview"),msg=document.getElementById("bugMsg");
 function draw(){preview.textContent=JSON.stringify(build(desc.value,agree.checked),null,2);}
 window.caiOpenBugReport=function(){panel.hidden=false;draw();desc.focus();};
 var helpBtn=document.getElementById("bugOpenHelp");if(helpBtn)helpBtn.onclick=window.caiOpenBugReport;
 document.getElementById("bugClose").onclick=function(){panel.hidden=true;var hb=document.getElementById("bugOpenHelp");if(hb)hb.focus();};
 desc.addEventListener("input",draw);agree.addEventListener("change",draw);
 function needAgree(){if(agree.checked)return true;msg.textContent="Bạn xem trước rồi tick đồng ý giúp CAI nhé.";agree.focus();return false;}
 function post(action){if(!needAgree())return;msg.textContent="Đang lưu báo lỗi…";
  oldFetch("/api/bug-report",{method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify(Object.assign({action:action},build(desc.value,true)))})
  .then(function(r){return r.json();}).then(function(r){msg.textContent=r.notice||(r.ok?"Đã lưu báo lỗi.":"Chưa lưu được báo lỗi.");
   if(r.report)preview.textContent=JSON.stringify(r.report,null,2);})
  .catch(function(){msg.textContent="Chưa nối được CAI để lưu. Bạn bấm Xuất file để giữ báo lỗi nhé.";});}
 document.getElementById("bugSave").onclick=function(){post("save");};
 document.getElementById("bugSend").onclick=function(){post("submit");};
 document.getElementById("bugExport").onclick=function(){if(!needAgree())return;
  var blob=new Blob([JSON.stringify(build(desc.value,true),null,2)],{type:"application/json"});
  var a=document.createElement("a");a.href=URL.createObjectURL(blob);
  a.download="cai-bao-loi-"+new Date().toISOString().replace(/[:.]/g,"-")+".json";a.click();
  setTimeout(function(){URL.revokeObjectURL(a.href);},1000);msg.textContent="Đã xuất file báo lỗi. Bạn gửi file đó cho người hỗ trợ nhé.";};
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",ready);else ready();
})();
`;

export function renderHtml() {
  return '<!doctype html><html lang="vi"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>CAI Monitor</title><link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221024%22%20height%3D%221024%22%20viewBox%3D%2240%2040%20944%20944%22%20role%3D%22img%22%20aria-label%3D%22Logo%20CAI%3A%20chu%20C%20bao%20chu%20A%2C%20o%20cam%20la%20diem%20viec%22%3E%3Crect%20x%3D%2240%22%20y%3D%2240%22%20width%3D%22944%22%20height%3D%22944%22%20rx%3D%22210%22%20fill%3D%22%230b1220%22%2F%3E%3Cpath%20d%3D%22M753%20244%20A360%20360%200%201%200%20753%20780%22%20fill%3D%22none%22%20stroke%3D%22%23ebf2ff%22%20stroke-width%3D%22150%22%2F%3E%3Cpath%20fill-rule%3D%22evenodd%22%20fill%3D%22%2300c5ff%22%20d%3D%22M512%20330%20L694%20720%20H606%20L578%20648%20H446%20L418%20720%20H330%20Z%20M512%20500%20L548%20588%20H476%20Z%22%2F%3E%3Crect%20x%3D%22640%22%20y%3D%22350%22%20width%3D%2292%22%20height%3D%2292%22%20fill%3D%22%23ff7200%22%2F%3E%3C%2Fsvg%3E">'
    + '<style>body{font-family:system-ui;margin:1rem;background:#111;color:#eee}.card{background:#1c1c1c;border-radius:12px;padding:1rem;margin:.6rem 0}'
    + '.dot{display:inline-block;width:16px;height:16px;border-radius:50%;vertical-align:-2px;margin-right:.5rem}'
    + '.green{background:#2ecc71}.yellow{background:#f1c40f}.red{background:#e74c3c}.gray{background:#888}'
    + '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.6rem}small{color:#aaa}'
    + 'a{color:#8ecbff}:focus-visible{outline:4px solid #f1c40f;outline-offset:2px}body{overflow-wrap:break-word}img{max-width:100%}</style></head>'
    + '<body><script>' + BUG_REPORT_CLIENT_JS + '</script><main><h1>CAI Monitor</h1><p><a href="/bat-dau">Mở trang Bắt đầu của CAI</a></p>'
    + '<div class="card" id="main" role="status" aria-live="polite">Đang đo…</div><div class="grid" id="svc" aria-live="polite"></div>'
    + '<div class="card" id="tai-nguyen">' + RESOURCE_CARD_HTML + '</div>'
    + '<div class="card" id="viec-lich">' + workCardHtml(false) + '</div>'
    + '<p role="status"><small>Trang này chỉ mở trên máy của bạn · không hiện khóa hay mật khẩu · tự cập nhật 30 giây</small></p></main>'
    + '<script>const esc=(v)=>String(v??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/\'/g,"&#39;");async function tick(){try{const s=await(await fetch("/api/status")).json();'
    + 'const clean=(v)=>{const t=String(v??"").trim();return (t==="undefined"||t==="null")?"":t};s.task=clean(s.task);s.blocker=clean(s.blocker);s.model=clean(s.model);s.state=clean(s.state);s.last_error=clean(s.last_error);'
    + 'document.getElementById("main").innerHTML="<span class=\\"dot "+esc(s.light)+"\\"></span><b>"+esc(s.state||"CAI")+"</b>"'
    + '+(s.task?" — "+esc(s.task):"")+(s.percent!=null?" · xong khoảng "+s.percent+"%":"")'
    + '+(s.blocker?"<br>Đang vướng: "+esc(s.blocker):"")'
    + '+"<details><summary>Chi tiết kỹ thuật</summary>"'
    + '+"Bộ não AI: "+esc(s.model||"chưa rõ")+"<br>Tín hiệu cuối: "+esc(clean(s.heartbeat_at)||"chưa có")'
    + '+(s.heartbeat_age_sec!=null?" ("+s.heartbeat_age_sec+" giây trước)":"")'
    + '+"<br>Lỗi gần nhất: "+esc(s.last_error||"không có")'
    + '+"<br>Bản mã: "+esc(clean(s.git&&s.git.branch))+" "+esc(clean(s.git&&s.git.head))+" · file đang sửa dở: "+((s.git&&s.git.dirty_files)??"chưa đo được")+" · kiểm tra tự động: "+esc(clean(s.ci)||"chưa rõ")'
    + '+"</details><small>Cập nhật lúc "+esc(clean(s.measured_at))+(s.probes_cached?" · số đo máy cách đây "+Math.round(s.probes_age_ms/1000)+" giây, đang làm mới nền":" · số đo máy mới")+"</small>";'

    + 'document.getElementById("svc").innerHTML=Object.entries(s.services).map(([k,v])=>'
    + '"<div class=\\"card\\"><span class=\\"dot "+esc(v==="up"?"green":"gray")+"\\"></span>"+esc(k)+": "+esc(v)+"</div>").join("");'
    + '}catch(e){document.getElementById("main").textContent="Chưa đo được trạng thái CAI. Bạn chờ ít giây, trang sẽ tự thử lại."}}'
    + 'tick();setInterval(tick,30000);</script><script>' + RESOURCE_CLIENT_JS + '</script>'
    + '<script>' + WORK_CLIENT_JS + '</script></body></html>';
}


// WS810 (HY-5/HY-6/HY-12): trang bat dau cho nguoi moi, chi loopback.
// WS861 (Ethan 2026-12-25, thay quy dinh cu khong o nhap key): o nhap key
// an, chi hien khi CAI co yeu cau dang cho; key gui thang vao may qua
// loopback, luu env 600, khong log/hien lai. Du phong khi agent hop thoai
// (tools/cai-key) chua cai/chua chay.
// Micro bam-moi-nghe (Web Speech API cua trinh duyet/he dieu hanh), hien chu nghe duoc,
// doc lai khi bat; khong nghe len thuong truc.
export function renderStartHtml(platform = process.platform) {
  const steps = firstRunSteps(['win32','darwin','linux'].includes(platform) ? platform : 'linux');
  const consent = consentScreen('simple');
  const esc = (t) => String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const stepHtml = steps.map((s) => `<section class="card step" data-step="${s.step}"><h2>Bước ${s.step}/${s.total}: ${esc(s.title)}</h2>`
    + `<p><b>Việc này để làm gì:</b> ${esc(s.purpose)}</p><p><b>Bạn cần làm:</b> ${esc(s.action)}</p>`
    + `<p><b>Xong bạn sẽ thấy:</b> ${esc(s.expected)}</p><p><b>Nếu bị lỗi:</b> ${esc(s.ifError)}</p>`
    + `</section>`).join('');
  const tasks = COMMON_TASKS.map((t) => `<button class="task" type="button">${esc(t)}</button>`).join('');
  return '<!doctype html><html lang="vi"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>CAI — Bắt đầu</title><link rel="icon" href="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%221024%22%20height%3D%221024%22%20viewBox%3D%2240%2040%20944%20944%22%20role%3D%22img%22%20aria-label%3D%22Logo%20CAI%3A%20chu%20C%20bao%20chu%20A%2C%20o%20cam%20la%20diem%20viec%22%3E%3Crect%20x%3D%2240%22%20y%3D%2240%22%20width%3D%22944%22%20height%3D%22944%22%20rx%3D%22210%22%20fill%3D%22%230b1220%22%2F%3E%3Cpath%20d%3D%22M753%20244%20A360%20360%200%201%200%20753%20780%22%20fill%3D%22none%22%20stroke%3D%22%23ebf2ff%22%20stroke-width%3D%22150%22%2F%3E%3Cpath%20fill-rule%3D%22evenodd%22%20fill%3D%22%2300c5ff%22%20d%3D%22M512%20330%20L694%20720%20H606%20L578%20648%20H446%20L418%20720%20H330%20Z%20M512%20500%20L548%20588%20H476%20Z%22%2F%3E%3Crect%20x%3D%22640%22%20y%3D%22350%22%20width%3D%2292%22%20height%3D%2292%22%20fill%3D%22%23ff7200%22%2F%3E%3C%2Fsvg%3E">'
    + '<style>*{box-sizing:border-box}body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;background:#f7f7f5;color:#1a1d1c;font-size:1.1rem;line-height:1.55;overflow-wrap:break-word}'
    + 'main{max-width:680px;margin:0 auto;padding:2.2rem 1rem 3rem}h1{font-size:1.05rem;letter-spacing:.35em;text-align:center;color:#0a7a5c;margin:0 0 1.6rem;font-weight:800}'
    + '.hero{text-align:center;margin:0 0 1.4rem}.hero b{display:block;font-size:1.9rem;font-weight:650;letter-spacing:-.01em;margin-bottom:.35rem}.hero small{color:#6b7280;font-size:.98rem}'
    + '.card{background:#fff;border:1px solid #e5e7e4;border-radius:18px;padding:1.1rem 1.2rem;margin:.8rem 0}h2{font-size:1.15rem;margin:.1rem 0 .6rem}'
    + 'button{font-size:1rem;padding:.65rem 1.05rem;margin:.25rem;border-radius:999px;border:1px solid #d8dcd9;background:#fff;color:#1a1d1c;cursor:pointer;min-height:44px;max-width:100%}button:hover{background:#f0f4f1}button:disabled{opacity:.45;cursor:default}'
    + 'input,select,textarea{font-size:1.05rem;min-height:44px;max-width:100%;border:1px solid #d8dcd9;border-radius:12px;padding:.55rem .7rem;background:#fff;color:inherit}pre{white-space:pre-wrap;overflow-wrap:anywhere}'
    + '#giao-viec{border:1px solid #e0e6e2;border-radius:26px;box-shadow:0 10px 34px rgba(16,60,45,.10);padding:1rem 1.1rem .9rem}#giao-viec h2,#giao-viec label[for=freePrompt]{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}'
    + '#giao-viec>p:first-of-type{margin:.1rem .2rem .6rem;color:#6b7280;font-size:.92rem}#freePrompt{border:0!important;outline:none;resize:vertical;font-size:1.18rem!important;padding:.45rem .2rem;background:transparent;width:100%}'
    + '#mic,#optionsToggle{border-radius:999px;background:#f0f4f1;border-color:transparent;font-size:.98rem;padding:.6rem .95rem;white-space:nowrap}#mic:hover,#optionsToggle:hover{background:#e2efe8}'
    + '#freeRun{background:#0a7a5c;color:#fff;font-weight:700;border:0;padding:.75rem 1.5rem;font-size:1.05rem}#freeRun:hover{background:#08664c}'
    + '.listening{background:#c0392b!important;color:#fff!important}:focus-visible{outline:3px solid #0a7a5c;outline-offset:2px}body.light *{transition:none!important;animation:none!important;scroll-behavior:auto!important}'
    + 'details.card>summary{cursor:pointer;font-size:1.05rem;font-weight:600;padding:.35rem;list-style:none;color:#374151}details.card>summary::-webkit-details-marker{display:none}details.card>summary::before{content:"\\25B6  ";color:#0a7a5c;font-size:.85em}details.card[open]>summary::before{content:"\\25BC  "}details.card>summary small{font-weight:400;color:#6b7280}'
    + '#bi-ket{border:0;box-shadow:none;background:transparent;text-align:center}#stuck{color:#6b7280;border-color:transparent;background:transparent;text-decoration:underline}'
    + 'main{max-width:none;margin:0;padding:0;display:grid;grid-template-columns:216px minmax(0,1fr);min-height:100vh}'+ '#appNav{align-self:start;background:#07332a;color:#e8f5ef;padding:1.1rem .8rem;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:.3rem}'+ '#appNav h1{color:#2ee6a8;text-align:left;margin:.2rem .6rem .1rem;font-size:1.3rem}'+ '#appNav .brandSub{color:#9fc7b8;font-size:.85rem;margin:0 .6rem 1rem}'+ '#appNav button{display:flex;gap:.6rem;align-items:center;width:100%;text-align:left;background:transparent;border:0;color:#e8f5ef;border-radius:12px;padding:.7rem .8rem;margin:0;font-size:1rem}'+ '#appNav button:hover{background:rgba(255,255,255,.08)}#appNav button.active{background:#0a7a5c;color:#fff;font-weight:700}'+ '#appNav .navFoot{margin-top:auto;color:#9fc7b8;font-size:.82rem;padding:.6rem}'+ '.screen{max-width:1100px;width:100%;margin:0 auto;padding:2rem 1.1rem 3rem}[hidden]{display:none!important}'+ '#screen-giao-viec .screenHead{display:none}#floatingSummon{display:none}.screenHead{margin:0 0 1rem}.screenHead h2{font-size:1.7rem;margin:0}.screenHead p{color:#6b7280;margin:.3rem 0 0}'+ '.screen .card{margin:.7rem 0}.screen label{display:block;margin:.55rem 0}.screen #giao-viec label{display:none}'+ '.stepNav{display:flex;gap:.5rem;align-items:center;justify-content:space-between;margin:.6rem 0}.stepNav span{color:#6b7280}'+ '@media(max-width:700px){main{grid-template-columns:1fr}#appNav{position:fixed;left:0;right:0;bottom:0;top:auto;height:auto;flex-direction:row;overflow-x:auto;padding:.45rem;z-index:20}#appNav h1,#appNav .brandSub,#appNav .navFoot{display:none}#appNav button{width:auto;white-space:nowrap;padding:.5rem .55rem;font-size:.92rem}.screen{padding:1.2rem .8rem 6rem}.hero b{font-size:1.55rem}}'
    + 'body{background:linear-gradient(180deg,#eaf2ee 0,#f7f9f8 240px);font-size:1.05rem}#appNav{background:rgba(255,255,255,.82);backdrop-filter:blur(14px);border-right:1px solid #e3eae6;color:#22312b}#appNav h1{color:#0a7a5c;letter-spacing:.28em}#appNav .brandSub,#appNav .navFoot{color:#7a8a82}#appNav button{color:#33413b;border-radius:14px;transition:background .15s}#appNav button:hover{background:#e8f2ec}#appNav button.active{background:#0a7a5c;color:#fff;box-shadow:0 6px 16px rgba(10,122,92,.28)}.hero{margin-top:.2rem}.screen{padding-top:1.4rem}#bi-ket h2,#bi-ket p{display:none}textarea,input,select{font-family:inherit}.hero b{font-size:2.15rem;letter-spacing:-.02em}.hero small{color:#7a8a82}.card{border:1px solid rgba(20,60,45,.06);border-radius:22px;box-shadow:0 8px 28px rgba(16,60,45,.06);padding:1.15rem 1.25rem}h2{font-size:1.08rem;letter-spacing:-.01em}button{border-color:transparent;background:#eef3f0;transition:background .15s,transform .1s}button:hover{background:#e2efe8}button:active{transform:scale(.98)}#giao-viec{border-radius:28px;box-shadow:0 16px 44px rgba(16,60,45,.13);padding:1rem 1.1rem .85rem}.promptRow{display:flex;gap:.6rem;align-items:flex-end}#freePrompt{flex:1;font-size:1.22rem!important;line-height:1.45}#freeRun{flex:0 0 auto;width:52px;height:52px;min-height:52px;border-radius:50%;padding:0;margin:0 0 .2rem;background:linear-gradient(135deg,#0da678,#0a7a5c);color:#fff;font-size:1.35rem;line-height:1;box-shadow:0 8px 20px rgba(10,122,92,.35)}#freeRun:hover{background:linear-gradient(135deg,#0b9269,#08664c)}#mic{flex:0 0 auto;width:52px;height:52px;min-height:52px;border-radius:50%;padding:0;margin:0 0 .2rem;font-size:1.25rem}#talk,#hold,#optionsToggle{background:#eef3f0;border-color:transparent;font-size:.97rem;padding:.55rem .9rem}#lamp{color:#7a8a82;font-size:.92rem;margin-left:.3rem}#heard{color:#33413b;margin:.45rem .2rem}@media(max-width:700px){#appNav{background:rgba(255,255,255,.94);border-top:1px solid #e3eae6;border-right:0}#appNav button{color:#33413b}.hero b{font-size:1.7rem}}'
    + '#lamp{display:inline-flex;align-items:center;margin-left:.35rem;vertical-align:middle}.micIcon{display:inline-flex;gap:3px;align-items:center;height:18px}.micIcon i{display:block;width:4px;border-radius:2px;background:#c3cdc7;height:6px}.micIcon i:nth-child(2){height:12px}#lamp.on .micIcon i,#lamp.rec .micIcon i,#lamp.busy .micIcon i{animation:micEq .7s ease-in-out infinite alternate}#lamp.on .micIcon i{background:#0a7a5c}#lamp.rec .micIcon i{background:#d64545}#lamp.busy .micIcon i{background:#e0a32e}.micIcon i:nth-child(2){animation-delay:.15s}.micIcon i:nth-child(3){animation-delay:.3s}@keyframes micEq{from{height:5px}to{height:17px}}body.light .micIcon i{animation:none!important}'
    + ':root{color-scheme:light dark}@media(prefers-color-scheme:dark){body{background:linear-gradient(180deg,#0e1713 0,#121a16 240px);color:#e8efec}#appNav{background:rgba(18,26,22,.85);border-right-color:#26332c;color:#dbe7e0}#appNav h1{color:#2ee6a8}#appNav .brandSub,#appNav .navFoot{color:#8aa398}#appNav button{color:#cfe0d7}#appNav button:hover{background:#1e2b24}#appNav button.active{background:#0a7a5c;color:#fff}.hero small,small{color:#8aa398}.card{background:#1a231e;border-color:rgba(255,255,255,.06);box-shadow:0 8px 28px rgba(0,0,0,.35)}#giao-viec{box-shadow:0 16px 44px rgba(0,0,0,.45);border-color:rgba(255,255,255,.07)}button{background:#26322c;color:#e8efec}button:hover{background:#2f3f36}#mic,#talk,#hold,#optionsToggle{background:#26322c}textarea,input,select{background:#121a16;color:#e8efec;border-color:#33413b}#freePrompt{background:transparent}#freePrompt::placeholder{color:#7d9186}a{color:#4ade9e}pre{background:#121a16;color:#dbe7e0}#heard{color:#dbe7e0}#lamp{color:#8aa398}.micIcon i{background:#46554d}}'
    + '.modeRow{display:flex;gap:.2rem;margin:0 0 .8rem;flex-wrap:wrap;border-bottom:2px solid #e3eae6;padding-bottom:0}.modeBtn{font-size:.95rem;padding:.5rem .9rem;background:transparent;color:#5b6b62;border-radius:12px 12px 0 0;box-shadow:none}.modeBtn.active{background:#0a7a5c;color:#fff;box-shadow:0 6px 16px rgba(10,122,92,.28)}.handsBtn{border:2px solid #8fb3a2!important;border-radius:999px!important;margin-left:.45rem;font-weight:700}.handsBtn[aria-pressed="true"]{background:#c0392b!important;color:#fff!important;border-color:#c0392b!important}@media(prefers-color-scheme:dark){.modeBtn{background:#26322c;color:#e8efec}.modeBtn.active{background:#0a7a5c;color:#fff}}'
    + ':root{--accent:#0a7a5c}#appNav button.active{background:var(--accent)}.modeBtn.active{background:transparent!important;color:var(--accent);font-weight:700;box-shadow:inset 0 -3px 0 var(--accent)}#freeRun{background:linear-gradient(135deg,var(--accent),var(--accent))}.mascot{display:flex;justify-content:center;margin:0;flex:0 0 auto;height:124px}.mascot svg{display:block;width:120px;height:120px;flex:0 0 auto;animation:mascotFloat 3.2s ease-in-out infinite}.mascot .eye{transform-origin:center;animation:mascotBlink 4.6s infinite}.mascot .arm{transform-origin:78px 58px;animation:mascotWave 2.8s ease-in-out infinite}.mascot .antenna{transform-origin:50px 22px;animation:mascotSway 3.2s ease-in-out infinite}body.mascot-off .mascot{display:none}body.mascot-listen .mascot svg{animation:mascotBounce .55s ease-in-out infinite alternate}@keyframes mascotFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-7px)}}@keyframes mascotBounce{from{transform:translateY(0) scale(1)}to{transform:translateY(-10px) scale(1.04)}}@keyframes mascotBlink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.08)}}@keyframes mascotWave{0%,100%{transform:rotate(0)}50%{transform:rotate(-26deg)}}@keyframes mascotSway{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}body.light .mascot svg,body.light .mascot .eye,body.light .mascot .arm,body.light .mascot .antenna{animation:none!important}html[data-theme=dark] body{background:linear-gradient(180deg,#0e1713 0,#121a16 240px);color:#e8efec}html[data-theme=dark] #appNav{background:rgba(18,26,22,.85);color:#dbe7e0}html[data-theme=dark] #appNav button{color:#cfe0d7}html[data-theme=dark] .card{background:#1a231e;border-color:rgba(255,255,255,.06)}html[data-theme=dark] button{background:#26322c;color:#e8efec}html[data-theme=dark] textarea,html[data-theme=dark] input,html[data-theme=dark] select{background:#121a16;color:#e8efec;border-color:#33413b}html[data-theme=dark] #freePrompt{background:transparent}html[data-theme=light] body{background:linear-gradient(180deg,#eaf2ee 0,#f7f9f8 240px);color:#1a1d1c}html[data-theme=light] .card{background:#fff}html[data-theme=light] button{background:#eef3f0;color:#1a1d1c}.swatch{width:38px;height:38px;border-radius:50%;padding:0;border:3px solid transparent}.swatch.active{border-color:#33413b}'
    + '.attachRow{display:flex;gap:.4rem;flex-wrap:wrap;margin:.45rem 0 0}.attachChip{display:inline-flex;align-items:center;gap:.35rem;background:#eef3f0;border-radius:999px;padding:.25rem .4rem .25rem .7rem;font-size:.9rem}.attachChip img{width:26px;height:26px;object-fit:cover;border-radius:50%}.attachChip button{padding:.1rem .45rem;font-size:.85rem}@media(prefers-color-scheme:dark){.attachChip{background:#26322c}}'
    + '#screen-doc-truyen .storyZone{margin:0 0 1rem}#screen-doc-truyen .storyZone>h3{margin:.2rem 0 .6rem;font-size:1.15rem}#storyLibrary{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:1rem}#storyLibrary .attachChip{flex-direction:column;align-items:stretch;text-align:center;border-radius:14px;padding:.6rem;background:transparent}#storyLibrary .attachChip img{width:106px;height:159px;object-fit:cover;border-radius:8px;margin:0 auto;box-shadow:0 4px 14px rgba(0,0,0,.18)}#storyResume{border:2px solid var(--accent);border-radius:16px;padding:1rem;font-size:1.1rem}#storyNow{font-family:Georgia,serif;font-size:1.25rem;line-height:1.75;max-width:42rem;margin:1rem auto;min-height:6rem}#storyNow mark{background:#fff3c4;color:inherit;padding:.15rem .3rem;border-radius:6px}#vieneuReadBar{position:sticky;bottom:0;background:rgba(255,255,255,.94);border-top:1px solid #d8e2dc;padding:.7rem;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;z-index:5}#vieneuReadBar button{min-height:44px;min-width:44px}@media(prefers-color-scheme:dark){#vieneuReadBar{background:rgba(18,26,22,.94)}#storyNow mark{background:#5a4a12}}'
    + 'details.sampleBox summary{cursor:pointer;font-weight:700;font-size:1.05rem;padding:.2rem 0}'
    + '.chatRow{display:flex;margin:.35rem 0}.chatRow.me{justify-content:flex-end}.chatBubble{max-width:78%;padding:.55rem .8rem;border-radius:16px;background:#fff;color:#102018;border:1px solid #c9d8cf;white-space:pre-wrap;word-break:break-word}.chatRow.me .chatBubble{background:#0a6b50;color:#fff;border-color:transparent}#resultBox{background:#eef5f1;color:#102018;border:1px solid #c9d8cf;border-radius:18px;padding:.8rem 1rem;margin:0 0 .8rem;min-height:280px;max-height:62vh;overflow:auto;resize:vertical}#resultBox pre,#resultBox p{color:inherit}#resultBox pre{background:transparent}#resultBox:empty::before{content:"Kết quả và câu trả lời của CAI hiện ở đây.";color:#40584b}@media(prefers-color-scheme:dark){#resultBox{background:#101914;color:#f4f8f5;border-color:#33463b}#resultBox:empty::before{color:#c2d4c9}.chatBubble{background:#223129;color:#f4f8f5;border-color:#3a4d42}.chatRow.me .chatBubble{background:#0a6b50;color:#fff}}html[data-theme=dark] #resultBox{background:#101914;color:#f4f8f5;border-color:#33463b}html[data-theme=dark] #resultBox:empty::before{color:#c2d4c9}html[data-theme=dark] .chatBubble{background:#223129;color:#f4f8f5;border-color:#3a4d42}html[data-theme=dark] .chatRow.me .chatBubble{background:#0a6b50;color:#fff}html[data-theme=light] #resultBox{background:#eef5f1;color:#102018;border-color:#c9d8cf}html[data-theme=light] #resultBox:empty::before{color:#40584b}html[data-theme=light] .chatBubble{background:#fff;color:#102018;border-color:#c9d8cf}html[data-theme=light] .chatRow.me .chatBubble{background:#0a6b50;color:#fff}'
    + 'details.sampleBox summary{cursor:pointer;font-weight:700;font-size:1.05rem;padding:.2rem 0}'
    + '.chatRow{display:flex;margin:.35rem 0}.chatRow.me{justify-content:flex-end}.chatBubble{max-width:78%;padding:.55rem .8rem;border-radius:16px;background:#fff;border:1px solid #e3eae6;white-space:pre-wrap;word-break:break-word}.chatRow.me .chatBubble{background:var(--accent);color:#fff;border-color:transparent}#resultBox{background:#f4f8f6;border:1px solid #e3eae6;border-radius:18px;padding:.8rem 1rem;margin:0 0 .8rem;min-height:280px;max-height:62vh;overflow:auto;resize:vertical}#resultBox:empty::before{content:"Kết quả và câu trả lời của CAI hiện ở đây.";color:#7c8a81}@media(prefers-color-scheme:dark){#resultBox{background:#141d18;border-color:#26322c}}html[data-theme=dark] #resultBox{background:#141d18;border-color:#26322c}html[data-theme=light] #resultBox{background:#f4f8f6;border-color:#e3eae6}'
    + '#mic{width:52px;height:52px;border-radius:50%;font-size:1.25rem;padding:0;flex:0 0 auto}#mic.listening{background:var(--accent);color:#fff}'
    + '.advToggle{width:100%;text-align:left;font-weight:700;background:#eef3f0;border-color:#d8e2dc}.advToggle:hover{background:#e2efe8}@media(prefers-color-scheme:dark){.advToggle{background:#26322c;color:#e8efec;border-color:#33413b}}'
    + '@media(max-width:560px){.hero b{font-size:1.55rem}main{padding-top:1.4rem}}'
    + '#freePrompt{border:2px solid #8fb3a2!important;background:#f2f7f4!important;border-radius:16px;padding:.7rem .9rem;box-shadow:inset 0 1px 3px rgba(16,60,45,.08)}#freePrompt::placeholder{color:#4c6156;opacity:1}#freePrompt:focus{border-color:var(--accent)!important;background:#fff!important;outline:none;box-shadow:0 0 0 3px rgba(10,122,92,.25)}@media(prefers-color-scheme:dark){#freePrompt{background:#0f1713!important;border-color:#3d5c4d!important}#freePrompt::placeholder{color:#a7bdb1}#freePrompt:focus{background:#121d17!important}}html[data-theme=dark] #freePrompt{background:#0f1713!important;border-color:#3d5c4d!important}html[data-theme=dark] #freePrompt::placeholder{color:#a7bdb1}html[data-theme=light] #freePrompt{background:#f2f7f4!important;border-color:#8fb3a2!important}'
    + '/* WS991 bo cuc khoa hoc: nhom menu, uu tien nguoi moi, khong lap tieu de */main{grid-template-columns:232px minmax(0,1fr)}#appNav button{white-space:nowrap}#appNav button span{flex:0 0 1.4rem;text-align:center}.toolChips{display:flex;gap:.4rem;flex-wrap:wrap;align-items:center;margin:0 0 .8rem;color:#6b7a71;font-size:.92rem}.toolChip{border-radius:999px;padding:.42rem .8rem;font-size:.92rem;background:#eef3f0;border:1px solid #d8e2dc}.toolChip.active{background:#0a7a5c;color:#fff;border-color:#0a7a5c;font-weight:700}.navGroup{font-size:.78rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#7a8a82;margin:.9rem .6rem .25rem}.navSpacer{margin-top:auto}.navSep{border:0;border-top:1px solid #d8e2dc;margin:.6rem .4rem}.screen{max-width:980px}#screen-giao-viec{max-width:880px}.groupHead{font-size:.85rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7a71;margin:1.4rem .2rem .2rem}.mascot{height:76px}.mascot svg{width:72px;height:72px}#resultBox{min-height:170px}.advToggle{display:flex;justify-content:space-between;align-items:center;font-size:1.05rem;padding:.8rem 1rem}@media(max-width:700px){main{grid-template-columns:1fr}.navGroup,.navSpacer{display:none}#appNav{gap:.15rem}#appNav button{flex-direction:column;gap:.1rem;font-size:.72rem;padding:.45rem .5rem}#appNav button span{flex:none}.screen{padding-bottom:7rem}}'
    + '/* WS1003 giao dien hien dai toi gian: mot mau nhan, chu thuong, vung bam >=44px, chi tiet ky thuat thu gon */'
    + 'body{font-size:1.05rem;line-height:1.6}.screen{padding-bottom:4.5rem}small{font-size:.92rem}'
    + '.brandSub,.navFoot,.navGroup,.groupHead,.screenHead p,.hero small,small{color:#54655c}'
    + '.toolChips{color:#42534a;font-size:.98rem}.toolChip{color:#17352a;background:#eef3f0;border:1px solid #b9cec1;min-height:44px;padding:.55rem .95rem;font-size:.98rem;margin:0}'
    + '.toolChip:hover{background:#e2efe8}.toolChip.active{background:var(--accent);color:#fff;border-color:transparent;font-weight:700}'
    + '.toolChip:focus-visible,.suggestChip:focus-visible,.dangerBtn:focus-visible,body #bugFab:focus-visible{outline:3px solid var(--accent);outline-offset:2px}'
    + '.suggestChip{color:#17352a;background:#fff;border:1px solid #b9cec1;min-height:44px;padding:.55rem .95rem;font-size:.98rem;margin:0}'
    + '.suggestChip:hover{background:#e2efe8}.suggestLabel{color:#42534a;font-size:.98rem;align-self:center}'
    + '.dangerBtn{background:#fff;color:#b3261e;border:1.5px solid #b3261e;font-weight:700}.dangerBtn:hover{background:#fdecea}'
    + '.dangerRow{margin-top:1rem;padding-top:.9rem;border-top:1px solid #e3eae6}'
    + '.modeBtn{min-height:44px;font-size:1rem}.attachChip button{min-width:44px;min-height:44px}.swatch{width:44px;height:44px}'
    + '#caiStatus{font-weight:650}.emptyHint{color:#42534a;margin:.2rem}'
    + 'details.techDetail{margin-top:.6rem}details.techDetail>summary{cursor:pointer;color:#42534a;font-size:.95rem;padding:.45rem 0;min-height:44px}'
    + '#workBody li,#historyList button{overflow-wrap:anywhere}.card p,.card li{overflow-wrap:break-word}img,svg{max-width:100%}'
    + '#freePrompt{min-height:96px}#resultBox{min-height:140px}'
    + 'body #bugFab{top:14px;right:14px;bottom:auto!important;left:auto!important;padding:.55rem .95rem;font-size:.95rem;min-height:44px;box-shadow:0 6px 18px rgba(0,0,0,.22)}'
    + 'body #bugPanel{top:66px;right:14px;bottom:auto!important;max-height:calc(100vh - 86px)}'
    + '@media(prefers-color-scheme:dark){.brandSub,.navFoot,.navGroup,.groupHead,.screenHead p,.hero small,small{color:#9db4a8}'
    + '.toolChips,.suggestLabel,.emptyHint,details.techDetail>summary{color:#c2d4c9}'
    + '.toolChip,.suggestChip{color:#e8efec;background:#26322c;border-color:#46584e}.toolChip:hover,.suggestChip:hover{background:#2f3f36}'
    + '.toolChip.active{background:var(--accent);color:#fff;border-color:transparent}'
    + '.dangerBtn{background:transparent;color:#ff9d94;border-color:#ff9d94}.dangerBtn:hover{background:#3a2320}'
    + '.dangerRow{border-top-color:#33413b}.modeBtn.active{color:#2ee6a8}}'
    + 'html[data-theme=dark] .brandSub,html[data-theme=dark] .navFoot,html[data-theme=dark] .navGroup,html[data-theme=dark] .groupHead,html[data-theme=dark] .screenHead p,html[data-theme=dark] small{color:#9db4a8}'
    + 'html[data-theme=dark] .toolChips,html[data-theme=dark] .suggestLabel,html[data-theme=dark] .emptyHint,html[data-theme=dark] details.techDetail>summary{color:#c2d4c9}'
    + 'html[data-theme=dark] .toolChip,html[data-theme=dark] .suggestChip{color:#e8efec;background:#26322c;border-color:#46584e}'
    + 'html[data-theme=dark] .toolChip:hover,html[data-theme=dark] .suggestChip:hover{background:#2f3f36}'
    + 'html[data-theme=dark] .toolChip.active{background:var(--accent);color:#fff;border-color:transparent}'
    + 'html[data-theme=dark] .dangerBtn{background:transparent;color:#ff9d94;border-color:#ff9d94}'
    + 'html[data-theme=dark] .dangerRow{border-top-color:#33413b}html[data-theme=dark] .modeBtn.active{color:#2ee6a8}'
    + 'html[data-theme=light] .toolChip,html[data-theme=light] .suggestChip{color:#17352a;background:#eef3f0;border-color:#b9cec1}'
    + 'html[data-theme=light] .suggestChip{background:#fff}html[data-theme=light] .toolChip.active{background:var(--accent);color:#fff}'
    + 'html[data-theme=light] .dangerBtn{background:#fff;color:#b3261e;border-color:#b3261e}'
    + 'main{grid-template-columns:204px minmax(0,1fr)}#appNav button span{display:none}'
    + '.modeBtn.active{background:#0a7a5c!important;color:#fff}'
    + '#freePrompt{min-height:104px}'
    + '#resultBox:not(:has(.chatRow))::before{content:"Chưa có câu trả lời nào. Gõ điều bạn muốn ở ô dưới, hoặc bấm một gợi ý, rồi bấm nút gửi màu xanh.";display:block;color:#42534a;margin:.2rem}'
    + '.screen p,.screen li{max-width:68ch;overflow-wrap:anywhere}'
    + '#historyDeleteAll,#upDeleteKey,#vieneuDelete,#forgetSpeaker{color:#b3261e;border:1.5px solid #b3261e;background:#fff;font-weight:700}'
    + '#story-zone-resume:has(#storyResume:not([hidden])) .emptyHint{display:none}#story-zone-resume:has(#storyResumeRecent) .emptyHint{display:none}#storyLibrary .storyProg{display:block;font-size:.85rem;line-height:1.35;margin-top:.25rem}'
    + '@media(prefers-color-scheme:dark){body{background:#101613}.modeBtn{background:#223129;color:#dbe7e0}'
    + '.toolChip,.suggestChip{background:#223129;color:#e8efec;border-color:#46584e}'
    + '#resultBox.hasResult::before{display:none}#resultBox:not(:has(.chatRow))::before{color:#c2d4c9}'
    + '#historyDeleteAll,#upDeleteKey,#vieneuDelete,#forgetSpeaker{color:#ff9d94;border-color:#ff9d94;background:transparent}}'
    + 'html[data-theme=dark] .toolChip,html[data-theme=dark] .suggestChip{background:#223129;color:#e8efec}'
    + 'html[data-theme=dark] #historyDeleteAll,html[data-theme=dark] #upDeleteKey,html[data-theme=dark] #vieneuDelete,html[data-theme=dark] #forgetSpeaker{color:#ff9d94;border-color:#ff9d94;background:transparent}'
    + '@media(max-width:700px){main{grid-template-columns:1fr}.screen{padding-bottom:7rem}#appNav button{font-size:.78rem;min-height:52px}'
    + 'body #bugFab{top:.6rem;right:.6rem;padding:.45rem .8rem;font-size:.9rem}body #bugPanel{top:3.8rem;right:.6rem;left:.6rem;width:auto}}'
    + '/* WS1005 gon man Tro chuyen: Viec hay lam chi o Lam viec, bot loan mobile */'
    + '.toolChips[hidden]{display:none!important}.mascot{height:52px}.mascot svg{width:48px;height:48px}'
    + 'body #bugFab{background:#fff;color:#b3261e;border:1.5px solid #e0b3af;box-shadow:none;padding:.35rem .7rem;font-size:.85rem;font-weight:600}'
    + '.modeRow{flex-wrap:nowrap;align-items:center;margin-bottom:.5rem}.handsBtn{margin-left:auto;font-size:.88rem;padding:.4rem .7rem;white-space:nowrap}'
    + '#resultBox{min-height:72px}#resultBox:not(:has(.chatRow))::before{content:"Gõ điều bạn muốn ở ô dưới, rồi bấm nút gửi màu xanh."}'
    + '#suggestRow{flex-wrap:nowrap;overflow-x:auto;padding-bottom:.3rem;scrollbar-width:none}#suggestRow::-webkit-scrollbar{display:none}.suggestChip{white-space:nowrap;flex:0 0 auto}.suggestLabel{flex:0 0 auto}'
    + '.storyAddRow{position:sticky;bottom:0;background:#fff;padding:.6rem 0;display:flex;gap:.6rem;align-items:center;flex-wrap:wrap;z-index:5}'
    + '#storyAddBtn{background:var(--accent);color:#fff;font-weight:700;border:0;border-radius:999px;padding:.65rem 1.2rem;min-height:48px;font-size:1rem}#storyAddBtn:disabled{opacity:.45;cursor:not-allowed}#storyAddHint{color:#42534a;font-size:.95rem}'
    + '@media(prefers-color-scheme:dark){body #bugFab{background:#2a1d1b;color:#ff9d94;border-color:#6b3a36}.storyAddRow{background:#1a231e}#storyAddHint{color:#c2d4c9}}'
    + 'html[data-theme=dark] body #bugFab{background:#2a1d1b;color:#ff9d94;border-color:#6b3a36}html[data-theme=dark] .storyAddRow{background:#1a231e}html[data-theme=light] body #bugFab{background:#fff;color:#b3261e}html[data-theme=light] .storyAddRow{background:#fff}'
    + '@media(max-width:700px){main{grid-template-columns:minmax(0,1fr)}#screens,.screen{min-width:0}#suggestRow{max-width:100%}.mascot{height:44px}.mascot svg{width:40px;height:40px}#freePrompt{min-height:72px}.modeBtn{padding:.45rem .6rem;font-size:.95rem}.handsBtn{font-size:.82rem;padding:.35rem .55rem}body #bugFab{font-size:.8rem;padding:.3rem .6rem}#giao-viec{padding:.8rem .8rem .7rem}.storyAddRow{bottom:64px}}'
    + '/* WS1005 Doc truyen nhu app sach: luoi bia, trang doc chu la chinh, dieu khien gon */'
    + '/* WS1006 thu vien trong toan chieu ngang + thanh duoi mobile cuon co dau hieu */'
    + '#storyLibrary>.emptyHint{grid-column:1/-1;margin:0;font-size:1rem;line-height:1.55;max-width:36rem}'
    + '#storyLibrary .emptyAddBtn{display:inline-flex;align-items:center;margin-top:.7rem;background:var(--accent);color:#fff;border:0;border-radius:999px;padding:.6rem 1.15rem;min-height:48px;font-weight:700;font-size:1rem;cursor:pointer}'
    + '#handsBtn svg{display:block;margin:auto}'
    + '@media(max-width:700px){#appNav{scrollbar-width:none;-webkit-mask-image:linear-gradient(90deg,#000 93%,transparent);mask-image:linear-gradient(90deg,#000 93%,transparent)}#appNav::-webkit-scrollbar{display:none}#appNav button{flex:0 0 auto}}'
    + '#storyLibrary .attachChip{position:relative}'
    + '.storyOpening{position:absolute;inset:0;display:flex;flex-direction:column;gap:.45rem;align-items:center;justify-content:center;background:rgba(247,249,248,.88);border-radius:14px;font-weight:700;color:#0a5c46;z-index:3}'
    + '.storyOpening .spin{width:34px;height:34px;border-radius:50%;border:4px solid #b9cec1;border-top-color:var(--accent);animation:caiSpin .8s linear infinite}'
    + '@keyframes caiSpin{to{transform:rotate(360deg)}}'
    + '@media(prefers-color-scheme:dark){.storyOpening{background:rgba(16,22,19,.88);color:#7fe3c0}}'
    + '.storyOpenErr{grid-column:1/-1;color:#b3261e;font-weight:600}'
    + '.storyAddingCard{align-items:center;justify-content:center;min-height:180px;gap:.5rem}'
    + '.storyAddingCard .spin{width:36px;height:36px;border-radius:50%;border:4px solid #b9cec1;border-top-color:var(--accent);animation:caiSpin .8s linear infinite}'
    + '.storyAddingCard .addingStage{color:#42534a;font-size:.92rem}'
    + '.storyAddingCard .addingErr{color:#b3261e;font-weight:600;font-size:.95rem}'
    + '#story-zone-add label{display:block;margin:.55rem 0}'
    + '#storyFile{max-width:100%}'
    + '.storyAddRow{position:static!important;margin:.4rem 0 .8rem}'
    + '@media(max-width:700px){.storyAddRow{gap:.45rem}#storyAddBtn{flex:1 1 auto;padding:.65rem .8rem}#storyAddHint{flex:1 1 100%}}'
    + '#storyLibrary.listView{grid-template-columns:1fr}'
    + '#storyLibrary.listView .attachChip{flex-direction:row;align-items:center;text-align:left}'
    + '#storyLibrary.listView .attachChip img{width:54px;height:81px;margin:0}'
    + '.storyLibTools{display:flex;gap:.5rem;flex-wrap:wrap;align-items:center;margin:.4rem 0 .8rem}'
    + '.storyLibTools input[type=search]{flex:1 1 160px;min-height:44px}'
    + '#storyLibrary .attachChip span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.92rem;line-height:1.35}'
    + '#storyLibrary .attachChip img{cursor:pointer}#story-zone-resume #storyResumeBtn{background:var(--accent);color:#fff;font-weight:700;border:0;border-radius:999px;padding:.65rem 1.3rem;min-height:48px}'
    + '.storyReadBar{display:flex;gap:.45rem;flex-wrap:wrap;align-items:center;justify-content:center;margin:.4rem auto;max-width:42rem}.storyReadBar button{min-height:44px;border-radius:999px;padding:.45rem .85rem}'
    + '#story-zone-reading.sepia{background:#f4ecd8;color:#3b2f1e}#story-zone-reading.sepia #storyNow mark{background:#e8c877;color:#2b1d05}'
    + '#story-zone-reading.readDark{background:#141a17;color:#e8efec}#story-zone-reading.readDark #storyNow mark{background:#8a6d1f;color:#fff8e0}'
    + '.storyFold>summary{cursor:pointer;font-weight:700;padding:.6rem 0;min-height:44px}'
    + '@media(max-width:700px){#storyLibrary{grid-template-columns:repeat(3,minmax(0,1fr));gap:.7rem}#storyLibrary .attachChip{padding:.35rem}#storyLibrary .attachChip img{width:100%;height:auto;aspect-ratio:2/3}#storyNow{font-size:1.15rem;line-height:1.8}}'
    + '.storySheet{position:fixed;left:0;right:0;bottom:0;z-index:80;background:#fff;color:#1a1d1c;border-radius:22px 22px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.25);padding:1rem 1.1rem calc(1rem + env(safe-area-inset-bottom));max-height:72vh;overflow:auto}'
    + '.storySheet h3{margin:.1rem 0 .6rem}.storySheet .row{display:flex;gap:.6rem;align-items:center;margin:.55rem 0;flex-wrap:wrap}.storySheet button{min-height:44px;border-radius:999px;padding:.5rem 1rem}.storySheet input[type=range]{flex:1;min-height:44px}.storySheet .sw{width:48px;height:48px;border-radius:50%;border:2px solid #c9d8cf;padding:0}.storySheet .sw.on{border-color:var(--accent);box-shadow:0 0 0 3px rgba(10,122,92,.3)}'
    + '#storySheetPreview{border:1px solid #e3eae6;border-radius:14px;padding:.8rem 1rem;margin:.6rem 0;font-family:Georgia,serif}'
    + '@media(prefers-color-scheme:dark){.storySheet{background:#1a231e;color:#e8efec}}html[data-theme=dark] .storySheet{background:#1a231e;color:#e8efec}'
    + '@media(min-width:701px){.storySheet{left:auto;right:2rem;bottom:2rem;width:420px;border-radius:22px}}'
    + '/* WS1005 Nang cao tab tren dau + May tinh nhu phan mem toi uu, loi thuong */'
    + '.svcRow{display:flex;gap:.5rem;align-items:center;justify-content:space-between;padding:.45rem 0;margin:0;border-bottom:1px solid #e3ece6;font-size:.95rem}.svcRow button{flex:0 0 auto;min-height:36px}.advTabs{position:sticky;top:0;z-index:6;display:flex;gap:.4rem;overflow-x:auto;padding:.6rem 0;background:inherit;scrollbar-width:none}.advTabs::-webkit-scrollbar{display:none}'
    + '.advTab{flex:0 0 auto;min-height:44px;border-radius:999px;padding:.55rem 1rem;white-space:nowrap;border:1px solid #c9d8cf;background:#fff;color:#17352a}.advTab[aria-selected="true"]{background:var(--accent);color:#fff;font-weight:700;border-color:transparent}'
    + '.machineCards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:.7rem;margin:.7rem 0}.machineCard{border:1px solid #e3eae6;border-radius:16px;padding:.8rem}.machineCard b{display:block;font-size:1.05rem}.machineBar{height:8px;border-radius:99px;background:#e3eae6;overflow:hidden;margin:.45rem 0}.machineBar i{display:block;height:100%;background:var(--accent)}'
    + '#machineSummary{font-size:1.12rem;font-weight:650}'
    + '@media(prefers-color-scheme:dark){.advTab{background:#26322c;color:#e8efec;border-color:#46584e}.machineCard{border-color:#33413b}.machineBar{background:#33413b}}'
    + '@media(max-width:700px){.machineCards{grid-template-columns:repeat(2,minmax(0,1fr))}}'
    + '#autoSaveState{position:fixed;left:1rem;bottom:4.6rem;z-index:70;background:#17352a;color:#fff;border-radius:999px;padding:.45rem .9rem;font-size:.9rem;box-shadow:0 6px 18px rgba(0,0,0,.25)}#autoSaveState button{margin-left:.5rem;min-height:36px;border-radius:999px}'
    + '.promptRow{border:2px solid #8fb3a2;border-radius:18px;background:#f2f7f4;padding:.35rem;align-items:flex-end;gap:.35rem}'
    + '.promptRow #freePrompt{border:0!important;background:transparent!important;box-shadow:none!important;min-height:64px}'
    + '#handsBtn{flex:0 0 auto;width:48px;height:48px;min-height:48px;border-radius:50%!important;padding:0;margin:0 0 .15rem;font-size:1.2rem;background:#fff;border:1.5px solid #b9cec1!important}'
    + '#handsBtn[aria-pressed="true"]{background:#c0392b!important;color:#fff!important;border-color:#c0392b!important;box-shadow:0 0 0 4px rgba(192,57,43,.25)}'
    + '#mic:focus-visible,#handsBtn:focus-visible,#freeRun:focus-visible{outline:3px solid var(--accent);outline-offset:2px}'
    + '@media(prefers-color-scheme:dark){.promptRow{background:#0f1713;border-color:#3d5c4d}#handsBtn{background:#223129;color:#e8efec}}html[data-theme=dark] .promptRow{background:#0f1713;border-color:#3d5c4d}html[data-theme=light] .promptRow{background:#f2f7f4;border-color:#8fb3a2}'
    + '.storyMore{position:relative}.storyMore>summary{list-style:none;cursor:pointer;font-size:1.3rem;min-width:44px;min-height:44px;display:flex;align-items:center;justify-content:center}.storyMore .dangerBtn{position:absolute;right:0;z-index:5;background:#fff}'
    + '#storyFloat{pointer-events:auto;position:fixed;left:.7rem;right:.7rem;bottom:4.9rem;z-index:65;background:#17352a;color:#fff;border-radius:18px;padding:.55rem .7rem;display:flex;gap:.35rem;align-items:center;box-shadow:0 12px 32px rgba(0,0,0,.3)}'
    + '#storyFloat[hidden]{display:none}#storyFontDown,#storyFontUp,#storyThemeBtn{display:none}#storyFloat .sfTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.92rem}#storyFloat button{min-height:40px;min-width:40px;white-space:nowrap;flex:0 0 auto;border-radius:50%;border:0;background:rgba(255,255,255,.14);color:#fff;font-size:1rem}'
    + 'body.storyPlaying .screen{padding-bottom:11rem}'
    + '@media(min-width:701px){#storyFloat{left:auto;right:1.2rem;bottom:1.2rem;width:430px}}'
    + '.storyProgTrack{height:8px;background:#e2e8e4;border-radius:99px;overflow:hidden;flex:1 1 100%}.storyProgBar{height:100%;width:40%;background:#1d7a4f;border-radius:99px;animation:storyProgSlide 1.1s ease-in-out infinite alternate}@keyframes storyProgSlide{from{margin-left:0}to{margin-left:60%}}#storyImportProg{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;flex:1 1 100%}#storyImportProg[hidden]{display:none}'
    + 'body.storyPaged #storyNow{min-height:55vh}body.storyPaged #storyPageNav{display:flex!important}'
    + '</style></head><body><script>' + BUG_REPORT_CLIENT_JS + '</script><script>window.caiCreateWsola=' + createWsolaStretcher.toString() + ';</script><main>'
    + '<h1>CAI</h1>'
    + `<section class="card" id="bat-dau"><h2>${esc(consent.title)}</h2>` + consent.lines.map((l)=>`<p>${esc(l)}</p>`).join('')
    + '<button type="button" id="agree">Đồng ý</button><button type="button" id="viewOnly">Chỉ xem, không sửa</button><button type="button" id="revokeConsent">Bỏ quyền đã cho</button><p id="consentMsg" role="status">Đang xem quyền hiện tại của bạn…</p>'
    + '<p><small>Đổi ý lúc nào cũng được: bấm Bỏ quyền đã cho hoặc Chỉ xem, không sửa ngay tại mục này, hiệu lực ngay. Mức Nâng cao nằm trong Cài đặt, chỉ mở khi bạn cần.</small></p></section>'
    + '<section class="card" id="keyEntry" hidden><h2>CAI cần mã kết nối</h2>'
    + '<p id="keyEntryText" role="status">CAI đang cần key. Bạn dán mỗi key vào đúng ô của nó rồi bấm Lưu một lần. Ô chưa có key thì để trống. Key chỉ lưu trên máy này, không gửi đi đâu, CAI không hiện lại key.</p>'
    + '<div id="keyInputs"></div>'
    + ' <button type="button" id="keySave">Lưu các mã</button> <button type="button" id="keyCancel">Bỏ qua</button>'
    + '<p id="keyEntryMsg" role="status"></p></section>'
    + '<section class="card" id="dich-vu-mien-phi"><h2>Dịch vụ miễn phí</h2>'
    + '<p>Bật khi cần. Mục gửi dữ liệu ra ngoài tắt mặc định.</p>'
    + '<p id="svcCatalogStatus" role="status">Đang kiểm tra danh mục…</p>'
    + '<div id="svcFilters" role="group" aria-label="Lọc dịch vụ"></div>'
    + '<div id="svcCatalogList"></div>'
    + '<p><small id="svcCatalogFoot">Tự kiểm khi mở CAI và mỗi 6 giờ. Lỗi mạng thì giữ bản tốt trước, việc của bạn không bị xóa.</small></p>'
    + '<script>(function(){var box=document.getElementById("svcCatalogList"),st=document.getElementById("svcCatalogStatus"),fb=document.getElementById("svcFilters");if(!box||!st||!fb)return;var labels={"on":"Đang bật","off-by-user":"Đã tắt","off-default":"Tắt mặc định","listed-only":"Chỉ xem","denied":"Đã chặn","blocked-hard-gate":"Đã chặn vì có thể tốn tiền","quota":"Hết lượt hôm nay","error":"Tạm không dùng được"};var filters=[["all","Tất cả"],["none","Không cần đăng ký"],["local","Trên máy"],["account","Cần tài khoản của bạn"],["view","Chỉ xem"]];var cur="all",data=null;filters.forEach(function(f){var b=document.createElement("button");b.type="button";b.textContent=f[1];b.setAttribute("aria-pressed",f[0]==="all"?"true":"false");b.onclick=function(){cur=f[0];Array.from(fb.children).forEach(function(x){x.setAttribute("aria-pressed","false");});b.setAttribute("aria-pressed","true");draw();};fb.appendChild(b);});function match(sv){if(cur==="all")return true;if(cur==="none")return !sv.signup||sv.signup==="none";if(cur==="local")return !!sv.local;if(cur==="account")return sv.signup&&sv.signup!=="none";if(cur==="view")return sv.state==="listed-only";return true;}function draw(){if(!data)return;st.textContent=data.notice||"Danh mục miễn phí, cập nhật tự động.";box.textContent="";var cats={};(data.services||[]).filter(match).forEach(function(sv){var c=sv.categoryVi||"Chỉ xem";(cats[c]=cats[c]||[]).push(sv);});Object.keys(cats).forEach(function(c){var h=document.createElement("h3");h.textContent=c;box.appendChild(h);cats[c].forEach(function(sv){var row=document.createElement("div");row.className="svcRow";var txt=document.createElement("span");txt.className="svcTxt";txt.textContent=sv.name+" — "+(sv.capabilityVi||"Dịch vụ hỗ trợ cho CAI")+" · "+(labels[sv.state]||sv.state);row.appendChild(txt);if(["on","off-by-user","off-default"].includes(sv.state)){var b=document.createElement("button");b.type="button";b.className="svcToggle";b.textContent=sv.state==="on"?"Tắt":"Bật";b.setAttribute("aria-label",(sv.state==="on"?"Tắt dịch vụ ":"Bật dịch vụ ")+sv.name);b.onclick=function(ev){ev.stopPropagation();fetch("/api/service-catalog",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"toggle",id:sv.id,disabled:sv.state==="on"})}).then(function(x){return x.json();}).then(function(r2){if(r2.status){data=r2.status;draw();}}).catch(function(){});};row.appendChild(b);}var det=document.createElement("div");det.className="svcDetail";det.hidden=true;det.textContent=(labels[sv.state]||sv.state)+" · "+((sv.signup&&sv.signup!=="none")?"Cần tài khoản/key của bạn":"Không cần đăng ký")+" · Dữ liệu rời máy: "+(sv.dataLeavingVi||"Không rõ, đừng gửi nội dung riêng")+(sv.limits?" · Giới hạn: "+sv.limits:"")+(sv.reasonVi?" · "+sv.reasonVi:"");row.tabIndex=0;row.setAttribute("role","button");row.setAttribute("aria-expanded","false");row.onclick=function(){det.hidden=!det.hidden;row.setAttribute("aria-expanded",String(!det.hidden));};box.append(row,det);});});if(!box.children.length)box.textContent="Chưa có dịch vụ trong nhóm này.";}fetch("/api/service-catalog").then(function(x){return x.json();}).then(function(r){data=r;draw();}).catch(function(){st.textContent="Danh mục dịch vụ: chưa xem được, CAI vẫn dùng các dịch vụ có sẵn trong máy.";});})();</script></section>'
    + '<section class="card" id="api-tra-phi"><h2>API trả phí của bạn</h2>'
    + '<p><small>Mặc định tắt. CAI dùng dịch vụ miễn phí trước, không tự trừ tiền. Chỉ bật khi bạn muốn dùng API trả phí của chính bạn: dịch vụ đó tính tiền vào tài khoản của bạn, CAI dừng khi chạm trần bạn đặt. Key chỉ lưu trên máy này, CAI không hiện lại key.</small></p>'
    + '<p id="upStatus" role="status">Đang kiểm tra…</p>'
    + '<p><label>Địa chỉ API (https://…) <input id="upBaseUrl" type="url" style="width:60%" placeholder="https://api.example.com/v1" aria-label="Địa chỉ API trả phí của bạn"></label></p>'
    + '<p><label>Tên model <input id="upModel" type="text" style="width:40%" aria-label="Tên model trả phí"></label> <label>Key của bạn <input id="upKey" type="password" autocomplete="off" style="width:40%" aria-label="Key API trả phí của bạn"></label></p>'
    + '<p><label>Trần chi phí mỗi tháng (USD) <input id="upCap" type="number" min="0" step="0.01" style="width:7em" aria-label="Trần chi phí mỗi tháng"></label> <label>Giá vào /1 triệu token (USD) <input id="upPriceIn" type="number" min="0" step="0.01" style="width:7em" aria-label="Giá lượng chữ vào"></label> <label>Giá ra /1 triệu token (USD) <input id="upPriceOut" type="number" min="0" step="0.01" style="width:7em" aria-label="Giá lượng chữ ra"></label></p>'
    + '<p><label>Thứ tự dùng <select id="upPriority" aria-label="Thứ tự dùng miễn phí hay trả phí"><option value="free-first">Miễn phí trước</option><option value="paid-first">API trả phí của tôi trước</option></select></label></p>'
    + '<p><label><input type="checkbox" id="upAck" aria-label="Tôi hiểu dịch vụ này tính tiền vào tài khoản của tôi"> Tôi hiểu dịch vụ này tính tiền vào tài khoản của tôi</label></p>'
    + '<p><label><input type="checkbox" id="upEnabled" aria-label="Bật API trả phí của tôi"> Bật API trả phí của tôi</label></p>'
    + '<p><button type="button" id="upSave">Lưu</button></p><div class="dangerRow"><button type="button" id="upDeleteKey" class="dangerBtn">Xóa khóa khỏi máy này</button></div>'
    + '<p id="upMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};function draw(r){if(!r||!r.ok)return;g("upStatus").textContent=r.notice+" Đã dùng ước tính tháng này: "+r.spentUsd+" USD / trần "+r.monthlyCapUsd+" USD."+(r.hasKey?" Đã có khóa trên máy này.":" Chưa có khóa.");if(r.baseUrl)g("upBaseUrl").value=r.baseUrl;if(r.model)g("upModel").value=r.model;if(r.monthlyCapUsd)g("upCap").value=r.monthlyCapUsd;if(r.priceInPer1M)g("upPriceIn").value=r.priceInPer1M;if(r.priceOutPer1M)g("upPriceOut").value=r.priceOutPer1M;g("upPriority").value=r.priority;g("upEnabled").checked=!!r.configuredEnabled;}function load(){fetch("/api/user-paid").then(function(x){return x.json();}).then(draw).catch(function(){g("upStatus").textContent="Chưa xem được trạng thái API trả phí. CAI vẫn chỉ dùng dịch vụ miễn phí.";});}g("upSave").onclick=function(){var body={action:"save",baseUrl:g("upBaseUrl").value,model:g("upModel").value,monthlyCapUsd:Number(g("upCap").value),priceInPer1M:Number(g("upPriceIn").value),priceOutPer1M:Number(g("upPriceOut").value),priority:g("upPriority").value,enabled:g("upEnabled").checked,acknowledged:g("upAck").checked};var k=g("upKey").value.trim();if(k)body.key=k;fetch("/api/user-paid",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(x){return x.json();}).then(function(r){g("upKey").value="";g("upMsg").textContent=r.notice||"Đã lưu.";if(r.ok)draw(r);}).catch(function(){g("upMsg").textContent="Chưa lưu được, bạn thử lại giúp CAI.";});};g("upDeleteKey").onclick=function(){if(!confirm("Xóa khóa trả phí khỏi máy này? CAI sẽ không dùng khóa này nữa. Bạn vẫn dùng được các dịch vụ miễn phí, và có thể nhập khóa lại sau."))return;fetch("/api/user-paid",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"delete-key"})}).then(function(x){return x.json();}).then(function(r){g("upMsg").textContent=r.notice||"Đã xóa khóa.";load();}).catch(function(){});};load();})();</script></section>'
    + '<section class="card" id="tu-hoc"><h2>Tự học từ kinh nghiệm</h2>'
    + '<p><small>CAI học gì: chỉ bài học từ việc đã kiểm chứng. Áp chưa: chưa, đề xuất phải qua cổng đo riêng trên việc chưa thấy và bạn duyệt mới áp dụng. File của bạn không tự đổi, không đổi quyền/khóa/tiền. Xấu thì quay lui và báo bạn.</small></p>'
    + '<p id="rsiStatus" role="status">Đang kiểm tra…</p>'
    + '<p><label>Chế độ tự học <select id="rsiMode" aria-label="Chế độ tự học từ kinh nghiệm"><option value="ask">Hỏi tôi trước</option><option value="on">Bật</option><option value="pause7">Tạm dừng 7 ngày</option><option value="off">Tắt</option></select></label> <button type="button" id="rsiSaveMode">Lưu</button> <button type="button" id="rsiClear">Xóa tất cả bài học</button></p>'
    + '<div id="rsiLessons"></div><p id="rsiMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};function post(body){return fetch("/api/rsi",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(x){return x.json();});}function draw(r){if(!r||!r.ok)return;g("rsiStatus").textContent=r.notice;g("rsiMode").value=r.mode;var box=g("rsiLessons");box.textContent="";(r.lessons||[]).forEach(function(l){var d=document.createElement("div");var t=document.createElement("p");t.textContent="Bài học: "+l.title+" — trạng thái: "+l.status+" (áp chưa: "+(l.status==="accepted"?"đã nhận, áp thật qua cổng đo riêng":"chưa")+")";d.appendChild(t);[["accept","Nhận"],["reject","Không"],["view","Xem"],["delete","Xóa"],["off","Tắt tự học"]].forEach(function(a){var b=document.createElement("button");b.type="button";b.textContent=a[1];b.onclick=function(){post({action:"decide",id:l.id,decision:a[0]}).then(function(x){g("rsiMsg").textContent=x.notice||"";load();}).catch(function(){});};d.appendChild(b);});box.appendChild(d);});if(!(r.lessons||[]).length)box.textContent="Chưa có bài học nào.";}function load(){fetch("/api/rsi").then(function(x){return x.json();}).then(draw).catch(function(){g("rsiStatus").textContent="Chưa xem được trạng thái tự học.";});}g("rsiSaveMode").onclick=function(){post({action:"mode",mode:g("rsiMode").value}).then(function(r){g("rsiMsg").textContent=r.notice||"Đã lưu.";load();}).catch(function(){});};g("rsiClear").onclick=function(){post({action:"clear"}).then(function(r){g("rsiMsg").textContent=r.notice||"";load();}).catch(function(){});};load();})();</script></section>'
    + '<section class="card" id="tu-bao-loi"><h2>Tự báo lỗi (Sentry)</h2>'
    + '<p><small>CAI tự bắt lỗi trên trang này cho nút Báo lỗi. Bật mục này thì lỗi đã lọc (không khóa, không nội dung riêng) tự gửi tới Sentry để sửa nhanh hơn. Tắt là không gửi đi đâu.</small></p>'
    + '<p id="sentryStatus" role="status">Đang kiểm tra…</p>'
    + '<p><label><input type="checkbox" id="sentryEnabled" aria-label="Bật tự gửi báo lỗi đã lọc tới Sentry"> Gửi báo lỗi tự động để CAI sửa nhanh hơn</label></p>'
    + '<p><label>Mã kết nối Sentry (DSN) <input type="password" id="sentryDsn" aria-label="Mã kết nối Sentry DSN" placeholder="Dán DSN vào đây, chỉ lưu trên máy này" autocomplete="off" style="min-width:280px"></label></p>'
    + '<p><button type="button" id="sentrySave">Lưu</button> <button type="button" id="sentryTest">Gửi lỗi thử</button></p>'
    + '<p id="sentryMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};function draw(r){if(!r||!r.ok)return;g("sentryStatus").textContent=r.notice;g("sentryEnabled").checked=!!r.enabled;g("sentryDsn").placeholder=r.dsnSource==="beta"?"Bản beta đã có mã sẵn, không cần dán (dán mới chỉ khi muốn thay)":r.hasDsn?"Đã có DSN trên máy này (dán mới để thay)":"Dán DSN vào đây, chỉ lưu trên máy này";}function load(){fetch("/api/sentry").then(function(x){return x.json();}).then(draw).catch(function(){g("sentryStatus").textContent="Chưa xem được trạng thái tự báo lỗi.";});}function post(body){return fetch("/api/sentry",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(x){return x.json();});}g("sentrySave").onclick=function(){var body={action:"save",enabled:g("sentryEnabled").checked};var d=g("sentryDsn").value.trim();if(d)body.dsn=d;post(body).then(function(r){g("sentryDsn").value="";g("sentryMsg").textContent=r.notice||"Đã lưu.";draw(r);}).catch(function(){g("sentryMsg").textContent="Chưa lưu được, bạn thử lại giúp CAI.";});};g("sentryTest").onclick=function(){post({action:"test"}).then(function(r){g("sentryMsg").textContent=r.notice||"";}).catch(function(){g("sentryMsg").textContent="Chưa gửi được lỗi thử.";});};load();})();</script></section>'
    + '<section class="card" id="tu-dang-nhap"><h2>Tự đăng nhập khi bạn vắng mặt</h2>'
    + '<p><small>CAI dùng trình duyệt riêng của CAI trên máy này. Mật khẩu chỉ lấy từ kho khóa hệ điều hành và điền thẳng vào đúng trang; không hiện ở đây, không có ô nhập mật khẩu trong mục này. Gặp giấy tờ, thẻ, mã điện thoại, ký văn bản hay CAPTCHA thì CAI dừng chờ bạn.</small></p>'
    + '<p id="autoLoginStatus" role="status">Đang kiểm tra…</p>'
    + '<p><label><input type="checkbox" id="autoLoginGoogle" aria-label="Đã đăng nhập Google trong trình duyệt CAI"> Đã đăng nhập Google trong trình duyệt CAI</label> <button type="button" id="autoLoginOpen">Mở trình duyệt CAI để đăng nhập Google một lần</button></p>'
    + '<p><label>Email đăng ký mặc định <input type="email" id="autoLoginAccount" aria-label="Email đăng ký mặc định" autocomplete="off" placeholder="email dùng để đăng ký" style="min-width:240px"></label> <small>Tự lưu khi bạn sửa xong, không cần bấm Lưu.</small></p>'
    + '<p><label>Trang được phép ký ví đăng nhập <input type="text" id="autoLoginWalletSite" aria-label="Trang được phép ký ví đăng nhập" placeholder="vd example.com" style="min-width:200px"></label> <button type="button" id="autoLoginAllowWallet">Cho phép trang này</button> <button type="button" id="autoLoginDenyWallet">Gỡ trang này</button></p>'
    + '<p id="autoLoginWalletList" role="status"></p>'
    + '<h3>Lần tự đăng nhập gần đây</h3><ul id="autoLoginLedger"></ul>'
    + '<p id="autoLoginMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};'
    + 'function draw(r){if(!r||!r.ok)return;var b=r.browserLogin||{},k=r.keyStore||{},m=r.signupMailbox||{};'
    + 'g("autoLoginStatus").textContent=(b.chromiumAvailable?"Trình duyệt CAI sẵn sàng. ":"Chưa thấy Chromium trên máy này. ")+(k.available?"Kho khóa hệ điều hành dùng được. ":"Kho khóa hệ điều hành chưa dùng được, CAI sẽ không điền mật khẩu. ")+(m.configured?"Hộp thư đăng ký riêng đã cấu hình.":"Chưa có hộp thư đăng ký riêng.");'
    + 'g("autoLoginGoogle").checked=!!b.googleReady;'
    + 'if(document.activeElement!==g("autoLoginAccount"))g("autoLoginAccount").value="";'
    + 'g("autoLoginAccount").placeholder=b.hasDefaultAccount?("Đã lưu: "+b.defaultAccount+" (gõ email mới để thay)"):"email dùng để đăng ký";'
    + 'var sites=(r.walletAllowlist&&r.walletAllowlist.walletSites)||[];'
    + 'g("autoLoginWalletList").textContent=sites.length?("Trang được phép ký ví: "+sites.join(", ")):"Chưa cho phép trang nào ký ví.";'
    + 'var ul=g("autoLoginLedger");ul.innerHTML="";var rows=(r.recentLedger||[]).slice(-5).reverse();'
    + 'if(!rows.length){var li=document.createElement("li");li.textContent="Chưa có lần tự đăng nhập nào.";ul.appendChild(li);}'
    + 'rows.forEach(function(e){var li=document.createElement("li");li.textContent=(e.ts||"")+" · "+(e.site||"")+" · "+(e.method||"")+" · "+(e.outcome||"")+(e.reason?(" ("+e.reason+")"):"");ul.appendChild(li);});}'
    + 'function load(){fetch("/api/auto-login").then(function(x){return x.json();}).then(draw).catch(function(){g("autoLoginStatus").textContent="Chưa xem được trạng thái tự đăng nhập.";});}'
    + 'function post(body){return fetch("/api/auto-login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(x){return x.json();});}'
    + 'g("autoLoginGoogle").onchange=function(){post({action:"save-browser-settings",googleReady:g("autoLoginGoogle").checked}).then(function(r){draw(r);g("autoLoginMsg").textContent="Đã tự lưu.";}).catch(function(){});};'
    + 'g("autoLoginAccount").onchange=function(){post({action:"save-browser-settings",defaultAccount:g("autoLoginAccount").value}).then(function(r){draw(r);g("autoLoginMsg").textContent="Đã tự lưu email đăng ký.";}).catch(function(){});};'
    + 'g("autoLoginOpen").onclick=function(){post({action:"open-browser"}).then(function(r){g("autoLoginMsg").textContent=r.notice||"";}).catch(function(){});};'
    + 'g("autoLoginAllowWallet").onclick=function(){post({action:"allow-wallet",site:g("autoLoginWalletSite").value}).then(function(r){draw(r);g("autoLoginMsg").textContent=r.notice||"";}).catch(function(){});};'
    + 'g("autoLoginDenyWallet").onclick=function(){post({action:"deny-wallet",site:g("autoLoginWalletSite").value}).then(function(r){draw(r);g("autoLoginMsg").textContent=r.notice||"";}).catch(function(){});};'
    + 'load();})();</script></section>'
    + '<section class="card" id="ca-nhan-hoa"><h2>Cá nhân hóa giao diện</h2>'    + '<p><small>Chỉnh theo ý bạn, CAI nhớ trên máy này.</small></p>'    + '<p>Màu sáng tối<br><button type="button" data-theme-choice="system">Theo hệ thống</button> <button type="button" data-theme-choice="light">Sáng</button> <button type="button" data-theme-choice="dark">Tối</button></p>'    + '<p>Màu chủ đạo<br><button type="button" class="swatch" data-accent="#0a7a5c" style="background:#0a7a5c" aria-label="Màu xanh"></button> <button type="button" class="swatch" data-accent="#6d5bd0" style="background:#6d5bd0" aria-label="Màu tím"></button> <button type="button" class="swatch" data-accent="#e07b2a" style="background:#e07b2a" aria-label="Màu cam"></button> <button type="button" class="swatch" data-accent="#d6537a" style="background:#d6537a" aria-label="Màu hồng"></button> <button type="button" class="swatch" data-accent="#2a7ae0" style="background:#2a7ae0" aria-label="Màu dương"></button></p>'    + '<p><label><input type="checkbox" id="mascotOn" aria-label="Hiện linh vật CAI" checked> Hiện linh vật CAI</label></p></section>'
    + '<section class="card" id="mac-dinh-theo-mang"><h2>Quốc gia, múi giờ, ngôn ngữ</h2>'
    + '<p><small>CAI đoán mặc định theo mạng qua ip-api.com (không cần tài khoản hay khóa) để bạn khỏi cài tay. Chỉ là mặc định sửa được: tắt hoặc sửa tay bất cứ lúc nào, sửa tay không bị đo lại ghi đè. Bản miễn phí không có mã hóa HTTPS nên CAI không dùng kết quả này cho bảo mật, quyền hay thanh toán. CAI không lưu địa chỉ IP của bạn.</small></p>'
    + '<p id="ipLocaleStatus" role="status">Đang kiểm tra…</p>'
    + '<p><label><input type="checkbox" id="ipLocaleEnabled" aria-label="Bật đoán quốc gia múi giờ ngôn ngữ theo mạng"> Đoán mặc định theo mạng</label></p>'
    + '<p><label>Quốc gia <input id="ipLocaleCountry" aria-label="Quốc gia mặc định" autocomplete="off"></label> <label>Mã nước <input id="ipLocaleCountryCode" aria-label="Mã quốc gia hai chữ" maxlength="2" size="3" autocomplete="off"></label></p>'
    + '<p><label>Múi giờ <input id="ipLocaleTimezone" aria-label="Múi giờ mặc định" placeholder="Asia/Ho_Chi_Minh" autocomplete="off"></label> <label>Ngôn ngữ <input id="ipLocaleLanguage" aria-label="Ngôn ngữ mặc định" placeholder="vi" maxlength="8" size="6" autocomplete="off"></label></p>'
    + '<p><button type="button" id="ipLocaleSave">Lưu sửa tay</button> <button type="button" id="ipLocaleRefresh">Đo lại theo mạng</button> <button type="button" id="ipLocaleReset">Bỏ sửa tay</button></p>'
    + '<p id="ipLocaleMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};function post(body){return fetch("/api/ip-locale",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(x){return x.json();});}function draw(r){if(!r||r.enabled===undefined){if(r&&r.notice)g("ipLocaleMsg").textContent=r.notice;return;}g("ipLocaleStatus").textContent=r.notice||"";g("ipLocaleEnabled").checked=!!r.enabled;g("ipLocaleCountry").value=r.country||"";g("ipLocaleCountryCode").value=r.countryCode||"";g("ipLocaleTimezone").value=r.timezone||"";g("ipLocaleLanguage").value=r.language||"";}function load(auto){fetch("/api/ip-locale").then(function(x){return x.json();}).then(function(r){draw(r);if(auto&&r.enabled&&!r.manual&&!r.country&&!r.timezone){post({action:"refresh"}).then(draw).catch(function(){});}}).catch(function(){g("ipLocaleStatus").textContent="Chưa xem được mặc định theo mạng.";});}g("ipLocaleEnabled").onchange=function(){post({action:"save",enabled:g("ipLocaleEnabled").checked}).then(function(r){g("ipLocaleMsg").textContent=r.notice||"Đã lưu.";draw(r);}).catch(function(){g("ipLocaleMsg").textContent="Chưa lưu được, bạn thử lại giúp CAI.";});};g("ipLocaleSave").onclick=function(){post({action:"save",enabled:g("ipLocaleEnabled").checked,manualFields:{country:g("ipLocaleCountry").value,countryCode:g("ipLocaleCountryCode").value,timezone:g("ipLocaleTimezone").value,language:g("ipLocaleLanguage").value}}).then(function(r){g("ipLocaleMsg").textContent=r.notice||"Đã lưu sửa tay.";draw(r);}).catch(function(){g("ipLocaleMsg").textContent="Chưa lưu được, bạn kiểm tra múi giờ rồi thử lại giúp CAI.";});};g("ipLocaleRefresh").onclick=function(){post({action:"refresh",force:true}).then(function(r){g("ipLocaleMsg").textContent=r.notice||"";draw(r);}).catch(function(){g("ipLocaleMsg").textContent="Chưa đo lại được, kiểm tra mạng rồi thử lại giúp CAI.";});};g("ipLocaleReset").onclick=function(){post({action:"reset"}).then(function(r){g("ipLocaleMsg").textContent=r.notice||"Đã bỏ sửa tay.";draw(r);}).catch(function(){});};load(true);})();</script></section>'
    + '<section class="card" id="ocr-doc-chu"><h2>Đọc chữ từ ảnh/PDF scan (OCR)</h2>'
    + '<p><small>CAI đọc chữ trong ảnh chụp, hóa đơn, PDF scan ngay trên máy này, file không gửi đi đâu. Gói OCR tải riêng một lần khoảng 140 MB, bản chính không nặng thêm. Chưa cài thì CAI vẫn đọc PDF có chữ như cũ. Nếu trên máy đọc chưa được và bạn tick ô “tài liệu công khai” ở phần thêm sách, CAI mới gửi file tới VLM Run ẩn danh (100 lượt/ngày, không cần khóa, không tự trừ tiền) để đọc dự phòng; không tick thì file không rời máy.</small></p>'
    + '<p id="ocrStatus" role="status">Đang kiểm tra…</p>'
    + '<p><button type="button" id="ocrInstall">Cài OCR (tải khoảng 140 MB)</button></p>'
    + '<p id="ocrMsg" role="status"></p>'
    + '<script>(function(){var g=function(id){return document.getElementById(id);};function draw(r){if(!r)return;g("ocrStatus").textContent=r.notice||"";g("ocrInstall").disabled=!!r.ready;g("ocrInstall").textContent=r.ready?"Đã cài OCR":"Cài OCR (tải khoảng 140 MB)";}fetch("/api/ocr").then(function(x){return x.json();}).then(draw).catch(function(){g("ocrStatus").textContent="Chưa xem được trạng thái OCR.";});g("ocrInstall").onclick=function(){g("ocrInstall").disabled=true;g("ocrMsg").textContent="Đang tải và cài OCR, vài phút tùy mạng. Bạn cứ để nguyên trang này.";fetch("/api/ocr",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"install"})}).then(function(x){return x.json();}).then(function(r){g("ocrMsg").textContent=r.notice||"";draw(r);}).catch(function(){g("ocrInstall").disabled=false;g("ocrMsg").textContent="Chưa cài được OCR, kiểm tra mạng rồi thử lại giúp CAI.";});};})();</script></section>'
    + '<section class="card" id="giong-cai-dat"><h2>Giọng đọc và cách nói chuyện</h2>'
    + '<p><small>Chỉ mở khi bạn muốn đổi giọng miền, giọng nam/nữ, tốc độ, gọi Ê CAI hay cách CAI nói chuyện. Bình thường không cần đụng vào.</small></p>'
    + '<label>Giọng miền: <select id=voiceRegion aria-label="Giọng đọc miền Bắc Trung Nam"><option value=bac>Bắc</option><option value=trung>Trung</option><option value=nam>Nam</option></select></label> <label>Giọng nam/nữ: <select id=voiceGender aria-label="Giọng nam hoặc nữ"><option value=female>Nữ</option><option value=male>Nam</option></select></label> <label>Tốc độ <input id=voiceRate aria-label="Tốc độ giọng đọc" type=range min=0.7 max=1.5 step=0.1 value=1></label> <button type=button id=voicePreview>Nghe thử</button> <button type="button" id="ttsTest">Đo giọng trực tuyến và trên máy</button> <span id="ttsTestResult" role="status"></span> <label>Giọng đọc trên máy: <select id=voiceEngine aria-label="Chọn giọng tự nhiên hoặc giọng đúng miền"><option value=auto>Tự nhiên gần nhất</option><option value=espeak-ng>Đúng miền/giới (giọng máy)</option></select></label> <span id=voiceNative role=status></span> <label>Bộ đọc ngoại tuyến: <select id=ttsEngine aria-label="Chọn bộ đọc ngoại tuyến"><option value=vivut selected>Nhanh nhẹ (ViVút) — mặc định</option><option value=donglao>Cân bằng (DongLao)</option><option value=vieneu>Giọng ba miền (VieNeu)</option></select></label> <span id=ttsEngineNote role=status>ViVút nhanh nhẹ nhất, chưa có giọng Trung (vai Trung dùng giọng dự phòng), tiếng Anh đọc gần âm tiếng Việt.</span> <span id=vieneuNow role=status>Giọng đang dùng: giọng cũ</span> <button type=button id=vieneuChange>Đổi giọng</button> <span id=vieneuPack role=status></span> <button type=button id=vieneuDownload hidden>Tải giọng đọc (khoảng 260 MB, xong dùng ngoại tuyến)</button> <button type=button id=vieneuLater hidden>Để sau</button> <button type=button id=vieneuDelete hidden>Xóa gói giọng</button><div id=vieneuPanel hidden><p><small>Giọng gợi ý cân bằng Bắc, Trung, Nam. Nghe thử cùng một câu mẫu.</small></p><label>Lọc miền: <select id=vieneuRegion aria-label="Lọc giọng theo miền"><option value="">Tất cả miền</option><option value=bac>Bắc</option><option value=trung>Trung</option><option value=nam>Nam</option></select></label> <label>Lọc giới tính: <select id=vieneuGender aria-label="Lọc giọng theo giới tính"><option value="">Nữ và Nam</option><option value=female>Nữ</option><option value=male>Nam</option></select></label> <label>Tìm tên: <input id=vieneuSearch aria-label="Tìm tên giọng" type=search></label><div id=vieneuCards></div><label><input type=checkbox id=vieneuRotate aria-label="Đổi giọng mỗi đoạn"> Đổi giọng mỗi đoạn (không mặc định; lỗi, xin quyền và hướng dẫn quan trọng luôn dùng giọng chính)</label> <label>Giọng thứ hai: <select id=vieneuVoice2 aria-label="Giọng luân phiên thứ hai"></select></label> <label>Giọng thứ ba: <select id=vieneuVoice3 aria-label="Giọng luân phiên thứ ba"><option value="">Không dùng giọng thứ ba</option></select></label> <button type=button id=vieneuSingle>Chỉ dùng một giọng</button></div><div id=vieneuReadBar hidden><button type=button id=vieneuPause>Tạm dừng</button> <button type=button id=vieneuResume>Nghe tiếp</button> <button type=button id=vieneuStop style="font-size:1.1rem;padding:.5rem 1rem">Dừng đọc</button> <label>Tốc độ: <select id=vieneuSpeed aria-label="Tốc độ đọc"><option value=0.8>Chậm</option><option value=1 selected>Vừa</option><option value=1.3>Nhanh</option><option value=1.5>1.5x</option><option value=2>2x</option><option value=2.5>2.5x</option><option value=3>3x</option></select></label> <span id=vieneuReading role=status></span></div><div id=storyCast><h3>Nghe truyện phân vai</h3><p><small>Dán truyện hoặc mở tệp txt. CAI tự tách lời dẫn và lời thoại, gán giọng người dẫn và từng nhân vật, ghi nhớ vị trí đọc theo từng truyện.</small></p><textarea id=storyText aria-label="Nội dung truyện" rows=6 style="width:100%" placeholder="Dán truyện vào đây…"></textarea><label>Chọn tệp sách (txt, epub, mobi, pdf, docx, html): <input type=file id=storyFile aria-label="Mở tệp truyện" accept=".txt,.md,.epub,.prc,.mobi,.pdf,.docx,.doc,.html,.htm"></label> <label>Liên kết truyện: <input id=storyUrl aria-label="Liên kết truyện" type=url placeholder="https://…"></label> <button type=button id=storyUrlBtn>Tải từ liên kết</button><label><input type=checkbox id=storyJina checked aria-label="Dùng Jina Reader lấy nội dung chính từ liên kết truyện"> Dùng Jina Reader lấy nội dung chính (lọc quảng cáo/menu)</label> <small id=storyJinaNote>Tải từ liên kết: CAI gửi liên kết tới Jina Reader để lấy nội dung chính, không gửi tệp trên máy. Tắt ô này thì tải thẳng từ trang.</small><label><input type=checkbox id=storyOcrOnline aria-label="Tài liệu công khai, cho phép OCR dự phòng VLM Run khi trên máy đọc chưa được"> Tài liệu công khai: nếu trên máy đọc chưa được, cho phép gửi VLM Run ẩn danh đọc OCR dự phòng (không tick cho tài liệu riêng tư)</label><label><input type=checkbox id=storyCoverOnline checked aria-label="Tra bìa sách trên Open Library khi thêm sách"> Tra bìa sách khi thêm sách</label> <small>Khi thêm sách, CAI có thể gửi ISBN (hoặc tên sách + tác giả) tới Open Library để tìm bìa, rồi lưu bìa trên máy. Tắt ô này thì CAI không gửi gì, dùng bìa chữ. Bìa có sẵn trong sách luôn được ưu tiên.</small><div class="storyAddRow" id="storyAddRow"><button type="button" id="storyAddBtn" disabled>Thêm vào thư viện</button><span id="storyAddHint" role="status">Chưa thêm được: chọn tệp, dán liên kết hoặc dán nội dung truyện trước.</span><button type="button" id="storyOpenAdded" hidden>Mở sách ngay</button><div id="storyImportProg" hidden><span id="storyProgStage">Đang nhận nội dung…</span><div class="storyProgTrack"><div class="storyProgBar"></div></div><button type="button" id="storyImportCancel" class="chipBtn">Hủy nhập</button></div></div><div><strong>Thư viện truyện</strong> <button type=button id=storyLibRefresh>Làm mới thư viện</button><div id=storyLibrary></div></div><label>Mục lục chương: <select id=storyToc aria-label="Mục lục chương"></select></label> <button type=button id=storyTocGo>Đọc từ chương này</button> <label>Tìm trong truyện: <input id=storySearch aria-label="Tìm trong truyện" type=search></label> <button type=button id=storySearchBtn>Tìm</button> <div id=storySearchResults></div> <button type=button id=storyBookmark>Đánh dấu chương/đoạn đang đọc</button> <span id=storyBookmarks role=status></span> <button type=button id=storySample>Dùng truyện mẫu</button> <button type=button id=storyParse>Phân vai</button> <span id=storyNotice role=status></span><div id=storyResume hidden><span id=storyResumeText></span> <button type=button id=storyResumeBtn>Nghe tiếp</button> <button type=button id=storyRestartBtn>Đọc lại từ đầu</button></div><div id=storyCastTable></div><p><small>Mặt nhân vật tạo ngay trên máy bằng DiceBear (kiểu Lorelei, CC0), không gửi tên nhân vật ra ngoài.</small></p><button type=button id=storyRead hidden>Đọc phân vai</button><div id=storyNow role=status></div><div id=storyReport role=status></div></div> <label><input type=checkbox id=wake aria-label="Bật gọi Ê CAI hoặc OK CAI"> Gọi “Ê CAI” để mở micro (đang tắt; bật lên CAI mới nghe, không lưu tiếng trước câu gọi)</label> <button type=button id=mute>Tắt micro nhanh</button> <span id=speakerState role=status>Lọc tiếng ồn: đang bật. Ghi mẫu giọng của bạn thì CAI nghe rõ bạn hơn khi đông người.</span> <button type=button id=enrollSpeaker>Ghi mẫu giọng của tôi</button> <button type=button id=forgetSpeaker>Xóa mẫu giọng</button> <label>Tên trợ lý: <input id=assistantName aria-label="Tên trợ lý" value=CAI maxlength=24></label> <button type=button id=rename>Đổi tên, nói thử</button> <label>Cà khịa vui: <select id=banter aria-label="Mức cà khịa vui"><option value=off>Tắt</option><option value=light selected>Nhẹ</option><option value=medium>Vừa</option></select></label> <label>Cách nói chuyện: <select id="personality" aria-label="Cách nói chuyện"><option value=friendly>Thân thiện vui vẻ</option><option value=gentle>Nhẹ nhàng tình cảm</option><option value=concise>Ngắn gọn nghiêm túc</option><option value=humorous>Hài hước</option></select></label> <button type=button id=savePersonality>Lưu cách nói chuyện</button></section>'
    + '<section class="card" aria-label="Dễ nhìn, dễ bấm"><h2>Dễ nhìn, dễ bấm</h2>'
    + '<button type="button" id="fontUp" aria-label="Chữ to hơn">Chữ to hơn (Alt++)</button>'
    + '<button type="button" id="fontDown" aria-label="Chữ nhỏ lại">Chữ nhỏ lại (Alt+-)</button>'
    + '<label><input type="checkbox" id="contrast" aria-label="Tương phản cao"> Tương phản cao</label> '
    + '<label><input type="checkbox" id="lightMode" aria-label="Chế độ nhẹ cho máy yếu hoặc pin yếu"> Nhẹ máy, đỡ tốn pin</label>'
    + '<p><small>Phím tắt: Alt+M nói, Alt+S Cần giúp đỡ, Alt+V việc mẫu, Tab di chuyển giữa các nút.</small></p></section>'
    + '<section class="card"><details class="sampleBox"><summary>Mẫu để thử</summary><p><small>Chọn một mẫu để xem CAI làm. Mẫu thử không sửa file của bạn.</small></p>' + tasks + '</details></section>'
    + '<section class="card" id="giao-viec"><h2>Giao việc</h2>'
    + '<label for="freePrompt">Việc bạn muốn giao</label><br>'
    + '<div class="mascot" aria-hidden="true"><svg viewBox="0 0 100 100"><g class="antenna"><line x1="50" y1="24" x2="50" y2="12" stroke="var(--accent)" stroke-width="4" stroke-linecap="round"/><circle cx="50" cy="9" r="5" fill="#ffc24b"/></g><ellipse cx="50" cy="58" rx="34" ry="30" fill="var(--accent)"/><ellipse cx="50" cy="63" rx="24" ry="20" fill="#ffffff" opacity=".92"/><circle class="eye" cx="41" cy="54" r="4.5" fill="#22312b"/><circle class="eye" cx="59" cy="54" r="4.5" fill="#22312b"/><path d="M42 66 Q50 73 58 66" stroke="#22312b" stroke-width="3.5" fill="none" stroke-linecap="round"/><circle cx="33" cy="63" r="4" fill="#ffc24b" opacity=".85"/><circle cx="67" cy="63" r="4" fill="#ffc24b" opacity=".85"/><g class="arm"><path d="M80 62 Q92 54 90 42" stroke="var(--accent)" stroke-width="7" fill="none" stroke-linecap="round"/></g><path d="M20 62 Q10 70 14 80" stroke="var(--accent)" stroke-width="7" fill="none" stroke-linecap="round"/></svg></div>'
    + '<div class="modeRow" role="tablist" aria-label="Chế độ của CAI"><button type="button" id="modeChat" class="modeBtn active" role="tab" aria-selected="true">Hỏi nhanh</button><button type="button" id="modeTask" class="modeBtn" role="tab" aria-selected="false">Nhiệm vụ</button><button type="button" id="handsBtn" class="modeBtn handsBtn" aria-pressed="false" title="Rảnh tay: nói luôn, CAI nghe và đọc trả lời. Bấm lại để tắt" aria-label="Bật rảnh tay"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-6l-3 2.5V10H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><circle cx="9.5" cy="6.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="12" cy="6.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="14.5" cy="6.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="6.5" cy="16" r="2.3"/><path d="M2.5 21c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5"/><circle cx="17.5" cy="16" r="2.3"/><path d="M13.5 21c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5"/></svg></button></div><div class="toolChips" id="toolChips" role="group" aria-label="Việc hay làm" hidden><span>Việc hay làm:</span><button type="button" class="toolChip" data-tool="repair" aria-pressed="false">Sửa máy</button><button type="button" class="toolChip" data-tool="setup" aria-pressed="false">Cài đặt máy</button><button type="button" class="toolChip" data-tool="screen" aria-pressed="false">Màn hình</button><button type="button" class="toolChip" data-tool="web" aria-pressed="false">Duyệt web</button></div>'
    + '<div style="display:flex;gap:.5rem;align-items:center;margin:.2rem .2rem .4rem"><span id="caiStatus" role="status" hidden>Sẵn sàng</span><button type="button" id="caiStop" hidden>⏹ Dừng</button></div>'
    + '<div id="resultBox" aria-label="Khung kết quả"></div>'
    + '<div class="attachRow" id="suggestRow"><span class="suggestLabel">Thử ngay:</span><button type="button" class="suggestChip" data-go="doc-truyen">Nghe truyện</button><button type="button" class="suggestChip" data-fill="Sắp xếp thư mục Tải xuống giúp tôi">Sắp xếp thư mục Tải xuống</button><button type="button" class="suggestChip" data-fill="Tóm tắt tài liệu này giúp tôi: ">Tóm tắt tài liệu</button><button type="button" class="suggestChip" data-go="nang-cao-may">Kiểm tra máy tính</button></div>'
    + '<div><div class="promptRow"><textarea id="freePrompt" aria-label="Việc bạn muốn giao cho CAI" rows="3" maxlength="2000" placeholder="Trò chuyện…"></textarea><button type="button" id="mic" aria-label="Chạm để trò chuyện qua lại, chạm lại để tắt. Bấm giữ để ghi vài câu, thả ra là kết thúc" title="Chạm: trò chuyện qua lại · Bấm giữ: ghi vài câu, thả là kết thúc" style="touch-action:none">🎤</button><button type="button" id="freeRun" aria-label="Gửi cho CAI" title="Gửi cho CAI">➤</button></div>'
    + '<div style="display:flex;gap:.4rem;flex-wrap:wrap;align-items:center"><button type="button" id="attach" aria-label="Đính kèm file, hình hoặc tài liệu" title="Đính kèm">📎</button><input type="file" id="attachInput" aria-label="Đính kèm file, hình hoặc tài liệu" multiple hidden accept="image/*,.pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.rtf"><span id="trBar" style="display:inline-flex;gap:.3rem;align-items:center;flex-wrap:wrap" title="Dịch đoạn trong ô Trò chuyện bằng nguồn miễn phí, hết lượt tự đổi nguồn dự phòng, không gửi email của bạn, không tự trừ tiền. Đừng dán mật khẩu hay nội dung bí mật."><span style="font-size:.9rem">Dịch</span><select id="trFrom" aria-label="Ngôn ngữ gốc" style="min-height:40px"><option value="en">Anh</option><option value="vi">Việt</option><option value="ja">Nhật</option><option value="ko">Hàn</option><option value="zh">Trung</option><option value="fr">Pháp</option><option value="de">Đức</option><option value="es">Tây Ban Nha</option><option value="ru">Nga</option><option value="th">Thái</option></select><button type="button" id="trSwap" aria-label="Đổi chiều dịch" style="min-height:40px">⇄</button><select id="trTo" aria-label="Ngôn ngữ đích" style="min-height:40px"><option value="vi">Việt</option><option value="en">Anh</option><option value="ja">Nhật</option><option value="ko">Hàn</option><option value="zh">Trung</option><option value="fr">Pháp</option><option value="de">Đức</option><option value="es">Tây Ban Nha</option><option value="ru">Nga</option><option value="th">Thái</option></select><button type="button" id="trGo" aria-label="Dịch đoạn trong ô Trò chuyện" style="min-height:40px">Dịch</button></span><label style="font-size:.9rem"><input type="checkbox" id="ttsOn" aria-label="Tự đọc câu trả lời" checked> Tự đọc câu trả lời</label><label style="font-size:.9rem" title="Tích: Enter gửi, Shift+Enter xuống dòng. Bỏ tích: Enter xuống dòng, Ctrl+Enter gửi"><input type="checkbox" id="enterSend" aria-label="Enter để gửi" checked> Enter để gửi</label> <select id="ttsWhere" aria-label="Giọng đọc trên máy hay trực tuyến" style="font-size:.9rem"><option value="local">Giọng trên máy</option><option value="online" selected>Giọng trực tuyến</option></select><button type="button" id="optionsToggle" aria-label="Cài đặt giọng" title="Cài đặt giọng">⚙</button></div></div>'
    + '<div class="attachRow" id="attachRow"></div>'
    + '<span id="lamp" role="status" aria-label="Micro đang tắt" title="Micro đang tắt"><span class="micIcon" aria-hidden="true"><i></i><i></i><i></i></span></span><p id="heard" aria-live="polite"></p>'
    + '<div id="runSteps" hidden><p style="margin:.7rem .2rem .3rem"><b>Đang chạy việc</b> <span id="runClock" role="status"></span></p>'
    + '<ol id="runStepList" style="list-style:none;margin:.2rem;padding:0 .2rem"></ol></div>'
    + '<p id="freeProgress" role="status"></p><pre id="freeResult" aria-live="polite" style="white-space:pre-wrap"></pre></section>'
    + '<section class="card" id="lich-su"><h2>Nhiệm vụ đã làm</h2>'
    + '<p>Gõ vài chữ để tìm lại yêu cầu cũ, không dấu cũng được. Bấm vào một yêu cầu để xem lại kết quả.</p>'
    + '<label for="historySearch">Từ cần tìm</label> <input id="historySearch" aria-label="Từ cần tìm trong lịch sử việc" type="search" style="font-size:1.05rem"> '
    + '<button type="button" id="historyFind">Tìm</button> <button type="button" id="historyAll">Xem tất cả</button> '
    + '<div class="dangerRow"><button type="button" id="historyDeleteAll" class="dangerBtn">Xóa toàn bộ lịch sử</button></div>'
    + '<div id="historyList" aria-live="polite"></div><pre id="historyDetail" style="white-space:pre-wrap"></pre></section>'
    + '<section class="card"><h2>Việc mẫu thật, miễn phí</h2>'
    + '<p>CAI giao một việc mẫu công khai cho bộ não AI miễn phí mặc định của OpenCode, không cần chìa khóa, không tự trừ tiền. Xong CAI kiểm chứng độc lập rồi báo kết quả. Hết quota thì CAI dừng an toàn và báo chờ hồi phục.</p>'
    + '<button type="button" id="sampleRun">Làm việc mẫu thật (Alt+V)</button>'
    + '<p id="sampleProgress" role="status">Chưa chạy.</p><pre id="sampleResult" aria-live="polite"></pre></section>'
    + '<section class="card" id="viec-do"><h2>Việc đang dở và quyền của bạn</h2>'
    + '<p>Nếu mất mạng, hết lượt miễn phí, mất điện hay đóng CAI giữa việc: kết quả đã xong được lưu trong Lịch sử việc để mở lại; việc chưa xong bạn giao lại khi sẵn sàng, CAI không tự trừ tiền. Bấm Xem việc đang dở để xem việc đang chờ (nếu có) và quyền hiện tại của bạn.</p>'
    + '<p>Quyền mức Đơn giản cấp một lần, việc thường không hỏi lại; thu hồi bằng nút Bỏ quyền đã cho ở mục cấp quyền phía trên, hiệu lực ngay, dữ liệu giữ nguyên. Mức Nâng cao nằm trong Cài đặt, chỉ mở khi bạn cần.</p>'
    + '<button type="button" id="resilienceCheck">Xem việc đang dở</button>'
    + '<p id="resilienceMsg" role="status">Chưa xem.</p></section>'
    + '<section class="card" id="sap-xep"><h2>Sắp xếp file thật</h2>'
    + '<p>Sắp xếp file: bạn chọn một thư mục của riêng bạn, CAI xem trước kế hoạch di chuyển theo loại và tháng, bạn xác nhận rồi CAI mới làm. CAI sao lưu trước, không xóa file nào, không ghi đè file cũ, file mật khẩu và lối tắt trỏ ra ngoài bị chặn. Không ưng ý bấm Hoàn tác để về nguyên trạng.</p>'
    + '<label for="organizeDir">Thư mục của bạn</label> <input id="organizeDir" aria-label="Thư mục của bạn cần sắp xếp" type="text" readonly style="width:100%;max-width:26rem;font-size:1.05rem" placeholder="Chưa chọn thư mục"> <button type="button" id="organizePick">Chọn thư mục</button> <button type="button" id="organizeClear" hidden>Xóa lựa chọn</button><div id="organizePicker" hidden role="dialog" aria-label="Chọn thư mục"></div><br>'
    + '<button type="button" id="organizePreview">Xem trước kế hoạch</button>'
    + '<button type="button" id="organizeExecute" disabled>Đồng ý sắp xếp</button>'
    + '<button type="button" id="organizeUndo" disabled>Hoàn tác</button>'
    + '<p id="organizeMsg" role="status">Chưa xem trước.</p><pre id="organizePlan" style="white-space:pre-wrap"></pre>'
    + '</section>'
    + '<section class="card"><h2>Việc mẫu, làm thử từ đầu đến cuối</h2>'
    + '<p>Việc mẫu chạy ngay trên máy bạn, không sửa gì, không tốn lượt miễn phí. Bấm một nút việc thường ở trên để bắt đầu.</p>'
    + '<p id="drillProgress" role="status">Chưa bắt đầu.</p>'
    + '<button type="button" id="drillNext">Làm bước tiếp</button>'
    + '<button type="button" id="drillStop">Dừng</button>'
    + '<button type="button" id="drillUndo">Hoàn tác</button>'
    + '<button type="button" id="drillQuota">Thử khi hết lượt miễn phí</button>'
    + '<button type="button" id="drillResume">Làm tiếp</button>'
    + '<pre id="drillResult" aria-live="polite"></pre></section>'
    + stepHtml
    + '<section class="card" id="tro-giup"><h2>Tìm trợ giúp</h2>'
    + '<p>Gõ vài từ thường, gõ không dấu cũng được, ví dụ: het quota, bi ket, doi ten, mat mang, khoi phuc, go cai dat. CAI tìm ngay trên máy, không gửi gì ra mạng.</p>'
    + '<label for="kbSearch">Việc bạn cần trợ giúp</label> <input id="kbSearch" aria-label="Việc bạn cần trợ giúp" type="search" style="font-size:1.05rem" placeholder="Ví dụ: het quota"> '
    + '<button type="button" id="kbFind">Tìm trợ giúp</button>'
    + '<p id="kbMsg" role="status">Chưa tìm.</p><div id="kbResults" aria-live="polite"></div></section>'
    + '<section class="card" id="viec-lich">' + workCardHtml(true) + '</section>'
    + '<script>' + WORK_CLIENT_JS + '</script>'
    + '<section class="card" id="tai-nguyen">' + RESOURCE_CARD_HTML + '</section>'
    + '<script>' + RESOURCE_CLIENT_JS + '</script>'
    + '<section class="card" id="may-cua-toi"><h2>Máy tính của tôi</h2><p id="machineSummary" role="status">Đang xem tình trạng máy…</p><div class="machineCards" id="machineCards"></div><h3>Việc nên làm</h3><div id="machineTodo"><p>Chưa có việc nào cần làm theo số đo hiện tại.</p></div>'
    + '<p>CAI chỉ xem và đề xuất, không tự sửa máy thật hay cài driver. Nút thử chỉ diễn tập trong thư mục giả.</p>'
    + '<button type="button" id="machineCheck" class="nowrapBtn">Kiểm tra máy giúp tôi</button> '
    + '<button type="button" id="machineDrill" class="nowrapBtn">Thử dọn máy (thư mục giả)</button> <button type="button" id="machineRetry" class="nowrapBtn" hidden>Thử lại</button>'
    + '<p id="machineMsg" role="status">Chưa kiểm tra.</p><pre id="machineResult" aria-live="polite" style="white-space:pre-wrap"></pre></section>'
    + '<section class="card" id="goi-cai"><h2>Gọi CAI trên máy này</h2>'
    + '<p>Trên trang này bạn gọi CAI bằng nút nổi Ê CAI ở góc dưới. Khi đã cài lối gọi trên máy, bạn còn gọi được bằng biểu tượng ứng dụng hoặc phím tắt Ctrl+Alt+C; biểu tượng khay hệ thống tùy môi trường (GNOME cần tiện ích khay), tiện ích trình duyệt bản beta cài tay và không xin quyền nào. Tự khởi động khi đăng nhập mặc định tắt, chỉ bật khi bạn bấm đồng ý và tắt lại được ngay.</p>'
    + '<button type="button" id="autostartOn">Bật tự mở khi bật máy</button> '
    + '<button type="button" id="autostartOff">Tắt tự mở khi bật máy</button>'
    + '<p id="desktopMsg" role="status">Đang xem CAI có tự mở khi bật máy không…</p></section>'
    + '<section class="card" id="bi-ket"><h2>Cần giúp đỡ</h2><button type="button" id="stuck">Cần giúp đỡ</button> <button type="button" id="bugOpenHelp">Báo lỗi</button>'
    + '<p id="stuckMsg" role="status"></p><p><small>Bấm để CAI soạn báo lỗi gửi người hỗ trợ.</small></p></section>'
    + '<section class="card" id="ho-tro"><h2>Chat hỗ trợ</h2><p>Hỏi cách dùng CAI, trợ lý trả lời dựa trên tài liệu hướng dẫn của CAI ngay trong app. Không giải quyết được thì bấm Gửi phiếu hỗ trợ, CAI soạn gói báo lỗi đã che mật khẩu để gửi đội quản trị.</p><div id="supportLog" aria-live="polite"></div><div class="promptRow"><input id="supportInput" type="text" placeholder="Ví dụ: làm sao đổi giọng đọc?" aria-label="Câu hỏi hỗ trợ"><button type="button" id="supportSend">Hỏi</button></div><p><button type="button" id="supportTicket">Gửi phiếu hỗ trợ</button></p><p id="supportMsg" role="status"></p></section>'
    + '<script>(function(){var log=document.getElementById("supportLog"),inp=document.getElementById("supportInput"),msg=document.getElementById("supportMsg");function add(who,text){var d=document.createElement("div");d.className="chatRow "+(who==="Bạn"?"me":"cai");var b=document.createElement("div");b.className="chatBubble";b.textContent=who+": "+text;d.appendChild(b);log.appendChild(d);log.scrollTop=log.scrollHeight;}async function ask(){var q=inp.value.trim();if(!q)return;add("Bạn",q);inp.value="";msg.textContent="Đang tìm trong tài liệu CAI…";try{var r=await(await fetch("/api/kb?q="+encodeURIComponent(q))).json();var res=r.results||[];if(res.length){res.slice(0,2).forEach(function(e){add("CAI",e.title+" — "+e.answer);});msg.textContent="Chưa đúng ý? Bấm Gửi phiếu hỗ trợ để đội quản trị xem.";}else{add("CAI","Mình chưa tìm thấy trong tài liệu. Bạn mô tả rõ hơn, hoặc bấm Gửi phiếu hỗ trợ.");msg.textContent="";}}catch(e){msg.textContent="Chưa hỏi được, mạng hoặc CAI đang bận. Thử lại sau ít giây.";}}document.getElementById("supportSend").addEventListener("click",ask);inp.addEventListener("keydown",function(e){if(e.key==="Enter")ask();});document.getElementById("supportTicket").addEventListener("click",function(){document.getElementById("stuck").click();msg.textContent="Đã soạn phiếu hỗ trợ ở mục Cần giúp đỡ phía trên, đã che mật khẩu và chìa khóa.";});})();</script>'
    + '<script>'
    + 'const SR=window.SpeechRecognition||window.webkitSpeechRecognition;'
    + 'const mic=document.getElementById("mic"),lamp=document.getElementById("lamp"),heard=document.getElementById("heard");const setLamp=(state,label)=>{const st=document.getElementById("caiStatus");if(st)st.textContent=state==="on"?"🎤 Đang nghe":state==="rec"?"🔴 Đang ghi":state==="busy"?"Đang chép lời…":"Sẵn sàng";lamp.className=state;document.body.classList.toggle("mascot-listen",state==="on"||state==="rec");lamp.setAttribute("aria-label",label);lamp.title=label;};;let activeRec=null;'
    + 'const fillHeard=(t)=>{document.getElementById("freePrompt").value=t;heard.textContent="CAI nghe được: "+t+". Đã điền vào ô trên, bạn kiểm tra rồi bấm Giao việc.";if(document.getElementById("ttsOn").checked&&window.speechSynthesis){const u=new SpeechSynthesisUtterance("CAI nghe được: "+t);u.lang="vi-VN";speechSynthesis.speak(u);}};'
    + 'const wavB64Mic=(samples)=>{const n=samples.length;const buf=new ArrayBuffer(44+n*2);const v=new DataView(buf);const wstr=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i));};wstr(0,"RIFF");v.setUint32(4,36+n*2,true);wstr(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);wstr(36,"data");v.setUint32(40,n*2,true);for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.max(-32767,Math.min(32767,Math.round(samples[i]*32767))),true);let bin="";const bytes=new Uint8Array(buf);for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(bin);};'
    + 'const recordFallback=async(mode)=>{try{const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});const ctx=new AudioContext({sampleRate:16000});await ctx.resume().catch(()=>{});const src=ctx.createMediaStreamSource(stream);const proc=ctx.createScriptProcessor(4096,1,1);let chunks=[],heardVoice=false,silentMs=0,stopped=false,speaking=false,queue=Promise.resolve();mic.classList.add("listening");'
    + 'setLamp("on",mode==="chat"?"Đang nói chuyện, micro luôn mở":"Đang nghe, nói xong ngừng một lúc CAI tự tắt micro");'
    + 'const appendHeard=(t)=>{const box=document.getElementById("freePrompt");box.value=(box.value.trim()?box.value.trim()+" ":"")+t;heard.textContent="CAI nghe được: "+t+". Bạn kiểm tra rồi bấm Giao việc.";};'
    + 'const flush=()=>{const take=chunks;chunks=[];const had=heardVoice;heardVoice=false;silentMs=0;const total=take.reduce((a,c)=>a+c.length,0);if(!had||total<8000)return;const samples=new Float32Array(total);let off=0;for(const c of take){samples.set(c,off);off+=c.length;}'
    + 'queue=queue.then(async()=>{try{const r=await(await fetch("/api/voice-native/transcribe",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({wavBase64:wavB64Mic(samples)})})).json();const t=(r.transcript||"").trim();if(t&&mode==="chat")await converse(t);else if(t)appendHeard(t);}catch(_){}});};'
    + 'const addChat=(who,text)=>{const box=document.getElementById("resultBox");if(!box||!text)return;if(window.caiHideResultHint)window.caiHideResultHint();const row=document.createElement("div");row.className="chatRow"+(who==="me"?" me":"");const b=document.createElement("div");b.className="chatBubble";b.textContent=(who==="me"?"Bạn: ":"CAI: ")+text;row.appendChild(b);box.appendChild(row);if(window.caiChatNearBottom!==false)box.scrollTop=box.scrollHeight;};const setStatus=(t)=>{const st=document.getElementById("caiStatus");if(st)st.textContent=t;};const showStop=(on)=>{const b=document.getElementById("caiStop");if(b)b.hidden=!on;};document.getElementById("caiStop").onclick=()=>{try{speechSynthesis.cancel();}catch(_){}if(window.caiVieneuStop)window.caiVieneuStop();if(window.caiSetHandsUI)window.caiSetHandsUI(false);if(window.caiTalkOn&&window.caiTalkOn())window.caiTalkToggle();speaking=false;showStop(false);setStatus("Đã dừng. Sẵn sàng");};const showSuggest=(lastText)=>{const row=document.getElementById("suggestRow");if(!row)return;row.innerHTML="";[["Nói rõ hơn","Nói rõ hơn giúp tôi"],["Cho ví dụ","Cho tôi một ví dụ"],["Làm việc này"]].forEach(([label,fill])=>{const b=document.createElement("button");b.type="button";b.className="attachChip";b.textContent=label;b.onclick=()=>{const box=document.getElementById("freePrompt");if(fill){box.value=fill;document.getElementById("freeRun").click();}else{setSendMode("task");box.value=lastText||"";box.focus();}};row.appendChild(b);});};const converse=async(t)=>{addChat("me",t);heard.textContent="Bạn: "+t;setStatus("🤔 Đang nghĩ…");showStop(true);try{const r=await persPost({action:"chat",text:t,history:(window.caiChatHistory?window.caiChatHistory():[])});const reply=(r.text||r.notice||"").trim();if(!reply)return;addChat("cai",reply);heard.textContent="CAI: "+reply+" (micro vẫn mở, bạn nói tiếp)";setStatus("🔊 Đang nói…");showSuggest(t);speaking=true;chunks=[];heardVoice=false;const ttsBox=document.getElementById("ttsOn");if(!ttsBox||ttsBox.checked){const where=document.getElementById("ttsWhere");if(where&&where.value==="online"){if(!(await speakBrowser(reply)))await speakNative(reply);}else if(!(await speakNative(reply)))await speakBrowser(reply);}speaking=false;chunks=[];heardVoice=false;}catch(_){speaking=false;heard.textContent="Chưa trả lời được, bạn nói lại giúp CAI. Micro vẫn mở.";}};'
    + 'const stop=async()=>{if(stopped)return;stopped=true;activeRec=null;flush();try{proc.disconnect();src.disconnect();}catch(_){}stream.getTracks().forEach((t)=>t.stop());await ctx.close().catch(()=>{});mic.classList.remove("listening");if(window.caiSetHandsUI)window.caiSetHandsUI(false);setLamp("busy","Đang chép nốt câu cuối");await queue;setLamp("","Micro đang tắt");};'
    + 'activeRec={stop};let barge=0;proc.onaudioprocess=(e)=>{if(stopped)return;const d=e.inputBuffer.getChannelData(0);let sum=0;for(let i=0;i<d.length;i++)sum+=d[i]*d[i];const rms=Math.sqrt(sum/d.length);if(speaking){if(rms>0.07){barge+=1;if(barge>=2){try{speechSynthesis.cancel();}catch(_){}if(window.caiVieneuStop)window.caiVieneuStop();speaking=false;barge=0;chunks=[];heardVoice=true;silentMs=0;setStatus("🎤 Đang nghe");}}else barge=0;if(speaking)return;}chunks.push(new Float32Array(d));'
    + 'if(rms>0.02){heardVoice=true;silentMs=0;}else if(heardVoice){silentMs+=256;if(silentMs>=768){if(mode==="chat")flush();else stop();}}'
    + 'const tot=chunks.reduce((a,c)=>a+c.length,0);if(tot>=16000*20){if(mode==="chat")flush();else stop();}else if(!heardVoice&&tot>16000*3)chunks=chunks.slice(-4);};'
    + 'src.connect(proc);proc.connect(ctx.destination);}catch(_){setLamp("","Micro đang tắt");heard.textContent="Máy chưa cho dùng micro. Bạn cho phép micro cho CAI, hoặc gõ chữ giúp CAI.";}};'
    + 'let micTimer=null,micHolding=false;mic.onpointerdown=(e)=>{e.preventDefault();micHolding=false;micTimer=setTimeout(()=>{micHolding=true;if(activeRec)return;localStorage.setItem("cai-mic-fallback","1");recordFallback("task");},450);};const micUp=()=>{if(micTimer){clearTimeout(micTimer);micTimer=null;}if(micHolding){micHolding=false;if(activeRec)activeRec.stop();return;}window.caiTalkToggle();};mic.onpointerup=micUp;mic.onpointercancel=()=>{if(micTimer){clearTimeout(micTimer);micTimer=null;}if(micHolding){micHolding=false;if(activeRec)activeRec.stop();}};mic.oncontextmenu=(e)=>e.preventDefault();mic.onclick=()=>{};window.caiTalkOn=()=>!!activeRec;window.caiTalkToggle=()=>{if(activeRec){try{activeRec.stop();}catch(_){}return;}recordFallback("chat");};const speakNative=async(text,important)=>{if(window.caiStoryDuck)window.caiStoryDuck(true);try{return await speakNativeInner(text,important);}finally{if(window.caiStoryDuck)window.caiStoryDuck(false);}};const speakNativeInner=async(text,important)=>{if(window.caiVieneuSpeak&&await window.caiVieneuSpeak(text,important))return true;try{const r=await fetch("/api/voice-native/speak",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text,voiceRegion:document.getElementById("voiceRegion").value,voiceGender:document.getElementById("voiceGender").value,voiceRate:Number(document.getElementById("voiceRate").value),voiceEngine:document.getElementById("voiceEngine").value})});if((r.headers.get("content-type")||"").includes("audio")){const b=await r.blob();const a=new Audio(URL.createObjectURL(b));await a.play();await new Promise((done)=>{a.onended=done;a.onerror=done;});return true;}const j=await r.json().catch(()=>null);if(j&&j.notice)heard.textContent=j.notice;return false;}catch(e){return false;}};const speakGtts=async(text)=>{try{const parts=[];let rest=String(text||"").trim();while(rest.length>180){let cut=rest.lastIndexOf(". ",180);if(cut<60)cut=rest.lastIndexOf(" ",180);if(cut<60)cut=180;parts.push(rest.slice(0,cut+1));rest=rest.slice(cut+1).trim();}if(rest)parts.push(rest);for(const part of parts){const _st=window.caiVieneuState;if(_st&&_st.abort&&_st.abort.signal.aborted)return false;while(window.caiStoryPlayer&&window.caiStoryPlayer.state==="paused"){await new Promise((d)=>setTimeout(d,150));if(_st&&_st.abort&&_st.abort.signal.aborted)return false;}const r=await fetch("/api/voice-native/tts-online",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text:part})});if(!(r.headers.get("content-type")||"").includes("audio"))return false;const a=new Audio(URL.createObjectURL(await r.blob()));try{a.preservesPitch=true;a.mozPreservesPitch=true;a.webkitPreservesPitch=true;a.playbackRate=Number(localStorage.getItem("cai-story-speed")||1);}catch(e){}if(window.caiVieneuState)window.caiVieneuState.htmlAudio=a;await a.play();await new Promise((done)=>{a.onended=done;a.onerror=done;if(window.caiVieneuState)window.caiVieneuState.htmlAudioDone=done;});if(window.caiVieneuState)window.caiVieneuState.htmlAudioDone=null;}return parts.length>0;}catch(e){return false;}};const speakBrowser=async(text)=>{if(window.caiStoryDuck)window.caiStoryDuck(true);try{return await speakBrowserInner(text);}finally{if(window.caiStoryDuck)window.caiStoryDuck(false);}};const speakBrowserInner=async(text)=>{if(await speakGtts(text))return true;if(window.speechSynthesis){const u=new SpeechSynthesisUtterance(text);u.lang="vi-VN";u.rate=Number(document.getElementById("voiceRate").value);const vs=speechSynthesis.getVoices().filter(v=>v.lang&&v.lang.toLowerCase().startsWith("vi"));if(vs.length)u.voice=vs[0];return new Promise((done)=>{u.onend=()=>done(true);u.onerror=()=>done(false);speechSynthesis.speak(u);});}return false;};document.getElementById("voicePreview").onclick=async()=>{const text="Xin chào, CAI nghe và nói cùng nhịp với bạn.";heard.textContent="CAI đang đọc thử: "+text;if(!(await speakNative(text))&&!speakBrowser(text))heard.textContent="Máy chưa có giọng đọc, CAI hiện chữ: "+text;};document.getElementById("ttsTest").onclick=async()=>{const btn=document.getElementById("ttsTest");const out=document.getElementById("ttsTestResult");const text="Xin chào, CAI đo tốc độ giọng đọc.";btn.disabled=true;out.textContent="Đang đo giọng trên máy…";let localMs=null,onlineMs=null,onlineRoute="";try{const t0=performance.now();const r=await fetch("/api/voice-native/speak",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text,voiceRegion:document.getElementById("voiceRegion").value,voiceGender:document.getElementById("voiceGender").value,voiceRate:Number(document.getElementById("voiceRate").value),voiceEngine:document.getElementById("voiceEngine").value})});if((r.headers.get("content-type")||"").includes("audio")){const b=await r.blob();if(b.size>0)localMs=Math.round(performance.now()-t0);}}catch(_){}out.textContent="Đang đo giọng trực tuyến…";try{onlineMs=await new Promise((done)=>{const t0=performance.now();const a=new Audio();let settled=false;fetch("/api/voice-native/tts-online",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text})}).then(async(r)=>{if(!(r.headers.get("content-type")||"").includes("audio"))throw new Error("no audio");a.src=URL.createObjectURL(await r.blob());a.load();}).catch(()=>{a.onerror&&a.onerror();});const finish=(v,route)=>{if(settled)return;settled=true;onlineRoute=route||"";done(v);};const timer=setTimeout(()=>finish(null),8000);a.oncanplaythrough=()=>{clearTimeout(timer);finish(Math.round(performance.now()-t0),"gTTS");a.play().catch(()=>{});};a.onerror=()=>{clearTimeout(timer);if(!window.speechSynthesis)return finish(null);const vs=speechSynthesis.getVoices().filter(v=>v.lang&&v.lang.toLowerCase().startsWith("vi"));if(!vs.length)return finish(null);const u=new SpeechSynthesisUtterance(text);u.lang="vi-VN";u.voice=vs[0];const t1=performance.now();let started=null;u.onstart=()=>{started=Math.round(performance.now()-t1);};u.onend=()=>finish(started,"giọng trình duyệt");u.onerror=()=>finish(started,"giọng trình duyệt");setTimeout(()=>finish(started,"giọng trình duyệt"),6000);speechSynthesis.speak(u);};a.load();});}catch(_){}const where=document.getElementById("ttsWhere");let verdict="";if(localMs!==null&&onlineMs!==null){const faster=onlineMs<=localMs?"online":"local";verdict=" Nhanh hơn: "+(faster==="online"?"giọng trực tuyến":"giọng trên máy")+". CAI đã chọn bên nhanh hơn.";where.value=faster;localStorage.setItem("cai-tts-where",faster);}else if(onlineMs===null&&localMs!==null){verdict=" Giọng trực tuyến chưa dùng được trên máy này (mạng hoặc dịch vụ giọng đang chặn), CAI đã chuyển sang giọng trên máy. Bấm Thử lại để đo lại sau.";where.value="local";localStorage.setItem("cai-tts-where","local");}else if(localMs===null&&onlineMs!==null){verdict=" Giọng trên máy chưa sẵn sàng, CAI đã chọn giọng trực tuyến.";where.value="online";localStorage.setItem("cai-tts-where","online");}else{verdict=" Cả hai giọng đều chưa dùng được lúc này. Bạn kiểm tra mạng rồi bấm Thử lại giúp CAI.";}const localText=localMs===null?"Giọng trên máy: chưa sẵn sàng trên máy này":("Giọng trên máy: "+localMs+" mili giây tới khi có tiếng");const onlineText=onlineMs===null?"Giọng trực tuyến: chưa dùng được":("Giọng trực tuyến ("+onlineRoute+"): "+onlineMs+" mili giây tới khi có tiếng");out.textContent=localText+". "+onlineText+"."+verdict;btn.textContent="Thử lại đo giọng";btn.disabled=false;};' + '\nwindow.caiVieneuState={ready:false,engines:[],engine:localStorage.getItem("cai-tts-engine")||"vivut",voices:[],suggested:[],voiceId:localStorage.getItem("cai-tts-voice-vivut")||"mai-anh",rotate:localStorage.getItem("cai-vieneu-rotate")==="1",v2:"",v3:""};\nwindow.caiTtsApplyEngine=()=>{const st=window.caiVieneuState;const e=st.engines.find(x=>x.id===st.engine)||st.engines[0];if(!e)return;st.engine=e.id;st.ready=st.engines.some(x=>x.ready);st.voices=e.voices||[];st.suggested=e.suggested||[];st.voiceId=localStorage.getItem("cai-tts-voice-"+e.id)||st.suggested[0]||(st.voices[0]&&st.voices[0].id);st.v2=st.suggested[1]||"";st.v3=st.suggested[2]||"";const sel=document.getElementById("ttsEngine");if(sel)sel.value=e.id;const note=document.getElementById("ttsEngineNote");if(note)note.textContent=e.note||"";};\nwindow.caiVieneuStop=()=>{const st=window.caiVieneuState;if(st.abort)st.abort.abort();(st.sources||[]).forEach((src)=>{try{src.stop();}catch(_){}});st.sources=[];if(st.htmlAudio){try{st.htmlAudio.pause();st.htmlAudio.removeAttribute("src");st.htmlAudio.load();}catch(_){}st.htmlAudio=null;}if(st.htmlAudioDone){const d=st.htmlAudioDone;st.htmlAudioDone=null;d();}try{speechSynthesis.cancel();}catch(_){}if(st.ctx)st.ctx.close().catch(()=>{});st.ctx=null;st.paused=false;const bar=document.getElementById("vieneuReadBar");if(bar)bar.hidden=true;};\nwindow.caiVieneuSpeak=async(text,important)=>{const st=window.caiVieneuState;if(!st.ready)return false;try{window.caiVieneuStop();const ac=new AbortController();st.abort=ac;const voiceIds=important||!st.rotate?[st.voiceId]:[st.voiceId,st.v2,st.v3].filter(Boolean);const r=await fetch("/api/voice-native/speak-stream",{method:"POST",headers:{"content-type":"application/json"},signal:ac.signal,body:JSON.stringify({text,engine:st.engine,voiceId:st.voiceId,voiceIds,important:!!important})});if(!(r.headers.get("content-type")||"").includes("audio"))return false;const ctx=new AudioContext({sampleRate:48000});st.ctx=ctx;const bar=document.getElementById("vieneuReadBar");bar.hidden=false;const speed=Number(document.getElementById("vieneuSpeed").value||1);const stretcher=window.caiCreateWsola(speed,48000);st.stretcher=stretcher;let nextAt=ctx.currentTime+0.05;let leftover=null;const reader=r.body.getReader();const segs=String(text).split(/(?<=[.!?…])\\s+/).filter(Boolean);let segIdx=0;const reading=document.getElementById("vieneuReading");const schedule=(bytes,flush)=>{const n=Math.floor(bytes.length/2);const raw=new Float32Array(n);const dv=new DataView(bytes.buffer,bytes.byteOffset,n*2);for(let i=0;i<n;i++)raw[i]=dv.getInt16(i*2,true)/32768;const stretched=flush?stretcher.flush():stretcher.push(raw);if(!stretched.length)return;const buf=ctx.createBuffer(1,stretched.length,48000);buf.getChannelData(0).set(stretched);const src=ctx.createBufferSource();src.buffer=buf;src.playbackRate.value=1;st.sources.push(src);src.onended=()=>{st.sources=st.sources.filter(x=>x!==src);};src.connect(ctx.destination);const at=Math.max(nextAt,ctx.currentTime+0.02);src.start(at);nextAt=at+buf.duration;if(reading&&segs.length){const done=nextAt-ctx.currentTime;segIdx=Math.min(segs.length-1,Math.max(0,Math.floor((1-done/Math.max(1,nextAt))*segs.length)));reading.innerHTML="";const mk=document.createElement("mark");mk.textContent=segs[segIdx]||"";reading.appendChild(mk);}};while(true){const{done,value}=await reader.read();if(done)break;let bytes=value;if(leftover){bytes=new Uint8Array(leftover.length+value.length);bytes.set(leftover);bytes.set(value,leftover.length);leftover=null;}if(bytes.length%2){leftover=bytes.slice(bytes.length-1);bytes=bytes.slice(0,bytes.length-1);}schedule(bytes);}schedule(new Uint8Array(0),true);const waitMs=Math.max(0,(nextAt-ctx.currentTime)*1000);await new Promise((d)=>setTimeout(d,waitMs+100));bar.hidden=true;ctx.close().catch(()=>{});st.ctx=null;return true;}catch(e){const bar=document.getElementById("vieneuReadBar");if(bar)bar.hidden=true;return false;}};\ndocument.getElementById("vieneuPause").onclick=()=>{if(window.caiStoryPause){window.caiStoryPause();return;}const st=window.caiVieneuState;if(st.ctx)st.ctx.suspend();if(st.htmlAudio)st.htmlAudio.pause();};\ndocument.getElementById("vieneuResume").onclick=()=>{if(window.caiStoryResume){window.caiStoryResume();return;}const st=window.caiVieneuState;if(st.ctx)st.ctx.resume();if(st.htmlAudio)st.htmlAudio.play().catch(()=>{});};\ndocument.getElementById("vieneuStop").onclick=()=>{if(window.caiStoryCloseSession)window.caiStoryCloseSession();else window.caiVieneuStop();};\nconst vieneuRender=()=>{const st=window.caiVieneuState;const cur=st.voices.find(v=>v.id===st.voiceId);document.getElementById("vieneuNow").textContent="Giọng đang dùng: "+(st.ready&&cur?cur.name+" ("+({bac:"Bắc",trung:"Trung",nam:"Nam"}[cur.region])+", "+(cur.gender==="female"?"Nữ":"Nam")+")":"giọng cũ");const _e=st.engines.find(x=>x.id===st.engine);document.getElementById("vieneuPack").textContent=_e&&_e.ready?("Bộ đọc "+_e.label+" đã tải, dùng ngoại tuyến."):("Chưa tải bộ đọc "+(_e?_e.label:"")+" (khoảng "+Math.round((_e?_e.approxBytes:0)/1048576)+" MB, tải xong dùng ngoại tuyến; chưa tải thì CAI tự dùng bộ còn lại).");document.getElementById("vieneuDownload").hidden=!!(_e&&_e.ready);document.getElementById("vieneuLater").hidden=!!(_e&&_e.ready);document.getElementById("vieneuDelete").hidden=!(_e&&_e.ready);const rf=document.getElementById("vieneuRegion").value,gf=document.getElementById("vieneuGender").value,q=document.getElementById("vieneuSearch").value.toLowerCase();const showAll=rf||gf||q;const list=st.voices.filter(v=>(showAll||st.suggested.includes(v.id))&&(!rf||v.region===rf)&&(!gf||v.gender===gf)&&(!q||v.name.toLowerCase().includes(q)));const box=document.getElementById("vieneuCards");box.innerHTML="";list.forEach(v=>{const card=document.createElement("div");card.className="attachChip";const label=document.createElement("span");label.textContent=v.name+" · "+({bac:"Bắc",trung:"Trung",nam:"Nam"}[v.region])+" · "+(v.gender==="female"?"Nữ":"Nam")+(v.id===st.voiceId?" · Đang dùng":"");const prev=document.createElement("button");prev.type="button";prev.textContent="Nghe thử";prev.onclick=async()=>{window.caiVieneuStop();const old=st.voiceId;st.voiceId=v.id;const ok=await window.caiVieneuSpeak("Xin chào, đây là giọng đọc thử của CAI.",true);st.voiceId=old;if(!ok)heard.textContent="Chưa tải bộ đọc này nên chưa nghe thử được. Bấm Tải giọng đọc nhé.";};const use=document.createElement("button");use.type="button";use.textContent=v.id===st.voiceId?"Đang dùng":"Dùng giọng này";use.disabled=v.id===st.voiceId;use.onclick=()=>{st.voiceId=v.id;localStorage.setItem("cai-tts-voice-"+st.engine,v.id);vieneuRender();};card.append(label,prev,use);box.appendChild(card);});const fill=(id,val,allowEmpty)=>{const sel=document.getElementById(id);const keep=sel.value||val;sel.innerHTML=allowEmpty?"<option value=\\"\\">Không dùng giọng thứ ba</option>":"";st.voices.forEach(v=>{const o=document.createElement("option");o.value=v.id;o.textContent=v.name;sel.appendChild(o);});sel.value=keep;};fill("vieneuVoice2",st.v2,false);fill("vieneuVoice3",st.v3,true);document.getElementById("vieneuRotate").checked=st.rotate;};\ndocument.getElementById("vieneuChange").onclick=()=>{const p=document.getElementById("vieneuPanel");p.hidden=!p.hidden;vieneuRender();};\n["vieneuRegion","vieneuGender","vieneuSearch"].forEach(id=>document.getElementById(id).oninput=vieneuRender);\ndocument.getElementById("vieneuRotate").onchange=(e)=>{window.caiVieneuState.rotate=e.target.checked;localStorage.setItem("cai-vieneu-rotate",e.target.checked?"1":"0");};\ndocument.getElementById("vieneuVoice2").onchange=(e)=>{window.caiVieneuState.v2=e.target.value;localStorage.setItem("cai-vieneu-v2",e.target.value);};\ndocument.getElementById("vieneuVoice3").onchange=(e)=>{window.caiVieneuState.v3=e.target.value;localStorage.setItem("cai-vieneu-v3",e.target.value);};\ndocument.getElementById("vieneuSingle").onclick=()=>{window.caiVieneuState.rotate=false;localStorage.setItem("cai-vieneu-rotate","0");vieneuRender();};\ndocument.getElementById("vieneuLater").onclick=()=>{document.getElementById("vieneuDownload").hidden=true;document.getElementById("vieneuLater").hidden=true;};\ndocument.getElementById("vieneuDownload").onclick=async()=>{const b=document.getElementById("vieneuDownload");b.disabled=true;b.textContent="Đang tải giọng đọc…";try{const r=await(await fetch("/api/voice-native/vieneu-download",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({engine:window.caiVieneuState.engine})})).json();heard.textContent=r.notice||"";if(r.ok){window.caiVieneuState.ready=true;vieneuRender();}}catch(e){heard.textContent="Chưa tải được gói giọng, CAI vẫn dùng giọng cũ.";}b.disabled=false;b.textContent="Tải giọng đọc (xong dùng ngoại tuyến)";};\ndocument.getElementById("vieneuDelete").onclick=async()=>{try{const r=await(await fetch("/api/voice-native/vieneu-delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({engine:window.caiVieneuState.engine})})).json();heard.textContent=r.notice||"";if(r.ok){window.caiVieneuState.ready=false;vieneuRender();}}catch(e){}};\nfetch("/api/voice-native").then(r=>r.json()).then(r=>{if(r.ttsEngines){window.caiVieneuState.engines=r.ttsEngines.engines||[];window.caiTtsApplyEngine();vieneuRender();}const sel=document.getElementById("ttsEngine");if(sel)sel.onchange=()=>{window.caiVieneuState.engine=sel.value;localStorage.setItem("cai-tts-engine",sel.value);window.caiTtsApplyEngine();vieneuRender();};}).catch(()=>{});\n' + 'fetch("/api/voice-native").then(r=>r.json()).then(r=>{document.getElementById("voiceNative").textContent=r.ttsNative?"Giọng đọc trên máy: sẵn sàng, không gửi âm thanh ra ngoài.":"Chưa có giọng đọc trên máy, dùng giọng trình duyệt hoặc chữ.";}).catch(()=>{});'
    + 'let keyReqId=null;const keyClear=()=>{document.querySelectorAll("#keyInputs input").forEach((i)=>{i.value="";});};const keyBuild=(pending)=>{const wrap=document.getElementById("keyInputs");wrap.textContent="";(pending.providers||[{provider:pending.provider,label:pending.label}]).forEach((spec)=>{const row=document.createElement("p");const label=document.createElement("label");label.textContent=spec.label+" ";const input=document.createElement("input");input.id="keyInput-"+spec.provider;input.dataset.provider=spec.provider;input.type="password";input.autocomplete="off";input.setAttribute("aria-label","Dán key "+spec.label+" vào đây");input.style.width="70%";label.appendChild(input);row.appendChild(label);wrap.appendChild(row);});};const keyPoll=async()=>{try{const r=await(await fetch("/api/key-entry")).json();const box=document.getElementById("keyEntry");if(r.pending){const isNew=keyReqId!==r.pending.id;keyReqId=r.pending.id;const count=(r.pending.providers||[]).length||1;document.getElementById("keyEntryText").textContent="CAI đang cần "+count+" key: "+r.pending.label+". Bạn dán mỗi key vào đúng ô của nó rồi bấm Lưu một lần. Ô chưa có key thì để trống. Key chỉ lưu trên máy này, không gửi đi đâu, CAI không hiện lại key.";if(isNew)keyBuild(r.pending);if(box.hidden){if(window.caiShowScreen)window.caiShowScreen("cai-dat");box.hidden=false;const first=document.querySelector("#keyInputs input");if(first)first.focus();}}else{keyReqId=null;box.hidden=true;keyClear();document.getElementById("keyInputs").textContent="";}}catch(e){}};keyPoll();setInterval(keyPoll,3000);'
    + 'const keyPost=async(body)=>{try{const r=await(await fetch("/api/key-entry",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();document.getElementById("keyEntryMsg").textContent=r.notice||"Đã xong.";if(r.ok)keyClear();keyPoll();}catch(e){document.getElementById("keyEntryMsg").textContent="Chưa lưu được, bạn thử lại giúp CAI.";}};'
    + 'document.getElementById("keySave").onclick=()=>{if(!keyReqId)return;const keys={};document.querySelectorAll("#keyInputs input").forEach((i)=>{keys[i.dataset.provider]=i.value;});keyPost({id:keyReqId,keys});};'
    + 'document.getElementById("keyCancel").onclick=()=>{if(keyReqId)keyPost({id:keyReqId,cancel:true});};'
    + 'const consentMsg=document.getElementById("consentMsg");const applyConsent=(perm,notice)=>{if(notice)consentMsg.textContent=notice;else if(perm&&perm.granted)consentMsg.textContent="Đã cấp quyền một lần. CAI nhớ lựa chọn, việc thường không hỏi lại; thu hồi bất cứ lúc nào bằng nút Bỏ quyền đã cho.";else if(perm&&perm.viewOnly)consentMsg.textContent="Đang ở chế độ chỉ xem, không sửa. Bạn bấm Đồng ý khi muốn CAI làm việc giúp.";else consentMsg.textContent="Chưa cấp quyền. Bạn đọc các dòng trên rồi bấm Đồng ý hoặc Chỉ xem, không sửa.";document.getElementById("agree").textContent=perm&&perm.granted?"Đã đồng ý — CAI không hỏi lại việc thường":"Đồng ý";};const consentPost=async(action)=>{try{const r=await(await fetch("/api/resilience",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action})})).json();applyConsent(r.permission,r.notice);}catch(e){consentMsg.textContent="Chưa lưu được lựa chọn, quyền cũ giữ nguyên. Bạn bấm Cần giúp đỡ giúp CAI.";}};document.getElementById("agree").onclick=()=>consentPost("grant");document.getElementById("viewOnly").onclick=()=>consentPost("view-only");document.getElementById("revokeConsent").onclick=()=>consentPost("revoke");fetch("/api/resilience").then(r=>r.json()).then(r=>applyConsent(r.permission)).catch(()=>{consentMsg.textContent="Chưa xem được quyền hiện tại, bạn bấm Cần giúp đỡ giúp CAI.";});'
    + 'const drill=async(body)=>{const s=await(await fetch("/api/drill",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();'
    + 'document.getElementById("drillProgress").textContent=s.notice+(s.step?" (Bước "+s.step+"/"+s.total+")":"");'
    + 'document.getElementById("drillResult").textContent=s.result||"";return s;};'
    + 'document.querySelectorAll(".task").forEach(b=>b.onclick=async()=>{await drill({type:"start",task:b.textContent});document.getElementById("drillProgress").scrollIntoView({behavior:"smooth",block:"center"});});'
    + 'document.getElementById("drillNext").onclick=()=>drill({type:"advance"});'
    + 'document.getElementById("drillStop").onclick=()=>drill({type:"stop"});'
    + 'document.getElementById("drillUndo").onclick=()=>drill({type:"undo"});'
    + 'document.getElementById("drillQuota").onclick=()=>drill({type:"quota-sim"});'
    + 'document.getElementById("drillResume").onclick=()=>drill({type:"resume"});'
    + 'document.getElementById("stuck").addEventListener("click",async()=>{const m=document.getElementById("stuckMsg");try{const s=await drill({type:"stuck",screen:"bat-dau"});m.textContent=s.notice;}catch(e){m.textContent="Chưa soạn được. Thử lại.";}m.scrollIntoView({behavior:"smooth",block:"center"});});'
    + 'const persPost=async(body)=>{for(let i=0;i<3;i++){try{const r=await fetch("/api/personality",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return await r.json();}catch(e){if(i===2)throw e;await new Promise((res)=>setTimeout(res,700*(i+1)));}}};'
    + 'const applySettings=(st,keepVoice)=>{if(!st)return;document.getElementById("assistantName").value=st.name;document.getElementById("banter").value=st.banter;document.getElementById("personality").value=st.personality;document.getElementById("floatingSummon").textContent="Ê "+st.name;if(keepVoice)return;if(st.voiceRegion)document.getElementById("voiceRegion").value=st.voiceRegion;if(st.voiceGender)document.getElementById("voiceGender").value=st.voiceGender;if(st.voiceRate)document.getElementById("voiceRate").value=st.voiceRate;if(st.voiceEngine)document.getElementById("voiceEngine").value=st.voiceEngine;if(typeof st.speakReplies==="boolean")document.getElementById("speak").checked=st.speakReplies;};'
    + 'fetch("/api/personality").then(r=>r.json()).then(r=>applySettings(r.settings)).catch(()=>{});'
    + 'document.getElementById("rename").onclick=async()=>{try{const r=await persPost({action:"rename",name:document.getElementById("assistantName").value});heard.textContent=r.message||r.notice||"";applySettings(r.settings,true);if(r.settings&&r.settings.name){const greet="Xin chào, tôi là "+r.settings.name+".";if(!(await speakNative(greet)))speakBrowser(greet);}}catch(e){heard.textContent="Chưa đổi được tên, tên cũ vẫn giữ nguyên.";}};'
    + 'document.getElementById("savePersonality").onclick=async()=>{try{const r=await persPost({action:"save",personality:document.getElementById("personality").value,banter:document.getElementById("banter").value,voiceRegion:document.getElementById("voiceRegion").value,voiceGender:document.getElementById("voiceGender").value,voiceRate:Number(document.getElementById("voiceRate").value),voiceEngine:document.getElementById("voiceEngine").value,speakReplies:document.getElementById("speak").checked});heard.textContent=r.notice||"";applySettings(r.settings);}catch(e){heard.textContent="Chưa lưu được, lựa chọn cũ vẫn giữ nguyên.";}};'
    + 'document.getElementById("mute").onclick=()=>{if(activeRec){try{activeRec.stop();}catch(_){}activeRec=null;}if(window.speechSynthesis)speechSynthesis.cancel();setLamp("","Micro đang tắt");mic.classList.remove("listening");};'
    + 'const wavB64=(samples)=>{const n=samples.length;const buf=new ArrayBuffer(44+n*2);const v=new DataView(buf);const wstr=(o,t)=>{for(let i=0;i<t.length;i++)v.setUint8(o+i,t.charCodeAt(i));};wstr(0,"RIFF");v.setUint32(4,36+n*2,true);wstr(8,"WAVEfmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,16000,true);v.setUint32(28,32000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);wstr(36,"data");v.setUint32(40,n*2,true);for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.max(-32767,Math.min(32767,Math.round(samples[i]*32767))),true);let bin="";const bytes=new Uint8Array(buf);for(let i=0;i<bytes.length;i+=8192)bin+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(bin);};'
    + 'document.getElementById("enrollSpeaker").onclick=async()=>{const st=document.getElementById("speakerState");try{const perm=await(await fetch("/api/resilience")).json();if(perm.permission&&perm.permission.viewOnly){st.textContent="Bạn đang ở chế độ chỉ xem, không sửa nên CAI chưa ghi mẫu giọng. Muốn CAI làm giúp, bạn bấm Đồng ý ở mục cấp quyền phía trên.";return;}st.textContent="Đang ghi mẫu giọng 6 giây: bạn đọc to một câu dài, gần micro nhé.";const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});const ctx=new AudioContext({sampleRate:16000});const src=ctx.createMediaStreamSource(stream);const proc=ctx.createScriptProcessor(4096,1,1);const chunks=[];proc.onaudioprocess=(e)=>chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));src.connect(proc);proc.connect(ctx.destination);await new Promise((r)=>setTimeout(r,6000));proc.disconnect();src.disconnect();stream.getTracks().forEach((t)=>t.stop());await ctx.close();const total=chunks.reduce((a,c)=>a+c.length,0);const samples=new Float32Array(total);let off=0;for(const c of chunks){samples.set(c,off);off+=c.length;}const r=await(await fetch("/api/voice-native/enroll-speaker",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({consent:true,wavBase64:wavB64(samples)})})).json();st.textContent=r.notice||(r.ok?"Đã ghi mẫu giọng.":"Chưa ghi được mẫu giọng, bạn thử lại chỗ yên hơn.");}catch(e){st.textContent="Chưa ghi được mẫu giọng: trình duyệt chưa cho dùng micro.";}};'
    + 'document.getElementById("forgetSpeaker").onclick=async()=>{const r=await(await fetch("/api/voice-native/forget-speaker",{method:"POST",headers:{"content-type":"application/json"},body:"{}"})).json();document.getElementById("speakerState").textContent=r.notice||"Đã xóa mẫu giọng.";};'
    + "\nwindow.caiStory={segments:[],characters:[],hash:null,resumeIndex:0,voiceMap:{},title:'',lastSave:0};\nconst storySavePos=(idx,force)=>{const S=window.caiStory;const now=Date.now();if(!S.hash||(!force&&now-S.lastSave<5000))return;S.lastSave=now;const seg=S.segments[idx];if(!seg)return;fetch('/api/voice-native/story-position',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({position:{hash:S.hash,libraryId:S.libraryId||null,title:S.title,chapter:seg.chapter,segmentIndex:idx,segmentText:seg.text,offsetSeconds:0,totalSegments:S.totalSegments||S.segments.length,charsDone:S.large?Math.round((S.totalChars||0)*(idx+1)/Math.max(1,S.totalSegments||S.segments.length)):S.segments.slice(0,idx+1).reduce((a,x)=>a+(x.text||'').length,0),totalChars:S.totalChars||S.segments.reduce((a,x)=>a+(x.text||'').length,0),voiceMap:S.voiceMap,speakerEdits:S.speakerEdits||{},narratorVoiceId:window.caiVieneuState.voiceId}})}).catch(()=>{});};\nconst storyRenderCast=()=>{const S=window.caiStory;const box=document.getElementById('storyCastTable');box.innerHTML='';const mkRow=(name,voiceId,avatarSvg)=>{const row=document.createElement('div');row.className='attachChip';if(avatarSvg){const im=document.createElement('img');im.alt='Mặt của '+name;im.width=40;im.height=40;im.src='data:image/svg+xml;utf8,'+encodeURIComponent(avatarSvg);row.appendChild(im);}const lab=document.createElement('span');lab.textContent=name;const sel=document.createElement('select');sel.setAttribute('aria-label','Gi\u1ecdng cho '+name);window.caiVieneuState.voices.forEach(v=>{const o=document.createElement('option');o.value=v.id;o.textContent=v.name;sel.appendChild(o);});sel.value=voiceId;sel.onchange=()=>{S.voiceMap[name]=sel.value;S.segments.forEach(sg=>{if(sg.speaker===name)sg.voiceId=sel.value;});storySavePos(S.resumeIndex,true);};const prev=document.createElement('button');prev.type='button';prev.textContent='Nghe th\u1eed';prev.onclick=async()=>{const st=window.caiVieneuState;const old=st.voiceId;st.voiceId=sel.value;await window.caiVieneuSpeak('Xin ch\u00e0o, t\u00f4i l\u00e0 '+name+'.',true);st.voiceId=old;};row.append(lab,sel,prev);box.appendChild(row);};mkRow('Ng\u01b0\u1eddi d\u1eabn',window.caiVieneuState.voiceId,S.narratorAvatar);S.characters.forEach(c=>mkRow(c.name,c.voiceId,c.avatarSvg));};\nconst storyParse=async()=>{try{const text=document.getElementById('storyText').value;const r=await(await fetch('/api/voice-native/story-cast',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text,title:window.caiStory.title,libraryId:window.caiStory.libraryId||null,engine:window.caiVieneuState.engine,narratorVoiceId:window.caiVieneuState.voiceId,voiceMap:{},speakerEdits:{}||{}})})).json();const S=window.caiStory;S.speakerEdits=(r.savedPosition&&r.savedPosition.speakerEdits)||{};S.segments=r.segments||[];S.toc=r.toc||[];S.large=false;S.totalSegments=S.segments.length;S.characters=r.characters||[];S.narratorAvatar=r.narratorAvatar||null;S.hash=r.hash;S.resumeIndex=r.resume?r.resume.segmentIndex:0;S.voiceMap=(r.savedPosition&&r.savedPosition.voiceMap)||{};document.getElementById('storyNotice').textContent=r.notice||'';const rb=document.getElementById('storyResume');if(r.resume&&r.resume.notice&&S.resumeIndex>0){rb.hidden=false;document.getElementById('storyResumeText').textContent=r.resume.notice+' · Đã nghe '+Math.round((S.resumeIndex+1)/Math.max(1,S.segments.length)*100)+'%';}else rb.hidden=true;document.getElementById('storyRead').hidden=!S.segments.length;const toc=document.getElementById('storyToc');toc.innerHTML='';(r.toc||[]).forEach(t=>{const o=document.createElement('option');o.value=t.segmentIndex;o.textContent=t.label;toc.appendChild(o);});storyRenderCast();if(S.segments.length){window.__caiStoryOpened=true;window.__caiStoryFloatClosed=false;const _zc=document.getElementById('story-zone-chapters');if(_zc)_zc.hidden=false;const _zr=document.getElementById('story-zone-reading');if(_zr)_zr.hidden=false;const _cur=S.segments[S.resumeIndex];if(_cur){for(let _i=0;_i<toc.options.length;_i++){if(Number(toc.options[_i].value)<=S.resumeIndex)toc.selectedIndex=_i;}}}const _now=document.getElementById('storyNow');const _seg=S.segments[S.resumeIndex]||S.segments[0];if(_now&&_seg){_now.innerHTML='';const _mk=document.createElement('mark');_mk.textContent='Chương '+_seg.chapter+' · '+_seg.text;_now.appendChild(_mk);}return r;}catch(e){const _n=document.getElementById('storyNotice');_n.textContent='Chưa mở được truyện. Mất kết nối tới CAI hoặc truyện quá lớn, bạn bấm Phân vai để thử lại giúp CAI nhé.';return {ok:false};}};\ndocument.getElementById('storyParse').onclick=storyParse;\ndocument.getElementById('storySample').onclick=async()=>{const r=await(await fetch('/api/voice-native/story-cast',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({text:''})})).json();document.getElementById('storyText').value=r.sample||'';window.caiStory.title='Truy\u1ec7n m\u1eabu';await storyParse();};\nconst storyAddBtn=document.getElementById('storyAddBtn');const storyAddHint=document.getElementById('storyAddHint');const storyOpenAdded=document.getElementById('storyOpenAdded');let storyAddedText='';\nconst storyPendingKind=()=>{const f=document.getElementById('storyFile').files[0];if(f)return{kind:'file',label:f.name};const url=document.getElementById('storyUrl').value.trim();if(url)return{kind:'url',label:url};const text=document.getElementById('storyText').value.trim();if(text&&text!==storyAddedText)return{kind:'text',label:(text.split('\\n')[0]||'Truy\u1ec7n d\xe1n').slice(0,60)};return null;};\nconst storyAddRefresh=()=>{const p=storyPendingKind();storyAddBtn.disabled=!p;storyAddHint.textContent=p?('S\u1eb5n s\xe0ng th\xeam: '+p.label):(storyAddedText?'\u0110\xe3 th\xeam v\xe0o th\u01b0 vi\u1ec7n.':'Ch\u01b0a th\xeam \u0111\u01b0\u1ee3c: ch\u1ecdn t\u1ec7p, d\xe1n li\xean k\u1ebft ho\u1eb7c d\xe1n n\u1ed9i dung truy\u1ec7n tr\u01b0\u1edbc.');};\nconst storyAddDone=async(r)=>{if(!r||!r.ok){const msg=(r&&r.notice)||'Ch\u01b0a th\xeam \u0111\u01b0\u1ee3c. B\u1ea1n ki\u1ec3m tra l\u1ea1i r\u1ed3i b\u1ea5m Th\xeam v\xe0o th\u01b0 vi\u1ec7n \u0111\u1ec3 th\u1eed l\u1ea1i.';storyAddHint.textContent=msg;document.getElementById('storyNotice').textContent=msg;storyAddRefresh();return;}window.caiStory.title=r.title||(r.item&&r.item.title)||'';window.caiStory.libraryId=r.item?r.item.id:null;if(r.text)document.getElementById('storyText').value=r.text;storyAddedText=document.getElementById('storyText').value.trim();document.getElementById('storyFile').value='';document.getElementById('storyUrl').value='';const done='\u0110\xe3 th\xeam v\xe0o th\u01b0 vi\u1ec7n: '+window.caiStory.title;storyAddHint.textContent=done;document.getElementById('storyNotice').textContent=done;storyOpenAdded.hidden=false;storyAddBtn.disabled=true;if((r.large||(r.item&&r.item.chars>1500000))&&window.caiStoryOpenLibrary)await window.caiStoryOpenLibrary(window.caiStory.libraryId);else await storyParse();storyLibLoad();};\nstoryAddBtn.onclick=async()=>{if(window.__caiStoryAdding)return;const p=storyPendingKind();if(!p){storyAddRefresh();return;}window.__caiStoryAdding=true;storyAddBtn.disabled=true;const libBox=document.getElementById('storyLibrary');const card=document.createElement('div');card.className='attachChip storyAddingCard';card.setAttribute('aria-busy','true');card.setAttribute('role','status');card.innerHTML='<span class=spin aria-hidden=true></span><strong>Đang thêm truyện…</strong>';const cardTitle=document.createElement('span');cardTitle.textContent=p.label;card.appendChild(cardTitle);const cardStage=document.createElement('span');cardStage.className='addingStage';cardStage.textContent='Đang nhận nội dung…';card.appendChild(cardStage);const cardCancel=document.createElement('button');cardCancel.type='button';cardCancel.textContent='Hủy nhập';cardCancel.onclick=()=>{if(window.__storyImportJob)fetch('/api/voice-native/story-import',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'cancel',jobId:window.__storyImportJob})}).catch(()=>{});if(window.__storyImportCtl)window.__storyImportCtl.abort();};card.appendChild(cardCancel);window.__caiStoryAddingCard=card;if(libBox){const eh=libBox.querySelector('.emptyHint');if(eh)eh.remove();libBox.prepend(card);}const progEl=document.getElementById('storyImportProg');const stageEl=document.getElementById('storyProgStage');const ctl=new AbortController();window.__storyImportCtl=ctl;const setStage=(t)=>{if(progEl)progEl.hidden=false;if(stageEl)stageEl.textContent=t;storyAddHint.textContent=t;cardStage.textContent=t;};setStage('Đang nhận nội dung…');const cancelBtn=document.getElementById('storyImportCancel');if(cancelBtn)cancelBtn.onclick=()=>ctl.abort();try{let r;if(p.kind==='file'){const f=document.getElementById('storyFile').files[0];\nif(f.size>2*1024*1024){/* WS1009/WS1046 sach lon: gui tung phan, mat mang tu thu lai va gui tiep phan thieu, khong gui lai tu dau */\nconst CH=1024*1024;const total=Math.ceil(f.size/CH);\nconst fileKey=f.name+'|'+f.size+'|'+f.lastModified;\nif(!window.__storyUpload||window.__storyUpload.key!==fileKey)window.__storyUpload={key:fileKey,id:'up-'+Math.random().toString(36).slice(2,12)+Date.now().toString(36)};\nconst uploadId=window.__storyUpload.id;\nconst sleep=(ms)=>new Promise((res)=>setTimeout(res,ms));\nconst post=async(body)=>{let lastErr=null;for(let attempt=1;attempt<=40;attempt++){try{const resp=await fetch('/api/voice-native/story-import',{method:'POST',headers:{'content-type':'application/json'},signal:ctl.signal,body:JSON.stringify(body)});const data=await resp.json().catch(()=>null);if(data&&(resp.ok||resp.status<502))return data;lastErr=new Error('CAI chua tra loi');}catch(e){if(e&&e.name==='AbortError')throw e;lastErr=e;}if(attempt<40){setStage('Mất kết nối tạm thời. CAI tự thử lại lần '+attempt+'… phần truyện đã gửi vẫn giữ nguyên, bạn không cần bấm gì.');await sleep(Math.min(10000,800*attempt));}}throw lastErr||new Error('Mất kết nối tới CAI');};\nlet startIndex=0;try{const st0=await post({action:'upload-status',uploadId});if(st0&&st0.ok&&st0.receivedBytes>0)startIndex=Math.min(total,Math.floor(st0.receivedBytes/CH));}catch(e){if(e&&e.name==='AbortError')throw e;}\nif(startIndex>0)setStage('CAI đã nhận '+startIndex+'/'+total+' phần trước đó, giờ gửi tiếp phần còn thiếu…');\nlet up=null;\nfor(let i=startIndex;i<total;i++){setStage('Đang gửi truyện lên máy tính: phần '+(i+1)+'/'+total+' ('+Math.round(i/total*100)+'%). Mất mạng thì CAI tự nối tiếp, không gửi lại từ đầu.');\nconst buf=new Uint8Array(await f.slice(i*CH,(i+1)*CH).arrayBuffer());let bin='';\nfor(let j=0;j<buf.length;j+=32768)bin+=String.fromCharCode.apply(null,buf.subarray(j,j+32768));\nup=await post({action:'chunk',uploadId,name:f.name,index:i,total,offset:i*CH,base64:btoa(bin)});\nif(!up.ok){if(up.reason==='THIEU_PHAN_TRUOC'&&Number.isFinite(up.receivedBytes)){i=Math.max(-1,Math.floor(up.receivedBytes/CH)-1);continue;}r=up;break;}\nsetStage('Đã gửi '+Math.round((i+1)/total*100)+'% truyện lên máy tính…');}\nif(!r){let job=await post({action:'finish',uploadId,name:f.name,allowOnlineOcrPublic:document.getElementById('storyOcrOnline')?.checked===true});\nif(!job.ok)r=job;else{window.__storyImportJob=job.jobId;let refinish=0;\nwhile(true){await sleep(700);\nconst st=await post({action:'status',jobId:job.jobId});\nif(st.state==='done'){r=st.result;break;}\nif(st.state==='cancelled'){r={ok:false,notice:'Đã hủy nhập sách.'};break;}\nif(st.state==='error'){if(refinish<3&&(!st.result)){refinish++;setStage('CAI trên máy tính vừa khởi động lại. CAI tự nhập tiếp từ phần đã tải lên, bạn không cần làm gì…');job=await post({action:'finish',uploadId,name:f.name,allowOnlineOcrPublic:document.getElementById('storyOcrOnline')?.checked===true});if(!job.ok){r=job;break;}window.__storyImportJob=job.jobId;continue;}r=st.result||{ok:false,notice:'Chưa nhập được sách. Phần đã tải lên vẫn giữ, bạn bấm Thử lại để CAI nhập tiếp nhé.'};break;}\nsetStage('Đã gửi đủ truyện. Đang tách chương và lưu vào thư viện: phần '+st.part+(st.totalParts?'/'+st.totalParts:'')+'…');}}}\nif(r&&r.ok)window.__storyUpload=null;\n}else{const buf=new Uint8Array(await f.arrayBuffer());let bin='';for(let i=0;i<buf.length;i+=32768)bin+=String.fromCharCode.apply(null,buf.subarray(i,i+32768));r=await(await fetch('/api/voice-native/story-import',{method:'POST',headers:{'content-type':'application/json'},signal:ctl.signal,body:JSON.stringify({name:f.name,base64:btoa(bin),allowOnlineOcrPublic:document.getElementById('storyOcrOnline')?.checked===true})})).json();setStage('Đang tách chương và lưu vào thư viện…' );}}else if(p.kind==='url'){r=await(await fetch('/api/voice-native/story-import',{method:'POST',headers:{'content-type':'application/json'},signal:ctl.signal,body:JSON.stringify({url:document.getElementById('storyUrl').value.trim(),useJina:document.getElementById('storyJina').checked})})).json();}else{const text=document.getElementById('storyText').value.trim();r=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},signal:ctl.signal,body:JSON.stringify({action:'add',title:(text.split('\\n')[0]||'Truy\u1ec7n d\xe1n').slice(0,120),text})})).json();if(r.ok)r.text=text;}if(r&&r.ok){await setStage('Đã thêm xong. Đang mở chương đầu…');window.__caiStoryAddingCard=null;await storyAddDone(r);card.remove();}else{await storyAddDone(r);card.querySelector('.spin')?.remove();card.removeAttribute('aria-busy');card.querySelector('strong').textContent='Chưa thêm được truyện';cardStage.className='addingErr';cardStage.textContent=(r&&r.notice)||'Chưa thêm được. Bạn thử lại giúp CAI.';cardCancel.remove();const rt=document.createElement('button');rt.type='button';rt.textContent='Thử lại';rt.onclick=()=>{card.remove();window.__caiStoryAddingCard=null;storyAddBtn.click();};card.appendChild(rt);const rm=document.createElement('button');rm.type='button';rm.textContent='Xóa thẻ tạm';rm.onclick=()=>{card.remove();window.__caiStoryAddingCard=null;storyLibLoad();};card.appendChild(rm);}if(progEl)progEl.hidden=true;}catch(e){const huy=e&&e.name==='AbortError';storyAddHint.textContent=huy?'Đã hủy nhập truyện.':'Mất kết nối tới CAI lâu quá nên chưa thêm xong. Phần truyện đã gửi vẫn giữ trên máy tính; bấm Thử lại, CAI gửi tiếp phần còn thiếu chứ không gửi lại từ đầu.';if(progEl)progEl.hidden=true;card.querySelector('.spin')?.remove();card.removeAttribute('aria-busy');card.querySelector('strong').textContent=huy?'Đã hủy thêm truyện':'Chưa thêm được truyện';cardStage.className='addingErr';cardStage.textContent=huy?'Bạn đã hủy nhập.':'Mất kết nối tới CAI lâu quá. Phần đã gửi vẫn giữ nguyên; bấm Thử lại để CAI gửi tiếp phần còn thiếu.';cardCancel.remove();const rt=document.createElement('button');rt.type='button';rt.textContent='Thử lại';rt.onclick=()=>{card.remove();window.__caiStoryAddingCard=null;storyAddBtn.click();};card.appendChild(rt);const rm=document.createElement('button');rm.type='button';rm.textContent='Xóa thẻ tạm';rm.onclick=()=>{card.remove();window.__caiStoryAddingCard=null;storyLibLoad();};card.appendChild(rm);storyAddBtn.disabled=false;}finally{window.__caiStoryAdding=false;}};\ndocument.getElementById('storyFile').onchange=storyAddRefresh;document.getElementById('storyUrl').oninput=storyAddRefresh;document.getElementById('storyText').oninput=storyAddRefresh;\ndocument.getElementById('storyUrlBtn').onclick=()=>{storyAddRefresh();if(!storyAddBtn.disabled)storyAddBtn.click();else storyAddHint.textContent='B\u1ea1n d\xe1n li\xean k\u1ebft truy\u1ec7n v\xe0o \xf4 Li\xean k\u1ebft truy\u1ec7n tr\u01b0\u1edbc nh\xe9.';};\nstoryOpenAdded.onclick=async()=>{await storyParse();const z=document.getElementById('story-zone-reading');if(z)z.scrollIntoView({behavior:'smooth',block:'start'});};\nstoryAddRefresh();\nconst storyEta=(chars,speed)=>{const mins=Math.max(1,Math.round((chars||0)/(850*Math.max(.25,speed||1))));if(mins<60)return mins+' phút';const h=Math.floor(mins/60),m=mins%60;return h+' giờ'+(m?' '+m+' phút':'');};const storyProgText=(it)=>{const sp=Number(localStorage.getItem('cai-story-speed-'+it.id)||localStorage.getItem('cai-story-speed')||1);const spTxt=String(sp).replace('.',',');if(it.progressPercent!=null&&it.progressPercent>0)return 'Đã nghe '+it.progressPercent+'% · còn khoảng '+storyEta(it.charsRemaining,sp)+' ở tốc độ '+spTxt+'x (ước lượng)';return 'Nghe hết khoảng '+storyEta(it.chars,sp)+' ở tốc độ '+spTxt+'x (ước lượng)';};window.caiStoryApplyPaged=(o)=>{const S=window.caiStory;S.title=o.item.title;S.libraryId=o.item.id;S.large=true;S.toc=o.toc||[];S.totalSegments=o.totalSegments;S.totalChars=o.totalChars;S.hash=o.hash;S.characters=o.characters||[];S.narratorAvatar=o.narratorAvatar||null;S.speakerEdits=(o.savedPosition&&o.savedPosition.speakerEdits)||{};S.voiceMap=(o.savedPosition&&o.savedPosition.voiceMap)||{};\nS.segments=new Array(o.totalSegments);let _ch=1;const _toc=[...S.toc].sort((a,b)=>a.segmentIndex-b.segmentIndex);let _ti=0;\nfor(let i=0;i<o.totalSegments;i++){while(_ti+1<_toc.length&&_toc[_ti+1].segmentIndex<=i)_ti++;_ch=_toc[_ti]?_toc[_ti].chapter:1;S.segments[i]={text:'',speaker:'Người dẫn',kind:'narration',chapter:_ch,index:i};}\n(o.segments||[]).forEach((sg,k)=>{S.segments[o.windowStart+k]=sg;});S.windowStart=o.windowStart;S.windowEnd=o.windowEnd;\nS.resumeIndex=o.resume?o.resume.segmentIndex:o.windowStart;\nconst toc=document.getElementById('storyToc');toc.innerHTML='';S.toc.forEach(t=>{const op=document.createElement('option');op.value=t.segmentIndex;op.textContent=t.label;toc.appendChild(op);});\nfor(let i=0;i<toc.options.length;i++){if(Number(toc.options[i].value)<=S.resumeIndex)toc.selectedIndex=i;}\nstoryRenderCast();document.getElementById('storyRead').hidden=false;\ndocument.getElementById('storyNotice').textContent=(o.autoToc?'CAI đã tự lập mục lục '+S.toc.length+' chương. ':'')+(o.notice||'');\nwindow.__caiStoryOpened=true;window.__caiStoryFloatClosed=false;\nconst _zc=document.getElementById('story-zone-chapters');if(_zc)_zc.hidden=false;\nconst _zr=document.getElementById('story-zone-reading');if(_zr)_zr.hidden=false;\nconst _seg=S.segments[S.resumeIndex];const _now=document.getElementById('storyNow');\nif(_now&&_seg){_now.innerHTML='';const _mk=document.createElement('mark');_mk.textContent='Chương '+_seg.chapter+' · '+_seg.text;_now.appendChild(_mk);}\nconst _chap=document.getElementById('storyChapterText');if(_chap)_chap.dataset.chapter='';\nif(window.__caiRenderChapter)window.__caiRenderChapter();};\nwindow.caiStoryEnsureWindow=async(idx)=>{const S=window.caiStory;if(!S.large||!S.libraryId)return true;\nif(idx>=S.windowStart&&idx<S.windowEnd&&S.segments[idx]&&S.segments[idx].text)return true;\nconst o=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'open-window',id:S.libraryId,segmentIndex:idx})})).json();\nif(!o.ok)throw new Error(o.notice||'Chưa tải được chương này.');\n(o.segments||[]).forEach((sg,k)=>{S.segments[o.windowStart+k]=sg;});\nS.windowStart=o.windowStart;S.windowEnd=o.windowEnd;S.toc=o.toc||S.toc;\nconst _chap=document.getElementById('storyChapterText');if(_chap)_chap.dataset.chapter='';\nreturn true;};\nwindow.caiStoryOpenLibrary=async(id)=>{const o=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'open',id})})).json();\nif(!o.ok)throw new Error(o.notice||'Chưa mở được truyện này.');\nif(o.large){window.caiStoryApplyPaged(o);}\nelse{window.caiStory.title=o.item.title;window.caiStory.libraryId=o.item.id;document.getElementById('storyText').value=o.item.text;await storyParse();}\nwindow.__caiStoryOpened=true;window.__caiStoryFloatClosed=false;\nconst _z=document.getElementById('story-zone-reading');if(_z){_z.hidden=false;const _cz=document.getElementById('story-zone-cast');if(_cz)_cz.hidden=true;_z.scrollIntoView({behavior:'smooth',block:'start'});}\nreturn o;};\nconst storyLibLoad=async()=>{try{const r=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'list'})})).json();const box=document.getElementById('storyLibrary');box.innerHTML='';if(window.__caiStoryAddingCard)box.appendChild(window.__caiStoryAddingCard);if(r.visualSettings)document.getElementById('storyCoverOnline').checked=r.visualSettings.onlineCoverLookup!==false;if(!(r.items||[]).length){const p=document.createElement('p');p.className='emptyHint';p.textContent='Chưa có truyện nào trong thư viện. Thêm sách để bắt đầu đọc.';const ab=document.createElement('button');ab.type='button';ab.className='emptyAddBtn';ab.textContent='Thêm sách';ab.onclick=()=>{const z=document.getElementById('story-zone-add');if(z)z.scrollIntoView({behavior:'smooth',block:'start'});};p.appendChild(document.createElement('br'));p.appendChild(ab);box.appendChild(p);}(r.items||[]).forEach(it=>{const row=document.createElement('div');row.className='attachChip';if(it.coverDataUri||it.letterCoverSvg){const im=document.createElement('img');im.alt='Bia '+it.title;im.width=36;im.height=48;im.src=it.coverDataUri||('data:image/svg+xml;utf8,'+encodeURIComponent(it.letterCoverSvg));row.appendChild(im);}const lab=document.createElement('span');lab.textContent=it.title+(it.author?' — '+it.author:'');const open=document.createElement('button');open.type='button';open.textContent='Mở đọc';open.onclick=async()=>{if(window.__caiStoryOpening)return;window.__caiStoryOpening=it.id;row.setAttribute('aria-busy','true');const ov=document.createElement('div');ov.className='storyOpening';ov.setAttribute('role','status');ov.innerHTML='<span class=spin aria-hidden=true></span><span>Đang mở…</span>';row.appendChild(ov);box.querySelectorAll('button').forEach(b=>{b.disabled=true;});try{await window.caiStoryOpenLibrary(it.id);}catch(e){const er=document.createElement('p');er.className='storyOpenErr';er.setAttribute('role','alert');er.textContent='Chưa mở được truyện. '+((e&&e.message&&!/Failed to fetch/i.test(e.message))?e.message:'Mất kết nối tới CAI khi mở truyện, bạn bấm Thử lại giúp CAI nhé.');const rt=document.createElement('button');rt.type='button';rt.textContent='Thử lại';rt.onclick=()=>{er.remove();open.click();};er.appendChild(document.createElement('br'));er.appendChild(rt);row.appendChild(er);}finally{ov.remove();row.removeAttribute('aria-busy');box.querySelectorAll('button').forEach(b=>{b.disabled=false;});window.__caiStoryOpening=null;}};const del=document.createElement('button');del.type='button';del.textContent='Xóa';del.className='dangerBtn';del.onclick=async()=>{if(!confirm('Xóa truyện “'+it.title+'” khỏi thư viện CAI? Tệp gốc của bạn không bị xóa.'))return;await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'delete',id:it.id})});storyLibLoad();};const more=document.createElement('details');more.className='storyMore';const ms=document.createElement('summary');ms.textContent='Thêm';ms.setAttribute('aria-label','Thêm lựa chọn cho truyện này');more.append(ms,del);const prog=document.createElement('small');prog.className='storyProg';prog.textContent=storyProgText(it);row.append(lab,prog,more);row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label','Mở truyện '+it.title);row.style.cursor='pointer';row.onclick=(e)=>{if(e.target.closest('button,details,summary'))return;open.click();};row.onkeydown=(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open.click();}};box.appendChild(row);});const recent=(r.items||[]).filter(x=>x.lastListenedAt).sort((a,b)=>String(b.lastListenedAt).localeCompare(String(a.lastListenedAt)))[0];const rz=document.getElementById('story-zone-resume');let rc=document.getElementById('storyResumeRecent');if(rz&&recent&&window.caiStory.libraryId!==recent.id){if(!rc){rc=document.createElement('div');rc.id='storyResumeRecent';rz.appendChild(rc);}rc.innerHTML='';const rt=document.createElement('strong');rt.textContent=recent.title;const rp=document.createElement('div');rp.textContent=storyProgText(recent);const rb2=document.createElement('button');rb2.type='button';rb2.textContent='Nghe tiếp';rb2.onclick=()=>{const cards=box.querySelectorAll('.attachChip');for(const c of cards){if((c.getAttribute('aria-label')||'')==='Mở truyện '+recent.title){c.click();break;}}};rc.append(rt,rp,rb2);rz.style.display='';}else{if(rc)rc.remove();if(rz&&!window.__caiStoryOpened)rz.style.display='none';}}catch(e){}};\nwindow.caiStoryLibLoad=storyLibLoad;document.getElementById('storyLibRefresh').onclick=storyLibLoad;document.getElementById('storyCoverOnline').onchange=async(e)=>{await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'visual-settings',onlineCoverLookup:e.target.checked})});};storyLibLoad();\nwindow.caiStoryTocJump=async(idx)=>{const S=window.caiStory;idx=Math.max(0,Math.min((S.segments||[]).length-1,Number(idx)||0));\ntry{if(window.caiStoryEnsureWindow)await window.caiStoryEnsureWindow(idx);}catch(e){document.getElementById('storyNotice').textContent='Chưa tải được chương này. Mất kết nối tới CAI, bạn chọn lại chương để thử lại nhé.';return;}\nconst p=window.caiStoryPlayer;if(p&&(p.state==='playing'||p.state==='paused')){storyPlayFrom(idx);return;}\nS.resumeIndex=idx;storySavePos(idx,true);const seg=S.segments[idx];const now=document.getElementById('storyNow');\nif(now&&seg){now.innerHTML='';const mk=document.createElement('mark');mk.textContent='Chương '+seg.chapter+' · Đoạn '+(idx+1)+'/'+S.segments.length+' · '+seg.speaker+': '+seg.text;now.appendChild(mk);}\nconst z=document.getElementById('story-zone-reading');if(z)z.hidden=false;\nwindow.__caiStoryOpened=true;window.__caiStoryFloatClosed=false;\nconst toc=document.getElementById('storyToc');if(toc)toc.value=String(idx);\nconst chap=document.getElementById('storyChapterText');if(chap)chap.dataset.chapter='';\nif(window.__caiRenderChapter)window.__caiRenderChapter();\nif(window.caiStoryFloatSync)window.caiStoryFloatSync();\nif(z)z.scrollIntoView({behavior:'smooth',block:'start'});\nif(chap)setTimeout(()=>{chap.scrollTop=0;const cur=chap.querySelector('.segNow');if(cur)chap.scrollTo({top:Math.max(0,cur.offsetTop-12),behavior:'smooth'});},450);};document.getElementById('storyTocGo').onclick=()=>window.caiStoryTocJump(document.getElementById('storyToc').value);document.getElementById('storyToc').onchange=()=>window.caiStoryTocJump(document.getElementById('storyToc').value);\ndocument.getElementById('storySearchBtn').onclick=()=>{const q=document.getElementById('storySearch').value.trim().toLowerCase();const box=document.getElementById('storySearchResults');box.innerHTML='';if(!q)return;let n=0;window.caiStory.segments.forEach((sg,i)=>{if(n>=30||!sg.text.toLowerCase().includes(q))return;n++;const b=document.createElement('button');b.type='button';b.textContent='Chuong '+sg.chapter+' doan '+(i+1)+': '+sg.text.slice(0,90);b.onclick=()=>storyPlayFrom(i);box.appendChild(b);});if(!n)box.textContent='Không tìm thấy trong truyện. Bạn thử chữ khác giúp CAI.';};\ndocument.getElementById('storyBookmark').onclick=async()=>{const S=window.caiStory;const seg=S.segments[S.resumeIndex];if(!S.libraryId||!seg){document.getElementById('storyBookmarks').textContent='Mở truyện từ thư viện rồi mới đánh dấu được.';return;}const r=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'bookmark',id:S.libraryId,bookmark:{chapter:seg.chapter,segmentIndex:S.resumeIndex,label:seg.text.slice(0,80)}})})).json();document.getElementById('storyBookmarks').textContent='Da danh dau: '+(r.bookmarks?r.bookmarks.map(b=>'chương '+b.chapter+' doan '+(b.segmentIndex+1)).join(', '):'');};\nwindow.caiStoryFollow={on:false,playing:false,timer:null};\nwindow.caiStoryFollowBtn=function(){var b=document.getElementById('storyFollowBtn');if(!b){b=document.createElement('button');b.type='button';b.id='storyFollowBtn';b.textContent='Về chỗ đang đọc';b.setAttribute('aria-label','Về chỗ đang đọc');b.style.cssText='position:fixed;right:1rem;bottom:9.5rem;z-index:70;pointer-events:auto;min-height:44px;padding:.5rem 1rem;border-radius:999px;border:0;background:var(--accent,#0a7a5c);color:#fff;box-shadow:0 2px 10px rgba(0,0,0,.3);cursor:pointer';b.hidden=true;b.onclick=function(){window.__caiStoryUserSeg=null;if(window.__caiRenderChapter)window.__caiRenderChapter();window.caiStorySetFollow(true);window.caiStoryFollow.until=Date.now()+2500;var chap=document.getElementById('storyChapterText');var cur=chap?chap.querySelector('.segNow'):null;if(cur&&chap){chap.scrollTo({top:Math.max(0,cur.offsetTop-chap.clientHeight/2+cur.clientHeight/2),behavior:'smooth'});}else{var mk=document.querySelector('#storyNow mark');if(mk)mk.scrollIntoView({block:'center',behavior:'smooth'});}};document.body.appendChild(b);}return b;};\nwindow.caiStorySetFollow=function(on){var F=window.caiStoryFollow;F.on=!!on;var b=window.caiStoryFollowBtn();b.hidden=!(F.playing&&!F.on);};\nwindow.caiStoryUserAway=function(){var F=window.caiStoryFollow;if(F.playing&&F.on)window.caiStorySetFollow(false);};\nwindow.caiStoryCloseSession=function(){window.caiStoryPlayer=window.caiStoryPlayer||{state:'idle',session:0};window.caiStoryPlayer.session+=1;window.caiStoryPlayer.state='idle';window.caiStoryStopFollow();window.__caiStoryFloatClosed=true;window.__caiStoryOpened=false;if(window.caiVieneuStop)window.caiVieneuStop();var sl=document.getElementById('slSleep');if(sl&&sl.value!=='0'){sl.value='0';sl.dispatchEvent(new Event('change'));}document.querySelectorAll('.segNow').forEach(function(el){el.classList.remove('segNow');});var bar=document.getElementById('storyFloat');if(bar)bar.hidden=true;var rb=document.getElementById('vieneuReadBar');if(rb)rb.hidden=true;document.body.classList.remove('storyPlaying');window.caiStorySyncControls();};\nwindow.caiStoryStopFollow=function(){var F=window.caiStoryFollow;F.playing=false;F.on=false;if(F.timer){clearTimeout(F.timer);F.timer=null;}var b=document.getElementById('storyFollowBtn');if(b)b.hidden=true;};\nwindow.caiStoryMaybeScroll=function(el,box){var F=window.caiStoryFollow;if(!el||!F.playing||!F.on)return false;var r=el.getBoundingClientRect();var near;if(box&&box!==el&&box.clientHeight&&box.scrollHeight>box.clientHeight){var br=box.getBoundingClientRect();near=r.bottom>br.top-box.clientHeight&&r.top<br.bottom+box.clientHeight;}else{near=r.bottom>-window.innerHeight&&r.top<window.innerHeight*2;}if(!near&&!(F.until&&Date.now()<F.until)){window.caiStorySetFollow(false);return false;}if(box&&box.scrollHeight>box.clientHeight&&box.contains(el)){box.scrollTo({top:Math.max(0,el.offsetTop-box.clientHeight/2+el.clientHeight/2),behavior:'smooth'});}else{el.scrollIntoView({block:'center',behavior:'smooth'});}return true;};\ndocument.addEventListener('wheel',function(e){if(e.target.closest&&e.target.closest('#story-zone-reading,#storyChapterText,#storyNow'))window.caiStoryUserAway();},{passive:true,capture:true});\ndocument.addEventListener('touchmove',function(e){if(e.target.closest&&e.target.closest('#story-zone-reading,#storyChapterText,#storyNow'))window.caiStoryUserAway();},{passive:true,capture:true});\ndocument.addEventListener('pointerdown',function(e){if(e.target.closest&&e.target.closest('#storyChapterText,#storyNow'))window.caiStoryUserAway();},{capture:true});\ndocument.addEventListener('keydown',function(e){if(/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement&&document.activeElement.tagName||''))return;if(['PageUp','PageDown','ArrowUp','ArrowDown','Home','End'].includes(e.key))window.caiStoryUserAway();},{capture:true});\ndocument.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('#storyTocBtn,#storyFindBtn,#storyAaBtn,#storyAaBtn2,#storyPagePrev,#storyPageNext,[data-screen]');if(t)window.caiStoryUserAway();},{capture:true});\nwindow.caiStoryPlayer=window.caiStoryPlayer||{state:'idle',session:0};window.caiStorySyncControls=function(){if(window.caiStoryFloatSync)window.caiStoryFloatSync();var p=window.caiStoryPlayer;var sl=document.getElementById('slPlay');if(sl)sl.textContent=p.state==='playing'?'⏸':'▶';var sf=document.getElementById('sfPlay');if(sf)sf.textContent=p.state==='playing'?'⏸':'▶';};window.caiStoryPause=function(){var p=window.caiStoryPlayer;if(p.state!=='playing')return;p.state='paused';var st=window.caiVieneuState||{};st.paused=true;if(st.ctx)st.ctx.suspend().catch(()=>{});if(st.htmlAudio)st.htmlAudio.pause();try{speechSynthesis.pause();}catch(e){}window.caiStorySyncControls();};window.caiStoryResume=function(){var p=window.caiStoryPlayer;if(p.state!=='paused')return;p.state='playing';var st=window.caiVieneuState||{};st.paused=false;if(st.ctx)st.ctx.resume().catch(()=>{});if(st.htmlAudio)st.htmlAudio.play().catch(()=>{});try{speechSynthesis.resume();}catch(e){}window.caiStorySyncControls();};window.caiStoryToggle=function(){var p=window.caiStoryPlayer;if(p.state==='playing'){window.caiStoryPause();}else if(p.state==='paused'){window.caiStoryResume();}else if(window.caiStoryPlayFrom){window.caiStoryPlayFrom((window.caiStory||{}).resumeIndex||0);}window.caiStorySyncControls();};const storyPlayFrom=async(startIdx)=>{const S=window.caiStory;const _rep={t0:Date.now(),firstMs:null,bytes:0,chars:0,segs:0};S._rep=_rep;const st=window.caiVieneuState;if(!st.ready){const _n=document.getElementById('storyNotice');_n.textContent='Chưa tải giọng đọc nào. Bạn bấm nút dưới đây để tới chỗ tải giọng nhé. ';const _b=document.createElement('button');_b.type='button';_b.className='chipBtn';_b.textContent='Tới chỗ tải giọng đọc';_b.onclick=()=>{const z=document.getElementById('story-voice');if(z){const d=z.querySelector('details');if(d)d.open=true;z.scrollIntoView({behavior:'smooth',block:'start'});const dl=document.getElementById('vieneuDownload');if(dl&&!dl.hidden)dl.focus();}};_n.appendChild(_b);return;}window.caiVieneuStop();const _session=(window.caiStoryPlayer.session+=1);window.caiStoryPlayer.state='playing';const ac=new AbortController();st.abort=ac;const ctx=new AudioContext({sampleRate:48000});st.ctx=ctx;window.caiStorySyncControls();document.getElementById('vieneuReadBar').hidden=false;window.__caiStoryOpened=true;window.__caiStoryFloatClosed=false;window.caiStoryFollow.playing=true;window.caiStorySetFollow(true);st.sources=[];const curSpeed=()=>Number(localStorage.getItem('cai-story-speed-'+(S.libraryId||''))||localStorage.getItem('cai-story-speed')||document.getElementById('vieneuSpeed').value||1);const fetchSeg=(idx)=>fetch('/api/voice-native/speak-stream',{method:'POST',headers:{'content-type':'application/json'},signal:ac.signal,body:JSON.stringify({text:S.segments[idx].text,engine:st.engine,voiceId:S.segments[idx].voiceId,voiceIds:[S.segments[idx].voiceId],important:true})});let pendingSeg=startIdx<S.segments.length?fetchSeg(startIdx).catch(()=>null):null;const _alive=()=>!ac.signal.aborted&&window.caiStoryPlayer.session===_session;const _waitPaused=async()=>{while(window.caiStoryPlayer.state==='paused'&&_alive())await new Promise(d=>setTimeout(d,150));};for(let i=startIdx;i<S.segments.length;i++){await _waitPaused();const speed=curSpeed();if(!_alive())break;let seg=S.segments[i];if(S.large&&(!seg||!seg.text)){try{await window.caiStoryEnsureWindow(i);}catch(e){document.getElementById('storyNotice').textContent='Chưa tải được chương tiếp theo. Mất kết nối tới CAI, bạn bấm Nghe tiếp để thử lại nhé.';break;}seg=S.segments[i];if(!seg||!seg.text)break;}S.resumeIndex=i;storySavePos(i,false);const now=document.getElementById('storyNow');const _pageAway=document.body.classList.contains('storyPaged')&&window.caiStoryFollow.playing&&!window.caiStoryFollow.on;if(!_pageAway){now.innerHTML='';const mk=document.createElement('mark');mk.textContent='Ch\u01b0\u01a1ng '+seg.chapter+' \u00b7 \u0110o\u1ea1n '+(i+1)+'/'+S.segments.length+' \u00b7 '+seg.speaker+': '+seg.text;now.appendChild(mk);window.caiStoryMaybeScroll(mk,now);}let r=pendingSeg?await pendingSeg:null;pendingSeg=i+1<S.segments.length?fetchSeg(i+1).catch(()=>null):null;if(!r||!(r.headers.get('content-type')||'').includes('audio')){document.getElementById('storyNotice').textContent='Giọng chính chưa đọc được đoạn này, CAI chuyển giọng dự phòng.';const okFb=await speakGtts(seg.text).catch(()=>false);if(!_alive())break;if(okFb){_rep.chars+=seg.text.length;_rep.segs+=1;storySavePos(Math.min(i+1,S.segments.length-1),false);continue;}document.getElementById('storyNotice').textContent='Chưa đọc được đoạn này, CAI dừng và đã ghi nhớ vị trí. Bạn bấm Nghe tiếp để thử lại.';break;}let nextAt=ctx.currentTime+0.05;let leftover=null;const stretcher=window.caiCreateWsola(curSpeed(),48000);st.stretcher=stretcher;const playStretched=(stretched)=>{if(!stretched.length)return;const buf=ctx.createBuffer(1,stretched.length,48000);buf.getChannelData(0).set(stretched);const src=ctx.createBufferSource();src.buffer=buf;src.playbackRate.value=1;src.connect(ctx.destination);const at=Math.max(nextAt,ctx.currentTime+0.02);(st.sources=st.sources||[]).push(src);src.onended=()=>{st.sources=(st.sources||[]).filter(x=>x!==src);};src.start(at);nextAt=at+buf.duration;};const reader=r.body.getReader();while(true){if(!_alive()){try{await reader.cancel();}catch(e){}break;}const{done,value}=await reader.read();if(done)break;if(_rep.firstMs===null)_rep.firstMs=Date.now()-_rep.t0;_rep.bytes+=value.length;let bytes=value;if(leftover){bytes=new Uint8Array(leftover.length+value.length);bytes.set(leftover);bytes.set(value,leftover.length);leftover=null;}if(bytes.length%2){leftover=bytes.slice(bytes.length-1);bytes=bytes.slice(0,bytes.length-1);}const n=Math.floor(bytes.length/2);if(!n)continue;const raw=new Float32Array(n);const dv=new DataView(bytes.buffer,bytes.byteOffset,n*2);for(let k=0;k<n;k++)raw[k]=dv.getInt16(k*2,true)/32768;playStretched(stretcher.push(raw));}playStretched(stretcher.flush());while(_alive()&&ctx.currentTime<nextAt-0.02){await new Promise(d=>setTimeout(d,120));}if(!_alive())break;_rep.chars+=seg.text.length;_rep.segs+=1;storySavePos(Math.min(i+1,S.segments.length-1),false);}storySavePos(S.resumeIndex,true);try{const _audio=_rep.bytes/2/48000;const _elapsed=(Date.now()-_rep.t0)/1000;const _last=await(await fetch('/api/voice-native/story-report',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).json().catch(()=>null);const _srv=_last&&_last.report?_last.report:{};document.getElementById('storyReport').textContent='Báo cáo đọc xong: bộ đọc '+window.caiVieneuState.engine+', giọng '+[...new Set(S.segments.map(x=>x.voiceId))].join(', ')+', '+_rep.segs+' đoạn, '+_rep.chars+' ký tự, âm thanh '+_audio.toFixed(1)+' giây, tiếng đầu '+((_rep.firstMs||0)/1000).toFixed(2)+' giây, tổng '+_elapsed.toFixed(1)+' giây, tốc độ tạo gấp '+(_elapsed?(_audio/_elapsed).toFixed(2):'?')+' lần thời gian đọc'+(_srv.peakRamMb?', RAM đỉnh khoảng '+_srv.peakRamMb+' MB':'')+(_srv.cpuLoad1m!==undefined?', tải CPU 1 phút '+_srv.cpuLoad1m:'')+', đã lưu vị trí chương '+(S.segments[S.resumeIndex]?S.segments[S.resumeIndex].chapter:1)+' đoạn '+(S.resumeIndex+1)+'.';}catch(e){}if(window.caiStoryPlayer.session===_session){window.caiStoryPlayer.state='idle';window.caiStoryStopFollow();document.getElementById('vieneuReadBar').hidden=true;ctx.close().catch(()=>{});if(st.ctx===ctx)st.ctx=null;window.caiStorySyncControls();}};\nwindow.caiStoryPlayFrom=storyPlayFrom;document.getElementById('storyRead').onclick=()=>storyPlayFrom(window.caiStory.resumeIndex||0);\ndocument.getElementById('storyResumeBtn').onclick=()=>storyPlayFrom(window.caiStory.resumeIndex);\ndocument.getElementById('storyRestartBtn').onclick=()=>storyPlayFrom(0);\nconst _pauseOld=document.getElementById('vieneuPause').onclick;document.getElementById('vieneuPause').onclick=()=>{window.caiStoryStopFollow();if(_pauseOld)_pauseOld();storySavePos(window.caiStory.resumeIndex,true);};\nconst _stopOld=document.getElementById('vieneuStop').onclick;document.getElementById('vieneuStop').onclick=()=>{window.caiStoryStopFollow();storySavePos(window.caiStory.resumeIndex,true);if(_stopOld)_stopOld();};\n"
    + 'fetch("/api/voice-native").then(r=>r.json()).then(r=>{if(r.speaker&&r.speaker.enrolled)document.getElementById("speakerState").textContent="Lọc tiếng ồn trên máy: bật. Đã có mẫu giọng của bạn, CAI tách tiếng người khác khi đông người.";}).catch(()=>{});'
    + 'let wakeStop=null;const stopWake=(msg)=>{if(wakeStop){const f=wakeStop;wakeStop=null;f();}document.getElementById("wake").checked=false;if(msg)heard.textContent=msg;}; document.getElementById("mute").addEventListener("click",()=>stopWake()); document.getElementById("wake").onchange=async(e)=>{if(!e.target.checked){stopWake("Đã tắt gọi bằng giọng nói.");return;} try{const perm=await(await fetch("/api/resilience")).json(); if(perm.permission&&perm.permission.viewOnly){stopWake("Bạn đang ở chế độ chỉ xem, không sửa nên CAI chưa bật gọi Ê CAI. Muốn CAI làm giúp, bạn bấm Đồng ý ở mục cấp quyền phía trên.");return;} const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}}); const wctx=new AudioContext({sampleRate:16000});const src=wctx.createMediaStreamSource(stream); const proc=wctx.createScriptProcessor(4096,1,1);let buf=[];let busy=false;let alive=true; wakeStop=()=>{alive=false;try{proc.disconnect();src.disconnect();}catch(_){}stream.getTracks().forEach((t)=>t.stop());wctx.close().catch(()=>{});}; heard.textContent="Đã bật gọi Ê CAI, nhận diện trên máy, đúng câu gọi mới nghe lệnh."; proc.onaudioprocess=async(ev)=>{if(!alive||busy)return;buf.push(new Float32Array(ev.inputBuffer.getChannelData(0))); const total=buf.reduce((a,c)=>a+c.length,0);if(total<40000)return;busy=true; const samples=new Float32Array(total);let off=0;for(const c of buf){samples.set(c,off);off+=c.length;}buf=[]; try{const r=await(await fetch("/api/voice-native/wake",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({enabled:true,wavBase64:wavB64(samples)})})).json(); if(!alive)return; if(r.reason==="VIEW_ONLY"){stopWake(r.notice);return;} if(r.listening){stopWake();setLamp("on","Đang nghe");heard.textContent="CAI nghe câu gọi rồi, bạn nói lệnh nhé.";mic.click();return;} }catch(_){}busy=false;}; src.connect(proc);proc.connect(wctx.destination); }catch(_){stopWake("Chưa bật được gọi Ê CAI: trình duyệt chưa cho dùng micro. Bạn bấm nút Bấm để nói giúp CAI.");}};'
    + 'const a11y=JSON.parse(localStorage.getItem("cai-a11y")||"{}");let fontScale=a11y.fontScale||1;'
    + 'const applyA11y=()=>{document.body.style.fontSize=(1.15*fontScale)+"rem";'
    + 'document.body.style.background=document.getElementById("contrast").checked?"#ffffff":"";'
    + 'document.body.style.color=document.getElementById("contrast").checked?"#000000":"";document.body.classList.toggle("light",document.getElementById("lightMode").checked);'
    + 'localStorage.setItem("cai-a11y",JSON.stringify({fontScale,contrast:document.getElementById("contrast").checked,light:document.getElementById("lightMode").checked}));};'
    + 'document.getElementById("contrast").checked=!!a11y.contrast;document.getElementById("lightMode").checked=!!a11y.light;applyA11y();'
    + 'document.getElementById("fontUp").onclick=()=>{fontScale=Math.min(2,fontScale+0.1);applyA11y();};'
    + 'document.getElementById("fontDown").onclick=()=>{fontScale=Math.max(0.9,fontScale-0.1);applyA11y();};'
    + 'document.getElementById("contrast").onchange=applyA11y;document.getElementById("lightMode").onchange=applyA11y;'
    + 'let sampleUiBusy=false;const sampleRun=async()=>{if(sampleUiBusy)return;sampleUiBusy=true;document.getElementById("sampleRun").disabled=true;const pr=document.getElementById("sampleProgress"),rs=document.getElementById("sampleResult");'
    + 'pr.textContent="CAI đang giao việc mẫu cho bộ não AI miễn phí mặc định, bạn chờ ít giây…";rs.textContent="";'
    + 'try{const r=await(await fetch("/api/sample",{method:"POST"})).json();pr.textContent=r.notice;'
    + 'rs.textContent=r.result||"";}'
    + 'catch(e){pr.textContent="Chưa chạy được việc mẫu. CAI đã dừng an toàn, bạn bấm Cần giúp đỡ giúp CAI.";}finally{sampleUiBusy=false;document.getElementById("sampleRun").disabled=false;}};'
    + 'document.getElementById("sampleRun").onclick=sampleRun;'
    + 'document.addEventListener("keydown",(e)=>{if(!e.altKey)return;const k=e.key.toLowerCase();'
    + 'if(k==="m"){e.preventDefault();mic.click();}else if(k==="s"){e.preventDefault();document.getElementById("stuck").click();}'
    + 'else if(k==="v"){e.preventDefault();sampleRun();}else if(k==="+"||k==="="){e.preventDefault();document.getElementById("fontUp").click();}'
    + 'else if(k==="-"){e.preventDefault();document.getElementById("fontDown").click();}});'
    + 'const histList=document.getElementById("historyList"),histDetail=document.getElementById("historyDetail");'
    + 'const showHistory=async(q)=>{try{const r=await(await fetch("/api/history?q="+encodeURIComponent(q||""))).json();'
    + 'histList.textContent="";if(!r.entries.length){const p=document.createElement("p");p.className="emptyHint";p.textContent=q?"Không thấy yêu cầu nào khớp. Bạn thử chữ khác, hoặc xem tất cả.":"Chưa có yêu cầu nào. Bạn giao việc đầu tiên ở màn Trò chuyện, kết quả sẽ lưu ở đây.";histList.appendChild(p);const b=document.createElement("button");b.type="button";b.textContent=q?"Xem tất cả":"Đi giao việc";b.onclick=()=>{if(q){document.getElementById("historySearch").value="";showHistory("");}else{const nav=document.querySelector("#appNav button[data-screen=\\"giao-viec\\"]");if(nav)nav.click();}};histList.appendChild(b);return;}'
    + 'r.entries.forEach(e=>{const b=document.createElement("button");b.type="button";b.style.display="block";b.style.textAlign="left";'
    + 'b.textContent=(e.createdAt||"").slice(0,16).replace("T"," ")+" · "+e.status+" · "+e.prompt;'
    + 'b.onclick=async()=>{const d=await(await fetch("/api/history?id="+encodeURIComponent(e.id))).json();'
    + 'histDetail.textContent=d.entry?(d.entry.result||d.entry.notice||""):"Không mở được mục này.";};'
    + 'histList.appendChild(b);});}catch(e){histList.textContent="";const p=document.createElement("p");p.textContent="Chưa đọc được lịch sử. Lịch sử của bạn vẫn còn nguyên trên máy.";histList.appendChild(p);const b=document.createElement("button");b.type="button";b.textContent="Thử lại";b.onclick=()=>showHistory(q);histList.appendChild(b);}};'
    + 'document.getElementById("historyFind").onclick=()=>showHistory(document.getElementById("historySearch").value);'
    + 'document.getElementById("historyAll").onclick=()=>showHistory("");'
    + 'document.getElementById("historyDeleteAll").onclick=async()=>{if(!confirm("Xóa toàn bộ lịch sử yêu cầu? Bạn sẽ không xem lại được các yêu cầu cũ nữa, và không khôi phục được. Việc và file trên máy không bị xóa."))return;'
    + 'const r=await(await fetch("/api/history/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({confirmed:true})})).json();'
    + 'histDetail.textContent=r.notice||"";showHistory("");};'
    + 'let freeUiBusy=false;const freeRun=async()=>{if(freeUiBusy)return;if(window.caiHideResultHint)window.caiHideResultHint();freeUiBusy=true;document.getElementById("freeRun").disabled=true;const pr=document.getElementById("freeProgress"),rs=document.getElementById("freeResult");'
    + 'const prompt=document.getElementById("freePrompt").value;'
    + 'const steps=["Nhận việc của bạn","Chọn cách làm an toàn, miễn phí","Đang làm việc","Kiểm tra lại kết quả","Báo kết quả cho bạn"];'
    + 'const box=document.getElementById("runSteps"),list=document.getElementById("runStepList"),clock=document.getElementById("runClock");'
    + 'const draw=(doing,failed)=>{list.textContent="";steps.forEach((t,i)=>{const li=document.createElement("li");'
    + 'li.textContent=(failed&&i===doing?"✕ ":i<doing?"✓ ":i===doing?"● ":"○ ")+t;'
    + 'li.style.color=i<doing?"#0a7a5c":i===doing?"#1a1d1c":"#9ca3af";li.style.fontWeight=i===doing?"700":"400";list.appendChild(li);});};'
    + 'box.hidden=false;draw(2,false);const t0=Date.now();clock.textContent="· 0 giây";'
    + 'const timer=setInterval(()=>{clock.textContent="· "+Math.round((Date.now()-t0)/1000)+" giây";},1000);'
    + 'pr.textContent="CAI đã nhận việc và đang làm, bạn chờ ít giây…";rs.textContent="";'
    + 'try{const r=await(await fetch("/api/free-task",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({prompt})})).json();'
    + 'clearInterval(timer);draw(r.status===\"done_verified\"?5:2,r.status!==\"done_verified\");'
    + 'pr.textContent=r.notice;rs.textContent=r.result||"";showHistory("");}'
    + 'catch(e){clearInterval(timer);draw(2,true);pr.textContent="Chưa chạy được việc này. CAI đã dừng an toàn, bạn bấm Cần giúp đỡ giúp CAI.";}'
    + 'finally{freeUiBusy=false;document.getElementById("freeRun").disabled=false;}};'
    + 'const caiAddChat=(who,text)=>{const box=document.getElementById("resultBox");if(!box||!text)return;if(window.caiHideResultHint)window.caiHideResultHint();const row=document.createElement("div");row.className="chatRow"+(who==="me"?" me":"");const b=document.createElement("div");b.className="chatBubble";b.textContent=(who==="me"?"Bạn: ":"CAI: ")+text;row.appendChild(b);box.appendChild(row);if(window.caiChatNearBottom!==false)box.scrollTop=box.scrollHeight;};let sendMode="chat";const modeInfo={chat:["modeChat","Trò chuyện…","Gửi cho CAI",""],task:["modeTask","Việc cần làm…","Giao việc cho CAI",""],repair:["","Máy đang bị gì? Kể cho CAI nghe…","Gửi yêu cầu sửa máy","[Chế độ hỗ trợ sửa máy] "],setup:["","Bạn muốn cài đặt hay chỉnh gì trên máy?","Gửi yêu cầu cài đặt","[Chế độ cài đặt, cấu hình máy và phần mềm] "],screen:["","Bạn muốn CAI thao tác gì trên màn hình?","Gửi yêu cầu điều khiển màn hình","[Chế độ điều khiển màn hình máy, hỏi trước việc quan trọng] "],web:["","Bạn muốn CAI mở trang nào, tìm gì trên web?","Gửi yêu cầu duyệt web","[Chế độ điều khiển duyệt web] "],hands:["","Bấm gửi hoặc nói luôn, CAI nghe và đọc trả lời…","Bắt đầu rảnh tay",""]};const setSendMode=(m)=>{sendMode=m;Object.entries(modeInfo).forEach(([k,v])=>{if(!v[0])return;const b=document.getElementById(v[0]);b.classList.toggle("active",k===m);b.setAttribute("aria-selected",k===m);});document.querySelectorAll(".toolChip").forEach((c)=>{const on=c.dataset.tool===m;c.classList.toggle("active",on);c.setAttribute("aria-pressed",on);});const tc=document.getElementById("toolChips");if(tc)tc.hidden=(m==="chat"||m==="hands");document.getElementById("freePrompt").placeholder=modeInfo[m][1];document.getElementById("freeRun").setAttribute("aria-label",modeInfo[m][2]);};Object.entries(modeInfo).forEach(([k,v])=>{if(!v[0])return;document.getElementById(v[0]).onclick=()=>{if(window.caiSetHandsUI)window.caiSetHandsUI(false);setSendMode(k);if(window.caiTalkOn&&window.caiTalkOn())window.caiTalkToggle();};});document.querySelectorAll(".toolChip").forEach((c)=>{c.onclick=()=>{if(window.caiSetHandsUI)window.caiSetHandsUI(false);setSendMode(sendMode===c.dataset.tool?"task":c.dataset.tool);if(window.caiTalkOn&&window.caiTalkOn())window.caiTalkToggle();document.getElementById("freePrompt").focus();};});const handsBtn=document.getElementById("handsBtn");let handsOn=false;window.caiSetHandsUI=(on)=>{handsOn=!!on;handsBtn.setAttribute("aria-pressed",handsOn);handsBtn.innerHTML="<svg viewBox=\\"0 0 24 24\\" width=\\"26\\" height=\\"26\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.8\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\" aria-hidden=\\"true\\"><path d=\\"M7 3h10a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-6l-3 2.5V10H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z\\"/><circle cx=\\"9.5\\" cy=\\"6.5\\" r=\\"0.9\\" fill=\\"currentColor\\" stroke=\\"none\\"/><circle cx=\\"12\\" cy=\\"6.5\\" r=\\"0.9\\" fill=\\"currentColor\\" stroke=\\"none\\"/><circle cx=\\"14.5\\" cy=\\"6.5\\" r=\\"0.9\\" fill=\\"currentColor\\" stroke=\\"none\\"/><circle cx=\\"6.5\\" cy=\\"16\\" r=\\"2.3\\"/><path d=\\"M2.5 21c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5\\"/><circle cx=\\"17.5\\" cy=\\"16\\" r=\\"2.3\\"/><path d=\\"M13.5 21c.5-2.3 2-3.5 4-3.5s3.5 1.2 4 3.5\\"/></svg>";handsBtn.setAttribute("aria-label",handsOn?"Tắt rảnh tay (đang bật)":"Bật rảnh tay");handsBtn.title=handsOn?"Rảnh tay đang bật. Bấm để tắt":"Rảnh tay: nói luôn, CAI nghe và đọc trả lời. Bấm lại để tắt";handsBtn.classList.toggle("active",handsOn);};handsBtn.onclick=()=>{if(handsOn){window.caiSetHandsUI(false);setSendMode("chat");if(window.caiTalkOn&&window.caiTalkOn())window.caiTalkToggle();}else{window.caiSetHandsUI(true);setSendMode("hands");if(!(window.caiTalkOn&&window.caiTalkOn()))window.caiTalkToggle();}};const sendBtn=document.getElementById("freeRun");sendBtn.parentElement.insertBefore(document.getElementById("mic"),sendBtn);const resultBox=document.getElementById("resultBox");["runSteps","freeProgress","freeResult","heard"].forEach((id)=>{const el=document.getElementById(id);if(el)resultBox.appendChild(el);});window.caiHideResultHint=()=>{resultBox.classList.add("hasResult");};document.querySelectorAll(".suggestChip[data-fill]").forEach((c)=>{c.onclick=()=>{const box=document.getElementById("freePrompt");box.value=c.dataset.fill||"";box.focus();};});document.querySelectorAll(".suggestChip[data-go]").forEach((c)=>{c.onclick=()=>{const nav=document.querySelector("#appNav button[data-screen=\\""+c.dataset.go+"\\"]");if(nav)nav.click();else if(window.caiShowScreen)window.caiShowScreen(c.dataset.go);if(c.dataset.go==="nang-cao-may")setTimeout(()=>{const b=document.getElementById("machineCheck");if(b)b.click();},250);};});const ttsWhere=document.getElementById("ttsWhere");ttsWhere.value=localStorage.getItem("cai-tts-where")||"online";ttsWhere.onchange=()=>localStorage.setItem("cai-tts-where",ttsWhere.value);const personal=JSON.parse(localStorage.getItem("cai-personal")||"{}");const applyPersonal=()=>{if(personal.theme&&personal.theme!=="system")document.documentElement.dataset.theme=personal.theme;else delete document.documentElement.dataset.theme;document.documentElement.style.setProperty("--accent",personal.accent||"#0a7a5c");document.body.classList.toggle("mascot-off",personal.mascot===false);const mo=document.getElementById("mascotOn");if(mo)mo.checked=personal.mascot!==false;document.querySelectorAll("[data-accent]").forEach((b)=>b.classList.toggle("active",b.dataset.accent===(personal.accent||"#0a7a5c")));};const savePersonal=()=>{localStorage.setItem("cai-personal",JSON.stringify(personal));applyPersonal();};document.querySelectorAll("[data-theme-choice]").forEach((b)=>b.onclick=()=>{personal.theme=b.dataset.themeChoice;savePersonal();});document.querySelectorAll("[data-accent]").forEach((b)=>b.onclick=()=>{personal.accent=b.dataset.accent;savePersonal();});document.getElementById("mascotOn").onchange=(e)=>{personal.mascot=e.target.checked;savePersonal();};applyPersonal();const attachments=[];const drawAttachments=()=>{const row=document.getElementById("attachRow");row.innerHTML="";attachments.forEach((a,i)=>{const chip=document.createElement("span");chip.className="attachChip";if(a.thumb){const img=document.createElement("img");img.src=a.thumb;img.alt="";chip.appendChild(img);}const label=document.createElement("span");label.textContent=a.name;chip.appendChild(label);const x=document.createElement("button");x.type="button";x.textContent="✕";x.setAttribute("aria-label","Bỏ file "+a.name);x.onclick=()=>{attachments.splice(i,1);drawAttachments();};chip.appendChild(x);row.appendChild(chip);});};document.getElementById("attach").onclick=()=>document.getElementById("attachInput").click();document.getElementById("attachInput").onchange=async(e)=>{for(const f of e.target.files){const a={name:f.name,type:f.type||"file",text:"",thumb:""};if(f.type.startsWith("image/"))a.thumb=URL.createObjectURL(f);if(f.type.startsWith("text/")||f.type==="application/json"||/\.(txt|md|csv|log)$/i.test(f.name)){try{a.text=(await f.text()).slice(0,8000);}catch(_){}}attachments.push(a);}e.target.value="";drawAttachments();};const attachmentText=()=>attachments.length?"\\n\\n[File đính kèm: "+attachments.map((a)=>a.name).join(", ")+"]"+attachments.filter((a)=>a.text).map((a)=>"\\n--- "+a.name+" ---\\n"+a.text).join(""):"";document.getElementById("freeRun").onclick=async()=>{if(sendMode!=="chat"&&sendMode!=="hands"){const box=document.getElementById("freePrompt");box.value=(modeInfo[sendMode][3]+box.value).slice(0,2000);if(attachments.length){box.value=(box.value+attachmentText()).slice(0,2000);attachments.length=0;drawAttachments();}return freeRun();}const box=document.getElementById("freePrompt"),rs=document.getElementById("freeResult");const text=(box.value.trim()+attachmentText()).trim();if(!text)return;rs.textContent="CAI đang nghĩ… thường 5-20 giây, bạn chờ chút nhé.";const sb=document.getElementById("freeRun");sb.disabled=true;try{const r=await persPost({action:"chat",text,history:(window.caiChatHistory?window.caiChatHistory():[])});sb.disabled=false;caiAddChat("me",text);caiAddChat("cai",r.text||r.notice||"");rs.textContent="";box.value="";attachments.length=0;drawAttachments();}catch(e){sb.disabled=false;rs.textContent="Chưa gửi được vì mất kết nối với CAI trên máy. Bạn kiểm tra CAI còn đang chạy rồi bấm Gửi lại giúp CAI.";}};document.getElementById("trSwap").onclick=()=>{const a=document.getElementById("trFrom"),b=document.getElementById("trTo");const v=a.value;a.value=b.value;b.value=v;};document.getElementById("trGo").onclick=async()=>{const box=document.getElementById("freePrompt"),rs=document.getElementById("freeResult"),btn=document.getElementById("trGo");const text=box.value.trim();if(!text){rs.textContent="Bạn gõ hoặc dán đoạn cần dịch vào ô Trò chuyện rồi bấm Dịch nhé.";box.focus();return;}btn.disabled=true;rs.textContent="CAI đang dịch…";try{const r=await(await fetch("/api/translate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({text,from:document.getElementById("trFrom").value,to:document.getElementById("trTo").value})})).json();caiAddChat("me",text);caiAddChat("cai",r.ok?r.translated_text:(r.notice||"Chưa dịch được, bạn thử lại sau giúp CAI."));rs.textContent=r.ok?(r.notice||""):(r.notice||"");if(r.ok)box.value="";}catch(e){rs.textContent="Chưa dịch được, kiểm tra mạng rồi thử lại giúp CAI.";}btn.disabled=false;};showHistory("");'
    + 'document.getElementById("resilienceCheck").onclick=async()=>{const m=document.getElementById("resilienceMsg");try{const r=await(await fetch("/api/resilience")).json();m.textContent=r.notices.join(" ")+" Quyền: mức "+(r.permission.mode==="advanced"?"Nâng cao":"Đơn giản")+(r.permission.granted?", đã cấp một lần.":", chưa cấp hoặc đã thu hồi.");}catch(e){m.textContent="Chưa xem được, bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'let organizeId=null;const orgPost=async(body)=>await(await fetch("/api/organize",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})).json();'
    + 'const orgPick=document.getElementById("organizePick"),orgClear=document.getElementById("organizeClear"),orgDir=document.getElementById("organizeDir"),orgPanel=document.getElementById("organizePicker");const orgShowClear=()=>{orgClear.hidden=!orgDir.value;orgPick.textContent=orgDir.value?"Đổi thư mục":"Chọn thư mục";};orgClear.onclick=()=>{orgDir.value="";orgShowClear();document.getElementById("organizeMsg").textContent="Đã xóa lựa chọn. Bạn bấm Chọn thư mục để chọn lại.";};const orgList=async(dir)=>{orgPanel.hidden=false;orgPanel.innerHTML="Đang mở danh sách thư mục…";try{const r=await orgPost({action:"list-dirs",dir:dir||orgDir.value||""});orgPanel.innerHTML="";const head=document.createElement("p");head.textContent=r.ok?("Đang xem: "+r.dir):r.notice;orgPanel.appendChild(head);const mk=(label,fn)=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.onclick=fn;orgPanel.appendChild(b);return b;};if(r.ok){mk("Chọn thư mục này",()=>{orgDir.value=r.dir;orgPanel.hidden=true;orgShowClear();document.getElementById("organizeMsg").textContent="Đã chọn thư mục: "+r.dir+". Bấm Xem trước kế hoạch để CAI xem giúp.";});if(r.parent)mk("Lên thư mục cha",()=>orgList(r.parent));(r.common||[]).forEach(d=>mk(d.name,()=>orgList(d.path)));const list=document.createElement("div");(r.dirs||[]).forEach(d=>{const b=document.createElement("button");b.type="button";b.textContent="📁 "+d.name;b.style.display="block";b.onclick=()=>orgList(d.path);list.appendChild(b);});if(!(r.dirs||[]).length)list.textContent="Không có thư mục con ở đây.";orgPanel.appendChild(list);}mk("Hủy, không chọn nữa",()=>{orgPanel.hidden=true;document.getElementById("organizeMsg").textContent="Đã hủy chọn thư mục, lựa chọn cũ giữ nguyên.";});}catch(e){orgPanel.textContent="Chưa mở được danh sách thư mục. Bạn bấm Chọn thư mục để thử lại.";}};orgPick.onclick=()=>orgList(orgDir.value||"");orgShowClear();'
    + 'document.getElementById("organizePreview").onclick=async()=>{const m=document.getElementById("organizeMsg"),pl=document.getElementById("organizePlan");try{const r=await orgPost({action:"preview",dir:document.getElementById("organizeDir").value});m.textContent=r.notice;pl.textContent=(r.moves||[]).map(x=>x.plain).join("\\n")+((r.blocked||[]).length?"\\nĐể nguyên vì an toàn: "+r.blocked.map(x=>x.name+" ("+x.why+")").join("; "):"");document.getElementById("organizeExecute").disabled=!(r.ok&&r.moves&&r.moves.length);}catch(e){m.textContent="Chưa xem trước được, bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'document.getElementById("organizeExecute").onclick=async()=>{const m=document.getElementById("organizeMsg");if(!confirm("CAI sẽ di chuyển file theo kế hoạch vừa xem, có sao lưu và hoàn tác được. Bạn chắc chắn chứ?"))return;try{const r=await orgPost({action:"execute",dir:document.getElementById("organizeDir").value,confirmed:true});m.textContent=r.notice;organizeId=r.id||null;document.getElementById("organizeUndo").disabled=!r.ok;if(r.ok)document.getElementById("organizeExecute").disabled=true;}catch(e){m.textContent="Chưa sắp xếp được, file của bạn giữ nguyên. Bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'document.getElementById("organizeUndo").onclick=async()=>{const m=document.getElementById("organizeMsg");try{const r=await orgPost({action:"undo",dir:document.getElementById("organizeDir").value,id:organizeId});m.textContent=r.notice;if(r.ok)document.getElementById("organizeUndo").disabled=true;}catch(e){m.textContent="Chưa hoàn tác được, bản sao lưu vẫn còn. Bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'const kbRun=async()=>{const m=document.getElementById("kbMsg"),box=document.getElementById("kbResults");const q=document.getElementById("kbSearch").value;try{const r=await(await fetch("/api/kb?q="+encodeURIComponent(q))).json();m.textContent=r.notice;box.textContent="";(r.results||[]).forEach(e=>{const h=document.createElement("h3");h.textContent=e.title;const p=document.createElement("p");p.textContent=e.answer;const d=document.createElement("p");const sm=document.createElement("small");sm.textContent="Ảnh minh họa: "+e.alt;d.appendChild(sm);box.append(h,p,d);});}catch(e){m.textContent="Chưa tìm được, bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'const deskMsg=document.getElementById("desktopMsg");const deskShow=async()=>{try{const r=await(await fetch("/api/desktop-summon")).json();deskMsg.textContent=r.autostart.enabled?"Tự khởi động đang BẬT: đăng nhập là CAI tự mở trên máy này.":"Tự khởi động đang TẮT (mặc định). CAI chỉ mở khi bạn gọi.";}catch(e){deskMsg.textContent="Chưa xem được trạng thái, bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'const deskSet=async(enabled)=>{try{const r=await(await fetch("/api/desktop-summon/autostart",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({enabled:enabled,confirmed:true})})).json();deskMsg.textContent=r.notice||"Đã xong.";}catch(e){deskMsg.textContent="Chưa đổi được, trạng thái cũ giữ nguyên. Bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'document.getElementById("autostartOn").onclick=()=>deskSet(true);document.getElementById("autostartOff").onclick=()=>deskSet(false);deskShow();'
    + 'const machineMsg=document.getElementById("machineMsg"),machineResult=document.getElementById("machineResult");'
    + 'document.getElementById("machineCheck").onclick=async()=>{machineMsg.textContent="CAI đang xem máy chỉ đọc, bạn chờ ít giây…";try{const r=await(await fetch("/api/machine")).json();machineMsg.textContent=r.notice;machineResult.textContent=(r.findings||[]).map(f=>(f.ok?"Tốt: ":"Cần xem: ")+f.title+" ("+f.value+") — "+f.fix).join("\\n")+"\\n"+(r.drivers||[]).map(d=>"Driver: "+d.device+" đang dùng "+d.driver).join("\\n");}catch(e){machineMsg.textContent="Chưa kiểm tra được. Bạn bấm Thử lại giúp CAI.";const rb=document.getElementById("machineRetry");if(rb){rb.hidden=false;rb.onclick=()=>{rb.hidden=true;document.getElementById("machineCheck").click();};}}};'
    + 'document.getElementById("machineDrill").onclick=async()=>{machineMsg.textContent="CAI đang diễn tập trong thư mục giả cách ly, máy thật không bị đụng…";try{const r=await(await fetch("/api/machine/drill",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({confirmed:true})})).json();machineMsg.textContent=r.notice;machineResult.textContent=r.detail||"";}catch(e){machineMsg.textContent="Diễn tập chưa xong, máy thật vẫn nguyên. Bạn bấm Cần giúp đỡ giúp CAI.";}};'
    + 'document.getElementById("kbFind").onclick=kbRun;document.getElementById("kbSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();kbRun();}});'
    + 'const enterTo=(id,btn)=>document.getElementById(id).addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();document.getElementById(btn).click();}});enterTo("historySearch","historyFind");enterTo("assistantName","rename");enterTo("organizeDir","organizePreview");const enterSendBox=document.getElementById("enterSend");enterSendBox.checked=localStorage.getItem("cai-enter-send")!=="0";enterSendBox.onchange=()=>localStorage.setItem("cai-enter-send",enterSendBox.checked?"1":"0");document.getElementById("freePrompt").addEventListener("keydown",e=>{if(e.key!=="Enter"||e.isComposing)return;if(e.ctrlKey||e.metaKey||(enterSendBox.checked&&!e.shiftKey)){e.preventDefault();document.getElementById("freeRun").click();}});'
    + '</script>'
    + '<button type="button" id="floatingSummon" aria-label="Gọi CAI" style="position:fixed;right:1rem;bottom:1rem;z-index:9;font-size:1.2rem;padding:1rem 1.3rem;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.35)" onclick="document.getElementById(\'mic\').scrollIntoView({behavior:\'smooth\'});document.getElementById(\'mic\').focus()">Ê CAI</button>'
    + '<script>(function(){var main=document.querySelector("main");var h1=main.querySelector("h1");var secs=Array.from(main.querySelectorAll(":scope > section"));var defs=[["giao-viec","Trò chuyện","💬","Trò chuyện nhẹ nhàng, hoặc giao nhiệm vụ theo hàng."],["viec-cua-toi","Nhiệm vụ của tôi","☰","Nhiệm vụ đã gửi, kết quả và nhiệm vụ đang dở."],["doc-truyen","Nghe truyện","📖","Thêm sách, bấm vào truyện là nghe tiếp ngay."],["cai-dat","Cài đặt","⚙","Giọng, giao diện và quyền của bạn."],["nang-cao","Nâng cao","🛠","Dịch vụ AI, khóa kết nối và chi tiết kỹ thuật. Chỉ mở khi bạn cần."],["tro-giup","Trợ giúp","?","Hướng dẫn từng bước và báo lỗi."]];var nav=document.createElement("nav");nav.id="appNav";nav.setAttribute("aria-label","Menu CAI");nav.appendChild(h1);var sub=document.createElement("p");sub.className="brandSub";sub.textContent="Miễn phí · không tự trừ tiền";nav.appendChild(sub);var wrap=document.createElement("div");wrap.id="screens";var screens={};var navGroups={"giao-viec":"Dùng hằng ngày","cai-dat":"Cài đặt và trợ giúp"};defs.forEach(function(d){if(d[0]==="cai-dat"){var sp=document.createElement("div");sp.className="navSpacer";nav.appendChild(sp);}if(d[0]==="nang-cao"){var sep=document.createElement("hr");sep.className="navSep";nav.appendChild(sep);}if(navGroups[d[0]]){var gl=document.createElement("p");gl.className="navGroup";gl.textContent=navGroups[d[0]];nav.appendChild(gl);}var b=document.createElement("button");b.type="button";b.dataset.screen=d[0];var ic=document.createElement("span");ic.setAttribute("aria-hidden","true");ic.textContent=d[2];b.appendChild(ic);b.appendChild(document.createTextNode(d[1]));b.addEventListener("click",function(){show(d[0]);});nav.appendChild(b);var sc=document.createElement("div");sc.className="screen";sc.id="screen-"+d[0];sc.hidden=true;var head=document.createElement("div");head.className="screenHead";var hh=document.createElement("h2");hh.textContent=d[1];var pp=document.createElement("p");pp.textContent=d[3];head.appendChild(hh);head.appendChild(pp);sc.appendChild(head);wrap.appendChild(sc);screens[d[0]]=sc;});var foot=document.createElement("p");foot.className="navFoot";foot.textContent="Đóng cửa sổ, CAI vẫn chạy ngầm ở khay hệ thống.";nav.appendChild(foot);function where(el){var id=el.id||"";var t=(el.querySelector("h2")||{}).textContent||el.getAttribute("aria-label")||"";if(id==="giao-viec"||t.indexOf("Việc thường")===0)return"giao-viec";if(id==="bi-ket")return"tro-giup";if(id==="lich-su"||id==="viec-do"||id==="viec-lich"||t.indexOf("Việc mẫu")===0)return"viec-cua-toi";if(id==="giong-cai-dat"||id==="ca-nhan-hoa"||id==="goi-cai")return"cai-dat";if(id==="dich-vu-mien-phi"||id==="api-tra-phi"||id==="tu-hoc"||id==="sap-xep"||id==="keyEntry"||id==="ocr-doc-chu")return"nang-cao";if(id==="may-cua-toi"||id==="tai-nguyen"||id==="tu-bao-loi"||id==="tu-dang-nhap")return"nang-cao";if(id==="mac-dinh-theo-mang")return"cai-dat";if(id==="bat-dau"||t.indexOf("Dễ nhìn")===0)return"cai-dat";return"tro-giup";}var storyBox=document.getElementById("storyCast");var readBar0=document.getElementById("vieneuReadBar");var voiceEls={};["voiceRegion","voiceGender","voiceRate","ttsEngine","voicePreview"].forEach(function(id){voiceEls[id]=document.getElementById(id);});secs.forEach(function(el){screens[where(el)].appendChild(el);});if(storyBox)screens["doc-truyen"].appendChild(storyBox);var readBar=readBar0;if(readBar&&storyBox)storyBox.parentNode.insertBefore(readBar,storyBox);if(storyBox){storyBox.classList.add("card");var sv=document.createElement("section");sv.className="card";sv.id="story-voice";sv.innerHTML=\'<h2>Giọng đọc truyện</h2><p><small>Đổi giọng ngay tại đây, không cần vào Nâng cao.</small></p><label>Giọng miền: <select id=storyVoiceRegion aria-label="Giọng đọc truyện miền Bắc Trung Nam"><option value=bac>Bắc</option><option value=trung>Trung</option><option value=nam>Nam</option></select></label> <label>Giọng nam/nữ: <select id=storyVoiceGender aria-label="Giọng đọc truyện nam hoặc nữ"><option value=female>Nữ</option><option value=male>Nam</option></select></label> <label>Tốc độ <input id=storyVoiceRate aria-label="Tốc độ đọc truyện" type=range min=0.7 max=1.5 step=0.1 value=1></label> <label>Bộ đọc ngoại tuyến: <select id=storyTtsEngine aria-label="Bộ đọc ngoại tuyến cho truyện"><option value=vivut>Nhanh nhẹ (ViVút) — mặc định</option><option value=donglao>Cân bằng (DongLao)</option><option value=vieneu>Giọng ba miền (VieNeu)</option></select></label> <button type=button id=storyVoicePreview>Nghe thử giọng</button>\';screens["doc-truyen"].insertBefore(sv,storyBox);var syncing=false;[["storyVoiceRegion","voiceRegion"],["storyVoiceGender","voiceGender"],["storyVoiceRate","voiceRate"],["storyTtsEngine","ttsEngine"]].forEach(function(pair){var a=sv.querySelector("#"+pair[0]),b=voiceEls[pair[1]];if(!a||!b)return;a.value=b.value;a.addEventListener("change",function(){if(syncing)return;syncing=true;b.value=a.value;b.dispatchEvent(new Event("change",{bubbles:true}));syncing=false;});b.addEventListener("change",function(){if(syncing)return;syncing=true;a.value=b.value;syncing=false;});});var sp=document.getElementById("storyVoicePreview");if(sp)sp.addEventListener("click",function(){var vp=voiceEls["voicePreview"];if(vp)vp.click();});}if(storyBox){var grab=function(id){return document.getElementById(id)||storyBox.querySelector("#"+id);};var lab=function(id){var e=grab(id);return e?(e.closest("label")||e):null;};var zone=function(id,title){var z=document.createElement("section");z.className="card storyZone";z.id=id;var h=document.createElement("h3");h.textContent=title;z.appendChild(h);screens["doc-truyen"].appendChild(z);return z;};var put=function(z,el){if(el)z.appendChild(el);};var zResume=zone("story-zone-resume","Nghe tiếp");var emptyRead=document.createElement("p");emptyRead.className="emptyHint";emptyRead.textContent="Chưa có truyện đang đọc. Thêm sách ở dưới để bắt đầu.";zResume.appendChild(emptyRead);put(zResume,grab("storyResume"));put(zResume,grab("storyNotice"));var zLib=zone("story-zone-library","Thư viện của bạn");var libBox=grab("storyLibrary");if(libBox&&libBox.parentNode)put(zLib,libBox.parentNode);var zAdd=zone("story-zone-add","Thêm truyện");put(zAdd,lab("storyFile"));put(zAdd,grab("storyAddRow"));put(zAdd,lab("storyUrl"));put(zAdd,grab("storyUrlBtn"));put(zAdd,grab("storySample"));put(zAdd,lab("storyJina"));put(zAdd,grab("storyJinaNote"));var paste=document.createElement("details");var ps=document.createElement("summary");ps.textContent="Dán nội dung truyện";paste.appendChild(ps);put(paste,grab("storyText"));zAdd.appendChild(paste);put(zAdd,lab("storyCoverOnline"));var zChap=zone("story-zone-chapters","Chương");put(zChap,lab("storyToc"));put(zChap,grab("storyTocGo"));put(zChap,lab("storySearch"));put(zChap,grab("storySearchBtn"));put(zChap,grab("storySearchResults"));put(zChap,grab("storyBookmark"));put(zChap,grab("storyBookmarks"));var zRead=zone("story-zone-reading","Trang đọc");put(zRead,grab("storyNow"));put(zRead,grab("storyRead"));put(zRead,grab("vieneuReadBar"));put(zRead,grab("storyReport"));var zCast=zone("story-zone-cast","Phân vai nhân vật");put(zCast,grab("storyParse"));put(zCast,grab("storyCastTable"));Array.from(storyBox.querySelectorAll("p")).forEach(function(el){if(el.textContent.indexOf("DiceBear")>=0)put(zCast,el);});var svEl=screens["doc-truyen"].querySelector("#story-voice");if(svEl)screens["doc-truyen"].appendChild(svEl);storyBox.remove();}secs.forEach(function(el){var t=(el.querySelector("h2")||{}).textContent||"";if(t.indexOf("Việc thường")===0)screens["giao-viec"].appendChild(el);});var screenOrder={"giao-viec":["giao-viec"],"viec-cua-toi":["viec-lich","viec-do","lich-su"],"cai-dat":["bat-dau","giong-cai-dat","ca-nhan-hoa","goi-cai"],"nang-cao":["may-cua-toi","tai-nguyen","dich-vu-mien-phi","api-tra-phi","keyEntry","tu-hoc","sap-xep","ocr-doc-chu","tu-dang-nhap","tu-bao-loi"],"tro-giup":["tro-giup","ho-tro","bi-ket"]};function secRank(screenId,el){var list=screenOrder[screenId]||[];var i=list.indexOf(el.id||"");if(i>=0)return i;var t=(el.querySelector("h2")||{}).textContent||"";if(el.classList.contains("step"))return 90;if(t.indexOf("Dễ nhìn")===0)return 3.5;if(t.indexOf("Việc mẫu thật")===0)return 9;if(t.indexOf("Việc mẫu")===0)return 80;if(t.indexOf("Việc thường")===0)return 1;return 50;}Object.keys(screenOrder).forEach(function(sid){var sc=screens[sid];if(!sc)return;Array.from(sc.querySelectorAll(":scope > section")).sort(function(a,b){return secRank(sid,a)-secRank(sid,b);}).forEach(function(el){sc.appendChild(el);});});var advGroups={"bat-dau":"Quyền của bạn","giong-cai-dat":"Giọng và giao diện","dich-vu-mien-phi":"Dịch vụ AI và khóa kết nối","tu-hoc":"Học và báo lỗi"};["cai-dat","nang-cao"].forEach(function(sid){var lastGroup="";Array.from(screens[sid].querySelectorAll(":scope > section")).forEach(function(sec){var g=advGroups[sec.id||""];if(g&&g!==lastGroup){lastGroup=g;var gh=document.createElement("h3");gh.className="groupHead";gh.textContent=g;screens[sid].insertBefore(gh,sec);}});});main.appendChild(nav);main.appendChild(wrap);function show(id){if(id==="cong-cu"){try{history.replaceState(null,"","#cong-cu");}catch(e){}return;}if(id==="may-cua-toi"||id==="nang-cao-may"){try{history.replaceState(null,"","#cong-cu");}catch(e){}return;}if(id.indexOf("nang-cao-")===0){var _t=id.slice(9);id="nang-cao";setTimeout(function(){if(window.caiShowAdvTab)window.caiShowAdvTab(_t);},0);}if(!screens[id])id="giao-viec";Object.keys(screens).forEach(function(k){screens[k].hidden=k!==id;});nav.querySelectorAll("button").forEach(function(b){b.classList.toggle("active",b.dataset.screen===id);b.setAttribute("aria-current",b.dataset.screen===id?"page":"false");});try{history.replaceState(null,"","#"+id);}catch(e){}window.scrollTo(0,0);var _ab=nav.querySelector("button.active");if(_ab&&window.innerWidth<=700)_ab.scrollIntoView({block:"nearest",inline:"center"});}window.caiShowScreen=show;var start=(location.hash||"").slice(1);show(start||"giao-viec");["cai-dat","nang-cao"].forEach(function(sid){Array.from(screens[sid].querySelectorAll(":scope > section")).forEach(function(sec,i){if(sec.id==="bat-dau")return;var h=sec.querySelector("h2");if(!h)return;var key="cai-adv-"+(sec.id||("muc-"+i));var body=document.createElement("div");body.className="advBody";body.id=key+"-body";Array.from(sec.childNodes).forEach(function(n){if(n!==h)body.appendChild(n);});var btn=document.createElement("button");btn.type="button";btn.className="advToggle";btn.setAttribute("aria-controls",body.id);h.hidden=true;function draw(open){body.hidden=!open;btn.setAttribute("aria-expanded",open?"true":"false");btn.setAttribute("aria-label",(open?"Thu gọn: ":"Xem thêm: ")+h.textContent);btn.textContent=h.textContent+(open?"  ▾":"  ▸");}var open=false;try{open=localStorage.getItem(key)==="1";}catch(e){}draw(open);btn.addEventListener("click",function(){open=!open;draw(open);try{localStorage.setItem(key,open?"1":"0");}catch(e){}});sec.appendChild(btn);sec.appendChild(body);});});var opt=document.getElementById("optionsToggle");if(opt)opt.addEventListener("click",function(){show("cai-dat");var v=document.getElementById("giong-cai-dat");if(v){var b=v.querySelector(".advToggle");if(b&&b.getAttribute("aria-expanded")!=="true")b.click();v.scrollIntoView({behavior:"smooth",block:"start"});}});var summon=document.getElementById("floatingSummon");if(summon)summon.addEventListener("click",function(){show("giao-viec");setTimeout(function(){document.getElementById("mic").focus();},50);});document.querySelectorAll(".task").forEach(function(b){b.addEventListener("click",function(){show("viec-cua-toi");});});var steps=Array.from(screens["tro-giup"].querySelectorAll(".step"));if(steps.length){var idx=0;var bar=document.createElement("div");bar.className="stepNav";var prev=document.createElement("button");prev.type="button";prev.textContent="← Bước trước";var count=document.createElement("span");var next=document.createElement("button");next.type="button";next.textContent="Bước tiếp →";bar.append(prev,count,next);steps[0].parentNode.insertBefore(bar,steps[0]);var draw=function(){steps.forEach(function(el,i){el.hidden=i!==idx;});count.textContent="Hướng dẫn bắt đầu · bước "+(idx+1)+"/"+steps.length;prev.disabled=idx===0;next.disabled=idx===steps.length-1;};prev.addEventListener("click",function(){idx=Math.max(0,idx-1);draw();});next.addEventListener("click",function(){idx=Math.min(steps.length-1,idx+1);draw();});draw();}setTimeout(function(){var m=document.getElementById("consentMsg");if(m&&m.textContent.indexOf("Chưa cấp quyền")===0&&!location.hash)show("cai-dat");},1600);})();</script>'
    + '<script>(function(){var zr=document.getElementById("story-zone-reading");if(zr){var bar=document.createElement("div");bar.className="storyReadBar";bar.id="storyReadBar";bar.innerHTML=\'<button type="button" id="storyPrevChap">Chương trước</button><button type="button" id="storyNextChap">Chương sau</button><button type="button" id="storyFontDown" aria-label="Chữ nhỏ hơn">A-</button><button type="button" id="storyFontUp" aria-label="Chữ lớn hơn">A+</button><button type="button" id="storyThemeBtn">Nền: Sáng</button><button type="button" id="storyMarkBtn">Đánh dấu</button><button type="button" id="storyAaBtn" aria-haspopup="dialog">Aa Cài đặt đọc</button>\';zr.insertBefore(bar,zr.children[1]||null);var now=document.getElementById("storyNow");var size=Number(localStorage.getItem("cai-story-font")||19);var applySize=function(){if(now)now.style.fontSize=size+"px";localStorage.setItem("cai-story-font",String(size));};applySize();document.getElementById("storyFontDown").onclick=function(){size=Math.max(15,size-1);applySize();};document.getElementById("storyFontUp").onclick=function(){size=Math.min(28,size+1);applySize();};var themes=[["","Sáng"],["sepia","Sepia"],["readDark","Tối"]];var ti=0;document.getElementById("storyThemeBtn").onclick=function(){ti=(ti+1)%3;zr.classList.remove("sepia","readDark");if(themes[ti][0])zr.classList.add(themes[ti][0]);this.textContent="Nền: "+themes[ti][1];};var jump=function(dir){var toc=document.getElementById("storyToc");if(!toc||!toc.options.length)return;var i=Math.min(toc.options.length-1,Math.max(0,toc.selectedIndex+dir));toc.selectedIndex=i;var go=document.getElementById("storyTocGo");if(go)go.click();};document.getElementById("storyPrevChap").onclick=function(){jump(-1);};document.getElementById("storyNextChap").onclick=function(){jump(1);};document.getElementById("storyMarkBtn").onclick=function(){var b=document.getElementById("storyBookmark");if(b)b.click();};if(now)now.addEventListener("click",function(){bar.hidden=!bar.hidden;var rb=document.getElementById("vieneuReadBar");if(rb&&!rb.hidden)rb.style.display=bar.hidden?"none":"";else if(rb)rb.style.display="";});}["story-zone-chapters","story-zone-cast","story-voice"].forEach(function(id){var z=document.getElementById(id);if(!z||z.dataset.folded)return;z.dataset.folded="1";var h=z.querySelector("h3,h2");var d=document.createElement("details");d.className="storyFold";var sm=document.createElement("summary");sm.textContent=h?h.textContent:id;if(h)h.remove();d.appendChild(sm);while(z.firstChild)d.appendChild(z.firstChild);z.appendChild(d);});var sheet=document.createElement("div");sheet.className="storySheet";sheet.id="storySheet";sheet.setAttribute("role","dialog");sheet.setAttribute("aria-label","Cài đặt đọc sách");sheet.hidden=true; sheet.innerHTML=\'<h3>Cài đặt đọc</h3><div id="storySheetPreview">Chữ mẫu để xem trước. Đổi cỡ chữ, giãn dòng, lề và nền, chữ đổi ngay tại đây.</div>\' +\'<div class="row"><span>Cỡ chữ</span><button type="button" id="ssFontDown">A-</button><input type="range" id="ssFont" min="15" max="28" step="1" aria-label="Cỡ chữ"><button type="button" id="ssFontUp">A+</button></div>\' +\'<div class="row"><span>Giãn dòng</span><input type="range" id="ssLine" min="14" max="22" step="1" aria-label="Giãn dòng"></div>\' +\'<div class="row"><span>Lề trang</span><input type="range" id="ssMargin" min="0" max="40" step="4" aria-label="Lề trang"></div>\' +\'<div class="row"><span>Nền</span><button type="button" class="sw" data-ss-theme="" style="background:#ffffff" aria-label="Nền trắng"></button><button type="button" class="sw" data-ss-theme="sepia" style="background:#f4ecd8" aria-label="Nền vàng giấy"></button><button type="button" class="sw" data-ss-theme="readDark" style="background:#141a17" aria-label="Nền tối"></button></div>\' +\'<div class="row"><span>Kiểu chữ</span><select id="ssFamily" aria-label="Kiểu chữ đọc sách"><option value="Georgia,serif">Chữ sách (Georgia)</option><option value="serif">Serif</option><option value="system-ui,sans-serif">Không chân</option></select></div>\' +\'<h3>Nghe</h3><div class="row"><span>Tốc độ nghe</span><select id="ssSpeed" aria-label="Tốc độ nghe truyện"><option value="0.8">Chậm</option><option value="1">Vừa</option><option value="1.3">Nhanh</option><option value="1.5">1.5x</option></select><button type="button" id="ssVoiceBtn">Giọng và phân vai</button></div>\' +\'<div class="row"><button type="button" id="ssReset">Đặt lại mặc định</button><button type="button" id="ssClose">Đóng</button></div>\'; document.body.appendChild(sheet); var ssDef={font:19,line:18,margin:8,theme:"",family:"Georgia,serif"}; var ss=Object.assign({},ssDef,JSON.parse(localStorage.getItem("cai-story-read-settings")||"{}")); var ssApply=function(){localStorage.setItem("cai-story-read-settings",JSON.stringify(ss));var now2=document.getElementById("storyNow");var pv=document.getElementById("storySheetPreview");[now2,pv].forEach(function(el){if(!el)return;el.style.fontSize=ss.font+"px";el.style.lineHeight=(ss.line/10);el.style.fontFamily=ss.family;el.style.paddingLeft=ss.margin+"px";el.style.paddingRight=ss.margin+"px";});var z=document.getElementById("story-zone-reading");if(z){z.classList.remove("sepia","readDark");if(ss.theme)z.classList.add(ss.theme);}if(pv){pv.style.background=ss.theme==="sepia"?"#f4ecd8":ss.theme==="readDark"?"#141a17":"#ffffff";pv.style.color=ss.theme==="readDark"?"#e8efec":"#1a1d1c";}document.getElementById("ssFont").value=ss.font;document.getElementById("ssLine").value=ss.line;document.getElementById("ssMargin").value=ss.margin;document.getElementById("ssFamily").value=ss.family;sheet.querySelectorAll(".sw").forEach(function(b){b.classList.toggle("on",b.dataset.ssTheme===ss.theme);});}; document.getElementById("ssFont").oninput=function(){ss.font=Number(this.value);ssApply();}; document.getElementById("ssLine").oninput=function(){ss.line=Number(this.value);ssApply();}; document.getElementById("ssMargin").oninput=function(){ss.margin=Number(this.value);ssApply();}; document.getElementById("ssFamily").onchange=function(){ss.family=this.value;ssApply();}; document.getElementById("ssFontDown").onclick=function(){ss.font=Math.max(15,ss.font-1);ssApply();}; document.getElementById("ssFontUp").onclick=function(){ss.font=Math.min(28,ss.font+1);ssApply();}; sheet.querySelectorAll(".sw").forEach(function(b){b.onclick=function(){ss.theme=b.dataset.ssTheme;ssApply();};}); document.getElementById("ssReset").onclick=function(){ss=Object.assign({},ssDef);ssApply();}; var ssSpeed=document.getElementById("ssSpeed");var vSpeed=document.getElementById("vieneuSpeed");if(vSpeed)ssSpeed.value=vSpeed.value; ssSpeed.onchange=function(){if(vSpeed)vSpeed.value=ssSpeed.value;}; document.getElementById("ssVoiceBtn").onclick=function(){sheet.hidden=true;var z=document.getElementById("story-voice");if(z){var d=z.querySelector("details");if(d)d.open=true;z.scrollIntoView({behavior:"smooth"});}}; document.getElementById("ssClose").onclick=function(){sheet.hidden=true;var z=document.getElementById("story-zone-reading");if(z)z.scrollIntoView({block:"start"});}; var aa=document.getElementById("storyAaBtn");if(aa)aa.onclick=function(){sheet.hidden=!sheet.hidden;if(!sheet.hidden)ssApply();}; ssApply(); var lib=document.getElementById("storyLibrary");if(lib)lib.addEventListener("click",function(e){if(e.target.tagName==="IMG"){var card=e.target.closest(".attachChip");var btn=card&&Array.from(card.querySelectorAll("button")).find(function(b){return b.textContent==="Mở đọc";});if(btn)btn.click();}});})();</script>'
    + '<script>(function(){var sc=document.getElementById("screen-nang-cao");if(!sc)return;var tabs=[["dich-vu","Dịch vụ AI và khóa",["dich-vu-mien-phi","api-tra-phi","keyEntry"]],["tu-hoc","Tự học",["tu-hoc"]],["dang-nhap","Tự đăng nhập",["tu-dang-nhap"]],["bao-loi","Báo lỗi và dữ liệu",["tu-bao-loi"]]];var bar=document.createElement("div");bar.className="advTabs";bar.setAttribute("role","tablist");bar.setAttribute("aria-label","Nhóm trong Nâng cao");var head=sc.querySelector(".screenHead");sc.insertBefore(bar,head?head.nextSibling:sc.firstChild);var btns={};function showTab(id){if(!tabs.some(function(t){return t[0]===id;}))id="dich-vu";localStorage.setItem("cai-adv-tab",id);tabs.forEach(function(t){var on=t[0]===id;btns[t[0]].setAttribute("aria-selected",on?"true":"false");btns[t[0]].tabIndex=on?0:-1;t[2].forEach(function(sid){var el=document.getElementById(sid);if(el)el.hidden=!on;});if(on&&t[2].length===1){var el1=document.getElementById(t[2][0]);if(el1){var bd=el1.querySelector(".advBody");if(bd)bd.hidden=false;var tg=el1.querySelector(".advToggle");if(tg)tg.hidden=true;}}});sc.querySelectorAll(".groupHead").forEach(function(g){g.hidden=true;});}window.caiShowAdvTab=showTab;tabs.forEach(function(t,i){var b=document.createElement("button");b.type="button";b.className="advTab";b.id="advTab-"+t[0];b.setAttribute("role","tab");b.textContent=t[1];b.onclick=function(){showTab(t[0]);};b.onkeydown=function(e){var d=e.key==="ArrowRight"?1:e.key==="ArrowLeft"?-1:0;if(!d)return;e.preventDefault();var n=tabs[(i+d+tabs.length)%tabs.length];showTab(n[0]);btns[n[0]].focus();};btns[t[0]]=b;bar.appendChild(b);});var startTab=localStorage.getItem("cai-adv-tab")||"dich-vu";var h=(location.hash||"").slice(1);if(h.indexOf("nang-cao-")===0)startTab=h.slice(9);showTab(startTab);var machineLoaded=false;function card(title,value,pct,note){var d=document.createElement("div");d.className="machineCard";var b=document.createElement("b");b.textContent=title;var v=document.createElement("div");v.textContent=value;d.append(b,v);if(pct!=null){var bar2=document.createElement("div");bar2.className="machineBar";var i=document.createElement("i");i.style.width=Math.max(0,Math.min(100,pct))+"%";bar2.appendChild(i);d.appendChild(bar2);}var n=document.createElement("small");n.textContent=note;d.appendChild(n);return d;}window.caiLoadMachine=function(){return loadMachine();};function loadMachine(){if(machineLoaded)return;machineLoaded=true;Promise.all([fetch("/api/machine").then(function(r){return r.json();}).catch(function(){return null;}),fetch("/api/resources").then(function(r){return r.json();}).catch(function(){return null;})]).then(function(rs){var m=rs[0],r=rs[1];var sum=document.getElementById("machineSummary"),cards=document.getElementById("machineCards"),todo=document.getElementById("machineTodo");if(!sum)return;var bad=(m&&m.findings||[]).filter(function(f){return !f.ok;});sum.textContent=bad.length?("Cần chú ý: "+bad.map(function(f){return f.title.toLowerCase();}).join(", ")+"."):"Máy đang ổn theo số đo hiện tại.";if(cards&&r&&r.machine){cards.innerHTML="";var cpu=r.machine.cpu,ram=r.machine.ram,disk=r.machine.disk,net=r.machine.network;cards.appendChild(card("CPU",cpu.percent==null?"Không đo được":cpu.percent+"%",cpu.percent,"Đo thật trên máy này"));cards.appendChild(card("Bộ nhớ (RAM)",ram.used_percent==null?"Không đo được":ram.used_percent+"%",ram.used_percent,"Đo thật trên máy này"));var diskPct=disk.used_percent!=null?disk.used_percent:(m&&m.probes&&m.probes.diskFreeGb!=null?null:null);cards.appendChild(card("Ổ đĩa",m&&m.probes&&m.probes.diskFreeGb!=null?("Còn trống "+m.probes.diskFreeGb+" GB"):"Không đo được",diskPct,"Đo thật trên máy này"));cards.appendChild(card("Mạng",net.rx_bytes_per_s==null?"Không đo được":("Tải xuống "+Math.round(net.rx_bytes_per_s/1024)+" KB/giây"),null,"Đo thật trên máy này"));if(r.cai_processes)cards.appendChild(card("CAI đang dùng",r.cai_processes.total_cpu_percent+"% CPU",r.cai_processes.total_cpu_percent,"Phần CAI chiếm trên máy"));}if(todo){todo.innerHTML="";if(!bad.length){var p=document.createElement("p");p.textContent="Chưa có việc nào cần làm theo số đo hiện tại. CAI không tự xóa hay tắt gì trên máy bạn.";todo.appendChild(p);}bad.forEach(function(f){var p=document.createElement("p");p.textContent=f.title+": "+(f.fix||"")+" CAI chỉ đề xuất, chưa tự làm gì; bạn xem trước rồi mới quyết.";todo.appendChild(p);});}});} })();</script>'
    + '<script>(function(){var pill=document.createElement("div");pill.id="autoSaveState";pill.setAttribute("role","status");pill.hidden=true;document.body.appendChild(pill);var lastRetry=null;function show(t,retry){pill.hidden=false;pill.textContent=t;if(retry){var b=document.createElement("button");b.type="button";b.textContent="Thử lại";b.onclick=function(){if(lastRetry)lastRetry();};pill.appendChild(b);}clearTimeout(show._t);if(!retry)show._t=setTimeout(function(){pill.hidden=true;},2600);}window.caiAutoSaveShow=show;function trigger(btnId,validate){var btn=document.getElementById(btnId);if(!btn)return;if(validate&&!validate())return;show("Đang lưu…");lastRetry=function(){trigger(btnId,validate);};btn.click();setTimeout(function(){show("Đã lưu");},900);}function on(id,ev,fn){var el=document.getElementById(id);if(el)el.addEventListener(ev,fn);}function debounce(fn){var t;return function(){clearTimeout(t);t=setTimeout(fn,800);};}["personality","banter","voiceRegion","voiceGender","voiceEngine","speak"].forEach(function(id){on(id,"change",function(){trigger("savePersonality");});});on("voiceRate","change",function(){trigger("savePersonality");});on("rsiMode","change",function(){trigger("rsiSaveMode");});var ipValid=function(){var cc=document.getElementById("ipLocaleCountryCode").value.trim();var tz=document.getElementById("ipLocaleTimezone").value.trim();var lang=document.getElementById("ipLocaleLanguage").value.trim();if(cc&&!/^[A-Za-z]{2}$/.test(cc)){show("Chưa lưu: mã nước phải đúng 2 chữ, bản cũ vẫn giữ.",true);return false;}if(tz&&tz.indexOf("/")<0&&tz!=="UTC"){show("Chưa lưu: múi giờ dạng Asia/Ho_Chi_Minh, bản cũ vẫn giữ.",true);return false;}if(lang&&!/^[A-Za-z-]{2,8}$/.test(lang)){show("Chưa lưu: ngôn ngữ chưa đúng, bản cũ vẫn giữ.",true);return false;}return true;};var ipSave=debounce(function(){trigger("ipLocaleSave",ipValid);});["ipLocaleCountry","ipLocaleCountryCode","ipLocaleTimezone","ipLocaleLanguage"].forEach(function(id){on(id,"input",ipSave);on(id,"blur",ipSave);});on("ipLocaleEnabled","change",function(){trigger("ipLocaleSave",ipValid);});on("sentryEnabled","change",function(){var dsn=document.getElementById("sentryDsn");if(dsn&&dsn.value.trim()){show("Mã DSN cần bấm Lưu mã để tránh lưu dở.",true);return;}trigger("sentrySave");});["upBaseUrl","upModel","upCap","upPriceIn","upPriceOut","upPriority","upAck","upEnabled"].forEach(function(id){var save=debounce(function(){var k=document.getElementById("upKey");if(k&&k.value.trim()){show("Khóa cần bấm Lưu khóa để tránh lưu dở.",true);return;}var cap=Number(document.getElementById("upCap").value||0);if(cap<0){show("Chưa lưu: trần chi phí không được âm, bản cũ vẫn giữ.",true);return;}trigger("upSave");});on(id,"change",save);on(id,"input",save);});on("assistantName","input",debounce(function(){var name=document.getElementById("assistantName").value.trim();if(!name){show("Chưa lưu: tên trống, tên cũ vẫn giữ.",true);return;}show("Đang lưu…");lastRetry=function(){document.getElementById("assistantName").dispatchEvent(new Event("input"));};fetch("/api/personality",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action:"rename",name:name})}).then(function(r){return r.json();}).then(function(r){show(r&&r.ok===false?"Chưa lưu được, tên cũ vẫn giữ.":"Đã lưu",r&&r.ok===false);}).catch(function(){show("Chưa lưu được, tên cũ vẫn giữ.",true);});}));["rsiSaveMode","ipLocaleSave","savePersonality"].forEach(function(id){var b=document.getElementById(id);if(b)b.hidden=true;});var up=document.getElementById("upSave");if(up)up.textContent="Lưu khóa";var se=document.getElementById("sentrySave");if(se)se.textContent="Lưu mã DSN";var origFetch=window.fetch;window.fetch=function(){var args=arguments;return origFetch.apply(this,args).then(function(r){var u=String(args[0]||"");if(u.indexOf("/api/")===0&&args[1]&&args[1].method==="POST"&&!r.ok)show("Chưa lưu được, bản cũ vẫn giữ.",true);return r;}).catch(function(e){var u=String(args[0]||"");if(u.indexOf("/api/")===0)show("Chưa lưu được, bản cũ vẫn giữ.",true);throw e;});};})();</script>'
    + '<script>(function(){var hb=document.getElementById("handsBtn"),mic=document.getElementById("mic");if(hb&&mic&&mic.parentNode)mic.parentNode.insertBefore(hb,mic);})();</script>'
    + '<script>(function(){var bar=document.createElement("div");bar.id="storyFloat";bar.hidden=true;bar.setAttribute("role","region");bar.setAttribute("aria-label","Đang nghe truyện");bar.innerHTML=\'<span aria-hidden="true">📖</span><span class="sfTitle" id="sfTitle">Truyện</span><button type="button" id="sfPrevSeg" aria-label="Câu trước" title="Câu trước">⏮</button><button type="button" id="sfPlay" aria-label="Nghe truyện" title="Phát hoặc tạm dừng">▶</button><button type="button" id="sfNextSeg" aria-label="Câu sau" title="Câu sau">⏭</button><button type="button" id="sfExpand" aria-label="Giọng và phân vai" title="Giọng và phân vai">🎙</button><button type="button" id="sfClose" aria-label="Đóng thanh nghe" title="Đóng thanh nghe">✕</button>\';document.body.appendChild(bar);var userPaused=false,ducked=false;window.__storyUserPaused=function(){return userPaused;};function readBar(){return document.getElementById("vieneuReadBar");}function playing(){var p=window.caiStoryPlayer;return !!(p&&(p.state==="playing"||p.state==="paused"));}function pausedNow(){var p=window.caiStoryPlayer;return !!(p&&p.state==="paused");}function opened(){return window.__caiStoryOpened&&!window.__caiStoryFloatClosed&&(window.caiStory||{}).segments&&window.caiStory.segments.length;}function sync(){var on=playing()||opened();bar.hidden=!on;document.body.classList.toggle("storyPlaying",!!on);if(on){var S=window.caiStory||{};var seg=(S.segments||[])[S.resumeIndex||0];document.getElementById("sfTitle").textContent=ducked?"Tạm dừng vì có tiếng khác":((S.title||"Truyện")+(seg?" · Chương "+seg.chapter+" · Đoạn "+((S.resumeIndex||0)+1)+"/"+S.segments.length:""));document.getElementById("sfPlay").textContent=(!playing()||pausedNow())?"▶":"⏸";document.getElementById("sfPlay").setAttribute("aria-label",pausedNow()?"Nghe tiếp truyện":"Tạm dừng nghe truyện");}}window.caiStoryFloatSync=sync;setInterval(sync,700);document.getElementById("sfPlay").onclick=function(){userPaused=false;ducked=false;if(window.caiStoryToggle)window.caiStoryToggle();sync();};document.getElementById("sfClose").onclick=function(){userPaused=false;ducked=false;if(window.caiStoryCloseSession)window.caiStoryCloseSession();else{window.__caiStoryFloatClosed=true;var st=document.getElementById("vieneuStop");if(st)st.click();}bar.hidden=true;document.body.classList.remove("storyPlaying");};document.getElementById("sfPrevSeg").onclick=function(){var S=window.caiStory||{};if(window.caiStoryPlayFrom)window.caiStoryPlayFrom(Math.max(0,(S.resumeIndex||0)-1));};document.getElementById("sfNextSeg").onclick=function(){var S=window.caiStory||{};if(window.caiStoryPlayFrom)window.caiStoryPlayFrom(Math.min((S.segments||[]).length-1,(S.resumeIndex||0)+1));};document.getElementById("sfExpand").onclick=function(){if(window.caiShowScreen)window.caiShowScreen("doc-truyen");var cz=document.getElementById("story-zone-cast");if(cz){cz.hidden=false;var d=cz.querySelector("details");if(d)d.open=true;cz.scrollIntoView({behavior:"smooth"});}};bar.addEventListener("click",function(e){if(e.target.closest("button"))return;if(window.caiShowScreen)window.caiShowScreen("doc-truyen");var z=document.getElementById("story-zone-reading");if(z)z.scrollIntoView({behavior:"smooth"});});window.caiStoryDuck=function(on){if(on){if(playing()&&!pausedNow()&&!ducked){ducked=true;if(window.caiStoryPause)window.caiStoryPause();sync();}}else if(ducked){ducked=false;if(window.caiStoryResume)window.caiStoryResume();sync();}};var vp=document.getElementById("vieneuPause");if(vp)vp.addEventListener("click",function(){if(!ducked)userPaused=true;});var vr=document.getElementById("vieneuResume");if(vr)vr.addEventListener("click",function(){userPaused=false;});})();</script>'
    + '<script>(function(){var z=document.getElementById("story-zone-reading");if(z)z.hidden=true;var cz=document.getElementById("story-zone-cast");if(cz)cz.hidden=true;var bar=document.getElementById("storyReadBar");if(bar){var tocBtn=document.createElement("button");tocBtn.type="button";tocBtn.className="chipBtn";tocBtn.textContent="☰ Mục lục";tocBtn.onclick=function(){var d=document.querySelector("#story-zone-reading details.storyFold");if(d){d.open=true;d.scrollIntoView({behavior:"smooth"});}};bar.appendChild(tocBtn);var searchBtn=document.createElement("button");searchBtn.type="button";searchBtn.className="chipBtn";searchBtn.textContent="🔎 Tìm";bar.appendChild(searchBtn);var closeBtn=document.createElement("button");closeBtn.type="button";closeBtn.className="chipBtn";closeBtn.textContent="Đóng truyện";closeBtn.onclick=function(){if(z)z.hidden=true;if(cz)cz.hidden=true;var lib=document.getElementById("story-zone-library");if(lib)lib.scrollIntoView({behavior:"smooth"});};bar.appendChild(closeBtn);var box=document.createElement("div");box.id="storySearchBox";box.hidden=true;box.innerHTML=\'<label>Tìm trong truyện <input type="search" id="storySearchInput" aria-label="Tìm trong truyện" placeholder="Gõ chữ cần tìm"></label><div id="storySearchResults"></div>\';bar.after(box);searchBtn.onclick=function(){box.hidden=!box.hidden;if(!box.hidden)document.getElementById("storySearchInput").focus();};document.getElementById("storySearchInput").addEventListener("input",function(e){var q=e.target.value.trim().toLowerCase();var out=document.getElementById("storySearchResults");out.innerHTML="";if(q.length<2)return;var S=window.caiStory||{};var hits=(S.segments||[]).map(function(seg,i){return{seg:seg,i:i};}).filter(function(h){return h.seg.text.toLowerCase().includes(q);}).slice(0,20);if(!hits.length){out.textContent="Không thấy đoạn nào khớp.";return;}hits.forEach(function(h){var b=document.createElement("button");b.type="button";b.className="chipBtn";b.textContent="Chương "+h.seg.chapter+" · "+h.seg.text.slice(0,80)+"…";b.onclick=function(){S.resumeIndex=h.i;var now=document.getElementById("storyNow");if(now){now.innerHTML="";var mk=document.createElement("mark");mk.textContent="Chương "+h.seg.chapter+" · "+h.seg.text;now.appendChild(mk);}box.hidden=true;};out.appendChild(b);});});}})();</script>'
    + '<script>(function(){var mode=localStorage.getItem("cai-story-view")||"scroll";var page=0;function pages(){var S=window.caiStory||{};var _away=window.caiStoryFollow&&window.caiStoryFollow.playing&&!window.caiStoryFollow.on;var _idx=(_away&&window.__caiStoryUserSeg!=null)?window.__caiStoryUserSeg:(S.resumeIndex||0);var seg=(S.segments||[])[_idx];if(!seg)return[""];var t=seg.text;var out=[];for(var i=0;i<t.length;i+=900)out.push(t.slice(i,i+900));return out.length?out:[""];}function render(){document.body.classList.toggle("storyPaged",mode==="page");var nav=document.getElementById("storyPageNav");if(nav)nav.style.display=mode==="page"?"flex":"none";if(mode!=="page")return;var ps=pages();page=Math.max(0,Math.min(page,ps.length-1));var now=document.getElementById("storyNow");if(now){now.innerHTML="";var mk=document.createElement("mark");mk.textContent=ps[page];now.appendChild(mk);}var info=document.getElementById("storyPageInfo");if(info){var S=window.caiStory||{};var seg=(S.segments||[])[S.resumeIndex||0];info.textContent=(seg?"Chương "+seg.chapter+" · ":"")+"Trang "+(page+1)+"/"+ps.length+" · "+Math.round((page+1)/ps.length*100)+"%";}}window.caiStorySetView=function(m){mode=m;localStorage.setItem("cai-story-view",m);page=0;render();};window.caiStoryPage=function(d){if(window.__caiStoryUserSeg==null)window.__caiStoryUserSeg=(window.caiStory||{}).resumeIndex||0;page+=d;render();};var bar=document.getElementById("storyReadBar");if(bar){var nav=document.createElement("div");nav.id="storyPageNav";nav.style.cssText="display:none;gap:.5rem;align-items:center;justify-content:space-between;margin:.4rem 0";nav.innerHTML=\'<button type="button" class="chipBtn" id="storyPagePrev">‹ Trang trước</button><span id="storyPageInfo" role="status"></span><button type="button" class="chipBtn" id="storyPageNext">Trang sau ›</button>\';bar.after(nav);document.getElementById("storyPagePrev").onclick=function(){window.caiStoryPage(-1);};document.getElementById("storyPageNext").onclick=function(){window.caiStoryPage(1);};}var sheet=document.getElementById("storyAaSheet");if(sheet){var row=document.createElement("div");row.innerHTML=\'<strong>Kiểu xem:</strong> <button type="button" class="chipBtn" id="aaViewScroll">Cuộn</button> <button type="button" class="chipBtn" id="aaViewPage">Lật trang</button>\';sheet.appendChild(row);document.getElementById("aaViewScroll").onclick=function(){window.caiStorySetView("scroll");};document.getElementById("aaViewPage").onclick=function(){window.caiStorySetView("page");};}document.addEventListener("keydown",function(e){if(mode!=="page")return;var z=document.getElementById("story-zone-reading");if(!z||z.hidden)return;if(e.key==="ArrowRight"||e.key==="PageDown")window.caiStoryPage(1);if(e.key==="ArrowLeft"||e.key==="PageUp")window.caiStoryPage(-1);});var nowEl=document.getElementById("storyNow");if(nowEl)nowEl.addEventListener("click",function(e){if(mode!=="page")return;var r=nowEl.getBoundingClientRect();window.caiStoryPage(e.clientX>r.left+r.width/2?1:-1);});render();})();</script>'
    + '<script>(function(){var presets=[0.75,1,1.25,1.5,1.75,2,2.5,3];function fmt(v){return String(v).replace(".",",")+"x";}function apply(v){var S=window.caiStory||{};if(S.libraryId&&window.__caiStoryOpened)localStorage.setItem("cai-story-speed-"+S.libraryId,String(v));else localStorage.setItem("cai-story-speed",String(v));var st=window.caiVieneuState;if(st&&st.stretcher)st.stretcher.setSpeed(v);if(st&&st.htmlAudio){try{st.htmlAudio.preservesPitch=true;st.htmlAudio.playbackRate=v;}catch(e){}}var sl=document.getElementById("vieneuSpeed");if(sl){sl.value=String(v);sl.dispatchEvent(new Event("input",{bubbles:true}));sl.dispatchEvent(new Event("change",{bubbles:true}));}var b=document.getElementById("sfSpeed");if(b)b.textContent=fmt(v);document.querySelectorAll("[data-speed-preset]").forEach(function(x){x.setAttribute("aria-pressed",String(Number(x.dataset.speedPreset)===v));});}window.caiStorySetSpeed=apply;var sheet=document.getElementById("storyAaSheet");if(sheet){var row=document.createElement("div");row.innerHTML="<strong>Tốc độ đọc:</strong> ";presets.forEach(function(v){var b=document.createElement("button");b.type="button";b.className="chipBtn";b.dataset.speedPreset=String(v);b.textContent=fmt(v);b.onclick=function(){apply(v);};row.appendChild(b);});sheet.appendChild(row);}var bar=document.getElementById("storyFloat");if(bar){var sb=document.createElement("button");sb.type="button";sb.id="sfSpeed";sb.setAttribute("aria-label","Tốc độ đọc, bấm để đổi");sb.onclick=function(){var _S=window.caiStory||{};var cur=Number((_S.libraryId&&localStorage.getItem("cai-story-speed-"+_S.libraryId))||localStorage.getItem("cai-story-speed")||1);var i=presets.indexOf(cur);apply(presets[(i+1)%presets.length]);};bar.insertBefore(sb,document.getElementById("sfClose"));}apply(Number(localStorage.getItem("cai-story-speed")||1));})();</script>'
    + '<script>(function(){var lib=document.getElementById("storyLibrary");if(lib&&!document.getElementById("storyLibTools")){var tools=document.createElement("div");tools.className="storyLibTools";tools.id="storyLibTools";tools.innerHTML=\'<input type="search" id="storyLibSearch" aria-label="Tìm sách trong thư viện" placeholder="Tìm sách…"><select id="storyLibSort" aria-label="Sắp xếp thư viện"><option value="recent">Gần đây</option><option value="name">Tên A-Z</option></select><button type="button" class="chipBtn" id="storyLibView" aria-label="Chuyển lưới hoặc danh sách">Danh sách</button>\';lib.parentNode.insertBefore(tools,lib);var q=document.getElementById("storyLibSearch");q.addEventListener("input",function(){var v=q.value.trim().toLowerCase();lib.querySelectorAll(".attachChip").forEach(function(c){c.style.display=!v||c.textContent.toLowerCase().includes(v)?"":"none";});});document.getElementById("storyLibSort").addEventListener("change",function(e){var cards=Array.from(lib.querySelectorAll(".attachChip:not(.storyAddingCard)"));if(e.target.value==="name")cards.sort(function(a,b){return a.textContent.localeCompare(b.textContent,"vi");});cards.forEach(function(c){lib.appendChild(c);});});document.getElementById("storyLibView").onclick=function(){var on=lib.classList.toggle("listView");this.textContent=on?"Lưới bìa":"Danh sách";localStorage.setItem("cai-story-lib-view",on?"list":"grid");};if(localStorage.getItem("cai-story-lib-view")==="list"){lib.classList.add("listView");document.getElementById("storyLibView").textContent="Lưới bìa";}}var bar=document.getElementById("storyReadBar");var now=document.getElementById("storyNow");if(bar&&now){var timer=null;var arm=function(){clearTimeout(timer);timer=setTimeout(function(){var sheet=document.getElementById("storyAaSheet");if(sheet&&!sheet.hidden)return;if(bar.contains(document.activeElement))return;bar.hidden=true;},5000);};now.addEventListener("click",function(){if(!bar.hidden)arm();});bar.addEventListener("pointerdown",arm);}})();</script>'
    + "<style>/* WS1007 loc bo chi tiet thua, audio-first */\n#resultBox:not(.hasResult):not(:has(.chatRow)){display:none}\n#suggestRow{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;align-items:stretch}\n#suggestRow .suggestLabel{grid-column:1/-1}\n#suggestRow .suggestChip{white-space:normal;text-align:center;min-height:48px}\n.promptRow #attach{border-radius:50%;width:44px;height:44px;min-width:44px;padding:0;background:transparent;border:0;font-size:1.15rem}\n.micHint{color:#6b7a70}\n@media(max-width:700px){\n#appNav{display:flex;overflow:visible;-webkit-mask-image:none;mask-image:none}\n#appNav button{flex:1 1 0;min-width:0;white-space:normal;text-align:center;justify-content:center;font-size:.68rem;line-height:1.15;padding:.45rem .1rem;min-height:52px}\n#storyFloat{left:.5rem;right:.5rem;bottom:4.6rem;gap:.25rem;padding:.45rem .5rem}\n#storyFloat button{min-width:36px;min-height:40px}\n#storyFloat .sfTitle{font-size:.82rem}\n#sfSpeed{white-space:nowrap;padding:0 .45rem;border-radius:999px!important;font-size:.9rem}\n}\n.storyLibTools{flex-wrap:nowrap}\n.storyLibTools input[type=search]{flex:1 1 auto;min-width:0}\n.libSortSel{flex:0 1 auto;max-width:7.5rem;min-height:44px}\n.libIconBtn{flex:0 0 auto;min-width:44px;min-height:44px}\n#story-zone-resume .emptyHint{margin:0}\n#storyReadBar{position:sticky;top:0;z-index:30;background:var(--bg,#fff);padding:.35rem 0;display:flex;gap:.4rem;align-items:center;flex-wrap:nowrap;justify-content:flex-start;max-width:42rem;margin:.2rem auto .6rem}\n#storyReadBar button{min-height:44px;border-radius:999px;padding:.4rem .7rem;white-space:nowrap}\n#storyChapTitle{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}\n#storyPrevChap,#storyNextChap,#storyMarkBtn{display:none}\n#storyListen{max-width:42rem;margin:0 auto 1rem;text-align:center}\n.slTitle{font-size:1.25rem;font-weight:800}\n.slMeta,.slSpeaker{color:#5a6b60;margin:.2rem 0}\n.slControls{display:flex;gap:.7rem;justify-content:center;align-items:center;margin:.7rem 0}\n.slControls button{width:52px;height:52px;border-radius:50%;font-size:1.15rem}\n#slPlay{width:72px;height:72px;font-size:1.7rem;background:var(--accent);color:#fff;border:0}\n#slSpeed{border-radius:999px;width:auto;padding:0 .8rem;white-space:nowrap}\n.slRow{display:flex;gap:.5rem;flex-wrap:wrap;justify-content:center;align-items:center;margin:.5rem 0}\n.slRow .chipBtn[aria-pressed=\"true\"]{background:var(--accent);color:#fff}\n.slSeek{text-align:left;margin:.8rem 0}\n.slSeek input[type=range]{width:100%;min-height:44px}\n#storySeekPreview{min-height:1.4em;color:#42534a}\n.slPrivacy{font-size:.88rem;color:#5a6b60;text-align:left}\n#storyChapterText{max-width:42rem;margin:0 auto;font-family:Georgia,serif;line-height:1.75;height:min(58dvh,640px);max-height:58dvh;overflow-y:auto;overscroll-behavior:contain;border:1px solid var(--border,#d8e2dc);border-radius:16px;padding:1rem 1.1rem;scroll-behavior:smooth;background:var(--surface,transparent)}#storyNow{max-height:38dvh;overflow-y:auto;overscroll-behavior:contain}\n.segP{padding:.35rem .5rem;border-radius:8px;cursor:pointer;margin:.15rem 0}\n.segP:hover{background:rgba(10,122,92,.08)}\n.segP.segNow{background:#ffe08a;color:#231a00}\n#storyChapterText ::selection,#storyNow ::selection{background:#0a6b50;color:#fff}\n#story-zone-reading.sepia .segP.segNow{background:#e8c877;color:#2b1d05}\n#story-zone-reading.sepia ::selection{background:#7a4d12;color:#fff8e6}\n@media(prefers-color-scheme:dark){.segP.segNow{background:#8a6d1f;color:#fff8e0}#storyChapterText ::selection,#storyNow ::selection{background:#35c48d;color:#06231a}}\nhtml[data-theme=dark] .segP.segNow{background:#8a6d1f;color:#fff8e0}\nhtml[data-theme=dark] #storyChapterText ::selection,html[data-theme=dark] #storyNow ::selection{background:#35c48d;color:#06231a}\nhtml[data-theme=light] .segP.segNow{background:#ffe08a;color:#231a00}\n.segWho{display:block;font-family:system-ui,sans-serif;font-size:.78rem;color:#6b7a70}\n.searchHit{display:block;width:100%;text-align:left;margin:.35rem 0;padding:.6rem .8rem;border-radius:12px;line-height:1.45}\n.svcRow{display:flex;gap:.5rem;align-items:center;padding:.4rem 0;margin:0;border-bottom:1px solid #e3ece6;font-size:.92rem;cursor:pointer;min-height:44px}\n.svcDot{flex:0 0 auto;width:10px;height:10px;border-radius:50%;background:#b9c4bc}\n.svcDot.on{background:#1d9a5f}\n.svcTxt{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.svcToggle{flex:0 0 auto;min-height:36px;padding:.25rem .8rem;border-radius:999px}\n.svcDetail{font-size:.88rem;color:#5a6b60;padding:.2rem 0 .6rem 1.2rem}\n.castNote{color:#5a6b60;font-size:.92rem}\n</style><script>(function(){\nvar $=function(id){return document.getElementById(id);};\n/* WS1007-1 Trang chinh gon */\nvar st=$(\"caiStatus\");\nif(st){var syncSt=function(){var busy=st.textContent.trim()!==\"Sẵn sàng\";st.hidden=!busy;if(st.parentNode)st.parentNode.style.display=busy?\"flex\":\"none\";};new MutationObserver(syncSt).observe(st,{childList:true,characterData:true,subtree:true});syncSt();}\nvar promptRow=document.querySelector(\".promptRow\");\nvar attach=$(\"attach\");\nif(promptRow&&attach){promptRow.insertBefore(attach,promptRow.children[1]||null);attach.className=\"attachIcon\";}\nvar voiceBox=$(\"giong-cai-dat\");\n[\"ttsOn\",\"enterSend\",\"ttsWhere\",\"optionsToggle\"].forEach(function(id){var el=$(id);if(!el||!voiceBox)return;var lab=el.closest(\"label\")||el;var wrap=document.createElement(\"p\");wrap.className=\"movedVoiceCtl\";if(id===\"ttsWhere\"){var l=document.createElement(\"label\");l.textContent=\"Giọng trả lời: \";l.appendChild(el);wrap.appendChild(l);}else wrap.appendChild(lab);voiceBox.appendChild(wrap);});\n/* WS1007-2 Thu vien gon, mot tieu de, Doc tiep trong 1 dong */\nvar libZone=$(\"story-zone-library\");\nif(libZone){libZone.querySelectorAll(\"strong\").forEach(function(el){if(el.textContent.trim()===\"Thư viện truyện\")el.remove();});\nvar refresh=$(\"storyLibRefresh\");var tools=$(\"storyLibTools\");\nif(refresh){refresh.textContent=\"⟳ Làm mới\";refresh.className=\"chipBtn libIconBtn\";refresh.setAttribute(\"aria-label\",\"Làm mới thư viện\");refresh.title=\"Làm mới thư viện\";if(tools)tools.appendChild(refresh);}\nvar sort=$(\"storyLibSort\");if(sort)sort.className=\"libSortSel\";\nvar view=$(\"storyLibView\");if(view){view.textContent=\"☰ Lưới/Danh sách\";view.className=\"chipBtn libIconBtn\";view.title=\"Lưới bìa hoặc danh sách\";\nvar obs=new MutationObserver(function(){if(view.textContent!==\"☰ Lưới/Danh sách\")view.textContent=\"☰ Lưới/Danh sách\";});obs.observe(view,{childList:true});}}\nvar resumeZone=$(\"story-zone-resume\");\nif(resumeZone){var notice=$(\"storyNotice\");var castZone0=$(\"story-zone-cast\");if(notice&&castZone0)castZone0.appendChild(notice);\nvar empty=resumeZone.querySelector(\".emptyHint\");\nif(empty){empty.textContent=\"Chưa nghe truyện nào.\";}}\n/* Ba vung sau chi mo khi chon sach */\n[\"story-zone-chapters\",\"story-zone-reading\",\"story-zone-cast\"].forEach(function(id){var z=$(id);if(z&&!window.__caiStoryOpened)z.hidden=true;});\n/* WS1007-3+Audio-first: thanh tren gon + man nghe */\nvar zRead=$(\"story-zone-reading\"),bar=$(\"storyReadBar\"),now=$(\"storyNow\");\nvar prevIndex=null,mode=localStorage.getItem(\"cai-story-listen-mode\")||\"listen\";\nfunction S(){return window.caiStory||{segments:[],characters:[],resumeIndex:0};}\nfunction seg(){return S().segments[S().resumeIndex||0];}\nfunction playFrom(i){prevIndex=S().resumeIndex||0;showBack();if(window.caiStoryPlayFrom)window.caiStoryPlayFrom(i);}\nfunction showBack(){var b=$(\"storyBackBtn\");if(b)b.hidden=prevIndex===null||prevIndex===(S().resumeIndex||0);}\nif(zRead&&bar){\nbar.innerHTML='<button type=\"button\" id=\"storyCloseBtn\" aria-label=\"Đóng truyện\" title=\"Đóng truyện\">✕</button><span id=\"storyChapTitle\"></span><button type=\"button\" id=\"storyTocBtn\">☰ Mục lục</button><button type=\"button\" id=\"storyFindBtn\">🔎 Tìm</button><button type=\"button\" id=\"storyAaBtn2\" aria-haspopup=\"dialog\">Aa</button>';\nvar panel=document.createElement(\"div\");panel.id=\"storyListen\";panel.innerHTML='<div class=\"slTitle\" id=\"slTitle\">Truyện</div>'\n+'<div class=\"slMeta\" id=\"slMeta\" role=\"status\"></div>'\n+'<div class=\"slSpeaker\" id=\"slSpeaker\"></div>'\n+'<div class=\"slControls\"><button type=\"button\" id=\"slPrev\" aria-label=\"Câu trước\">⏮</button><button type=\"button\" id=\"slPlay\" aria-label=\"Nghe truyện\">▶</button><button type=\"button\" id=\"slNext\" aria-label=\"Câu sau\">⏭</button><button type=\"button\" id=\"slSpeed\" aria-label=\"Tốc độ nghe\">1x</button></div>'\n+'<div class=\"slRow\"><span>Nghe</span><button type=\"button\" id=\"slModeListen\" class=\"chipBtn\">Chỉ nghe</button><button type=\"button\" id=\"slModeRead\" class=\"chipBtn\">Đọc + nghe</button>'\n+'<label>Hẹn giờ ngủ <select id=\"slSleep\" aria-label=\"Hẹn giờ ngủ\"><option value=\"0\">Tắt</option><option value=\"15\">15 phút</option><option value=\"30\">30 phút</option><option value=\"60\">60 phút</option></select></label></div>'\n+'<div class=\"slSeek\"><label for=\"storySeek\">Kéo tới đoạn trong chương</label>'\n+'<input type=\"range\" id=\"storySeek\" min=\"0\" max=\"0\" value=\"0\" step=\"1\" list=\"storySeekTicks\" aria-label=\"Thanh trượt đoạn trong chương\"><datalist id=\"storySeekTicks\"></datalist>'\n+'<div id=\"storySeekPreview\" role=\"status\"></div>'\n+'<button type=\"button\" id=\"storyBackBtn\" class=\"chipBtn\" hidden>↩ Quay lại chỗ cũ</button></div>'\n+'<div class=\"slRow\" id=\"slReview\" hidden><span>⚠ Cần kiểm tra người nói:</span><select id=\"slSpeakerSel\" aria-label=\"Chọn người nói cho đoạn này\"></select></div>'\n+'<p class=\"slPrivacy\" id=\"slPrivacy\"></p>';\nbar.after(panel);\nvar chap=document.createElement(\"div\");chap.id=\"storyChapterText\";chap.setAttribute(\"aria-label\",\"Nội dung chương, chạm đoạn để nghe từ đó\");\npanel.after(chap);\nvar searchBox=$(\"storySearchBox\");if(searchBox)panel.after(searchBox);\n$(\"storyCloseBtn\").onclick=function(){[\"story-zone-chapters\",\"story-zone-reading\",\"story-zone-cast\"].forEach(function(id){var z=$(id);if(z)z.hidden=true;});window.__caiStoryOpened=false;var lib=$(\"story-zone-library\");if(lib)lib.scrollIntoView({behavior:\"smooth\"});};\n$(\"storyTocBtn\").onclick=function(){if(window.caiShowScreen)window.caiShowScreen(\"doc-truyen\");var z=$(\"story-zone-chapters\");if(z){z.hidden=false;var d=z.querySelector(\"details\");if(d)d.open=true;z.scrollIntoView({behavior:\"smooth\"});var t=$(\"storyToc\");if(t)setTimeout(function(){t.focus();},350);}};\n$(\"storyFindBtn\").onclick=function(){var b=$(\"storySearchBox\");if(b){b.hidden=!b.hidden;if(!b.hidden){var i=$(\"storySearchInput\");if(i)i.focus();}}};\nvar aaOld=document.querySelectorAll(\"#storyAaBtn\"); /* nut Aa cu da bi thay, gan lai mo bang Aa */\nvar aaBtn=$(\"storyAaBtn\")||$(\"storyAaBtn2\");if(aaBtn)aaBtn.onclick=function(){var sheet=$(\"storySheet\")||$(\"storyAaSheet\");if(sheet)sheet.hidden=!sheet.hidden;};\n$(\"slPlay\").onclick=function(){var f=$(\"sfPlay\");if(f)f.click();else playFrom(S().resumeIndex||0);};\n$(\"slPrev\").onclick=function(){playFrom(Math.max(0,(S().resumeIndex||0)-1));};\n$(\"slNext\").onclick=function(){playFrom(Math.min(S().segments.length-1,(S().resumeIndex||0)+1));};\n$(\"slSpeed\").onclick=function(){var f=$(\"sfSpeed\");if(f)f.click();};\nfunction setMode(m){mode=m;localStorage.setItem(\"cai-story-listen-mode\",m);\n$(\"slModeListen\").setAttribute(\"aria-pressed\",String(m===\"listen\"));\n$(\"slModeRead\").setAttribute(\"aria-pressed\",String(m===\"read\"));\nchap.hidden=m!==\"read\";if(now)now.style.display=m===\"read\"?\"none\":\"\";renderChapter();}\n$(\"slModeListen\").onclick=function(){setMode(\"listen\");};\n$(\"slModeRead\").onclick=function(){setMode(\"read\");};\nvar sleepTimer=null;\n$(\"slSleep\").onchange=function(){clearTimeout(sleepTimer);var m=Number(this.value);if(m>0){sleepTimer=setTimeout(function(){var p=$(\"vieneuPause\");if(p)p.click();$(\"slSleep\").value=\"0\";},m*60000);}};\nvar seek=$(\"storySeek\"),preview=$(\"storySeekPreview\"),dragging=false;\nfunction chapRange(){var segs=S().segments||[],idx=S().resumeIndex||0,sg=segs[idx];if(!sg)return null;var a=idx,b=idx;while(a>0&&segs[a-1].chapter===sg.chapter)a--;while(b<segs.length-1&&segs[b+1].chapter===sg.chapter)b++;return{start:a,end:b,chapter:sg.chapter,idx:idx};}\nseek.addEventListener(\"input\",function(){dragging=true;var r=chapRange();if(!r)return;var local=Math.min(r.end-r.start,Math.max(0,Number(seek.value)||0)),sg=S().segments[r.start+local];preview.textContent=\"Chương \"+r.chapter+\" · đoạn \"+(local+1)+\"/\"+(r.end-r.start+1)+\" trong chương\"+(sg&&sg.text?\" · \"+sg.text.slice(0,90)+\"…\":\"\");});\nseek.addEventListener(\"change\",function(){dragging=false;preview.textContent=\"\";var r=chapRange();if(!r)return;var local=Math.min(r.end-r.start,Math.max(0,Number(seek.value)||0));playFrom(r.start+local);});\n$(\"storyBackBtn\").onclick=function(){if(prevIndex===null)return;var i=prevIndex;prevIndex=S().resumeIndex||0;if(window.caiStoryPlayFrom)window.caiStoryPlayFrom(i);showBack();};\nfunction renderChapter(){var sg=seg();if(!sg||mode!==\"read\"){return;}\nvar ch=sg.chapter;if(chap.dataset.chapter===String(ch)&&chap.children.length){syncChapter();return;}\nchap.dataset.chapter=String(ch);chap.innerHTML=\"\";\nvar h=document.createElement(\"h4\");var _tl=(S().toc||[]).find(function(t){return t.chapter===ch;});h.textContent=_tl?_tl.label:(\"Chương \"+ch);chap.appendChild(h);var prevWho=null;\nS().segments.forEach(function(x,i){if(x.chapter!==ch)return;var p=document.createElement(\"p\");p.className=\"segP\";p.dataset.i=i;\nif(x.speaker!==prevWho||x.needs_review){var who=document.createElement(\"small\");who.className=\"segWho\";who.textContent=(x.speaker!==prevWho?x.speaker:\"\")+(x.needs_review?(x.speaker!==prevWho?\" · Cần kiểm tra\":\"Cần kiểm tra\"):\"\");p.appendChild(who);}prevWho=x.speaker;\np.appendChild(document.createTextNode(x.text));\np.title=\"Chạm để nghe từ đoạn này\";p.tabIndex=0;\np.onclick=function(){playFrom(i);};\np.onkeydown=function(e){if(e.key===\"Enter\")playFrom(i);};\nchap.appendChild(p);});\nsyncChapter();}\nfunction syncChapter(){var cur=S().resumeIndex||0;\nchap.querySelectorAll(\".segP\").forEach(function(p){var on=Number(p.dataset.i)===cur&&!window.__caiStoryFloatClosed;p.classList.toggle(\"segNow\",on);\nif(on&&mode===\"read\"&&document.activeElement!==seek&&window.caiStoryMaybeScroll)window.caiStoryMaybeScroll(p,chap);});}\nwindow.__caiRenderChapter=renderChapter;\nsetMode(mode);\nsetInterval(function(){var sg=seg();if(!sg)return;var _zc=document.getElementById(\"story-zone-chapters\");if(_zc)_zc.hidden=false;\nvar total=S().segments.length,idx=S().resumeIndex||0;\nvar _tl2=(S().toc||[]).find(function(t){return t.chapter===sg.chapter;});$(\"storyChapTitle\").textContent=_tl2?_tl2.label:(\"Chương \"+sg.chapter);$(\"storyChapTitle\").title=$(\"storyChapTitle\").textContent;\n$(\"slTitle\").textContent=S().title||\"Truyện\";\n$(\"slMeta\").textContent=\"Chương \"+sg.chapter+\" · Đoạn \"+(idx+1)+\"/\"+total+\" · Đã nghe \"+Math.round((idx+1)/Math.max(1,total)*100)+\"% sách\";\nvar _rt=$(\"storyResumeText\");if(_rt&&idx>0){_rt.textContent=\"Đang ở chương \"+sg.chapter+\", đoạn \"+(idx+1)+\"/\"+total+\" · Đã nghe \"+Math.round((idx+1)/Math.max(1,total)*100)+\"%\";var _rb=$(\"storyResume\");if(_rb)_rb.hidden=false;}$(\"slSpeaker\").textContent=\"Đang nói: \"+sg.speaker+(sg.needs_review?\" · Cần kiểm tra\":\"\");\nvar _cr=chapRange();if(!dragging&&_cr){seek.max=Math.max(0,_cr.end-_cr.start);seek.value=idx-_cr.start;seek.setAttribute(\"aria-label\",\"Thanh trượt đoạn trong chương \"+_cr.chapter);var _lab=document.querySelector(\"label[for=storySeek]\");if(_lab)_lab.textContent=\"Kéo tới đoạn trong chương \"+_cr.chapter;}\nvar ticks=$(\"storySeekTicks\");if(ticks&&ticks.childNodes.length)ticks.innerHTML=\"\";\nvar sf=$(\"sfSpeed\");if(sf)$(\"slSpeed\").textContent=sf.textContent||\"1x\";\nvar sfp=$(\"sfPlay\");if(sfp)$(\"slPlay\").textContent=sfp.textContent||\"▶\";\nvar review=$(\"slReview\"),sel=$(\"slSpeakerSel\");\nif(sg.needs_review||sg.speaker_source===\"manual\"){review.hidden=false;\nvar names=[\"Người dẫn\"].concat((S().characters||[]).map(function(c){return c.name;})).concat([\"Không rõ\"]);\nif(sel.dataset.n!==names.join(\"|\")){sel.dataset.n=names.join(\"|\");sel.innerHTML=\"\";names.forEach(function(n){var o=document.createElement(\"option\");o.value=n;o.textContent=n;sel.appendChild(o);});}\nif(document.activeElement!==sel)sel.value=sg.speaker;\n}else review.hidden=true;\nif(mode===\"read\"){var curCh=chap.dataset.chapter;var _away=window.caiStoryFollow&&window.caiStoryFollow.playing&&!window.caiStoryFollow.on;if(curCh!==String(sg.chapter)&&!_away)renderChapter();else syncChapter();}\nshowBack();\n},800);\n$(\"slSpeakerSel\").onchange=function(){var sg=seg();if(!sg)return;var idx=S().resumeIndex||0;\nsg.speaker=this.value;sg.speaker_source=\"manual\";sg.needs_review=false;\nS().speakerEdits=S().speakerEdits||{};S().speakerEdits[idx]={speaker:this.value,speaker_source:\"manual\",needs_review:false};\nvar ch=(S().characters||[]).find(function(c){return c.name===this.value;}.bind(this));\nif(ch)sg.voiceId=ch.voiceId;\nfetch(\"/api/voice-native/story-position\",{method:\"POST\",headers:{\"content-type\":\"application/json\"},body:JSON.stringify({position:{hash:S().hash,title:S().title,chapter:sg.chapter,segmentIndex:idx,segmentText:sg.text,voiceMap:S().voiceMap||{},speakerEdits:S().speakerEdits}})}).catch(function(){});\nchap.dataset.chapter=\"\";renderChapter();};\n}\n/* Tim dung doan: khong dau, to sang, bam phat tu doan do */\nvar sInput=$(\"storySearchInput\");\nif(sInput){var strip=function(t){return String(t||\"\").toLowerCase().normalize(\"NFD\").replace(/[̀-ͯ]/g,\"\").replace(/đ/g,\"d\");};\nsInput.placeholder=\"Gõ từ, cụm nhớ mang máng hoặc tên nhân vật\";\nsInput.oninput=function(){var q=sInput.value.trim();var out=$(\"storySearchResults\");if(!out)return;out.innerHTML=\"\";\nif(q.length<2)return;\nif(S().large&&S().libraryId){clearTimeout(sInput._t);sInput._t=setTimeout(async function(){try{var r=await(await fetch('/api/voice-native/story-library',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'search',id:S().libraryId,query:q})})).json();out.innerHTML=\"\";if(!r.hits||!r.hits.length){out.textContent='Chưa thấy đoạn nào. Bạn thử từ khác nhé.';return;}r.hits.forEach(function(h){var b=document.createElement('button');b.type='button';b.className='searchHit';b.textContent='Chương '+h.chapter+' · '+h.speaker+' · '+h.text;b.onclick=async function(){var box=$(\"storySearchBox\");if(box)box.hidden=true;try{await window.caiStoryEnsureWindow(h.segmentIndex);}catch(e){}playFrom(h.segmentIndex);};out.appendChild(b);});}catch(e){out.textContent='Chưa tìm được, mất kết nối tới CAI. Bạn gõ lại để thử nhé.';}},350);return;}var nq=strip(q);\nvar find=function(needle){return S().segments.map(function(sg,i){return{sg:sg,i:i};}).filter(function(h){return strip(h.sg.text).includes(needle)||strip(h.sg.speaker).includes(needle);});};\nvar hits=find(nq);\nif(!hits.length&&nq.includes(\" \")){var words=nq.split(/\\s+/).sort(function(a,b){return b.length-a.length;});hits=find(words[0]);\nif(hits.length){var note=document.createElement(\"p\");note.textContent=\"Chưa thấy cả cụm, CAI tìm theo từ “\"+words[0]+\"” giúp bạn:\";out.appendChild(note);}}\nif(!hits.length){out.textContent=\"Chưa thấy đoạn nào. Bạn thử bỏ dấu, rút ngắn từ khóa hoặc gõ tên nhân vật.\";return;}\nhits.slice(0,20).forEach(function(h){var b=document.createElement(\"button\");b.type=\"button\";b.className=\"searchHit\";\nvar head=document.createElement(\"strong\");head.textContent=\"Chương \"+h.sg.chapter+\" · \"+h.sg.speaker+\" · \";b.appendChild(head);\nvar text=h.sg.text,at=strip(text).indexOf(nq);\nif(at>=0){b.appendChild(document.createTextNode(text.slice(Math.max(0,at-40),at)));\nvar mk=document.createElement(\"mark\");mk.textContent=text.slice(at,at+q.length);b.appendChild(mk);\nb.appendChild(document.createTextNode(text.slice(at+q.length,at+q.length+60)+\"…\"));}\nelse b.appendChild(document.createTextNode(text.slice(0,110)+\"…\"));\nb.onclick=function(){var box=$(\"storySearchBox\");if(box)box.hidden=true;playFrom(h.i);};\nout.appendChild(b);});};}\n/* Dan nhan vat: doi ten, tach giong dan/nhan vat/mac dinh Tro chuyen */\nvar castTable=$(\"storyCastTable\");\nif(castTable){var castHead=document.createElement(\"p\");castHead.className=\"castNote\";\ncastHead.textContent=\"Người dẫn và từng nhân vật có giọng riêng theo truyện này, không đổi giọng mặc định của Trò chuyện. Đổi giọng áp từ đoạn sau.\";\ncastTable.before(castHead);\nvar addRename=function(){castTable.querySelectorAll(\".attachChip\").forEach(function(row){if(row.dataset.rename)return;row.dataset.rename=\"1\";\nvar lab=row.querySelector(\"span\");if(!lab)return;var name=lab.textContent;\nvar btn=document.createElement(\"button\");btn.type=\"button\";btn.className=\"chipBtn\";btn.textContent=\"Sửa tên\";\nbtn.onclick=function(){var nn=prompt(\"Tên đúng của nhân vật này:\",name);if(!nn||nn===name)return;\nS().segments.forEach(function(sg){if(sg.speaker===name)sg.speaker=nn;});\n(S().characters||[]).forEach(function(c){if(c.name===name)c.name=nn;});\nif(S().voiceMap&&S().voiceMap[name]){S().voiceMap[nn]=S().voiceMap[name];delete S().voiceMap[name];}\nlab.textContent=nn;name=nn;var chap2=$(\"storyChapterText\");if(chap2)chap2.dataset.chapter=\"\";\nif(window.__caiRenderChapter)window.__caiRenderChapter();};\nrow.appendChild(btn);});};\nnew MutationObserver(addRename).observe(castTable,{childList:true});addRename();}\n/* Quyen rieng tu 1 dong + doan kho mac dinh bat, tat duoc (Ethan da chot) */\nvar privacy=$(\"slPrivacy\");\nif(privacy){var on=localStorage.getItem(\"cai-story-hard-model\")!==\"0\";\nvar drawPrivacy=function(){privacy.innerHTML=\"Riêng tư: sách ở trên máy; đoạn khó phân vai có thể gửi đoạn ngắn tới model miễn phí (\"+(on?\"đang bật\":\"đang tắt\")+\"), không gửi cả sách hay khóa. \";\nvar b=document.createElement(\"button\");b.type=\"button\";b.className=\"chipBtn\";b.textContent=on?\"Tắt gửi đoạn khó\":\"Bật gửi đoạn khó\";\nb.onclick=function(){on=!on;localStorage.setItem(\"cai-story-hard-model\",on?\"1\":\"0\");drawPrivacy();};\nprivacy.appendChild(b);};drawPrivacy();}\n/* Giong than thien: nhan ro VieNeu chi tai khi chon */\nvar eng=$(\"ttsEngine\");\nif(eng){var note=$(\"ttsEngineNote\");if(note&&!note.dataset.ws1007){note.dataset.ws1007=\"1\";\nnote.textContent=\"ViVút nhanh nhẹ (mặc định) · DongLao cân bằng · VieNeu ba miền, chỉ tải khi bạn chọn.\";}}\n})();\n</script>"
    + '<style>/* WS1008 P0 design system + shell */ :root{--cai-accent:#1f7a4d;--cai-radius:14px;--cai-gap:14px} button{min-height:44px} .promptRow textarea{flex:1 1 auto;min-width:0;width:100%} @media(max-width:700px){#storyFloat{left:.5rem;right:.5rem;width:auto;max-width:calc(100vw - 1rem);box-sizing:border-box}} .navGroup{font-size:12px;letter-spacing:.04em;text-transform:uppercase;opacity:.65;margin:14px 10px 4px} .navMachine{font-size:13px;opacity:.8;margin:12px 10px 4px} .recentBtn{display:block;width:100%;text-align:left;margin:6px 0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis} .workFilters{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0} .workFilters button[aria-pressed="true"]{background:var(--cai-accent);color:#fff} .toolGrid{display:grid;grid-template-columns:1fr 1fr;gap:10px} .toolGrid button{text-align:left;border-radius:var(--cai-radius);padding:12px} .toolGrid small{display:block;opacity:.75;margin-top:4px} #moreSheet{position:fixed;right:10px;bottom:76px;z-index:60;display:grid;gap:8px;padding:10px;border-radius:var(--cai-radius);background:var(--card,#fff);box-shadow:0 8px 30px rgba(0,0,0,.25)} #moreSheet[hidden]{display:none} @media(min-width:861px){#appNav #navMore{display:none!important}} @media(max-width:860px){ .navGroup,.navMachine,#appNav button[data-screen="cong-cu"],#appNav button[data-screen="cai-dat"],#appNav button[data-screen="tro-giup"]{display:none!important} #appNav button{flex:1 1 0;min-width:0} #appNav button span{display:block} .toolGrid{grid-template-columns:1fr 1fr} } @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}} </style>'
    + '<script>(function(){ var $=function(id){return document.getElementById(id);}; var nav=$("appNav"),screensWrap=$("screens"); if(!nav||!screensWrap)return; /* P0 shell/nav: Tro chuyen, Cong viec, Cong cu, Nghe truyen, Cai dat (Nang cao ben trong), Tro giup (WS1014: bo han man Tong quan) */ function mkScreen(id,title,desc){var sc=document.createElement("div");sc.className="screen";sc.id="screen-"+id;sc.hidden=true; var head=document.createElement("div");head.className="screenHead";var h=document.createElement("h2");h.textContent=title; var p=document.createElement("p");p.textContent=desc;head.append(h,p);sc.appendChild(head);screensWrap.appendChild(sc);return sc;} var scTools=mkScreen("cong-cu","Công cụ","Mỗi công cụ: xem trước, bạn xác nhận, rồi CAI mới làm."); function navBtn(id,label,icon){var b=document.createElement("button");b.type="button";b.dataset.screen=id; var ic=document.createElement("span");ic.setAttribute("aria-hidden","true");ic.textContent=icon;b.append(ic,document.createTextNode(label)); b.onclick=function(){window.caiShowScreen(id);};return b;} var btnTools=navBtn("cong-cu","Công cụ","🧰");[["giao-viec"],["viec-cua-toi"],["doc-truyen"],["cai-dat"],["tro-giup"]].forEach(function(x){var b=nav.querySelector(\'button[data-screen="\'+x[0]+\'"]\');if(b)b.onclick=function(){window.caiShowScreen(x[0]);};}); var btnChat=nav.querySelector(\'button[data-screen="giao-viec"]\'); var btnWork=nav.querySelector(\'button[data-screen="viec-cua-toi"]\'); var btnStory=nav.querySelector(\'button[data-screen="doc-truyen"]\'); var btnSet=nav.querySelector(\'button[data-screen="cai-dat"]\'); var btnHelp=nav.querySelector(\'button[data-screen="tro-giup"]\'); var btnAdv=nav.querySelector(\'button[data-screen=\"nang-cao\"]\'); if(btnWork){btnWork.childNodes[1].textContent="Công việc";} if(btnAdv)btnAdv.hidden=true; nav.querySelectorAll(".navGroup,.navSpacer,.navSep").forEach(function(e){e.remove();}); var g1=document.createElement("p");g1.className="navGroup";g1.textContent="Không gian làm việc"; var g2=document.createElement("p");g2.className="navGroup";g2.textContent="Cá nhân và hỗ trợ"; var foot=nav.querySelector(".navFoot"); var machine=document.createElement("p");machine.className="navMachine";machine.id="navMachine";machine.textContent="Máy: đang kiểm tra…"; [btnChat,btnWork,btnTools,btnStory].forEach(function(b){if(b)nav.appendChild(b);}); nav.insertBefore(g1,btnChat); nav.appendChild(g2); [btnSet,btnHelp].forEach(function(b){if(b)nav.appendChild(b);}); if(btnAdv)nav.appendChild(btnAdv); nav.appendChild(machine);if(foot)nav.appendChild(foot); fetch("/api/machine").then(function(r){return r.json();}).then(function(m){ var bad=(m&&m.findings||[]).filter(function(f){return !f.ok;}); machine.textContent=bad.length?"Máy: cần chú ý "+bad.length+" mục":"Máy: đang ổn"; }).catch(function(){machine.textContent="Máy: chưa đo được";}); /* Mobile: thanh duoi muc chinh + Them */ var btnMore=navBtn("them","Thêm","•••");btnMore.id="navMore";nav.appendChild(btnMore); var sheet=document.createElement("div");sheet.id="moreSheet";sheet.hidden=true;sheet.setAttribute("role","dialog");sheet.setAttribute("aria-label","Thêm mục"); [["cong-cu","🧰 Công cụ"],["cai-dat","⚙ Cài đặt"],["tro-giup","? Trợ giúp"]].forEach(function(x){ var b=document.createElement("button");b.type="button";b.textContent=x[1]; b.onclick=function(){sheet.hidden=true;window.caiShowScreen(x[0]);};sheet.appendChild(b);}); document.body.appendChild(sheet); btnMore.onclick=function(){sheet.hidden=!sheet.hidden;}; /* show tuong thich ID cu */ var oldShow=window.caiShowScreen; var allIds=["giao-viec","viec-cua-toi","cong-cu","doc-truyen","cai-dat","tro-giup"]; window.caiShowScreen=function(id){ if(id==="nang-cao-file"){window.caiShowScreen("cong-cu");return;} if(id==="nghien-cuu"||id==="research")id="giao-viec"; if(id==="may-cua-toi"||id==="nang-cao-may"){window.caiShowScreen("cong-cu");setTimeout(function(){if(window.caiLoadMachine)window.caiLoadMachine();var sec=$("may-cua-toi");if(sec){sec.hidden=false;sec.scrollIntoView({behavior:"smooth",block:"start"});}},60);return;} if(id==="nang-cao"||String(id).indexOf("nang-cao-")===0){ var tab=String(id).indexOf("nang-cao-")===0?id.slice(9):null; window.caiShowScreen("cai-dat"); setTimeout(function(){if(window.caiShowSettingsLayer)window.caiShowSettingsLayer("nang-cao");if(tab&&window.caiShowAdvTab)window.caiShowAdvTab(tab);},60);return;} if(allIds.indexOf(id)<0)id="giao-viec"; /* WS1014: hash cu #tong-quan va id la deu ve Tro chuyen */ allIds.forEach(function(k){var sc=$("screen-"+k);if(sc)sc.hidden=k!==id;}); var advSc=$("screen-nang-cao");if(advSc)advSc.hidden=true; nav.querySelectorAll("button[data-screen]").forEach(function(b){ var on=b.dataset.screen===id;b.classList.toggle("active",on);b.setAttribute("aria-current",on?"page":"false");}); sheet.hidden=true; try{history.replaceState(null,"","#"+id);}catch(e){} window.scrollTo(0,0);}; /* P4 Nang cao la tang trong Cai dat */ var scSet=$("screen-cai-dat"),scAdv=$("screen-nang-cao"); if(scSet&&scAdv){var advWrap=document.createElement("section");advWrap.className="card";advWrap.id="cai-advanced"; var ah=document.createElement("h2");ah.textContent="Nâng cao"; var ap=document.createElement("p");ap.innerHTML="<small>Dịch vụ AI, khóa kết nối và chi tiết kỹ thuật. Chỉ mở khi bạn cần.</small>"; advWrap.append(ah,ap);scSet.appendChild(advWrap); Array.from(scAdv.children).forEach(function(el){if(el.classList&&el.classList.contains("screenHead"))return;advWrap.appendChild(el);}); scAdv.hidden=true;} /* WS1031 Cai dat hai lop tach ro: Thuong dung / Nang cao, chi hien mot lop */ if(scSet){var layerBar=document.createElement("div");layerBar.className="advTabs";layerBar.setAttribute("role","tablist");layerBar.setAttribute("aria-label","Lớp cài đặt");var layerBtns={};var commonIds=["bat-dau","giong-cai-dat","ca-nhan-hoa","goi-cai","mac-dinh-theo-mang"];function showLayer(id){if(id!=="nang-cao")id="thuong";localStorage.setItem("cai-settings-layer",id);Object.keys(layerBtns).forEach(function(k){layerBtns[k].setAttribute("aria-selected",k===id?"true":"false");});commonIds.forEach(function(cid){var el=$(cid);if(el)el.hidden=id!=="thuong";});scSet.querySelectorAll(":scope > .groupHead").forEach(function(g){g.hidden=id!=="thuong";});var adv=$("cai-advanced");if(adv)adv.hidden=id!=="nang-cao";}window.caiShowSettingsLayer=showLayer;[["thuong","Thường dùng"],["nang-cao","Nâng cao"]].forEach(function(x){var b=document.createElement("button");b.type="button";b.className="advTab";b.id="settingsLayer-"+x[0];b.setAttribute("role","tab");b.textContent=x[1];b.onclick=function(){showLayer(x[0]);};layerBtns[x[0]]=b;layerBar.appendChild(b);});var setHead=scSet.querySelector(".screenHead");scSet.insertBefore(layerBar,setHead?setHead.nextSibling:scSet.firstChild);showLayer(localStorage.getItem("cai-settings-layer")||"thuong");} /* WS1014: viec dang do (homeRecent) nam dau Tro chuyen, khong con man Tong quan */ var homeRecent=document.createElement("div");homeRecent.id="homeRecent";homeRecent.setAttribute("role","status");homeRecent.textContent="Đang xem…"; var scChat0=$("screen-giao-viec");if(scChat0)scChat0.appendChild(homeRecent); fetch("/api/history?q=").then(function(r){return r.json();}).then(function(r){ var box=$("homeRecent");var es=(r.entries||[]).slice(); var rank=function(e){var s=String(e.status||"").toLowerCase(); return /cho|dang|running|pending|approve/.test(s)?0:1;}; es.sort(function(a,b){return rank(a)-rank(b);}); if(!es.length){box.textContent="Chưa có công việc nào. Gửi yêu cầu đầu tiên ở trên nhé.";return;} box.innerHTML="";es.slice(0,3).forEach(function(e){var b=document.createElement("button");b.type="button";b.className="recentBtn"; b.textContent=(e.status||"")+" · "+(e.prompt||""); b.onclick=function(){window.caiShowScreen("viec-cua-toi");};box.appendChild(b);}); }).catch(function(){$("homeRecent").textContent="Chưa xem được công việc gần đây.";}); /* P2 Cong viec: ten + loc trang thai + chi tiet chuan */ var scWork=$("screen-viec-cua-toi"); if(scWork){scWork.querySelectorAll("h2,h3").forEach(function(h){ h.textContent=h.textContent.replace("Nhiệm vụ đã làm","Công việc đã làm").replace("Nhiệm vụ","Công việc");}); var filters=document.createElement("div");filters.className="workFilters";filters.setAttribute("role","tablist");filters.setAttribute("aria-label","Lọc công việc"); [["all","Tất cả"],["doing","Đang làm"],["wait","Chờ duyệt"],["done","Đã xong"],["stop","Bị dừng"]].forEach(function(f,i){ var b=document.createElement("button");b.type="button";b.textContent=f[1];b.setAttribute("aria-pressed",String(i===0)); b.onclick=function(){filters.querySelectorAll("button").forEach(function(x){x.setAttribute("aria-pressed","false");}); b.setAttribute("aria-pressed","true"); document.querySelectorAll("#histList > button").forEach(function(item){ var t=item.textContent.toLowerCase();var show=f[0]==="all" ||(f[0]==="doing"&&/đang|running|doing/.test(t)) ||(f[0]==="wait"&&/chờ|approve|pending|duyệt/.test(t)) ||(f[0]==="done"&&/xong|done|hoàn|complete/.test(t)) ||(f[0]==="stop"&&/dừng|stop|chặn|blocked|lỗi|fail/.test(t)); item.style.display=show?"":"none";});}; filters.appendChild(b);}); var hist=$("lich-su");if(hist)hist.insertBefore(filters,hist.children[1]||null); var note=document.createElement("p");note.innerHTML="<small>Mỗi công việc hiện mục tiêu, các bước thật, quyền và phạm vi, có gửi dữ liệu ra ngoài không, sao lưu và hoàn tác, kết quả cùng kiểm chứng. CAI không hiện phần trăm giả.</small>"; if(hist)hist.appendChild(note);} /* The xac nhan quyen chuan (dung cho hop thoai xac nhan san co) */ window.caiConfirmCard=function(o){return "CAI sắp làm: "+o.what+"\\nTrên dữ liệu: "+o.data +"\\nGửi ra ngoài: "+(o.sendOut?"Có — "+o.sendOut:"Không") +"\\nSao lưu: "+(o.backup||"Có, trước khi sửa") +"\\nHoàn tác: "+(o.undo||"Quay lại được") +(o.irreversible?"\\nKhông đảo ngược được: "+o.irreversible:"");}; /* P3 Cong cu */ var toolsIntro=document.createElement("section");toolsIntro.className="card"; toolsIntro.innerHTML="<h3>Chọn công cụ</h3><div class=\\"toolGrid\\">" +"<button type=\\"button\\" class=\\"chipBtn\\" data-tool=\\"sap-xep\\">🗂 Sắp xếp file<small>Xem trước cách sắp xếp, bạn xác nhận rồi mới dọn.</small></button>"  +"<button type=\\"button\\" class=\\"chipBtn\\" data-tool=\\"may\\">🖥 Kiểm tra máy<small>Số đo thật CPU, bộ nhớ, ổ đĩa, mạng. Không hứa tăng tốc khi chưa kiểm chứng.</small></button>" +"<button type=\\"button\\" class=\\"chipBtn\\" data-tool=\\"ocr\\">🔤 Đọc chữ ảnh/PDF<small>Đọc chữ ngay trên máy, xem kết quả rồi mới dùng.</small></button></div>" +"<p><small>Mẫu chung: giới thiệu → chọn đầu vào → xem trước → bạn xác nhận → tiến trình → kết quả và khôi phục nếu có.</small></p>"; scTools.appendChild(toolsIntro); ["sap-xep","may-cua-toi","tai-nguyen","ocr-doc-chu"].forEach(function(id){var el=$(id);if(el){el.hidden=false;scTools.appendChild(el);}}); toolsIntro.querySelectorAll("[data-tool]").forEach(function(b){b.onclick=function(){ var t=b.dataset.tool; if(t==="may"){if(window.caiLoadMachine)window.caiLoadMachine();var mel=$("may-cua-toi");if(mel){mel.hidden=false;mel.scrollIntoView({behavior:"smooth"});}return;} var el=$(t==="ocr"?"ocr-doc-chu":"sap-xep");if(el){el.hidden=false;var tg=el.querySelector(".advToggle");if(tg&&tg.getAttribute("aria-expanded")!=="true")tg.click();el.scrollIntoView({behavior:"smooth"});}};}); /* Trang thai chuan mot loi */ window.caiStatusLabel=function(s){var m={idle:"Sẵn sàng",running:"Đang xử lý",waiting:"Cần bạn xác nhận",paused:"Tạm dừng",done:"Đã hoàn tất và kiểm chứng",blocked:"Bị chặn"}; return m[s]||s;}; /* Mac dinh mo Tro chuyen khi khong co hash hop le */ var start=(location.hash||"").slice(1); window.caiShowScreen(start&&(allIds.indexOf(start)>=0||start==="nang-cao"||start==="may-cua-toi"||start.indexOf("nang-cao-")===0)?start:"giao-viec"); })(); </script>'
    + '<style>#handsStatus{font-weight:700}</style>'
    + '<script>(function(){ var $=function(id){return document.getElementById(id);}; /* Ranhtay lien tuc: trang thai nghe/thi/noi o Tro chuyen (WS1014 bo nut rieng cua Tong quan) */ var pill=document.createElement("p");pill.id="handsStatus";pill.setAttribute("role","status");pill.hidden=true; var chatScreen=$("screen-giao-viec");if(chatScreen)chatScreen.insertBefore(pill,chatScreen.children[1]||null); setInterval(function(){ var st=$("caiStatus"),heard=$("heard"); var t=st?st.textContent.trim():""; var label=/Đang nghe/.test(t)?"🎤 Đang nghe — bạn nói đi":/Đang nghĩ/.test(t)?"🤔 Đang nghĩ…":/Đang nói/.test(t)?"🔊 Đang nói — bạn chen ngang được":""; pill.hidden=!label; if(label)pill.textContent=label+(heard&&heard.textContent?" · "+heard.textContent:""); },600); })(); </script>'
    + '<style>#bugFab{display:none!important}</style>'
    + '<script>(function(){ var $=function(id){return document.getElementById(id);}; /* Edison/Sunny: mot loi, deep-link/back, ban nhap, Esc dung, bo nut Bao loi noi */ window.addEventListener("hashchange",function(){ var id=(location.hash||"").slice(1); if(id&&window.caiShowScreen)window.caiShowScreen(id);}); [["freePrompt","cai-draft-chat"]].forEach(function(p){ var el=$(p[0]);if(!el)return; try{var saved=localStorage.getItem(p[1]);if(saved&&!el.value)el.value=saved;}catch(e){} el.addEventListener("input",function(){try{localStorage.setItem(p[1],el.value);}catch(e){}});}); document.addEventListener("keydown",function(e){ if(e.key!=="Escape")return; try{speechSynthesis.cancel();}catch(_){} if(window.caiVieneuStop)window.caiVieneuStop(); if(window.caiTalkOn&&window.caiTalkOn())window.caiTalkToggle(); if(window.caiSetHandsUI)window.caiSetHandsUI(false); var sheet=$("moreSheet");if(sheet)sheet.hidden=true;}); })(); </script>'
    + '<style>/* WS1009 sua not sau kiem anh */\n.composerBox{border:1.5px solid #b9cec1;border-radius:20px;padding:.55rem .65rem;background:#fff}\n.composerBox textarea{width:100%;border:0!important;background:transparent!important;box-shadow:none!important;resize:vertical;min-height:56px;padding:.3rem .2rem}\n.composerBtns{display:flex;justify-content:flex-end;align-items:center;gap:.5rem;margin-top:.25rem}\n.composerBtns button{flex:0 0 auto;width:48px;height:48px;min-height:48px;border-radius:50%;padding:0;display:grid;place-items:center;font-size:1.15rem}\n.promptRow.composerBox{flex-direction:column;align-items:stretch}\n.promptRow .composerBtns #attach{margin-right:auto}\n#storyLibrary .attachChip{position:relative}\n#storyLibrary .storyMore{position:absolute;top:.35rem;right:.35rem;z-index:2}\n#storyLibrary .storyMore summary{width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.88);display:grid;place-items:center;cursor:pointer;list-style:none;font-weight:700}\n#storyLibrary .storyMore summary::-webkit-details-marker{display:none}\n#storyLibrary .storyMore .dangerBtn{position:absolute;right:0;top:2.5rem;white-space:nowrap}\n#storyRead{display:none!important}\n#story-zone-cast.castSheet{position:fixed;left:.6rem;right:.6rem;bottom:5.6rem;z-index:65;max-height:72vh;overflow:auto;box-shadow:0 18px 44px rgba(0,0,0,.28)}\n.svcKey{flex:0 0 auto;font-size:.8rem;opacity:.72;white-space:nowrap}\n.screenHead p{display:none}.screenHead{margin-bottom:.4rem}\n@media(max-width:420px){.svcRow{gap:.35rem}.svcToggle{padding:.2rem .55rem}.svcKey{font-size:.75rem}}\n@media(max-width:420px){#storyFloat{flex-wrap:wrap}#storyFloat .sfTitle{flex:1 1 100%}#storyReadBar{flex-wrap:wrap}}\n@media(prefers-color-scheme:dark){.composerBox{background:#0f1713;border-color:#3d5c4d}#storyLibrary .storyMore summary{background:rgba(20,30,24,.88)}}\nhtml[data-theme=dark] .composerBox{background:#0f1713;border-color:#3d5c4d}\n</style>'

    + '<script>(function(){var $=function(id){return document.getElementById(id);};\nfunction composer(promptId,btnIds,sendId){var ta=$(promptId);if(!ta||ta.dataset.composer)return;ta.dataset.composer="1";\nvar box=ta.closest(".promptRow");if(!box){box=document.createElement("div");ta.parentNode.insertBefore(box,ta);box.appendChild(ta);}\nbox.classList.add("composerBox");\nvar row=document.createElement("div");row.className="composerBtns";box.appendChild(row);\nbtnIds.forEach(function(id){var b=$(id);if(b)row.appendChild(b);});\nvar send=$(sendId);if(send){send.textContent="\u27A4";send.setAttribute("aria-label","Gửi cho CAI");send.title="Gửi cho CAI";row.appendChild(send);}}\ncomposer("freePrompt",["attach","handsBtn","mic"],"freeRun");\n/* Phan vai mo tu thanh noi thanh bang noi, khong the chiem man hinh */\nvar cz=$("story-zone-cast");\nif(cz&&!cz.dataset.sheet){cz.dataset.sheet="1";cz.classList.add("castSheet");cz.hidden=true;\nvar close=document.createElement("button");close.type="button";close.id="castSheetClose";close.textContent="Đóng phân vai";\nclose.onclick=function(){cz.hidden=true;};cz.insertBefore(close,cz.firstChild);}\nvar ex=$("sfExpand");\nif(ex)ex.onclick=function(){if(!cz)return;var open=cz.hidden;cz.hidden=!open;\nif(open){var d=cz.querySelector("details");if(d)d.open=true;}};\n})();</script>'
    + "\n<style>/* WS1010 he thiet ke chuyen nghiep Sunny+Edison */\n:root{--cai-bg:#f6f7f6;--cai-surface:#fff;--cai-text:#17211b;--cai-muted:#52635a;--cai-border:#d8e0da;--cai-accent:#0a7a5c;--cai-accent-soft:#e6f3ed;--cai-danger:#b3261e;--cai-radius:12px;--cai-card-radius:16px}\nbody{background:var(--cai-bg);color:var(--cai-text);font-size:16px;line-height:1.5}\n#screens{max-width:1120px;margin:0 auto;padding:24px;width:100%;box-sizing:border-box}\n.screenHead{margin:0 0 16px}.screenHead h2{font-size:24px;line-height:32px;margin:0;font-weight:700;letter-spacing:-.01em}\n.screenHead p{display:none!important}\n.card{background:var(--cai-surface);border:1px solid var(--cai-border);border-radius:16px;padding:16px;box-shadow:0 1px 2px rgba(20,40,30,.05);margin:0 0 16px}\n.card h2,.card h3{font-size:18px;line-height:24px;margin:0 0 12px}\nbutton{min-height:44px;border-radius:12px;font-size:16px}\n.chipBtn{border:1px solid var(--cai-border);background:var(--cai-surface);padding:10px 14px}\n.chipBtn[aria-pressed=\"true\"],.primaryBtn{background:var(--cai-accent);color:#fff;border-color:var(--cai-accent)}\n#appNav svg{width:20px;height:20px;flex:0 0 auto;stroke:currentColor;fill:none;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}\n#appNav button{min-height:48px;border-radius:12px;font-size:16px}\n.svcRow{display:flex;gap:8px;align-items:flex-start;padding:12px 0;border-bottom:1px solid var(--cai-border);min-height:44px;cursor:pointer}\n.svcTxt{flex:1;min-width:0;white-space:normal!important;overflow:visible!important;text-overflow:clip!important;line-height:1.45;overflow-wrap:anywhere}\n.svcToggle{min-height:44px!important;padding:8px 14px;border-radius:12px}\n.svcKey{white-space:normal;text-align:right}\n.toolGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px}\n.toolGrid button,.toolGrid .card{text-align:left;white-space:normal}\n.toolGrid p{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n#storyChapterText{max-width:720px;margin:0 auto;font-size:19px;line-height:1.65}\n#storyFloat{min-height:56px;max-height:64px;border-radius:16px;padding:8px 12px;box-sizing:border-box}\n#storyFloat button{min-width:44px;min-height:44px}\n.advTabs{flex-wrap:wrap!important;overflow-x:visible!important}.slMore{margin:8px 0}.slMore>summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:600;color:var(--cai-accent)}\n.emptyState{text-align:center;padding:24px 16px;color:var(--cai-muted)}\n@media(max-width:860px){#screens{padding:16px 16px 96px}.screenHead h2{font-size:24px}}\n@media(max-width:420px){.svcRow{flex-wrap:wrap}.svcKey{order:3;width:100%;text-align:left;padding-left:18px}}\n@media(prefers-color-scheme:dark){:root{--cai-bg:#101613;--cai-surface:#18211c;--cai-text:#eef4f0;--cai-muted:#b7c4bc;--cai-border:#2c3a32;--cai-accent-soft:#17352a}.card{background:var(--cai-surface)}}\nhtml[data-theme=dark]{--cai-bg:#101613;--cai-surface:#18211c;--cai-text:#eef4f0;--cai-muted:#b7c4bc;--cai-border:#2c3a32}\n:focus-visible{outline:3px solid var(--cai-accent);outline-offset:2px}\n</style>\n"
    + "\n<script>(function(){var $=function(id){return document.getElementById(id);};\n/* WS1010: bo subtitle/greeting lon, icon SVG dong bo, panel them cho man nghe */\ndocument.querySelectorAll(\".screenHead p\").forEach(function(p){p.remove();});\nvar icons={\"giao-viec\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M4 5h16v11H8l-4 4z\"/></svg>',\"viec-cua-toi\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 6h14M5 12h14M5 18h9\"/></svg>',\"cong-cu\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"4\" y=\"4\" width=\"7\" height=\"7\" rx=\"2\"/><rect x=\"13\" y=\"4\" width=\"7\" height=\"7\" rx=\"2\"/><rect x=\"4\" y=\"13\" width=\"7\" height=\"7\" rx=\"2\"/><rect x=\"13\" y=\"13\" width=\"7\" height=\"7\" rx=\"2\"/></svg>',\"doc-truyen\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z\"/><path d=\"M5 17a3 3 0 013-3h11\"/></svg>',\"cai-dat\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1\"/></svg>',\"tro-giup\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M9.5 9.5A2.5 2.5 0 1112 12v1\"/><circle cx=\"12\" cy=\"17\" r=\".5\"/></svg>',\"nang-cao\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 7h14M5 12h14M5 17h14\"/><circle cx=\"9\" cy=\"7\" r=\"2\"/><circle cx=\"15\" cy=\"12\" r=\"2\"/><circle cx=\"8\" cy=\"17\" r=\"2\"/></svg>',\"them\":'<svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><circle cx=\"5\" cy=\"12\" r=\"1\"/><circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/></svg>'};\ndocument.querySelectorAll(\"#appNav button[data-screen]\").forEach(function(b){var ic=b.querySelector(\"span\");if(ic&&icons[b.dataset.screen]){ic.innerHTML=icons[b.dataset.screen];ic.style.display=\"inline-flex\";}});\n/* Man nghe: dua hen gio/thanh truot/rieng tu vao panel Them, chu len truoc */\nfunction foldListen(){var panel=document.querySelector(\".slPanel\");if(!panel||panel.dataset.ws1010)return;panel.dataset.ws1010=\"1\";\nvar more=document.createElement(\"details\");more.className=\"slMore\";more.innerHTML=\"<summary>Th\u00eam: h\u1eb9n gi\u1edd, t\u00ecm \u0111o\u1ea1n, ri\u00eang t\u01b0</summary>\";\n[\"slSleep\"].forEach(function(id){var el=$(id);if(el){var lab=el.closest(\"label\")||el;more.appendChild(lab);}});\nvar seek=panel.querySelector(\".slSeek\");if(seek)more.appendChild(seek);\nvar priv=$(\"slPrivacy\");if(priv)more.appendChild(priv);\npanel.appendChild(more);}\nfoldListen();new MutationObserver(foldListen).observe(document.body,{childList:true,subtree:true});\n})();\n</script>\n"
    + "<style>/* WS1011 ra ma sat Sunny+Edison+Ethan */\n"
    + "*{box-sizing:border-box}html,body{max-width:100%;overflow-x:hidden}\n"
    + "h2,h3,h4{overflow-wrap:break-word;white-space:normal}\n"
    + ".recentBtn{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;line-height:1.45;padding:.7rem .8rem;min-height:48px}\n"
    + ".recentBtn .rcStatus{display:block;font-weight:700;color:var(--cai-accent,#0a7a5c);font-size:.9rem}\n"
    + ".recentBtn .rcTitle{display:block;overflow-wrap:anywhere}\n"
    + "#historyList>button{white-space:normal!important;overflow:visible!important;line-height:1.45;min-height:48px;width:100%}\n"
    + ".emptyOneLine{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap}\n"
    + ".storyLibTools{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}\n"
    + "#storyLibSearch{flex:1 1 170px;min-width:150px;min-height:48px}\n"
    + ".filePick{display:flex;align-items:center;gap:.6rem;flex-wrap:wrap;margin:.4rem 0}\n"
    + ".filePickBtn{min-height:48px;padding:.55rem 1rem;border-radius:12px;background:var(--cai-accent,#0a7a5c);color:#fff;border:0;font-weight:700;cursor:pointer}\n"
    + ".filePickName{color:var(--cai-muted,#52635a);overflow-wrap:anywhere}\n"
    + "input[type=file].filePickNative{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden}\n"
    + ".toolGrid button{position:relative;padding-bottom:2.2rem}\n"
    + ".toolGrid small{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}\n"
    + ".toolUse{position:absolute;right:.7rem;bottom:.55rem;font-weight:700;color:var(--cai-accent,#0a7a5c)}\n"
    + ".svcRow{flex-wrap:wrap}.svcTxt{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;overflow-wrap:anywhere;flex:1 1 180px}\n"
    + "#screen-tro-giup *{max-width:100%;overflow-wrap:anywhere}\n"
    + "label{min-height:44px}\n"
    + ":focus-visible{outline:3px solid var(--cai-accent,#0a7a5c);outline-offset:2px}\n"
    + "@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}\n"
    + ".composerBox,.promptRow{position:relative}\n"
    + ".composerBtns{display:flex;align-items:center;gap:.45rem;justify-content:flex-end}\n"
    + ".composerBtns button{flex:0 0 auto;width:48px;height:48px;min-height:48px;border-radius:50%}\n"
    + ".composerBtns #attach{margin-right:auto}#freeRun{background:#0a7a5c!important;color:#fff!important;border:0;margin-top:0!important}.composerBox textarea{max-height:40vh;overflow:auto;width:100%}.composerBox{margin-bottom:1rem}\n"
    + "@media(max-width:420px){.screen{padding-left:.8rem;padding-right:.8rem}}\n"
    + "</style>\n"
    + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
    + "/* Trang thai noi bo -> loi thuong, khong ma snake_case tren giao dien */\n"
    + "var STATUS={done_verified:'Đã xong · đã kiểm chứng',done:'Đã xong',completed:'Đã xong',complete:'Đã xong',success:'Đã xong',succeeded:'Đã xong',verified:'Đã kiểm chứng',running:'Đang làm',doing:'Đang làm',in_progress:'Đang làm',processing:'Đang làm',pending:'Đang chờ',queued:'Đang chờ tới lượt',waiting:'Chờ bạn duyệt',waiting_approval:'Chờ bạn duyệt',needs_approval:'Chờ bạn duyệt',approve:'Chờ bạn duyệt',paused:'Tạm dừng',stopped:'Đã dừng',stop:'Đã dừng',cancelled:'Đã hủy',canceled:'Đã hủy',blocked:'Bị dừng — cần bạn xem',failed:'Chưa xong — bấm để xem cách sửa',error:'Chưa xong — bấm để xem cách sửa',idle:'Sẵn sàng',ready:'Sẵn sàng'};\n"
    + "window.caiStatusVi=function(s){var k=String(s||'').trim().toLowerCase();if(STATUS[k])return STATUS[k];if(/^[a-z]+(_[a-z]+)+$/.test(k)){var w=k.split('_').map(function(x){return STATUS[x]||x;});return w.join(' · ');}return s||'';};\n"
    + "window.caiCleanTitle=function(t){var x=String(t||'').trim();x=x.replace(/^\\[[^\\]]{0,60}\\]\\s*/,'');x=x.replace(/^(chế độ|mode)\\s+[^:]{0,40}:\\s*/i,'');if(x.length>110)x=x.slice(0,107).replace(/\\s+\\S*$/,'')+'…';return x||'Việc chưa đặt tên';};\n"
    + "function fixRecent(){document.querySelectorAll('#homeRecent .recentBtn').forEach(function(b){if(b.dataset.ws1011)return;var t=b.textContent;var m=t.match(/^\\s*([a-z_]+)\\s*·\\s*([\\s\\S]+)$/i);if(!m)return;b.dataset.ws1011='1';b.innerHTML='';var st=document.createElement('span');st.className='rcStatus';st.textContent=window.caiStatusVi(m[1]);var ti=document.createElement('span');ti.className='rcTitle';ti.textContent=window.caiCleanTitle(m[2]);b.appendChild(st);b.appendChild(ti);b.title=m[2];});\n"
    + "var hr=$('homeRecent');if(hr&&/Chưa có công việc nào/.test(hr.textContent)&&!hr.dataset.ws1011){hr.dataset.ws1011='1';hr.innerHTML='';var w=document.createElement('span');w.className='emptyOneLine';w.innerHTML='<span>Chưa có việc đang dở.</span>';var btn=document.createElement('button');btn.type='button';btn.className='chipBtn';btn.textContent='Giao việc';btn.onclick=function(){var p=$('freePrompt');if(p)p.focus();};w.appendChild(btn);hr.appendChild(w);}}\n"
    + "function fixHistory(){document.querySelectorAll('#historyList > button').forEach(function(b){if(b.dataset.ws1011)return;var t=b.textContent;var m=t.match(/^(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2})\\s*·\\s*([a-z_]+)\\s*·\\s*([\\s\\S]+)$/i);if(!m)return;b.dataset.ws1011='1';b.textContent=m[1]+' · '+window.caiStatusVi(m[2])+' — '+window.caiCleanTitle(m[3]);b.title=m[3];});}\n"
    + "/* Viet hoa chon tep: nut Chon truyen/Chon tep + ten tep, an o native tieng Anh */\n"
    + "function fixFiles(){document.querySelectorAll('input[type=file]').forEach(function(inp){if(inp.dataset.ws1011)return;inp.dataset.ws1011='1';inp.classList.add('filePickNative');var wrap=document.createElement('span');wrap.className='filePick';var btn=document.createElement('button');btn.type='button';btn.className='filePickBtn';btn.textContent=inp.id==='storyFile'?'Chọn truyện':'Chọn tệp';btn.setAttribute('aria-label',btn.textContent);var name=document.createElement('span');name.className='filePickName';name.textContent='Chưa chọn tệp nào';btn.onclick=function(){inp.click();};inp.addEventListener('change',function(){name.textContent=inp.files&&inp.files[0]?inp.files[0].name:'Chưa chọn tệp nào';});inp.parentNode.insertBefore(wrap,inp);wrap.appendChild(btn);wrap.appendChild(name);wrap.appendChild(inp);});}\n"
    + "/* Cong cu: bo Mau chung, them nut Dung ro rang */\n"
    + "function fixTools(){document.querySelectorAll('p').forEach(function(p){if(/Mẫu chung:/.test(p.textContent))p.remove();});document.querySelectorAll('.toolGrid button').forEach(function(b){if(b.dataset.ws1011)return;b.dataset.ws1011='1';var u=document.createElement('span');u.className='toolUse';u.textContent='Dùng →';b.appendChild(u);});}\n"
    + "/* Nghe truyen trong: mot khoi, o tim du rong, placeholder ro */\n"
    + "function fixStory(){var q=$('storyLibSearch');if(q){q.placeholder='Tìm truyện';q.setAttribute('aria-label','Tìm truyện trong thư viện');}\n"
    + "var resume=$('story-zone-resume'),lib=$('storyLibrary');if(resume&&lib&&/Chưa có truyện đang đọc/.test(resume.textContent)&&/Chưa có truyện nào|thư viện trống/i.test(lib.textContent)){resume.style.display='none';}}\n"
    + "/* Nhan Anh con sot -> tieng Viet */\n"
    + "var ENG={'Choose File':'Chọn tệp','No file chosen':'Chưa chọn tệp nào','Submit':'Gửi','Cancel':'Hủy','Search':'Tìm','Settings':'Cài đặt','Help':'Trợ giúp','Loading':'Đang tải','Loading...':'Đang tải…','Save':'Lưu','Delete':'Xóa','Edit':'Sửa','Close':'Đóng','Back':'Quay lại','Next':'Tiếp','Upload':'Tải lên','Download':'Tải xuống','Error':'Có lỗi'};\n"
    + "function fixEng(){document.querySelectorAll('button,label,span,p,strong').forEach(function(e){if(e.children.length)return;var t=e.textContent.trim();if(ENG[t])e.textContent=ENG[t];});}\n"
    + "/* Bo han Tong quan (Ethan chot): nav 6 muc, mo app vao Tro chuyen, link cu chuyen Tro chuyen */\n"
    + "var oldShow=window.caiShowScreen;window.caiShowScreen=function(id){if(id==='tong-quan'||!id)id='giao-viec';return oldShow(id);};\n"
    + "var chatSc=$('screen-giao-viec');var hr0=$('homeRecent');\n"
    + "if(chatSc&&hr0&&!$('chatRecentStrip')){var strip=document.createElement('div');strip.id='chatRecentStrip';strip.className='chatRecentStrip';var lab=document.createElement('strong');lab.textContent='Tiếp tục việc đang dở';strip.appendChild(lab);strip.appendChild(hr0);chatSc.insertBefore(strip,chatSc.firstChild);\n"
    + "var syncStrip=function(){strip.style.display=/Chưa có việc đang dở/.test(hr0.textContent)?'none':'';};new MutationObserver(syncStrip).observe(hr0,{childList:true,subtree:true,characterData:true});syncStrip();}\n"
    + "document.querySelectorAll('a[href=\"#tong-quan\"]').forEach(function(a){a.remove();});var startHash=(location.hash||'').slice(1);if(!startHash||startHash==='tong-quan')window.caiShowScreen('giao-viec');\n"
    + "function fixAll(){document.querySelectorAll('.modeBtn').forEach(function(b){if(b.textContent.trim()==='Nhiệm vụ')b.textContent='Giao việc';});fixRecent();fixHistory();fixFiles();fixTools();fixStory();fixEng();}\n"
    + "fixAll();new MutationObserver(function(){fixAll();}).observe(document.body,{childList:true,subtree:true});\n"
    + "/* Phim: Esc dong panel/sheet, Space/K phat-dung truyen khi khong go chu */\n"
    + "document.addEventListener('keydown',function(e){var tag=(document.activeElement&&document.activeElement.tagName)||'';var typing=/INPUT|TEXTAREA|SELECT/.test(tag)||document.activeElement&&document.activeElement.isContentEditable;\n"
    + "if(e.key==='Escape'){['moreSheet','storySheet','storyAaSheet'].forEach(function(id){var el=$(id);if(el&&!el.hidden)el.hidden=true;});var cast=$('story-zone-cast');if(cast&&cast.classList.contains('castSheet'))cast.hidden=true;return;}\n"
    + "if(typing)return;if(e.key===' '||e.key==='k'||e.key==='K'){var play=$('slPlay')||$('sfPlay');var float=$('storyFloat');if(play&&(float&&!float.hidden||$('story-zone-reading')&&!$('story-zone-reading').hidden)){e.preventDefault();play.click();}}});\n"
    + "})();</script>\n"
+ "<style>/* WS1012 ma sat King thay trong anh WS1011 */\n"
    + ".composerBox textarea{flex:none!important;line-height:1.5!important;padding:.35rem .2rem .55rem!important;min-height:3.2rem;resize:none}\n"
    + "#screen-giao-viec .filePick{display:none!important}#screen-giao-viec .attachRow:empty{display:none}\n"
    + "#suggestRow .suggestChip{min-height:48px;display:flex;align-items:center;justify-content:center;text-align:center;line-height:1.25;padding:.45rem .5rem}\n"
    + ".storyMerged #storyLibTools{display:none!important}.storyMerged #story-zone-add{border:0!important;box-shadow:none!important;padding:0!important;margin:.4rem 0 0!important;background:transparent!important}.storyMerged #story-zone-add>h3{display:none}\n"
    + "#screen-cai-dat summary,#screen-nang-cao summary{white-space:nowrap;font-size:.98rem;overflow:hidden;text-overflow:ellipsis}\n"
    + ".advDupHead{display:none!important}.advToggle{white-space:nowrap!important;width:100%;text-align:left;overflow:hidden;text-overflow:ellipsis}\n"
    + "</style>\n"
    + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
    + "/* O nhap tu gian theo dong, khong cat nua dong cuoi */\n"
    + "function grow(t){if(!t||t.dataset.ws1012g)return;t.dataset.ws1012g='1';var f=function(){t.style.height='auto';t.style.setProperty('height',Math.min(t.scrollHeight+6,Math.round(innerHeight*.4))+'px','important');};t.addEventListener('input',f);f();}\n"
    + "/* Thu ngay: nhan ngan gon mot/hai dong dep */\n"
    + "var LABELS={'Sắp xếp thư mục Tải xuống':'Dọn thư mục Tải xuống','Kiểm tra máy tính':'Kiểm tra máy'};\n"
    + "function fixSuggest(){document.querySelectorAll('#suggestRow .suggestChip').forEach(function(b){var t=b.textContent.trim();if(LABELS[t])b.textContent=LABELS[t];});}\n"
    + "/* Nghe truyen trong: gop Thu vien + Them thanh mot khoi, an tim/sap xep khi chua co sach */\n"
    + "function fixStoryMerge(){var lib=$('storyLibrary'),add=$('story-zone-add'),zone=$('story-zone-library');if(!lib||!add||!zone)return;var empty=/Chưa có truyện nào|thư viện trống/i.test(lib.textContent);var sc=$('screen-doc-truyen');if(sc)sc.classList.remove('storyMerged');/* WS1015: thu vien la chinh, Them truyen gon cuoi trang sau nut + */if(add.parentNode===zone&&zone.parentNode)zone.parentNode.insertBefore(add,zone.nextSibling);var h=add.querySelector('h3');if(h)h.style.display='';if(!add.dataset.ws1015){add.dataset.ws1015='1';var body=document.createElement('div');body.id='storyAddBody';Array.from(add.childNodes).forEach(function(n){if(n!==h)body.appendChild(n);});var tg=document.createElement('button');tg.type='button';tg.id='storyAddToggle';tg.textContent='Mở phần thêm truyện';tg.setAttribute('aria-expanded','false');tg.onclick=function(){var open=body.hidden;body.hidden=!open;tg.setAttribute('aria-expanded',String(open));tg.textContent=open?'Thu gọn phần thêm truyện':'Mở phần thêm truyện';};body.hidden=true;add.append(tg,body);}var eb=lib.querySelector('.emptyAddBtn');if(eb&&!eb.dataset.ws1015){eb.dataset.ws1015='1';eb.textContent='+ Thêm truyện';eb.onclick=function(){var tg=$('storyAddToggle'),bd=$('storyAddBody');if(bd&&bd.hidden&&tg)tg.click();add.scrollIntoView({behavior:'smooth',block:'start'});};}}\n"
    + "/* Cai dat cuoi: bo tieu de trung tab May tinh cua toi, hang gon mot dong */\n"
    + "function fixSettingsDup(){document.querySelectorAll('#may-cua-toi>h2,#may-cua-toi>summary').forEach(function(h){h.classList.add('advDupHead');});var mt=document.querySelector('#may-cua-toi .advToggle');if(mt&&!mt.dataset.ws1012){mt.dataset.ws1012='1';mt.click();mt.classList.add('advDupHead');}}\n"
    + "function fixAll12(){grow($('freePrompt'));fixSuggest();fixStoryMerge();fixSettingsDup();}\n"
    + "fixAll12();new MutationObserver(function(){fixAll12();}).observe(document.body,{childList:true,subtree:true});\n"
    + "})();</script>\n"
+ "<style>/* WS1013 ma sat anh WS1012 */\n"
    + ".micHint{display:none!important}#lamp:not(.on):not(.rec):not(.busy){display:none!important}\n"
    + "#storyAddBtn:disabled{opacity:.55;cursor:not-allowed}#storyAddHint{font-size:.92rem}\n"
    + ".nowrapBtn{white-space:nowrap}\n"
    + "</style>\n"
    + "<script>(function(){var b=document.getElementById('storyAddBtn');if(b){b.title='Chọn tệp, dán liên kết hoặc dán nội dung truyện trước';b.setAttribute('aria-describedby','storyAddHint');}})();</script>\n"

+ "<style>/* WS1016 ma sat anh WS1015 */\n"
+ "#story-zone-cast.castSheet{display:none!important}\n"
+ "body.caiStoryOpened #story-zone-cast.castSheet.castOpen{display:block!important;bottom:9.5rem;max-height:min(60dvh,560px)}\n"
+ "#story-zone-resume.hasBook .emptyHint,#story-zone-resume.hasBook .resumeAddDup{display:none!important}\n"
+ "#storyLibrary .attachChip span{display:block!important;-webkit-line-clamp:unset!important;overflow:visible!important;overflow-wrap:anywhere;white-space:normal}\n"
+ "#storyLibrary .attachChip{overflow:visible;min-width:0}\n"
+ "#storyLibrary .storyProg{display:block;overflow:visible;overflow-wrap:anywhere;white-space:normal;line-height:1.4}\n"
+ "@media(max-width:700px){#storyLibrary{grid-template-columns:repeat(2,minmax(0,1fr))}}\n"
+ ".advToggle{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;height:auto;line-height:1.35}\n"
+ "</style>\n"
+ "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
+ "function fix16(){var cz=$('story-zone-cast');var opened=!!window.__caiStoryOpened;document.body.classList.toggle('caiStoryOpened',opened);\n"
+ "if(cz&&(!opened||$('screen-doc-truyen')&&$('screen-doc-truyen').hidden)){cz.classList.remove('castOpen');cz.hidden=true;}\n"
+ "var rz=$('story-zone-resume'),lib=$('storyLibrary');if(rz&&lib){var hasBook=!!lib.querySelector('.attachChip:not(.storyAddingCard)')||!!$('storyResumeRecent');rz.classList.toggle('hasBook',hasBook);if(!hasBook&&!opened)rz.style.display='none';else if(hasBook)rz.style.display='';\n"
+ "var tg=$('storyAddToggle');if(tg)tg.style.display=hasBook?'':'none';rz.querySelectorAll('button').forEach(function(b){if(/^(\\+ )?Thêm truyện$/.test(b.textContent.trim())&&hasBook)b.classList.add('resumeAddDup');});}}\n"
+ "document.addEventListener('click',function(e){var ex=e.target.closest&&e.target.closest('#sfExpand');var cz=$('story-zone-cast');\n"
+ "if(ex&&cz){if(!window.__caiStoryOpened){cz.classList.remove('castOpen');cz.hidden=true;}else{cz.hidden=false;cz.classList.toggle('castOpen');}}\n"
+ "if(e.target.closest&&e.target.closest('#castSheetClose,#storyCloseBtn,#sfClose')&&cz){cz.classList.remove('castOpen');cz.hidden=true;}\n"
+ "setTimeout(function(){fix16();if(cz&&cz.classList.contains('castOpen'))cz.hidden=false;},0);},true);\n"
+ "fix16();new MutationObserver(function(){fix16();}).observe(document.body,{childList:true,subtree:true});setInterval(fix16,700);\n"
+ "})();</script>\n"

 + "<style>/* WS1026 giao dien: 13 loi ra 6 man */\n"
 + ".storySheet[hidden]{display:none!important}\n.card[hidden]{display:none!important}\n"
 + ".toolGrid small{display:block!important;-webkit-line-clamp:unset!important;overflow:visible!important;line-height:1.4}\n"
 + "@media(max-width:700px){#storyFloat{bottom:calc(var(--cai-nav-h,88px) + .6rem)!important}#storyFloat .sfTitle{white-space:normal!important;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.25}}\n"
 + "#storyReadBar{flex-wrap:nowrap!important}#storyReadBar button{flex:0 0 auto;padding:.4rem .6rem!important}\n"
 + "@media(max-width:460px){#storyChapTitle{display:none!important}#storyReadBar{justify-content:center}}\n"
 + ".ws1026Fold>summary{cursor:pointer;font-weight:700;font-size:1.05rem;padding:.4rem 0;min-height:44px;list-style-position:outside}\n"
 + ".ws1026Fold{margin:0}\n"
 + "#workSearch{width:100%;max-width:24rem;min-height:48px}\n"
 + ".libIconBtn{width:auto!important;padding:0 .7rem!important;border-radius:999px!important;font-size:.92rem!important}\n"
 + ".storyLibTools{flex-wrap:wrap!important}\n#storyLibrary .storyMore{position:static!important;align-self:flex-start}\n#storyLibrary .storyMore>summary{font-size:.92rem!important;width:fit-content!important;height:auto!important;min-width:0!important;min-height:40px!important;padding:.3rem .9rem!important;border:1px solid #c9d8cf;border-radius:999px!important;background:#eef3f0;white-space:nowrap;box-sizing:border-box}\n.storyLibTools input[type=search]{flex:1 1 100%!important}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "/* Thanh noi khong che dieu huong duoi: do chieu cao nav that */\n"
 + "function navH(){var n=$('appNav');if(n&&n.getBoundingClientRect().height>0&&getComputedStyle(n).position==='fixed')document.documentElement.style.setProperty('--cai-nav-h',Math.round(n.getBoundingClientRect().height)+'px');}\n"
 + "navH();window.addEventListener('resize',navH);setInterval(navH,1500);\n"
 + "/* Nut thu vien co chu, khong chi bieu tuong */\n"
 + "/* Ma ky thuat lich -> loi thuong */\n"
 + "var SCHED={'cai-catalog-expiry':'kiểm tra hạn danh mục dịch vụ','cai-catalog':'cập nhật danh mục dịch vụ','cai-noreg':'kiểm tra dịch vụ miễn phí','cai-monitor':'CAI tự chạy nền'};\n"
 + "window.caiSchedName=function(n){var k=String(n||'').trim();if(SCHED[k])return SCHED[k];return k.replace(/^cai-/,'').replace(/[-_]+/g,' ');};\n"
 + "function fixSched(){document.querySelectorAll('li,button,span,p').forEach(function(e){if(e.children.length)return;var t=e.textContent;Object.keys(SCHED).forEach(function(k){if(t.indexOf(k)>=0)e.textContent=t.split(k).join(SCHED[k]);});});}\n"
 + "/* Cong cu: chi mo dung muc da chon, khong trung the + muc gop */\n"
 + "function toolsFold(){var sap=$('sap-xep'),ocr=$('ocr-doc-chu');[sap,ocr].forEach(function(el){if(el&&!el.dataset.ws1026open)el.hidden=true;});\n"
 + "document.querySelectorAll('.toolGrid [data-tool]').forEach(function(b){if(b.dataset.ws1026)return;b.dataset.ws1026='1';b.addEventListener('click',function(){var t=b.dataset.tool;var el=t==='sap-xep'?sap:(t==='ocr'?ocr:null);[sap,ocr].forEach(function(x){if(x){x.hidden=x!==el;if(x===el)x.dataset.ws1026open='1';else delete x.dataset.ws1026open;}});if(el)setTimeout(function(){el.scrollIntoView({behavior:'smooth',block:'start'});},60);});});}\n"
 + "/* Man dai: gop muc phu thanh muc gap, giu muc chinh mo san */\n"
 + "function foldCard(el,title){if(!el||el.dataset.ws1026fold)return;el.dataset.ws1026fold='1';var d=document.createElement('details');d.className='ws1026Fold';var sm=document.createElement('summary');sm.textContent=title||((el.querySelector('h2,h3')||{}).textContent||'Xem thêm');d.appendChild(sm);while(el.firstChild)d.appendChild(el.firstChild);el.appendChild(d);}\n"
 + "function foldScreens(){['lich-su','viec-do'].forEach(function(id){foldCard($(id));});\n"
 + "document.querySelectorAll('#screen-viec-cua-toi > section.card').forEach(function(c){var h=(c.querySelector('h2')||{}).textContent||'';if(/Việc mẫu/.test(h))foldCard(c,h);});\n"
 + "['goi-cai','mac-dinh-theo-mang','ca-nhan-hoa'].forEach(function(id){foldCard($(id));});\n"
 + "document.querySelectorAll('#screen-cai-dat > section.card').forEach(function(c){var h=(c.querySelector('h2')||{}).textContent||'';if(/Dễ nhìn/.test(h))foldCard(c,h);});\n"
 + "document.querySelectorAll('#screen-tro-giup > section.card').forEach(function(c){var h=(c.querySelector('h2,h3')||{}).textContent||'';if(/^Bước \\d/.test(h.trim()))foldCard(c,h.trim());});}\n"
 + "/* Chon thu muc: hien ten than thien, khong lo duong dan ky thuat */\n"
 + "function friendlyDir(p){var x=String(p||'').replace(/\\/+$/,'');if(!x)return 'Thư mục nhà của bạn';var parts=x.split('/').filter(Boolean);var last=parts[parts.length-1]||x;var MAP={home:'Thư mục nhà',Downloads:'Tải xuống',Documents:'Tài liệu',Desktop:'Màn hình nền',Pictures:'Ảnh',Music:'Nhạc',Videos:'Video',tmp:'Thư mục tạm'};return MAP[last]||last;}\n"
 + "window.caiFriendlyDir=friendlyDir;\n"
 + "function fixOrg(){var panel=$('organizePicker');if(!panel)return;panel.querySelectorAll('p').forEach(function(p){var m=p.textContent.match(/^Đang xem: (.+)$/);if(m&&m[1].charAt(0)==='/')p.textContent='Đang xem: '+friendlyDir(m[1]);});var msg=$('organizeMsg');if(msg){var m2=msg.textContent.match(/^Đã chọn thư mục: (.+)\\. Bấm/);if(m2)msg.textContent='Đã chọn thư mục: '+friendlyDir(m2[1])+'. Bấm Xem trước kế hoạch để CAI xem giúp.';}}\n"
 + "/* Panel Aa dong khi tai lai / doi man */\n"
 + "var sh=$('storySheet');if(sh)sh.hidden=true;\n"
 + "function fixAll26(){fixSched();toolsFold();foldScreens();fixOrg();}\n"
 + "document.querySelectorAll('[data-screen=\"doc-truyen\"]').forEach(function(b){b.addEventListener('click',function(){setTimeout(function(){if(window.caiStoryLibLoad)window.caiStoryLibLoad();},80);});});\n"
 + "fixAll26();new MutationObserver(function(){fixAll26();}).observe(document.body,{childList:true,subtree:true});\n"
 + "})();</script>\n"
 + "<style>/* WS1030b ra soat giao dien 6 man: sua 7 loi nang/trung + nhe */\n"
 + "@media(max-width:860px){#appNav{display:grid!important;grid-template-columns:repeat(6,minmax(0,1fr));gap:2px;padding:.35rem .25rem calc(.35rem + env(safe-area-inset-bottom))!important;-webkit-mask-image:none!important;mask-image:none!important}\n"
 + "#appNav button[data-screen]{display:flex!important;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-width:0;min-height:56px;padding:.3rem .1rem;font-size:.72rem;line-height:1.15;text-align:center;white-space:normal}\n"
 + "#appNav button[data-screen] span{display:block;font-size:1.05rem}\n"
 + "#appNav #navMore,#moreSheet,#appNav button[data-screen=\"nang-cao\"]{display:none!important}}\n"
 + "#storyLibrary .storyMore>summary{color:#17352a;background:#eef3f0}\n"
 + "@media(prefers-color-scheme:dark){#storyLibrary .storyMore>summary{color:#e8efec;background:#223129;border-color:#3d5c4d}}\n"
 + "html[data-theme=dark] #storyLibrary .storyMore>summary{color:#e8efec;background:#223129;border-color:#3d5c4d}\n"
 + ".ws1030lab{display:block;font-size:.68rem;font-weight:600;line-height:1.1;margin-top:1px}\n"
 + "#attach,#mic,#freeRun,#handsBtn{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:0;min-width:56px;min-height:52px;border-radius:16px!important;width:auto!important;height:auto!important;padding:.35rem .5rem!important}\n"
 + "#freeRun{min-width:64px}\n"
 + "#handsBtn svg{width:22px;height:22px}\n"
 + "#trBar{display:flex!important;flex-wrap:nowrap!important;flex:1 1 100%;min-width:0}\n"
 + "#trBar select{flex:1 1 58px;min-width:58px;min-height:44px;padding:.3rem .2rem}\n"
 + "#trSwap{flex:0 0 auto;min-height:44px;padding:.3rem .4rem;font-size:.8rem;white-space:nowrap}\n"
 + "#trGo{flex:0 0 auto;min-height:44px;padding:.3rem .7rem}\n"
 + ".storyLibTools input[type=search]{flex:1 1 150px!important;min-width:0}\n"
 + ".storyLibTools select,.storyLibTools button{min-height:44px}\n"
 + ".ws1030fold>summary{cursor:pointer;font-weight:700;min-height:44px;padding:.4rem 0}\n"
 + ".ws1030status{border:0!important;box-shadow:none!important;background:transparent!important;cursor:default!important;font-weight:700;text-align:left;padding-left:0!important}\n"
 + "#navMachine{cursor:pointer;text-decoration:underline;text-underline-offset:3px}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "var SCHED={'cai-catalog-expiry':'kiểm tra hạn danh mục dịch vụ','cai-catalog':'cập nhật danh mục dịch vụ','cai-noreg':'kiểm tra dịch vụ miễn phí','cai-monitor':'CAI tự kiểm tra'};\n"
 + "function label(id,text){var b=$(id);if(!b||b.querySelector('.ws1030lab'))return;var s=document.createElement('span');s.className='ws1030lab';s.textContent=text;b.appendChild(s);}\n"
 + "function fixChat(){label('attach','Đính kèm');label('mic','Nói');label('freeRun','Gửi');label('handsBtn','Rảnh tay');label('optionsToggle','Tùy chọn');\n"
 + " var sw=$('trSwap');if(sw&&sw.textContent.indexOf('Đổi chiều')<0)sw.textContent='⇄ Đổi chiều';\n"
 + " var bar=$('trBar');if(bar){var go=[].slice.call(bar.querySelectorAll('button')).filter(function(b){return b.id!=='trSwap';})[0];if(go&&!go.id)go.id='trGo';}}\n"
 + "function fixStory(){document.querySelectorAll('#storyLibrary .storyMore>summary').forEach(function(s){if(s.textContent.trim()==='Thêm')s.textContent='Lựa chọn';});\n"
 + " var rz=$('story-zone-resume');if(rz){var sr=$('storyResume');var hasR=!!rz.querySelector('#storyResumeRecent')||!!(sr&&!sr.hidden&&sr.textContent.trim());rz.style.display=hasR?'':'none';}}\n"
 + "function fixWork(){var sc=$('screen-viec-cua-toi');if(!sc)return;\n"
 + " sc.querySelectorAll('p,li,span,div').forEach(function(e){if(e.children.length)return;var t=e.textContent;\n"
 + "  if(/· lịch \\d+ · cập nhật lúc \\d/.test(t))e.textContent=t.replace(/ · lịch \\d+ · cập nhật lúc [\\d:]+/,'');\n"
 + "  Object.keys(SCHED).forEach(function(k){if(e.textContent.indexOf(k)>=0)e.textContent=e.textContent.split(k).join(SCHED[k]);});});\n"
 + " sc.querySelectorAll('h3,h4,p').forEach(function(h){if(h.dataset.ws1030||!/^Lịch đang lập/.test(h.textContent.trim()))return;\n"
 + "  var list=h.nextElementSibling;if(!list||!/^(UL|OL|DIV)$/.test(list.tagName))return;h.dataset.ws1030='1';\n"
 + "  var d=document.createElement('details');d.className='ws1030fold';var sm=document.createElement('summary');\n"
 + "  sm.textContent='Lịch tự động của CAI — bấm để xem';h.parentNode.insertBefore(d,h);d.append(sm,h,list);});}\n"
 + "function fixSettings(){var sc=$('screen-cai-dat');if(!sc)return;\n"
 + " sc.querySelectorAll('button').forEach(function(b){if(/^Đã đồng ý/.test(b.textContent.trim()))b.classList.add('ws1030status');});\n"
 + " sc.querySelectorAll('*').forEach(function(g){if(/^quyền của bạn$/i.test(g.textContent.trim())&&!g.closest('.card')&&g.id!=='screen-cai-dat')g.style.setProperty('display','none','important');});if(sc.dataset.ws1030moved)return;var agreed=[].slice.call(sc.querySelectorAll('button')).some(function(b){return /^Đã đồng ý/.test(b.textContent.trim());});\n"
 + " if(!agreed)return;var card=[].slice.call(sc.querySelectorAll(':scope > section.card,:scope > div.card')).filter(function(c){return /QUYỀN CỦA BẠN|Cho phép CAI làm việc/.test(c.textContent);})[0];\n"
 + " var adv=$('cai-advanced');if(card&&adv&&card.nextElementSibling!==adv){sc.insertBefore(card,adv);sc.dataset.ws1030moved='1';}sc.querySelectorAll('.groupHead').forEach(function(g){if(/QUYỀN CỦA BẠN/.test(g.textContent))g.style.display='none';});}\n"
 + "function fixText(){var map=[['het quota','het luot mien phi'],['hết quota','hết lượt miễn phí'],\n"
 + " ['Chưa tìm.','Bạn chưa tìm gì. Gõ vài từ ở ô trên, ví dụ: mất mạng, rồi bấm Tìm trợ giúp.'],\n"
 + " ['Số đo thật CPU, bộ nhớ, ổ đĩa, mạng.','Số đo thật của máy: bộ xử lý, bộ nhớ, ổ đĩa, mạng.'],\n"
 + " ['không tự sửa máy thật hay cài driver. Nút thử chỉ diễn tập trong thư mục giả.','không tự sửa máy thật hay cài trình điều khiển. Nút thử chỉ diễn tập trong thư mục thử an toàn.'],\n"
 + " ['Thử dọn máy (thư mục giả)','Thử dọn máy (thư mục thử an toàn)'],\n"
 + " ['Chưa kiểm tra.','Máy chưa được kiểm tra. Bấm “Kiểm tra máy giúp tôi” để xem kết quả.']];\n"
 + " document.querySelectorAll('#screen-tro-giup p,#screen-tro-giup li,#screen-cong-cu p,#screen-cong-cu button,#screen-cong-cu small').forEach(function(e){\n"
 + "  if(e.children.length)return;var t=e.textContent;if(/Bạn chưa tìm gì|Máy chưa được kiểm tra/.test(t))return;map.forEach(function(m){if(t.indexOf(m[0])>=0)t=t.split(m[0]).join(m[1]);});\n"
 + "  if(t!==e.textContent)e.textContent=t;});\n"
 + " var nm=$('navMachine');if(nm&&/cần chú ý/.test(nm.textContent)&&nm.textContent.indexOf('Công cụ')<0){\n"
 + "  nm.textContent=nm.textContent+' — bấm để xem ở Công cụ';nm.setAttribute('role','button');nm.tabIndex=0;\n"
 + "  nm.onclick=function(){window.caiShowScreen('cong-cu');};}}\n"
 + "var queued=false;\n"
 + "function fixAll30(){queued=false;fixChat();fixStory();fixWork();fixSettings();fixText();}\n"
 + "function queue(){if(queued)return;queued=true;requestAnimationFrame(fixAll30);}\n"
 + "fixAll30();new MutationObserver(queue).observe(document.body,{childList:true,subtree:true});\n"
 + "})();\n"
 + "</script>\n"
 + "<style>/* WS1034 sua 18 nhom loi test that 6 tab */\n"
 + "details>summary,.advToggle,.storyMore>summary,button{color:#17352a}\n"
 + "details>summary{cursor:pointer;font-weight:700;min-height:44px;padding:.55rem .7rem;border:1px solid #b9cec2;border-radius:12px;background:#eef3f0;list-style-position:inside}\n"
 + "details>summary::marker{color:#0a7a5c}\n"
 + "@media(prefers-color-scheme:dark){details>summary,.advToggle{color:#e8efec!important;background:#223129!important;border-color:#3d5c4d!important}}\n"
 + "html[data-theme=dark] details>summary,html[data-theme=dark] .advToggle{color:#e8efec!important;background:#223129!important;border-color:#3d5c4d!important}\n"
 + "#appNav{position:sticky;top:0;align-self:start;z-index:40}\n"
 + "#appNav button[aria-current=page]{outline:3px solid #0a7a5c;outline-offset:-3px;font-weight:800}\n"
 + "#moreSheet{left:1rem!important;right:auto!important}\n"
 + ".card{scroll-margin-top:1rem}\n"
 + "input[type=checkbox]{width:20px;height:20px;vertical-align:-4px;flex:0 0 auto}\n"
 + "label:has(>input[type=checkbox]){display:flex;align-items:center;gap:.55rem;min-height:44px}\n"
 + ".ws1034sel{outline:3px solid #0a7a5c!important;background:#dff3e8!important;font-weight:800!important}\n"
 + "#revokeConsent,#upDeleteKey{color:#b3261e!important;border:2px solid #b3261e!important;background:#fff5f4!important;font-weight:800}\n"
 + "button:disabled{opacity:.45;cursor:not-allowed}\n"
 + ".ws1034msg{font-weight:700;color:#8a4b00}\n"
 + "#ocrFile{max-width:100%}#ocrResult{width:100%;min-height:9rem;box-sizing:border-box}\n"
 + "#sentryDsn{min-width:0!important;width:min(100%,34rem);box-sizing:border-box}\n"
 + ".svcDetail{display:block!important;color:inherit}\n"
 + "#machineCards svg{overflow:visible}#may-cua-toi{padding-left:1.4rem}\n"
 + "#screen-tro-giup button{white-space:nowrap}\n"
 + ".screen{padding-bottom:2rem!important}\n"
 + ".toolGrid>*:empty{display:none!important}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "function txt(e){return e?e.textContent.trim():'';}\n"
 + "function say(id,m){var e=$(id);if(e){e.textContent=m;e.classList.add('ws1034msg');}}\n"
 + "/* 8+18 dieu huong + tieu de cua so */\n"
 + "var TITLES={'giao-viec':'Trò chuyện','viec-cua-toi':'Công việc','doc-truyen':'Nghe truyện','cong-cu':'Công cụ','cai-dat':'Cài đặt','tro-giup':'Trợ giúp'};\n"
 + "function fixNav(){var cur='giao-viec';Object.keys(TITLES).forEach(function(k){var sc=$('screen-'+k);if(sc&&!sc.hidden)cur=k;});\n"
 + " document.title='CAI — '+TITLES[cur];\n"
 + " document.querySelectorAll('#appNav button[data-screen]').forEach(function(b){var on=b.dataset.screen===cur;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});}\n"
 + "/* 1 trang tren trang: summary khong chu thi gan chu */\n"
 + "function fixSummary(){document.querySelectorAll('summary').forEach(function(s){if(!txt(s))s.textContent='Lựa chọn';s.setAttribute('aria-label',txt(s));});\n"
 + " document.querySelectorAll('#storyLibrary .storyMore>summary').forEach(function(s){if(txt(s)==='Thêm')s.textContent='Lựa chọn';});}\n"
 + "/* 2+11 Cong viec: so dem khop dong that, bo ma bam, viec trung ten, chua xong co ly do/thu lai */\n"
 + "function fixWork(){var sc=$('screen-viec-cua-toi');if(!sc)return;var body=$('workBody');if(!body)return;\n"
 + " var rows=[].slice.call(body.querySelectorAll('li,article,div,p'));\n"
 + " var running=rows.filter(function(e){return /Đang làm:|vẫn đang chạy|đang chạy/.test(e.textContent)&&e.children.length<8;}).length;\n"
 + " var waiting=rows.filter(function(e){return /Đang chờ/.test(e.textContent)&&e.children.length<8;}).length;\n"
 + " sc.querySelectorAll('p,div,span').forEach(function(e){if(e.children.length)return;var t=e.textContent;\n"
 + "  if(/^Đang làm \\d+ · Đang chờ \\d+/.test(t.trim()))e.textContent='Đang làm '+Math.max(running,0)+' · Đang chờ '+Math.max(waiting,0);\n"
 + "  if(/WS\\d+|[a-f0-9]{8,}/.test(t)&&/Đang làm|Đang chờ/.test(t))e.textContent=t.replace(/WS\\d+[^·]*/g,'một việc của CAI').replace(/·\\s*[a-f0-9]{8,}/g,'').replace(/\\s+/g,' ');});\n"
 + " var seen={};body.querySelectorAll('li,article').forEach(function(r){var h=r.querySelector('h3,h4,strong');if(!h)return;var n=txt(h);\n"
 + "  if(/^Việc miễn phí lúc/.test(n)){seen[n]=(seen[n]||0)+1;if(seen[n]>1)h.textContent=n+' (việc '+seen[n]+')';}\n"
 + "  if(/Chưa xong/.test(r.textContent)&&!r.querySelector('.ws1034retry')){var p=document.createElement('p');p.className='ws1034retry';\n"
 + "   p.textContent='Chưa xong: CAI chưa rõ lý do từ nhật ký này. ';var b=document.createElement('button');b.type='button';b.textContent='Thử lại việc này';\n"
 + "   b.onclick=function(){window.caiShowScreen('giao-viec');var i=$('freePrompt');if(i){i.value='Làm lại việc chưa xong: '+n;i.focus();}};p.appendChild(b);r.appendChild(p);}\n"
 + "  r.querySelectorAll('details').forEach(function(d){var s=d.querySelector('summary');if(s&&/Chi tiết kỹ thuật/.test(s.textContent)&&txt(d).length<80){var p2=document.createElement('p');p2.textContent='Chưa có thêm chi tiết dễ hiểu cho việc này.';d.appendChild(p2);}});});}\n"
 + "/* 3+13 Cong cu may: het ket tai, so thap phan phay, bo lap boilerplate */\n"
 + "var machineSince=Date.now();\n"
 + "function fixMachine(){var sum=$('machineSummary'),cards=$('machineCards'),todo=$('machineTodo');if(!sum)return;\n"
 + " if(/Đang xem tình trạng máy/.test(sum.textContent)&&cards&&txt(cards))sum.textContent='Đã đo xong tình trạng máy. Số dưới đây là lần đo gần nhất.';\n"
 + " else if(/Đang xem tình trạng máy/.test(sum.textContent)&&Date.now()-machineSince>4000){sum.textContent='Chưa đo xong máy. Bấm “Kiểm tra máy giúp tôi” để đo lại.';if(todo&&/Chưa có việc/.test(todo.textContent))todo.innerHTML='<p>Chưa kết luận được vì chưa đo xong máy.</p>';}\n"
 + " var sc=$('may-cua-toi');if(sc)sc.querySelectorAll('p,li,span,td,small').forEach(function(e){if(e.children.length)return;var nt=e.textContent.replace(/(\\d)\\.(\\d)/g,'$1,$2');if(nt!==e.textContent)e.textContent=nt;});\n"
 + " if(todo){var seen={},items=todo.querySelectorAll('li,p');items.forEach(function(e){var t=txt(e);if(seen[t])e.remove();seen[t]=1;});}}\n"
 + "/* 4 OCR co cho chon file that */\n"
 + "function fixOcr(){var card=$('ocr-doc-chu');if(!card||$('ocrFile'))return;\n"
 + " card.querySelectorAll('p small,p').forEach(function(e){if(/VLM/.test(e.textContent))e.textContent='CAI đọc chữ trong ảnh, hóa đơn, PDF scan ngay trên máy này. Chỉ khi bạn tick “tài liệu công khai” ở dưới và máy đọc chưa được, CAI mới gửi file tới dịch vụ đọc dự phòng ẩn danh, không cần khóa và không tự trừ tiền.';});\n"
 + " var wrap=document.createElement('div');wrap.innerHTML='<p><label>Chọn ảnh hoặc PDF để đọc chữ <input type=\"file\" id=\"ocrFile\" aria-label=\"Chọn ảnh hoặc PDF để đọc chữ\" accept=\".pdf,.png,.jpg,.jpeg,.webp,.tiff,.bmp,.docx,.xlsx,.pptx,image/*,application/pdf\"></label></p>'\n"
 + " +'<p><label><input type=\"checkbox\" id=\"ocrPublic\" aria-label=\"Tài liệu công khai\"> Đây là tài liệu công khai, cho phép đọc dự phòng trên mạng nếu máy đọc chưa được</label></p>'\n"
 + " +'<p><button type=\"button\" id=\"ocrRead\">Đọc chữ từ file này</button> <button type=\"button\" id=\"ocrCopy\" hidden>Sao chép chữ đã đọc</button></p>'\n"
 + " +'<p id=\"ocrReadMsg\" role=\"status\"></p><textarea id=\"ocrResult\" hidden readonly aria-label=\"Chữ đã đọc được\"></textarea>';\n"
 + " card.appendChild(wrap);\n"
 + " $('ocrRead').onclick=function(){var f=$('ocrFile').files[0];if(!f){say('ocrReadMsg','Bạn chọn một ảnh hoặc PDF trước nhé.');$('ocrFile').focus();return;}\n"
 + "  if(f.size>10*1024*1024){say('ocrReadMsg','File lớn hơn 10 MB. Bạn chọn file nhỏ hơn hoặc ít trang hơn nhé.');return;}\n"
 + "  say('ocrReadMsg','Đang đọc chữ, bạn chờ một chút…');var rd=new FileReader();\n"
 + "  rd.onload=function(){var b64=String(rd.result).split(',')[1]||'';fetch('/api/ocr',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'read',name:f.name,dataBase64:b64,publicDocument:$('ocrPublic').checked})}).then(function(x){return x.json();}).then(function(r){say('ocrReadMsg',r.notice||(r.ok?'Đã đọc xong.':'Chưa đọc được file này.'));var t=$('ocrResult');t.hidden=!r.text;t.value=r.text||'';$('ocrCopy').hidden=!r.text;}).catch(function(){say('ocrReadMsg','Chưa đọc được file này. Kiểm tra lại file rồi thử lại giúp CAI.');});};\n"
 + "  rd.readAsDataURL(f);};\n"
 + " $('ocrCopy').onclick=function(){var t=$('ocrResult');t.select();if(navigator.clipboard)navigator.clipboard.writeText(t.value);say('ocrReadMsg','Đã sao chép chữ đã đọc.');};}\n"
 + "/* 5 khoa API che + nut khoa dung luc */\n"
 + "function fixKey(){var k=$('upKey');if(k){k.type='password';k.autocomplete='off';}\n"
 + " document.querySelectorAll('#keyInputs input').forEach(function(i){i.type='password';i.autocomplete='off';});\n"
 + " var save=$('upSave'),del=$('upDeleteKey'),st=$('upStatus');var hasKey=st&&/Đã có khóa/.test(st.textContent);\n"
 + " if(save)save.disabled=!(k&&k.value.trim())&&!hasKey;\n"
 + " if(del)del.disabled=!hasKey;\n"
 + " if(k&&!k.dataset.ws1034){k.dataset.ws1034='1';k.addEventListener('input',fixKey);}}\n"
 + "/* 6 trang thai quyen ro rang */\n"
 + "function fixConsent(){var msg=txt($('consentMsg')),agree=$('agree'),view=$('viewOnly'),rev=$('revokeConsent');\n"
 + " var granted=/Đã cấp quyền|Đã đồng ý/.test(msg)||(agree&&/^Đã đồng ý/.test(txt(agree)));\n"
 + " var viewOnly=/^Đang ở chế độ chỉ xem/.test(msg);\n"
 + " [[agree,granted],[view,viewOnly]].forEach(function(p){if(p[0]){p[0].classList.toggle('ws1034sel',!!p[1]);p[0].setAttribute('aria-pressed',String(!!p[1]));\n"
 + "  if(p[1]&&p[0].textContent.indexOf('✓')<0)p[0].textContent='✓ '+p[0].textContent;}});\n"
 + " if(rev){rev.disabled=!granted&&!viewOnly;rev.title=rev.disabled?'Bạn chưa cấp quyền nên chưa cần bỏ':'Bỏ quyền đã cho CAI';}}\n"
 + "/* 7 nut trong khong im lang */\n"
 + "function guard(id,inputId,msg,msgId){var b=$(id);if(!b||b.dataset.ws1034guard)return;b.dataset.ws1034guard='1';\n"
 + " b.addEventListener('click',function(ev){var i=$(inputId);if(i&&!i.value.trim()){ev.preventDefault();ev.stopImmediatePropagation();say(msgId,msg);i.focus();}},true);}\n"
 + "function fixEmpty(){guard('freeRun','freePrompt','Bạn gõ điều muốn hỏi hoặc giao việc trước nhé.','caiStatus');\n"
 + " guard('trGo','freePrompt','Bạn gõ đoạn chữ muốn dịch vào ô Trò chuyện trước nhé.','caiStatus');\n"
 + " guard('kbFind','kbSearch','Bạn gõ vài từ cần trợ giúp trước, ví dụ: mất mạng.','kbMsg');\n"
 + " guard('supportSend','supportInput','Bạn gõ câu hỏi trước nhé, ví dụ: làm sao đổi giọng đọc?','supportMsg');\n"
 + " var add=$('storyAddBtn');if(add&&!add.dataset.ws1034guard){add.dataset.ws1034guard='1';add.addEventListener('click',function(){setTimeout(function(){var hint=$('storyAddHint');if(hint&&!txt(hint))hint.textContent='Chọn tệp, dán liên kết hoặc dán nội dung truyện trước.';},50);});}}\n"
 + "/* 9+10+18 Tro chuyen */\n"
 + "function fixChat(){var strip=$('chatRecentStrip');if(strip){var lab=strip.querySelector('strong');var allDone=/Đã xong/.test(strip.textContent)&&!/Đang làm|Đang chờ/.test(strip.textContent);\n"
 + "  if(lab){var lt=allDone?'Việc gần đây':'Tiếp tục việc đang dở';if(lab.textContent!==lt)lab.textContent=lt;}}\n"
 + " var modeChat=$('modeChat'),modeTask=$('modeTask');var title=document.querySelector('#screen-giao-viec h2');\n"
 + " if(title&&modeChat&&modeTask){var tt=modeChat.classList.contains('active')?'Hỏi nhanh':'Giao việc';if(title.textContent!==tt)title.textContent=tt;}\n"
 + " document.querySelectorAll('.suggestChip,.toolChip').forEach(function(c){c.title='Bấm để điền sẵn vào ô nhập, chưa chạy ngay';c.setAttribute('aria-label',txt(c)+' — điền sẵn, chưa chạy ngay');});\n"
 + " var mic=$('mic');if(mic)mic.title='Chạm để nói, chạm lại để dừng. Giữ lâu để nói rảnh tay.';\n"
 + " if(mic&&!$('micHint')){var h=document.createElement('small');h.id='micHint';h.textContent='Micro: chạm để nói, chạm lại để dừng.';mic.parentNode.appendChild(h);}}\n"
 + "/* 12 Nghe truyen */\n"
 + "function fixStory(){var q=$('storyLibSearch'),lib=$('storyLibrary');\n"
 + " if(q&&lib&&!$('storyNoResult')){var p=document.createElement('p');p.id='storyNoResult';p.hidden=true;p.textContent='Không tìm thấy truyện nào khớp. Bạn thử gõ ngắn hơn nhé.';lib.parentNode.insertBefore(p,lib);\n"
 + "  q.addEventListener('input',function(){setTimeout(function(){var any=[].slice.call(lib.querySelectorAll('.attachChip')).some(function(c){return c.style.display!=='none';});p.hidden=any||!q.value.trim();},30);});}\n"
 + " document.querySelectorAll('#storyLibrary .attachChip').forEach(function(c){if(!c.querySelector('img')&&!c.querySelector('.ws1034cover')){var d=document.createElement('div');d.className='ws1034cover';d.textContent='📖 Chưa có bìa';c.prepend(d);}\n"
 + "  if(/Bat Tu/.test(c.textContent))c.querySelectorAll('span,strong').forEach(function(e){if(txt(e)==='Bat Tu')e.textContent='Bất Tử (chưa rõ tác giả)';});});\n"
 + " ['slSpeed','sfSpeed','ssSpeed'].forEach(function(id){var s=$(id);if(!s||s.dataset.ws1034)return;s.dataset.ws1034='1';var lab=document.createElement('span');lab.id=id+'Val';\n"
 + "  function draw(){lab.textContent=' '+String(s.value).replace('.',',')+'×';}s.parentNode.insertBefore(lab,s.nextSibling);s.addEventListener('input',draw);draw();});}\n"
 + "/* 14 sap xep file + nhay trang */\n"
 + "function fixOrganize(){var prev=$('organizePreview'),dir=$('organizeDir');if(prev&&dir)prev.disabled=!dir.value.trim();\n"
 + " if(dir&&!dir.dataset.ws1034){dir.dataset.ws1034='1';dir.addEventListener('input',fixOrganize);}}\n"
 + "/* 15 Cai dat: tim dich vu, xoa bai hoc, ca nhan hoa trung */\n"
 + "function fixSettings(){var list=$('svcCatalogList');\n"
 + " if(list&&!$('svcSearch')){var inp=document.createElement('input');inp.id='svcSearch';inp.type='search';inp.placeholder='Tìm dịch vụ…';inp.setAttribute('aria-label','Tìm dịch vụ AI');\n"
 + "  list.parentNode.insertBefore(inp,list);inp.addEventListener('input',function(){var v=inp.value.trim().toLowerCase();\n"
 + "   list.querySelectorAll('.svcRow').forEach(function(r){r.style.display=!v||r.textContent.toLowerCase().indexOf(v)>=0?'':'none';});});}\n"
 + " var clear=$('rsiClear'),lessons=$('rsiLessons');if(clear)clear.disabled=!lessons||/Chưa có bài học/.test(lessons.textContent)||!txt(lessons);\n"
 + " var pers=$('ca-nhan-hoa');if(pers)pers.querySelectorAll('button').forEach(function(b){if(txt(b)==='Cá nhân hóa giao diện')b.hidden=true;});}\n"
 + "/* 16 Tro giup */\n"
 + "function fixHelp(){var b=$('kbFind');if(b&&b.textContent!=='Tìm')b.textContent='Tìm';var m=$('kbMsg');if(m&&/^Chưa tìm/.test(txt(m)))m.textContent='Bạn chưa tìm gì. Gõ vài từ ở ô trên rồi bấm Tìm.';\n"
 + " document.querySelectorAll('#screen-tro-giup button').forEach(function(x){if(/Bước (trước|tiếp)/.test(x.textContent))x.style.whiteSpace='nowrap';});}\n"
 + "var queued=false;\n"
 + "function fixAll34(){queued=false;fixNav();fixSummary();fixWork();fixMachine();fixOcr();fixKey();fixConsent();fixEmpty();fixChat();fixStory();fixOrganize();fixSettings();fixHelp();}\n"
 + "function queue34(){if(queued)return;queued=true;requestAnimationFrame(fixAll34);}\n"
 + "fixAll34();new MutationObserver(queue34).observe(document.body,{childList:true,subtree:true,characterData:true});setInterval(fixAll34,2000);\n"
 + "})();</script>\n"
 + "<style>/* WS1035 tong hop chat phu: 12 nhom moi, khong trung WS1034 */\n"
 + "@media(max-width:860px){main{grid-template-columns:1fr!important}#appNav{position:fixed!important;left:0;right:0;bottom:0;top:auto!important;width:auto!important;height:auto!important;flex-direction:row!important}.screen{padding-bottom:7rem!important}}\n"
 + "@media(prefers-color-scheme:dark){.stepFail,.runFail{color:#ffb4ab!important;background:#3a1714!important}.stepDone,.runDone{color:#9be7c4!important}}\n"
 + "html[data-theme=dark] .stepFail,html[data-theme=dark] .runFail{color:#ffb4ab!important;background:#3a1714!important}\n"
 + "html[data-theme=dark] .stepDone,html[data-theme=dark] .runDone{color:#9be7c4!important}\n"
 + "#resultBox{resize:none!important}\n"
 + "#appNav:focus-visible{outline:3px solid #0a7a5c;outline-offset:-3px}\n"
 + "button{min-height:44px}\n"
 + "</style>\n"
 + "<style>/* WS1038 mau sang/toi dong bo toan CAI: mot bo token duy nhat */\n"
 + ":root{--cai-bg:#f4f7f5;--cai-surface:#ffffff;--cai-surface2:#e9f0ec;--cai-text:#16211b;--cai-muted:#46594e;--cai-border:#bccfc2;--cai-accent-text:#076b50;--cai-danger:#b3261e;--cai-danger-bg:#fdecea;--cai-ok:#0b6b3a;--cai-ok-bg:#e2efe8;--cai-warn:#7a5200;--cai-warn-bg:#fff3c4;color-scheme:light}\n"
 + "@media(prefers-color-scheme:dark){:root:not([data-theme=light]){--cai-bg:#101613;--cai-surface:#18211c;--cai-surface2:#223129;--cai-text:#eef4f0;--cai-muted:#b7c4bc;--cai-border:#3a4d42;--cai-accent-text:#5eeab2;--cai-danger:#ffb4ab;--cai-danger-bg:#3a1714;--cai-ok:#9be7c4;--cai-ok-bg:#17352a;--cai-warn:#ffd97a;--cai-warn-bg:#3a2f10;color-scheme:dark}}\n"
 + "html[data-theme=dark]{--cai-bg:#101613;--cai-surface:#18211c;--cai-surface2:#223129;--cai-text:#eef4f0;--cai-muted:#b7c4bc;--cai-border:#3a4d42;--cai-accent-text:#5eeab2;--cai-danger:#ffb4ab;--cai-danger-bg:#3a1714;--cai-ok:#9be7c4;--cai-ok-bg:#17352a;--cai-warn:#ffd97a;--cai-warn-bg:#3a2f10;color-scheme:dark}\n"
 + "html[data-theme=light]{color-scheme:light}\n"
 + "body{background:var(--cai-bg)!important;color:var(--cai-text)!important}\n"
 + "main,#screens,.screen{background:transparent!important;color:var(--cai-text)}\n"
 + "h1,h2,h3,h4,.groupHead{color:var(--cai-text)!important}\n"
 + ".card,details,#bugPanel,#storyFloat,.promptRow,#resultBox,pre,.chatBubble{background:var(--cai-surface)!important;color:var(--cai-text)!important;border-color:var(--cai-border)!important}\n"
 + "#appNav{background:var(--cai-surface)!important;color:var(--cai-text)!important;border-color:var(--cai-border)!important}\n"
 + "#appNav h1{color:var(--cai-accent-text)!important}\n"
 + "small,.brandSub,.navFoot,.emptyState,#lamp{color:var(--cai-muted)!important}\n"
 + "button{background:var(--cai-surface2);color:var(--cai-text);border-color:var(--cai-border)}\n"
 + "button:hover{border-color:var(--cai-accent-text)}\n"
 + "#appNav button{background:transparent;color:var(--cai-text)}\n"
 + "#appNav button:hover{background:var(--cai-surface2)}\n"
 + "#appNav button.active,button.active:not(.modeBtn),#freeRun{background:color-mix(in srgb,var(--accent,#0a7a5c) 80%,#000)!important;color:#fff!important;border-color:transparent!important}\n"
 + ".modeBtn{background:transparent!important;color:var(--cai-muted)!important}\n"
 + ".modeBtn.active{background:transparent!important;color:var(--cai-accent-text)!important;box-shadow:inset 0 -3px 0 var(--cai-accent-text)!important}\n"
 + "input,textarea,select{background:var(--cai-surface)!important;color:var(--cai-text)!important;border-color:var(--cai-border)!important}\n"
 + "input::placeholder,textarea::placeholder{color:var(--cai-muted)!important;opacity:1}\n"
 + "#freePrompt{background:transparent!important}\n"
 + "a,.toolUse,.slMore>summary{color:var(--cai-accent-text)!important}\n"
 + "details>summary,.advToggle{color:var(--cai-text)!important;background:var(--cai-surface2)!important;border-color:var(--cai-border)!important}\n"
 + ".stepFail,.runFail{color:var(--cai-danger)!important;background:var(--cai-danger-bg)!important}\n"
 + ".stepDone,.runDone{color:var(--cai-ok)!important;background:var(--cai-ok-bg)!important}\n"
 + "#bugFab{background:var(--cai-surface)!important;color:var(--cai-danger)!important;border-color:var(--cai-danger)!important}\n"
 + ".chatRow.me .chatBubble{background:color-mix(in srgb,var(--accent,#0a7a5c) 80%,#000)!important;color:#fff!important}\n"
 + "table th,table td{color:var(--cai-text);border-color:var(--cai-border)}\n"
 + ":focus-visible{outline:3px solid var(--cai-accent-text)!important;outline-offset:2px}\n"
 + "::selection{background:var(--cai-accent-text);color:var(--cai-bg)}\n"
 + "button:disabled{opacity:.55;cursor:not-allowed}\n"
 + "</style>\n"
 + "<style>/* WS1038b o nhap + thu ngay + viec gan day */\n"
 + "button{background:var(--cai-surface2)!important;color:var(--cai-text)!important}\n"
 + "#appNav button{background:transparent!important}\n"
 + "#appNav button:hover{background:var(--cai-surface2)!important}\n"
 + "#appNav button.active,button.active:not(.modeBtn),#freeRun{background:color-mix(in srgb,var(--accent,#0a7a5c) 80%,#000)!important;color:#fff!important}\n"
 + ".modeBtn{background:transparent!important;color:var(--cai-muted)!important}\n"
 + ".modeBtn.active{color:var(--cai-accent-text)!important}\n"
 + ".handsBtn[aria-pressed=true]{background:var(--cai-danger)!important;color:var(--cai-bg)!important}\n"
 + ".dangerBtn{background:var(--cai-danger-bg)!important;color:var(--cai-danger)!important;border-color:var(--cai-danger)!important}\n"
 + "#stuck{color:var(--cai-muted)!important}\n"
 + ".suggestChip,.toolChip{background:var(--cai-surface)!important;color:var(--cai-text)!important;border-color:var(--cai-border)!important}\n"
 + ".suggestLabel{color:var(--cai-muted)!important;font-size:.9rem}\n"
 + "#suggestRow{display:flex!important;flex-wrap:nowrap;gap:.35rem;align-items:center;overflow-x:auto;scrollbar-width:none;padding-bottom:.15rem}\n"
 + "#suggestRow .suggestChip{min-height:32px;height:32px;padding:.15rem .65rem;font-size:.85rem;border-radius:999px;white-space:nowrap;flex:0 0 auto}\n"
 + ".composerBox{display:grid!important;grid-template-columns:minmax(0,1fr) auto;column-gap:.4rem;align-items:start;background:var(--cai-surface)!important;border-color:var(--cai-border)!important}\n"
 + ".composerBox>*{grid-column:1}\n"
 + ".composerBox>.composerBtns{grid-column:2;grid-row:1/span 3;display:flex!important;flex-direction:column;align-items:center;gap:.35rem;margin:0}\n"
 + ".composerBtns button{width:44px!important;height:44px!important;min-height:44px!important;border-radius:50%;padding:0!important;display:grid;place-items:center;font-size:1.15rem}\n"
 + ".composerBtns .ws1030lab,#micHint{display:none!important}\n"
 + ".composerBtns #attach{margin:0!important}\n"
 + "#chatRecentStrip{margin-top:1rem}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "var CHAT=[[\"Giải thích đơn giản\",\"Giải thích thật đơn giản giúp tôi: \"],[\"Cho ví dụ\",\"Cho tôi một ví dụ dễ hiểu về \"],[\"Hôm nay làm gì trước?\",\"Hôm nay tôi nên làm gì trước?\"],[\"Kể chuyện ngắn\",\"Kể cho tôi một câu chuyện ngắn\"]];\n"
 + "var TASK=[[\"Dọn thư mục Tải xuống\",\"Sắp xếp thư mục Tải xuống giúp tôi\"],[\"Tóm tắt tài liệu\",\"Tóm tắt tài liệu này giúp tôi: \"],[\"Kiểm tra máy tính\",\"Kiểm tra máy tính giúp tôi\"],[\"Tìm file lớn\",\"Tìm các file lớn nhất trong thư mục Tải xuống giúp tôi\"]];\n"
 + "var lastMode='';\n"
 + "function renderSuggest(){var row=$('suggestRow');if(!row)return;var task=$('modeTask')&&$('modeTask').classList.contains('active');var mode=task?'task':'chat';if(mode===lastMode&&row.dataset.ws1038)return;lastMode=mode;row.dataset.ws1038=mode;row.innerHTML='';var lab=document.createElement('span');lab.className='suggestLabel';lab.textContent='Thử ngay:';row.appendChild(lab);\n"
 + " (task?TASK:CHAT).forEach(function(it){var b=document.createElement('button');b.type='button';b.className='suggestChip';b.textContent=it[0];b.title='Bấm để điền sẵn vào ô nhập, chưa chạy ngay';b.setAttribute('aria-label',it[0]+' — điền sẵn, chưa chạy ngay');b.onclick=function(){var box=$('freePrompt');if(box){box.value=it[1];box.focus();}};row.appendChild(b);});}\n"
 + "function moveRecent(){var sc=$('screen-giao-viec'),strip=$('chatRecentStrip');if(sc&&strip&&sc.lastElementChild!==strip)sc.appendChild(strip);\n"
 + " var work=$('screen-viec-cua-toi'),hist=$('lich-su');if(work&&hist&&work.lastElementChild!==hist)work.appendChild(hist);}\n"
 + "function fix38(){renderSuggest();moveRecent();}\n"
 + "['modeChat','modeTask'].forEach(function(id){var b=$(id);if(b)b.addEventListener('click',function(){setTimeout(fix38,60);});});\n"
 + "fix38();setInterval(fix38,2000);})();</script>\n"
 + "<style>/* WS1038c Cong viec gon + bo nhan nhom dieu huong */\n"
 + ".navGroup{display:none!important}\n" + "#screen-tro-giup span{color:var(--cai-muted)}\n"
 + "#workBoard{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:.7rem;margin:.6rem 0 1rem}\n"
 + ".workGroup{background:var(--cai-surface);border:1px solid var(--cai-border);border-top:4px solid var(--cai-border);border-radius:14px;padding:.6rem .7rem}\n"
 + ".workGroup h3{margin:.1rem 0 .5rem;font-size:1rem;display:flex;justify-content:space-between;align-items:center}\n"
 + ".workGroup .count{background:var(--cai-surface2);color:var(--cai-text);border-radius:999px;padding:.05rem .55rem;font-size:.85rem}\n"
 + ".workGroup.g-approve{border-top-color:var(--cai-warn)} .workGroup.g-running{border-top-color:var(--cai-accent-text)} .workGroup.g-waiting{border-top-color:var(--cai-muted)} .workGroup.g-done{border-top-color:var(--cai-ok)}\n"
 + ".workCard{background:var(--cai-surface2);border:1px solid var(--cai-border);border-radius:10px;padding:.5rem .6rem;margin:.4rem 0}\n"
 + ".workCard b{display:block;font-size:.95rem;line-height:1.35}\n"
 + ".workCard small{color:var(--cai-muted)}\n"
 + ".workCard details{margin-top:.3rem;background:transparent!important;border:0!important}\n"
 + ".workCard summary{cursor:pointer;color:var(--cai-accent-text);font-size:.88rem;background:transparent!important;border:0!important;padding:0}\n"
 + ".workEmpty{color:var(--cai-muted);font-size:.92rem;margin:.2rem 0}\n"
 + ".statusChip{display:inline-block;border-radius:999px;padding:.05rem .5rem;font-size:.8rem;font-weight:700;margin-top:.25rem}\n"
 + ".chip-approve{background:var(--cai-warn-bg);color:var(--cai-warn)} .chip-running{background:var(--cai-ok-bg);color:var(--cai-ok)} .chip-waiting{background:var(--cai-surface);color:var(--cai-muted)} .chip-done{background:var(--cai-ok-bg);color:var(--cai-ok)} .chip-failed{background:var(--cai-danger-bg);color:var(--cai-danger)}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "function esc(t){return String(t==null?'':t).slice(0,160);}\n"
 + "function card(t,chip,label){var d=document.createElement('div');d.className='workCard';var b=document.createElement('b');b.textContent=esc(t.name||t.prompt||'Một việc của CAI');d.appendChild(b);\n"
 + " var c=document.createElement('span');c.className='statusChip chip-'+chip;c.textContent=label;d.appendChild(c);\n"
 + " var meta=[t.step,t.blocker?('Vướng: '+t.blocker):'',t.elapsed_s!=null?('Đã chạy '+Math.round(t.elapsed_s/60)+' phút'):''].filter(Boolean).join(' · ');\n"
 + " if(meta){var det=document.createElement('details');var sum=document.createElement('summary');sum.textContent='Chi tiết';var pp=document.createElement('p');pp.innerHTML='';var sm=document.createElement('small');sm.textContent=meta;pp.appendChild(sm);det.append(sum,pp);d.appendChild(det);}return d;}\n"
 + "window.caiWorkBoardRender=function(data){var board=$('workBoard');if(!board)return;var g=(data&&data.tasks&&data.tasks.groups)||{};\n"
 + " var approve=[],waiting=[];(g.waiting||[]).forEach(function(t){(/duyệt|xác nhận|approve|quyền/i.test((t.status||'')+' '+(t.blocker||'')+' '+(t.group_label||''))?approve:waiting).push(t);});\n"
 + " var running=(g.running||[]).slice();if(data&&data.current)running.unshift(data.current);\n"
 + " var groups=[['approve','Cần duyệt',approve.concat(g.failed||[])],['running','Đang làm',running],['waiting','Đang chờ',waiting],['done','Đã xong',(g.done||[]).slice(0,5)]];\n"
 + " board.innerHTML='';groups.forEach(function(gr){var sec=document.createElement('section');sec.className='workGroup g-'+gr[0];sec.setAttribute('aria-label',gr[1]);\n"
 + "  var h=document.createElement('h3');h.append(document.createTextNode(gr[1]));var n=document.createElement('span');n.className='count';n.textContent=gr[2].length;h.appendChild(n);sec.appendChild(h);\n"
 + "  if(!gr[2].length){var e=document.createElement('p');e.className='workEmpty';e.textContent='Chưa có.';sec.appendChild(e);}\n"
 + "  gr[2].slice(0,8).forEach(function(t){var chip=gr[0];var label=gr[1];if((g.failed||[]).indexOf(t)>=0){chip='failed';label='Bị vướng';}sec.appendChild(card(t,chip,label));});\n"
 + "  board.appendChild(sec);});};\n"
 + "function setup(){var sc=$('screen-viec-cua-toi');if(!sc||$('workBoard'))return;var board=document.createElement('div');board.id='workBoard';board.setAttribute('aria-label','Việc theo trạng thái');\n"
 + " var head=sc.querySelector('.screenHead');if(head)head.after(board);else sc.prepend(board);\n"
 + " var lich=$('viec-lich');if(lich&&!$('workMoreFold')){var det=document.createElement('details');det.id='workMoreFold';var sum=document.createElement('summary');sum.textContent='Tìm việc và lịch tự động';det.appendChild(sum);lich.before(det);det.appendChild(lich);}}\n"
 + "function tick(){var sc=$('screen-viec-cua-toi');if(!sc||sc.hidden)return;setup();var b=$('workBoard');if(b&&!b.children.length)window.caiWorkBoardRender({});fetch('/api/work').then(function(r){return r.json();}).then(window.caiWorkBoardRender).catch(function(){var b2=$('workBoard');if(b2&&!b2.children.length)window.caiWorkBoardRender({});});}\n"
 + "setup();tick();setInterval(tick,15000);})();</script>\n"
 + "<style>/* WS1038d linh vat trong o Tro chuyen */\n"
 + ".composerBox{position:relative}\n"
 + ".composerBox .mascot{position:absolute;left:.35rem;bottom:.35rem;width:72px;height:72px;z-index:2;cursor:pointer;transition:width .25s,height .25s,opacity .25s;border-radius:50%}\n"
 + ".composerBox .mascot svg{width:100%;height:100%}\n"
 + ".composerBox.mascot-mini .mascot{width:34px;height:34px;opacity:.85}\n"
 + ".composerBox #freePrompt{padding-left:84px!important}\n"
 + ".composerBox.mascot-mini #freePrompt{padding-left:46px!important}\n"
 + "@media(max-width:700px){.composerBox .mascot{width:54px;height:54px}.composerBox #freePrompt{padding-left:64px!important}.composerBox.mascot-mini .mascot{width:30px;height:30px}.composerBox.mascot-mini #freePrompt{padding-left:40px!important}}\n"
 + "@media(prefers-reduced-motion:reduce){.mascot svg,.mascot .eye,.mascot .arm,.mascot .antenna{animation:none!important}.composerBox .mascot{transition:none}}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};var box=document.querySelector('.composerBox'),mascot=document.querySelector('.mascot'),prompt=$('freePrompt');\n"
 + "if(!box||!mascot||!prompt)return;box.appendChild(mascot);mascot.removeAttribute('aria-hidden');mascot.setAttribute('role','button');mascot.tabIndex=0;\n"
 + "mascot.setAttribute('aria-label','Linh vật CAI — bấm để nhận gợi ý trò chuyện');mascot.title='Bấm để nhận gợi ý';\n"
 + "var ideas=['Hôm nay tôi nên làm gì trước?','Giải thích thật đơn giản giúp tôi: ','Cho tôi một ví dụ dễ hiểu về ','Kể cho tôi một câu chuyện ngắn'];var idx=0;\n"
 + "function suggest(){if(!prompt.value.trim()){prompt.value=ideas[idx++%ideas.length];}prompt.focus();sync();}\n"
 + "mascot.addEventListener('click',suggest);mascot.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();suggest();}});\n"
 + "function sync(){box.classList.toggle('mascot-mini',!!prompt.value.trim());}\n"
 + "prompt.addEventListener('input',sync);sync();})();</script>\n"
 + "<style>/* WS1038e the lam tiep theo sau ket qua */\n"
 + ".nextStepRow{margin:.6rem 0}.nextStepRow h3{font-size:.95rem;margin:.2rem 0 .4rem;color:var(--cai-muted)}\n"
 + ".nextStepCards{display:flex;flex-wrap:wrap;gap:.45rem}\n"
 + ".nextStepCard{background:var(--cai-surface)!important;color:var(--cai-text)!important;border:1px solid var(--cai-border)!important;border-radius:12px;padding:.5rem .75rem;text-align:left;min-height:44px}\n"
 + ".nextStepCard small{display:block;color:var(--cai-accent-text);font-weight:700}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "function ideas(text){var t=String(text||'').toLowerCase();\n"
 + " if(/lỗi|không được|thất bại|bị vướng/.test(t))return [['Tìm cách sửa lỗi này','Tìm cách sửa lỗi vừa rồi giúp tôi'],['Thử lại','Thử lại việc vừa rồi giúp tôi'],['Giải thích lỗi','Giải thích lỗi vừa rồi thật đơn giản']];\n"
 + " if(/thư mục|file|sắp xếp|dọn/.test(t))return [['Kiểm tra lại thư mục','Kiểm tra lại thư mục vừa sắp xếp giúp tôi'],['Hoàn tác nếu cần','Hoàn tác lần sắp xếp vừa rồi giúp tôi']];\n"
 + " if(/tóm tắt|tài liệu/.test(t))return [['Tóm tắt ngắn hơn','Tóm tắt ngắn hơn nữa giúp tôi'],['Cho ví dụ','Cho tôi ví dụ từ nội dung vừa rồi']];\n"
 + " if(/truyện|chương/.test(t))return [['Nghe chương sau','Nghe chương sau giúp tôi'],['Tóm tắt chương này','Tóm tắt chương vừa đọc giúp tôi']];\n"
 + " if(/máy|cpu|ổ đĩa|bộ nhớ/.test(t))return [['Kiểm tra lại máy','Kiểm tra lại máy tính giúp tôi'],['Việc nên làm tiếp','Máy này nên làm gì tiếp theo?']];\n"
 + " return [['Nói rõ hơn','Nói rõ hơn giúp tôi'],['Cho ví dụ','Cho tôi một ví dụ'],['Việc tiếp theo là gì?','Việc tiếp theo tôi nên làm là gì?']];}\n"
 + "function fill(text,task){if(task){window.caiShowScreen('giao-viec');var mt=$('modeTask');if(mt&&!mt.classList.contains('active'))mt.click();}\n"
 + " var box=$('freePrompt');if(box){box.value=text;box.focus();box.dispatchEvent(new Event('input',{bubbles:true}));}}\n"
 + "function render(row,text,task){if(!row)return;row.innerHTML='';var h=document.createElement('h3');h.textContent='Làm tiếp theo';row.appendChild(h);\n"
 + " var wrap=document.createElement('div');wrap.className='nextStepCards';ideas(text).forEach(function(it){var b=document.createElement('button');b.type='button';b.className='nextStepCard';\n"
 + "  b.append(document.createTextNode(it[0]));var sm=document.createElement('small');sm.textContent='Bấm để điền vào ô nhập — chưa chạy ngay';b.appendChild(sm);\n"
 + "  b.onclick=function(){fill(it[1],task);};wrap.appendChild(b);});row.appendChild(wrap);row.hidden=false;}\n"
 + "var chatRow=document.createElement('div');chatRow.id='nextStepChat';chatRow.className='nextStepRow';chatRow.hidden=true;\n"
 + "var suggest=$('suggestRow');if(suggest)suggest.after(chatRow);\n"
 + "var workRow=document.createElement('div');workRow.id='nextStepWork';workRow.className='nextStepRow';workRow.hidden=true;\n"
 + "var board=$('workBoard');if(board)board.after(workRow);\n"
 + "var lastChat='',lastWork='';\n"
 + "function tick(){var bubbles=document.querySelector('.chatRow.me')?document.querySelectorAll('.chatRow:not(.me) .chatBubble'):[];var last=bubbles.length?bubbles[bubbles.length-1].textContent:'';\n"
 + " if(!last)chatRow.hidden=true;\n"
 + " if(last&&last!==lastChat){lastChat=last;render(chatRow,last,false);}\n"
 + " var wb=$('workBoard');if(wb&&!workRow.isConnected)wb.after(workRow);\n"
 + " var done=wb?wb.querySelector('.g-done .count'):null,appr=wb?wb.querySelector('.g-approve .count'):null;\n"
 + " var sig=(done?done.textContent:'0')+'/'+(appr?appr.textContent:'0');\n"
 + " if(sig!==lastWork){lastWork=sig;if(sig!=='0/0')render(workRow,appr&&appr.textContent!=='0'?'lỗi bị vướng cần duyệt':'đã xong',true);else workRow.hidden=true;}}\n"
 + "tick();setInterval(tick,2000);})();</script>\n"
 + "<style>/* WS1038f trang thai nghe + chu nghe truc tiep */\n"
 + "#listenBar{display:none;align-items:center;gap:.5rem;margin:.45rem 0;padding:.45rem .7rem;border-radius:12px;background:var(--cai-danger-bg);color:var(--cai-danger);font-weight:700}\n"
 + "#listenBar.on{display:flex}\n"
 + "#listenBar .dot{width:12px;height:12px;border-radius:50%;background:var(--cai-danger);flex:0 0 auto;animation:listenPulse 1s infinite}\n"
 + "@keyframes listenPulse{50%{opacity:.25}}\n"
 + "@media(prefers-reduced-motion:reduce){#listenBar .dot{animation:none}}\n"
 + "#listenText{font-weight:400;color:var(--cai-text)}\n"
 + "#mic.listening,#handsBtn[aria-pressed=true]{outline:3px solid var(--cai-danger)!important;outline-offset:2px}\n"
 + "#heard{color:var(--cai-text)!important}\n"
 + "</style>\n"
 + "<style>/* WS1040 chu nut o ro: khong mo nhat, nut tat van doc duoc */\n"
 + ":root{--cai-muted:#2f463a;--cai-border:#7f9a8a;--cai-btn-bg:#ffffff;--cai-btn-border:#4f7261;--cai-accent-text:#065f46;--cai-danger:#9c1c14}\n"
 + "@media(prefers-color-scheme:dark){:root:not([data-theme=light]){--cai-muted:#d2ded6;--cai-border:#6d8a79;--cai-btn-bg:#24352c;--cai-btn-border:#8fb3a2;--cai-accent-text:#7df0c0;--cai-danger:#ffc9c2}}\n"
 + "html[data-theme=dark]{--cai-muted:#d2ded6;--cai-border:#6d8a79;--cai-btn-bg:#24352c;--cai-btn-border:#8fb3a2;--cai-accent-text:#7df0c0;--cai-danger:#ffc9c2}\n"
 + "button{background:var(--cai-btn-bg)!important;color:var(--cai-text)!important;border:1.5px solid var(--cai-btn-border)!important;font-weight:650}\n"
 + "button:hover{background:var(--cai-surface2)!important;color:var(--cai-text)!important;border-color:var(--cai-accent-text)!important}\n"
 + "#appNav button:not(.active){background:transparent!important;border-color:transparent!important}\n"
 + "#appNav button.active,button.active:not(.modeBtn),#freeRun,.primaryBtn,#storyAddBtn{background:color-mix(in srgb,var(--accent,#0a7a5c) 78%,#000)!important;color:#fff!important;border-color:transparent!important;font-weight:750}\n"
 + ".modeBtn{background:transparent!important;color:var(--cai-text)!important;border-color:var(--cai-btn-border)!important;font-weight:650}\n"
 + ".modeBtn.active{color:var(--cai-accent-text)!important;box-shadow:inset 0 -3px 0 var(--cai-accent-text)!important}\n"
 + "button:disabled{opacity:1!important;color:var(--cai-muted)!important;background:var(--cai-surface2)!important;border:1.5px dashed var(--cai-btn-border)!important;cursor:not-allowed;font-weight:650}\n"
 + ".dangerBtn{background:var(--cai-danger-bg)!important;color:var(--cai-danger)!important;border:1.5px solid var(--cai-danger)!important;font-weight:700}\n"
 + ".dangerBtn:disabled{opacity:1!important;background:var(--cai-danger-bg)!important;color:var(--cai-danger)!important;border:1.5px dashed var(--cai-danger)!important}\n"
 + ".handsBtn[aria-pressed=true],#mic.listening{background:var(--cai-danger-bg)!important;color:var(--cai-danger)!important;border-color:var(--cai-danger)!important}\n"
 + "input,textarea,select{background:var(--cai-surface)!important;color:var(--cai-text)!important;border:1.5px solid var(--cai-btn-border)!important;font-weight:550}\n"
 + "input::placeholder,textarea::placeholder{color:var(--cai-muted)!important;opacity:1!important;font-weight:550}\n"
 + "select option{background:var(--cai-surface);color:var(--cai-text)}\n"
 + "label,legend{color:var(--cai-text)!important;font-weight:600}\n"
 + "details>summary,.advToggle{color:var(--cai-text)!important;background:var(--cai-surface2)!important;border:1.5px solid var(--cai-btn-border)!important;font-weight:700}\n"
 + "small,.brandSub,.navFoot,.emptyState,#lamp,.suggestLabel,.workEmpty,.workCard small{color:var(--cai-muted)!important}\n"
 + "a,.toolUse,.slMore>summary{color:var(--cai-accent-text)!important;font-weight:650}\n"
 + ".suggestChip,.toolChip,.chipBtn,.nextStepCard{background:var(--cai-btn-bg)!important;color:var(--cai-text)!important;border:1.5px solid var(--cai-btn-border)!important;font-weight:650}\n"
 + ".chip-waiting{background:var(--cai-surface)!important;color:var(--cai-muted)!important}\n"
 + "#revokeConsent,#upDeleteKey,#historyDeleteAll,#vieneuDelete,#forgetSpeaker{background:var(--cai-danger-bg)!important;color:var(--cai-danger)!important;border:1.5px solid var(--cai-danger)!important;font-weight:750}\n"
 + "#revokeConsent:disabled,#upDeleteKey:disabled{opacity:1!important;border-style:dashed!important}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};var box=document.querySelector('.composerBox');if(!box||$('listenBar'))return;\n"
 + "var bar=document.createElement('div');bar.id='listenBar';bar.setAttribute('role','status');bar.setAttribute('aria-live','polite');\n"
 + "bar.innerHTML='<span class=\"dot\" aria-hidden=\"true\"></span><span id=\"listenState\">Đang nghe</span><span id=\"listenText\"></span>';\n"
 + "box.before(bar);\n"
 + "function tick(){var st=$('caiStatus'),heard=$('heard'),mic=$('mic'),hands=$('handsBtn');\n"
 + " var t=st?st.textContent.trim():'';var listening=/Đang nghe|Đang ghi/.test(t);\n"
 + " bar.classList.toggle('on',listening);\n"
 + " if(listening){$('listenState').textContent=t.indexOf('ghi')>=0?'🔴 Đang ghi — nói xong chạm lại để dừng':'🎤 Đang nghe — bạn nói đi';\n"
 + "  var h=heard?heard.textContent.trim():'';$('listenText').textContent=h||'Chữ nghe được hiện ở ô nhập, sửa được trước khi gửi.';}\n"
 + " if(mic)mic.setAttribute('aria-pressed',listening?'true':'false');\n"
 + " if(hands&&listening)hands.setAttribute('aria-pressed','true');}\n"
 + "tick();setInterval(tick,500);})();</script>\n"
 + "<style>/* WS1042 mau chuan: mot thang chu, chip goi y mot dong, o nhap de doc */\n"
 + "#freePrompt{font-size:1rem!important;line-height:1.45;text-align:left!important}#freePrompt::placeholder{font-size:1rem;text-align:left!important}\n"
 + ".composerBox #freePrompt{padding-left:14px!important;padding-bottom:66px!important}.composerBox.mascot-mini #freePrompt{padding-left:44px!important;padding-bottom:14px!important}\n"
 + ".nextStepCards{gap:.4rem}.nextStepCard{border-radius:999px;padding:.45rem .8rem;min-height:40px;font-size:.95rem}.nextStepCard small{display:none}\n"
 + ".nextStepRow h3{font-size:.9rem}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "function fillBoard(){var sc=$('screen-viec-cua-toi'),b=$('workBoard');if(!sc||sc.hidden||!b||b.children.length)return;\n"
 + " if(window.caiWorkBoardRender)window.caiWorkBoardRender({});\n"
 + " fetch('/api/work').then(function(r){return r.json();}).then(function(d){if(window.caiWorkBoardRender)window.caiWorkBoardRender(d);}).catch(function(){});}\n"
 + "fillBoard();setInterval(fillBoard,1000);})();</script>\n"







 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "var LABELS={resilienceCheck:'Kiểm tra khả năng tự phục hồi',historyFind:'Tìm trong lịch sử',historyAll:'Xem tất cả lịch sử',historyDeleteAll:'Xóa tất cả lịch sử',sampleRun:'Chạy việc mẫu',drillNext:'Làm bước tiếp',drillStop:'Dừng diễn tập',drillUndo:'Hoàn tác diễn tập',drillQuota:'Thử khi hết lượt miễn phí',drillResume:'Làm tiếp diễn tập',storyVoicePreview:'Nghe thử giọng',storyCloseBtn:'Đóng truyện',slPrev:'Đoạn trước',slPlay:'Phát hoặc tạm dừng',slNext:'Đoạn sau'};\n"
 + "function fixNames(){Object.keys(LABELS).forEach(function(id){var b=$(id);if(b&&!b.textContent.trim()){b.textContent=LABELS[id];b.setAttribute('aria-label',LABELS[id]);}});\n"
 + " document.querySelectorAll('button').forEach(function(b){if(!b.textContent.trim()&&!b.getAttribute('aria-label'))b.setAttribute('aria-label',b.title||'Nút thao tác');});\n"
 + " var dup=document.querySelectorAll('#storySearchResults');dup.forEach(function(e,i){if(i>0)e.id='storySearchResults2';});}\n"
 + "function fixConsentGuide(){document.querySelectorAll('p,div,span').forEach(function(e){if(e.children.length)return;\n"
 + "  if(/bấm Đồng ý ở mục cấp quyền phía trên/.test(e.textContent)){e.textContent=e.textContent.replace('bấm Đồng ý ở mục cấp quyền phía trên','bấm nút Cấp quyền ngay dưới đây');\n"
 + "   if(!e.parentNode.querySelector('.ws1035consent')){var b=document.createElement('button');b.type='button';b.className='ws1035consent';b.textContent='Đi tới cấp quyền';\n"
 + "    b.onclick=function(){window.caiShowScreen('cai-dat');setTimeout(function(){var a=$('agree');if(a)a.focus();},80);};e.parentNode.appendChild(b);}}});}\n"
 + "function fixStoryDup(){var sc=$('screen-doc-truyen'),fl=$('storyFloat');if(sc&&fl&&!sc.hidden)fl.style.display='none';else if(fl)fl.style.display='';\n"
 + " var open=$('storyOpenAdded');if(open&&window.__caiStoryOpened)open.hidden=true;}\n"
 + "function fixSettingsSearch(){var sc=$('screen-cai-dat');if(!sc||$('settingsSearch'))return;var inp=document.createElement('input');\n"
 + " inp.id='settingsSearch';inp.type='search';inp.placeholder='Tìm cài đặt…';inp.setAttribute('aria-label','Tìm cài đặt');\n"
 + " var h=sc.querySelector('h2');if(h)h.after(inp);\n"
 + " inp.addEventListener('input',function(){var v=inp.value.trim().toLowerCase();sc.querySelectorAll(':scope > section.card,:scope > div.card').forEach(function(c){c.style.display=!v||c.textContent.toLowerCase().indexOf(v)>=0?'':'none';});});}\n"
 + "function fixChips(){document.querySelectorAll('.suggestChip,.toolChip,button').forEach(function(c){if(/Duyệt web/.test(c.textContent)){c.title='Điền sẵn yêu cầu duyệt web vào ô nhập, chưa chạy ngay';\n"
 + "  if(c.textContent.indexOf('điền sẵn')<0)c.textContent=c.textContent.trim()+' (điền sẵn)';}});\n"
 + " var nav=$('appNav');if(nav)nav.tabIndex=-1;}\n"
 + "function fixWork33(){var sc=$('screen-viec-cua-toi');if(!sc)return;\n"
 + " sc.querySelectorAll('p,small,span,li').forEach(function(e){if(e.children.length)return;\n"
 + "  if(e.textContent.indexOf('Lịch của King/Muse')>=0)e.textContent='Chỉ hiện lịch chạy trên máy này.';\n"
 + "  if(e.textContent.indexOf('Danh sách không hiện nội dung')>=0)e.textContent='Danh sách chỉ hiện tên việc và lịch, không hiện nội dung riêng của bạn.';});\n"
 + " if(!sc.querySelector('.ws1035cta')&&/Đang làm 0 · Đang chờ 0/.test(sc.textContent)){var p=document.createElement('p');p.className='ws1035cta';p.textContent='Chưa có việc nào. ';\n"
 + "  var b=document.createElement('button');b.type='button';b.textContent='Giao việc đầu tiên';b.onclick=function(){window.caiShowScreen('giao-viec');};p.appendChild(b);\n"
 + "  var card=sc.querySelector('section.card');if(card)card.appendChild(p);}}\n"
 + "var q=false;function fixAll35(){q=false;fixNames();fixConsentGuide();fixStoryDup();fixSettingsSearch();fixChips();fixWork33();}\n"
 + "function queue35(){if(q)return;q=true;requestAnimationFrame(fixAll35);}\n"
 + "fixAll35();new MutationObserver(queue35).observe(document.body,{childList:true,subtree:true});setInterval(fixAll35,2000);\n"
 + "})();</script>\n"
 + "<style>/* WS1036 bo cuc Nghe truyen: chon chuong trong thanh doc, tim canh ten truyen, danh dau canh ten chuong, Them truyen tach Thu vien */\n"
 + "#storyReadBar{flex-wrap:wrap!important;row-gap:.35rem}#storyReadBar #storyToc{flex:1 1 11rem;min-width:0;max-width:22rem;min-height:44px;border-radius:999px;padding:.35rem .7rem}\n"
 + "#storyReadBar #storyMarkBtn{display:inline-flex!important;align-items:center;justify-content:center;min-width:44px}\n"
 + "#storyTitleRow{display:flex;align-items:center;justify-content:center;gap:.6rem;flex-wrap:wrap}#storyTitleRow .slTitle{margin:0}\n"
 + "#story-zone-add{margin-top:1rem}#story-zone-add>h3{display:block!important}\n"
 + ".storyMerged #story-zone-add{border:1px solid var(--border,#d8e2dc)!important;box-shadow:none!important;padding:1rem!important;background:var(--surface,transparent)!important}.storyMerged #story-zone-add>h3{display:block!important}\n"
 + "#story-zone-chapters{display:none!important}\n"
 + "#storyReadBar{background:var(--bg,#fff);color:var(--text,#17211b)}\n"
 + "#storyReadBar #storyToc{background:var(--surface,#fff);color:var(--text,#17211b);border:1.5px solid var(--border,#b9c4bc)}\n"
 + "#storyReadBar #storyToc:focus-visible,#storyReadBar button:focus-visible,#storyTitleRow button:focus-visible{outline:3px solid var(--accent,#0a7a5c);outline-offset:2px}\n"
 + "#storyReadBar #storyMarkBtn{background:var(--surface,#fff);color:var(--text,#17211b);border:1.5px solid var(--border,#b9c4bc)}\n"
 + "#storyChapTitle{color:var(--text,#17211b)}\n"
 + "#storyTitleRow .slTitle{color:var(--text,#17211b)}\n"
 + "#storyTitleRow #storyFindBtn{background:var(--surface,#fff);color:var(--text,#17211b);border:1.5px solid var(--border,#b9c4bc);border-radius:999px;min-height:44px;padding:.4rem .8rem}\n"
 + "html[data-theme=dark] #storyReadBar{background:var(--bg,#101613)}html[data-theme=dark] body #storyToc,html[data-theme=dark] body #storyMarkBtn,html[data-theme=dark] body #storyFindBtn{background:#1b2420!important;background-color:#1b2420!important;color:#eef4f0!important;border-color:#46564d!important}\n"
 + "@media(prefers-color-scheme:dark){html:not([data-theme=light]) #storyReadBar #storyToc,html:not([data-theme=light]) #storyReadBar #storyMarkBtn,html:not([data-theme=light]) #storyTitleRow #storyFindBtn{background:#1b2420!important;color:#eef4f0!important}}\n"
 + "html[data-theme=dark] #storyChapTitle,html[data-theme=dark] #storyTitleRow .slTitle{color:#eef4f0!important}\n"
 + "html[data-theme=dark] .slMeta,html[data-theme=dark] .slSpeaker{color:#b9c8be!important}\n"
 + "html[data-theme=dark] #storyChapterText{background:#141b17!important;color:#e8f0ea!important;border-color:#46564d!important}\n"
 + "html[data-theme=dark] #storyChapterText .segP{color:#e8f0ea}\n"
 + "html[data-theme=dark] #storyChapterText .segP.segNow{background:#8a6d1f!important;color:#fff8e0!important}\n"
 + "#storyChapterText{position:relative}#storyLibTools{display:flex;flex-wrap:nowrap;gap:.5rem;align-items:center}#storyLibTools input[type=search]{flex:1 1 auto;min-width:0}#storyAddToggle{display:inline-flex!important;align-items:center;flex:0 0 auto;white-space:nowrap;min-height:44px}.emptyAddBtn{display:none!important}\n"
 + "</style>\n"
 + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
 + "function fix1036(){var bar=$('storyReadBar'),toc=$('storyToc'),chapT=$('storyChapTitle');\n"
 + " if(bar&&toc&&toc.parentNode!==bar){var lab=toc.closest('label');bar.appendChild(toc);toc.setAttribute('aria-label','Chọn chương');toc.title='Chọn chương';if(lab&&!lab.querySelector('select'))lab.remove();var tb=$('storyTocBtn');if(tb)tb.hidden=true;}\n"
 + " var mark=$('storyMarkBtn');if(bar&&!mark){mark=document.createElement('button');mark.type='button';mark.id='storyMarkBtn';mark.onclick=function(){var b=$('storyBookmark');if(b)b.click();};}if(bar&&mark&&mark.parentNode!==bar){mark.textContent='🔖';mark.setAttribute('aria-label','Đánh dấu chương này');mark.title='Đánh dấu chương này';if(chapT)chapT.after(mark);else bar.appendChild(mark);}\n"
 + " var title=$('slTitle'),find=$('storyFindBtn'),box=$('storySearchBox');\n"
 + " if(title&&find&&!$('storyTitleRow')){var row=document.createElement('div');row.id='storyTitleRow';title.before(row);row.append(title,find);find.textContent='🔎 Tìm';find.setAttribute('aria-label','Tìm trong truyện');if(box)row.after(box);}\n"
 + " var zc=$('story-zone-chapters');if(zc)zc.hidden=true;\n"
 + " var bms=$('storyBookmarks'),listen=$('storyListen');if(bms&&listen&&bms.parentNode!==listen)listen.appendChild(bms);\n"
 + " var tools=$('storyLibTools'),addZ=$('story-zone-add');\n"
 + " if(tools&&addZ){var tg=[...addZ.querySelectorAll('button')].find(function(b){return /thêm truyện/i.test(b.textContent);});\n"
 + "  if(tg){tg.style.display='';}if(tg&&tg.parentNode!==tools){tg.textContent='+ Thêm truyện';tg.className='chipBtn libIconBtn';tg.setAttribute('aria-label','Thêm truyện');tools.insertBefore(tg,tools.children[1]||null);\n"
 + "   if(!tg.dataset.ws1036wrap){tg.dataset.ws1036wrap='1';var oldClick=tg.onclick;tg.onclick=function(ev){if(oldClick)oldClick.call(tg,ev);tg.textContent='+ Thêm truyện';addZ.scrollIntoView({behavior:'smooth',block:'start'});};}}}\n"
 + " var lib=$('story-zone-library'),add=$('story-zone-add');\n"
 + " if(lib&&add&&!$('storyOtherWays')){if(add.parentNode!==lib.parentNode||lib.nextElementSibling!==add)lib.after(add);var h=add.querySelector('h3');if(h)h.style.display='';}\n"
 + "}\n"
 + "function paint1036(){var dark=document.documentElement.dataset.theme==='dark'||(document.documentElement.dataset.theme!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);\n"
 + " ['storyMarkBtn','storyFindBtn','storyToc'].forEach(function(id){var e=$(id);if(!e)return;e.style.background=dark?'#1b2420':'#ffffff';e.style.color=dark?'#eef4f0':'#17211b';e.style.borderColor=dark?'#46564d':'#b9c4bc';});}\n"
 + "fix1036();paint1036();new MutationObserver(function(){requestAnimationFrame(function(){fix1036();paint1036();});}).observe(document.body,{childList:true,subtree:true});\n"
 + "new MutationObserver(paint1036).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});setInterval(function(){fix1036();paint1036();},2000);\n"
 + "})();</script>\n"
        + "<style>/* WS1041: bo muc Them truyen ben duoi Thu vien; nut trong Thu vien mo chon file */\n"
        + "#storyOtherWays{margin:.5rem 0 0}#storyOtherWays>summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600;color:var(--text,#17211b)}\n"
        + "#storyAddToggle{background:var(--accent,#0a7a5c)!important;color:#fff!important;font-weight:700;border:0!important;border-radius:999px;padding:.45rem 1rem}\n"
        + "html[data-theme=dark] #storyAddToggle{background:#0e8a68!important;color:#fff!important}\n"
        + "</style>\n"
        + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
        + "function pick(){var f=$('storyFile');if(f)f.click();}\n"
        + "function fix1041(){var lib=$('story-zone-library'),add=$('story-zone-add'),tools=$('storyLibTools');if(!lib||!tools)return;\n"
        + " var tg=$('storyAddToggle');\n"
        + " if(!tg){tg=document.createElement('button');tg.type='button';tg.id='storyAddToggle';}\n"
        + " if(tg.textContent!=='+ Thêm truyện')tg.textContent='+ Thêm truyện';if(tg.className!=='chipBtn libIconBtn')tg.className='chipBtn libIconBtn';tg.setAttribute('aria-label','Thêm truyện: chọn file truyện');tg.title='Chọn file truyện';\n"
        + " if(tg.parentNode!==tools)tools.insertBefore(tg,tools.children[1]||null);\n"
        + " if(!tg.dataset.ws1041){tg.dataset.ws1041='1';tg.onclick=function(ev){ev.preventDefault();pick();};}\n"
        + " document.querySelectorAll('.emptyAddBtn').forEach(function(b){if(b.textContent!=='+ Thêm truyện')b.textContent='+ Thêm truyện';b.onclick=function(ev){ev.preventDefault();pick();};});\n"
        + " var f=$('storyFile');\n"
        + " if(f&&!f.dataset.ws1041){f.dataset.ws1041='1';f.addEventListener('change',function(){if(f.files&&f.files[0])setTimeout(function(){var ab=$('storyAddBtn');if(ab&&!ab.disabled)ab.click();},30);});}\n"
        + " if(add){var other=$('storyOtherWays');\n"
        + "  if(!other){other=document.createElement('details');other.id='storyOtherWays';var sm=document.createElement('summary');sm.textContent='Cách thêm khác: liên kết, dán nội dung, truyện mẫu';other.appendChild(sm);lib.appendChild(other);}\n"
        + "  var body=$('storyAddBody')||add;\n"
        + "  Array.from(body.childNodes).forEach(function(n){if(n!==tg)other.appendChild(n);});\n"
        + "  add.remove();}\n"
        + "}\n"
        + "fix1041();new MutationObserver(function(){requestAnimationFrame(fix1041);}).observe(document.body,{childList:true,subtree:true});setInterval(fix1041,2000);\n"
        + "})();</script>\n"
        + "<style>/* WS1048: mo truyen thi thu gon thu vien, bo bo dieu khien trung dau trang */\n"
        + "#vieneuReadBar{display:none!important}\n"
        + "#storyLibCollapsed{display:none;width:100%;min-height:48px;align-items:center;justify-content:space-between;gap:.6rem;font-weight:700;border-radius:12px;padding:.55rem .9rem}\n"
        + "body.caiLibCollapsed #storyLibCollapsed,body.caiStoryOpened1048 #storyLibCollapsed{display:flex}\n"
        + "body.caiLibCollapsed #story-zone-library>*:not(#storyLibCollapsed){display:none!important}\n"
        + "body.caiLibCollapsed #story-zone-resume{display:none!important}\n"
        + "body.caiLibCollapsed #story-zone-library{padding:.45rem .6rem!important;margin-bottom:.6rem}\n"
        + "</style>\n"
        + "<script>(function(){var $=function(id){return document.getElementById(id);};\n"
        + "var userOpenedLib=false,lastStoryId='__none__',applying1048=false;\n"
        + "/* Cai dat truyen: mac dinh chung (toc do/giong/bo doc/che do) dung cho moi truyen;\n"
        + "   doi trong mot truyen thi giu rieng cho truyen do, khong doi mac dinh chung.\n"
        + "   Vi tri va phan vai da luu rieng tung truyen o may chu. */\n"
        + "function lsGet(k){try{return localStorage.getItem(k);}catch(e){return null;}}\n"
        + "function lsSet(k,v){try{localStorage.setItem(k,v);}catch(e){}}\n"
        + "function defaults1048(){var d=null;try{d=JSON.parse(lsGet('cai-story-defaults')||'null');}catch(e){}\n"
        + " if(!d||typeof d!=='object'){d={speed:Number(lsGet('cai-story-speed')||1),\n"
        + "  voiceRegion:($('voiceRegion')||{}).value||'bac',voiceGender:($('voiceGender')||{}).value||'female',\n"
        + "  ttsEngine:lsGet('cai-tts-engine')||($('ttsEngine')||{}).value||'vivut',\n"
        + "  mode:lsGet('cai-story-listen-mode')||'listen'};lsSet('cai-story-defaults',JSON.stringify(d));}\n"
        + " return d;}\n"
        + "function overrides1048(){try{return JSON.parse(lsGet('cai-story-overrides')||'{}')||{};}catch(e){return {};}}\n"
        + "function storyId1048(){var S=window.caiStory||{};if(!window.__caiStoryOpened||!S.segments||!S.segments.length)return null;\n"
        + " return S.libraryId||S.hash||null;}\n"
        + "function setOverride1048(key,val){var id=storyId1048();if(!id)return;var all=overrides1048();\n"
        + " all[id]=all[id]||{};all[id][key]=val;lsSet('cai-story-overrides',JSON.stringify(all));}\n"
        + "function fmtSpeed1048(v){return String(v).replace('.',',')+'x';}\n"
        + "function applyEffective1048(id){var d=defaults1048();var o=id?(overrides1048()[id]||{}):{};\n"
        + " var eff={speed:o.speed!=null?o.speed:(id&&lsGet('cai-story-speed-'+id)?Number(lsGet('cai-story-speed-'+id)):d.speed),voiceRegion:o.voiceRegion||d.voiceRegion,\n"
        + "  voiceGender:o.voiceGender||d.voiceGender,ttsEngine:o.ttsEngine||d.ttsEngine,mode:o.mode||d.mode};\n"
        + " ['sfSpeed','slSpeed'].forEach(function(x){var b=$(x);if(b)b.textContent=fmtSpeed1048(eff.speed);});\n"
        + " var vs=$('vieneuSpeed');if(vs&&[].some.call(vs.options,function(op){return op.value===String(eff.speed);}))vs.value=String(eff.speed);\n"
        + " [['storyVoiceRegion','voiceRegion',eff.voiceRegion],['storyVoiceGender','voiceGender',eff.voiceGender],\n"
        + "  ['storyTtsEngine','ttsEngine',eff.ttsEngine]].forEach(function(p){[p[0],p[1]].forEach(function(x){var s=$(x);if(s)s.value=p[2];});});\n"
        + " if(window.caiVieneuState){window.caiVieneuState.engine=eff.ttsEngine;\n"
        + "  if(window.caiTtsApplyEngine)window.caiTtsApplyEngine();var ste=$('storyTtsEngine');if(ste)ste.value=eff.ttsEngine;}\n"
        + " var wantListen=eff.mode==='listen';var ml=$('slModeListen'),mr=$('slModeRead');\n"
        + " if(ml&&mr&&ml.getAttribute('aria-pressed')!==String(wantListen)){applying1048=true;(wantListen?ml:mr).click();applying1048=false;}\n"
        + " return eff;}\n"
        + "window.caiStorySettings1048={defaults:defaults1048,overrides:overrides1048,apply:applyEffective1048};\n"
        + "function ensureBtn(){var lib=$('story-zone-library');if(!lib)return null;var b=$('storyLibCollapsed');\n"
        + " if(!b){b=document.createElement('button');b.type='button';b.id='storyLibCollapsed';b.setAttribute('aria-controls','storyLibrary');\n"
        + "  b.onclick=function(){userOpenedLib=!userOpenedLib;sync1048();};lib.insertBefore(b,lib.firstChild);}\n"
        + " return b;}\n"
        + "function ensureStop(){var row=document.querySelector('#storyListen .slControls');if(!row||$('slStop'))return;\n"
        + " var b=document.createElement('button');b.type='button';b.id='slStop';b.textContent='⏹';b.setAttribute('aria-label','Dừng đọc');b.title='Dừng đọc';\n"
        + " b.onclick=function(){if(window.caiStoryCloseSession)window.caiStoryCloseSession();sync1048();};\n"
        + " var sp=$('slSpeed');if(sp)row.insertBefore(b,sp);else row.appendChild(b);}\n"
        + "function sync1048(){var b=ensureBtn();ensureStop();\n"
        + " var S=window.caiStory||{};var opened=!!window.__caiStoryOpened&&!!(S.segments&&S.segments.length);\n"
        + " if(!opened)userOpenedLib=false;\n"
        + " var collapsed=opened&&!userOpenedLib;\n"
        + " if(document.body.classList.contains('caiLibCollapsed')!==collapsed)document.body.classList.toggle('caiLibCollapsed',collapsed);\n"
        + " if(document.body.classList.contains('caiStoryOpened1048')!==opened)document.body.classList.toggle('caiStoryOpened1048',opened);\n"
        + " if(b){var _ae=String(opened&&!collapsed);if(b.getAttribute('aria-expanded')!==_ae)b.setAttribute('aria-expanded',_ae);\n"
        + "  var act=collapsed?'Mở thư viện ▸':'Thu gọn ▾';\n"
        + "  if(b.dataset.act!==act){b.dataset.act=act;b.textContent='';var s1=document.createElement('span');s1.textContent='📚 Thư viện';var s2=document.createElement('span');s2.textContent=act;b.append(s1,s2);}}\n"
        + " var id=storyId1048();var key=id||'__none__';\n"
        + " if(key!==lastStoryId){lastStoryId=key;if(id)userOpenedLib=false;applyEffective1048(id);sync1048();}}\n"
        + "window.caiSync1048=sync1048;\n"
        + "/* Doi giong/bo doc trong truyen: rieng truyen nay, khong luu mac dinh chung.\n"
        + "   Doi o Cai dat: mac dinh chung cho moi truyen. */\n"
        + "document.addEventListener('change',function(e){var t=e.target;if(!t||!t.id)return;\n"
        + " var storySel={storyVoiceRegion:'voiceRegion',storyVoiceGender:'voiceGender',storyTtsEngine:'ttsEngine'};\n"
        + " if(storySel[t.id]&&storyId1048()){e.stopPropagation();setOverride1048(storySel[t.id],t.value);\n"
        + "  var pair=$(storySel[t.id]);if(pair)pair.value=t.value;\n"
        + "  if(t.id==='storyTtsEngine'&&window.caiVieneuState)window.caiVieneuState.engine=t.value;return;}\n"
        + " if(t.id==='ssSpeed'&&storyId1048()){var id=storyId1048();lsSet('cai-story-speed-'+id,String(t.value));\n"
        + "  setOverride1048('speed',Number(t.value));\n"
        + "  ['sfSpeed','slSpeed'].forEach(function(x){var b=$(x);if(b)b.textContent=fmtSpeed1048(t.value);});return;}\n"
        + " if(e.isTrusted&&['voiceRegion','voiceGender','ttsEngine'].indexOf(t.id)>=0){\n"
        + "  var d=defaults1048();d[t.id]=t.value;lsSet('cai-story-defaults',JSON.stringify(d));\n"
        + "  if(!storyId1048())applyEffective1048(null);}\n"
        + "},true);\n"
        + "document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('button'):null;\n"
        + " if(t&&!applying1048&&storyId1048()){\n"
        + "  if(t.id==='slModeListen')setOverride1048('mode','listen');\n"
        + "  if(t.id==='slModeRead')setOverride1048('mode','read');\n"
        + "  if(t.id==='slSpeed'||t.id==='sfSpeed')setTimeout(function(){var id=storyId1048();\n"
        + "   if(id)setOverride1048('speed',Number(lsGet('cai-story-speed-'+id)||defaults1048().speed));},80);}\n"
        + " setTimeout(sync1048,60);setTimeout(sync1048,600);},true);\n"
        + "/* Lan dau: mac dinh Chi nghe. Ban cu tu luu 'read' du chua chon, nen doi mot lan;\n"
        + "   sau do nguoi dung chon che do nao thi giu nguyen (chung hoac rieng tung truyen). */\n"
        + "try{if(!lsGet('cai-story-mode-defaulted')){lsSet('cai-story-mode-defaulted','listen');\n"
        + " var d0=defaults1048();d0.mode='listen';lsSet('cai-story-defaults',JSON.stringify(d0));lsSet('cai-story-listen-mode','listen');\n"
        + " var ml=$('slModeListen');if(ml&&ml.getAttribute('aria-pressed')!=='true')ml.click();}}catch(e){}\n"
        + "fetch('/api/personality').then(function(r){return r.json();}).then(function(r){var st=r&&r.settings;if(!st)return;\n"
        + " var d=defaults1048();var changed=false;\n"
        + " if(st.voiceRegion&&!d.voiceRegionKnown){d.voiceRegion=st.voiceRegion;d.voiceRegionKnown=1;changed=true;}\n"
        + " if(st.voiceGender&&!d.voiceGenderKnown){d.voiceGender=st.voiceGender;d.voiceGenderKnown=1;changed=true;}\n"
        + " if(changed){lsSet('cai-story-defaults',JSON.stringify(d));if(!storyId1048())applyEffective1048(null);}}).catch(function(){});\n"
        + "sync1048();setInterval(sync1048,700);\n"
        + "})();</script>\n"
        + "<style>\n"
        + "/* WS1047 so mau: token khoang cach/chu/bo goc/chuyen dong mot he (Material 8dp + Apple 44pt, khong sao chep thuong hieu) */\n"
        + ":root{--sp1:4px;--sp2:8px;--sp3:12px;--sp4:16px;--sp5:24px;--sp6:32px;--r-s:12px;--r-m:16px;--r-l:20px;--r-pill:999px;--motion:160ms cubic-bezier(.2,0,0,1);--shadow:0 1px 2px rgba(16,32,24,.06),0 8px 24px rgba(16,32,24,.06)}\n"
        + "html[data-theme=dark]{--shadow:0 1px 2px rgba(0,0,0,.35),0 8px 24px rgba(0,0,0,.28)}\n"
        + "body{font-size:1rem;line-height:1.55;letter-spacing:0}\n"
        + ".screen{padding:var(--sp4);max-width:920px;margin:0 auto;width:100%}\n"
        + "@media(min-width:861px){.screen{padding:var(--sp5) var(--sp6) var(--sp6)}}\n"
        + ".screenHead{margin:0 0 var(--sp4)}.screenHead h2,.screen>h2{font-size:1.75rem;line-height:1.2;letter-spacing:-.02em;margin:var(--sp2) 0 var(--sp3)}\n"
        + ".card{border-radius:var(--r-m)!important;padding:var(--sp4)!important;margin:0 0 var(--sp4)!important;box-shadow:var(--shadow)}\n"
        + ".card h2,.card h3{font-size:1.125rem;line-height:1.35;letter-spacing:-.01em;margin:0 0 var(--sp2)}\n"
        + ".card p{margin:var(--sp2) 0}small{font-size:.875rem;line-height:1.5}\n"
        + "button{min-height:44px;padding:10px var(--sp4);border-radius:var(--r-s);font-size:.9375rem;line-height:1.3;transition:background-color var(--motion),border-color var(--motion),color var(--motion),transform var(--motion),box-shadow var(--motion)}\n"
        + "button:active:not(:disabled){transform:scale(.98)}\n"
        + "input,select,textarea{min-height:48px;padding:var(--sp3) 14px;border-radius:var(--r-s)!important;font-size:1rem;line-height:1.45}\n"
        + "input[type=search]{border-radius:var(--r-pill)!important;padding-left:var(--sp4)}\n"
        + "details{border-radius:var(--r-m)}details>summary{min-height:48px;padding:var(--sp3) var(--sp4)!important;border-radius:var(--r-s);display:flex;align-items:center;gap:var(--sp2);transition:background-color var(--motion)}\n"
        + ".card details{border:0!important;box-shadow:none!important;background:transparent!important;padding:0!important;margin:var(--sp3) 0 0!important}\n"
        + ".card details>summary{border:1.5px solid var(--cai-btn-border)!important}\n"
        + "/* Tro chuyen (o nhap kieu ChatGPT/Claude: mot o lon, gui ro, chip goi y) */\n"
        + ".modeBtn{border-radius:var(--r-pill)!important;min-height:40px;padding:8px var(--sp4);margin:0 var(--sp2) var(--sp2) 0}\n"
        + ".modeBtn.active{background:var(--cai-surface2)!important;box-shadow:inset 0 0 0 1.5px var(--cai-accent-text)!important}\n"
        + "#suggestRow{gap:var(--sp2)!important;padding:2px 2px var(--sp2)!important;scroll-padding-left:2px;-webkit-mask-image:linear-gradient(90deg,#000 92%,transparent);mask-image:linear-gradient(90deg,#000 92%,transparent)}\n"
        + "#suggestRow .suggestChip{min-height:40px!important;height:auto!important;padding:8px 14px!important;font-size:.9375rem!important}\n"
        + ".composerBox{border-radius:var(--r-l)!important;padding:var(--sp3)!important;box-shadow:var(--shadow)}\n"
        + ".composerBtns button,#attach,#mic,#handsBtn,#optionsToggle{border-radius:var(--r-pill)!important}\n"
        + "main{padding:0!important}.screen>*{max-width:100%}\n"
        + "#trBar{flex-wrap:wrap!important;gap:var(--sp2);align-items:center;margin-top:var(--sp3)}\n"
        + "#trBar select{flex:1 1 76px;min-width:0}\n"
        + "#trSwap{flex:0 1 auto;white-space:nowrap}#trGo{flex:1 1 88px;background:color-mix(in srgb,var(--accent,#0a7a5c) 78%,#000)!important;color:#fff!important;border-color:transparent!important;font-weight:750}\n"
        + ".chatBubble{border-radius:18px;padding:10px 14px;line-height:1.55}\n"
        + "#resultBox{border-radius:var(--r-m)!important;padding:var(--sp4)!important}\n"
        + "/* Cong viec (Linear/Todoist: nhom trang thai, the gon, so luong) */\n"
        + "#workBoard{gap:var(--sp3)!important}.workGroup{border-radius:var(--r-m)!important;padding:var(--sp4)!important;box-shadow:var(--shadow)}\n"
        + ".workGroup h3{font-size:1rem;margin:0 0 var(--sp2)!important}.workEmpty{margin:0!important}\n"
        + ".workCard{border-radius:var(--r-s)!important;padding:var(--sp3)!important;margin:var(--sp2) 0 0!important}\n"
        + ".statusChip{font-size:.8125rem;padding:2px 10px}\n"
        + "/* Cong cu (Material/GOV.UK: tim truoc, the mot viec) */\n"
        + "#toolSearch47{width:100%;margin:0 0 var(--sp3)} section.card[data-ws1047-match]{display:block!important}\n"
        + ".toolGrid{gap:var(--sp3)!important}.toolGrid button{border-radius:var(--r-m)!important;padding:var(--sp4) var(--sp4) 52px!important;box-shadow:var(--shadow)}\n"
        + ".toolGrid button:hover{border-color:var(--cai-accent-text)!important}\n"
        + ".toolUse{right:var(--sp3)!important;bottom:var(--sp3)!important;background:var(--cai-surface2);border-radius:var(--r-pill);padding:6px 14px;min-height:32px;display:inline-flex;align-items:center}\n"
        + "@media(max-width:560px){.toolGrid{grid-template-columns:1fr!important}}\n"
        + "/* Nghe truyen (Apple Books/Spotify: thu vien sach, nut chinh ro) */\n"
        + "#storyLibTools{display:flex!important;flex-wrap:wrap;gap:var(--sp2);align-items:center}\n"
        + "#storyLibTools input[type=search]{flex:1 1 100%!important;min-width:0}\n"
        + "#storyLibTools button,#storyLibTools select{min-height:44px;border-radius:var(--r-pill)!important;padding:8px 14px}\n"
        + "#storyAddToggle{padding:8px var(--sp4)!important}\n"
        + ".emptyState{padding:var(--sp5) var(--sp4);text-align:center}\n"
        + "#storyOtherWays>summary{border-radius:var(--r-s)}\n"
        + "/* Cai dat (iOS/Android: segmented Thuong dung/Nang cao, nhom ro) */\n"
        + ".advTabs{display:flex!important;gap:var(--sp1);background:var(--cai-surface2);border-radius:14px;padding:var(--sp1);margin:0 0 var(--sp4);max-width:520px}\n"
        + ".advTabs .advTab{flex:1;min-height:44px;border:0!important;border-radius:10px!important;background:transparent!important;color:var(--cai-muted)!important;font-weight:650;box-shadow:none!important}\n"
        + ".advTabs .advTab[aria-selected=true]{background:var(--cai-surface)!important;color:var(--cai-text)!important;box-shadow:var(--shadow)!important}\n"
        + "#settingsSearch{width:100%;margin:0 0 var(--sp3)}\n"
        + "/* Tro giup (GOV.UK: tim loi thuong, buoc ngan, mot nut chinh) */\n"
        + "#screen-tro-giup .card p{max-width:65ch}\n"
        + "#kbSearch{width:100%}\n"
        + "#kbFind{background:color-mix(in srgb,var(--accent,#0a7a5c) 78%,#000)!important;color:#fff!important;border-color:transparent!important;font-weight:750;min-width:96px;margin-top:var(--sp2)}\n"
        + "#storyAddToggle{background:#0a6b50!important}html[data-theme=dark] #storyAddToggle{background:#0a6b50!important}\n"
        + "#storyAddHint,.addingErr,.storyOpenErr{color:var(--cai-danger)!important;font-weight:600}\n"
        + ".groupHead{font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--cai-muted);margin:var(--sp5) 0 var(--sp2)}\n"
        + "input[type=checkbox],input[type=radio]{width:24px;height:24px;min-height:24px;accent-color:#0a6b50;flex:0 0 auto}\n"
        + "#freePrompt{min-height:64px}\n"
        + "/* Dieu huong + chuyen dong */\n"
        + "#appNav button{transition:background-color var(--motion),color var(--motion)}\n"
        + "@media(max-width:860px){#appNav button[data-screen]{border-radius:14px!important}}\n"
        + ".screen{animation:caiScreenIn 180ms cubic-bezier(.2,0,0,1)}@keyframes caiScreenIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}\n"
        + "@media(prefers-reduced-motion:reduce){.screen{animation:none!important}button{transition:none!important}button:active:not(:disabled){transform:none}}\n"
        + "</style>\n"
        + "<script>"
        + "(function(){var $=function(id){return document.getElementById(id);};\n"
        + "/* Cong cu: o tim tren cung, loc the theo loi thuong (khong dau cung duoc) */\n"
        + "function noDau(t){return String(t||'').toLowerCase().normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d');}\n"
        + "function fixTools47(){var sc=$('screen-cong-cu');if(!sc||$('toolSearch47'))return;var grid=sc.querySelector('.toolGrid');if(!grid)return;\n"
        + " var inp=document.createElement('input');inp.id='toolSearch47';inp.type='search';inp.placeholder='Tìm công cụ… ví dụ: đọc chữ trong ảnh';inp.setAttribute('aria-label','Tìm công cụ');\n"
        + " grid.parentNode.parentNode.insertBefore(inp,grid.parentNode);\n"
        + " inp.addEventListener('input',function(){var toks=noDau(inp.value.trim()).split(/\\s+/).filter(function(w){return w&&['trong','tu','cua','cho','voi','la','va','de'].indexOf(w)<0;});sc.querySelectorAll('.toolGrid button, section.card').forEach(function(b){var t=noDau(b.textContent);var ok=toks.every(function(w){return t.indexOf(w)>=0;});b.style.display=ok?'':'none';if(ok&&toks.length){b.hidden=false;b.dataset.ws1047Match='1';}else{delete b.dataset.ws1047Match;}});});}\n"
        + "/* Tro giup: bo chu ky thuat trong vi du, giu loi thuong */\n"
        + "function fixHelp47(){var q=$('kbSearch');if(q&&/quota/.test(q.placeholder))q.placeholder='Ví dụ: hết lượt miễn phí';}\n"
        + "function fixNames47(){document.querySelectorAll('button').forEach(function(b){var n=(b.getAttribute('aria-label')||b.innerText||b.title||'').trim();if(n)return;var card=b.closest('.card,section,details');var h=card?card.querySelector('h2,h3,summary'):null;b.setAttribute('aria-label',h?('Thao tác: '+h.textContent.trim().slice(0,60)):'Thao tác');});}\n"
        + "function fix47(){fixTools47();fixHelp47();fixNames47();}\n"
        + "fix47();new MutationObserver(function(){requestAnimationFrame(fix47);}).observe(document.body,{childList:true,subtree:true});setInterval(fix47,3000);})();\n"
        + "</script>\n"
        + "<style>/* WS1053 Tro chuyen day du: nhieu hoi thoai, sao chep/doc/lam tiep, gui lai */\n"
        + ".chatThreadBar{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;margin:0 0 .6rem}.chatThreadBar select{max-width:16rem}.chatActions{display:flex;flex-wrap:wrap;gap:.35rem;margin-top:.5rem}.chatActions button{min-height:36px;padding:.25rem .6rem;border-radius:999px;font-size:.88rem}#chatRetry{margin:.4rem 0}#giao-viec{display:flex;flex-direction:column;height:calc(100dvh - 2.8rem);max-height:calc(100dvh - 2.8rem)}#resultBox{flex:1 1 auto;min-height:0!important;max-height:none!important;overflow-y:auto;overscroll-behavior:contain}#giao-viec .promptRow{flex:0 0 auto}#chatNewMsg{margin-left:auto}@media(max-width:700px){#giao-viec{height:calc(100dvh - 7.5rem);max-height:calc(100dvh - 7.5rem)}}\n"
        + "</style>\n"
        + "<script>\n"
        + "(function(){\n"
        + "var $=function(id){return document.getElementById(id);};\n"
        + "var box=$('resultBox'),input=$('freePrompt');if(!box||!input||$('chatThreadBar'))return;\n"
        + "var KEY='cai-chat-threads-v1',threads=[],activeId='';\n"
        + "try{var saved=JSON.parse(localStorage.getItem(KEY)||'{}');threads=Array.isArray(saved.threads)?saved.threads:[];activeId=saved.activeId||'';}catch(e){}\n"
        + "function newThread(){return{id:'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,7),title:'H\u1ed9i tho\u1ea1i m\u1edbi',messages:[],draft:''};}\n"
        + "if(!threads.length)threads=[newThread()];\n"
        + "if(!threads.some(function(t){return t.id===activeId;}))activeId=threads[0].id;\n"
        + "function active(){return threads.find(function(t){return t.id===activeId;})||threads[0];}\n"
        + "function save(){threads=threads.slice(0,20);threads.forEach(function(t){t.messages=(t.messages||[]).slice(-100);});\n"
        + " try{localStorage.setItem(KEY,JSON.stringify({threads:threads,activeId:activeId}));}catch(e){}}\n"
        + "window.caiChatHistory=function(){return active().messages.slice(-6);};\n"
        + "var bar=document.createElement('div');bar.id='chatThreadBar';bar.className='chatThreadBar';\n"
        + "bar.innerHTML='<label>H\u1ed9i tho\u1ea1i <select id=\"chatThreadSel\" aria-label=\"Ch\u1ecdn h\u1ed9i tho\u1ea1i\"></select></label>'\n"
        + " +'<button type=\"button\" id=\"chatThreadNew\">+ H\u1ed9i tho\u1ea1i m\u1edbi</button>'\n"
        + " +'<button type=\"button\" id=\"chatThreadDel\">X\u00f3a h\u1ed9i tho\u1ea1i</button>'\n"
        + " +'<span id=\"chatThreadMsg\" role=\"status\"></span>';\n"
        + "box.parentNode.insertBefore(bar,box);\n"
        + "function drawBar(){var sel=$('chatThreadSel');sel.innerHTML='';\n"
        + " threads.forEach(function(t){var o=document.createElement('option');o.value=t.id;\n"
        + "  o.textContent=(t.title||'H\u1ed9i tho\u1ea1i m\u1edbi').slice(0,42);sel.appendChild(o);});\n"
        + " sel.value=activeId;}\n"
        + "function bubbleText(row){var b=row.querySelector('.chatBubble');if(!b)return'';\n"
        + " var c=b.cloneNode(true);c.querySelectorAll('.chatActions').forEach(function(x){x.remove();});\n"
        + " return c.textContent.replace(/^(B\u1ea1n|CAI):\\s*/,'').trim();}\n"
        + "function addActions(row,who,text){if(who!=='cai'||row.querySelector('.chatActions'))return;\n"
        + " var acts=document.createElement('span');acts.className='chatActions';\n"
        + " [['Sao ch\u00e9p',function(btn){var done=function(){btn.textContent='\u0110\u00e3 sao ch\u00e9p';};\n"
        + "   if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(done,done);\n"
        + "   else{var ta=document.createElement('textarea');ta.value=text;document.body.appendChild(ta);ta.select();\n"
        + "    try{document.execCommand('copy');}catch(e){}ta.remove();done();}}],\n"
        + "  ['\u0110\u1ecdc',function(btn){if(window.speechSynthesis&&speechSynthesis.speaking){speechSynthesis.cancel();btn.textContent='\u0110\u1ecdc';return;}\n"
        + "   if(!window.speechSynthesis){btn.textContent='M\u00e1y ch\u01b0a c\u00f3 gi\u1ecdng \u0111\u1ecdc';return;}\n"
        + "   var u=new SpeechSynthesisUtterance(text);u.lang='vi-VN';\n"
        + "   var v=speechSynthesis.getVoices().filter(function(x){return x.lang&&x.lang.toLowerCase().indexOf('vi')===0;})[0];\n"
        + "   if(v)u.voice=v;u.onend=function(){btn.textContent='\u0110\u1ecdc';};btn.textContent='D\u1eebng \u0111\u1ecdc';speechSynthesis.speak(u);}],\n"
        + "  ['N\u00f3i r\u00f5 h\u01a1n',function(){var m=$('modeChat');if(m&&!m.classList.contains('active'))m.click();\n"
        + "   input.value='N\u00f3i r\u00f5 h\u01a1n gi\u00fap t\u00f4i';$('freeRun').click();}],\n"
        + "  ['Cho v\u00ed d\u1ee5',function(){var m=$('modeChat');if(m&&!m.classList.contains('active'))m.click();\n"
        + "   input.value='Cho t\u00f4i m\u1ed9t v\u00ed d\u1ee5';$('freeRun').click();}],\n"
        + "  ['L\u00e0m vi\u1ec7c n\u00e0y',function(){var last=active().messages.filter(function(x){return x.who==='me';}).pop();\n"
        + "   var m=$('modeTask');if(m)m.click();input.value=last?last.text:'';input.focus();}]\n"
        + " ].forEach(function(pair){var b=document.createElement('button');b.type='button';b.textContent=pair[0];\n"
        + "  b.setAttribute('aria-label',pair[0]+' c\u00e2u tr\u1ea3 l\u1eddi n\u00e0y');b.onclick=function(){pair[1](b);};acts.appendChild(b);});\n"
        + " row.querySelector('.chatBubble').appendChild(acts);}\n"
        + "function render(){box.querySelectorAll('.chatRow').forEach(function(r){r.remove();});\n"
        + " active().messages.forEach(function(m){var row=document.createElement('div');\n"
        + "  row.className='chatRow'+(m.who==='me'?' me':'');row.dataset.ws1053='restored';\n"
        + "  var b=document.createElement('div');b.className='chatBubble';\n"
        + "  b.textContent=(m.who==='me'?'B\u1ea1n: ':'CAI: ')+m.text;row.appendChild(b);box.appendChild(row);\n"
        + "  addActions(row,m.who,m.text);});\n"
        + " if(active().messages.length&&window.caiHideResultHint)window.caiHideResultHint();\n"
        + " box.scrollTop=box.scrollHeight;drawBar();}\n"
        + "var lastCapture={key:'',at:0};\n"
        + "new MutationObserver(function(muts){muts.forEach(function(mu){\n"
        + " Array.from(mu.addedNodes).forEach(function(node){\n"
        + "  if(!node.classList||!node.classList.contains('chatRow')||node.dataset.ws1053)return;\n"
        + "  var who=node.classList.contains('me')?'me':'cai',text=bubbleText(node);if(!text)return;\n"
        + "  var key=who+'|'+text,now=Date.now();\n"
        + "  if(key===lastCapture.key&&now-lastCapture.at<1500){node.remove();return;}\n"
        + "  lastCapture={key:key,at:now};node.dataset.ws1053='captured';\n"
        + "  var t=active();t.messages.push({who:who,text:text});\n"
        + "  if(who==='me'&&t.messages.filter(function(x){return x.who==='me';}).length===1)t.title=text.slice(0,42);\n"
        + "  addActions(node,who,text);save();drawBar();});});}).observe(box,{childList:true});\n"
        + "function switchTo(id){active().draft=input.value;activeId=id;input.value=active().draft||'';save();render();}\n"
        + "$('chatThreadSel').onchange=function(){switchTo(this.value);};\n"
        + "$('chatThreadNew').onclick=function(){active().draft=input.value;var t=newThread();\n"
        + " threads.unshift(t);activeId=t.id;input.value='';save();render();input.focus();};\n"
        + "$('chatThreadDel').onclick=function(){threads=threads.filter(function(t){return t.id!==activeId;});\n"
        + " if(!threads.length)threads=[newThread()];activeId=threads[0].id;input.value=active().draft||'';\n"
        + " save();render();$('chatThreadMsg').textContent='\u0110\u00e3 x\u00f3a h\u1ed9i tho\u1ea1i.';};\n"
        + "input.addEventListener('input',function(){active().draft=input.value;save();});\n"
        + "window.addEventListener('beforeunload',function(){active().draft=input.value;save();});\n"
        + "if(active().draft&&!input.value)input.value=active().draft;\n"
        + "render();\n"
        + "/* Loi mat ket noi: nut Gui lai ro rang, giu nguyen cau da go. */\n"
        + "setInterval(function(){var rs=$('freeResult');if(!rs)return;\n"
        + " var bad=/Ch\u01b0a g\u1eedi \u0111\u01b0\u1ee3c|m\u1ea5t k\u1ebft n\u1ed1i/.test(rs.textContent||'');\n"
        + " var btn=$('chatRetry');\n"
        + " if(bad&&!btn){btn=document.createElement('button');btn.type='button';btn.id='chatRetry';\n"
        + "  btn.textContent='G\u1eedi l\u1ea1i';btn.onclick=function(){btn.remove();$('freeRun').click();};\n"
        + "  rs.parentNode.insertBefore(btn,rs.nextSibling);}\n"
        + " if(!bad&&btn)btn.remove();},800);\n"
        + "window.caiChatNearBottom=true;\n"
        + "var newBtn=document.createElement('button');newBtn.type='button';newBtn.id='chatNewMsg';\n"
        + "newBtn.textContent='C\u00e2u m\u1edbi \u2193';newBtn.hidden=true;bar.appendChild(newBtn);\n"
        + "newBtn.onclick=function(){window.caiChatNearBottom=true;newBtn.hidden=true;box.scrollTop=box.scrollHeight;};\n"
        + "box.addEventListener('scroll',function(){\n"
        + " window.caiChatNearBottom=box.scrollHeight-box.scrollTop-box.clientHeight<80;\n"
        + " if(window.caiChatNearBottom)newBtn.hidden=true;});\n"
        + "new MutationObserver(function(){if(window.caiChatNearBottom===false)newBtn.hidden=false;})\n"
        + " .observe(box,{childList:true});\n"
        + "})();\n"
        + "</script>\n"
        + '</main></body></html>';
}

const wakeTemplateCache = new Map();
// WS847: trang tinh render 1 lan, gzip + ETag/304 (truoc: /bat-dau
// 36.734B moi lan tai, khong nen, khong dieu kien). Noi dung khong doi.
const staticPageCache = new Map();

// WS1055: monitor chinh chay ca ngay, cache trang/truyen/mau giong giu
// RAM tang dan (do that 28/12: sau ~2 gio PSS 72MB, moi mo lai PSS
// ~49MB; node tran RSS da ~50MB nen muc tieu tinh theo PSS). Khi ranh
// lau khong ai goi thi bo cache dung lai duoc (trang tinh render lai,
// truyen phan vai lai, mau giong nap lai) + goi GC neu duoc mo
// --expose-gc, de RAM ranh tro ve gan muc moi mo. Khong dung job nhap
// sach dang chay, khong doi noi dung tra loi.
export function trimMonitorMemory(gcImpl = globalThis.gc) {
  // WS1058: job nhap truyen da xong/loi/huy van giu result (chu sach toi
  // 1,5 trieu ky tu + anh bia) trong RAM mai mai; meta tren dia da luu
  // ket qua va status tu doc meta khi khong con job trong RAM, nen ranh
  // thi bo job da ket thuc, giu nguyen job dang chay.
  let storyJobsPruned = 0;
  for (const [id, job] of storyImportJobs) {
    if (job && job.state !== 'running') { storyImportJobs.delete(id); storyJobsPruned += 1; }
  }
  const cleared = { staticPages: staticPageCache.size,
    storyParsed: storyParsedCache.size, wakeTemplates: wakeTemplateCache.size,
    statusProbes: statusProbeCache.size, storyJobsPruned };
  staticPageCache.clear(); storyParsedCache.clear(); wakeTemplateCache.clear();
  statusProbeCache.clear(); // WS1057: ket qua do may cu, do lai khi can
  let gcRan = false;
  try { if (typeof gcImpl === 'function') { gcImpl(); gcRan = true; } } catch { /* GC loi khong duoc lam sap monitor */ }
  return { ...cleared, gcRan };
}
export function monitorIdleTrimMs(env = process.env) {
  const raw = env.CAI_MONITOR_IDLE_TRIM_MS;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : 0;
  }
  return 60000; // WS1070: don som hon (truoc 5 phut), trang render lai ~23ms do that
}

// WS1080: don khi ranh khong du khi dang dung that: trang mo lien tuc
// tu goi lai (bang viec 1s, khoa 3s, trang thai 15s) nen dong ho ranh
// khong bao gio du han, cache khong duoc don, heap tran 64MB day dan
// roi sap OOM (do that 30/12/2026 10:28: heap 62,9/64,5MB sau 17 phut
// dung, systemd dung lai NRestarts=1). Canh ap luc heap ngay ca khi
// dang dung: day >=72% tran thi don cache + GC (cache dung lai duoc,
// noi dung tra loi khong doi); da don ma van >=85% va khong co yeu
// cau/viec dang chay thi thoat em ma 75 de bo giam sat dung lai truoc
// khi sap OOM mat trang. Khong bo giam sat (restartMs=0) thi khong
// tu thoat, chi don lap lai co han che tan suat.
export function monitorHeapPressureAction({ heapUsedBytes, heapLimitBytes,
  activeRequests = 0, busy = false, trimmedRecently = false } = {}) {
  const used = Number(heapUsedBytes); const limit = Number(heapLimitBytes);
  if (!Number.isFinite(used) || !Number.isFinite(limit) || used < 0 || limit <= 0) return 'none';
  const ratio = used / limit;
  if (ratio >= 0.85 && trimmedRecently && !(activeRequests > 0) && !busy) return 'restart';
  if (ratio >= 0.72) return 'trim';
  return 'none';
}
export function monitorHeapGuardEnabled(env = process.env) {
  return String(env.CAI_MONITOR_HEAP_GUARD ?? '') !== '0';
}

// WS1066: monitor chinh chay lau RAM ranh van cao hon muc moi mo (do
// that 29/12: PSS ~57MB sau 75 phut, cach ly moi mo ~39-41MB; don
// cache WS1055-1058 khong go duoc module da nap/phan manh heap).
// Chi noi co bo giam sat dung lai moi duoc bat: bo giam sat dat
// CAI_MONITOR_IDLE_RESTART_MS, mac dinh tat (npm chay tay/Tauri khong
// tu thoat). Thoat ma 75 (khac 0) de systemd Restart=on-failure va
// Docker restart: unless-stopped deu dung lai that; ma 0 thi systemd
// on-failure khong dung lai. Chan khi dang co yeu cau/job nhap
// truyen/viec dang chay; uptime toi thieu mac dinh max(han ranh, 1
// gio) chong vong lap khoi dong lai ke ca khi han ranh dat qua ngan.
export const MONITOR_IDLE_RESTART_EXIT_CODE = 75;
export function monitorIdleRestartMs(env = process.env) {
  const raw = env.CAI_MONITOR_IDLE_RESTART_MS;
  if (raw === undefined || raw === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : 0;
}
export function monitorIdleRestartMinUptimeMs(env = process.env, restartMs = 0) {
  const raw = env.CAI_MONITOR_IDLE_RESTART_MIN_UPTIME_MS;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : Math.max(restartMs, 3600000);
  }
  return Math.max(restartMs, 3600000);
}
// WS1078: yeu cau kiem suc khoe tu dong (GET/HEAD khong phai trinh
// duyet, hoac header x-cai-health-check: 1) khong tinh la nguoi dung
// dang dung: cac luot kiem theo gio cham /bat-dau truoc day reset dong
// ho ranh nen tu khoi dong lai khi ranh 2 gio khong bao gio kich hoat
// (do that 2026-12-30: chay 5 gio 50, PSS 46.209kB, NRestarts=0).
// POST va GET tu trinh duyet (User-Agent Mozilla) van tinh hoat dong.
// Yeu cau kiem van dem activeRequests nen khong thoat giua chung.
export function isMonitorHealthProbe(req) {
  const method = String(req?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return false;
  const headers = req?.headers ?? {};
  if (String(headers['x-cai-health-check'] ?? '') === '1') return true;
  const ua = String(headers['user-agent'] ?? '');
  return !/Mozilla\//.test(ua);
}
export function idleRestartDue({ now, startedAt, lastRequestAt, restartMs,
  minUptimeMs, activeRequests = 0, storyJobsRunning = 0, busy = false } = {}) {
  if (!(restartMs > 0)) return false;
  if (activeRequests > 0 || storyJobsRunning > 0 || busy) return false;
  if (now - startedAt < minUptimeMs) return false;
  return now - lastRequestAt >= restartMs;
}
export function staticPage(key, render) {
  if (!staticPageCache.has(key)) {
    const body = Buffer.from(render(), 'utf8');
    staticPageCache.set(key, { body, gz: zlib.gzipSync(body, { level: 9 }),
      etag: '"' + crypto.createHash('sha256').update(body).digest('hex').slice(0, 32) + '"' });
  }
  return staticPageCache.get(key);
}
export function sendStaticHtml(req, res, key, render) {
  const page = staticPage(key, render);
  if (req.headers['if-none-match'] === page.etag) {
    res.writeHead(304, { etag: page.etag, 'cache-control': 'no-cache' }); res.end(); return;
  }
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: page.etag,
    'cache-control': 'no-cache', vary: 'accept-encoding',
    ...(gz ? { 'content-encoding': 'gzip' } : {}),
    'content-length': (gz ? page.gz : page.body).length });
  res.end(gz ? page.gz : page.body);
}

// WS849: doc cache ben chan doan may truc tiep (khong nap module nang
// product-machine-operator, do that nap duoi quota ton ~1,5s). Cung
// dinh dang file operator ghi; tra kem tuoi that + lam moi nen o route.
export function readPersistedMachineDiagnosis(home) {
  try {
    const raw = JSON.parse(fs.readFileSync(
      path.join(String(home), '.cache', 'cai', 'machine-diagnosis.json'), 'utf8'));
    if (!raw || typeof raw.at !== 'number' || !raw.result || raw.result.ok !== true
      || !Array.isArray(raw.result.findings) || !raw.result.probes
      || typeof raw.result.probes !== 'object') return null;
    return raw;
  } catch { return null; }
}


// WS853: bang route API + method duoc phep (audit WS852: /api la tra
// trang monitor 200, POST /api/status cung 200). Nay /api khong ton tai
// tra 404 JSON binh dan, method sai tra 405 kem Allow, route trang giu
// nguyen. HEAD tinh nhu GET. Them route moi phai khai o day, test ws853
// doi chieu bang nay voi handler that.
export const API_ROUTES = {
  '/api/status': ['GET'],
  '/api/resources': ['GET'],
  '/api/work': ['GET'],
  '/api/schedules/toggle': ['POST'],
  '/api/drill': ['GET', 'POST'],
  '/api/sample': ['POST'],
  '/api/launcher': ['GET'],
  '/api/extension': ['GET'],
  '/api/desktop-summon': ['GET'],
  '/api/desktop-summon/autostart': ['POST'],
  '/api/voice-check': ['GET'],
  '/api/recovery-drill': ['POST'],
  '/api/beta-audit': ['GET'],
  '/api/linux-beta': ['GET'],
  '/api/free-task': ['POST'],
  '/api/history': ['GET'],
  '/api/history/delete': ['POST'],
  '/api/machine': ['GET'],
  '/api/machine/drill': ['POST'],
  '/api/resilience': ['GET', 'POST'],
  '/api/organize': ['GET', 'POST'],
  '/api/research': ['POST'],
  '/api/personality': ['GET', 'POST'],
  '/api/personality/measure': ['GET'],
  '/api/voice-native': ['GET'],
  '/api/voice-native/speak': ['POST'],
  '/api/voice-native/tts-online': ['POST'],
  '/api/voice-native/transcribe': ['POST'],
  '/api/voice-native/wake': ['POST'],
  '/api/voice-native/enroll-speaker': ['POST'],
  '/api/voice-native/forget-speaker': ['POST'],
  '/api/voice-native/speak-stream': ['POST'],
  '/api/voice-native/vieneu-download': ['POST'],
  '/api/voice-native/vieneu-delete': ['POST'],
  '/api/voice-native/story-cast': ['POST'],
  '/api/voice-native/story-position': ['POST'],
  '/api/voice-native/story-report': ['POST'],
  '/api/voice-native/story-import': ['POST'],
  '/api/voice-native/story-library': ['POST'],
  '/api/kb': ['GET'],
  '/api/key-entry': ['GET', 'POST'],
  '/api/noreg-providers': ['GET'],
  '/api/provider-attributes': ['GET'],
  '/api/lessons': ['GET', 'POST'],
  '/api/service-catalog': ['GET', 'POST'],
  '/api/user-paid': ['GET', 'POST'],
  '/api/rsi': ['GET', 'POST'],
  '/api/bug-report': ['POST'],
  '/api/sentry': ['GET', 'POST'],
  '/api/ip-locale': ['GET', 'POST'],
  '/api/ocr': ['GET', 'POST'],
  '/api/auto-login': ['GET', 'POST'],
  '/api/translate': ['POST'],
  '/api/error-capture': ['POST'],
};

function sendApiError(res, code, reason, notice, allow = null) {
  res.writeHead(code, { 'content-type': 'application/json',
    ...(allow ? { allow: allow.join(', ') } : {}) });
  res.end(JSON.stringify({ ok: false,
    status: code === 404 ? 'not-found' : 'method-not-allowed', reason, notice }));
}

// WS857: body JSON khong phai object (null/mang/chuoi/so) truoc day lam
// 13 route POST nem loi 500 (input.action tren null). Chuan hoa ve {}
// de tung handler tra loi binh dan dung muc, khong 500, khong treo.
export function parseJsonObject(body) {
  try { const v = JSON.parse(body || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
  catch { return {}; }
}
const VIEW_ONLY_NOTICE = 'Bạn chưa bấm Đồng ý cấp quyền (hoặc đang ở chế độ chỉ xem) nên CAI chưa làm việc này. '
  + 'Việc và dữ liệu của bạn giữ nguyên. Muốn CAI làm giúp, bạn bấm Đồng ý ở mục cấp quyền phía trên.';
export function createMonitorServer(root, { cacheMs = 30000, linuxBetaCacheMs = 120000, linuxBetaRunner = null, sampleRunner = null, freeTaskRunner = null, historyDir = null, resilienceDir = null, personalityDir = null, voiceTools = null, desktopHome = null, prewarm = false, prewarmDelayMs = 1500, machinePrewarmDelayMs = 4000, probeCacheFile = undefined, scheduleToggleRunner = null, workDeps = null, idleTrimMs = null, gcImpl = undefined, idleRestartMs = null, idleRestartMinUptimeMs = null, onIdleRestart = null,
  heapStatsImpl = null, heapCheckMs = null, heapTrimCooldownMs = null,
  onHeapPressureRestart = null } = {}) {
  const deskHome = desktopHome ?? process.env.HOME ?? process.env.USERPROFILE ?? (os.homedir() || root); // WS886: Windows khong co HOME
  let cache = null; let cacheAt = 0; let betaCache = null; let betaCacheAt = 0; let betaRefreshing = false; let drill = null; let sampleBusy = false; let freeBusy = false;
  // WS849: thu muc mac dinh resolve lazy cung module cua no, khong nap
  // module nang luc tao server (boot). Dir tiem tu test dung thang.
  let histDirP = null; let resDirP = null; let persDirP = null;
  const getHistDir = async () => historyDir ?? (histDirP ??= (await loadFreeTask()).historyDirFor());
  const getResDir = async () => resilienceDir ?? (resDirP ??= (await loadResilience()).resilienceDirFor());
  const getPersDir = async () => personalityDir ?? (persDirP ??= (await loadPersonality()).personalityDirFor());
  // WS857 (P1 audit san pham): Chi xem/thu hoi truoc day chi luu so,
  // moi route sua van chay (sap xep di chuyen file, xoa lich su, bat
  // tu khoi dong, doi ten, giao viec...). Nay cong chan that: route
  // sua bi chan khi viewOnly; xem/KB/lich su/xem truoc sap xep/giong
  // doc van dung; tat/xoa an toan (tat tu khoi dong, xoa mau giong)
  // van cho phep. Chua chon gi (chua cap, chua chi xem) giu hanh vi cu.
  // WS966 P0: chua bam Dong y (granted !== true) cung bi chan ghi/gui
  // nhu chi xem; truoc day mac dinh granted:false/viewOnly:false van
  // sua/gui duoc. Loi doc quyen = chan (fail-closed).
  const isViewOnly = async () => {
    try { const { resilienceSummary } = await loadResilience();
      const perm = resilienceSummary(await getResDir()).permission;
      return perm.granted !== true || perm.viewOnly === true; }
    catch { return true; }
  };
  const sendViewOnly = (res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, status: 'blocked', reason: 'VIEW_ONLY',
      paidFallback: false, notice: VIEW_ONLY_NOTICE, message: VIEW_ONLY_NOTICE }));
  };
  // WS838: lam nong cache chan doan may o nen khi monitor that khoi dong
  // (pacman nguoi duoi gioi han CPU cham), de lan bam dau tien cua nguoi
  // dung da co so do san. Chi bat o duong chay that, test khong bat.
  // WS848: prewarm ngay khi khoi dong va nap thang vao cache cua server
  // (truoc day sau 1s va chi nap cache probe, request dau van phai cho).
  // Diagnose may lui 90s de khong tranh quota CPU voi probe dau tien.
  let statusRefreshing = false;
  let lifecycleSummary = null;
  let machineRefreshing = false;
  const refreshStatus = () => {
    if (statusRefreshing) return;
    statusRefreshing = true;
    collectStatus(root, { probeCacheFile })
      .then((st) => { cache = st; cacheAt = Date.now(); })
      .catch(() => {}).finally(() => { statusRefreshing = false; });
  };
  // WS1066b: khi bo giam sat bat tu khoi dong lai khi ranh, prewarm
  // status ngay sau restart nap lai module nang + probe may that
  // (do that: PSS 54,9MB truoc khi ai goi) lam mat ich cua restart.
  // Hoan prewarm toi yeu cau that dau tien (startBackgroundJobs);
  // khong bat idle-restart thi prewarm nhu cu.
  const deferPrewarm = prewarm
    && ((idleRestartMs ?? 0) > 0 || monitorIdleRestartMs() > 0);
  if (prewarm && !deferPrewarm) {
    // WS849: hoan prewarm sau listen (truoc day probe spawn truoc khi
    // listen, tranh quota CPU voi boot). Status truoc, diagnose may sau
    // (cache ben /api/machine tra ngay trong luc cho, WS849); diagnose
    // prewarm lam moi nen de lan bam sau co so tuoi.
    const t1 = setTimeout(() => { refreshStatus(); }, prewarmDelayMs);
    t1.unref?.();
  }
  // WS1023: viec nen nang (diagnose may, quet vong doi file, cap nhat
  // danh muc) chi bat khi co yeu cau that dau tien qua cong loopback,
  // khong nap module nang luc monitor chi nam cho (ranh). Mo CAI la
  // bat nhu cu (danh muc khi mo + moi 6 gio), chi mot lan.
  let backgroundStarted = false;
  // WS1055: don bo nho khi ranh (chi duong chay that prewarm, hoac
  // test tiem idleTrimMs). Kiem moi phut, ranh du han moi don mot lan
  // roi cho yeu cau moi tinh lai; timer unref khong giu tien trinh song.
  let lastRequestAt = Date.now(); let idleTrimmed = false;
  let activeRequests = 0; // WS1066: yeu cau dang xu ly chan tu khoi dong lai
  const trimMs = idleTrimMs ?? (prewarm ? monitorIdleTrimMs() : 0);
  if (trimMs > 0) {
    const ivTrim = setInterval(() => {
      // WS1058: don lap lai trong luc ranh (khong chi mot lan) de GC tra
      // dan trang nho ve he dieu hanh; cache da trong thi don rat re.
      if (Date.now() - lastRequestAt >= trimMs) {
        idleTrimmed = true; cache = null; betaCache = null; trimMonitorMemory(gcImpl); // WS1057
      }
    }, Math.min(15000, trimMs)); // WS1070: kiem 15s de don dung han 60s ranh
    ivTrim.unref?.();
  }
  // WS1066: tu khoi dong lai khi ranh lau, chi khi bo giam sat bat
  // bang CAI_MONITOR_IDLE_RESTART_MS (duong chay that prewarm) hoac
  // test tiem idleRestartMs. Thoat ma 75 de bo giam sat dung lai.
  const restartMs = idleRestartMs ?? (prewarm ? monitorIdleRestartMs() : 0);
  if (restartMs > 0) {
    const startedAt = Date.now();
    const minUptimeMs = idleRestartMinUptimeMs
      ?? monitorIdleRestartMinUptimeMs(process.env, restartMs);
    let restartFired = false;
    const ivRestart = setInterval(() => {
      if (restartFired) return;
      let storyJobsRunning = 0;
      for (const job of storyImportJobs.values()) {
        if (job && job.state === 'running') storyJobsRunning += 1;
      }
      if (!idleRestartDue({ now: Date.now(), startedAt, lastRequestAt,
        restartMs, minUptimeMs, activeRequests, storyJobsRunning,
        busy: sampleBusy || freeBusy })) return;
      restartFired = true;
      console.log('CAI Monitor ranh lau, tu khoi dong lai de nhe RAM (bo giam sat dung lai).');
      if (onIdleRestart) { onIdleRestart(MONITOR_IDLE_RESTART_EXIT_CODE); return; }
      process.exit(MONITOR_IDLE_RESTART_EXIT_CODE);
    }, Math.min(60000, Math.max(250, Math.floor(restartMs / 2))));
    ivRestart.unref?.();
  }
  // WS1080: canh ap luc heap (chi duong chay that prewarm, hoac test
  // tiem heapStatsImpl/heapCheckMs). Kiem 15s, don cache toi da 1
  // lan/phut de khong quay GC lien tuc; thoat em ma 75 chi khi co bo
  // giam sat (restartMs>0) hoac test tiem onHeapPressureRestart.
  if ((prewarm || heapStatsImpl || heapCheckMs) && monitorHeapGuardEnabled()) {
    const checkMs = Math.max(250, Math.floor(heapCheckMs ?? 15000));
    const cooldownMs = Math.max(0, Math.floor(heapTrimCooldownMs ?? 60000));
    const readHeap = heapStatsImpl ?? (() => {
      const h = getHeapStatistics();
      return { heapUsedBytes: h.used_heap_size, heapLimitBytes: h.heap_size_limit };
    });
    let lastHeapTrimAt = 0; let heapRestartFired = false;
    const ivHeap = setInterval(() => {
      if (heapRestartFired) return;
      let stats; try { stats = readHeap(); } catch { return; }
      let storyJobsRunning = 0;
      for (const job of storyImportJobs.values()) {
        if (job && job.state === 'running') storyJobsRunning += 1;
      }
      const now = Date.now();
      const action = monitorHeapPressureAction({ ...stats, activeRequests,
        busy: sampleBusy || freeBusy || storyJobsRunning > 0,
        trimmedRecently: lastHeapTrimAt > 0 && now - lastHeapTrimAt <= cooldownMs + checkMs });
      if (action === 'restart' && (restartMs > 0 || onHeapPressureRestart)) {
        heapRestartFired = true;
        console.log('CAI Monitor heap gan tran du da don cache, tu khoi dong lai em de tranh sap het bo nho (bo giam sat dung lai).');
        if (onHeapPressureRestart) { onHeapPressureRestart(MONITOR_IDLE_RESTART_EXIT_CODE); return; }
        process.exit(MONITOR_IDLE_RESTART_EXIT_CODE);
      }
      if (action !== 'none' && now - lastHeapTrimAt >= cooldownMs) {
        lastHeapTrimAt = now; cache = null; betaCache = null;
        trimMonitorMemory(gcImpl);
      }
    }, checkMs);
    ivHeap.unref?.();
  }
  const startBackgroundJobs = () => {
    if (!prewarm || backgroundStarted) return;
    backgroundStarted = true;
    if (deferPrewarm) refreshStatus(); // WS1066b: prewarm hoan toi day
    {
      // WS890: config API free khong dang ky shipped + theo doi danh
      // muc 6 gio o nen; ton trong quyen mang/cap nhat + chi xem,
      // loi giu ban tot cuoi, khong chan boot/status.
      const noregTick = async () => {
        try {
          if (await isViewOnly()) return;
          const m = await loadNoReg();
          const dir = path.join(deskHome, '.local', 'share', 'cai');
          m.ensureNoRegConfig(dir);
          (await loadResources()).registerScheduleRun('noreg-refresh');
          await m.refreshNoRegCatalog({ dir, permissionDir: await getResDir() });
        } catch { /* giu ban tot cuoi */ }
      };
      const t3 = setTimeout(noregTick, 8000); t3.unref?.();
      const iv = setInterval(noregTick, 6 * 60 * 60 * 1000); iv.unref?.();
      // WS960: danh muc dich vu cong khai cai-catalog (ky Ed25519,
      // khoa ghim trong client) tu cap nhat khi mo app + moi 6 gio;
      // ton quyen mang/cap nhat + chi xem, loi giu ban tot cuoi,
      // khong chan boot/status.
      const catalogTick = async () => {
        try {
          if (await isViewOnly()) return;
          const m = await loadServiceCatalog();
          await m.refreshServiceCatalog({
            dir: path.join(deskHome, '.local', 'share', 'cai'),
            permissionDir: await getResDir() });
          (await loadResources()).registerScheduleRun('catalog-refresh');
        } catch { /* giu ban tot cuoi */ }
      };
      const t5 = setTimeout(catalogTick, 10000); t5.unref?.();
      const iv3 = setInterval(catalogTick, 6 * 60 * 60 * 1000); iv3.unref?.();
      // WS899: quet vong doi file dinh ky CHI DOC (khong tu di chuyen/
      // cach ly/xoa khi chua xac nhan), tom tat 1 dong giu trong bo nho
      // cho GET /api/organize. Loi/quyen han che thi giu ban tot cuoi.
      const lifecycleTick = async () => {
        try {
          const m = await loadRealWork();
          const r = m.scanFileLifecycle(deskHome, { repoRoot: root });
          if (r.ok) lifecycleSummary = { at: r.scannedAt, summary: r.summary, metrics: r.metrics };
          (await loadResources()).registerScheduleRun('lifecycle-scan');
        } catch { /* giu ban tot cuoi */ }
      };
      const t4 = setTimeout(lifecycleTick, 30000); t4.unref?.();
      const iv2 = setInterval(lifecycleTick, 24 * 60 * 60 * 1000); iv2.unref?.();
      const t2 = setTimeout(() => {
        loadMachine().then((m) => m.diagnoseMachine({ home: deskHome })).catch(() => {});
      }, machinePrewarmDelayMs);
      t2.unref?.();
    }
  };
  // WS854: doc body mot cho cho moi route POST. Truoc day handler trong
  // req.on('end', async...) nem loi (vd runner ENOSPC khi dia day) thi
  // request treo vinh vien + unhandled rejection sap ca monitor, body
  // qua lon thi destroy socket khong thong bao. Nay: loi -> 500 binh dan
  // monitor van song, body qua lon -> 413 binh dan, busy flag van reset
  // nho finally trong tung handler.
  const readBody = (req, res, limit, onBody) => {
    // WS855: dem BYTE that (truoc dem ky tu sau khi noi chuoi: ky tu
    // nhieu byte vuot han ma khong bi 413, va cat giua ky tu hong chu).
    const chunks = []; let bytes = 0; let tooBig = false;
    req.on('data', (c) => {
      if (tooBig) return;
      bytes += c.length;
      if (bytes > limit) { tooBig = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('error', () => { /* client ngat giua chung: khong sap monitor */ });
    req.on('end', async () => {
      if (tooBig) {
        if (!res.writableEnded) {
          res.writeHead(413, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'BODY_TOO_LARGE',
            notice: String(req.url||'').includes('/story-import') ? 'Phần truyện gửi lên quá lớn nên CAI chưa nhận. Bạn bấm Thêm truyện lại giúp CAI, truyện sẽ được gửi theo từng phần nhỏ và phần đã gửi vẫn giữ nguyên.' : String(req.url||'').includes('/story-') ? 'Truyện này dài hơn giới hạn 12 MB cho một lần dán. Bạn thêm bằng file truyện ở mục Thêm truyện giúp CAI, sách vẫn vào thư viện như thường.' : 'Nội dung bạn gửi hơi dài nên CAI chưa nhận. Bạn rút gọn lại rồi gửi giúp CAI, máy của bạn không bị đụng gì cả.' }));
        }
        return;
      }
      try { await onBody(Buffer.concat(chunks).toString('utf8')); } catch {
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' });
        if (!res.writableEnded) res.end(JSON.stringify({ ok: false, reason: 'MONITOR_ROUTE_FAILED',
          notice: 'CAI chưa làm được việc này, máy vẫn nguyên. Bạn bấm Cần giúp đỡ giúp CAI.' }));
      }
    });
  };
  const handle = async (req, res) => {
    const addr = req.socket.remoteAddress ?? '';
    // WS855: loopback THAT (bo dai 100. cu: nghe chi 127.0.0.1 nen dai
    // CGNAT/Tailscale khong bao gio toi duoc, giu chi gay hieu nham).
    if (!/^(127\.|::1$|::ffff:127\.)/.test(addr)) { res.writeHead(403); res.end('loopback only'); return; }
    const gate = monitorRequestGate(req);
    if (!gate.ok) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, reason: gate.reason,
        notice: monitorGateNotice(req) }));
      return;
    }
    if (!isMonitorHealthProbe(req)) { lastRequestAt = Date.now(); idleTrimmed = false; } // WS1055+WS1078
    startBackgroundJobs(); // WS1023
    // WS855 header an toan mot cho (writeHead sau van giu cac header nay).
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('x-frame-options', 'DENY');
    if (String(req.url ?? '').startsWith('/api')) res.setHeader('cache-control', 'no-store');
    else res.setHeader('content-security-policy',
      "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; worker-src 'none'");
    // WS853: cong route API truoc handler. Chi pathname quyet dinh
    // route (query khong lam route that roi xuong trang), /api la 404,
    // method sai 405. Khong echo duong dan nguoi dung gui vao thong bao.
    let pathname = req.url;
    try { pathname = new URL(req.url, 'http://127.0.0.1').pathname; } catch { /* giu nguyen */ }
    // WS967d: //api/... bi URL parse thanh authority (pathname=/...),
    // kiem ca duong dan tho de alias khong roi xuong trang index.
    if (/^\/\/+api(\/|$|\?)/i.test(String(req.url ?? ''))) pathname = '//api';
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const methods = API_ROUTES[pathname];
      if (!methods) {
        sendApiError(res, 404, 'API_NOT_FOUND',
          'CAI không có mục này. Bạn mở lại trang Bắt đầu của CAI, hoặc bấm Cần giúp đỡ giúp CAI. Máy của bạn không bị đụng gì cả.');
        return;
      }
      const method = req.method === 'HEAD' ? 'GET' : req.method;
      if (!methods.includes(method)) {
        sendApiError(res, 405, 'METHOD_NOT_ALLOWED',
          'Mục này của CAI không nhận cách gọi đó. Bạn mở lại trang Bắt đầu của CAI, hoặc bấm Cần giúp đỡ giúp CAI.', methods);
        return;
      }
      // Chi history/kb/provider-attributes doc query; route khac bo
      // query de khop handler.
      if (pathname !== '/api/history' && pathname !== '/api/kb'
          && pathname !== '/api/provider-attributes') req.url = pathname;
    } else if (/^\/+api(\/|$)/i.test(pathname) || /^\/api[^a-z0-9_-]/i.test(pathname)) {
      // WS967d: alias kieu //api, /API, /api%2f truoc day roi xuong trang
      // index 200 (khong chay route nhung gay nham lan/dong gia thanh
      // cong); duong dan giong API ma khong dung route thi 404 ro rang.
      sendApiError(res, 404, 'API_NOT_FOUND',
        'CAI không có mục này. Bạn mở lại trang Bắt đầu của CAI, hoặc bấm Cần giúp đỡ giúp CAI. Máy của bạn không bị đụng gì cả.');
      return;
    } else if (pathname === '/bat-dau') {
      req.url = '/bat-dau';
    } else if (pathname !== '/') {
      // WS1060 (charter kiem that): duong la/traversal (/../package.json,
      // /%2e%2e/...) truoc day roi xuong trang index 200. Khong lo file
      // nhung dong gia thanh cong va gay nham lan; chi / va /bat-dau la
      // trang, con lai 404 binh dan, khong echo duong dan.
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html lang="vi"><meta charset="utf-8"><title>CAI</title><main><h1>CAI không có trang này</h1><p>Bạn mở lại <a href="/bat-dau">trang Bắt đầu của CAI</a> giúp CAI nhé. Máy của bạn không bị đụng gì cả.</p></main>');
      return;
    }
    if (req.method === 'POST' && ['/api/sample', '/api/free-task', '/api/research',
      '/api/history/delete', '/api/machine/drill', '/api/recovery-drill', '/api/drill'].includes(pathname)
      && await isViewOnly()) { sendViewOnly(res); return; }
    if (req.url === '/api/status') {
      // WS848 stale-while-revalidate: co cache thi tra ngay kem tuoi
      // (status_age_ms), lam moi o nen; chi lan dau chua co gi moi cho
      // probe (va probe do dung chung single-flight voi prewarm, hoac
      // tra cache ben qua restart kem tuoi + lam moi nen).
      // WS967d: GET status truoc day van prune trial (ghi opencode.json)
      // ke ca chua Dong y/chi xem. Chua cap quyen thi chi doc, khong ghi.
      const statusDeps = { probeCacheFile,
        ...(await isViewOnly() ? { trialPrune: () => ({ removed: [] }) } : {}) };
      if (!cache) { cache = await collectStatus(root, statusDeps); cacheAt = Date.now(); }
      else if (Date.now() - cacheAt > cacheMs) refreshStatus();
      const statusAgeMs = Math.max(0, Date.now() - cacheAt);
      res.writeHead(200, { 'content-type': 'application/json' });
      // WS848: tuoi probe cong don thoi gian nam trong cache server, khong
      // dong bang con so luc nap cache (trung thuc ve do cu cua so do).
      res.end(JSON.stringify({ ...cache, status_age_ms: statusAgeMs,
        probes_age_ms: cache.probes_cached ? cache.probes_age_ms + statusAgeMs : cache.probes_age_ms })); return;
    }
    if (req.url === '/api/resources') {
      // WS969: dashboard tai nguyen chi doc, mau thua 10 giay trong
      // module, khong key/secret/log tho. Xem duoc ca khi chi xem.
      const { collectResources } = await loadResources();
      let telemetryReport = null;
      const telWs = process.env.CAI_TELEMETRY_WORKSPACE;
      if (telWs) {
        try {
          const dispatch = await loadDispatch();
          const rep = dispatch.buildTelemetryReport({ workspacePath: telWs });
          if (rep?.ok) telemetryReport = rep;
        } catch { telemetryReport = null; }
      }
      const resources = await collectResources(root, {
        home: deskHome, historyDir: await getHistDir(), telemetryReport });
      // WS1049: tong hop log tai nguyen theo muc (chi so, khong noi dung rieng).
      try {
        const rl = await loadResourceLog();
        resources.resource_log = rl.summarizeResourceLog(
          rl.readResourceEntries(rl.resourceLogPath(deskHome)));
      } catch { resources.resource_log = null; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(resources)); return;
    }
    if (req.url === '/api/work') {
      // WS969b: viec dang lam/danh sach viec/lich, chi doc, khong noi
      // dung rieng/log tho. Xem duoc ca khi chua Dong y/chi xem.
      const resources = await loadResources();
      let boardTasks = null;
      const boardWs = process.env.CAI_BOARD_WORKSPACE || process.env.CAI_TELEMETRY_WORKSPACE;
      if (boardWs && !workDeps) {
        try {
          const view = await lazyModule('../../m0.5/project-control/local-task-board-view.mjs')();
          const board = view.readIsolatedBoard({ workspacePath: boardWs });
          if (board?.ok) boardTasks = board.view?.tasks ?? board.tasks ?? [];
        } catch { boardTasks = null; }
      }
      const work = await resources.collectWork(root, {
        home: deskHome, historyDir: await getHistDir(), boardTasks,
        loadTimers: async () => {
          const out = await runOut('systemctl', ['--user', 'list-timers', '--all', '--output=json']);
          const timers = resources.parseSystemdTimers(out ?? '[]');
          for (const t of timers) {
            if (!t.activates) continue;
            const show = await runOut('systemctl', ['--user', 'show', t.activates,
              '-p', 'Result', '-p', 'ActiveState']);
            const result = /Result=(\S+)/.exec(show ?? '')?.[1];
            const active = /ActiveState=(\S+)/.exec(show ?? '')?.[1];
            t.last_result = active === 'active' ? 'đang chạy'
              : result === 'success' ? 'lần trước xong tốt'
              : result ? 'lần trước: ' + result : null;
          }
          return timers;
        },
        ...(workDeps ?? {}),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(work)); return;
    }
    if (req.url === '/api/schedules/toggle') {
      // WS969b: bat/tat lich chi khi da Dong y + xac nhan + dung timer
      // cai-* cua nguoi dung; lich noi bo khong tat o day.
      if (await isViewOnly()) { sendViewOnly(res); return; }
      readBody(req, res, 4096, async (body) => {
        const input = parseJsonObject(body);
        const unit = String(input.unit ?? '');
        const action = input.action === 'disable' ? 'disable' : input.action === 'enable' ? 'enable' : null;
        const send = (obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
        if (!action || !/^cai-[a-z0-9@_.-]+\.timer$/.test(unit)) {
          send({ ok: false, reason: 'SCHEDULE_NOT_TOGGLEABLE',
            notice: 'Lịch này CAI không bật/tắt ở đây để an toàn. Máy của bạn không bị đụng gì cả.' });
          return;
        }
        if (input.confirmed !== true) {
          send({ ok: false, reason: 'CONFIRM_REQUIRED',
            notice: `Bạn xác nhận chắc chắn muốn ${action === 'enable' ? 'bật' : 'tắt'} lịch ${unit} giúp CAI.` });
          return;
        }
        const runner = scheduleToggleRunner
          ?? ((u, a) => runOut('systemctl', ['--user', a, '--now', u]).then((out) => out !== null));
        const ok = await runner(unit, action).catch(() => false);
        send(ok
          ? { ok: true, unit, action, notice: `Đã ${action === 'enable' ? 'bật' : 'tắt'} lịch ${unit}.` }
          : { ok: false, reason: 'SCHEDULE_TOGGLE_FAILED',
              notice: 'Chưa bật/tắt được lịch này, lịch cũ giữ nguyên. Bạn bấm Cần giúp đỡ giúp CAI.' });
      });
      return;
    }
    if (req.url === '/api/drill') {
      const { createDrill, drillAction } = await loadDrill();
      // WS961 P1: tien do viec mau truoc day chi o bo nho, monitor bi
      // kill -9/khoi dong lai la ve idle im lang. Nay luu ben canh so
      // viec do (chi khi co thu muc that/prewarm, test khong ghi home)
      // va bao ro khi nap lai tien do cu.
      const drillFile = (resilienceDir || prewarm)
        ? path.join(await getResDir(), 'viec-mau-tien-do.json') : null;
      if (!drill) {
        drill = createDrill();
        if (drillFile) {
          try {
            const saved = JSON.parse(fs.readFileSync(drillFile, 'utf8'));
            if (saved && typeof saved.status === 'string' && saved.status !== 'idle') {
              drill = { ...createDrill(), ...saved,
                notice: `CAI vừa khởi động lại. Tiến độ việc mẫu vẫn ở bước ${saved.step}/${saved.total} (${saved.status === 'done' ? 'đã xong' : 'đang dở'}), không bị đặt lại. ${saved.notice ?? ''}`.trim() };
            }
          } catch { /* chua co tien do cu */ }
        }
      }
      const saveDrill = () => {
        if (!drillFile) return;
        try {
          fs.mkdirSync(path.dirname(drillFile), { recursive: true, mode: 0o700 });
          const tmp = `${drillFile}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify(drill), { mode: 0o600 });
          fs.renameSync(tmp, drillFile);
        } catch { /* luu tien do la phu, khong chan viec mau */ }
      };
      if (req.method !== 'POST') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(drill)); return; }
      readBody(req, res, 4096, async (body) => {
        // WS967d: kiem lai quyen SAU khi doc body (thu hoi giua luc gui
        // body truoc day van chay, cong o dau request da qua).
        if (await isViewOnly()) { sendViewOnly(res); return; }
        let action = {};
        action = parseJsonObject(body);
        drill = drillAction(drill, action);
        saveDrill();
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(drill));
      });
      return;
    }
    if (req.url === '/api/sample') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'method-not-allowed' })); return; }
      if (sampleBusy) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'busy', notice: 'CAI đang làm việc mẫu, bạn chờ ít giây. Chế độ nhẹ chỉ làm một việc một lúc.' })); return; }
      sampleBusy = true;
      try {
        const { runSampleTask } = await loadSample();
        const r = await runSampleTask(sampleRunner ? { runner: sampleRunner } : {});
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      } finally { sampleBusy = false; }
      return;
    }
    if (req.url === '/api/launcher') {
      const { accessibilityProfile, launcherPlan } = await loadLauncher();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ launcher: launcherPlan(process.platform), accessibility: accessibilityProfile() }));
      return;
    }
    if (req.url === '/api/extension') {
      const { browserExtensionPlan } = await loadLauncher();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(browserExtensionPlan())); return;
    }
    if (req.url === '/api/desktop-summon') {
      const { desktopSummonPlan } = await loadDesktop();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(desktopSummonPlan({ homeDir: deskHome }))); return;
    }
    if (req.url === '/api/desktop-summon/autostart') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'method-not-allowed' })); return; }
      // WS855: Origin/Host/Sec-Fetch da kiem o cong chung monitorRequestGate.
      const { setLinuxAutostart, linuxAutostartEntry } = await loadDesktop();
      readBody(req, res, 4096, async (body) => {
        let action = {};
        action = parseJsonObject(body);
        if (action.enabled === true && await isViewOnly()) { sendViewOnly(res); return; }
        if (action.confirmed !== true || typeof action.enabled !== 'boolean') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, notice: 'Chưa đổi gì cả: CAI cần bạn bấm xác nhận rõ ràng.' })); return;
        }
        const entry = linuxAutostartEntry({ nodePath: process.execPath, monitorPath: path.join(path.dirname(fileURLToPath(import.meta.url)), 'cai-monitor-boot.mjs'), rootPath: path.resolve(root) });
        const r = setLinuxAutostart({ homeDir: deskHome, enabled: action.enabled, entry });
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/key-entry') {
      // WS861/WS865: form nhap mot/nhieu key du phong tren trang Bat dau (loopback, cong
      // Origin/Host chung da kiem). GET chi tra yeu cau dang cho (khong
      // key); POST luu key thang vao env 600 hoac huy. Chi xem thi chan
      // luu, van cho huy.
      const { readKeyRequest, submitKey, submitKeys, cancelKeyEntry } = await loadKeyEntry();
      const keyDir = path.join(path.resolve(root), '.cai-agy-bridge');
      if (req.method !== 'POST') {
        const pending = readKeyRequest({ dir: keyDir });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, pending: pending
          ? { id: pending.id, provider: pending.provider, label: pending.label, providers: pending.providers.map((x) => ({ provider: x.provider, label: x.label })), expiresAt: pending.expiresAt }
          : null }));
        return;
      }
      readBody(req, res, 131072, async (body) => {
        const action = parseJsonObject(body);
        let r;
        if (action.cancel === true) r = cancelKeyEntry({ dir: keyDir, id: action.id });
        else if (await isViewOnly()) { sendViewOnly(res); return; }
        else if (action.keys && typeof action.keys === 'object') r = submitKeys({ dir: keyDir, id: action.id, keys: action.keys });
        else r = submitKey({ dir: keyDir, id: action.id, key: action.key });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/noreg-providers') {
      const { noRegStatus } = await loadNoReg();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(noRegStatus(path.join(deskHome, '.local', 'share', 'cai')))); return;
    }
    if (req.url === '/api/translate') {
      // WS1024: dich doan ngan khong key (MyMemory truoc, het han
      // muc tu doi Apertium/OVH an danh), khong gui email/key nguoi
      // dung, khong paid fallback. Chi xem thi chan.
      readBody(req, res, 4096, async (body) => {
        if (await isViewOnly()) { sendViewOnly(res); return; }
        const input = parseJsonObject(body);
        const { translateShortText } = await loadNoReg();
        const r = await translateShortText({
          text: typeof input.text === 'string' ? input.text : '',
          from: typeof input.from === 'string' ? input.from : 'en',
          to: typeof input.to === 'string' ? input.to : 'vi',
          dataClass: 'filtered' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/user-paid') {
      // WS963: API tra phi cua chinh nguoi dung, chi trong Nang cao,
      // tat mac dinh. GET chi trang thai (khong key); POST save luu
      // key (neu co) vao env 600 + cau hinh/tran, delete-key xoa
      // key va tat. Chi xem thi chan ghi.
      const m = await loadUserPaid();
      const dataDir = path.join(deskHome, '.local', 'share', 'cai');
      const keyDir = path.join(path.resolve(root), '.cai-agy-bridge');
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(m.userPaidStatus({ dataDir, keyDir }))); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 16384, async (body) => {
        const input = parseJsonObject(body);
        let r;
        if (await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE };
        } else if (input.action === 'delete-key') {
          r = m.deleteUserPaidKey({ dataDir, keyDir });
        } else if (input.action === 'save') {
          if (typeof input.key === 'string' && input.key.trim()) {
            const kr = m.setUserPaidKey({ keyDir, key: input.key });
            if (!kr.ok) { r = kr; }
          }
          if (!r) r = m.saveUserPaidConfig({ dataDir, keyDir,
            baseUrl: input.baseUrl, model: input.model,
            monthlyCapUsd: input.monthlyCapUsd,
            priceInPer1M: input.priceInPer1M,
            priceOutPer1M: input.priceOutPer1M,
            priority: input.priority, enabled: input.enabled === true,
            acknowledged: input.acknowledged === true });
        } else {
          r = { ok: false, reason: 'ACTION_UNKNOWN',
            notice: 'CAI chưa rõ bạn muốn lưu hay xóa key API trả phí.' };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/rsi') {
      // WS968: tu hoc kinh nghiem co cong. GET trang thai/bai hoc/
      // nhat ky; POST mode/decide/clear qua cong dong y (chua Dong
      // y/Chỉ xem chan ghi nhu WS966).
      const m = await loadRsi();
      const dataDir = path.join(deskHome, '.local', 'share', 'cai');
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(m.rsiStatus({ dataDir }))); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 16384, async (body) => {
        const input = parseJsonObject(body);
        let r;
        if (await isViewOnly()) r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE };
        else if (input.action === 'mode') r = m.setRsiSettings({ dataDir, mode: input.mode });
        else if (input.action === 'decide') r = m.decideRsiLesson({ dataDir, id: input.id, decision: input.decision });
        else if (input.action === 'clear') r = m.clearRsiLessons({ dataDir });
        else r = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn đổi chế độ, quyết bài học hay xóa bài học.' };
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/service-catalog') {
      // WS960: danh muc dich vu mien phi tu cap nhat (chu pho thong
      // o muc Nang cao). GET xem trang thai; POST action=refresh
      // kiem tra ngay, action=toggle bat/tat 1 dich vu (nguoi dung
      // tat thi thang danh muc, cap nhat khong bat lai).
      const m = await loadServiceCatalog();
      const dataDir = path.join(deskHome, '.local', 'share', 'cai');
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(m.serviceCatalogStatus(dataDir))); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 16384, async (body) => {
        const input = parseJsonObject(body);
        let r;
        if (await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE };
        } else if (input.action === 'refresh') {
          r = await m.refreshServiceCatalog({ dir: dataDir,
            permissionDir: await getResDir(), force: true });
        } else if (input.action === 'toggle') {
          const t = m.setServiceUserDisabled(dataDir,
            String(input.id ?? ''), input.disabled === true);
          r = t.ok ? { ok: true, status: m.serviceCatalogStatus(dataDir) } : t;
        } else {
          r = { ok: false, reason: 'ACTION_UNKNOWN',
            notice: 'CAI chưa rõ bạn muốn kiểm tra danh mục hay bật/tắt dịch vụ.' };
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/provider-attributes'
        || req.url.startsWith('/api/provider-attributes?')) {
      // WS895: xep hang provider tu so lieu hoc tren may (loopback
      // gate chung da kiem Host/Origin); chi tong hop + giai thich
      // loi thuong, khong prompt/key/noi dung.
      const { providerAttributeStatus } = await loadProviderAttributes();
      const q = new URL(req.url, 'http://127.0.0.1').searchParams;
      const kind = q.get('kind') || undefined;
      const dataClass = q.get('data_class') || 'public';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(providerAttributeStatus(
        path.join(deskHome, '.local', 'share', 'cai'),
        { kind, dataClass }))); return;
    }
    if (req.url === '/api/voice-check') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(evaluateVoiceCorpus())); return;
    }
    if (req.url === '/api/recovery-drill') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'method-not-allowed' })); return; }
      const { runIsolatedRecoveryDrill } = await loadTrust();
      const r = await runIsolatedRecoveryDrill();
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return;
    }
    if (req.url === '/api/beta-audit') {
      const { betaGateAudit } = await loadBetaAudit();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(betaGateAudit())); return;
    }
    if (req.url === '/api/linux-beta') {
      // WS847: probe dat (10 lenh sh + df + systemctl, do that 1,04-1,36s
      // moi lan, khong cache). Cache 120s kieu WS838: tra ngay ban cu ghi
      // tuoi + lam moi o nen; lan dau chua co thi do that. Test tiem
      // linuxBetaRunner thi tat dinh, khong spawn probe that.
      const runBeta = linuxBetaRunner ?? (async () => {
        const { linuxBetaGateAudit, linuxMachineDiagnosis, linuxVoiceProbe } = await loadLinuxBeta();
        const [voice, diagnosis] = await Promise.all([linuxVoiceProbe(), linuxMachineDiagnosis()]);
        return { gate: linuxBetaGateAudit(), voice, diagnosis };
      });
      const nowMs = Date.now();
      if (!betaCache) { betaCache = await runBeta(); betaCacheAt = Date.now(); }
      else if (nowMs - betaCacheAt >= linuxBetaCacheMs && !betaRefreshing) {
        betaRefreshing = true;
        runBeta().then((v) => { betaCache = v; betaCacheAt = Date.now(); })
          .catch(() => {}).finally(() => { betaRefreshing = false; });
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...betaCache, cached: betaCacheAt < nowMs,
        age_ms: Math.max(0, Date.now() - betaCacheAt) })); return;
    }
    if (req.url === '/api/free-task') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'method-not-allowed' })); return; }
      if (freeBusy) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ status: 'busy', notice: 'CAI đang làm một việc, bạn chờ ít giây. Chế độ nhẹ chỉ làm một việc một lúc.' })); return; }
      readBody(req, res, 16384, async (body) => {
        if (await isViewOnly()) { sendViewOnly(res); return; } // WS967d revoke giua body
        let input = {};
        input = parseJsonObject(body);
        freeBusy = true;
        try {
          const { runFreeTask } = await loadFreeTask();
          // WS900 vong khep kin: chen goi bai hoc lien quan (toi da 3)
          // truoc prompt; kho trong/loi thi giao viec nhu cu.
          let prompt = String(input.prompt ?? '');
          try {
            const lessons = await loadLessons();
            const packet = lessons.lessonsForTask({
              dataDir: path.join(deskHome, '.local', 'share', 'cai'), prompt });
            if (packet.packet) prompt = packet.packet + '\n\nViệc cần làm: ' + prompt;
          } catch { /* kho bai hoc khong chan giao viec */ }
          const r = await runFreeTask({ prompt, historyDir: await getHistDir(), repoRoot: root,
            ...(freeTaskRunner ? { runner: freeTaskRunner } : {}) });
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
        } finally { freeBusy = false; }
      });
      return;
    }
    if (req.url === '/api/history/delete') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      const { deleteHistory } = await loadFreeTask();
      const histDir = await getHistDir();
      readBody(req, res, 4096, async (body) => {
        if (await isViewOnly()) { sendViewOnly(res); return; } // WS967d revoke giua body
        let input = {};
        input = parseJsonObject(body);
        const r = deleteHistory(histDir, { id: String(input.id ?? ''), confirmed: input.confirmed === true, repoRoot: root });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: r.ok, reason: r.reason ?? null, deleted: r.deleted ?? 0, notice: r.notice ?? '' }));
      });
      return;
    }
    if (req.url === '/api/history' || req.url.startsWith('/api/history?')) {
      const { readHistory, searchHistory, getHistoryEntry } = await loadFreeTask();
      const params = new URL(req.url, 'http://127.0.0.1').searchParams;
      const { ok, entries, notice } = readHistory(await getHistDir());
      const id = params.get('id');
      res.writeHead(200, { 'content-type': 'application/json' });
      if (id) { res.end(JSON.stringify({ ok, entry: getHistoryEntry(entries, id) })); return; }
      const found = searchHistory(entries, params.get('q') ?? '');
      res.end(JSON.stringify({ ok, notice: notice ?? null, entries: found.map((e) => ({
        id: e.id, createdAt: e.createdAt, status: e.status, prompt: e.prompt,
        durationMs: e.durationMs ?? null, sha256: e.evidence?.sha256 ?? null })) }));
      return;
    }
    if (req.url === '/api/machine') {
      // WS849: co cache ben thi tra ngay kem tuoi that (<500ms sau
      // restart, khong cho nap module/probe duoi quota) + lam moi nen
      // khi so do da cu hon 60s. Chua co cache (cai lan dau) thi do
      // that nhu cu va ghi cache ben cho lan sau.
      const persisted = readPersistedMachineDiagnosis(deskHome);
      if (persisted) {
        const ageMs = Math.max(0, Date.now() - persisted.at);
        const refreshing = ageMs >= 60000;
        if (refreshing && !machineRefreshing) {
          machineRefreshing = true;
          const timer = setTimeout(() => {
            loadMachine().then((m) => m.diagnoseMachine({ home: deskHome, refreshDelayMs: 0 }))
              .catch(() => {}).finally(() => { machineRefreshing = false; });
          }, 1000);
          timer.unref?.();
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...persisted.result, cached: true, cacheAgeMs: ageMs, ms: 0,
          notice: persisted.result.notice + ' Số đo cách đây ' + Math.round(ageMs / 1000) + ' giây'
            + (refreshing ? ', CAI đang làm mới nền — bấm lại sau ít giây để xem số mới nhất.' : '.') }));
        return;
      }
      const { diagnoseMachine } = await loadMachine();
      const r = await diagnoseMachine({ home: deskHome });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(r)); return;
    }
    if (req.url === '/api/machine/drill') {
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      // WS855: Origin/Host/Sec-Fetch da kiem o cong chung monitorRequestGate.
      const { machineOperatorSummary, seedSandboxHome, runSandboxTuning, undoSandboxTuning, runSupervisedSandboxJob } = await loadMachine();
      readBody(req, res, 4096, async (body) => {
        if (await isViewOnly()) { sendViewOnly(res); return; } // WS967d revoke giua body
        let input = {};
        input = parseJsonObject(body);
        if (input.confirmed !== true) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, notice: 'Chưa làm gì cả: CAI cần bạn bấm xác nhận rõ ràng.' })); return;
        }
        const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-machine-drill-'));
        try {
          await seedSandboxHome({ sandboxDir: sandbox });
          const tuning = await runSandboxTuning({ sandboxDir: sandbox, confirmed: true });
          const undo = await undoSandboxTuning({ sandboxDir: sandbox });
          const job = await runSupervisedSandboxJob({ sandboxDir: sandbox, scenario: 'crash' });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: tuning.ok && undo.ok && job.doneAll,
            summary: machineOperatorSummary(),
            notice: 'Diễn tập xong trong thư mục giả: ' + tuning.notice + ' ' + undo.notice + ' ' + job.notice,
            detail: 'Rác giả ' + tuning.before.junkFiles + ' file (' + tuning.before.junkBytes + ' byte) -> ' + tuning.after.junkFiles + ' file; tự khởi động giả ' + tuning.before.autostartEnabled + ' -> ' + tuning.after.autostartEnabled + '; hoàn tác khớp dấu vân tay: ' + (undo.checksumVerified ? 'có' : 'chưa') + '; việc giả bị crash đã làm tiếp không trùng: ' + (job.noDuplicate ? 'có' : 'chưa') + '. Máy thật không bị đụng.' }));
        } finally { fs.rmSync(sandbox, { recursive: true, force: true }); }
      });
      return;
    }
    if (req.url === '/api/resilience') {
      const { resilienceSummary, grantSimple, revokeAll } = await loadResilience();
      const resDir = await getResDir();
      if (req.method !== 'POST') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(resilienceSummary(resDir))); return;
      }
      // WS856 (P1 bam trinh duyet that): nut Dong y/Chi xem truoc day
      // khong ghi quyen (reload mat, resilience luon chua cap). Nay noi
      // thang grantSimple/revokeAll san co, luu ben + thu hoi ngay.
      readBody(req, res, 4096, async (body) => {
        let input = {};
        input = parseJsonObject(body);
        let r;
        if (input.action === 'grant') r = grantSimple(resDir, { repoRoot: root });
        else if (input.action === 'view-only') { r = revokeAll(resDir, { repoRoot: root }); if (r.ok) r = { ...r, notice: 'Đang ở chế độ chỉ xem, không sửa. Bạn bấm Đồng ý khi muốn CAI làm việc giúp; việc và dữ liệu giữ nguyên.' }; }
        else if (input.action === 'revoke') r = revokeAll(resDir, { repoRoot: root });
        else r = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn cấp quyền, chỉ xem hay thu hồi quyền.' };
        const perm = r.permissions ?? resilienceSummary(resDir).permission;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: r.ok === true, reason: r.reason ?? null, notice: r.notice ?? null,
          permission: { mode: perm.mode, granted: perm.granted === true, viewOnly: perm.viewOnly === true } }));
      });
      return;
    }
    if (req.url === '/api/lessons' || req.url.startsWith('/api/lessons?')) {
      const lessons = await loadLessons();
      const dataDir = path.join(deskHome, '.local', 'share', 'cai');
      if (req.method === 'GET') {
        const params = new URL(req.url, 'http://127.0.0.1').searchParams;
        const q = params.get('q') ?? '';
        const r = q ? lessons.searchLessons({ dataDir, query: q, record: !(await isViewOnly()) })
          : lessons.listLessons({ dataDir, status: params.get('status') ?? '' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(r)); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 16384, async (body) => {
        const input = parseJsonObject(body);
        let r;
        if (['capture', 'promote', 'status'].includes(input.action) && await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE };
        } else if (input.action === 'capture') {
          r = lessons.captureIdea({ dataDir, text: String(input.text ?? ''), workPackage: String(input.workPackage ?? ''), context: String(input.context ?? ''), tags: input.tags ?? [] });
        } else if (input.action === 'promote') {
          r = lessons.promoteIdea({ dataDir, ideaId: String(input.ideaId ?? ''), title: String(input.title ?? ''), context: String(input.context ?? ''), decision: String(input.decision ?? ''), evidence: String(input.evidence ?? ''), applyWhen: String(input.applyWhen ?? ''), tags: input.tags ?? [], confidence: Number(input.confidence ?? 0.5) });
        } else if (input.action === 'status') {
          r = lessons.updateLessonStatus({ dataDir, id: String(input.id ?? ''), status: String(input.status ?? '') });
        } else if (input.action === 'search') {
          r = lessons.searchLessons({ dataDir, query: String(input.query ?? ''), tags: input.tags ?? [], record: !(await isViewOnly()) });
        } else if (input.action === 'for-task') {
          r = lessons.lessonsForTask({ dataDir, prompt: String(input.prompt ?? ''), objective: String(input.objective ?? ''), record: !(await isViewOnly()) });
        } else {
          r = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn ghi ý tưởng, chắt bài học hay tra cứu.' };
        }
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/organize' || req.url === '/api/research') {
      const { organizePlan, executeOrganize, undoOrganize, homeConsolidationPlan, executeHomeConsolidation, undoHomeConsolidation, homeConsolidationIndex, scanFileLifecycle, runFileLifecycle, restoreQuarantined, executeQuarantinePurge, registerCreatedPath, backfillRegistry, repoLifecycleScan, buildRepoCleanupPlan, executeRepoCleanup, restoreRepoQuarantined, researchWeb, realWorkSummary } = await loadRealWork();
      if (req.method === 'GET' && req.url === '/api/organize') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...realWorkSummary(), lifecycle: lifecycleSummary })); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 16384, async (body) => {
        let input = {};
        input = parseJsonObject(body);
        let r;
        if (req.url === '/api/research' && await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE }; // WS967d revoke giua body
        } else if (req.url === '/api/research') {
          // WS870: caller that WS866 - khong URL thi routeFreeProvider
          // (ledger ben vung + xac nhan thanh toan, DENY truoc mang).
          // Key chi doc tu file env local, khong log/tra ve. Xac nhan
          // chi ghi khi nguoi dung tick o xac nhan tren trang nay.
          // WS896: mac dinh tu chon tavily->exa theo xep hang hoc
          // mem (loc cung truoc, it mau giu thu tu mac dinh, het
          // quota thi chuyen nguon free ke); chi dinh ro provider
          // thi giu nguyen lua chon do. O tick xac nhan chi ghi
          // cho tavily nhu truoc, exa chi vao khi da co xac nhan
          // rieng con han + key local.
          const explicit = ['exa', 'tavily'].includes(input.provider)
            ? input.provider : null;
          const dataDir = path.join(deskHome, '.local', 'share', 'cai');
          const keyOf = (provider) => {
            let apiKey = process.env[provider === 'exa' ? 'EXA_API_KEY' : 'TAVILY_API_KEY'];
            if (!apiKey) {
              try {
                const envText = fs.readFileSync(path.join(path.resolve(root),
                  '.cai-agy-bridge', provider + '.env'), 'utf8');
                const m = envText.match(new RegExp('^' + (provider === 'exa' ? 'EXA' : 'TAVILY')
                  + '_API_KEY=(.+)$', 'm'));
                apiKey = m ? m[1].trim().replace(/^"|"$/g, '') : undefined;
              } catch { apiKey = undefined; }
            }
            return apiKey;
          };
          const providerSearch = async (q) => {
            const fp = await loadFreeProviders();
            if (input.paymentConfirmed === true) {
              fp.recordPaymentConfirmation({ dir: dataDir, provider: explicit ?? 'tavily', confirmed: true });
            }
            const permissionDir = await getResDir();
            if (explicit) {
              return fp.routeFreeProvider({ provider: explicit, query: q, dataDir, apiKey: keyOf(explicit), permissionDir });
            }
            return fp.routeFreeProviderAuto({ providers: ['tavily', 'exa'], query: q, dataDir, apiKeys: { tavily: keyOf('tavily'), exa: keyOf('exa') }, permissionDir });
          };
          r = await researchWeb({ question: String(input.question ?? ''),
            urls: Array.isArray(input.urls) ? input.urls.map(String) : [] },
            { providerSearch });
        } else if (input.action === 'research' && await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE };
        } else if (input.action === 'list-dirs') {
          const home = path.resolve(deskHome);
          let dir = path.resolve(String(input.dir || home));
          if (dir !== home && !dir.startsWith(home + path.sep)) dir = home;
          try {
            const dirs = fs.readdirSync(dir, { withFileTypes: true })
              .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
              .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
              .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200);
            const common = ['Downloads', 'Documents', 'Desktop', 'Pictures', 'Music', 'Videos']
              .map((n) => ({ name: n, path: path.join(home, n) }))
              .filter((d) => { try { return fs.statSync(d.path).isDirectory(); } catch { return false; } });
            r = { ok: true, dir, home, parent: dir === home ? null : path.dirname(dir), dirs, common,
              notice: 'Bạn bấm một thư mục để mở, rồi bấm Chọn thư mục này.' };
          } catch { r = { ok: false, dir, dirs: [], common: [], notice: 'Chưa mở được thư mục này. Bạn chọn thư mục khác giúp CAI.' }; }
        } else if (input.action === 'preview') {
          r = organizePlan(String(input.dir ?? ''), { repoRoot: root });
        } else if (input.action === 'preview-home') {
          r = homeConsolidationPlan(String(input.dir ?? deskHome), { repoRoot: root });
        } else if (input.action === 'index-home') {
          r = homeConsolidationIndex(String(input.dir ?? deskHome), { repoRoot: root });
        } else if (input.action === 'scan-repo') {
          r = repoLifecycleScan(root);
        } else if (input.action === 'cleanup-plan-repo') {
          r = buildRepoCleanupPlan(root);
        } else if (input.action === 'scan-lifecycle') {
          r = scanFileLifecycle(String(input.dir ?? deskHome), { repoRoot: root });
        } else if ((input.action === 'execute' || input.action === 'undo' || input.action === 'execute-home' || input.action === 'undo-home' || input.action === 'run-lifecycle' || input.action === 'purge-quarantine' || input.action === 'restore-quarantine' || input.action === 'register-path' || input.action === 'backfill-registry' || input.action === 'execute-repo-cleanup' || input.action === 'restore-repo-quarantine') && await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE, moves: [], blocked: [], skipped: [] };
        } else if (input.action === 'execute') {
          r = executeOrganize(String(input.dir ?? ''), { confirmed: input.confirmed === true, repoRoot: root });
        } else if (input.action === 'undo') {
          r = undoOrganize(String(input.dir ?? ''), String(input.id ?? ''), { repoRoot: root });
        } else if (input.action === 'execute-home') {
          r = executeHomeConsolidation(String(input.dir ?? deskHome), { confirmed: input.confirmed === true, repoRoot: root });
        } else if (input.action === 'undo-home') {
          r = undoHomeConsolidation(String(input.dir ?? deskHome), String(input.id ?? ''), { repoRoot: root });
        } else if (input.action === 'run-lifecycle') {
          r = runFileLifecycle(String(input.dir ?? deskHome), { confirmed: input.confirmed === true, repoRoot: root });
        } else if (input.action === 'purge-quarantine') {
          r = executeQuarantinePurge(String(input.dir ?? deskHome), { approvedIds: Array.isArray(input.approvedIds) ? input.approvedIds.map(String) : [], repoRoot: root });
        } else if (input.action === 'restore-quarantine') {
          r = restoreQuarantined(String(input.dir ?? deskHome), Array.isArray(input.ids) ? input.ids.map(String) : [String(input.id ?? '')], { repoRoot: root });
        } else if (input.action === 'register-path') {
          r = registerCreatedPath({ path: String(input.path ?? ''), kind: String(input.kind ?? ''), purpose: String(input.purpose ?? ''), workPackage: String(input.workPackage ?? ''), value: String(input.value ?? ''), homeDir: String(input.dir ?? deskHome), repoRoot: root });
        } else if (input.action === 'backfill-registry') {
          r = backfillRegistry(String(input.dir ?? deskHome), { repoRoot: root });
        } else if (input.action === 'execute-repo-cleanup') {
          r = executeRepoCleanup(root, { approvedIds: Array.isArray(input.approvedIds) ? input.approvedIds.map(String) : [], confirmed: input.confirmed === true, allowRegenerableDelete: input.allowRegenerableDelete === true });
        } else if (input.action === 'restore-repo-quarantine') {
          r = restoreRepoQuarantined(root, Array.isArray(input.ids) ? input.ids.map(String) : [String(input.id ?? String())]);
        } else {
          r = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn xem trước, sắp xếp hay hoàn tác.' };
        }
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/bug-report') {
      readBody(req, res, 32768, async (body) => {
        const input = parseJsonObject(body);
        if (!['save', 'submit'].includes(input.action)) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn lưu hay gửi báo lỗi.' })); return;
        }
        if (input.previewed !== true || input.agreed !== true) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'CONSENT_REQUIRED', notice: 'Bạn xem trước rồi tick đồng ý giúp CAI nhé. Chưa có gì được lưu hay gửi.' })); return;
        }
        if (await isViewOnly()) { sendViewOnly(res); return; }
        const m = await loadBugReport();
        let appVersion = '';
        try { appVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || ''; } catch { /* giu trong */ }
        const report = m.sanitizeBugReport(input, { appVersion });
        report.delivery = input.action === 'submit' ? 'local-outbox' : 'local-saved';
        const saved = m.saveBugReport(deskHome, report);
        let sentrySent = false;
        if (input.action === 'submit') {
          try {
            const sm = await loadSentry();
            const cfg = sm.loadSentryConfig(deskHome);
            sentrySent = (await sm.reportBugReportToSentry(report, { ...cfg, release: 'cai-beta' })).sent;
          } catch { /* Sentry hong khong chan bao loi local */ }
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, id: saved.id, report: { id: saved.id, ...report },
          notice: input.action === 'submit'
            ? (sentrySent ? 'Đã gửi báo lỗi đã lọc tới Sentry và lưu một bản trên máy này. Cảm ơn bạn!'
              : 'Đã gửi báo lỗi vào hộp chờ trên máy này để bản test thu thập. Chưa bật tự báo lỗi Sentry nên chưa có gì gửi ra ngoài; muốn gửi ngay, bạn bấm Xuất file.')
            : 'Đã lưu báo lỗi trên máy này. Chưa có gì được gửi đi đâu.' }));
      });
      return;
    }
    if (req.url === '/api/ocr') {
      const om = await loadOcr();
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(om.ocrStatus(deskHome))); return;
      }
      readBody(req, res, 14 * 1024 * 1024, async (body) => {
        const input = parseJsonObject(body);
        if (await isViewOnly()) { sendViewOnly(res); return; }
        if (input.action === 'read') {
          try {
            const buf = Buffer.from(String(input.dataBase64 || ''), 'base64');
            const out = await om.ocrFileSmart(String(input.name || 'tai-lieu.pdf'), buf,
              { home: deskHome, allowOnlinePublic: input.publicDocument === true });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ...out, text: String(out.text || '').slice(0, 200000) }));
          } catch {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, notice: 'Chưa đọc được file này. Thử ảnh rõ hơn hoặc PDF ít trang hơn giúp CAI.' }));
          }
          return;
        }
        if (input.action !== 'install') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn cài OCR hay xem trạng thái.' })); return;
        }
        try {
          const out = await om.installOcr(deskHome);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...out, notice: out.ready ? 'Đã cài xong OCR. Từ nay CAI đọc được ảnh và PDF scan ngay trên máy này.' : out.notice }));
        } catch {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'INSTALL_FAILED', notice: 'Chưa cài được OCR, thường do mạng. Kiểm tra mạng rồi bấm cài lại giúp CAI.' }));
        }
      });
      return;
    }
    if (req.url === '/api/ip-locale') {
      const lm = await loadIpLocale();
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(lm.ipLocaleStatus(deskHome))); return;
      }
      readBody(req, res, 4096, async (body) => {
        const input = parseJsonObject(body);
        if (await isViewOnly()) { sendViewOnly(res); return; }
        try {
          let out;
          if (input.action === 'save') {
            lm.saveIpLocaleSettings(deskHome, { enabled: input.enabled, manualFields: input.manualFields });
            out = { ...lm.ipLocaleStatus(deskHome), notice: input.manualFields ? 'Đã lưu lựa chọn sửa tay trên máy này. CAI không tự ghi đè.' : lm.ipLocaleStatus(deskHome).notice };
          } else if (input.action === 'reset') {
            lm.saveIpLocaleSettings(deskHome, { resetManual: true });
            out = { ...lm.ipLocaleStatus(deskHome), notice: 'Đã bỏ sửa tay. Bấm Đo lại theo mạng để lấy mặc định mới.' };
          } else if (input.action === 'refresh') {
            out = await lm.refreshIpLocale(deskHome, { force: input.force === true });
            if (!out.ok && out.reason === 'manual') out = { ...out, notice: 'Đang dùng lựa chọn sửa tay nên CAI không ghi đè. Bấm Bỏ sửa tay trước nếu muốn đo lại theo mạng.' };
            if (!out.ok && out.reason === 'disabled') out = { ...out, notice: 'Đang tắt đoán theo mạng nên CAI không gọi ip-api.com. Bật ô trên rồi thử lại.' };
            if (!out.ok && out.reason === 'fetch-failed') out = { ...out, notice: 'Chưa đo được theo mạng, CAI giữ nguyên mặc định cũ. Kiểm tra mạng rồi thử lại giúp CAI.' };
          } else {
            out = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn lưu, đo lại hay bỏ sửa tay.' };
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(out));
        } catch {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'BAD_LOCALE', notice: 'Quốc gia, múi giờ hoặc ngôn ngữ chưa đúng dạng. Bạn kiểm tra lại nhé, chưa có gì được lưu.' }));
        }
      });
      return;
    }
    if (req.url === '/api/auto-login') {
      // WS1061: tu dang nhap khi vang mat — chi xem danh sach ky vi + so
      // dang nhap va cho phep/go trang ky vi. Khong bao gio tra mat khau,
      // khoa vi hay ma xac minh qua API nay.
      const am = await loadAutoLogin();
      const mm = await loadSignupMailbox();
      const bm = await loadBrowserLogin();
      const km = await loadKeyStore();
      const loginDir = path.join(deskHome, '.config', 'cai');
      const status = () => ({
        ok: true,
        walletAllowlist: am.readWalletAllowlist({ dir: loginDir }),
        recentLedger: am.readLoginLedger({ dir: loginDir, limit: 20 }),
        // WS1064: hop thu rieng dang ky — chi trang thai cau hinh (mat
        // khau o kho khoa he dieu hanh, khong bao gio tra qua API) + so
        // lay ma/link (chi ma bam, khong noi dung thu).
        signupMailbox: mm.mailboxStatus({ dir: loginDir }),
        signupMailLedger: mm.readSignupMailLedger({ dir: loginDir, limit: 20 }),
        // WS1065: trinh duyet CAI + kho khoa — chi trang thai, khong bi mat.
        browserLogin: bm.browserLoginStatus({ dir: loginDir }),
        keyStore: km.keyStoreStatus({ dir: loginDir }),
        notice: 'CAI tu dang nhap bang Google, email+ma, mat khau da luu; vi chi ky dang nhap trang ban cho phep, khong chuyen tien/duyet hop dong.',
      });
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(status())); return;
      }
      readBody(req, res, 4096, async (body) => {
        const input = parseJsonObject(body);
        if (await isViewOnly()) { sendViewOnly(res); return; }
        // WS1065: cua giao viec cho King {url, account?} + cai dat tu luu
        // + mo trinh duyet CAI. Ket qua khong bao gio chua mat khau/ma.
        if (input.action === 'login-request') {
          const result = await bm.runBrowserLogin({
            url: String(input.url ?? ''), account: input.account, dir: loginDir,
          });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...status(), loginResult: result, notice: result.notice })); return;
        }
        if (input.action === 'save-browser-settings') {
          const patch = {};
          if ('googleReady' in input) patch.googleReady = input.googleReady === true;
          if ('defaultAccount' in input) patch.defaultAccount = input.defaultAccount;
          const saved = bm.saveLoginSettings({ dir: loginDir, patch });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(saved.ok
            ? { ...status(), notice: 'Đã tự lưu cài đặt tự đăng nhập.' }
            : { ok: false, reason: saved.reason, notice: 'Cài đặt chưa đúng dạng, chưa lưu gì.' })); return;
        }
        if (input.action === 'open-browser') {
          const opened = bm.openCaiBrowser({ url: input.url, dir: loginDir });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...status(), ok: opened.ok, reason: opened.reason, notice: opened.notice })); return;
        }
        const site = am.siteIdFromUrl(String(input.site ?? '').includes('://') ? input.site : `https://${input.site ?? ''}`);
        if (!site || !['allow-wallet', 'deny-wallet'].includes(input.action)) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chua ro ban muon cho phep hay go trang ky vi nao.' })); return;
        }
        const current = am.readWalletAllowlist({ dir: loginDir });
        const sites = input.action === 'allow-wallet'
          ? [...new Set([...current.walletSites, site])]
          : current.walletSites.filter((x) => x !== site);
        am.setWalletAllowlist({ dir: loginDir, walletSites: sites });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ...status(), notice: input.action === 'allow-wallet' ? `Da cho phep CAI ky dang nhap vi cho ${site} khi ban vang mat.` : `Da go ${site} khoi danh sach ky vi.` }));
      });
      return;
    }
    if (req.url === '/api/sentry') {
      const sm = await loadSentry();
      if (req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(sm.sentryStatus(deskHome))); return;
      }
      readBody(req, res, 4096, async (body) => {
        const input = parseJsonObject(body);
        if (await isViewOnly()) { sendViewOnly(res); return; }
        try {
          if (input.action === 'save') {
            sm.saveSentryConfig(deskHome, { enabled: input.enabled === true, dsn: input.dsn });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ...sm.sentryStatus(deskHome), notice: 'Đã lưu lựa chọn tự báo lỗi trên máy này.' })); return;
          }
          if (input.action === 'test') {
            const cfg = sm.loadSentryConfig(deskHome);
            const r = await sm.reportToSentry(new Error('Lỗi thử từ CAI beta'), { ...cfg, release: 'cai-beta' });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: r.sent, ...sm.sentryStatus(deskHome),
              notice: r.sent ? 'Đã gửi lỗi thử tới Sentry. Bạn mở Sentry kiểm tra nhé.'
                : r.reason === 'opt-in-off' ? 'Chưa bật tự báo lỗi nên CAI chưa gửi gì. Bạn tick bật rồi Lưu trước nhé.'
                : r.reason === 'no-dsn' ? 'Chưa có DSN trên máy này. Bạn dán DSN rồi Lưu trước nhé.'
                : 'Chưa gửi được lỗi thử, kiểm tra mạng rồi thử lại giúp CAI.' })); return;
          }
        } catch {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: false, reason: 'BAD_DSN', notice: 'DSN chưa đúng dạng của Sentry. Bạn kiểm tra lại mã đã dán nhé, chưa có gì được lưu.' })); return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn lưu hay gửi lỗi thử.' }));
      });
      return;
    }
    if (req.url === '/api/error-capture') {
      readBody(req, res, 8192, async (body) => {
        const input = parseJsonObject(body);
        const sm = await loadSentry();
        const cfg = sm.loadSentryConfig(deskHome);
        // Chi gui khi nguoi dung da bat opt-in + co DSN; tat thi im lang.
        const r = await sm.reportCapturedError(input, { ...cfg, release: 'cai-beta' });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, sent: r.sent }));
      });
      return;
    }
    if (req.url === '/api/personality' || req.url === '/api/personality/measure') {
      const { converse, loadSettings, saveSettings, renameInSettings, runPersonalityMeasure } = await loadPersonality();
      const persDir = await getPersDir();
      if (req.url.endsWith('/measure')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(runPersonalityMeasure().summary)); return;
      }
      if (req.method === 'GET') {
        const { settings, source } = loadSettings(persDir);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, settings, source, wakePhrases: [`Ê ${settings.name}`, `OK ${settings.name}`] })); return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, 8192, async (body) => {
        let input = {};
        input = parseJsonObject(body);
        const current = loadSettings(persDir).settings;
        let r;
        if ((input.action === 'rename' || input.action === 'save') && await isViewOnly()) {
          r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE, message: VIEW_ONLY_NOTICE, settings: current };
        } else if (input.action === 'rename') {
          const renamed = renameInSettings(current, String(input.name ?? ''));
          if (!renamed.ok) r = { ok: false, reason: renamed.reason, message: renamed.message, settings: current };
          else {
            const saved = saveSettings(persDir, renamed.settings, { repoRoot: root });
            r = saved.ok ? { ok: true, message: renamed.message, settings: saved.settings, wakePhrases: renamed.wakePhrases, trySay: renamed.trySay }
              : { ok: false, reason: saved.reason, message: saved.notice, settings: current };
          }
        } else if (input.action === 'save') {
          const saved = saveSettings(persDir, { ...current, personality: input.personality, banter: input.banter, voiceRegion: input.voiceRegion ?? current.voiceRegion, voiceGender: input.voiceGender ?? current.voiceGender, voiceRate: input.voiceRate ?? current.voiceRate, voiceEngine: input.voiceEngine ?? current.voiceEngine, speakReplies: input.speakReplies ?? current.speakReplies }, { repoRoot: root });
          r = saved.ok ? { ok: true, notice: 'Đã lưu cách nói chuyện. Mở lại CAI vẫn nhớ lựa chọn này.', settings: saved.settings }
            : { ok: false, reason: saved.reason, notice: saved.notice, settings: current };
        } else if (input.action === 'chat') {
          // WS1052: cau hoi don gian tra loi that bang model mien phi,
          // khong cau mau tinh cach/xin loi chung. Loi kem nguyen nhan.
          const hoiText = String(input.text ?? '').slice(0, 2000);
          const { needsModelAnswer } = await loadPersonality();
          if (needsModelAnswer(hoiText) && !input.taskState) {
            if (await isViewOnly()) { r = { ok: false, reason: 'VIEW_ONLY', notice: VIEW_ONLY_NOTICE, text: VIEW_ONLY_NOTICE, settings: current }; }
            else if (freeBusy) { r = { ok: false, status: 'busy', text: 'CAI đang làm một việc khác, bạn chờ ít giây rồi hỏi lại giúp CAI.', notice: 'CAI đang bận một việc khác.', settings: current }; }
            else {
              freeBusy = true;
              try {
                const { runChatAnswer } = await loadFreeTask();
                const a = await runChatAnswer({ text: hoiText, history: Array.isArray(input.history) ? input.history.slice(-6) : [],
                  ...(freeTaskRunner ? { runner: freeTaskRunner } : {}) });
                r = a.ok
                  ? { ok: true, text: a.text, status: a.status, settings: current, tokenCost: 0 }
                  : { ok: false, status: a.status, reason: a.reason ?? null, text: a.notice, notice: a.notice, settings: current };
              } finally { freeBusy = false; }
            }
            res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return;
          }
          const reply = converse({ text: hoiText.slice(0, 500), settings: current, taskState: String(input.taskState ?? '') });
          const chatViewOnly = await isViewOnly();
          if (reply.settingsChanged && !chatViewOnly) saveSettings(persDir, reply.settings, { repoRoot: root });
          // WS967d: chi xem thi khong luu doi ten/cai dat; noi ro chua
          // luu thay vi bao da doi (truoc day tra renamed=true du khong ghi).
          const unsaved = reply.settingsChanged && chatViewOnly;
          r = { ok: true, text: unsaved ? VIEW_ONLY_NOTICE : reply.text, mood: reply.mood, topic: reply.topic, styleLabel: reply.styleLabel, banter: reply.banter, banterUsed: reply.banterUsed, name: unsaved ? current.name : reply.name, renamed: !unsaved && reply.renamed === true, wakePhrases: unsaved ? [`Ê ${current.name}`, `OK ${current.name}`] : reply.wakePhrases, settings: unsaved ? current : reply.settings, verification: reply.verification, tokenCost: 0 };
        } else {
          r = { ok: false, reason: 'ACTION_UNKNOWN', notice: 'CAI chưa rõ bạn muốn đổi tên, lưu cách nói chuyện hay nói chuyện.' };
        }
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/voice-native' || req.url === '/api/voice-native/tts-online' || req.url === '/api/voice-native/speak-stream' || req.url === '/api/voice-native/vieneu-download' || req.url === '/api/voice-native/vieneu-delete' || req.url === '/api/voice-native/story-cast' || req.url === '/api/voice-native/story-position' || req.url === '/api/voice-native/story-report' || req.url === '/api/voice-native/story-import' || req.url === '/api/voice-native/story-library' || req.url === '/api/voice-native/speak' || req.url === '/api/voice-native/transcribe' || req.url === '/api/voice-native/wake' || req.url === '/api/voice-native/enroll-speaker' || req.url === '/api/voice-native/forget-speaker') {
      const { discoverVoiceTools, voiceNativeStatus, synthesizeSpeech, transcribeSpeech, synthesizeWakeTemplates, detectWakeAudio, confirmWakeTranscript, enrollSpeakerProfile, saveSpeakerProfile, loadSpeakerProfile, deleteSpeakerProfile } = await loadVoice();
      const { loadSettings } = await loadPersonality();
      const persDir = await getPersDir();
      const tools = voiceTools ?? discoverVoiceTools();
      const settings = loadSettings(persDir).settings;
      if (req.url === '/api/voice-native') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...voiceNativeStatus({ tools, settings }), vieneu: (await loadVieneu()).vieneuStatus(), ttsEngines: (await loadTts()).ttsEnginesStatus(), speaker: { enrolled: !!loadSpeakerProfile(persDir), denoise: true, note: 'Lọc tiếng ồn trên máy; ghi mẫu giọng để tách tiếng của bạn khi đông người, chỉ lưu dấu giọng, xóa được.' }, settings: { voiceRegion: settings.voiceRegion, voiceGender: settings.voiceGender, voiceRate: settings.voiceRate, voiceEngine: settings.voiceEngine, speakReplies: settings.speakReplies } }));
        return;
      }
      if (req.method !== 'POST') { res.writeHead(405, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'METHOD_NOT_ALLOWED' })); return; }
      readBody(req, res, req.url.endsWith('/story-import') ? 16 * 1024 * 1024 : ((req.url.endsWith('/story-library') || req.url.endsWith('/story-cast')) ? 12 * 1024 * 1024 : 3 * 1024 * 1024), async (body) => {
        let input = {};
        input = parseJsonObject(body);
        if (req.url.endsWith('/story-import') || req.url.endsWith('/story-library')) {
          // WS966 bo sung: mo/danh sach truyen la chi xem, duoc dung
          // khi chua Dong y; nhap/xoa/danh dau la ghi thi chan.
          const storyAction = req.url.endsWith('/story-library')
            ? String(input.action ?? 'list') : 'import';
          if (!['open', 'list', 'open-window', 'search'].includes(storyAction) && await isViewOnly()) {
            sendViewOnly(res); return;
          }
          const rd = await loadReader();
          if (req.url.endsWith('/story-library')) {
            const action = storyAction;
            if (action === 'open' || action === 'open-window' || action === 'search') {
              // WS1036: truyen lon mo theo cua so chuong, khong tra toan
              // bo noi dung mot lan (truoc day vuot tran 12MB -> Failed to fetch).
              // WS1046: sach nhieu phan tren dia thi phan vai theo lat
              // tung file phan, chi giu cua so chuong dang doc + muc
              // luc + nhan vat; nap ca cuon 13 trieu ky tu tung lam
              // monitor vuot tran 128MB va bi giet ngay khi mo chuong 1.
              const libItem = rd.loadLibrary(persDir)
                .find((x) => x.id === String(input.id ?? '')) ?? null;
              res.writeHead(200, { 'content-type': 'application/json' });
              if (!libItem) { res.end(JSON.stringify({ ok: false, notice: 'Không tìm thấy truyện trong thư viện.' })); return; }
              const partFiles = rd.libraryPartFiles(persDir, libItem.id);
              const largeParts = partFiles.length > 0 && (libItem.chars || 0) > 1500000;
              if (!largeParts) {
                const item = rd.openFromLibrary(persDir, libItem.id);
                if (!item) { res.end(JSON.stringify({ ok: false, notice: 'Không tìm thấy truyện trong thư viện.' })); return; }
                const large = (item.text || '').length > 1500000;
                if (action === 'open' && !large) {
                  res.end(JSON.stringify({ ok: true, item })); return;
                }
                const st = await loadStory();
                const cacheKey = item.id + ':' + (item.text || '').length;
                let parsed = storyParsedCache.get(cacheKey);
                if (!parsed) {
                  const ttsE = (await loadTts()).TTS_ENGINES.vivut;
                  const saved0 = Object.values(st.loadStoryPositions(persDir))
                    .find((x) => x.libraryId === item.id || x.title === item.title) ?? null;
                  parsed = st.parseStoryCast(item.text || '', { voices: ttsE.voices,
                    suggested: ttsE.suggested, voiceMap: saved0?.voiceMap ?? {},
                    speakerEdits: saved0?.speakerEdits ?? {} });
                  parsed.toc = rd.chapterToc(parsed.segments);
                  parsed.saved = saved0;
                  storyParsedCache.set(cacheKey, parsed);
                  while (storyParsedCache.size > 2) storyParsedCache.delete(storyParsedCache.keys().next().value);
                  try { rd.saveLibraryToc(persDir, item.id, parsed.toc); } catch { /* luu muc luc loi khong chan mo */ }
                }
                if (action === 'search') {
                  res.end(JSON.stringify({ ok: true,
                    hits: rd.searchStory(parsed.segments, String(input.query ?? ''), 30) })); return;
                }
                const total = parsed.segments.length;
                const saved = parsed.saved;
                const resume = st.resolveResumePosition(parsed.segments, saved, parsed.hash);
                let want = Number.isFinite(Number(input.segmentIndex))
                  ? Math.max(0, Math.min(total - 1, Number(input.segmentIndex)))
                  : (resume?.segmentIndex ?? 0);
                const toc = parsed.toc;
                let ti = 0;
                toc.forEach((t, i) => { if (t.segmentIndex <= want) ti = i; });
                const start = toc[ti]?.segmentIndex ?? want;
                let end = toc[ti + 2]?.segmentIndex ?? total;
                end = Math.min(end, start + 1200, total);
                let chars = 0;
                for (let i = start; i < end; i++) { chars += parsed.segments[i].text.length;
                  if (chars > 400000 && i > want) { end = i + 1; break; } }
                const vs4 = await loadVisuals();
                const characters = await Promise.all(parsed.characters.map(async (c) => ({ ...c,
                  avatarSvg: (await vs4.characterAvatar({ storyHash: parsed.hash, name: c.name, cacheDir: persDir })).svg })));
                const narratorAvatar = (await vs4.characterAvatar({ storyHash: parsed.hash,
                  name: parsed.narrator.name, cacheDir: persDir })).svg;
                const { text: _omit, ...meta } = item;
                res.end(JSON.stringify({ ok: true, large: true, item: meta, toc,
                  totalSegments: total, totalChars: (item.text || '').length,
                  windowStart: start, windowEnd: end,
                  segments: parsed.segments.slice(start, end),
                  characters, narratorAvatar, hash: parsed.hash,
                  savedPosition: saved, resume, autoToc: !!parsed.autoToc,
                  notice: 'Truyện lớn: CAI mở theo từng chương để máy nhẹ.' })); return;
              }
              // --- Sach lon nhieu phan: doc tung file phan mot luot ---
              const st = await loadStory();
              const { readFileSync } = await import('node:fs');
              const ttsE = (await loadTts()).TTS_ENGINES.vivut;
              const saved = Object.values(st.loadStoryPositions(persDir))
                .find((x) => x.libraryId === libItem.id || x.title === libItem.title) ?? null;
              const want = Number.isFinite(Number(input.segmentIndex))
                ? Math.max(0, Math.floor(Number(input.segmentIndex)))
                : Math.max(0, Math.floor(saved?.segmentIndex ?? 0));
              const query = action === 'search'
                ? String(input.query ?? '').trim().toLowerCase() : '';
              const hits = [];
              const toc = [];
              let tocCur = null;
              let windowStart = null;
              let windowSegs = [];
              let windowChars = 0;
              let chaptersAfterStart = 0;
              let windowDone = false;
              const rolling = []; // cho sach khong tieu de chuong (autoToc)
              const needle = String(saved?.segmentText ?? '').trim();
              let needleIdx = -1;
              const parser = st.createStoryCastParser({
                voices: ttsE.voices, suggested: ttsE.suggested,
                voiceMap: saved?.voiceMap ?? {},
                speakerEdits: saved?.speakerEdits ?? {},
                onSegment: (seg) => {
                  // Muc luc theo chuong (cung logic chapterToc).
                  if (!tocCur || seg.chapter !== tocCur.chapter || seg.kind === 'chapter') {
                    if (tocCur && seg.chapter === tocCur.chapter && seg.kind === 'chapter'
                        && tocCur.label === `Chương ${seg.chapter}`) {
                      tocCur.label = seg.text.slice(0, 90);
                    } else if (!(tocCur && seg.chapter === tocCur.chapter && seg.kind !== 'chapter')) {
                      tocCur = { chapter: seg.chapter, segmentIndex: seg.index,
                        label: seg.kind === 'chapter' ? seg.text.slice(0, 90) : `Chương ${seg.chapter}` };
                      toc.push(tocCur);
                    }
                  }
                  if (query && hits.length < 30
                      && seg.text.toLowerCase().includes(query)) {
                    hits.push({ segmentIndex: seg.index, chapter: seg.chapter,
                      speaker: seg.speaker, text: seg.text.slice(0, 180) });
                  }
                  if (needleIdx < 0 && needle
                      && (seg.text.includes(needle.slice(0, 60))
                        || needle.includes(seg.text.slice(0, 60)))) {
                    needleIdx = seg.index;
                  }
                  rolling.push(seg);
                  if (rolling.length > 3000) rolling.splice(0, 1500);
                  // Cua so: chuong chua want + chuong ke, tran
                  // 1200 doan/400k ky tu, chi giu dung cua so nay.
                  if (seg.kind === 'chapter' && seg.index <= want) {
                    windowStart = seg.index;
                    windowSegs = [seg];
                    windowChars = seg.text.length;
                    chaptersAfterStart = 0;
                    windowDone = false;
                    return;
                  }
                  if (windowStart === null) {
                    windowStart = 0;
                    windowSegs = [];
                    windowChars = 0;
                  }
                  if (windowDone) return;
                  if (seg.kind === 'chapter' && seg.index > want) {
                    chaptersAfterStart += 1;
                    if (chaptersAfterStart >= 2) { windowDone = true; return; }
                  }
                  if (windowSegs.length >= 1200) { windowDone = true; return; }
                  windowSegs.push(seg);
                  windowChars += seg.text.length;
                  if (windowChars > 400000 && seg.index > want) windowDone = true;
                },
              });
              // WS1062 (loi that may Ethan): mo cua so sach 12,6 trieu
              // ky tu quet lai ca cuon (143k doan) duoi CPUQuota 10%
              // mat >60s. Da co muc luc luu + tong doan da biet thi dung
              // ngay khi du cua so, khong quet phan con lai.
              const tocSaved = Array.isArray(libItem.toc) && libItem.toc.length
                ? libItem.toc : null;
              const canStopEarly = action !== 'search' && tocSaved
                && (!saved || saved.totalSegments > 0);
              let stoppedEarly = false;
              for (let i = 0; i < partFiles.length; i++) {
                parser.push(readFileSync(partFiles[i], 'utf8')
                  + (i < partFiles.length - 1 ? '\n\n' : ''));
                if (canStopEarly && windowDone && i < partFiles.length - 1) {
                  stoppedEarly = true; break;
                }
                // Nhuong event loop giua cac phan de monitor van tra loi.
                await new Promise((r) => setImmediate(r));
              }
              const meta2 = parser.finish();
              const hashOut = stoppedEarly
                ? (saved?.hash || meta2.hash) : meta2.hash;
              if (action === 'search') {
                res.end(JSON.stringify({ ok: true, hits })); return;
              }
              let total = stoppedEarly
                ? (saved?.totalSegments
                  || tocSaved[tocSaved.length - 1].segmentIndex + 1)
                : meta2.totalSegments;
              let outToc = stoppedEarly ? tocSaved : toc;
              let outSegs = windowSegs;
              let start = windowStart ?? 0;
              const autoToc = !meta2.hasChapter
                && (total > 120 || meta2.totalChars > 60000);
              if (autoToc) {
                // Sach khong tieu de chuong: tu chia Phan ~100 doan.
                const rawTotal = total;
                total = rawTotal + Math.ceil(rawTotal / 100);
                outToc = [];
                for (let k = 0; k * 100 < rawTotal; k++) {
                  outToc.push({ chapter: k + 1, segmentIndex: k * 100 + k,
                    label: `Phần ${k + 1}` });
                }
                const rawWant = Math.max(0, Math.min(rawTotal - 1,
                  want - Math.floor(want / 101) - (want % 101 === 0 ? 0 : 1)));
                const rawStart = Math.floor(rawWant / 100) * 100;
                start = rawStart + Math.floor(rawStart / 100);
                outSegs = [{ text: `Phần ${Math.floor(rawStart / 100) + 1}`,
                  speaker: 'Người dẫn', kind: 'chapter',
                  chapter: Math.floor(rawStart / 100) + 1,
                  speaker_source: 'rule', needs_review: false,
                  voiceId: meta2.narrator.voiceId, index: start }];
                let chars2 = outSegs[0].text.length;
                for (const seg of rolling) {
                  if (seg.index < rawStart) continue;
                  if (outSegs.length >= 1200) break;
                  outSegs.push({ ...seg,
                    chapter: Math.floor(seg.index / 100) + 1,
                    index: seg.index + Math.floor(seg.index / 100) + 1 });
                  chars2 += seg.text.length;
                  if (chars2 > 400000 && seg.index > rawWant) break;
                }
              }
              const end = outSegs.length
                ? outSegs[outSegs.length - 1].index + 1 : start;
              let resume = { segmentIndex: 0, exact: false, notice: null };
              if (saved && saved.hash === hashOut) {
                const idx = Math.min(Math.max(0, saved.segmentIndex ?? 0), total - 1);
                const ch = [...outToc].reverse()
                  .find((t) => t.segmentIndex <= idx)?.chapter ?? saved.chapter ?? 1;
                resume = { segmentIndex: idx, exact: true, chapter: ch,
                  notice: `Nghe tiếp từ chương ${ch} đoạn ${idx + 1}` };
              } else if (saved && needleIdx >= 0) {
                resume = { segmentIndex: needleIdx, exact: false,
                  chapter: saved.chapter ?? 1,
                  notice: `Truyện đã đổi nội dung, CAI tìm thấy đoạn gần nhất: chương ${saved.chapter ?? 1} đoạn ${needleIdx + 1}` };
              } else if (saved && saved.totalSegments === total
                  && Number.isFinite(saved.segmentIndex) && saved.segmentIndex > 0) {
                const idx = Math.min(saved.segmentIndex, total - 1);
                resume = { segmentIndex: idx, exact: false,
                  chapter: saved.chapter ?? 1,
                  notice: `Nghe tiếp từ chương ${saved.chapter ?? 1} đoạn ${idx + 1}` };
              } else if (saved) {
                resume = { segmentIndex: 0, exact: false,
                  notice: 'Truyện đã đổi nội dung và không tìm thấy đoạn cũ, CAI đọc lại từ đầu.' };
              }
              try { rd.saveLibraryToc(persDir, libItem.id, outToc); } catch { /* khong chan mo */ }
              const vs4 = await loadVisuals();
              // WS1060 (loi that may Ethan): sach 12,6 trieu ky tu co
              // 291 nhan vat; avatar ca cuon + muc luc trung trong item
              // lam heap 32MB OOM sap monitor khi mo chuong. Chi tra
              // nhan vat xuat hien trong cua so dang doc, bo toc trung.
              const winSpeakers = new Set(outSegs.map((x) => x.speaker));
              const characters = await Promise.all(meta2.characters
                .filter((c) => winSpeakers.has(c.name))
                .map(async (c) => ({ ...c,
                avatarSvg: (await vs4.characterAvatar({ storyHash: hashOut, name: c.name, cacheDir: persDir })).svg })));
              const narratorAvatar = (await vs4.characterAvatar({ storyHash: hashOut,
                name: meta2.narrator.name, cacheDir: persDir })).svg;
              const { toc: _tocTrung, ...itemMeta } = libItem;
              res.end(JSON.stringify({ ok: true, large: true, item: itemMeta,
                toc: outToc, totalSegments: total,
                totalChars: libItem.chars || meta2.totalChars,
                windowStart: start, windowEnd: end, segments: outSegs,
                characters, narratorAvatar, hash: hashOut,
                savedPosition: saved, resume, autoToc,
                notice: 'Truyện lớn: CAI mở theo từng chương để máy nhẹ.' })); return;
            }
            if (action === 'add') {
              const text = String(input.text ?? '').trim();
              if (text.length < 20) {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ ok: false, notice: 'Nội dung truyện còn quá ngắn. Bạn dán thêm nội dung rồi bấm Thêm vào thư viện lại nhé.' })); return;
              }
              const title = String(input.title ?? '').trim() || text.split('\n')[0].slice(0, 120);
              const item = rd.addToLibrary(persDir, { title, format: 'txt', text });
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ ok: true, item, title: item.title, notice: 'Đã thêm vào thư viện: ' + item.title })); return;
            }
            if (action === 'delete') {
              const r = rd.removeFromLibrary(persDir, String(input.id ?? ''));
              res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, items: r.items })); return;
            }
            if (action === 'visual-settings') {
              const vs = await loadVisuals();
              const saved = vs.saveVisualSettings(persDir, { onlineCoverLookup: input.onlineCoverLookup === true });
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ ok: true, visualSettings: saved })); return;
            }
            if (action === 'bookmark') {
              const r = rd.toggleBookmark(persDir, String(input.id ?? ''), input.bookmark ?? {});
              res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return;
            }
            const vs2 = await loadVisuals();
            const stPos = await loadStory();
            const positions = Object.values(stPos.loadStoryPositions(persDir));
            const items = rd.loadLibrary(persDir).map((it) => {
              const pos = positions.filter((x) => (x.libraryId && x.libraryId === it.id) || (x.title && x.title === it.title))
                .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] ?? null;
              let progressPercent = null; let charsRemaining = null;
              if (pos && pos.totalChars > 0 && pos.charsDone >= 0) {
                progressPercent = Math.min(100, Math.round(pos.charsDone / pos.totalChars * 100));
                charsRemaining = Math.max(0, (it.chars || pos.totalChars) - Math.round((it.chars || pos.totalChars) * pos.charsDone / pos.totalChars));
              } else if (pos && pos.totalSegments > 0) {
                progressPercent = Math.min(100, Math.round((pos.segmentIndex + 1) / pos.totalSegments * 100));
                charsRemaining = Math.max(0, Math.round((it.chars || 0) * (1 - (pos.segmentIndex + 1) / pos.totalSegments)));
              }
              return { ...it, progressPercent, charsRemaining,
                lastListenedAt: pos?.updatedAt ?? null,
                coverDataUri: rd.coverDataUri(persDir, it),
                letterCoverSvg: it.coverFile ? null : vs2.letterCoverSvg(it.title) };
            });
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, items, visualSettings: vs2.loadVisualSettings(persDir) })); return;
          }
          // WS1009: sach lon gui tung chunk, nhap tung phan cau truc,
          // tien trinh phan x/y, huy duoc, mot phan loi van tiep,
          // thu lai tu file tam con giu, van mot cuon trong thu vien.
          // WS1046: chunk theo offset (gui lai cung phan khong nhan
          // doi, thieu phan truoc thi bao receivedBytes de gui tiep
          // dung cho thieu), job ghi ra dia de monitor khoi dong lai
          // (ke ca bi giet het RAM) van tiep tuc duoc, finish trung
          // khong chay 2 job cung luc, doc file theo lat khong nap
          // ca sach vao RAM, khong mo toan bo chu chi de dem do dai.
          if (req.url.endsWith('/story-import') && input.action) {
            const { mkdirSync, appendFileSync, readFileSync, writeFileSync, readdirSync, rmSync, statSync, truncateSync } = await import('node:fs');
            const impDir = persDir + '/story-imports';
            mkdirSync(impDir, { recursive: true });
            const send = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
            const safeId = (v) => /^[a-z0-9-]{6,40}$/.test(String(v ?? '')) ? String(v) : null;
            const sizeOf = (file) => { try { return statSync(file).size; } catch { return 0; } };
            if (input.action === 'chunk') {
              const uploadId = safeId(input.uploadId) ?? ('up-' + Math.random().toString(36).slice(2, 12));
              const file = impDir + '/' + uploadId + '.bin';
              const chunk = Buffer.from(String(input.base64 ?? ''), 'base64');
              if (chunk.length > 6 * 1024 * 1024) { send({ ok: false, notice: 'Phần gửi quá lớn, CAI chưa nhận được.' }); return; }
              const size = sizeOf(file);
              // Ban cu khong gui offset: phan 0 ghi de, phan sau noi tiep.
              const offset = Number.isFinite(Number(input.offset))
                ? Math.max(0, Math.floor(Number(input.offset)))
                : (Number(input.index) === 0 ? 0 : size);
              if (offset > size) {
                send({ ok: false, reason: 'THIEU_PHAN_TRUOC', uploadId,
                  receivedBytes: size,
                  notice: 'CAI còn thiếu phần truyện ở trước. CAI sẽ tự gửi tiếp đúng phần còn thiếu.' });
                return;
              }
              if (offset + chunk.length > rd.MAX_IMPORT_BYTES) {
                try { rmSync(file, { force: true }); } catch { /* da xoa */ }
                send({ ok: false, notice: 'File lớn hơn mức an toàn 512 MB nên CAI chưa nhập được. Bạn kiểm tra lại file nhé.' }); return;
              }
              // Gui lai phan da nhan (mat phan hoi giua chung): cat ve
              // dung offset roi ghi lai, khong bao gio nhan doi du lieu.
              if (size > offset) truncateSync(file, offset);
              appendFileSync(file, chunk);
              send({ ok: true, uploadId, received: Number(input.index) + 1,
                receivedBytes: offset + chunk.length,
                total: Number(input.total) || null });
              return;
            }
            if (input.action === 'upload-status') {
              const uploadId = safeId(input.uploadId);
              send({ ok: true, uploadId,
                receivedBytes: uploadId ? sizeOf(impDir + '/' + uploadId + '.bin') : 0 });
              return;
            }
            const metaFile = (jobId) => impDir + '/' + jobId + '.json';
            const writeMeta = (job) => {
              try {
                const result = job.result && typeof job.result.text === 'string'
                  && job.result.text.length > 200000
                  ? { ...job.result, text: '' } : job.result;
                writeFileSync(metaFile(job.jobId), JSON.stringify({
                  jobId: job.jobId, uploadId: job.uploadId, name: job.name,
                  allowOnlineOcrPublic: job.allowOnlineOcrPublic,
                  state: job.state, result,
                }));
              } catch { /* ghi meta loi khong chan nhap sach */ }
            };
            const startJob = (jobId, uploadId, name, allowOnlineOcrPublic) => {
              const existing = storyImportJobs.get(jobId);
              if (existing && existing.state === 'running') return existing;
              const srcFile = impDir + '/' + uploadId + '.bin';
              const job = { jobId, uploadId, name, allowOnlineOcrPublic,
                state: 'running', part: 0, totalParts: null, failedParts: [],
                result: null, controller: new AbortController() };
              storyImportJobs.set(jobId, job);
              writeMeta(job);
              (async () => {
                const partsDir = impDir + '/' + jobId + '-parts';
                try {
                  mkdirSync(partsDir, { recursive: true });
                  const extracted = await rd.extractStoryFileParts(name, null, {
                    filePath: srcFile, tmpDir: persDir,
                    signal: job.controller.signal,
                    allowOnlineOcrPublic: allowOnlineOcrPublic === true,
                    onTotal: (t) => { job.totalParts = t; },
                    onPart: async (text, info) => {
                      job.part = info.index + 1;
                      writeFileSync(partsDir + '/part-' + String(info.index + 1).padStart(4, '0') + '.txt', text);
                    },
                  });
                  job.failedParts = extracted.failedParts ?? [];
                  if (extracted.cancelled) {
                    job.state = 'cancelled';
                    job.result = { ok: false, notice: 'Đã hủy nhập sách.' };
                    rmSync(partsDir, { recursive: true, force: true });
                    rmSync(srcFile, { force: true });
                    writeMeta(job);
                    return;
                  }
                  if (!extracted.ok) {
                    job.state = 'error';
                    job.result = extracted;
                    rmSync(partsDir, { recursive: true, force: true });
                    writeMeta(job);
                    return;
                  }
                  const files = readdirSync(partsDir).filter((f) => f.endsWith('.txt')).sort();
                  async function* partSource() {
                    for (const f of files) yield readFileSync(partsDir + '/' + f, 'utf8');
                  }
                  let cover = null;
                  if (extracted.embeddedCover?.buffer) {
                    cover = { coverBuffer: extracted.embeddedCover.buffer,
                      coverExt: extracted.embeddedCover.ext, coverSource: 'embedded' };
                  }
                  const item = await rd.addToLibraryParts(persDir,
                    { ...extracted, ...(cover ?? {}) }, partSource());
                  // WS1046: dung item.chars, khong mo toan bo chu cua
                  // sach lon chi de biet sach co lon hay khong.
                  const large = (item.chars || 0) > 1500000;
                  job.state = 'done';
                  job.result = { ok: true, title: item.title, format: item.format,
                    chars: item.chars, parts: item.parts, failedParts: job.failedParts,
                    notice: extracted.notice, large,
                    text: large ? '' : (rd.openFromLibrary(persDir, item.id)?.text ?? ''),
                    item: { ...item, coverDataUri: rd.coverDataUri(persDir, item) } };
                  rmSync(partsDir, { recursive: true, force: true });
                  if (!job.failedParts.length) rmSync(srcFile, { force: true });
                  writeMeta(job);
                } catch (e) {
                  job.state = 'error';
                  job.result = { ok: false, notice: 'Chưa nhập được sách. Phần đã tải lên vẫn giữ trên máy tính, bạn bấm Thử lại để CAI nhập tiếp nhé.' };
                  try { rmSync(partsDir, { recursive: true, force: true }); } catch { /* da xoa */ }
                  writeMeta(job);
                }
              })();
              return job;
            };
            if (input.action === 'status') {
              const jobId = safeId(input.jobId);
              let job = jobId ? storyImportJobs.get(jobId) : null;
              if (!job && jobId) {
                // Monitor vua khoi dong lai: doc meta tren dia, con
                // file tam thi tu nhap tiep, xong roi thi tra ket qua.
                let meta = null;
                try { meta = JSON.parse(readFileSync(metaFile(jobId), 'utf8')); } catch { /* khong co meta */ }
                if (meta && ['done', 'error', 'cancelled'].includes(meta.state)) {
                  send({ ok: true, state: meta.state, part: 0, totalParts: null,
                    failedParts: meta.result?.failedParts ?? [], result: meta.result });
                  return;
                }
                if (meta && safeId(meta.uploadId)
                  && sizeOf(impDir + '/' + meta.uploadId + '.bin') > 0) {
                  job = startJob(jobId, meta.uploadId,
                    String(meta.name ?? 'truyen.txt'),
                    meta.allowOnlineOcrPublic === true);
                }
              }
              if (!job) { send({ ok: false, state: 'error', notice: 'Không còn thấy lượt nhập này. Bạn chọn lại file truyện giúp CAI nhé.' }); return; }
              send({ ok: true, state: job.state, part: job.part, totalParts: job.totalParts,
                failedParts: job.failedParts, result: job.result });
              return;
            }
            if (input.action === 'cancel') {
              const job = storyImportJobs.get(String(input.jobId ?? ''));
              if (job) job.controller.abort();
              send({ ok: true, notice: 'Đã hủy nhập sách.' });
              return;
            }
            if (input.action === 'finish' || input.action === 'retry') {
              const uploadId = safeId(input.uploadId);
              // Finish gui lai do mat ket noi: tra cung job cu (dang
              // chay hay da xong), khong chay hai luot cung file.
              for (const old of storyImportJobs.values()) {
                if (old.uploadId === uploadId && old.state !== 'error') {
                  send({ ok: true, jobId: old.jobId });
                  return;
                }
              }
              try {
                for (const f of readdirSync(impDir)) {
                  if (!/^job-[a-z0-9-]+\.json$/.test(f)) continue;
                  const meta = JSON.parse(readFileSync(impDir + '/' + f, 'utf8'));
                  if (meta.uploadId === uploadId && meta.state === 'done') {
                    send({ ok: true, jobId: meta.jobId });
                    return;
                  }
                }
              } catch { /* khong doc duoc meta thi nhap nhu thuong */ }
              const srcFile = uploadId ? impDir + '/' + uploadId + '.bin' : null;
              if (!srcFile || !sizeOf(srcFile)) { send({ ok: false, notice: 'Chưa nhận đủ file, bạn chọn lại file nhé.' }); return; }
              const jobId = 'job-' + Math.random().toString(36).slice(2, 12);
              startJob(jobId, uploadId, String(input.name ?? 'truyen.txt'),
                input.allowOnlineOcrPublic === true);
              send({ ok: true, jobId });
              return;
            }
            send({ ok: false, notice: 'CAI chưa rõ yêu cầu nhập sách này.' });
            return;
          }
          let extracted;
          if (input.url) extracted = await rd.extractStoryUrl(String(input.url), { useJina: input.useJina !== false });
          else {
            const buf = Buffer.from(String(input.base64 ?? ''), 'base64');
            if (buf.length > 8 * 1024 * 1024) {
              // WS1009/WS1046: file lon tu chia phan cau truc ghi ra
              // dia tung phan, khong gom ca sach trong RAM.
              const { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } = await import('node:fs');
              const partsDir = persDir + '/story-imports/oneshot-'
                + Math.random().toString(36).slice(2, 12) + '-parts';
              mkdirSync(partsDir, { recursive: true });
              try {
                const partsRes = await rd.extractStoryFileParts(String(input.name ?? 'truyen.txt'), buf,
                  { tmpDir: persDir, allowOnlineOcrPublic: input.allowOnlineOcrPublic === true,
                    onPart: async (t, info) => {
                      writeFileSync(partsDir + '/part-' + String(info.index + 1).padStart(4, '0') + '.txt', t);
                    } });
                if (!partsRes.ok) {
                  res.writeHead(200, { 'content-type': 'application/json' });
                  res.end(JSON.stringify(partsRes)); return;
                }
                const files = readdirSync(partsDir).filter((f) => f.endsWith('.txt')).sort();
                async function* partSource() {
                  for (const f of files) yield readFileSync(partsDir + '/' + f, 'utf8');
                }
                const item = await rd.addToLibraryParts(persDir, partsRes, partSource());
                const large = (item.chars || 0) > 1500000;
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({ ok: true, title: item.title, format: item.format,
                  chars: item.chars, parts: item.parts, failedParts: partsRes.failedParts,
                  notice: partsRes.notice, large,
                  text: large ? '' : (rd.openFromLibrary(persDir, item.id)?.text ?? ''),
                  item: { ...item, coverDataUri: rd.coverDataUri(persDir, item) } }));
                return;
              } finally {
                try { rmSync(partsDir, { recursive: true, force: true }); } catch { /* da xoa */ }
              }
            }
            extracted = await rd.extractStoryFile(String(input.name ?? 'truyen.txt'), buf, { tmpDir: persDir, allowOnlineOcrPublic: input.allowOnlineOcrPublic === true });
          }
          if (!extracted.ok) {
            res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(extracted)); return;
          }
          const vs3 = await loadVisuals();
          let cover = null;
          if (extracted.embeddedCover?.buffer) {
            cover = { coverBuffer: extracted.embeddedCover.buffer, coverExt: extracted.embeddedCover.ext, coverSource: 'embedded' };
          } else {
            const look = await vs3.lookupOpenLibraryCover({ isbn: extracted.isbn, title: extracted.title,
              author: extracted.author, enabled: vs3.loadVisualSettings(persDir).onlineCoverLookup, cacheDir: persDir });
            if (look.ok) cover = { coverBuffer: look.coverBuffer, coverExt: look.coverExt, coverSource: look.source };
            extracted.coverNotice = look.notice;
          }
          const item = rd.addToLibrary(persDir, { ...extracted, ...(cover ?? {}) });
          const { embeddedCover, ...extractedPublic } = extracted;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...extractedPublic, item: { ...item, coverDataUri: rd.coverDataUri(persDir, item) } })); return;
        }
        if ((req.url.endsWith('/tts-online') || req.url.endsWith('/speak') || req.url.endsWith('/speak-stream') || req.url.endsWith('/transcribe') || req.url.endsWith('/story-cast')) && await isViewOnly()) { sendViewOnly(res); return; }
        if (req.url.endsWith('/story-cast') || req.url.endsWith('/story-position') || req.url.endsWith('/story-report')) {
          const st = await loadStory();
          if (req.url.endsWith('/story-position')) {
            if (await isViewOnly()) { sendViewOnly(res); return; }
            const r = st.saveStoryPosition(persDir, input.position ?? {});
            res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return;
          }
          if (req.url.endsWith('/story-report')) {
            let last = null;
            try { const { readFileSync } = await import('node:fs'); const lines = readFileSync(persDir + '/voice-report.jsonl', 'utf8').trim().split('\n'); last = JSON.parse(lines[lines.length - 1]); } catch { /* chua co bao cao */ }
            res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: !!last, report: last })); return;
          }
          const ttsE = (await loadTts()).TTS_ENGINES[input.engine] ?? (await loadTts()).TTS_ENGINES.vivut;
          const saved0 = st.loadStoryPosition(persDir, st.storyHash(String(input.text ?? '')))
            ?? Object.values(st.loadStoryPositions(persDir)).find((x) => (input.libraryId && x.libraryId === String(input.libraryId)) || (x.title && x.title === String(input.title ?? ''))) ?? null;
          const parsed = st.parseStoryCast(String(input.text ?? ''), { narratorVoiceId: input.narratorVoiceId, voiceMap: input.voiceMap ?? {}, voices: ttsE.voices, suggested: ttsE.suggested, speakerEdits: input.speakerEdits ?? saved0?.speakerEdits ?? {} });
          const saved = saved0;
          const resume = st.resolveResumePosition(parsed.segments, saved, parsed.hash);
          res.writeHead(200, { 'content-type': 'application/json' });
          const rd2 = await loadReader();
          const vs4 = await loadVisuals();
          const narratorAvatar = (await vs4.characterAvatar({ storyHash: parsed.hash, name: parsed.narrator.name, cacheDir: persDir })).svg;
          const characters = await Promise.all(parsed.characters.map(async (c) => ({ ...c,
            avatarSvg: (await vs4.characterAvatar({ storyHash: parsed.hash, name: c.name, cacheDir: persDir })).svg })));
          res.end(JSON.stringify({ ...parsed, characters, narratorAvatar, avatarAttribution: vs4.AVATAR_ATTRIBUTION,
            sample: st.STORY_SAMPLE, savedPosition: saved, resume, toc: rd2.chapterToc(parsed.segments) })); return;
        }
        if (req.url.endsWith('/vieneu-download') || req.url.endsWith('/vieneu-delete')) {
          if (await isViewOnly()) { sendViewOnly(res); return; }
          const tts = await loadTts();
          const engineId = ['vivut', 'donglao', 'vieneu'].includes(input.engine) ? input.engine : 'vivut';
          const r = req.url.endsWith('/vieneu-download') ? await tts.downloadEnginePack(engineId, {}) : tts.deleteEnginePack(engineId, {});
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return;
        }
        if (req.url.endsWith('/speak-stream')) {
          const vn = await loadTts();
          const important = input.important === true;
          const voiceIds = important ? [input.voiceId].filter(Boolean)
            : (Array.isArray(input.voiceIds) && input.voiceIds.length ? input.voiceIds.slice(0, 3) : [input.voiceId].filter(Boolean));
          const ac = new AbortController();
          req.on('close', () => ac.abort());
          let headSent = false;
          const r = await vn.streamTtsSpeech(String(input.text ?? ''), {
            engineId: ['vivut', 'donglao', 'vieneu'].includes(input.engine) ? input.engine : 'vivut',
            voiceIds, signal: ac.signal, segments: Array.isArray(input.segments) ? input.segments.slice(0, 500) : null,
            onChunk: (buf) => {
              if (!headSent) { headSent = true; res.writeHead(200, { 'content-type': 'audio/L16;rate=48000;channels=1', 'x-cai-voice-engine': 'tts' }); }
              res.write(buf);
            },
          });
          try { const { appendFileSync, mkdirSync } = await import('node:fs'); mkdirSync(persDir, { recursive: true }); appendFileSync(persDir + '/voice-report.jsonl', JSON.stringify({ at: new Date().toISOString(), ...r }) + '\n'); } catch { /* log loi khong chan doc */ }
          if (!headSent) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return; }
          res.end(); return;
        }
        if (req.url.endsWith('/tts-online')) {
          // WS1005: CSP media-src 'self' blob: chan tieng gTTS truc tiep tu
          // trang (loi that Ethan bao "khong do duoc"). May CAI lay tieng
          // tu dich vu giong truc tuyen (chi cau chu gui di, gioi han 300
          // ky tu) roi tra ve cung nguon de trang phat/do duoc.
          const text = String(input.text ?? '').trim().slice(0, 300);
          if (!text) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, notice: 'Chưa có câu để đọc.' })); return; }
          try {
            const t0 = Date.now();
            const up = await fetch('https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=vi&q=' + encodeURIComponent(text),
              { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
            const buf = Buffer.from(await up.arrayBuffer());
            if (!up.ok || buf.length < 100) throw new Error('upstream ' + up.status);
            res.writeHead(200, { 'content-type': 'audio/mpeg', 'x-cai-tts-route': 'gTTS', 'x-cai-tts-ms': String(Date.now() - t0) });
            res.end(buf); return;
          } catch {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: false, notice: 'Giọng trực tuyến chưa dùng được trên máy này (mạng hoặc dịch vụ giọng đang chặn).' })); return;
          }
        }
        if (req.url.endsWith('/speak')) {
          const merged = { ...settings, voiceRegion: input.voiceRegion ?? settings.voiceRegion, voiceGender: input.voiceGender ?? settings.voiceGender, voiceRate: input.voiceRate ?? settings.voiceRate, voiceEngine: input.voiceEngine ?? settings.voiceEngine };
          const r = await synthesizeSpeech(String(input.text ?? ''), { tools, settings: merged });
          if (!r.ok) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r)); return; }
          res.writeHead(200, { 'content-type': 'audio/wav', 'x-cai-voice-engine': r.engine, 'x-cai-voice-exact': String(r.exact) });
          res.end(r.audio); return;
        }
        if (req.url.endsWith('/enroll-speaker')) {
          if (await isViewOnly()) { sendViewOnly(res); return; }
          if (input.consent !== true) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: false, reason: 'CONSENT_REQUIRED', notice: 'Chỉ ghi mẫu giọng khi bạn đồng ý. CAI chỉ lưu dấu giọng trên máy, không lưu âm thanh, xóa được bất cứ lúc nào.' })); return; }
          const list = Array.isArray(input.wavBase64List) ? input.wavBase64List.slice(0, 5) : [input.wavBase64];
          const enrolled = enrollSpeakerProfile(list.map((x) => Buffer.from(String(x ?? ''), 'base64')));
          if (!enrolled.ok) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(enrolled)); return; }
          const saved = saveSpeakerProfile(persDir, enrolled.profile);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: saved.ok, enrolled: true, samples: enrolled.profile.samples, audioStored: false, notice: 'Đã ghi mẫu giọng của bạn trên máy. Từ giờ CAI lọc tiếng ồn và tách tiếng người khác khi đông người.' }));
          return;
        }
        if (req.url.endsWith('/forget-speaker')) {
          const r = deleteSpeakerProfile(persDir);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ...r, enrolled: false, notice: 'Đã xóa mẫu giọng khỏi máy.' }));
          return;
        }
        const wav = Buffer.from(String(input.wavBase64 ?? ''), 'base64');
        if (req.url.endsWith('/wake')) {
          // WS844 cau goi muc am thanh: mac dinh tat (khong xu ly
          // am thanh), bat moi tong hop mau tren may (cache bo
          // nho theo ten) + khop MFCC/DTW; vung mo rong nghe
          // xac nhan ASR. Khong luu/gui am thanh truoc cau goi.
          const name = String(input.name ?? settings.name ?? 'CAI').slice(0, 24) || 'CAI';
          if (input.enabled === true && await isViewOnly()) { sendViewOnly(res); return; }
          if (input.enabled !== true) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true, ...detectWakeAudio(wav, { enabled: false, name }) }));
            return;
          }
          if (!wakeTemplateCache.has(name)) {
            const enrolled = await synthesizeWakeTemplates({ tools, name });
            wakeTemplateCache.set(name, enrolled.templates);
          }
          const templates = wakeTemplateCache.get(name);
          const gate = detectWakeAudio(wav, { enabled: true, templates, name });
          let r = { ok: true, ...gate };
          if (gate.needsAsrConfirm) {
            const heard = await transcribeSpeech(wav, { tools });
            const confirm = confirmWakeTranscript(heard.transcript ?? '', { name, score: gate.score });
            r = { ...r, listening: confirm.listening, indicator: confirm.listening ? 'Đang nghe…' : 'Đã tắt micro', confirm, transcript: heard.transcript ?? null };
          }
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
          return;
        }
        const r = await transcribeSpeech(wav, { tools, speakerProfile: input.ownerFilter === false ? null : loadSpeakerProfile(persDir) });
        res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(r));
      });
      return;
    }
    if (req.url === '/api/kb' || req.url.startsWith('/api/kb?')) {
      const { searchKb } = await loadKb();
      const q = new URL(req.url, 'http://127.0.0.1').searchParams.get('q') ?? '';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(searchKb(q))); return;
    }
    if (req.url === '/bat-dau') { sendStaticHtml(req, res, 'bat-dau', () => renderStartHtml()); return; }
    sendStaticHtml(req, res, 'index', () => renderHtml());
  };
  // WS849: loi nap module lazy / handler khong duoc lam treo request hay
  // sap monitor; tra 500 binh dan, monitor van song cho route khac.
  // WS1049: ghi log tai nguyen nhe theo muc/tac vu (chi so + nhan muc
  // co dinh, xoay vong 1MiB x3). Loi ghi log khong lam hong tac vu.
  const RESOURCE_ROUTE_ITEMS = {
    '/api/free-task': 'viec-mien-phi', '/api/research': 'nghien-cuu',
    '/api/translate': 'dich', '/api/personality': 'tro-chuyen',
    '/api/voice-native/story-import': 'them-truyen',
    '/api/voice-native/story-cast': 'nghe-truyen',
    '/api/voice-native/story-report': 'nghe-truyen',
    '/api/voice-native/speak': 'giong-noi',
    '/api/voice-native/speak-stream': 'giong-noi',
    '/api/voice-native/transcribe': 'giong-noi',
    '/api/ocr': 'doc-chu-anh',
  };
  let resourceLogMod = null;
  loadResourceLog().then((m) => { resourceLogMod = m; }).catch(() => {});
  const server = http.createServer((req, res) => {
    activeRequests += 1; // WS1066
    let requestDone = false;
    const requestFinished = () => {
      if (requestDone) return; requestDone = true;
      activeRequests = Math.max(0, activeRequests - 1);
      if (!isMonitorHealthProbe(req)) lastRequestAt = Date.now(); // ranh tinh tu khi yeu cau xong (WS1078: kiem suc khoe khong reset)
    };
    res.once('finish', requestFinished);
    res.once('close', requestFinished);
    const item = req.method === 'POST'
      ? RESOURCE_ROUTE_ITEMS[String(req.url ?? '').split('?')[0]] : null;
    if (item && resourceLogMod) {
      const rl = resourceLogMod;
      const measure = rl.startResourceMeasure(item);
      res.once('finish', () => {
        const failed = res.statusCode >= 400;
        rl.appendResourceEntry(rl.resourceLogPath(deskHome),
          measure.finish({ outcome: failed ? 'error' : 'ok', errors: failed ? 1 : 0, steps: 1, quota_calls: 1 }));
      });
    }
    handle(req, res).catch(() => {
      if (!res.headersSent) { res.writeHead(500, { 'content-type': 'application/json' }); }
      if (!res.writableEnded) res.end(JSON.stringify({ ok: false, reason: 'MONITOR_ROUTE_FAILED', notice: 'CAI chưa làm được việc này, máy vẫn nguyên. Bạn bấm Cần giúp đỡ giúp CAI.' }));
    });
  });
  // WS855: header nho giot (slow-loris) bi cat sau 10s; khong dat
  // requestTimeout ngan vi viec free/giong hop le chay lau hon.
  // WS967d: khong co route WebSocket/SSE nao; upgrade bi dong thang,
  // khong roi vao handler HTTP (tranh alias vuot cong method/consent).
  server.on('upgrade', (req, socket) => { socket.destroy(); });
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = 64;
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.env.CAI_ROOT ?? process.cwd();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(await collectStatus(root), null, 2));
  } else {
    const port = Number(process.env.CAI_MONITOR_PORT ?? 49380);
    // WS994: tu bat loi tien trinh; chi gui Sentry khi opt-in + co DSN.
    const reportProcessError = async (err) => {
      try {
        const sm = await loadSentry();
        const home = process.env.HOME ?? os.homedir();
        await sm.reportToSentry(err, { ...sm.loadSentryConfig(home), release: 'cai-beta' });
      } catch { /* khong de bao loi lam sap them */ }
    };
    process.on('unhandledRejection', (err) => { reportProcessError(err); });
    process.on('uncaughtException', async (err) => {
      console.error('CAI gap loi: ' + (err?.message ?? err));
      await reportProcessError(err);
      process.exit(1);
    });
    const server = createMonitorServer(root, { prewarm: true });
    server.on('error', (err) => {
      // WS882: mo trung (tu khoi dong + service) thoat sach, khong
      // stack trace, khong chay trung; ban dang chay giu cong.
      if (err?.code === 'EADDRINUSE') {
        console.log('CAI đã chạy rồi trên máy này (http://127.0.0.1:' + port
          + '/bat-dau). Bản mở thêm này tự động dừng, không chạy trùng.');
        process.exit(0);
      }
      console.error('CAI chưa mở được trên máy này: ' + (err?.message ?? err));
      process.exit(1);
    });
    const host = ['127.0.0.1', '0.0.0.0', '::1', '::'].includes(process.env.CAI_MONITOR_HOST) ? process.env.CAI_MONITOR_HOST : '127.0.0.1'; // WS964 Docker
    server.listen(port, host, () =>
      console.log('CAI Monitor: http://127.0.0.1:' + port + '/bat-dau'));
  }
}
