import test from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_SUITE, verifySuiteOutput, runSampleSuite, plainErrorAudit, secretCanaryAudit, betaGateAudit } from '../product-beta-audit.mjs';

const good = (task) => ({ ok: true, text: [
  `1. Kiểm tra: xem tình trạng hiện tại, nhắc ${task.required.join(', ')} cho đủ ý.`,
  '2. Sao lưu: giữ bản sao trước khi thay đổi bất cứ điều gì trên máy.',
  '3. Làm từng bước: mỗi lần một bước nhỏ, dừng được bất cứ lúc nào.',
  '4. Kiểm chứng: kiểm tra lại kết quả, chưa đạt thì hoàn tác an toàn.',
].join('\n') });

test('WS824 bo 10 viec mau cong khai, verifier tat dinh tung viec', () => {
  assert.equal(SAMPLE_SUITE.length, 10);
  assert.ok(SAMPLE_SUITE.every((t) => t.dataClass === 'public'));
  for (const task of SAMPLE_SUITE) assert.equal(verifySuiteOutput(task, good(task).text).ok, true, task.id);
  assert.equal(verifySuiteOutput(SAMPLE_SUITE[0], 'ngắn').ok, false);
});

test('WS824 chay bo viec mau: ti le kiem chung, can thiep, het quota dung an toan', async () => {
  let n = 0;
  const runner = async ({ prompt }) => {
    n += 1;
    const task = SAMPLE_SUITE.find((t) => t.prompt === prompt);
    if (n === 10) return { ok: false, error: '429 rate limit' };
    return good(task);
  };
  const r = await runSampleSuite({ runner });
  assert.equal(r.verified, 9);
  assert.equal(r.attempted, 10);
  assert.equal(r.gate80, true);
  assert.equal(r.interventions, 0);
  assert.equal(r.interventionGate, true);
  assert.equal(r.keyUsed, false);
  assert.equal(r.paidFallback, false);
  const blocked = await runSampleSuite({ runner, model: 'paid/model' });
  assert.equal(blocked.status, 'blocked');
});

test('WS824 loi binh dan 9 loai (WS961 them thieu npm) + canary secret khong ro', () => {
  const plain = plainErrorAudit();
  assert.equal(plain.ok, true, JSON.stringify(plain.cases.filter((c) => !c.ok)));
  assert.equal(plain.total, 9); // WS961: + no-npm
  const canary = secretCanaryAudit();
  assert.equal(canary.ok, true, canary.checks.join('; '));
});

test('WS824 audit 6 cong beta: thieu bang chung la unverified, khong tu tick', async () => {
  const audit = betaGateAudit();
  assert.equal(audit.total, 6);
  assert.equal(audit.readyForBeta, false);
  const byId = Object.fromEntries(audit.gates.map((g) => [g.id, g.status]));
  assert.equal(byId['secret-canary'], 'pass');
  assert.equal(byId['plain-errors'], 'pass');
  assert.equal(byId['install-sample-15m'], 'unverified');
  assert.equal(byId['sample-verified-80'], 'unverified');
  assert.equal(byId['upgrade-rollback'], 'unverified');
  const suite = await runSampleSuite({ runner: async ({ prompt }) => good(SAMPLE_SUITE.find((t) => t.prompt === prompt)) });
  const audit2 = betaGateAudit({ suite,
    install: { cleanMachine: true, minutes: 12, manualConfig: false },
    upgradeRollback: { cleanMachine: true, ok: true } });
  assert.equal(audit2.readyForBeta, true);
  const audit3 = betaGateAudit({ install: { cleanMachine: true, minutes: 20 } });
  assert.equal(audit3.gates[0].status, 'fail');
});
