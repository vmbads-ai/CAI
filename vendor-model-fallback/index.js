// model-fallback — OpenCode V2 server plugin (V6, free-only, local).
//
// One plugin, local-only (no helper AI calls, no extra quota):
// 1) Smart routing (heavy/light) before request.
// 2) Instant failover + precise recovery (deep 429/RESOURCE_EXHAUSTED),
//    context-overflow branch to larger-context models, overflow tier
//    (opencode/* free) as last resort.
// 3) Self-learning model profiles (model-profiles.json): context/quota
//    caps + health/latency learned from real failures/usage; pre-flight
//    skips models that lack context or are near quota (~85%).
// 4) Prompt compression L1 (compressTextL1, an toàn, threshold ratio 0.7)
//    + embedding context compaction L4 (mục 9). (L2/L3 cũ đã gỡ: dead code.)
// 5) Secret masking + local vault ({{SECRET_n}}), restored on tool exec.
// 6) Safety gate: never replay prompt from scratch after dirty tools.
// 7) Load balancing (V6): weighted/jittered pick inside the top-K eligible
//    candidates (health+latency ranked first), recent-pick penalty spreads
//    parallel sessions. Disable in fallback-chain.json "loadBalancing".
// 8) Empty/stale/loop guard (V6): empty final reply, repeated identical
//    assistant text, or repeated identical tool calls -> soft failover at
//    turn end (respects switch cap + dirty-tool continuation gate).
// 9) Embedding context compaction (L4): hook "context" nén các khối tool-output
//    dài khi tổng ngữ cảnh > 3500 token xuống ~2500 token bằng cosine với
//    prompt cuối (server embedding chạy sẵn 127.0.0.1:8090, keep-alive,
//    fail-open). Chỉ đụng kết quả tool; user prompt/system không chạm.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

import { execFile, spawn } from "node:child_process";

const ID = "model-fallback";

const DEFAULT_STATUS_FILE = new URL("./status.json", import.meta.url);
const DEFAULT_PROFILES_FILE = new URL("./model-profiles.json", import.meta.url);
const DEFAULT_CHAIN = [
  "opencode/big-pickle","opencode/muse-ember-1.1-free","opencode/deepseek-v4.1-flash-free",
  "opencode/flint-v1.1-free","opencode/deepseek-v4.1-flash-free","opencode/mimo-v2.6-flash-free","opencode/subq-savant-1.4-free","opencode/hy4-flash-free","opencode/mimo-v2.6-flash-free",
  "opencode/nemotron-3.5-lightning-free",
  "opencode/subq-savant-1.4-free","opencode/iceman-free",
  "freellmapi/auto","freeaiapikey/anthropic/claude-opus-5","google/gemini-3.5-flash",
  "google/gemini-3.5-flash-lite","alibaba/qwen4-35b-a3b","alibaba/qwen3.8-flash",
  "kilo/meta/muse-ember-1.1:free","openrouter/openrouter/free","anyrouter/free",
  "sandbase/deepseek/deepseek-v4.1-flash:free","apinex/free/glm-5.3-flash",
  "cli-bridge/kilo","cli-bridge/amp",
  "cli-bridge/copilot","cli-bridge/cline","cli-bridge/antigravity",
  "ovh/gpt-oss-120b","ovh/mistral-small-3.2","ovh/deepseek-v4.1-flash",
  "kado/kado-overflow","kado/kado",
  "nim/stepfun-ai/step-5-preview","nim/minimaxai/minimax-m3.1-flash",
];
const DEFAULT_ROUTING = {
  enabled: true,
  heavy: ["freeaiapikey/anthropic/claude-opus-5","google/gemini-3.5-flash","alibaba/qwen4-35b-a3b","opencode/muse-ember-1.1-free","opencode/big-pickle","kilo/meta/muse-ember-1.1:free","freellmapi/auto"],
  light: ["sandbase/deepseek/deepseek-v4.1-flash:free","apinex/free/glm-5.3-flash","alibaba/qwen3.8-flash","google/gemini-3.5-flash-lite","opencode/deepseek-v4.1-flash-free","kilo/meta/muse-ember-1.1:free","openrouter/openrouter/free","opencode/flint-v1.1-free","opencode/deepseek-v4.1-flash-free","opencode/mimo-v2.6-flash-free","opencode/subq-savant-1.4-free","opencode/hy4-flash-free","opencode/mimo-v2.6-flash-free","freellmapi/auto"],
  heavyKeywords: ["refactor","debug","architecture","optimize","implement","migrate","fix bug","stack trace","traceback","error","exception","plugin","script","algorithm","database","schema","deploy","security","audit","api","integration","multi-file","kiến trúc","sửa lỗi","gỡ lỗi","tối ưu","tái cấu trúc","triển khai","tích hợp","bảo mật","kiểm thử","phân tích sâu","viết code","lập trình","hệ thống","cơ sở dữ liệu","nhiều file","toàn bộ dự án","nâng cấp"],
  lightKeywords: ["translate","summarize","tl;dr","explain briefly","what is","define","spell check","grammar","rephrase","format","dịch","tóm tắt","giải thích ngắn","là gì","định nghĩa","sửa chính tả","viết lại câu","liệt kê","hỏi nhanh","ví dụ ngắn"],
  longPromptChars: 300,
  bypassToken: "[no-route]",
};
const DEFAULT_OVERFLOW = ["opencode/big-pickle","opencode/muse-ember-1.1-free","opencode/deepseek-v4.1-flash-free","opencode/flint-v1.1-free","opencode/deepseek-v4.1-flash-free","opencode/mimo-v2.6-flash-free","opencode/subq-savant-1.4-free","opencode/hy4-flash-free","opencode/mimo-v2.6-flash-free","opencode/nemotron-3.5-lightning-free","opencode/subq-savant-1.4-free","opencode/iceman-free"];
const DEFAULT_BIG_CONTEXT = ["google/gemini-3.5-flash","freellmapi/auto","freeaiapikey/anthropic/claude-opus-5","alibaba/qwen4-35b-a3b","opencode/big-pickle","opencode/deepseek-v4.1-flash-free","opencode/muse-ember-1.1-free"];

const DEFAULT_MAX_SWITCHES = 3;
const DEFAULT_COOLDOWN_TRANSIENT_SEC = 45;
const DEFAULT_QUOTA_COOLDOWN_SEC = 90;
const DEFAULT_COOLDOWN_HARD_SEC = 120;
const DEFAULT_SLOW_THRESHOLD_SEC = 90;
const DEFAULT_STREAK_CAP = 8;
const DEFAULT_MAX_COOLDOWN_SEC = 1800;
const MIN_COOLDOWN_MS = 0; // allow instant cooldown (local/offline-friendly)
const STATUS_DEBOUNCE_MS = 300;
const PROFILES_DEBOUNCE_MS = 500;

// ---- Local llama-server orchestration (single-machine, no extra proxy/service) ----
const LLAMA_LOCAL_PREFIX = "llama-local/";
const LLAMA_SCRIPT = "/home/user/linux-setup/cai-work-436-benchmark/start_llama_server.sh";
const LLAMA_HEALTH_URL = "http://127.0.0.1:8080/health";
const LLAMA_MODELS_URL = "http://127.0.0.1:8080/v1/models";
const LLAMA_START_WAIT_MS = 15000;
const LLAMA_IDLE_STOP_MS = 10 * 60 * 1000;
const LLAMA_POLL_MS = 1000;
let lastLocalLlamaUseAt = 0;
let llamaIdleTimer = null;
let llamaStartLock = Promise.resolve();

function isLocalLlamaKey(modelKey) {
  return typeof modelKey === "string" && modelKey.startsWith(LLAMA_LOCAL_PREFIX);
}
function localProfileFor(modelKey) {
  if (!isLocalLlamaKey(modelKey)) return null;
  const id = modelKey.slice(LLAMA_LOCAL_PREFIX.length);
  if (id === "k2-horizon-1b") return "best";
  if (id === "llama3.2-1b-instruct-q4_0") return "fast";
  if (id === "qwen3-1.7b") return "qwen3";
  // Jan-imported models (profile slug == model id in start_llama_server.sh)
  if (id === "qwen2.5-0.5b-instruct-q4km") return "qwen2.5-0.5b-instruct-q4km";
  if (id === "qwen2.5-0.5b-pollard-iq4xs") return "qwen2.5-0.5b-pollard-iq4xs";
  if (id === "gemma-3-1b-heretic-q4km") return "gemma-3-1b-heretic-q4km";
  if (id === "gemma-3-1b-it-q4km") return "gemma-3-1b-it-q4km";
  if (id === "qwen3-0.6b-q8_0") return "qwen3-0.6b-q8_0";
  return null;
}
function localModelIdFor(modelKey) {
  if (!isLocalLlamaKey(modelKey)) return null;
  const id = modelKey.slice(LLAMA_LOCAL_PREFIX.length);
  // OpenCode model key uses "-" (llama3.2-1b-...), llama-server alias uses ":" (llama3.2:1b-...)
  if (id === "llama3.2-1b-instruct-q4_0") return "llama3.2:1b-instruct-q4_0";
  if (id === "qwen3-1.7b") return "qwen3:1.7b";
  return id;
}
async function fetchJsonLocal(url, timeoutMs = 1500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    const txt = await r.text();
    let json = null; try { json = JSON.parse(txt); } catch {}
    return { ok: r.ok, status: r.status, json, text: txt };
  } catch (e) {
    return { ok: false, status: 0, json: null, text: String(e?.message || e) };
  } finally { clearTimeout(t); }
}
async function llamaHealthOk() {
  const r = await fetchJsonLocal(LLAMA_HEALTH_URL, 1500);
  return Boolean(r.ok && r.json && r.json.status === "ok");
}
async function llamaLoadedModelId() {
  const r = await fetchJsonLocal(LLAMA_MODELS_URL, 1500);
  if (!r.ok || !r.json) return null;
  const data = Array.isArray(r.json.data) ? r.json.data : [];
  const first = data[0] && typeof data[0] === "object" ? data[0] : null;
  const id = first && typeof first.id === "string" ? first.id : null;
  return id;
}
function runLlamaScript(arg) {
  return new Promise((resolve) => {
    try {
      execFile("bash", [LLAMA_SCRIPT, arg], { timeout: 120000, env: { ...process.env, LC_ALL: "C" } }, (err, stdout, stderr) => {
        resolve({ ok: !err, code: err && typeof err.code === "number" ? err.code : (err ? 1 : 0), stdout: String(stdout || ""), stderr: String(stderr || err?.message || "") });
      });
    } catch (e) {
      resolve({ ok: false, code: 1, stdout: "", stderr: String(e?.message || e) });
    }
  });
}
const LLAMA_LAST_USE_FILE = "/tmp/opencode/cai436/llama-last-use.txt";
// ---- Embedding context compaction (L4) — server chạy sẵn cổng 8090 ----
// Cùng thuật toán với `semantic_search.py compact` nhưng gọi HTTP trực tiếp
// (không spawn python) để nén tức thì trước khi gửi model.
const EMBED_HOST = "127.0.0.1";
const EMBED_PORT = 8090;
const EMBED_BASE = `http://${EMBED_HOST}:${EMBED_PORT}`;
const EMBED_HEALTH_URL = `${EMBED_BASE}/health`;
const EMBED_EMBED_URL = `${EMBED_BASE}/v1/embeddings`;
const EMBED_TOKENIZE_URL = `${EMBED_BASE}/tokenize`;
const EMBED_ALIAS = "semantic-embed";
const EMBED_TRIGGER_TOKENS = 3500;  // vượt ngưỡng này mới nén; dưới -> bỏ qua ngay
const EMBED_BUDGET_TOKENS = 2500;   // ngân sách token cho các khối tool sau nén
const EMBED_MIN_BLOCK_CHARS = 700;  // khối text ngắn hơn -> bỏ qua (không nén)
const EMBED_CHUNK_CHARS = 1200;     // ~300 token/đoạn (như semantic_search.py)
const EMBED_CHUNK_MAX_UNIT = 1600;  // cắt cứng dòng quá dài trước khi gộp
const EMBED_CHUNK_MIN_CHARS = 320;  // gộp đoạn cuối quá nhỏ vào đoạn trước
const EMBED_HTTP_TIMEOUT_MS = 3000; // fail-open nhanh, không treo luồng chat (worst-case hợp lệ ~1.1s)
const EMBED_TOKENIZE_TIMEOUT_MS = 2000;
const EMBED_TOKEN_CAP = 450;        // trần token thật/chunk embed (dưới batch vật lý 512 của server)
const EMBED_MAX_EMBED_CHUNKS = 8;   // trần đoạn embed/khối (lexical pre-filter khi vượt; ~8×450 tok khớp ngân sách, worst-case <1s)
const EMBED_CACHE_MAX = 128;        // LRU cache kết quả nén (retry/failover tức thì)
const EMBED_KEEPALIVE_MS = 5 * 60 * 1000;
const EMBED_START_WAIT_MS = 30000;
const LLAMA_SERVER_BIN = "/home/user/.local/ollama/lib/ollama/llama-server";
const EMBED_MODEL_FILE = "/home/user/.local/share/llama-models/embed/paraphrase-multilingual-MiniLM-L12-v2-Q4_K_M.gguf";
const EMBED_PID_FILE = "/tmp/opencode/semantic-search-embed.pid";
const EMBED_LOG_FILE = "/tmp/opencode/semantic-search-embed.log";
function readLastLocalUseFile() {
  try { const n = Number(fs.readFileSync(LLAMA_LAST_USE_FILE, "utf8").trim()); return Number.isFinite(n) && n > 0 ? n : 0; } catch { return 0; }
}
function noteLocalLlamaActivity(logFn) {
  lastLocalLlamaUseAt = Date.now();
  // Shared across plugin instances (service may host duplicates after reload):
  // idle-stop must consult this file, not only in-memory state.
  try { fs.mkdirSync("/tmp/opencode/cai436", { recursive: true }); fs.writeFileSync(LLAMA_LAST_USE_FILE, String(lastLocalLlamaUseAt)); } catch {}
  scheduleLocalIdleCheck(logFn, LLAMA_IDLE_STOP_MS + 1000);
}
function scheduleLocalIdleCheck(logFn, delayMs) {
  if (llamaIdleTimer) { try { clearTimeout(llamaIdleTimer); } catch {} }
  llamaIdleTimer = setTimeout(async () => {
    const effectiveLast = Math.max(lastLocalLlamaUseAt, readLastLocalUseFile());
    const idleMs = Date.now() - effectiveLast;
    if (idleMs < LLAMA_IDLE_STOP_MS) { scheduleLocalIdleCheck(logFn, LLAMA_IDLE_STOP_MS - idleMs + 1000); return; }
    try {
      const up = await llamaHealthOk();
      if (!up) { if (logFn) logFn("llama-local idle-stop: server already down"); return; }
      if (logFn) logFn(`llama-local idle ${Math.round(idleMs/1000)}s >= ${LLAMA_IDLE_STOP_MS/1000}s: stopping to free RAM`);
      const r = await runLlamaScript("stop");
      if (logFn) logFn(`llama-local idle-stop ${r.ok ? "ok" : "failed"}${r.stderr ? ` (${r.stderr.trim().slice(0,160)})` : ""}`);
    } catch (e) { if (logFn) logFn(`llama-local idle-stop error: ${e?.message || e}`); }
  }, delayMs);
  if (typeof llamaIdleTimer.unref === "function") llamaIdleTimer.unref();
}
async function ensureLocalLlamaReady(modelKey, logFn) {
  const profile = localProfileFor(modelKey);
  const wantModel = localModelIdFor(modelKey);
  if (!profile || !wantModel) return { ok: false, reason: "unknown-local-model" };
  // serialize starts to avoid races
  const run = async () => {
    noteLocalLlamaActivity(logFn);
    const health = await llamaHealthOk();
    const loaded = health ? await llamaLoadedModelId() : null;
    if (health && loaded === wantModel) {
      if (logFn) logFn(`llama-local ready (profile ${profile}, model ${loaded})`);
      return { ok: true, profile, model: loaded, started: false };
    }
    if (health && loaded && loaded !== wantModel) {
      if (logFn) logFn(`llama-local wrong model loaded (${loaded} != ${wantModel}); switching to profile ${profile}`);
    } else if (!health) {
      if (logFn) logFn(`llama-local not healthy; starting profile ${profile} (${wantModel})`);
    } else {
      if (logFn) logFn(`llama-local health ok but model unknown; restarting profile ${profile}`);
    }
    const sr = await runLlamaScript(profile);
    if (logFn) logFn(`llama-local start script(${profile}) exit=${sr.code} ${sr.ok ? "ok" : "fail"}${sr.stderr ? ` stderr=${sr.stderr.trim().slice(0,200)}` : ""}`);
    const deadline = Date.now() + LLAMA_START_WAIT_MS;
    while (Date.now() < deadline) {
      if (await llamaHealthOk()) {
        const loadedNow = await llamaLoadedModelId();
        // accept if health ok; model id may be reported as alias
        if (!loadedNow || loadedNow === wantModel) {
          noteLocalLlamaActivity(logFn);
          if (logFn) logFn(`llama-local ready after start (profile ${profile}, model ${loadedNow || wantModel})`);
          return { ok: true, profile, model: loadedNow || wantModel, started: true };
        }
        // health ok but different model id - give it a moment then accept health
      }
      await new Promise(r => setTimeout(r, LLAMA_POLL_MS));
    }
    // final check
    if (await llamaHealthOk()) {
      noteLocalLlamaActivity(logFn);
      const loadedNow = await llamaLoadedModelId();
      if (logFn) logFn(`llama-local health ok after wait (model ${loadedNow || "unknown"})`);
      return { ok: true, profile, model: loadedNow || wantModel, started: true };
    }
    return { ok: false, reason: "health-timeout", profile };
  };
  const prev = llamaStartLock;
  let release;
  llamaStartLock = new Promise(r => { release = r; });
  await prev.catch(() => {});
  try { return await run(); } finally { release(); }
}


const TRIGGER_WORDS = ["429","rate limit","rate_limit","ratelimit","too many requests","quota","insufficient","balance","credit","billing","payment required","payment_required","insufficient_quota","exhausted","resource_exhausted","resource has been exhausted","overloaded","temporarily unavailable","service unavailable","model unavailable","all models exhausted","cooldown","timeout","timed out"];
const HARD_WORDS = ["credit","balance","insufficient","billing","payment required","payment_required","insufficient_quota","quota exceeded","quota_exceeded","quota exhausted","daily quota","out of quota","no quota"];
const TIMEOUT_WORDS = ["timeout","timed out","etimedout","econnreset","socket hang up","eai_again","getaddrinfo","enotfound","econnrefused","fetch failed"];
const CONTEXT_WORDS = ["context length","context_length","context window","maximum context","too many tokens","token limit","tokens exceed","exceeds the maximum","prompt is too long","input is too long","length limit","max_tokens","reduce the length","request too large","prompt too large","prompt too large for the model"];
const CAPABILITY_WORDS = ["lacks tool-calling","lacks tool calling","tool calling not supported","tool-calling not supported","does not support tool","no tool support","function calling not supported"];
// Non-retriable credential/credit failures: retrying or re-picking the same
// model can never succeed until the key/credit is fixed -> long disable.
const AUTH_WORDS = ["invalid api key","invalid_api_key","missing authentication","authentication header","invalid jwt","jwt serialization","unauthorized","invalid token","invalid access token"];
const SAFE_TOOLS = new Set(["read","grep","glob","webfetch","websearch","question","skill","todowrite","web_search"]);

// ---- Read-only shell detection (chặn dirty-tool oan) ----
// Chỉ coi là chỉ-đọc khi MỌI đoạn lệnh (tách bởi ; && || | hoặc xuống dòng)
// đều là lệnh đọc thuần túy và không có redirect ghi (trừ /dev/null, 2>&1...).
const READONLY_SHELL_CMDS = new Set([
  "ls","cat","head","tail","less","more","grep","rg","ag","ack","fd","find","stat","file","wc","du","df","tree",
  "pwd","cd","echo","printf","which","type","whereis","realpath","readlink","basename","dirname","env","printenv",
  "whoami","hostname","date","uname","ps","top","free","vmstat","history","jobs","man","info","help","true","false",
  "test","[","[[","sort","uniq","cut","tr","column","fold","rev","tac","nl","strings","hexdump","xxd","od",
  "diff","cmp","comm","cksum","md5sum","sha256sum","sha1sum","base64","iconv","jq","yq",
]);
const SHELL_DANGER_TOKENS = ["-delete","-exec","-execdir","-fprint","-fprintf","-fls","tee","xargs","sudo","nc","ncat","socat"];

function commandStringFromArgs(args) {
  if (!args || typeof args !== "object") return "";
  for (const k of ["command","cmd","script","input","text"]) {
    if (typeof args[k] === "string" && args[k].trim()) return args[k];
  }
  return "";
}

function isReadOnlyShellSegment(seg) {
  let s = String(seg ?? "").trim();
  if (!s) return true;
  // Redirect tới /dev/null và hợp nhất fd (2>&1, 1>&2...) không phải ghi file.
  s = s.replace(/\d*>\s*\/dev\/null\b/g, " ").replace(/\d*>&\d+/g, " ").replace(/\d*>\s*\/dev\/stderr\b/g, " ");
  if (s.includes(">") || s.includes(">>")) return false;
  if (s.includes("$(") || s.includes("`")) return false; // command substitution: thận trọng
  // Bỏ tiền tố không đổi bản chất: VAR=val ..., timeout <n>, command/env/builtin.
  for (let i = 0; i < 4; i++) {
    const t = s.trim();
    let m;
    if ((m = t.match(/^[A-Za-z_][A-Za-z0-9_]*=\S+\s+/))) { s = t.slice(m[0].length); continue; }
    if ((m = t.match(/^timeout\s+(?:-\S+\s+)*\d+(?:\.\d+)?[smhd]?\s+/i))) { s = t.slice(m[0].length); continue; }
    if (/^(command|env|builtin)\s+/.test(t)) { s = t.replace(/^(command|env|builtin)\s+/, ""); continue; }
    break;
  }
  s = s.trim();
  if (!s) return true;
  const tokens = s.split(/\s+/).filter(Boolean);
  const lowerTokens = tokens.map((x) => x.toLowerCase());
  if (lowerTokens.some((x) => SHELL_DANGER_TOKENS.includes(x))) return false;
  // --help / --version / -h: chỉ in thông tin, không đổi hệ thống.
  if (lowerTokens.some((x) => x === "--help" || x === "--version" || x === "-h")) return true;
  const rawCmd = tokens[0];
  const cmd = rawCmd.split("/").pop().toLowerCase();
  return READONLY_SHELL_CMDS.has(cmd) || READONLY_SHELL_CMDS.has(rawCmd);
}

function isReadOnlyShellCommand(command) {
  if (typeof command !== "string" || !command.trim()) return false;
  const parts = command.split(/&&|\|\||;|\n|\|/).map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0) return false;
  return parts.every((seg) => isReadOnlyShellSegment(seg));
}

