import test from 'node:test';
import assert from 'node:assert/strict';
import { updatePlan, backupPlan, uninstallPlan, diagnosticsBundle, redactDiagnostics, orphanScratchSweep, telemetryPolicy, sanitizeTelemetry, licenseAudit } from '../product-trust.mjs';

const WIN = { platform: 'win32', home: 'C:\\Users\\Ban', env: {} };

test('WS811 cap nhat: chi chuong trinh, du lieu giu nguyen, co quay lui', () => {
  const p = updatePlan({ ...WIN, currentRef: 'v1', targetRef: 'stable', repoClean: true });
  assert.equal(p.ok, true);
  assert.ok(p.rollback.args.includes('v1'));
  assert.ok(p.untouched.some((d) => d.includes('Viec cua toi')));
  assert.match(p.notice, /giữ nguyên/);
});
test('WS811 cap nhat: repo ban/repo la bi chan, khong ghi de', () => {
  assert.equal(updatePlan({ ...WIN, repoClean: false }).reason, 'REPO_DIRTY');
  assert.equal(updatePlan({ ...WIN, repoClean: true, repoUrl: 'https://example.com/x.git' }).reason, 'REPO_NOT_OFFICIAL');
  assert.equal(updatePlan({ ...WIN, repoClean: true, targetRef: '../x' }).ok, false);
});
test('WS811 sao luu/go cai: mac dinh giu du lieu, xoa du lieu can xac nhan rieng', () => {
  const b = backupPlan({ platform: 'darwin', home: '/Users/ban', stamp: '2026-12-24' });
  assert.equal(b.ok, true); assert.ok(b.exclude.some((d) => d.includes('chuong-trinh')));
  const u = uninstallPlan({ platform: 'linux', home: '/home/ban' });
  assert.equal(u.ok, true); assert.ok(u.keep.length >= 3); assert.equal(u.remove.length, 1);
  assert.equal(uninstallPlan({ platform: 'linux', home: '/home/ban', deleteUserData: true }).reason, 'DATA_DELETE_NEEDS_CONFIRM');
  assert.equal(uninstallPlan({ platform: 'linux', home: '/home/ban', deleteUserData: true, confirmed: true }).keep.length, 0);
});
test('WS811 chan doan: che key canary + dang chung, khong lo ra goi', () => {
  const canary = 'canary-secret-1234567890';
  const d = diagnosticsBundle({ platform: 'win32', version: '1', logText: `key=${canary} Authorization: Bearer abcdefgh12345678 SOME_API_KEY=xyz987654321`, secretValues: [canary] });
  assert.equal(d.ok, true);
  assert.ok(!d.body.includes(canary)); assert.ok(!d.body.includes('abcdefgh12345678')); assert.ok(!d.body.includes('xyz987654321'));
  assert.match(redactDiagnostics('token gho_abcdefgh12345678'), /đã che/);
});
test('WS811 quet tam mo coi: chi cua CAI + cu + chu chet, dry-run mac dinh', () => {
  const now = 10 * 24 * 3600 * 1000;
  const r = orphanScratchSweep([
    { name: 'cai-scratch-a', mtimeMs: 0, ownerAlive: false },
    { name: 'cai-scratch-b', mtimeMs: now, ownerAlive: false },
    { name: 'cai-scratch-c', mtimeMs: 0, ownerAlive: true },
    { name: 'thu-muc-cua-ban', mtimeMs: 0, ownerAlive: false },
  ], { now });
  assert.deepEqual(r.remove, ['cai-scratch-a']); assert.equal(r.dryRun, true); assert.equal(r.keep.length, 3);
});
test('WS811 telemetry: mac dinh tren may, chi truong cho phep', () => {
  assert.equal(telemetryPolicy().mode, 'local-only');
  const s = sanitizeTelemetry({ event: 'done', duration_ms: 5, prompt: 'rieng tu', api_key: 'x' });
  assert.deepEqual(Object.keys(s).sort(), ['duration_ms', 'event']);
});
test('WS811 giay phep: thieu LICENSE goc la blocker, plugin noi bo canh bao', () => {
  const a = licenseAudit({ rootLicense: null, dependencies: [{ name: 'playwright', license: 'Apache-2.0' }], plugin: { distribution: 'internal-noncommercial-only' } });
  assert.equal(a.ok, false);
  assert.ok(a.findings.some((f) => f.id === 'ROOT_LICENSE_MISSING'));
  assert.ok(a.findings.some((f) => f.id === 'PLUGIN_INTERNAL_ONLY'));
  assert.equal(licenseAudit({ rootLicense: 'MIT', dependencies: [] }).ok, true);
});
