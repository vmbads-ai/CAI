# Ứng dụng CAI: một biểu tượng, mở lên là dùng

CAI là một phần mềm duy nhất trên máy của bạn. Bạn không cần mở
terminal, không cần nhớ địa chỉ trang, không cần chạy nhiều lệnh.

![Logo CAI — biểu tượng ứng dụng thống nhất, bấm vào là mở CAI](images/cai-logo.svg)

## Mở CAI

- Bấm biểu tượng **CAI** trong danh sách ứng dụng của máy. Cửa sổ CAI
  mở ra, trang Bắt đầu hiện lên, giao việc ngay.
- Cửa sổ CAI dùng hồ sơ riêng, không đụng cookie hay đăng nhập của
  trình duyệt chính của bạn.
- Nếu CAI đang chạy sẵn, bấm biểu tượng chỉ mở lại cửa sổ, không chạy
  trùng hai bản.
- Máy có khay hệ thống thì biểu tượng CAI nhỏ ở khay cũng mở được CAI.
  Máy không có khay (ví dụ GNOME chưa cài tiện ích khay) thì cứ dùng
  biểu tượng ứng dụng như thường, không thiếu tính năng nào.
- Chưa có biểu tượng? Trong thư mục chương trình CAI, gõ một lệnh:
  `npm run cai:app -- install` rồi bấm biểu tượng CAI như trên.

## App CAI riêng, không qua trình duyệt

CAI có bản app riêng tách khỏi trình duyệt: cửa sổ của chính CAI,
biểu tượng khay riêng, đóng cửa sổ thì thu xuống khay (CAI vẫn chạy
nền), bấm biểu tượng CAI lần nữa thì hiện lại cửa sổ cũ. Nút Nói dùng
micro ngay trong app này.

- Bấm đúp file **CAI-x86_64.AppImage** trong thư mục chương trình là
  mở CAI ngay, không cần cài.
- Muốn có biểu tượng CAI trong danh sách ứng dụng của máy, chạy một
  lần: `bash tools/cai-app/tauri/install-shell.sh`
- Trong khay hệ thống, bấm biểu tượng CAI để mở lại, hoặc chọn
  **Thoát hẳn CAI** khi muốn tắt hẳn. Máy GNOME chưa có tiện ích khay
  thì cứ bấm lại biểu tượng CAI để hiện cửa sổ.

## Tự mở khi đăng nhập (tùy chọn, mặc định tắt)

Muốn CAI tự chạy nền mỗi lần bạn đăng nhập máy, gõ:
`npm run cai:app -- install --autostart`
Không muốn nữa thì gỡ như mục dưới, hoặc nhờ người cài giúp tắt.

## Tự cập nhật

- Mỗi lần mở, CAI tự kiểm tra bản mới ở nền, không làm bạn chờ.
- Có bản mới và máy đang ở bản sạch, lệnh
  `npm run cai:app -- update` kéo thẳng lên bản mới. Việc, kết quả và
  cài đặt của bạn giữ nguyên.
- Nếu có file chương trình đang sửa dở, hoặc bản trên máy đã lệch với
  bản mới, CAI **dừng lại và báo bằng lời thường**, không ghi đè, không
  ép cập nhật. Bạn bấm **Cần giúp đỡ** hoặc nhờ người cài giúp.
- Chỉ muốn xem có bản mới không, chưa cập nhật:
  `npm run cai:app -- update --check`
- Không muốn CAI tự kiểm tra khi mở: mở bằng
  `npm run cai:app -- open --no-update`.
- Quay lui bản trước khi bản mới có lỗi: xem
  [Cập nhật, quay lui, gỡ và cài lại CAI](CAP-NHAT-QUAY-LUI.md).

## Xem CAI đang thế nào

Gõ `npm run cai:app -- status` để xem CAI đang chạy hay chưa, đang ở
bản nào, biểu tượng đã cài chưa, tự mở khi đăng nhập đang bật hay tắt.

## Gỡ biểu tượng CAI (giữ dữ liệu)

Gõ `npm run cai:app -- uninstall`. Lệnh này chỉ gỡ biểu tượng ứng
dụng và tự khởi động. Việc, kết quả, cài đặt và hồ sơ cửa sổ của bạn
giữ nguyên. Muốn xóa hẳn chương trình thì xem mục Gỡ CAI trong
[Cập nhật, quay lui, gỡ và cài lại CAI](CAP-NHAT-QUAY-LUI.md).

## Lỗi thường gặp

- Bấm biểu tượng mà cửa sổ chưa hiện: chờ ít giây rồi bấm lại; CAI có
  thể đang khởi động lần đầu. Vẫn không được thì mở địa chỉ
  `http://127.0.0.1:49380/bat-dau` trên trình duyệt, hoặc bấm Cần giúp đỡ.
- Báo có file đang sửa dở khi cập nhật: đừng tự xóa file chương trình,
  nhờ người cài giúp để không mất việc đang dở.
- Biểu tượng khay không hiện: máy chưa có tiện ích khay, dùng biểu
  tượng ứng dụng CAI là đủ.
