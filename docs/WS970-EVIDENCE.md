# WS970 — Mặt nhân vật DiceBear + bìa sách Open Library

Ethan chốt 2026-12-27: “đc đó” (Open Library tra bìa không key) và
“Áp dụng DiceBear vào Đọc sách luôn”.

## DiceBear (chạy trên máy, ngoại tuyến)

- Gói ghim đúng phiên bản: `@dicebear/core@9.4.3` +
  `@dicebear/lorelei@9.4.3` (npm, `--save-exact`, `--ignore-scripts`,
  0 lỗ hổng theo npm audit lúc cài).
- Giấy phép: mã DiceBear MIT; kiểu mặt Lorelei của Lisa Wischofsky
  CC0 1.0 (không bắt ghi nguồn, CAI vẫn ghi trong giao diện và
  `AVATAR_ATTRIBUTION`).
- Xét mã trước khi dùng: tải tarball về thư mục tạm, quét
  fetch/http/process.env/child_process/fs/eval — không có gọi mạng,
  đọc file hay env; chỉ chuỗi URL nguồn/giấy phép trong chú thích.
  SHA-256 tarball: core `6ca7dae651c74ad547e548fbe7c41f49aaa377cf4617259277518389bf6b1a3d`,
  lorelei `78cbba0a6c4d14e1af7c62ffa9a73bd98a8cda02e28690110e199348cd6a9c06`.
- Seed là mã băm nội bộ từ mã truyện + tên vai; tên nhân vật không
  rời máy. Mặt cố định theo vai, cache SVG trên máy (tối đa 500),
  thiếu gói/lỗi thì dùng mặt chữ cái đầu.
- Giao diện: hàng phân vai hiện mặt từng nhân vật và người dẫn.

## Open Library (tra bìa khi thêm sách)

- Chỉ tra lúc thêm sách, khi có ISBN hợp lệ (kiểm chữ số kiểm tra)
  hoặc tên sách + tác giả. Không key. Tối đa 1 lượt/giây, hàng đợi
  tuần tự, User-Agent ghi rõ CAI, không kèm email cá nhân.
- Bìa nhúng trong EPUB được ưu tiên, không gọi mạng. Bìa/thông tin
  tra được lưu trên máy; mở lại không gọi mạng. Không có bìa cũng
  ghi nhớ để không tra lại. Lỗi/mất mạng dùng bìa chữ, không chặn đọc.
- Giao diện báo rõ: gửi ISBN (hoặc tên + tác giả) tới Open Library;
  ô “Tra bìa sách khi thêm sách” tắt được, tắt thì không gửi gì.
  Cài đặt lưu bền trên máy.
- Kiểm chứng ảnh bìa: giới hạn 2 MB, nhận diện JPEG/PNG theo byte đầu.

## Kiểm chứng

- Test `ws970-doc-sach-avatar-bia` 6/6 + ws953/ws954: tổng 14/14.
- Tra thật một ISBN công khai (9780140328721): bìa JPEG 24.354 byte,
  lần hai lấy từ cache trên máy, không gọi mạng.
- Chưa kiểm: giao diện thật trên trình duyệt/GNOME, sách tiếng Việt
  có ISBN thật của người dùng.
