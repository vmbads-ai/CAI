#!/usr/bin/env node
// Cai report clipboard: copy a completed CAI report into the system clipboard.
// Exit codes: 0 ok/dedupe-skip | 2 no backend or copy failed | 3 readback mismatch/unavailable | 4 invalid/blocked file
// Combined WORK payload (WS835-R3): copy the completed FINAL report exactly once.
//   node scripts/cai-report-clipboard.mjs --path <FINAL-REPORT.md> --combined-report --short-handoff <SHORT.md>
// Combined mode requires exactly one SHORT handoff at the end of the report and
// rejects --force so one completed WORK cannot be written to the clipboard twice.
// Global report contract (WS835-B1-COMMIT Phase B): every copied payload starts
// with the keyword `report:` exactly once; readback is verified against the
// prefixed payload hash, not exit code alone.
// Default ChatGPT flow (WS835-B1-R2): --short-only copies ONLY the SHORT
// handoff file (prefixed); the full FINAL report stays in the repository and
// is not required as clipboard content. Combined mode remains opt-in.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BYTES = 5 * 1024 * 1024;
const DENY_NAME = /(^|\.)env($|\.)|secret|token|credential|private|id_rsa|id_ed25519|\.pem$|\.key$/i;
const DENY_CONTENT = /BEGIN (RSA |OPENSSH |EC |PGP )?PRIVATE KEY/;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const die = (code, msg) => { console.error(`clipboard: ${msg}`); process.exit(code); };
const COMBINED_HEADING = "## CHATGPT HANDOFF — READY TO COPY";
const FULL_HANDOFF_TITLE = "# CAI-CHATGPT-HANDOFF.md — Bản đầy đủ";
const REPORT_PREFIX_CORE = Buffer.from("report:", "utf8");
const REPORT_PREFIX = Buffer.from("report:\n", "utf8");
// Idempotent prefix: a source already starting with `report:` is sent as-is,
// so the keyword can never be duplicated by a re-copy.
function payloadFor(buf) {
  return buf.length >= REPORT_PREFIX_CORE.length && buf.subarray(0, REPORT_PREFIX_CORE.length).equals(REPORT_PREFIX_CORE)
    ? buf
    : Buffer.concat([REPORT_PREFIX, buf]);
}

function countOccurrences(text, needle) {
  return needle ? text.split(needle).length - 1 : 0;
}
function normalizeText(text) {
  return text.replace(/\r\n/g, "\n");
}
// A combined payload is WORK REPORT first, then exactly one SHORT handoff as
// the final fenced block. The embedded SHORT must match the companion SHORT
// file byte-for-byte after line-ending and trailing-newline normalization.
function validateCombinedReport(buf, shortBuf, shortPath) {
  const text = normalizeText(buf.toString("utf8"));
  const shortCore = normalizeText(shortBuf.toString("utf8")).replace(/\n+$/, "");
  if (!shortCore) die(4, `combined report short handoff is empty: ${shortPath}`);
  if (countOccurrences(text, COMBINED_HEADING) !== 1)
    die(4, "combined report must contain exactly one SHORT handoff heading at the end");
  if (text.includes(FULL_HANDOFF_TITLE))
    die(4, "combined report must not embed the FULL handoff");
  if (countOccurrences(text, shortCore) !== 1)
    die(4, "combined report must contain the current SHORT handoff exactly once");
  const fence = "```markdown\n" + shortCore + "\n```";
  if (!text.trimEnd().endsWith(fence))
    die(4, "combined report must end with the fenced SHORT handoff");
  return { shortSha256: sha256(shortBuf), headingCount: 1, embeddedCount: 1 };
}
// SHORT-only payload (default ChatGPT flow): the clipboard receives only the
// SHORT handoff file itself. It must be recognizably a SHORT handoff, not a
// FINAL report with an embedded copy.
function validateShortOnly(buf) {
  const text = normalizeText(buf.toString("utf8"));
  const firstLine = text.split("\n").find((l) => l.trim()) || "";
  if (!/^# CAI CHATGPT HANDOFF\b/.test(firstLine))
    die(4, "short-only target must be a SHORT handoff (first line: # CAI CHATGPT HANDOFF ...)");
  if (text.includes(FULL_HANDOFF_TITLE))
    die(4, "short-only target must not be the FULL handoff");
  if (countOccurrences(text, COMBINED_HEADING) !== 0)
    die(4, "short-only target must not be a combined FINAL report");
  return { shortSha256: sha256(buf) };
}

function statePath(root) {
  if (process.env.CAI_CLIPBOARD_STATE) return resolve(process.env.CAI_CLIPBOARD_STATE);
  const base = process.env.XDG_STATE_HOME || join(process.env.HOME || root, ".local/state");
  return join(base, "cai", "report-clipboard.json");
}
function loadState(p) { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return {}; } }
function saveState(p, s) { try { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(s)); } catch {} }

