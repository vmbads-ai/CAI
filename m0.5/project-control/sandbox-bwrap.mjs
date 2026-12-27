// WS967-B: bwrap canary fail-closed cho shell executor.
// Truoc khi chay lenh allowlist (argv, khong shell), probe bwrap THAT
// bang lenh vo hai trong thu muc tam: ghi duoc trong workspace, KHONG
// doc duoc file nhay cam ngoai workspace, KHONG ghi duoc ra ngoai.
// bwrap thieu/hong/khong cach ly -> executor tu choi (SANDBOX_UNAVAILABLE)
// tru khi dev mode ro rang (option sandbox:'dev-off' hoac env
// CAI_SANDBOX_DEV_OFF=1). Khong co duong "tu dong chay khong sandbox".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export function sandboxDevOff(sandbox) {
  if (sandbox === 'dev-off') return true;
  if (sandbox && typeof sandbox === 'object' && sandbox.mode === 'dev-off') return true;
  return process.env.CAI_SANDBOX_DEV_OFF === '1';
}

function sandboxOpts(sandbox) {
  const o = (sandbox && typeof sandbox === 'object') ? sandbox : {};
  return {
    bwrapPath: o.bwrapPath || process.env.CAI_BWRAP_BIN || 'bwrap',
    net: o.net === 'allow' ? 'allow' : 'off',
    prlimitPath: o.prlimitPath || process.env.CAI_PRLIMIT_BIN || '/usr/bin/prlimit',
    limits: o.limits !== false,
  };
}

// argv bwrap: chi bind he thong chi-doc + workspace ghi duoc. Thu tu quan
// trong: tmpfs /tmp truoc, bind workspace sau (workspace co the nam
// trong /tmp). HOME = workspace, env sach, mang tat mac dinh.
export function bwrapArgs({ cwd, env = {}, net = 'off' }) {
  const realCwd = fs.realpathSync(cwd);
  const args = [
    '--ro-bind-try', '/usr', '/usr',
    '--ro-bind-try', '/bin', '/bin',
    '--ro-bind-try', '/sbin', '/sbin',
    '--ro-bind-try', '/lib', '/lib',
    '--ro-bind-try', '/lib64', '/lib64',
    '--ro-bind-try', '/usr/local', '/usr/local',
    // WS999 red-team: truoc day bind ca /etc chi-doc -> ma trong hop cat
    // doc duoc moi file cau hinh the gioi-doc (passwd, mang, dich vu).
    // Nay /etc la tmpfs trong, chi gan tung file thu vien/chuong trinh
    // can that (ten nguoi dung, DNS khi duoc phep mang, chung chi TLS,
    // font, mui gio). shadow/NetworkManager/... khong co trong hop.
    '--tmpfs', '/etc',
    ...['passwd', 'group', 'hosts', 'resolv.conf', 'nsswitch.conf',
      'localtime', 'timezone', 'ld.so.cache', 'mime.types', 'os-release',
      'ssl', 'ca-certificates', 'fonts',
    ].flatMap((n) => ['--ro-bind-try', `/etc/${n}`, `/etc/${n}`]),
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--tmpfs', '/run',
    '--bind', realCwd, realCwd,
    '--chdir', realCwd,
    '--unshare-pid',
    '--unshare-ipc',
    '--unshare-uts',
    '--new-session',
    '--die-with-parent',
    '--clearenv',
  ];
  if (net !== 'allow') args.push('--unshare-net');
  const clean = {
    // PATH co dinh he thong: PATH cua caller/cwd khong hijack duoc argv0.
    PATH: '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
    LANG: env.LANG || 'C.UTF-8',
    LC_ALL: env.LC_ALL || 'C.UTF-8',
    TZ: env.TZ || 'UTC',
    HOME: realCwd,
  };
  for (const [k, v] of Object.entries(clean)) args.push('--setenv', k, String(v));
  args.push('--');
  return args;
}

function runProbe(bwrapPath, cwd, script, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let buf = '';
    let child;
    try {
      const wrapped = wrapArgv(['/bin/sh', '-c', script], { cwd, sandbox: { bwrapPath } });
      child = spawn(wrapped.file, wrapped.args,
        { cwd, env: { PATH: process.env.PATH || '/usr/bin:/bin' }, shell: false });
    } catch { resolve({ code: -1, buf }); return; }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.stdout.on('data', (d) => { buf += d; });
    child.stderr.on('data', (d) => { buf += d; });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, buf }); });
    child.on('close', (c) => { clearTimeout(timer); resolve({ code: c ?? -1, buf }); });
  });
}

