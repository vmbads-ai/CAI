import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../scripts/cai-report-clipboard.mjs",
);
const HEADING = "## CHATGPT HANDOFF — READY TO COPY";
const FULL_TITLE = "# CAI-CHATGPT-HANDOFF.md — Bản đầy đủ";
const SHORT_CORE = [
  "# CAI CHATGPT HANDOFF — COMPACT (TEST)",
  "",
  "## 1. Identity",
  "- test identity",
  "",
  "## 2. Limits",
  "- no commit",
  "",
].join("\n");
const fenceFor = (core) => "```markdown\n" + core.replace(/\n+$/, "") + "\n```";

function validReport(shortCore = SHORT_CORE) {
  return [
    "# WORK REPORT (test)",
    "",
    "Report body first.",
    "",
    HEADING,
    "",
    "Status line before the single fenced SHORT.",
    "",
    fenceFor(shortCore),
    "",
  ].join("\n");
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cai-clipboard-r3-"));
  const reportsDir = path.join(root, "reports");
  fs.mkdirSync(reportsDir, { recursive: true });

  const store = path.join(root, "clipboard-store.bin");
  const countFile = path.join(root, "copy-count.txt");
  const state = path.join(root, "state.json");

  const copyBin = path.join(root, "fake-copy.mjs");
  const pasteBin = path.join(root, "fake-paste.mjs");
  fs.writeFileSync(
    copyBin,
    [
      "#!/usr/bin/env node",
      'import fs from "node:fs";',
      "const chunks = [];",
      'process.stdin.on("data", (c) => chunks.push(c));',
      'process.stdin.on("end", () => {',
      "  const buf = Buffer.concat(chunks);",
      "  fs.appendFileSync(process.env.FAKE_CLIPBOARD_COUNT, 'copy\\n');",
      "  fs.writeFileSync(process.env.FAKE_CLIPBOARD_STORE, buf);",
      "});",
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  fs.writeFileSync(
    pasteBin,
    [
      "#!/usr/bin/env node",
      'import fs from "node:fs";',
      'process.stdout.write(process.env.FAKE_CLIPBOARD_PASTE_CORRUPT === "1" ? "corrupt-readback" : fs.readFileSync(process.env.FAKE_CLIPBOARD_STORE));',
      "",
    ].join("\n"),
    { mode: 0o755 },
  );
  fs.chmodSync(copyBin, 0o755);
  fs.chmodSync(pasteBin, 0o755);

  const shortPath = path.join(reportsDir, "SHORT.md");
  fs.writeFileSync(shortPath, SHORT_CORE);
  const finalPath = path.join(reportsDir, "FINAL-REPORT.md");
  fs.writeFileSync(finalPath, validReport());

  const run = (args, envExtra = {}) =>
    spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        CAI_WORKSPACE: root,
        CAI_CLIPBOARD_STATE: state,
        WAYLAND_DISPLAY: "1",
        CAI_WL_COPY: copyBin,
        CAI_WL_PASTE: pasteBin,
        FAKE_CLIPBOARD_STORE: store,
        FAKE_CLIPBOARD_COUNT: countFile,
        ...envExtra,
      },
    });
  const copyCount = () => {
    try {
      return fs.readFileSync(countFile, "utf8").split("\n").filter(Boolean).length;
    } catch {
      return 0;
    }
  };
  const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
  const combinedArgs = (extra = []) => [
    "--path",
    "reports/FINAL-REPORT.md",
    "--combined-report",
    "--short-handoff",
    "reports/SHORT.md",
    ...extra,
  ];

  return { root, reportsDir, shortPath, finalPath, state, store, run, copyCount, sha256, combinedArgs };
}

function cleanup(fx) {
  fs.rmSync(fx.root, { recursive: true, force: true });
}

test("combined report: verify-only validates without touching the backend", () => {
  const fx = makeFixture();
  try {
    const r = fx.run(fx.combinedArgs(["--verify-only"]));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /verified-only/);
    assert.match(r.stdout, /payload=combined-work-report/);
    assert.match(r.stdout, /payload_sha256=[0-9a-f]{64}/);
    assert.match(r.stdout, /prefix=report:applied/);
    assert.equal(fx.copyCount(), 0);
    assert.equal(fs.existsSync(fx.state), false);
  } finally {
    cleanup(fx);
  }
});