function backend() {
  if (process.env.CAI_CLIPBOARD_DISABLE === "1") return null;
  const has = (c) => {
    if (c.includes("/")) { try { accessSync(c, constants.X_OK); return c; } catch { return ""; } }
    for (const d of (process.env.PATH || "").split(":")) {
      const p = join(d, c);
      try { accessSync(p, constants.X_OK); return p; } catch {}
    }
    return "";
  };
  if (process.env.WAYLAND_DISPLAY && has(process.env.CAI_WL_COPY || "wl-copy"))
    return { name: "wl-copy", copy: process.env.CAI_WL_COPY || "wl-copy", copyArgs: [], paste: process.env.CAI_WL_PASTE || "wl-paste", pasteArgs: ["--no-newline"] };
  if (process.env.DISPLAY && has("xclip"))
    return { name: "xclip", copy: "xclip", copyArgs: ["-selection", "clipboard"], paste: "xclip", pasteArgs: ["-selection", "clipboard", "-o"] };
  if (process.env.DISPLAY && has("xsel"))
    return { name: "xsel", copy: "xsel", copyArgs: ["--clipboard", "--input"], paste: "xsel", pasteArgs: ["--clipboard", "--output"] };
  if (has("pbcopy"))
    return { name: "pbcopy", copy: "pbcopy", copyArgs: [], paste: null, pasteArgs: [] };
  return null;
}

function pickLatest(root, maxAgeMin) {
  const dir = join(root, "reports");
  if (!existsSync(dir)) return null;
  const now = Date.now();
  const cands = readdirSync(dir)
    .filter((f) => f.endsWith(".md") && !f.startsWith(".") && !f.includes(".bak") && !DENY_NAME.test(f))
    .map((f) => { const p = join(dir, f); try { return { p, m: statSync(p).mtimeMs, s: statSync(p).size }; } catch { return null; } })
    .filter((x) => x && x.s > 0 && (maxAgeMin == null || now - x.m <= maxAgeMin * 60000))
    .sort((a, b) => b.m - a.m);
  return cands[0]?.p ?? null;
}

