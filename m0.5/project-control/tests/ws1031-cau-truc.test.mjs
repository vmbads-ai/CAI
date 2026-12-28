import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const monitor = readFileSync(new URL("../../../tools/cai-monitor/cai-monitor.mjs", import.meta.url), "utf8");
test("WS1031 cau truc: Cai dat hai lop, Cong cu giu kiem tra may, khong lan", () => {
  assert.match(monitor, /caiShowSettingsLayer/);
  assert.match(monitor, /\["thuong","Thường dùng"\],\["nang-cao","Nâng cao"\]/);
  assert.match(monitor, /commonIds=\["bat-dau","giong-cai-dat","ca-nhan-hoa","goi-cai","mac-dinh-theo-mang"\]/);
  assert.doesNotMatch(monitor, /Học và công cụ/);
  assert.match(monitor, /"tu-hoc":"Học và báo lỗi"/);
  assert.doesNotMatch(monitor, /\["may","Máy tính của tôi",\["may-cua-toi","tai-nguyen"\]\]/);
  assert.match(monitor, /\["sap-xep","may-cua-toi","tai-nguyen","ocr-doc-chu"\]/);
  assert.match(monitor, /id==="may-cua-toi"\|\|id==="nang-cao-may"\)\{window\.caiShowScreen\("cong-cu"\)/);
  assert.match(monitor, /caiLoadMachine/);
});
