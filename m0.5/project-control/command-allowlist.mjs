// WS966 P0: command allowlist khong shell. Chuoi lenh duoc tach thanh
// cac doan argv rieng (noi bang &&, ||, ;), moi doan phai khop allowlist
// theo tung token, chay bang spawn shell:false. Redirect > / >> chi ghi
// trong thu muc lam viec. Pipe/substitution/glob/redirect vao bi tu choi.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { probeSandbox, sandboxDevOff, wrapArgv } from './sandbox-bwrap.mjs';

const META = new Set(['|', '<', '$', '`', '(', ')', '{', '}', '*', '?', '~', '#', '\n', '\r']);

export function parseCommandChain(input) {
  const cmd = String(input || '').trim();
  if (!cmd) return { ok: false, reason: 'COMMAND_EMPTY' };
  const segments = [];
  let argv = [], token = '', hasToken = false, quote = null;
  let redirect = null, pendingRedirect = null, joiner = null;
  const pushToken = () => {
    if (!hasToken) return;
    if (pendingRedirect) { redirect = { path: token, append: pendingRedirect === '>>' }; pendingRedirect = null; }
    else argv.push(token);
    token = ''; hasToken = false;
  };
  const pushSegment = (nextJoiner) => {
    pushToken();
    if (!argv.length && segments.length && joiner === null && !pendingRedirect) { joiner = nextJoiner; return null; }
    if (pendingRedirect) return { ok: false, reason: 'COMMAND_REDIRECT_WITHOUT_PATH' };
    if (!argv.length) return { ok: false, reason: 'COMMAND_EMPTY_SEGMENT' };
    segments.push({ argv, redirect, joiner });
    argv = []; redirect = null; joiner = nextJoiner;
    return null;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (quote) {
      if (c === quote) { quote = null; continue; }
      if (quote === '"' && (c === '$' || c === '`')) return { ok: false, reason: 'COMMAND_SUBSTITUTION_FORBIDDEN' };
      token += c; hasToken = true; continue;
    }
    if (c === "'" || c === '"') { quote = c; hasToken = true; continue; }
    if (c === ' ' || c === '\t') { pushToken(); continue; }
    if (c === '&' && cmd[i + 1] === '&') { const e = pushSegment('&&'); if (e) return e; i++; continue; }
    if (c === '|' && cmd[i + 1] === '|') { const e = pushSegment('||'); if (e) return e; i++; continue; }
    if (c === ';') { const e = pushSegment(';'); if (e) return e; continue; }
    if (c === '>') {
      pushToken();
      if (redirect || pendingRedirect) return { ok: false, reason: 'COMMAND_MULTIPLE_REDIRECT' };
      if (cmd[i + 1] === '>') { pendingRedirect = '>>'; i++; } else pendingRedirect = '>';
      continue;
    }
    if (c === '(' && !argv.length && !hasToken) {
      let depth = 1, j = i + 1, q = null;
      for (; j < cmd.length; j++) {
        const d = cmd[j];
        if (q) { if (d === q) q = null; continue; }
        if (d === "'" || d === '"') { q = d; continue; }
        if (d === '(') depth++;
        if (d === ')' && --depth === 0) break;
      }
      if (depth !== 0) return { ok: false, reason: 'COMMAND_UNCLOSED_GROUP' };
      const inner = parseCommandChain(cmd.slice(i + 1, j));
      if (!inner.ok) return inner;
      segments.push({ argv: [], group: inner.segments, redirect: null, joiner });
      joiner = null; i = j; continue;
    }
    if (META.has(c) || c === '&') return { ok: false, reason: 'COMMAND_SHELL_META_FORBIDDEN' };
    if (c === '\\') {
      const n = cmd[i + 1];
      if (n === undefined) return { ok: false, reason: 'COMMAND_TRAILING_ESCAPE' };
      token += n; hasToken = true; i++; continue;
    }
    token += c; hasToken = true;
  }
  if (quote) return { ok: false, reason: 'COMMAND_UNCLOSED_QUOTE' };
  if (argv.length || hasToken || pendingRedirect) { const e = pushSegment(null); if (e) return e; }
  if (!segments.length) return { ok: false, reason: 'COMMAND_EMPTY' };
  return { ok: true, segments };
}

