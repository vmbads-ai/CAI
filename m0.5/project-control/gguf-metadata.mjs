#!/usr/bin/env node
/**
 * WS646 GGUF metadata reader (read-only, header only).
 *
 * Parses the GGUF header metadata KV section of a local model file
 * without loading the model, starting a runtime, or touching tensor
 * data. Used to audit architecture / declared context length /
 * tokenizer / quantization metadata of the WS645 local artifacts.
 *
 * Declared metadata is identity evidence only: it never proves a
 * capability. Values are returned raw with their source keys.
 */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const TYPE_SIZES = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

class Reader {
  constructor(buf) { this.buf = buf; this.off = 0; }
  need(n) { if (this.off + n > this.buf.length) throw new Error('GGUF_HEADER_TRUNCATED'); }
  u8() { this.need(1); return this.buf.readUInt8(this.off++); }
  i8() { this.need(1); return this.buf.readInt8(this.off++); }
  u16() { this.need(2); const v = this.buf.readUInt16LE(this.off); this.off += 2; return v; }
  i16() { this.need(2); const v = this.buf.readInt16LE(this.off); this.off += 2; return v; }
  u32() { this.need(4); const v = this.buf.readUInt32LE(this.off); this.off += 4; return v; }
  i32() { this.need(4); const v = this.buf.readInt32LE(this.off); this.off += 4; return v; }
  u64() { this.need(8); const v = this.buf.readBigUInt64LE(this.off); this.off += 8; return Number(v); }
  i64() { this.need(8); const v = this.buf.readBigInt64LE(this.off); this.off += 8; return Number(v); }
  f32() { this.need(4); const v = this.buf.readFloatLE(this.off); this.off += 4; return v; }
  f64() { this.need(8); const v = this.buf.readDoubleLE(this.off); this.off += 8; return v; }
  bytes(n) { this.need(n); const b = this.buf.subarray(this.off, this.off + n); this.off += n; return b; }
  string(version) {
    const len = version >= 3 ? this.u64() : this.u32();
    return this.bytes(len).toString('utf8');
  }
  value(type, version) {
    switch (type) {
      case 0: return this.u8();
      case 1: return this.i8();
      case 2: return this.u16();
      case 3: return this.i16();
      case 4: return this.u32();
      case 5: return this.i32();
      case 6: return this.f32();
      case 7: return this.u8() !== 0;
      case 8: return this.string(version);
      case 9: {
        const elemType = this.u32();
        const count = version >= 3 ? this.u64() : this.u32();
        const out = [];
        for (let i = 0; i < count; i++) {
          if (i >= 10000) { // cap preview; still need to consume bytes to continue parsing
            const sz = TYPE_SIZES[elemType];
            if (elemType === 8) { const l = version >= 3 ? this.u64() : this.u32(); this.bytes(l); }
            else if (sz) this.bytes(sz);
            else throw new Error(`GGUF_UNKNOWN_TYPE_${elemType}`);
            continue;
          }
          out.push(this.value(elemType, version));
        }
        return out;
      }
      case 10: return this.u64();
      case 11: return this.i64();
      case 12: return this.f64();
      default: throw new Error(`GGUF_UNKNOWN_TYPE_${type}`);
    }
  }
}

export function parseGgufMetadataBuffer(buf) {
  const r = new Reader(buf);
  const magic = r.bytes(4).toString('ascii');
  if (magic !== 'GGUF') return { ok: false, reason: 'NOT_GGUF', magic };
  const version = r.u32();
  if (version < 2 || version > 3) return { ok: false, reason: 'GGUF_VERSION_UNSUPPORTED', version };
  const tensorCount = version >= 3 ? r.u64() : r.u32();
  const kvCount = version >= 3 ? r.u64() : r.u32();
  const metadata = {};
  for (let i = 0; i < kvCount; i++) {
    const key = r.string(version);
    const type = r.u32();
    const value = r.value(type, version);
    metadata[key] = value;
  }
  return { ok: true, gguf_version: version, tensor_count: tensorCount, kv_count: kvCount, metadata };
}

export function summarizeGgufMetadata(parsed) {
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const md = parsed.metadata || {};
  const arch = typeof md['general.architecture'] === 'string' ? md['general.architecture'] : null;
  const pick = (keys) => {
    for (const k of keys) if (md[k] !== undefined) return { key: k, value: md[k] };
    return { key: null, value: null };
  };
  const ctx = pick([...(arch ? [`${arch}.context_length`] : []), 'llama.context_length', 'qwen2.context_length']);
  const tokenizerModel = pick(['tokenizer.ggml.model']);
  const chatTemplate = pick(['tokenizer.chat_template']);
  return {
    ok: true,
    gguf_version: parsed.gguf_version,
    tensor_count: parsed.tensor_count,
    architecture: arch,
    general_name: md['general.name'] ?? null,
    size_label: md['general.size_label'] ?? null,
    file_type: md['general.file_type'] ?? null,
    quantization_version: md['general.quantization_version'] ?? null,
    context_length: ctx.value,
    context_length_key: ctx.key,
    tokenizer_model: tokenizerModel.value,
    has_chat_template: chatTemplate.value !== null && chatTemplate.value !== '',
    embedding_length: arch ? (md[`${arch}.embedding_length`] ?? null) : null,
    block_count: arch ? (md[`${arch}.block_count`] ?? null) : null,
    keys_present: Object.keys(md).length,
  };
}

// Read only the header region (metadata lives before tensor data).
// 16 MiB is far more than any observed GGUF header; larger files are
// reported as HEADER_TOO_LARGE instead of being read further.
export function readGgufMetadataFile(filePath, { maxHeaderBytes = 16 * 1024 * 1024 } = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const n = Math.min(stat.size, maxHeaderBytes);
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, 0);
    const parsed = parseGgufMetadataBuffer(buf);
    if (!parsed.ok && parsed.reason === 'GGUF_HEADER_TRUNCATED' && stat.size > maxHeaderBytes) {
      return { ok: false, reason: 'HEADER_TOO_LARGE', file_bytes: stat.size };
    }
    return { ...summarizeGgufMetadata(parsed), file_bytes: stat.size };
  } finally {
    fs.closeSync(fd);
  }
}

function usage() {
  console.log([
    'Usage: node m0.5/project-control/gguf-metadata.mjs <model.gguf> [more.gguf ...]',
    '  Read-only GGUF header metadata summary. Starts nothing, loads no tensors.',
    '  Exit 0 = all parsed, 1 = at least one failed, 2 = usage error.',
  ].join('\n'));
}
function main(argv) {
  if (argv.includes('--help') || argv.length === 0) { usage(); return argv.includes('--help') ? 0 : 2; }
  let allOk = true;
  for (const p of argv) {
    try {
      const r = readGgufMetadataFile(path.resolve(p));
      console.log(JSON.stringify({ file: path.basename(p), ...r }, null, 2));
      if (!r.ok) allOk = false;
    } catch (e) {
      allOk = false;
      console.log(JSON.stringify({ file: path.basename(p), ok: false, reason: String(e?.message || e).slice(0, 200) }));
    }
  }
  return allOk ? 0 : 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
