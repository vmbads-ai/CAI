# CAI — Gói beta kín 2 người (Linux)

![Ảnh thật Linux: trang Bắt đầu của CAI, nơi giao việc mẫu và nhập key khi cần](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu): trang Bắt đầu là đường chính để dùng CAI và nhập key trong beta kín.*

Beta kín **chưa mở**: gói này chuẩn bị sẵn, còn **chờ Ethan quyết mời**
ai và khi nào. Không tự mời thêm người, không phát hành công khai,
không gắn nhãn bản ổn định trong vòng beta này.

## 1. Đúng bản beta nào?

- Bản beta được định danh bằng **mã commit đầy đủ 40 ký tự** (hash)
  của nhánh chính `master` tại thời điểm mời. Ethan/Muse ghi mã này
  trong thư mời; không có mã thì chưa phải bản beta chính thức.
- Người thử kiểm tra đúng bản trước khi dùng, trong thư mục CAI:

```sh
git rev-parse HEAD
git status --porcelain
```

  Dòng đầu phải khớp **từng ký tự** với mã trong thư mời, lệnh thứ hai
  phải không in ra gì (cây sạch, không sửa tay). Lệch mã hoặc cây bẩn:
  dừng, báo lại, không dùng tiếp để tránh đo nhầm bản.
- Bằng chứng kiểm tra (smoke P0) chạy trên đúng cây mã của bản beta:
  test đích P0 hiện có (cổng beta Linux, 10 việc hằng ngày, vòng đời
  cài/nâng cấp/quay lui/gỡ, tin cậy/sao lưu, nhập key, gói P0 một head,
  máy ảo sạch, hồ sơ/key WS869). Số đo và lệnh chạy ghi trong
  `docs/WS869-EVIDENCE.md`.

## 2. "6/6" và "10/10" nghĩa là gì, chưa chứng minh gì?

Cổng beta Linux **6/6** (đo trên máy ảo Debian 13 sạch, 2 CPU / 2 GB
RAM / đĩa 8 GB, cộng số đo trên máy thật của Ethan cho phần chạy test):

1. Tự cài + việc mẫu đầu tiên ≤15 phút, không sửa cấu hình tay
   (đo thật trong máy ảo: 0,11 phút, việc mẫu xong có kiểm chứng).
2. ≥80% việc mẫu thật xong có kiểm chứng độc lập.
3. Người dùng can thiệp ≤1 lần cho mỗi việc thường.
4. Không rò secret trong test canary (key giả không lọt log/báo cáo/
   gói chẩn đoán/bản sao lưu).
5. Lỗi thường gặp có thông báo bình dân và đường tiếp tục.
6. Nâng cấp/quay lui trên Linux cách ly đạt, dữ liệu nguyên vẹn.

Bộ **10/10 việc hằng ngày**: tóm tắt 5 gạch, soạn thư mời họp (nói rõ
thiếu ngày), tính chi tiêu, dịch Anh→Việt giữ số/tên riêng, sắp xếp
danh sách file, kế hoạch tuần không trùng giờ, so sánh 2 lựa chọn bằng
bảng, sửa lỗi code mẫu, viết lại bình dân, việc thiếu thông tin thì
hỏi đúng 1 câu. Cổng đạt khi ≥8/10 việc xong có kiểm chứng và tìm lại
được ≥9/10 sau khởi động lại; số đo đã verified là 10/10.

Chưa chứng minh, không nói quá:

- **Clone qua mạng** bằng tài khoản người ngoài chưa đo (kho mã đang
  riêng tư; máy ảo dùng gói bundle nội bộ). Đường mời/clone thật phải
  đo khi Ethan chốt cách mời.
- **Giọng người thật** ba miền Bắc/Trung/Nam, micro thật, phòng ồn
  thật chưa đo; máy ảo chưa có bộ nghe/đọc giọng gốc (native).
- Người thử thật chưa dùng; thời gian cài/vướng mắc trên máy lạ,
  bản phân phối Linux khác (Ubuntu/Fedora/Arch) chưa đo đủ ma trận.
- Windows/macOS chưa tuyên bố đạt trong beta Linux này.

## 3. Hai hồ sơ người thử tách nhau

- Mỗi người thử dùng **tài khoản riêng** trên máy của họ (hoặc thư mục
  nhà riêng) và một **hồ sơ riêng** trong CAI: dữ liệu, key và lịch sử
  nằm trong thư mục hồ sơ riêng (quyền 0700), tách hẳn khỏi hồ sơ của
  người thử kia và khỏi dữ liệu của Ethan. Không dùng chung key,
  không mượn tài khoản của nhau.
- Hồ sơ này không đọc được dữ liệu/key/lịch sử của hồ sơ khác (đã có
  test file thật: hồ sơ A bị chặn khi chạm hồ sơ B).
- **Thu hồi hồ sơ**: chặn dùng ngay và xóa key trong hồ sơ; dữ liệu
  giữ lại để người thử xuất/xóa theo quyền của họ.
- **Xóa hồ sơ**: phải xác nhận đúng tên hồ sơ, xóa hẳn dữ liệu/key/
  lịch sử của đúng hồ sơ đó, không đụng hồ sơ còn lại (đã có test).
- Hết beta hoặc dừng beta: thu hồi quyền mời, người thử xóa hồ sơ/key
  trên máy họ và thu hồi key trên trang nhà cung cấp.

## 4. Key lưu thế nào? (nói thẳng)

