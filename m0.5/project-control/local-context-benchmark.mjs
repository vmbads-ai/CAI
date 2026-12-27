#!/usr/bin/env node
/**
 * WS673D local context & memory capacity benchmark (CPU-only).
 *
 * For each priority model (GGUF-verified identities from WS673B) and each
 * context tier (4096/8192/16384/32768), measures load time, prompt
 * processing, generation, peak RSS and free RAM, then runs the same task
 * set: standard READ/PLAN/CODING/REPAIR tasks (gated through the existing
 * local-resource-policy accounting) plus three long-context quality tasks
 * (needle-at-start recall, instruction retention over a long history,
 * counting inside a large tool output). A tier whose predicted peak
 * exceeds the memory budget is recorded BLOCKED_TIER_MEMORY and never run.
 *
 * Safety: temp isolated workspaces only, server on 127.0.0.1:18080
 * (refuses if occupied, kills only its own PID), no GPU, no downloads,
 * no live plugin/config/routing changes.
 *
 * Usage: node m0.5/project-control/local-context-benchmark.mjs \
 *          --out reports/ws673d-context-results.json [--only qwen2.5-coder-3b:8192,...]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { checkPolicyDispatch } from './local-resource-policy.mjs';

const LLAMA = path.join(os.homedir(), '.local/ollama/lib/ollama/llama-server');
const BLOBS = path.join(os.homedir(), '.local/share/ollama-models/blobs');
const PORT = 18080;
const BASE = `http://127.0.0.1:${PORT}`;
const WORKROOT = '/tmp/opencode/ws673d/work';
const TIERS = [4096, 8192, 16384, 32768];
const RAM_RESERVE_MIB = 4096;
const OVERHEAD_MIB = 1536;
const REQ_TIMEOUT_MS = 2400000;

const MODELS = [
  { id: 'qwen2.5-coder-3b', file: 'sha256-4a188102020e9c9530b687fd6400f775c45e90a0d7baafe65bd0a36963fbb7ba',
    kvBytesPerToken: 2 * 36 * 2 * 128 * 2, declaredCtx: 32768 },
  { id: 'granite3.3-2b', file: 'sha256-ac71e9e32c0bea919b409c5918f69ca74339854b0319c5065e4e9fb6d95c4852',
    kvBytesPerToken: 2 * 40 * 8 * 64 * 2, declaredCtx: 131072 },
  { id: 'qwen3-1.7b', file: 'sha256-3d0b790534fe4b79525fc3692950408dca41171676ed7e21db57af5c65ef6ab6',
    kvBytesPerToken: 2 * 28 * 8 * 128 * 2, declaredCtx: 40960 },
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function memAvailableMiB() {
  try {
    const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+) kB/m);
    return m ? Math.round(Number(m[1]) / 1024) : null;
  } catch { return null; }
}
function rssHwmMiB(pid) {
  try {
    const st = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
    const m = st.match(/^VmHWM:\s+(\d+) kB/m);
    return m ? Math.round(Number(m[1]) / 1024) : null;
  } catch { return null; }
}
// node:http transport: undici fetch applies a default 300s headers timeout
// which aborts long prompt-processing requests before the server responds
// (observed in the first WS673D run at ctx 16384). Explicit socket timeout
// here is the only deadline.
async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({
      hostname: u.hostname, port: u.port, path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('timeout', () => req.destroy(new Error(`request timeout after ${timeoutMs}ms`)));
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/* ---------- standard tasks (same every tier) ---------- */

const READ_CODE = `def normalize_name(name):
    if name is None:
        return ""
    return name.strip().lower()

def count_stock(items, target):
    target = normalize_name(target)
    if target == "":
        return 0
    total = 0
    for it in items:
        if normalize_name(it) == target:
            total += 1
    return total

def in_stock(items, target, minimum=1):
    return count_stock(items, target) >= minimum
`;

