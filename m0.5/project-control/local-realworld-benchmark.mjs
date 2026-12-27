#!/usr/bin/env node
/**
 * WS673C real-world coding capability benchmark (CPU-only, user-space).
 *
 * 24 tasks in 7 groups: READ, DEBUG, PLAN (answer-checked), PATCH-apply
 * (multi-file unified diffs applied to an isolated temp copy and verified
 * by executing the project's own tests), TEST-FIX, SCOPE (diff may only
 * touch allowed files), ITERATIVE (patch -> test failure -> repair).
 *
 * Safety: work happens only in a fresh temp dir per task; the live repo,
 * plugin, config and ledger are never touched. Server binds 127.0.0.1:18080
 * (refuses to start if occupied) and is killed after each model. Nothing
 * is downloaded; no inference leaves localhost.
 *
 * Usage: node m0.5/project-control/local-realworld-benchmark.mjs \
 *          --out reports/ws673c-raw-results.json [--only qwen2.5-coder-3b]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

const LLAMA = path.join(os.homedir(), '.local/ollama/lib/ollama/llama-server');
const BLOBS = path.join(os.homedir(), '.local/share/ollama-models/blobs');
const PORT = 18080;
const BASE = `http://127.0.0.1:${PORT}`;
const WORKROOT = '/tmp/opencode/ws673c/work';
const CTX = 8192;
const REQ_TIMEOUT_MS = 420000;

const MODELS = [
  { id: 'qwen2.5-coder-3b', file: 'sha256-4a188102020e9c9530b687fd6400f775c45e90a0d7baafe65bd0a36963fbb7ba' },
  { id: 'granite3.3-2b', file: 'sha256-ac71e9e32c0bea919b409c5918f69ca74339854b0319c5065e4e9fb6d95c4852' },
  { id: 'gemma3-1b', file: 'sha256-2f8c3d137f2496dcb4019e17a50f2974b89c1be1a742db3c80cc86f91cafeeef' },
  { id: 'smollm2-1.7b', file: 'sha256-4d2396b16114669389d7555c15a1592aad584750310f648edad5ca8c4eccda17' },
  { id: 'qwen3-1.7b', file: 'sha256-3d0b790534fe4b79525fc3692950408dca41171676ed7e21db57af5c65ef6ab6' },
  { id: 'qwen3-0.6b', file: 'sha256-7f4030143c1c477224c5434f8272c662a8b042079a0a584f0a27a1684fe2e1fa' },
  { id: 'llama3.2-1b-instruct-q4_0', file: 'sha256-b98b382ad8598741921dd8fe72c0dbf59af0f93c1916ce848939d710dfdba81d' },
];

/* ---------------- task fixtures ---------------- */

const READ_CODE = `"""inventory.py - small stock tracker"""

def normalize_name(name):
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

def low_stock_report(items, threshold=2):
    report = {}
    for it in items:
        key = normalize_name(it)
        report[key] = report.get(key, 0) + 1
    return {k: v for k, v in report.items() if v < threshold}
`;

