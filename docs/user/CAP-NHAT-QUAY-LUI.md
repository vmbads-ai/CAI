# Cập nhật, quay lui, gỡ và cài lại CAI

Việc này để làm gì: lên bản mới mà không mất việc, kết quả và cài đặt của bạn.

![Ảnh thật Linux: mục Lịch sử việc trên trang Bắt đầu của CAI còn giữ việc đã giao, tìm lại bằng từ không dấu](images/15-cap-nhat-quay-lui-linux.png)

*Ảnh thật trên Linux (dữ liệu giả): sau khi cập nhật, mở mục Lịch sử việc kiểm tra việc cũ còn nguyên — còn thấy việc cũ là cập nhật đạt.*

> CAI tự kiểm tra bản mới mỗi lần mở ứng dụng (không làm bạn chờ).
> Cập nhật bằng một lệnh `npm run cai:app -- update` trong thư mục
> chương trình: chỉ kéo thẳng khi bản trên máy sạch, có file sửa dở
> hoặc bản đã lệch thì CAI dừng và báo lời thường, không ghi đè. Xem
> thêm [Ứng dụng CAI](UNG-DUNG-CAI.md). Việc, kết quả và cài đặt của
> bạn nằm ngoài thư mục chương trình nên cập nhật/quay lui/gỡ chương
> trình không tự xóa chúng.

## Trước khi cập nhật (1 phút, đừng bỏ qua)
1. Đóng trang CAI, chờ việc đang làm xong hẳn.
2. Ghi lại mã bản hiện tại để quay lui được: mở terminal trong thư mục
   chương trình CAI, gõ `git rev-parse --short HEAD` rồi ghi mã hiện ra
   (ví dụ `42112202`) vào giấy hoặc ghi chú điện thoại.
3. Sao lưu thư mục dữ liệu của bạn (thư mục **Dữ liệu của tôi** và
   **Việc của tôi**) bằng cách chép sang một chỗ khác, ví dụ USB.

## Cập nhật bản mới
1. Trong thư mục chương trình CAI, gõ `npm run cai:app -- update --check`
   để xem có bản mới không.
2. Gõ `npm run cai:app -- update`. CAI tự kiểm tra: bản sạch và kéo
   thẳng được thì cập nhật; có file bị sửa hoặc bản đã lệch thì CAI
   dừng và báo lời thường — đừng cập nhật đè, bấm **Cần giúp đỡ** hoặc
   nhờ người cài giúp.
3. Mở lại CAI, làm thử **việc mẫu** ở trang Bắt đầu. Thấy báo xong và
   lịch sử việc cũ vẫn còn là cập nhật đạt.

Ví dụ: bạn đang làm dở một báo cáo, cập nhật xong mở lại thấy báo cáo
và cài đặt giọng đọc vẫn nguyên như cũ.

## Quay lui bản trước (khi bản mới có lỗi)
1. Đóng CAI. Trong thư mục chương trình, gõ `git checkout <mã đã ghi>`
   (thay `<mã đã ghi>` bằng mã ở bước chuẩn bị, ví dụ `git checkout 42112202`).
2. Mở lại CAI, kiểm tra việc mẫu và lịch sử như trên. Dữ liệu không đổi.
3. Khi muốn lên bản mới nhất trở lại: gõ `git checkout master` rồi
   `git pull`.

## Gỡ CAI (giữ dữ liệu)
1. Ở trang Bắt đầu, mục **Gọi CAI trên máy này**, bấm **Tắt tự khởi động**
   nếu đang bật. Gỡ biểu tượng ứng dụng/tiện ích trình duyệt nếu đã cài
   (xem hướng dẫn Gọi CAI trên Linux).
2. Đóng CAI, rồi xóa **thư mục chương trình** CAI. Chỉ xóa đúng thư mục đó.
3. **Không** xóa thư mục **Dữ liệu của tôi** / **Việc của tôi** nếu bạn
   còn muốn giữ việc, kết quả và cài đặt. Muốn xóa cả dữ liệu thì xóa
   riêng hai thư mục đó sau khi đã chắc chắn, vì xóa rồi không khôi
   phục được (trừ bản sao lưu bạn tự chép).

## Cài lại
- Cài lại như lần đầu vào thư mục chương trình mới; CAI tự nhận việc,
  kết quả và cài đặt cũ còn trên máy.

## Lỗi thường gặp
- `git status` báo có file bị sửa: CAI dừng để không ghi đè. Đừng tự
  xóa/sửa file chương trình; nhờ người cài giúp hoặc bấm Cần giúp đỡ.
- "Thư mục CAI đang thuộc tài khoản khác": hãy cài vào thư mục của tài
  khoản bạn đang dùng trên máy.
- `git pull` báo lỗi mạng: kiểm tra mạng rồi thử lại; việc cũ vẫn nguyên,
  bản cũ vẫn dùng được.
- "Máy chưa có Git": cài Git một lần theo minh họa trong hướng dẫn cài
  đặt, xong mở lại CAI.
