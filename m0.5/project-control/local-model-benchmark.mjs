#!/usr/bin/env node
/**
 * WS673B local model benchmark runner (user-space, localhost only).
 *
 * Starts the Ollama-bundled llama-server on 127.0.0.1:18080 for each
 * weights-present model, once CPU-only (--n-gpu-layers 0) and once
 * CPU+AMD-GPU (Vulkan0 RX 540, partial offload sized to free VRAM),
 * then runs the same 4 coding tasks (temperature 0, --reasoning off =
 * direct-code mode, applied uniformly to every model),
 * and scores them by actually executing the returned code.
 *
 * Safety: spawns nothing else, kills only PIDs it spawned, refuses to
 * start if port 18080 is already occupied, never touches port 3001 or
 * the embedding server on 8090, downloads nothing.
 *
 * Usage: node m0.5/project-control/local-model-benchmark.mjs \
 *          --out reports/ws673b-raw-results.json [--only qwen3-1.7b-cpu,...]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';

const LLAMA = path.join(os.homedir(), '.local/ollama/lib/ollama/llama-server');
const VULKAN_LIB = path.join(os.homedir(), '.local/ollama/lib/ollama/vulkan/libggml-vulkan.so');
const BLOBS = path.join(os.homedir(), '.local/share/ollama-models/blobs');
const PORT = 18080;
const BASE = `http://127.0.0.1:${PORT}`;
const WORK = '/tmp/opencode/ws673b/work';
const CTX = 4096;
const MAX_TOKENS = 256;
const REQ_TIMEOUT_MS = 240000;

const MODELS = [
  { id: 'qwen3-1.7b', label: 'Qwen3 1.7B (ollama qwen3:1.7b)', file: 'sha256-3d0b790534fe4b79525fc3692950408dca41171676ed7e21db57af5c65ef6ab6', layers: 28 },
  { id: 'qwen2.5-coder-3b', label: 'Qwen2.5 Coder 3B Instruct (ollama qwen2.5-coder:3b)', file: 'sha256-4a188102020e9c9530b687fd6400f775c45e90a0d7baafe65bd0a36963fbb7ba', layers: 36 },
  { id: 'granite3.3-2b', label: 'Granite 3.3 2B Instruct (ollama granite3.3:2b)', file: 'sha256-ac71e9e32c0bea919b409c5918f69ca74339854b0319c5065e4e9fb6d95c4852', layers: 40 },
  { id: 'smollm2-1.7b', label: 'SmolLM2 1.7B (ollama smollm2:1.7b)', file: 'sha256-4d2396b16114669389d7555c15a1592aad584750310f648edad5ca8c4eccda17', layers: 24 },
  { id: 'gemma3-1b', label: 'Gemma 3 1B it (ollama gemma3:1b)', file: 'sha256-2f8c3d137f2496dcb4019e17a50f2974b89c1be1a742db3c80cc86f91cafeeef', layers: 26 },
  { id: 'llama3.2-1b-instruct-q4_0', label: 'Llama 3.2 1B Instruct Q4_0 (ollama llama3.2:1b-instruct-q4_0)', file: 'sha256-b98b382ad8598741921dd8fe72c0dbf59af0f93c1916ce848939d710dfdba81d', layers: 16 },
  { id: 'qwen3-0.6b', label: 'Qwen3 0.6B (ollama qwen3:0.6b)', file: 'sha256-7f4030143c1c477224c5434f8272c662a8b042079a0a584f0a27a1684fe2e1fa', layers: 28 },
  { id: 'orphan-qwen35-4b', label: 'ORPHAN blob cb304049 arch=qwen35 size_label=4.3B (identity unverified)', file: 'sha256-cb304049c80e71b5fddc967f41e0a95a362b8094b955f10a72a9eecb91155578', layers: 33 },
];

const TASKS = [
  {
    id: 'py_square', lang: 'python',
    prompt: 'Write a Python function named square that takes x and returns x*x. Output only Python code, no explanation.',
    testCode: '\nassert square(7) == 49\nassert square(-3) == 9\nassert square(0) == 0\nprint("OK")\n',
  },
  {
    id: 'py_reverse_words', lang: 'python',
    prompt: 'Write a Python function named reverse_words that takes a string s and returns the words in reverse order separated by single spaces. Output only Python code, no explanation.',
    testCode: '\nassert reverse_words("hello world foo") == "foo world hello"\nassert reverse_words("one") == "one"\nprint("OK")\n',
  },
  {
    id: 'py_fib_fix', lang: 'python',
    prompt: 'The following Python function is buggy:\n\ndef fib(n):\n    if n <= 1:\n        return 1\n    return fib(n-1) + fib(n-3)\n\nOutput only the corrected complete Python function named fib (fib(0)=0, fib(1)=1), no explanation.',
    testCode: '\nassert fib(0) == 0\nassert fib(1) == 1\nassert fib(10) == 55\nprint("OK")\n',
  },
  {
    id: 'js_is_even', lang: 'javascript',
    prompt: 'Write a JavaScript function named isEven that takes n and returns true if n is even, false otherwise. Output only JavaScript code, no explanation.',
    testCode: '\nconsole.log(isEven(2), isEven(3), isEven(-4), isEven(0));\n',
    expectStdout: 'true false true true',
  },
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function vramUsedBytes() {
  try { return Number(fs.readFileSync('/sys/class/drm/card1/device/mem_info_vram_used', 'utf8').trim()); }
  catch { return null; }
}
function vramTotalBytes() {
  try { return Number(fs.readFileSync('/sys/class/drm/card1/device/mem_info_vram_total', 'utf8').trim()); }
  catch { return null; }
}
function freeRamKb() {
  try {
    const m = fs.readFileSync('/proc/meminfo', 'utf8').match(/^MemAvailable:\s+(\d+)/m);
    return m ? Number(m[1]) : null;
  } catch { return null; }
}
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
async function waitHealthy(proc, timeoutMs = 180000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (proc.exitCode !== null) return { ok: false, reason: `server exited code=${proc.exitCode}` };
    try {
      const r = await fetchJson(`${BASE}/health`, {}, 3000);
      if (r.json?.status === 'ok') return { ok: true, loadMs: Date.now() - t0 };
    } catch {}
    await sleep(500);
  }
  return { ok: false, reason: 'health timeout' };
}
function extractCode(text, taskId) {
  const raw = String(text || '');
  const fence = raw.match(/```(?:python|javascript|js)?\s*\n([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  // Fallback: slice from the first top-level definition (short intro prose
  // before code should not hide a correct answer).
  if (taskId?.startsWith('py_')) {
    const m = raw.match(/^def [A-Za-z_]\w*\(/m);
    if (m) return raw.slice(m.index).trim();
  }
  if (taskId?.startsWith('js_')) {
    const m = raw.match(/^(?:function|const|let|var) [A-Za-z_]\w*/m);
    if (m) return raw.slice(m.index).trim();
  }
  return raw.trim();
}
function scoreTask(task, output) {
  const code = extractCode(output, task.id);
  if (!code) return { pass: false, detail: 'empty output', code };
  fs.mkdirSync(WORK, { recursive: true });
  const tag = `${task.id}-${process.pid}-${Date.now()}`;
  try {
    if (task.lang === 'python') {
      const f = path.join(WORK, tag + '.py');
      fs.writeFileSync(f, code + '\n' + task.testCode);
      const r = spawnSync('python3', [f], { encoding: 'utf8', timeout: 20000 });
      const ok = r.status === 0 && String(r.stdout || '').includes('OK');
      return { pass: ok, detail: ok ? 'executed OK' : `exit=${r.status} ${(r.stderr || r.stdout || '').slice(0, 300)}`, code };
    }
    const f = path.join(WORK, tag + '.js');
    fs.writeFileSync(f, code + '\n' + task.testCode);
    const r = spawnSync('node', [f], { encoding: 'utf8', timeout: 20000 });
    const out = String(r.stdout || '').trim();
    const ok = r.status === 0 && out === task.expectStdout;
    return { pass: ok, detail: ok ? `executed OK (${out})` : `exit=${r.status} stdout=${out.slice(0, 120)} ${(r.stderr || '').slice(0, 200)}`, code };
  } catch (e) {
    return { pass: false, detail: String(e).slice(0, 300), code };
  }
}

