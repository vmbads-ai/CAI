# WS1030b — Rà soát giao diện 6 màn, sửa 7 lỗi nặng/trung

Ethan xác nhận: "Cho phép xử lý bản clone public để rà soát và sửa giao
diện". Làm trên máy Ethan qua SSH/gh (không GitHub connector), monitor
cách ly HOME giả + truyện giả, Chromium thật. Head đầu: private
34cd94d90 (PR #259), public a76b13d (PR #26). Inventory 12 lỗi
(7 nặng/trung) từ ảnh WS1026; đo lại trên head mới: cả 7 còn tái hiện.

## Sửa (lớp WS1030b trong cai-monitor.mjs)

1. Nghe truyện: viên "Thêm" chữ trắng trên nền trắng ở tối, nhãn mơ hồ
   → "Lựa chọn", màu đọc được sáng/tối, không đè bìa.
2. Điều hướng 360 chỉ 4 mục + "Thêm" → đủ 6 mục ở thanh dưới
   (Trò chuyện/Công việc/Công cụ/Nghe truyện/Cài đặt/Trợ giúp).
3. Trò chuyện: nút biểu tượng không chữ → Đính kèm/Rảnh tay/Nói/Gửi;
   hàng Dịch vỡ 2 dòng → một dòng, nút "⇄ Đổi chiều".
4. Công việc: lịch hệ thống dài + "lịch 4 · cập nhật lúc HH:MM:SS" +
   mã cai-catalog-expiry → gập "Lịch tự động của CAI — bấm để xem",
   bỏ mã/giờ kỹ thuật khỏi dòng tóm tắt.
5. Nghe truyện: công cụ thư viện mỗi cái một hàng, thẻ Nghe tiếp trống
   → tìm/sắp xếp/lưới/làm mới gọn một hàng quấn, ẩn Nghe tiếp khi
   chưa có truyện đang nghe.
6. Cài đặt: khối quyền dài mở đầu + trạng thái giả nút → đã đồng ý thì
   khối quyền xuống cuối lớp Thường dùng, trạng thái không giả nút,
   bỏ đầu mục QUYỀN mồ côi. Chưa đồng ý vẫn ở đầu (cổng đồng ý).
7. Trợ giúp/Công cụ: "quota", "Chưa tìm." cụt, "CPU", "driver",
   "thư mục giả", "Chưa kiểm tra." → lời thường + bước tiếp theo;
   "Máy: cần chú ý" bấm được sang Công cụ.

## Kiểm chứng thật (Chromium, monitor cách ly, dữ liệu giả)

- Thao tác 6/6 màn ở 360: bấm từng mục điều hướng đúng màn + hash;
  nháp giữ qua chuyển tab và tải lại; deep-link #tro-giup đúng màn;
  đổi chiều dịch en->vi thành vi->en; tìm trợ giúp "mat mang" ra
  3 mục; mở truyện giả vào trang đọc; tab Nâng cao mở đúng; lịch tự
  động mở gập được; tắt thanh nghe nổi ẩn hẳn. Console lỗi 0.
- Ảnh trước 36 (360 sáng + 1280 tối, đầu-giữa-cuối 6/6 màn); ảnh sau
  60 (thêm 320 sáng/390 tối/1440 sáng + phóng 200% đầu màn 6/6).
  Tràn ngang 0 ở mọi cỡ. Thư mục evidence phía King:
  cai-discovery/ws1030-evidence/before|after.
- Chiều cao màn 360 trước→sau: Công việc 1771→1235px, Nghe truyện
  1282→1230, Trò chuyện 911→861; Cài đặt 2128→2133 (khối quyền dời
  xuống, không ngắn hơn), Công cụ 1450→1533 (thẻ máy tải xong).
- Hiệu năng: monitor sẵn sàng ~0,64s cả trước/sau; chuyển màn gồm
  chờ cố định 700ms của harness nên không tuyên bố nhanh hơn;
  long task sau 1 (trước 0 trong lượt basic ngắn hơn — không so trực
  tiếp), CLS cộng dồn qua nhiều lần chuyển màn/tải lại, không dùng
  làm cổng. CPU rảnh 10s: master ~1,0%, nhánh ~1,4% (cửa sổ ngắn,
  nhiễu khởi động). Bộ nhớ monitor cách ly: RSS 73,6→74,1MB,
  PSS 36,9→37,2MB, cgroup phiên ~63,1MB cả hai (không phải riêng
  monitor). Mục tiêu RSS<50MB vẫn CHƯA đạt (nền Node+http, WS1023),
  không nới mục tiêu; tách worker/GUI/model tải lười là phần việc
  riêng khi số đo chứng minh lợi ích.
- Test đích ws1030b 7/7; kèm ws1026+ws1030 23/23. Secret-scan: xem
  inventory phía King.

Chưa kiểm: loa/micro/EPUB thật của Ethan, dữ liệu thật (chỉ dữ liệu
giả cô lập trong lượt này).
