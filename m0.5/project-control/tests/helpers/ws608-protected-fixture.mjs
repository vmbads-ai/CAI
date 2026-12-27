// WS608 (CI root-cause fix): protected/operational files (operational
// TASK-LEDGER.json, approval-broker lock.js/wal.js, Governance Register)
// are deliberately NEVER committed to Git, so they are absent in any clean
// clone / GitHub Actions checkout. Tests that hash them as unchanged-
// tripwires (or read the register) resolve through this helper: the real
// canonical file when present (local canonical checkout, unchanged
// semantics), otherwise a deterministic synthetic fixture in a temp dir.
// Hash before/after assertions keep identical meaning in both worlds;
// nothing operational is copied into CI and no assertion is dropped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const CANONICAL = {
  ledger: path.join(ROOT, 'm0.5/project-control/TASK-LEDGER.json'),
  lock: path.join(ROOT, 'm0.5/approval-broker/src/lock.js'),
  wal: path.join(ROOT, 'm0.5/approval-broker/src/wal.js'),
  register: path.join(ROOT, 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'),
};
const FIXTURE_CONTENTS = {
  ledger: `${JSON.stringify({ schema: 'cai-task-board-v2', version: '2.0.0', updatedAt: '2026-01-01T00:00:00.000Z', tasks: [] }, null, 2)}\n`,
  lock: '// synthetic fixture placeholder; real lock.js is protected and never committed\n',
  wal: '// synthetic fixture placeholder; real wal.js is protected and never committed\n',
  register: '# Governance Register (synthetic fixture)\n\nBaseline placeholder used only in clean-clone CI where the real register is absent by design.\n',
};
let fixtureDir = null;
function fixtureFor(kind) {
  if (!fixtureDir) fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ws608-protected-fixture-'));
  const name = kind === 'ledger' ? 'TASK-LEDGER.json'
    : kind === 'register' ? 'CAI_WORK_032_OWNER_DECISION_REGISTER.md'
    : `${kind}.js`;
  const p = path.join(fixtureDir, name);
  if (!fs.existsSync(p)) fs.writeFileSync(p, FIXTURE_CONTENTS[kind]);
  return p;
}

// Canonical path when the file exists, else the synthetic fixture path.
export function resolveProtected(absPath, kind) {
  return fs.existsSync(absPath) ? absPath : fixtureFor(kind);
}
export function canonicalProtected(kind) {
  return CANONICAL[kind];
}
// SHA-256 tripwire: hash of canonical file when present, fixture otherwise.
export function hashTripwire(absPath, kind) {
  const target = resolveProtected(absPath, kind);
  return crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
}
// True only where the real protected broker runtime files exist (local
// canonical checkout). Broker-functional tests skip transparently otherwise.
export function brokerEnvAvailable() {
  return fs.existsSync(CANONICAL.lock)
    && fs.existsSync(CANONICAL.wal)
    && fs.existsSync(path.join(ROOT, 'm0.5/approval-broker/src/broker.js'))
    && fs.existsSync(path.join(ROOT, 'm0.5/project-control/dispatch-authorizer.mjs'));
}
export const BROKER_ENV_SKIP_REASON = 'WS608_SKIP_BROKER_ENV: protected approval-broker lock.js/wal.js are never committed; broker-functional tests run where they exist (local canonical checkout) and skip transparently in clean-clone CI';
// WS619: canonical protected set (ledger+lock+wal). Tests asserting pinned
// canonical hashes/gate fields skip transparently where absent (clean
// clone/CI); on the canonical checkout every assertion runs unchanged.
export function canonicalProtectedPresent() {
  return fs.existsSync(CANONICAL.ledger) && fs.existsSync(CANONICAL.lock) && fs.existsSync(CANONICAL.wal);
}
export const CANONICAL_SKIP_REASON = 'WS619_SKIP_CANONICAL_PROTECTED: canonical protected ledger/lock/wal absent (clean clone/CI); pinned-hash and gate assertions run on the canonical checkout';
// WS998: cay rieng tu co kho ghi chu chung WS971 (docs/shared-memory +
// tools/shared-memory); ban cong khai lich su sach khong co kho nay, khong
// co to tien/commit rieng tu cu, va file da loc duong dan rieng (plugin,
// bang chung model local) nen hash pin rieng tu khong khop. Test chi bo
// qua dung phan phu thuoc rieng tu do kem ly do nay; cay rieng tu van kiem
// day du, thieu/sai la loi that.
export function privateTreePresent() {
  return fs.existsSync(path.join(ROOT, 'docs/shared-memory'))
    && fs.existsSync(path.join(ROOT, 'tools/shared-memory'));
}
export const PRIVATE_TREE_SKIP_REASON = 'WS998_SKIP_PRIVATE_TREE: public clean-history tree has no private history/shared-memory and private paths are scrubbed; private ancestry/hash assertions run on the private tree';
