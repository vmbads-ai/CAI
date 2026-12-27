# CAI trên Windows

CAI đã được kiểm chứng trên máy ảo Windows 11 sạch: cài OpenCode,
Git và Node chính thức, giao việc mẫu và việc tự do bằng bộ não AI
miễn phí mặc định (không cần chìa khóa), nâng cấp/quay lui/gỡ giữ
dữ liệu, tắt máy cứng rồi mở lại vẫn nguyên việc.

![Màn hình Bắt đầu của CAI trên Windows](images/bat-dau-windows.png)

## Cài đặt từng bước

1. Việc này để làm gì: chuẩn bị "nhà" cho CAI chạy.
   Bạn làm: cài OpenCode Desktop từ trang chính thức opencode.ai
   (hoặc mở PowerShell gõ `winget install Anomaly.OpenCode.Desktop`),
   cài Git từ git-scm.com và Node.js bản LTS từ nodejs.org.
   Bạn sẽ thấy: mở được OpenCode, thấy ô gõ câu lệnh.
   Nếu lỗi: Windows cảnh báo phần mềm lạ thì chỉ tải từ đúng trang
   chính thức trên; cài xong hãy đóng và mở lại PowerShell để máy
   nhận lệnh mới.

2. Việc này để làm gì: lấy một bản sao CAI về máy (clone).
   Bạn làm: làm theo câu lệnh CAI hướng dẫn trong OpenCode.
   Bạn sẽ thấy: CAI tải về và hiện tiến độ.
   Nếu lỗi: kho CAI hiện còn riêng tư (private) nên người ngoài
   chưa tải được; đây là việc của chủ dự án, bạn không phải tự sửa.
   Khi kho mở, bước này chạy như hướng dẫn.

3. Việc này để làm gì: cho phép CAI làm việc giúp bạn một lần.
   Bạn làm: đọc màn hình "Cho phép CAI làm việc giúp bạn?" rồi bấm
   "Đồng ý" (hoặc "Chỉ xem, không sửa" nếu chưa muốn).
   Bạn sẽ thấy: CAI nhớ lựa chọn, không hỏi lại việc thường.
   Nếu lỗi: bấm nhầm thì vào Cài đặt thu hồi lại được.

4. Việc này để làm gì: thử việc đầu tiên.
   Bạn làm: bấm việc mẫu, hoặc gõ việc của bạn bằng tiếng Việt
   không dấu cũng được.
   Bạn sẽ thấy: CAI hiện đang làm bước nào, xong báo kết quả kèm
   cách kiểm chứng, và lưu vào lịch sử để tìm lại.
   Nếu lỗi: hết quota miễn phí thì CAI báo chờ lượt hồi phục,
   không tự trừ tiền; việc của bạn được lưu để làm tiếp.

## Dữ liệu của bạn ở đâu trên Windows

- Chương trình và việc của bạn: thư mục `CAI` trong
  `AppData\Local` của tài khoản bạn (mở nhanh: gõ `%LOCALAPPDATA%`
  vào thanh địa chỉ của File Explorer).
- Cài đặt: thư mục `CAI` trong `AppData\Roaming`
  (gõ `%APPDATA%`).
- Nâng cấp chỉ đổi chương trình, có sao lưu trước; lỗi thì quay
  lui bản trước. Gỡ cài đặt mặc định vẫn giữ việc, kết quả và cài
  đặt của bạn. Xóa cả dữ liệu là lựa chọn riêng, CAI hỏi xác nhận
  rõ mới làm.

## Lỗi thường gặp trên Windows

- Gõ `npm` bị báo "running scripts is disabled": dùng `npm.cmd`
  thay cho `npm`, hoặc mở lại PowerShell sau khi cài Node.
- Cài xong gõ lệnh chưa nhận: đóng cửa sổ PowerShell cũ, mở cửa
  sổ mới. Máy chỉ nhận lệnh mới ở cửa sổ mở sau khi cài.
- Máy tắt cứng/mất điện: mở lại máy, đăng nhập như thường. CAI tự
  kiểm tra, việc và lịch sử còn nguyên, rồi báo bình dân. Bạn
  không phải tự sửa.
- Bị kẹt ở đâu: bấm "Cần giúp đỡ" trong CAI để xem cách sửa bằng
  lời bình dân và gói báo lỗi đã che thông tin nhạy cảm.

## Đã kiểm chứng thật trên máy ảo Windows

Ngày 25/12/2026, trên Windows 11 Enterprise Evaluation (bản dùng
thử 90 ngày của Microsoft, máy ảo 2 CPU/4 GB): OpenCode Desktop
2.6.7 + OpenCode CLI 2.6.5, Git 2.56.1, Node 26.15.1 cài bằng
winget chính thức; việc mẫu và việc tự do xong có kiểm chứng bằng
model miễn phí không chìa khóa; lịch sử tìm bằng chữ không dấu;
nâng cấp/quay lui/gỡ/cài lại giữ dữ liệu; tắt cứng máy ảo rồi mở
lại, CAI tự lên và dữ liệu nguyên vẹn. Phần chưa kiểm chứng:
người dùng thật bấm trên máy Windows thật và tải CAI từ kho công
khai (kho còn riêng tư).
