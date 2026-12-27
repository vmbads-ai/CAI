#!/usr/bin/env node
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { writeReport } from "./report-writer.mjs";

function usage() {
  return [
    "usage: cai-run [--job <slug>] [--no-clipboard] [--stream] -- <cmd> [args...]",
    "",
    "Runs a command, preserves its exit code, writes a CAI auto report and",
    "copies the redacted result to the clipboard (wl-copy, xclip fallback).",
  ].join("\n");
}

function parseArgs(argv) {
  const opts = { job: null, clip: true, stream: false, help: false, cmd: [] };
  let i = 0;
  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") { i += 1; break; }
    if (arg === "--help" || arg === "-h") { opts.help = true; i += 1; break; }
    if (arg === "--job") { opts.job = argv[i + 1] ?? null; i += 1; continue; }
    if (arg.startsWith("--job=")) { opts.job = arg.slice(6); continue; }
    if (arg === "--no-clipboard") { opts.clip = false; continue; }
    if (arg === "--stream") { opts.stream = true; continue; }
    break;
  }
  opts.cmd = argv.slice(i);
  return opts;
}

function signalExitCode(signal) {
  const number = os.constants.signals[signal];
  return number ? 128 + number : 1;
}

const opts = parseArgs(process.argv.slice(2));

if (opts.help || opts.cmd.length === 0) {
  process.stderr.write(usage() + "\n");
  process.exitCode = opts.help ? 0 : 2;
} else {
  const [file, ...args] = opts.cmd;
  const startedAt = new Date();

  // Keep the wrapper alive long enough to write the report. The child shares
  // the process group, so it still receives the terminal signal and dies.
  const swallowSignal = () => {};
  process.on("SIGINT", swallowSignal);
  process.on("SIGTERM", swallowSignal);
  process.on("SIGHUP", swallowSignal);

  let stdout = "";
  let stderr = "";
  let exitCode = null;
  let signal = null;
  let spawnError = null;

  const child = spawn(file, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: ["inherit", "pipe", "pipe"],
  });

  child.stdout.on("data", (chunk) => {
    const text = chunk.toString();
    stdout += text;
    if (opts.stream) process.stdout.write(text);
  });
  child.stderr.on("data", (chunk) => {
    const text = chunk.toString();
    stderr += text;
    if (opts.stream) process.stderr.write(text);
  });

  await new Promise((resolve) => {
    child.on("error", (error) => {
      spawnError = error;
      resolve();
    });
    child.on("close", (code, sig) => {
      exitCode = code;
      signal = sig || null;
      resolve();
    });
  });

  if (spawnError) {
    exitCode = 127;
    stderr += `cai-run: cannot execute ${file}: ${spawnError.message}\n`;
    process.stderr.write(`cai-run: cannot execute ${file}: ${spawnError.message}\n`);
  }

  if (!opts.stream && stdout) process.stdout.write(stdout);
  if (!opts.stream && stderr) process.stderr.write(stderr);

  const rc = exitCode !== null ? exitCode : signal ? signalExitCode(signal) : 1;
  const endedAt = new Date();

  let report = null;
  try {
    report = await writeReport({
      source: "wrapper",
      tool: "bash",
      jobSlug: opts.job,
      cwd: process.cwd(),
      argv: [file, ...args],
      command: [file, ...args].map((a) => (/[\s"'$`\\]/.test(a) ? JSON.stringify(a) : a)).join(" "),
      startedAt,
      endedAt,
      exitCode: rc,
      exitCodeSource: "wrapper",
      signal,
      timeout: false,
      stdout,
      stderr,
      clip: opts.clip,
    });
  } catch (e) {
    process.stderr.write(`CAI_REPORT_FAILED: ${String(e?.message || e)}\n`);
  }

  if (report) {
    const parts = [
      `report=${report.reportPath || "none"}`,
      `sha256=${report.fileSha || "none"}`,
      `file_verified=${report.fileVerified}`,
      `status=${report.status}`,
      `clipboard=${report.clipboard?.tool || "none"}:${report.clipboard?.verified ? "verified" : report.clipboard?.reason || "off"}`,
    ];
    process.stderr.write(`CAI_REPORT ${parts.join(" ")}\n`);
    if (report.errors.length > 0) {
      process.stderr.write(`CAI_REPORT_ERRORS ${report.errors.join(",")}\n`);
    }
  }

  process.exitCode = rc;
}