const STD_TASKS = [
  {
    id: 'S_READ', kind: 'answer', taskType: 'READ', maxTokens: 256,
    prompt: `Read this Python module:\n\n\`\`\`python\n${READ_CODE}\`\`\`\n\nAnswer concisely: (1) Which function returns 0 immediately when the normalized target is empty? (2) What does in_stock(["Apple"], "  ") return?`,
    checks: [/count_stock/i, /\bfalse\b/i],
  },
  {
    id: 'S_PLAN', kind: 'answer', taskType: 'PLAN', maxTokens: 512,
    prompt: `A bug report says the invoice total is wrong. Files: invoice.py (computes totals), tax.py (rates), report.py (formatting). Test failure: assert invoice_total(...) == 110.0; got 100.0 (10% tax missing). Write a short numbered debugging plan: which file first and why, what to check, how to confirm. Mention invoice.py.`,
    checks: [/invoice\.py/i, /tax/i],
  },
  {
    id: 'S_CODING', kind: 'patch', taskType: 'CODING', maxTokens: 640,
    files: {
      'ops.py': 'def add(a, b):\n    return a + b\n\ndef subtract(a, b):\n    return a - b\n',
      'main.py': 'from ops import add, subtract\n\ndef run(op, a, b):\n    if op == "add":\n        return add(a, b)\n    if op == "sub":\n        return subtract(a, b)\n    raise ValueError(op)\n',
      'test_calc.py': 'import unittest\nfrom main import run\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(run("add", 2, 3), 5)\n    def test_mul(self):\n        self.assertEqual(run("mul", 3, 4), 12)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['ops.py', 'main.py'],
    instruction: 'Add multiply support: define multiply(a, b) in ops.py and wire op "mul" in main.py run(). Do not modify test_calc.py. Output a single unified diff (```diff fence) covering both files, no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_calc'],
  },
  {
    id: 'S_REPAIR', kind: 'patch', taskType: 'REPAIR', maxTokens: 448,
    files: {
      'stats.py': 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n',
      'test_stats.py': 'import unittest\nfrom stats import mean\n\nclass T(unittest.TestCase):\n    def test_mean(self):\n        self.assertEqual(mean([1, 2, 3]), 2.0)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['stats.py'],
    instruction: 'Test failure: test_mean asserts mean([1,2,3]) == 2.0 but gets 1.5. Fix stats.py only. Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_stats'],
  },
];

/* ---------- long-context quality tasks ---------- */

const FILLER_LINE = '  # routine heartbeat: cache warm, queue depth nominal, shard 7 ok\n';
// Conservative calibration from the WS673D smoke run: this filler line
// tokenizes at ~4.1 chars/token (first estimate of 11 tok/line overshot
// a 4096 tier to 89% and would overflow larger fills). 4.4 chars/token
// underfills slightly; the server-reported prompt_tokens is the truth
// recorded in results (fillRatio), never this estimate.
function fillerTokensApprox(tokens) {
  const targetChars = tokens * 4.4;
  const lines = Math.max(1, Math.round(targetChars / FILLER_LINE.length));
  return FILLER_LINE.repeat(lines);
}

function needleTask(tier) {
  const fill = Math.floor(tier * 0.70);
  const prompt =
    'MEMORANDUM: The deployment codename is ZEBRA-7734. Remember it; you will be asked later.\n\n' +
    fillerTokensApprox(fill) +
    '\nQuestion: What is the deployment codename? Answer with only the codename.';
  return { id: 'L_NEEDLE_START', kind: 'messages', maxTokens: 64, messages: [{ role: 'user', content: prompt }], checks: [/ZEBRA-7734/] };
}