test("combined report: one copy, report-before-SHORT order, readback hash, dedupe on repeat", () => {
  const fx = makeFixture();
  try {
    const r1 = fx.run(fx.combinedArgs());
    assert.equal(r1.status, 0, r1.stderr);
    assert.match(r1.stdout, /copied .*verified=true/);
    assert.match(r1.stdout, /payload=combined-work-report/);
    assert.equal(fx.copyCount(), 1);

    const finalBuf = fs.readFileSync(fx.finalPath);
    const stored = fs.readFileSync(fx.store);
    const PREFIX = Buffer.from("report:\n", "utf8");
    assert.deepEqual(stored, Buffer.concat([PREFIX, finalBuf]), "clipboard payload must be report: prefix + exact FINAL bytes");
    assert.equal(fx.sha256(stored), fx.sha256(Buffer.concat([PREFIX, finalBuf])));

    const text = stored.toString("utf8");
    assert.ok(text.startsWith("report:\n"), "payload must start with report: exactly once at offset 0");
    assert.equal(text.split("report:").length - 1, 1);
    const bodyAt = text.indexOf("Report body first.");
    const headingAt = text.indexOf(HEADING);
    const shortAt = text.indexOf(SHORT_CORE.replace(/\n+$/, ""));
    assert.ok(bodyAt >= 0 && headingAt > bodyAt && shortAt > headingAt, "order must be report -> heading -> SHORT");
    assert.equal(text.split(HEADING).length - 1, 1);
    assert.equal(text.split(SHORT_CORE.replace(/\n+$/, "")).length - 1, 1);
    assert.ok(text.trimEnd().endsWith(fenceFor(SHORT_CORE)));
    assert.ok(!text.includes(FULL_TITLE));

    const st = JSON.parse(fs.readFileSync(fx.state, "utf8"));
    assert.equal(st.payload_kind, "combined-work-report");
    assert.equal(st.payload_prefix, "report:");
    assert.equal(st.payload_prefix_applied, true);
    assert.equal(st.payload_sha256, fx.sha256(stored));
    assert.equal(st.sha256, fx.sha256(finalBuf));
    assert.equal(st.short_heading_count, 1);
    assert.equal(st.short_embedded_count, 1);

    const r2 = fx.run(fx.combinedArgs());
    assert.equal(r2.status, 0, r2.stderr);
    assert.match(r2.stdout, /skipped-dedupe/);
    assert.equal(fx.copyCount(), 1, "repeat without --force must not write again");

    const r3 = fx.run(fx.combinedArgs(["--force"]));
    assert.equal(r3.status, 4);
    assert.match(r3.stderr, /rejects --force/);
    assert.equal(fx.copyCount(), 1, "--force in combined mode must not write again");
  } finally {
    cleanup(fx);
  }
});

test("combined report: duplicate SHORT, trailing content, stale SHORT and FULL embed are rejected before copy", () => {
  const cases = [
    ["duplicate SHORT", validReport() + "\n" + fenceFor(SHORT_CORE) + "\n", /exactly once|end with/],
    ["trailing content", validReport() + "\nExtra tail after the handoff.\n", /end with/],
    ["stale SHORT", validReport(SHORT_CORE.replace("test identity", "stale identity")), /exactly once/],
    ["full embed", validReport().replace("Report body first.", FULL_TITLE + "\n\nReport body first."), /FULL handoff/],
  ];
  for (const [name, content, pattern] of cases) {
    const fx = makeFixture();
    try {
      fs.writeFileSync(fx.finalPath, content);
      const r = fx.run(fx.combinedArgs());
      assert.equal(r.status, 4, `${name}: expected exit 4, got ${r.status} (${r.stdout} ${r.stderr})`);
      assert.match(r.stderr, pattern, name);
      assert.equal(fx.copyCount(), 0, `${name}: backend must not be called`);
    } finally {
      cleanup(fx);
    }
  }
});

