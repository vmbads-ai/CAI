#!/usr/bin/env node
// WS969: dashboard tai nguyen cho CAI Monitor. Chi doc, mau thua, giu it.
// Moi con so ghi ro nguon: 'measured' (do that tren may), 'estimated'
// (uoc tinh tu so do that), 'unknown' (khong do duoc, khong bia).
// Khong key/secret/log tho/noi dung rieng: chi tong hop so, ten model
// da qua loc token an toan, nhan tien trinh co dinh (khong dong lenh).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RESOURCE_SAMPLE_MIN_MS = 10000; // mau thua: toi da 1 mau/10 giay
export const RESOURCE_HISTORY_MAX = 60; // giu toi da 60 mau trong bo nho

const SAFE_TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,95}$/;
const safeToken = (v) => (typeof v === 'string' && SAFE_TOKEN_RE.test(v) ? v : null);
const num = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const pct = (used, total) => (total > 0 && used != null
  ? Math.min(100, Math.max(0, Math.round((used / total) * 1000) / 10)) : null);

// --- Phan tich /proc (ham thuan, test duoc bang fixture) ---
export function parseProcStat(text) {
  const line = String(text ?? '').split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const f = line.trim().split(/\s+/).slice(1).map(Number);
  if (f.length < 5 || f.some((n) => !Number.isFinite(n))) return null;
  const idle = f[3] + (f[4] ?? 0); // idle + iowait
  const total = f.reduce((a, b) => a + b, 0);
  return { idle, total };
}
export function cpuPercentBetween(prev, cur) {
  if (!prev || !cur) return null;
  const dTotal = cur.total - prev.total;
  const dIdle = cur.idle - prev.idle;
  if (dTotal <= 0 || dIdle < 0 || dIdle > dTotal) return null;
  return Math.round((1 - dIdle / dTotal) * 1000) / 10;
}
export function parseMeminfo(text) {
  const get = (key) => {
    const m = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'm').exec(String(text ?? ''));
    return m ? Number(m[1]) * 1024 : null;
  };
  const total = get('MemTotal');
  const available = get('MemAvailable') ?? get('MemFree');
  if (!total || available == null) return null;
  return { total_bytes: total, available_bytes: available, used_bytes: total - available };
}
export function parseNetDev(text) {
  let rx = 0; let tx = 0; let seen = false;
  for (const line of String(text ?? '').split('\n').slice(2)) {
    const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
    if (!m || m[1].trim() === 'lo') continue;
    const f = m[2].trim().split(/\s+/).map(Number);
    if (f.length < 9 || !Number.isFinite(f[0]) || !Number.isFinite(f[8])) continue;
    rx += f[0]; tx += f[8]; seen = true;
  }
  return seen ? { rx_bytes: rx, tx_bytes: tx } : null;
}
// Nhan tien trinh co dinh tu dong lenh: chi tra nhan, khong tra dong lenh.
export function classifyProcess(cmdline) {
  const c = String(cmdline ?? '');
  if (/cai-monitor/.test(c)) return 'CAI (trang theo dõi)';
  if (/local-task-dispatch|local-mvp|product-free-task/.test(c)) return 'CAI (làm việc)';
  if (/(^|[/\s])opencode(\s|$|\/)/.test(c)) return 'OpenCode';
  if (/freellmapi/i.test(c)) return 'FreeLLMAPI';
  return null;
}

