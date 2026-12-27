import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCapabilityReport } from './worker-capability-report.mjs';

test('capability report: missing worker_id fails', () => {
  const r=buildCapabilityReport({});
  assert.equal(r.ok,false);
  assert.ok(r.errors.includes('MISSING:worker_id'));
});

test('capability report: unknown fields remain UNKNOWN', () => {
  const r=buildCapabilityReport({worker_id:'w1'});
  assert.equal(r.report.status,'UNKNOWN');
  assert.equal(r.report.resources.cpu,'UNKNOWN');
});

test('capability report: no heartbeat means cannot claim live', () => {
  const r=buildCapabilityReport({worker_id:'w1',status:'IDLE'});
  assert.equal(r.report.status,'UNKNOWN');
  assert.ok(r.errors.includes('MISSING:heartbeat_ts'));
});

test('capability report: valid offline with no heartbeat is ok', () => {
  const r=buildCapabilityReport({worker_id:'w1',status:'OFFLINE',capabilities:['LOCAL_SHELL']});
  assert.equal(r.ok,true);
  assert.equal(r.report.status,'OFFLINE');
});
