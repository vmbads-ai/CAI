// WS995: DSN mac dinh ban beta cho tat ca user, opt-in, chong spam.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  defaultSentryDsn, loadSentryConfig, saveSentryConfig, sentryStatus,
  reportToSentry, resetSentryGuardForTest,
} from '../product-sentry.mjs';

const DSN = 'https://abc123@o42.ingest.sentry.io/1234567';
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-sentry995-'));

test('ws995 DSN beta co san: user chi tick dong y, khong dan ma', () => {
  const home = tmpHome();
  const env = { CAI_SENTRY_DSN: DSN };
  assert.equal(defaultSentryDsn(env), DSN);
  assert.deepEqual(loadSentryConfig(home, env), { enabled: false, dsn: DSN, dsnSource: 'beta' });
  const st = sentryStatus(home, env);
  assert.equal(st.hasDsn, true); assert.equal(st.dsnSource, 'beta'); assert.equal(st.ready, false);
  assert.ok(st.notice.includes('không cần dán mã'));
  assert.ok(!JSON.stringify(st).includes('abc123'), 'trang thai khong lo DSN');
  saveSentryConfig(home, { enabled: true }); // tick dong y, khong dan ma
  assert.equal(sentryStatus(home, env).ready, true);
  const local = JSON.parse(fs.readFileSync(path.join(home, '.local', 'share', 'cai', 'sentry.json'), 'utf8'));
  assert.equal(local.dsn, '', 'khong chep DSN mac dinh vao file local');
  fs.rmSync(home, { recursive: true, force: true });
});

test('ws995 DSN dan rieng ghi de mac dinh; DSN sai bi bo', () => {
  const home = tmpHome();
  saveSentryConfig(home, { enabled: true, dsn: 'https://xyz789@o99.ingest.sentry.io/7654321' });
  const cfg = loadSentryConfig(home, { CAI_SENTRY_DSN: DSN });
  assert.equal(cfg.dsnSource, 'local'); assert.ok(cfg.dsn.includes('xyz789'));
  assert.equal(defaultSentryDsn({ CAI_SENTRY_DSN: 'https://x@evil.example.com/9' }), '');
  fs.rmSync(home, { recursive: true, force: true });
});

test('ws995 chong spam: trung loi 60s va tran 30/gio', async () => {
  resetSentryGuardForTest();
  let calls = 0;
  const fakeFetch = async () => { calls += 1; return { ok: true, status: 200 }; };
  const cfg = { enabled: true, dsn: DSN };
  assert.equal((await reportToSentry(new Error('loi A'), cfg, fakeFetch)).sent, true);
  assert.equal((await reportToSentry(new Error('loi A'), cfg, fakeFetch)).reason, 'rate-limited');
  for (let i = 0; i < 29; i += 1) await reportToSentry(new Error('loi ' + i), cfg, fakeFetch);
  assert.equal((await reportToSentry(new Error('loi thua'), cfg, fakeFetch)).reason, 'rate-limited');
  assert.equal(calls, 30);
  resetSentryGuardForTest();
});

test('ws995 o cau hinh beta + script dan mot lan + tai lieu', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../sentry-default.json', import.meta.url), 'utf8'));
  assert.ok('dsn' in cfg);
  const script = fs.readFileSync(new URL('../../../scripts/cai-sentry-set-beta-dsn.mjs', import.meta.url), 'utf8');
  assert.ok(script.includes('sentry-default.json') && script.includes('parseDsn'));
  const doc = fs.readFileSync(new URL('../../../docs/SENTRY-BETA.md', import.meta.url), 'utf8');
  assert.ok(doc.includes('một mã cho tất cả') || doc.includes('tất cả user'));
  const mon = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  assert.ok(mon.includes('Bản beta đã có mã sẵn'));
});
