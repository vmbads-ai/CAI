import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist } from "../src/broker.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r33-")); }

async function main() {
  const allowlist = await loadAllowlist(new URL("../config/allowlist.json", import.meta.url));
  let passed = 0;
  const test = async (id, name, fn) => {
    try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; }
    catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode = 1; }
  };

  const bindings = { sessionId: "ses_1", workspaceId: "/ws/1", requesterId: "user_1", policyVersion: "v1" };

  // R33 - authenticated approval channel mock
  await test("R33-1", "valid proof approves (mock-only)", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    assert.ok(ch.ok);
    const d = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, proof: { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: ch.challenge.sig }, ...bindings });
    assert.equal(d.status, "EXECUTED_MOCK");
    assert.equal(d.authenticity, "MOCK_PROOF_ONLY");
  });

  await test("R33-2", "forged proof sig rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    const d = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, proof: { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: "bad" }, ...bindings });
    assert.equal(d.status, "PROOF_REJECTED");
    assert.equal(d.error, "INVALID_PROOF_SIG");
  });

  await test("R33-3", "wrong requester/session/workspace rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    // tamper request binding is impossible post-create, but challenge was bound to request; try deciding with different session
    const b2 = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r2 = b2.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings, sessionId: "ses_2" });
    const ch2 = b2.issueChallenge(r2.requestId);
    const d = await b2.decideWithProof({ requestId: r2.requestId, decision: "APPROVE", fingerprint: r2.fingerprint, proof: { challengeId: ch2.challenge.challengeId, nonce: ch2.challenge.nonce, sig: ch2.challenge.sig }, ...bindings, sessionId: "ses_1" });
    assert.equal(d.status, "BINDING_MISMATCH");
  });

  await test("R33-4", "expired challenge rejected", async () => {
    let t = 1000;
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret", now: () => t, ttlMs: 1000 });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    t = 200_000;
    const d = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, proof: { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: ch.challenge.sig }, ...bindings });
    assert.ok(["PROOF_REJECTED","EXPIRED"].includes(d.status));
  });

  await test("R33-5", "replayed nonce/proof rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    const proof = { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: ch.challenge.sig };
    const d1 = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, proof, ...bindings });
    assert.equal(d1.status, "EXECUTED_MOCK");
    // replay same proof on new request not possible same id; create another request and try reusing challenge - should fail
    const r2 = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const d2 = await b.decideWithProof({ requestId: r2.requestId, decision: "APPROVE", fingerprint: r2.fingerprint, proof, ...bindings });
    assert.equal(d2.status, "PROOF_REJECTED");
  });

  await test("R33-6", "modified fingerprint rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const ch = b.issueChallenge(r.requestId);
    const d = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: "0".repeat(64), proof: { challengeId: ch.challenge.challengeId, nonce: ch.challenge.nonce, sig: ch.challenge.sig }, ...bindings });
    assert.equal(d.status, "FINGERPRINT_MISMATCH");
  });

  await test("R33-7", "untrusted source without proof/secret rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), approvalSecret: "mock-secret" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    b.issueChallenge(r.requestId);
    const d = await b.decideWithProof({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, proof: null, ...bindings });
    assert.equal(d.status, "PROOF_REJECTED");
  });

  // R35 - mandatory bindings
  await test("R35-1", "requireBindings rejects missing bindings at create", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), requireBindings: true, currentPolicyVersion: "v1" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "s1" });
    assert.equal(r.status, "REJECTED");
    assert.match(r.error, /MISSING_BINDING/);
  });

  await test("R35-2", "requireBindings accepts complete bindings", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), requireBindings: true, currentPolicyVersion: "v1" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    assert.equal(r.status, "PENDING");
  });

  await test("R35-3", "stale policy version rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), requireBindings: true, currentPolicyVersion: "v2" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings, policyVersion: "v1" });
    assert.equal(r.status, "REJECTED");
    assert.equal(r.error, "STALE_POLICY_VERSION");
  });

  await test("R35-4", "binding change after create rejected on decide", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), requireBindings: true, currentPolicyVersion: "v1" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, ...bindings });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, ...bindings, workspaceId: "/ws/other" });
    assert.equal(d.status, "BINDING_MISMATCH");
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
