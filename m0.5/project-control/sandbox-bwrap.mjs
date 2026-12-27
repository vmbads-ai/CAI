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
    '--ro-bind-try', '/etc', '/etc',
    '--ro-bind-try', '/usr/local', '/usr/local',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--tmpfs', '/run',
    '--bind', realCwd, realCwd,
    '--chdir', realCwd,
    '--unshare-pid',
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
      child = spawn(bwrapPath, [...bwrapArgs({ cwd }), '/bin/sh', '-c', script],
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

// Boc mot segment argv vao bwrap. Tra {file,args} de spawn shell:false.
export function wrapArgv(argv, { cwd, env = {}, sandbox } = {}) {
  const { bwrapPath, net } = sandboxOpts(sandbox);
  return { file: bwrapPath, args: [...bwrapArgs({ cwd, env, net }), ...argv] };
}
