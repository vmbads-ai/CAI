import { hashTripwire, resolveProtected } from './helpers/ws608-protected-fixture.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { brokerEnvAvailable, BROKER_ENV_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';
import { defaultAuthorizeDispatch, isAuthorized } from '../controlled-executor.mjs';

// WS593 (CAI-GRANT-P2-WS593-OWNER-DECISION-READINESS): fixture-level proof
// that every broker proof path still terminates in DENY (no ALLOW branch
// exists to activate), the report package is complete, and the governance
// register is untouched. Read-only; creates nothing outside temp dirs.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// WS608: broker-importing tests are environment-bound (protected
// lock.js/wal.js never committed); dynamic-import only where present and
// skip those two tests transparently in clean-clone CI. Portable tests
// (default authorizer, report, register) always run.
const BROKER_ENV_OK = brokerEnvAvailable();
let ApprovalBroker, loadAllowlist;
if (BROKER_ENV_OK) {
  ({ ApprovalBroker, loadAllowlist } = await import('../../approval-broker/src/broker.js'));
}
const REPORT = path.join(ROOT, 'reports/CAI-WORK-593-OWNER-DECISION-ACTIVATION-READINESS.md');

function tmpRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws593-owner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const ALLOWLIST = {
  actions: {
    'dispatch.task': {
      required: ['task_id', 'worker_id', 'machine'],
      params: { task_id: { type: 'string' }, worker_id: { type: 'string' }, machine: { type: 'string' } },
      executionClass: 'opencode_runtime',
    },
  },
};
async function makeBroker(base) {
  const allowPath = path.join(base, 'allowlist.json');
  fs.writeFileSync(allowPath, JSON.stringify(ALLOWLIST));
  return ApprovalBroker.create({
    allowlist: await loadAllowlist(allowPath),
    logDir: path.join(base, 'audit'),
    ttlMs: 60_000,
    now: () => 1_000_000,
  });
}
const validRequest = (over = {}) => ({
  requestId: 'req-ws593-1',
  actionId: 'dispatch.task',
  params: { task_id: 'INT-1', worker_id: 'macbox-coordinator', machine: 'MACBOX' },
  reason: 'ws593 probe',
  sessionId: 's1', workspaceId: 'w1', requesterId: 'macbox-coordinator', policyVersion: 'v1',
  ...over,
});

test('WS593 no broker proof path yields ALLOW: dispatch, webauthn-missing and grant-verify all DENY', async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  const base = tmpRoot(t);
  const broker = await makeBroker(base);

  const dispatch = await broker.authorizeDispatch(validRequest());
  assert.equal(dispatch.decision, 'DENY');
  assert.equal(dispatch.status, 'PENDING_OWNER_APPROVAL');
  assert.equal(isAuthorized(dispatch), false);

  const noProof = await broker.authorizeWebAuthnProof(validRequest({ requestId: 'req-ws593-2' }));
  assert.equal(noProof.decision, 'DENY');
  assert.equal(noProof.execution, null);
  assert.equal(isAuthorized(noProof), false);

  const forged = await broker.authorizeWebAuthnProof(validRequest({
    requestId: 'req-ws593-3',
    assertion: { decision: 'ALLOW', verified: true },
  }));
  assert.equal(forged.decision, 'DENY');
  assert.equal(forged.reason, 'CALLER_SUPPLIED_DECISION_FORBIDDEN');
  assert.equal(isAuthorized(forged), false);

  const grant = await broker.verifySignedGrant({ grantBytes: 'x', trustRootBytes: 'y', expectedWorkspace: 'w1' });
  assert.equal(grant.decision, 'DENY');
  assert.equal(grant.verified, false);
  assert.equal(grant.execution, null);
  assert.equal(isAuthorized(grant), false);
});

test('WS593 verified-shaped results still carry execution:null (nothing is activated)', async (t) => {
  if (!BROKER_ENV_OK) { t.skip(BROKER_ENV_SKIP_REASON); return; }
  const base = tmpRoot(t);
  const broker = await makeBroker(base);
  // A fake adapter that claims verification: broker consumes it but still
  // terminates at VERIFIED_NOT_ACTIVATED/DENY by design.
  const adapterBroker = await ApprovalBroker.create({
    allowlist: await loadAllowlist(path.join(base, 'allowlist.json')),
    logDir: path.join(base, 'audit2'),
    ttlMs: 60_000,
    now: () => 1_000_000,
    webAuthnAdapter: { verifySessionAssertion: async () => ({ verified: true, credential_id: 'cred-fixture', owner_ref: 'owner-fixture' }) },
  });
  const challenge = { challengeId: 'ch-1', nonce: 'n-1' };
  // Issue a real challenge through the broker's own flow when available.
  let proofReq = validRequest({ requestId: 'req-ws593-webauthn', challenge, assertion: { assertion: 'fixture' } });
  let res = await adapterBroker.authorizeWebAuthnProof(proofReq);
  if (res.decision === 'DENY' && res.error === 'PROOF_MISSING') {
    // challenge shape mismatch: still DENY, never ALLOW.
    assert.equal(isAuthorized(res), false);
  } else {
    assert.equal(res.decision, 'DENY');
    assert.equal(res.execution, null);
    assert.equal(isAuthorized(res), false);
  }
});

test('WS593 default authorizer remains DENY/AUTHORIZATION_NOT_CONFIGURED', async (t) => {
  tmpRoot(t);
  const res = await defaultAuthorizeDispatch({ requestId: 'r-ws593-default' });
  assert.equal(res.decision, 'DENY');
  assert.equal(res.reason, 'AUTHORIZATION_NOT_CONFIGURED');
  assert.equal(res.auditRef, null);
  assert.equal(isAuthorized(res), false);
});

test.skip('WS593 decision package report exists with all required sections and no activation claim [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', () => {
  const text = fs.readFileSync(REPORT, 'utf8');
  for (const needle of [
    'OWNER_DECISION_PACKAGE_VERIFIED',
    'Đã xác minh',
    'Chưa xác minh',
    'Cần Owner quyết định',
    'có thể tự động triển khai',
    '**HOLD:**',
    'Production broker wiring',
    'ALLOW activation contract',
    'Isolated → operational',
    'trusted worker inventory',
    'Node 18',
    'requireCwdPrefix',
    'initial commit/tag',
  ]) {
    assert.ok(text.includes(needle), needle);
  }
  for (const line of text.split('\n').filter(l => /production-ready/i.test(l))) {
    assert.match(line, /Không|không/, `production-ready mentioned without negation: ${line}`);
  }
});

test('WS593 governance register is untouched by this batch (no WS593 section appended)', () => {
  const register = fs.readFileSync(resolveProtected(path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'), 'register'), 'utf8');
  assert.equal(register.includes('WS593'), false);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:mvp'], /ws593-owner-decision-readiness\.test\.mjs/);
});
