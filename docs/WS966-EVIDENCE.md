# WS966 — Khóa 5 lỗ an toàn P0 từ đánh giá ngoài

Ethan chốt 2026-12-27 thứ tự xử lý đánh giá ngoài, mục (1) làm
trước. Phần chính đã gộp ở PR #166 (master a7f42e321): cổng Đồng ý
ở tầng máy chủ, symlink gốc, executor argv theo token, validateAllow
chỉ ALLOW rõ ràng kèm granted nhất quán, thoát chữ trang trạng
thái, isPrivateIp TEST-NET. Tái hiện trên 513f035cf trước đó đủ
6/6 lỗ; đo lại trên a7f42e321 còn các khe sau, phần việc bổ sung
này khóa nốt, không làm lại phần đã gộp:

- Schema tham số từng lệnh trong command-allowlist: node không
  -e/--eval/-p, chương trình chứa dấu / bị chặn, rm/mkdir/cat...
  đường dẫn tương đối, chuyển hướng ghi ra ngoài thư mục làm việc
  bị chặn ngay ở cổng; schema áp cả khi executor bật trực tiếp.
- Bỏ sh -c còn lại ở sandbox thử nghiệm và kiểm chứng sửa chữa
  (adaptive-problem-solving) qua runCommandChain/runCommandChainSync;
  cổng kiểm chứng dùng chung danh sách cho phép + schema.
  project-mode bỏ kiểm tiền tố chuỗi, dùng cổng theo token.
- guardPath: đích chưa tồn tại qua thư mục cha là symlink trỏ ra
  ngoài nay bị chặn bằng realpath thư mục cha (resolveWithinRoot);
  xem trước sắp xếp chặn đích lồng nhau trỏ ra ngoài ngay từ kế
  hoạch; hoàn tác kiểm đường dẫn thật của đích.
- Snapshot monitor thoát mọi dữ liệu chen vào bảng/cảnh báo;
  điều hướng trang Bắt đầu qua textContent; esc thoát đủ
  & < > " '; CSP thêm object-src 'none'.
- Mở/danh sách thư viện truyện là chỉ xem, dùng được khi chưa
  Đồng ý; nhập/xóa/đánh dấu vẫn bị chặn như ghi khác.

Test hồi quy ws966-p0-security 6/6 phủ cả 5 lỗ + isPrivateIp:
tấn công bị chặn, hành vi hợp lệ cũ giữ nguyên (mkdir/printf/cat,
chuỗi flaky || (...), Đồng ý xong sắp xếp thật). Không đổi
semantics Protected Trio/Governance, không tính năng mới.
Phần việc kế tiếp theo thứ tự: mục (2) khóa việc đa tiến
trình/nhật ký/khôi phục (PR #166 đã chạm FileLock, cần đo lại
phần còn thiếu trước khi làm tiếp).
