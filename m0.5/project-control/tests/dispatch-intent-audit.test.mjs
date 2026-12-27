import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendIntentRecord, appendResultRecord, reconcileIntentAuditStore, verifyIntentAuditStore } from '../dispatch-intent-audit.mjs';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(),'cai-intent-')); }

test('valid intent/result lifecycle verifies and reconciles clean', () => {
  const dir = mk();
  const i = appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1', action:'dispatch.task' });
  assert.equal(i.ok, true);
  const r = appendResultRecord(dir, { intent_id:'i1', status:'COMPLETED' });
  assert.equal(r.ok, true);
  const v = verifyIntentAuditStore(dir);
  assert.equal(v.ok, true);
  const rec = reconcileIntentAuditStore(dir);
  assert.equal(rec.ok, true);
  assert.deepEqual(rec.unknown_needs_reconcile, []);
});

test('duplicate intent_id and request_id rejected', () => {
  const dir = mk();
  const a = appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  assert.equal(a.ok, true);
  const b = appendIntentRecord(dir, { intent_id:'i1', request_id:'r2', task_id:'T1' });
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'DUPLICATE_INTENT_ID');
  const c = appendIntentRecord(dir, { intent_id:'i2', request_id:'r1', task_id:'T1' });
  assert.equal(c.ok, false);
  assert.equal(c.reason, 'DUPLICATE_REQUEST_ID');
});

test('missing result => UNKNOWN_NEEDS_RECONCILE', () => {
  const dir = mk();
  const i = appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  assert.equal(i.ok, true);
  const rec = reconcileIntentAuditStore(dir);
  assert.equal(rec.ok, true);
  assert.equal(rec.unknown_needs_reconcile.length, 1);
  assert.equal(rec.unknown_needs_reconcile[0].status, 'UNKNOWN_NEEDS_RECONCILE');
  assert.equal(rec.unknown_needs_reconcile[0].reason, 'MISSING_RESULT');
});

test('ambiguous/unknown result stays UNKNOWN_NEEDS_RECONCILE, no auto DONE', () => {
  const dir = mk();
  appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  const r = appendResultRecord(dir, { intent_id:'i1', status:'UNKNOWN' });
  assert.equal(r.ok, true);
  const rec = reconcileIntentAuditStore(dir);
  assert.equal(rec.ok, true);
  assert.equal(rec.unknown_needs_reconcile.length, 1);
  assert.equal(rec.unknown_needs_reconcile[0].reason, 'AMBIGUOUS_OR_UNKNOWN_RESULT');
  // no auto-transition to DONE
  const raw = fs.readFileSync(path.join(dir,'dispatch-intent-audit.jsonl'),'utf8');
  assert.match(raw, /"status":"UNKNOWN"/);
  assert.doesNotMatch(raw, /"status":"DONE"/);
});

test('corrupt audit store fails closed', () => {
  const dir = mk();
  appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  const p = path.join(dir,'dispatch-intent-audit.jsonl');
  fs.appendFileSync(p, '{"bad":\n');
  const v = verifyIntentAuditStore(dir);
  assert.equal(v.ok, false);
  assert.equal(v.status, 'BLOCKED');
  const rec = reconcileIntentAuditStore(dir);
  assert.equal(rec.ok, false);
  const add = appendResultRecord(dir, { intent_id:'i1', status:'COMPLETED' });
  assert.equal(add.ok, false);
  assert.equal(add.reason, 'VERIFY_BEFORE_APPEND_FAILED');
});

test('checkpoint mismatch fails closed (verification failure)', () => {
  const dir = mk();
  appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  const cp = path.join(dir,'dispatch-intent-audit.checkpoint.json');
  const obj = JSON.parse(fs.readFileSync(cp,'utf8'));
  obj.record_count = 99;
  fs.writeFileSync(cp, JSON.stringify(obj,null,2));
  const v = verifyIntentAuditStore(dir);
  assert.equal(v.ok, false);
  const i2 = appendIntentRecord(dir, { intent_id:'i2', request_id:'r2', task_id:'T2' });
  assert.equal(i2.ok, false);
  assert.equal(i2.reason, 'VERIFY_BEFORE_APPEND_FAILED');
});

test('duplicate result for same intent rejected', () => {
  const dir = mk();
  appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  const r1 = appendResultRecord(dir, { intent_id:'i1', status:'COMPLETED' });
  assert.equal(r1.ok, true);
  const r2 = appendResultRecord(dir, { intent_id:'i1', status:'COMPLETED' });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'DUPLICATE_RESULT_FOR_INTENT');
});

test('result without intent fails closed', () => {
  const dir = mk();
  const r = appendResultRecord(dir, { intent_id:'missing', status:'COMPLETED' });
  assert.equal(r.ok, false);
  // either verify-before-append on empty store is OK but intent missing is caught
  assert.match(r.reason, /INTENT_NOT_FOUND|VERIFY_BEFORE_APPEND_FAILED/);
});

test('unknown-to-done forbidden flag is rejected', () => {
  const dir = mk();
  appendIntentRecord(dir, { intent_id:'i1', request_id:'r1', task_id:'T1' });
  const r = appendResultRecord(dir, { intent_id:'i1', status:'UNKNOWN', promoted_to_done:true });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'UNKNOWN_TO_DONE_FORBIDDEN');
});
