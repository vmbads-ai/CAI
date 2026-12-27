# WS959 — Dọn repo chỉ giữ thứ cần thiết, chuẩn bị mở công khai (2026-12-27)

Ethan chốt: dọn repo chỉ giữ cần thiết, loại không cần thiết; chưa đổi repo
sang công khai trong phần việc này (còn phần lịch sử/email, xem cuối).

## Số file / dung lượng trước → sau (cây hiện tại, master 8e0fd3ac6 → nhánh này)

| Thư mục | File trước | File sau | Dung lượng trước | Sau |
|---|---:|---:|---:|---:|
| Toàn repo | 2.363 | 958 | — | — |
| reports/ | 1.166 | 33 | 9.416 KB | 1.392 KB |
| docs/ | 330 | 60 | 4.548 KB | 2.964 KB |
| m0.5/ | 784 | 781 | 9.024 KB | 9.032 KB |
| tools/ scripts/ extensions/ vendor-model-fallback/ .opencode/ | 71 | 71 | — | — |

Tổng diff: 1.463 file thay đổi, +146 dòng, −77.996 dòng (chưa kể file này).

## Đã loại (1.408 file) + lý do
- `reports/*.md` báo cáo nội bộ + `reports/CHATGPT-CONTEXT-PACK/` (1.133 file):
  evidence/báo cáo từng phần việc cũ, không phải thứ chạy thật cần; còn nguyên
  trong lịch sử Git.
- `docs/WS*-EVIDENCE.md` (167) + `docs/CAI-M0.5-*` gồm ULTRA-COMPACT (102) +
  3 file nội bộ cũ (FINAL_CLEANUP/TVBOX_RESTRICTION/P0-DECISION-LOG): tài liệu
  nội bộ hết giá trị vận hành; còn trong lịch sử Git.
- 3 file `.log` evidence trong `m0.5/r76-distributed/evidence/` + `r56/`
  kết quả cross-stack cũ (không nơi nào tham chiếu).

## Giữ lại dù trông thừa + lý do (đã kiểm tham chiếu runtime/test)
- `reports/CAI-KNOWLEDGE-BASE/` (15 file): bản tổng hợp KB; `scripts/cai-delta-packet.mjs`
  và `scripts/cai-work-snapshot.mjs` đọc thật. Đã gỡ đường dẫn máy cá nhân
  (`/home/user` → `$HOME`) trong 9 file KB.
- `reports/*.json` (18 file): dữ liệu registry/benchmark mà code và test đọc
  thật (hosted-free-*, ws673*...), không phải báo cáo.
- `docs/user/` + ảnh, `docs/CAI-HANDOFF.md`, `docs/LOCAL-MVP-HANDOFF.md` +
  `docs/examples/` (code đọc thật), `docs/INDEX.md` (viết lại theo cây mới),
  thiết kế/cấu trúc/giấy phép kiểm kê còn dùng.
- Source/test/tools/extensions/vendor/scripts nguyên vẹn: là sản phẩm.
- Thêm mới: `SECURITY.md` (kênh báo lỗi bảo mật riêng), `CONTRIBUTING.md`
  (cách đóng góp + giấy phép phi thương mại), file evidence này.

## Test neo lịch sử đã cập nhật
- Census ws732: 2.363 → 958. Packet ws847: ngưỡng census theo cây mới.
- ws600/ws601: manifest baseline afea4ce giữ nguyên 567 file bằng danh sách
  tường minh 185 file baseline đã loại ở WS959 (lịch sử không đổi).
- 42 test con chỉ kiểm "report/evidence còn trong cây" chuyển `test.skip`
  kèm lý do WS959 (file còn trong lịch sử Git); test hỗn hợp runtime+evidence
  (ws686/ws709/ws852/ws876/ws599/ws602/ws741) chỉ bỏ phần evidence, giữ phần
  chạy thật. Không sửa semantics Protected Trio/Governance.
- Neo hash ws743/ws743a/ws744/ws745 tính lại cho file còn tồn tại.

## Kiểm tra thay thế (GitHub Actions hết hạn mức miễn phí)
- Quét secret trên diff: sạch (xem PR).
- `test:mvp` Node 18 + Node 26 trên bản sao sạch đúng head: xem PR/summary
  `~/cai-ci/logs/` trên máy Ethan (số pass/fail/skipped ghi trong PR).

## Còn chặn mở công khai (chờ Ethan quyết)
- Lịch sử commit chứa email tác giả gmail và đường dẫn `/home/user` trong
  376 file lịch sử; loại ở cây hiện tại không xóa lịch sử. Cây hiện tại đã
  hết gmail; còn 52 file chứa `/home/user` (chủ yếu fixture test/code cũ).
- Quét secret toàn lịch sử trước đó: không thấy secret thật.
- Lựa chọn: mở công khai chấp nhận email/đường dẫn trong lịch sử, hoặc dựng
  repo sạch/viết lại lịch sử (cần quyết định riêng, không làm trong WS959).
