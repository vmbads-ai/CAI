// ChatGPT Web content script: one small "OpenCode" button + confirm panel.
// No polling and no observers: the button is (re)added on load/navigation
// events only, and every send requires an explicit Owner confirm click.
(() => {
  const BTN_ID = "cai-opencode-btn";
  const PANEL_ID = "cai-opencode-panel";

  function composerText() {
    const el =
      document.querySelector('[data-testid="prompt-textarea"]') ||
      document.querySelector("div[contenteditable='true']");
    return (el?.innerText || el?.value || "").trim();
  }
  function collectText() {
    const sel = window.getSelection?.()?.toString().trim() || "";
    return sel || composerText();
  }
  function detectWorkId(text) {
    const m = text.match(/\b(CAI-WORK-[A-Za-z0-9_-]+|WS\d+(?:-[A-Za-z0-9_-]+)?)\b/);
    return m ? m[1] : "WS836-" + Date.now().toString(36);
  }

  function closePanel() {
    document.getElementById(PANEL_ID)?.remove();
  }

  function openPanel() {
    closePanel();
    const initial = collectText();
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:2147483647;width:360px;max-width:92vw;" +
      "background:#111;color:#eee;border:1px solid #444;border-radius:10px;padding:12px;" +
      "font:13px system-ui;box-shadow:0 8px 30px rgba(0,0,0,.5)";
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">Gửi Work Order sang OpenCode</div>
      <label style="display:block;margin-bottom:6px">Work ID
        <input id="cai-wo-id" style="width:100%;margin-top:4px" value="${detectWorkId(initial)}" />
      </label>
      <label style="display:block;margin-bottom:6px">Nội dung (Owner xác nhận trước khi gửi)
        <textarea id="cai-wo-text" rows="7" style="width:100%;margin-top:4px;background:#1c1c1c;color:#eee;border:1px solid #444;border-radius:6px">${initial.replace(/</g, "&lt;")}</textarea>
      </label>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button id="cai-wo-send" type="button">Gửi tới OpenCode</button>
        <button id="cai-wo-status" type="button">Kiểm tra trạng thái</button>
        <button id="cai-wo-result" type="button">Lấy kết quả</button>
        <button id="cai-wo-close" type="button">Đóng</button>
      </div>
      <pre id="cai-wo-out" style="white-space:pre-wrap;margin-top:8px;max-height:180px;overflow:auto"></pre>`;
    document.body.appendChild(panel);
    const out = panel.querySelector("#cai-wo-out");
    const say = (o) => { out.textContent = typeof o === "string" ? o : JSON.stringify(o, null, 2); };
    // WORK859/860-R1: surface channel failures instead of hanging silently.
    // After an extension reload this content script becomes a zombie:
    // chrome.runtime.id turns undefined and any chrome.* access throws
    // "Cannot read properties of undefined (reading 'sendMessage')" as an
    // unhandled rejection — guard liveness first and tell the Owner to F5.
    const ctxAlive = () => typeof chrome !== "undefined" && !!chrome?.runtime?.id;
    const send = async (msg) => {
      if (!ctxAlive()) {
        return { ok: false, error: { code: "CONTEXT_INVALIDATED", message: "Extension context đã mất do reload — F5 trang ChatGPT rồi thử lại." } };
      }
      try { return await chrome.runtime.sendMessage(msg); }
      catch (e) {
        return { ok: false, error: { code: "NO_RESPONSE", message: `${e?.message || e} — reload extension ở brave://extensions rồi thử lại.` } };
      }
    };
    const lastSession = () => {
      try { return JSON.parse(localStorage.getItem("cai-opencode-last") || "null"); } catch { return null; }
    };
    panel.querySelector("#cai-wo-close").onclick = closePanel;
    panel.querySelector("#cai-wo-send").onclick = async () => {
      const btn = panel.querySelector("#cai-wo-send");
      const workId = panel.querySelector("#cai-wo-id").value.trim();
      const text = panel.querySelector("#cai-wo-text").value.trim();
      if (!workId || !text) return say("Thiếu Work ID hoặc nội dung.");
      btn.disabled = true; // WORK860-R1: no double-click duplicate sends
      try {
        say("Đang gửi…");
        const res = await send({ action: "sendWorkOrder", workId, text });
        if (res?.ok) {
          try { localStorage.setItem("cai-opencode-last", JSON.stringify(res.data)); } catch {}
          say(res.data);
        } else say(`Lỗi ${res?.error?.code || "ERROR"}: ${res?.error?.message || "không rõ"}`);
      } finally {
        btn.disabled = false;
      }
    };
    panel.querySelector("#cai-wo-status").onclick = async () => {
      const last = lastSession();
      const res = await send({ action: "getStatus", sessionId: last?.sessionId });
      say(res?.ok ? res.data : `Lỗi ${res?.error?.code || "ERROR"}: ${res?.error?.message || ""}`);
    };
    panel.querySelector("#cai-wo-result").onclick = async () => {
      const last = lastSession();
      if (!last?.sessionId) return say("Chưa có sessionId (gửi Work Order trước).");
      const res = await send({ action: "getResult", sessionId: last.sessionId });
      say(res?.ok ? res.data : `Lỗi ${res?.error?.code || "ERROR"}: ${res?.error?.message || ""}`);
    };
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.textContent = "OpenCode";
    btn.title = "Gửi Work Order sang OpenCode (cần xác nhận)";
    btn.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#10a37f;color:#fff;" +
      "border:0;border-radius:999px;padding:8px 14px;font:13px system-ui;cursor:pointer";
    btn.onclick = openPanel;
    document.body.appendChild(btn);
  }

  ensureButton();
  window.addEventListener("hashchange", ensureButton);
  window.addEventListener("popstate", ensureButton);
})();
