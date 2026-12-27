// WS1004: OCR dung chung bang LiteParse + OCRia-nano-1.5 (tuy chon tai rieng).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ocrStatus, ocrFile, OCR_FORMATS } from '../product-ocr.mjs';
import { extractStoryFile } from '../product-story-reader.mjs';

const fakeParser = { parse: async () => ({ pages: [
  { text: 'Hóa đơn điện nước tháng 12\nTổng tiền: 450.000 đồng', markdown: '# Hóa đơn' }] }) };

test('ws1004 chua cai thi bao ro, khong gia vo', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cai-ocr-home-'));
  const st = ocrStatus(home);
  assert.equal(st.ready, false);
  assert.match(st.notice, /Chưa cài/);
  const r = await ocrFile('scan.pdf', Buffer.from('%PDF-fake'), { home });
  assert.equal(r.ok, false); assert.equal(r.reason, 'CHUA_CAI_OCR');
});

test('ws1004 ocr file scan/anh tra chu tieng Viet', async () => {
  for (const name of ['hoa-don.pdf', 'anh.png', 'anh.jpg']) {
    const r = await ocrFile(name, Buffer.from('fake-bytes'), { parserImpl: fakeParser });
    assert.equal(r.ok, true, name);
    assert.match(r.text, /Hóa đơn điện nước/);
    assert.equal(r.pages, 1);
  }
  assert.ok(OCR_FORMATS.includes('docx'));
});

test('ws1004 chan file rong/qua lon/dinh dang la', async () => {
  assert.equal((await ocrFile('a.pdf', Buffer.alloc(0), { parserImpl: fakeParser })).reason, 'FILE_RONG');
  assert.equal((await ocrFile('a.exe', Buffer.from('x'), { parserImpl: fakeParser })).reason, 'DINH_DANG_CHUA_HO_TRO');
});

test('ws1004 doc truyen: anh va pdf scan di qua OCR', async () => {
  const img = await extractStoryFile('trang.png', Buffer.from('fake'), { ocrImpl: fakeParser });
  assert.equal(img.ok, true); assert.match(img.text, /Hóa đơn/);
  const pdf = await extractStoryFile('scan.pdf', Buffer.from('%PDF-1.4 fake'), { ocrImpl: fakeParser });
  assert.equal(pdf.ok, true); assert.match(pdf.component, /OCRia/);
});
