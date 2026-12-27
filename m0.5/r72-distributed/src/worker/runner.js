import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { normalizePath, PROTECTED_PATHS } from '../protocol/task.js';
import { buildManifest } from '../workspace/layout.js';

const SAFE_CMD_RE = /^[A-Za-z0-9_./:@%+=,-]+(?: [A-Za-z0-9_./:@%+=,{}"'\\[\]-]+)*$/;

export function assertCommandAllowed(cmd, allowedCommands) {
  if (typeof cmd !== 'string' || !cmd.trim()) throw Object.assign(new Error('EMPTY_COMMAND'), {code:'EMPTY_COMMAND'});
  if (!SAFE_CMD_RE.test(cmd)) throw Object.assign(new Error('UNSAFE_COMMAND_CHARS'), {code:'UNSAFE_COMMAND_CHARS'});
  if (/[;&|`$()<>]/.test(cmd) || cmd.includes('\n') || cmd.includes('\r')) throw Object.assign(new Error('UNSAFE_COMMAND_METACHAR'), {code:'UNSAFE_COMMAND_METACHAR'});
  if (!Array.isArray(allowedCommands) || !allowedCommands.includes(cmd)) throw Object.assign(new Error('COMMAND_NOT_ALLOWED'), {code:'COMMAND_NOT_ALLOWED'});
}

export function runTaskLocally({ task, workDir, outDir, logDir }) {
  // Hard gates
  if (!task || typeof task !== 'object') throw Object.assign(new Error('INVALID_TASK'), {code:'INVALID_TASK'});
  if (task.providerAuthorization?.authorized !== false) {
    return { ok: false, status: 'REJECTED', reason: 'PROVIDER_AUTH_REQUIRED', exitCode: null, tests: { ran: false, status: 'NOT_RUN' } };
  }
  for (const p of [...(task.scope||[]), ...(task.fileOwnership||[])].map(normalizePath)) {
    if (!p) return { ok:false, status:'REJECTED', reason:'INVALID_SCOPE_PATH', exitCode:null, tests:{ran:false,status:'NOT_RUN'} };
    if (PROTECTED_PATHS.includes(p)) return { ok:false, status:'REJECTED', reason:'PROTECTED_PATH', exitCode:null, tests:{ran:false,status:'NOT_RUN'} };
  }

  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  const started = Date.now();
  const commandResults = [];
  let ok = true;

  for (const cmd of (task.commands || [])) {
    try {
      assertCommandAllowed(cmd, task.allowedCommands);
    } catch (e) {
      commandResults.push({ cmd, status: 'REJECTED', error: e.code || String(e.message) });
      ok = false;
      break;
    }
    const r = spawnSync('bash', ['-lc', cmd], { cwd: workDir, encoding: 'utf8', timeout: Math.min((task.timeoutSeconds||60), 300) * 1000, maxBuffer: 5*1024*1024, env: { ...process.env, CAI_PROVIDER_AUTH: 'false' } });
    const entry = { cmd, status: r.status === 0 ? 'PASS' : 'FAIL', exitCode: r.status, signal: r.signal, stderrTail: (r.stderr||'').slice(-2000) };
    commandResults.push(entry);
    fs.writeFileSync(path.join(logDir, `cmd-${commandResults.length}.stdout.log`), r.stdout || '');
    fs.writeFileSync(path.join(logDir, `cmd-${commandResults.length}.stderr.log`), r.stderr || '');
    if (r.status !== 0) { ok = false; break; }
  }

  // collect changed files list from git if available; else empty
  let changedFiles = [];
  const git = spawnSync('git', ['status', '--porcelain'], { cwd: workDir, encoding: 'utf8' });
  if (git.status === 0) {
    changedFiles = git.stdout.split('\n').filter(Boolean).map(l => l.slice(3).trim()).map(normalizePath).filter(Boolean);
  }

  const result = {
    taskId: task.taskId,
    taskHash: task.taskHash,
    baseRevision: task.baseRevision,
    status: ok ? 'COMPLETED' : 'FAILED',
    exitCode: commandResults.length ? commandResults[commandResults.length-1].exitCode : 0,
    commandResults,
    changedFiles,
    tests: { ran: commandResults.length > 0, passed: commandResults.filter(c=>c.status==='PASS').length, failed: commandResults.filter(c=>c.status==='FAIL').length, skipped: 0, status: ok ? 'PASS' : 'FAIL' },
    resourceUsage: { wallMs: Date.now() - started },
    finishedAt: new Date().toISOString()
  };

  // Export result package
  fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  // manifest for outDir
  const files = fs.readdirSync(outDir).filter(f => fs.statSync(path.join(outDir,f)).isFile());
  const manifest = buildManifest(outDir, files);
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), manifest.files.map(e => `${e.sha256}  ${e.path}`).join('\n') + '\n');

  return { ok, status: result.status, result, manifest };
}
