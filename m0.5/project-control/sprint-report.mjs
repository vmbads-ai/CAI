#!/usr/bin/env node
import fs from 'node:fs'; import path from 'node:path';
function readJson(p,d=null){ try{return JSON.parse(fs.readFileSync(p,'utf8'));}catch{return d;} }
export function generateSprintReport({root=process.cwd()}={}){
  const cand = readJson(path.resolve(root,'m0.5/CAI-VALIDATED-CANDIDATES.json'),{});
  const manifest = readJson(path.resolve(root,'m0.5/CAI-TEST-MANIFEST.json'),{});
  const blockers = fs.existsSync(path.resolve(root,'m0.5/CAI-BLOCKER-REGISTER.md')) ? 'present' : 'missing';
  const counts = cand.counts || {};
  return {
    ts: new Date().toISOString(),
    candidate_counts: counts,
    manifest_results: (manifest.results||[]).length,
    blocker_register: blockers,
    project_completed: 'NO',
    production_readiness: 'NO_GO',
  };
}
if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  console.log(JSON.stringify(generateSprintReport({root:process.argv[2]||process.cwd()}), null, 2));
}
