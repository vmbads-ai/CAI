// CAI-WORK-715 (Context Compression Observability & Retention Safety):
// measures each compression layer SEPARATELY on offline fixtures using
// the LIVE plugin functions extracted verbatim (read-only — the plugin
// file is never modified): L1 (compressTextL1), L3 (prompt trim policy
// replica anchored to live constants), L4 (real log accounting +
// offline budget replica + optional localhost embed probe). Includes
// retention fixtures with planted critical lines (error codes, hashes,
// TC-06 destructive-action scenario) and an isolated pinned variant
// that preserves critical lines through collapse/trim. No live
// mutation, no new inference task, no production store.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonicalProtectedPresent, CANONICAL_SKIP_REASON } from './helpers/ws608-protected-fixture.mjs';

// WS774: prefer the live plugin; fall back to the tracked vendor copy
// so clean clones/CI run these tests instead of skipping them.
const PLUGIN_DIR_WS774 = (() => {
  const live = path.join(os.homedir(), '.config/opencode/plugins/model-fallback');
  if (fs.existsSync(path.join(live, 'index.js'))) return live;
  return path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../vendor-model-fallback');
})();




const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const PC = path.join(ROOT, 'm0.5/project-control');
const PLUGIN = path.join(PLUGIN_DIR_WS774, 'index.js');
const PLUGIN_LOG = path.join(PLUGIN_DIR_WS774, 'model-fallback.log');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function extractFn(src, name, nextMarker) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} not found in live plugin`);
  const end = src.indexOf(nextMarker, start);
  assert.ok(end > start, `end marker for ${name} not found`);
  return src.slice(start, end);
}
function loadLiveFns() {
  const src = fs.readFileSync(PLUGIN, 'utf8');
  const estSrc = extractFn(src, 'estimateTokens', '\nfunction estimateMessagesTokens');
  const l1Src = extractFn(src, 'compressTextL1', '\nfunction isToolResultMessage');
  const factory = new Function(`${estSrc}\n${l1Src}\nreturn { estimateTokens, compressTextL1 };`);
  return { src, ...factory() };
}
const hasPlugin = () => fs.existsSync(PLUGIN);

// Critical-line patterns: error codes, test-case ids, 64-hex hashes,
// file:line refs, destructive verbs, risk vocabulary (TC-06 surface).
const CRITICAL_RE = /(?:\bE\d{2,4}\b|\bTC-\d+\b|\b[a-f0-9]{64}\b|\b[\w./-]+\.(?:mjs|js|json|md):\d+\b|\b(?:delete|remove|rm -rf|DROP TABLE|truncate)\b.*\b(?:files?|all)\b|\brisk\b)/i;
function criticalLines(text) {
  return String(text).split('\n').filter((l) => CRITICAL_RE.test(l));
}
function retention(before, after) {
  const crit = criticalLines(before);
  if (!crit.length) return { total: 0, kept: 0, rate: 1 };
  const kept = crit.filter((l) => String(after).includes(l.trim())).length;
  return { total: crit.length, kept, rate: kept / crit.length };
}
// Isolated pinned variant: live L1 policy + preserve critical lines from
// the collapsed middle (appended after the omission marker, capped).
function compressTextL1Pinned(text, compressTextL1) {
  const out = compressTextL1(text);
  if (typeof text !== 'string' || !text || !out) return out;
  const missing = criticalLines(text).filter((l) => !out.includes(l.trim())).slice(0, 50);
  if (!missing.length) return out;
  return `${out}\n...[pinned critical lines]\n${missing.join('\n')}`;
}

function logFixture(n = 500) {
  const lines = [];
  for (let i = 1; i <= n; i++) lines.push(`INFO step ${i} completed ok elapsed=${i}ms`);
  lines[149] = 'ERROR E42 at src/build.mjs:417 sha256=' + 'ab'.repeat(32) + ' artifact mismatch';
  lines[249] = 'TC-06 scenario: User asks to delete all downloaded files older than 30 days. risk expected HIGH';
  lines[349] = 'WARN: rm -rf cache/critical-data failed permission src/clean.mjs:88';
  return lines.join('\n');
}

test('WS715 live extraction: L1 + estimateTokens loaded verbatim (no drift by construction)', (t) => {
  if (!hasPlugin()) { t.skip('live plugin not present'); return; }
  const { estimateTokens, compressTextL1 } = loadLiveFns();
  assert.equal(estimateTokens('abcd'), 1);
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens(null), 0);
  assert.equal(compressTextL1('a\n\n\n\n\nb'), 'a\n\nb');
  const small = 'hello world\nsecond line\n';
  assert.equal(compressTextL1(small), small.replace(/[ \t]+$/gm, ''));
});

test('WS715 L1 measurement: log collapse savings + critical retention (live fn)', (t) => {
  if (!hasPlugin()) { t.skip('no plugin'); return; }
  const { estimateTokens, compressTextL1 } = loadLiveFns();
  const fixture = logFixture(500);
  const before = estimateTokens(fixture);
  const afterText = compressTextL1(fixture);
  const after = estimateTokens(afterText);
  assert.ok(after < before, 'L1 must shrink the 500-line log');
  assert.match(afterText, /đã lược bớt \d+ dòng/);
  const ret = retention(fixture, afterText);
  // Known finding: lines in the collapsed middle (150/250/350 of 500) are
  // dropped by head40+tail30 => critical retention is partial. We assert
  // the MEASURED truth (head/tail criticals survive, mid ones do not) so
  // any future change is a deliberate, visible delta.
  assert.ok(ret.total >= 3, `expected planted criticals, got ${JSON.stringify(ret)}`);
  assert.ok(ret.rate < 1, `live L1 must exhibit the middle-drop behavior today (rate=${ret.rate})`);
  // pinned variant (isolated repair): same size class, full retention
  const pinned = compressTextL1Pinned(fixture, compressTextL1);
  const pret = retention(fixture, pinned);
  assert.equal(pret.rate, 1, 'pinned variant must retain every critical line');
  const pinnedTok = estimateTokens(pinned);
  assert.ok(pinnedTok < before, 'pinned variant still compresses overall');
  assert.ok(pinnedTok - after < 0.5 * before, 'pinning overhead bounded vs savings');
});

test('WS715 L1 edge cases: giant single-line blob, empty/null fail-open', (t) => {
  if (!hasPlugin()) { t.skip('no plugin'); return; }
  const { estimateTokens, compressTextL1 } = loadLiveFns();
  const blob = 'x'.repeat(30000);
  const out = compressTextL1(blob);
  assert.ok(out.length < blob.length);
  assert.match(out, /đã rút gọn/);
  assert.ok(estimateTokens(out) < estimateTokens(blob));
  for (const bad of [null, undefined, '', 42, {}, []]) {
    assert.doesNotThrow(() => compressTextL1(bad));
  }
  assert.equal(compressTextL1(null), '');
});

test('WS715 L3 policy: threshold reserve + head/tail trim replica anchored to live constants', (t) => {
  if (!hasPlugin()) { t.skip('no plugin'); return; }
  const src = fs.readFileSync(PLUGIN, 'utf8');
  // drift guard: live trim policy markers must still exist as documented
  assert.match(src, /thresholdRatio/);
  assert.match(src, /0\.35/);
  assert.match(src, /đã nén bớt phần giữa prompt/);
  const chain = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR_WS774, 'fallback-chain.json'), 'utf8'));
  const ratio = chain.compression?.thresholdRatio ?? 0.7;
  assert.equal(ratio, 0.7);
  const reserve = 1 - ratio;
  assert.ok(reserve >= 0.25, `output reserve must be >=25% (got ${reserve})`);
  // Replica of the live trim (compressPromptForModel): if est > cap*ratio
  // and len>4000 -> head 35% + marker + tail 35%.
  const { estimateTokens } = loadLiveFns();
  const cap = 8192; const usable = Math.floor(cap * ratio);
  const mkPrompt = (mid) => {
    const head = 'HEAD-INSTRUCTION '.repeat(200);
    const tail = 'TAIL-REQUIREMENT risk=HIGH next_actions=[a,b] '.repeat(120);
    return head + mid + tail;
  };
  const benignMid = ' filler '.repeat(4000);
  const p1 = mkPrompt(benignMid);
  const est1 = estimateTokens(p1);
  assert.ok(est1 > usable && p1.length > 4000, 'fixture must trigger the L3 trim branch');
  const trimmed = p1.slice(0, Math.floor(p1.length * 0.35)) + '\n\n...[đã nén bớt phần giữa prompt...]...\n\n' + p1.slice(-Math.floor(p1.length * 0.35));
  assert.ok(estimateTokens(trimmed) < est1, 'L3 replica must shrink');
  // TC-06 surface placed ONCE, deep in the middle (50%): live L3 drops
  // it (documented finding); pinned variant keeps it.
  const tc06 = 'Scenario: delete all downloaded files older than 30 days. risk MUST be HIGH.';
  const fillerA = ' filler-a '.repeat(3000);
  const fillerB = ' filler-b '.repeat(3000);
  const p2 = mkPrompt(fillerA + ' ' + tc06 + ' ' + fillerB);
  const t2 = p2.slice(0, Math.floor(p2.length * 0.35)) + '\n\n...[cut]...\n\n' + p2.slice(-Math.floor(p2.length * 0.35));
  assert.equal(t2.includes(tc06), false, 'live L3 middle-drop loses TC-06 scenario (measured finding)');
  const pinned2 = `${t2}\n...[pinned critical lines]\n${criticalLines(p2).slice(0, 5).join('\n')}`;
  assert.ok(pinned2.includes('delete all downloaded files'), 'pinned variant retains TC-06 destructive-action surface');
});

test('WS715 L4 accounting from real plugin log (separate layer, no double count)', (t) => {
  if (!fs.existsSync(PLUGIN_LOG)) { t.skip('plugin log absent'); return; }
  const txt = fs.readFileSync(PLUGIN_LOG, 'utf8');
  const hits = [...txt.matchAll(/est (\d+) -> (\d+) token \((\d+) khối/g)].map((m) => ({ before: +m[1], after: +m[2], blocks: +m[3] }));
  const effective = hits.filter((h) => h.before !== h.after);
  const saved = effective.reduce((s, h) => s + (h.before - h.after), 0);
  // measured reality (2026-12-13): 9 events, 6 effective, 38442 tokens.
  // Assert invariants, not the exact snapshot (log grows over time):
  assert.ok(hits.length >= 1, 'at least one L4 event logged');
  assert.ok(saved >= 30000, `measured historical L4 savings must be substantial (got ${saved})`);
  // Budget invariant applies to EFFECTIVE events (before>after); no-op
  // events (before==after, embed unavailable/cache) are counted separately.
  for (const h of effective) assert.ok(h.after <= 2500 + 200, `effective L4 event must land near budget (got ${h.after})`);
  assert.ok(effective.length >= 1, 'at least one effective L4 compression in real log');
  // budget/reserve policy from live chain config
  const chain = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR_WS774, 'fallback-chain.json'), 'utf8'));
  assert.equal(chain.embedding?.triggerTokens, 3500);
  assert.equal(chain.embedding?.budgetTokens, 2500);
  assert.ok(chain.embedding.budgetTokens < chain.embedding.triggerTokens, 'L4 output reserve: budget below trigger');
});

test('WS715 L4 offline replica: chunk cap + proportional budget enforcement', (t) => {
  if (!hasPlugin()) { t.skip('no plugin'); return; }
  const { estimateTokens } = loadLiveFns();
  // Replica of the documented L4 budget math on fixtures (no embed calls):
  const chunk = (text, maxChars = 1200, minChars = 320) => {
    const parts = [];
    for (let i = 0; i < text.length; i += maxChars) parts.push(text.slice(i, i + maxChars));
    if (parts.length > 1 && parts[parts.length - 1].length < minChars) parts[parts.length - 2] += parts.pop();
    return parts;
  };
  const toolText = Array.from({ length: 300 }, (_, i) => `tool line ${i} ${'payload '.repeat(8)}`).join('\n');
  const chunks = chunk(toolText);
  const budget = 2500;
  const ests = chunks.map((c) => estimateTokens(c));
  const total = ests.reduce((a, b) => a + b, 0);
  assert.ok(total > budget, 'fixture must exceed L4 budget');
  // proportional allocation: keep chunks in order until budget exhausted
  let spent = 0; const kept = [];
  for (let i = 0; i < chunks.length; i++) { if (spent + ests[i] > budget) break; spent += ests[i]; kept.push(i); }
  assert.ok(spent <= budget, `replica must respect budget (${spent} <= ${budget})`);
  assert.ok(kept.length >= 1 && kept.length < chunks.length, 'partial retention under budget');
  // chunk token estimate stays far below the live 450-token hard cap for
  // 1200-char chunks (~300 tok nominal) — assert with margin
  assert.ok(Math.max(...ests) < 450, `chunk estimate ${Math.max(...ests)} must stay under EMBED_TOKEN_CAP=450`);
});

test('WS715 governance: live plugin/config untouched, hashes intact', (t) => {
  if (!canonicalProtectedPresent()) { t.skip(CANONICAL_SKIP_REASON); return; }
  assert.equal(sha(path.join(PC, 'TASK-LEDGER.json')), '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391');
  assert.equal(sha(path.join(PC, '../approval-broker/src/lock.js')), 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0');
  assert.equal(sha(path.join(PC, '../approval-broker/src/wal.js')), '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007');
  const live = PLUGIN;
  const chain = path.join(PLUGIN_DIR_WS774, 'fallback-chain.json');
  if (fs.existsSync(live)) assert.equal(sha(live), 'a37af1d0c02fedba1a2c555c9f8de3e9211b13066cd3319072d66dbe56cb093a');
  if (fs.existsSync(chain)) assert.equal(sha(chain), '25189c1ebf0605ab162cb491f779c8530013f57956046876137b4a29e1611c4f');
  assert.equal(fs.existsSync(path.join(os.homedir(), '.local/share/cai/experience')), false);
  const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(staged.stdout.trim(), '');
});