- Đường chính nhập key cho người thử là **form trên trang Bắt đầu**
  của CAI (chạy trên máy người thử, địa chỉ nội bộ loopback): ô ẩn
  chữ, dán mỗi key vào đúng ô, bấm Lưu một lần. Key không qua
  clipboard của CAI, không vào log/chat/gói chẩn đoán/bản sao lưu.
- Hộp thoại desktop (GNOME/yad) là **thử nghiệm/chưa kiểm chứng**
  trọn vòng trên máy người thử; nếu hộp thoại không hiện hoặc lỗi,
  dùng form trang Bắt đầu — đó là đường dự phòng chính thức của beta.
- Key lưu **plain trong file riêng quyền 0600** (chỉ tài khoản của
  bạn đọc), **chưa mã hóa** bằng keyring hệ thống. Lý do chấp nhận
  trong beta kín: keyring không có trên mọi Linux/máy ảo/headless và
  khóa keyring có thể làm CAI không đọc được key sau khởi động lại.
  Giới hạn phải hiểu: ai vào được tài khoản của bạn (hoặc quyền root)
  thì đọc được key — hãy khóa màn hình, dùng tài khoản riêng, chỉ
  dùng key miễn phí/thử nghiệm không có phương thức thanh toán.
- Nhập nhiều key là **nguyên tử** (all-or-nothing): trùng key, ô lạ,
  key hỏng hoặc ghi lỗi giữa chừng thì không lưu dở dang — quay lại
  trạng thái cũ toàn bộ (đã có test rollback file thật).
- **Xóa key** khỏi máy, **thu hồi key** (xóa + chặn dùng lại ngay,
  kể cả khi file key bị chép lại) và **đổi key** (rotate, ghi nguyên
  tử key mới) đều có sẵn; nghi key lộ thì thu hồi thêm trên trang
  nhà cung cấp ngay, key đã lộ coi như mất.

## 5. Đồng ý trước khi dùng (đọc kỹ, đồng ý mới dùng)

- **Gửi dữ liệu ra ngoài (egress)**: CAI chạy trên máy bạn. Khi bạn
  giao việc cho model online (mặc định là model miễn phí qua
  OpenCode), nội dung việc bạn giao được gửi tới nhà cung cấp model
  đó để xử lý — chỉ gửi khi bạn đồng ý (opt-in) lần đầu và bạn giao
  việc. Việc nhạy cảm/riêng tư: đừng giao cho model miễn phí (nhà
  cung cấp có thể ghi log phía họ). Cổng ZERO-PAYMENT chặn đường trả
  phí/tự nạp tiền; hết quota CAI dừng an toàn, không tự trừ tiền.
- **Số liệu (telemetry)**: mặc định chỉ nằm trên máy bạn, tắt gửi.
  Chỉ khi bạn tự bật mới gửi số liệu ẩn danh trong danh sách trường
  cho phép (loại sự kiện, thời gian, kết quả, mã lỗi) — không nội
  dung việc, không file, không mật khẩu/key. Tắt/thu hồi bất cứ lúc
  nào, dữ liệu không bị xóa.
- **Gói chẩn đoán** ("Cần giúp đỡ"): tự che mật khẩu/key trước khi
  xuất; bạn xem trước rồi mới gửi. Thấy key thật trong gói thì không
  gửi, báo ngay theo sổ tay sự cố. Không gửi mật khẩu/OTP/key kèm
  phản hồi.
- **Giấy phép**: CAI dùng giấy phép **PolyForm Noncommercial 1.0.0** —
  dùng miễn phí cho mục đích phi thương mại; dùng vào kinh doanh/
  thương mại phải xin phép Ethan bằng văn bản. Bản quyền thuộc Ethan.
- Bạn có thể dừng thử bất cứ lúc nào: thu hồi quyền, xóa hồ sơ/key
  trên máy bạn; dữ liệu của bạn là của bạn.

## 6. Giao thức beta 2 người

- **Chọn/mời**: chờ Ethan quyết mời ai, khi nào — Muse không tự mời.
  Mở **2 người trước**, có người hỗ trợ trực tiếp lần cài đầu.
- **Kịch bản 15 phút**: theo
  [Kịch bản người thử beta kín 15 phút](KICH-BAN-BETA-KIN-15-PHUT.md)
  (mở lần đầu, việc mẫu, giao việc tự do, tìm lại việc cũ, sắp xếp +
  Hoàn tác, Cần giúp đỡ), ghi thời gian và chỗ vướng.
- **Thu phản hồi**: mẫu phản hồi cuối kịch bản 15 phút (máy/Linux,
  thời gian, chấm 1–5, một điều muốn sửa trước tiên), không kèm
  mật khẩu/OTP/key.
- **Dừng beta ngay** khi có một lỗi P0: lộ secret/key, mất/hỏng dữ
  liệu người thử, bị trừ tiền (paid), crash lặp không tự phục hồi,
  hoặc không cài được/không giao được việc. Dừng mời thêm, giữ dữ
  liệu người thử nguyên vẹn, xử lý theo
  [Sổ tay xử lý sự cố](RUNBOOK-SU-CO.md); chỉ mở lại khi lỗi đã sửa,
  test hồi quy đạt trên một bản duy nhất và Ethan đồng ý.
- **Lên 5 người** chỉ khi vòng 2 người có **0 lỗi P0** và phản hồi
  đã xử lý xong phần chặn người mới.
- **Quay lui/thu hồi bản beta**: quay lui bản trước theo
  [Cập nhật và quay lui](CAP-NHAT-QUAY-LUI.md) (sao lưu trước, dữ
  liệu giữ nguyên); thu hồi bản beta = thu hồi quyền mời + thu hồi
  hồ sơ/key của người thử + thông báo dừng dùng bản đó.
