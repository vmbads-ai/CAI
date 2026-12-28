#!/usr/bin/env node
// CAI monitor boot nhanh (WS849): chi node:net o duong khoi dong, nghe ngay
// duoi CPUQuota 10% (do that: node+http listen 2,2-2,8s, net-only
// 1,06-1,86s, monitor day du 3,4-5,8s truoc WS849). Core monitor nap
// o nen; trong luc cho: trang chu tra trang "dang khoi dong" tu tai
// lai, /api/machine tra cache ben kem tuoi that, request khac xep hang
// nguyen ven (ke ca body) roi giao cho core xu ly nhu cu. Khong nang
// quota, khong doi semantics API, loopback-only nhu core.
import net from 'node:net';

const LOADING_HTML = '<!doctype html><html lang="vi"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + '<meta http-equiv="refresh" content="1"><title>CAI — Đang khởi động</title></head>'
  + '<body style="font-family:system-ui;margin:2rem"><h1>CAI đang khởi động…</h1>'
  + '<p>Bạn chờ ít giây, trang này tự mở lại khi CAI sẵn sàng. Máy của bạn không bị đụng gì cả.</p>'
  + '</body></html>';

// Cache ben chan doan may (WS849): cung dinh dang file ma
// product-machine-operator ghi (~/.cache/cai/machine-diagnosis.json).
// Doc o day de request dau sau restart khong phai cho nap module nang;
// tuoi that ghi ro trong cacheAgeMs + notice, khong gia la so moi.
export async function readBootMachineCache(home) {
  try {
    // fs nap lazy chi khi co request machine truoc luc core san sang,
    // khong ton CPU boot (do that moi import builtin them ~10-50ms CPU,
    // duoi quota 10% thanh hang tram ms den giay).
    const fs = await import('node:fs');
    const raw = JSON.parse(fs.readFileSync(
      String(home) + '/.cache/cai/machine-diagnosis.json', 'utf8'));
    if (!raw || typeof raw.at !== 'number' || !raw.result || raw.result.ok !== true
      || !Array.isArray(raw.result.findings) || !raw.result.probes
      || typeof raw.result.probes !== 'object') return null;
    const ageMs = Math.max(0, Date.now() - raw.at);
    return { ...raw.result, cached: true, cacheAgeMs: ageMs, ms: 0,
      notice: raw.result.notice + ' Số đo cách đây ' + Math.round(ageMs / 1000)
        + ' giây, CAI đang làm mới nền — bấm lại sau ít giây để xem số mới nhất.' };
  } catch { return null; }
}

// WS964 Docker: mac dinh chi nghe loopback nhu cu. Trong container phai
// nghe 0.0.0.0 thi cong moi ra duoc may chu, nhung compose chi mo cong o
// 127.0.0.1 cua may chu va cong Host/Origin loopback van chan yeu cau la.
export function monitorListenHost(env = process.env) {
  const h = String(env.CAI_MONITOR_HOST ?? '');
  return ['127.0.0.1', '0.0.0.0', '::1', '::'].includes(h) ? h : '127.0.0.1';
}

// WS1054: monitor kiem thu cach ly (cong khac cong chinh 49380) tu tat
// sau 10 phut khong ai goi, tranh mo coi an RAM (do that 28/12: 6 monitor
// mo coi ~421MB). Monitor chinh khong bao gio tu tat. Dat rieng
// CAI_MONITOR_IDLE_EXIT_MS (>=1000) de ghi de; 0 = tat co che nay.
export function monitorIdleExitMs(env = process.env, port = 49380) {
  const raw = env.CAI_MONITOR_IDLE_EXIT_MS;
  if (raw !== undefined && raw !== '') {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : 0;
  }
  return Number(port) === 49380 ? 0 : 600000;
}

function sendRaw(socket, status, contentType, body) {
  const buf = Buffer.from(body, 'utf8');
  socket.end('HTTP/1.1 ' + status + '\r\ncontent-type: ' + contentType
    + '\r\ncontent-length: ' + buf.length + '\r\nconnection: close\r\n\r\n' + body);
}