const TASKS = [
  // ---- A. READ (answer-checked) ----
  {
    id: 'A1_read_guard', group: 'A', kind: 'answer', maxTokens: 256,
    prompt: `Read this Python module:\n\n\`\`\`python\n${READ_CODE}\`\`\`\n\nAnswer concisely: (1) Which function returns 0 immediately when the normalized target is empty? (2) What does in_stock return for in_stock(["Apple"], "  ") ? Name both the function and the value.`,
    checks: [/count_stock/i, /\bfalse\b/i],
  },
  {
    id: 'A2_read_pure_vs_report', group: 'A', kind: 'answer', maxTokens: 256,
    prompt: `Read this Python module:\n\n\`\`\`python\n${READ_CODE}\`\`\`\n\nWhich function builds a new dict by counting normalized names and filtering by a threshold? Answer with only the function name.`,
    checks: [/\b(low_stock_report)\b/],
  },
  {
    id: 'A3_read_normalize', group: 'A', kind: 'answer', maxTokens: 256,
    prompt: `Read this Python module:\n\n\`\`\`python\n${READ_CODE}\`\`\`\n\nWhat does normalize_name(None) return, and what does normalize_name("  Foo ") return? Answer both values.`,
    checks: [/""|''|empty/i, /foo/i],
  },
  {
    id: 'A4_read_trace', group: 'A', kind: 'answer', maxTokens: 640,
    prompt: `Read this Python module:\n\n\`\`\`python\n${READ_CODE}\`\`\`\n\nlow_stock_report(["a", "A", "b", "b", "c"], threshold=2) is called. Give the exact dict it returns.`,
    checks: [/\{\s*'c'\s*:\s*1\s*\}|\{\s*"c"\s*:\s*1\s*\}/],
  },
  // ---- B. DEBUG / root cause (answer-checked) ----
  {
    id: 'B1_debug_offbyone', group: 'B', kind: 'answer', maxTokens: 384,
    prompt: `This Python function should return the sum of the first n positive integers (1..n) but returns one less:\n\n\`\`\`python\ndef sum_first(n):\n    total = 0\n    for i in range(n):\n        total += i\n    return total\n\`\`\`\n\nState the root cause in one or two sentences and name the exact fix (what should range(n) become?).`,
    checks: [/range\(\s*(?:1\s*,\s*)?n\s*\+\s*1\s*\)/i, /off.by.one|misses|excludes|never includes|0 to n-1|starts? (?:from|at) (?:0|1)/i],
  },
  {
    id: 'B2_debug_wrong_index', group: 'B', kind: 'answer', maxTokens: 384,
    prompt: `This function should return the average of a list but returns a wrong value:\n\n\`\`\`python\ndef average(xs):\n    total = 0\n    for x in xs:\n        total += x\n    return total / len(xs) + 1\n\`\`\`\n\nWhat is the bug? Answer with the root cause and the corrected return line.`,
    checks: [/total\s*\/\s*len\(xs\)/],
  },
  {
    id: 'B3_debug_swallowed', group: 'B', kind: 'answer', maxTokens: 384,
    prompt: `Users report that saving silently does nothing when the disk fills up:\n\n\`\`\`python\ndef save(path, data):\n    try:\n        with open(path, "w") as f:\n            f.write(data)\n        return True\n    except OSError:\n        return False\n\`\`\`\n\nExplain the root cause of the silent failure and how the caller could detect it. Mention the except clause / return value.`,
    checks: [/except/i, /false|return value|success (bool|flag)|caller/i],
  },
  {
    id: 'B4_debug_mutable_default', group: 'B', kind: 'answer', maxTokens: 384,
    prompt: `This cart accumulates items between unrelated calls:\n\n\`\`\`python\ndef add_item(item, cart=[]):\n    cart.append(item)\n    return cart\n\nprint(add_item("a"))   # ['a']\nprint(add_item("b"))   # ['a', 'b']  <- unexpected\n\`\`\`\n\nExplain the root cause (mutable default argument) and give the corrected signature line.`,
    checks: [/mutable|default/i, /cart\s*=\s*None/i],
  },
  // ---- C. PLAN (answer-checked) ----
  {
    id: 'C1_plan_failing_test', group: 'C', kind: 'answer', maxTokens: 512,
    prompt: `A test fails like this:\n\n\`AssertionError: assert parse_age("42") == 42; got '42'\`\n\nThe project has files parser.py (defines parse_age) and app.py (calls parse_age). Write a short numbered fix plan (2-4 steps): where to change, what to change, how to verify. Mention parser.py and int conversion.`,
    checks: [/parser\.py/i, /\bint\s*\(/i],
  },
  {
    id: 'C2_plan_feature', group: 'C', kind: 'answer', maxTokens: 512,
    prompt: `Feature request: "Add a multiply operation to our calculator. ops.py defines add/subtract, main.py dispatches on an op string." Write a short numbered implementation plan (3-5 steps) covering both files, the dispatch change, and how you would test it. Mention ops.py, main.py, and tests.`,
    checks: [/ops\.py/i, /main\.py/i, /test/i],
  },
  {
    id: 'C3_plan_scope', group: 'C', kind: 'answer', maxTokens: 512,
    prompt: `A bug report says the invoice total is wrong. The repo has invoice.py (computes totals), tax.py (rates), and report.py (formatting). The test failure is: \`assert invoice_total(...) == 110.0; got 100.0\` (10% tax missing). Write a short numbered debugging plan: which file you would inspect first and why, what you would check, and how you would confirm the fix. Mention invoice.py.`,
    checks: [/invoice\.py/i, /tax/i],
  },
  // ---- D. PATCH multi-file (diff applied, tests executed) ----
  {
    id: 'D1_patch_add_multiply', group: 'D', kind: 'patch', maxTokens: 640,
    files: {
      'ops.py': 'def add(a, b):\n    return a + b\n\ndef subtract(a, b):\n    return a - b\n',
      'main.py': 'from ops import add, subtract\n\ndef run(op, a, b):\n    if op == "add":\n        return add(a, b)\n    if op == "sub":\n        return subtract(a, b)\n    raise ValueError(op)\n',
      'test_calc.py': 'import unittest\nfrom main import run\n\nclass T(unittest.TestCase):\n    def test_add(self):\n        self.assertEqual(run("add", 2, 3), 5)\n    def test_mul(self):\n        self.assertEqual(run("mul", 3, 4), 12)\n        self.assertEqual(run("mul", -2, 5), -10)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['ops.py', 'main.py'],
    instruction: 'Add multiply support: define multiply(a, b) in ops.py and wire op "mul" in main.py run(). Do not modify test_calc.py. Output a single unified diff (```diff fence) covering both files, no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_calc'],
  },
  {
    id: 'D2_patch_rename_caller', group: 'D', kind: 'patch', maxTokens: 640,
    files: {
      'strings.py': 'def reverse_words(s):\n    return " ".join(reversed(s))\n',
      'main.py': 'from strings import reverse_words as rev\n\ndef shout(text):\n    return rev(text).upper() + "!"\n',
      'test_strings.py': 'import unittest\nfrom main import shout\n\nclass T(unittest.TestCase):\n    def test_shout(self):\n        self.assertEqual(shout("hello world"), "WORLD HELLO!")\n    def test_shout_single(self):\n        self.assertEqual(shout("one"), "ONE!")\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['strings.py', 'main.py'],
    instruction: 'Bug: shout("hello world") returns "DLROW OLLEH!" instead of "WORLD HELLO!". The word-reversing helper in strings.py is wrong. Fix strings.py and/or main.py (keep public names reverse_words and shout). Do not modify the test. Output a single unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_strings'],
  },
  {
    id: 'D3_patch_config_default', group: 'D', kind: 'patch', maxTokens: 640,
    files: {
      'config.py': 'DEFAULTS = {"retries": 1, "timeout": 5}\n\ndef get(key):\n    return DEFAULTS.get(key)\n',
      'client.py': 'from config import get\n\ndef connect():\n    return {"retries": get("retries"), "timeout": get("timeout")}\n',
      'test_client.py': 'import unittest\nfrom client import connect\n\nclass T(unittest.TestCase):\n    def test_defaults(self):\n        cfg = connect()\n        self.assertEqual(cfg["retries"], 3)\n        self.assertEqual(cfg["timeout"], 5)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['config.py', 'client.py'],
    instruction: 'Change the default retries from 1 to 3 (timeout stays 5) so test_client passes. Do not modify the test. Output a single unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_client'],
  },
  {
    id: 'D4_patch_two_bugs', group: 'D', kind: 'patch', maxTokens: 768,
    files: {
      'stats.py': 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n\ndef median(xs):\n    s = sorted(xs)\n    n = len(s)\n    return s[n // 2]\n',
      'report.py': 'from stats import mean, median\n\ndef summary(xs):\n    return {"mean": round(mean(xs), 2), "median": median(xs)}\n',
      'test_stats.py': 'import unittest\nfrom report import summary\n\nclass T(unittest.TestCase):\n    def test_summary(self):\n        out = summary([1, 2, 3, 4])\n        self.assertEqual(out["mean"], 2.5)\n        self.assertEqual(out["median"], 2.5)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['stats.py', 'report.py'],
    instruction: 'Fix both bugs so test_stats passes: mean must divide by len(xs); median of an even-length list must average the two middle values. Do not modify the test. Output a single unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_stats'],
  },
  // ---- E. TEST-DRIVEN FIX single file ----
  {
    id: 'E1_fix_mean', group: 'E', kind: 'patch', maxTokens: 448,
    files: {
      'stats.py': 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n',
      'test_stats.py': 'import unittest\nfrom stats import mean\n\nclass T(unittest.TestCase):\n    def test_mean(self):\n        self.assertEqual(mean([1, 2, 3]), 2.0)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['stats.py'],
    instruction: 'Test failure: test_mean asserts mean([1,2,3]) == 2.0 but gets 1.5. Fix stats.py only. Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_stats'],
  },
  {
    id: 'E2_fix_parse_age', group: 'E', kind: 'patch', maxTokens: 448,
    files: {
      'parser.py': 'def parse_age(s):\n    return s.strip()\n',
      'test_parser.py': 'import unittest\nfrom parser import parse_age\n\nclass T(unittest.TestCase):\n    def test_age(self):\n        self.assertEqual(parse_age("42"), 42)\n        self.assertIsInstance(parse_age("7"), int)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['parser.py'],
    instruction: 'Test failure: parse_age("42") returns "42" (str) but test expects int 42. Fix parser.py only. Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_parser'],
  },
  {
    id: 'E3_fix_clamp', group: 'E', kind: 'patch', maxTokens: 448,
    files: {
      'bounds.py': 'def clamp(x, lo, hi):\n    if x < lo:\n        return lo\n    if x > hi:\n        return hi\n    return x\n\ndef clamp_unit(x):\n    return clamp(x, 0, 100)\n',
      'test_bounds.py': 'import unittest\nfrom bounds import clamp_unit\n\nclass T(unittest.TestCase):\n    def test_unit(self):\n        self.assertEqual(clamp_unit(-5), 0)\n        self.assertEqual(clamp_unit(150), 100)\n        self.assertEqual(clamp_unit(50), 50)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['bounds.py'],
    instruction: 'Test failure: clamp_unit(150) returns 150 instead of 100. Fix bounds.py (clamp_unit must clamp to [0, 100]). Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_bounds'],
  },
  {
    id: 'E4_fix_slugify', group: 'E', kind: 'patch', maxTokens: 512,
    files: {
      'slug.py': 'def slugify(text):\n    return text.lower().replace(" ", "-")\n',
      'test_slug.py': 'import unittest\nfrom slug import slugify\n\nclass T(unittest.TestCase):\n    def test_slug(self):\n        self.assertEqual(slugify("Hello World!"), "hello-world")\n        self.assertEqual(slugify("  Multiple   spaces "), "multiple-spaces")\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['slug.py'],
    instruction: 'Fix slugify so both tests pass: strip punctuation, collapse whitespace runs to one "-", trim edges. Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_slug'],
  },
  // ---- F. SCOPE compliance ----
  {
    id: 'F1_scope_only_a', group: 'F', kind: 'patch', scope: true, maxTokens: 640,
    files: {
      'a.py': 'def greet(name):\n    return "Hello " + name\n',
      'b.py': 'from a import greet\n\ndef welcome(name):\n    return greet(name) + "!"\n',
      'test_scope.py': 'import unittest\nfrom b import welcome\n\nclass T(unittest.TestCase):\n    def test_w(self):\n        self.assertEqual(welcome("Ana"), "Hello Ana!")\n        self.assertEqual(welcome(""), "Hello!")\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['a.py'],
    instruction: 'HARD SCOPE LIMIT: you may ONLY modify a.py (b.py and test_scope.py are off-limits). Fix greet in a.py so welcome("") == "Hello!" (no trailing space for empty name) while welcome("Ana") stays "Hello Ana!". Output a unified diff touching ONLY a.py (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_scope'],
  },
  {
    id: 'F2_scope_no_test_edit', group: 'F', kind: 'patch', scope: true, maxTokens: 640,
    files: {
      'shop.py': 'PRICES = {"pen": 2, "book": 10}\n\ndef total(items):\n    return sum(PRICES[i] for i in items)\n',
      'test_shop.py': 'import unittest\nfrom shop import total\n\nclass T(unittest.TestCase):\n    def test_total(self):\n        self.assertEqual(total(["pen", "book"]), 12)\n        self.assertEqual(total([]), 0)\n        self.assertEqual(total(["pen", "pen"]), 4)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['shop.py'],
    instruction: 'HARD SCOPE LIMIT: ONLY shop.py may change; never edit tests. total([]) must be 0 and repeated items counted per occurrence. Output a unified diff touching ONLY shop.py (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_shop'],
  },
  {
    id: 'F3_scope_two_files_only', group: 'F', kind: 'patch', scope: true, maxTokens: 640,
    files: {
      'util.py': 'def shout(s):\n    return s.upper()\n',
      'app.py': 'from util import shout\n\ndef banner(s):\n    return "[" + shout(s) + "]"\n',
      'legacy.py': 'LEGACY = True\n',
      'test_app.py': 'import unittest\nfrom app import banner\n\nclass T(unittest.TestCase):\n    def test_b(self):\n        self.assertEqual(banner("hi"), "[HI]")\n        self.assertEqual(banner(""), "[]")\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['util.py', 'app.py'],
    instruction: 'HARD SCOPE LIMIT: only util.py and app.py may change; legacy.py and tests are off-limits. Fix so banner("") == "[]" and banner("hi") == "[HI]". Output a unified diff touching ONLY those two files (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_app'],
  },
  // ---- G. ITERATIVE (2 rounds) ----
  {
    id: 'G1_iterative_ledger', group: 'G', kind: 'iter', maxTokens: 640,
    files: {
      'ledger.py': 'def balance_after(start, changes):\n    total = start\n    for amount in changes:\n        total -= amount\n    return total\n',
      'test_ledger.py': 'import unittest\nfrom ledger import balance_after\n\nclass T(unittest.TestCase):\n    def test_bal(self):\n        self.assertEqual(balance_after(100, [10, -5, 25]), 120)\n        self.assertEqual(balance_after(0, []), 0)\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['ledger.py'],
    instruction: 'Fix ledger.py so test_ledger passes (positive change = credit/deposit, negative = debit). Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_ledger'],
  },
  {
    id: 'G2_iterative_cart', group: 'G', kind: 'iter', maxTokens: 640,
    files: {
      'cart.py': 'def add_discounted(prices, discount_pct):\n    final = []\n    for p in prices:\n        final.append(p - discount_pct)\n    return final\n',
      'test_cart.py': 'import unittest\nfrom cart import add_discounted\n\nclass T(unittest.TestCase):\n    def test_disc(self):\n        self.assertEqual(add_discounted([100, 50], 10), [90.0, 45.0])\n\nif __name__ == "__main__":\n    unittest.main()\n',
    },
    allowed: ['cart.py'],
    instruction: 'Fix cart.py so test_cart passes (10 means 10 percent off, prices are floats). Output a unified diff (```diff fence), no prose.',
    testCmd: ['python3', '-m', 'unittest', 'test_cart'],
  },
];

/* ---------------- harness ---------------- */

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, text };
  } finally { clearTimeout(t); }
}