// --- Tong hop token/model/buoc/loi tu so lieu da ghi (chi so tong hop) ---
export function summarizeUsage({ telemetryReport = null, agyLines = [], historyEntries = [], paidLines = [] } = {}) {
  const byModel = new Map();
  const bump = (model, stage, patch) => {
    const key = `${model ?? 'không rõ'}#${stage ?? 'không rõ'}`;
    const g = byModel.get(key) ?? {
      model: model ?? null, stage: stage ?? null, attempts: 0, completed: 0,
      failed: 0, tokens_in: 0, tokens_out: 0, tokens_known: false,
      duration_ms: 0, retries: 0,
    };
    for (const [k, v] of Object.entries(patch)) {
      if (k === 'tokens_known') g.tokens_known = g.tokens_known || v === true;
      else g[k] += v ?? 0;
    }
    byModel.set(key, g);
  };
  let source = 'unknown';
  const report = telemetryReport?.report ?? telemetryReport;
  if (Array.isArray(report?.by_model_stage) && report.by_model_stage.length) {
    source = 'measured';
    for (const g of report.by_model_stage) {
      bump(safeToken(g.model_id) ?? safeToken(g.provider), safeToken(g.stage), {
        attempts: num(g.attempts) ?? 0, completed: num(g.completed) ?? 0,
        failed: (num(g.failed) ?? 0) + (num(g.unknown) ?? 0) + (num(g.blocked) ?? 0),
        tokens_in: num(g.tokens_in_total) ?? 0, tokens_out: num(g.tokens_out_total) ?? 0,
        tokens_known: (g.tokens_in_total ?? 0) > 0 || (g.tokens_out_total ?? 0) > 0,
        duration_ms: num(g.duration_ms_total) ?? 0, retries: num(g.retry_total) ?? 0,
      });
    }
  }
  // Lich su viec mien phi: co model/thoi gian/trang thai, khong co token
  // (OpenCode khong khai) -> token giu 'khong do duoc', khong bia.
  let historyCount = 0;
  for (const e of Array.isArray(historyEntries) ? historyEntries : []) {
    if (!e || typeof e !== 'object') continue;
    historyCount += 1;
    bump(safeToken(e.model), 'việc miễn phí', {
      attempts: 1,
      completed: e.status === 'done_verified' ? 1 : 0,
      failed: e.status && e.status !== 'done_verified' ? 1 : 0,
      duration_ms: num(e.durationMs) ?? 0,
      retries: num(e.retries) ?? num(e.retryCount) ?? 0,
    });
  }
  if (historyCount && source === 'unknown') source = 'measured';
  // API tra phi cua nguoi dung: so token/chi phi uoc tinh da ghi san.
  let paidCostUsd = 0; let paidCalls = 0;
  for (const line of paidLines) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    paidCalls += 1;
    paidCostUsd += num(e.cost_est_usd) ?? 0;
    bump(safeToken(e.model), 'API trả phí của bạn', {
      attempts: 1, completed: 1,
      tokens_in: num(e.tokens_in) ?? 0, tokens_out: num(e.tokens_out) ?? 0,
      tokens_known: e.tokens_in != null || e.tokens_out != null,
    });
  }
  if (paidCalls && source === 'unknown') source = 'measured';
  // Cau agy: chi dem luot + thoi gian + loi, khong token.
  let agyCalls = 0; let agyErrors = 0; let agyDurationS = 0;
  for (const line of agyLines) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    agyCalls += 1;
    if (e.exit != null && e.exit !== 0) agyErrors += 1;
    agyDurationS += num(e.duration_s) ?? 0;
  }
  const rows = [...byModel.values()]
    .sort((a, b) => b.attempts - a.attempts).slice(0, 12)
    .map((g) => ({
      model: g.model, stage: g.stage, attempts: g.attempts,
      completed: g.completed, failed: g.failed, retries: g.retries,
      tokens_in: g.tokens_known ? g.tokens_in : null,
      tokens_out: g.tokens_known ? g.tokens_out : null,
      duration_ms_total: g.duration_ms,
      duration_ms_avg: g.attempts ? Math.round(g.duration_ms / g.attempts) : null,
    }));
  const totals = rows.reduce((a, g) => ({
    attempts: a.attempts + g.attempts, completed: a.completed + g.completed,
    failed: a.failed + g.failed, retries: a.retries + g.retries,
    tokens_in: a.tokens_in + (g.tokens_in ?? 0), tokens_out: a.tokens_out + (g.tokens_out ?? 0),
    tokens_known: a.tokens_known || g.tokens_in != null,
    duration_ms: a.duration_ms + g.duration_ms_total,
  }), { attempts: 0, completed: 0, failed: 0, retries: 0, tokens_in: 0, tokens_out: 0, tokens_known: false, duration_ms: 0 });
  return {
    source,
    by_model_stage: rows,
    totals: {
      attempts: totals.attempts, completed: totals.completed, failed: totals.failed,
      retries: totals.retries, duration_ms_total: totals.duration_ms,
      tokens_in: totals.tokens_known ? totals.tokens_in : null,
      tokens_out: totals.tokens_known ? totals.tokens_out : null,
    },
    agy_bridge: { calls: agyCalls, errors: agyErrors, duration_s_total: Math.round(agyDurationS) },
    user_paid: { calls: paidCalls, cost_est_usd: Math.round(paidCostUsd * 1e6) / 1e6, cost_source: paidCalls ? 'estimated' : 'unknown' },
    note: 'Token chỉ hiện khi nhà cung cấp có khai; không khai thì ghi không đo được, CAI không bịa số.',
  };
}

