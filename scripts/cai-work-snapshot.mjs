#!/usr/bin/env node
/**
 * CAI-WORK-838 — one-command WORK snapshot (read-only).
 *
 * Replaces the repeated manual measurement loops (HEAD/census/protected
 * hashes/SHORT metrics/manifest hashing/stale-pointer grep) that WS837
 * needed many shell rounds for. Read-only by construction: git queries,
 * file hashing, and text scans only; never writes.
 *
 * Usage:
 *   node scripts/cai-work-snapshot.mjs [--json] [--root <dir>]
 *     [--files a.md,b.md]... [--stale <substring>]... [--check-short]
 *     [--domain <tag>] [--profile docs|research|code|closeout]
 *     [--verify-manifest <path>]   (WS842: re-hash manifest rows in one run)
 *
 * Exit codes: 0 ok | 1 protected trio not VALID, (--check-short and SHORT
 * invalid), profile FAIL, or --verify-manifest CHANGED/MISSING | 2 usage/git error.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkEnvironment } from './cai-environment-preflight.mjs';

export const SHORT_REL = 'reports/CAI-KNOWLEDGE-BASE/CAI-CHATGPT-HANDOFF-SHORT.md';
export const KB_REL = 'reports/CAI-KNOWLEDGE-BASE';
export const SHORT_MAX_BYTES = 2500;
export const SHORT_REQUIRED_SECTIONS = 7;

function git(root, args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.error) throw new Error(`git ${args[0]} failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
}

const lines = (text) => text.split('\n').filter((l) => l.length > 0);

export function parseStatusPorcelain(text) {
  const out = { staged: [], modified: [], untracked: [] };
  for (const line of lines(text)) {
    const x = line[0];
    const y = line[1];
    const file = line.slice(3);
    if (x === '?' && y === '?') out.untracked.push(file);
    else {
      if (x !== ' ' && x !== '?') out.staged.push(file);
      if (y === 'M' || y === 'D') out.modified.push(file);
    }
  }
  return out;
}

export function sha256Of(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function shortMetrics(buf) {
  const text = buf.toString('utf8');
  const firstLine = text.split('\n').find((l) => l.trim()) || '';
  const sections = (text.match(/^## \d+\./gm) || []).length;
  return {
    bytes: buf.length,
    sha256: sha256Of(buf),
    sections,
    firstLineOk: /^# CAI CHATGPT HANDOFF\b/.test(firstLine),
  };
}

export function hashFiles(root, files) {
  return files.map((rel) => {
    const abs = path.join(root, rel);
    let buf;
    try {
      buf = fs.readFileSync(abs);
    } catch (e) {
      throw new Error(`cannot hash missing file: ${rel} (${e.code || e.message})`);
    }
    return { path: rel, sha256: sha256Of(buf), bytes: buf.length };
  });
}

export function scanStaleInDir(dir, patterns) {
  const hits = [];
  if (!patterns.length || !fs.existsSync(dir)) return hits;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.md')) continue;
    const abs = path.join(dir, name);
    const textLines = fs.readFileSync(abs, 'utf8').split('\n');
    textLines.forEach((line, i) => {
      for (const p of patterns) {
        if (p && line.includes(p)) hits.push({ file: name, line: i + 1, pattern: p, text: line.trim() });
      }
    });
  }
  return hits;
}

// WS839 pilot P3: domain tags over KB15 lessons (existing tool, no engine).
// Map is data in this script; lesson rows themselves stay in KB15 as source of truth.
export const DOMAIN_TAGS = Object.freeze({
  census: ['L-02', 'L-03'],
  testing: ['L-01', 'L-02', 'L-06', 'L-07'],
  handoff: ['L-04', 'L-12'],
  clipboard: ['L-12'],
  'hash-manifest': ['L-04', 'L-05', 'L-11', 'L-14'],
  'runtime-e2e': ['L-09', 'L-10'],
  'fail-closed': ['L-10'],
  research: ['L-08', 'L-13'],
  efficiency: ['L-05', 'L-14'],
});

export function parseLessons(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!/^\|\s*L-\d+\s*\|/.test(line)) continue;
    const cells = line.split('|').map((c) => c.trim());
    rows.push({ id: cells[1], pattern: cells[2] || '', line: line.trim() });
  }
  return rows;
}

export function lessonsForDomainText(text, domain) {
  const ids = DOMAIN_TAGS[domain];
  if (!ids) throw new Error(`unknown domain: ${domain} (available: ${Object.keys(DOMAIN_TAGS).join(', ')})`);
  return parseLessons(text).filter((r) => ids.includes(r.id));
}

export function lessonsForDomain(root, domain) {
  const kb15 = path.join(root, KB_REL, '15-EXECUTION-LESSONS.md');
  return lessonsForDomainText(fs.readFileSync(kb15, 'utf8'), domain);
}

// WS842: verify a frozen manifest by hash instead of re-reading its files.
// Parses markdown rows `| \`path\` | \`sha256\` | bytes |` (the format this
// script emits and manifests freeze); rows without a full 64-hex hash
// (e.g. the manifest's own self-row) are skipped by construction.
export function parseManifestHashRows(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const m = line.match(/^\|\s*`([^`]+)`\s*\|\s*`([0-9a-f]{64})`\s*\|\s*(\d+)\s*\|/);
    if (m) rows.push({ path: m[1], sha256: m[2], bytes: Number(m[3]) });
  }
  return rows;
}

export function verifyManifestRows(root, rows) {
  return rows.map((r) => {
    const abs = path.isAbsolute(r.path) ? r.path : path.join(root, r.path);
    if (!fs.existsSync(abs)) {
      return { ...r, status: 'MISSING', actualSha256: null, actualBytes: null };
    }
    const buf = fs.readFileSync(abs);
    const actualSha256 = sha256Of(buf);
    return {
      ...r,
      status: actualSha256 === r.sha256 ? 'MATCH' : 'CHANGED',
      actualSha256,
      actualBytes: buf.length,
    };
  });
}

// WS839 pilot P4: self-running checks per WORK type, evaluated from the snapshot only.
// WS842: `closeout` is the single end-of-WORK gate (all four snapshot checks).
export const WORK_PROFILES = Object.freeze({
  docs: ['protected-valid', 'short-valid'],
  research: ['protected-valid', 'nothing-staged', 'census-present'],
  code: ['protected-valid', 'nothing-staged', 'census-present'],
  closeout: ['protected-valid', 'short-valid', 'nothing-staged', 'census-present'],
});

function runCheck(name, snap) {
  switch (name) {
    case 'protected-valid':
      return { name, pass: snap.protected.state === 'ENVIRONMENT_VALID', detail: snap.protected.state };
    case 'short-valid':
      return { name, pass: shortValid(snap.short), detail: snap.short ? `${snap.short.bytes}B/${snap.short.sections}sections` : 'SHORT missing' };
    case 'nothing-staged':
      return { name, pass: snap.census.staged === 0, detail: `staged=${snap.census.staged}` };
    case 'census-present':
      return { name, pass: snap.census.tracked > 0 && snap.census.reportsOnDisk > 0, detail: `tracked=${snap.census.tracked} reportsOnDisk=${snap.census.reportsOnDisk}` };
    default:
      throw new Error(`unknown check: ${name}`);
  }
}

export function evaluateProfile(snap, profile) {
  const names = WORK_PROFILES[profile];
  if (!names) throw new Error(`unknown profile: ${profile} (available: ${Object.keys(WORK_PROFILES).join(', ')})`);
  const checks = names.map((n) => runCheck(n, snap));
  return { profile, checks, pass: checks.every((c) => c.pass) };
}

export function buildSnapshot(root, opts = {}) {
  const head = git(root, ['rev-parse', 'HEAD']).trim();
  const branch = git(root, ['branch', '--show-current']).trim();
  const status = parseStatusPorcelain(git(root, ['status', '--porcelain']));
  const trackedList = lines(git(root, ['ls-files']));
  const untrackedExpanded = lines(git(root, ['ls-files', '--others', '--exclude-standard']));
  const reportsTracked = lines(git(root, ['ls-files', 'reports'])).length;
  const reportsUntrackedGit = lines(git(root, ['ls-files', '--others', '--exclude-standard', 'reports'])).length;
  // Historical KB formula (WS837/KB03): on-disk files under reports/ minus tracked.
  // Differs from git count by ignored files (e.g. *.bak-* backups) — report both, labeled.
  let reportsOnDisk = 0;
  const reportsDir = path.join(root, 'reports');
  if (fs.existsSync(reportsDir)) {
    const stack = [reportsDir];
    while (stack.length) {
      const dir = stack.pop();
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) stack.push(p);
        else if (ent.isFile()) reportsOnDisk += 1;
      }
    }
  }
  const reportsUntrackedOnDisk = Math.max(0, reportsOnDisk - reportsTracked);

  const preflight = checkEnvironment(root);
  const protectedSummary = {
    state: preflight.state,
    exitCode: preflight.exitCode,
    files: preflight.files.map((f) => ({ path: f.path, status: f.status })),
  };

  let short = null;
  const shortAbs = path.join(root, SHORT_REL);
  if (fs.existsSync(shortAbs)) short = shortMetrics(fs.readFileSync(shortAbs));

  const fileHashes = opts.files && opts.files.length ? hashFiles(root, opts.files) : [];
  const staleHits = scanStaleInDir(path.join(root, KB_REL), opts.stalePatterns || []);
  // WS842: manifest re-verification (evidence reuse gate). Rows are compared
  // against current file hashes; reuse of old evidence is valid only when
  // every row MATCHes (principle: never reuse after HEAD/source changed).
  let manifestVerify = null;
  if (opts.verifyManifest) {
    const mAbs = path.isAbsolute(opts.verifyManifest) ? opts.verifyManifest : path.join(root, opts.verifyManifest);
    if (!fs.existsSync(mAbs)) throw new Error(`manifest not found: ${opts.verifyManifest}`);
    const rows = verifyManifestRows(root, parseManifestHashRows(fs.readFileSync(mAbs, 'utf8')));
    manifestVerify = {
      path: opts.verifyManifest,
      rows,
      matched: rows.filter((r) => r.status === 'MATCH').length,
      changed: rows.filter((r) => r.status === 'CHANGED').length,
      missing: rows.filter((r) => r.status === 'MISSING').length,
    };
  }
  const lessons = opts.domain ? lessonsForDomain(root, opts.domain) : [];
  const profileResult = opts.profile ? evaluateProfile(
    { census: { tracked: trackedList.length, staged: status.staged.length, reportsOnDisk }, protected: protectedSummary, short },
    opts.profile,
  ) : null;

  return {
    head,
    branch,
    census: {
      tracked: trackedList.length,
      staged: status.staged.length,
      modified: status.modified.length,
      untrackedEntries: status.untracked.length,
      untrackedExpanded: untrackedExpanded.length,
      modifiedFiles: status.modified,
      reportsTracked,
      reportsUntrackedGit,
      reportsOnDisk,
      reportsUntrackedOnDisk,
      reportsTotal: reportsOnDisk,
    },
    protected: protectedSummary,
    short,
    fileHashes,
    staleHits,
    staleChecked: (opts.stalePatterns || []).length,
    manifestVerify,
    lessons,
    profileResult,
  };
}

export function shortValid(short) {
  return !!short && short.bytes <= SHORT_MAX_BYTES && short.sections === SHORT_REQUIRED_SECTIONS && short.firstLineOk;
}

export function formatText(snap) {
  const c = snap.census;
  const out = [];
  out.push(`HEAD ${snap.head} (${snap.branch})`);
  out.push(`tracked=${c.tracked} staged=${c.staged} modified=${c.modified} untracked_entries=${c.untrackedEntries} untracked_expanded=${c.untrackedExpanded}`);
  out.push(`reports tracked=${c.reportsTracked} untrackedGit=${c.reportsUntrackedGit} untrackedOnDisk=${c.reportsUntrackedOnDisk} onDisk=${c.reportsOnDisk}`);
  if (c.modifiedFiles.length) out.push(`modified_files: ${c.modifiedFiles.join(', ')}`);
  out.push(`protected ${snap.protected.state}`);
  for (const f of snap.protected.files) out.push(`  ${f.status} ${f.path}`);
  if (snap.short) {
    out.push(`SHORT bytes=${snap.short.bytes} sha256=${snap.short.sha256} sections=${snap.short.sections} firstLineOk=${snap.short.firstLineOk} valid=${shortValid(snap.short)}`);
  } else {
    out.push('SHORT missing');
  }
  if (snap.fileHashes.length) {
    out.push('file_hashes (markdown rows):');
    out.push('| File | SHA-256 | Bytes |');
    out.push('|---|---|---|');
    for (const f of snap.fileHashes) out.push(`| \`${f.path}\` | \`${f.sha256}\` | ${f.bytes} |`);
  }
  if (snap.profileResult) {
    const r = snap.profileResult;
    out.push(`profile ${r.profile}: ${r.pass ? 'PASS' : 'FAIL'}`);
    for (const c of r.checks) out.push(`  ${c.pass ? 'ok' : 'FAIL'} ${c.name} (${c.detail})`);
  }
  if (snap.lessons && snap.lessons.length) {
    out.push(`lessons domain hits=${snap.lessons.length}:`);
    for (const l of snap.lessons) out.push(`  ${l.id}: ${l.pattern}`);
  }
  if (snap.staleChecked > 0) {
    // WS842: zero hits is a valid result and must be visible, not silent.
    out.push(`stale_scan hits=${snap.staleHits.length}:`);
    for (const h of snap.staleHits) out.push(`  ${h.file}:${h.line} [${h.pattern}] ${h.text}`);
  }
  if (snap.manifestVerify) {
    const mv = snap.manifestVerify;
    out.push(`manifest_verify ${mv.path}: rows=${mv.rows.length} match=${mv.matched} changed=${mv.changed} missing=${mv.missing}`);
    for (const r of mv.rows) {
      out.push(r.status === 'MATCH'
        ? `  MATCH ${r.path}`
        : `  ${r.status} ${r.path} (expected ${r.sha256.slice(0, 12)}…, actual ${r.actualSha256 ? r.actualSha256.slice(0, 12) + '…' : '—'})`);
    }
  }
  return out.join('\n') + '\n';
}

function parseArgs(argv) {
  const opts = { root: null, json: false, files: [], stalePatterns: [], checkShort: false, help: false, domain: null, profile: null, verifyManifest: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--json') { opts.json = true; continue; }
    if (a === '--check-short') { opts.checkShort = true; continue; }
    if (a === '--help' || a === '-h') { opts.help = true; continue; }
    if (a === '--root') { opts.root = argv[++i] ?? null; continue; }
    if (a.startsWith('--root=')) { opts.root = a.slice('--root='.length); continue; }
    if (a === '--files') { opts.files.push(...(argv[++i] || '').split(',').filter(Boolean)); continue; }
    if (a.startsWith('--files=')) { opts.files.push(...a.slice('--files='.length).split(',').filter(Boolean)); continue; }
    if (a === '--stale') { opts.stalePatterns.push(argv[++i] ?? ''); continue; }
    if (a.startsWith('--stale=')) { opts.stalePatterns.push(a.slice('--stale='.length)); continue; }
    if (a === '--domain') { opts.domain = argv[++i] ?? null; continue; }
    if (a.startsWith('--domain=')) { opts.domain = a.slice('--domain='.length); continue; }
    if (a === '--profile') { opts.profile = argv[++i] ?? null; continue; }
    if (a.startsWith('--profile=')) { opts.profile = a.slice('--profile='.length); continue; }
    if (a === '--verify-manifest') { opts.verifyManifest = argv[++i] ?? null; continue; }
    if (a.startsWith('--verify-manifest=')) { opts.verifyManifest = a.slice('--verify-manifest='.length); continue; }
    throw new Error(`unknown argument: ${a}`);
  }
  return opts;
}

function main(argv) {
  let opts;
  try { opts = parseArgs(argv); } catch (e) {
    process.stderr.write(`cai-work-snapshot: ${e.message}\n`);
    return 2;
  }
  if (opts.help) {
    process.stdout.write('usage: cai-work-snapshot [--json] [--root <dir>] [--files a,b] [--stale <substr>] [--check-short] [--domain <tag>] [--profile docs|research|code|closeout] [--verify-manifest <path>]\n');
    return 0;
  }
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const root = opts.root ? path.resolve(opts.root) : path.resolve(scriptDir, '..');
  let snap;
  try {
    snap = buildSnapshot(root, opts);
  } catch (e) {
    process.stderr.write(`cai-work-snapshot: ${e.message}\n`);
    return 2;
  }
  // WORK903 lifecycle gate: closeout profile also requires knowledge-governance drift=0.
  if (opts.profile === 'closeout') {
    const govPath = path.join(scriptDir, 'cai-knowledge-governance.mjs');
    if (fs.existsSync(govPath)) {
      const g = spawnSync(process.execPath, [govPath, '--check', '--root', root], { encoding: 'utf8' });
      if (g.status !== 0) {
        process.stderr.write(`cai-work-snapshot: governance drift gate failed (exit ${g.status})\n${g.stdout || ''}`);
        return 2;
      }
    }
  }
  process.stdout.write(opts.json ? JSON.stringify(snap, null, 1) + '\n' : formatText(snap));
  if (snap.protected.state !== 'ENVIRONMENT_VALID') return 1;
  if (opts.checkShort && !shortValid(snap.short)) return 1;
  if (snap.profileResult && !snap.profileResult.pass) return 1;
  if (snap.manifestVerify && (snap.manifestVerify.changed > 0 || snap.manifestVerify.missing > 0)) return 1;
  return 0;
}

const isMain = process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`;
if (isMain) {
  process.exitCode = main(process.argv.slice(2));
}
