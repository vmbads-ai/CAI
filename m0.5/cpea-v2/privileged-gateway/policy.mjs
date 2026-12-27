import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Repo root derived from this module's own location
// (<root>/m0.5/cpea-v2/privileged-gateway/policy.mjs), independent of the
// caller's working directory. Fail-closed: an unresolvable module URL or a
// non-absolute result aborts module load instead of falling back to a
// machine-specific prefix.
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(MODULE_DIR, '../../..');
if (!path.isAbsolute(REPO_ROOT)) throw new Error('REPO_ROOT_UNRESOLVABLE');

export const CLASS = Object.freeze({ A:'A_AUTONOMOUS', B:'B_GATEWAY_AUTHORIZED', C:'C_OWNER_APPROVAL_REQUIRED', D:'D_PROHIBITED' });

const ALLOWED_COMMANDS = [
  { id:'diag.node_version', class:CLASS.A, exe:'/usr/bin/node', argsSchema:{type:'fixed', args:['-v']}, scope:'read-only-diagnostics' },
  { id:'diag.python_version', class:CLASS.A, exe:'/usr/bin/python3', argsSchema:{type:'fixed', args:['--version']}, scope:'read-only-diagnostics' },
  { id:'diag.git_status', class:CLASS.A, exe:'/usr/bin/git', argsSchema:{type:'fixed', args:['status','--short']}, scope:'project-read-only', requireCwdPrefix:REPO_ROOT },
  { id:'diag.git_log_1', class:CLASS.A, exe:'/usr/bin/git', argsSchema:{type:'fixed', args:['log','-1','--oneline']}, scope:'project-read-only', requireCwdPrefix:REPO_ROOT },
  { id:'diag.uname', class:CLASS.A, exe:'/usr/bin/uname', argsSchema:{type:'fixed', args:['-a']}, scope:'read-only-diagnostics' },
  { id:'diag.id', class:CLASS.A, exe:'/usr/bin/id', argsSchema:{type:'fixed', args:[]}, scope:'read-only-diagnostics' },
  { id:'proj.node_test_file', class:CLASS.A, exe:'/usr/bin/node', argsSchema:{type:'node_test_file'}, scope:'project-test', requireCwdPrefix:REPO_ROOT },
  { id:'proj.ls', class:CLASS.A, exe:'/usr/bin/ls', argsSchema:{type:'ls_safe'}, scope:'project-read-only', requireCwdPrefix:REPO_ROOT },
];

const PROHIBITED_PATTERNS = [
  /\bsudo\b/i, /\bsu\b/i, /\bshutdown\b/i, /\breboot\b/i, /\bmkfs\b/i, /\bdd\s+if=/i,
  /\brm\s+-rf\s+\//i, /\bgit\s+push\b/i, /\bcurl\b.*\|\s*(sh|bash)/i, /\bwget\b.*\|\s*(sh|bash)/i,
  /;\s*|&&|\|\||\$\(|`/, // metacharacters/composition
];

export function getCommand(commandId) {
  return ALLOWED_COMMANDS.find(c => c.id === commandId) || null;
}

export function classifyRequest(req) {
  if (!req || typeof req !== 'object') return { class:CLASS.D, reason:'BAD_REQUEST' };
  const cmd = getCommand(req.command_id);
  if (!cmd) {
    // unknown command - could be C (needs approval) or D (if obviously bad)
    const s = JSON.stringify(req).slice(0,2000);
    if (PROHIBITED_PATTERNS.some(p => p.test(s))) return { class:CLASS.D, reason:'PROHIBITED_PATTERN' };
    return { class:CLASS.C, reason:'UNKNOWN_COMMAND_REQUIRES_OWNER_APPROVAL' };
  }
  if (cmd.class === CLASS.D) return { class:CLASS.D, reason:'PROHIBITED_COMMAND' };
  if (cmd.class === CLASS.C) return { class:CLASS.C, reason:'OWNER_APPROVAL_REQUIRED' };
  if (cmd.class === CLASS.B) return { class:CLASS.B, reason:'GATEWAY_AUTHORIZED_IF_POLICY_PASS' };
  return { class:CLASS.A, reason:'AUTONOMOUS_ALLOWLISTED' };
}

export function validateArgs(cmd, args) {
  if (!Array.isArray(args)) return { ok:false, reason:'ARGS_NOT_ARRAY' };
  const schema = cmd.argsSchema;
  if (schema.type === 'fixed') {
    const ok = args.length === schema.args.length && args.every((a,i)=>a===schema.args[i]);
    return ok ? { ok:true } : { ok:false, reason:'ARGS_MISMATCH_FIXED' };
  }
  if (schema.type === 'node_test_file') {
    if (args.length < 2) return { ok:false, reason:'ARGS_TOO_SHORT' };
    if (args[0] !== '--test') return { ok:false, reason:'NODE_TEST_REQUIRED' };
    const files = args.slice(1);
    const bad = files.find(f => typeof f !== 'string' || !/^m0\.5\/[A-Za-z0-9_./-]+\.test\.mjs$/.test(f) || f.includes('..'));
    if (bad) return { ok:false, reason:'BAD_TEST_FILE_ARG' };
    return { ok:true };
  }
  if (schema.type === 'ls_safe') {
    if (args.length > 2) return { ok:false, reason:'ARGS_TOO_MANY' };
    if (args.some(a => typeof a !== 'string' || /[;&|`$()<>]/.test(a) || a.includes('..'))) return { ok:false, reason:'BAD_ARG' };
    return { ok:true };
  }
  return { ok:false, reason:'UNKNOWN_SCHEMA' };
}

export function isProhibitedRequest(req) {
  const s = JSON.stringify(req || {}).slice(0,4000);
  return PROHIBITED_PATTERNS.some(p => p.test(s));
}