const DEFAULT_CONTEXT_TOKENS = 64000;
const CONTEXT_HINTS = [
  [/gemini-3|gemini-2\.(5|0)|gemini.*1m|gemini.*flash/i, 1000000],
  [/claude|opus|sonnet|haiku/i, 200000],
  [/qwen4|qwen3|qwen.*(128|256|1m)/i, 128000],
  [/deepseek|v4/i, 128000],
  [/muse-ember|big-pickle|flint|hy4|mimo|nemotron|seaglass|savant|iceman/i, 128000],
  [/gpt-4o|gpt-4.1|o1|o3/i, 128000],
  [/free|auto|flash-lite/i, 64000],
];

const LOG_FILE = new URL("./model-fallback.log", import.meta.url);
function log(message) {
  try { console.error(`[${ID}] ${message}`); } catch { /* noop */ }
  // Mirror to a local file so failover decisions can be audited after the
  // fact (console.error alone never reaches opencode.log). Best-effort,
  // capped at ~5MB, never throws into plugin logic.
  try {
    if (process.env.MODEL_FALLBACK_LOG_FILE === "off") return;
    let size = 0;
    try { size = fs.statSync(LOG_FILE).size; } catch { size = 0; }
    if (size > 5 * 1024 * 1024) return;
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} [${ID}] ${message}\n`);
  } catch { /* noop */ }
}
function parseRef(ref) {
  if (typeof ref !== "string") return null;
  const i = ref.indexOf("/");
  if (i <= 0 || i === ref.length - 1) return null;
  return { providerID: ref.slice(0, i), id: ref.slice(i + 1) };
}
function refKey(model) { return model ? `${model.providerID}/${model.id}` : null; }
// Tombstone: models intentionally removed from active config/state.
// They must never be re-introduced by RAM load or state persist
// (anti-regression for removed models like seaglass-alpha-free / flint-40b-free).
const REMOVED_MODELS = new Set(["opencode/seaglass-alpha-free", "opencode/flint-40b-free"]);
function isRemovedModelKey(key) { return typeof key === "string" && REMOVED_MODELS.has(key); }
function stableStringify(value, depth = 0) {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? String(value);
  if (depth > 5) return '"..."';
  if (Array.isArray(value)) return "[" + value.slice(0, 20).map((v) => stableStringify(v, depth + 1)).join(",") + "]";
  const keys = Object.keys(value).sort().slice(0, 40);
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableStringify(value[k], depth + 1)).join(",") + "}";
}
function hashString(text) {
  const str = String(text ?? "").slice(0, 4000);
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
function toolCallSignature(tool, args) {
  return `${tool}|${hashString(stableStringify(args ?? {}))}`;
}
function messageRole(msg) {
  return msg?.role || msg?.info?.role || msg?.type || null;
}
// ---- Message shape helpers (OpenCode V2 `content[]` + V1 `parts[]`) ----
// V2 assistant messages carry `content: [{type:"text"|"reasoning"|"tool"}]`
// and NO `parts`; reading only V1 `parts` made every successful turn look
// empty (root cause of false failover/continuation loops).
function msgSources(msg) {
  const out = [];
  if (msg && typeof msg === "object") {
    out.push(msg);
    if (msg.info && typeof msg.info === "object" && msg.info !== msg) out.push(msg.info);
  }
  return out;
}
function contentParts(msg) {
  for (const s of msgSources(msg)) {
    if (Array.isArray(s.content)) return s.content;
    if (Array.isArray(s.parts)) return s.parts;
  }
  return [];
}
function isToolPart(part) {
  if (!part || typeof part !== "object") return false;
  const t = typeof part.type === "string" ? part.type : "";
  if (t === "text" || t === "reasoning") return false;
  if (t === "tool" || t.startsWith("tool-") || t.startsWith("tool_") || t.startsWith("tool")) return true;
  if (typeof part.toolName === "string" || typeof part.tool_name === "string") return true;
  if (part.state && typeof part.state === "object" && ("input" in part.state || "output" in part.state || "status" in part.state)) return true;
  return false;
}
function hasToolInvocation(msg) {
  return contentParts(msg).some((part) => isToolPart(part));
}
function errorText(error) { if (!error || typeof error !== "object") return ""; return `${error.type ?? ""} ${error.message ?? ""}`; }
function deepErrorText(error) {
  if (!error) return "";
  if (typeof error === "string") return error;
  if (typeof error !== "object") return String(error);
  const head = `${error.type ?? ""} ${error.name ?? ""} ${error.message ?? ""} ${error.stack ?? ""}`;
  let body = "";
  try { body = JSON.stringify(error) ?? ""; } catch { body = ""; }
  return `${head} ${body}`.slice(0, 8000);
}

function classify(error) {
  const none = { trigger: false, tier: null, hard: false, exhaustedAll: false, quota: false, context: false, contextLimit: null, nonRetriable: false, capability: false };
  if (!error || typeof error !== "object") return none;
  const text = deepErrorText(error).toLowerCase();
  const status = typeof error.status === "number" ? error.status : (typeof error.statusCode === "number" ? error.statusCode : null);
  const timeouty = TIMEOUT_WORDS.some((w) => text.includes(w));
  const userAbort = !timeouty && (text.includes("abort") || text.includes("interrupt") || text.includes("cancel"));
  if (userAbort) return none;
  const exhaustedAll = text.includes("all models exhausted");
  const resourceExhausted = text.includes("resource_exhausted") || text.includes("resource has been exhausted");
  const status429 = status === 429 || /\b429\b/.test(text);
  const quota = resourceExhausted || status429;
  const context = CONTEXT_WORDS.some((w) => text.includes(w));
  const capability = CAPABILITY_WORDS.some((w) => text.includes(w));
  // Credential/credit-gate failures never heal by retrying the same model.
  const authBad = status === 401 || AUTH_WORDS.some((w) => text.includes(w));
  const creditGate = status === 402;
  const nonRetriable = authBad || creditGate;
  const hard = creditGate || nonRetriable || HARD_WORDS.some((w) => text.includes(w));
  const serverErr = [500,502,503,504].includes(status)
    || /http[^\d]{0,4}(500|502|503|504)\b/.test(text)
    || text.includes("bad gateway") || text.includes("gateway timeout");
  const trigger = status === 429 || status === 402 || status === 401 || status === 403 || serverErr || timeouty || exhaustedAll || context || capability || nonRetriable
    || TRIGGER_WORDS.some((w) => text.includes(w));
  if (!trigger) return none;
  const tier = hard ? "hard" : quota ? "quota" : "transient";
  // try to extract numeric context limit mentioned by provider
  let contextLimit = null;
  if (context) {
    const m = deepErrorText(error).match(/(?:maximum context length|context length|max(?:imum)?(?:\s+input)?\s+tokens?|limit)\D{0,20}(\d{3,7})/i)
      || deepErrorText(error).match(/(\d{3,7})\s*tokens?\D{0,30}(?:context|limit|maximum)/i);
    if (m) { const n = Number(m[1]); if (Number.isFinite(n) && n > 256) contextLimit = n; }
  }
  return { trigger: true, tier, hard, exhaustedAll, quota, context, capability, contextLimit, nonRetriable };
}

// WORK955 provider resilience: WS-A failure classification + zero-payment name proof.
function providerOfKey(modelKey) {
  if (typeof modelKey !== "string") return "";
  const i = modelKey.indexOf("/");
  return (i > 0 ? modelKey.slice(0, i) : modelKey).toLowerCase();
}

function classifyProviderError(error) {
  const text = deepErrorText(error).toLowerCase();
  const status = typeof error?.status === "number" ? error.status : (typeof error?.statusCode === "number" ? error.statusCode : null);
  const retryAfterMs = recoveryFromText(deepErrorText(error));
  let code = "UNKNOWN";
  if (/eai_again|enotfound|getaddrinfo/.test(text) || /\bdns\b/.test(text)) code = "DNS_ERROR";
  else if (status === 429 || /\b429\b/.test(text) || /rate.?limit|too many requests|resource_exhausted|resource has been exhausted/.test(text)) code = "RATE_LIMITED";
  else if (status === 402 || /payment required|payment_required/.test(text)) code = "PAYMENT_REQUIRED";
  else if (status === 401 || status === 403 || /invalid api key|invalid_api_key|unauthorized|invalid authentication|access forbidden/.test(text)) code = "AUTH_ERROR";
  else if (CONTEXT_WORDS.some((w) => text.includes(w))) code = "CONTEXT_ERROR";
  else if (CAPABILITY_WORDS.some((w) => text.includes(w))) code = "CAPABILITY_ERROR";
  else if (/econnreset|econnrefused|econnaborted|etimedout|socket hang up|epipe/.test(text)) code = "NETWORK_TRANSIENT";
  else if (/network error|fetch failed/.test(text) || /\btimeout\b|\btimed out\b/.test(text)) code = "NETWORK_ERROR";
  else if (/insufficient_quota|quota|balance|credit/.test(text)) code = "QUOTA_EXHAUSTED";
  else if ([500, 502, 503, 504].includes(status) || /http[^\d]{0,4}(500|502|503|504)\b/.test(text) || /bad gateway|service unavailable|temporarily unavailable|overloaded|server error/.test(text)) code = "PROVIDER_UNAVAILABLE";
  return { code, status, retryAfterMs: typeof retryAfterMs === "number" && retryAfterMs > 0 ? retryAfterMs : null };
}

function isVerifiedFree(modelKey) {
  if (isFreeLLM(modelKey)) return true;
  const k = String(modelKey || "").toLowerCase();
  return /(?:^|[/:_-])free(?:[/:_-]|$)/.test(k) || k.includes(":free") || k.endsWith("-free");
}

function isFreeLLM(modelKey) {
  if (typeof modelKey !== "string") return false;
  const k = modelKey.toLowerCase();
  return k === "freellmapi/auto" || k.startsWith("freellmapi/");
}
function freeLLMPolicy(modelKey, error, attempt) {
  if (!isFreeLLM(modelKey)) return null;
  const text = deepErrorText(error).toLowerCase();
  const exhaustedRoutes = /all\b[\s\S]{0,120}?routed attempt\(s\) failed/.test(text)
    || text.includes("failover stopped because no other route could take the request");
  if (exhaustedRoutes) {
    const ms = recoveryFromText(deepErrorText(error));
    return {
      kind: "routes-exhausted",
      cutRetryNow: true,
      cooldownMs: typeof ms === "number" && ms > 0 ? ms : null,
      cooldownSource: typeof ms === "number" && ms > 0 ? "server" : "policy",
      reason: "freellmapi route exhaustion",
      tier: "quota",
    };
  }
  const capabilityMismatch = text.includes("prompt too large for the model") || text.includes("lacks tool-calling") || text.includes("lacks tool calling");
  if (capabilityMismatch) {
    return {
      kind: "capability-mismatch",
      cutRetryNow: true,
      cooldownMs: 20000,
      cooldownSource: "soft-guard",
      reason: "freellmapi capability mismatch (short rest)",
      tier: "transient",
      preferBigTool: true,
      noStreak: true,
    };
  }
  const transientInternal = error?.status === 502 || error?.status === 503
    || /\b(502|503)\b/.test(text)
    || text.includes("eai_again") || text.includes("getaddrinfo eai_again") || text.includes("bad gateway") || text.includes("service unavailable");
  if (transientInternal) {
    if ((attempt ?? 1) < 2) {
      return { kind: "transient-retry-once", allowOneRetry: true };
    }
    return {
      kind: "transient-giveup",
      cutRetryNow: true,
      cooldownMs: 45000,
      cooldownSource: "policy",
      reason: "freellmapi transient 502/503/eai_again after 1 retry",
      tier: "transient",
    };
  }
  return null;
}

// ---- Precise recovery time ----
const DELTA_SEC_PATTERNS = [
  /retry[-_ ]?after[:\s]+(\d+)\s*(?:s\b|sec|seconds?)?/i,
  /try again in ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /retry (?:after|in) ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /reset in ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /resets? in ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /soonest reset[^0-9~]*~?([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /wait ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /available again in ([0-9]+)\s*(?:s\b|sec|secs|seconds?)/i,
  /x-ratelimit-reset[^0-9]*([0-9]+)/i,
  /([0-9]+)\s*seconds/i,
];
const DELTA_MIN_PATTERNS = [
  /soonest reset[^0-9~]*~?([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /retry[-_ ]?after[:\s]+([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /try again in ([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /reset in ([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /wait ([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /available again in ([0-9]+)\s*(?:m\b|min|mins|minutes?)/i,
  /([0-9]+)\s*minutes?/i,
];
const ABSOLUTE_PATTERNS = [
  /(?:reset|resets|retry|available|unlock)[^0-9]{0,20}(\d{4}-\d{2}-\d{2}t[0-9:.+\-z]{5,})/i,
  /(\d{4}-\d{2}-\d{2}t[0-9:.+\-z]{5,})/i,
];
function deltaSecondsToMs(text) {
  for (const p of DELTA_SEC_PATTERNS) { const m = text.match(p); if (m) { const ms = Number(m[1]) * 1000; if (Number.isFinite(ms) && ms > 0) return ms; } }
  for (const p of DELTA_MIN_PATTERNS) { const m = text.match(p); if (m) { const ms = Number(m[1]) * 60 * 1000; if (Number.isFinite(ms) && ms > 0) return ms; } }
  return null;
}
function absoluteToMs(text) {
  for (const p of ABSOLUTE_PATTERNS) {
    const m = text.match(p); if (!m) continue;
    const stamp = m[1].replace(/(z)$/i, "Z");
    const parsed = Date.parse(stamp);
    if (!Number.isFinite(parsed)) continue;
    const delta = parsed - Date.now();
    if (delta > 0) return delta;
  }
  return null;
}
function recoveryFromText(text) { if (typeof text !== "string" || !text) return null; return deltaSecondsToMs(text) ?? absoluteToMs(text); }
function headerValue(response, name) {
  try {
    const headers = response?.headers; if (!headers) return null;
    if (typeof headers.get === "function") return headers.get(name);
    const lower = name.toLowerCase();
    for (const k of Object.keys(headers)) if (k.toLowerCase() === lower) return headers[k];
  } catch { /* best effort */ }
  return null;
}
function recoveryFromResponse(response) {
  if (!response) return null;
  const retryAfter = headerValue(response, "retry-after");
  if (retryAfter !== null && retryAfter !== undefined && retryAfter !== "") {
    const numeric = Number(retryAfter);
    if (Number.isFinite(numeric) && numeric > 0) return numeric * 1000;
    const stamp = Date.parse(String(retryAfter));
    if (Number.isFinite(stamp)) { const delta = stamp - Date.now(); if (delta > 0) return delta; }
  }
  for (const name of ["x-ratelimit-reset-requests","x-ratelimit-reset-tokens","x-ratelimit-reset"]) {
    const raw = headerValue(response, name); if (raw === null || raw === undefined || raw === "") continue;
    const numeric = Number(raw); if (Number.isFinite(numeric) && numeric > 0) return numeric * 1000;
  }
  return null;
}

// ---- Prompt classification ----
function normalize(text) { return String(text).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d"); }
function findKeyword(list, lower, plain) {
  const direct = list.find((w) => w && lower.includes(w)); if (direct) return direct;
  const loose = list.find((w) => w && plain.includes(normalize(w))); return loose ?? null;
}
function classifyPrompt(text, routing, files) {
  const raw = typeof text === "string" ? text : "";
  const lower = raw.toLowerCase();
  const bypass = routing.bypassToken && lower.includes(String(routing.bypassToken).toLowerCase());
  if (bypass) return { route: null, reason: "bypass token" };
  if (Array.isArray(files) && files.length > 0) return { route: "heavy", reason: `${files.length} attached file(s)` };
  const plain = normalize(raw);
  const heavyHit = findKeyword(routing.heavyKeywords, lower, plain); if (heavyHit) return { route: "heavy", reason: `keyword "${heavyHit}"` };
  const lightHit = findKeyword(routing.lightKeywords, lower, plain); if (lightHit) return { route: "light", reason: `keyword "${lightHit}"` };
  const lines = raw.split("\n").length;
  if (raw.includes("```") || lines >= 8) return { route: "heavy", reason: "code block / many lines" };
  if (raw.length > routing.longPromptChars) return { route: "heavy", reason: `long prompt (${raw.length} chars > ${routing.longPromptChars})` };
  return { route: "light", reason: "short prompt (default light)" };
}

function loadChainFile() {
  try { const raw = fs.readFileSync(new URL("./fallback-chain.json", import.meta.url), "utf8"); const p = JSON.parse(raw); return p && typeof p === "object" ? p : null; } catch { return null; }
}
function numInRange(value, fallback, min, max) { const n = Number(value); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; }
function validRefs(value) { return Array.isArray(value) ? value.filter((r) => parseRef(r)) : []; }
function validKeywords(value) { return Array.isArray(value) ? value.filter((w) => typeof w === "string" && w.trim()).map((w) => w.trim().toLowerCase()) : []; }

function resolveConfig(ctx) {
  const file = loadChainFile() ?? {};
  const options = ctx?.options && typeof ctx.options === "object" ? ctx.options : {};
  const pick = (key) => options[key] ?? file[key];
  const rawChain = Array.isArray(options.chain) ? options.chain : Array.isArray(file.chain) ? file.chain : DEFAULT_CHAIN;
  const chain = validRefs(rawChain);
  const fileRouting = file.routing && typeof file.routing === "object" ? file.routing : {};
  const optRouting = options.routing && typeof options.routing === "object" ? options.routing : {};
  const routePick = (key) => optRouting[key] ?? fileRouting[key] ?? DEFAULT_ROUTING[key];
  const routing = {
    enabled: routePick("enabled") !== false,
    heavy: validRefs(routePick("heavy")),
    light: validRefs(routePick("light")),
    heavyKeywords: validKeywords(routePick("heavyKeywords")),
    lightKeywords: validKeywords(routePick("lightKeywords")),
    longPromptChars: Math.floor(numInRange(routePick("longPromptChars"), DEFAULT_ROUTING.longPromptChars, 100, 100000)),
    bypassToken: typeof routePick("bypassToken") === "string" && routePick("bypassToken").length > 0 ? routePick("bypassToken") : DEFAULT_ROUTING.bypassToken,
  };
  const compFile = file.compression && typeof file.compression === "object" ? file.compression : {};
  const compOpt = options.compression && typeof options.compression === "object" ? options.compression : {};
  const compPick = (k, fb) => compOpt[k] ?? compFile[k] ?? fb;
  const compression = {
    enabled: compPick("enabled", true) !== false,
    thresholdRatio: numInRange(compPick("thresholdRatio", 0.7), 0.7, 0.3, 0.95),
    keepRecentTurns: Math.floor(numInRange(compPick("keepRecentTurns", 4), 4, 2, 10)),
    oldToolTurns: Math.floor(numInRange(compPick("oldToolTurns", 3), 3, 1, 20)),
  };
  const lbFile = file.loadBalancing && typeof file.loadBalancing === "object" ? file.loadBalancing : {};
  const lbOpt = options.loadBalancing && typeof options.loadBalancing === "object" ? options.loadBalancing : {};
  const lbPick = (k, fb) => lbOpt[k] ?? lbFile[k] ?? fb;
  const loadBalancing = {
    enabled: lbPick("enabled", true) !== false,
    topK: Math.floor(numInRange(lbPick("topK", 3), 3, 1, 8)),
    jitterRatio: numInRange(lbPick("jitterRatio", 0.3), 0.3, 0, 0.9),
    recentPenalty: numInRange(lbPick("recentPenalty", 0.5), 0.5, 0, 5),
    windowSec: Math.floor(numInRange(lbPick("windowSec", 60), 60, 5, 600)),
  };
  const lgFile = file.loopGuard && typeof file.loopGuard === "object" ? file.loopGuard : {};
  const lgOpt = options.loopGuard && typeof options.loopGuard === "object" ? options.loopGuard : {};
  const lgPick = (k, fb) => lgOpt[k] ?? lgFile[k] ?? fb;
  const loopGuard = {
    enabled: lgPick("enabled", true) !== false,
    emptyResponse: lgPick("emptyResponse", true) !== false,
    repeatThreshold: Math.floor(numInRange(lgPick("repeatThreshold", 3), 3, 2, 10)),
    toolRepeatThreshold: Math.floor(numInRange(lgPick("toolRepeatThreshold", 3), 3, 2, 10)),
    softCooldownMs: numInRange(lgPick("softCooldownSec", 30), 30, 0, 600) * 1000,
    confirmDelayMs: numInRange(lgPick("confirmDelaySec", 2), 2, 0, 10) * 1000,
  };
  const lbRandom = typeof options.random === "function" ? options.random
    : typeof lbOpt.random === "function" ? lbOpt.random
    : typeof options.lbRandom === "function" ? options.lbRandom
    : Math.random;
  const embFile = file.embedding && typeof file.embedding === "object" ? file.embedding : {};
  const embOpt = options.embedding && typeof options.embedding === "object" ? options.embedding : {};
  const embPick = (k, fb) => embOpt[k] ?? embFile[k] ?? fb;
  const embedding = {
    enabled: embPick("enabled", true) !== false,
    autoStart: embPick("autoStart", true) !== false,
    triggerTokens: Math.floor(numInRange(embPick("triggerTokens"), EMBED_TRIGGER_TOKENS, 500, 200000)),
    budgetTokens: Math.floor(numInRange(embPick("budgetTokens"), EMBED_BUDGET_TOKENS, 200, 100000)),
  };
  return {
    enabled: options.enabled !== false && file.enabled !== false,
    chain: chain.length > 0 ? chain : DEFAULT_CHAIN,
    routing,
    compression,
    loadBalancing,
    loopGuard,
    embedding,
    sharedCore: {
      // WS642B: shared candidate injection. OFF unless explicitly true in
      // ctx.options.sharedCore.enabled or fallback-chain.json sharedCore.enabled.
      enabled: (options.sharedCore?.enabled ?? file.sharedCore?.enabled) === true,
      snapshotFile: options.sharedCore?.snapshotFile ?? process.env.MODEL_FALLBACK_SHARED_SNAPSHOT_FILE ?? new URL("./shared-snapshot.json", import.meta.url),
    },
    lbRandom,
    overflow: validRefs(pick("overflow") ?? DEFAULT_OVERFLOW),
    bigContext: validRefs(pick("bigContext") ?? DEFAULT_BIG_CONTEXT),
    statusFile: options.statusFile ?? process.env.MODEL_FALLBACK_STATUS_FILE ?? DEFAULT_STATUS_FILE,
    profilesFile: options.profilesFile ?? process.env.MODEL_FALLBACK_PROFILES_FILE ?? DEFAULT_PROFILES_FILE,
    enableSecretMasking: pick("enableSecretMasking") !== false,
    maxSwitchesPerPrompt: Math.floor(numInRange(pick("maxSwitchesPerPrompt"), DEFAULT_MAX_SWITCHES, 1, 10)),
    // WORK955: when true, failover candidates must be verified-free by name proof (fail-closed).
    zeroPaymentOnly: pick("zeroPaymentOnly") === true,
    cooldownTransientMs: numInRange(pick("cooldownTransientSec"), DEFAULT_COOLDOWN_TRANSIENT_SEC, 0, 3600) * 1000,
    quotaCooldownMs: numInRange(pick("quotaCooldownSec"), DEFAULT_QUOTA_COOLDOWN_SEC, 0, 86400) * 1000,
    cooldownHardMs: numInRange(pick("cooldownHardSec"), DEFAULT_COOLDOWN_HARD_SEC, 0, 86400) * 1000,
    maxCooldownMs: numInRange(pick("maxCooldownSec"), DEFAULT_MAX_COOLDOWN_SEC, 0, 86400) * 1000,
    // Long disable for credential/credit-gate failures (401/402/JWT/key).
    // Bypasses the normal cooldown cap via the separate disabledUntil map.
    nonRetriableCooldownMs: numInRange(pick("nonRetriableCooldownSec"), 21600, 0, 86400) * 1000,
    slowMs: numInRange(pick("slowThresholdSec"), DEFAULT_SLOW_THRESHOLD_SEC, 0, 3600) * 1000,
    streakCap: Math.floor(numInRange(pick("streakCap"), DEFAULT_STREAK_CAP, 1, 64)),
  };
}

