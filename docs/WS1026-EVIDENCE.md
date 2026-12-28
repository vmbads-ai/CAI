# WS1026 — Giao diện: sửa 13 lỗi rà 6 màn (2026-12-28)

Ethan xác nhận: "Cứ làm tiếp WS1024 giao diện trên master mới" (số WS1024 đã dùng
việc khác nên gói này là WS1026). Inventory gốc:
ws1024-giao-dien-defect-inventory.md (13 lỗi, ảnh before 36 + tương tác).

## Sửa gốc
1. Nghe tiếp/%/thời gian còn lại: vị trí lưu kèm `libraryId`, danh sách khớp
   libraryId trước tên sách; vào màn Nghe truyện tải lại thư viện; tốc độ hiện
   dấu phẩy (1,25x).
2. Mở lại sách về đầu: mở sách không còn ghi đè vị trí đã lưu
   (`storySavePos` khi mở bị bỏ — đây là gốc làm mất tiến độ khi khôi phục lệch);
   `resolveResumePosition` tin chỉ số đoạn khi cùng cấu trúc sách dù hash lệch.
3. Panel Aa: `.storySheet[hidden]` ép ẩn, đóng khi tải lại/đổi màn.
4. Thanh nghe nổi đo chiều cao thanh điều hướng thật (`--cai-nav-h`) nên không
   che; tên sách 2 dòng; hàng điều khiển một hàng, ẩn tiêu đề chương ở màn hẹp.
5. Thẻ Công cụ bỏ line-clamp cắt chữ.
6. Bỏ "nghiên cứu web" khỏi tiêu đề Sắp xếp file; Công cụ chỉ mở đúng mục đã
   chọn (Sắp xếp/OCR không còn trùng thẻ + mục mở sẵn).
7. Ô chọn thư mục rộng hết hàng; picker hiện tên thân thiện, không lộ
   `/home/...`.
8. Mã kỹ thuật: lịch `cai-catalog-expiry` → "kiểm tra hạn danh mục dịch vụ"
   (cả hộp xác nhận); Trợ giúp bỏ đường dẫn `docs/user/...`; thẻ sách bỏ
   `(txt, N ký tự)`; nút thư viện có chữ (Làm mới, Lưới/Danh sách, Thêm).
9. Bấm Phát chưa có giọng: có nút "Tới chỗ tải giọng đọc" mở đúng mục giọng.
10. Bỏ chữ cũ "beta kín chưa có nút Nâng cao" (2 chỗ) → "Mức Nâng cao nằm
    trong Cài đặt"; thẻ cấp quyền chỉ ở Cài đặt, Công việc gập mục quyền.
11. Màn dài: Công việc 3955→1802px, Trợ giúp 1916→1512px ở 360px (mục phụ
    gập lại, giữ lối vào); Cài đặt gập Gọi CAI/Dễ nhìn/Quốc gia/Cá nhân hóa.
12. Ô tìm Công việc: placeholder ngắn "Ví dụ: đang làm", ô rộng.
13. Nhãn chế độ trong ô nhập: "Hỏi nhanh" / "Giao việc", không trùng tab.

## Kiểm thật (Chromium trên máy Ethan, monitor tạm HOME riêng, sách giả)
- 6/6 màn Trò chuyện/Công việc/Công cụ/Nghe truyện/Cài đặt/Trợ giúp,
  đầu-giữa-cuối 360 sáng + 1280 tối: 36 ảnh after, tràn ngang 0.
- Nghe tiếp hiện sách A "Đã nghe 50% · còn khoảng …"; mở lại đúng đoạn
  163/324, 50%; panel Aa mở/đóng/tải lại ẩn; thanh nổi chồng nav 0px
  (trước 14,5px); hàng điều khiển 63px một hàng.
- Công cụ: chữ thẻ không cắt (clamp 0), Sắp xếp/OCR ẩn tới khi chọn;
  picker "Đang xem: <tên thân thiện>", không đường dẫn.
- Phát chưa giọng có nút tới chỗ tải; Trợ giúp tìm "het quota" không lộ
  đường dẫn file; không còn "beta kín"; nhãn Hỏi nhanh/Giao việc.
- Test đích ws1026 11/11 (gồm kiểm cú pháp mọi script inline — bắt được lỗi
  regex thoát trong lớp mới trước khi merge).

Tồn: loa/micro thật, EPUB thật của Ethan chưa kiểm (giữ nguyên từ trước).
Actions hết hạn mức đỏ nhanh: không tuyên bố CI xanh, kiểm thay thế trên máy.
