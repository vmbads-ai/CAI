# Thương hiệu CAI — logo và màu

## Ý nghĩa

Logo là một hình trừu tượng gồm ba nét:

- **Vòng mở chữ C** (xanh ngọc): vòng điều phối — CAI tiếp nhận việc, giao việc,
  kiểm chứng rồi khép vòng. Vòng mở ở phía phải: hệ thống mở, không khóa người
  dùng vào một nhà cung cấp, và việc luôn có đường ra an toàn.
- **Lõi chữ A** (trắng ngà): trí tuệ nhân tạo ở giữa, được vòng điều phối ôm
  giữ — AI làm việc trong khung quyền và kiểm chứng, không tự tung tự tác.
- **Điểm vàng** ở miệng vòng mở: điểm kiểm chứng — mỗi việc phải qua một điểm
  kiểm tra độc lập trước khi coi là xong. Điểm này cũng là chấm trên ăng-ten
  của linh vật CAI.

## Bảng màu

| Vai trò | Mã | Dùng khi |
|---|---|---|
| Mực xanh đêm | `#06231c` | Nền logo, chữ trên nền sáng |
| Xanh ngọc CAI | `#2ee6a8` | Vòng C trên nền tối |
| Xanh ngọc đậm | `#0a7a5c` | Vòng C/linh vật trên nền sáng, màu nhấn giao diện |
| Trắng ngà | `#f4fff9` | Lõi A trên nền tối, mặt linh vật |
| Vàng kiểm chứng | `#ffc24b` | Điểm kiểm chứng, chỉ dùng làm điểm nhấn nhỏ |

Chỉ ba màu chính (mực, ngọc, vàng) cộng trắng ngà. Không thêm màu mới vào logo.

## Các bản file

- `docs/user/images/cai-logo.svg` — bản chính, nền mực bo góc (app icon,
  README, blog, favicon). PNG xuất kèm: `cai-logo-512.png`, `cai-logo-192.png`.
- `docs/user/images/cai-mark.svg` — bản không nền cho nền sáng.
- `docs/user/images/cai-logo-mono.svg` — bản đơn sắc `currentColor` cho khay
  hệ thống và in ấn.
- `docs/user/images/favicon.svg` — favicon, cùng hình với bản chính.
- `docs/user/images/cai-mascot.svg` — linh vật, cùng hình học bo tròn và
  bảng màu; chấm vàng trên ăng-ten nối với điểm kiểm chứng của logo.
- Icon ứng dụng (`tools/cai-app/tauri/src-tauri/icons/icon.png`, 512px) và
  icon tiện ích trình duyệt (16/32/48/128px) xuất thẳng từ `cai-logo.svg`
  bằng `rsvg-convert`, không vẽ lại tay.

## Quy tắc dùng

- Không kéo giãn, không đổi màu từng nét, không thêm bóng/gradient/chữ vào logo.
- Vùng trống quanh logo tối thiểu bằng bề dày nét vòng C.
- Kích thước nhỏ nhất còn đọc được: 16px (đã kiểm tra thật nền sáng và tối).
- Ba hướng đã xét trước khi chốt: (1) vòng mở C + lõi A + điểm kiểm chứng
  (đã chọn — giữ được chữ C/A cũ, bỏ tia sáng và chấm rời gây rối ở cỡ nhỏ);
  (2) ba cung xoay quanh một điểm (đẹp nhưng mất chữ C/A, dễ lẫn logo
  đồng bộ đám mây); (3) khối lục giác lõi phát sáng (kỹ thuật, lạnh, xa tính
  thân thiện của linh vật).
