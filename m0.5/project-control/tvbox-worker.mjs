#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';

// Replay protection for inbound signed assignments (remote-untrusted). Fail-closed if unavailable.
let FileReplayStore = null;
try { ({ FileReplayStore } = await import('./replay-store.mjs')); } catch { FileReplayStore = null; }

function canonical(obj){
  if(obj===undefined) return 'null';
  if(Array.isArray(obj)) return '['+obj.map(canonical).join(',')+']';
  if(obj && typeof obj==='object'){ const ks=Object.keys(obj).filter(k=>obj[k]!==undefined).sort(); return '{'+ks.map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}'; }
  return JSON.stringify(obj);
}
function signMsg(body, secret){ const mac=crypto.createHmac('sha256',secret).update(canonical(body)).digest('hex'); return {...body,mac}; }
const MSG_FIELDS=['version','type','taskId','payload','ts','mac'];
function verifyMsg(env, secret){
  if(!env||env.version!=='p0-board-msg-v1') return {ok:false,reason:'BAD_VERSION'};
  for(const k of Object.keys(env)){ if(!MSG_FIELDS.includes(k)) return {ok:false,reason:'UNEXPECTED_FIELD',field:k}; }
  const {mac,...body}=env;
  if(typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)) return {ok:false,reason:'BAD_MAC'};
  const exp=crypto.createHmac('sha256',secret).update(canonical(body)).digest('hex');
  const a=Buffer.from(exp,'hex'), b=Buffer.from(mac,'hex');
  if(a.length!==b.length||!crypto.timingSafeEqual(a,b)) return {ok:false,reason:'MAC_MISMATCH'};
  return {ok:true,env};
}
function nowIso(){ return new Date().toISOString(); }
function readMemAvailMB(){ try{ const s=fs.readFileSync('/proc/meminfo','utf8'); const m=s.match(/MemAvailable:\s+(\d+)\s+kB/); return m?Math.floor(+m[1]/1024):0; }catch{return 0;} }
function readDiskFreeMB(p){ try{ const out=execSync(`df -Pm ${p} | tail -1 | awk '{print $4}'`,{encoding:'utf8'}); return parseInt(out.trim(),10)||0; }catch{return 0;} }
function readLoad1(){ try{ const s=fs.readFileSync('/proc/loadavg','utf8'); return parseFloat(s.split(' ')[0]); }catch{return 99;} }

const args=process.argv.slice(2);
const get=(k,d=null)=>{ const i=args.indexOf('--'+k); return i>=0?args[i+1]:d; };
const staging=get('staging','/tmp/p0-board-staging');
const secretPath=get('secret');
const workerId=get('worker','tvbox-worker');
const once=args.includes('--once');
const drain=args.includes('--drain');
const maxTasks=parseInt(get('max-tasks','20'),10);
const pollMs=parseInt(get('poll-ms','2000'),10);
const diskReserveMB=parseInt(get('disk-reserve-mb','256'),10);
const minRamMB=parseInt(get('min-ram-mb','200'),10);
const maxRamMB=parseInt(get('max-ram-mb','300'),10); // below 300MB no heavy
const allowedClasses=(get('allowed-classes','LIGHT,VERY_LIGHT')).split(',').map(x=>x.trim().toUpperCase()).filter(Boolean);
const rejectUnknownClass=get('reject-unknown-class','1')!=='0';
const heartbeatMs=parseInt(get('heartbeat-ms','0'),10); // 0 disables periodic emission
const KNOWN_CAPS = new Set(['read','write','test','report','network:allowlist','tvbox:read','tvbox:heavy','redbox:adb']);
const KNOWN_TASK_CLASSES = new Set(['LIGHT','VERY_LIGHT','HEAVY','MEDIUM','REPORT','VERIFY','GOVERNANCE']);
const RESULT_SCHEMA_VERSION = 'cai-result-v1';
const replayStorePath=get('replay-store', path.join(staging,'replay-store.json'));
let replayStore=null;
if (FileReplayStore) { try { replayStore=new FileReplayStore(replayStorePath); } catch { replayStore=null; } }
const workerCaps=(get('capabilities','read,write,test,report')).split(',').map(x=>x.trim()).filter(Boolean);
if(!secretPath){ console.error('missing --secret'); process.exit(2); }
const secret=fs.readFileSync(secretPath);
if(secret.length<32){ console.error('SECRET_TOO_SHORT'); process.exit(2); }
fs.mkdirSync(staging,{recursive:true});
fs.mkdirSync(path.join(staging,'reports'),{recursive:true});
fs.mkdirSync(path.join(staging,'processed'),{recursive:true});
fs.mkdirSync(path.join(staging,'claims'),{recursive:true});
fs.mkdirSync(path.join(staging,'grants'),{recursive:true});
fs.mkdirSync(path.join(staging,'heartbeats'),{recursive:true});

