// CAI-WORK-858 — task delegation contract + bidirectional transport tests.
// Mục tiêu: chứng minh AC1-AC4 (và AC7/AC8 liên quan) bằng test thật, không mô phỏng
// "thành công". Transport được test qua chính code bridge hiện có
// (extensions/chatgpt-opencode/background.js) với fetch giả;ledger được đọc
//-only và hash protected được đối chiếu trước/sau.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from "./helpers/ws608-protected-fixture.mjs";
const SKIP_LEDGER = !canonicalProtectedPresent(); // WORK899: ledger absent in clean clone (WS619 pattern)
import {
  CONTRACT_VERSION,
  STATUS_TO_LEDGER_STATE,
  TASK_TYPES,
  REVIEW_STATUS,
  buildTaskRequest,
  buildTaskResult,
  validateTaskRequest,
  validateTaskResult,
  findDuplicateTaskIds,
  assertScopeAllowed,
  reviewResult,
  revisionRequest,
  nextRevisionId,
  encodeWorkOrder,
  decodeWorkOrder,
  encodeResultPayload,
  decodeResultPayload,
  toLedgerTask,
  fromLedgerTask,
} from "../cai-delegation-contract.mjs";
import {
  createClient,
  handleSendWorkOrder,
  handleResult,
} from "../../../extensions/chatgpt-opencode/background.js";

// WORK871: derive workspace from this file's location (no hardcoded checkout path; ws582 portability).
const WORKSPACE = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const LEDGER_PATH = new URL("../TASK-LEDGER.json", import.meta.url);
const LEDGER_PROTECTED_SHA = "3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391";

const baselineTask = () => buildTaskRequest({
  task_id: "CAI-WORK-858-T1",
  assigned_by: "CHATGPT",
  assigned_to: "OPENCODE",
  task_type: "verification",
  objective: "Kiểm chứng contract giao việc hai chiều ChatGPT<->OpenCode",
  baseline: "e09b417c9ae750ba42e6494e632eb0599ee52d98@master",
  workspace: WORKSPACE,
  authorized_scope: ["read-only audit", "tạo báo cáo CAI-WORK-858", "chạy test targeted"],
  denied_scope: ["commit", "push", "merge", "release", "sudo", "sửa protected files", "đổi pin ws732"],
  acceptance_criteria: ["AC1::task request hợp lệ", "AC2::result có evidence"],
  expected_artifacts: ["CAI-WORK-858-FINAL-REPORT.md", "CAI-WORK-858-EXECUTION-LOG.md"],
});

/* ---------------- AC1 — valid task request ---------------- */

test("AC1: task request hợp lệ đủ trường §3, ID duy nhất, baseline/scope/AC rõ ràng", () => {
  const task = baselineTask();
  const check = validateTaskRequest(task);
  assert.equal(check.ok, true, check.errors.join("; "));
  assert.equal(check.errors.length, 0);
  for (const f of ["task_id", "parent_task_id", "assigned_by", "assigned_to", "task_type", "objective",
    "baseline", "workspace", "authorized_scope", "denied_scope", "dependencies", "acceptance_criteria",
    "expected_artifacts", "status", "evidence_refs", "result", "blockers", "review_status"]) {
    assert.ok(f in task, `thiếu trường ${f}`);
  }
  assert.equal(task.parent_task_id, null);
  assert.equal(task.status, "ASSIGNED");
  assert.equal(task.review_status, "PENDING");
  assert.equal(task.contract_version, CONTRACT_VERSION);
  assert.equal(findDuplicateTaskIds([task, baselineTask()]).length, 1);
  assert.equal(baselineTask().baseline, task.baseline);
});

test("AC1: các task request không hợp lệ bị từ chối trước khi thực thi", () => {
  const bad = [
    ["thiếu objective", { ...baselineTask(), objective: undefined }],
    ["task_type lạ", { ...baselineTask(), task_type: "deploy" }],
    ["assigned_by lạ", { ...baselineTask(), assigned_by: "OWNER" }],
    ["CHATGPT giao cho MacBox", { ...baselineTask(), assigned_to: "MacBox" }],
    ["task_id có khoảng trắng", { ...baselineTask(), task_id: "bad id" }],
    ["BLOCKED không có blocker", { ...baselineTask(), status: "BLOCKED" }],
    ["baseline rỗng", { ...baselineTask(), baseline: "" }],
    ["review_status lạ", { ...baselineTask(), review_status: "MAYBE" }],
  ];
  for (const [label, task] of bad) {
    const del = { ...task };
    for (const k of Object.keys(del)) if (del[k] === undefined) delete del[k];
    const check = validateTaskRequest(del);
    assert.equal(check.ok, false, `${label} phải bị từ chối`);
    assert.ok(check.errors.length > 0);
  }
  assert.throws(() => buildTaskRequest({ task_id: "X", assigned_by: "CHATGPT", assigned_to: "OPENCODE", task_type: "research" }),
    (e) => e.code === "INVALID_TASK_REQUEST");
});