function parsePrefix(p) {
  const r = parseCommandChain(p);
  if (!r.ok || r.segments.length !== 1 || r.segments[0].redirect) return null;
  return r.segments[0].argv;
}

// WS966 bo sung: schema tham so tung lenh quen. Danh sach cho phep
// theo token chua du: node duoc phep ma node -e "ma tuy y" thi van
// la chay ma ngoai schema; prog chua dau / (./evil, /tmp/evil)
// khong bao gio la lenh he thong duoc phep.
export function validateArgvSchema(argv) {
  const [prog, ...args] = argv;
  const bad = { ok: false, reason: `COMMAND_ARGS_REJECTED:${prog}` };
  if (!prog || prog.includes('/') || prog.includes('\\')) return bad;
  const rel = (a) => a && !path.isAbsolute(a) && !/^[A-Za-z]:/.test(a)
    && !a.split('/').includes('..');
  const pathsAndFlags = (minPaths) => {
    let paths = 0;
    for (const a of args) {
      if (a === '--' || /^--?[A-Za-z][A-Za-z0-9-]*$/.test(a)) continue;
      if (!rel(a) || a === '-') return false;
      paths += 1;
    }
    return paths >= minPaths;
  };
  switch (prog) {
    case 'mkdir': case 'touch': case 'cat': case 'ls': case 'head':
    case 'tail': case 'wc': case 'cp': case 'mv':
      return pathsAndFlags(prog === 'cp' || prog === 'mv' ? 2 : 1) ? { ok: true } : bad;
    case 'rm':
      return pathsAndFlags(1) && !args.some((a) => a === '.' || a === './')
        ? { ok: true } : bad;
    case 'printf': case 'echo':
      return args.length >= 1 ? { ok: true } : bad;
    case 'true': case 'false':
      return { ok: true };
    case 'exit':
      return args.length === 0 || (args.length === 1 && /^\d{1,3}$/.test(args[0]))
        ? { ok: true } : bad;
    case 'sleep':
      return args.length === 1 && /^\d+(\.\d+)?[smhd]?$/.test(args[0]) ? { ok: true } : bad;
    case 'test': case '[': {
      const ops = new Set(['-f', '-d', '-e', '-s', '-r', '-w', '-x', '-z', '-n',
        '=', '==', '!=', '-eq', '-ne', '-lt', '-le', '-gt', '-ge', '!', '-a', '-o', ']']);
      return args.every((a) => ops.has(a) || rel(a)) ? { ok: true } : bad;
    }
    case 'node': {
      if (args.some((a) => ['-e', '--eval', '-p', '--print', '--input-type'].includes(a))) return bad;
      let seenFile = false;
      for (const a of args) {
        if (!seenFile && ['--test', '--check', '--version', '-v'].includes(a)) continue;
        if (!seenFile && rel(a) && /\.(mjs|cjs|js)$/.test(a)) { seenFile = true; continue; }
        if (seenFile && rel(a)) continue;
        return bad;
      }
      return { ok: true };
    }
    case 'npm':
      return (args.length === 1 && ['test', '--version', '-v'].includes(args[0]))
        || (args.length === 2 && args[0] === 'run' && /^[\w:.-]+$/.test(args[1]))
        ? { ok: true } : bad;
    case 'make':
      return args.every((a) => /^[\w.-]+$/.test(a) || /^-j\d*$/.test(a)) ? { ok: true } : bad;
    default:
      return args.every((a) => /^--?[A-Za-z][A-Za-z0-9-]*$/.test(a) || rel(a))
        ? { ok: true } : bad;
  }
}