// --- Quet tien trinh CAI/OpenCode tren Linux (/proc, chi doc) ---
function scanProcesses(deps) {
  if (Array.isArray(deps.processes)) return deps.processes;
  const procRoot = deps.procRoot ?? '/proc';
  const out = [];
  let names = [];
  try { names = fs.readdirSync(procRoot); } catch { return out; }
  const pageSize = deps.pageSize ?? 4096;
  const ticksPerSec = deps.ticksPerSec ?? 100;
  for (const name of names) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const cmd = fs.readFileSync(path.join(procRoot, name, 'cmdline'), 'utf8').replace(/\0/g, ' ');
      const label = classifyProcess(cmd);
      if (!label) continue;
      const stat = fs.readFileSync(path.join(procRoot, name, 'stat'), 'utf8');
      const after = stat.slice(stat.lastIndexOf(')') + 2).split(/\s+/);
      // after[0]=state(field3); utime field14 -> after[11], stime -> after[12]
      const cpuMs = ((Number(after[11]) || 0) + (Number(after[12]) || 0)) * (1000 / ticksPerSec);
      let rss = null;
      try {
        const statm = fs.readFileSync(path.join(procRoot, name, 'statm'), 'utf8').trim().split(/\s+/);
        rss = (Number(statm[1]) || 0) * pageSize;
      } catch { /* khong doc duoc RAM tien trinh nay */ }
      out.push({ pid: Number(name), label, cpu_ms: cpuMs, rss_bytes: rss });
    } catch { /* tien trinh vua thoat/khong quyen: bo qua */ }
  }
  return out;
}

const readText = (deps, file) => {
  try { return (deps.readFile ?? ((p) => fs.readFileSync(p, 'utf8')))(file); } catch { return null; }
};
const readLinesTail = (deps, file, max = 2000) => {
  const text = readText(deps, file);
  if (!text) return [];
  return text.trim().split('\n').filter(Boolean).slice(-max);
};

// Trang thai mau truoc + lich su bieu do (bo nho, khong ghi dia).
const defaultState = { at: 0, cpu: null, net: null, procCpu: new Map(), history: [], cache: null, cacheAt: 0 };
export function freshResourceState() {
  return { at: 0, cpu: null, net: null, procCpu: new Map(), history: [], cache: null, cacheAt: 0 };
}

