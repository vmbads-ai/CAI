import test from 'node:test';
import assert from 'node:assert/strict';
import { machineDiagnosis, beforeAfter, recoveryPlan, faultDrill } from '../product-trust.mjs';

test('WS812 chan doan may: chi de xuat, loi ro rang bang loi binh dan', () => {
  const d = machineDiagnosis({ diskFreeGb: 1, startupApps: 30, ramUsedPct: 50, driverErrors: 2 });
  assert.equal(d.findings.filter((f) => !f.ok).length, 3);
  assert.match(d.notice, /chỉ chẩn đoán/);
  assert.ok(d.findings.find((f) => f.key === 'driverErrors').fix.includes('chính thức'));
});
test('WS812 do truoc/sau: so sanh so do, khong tot hon thi quay lui', () => {
  const r = beforeAfter({ bootSec: 60, ramUsedPct: 92 }, { bootSec: 35, ramUsedPct: 70 });
  assert.equal(r.rows.find((x) => x.key === 'bootSec').delta, -25);
  assert.match(r.notice, /quay lui/);
});
test('WS812 ke hoach phuc hoi tung he + khong tuyen bo qua bang chung', () => {
  for (const [platform, kw] of [['win32', 'Task Scheduler'], ['darwin', 'LaunchAgent'], ['linux', 'systemd']]) {
    const p = recoveryPlan({ platform, riskyAction: 'cai driver' });
    assert.ok(p.before.some((s) => s.includes(kw)));
    assert.ok(p.afterCrash.some((s) => s.includes('không phải mở CAI')));
  }
  assert.match(recoveryPlan({ platform: 'win32' }).notice, /diễn tập/);
});
test('WS812 dien tap loi mo phong: crash/treo/mang/quota/vong khoi dong', () => {
  for (const s of ['crash', 'hang', 'network-loss', 'quota-exhausted', 'boot-loop']) {
    const d = faultDrill(s);
    assert.equal(d.ok, true); assert.equal(d.simulated, true); assert.ok(d.steps.length >= 4);
    assert.match(d.claim, /chưa phải bằng chứng/);
  }
  assert.match(faultDrill('quota-exhausted').steps.join(' '), /Đã hết quota token/);
  assert.equal(faultDrill('unknown').ok, false);
});
