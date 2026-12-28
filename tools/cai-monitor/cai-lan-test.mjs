#!/usr/bin/env node
// WS1037: cong test LAN tam thoi cho dien thoai cung Wi-Fi (Ethan xac nhan
// 2026-12-28). Monitor chinh VAN loopback 127.0.0.1; cong nay la proxy rieng:
// - chi bind 1 dia chi LAN rieng (RFC1918), tu choi IP cong/loopback/CGNAT
//   (Tailscale 100.64/10 khong phai LAN), khong port-forward/Internet;
// - ma vao dung 1 lan (QR chua URL+ma), doi lay cookie HttpOnly, sai ma
//   5 lan khoa 5 phut, ma chi luu dang bam SHA-256, khong ghi log;
// - tu tat sau toi da 60 phut (mac dinh 60), het han tra 410 va dong cong;
// - quyen test gioi han: xem giao dien + chat/giong/vi tri truyen; chan
//   key/paid/sentry/cai dat nhay cam/xoa lich su/dieu khien may/cai dat them.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import crypto from 'node:crypto';

export const LAN_TEST_MAX_MINUTES = 60;
const BLOCK_ALWAYS = [
  '/api/key-entry', '/api/user-paid', '/api/sentry', '/api/desktop-summon',
  '/api/launcher', '/api/extension', '/api/history/delete',
  '/api/schedules/toggle', '/api/machine/drill', '/api/drill',
  '/api/recovery-drill', '/api/linux-beta',
  '/api/voice-native/vieneu-download', '/api/voice-native/vieneu-delete',
  '/api/voice-native/enroll-speaker', '/api/voice-native/forget-speaker',
  '/api/voice-native/wake',
];
const ALLOW_POST = new Set([
  '/api/free-task', '/api/work', '/api/research', '/api/translate',
  '/api/bug-report', '/api/error-capture',
  '/api/voice-native/speak', '/api/voice-native/speak-stream',
  '/api/voice-native/tts-online', '/api/voice-native/transcribe',
  '/api/voice-native/story-cast', '/api/voice-native/story-position',
  '/api/voice-native/story-import', '/api/voice-native/story-library',
  '/api/voice-native/story-report',
]);

