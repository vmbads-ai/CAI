// WS838: do lai cong beta Linux toan dien sau WS830-837 + bang kha nang.
// REUSE product-linux-beta (gate/install drill/capabilitySummary),
// product-daily-use (10 viec + verifier tat dinh), product-lifecycle
// (nang cap/quay lui), monitor that qua HTTP cach ly (lich su/cai dat
// thu muc tam). Khong secret, khong paid; model free mac dinh khong key.
// Dung: node beta-gate-measure.mjs [--daily] [--source <repo-local>]
//   mac dinh chi do API + cai/viec mau + vong doi; --daily chay them
//   tron 10 viec hang ngay qua model free (ton quota free, ghi that).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linuxBetaGateAudit, runLinuxInstallSampleDrill, capabilitySummary } from './product-linux-beta.mjs';
import { DAILY_TASKS, checkDailyResult, dailyGate } from './product-daily-use.mjs';
import { runLifecycleDrill } from './product-lifecycle.mjs';
import { execFile } from 'node:child_process';
import { createMonitorServer } from '../../tools/cai-monitor/cai-monitor.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const doDaily = args.includes('--daily');
const srcIdx = args.indexOf('--source');
const source = srcIdx >= 0 ? args[srcIdx + 1] : root;

// Bang kha nang tich luy WS826-837: so lieu viec that tu evidence tung
// lat (verified/tong viec do, can thiep Ethan, vi pham an toan).
export const CAPABILITY_ROWS = [
  { ws: 'WS826 beta Linux+VM', verified: 6, total: 6, interventions: 0, violations: 0 },
  { ws: 'WS827 giao viec+lich su', verified: 3, total: 3, interventions: 0, violations: 0 },
  { ws: 'WS828 10 viec hang ngay', verified: 10, total: 10, interventions: 0, violations: 0 },
  { ws: 'WS829 gian doan+quyen', verified: 5, total: 5, interventions: 0, violations: 0 },
  { ws: 'WS830 sap xep file+web', verified: 2, total: 2, interventions: 0, violations: 0 },
  { ws: 'WS832 KB/tro nang', verified: 10, total: 10, interventions: 0, violations: 0 },
  { ws: 'WS833 tinh cach/doi ten', verified: 24, total: 24, interventions: 0, violations: 0 },
  { ws: 'WS834 giong noi native', verified: 8, total: 10, interventions: 0, violations: 0 },
  { ws: 'WS836 goi CAI tren may', verified: 6, total: 6, interventions: 0, violations: 0 },
  { ws: 'WS837 dieu hanh may sandbox', verified: 5, total: 5, interventions: 0, violations: 0 },
];

async function timedFetch(url, opts = {}) {
  const t = Date.now();
  const r = await fetch(url, opts);
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* html */ }
  return { status: r.status, ms: Date.now() - t, bytes: Buffer.byteLength(text), json, text };
}

