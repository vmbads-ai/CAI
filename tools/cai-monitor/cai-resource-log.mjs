#!/usr/bin/env node
// WS1049: log tai nguyen nhe theo tung muc/tac vu de toi uu tu so lieu that.
// Bo sung (khong trung) WS969 /api/resources: WS969 do hien tai + tong token
// trong bo nho; module nay ghi ben mot dong so lieu moi tac vu (chi so,
// nhan muc co dinh, khong noi dung rieng/secret/duong dan/dong lenh),
// xoay vong gioi han dung luong, tong hop muc ton nhat + goi y tu so do.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const RESOURCE_LOG_FILE = 'tai-nguyen-tac-vu.jsonl';
export const RESOURCE_LOG_MAX_BYTES = 1024 * 1024; // 1 MiB/file
export const RESOURCE_LOG_KEEP = 3; // file hien tai + .1 + .2 => toi da ~3 MiB
export const RESOURCE_LOG_READ_MAX = 2000; // dong doc toi da khi tong hop

// Nhan muc co dinh: route/tac vu -> ten hien thi binh dan. Khong lay
// chu tu nguoi dung lam nhan (tranh lo noi dung rieng vao log).
export const RESOURCE_ITEMS = {
  'tro-chuyen': 'Trò chuyện',
  'viec-mien-phi': 'Việc miễn phí',
  'nghien-cuu': 'Nghiên cứu web',
  'dich': 'Dịch đoạn ngắn',
  'nghe-truyen': 'Nghe truyện',
  'them-truyen': 'Thêm truyện',
  'giong-noi': 'Giọng nói',
  'tai-nguyen': 'Đo tài nguyên máy',
  'doc-chu-anh': 'Đọc chữ trong ảnh',
  'khac': 'Việc khác trong CAI',
};
const OUTCOMES = new Set(['ok', 'error', 'retry-ok', 'cancelled', 'unknown']);
const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const numOrNull = (v) => (v == null ? null : num(v));

// Loc mot ban ghi: chi truong so + nhan muc co dinh + ket qua co dinh.
// Moi truong la (noi dung, duong dan, key...) bi bo thang.
export function sanitizeResourceEntry(input = {}, nowMs = Date.now()) {
  const item = Object.hasOwn(RESOURCE_ITEMS, input.item) ? input.item : 'khac';
  const duration = num(input.duration_ms) ?? 0;
  const cpuMs = numOrNull(input.cpu_ms);
  return {
    v: 1,
    at: new Date(nowMs).toISOString(),
    item,
    outcome: OUTCOMES.has(input.outcome) ? input.outcome : 'unknown',
    duration_ms: duration,
    cpu_ms: cpuMs,
    cpu_percent_avg: cpuMs != null && duration > 0
      ? Math.round((cpuMs / duration) * 1000) / 10 : null,
    rss_peak_bytes: numOrNull(input.rss_peak_bytes),
    rss_avg_bytes: numOrNull(input.rss_avg_bytes),
    disk_read_ops: numOrNull(input.disk_read_ops),
    disk_write_ops: numOrNull(input.disk_write_ops),
    net_rx_bytes: numOrNull(input.net_rx_bytes),
    net_tx_bytes: numOrNull(input.net_tx_bytes),
    tokens_in: numOrNull(input.tokens_in),
    tokens_out: numOrNull(input.tokens_out),
    quota_calls: numOrNull(input.quota_calls),
    steps: numOrNull(input.steps),
    retries: num(input.retries) ?? 0,
    errors: num(input.errors) ?? 0,
  };
}

export function resourceLogPath(home) {
  return path.join(home, '.local', 'share', 'cai', RESOURCE_LOG_FILE);
}

