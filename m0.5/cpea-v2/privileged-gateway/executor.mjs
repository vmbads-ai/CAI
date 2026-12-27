import { spawnSync } from 'node:child_process';
import { CLASS } from './policy.mjs';

export function executeAllowed(cmd, req) {
  if (!cmd) return { ok:false, status:'DENIED', reason:'NO_COMMAND' };
  // only CLASS A executed in this minimal gateway; B requires configured sudo helper (not configured)
  if (cmd.class === CLASS.B) return { ok:false, status:'DENIED', reason:'SUDO_HELPER_NOT_CONFIGURED', classC_required: true };
  if (cmd.class !== CLASS.A) return { ok:false, status:'DENIED', reason:'NOT_AUTONOMOUS' };

  const timeout = Math.min(Math.max(Number(req.timeout)||10000, 1000), 120000);
  const r = spawnSync(cmd.exe, req.arguments, {
    cwd: req.working_directory,
    encoding: 'utf8',
    timeout,
    shell: false,
    env: { PATH:'/usr/bin:/bin', LANG:'C.UTF-8' },
    maxBuffer: 256 * 1024,
  });
  const stdout = (r.stdout || '').slice(0, 4096);
  const stderr = (r.stderr || '').slice(0, 4096);
  if (r.error) {
    const reason = r.error.code === 'ETIMEDOUT' ? 'TIMEOUT' : 'EXEC_ERROR';
    return { ok:false, status:'FAILED', reason, exitCode: r.status, stdout, stderr: stderr.slice(0,1000) };
  }
  return { ok: r.status === 0, status: r.status === 0 ? 'EXECUTED' : 'FAILED', exitCode: r.status, stdout, stderr };
}
