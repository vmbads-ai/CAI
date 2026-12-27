#!/usr/bin/env node
/**
 * WS585 reproducible offline MVP packager.
 *
 * Copies exactly the files listed in HANDOFF_TIERS.mvp (the single source
 * of truth in local-handoff-check.mjs) from this repository into a new
 * output directory, preserving relative paths, then runs the tier checker
 * against the package it just created. The destination must not already
 * exist and must resolve outside the source repository; on any failure
 * the partially created destination is removed so a failed pack never
 * leaves a half package behind. Nothing in the source tree is modified.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HANDOFF_TIERS, checkHandoffPackage } from './local-handoff-check.mjs';

export const LOCAL_MVP_PACK_SCHEMA = 'cai-offline-mvp-pack-v1';
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

function failure(code, message, errors = undefined, exitCode = 1) {
  const error = { code, message };
  if (errors) error.errors = errors;
  return { ok: false, error, exitCode };
}
function notGrantedAuthorization() {
  return {
    required: true,
    granted: false,
    decision: 'NOT_GRANTED',
    reason: 'NO_AUTHORIZATION_EVALUATION_IN_MVP_PACK',
  };
}
function canonicalize(input, cwd = process.cwd()) {
  const resolved = path.resolve(cwd, String(input || ''));
  const missing = [];
  let existing = resolved;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) break;
    missing.unshift(path.basename(existing));
    existing = parent;
  }
  let real = existing;
  try { real = fs.realpathSync(existing); } catch { /* lexical ancestor */ }
  return missing.length ? path.join(real, ...missing) : real;
}
function isWithin(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

export function packMvpTier({ outPath, sourceRoot = REPO_ROOT, cwd = process.cwd() } = {}) {
  if (typeof outPath !== 'string' || !outPath.trim()) {
    return failure('OUTPUT_REQUIRED', 'an output directory path is required (--out)');
  }
  const source = canonicalize(sourceRoot, cwd);
  const out = canonicalize(outPath, cwd);

  if (out === path.parse(out).root) {
    return failure('OUTPUT_TOO_BROAD', 'the filesystem root is not an acceptable package destination');
  }
  if (isWithin(out, source)) {
    return failure('OUTPUT_INSIDE_SOURCE', 'package destination must be outside the source repository');
  }
  if (out === source) {
    return failure('OUTPUT_EQUALS_SOURCE', 'package destination must differ from the source repository');
  }
  if (fs.existsSync(out)) {
    return failure('OUTPUT_ALREADY_EXISTS', `package destination already exists and will not be overwritten: ${out}`);
  }

  const tier = HANDOFF_TIERS.mvp;
  const errors = [];
  for (const rel of tier) {
    const srcAbs = path.resolve(source, rel);
    if (!isWithin(srcAbs, source)) {
      errors.push({ code: 'SOURCE_PATH_ESCAPES_ROOT', field: rel, message: `tier entry escapes the source root: ${rel}` });
      continue;
    }
    let st = null;
    try { st = fs.statSync(path.join(source, rel)); } catch { /* missing */ }
    if (!st) errors.push({ code: 'SOURCE_FILE_MISSING', field: rel, message: `required source file is missing: ${rel}` });
    else if (!st.isFile()) errors.push({ code: 'SOURCE_NOT_FILE', field: rel, message: `tier entry is not a regular file: ${rel}` });
    else {
      let real = srcAbs;
      try { real = fs.realpathSync(srcAbs); } catch { /* keep lexical */ }
      if (!isWithin(real, source)) {
        errors.push({ code: 'SOURCE_SYMLINK_ESCAPES', field: rel, message: `source file resolves outside the source root: ${rel}` });
      }
    }
  }
  if (errors.length) {
    return failure('SOURCE_INCOMPLETE', 'source tree is missing required tier files; nothing was copied', errors);
  }

  let created = false;
  try {
    fs.mkdirSync(out, { recursive: true });
    created = true;
    for (const rel of tier) {
      const dst = path.join(out, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(source, rel), dst);
    }
  } catch (e) {
    if (created) { try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ } }
    return failure('PACK_COPY_FAILED', `copying the package failed (${e?.code || 'error'}); the partial destination was removed`);
  }

  const checked = checkHandoffPackage({ root: out, tier: 'mvp' });
  if (!checked.ok || !checked.report?.ok) {
    try { fs.rmSync(out, { recursive: true, force: true }); } catch { /* best effort */ }
    return failure('PACK_VERIFICATION_FAILED', 'the created package did not pass the tier-mvp structure check; it was removed', checked.report?.missing?.map(p => ({ code: 'MISSING_IN_PACKAGE', field: p, message: `missing in created package: ${p}` })));
  }

  return {
    ok: true,
    exitCode: 0,
    pack: {
      ok: true,
      schema: LOCAL_MVP_PACK_SCHEMA,
      mode: 'mvp_pack',
      source_root: source,
      output: out,
      tier: 'mvp',
      files_copied: tier.length,
      files: [...tier],
      checker: {
        ok: checked.report.ok,
        required_count: checked.report.required_count,
        missing_count: checked.report.missing_count,
      },
      authorization: notGrantedAuthorization(),
    },
  };
}