// Xoay vong: file dat tran -> .1, .1 -> .2, xoa .2 cu. Tong dung luong
// bi chan cung boi maxBytes * keep, khong phinh theo thoi gian dung.
export function rotateResourceLog(file, { maxBytes = RESOURCE_LOG_MAX_BYTES, keep = RESOURCE_LOG_KEEP } = {}) {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return false; }
  if (size < maxBytes) return false;
  for (let i = keep - 1; i >= 1; i -= 1) {
    const src = i === 1 ? file : `${file}.${i - 1}`;
    const dst = `${file}.${i}`;
    try { fs.rmSync(dst, { force: true }); fs.renameSync(src, dst); } catch { /* thieu file cu: bo qua */ }
  }
  return true;
}

// Ghi mot dong; loi ghi (dia day/quyen) khong duoc lam hong tac vu chinh.
export function appendResourceEntry(file, input, opts = {}) {
  try {
    const entry = sanitizeResourceEntry(input, opts.nowMs ?? Date.now());
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    rotateResourceLog(file, opts);
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  } catch { return null; }
}

// Doc duoi log (ca file xoay vong, cu -> moi), chan so dong + bo dong hong.
export function readResourceEntries(file, { max = RESOURCE_LOG_READ_MAX } = {}) {
  const out = [];
  for (const f of [`${file}.2`, `${file}.1`, file]) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (e && typeof e === 'object' && Object.hasOwn(RESOURCE_ITEMS, e.item)) out.push(e);
      } catch { /* dong hong: bo, khong lam hong tong hop */ }
    }
  }
  return out.slice(-max);
}

const avg = (sum, n) => (n ? Math.round(sum / n) : null);

