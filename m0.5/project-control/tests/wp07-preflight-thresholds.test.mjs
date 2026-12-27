import test from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluateTvboxPreflight } from '../coordinator.mjs';
import { signBoardMessage } from '../board-transport.mjs';

test('WP07 coordinator preflight: 300MB heavy threshold', () => {
  const above = evaluateTvboxPreflight({ memMB:301, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(above.ok, true);
  assert.equal(above.allowHeavy, true);
  const at = evaluateTvboxPreflight({ memMB:300, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(at.ok, true);
  assert.equal(at.allowHeavy, true);
  const below = evaluateTvboxPreflight({ memMB:299, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(below.ok, true); // still above 200 dispatch threshold
  assert.equal(below.allowHeavy, false);
});

test('WP07 coordinator preflight: 200MB dispatch stop threshold', () => {
  const above = evaluateTvboxPreflight({ memMB:201, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(above.ok, true);
  const at = evaluateTvboxPreflight({ memMB:200, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(at.ok, true);
  const below = evaluateTvboxPreflight({ memMB:199, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(below.ok, false);
  assert.ok(below.reasons.some(r=>r.includes('MEM_BELOW_200')));
});

test('WP07 coordinator preflight: 120MB critical protection threshold', () => {
  const above = evaluateTvboxPreflight({ memMB:121, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(above.ok, false); // below 200 also
  assert.equal(above.critical, false);
  const at = evaluateTvboxPreflight({ memMB:120, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(at.ok, false);
  assert.equal(at.critical, false); // < 120 is critical, ==120 not critical
  const below = evaluateTvboxPreflight({ memMB:119, diskMB:500, load1:0, load5:0, load15:0 });
  assert.equal(below.ok, false);
  assert.equal(below.critical, true);
  assert.ok(below.reasons.some(r=>r.includes('MEM_CRITICAL_120')));
});

test('WP07 coordinator preflight: invalid/missing data fail-closed', () => {
  const missing = evaluateTvboxPreflight({ memMB: undefined, diskMB: 500, load1:0, load5:0, load15:0 });
  assert.equal(missing.ok, false);
  assert.ok(missing.reasons.includes('MEM_PARSE_FAIL'));
  const nanMem = evaluateTvboxPreflight({ memMB: Number.NaN, diskMB: 500, load1:0, load5:0, load15:0 });
  assert.equal(nanMem.ok, false);
  const badDisk = evaluateTvboxPreflight({ memMB: 500, diskMB: undefined, load1:0, load5:0, load15:0 });
  assert.equal(badDisk.ok, false);
  assert.ok(badDisk.reasons.some(r=>String(r).includes('DISK_LOW')));
});

test('WP07 coordinator preflight: resource changes between preflight and execution (per-iteration)', () => {
  const iter1 = evaluateTvboxPreflight({ memMB: 350, diskMB: 500, load1:0, load5:0, load15:0 });
  assert.equal(iter1.ok, true);
  assert.equal(iter1.allowHeavy, true);
  const iter2 = evaluateTvboxPreflight({ memMB: 250, diskMB: 500, load1:0, load5:0, load15:0 });
  assert.equal(iter2.ok, true);
  assert.equal(iter2.allowHeavy, false);
  const iter3 = evaluateTvboxPreflight({ memMB: 150, diskMB: 500, load1:0, load5:0, load15:0 });
  assert.equal(iter3.ok, false);
  assert.ok(iter3.reasons.some(r=>r.includes('MEM_BELOW_200')));
});

test('WP07 worker fail-closed on insufficient resources (controlled-local CLI)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'wp07w-'));
  const secret = path.join(dir,'secret.bin');
  fs.writeFileSync(secret, Buffer.alloc(32,7));
  const staging = path.join(dir,'staging');
  ['reports','processed','claims','grants','heartbeats'].forEach(d=>fs.mkdirSync(path.join(staging,d),{recursive:true}));
  // assignment that requires absurd RAM -> worker should REJECTED
  const msg = signBoardMessage({ type:'CLAIM_ACK', taskId:'W1', payload:{ owner:'tvbox-worker', leaseId:'l1', fencingToken:1, lease_expires_at:new Date(Date.now()+60000).toISOString(), task:{task_id:'W1',task_class:'LIGHT',resource_requirements:{ram_mb:999999,disk_mb:1},fixture:{command:'echo W1 > /tmp/wp07_should_not.txt'}} }, secret: fs.readFileSync(secret) });
  fs.writeFileSync(path.join(staging,'W1.grant.json'), JSON.stringify(msg));
  const r = spawnSync(process.execPath, [path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','tvbox-worker.mjs'),'--staging',staging,'--secret',secret,'--once','--drain','--disk-reserve-mb','64','--min-ram-mb','64','--allowed-classes','LIGHT,VERY_LIGHT'], {cwd:process.cwd(), encoding:'utf8', timeout:30000});
  assert.equal(r.status, 0);
  const rep = JSON.parse(fs.readFileSync(path.join(staging,'reports','W1.report.json'),'utf8'));
  assert.equal(rep.payload.status, 'REJECTED');
  assert.ok(String(rep.payload.reason).includes('INSUFFICIENT_RAM'));
  assert.equal(fs.existsSync('/tmp/wp07_should_not.txt'), false);
});