const SENSITIVE_EARLY = /(^|\/)(\.env(\..*)?|\.ssh|id_rsa.*|id_ed25519.*|credentials.*|.*\.pem|.*\.key)$/i;

function schemaCheckSegments(segs) {
  for (const seg of segs) {
    if (seg.group) { const r = schemaCheckSegments(seg.group); if (r) return r; continue; }
    const schema = validateArgvSchema(seg.argv);
    if (!schema.ok) return schema;
    // WS999 red-team: cong allowlist truoc day duyet "cat .env" (chi
    // executor chan o buoc chay). Chan ngay tai cong.
    if (seg.argv.slice(1).some((a) => SENSITIVE.test(a))) {
      return { ok: false, reason: 'COMMAND_PATH_FORBIDDEN' };
    }
    if (seg.redirect && (path.isAbsolute(seg.redirect.path)
      || seg.redirect.path.split('/').includes('..'))) {
      return { ok: false, reason: 'COMMAND_REDIRECT_OUTSIDE_WORKDIR' };
    }
  }
  return null;
}

export function validateCommandAllowlist(input, allowedCommandPrefixes = []) {
  const parsed = parseCommandChain(input);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const prefixes = (Array.isArray(allowedCommandPrefixes) ? allowedCommandPrefixes : [])
    .filter((p) => typeof p === 'string' && p.trim()).map(parsePrefix).filter(Boolean);
  if (!prefixes.length) return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED' };
  const check = (segs) => {
    for (const seg of segs) {
      if (seg.group) { const r = check(seg.group); if (r) return r; continue; }
      const ok = prefixes.some((pre) => pre.length <= seg.argv.length
        && pre.every((tok, i) => tok === seg.argv[i]));
      if (!ok) return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED', segment: seg.argv.join(' ') };
    }
    return null;
  };
  const bad = check(parsed.segments);
  if (bad) return bad;
  const schemaBad = schemaCheckSegments(parsed.segments);
  if (schemaBad) return schemaBad;
  return { ok: true, segments: parsed.segments };
}

const SENSITIVE = /(^|\/)(\.env(\..*)?|\.ssh|id_rsa.*|id_ed25519.*|credentials.*|.*\.pem|.*\.key)$/i;

// WS999 red-team: file trong thu muc viec la hardlink toi file ngoai
// thu muc thi bind-mount van chia se cung inode: cat doc duoc noi dung
// ngoai, redirect/cp ghi de len file ngoai (ca phia may chu). Khong
// cach nao biet lien ket con lai nam o dau, nen fail-closed: file
// thuong co >1 lien ket bi tu choi lam doi tuong lenh/redirect.
// (Ma chay trong hop cat tu mo file hardlink van doc duoc: con thieu
// ghi trong WS999-EVIDENCE, can quet/cach ly o tang tren.)
export function isMultiLinkFile(abs) {
  try {
    const st = fs.statSync(abs);
    return st.isFile() && st.nlink > 1;
  } catch { return false; }
}

export function pathInsideCwd(cwd, p) {
  if (SENSITIVE.test(p)) return null;
  const abs = path.resolve(cwd, p);
  const root = path.resolve(cwd);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  // Symlink: thu muc cha ton tai gan nhat phai nam trong root that.
  let cur = abs;
  while (!fs.existsSync(cur) && cur !== path.dirname(cur)) cur = path.dirname(cur);
  try {
    const realRoot = fs.realpathSync(root);
    const realCur = fs.realpathSync(cur);
    if (realCur !== realRoot && !realCur.startsWith(realRoot + path.sep)) return null;
  } catch { return null; }
  if (isMultiLinkFile(abs)) return null;
  return abs;
}

