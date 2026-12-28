# WS1061 — Tự đăng nhập/xác nhận khi chủ máy vắng mặt

Ngày: 2026-12-29. Yêu cầu của Ethan: giải pháp CAI tự đăng nhập/xác nhận
khi vắng mặt; tự chọn Google/email+mã/mật khẩu đã lưu/ví Web3 ký tại
chỗ; mật khẩu mạnh riêng từng trang lưu kho khóa hệ điều hành; tự lấy
mã email; ví chỉ ký đăng nhập trang cho phép, cấm chuyển tiền/duyệt hợp
đồng/gas khi vắng; dừng giấy tờ/thẻ/mã điện thoại/chữ ký/việc lạ; ghi
sổ đăng nhập/ký; khóa ví/mật khẩu không lên VPS/GitHub/chat.

## Tổng hợp tránh trùng

- Đã có: kho khóa hệ điều hành WS1001 (`product-key-store.mjs`, Secret
  Service qua secret-tool) cho key nhà cung cấp — tái dùng cơ chế thăm
  dò/stdin, không dựng kho thứ hai.
- Chưa có: chọn cách đăng nhập, mật khẩu riêng từng trang, bóc mã email,
  ký ví SIWE, sổ đăng nhập. Phần này là mới, một mô-đun
  `product-auto-login.mjs` + CLI `tools/cai-auto-login/`.
- Học chuẩn ngoài: EIP-4361 SIWE (domain/nonce/issued-at chống lừa đảo
  và phát lại), EIP-191 personal_sign, mật khẩu dài riêng từng trang
  trong kho khóa hệ điều hành (OWASP). Không học: tự giải CAPTCHA, ký
  permit/approval núp bóng đăng nhập.

## Đã xây

- `planAutoLogin`/`runAutoLoginAbsent`: nhận tín hiệu trang, dừng ngay
  khi gặp giấy tờ/thẻ/mã điện thoại/ký văn bản/CAPTCHA (kể cả chuyển
  trạng thái giữa chừng sau khi bấm), chọn Google → email+mã → mật khẩu
  đã lưu → ví theo điều kiện an toàn, ghi sổ mọi lượt.
- Mật khẩu 24 ký tự ngẫu nhiên thật, đủ 4 lớp, chống trùng vân tay giữa
  các trang; lưu kho khóa hệ điều hành, thiếu thì file 0600 và báo rõ
  backend. Khóa ví chỉ kho hệ điều hành, thiếu là từ chối (fail-closed),
  không bao giờ file thường.
- Bóc mã email: chỉ thư ≤15 phút, miền gửi khớp miền trang, mã gần từ
  khóa xác minh, loại năm/số lạ.
- Ví: phân loại yêu cầu — chỉ `personal_sign` SIWE đạt kiểm (trang trong
  danh sách cho phép mặc định trống, domain/URI khớp trang đang mở, địa
  chỉ khớp ví của máy, nonce ≥8, issued-at ≤10 phút, câu nói không chứa
  ý chuyển tiền/duyệt) mới ký tại chỗ. `eth_sendTransaction`,
  `eth_signTypedData*`, `eth_sign`, `wallet_sendCalls`… chặn hết.
  Keccak-256 + secp256k1 tự cài bằng BigInt (không thêm thư viện), ký
  xác định RFC6979, s thấp; kiểm bằng vector chuẩn và khôi phục địa chỉ.
- Sổ `login-ledger.jsonl` quyền 600, lọc bỏ mọi trường bí mật; chữ ký
  chỉ ghi mã băm. Không đường nào gửi mật khẩu/khóa ra ngoài máy.
- CLI: status/ledger/allow-wallet/deny-wallet/create-password/plan/
  sign-siwe/extract-code; không lệnh nào in mật khẩu/khóa/mã.
- Tài liệu người dùng: mục Tự đăng nhập trong `docs/user/CAI-DAT-VA-NANG-CAO.md`.

## Kiểm chứng

- Kiểm mới `ws1061-auto-login.test.mjs`: 11/11 đạt (dừng đúng 5 loại,
  thứ tự chọn cách vào, mật khẩu riêng/không trùng, khóa ví fail-closed
  ngoài kho hệ thống, bóc mã email, sổ lọc bí mật, keccak/vector ký/
  khôi phục địa chỉ, kiểm SIWE 8 ca chặn, chặn 6 loại yêu cầu ví, ký
  khi vắng + sổ chỉ mã băm, chạy một lượt Google/email/mật khẩu/dừng
  giữa chừng). Đã đưa vào `test:mvp`.
- Kiểm thật trên máy Ethan, HOME cách ly: CLI status/create-password/
  allow-wallet/plan chạy thật; plan Google cho vào, plan mã điện thoại
  dừng đúng; file vault/allowlist quyền 600.
- Kiểm thật kho khóa hệ điều hành cách ly (dbus + gnome-keyring riêng,
  khóa ví giả công khai): lưu khóa ví vào Secret Service đạt, đọc lại
  khớp, ký SIWE tại chỗ và khôi phục đúng địa chỉ, xóa xong không đọc
  lại được. Dọn sạch sau kiểm.

## Còn tồn (nói rõ)

- Chưa nối adapter trình duyệt/hộp thư thật vào giao diện CAI: mô-đun
  nhận adapter do nơi gọi cấp (trình duyệt trên máy, hộp thư đã kết
  nối). Lượt sau nối vào màn Cài đặt/Nâng cao + adapter trình duyệt.
- Phiên đăng nhập đồ họa thật của Ethan chưa đo được từ user hẹp
  (giống WS1001); kho hệ thống đã kiểm ở phiên cách ly.
- Chưa có ví thật của Ethan trong kho; danh sách ký ví mặc định trống.
