#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { executeTakeover, HandoffReplayStore } from './src/handoff-takeover.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EVID = path.join(__dirname, 'evidence', 'p0-006-integrated');
const ART = path.join(__dirname, 'artifacts', 'p0-006-integrated');
fs.mkdirSync(EVID, { recursive: true }); fs.mkdirSync(ART, { recursive: true });
const SSH = ['ssh','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','tvbox-admin'];
const SCP = ['scp','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no'];
const REMOTE_BASE = '/home/admin/ai-collab';
const TASK_ID = `p006i-${Date.now()}`;
const now = () => new Date().toISOString();
const log = (...a) => console.log(now(), ...a);
function sh(cmd,args,timeout=120000){ const r=spawnSync(cmd,args,{encoding:'utf8',timeout,maxBuffer:10*1024*1024}); return {status:r.status,stdout:r.stdout||'',stderr:r.stderr||'',ok:r.status===0}; }
function ssh(cmd,timeout=120000){ return sh(SSH[0],[...SSH.slice(1),cmd],timeout); }
function scpTo(l,r){ return sh(SCP[0],[...SCP.slice(1),l,`tvbox-admin:${r}`]); }
function scpFrom(r,l){ return sh(SCP[0],[...SCP.slice(1),`tvbox-admin:${r}`,l]); }
function save(name,obj){ const p=path.join(EVID,name); fs.writeFileSync(p, typeof obj==='string'?obj:JSON.stringify(obj,null,2)); return p; }
function sha256File(p){ return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); }
function canonical(obj){ if(Array.isArray(obj)) return '['+obj.map(canonical).join(',')+']'; if(obj&&typeof obj==='object'){const ks=Object.keys(obj).sort(); return '{'+ks.map(k=>JSON.stringify(k)+':'+canonical(obj[k])).join(',')+'}';} return JSON.stringify(obj); }
async function sleep(ms){ return new Promise(r=>setTimeout(r,ms)); }

const report = { taskId:TASK_ID, startedAt:now(), integrated:true, phases:{} };

function preflight() {
  const r = ssh(`awk '/MemAvailable:/ {printf "%d", $2/1024}' /proc/meminfo; echo; cat /proc/loadavg; echo "---"; for d in pending running done failed unknown; do echo $d:$(ls ${REMOTE_BASE}/tasks/$d 2>/dev/null|wc -l); done; echo "---"; ps -eo pid,user,args | grep -i "[o]pencode" || echo NO_OC`);
  report.phases.preflight = {status:r.status, stdout:r.stdout};
  save('preflight.txt', r.stdout+'\n'+r.stderr);
  if(!r.ok) throw new Error('PREFLIGHT_SSH_FAILED');
  const mem = parseInt(r.stdout);
  if(mem < 250) throw new Error('LOW_MEM');
  if(!r.stdout.includes('NO_OC')) throw new Error('OPENCODE_RUNNING');
  return {mem};
}

function buildTask() {
  return `#!/usr/bin/env bash
set -euo pipefail
BASE="${REMOTE_BASE}"
ART="$BASE/artifacts/${TASK_ID}"
mkdir -p "$ART/logs"
echo "STEP1_START $(date -Is)" > "$ART/logs/task.log"
echo '{"taskId":"${TASK_ID}","step":1,"status":"CHECKPOINT","completed":["step1"],"unfinished":["step2"],"baseRevision":"HEAD"}' > "$ART/checkpoint.json"
echo "step1 output" > "$ART/step1.txt"
echo "CHECKPOINT_READY $(date -Is)" >> "$ART/logs/task.log"
for i in $(seq 1 120); do
  if [ -f "$ART/RELEASE" ]; then
    echo "RELEASED $(date -Is)" >> "$ART/logs/task.log"
    exit 99
  fi
  sleep 1
done
echo "TIMEOUT_WAITING_RELEASE $(date -Is)" >> "$ART/logs/task.log"
exit 98
`;
}

function signAndEnqueue(script) {
  const secret = fs.readFileSync(path.join(__dirname,'secrets/hmac.key'));
  const taskMeta = {taskId:TASK_ID, taskType:'fixture', baseRevision:'HEAD'};
  const taskScriptB64 = Buffer.from(script).toString('base64');
  const payload = canonical({version:'r76-hmac-v1',taskId:TASK_ID,task:taskMeta,taskScriptB64});
  const mac = crypto.createHmac('sha256',secret).update(payload).digest('hex');
  const env = {version:'r76-hmac-v1',alg:'HMAC-SHA256',taskId:TASK_ID,task:taskMeta,taskScriptB64,mac};
  const local = path.join(EVID, `${TASK_ID}.envelope.json`);
  fs.writeFileSync(local, JSON.stringify(env));
  let r = scpTo(local, `${REMOTE_BASE}/tasks/staging/${TASK_ID}.envelope.json`);
  report.phases.upload = r; if(!r.ok) throw new Error('UPLOAD_FAILED '+r.stderr);
  r = ssh(`python3 ${REMOTE_BASE}/scripts/r77-verify-enqueue.py ${REMOTE_BASE}/tasks/staging/${TASK_ID}.envelope.json`);
  report.phases.enqueue = {status:r.status,stdout:r.stdout,stderr:r.stderr};
  save('enqueue.txt',r.stdout+'\n'+r.stderr);
  if(!r.ok || !r.stdout.includes('ACCEPTED')) throw new Error('ENQUEUE_FAILED');
}

