import test from 'node:test'; import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs'; import path from 'node:path';
import * as coordinator from '../coordinator.mjs';
import * as controlled from '../controlled-executor.mjs';

const PC = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

test('G02: canonical dispatch entry points exist and are exported', () => {
  for (const fn of ['runCoordinatorCycle','dispatchTvboxTasks','processClaimRequest','publishCandidateList','runTvboxPullLoop']) {
    assert.equal(typeof coordinator[fn],'function',`coordinator.${fn} missing`);
  }
  assert.equal(typeof controlled.dispatchControlledTask,'function');
  assert.equal(typeof controlled.evaluateDispatchGates,'function');
});

test('G02: no shadow dispatch directory or parallel queue/scheduler engine', () => {
  assert.equal(fs.existsSync(path.join(PC,'dispatch')),false,'no dispatch/ dir expected');
  for (const banned of ['queue.mjs','scheduler.mjs','ownership-store.mjs','ledger-engine.mjs']) {
    assert.equal(fs.existsSync(path.join(PC,banned)),false,`unexpected parallel engine ${banned}`);
  }
});

test('G02: project-control does not import the r72 dispatcher or legacy runners', () => {
  const files=fs.readdirSync(PC).filter(f=>f.endsWith('.mjs'));
  const offenders=[];
  for (const f of files) {
    const s=fs.readFileSync(path.join(PC,f),'utf8');
    if (/from\s+['"][^'"]*r72-distributed[^'"]*(dispatcher|scheduler|collector)/.test(s)) offenders.push(f);
    if (/from\s+['"][^'"]*r75-distributed/.test(s)) offenders.push(f);
  }
  assert.deepEqual(offenders,[],'project-control must not import legacy dispatch/runner modules');
});

test('G02: supervisor controlled dispatch is opt-in, observe is default', () => {
  const s=fs.readFileSync(path.join(PC,'cai-supervisor.mjs'),'utf8');
  assert.match(s,/enable-controlled-dispatch/);
  assert.match(s,/mode=['"]observe['"]/);
  // no auto-enable / persistent ALWAYS
  assert.doesNotMatch(s,/auto[_-]?approve/i);
  assert.doesNotMatch(s,/ALWAYS/);
});

test('G02: both local and remote dispatch use the same TaskBoard lifecycle primitives', () => {
  const c=fs.readFileSync(path.join(PC,'coordinator.mjs'),'utf8');
  const e=fs.readFileSync(path.join(PC,'controlled-executor.mjs'),'utf8');
  assert.match(c,/board\.claim\(|\.claim\(/);
  assert.match(c,/applyVerifiedReport/);
  assert.match(e,/board\.claim\(/);
  assert.match(e,/board\.complete\(|complete\(/);
  assert.match(e,/verifyOwnershipForAcceptance/);
  // controlled executor must revalidate immediately before side effect
  assert.match(e,/PRE_EXEC_DRIFT|CAPABILITY_RECHECK|OWNERSHIP_RECHECK/);
});
