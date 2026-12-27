import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MockWAL } from "../src/wal.js";

async function mkTmp() { return fs.mkdtemp(path.join(os.tmpdir(), "cai-r34-")); }

async function main() {
  let passed = 0;
  const test = async (id, name, fn) => {
    try { await fn(); console.log(`PASS [${id}] ${name}`); passed++; }
    catch (e) { console.error(`FAIL [${id}] ${name}`); console.error(e); process.exitCode = 1; }
  };

  await test("R34-1", "append and load roundtrip", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1" });
    await wal.append({ type: "COMPLETE", requestId: "r1", status: "EXECUTED_MOCK" });
    const loaded = await wal.load();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.entries.length, 2);
  });

  // WS757: semantics intentionally changed by P-WAL-1 and proven by
  // WS756/WS757 harnesses — an incomplete FINAL line (crash mid-append,
  // no trailing newline) is a torn tail: load() reports it with metadata
  // and preserves all good entries; repair is via truncateTornTail()/
  // recover()/append-boundary (R34-6/R34-7). The old expectation
  // (whole WAL rejected) documented baseline gap D1. Complete-but-
  // corrupt records and interior corruption still fail closed (R34-3).
  await test("R34-2", "truncated/incomplete final line is a torn tail, not fatal (WS757 semantics)", async () => {
    const p = path.join(await mkTmp(), "wal.log");
    await fs.writeFile(p, '{"checksum":"abc","entry":{"type":"INTENT"', "utf8");
    const loaded = await new MockWAL(p).load();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.entries.length, 0);
    assert.equal(loaded.tornTail.line, 1);
    assert.equal(loaded.tornTail.offset, 0);
    assert.equal(loaded.tornTail.error, "WAL_INVALID_JSON");
  });

  await test("R34-3", "checksum mismatch fails closed", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1" });
    const p = wal.filePath;
    const raw = await fs.readFile(p, "utf8");
    await fs.writeFile(p, raw.replace("INTENT", "TAMPER"), "utf8");
    const loaded = await wal.load();
    assert.equal(loaded.ok, false);
    assert.equal(loaded.error, "WAL_CHECKSUM_MISMATCH");
  });

  await test("R34-4", "crash between intent and completion visible in log", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1", actionId: "mock.restart_service" });
    // no COMPLETE record - simulates crash
    const loaded = await wal.load();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.entries.length, 1);
    assert.equal(loaded.entries[0].type, "INTENT");
    // recovery rule: intent without completion => fail closed / needs reconciliation
  });

  await test("R34-5", "compaction keeps only selected records", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1" });
    await wal.append({ type: "COMPLETE", requestId: "r1" });
    await wal.append({ type: "INTENT", requestId: "r2" });
    const res = await wal.compact(e => e.requestId !== "r1");
    assert.equal(res.ok, true);
    assert.equal(res.entries.length, 1);
    const loaded = await wal.load();
    assert.equal(loaded.entries.length, 1);
    assert.equal(loaded.entries[0].requestId, "r2");
  });

  await test("R34-6", "torn tail metadata + durable repair + append after repair (WS757)", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1" });
    await wal.append({ type: "COMPLETE", requestId: "r1" });
    await fs.appendFile(wal.filePath, '{"checksum":"x","entry":{"type":"COM', "utf8");
    const torn = await new MockWAL(wal.filePath).load();
    assert.equal(torn.ok, true);
    assert.equal(torn.entries.length, 2);
    assert.equal(torn.tornTail.line, 3);
    assert.ok(torn.tornTail.offset > 0);
    const repaired = await new MockWAL(wal.filePath).recover();
    assert.equal(repaired.ok, true);
    assert.equal(repaired.repaired, true);
    const again = await new MockWAL(wal.filePath).recover();
    assert.equal(again.ok, true);
    assert.equal(again.repaired, false); // repeated recovery is idempotent
    await wal.append({ type: "INTENT", requestId: "r2" });
    const loaded = await new MockWAL(wal.filePath).load();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.tornTail, null);
    assert.equal(loaded.entries.length, 3);
  });

  await test("R34-7", "append auto-repairs torn tail; interior corruption still fails closed (WS757)", async () => {
    const wal = new MockWAL(path.join(await mkTmp(), "wal.log"));
    await wal.append({ type: "INTENT", requestId: "r1" });
    await wal.append({ type: "COMPLETE", requestId: "r1" });
    await fs.appendFile(wal.filePath, '{"checksum":"x","entry":{"type":"COM', "utf8");
    // Append must repair first — never splice onto the partial line.
    await wal.append({ type: "INTENT", requestId: "r2" });
    let loaded = await wal.load();
    assert.equal(loaded.ok, true);
    assert.equal(loaded.entries.length, 3);
    // Interior corruption (tampered complete record): append refuses,
    // recover() reports ok:false — corruption is never silently skipped.
    const raw = await fs.readFile(wal.filePath, "utf8");
    await fs.writeFile(wal.filePath, raw.replace("COMPLETE", "TAMPERED"), "utf8");
    await assert.rejects(() => wal.append({ type: "INTENT", requestId: "r3" }));
    const rec = await new MockWAL(wal.filePath).recover();
    assert.equal(rec.ok, false);
    assert.equal(rec.error, "WAL_CHECKSUM_MISMATCH");
    loaded = await wal.load();
    assert.equal(loaded.ok, false);
  });

  console.log(`\n${passed} tests passed`);
}

main().catch(e => { console.error(e); process.exit(1); });
