import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { browserExtensionPlan, START_URL } from '../product-launcher.mjs';
import { wakeWord, evaluateVoiceCorpus, VOICE_TEST_CORPUS } from '../product-onboarding.mjs';
import { runIsolatedRecoveryDrill, faultDrill } from '../product-trust.mjs';
import { createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const EXT = path.resolve('tools/cai-browser-extension');

test('WS823 tien ich trinh duyet: quyen bang khong, chi mo loopback /bat-dau', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, []);
  assert.deepEqual(manifest.host_permissions, []);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.background, undefined);
  const js = fs.readFileSync(path.join(EXT, 'popup.js'), 'utf8');
  assert.ok(js.includes(START_URL));
  for (const banned of ['cookies', 'fetch(', 'XMLHttpRequest', 'eval(', 'localStorage', 'chrome.storage', 'tabs.query', 'scripting']) {
    assert.ok(!js.includes(banned), banned);
  }
  const plan = browserExtensionPlan();
  assert.equal(plan.loopbackOnly, true);
  assert.equal(plan.readsPageContent, false); assert.equal(plan.readsCookies, false);
  assert.equal(plan.networkEgress, false); assert.equal(plan.storesData, false);
  assert.deepEqual(plan.manifest.permissions, []);
  const readme = fs.readFileSync(path.join(EXT, 'README.md'), 'utf8');
  assert.match(readme, /Load unpacked|Tải tiện ích/);
  assert.match(readme, /không đọc cookie/i);
  assert.ok(fs.existsSync('docs/user/images/cai-extension.svg'));
});

test('WS823 giong noi ba mien muc chu + chong kich hoat nham, mac dinh tat, 0 token khi cho', () => {
  const r = evaluateVoiceCorpus();
  assert.equal(r.level, 'text-corpus');
  assert.equal(r.audioMeasured, false); assert.equal(r.asrMeasured, false);
  assert.match(r.claim, /Chưa đo giọng người thật/);
  for (const region of ['bac', 'trung', 'nam']) {
    assert.equal(r.regions[region].total, VOICE_TEST_CORPUS[region].length);
    assert.equal(r.regions[region].passed, r.regions[region].total, region);
  }
  assert.equal(r.wake.positivesPassed, r.wake.positivesTotal);
  assert.equal(r.wake.falseActivations, 0);
  assert.equal(r.wake.lowConfidenceRejected, true);
  assert.equal(r.wake.defaultOff, true);
  assert.equal(r.wake.waitingTokenCost, 0);
  assert.equal(r.wake.preWakeAudioSent, false); assert.equal(r.wake.preWakeAudioStored, false);
  // Ten tu dat: cau goi doi theo, ten cu khong kich hoat.
  const mit = { enabled: true, name: 'Mít', sensitivity: 0.6 };
  assert.equal(wakeWord(mit, { transcript: 'Ê Mít tiến độ tới đâu rồi', confidence: 0.9 }).listening, true);
  assert.equal(wakeWord(mit, { transcript: 'Ê CAI tiến độ tới đâu rồi', confidence: 0.9 }).listening, false);
  // Tat/thu hoi ngay.
  assert.equal(wakeWord({ enabled: true }, { type: 'mute' }).enabled, false);
});

test('WS823 HY-11 dien tap khoi phuc cach ly: quay lui, idempotent, chong vong crash', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws823-'));
  const r = await runIsolatedRecoveryDrill({ sandboxDir: dir });
  assert.equal(r.ok, true);
  assert.equal(r.isolated, true); assert.equal(r.realSystemTouched, false);
  assert.equal(r.configRestored, true); assert.equal(r.idempotentResume, true);
  assert.equal(r.safeModeAfterBootLoop, true);
  assert.match(r.claim, /Chưa phải bằng chứng khôi phục máy thật/);
  assert.match(r.notice, /đang tự phục hồi/);
  const refused = await runIsolatedRecoveryDrill({ sandboxDir: '/etc/cai-drill' });
  assert.equal(refused.ok, false); assert.equal(refused.reason, 'SANDBOX_OUTSIDE_TMP');
  assert.equal(faultDrill('crash').simulated, true);
});

test('WS823 monitor: /api/extension, /api/voice-check, POST /api/recovery-drill loopback', async () => {
  const server = createMonitorServer(process.cwd(), { resilienceDir: fs.mkdtempSync(path.join(os.tmpdir(),'cai-ws823-')) });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  try {
    await fetch(`http://127.0.0.1:${server.address().port}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
    const port = server.address().port;
    const ext = await (await fetch(`http://127.0.0.1:${port}/api/extension`)).json();
    assert.equal(ext.target, START_URL); assert.deepEqual(ext.manifest.permissions, []);
    const voice = await (await fetch(`http://127.0.0.1:${port}/api/voice-check`)).json();
    assert.equal(voice.wake.falseActivations, 0); assert.equal(voice.audioMeasured, false);
    const drill = await (await fetch(`http://127.0.0.1:${port}/api/recovery-drill`, { method: 'POST' })).json();
    assert.equal(drill.ok, true); assert.equal(drill.realSystemTouched, false);
  } finally { server.close(); }
});
