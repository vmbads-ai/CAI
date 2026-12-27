# CAI ChatGPT → OpenCode bridge (lightweight)

Chrome Extension Manifest V3 tối giản để gửi Work Order từ ChatGPT Web sang
OpenCode server chạy localhost sẵn có. Không Electron, không AI agent trung
gian, không daemon mới, không polling/SSE khi idle.

## Cài đặt

1. Mở `chrome://extensions`, bật Developer mode, chọn **Load unpacked** và
   trỏ tới thư mục `extensions/chatgpt-opencode/` trong repo.
2. Mở Options của extension: đặt Server URL (mặc định
   `http://127.0.0.1:49374` — cổng service hiện tại; xem bằng
   `opencode service status`) và thư mục project
   (`/home/user/linux-setup`).
3. Xác thực: trên máy này chạy `opencode api post /api/pair` (CLI đã xác thực)
   để lấy pairing code, dán vào Options và bấm **Redeem pairing code**, rồi
   **Lưu**. Token chỉ nằm trong `chrome.storage.local` của máy này — không có
   trong source/log. Nếu redeem bị server từ chối, lỗi sẽ hiện rõ
   (`AUTH_REQUIRED`); không gửi Work Order khi chưa xác thực.

## Sử dụng

- Trên ChatGPT Web, nút **OpenCode** (góc dưới-phải) mở panel: Work ID tự
  nhận diện từ nội dung (hoặc sửa tay), nội dung lấy từ vùng chọn/ô soạn.
  Owner kiểm tra rồi bấm **Gửi tới OpenCode** — không tự gửi, không tự phê
  duyệt quyền, không commit/push.
- **Kiểm tra trạng thái / Lấy kết quả** gọi API theo nhu cầu (không polling):
  trạng thái session qua `/api/session/active`, kết quả là message assistant
  mới nhất.
- Chống gửi trùng: cùng Work ID + cùng nội dung bị chặn ở extension; message
  ID xác định `msg_<sha>` giúp server idempotent khi retry. Cùng Work ID
  khác nội dung bị từ chối (`WORK_ID_CONFLICT`).

## Giới hạn

- Chỉ kết nối loopback (127.0.0.1/localhost) tới OpenCode server sẵn có;
  không khởi chạy server trùng, không bind 0.0.0.0.
- Chiều về OpenCode → ChatGPT vẫn dùng SHORT HANDOFF qua clipboard hiện tại
  (`--short-only`, prefix `report:`) do người dùng dán tay.
- Service worker là event-driven của MV3: không chạy nền khi idle.

## Kiểm thử trong repo

```bash
node --test extensions/chatgpt-opencode/background.test.mjs
```