async function runOne(model, mode, outPath) {
  const file = path.join(BLOBS, model.file);
  const sizeBytes = fs.statSync(file).size;
  const result = {
    model: model.id, label: model.label, file: model.file, sizeBytes,
    mode, startedAt: new Date().toISOString(),
    device: mode === 'gpu' ? 'Vulkan0 (AMD Radeon RX Graphics RADV POLARIS11)' : 'CPU only',
    nGpuLayers: 0, loadMs: null, loadOk: false, loadError: null,
    vramBefore: vramUsedBytes(), vramAfterLoad: null,
    tasks: [], rssKbAfter: null, serverLogTail: '',
  };
  let env = { ...process.env };
  const args = ['-m', file, '--alias', model.id, '--host', '127.0.0.1', '--port', String(PORT),
    '--threads', '4', '--threads-batch', '4', '--parallel', '1',
    '--flash-attn', 'on', '--load-mode', 'mmap', '--jinja', '--ctx-size', String(CTX),
    '--reasoning', 'off'];
  if (mode === 'gpu') {
    delete env.GGML_BACKEND_PATH;
    env.GGML_BACKEND_PATH = VULKAN_LIB;
    const total = vramTotalBytes() || 2147483648;
    const free = total - (result.vramBefore || 0);
    const perLayer = sizeBytes / Math.max(1, model.layers);
    const ngl = Math.max(0, Math.min(model.layers, Math.floor((free * 0.78) / perLayer)));
    result.nGpuLayers = ngl;
    result.vramFreeBefore = free;
    args.push('--device', 'Vulkan0', '--n-gpu-layers', String(ngl), '--no-kv-offload');
  } else {
    delete env.GGML_BACKEND_PATH;
    args.push('--n-gpu-layers', '0');
  }
  const logPath = `/tmp/opencode/ws673b/${model.id}-${mode}.log`;
  const logFd = fs.openSync(logPath, 'w');
  const proc = spawn(LLAMA, args, { env, stdio: ['ignore', logFd, logFd] });
  result.pid = proc.pid;
  try {
    const h = await waitHealthy(proc);
    result.loadMs = h.loadMs ?? null;
    result.loadOk = h.ok;
    result.loadError = h.ok ? null : h.reason;
    if (!h.ok) return result;
    result.vramAfterLoad = vramUsedBytes();
    await sleep(500);
    for (const task of TASKS) {
      const t0 = Date.now();
      let rec;
      try {
        const r = await fetchJson(`${BASE}/v1/chat/completions`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: model.id,
            messages: [{ role: 'user', content: task.prompt }],
            temperature: 0, max_tokens: MAX_TOKENS, stream: false,
          }),
        }, REQ_TIMEOUT_MS);
        const wallMs = Date.now() - t0;
        const msg = r.json?.choices?.[0]?.message || {};
        const output = msg.content || '';
        const score = scoreTask(task, output);
        rec = {
          task: task.id, lang: task.lang, wallMs, httpStatus: r.status,
          finishReason: r.json?.choices?.[0]?.finish_reason ?? null,
          promptTokens: r.json?.usage?.prompt_tokens ?? null,
          completionTokens: r.json?.usage?.completion_tokens ?? null,
          timings: r.json?.timings || null,
          output, reasoningContent: msg.reasoning_content || null, pass: score.pass, scoreDetail: score.detail, extractedCode: score.code,
        };
      } catch (e) {
        rec = { task: task.id, lang: task.lang, wallMs: Date.now() - t0, error: String(e).slice(0, 400), pass: false, output: '' };
      }
      result.tasks.push(rec);
      console.log(`  ${model.id}/${mode}/${task.id}: pass=${rec.pass} wall=${rec.wallMs}ms gen_tok_s=${rec.timings?.predicted_per_second ?? '?'}`);
    }
    try {
      const st = fs.readFileSync(`/proc/${proc.pid}/status`, 'utf8');
      const m = st.match(/^VmHWM:\s+(\d+) kB/m);
      result.rssKbAfter = m ? Number(m[1]) : null;
    } catch {}
    result.vramAfterTasks = vramUsedBytes();
  } finally {
    try { proc.kill('SIGTERM'); } catch {}
    await sleep(1500);
    if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch {} await sleep(1000); }
    try { fs.closeSync(logFd); } catch {}
    try {
      const log = fs.readFileSync(logPath, 'utf8');
      result.serverLogTail = log.split('\n').filter(l => /Vulkan|model loaded|n_ctx|error|Error|VRAM|offload/i.test(l)).slice(-25).join('\n');
    } catch {}
  }
  result.finishedAt = new Date().toISOString();
  return result;
}

