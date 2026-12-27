/**
 * CAI-WORK-395A: rootless sandbox profile (CREATE-ONLY).
 * D3: rootless bwrap, network disabled, source read-only,
 * writable only /tmp/cai-mvp-sandbox-test, child processes inherit sandbox,
 * fail-closed if enforcement unavailable. No runtime wiring.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const APPROVED_WRITABLE_DIR = '/tmp/cai-mvp-sandbox-test';

// WS567: minimal read-only system runtime binds. Only the shared-library
// directories and the dynamic loader needed by the approved executables are
// exposed; the host filesystem, /home, /etc (other than the loader cache),
// /run and network remain unavailable inside the sandbox.
export const APPROVED_SYSTEM_EXECUTABLES = Object.freeze(['/usr/bin/node', '/usr/bin/env', '/usr/bin/opencode']);
export const SYSTEM_RUNTIME_BINDS = Object.freeze([
  Object.freeze({ source: '/usr/lib', dest: '/usr/lib', reason: 'shared libraries for node/env/opencode' }),
  Object.freeze({ source: '/usr/lib64', dest: '/lib64', reason: 'dynamic loader /lib64/ld-linux-x86-64.so.2' }),
  // WS613 (F1): merged-usr runners (Ubuntu) symlink /lib64/ld-linux-*.so into
  // /lib/x86_64-linux-gnu/..., and the host ld.so.cache references /lib paths.
  // Without this bind the loader is unreachable inside the sandbox and every
  // exec fails with bwrap `execvp ... No such file or directory`. The
  // existingDir guard in systemRuntimeBindArgs skips it where absent.
  Object.freeze({ source: '/lib', dest: '/lib', reason: 'dynamic loader and system libraries for merged-usr runners' }),
]);
export const SYSTEM_LOADER_CACHE = '/etc/ld.so.cache';

// WS569: fixed minimal sandbox environment. HOME/XDG dirs live on the
// sandbox /tmp tmpfs, never on the host home. The bwrap child gets only
// these --setenv entries (plus --clearenv), so host credentials/secrets in
// the parent environment can never leak into the sandboxed process.
export const SANDBOX_HOME = '/tmp/cai-sandbox-home';
export const SANDBOX_ENV = Object.freeze({
  HOME: SANDBOX_HOME,
  XDG_CONFIG_HOME: `${SANDBOX_HOME}/.config`,
  XDG_CACHE_HOME: `${SANDBOX_HOME}/.cache`,
  XDG_DATA_HOME: `${SANDBOX_HOME}/.local/share`,
  XDG_STATE_HOME: `${SANDBOX_HOME}/.local/state`,
  TMPDIR: '/tmp',
});

function isSecretLikeEnvKey(key) {
  return /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|AUTH|CREDENTIAL|PRIVATE|CERT)/i.test(key);
}
export function buildSandboxEnv(extraEnv = {}) {
  const extra = extraEnv && typeof extraEnv === 'object' && !Array.isArray(extraEnv) ? extraEnv : {};
  const env = { ...SANDBOX_ENV };
  const rawPath = typeof extra.PATH === 'string' && extra.PATH.trim() ? extra.PATH.trim() : '/usr/bin:/bin';
  env.PATH = rawPath;
  for (const key of ['LANG', 'LC_ALL']) {
    const v = extra[key];
    env[key] = typeof v === 'string' && /^[A-Za-z0-9_.-]+$/.test(v.trim()) ? v.trim() : 'C.UTF-8';
  }
  // Explicit fixture/adapter variables used by WS5xx integration tests are
  // preserved by name pattern; everything else (including any caller-attempted
  // HOME/XDG override and secret-like keys) is dropped.
  for (const [key, value] of Object.entries(extra)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) continue;
    if (key === 'HOME' || key.startsWith('XDG_') || key === 'PATH' || key === 'LANG' || key === 'LC_ALL' || key === 'TMPDIR') continue;
    if (isSecretLikeEnvKey(key)) continue;
    if (!/^WS5[0-9]+_[A-Z0-9_]+$/.test(key)) continue;
    if (value === undefined || value === null) continue;
    env[key] = String(value);
  }
  return env;
}

function isPathInsideDir(candidate, dir) {
  const rel = path.relative(dir, candidate);
  return !!rel && rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
function existingFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}
function existingDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}
function resolveApprovedCommand(command, commandArgs, sourceDir) {
  if (typeof command !== 'string' || !command.trim()) return { ok: false, reason: 'COMMAND_REQUIRED' };
  const raw = command.trim();
  const byName = { node: '/usr/bin/node', env: '/usr/bin/env', opencode: '/usr/bin/opencode' };
  let resolved = null;
  let kind = null;
  const executables = new Set();
  if (path.isAbsolute(raw)) {
    const abs = path.resolve(raw);
    if (APPROVED_SYSTEM_EXECUTABLES.includes(abs)) {
      resolved = abs;
      kind = 'system';
      executables.add(abs);
    } else if (isPathInsideDir(abs, sourceDir)) {
      resolved = abs;
      kind = 'source';
      executables.add('/usr/bin/env');
      executables.add('/usr/bin/node');
    } else {
      return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED', detail: raw };
    }
  } else if (!raw.includes('/')) {
    const mapped = byName[raw];
    if (!mapped) return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED', detail: raw };
    resolved = mapped;
    kind = 'system';
    executables.add(mapped);
  } else {
    const abs = path.resolve(sourceDir, raw);
    if (!isPathInsideDir(abs, sourceDir)) return { ok: false, reason: 'COMMAND_NOT_ALLOWLISTED', detail: raw };
    resolved = abs;
    kind = 'source';
    executables.add('/usr/bin/env');
    executables.add('/usr/bin/node');
  }
  if (resolved === '/usr/bin/env') {
    const next = (commandArgs || []).find(a => typeof a === 'string' && !a.startsWith('-'));
    if (next) {
      if (byName[next]) executables.add(byName[next]);
      else if (path.isAbsolute(next) && APPROVED_SYSTEM_EXECUTABLES.includes(path.resolve(next))) executables.add(path.resolve(next));
      else if (path.isAbsolute(next) && isPathInsideDir(path.resolve(next), sourceDir)) executables.add('/usr/bin/node');
    }
  }
  for (const exe of executables) {
    if (!existingFile(exe)) return { ok: false, reason: 'SYSTEM_RUNTIME_MISSING', detail: exe };
  }
  if (kind === 'source' && !existingFile(resolved)) return { ok: false, reason: 'COMMAND_NOT_FOUND', detail: resolved };
  return { ok: true, command: resolved, kind, executables: [...executables] };
}
function systemRuntimeBindArgs(executables) {
  const args = [];
  for (const bind of SYSTEM_RUNTIME_BINDS) {
    if (!existingDir(bind.source)) return { ok: false, reason: 'SYSTEM_RUNTIME_MISSING', detail: bind.source };
    args.push('--ro-bind', bind.source, bind.dest);
  }
  if (existingFile(SYSTEM_LOADER_CACHE)) args.push('--ro-bind', SYSTEM_LOADER_CACHE, SYSTEM_LOADER_CACHE);
  for (const exe of executables) args.push('--ro-bind', exe, exe);
  return { ok: true, args };
}

export function assertBwrapAvailable(bwrapPath = 'bwrap') {
  const r = spawnSync(bwrapPath, ['--version'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    return { ok: false, reason: 'BWRAP_UNAVAILABLE', detail: String(r.error?.message || r.stderr || r.status) };
  }
  const out = String(r.stdout || '').trim();
  return { ok: true, path: bwrapPath, version: out };
}

export function validateSandboxPolicy(input = {}) {
  const sourceDir = input.sourceDir;
  const writableDir = input.writableDir;
  const network = input.network ?? 'disabled';
  const sourceMode = input.sourceMode ?? 'ro';

  if (network !== 'disabled') return { ok: false, reason: 'NETWORK_MUST_BE_DISABLED' };
  if (sourceMode !== 'ro') return { ok: false, reason: 'SOURCE_MUST_BE_READ_ONLY' };
  if (typeof writableDir !== 'string' || path.resolve(writableDir) !== APPROVED_WRITABLE_DIR) {
    return { ok: false, reason: 'WRITABLE_DIR_NOT_APPROVED' };
  }
  if (typeof sourceDir !== 'string' || !sourceDir.trim()) {
    return { ok: false, reason: 'SOURCE_DIR_REQUIRED' };
  }
  const src = path.resolve(sourceDir);
  if (['/', '/home', '/usr', '/etc'].includes(src)) return { ok: false, reason: 'SOURCE_DIR_TOO_BROAD' };
  if (!fs.existsSync(src)) return { ok: false, reason: 'SOURCE_DIR_MISSING' };
  const st = fs.statSync(src);
  if (!st.isDirectory()) return { ok: false, reason: 'SOURCE_DIR_NOT_DIRECTORY' };
  // Writable dir must exist and be a directory (no creation here; fail-closed).
  if (!fs.existsSync(APPROVED_WRITABLE_DIR)) return { ok: false, reason: 'WRITABLE_DIR_MISSING' };
  const wst = fs.statSync(APPROVED_WRITABLE_DIR);
  if (!wst.isDirectory()) return { ok: false, reason: 'WRITABLE_DIR_NOT_DIRECTORY' };
  return { ok: true, sourceDir: src, writableDir: APPROVED_WRITABLE_DIR };
}

export function buildBwrapArgs(input = {}) {
  const policy = validateSandboxPolicy(input);
  if (!policy.ok) return policy;
  const commandArgs = Array.isArray(input.commandArgs) ? input.commandArgs : [];
  for (const a of commandArgs) {
    if (typeof a !== 'string') return { ok: false, reason: 'COMMAND_ARG_INVALID' };
  }
  const resolved = resolveApprovedCommand(input.command, commandArgs, policy.sourceDir);
  if (!resolved.ok) return resolved;
  const runtime = systemRuntimeBindArgs(resolved.executables);
  if (!runtime.ok) return runtime;
  const sandboxEnv = buildSandboxEnv(input.env);
  const envArgs = ['--clearenv'];
  for (const [key, value] of Object.entries(sandboxEnv)) envArgs.push('--setenv', key, value);

  const args = [
    '--unshare-net',
    '--die-with-parent',
    '--new-session',
    ...envArgs,
    // WS633: tmpfs must mount BEFORE the source bind, otherwise a sourceDir
    // under /tmp (isolated coding workspaces) is hidden by the tmpfs and
    // bwrap fails exec with ENOENT. Writable bind still mounts after tmpfs.
    '--tmpfs', '/tmp',
    '--ro-bind', policy.sourceDir, policy.sourceDir,
    ...runtime.args,
    '--proc', '/proc',
    '--dev', '/dev',
    '--bind', policy.writableDir, policy.writableDir,
    '--chdir', policy.sourceDir,
    '--',
    resolved.command,
    ...commandArgs,
  ];
  return { ok: true, args, policy, command: resolved.command, commandKind: resolved.kind, systemBinds: SYSTEM_RUNTIME_BINDS, env: sandboxEnv };
}

// WS961 P1: bwrap --version chay duoc trong container/root nhung tao
// namespace bi chan, loi goc bi nuot thanh assert chung chung o smoke.
// Probe chay that mot lenh nho trong sandbox, tra nguyen dong loi goc.
export function probeSandboxUsable(input = {}) {
  const r = runSandboxedCommand({ ...input, command: input.command || 'node',
    commandArgs: input.commandArgs || ['--version'], timeoutMs: input.timeoutMs || 15000 });
  if (r.ok) return { ok: true };
  const detail = String(r.stderr || r.detail || r.error || r.reason || 'không rõ nguyên nhân')
    .trim().split('\n').filter(Boolean).slice(-2).join(' ') || 'không rõ nguyên nhân';
  return { ok: false, reason: r.reason || 'SANDBOX_UNUSABLE', status: r.status ?? null, detail };
}

export function runSandboxedCommand(input = {}) {
  const bwrapPath = input.bwrapPath || 'bwrap';
  const avail = assertBwrapAvailable(bwrapPath);
  if (!avail.ok) return { ok: false, reason: avail.reason, detail: avail.detail };
  const built = buildBwrapArgs(input);
  if (!built.ok) return { ok: false, reason: built.reason };
  const r = spawnSync(bwrapPath, built.args, {
    cwd: built.policy.sourceDir,
    encoding: input.encoding || 'utf8',
    timeout: Number(input.timeoutMs || 30000),
    // Only enough env for the host-side bwrap locator; the sandboxed child
    // environment is defined exclusively by --clearenv/--setenv in built.args.
    env: { PATH: process.env.PATH || '/usr/bin:/bin' },
    maxBuffer: Number(input.maxBuffer || 1024 * 1024),
  });
  if (r.error) return { ok: false, reason: 'SANDBOX_EXEC_ERROR', error: String(r.error.message || r.error), status: r.status, signal: r.signal, env: built.env };
  return { ok: r.status === 0, status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', args: built.args, env: built.env };
}
