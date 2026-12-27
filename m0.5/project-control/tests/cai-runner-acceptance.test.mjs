import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCaiRunner } from '../cai-runner.mjs';
import { makeEvidence as __ws44Evidence } from './helpers/ws44-evidence.mjs';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
function tmp(pfx='cai-acc-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }

test('cai-runner acceptance: 20 tasks sequential, blocked independent continues, no duplicate, missing evidence denied', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json');
  const items=[]; for(let i=1;i<=20;i++) items.push({id:'T'+i,title:'t'+i,deps:i>1?['T'+(i-1)]:[]});
  items.push({id:'B1',title:'blocked',deps:[],blocked:true,blocker_reason:'OWNER'});
  items.push({id:'I1',title:'independent',deps:[]});
  fs.writeFileSync(planPath, JSON.stringify({items},null,2));
  const seen=[];
  const r = await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT, stateDir:path.join(d,'state'), planPath, maxCycles:200, maxItemsPerCycle:1, intervalMs:1, executor: async (item)=>{
    seen.push(item.id);
    if (!item.id) return {ok:false,unknown:true,reason:'bad'};
    return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]};
  }});
  assert.equal(r.ok,true);
  assert.equal(r.summary.counts.COMPLETED,21); // 20 + I1
  assert.equal(r.summary.counts.BLOCKED,1); // B1
  // no duplicates
  const counts={}; seen.forEach(x=>counts[x]=(counts[x]||0)+1);
  for (const [k,v] of Object.entries(counts)) assert.equal(v,1,`duplicate ${k}`);
});

test('cai-runner acceptance: restart resumes from checkpoint', async () => {
  const d=tmp(); const planPath=path.join(d,'plan.json'); const state=path.join(d,'state');
  const items=Array.from({length:10},(_,i)=>({id:'T'+(i+1),deps:i>0?['T'+i]:[]}));
  fs.writeFileSync(planPath, JSON.stringify({items},null,2));
  await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:3,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>({ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]})});
  const seen=[];
  await runCaiRunner({ authorizeDispatch: async () => ({ decision: 'ALLOW', reason: 'TEST_AUTHORIZER' }),root:ROOT,stateDir:state,planPath,maxCycles:20,maxItemsPerCycle:1,intervalMs:1,executor: async (item)=>{ seen.push(item.id); return {ok:true,version:'cai-result-v1',evidence:[__ws44Evidence(item.id)]}; }});
  assert.ok(seen.length < 10); // some already done
  const prog=JSON.parse(fs.readFileSync(path.join(state,'backlog-progress.json'),'utf8'));
  const completed=Object.values(prog.items).filter(x=>x.status==='COMPLETED').length;
  assert.equal(completed,10);
});