function preflight(task){
  const reasons=[];
  const mem=readMemAvailMB(); const disk=readDiskFreeMB(staging); const load=readLoad1();
  const rr=task.resource_requirements||{};
  const reqCaps = Array.isArray(task.required_capabilities) ? task.required_capabilities : [];
  for (const c of reqCaps) {
    if (typeof c!=='string' || !KNOWN_CAPS.has(c)) reasons.push(`UNKNOWN_CAPABILITY:${c}`);
    else if (!workerCaps.includes(c)) reasons.push(`CAPABILITY_NOT_AVAILABLE:${c}`);
  }
  const cls = String(task.task_class||'').toUpperCase();
  if (cls && !KNOWN_TASK_CLASSES.has(cls) && cls!=='UNKNOWN') reasons.push(`UNKNOWN_TASK_CLASS:${cls}`);
  if(mem < 120) reasons.push(`MEM_CRITICAL_120:${mem}`);
  if(mem < Math.max(minRamMB, rr.ram_mb||0)) reasons.push(`INSUFFICIENT_RAM:${mem}<${Math.max(minRamMB,rr.ram_mb||0)}`);
  if(disk < (diskReserveMB + (rr.disk_mb||0))) reasons.push(`INSUFFICIENT_DISK:${disk}<${diskReserveMB+(rr.disk_mb||0)}`);
  if(load > 8) reasons.push(`HIGH_LOAD:${load}`);
  return {ok:reasons.length===0, reasons, mem, disk, load};
}

function evaluateCandidate(task){
  const reasons=[];
  const mem=readMemAvailMB(); const disk=readDiskFreeMB(staging); const load=readLoad1();
  const rr=task.resource_requirements||{};
  const cls=String(task.task_class||'UNKNOWN').toUpperCase();
  if(rejectUnknownClass && cls==='UNKNOWN') reasons.push('TASK_CLASS_UNKNOWN');
  if(allowedClasses.length && !allowedClasses.includes(cls)) reasons.push(`TASK_CLASS_NOT_ALLOWED:${cls}`);
  if(mem < Math.max(minRamMB, rr.ram_mb||0)) reasons.push(`INSUFFICIENT_RAM:${mem}<${Math.max(minRamMB,rr.ram_mb||0)}`);
  if(disk < (diskReserveMB + (rr.disk_mb||0))) reasons.push(`INSUFFICIENT_DISK:${disk}<${diskReserveMB+(rr.disk_mb||0)}`);
  if(load > 8) reasons.push(`HIGH_LOAD:${load}`);
  if(mem < 120) reasons.push(`MEM_CRITICAL_120:${mem}`);
  if(mem < 200) reasons.push(`MEM_BELOW_200:${mem}`);
  if(mem < 300 && (cls==='HEAVY'||cls==='MEDIUM')) reasons.push(`MEM_BELOW_300_HEAVY:${mem}`);
  return {ok:reasons.length===0,reasons,mem,disk,load,task_class:cls};
}

