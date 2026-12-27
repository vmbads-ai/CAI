import { spawnSync } from 'node:child_process';

export const DEFAULT_ADMIN_ALIAS = 'tvbox-admin';
export const DEFAULT_ROOT_ALIAS = 'tvbox-root';

export function assertAliasAllowed(alias, { allowRoot = false } = {}) {
  if (alias === DEFAULT_ADMIN_ALIAS) return;
  if (alias === DEFAULT_ROOT_ALIAS) {
    if (allowRoot) return;
    throw Object.assign(new Error('ROOT_ALIAS_REQUIRES_EXPLICIT_PRIVILEGE'), { code: 'NEEDS_EXPLICIT_PRIVILEGE_APPROVAL' });
  }
  throw Object.assign(new Error('ALIAS_NOT_ALLOWED'), { code: 'ALIAS_NOT_ALLOWED' });
}

export function sshArgs(alias, remoteCmd, { allowRoot = false, extra = [] } = {}) {
  assertAliasAllowed(alias, { allowRoot });
  if (typeof remoteCmd !== 'string' || !remoteCmd) throw new Error('INVALID_REMOTE_CMD');
  return [...extra, alias, remoteCmd];
}

export function runSsh(alias, remoteCmd, opts = {}) {
  const args = sshArgs(alias, remoteCmd, opts);
  const r = spawnSync('ssh', args, { encoding: 'utf8', timeout: opts.timeoutMs ?? 30000, maxBuffer: 5 * 1024 * 1024 });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error ? String(r.error.message || r.error) : null };
}

export function parseRemoteMetrics(stdout) {
  const out = {};
  for (const line of stdout.split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  const [la1] = (out.LOAD || '999').split(/\s+/);
  const [memTotal, memUsed, memAvail] = (out.RAM_MB || '0 0 0').split(/\s+/).map(Number);
  const [swapTotal, swapUsed] = (out.SWAP_MB || '0 0').split(/\s+/).map(Number);
  return {
    availableMB: Number(out.RAM_AVAIL_MB ?? memAvail ?? 0),
    totalMB: Number(out.RAM_TOTAL_MB ?? memTotal ?? 0),
    swapUsedMB: Number(out.SWAP_USED_MB ?? swapUsed ?? 0),
    load1: Number(out.LOAD1 ?? la1 ?? 999),
    cpus: Number(out.CPUS ?? 1),
    diskFreeMB: Number(out.DISK_FREE_MB ?? 0),
    opencodeProcs: Number(out.OPENCODE_PROCS ?? 0),
    raw: out
  };
}