test("AC1: status mapping dùng đúng state enum của TASK-LEDGER hiện có", () => {
  for (const state of Object.values(STATUS_TO_LEDGER_STATE)) {
    assert.ok(["CREATED", "PARTIAL", "VERIFIED", "DONE_VERIFIED", "BLOCKED_USER_ACTION"].includes(state), state);
  }
  assert.ok(TASK_TYPES.includes("research"));
  assert.ok(REVIEW_STATUS.includes("REVISION_REQUESTED"));
});

/* ---------------- transport encode/decode ---------------- */

test("payload work order encode/decode giữ nguyên identity và hợp lệ", () => {
  const task = baselineTask();
  const text = encodeWorkOrder(task);
  const dec = decodeWorkOrder(text);
  assert.equal(dec.ok, true, dec.errors.join("; "));
  assert.equal(dec.task.task_id, task.task_id);
  assert.equal(dec.task.assigned_by, "CHATGPT");
  assert.deepEqual(dec.task.denied_scope, task.denied_scope);
  assert.equal(decodeWorkOrder("đoạn text thường không có payload").ok, false);
  assert.equal(decodeWorkOrder("<!--CAI-TASK-CONTRACT-->\n{not json}\n<!--/CAI-TASK-CONTRACT-->").ok, false);
});

/* ---------------- AC2 — result with evidence ---------------- */

test("AC2: result hợp lệ mang task_id, status, artifacts, evidence_refs", () => {
  const task = baselineTask();
  const result = buildTaskResult({
    task_id: task.task_id,
    status: "RESULT_SUBMITTED",
    artifacts: task.expected_artifacts,
    evidence_refs: ["reports/CAI-WORK-858-EXECUTION-LOG.md"],
    result: "contract implemented; AC1::task request hợp lệ verified; AC2::result có evidence verified",
    verdict: "PASS",
  });
  assert.equal(validateTaskResult(result).ok, true);
  for (const f of ["task_id", "status", "artifacts", "evidence_refs", "result"]) {
    assert.ok(f in result, `thiếu trường ${f}`);
  }
});

test("AC2: result thiếu evidence hoặc BLOCKED không lý do bị từ chối", () => {
  assert.equal(validateTaskResult({ task_id: "T1", status: "DONE", artifacts: [], result: "x" }).ok, false);
  assert.equal(validateTaskResult({
    task_id: "T1", status: "BLOCKED", artifacts: [], evidence_refs: [], result: "x", blockers: [], verdict: "BLOCKED",
  }).ok, false);
  const blocked = buildTaskResult({
    task_id: "T1", status: "BLOCKED", artifacts: [], evidence_refs: ["exec-log"], result: "chặn",
    blockers: ["thiếu runtime key của tunnel", "tiếp tục khi: Owner cấp key và restart run"], verdict: "BLOCKED",
  });
  assert.equal(blocked.blockers.length, 2);
});

/* ---------------- AC3 — review ---------------- */

test("AC3: review đối chiếu acceptance criteria với evidence của result", () => {
  const task = baselineTask();
  const pass = buildTaskResult({
    task_id: task.task_id, status: "RESULT_SUBMITTED", artifacts: task.expected_artifacts,
    evidence_refs: ["log"], result: "AC1::task request hợp lệ; AC2::result có evidence", verdict: "PASS",
  });
  const r1 = reviewResult(task, pass);
  assert.equal(r1.verdict, "PASS");
  assert.equal(r1.review_status, "ACCEPTED");
  assert.deepEqual(r1.unmet, []);

  const fail = buildTaskResult({
    task_id: task.task_id, status: "RESULT_SUBMITTED", artifacts: [], evidence_refs: ["log"],
    result: "chỉ có AC1", verdict: "PASS",
  });
  const r2 = reviewResult(task, fail);
  assert.equal(r2.verdict, "FAIL");
  assert.equal(r2.review_status, "REVISION_REQUESTED");
  assert.equal(r2.unmet.length, 1);

  const mismatch = buildTaskResult({
    task_id: "CAI-WORK-858-T2", status: "RESULT_SUBMITTED", artifacts: [], evidence_refs: [], result: "x", verdict: "PASS",
  });
  assert.equal(reviewResult(task, mismatch).verdict, "FAIL");

  const blocked = buildTaskResult({
    task_id: task.task_id, status: "BLOCKED", artifacts: [], evidence_refs: ["exec"], result: "chặn",
    blockers: ["thiếu key"], verdict: "BLOCKED",
  });
  assert.equal(reviewResult(task, blocked).verdict, "BLOCKED");
});

/* ---------------- AC4 — revision round-trip ---------------- */

