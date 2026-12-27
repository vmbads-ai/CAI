import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createClient,
  deterministicMessageId,
  handleResult,
  handleSendWorkOrder,
  handleStatus,
  redeemPairingCode,
} from "./background.js";

function fakeStorage() {
  const map = new Map();
  return {
    map,
    async get(k) { return map.has(k) ? structuredClone(map.get(k)) : undefined; },
    async set(k, v) { map.set(k, structuredClone(v)); },
  };
}

function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, opts });
    for (const [key, handler] of routes) {
      if (String(url).includes(key)) return handler(url, opts);
    }
    throw new Error("no route: " + url);
  };
  fn.calls = calls;
  return fn;
}
const okJson = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

function depsWith(fetchFn, extra = {}) {
  return {
    client: createClient({ baseUrl: "http://127.0.0.1:49374", token: "test-token", fetchFn, timeoutMs: 1000 }),
    storage: fakeStorage(),
    directory: "/home/user/linux-setup",
    ...extra,
  };
}

test("send: creates session then prompts with deterministic id, auth header, workId metadata", async () => {
  const fetchFn = fakeFetch([
    ["/prompt", async () => okJson({ data: { id: "msg_x" } })],
    ["/api/session", async (url, opts) => {
      assert.equal(opts.method, "POST");
      const body = JSON.parse(opts.body);
      assert.equal(body.location.directory, "/home/user/linux-setup");
      assert.equal(body.metadata.workId, "CAI-WORK-836");
      return okJson({ data: { id: "ses_test123" } });
    }],
  ]);
  const deps = depsWith(fetchFn);
  const out = await handleSendWorkOrder({ workId: "CAI-WORK-836", text: "Do ping test" }, deps);
  assert.equal(out.status, "sent");
  assert.equal(out.sessionId, "ses_test123");
  assert.equal(out.messageId, await deterministicMessageId("CAI-WORK-836", "Do ping test"));
  assert.match(out.messageId, /^msg_/);
  assert.equal(fetchFn.calls.length, 2);
  const promptCall = fetchFn.calls[1];
  assert.equal(promptCall.opts.headers.authorization, "Basic " + Buffer.from("opencode:test-token").toString("base64"));
  const pbody = JSON.parse(promptCall.opts.body);
  assert.equal(pbody.id, out.messageId);
  assert.match(pbody.text, /Work Order CAI-WORK-836/);
  assert.match(pbody.text, /Do ping test/);
});

test("dedupe: same workId+text prevented; same workId different text conflicts", async () => {
  const fetchFn = fakeFetch([
    ["/prompt", async () => okJson({ data: {} })],
    ["/api/session", async () => okJson({ data: { id: "ses_abc" } })],
  ]);
  const deps = depsWith(fetchFn);
  await handleSendWorkOrder({ workId: "W-1", text: "hello" }, deps);
  const again = await handleSendWorkOrder({ workId: "W-1", text: "hello" }, deps);
  assert.equal(again.status, "duplicate-prevented");
  assert.equal(fetchFn.calls.length, 2, "no extra HTTP on duplicate");
  await assert.rejects(
    handleSendWorkOrder({ workId: "W-1", text: "different" }, deps),
    (e) => e.code === "WORK_ID_CONFLICT",
  );
  assert.equal(fetchFn.calls.length, 2);
});

test("status/result: active map + assistant text parts joined; pending when no assistant msg", async () => {
  const fetchFn = fakeFetch([
    ["/api/info", async () => okJson({ version: "2.4.6", pid: 3903 })],
    ["/api/session/active", async () => okJson({ data: { ses_abc: { type: "running" } } })],
    ["/api/session/ses_abc/message", async () => okJson({
      data: [{ id: "msg_1", type: "assistant", content: [{ type: "text", text: "Hel" }, { type: "text", text: "lo" }] }],
      cursor: {},
    })],
    ["/api/session/ses_abc", async () => okJson({ data: { id: "ses_abc", outcome: "succeeded" } })],
  ]);
  const deps = depsWith(fetchFn);
  const st = await handleStatus({ sessionId: "ses_abc" }, deps);
  assert.equal(st.reachable, true);
  assert.equal(st.running, true);
  assert.equal(st.outcome, "succeeded");
  const res = await handleResult({ sessionId: "ses_abc" }, deps);
  assert.equal(res.status, "ready");
  assert.equal(res.text, "Hello");
});

test("errors: connection failed, timeout, and auth required are distinguished", async () => {
  const down = depsWith(async () => { throw new TypeError("fetch failed"); });
  await assert.rejects(
    handleSendWorkOrder({ workId: "W-2", text: "x" }, down),
    (e) => e.code === "CONNECTION_FAILED",
  );

  const slow = depsWith(async () => {
    const e = new Error("aborted");
    e.name = "AbortError";
    throw e;
  });
  await assert.rejects(
    handleSendWorkOrder({ workId: "W-3", text: "x" }, slow),
    (e) => e.code === "TIMEOUT",
  );

  const unauth = depsWith(async () => okJson({ message: "unauthorized" }, 401));
  await assert.rejects(
    handleStatus({}, unauth),
    (e) => e.code === "AUTH_REQUIRED" && e.status === 401,
  );
});

test("pairing redeem: returns token from /auth/connect/{code} and rejects empty code", async () => {
  const fetchFn = fakeFetch([
    ["/auth/connect/ABCD1234", async () => okJson({ token: "pair-token-xyz" })],
  ]);
  const deps = depsWith(fetchFn);
  assert.equal(await redeemPairingCode("ABCD1234", deps), "pair-token-xyz");
  assert.ok(fetchFn.calls[0].url.endsWith("/auth/connect/ABCD1234"));
  await assert.rejects(redeemPairingCode("  ", deps), (e) => e.code === "EMPTY_PAIRING_CODE");
});

test("validation: invalid workId and empty text rejected before any HTTP", async () => {
  let called = 0;
  const deps = depsWith(async () => { called++; return okJson({}); });
  await assert.rejects(handleSendWorkOrder({ workId: "bad id!", text: "x" }, deps), (e) => e.code === "INVALID_WORK_ID");
  await assert.rejects(handleSendWorkOrder({ workId: "W-4", text: "  " }, deps), (e) => e.code === "EMPTY_WORK_ORDER");
  assert.equal(called, 0);
});
