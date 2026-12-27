import test from 'node:test'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { signBoardMessage } from '../board-transport.mjs';

const WORKER = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs');

test('I04: tvbox-worker rejects assignment with unavailable capability before side effect', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'i04w-'));
  const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const task={task_id:'T1',task_class:'LIGHT',required_capabilities:['tvbox:heavy'],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16}};
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T1',payload:{owner:'w1',leaseId:'L1',fencingToken:1,lease_expires_at:new Date(Date.now()+600000).toISOString(),task},secret});
  fs.writeFileSync(path.join(staging,'T1.grant.json'),JSON.stringify(grant));
  const r=spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',sp,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8'],{encoding:'utf8',timeout:20000});
  assert.equal(r.status,0, r.stderr);
  const rp=path.join(staging,'reports','T1.report.json');
  assert.equal(fs.existsSync(rp),true);
  const rep=JSON.parse(fs.readFileSync(rp,'utf8'));
  assert.equal(rep.payload.status,'REJECTED');
  assert.match(rep.payload.reason,/CAPABILITY_NOT_AVAILABLE:tvbox:heavy/);
});

test('I04: tvbox-worker rejects unknown capability fail-closed', () => {
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'i04w2-'));
  const secret=Buffer.alloc(32,7); const sp=path.join(d,'secret.bin'); fs.writeFileSync(sp,secret);
  const staging=path.join(d,'staging'); fs.mkdirSync(staging,{recursive:true});
  const task={task_id:'T2',task_class:'LIGHT',required_capabilities:['root:all'],required_tools:[],resource_requirements:{ram_mb:64,disk_mb:16}};
  const grant=signBoardMessage({type:'CLAIM_GRANT',taskId:'T2',payload:{owner:'w1',leaseId:'L1',fencingToken:1,lease_expires_at:new Date(Date.now()+600000).toISOString(),task},secret});
  fs.writeFileSync(path.join(staging,'T2.grant.json'),JSON.stringify(grant));
  const r=spawnSync(process.execPath,[WORKER,'--staging',staging,'--secret',sp,'--once','--drain','--disk-reserve-mb','8','--min-ram-mb','8'],{encoding:'utf8',timeout:20000});
  assert.equal(r.status,0, r.stderr);
  const rep=JSON.parse(fs.readFileSync(path.join(staging,'reports','T2.report.json'),'utf8'));
  assert.equal(rep.payload.status,'REJECTED');
  assert.match(rep.payload.reason,/UNKNOWN_CAPABILITY:root:all/);
});