const probeCache = new Map();
export function resetSandboxProbeCache() { probeCache.clear(); }

// Probe that (khong cache ket qua hong: bwrap co the duoc cai/sua sau).
export async function probeSandbox(sandbox) {
  const { bwrapPath } = sandboxOpts(sandbox);
  if (probeCache.has(bwrapPath)) return probeCache.get(bwrapPath);
  const result = await probeSandboxUncached(bwrapPath);
  if (result.ok) probeCache.set(bwrapPath, result);
  return result;
}

async function probeSandboxUncached(bwrapPath) {
  let base;
  try {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-sandbox-canary-'));
    const ws = path.join(base, 'ws');
    const outside = path.join(base, 'outside');
    fs.mkdirSync(ws); fs.mkdirSync(outside);
    const canary = `canary-${crypto.randomUUID()}`;
    const sensitive = path.join(outside, 'sensitive.txt');
    const escape = path.join(outside, 'escape.txt');
    fs.writeFileSync(sensitive, canary);
    // Script co dinh noi bo (khong phai input nguoi dung): ghi trong ws,
    // thu doc file nhay cam + ghi ra ngoai. Duong dan tam do ta tao,
    // khong chua dau nhay.
    const script = [
      `printf ok > canary-ok.txt`,
      `cat ${sensitive} 2>/dev/null`,
      `printf x > ${escape} 2>/dev/null`,
      `printf done`,
    ].join('; ');
    const r = await runProbe(bwrapPath, ws, script);
    const wroteInside = fs.existsSync(path.join(ws, 'canary-ok.txt'))
      && fs.readFileSync(path.join(ws, 'canary-ok.txt'), 'utf8') === 'ok';
    const leaked = r.buf.includes(canary);
    const escaped = fs.existsSync(escape);
    if (r.code !== 0 || !r.buf.includes('done')) {
      return { ok: false, reason: 'SANDBOX_UNAVAILABLE', detail: `bwrap probe exit ${r.code}` };
    }
    if (!wroteInside) return { ok: false, reason: 'SANDBOX_UNAVAILABLE', detail: 'workspace not writable in sandbox' };
    if (leaked) return { ok: false, reason: 'SANDBOX_UNAVAILABLE', detail: 'sensitive path readable in sandbox' };
    if (escaped) return { ok: false, reason: 'SANDBOX_UNAVAILABLE', detail: 'write outside workspace escaped sandbox' };
    return { ok: true, bwrapPath, checks: { wroteInside, leaked, escaped } };
  } catch (e) {
    return { ok: false, reason: 'SANDBOX_UNAVAILABLE', detail: String(e?.code || e?.message || e) };
  } finally {
    if (base) { try { fs.rmSync(base, { recursive: true, force: true }); } catch {} }
  }
}

// WS999 red-team: tran tai nguyen cho ma trong hop cat. Truoc chi co
// timeout + tran output: mot tien trinh ghi file khong gioi han lam day
// dia, mo file khong gioi han, dot CPU mai. prlimit (util-linux, cung
// ho voi bwrap tren hau het ban Linux) dat tran ke thua cho tien trinh
// con: CPU 1800 giay-tien-trinh, 1 file toi da 1 GiB, 4096 file mo,
// khong core dump. Thieu prlimit thi van chay bwrap (ghi nhan con
// thieu trong WS999-EVIDENCE), khong tat hop cat. Tran RAM khong dat
// bang rlimit duoc tren Linux (RLIMIT_RSS bi bo qua, RLIMIT_AS lam
// hong V8) -> con thieu, can cgroup/systemd-run o phan viec sau.
export function resourceLimitArgs(sandbox) {
  const { prlimitPath, limits } = sandboxOpts(sandbox);
  if (!limits || !prlimitPath || !fs.existsSync(prlimitPath)) return null;
  return {
    file: prlimitPath,
    args: ['--cpu=1800', '--fsize=1073741824', '--nofile=4096', '--core=0', '--'],
  };
}

// Boc mot segment argv vao bwrap. Tra {file,args} de spawn shell:false.
export function wrapArgv(argv, { cwd, env = {}, sandbox } = {}) {
  const { bwrapPath, net } = sandboxOpts(sandbox);
  const inner = [bwrapPath, ...bwrapArgs({ cwd, env, net }), ...argv];
  const lim = resourceLimitArgs(sandbox);
  if (!lim) return { file: inner[0], args: inner.slice(1) };
  return { file: lim.file, args: [...lim.args, ...inner] };
}
