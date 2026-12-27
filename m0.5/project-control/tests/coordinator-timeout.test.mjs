import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCoordinatorCycle } from '../coordinator.mjs';

function mkLedger(tasks){ return {version:'1.0',updatedAt:new Date().toISOString(),tasks}; }

test('coordinator marks exec timeout as UNKNOWN (fail-closed, monotonic duration recorded)', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ct-'));
  const p=path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]),null,2));
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'test', maxTasks:1, execTimeoutMs:50,
    executor: async () => await new Promise(res => setTimeout(() => res({ok:true}), 500))
  });
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].reason,'EXEC_TIMEOUT');
  const l=JSON.parse(fs.readFileSync(p,'utf8'));
  assert.equal(l.tasks[0].state,'UNKNOWN');
});

test('cooperative executor receives AbortSignal on timeout', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ct-'));
  const p=path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]),null,2));
  let sawAbort=false;
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'test', maxTasks:1, execTimeoutMs:30,
    executor: async (_task,_lease,{signal}) => {
      signal.addEventListener('abort', ()=>{ sawAbort=true; });
      await new Promise(res => setTimeout(res, 200));
      return {ok:true,version:'cai-result-v1',evidence:["ok"]};
    }
  });
  assert.equal(r.results[0].action,'UNKNOWN');
  assert.equal(r.results[0].signalAborted,true);
  await new Promise(res => setTimeout(res, 50));
  assert.equal(sawAbort,true);
  const l=JSON.parse(fs.readFileSync(p,'utf8'));
  assert.equal(l.tasks[0].state,'UNKNOWN');
});

test('late completion after timeout is rejected by fencing (no board overwrite)', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ct-'));
  const p=path.join(dir,'TASK-LEDGER.json');
  fs.writeFileSync(p,JSON.stringify(mkLedger([{task_id:'T1',title:'t',priority:'P0',dependencies:[],state:'READY',acceptance_criteria:'a'}]),null,2));
  let leaseRef=null;
  const r = await runCoordinatorCycle({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),
    ledgerPath:p, machine:'MACBOX', owner:'test', maxTasks:1, execTimeoutMs:30,
    executor: async (_task,lease) => {
      leaseRef=lease;
      await new Promise(res => setTimeout(res, 200));
      return {ok:true,version:'cai-result-v1', evidence:['late']};
    }
  });
  assert.equal(r.results[0].action,'UNKNOWN');
  // simulate late executor trying to complete with old lease - should be fenced
  const { TaskBoard } = await import('../task-board.mjs');
  const b=new TaskBoard(p);
  const late=b.complete('T1',{owner:'test',leaseId:leaseRef.leaseId,fencingToken:leaseRef.fencingToken,evidence:['late']});
  assert.equal(late.ok,false);
  assert.equal(late.reason,'FENCING_MISMATCH');
  const l=JSON.parse(fs.readFileSync(p,'utf8'));
  assert.equal(l.tasks[0].state,'UNKNOWN');
});
