# WS1065 — Nối kho CAI để King dùng gián tiếp qua trình duyệt trên máy (2026-12-29)

Ethan yêu cầu: CAI giữ kho khóa hệ điều hành, tự điền đăng nhập vào trình
duyệt trên máy Ethan khi King giao việc, King không thấy mật khẩu, ghi sổ
mọi lần dùng, dừng giấy tờ/thẻ/mã điện thoại/chữ ký/việc lạ/CAPTCHA.
Tổng hợp tránh trùng WS1061 (chọn cách/kho/sổ/ký ví) + WS1064 (hộp thư
đăng ký): phần còn tồn là adapter trình duyệt + màn Cài đặt tự đăng nhập.

## Nghiên cứu 3 hướng adapter (phản biện)

1. **CDP qua `--remote-debugging-pipe` + Chromium sẵn có (chọn)**: không
   mở cổng TCP nào (cổng CDP không xác thực, ai nối được là điều khiển
   toàn bộ trình duyệt — tài liệu CDP/Chromium 136+ bắt hồ sơ riêng),
   không thêm thư viện, hồ sơ trình duyệt riêng của CAI
   (`~/.config/cai/browser-profile`), không đọc hồ sơ/kho mật khẩu trình
   duyệt cá nhân. Điền bằng `Input.insertText`: mật khẩu không nằm trong
   mã JS tiêm vào trang, không qua King/chat/log/sổ/API.
2. Playwright (đã có optionalDependency): nặng, cần tải trình duyệt
   riêng, vẫn là CDP bên dưới; chỉ hơn ở tiện ích chờ/chọn phần tử mà
   nhu cầu đăng nhập không cần. Không chọn (REUSE hạ tầng sẵn có).
3. Extension trong trình duyệt cá nhân: phải cài vào hồ sơ thật của
   Ethan, quyền đọc mọi trang, khó kiểm chứng; trái nguyên tắc không
   đụng kho trình duyệt. Không chọn.

Phản biện an toàn đã áp: mật khẩu điền vào trang **chỉ** từ kho khóa hệ
điều hành (`osOnlyPassword`, không lui file 600 như WS1061 cho phép ở
đường khác); kiểm miền ngay trước khi điền (redirect miền lạ -> dừng,
không điền); https bắt buộc trừ trang cục bộ; dừng owner-only dùng lại
`classifyStopSignal` WS1061 kể cả giữa chừng; ví chỉ ký SIWE trang cho
phép qua nhà cung cấp EIP-1193 tối thiểu tiêm tại chỗ (giao dịch/duyệt
hợp đồng từ chối ngay trong trang + kiểm SIWE WS1061); Google chỉ bấm
chọn tài khoản đã đăng nhập sẵn trong hồ sơ CAI, gặp ô mật khẩu Google
thì dừng chờ chủ máy; sổ `login-ledger.jsonl` lọc bí mật như WS1061.

## Đã xây

- `m0.5/project-control/product-browser-login.mjs` (mới): kiểm yêu cầu
  `{url, account?}` (https, chặn mật khẩu trong URL), cài đặt không bí
  mật `login-settings.json` 600 (từ chối trường mật khẩu/khóa), nhận
  diện trang (Google/email+mã/mật khẩu/ví), CDP pipe, điền email/mã/mật
  khẩu đúng miền, kích gửi mã rồi lấy mã/link qua WS1064, ký ví SIWE,
  kết quả `{ok, status: logged-in|waiting-owner|failed, site, method,
  reason, notice}` không chứa mật khẩu/mã/khóa.
  - Có màn hình (phiên Ethan): Chromium sandbox + đa tiến trình đầy đủ.
    Không màn hình/kiểm thử nhẹ: một tiến trình (đo thật: renderer sập
    dưới trần TasksMax/RAM của `cai-light-test` nếu đa tiến trình).
- `product-auto-login.mjs`: thêm `osOnlyPassword` cho `runAutoLoginAbsent`.
- CLI `tools/cai-auto-login`: `login <url> [--account <email>]
  [--headless]` (exit 0 đã vào / 2 chờ chủ máy / 1 lỗi),
  `browser-status`, `browser-open [url]`, `set-default-account`,
  `google-ready on|off`. Không lệnh nào in mật khẩu.
- Monitor `/api/auto-login`: thêm `browserLogin` + `keyStore` (chỉ trạng
  thái), POST `login-request {url, account?}` (cửa giao việc cho King,
  vẫn qua chốt chỉ-xem), `save-browser-settings` (tự lưu),
  `open-browser`. Màn Nâng cao > tab "Tự đăng nhập": trạng thái kho
  khóa/hộp thư/trình duyệt, ô email đăng ký mặc định tự lưu, bật "Đã
  đăng nhập Google", nút mở trình duyệt CAI, cho phép/gỡ trang ký ví,
  sổ gần đây. Không ô nhập mật khẩu trong monitor.

## Kiểm chứng

- Test mới `ws1065-browser-login.test.mjs` **9/9** qua `cai-light-test`
  một lượt, Chromium thật + trang đăng nhập giả cục bộ 127.0.0.1 + kho
  khóa cách ly giả lập Secret Service (runner tiêm, mật khẩu giả):
  mật khẩu kho khóa vào đúng miền, máy chủ giả nhận đúng, kết quả cho
  King + sổ không chứa mật khẩu, không file vault; redirect 127.0.0.1
  -> localhost (miền lệch) bị chặn không điền; CAPTCHA dừng chờ chủ
  máy không điền; email+mã qua adapter WS1064 (mã giả) vào được, mã
  không vào kết quả/sổ; ví SIWE trang cho phép ký tại chỗ, sổ không
  khóa; mật khẩu chỉ ở file 600 thì không điền (osOnly).
- CLI thật HOME cách ly: `browser-status` đúng (Chromium có, kho khóa
  hệ điều hành dùng được ở HOME thật), `login http://...` từ chối
  `https-required` exit 1.
- Monitor cách ly cổng tạm: GET `/api/auto-login` có `browserLogin` +
  `keyStore` + `signupMailbox`; trang `/bat-dau` có mục Tự đăng nhập;
  POST bị chốt chỉ-xem chặn đúng khi chưa cấp quyền (hành vi cũ).
- Đầy đủ Node 22+26 + secret-scan: xem delta guide (CI thay thế
  `cai-ci-local`).

## Tồn thật

- Chưa có mật khẩu trang thật nào trong kho khóa của Ethan và chưa đo
  phiên đồ họa thật từ user hẹp: lần đầu Ethan mở "Mở trình duyệt CAI"
  đăng nhập Google một lần (nếu muốn cách Google) + tạo/lưu mật khẩu
  từng trang vào kho khóa; hộp thư đăng ký WS1064 vẫn chờ Ethan cấu hình.
- Kho khóa thật cách ly trong phiên dbus giả chưa kiểm được (gnome-
  keyring thiếu collection login + portal cạn tài nguyên dưới trần kiểm
  thử nhẹ); đường secret-tool thật đã kiểm ở WS1061, test WS1065 dùng
  runner giả lập đúng giao diện Secret Service.
- Ví: nhà cung cấp tiêm tối thiểu chưa có EIP-6963; trang chỉ nhận
  extension thật có thể không thấy ví CAI — khi đó CAI dừng chờ chủ máy.
- Cửa sổ trình duyệt CAI đang mở sẵn thì lượt tự động báo lỗi rõ ràng
  (không mở cổng điều khiển vào cửa sổ của Ethan); đóng cửa sổ rồi giao
  lại. Phiên đăng nhập vẫn giữ trong hồ sơ CAI.
