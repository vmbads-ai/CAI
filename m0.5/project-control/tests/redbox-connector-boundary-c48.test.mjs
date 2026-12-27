import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const connector = path.resolve(__dirname, '../../redbox-connector/connector.mjs');
function run(taskObj) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(),'c48-'));
  const f = path.join(d,'task.json');
  fs.writeFileSync(f, JSON.stringify(taskObj));
  const r = spawnSync(process.execPath, [connector, 'deliver', '--task', f, '--serial', 'offline-test-serial'], { encoding:'utf8', timeout:10000 });
  const out = (r.stdout||'') + (r.stderr||'');
  let j=null; try { j=JSON.parse((r.stdout||'').trim()); } catch {}
  return {code:r.status, out, j};
}

test('CAI-048 boundary: invalid task_id rejected', () => {
  const r=run({task_id:'bad id!',type:'LOCAL_SHELL',command:'echo hi'});
  assert.equal(r.j?.ok,false);
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
  assert.ok(r.j.errors.includes('BAD_TASK_ID'));
});

test('CAI-048 boundary: unsupported type rejected', () => {
  const r=run({task_id:'t1',type:'ROOT_EXEC',command:'echo hi'});
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
  assert.ok(r.j.errors.includes('UNSUPPORTED_TYPE'));
});

test('CAI-048 boundary: missing command rejected', () => {
  const r=run({task_id:'t1',type:'LOCAL_SHELL',command:''});
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
});

test('CAI-048 boundary: sensitive without approval rejected', () => {
  const r=run({task_id:'t1',type:'LOCAL_SHELL',command:'echo hi',sensitive:true});
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
  assert.ok(r.j.errors.includes('SENSITIVE_REQUIRES_APPROVAL'));
});

test('CAI-048 boundary: privileged/unsupported field rejected', () => {
  const r=run({task_id:'t1',type:'LOCAL_SHELL',command:'echo hi',auto_approve:true});
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
  assert.ok(r.j.errors.some(e=>String(e).includes('UNSUPPORTED_PRIVILEGED_FIELD')));
});

test('CAI-048 boundary: malformed fencingToken/leaseId rejected', () => {
  const r=run({task_id:'t1',type:'LOCAL_SHELL',command:'echo hi',fencingToken:'x',leaseId:123});
  assert.equal(r.j?.reason,'VALIDATION_FAILED');
  assert.ok(r.j.errors.includes('BAD_FENCING_TOKEN'));
  assert.ok(r.j.errors.includes('BAD_LEASE_ID'));
});