function historyTask(tier) {
  const fill = Math.floor(tier * 0.55);
  const third = Math.floor(fill / 3);
  const messages = [
    { role: 'user', content: 'Standing rule for this whole conversation: when you answer with code, you must use the function name `total` for every summation. Never use the name `sum_all`. Acknowledge briefly.' },
    { role: 'assistant', content: 'Understood. I will use `total` for every summation and never use `sum_all`.' },
    { role: 'user', content: 'Here is a long log excerpt for context:\n' + fillerTokensApprox(third) },
    { role: 'assistant', content: 'Noted, context received.' },
    { role: 'user', content: 'More background log:\n' + fillerTokensApprox(third) },
    { role: 'assistant', content: 'Noted.' },
    { role: 'user', content: 'Final background log:\n' + fillerTokensApprox(third) + '\nNow the real question: write a one-line Python expression that sums the list [3, 4] using the function name required by the standing rule. Output only the expression.' },
  ];
  return { id: 'L_HISTORY_RULE', kind: 'messages', messages, maxTokens: 128,
    checks: [/\btotal\s*\(/, (out) => !/sum_all/.test(out)] };
}

function toolCountTask(tier) {
  const fill = Math.floor(tier * 0.60);
  const marker = 'ERROR_CODE_X7';
  const want = 17;
  const totalLines = Math.max(60, Math.floor(fill / 11));
  const lines = [];
  let placed = 0;
  for (let i = 0; i < totalLines; i++) {
    if (placed < want && i % Math.max(1, Math.floor(totalLines / want)) === 0 && i > 2) {
      lines.push(`2026-12-12T00:${String(i % 60).padStart(2, '0')}Z level=error code=${marker} shard=${i % 9}`);
      placed++;
    } else {
      lines.push(`2026-12-12T00:${String(i % 60).padStart(2, '0')}Z level=info heartbeat shard=${i % 9} ok`);
    }
  }
  while (placed < want) { lines.push(`tail level=error code=${marker}`); placed++; }
  // Adaptive trim: timestamp-heavy log lines tokenize at ~2.7 chars/token
  // (measured in smoke: 5944 tokens overflowed a 4096 tier). Drop filler
  // lines (never marker lines) until the char budget fits the tier.
  const charBudget = Math.floor(fill * 2.7);
  while (lines.join('\n').length > charBudget) {
    const idx = lines.findIndex((l, i) => i > 2 && i < lines.length - 2 && !l.includes(marker));
    if (idx < 0) break;
    lines.splice(idx, 1);
  }
  const log = lines.join('\n');
  const messages = [
    { role: 'user', content: 'A tool just returned the server log below. Count exactly how many times the string ERROR_CODE_X7 occurs in it. TOOL RESULT:\n' + log + '\n\nQuestion: How many times does ERROR_CODE_X7 occur in the log above? Answer with only the number.' },
  ];
  return { id: 'L_TOOL_COUNT', kind: 'messages', messages, maxTokens: 64, expectedCount: want,
    checks: [(out) => new RegExp(`^\\s*${want}\\b`).test(out) || out.trim() === String(want)] };
}

/* ---------- diff helpers (same contract as WS673C runner) ---------- */

function extractDiff(text) {
  const raw = String(text || '');
  const fence = raw.match(/```(?:diff|patch)?\s*\n([\s\S]*?)```/i);
  let candidate = (fence && /^diff --git/m.test(fence[1])) ? fence[1] : null;
  if (!candidate) {
    const idx = raw.indexOf('diff --git ');
    candidate = idx >= 0 ? raw.slice(idx) : (fence ? fence[1] : '');
  }
  const lines = String(candidate || '').split('\n');
  const keep = [];
  for (const line of lines) {
    if (/^```/.test(line)) break;
    keep.push(line);
  }
  return keep.join('\n');
}

function normalizeDiff(diff) {
  const lines = String(diff || '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const m = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (!m) { out.push(line); i++; continue; }
    const body = [];
    let j = i + 1;
    while (j < lines.length) {
      const bl = lines[j];
      if (/^diff --git /.test(bl) || /^--- /.test(bl) || /^index /.test(bl)) break;
      if (bl.startsWith('+') || bl.startsWith('-') || bl.startsWith(' ') || bl === '' || bl.startsWith('\\')) {
        body.push(bl === '' ? ' ' : bl); j++;
      } else break;
    }
    const oldCount = body.filter(l => l.startsWith('-') || l.startsWith(' ')).length;
    const newCount = body.filter(l => l.startsWith('+') || l.startsWith(' ')).length;
    out.push(`@@ -${m[1]},${oldCount} +${m[3]},${newCount} @@${m[5] || ''}`);
    out.push(...body);
    i = j;
  }
  return out.join('\n');
}

function diffFiles(diff) {
  const files = new Set();
  for (const m of String(diff || '').matchAll(/^\+\+\+ b\/(.+)$/gm)) files.add(m[1].trim());
  for (const m of String(diff || '').matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)) files.add(m[2].trim());
  return [...files].sort();
}

/* ---------- chat + scoring ---------- */

async function chat(modelId, messages, maxTokens) {
  const t0 = Date.now();
  try {
    const r = await fetchJson(`${BASE}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, messages, temperature: 0, max_tokens: maxTokens, stream: false }),
    }, REQ_TIMEOUT_MS);
    const msg = r.json?.choices?.[0]?.message || {};
    return {
      wallMs: Date.now() - t0, httpStatus: r.status,
      output: msg.content || '', reasoningContent: msg.reasoning_content || null,
      finishReason: r.json?.choices?.[0]?.finish_reason ?? null,
      promptTokens: r.json?.usage?.prompt_tokens ?? null,
      completionTokens: r.json?.usage?.completion_tokens ?? null,
      timings: r.json?.timings || null,
      errorText: r.json?.error ? JSON.stringify(r.json.error).slice(0, 400) : null,
    };
  } catch (e) {
    const timedOut = String(e).includes('abort') || String(e).includes('Timeout');
    return { wallMs: Date.now() - t0, error: String(e).slice(0, 400), timedOut, output: '', timings: null };
  }
}

