# WS973 — Logo phía Sunny + bản phụ

- Ethan xác nhận mở zip và chốt: thêm phiên bản, không sửa bản đã gửi;
  cắt chữ là ý thiết kế, giữ nguyên.
- 7 PNG gốc vào `docs/user/images/sunny-original/`, SHA-256 từng file khớp
  bản trong zip (logo-mark `9fa562f9…`, logo-horizontal `660d7dff…`,
  banner `888bc610…`, app-icon `3ff2a64d…`, favicon `823ba807…`,
  mono-black `10094ab4…`, mono-white `081d51f4…`).
- Bản phụ SVG: chính nền tối C sáng, mark sáng/tối trong suốt cắt gọn,
  mono `currentColor` trong suốt, favicon, ngang giữ cắt chữ I.
- PNG/icon xuất bằng rsvg-convert: logo 512/192, app 512, tiện ích
  16/32/48/128; monitor favicon đồng bộ.
- Kiểm thật 16/32/64/512px nền sáng/tối: đọc rõ C/A/ô cam ở 16px.
- Giấy phép logo: chưa rõ, cần phía Sunny xác nhận.
- Chưa kiểm icon khay GNOME thật.
