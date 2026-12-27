// CAI ChatGPT -> OpenCode bridge (MV3 service worker, event-driven).
// No polling, no SSE, no persistent connection: the worker runs only while
// handling an explicit user action and may be terminated by Chrome afterwards.
// The pairing token lives only in chrome.storage.local (Owner-supplied via the
// options page); it is never hard-coded or logged. Auth header is HTTP Basic
// with username "opencode" (verified against the real server; Bearer = 401).

export const DEFAULT_BASE_URL = "http://127.0.0.1:49374";
export const DEFAULT_DIRECTORY = "/home/user/linux-setup";
const WORK_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/;

export class BridgeError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "BridgeError";
    this.code = code;
    if (status) this.status = status;
  }
}

export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Server schema: Session.Message.ID pattern ^msg_. Deterministic per
// (workId, text): retries return the original inbox item (server idempotent).
export async function deterministicMessageId(workId, text) {
  return "msg_" + (await sha256Hex(workId + "\n" + text)).slice(0, 32);
}

export function createClient({ baseUrl = DEFAULT_BASE_URL, token = "", fetchFn = fetch, timeoutMs = 10000 } = {}) {
  const base = String(baseUrl).replace(/\/+$/, "");
  async function request(path, { method = "GET", body } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(base + path, {
        method,
        signal: ctrl.signal,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Basic ${btoa(`opencode:${token}`)}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      if (e?.name === "AbortError") throw new BridgeError("TIMEOUT", `OpenCode không phản hồi trong ${timeoutMs}ms (${path})`);
      throw new BridgeError("CONNECTION_FAILED", `Không kết nối được OpenCode tại ${base} — server có thể đang đóng. Mở OpenCode rồi thử lại.`);
    } finally {
      clearTimeout(timer);
    }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403)
        throw new BridgeError("AUTH_REQUIRED", "OpenCode từ chối xác thực (401/403). Kiểm tra token trong Options.", res.status);
      throw new BridgeError(`HTTP_${res.status}`, data?.message || `OpenCode trả lỗi ${res.status} cho ${path}`, res.status);
    }
    return data;
  }
  return { request };
}

export async function handleSendWorkOrder({ workId, text } = {}, deps) {
  const { client, storage } = deps;
  const directory = deps.directory || DEFAULT_DIRECTORY;
  if (!workId || !WORK_ID_RE.test(workId)) throw new BridgeError("INVALID_WORK_ID", "Work ID không hợp lệ (chữ/số/._-).");
  if (!text || !String(text).trim()) throw new BridgeError("EMPTY_WORK_ORDER", "Work Order trống.");
  const bodyText = String(text).trim();
  if (bodyText.length > 20000) throw new BridgeError("WORK_ORDER_TOO_LARGE", "Work Order vượt 20000 ký tự.");

  const hash = await sha256Hex(workId + "\n" + bodyText);
  const key = `sent:${workId}`;
  const existing = await storage.get(key);
  if (existing?.hash === hash && existing?.phase === "sent")
    return { status: "duplicate-prevented", sessionId: existing.sessionId, messageId: existing.messageId };
  if (existing && existing.hash !== hash)
    throw new BridgeError("WORK_ID_CONFLICT", `Work ID ${workId} đã gửi với nội dung khác — không gửi đè.`);

  let sessionId = existing?.sessionId;
  if (!sessionId) {
    const created = await client.request("/api/session", {
      method: "POST",
      body: { title: `CAI ${workId}`, location: { directory }, metadata: { workId, source: "chatgpt-extension" } },
    });
    sessionId = created?.data?.id;
    if (!sessionId || !/^ses/.test(sessionId)) throw new BridgeError("BAD_SESSION_RESPONSE", "OpenCode không trả session hợp lệ.");
    await storage.set(key, { workId, hash, sessionId, phase: "session-created", ts: Date.now() });
  }

  const messageId = await deterministicMessageId(workId, bodyText);
  await client.request(`/api/session/${sessionId}/prompt`, {
    method: "POST",
    body: {
      id: messageId,
      text: `[Work Order ${workId} từ ChatGPT Web]\n\n${bodyText}`,
      metadata: { workId, source: "chatgpt-extension" },
    },
  });
  await storage.set(key, { workId, hash, sessionId, messageId, phase: "sent", ts: Date.now() });
  return { status: "sent", sessionId, messageId };
}

// Pairing redeem: GET /auth/connect/{code} returns { token }. Called only
// from the Owner's explicit click in Options; the token is stored locally.
export async function redeemPairingCode(code, { client }) {
  if (!code || !String(code).trim()) throw new BridgeError("EMPTY_PAIRING_CODE", "Thiếu pairing code.");
  const data = await client.request(`/auth/connect/${encodeURIComponent(String(code).trim())}`);
  if (!data?.token) throw new BridgeError("BAD_PAIRING_RESPONSE", "OpenCode không trả token pairing hợp lệ.");
  return data.token;
}

export async function handleStatus({ sessionId } = {}, { client }) {
  const info = await client.request("/api/info");
  const base = { reachable: true, version: info?.version || null, pid: info?.pid || null };
  if (!sessionId) return { ...base, sessionId: null, running: null };
  const active = await client.request("/api/session/active");
  const running = Boolean(active?.data?.[sessionId]);
  let outcome = null;
  try {
    const sess = await client.request(`/api/session/${sessionId}`);
    outcome = sess?.data?.outcome || null;
  } catch { outcome = null; }
  return { ...base, sessionId, running, outcome };
}

export async function handleResult({ sessionId } = {}, { client }) {
  if (!sessionId) throw new BridgeError("NO_SESSION", "Chưa có sessionId để lấy kết quả.");
  const res = await client.request(`/api/session/${sessionId}/message?type=assistant&order=desc&limit=1`);
  const msg = res?.data?.[0];
  if (!msg) return { status: "pending", sessionId, text: "" };
  const text = (msg.content || [])
    .filter((c) => c?.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("");
  return { status: "ready", sessionId, messageId: msg.id || null, text };
}

// --- MV3 wiring (skipped under Node tests where `chrome` is undefined) ---
async function chromeSettings() {
  const s = await chrome.storage.local.get(["serverUrl", "token", "directory"]);
  return {
    baseUrl: s.serverUrl || DEFAULT_BASE_URL,
    token: s.token || "",
    directory: s.directory || DEFAULT_DIRECTORY,
  };
}
if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    // WORK860-R1: respond defensively — the port may already be closed if the
    // caller navigated away; a throwing sendResponse must not become an
    // unhandled rejection inside the service worker.
    const safeRespond = (r) => { try { sendResponse(r); } catch { /* port closed */ } };
    (async () => {
      try {
        const settings = await chromeSettings();
        const deps = {
          client: createClient(settings),
          directory: settings.directory,
          storage: {
            async get(key) { const o = await chrome.storage.local.get(key); return o?.[key]; },
            async set(key, value) { await chrome.storage.local.set({ [key]: value }); },
          },
        };
        let data;
        if (msg?.action === "sendWorkOrder") data = await handleSendWorkOrder(msg, deps);
        else if (msg?.action === "getStatus") data = await handleStatus(msg, deps);
        else if (msg?.action === "getResult") data = await handleResult(msg, deps);
        else throw new BridgeError("UNKNOWN_ACTION", "Hành động không được hỗ trợ.");
        safeRespond({ ok: true, data });
      } catch (e) {
        safeRespond({ ok: false, error: { code: e?.code || "ERROR", message: e?.message || String(e) } });
      }
    })();
    return true;
  });
}