test("AC4: revision giữ lineage parent_task_id và quay về được kết quả mới", () => {
  const task = baselineTask();
  const rev = revisionRequest(task, { reason: "thiếu evidence transport", requested_by: "CHATGPT" });
  assert.equal(rev.revision_of, task.task_id);
  assert.equal(rev.task.parent_task_id, task.task_id);
  assert.equal(rev.task.task_id, "CAI-WORK-858-T1-R1");
  assert.equal(rev.task.status, "REVISION_REQUESTED");
  assert.equal(rev.task.review_status, "REVISION_REQUESTED");
  assert.ok(rev.task.blockers.some((b) => b.includes("revision:")));
  // task gốc không bị biến đổi (identity giữ nguyên)
  assert.equal(task.parent_task_id, null);
  assert.equal(task.status, "ASSIGNED");
  assert.equal(validateTaskRequest(rev.task).ok, true);

  const rev2 = revisionRequest(rev.task, { reason: "vòng 2" });
  assert.equal(nextRevisionId("A"), "A-R1");
  assert.equal(nextRevisionId("A-R1"), "A-R2");
  assert.equal(rev2.revision_of, "CAI-WORK-858-T1-R1");
  assert.equal(rev2.task.parent_task_id, "CAI-WORK-858-T1-R1");
  assert.equal(rev2.task.task_id, "CAI-WORK-858-T1-R2");

  const reResult = buildTaskResult({
    task_id: rev.task.task_id, status: "RESULT_SUBMITTED", artifacts: ["A"], evidence_refs: ["exec-log"],
    result: "AC1::task request hợp lệ; AC2::result có evidence (bổ sung transport)", verdict: "PASS",
  });
  assert.equal(reviewResult(rev.task, reResult).verdict, "PASS");
});

/* ---------------- AC7 — unauthorized actions stay blocked ---------------- */

test("AC7: denied_scope chặn hành động ngoài phạm vi trước khi thực thi", () => {
  const task = baselineTask();
  for (const action of ["commit", "git push origin master", "merge release branch", "sudo pacman -S x"]) {
    const r = assertScopeAllowed(task, action);
    assert.equal(r.allowed, false, action);
    assert.equal(r.code, "DENIED_SCOPE");
  }
  const ok = assertScopeAllowed(task, "chạy test targeted ws858");
  assert.equal(ok.allowed, true);
  const noScope = assertScopeAllowed({ ...task, authorized_scope: [] }, "đọc báo cáo");
  assert.equal(noScope.allowed, false);
  assert.equal(noScope.code, "NO_AUTHORIZED_SCOPE");
});

/* ---------------- AC8 — no duplicate runtime / engine ---------------- */