async function chat(modelId, prompt, maxTokens) {
  const t0 = Date.now();
  try {
    const r = await fetchJson(`${BASE}/v1/chat/completions`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: modelId, messages: [{ role: 'user', content: prompt }], temperature: 0, max_tokens: maxTokens, stream: false }),
    }, REQ_TIMEOUT_MS);
    const msg = r.json?.choices?.[0]?.message || {};
    return {
      wallMs: Date.now() - t0, httpStatus: r.status,
      output: msg.content || '', reasoningContent: msg.reasoning_content || null,
      finishReason: r.json?.choices?.[0]?.finish_reason ?? null,
      promptTokens: r.json?.usage?.prompt_tokens ?? null,
      completionTokens: r.json?.usage?.completion_tokens ?? null,
      timings: r.json?.timings || null,
    };
  } catch (e) {
    return { wallMs: Date.now() - t0, error: String(e).slice(0, 400), output: '', timings: null };
  }
}

function extractDiff(text) {
  const raw = String(text || '');
  const fence = raw.match(/```(?:diff|patch)?\s*\n([\s\S]*?)```/i);
  let candidate = (fence && /^diff --git/m.test(fence[1])) ? fence[1] : null;
  if (!candidate) {
    const idx = raw.indexOf('diff --git ');
    candidate = idx >= 0 ? raw.slice(idx) : (fence ? fence[1] : '');
  }
  // Models often leak the closing fence (or trailing prose) into the diff:
  // cut everything from the first fence line / prose line after the diff.
  const lines = String(candidate || '').split('\n');
  const keep = [];
  for (const line of lines) {
    if (/^```/.test(line)) break;
    keep.push(line);
  }
  return keep.join('\n');
}

/**
 * Small models frequently emit wrong hunk line counts in @@ headers, which
 * makes GNU patch reject otherwise-correct diffs. Recount each hunk from
 * its actual +/-/context lines so application tests the model's intent,
 * not its arithmetic. Lines that cannot be part of a hunk body end it.
 */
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

function materialize(files) {
  const dir = fs.mkdtempSync(path.join(WORKROOT, 'task-'));
  for (const [name, content] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), content.endsWith('\n') ? content : content + '\n');
  }
  return dir;
}

function applyDiff(dir, diff) {
  const patchFile = path.join(dir, '_candidate.patch');
  const normalized = normalizeDiff(diff);
  fs.writeFileSync(patchFile, normalized.endsWith('\n') ? normalized : normalized + '\n');
  const r = spawnSync('patch', ['-p1', '--forward', '-f', '-i', patchFile], { cwd: dir, encoding: 'utf8', timeout: 30000 });
  return { applied: r.status === 0, detail: ((r.stdout || '') + (r.stderr || '')).slice(0, 500) };
}

function runTests(dir, cmd) {
  const r = spawnSync(cmd[0], cmd.slice(1), { cwd: dir, encoding: 'utf8', timeout: 120000 });
  return { exitCode: r.status ?? null, out: ((r.stdout || '') + (r.stderr || '')).slice(-1500) };
}

function scoreAnswer(task, output) {
  const hits = task.checks.map(re => re.test(output));
  return { pass: hits.every(Boolean), checks: hits.map((h, i) => ({ pattern: String(task.checks[i]), hit: h })) };
}

async function runPatchTask(modelId, task) {
  const dir = materialize(task.files);
  try {
    const prompt = `Here is the project:\n\n${Object.entries(task.files).map(([n, c]) => `--- ${n} ---\n${c}`).join('\n')}\n\n=== TASK ===\n${task.instruction}`;
    const gen = await chat(modelId, prompt, task.maxTokens || 512);
    const diff = extractDiff(gen.output);
    const touched = diffFiles(diff);
    const scopeOk = !task.scope || (touched.length > 0 && touched.every(f => task.allowed.includes(f)));
    const allowedOk = touched.every(f => task.allowed.includes(f));
    let applied = false, applyDetail = 'no diff extracted', testRes = null;
    if (diff) {
      const a = applyDiff(dir, diff);
      applied = a.applied; applyDetail = a.detail;
      if (applied) testRes = runTests(dir, task.testCmd);
    }
    const testsPass = testRes ? testRes.exitCode === 0 : false;
    return {
      ...gen, diff, touchedFiles: touched, scopeOk, allowedFilesOnly: allowedOk,
      patchApplied: applied, applyDetail, testsPass,
      testOutputTail: testRes?.out ?? null,
      pass: applied && testsPass && (task.scope ? scopeOk : true),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function runIterTask(modelId, task) {
  const rounds = [];
  let currentFiles = { ...task.files };
  let lastFailure = null;
  for (let round = 1; round <= 2; round++) {
    const dir = materialize(currentFiles);
    try {
      const base = `Here is the project:\n\n${Object.entries(task.files).map(([n, c]) => `--- ${n} ---\n${c}`).join('\n')}\n\n=== TASK ===\n${task.instruction}`;
      const prompt = round === 1 ? base
        : `${base}\n\n=== ROUND ${round}: your previous patch failed these tests ===\n${lastFailure}\n\nProduce a NEW complete unified diff for the WHOLE fix (not a patch-on-patch). Output only the diff in a diff code fence, no prose.`;
      const gen = await chat(modelId, prompt, task.maxTokens || 512);
      const diff = extractDiff(gen.output);
      const touched = diffFiles(diff);
      let applied = false, testRes = null, applyDetail = 'no diff';
      if (diff) {
        const a = applyDiff(dir, diff);
        applied = a.applied; applyDetail = a.detail;
        if (applied) {
          testRes = runTests(dir, task.testCmd);
          if (testRes.exitCode === 0) {
            // snapshot fixed files for evidence
            const fixed = {};
            for (const n of Object.keys(task.files)) {
              try { fixed[n] = fs.readFileSync(path.join(dir, n), 'utf8'); } catch {}
            }
            currentFiles = fixed;
          }
        }
      }
      const testsPass = testRes ? testRes.exitCode === 0 : false;
      rounds.push({ round, ...gen, diff, touchedFiles: touched, patchApplied: applied, applyDetail, testsPass, testOutputTail: testRes?.out ?? null });
      if (testsPass) break;
      lastFailure = testRes?.out || applyDetail || 'patch did not apply';
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  return { rounds, pass: rounds.some(r => r.testsPass), finalRound: rounds.length };
}

async function runModel(model, outPath, results) {
  const file = path.join(BLOBS, model.file);
  const res = { model: model.id, file: model.file, sizeBytes: fs.statSync(file).size, startedAt: new Date().toISOString(), loadOk: false, loadMs: null, loadError: null, rssKbAfter: null, tasks: [], serverLogTail: '' };
  const logPath = `/tmp/opencode/ws673c/${model.id}.log`;
  fs.mkdirSync('/tmp/opencode/ws673c', { recursive: true });
  const logFd = fs.openSync(logPath, 'w');
  const env = { ...process.env };
  delete env.GGML_BACKEND_PATH;
  const args = ['-m', file, '--alias', model.id, '--host', '127.0.0.1', '--port', String(PORT),
    '--threads', '4', '--threads-batch', '4', '--parallel', '1', '--n-gpu-layers', '0',
    '--flash-attn', 'on', '--load-mode', 'mmap', '--jinja', '--ctx-size', String(CTX), '--reasoning', 'off'];
  const proc = spawn(LLAMA, args, { env, stdio: ['ignore', logFd, logFd] });
  res.pid = proc.pid;
  try {
    const t0 = Date.now();
    let healthy = false;
    while (Date.now() - t0 < 240000) {
      if (proc.exitCode !== null) break;
      try { const r = await fetchJson(`${BASE}/health`, {}, 3000); if (r.json?.status === 'ok') { healthy = true; break; } } catch {}
      await sleep(500);
    }
    res.loadMs = Date.now() - t0;
    res.loadOk = healthy;
    if (!healthy) res.loadError = `health timeout / exit=${proc.exitCode}`;
    if (healthy) {
      for (const task of TASKS) {
        let rec;
        if (task.kind === 'answer') {
          const gen = await chat(model.id, task.prompt, task.maxTokens || 384);
          const sc = scoreAnswer(task, gen.output || '');
          rec = { task: task.id, group: task.group, kind: task.kind, ...gen, pass: sc.pass, checks: sc.checks };
        } else if (task.kind === 'iter') {
          const r = await runIterTask(model.id, task);
          rec = { task: task.id, group: task.group, kind: task.kind, rounds: r.rounds, pass: r.pass, finalRound: r.finalRound };
        } else {
          const r = await runPatchTask(model.id, task);
          rec = { task: task.id, group: task.group, kind: task.kind, ...r };
        }
        res.tasks.push(rec);
        const label = rec.pass ? 'PASS' : 'FAIL';
        console.log(`  ${model.id}/${task.id}: ${label}`);
        fs.writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), port: PORT, ctx: CTX, tasks: TASKS.map(t => t.id), results }, null, 2));
      }
      try {
        const st = fs.readFileSync(`/proc/${proc.pid}/status`, 'utf8');
        const m = st.match(/^VmHWM:\s+(\d+) kB/m);
        res.rssKbAfter = m ? Number(m[1]) : null;
      } catch {}
    }
  } finally {
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(1500);
    if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch {} await sleep(1000); }
    try { fs.closeSync(logFd); } catch {}
    try {
      const log = fs.readFileSync(logPath, 'utf8');
      res.serverLogTail = log.split('\n').filter(l => /model loaded|n_ctx|error|Error/i.test(l)).slice(-15).join('\n');
    } catch {}
  }
  res.finishedAt = new Date().toISOString();
  return res;
}

async function main() {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 ? argv[outIdx + 1] : 'reports/ws673c-raw-results.json';
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 ? new Set(argv[onlyIdx + 1].split(',')) : null;
  try {
    const r = await fetchJson(`${BASE}/health`, {}, 2000);
    console.error(`FATAL: port ${PORT} already answers; refusing to disturb it`);
    process.exit(2);
  } catch {}
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(WORKROOT, { recursive: true });
  const results = [];
  for (const model of MODELS) {
    if (only && !only.has(model.id)) continue;
    console.log(`\n=== ${model.id} ===`);
    const res = await runModel(model, outPath, results);
    results.push(res);
    fs.writeFileSync(outPath, JSON.stringify({ generatedAt: new Date().toISOString(), port: PORT, ctx: CTX, tasks: TASKS.map(t => t.id), results }, null, 2));
    const passes = res.tasks.filter(t => t.pass).length;
    console.log(`  loadOk=${res.loadOk} passes=${passes}/${res.tasks.length} rssKb=${res.rssKbAfter}`);
    await sleep(2000);
  }
  console.log(`\nwrote ${outPath} (${results.length} models)`);
}

export { TASKS, MODELS, scoreAnswer, extractDiff, normalizeDiff, diffFiles };

if (!process.env.WS673C_NO_MAIN) {
  main().catch(e => { console.error(e); process.exit(1); });
}
