import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { redact } from "../approval-broker/src/audit.js";

export const MAX_BODY_BYTES = 256 * 1024;
const STREAM_BUDGET_BYTES = 120 * 1024;
const CLIPBOARD_TIMEOUT_MS = 5000;
const CLIPBOARD_MAX_BUFFER = 512 * 1024 * 1024;

const DENY_PATTERNS = [
  /auth\.json/i,
  /\.secret\b/i,
  /--token\b/i,
  /--password\b/i,
  /--api-key\b/i,
  /--apikey\b/i,
];

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function truncateUtf8(text, budget) {
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= budget) return { text, truncated: false, bytes: buf.length };
  const half = Math.floor(budget / 2);
  const head = buf.subarray(0, half).toString("utf8");
  const tail = buf.subarray(buf.length - half).toString("utf8");
  const dropped = buf.length - budget;
  return {
    text: `${head}\n…[TRUNCATED ${dropped} bytes]…\n${tail}`,
    truncated: true,
    bytes: buf.length,
  };
}

function stripTrailingNewline(s) {
  return s.replace(/\r?\n$/, "");
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * wl-copy and xclip both fork a helper that keeps serving the selection and
 * inherits stdio. With piped stdio spawnSync waits for those pipes to close and
 * hits the timeout, so the write side must use ignored stdio.
 */
function clipboardWrite(tool, args, payload) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    last = spawnSync(tool, args, {
      input: payload,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: CLIPBOARD_TIMEOUT_MS,
      maxBuffer: CLIPBOARD_MAX_BUFFER,
    });
    if (!last.error && last.status === 0) return last;
    // A just-forked selection server can refuse the first handoff.
    sleepSync(50);
  }
  return last;
}

function clipboardRead(tool, args) {
  return spawnSync(tool, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: CLIPBOARD_TIMEOUT_MS,
    // The clipboard payload is never truncated (Owner decision), so the
    // default 1 MiB maxBuffer is too small for large stdout.
    maxBuffer: CLIPBOARD_MAX_BUFFER,
  });
}

function tryClipboard(payload) {
  if (process.env.CAI_CLIPBOARD_FORCE_FAIL === "1") {
    return { ok: false, tool: "none", reason: "FORCED_FAIL", verified: false };
  }
  const candidates = [
    { tool: "wl-copy", args: [], verifyTool: "wl-paste", verifyArgs: ["--no-newline"] },
    { tool: "xclip", args: ["-selection", "clipboard"], verifyTool: "xclip", verifyArgs: ["-o", "-selection", "clipboard"] },
  ];
  let lastReason = "CLIPBOARD_UNAVAILABLE";
  for (const candidate of candidates) {
    const write = clipboardWrite(candidate.tool, candidate.args, payload);
    if (write.error || write.status !== 0) {
      lastReason = write.error ? `WRITE_${write.error.code || "ERROR"}` : "WRITE_EXIT_NONZERO";
      continue;
    }
    const read = clipboardRead(candidate.verifyTool, candidate.verifyArgs);
    if (read.error || read.status !== 0) {
      const reason = read.error ? `VERIFY_${read.error.code || "ERROR"}` : "VERIFY_EXIT_NONZERO";
      return { ok: false, tool: candidate.tool, reason, verified: false };
    }
    const got = stripTrailingNewline(read.stdout || "");
    const want = stripTrailingNewline(payload);
    if (Buffer.byteLength(got) === 0) {
      return { ok: false, tool: candidate.tool, reason: "EMPTY_CLIPBOARD", verified: false };
    }
    if (sha256(got) !== sha256(want)) {
      return { ok: false, tool: candidate.tool, reason: "HASH_MISMATCH", verified: false };
    }
    return {
      ok: true,
      tool: candidate.tool,
      verified: true,
      sha256: sha256(want),
      bytes: Buffer.byteLength(payload),
    };
  }
  return { ok: false, tool: "none", reason: lastReason, verified: false };
}

