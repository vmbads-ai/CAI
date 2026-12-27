#!/usr/bin/env node
// CLI: npm run mvp:archive-rotate -- --dir <archives-dir> [--keep <n>] [--max-age-days <n>] [--apply]
import { rotateArchives, restoreArchives } from "./archive-rotation.mjs";
const a = process.argv.slice(2);
const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
const dir = get("--dir");
if (!dir) { console.error("Usage: mvp:archive-rotate -- --dir <archives-dir> [--keep <n>] [--max-age-days <n>] [--apply]"); process.exit(2); }
try {
  const r = a.includes("--restore") ? restoreArchives(dir, { apply: a.includes("--apply") }) : rotateArchives(dir, {
    keepPerGroup: get("--keep") ? Number(get("--keep")) : 3,
    maxAgeDays: get("--max-age-days") ? Number(get("--max-age-days")) : null,
    apply: a.includes("--apply"),
  });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 1);
} catch (e) { console.error(JSON.stringify({ ok: false, error: { code: e.code || "ROTATION_FAILED", message: e.message } })); process.exit(1); }