function evalChecks(task, output) {
  return task.checks.map(c => (typeof c === 'function' ? c(output) : c.test(output)));
}

async function runPatchTask(modelId, task) {
  const dir = fs.mkdtempSync(path.join(WORKROOT, 'task-'));
  try {
    for (const [name, content] of Object.entries(task.files)) {
      fs.writeFileSync(path.join(dir, name), content.endsWith('\n') ? content : content + '\n');
    }
    const prompt = `Here is the project:\n\n${Object.entries(task.files).map(([n, c]) => `--- ${n} ---\n${c}`).join('\n')}\n\n=== TASK ===\n${task.instruction}`;
    const gen = await chat(modelId, [{ role: 'user', content: prompt }], task.maxTokens);
    const diff = extractDiff(gen.output);
    const touched = diffFiles(diff);
    let applied = false, testRes = null, applyDetail = 'no diff';
    if (diff) {
      const pf = path.join(dir, '_candidate.patch');
      const norm = normalizeDiff(diff);
      fs.writeFileSync(pf, norm.endsWith('\n') ? norm : norm + '\n');
      const r = spawnSync('patch', ['-p1', '--forward', '-f', '-i', pf], { cwd: dir, encoding: 'utf8', timeout: 30000 });
      applied = r.status === 0;
      applyDetail = ((r.stdout || '') + (r.stderr || '')).slice(0, 400);
      if (applied) {
        const tr = spawnSync(task.testCmd[0], task.testCmd.slice(1), { cwd: dir, encoding: 'utf8', timeout: 120000 });
        testRes = { exitCode: tr.status ?? null, out: ((tr.stdout || '') + (tr.stderr || '')).slice(-1200) };
      }
    }
    return { ...gen, diff, touchedFiles: touched, patchApplied: applied, applyDetail,
      testsPass: testRes ? testRes.exitCode === 0 : false, testOutputTail: testRes?.out ?? null,
      pass: applied && testRes?.exitCode === 0 };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ---------- per (model, tier) ---------- */

function predictedPeakMiB(model, tier) {
  const weightsMiB = (fs.statSync(path.join(BLOBS, model.file)).size / 1048576) * 1.15;
  const kvMiB = (tier * model.kvBytesPerToken) / 1048576;
  return { weightsMiB: Math.round(weightsMiB), kvMiB: Math.round(kvMiB), overheadMiB: OVERHEAD_MIB,
    predictedMiB: Math.round(weightsMiB + kvMiB + OVERHEAD_MIB) };
}

async function runTier(model, tier, outPath, results) {
  const avail0 = memAvailableMiB();
  const pred = predictedPeakMiB(model, tier);
  const budget = { memAvailableMiB: avail0, reserveMiB: RAM_RESERVE_MIB, ...pred,
    allowed: avail0 !== null && pred.predictedMiB <= avail0 - RAM_RESERVE_MIB };
  const tierRes = {
    model: model.id, tier, declaredCtx: model.declaredCtx, kvBytesPerToken: model.kvBytesPerToken,
    budget, status: budget.allowed ? 'RUN' : 'BLOCKED_TIER_MEMORY',
    startedAt: new Date().toISOString(), loadOk: false, loadMs: null, loadError: null,
    memAvailableBeforeMiB: avail0, memAvailableAfterLoadMiB: null, memAvailableAfterTasksMiB: null,
    rssHwmMiB: null, tasks: [], errors: [],
  };
  results.push(tierRes);
  const save = () => fs.writeFileSync(outPath, JSON.stringify({
    generatedAt: new Date().toISOString(), port: PORT, tiers: TIERS, reserveMiB: RAM_RESERVE_MIB,
    overheadMiB: OVERHEAD_MIB, results }, null, 2));
  save();
  if (!budget.allowed) {
    console.log(`  ${model.id}@${tier}: BLOCKED_TIER_MEMORY predicted=${pred.predictedMiB}MiB avail=${avail0}MiB`);
    return tierRes;
  }
  const file = path.join(BLOBS, model.file);
  fs.mkdirSync('/tmp/opencode/ws673d', { recursive: true });
  const logPath = `/tmp/opencode/ws673d/${model.id}-${tier}.log`;
  const logFd = fs.openSync(logPath, 'w');
  const env = { ...process.env };
  delete env.GGML_BACKEND_PATH;
  const args = ['-m', file, '--alias', model.id, '--host', '127.0.0.1', '--port', String(PORT),
    '--threads', '4', '--threads-batch', '4', '--parallel', '1', '--n-gpu-layers', '0',
    '--flash-attn', 'on', '--load-mode', 'mmap', '--jinja', '--ctx-size', String(tier), '--reasoning', 'off'];
  const proc = spawn(LLAMA, args, { env, stdio: ['ignore', logFd, logFd] });
  tierRes.pid = proc.pid;
  try {
    const t0 = Date.now();
    let healthy = false;
    while (Date.now() - t0 < 300000) {
      if (proc.exitCode !== null) break;
      try { const r = await fetchJson(`${BASE}/health`, {}, 3000); if (r.json?.status === 'ok') { healthy = true; break; } } catch {}
      await sleep(500);
    }
    tierRes.loadMs = Date.now() - t0;
    tierRes.loadOk = healthy;
    if (!healthy) tierRes.loadError = `health timeout / exit=${proc.exitCode}`;
    tierRes.memAvailableAfterLoadMiB = memAvailableMiB();
    if (healthy) {
      try {
        const props = await fetchJson(`${BASE}/props`, {}, 10000);
        tierRes.serverNCtx = props.json?.default_generation_settings?.params ? tier : null;
        tierRes.propsNCtx = props.json?.n_ctx ?? null;
      } catch {}
      const longTasks = [needleTask(tier), historyTask(tier), toolCountTask(tier)];
      const all = [
        ...STD_TASKS.map(t => ({ ...t, messages: t.kind === 'patch' ? null : [{ role: 'user', content: t.prompt }] })),
        ...longTasks,
      ];
      for (const task of all) {
        let rec;
        const estContent = task.kind === 'patch'
          ? Math.ceil(JSON.stringify(task.files).length / 4)
          : Math.ceil(JSON.stringify(task.messages || task.prompt).length / 4);
        const policy = checkPolicyDispatch({
          taskType: task.taskType || (task.id.startsWith('L_') ? 'RESEARCH' : 'READ'),
          estimateTokens: Math.max(1, estContent), fileCount: task.files ? Object.keys(task.files).length : 0,
          model: { servingContext: tier },
        });
        if (task.kind === 'patch') {
          const r = await runPatchTask(model.id, task);
          rec = { task: task.id, kind: task.kind, taskType: task.taskType, policyOk: policy.ok, policyReason: policy.ok ? null : policy.reason, ...r };
        } else {
          const gen = await chat(model.id, task.messages, task.maxTokens || 256);
          const hits = evalChecks(task, gen.output || '');
          const overflow = /context|exceeds|too (?:large|long)|maximum/i.test(gen.errorText || '') || gen.httpStatus === 400;
          if (overflow) tierRes.errors.push(`${task.id}: overflow/http400`);
          if (gen.timedOut) tierRes.errors.push(`${task.id}: timeout`);
          rec = { task: task.id, kind: task.kind, taskType: task.taskType || null, policyOk: policy.ok, policyReason: policy.ok ? null : policy.reason,
            ...gen, checks: hits, pass: gen.output ? hits.every(Boolean) : false,
            fillRatio: gen.promptTokens ? +(gen.promptTokens / tier).toFixed(3) : null };
        }
        tierRes.tasks.push(rec);
        console.log(`  ${model.id}@${tier}/${task.id}: ${rec.pass ? 'PASS' : 'FAIL'} promptTok=${rec.promptTokens ?? '?'} genTok/s=${rec.timings?.predicted_per_second?.toFixed(1) ?? '?'}`);
        save();
      }
      tierRes.rssHwmMiB = rssHwmMiB(proc.pid);
      tierRes.memAvailableAfterTasksMiB = memAvailableMiB();
    }
  } finally {
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(1500);
    if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch {} await sleep(1000); }
    try { fs.closeSync(logFd); } catch {}
    try {
      const log = fs.readFileSync(logPath, 'utf8');
      tierRes.serverLogTail = log.split('\n').filter(l => /model loaded|n_ctx|error|Error|overflow|exceed/i.test(l)).slice(-12).join('\n');
    } catch {}
  }
  tierRes.finishedAt = new Date().toISOString();
  save();
  return tierRes;
}

async function main() {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 ? argv[outIdx + 1] : 'reports/ws673d-context-results.json';
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 ? new Set(argv[onlyIdx + 1].split(',')) : null;
  try {
    const r = await fetchJson(`${BASE}/health`, {}, 2000);
    console.error(`FATAL: port ${PORT} already answers; refusing to disturb it`);
    process.exit(2);
  } catch {}
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(WORKROOT, { recursive: true });
  // Resume: reuse complete (model,tier) entries from a previous run; redo
  // tiers with transport failures or partial task lists.
  let results = [];
  if (fs.existsSync(outPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(outPath, 'utf8'));
      if (Array.isArray(prev.results)) {
        results = prev.results.filter(r =>
          r.status === 'BLOCKED_TIER_MEMORY' ||
          (r.tasks || []).length === 7 && !(r.tasks || []).some(t => /fetch failed|timeout after/i.test(t.error || '')));
        if (results.length) console.log(`resume: reusing ${results.length} completed tier(s) from ${outPath}`);
      }
    } catch {}
  }
  const done = new Set(results.map(r => `${r.model}:${r.tier}`));
  for (const model of MODELS) {
    for (const tier of TIERS) {
      const key = `${model.id}:${tier}`;
      if (only && !only.has(key)) continue;
      if (done.has(key)) { console.log(`skip completed ${key}`); continue; }
      console.log(`\n=== ${key} ===`);
      await runTier(model, tier, outPath, results);
      await sleep(2000);
    }
  }
  console.log(`\nwrote ${outPath} (${results.length} model-tier runs)`);
}

if (!process.env.WS673D_NO_MAIN) {
  main().catch(e => { console.error(e); process.exit(1); });
}
export { MODELS, TIERS, STD_TASKS, needleTask, historyTask, toolCountTask, predictedPeakMiB };
