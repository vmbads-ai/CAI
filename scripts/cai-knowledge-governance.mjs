// CAI-WORK-899 WS-K11 — Knowledge governance automation (no new subsystem).
// Reuses cai-work-snapshot.mjs primitives. Responsibilities:
//   Discovery      — git census (tracked/modified/untracked by category)
//   KnowledgeIndex — deterministic JSON index of KB files (hash/bytes)
//   Consistency    — KB03 HEAD/tracked claims, STATE_* status, SHORT validity, protected state
//   Reconciliation — index regeneration is idempotent (run twice => identical except timestamp)
//   Recovery       — missing/corrupt index regenerates from git scan
// Trigger: run at WORK closeout (see KB08 §3). Read-only wrt repo content; writes only the index file.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, sha256Of, KB_REL, SHORT_REL, SHORT_MAX_BYTES, SHORT_REQUIRED_SECTIONS, lessonsForDomainText } from './cai-work-snapshot.mjs';

export function categoryOf(p) {
  if (/^m0\.5\/r\d/.test(p)) return 'generated-experiment-trees';
  if (p.startsWith('reports/')) return 'reports';
  if (p.includes('/tests/') && p.endsWith('.test.mjs')) return 'tests';
  if (p.includes('/tests/')) return 'fixtures/helpers';
  const root = 'm0.5/project-control/';
  if (p.startsWith(root) && !p.slice(root.length).includes('/')) {
    if (path.basename(p).includes('sandbox')) return 'sandbox-adapters';
    if (p.endsWith('.mjs')) return 'production-modules';
  }
  if (p.includes('/local-models/') || p.endsWith('.json')) return 'fixtures/data';
  if (p.startsWith('m0.5/docs/')) return 'docs';
  if (p.startsWith('scripts/') || p.startsWith('tools/')) return 'scripts/tools';
  return 'unknown/other';
}

export function buildIndex(root) {
  const snap = buildSnapshot(root, {});
  const untracked = spawnSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout.split('\0').filter(Boolean);
  const byCategory = {};
  for (const p of untracked) { const c = categoryOf(p); byCategory[c] = (byCategory[c] || 0) + 1; }
  const kbDir = path.join(root, KB_REL);
  const kbFiles = fs.readdirSync(kbDir).filter((n) => n !== '.knowledge-index.json').sort().map((name) => {
    const buf = fs.readFileSync(path.join(kbDir, name));
    return { path: `${KB_REL}/${name}`, bytes: buf.length, sha256: sha256Of(buf) };
  });
  return {
    generated_at: new Date().toISOString(),
    head: snap.head, branch: snap.branch,
    tracked: snap.census.tracked, staged: snap.census.staged,
    modified: [...snap.census.modifiedFiles].sort(),
    untrackedTotal: untracked.length, untrackedByCategory: byCategory,
    protected: snap.protected.state, short: snap.short,
    kbFiles,
  };
}