export async function collectResources(root, deps = {}) {
  const state = deps.state ?? defaultState;
  const nowMs = deps.nowMs ?? Date.now();
  const minMs = deps.sampleMinMs ?? RESOURCE_SAMPLE_MIN_MS;
  if (state.cache && nowMs - state.cacheAt < minMs && !deps.force) {
    return { ...state.cache, cached: true, cache_age_ms: nowMs - state.cacheAt };
  }
  const procRoot = deps.procRoot ?? '/proc';
  // CPU may
  const cpuNow = deps.cpuStat !== undefined ? deps.cpuStat
    : parseProcStat(readText(deps, path.join(procRoot, 'stat')));
  const cpuPercent = cpuPercentBetween(state.cpu, cpuNow);
  const cores = deps.cores ?? os.cpus().length;
  const load = deps.loadavg ?? os.loadavg();
  // RAM
  let ram = deps.meminfo !== undefined ? deps.meminfo
    : parseMeminfo(readText(deps, path.join(procRoot, 'meminfo')));
  let ramSource = ram ? 'measured' : 'unknown';
  if (!ram) {
    const total = deps.totalmem ?? os.totalmem();
    const free = deps.freemem ?? os.freemem();
    if (total > 0) {
      ram = { total_bytes: total, available_bytes: free, used_bytes: total - free };
      ramSource = 'estimated'; // freemem khong phai MemAvailable
    }
  }
  // Dia (phan vung chua thu muc CAI)
  let disk = null;
  try {
    const st = deps.statfs ? deps.statfs(root) : fs.statfsSync(root);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    if (total > 0) disk = { total_bytes: total, free_bytes: free, used_bytes: total - free };
  } catch { disk = null; }
  // Mang: toc do tu chenh lech 2 mau, mau dau chua co toc do.
  const netNow = deps.netDev !== undefined ? deps.netDev
    : parseNetDev(readText(deps, path.join(procRoot, 'net', 'dev')));
  let netRate = null;
  if (netNow && state.net && nowMs > state.at) {
    const dt = (nowMs - state.at) / 1000;
    const dRx = netNow.rx_bytes - state.net.rx_bytes;
    const dTx = netNow.tx_bytes - state.net.tx_bytes;
    if (dRx >= 0 && dTx >= 0) {
      netRate = { rx_bytes_per_s: Math.round(dRx / dt), tx_bytes_per_s: Math.round(dTx / dt) };
    }
  }
  // Tien trinh CAI/OpenCode: CPU% tu chenh lech thoi gian CPU.
  const procs = scanProcesses(deps);
  const elapsedMs = state.at ? nowMs - state.at : 0;
  const procRows = procs.map((p) => {
    const prevCpu = state.procCpu.get(p.pid);
    const cpuPct = prevCpu != null && elapsedMs > 0 && p.cpu_ms >= prevCpu
      ? Math.round(((p.cpu_ms - prevCpu) / elapsedMs) * 1000) / 10 : null;
    return { pid: p.pid, label: p.label, cpu_percent: cpuPct, rss_bytes: num(p.rss_bytes) };
  }).sort((a, b) => (b.rss_bytes ?? 0) - (a.rss_bytes ?? 0)).slice(0, 12);
  const caiRss = procRows.reduce((a, p) => a + (p.rss_bytes ?? 0), 0);
  const caiCpuKnown = procRows.some((p) => p.cpu_percent != null);
  const caiCpu = caiCpuKnown
    ? Math.round(procRows.reduce((a, p) => a + (p.cpu_percent ?? 0), 0) * 10) / 10 : null;
  // Token/model/buoc/loi/quota-han tu so lieu san co.
  const home = deps.home ?? os.homedir();
  const historyEntries = deps.historyEntries ?? (() => {
    const dirs = [deps.historyDir,
      path.join(home, '.local', 'share', 'cai'),
      path.join(home, '.local', 'state', 'cai')].filter(Boolean);
    for (const dir of dirs) {
      const text = readText(deps, path.join(dir, 'lich-su-viec.json'));
      if (!text) continue;
      try {
        const j = JSON.parse(text);
        if (Array.isArray(j?.entries)) return j.entries.slice(-200);
      } catch { /* file hong: khong do duoc tu nguon nay */ }
    }
    return [];
  })();
  const paidDirs = [deps.paidDataDir, path.join(home, '.local', 'share', 'cai')].filter(Boolean);
  let paidLines = deps.paidLines ?? [];
  if (!deps.paidLines) {
    for (const dir of paidDirs) {
      paidLines = readLinesTail(deps, path.join(dir, 'user-paid-usage.jsonl'), 500);
      if (paidLines.length) break;
    }
  }
  let telemetryReport = deps.telemetryReport ?? null;
  if (!telemetryReport && typeof deps.loadTelemetryReport === 'function') {
    try { telemetryReport = await deps.loadTelemetryReport(); } catch { telemetryReport = null; }
  }
  const usage = summarizeUsage({
    telemetryReport,
    agyLines: deps.agyLines ?? readLinesTail(deps, path.join(root, '.cai-agy', 'telemetry.jsonl'), 500),
    historyEntries,
    paidLines,
  });
  // Han danh muc dich vu da ky (ban cache tren may, neu co).
  let catalog = { source: 'unknown', expires_at: null, days_left: null };
  const catalogDirs = [deps.catalogDir, path.join(home, '.local', 'share', 'cai')].filter(Boolean);
  for (const dir of catalogDirs) {
    const text = readText(deps, path.join(dir, 'service-catalog-cache.json'));
    if (!text) continue;
    try {
      const j = JSON.parse(text);
      const exp = j?.catalog?.expires_at ?? j?.expires_at ?? null;
      const ms = exp ? Date.parse(exp) : NaN;
      if (Number.isFinite(ms)) {
        catalog = { source: 'measured', expires_at: new Date(ms).toISOString(),
          days_left: Math.floor((ms - nowMs) / 86400000) };
        break;
      }
    } catch { /* cache hong: khong do duoc */ }
  }
  const warnings = [];
  const ramPct = ram ? pct(ram.used_bytes, ram.total_bytes) : null;
  const diskPct = disk ? pct(disk.used_bytes, disk.total_bytes) : null;
  if (cpuPercent != null && cpuPercent >= 90) warnings.push('Máy đang rất bận (CPU trên 90%). Việc có thể chậm, bạn chờ một chút.');
  else if (cpuPercent != null && cpuPercent >= 75) warnings.push('Máy đang khá bận (CPU trên 75%).');
  if (ramPct != null && ramPct >= 90) warnings.push('Bộ nhớ máy gần đầy (trên 90%). Đóng bớt ứng dụng nặng giúp CAI chạy nhẹ hơn.');
  if (diskPct != null && diskPct >= 90) warnings.push('Ổ đĩa gần đầy (trên 90%). CAI cần chỗ trống để lưu kết quả và bản sao lưu.');
  if (catalog.days_left != null && catalog.days_left < 0) warnings.push('Danh mục dịch vụ miễn phí đã hết hạn ký; CAI giữ bản tốt cuối, không tự bật mục mới.');
  else if (catalog.days_left != null && catalog.days_left <= 14) warnings.push(`Danh mục dịch vụ miễn phí còn ${catalog.days_left} ngày nữa hết hạn ký.`);
  // Lich su bieu do ngan (chi mau that, giu it).
  const sample = {
    at: new Date(nowMs).toISOString(),
    cpu_percent: cpuPercent, ram_percent: ramPct,
    cai_cpu_percent: caiCpu, cai_rss_bytes: procRows.length ? caiRss : null,
    net_rx_bytes_per_s: netRate?.rx_bytes_per_s ?? null,
    net_tx_bytes_per_s: netRate?.tx_bytes_per_s ?? null,
  };
  state.history = [...state.history, sample].slice(-RESOURCE_HISTORY_MAX);
  const result = {
    ok: true,
    measured_at: new Date(nowMs).toISOString(),
    sample_interval_ms: minMs,
    cached: false, cache_age_ms: 0,
    machine: {
      cpu: { percent: cpuPercent, cores, load_1m: Math.round((load[0] ?? 0) * 100) / 100,
        source: cpuPercent != null ? 'measured' : 'unknown',
        note: cpuPercent == null ? 'Mẫu đầu tiên, chờ mẫu kế để tính phần trăm CPU.' : null },
      ram: ram ? { ...ram, used_percent: ramPct, source: ramSource }
        : { total_bytes: null, available_bytes: null, used_bytes: null, used_percent: null, source: 'unknown' },
      disk: disk ? { ...disk, used_percent: diskPct, source: 'measured' }
        : { total_bytes: null, free_bytes: null, used_bytes: null, used_percent: null, source: 'unknown' },
      network: netNow
        ? { rx_bytes_total: netNow.rx_bytes, tx_bytes_total: netNow.tx_bytes,
            rx_bytes_per_s: netRate?.rx_bytes_per_s ?? null,
            tx_bytes_per_s: netRate?.tx_bytes_per_s ?? null,
            source: netRate ? 'measured' : 'unknown',
            note: netRate ? null : 'Mẫu đầu tiên, chờ mẫu kế để tính tốc độ mạng.' }
        : { rx_bytes_total: null, tx_bytes_total: null, rx_bytes_per_s: null, tx_bytes_per_s: null, source: 'unknown' },
      uptime_s: Math.round(deps.uptime ?? os.uptime()),
    },
    cai_processes: {
      source: procRows.length ? 'measured' : 'unknown',
      note: procRows.length ? null : 'Chưa thấy tiến trình CAI/OpenCode nào đang chạy, hoặc máy không cho đọc.',
      total_cpu_percent: caiCpu,
      total_rss_bytes: procRows.length ? caiRss : null,
      rows: procRows,
    },
    usage,
    quota: {
      agy_bridge_calls: usage.agy_bridge.calls,
      catalog,
      note: 'Quota từng nhà cung cấp chỉ hiện khi có số đo thật trên máy; chưa đo được thì ghi không đo được.',
    },
    warnings,
    history: state.history,
    legend: {
      measured: 'số đo thật trên máy này',
      estimated: 'ước tính từ số đo thật',
      unknown: 'không đo được, CAI không bịa số',
    },
  };
  state.at = nowMs;
  state.cpu = cpuNow ?? state.cpu;
  state.net = netNow ?? state.net;
  state.procCpu = new Map(procs.map((p) => [p.pid, p.cpu_ms]));
  state.cache = result;
  state.cacheAt = nowMs;
  return result;
}