function reserveReportPath(dir, base) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const suffix = crypto.randomBytes(2).toString("hex");
    const candidate = path.join(dir, `${base}-${suffix}.md`);
    try {
      const fd = fs.openSync(candidate, "wx", 0o600);
      fs.closeSync(fd);
      return candidate;
    } catch (e) {
      if (e?.code !== "EEXIST") throw e;
    }
  }
  throw new Error("REPORT_NAME_EXHAUSTED");
}

function writeFileDurable(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const fd = fs.openSync(tmp, "w", 0o600);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
  const dfd = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(dfd);
  } finally {
    fs.closeSync(dfd);
  }
}

function buildTimestampSlug(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function safeSlug(slug) {
  const raw = String(slug || "job");
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return (cleaned || "job").slice(0, 48);
}

function renderBody(meta, command, stdoutText, stderrText) {
  const fence = "```";
  return [
    `# CAI auto report — ${meta.job_slug}`,
    "",
    "## meta",
    fence + "json",
    JSON.stringify(meta, null, 2),
    fence,
    "",
    "## command",
    fence + "sh",
    command || "(none)",
    fence,
    "",
    "## stdout",
    fence + "text",
    stdoutText,
    fence,
    "",
    "## stderr",
    fence + "text",
    stderrText,
    fence,
    "",
    "## verification",
    "A file cannot contain its own digest. The authoritative digest is the",
    "sidecar `<report>.sha256`, written after this body was flushed.",
    "",
  ].join("\n");
}

/**
 * Write a CAI auto report and optionally copy it to the clipboard.
 * Never throws for report/clipboard problems: they are returned in `errors`.
 *
 * Ordering: a first copy of the report is written and fsynced, then the
 * clipboard is attempted, then the report is rewritten with the real clipboard
 * outcome. This keeps a failed report from leaking output to the clipboard
 * while still giving the file an accurate, non-placeholder result.
 */
export async function writeReport({
  source = "wrapper",
  tool = "bash",
  sessionId = null,
  jobSlug = null,
  cwd = process.cwd(),
  argv = [],
  command = "",
  startedAt = new Date(),
  endedAt = new Date(),
  exitCode = null,
  exitCodeSource = "wrapper",
  signal = null,
  timeout = false,
  stdout = "",
  stderr = "",
  clip = true,
  reportsDir = null,
  redactSecrets = true,
}) {
  const errors = [];
  const startDate = startedAt instanceof Date ? startedAt : new Date(startedAt);
  const endDate = endedAt instanceof Date ? endedAt : new Date(endedAt);
  const slug = safeSlug(jobSlug || (argv[0] ? path.basename(String(argv[0])) : "job"));

  const rawCommand = command || [String(argv[0] || ""), ...argv.slice(1).map((a) => String(a))].join(" ");
  const denylisted = DENY_PATTERNS.some((re) => re.test(rawCommand));

  const safeCommand = redactSecrets ? redact(rawCommand) : rawCommand;
  const safeStdout = redactSecrets ? redact(stdout) : stdout;
  const safeStderr = redactSecrets ? redact(stderr) : stderr;

  const out = truncateUtf8(safeStdout, STREAM_BUDGET_BYTES);
  const err = truncateUtf8(safeStderr, STREAM_BUDGET_BYTES);
  const truncated = out.truncated || err.truncated;

  const redactionCount = [safeCommand, safeStdout, safeStderr].reduce((acc, value) => {
    const matches = String(value).match(/<REDACTED>/g);
    return acc + (matches ? matches.length : 0);
  }, 0);

  const payload = [
    `# ${slug}`,
    "",
    `command: ${safeCommand}`,
    `exit_code: ${exitCode}`,
    "",
    "## stdout",
    safeStdout,
    "",
    "## stderr",
    safeStderr,
    "",
  ].join("\n");

  const dir = reportsDir || process.env.CAI_REPORTS_DIR || path.join(cwd, "m0.5", "reports");
  const base = `${buildTimestampSlug(startDate)}-${slug}-${process.pid}`;

  const buildMeta = (clipboard, status, fileInfo) => ({
    schema: "cai-auto-report-v1",
    job_id: `job_${crypto.randomUUID()}`,
    job_slug: slug,
    source,
    tool,
    session_id: sessionId,
    started_at: startDate.toISOString(),
    ended_at: endDate.toISOString(),
    duration_ms: Math.max(0, endDate.getTime() - startDate.getTime()),
    cwd,
    argv: argv.map((a) => (redactSecrets ? redact(String(a)) : String(a))),
    command: safeCommand,
    exit_code: exitCode,
    exit_code_source: exitCodeSource,
    signal,
    timeout,
    stdout_sha256: sha256(safeStdout),
    stderr_sha256: sha256(safeStderr),
    stdout_bytes: Buffer.byteLength(safeStdout),
    stderr_bytes: Buffer.byteLength(safeStderr),
    redactions: { count: redactionCount, applied: redactSecrets, denylist: denylisted },
    truncated: { stdout: out.truncated, stderr: err.truncated },
    clipboard,
    status,
    errors,
    file: fileInfo,
  });

  let reportPath = null;
  let fileSha = null;
  let fileVerified = false;
  let fileBytes = 0;
  let clipboard = { ok: false, tool: "none", reason: "PENDING", verified: false };
  let status = exitCode === 0 ? "OK" : "FAILED";

  const placeholderFile = () => ({
    path: reportPath,
    bytes: 0,
    sha256: null,
    verified: null,
    truncated,
    sidecar: reportPath ? `${reportPath}.sha256` : null,
    note: "path is final; bytes/sha256/verified are null by design (a file cannot hold its own digest) — see the sidecar file and the ## verification section",
  });

  // Phase 1: prove the report path is writable before touching the clipboard.
  let phase1Ok = false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    reportPath = reserveReportPath(dir, base);
    const body = renderBody(buildMeta(null, "PENDING", placeholderFile()), safeCommand, out.text, err.text);
    writeFileDurable(reportPath, body);
    phase1Ok = true;
  } catch (e) {
    errors.push(`REPORT_WRITE_FAILED:${String(e?.message || e)}`);
    reportPath = null;
  }

  // Phase 2: clipboard, only when a report file exists.
  if (phase1Ok) {
    if (clip && !denylisted) {
      clipboard = tryClipboard(payload);
      if (!clipboard.ok) errors.push(`CLIPBOARD_FAILED:${clipboard.reason}`);
    } else if (denylisted) {
      clipboard = { ok: false, tool: "none", reason: "DENYLISTED", verified: false };
      errors.push("CLIPBOARD_SKIPPED:DENYLISTED");
    } else {
      clipboard = { ok: false, tool: "none", reason: "DISABLED", verified: false };
    }
  } else {
    clipboard = { ok: false, tool: "none", reason: "REPORT_FAILED", verified: false };
  }

  if (denylisted) status = "PARTIAL";
  else if (status === "OK" && (!clipboard.ok || !phase1Ok)) status = "PARTIAL";

  // Phase 3: rewrite the report so the on-disk meta is accurate.
  if (phase1Ok) {
    try {
      const finalBody = renderBody(buildMeta(clipboard, status, placeholderFile()), safeCommand, out.text, err.text);
      writeFileDurable(reportPath, finalBody);
      const readBack = fs.readFileSync(reportPath, "utf8");
      fileBytes = Buffer.byteLength(readBack);
      fileSha = sha256(readBack);
      fileVerified = readBack === finalBody;
      if (!fileVerified) errors.push("FILE_READBACK_MISMATCH");
      fs.writeFileSync(`${reportPath}.sha256`, `${fileSha}  ${path.basename(reportPath)}\n`, {
        encoding: "utf8",
        mode: 0o600,
      });
    } catch (e) {
      errors.push(`REPORT_FINALIZE_FAILED:${String(e?.message || e)}`);
    }
  }

  if (status === "OK" && !fileVerified) status = "PARTIAL";

  const meta = buildMeta(clipboard, status, {
    ...placeholderFile(),
    bytes: fileBytes,
    sha256: fileSha,
    verified: fileVerified,
  });

  return {
    ok: fileVerified,
    meta,
    reportPath,
    fileSha,
    fileVerified,
    fileBytes,
    clipboard,
    errors,
    status,
  };
}
