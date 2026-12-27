# Chạy CAI bằng Docker

Docker là cách đóng gói sẵn để chạy CAI mà không cần cài Node.js lên máy.
Bản Docker chạy phần lõi và giao diện web. Nó **không** thay app trên máy:
không có khay hệ thống, phím tắt hay micro trong Docker.

## Cần gì trước

- Một máy Linux có Docker và Docker Compose.
- Không cần khóa API, không cần thẻ. Mặc định CAI dùng lượt miễn phí hợp lệ.
  Ai muốn dùng API trả phí của chính mình thì tự gắn trong **⚙ Nâng cao**
  sau khi CAI đã chạy; khóa chỉ nằm trong phần dữ liệu trên máy của bạn,
  không nằm trong bản đóng gói Docker.

## Chạy một lệnh

Trong thư mục CAI:

```bash
docker compose up -d --build
```

Rồi mở trên chính máy đó: http://127.0.0.1:49380/bat-dau

Lần đầu máy sẽ tải và đóng gói, chờ ít phút. Các lần sau nhanh hơn.

## Dữ liệu của bạn ở đâu

CAI giữ ba phần riêng, không mất khi cập nhật hay xóa container:

- `cai-config`: cấu hình (kể cả khóa bạn tự gắn).
- `cai-data`: dữ liệu và sao lưu của CAI.
- `cai-workspace`: thư mục làm việc của bạn trong CAI.

## Dừng, cập nhật, gỡ

```bash
docker compose down            # dừng, dữ liệu vẫn nguyên
docker compose up -d --build   # cập nhật bản mới, dữ liệu vẫn nguyên
docker compose down -v         # gỡ cả dữ liệu: chỉ làm khi chắc chắn muốn xóa sạch
```

## An toàn

Cổng chỉ mở ở `127.0.0.1` của máy bạn, người ngoài mạng không vào được.
Đừng đổi thành mở ra Internet: CAI điều khiển việc trên máy, mở cổng ra
ngoài là trao quyền đó cho người lạ.

## Bản kèm OpenCode

Bản mặc định gọn, không kèm OpenCode. Bản kèm OpenCode nặng hơn:

```bash
docker compose --profile opencode up -d --build cai-opencode
```

Chỉ chạy một trong hai bản, vì cả hai dùng chung cổng 49380 và chung dữ liệu.

## Chưa build thử thật

Bản Docker này chưa được build thật trên máy có quyền Docker (tài khoản
hẹp của CAI không nằm trong nhóm docker, không có quyền quản trị), nên
chưa có kích thước image thật. Người có quyền Docker kiểm chứng một
lệnh, script tự dọn sau khi kiểm:

```bash
bash scripts/cai-docker-test.sh
```

Script build bản gọn, in kích thước, chạy cổng phụ 49381, kiểm trang
bắt đầu trả 200, người dùng không phải root, cổng chỉ ở máy này và dữ
liệu còn sau khi tạo lại container.
