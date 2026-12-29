# WS1071 — Hậu tố miền công cộng đầy đủ (PSL) cho kiểm miền (29/12/2026)

## Vấn đề
Kiểm miền tự đăng nhập/hộp thư đăng ký trước đây dùng tập hậu tố phổ
biến tự liệt kê (WS1068, khoảng 50 hậu tố như co.uk, com.vn). Thiếu:
hậu tố riêng tư (github.io — foo.github.io và bar.github.io là hai
trang khác nhau nhưng bị coi cùng miền), wildcard/exception
(*.kawasaki.jp, !city.kawasaki.jp), hậu tố hiếm, và trang là hậu tố
công cộng trần (co.uk, github.io) vẫn được nhận làm trang đăng nhập.

## Cách làm (REUSE/EXTEND/NEW/DEFER)
- REUSE tập cũ: không đủ, loại.
- Thêm thư viện ngoài (psl/tldts): loại, thêm chuỗi cung ứng + nặng.
- NEW module nhỏ `product-public-suffix.mjs` + dữ liệu sinh tự động
  `product-public-suffix-data.mjs`: Mozilla Public Suffix List chính
  thức publicsuffix.org bản 2026-12-23_14-22-00_UTC, commit
  fb7b2f6c14cfb03225337305b59adbc9a0fadc1e, SHA-256 nguồn
  1e517643606d13f3eff2f0b10e76e2617a257784f0737cd1e75e11134b6b52c7,
  10.637 luật (326 wildcard, 8 exception, gồm ICANN + PRIVATE),
  MPL-2.0, ghi công trong THIRD-PARTY-NOTICES.md.
- Dữ liệu nén gzip+base64 khoảng 64 KB, nạp lười khi kiểm miền lần
  đầu, lúc chạy không gọi mạng, không dependency mới, IDN đổi
  punycode khi sinh dữ liệu.
- DEFER cập nhật tự động lúc chạy; cập nhật bằng
  `scripts/cai-update-public-suffix.mjs` từ nguồn chính thức duy
  nhất, fail-closed (thiếu luật chuẩn/số luật bất thường thì không
  ghi đè dữ liệu cũ).

## Áp dụng
- `registrableDomain` (product-auto-login.mjs): nay theo PSL đầy đủ,
  xuất lại cùng tên; host là hậu tố công cộng trần trả null.
- Mã email: người gửi/trang là hậu tố trần thì chặn (fail-closed,
  không coi null == null); login-example.com.evil.com,
  example.com.evil.com, evil.co.uk, bar.github.io (trang
  foo.github.io) đều bị chặn.
- Link kích hoạt (product-signup-mailbox.mjs): phải cùng miền con
  của trang VÀ cùng miền đăng ký PSL; trang là hậu tố trần thì
  không nhận link nào.
- Miền con/validate (product-browser-login.mjs): hostWithinSite
  chuẩn hóa IDN/punycode và đòi trang là miền đăng ký thật;
  validateLoginRequest dừng với lý do `public-suffix-site` khi địa
  chỉ là hậu tố trần. Kho khóa vẫn khóa theo miền chính xác như cũ,
  không đụng Protected Trio/Governance semantics.

## Kiểm chứng
Test đích ws1071-public-suffix (7 test) + cụm liên quan
WS1061/1064/1065/1068 qua cai-light-test trên máy Ethan; số liệu
cuối ghi trong delta CAI-OPERATING-GUIDE.md cùng phần việc này.

## Tồn
PSL đóng băng theo bản ghim, cần chạy script cập nhật định kỳ
(không tự động lúc chạy). Chưa kiểm với trang/hộp thư thật của
Ethan (vẫn chờ hộp thư đăng ký riêng + mật khẩu kho khóa).
