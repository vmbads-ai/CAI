import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist, canonicalize, fingerprint } from "../src/broker.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-broker-sec-")); }
async function mkRODir() {
  const d = await mkTmp();
  await fs.chmod(d, 0o500); // read/execute, no write
  return d;
}
async function cleanup(dir) { try { await fs.chmod(dir, 0o700); } catch {} }

async function main() {
  const allowlist = await loadAllowlist(new URL("../config/allowlist.json", import.meta.url));
  let passed = 0;
  const test = async (id, name, fn) => {
    try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; }
    catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode = 1; }
  };

  // AUTH-FAIL-1
  await test("AF1", "audit failure on APPROVE fails closed (no execution)", async () => {
    const logDir = await mkRODir();
    const b = new ApprovalBroker({ allowlist, logDir });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "ERROR_AUDIT_FAIL");
    assert.equal(d.execution, null);
    assert.equal(d.error, "AUDIT_WRITE_FAILED");
    const again = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(again.status, "REPLAYED"); // consumed, no duplicate execution
    await cleanup(logDir);
  });

  await test("AF2", "audit failure on REJECT returns auditError but request consumed", async () => {
    const logDir = await mkRODir();
    const b = new ApprovalBroker({ allowlist, logDir });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d = await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    assert.equal(d.status, "REJECTED");
    assert.ok(d.auditError);
    await cleanup(logDir);
  });

  // AUTH-CANON-1
  await test("AC1", "canonicalize is deterministic for key ordering", async () => {
    const a = canonicalize({ b: 1, a: 2 });
    const b = canonicalize({ a: 2, b: 1 });
    assert.equal(a, b);
  });

  await test("AC2", "canonicalize handles nested objects/arrays", async () => {
    const a = canonicalize({ z: [3, { b: 1, a: 2 }], a: null });
    const b = canonicalize({ a: null, z: [3, { a: 2, b: 1 }] });
    assert.equal(a, b);
  });

  await test("AC3", "canonicalize rejects unsupported types", async () => {
    assert.throws(() => canonicalize({ a: undefined }), /UNSUPPORTED_TYPE/);
    assert.throws(() => canonicalize({ a: 1n }), /UNSUPPORTED_TYPE/);
  });

  await test("AC4", "nested mutation changes fingerprint (conceptual via binding/params)", async () => {
    // params are flat by schema; test fingerprint function directly
    const fp1 = fingerprint({ actionId: "x", params: { a: "1" }, reason: "", sessionId: null, workspaceId: null, requesterId: null, policyVersion: null });
    const fp2 = fingerprint({ actionId: "x", params: { a: "2" }, reason: "", sessionId: null, workspaceId: null, requesterId: null, policyVersion: null });
    assert.notEqual(fp1, fp2);
  });

  // AUTH-BIND-1
  await test("AB1", "binding included in fingerprint; same request different session has different fingerprint", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r1 = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "ses_A" });
    const b2 = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r2 = b2.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "ses_B" });
    assert.notEqual(r1.fingerprint, r2.fingerprint);
  });

  await test("AB2", "binding mismatch rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "ses_A" });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, sessionId: "ses_B" });
    assert.equal(d.status, "BINDING_MISMATCH");
    assert.equal(d.execution, null);
  });

  await test("AB3", "cross-session replay blocked by fingerprint binding", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "ses_A", workspaceId: "/ws/a", requesterId: "u1", policyVersion: "v1" });
    // attacker tries to decide with different session binding but original fingerprint - binding mismatch
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, sessionId: "ses_B" });
    assert.equal(d.status, "BINDING_MISMATCH");
  });

  // AUTH-STATE-1
  await test("AS1", "durable state survives reload and prevents replay", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b1 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const r = b1.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d1 = await b1.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d1.status, "EXECUTED_MOCK");

    const b2 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const d2 = await b2.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d2.status, "REPLAYED");
  });

  await test("AS2", "durable state preserves pending request across reload", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b1 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const r = b1.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const b2 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const got = b2.getRequest(r.requestId);
    assert.ok(got);
    assert.equal(got.status, "PENDING");
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