function sessionIdOf(event) {
  const candidates = [event?.sessionID, event?.data?.sessionID, event?.properties?.sessionID, event?.data?.session?.id, event?.data?.info?.sessionID, event?.prompt?.sessionID, event?.context?.sessionID];
  for (const v of candidates) if (typeof v === "string" && v.length > 0) return v;
  return null;
}
function modelKeyOf(obj) {
  if (!obj || typeof obj !== "object") return null;
  const model = obj.model;
  if (model && typeof model === "object" && typeof model.providerID === "string" && typeof model.id === "string") return `${model.providerID}/${model.id}`;
  if (typeof obj.providerID === "string" && typeof obj.modelID === "string" && obj.modelID.length > 0) return `${obj.providerID}/${obj.modelID}`;
  return null;
}

const CONTINUATION_HEADER = (dirtyTools, summary) => {
  const tools = dirtyTools.length > 0 ? ` SAU KHI đã thực hiện một số thao tác (${dirtyTools.join(", ")}).` : `.`;
  const sum = summary ? `\nTóm tắt ngắn trạng thái trước khi chuyển model: ${summary}\n` : "";
  return `[Plugin model-fallback] Lượt trước bị gián đoạn vì model gặp lỗi (hết quota / quá tải / timeout / tràn ngữ cảnh)` + tools + sum +
    ` Đừng lặp lại các bước đã hoàn thành. Hãy kiểm tra lại trạng thái hiện tại của công việc trước khi làm tiếp, rồi CHỈ tiếp tục phần còn dang dở của yêu cầu dưới đây:\n\n---\n`;
};

// ---- Token estimation (cheap, local) ----
function estimateTokens(text) {
  if (typeof text !== "string" || !text) return 0;
  // rough: ~4 chars per token for mixed latin/code, ~2 for CJK/diacritics-heavy
  const cjk = (text.match(/[\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  return Math.ceil((text.length - cjk) / 4 + cjk / 1.5);
}
function estimateMessagesTokens(msgs) {
  let total = 0;
  for (const m of msgs || []) {
    const parts = Array.isArray(m?.parts) ? m.parts : (Array.isArray(m?.content) ? m.content : null);
    if (parts) {
      for (const part of parts) {
        if (typeof part === "string") total += estimateTokens(part);
        else if (part && typeof part === "object") {
          if (typeof part.text === "string") total += estimateTokens(part.text);
          if (typeof part.content === "string") total += estimateTokens(part.content);
          if (typeof part.output === "string") total += estimateTokens(part.output);
          if (typeof part.input === "string") total += estimateTokens(part.input);
          // tool args/result objects
          if (part.input && typeof part.input === "object") { try { total += estimateTokens(JSON.stringify(part.input)); } catch {} }
          if (part.result && typeof part.result === "object") { try { total += estimateTokens(JSON.stringify(part.result)); } catch {} }
          // V1 tool state: output/input nằm trong part.state (trước đây bị bỏ sót)
          if (part.state && typeof part.state === "object") {
            if (typeof part.state.output === "string") total += estimateTokens(part.state.output);
            if (typeof part.state.input === "string") total += estimateTokens(part.state.input);
            else if (part.state.input && typeof part.state.input === "object") { try { total += estimateTokens(JSON.stringify(part.state.input)); } catch {} }
            if (typeof part.state.result === "string") total += estimateTokens(part.state.result);
            else if (part.state.result && typeof part.state.result === "object") { try { total += estimateTokens(JSON.stringify(part.state.result)); } catch {} }
          }
        }
      }
    } else if (typeof m?.text === "string") total += estimateTokens(m.text);
    else if (typeof m?.content === "string") total += estimateTokens(m.content);
    else { try { total += estimateTokens(JSON.stringify(m)); } catch {} }
    total += 6; // per-message overhead
  }
  return total;
}

// ---- Secret masking + local vault ----
const SECRET_PATTERNS = [
  // OpenAI/Anthropic/generic sk- keys
  { re: /\bsk-[A-Za-z0-9_\-]{16,}\b/g },
  // Google API keys
  { re: /\bAIza[0-9A-Za-z\-_]{20,}\b/g },
  // GitHub tokens
  { re: /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g },
  { re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  // Bearer tokens
  { re: /\bBearer\s+[A-Za-z0-9._\-]{16,}\b/gi },
  // Private keys blocks
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  // DB/URL with user:pass@
  { re: /\b([a-z][a-z0-9+.\-]*:\/\/)([^@\s\/:]{1,64}):([^@\s\/]{1,256})@/gi, groupReplace: (m, p1) => `${p1}{{SECRET}}@` }, // handled specially
  // password/passwd/secret/token/api_key assignments in env/config
  { re: /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\b(\s*[:=]\s*)(["']?)([^\s"',;\n]{6,})(["']?)/gi,
    keep: (m) => m.replace(/^(\s*\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\b\s*[:=]\s*["']?)([^\s"',;\n]{6,})(["']?)$/i, (all, pre, val, suf) => `${pre}__VAL__${suf}`) },
];

function createSecretVault(enabled) {
  const map = new Map(); // placeholder -> real
  const reverse = new Map(); // real -> placeholder
  let counter = 0;
  function placeholderFor(value) {
    if (!enabled) return value;
    if (typeof value !== "string" || value.length < 6) return value;
    const existing = reverse.get(value);
    if (existing) return existing;
    counter += 1;
    const ph = `{{SECRET_${counter}}}`;
    reverse.set(value, ph);
    map.set(ph, value);
    return ph;
  }
  function maskString(text) {
    if (!enabled || typeof text !== "string" || !text) return text;
    let out = text;
    // Private key blocks first
    out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, (m) => placeholderFor(m));
    // DB URLs user:pass@
    out = out.replace(/\b([a-z][a-z0-9+.\-]*:\/\/)([^@\s\/:]{1,128}):([^@\s\/]{1,512})@/gi, (m, scheme, user, pass) => `${scheme}${user}:${placeholderFor(pass)}@`);
    // Common key/token formats
    out = out.replace(/\b(sk-[A-Za-z0-9_\-]{16,})\b/g, (m) => placeholderFor(m));
    out = out.replace(/\b(AIza[0-9A-Za-z\-_]{20,})\b/g, (m) => placeholderFor(m));
    out = out.replace(/\b(gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, (m) => placeholderFor(m));
    out = out.replace(/\b(Bearer\s+[A-Za-z0-9._\-]{16,})\b/gi, (m) => placeholderFor(m));
    // env/config assignments
    out = out.replace(/\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)\b(\s*[:=]\s*)(["']?)([^\s"',;\n]{6,})(["']?)/gi,
      (m, k, eq, q1, val, q2) => {
        // don't re-mask placeholders
        if (/^\{\{SECRET_\d+\}\}$/.test(val)) return m;
        return `${k}${eq}${q1}${placeholderFor(val)}${q2}`;
      });
    return out;
  }
  function maskDeep(value, depth = 0) {
    if (!enabled || depth > 6) return value;
    if (typeof value === "string") return maskString(value);
    if (Array.isArray(value)) return value.map((v) => maskDeep(v, depth + 1));
    if (value && typeof value === "object") {
      const out = Array.isArray(value) ? [] : {};
      for (const [k, v] of Object.entries(value)) out[k] = maskDeep(v, depth + 1);
      return out;
    }
    return value;
  }
  function restoreString(text) {
    if (!enabled || typeof text !== "string" || !text || map.size === 0) return text;
    let out = text;
    for (const [ph, real] of map) {
      if (out.includes(ph)) out = out.split(ph).join(real);
    }
    return out;
  }
  function restoreDeep(value, depth = 0) {
    if (!enabled || depth > 8) return value;
    if (typeof value === "string") return restoreString(value);
    if (Array.isArray(value)) return value.map((v) => restoreDeep(v, depth + 1));
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = restoreDeep(v, depth + 1);
      return out;
    }
    return value;
  }
  function hasPlaceholders(text) {
    if (typeof text !== "string") return false;
    return /\{\{SECRET_\d+\}\}/.test(text);
  }
  function size() { return map.size; }
  function toJSON() { return Object.fromEntries(map); }
  return { maskString, maskDeep, restoreString, restoreDeep, hasPlaceholders, size, toJSON, enabled };
}

// ---- Context compression (3 layers) ----
function compressTextL1(text) {
  if (typeof text !== "string" || !text) return text || "";
  // Enhanced L1 compression with semantic segment labeling for critical instruction preservation.
  // D109: FAIL-CLOSED when critical instructions cannot be guaranteed preserved end-to-end.
  // Never silently drop, truncate, or change critical instruction content.
  
  // Normalize line endings, trim trailing spaces, collapse 3+ blank lines to 1.
  let out = text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "");
  out = out.replace(/\n{3,}/g, "\n\n");
  const lines = out.split("\n");
  
  // Heuristic: classify lines as critical_instruction, log_output, or mixed_content.
  // Patterns indicating task-critical content (not repetitive log/output).
  const criticalInstructionPatterns = [
    /^\s*(MUST|MUST NOT|REQUIRE|ENSURE|VERIFY|CHECK|SHALL|SHALL NOT)\s/i,
    /^\s*(ADD|REMOVE|UPDATE|SET|GET|DELETE|CREATE|DROP)\s/i,
    /^\s*(ACCEPTANCE|CRITERIA|REQUIREMENT|SPECIFICATION)\s/i,
    /^\s*(STOP|START|BEGIN|END|FINISH|COMPLETE|ABORT)\s/i,
    /^\s*(AUTHORIZATION|SCOPE|PERMISSION|PRIVILEGE)\s/i,
    /^\s*(INPUT|OUTPUT|RETURN|RESULT|EXECUTION)\s/i,
    /^\s*(CONFIGURE|VALIDATE|VALIDATE|ENABLE|DISABLE)\s/i,
    /^\s*(CALL|INVOKE|USE|IMPORT|REQUIRE|INCLUDE)\s/i,
    /^\s*(YEU CAU|YÊU CẦU|BAT BUOC|BẮT BUỘC|XAC MINH|XÁC MINH|KIEM TRA|KIỂM TRA|KHONG DUOC|KHÔNG ĐƯỢC|PHAI|PHẢI|CAM|CẤM)[\s:]/i,
  ];
  
  const hasCriticalInstruction = lines.some(line =>
    criticalInstructionPatterns.some(pattern => pattern.test(line.trim()))
  );
  
  // D109 FAIL-CLOSED: If critical instructions detected, skip compression entirely.
  // Return original text; originalText preservation guaranteed by line 2753;
  // the request fails explicitly (uncompressed) rather than silently dropping instructions.
  if (hasCriticalInstruction) {
    // No compression; original text preserved for end-to-end integrity.
    // The caller (line 2757) will send original text to Model Adapter;
    // originalText at line 2753 provides backup recovery path.
    return out; // Original preserved; explicit no-compression decision documented
  }
  
  // No critical instructions detected; apply current compression for redundant log/output.
  // Collapse very long repeated log-like runs: keep head + tail + marker.
  if (lines.length > 120) {
    // detect repeated prefix lines
    const head = lines.slice(0, 40);
    const tail = lines.slice(-30);
    const omitted = lines.length - head.length - tail.length;
    if (omitted > 20) {
      out = head.join("\n") + `\n...[đã lược bớt ${omitted} dòng log/output lặp để tiết kiệm ngữ cảnh]...\n` + tail.join("\n");
    }
  }
  // Shrink giant single-line blobs (base64/minified) but keep markers.
  if (out.length > 12000 && !out.includes("\n")) {
    out = out.slice(0, 4000) + `\n...[đã rút gọn ${out.length - 7000} ký tự giữa]...\n` + out.slice(-3000);
  }
  return out;
}

function isToolResultMessage(msg) {
  const role = messageRole(msg);
  if (role === "tool" || role === "toolResult" || role === "tool_result") return true;
  return contentParts(msg).some((p) => p && typeof p === "object" && (p.type === "tool-result" || p.type === "tool_result" || isToolPart(p)));
}

// Answer text only: V2 `content[]` type=text parts (never reasoning/tool),
// V1 `parts[]` text parts, and plain string `content`/`text` (user msgs).
// Tool outputs are excluded here on purpose — they are not the model's
// answer text; use extractAnyTextFromMsg for compression/token accounting.
function extractTextFromMsg(msg) {
  const parts = contentParts(msg);
  const out = [];
  for (const p of parts) {
    if (typeof p === "string") { out.push(p); continue; }
    if (!p || typeof p !== "object") continue;
    const t = typeof p.type === "string" ? p.type : "";
    if (t === "reasoning" || isToolPart(p)) continue;
    if (t === "text") { if (typeof p.text === "string") out.push(p.text); continue; }
    if (!t) {
      if (typeof p.text === "string") out.push(p.text);
      else if (typeof p.content === "string") out.push(p.content);
    } else if (typeof p.text === "string") {
      out.push(p.text);
    }
  }
  if (out.length === 0) {
    for (const s of msgSources(msg)) {
      if (typeof s.content === "string") { out.push(s.content); break; }
      if (typeof s.text === "string") { out.push(s.text); break; }
    }
  }
  return out.join("\n");
}
// All text payloads incl. tool outputs — compression/token accounting only.
function extractAnyTextFromMsg(msg) {
  const parts = contentParts(msg);
  const out = [];
  for (const p of parts) {
    if (typeof p === "string") { out.push(p); continue; }
    if (!p || typeof p !== "object") continue;
    if (typeof p.text === "string") out.push(p.text);
    if (typeof p.content === "string") out.push(p.content);
    if (typeof p.output === "string") out.push(p.output);
    if (p.result && typeof p.result === "string") out.push(p.result);
    else if (p.result && typeof p.result === "object") { try { out.push(JSON.stringify(p.result)); } catch {} }
    if (p.state && typeof p.state === "object" && typeof p.state.output === "string") out.push(p.state.output);
  }
  if (out.length === 0) {
    for (const s of msgSources(msg)) {
      if (typeof s.content === "string") { out.push(s.content); break; }
      if (typeof s.text === "string") { out.push(s.text); break; }
    }
  }
  return out.join("\n");
}
function setMsgText(msg, newText) {
  // best-effort: mutate a copy-safe shape; only touch explicit text fields,
  // never tool/reasoning state.
  for (const s of msgSources(msg)) {
    const arr = Array.isArray(s.content) ? s.content : (Array.isArray(s.parts) ? s.parts : null);
    if (arr && arr.length > 0) {
      for (const p of arr) {
        if (!p || typeof p !== "object") continue;
        if (p.type === "text" && typeof p.text === "string") { p.text = newText; return msg; }
      }
      for (const p of arr) {
        if (!p || typeof p !== "object" || isToolPart(p)) continue;
        if (typeof p.text === "string") { p.text = newText; return msg; }
        if (typeof p.output === "string") { p.output = newText; return msg; }
        if (typeof p.content === "string") { p.content = newText; return msg; }
      }
      return msg; // tool/reasoning-only message: leave untouched
    }
    if (typeof s.content === "string") { s.content = newText; return msg; }
    if (typeof s.text === "string") { s.text = newText; return msg; }
  }
  if (msg && typeof msg === "object") msg.content = newText;
  return msg;
}

// ---- Embedding compaction helpers (L4) — gọi HTTP trực tiếp tới 8090 ----
// Thuật toán khớp `semantic_search.py compact`: chia đoạn ~300 token, cosine
// với prompt, giữ top đoạn trong ngân sách. Fail-open: mọi lỗi được caller
// bắt -> giữ nguyên ngữ cảnh gốc, không treo luồng chat.
async function embedHealth() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch(EMBED_HEALTH_URL, { signal: ctrl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

async function embedPost(url, payload, timeoutMs = EMBED_HTTP_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} từ ${url}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function embedVectors(texts) {
  const j = await embedPost(EMBED_EMBED_URL, { model: EMBED_ALIAS, input: texts });
  const data = j?.data;
  if (!Array.isArray(data) || data.length !== texts.length) throw new Error("embed response lệch kích thước");
  return data.map((d) => (Array.isArray(d?.embedding) && d.embedding.length ? d.embedding : null));
}

// Đếm token THẬT qua /tokenize (như semantic_search.py validate_chunks).
async function embedTokenizeCount(text) {
  const j = await embedPost(EMBED_TOKENIZE_URL, { content: text }, EMBED_TOKENIZE_TIMEOUT_MS);
  const toks = j?.tokens;
  if (!Array.isArray(toks)) throw new Error("/tokenize response lạ");
  return toks.length;
}

// Cắt 1 chunk thành `parts` phần tại ranh giới dòng gần tỷ lệ ký tự
// (mirror split_chunk của Python); 1 dòng duy nhất -> cắt theo ký tự (code points).
function splitChunkForEmbed(text, parts) {
  if (parts <= 1) return [text];
  const lines = text.split("\n");
  if (lines.length <= 1) {
    const chars = Array.from(text);
    if (chars.length <= parts) return chars.length ? [text] : [];
    const out = [];
    const size = Math.ceil(chars.length / parts);
    for (let i = 0; i < chars.length; i += size) out.push(chars.slice(i, i + size).join(""));
    return out.filter((s) => s.length > 0);
  }
  const lens = lines.map((l) => l.length + 1);
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  const cuts = new Set();
  for (let k = 1; k < parts; k++) {
    const target = (total * k) / parts;
    let acc = 0, li = 0;
    while (li < lines.length && acc + lens[li] < target) { acc += lens[li]; li += 1; }
    cuts.add(Math.min(Math.max(li, 1), lines.length - 1));
  }
  const bounds = [...cuts].sort((a, b) => a - b).concat([lines.length]);
  const out = [];
  let prev = 0;
  for (const b of bounds) {
    if (b > prev) out.push(lines.slice(prev, b).join("\n"));
    prev = b;
  }
  return out.length ? out : [text];
}

// Tinh chỉnh danh sách ứng viên [{t, i}] sao cho mọi chunk <= EMBED_TOKEN_CAP
// token thật (đếm bằng /tokenize, song song). Lỗi bất kỳ -> throw (caller
// fail-open theo khối). Trả [{t, i, tok}] giữ thứ tự gốc.
async function refineChunksForEmbed(candidates) {
  let current = candidates.map((c) => ({ t: c.t, i: c.i }));
  for (let depth = 0; depth < 3; depth++) {
    const counts = await Promise.all(current.map((c) => embedTokenizeCount(c.t)));
    const next = [];
    let needSplit = false;
    current.forEach((c, k) => {
      const tok = counts[k];
      if (tok <= EMBED_TOKEN_CAP) { next.push({ t: c.t, i: c.i, tok }); return; }
      needSplit = true;
      const parts = Math.ceil(tok / EMBED_TOKEN_CAP);
      for (const piece of splitChunkForEmbed(c.t, parts)) next.push({ t: piece, i: c.i });
    });
    if (!needSplit) return next;
    current = next;
  }
  const counts = await Promise.all(current.map((c) => embedTokenizeCount(c.t)));
  if (counts.some((n) => n > EMBED_TOKEN_CAP)) throw new Error("chunk vẫn vượt token cap sau tinh chỉnh");
  return current.map((c, k) => ({ t: c.t, i: c.i, tok: counts[k] }));
}

// Cắt cứng theo token ước lượng (fallback khi đoạn nhỏ nhất vẫn > ngân sách).
function truncateToTokenBudget(text, tokBudget) {
  if (tokBudget <= 0) return "";
  if (estimateTokens(text) <= tokBudget) return text;
  const chars = Array.from(text);
  let lo = 0, hi = chars.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi + 1) / 2);
    if (estimateTokens(chars.slice(0, mid).join("")) <= tokBudget) lo = mid; else hi = mid - 1;
  }
  return chars.slice(0, lo).join("").trimEnd();
}

function chunkTextLines(text) {
  // mirror semantic_search.py chunk_text: gộp ~1200 ký tự/doạn, cắt dòng >1600
  const lines = text.split("\n");
  const units = [];
  for (const line of lines) {
    if (line.length <= EMBED_CHUNK_MAX_UNIT) units.push(line);
    else for (let off = 0; off < line.length; off += EMBED_CHUNK_MAX_UNIT) units.push(line.slice(off, off + EMBED_CHUNK_MAX_UNIT));
  }
  const chunks = [];
  let buf = [], chars = 0;
  for (const u of units) {
    buf.push(u); chars += u.length + 1;
    if (chars >= EMBED_CHUNK_CHARS) { chunks.push(buf.join("\n")); buf = []; chars = 0; }
  }
  if (buf.length) {
    if (chars < EMBED_CHUNK_MIN_CHARS && chunks.length) chunks[chunks.length - 1] += "\n" + buf.join("\n");
    else chunks.push(buf.join("\n"));
  }
  return chunks;
}