function validateSegmentPaths(seg, cwd) {
  for (const arg of seg.argv.slice(1)) {
    // WS999: doi tuong tuong doi cung phai qua kiem hardlink (tru rm:
    // xoa ten trong thu muc viec khong dung noi dung ngoai).
    if (!arg.startsWith('-') && seg.argv[0] !== 'rm'
      && isMultiLinkFile(path.resolve(cwd, arg))) return false;
    if (arg.startsWith('-')) {
      const eq = arg.indexOf('=');
      if (eq > 0 && (arg.slice(eq + 1).startsWith('/') || arg.slice(eq + 1).includes('..'))) {
        if (!pathInsideCwd(cwd, arg.slice(eq + 1))) return false;
      }
      continue;
    }
    if (arg.startsWith('/') || arg.split('/').includes('..') || SENSITIVE.test(arg)) {
      if (!pathInsideCwd(cwd, arg)) return false;
    }
  }
  if (seg.redirect && !pathInsideCwd(cwd, seg.redirect.path)) return false;
  return true;
}

export async function runCommandChain(input, { cwd, signal = null, sandbox, timeoutMs = 10 * 60 * 1000, maxOutputBytes = 4 * 1024 * 1024 } = {}) {
  const parsed = parseCommandChain(input);
  if (!parsed.ok) return { code: -1, out: '', reason: parsed.reason };
  if (!sandboxDevOff(sandbox)) {
    const probe = await probeSandbox(sandbox);
    if (!probe.ok) return { code: -1, out: '', reason: probe.reason, detail: probe.detail };
  }
  return runSegments(parsed.segments, { cwd, signal, sandbox, timeoutMs, maxOutputBytes });
}
async function runSegments(segments, { cwd, signal = null, sandbox, timeoutMs, maxOutputBytes } = {}) {
  let out = '', lastCode = 0;
  for (const seg of segments) {
    if (seg.joiner === '&&' && lastCode !== 0) continue;
    if (seg.joiner === '||' && lastCode === 0) continue;
    if (seg.group) {
      const r = await runSegments(seg.group, { cwd, signal, sandbox, timeoutMs, maxOutputBytes });
      out += r.out; lastCode = r.code;
      if (r.reason) return { code: -1, out, reason: r.reason };
      continue;
    }
    if (!validateSegmentPaths(seg, cwd)) return { code: -1, out, reason: 'COMMAND_PATH_FORBIDDEN' };
    // Schema ke ca khi executor duoc bat truc tiep khong qua cong.
    if (!validateArgvSchema(seg.argv).ok) return { code: -1, out, reason: 'COMMAND_ARGS_REJECTED' };
    if (seg.argv[0] === 'exit') {
      lastCode = Number.parseInt(seg.argv[1] || '0', 10) || 0;
      break;
    }
    const env = { PATH: process.env.PATH || '/usr/bin:/bin', LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8', TZ: process.env.TZ || 'UTC', HOME: cwd };
    const r = await new Promise((resolve) => {
      let buf = '', timedOutSeg = false, truncatedSeg = false, done = false;
      const wrapped = sandboxDevOff(sandbox)
        ? { file: seg.argv[0], args: seg.argv.slice(1) }
        : wrapArgv(seg.argv, { cwd, env, sandbox });
      const child = spawn(wrapped.file, wrapped.args, { cwd, env, shell: false, ...(signal ? { signal } : {}) });
      const finish = (code) => { if (!done) { done = true; clearTimeout(timer); resolve({ code, buf, timedOutSeg, truncatedSeg }); } };
      const timer = timeoutMs > 0 ? setTimeout(() => { timedOutSeg = true; try { child.kill('SIGKILL'); } catch {} }, timeoutMs) : null;
      const onData = (d) => {
        if (buf.length >= maxOutputBytes) return;
        buf += d;
        if (buf.length > maxOutputBytes) { buf = buf.slice(0, maxOutputBytes); truncatedSeg = true; try { child.kill('SIGKILL'); } catch {} }
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', () => finish(-1));
      child.on('close', (c) => finish(timedOutSeg || truncatedSeg ? -1 : (c ?? -1)));
    });
    if (r.timedOutSeg) return { code: -1, out, timedOut: true };
    if (r.truncatedSeg) return { code: -1, out: out + r.buf, truncated: true, reason: 'COMMAND_OUTPUT_LIMIT' };
    lastCode = r.code;
    if (seg.redirect) {
      const abs = pathInsideCwd(cwd, seg.redirect.path);
      if (!abs) return { code: -1, out, reason: 'COMMAND_PATH_FORBIDDEN' };
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (seg.redirect.append) fs.appendFileSync(abs, r.buf);
      else fs.writeFileSync(abs, r.buf);
    } else out += r.buf;
    if (signal?.aborted) return { code: -1, out, timedOut: true };
  }
  return { code: lastCode, out };
}

// WS966 bo sung: ban dong bo, cung phan tich/schema/kiem duong dan
// nhu ban bat dong bo, cho kiem chung sua chua (truoc day sh -c).
export function runCommandChainSync(input, { cwd, timeoutMs = 30000, env = null, sandbox, maxOutputBytes = 4 * 1024 * 1024 } = {}) {
  if (!sandboxDevOff(sandbox)) {
    const canaryEnv = { PATH: '/usr/bin:/bin', HOME: cwd };
    const w = wrapArgv(['true'], { cwd, env: canaryEnv, sandbox });
    const canary = spawnSync(w.file, w.args, { cwd, env: canaryEnv, shell: false, timeout: 10000, encoding: 'utf8' });
    if (canary.error || canary.status !== 0) return { code: -1, out: '', reason: 'SANDBOX_UNAVAILABLE' };
  }
  const parsed = parseCommandChain(input);
  if (!parsed.ok) return { code: -1, out: '', reason: parsed.reason };
  let out = ''; let lastCode = 0;
  const runSegs = (segments) => {
    for (const seg of segments) {
      if (seg.joiner === '&&' && lastCode !== 0) continue;
      if (seg.joiner === '||' && lastCode === 0) continue;
      if (seg.group) {
        const r = runSegs(seg.group);
        if (r) return r;
        continue;
      }
      if (!validateSegmentPaths(seg, cwd)) return { code: -1, out, reason: 'COMMAND_PATH_FORBIDDEN' };
      if (!validateArgvSchema(seg.argv).ok) return { code: -1, out, reason: 'COMMAND_ARGS_REJECTED' };
      if (seg.argv[0] === 'exit') {
        lastCode = Number.parseInt(seg.argv[1] || '0', 10) || 0;
        return { code: lastCode, out, exited: true };
      }
      const childEnv = env || { PATH: process.env.PATH || '/usr/bin:/bin', LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8', TZ: process.env.TZ || 'UTC', HOME: cwd };
      const wrapped = sandboxDevOff(sandbox)
        ? { file: seg.argv[0], args: seg.argv.slice(1) }
        : wrapArgv(seg.argv, { cwd, env: childEnv, sandbox });
      const res = spawnSync(wrapped.file, wrapped.args, {
        cwd, env: childEnv, shell: false, timeout: timeoutMs, encoding: 'utf8',
        maxBuffer: maxOutputBytes,
      });
      const buf = `${res.stdout || ''}${res.stderr || ''}`.slice(0, maxOutputBytes);
      lastCode = res.error ? -1 : (res.status ?? -1);
      if (seg.redirect) {
        const abs = pathInsideCwd(cwd, seg.redirect.path);
        if (!abs) return { code: -1, out, reason: 'COMMAND_PATH_FORBIDDEN' };
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        if (seg.redirect.append) fs.appendFileSync(abs, buf);
        else fs.writeFileSync(abs, buf);
      } else out += buf;
    }
    return null;
  };
  const early = runSegs(parsed.segments);
  if (early) return early;
  return { code: lastCode, out };
}