function processCandidateList(file){
  const raw=fs.readFileSync(file,'utf8');
  let env; try{ env=JSON.parse(raw); }catch{ return {ok:false,reason:'BAD_JSON'}; }
  const v=verifyMsg(env,secret); if(!v.ok) return v;
  if(env.type!=='CANDIDATE_LIST') return {ok:false,reason:'BAD_TYPE'};
  const candidates = Array.isArray(env.payload?.candidates) ? env.payload.candidates : [];
  const results=[];
  for(const c of candidates){
    const ev=evaluateCandidate(c);
    if(!ev.ok){ results.push({task_id:c.task_id,action:'REJECT_LOCAL',reasons:ev.reasons}); continue; }
    const req=signMsg({version:'p0-board-msg-v1',type:'CLAIM_REQUEST',taskId:c.task_id,ts:nowIso(),payload:{worker:workerId,task_id:c.task_id,task_class:c.task_class,evaluation:ev}},secret);
    const reqPath=path.join(staging,'claims',`${c.task_id}.claim.json`);
    writeJsonAtomic(reqPath, req);
    results.push({task_id:c.task_id,action:'CLAIM_REQUESTED'});
  }
  fs.renameSync(file, path.join(staging,'processed',path.basename(file)+'.'+Date.now()));
  return {ok:true,count:candidates.length,results};
}

function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp.' + process.pid + '.' + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj,null,2));
  fs.renameSync(tmp, file);
}

function emitHeartbeat({taskId, leaseId, fencingToken, owner, seq, status}) {
  const hb = signMsg({version:'p0-board-msg-v1',type:'HEARTBEAT',taskId,ts:nowIso(),payload:{owner,leaseId,fencingToken,worker:workerId,seq,status}},secret);
  const p = path.join(staging,'heartbeats',`${taskId}.${seq}.heartbeat.json`);
  writeJsonAtomic(p, hb);
  return p;
}

async function runFixture(cmd) {
  return await new Promise((resolve) => {
    const cp = spawnSync('bash',['-lc',cmd],{encoding:'utf8',timeout:120000});
    resolve({ ok: cp.status === 0, status: cp.status, stderr: (cp.stderr||'').slice(0,200) });
  });
}

