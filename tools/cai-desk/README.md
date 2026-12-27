# CAI Desk (Linux) — hồ sơ Chrome riêng + đếm ngược limit

Viết lại sạch (clean-room) ý tưởng quản lý hồ sơ trình duyệt riêng; không sao
chép mã/tài sản của MuseDesk hay sản phẩm nào khác. Logic nằm ở
`m0.5/project-control/product-cai-desk.mjs` (tái dùng desktop-summon/onboarding),
CLI tiếng Việt ở `tools/cai-desk/cai-desk.mjs`. Không cần cài thêm gì ngoài
Node ≥18 và Chromium/Chrome/Brave.

## Làm được gì

- Tạo / liệt kê / xem / xóa hồ sơ trình duyệt riêng: mỗi hồ sơ một thư mục
  dữ liệu (`--user-data-dir`) riêng, quyền `0700`; tệp đăng ký `profiles.json`
  quyền `0600`, ghi nguyên tử (atomic), hỏng thì dừng (fail-closed).
- Mở `https://muse.ai/` trong đúng hồ sơ (dry-run mặc định, `--exec` mở
  thật, `--app` mở dạng cửa sổ ứng dụng). Bạn tự đăng nhập tài khoản của mình;
  hồ sơ nhớ sẵn cho lần sau.
- Ghi limit tuần/tháng theo số bạn thấy trên giao diện Muse (% đã dùng + giờ
  reset), đếm ngược, cảnh báo khi ≥75%/≥90%/hết/qua giờ reset.
- Đánh dấu: ghim hồ sơ, thẻ (tag), ghi chú, đổi nhãn, xác nhận đã biết cảnh báo.
- Proxy riêng do bạn tự khai nếu hợp lệ: chỉ `http`/`https`/`socks5` kèm cổng,
  bắt buộc xác nhận `--cua-toi`, **không lưu mật khẩu proxy** (địa chỉ chứa
  thông tin đăng nhập bị từ chối). Bỏ proxy bất cứ lúc nào.
- Giao diện HTML tĩnh trên máy (`giao-dien`), biểu tượng trong danh sách ứng
  dụng từng hồ sơ (`bieu-tuong`, gỡ được), xuất/nhập danh sách hồ sơ,
  kiểm tra sức khỏe (`kiem-tra`), hướng dẫn từng bước (`huong-dan`).

## Không làm (cố ý, vì an toàn/hợp lệ)

- Không VPN/proxy né vùng, không nhiều tài khoản để lách quota/limit.
- Không điều khiển trình duyệt từ xa (remote debugging/CDP), không tự đăng
  nhập/bấm giao diện, không nạp extension, không tắt tính năng bảo mật.
- Không đọc cookie/keyring/mật khẩu đã lưu, không gọi mạng, không telemetry.
- Chỉ mở `muse.ai`, không mở địa chỉ tùy ý.

## Dùng nhanh

```bash
node tools/cai-desk/cai-desk.mjs huong-dan
node tools/cai-desk/cai-desk.mjs tao ca-nhan --nhan "Cá nhân"
node tools/cai-desk/cai-desk.mjs mo ca-nhan --exec
node tools/cai-desk/cai-desk.mjs limit ca-nhan tuan --da-dung 54 --reset 2026-12-29T22:53:00+07:00
node tools/cai-desk/cai-desk.mjs trang-thai
node tools/cai-desk/cai-desk.mjs danh-dau ca-nhan --ghim --the chinh
node tools/cai-desk/cai-desk.mjs giao-dien --mo
node tools/cai-desk/cai-desk.mjs bieu-tuong ca-nhan
# Proxy riêng hợp lệ của bạn (không bắt buộc):
node tools/cai-desk/cai-desk.mjs proxy ca-nhan set http://proxy.nha-minh.local:3128 --cua-toi
node tools/cai-desk/cai-desk.mjs proxy ca-nhan xoa
node tools/cai-desk/cai-desk.mjs xoa ca-nhan --yes
```

Dữ liệu mặc định ở `~/.local/share/cai/cai-desk/` (đổi bằng `--home <thư-mục>`
hoặc biến môi trường `CAI_DESK_HOME`). Xóa hồ sơ là xóa luôn đăng nhập/dữ liệu
trình duyệt riêng của hồ sơ đó nên bắt buộc `--yes`.

Giới hạn thật: limit là số bạn tự ghi (CAI Desk không tự đọc quota từ Muse);
proxy được kiểm tra dạng địa chỉ + xác nhận của bạn, công cụ không kiểm chứng
được mục đích sử dụng — hãy chỉ dùng proxy hợp lệ của mình.