export function checkConsistency(root, index, kbTexts = null) {
  const drift = [];
  const read = (rel) => kbTexts?.[rel] ?? fs.readFileSync(path.join(root, rel), 'utf8');
  // KB03 header claims vs measured
  const kb03 = read(`${KB_REL}/03-CURRENT-STATE.md`);
  const headClaim = kb03.match(/\*\*HEAD:\*\* `([0-9a-f]{40})`/)?.[1];
  if (headClaim && headClaim !== index.head) drift.push({ check: 'KB03_HEAD', claim: headClaim, actual: index.head });
  const trackedClaim = kb03.match(/\*\*Tracked:\*\* (\d+)/)?.[1];
  if (trackedClaim && Number(trackedClaim) !== index.tracked) drift.push({ check: 'KB03_TRACKED', claim: Number(trackedClaim), actual: index.tracked });
  // STATE_* OPEN assertions in current-status docs (exclude lines already marking CLOSED/resolved)
  for (const name of fs.readdirSync(path.join(root, KB_REL)).filter((n) => n.endsWith('.md')).sort()) {
    const text = read(`${KB_REL}/${name}`);
    text.split('\n').forEach((line, i) => {
      if (/STATE_(LOCK|DURABILITY)/.test(line) && /OPEN/.test(line) && !/CLOSED|closed|resolved|RETIRED/.test(line)) {
        drift.push({ check: 'STATE_STATUS', file: `${KB_REL}/${name}`, line: i + 1, text: line.trim().slice(0, 160) });
      }
    });
  }
  // WORK900: KB08 snapshot HEAD claim + KB01 protected-hash prefixes + AGENTS.md STATE scan (architecture/roadmap consistency)
  const kb08 = read(`${KB_REL}/08-CONTEXT-HANDOFF.md`);
  const kb08Head = kb08.match(/HEAD `([0-9a-f]{40})`/)?.[1];
  if (kb08Head && kb08Head !== index.head) drift.push({ check: 'KB08_HEAD', claim: kb08Head, actual: index.head });
  const kb01 = read(`${KB_REL}/01-ARCHITECTURE-MASTER.md`);
  for (const rel of ['m0.5/approval-broker/src/lock.js', 'm0.5/approval-broker/src/wal.js', 'm0.5/project-control/TASK-LEDGER.json']) {
    const actual = sha256Of(fs.readFileSync(path.join(root, rel)));
    if (!kb01.includes(actual.slice(0, 8))) drift.push({ check: 'KB01_PROTECTED_PREFIX', file: rel, prefix: actual.slice(0, 8) });
  }
  const agents = read('AGENTS.md');
  agents.split('\n').forEach((line, i) => {
    if (/STATE_(LOCK|DURABILITY)/.test(line) && /OPEN/.test(line) && !/CLOSED|closed|resolved|RETIRED/.test(line)) {
      drift.push({ check: 'STATE_STATUS', file: 'AGENTS.md', line: i + 1, text: line.trim().slice(0, 160) });
    }
  });
  if (index.protected !== 'ENVIRONMENT_VALID') drift.push({ check: 'PROTECTED', actual: index.protected });
  const shortOk = index.short && index.short.bytes <= SHORT_MAX_BYTES && index.short.sections === SHORT_REQUIRED_SECTIONS && index.short.firstLineOk;
  if (!shortOk) drift.push({ check: 'SHORT', actual: index.short });
  return drift;
}

export function writeIndex(indexPath, index) {
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  fs.writeFileSync(indexPath, JSON.stringify(index, null, 1) + '\n');
}

export function loadOrRegenerate(root, indexPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    if (parsed && typeof parsed.head === 'string' && Array.isArray(parsed.kbFiles)) return { index: parsed, recovered: false };
    throw new Error('INDEX_SHAPE_INVALID');
  } catch {
    return { index: buildIndex(root), recovered: true };
  }
}


// WS795 feature inventory: usage/reference/size census for slimming decisions.
// Read-only. Recommendations are advisory (REVIEW/FREEZE/MERGE_CANDIDATE),
// never delete: removal needs usage data + regression tests + rollback.
export function buildFeatureInventory(root, { maxList = 20 } = {}) {
  const t0 = Date.now();
  const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .stdout.split('\0').filter(Boolean).sort();
  const byBase = new Map();
  for (const p of tracked) {
    const b = path.basename(p);
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(p);
  }
  const refs = new Map(tracked.map((p) => [p, 0]));
  const textExt = new Set(['.mjs', '.js', '.md', '.json', '.sh', '.txt', '.html']);
  for (const p of tracked) {
    if (!textExt.has(path.extname(p))) continue;
    let buf;
    try { buf = fs.readFileSync(path.join(root, p)); } catch { continue; }
    if (buf.length > 1024 * 1024) continue;
    const words = new Set(buf.toString('utf8').match(/[A-Za-z0-9_][A-Za-z0-9_.-]*/g) || []);
    for (const w of words) {
      const hits = byBase.get(w);
      if (!hits) continue;
      for (const h of hits) if (h !== p) refs.set(h, refs.get(h) + 1);
    }
  }
  const categories = {};
  const unreferenced = [];
  const hashGroups = new Map();
  let totalBytes = 0;
  for (const p of tracked) {
    let bytes = 0;
    try { bytes = fs.statSync(path.join(root, p)).size; } catch { /* tracked but missing */ }
    totalBytes += bytes;
    const c = categoryOf(p);
    const agg = categories[c] ||= { files: 0, bytes: 0, referenced: 0 };
    agg.files += 1; agg.bytes += bytes;
    if (refs.get(p) > 0) agg.referenced += 1;
    if (refs.get(p) === 0 && ['production-modules', 'fixtures/helpers', 'scripts/tools', 'sandbox-adapters'].includes(c)) {
      unreferenced.push({ path: p, category: c, bytes, recommendation: 'REVIEW_FREEZE_OR_MERGE' });
    }
    if (['production-modules', 'fixtures/helpers', 'scripts/tools'].includes(c) && bytes > 0 && bytes <= 1024 * 1024) {
      try {
        const h = sha256Of(fs.readFileSync(path.join(root, p)));
        if (!hashGroups.has(h)) hashGroups.set(h, []);
        hashGroups.get(h).push(p);
      } catch { /* ignore */ }
    }
  }
  const duplicates = [...hashGroups.values()].filter((g) => g.length > 1)
    .map((g) => ({ paths: g.sort(), recommendation: 'MERGE_CANDIDATE' }));
  unreferenced.sort((a, b) => b.bytes - a.bytes);
  return {
    generated_at: new Date().toISOString(),
    tracked: tracked.length, total_bytes: totalBytes,
    duration_ms: Date.now() - t0,
    categories,
    unreferenced_count: unreferenced.length,
    unreferenced: unreferenced.slice(0, maxList),
    duplicate_groups: duplicates.length,
    duplicates: duplicates.slice(0, maxList),
    policy: 'advisory_only_no_delete; reports=FREEZE_HISTORICAL_KEEP; removal needs usage data + regression tests + rollback',
  };
}

