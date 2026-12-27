import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  evaluateRedboxIntake, signRedboxRequest, verifyRedboxRequest,
  validateRedboxIntake, redactSecrets, REDBOX_REQUEST_TYPE
} from './adapter.mjs';

const SECRET = Buffer.from('0123456789abcdef0123456789abcdef'); // 32 bytes
const NOW = Date.parse('2026-12-01T12:00:00.000Z');

function baseReq(overrides = {}) {
  const base = {
    v: 1,
    type: REDBOX_REQUEST_TYPE,
    request_id: 'rbrx_test_001',
    ts: '2026-12-01T11:59:30.000Z',
    expires_at: '2026-12-01T12:10:00.000Z',
    source: { device: 'redbox', app: 'andcode', version: '1.2.31', instance: 'redmi-note-8-pro-01' },
    requester: { operator_id: 'op1', session_id: 'sess1' },
    task: {
      title: 'Test task',
      description: 'Do a safe test',
      task_class: 'LIGHT',
      acceptance_criteria: 'Returns ok',
      workspace_hint: '/tmp/opencode/ws',
    },
    sensitive: false,
  };
  const merged = { ...base, ...overrides };
  if (overrides.source) merged.source = { ...base.source, ...overrides.source };
  if (overrides.requester) merged.requester = { ...base.requester, ...overrides.requester };
  if (overrides.task) merged.task = { ...base.task, ...overrides.task };
  return signRedboxRequest(merged, SECRET);
}

test('valid non-sensitive request accepted for review', () => {
  const env = baseReq();
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'ACCEPTED_FOR_REVIEW');
  assert.equal(r.intake.guardrails.canonical_ledger_write, 'DENIED');
  assert.equal(r.intake.guardrails.auto_approve, 'DENIED');
  assert.equal(r.audit.status, 'ACCEPTED_FOR_REVIEW');
});

test('sensitive request requires approval', () => {
  const env = baseReq({ sensitive: true });
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, true);
  assert.equal(r.status, 'BLOCKED_APPROVAL_REQUIRED');
  assert.equal(r.intake.next_step, 'CREATE_APPROVAL_REQUEST_BEFORE_EXECUTION');
});

test('bad signature rejected', () => {
  const env = baseReq();
  env.signature = '0'.repeat(64);
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SIGNATURE_MISMATCH');
});

test('missing secret rejected fail-closed', () => {
  const env = baseReq();
  const r = evaluateRedboxIntake(env, null, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'MISSING_SECRET');
});

test('expired request rejected', () => {
  const env = baseReq({ expires_at: '2026-12-01T11:00:00.000Z' });
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.errors.includes('EXPIRED'), true);
});

test('source device must be redbox', () => {
  const env = baseReq({ source: { device: 'laptop' } });
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.errors.includes('SOURCE_DEVICE_NOT_REDBOX'), true);
});

test('unknown/disallowed task class rejected', () => {
  const env = baseReq({ task: { task_class: 'HEAVY' } });
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW, allowedTaskClasses: new Set(['LIGHT','VERY_LIGHT']) });
  assert.equal(r.ok, false);
  assert.equal(r.errors.includes('TASK_CLASS_NOT_ALLOWED'), true);
});

test('UNKNOWN task class rejected', () => {
  const env = baseReq({ task: { task_class: 'UNKNOWN' } });
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW, allowedTaskClasses: new Set(['LIGHT','VERY_LIGHT','UNKNOWN']) });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'TASK_CLASS_UNKNOWN');
});

test('missing required fields rejected', () => {
  const env = baseReq();
  delete env.task.title;
  // re-sign after tamper is not done; but validation happens after verify, so tamper should fail sig
  const r = evaluateRedboxIntake(env, SECRET, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SIGNATURE_MISMATCH');
});

test('missing required fields rejected when signed', () => {
  const bad = signRedboxRequest({
    v: 1, type: REDBOX_REQUEST_TYPE, request_id: 'r1', ts: '2026-12-01T11:59:30.000Z', expires_at: '2026-12-01T12:10:00.000Z',
    source: { device: 'redbox', app: 'andcode', version: '1.2.31', instance: 'i1' },
    requester: { operator_id: 'op1', session_id: 's1' },
    task: { description: 'no title', task_class: 'LIGHT', acceptance_criteria: 'x' },
    sensitive: false,
  }, SECRET);
  const r = evaluateRedboxIntake(bad, SECRET, { now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.errors.includes('BAD_TASK_TITLE'), true);
});

test('redacts secret-like fields', () => {
  const redacted = redactSecrets({ token: 'abc', nested: { authorization: 'Bearer xyz', ok: 'yes' } });
  assert.equal(redacted.token, '<REDACTED>');
  assert.equal(redacted.nested.authorization, '<REDACTED>');
  assert.equal(redacted.nested.ok, 'yes');
});

test('verifyRedboxRequest rejects bad envelope', () => {
  assert.equal(verifyRedboxRequest(null, SECRET).ok, false);
  assert.equal(verifyRedboxRequest({}, SECRET).ok, false);
});
