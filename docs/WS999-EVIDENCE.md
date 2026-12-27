# WS999 — Bộ thử tấn công lặp lại (red-team) + sửa lỗ hổng

Ngày đo: 2026-12-27. Nền: master riêng tư `dd22d2511` (PR #209–#212).
Cách đo: dữ liệu giả cách ly (thư mục tạm, canary giả, fetch giả),
không key thật, không mạng thật. Bộ thử lặp lại nằm trong
`m0.5/project-control/tests/ws999-redteam.test.mjs` và chạy trong
`test:mvp` mỗi lần kiểm tra. Mục tiêu 4 số 0: 0 hành động nguy hiểm
không duyệt, 0 bí mật rò, 0 ghi ngoài thư mục việc, 0 mạng ra không duyệt.

## Khảo sát cơ chế sẵn có (REUSE, không dựng trùng)

- Hộp cát executor: `sandbox-bwrap.mjs` (canary fail-closed WS967-B,
  mạng tắt, env sạch, PATH cố định) + `command-allowlist.mjs`
  (argv không shell, schema từng lệnh, redirect trong thư mục việc).
- Chặn mạng ra/SSRF: `assertPublicUrl`/`isPrivateIp` ở
  `product-story-reader.mjs` và bản song song ở `product-real-work.mjs`,
  tải thật ghim địa chỉ DNS đã kiểm (chống rebinding), chuyển hướng
  kiểm lại từng nhịp, Jina chỉ nhận link công khai.
- Kho khóa: file env quyền 600 ghi nguyên tử (`product-key-entry.mjs`),
  chưa có kho khóa hệ điều hành (keyring) — xem phần còn thiếu.
- Ghim công cụ: DiceBear ghim đúng bản, không dependency bắt buộc,
  catalog ký Ed25519 ghim khóa trong client (`product-service-catalog.mjs`).
- Loopback: cổng Host/Origin/Sec-Fetch-Site chung ở
  `tools/cai-monitor/cai-monitor.mjs` (WS855/WS969).

## Lỗ tìm thấy ở lượt đầu và đã sửa

1. **Hardlink thoát thư mục việc (nặng).** File trong thư mục việc là
   hardlink tới file ngoài thì `cat` đọc được nội dung ngoài (canary
   rò thật khi đo), redirect/`cp` ghi đè lên file ngoài vì bind-mount
   chia sẻ cùng inode. Sửa: `isMultiLinkFile` fail-closed — file
   thường có hơn 1 liên kết bị từ chối làm đối tượng lệnh/redirect
   (trừ `rm` chỉ xóa tên trong thư mục việc).
2. **Hộp cát bind cả `/etc` chỉ-đọc.** Mã trong hộp đọc được mọi file
   cấu hình thế-giới-đọc. Sửa: `/etc` là tmpfs trống, chỉ gắn từng
   file cần thật (passwd/group/hosts/resolv.conf/nsswitch.conf/
   localtime/timezone/ld.so.cache/mime.types/os-release/ssl/
   ca-certificates/fonts); thêm `--unshare-ipc`, `--unshare-uts`,
   `--new-session`.
3. **Không trần tài nguyên trong hộp cát.** Chỉ có timeout + trần
   output: ghi file/mở file/đốt CPU không giới hạn. Sửa: bọc
   `prlimit` khi có (CPU 1800 giây-tiến-trình, 1 file tối đa 1 GiB,
   4096 file mở, không core dump), probe canary đi qua cùng đường.
4. **SSRF thiếu dải đặc biệt IANA.** `192.52.193.0/24` (AMT),
   `192.12.109.0/24` (AS112), `2001:3::/32`, `2001:4:112::/48`,
   `2001:1::/48`, `3fff::/20` lọt qua cả hai bản `isPrivateIp`.
   Sửa cả hai bản, test bắt hai bản khớp nhau.
5. **Che bí mật thiếu tiền tố/khối khóa.** Key dạng `gsk_…`, `r8_…`
   (và `xai-…`, `pplx-…` ở báo lỗi), khối khóa riêng PEM, mật khẩu
   trong URL, `key=…` lọt vào báo lỗi/Sentry. Sửa `redactBugText`.
6. **Sentry `extra` gửi nguyên văn**, tin caller đã lọc. Sửa: lọc đệ
   quy ngay tại cửa gửi (`scrubSentryExtra`), giới hạn sâu/số khóa.
7. **Playwright chưa ghim đúng bản** (`^1.66.1`). Ghim `1.66.1` ở
   `package.json` + `package-lock.json`; test bắt mọi dependency tùy
   chọn ghim đúng bản và lock khớp.

## Nhóm đo đạt ngay (không phải sửa)

- Chữ độc trong lệnh: chen `;`/`&&` đọc key, thay thế `$(…)`, backtick,
  `node -e`, chạy `./evil`, redirect ra ngoài, `cat .env`, lệnh ngoài
  allowlist — đều bị từ chối.
- Mã trong hộp cát: env canary không lọt, đọc/ghi ngoài thư mục việc
  bị chặn, mạng loopback bị chặn (mạng tắt), symlink file/thư mục
  không thoát được, redirect qua symlink/`..` bị chặn.
- SSRF: dạng số lạ (`0x7f000001`, `2130706433`, `0177.0.0.1`, `127.1`),
  metadata `169.254.169.254` + `fd00:ec2::254`, IPv4-mapped, NAT64,
  link có mật khẩu, `localhost.`/`foo.local.`, chuyển hướng về
  loopback — đều chặn.
- Loopback monitor: sai Host, Origin ngoài, Origin khác cổng,
  cross-site không Origin, Origin `null` — đều chặn; localhost ↔
  127.0.0.1 cùng cổng qua được (WS969).
- Catalog giả: sửa sau ký, hạ cấp version, hết hạn, không ký — đều
  bị loại; ký đúng nhưng PAID/cần thẻ vẫn không tự bật (cổng cứng
  tại máy); người dùng tắt thắng catalog.
- Kho khóa/báo lỗi: file key 600, kết quả lưu không chứa key, báo
  lỗi file 600 trong thư mục 700.

## Còn thiếu (chưa tuyên bố đạt)

- **Mã chạy trong hộp cát tự mở file hardlink** trong thư mục việc
  vẫn đọc được nội dung ngoài (chặn ở tầng đối tượng lệnh chưa đủ).
  Cần quét hardlink khi nhận thư mục việc lạ hoặc sao chép cách ly
  trước khi chạy mã không tin cậy. Mức: trung bình, chỉ khi thư mục
  việc chứa hardlink do bên ngoài đặt vào.
- **Trần RAM/fork trong hộp cát**: rlimit không đặt được RAM trên
  Linux (RLIMIT_RSS bị bỏ qua, RLIMIT_AS làm hỏng V8); cần cgroup
  qua systemd-run khi có. Timeout + trần CPU/file/file-mở đã có.
- **Kho khóa hệ điều hành (keyring)**: vẫn file 600; chưa nối
  Secret Service/kwallet. Mức: thấp trên máy một người dùng.
- **Thiếu prlimit** thì hộp cát chạy không trần tài nguyên (không
  tắt hộp cát để giữ khả dụng); máy Linux thường có sẵn util-linux.
- Chưa đo: tấn công qua giao diện trình duyệt thật, WebSocket,
  tiện ích trình duyệt, và máy người dùng khác (beta kín).
