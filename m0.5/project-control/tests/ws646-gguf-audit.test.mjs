// WS646 (CAI-WORK-646-MODEL-CONTEXT-AUDIT): read-only GGUF metadata
// parsing, context-requirement evidence, and the audited operational
// metadata artifact. Declared metadata is identity evidence only and
// never upgrades a capability; the 64000 representative threshold is
// asserted unchanged (this batch audits, it does not lower gates).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseGgufMetadataBuffer, summarizeGgufMetadata, readGgufMetadataFile } from '../gguf-metadata.mjs';
import { ROUTE_REPRESENTATIVES } from '../shared-model-core.mjs';
import { estimateContextRequired } from '../task-intelligence-router.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE = path.join(HERE, '../gguf-metadata.mjs');
const GGUF_AUDIT = path.join(HERE, '../local-models/gguf-metadata.json');
const IDENTITIES = path.join(HERE, '../local-models/local-model-identities.json');

function u32buf(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function u64buf(n) { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }
function ggufString(s) { const b = Buffer.from(s, 'utf8'); return Buffer.concat([u64buf(b.length), b]); }
function kvString(k, v) { return Buffer.concat([ggufString(k), u32buf(8), ggufString(v)]); }
function kvU32(k, v) { return Buffer.concat([ggufString(k), u32buf(4), u32buf(v)]); }
function kvArray(k, elems) {
  const parts = [ggufString(k), u32buf(9), u32buf(8), u64buf(elems.length)];
  for (const e of elems) parts.push(ggufString(e));
  return Buffer.concat(parts);
}
function syntheticGguf() {
  const kv = Buffer.concat([
    kvString('general.architecture', 'tinyarch'),
    kvString('general.name', 'Tiny Fixture 1B'),
    kvU32('general.file_type', 15),
    kvU32('tinyarch.context_length', 32768),
    kvString('tokenizer.ggml.model', 'gpt2'),
    kvArray('tokenizer.ggml.tokens', ['a', 'b', 'c']),
    kvString('tokenizer.chat_template', 'fixture-template'),
  ]);
  return Buffer.concat([
    Buffer.from('GGUF', 'ascii'), u32buf(3), u64buf(7), u64buf(7), kv,
    Buffer.alloc(64, 0), // tensor bytes region (never read by parser)
  ]);
}

test('WS646 parser reads synthetic GGUF v3 metadata (incl. arrays) without loading tensors', (t) => {
  const parsed = parseGgufMetadataBuffer(syntheticGguf());
  assert.equal(parsed.ok, true);
  const summary = summarizeGgufMetadata(parsed);
  assert.equal(summary.architecture, 'tinyarch');
  assert.equal(summary.general_name, 'Tiny Fixture 1B');
  assert.equal(summary.context_length, 32768);
  assert.equal(summary.context_length_key, 'tinyarch.context_length');
  assert.equal(summary.tokenizer_model, 'gpt2');
  assert.equal(summary.has_chat_template, true);
  assert.equal(summary.file_type, 15);
  // File-based read path on a fixture file.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws646-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const p = path.join(dir, 'tiny.gguf');
  fs.writeFileSync(p, syntheticGguf());
  const fromFile = readGgufMetadataFile(p);
  assert.equal(fromFile.ok, true);
  assert.equal(fromFile.architecture, 'tinyarch');
  // Non-GGUF input fails closed.
  assert.equal(parseGgufMetadataBuffer(Buffer.from('NOPE........')).ok, false);
});

test('WS646 operational GGUF audit artifact covers all 8 identities with declared context metadata', (t) => {
  if (!fs.existsSync(GGUF_AUDIT)) { t.skip('gguf-metadata.json not generated on this machine'); return; }
  const audit = JSON.parse(fs.readFileSync(GGUF_AUDIT, 'utf8'));
  const identities = JSON.parse(fs.readFileSync(IDENTITIES, 'utf8'));
  assert.equal(audit.schema, 'cai-gguf-metadata-audit-v1');
  assert.equal(audit.rows.length, 8);
  assert.deepEqual(audit.rows.map((r) => r.ref).sort(), identities.identities.map((i) => i.ref).sort());
  for (const row of audit.rows) {
    assert.equal(row.ok, true, row.ref);
    assert.ok(typeof row.architecture === 'string' && row.architecture.length > 0, row.ref);
    assert.ok(Number.isInteger(row.context_length) && row.context_length > 0, `${row.ref} declared context`);
    assert.ok(row.version_token && row.identity_classification === 'IMMUTABLE_IDENTITY_VERIFIED');
  }
  // Declared GGUF context is a ceiling distinct from served context:
  // llama3.2 declares 131072 while its configured serving limit is 6144.
  const llama = audit.rows.find((r) => r.ref === 'llama-local/llama3.2-1b-instruct-q4_0');
  const llamaIdentity = identities.identities.find((i) => i.ref === llama.ref);
  assert.equal(llama.context_length, 131072);
  assert.equal(llamaIdentity.context_limit, 6144);
});

test('WS646 context policy evidence: 64000 representatives unchanged; per-task estimate stays formula-bound', () => {
  // The audit does not lower the shared representative gate.
  assert.equal(ROUTE_REPRESENTATIVES.heavy.contextRequired, 64000);
  assert.equal(ROUTE_REPRESENTATIVES.light.contextRequired, 64000);
  // WS641 per-task estimate remains the small-task evidence path.
  assert.equal(estimateContextRequired({ textChars: 0, fileCount: 0 }), 4096);
  assert.equal(estimateContextRequired({ textChars: 4000, fileCount: 2 }), 4096 + 1000 + 4096);
});

test('WS646 parser module is read-only header-only (no spawn/network/runtime)', () => {
  const src = fs.readFileSync(MODULE, 'utf8');
  assert.doesNotMatch(src, /fetch\s*\(|https?:\/\/|child_process|spawnSync|execFile/);
  const usage = spawnSync(process.execPath, [MODULE], { encoding: 'utf8', timeout: 60000 });
  assert.equal(usage.status, 2);
  assert.match(usage.stdout, /Usage/);
});