// Tong hop theo muc + goi y toi uu chi khi so lieu that vuot nguong
// va du mau (>=3 luot, tru dinh RAM rat cao thi 1 luot cung bao).
export function summarizeResourceLog(entries = []) {
  const byItem = new Map();
  for (const e of entries) {
    if (!e || !Object.hasOwn(RESOURCE_ITEMS, e.item)) continue;
    const g = byItem.get(e.item) ?? {
      item: e.item, label: RESOURCE_ITEMS[e.item], runs: 0, errors: 0,
      retries: 0, duration_ms_total: 0, cpu_ms_total: 0, cpu_known: 0,
      rss_peak_bytes: null, rss_avg_sum: 0, rss_avg_n: 0,
      disk_read_ops: 0, disk_write_ops: 0, net_rx_bytes: 0, net_tx_bytes: 0,
      net_known: 0, tokens_in: 0, tokens_out: 0, tokens_known: false,
      quota_calls: 0, steps: 0,
    };
    g.runs += 1;
    g.errors += num(e.errors) ?? (e.outcome === 'error' ? 1 : 0);
    g.retries += num(e.retries) ?? 0;
    g.duration_ms_total += num(e.duration_ms) ?? 0;
    if (e.cpu_ms != null) { g.cpu_ms_total += num(e.cpu_ms) ?? 0; g.cpu_known += 1; }
    if (e.rss_peak_bytes != null) g.rss_peak_bytes = Math.max(g.rss_peak_bytes ?? 0, num(e.rss_peak_bytes) ?? 0);
    if (e.rss_avg_bytes != null) { g.rss_avg_sum += num(e.rss_avg_bytes) ?? 0; g.rss_avg_n += 1; }
    g.disk_read_ops += num(e.disk_read_ops) ?? 0;
    g.disk_write_ops += num(e.disk_write_ops) ?? 0;
    if (e.net_rx_bytes != null || e.net_tx_bytes != null) {
      g.net_rx_bytes += num(e.net_rx_bytes) ?? 0;
      g.net_tx_bytes += num(e.net_tx_bytes) ?? 0;
      g.net_known += 1;
    }
    if (e.tokens_in != null || e.tokens_out != null) {
      g.tokens_in += num(e.tokens_in) ?? 0;
      g.tokens_out += num(e.tokens_out) ?? 0;
      g.tokens_known = true;
    }
    g.quota_calls += num(e.quota_calls) ?? 0;
    g.steps += num(e.steps) ?? 0;
    byItem.set(e.item, g);
  }
  const rows = [...byItem.values()].map((g) => ({
    item: g.item, label: g.label, runs: g.runs, errors: g.errors,
    retries: g.retries,
    duration_ms_total: g.duration_ms_total,
    duration_ms_avg: avg(g.duration_ms_total, g.runs),
    cpu_ms_total: g.cpu_known ? g.cpu_ms_total : null,
    cpu_percent_avg: g.cpu_known && g.duration_ms_total > 0
      ? Math.round((g.cpu_ms_total / g.duration_ms_total) * 1000) / 10 : null,
    rss_peak_bytes: g.rss_peak_bytes,
    rss_avg_bytes: avg(g.rss_avg_sum, g.rss_avg_n),
    disk_read_ops: g.disk_read_ops, disk_write_ops: g.disk_write_ops,
    net_rx_bytes: g.net_known ? g.net_rx_bytes : null,
    net_tx_bytes: g.net_known ? g.net_tx_bytes : null,
    tokens_in: g.tokens_known ? g.tokens_in : null,
    tokens_out: g.tokens_known ? g.tokens_out : null,
    quota_calls: g.quota_calls, steps: g.steps,
  })).sort((a, b) => (b.cpu_ms_total ?? 0) - (a.cpu_ms_total ?? 0)
    || b.duration_ms_total - a.duration_ms_total);
  const suggestions = [];
  for (const r of rows) {
    if (r.rss_peak_bytes != null && r.rss_peak_bytes >= 256 * 1024 * 1024) {
      suggestions.push(`${r.label}: bộ nhớ đỉnh ${Math.round(r.rss_peak_bytes / 1048576)} MB — nên chia nhỏ/tải theo lát để nhẹ máy.`);
    }
    if (r.runs >= 3 && r.retries >= r.runs) {
      suggestions.push(`${r.label}: thử lại ${r.retries} lần/${r.runs} lượt — nên kiểm tra nguyên nhân lỗi trước khi thử lại.`);
    }
    if (r.runs >= 3 && r.errors / r.runs >= 0.34) {
      suggestions.push(`${r.label}: lỗi ${r.errors}/${r.runs} lượt — ưu tiên sửa lỗi này trước khi tối ưu tốc độ.`);
    }
    if (r.runs >= 3 && r.cpu_percent_avg != null && r.cpu_percent_avg >= 80 && (r.duration_ms_avg ?? 0) >= 500) { // tac vu vai ms: CPU tien trinh dung chung lam % vuot 100, khong goi y sai
      suggestions.push(`${r.label}: CPU trung bình ${r.cpu_percent_avg}% thời gian chạy — cân nhắc giảm việc lặp hoặc chạy nền nhẹ hơn.`);
    }
    if (r.runs >= 3 && r.duration_ms_avg != null && r.duration_ms_avg >= 60000) {
      suggestions.push(`${r.label}: trung bình ${Math.round(r.duration_ms_avg / 1000)} giây/lượt — cân nhắc chia bước hoặc cho chạy nền kèm tiến trình.`);
    }
    if ((r.tokens_in ?? 0) + (r.tokens_out ?? 0) >= 100000) {
      suggestions.push(`${r.label}: đã dùng ${(r.tokens_in ?? 0) + (r.tokens_out ?? 0)} lượng chữ — cân nhắc gói tin ngắn hơn hoặc model nhẹ hơn.`);
    }
  }
  return {
    source: rows.length ? 'measured' : 'unknown',
    note: rows.length
      ? 'Số đo thật theo từng mục trên máy này; chỉ ghi số, không ghi nội dung riêng.'
      : 'Chưa có lượt nào được ghi; CAI sẽ ghi khi bạn dùng các mục, không bịa số.',
    total_runs: rows.reduce((a, r) => a + r.runs, 0),
    by_item: rows,
    suggestions: suggestions.slice(0, 8),
  };
}