// Async spawn: wl-copy/xclip fork a daemon holding the selection; their daemon inherits fds,
// so stdout must be ignored (not piped) or we'd block forever waiting for EOF.
function runCopy(cmd, args, input) {
  return new Promise((res) => {
    const child = spawn(cmd, args, { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    const timer = setTimeout(() => { child.kill("SIGKILL"); res({ status: -1, stderr: err + "timeout" }); }, 8000);
    child.on("error", (e) => { clearTimeout(timer); res({ status: -1, error: e, stderr: err }); });
    child.on("exit", (code) => { clearTimeout(timer); child.stdin.destroy(); child.stderr.destroy(); res({ status: code, stderr: err }); }); // not "close": forked daemon inherits stderr pipe, "close" would never fire
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

async function main() {
  const args = process.argv.slice(2);
  const root = resolve(process.env.CAI_WORKSPACE || process.env.OCP_PROJECT_DIR || join(dirname(fileURLToPath(import.meta.url)), ".."));

  // Parse value flags explicitly so a SHORT path can never be mistaken for
  // the report target (the previous first-positional logic mishandled
  // --max-age-min values and combined-mode companions).
  let target = null;
  let maxAgeArg = null;
  let shortArg = null;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--path" || a === "--file") target = args[++i] ?? target;
    else if (a === "--max-age-min") maxAgeArg = args[++i] ?? maxAgeArg;
    else if (a === "--short-handoff" || a === "--short") shortArg = args[++i] ?? shortArg;
    else if (a.startsWith("--max-age-min=")) maxAgeArg = a.slice("--max-age-min=".length);
    else if (a.startsWith("--short-handoff=")) shortArg = a.slice("--short-handoff=".length);
    else if (a.startsWith("--short=")) shortArg = a.slice("--short=".length);
    else if (!a.startsWith("-") && !target) target = a;
  }
  const maxAge = maxAgeArg == null ? null : Number(maxAgeArg);
  const force = args.includes("--force");
  const noVerify = args.includes("--no-verify");
  const verifyOnly = args.includes("--verify-only");
  const combinedReport = args.includes("--combined-report") || args.includes("--combined");
  const shortOnly = args.includes("--short-only");
  if (combinedReport && shortOnly) die(4, "--combined-report and --short-only are mutually exclusive");
  if (args.includes("--latest") || !target) target = pickLatest(root, maxAge);
  if (!target) die(4, "no report found");
  if (!existsSync(target)) die(4, `not found: ${target}`);

  const realRoot = realpathSync(root);
  const real = realpathSync(resolve(root, target));
  if (real !== realRoot && !real.startsWith(realRoot + "/")) die(4, `outside workspace: ${target}`);
  if (DENY_NAME.test(basename(real))) die(4, `blocked sensitive filename: ${basename(real)}`);

  const buf = readFileSync(real);
  if (buf.length === 0) die(4, "empty file");
  if (buf.length > MAX_BYTES) die(4, `too large (${buf.length} bytes > ${MAX_BYTES})`);
  if (DENY_CONTENT.test(buf.toString("utf8"))) die(4, "blocked: private key material in content");

  let combinedInfo = null;
  let shortReal = null;
  if (combinedReport) {
    if (!shortArg) die(4, "combined report requires --short-handoff <path>");
    if (force) die(4, "combined report rejects --force (one completed WORK = one clipboard write)");
    if (args.includes("--latest")) die(4, "combined report requires an explicit --path (never --latest)");
    if (!existsSync(shortArg)) die(4, `short handoff not found: ${shortArg}`);
    shortReal = realpathSync(resolve(root, shortArg));
    if (shortReal !== realRoot && !shortReal.startsWith(realRoot + "/")) die(4, `short handoff outside workspace: ${shortArg}`);
    if (shortReal === real) die(4, "combined report target must differ from the SHORT handoff file");
    if (DENY_NAME.test(basename(shortReal))) die(4, `blocked sensitive filename: ${basename(shortReal)}`);
    const shortBuf = readFileSync(shortReal);
    if (shortBuf.length === 0) die(4, "empty short handoff file");
    if (shortBuf.length > MAX_BYTES) die(4, `short handoff too large (${shortBuf.length} bytes > ${MAX_BYTES})`);
    if (DENY_CONTENT.test(shortBuf.toString("utf8"))) die(4, "blocked: private key material in short handoff");
    combinedInfo = validateCombinedReport(buf, shortBuf, shortArg);
  }

  let shortOnlyInfo = null;
  if (shortOnly) {
    if (force) die(4, "short-only rejects --force (one completed WORK = one clipboard write)");
    if (args.includes("--latest")) die(4, "short-only requires an explicit --path (never --latest)");
    shortOnlyInfo = validateShortOnly(buf);
  }

  const hash = sha256(buf);
  const payload = payloadFor(buf);
  const payloadHash = sha256(payload);
  const prefixApplied = payload !== buf;
  if (verifyOnly) {
    const suffix = combinedInfo
      ? ` payload=combined-work-report short_sha256=${combinedInfo.shortSha256.slice(0, 12)} heading_count=${combinedInfo.headingCount} embedded_count=${combinedInfo.embeddedCount}`
      : shortOnlyInfo
        ? ` payload=short-only-handoff short_sha256=${shortOnlyInfo.shortSha256.slice(0, 12)}`
        : "";
    console.log(`clipboard: verified-only ${real} sha256=${hash} bytes=${buf.length} payload_sha256=${payloadHash} payload_bytes=${payload.length} prefix=report:${prefixApplied ? "applied" : "already"}${suffix}`);
    return;
  }
  const sp = statePath(root);
  const st = loadState(sp);
  if (!force && st.sha256 === hash && st.path === real) {
    console.log(`clipboard: skipped-dedupe ${real} sha256=${hash.slice(0, 12)}`);
    return;
  }

  const b = backend();
  if (!b) die(2, "no clipboard backend (wl-copy/xclip/xsel/pbcopy) available");

  const copy = await runCopy(b.copy, b.copyArgs, payload);
  if (copy.error || copy.status !== 0) die(2, `copy failed via ${b.name}: ${copy.error?.message || copy.stderr || copy.status}`);

  let verified = false;
  if (!noVerify && b.paste) {
    const back = spawnSync(b.paste, b.pasteArgs, { encoding: null, maxBuffer: MAX_BYTES * 2 });
    if (back.error || back.status !== 0) die(3, `copied via ${b.name} but readback unavailable (unverified)`);
    // Trailing-newline tolerance: some backends append one on paste.
    let got = back.stdout;
    if (sha256(got) !== payloadHash && got.length === payload.length + 1 && got[got.length - 1] === 10) got = got.subarray(0, payload.length);
    if (sha256(got) !== payloadHash) die(3, `copied via ${b.name} but readback SHA-256 mismatch`);
    verified = true;
  } else if (noVerify) console.warn("clipboard: verification skipped (--no-verify)");

  saveState(sp, {
    path: real,
    sha256: hash,
    payload_sha256: payloadHash,
    payload_prefix: "report:",
    payload_prefix_applied: prefixApplied,
    payload_bytes: payload.length,
    ts: new Date().toISOString(),
    backend: b.name,
    verified,
    ...(combinedInfo
      ? {
          payload_kind: "combined-work-report",
          short_path: shortReal,
          short_sha256: combinedInfo.shortSha256,
          short_heading_count: combinedInfo.headingCount,
          short_embedded_count: combinedInfo.embeddedCount,
        }
      : shortOnlyInfo
        ? {
            payload_kind: "short-only-handoff",
            short_sha256: shortOnlyInfo.shortSha256,
          }
        : {}),
  });
  const combinedSuffix = combinedInfo
    ? ` payload=combined-work-report short_sha256=${combinedInfo.shortSha256.slice(0, 12)}`
    : shortOnlyInfo
      ? ` payload=short-only-handoff short_sha256=${shortOnlyInfo.shortSha256.slice(0, 12)}`
      : "";
  console.log(`clipboard: copied ${real} backend=${b.name} verified=${verified} sha256=${hash.slice(0, 12)} bytes=${buf.length} payload_sha256=${payloadHash.slice(0, 12)} payload_bytes=${payload.length} prefix=report:${prefixApplied ? "applied" : "already"}${combinedSuffix}`);
}

try { await main(); process.exit(0); } catch (e) { console.error(`clipboard: ${e.stack || e}`); process.exit(4); }