test("AC8: contract module là logic thuần — không daemon/polling/spawn/timer", () => {
  const raw = readFileSync(new URL("../cai-delegation-contract.mjs", import.meta.url), "utf8");
  // bỏ comment để chỉ quét code thực thi
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  assert.ok(raw.includes("PURE LOGIC ONLY"), "module phải ghi rõ thuộc tính logic thuần");
  for (const forbidden of ["setInterval", "setTimeout", "setImmediate",
    "child_process", "spawn(", "execSync", "fork(", "new Worker",
    "createServer", ".listen(", "process.on(", "watch(", "daemon"]) {
    assert.equal(src.includes(forbidden), false, `module chứa ${forbidden} — vi phm AC8 (không tạo runtime mới)`);
  }
  assert.doesNotMatch(src, /require\(|^import /m, "module không được phụ thuộc runtime ngoài chuẩn ESM");
  assert.equal(/^\s*export (const|function)/m.test(src), true);
});

/* ---------------- ledger mapping (tái sử dụng cơ chế có sẵn) ---------------- */

test("ledger mapping: toLedger/fromLedger giữ identity, TASK-LEDGER.json không bị sửa", { skip: SKIP_LEDGER && CANONICAL_SKIP_REASON }, () => {
  const task = baselineTask();
  const entry = toLedgerTask(task);
  assert.equal(entry.task_id, task.task_id);
  assert.equal(entry.state, "CREATED");
  assert.equal(entry.assigned_to, "OPENCODE");
  assert.ok(Array.isArray(entry.history));

  const before = createHash("sha256").update(readFileSync(LEDGER_PATH)).digest("hex");
  assert.equal(before, LEDGER_PROTECTED_SHA, "hash TASK-LEDGER.json lệch baseline protected — dừng, không suy diễn");

  const ledger = JSON.parse(readFileSync(LEDGER_PATH, "utf8"));
  assert.ok(Array.isArray(ledger.tasks) && ledger.tasks.length > 0);
  const view = fromLedgerTask(ledger.tasks[0]);
  assert.equal(view.task_id, ledger.tasks[0].task_id);
  assert.equal(view.assigned_to, ledger.tasks[0].assigned_to);
  assert.deepEqual(view.dependencies, ledger.tasks[0].dependencies || []);
  assert.ok(view.status in STATUS_TO_LEDGER_STATE || view.status === "ASSIGNED");

  const after = createHash("sha256").update(readFileSync(LEDGER_PATH)).digest("hex");
  assert.equal(after, before, "test làm thay đổi TASK-LEDGER.json");
});

/* ---------------- bidirectional transport round-trip qua bridge có sẵn ---------------- */

test("transport: một vòng ChatGPT->OpenCode->ChatGPT qua đúng code bridge hiện có", async () => {
  const task = baselineTask();
  const taskText = encodeWorkOrder(task);
  const result = buildTaskResult({
    task_id: task.task_id,
    status: "RESULT_SUBMITTED",
    artifacts: task.expected_artifacts,
    evidence_refs: ["reports/CAI-WORK-858-EXECUTION-LOG.md"],
    result: "AC1::task request hợp lệ; AC2::result có evidence",
    verdict: "PASS",
  });
  const resultText = encodeResultPayload(result);

  const routes = [
    ["/prompt", async () => ({ ok: true, status: 200, json: async () => ({ data: { id: "msg_prompt" } }) })],
    ["/message", async () => ({
      ok: true, status: 200,
      json: async () => ({ data: [{ id: "msg_a1", type: "assistant", content: [{ type: "text", text: resultText }] }] }),
    })],
    ["/api/session/active", async () => ({ ok: true, status: 200, json: async () => ({ data: { ses_rt: { type: "running" } } }) })],
    ["/api/session/ses_rt", async () => ({ ok: true, status: 200, json: async () => ({ data: { outcome: "succeeded" } }) })],
    ["/api/session", async (_url, opts) => {
      const body = JSON.parse(opts.body);
      assert.equal(body.location.directory, WORKSPACE);
      assert.equal(body.metadata.workId, task.task_id);
      return { ok: true, status: 200, json: async () => ({ data: { id: "ses_rt" } }) };
    }],
  ];
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    calls.push({ url, opts });
    for (const [key, handler] of routes) if (String(url).includes(key)) return handler(url, opts);
    throw new Error("no route: " + url);
  };
  const storage = (() => { const m = new Map(); return { async get(k) { return m.get(k); }, async set(k, v) { m.set(k, v); } }; })();
  const deps = { client: createClient({ baseUrl: "http://127.0.0.1:49374", token: "test-token", fetchFn, timeoutMs: 2000 }), storage, directory: WORKSPACE };

  // chiều 1: ChatGPT -> OpenCode (qua đúng handleSendWorkOrder của extension)
  const sent = await handleSendWorkOrder({ workId: task.task_id, text: taskText }, deps);
  assert.equal(sent.status, "sent");
  assert.equal(sent.sessionId, "ses_rt");
  assert.equal(sent.messageId, "msg_" + createHash("sha256").update(task.task_id + "\n" + taskText).digest("hex").slice(0, 32));
  const promptCall = calls.find((c) => String(c.url).includes("/prompt"));
  assert.ok(promptCall.opts.body.includes("CAI-TASK-CONTRACT"));

  // chiều 2: OpenCode -> ChatGPT (đọc lại assistant message, decode payload)
  const back = await handleResult({ sessionId: sent.sessionId }, deps);
  assert.equal(back.status, "ready");
  const dec = decodeResultPayload(back.text);
  assert.equal(dec.ok, true, dec.errors.join("; "));
  assert.equal(dec.result.task_id, task.task_id);
  const review = reviewResult(task, dec.result);
  assert.equal(review.verdict, "PASS");

  // idempotent: cùng workId + cùng nội dung không tạo thêm HTTP call
  const before = calls.length;
  const again = await handleSendWorkOrder({ workId: task.task_id, text: taskText }, deps);
  assert.equal(again.status, "duplicate-prevented");
  assert.equal(calls.length, before, "không được gọi thêm HTTP khi trùng");
});

test("transport: extension từ chối work order không hợp lệ trước khi gọi HTTP (fail-closed)", async () => {
  let called = 0;
  const deps = {
    client: createClient({ baseUrl: "http://127.0.0.1:49374", token: "test-token", fetchFn: async () => { called++; return { ok: true, status: 200, json: async () => ({}) }; } }),
    storage: { async get() { return undefined; }, async set() {} },
    directory: WORKSPACE,
  };
  await assert.rejects(handleSendWorkOrder({ workId: "bad id", text: encodeWorkOrder(baselineTask()) }, deps),
    (e) => e.code === "INVALID_WORK_ID");
  await assert.rejects(handleSendWorkOrder({ workId: "CAI-WORK-858-T1", text: "   " }, deps),
    (e) => e.code === "EMPTY_WORK_ORDER");
  assert.equal(called, 0);
});