// --- WS969b: viec dang lam, danh sach viec, lich (Ethan bo sung) ---
// Nguon that: monitor-status.json (viec hien tai), lich su viec mien phi
// (khong hien noi dung yeu cau/ket qua), bang viec TASK-LEDGER qua view
// chi doc khi co workspace, systemd user timer cai-*, lich noi bo monitor.
// Lich cua King/Muse khong nam tren may nay: ghi khong do duoc.
export function redactWorkText(text, max = 120) {
  return String(text ?? '')
    .replace(/(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*\S+/gi, '$1=[đã che]')
    .replace(/\b(?:sk|ghp|github_pat|xox[baprs])[-_][A-Za-z0-9_-]{8,}\b/g, '[đã che]')
    .replace(/\bCANARY[-_][A-Za-z0-9_-]+\b/gi, '[đã che]')
    .replace(/\s+/g, ' ').trim().slice(0, max);
}
const TASK_GROUP = {
  running: 'running', claimed: 'running', verifying: 'running',
  created: 'waiting', ready: 'waiting', released: 'waiting', 'quota-paused': 'waiting',
  done: 'done', done_verified: 'done', verified: 'done',
  failed: 'failed', cancelled: 'failed', rejected: 'failed', partial: 'failed',
  blocked: 'failed', blocked_user_action: 'failed', blocked_external: 'failed',
  blocked_authorization: 'failed', blocked_model: 'failed', unknown: 'failed',
};
export const taskGroupOf = (state) => TASK_GROUP[String(state ?? '').toLowerCase()] ?? 'waiting';
const GROUP_LABEL = { running: 'Đang làm', waiting: 'Đang chờ', done: 'Đã xong', failed: 'Chưa xong / bị vướng' };

export function summarizeTasks({ monitorStatus = null, historyEntries = [], boardTasks = [], nowMs = Date.now() } = {}) {
  const rows = [];
  let current = null;
  if (monitorStatus && typeof monitorStatus === 'object' && monitorStatus.state) {
    const startedMs = monitorStatus.started_at ? Date.parse(monitorStatus.started_at) : NaN;
    const heartbeatMs = monitorStatus.heartbeat_at ? Date.parse(monitorStatus.heartbeat_at) : NaN;
    current = {
      name: redactWorkText(monitorStatus.task || 'Việc hiện tại'),
      state: String(monitorStatus.state),
      group_label: GROUP_LABEL[taskGroupOf(monitorStatus.state === 'idle' ? 'ready' : monitorStatus.state)],
      group: taskGroupOf(monitorStatus.state === 'idle' ? 'ready' : monitorStatus.state),
      step: redactWorkText(monitorStatus.step || '', 80) || null,
      model: safeToken(monitorStatus.model) ?? (monitorStatus.model ? redactWorkText(monitorStatus.model, 60) : null),
      worker: monitorStatus.worker ? redactWorkText(monitorStatus.worker, 60) : null,
      started_at: Number.isFinite(startedMs) ? new Date(startedMs).toISOString() : null,
      elapsed_s: Number.isFinite(startedMs) ? Math.max(0, Math.round((nowMs - startedMs) / 1000)) : null,
      heartbeat_at: Number.isFinite(heartbeatMs) ? new Date(heartbeatMs).toISOString() : null,
      heartbeat_age_s: Number.isFinite(heartbeatMs) ? Math.max(0, Math.round((nowMs - heartbeatMs) / 1000)) : null,
      percent: typeof monitorStatus.percent === 'number'
        ? Math.min(100, Math.max(0, monitorStatus.percent)) : null,
      tokens_in: num(monitorStatus.tokens_in), tokens_out: num(monitorStatus.tokens_out),
      blocker: redactWorkText(monitorStatus.blocker || '', 160) || null,
      last_error: redactWorkText(monitorStatus.last_error || '', 160) || null,
      source: 'measured',
      note: Number.isFinite(startedMs) ? null
        : 'Chưa ghi giờ bắt đầu nên không đo được đã chạy bao lâu; chỉ có nhịp tim gần nhất.',
    };
    if (monitorStatus.state === 'running' || monitorStatus.state === 'blocked') {
      rows.push({ ...current, kind: 'current', created_at: current.started_at });
    }
  }
  for (const e of Array.isArray(historyEntries) ? historyEntries : []) {
    if (!e || typeof e !== 'object') continue;
    const created = e.createdAt && Number.isFinite(Date.parse(e.createdAt))
      ? new Date(Date.parse(e.createdAt)).toISOString() : null;
    rows.push({
      kind: 'history',
      // Khong hien noi dung yeu cau/ket qua (rieng tu): chi nhan + thoi gian.
      name: 'Việc miễn phí' + (created ? ' lúc ' + created.slice(0, 16).replace('T', ' ') : ''),
      state: String(e.status ?? 'unknown'), group: taskGroupOf(e.status),
      step: null, model: safeToken(e.model), worker: null,
      created_at: created, started_at: created,
      elapsed_s: e.durationMs != null ? Math.round((num(e.durationMs) ?? 0) / 1000) : null,
      percent: e.status === 'done_verified' ? 100 : null,
      tokens_in: num(e.tokens_in), tokens_out: num(e.tokens_out),
      blocker: null, last_error: null, source: 'measured',
    });
  }
  for (const t of Array.isArray(boardTasks) ? boardTasks : []) {
    if (!t || typeof t !== 'object') continue;
    rows.push({
      kind: 'board',
      name: redactWorkText(t.title || t.description || t.task_id || 'Việc trong bảng'),
      state: String(t.state ?? 'unknown'), group: taskGroupOf(t.state),
      step: null, model: null,
      worker: t.assigned_to ? redactWorkText(t.assigned_to, 60) : (t.owner ? redactWorkText(t.owner, 60) : null),
      created_at: t.created_at && Number.isFinite(Date.parse(t.created_at))
        ? new Date(Date.parse(t.created_at)).toISOString() : null,
      started_at: null, elapsed_s: null, percent: null,
      tokens_in: null, tokens_out: null, blocker: null, last_error: null,
      priority: typeof t.priority === 'string' ? t.priority : null,
      source: 'measured',
    });
  }
  const order = { running: 0, waiting: 1, failed: 2, done: 3 };
  rows.sort((a, b) => (order[a.group] - order[b.group])
    || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const groups = { running: [], waiting: [], done: [], failed: [] };
  for (const r of rows.slice(0, 100)) groups[r.group].push({ ...r, group_label: GROUP_LABEL[r.group] });
  return {
    current,
    groups,
    counts: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])),
    total: rows.length,
  };
}

