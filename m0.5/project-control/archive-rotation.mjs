// WS751: retention archive rotation thật cho archives/*.tar.zst.
// Dry-run mặc định. Apply chỉ CHUYỂN bản thừa sang cold/ kèm manifest+audit
// (rollback = chuyển ngược), không xóa vĩnh viễn. Fail-closed: symlink,
// hash sidecar lệch/thiếu khi apply, policy không hợp lệ.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ROTATION_MANIFEST = "archive-rotation-manifest.json";
export const ROTATION_AUDIT = "archive-rotation-audit.jsonl";

// WS759: hash theo chunk, không nạp cả archive (hàng trăm MB) vào RAM.
const sha256File = (p) => {
  const h = crypto.createHash("sha256");
  const fd = fs.openSync(p, "r");
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n));
  } finally { fs.closeSync(fd); }
  return h.digest("hex");
};
const CLOCK_SKEW_MS = 60 * 1000;
function readSidecar(sidecar) {
  // WS759: sidecar symlink/không-regular không đáng tin.
  try {
    const st = fs.lstatSync(sidecar);
    if (!st.isFile() || st.isSymbolicLink() || st.size > 65536) return null;
    const m = fs.readFileSync(sidecar, "utf8").match(/[a-f0-9]{64}/i);
    return m ? m[0].toLowerCase() : null;
  } catch { return null; }
}
function writeJsonAtomic(file, obj) {
  const tmp = `${file}.tmp.${process.pid}`;
  const fd = fs.openSync(tmp, "w");
  try { fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + "\n"); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
const groupOf = (name) => name.replace(/-\d{8}T.*$/, "").replace(/\.tar\.zst$/, "");

export function scanArchives(dir) {
  const real = fs.realpathSync(dir);
  const entries = [];
  for (const name of fs.readdirSync(real).sort()) {
    if (!name.endsWith(".tar.zst")) continue;
    const abs = path.join(real, name);
    const st = fs.lstatSync(abs);
    const sidecar = abs.replace(/\.tar\.zst$/, ".sha256");
    const declared = readSidecar(sidecar);
    const sha = st.isFile() && !st.isSymbolicLink() ? sha256File(abs) : null;
    entries.push({
      name, group: groupOf(name), size: st.size, mtime_ms: st.mtimeMs,
      symlink: st.isSymbolicLink(), regular: st.isFile(),
      sha256: sha,
      declared_sha256: declared,
      hash_ok: declared ? declared === sha : null,
    });
  }
  return { dir: real, entries };
}

export function planRotation(dir, { keepPerGroup = 3, maxAgeDays = null, now = Date.now() } = {}) {
  if (!Number.isInteger(keepPerGroup) || keepPerGroup < 1 || keepPerGroup > 1000) throw Object.assign(new Error("keepPerGroup must be 1..1000"), { code: "POLICY_INVALID" });
  if (maxAgeDays != null && !(maxAgeDays > 0 && maxAgeDays <= 36500)) throw Object.assign(new Error("maxAgeDays must be >0"), { code: "POLICY_INVALID" });
  const { entries } = scanArchives(dir);
  const byGroup = new Map();
  for (const e of entries) { if (!byGroup.has(e.group)) byGroup.set(e.group, []); byGroup.get(e.group).push(e); }
  const keep = [], rotate = [], blocked = [];
  for (const list of byGroup.values()) {
    const sorted = [...list].sort((a, b) => b.mtime_ms - a.mtime_ms || b.name.localeCompare(a.name));
    sorted.forEach((e, i) => {
      if (e.symlink || !e.regular) { blocked.push({ ...e, reason: "NOT_REGULAR_FILE" }); return; }
      // WS759 clock skew: mtime tương lai xa làm retention giữ/rotate sai
      // thứ tự -> blocked để operator kiểm đồng hồ, không tự quyết.
      if (e.mtime_ms - now > CLOCK_SKEW_MS) { blocked.push({ ...e, reason: "FUTURE_MTIME" }); return; }
      const tooOld = maxAgeDays != null && now - e.mtime_ms > maxAgeDays * 86400000;
      if (i < keepPerGroup && !tooOld) keep.push(e);
      else if (i === 0) keep.push({ ...e, reason: "NEWEST_ALWAYS_KEPT" });
      else rotate.push({ ...e, reason: tooOld ? "MAX_AGE" : "EXCESS_KEEP_COUNT" });
    });
  }
  return { keep, rotate, blocked, policy: { keepPerGroup, maxAgeDays } };
}

export function rotateArchives(dir, opts = {}) {
  const apply = opts.apply === true;
  const plan = planRotation(dir, opts);
  const real = fs.realpathSync(dir);
  const result = { ok: true, apply, dir: real, policy: plan.policy,
    keep: plan.keep.map(e => e.name), rotate: plan.rotate.map(e => ({ name: e.name, reason: e.reason, sha256: e.sha256, size: e.size })),
    blocked: plan.blocked.map(e => ({ name: e.name, reason: e.reason })), moved: [] };
  if (!apply) return result;
  if (plan.blocked.length) return { ...result, ok: false, error: { code: "BLOCKED_ENTRIES", message: "symlink/non-regular archive present" } };
  const bad = plan.rotate.filter(e => e.hash_ok !== true);
  if (bad.length) return { ...result, ok: false, error: { code: "HASH_NOT_VERIFIED", message: bad.map(e => e.name).join(",") } };
  const cold = path.join(real, "cold");
  // WS759: cold/ là symlink -> move ra ngoài thư mục archives, chặn.
  if (fs.existsSync(cold) && (fs.lstatSync(cold).isSymbolicLink() || !fs.lstatSync(cold).isDirectory())) {
    return { ...result, ok: false, error: { code: "COLD_NOT_DIRECTORY", message: cold } };
  }
  fs.mkdirSync(cold, { recursive: true });
  const stamp = new Date().toISOString();
  // WS756 P0-11: kiểm tra TOÀN BỘ collision trước khi move bất kỳ file nào;
  // manifest PLANNED ghi trước move để crash giữa chừng vẫn truy vết được;
  // lỗi giữa chừng (vd disk full khi rename) rollback các file đã move.
  for (const e of plan.rotate) {
    for (const suffix of [".tar.zst", ".sha256"]) {
      const dst = path.join(cold, e.name.replace(/\.tar\.zst$/, suffix));
      if (fs.existsSync(dst)) return { ...result, ok: false, error: { code: "COLD_COLLISION", message: dst } };
    }
  }
  const renameImpl = typeof opts.renameImpl === "function" ? opts.renameImpl : fs.renameSync;
  const planned = plan.rotate.map(e => ({ name: e.name, from: e.name, to: `cold/${e.name}`, sha256: e.sha256, size: e.size, reason: e.reason, at: stamp, rollback: `mv cold/${e.name} .` }));
  writeJsonAtomic(path.join(real, ROTATION_MANIFEST), { schema: "cai-archive-rotation-v1", status: "PLANNED", at: stamp, policy: plan.policy, moved: planned, keep: result.keep });
  const doneMoves = [];
  try {
    for (const e of plan.rotate) {
      for (const suffix of [".tar.zst", ".sha256"]) {
        const src = path.join(real, e.name.replace(/\.tar\.zst$/, suffix));
        if (!fs.existsSync(src)) continue;
        const dst = path.join(cold, path.basename(src));
        renameImpl(src, dst);
        doneMoves.push([dst, src]);
      }
      const movedSha = sha256File(path.join(cold, e.name));
      if (movedSha !== e.sha256) throw Object.assign(new Error(e.name), { code: "MOVE_HASH_MISMATCH" });
      result.moved.push(planned.find(p => p.name === e.name));
    }
  } catch (err) {
    for (const [dst, src] of doneMoves.reverse()) { try { fs.renameSync(dst, src); } catch {} }
    writeJsonAtomic(path.join(real, ROTATION_MANIFEST), { schema: "cai-archive-rotation-v1", status: "ROLLED_BACK", at: stamp, policy: plan.policy, moved: [], keep: result.keep, error: err.code || err.message });
    return { ...result, ok: false, moved: [], error: { code: err.code || "ROTATION_MOVE_FAILED", message: String(err.message || err) } };
  }
  const manifest = { schema: "cai-archive-rotation-v1", status: "APPLIED", at: stamp, policy: plan.policy, moved: result.moved, keep: result.keep };
  writeJsonAtomic(path.join(real, ROTATION_MANIFEST), manifest);
  const prev = fs.existsSync(path.join(real, ROTATION_AUDIT)) ? fs.readFileSync(path.join(real, ROTATION_AUDIT), "utf8").trim().split("\n").filter(Boolean).pop() : null;
  const prevHash = prev ? (JSON.parse(prev).hash || null) : null;
  const rec = { at: stamp, moved: result.moved.map(m => ({ name: m.name, sha256: m.sha256, size: m.size, reason: m.reason })), keep: result.keep, policy: plan.policy, prev_hash: prevHash };
  rec.hash = crypto.createHash("sha256").update(JSON.stringify(rec)).digest("hex");
  fs.appendFileSync(path.join(real, ROTATION_AUDIT), JSON.stringify(rec) + "\n");
  return result;
}

/**
 * WS756 P0-11: restore archive từ cold/ về thư mục chính, verify sha256
 * theo manifest/sidecar trước và sau move. Dry-run mặc định; collision
 * hoặc hash lệch fail-closed, không ghi đè, không xóa.
 */
export function restoreArchives(dir, { apply = false, names = null } = {}) {
  const real = fs.realpathSync(dir);
  const cold = path.join(real, "cold");
  const result = { ok: true, apply, dir: real, restored: [], blocked: [] };
  if (!fs.existsSync(cold)) return result;
  if (fs.lstatSync(cold).isSymbolicLink() || !fs.lstatSync(cold).isDirectory()) {
    return { ...result, ok: false, error: { code: "COLD_NOT_DIRECTORY", message: cold } };
  }
  const wanted = names ? new Set(names) : null;
  const candidates = fs.readdirSync(cold).filter(n => n.endsWith(".tar.zst")).sort()
    .filter(n => !wanted || wanted.has(n));
  for (const name of candidates) {
    const src = path.join(cold, name);
    const st = fs.lstatSync(src);
    const sidecar = src.replace(/\.tar\.zst$/, ".sha256");
    const declared = readSidecar(sidecar);
    const sha = st.isFile() && !st.isSymbolicLink() ? sha256File(src) : null;
    if (!sha || declared !== sha) { result.blocked.push({ name, reason: "HASH_NOT_VERIFIED" }); continue; }
    if (fs.existsSync(path.join(real, name))) { result.blocked.push({ name, reason: "RESTORE_COLLISION" }); continue; }
    result.restored.push({ name, sha256: sha, size: st.size });
  }
  if (!apply) return result;
  if (result.blocked.length) return { ...result, ok: false, restored: [], error: { code: "BLOCKED_ENTRIES", message: result.blocked.map(b => `${b.name}:${b.reason}`).join(",") } };
  const doneMoves = [];
  try {
    for (const r of result.restored) {
      for (const suffix of [".tar.zst", ".sha256"]) {
        const src = path.join(cold, r.name.replace(/\.tar\.zst$/, suffix));
        if (!fs.existsSync(src)) continue;
        const dst = path.join(real, path.basename(src));
        fs.renameSync(src, dst); doneMoves.push([dst, src]);
      }
      if (sha256File(path.join(real, r.name)) !== r.sha256) throw Object.assign(new Error(r.name), { code: "RESTORE_HASH_MISMATCH" });
    }
  } catch (err) {
    for (const [dst, src] of doneMoves.reverse()) { try { fs.renameSync(dst, src); } catch {} }
    return { ...result, ok: false, restored: [], error: { code: err.code || "RESTORE_FAILED", message: String(err.message || err) } };
  }
  const stamp = new Date().toISOString();
  const prev = fs.existsSync(path.join(real, ROTATION_AUDIT)) ? fs.readFileSync(path.join(real, ROTATION_AUDIT), "utf8").trim().split("\n").filter(Boolean).pop() : null;
  const rec = { at: stamp, restored: result.restored.map(r => r.name), prev_hash: prev ? (JSON.parse(prev).hash || null) : null };
  rec.hash = crypto.createHash("sha256").update(JSON.stringify(rec)).digest("hex");
  fs.appendFileSync(path.join(real, ROTATION_AUDIT), JSON.stringify(rec) + "\n");
  return result;
}
