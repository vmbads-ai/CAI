#!/usr/bin/env node
/**
 * CAI-WORK-765 — canonical-environment preflight (read-only).
 *
 * Verifies the three protected runtime files exist at their canonical
 * paths and match the CURRENT-1 SHA-256 baseline (WS761/WS763):
 *   ENVIRONMENT_VALID      all present, all hashes match     (exit 0)
 *   ENVIRONMENT_INVALID    at least one present file mismatches (exit 1)
 *   ENVIRONMENT_UNVERIFIED at least one file missing/unreadable,
 *                          none mismatched                  (exit 2)
 *
 * Read-only by construction: the script only stat()s and hash-reads the
 * three files. It never prints file contents, never writes, creates,
 * restores, or overwrites anything.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const EXPECTED = Object.freeze([
  ['m0.5/approval-broker/src/lock.js', 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0'],
  ['m0.5/approval-broker/src/wal.js', '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007'],
  ['m0.5/project-control/TASK-LEDGER.json', '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391'],
]);

function parseArgs(argv) {
  const opts = { root: null, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') { opts.json = true; continue; }
    if (a === '--root') { opts.root = argv[++i] ?? null; continue; }
    if (a.startsWith('--root=')) { opts.root = a.slice('--root='.length); continue; }
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

export function checkEnvironment(root) {
  const results = [];
  for (const [rel, expected] of EXPECTED) {
    const abs = path.join(root, rel);
    let entry;
    try {
      const bytes = fs.readFileSync(abs);
      const actual = crypto.createHash('sha256').update(bytes).digest('hex');
      entry = { path: rel, status: actual === expected ? 'MATCH' : 'MISMATCH', expected, actual };
    } catch (e) {
      entry = { path: rel, status: e?.code === 'ENOENT' ? 'MISSING' : 'UNREADABLE', expected, actual: null };
    }
    results.push(entry);
  }
  let state;
  if (results.some((r) => r.status === 'MISMATCH')) state = 'ENVIRONMENT_INVALID';
  else if (results.some((r) => r.status !== 'MATCH')) state = 'ENVIRONMENT_UNVERIFIED';
  else state = 'ENVIRONMENT_VALID';
  const exitCode = state === 'ENVIRONMENT_VALID' ? 0 : state === 'ENVIRONMENT_INVALID' ? 1 : 2;
  return { state, exitCode, root, files: results };
}

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); }
  catch (e) {
    process.stderr.write(`cai-environment-preflight: ${e.message}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write('usage: cai-environment-preflight [--root <dir>] [--json]\n');
    return 0;
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const root = opts.root ? path.resolve(opts.root) : path.resolve(scriptDir, '..');
  const report = checkEnvironment(root);
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 1) + '\n');
  } else {
    for (const f of report.files) {
      process.stdout.write(`${f.status} ${f.path} expected=${f.expected} actual=${f.actual ?? '-'}\n`);
    }
    process.stdout.write(`ENVIRONMENT_STATE ${report.state}\n`);
  }
  return report.exitCode;
}

const isMain = process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (isMain) {
  process.exitCode = main(process.argv.slice(2));
}
