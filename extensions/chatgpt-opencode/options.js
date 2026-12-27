const load = async () => {
  const s = await chrome.storage.local.get(["serverUrl", "token", "directory"]);
  document.getElementById("serverUrl").value = s.serverUrl || "http://127.0.0.1:49374";
  document.getElementById("token").value = s.token || "";
  document.getElementById("directory").value = s.directory || "/home/user/linux-setup";
};
document.getElementById("save").onclick = async () => {
  await chrome.storage.local.set({
    serverUrl: document.getElementById("serverUrl").value.trim(),
    token: document.getElementById("token").value.trim(),
    directory: document.getElementById("directory").value.trim(),
  });
  document.getElementById("saved").textContent = "Đã lưu.";
};
document.getElementById("redeem").onclick = async () => {
  const { redeemPairingCode, createClient } = await import("./background.js");
  const baseUrl = document.getElementById("serverUrl").value.trim() || "http://127.0.0.1:49374";
  const code = document.getElementById("pairingCode").value.trim();
  try {
    const token = await redeemPairingCode(code, { client: createClient({ baseUrl }) });
    document.getElementById("token").value = token;
    document.getElementById("saved").textContent = "Đã nhận token — bấm Lưu.";
  } catch (e) {
    document.getElementById("saved").textContent = `Lỗi ${e?.code || "ERROR"}: ${e?.message || e}`;
  }
};
load();
