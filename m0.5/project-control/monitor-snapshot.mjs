#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const M05 = path.resolve(__dirname, '..');
function safeRead(p) { try { return { ok: true, data: fs.readFileSync(p, 'utf8') }; } catch (e) { return { ok: false, error: String(e.message || e) }; } }
function sha256File(p) { try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } }
function nowIso() { return new Date().toISOString(); }

function parseBacklog(md) {
  const rows = [];
  for (const line of md.split(/\r?\n/)) {
    if (!line.startsWith('| CAI-')) continue;
    const cols = line.split('|').map(s => s.trim()).filter((_,i,a)=>i>0 && i<a.length-1);
    if (cols.length < 12) continue;
    const [id, wp, task, pri, deps, agent, device, files, ac, tests, evidence, statusNote] = cols;
    const status = (statusNote.match(/^(TODO|READY|RUNNING|BLOCKED|PARTIAL|DONE_VERIFIED|DONE)/)||[])[1] || 'UNKNOWN';
    const blocker = (statusNote.match(/BLOCKED[A-Z_]*|BLOCKED/)||[])[0] || '';
    rows.push({ id, wp, task, priority: pri, deps, agent, device, status, blocker, evidence });
  }
  const counts = { TODO:0, READY:0, RUNNING:0, BLOCKED:0, PARTIAL:0, DONE:0, DONE_VERIFIED:0, UNKNOWN:0 };
  for (const r of rows) counts[r.status] = (counts[r.status]||0)+1;
  return { total: rows.length, counts, rows };
}