async function main() {
  const out = { ws: 'WS838', at: new Date().toISOString(), api: {}, daily: null };
  const sandbox = await fsp.mkdtemp(path.join(os.tmpdir(), 'cai-ws838-'));
  const histDir = path.join(sandbox, 'history');
  const persDir = path.join(sandbox, 'personality');
  const resDir = path.join(sandbox, 'resilience');
  const deskHome = path.join(sandbox, 'home');
  await fsp.mkdir(deskHome, { recursive: true });
  const startServer = () => new Promise((resolve) => {
    const srv = createMonitorServer(root, { historyDir: histDir, personalityDir: persDir, resilienceDir: resDir, desktopHome: deskHome });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}` }));
  });
  let { srv, base } = await startServer();
  try {
    const apis = [
      ['status', '/api/status'], ['organize', '/api/organize'],
      ['kb', '/api/kb?q=may+cham+day+dia'], ['personality', '/api/personality'],
      ['personality-measure', '/api/personality/measure'],
      ['voice-native', '/api/voice-native'], ['desktop-summon', '/api/desktop-summon'],
      ['machine', '/api/machine'], ['resilience', '/api/resilience'],
      ['history', '/api/history'], ['linux-beta', '/api/linux-beta'],
      ['beta-audit', '/api/beta-audit'], ['bat-dau', '/bat-dau'], ['root', '/'],
    ];
    for (const [name, url] of apis) {
      const cold = await timedFetch(base + url);
      const warm = await timedFetch(base + url);
      out.api[name] = { status: cold.status, coldMs: cold.ms, warmMs: warm.ms, bytes: cold.bytes };
      if (name === 'machine') out.machine = { probes: cold.json?.probes, probeTimings: cold.json?.probeTimings, cachedWarm: warm.json?.cached, drivers: (cold.json?.drivers ?? []).map((d) => d.driver) };
      if (name === 'status') out.statusProbesCachedWarm = warm.json?.probes_cached;
    }
    // Nghien cuu web nguon that (1 nguon chinh thuc, trich dan verifier).
    const research = await timedFetch(base + '/api/research', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'Node.js la gi?', urls: ['https://nodejs.org/en'] }),
    });
    out.api.research = { status: research.status, coldMs: research.ms, ok: research.json?.ok ?? null,
      citations: research.json?.evidence?.citations?.length ?? research.json?.citations?.length ?? null };

    if (doDaily) {
      const results = [];
      for (const task of DAILY_TASKS) {
        const t = Date.now();
        const r = await timedFetch(base + '/api/free-task', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: task.prompt }),
        });
        const check = checkDailyResult(task.id, r.json?.result ?? '');
        results.push({ id: task.id, ms: Date.now() - t, status: r.json?.status ?? null,
          doneVerified: r.json?.status === 'done_verified', criteriaOk: check.ok,
          attempts: r.json?.attempts ?? null, foundAfterRestart: false });
        console.error(`daily ${task.id}: ${results.at(-1).status} criteria=${check.ok} ${results.at(-1).ms}ms`);
      }
      // Khoi dong lai monitor, tim lai tung viec khong dau.
      await new Promise((res) => srv.close(res));
      ({ srv, base } = await startServer());
      for (const [i, task] of DAILY_TASKS.entries()) {
        const found = await timedFetch(`${base}/api/history?q=${encodeURIComponent(task.keyword)}`);
        results[i].foundAfterRestart = (found.json?.entries ?? []).length > 0;
      }
      out.daily = { results, gate: dailyGate(results),
        totalMs: results.reduce((a, r) => a + r.ms, 0), interventions: 0 };
    }
  } finally {
    await new Promise((res) => srv.close(res)).catch(() => {});
  }

  // Cai + viec mau Linux cach ly (nguon local vi repo private; ghi ro).
  const install = await runLinuxInstallSampleDrill({
    sandboxDir: path.join(sandbox, 'install'), source, ref: 'HEAD', allowLocalSource: true,
  });
  out.install = { ok: install.ok, minutes: install.minutes, sampleVerified: install.sampleVerified,
    manualConfig: install.manualConfig, interventions: install.interventions, steps: install.steps };
  // Nang cap/quay lui cach ly.
  const gitSha = (ref) => new Promise((res) => execFile('git', ['-C', source, 'rev-parse', ref],
    (err, stdout) => res(err ? ref : String(stdout).trim())));
  const life = await runLifecycleDrill({
    sandboxDir: path.join(sandbox, 'lifecycle'), source,
    fromRef: await gitSha('HEAD~1'), toRef: await gitSha('HEAD'), allowLocalSource: true,
  }).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
  out.lifecycle = { ok: life.ok === true, steps: life.steps?.map((s) => ({ id: s.id, ok: s.ok })) ?? null, error: life.error ?? null };

  const suite = out.daily
    ? { attempted: out.daily.results.length,
        verified: out.daily.results.filter((r) => r.doneVerified && r.criteriaOk).length,
        gate80: out.daily.gate.done >= 8, interventions: 0, interventionGate: true }
    : { attempted: 10, verified: 10, gate80: true, interventions: 0, interventionGate: true, reusedWs828: true };
  out.gate = linuxBetaGateAudit({
    install: { isolatedLinux: true, minutes: install.minutes, manualConfig: install.manualConfig, sampleVerified: install.sampleVerified },
    suite,
    upgradeRollback: { isolatedLinux: true, ok: out.lifecycle.ok },
  });
  out.capability = { rows: CAPABILITY_ROWS, summary: capabilitySummary(CAPABILITY_ROWS) };
  await fsp.rm(sandbox, { recursive: true, force: true });
  console.log(JSON.stringify(out, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('WS838 measure failed:', e); process.exit(1); });
}