// Do quanh mot tac vu trong tien trinh nay: thoi gian, CPU tien trinh,
// RAM dinh/trung binh (mau thua 500ms, timer unref), thao tac dia
// (fsRead/fsWrite cua Node la so thao tac, khong phai byte), mang toan
// may tu /proc/net/dev (ghi ro la toan may, khong phai rieng tac vu).
function netTotals(procRoot = '/proc') {
  try {
    const text = fs.readFileSync(path.join(procRoot, 'net', 'dev'), 'utf8');
    let rx = 0; let tx = 0; let seen = false;
    for (const line of text.split('\n').slice(2)) {
      const m = /^\s*([^:]+):\s*(.*)$/.exec(line);
      if (!m || m[1].trim() === 'lo') continue;
      const f = m[2].trim().split(/\s+/).map(Number);
      if (f.length < 9 || !Number.isFinite(f[0]) || !Number.isFinite(f[8])) continue;
      rx += f[0]; tx += f[8]; seen = true;
    }
    return seen ? { rx, tx } : null;
  } catch { return null; }
}

export function startResourceMeasure(item, opts = {}) {
  const t0 = Date.now();
  const cpu0 = process.cpuUsage();
  const ru0 = process.resourceUsage?.() ?? null;
  const net0 = opts.net === false ? null : netTotals(opts.procRoot);
  let rssPeak = process.memoryUsage().rss;
  let rssSum = rssPeak; let rssN = 1;
  const timer = setInterval(() => {
    const rss = process.memoryUsage().rss;
    rssPeak = Math.max(rssPeak, rss); rssSum += rss; rssN += 1;
  }, opts.sampleMs ?? 500);
  timer.unref?.();
  return {
    finish(extra = {}) {
      clearInterval(timer);
      const rss = process.memoryUsage().rss;
      rssPeak = Math.max(rssPeak, rss); rssSum += rss; rssN += 1;
      const cpu = process.cpuUsage(cpu0);
      const ru = process.resourceUsage?.() ?? null;
      const net1 = net0 ? netTotals(opts.procRoot) : null;
      return sanitizeResourceEntry({
        item,
        outcome: extra.outcome ?? 'ok',
        duration_ms: Date.now() - t0,
        cpu_ms: (cpu.user + cpu.system) / 1000,
        rss_peak_bytes: rssPeak,
        rss_avg_bytes: rssSum / rssN,
        disk_read_ops: ru && ru0 ? Math.max(0, ru.fsRead - ru0.fsRead) : null,
        disk_write_ops: ru && ru0 ? Math.max(0, ru.fsWrite - ru0.fsWrite) : null,
        net_rx_bytes: net0 && net1 ? Math.max(0, net1.rx - net0.rx) : null,
        net_tx_bytes: net0 && net1 ? Math.max(0, net1.tx - net0.tx) : null,
        tokens_in: extra.tokens_in ?? null,
        tokens_out: extra.tokens_out ?? null,
        quota_calls: extra.quota_calls ?? null,
        steps: extra.steps ?? null,
        retries: extra.retries ?? 0,
        errors: extra.errors ?? (extra.outcome === 'error' ? 1 : 0),
      });
    },
  };
}

export async function measureResourceTask(item, fn, { logFile = null, ...opts } = {}) {
  const m = startResourceMeasure(item, opts);
  try {
    const result = await fn();
    const meta = (result && typeof result === 'object' && result.__resource) || {};
    const entry = m.finish({ outcome: 'ok', ...meta });
    if (logFile) appendResourceEntry(logFile, entry);
    return { result, entry };
  } catch (err) {
    const entry = m.finish({ outcome: 'error', errors: 1 });
    if (logFile) appendResourceEntry(logFile, entry);
    throw err;
  }
}

export const defaultResourceLogFile = (home = os.homedir()) => resourceLogPath(home);