// Lich noi bo cua monitor: ghi lan chay gan nhat khi tick that chay.
export const INTERNAL_SCHEDULES = [
  { id: 'catalog-refresh', name: 'Cập nhật danh mục dịch vụ miễn phí đã ký', interval_ms: 6 * 3600e3 },
  { id: 'noreg-refresh', name: 'Kiểm tra dịch vụ miễn phí không đăng ký', interval_ms: 6 * 3600e3 },
  { id: 'lifecycle-scan', name: 'Quét vòng đời tệp (chỉ đọc)', interval_ms: 24 * 3600e3 },
];
const internalLastRun = new Map();
export function registerScheduleRun(id, atMs = Date.now()) { internalLastRun.set(id, atMs); }
export function internalScheduleRows(nowMs = Date.now(), lastRun = internalLastRun) {
  return INTERNAL_SCHEDULES.map((s) => {
    const last = lastRun.get(s.id) ?? null;
    return {
      id: s.id, name: s.name, kind: 'internal', enabled: true, can_toggle: false,
      interval_ms: s.interval_ms,
      last_at: last ? new Date(last).toISOString() : null,
      next_at: last ? new Date(last + s.interval_ms).toISOString() : null,
      last_result: last ? 'đã chạy' : 'chưa chạy từ lúc CAI mở',
      source: last ? 'measured' : 'unknown',
      note: 'Lịch trong CAI, tự chạy khi CAI đang mở; không tắt riêng ở đây.',
    };
  });
}
// systemd --user list-timers --output=json: next/last la micro giay epoch.
export function parseSystemdTimers(jsonText) {
  let arr;
  try { arr = JSON.parse(String(jsonText ?? '[]')); } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const toIso = (us) => (Number.isFinite(us) && us > 0 ? new Date(us / 1000).toISOString() : null);
  return arr
    .filter((t) => t && typeof t.unit === 'string'
      && (/^cai-/.test(t.unit) || /opencode/i.test(t.unit)))
    .slice(0, 20)
    .map((t) => ({
      id: t.unit, name: t.unit.replace(/\.timer$/, ''), kind: 'systemd',
      enabled: t.next != null && t.next > 0,
      can_toggle: /^cai-[a-z0-9@_.-]+\.timer$/.test(t.unit),
      next_at: toIso(t.next), last_at: toIso(t.last),
      activates: typeof t.activates === 'string' ? t.activates : null,
      last_result: null, source: 'measured',
    }));
}

