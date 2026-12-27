#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function sha256(p){ try { return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'); } catch { return null; } }
function readJson(p){ try { return JSON.parse(fs.readFileSync(p,'utf8')); } catch { return null; } }

export function evaluateCompletionGate({root=process.cwd()}={}) {
  const checks = [];
  const add = (id, status, detail, evidence=[]) => checks.push({id,status,detail,evidence});
  // Protected hashes
  const expected = {
    'm0.5/approval-broker/src/lock.js': 'aaadc27cd8577d7d360d38db4046d9df5f2bb4446bfa13fdf71f79112af6c0a0',
    'm0.5/approval-broker/src/wal.js': '2d1ed768f561388a2f68b009a3d24509f7ed59bafd8185de9120c7caa5d4f3cb',
    'm0.5/project-control/TASK-LEDGER.json': '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391',
  };
  let hashOk = true;
  for (const [f,h] of Object.entries(expected)) {
    const a = sha256(path.resolve(root,f));
    if (a !== h) { hashOk = false; add(`hash:${f}`,'FAIL',`expected ${h} got ${a}`,[f]); }
    else add(`hash:${f}`,'PASS','unchanged',[f]);
  }

  // Test manifest
  const manifest = readJson(path.resolve(root,'m0.5/CAI-TEST-MANIFEST.json'));
  const requiredSuites = ['project-control','r77-r72-r76','gateway-cpea-redbox-poc','sec54'];
  if (!manifest) add('manifest','FAIL','CAI-TEST-MANIFEST.json missing or invalid');
  else {
    for (const s of requiredSuites) {
      const r = (manifest.results||[]).find(x=>x.suite===s);
      if (!r) { add(`suite:${s}`,'NOT_TESTED','missing from manifest'); continue; }
      const ok = r.exit_code === 0 && (r.summary?.fail===0 || r.summary?.fail==='0');
      add(`suite:${s}`, ok?'PASS':'FAIL', `exit=${r.exit_code} summary=${JSON.stringify(r.summary)}`, [r.command||'']);
    }
  }

  // Core E2E evidence
  const e2e = (manifest?.results||[]).find(x=>x.suite==='core-e2e-hardened' || x.suite==='core-e2e-and-parity-batch');
  if (e2e && e2e.summary?.fail===0) add('core-e2e','PASS_CONTROLLED','fixture E2E pass (not live acceptance)', [e2e.command]);
  else add('core-e2e','NOT_TESTED','core E2E evidence missing');

  // Candidates
  const cand = readJson(path.resolve(root,'m0.5/CAI-VALIDATED-CANDIDATES.json'));
  if (!cand) add('candidates','FAIL','CAI-VALIDATED-CANDIDATES.json missing');
  else {
    const counts = cand.counts || {};
    const nd = counts.NEEDS_DEEP_VALIDATION || 0;
    add('candidates','PARTIAL',`counts=${JSON.stringify(counts)}`, ['m0.5/CAI-VALIDATED-CANDIDATES.json']);
    if (nd > 0) add('candidates.deep_validation','NOT_COMPLETE',`${nd} candidates still NEEDS_DEEP_VALIDATION`);
  }

  // Blockers
  const blockersPath = path.resolve(root,'m0.5/CAI-BLOCKER-REGISTER.md');
  add('blockers','PRESENT', fs.existsSync(blockersPath)?'blocker register present - review required':'missing', [blockersPath]);

  // Live/gov gates - honest
  add('live.tvbox_strict_ownership','NOT_TESTED','CAI-BLK-001 physical/live evidence required');
  add('live.redbox_adb','BLOCKED_PHYSICAL','CAI-BLK-002 adb/device required');
  add('gov.owner_approvals','BLOCKED_OWNER','CAI-BLK-003/004/005/006 owner approval required');
  add('gov.external_gates','BLOCKED_EXTERNAL','CAI-BLK-007/008 external/governance');

  const fail = checks.filter(c=>c.status==='FAIL');
  const blocking = checks.filter(c=>['NOT_TESTED','BLOCKED_PHYSICAL','BLOCKED_OWNER','BLOCKED_EXTERNAL','NOT_COMPLETE','PARTIAL','PRESENT'].includes(c.status));
  const projectCompleted = fail.length===0 && blocking.length===0;
  const productionReadiness = 'NO_GO'; // mandatory live/gov gates unresolved by definition until proven
  return {
    ts: new Date().toISOString(),
    projectCompleted: projectCompleted ? 'YES' : 'NO',
    productionReadiness,
    checks,
    summary: { total: checks.length, pass: checks.filter(c=>c.status.startsWith('PASS')).length, fail: fail.length, blocking: blocking.length }
  };
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  const root = process.argv.includes('--root') ? process.argv[process.argv.indexOf('--root')+1] : process.cwd();
  console.log(JSON.stringify(evaluateCompletionGate({root}), null, 2));
}