async function main() {
  log('START', TASK_ID);
  const pf = preflight(); log('PREFLIGHT', pf);
  ssh(`mkdir -p ${REMOTE_BASE}/tasks/staging ${REMOTE_BASE}/artifacts`);
  signAndEnqueue(buildTask()); log('ENQUEUED');

  const w = ssh(`timeout 240 ${REMOTE_BASE}/scripts/task-worker.sh > ${REMOTE_BASE}/logs/${TASK_ID}-worker.log 2>&1 & echo $!`);
  report.phases.worker_start = w.stdout.trim();
  save('worker_start.txt', w.stdout+w.stderr); log('WORKER', w.stdout.trim());

  let ckReady=false;
  for(let i=0;i<90;i++){
    const r=ssh(`test -f ${REMOTE_BASE}/artifacts/${TASK_ID}/checkpoint.json && echo READY || echo NO`);
    if(r.stdout.trim()==='READY'){ ckReady=true; break; }
    await sleep(1000);
  }
  if(!ckReady) throw new Error('NO_CHECKPOINT');
  report.phases.checkpoint_ready = true; log('CHECKPOINT_READY');

  const own = JSON.parse(ssh(`cat ${REMOTE_BASE}/state/ownership/${TASK_ID}.ownership.json`).stdout);
  const hb = JSON.parse(ssh(`cat ${REMOTE_BASE}/state/heartbeats/${TASK_ID}.json`).stdout);
  report.phases.tvbox_ownership = own; report.phases.tvbox_heartbeat = hb;
  save('tvbox-ownership.json', own); save('tvbox-heartbeat.json', hb);

  const localArt = path.join(ART, TASK_ID);
  fs.mkdirSync(localArt, {recursive:true});
  for(const f of ['checkpoint.json','step1.txt','logs/task.log']){
    scpFrom(`${REMOTE_BASE}/artifacts/${TASK_ID}/${f}`, path.join(localArt, f.replace('/','_')));
  }
  const pulledCk = JSON.parse(fs.readFileSync(path.join(localArt,'checkpoint.json'),'utf8'));
  save('checkpoint.json', pulledCk);

  const manifestFiles = ['checkpoint.json','step1.txt','logs_task.log'].filter(f=>fs.existsSync(path.join(localArt,f))).map(rel=>({rel,abs:path.join(localArt,rel)}));
  const manifest = {
    version:'r77-handoff-v1', taskId:TASK_ID, source:'tvbox-admin', destination:'macbox-coordinator',
    baseRevision:'HEAD', fromOwner: own.ownerId, toOwner:'macbox-coordinator',
    fencingToken: own.fencingToken + 1, checkpoint: pulledCk,
    files: manifestFiles.map(f=>({path:f.rel,sha256:sha256File(f.abs),size:fs.statSync(f.abs).size})),
    createdAt: now()
  };
  save('handoff-manifest.json', manifest);

  const secret = fs.readFileSync(path.join(__dirname,'secrets/hmac.key'));
  const replayStore = new HandoffReplayStore(path.join(EVID, 'handoff-replay.json'));
  const handoffId = `${TASK_ID}-handoff-1`;
  const prevFt = own.fencingToken;
  const nextFt = prevFt + 1;

  const takeover = await executeTakeover({
    taskId: TASK_ID, handoffId, expectedDestination: 'macbox-coordinator',
    pkgDir: localArt, manifest, secret, previousFencingToken: prevFt, nextFencingToken: nextFt,
    leaseState: { leaseId: own.leaseId, leaseExpiresAt: own.leaseExpiresAt },
    replayStore,
    fenceOldOwner: async ({taskId, previousFencingToken, nextFencingToken}) => {
      const revoke = ssh(`python3 - <<'PY'
import json,os,time,uuid
p='${REMOTE_BASE}/state/ownership/${taskId}.ownership.json'
st=json.load(open(p))
now=int(time.time()*1000)
old_ft=st.get('fencingToken',0)
if old_ft!=${previousFencingToken}:
    print(json.dumps({'ok':False,'reason':'FENCING_MISMATCH','actual':old_ft})); raise SystemExit(0)
st['ownerId']='macbox-coordinator'
st['leaseId']=str(uuid.uuid4())
st['fencingToken']=${nextFencingToken}
st['leaseExpiresAt']=now+60000
st['status']='ACTIVE'
st.setdefault('history',[]).append({'event':'s4_takeover_fence','oldOwner':'${own.ownerId}','newOwner':'macbox-coordinator','fencingToken':${nextFencingToken},'at':time.strftime('%Y-%m-%dT%H:%M:%S%z')})
tmp=p+'.tmp'; json.dump(st,open(tmp,'w')); os.replace(tmp,p)
print(json.dumps({'ok':True,'oldFencingToken':old_ft,'newFencingToken':st['fencingToken'],'newOwner':st['ownerId'],'leaseId':st['leaseId']}))
PY`);
      save('revoke.json', revoke.stdout+'\n'+revoke.stderr);
      try { const j=JSON.parse(revoke.stdout.trim()); return j; } catch { return {ok:false,reason:'BAD_REVOKE_JSON',stdout:revoke.stdout}; }
    },
    acquireNewOwnership: async ({taskId, handoffId, nextFencingToken}) => {
      // ownership already fenced on TVBox; MacBox records acquisition locally
      const acq = { ok:true, taskId, handoffId, owner:'macbox-coordinator', fencingToken:nextFencingToken, acquiredAt: now() };
      save('macbox-acquire.json', acq);
      return acq;
    },
    continueUnfinishedWork: async ({checkpoint, unfinished}) => {
      if (!unfinished.includes('step2')) return {ok:false, reason:'UNEXPECTED_UNFINISHED'};
      fs.writeFileSync(path.join(localArt,'step2.txt'), 'step2 completed by macbox\n');
      const final = {taskId:TASK_ID, status:'DONE', completed:[...checkpoint.completed,'step2'], unfinished:[], completedBy:'macbox-coordinator', finishedAt: now()};
      fs.writeFileSync(path.join(localArt,'final.json'), JSON.stringify(final,null,2));
      save('final.json', final);
      return {ok:true, final};
    },
    writeAudit: async (ev) => { fs.appendFileSync(path.join(EVID,'audit.log'), JSON.stringify(ev)+'\n'); }
  });

  report.phases.takeover = { ok: takeover.ok, reason: takeover.reason, state: takeover.state };
  save('takeover.json', { ok: takeover.ok, reason: takeover.reason, state: takeover.state, handoffId: takeover.handoffId });

  // release TVBox worker and observe fence loss
  ssh(`touch ${REMOTE_BASE}/artifacts/${TASK_ID}/RELEASE`);
  await sleep(8000);
  const postHb = ssh(`cat ${REMOTE_BASE}/state/heartbeats/${TASK_ID}.json`);
  const postOwn = ssh(`cat ${REMOTE_BASE}/state/ownership/${TASK_ID}.ownership.json`);
  const postState = ssh(`for d in pending running done failed unknown; do echo $d:$(ls ${REMOTE_BASE}/tasks/$d/${TASK_ID}.task* 2>/dev/null|wc -l); done`);
  save('post-heartbeat.json', postHb.stdout); save('post-ownership.json', postOwn.stdout); save('post-state.txt', postState.stdout);

  const oldCanWrite = ssh(`python3 - <<'PY'
import json,time
p='${REMOTE_BASE}/state/ownership/${TASK_ID}.ownership.json'
st=json.load(open(p)); now=int(time.time()*1000)
ok = st.get('status')=='ACTIVE' and st.get('leaseExpiresAt',0)>now and st.get('ownerId')=='${own.ownerId}' and st.get('leaseId')=='${own.leaseId}' and int(st.get('fencingToken',-1))==${prevFt}
print('CAN_WRITE' if ok else 'BLOCKED')
PY`);
  const oldBlocked = oldCanWrite.stdout.trim()==='BLOCKED';
  const tvboxDone = postState.stdout.includes('done:1');
  const tvboxFenceLost = postState.stdout.includes('unknown:1') || postHb.stdout.includes('fence_lost');
  report.phases.post = { oldBlocked, tvboxDone, tvboxFenceLost, postState: postState.stdout.trim() };
  report.result = (takeover.ok && oldBlocked && tvboxFenceLost && !tvboxDone) ? 'PASS_CONTROLLED_INTEGRATED' : 'PARTIAL';
  report.finishedAt = now();
  save('REPORT.json', report);
  log('RESULT', report.result);
  console.log(JSON.stringify({result:report.result, taskId:TASK_ID, takeoverOk:takeover.ok, oldBlocked, tvboxDone, tvboxFenceLost}));
}

main().catch(e=>{ report.error=String(e); report.result='FAIL'; report.finishedAt=now(); save('REPORT.error.json', report); console.error(e); process.exit(1); });