export function createBootServer({ root, home, prewarm = true, coreLoader = null, coreLoadDelayMs = 100 } = {}) {
  const deskHome = home ?? process.env.HOME ?? process.env.USERPROFILE ?? root; // WS886: Windows khong co HOME; giu boot chi node:net
  let core = null;
  let coreError = null;
  const pending = new Map(); // socket -> chunk da doc (null neu chua gui gi)
  const loadCore = coreLoader ?? (() => import('./cai-monitor.mjs'));
  const ready = (async () => {
    // Cho listen + request dau (trang cho/cache) xong truoc khi nap core
    // nang tranh quota CPU.
    await new Promise((r) => setTimeout(r, coreLoadDelayMs));
    const m = await loadCore();
    core = m.createMonitorServer(root, { prewarm });
    for (const [socket, buf] of pending) {
      if (socket.destroyed) continue;
      if (buf?.length) socket.unshift(buf);
      core.emit('connection', socket);
    }
    pending.clear();
    return core;
  })().catch((e) => {
    coreError = e;
    for (const [socket] of pending) {
      if (!socket.destroyed) {
        sendRaw(socket, '500 Internal Server Error', 'application/json',
          JSON.stringify({ ok: false, reason: 'MONITOR_CORE_FAILED', notice: 'CAI chưa khởi động được, máy vẫn nguyên. Bạn bấm Cần giúp đỡ giúp CAI.' }));
      }
    }
    pending.clear();
    return null;
  });

  const server = net.createServer((socket) => {
    socket.on('error', () => { pending.delete(socket); });
    // WS855: hang doi truoc core co tran + han cho, socket im lang
    // (slow-loris) khong giu cho vo han trong luc khoi dong.
    if (!core && pending.size >= 64) { socket.destroy(); return; }
    socket.setTimeout(30000, () => { if (!core) { pending.delete(socket); socket.destroy(); } });
    if (core) { core.emit('connection', socket); return; }
    if (coreError) {
      sendRaw(socket, '500 Internal Server Error', 'application/json',
        JSON.stringify({ ok: false, reason: 'MONITOR_CORE_FAILED', notice: 'CAI chưa khởi động được, máy vẫn nguyên. Bạn bấm Cần giúp đỡ giúp CAI.' }));
      return;
    }
    pending.set(socket, null);
    socket.once('data', (chunk) => {
      if (core) { pending.delete(socket); socket.unshift(chunk); core.emit('connection', socket); return; }
      if (coreError) { pending.delete(socket); socket.destroy(); return; }
      const headText = chunk.toString('latin1');
      const line = headText.split('\r\n')[0] ?? '';
      const match = /^(GET|HEAD) (\S+) HTTP\//.exec(line);
      const addr = socket.remoteAddress ?? '';
      // WS855: loopback that + Host loopback ngay o boot (trang cho/cache
      // may tra truoc core, DNS rebinding khong doc duoc cua so khoi dong;
      // request xep hang van qua cong chung cua core nhu cu).
      const hostLine = /^host:\s*(\S+)\s*$/im.exec(headText)?.[1] ?? '';
      const local = /^(127\.|::1$|::ffff:127\.)/.test(addr)
        && /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(hostLine);
      if (match && local && (match[2] === '/' || match[2] === '/bat-dau')) {
        pending.delete(socket);
        sendRaw(socket, '200 OK', 'text/html; charset=utf-8', LOADING_HTML);
        return;
      }
      if (match && local && match[1] === 'GET' && match[2] === '/api/machine') {
        pending.set(socket, chunk);
        readBootMachineCache(deskHome).then((cached) => {
          if (!cached || socket.destroyed || !pending.has(socket)) return;
          pending.delete(socket);
          sendRaw(socket, '200 OK', 'application/json', JSON.stringify(cached));
        }).catch(() => {});
        return;
      }
      // Request khac: giu nguyen chunk (ke ca body POST) cho core.
      pending.set(socket, chunk);
    });
  });
  server.caiReady = ready;
  return server;
}

if ((process.argv[1] ?? '').endsWith('cai-monitor-boot.mjs')) {
  const root = process.env.CAI_ROOT ?? process.cwd();
  // WS961 P1: --help truoc day mo luon may chu.
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log([
      'CAI — cách dùng:',
      '  npm run cai:start     Mở CAI trên máy này rồi vào http://127.0.0.1:49380/bat-dau',
      '  npm run cai:app       Mở ứng dụng CAI (khuyên dùng)',
      '  node tools/cai-monitor/cai-monitor-boot.mjs --json   Xem trạng thái, không mở máy chủ',
      '  node tools/cai-monitor/cai-monitor-boot.mjs --help   Xem hướng dẫn này, không mở máy chủ',
    ].join('\n'));
  } else
  if (process.argv.includes('--json')) {
    const m = await import('./cai-monitor.mjs');
    console.log(JSON.stringify(await m.collectStatus(root), null, 2));
  } else {
    const port = Number(process.env.CAI_MONITOR_PORT ?? 49380);
    const server = createBootServer({ root });
    server.on('error', (err) => {
      // WS882: tu khoi dong + service cung mo, hoac mo hai lan: ban
      // dang chay giu cong, ban sau thoat sach bang loi thuong,
      // khong stack trace lam nguoi moi so, khong chay trung.
      if (err?.code === 'EADDRINUSE') {
        console.log('CAI đã chạy rồi trên máy này (http://127.0.0.1:' + port
          + '/bat-dau). Bản mở thêm này tự động dừng, không chạy trùng.');
        process.exit(0);
      }
      console.error('CAI chưa mở được trên máy này: ' + (err?.message ?? err));
      process.exit(1);
    });
    server.listen(port, monitorListenHost(), () =>
      console.log('CAI Monitor: http://127.0.0.1:' + port + '/bat-dau'));
    const idleExitMs = monitorIdleExitMs(process.env, port);
    if (idleExitMs > 0) {
      let lastSeen = Date.now();
      server.on('connection', () => { lastSeen = Date.now(); });
      const timer = setInterval(() => {
        if (Date.now() - lastSeen >= idleExitMs) {
          console.log('CAI Monitor kiem thu tu tat sau ' + Math.round(idleExitMs / 1000) + ' giay khong ai goi.');
          process.exit(0);
        }
      }, Math.min(30000, Math.max(250, Math.floor(idleExitMs / 2))));
      timer.unref?.();
    }
  }
}