export function isPrivateLanIp(ip) {
  const s = String(ip ?? '').replace(/^::ffff:/i, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((x) => Number(x) > 255)) return false;
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function isLoopback(ip) {
  const s = String(ip ?? '').replace(/^::ffff:/i, '');
  return s === '::1' || /^127\./.test(s);
}
export function lanTestRouteAllowed(method, pathname) {
  const p = String(pathname ?? '');
  if (BLOCK_ALWAYS.some((b) => p === b || p.startsWith(b + '/'))) return false;
  if (method === 'GET' || method === 'HEAD') return true;
  return ALLOW_POST.has(p);
}
// WS1044: firewalld (zone public) chi mo ssh + mot so cong; cong khac bi
// REJECT 'No route to host' du dang nghe — dien thoai khong vao duoc ma
// curl tren may van 200. Doc zone file de canh bao truoc khi cap QR.
export function parseFirewalldAllowedPorts(xml) {
  const ports = new Set();
  for (const m of String(xml ?? '').matchAll(/<port\s+port="(\d+)"\s+protocol="tcp"/g))
    ports.add(Number(m[1]));
  if (/<service\s+name="ssh"/.test(String(xml ?? ''))) ports.add(22);
  if (/<service\s+name="https"/.test(String(xml ?? ''))) ports.add(443);
  if (/<service\s+name="http"/.test(String(xml ?? ''))) ports.add(80);
  return ports;
}
export function lanCookieHeader(token, maxAge, secure) {
  // WS1045: SameSite=Lax (khong phai Strict). Quet QR mo trinh duyet tu
  // app khac = dieu huong top-level cross-site; cookie Strict vua dat bi
  // giu lai tren chuoi redirect nen /bat-dau tra 401 du ma dung (log that
  // dien thoai Ethan 2026-12-28: /__lan/vao 303 -> /bat-dau 401). Lax van
  // chan cookie tren POST cross-site, chi cho top-level GET.
  return `cai_lan=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`
    + (secure ? '; Secure' : '');
}
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest();
function safeEq(a, b) { return a.length === b.length && crypto.timingSafeEqual(a, b); }

const page = (title, body) => '<!doctype html><html lang="vi"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1">'
  + `<title>${title}</title></head><body style="font-family:system-ui;margin:2rem;line-height:1.5">`
  + `<h1>${title}</h1>${body}</body></html>`;
// WS1045: khong o nhap ma — quet QR (URL da chua ma) la tu vao.
const ENTRY_FORM = page('CAI — Quét mã QR để vào',
  '<p>Đây là cổng test tạm thời trên mạng Wi-Fi nhà. '
  + 'Quét mã QR được cấp trên máy tính là vào thẳng CAI, không cần nhập mã.</p>');

export function createLanTestServer({
  code = null, codeHash = null, ttlMs = LAN_TEST_MAX_MINUTES * 60000,
  upstreamPort = 49380, now = () => Date.now(), onExpire = null,
  tls = null, onRequest = null, upstreamTimeoutMs = 120000,
} = {}) {
  // WS1046: giu ket noi toi monitor de gui nhieu phan truyen + hoi
  // tien trinh khong phai mo ket noi moi lien tuc.
  const upstreamAgent = new http.Agent({ keepAlive: true, maxSockets: 8 });
  const hash = codeHash ? Buffer.from(codeHash, 'hex') : (code ? sha256(code) : null);
  if (!hash || hash.length !== 32) throw new Error('LAN_TEST_CODE_REQUIRED');
  const startedAt = now();
  const expiresAt = startedAt + Math.min(ttlMs, LAN_TEST_MAX_MINUTES * 60000);
  let codeUsed = false;
  let fails = 0;
  let lockUntil = 0;
  // WS1045: phien 'cho' (da quet QR, cookie chua duoc trinh duyet gui lai)
  // va phien 'da vao'. Ma mot lan CHI tieu khi co yeu cau dau tien mang
  // cookie hop le (vao thanh cong); cookie bi mat thi quet lai QR van
  // duoc, khong phai xin ma moi. Khi mot phien vao thanh cong, cac phien
  // cho khac bi huy de ma khong mo duoc phien thu hai.
  const sessions = new Map(); // sha256(cookie token) hex -> { confirmed }
  let expireTimer = null;

  const handler = (req, res) => {
    // WS1044: log an toan de biet dien thoai co goi toi khong — chi
    // thoi gian/IP/duong dan (KHONG query chua ma, khong cookie).
    res.on('finish', () => {
      try {
        const pathname = new URL(req.url ?? '/', 'http://lan').pathname;
        onRequest?.({ at: new Date(now()).toISOString(),
          remote: req.socket.remoteAddress ?? '', method: req.method,
          pathname, status: res.statusCode });
      } catch { /* log khong duoc lam hong cong */ }
    });
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store',
        'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra });
      res.end(body);
    };
    const json = (status, obj) => send(status, 'application/json', JSON.stringify(obj));
    const remote = req.socket.remoteAddress ?? '';
    if (!isPrivateLanIp(remote) && !isLoopback(remote)) {
      return json(403, { ok: false, reason: 'LAN_ONLY',
        notice: 'Cổng test này chỉ nhận máy trong mạng Wi-Fi nhà.' });
    }
    if (now() >= expiresAt) {
      json(410, { ok: false, reason: 'LAN_TEST_EXPIRED',
        notice: 'Cổng test đã hết hạn và tự tắt. Muốn test tiếp thì mở lại trên máy tính.' });
      setImmediate(() => { server.close(); onExpire?.(); });
      return;
    }
    let url;
    try { url = new URL(req.url ?? '/', 'http://lan'); } catch { return json(400, { ok: false }); }

    if (url.pathname === '/__lan' || url.pathname === '/__lan/') {
      return send(200, 'text/html; charset=utf-8', ENTRY_FORM);
    }
    if (url.pathname === '/__lan/vao') {
      if (now() < lockUntil) {
        return send(429, 'text/html; charset=utf-8', page('CAI — Tạm khóa',
          '<p>Nhập sai mã nhiều lần. Chờ ít phút rồi thử lại.</p>'));
      }
      const given = url.searchParams.get('ma') ?? '';
      if (codeUsed || !given || !safeEq(sha256(given), hash)) {
        fails += 1;
        if (fails >= 5) { lockUntil = now() + 5 * 60000; fails = 0; }
        return send(401, 'text/html; charset=utf-8', page('CAI — Mã không đúng',
          '<p>Mã sai hoặc đã vào thành công rồi (mỗi mã chỉ vào một lần). '
          + 'Quét mã QR mới được cấp trên máy tính giúp CAI.</p>'));
      }
      // Chua tieu ma: chi tao phien cho, tieu khi vao thanh cong (duoi).
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(sha256(token).toString('hex'), { confirmed: false });
      const maxAge = Math.max(1, Math.floor((expiresAt - now()) / 1000));
      return send(303, 'text/html; charset=utf-8', page('CAI — Đang vào…',
        '<p><a href="/bat-dau">Vào CAI</a></p>'), {
        location: '/bat-dau',
        'set-cookie': lanCookieHeader(token, maxAge, Boolean(tls)),
      });
    }

    const cookie = /(?:^|;\s*)cai_lan=([0-9a-f]{64})/.exec(req.headers.cookie ?? '')?.[1];
    const session = cookie ? sessions.get(sha256(cookie).toString('hex')) : null;
    if (!session) {
      return send(401, 'text/html; charset=utf-8', ENTRY_FORM);
    }
    if (!session.confirmed) {
      // Vao thanh cong lan dau: gio moi tieu ma mot lan + huy phien cho khac.
      session.confirmed = true;
      codeUsed = true;
      for (const [k, v] of sessions) if (!v.confirmed) sessions.delete(k);
    }
    if (!lanTestRouteAllowed(req.method, url.pathname)) {
      return json(403, { ok: false, reason: 'LAN_TEST_LIMITED',
        notice: 'Cổng test điện thoại không mở phần này (key/cài đặt/xóa/điều khiển máy). '
          + 'Phần đó làm trên máy tính giúp CAI.' });
    }
    // WS1043: dien thoai duoc them/mo truyen, nhung xoa sach van chi tren
    // may tinh. Doc body story-library (tran 13MB) de chan action delete.
    if (req.method === 'POST' && url.pathname === '/api/voice-native/story-library') {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size <= 13 * 1024 * 1024) chunks.push(c); });
      req.on('end', () => {
        let action = '';
        try { action = String(JSON.parse(Buffer.concat(chunks).toString('utf8')).action ?? ''); } catch { /* monitor tu bao loi */ }
        if (action === 'delete') {
          return json(403, { ok: false, reason: 'LAN_TEST_LIMITED',
            notice: 'Xóa truyện làm trên máy tính giúp CAI. Trên điện thoại bạn thêm và mở truyện được.' });
        }
        proxy(Buffer.concat(chunks));
      });
      return;
    }
    proxy(null);
    function proxy(bodyBuf) {
    const headers = { ...req.headers };
    delete headers.cookie; delete headers.connection; delete headers.referer;
    headers.host = `127.0.0.1:${upstreamPort}`;
    if (headers.origin) headers.origin = `http://127.0.0.1:${upstreamPort}`;
    if (headers['sec-fetch-site']) headers['sec-fetch-site'] = 'same-origin';
    const up = http.request({ host: '127.0.0.1', port: upstreamPort,
      method: req.method, path: req.url, headers, agent: upstreamAgent }, (upRes) => {
      const out = { ...upRes.headers };
      delete out['set-cookie']; delete out.connection;
      out['cache-control'] = 'no-store';
      res.writeHead(upRes.statusCode ?? 502, out);
      upRes.pipe(res);
    });
    // WS1046: monitor treo/khoi dong lai giua chung thi tra 502 loi
    // thuong sau han cho ro rang, dien thoai tu thu lai va gui tiep
    // phan con thieu (khong treo vo han, khong bao mat ket noi chung).
    up.setTimeout(upstreamTimeoutMs, () => {
      up.destroy(new Error('CAI_UPSTREAM_TIMEOUT'));
    });
    up.on('error', () => {
      if (!res.headersSent) json(502, { ok: false, reason: 'CAI_NOT_RUNNING',
        notice: 'CAI trên máy tính chưa trả lời kịp (có thể đang khởi động lại). CAI sẽ tự thử lại, phần đã gửi vẫn giữ nguyên.' });
      else res.end();
    });
    if (bodyBuf) { delete headers['content-length']; up.end(bodyBuf); }
    else req.pipe(up);
    }
  };
  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  // Gui phan truyen 3MB qua Wi-Fi cham can hon han mac dinh cua Node
  // o khau header; tong yeu cau van co tran de khong treo mai.
  server.headersTimeout = 30000;
  server.requestTimeout = 300000;
  server.keepAliveTimeout = 65000;
  server.caiLanSecure = Boolean(tls);
  server.caiLanExpiresAt = expiresAt;
  server.caiLanArmExpiry = () => {
    expireTimer = setTimeout(() => { server.close(); onExpire?.(); },
      Math.max(1, expiresAt - now()));
    expireTimer.unref?.();
  };
  return server;
}

