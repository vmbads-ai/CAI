import test from 'node:test'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { signBoardMessage } from '../board-transport.mjs';
const WORKER=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs');
function setup(){ const d=fs.mkdtempSync(path.join(os.tmpdir(),'i04repl-')); const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret); const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true}); return {d,secret,sp,staging}; }
function grant(secret,taskId){ return signBoardMessage({type:'CLAIM_GRANT',taskId,payload:{owner:'w1',leaseId:'L1',fencingToken:1,lease_expires_at:new Date(Date.now()+600000).toISOString(),task:{task_id:taskId,task_class:'LIGHT',required_capabilities:[],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16},fixture:{command:`echo ${taskId}`}}},secret}); }
function run(sp,staging){ return spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',sp,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8'],{encoding:'utf8',timeout:20000}); }

test('I04/G04: duplicate identical grant is rejected by worker replay guard', () => {
  const {secret,sp,staging}=setup();
  const g=grant(secret,'T1');
  fs.writeFileSync(path.join(staging,'A.grant.json'),JSON.stringify(g));
  fs.writeFileSync(path.join(staging,'B.grant.json'),JSON.stringify(g)); // same mac, different filename
  const r=run(sp,staging);
  assert.equal(r.status,0,r.stderr);
  const reports=fs.readdirSync(path.join(staging,'reports')).filter(f=>f.endsWith('.report.json'));
  assert.equal(reports.length,1,'only one execution/report for replayed grant');
  const out=r.stdout;
  assert.match(out,/REPLAY_DETECTED/);
});

test('I04/G04: distinct valid grants remain usable', () => {
  const {secret,sp,staging}=setup();
  fs.writeFileSync(path.join(staging,'A.grant.json'),JSON.stringify(grant(secret,'T1')));
  fs.writeFileSync(path.join(staging,'B.grant.json'),JSON.stringify(grant(secret,'T2')));
  const r=run(sp,staging);
  assert.equal(r.status,0,r.stderr);
  const reports=fs.readdirSync(path.join(staging,'reports')).filter(f=>f.endsWith('.report.json')).sort();
  assert.deepEqual(reports,['T1.report.json','T2.report.json']);
});
