import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ApprovalBroker, loadAllowlist, canonicalize, fingerprint } from "../src/broker.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r30-")); }

async function main() {
  const allowlist = await loadAllowlist(new URL("../config/allowlist.json", import.meta.url));
  let passed = 0;
  const test = async (id, name, fn) => {
    try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; }
    catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode = 1; }
  };

  await test("R30-1", "duplicate JSON keys - parser behavior documented (last wins in JSON.parse)", async () => {
    const raw = '{"a":"first","a":"second"}';
    const parsed = JSON.parse(raw);
    assert.equal(parsed.a, "second"); // JS behavior
    // Broker receives parsed object; cannot detect raw duplicate keys - limitation documented
    assert.equal(canonicalize(parsed), '{"a":"second"}');
  });

  await test("R30-2", "nested object/array edge cases canonicalize deterministically", async () => {
    const v = { z: [{ b: [2,1], a: { d: 4, c: 3 } }], a: null };
    const v2 = { a: null, z: [{ a: { c: 3, d: 4 }, b: [2,1] }] };
    assert.equal(canonicalize(v), canonicalize(v2));
  });

  await test("R30-3", "unsupported data types rejected", async () => {
    for (const bad of [undefined, () => {}, Symbol("x"), 1n, NaN, Infinity]) {
      assert.throws(() => canonicalize(bad), /UNSUPPORTED/);
    }
  });

  await test("R30-4", "unicode normalization edge case - NFC vs NFD produce different fingerprints (documented)", async () => {
    const nfc = "caf\u00e9"; // é
    const nfd = "cafe\u0301";
    assert.notEqual(nfc, nfd);
    assert.notEqual(fingerprint({ s: nfc }), fingerprint({ s: nfd }));
    // limitation: no unicode normalization; callers should normalize
  });

  await test("R30-5", "missing binding fields default to null and are fingerprinted", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } });
    assert.equal(r.sessionId, null);
    assert.equal(r.workspaceId, null);
    assert.ok(r.fingerprint);
  });

  await test("R30-6", "policy version mismatch rejected as binding mismatch", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, policyVersion: "v1" });
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, policyVersion: "v2" });
    assert.equal(d.status, "BINDING_MISMATCH");
  });

  await test("R30-7", "binding mutation after creation rejected (fingerprint/binding check)", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" }, sessionId: "ses_A" });
    // attempt decide with different session
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint, sessionId: "ses_B" });
    assert.equal(d.status, "BINDING_MISMATCH");
    assert.equal(d.execution, null);
  });

  await test("R30-8", "missing bindings are not trusted identity proof (documented)", async () => {
    const b = new ApprovalBroker({ allowlist, logDir: await mkTmp() });
    const r = b.createRequest({ actionId: "mock.restart_service", params: { service: "cai-demo.service" } }); // no bindings
    // decision without bindings still matches - but this is not identity proof
    const d = await b.decide({ requestId: r.requestId, decision: "APPROVE", fingerprint: r.fingerprint });
    assert.equal(d.status, "EXECUTED_MOCK");
    assert.equal(d.authenticity, "UNVERIFIED");
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