export function generateLanTestCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // bo ky tu de nham
  return [...crypto.randomBytes(12)].map((b) => alphabet[b % alphabet.length]).join('');
}

if ((process.argv[1] ?? '').endsWith('cai-lan-test.mjs')) {
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : dflt;
  };
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('CAI test điện thoại cùng Wi-Fi (tạm thời, tự tắt):\n'
      + '  node tools/cai-monitor/cai-lan-test.mjs --host <IP-LAN> [--port 49381] [--phut 60] [--https-cert f --https-key f]\n'
      + '  Luu y: cong phai duoc tuong lua mo (firewalld), khong thi dien thoai bi chan.\n'
      + 'In địa chỉ + mã một lần ra màn hình này. Tắt ngay: Ctrl+C.');
  } else {
    const host = arg('--host', '');
    const port = Number(arg('--port', '49381'));
    const minutes = Math.min(LAN_TEST_MAX_MINUTES,
      Math.max(1, Number(arg('--phut', '60')) || 60));
    if (!isPrivateLanIp(host)) {
      console.error('Chỉ mở trên địa chỉ mạng nhà (192.168.x.x / 10.x.x.x / 172.16-31.x.x). '
        + 'Không mở ra Internet.');
      process.exit(2);
    }
    // Che do hash: ma khong nam trong tien trinh/log (launcher giu ma).
    const codeHash = process.env.CAI_LAN_TEST_CODE_HASH || null;
    const code = codeHash ? null : generateLanTestCode();
    // WS1044 HTTPS (chung chi tu ky local): trinh duyet dien thoai coi la
    // secure context sau khi nguoi dung chap nhan canh bao -> micro co co
    // hoi hoat dong (HTTP LAN thuong bi chan micro).
    const certPath = arg('--https-cert', process.env.CAI_LAN_TEST_TLS_CERT || '');
    const keyPath = arg('--https-key', process.env.CAI_LAN_TEST_TLS_KEY || '');
    let tls = null;
    if (certPath || keyPath) {
      if (!certPath || !keyPath) {
        console.error('HTTPS can ca --https-cert va --https-key.'); process.exit(2);
      }
      tls = { cert: fs.readFileSync(certPath), key: fs.readFileSync(keyPath) };
    }
    const scheme = tls ? 'https' : 'http';
    // Canh bao firewalld: cong khong nam trong zone se bi chan tu dien thoai.
    try {
      const zoneXml = fs.readFileSync('/etc/firewalld/zones/public.xml', 'utf8');
      const allowed = parseFirewalldAllowedPorts(zoneXml);
      if (allowed.size && !allowed.has(port)) {
        console.error(`CANH BAO: tuong lua (firewalld zone public) chua mo cong ${port}; `
          + `dien thoai se bi chan (No route to host). Cong dang mo: ${[...allowed].join(', ')}. `
          + `Dung --port <cong dang mo, neu trong> hoac mo tam: `
          + `sudo firewall-cmd --add-port=${port}/tcp --timeout=${minutes * 60}`);
      }
    } catch { /* khong co firewalld/zone file thi bo qua */ }
    const upstreamPort = Number(arg("--upstream", "49380")) || 49380;
    const server = createLanTestServer({ code, codeHash, tls, upstreamPort,
      ttlMs: minutes * 60000, onExpire: () => process.exit(0),
      onRequest: (r) => console.log(`[lan] ${r.at} ${r.remote} ${r.method} ${r.pathname} ${r.status}`) });
    server.on('error', (e) => { console.error('Chưa mở được cổng test: ' + e.message); process.exit(1); });
    server.listen(port, host, () => {
      server.caiLanArmExpiry();
      const until = new Date(server.caiLanExpiresAt).toLocaleTimeString('vi-VN');
      console.log(`CAI test điện thoại: ${scheme}://${host}:${port}/__lan/ (tự tắt lúc ${until})`);
      if (code) console.log(`Mã một lần: ${code}  —  ${scheme}://${host}:${port}/__lan/vao?ma=${code}`);
      console.log('Tắt ngay: Ctrl+C (hoặc systemctl --user stop cai-lan-test).');
    });
  }
}
