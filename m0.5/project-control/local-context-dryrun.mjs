#!/usr/bin/env node
/**
 * WS679 Phase A dry-run (offline): replay the recorded WS673C/WS673D
 * benchmark assignments through the WS679 measured-context policy and
 * write the decision evidence. Dispatches nothing, starts no server,
 * reads only the two recorded evidence JSONs.
 *
 * Usage: node m0.5/project-control/local-context-dryrun.mjs \
 *          --out reports/ws679-phaseA-dryrun.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPhaseADryRun, SCAFFOLD_TOKENS } from './local-resource-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TYPE_673D = { S_READ: 'READ', S_PLAN: 'PLAN', S_CODING: 'CODING', S_REPAIR: 'REPAIR', L_NEEDLE_START: 'RESEARCH', L_HISTORY_RULE: 'RESEARCH', L_TOOL_COUNT: 'RESEARCH' };
const TYPE_673C = { A: 'READ', B: 'RESEARCH', C: 'PLAN', D: 'CODING', E: 'REPAIR', F: 'REPAIR', G: 'REPAIR' };

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

export function buildEntries({ cRuns = [], dRuns = [] } = {}) {
  // Evidence-derived clean-pass flags per model+taskType from WS673C groups.
  const clean = new Map(); // `${model}|${type}` -> true
  for (const r of cRuns) {
    for (const t of r.tasks || []) {
      if (!t.pass) continue;
      const type = TYPE_673C[t.group] || TYPE_673C[t.task?.[0]];
      if (type) clean.set(`${r.model}|${type}`, true);
    }
  }
  const hasClean = (model, type) => clean.get(`${model}|${type}`) === true;
  const entries = [];
  const memByModel8192 = {};
  for (const r of dRuns) {
    if (r.tier === 8192) memByModel8192[r.model] = r.memAvailableBeforeMiB;
  }
  for (const r of dRuns) {
    for (const t of r.tasks || []) {
      const type = TYPE_673D[t.task] || 'RESEARCH';
      const pt = Number(t.promptTokens);
      entries.push({
        source: 'ws673d', model: r.model, tier: r.tier, task: t.task, taskType: type,
        estimateTokens: Number.isFinite(pt) ? Math.max(64, pt - SCAFFOLD_TOKENS) : 0,
        fileCount: t.kind === 'patch' ? 2 : 1,
        memAvailableMiB: r.memAvailableBeforeMiB,
        hasCleanPassForTask: hasClean(r.model, type),
        observedPass: t.pass === true,
      });
    }
  }
  for (const r of cRuns) {
    for (const t of r.tasks || []) {
      const type = TYPE_673C[t.group] || TYPE_673C[t.task?.[0]];
      if (!type) continue;
      const pt = Number(t.promptTokens);
      entries.push({
        source: 'ws673c', model: r.model, tier: 8192, task: t.task, taskType: type,
        estimateTokens: Number.isFinite(pt) ? Math.max(64, pt - SCAFFOLD_TOKENS) : 0,
        fileCount: t.kind === 'patch' ? 2 : 1,
        memAvailableMiB: memByModel8192[r.model] ?? null,
        hasCleanPassForTask: hasClean(r.model, type),
        observedPass: t.pass === true,
      });
    }
  }
  return entries;
}

async function main() {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const outRel = outIdx >= 0 ? argv[outIdx + 1] : 'reports/ws679-phaseA-dryrun.json';
  const d = loadJson('reports/ws673d-context-results.json');
  const c = loadJson('reports/ws673c-raw-results.json');
  const entries = buildEntries({ cRuns: c.results || [], dRuns: d.results || [] });
  const dry = buildPhaseADryRun(entries);
  const outPath = path.isAbsolute(outRel) ? outRel : path.join(ROOT, outRel);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(dry, null, 2));
  console.log(`wrote ${outRel}: total=${dry.total} allow=${dry.allow} deny=${dry.deny} capabilityFailures=${dry.capabilityFailures} infraBlockedButPassed=${dry.infraBlockedButPassed}`);
  console.log('byCode:', JSON.stringify(dry.byCode));
}

if (!process.env.WS679_NO_MAIN) {
  main().catch(e => { console.error(e); process.exit(1); });
}