function parseProjectStatus(md) {
  const get = (re) => { const m = md.match(re); return m ? m[1].trim() : null; };
  return {
    overall: get(/\*\*Overall:?\*\*\s*([^\n]+)/i) || get(/Overall:?\s*([^\n]+)/i),
    production: get(/PRODUCTION_READINESS[^\n]*?:?\s*\**([A-Z_]+)\**/i) || get(/Production readiness:?\s*\**([A-Z_]+)\**/i),
    batch10: (md.match(/## BATCH 10[\s\S]*?(?=\n## |\n$)/)||[''])[0].slice(0, 500)
  };
}

function buildAgentsWorkers(backlogRows, opts = {}) {
  const now = nowIso();
  const devices = {};
  function ensure(name, type) {
    if (!devices[name]) devices[name] = { name, type, freshness: 'HISTORICAL', status: 'UNKNOWN', lastTask: null, lastStatus: null, evidence: null, notes: [] };
    return devices[name];
  }
  ensure('MacBox', 'coordinator').status = 'HISTORICAL';
  ensure('MacBox', 'coordinator').freshness = 'HISTORICAL';
  for (const r of backlogRows || []) {
    const d = ensure(r.device || 'Unknown', r.agent || 'worker');
    d.lastTask = r.id;
    d.lastStatus = r.status;
    d.evidence = r.evidence || d.evidence;
  }
  // Known workers from MON-001 - no live probing, only static hints
  const redbox = ensure('Redbox', 'worker');
  redbox.notes.push('No live probe; status from backlog/history only');
  if (!redbox.lastTask) { redbox.status = 'UNKNOWN'; redbox.freshness = 'UNKNOWN'; }
  const tvbox = ensure('TVBox', 'worker');
  tvbox.notes.push('No live probe; status from backlog/history only');
  if (!tvbox.lastTask) { tvbox.status = 'UNKNOWN'; tvbox.freshness = 'UNKNOWN'; }
  // Optional static watchdog file (read-only)
  const wdPath = opts.watchdogPath || path.join(M05, 'project-control/snapshots/watchdog-latest.json');
  const wd = safeRead(wdPath);
  if (wd.ok) {
    try { const w = JSON.parse(wd.data); for (const d of Object.values(devices)) { d.watchdog = { present: true, generatedAt: w.generatedAt || w.ts || null }; } } catch { for (const d of Object.values(devices)) d.watchdog = { present: true, parseError: true }; }
  } else {
    for (const d of Object.values(devices)) d.watchdog = { present: false };
  }
  // Do not infer RUNNING/HEALTHY
  for (const d of Object.values(devices)) {
    if (d.status === 'UNKNOWN') d.freshness = d.freshness === 'UNKNOWN' ? 'UNKNOWN' : d.freshness;
    if (!['LIVE','HISTORICAL','STALE','UNKNOWN'].includes(d.freshness)) d.freshness = 'UNKNOWN';
  }
  return { generatedAt: now, freshness: 'ON_DEMAND_STATIC', items: Object.values(devices) };
}

function buildSnapshot(opts = {}) {
  const backlogP = opts.backlogPath || path.join(M05, 'CAI-MASTER-WORK-BACKLOG.md');
  const statusP = opts.statusPath || path.join(M05, 'PROJECT-STATUS.md');
  const depP = opts.depMapPath || path.join(M05, 'CAI-MASTER-WORK-DEPENDENCY-MAP.md');
  const protectedFiles = opts.protectedFiles || {
    lock: path.join(M05, 'approval-broker/src/lock.js'),
    wal: path.join(M05, 'approval-broker/src/wal.js'),
    ledger: path.join(M05, 'project-control/TASK-LEDGER.json'),
  };
  const expected = opts.expectedHashes || {
    lock: '0d20cfe2a88b52100b5ccacac252fb7b8dcc14cfe499bb75225df3a931025d72',
    wal: '457de8282d258243ab5b60148956602d927925d58e0d4fa4dfca87f175cf6943',
    ledger: '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391',
  };
  const backlogR = safeRead(backlogP);
  const statusR = safeRead(statusP);
  const depR = safeRead(depP);

  const hashes = {};
  for (const [k,p] of Object.entries(protectedFiles)) {
    const actual = sha256File(p);
    hashes[k] = { path: p.replace(ROOT+'/', ''), expected: expected[k], actual, ok: actual === expected[k], missing: actual === null };
  }
  const backlog = backlogR.ok ? parseBacklog(backlogR.data) : { total:0, counts:{}, rows:[], error: backlogR.error };
  const projectStatus = statusR.ok ? parseProjectStatus(statusR.data) : { error: statusR.error };
  const warnings = [];
  if (!backlogR.ok) warnings.push('BACKLOG_MISSING_OR_INVALID');
  if (!statusR.ok) warnings.push('PROJECT_STATUS_MISSING_OR_INVALID');
  if (!depR.ok) warnings.push('DEPENDENCY_MAP_MISSING_OR_INVALID');
  for (const [k,v] of Object.entries(hashes)) if (!v.ok) warnings.push(`PROTECTED_HASH_MISMATCH:${k}`);
  const agentsWorkers = buildAgentsWorkers(backlog.rows || [], opts);
  const opMap = { TODO:'QUEUED', READY:'QUEUED', RUNNING:'RUNNING', BLOCKED:'UNKNOWN', PARTIAL:'RESULT_PULLED', DONE:'ACCEPTED', DONE_VERIFIED:'VERIFIED' };
  const operationalView = (backlog.rows||[]).map(r => ({ task_id:r.id, backlog_status:r.status, operational_status: opMap[r.status] || 'UNKNOWN', evidence_present: !!(r.evidence && r.evidence !== '-' && r.evidence !== 'null') }));
  const counts = backlog.counts || {};
  const total = backlog.total || 0;
  const done = (counts.DONE||0) + (counts.DONE_VERIFIED||0);
  const remaining = Math.max(0, total - done);
  const completionPct = total ? Number(((done/total)*100).toFixed(1)) : 0;
  const executableNow = (counts.READY||0);
  const nextTasks = (backlog.rows||[]).filter(r=>r.status==='READY').slice(0,10).map(r=>({id:r.id,pri:r.priority,task:r.task}));
  const blockers = (backlog.rows||[]).filter(r=>r.status==='BLOCKED').slice(0,20).map(r=>({id:r.id,task:r.task,blocker:r.blocker||'BLOCKED',note:r.evidence||''}));
  return {
    version: 'cai-monitor-snapshot-v2',
    generatedAt: nowIso(),
    freshness: 'ON_DEMAND_SNAPSHOT',
    sources: {
      backlog: { path: backlogP.replace(ROOT+'/', ''), ok: backlogR.ok },
      projectStatus: { path: statusP.replace(ROOT+'/', ''), ok: statusR.ok },
      dependencyMap: { path: depP.replace(ROOT+'/', ''), ok: depR.ok },
    },
    protectedHashes: hashes,
    backlog: { total: backlog.total, counts: backlog.counts, ready: backlog.rows.filter(r=>r.status==='READY').slice(0,20), blocked: backlog.rows.filter(r=>r.status==='BLOCKED').slice(0,20), running: backlog.rows.filter(r=>r.status==='RUNNING') },
    agentsWorkers,
    operationalView,
    summary: { total, done, remaining, completionPct, executableNow, ready: counts.READY||0, running: counts.RUNNING||0, blocked: counts.BLOCKED||0, partial: counts.PARTIAL||0, todo: counts.TODO||0, unknown: counts.UNKNOWN||0 },
    nextTasks,
    blockers,
    projectStatus,
    warnings,
    notes: ['Read-only snapshot. No polling. No canonical mutation. No secret reading. Stale if not regenerated.']

  };
}

function renderHtml(snapshot) {
  const data = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CAI Monitor</title>
<style>body{font-family:system-ui,sans-serif;margin:16px;background:#0b1020;color:#e7ecf5} .card{background:#141b2d;border:1px solid #26324d;border-radius:10px;padding:12px;margin-bottom:12px} h1,h2{margin:0 0 8px 0} .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px} .k{font-size:12px;color:#9fb0d0} .v{font-size:22px;font-weight:700} table{width:100%;border-collapse:collapse;font-size:12px} th,td{border-bottom:1px solid #26324d;padding:6px;text-align:left;vertical-align:top} .ok{color:#7dffb2} .bad{color:#ff8a8a} .warn{color:#ffd37d} .pill{display:inline-block;padding:2px 8px;border-radius:999px;background:#22304a;font-size:11px;margin-right:4px} pre{white-space:pre-wrap;word-break:break-word;font-size:12px}</style></head>
<body><h1>CAI System Monitor</h1><div class="k" id="meta"></div>
<div class="grid" id="summary"></div>
<div class="grid" id="counts"></div>
<div class="card"><h2>Protected Hash Audit</h2><div id="hashes"></div></div>
<div class="card"><h2>Agents / Workers</h2><div id="agents"></div></div>
<div class="card"><h2>Operational View</h2><div id="ops"></div></div>
<div class="card"><h2>Project Status</h2><pre id="status"></pre></div>
<div class="card"><h2>Next Executable Tasks (READY)</h2><div id="next"></div></div>
<div class="card"><h2>READY Tasks</h2><div id="ready"></div></div>
<div class="card"><h2>Blockers</h2><div id="blocked"></div></div>
<div class="card"><h2>Warnings</h2><div id="warnings"></div></div>
<script>const S=${data};
const esc=(x)=>String(x??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
document.getElementById('meta').textContent = 'Generated: '+S.generatedAt+' | Freshness: '+S.freshness+' | Snapshot: static/read-only/no polling';
const sum=S.summary||{}; const counts=S.backlog.counts||{}; const order=['DONE_VERIFIED','DONE','PARTIAL','READY','RUNNING','TODO','BLOCKED','UNKNOWN'];
document.getElementById('summary').innerHTML = [
  ['Completion %',(sum.completionPct??0)+'%'],
  ['Total',sum.total??(S.backlog.total||0)],
  ['Remaining',sum.remaining??0],
  ['Executable now',sum.executableNow??(counts.READY||0)],
  ['Blocked',sum.blocked??(counts.BLOCKED||0)],
].map(([k,v])=>'<div class="card"><div class="k">'+esc(k)+'</div><div class="v">'+esc(v)+'</div></div>').join('');
document.getElementById('counts').innerHTML = order.map(k=>'<div class="card"><div class="k">'+esc(k)+'</div><div class="v">'+esc(counts[k]||0)+'</div></div>').join('');
document.getElementById('hashes').innerHTML = '<table><tr><th>File</th><th>Status</th><th>Actual</th></tr>'+Object.entries(S.protectedHashes||{}).map(([k,v])=>'<tr><td>'+esc(k)+'</td><td class="'+(v.ok?'ok':'bad')+'">'+(v.ok?'UNCHANGED':'MISMATCH/MISSING')+'</td><td><code>'+esc(String(v.actual).slice(0,16))+'...</code></td></tr>').join('')+'</table>';
document.getElementById('status').textContent = JSON.stringify(S.projectStatus||{},null,2);
function tbl(rows){return '<table><tr><th>ID</th><th>Pri</th><th>WP</th><th>Status</th><th>Task</th></tr>'+rows.map(r=>'<tr><td>'+esc(r.id)+'</td><td>'+esc(r.priority)+'</td><td>'+esc(r.wp)+'</td><td>'+esc(r.status)+'</td><td>'+esc(r.task)+'</td></tr>').join('')+'</table>';}
function atbl(items){return '<table><tr><th>Name</th><th>Type</th><th>Freshness</th><th>Last Task</th><th>Last Status</th><th>Evidence</th><th>Notes</th></tr>'+items.map(i=>'<tr><td>'+esc(i.name)+'</td><td>'+esc(i.type)+'</td><td>'+esc(i.freshness)+'</td><td>'+esc(i.lastTask||'UNKNOWN')+'</td><td>'+esc(i.lastStatus||'UNKNOWN')+'</td><td>'+esc(String(i.evidence||'-').slice(0,60))+'</td><td>'+esc((i.notes||[]).join('; ')||'-')+'</td></tr>').join('')+'</table>';}
document.getElementById('agents').innerHTML = atbl((S.agentsWorkers&&S.agentsWorkers.items)||[]);
function otbl(rows){return '<table><tr><th>Task</th><th>Backlog</th><th>Operational</th><th>Evidence</th></tr>'+rows.slice(0,40).map(r=>'<tr><td>'+esc(r.task_id)+'</td><td>'+esc(r.backlog_status)+'</td><td>'+esc(r.operational_status)+'</td><td>'+(r.evidence_present?'yes':'no')+'</td></tr>').join('')+'</table>';}
function ntbl(rows){return '<table><tr><th>ID</th><th>Pri</th><th>Task</th></tr>'+rows.map(r=>'<tr><td>'+esc(r.id)+'</td><td>'+esc(r.pri)+'</td><td>'+esc(r.task)+'</td></tr>').join('')+'</table>';}
function bktbl(rows){return '<table><tr><th>ID</th><th>Blocker</th><th>Task</th></tr>'+rows.map(r=>'<tr><td>'+esc(r.id)+'</td><td>'+esc(r.blocker)+'</td><td>'+esc(r.task)+'</td></tr>').join('')+'</table>';}
document.getElementById('ops').innerHTML = otbl(S.operationalView||[]);
document.getElementById('next').innerHTML = ntbl(S.nextTasks||[]);
document.getElementById('ready').innerHTML = tbl(S.backlog.ready||[]);
document.getElementById('blocked').innerHTML = bktbl(S.blockers||S.backlog.blocked||[]);
document.getElementById('warnings').innerHTML = (S.warnings||[]).length? '<ul>'+S.warnings.map(w=>'<li class="warn">'+esc(w)+'</li>').join('')+'</ul>' : '<div class="ok">No warnings</div>';
</script></body></html>`;
}

export { safeRead, sha256File, parseBacklog, parseProjectStatus, buildAgentsWorkers, buildSnapshot, renderHtml };

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const snap = buildSnapshot();
  const outDir = path.join(__dirname, 'snapshots');
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'monitor-latest.json');
  const htmlPath = path.join(outDir, 'monitor-latest.html');
  fs.writeFileSync(jsonPath, JSON.stringify(snap, null, 2));
  fs.writeFileSync(htmlPath, renderHtml(snap));
  console.log(JSON.stringify({ ok: true, jsonPath, htmlPath, total: snap.backlog.total, counts: snap.backlog.counts, warnings: snap.warnings }));
}
