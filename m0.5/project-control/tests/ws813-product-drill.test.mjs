import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDrill, drillAction, betaReadiness, DRILL_STEPS } from '../product-drill.mjs';
import { renderStartHtml, createMonitorServer } from '../../../tools/cai-monitor/cai-monitor.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('WS813 dien tap tron vong: nhan viec, tien do, ket qua, bang chung, hoan tac', () => {
  let s = drillAction(createDrill(), { type: 'start', task: 'Giúp tôi lập kế hoạch việc này' });
  assert.equal(s.status, 'running'); assert.equal(s.step, 1);
  for (let i = 0; i < DRILL_STEPS.length; i++) s = drillAction(s, { type: 'advance' });
  assert.equal(s.status, 'done');
  assert.match(s.result, /Kế hoạch mẫu/);
  assert.match(s.evidence.sha256, /^[0-9a-f]{64}$/);
  assert.ok(s.evidence.checks.length >= 3);
  s = drillAction(s, { type: 'undo' });
  assert.equal(s.status, 'undone'); assert.equal(s.result, null);
});

test('WS813 dung, het quota gia lap, lam tiep khong trung, toi bi ket che secret', () => {
  let s = drillAction(createDrill(), { type: 'start' });
  s = drillAction(s, { type: 'advance' });
  const q = drillAction(s, { type: 'quota-sim' });
  assert.equal(q.status, 'quota-paused'); assert.equal(q.paidFallback, false);
  assert.match(q.notice, /Đã hết quota token\. CAI tạm dừng và chờ lượt hồi phục\./);
  assert.match(drillAction(q, { type: 'advance' }).notice, /hết quota/);
  const r = drillAction(q, { type: 'resume' });
  assert.equal(r.status, 'running'); assert.equal(r.step, q.step);
  assert.equal(drillAction(r, { type: 'stop' }).status, 'stopped');
  const stuck = drillAction(r, { type: 'stuck', error: 'api_key=sk-abcdefgh12345678 loi' });
  assert.equal(stuck.report.secretsIncluded, false);
  assert.ok(!JSON.stringify(stuck.report).includes('sk-abcdefgh'));
});

test('WS813 cong beta noi bo: phan tu lam tach blocker Ethan/may that', () => {
  const b = betaReadiness({ drill: true, screenshot: true, docs: true, feedback: true });
  assert.equal(b.selfDone, 4); assert.equal(b.selfTotal, 4);
  assert.equal(b.readyForBeta, false);
  assert.ok(b.blockers.some((x) => /LICENSE/.test(x)));
  assert.ok(b.blockers.some((x) => /Windows\/macOS sạch/.test(x)));
});

test('WS813 giao dien /bat-dau noi nut that + anh Linux trong docs', () => {
  const html = renderStartHtml('linux');
  for (const id of ['drillProgress', 'drillResult', 'drillUndo', 'drillQuota', 'drillResume', '/api/drill']) {
    assert.ok(html.includes(id), id);
  }
  const img = path.join(ROOT, 'docs/user/images/bat-dau-linux.png');
  assert.ok(fs.existsSync(img) && fs.statSync(img).size > 10000, 'anh chup that Linux');
  const guide = fs.readFileSync(path.join(ROOT, 'docs/user/HUONG-DAN-BAT-DAU.md'), 'utf8');
  const kb = fs.readFileSync(path.join(ROOT, 'docs/user/TRO-GIUP-KB.md'), 'utf8');
  assert.match(guide, /images\/bat-dau-linux\.png/);
  assert.match(kb, /images\/bat-dau-linux\.png/);
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/user/BETA-NOI-BO.md')));
});

test('WS813 API drill loopback tron vong qua HTTP that', async () => {
  const server = createMonitorServer(ROOT, { cacheMs: 1, resilienceDir: fs.mkdtempSync(path.join(os.tmpdir(),'cai-ws813-')) });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  await fetch(`http://127.0.0.1:${port}/api/resilience`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'grant'})});
  const post = async (body) => (await fetch(`http://127.0.0.1:${port}/api/drill`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })).json();
  try {
    let s = await post({ type: 'start', task: 'Việc mẫu' });
    assert.equal(s.status, 'running');
    for (let i = 0; i < 4; i++) s = await post({ type: 'advance' });
    assert.equal(s.status, 'done'); assert.ok(s.evidence.sha256);
    s = await post({ type: 'undo' });
    assert.equal(s.status, 'undone');
    const page = await (await fetch(`http://127.0.0.1:${port}/bat-dau`)).text();
    assert.match(page, /Việc mẫu, làm thử từ đầu đến cuối/);
  } finally { server.close(); }
});
