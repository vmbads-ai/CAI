// WS869: dong P0 con lai truoc beta kin 2 nguoi (Edison WS865-867).
// File that trong sandbox: ho so tester tach nhau, key nguyen tu +
// xoa/thu hoi/doi, canary khong lot, tai lieu goi beta du muc.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fss from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  requestKeyEntries, submitKeys, deleteKeyEntry, revokeKeyEntry,
  rotateKeyEntry, isKeyRevoked, keyStoragePolicy,
} from '../product-key-entry.mjs';
import {
  createTesterProfile, testerProfileAccess, revokeTesterProfile,
  deleteTesterProfile, diagnosticsBundle, redactDiagnostics,
} from '../product-trust.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CANARY = ['CANARY','WS869','gia','lap'].join('-');

test('ws869 ho so tester: A khong doc B, xoa A khong dung B, thu hoi chan ngay + xoa key', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'cai-ws869-'));
  const a = await createTesterProfile({ baseDir: base, profileId: 'tester-a' });
  const b = await createTesterProfile({ baseDir: base, profileId: 'tester-b' });
  assert.ok(a.ok && b.ok);
  assert.equal((await fs.stat(a.paths.root)).mode & 0o777, 0o700);
  await fs.writeFile(path.join(a.paths.dataDir, 'viec.txt'), 'du lieu A');
  await fs.writeFile(path.join(b.paths.dataDir, 'viec.txt'), 'du lieu B');
  assert.ok(rotateKeyEntry({ dir: b.paths.keysDir, provider: 'exa', key: CANARY }).ok);
  await fs.writeFile(path.join(b.paths.historyDir, 'lich-su.json'), '{"viec":"B"}');
  // A (va ca id la) khong truy cap duoc B; B tu truy cap duoc.
  assert.equal((await testerProfileAccess({ baseDir: base, profileId: 'tester-b', asProfileId: 'tester-a' })).reason, 'PROFILE_OTHER');
  assert.ok((await testerProfileAccess({ baseDir: base, profileId: 'tester-b', asProfileId: 'tester-b' })).ok);
  assert.ok(!(await fs.readFile(b.paths.metaFile, 'utf8')).includes(CANARY));
  // Xoa A sai xac nhan -> khong xoa; dung xac nhan -> chi A mat, B nguyen.
  assert.equal((await deleteTesterProfile({ baseDir: base, profileId: 'tester-a', confirmProfileId: 'tester-b' })).ok, false);
  assert.ok((await deleteTesterProfile({ baseDir: base, profileId: 'tester-a', confirmProfileId: 'tester-a' })).ok);
  assert.equal(await fs.readFile(path.join(b.paths.dataDir, 'viec.txt'), 'utf8'), 'du lieu B');
  // Thu hoi B: chan ngay + key bi xoa, du lieu con de xuat/xoa.
  const rev = await revokeTesterProfile({ baseDir: base, profileId: 'tester-b' });
  assert.ok(rev.ok && rev.keysRemoved === 1);
  assert.equal((await testerProfileAccess({ baseDir: base, profileId: 'tester-b', asProfileId: 'tester-b' })).reason, 'PROFILE_REVOKED');
  assert.equal(fss.existsSync(path.join(b.paths.keysDir, 'exa.env')), false);
  assert.equal(await fs.readFile(path.join(b.paths.dataDir, 'viec.txt'), 'utf8'), 'du lieu B');
  await fs.rm(base, { recursive: true, force: true });
});