const USAGE = [
  'Usage: npm run mvp:pack -- --out <output-dir> [--json]',
  '       node m0.5/project-control/local-mvp-pack.mjs --out <output-dir> [--json]',
  '  Copies exactly the tier-mvp files (see local-handoff-check) into a new',
  '  directory outside this repository, then verifies the package with the',
  '  handoff checker. Existing destinations are never overwritten.',
  '  Exit 0 = packed and verified, 1 = pack/source/output error, 2 = usage.',
].join('\n');

function parseCliArgs(args) {
  const json = args.includes('--json');
  const values = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') continue;
    if (a === '--help' || a === '-h') return { help: true };
    const aliases = { '--out': 'outPath', '--output': 'outPath', '--dest': 'outPath', '--destination': 'outPath' };
    let key = null;
    let value = null;
    if (aliases[a]) {
      key = aliases[a];
      value = args[i + 1];
      if (!value || value.startsWith('--')) return { usageError: `missing value for ${a}` };
      i++;
    } else if (a.startsWith('--out=')) { key = 'outPath'; value = a.slice('--out='.length); }
    else if (a.startsWith('--output=')) { key = 'outPath'; value = a.slice('--output='.length); }
    else if (a.startsWith('--dest=')) { key = 'outPath'; value = a.slice('--dest='.length); }
    else if (a.startsWith('--destination=')) { key = 'outPath'; value = a.slice('--destination='.length); }
    else if (a.startsWith('-')) return { usageError: `unknown option: ${a}` };
    else return { usageError: `unexpected positional argument: ${a}` };
    if (!value) return { usageError: `missing value for ${a}` };
    if (values[key]) return { usageError: `duplicate option for ${key}` };
    values[key] = value;
  }
  if (!values.outPath) return { usageError: 'missing --out <output-dir>' };
  return { ...values, json };
}

function formatHuman(pack) {
  return [
    'LOCAL_MVP_PACK: PASS (tier-mvp package created and verified)',
    `Source: ${pack.source_root}`,
    `Output: ${pack.output}`,
    `Files copied: ${pack.files_copied}`,
    `Checker: ok=${pack.checker.ok} required=${pack.checker.required_count} missing=${pack.checker.missing_count}`,
    'Authorization: NOT_GRANTED (granted: false)',
  ].join('\n');
}
function formatErrorHuman(error) {
  const lines = [`LOCAL_MVP_PACK: FAIL ${error.code}: ${error.message}`];
  for (const e of error.errors || []) lines.push(`  - ${e.field || '(root)'} [${e.code}] ${e.message}`);
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const major = Number(String(process.versions.node || '').split('.')[0]);
  if (!Number.isInteger(major) || major < 18) {
    console.error(`LOCAL_MVP_PACK: FAIL Node >=18 required (found ${process.version})`);
    return 1;
  }
  const parsed = parseCliArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.usageError) {
    if (argv.includes('--json')) console.error(JSON.stringify({ ok: false, error: { code: 'USAGE_ERROR', message: parsed.usageError } }, null, 2));
    else console.error(`LOCAL_MVP_PACK: FAIL USAGE_ERROR: ${parsed.usageError}\n${USAGE}`);
    return 2;
  }
  const result = packMvpTier({ outPath: parsed.outPath });
  if (!result.ok) {
    if (parsed.json) console.error(JSON.stringify({ ok: false, error: result.error }, null, 2));
    else console.error(formatErrorHuman(result.error));
    return result.exitCode;
  }
  if (parsed.json) console.log(JSON.stringify(result.pack, null, 2));
  else console.log(formatHuman(result.pack));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) process.exitCode = main();
