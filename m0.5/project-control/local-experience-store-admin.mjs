#!/usr/bin/env node
/**
 * WS680 Phase A experience store administration (offline, explicit paths).
 *
 * Approved production location (Owner decision, WS680):
 *   dir  ~/.local/share/cai/experience   (mode 0700)
 *   file ~/.local/share/cai/experience/experience-log.jsonl (mode 0600)
 *
 * Commands (all take --dir <dir>; default is the approved dir):
 *   init     [--apply]            dry-run prints the plan; --apply creates
 *   health                        inspectExperienceStore JSON (exit 0/1/2)
 *   backup   [--dest <dir>]       timestamped snapshot + .sha256 sidecar
 *   restore --from <snapshot> [--apply]
 *                                 dry-run verifies; --apply backs up the
 *                                 current store first, then atomically
 *                                 replaces it and re-checks health.
 *
 * Weekly snapshots are produced by invoking `backup` on a schedule by the
 * operator (cron/host automation is out of scope for this script).
 * This script never enables a mode, never dispatches, and writes only
 * under the explicit --dir/--dest paths.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { inspectExperienceStore, EXPERIENCE_STORE_FILE_DEFAULT } from './adaptive-experience.mjs';

export const APPROVED_STORE_DIR = path.join(os.homedir(), '.local/share/cai/experience');
export const APPROVED_STORE_FILE = path.join(APPROVED_STORE_DIR, EXPERIENCE_STORE_FILE_DEFAULT);
export const STORE_DIR_MODE = 0o700;
export const STORE_FILE_MODE = 0o600;

const sha256File = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

function ensurePerms(p, mode) {
  try { fs.chmodSync(p, mode); } catch {}
}
function modeOf(p) {
  try { return (fs.statSync(p).mode & 0o777).toString(8).padStart(3, '0'); } catch { return null; }
}

export function planInit(dir) {
  const file = path.join(dir, EXPERIENCE_STORE_FILE_DEFAULT);
  return {
    dir, file,
    dirExists: fs.existsSync(dir),
    fileExists: fs.existsSync(file),
    dirMode: STORE_DIR_MODE.toString(8).padStart(3, '0'),
    fileMode: STORE_FILE_MODE.toString(8).padStart(3, '0'),
    actions: [
      `mkdir -p ${dir} (mode 0700)`,
      `create empty ${file} if absent (mode 0600; never truncates existing data)`,
    ],
  };
}

export function initStore(dir, { apply = false } = {}) {
  const plan = planInit(dir);
  if (!apply) return { ok: true, dryRun: true, plan };
  fs.mkdirSync(dir, { recursive: true, mode: STORE_DIR_MODE });
  ensurePerms(dir, STORE_DIR_MODE);
  if (!fs.existsSync(plan.file)) {
    fs.writeFileSync(plan.file, '', { mode: STORE_FILE_MODE, flag: 'wx' });
  }
  ensurePerms(plan.file, STORE_FILE_MODE);
  return {
    ok: true, dryRun: false, plan,
    dirModeAfter: modeOf(dir), fileModeAfter: modeOf(plan.file),
  };
}

export function healthStore(dir) {
  const file = path.join(dir, EXPERIENCE_STORE_FILE_DEFAULT);
  const health = inspectExperienceStore(file);
  return {
    ok: health.status !== 'BLOCKED',
    status: health.status,
    reason: health.reason,
    file,
    exists: health.exists,
    bytes: health.bytes, lines: health.lines, valid: health.valid, verified: health.verified,
    corrupt: health.corrupt, duplicates: health.duplicates,
    dirMode: modeOf(dir), fileMode: modeOf(file),
  };
}

export function backupStore(dir, { destDir = null } = {}) {
  const file = path.join(dir, EXPERIENCE_STORE_FILE_DEFAULT);
  if (!fs.existsSync(file)) return { ok: false, reason: 'STORE_MISSING', file };
  const dest = destDir ? path.resolve(destDir) : path.join(dir, 'snapshots');
  fs.mkdirSync(dest, { recursive: true, mode: STORE_DIR_MODE });
  ensurePerms(dest, STORE_DIR_MODE);
  const name = `experience-log.${stamp()}.jsonl`;
  const target = path.join(dest, name);
  fs.copyFileSync(file, target);
  ensurePerms(target, STORE_FILE_MODE);
  const sha256 = sha256File(target);
  fs.writeFileSync(`${target}.sha256`, `${sha256}  ${name}\n`, { mode: STORE_FILE_MODE });
  const srcSha = sha256File(file);
  return { ok: srcSha === sha256, reason: srcSha === sha256 ? null : 'COPY_HASH_MISMATCH', source: file, dest: target, sha256, bytes: fs.statSync(target).size };
}

export function restoreStore(dir, { from, apply = false } = {}) {
  const file = path.join(dir, EXPERIENCE_STORE_FILE_DEFAULT);
  if (!from) return { ok: false, reason: 'SNAPSHOT_REQUIRED' };
  const src = path.resolve(from);
  if (!fs.existsSync(src)) return { ok: false, reason: 'SNAPSHOT_MISSING', from: src };
  const srcSha = sha256File(src);
  const sidecar = `${src}.sha256`;
  let sidecarOk = null;
  if (fs.existsSync(sidecar)) {
    const recorded = fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
    sidecarOk = recorded === srcSha;
    if (!sidecarOk) return { ok: false, reason: 'SNAPSHOT_HASH_MISMATCH', from: src, expected: recorded, actual: srcSha };
  }
  const before = fs.existsSync(file) ? healthStore(dir) : null;
  if (!apply) {
    return { ok: true, dryRun: true, from: src, sha256: srcSha, sidecarVerified: sidecarOk, current: before,
      plan: [`back up current store to ${path.join(dir, 'snapshots')}/pre-restore-<ts> (if present)`, `atomically replace ${file} with snapshot (mode 0600)`, 're-run health check'] };
  }
  let preBackup = null;
  if (fs.existsSync(file)) {
    const b = backupStore(dir, {});
    if (!b.ok) return { ok: false, reason: 'PRE_RESTORE_BACKUP_FAILED', backup: b };
    preBackup = b.dest;
  }
  fs.mkdirSync(dir, { recursive: true, mode: STORE_DIR_MODE });
  ensurePerms(dir, STORE_DIR_MODE);
  const tmp = `${file}.restore-tmp-${process.pid}`;
  fs.copyFileSync(src, tmp);
  ensurePerms(tmp, STORE_FILE_MODE);
  fs.renameSync(tmp, file);
  ensurePerms(file, STORE_FILE_MODE);
  const afterSha = sha256File(file);
  const health = healthStore(dir);
  return { ok: afterSha === srcSha && health.status !== 'BLOCKED', reason: afterSha === srcSha ? null : 'RESTORE_HASH_MISMATCH',
    from: src, sha256: srcSha, preRestoreBackup: preBackup, health };
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/local-experience-store-admin.mjs <init|health|backup|restore> [--dir <dir>] [--apply] [--dest <dir>] [--from <snapshot>]',
    `Default dir: ${APPROVED_STORE_DIR} (dir 0700, file 0600). init/restore are dry-run unless --apply.`,
  ].join('\n'));
}

async function main(argv) {
  const cmd = argv[0];
  const get = (k) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null; };
  const dir = get('--dir') ? path.resolve(get('--dir')) : APPROVED_STORE_DIR;
  const apply = argv.includes('--apply');
  if (cmd === 'init') {
    const r = initStore(dir, { apply });
    console.log(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 2;
  }
  if (cmd === 'health') {
    const r = healthStore(dir);
    console.log(JSON.stringify(r, null, 2));
    return r.status === 'BLOCKED' ? 2 : r.status === 'DEGRADED' ? 1 : 0;
  }
  if (cmd === 'backup') {
    const r = backupStore(dir, { destDir: get('--dest') });
    console.log(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 2;
  }
  if (cmd === 'restore') {
    const r = restoreStore(dir, { from: get('--from'), apply });
    console.log(JSON.stringify(r, null, 2));
    return r.ok ? 0 : 2;
  }
  usage();
  return 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main(process.argv.slice(2)).then(c => { process.exitCode = c; }).catch(e => { console.error(e); process.exitCode = 1; });
}
