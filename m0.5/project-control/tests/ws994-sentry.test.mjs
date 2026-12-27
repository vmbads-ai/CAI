// WS994: Sentry opt-in, loc du lieu, DSN local, nut Bao loi + tu bat loi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseDsn, loadSentryConfig, saveSentryConfig, sentryStatus, defaultSentryDsn,
  buildSentryEvent, reportToSentry, reportBugReportToSentry, reportCapturedError,
} from '../product-sentry.mjs';

const DSN = 'https://abc123@o42.ingest.sentry.io/1234567';
const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cai-sentry-'));

test('ws994 DSN chi nhan may chu Sentry that', () => {
  assert.equal(parseDsn(DSN).endpoint, 'https://o42.ingest.sentry.io/api/1234567/envelope/');
  assert.throws(() => parseDsn('https://abc@evil.example.com/1'));
  assert.throws(() => parseDsn('http://abc@o42.ingest.sentry.io/1'));
  assert.throws(() => parseDsn('khong-phai-dsn'));
});

test('ws994 cau hinh local: mac dinh tat, luu DSN quyen 600, trang thai khong lo DSN', () => {
  const home = tmpHome();
  const betaDsn = defaultSentryDsn({}); // ban beta co the da gan DSN mac dinh
  assert.deepEqual(loadSentryConfig(home, {}), { enabled: false, dsn: betaDsn, dsnSource: betaDsn ? 'beta' : 'none' });
  assert.equal(sentryStatus(home, {}).ready, false);
  saveSentryConfig(home, { enabled: true, dsn: DSN });
  const file = path.join(home, '.local', 'share', 'cai', 'sentry.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const st = sentryStatus(home);
  assert.equal(st.ready, true);
  assert.ok(!JSON.stringify(st).includes('abc123'), 'trang thai khong duoc lo DSN');
  saveSentryConfig(home, { enabled: false }); // tat, giu DSN
  assert.equal(loadSentryConfig(home).dsn, DSN);
  assert.equal(sentryStatus(home).ready, false);
  assert.throws(() => saveSentryConfig(home, { enabled: true, dsn: 'https://x@evil.example.com/9' }));
  fs.rmSync(home, { recursive: true, force: true });
});

test('ws994 tat hoac chua DSN thi khong goi mang', async () => {
  let calls = 0;
  const fakeFetch = async () => { calls += 1; return { ok: true, status: 200 }; };
  assert.equal((await reportToSentry(new Error('x'), { enabled: false, dsn: DSN }, fakeFetch)).reason, 'opt-in-off');
  assert.equal((await reportToSentry(new Error('x'), { enabled: true, dsn: '' }, fakeFetch)).reason, 'no-dsn');
  assert.equal(calls, 0);
});

test('ws994 gui loi gia: dung endpoint, loc key/email/duong dan nha', async () => {
  let seen = null;
  const fakeFetch = async (url, init) => { seen = { url, init }; return { ok: true, status: 200 }; };
  const err = new Error('hong token=sk-secret123456 lien he a@b.com tai /home/mee/rieng.txt https://x.test/?key=abc');
  const r = await reportToSentry(err, { enabled: true, dsn: DSN, release: 'cai-test' }, fakeFetch);
  assert.equal(r.sent, true);
  assert.equal(seen.url, 'https://o42.ingest.sentry.io/api/1234567/envelope/');
  assert.ok(!seen.init.body.includes('sk-secret123456'));
  assert.ok(!seen.init.body.includes('a@b.com'));
  assert.ok(!seen.init.body.includes('/home/mee'));
  assert.ok(!seen.init.body.includes('key=abc'));
});

test('ws994 bao loi nut Bao loi + loi tu bat deu qua cong opt-in', async () => {
  let calls = 0; let body = '';
  const fakeFetch = async (url, init) => { calls += 1; body = init.body; return { ok: true, status: 200 }; };
  const report = { screen: 'giao-viec', mode: 'tro-chuyen', page: '/bat-dau#giao-viec',
    description: 'bam Gui bao loi, key=sk-abcdef123456', last_error: 'Chua gui duoc',
    events: [{ type: 'api-error', message: 'CAI tra loi 500', source: '/api/chat', status: 500 }] };
  assert.equal((await reportBugReportToSentry(report, { enabled: false, dsn: DSN }, fakeFetch)).sent, false);
  assert.equal((await reportBugReportToSentry(report, { enabled: true, dsn: DSN }, fakeFetch)).sent, true);
  assert.ok(!body.includes('sk-abcdef123456'));
  assert.equal((await reportCapturedError({ type: 'page-error', message: 'addChat is not defined', source: '/bat-dau?x=1' },
    { enabled: true, dsn: DSN }, fakeFetch)).sent, true);
  assert.ok(!body.includes('x=1'));
  assert.equal(calls, 2);
});

test('ws994 event chi co truong danh sach trang', () => {
  const ev = buildSentryEvent(new Error('loi thu'), { release: 'cai-beta', tags: { screen: 'giao-viec' } });
  assert.equal(ev.exception.values[0].value, 'loi thu');
  assert.equal(ev.tags.screen, 'giao-viec');
  assert.ok(!('user' in ev) && !('request' in ev) && !('breadcrumbs' in ev));
});

test('ws994 monitor gan Sentry: route, o cau hinh, tu bat loi, nut Bao loi', () => {
  const mon = fs.readFileSync(new URL('../../../tools/cai-monitor/cai-monitor.mjs', import.meta.url), 'utf8');
  assert.ok(mon.includes("'/api/sentry': ['GET', 'POST']"));
  assert.ok(mon.includes("'/api/error-capture': ['POST']"));
  assert.ok(mon.includes('id="sentryEnabled"') && mon.includes('id="sentryDsn"') && mon.includes('id="sentryTest"'));
  assert.ok(mon.includes('/api/error-capture'), 'loi trang tu chuyen khi opt-in');
  assert.ok(mon.includes('reportBugReportToSentry'), 'nut Bao loi gui Sentry khi opt-in');
  assert.ok(mon.includes('uncaughtException') && mon.includes('unhandledRejection'));
});
