// WS879: do that sap xep file + nghien cuu web qua API monitor o
// master e2dd1ecfb (28 file, undo nguyen trang; 3 cau web that 7/7;
// thieu xac nhan thanh toan DENY truoc mang). Khoa evidence + hanh vi.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { organizePlan, executeOrganize, undoOrganize, researchWeb }
  from '../product-real-work.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const sha = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');

test.skip('ws879: evidence ghi 28 file, undo, DENY xac nhan, 3 nguon that 7/7 [WS959: report/evidence da loai khoi cay hien tai, con trong lich su Git]', async () => {
  const doc = await fs.promises.readFile(path.join(ROOT, 'docs/WS879-EVIDENCE.md'), 'utf8');
  for (const needle of ['e2dd1ecfb', '/api/organize', '/api/research',
    '28/28', 'trung-ten-2.txt', 'SECRET_FILE_BLOCKED', 'SYMLINK_BLOCKED',
    'NEED_CONFIRM', 'Hoàn tác', 'checksum khớp nguyên trạng',
    'TAVILY_PAYMENT_STATE_UNCONFIRMED', 'network_calls=0',
    'https://nodejs.org/en/about', 'https://www.python.org/about/',
    'https://developer.mozilla.org/en-US/docs/Web/JavaScript',
    '7/7', 'SECRET_BLOCKED', '91–92%', 'nút Stop giữa chừng']) {
    assert.ok(doc.includes(needle), `evidence thieu: ${needle}`);
  }
});

test('ws879: sap xep trung ten khong ghi de, chan .env/symlink, undo nguyen trang', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws879-'));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ws879-out-'));
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a');
  fs.writeFileSync(path.join(dir, 'b.jpg'), 'b');
  fs.writeFileSync(path.join(dir, '.env'), 'FAKE=CANARY-WS879-TEST-1\n');
  fs.writeFileSync(path.join(out, 'ngoai.txt'), 'ngoai');
  fs.symlinkSync(path.join(out, 'ngoai.txt'), path.join(dir, 'loi-tat.txt'));
  const month = new Date().toISOString().slice(0, 7);
  const dest = path.join(dir, 'CAI-sap-xep', 'Tai lieu', month);
  fs.mkdirSync(dest, { recursive: true });
  fs.writeFileSync(path.join(dest, 'a.txt'), 'ban cu');
  const before = sha(path.join(dir, 'a.txt'));
  const plan = organizePlan(dir);
  assert.equal(plan.ok, true);
  assert.equal(plan.moves.length, 2);
  assert.ok(plan.moves.some((m) => m.to.endsWith('a-2.txt') && m.renamed));
  assert.equal(plan.blocked.length, 2);
  assert.ok(fs.existsSync(path.join(dir, 'a.txt')), 'preview khong di chuyen');
  const r = executeOrganize(dir, { confirmed: true });
  assert.equal(r.ok, true, r.notice);
  assert.equal(fs.readFileSync(path.join(dest, 'a.txt'), 'utf8'), 'ban cu');
  assert.equal(sha(path.join(dest, 'a-2.txt')), before);
  const u = undoOrganize(dir, r.id);
  assert.equal(u.ok, true, u.notice);
  assert.equal(sha(path.join(dir, 'a.txt')), before);
  assert.ok(fs.existsSync(path.join(dir, '.env')));
  assert.equal(fs.readFileSync(path.join(out, 'ngoai.txt'), 'utf8'), 'ngoai');
});

test('ws879: nghien cuu chua secret bi chan truoc mang, khong paid fallback', async () => {
  const r = await researchWeb(
    { question: 'hoi CANARY-WS879-TEST-2 la gi?', urls: ['https://nodejs.org/en/about'] });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'SECRET_BLOCKED');
  assert.equal(r.paidFallback, false);
  assert.ok(!JSON.stringify(r).includes('CANARY-WS879-TEST-2'));
});