async function processAssignment(file){
  const raw=fs.readFileSync(file,'utf8');
  let env; try{ env=JSON.parse(raw); }catch{ return {ok:false,reason:'BAD_JSON'}; }
  const v=verifyMsg(env,secret); if(!v.ok) return v;
  if(!['CLAIM_ACK','ASSIGN','CLAIM_GRANT'].includes(env.type)) return {ok:false,reason:'BAD_TYPE'};
  if(!replayStore) return {ok:false,reason:'REPLAY_STORE_UNAVAILABLE'};
  try { const rr=replayStore.checkAndAdd(env.mac); if(!rr.ok) return {ok:false,reason:rr.reason||'REPLAY_REJECTED'}; } catch(e){ return {ok:false,reason:'REPLAY_STORE_ERROR'}; }
  const taskId=env.taskId; const payload=env.payload||{};
  const task=payload.task||{task_id:taskId,resource_requirements:{ram_mb:64,disk_mb:16},task_class:payload.task_class||'UNKNOWN'};
  const pf=preflight(task);
  const ts = nowIso();
  const owner = payload.owner||workerId;
  const leaseId = payload.leaseId;
  const fencingToken = payload.fencingToken;
  const leaseExpiresAt = payload.lease_expires_at || payload.leaseExpiresAt || null;
  const leaseExpired = () => leaseExpiresAt ? Date.parse(leaseExpiresAt) <= Date.now() : false;
  const basePayload={owner,leaseId,fencingToken,lease_expires_at:leaseExpiresAt,worker:workerId,preflight:pf,result_schema_version:RESULT_SCHEMA_VERSION};
  let report;
  const buildOwnershipEvidence = (ts2, finalStatus, evidenceArr) => {
    const oe = {
      task_id: taskId,
      owner: owner,
      worker_identity: workerId,
      leaseId: leaseId,
      fencingToken: fencingToken,
      ownership_status: leaseExpired() ? 'EXPIRED' : 'ACTIVE',
      recovery_takeover_decision: null,
      result_identity: `${taskId}:${ts2}:${finalStatus}`,
      checksum: null,
      leaseExpiresAt: leaseExpiresAt,
      timestamps: { report_ts: ts2, observed_at: nowIso() },
      signature_hmac_verification_status: 'SIGNED_BY_WORKER',
    };
    try {
      const evObj = (evidenceArr || []).find(x => x && typeof x === 'object' && x.sha256);
      if (evObj) oe.checksum = evObj.sha256;
      else oe.checksum = crypto.createHash('sha256').update(canonical({taskId,owner,leaseId,fencingToken,finalStatus,ts2})).digest('hex');
    } catch { oe.checksum = null; }
    return oe;
  };
  if(!pf.ok){
    const ts2 = nowIso();
    const evidence = [`process_evidence:${JSON.stringify({spawned:[],exited:[],alive:[],descendant_alive:[],worker_pid:process.pid,wrapper_pid:process.ppid,tree:{roots:[],descendants:[],pgids:[],snapshot:[]}})}`];
    const ownershipEvidence = buildOwnershipEvidence(ts2, 'REJECTED', evidence);
    report=signMsg({version:'p0-board-msg-v1',type:'REPORT',taskId,ts:ts2,payload:{...basePayload,status:'REJECTED',reason:pf.reasons.join(';'),evidence,last_heartbeat_seq:-1,ownershipEvidence}},secret);
  } else if (leaseExpired()) {
    const ts2 = nowIso();
    const evidence = [`process_evidence:${JSON.stringify({spawned:[],exited:[],alive:[],descendant_alive:[],worker_pid:process.pid,wrapper_pid:process.ppid,tree:{roots:[],descendants:[],pgids:[],snapshot:[]}})}`];
    const ownershipEvidence = buildOwnershipEvidence(ts2, 'UNKNOWN', evidence);
    report=signMsg({version:'p0-board-msg-v1',type:'REPORT',taskId,ts:ts2,payload:{...basePayload,status:'UNKNOWN',reason:'LEASE_EXPIRED_BEFORE_EXEC',note:'grant_received_after_lease_expiry',evidence,last_heartbeat_seq:-1,ownershipEvidence}},secret);
  } else {
    let execOk=true, note='ok', evidence=[]; let seq=0;
    const ownedPids = new Set();
    const exitedPids = [];
    let stopRequested = null;
    const checkStop = () => {
      const sp = path.join(staging, `${taskId}.stop.json`);
      if (!fs.existsSync(sp)) return null;
      try {
        const env = JSON.parse(fs.readFileSync(sp,'utf8'));
        const vv = verifyMsg(env, secret);
        if (!vv.ok) return { ok:false, reason: vv.reason };
        if (env.type !== 'STOP_REQUEST') return { ok:false, reason: 'BAD_TYPE' };
        if (env.taskId !== taskId) return { ok:false, reason: 'TASK_MISMATCH' };
        const pld = env.payload || {};
        if (pld.leaseId !== leaseId || pld.fencingToken !== fencingToken) return { ok:false, reason: 'FENCING_MISMATCH' };
        return { ok:true, env };
      } catch (e) { return { ok:false, reason: 'BAD_STOP_FILE' }; }
    };
    const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const collectProcessTree = (roots) => {
      const rootSet = new Set((roots || []).filter(Number.isFinite));
      if (rootSet.size === 0) return { roots: [], descendants: [], pgids: [], snapshot: [] };
      try {
        const out = execSync("ps -eo pid=,ppid=,pgid=,stat=,args=", { encoding: 'utf8', timeout: 3000 });
        const rows = out.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
          const m = l.match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/);
          if (!m) return null;
          return { pid: +m[1], ppid: +m[2], pgid: +m[3], stat: m[4], args: (m[5] || '').slice(0, 120) };
        }).filter(Boolean);
        const byPpid = new Map();
        for (const r of rows) { if (!byPpid.has(r.ppid)) byPpid.set(r.ppid, []); byPpid.get(r.ppid).push(r); }
        const seen = new Set(rootSet);
        const queue = [...rootSet];
        const descendants = [];
        while (queue.length) {
          const cur = queue.shift();
          for (const ch of (byPpid.get(cur) || [])) {
            if (seen.has(ch.pid)) continue;
            seen.add(ch.pid); descendants.push(ch); queue.push(ch.pid);
          }
        }
        const pgids = [...new Set([...rootSet, ...descendants.map(d=>d.pid)].map(pid => rows.find(r=>r.pid===pid)?.pgid).filter(Number.isFinite))];
        const snapshot = rows.filter(r => seen.has(r.pid)).map(r => ({ pid: r.pid, ppid: r.ppid, pgid: r.pgid, stat: r.stat }));
        return { roots: [...rootSet], descendants: descendants.map(d=>({pid:d.pid,ppid:d.ppid,pgid:d.pgid,stat:d.stat})), pgids, snapshot };
      } catch {
        return { roots: [...rootSet], descendants: [], pgids: [], snapshot: [], error: 'tree_collect_failed' };
      }
    };
    const stopOwned = async (reason) => {
      const signalTargets = () => {
        const roots = [...ownedPids];
        const tree = collectProcessTree(roots);
        const desc = (tree.descendants || []).map(d => d.pid).filter(Number.isFinite);
        return { roots, descendants: desc, targets: [...new Set([...roots, ...desc])] };
      };
      let targets = signalTargets();
      for (const pid of targets.targets) { try { process.kill(pid, 'SIGTERM'); } catch {} }
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        targets = signalTargets();
        const any = targets.targets.some(pidAlive);
        if (!any) break;
        await new Promise(r=>setTimeout(r, 200));
      }
      targets = signalTargets();
      const alive = targets.targets.filter(pidAlive);
      return { allStopped: alive.length === 0, alive, reason, descendants: targets.descendants };
    };
    try {
      emitHeartbeat({taskId,leaseId,fencingToken,owner,seq:seq++,status:'STARTING'});
      const cmd = task?.fixture?.command;
      const sleepMs = Number(task?.fixture?.sleep_ms || 0);
      const uncoopMs = Math.min(30000, Math.max(0, Number(task?.fixture?.uncooperative_sleep_ms || 0)));
      const safeCmd = (typeof cmd === 'string' && cmd.length < 200 && (/^echo [A-Za-z0-9 _.-]+ > \/tmp\/[A-Za-z0-9._-]+$/.test(cmd) || /^sleep [0-9]{1,3}$/.test(cmd))) ? cmd : null;
      if (uncoopMs > 0) {
        const { spawn } = await import('node:child_process');
        const secs = Math.ceil(uncoopMs/1000);
        const cp = spawn('bash',['-c',`trap '' TERM; sleep ${secs}; true`],{stdio:'ignore'});
        if (cp.pid) ownedPids.add(cp.pid);
        const done = new Promise(res => cp.on('close', (code,signal)=>{ if(cp.pid){ ownedPids.delete(cp.pid); exitedPids.push({pid:cp.pid,code,signal,at:nowIso()}); } res(code===0); }));
        const start = Date.now();
        while (true) {
          const finished = await Promise.race([done.then(v=>({finished:true,v})), new Promise(r=>setTimeout(()=>r({finished:false}), Math.max(200, heartbeatMs||500)))]);
          if (finished.finished) { execOk = finished.v; note='uncooperative_fixture_exited'; break; }
          const sr = checkStop();
          if (sr && sr.ok) {
            stopRequested = sr.env;
            const stopped = await stopOwned('STOP_REQUESTED');
            evidence.push(`stop:${JSON.stringify({requested:true,allStopped:stopped.allStopped,alive:stopped.alive,owned:[...exitedPids.map(x=>x.pid),...ownedPids],descendants:stopped.descendants||[]})}`);
            if (stopped.allStopped) { execOk=false; note='stopped_cooperative'; }
            else { execOk=false; note='stop_unconfirmed_child_alive'; }
            await Promise.race([done, new Promise(r=>setTimeout(r,500))]);
            break;
          }
          if (leaseExpired()) {
            const stopped = await stopOwned('LEASE_EXPIRED_DURING_EXEC');
            evidence.push(`lease_expiry:${JSON.stringify({leaseExpiresAt,allStopped:stopped.allStopped,alive:stopped.alive,descendants:stopped.descendants||[]})}`);
            execOk=false; note='lease_expired_during_exec';
            await Promise.race([done, new Promise(r=>setTimeout(r,500))]);
            break;
          }
          emitHeartbeat({taskId,leaseId,fencingToken,owner,seq:seq++,status:'RUNNING'});
        }
      } else if (safeCmd) {
        const { spawn } = await import('node:child_process');
        const cp = spawn('bash',['-lc',safeCmd],{stdio:'ignore'});
        if (cp.pid) ownedPids.add(cp.pid);
        const done = new Promise(res => cp.on('close', (code,signal)=>{ if(cp.pid){ ownedPids.delete(cp.pid); exitedPids.push({pid:cp.pid,code,signal,at:nowIso()}); } res(code===0); }));
        const start = Date.now();
        while (true) {
          const finished = await Promise.race([done.then(v=>({finished:true,v})), new Promise(r=>setTimeout(()=>r({finished:false}), Math.max(200, heartbeatMs||500)))]);
          if (finished.finished) { execOk = finished.v; break; }
          const sr = checkStop();
          if (sr && sr.ok) {
            stopRequested = sr.env;
            const stopped = await stopOwned('STOP_REQUESTED');
            evidence.push(`stop:${JSON.stringify({requested:true,allStopped:stopped.allStopped,alive:stopped.alive,owned:[...ownedPids],descendants:stopped.descendants||[]})}`);
            if (stopped.allStopped) { execOk = false; note = 'stopped_cooperative'; }
            else { execOk = false; note = 'stop_unconfirmed_child_alive'; }
            // wait for done best-effort
            await Promise.race([done, new Promise(r=>setTimeout(r,500))]);
            break;
          }
          if (leaseExpired()) {
            const stopped = await stopOwned('LEASE_EXPIRED_DURING_EXEC');
            evidence.push(`lease_expiry:${JSON.stringify({leaseExpiresAt,allStopped:stopped.allStopped,alive:stopped.alive})}`);
            execOk = false; note = 'lease_expired_during_exec';
            await Promise.race([done, new Promise(r=>setTimeout(r,500))]);
            break;
          }
          emitHeartbeat({taskId,leaseId,fencingToken,owner,seq:seq++,status:'RUNNING'});
          if (sleepMs > 0 && Date.now()-start >= sleepMs) { try{cp.kill('SIGTERM');}catch{} execOk = await done; break; }
          if (!heartbeatMs && sleepMs <= 0) { execOk = await done; break; }
        }
        const out=safeCmd.split('>')[1].trim(); evidence.push(`tvbox:${out}`); if(execOk && !stopRequested) note='fixture executed'; else if(!stopRequested) note=note||'fixture failed';
      } else if (sleepMs > 0) {
        const start = Date.now();
        while (Date.now() - start < sleepMs) {
          const sr = checkStop();
          if (sr && sr.ok) {
            stopRequested = sr.env;
            evidence.push(`stop:${JSON.stringify({requested:true,allStopped:true,alive:[],owned:[...ownedPids],mode:'sleep_loop'})}`);
            execOk=false; note='stopped_cooperative'; break;
          }
          if (leaseExpired()) {
            evidence.push(`lease_expiry:${JSON.stringify({leaseExpiresAt,mode:'sleep_loop'})}`);
            execOk=false; note='lease_expired_during_exec'; break;
          }
          emitHeartbeat({taskId,leaseId,fencingToken,owner,seq:seq++,status:'RUNNING'});
          await new Promise(r=>setTimeout(r, Math.min(heartbeatMs||1000, sleepMs)));
        }
        if (!stopRequested && note !== 'lease_expired_during_exec') note='sleep fixture';
      } else {
        note='no-op fixture';
      }
      if (!stopRequested) emitHeartbeat({taskId,leaseId,fencingToken,owner,seq:seq++,status:execOk?'COMPLETING':'FAILING'});
    } catch(e){ execOk=false; note=String(e.message||e); }
    const ts2=nowIso();
    let finalStatus = execOk ? 'DONE' : 'UNKNOWN';
    const stillAlive = [...ownedPids].filter(pidAlive);
    const tree = collectProcessTree([...exitedPids.map(x=>x.pid), ...ownedPids]);
    const descendantAlive = (tree.snapshot || []).filter(r => r.pid !== process.pid && !stillAlive.includes(r.pid) && pidAlive(r.pid)).map(r => r.pid);
    if (stopRequested) {
      const unresolved = [...new Set([...stillAlive, ...descendantAlive])];
      finalStatus = unresolved.length === 0 ? 'STOPPED' : 'UNKNOWN';
      if (unresolved.length > 0) note = `stop_unconfirmed_child_alive:${unresolved.join(',')}`;
    } else if (descendantAlive.length > 0 && finalStatus === 'DONE') {
      finalStatus = 'UNKNOWN';
      note = `descendant_still_alive:${descendantAlive.join(',')}`;
    }
    evidence.push(`process_evidence:${JSON.stringify({spawned:[...exitedPids.map(x=>x.pid),...ownedPids],exited:exitedPids,alive:stillAlive,descendant_alive:descendantAlive,worker_pid:process.pid,wrapper_pid:process.ppid,tree})}`);
    if (finalStatus === 'DONE' && (!Array.isArray(evidence) || evidence.length === 0)) { finalStatus='UNKNOWN'; note='MISSING_EVIDENCE'; }
    const ownershipEvidence = {
      task_id: taskId,
      owner: owner,
      worker_identity: workerId,
      leaseId: leaseId,
      fencingToken: fencingToken,
      ownership_status: leaseExpired() ? 'EXPIRED' : 'ACTIVE',
      recovery_takeover_decision: stopRequested ? 'STOPPED' : null,
      result_identity: `${taskId}:${ts2}:${finalStatus}`,
      checksum: null,
      leaseExpiresAt: leaseExpiresAt,
      timestamps: { report_ts: ts2, observed_at: nowIso() },
      signature_hmac_verification_status: 'SIGNED_BY_WORKER',
    };
    // checksum from evidence artifacts if any object with sha256 exists
    try { const evObj=(evidence||[]).find(x=>x&&typeof x==='object'&&x.sha256); if(evObj) ownershipEvidence.checksum=evObj.sha256; else ownershipEvidence.checksum=crypto.createHash('sha256').update(canonical({taskId,owner,leaseId,fencingToken,finalStatus,ts2})).digest('hex'); } catch { ownershipEvidence.checksum=null; }
    const reportPayload={...basePayload,status:finalStatus,note,evidence,last_heartbeat_seq:seq-1,ownershipEvidence};
    if (stopRequested) reportPayload.stop={requested:true,leaseId,fencingToken};
    report=signMsg({version:'p0-board-msg-v1',type:'REPORT',taskId,ts:ts2,payload:reportPayload},secret);
  }
  const reportPath=path.join(staging,'reports',`${taskId}.report.json`);
  writeJsonAtomic(reportPath, report);
  fs.renameSync(file, path.join(staging,'processed',path.basename(file)+'.'+Date.now()));
  return {ok:true,taskId,reportPath,status:report.payload.status};
}

async function loop(){
  let processed=0;
  do{
    const cand=path.join(staging,'candidates.json');
    if(fs.existsSync(cand)) {
      const r=processCandidateList(cand);
      console.log(JSON.stringify({at:nowIso(),worker:workerId,event:'CANDIDATES',...r}));
    }
    const files=[
      ...fs.readdirSync(staging).filter(f=>f.endsWith('.grant.json')),
      ...fs.readdirSync(staging).filter(f=>f.endsWith('.assignment.json')),
    ].sort();
    for(const f of files){
      if(processed>=maxTasks) break;
      const r=await processAssignment(path.join(staging,f));
      processed++;
      console.log(JSON.stringify({at:nowIso(),worker:workerId,processed,...r}));
    }
    if(once) break;
    const pending=fs.readdirSync(staging).filter(f=>f.endsWith('.assignment.json')||f.endsWith('.grant.json')||f==='candidates.json').length;
    if(drain && pending===0) break;
    if(processed>=maxTasks) break;
    await new Promise(r=>setTimeout(r,pollMs));
  }while(true);
}
loop().catch(e=>{ console.error(e); process.exit(1); });
