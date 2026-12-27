// WS966 P0: command allowlist khong shell. Chuoi lenh duoc tach thanh
// cac doan argv rieng (noi bang &&, ||, ;), moi doan phai khop allowlist
// theo tung token, chay bang spawn shell:false. Redirect > / >> chi ghi
// trong thu muc lam viec. Pipe/substitution/glob/redirect vao bi tu choi.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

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
  return { ok: true, segments: parsed.segments };
}

const SENSITIVE = /(^|\/)(\.env(\..*)?|\.ssh|id_rsa.*|id_ed25519.*|credentials.*|.*\.pem|.*\.key)$/i;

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
  return abs;
}

function validateSegmentPaths(seg, cwd) {
  for (const arg of seg.argv.slice(1)) {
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

export async function runCommandChain(input, { cwd, signal = null } = {}) {
  const parsed = parseCommandChain(input);
  if (!parsed.ok) return { code: -1, out: '', reason: parsed.reason };
  return runSegments(parsed.segments, { cwd, signal });
}
async function runSegments(segments, { cwd, signal = null } = {}) {
  let out = '', lastCode = 0;
  for (const seg of segments) {
    if (seg.joiner === '&&' && lastCode !== 0) continue;
    if (seg.joiner === '||' && lastCode === 0) continue;
    if (seg.group) {
      const r = await runSegments(seg.group, { cwd, signal });
      out += r.out; lastCode = r.code;
      if (r.reason) return { code: -1, out, reason: r.reason };
      continue;
    }
    if (!validateSegmentPaths(seg, cwd)) return { code: -1, out, reason: 'COMMAND_PATH_FORBIDDEN' };
    if (seg.argv[0] === 'exit') {
      lastCode = Number.parseInt(seg.argv[1] || '0', 10) || 0;
      break;
    }
    const env = { PATH: process.env.PATH || '/usr/bin:/bin', LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8', TZ: process.env.TZ || 'UTC', HOME: cwd };
    const r = await new Promise((resolve) => {
      let buf = '';
      const child = spawn(seg.argv[0], seg.argv.slice(1), { cwd, env, shell: false, ...(signal ? { signal } : {}) });
      child.stdout.on('data', (d) => { buf += d; });
      child.stderr.on('data', (d) => { buf += d; });
      child.on('error', () => resolve({ code: -1, buf }));
      child.on('close', (c) => resolve({ code: c ?? -1, buf }));
    });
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
