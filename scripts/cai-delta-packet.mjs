#!/usr/bin/env node
// WS847: packet delta gon cho worker/coordinator (tiet kiem token).
// Truoc: doc Master+KB14+evidence ~245KB/lan vao viec. Packet nay chi
// head/branch/dirty/census + dong Master/KB moi nhat rut gon, JSON <4KB.
// Chi doc, khong secret, khong doi semantics. Dung: npm run cai:packet
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return ''; } };
const tailLines = (p, n) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').trimEnd().split('\n').slice(-n); } catch { return []; } };
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '\u2026' : s);

export function deltaPacket() {
  const tracked = git('ls-files').split('\n').filter(Boolean);
  const dirty = git('status', '--porcelain').split('\n').filter(Boolean);
  const master = tailLines('m0.5/docs/ARCHITECTURE-MASTER.md', 40)
    .filter((l) => l.startsWith('|') && !/Hàng đợi|Vẫn Owner/.test(l)).at(-1) ?? '';
  const kb = tailLines('reports/CAI-KNOWLEDGE-BASE/14-CURRENT-READINESS.md', 30);
  const kbHead = kb.filter((l) => l.startsWith('## ')).at(-1) ?? '';
  const kbLine = kb.filter((l) => l.startsWith('- ')).at(-1) ?? '';
  let monitor = null;
  try { monitor = JSON.parse(fs.readFileSync(path.join(ROOT, '.cai-agy/monitor-status.json'), 'utf8')); } catch { /* chua co */ }
  return {
    head: git('rev-parse', '--short', 'HEAD'), branch: git('branch', '--show-current'),
    dirty: dirty.length, census: tracked.length,
    reports: tracked.filter((p) => p.startsWith('reports/')).length,
    master_latest: clip(master, 600), kb_latest: clip(kbHead + ' ' + kbLine, 600),
    monitor: monitor ? { state: monitor.state, task: clip(monitor.task ?? '', 160), percent: monitor.percent } : null,
  };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(deltaPacket()));