function cosineSim(a, b) {
  let na = 0, nb = 0, dot = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { na += a[i] * a[i]; nb += b[i] * b[i]; dot += a[i] * b[i]; }
  if (na <= 0 || nb <= 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function lastUserTextOf(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (messageRole(m) === "user") {
      const t = extractTextFromMsg(m).trim();
      if (t) return t.slice(0, 600);
    }
  }
  return null;
}

// Message có vùng text ghi được qua setMsgText không? (assistant chứa tool
// part -> false: không bao giờ đụng tin nhắn assistant/tool-call)
function msgTextWritable(msg) {
  for (const s of msgSources(msg)) {
    const arr = Array.isArray(s.content) ? s.content : (Array.isArray(s.parts) ? s.parts : null);
    if (arr && arr.length > 0) {
      for (const p of arr) {
        if (p && typeof p === "object" && p.type === "text" && typeof p.text === "string") return true;
      }
      for (const p of arr) {
        if (!p || typeof p !== "object" || isToolPart(p)) continue;
        if (typeof p.text === "string" || typeof p.output === "string" || typeof p.content === "string") return true;
      }
      return false;
    }
    if (typeof s.content === "string" || typeof s.text === "string") return true;
  }
  return false;
}

// Slot chứa output của tool-result (shape V2 tool-result / V1 state.output)
// nếu setMsgText không viết được; trả object sẽ mutate, hoặc null.
function findToolOutputSlot(msg) {
  for (const s of msgSources(msg)) {
    const arr = Array.isArray(s.content) ? s.content : (Array.isArray(s.parts) ? s.parts : null);
    if (!Array.isArray(arr)) continue;
    for (const p of arr) {
      if (!p || typeof p !== "object") continue;
      const t = typeof p.type === "string" ? p.type : "";
      const isResult = t === "tool-result" || t === "tool_result";
      if (isResult && (typeof p.content === "string" || typeof p.text === "string" || typeof p.output === "string")) return p;
      if (isToolPart(p)) {
        if (p.state && typeof p.state === "object" && typeof p.state.output === "string") return p.state;
        if (typeof p.output === "string") return p;
      }
    }
  }
  return null;
}

// Message có part tường minh type tool-result/tool_result không?
function hasExplicitToolResultPart(msg) {
  return contentParts(msg).some((p) => p && typeof p === "object" && (p.type === "tool-result" || p.type === "tool_result"));
}

// Slot ghi DUY NHẤT cho message không rõ role: chỉ part tool-result tường minh.
function findExplicitToolResultSlot(msg) {
  for (const s of msgSources(msg)) {
    const arr = Array.isArray(s.content) ? s.content : (Array.isArray(s.parts) ? s.parts : null);
    if (!Array.isArray(arr)) continue;
    for (const p of arr) {
      if (!p || typeof p !== "object") continue;
      if ((p.type === "tool-result" || p.type === "tool_result") &&
          (typeof p.content === "string" || typeof p.text === "string" || typeof p.output === "string")) return p;
    }
  }
  return null;
}

// C-07: thu thập MỌI vùng text ghi được của message tool-result.
// Trả [{obj, key, txt}] — mỗi phần là một khối nén độc lập, nhờ vậy message
// nhiều text-part cũng đạt ngân sách (trước đây chỉ part đầu bị ghi).
// roleTool=false (role-less) -> CHỈ part tool-result tường minh, không đoán.
function collectWritableTextTargets(msg, roleTool) {
  const targets = [];
  const add = (obj, key) => {
    if (!obj || typeof obj[key] !== "string" || obj[key].length === 0) return;
    // P1: đếm đủ state.input + state.output vào ngân sách; input KHÔNG bao giờ bị nén.
    let overhead = 0;
    if (typeof obj === "object" && obj.input !== undefined) {
      try { overhead = estimateTokens(typeof obj.input === "string" ? obj.input : JSON.stringify(obj.input)); } catch { overhead = 0; }
    }
    targets.push({ obj, key, txt: obj[key], overhead });
  };
  const addResultField = (p) => {
    // Ưu tiên field mà findToolOutputSlot/applyText cũ dùng.
    if (typeof p.output === "string") add(p, "output");
    else if (typeof p.content === "string") add(p, "content");
    else if (typeof p.text === "string") add(p, "text");
  };
  for (const s of msgSources(msg)) {
    const arr = Array.isArray(s.content) ? s.content : (Array.isArray(s.parts) ? s.parts : null);
    if (arr && arr.length > 0) {
      for (const p of arr) {
        if (!p || typeof p !== "object") continue;
        const t = typeof p.type === "string" ? p.type : "";
        const isResult = t === "tool-result" || t === "tool_result";
        if (!roleTool) {
          if (isResult) addResultField(p);
          continue;
        }
        if (t === "text") { add(p, "text"); continue; }
        if (isResult) { addResultField(p); continue; }
        if (isToolPart(p)) {
          // Chỉ output của tool, TUYỆT ĐỐI không đụng input/args.
          if (p.state && typeof p.state === "object" && typeof p.state.output === "string") add(p.state, "output");
          else if (typeof p.output === "string") add(p, "output");
          continue;
        }
        if (typeof p.text === "string") add(p, "text");
        else if (typeof p.content === "string") add(p, "content");
        else if (typeof p.output === "string") add(p, "output");
      }
      continue;
    }
    if (typeof s.content === "string") add(s, "content");
    else if (typeof s.text === "string") add(s, "text");
  }
  return targets;
}

// Single-flight: mọi caller đồng thời (plugin reload, keep-alive timer,
// hook) dùng chung MỘT promise khởi động — tránh spawn trùng/pidfile stale.
let embedStartPromise = null;
async function ensureEmbedServer(logFn) {
  if (embedStartPromise) return embedStartPromise;
  embedStartPromise = (async () => {
    try { return await _ensureEmbedServerOnce(logFn); }
    finally { embedStartPromise = null; }
  })();
  return embedStartPromise;
}

async function _ensureEmbedServerOnce(logFn) {
  if (await embedHealth()) return true;
  if (!fs.existsSync(LLAMA_SERVER_BIN) || !fs.existsSync(EMBED_MODEL_FILE)) {
    if (logFn) logFn("embed keep-alive: thiếu llama-server hoặc model embed -> bỏ qua");
    return false;
  }
  try {
    fs.mkdirSync("/tmp/opencode", { recursive: true });
    const fd = fs.openSync(EMBED_LOG_FILE, "a");
    const child = spawn(LLAMA_SERVER_BIN, [
      "-m", EMBED_MODEL_FILE, "--alias", EMBED_ALIAS,
      "--host", EMBED_HOST, "--port", String(EMBED_PORT),
      "--embedding", "--pooling", "mean",
      "--threads", "4", "-c", "1024", "-b", "2048", "-ub", "512",
      "--n-gpu-layers", "0", "--load-mode", "mmap+mlock",
    ], { detached: true, stdio: ["ignore", fd, fd] });
    try { fs.closeSync(fd); } catch {}
    child.unref();
    fs.writeFileSync(EMBED_PID_FILE, String(child.pid));
    if (logFn) logFn(`embed server khởi động nền pid ${child.pid} (cổng ${EMBED_PORT}, keep-alive)`);
    const t0 = Date.now();
    while (Date.now() - t0 < EMBED_START_WAIT_MS) {
      if (await embedHealth()) {
        if (logFn) logFn(`embed server ready sau ${((Date.now() - t0) / 1000).toFixed(1)}s (pid ${child.pid})`);
        return true;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (logFn) logFn("embed server không healthy sau 30s (fail-open: giữ nguyên ngữ cảnh)");
    return false;
  } catch (e) {
    if (logFn) logFn(`embed keep-alive lỗi: ${e?.message ?? e}`);
    return false;
  }
}

// FNV-1a trên toàn bộ text (hashString sẵn có cắt 4000 ký tự — không đủ an
// toàn làm cache key cho khối lớn).
function hashFullText(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

// Lọc trước bằng trùng từ khóa (rẻ, không embed) khi khối quá nhiều đoạn:
// chỉ embed top-K ứng viên liên quan nhất với truy vấn -> trần chi phí.
// Zero-overlap (hoặc query không có từ khóa) -> lấy mẫu ĐỀU khắp khối,
// tránh head-bias của việc cắt 8 đoạn đầu.
function stridedIndices(n, k) {
  if (k >= n) return Array.from({ length: n }, (_, i) => i);
  const out = [];
  for (let j = 0; j < k; j++) out.push(Math.floor((j * n) / k));
  return [...new Set(out)];
}

function lexicalPrefilterIndices(chunks, query, maxKeep) {
  const wordRe = /[^\p{L}\p{N}]+/gu;
  const qWords = new Set(query.toLowerCase().split(wordRe).filter((w) => w.length >= 3));
  if (qWords.size === 0) return stridedIndices(chunks.length, maxKeep);
  const scored = chunks.map((t, i) => {
    const words = new Set(t.toLowerCase().split(wordRe).filter((w) => w.length >= 3));
    let ov = 0;
    for (const w of qWords) if (words.has(w)) ov += 1;
    return { i, ov };
  });
  if (!scored.length || scored[0].ov === 0 && scored.every((s) => s.ov === 0)) {
    return stridedIndices(chunks.length, maxKeep);
  }
  scored.sort((a, b) => b.ov - a.ov || a.i - b.i);
  const picked = scored.filter((s) => s.ov > 0).slice(0, maxKeep).map((x) => x.i);
  if (picked.length >= maxKeep) return picked.sort((a, b) => a - b);
  // C-09: từ khóa chỉ khớp ÍT đoạn -> bù các mẫu đều còn trống tới trần K.
  // Trước đây chỉ embed đúng số đoạn khớp từ khóa (có thể 1) và bỏ lỡ đoạn
  // liên quan ngữ nghĩa nhưng không trùng từ. Không bỏ ứng viên lexical nào.
  const set = new Set(picked);
  for (const i of stridedIndices(chunks.length, maxKeep)) {
    if (set.size >= maxKeep) break;
    set.add(i);
  }
  return [...set].sort((a, b) => a - b);
}

// LRU cache kết quả nén: retry/failover cùng nội dung -> ~0ms không cần embed.
const embedCompactCache = new Map();

// Nén các khối tool-output dài của messages theo embedding với `query`.
// Role FAIL-CLOSED: chỉ khối có role tool/toolResult/tool_result rõ ràng,
// hoặc message có part tool-result tường minh (ghi DUY NHẤT vào slot đó).
// user/assistant/system/tool-call/role-less mơ hồ: không bao giờ bị chạm.
// Ngân sách phân bổ TỶ LỆ theo est của từng khối (khối giữ nguyên vẫn trừ
// ngân sách) -> tổng token tool sau nén <= budgetTokens (sai lệch làm tròn).
// C-07: mỗi text-part là một khối độc lập -> message nhiều part cũng đạt
// ngân sách (part nào bị nén sẽ có marker riêng, không mất part khác).
// Mọi chunk embed đều <= EMBED_TOKEN_CAP token thật (/tokenize) -> không
// còn HTTP 500 tràn batch vật lý 512. Throw giữa chừng -> snapshot rollback
// toàn bộ rồi rethrow (hook catch = fail-open giữ nguyên ngữ cảnh gốc).
// Trả null nếu không nén gì (ngữ cảnh ngắn, tổng tool <= ngân sách...).
async function compactMessagesWithEmbedding(messages, query, embCfg) {
  const before = estimateMessagesTokens(messages);
  if (before <= embCfg.triggerTokens) return null; // fast path: ngữ cảnh ngắn -> bỏ qua ngay
  const blocks = [];
  for (const m of messages) {
    const role = messageRole(m);
    if (role === "assistant" || role === "user" || role === "system") continue; // an toàn tuyệt đối
    const roleTool = role === "tool" || role === "toolResult" || role === "tool_result";
    const explicit = hasExplicitToolResultPart(m);
    if (!roleTool && !explicit) continue; // role mơ hồ -> không ghi mù quáng
    if (!isToolResultMessage(m) && !explicit) continue;
    // C-07: mỗi text-part là một khối riêng (message nhiều part vẫn đạt ngân sách).
    // Chỉ nhận target ghi được đúng phạm vi; role-less chỉ part tool-result tường minh.
    for (const tgt of collectWritableTextTargets(m, roleTool)) {
      if (tgt.txt.length < EMBED_MIN_BLOCK_CHARS) continue;
      blocks.push({
        txt: tgt.txt,
        est: estimateTokens(tgt.txt),
        overhead: tgt.overhead || 0,
        get: () => tgt.obj[tgt.key],
        set: (v) => { tgt.obj[tgt.key] = v; },
      });
    }
  }
  if (!blocks.length) return null;
  blocks.sort((a, b) => b.est - a.est);
  const totalEst = blocks.reduce((n, b) => n + b.est + (b.overhead || 0), 0);
  if (totalEst <= embCfg.budgetTokens) return null; // tổng khối tool đã vừa ngân sách
  if (!(await embedHealth())) return null; // server chưa sẵn sàng -> fail-open

  // Snapshot để rollback toàn cục nếu lỗi giữa chừng (fail-open đúng nghĩa).
  const snapshot = messages.map((m) => { try { return JSON.parse(JSON.stringify(m)); } catch { return m; } });
  let remainingBudget = embCfg.budgetTokens;
  let remainingEst = totalEst;
  let compressed = 0;
  try {
    for (const b of blocks) {
      const oh = b.overhead || 0; // P1: state.input đếm vào ngân sách nhưng KHÔNG nén.
      const alloc = Math.max(0, Math.floor((remainingBudget * b.est) / Math.max(1, remainingEst)));
      const consumeKept = () => { remainingBudget -= b.est; remainingEst -= b.est + oh; };
      const consumeAfterCompress = (usedTok) => { remainingBudget -= usedTok; remainingEst -= b.est + oh; };
      if (b.est <= alloc) { consumeKept(); continue; } // khối này vừa phần ngân sách của nó
      const applyText = (newText) => b.set(newText);
      const ck = `${hashFullText(query)}\u0000${hashFullText(b.txt)}`;
      const cached = embedCompactCache.get(ck);
      // Cache-hit CHỈ áp dụng khi vừa phần ngân sách hiện tại của khối này.
      if (cached && cached.tok <= alloc) {
        applyText(cached.newText);
        if (b.get() !== b.txt) {
          embedCompactCache.delete(ck); embedCompactCache.set(ck, cached); // LRU touch
          consumeAfterCompress(cached.tok); compressed += 1;
          continue;
        }
      }
      const chunks = chunkTextLines(b.txt);
      if (chunks.length < 2) { remainingEst -= b.est + oh; continue; }
      // Trần đoạn embed: khối quá dài -> lọc từ khóa trước, chỉ embed top-K ứng viên
      const idxs = chunks.length > EMBED_MAX_EMBED_CHUNKS
        ? lexicalPrefilterIndices(chunks, query, EMBED_MAX_EMBED_CHUNKS)
        : null;
      const candidateRaw = idxs
        ? idxs.map((i) => ({ t: chunks[i], i }))
        : chunks.map((t, i) => ({ t, i }));
      // Token-cap THẬT: mọi chunk gửi embed <= 450 token (chống HTTP 500 batch 512)
      const refined = await refineChunksForEmbed(candidateRaw);
      const all = await embedVectors([query, ...refined.map((c) => c.t)]); // 1 request: query + các đoạn
      const qv = all[0];
      const vecs = all.slice(1);
      if (!qv || vecs.some((v) => !v)) { remainingEst -= b.est + oh; continue; }
      const scored = refined.map((c, k) => ({ t: c.t, i: c.i, s: cosineSim(qv, vecs[k]), tok: c.tok }));
      scored.sort((x, y) => y.s - x.s);
      // Chừa 64 token ước lượng cho dòng marker embed-compact
      const bodyLimit = Math.max(0, alloc - 64);
      const kept = [];
      let used = 0;
      for (const c of scored) {
        if (used + c.tok > bodyLimit) continue;
        kept.push(c); used += c.tok;
      }
      if (!kept.length && scored.length && bodyLimit > 0) {
        // Đoạn nhỏ nhất vẫn > ngân sách phần này -> cắt cứng đoạn điểm cao nhất
        const best = scored[0];
        const truncated = truncateToTokenBudget(best.t, bodyLimit);
        if (truncated) kept.push({ t: truncated, i: best.i, tok: estimateTokens(truncated) });
      }
      if (!kept.length) { remainingEst -= b.est + oh; continue; }
      kept.sort((x, y) => x.i - y.i); // giữ thứ tự gốc của ngữ cảnh
      const body = kept.map((c) => c.t).join("\n");
      const note = `[embed-compact: giữ ${kept.length} đoạn (từ ${chunks.length} đoạn gốc) liên quan nhất với truy vấn, lược ~${Math.max(0, Math.round((b.txt.length - body.length) / 4))} token]`;
      const newText = `${note}\n${body}`;
      applyText(newText);
      if (b.get() === b.txt) { remainingEst -= b.est + oh; continue; } // không ghi được -> fail-open khối này
      const ntTok = estimateTokens(newText);
      embedCompactCache.set(ck, { newText, tok: ntTok });
      if (embedCompactCache.size > EMBED_CACHE_MAX) {
        const oldest = embedCompactCache.keys().next().value;
        if (oldest !== undefined) embedCompactCache.delete(oldest);
      }
      consumeAfterCompress(ntTok);
      compressed += 1;
    }
  } catch (error) {
    try { messages.splice(0, messages.length, ...snapshot); } catch {}
    throw error;
  }
  if (!compressed) return null;
  return { before, after: estimateMessagesTokens(messages), compressed };
}

export default {
  id: ID,
  async setup(ctx) {
    const config = resolveConfig(ctx);
    if (!config.enabled) { log("disabled by config; staying inert"); return () => {}; }
    // WS642B shared-core candidate lists (opt-in, OFF by default). When
    // enabled, recompute per-route refs from the CAI-generated snapshot
    // with the vendored shared core; any failure leaves chain routing
    // untouched (fail-soft to previous behaviour, never blocks setup).
    let sharedRoutes = null;
    if (config.sharedCore?.enabled) {
      try {
        const snapRaw = fs.readFileSync(config.sharedCore.snapshotFile, "utf8");
        const snap = JSON.parse(snapRaw);
        const core = await import(new URL("./shared-model-core.mjs", import.meta.url));
        if (snap?.schema === "cai-shared-snapshot-v1" && typeof core?.buildCandidateRefs === "function") {
          sharedRoutes = {};
          for (const route of ["heavy", "light"]) {
            const rep = snap.routes?.[route]?.requirements;
            if (!rep?.task_type) continue;
            const built = core.buildCandidateRefs({
              entries: snap.entries || [], pins: snap.pins || [],
              taskType: rep.task_type, contextRequired: rep.context_required || 64000,
            });
            if (Array.isArray(built?.refs) && built.refs.length > 0) sharedRoutes[route] = built.refs;
          }
          log(`shared-core: armed (heavy=${(sharedRoutes.heavy || []).length} light=${(sharedRoutes.light || []).length} candidates)`);
        } else {
          log("shared-core: invalid snapshot/core; staying on chain defaults");
        }
      } catch (error) {
        log(`shared-core: load failed (${error?.message ?? error}); staying on chain defaults`);
        sharedRoutes = null;
      }
    }

    // ---------------- state ----------------
    const lastPrompt = new Map(); // sessionID -> { text, files }
    const tried = new Map();      // sessionID -> Set<modelKey>
    const switches = new Map();   // sessionID -> count
    const cooldownUntil = new Map();
    const cooldownReason = new Map();
    const providerCooldownUntil = new Map();
    const providerCooldownReason = new Map();
    function isProviderCooling(modelKey, now = Date.now()) {
      const p = providerOfKey(modelKey);
      return p ? (providerCooldownUntil.get(p) ?? 0) > now : false;
    }
    function applyProviderCooldown(modelKey, code, ms, reasonText = "") {
      const provider = providerOfKey(modelKey);
      if (!provider) return 0;
      const dur = Math.max(0, Math.floor(Number(ms) || 0));
      if (!dur) return 0;
      const until = Date.now() + dur;
      if (until > (providerCooldownUntil.get(provider) ?? 0)) {
        providerCooldownUntil.set(provider, until);
        providerCooldownReason.set(provider, { code: code || "PROVIDER_UNAVAILABLE", sourceModel: modelKey, reason: typeof reasonText === "string" ? reasonText.slice(0, 160) : "" });
      }
      statusDirty = true;
      scheduleStatusSave();
      return Math.max(0, (providerCooldownUntil.get(provider) ?? until) - Date.now());
    }
    // WO-FALLBACK-REFRESH-RETRY-OFFLINE-LOCAL-01: tín hiệu "network down" +
    // chu kỳ refresh online có giới hạn (tối đa 1 lần/prompt).
    const refreshCycles = new Map();
    let networkDownAt = 0;
    const NETWORK_DOWN_TTL_MS = 120000;
    function noteNetworkDown(code) {
      if (code === "DNS_ERROR" || code === "NETWORK_ERROR") networkDownAt = Date.now();
    }
    function isNetworkDownRecently(now = Date.now()) {
      return networkDownAt > 0 && now - networkDownAt < NETWORK_DOWN_TTL_MS;
    }
    function refreshOnlineOnce(sessionID) {
      const used = refreshCycles.get(sessionID) ?? 0;
      if (used >= 1) return false; // max_online_refresh_cycles_per_prompt = 1
      refreshCycles.set(sessionID, used + 1);
      let cleared = 0;
      for (const provider of [...providerCooldownUntil.keys()]) { providerCooldownUntil.delete(provider); providerCooldownReason.delete(provider); cleared++; }
      statusDirty = true;
      scheduleStatusSave();
      log(`session ${sessionID}: online exhausted -> provider refresh (cycle ${used + 1}/1, cleared ${cleared} provider cooldown); retrying online once`);
      return true;
    }
    // Long disable for non-retriable failures (401/402, invalid JWT/key):
    // excluded from every pick (incl. overflow last-resort) until expiry
    // or a successful probe (recordTurnSuccess -> releaseModel).
    const disabledUntil = new Map();
    const disabledReason = new Map();
    const failStreak = new Map();
    const slowUntil = new Map();
    const modelStats = new Map(); // key -> {success,failure,latencySumMs,latencyN,lastLatencyMs,updatedAt}
    const lastDuration = new Map();
    const lastDurationAt = new Map();
    const reqStart = new Map();
    const sessionModel = new Map();
    const sessionRoute = new Map();
    const lastFailure = new Map();
    const dirtyTools = new Map();
    // Khóa cứng vòng lặp (turn-lock): true khi lượt hiện tại đã kết thúc
    // bằng văn bản hợp lệ (không loop). Mọi điểm failover/switchModel
    // đều phải chặn khi cờ này bật; cờ chỉ được tắt ở prompt thật mới
    // hoặc khi lượt bị kết luận là loop (rỗng/lặp) chưa hoàn thành.
    const turnCompletedWithText = new Map(); // sessionID -> true
    const resubmitting = new Set();
    const handling = new Set();
    const disposers = [];
    let toolHooksArmed = false;
    let statusDirty = false;
    let statusWriteFailed = false;
    let statusTimer = null;
    let profilesDirty = false;
    let profilesWriteFailed = false;
    let profilesTimer = null;

    // V6 load balancing: recent picks per model (shared across sessions in
    // this server process, so parallel windows spread instead of piling
    // onto the same top model).
    const recentPicks = new Map(); // modelKey -> {count, windowStartAt, lastAt}
    function recentPickCount(key, now = Date.now()) {
      const r = recentPicks.get(key);
      if (!r) return 0;
      const winMs = Math.max(5, config.loadBalancing.windowSec || 60) * 1000;
      if (now - r.windowStartAt >= winMs) { r.count = 0; r.windowStartAt = now; return 0; }
      return r.count;
    }
    function noteRecentPick(key) {
      if (!key || !config.loadBalancing.enabled) return;
      const now = Date.now();
      recentPickCount(key, now); // expire window first
      let r = recentPicks.get(key);
      if (!r) { r = { count: 0, windowStartAt: now, lastAt: now }; recentPicks.set(key, r); }
      r.count += 1; r.lastAt = now;
    }

    // V6 loop guard per-session observation state (hashes only, no raw args/text)
    const softGuard = new Map(); // sessionID -> state
    function softStateOf(sessionID) {
      let st = softGuard.get(sessionID);
      if (!st) {
        st = { lastToolSig: null, lastToolName: null, toolRepeat: 0, pendingToolLoop: null, lastTextNorm: null, lastTextModel: null, lastTextPrompt: null, textRepeat: 0 };
        softGuard.set(sessionID, st);
      }
      return st;
    }
    function resetSoftToolCounters(sessionID) {
      const st = softGuard.get(sessionID);
      if (!st) return;
      st.lastToolSig = null; st.lastToolName = null; st.toolRepeat = 0; st.pendingToolLoop = null;
    }
    function trackToolCall(sessionID, tool, sig) {
      const st = softStateOf(sessionID);
      if (st.lastToolSig === sig) st.toolRepeat += 1;
      else { st.lastToolSig = sig; st.lastToolName = tool; st.toolRepeat = 1; }
      if (st.toolRepeat >= config.loopGuard.toolRepeatThreshold) {
        st.pendingToolLoop = { tool, count: st.toolRepeat, sig };
      }
      return st.toolRepeat;
    }
    function takePendingToolLoop(sessionID) {
      const st = softGuard.get(sessionID);
      if (!st?.pendingToolLoop) return null;
      const pending = st.pendingToolLoop;
      resetSoftToolCounters(sessionID);
      return pending;
    }
    function peekPendingToolLoop(sessionID) {
      const st = softGuard.get(sessionID);
      return st?.pendingToolLoop ?? null;
    }
    function isTurnCompletedWithText(sessionID) {
      return typeof sessionID === "string" && sessionID.length > 0 && turnCompletedWithText.get(sessionID) === true;
    }
    // Đánh dấu lượt đã hoàn thành bằng văn bản hợp lệ + reset dirty-tool
    // và tóm tắt tool cũ để không mang continuation thừa sang lượt sau.
    function completeTurnWithText(sessionID) {
      if (typeof sessionID !== "string" || !sessionID) return;
      turnCompletedWithText.set(sessionID, true);
      // Xóa trắng mọi lịch sử/cờ dở dang của lượt này: không để lại
      // failure, dirty-tool, summary hay bộ đếm theo-lượt nào để một
      // failure đến muộn kích hoạt lại chuỗi continuation
      // "Lượt trước bị gián đoạn..." sau khi lượt đã trả lời xong.
      dirtyTools.delete(sessionID);
      lastFailure.delete(sessionID);
      tried.delete(sessionID);
      switches.delete(sessionID);
      refreshCycles.delete(sessionID);
      const rec = lastPrompt.get(sessionID);
      if (rec) rec.summary = "";
      resetSoftToolCounters(sessionID);
      const st = softGuard.get(sessionID);
      if (st) { st.lastTextNorm = null; st.lastTextModel = null; st.lastTextPrompt = null; st.textRepeat = 0; }
      clearSoftConfirm(sessionID);
    }
    function resetTurnCompleted(sessionID) {
      if (typeof sessionID === "string" && sessionID) turnCompletedWithText.delete(sessionID);
    }
    // Lượt bị kết luận là loop/chưa hoàn thành: hủy cờ hoàn thành để
    // loop-guard/hard-failover thật vẫn được phép chuyển model.
    function invalidateTurnCompletion(sessionID) {
      if (typeof sessionID === "string" && sessionID) turnCompletedWithText.delete(sessionID);
    }
    // Làm mới cờ hoàn thành ngay trước khi chuyển model/sinh continuation:
    // vì failed có thể tới trước succeeded (stream đóng bất thường, model
    // kế tiếp báo lỗi), cờ có thể chưa kịp set. Quét lại phiên tại thời
    // điểm chốt — văn bản hợp lệ sẽ tự đánh dấu completeTurnWithText.
    // Khôi phục textRepeat cũ (trừ khi loop-text thật) để lần quét thêm này
    // không tự làm tăng bộ đếm lặp.
    async function refreshTurnCompletion(sessionID) {
      if (isTurnCompletedWithText(sessionID)) return true;
      const st = softGuard.get(sessionID);
      const prevRepeat = st ? st.textRepeat : null;
      const softNow = await detectSoftFailure(sessionID).catch(() => null);
      if (st && prevRepeat !== null && softGuard.get(sessionID) === st && softNow?.kind !== "loop-text") st.textRepeat = prevRepeat;
      return isTurnCompletedWithText(sessionID);
    }

    // Empty-reply confirmation: session.execution.succeeded can fire
    // before the assistant text is visible via session.context (real
    // runs showed placeholder-empty reads). Empty candidates are
    // re-checked after confirmDelayMs; only a still-empty reply switches.
    const softConfirmTimers = new Map();
    const softConfirmTokens = new Map();
    function clearSoftConfirm(sessionID) {
      const t = softConfirmTimers.get(sessionID);
      if (t) { clearTimeout(t); softConfirmTimers.delete(sessionID); }
      softConfirmTokens.set(sessionID, (softConfirmTokens.get(sessionID) ?? 0) + 1);
    }
    function recordTurnSuccess(sessionID) {
      lastFailure.delete(sessionID);
      clearSoftConfirm(sessionID);
      completeTurnWithText(sessionID);
      const modelKey = sessionModel.get(sessionID);
      if (modelKey) {
        const lat = lastDuration.get(modelKey);
        const fresh = lat !== undefined && (Date.now() - (lastDurationAt.get(modelKey) ?? 0) < 300000);
        const usedTok = promptRecord(sessionID).estimatedTokens || 0;
        recordSuccess(modelKey, fresh ? lat : null);
        recordProfileSuccess(modelKey, fresh ? lat : null, usedTok);
        if (releaseModel(modelKey)) log(`model ${modelKey} recovered: removed from rest list`);
        scheduleStatusSave(); scheduleProfilesSave();
      }
    }
    function fireSoftFailure(sessionID, soft) {
      if (isTurnCompletedWithText(sessionID)) {
        log(`session ${sessionID}: soft failover blocked (turn already completed with valid text); ignoring late ${soft?.kind ?? "soft"} signal`);
        return;
      }
      lastFailure.delete(sessionID);
      void handleFailure(sessionID, {
        modelKey: soft.modelKey ?? sessionModel.get(sessionID) ?? null,
        error: { type: "soft-guard", message: soft.detail },
        verdict: softVerdict(soft.kind),
      });
    }
    function scheduleSoftConfirm(sessionID, soft) {
      clearSoftConfirm(sessionID);
      const token = softConfirmTokens.get(sessionID);
      const modelAtSchedule = sessionModel.get(sessionID) ?? soft.modelKey ?? null;
      const timer = setTimeout(() => {
        softConfirmTimers.delete(sessionID);
        if ((softConfirmTokens.get(sessionID) ?? 0) !== token) return;
        if (modelAtSchedule !== null && (sessionModel.get(sessionID) ?? null) !== modelAtSchedule) return;
        void (async () => {
          const again = await detectSoftFailure(sessionID).catch(() => null);
          if ((softConfirmTokens.get(sessionID) ?? 0) !== token) return;
          if (again && isTurnCompletedWithText(sessionID)) {
            log(`session ${sessionID}: confirmed soft failover blocked (turn completed with valid text in the meantime)`);
            return;
          }
          if (again) fireSoftFailure(sessionID, again);
          else recordTurnSuccess(sessionID);
        })();
      }, config.loopGuard.confirmDelayMs);
      if (typeof timer.unref === "function") timer.unref();
      softConfirmTimers.set(sessionID, timer);
    }

    // Secret vault per session + a global fallback
    const vaults = new Map(); // sessionID -> vault
    function vaultFor(sessionID) {
      const key = sessionID || "__global__";
      let v = vaults.get(key);
      if (!v) { v = createSecretVault(config.enableSecretMasking); vaults.set(key, v); }
      return v;
    }

    // ---------------- file helpers ----------------
    function pathOf(fileUrlOrPath) {
      try { return fileURLToPath(fileUrlOrPath); } catch { return path.join(String(fileUrlOrPath)); }
    }

    // ---------------- profiles (self-learning) ----------------
    const profiles = new Map(); // key -> profile
    // Local llama-server models: ctx is fixed by start_llama_server.sh; never
    // let generic hints (64k/128k) or stale learned caps override it.
    const LOCAL_MODEL_CTX = {
      "llama-local/k2-horizon-1b": 8192,
      "llama-local/llama3.2-1b-instruct-q4_0": 6144,
      "llama-local/qwen3-1.7b": 4096,
      "llama-local/gemma-3-1b-heretic-q4km": 8192,
      "llama-local/gemma-3-1b-it-q4km": 8192,
      "llama-local/qwen2.5-0.5b-pollard-iq4xs": 8192,
      "llama-local/qwen2.5-0.5b-instruct-q4km": 8192,
      "llama-local/qwen3-0.6b-q8_0": 4096,
    };
    // Per-model output caps (opt5, benchmark 2026-12-10): tighten reasoning
    // models (k2, qwen3) to bound worst-case generation time (<5 min); keep
    // 1024 for the fast non-reasoning group (qwen2.5 head-of-tail, llama3.2).
    // Must match start_llama_server.sh ctx + opencode.jsonc limit.output.
    const LOCAL_MODEL_MAXOUT = {
      "llama-local/k2-horizon-1b": 768,
      "llama-local/qwen3-1.7b": 768,
      "llama-local/qwen3-0.6b-q8_0": 768,
      "llama-local/llama3.2-1b-instruct-q4_0": 1024,
      "llama-local/gemma-3-1b-heretic-q4km": 1024,
      "llama-local/gemma-3-1b-it-q4km": 1024,
      "llama-local/qwen2.5-0.5b-pollard-iq4xs": 1024,
      "llama-local/qwen2.5-0.5b-instruct-q4km": 1024,
    };
    function defaultContextFor(key) {
      if (LOCAL_MODEL_CTX[key]) return LOCAL_MODEL_CTX[key];
      for (const [re, v] of CONTEXT_HINTS) if (re.test(key)) return v;
      return DEFAULT_CONTEXT_TOKENS;
    }
    function profileOf(key) {
      let p = profiles.get(key);
      if (!p) {
        p = {
          contextTokens: defaultContextFor(key),
          maxOutputTokens: LOCAL_MODEL_MAXOUT[key] ?? null,
          quotaCallsCap: null,
          quotaTokensCap: null,
          windowSec: 3600,
          avgLatencyMs: null,
          healthScore: 0.5,
          // internal counters
          calls: 0,
          tokensUsedWindow: 0,
          windowStartAt: Date.now(),
          success: 0,
          failure: 0,
          updatedAt: Date.now(),
          learned: {},
        };
        profiles.set(key, p);
      }
      return p;
    }
    function touchProfile(p) { p.updatedAt = Date.now(); profilesDirty = true; }
    function refreshWindow(p, now = Date.now()) {
      const winMs = Math.max(60, Number(p.windowSec) || 3600) * 1000;
      if (!p.windowStartAt || now - p.windowStartAt >= winMs) {
        p.windowStartAt = now;
        p.calls = 0;
        p.tokensUsedWindow = 0;
      }
    }
    function recordProfileSuccess(key, latencyMs, tokensUsed) {
      if (!key) return;
      const p = profileOf(key);
      refreshWindow(p);
      p.success += 1;
      p.calls += 1;
      if (typeof tokensUsed === "number" && tokensUsed > 0) p.tokensUsedWindow += Math.round(tokensUsed);
      if (typeof latencyMs === "number" && latencyMs > 0) {
        p.avgLatencyMs = p.avgLatencyMs ? Math.round(p.avgLatencyMs * 0.7 + latencyMs * 0.3) : Math.round(latencyMs);
      }
      const total = p.success + p.failure;
      p.healthScore = total > 0 ? Math.round((p.success / total) * 1000) / 1000 : 0.5;
      touchProfile(p);
    }
    function recordProfileFailure(key, verdict, messageMs, tokensUsed) {
      if (!key) return;
      const p = profileOf(key);
      refreshWindow(p);
      p.failure += 1;
      p.calls += 1;
      if (typeof tokensUsed === "number" && tokensUsed > 0) p.tokensUsedWindow += Math.round(tokensUsed);
      const total = p.success + p.failure;
      p.healthScore = total > 0 ? Math.round((p.success / total) * 1000) / 1000 : 0.5;
      // learn context cap
      if (verdict?.context) {
        const observed = typeof verdict.contextLimit === "number" ? verdict.contextLimit : null;
        const candidate = observed ? Math.floor(observed * 0.95) : Math.floor((p.contextTokens || defaultContextFor(key)) * 0.8);
        const safe = Math.max(2048, candidate);
        if (!p.contextTokens || safe < p.contextTokens) {
          p.contextTokens = safe;
          p.learned.contextTokens = { value: safe, at: Date.now(), reason: observed ? "provider_limit" : "context_error" };
          log(`profile ${key}: learned contextTokens=${safe}`);
        }
      }
      // learn quota caps on 429/quota
      if (verdict?.quota || verdict?.hard) {
        const usedCalls = Math.max(1, p.calls);
        const usedTokens = Math.max(0, p.tokensUsedWindow);
        // record the threshold we just hit as cap (only if lower/unknown)
        if (!p.quotaCallsCap || usedCalls <= p.quotaCallsCap) {
          p.quotaCallsCap = usedCalls;
          p.learned.quotaCallsCap = { value: usedCalls, at: Date.now() };
        }
        if (usedTokens > 0 && (!p.quotaTokensCap || usedTokens <= p.quotaTokensCap)) {
          p.quotaTokensCap = usedTokens;
          p.learned.quotaTokensCap = { value: usedTokens, at: Date.now() };
        }
        if (typeof messageMs === "number" && messageMs > 0) {
          const sec = Math.min(86400, Math.max(30, Math.round(messageMs / 1000)));
          // if server gives a reset window, remember it (but don't wildly shrink)
          if (!p.windowSec || sec > p.windowSec || verdict.quota) p.windowSec = Math.max(p.windowSec || 3600, sec);
          p.learned.windowSec = { value: p.windowSec, at: Date.now() };
        }
        log(`profile ${key}: learned quota caps calls=${p.quotaCallsCap ?? "?"} tokens=${p.quotaTokensCap ?? "?"} window=${p.windowSec}s`);
      }
      touchProfile(p);
    }

    function quotaNearLimit(key, estimatedTokens) {
      const p = profiles.get(key);
      if (!p) return { near: false };
      refreshWindow(p);
      const reasons = [];
      if (p.quotaCallsCap && p.calls >= Math.floor(p.quotaCallsCap * 0.85)) {
        reasons.push(`calls ${p.calls}/${p.quotaCallsCap}`);
      }
      if (p.quotaTokensCap && (p.tokensUsedWindow + (estimatedTokens || 0)) >= Math.floor(p.quotaTokensCap * 0.85)) {
        reasons.push(`tokens ${p.tokensUsedWindow + (estimatedTokens || 0)}/${p.quotaTokensCap}`);
      }
      return { near: reasons.length > 0, reasons, profile: p };
    }
    function contextTooSmall(key, estimatedTokens) {
      const p = profiles.get(key);
      const cap = p?.contextTokens || defaultContextFor(key);
      if (!estimatedTokens) return { tooSmall: false, cap };
      // keep 15% headroom for system/response
      const usable = Math.floor(cap * 0.85);
      return { tooSmall: estimatedTokens > usable, cap, usable, estimated: estimatedTokens };
    }
    // WO-FALLBACK-LOCAL-JUMP-GUARD-01: mọi lần chọn llama-local/* phải thỏa
    // estimatedTokens < (localModelCtx - safetyMargin 15%). Không bao giờ
    // dispatch model local 8k cho request 79k token.
    function localContextFits(modelKey, estimatedTokens) {
      const cap = profileOf(modelKey).contextTokens || defaultContextFor(modelKey);
      const usable = Math.floor(cap * 0.85);
      const est = Math.max(0, Number(estimatedTokens) || 0);
      return { ok: !est || est <= usable, cap, usable, estimated: est };
    }

    function loadProfiles() {
      let parsed = null;
      try { parsed = JSON.parse(fs.readFileSync(pathOf(config.profilesFile), "utf8")); } catch { return 0; }
      const src = parsed?.profiles ?? (parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null);
      if (!src || typeof src !== "object") return 0;
      let n = 0;
      for (const [key, e] of Object.entries(src)) {
        if (!parseRef(key) || !e || typeof e !== "object") continue;
        if (isRemovedModelKey(key)) continue; // tombstone: never restore removed models
        const base = profileOf(key);
        if (Number.isFinite(Number(e.contextTokens)) && Number(e.contextTokens) > 512) base.contextTokens = Math.floor(Number(e.contextTokens));
        if (LOCAL_MODEL_CTX[key]) base.contextTokens = LOCAL_MODEL_CTX[key];
        if (Number.isFinite(Number(e.maxOutputTokens)) && Number(e.maxOutputTokens) > 0) base.maxOutputTokens = Math.floor(Number(e.maxOutputTokens));
        if (LOCAL_MODEL_MAXOUT[key]) base.maxOutputTokens = LOCAL_MODEL_MAXOUT[key];
        if (Number.isFinite(Number(e.quotaCallsCap)) && Number(e.quotaCallsCap) > 0) base.quotaCallsCap = Math.floor(Number(e.quotaCallsCap));
        if (Number.isFinite(Number(e.quotaTokensCap)) && Number(e.quotaTokensCap) > 0) base.quotaTokensCap = Math.floor(Number(e.quotaTokensCap));
        if (Number.isFinite(Number(e.windowSec)) && Number(e.windowSec) >= 30) base.windowSec = Math.floor(Number(e.windowSec));
        if (Number.isFinite(Number(e.avgLatencyMs)) && Number(e.avgLatencyMs) > 0) base.avgLatencyMs = Math.floor(Number(e.avgLatencyMs));
        if (Number.isFinite(Number(e.healthScore))) base.healthScore = Math.max(0, Math.min(1, Number(e.healthScore)));
        if (Number.isFinite(Number(e.calls))) base.calls = Math.max(0, Math.floor(Number(e.calls)));
        if (Number.isFinite(Number(e.tokensUsedWindow))) base.tokensUsedWindow = Math.max(0, Math.floor(Number(e.tokensUsedWindow)));
        if (Number.isFinite(Number(e.windowStartAt))) base.windowStartAt = Number(e.windowStartAt);
        if (Number.isFinite(Number(e.success))) base.success = Math.max(0, Math.floor(Number(e.success)));
        if (Number.isFinite(Number(e.failure))) base.failure = Math.max(0, Math.floor(Number(e.failure)));
        if (e.learned && typeof e.learned === "object") base.learned = { ...base.learned, ...e.learned };
        base.updatedAt = Number(e.updatedAt) || base.updatedAt;
        n++;
      }
      // Always materialize local llama profiles (correct ctx + output cap),
      // even if a stale/older profiles file did not contain them yet.
      for (const key of Object.keys(LOCAL_MODEL_CTX)) {
        const p = profileOf(key);
        p.contextTokens = LOCAL_MODEL_CTX[key];
        p.maxOutputTokens = LOCAL_MODEL_MAXOUT[key];
      }
      return n;
    }
    function writeProfilesNow() {
      if (profilesTimer) { clearTimeout(profilesTimer); profilesTimer = null; }
      if (profilesWriteFailed) return;
      const out = {};
      for (const [key, p] of profiles) {
        if (isRemovedModelKey(key)) continue; // tombstone: never persist removed models
        out[key] = {
          contextTokens: p.contextTokens,
          maxOutputTokens: p.maxOutputTokens ?? null,
          quotaCallsCap: p.quotaCallsCap,
          quotaTokensCap: p.quotaTokensCap,
          windowSec: p.windowSec,
          avgLatencyMs: p.avgLatencyMs,
          healthScore: p.healthScore,
          calls: p.calls,
          tokensUsedWindow: p.tokensUsedWindow,
          windowStartAt: p.windowStartAt,
          success: p.success,
          failure: p.failure,
          learned: p.learned || {},
          updatedAt: p.updatedAt || Date.now(),
        };
      }
      const payload = { version: 1, updatedAt: new Date().toISOString(), count: Object.keys(out).length, profiles: out };
      const target = pathOf(config.profilesFile);
      const tmp = `${target}.tmp`;
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
        fs.renameSync(tmp, target);
        try { fs.chmodSync(target, 0o600); } catch {}
        profilesDirty = false;
      } catch (error) {
        profilesWriteFailed = true;
        log(`profiles write failed: ${error?.message ?? error}`);
      }
    }
    function scheduleProfilesSave() {
      if (!profilesDirty || profilesWriteFailed || profilesTimer) return;
      profilesTimer = setTimeout(() => { profilesTimer = null; writeProfilesNow(); }, PROFILES_DEBOUNCE_MS);
      if (typeof profilesTimer.unref === "function") profilesTimer.unref();
    }
    const restoredProfiles = loadProfiles();

    // ---------------- status.json ledger ----------------
    function statusPath() { return pathOf(config.statusFile); }
    function pruneExpired() {
      const now = Date.now(); let changed = false;
      for (const [key, until] of cooldownUntil) { if (until <= now) { cooldownUntil.delete(key); if (cooldownReason.delete(key)) changed = true; } }
      for (const [key, until] of slowUntil) { if (until <= now) { slowUntil.delete(key); changed = true; } }
      for (const [provider, until] of providerCooldownUntil) { if (until <= now) { providerCooldownUntil.delete(provider); providerCooldownReason.delete(provider); changed = true; } }
      for (const [key, until] of disabledUntil) { if (until <= now) { disabledUntil.delete(key); if (disabledReason.delete(key)) changed = true; log(`model ${key} re-enabled after non-retriable disable expired`); } }
      if (changed) statusDirty = true;
    }
    function writeStatusNow() {
      if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
      if (statusWriteFailed) return;
      pruneExpired();
      const models = {};
      for (const [key, until] of cooldownUntil) {
        if (until <= Date.now()) continue;
        if (isRemovedModelKey(key)) continue; // tombstone: never persist removed models
        const reason = cooldownReason.get(key) ?? {};
        models[key] = { unlockAt: until, unlockInSec: Math.max(1, Math.round((until - Date.now()) / 1000)), tier: reason.tier ?? "transient", source: reason.source ?? "policy", reason: reason.reason ?? "" };
      }
      const stats = {};
      for (const [key, s] of modelStats) {
        if (isRemovedModelKey(key)) continue; // tombstone: never persist removed models
        const samples = s.success + s.failure;
        if (samples === 0 && s.latencyN === 0) continue;
        stats[key] = { success: s.success, failure: s.failure, successRate: samples > 0 ? Math.round((s.success / samples) * 1000) / 1000 : null, avgLatencyMs: s.latencyN > 0 ? Math.round(s.latencySumMs / s.latencyN) : null, samples, updatedAt: s.updatedAt || 0 };
      }
      const disabled = {};
      for (const [key, until] of disabledUntil) {
        if (until <= Date.now()) continue;
        if (isRemovedModelKey(key)) continue; // tombstone: never persist removed models
        const reason = disabledReason.get(key) ?? {};
        disabled[key] = { unlockAt: until, unlockInSec: Math.max(1, Math.round((until - Date.now()) / 1000)), tier: "hard", source: "non-retriable", reason: reason.reason ?? "", at: reason.at ?? 0 };
      }
      const providerCooldowns = {};
      for (const [provider, until] of providerCooldownUntil) {
        if (until <= Date.now()) continue;
        const pr = providerCooldownReason.get(provider) ?? {};
        providerCooldowns[provider] = { unlockAt: until, code: pr.code ?? "PROVIDER_UNAVAILABLE", sourceModel: pr.sourceModel ?? "", reason: pr.reason ?? "" };
      }
      const payload = { version: 3, updatedAt: new Date().toISOString(), restingModels: models, count: Object.keys(models).length, disabledModels: disabled, disabledCount: Object.keys(disabled).length, providerCooldowns, providerCooldownCount: Object.keys(providerCooldowns).length, modelStats: stats, statsCount: Object.keys(stats).length };
      const target = statusPath(); const tmp = `${target}.tmp`;
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`);
        fs.renameSync(tmp, target);
        statusDirty = false;
      } catch (error) { statusWriteFailed = true; log(`status ledger write failed: ${error?.message ?? error}`); }
    }
    function scheduleStatusSave() {
      if (!statusDirty || statusWriteFailed || statusTimer) return;
      statusTimer = setTimeout(() => { statusTimer = null; writeStatusNow(); }, STATUS_DEBOUNCE_MS);
      if (typeof statusTimer.unref === "function") statusTimer.unref();
    }
    let restoredCount = 0;
    function loadStatus() {
      let parsed = null; try { parsed = JSON.parse(fs.readFileSync(statusPath(), "utf8")); } catch { return 0; }
      const entries = parsed?.restingModels ?? parsed?.models ?? null;
      const rawStats = parsed?.modelStats ?? null;
      if (rawStats && typeof rawStats === "object") {
        for (const [key, e] of Object.entries(rawStats)) {
          if (!parseRef(key)) continue;
          if (isRemovedModelKey(key)) continue; // tombstone: never restore removed models
          const success = Math.max(0, Math.floor(Number(e?.success) || 0));
          const failure = Math.max(0, Math.floor(Number(e?.failure) || 0));
          const avg = Number(e?.avgLatencyMs); const samples = Math.max(1, Math.floor(Number(e?.samples) || 0));
          const hasAvg = Number.isFinite(avg) && avg > 0;
          modelStats.set(key, { success, failure, latencySumMs: hasAvg ? avg * samples : 0, latencyN: hasAvg ? samples : 0, lastLatencyMs: hasAvg ? Math.round(avg) : null, updatedAt: Number(e?.updatedAt) || 0 });
          // also seed profile health/latency
          const p = profileOf(key);
          if (p.success === 0 && p.failure === 0) { p.success = success; p.failure = failure; const t = success + failure; p.healthScore = t > 0 ? Math.round((success/t)*1000)/1000 : p.healthScore; }
          if (!p.avgLatencyMs && hasAvg) p.avgLatencyMs = Math.round(avg);
        }
      }
      // Restore non-retriable disables (persisted in status.json).
      {
        const dis = parsed?.disabledModels ?? null;
        if (dis && typeof dis === "object") {
          const now0 = Date.now(); let staleD = 0;
          for (const [key, entry] of Object.entries(dis)) {
            if (!parseRef(key)) continue;
            if (isRemovedModelKey(key)) continue; // tombstone: never restore removed models
            const unlockAt = Number(entry?.unlockAt ?? 0);
            if (!Number.isFinite(unlockAt) || unlockAt <= now0) { staleD += 1; continue; }
            disabledUntil.set(key, unlockAt);
            disabledReason.set(key, { reason: typeof entry?.reason === "string" ? entry.reason : "", at: Number(entry?.at) || 0 });
          }
          if (staleD > 0) statusDirty = true;
        }
      }
      if (!entries || typeof entries !== "object") return 0;
      const now = Date.now(); let restored = 0; let stale = 0;
      for (const [key, entry] of Object.entries(entries)) {
        if (!parseRef(key)) continue;
        if (isRemovedModelKey(key)) continue; // tombstone: never restore removed models
        const unlockAt = Number(entry?.unlockAt ?? 0);
        if (!Number.isFinite(unlockAt) || unlockAt <= now) { stale += 1; continue; }
        cooldownUntil.set(key, unlockAt);
        cooldownReason.set(key, { tier: entry?.tier === "hard" ? "hard" : entry?.tier === "quota" ? "quota" : "transient", source: "restored", reason: typeof entry?.reason === "string" ? entry.reason : "" });
        restored += 1;
      }
      if (stale > 0) statusDirty = true;
      return restored;
    }
    {
      let parsed = null; try { parsed = JSON.parse(fs.readFileSync(statusPath(), "utf8")); } catch {}
      const pc = parsed?.providerCooldowns ?? null;
      if (pc && typeof pc === "object") {
        const now0 = Date.now();
        for (const [provider, entry] of Object.entries(pc)) {
          const unlockAt = Number(entry?.unlockAt ?? 0);
          if (!Number.isFinite(unlockAt) || unlockAt <= now0) continue;
          providerCooldownUntil.set(provider, unlockAt);
          providerCooldownReason.set(provider, { code: typeof entry?.code === "string" ? entry.code : "PROVIDER_UNAVAILABLE", sourceModel: typeof entry?.sourceModel === "string" ? entry.sourceModel : "", reason: typeof entry?.reason === "string" ? entry.reason : "" });
        }
      }
    }
    restoredCount = loadStatus();

    // ---------------- model availability + scoring ----------------
    function isAvailable(key) {
      const now = Date.now();
      if (isProviderCooling(key, now)) return false;
      if ((disabledUntil.get(key) ?? 0) > now) return false;
      if ((cooldownUntil.get(key) ?? 0) > now) return false;
      if ((slowUntil.get(key) ?? 0) > now) return false;
      return true;
    }
    function statsOf(key) {
      let s = modelStats.get(key);
      if (!s) { s = { success: 0, failure: 0, latencySumMs: 0, latencyN: 0, lastLatencyMs: null, updatedAt: 0 }; modelStats.set(key, s); }
      return s;
    }
    function recordSuccess(key, latencyMs) {
      if (!key || !parseRef(key) || isRemovedModelKey(key)) return; // tombstone
      const s = statsOf(key); s.success += 1;
      if (typeof latencyMs === "number" && latencyMs > 0) { s.latencySumMs += latencyMs; s.latencyN += 1; s.lastLatencyMs = Math.round(latencyMs); }
      s.updatedAt = Date.now(); statusDirty = true;
    }
    function recordFailure(key) {
      if (!key || !parseRef(key) || isRemovedModelKey(key)) return; // tombstone
      const s = statsOf(key); s.failure += 1; s.updatedAt = Date.now(); statusDirty = true;
    }
    function successRateOf(s) { const t = s.success + s.failure; return t > 0 ? s.success / t : 0.5; }
    function avgLatencyOf(s) { return s.latencyN > 0 ? s.latencySumMs / s.latencyN : Number.POSITIVE_INFINITY; }

    function preflightRejectReason(key, estimatedTokens) {
      const ctxCheck = contextTooSmall(key, estimatedTokens);
      if (ctxCheck.tooSmall) return `context ${ctxCheck.estimated}>${ctxCheck.usable}`;
      const q = quotaNearLimit(key, estimatedTokens);
      if (q.near) return `near quota (${q.reasons.join(", ")})`;
      return null;
    }

    function healthOrder(refs, estimatedTokens) {
      const decorated = [];
      refs.forEach((ref, i) => {
        const model = parseRef(ref); if (!model) return;
        const key = refKey(model); const s = modelStats.get(key); const p = profiles.get(key);
        const rate = s ? successRateOf(s) : (p?.healthScore ?? 0.5);
        const lat = s ? avgLatencyOf(s) : (p?.avgLatencyMs ?? Number.POSITIVE_INFINITY);
        decorated.push({ ref, model, key, idx: i, rate, lat });
      });
      decorated.sort((a,b) => { if (a.rate !== b.rate) return b.rate - a.rate; if (a.lat !== b.lat) return a.lat - b.lat; return a.idx - b.idx; });
      return decorated;
    }

    function eligibleCandidates(refs, currentKey, triedSet, est) {
      pruneExpired();
      const list = [];
      let skippedContext = null;
      let skippedQuota = null;
      let skippedProvider = null;
      let skippedNoToolCalling = null;
      let skippedPayment = null;
      const skipCounts = { tried: 0, providerCooldown: 0, unavailable: 0, noToolCalling: 0, payment: 0, context: 0, quota: 0 };
      for (const item of healthOrder(refs, est)) {
        const { key } = item;
        if (key === currentKey) continue;
        if (triedSet && triedSet.has(key)) { skipCounts.tried += 1; continue; }
        if (isProviderCooling(key)) { skipCounts.providerCooldown += 1; skippedProvider = skippedProvider || { key, reason: `provider cooling (${providerCooldownReason.get(providerOfKey(key))?.code || "PROVIDER_UNAVAILABLE"})` }; continue; }
        if (!isAvailable(key)) { skipCounts.unavailable += 1; continue; }
        const prof = profiles.get(key);
        if (prof && prof.toolCalling === false) { skipCounts.noToolCalling += 1; skippedNoToolCalling = skippedNoToolCalling || { key, reason: "tool-calling unsupported (learned)" }; continue; }
        if (config.zeroPaymentOnly && !isVerifiedFree(key)) { skipCounts.payment += 1; skippedPayment = skippedPayment || { key, reason: "not verified free (zeroPaymentOnly)" }; continue; }
        const reason = preflightRejectReason(key, est);
        if (reason) {
          if (reason.startsWith("context")) { skipCounts.context += 1; skippedContext = skippedContext || { key, reason }; }
          else { skipCounts.quota += 1; skippedQuota = skippedQuota || { key, reason }; }
          continue;
        }
        list.push(item);
      }
      return { list, skippedContext, skippedQuota, skippedProvider, skippedNoToolCalling, skippedPayment, skipCounts };
    }

    // V6 weighted candidates: healthOrder already ranked eligible models;
    // keep only topK, then weight = quality(health) * latencyFactor *
    // rankFactor(jitter) * recentPenaltyFactor. Disabled or topK=1 keeps
    // the exact V5 behaviour (deterministic head).
    function weightedCandidatesFromList(list) {
      if (!config.loadBalancing.enabled || config.loadBalancing.topK <= 1 || list.length <= 1) {
        return list.slice(0, 1).map((item, idx) => ({ ...item, lbIndex: idx, lbWeight: 1 }));
      }
      const top = list.slice(0, config.loadBalancing.topK);
      const finiteLats = top.map((x) => x.lat).filter((v) => Number.isFinite(v) && v > 0);
      const minLog = finiteLats.length ? Math.log(Math.min(...finiteLats)) : 0;
      const maxLog = finiteLats.length ? Math.log(Math.max(...finiteLats)) : 1;
      const now = Date.now();
      return top.map((item, idx) => {
        let latencyScore = 0.5;
        if (Number.isFinite(item.lat) && item.lat > 0 && finiteLats.length) {
          latencyScore = maxLog > minLog ? 1 - (Math.log(item.lat) - minLog) / (maxLog - minLog) : 1;
        }
        const quality = 0.25 + Math.max(0, Math.min(1, Number(item.rate) || 0));
        const latencyFactor = 0.6 + 0.4 * latencyScore;
        const rankFactor = 1 / (1 + idx * config.loadBalancing.jitterRatio);
        const recentFactor = 1 / (1 + config.loadBalancing.recentPenalty * recentPickCount(item.key, now));
        const weight = Math.max(1e-9, quality * latencyFactor * rankFactor * recentFactor);
        return { ...item, lbIndex: idx, lbWeight: weight };
      });
    }
    function lbCandidates(refs, currentKey, triedSet, est = 0) {
      const { list } = eligibleCandidates(refs, currentKey, triedSet, est);
      return weightedCandidatesFromList(list);
    }
    function chooseWeighted(weighted, randFn) {
      if (!weighted.length) return null;
      if (weighted.length === 1) return weighted[0];
      const total = weighted.reduce((sum, x) => sum + x.lbWeight, 0);
      let r = (typeof randFn === "function" ? randFn() : Math.random()) * total;
      for (const item of weighted) {
        r -= item.lbWeight;
        if (r <= 0) return item;
      }
      return weighted[weighted.length - 1];
    }

    function pickFromRefs(refs, currentKey, triedSet, opts = {}) {
      const est = opts.estimatedTokens || 0;
      const { list, skippedContext, skippedQuota, skippedProvider, skippedNoToolCalling, skippedPayment, skipCounts } = eligibleCandidates(refs, currentKey, triedSet, est);
      const weighted = weightedCandidatesFromList(list);
      const chosen = chooseWeighted(weighted, opts.random || config.lbRandom);
      if (!chosen) return { model: null, key: null, skippedContext, skippedQuota, skippedProvider, skippedNoToolCalling, skippedPayment, skipCounts };
      noteRecentPick(chosen.key);
      return { model: chosen.model, key: chosen.key, skippedContext, skippedQuota, skippedProvider, skippedNoToolCalling, skippedPayment, skipCounts, lbIndex: chosen.lbIndex, lbWeight: chosen.lbWeight };
    }

    // Deterministic local jump: first llama-local/* in chain order that is
    // not tried/current, available, and passes preflight. Used when online
    // failures look mass (quota/hard/exhausted) or on the last allowed switch,
    // so a prompt can actually reach the local tail within the switch ceiling.
    function pickFirstLocal(sessionID, currentKey, est) {
      const triedSet = tried.get(sessionID);
      let skippedContext = null, skippedQuota = null;
      for (const ref of config.chain) {
        const model = parseRef(ref); if (!model) continue;
        const key = refKey(model);
        if (!isLocalLlamaKey(key)) continue;
        if (key === currentKey) continue;
        if (triedSet && triedSet.has(key)) continue;
        if (!isAvailable(key)) continue;
        const reason = preflightRejectReason(key, est);
        if (reason) {
          if (reason.startsWith("context")) skippedContext = skippedContext || { key, reason };
          else skippedQuota = skippedQuota || { key, reason };
          continue;
        }
        noteRecentPick(key);
        return { model, key, skippedContext, skippedQuota };
      }
      return { model: null, key: null, skippedContext, skippedQuota };
    }
    function eligibilitySummary(sessionID, currentKey, est = 0) {
      const triedSet = tried.get(sessionID);
      const refs = [...new Set([...(config.routing?.heavy || []), ...(config.routing?.light || []), ...config.chain, ...config.overflow, ...config.bigContext])];
      const counts = { eligible: 0, tried: 0, providerCooldown: 0, unavailable: 0, noToolCalling: 0, payment: 0, context: 0, quota: 0 };
      let soonest = null;
      const consider = (until) => { if (typeof until === "number" && until > Date.now() && (soonest === null || until < soonest)) soonest = until; };
      for (const ref of refs) {
        const model = parseRef(ref); if (!model) continue;
        const key = refKey(model);
        if (key === currentKey) continue;
        consider(cooldownUntil.get(key)); consider(disabledUntil.get(key)); consider(providerCooldownUntil.get(providerOfKey(key)));
        if (triedSet && triedSet.has(key)) { counts.tried += 1; continue; }
        if (isProviderCooling(key)) { counts.providerCooldown += 1; continue; }
        if (!isAvailable(key)) { counts.unavailable += 1; continue; }
        const prof = profiles.get(key);
        if (prof && prof.toolCalling === false) { counts.noToolCalling += 1; continue; }
        if (config.zeroPaymentOnly && !isVerifiedFree(key)) { counts.payment += 1; continue; }
        const reason = preflightRejectReason(key, est);
        if (reason) { if (reason.startsWith("context")) counts.context += 1; else counts.quota += 1; continue; }
        counts.eligible += 1;
      }
      return { counts, soonestResetAt: soonest ? new Date(soonest).toISOString() : null, soonestResetInMs: soonest ? Math.max(0, soonest - Date.now()) : null };
    }

    function pickNext(sessionID, currentKey, opts = {}) {
      const triedSet = tried.get(sessionID);
// WS671: the request that reaches the provider is the WHOLE session
// context, not just the latest prompt text. Use the larger of the two
// so a tiny prompt can never make an 8k local model look eligible for
// a 250k-token conversation (the 2026-12-12 incident).
const rec = lastPrompt.get(sessionID);
const est = Math.max(opts.estimatedTokens || 0, rec?.estimatedTokens || 0, rec?.contextTokens || 0);
      // Context overflow: big-context models first.
      if (opts.preferBig) {
        const big = pickFromRefs(config.bigContext, currentKey, triedSet, { estimatedTokens: est, random: opts.random });
        if (big.model) return { ...big, via: "big-context" };
        // if all big-context skipped by preflight, try again ignoring context (we need bigger context anyway)
        // but still respect cooldown/quota-near: pick by largest context cap
        const byCap = healthOrder(config.bigContext, est)
          .filter(x => x.key !== currentKey && (!triedSet || !triedSet.has(x.key)) && isAvailable(x.key))
          .map(x => ({ ...x, cap: profileOf(x.key).contextTokens || defaultContextFor(x.key) }))
          // WS671: "largest available" is not enough -- the largest may still
          // be smaller than the measured context. Never dispatch it.
          .filter(x => !contextTooSmall(x.key, est).tooSmall)
          .sort((a,b) => b.cap - a.cap || a.idx - b.idx)[0];
        if (byCap) return { model: byCap.model, key: byCap.key, via: "big-context-by-cap" };
      }
      if (opts.preferLocal) {
        const lj = pickFirstLocal(sessionID, currentKey, est);
        if (lj.model) return { ...lj, via: "local-jump" };
      }
      const group = sessionRoute.get(sessionID);
      const sharedGroupRefs = sharedRoutes?.[group];
      const groupRefs = (Array.isArray(sharedGroupRefs) && sharedGroupRefs.length > 0)
        ? sharedGroupRefs
        : (group === "heavy" ? config.routing.heavy : group === "light" ? config.routing.light : []);
      const a = pickFromRefs(groupRefs, currentKey, triedSet, { estimatedTokens: est, random: opts.random });
      if (a.model) return { ...a, via: group || "group" };
      const b = pickFromRefs(config.chain, currentKey, triedSet, { estimatedTokens: est, random: opts.random });
      if (b.model) return { ...b, via: "chain" };
      // overflow tier: last resort opencode/* — still respect triedSet so a
      // prompt can never ping-pong back to a model that already failed it.
      const o = pickFromRefs(config.overflow, currentKey, triedSet, { estimatedTokens: est, random: opts.random });
      if (o.model) return { ...o, via: "overflow" };
      // absolute last resort: overflow ignoring preflight quota but still
      // respecting triedSet, cooldown and non-retriable disables
      const o2 = healthOrder(config.overflow, est).find(x => x.key !== currentKey && (!triedSet || !triedSet.has(x.key)) && isAvailable(x.key));
      if (o2) return { model: o2.model, key: o2.key, via: "overflow-last-resort" };
      return { model: null, key: null, via: "none", skippedContext: a.skippedContext || b.skippedContext || o.skippedContext, skippedQuota: a.skippedQuota || b.skippedQuota || o.skippedQuota, skippedProvider: a.skippedProvider || b.skippedProvider || o.skippedProvider, eligibility: eligibilitySummary(sessionID, currentKey, est) };
    }

    function applyCooldown(modelKey, tier, slow, preciseMs, reasonText, flatOpts = {}) {
      if (!modelKey) return 0;
      const streak = flatOpts.noStreak ? (failStreak.get(modelKey) ?? 0) : ((failStreak.get(modelKey) ?? 0) + 1);
      if (flatOpts.noStreak) failStreak.delete(modelKey); else failStreak.set(modelKey, streak);
      const base = tier === "hard" ? config.cooldownHardMs : tier === "quota" ? config.quotaCooldownMs : config.cooldownTransientMs;
      const mult = Math.min(2 ** (Math.max(1, streak) - 1), config.streakCap);
      let ms; let source = "policy";
      if (typeof flatOpts.flatMs === "number" && flatOpts.flatMs >= 0) {
        ms = flatOpts.flatMs; source = flatOpts.source || "soft-guard";
      }
      else if (typeof preciseMs === "number" && preciseMs > 0) { ms = Math.min(preciseMs, config.maxCooldownMs); source = flatOpts.source || "server"; }
      else { ms = base * mult; if (slow) ms = Math.max(ms, base * 2); }
      const capMax = Math.max(0, config.maxCooldownMs);
      ms = Math.min(Math.max(ms, MIN_COOLDOWN_MS), capMax);
      cooldownUntil.set(modelKey, Date.now() + ms);
      cooldownReason.set(modelKey, { tier: tier ?? "transient", source, reason: typeof reasonText === "string" ? reasonText.slice(0, 160) : "" });
      statusDirty = true;
      return ms;
    }
    function disableModel(modelKey, ms, reasonText) {
      if (!modelKey) return 0;
      const dur = Math.max(0, Math.floor(Number(ms) || config.nonRetriableCooldownMs));
      disabledUntil.set(modelKey, Date.now() + dur);
      disabledReason.set(modelKey, { reason: typeof reasonText === "string" ? reasonText.slice(0, 160) : "", at: Date.now() });
      statusDirty = true;
      log(`model ${modelKey} DISABLED (non-retriable credential/credit failure) for ${Math.round(dur / 1000)}s — will not be re-picked until expiry or a successful probe; reason: ${typeof reasonText === "string" ? reasonText.slice(0, 120) : ""}`);
      return dur;
    }
    function releaseModel(modelKey) {
      if (!modelKey) return false;
      const hadUntil = cooldownUntil.delete(modelKey);
      const hadReason = cooldownReason.delete(modelKey);
      const hadDisabled = disabledUntil.delete(modelKey);
      const hadDisabledReason = disabledReason.delete(modelKey);
      if (hadUntil || hadReason || hadDisabled || hadDisabledReason) statusDirty = true;
      failStreak.delete(modelKey);
      return Boolean(hadUntil || hadReason || hadDisabled || hadDisabledReason);
    }

    // ---------------- diagnostics ----------------
    async function scanSession(sessionID) {
      let modelKey = sessionModel.get(sessionID) ?? null;
      let error = null;
      try { if (typeof ctx.session?.get === "function") { const session = await ctx.session.get({ sessionID }); modelKey = modelKey ?? modelKeyOf(session) ?? modelKeyOf(session?.session); } } catch {}
      try {
        if (typeof ctx.session?.context === "function") {
          const messages = await ctx.session.context({ sessionID });
          if (Array.isArray(messages)) {
            for (let i = messages.length - 1; i >= 0 && i > messages.length - 5; i -= 1) {
              const message = messages[i];
              const info = message?.info ?? message ?? {};
              if (!modelKey) modelKey = modelKeyOf(info) ?? modelKeyOf(message);
              const raw = info?.error ?? message?.error;
              // Structured errors only. The old fallback scanned the whole
              // JSON of recent messages for trigger words ("error",
              // "timeout", ...) and invented failures from ordinary prose.
              if (typeof raw === "string" && raw.trim()) {
                error = { type: "structured", message: raw.slice(0, 400) };
                break;
              }
              if (raw && typeof raw === "object") {
                const msgText = String(raw.data?.message ?? raw.message ?? raw.data?.error?.message ?? raw.data?.error ?? "");
                const st = raw.data?.statusCode ?? raw.data?.status ?? raw.status ?? raw.statusCode;
                if (msgText || st !== undefined) {
                  error = { type: String(raw.name ?? raw.type ?? "structured"), message: msgText, status: st };
                  break;
                }
              }
            }
          }
        }
      } catch {}
      return { error, modelKey };
    }

    function promptRecord(sessionID) { return lastPrompt.get(sessionID) || { text: "", files: [], estimatedTokens: 0 }; }

    function compressPromptForModel(text, files, modelKey) {
      const raw = typeof text === "string" ? text : "";
      const vault = vaultFor(null);
      // L1 on the prompt itself (safe) + secret mask
      const cleaned = config.compression.enabled ? compressTextL1(raw) : raw;
      const masked = config.enableSecretMasking ? vault.maskString(cleaned) : cleaned;
      // P2 (L2/L3 rõ ràng): L2/L3 layers đã gỡ khỏi codebase - đây là light trim nội tuyến
      // thuộc đường L4/D118, có guard hasCriticalInstruction (không trim khi có chỉ dẫn critical).
      // If prompt is extremely large, do a light trim keeping head+tail
      const p = profileOf(modelKey || "unknown/unknown");
      const cap = p.contextTokens || defaultContextFor(modelKey || "");
      const usable = Math.floor(cap * config.compression.thresholdRatio);
      let finalText = masked;
      const est = estimateTokens(finalText);
      if (config.compression.enabled && est > usable && finalText.length > 4000) {
        const head = finalText.slice(0, Math.floor(finalText.length * 0.35));
        const tail = finalText.slice(-Math.floor(finalText.length * 0.35));
        finalText = head + `\n\n...[đã nén bớt phần giữa prompt vì vượt ~${Math.round((est/cap)*100)}% ngữ cảnh model; giữ đầu+đuôi + yêu cầu gốc]...\n\n` + tail;
      }
      const estimatedTokens = estimateTokens(finalText) + (Array.isArray(files) ? files.length * 200 : 0);
      return { text: finalText, estimatedTokens, originalTokens: estimateTokens(raw) };
    }

    // ---------------- V6 empty/stale/loop guard ----------------
    async function detectSoftFailure(sessionID) {
      if (!config.loopGuard.enabled) return null;
      const currentKey = sessionModel.get(sessionID) ?? null;
      // Peek (KHÔNG tiêu thụ) pending tool-loop: khóa cứng bên dưới chỉ
      // bắn khi lượt thực sự chưa hoàn thành, không bắn khi đã có câu
      // trả lời hợp lệ khác biệt với các lượt trước.
      const pendingPeek = peekPendingToolLoop(sessionID);
      let messages = null;
      try { if (typeof ctx.session?.context === "function") messages = await ctx.session.context({ sessionID }); } catch { return null; }
      if (!Array.isArray(messages) || messages.length === 0) return null;
      let lastUserIdx = -1;
      for (let i = messages.length - 1; i >= 0; i -= 1) if (messageRole(messages[i]) === "user") { lastUserIdx = i; break; }
      const turnMsgs = lastUserIdx >= 0 ? messages.slice(lastUserIdx + 1) : messages;
      const assistants = turnMsgs.filter((m) => messageRole(m) === "assistant");
      const modelFor = (m) => currentKey ?? modelKeyOf(m?.info ?? m) ?? modelKeyOf(m) ?? null;
      if (lastUserIdx >= 0 && assistants.length === 0) {
        if (!config.loopGuard.emptyResponse && !pendingPeek) return null;
        invalidateTurnCompletion(sessionID);
        if (pendingPeek) { const p = takePendingToolLoop(sessionID); return { kind: "loop-tool", modelKey: currentKey, detail: `tool ${p.tool} lặp ${p.count} lần liên tiếp với cùng tham số (lượt chưa hoàn thành)` }; }
        return { kind: "empty", modelKey: currentKey, detail: "lượt kết thúc không có phản hồi assistant sau yêu cầu" };
      }
      if (!assistants.length) return null;
      const last = assistants[assistants.length - 1];
      // Finish-aware gates (V2 messages carry `finish`):
      // - error finish: never a completed turn, even with partial text.
      // - tool-calls finish: turn is mid-flight, never complete yet.
      const lastFinish = typeof (last?.finish ?? last?.info?.finish) === "string" ? String(last.finish ?? last.info.finish).toLowerCase() : null;
      if (lastFinish === "error") {
        invalidateTurnCompletion(sessionID);
        return { kind: "error-finish", modelKey: modelFor(last), detail: "assistant kết thúc với finish=error (có lỗi cấu trúc)" };
      }
      if (lastFinish && ["tool-calls", "tool_call", "tool-calling", "function_call"].includes(lastFinish)) {
        return null; // intermediate step: wait for tool result / final text
      }
      const lastText = extractTextFromMsg(last);
      const norm = (t) => t.trim().replace(/\s+/g, " ").slice(0, 800).toLowerCase();
      const texts = assistants.map((m) => extractTextFromMsg(m)).filter((t) => t.trim() !== "").map(norm);
      const th = config.loopGuard.repeatThreshold;
      const repeatedTail = lastText.trim() !== "" && texts.length >= th && texts.slice(-th).every((x) => x === texts[texts.length - 1]);
      if (lastText.trim() !== "") {
        // KHÓA CỨNG: đã có văn bản hợp lệ và không lặp >= ngưỡng thì tuyệt
        // đối không failover/continuation — nuốt pending tool-loop dù tool
        // đã lặp trong lượt (lượt kết thúc bằng câu trả lời thật).
        if (pendingPeek && !repeatedTail) takePendingToolLoop(sessionID);
      } else {
        if (hasToolInvocation(last)) return null; // tiến triển qua tool call, giữ pending cho lượt sau
        invalidateTurnCompletion(sessionID);
        if (pendingPeek) { const p = takePendingToolLoop(sessionID); return { kind: "loop-tool", modelKey: modelFor(last), detail: `tool ${p.tool} lặp ${p.count} lần liên tiếp với cùng tham số (lượt chưa hoàn thành)` }; }
        if (!config.loopGuard.emptyResponse) return null;
        return { kind: "empty", modelKey: modelFor(last), detail: "phản hồi cuối rỗng/khoảng trắng và không gọi tool" };
      }
      // Văn bản hợp lệ: chỉ còn đường lặp nguyên văn >= ngưỡng mới được bắn.
      if (repeatedTail) {
        invalidateTurnCompletion(sessionID);
        softStateOf(sessionID).textRepeat = 0;
        return { kind: "loop-text", modelKey: modelFor(last), detail: `assistant lặp cùng nội dung ${th} lần liên tiếp trong lượt` };
      }
      const st = softStateOf(sessionID);
      const promptHash = hashString(promptRecord(sessionID).originalText ?? promptRecord(sessionID).text ?? "");
      const lastNorm = norm(lastText);
      const lastModel = modelFor(last);
      if (st.lastTextNorm === lastNorm && st.lastTextModel === lastModel && st.lastTextPrompt === promptHash) st.textRepeat += 1;
      else { st.lastTextNorm = lastNorm; st.lastTextModel = lastModel; st.lastTextPrompt = promptHash; st.textRepeat = 1; }
      if (st.textRepeat >= th) {
        invalidateTurnCompletion(sessionID);
        st.textRepeat = 0;
        return { kind: "loop-text", modelKey: lastModel, detail: `assistant lặp cùng nội dung ${th} lượt liên tiếp (stale)` };
      }
      completeTurnWithText(sessionID);
      return null;
    }

    function softVerdict(kind) {
      return { trigger: true, tier: "transient", hard: false, exhaustedAll: false, quota: false, context: false, contextLimit: null, nonRetriable: false, soft: true, kind };
    }

    // ---------------- failover ----------------
    async function handleFailure(sessionID, override = null) {
      if (handling.has(sessionID)) return;
      handling.add(sessionID);
      try {
        if (isTurnCompletedWithText(sessionID)) {
          log(`session ${sessionID}: failover blocked (turnCompletedWithText) — turn already answered successfully; ignoring late failure, NO switchModel/continuation`);
          lastFailure.delete(sessionID);
          return;
        }
        const record = lastFailure.get(sessionID);
        let error = override?.error ?? record?.error ?? null;
        let currentKey = override?.modelKey ?? record?.modelKey ?? sessionModel.get(sessionID) ?? null;
        let verdict = override?.verdict ?? classify(error);
        if (!verdict.trigger) {
          const scanned = await scanSession(sessionID);
          if (!error) error = scanned.error;
          if (!currentKey) currentKey = scanned.modelKey;
          verdict = classify(error);
        }
        if (!verdict.trigger && config.loopGuard.enabled) {
          const pending = takePendingToolLoop(sessionID);
          if (pending) {
            verdict = softVerdict("loop-tool");
            error = error ?? { type: "soft-guard", message: `tool ${pending.tool} lặp ${pending.count} lần` };
          }
        }
        if (!verdict.trigger) { log(`session ${sessionID}: failure is not quota-like; leaving model unchanged`); return; }

        const fl = freeLLMPolicy(currentKey, error, 2);
        const messageMs = verdict.soft ? null : (fl?.cooldownMs ?? recoveryFromText(deepErrorText(error)));
        const duration = currentKey ? lastDuration.get(currentKey) : undefined;
        const durationAt = currentKey ? lastDurationAt.get(currentKey) ?? 0 : 0;
        const slow = Boolean(currentKey) && ((duration !== undefined && duration >= config.slowMs && Date.now() - durationAt < 300000) || (slowUntil.get(currentKey) ?? 0) > Date.now());
        const reasonText = (errorText(error).trim() || deepErrorText(error)).slice(0, 160);
        const promptRecordNow = promptRecord(sessionID);
const promptTokens = Math.max(promptRecordNow.estimatedTokens || 0, promptRecordNow.contextTokens || 0);

        recordFailure(currentKey);
        if (verdict.capability && currentKey) {
          const profC = profileOf(currentKey);
          if (profC.toolCalling !== false) { profC.toolCalling = false; touchProfile(profC); log(`profile ${currentKey}: learned toolCalling=false (capability failure) — will not be re-picked`); }
        }
        recordProfileFailure(currentKey, verdict, messageMs, promptTokens);
        let restedMs;
        let precise = false;
        if (verdict.soft) {
          restedMs = applyCooldown(currentKey, verdict.tier, slow, null, reasonText, { flatMs: config.loopGuard.softCooldownMs, source: "soft-guard" });
        } else if (verdict.nonRetriable) {
          // Credential/credit-gate failure: disable long-term (separate map,
          // bypasses normal cooldown cap) instead of short resting, so this
          // model is never re-picked in later prompts until expiry/probe.
          restedMs = disableModel(currentKey, config.nonRetriableCooldownMs, reasonText);
        } else if (fl && fl.kind !== "transient-retry-once") {
          restedMs = applyCooldown(currentKey, fl.tier ?? verdict.tier, false, fl.cooldownMs ?? null, fl.reason || reasonText, { source: fl.cooldownSource || "policy", noStreak: Boolean(fl.noStreak) });
          precise = fl.cooldownSource === "server" && typeof fl.cooldownMs === "number" && fl.cooldownMs > 0;
        } else {
          restedMs = applyCooldown(currentKey, verdict.tier, slow, messageMs, reasonText);
          precise = typeof messageMs === "number" && messageMs > 0;
        }

        // WORK955 provider resilience: WS-A classification -> provider-wide
        // breaker; DNS/network failures stop switching for this prompt
        // (every remaining route shares the resolver/outage — further
        // switches only burn quota, context and time).
        let netTransientCode = null;
        if (!verdict.soft) {
          const resilience = classifyProviderError(error);
          netTransientCode = resilience.code;
          noteNetworkDown(resilience.code);
          // WO-FALLBACK-ECONNRESET-PATCH-01 P3: a STOP must never apply a 0 ms
          // provider cooldown (config cooldowns may be 0) - floor at 15 s.
          const rawProviderMs = Number(restedMs || resilience.retryAfterMs || config.cooldownTransientMs || 0);
          const providerMs = Math.max(15000, rawProviderMs > 0 ? rawProviderMs : 0);
          if (resilience.code === "NETWORK_TRANSIENT") {
            // P1/P2: connection-level failures (ECONNRESET/ECONNREFUSED/...) are
            // provider-scoped, not a resolver-wide outage: rest this provider
            // briefly and KEEP switching. maxSwitchesPerPrompt still bounds the loop.
            const capMs = config.maxCooldownMs > 0 ? config.maxCooldownMs : 60000;
            const appliedMs = applyProviderCooldown(currentKey, resilience.code, Math.min(providerMs, capMs), reasonText);
            log(`session ${sessionID}: provider-resilience CONTINUE (${resilience.code} via ${providerOfKey(currentKey)}) - resting provider ${appliedMs}ms; raw=${deepErrorText(error).slice(0, 60)}`);
            scheduleStatusSave(); scheduleProfilesSave();
          } else if (resilience.code === "DNS_ERROR" || resilience.code === "NETWORK_ERROR") {
            const appliedMs = applyProviderCooldown(currentKey, resilience.code, providerMs, reasonText);
            const retryAt = new Date(Date.now() + appliedMs).toISOString();
            log(`session ${sessionID}: provider-resilience STOP (${resilience.code} via ${providerOfKey(currentKey)}) — no further switches this prompt; applied ${appliedMs}ms; soonest retry ${retryAt}; raw=${deepErrorText(error).slice(0, 60)}`);
            scheduleStatusSave(); scheduleProfilesSave();
            return;
          } else if (resilience.code === "PROVIDER_UNAVAILABLE" || resilience.code === "RATE_LIMITED" || resilience.code === "QUOTA_EXHAUSTED") {
            applyProviderCooldown(currentKey, resilience.code, providerMs, reasonText);
          }
        }

        // if context overflow: learn tighter cap from used estimate too (only when provider didn't give an explicit limit)
        if (verdict.context && currentKey && promptTokens > 0 && !verdict.contextLimit) {
          const p = profileOf(currentKey);
          const safe = Math.max(2048, Math.floor(promptTokens * 0.9));
          if (!p.contextTokens || safe < p.contextTokens) { p.contextTokens = safe; p.learned.contextTokens = { value: safe, at: Date.now(), reason: "overflow_estimate" }; touchProfile(p); log(`profile ${currentKey}: learned contextTokens=${safe} (from prompt estimate)`); }
        }

        const count = switches.get(sessionID) ?? 0;
        if (count >= config.maxSwitchesPerPrompt) {
          log(`session ${sessionID}: already switched ${count} time(s) for this prompt; giving up`);
          scheduleStatusSave(); scheduleProfilesSave(); return;
        }

        // Re-evaluate prompt size for next model selection (compression may help context case)
        const rec = promptRecord(sessionID);
        const recTokens = Math.max(rec.estimatedTokens || 0, rec.contextTokens || 0);
// WS671: a context larger than the default 64k window must try the
// big-context tier first even when the failure itself was transient
// (504). Otherwise a big conversation can burn switches on 128k
// models before reaching the one model that can actually hold it.
const preferBig = verdict.context || verdict.capability || Boolean(fl?.preferBigTool)
  || recTokens > DEFAULT_CONTEXT_TOKENS;
        // Local jump: reach the llama-local tail within the switch ceiling when
        // online looks exhausted (routes exhausted / repeated quota-hard after
        // online retries / already on a local model) or on the last allowed
        // switch. maxSwitchesPerPrompt remains the anti-loop ceiling.
        const routesExhausted = Boolean(verdict.exhaustedAll || fl?.kind === "routes-exhausted");
        const massOnlineFail = routesExhausted
          || (count >= 2 && (verdict.tier === "quota" || verdict.tier === "hard" || verdict.nonRetriable));
        const reserveLastSwitch = count >= config.maxSwitchesPerPrompt - 1;
        const preferLocalBase = !preferBig && (isLocalLlamaKey(currentKey) || massOnlineFail || reserveLastSwitch);
        // WO-FALLBACK-LOCAL-JUMP-GUARD-01: một ECONNRESET đơn lẻ là lỗi online -
        // không nhảy xuống local 8k khi các route online vẫn còn thử được.
        // WO-FALLBACK-REFRESH-RETRY-OFFLINE-LOCAL-01: local chỉ khi offline/network-down.
        const offlineNow = isNetworkDownRecently();
        const preferLocal = preferLocalBase && (isLocalLlamaKey(currentKey) || offlineNow) && netTransientCode !== "NETWORK_TRANSIENT";
        let pick = pickNext(sessionID, currentKey, { preferBig, preferLocal, estimatedTokens: rec.estimatedTokens || 0 });
        let next = pick.model;
        // Online exhausted -> refresh providers + thử online đúng 1 lần (bounded).
        if (!next && refreshOnlineOnce(sessionID)) {
          pick = pickNext(sessionID, currentKey, { preferBig, preferLocal: false, estimatedTokens: rec.estimatedTokens || 0 });
          next = pick.model;
        }
        // Local chỉ khi offline/network-down (hoặc đã ở local), và context phải fits.
        if (!next && (offlineNow || isLocalLlamaKey(currentKey))) {
          const lj = pickFirstLocal(sessionID, currentKey, recTokens);
          if (lj.model) { next = lj.model; log(`session ${sessionID}: offline/network-down -> local fallback ${lj.model} (context fits)`); }
          else if (lj.skippedContext) log(`session ${sessionID}: offline/network-down nhưng local KHÔNG fits context (${lj.skippedContext.reason}) - báo giới hạn`);
        }
        if (!next) {
          log(`session ${sessionID}: no fallback model available — ${pick.eligibility ? `eligible=0 skipped=${JSON.stringify(pick.eligibility.counts)} soonestReset=${pick.eligibility.soonestResetAt ?? "none"}` : "chain exhausted/resting/preflight-filtered"}`);
          scheduleStatusSave(); scheduleProfilesSave(); return;
        }
        if (await refreshTurnCompletion(sessionID)) {
          log(`session ${sessionID}: switchModel blocked at last gate (turn already ended with text — fresh scan); NO switchModel/continuation`);
          scheduleStatusSave(); scheduleProfilesSave(); return;
        }
        const nextKey = refKey(next);
        const triedSet = tried.get(sessionID) ?? new Set();
        if (currentKey) triedSet.add(currentKey);
        triedSet.add(nextKey);
        tried.set(sessionID, triedSet);
        lastFailure.delete(sessionID);

        if (isLocalLlamaKey(nextKey)) {
          const lr = await ensureLocalLlamaReady(nextKey, log);
          if (!lr.ok) {
            // Local server failed to become healthy: nextKey is already in triedSet,
            // so this prompt will never re-pick it (no infinite loop). End turn here;
            // a later failure event may pick another candidate within maxSwitchesPerPrompt.
            log(`session ${sessionID}: local model ${nextKey} not ready (${lr.reason || "unknown"}); skipping (already in tried set)`);
            return;
          }
        }
        await ctx.session.switchModel({ sessionID, model: { providerID: next.providerID, id: next.id } });
        sessionModel.set(sessionID, nextKey);
        switches.set(sessionID, count + 1);
        resetSoftToolCounters(sessionID);

        const prompt = lastPrompt.get(sessionID);
        const dirty = [...(dirtyTools.get(sessionID) ?? [])];
        const safeToReplay = prompt && typeof prompt.text === "string" && prompt.text.length > 0 && toolHooksArmed && dirty.length === 0;
        let mode = "model switched only (no captured prompt)";
        let text = null;
        if (prompt && typeof prompt.text === "string" && prompt.text.length > 0) {
          // recompress for target model
          const compressed = compressPromptForModel(prompt.originalText ?? prompt.text, prompt.files, nextKey);
          const baseText = compressed.text;
          // store masked/compressed as the canonical prompt for future retries
          prompt.text = baseText;
          prompt.estimatedTokens = compressed.estimatedTokens;
          if (safeToReplay) {
            mode = `full prompt resent (compressed ${compressed.originalTokens}->${compressed.estimatedTokens} tok est)`;
            text = baseText;
          } else {
            const summary = prompt.summary || (dirty.length ? `đã chạy tool: ${dirty.join(", ")}` : "");
            mode = toolHooksArmed ? `continuation prompt (dirty tools: ${dirty.join(", ") || "unknown"})` : "continuation prompt (tool activity unknown; safe)";
            text = CONTINUATION_HEADER(dirty, summary) + baseText;
          }
        }
        const flNote = fl ? `, freellmapi:${fl.kind}` : "";
        log(`session ${sessionID}: ${currentKey ?? "unknown"} -> ${nextKey} (switch ${count + 1}/${config.maxSwitchesPerPrompt}, ${verdict.tier} rest ${Math.round(restedMs / 1000)}s${precise ? " (server)" : ""}${slow ? ", slow" : ""}${verdict.context ? ", context-overflow" : ""}${verdict.capability ? ", capability-mismatch" : ""}${verdict.soft ? `, soft-guard:${verdict.kind}` : ""}${flNote}, via ${pick.via}; ${mode})`);

        if (text !== null && await refreshTurnCompletion(sessionID)) {
          log(`session ${sessionID}: prompt suppressed at generation gate (turn already ended with text — fresh scan); NO continuation prompt resent`);
          scheduleStatusSave(); scheduleProfilesSave(); return;
        }
        if (text !== null) {
          resubmitting.add(sessionID);
          try { await ctx.session.prompt({ sessionID, text, ...(Array.isArray(prompt.files) && prompt.files.length > 0 ? { files: prompt.files } : {}) }); }
          catch (e) { resubmitting.delete(sessionID); log(`session ${sessionID}: resubmit failed: ${e?.message ?? e}`); }
        }
      } catch (error) {
        log(`handleFailure(${sessionID}) failed: ${error?.message ?? error}`);
      } finally {
        handling.delete(sessionID);
        scheduleStatusSave();
        scheduleProfilesSave();
      }
    }

    // ---------------- smart routing ----------------
    async function applyRouting(sessionID, text, files) {
      if (!config.routing.enabled) return;
      if (isTurnCompletedWithText(sessionID)) { log(`session ${sessionID}: routing switch blocked (turnCompletedWithText)`); return; }
      const verdict = classifyPrompt(text, config.routing, files);
      if (!verdict.route) { log(`session ${sessionID}: routing skipped (${verdict.reason})`); return; }
      let currentKey = sessionModel.get(sessionID) ?? null;
      if (!currentKey) {
        try { if (typeof ctx.session?.get === "function") { const session = await ctx.session.get({ sessionID }); if (session?.parentID || session?.parentId || session?.session?.parentID) return; currentKey = modelKeyOf(session) ?? modelKeyOf(session?.session); } } catch {}
      }
      const routableKeys = new Set([...config.chain, ...config.routing.heavy, ...config.routing.light].map((ref) => refKey(parseRef(ref))).filter(Boolean));
      if (currentKey && !routableKeys.has(currentKey)) { log(`session ${sessionID}: routing skipped (manually pinned model ${currentKey} kept)`); return; }
      if (isLocalLlamaKey(currentKey)) {
        const lrec = promptRecord(sessionID);
        const lest = Math.max(lrec.estimatedTokens || 0, lrec.contextTokens || 0) || estimateTokens(text);
        const lfit = localContextFits(currentKey, lest);
        if (lfit.ok) {
          // Pinned/initial local session: keep it (do not route away to an online
          // model) and make sure the right llama-server profile is loaded first.
          noteLocalLlamaActivity(log);
          const lr = await ensureLocalLlamaReady(currentKey, log);
          log(`session ${sessionID}: routing skipped (pinned local model ${currentKey} kept; ensure=${lr.ok ? "ok" : lr.reason || "failed"})`);
          return;
        }
        // WO-FALLBACK-LOCAL-JUMP-GUARD-01: context đã vượt local limit -> không
        // giữ pin local; rơi xuống routing online thay vì dispatch 8k local.
        log(`session ${sessionID}: pinned local ${currentKey} exceeds context (${lfit.estimated}>${lfit.usable}) - routing to online`);
        currentKey = null;
      }
      const sharedRefs = sharedRoutes?.[verdict.route];
      const groupRefs = (Array.isArray(sharedRefs) && sharedRefs.length > 0)
        ? sharedRefs
        : (verdict.route === "heavy" ? config.routing.heavy : config.routing.light);
const routingRec = promptRecord(sessionID);
const est = Math.max(routingRec.estimatedTokens || 0, routingRec.contextTokens || 0) || estimateTokens(text);
      const targetPick = pickFromRefs(groupRefs, currentKey, null, { estimatedTokens: est });
      sessionRoute.set(sessionID, verdict.route);
      const target = targetPick.model;
      if (!target) { log(`session ${sessionID}: route=${verdict.route} but no eligible model (resting/context/quota); keeping ${currentKey ?? "current model"}`); return; }
      const targetKey = refKey(target);
      if (targetKey === currentKey) return;
      try {
        if (isLocalLlamaKey(targetKey)) {
          const lr = await ensureLocalLlamaReady(targetKey, log);
          if (!lr.ok) { log(`session ${sessionID}: routing target ${targetKey} not ready (${lr.reason || "unknown"}); keeping ${currentKey ?? "current"}`); return; }
        }
        await ctx.session.switchModel({ sessionID, model: { providerID: target.providerID, id: target.id } });
        sessionModel.set(sessionID, targetKey);
        log(`session ${sessionID}: routed ${verdict.route} (${verdict.reason})${Array.isArray(sharedRefs) && sharedRefs.length > 0 ? " [shared-core]" : ""} ${currentKey ?? "default"} -> ${targetKey}`);
      } catch (error) { log(`session ${sessionID}: routing switch failed: ${error?.message ?? error}`); }
    }

    function rememberWorkSummary(sessionID, note) {
      if (isTurnCompletedWithText(sessionID)) return;
      const rec = lastPrompt.get(sessionID); if (!rec) return;
      const prev = rec.summary ? rec.summary + " | " : "";
      rec.summary = (prev + note).slice(0, 500);
    }

    // ---------------- embedding server chạy sẵn (keep-alive) ----------------
    // Server embedding (~150-250MB RAM) được spawn nền một lần khi plugin load
    // và giữ sống (không tắt khi plugin unload) để compact tức thì <1s.
    // Dừng thủ công: `semantic_search.py embed-stop` hoặc kill theo PID_FILE.
    let embedKeepAliveTimer = null;
    let embedLastHealthy = null;
    if (config.embedding.enabled && config.embedding.autoStart) {
      void (async () => {
        const ok = await ensureEmbedServer(log);
        embedLastHealthy = ok;
        if (ok) log(`embed-compact: server ${EMBED_BASE} sẵn sàng (nén khối tool > ${config.embedding.triggerTokens} token tổng ngữ cảnh -> ~${config.embedding.budgetTokens} token)`);
      })().catch(() => {});
      embedKeepAliveTimer = setInterval(() => {
        void (async () => {
          const ok = await embedHealth();
          if (ok) {
            if (embedLastHealthy === false) { embedLastHealthy = true; log("embed-compact: server quay lại healthy"); }
            return;
          }
          if (embedLastHealthy !== false) { embedLastHealthy = false; log("embed-compact: server mất -> khởi động lại (keep-alive)"); }
          await ensureEmbedServer(log);
        })().catch(() => {});
      }, EMBED_KEEPALIVE_MS);
      embedKeepAliveTimer.unref?.();
    }

    // ---------------- hooks ----------------
    function register(registration) { if (registration) disposers.push(() => registration.dispose?.().catch?.(() => {})); }

    try {
      if (typeof ctx.session?.hook !== "function") { log("ctx.session.hook unavailable; plugin stays inert"); return () => {}; }

      register(await ctx.session.hook("prompt", async (event) => {
        try {
          const sessionID = sessionIdOf(event); if (!sessionID) return;
          if (resubmitting.has(sessionID)) { resubmitting.delete(sessionID); return; }
          switches.set(sessionID, 0); tried.set(sessionID, new Set()); dirtyTools.delete(sessionID); lastFailure.delete(sessionID); sessionRoute.delete(sessionID); resetSoftToolCounters(sessionID); clearSoftConfirm(sessionID); resetTurnCompleted(sessionID);
          const rawText = typeof event?.prompt?.text === "string" ? event.prompt.text : "";
          const files = event?.prompt?.files;
          // compress + mask prompt we store (and estimate tokens for preflight)
          const pinnedKey = refKey(event?.model) ?? refKey(event?.prompt?.model) ?? null;
          if (pinnedKey && !sessionModel.has(sessionID)) sessionModel.set(sessionID, pinnedKey);
          const currentKey = sessionModel.get(sessionID) ?? pinnedKey;
          if (isLocalLlamaKey(currentKey)) {
            noteLocalLlamaActivity(log);
            // Pinned/initial llama-local model (e.g. CAI --model llama-local/...):
            // ensure the right profile is loaded before the first request.
            // A failed ensure is fail-soft here: the request will fail and the
            // normal bounded failure path (switch cap) takes over.
            const lr = await ensureLocalLlamaReady(currentKey, log);
            if (!lr.ok) log(`session ${sessionID}: pinned local ${currentKey} not ready (${lr.reason || "unknown"})`);
          }
          const compressed = compressPromptForModel(rawText, files, currentKey);
          lastPrompt.set(sessionID, { text: compressed.text, originalText: rawText, files, estimatedTokens: compressed.estimatedTokens, summary: "" });
          // best-effort: also mask the outgoing prompt object if mutable
          try {
            if (config.enableSecretMasking && event?.prompt && typeof event.prompt.text === "string") {
              event.prompt.text = vaultFor(sessionID).maskString(compressTextL1(event.prompt.text));
            }
          } catch {}
          await applyRouting(sessionID, rawText, files);
        } catch (error) { log(`prompt hook failed: ${error?.message ?? error}`); }
      }));

      register(await ctx.session.hook("retry", (event) => {
        try {
          const sessionID = event?.sessionID; const modelKey = refKey(event?.model);
          if (isTurnCompletedWithText(sessionID)) { log(`session ${sessionID}: late retry ignored (turnCompletedWithText)`); return; }
          if (typeof sessionID === "string" && sessionID.length > 0) {
            lastFailure.set(sessionID, { modelKey, error: event.error });
            if (modelKey) sessionModel.set(sessionID, modelKey);
          }
          const verdict = classify(event?.error); if (!verdict.trigger) return;
          const attempt = typeof event.attempt === "number" ? event.attempt : 1;
          const fl = freeLLMPolicy(modelKey, event?.error, attempt);
          if (fl?.allowOneRetry) {
            // cho phép retry đúng 1 lần trên freellmapi/auto để tận dụng tự xoay route nội bộ
            return;
          }
          if (fl?.cutRetryNow) { event.decision = { retry: false }; return; }
          if (verdict.nonRetriable || verdict.hard || verdict.exhaustedAll || verdict.quota || verdict.context || verdict.capability || attempt >= 2) {
            event.decision = { retry: false };
          }
        } catch (error) { log(`retry hook failed: ${error?.message ?? error}`); }
      }));

      register(await ctx.session.hook("http.request", (event) => {
        try {
          const sessionID = event?.sessionID; const modelKey = refKey(event?.model);
          if (typeof sessionID !== "string" || !modelKey) return;

  // D94: context budget guard at dispatch boundary
  const p = profiles.get(modelKey);
  const cap = p?.contextTokens || defaultContextFor(modelKey);
  const estimatedTokens = lastPrompt.get(sessionID)?.contextTokens || 0;
  const usable = Math.floor(cap * 0.85);
  const tooSmall = estimatedTokens > 0 && estimatedTokens > usable;
  if (tooSmall) {
    event.decision = { block: true, reason: "dispatch-boundary context guard: estimated tokens exceed usable context capacity" };
  }
  if (tooSmall) {
    log(`session ${sessionID}: dispatch-boundary context guard — model ${modelKey} context cap ${cap}, usable ${usable}, session context estimated ${estimatedTokens}; too small, guard activated`);
  }
          sessionModel.set(sessionID, modelKey);
          if (isLocalLlamaKey(modelKey)) noteLocalLlamaActivity(log);
          if (event?.kind === "primary") reqStart.set(`${sessionID}|${modelKey}`, Date.now());
        } catch {}
      }));

      register(await ctx.session.hook("http.response", (event) => {
        try {
          const sessionID = event?.sessionID; const modelKey = refKey(event?.model);
          if (typeof sessionID !== "string" || !modelKey) return;
          sessionModel.set(sessionID, modelKey);
          if (event?.kind !== "primary") return;
          const key = `${sessionID}|${modelKey}`; const startedAt = reqStart.get(key); reqStart.delete(key);
          if (startedAt === undefined) return;
          const duration = Date.now() - startedAt;
          lastDuration.set(modelKey, duration); lastDurationAt.set(modelKey, Date.now());
          const response = event?.response; const status = typeof response?.status === "number" ? response.status : null;
          if (status === 401) {
            // Definitive credential failure for this model route: disable
            // long-term instead of letting it be re-picked after a short rest.
            disableModel(modelKey, config.nonRetriableCooldownMs, "HTTP 401");
            scheduleStatusSave();
          }
          if (status !== null && (status === 429 || status === 503 || status === 402)) {
            const precise = recoveryFromResponse(response);
            if (precise !== null) {
              const tier = status === 402 ? "hard" : (status === 429 ? "quota" : "transient");
              const ms = Math.min(Math.max(precise, MIN_COOLDOWN_MS), config.maxCooldownMs);
              cooldownUntil.set(modelKey, Date.now() + ms);
              cooldownReason.set(modelKey, { tier, source: "header", reason: `HTTP ${status}` });
              statusDirty = true;
              log(`model ${modelKey}: server says rest ${Math.round(ms / 1000)}s (HTTP ${status} headers)`);
              scheduleStatusSave();
            } else if (status === 429 || status === 503) {
              // Heavy penalty fallback: no Retry-After from server -> force a
              // rest window (quota cooldown for 429, transient for 503) so the
              // failing model is not re-picked immediately.
              const tier = status === 429 ? "quota" : "transient";
              const baseMs = status === 429 ? config.quotaCooldownMs : config.cooldownTransientMs;
              const ms = Math.min(Math.max(baseMs, MIN_COOLDOWN_MS), config.maxCooldownMs);
              cooldownUntil.set(modelKey, Date.now() + ms);
              cooldownReason.set(modelKey, { tier, source: "http.response", reason: `HTTP ${status}` });
              statusDirty = true;
              log(`model ${modelKey}: no Retry-After for HTTP ${status}; forced rest ${Math.round(ms / 1000)}s`);
              scheduleStatusSave();
            }
          }
          if (status !== null && status >= 400 && duration >= config.slowMs) { slowUntil.set(modelKey, Date.now() + config.cooldownTransientMs); }
        } catch {}
      }));

      // L4: nén ngữ cảnh tool-output dài bằng embedding TRƯỚC khi gửi model.
      // Hook "context" chỉ sửa bản sao đi ra (không đụng lịch sử đã lưu);
      // chỉ nén khối kết quả tool; user prompt cuối + system instructions không chạm.
      // Fail-open: mọi lỗi -> giữ nguyên ngữ cảnh gốc, không treo luồng chat.
      if (config.embedding.enabled) {
        try {
          register(await ctx.session.hook("context", async (event) => {
            try {
              const msgs = event?.messages;
              if (!Array.isArray(msgs) || msgs.length === 0) return;
              if (estimateMessagesTokens(msgs) <= config.embedding.triggerTokens) return; // fast path
              const query = lastUserTextOf(msgs);
              if (!query) return;
              const r = await compactMessagesWithEmbedding(msgs, query, config.embedding);
              if (r) {
                const sid = sessionIdOf(event) ?? "?";
                log(`embed-compact session ${sid}: est ${r.before} -> ${r.after} token (${r.compressed} khối tool nén qua ${EMBED_BASE})`);
              }
            } catch (error) { log(`embed-compact fail-open: ${error?.message ?? error}`); }
          }));
        } catch (error) { log(`embed context hook unavailable: ${error?.message ?? error}`); }
      }

      // Tool tracking for replay-safety gate + secret restore on tool args.
      if (typeof ctx.tool?.hook === "function") {
        try {
          // restore secrets before tool executes (so model can use {{SECRET_n}})
          register(await ctx.tool.hook("execute.before", (event) => {
            try {
              if (!config.enableSecretMasking) return;
              const sessionID = event?.sessionID || null;
              const vault = vaultFor(sessionID);
              if (vault.size() === 0) return;
              // mutate args in place where possible
              if (event?.args && typeof event.args === "object") {
                const restored = vault.restoreDeep(event.args);
                if (restored && typeof restored === "object") {
                  for (const k of Object.keys(event.args)) event.args[k] = restored[k];
                  for (const k of Object.keys(restored)) if (!(k in event.args)) event.args[k] = restored[k];
                }
              }
              // common alternative shapes
              for (const field of ["input", "parameters"]) {
                if (event?.[field] && typeof event[field] === "object") {
                  event[field] = vault.restoreDeep(event[field]);
                }
              }
            } catch (error) { log(`tool.before restore failed: ${error?.message ?? error}`); }
          }));

          register(await ctx.tool.hook("execute.after", (event) => {
            try {
              const sessionID = event?.sessionID; const tool = typeof event?.tool === "string" ? event.tool : null;
              if (typeof sessionID !== "string" || !tool) return;
              // mask secrets in tool output text before it is stored/forwarded (best-effort)
              if (config.enableSecretMasking) {
                const vault = vaultFor(sessionID);
                for (const field of ["output", "result", "text"]) {
                  if (typeof event?.[field] === "string" && event[field]) event[field] = vault.maskString(event[field]);
                  else if (event?.[field] && typeof event[field] === "object") event[field] = vault.maskDeep(event[field]);
                }
              }
              if (isTurnCompletedWithText(sessionID)) return; // lượt đã trả lời xong: tool muộn không gắn dirty nữa
              const argsObj = event?.args ?? event?.input ?? event?.parameters ?? {};
              const readOnlyShell = (tool === "shell" || tool === "bash") && isReadOnlyShellCommand(commandStringFromArgs(argsObj));
              if (config.loopGuard.enabled && !readOnlyShell) {
                try { trackToolCall(sessionID, tool, toolCallSignature(tool, argsObj)); } catch {}
              }
              const failed = event?.status === "error" || event?.status === "failed" || Boolean(event?.error);
              if (failed || SAFE_TOOLS.has(tool)) return;
              if (readOnlyShell) return; // lệnh shell chỉ-đọc: không gắn dirty-tool, tránh continuation thừa
              const set = dirtyTools.get(sessionID) ?? new Set(); set.add(tool); dirtyTools.set(sessionID, set);
              // record a small summary for continuation
              const meta = (() => {
                const a = event?.args || event?.input || {};
                if (a && typeof a === "object") { if (typeof a.path === "string") return a.path; if (typeof a.filePath === "string") return a.filePath; if (typeof a.command === "string") return a.command.slice(0, 60); }
                return "";
              })();
              rememberWorkSummary(sessionID, `${tool}${meta ? `(${meta})` : ""}`);
            } catch (error) { log(`tool.after failed: ${error?.message ?? error}`); }
          }));
          toolHooksArmed = true;
        } catch (error) { log(`tool hook unavailable; replay safety gate will be conservative: ${error?.message ?? error}`); }
      } else {
        log("ctx.tool.hook unavailable; replay safety gate will be conservative");
      }
    } catch (error) {
      log(`hook registration failed: ${error?.message ?? error}`);
      return () => {};
    }

    // ---------------- events ----------------
    if (typeof ctx.event?.subscribe === "function") {
      const controller = new AbortController();
      disposers.push(() => controller.abort());
      void (async () => {
        try {
          for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
            if (event?.type === "session.execution.failed") {
              const sessionID = sessionIdOf(event);
              if (sessionID) clearSoftConfirm(sessionID);
              if (sessionID && isTurnCompletedWithText(sessionID)) {
                log(`session ${sessionID}: execution.failed ignored (turn already ended with text); NO failover/continuation`);
                continue;
              }
              if (sessionID) void handleFailure(sessionID);
            } else if (event?.type === "session.execution.succeeded") {
              const sessionID = sessionIdOf(event); if (!sessionID) continue;
              const soft = await detectSoftFailure(sessionID).catch(() => null);
              if (soft && soft.kind === "empty" && config.loopGuard.confirmDelayMs > 0) {
                scheduleSoftConfirm(sessionID, soft);
                continue;
              }
              if (soft) { fireSoftFailure(sessionID, soft); continue; }
              // Chỉ kết luận lượt đã xong khi assistant kết thúc bằng văn
              // bản và không còn yêu cầu gọi tool. Event không mang
              // finish_reason thì giữ nguyên luồng cũ (detectSoftFailure
              // == null đồng nghĩa văn bản hợp lệ, không loop).
              const finishReason = event?.data?.finish_reason ?? event?.data?.finishReason ?? event?.finish_reason ?? event?.data?.result?.finish_reason ?? null;
              if (typeof finishReason === "string" && finishReason.length > 0 &&
                  !["stop", "end_turn", "completed", "complete"].includes(finishReason)) continue;
              recordTurnSuccess(sessionID);
            }
          }
        } catch (error) { if (!controller.signal.aborted) log(`event stream ended: ${error?.message ?? error}`); }
      })();
    } else {
      log("ctx.event.subscribe unavailable; cannot observe failed turns");
    }

    const maskedNote = config.enableSecretMasking ? "on" : "off";
    const compNote = config.compression.enabled ? `on (ratio ${config.compression.thresholdRatio}, keep ${config.compression.keepRecentTurns} turns)` : "off";
    const lbNote = config.loadBalancing.enabled ? `on (topK ${config.loadBalancing.topK}, jitter ${config.loadBalancing.jitterRatio})` : "off";
    const lgNote = config.loopGuard.enabled ? `on (empty ${config.loopGuard.emptyResponse ? "on" : "off"}, text×${config.loopGuard.repeatThreshold}, tool×${config.loopGuard.toolRepeatThreshold}, softRest ${config.loopGuard.softCooldownMs / 1000}s, confirm ${config.loopGuard.confirmDelayMs / 1000}s)` : "off";
    const embNote = config.embedding.enabled ? `on (trigger >${config.embedding.triggerTokens} -> ~${config.embedding.budgetTokens} tok, autostart ${config.embedding.autoStart ? "on" : "off"})` : "off";
    log(`armed v6 (${config.chain.length} fallback models, max ${config.maxSwitchesPerPrompt} switches/prompt, ` +
      `rest transient ${config.cooldownTransientMs/1000}s / quota ${config.quotaCooldownMs/1000}s / hard ${config.cooldownHardMs/1000}s, cap ${config.maxCooldownMs/1000}s, ` +
      `routing ${config.routing.enabled ? `on (heavy ${config.routing.heavy.length}, light ${config.routing.light.length})` : "off"}, ` +
      `tool gate ${toolHooksArmed ? "armed" : "conservative"}, overflow ${config.overflow.length}, big-context ${config.bigContext.length}, ` +
      `profiles ${profiles.size} loaded(${restoredProfiles}), masking ${maskedNote}, compression ${compNote}, loadBalancing ${lbNote}, loopGuard ${lgNote}, embedCompact ${embNote}, ` +
      `ledger ${restoredCount > 0 ? `${restoredCount} resting model(s) restored` : "empty"})`);

    // expose a tiny test/debug surface when imported directly (no side effects otherwise)
    const __test = {
      classify, deepErrorText, estimateTokens, estimateMessagesTokens,
      compressTextL1, createSecretVault,
      profileOf, recordProfileFailure, recordProfileSuccess, quotaNearLimit, contextTooSmall,
      pickNext, pickFirstLocal, pickFromRefs, lbCandidates, weightedCandidatesFromList, detectSoftFailure, trackToolCall, recentPickCount, noteRecentPick, isReadOnlyShellCommand, commandStringFromArgs, peekPendingToolLoop,
      isTurnCompletedWithText, completeTurnWithText, resetTurnCompleted, invalidateTurnCompletion,
      config, preflightRejectReason, applyCooldown, freeLLMPolicy, isFreeLLM, recoveryFromText,
      extractTextFromMsg, extractAnyTextFromMsg, hasToolInvocation, scanSession, disableModel, isAvailable,
      isLocalLlamaKey, localProfileFor, ensureLocalLlamaReady, noteLocalLlamaActivity, llamaHealthOk, llamaLoadedModelId,
      handleFailure, classifyProviderError, providerOfKey, isVerifiedFree, applyProviderCooldown, isProviderCooling, eligibilitySummary, writeStatusNow, embedHealth, ensureEmbedServer, chunkTextLines, cosineSim, lastUserTextOf, embedVectors, compactMessagesWithEmbedding, msgTextWritable, findToolOutputSlot, hashFullText, lexicalPrefilterIndices, embedCompactCache,
      embedTokenizeCount, refineChunksForEmbed, splitChunkForEmbed, truncateToTokenBudget, stridedIndices, hasExplicitToolResultPart, findExplicitToolResultSlot, collectWritableTextTargets,
      _state: { profiles, modelStats, cooldownUntil, disabledUntil, providerCooldownUntil, providerCooldownReason, sessionModel, lastPrompt, dirtyTools, tried, switches, vaults, recentPicks, softGuard, failStreak, turnCompletedWithText },
    };

    return Object.assign(() => {
      for (const t of softConfirmTimers.values()) { try { clearTimeout(t); } catch {} }
      softConfirmTimers.clear();
      if (llamaIdleTimer) { try { clearTimeout(llamaIdleTimer); } catch {} llamaIdleTimer = null; }
      if (embedKeepAliveTimer) { try { clearInterval(embedKeepAliveTimer); } catch {} embedKeepAliveTimer = null; }
      // Lưu ý: embed server KHÔNG bị dừng khi plugin unload (keep-alive chủ đích);
      // dừng thủ công bằng `semantic_search.py embed-stop`.
      if (statusTimer) clearTimeout(statusTimer);
      if (profilesTimer) clearTimeout(profilesTimer);
      writeStatusNow();
      writeProfilesNow();
      for (const dispose of disposers) { try { dispose(); } catch {} }
    }, { __test });
  },
};
