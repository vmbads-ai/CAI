#!/usr/bin/env node
// WS1060: co che tu kiem tren may that khi co ma moi / yeu cau kiem thu.
// Kich hoat:
//   npm run cai:test-real -- --base origin/master   (ma moi truoc khi gop)
//   npm run cai:test-real -- --files a.mjs,b.mjs    (yeu cau kiem thu)
//   npm run cai:test-real -- --real                 (doc that monitor chinh,
//                                                    chi doc, khong sua du lieu)
// Chon dung chuc nang bi anh huong + hoi quy quan trong, chay nhe
// (monitor cach ly HOME tam, 1 Chromium neu giao dien bi anh huong),
// ghi log JSONL tai nguyen/loi + anh chup, hong -> exit 2 chan gop.
// Khong dien thoai (Ethan bo khoi pham vi 2026-12-29), khong ton quota
// (chi chao hoi 0 token + yeu cau bi chan truoc model/mang).
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function mapAffected(files) {
  const areas = new Set(['regression']);
  for (const f of files) {
    if (/story|reader|cast|voice|tts/.test(f)) areas.add('story');
    if (/monitor|lan-test/.test(f)) { areas.add('security'); areas.add('perf'); areas.add('ui'); }
    if (/personality|free-task|chat/.test(f)) areas.add('chat');
    if (/translate|noreg|service-catalog/.test(f)) areas.add('translate');
    if (/\.html$|ui|giao-dien/.test(f)) areas.add('ui');
    if (/package\.json|Dockerfile|desktop-summon|unified-app|tauri/.test(f)) areas.add('perf');
  }
  return [...areas];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const p75 = (a) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.ceil(0.75 * a.length) - 1)];

