import { canonicalProtectedPresent, CANONICAL_SKIP_REASON, brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CLI = path.join(ROOT,'m0.5/project-control/cai-supervisor.mjs');
function tmp(pfx='cai-sup-'){ return fs.mkdtempSync(path.join(os.tmpdir(),pfx)); }
function run(args, opts={}){
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: ROOT, encoding:'utf8', timeout: opts.timeout||30000, env: {...process.env} });
  let json=null; try { json=JSON.parse((r.stdout||'').trim()||'null'); } catch { try { json=JSON.parse((r.stdout||'').trim().split('\n').filter(Boolean).pop()||'null'); } catch {} }
  return { ...r, json };
}
function sleep(ms){ spawnSync('sleep',[String(ms/1000)]); }
// WS606 hardening (was: fixed sleep(800) before the duplicate-start check,
// flaky under load — see WS603 backlog): poll real supervisor status until
// the predicate holds or the deadline passes; no fixed-sleep assumptions.
function waitForStatus(state, pred, timeoutMs=10000){
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const r = run(['status','--state-dir',state]);
    last = r.json;
    if (r.status === 0 && last && pred(last)) return last;
    sleep(100);
  }
  return last;
}

test('WP06: once runs observe cycle and protected hashes unchanged', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const d=tmp(); const report=path.join(d,'once.json'); const state=path.join(d,'state');
  const r=run(['once','--ledger','m0.5/project-control/TASK-LEDGER.json','--report',report,'--mode','observe','--state-dir',state]);
  assert.equal(r.status,0, r.stderr||r.stdout);
  assert.equal(r.json.ok,true);
  assert.equal(r.json.integrity.protected_unchanged,true);
  assert.ok(fs.existsSync(report));
});

test('WP06: recover --dry-run produces decisions and no owner session restore', () => {
  const d=tmp(); const state=path.join(d,'state');
  // WS619: recover against an isolated synthetic ledger fixture, not the
  // canonical operational ledger (absent on clean clones by design).
  const fixtureLedger=path.join(d,'fixture-ledger.json');
  fs.writeFileSync(fixtureLedger, JSON.stringify({schema:'cai-task-board-v2',version:'2.0.0',updatedAt:new Date().toISOString(),tasks:[]},null,2));
  const r=run(['recover','--dry-run','--ledger',fixtureLedger,'--state-dir',state]);
  assert.equal(r.status,0, r.stderr||r.stdout);
  assert.equal(r.json.ok,true);
  assert.equal(r.json.mode,'DRY_RUN');
  assert.equal(r.json.owner_session_restore,'DISABLED');
  assert.ok(Array.isArray(r.json.decisions));
});

test('WP06: status on empty state reports not running', () => {
  const d=tmp(); const state=path.join(d,'state');
  const r=run(['status','--state-dir',state]);
  assert.equal(r.status,0, r.stderr||r.stdout);
  assert.equal(r.json.alive,false);
});

test('WP06: start/max-cycles lifecycle, duplicate start rejected, stop/status clean', () => {
  const d=tmp(); const state=path.join(d,'state');
  const s=run(['start','--interval-ms','500','--max-cycles','2','--ledger','m0.5/project-control/TASK-LEDGER.json','--mode','observe','--state-dir',state]);
  assert.equal(s.status,0, s.stderr||s.stdout);
  assert.equal(s.json.ok,true);
  // Poll until the supervisor is observably alive (was sleep(800) + assumed
  // alive; under load the duplicate-start check was skipped or raced).
  const st=waitForStatus(state, (j) => j.alive === true);
  assert.ok(st && st.alive === true, 'supervisor must reach alive state before duplicate-start check');
  const dup=run(['start','--interval-ms','500','--max-cycles','2','--ledger','m0.5/project-control/TASK-LEDGER.json','--mode','observe','--state-dir',state]);
  assert.equal(dup.json.ok,false);
  assert.equal(dup.json.reason,'ALREADY_RUNNING');
  run(['stop','--state-dir',state]);
  const fin=waitForStatus(state, (j) => j.alive === false && j.status && j.status.status === 'STOPPED');
  assert.ok(fin && fin.alive === false, 'supervisor must stop cleanly');
  assert.equal(fin.status.status,'STOPPED');
});

test('WP01: observe once does not change canonical ledger hash', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  const before = spawnSync('sha256sum',['m0.5/project-control/TASK-LEDGER.json'],{cwd:ROOT,encoding:'utf8'}).stdout.trim().split(/\s+/)[0];
  const d=tmp(); const report=path.join(d,'once.json'); const state=path.join(d,'state');
  const r=run(['once','--ledger','m0.5/project-control/TASK-LEDGER.json','--report',report,'--mode','observe','--state-dir',state]);
  assert.equal(r.status,0);
  const after = spawnSync('sha256sum',['m0.5/project-control/TASK-LEDGER.json'],{cwd:ROOT,encoding:'utf8'}).stdout.trim().split(/\s+/)[0];
  assert.equal(before, after);
});
