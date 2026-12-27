import { spawnSync } from 'node:child_process';

export const DEFAULT_SSH_OPTS = Object.freeze([
  '-o','BatchMode=yes',
  '-o','ConnectTimeout=8',
  '-o','StrictHostKeyChecking=yes',
  '-o','ServerAliveInterval=15',
  '-o','ServerAliveCountMax=3'
]);

export function assertAdminTarget(target) {
  if (typeof target !== 'string') throw new Error('INVALID_TARGET');
  // fail closed: require explicit admin@host, no root, no alias
  if (!/^admin@[A-Za-z0-9._:-]+$/.test(target)) {
    const err = new Error('TARGET_NOT_ADMIN');
    err.code = 'TARGET_NOT_ADMIN';
    throw err;
  }
  if (target.startsWith('root@') || target === 'tvbox') throw Object.assign(new Error('ROOT_TARGET_FORBIDDEN'), {code:'ROOT_TARGET_FORBIDDEN'});
}

export function buildSshArgs(target, remoteCmd, extraOpts=[]) {
  assertAdminTarget(target);
  if (typeof remoteCmd !== 'string' || !remoteCmd.length) throw new Error('INVALID_REMOTE_CMD');
  return [...DEFAULT_SSH_OPTS, ...extraOpts, target, remoteCmd];
}

export function buildScpArgs(target, srcs, dest, direction='upload', extraOpts=[]) {
  assertAdminTarget(target);
  if (!Array.isArray(srcs) || srcs.length === 0) throw new Error('INVALID_SRCS');
  const base = ['-o','BatchMode=yes','-o','ConnectTimeout=8','-o','StrictHostKeyChecking=yes', ...extraOpts];
  if (direction === 'upload') return [...base, ...srcs, `${target}:${dest}`];
  if (direction === 'download') return [...base, ...srcs.map(s => `${target}:${s}`), dest];
  throw new Error('INVALID_DIRECTION');
}

export function run(cmd, args, { timeoutMs=120000 } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 10*1024*1024 });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message||r.error) : null };
}