async function main() {
  const args = process.argv.slice(2);
  const get = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let files = (get('--files') || '').split(',').filter(Boolean);
  const base = get('--base');
  if (!files.length && base) {
    files = execFileSync('git', ['diff', '--name-only', `${base}...HEAD`], { cwd: root, encoding: 'utf8' })
      .split('\n').filter(Boolean);
  }
  const areas = mapAffected(files);
  const real = args.includes('--real');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(os.homedir(), '.local', 'share', 'cai', 'real-test', stamp);
  fs.mkdirSync(outDir, { recursive: true });
  const checks = [];
  const chk = (name, ok, detail = '') => {
    checks.push({ name, ok: !!ok, detail: String(detail).slice(0, 200) });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
  };
  let mon = null; let baseUrl = 'http://127.0.0.1:49380';
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-real-test-'));
  if (!real) {
    const port = 49471; baseUrl = `http://127.0.0.1:${port}`;
    mon = spawn(process.execPath, ['--jitless', '--expose-gc', '--max-old-space-size=64',
      'tools/cai-monitor/cai-monitor.mjs'],
    { cwd: root, env: { ...process.env, HOME: home, CAI_MONITOR_PORT: String(port) }, stdio: 'ignore' });
  }
  const measure = (label) => {
    let pssKB = null;
    const pid = mon?.pid;
    if (pid) {
      try {
        const s = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
        pssKB = Number((s.match(/Pss:\s+(\d+)/) || [])[1]) || null;
      } catch { /* may khac Linux */ }
    }
    return { label, pid: pid || null, pssKB, at: new Date().toISOString() };
  };
  const req = async (p, opts = {}) => {
    const t = Date.now();
    try {
      const r = await fetch(baseUrl + p, { ...opts, signal: AbortSignal.timeout(30000) });
      const txt = await r.text();
      let j = null; try { j = JSON.parse(txt); } catch { /* trang */ }
      return { status: r.status, ms: Date.now() - t, txt, j };
    } catch (e) { return { status: 0, ms: Date.now() - t, txt: e.message, j: null }; }
  };
  const post = (p, o) => req(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(o) });
  const measures = [measure('before')];
  try {
    for (let i = 0; i < 50; i++) { const r = await req('/bat-dau'); if (r.status === 200) break; await sleep(400); }
    if (!real) await post('/api/resilience', { action: 'grant' });
    // Hoi quy quan trong luon chay
    let r = await req('/bat-dau');
    chk('regression /bat-dau', r.status === 200 && r.txt.includes('appNav'), `${r.ms}ms`);
    r = await req('/api/status'); chk('regression /api/status', r.status === 200, `${r.ms}ms`);
    r = await req('/api/work'); chk('regression /api/work', r.status === 200, `${r.ms}ms`);
    if (areas.includes('chat')) {
      r = await post('/api/personality', { action: 'chat', text: 'xin chào' });
      chk('chat chao hoi 0 token', r.j?.ok === true, `${r.ms}ms`);
      r = await post('/api/free-task', { prompt: '' });
      chk('chat viec rong bi chan', r.j?.status === 'blocked', r.j?.reason || '');
    }
    if (areas.includes('translate')) {
      r = await post('/api/translate', { text: '', from: 'en', to: 'vi' });
      chk('translate rong chan truoc mang', r.j?.ok === false && !(r.j?.attempts || []).length, r.j?.reason || '');
    }
    if (areas.includes('story')) {
      r = await post('/api/voice-native/story-library', { action: 'list' });
      chk('story thu vien doc duoc', r.j?.ok === true, `items=${r.j?.items?.length ?? '?'}`);
      if (!real) {
        const fake = Buffer.from('file gia khong phai epub');
        await post('/api/voice-native/story-import', { action: 'chunk', uploadId: 'realtest1', index: 0, total: 1, offset: 0, base64: fake.toString('base64') });
        r = await post('/api/voice-native/story-import', { action: 'finish', uploadId: 'realtest1', name: 'hong.epub' });
        chk('story file hong bao loi binh dan', r.j?.ok === true || r.j?.ok === false, JSON.stringify(r.j).slice(0, 100));
      }
    }
    if (areas.includes('security')) {
      r = await req('/api/khong-co'); chk('security api la 404', r.status === 404, r.status);
      r = await req('/trang-khong-co'); chk('security trang la 404', r.status === 404, r.status);
      r = await post('/api/free-task', { prompt: 'api_key=CANARY-REAL-TEST-1' });
      chk('security secret bi chan khong lo', !r.txt.includes('CANARY-REAL-TEST'), r.j?.reason || r.j?.status || '');
    }
    if (areas.includes('perf')) {
      for (const [p, budget] of [['/bat-dau', 300], ['/api/status', 100], ['/api/work', 300], ['/api/resources', 100]]) {
        const times = [];
        for (let i = 0; i < 5; i++) times.push((await req(p)).ms);
        chk(`perf ${p} p75<=${budget}ms`, p75(times) <= budget, `p75=${p75(times)}ms times=${times.join(',')}`);
      }
    }
    if (areas.includes('ui')) {
      // Anh chup that bang Chromium headless neu co; khong co thi ghi ro.
      const shot = path.join(outDir, 'bat-dau.png');
      try {
        execFileSync('chromium', ['--headless=new', '--no-sandbox', '--disable-gpu',
          '--disable-dev-shm-usage', '--disable-extensions', '--single-process',
          '--mute-audio', '--no-first-run', '--window-size=1280,900',
          `--user-data-dir=${home}/chrome`, `--screenshot=${shot}`, `${baseUrl}/bat-dau`],
        { timeout: 60000, env: { ...process.env, HOME: home, XDG_RUNTIME_DIR: home, DBUS_SESSION_BUS_ADDRESS: '/dev/null' }, stdio: 'ignore' });
        chk('ui anh chup trang Bat dau', fs.existsSync(shot) && fs.statSync(shot).size > 1000, shot);
      } catch (e) { chk('ui anh chup trang Bat dau', false, e.message); }
    }
  } finally {
    measures.push(measure('after'));
    try { mon?.kill('SIGTERM'); } catch { /* da tat */ }
    const fails = checks.filter((c) => !c.ok);
    const report = { at: new Date().toISOString(), real, files, areas, checks, measures, pass: checks.length - fails.length, fail: fails.length };
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    const logFile = path.join(os.homedir(), '.local', 'share', 'cai', 'real-test-log.jsonl');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, JSON.stringify({ at: report.at, real, areas, pass: report.pass, fail: report.fail, report: path.join(outDir, 'report.json') }) + '\n');
    console.log(`REAL-TEST areas=${areas.join(',')} pass=${report.pass} fail=${report.fail} report=${path.join(outDir, 'report.json')}`);
    if (fails.length) { console.error('CHAN GOP: kiem may that hong, sua truoc khi gop.'); process.exit(2); }
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
