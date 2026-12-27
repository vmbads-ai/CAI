# WS975-B — Tài liệu người dùng gộp 5 cửa

Ngày: 2026-12-27. Nền: master riêng tư `d3f518649` (PR #181), đo lại
trước khi làm; public `253ba4d4` đo bằng `git ls-remote`. Nhánh
`cai/ws975b-user-docs-5-doors`, push chờ gom, KHÔNG merge riêng.

## Đã làm

- 21 trang `docs/user/*.md` gộp nguyên nội dung (hạ cấp tiêu đề một bậc,
  link nội bộ viết lại) vào 5 cửa: `BAT-DAU.md` (7 trang),
  `TRO-CHUYEN-VA-NHIEM-VU.md` (4), `TRO-GIUP-MOT-CUA.md` (6),
  `CAI-DAT-VA-NANG-CAO.md` (3), `DOC-SACH-VA-GIONG.md` (giọng + mục
  Đọc sách phân vai viết mới từ bằng chứng WS970, ghi rõ chưa kiểm máy lạ).
- Mỗi mục cũ có neo `<a id="ten-file-cu">`; 21 file cũ thành trang
  chuyển hướng tới đúng cửa + neo, link cũ không chết. Mục lục
  `docs/user/README.md` liệt kê 5 cửa và bảng link cũ → cửa mới.
- Tham chiếu ngoài trỏ thẳng cửa mới: `README.md`, `docs/INDEX.md`,
  `product-kb-access.mjs` (KB trong ứng dụng), comment
  `product-unified-app.mjs`, 12 test đọc tài liệu. Tài liệu lịch sử
  (evidence/handoff/KB cũ) giữ nguyên, vẫn đúng nhờ trang chuyển hướng.
- `CURRENT.md` viết lại một trang khớp thật: hash master hai kho đo lại,
  bản `0.1.0-beta.1`, Node >= 20 theo `package.json`, ma trận CI thật
  [18, 26] (ghi rõ Node 18 chỉ là lưới tương thích, đã EOL), 5 cửa,
  cổng cứng, phần cố ý chưa làm. Bỏ hash cũ `191ec098`/`513f035cf` và
  khẳng định CI Node 20/26 không đúng workflow.

## Kiểm chứng

- Test mới `ws975b-user-docs-5-doors`: 5 cửa + mục lục đủ, 21 chuyển
  hướng đúng neo và đúng tiêu đề mục, mọi link/neo tương đối trong
  `docs/user` + `CURRENT.md` + `docs/INDEX.md` đều sống (kể cả ảnh),
  CURRENT một trang khớp engines/ma trận CI, KB chỉ trỏ cửa mới.
- Kết quả chạy ghi ở báo cáo bàn giao của nhánh (test đích + test chạm
  tới + quét secret trên diff).
