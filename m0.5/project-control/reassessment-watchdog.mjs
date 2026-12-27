#!/usr/bin/env node
/**
 * On-demand project reassessment/watchdog (READ-ONLY).
 * - No daemon, no background loop, no task creation, no canonical ledger mutation.
 * - Checks baseline hashes, ledger summary, key evidence docs, optional TVBox preflight.
 * - Emits markdown report to stdout; optionally writes to --out.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const get = (k, d = null) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const has = (k) => args.includes('--' + k);
const root = path.resolve(get('root', path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')));
const outPath = get('out', null);
const checkTvbox = has('tvbox');
const now = new Date().toISOString();

function sha256(p) { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch (e) { return `ERROR:${e.message}`; } }
function exists(p) { try { fs.accessSync(p); return true; } catch { return false; } }
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function countBy(arr, key) { const m = {}; for (const x of arr || []) { const k = x?.[key] ?? '?'; m[k] = (m[k] || 0) + 1; } return m; }

const protectedFiles = [
  { p: 'approval-broker/src/lock.js', expected: '0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72' },
  { p: 'approval-broker/src/wal.js', expected: '457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943' },
  { p: 'project-control/TASK-LEDGER.json', expected: '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391', label: 'canonical ledger baseline' },
];

const hashRows = protectedFiles.map(f => {
  const abs = path.join(root, f.p);
  const actual = sha256(abs);
  return { file: f.p, expected: f.expected, actual, ok: actual === f.expected, label: f.label || 'protected' };
});

const ledger = readJson(path.join(root, 'project-control/TASK-LEDGER.json'));
const tasks = Array.isArray(ledger?.tasks) ? ledger.tasks : [];
const stateCounts = countBy(tasks, 'state');
const ownerCounts = countBy(tasks, 'assigned_to');

const evidenceDocs = [
  'PROJECT-STATUS.md',
  'project-control/BLOCKERS.md',
  'project-control/TASK-DELIVERY-ACCEPTANCE-MATRIX.md',
  'project-control/TASK-DELIVERY-STAGING-REPORT.md',
  'project-control/BASIC-CONTROLLED-OPERATIONAL-REPORT.md',
  'project-control/CORE-RUNTIME-GAP-CLOSURE-REPORT.md',
  'project-control/P0-CR12-FAULT-MATRIX.md',
  'MASTER-PROJECT-WORK-BREAKDOWN.md',
  'MASTER-PROJECT-WORK-BREAKDOWN-CAI-M0.5.md',
].map(p => ({ path: p, exists: exists(path.join(root, p)) }));

let tvbox = { checked: false };
if (checkTvbox) {
  const cmd = "awk '/MemAvailable:/ {printf \"%dMB\", $2/1024}' /proc/meminfo; echo ''; df -Pm / | tail -1 | awk '{print $4}'; cat /proc/loadavg | awk '{print $1,$2,$3}'";
  const r = spawnSync('ssh', ['tvbox-admin', cmd], { encoding: 'utf8', timeout: 15000 });
  const lines = (r.stdout || '').trim().split(/\n/);
  tvbox = { checked: true, ok: r.status === 0, memAvail: lines[0] || null, diskFreeMB: lines[1] || null, load: lines[2] || null, stderr: (r.stderr || '').trim() || undefined };
}

const git = spawnSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8', timeout: 10000 });
const gitDirtyCount = (git.stdout || '').split('\n').filter(Boolean).length;

const findings = [];
for (const h of hashRows) if (!h.ok) findings.push({ id: 'F-HASH', severity: 'P0', desc: `Hash mismatch: ${h.file}`, evidence: h.actual });
if (ledger && tasks.length === 0) findings.push({ id: 'F-LEDGER', severity: 'P1', desc: 'Canonical TASK-LEDGER has no tasks', evidence: 'project-control/TASK-LEDGER.json' });
if (checkTvbox && tvbox.ok) {
  const mem = parseInt(tvbox.memAvail, 10);
  if (Number.isFinite(mem) && mem < 300) findings.push({ id: 'F-TVBOX-MEM', severity: 'P1', desc: `TVBox MemAvailable ${tvbox.memAvail} < 300MB - no heavy dispatch`, evidence: 'ssh tvbox-admin preflight' });
}
if (!checkTvbox) findings.push({ id: 'F-TVBOX-NOT-CHECKED', severity: 'INFO', desc: 'TVBox preflight not run (use --tvbox)', evidence: 'watchdog arg' });

const gates = [
  { gate: 'BASIC_CONTROLLED_OPERATIONAL', status: 'PASS (controlled)', evidence: 'project-control/BASIC-CONTROLLED-OPERATIONAL-REPORT.md' },
  { gate: 'TASK_DELIVERY_STAGING', status: 'PASS (controlled temp boards)', evidence: 'project-control/TASK-DELIVERY-STAGING-REPORT.md' },
  { gate: 'CANONICAL_ACCEPTANCE', status: 'NOT_DONE', evidence: 'PROJECT-STATUS.md' },
  { gate: 'PRODUCTION_READINESS', status: 'NO_GO', evidence: 'PROJECT-STATUS.md / BLOCKERS.md' },
  { gate: 'TD-09/TD-16', status: 'PASS (controlled-live batch)', evidence: 'TASK-DELIVERY-STAGING-REPORT.md sec 18' },
  { gate: 'TD-17', status: 'PARTIAL (strengthened)', evidence: 'TASK-DELIVERY-STAGING-REPORT.md sec 15' },
  { gate: 'TD-18', status: 'PASS (controlled-live)', evidence: 'TASK-DELIVERY-STAGING-REPORT.md sec 17' },
  { gate: 'R72_OPTION_A', status: 'BLOCKED/ANALYSIS', evidence: 'P0-INCREMENT-11-R72-COMPATIBILITY.md' },
];

const md = [];
md.push(`# Project Reassessment Watchdog Report`);
md.push(``);
md.push(`- Generated: ${now}`);
md.push(`- Mode: READ-ONLY, on-demand, no daemon, no canonical ledger mutation`);
md.push(`- Root: ${root}`);
md.push(`- Git dirty entries: ${gitDirtyCount}`);
md.push(``);
md.push(`## Protected / Baseline Hashes`);
md.push(`| File | Expected | Actual | OK |`);
md.push(`|---|---|---|---|`);
for (const h of hashRows) md.push(`| ${h.file} | \`${h.expected.slice(0,12)}...\` | \`${String(h.actual).slice(0,12)}...\` | ${h.ok ? 'YES' : '**NO**'} |`);
md.push(``);
md.push(`## Canonical Task Ledger Summary (read-only)`);
md.push(`- Path: project-control/TASK-LEDGER.json`);
md.push(`- Tasks: ${tasks.length}`);
md.push(`- States: \`${JSON.stringify(stateCounts)}\``);
md.push(`- Assigned: \`${JSON.stringify(ownerCounts)}\``);
md.push(``);
md.push(`## Gate Snapshot`);
md.push(`| Gate | Status | Evidence |`);
md.push(`|---|---|---|`);
for (const g of gates) md.push(`| ${g.gate} | ${g.status} | ${g.evidence} |`);
md.push(``);
md.push(`## Evidence Docs Presence`);
md.push(`| Path | Exists |`);
md.push(`|---|---|`);
for (const e of evidenceDocs) md.push(`| ${e.path} | ${e.exists ? 'YES' : 'NO'} |`);
md.push(``);
md.push(`## TVBox Preflight`);
if (!tvbox.checked) md.push(`- Not checked (run with --tvbox).`);
else md.push(`- ok=${tvbox.ok} memAvail=${tvbox.memAvail || '?'} diskFreeMB=${tvbox.diskFreeMB || '?'} load=${tvbox.load || '?'}${tvbox.stderr ? ` stderr=${tvbox.stderr}` : ''}`);
md.push(``);
md.push(`## Findings`);
if (!findings.length) md.push(`- No immediate watchdog findings.`);
else for (const f of findings) md.push(`- [${f.severity}] ${f.id}: ${f.desc} (${f.evidence})`);
md.push(``);
md.push(`## Next Authorized Actions (recommendation only)`);
md.push(`- Preserve BASIC_CONTROLLED_OPERATIONAL PASS with repeatable controlled cooperative LIGHT batches.`);
md.push(`- TD-17: coordinator restart mid-batch live / repeated crash matrix; keep UNKNOWN fail-closed.`);
md.push(`- TD-18: debug TVBox live uncooperative fixture anomaly with safe bounded self-exiting fixture; no force-kill.`);
md.push(`- R72 Option A: BLOCKED pending authorization + remote verifier compatibility; no parallel transport.`);
md.push(`- Do not mutate canonical TASK-LEDGER.json or protected lock/wal without explicit authorization.`);
md.push(``);
md.push(`## Watchdog Rules`);
md.push(`- READ-ONLY: this script must not create/assign/claim/complete tasks, modify canonical ledger, or start background daemons.`);
md.push(`- Idle detection requires checking active workers/leases/reports before any continuation request; empty queue != completion.`);
md.push(`- UNKNOWN must remain fail-closed; no unsafe reassignment.`);
md.push(`- Protected hashes and canonical ledger hash must be verified before/after meaningful cycles.`);

const report = md.join('\n') + '\n';
if (outPath) { fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true }); fs.writeFileSync(outPath, report); }
process.stdout.write(report);