// WORK902 planning-start retrieval: lessons for a domain/goal + KB matches + drift gate.
export function planContext(root, domainOrText) {
  const kb15 = fs.readFileSync(path.join(root, `${KB_REL}/15-EXECUTION-LESSONS.md`), 'utf8');
  const lessons = lessonsForDomainText(kb15, domainOrText);
  const index = buildIndex(root);
  const drift = checkConsistency(root, index);
  const needle = String(domainOrText).toLowerCase();
  const kbMatches = index.kbFiles.filter((f) => f.path.toLowerCase().includes(needle)).map((f) => f.path);
  return { domain: domainOrText, lessons, kbMatches, drift, head: index.head, tracked: index.tracked };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const root = path.resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : '.');
  const indexPath = path.resolve(root, args.includes('--index') ? args[args.indexOf('--index') + 1] : `${KB_REL}/.knowledge-index.json`);
  const checkOnly = args.includes('--check');
  if (args.includes('--inventory')) {
    const inv = buildFeatureInventory(root);
    if (args.includes('--json')) console.log(JSON.stringify(inv, null, 1));
    else {
      console.log(`INVENTORY tracked=${inv.tracked} bytes=${inv.total_bytes} duration_ms=${inv.duration_ms} unreferenced=${inv.unreferenced_count} duplicate_groups=${inv.duplicate_groups}`);
      for (const [c, a] of Object.entries(inv.categories).sort()) console.log(`CATEGORY ${c} files=${a.files} bytes=${a.bytes} referenced=${a.referenced}`);
      for (const u of inv.unreferenced) console.log(`REVIEW ${u.path} bytes=${u.bytes} ${u.recommendation}`);
      for (const d of inv.duplicates) console.log(`DUPLICATE ${d.paths.join(' | ')} ${d.recommendation}`);
    }
    process.exit(0);
  }
  if (args.includes('--planning')) {
    const domain = args[args.indexOf('--planning') + 1] || 'census';
    const ctx = planContext(root, domain);
    console.log(JSON.stringify(ctx, null, 1));
    process.exit(ctx.drift.length ? 2 : 0);
  }
  const { index, recovered } = loadOrRegenerate(root, indexPath);
  const fresh = buildIndex(root);
  const drift = checkConsistency(root, fresh);
  // WORK900 self-healing signal: loaded index stale vs fresh census (regenerated below when not --check)
  if (!recovered && (index.head !== fresh.head || index.tracked !== fresh.tracked)) {
    drift.push({ check: 'STALE_INDEX', loadedHead: index.head?.slice(0, 7), freshHead: fresh.head.slice(0, 7), loadedTracked: index.tracked, freshTracked: fresh.tracked });
  }
  if (!checkOnly) writeIndex(indexPath, fresh);
  console.log(`GOVERNANCE recovered=${recovered} head=${fresh.head.slice(0, 7)} tracked=${fresh.tracked} modified=${fresh.modified.length} untracked=${fresh.untrackedTotal}`);
  console.log(`GOVERNANCE drift=${drift.length}`);
  for (const d of drift) console.log(`DRIFT ${JSON.stringify(d)}`);
  process.exit(drift.length ? 2 : 0);
}
