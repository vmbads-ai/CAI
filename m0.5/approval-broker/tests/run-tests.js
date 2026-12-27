import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist } from "../src/broker.js";

async function mkTmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), "cai-broker-"));
}

async function readAudit(logDir) {
  const files = await fs.readdir(logDir);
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

  await test("1. action not in allowlist rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.delete_everything", params: {} });
    assert.equal(r.status, "REJECTED");
    assert.equal(r.error, "ACTION_NOT_ALLOWED");
  });

  await test("2. bad params rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.create_directory", params: { path: "/tmp/bad", mode: "777" } });
    assert.equal(r.status, "REJECTED");
    assert.match(r.error, /BAD_PATTERN:|BAD_/);
  });

  await test("3. reject does not execute", async () => {
    const logDir = await mkTmp();
    const b = new ApprovalBroker({ allowlist, logDir });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, reason: "test" });
    const d = await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    assert.equal(d.status, "REJECTED");
    assert.equal(d.execution, null);
  });

  await test("4. expired approval rejected", async () => {
    let t = 1000;
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp(), now: () => t, ttlMs: 100 });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    t = 1200;
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "EXPIRED");
  });

  await test("5. approval single-use", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const d1 = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d1.status, "EXECUTED_MOCK");
    const d2 = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d2.status, "REPLAYED");
  });

  await test("6. changed parameter/fingerprint rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    const badFp = "0".repeat(64);
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: badFp });
    assert.equal(d.status, "FINGERPRINT_MISMATCH");
  });

  await test("7. no secret in audit log", async () => {
    const logDir = await mkTmp();
    const b = new ApprovalBroker({ allowlist, logDir });
    const fakeSecret = "sk-TESTTESTTESTTESTTEST1234"; // synthetic test pattern, not real secret
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, reason: `use ${fakeSecret}` });
    await b.decide({ requestId: r.requestId, decision: "REJECT", fingerprint: r.fingerprint });
    const audit = await readAudit(logDir);
    const text = JSON.stringify(audit);
    assert(!text.includes(fakeSecret), "synthetic secret pattern leaked into audit");
    // audit should not contain raw secret; redaction function itself must redact
    const { redact } = await import("../src/audit.js");
    assert.equal(redact(`use ${fakeSecret}`), "use <REDACTED>");
  });

  await test("8. missing param rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: {} });
    assert.equal(r.status, "REJECTED");
    assert.match(r.error, /MISSING_PARAM:service/);
  });

  await test("9. unknown param rejected", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service", extra: "x" } });
    assert.equal(r.status, "REJECTED");
    assert.match(r.error, /UNKNOWN_PARAM:extra/);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