export async function collectWork(root, deps = {}) {
  const nowMs = deps.nowMs ?? Date.now();
  const home = deps.home ?? os.homedir();
  const monitorStatus = deps.monitorStatus ?? (() => {
    const text = readText(deps, path.join(root, '.cai-agy', 'monitor-status.json'));
    try { return text ? JSON.parse(text) : null; } catch { return null; }
  })();
  let historyEntries = deps.historyEntries;
  if (!historyEntries) {
    historyEntries = [];
    const dirs = [deps.historyDir, path.join(home, '.local', 'share', 'cai'),
      path.join(home, '.local', 'state', 'cai')].filter(Boolean);
    for (const dir of dirs) {
      const text = readText(deps, path.join(dir, 'lich-su-viec.json'));
      if (!text) continue;
      try {
        const j = JSON.parse(text);
        if (Array.isArray(j?.entries)) { historyEntries = j.entries.slice(-100); break; }
      } catch { /* hong: bo qua nguon nay */ }
    }
  }
  let boardTasks = deps.boardTasks ?? null;
  let boardSource = boardTasks ? 'measured' : 'unknown';
  if (!boardTasks && typeof deps.loadBoardTasks === 'function') {
    try {
      boardTasks = await deps.loadBoardTasks();
      if (Array.isArray(boardTasks)) boardSource = 'measured';
    } catch { boardTasks = null; }
  }
  const tasks = summarizeTasks({ monitorStatus, historyEntries, boardTasks: boardTasks ?? [], nowMs });
  let timers = deps.timers ?? null;
  if (!timers && typeof deps.loadTimers === 'function') {
    try { timers = await deps.loadTimers(); } catch { timers = null; }
  }
  const schedules = [
    ...internalScheduleRows(nowMs, deps.internalLastRun),
    ...(Array.isArray(timers) ? timers : []),
  ];
  return {
    ok: true,
    measured_at: new Date(nowMs).toISOString(),
    current: tasks.current,
    tasks: { groups: tasks.groups, counts: tasks.counts, total: tasks.total },
    schedules,
    sources: {
      current: monitorStatus ? 'measured' : 'unknown',
      history: historyEntries.length ? 'measured' : 'unknown',
      board: boardSource,
      systemd_timers: Array.isArray(timers) ? 'measured' : 'unknown',
      internal: 'measured',
      king_schedules: 'unknown',
    },
    note: 'Lịch của King/Muse không nằm trên máy này nên CAI không đo được ở đây. '
      + 'Danh sách việc không hiện nội dung yêu cầu/kết quả riêng, chỉ tên việc, trạng thái, model và thời gian.',
  };
}
