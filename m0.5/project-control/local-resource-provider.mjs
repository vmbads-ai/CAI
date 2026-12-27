#!/usr/bin/env node
/**
 * WS682 measured resource provider (pure read, no caching, no daemon).
 *
 * Reads MemAvailable from /proc/meminfo at call time and returns it in
 * MiB. Every call re-reads the file — a dispatch decision never reuses a
 * stale sample from an earlier dispatch. Any problem (missing file,
 * unparsable content, non-positive or absurd values, read errors)
 * returns a fail-closed result: the measured gate must then deny rather
 * than guess. Total RAM is never substituted for available RAM.
 *
 * Test seam: `readText` / `meminfoPath` can be injected by tests; the
 * production default is the real /proc/meminfo.
 */
import fs from 'node:fs';

export const MEMINFO_PATH_DEFAULT = '/proc/meminfo';
// Sanity ceiling: MemAvailable above this is treated as corrupt input.
export const MEM_AVAILABLE_MAX_MIB = 1024 * 1024;

/**
 * Parse MemAvailable (kB) out of meminfo text.
 * Returns { ok:true, memAvailableMiB } or { ok:false, code } fail-closed.
 */
export function parseMemAvailableMiB(text) {
  if (typeof text !== 'string' || text.length === 0) return { ok: false, code: 'MEMINFO_EMPTY' };
  const m = text.match(/^MemAvailable:\s+(-?\d+)\s+kB\s*$/m);
  if (!m) return { ok: false, code: 'MEMINFO_NO_MEMAVAILABLE' };
  const kb = Number(m[1]);
  if (!Number.isFinite(kb) || kb <= 0) return { ok: false, code: 'MEMINFO_INVALID_VALUE' };
  const mib = Math.floor(kb / 1024);
  if (mib <= 0 || mib > MEM_AVAILABLE_MAX_MIB) return { ok: false, code: 'MEMINFO_INVALID_VALUE' };
  return { ok: true, memAvailableMiB: mib };
}

/**
 * Read current available RAM. Options:
 *   meminfoPath — override source path (tests / containers)
 *   readText    — injected reader (sync fn returning text); used by tests
 *                 and by callers that already hold a snapshot source.
 * Returns { ok, code, memAvailableMiB, source } — never throws.
 */
export function readAvailableRamMiB({ meminfoPath = MEMINFO_PATH_DEFAULT, readText = null } = {}) {
  let text;
  try {
    text = readText ? readText() : fs.readFileSync(meminfoPath, 'utf8');
  } catch (e) {
    return { ok: false, code: 'MEMINFO_UNREADABLE', memAvailableMiB: null, source: meminfoPath, error: String(e?.message || e).slice(0, 160) };
  }
  const parsed = parseMemAvailableMiB(text);
  if (!parsed.ok) return { ...parsed, memAvailableMiB: null, source: meminfoPath };
  return { ok: true, code: 'MEMINFO_OK', memAvailableMiB: parsed.memAvailableMiB, source: meminfoPath };
}

/**
 * Convenience for gates: sample now, or fail closed to null (which the
 * memory budget treats as MEMORY_ESTIMATE_REQUIRED → DENY).
 */
export function sampleAvailableRamMiB(opts = {}) {
  const r = readAvailableRamMiB(opts);
  return r.ok ? r.memAvailableMiB : null;
}