async function main() {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 ? argv[outIdx + 1] : 'reports/ws673b-raw-results.json';
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 ? new Set(argv[onlyIdx + 1].split(',')) : null;

  // Port must be free.
  try {
    const r = await fetchJson(`${BASE}/health`, {}, 2000);
    console.error(`FATAL: port ${PORT} already answers (status=${r.status}); refusing to disturb it`);
    process.exit(2);
  } catch {}

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.mkdirSync(WORK, { recursive: true });
  const results = [];
  for (const model of MODELS) {
    for (const mode of ['cpu', 'gpu']) {
      const key = `${model.id}-${mode}`;
      if (only && !only.has(key)) continue;
      console.log(`\n=== ${key} ===`);
      const res = await runOne(model, mode, outPath);
      results.push(res);
      fs.writeFileSync(outPath, JSON.stringify({
        generatedAt: new Date().toISOString(), port: PORT, ctx: CTX, maxTokens: MAX_TOKENS,
        tasks: TASKS.map(t => t.id), results,
      }, null, 2));
      console.log(`  loadOk=${res.loadOk} loadMs=${res.loadMs} ngl=${res.nGpuLayers} passes=${res.tasks.filter(t => t.pass).length}/${res.tasks.length}`);
      await sleep(2000); // let VRAM/port settle between runs
    }
  }
  console.log(`\nwrote ${outPath} (${results.length} runs)`);
}

main().catch(e => { console.error(e); process.exit(1); });
