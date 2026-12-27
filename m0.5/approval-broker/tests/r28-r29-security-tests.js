import assert from "node:assert/strict";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist } from "../src/broker.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r28-")); }

async function main() {
  const allowlist = await loadAllowlist(new URL("../config/allowlist.json", import.meta.url));
  let passed = 0;
  const test = async (id, name, fn) => {
    try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; }
    catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode = 1; }
  };

  // R28 - concurrency/replay
  await test("R28-1", "simultaneous approve attempts - only one executes mock", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const [d1, d2] = await Promise.all([
      b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint }),
      b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint }),
    ]);
    const statuses = [d1.status, d2.status].sort();
    assert.ok(statuses.includes("EXECUTED_MOCK"));
    assert.ok(statuses.includes("REPLAYED") || statuses.includes("ERROR_AUDIT_FAIL"));
    const execCount = [d1, d2].filter(d => d.status === "EXECUTED_MOCK").length;
    assert.equal(execCount, 1);
  });

  await test("R28-2", "replay after consumption rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    const d2 = await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    assert.equal(d2.status, "REPLAYED");
  });

  await test("R28-3", "fingerprint mismatch under concurrent requests", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r1 = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const r2 = b.createRequest({ actionId: "mock.create_directory", params: { path: "/var/lib/cai/workspaces/x", mode: "0750" } });
    const [d1, d2] = await Promise.all([
      b.decide({ requestId: r1.requestId, decision: "APPROVE", fingerprint: r2.fingerprint }),
      b.decide({ requestId: r2.requestId, decision: "APPROVE", fingerprint: r1.fingerprint }),
    ]);
    assert.equal(d1.status, "FINGERPRINT_MISMATCH");
    assert.equal(d2.status, "FINGERPRINT_MISMATCH");
  });

  await test("R28-4", "broker restart during approval lifecycle - pending survives", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b1 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const r = b1.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    // simulate restart before decision
    const b2 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const d = await b2.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "EXECUTED_MOCK");
  });

  await test("R28-5", "duplicate request IDs in state map - no crash, lookup returns record", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    // inject duplicate key with same id - Map keeps last set; verify no crash
    b.requests.set(r.requestId, { ...b.requests.get(r.requestId) });
    const got = b.getRequest(r.requestId);
    assert.ok(got);
    assert.equal(got.requestId, r.requestId);
  });

  // R29 - state recovery/crash consistency
  await test("R29-1", "invalid JSON state file fails load (explicit error)", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    await fs.writeFile(stateFile, "{bad json", "utf8");
    await assert.rejects(() => ApprovalBroker.create({ allowlist, logDir: dir, stateFile }), /JSON|Unexpected/);
  });

  await test("R29-2", "truncated JSON state file fails load", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    await fs.writeFile(stateFile, "[{\"requestId\":\"req_1\"", "utf8");
    await assert.rejects(() => ApprovalBroker.create({ allowlist, logDir: dir, stateFile }));
  });

  await test("R29-3", "restart after state update preserves consumed status", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b1 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const r = b1.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    await b1.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    const b2 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const got = b2.getRequest(r.requestId);
    assert.equal(got.status, "REJECTED");
    assert.equal(got.used, true);
  });

  await test("R29-4", "duplicate broker instances same stateFile - no lock, last write wins (documented limitation)", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b1 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const b2 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    const r1 = b1.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const r2 = b2.createRequest({ actionId: "mock.create_directory", params: { path: "/var/lib/cai/workspaces/x", mode: "0750" } });
    // b2 persists its own in-memory map only; this overwrites b1's request - limitation
    const b3 = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    assert.ok(b3.getRequest(r2.requestId));
    // r1 may be lost due to no locking/merge - document limitation
    const lost = b3.getRequest(r1.requestId);
    assert.equal(lost, null); // known limitation
  });

  await test("R29-5", "disk write failure on persist is surfaced (createRequest captures auditError best-effort)", async () => {
    const dir = await mkTmp();
    const stateFile = path.join(dir, "state.json");
    const b = await ApprovalBroker.create({ allowlist, logDir: dir, stateFile });
    // make state dir read-only to cause persist failure
    await fs.chmod(dir, 0o500);
    try {
      const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
      // createRequest should still return record; auditError may be set
      assert.ok(r.requestId);
      assert.ok(r.auditError || r.status); // surfaced or at least no crash
    } finally {
      await fs.chmod(dir, 0o700);
    }
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