test('ws869 key nguyen tu: trung/la/do dang rollback toan bo, khong lot canary', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cai-ws869-key-'));
  // Ban cu cua exa; tavily.env la thu muc -> ghi se loi giua chung.
  assert.ok(rotateKeyEntry({ dir, provider: 'exa', key: 'key-cu' }).ok);
  await fs.mkdir(path.join(dir, 'tavily.env'));
  let req = requestKeyEntries({ dir, providers: ['exa', 'tavily'] });
  let r = submitKeys({ dir, id: req.id, keys: { exa: CANARY, tavily: 'key-tavily-1' } });
  assert.equal(r.ok, false); assert.equal(r.reason, 'KEY_WRITE_FAILED');
  assert.ok((await fs.readFile(path.join(dir, 'exa.env'), 'utf8')).includes('key-cu'), 'rollback giu ban cu');
  assert.ok(!JSON.stringify(r).includes(CANARY));
  // Trung gia tri + provider la: tu choi toan bo truoc khi ghi.
  req = requestKeyEntries({ dir, providers: ['exa', 'tavily'] });
  r = submitKeys({ dir, id: req.id, keys: { exa: CANARY, tavily: CANARY } });
  assert.equal(r.reason, 'KEY_DUPLICATE_VALUE');
  r = submitKeys({ dir, id: req.id, keys: { exa: CANARY, la: 'x' } });
  assert.equal(r.reason, 'KEY_PROVIDER_UNKNOWN');
  assert.ok((await fs.readFile(path.join(dir, 'exa.env'), 'utf8')).includes('key-cu'));
  // Luu dung sau khi bo thu muc chan: 600, ket qua khong chua key.
  await fs.rm(path.join(dir, 'tavily.env'), { recursive: true });
  r = submitKeys({ dir, id: req.id, keys: { exa: CANARY, tavily: 'key-tavily-2' } });
  assert.ok(r.ok); assert.ok(!JSON.stringify(r).includes(CANARY));
  assert.equal((await fs.stat(path.join(dir, 'exa.env'))).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(diagnosticsBundle({ logText: `lo ${CANARY}`, secretValues: [CANARY] })).includes(CANARY));
  assert.ok(!redactDiagnostics(`lo ${CANARY}`, [CANARY]).includes(CANARY));
  await fs.rm(dir, { recursive: true, force: true });
});

test('ws869 key xoa/thu hoi/doi + chinh sach plain 0600 noi ro gioi han', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cai-ws869-rot-'));
  assert.ok(rotateKeyEntry({ dir, provider: 'exa', key: CANARY }).ok);
  assert.ok(fss.existsSync(path.join(dir, 'exa.env')));
  const rev = revokeKeyEntry({ dir, provider: 'exa' });
  assert.ok(rev.ok && isKeyRevoked({ dir, provider: 'exa' }));
  assert.equal(fss.existsSync(path.join(dir, 'exa.env')), false);
  assert.ok(!(await fs.readFile(path.join(dir, 'exa.revoked.json'), 'utf8')).includes(CANARY));
  assert.ok(rotateKeyEntry({ dir, provider: 'exa', key: 'key-moi-3' }).ok);
  assert.equal(isKeyRevoked({ dir, provider: 'exa' }), false);
  assert.equal(deleteKeyEntry({ dir, provider: 'exa' }).status, 'deleted');
  assert.equal(deleteKeyEntry({ dir, provider: 'exa' }).status, 'not-found');
  const pol = keyStoragePolicy();
  assert.equal(pol.encryptedAtRest, 'secret-service-only'); // WS1001
  assert.equal(pol.storage, 'secret-service-preferred');
  assert.equal(pol.fallback, 'plain-file-0600');
  assert.ok(pol.limits.length >= 2 && pol.betaConditions.length >= 3);
  await fs.rm(dir, { recursive: true, force: true });
});

test.skip('ws869 goi beta 2 nguoi + evidence du muc 1-7, form Bat dau la duong chinh [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const pack = await fs.readFile(path.join(ROOT, 'docs/user/BAT-DAU.md'), 'utf8');
  for (const needle of ['git rev-parse HEAD', '6/6', '10/10', 'Debian 13',
    '2 CPU', 'Clone qua mạng', 'ba miền Bắc/Trung/Nam', 'hồ sơ riêng',
    '0600', 'chưa mã hóa', 'trang Bắt đầu', 'thử nghiệm/chưa kiểm chứng',
    'đồng ý', 'telemetry', 'PolyForm Noncommercial', '15 phút',
    'Dừng beta ngay', '0 lỗi P0', 'chờ Ethan quyết mời']) {
    assert.ok(pack.includes(needle), `goi beta thieu: ${needle}`);
  }
  const ev = await fs.readFile(path.join(ROOT, 'docs/WS869-EVIDENCE.md'), 'utf8');
  for (const needle of ['2ae383f1f9ea2eb89e304e171210e9228cbcef75', '39/39',
    'skipped', 'plain 0600', 'chưa mở', '91–92%']) {
    assert.ok(ev.includes(needle), `evidence thieu: ${needle}`);
  }
  const readme = await fs.readFile(path.join(ROOT, 'tools/cai-key/README.md'), 'utf8');
  assert.ok(readme.includes('trang Bắt đầu') && readme.includes('thử nghiệm/chưa kiểm chứng'),
    'README key phai noi form Bat dau la duong chinh, dialog la thu nghiem');
});
