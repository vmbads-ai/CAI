# Đóng góp cho CAI

CAI là hệ điều phối AI chạy trên máy người dùng, giấy phép PolyForm Noncommercial 1.0.0
(xem `LICENSE`): dùng phi thương mại được phép; dùng thương mại cần xin phép riêng của chủ dự án.

## Cách đóng góp
1. Mở issue mô tả vấn đề/đề xuất trước khi làm thay đổi lớn.
2. Tạo nhánh `cai/<ten-ngan>` từ `master`, thay đổi nhỏ và tập trung một mục đích.
3. Chạy `npm test` (Node 18 và Node 26 nếu có thể) trước khi mở pull request.
4. Không commit khóa API, token, mật khẩu, file `.env` thật hay dữ liệu cá nhân.
   Chỉ dùng dịch vụ miễn phí/thử nghiệm hợp lệ; không thêm đường trả phí tự động.
5. Tài liệu cho người dùng viết bằng tiếng Việt đơn giản, chữ phổ thông.

## Rào chắn
- Không sửa ngữ nghĩa Protected Trio (`lock.js`/`wal.js`/`TASK-LEDGER.json`) hay cơ chế
  quản trị/phê duyệt nếu chưa có quyết định riêng của chủ dự án.
- Báo lỗi bảo mật theo `SECURITY.md`, không mở issue công khai kèm chi tiết khai thác.
