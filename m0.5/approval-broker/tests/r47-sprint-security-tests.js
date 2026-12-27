import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist, fingerprint, canonicalize } from "../src/broker.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r47-")); }
async function readAudit(logDir) {
  const files = await fs.readdir(logDir).catch(() => []);
  const all = [];
  for (const f of files.filter(x => x.endsWith('.jsonl'))) {
    const txt = await fs.readFile(path.join(logDir, f), 'utf8');
    for (const line of txt.trim().split(/\n+/).filter(Boolean)) all.push(JSON.parse(line));
  }
  return all;
}

async function main() {
  const allowlist = await loadAllowlist(new URL("../config/allowlist.json", import.meta.url));
  let passed = 0;
  const test = async (name, fn) => {
    try { await fn(); console.log(`PASS ${name}`); passed++; }
    catch (e) { console.error(`FAIL ${name}`); console.error(e); process.exitCode = 1; }
  };

  await test("R47.4-1 valid once approval executes mock only", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    assert.equal(r.status, "PENDING");
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "EXECUTED_MOCK");
    assert.equal(d.execution?.mock, true);
  });

  await test("R47.4-2 explicit rejection fails closed", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d = await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    assert.equal(d.status, "REJECTED");
    assert.equal(d.execution, null);
  });

  await test("R47.4-3 missing/invalid decision fails closed", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d = await b.decide({ requestId: r.requestId, decision: "MAYBE", fingerprint: r.fingerprint });
    assert.notEqual(d.status, "EXECUTED_MOCK");
    assert.ok(["INVALID_DECISION", "REJECTED", "ERROR_AUDIT_FAIL"].includes(d.status) || d.decision === "REJECT");
  });

  await test("R47.4-4 expired approval cannot execute", async () => {
    let t = 1000;
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), now: () => t, ttlMs: 10 });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    t = 2000;
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "EXPIRED");
    assert.equal(d.execution, null);
  });

  await test("R47.4-5 replay rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d1 = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    const d2 = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d1.status, "EXECUTED_MOCK");
    assert.equal(d2.status, "REPLAYED");
  });

  await test("R47.4-6 modified request/fingerprint cannot reuse approval", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: "f".repeat(64) });
    assert.equal(d.status, "FINGERPRINT_MISMATCH");
  });

  await test("R47.4-7 approval for another request/session binding fails closed", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), requireBindings: true, currentPolicyVersion: "v1" });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "s1", workspaceId: "w1", requesterId: "u1", policyVersion: "v1" });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, sessionId: "s2", workspaceId: "w1", requesterId: "u1", policyVersion: "v1" });
    assert.equal(d.status, "BINDING_MISMATCH");
  });

  await test("R47.5-1 duplicate request IDs are not issued by createRequest", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const ids = new Set();
    for (let i = 0; i < 50; i++) {
      const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
      assert(!ids.has(r.requestId));
      ids.add(r.requestId);
    }
  });

  await test("R47.5-2 concurrent decisions on same request do not double-execute", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const [d1, d2] = await Promise.all([
      b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint }),
      b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint }),
    ]);
    const statuses = [d1.status, d2.status].sort();
    assert(statuses.includes("EXECUTED_MOCK"));
    assert(statuses.includes("REPLAYED") || statuses.includes("EXECUTED_MOCK_AUDIT_FAIL") || statuses.filter(s=>s==="EXECUTED_MOCK").length===1);
    // At least ensure no more than one mock execution is reported as executed by checking audit/execution count
    const execCount = [d1,d2].filter(d => d.status === "EXECUTED_MOCK" || d.status === "EXECUTED_MOCK_AUDIT_FAIL").length;
    assert(execCount <= 1, `double execution detected: ${statuses}`);
  });

  await test("R47.5-3 corrupted state file fails closed on load", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    await fs.writeFile(stateFile, "{broken", "utf8");
    await assert.rejects(() => ApprovalBroker.create({ allowlist, logDir: dir, stateFile }));
  });

  await test("R47.5-4 oversized/unexpected params rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service", extra: "x".repeat(10000) } });
    assert.equal(r.status, "REJECTED");
  });

  await test("R47.5-5 malformed param types rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: { bad: true } } });
    assert.equal(r.status, "REJECTED");
  });

  await test("R47.5-6 canonicalization is stable for key order", async () => {
    const a = { actionId: "mock.restart_service", params: { service: "cai-demo.service" }, reason: "x" };
    const b = { reason: "x", params: { service: "cai-demo.service" }, actionId: "mock.restart_service" };
    assert.equal(fingerprint(a), fingerprint(b));
  });

  await test("R47.5-7 no synthetic secret in audit", async () => {
    const logDir = await mkTmp();
    const b = new ApprovalBroker({ allowlist, logDir });
    const fakeSecret = "sk-SYNTHETIC_R47_TEST_1234567890";
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, reason: `bearer ${fakeSecret}` });
    await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    const audit = JSON.stringify(await readAudit(logDir));
    assert(!audit.includes(fakeSecret));
  });

  await test("R47.5-8 invalid timestamp/expired request rejected", async () => {
    let t = Date.now();
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), now: () => t, ttlMs: 50 });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    t += 1000;
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.notEqual(d.status, "EXECUTED_MOCK");
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
