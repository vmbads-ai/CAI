const out = document.getElementById("out");
const say = (o) => { out.textContent = typeof o === "string" ? o : JSON.stringify(o, null, 2); };
// WORK859/860-R1: surface channel failures instead of hanging silently;
// guard invalidated context (chrome.runtime undefined after reload).
const ctxAlive = () => typeof chrome !== "undefined" && !!chrome?.runtime?.id;
const send = async (msg) => {
  if (!ctxAlive()) {
    return { ok: false, error: { code: "CONTEXT_INVALIDATED", message: "Extension context đã mất — đóng popup này, reload extension rồi mở lại." } };
  }
  try { return await chrome.runtime.sendMessage(msg); }
  catch (e) {
    return { ok: false, error: { code: "NO_RESPONSE", message: `${e?.message || e} — reload extension ở brave://extensions rồi thử lại.` } };
  }
};

document.getElementById("status").onclick = async () => {
  const res = await send({ action: "getStatus" });
  say(res?.ok ? res.data : `Lỗi ${res?.error?.code || "ERROR"}: ${res?.error?.message || ""}`);
};

document.getElementById("result").onclick = async () => {
  let last = null;
  try { last = JSON.parse(localStorage.getItem("cai-opencode-last") || "null"); } catch {}
  if (!last?.sessionId) return say("Chưa có sessionId (gửi Work Order từ trang ChatGPT trước).");
  const res = await send({ action: "getResult", sessionId: last.sessionId });
  say(res?.ok ? res.data : `Lỗi ${res?.error?.code || "ERROR"}: ${res?.error?.message || ""}`);
};