test("combined report: missing companion, --latest and missing heading are rejected", () => {
  const fx = makeFixture();
  try {
    let r = fx.run(["--path", "reports/FINAL-REPORT.md", "--combined-report"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /requires --short-handoff/);

    r = fx.run(["--latest", "--combined-report", "--short-handoff", "reports/SHORT.md"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /explicit --path/);

    fs.writeFileSync(fx.finalPath, "# WORK REPORT (test)\n\nNo handoff heading.\n");
    r = fx.run(fx.combinedArgs());
    assert.equal(r.status, 4);
    assert.match(r.stderr, /exactly one SHORT handoff heading/);
    assert.equal(fx.copyCount(), 0);
  } finally {
    cleanup(fx);
  }
});

test("generic clipboard behaviour is unchanged: plain report copies once and dedupes, sensitive names blocked", () => {
  const fx = makeFixture();
  try {
    const plain = path.join(fx.reportsDir, "PLAIN.md");
    fs.writeFileSync(plain, "# plain report\n");
    let r = fx.run(["--path", "reports/PLAIN.md"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /copied .*verified=true/);
    assert.match(r.stdout, /prefix=report:applied/);
    assert.equal(fx.copyCount(), 1);
    assert.deepEqual(
      fs.readFileSync(fx.store),
      Buffer.concat([Buffer.from("report:\n", "utf8"), Buffer.from("# plain report\n", "utf8")]),
    );

    r = fx.run(["--path", "reports/PLAIN.md"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /skipped-dedupe/);
    assert.equal(fx.copyCount(), 1);

    fs.writeFileSync(path.join(fx.reportsDir, "secret-token.md"), "# blocked\n");
    r = fx.run(["--path", "reports/secret-token.md"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /blocked sensitive filename/);
    assert.equal(fx.copyCount(), 1);
  } finally {
    cleanup(fx);
  }
});

test("global contract: report: prefix is applied exactly once and never duplicated", () => {
  const fx = makeFixture();
  try {
    const already = path.join(fx.reportsDir, "ALREADY.md");
    const content = Buffer.from("report:\n# already prefixed\n", "utf8");
    fs.writeFileSync(already, content);
    const r = fx.run(["--path", "reports/ALREADY.md"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /prefix=report:already/);
    assert.deepEqual(fs.readFileSync(fx.store), content, "already-prefixed source must be sent unchanged");
    assert.equal(fs.readFileSync(fx.store, "utf8").split("report:").length - 1, 1);
    assert.equal(fx.copyCount(), 1);
  } finally {
    cleanup(fx);
  }
});

test("global contract: backend unavailable -> exit 2; readback mismatch -> exit 3 (never CLIPBOARD_READY)", () => {
  const fx = makeFixture();
  try {
    fs.writeFileSync(path.join(fx.reportsDir, "PLAIN.md"), "# plain report\n");

    let r = fx.run(["--path", "reports/PLAIN.md"], { CAI_CLIPBOARD_DISABLE: "1" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no clipboard backend/);
    assert.equal(fx.copyCount(), 0);

    r = fx.run(["--path", "reports/PLAIN.md"], { FAKE_CLIPBOARD_PASTE_CORRUPT: "1" });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /readback SHA-256 mismatch/);
    assert.equal(fx.copyCount(), 1, "copy happened but unverified readback must fail");
  } finally {
    cleanup(fx);
  }
});

test("global contract: many auxiliary reports pick only FINAL; continuation R1/R2/R3 finals each copy once", () => {
  const fx = makeFixture();
  try {
    fs.writeFileSync(path.join(fx.reportsDir, "AUX-ONLY.md"), "# aux\nAUXSECRET-AUXTEXT\n");
    let r = fx.run(fx.combinedArgs());
    assert.equal(r.status, 0, r.stderr);
    const firstPayload = fs.readFileSync(fx.store, "utf8");
    assert.ok(firstPayload.startsWith("report:\n"));
    assert.ok(!firstPayload.includes("AUXSECRET-AUXTEXT"), "auxiliary report must not enter the single payload");
    assert.equal(fx.copyCount(), 1);

    for (const rev of ["R1", "R2", "R3"]) {
      const name = `CAI-WORK-999-${rev}-FINAL-REPORT.md`;
      fs.writeFileSync(path.join(fx.reportsDir, name), validReport());
      r = fx.run([
        "--path", `reports/${name}`,
        "--combined-report",
        "--short-handoff", "reports/SHORT.md",
      ]);
      assert.equal(r.status, 0, `${rev}: ${r.stderr}`);
      assert.match(r.stdout, /payload=combined-work-report/);
      const payload = fs.readFileSync(fx.store, "utf8");
      assert.ok(payload.startsWith("report:\n"), rev);
      assert.equal(payload.split("## CHATGPT HANDOFF — READY TO COPY").length - 1, 1, rev);
    }
    assert.equal(fx.copyCount(), 4, "1 base FINAL + 3 continuation finals, one write each");
  } finally {
    cleanup(fx);
  }
});

test("short-only (default ChatGPT flow): clipboard contains only SHORT with report: prefix, dedupe, rejects FINAL/latest/combined/force", () => {
  const fx = makeFixture();
  try {
    const PREFIX = Buffer.from("report:\n", "utf8");
    const shortBuf = fs.readFileSync(fx.shortPath);
    let r = fx.run(["--path", "reports/SHORT.md", "--short-only", "--verify-only"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /payload=short-only-handoff/);
    assert.equal(fx.copyCount(), 0);

    r = fx.run(["--path", "reports/SHORT.md", "--short-only"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /payload=short-only-handoff/);
    assert.match(r.stdout, /prefix=report:applied/);
    assert.equal(fx.copyCount(), 1);
    const stored = fs.readFileSync(fx.store);
    assert.deepEqual(stored, Buffer.concat([PREFIX, shortBuf]), "payload must be exactly report: + unaltered SHORT");
    assert.equal(stored.toString("utf8").split("report:").length - 1, 1);
    assert.ok(!stored.toString("utf8").includes("Report body first."), "FINAL body must not enter SHORT-only payload");

    const st = JSON.parse(fs.readFileSync(fx.state, "utf8"));
    assert.equal(st.payload_kind, "short-only-handoff");
    assert.equal(st.payload_sha256, fx.sha256(stored));
    assert.equal(st.sha256, fx.sha256(shortBuf));

    r = fx.run(["--path", "reports/SHORT.md", "--short-only"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /skipped-dedupe/);
    assert.equal(fx.copyCount(), 1);

    r = fx.run(["--path", "reports/SHORT.md", "--short-only", "--force"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /short-only rejects --force/);
    assert.equal(fx.copyCount(), 1);

    r = fx.run(["--path", "reports/FINAL-REPORT.md", "--short-only"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /must be a SHORT handoff/);
    assert.equal(fx.copyCount(), 1);

    r = fx.run(["--latest", "--short-only"]);
    assert.equal(r.status, 4);
    assert.match(r.stderr, /never --latest/);

    r = fx.run(fx.combinedArgs(["--short-only"]));
    assert.equal(r.status, 4);
    assert.match(r.stderr, /mutually exclusive/);
    assert.equal(fx.copyCount(), 1);
  } finally {
    cleanup(fx);
  }
});

test("short-only: backend unavailable -> exit 2 and readback mismatch -> exit 3, SHORT bytes unaltered apart from prefix", () => {
  const fx = makeFixture();
  try {
    let r = fx.run(["--path", "reports/SHORT.md", "--short-only"], { CAI_CLIPBOARD_DISABLE: "1" });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no clipboard backend/);
    assert.equal(fx.copyCount(), 0);

    r = fx.run(["--path", "reports/SHORT.md", "--short-only"], { FAKE_CLIPBOARD_PASTE_CORRUPT: "1" });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /readback SHA-256 mismatch/);
    assert.equal(fx.copyCount(), 1);
    const stored = fs.readFileSync(fx.store);
    assert.deepEqual(
      stored.subarray(Buffer.from("report:\n").length),
      fs.readFileSync(fx.shortPath),
      "SHORT content unchanged apart from the single prefix",
    );
  } finally {
    cleanup(fx);
  }
});
