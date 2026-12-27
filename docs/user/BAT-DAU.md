# Cửa 1 — Bắt đầu

Mới dùng CAI thì vào đây trước: mở ứng dụng, gói gọn, beta Linux, kịch bản thử 15 phút và bản Windows thử nghiệm.

Tài liệu người dùng của CAI nay gom thành 5 cửa; mục lục chung ở [README.md](README.md).

## Trong cửa này

- [CAI — Hướng dẫn bắt đầu cho người mới](#huong-dan-bat-dau)
- [Ứng dụng CAI: một biểu tượng, mở lên là dùng](#ung-dung-cai)
- [Gói CAI gọn](#goi-cai-gon)
- [CAI trên Linux — beta nội bộ](#beta-linux)
- [CAI — Gói beta kín 2 người (Linux)](#beta-kin-2-nguoi)
- [CAI — Kịch bản người thử beta kín 15 phút (Linux)](#kich-ban-beta-kin-15-phut)
- [CAI trên Windows](#cai-tren-windows)

<a id="huong-dan-bat-dau"></a>

## CAI — Hướng dẫn bắt đầu cho người mới

![Logo CAI: chữ C ôm chữ A, tia sáng vàng](images/cai-logo.svg)


CAI giúp bạn giao việc bằng lời thường hoặc giọng nói. Bản mặc định **miễn phí**,
không cần chìa khóa (key), không tự trừ tiền.

```mermaid
flowchart LR
  A[Nhận gói CAI đóng sẵn dạng file nén] --> B[Giải nén vào thư mục của bạn]
  B --> C[Cài Node.js LTS, npm đi kèm]
  C --> D[Mở CAI, đồng ý quyền một lần]
  D --> E[CAI tự thiết lập]
  E --> F[Giao việc mẫu]
  F --> G[Xem kết quả]
```

### Từ khó, nói bình dân

| Từ | Nghĩa dễ hiểu |
|---|---|
| Clone | Tải một bản sao về máy |
| Repo | Thư mục dự án trên GitHub |
| Model | Bộ não AI |
| Key | Chìa khóa kết nối |
| Quota token | Lượt dùng bộ não AI |

### Trang Bắt đầu trên Linux (ảnh thật)

![Trang Bắt đầu của CAI trên Linux: cấp quyền một lần, nút micro lớn, việc thường bấm là bắt đầu](images/bat-dau-linux.png)

Ảnh chụp thật trên Linux, không chứa dữ liệu riêng tư. Windows/macOS
sẽ có ảnh riêng khi kiểm chứng trên máy sạch từng hệ.

### 11 bước lần đầu

Mỗi bước đều có: việc này để làm gì → bạn cần làm → xong bạn sẽ thấy → nếu bị lỗi.
Trang bắt đầu trên máy hiện từng bước kèm minh họa đúng Windows/macOS/Linux.

1. **Chào bạn** — bấm Bắt đầu. Đóng giữa chừng, mở lại đi tiếp đúng chỗ.
2. **Nhận gói CAI đóng sẵn** — gói là file nén `cai-slim-<mã bản>.tar.gz`
   kèm `MANIFEST.json` và `SHA256SUMS` để kiểm tra gói nguyên vẹn.
   Đây là một trong hai cách nhận CAI hiện nay (cách còn lại: tải kho
   công khai `github.com/vmbads-ai/CAI` bằng Git). Chưa có bản "ổn định"
   (stable) để ghim. Với gói file nén, bạn không cần Git.
3. **Giải nén gói** — giải nén vào một thư mục của riêng bạn. Gói kèm
   OpenCode thì giải nén luôn phần OpenCode trong gói (giữ nguyên, không
   cắt/gọt file đó); gói không kèm thì cài OpenCode chính thức riêng đúng
   hệ máy, chỉ tải từ trang chính thức, tránh phần mềm giả.
4. **Cài Node.js và mở CAI** — cài Node.js bản LTS từ nodejs.org (npm đi
   kèm sẵn, không cài npm riêng từ nguồn lạ). Trong thư mục vừa giải nén,
   chạy `npm run cai:app`; máy chưa có npm thì chạy thẳng
   `node tools/cai-app/cai-app.mjs`. Thấy trang Bắt đầu của CAI là đúng.
5. **Cấp quyền một lần** — CAI chỉ làm trong thư mục CAI và Việc của tôi,
   không tự đọc thư mục cá nhân, không đụng mật khẩu. Thu hồi trong Cài đặt.
   Muốn kiểm soát chi tiết từng quyền: bật mức **Nâng cao** trong Cài đặt.
6. **CAI tự thiết lập** — bạn cứ chờ, đừng tắt máy. Lỗi giữa chừng CAI tự phục hồi.
7. **Kiểm tra bộ não AI miễn phí** — bấm Kiểm tra, CAI trả lời một câu ngắn.
8. **Giao việc mẫu** — bấm nút việc thường, gõ chữ, hoặc bấm nút micro lớn để nói.
9. **Xem kết quả** — mở Việc của tôi, thấy kết quả và cách kiểm chứng.
10. **Biết chỗ trợ giúp** — nút **Cần giúp đỡ** luôn ở đó.
11. **Thêm model riêng nếu muốn** — không bắt buộc, để sau cũng được.

### Nói để giao việc

Bấm nút micro lớn mới nghe, có đèn “Đang nghe…”, nói xong tự tắt.
CAI **không nghe lén thường trực**. Chữ nghe được hiện trên màn hình;
bật “CAI đọc lại” nếu muốn nghe câu trả lời. Việc rủi ro như xóa/gỡ,
CAI đọc lại để bạn xác nhận trước. Lệnh cơ bản: “dừng lại”, “hoàn tác”,
“tiến độ tới đâu”, “mở kết quả”, “tôi bị kẹt” — cố gắng chạy cả khi
hết quota hoặc mất mạng.

### Ví dụ trọn vòng

> Bạn nói: “Máy tôi chậm, kiểm tra giúp tôi.”
> CAI: “Đang kiểm tra máy, bước 2/4. Chưa sửa gì, chỉ xem trước.”
> CAI báo: “Máy chậm vì 3 phần mềm tự mở khi khởi động và ổ đĩa gần đầy.
> Tôi đề xuất tắt 2 phần mềm không cần và dọn 4 GB rác. Đã sao lưu,
> bấm Đồng ý để làm, hoặc Hoàn tác nếu đổi ý.”
> Xong: “Đã xong. Máy mở nhanh hơn, kết quả và bằng chứng ở Việc của tôi.”

Câu giao việc tốt: nói rõ muốn gì và kết quả mong đợi.
Chưa tốt: “Làm đi” — CAI sẽ hỏi lại đúng một câu ngắn.

### Thư mục của bạn

- **Mở CAI** — lối vào duy nhất
- **Việc của tôi** — việc và kết quả
- **Hướng dẫn sử dụng / Trợ giúp / Knowledge Base** — học và tự sửa lỗi
- **Dữ liệu của tôi** — cấu hình, sao lưu; cập nhật/gỡ CAI không tự xóa

### An toàn, nói ngắn

CAI không tự trừ tiền, không nạp tiền. File riêng tư không gửi cho model
nếu chưa đồng ý. Không nhập mật khẩu/OTP/chìa khóa lạ vào link lạ —
CAI không bao giờ hỏi những thứ đó qua link.

### Cách CAI nói chuyện

CAI nghe nhịp của bạn: vui, mệt, lo, bực, vội hay nói ngắn gọn, rồi đáp cùng nhịp bằng chữ và giọng nói. Mặc định ấm áp, vui vẻ, bình dân, đôi khi động viên/chia vui. Bạn chọn trong Cài đặt: Thân thiện vui vẻ, Nhẹ nhàng tình cảm, Ngắn gọn nghiêm túc hoặc Hài hước; CAI nhớ lựa chọn. CAI không giả vờ là người thật; khi có lỗi/rủi ro, CAI nói rõ và trấn an.

Giọng đọc chọn được miền Bắc/Trung/Nam, nam/nữ, tốc độ và nghe thử; CAI nhớ lựa chọn và cố hiểu tiếng Việt ba miền. Ưu tiên giọng trên máy/nguồn miễn phí hợp lệ có giấy phép; miền chưa đủ tốt thì CAI nói thật và dùng giọng gần nhất.

CAI biết chọc vui đúng lúc, bắt miếng theo ngữ cảnh; chọn Tắt/Nhẹ/Vừa và CAI nhớ. Không thích thì CAI giảm/dừng ngay. Không chọc khi bạn buồn/lo/bực, lỗi nghiêm trọng, rủi ro/tiền/sức khỏe, hay về ngoại hình/tuổi/giới/vùng miền/khuyết tật/riêng tư.

Gọi CAI ngay bằng widget/nút nổi/khay hệ thống hoặc thanh menu/phím tắt/tiện ích trình duyệt. Câu gọi Ê CAI hoặc OK CAI mặc định tắt, bật một lần trong Cài đặt, tắt/thu hồi dễ; nhận diện trên máy, đúng câu gọi mới nghe lệnh, có đèn đang nghe, tắt micro nhanh, chỉnh độ nhạy/chống nhầm/tiết kiệm pin. Âm thanh trước câu gọi không gửi, không lưu.

CAI là trợ lý làm việc thật: nhận việc, lập kế hoạch, thực thi, kiểm chứng, báo kết quả/bằng chứng trong phạm vi bạn cấp quyền — điều hành máy, driver/phần mềm, lập trình, nghiên cứu, tài liệu/file, kế hoạch/nhắc việc/lịch, tiến độ/quota/lỗi, việc dài hạn. Email/lịch/tài liệu/dịch vụ ngoài chỉ kết nối khi bạn tự chọn.

Tên mặc định là CAI, gọi Ê CAI. Bạn tự đặt/đổi tên trợ lý bất cứ lúc nào; tên hiển thị, widget và câu gọi đổi theo, không mất dữ liệu, tên kỹ thuật/repo không đổi. Gợi ý tên dễ gọi ba miền: CAI, Mít, Bắp, Sóc, Tí, Na — nói thử để kiểm tra nghe rõ không.

### Việc mẫu thật bằng model miễn phí mặc định

Việc này để làm gì: thử trọn vòng giao việc thật mà không cần chìa khóa.
Bạn cần làm: bấm **Làm việc mẫu thật** (hoặc Alt+V) ở trang Bắt đầu.
Xong bạn sẽ thấy: CAI giao một việc mẫu công khai (máy tính chậm) cho bộ não
AI miễn phí mặc định của OpenCode, kiểm chứng độc lập, rồi hiện kết quả kèm
bằng chứng và checksum. Không tự trừ tiền.
Nếu bị lỗi: hết quota thì CAI báo “Đã hết quota token. CAI tạm dừng và chờ
lượt hồi phục.” và dừng an toàn; lỗi khác bấm **Cần giúp đỡ**.

### Gọi CAI nhanh, dễ nhìn dễ bấm, chế độ nhẹ

- Nút nổi **Ê CAI** góc dưới trang Bắt đầu bấm là tới micro. Trên Linux có
  lối tắt/widget mở thẳng trang Bắt đầu, biểu tượng khay hệ thống và phím
  tắt Ctrl+Alt+C (chỉ cài khi bạn đồng ý; tự khởi động mặc định tắt).
  Windows/macOS có thiết kế tương đương, đang chờ máy sạch kiểm chứng.
- Chữ to hơn/nhỏ lại (Alt++/Alt+-), tương phản cao, nút lớn, vòng sáng rõ
  khi dùng Tab, đọc màn hình có vùng thông báo. CAI nhớ lựa chọn.
- Chế độ nhẹ cho máy yếu/pin yếu: ít làm mới, tắt hiệu ứng, một việc một lúc.
- Phím tắt: Alt+M nói, Alt+S Cần giúp đỡ, Alt+V việc mẫu.

### Tiện ích trình duyệt: bấm là gọi CAI

Việc này để làm gì: đang lướt web, bấm một biểu tượng là mở CAI ngay,
không cần tìm cửa sổ CAI.

![Minh họa 5 bước cài tiện ích CAI](images/cai-extension.svg)

Bạn cần làm: mở trang tiện ích của trình duyệt, bật Chế độ nhà phát
triển, bấm Tải tiện ích đã giải nén, chọn thư mục
`tools/cai-browser-extension`, ghim biểu tượng **Ê CAI** lên thanh
công cụ. Chi tiết từng trình duyệt ở `tools/cai-browser-extension/README.md`.

Xong bạn sẽ thấy: bấm biểu tượng là trang Bắt đầu của CAI mở ra.

Nếu bị lỗi: trang báo không kết nối được nghĩa là CAI chưa chạy trên
máy; mở CAI trước rồi bấm lại. Tiện ích không đọc trang web, không đọc
cookie, không gửi dữ liệu đi đâu — nó chỉ mở CAI trên chính máy bạn.

### Nguồn AI và tìm web miễn phí, không cần thẻ, không cần đăng ký

CAI có sẵn các nguồn miễn phí dùng ngay, không cần thẻ, không cần đăng ký,
không tự trừ tiền:

- **OpenCode Zen free**: bộ não mặc định cho việc thật.
- **Kilo anonymous** (`kilo-auto/free`): nguồn dự phòng, khoảng 200 lượt/giờ.
- **OVHcloud anonymous**: chỉ cho câu hỏi ngắn (tối đa khoảng 1.000 ký tự),
  tối đa 2 lượt/phút mỗi model; việc dài CAI tự dùng nguồn khác.
- **Tìm web Tavily không cần đăng ký**: tìm nhẹ, trần miễn phí không công bố
  nên đôi khi chạm trần; khi đó CAI gợi ý bạn tạo key Tavily miễn phí
  (1.000 lượt/tháng, không cần thẻ) hoặc dán đường dẫn nguồn. CAI không trả
  tiền thay bạn.

CAI chỉ gửi nội dung công khai hoặc đã lọc tới các nguồn này, không gửi mật
khẩu/chìa khóa hay dữ liệu riêng tư. Mỗi 6 giờ (khi bạn cho phép mạng và cập
nhật) CAI kiểm tra danh mục API miễn phí: nguồn mới chỉ được ghi nhận chờ xét
duyệt, không tự bật; nguồn đang dùng nếu đổi thành cần thẻ/trả phí sẽ tự tắt.
Bạn tắt quyền mạng trong phần quyền thì CAI không kiểm tra và không gọi các
nguồn này.

---

<a id="ung-dung-cai"></a>

## Ứng dụng CAI: một biểu tượng, mở lên là dùng

CAI là một phần mềm duy nhất trên máy của bạn. Bạn không cần mở
terminal, không cần nhớ địa chỉ trang, không cần chạy nhiều lệnh.

![Logo CAI — biểu tượng ứng dụng thống nhất, bấm vào là mở CAI](images/cai-logo.svg)

### Mở CAI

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

### App CAI riêng, không qua trình duyệt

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

### Tự mở khi đăng nhập (tùy chọn, mặc định tắt)

Muốn CAI tự chạy nền mỗi lần bạn đăng nhập máy, gõ:
`npm run cai:app -- install --autostart`
Không muốn nữa thì gỡ như mục dưới, hoặc nhờ người cài giúp tắt.

### Tự cập nhật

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
  [Cập nhật, quay lui, gỡ và cài lại CAI](CAI-DAT-VA-NANG-CAO.md#cap-nhat-quay-lui).

### Xem CAI đang thế nào

Gõ `npm run cai:app -- status` để xem CAI đang chạy hay chưa, đang ở
bản nào, biểu tượng đã cài chưa, tự mở khi đăng nhập đang bật hay tắt.

### Gỡ biểu tượng CAI (giữ dữ liệu)

Gõ `npm run cai:app -- uninstall`. Lệnh này chỉ gỡ biểu tượng ứng
dụng và tự khởi động. Việc, kết quả, cài đặt và hồ sơ cửa sổ của bạn
giữ nguyên. Muốn xóa hẳn chương trình thì xem mục Gỡ CAI trong
[Cập nhật, quay lui, gỡ và cài lại CAI](CAI-DAT-VA-NANG-CAO.md#cap-nhat-quay-lui).

### Lỗi thường gặp

- Bấm biểu tượng mà cửa sổ chưa hiện: chờ ít giây rồi bấm lại; CAI có
  thể đang khởi động lần đầu. Vẫn không được thì mở địa chỉ
  `http://127.0.0.1:49380/bat-dau` trên trình duyệt, hoặc bấm Cần giúp đỡ.
- Báo có file đang sửa dở khi cập nhật: đừng tự xóa file chương trình,
  nhờ người cài giúp để không mất việc đang dở.
- Biểu tượng khay không hiện: máy chưa có tiện ích khay, dùng biểu
  tượng ứng dụng CAI là đủ.

---

<a id="goi-cai-gon"></a>

## Gói CAI gọn

![Ảnh thật Linux: màn hình bắt đầu của CAI sau khi mở gói gọn](images/bat-dau-linux.png)

Gói cài cho người dùng cuối được làm gọn hai phần:

- **Phần CAI**: loại bỏ báo cáo cũ, bài kiểm tra và bằng chứng kỹ thuật
  không cần khi chạy. Chỉ giữ mã chạy, hướng dẫn và giấy phép.
- **Phần OpenCode**: OpenCode là một file chạy duy nhất. Không cắt/gọt
  file này — làm vậy sẽ hỏng phần nhúng bên trong và OpenCode không
  còn chạy được nữa (đã đo thật). Cách nhẹ đúng là nén file khi đóng
  gói, giải nén khi cài, giữ nguyên bản chính thức.

Hai lựa chọn khi phát hành:

1. **Gói nhẹ nhất**: chỉ có CAI, lần đầu mở sẽ tải OpenCode chính
   thức về máy. Gói tải về nhỏ nhất, nhưng cần mạng lần đầu.
2. **Gói kèm OpenCode**: tải một lần là đủ, không cần mạng để cài
   OpenCode, nhưng gói lớn hơn nhiều vì OpenCode vốn nặng.

Kích thước thật của từng gói ghi trong `MANIFEST.json` kèm gói.

### Mở CAI từ gói này

1. Giải nén `cai-slim-<mã bản>.tar.gz` vào thư mục của riêng bạn.
   Không cần Git, không cần tải kho chương trình (kho đang riêng tư).
2. Cài Node.js bản LTS từ nodejs.org; npm đi kèm sẵn trong Node.js.
3. Gói kèm OpenCode: giải nén phần OpenCode trong gói, giữ nguyên file,
   kiểm tra bằng lệnh `opencode --version`. Gói không kèm: cài OpenCode
   chính thức riêng.
4. Trong thư mục vừa giải nén, chạy `npm run cai:app` để mở CAI.
   Máy chưa có npm thì chạy thẳng `node tools/cai-app/cai-app.mjs`.
   Thêm `--help` sau lệnh để xem hướng dẫn; lệnh đó không mở máy chủ.

---

<a id="beta-linux"></a>

## CAI trên Linux — beta nội bộ

CAI làm cho Linux trước. Windows/macOS sẽ làm sau khi cần, không chặn
bạn dùng Linux ngay bây giờ.

![Ảnh thật Linux: phần đầu trang Bắt đầu của CAI sau khi bấm Đồng ý, hiện mục cấp quyền một lần và mục Nói để giao việc với nút micro lớn](images/13-beta-linux.png)

*Ảnh thật trên Linux: trang Bắt đầu sau khi cấp quyền một lần — việc thường không hỏi lại, thu hồi bằng nút Thu hồi quyền ngay tại mục cấp quyền.*

### Bạn sẽ thấy gì
- Cài CAI và giao việc mẫu đầu tiên chỉ mất ít phút, không sửa cấu hình
  tay, không cần chìa khóa (key): CAI chạy qua OpenCode với bộ não AI
  miễn phí mặc định.
- Nâng cấp bản mới có sao lưu trước; lỗi thì quay lui bản trước, việc và
  dữ liệu của bạn giữ nguyên. Gỡ cài đặt mặc định vẫn giữ dữ liệu.
- Hết quota token: CAI dừng an toàn và báo “Đã hết quota token. CAI tạm
  dừng và chờ lượt hồi phục.”, không tự trừ tiền.

### Ví dụ trọn vòng
1. Mở CAI, bấm việc mẫu “Máy tính chậm”.
2. CAI lập kế hoạch kiểm tra an toàn, bạn xem tiến độ từng bước.
3. Xong, CAI báo kết quả kèm bằng chứng; không ưng thì bấm Hoàn tác.
4. Bị kẹt ở đâu, bấm “Cần giúp đỡ”: CAI chỉ cách sửa bằng lời bình dân
   và gói báo lỗi đã che thông tin nhạy cảm.

### Giọng nói trên Linux
- Bấm micro mới nghe; gọi “Ê CAI” mặc định tắt, bạn tự bật nếu muốn.
  Lúc chờ câu gọi tốn 0 token, âm thanh trước câu gọi không gửi đi.
- Chọn giọng đọc Bắc/Trung/Nam, nam/nữ, tốc độ, nghe thử trước.
- Máy chưa có bộ đọc/nghe giọng trên máy thì CAI dùng giọng qua trình
  duyệt, không có thì hiện chữ rõ ràng. CAI nói thật chỗ này, không
  giả vờ nghe được khi chưa nghe được.

### Lỗi thường gặp
- “Thư mục CAI thuộc tài khoản khác”: cài vào thư mục của tài khoản bạn
  đang dùng; CAI không tự đổi quyền máy của bạn.
- “Chưa có Git/OpenCode”: cài một lần theo minh họa trong CAI rồi thử lại.
- Máy treo/crash: mở lại, CAI tự kiểm tra, quay lui thay đổi gây lỗi
  hoặc tiếp tục việc dở, rồi báo bình dân. Bạn không phải tự sửa.

### Đã kiểm chứng trên máy ảo Linux sạch
Cài + việc mẫu, nâng cấp/quay lui, khởi động lại và crash cứng đều đã
diễn tập trên máy ảo Debian sạch: dịch vụ tự lên lại, dữ liệu nguyên vẹn.

---

<a id="beta-kin-2-nguoi"></a>

## CAI — Gói beta kín 2 người (Linux)

![Ảnh thật Linux: trang Bắt đầu của CAI, nơi giao việc mẫu và nhập key khi cần](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (dữ liệu mẫu): trang Bắt đầu là đường chính để dùng CAI và nhập key trong beta kín.*

Beta kín **chưa mở**: gói này chuẩn bị sẵn, còn **chờ Ethan quyết mời**
ai và khi nào. Không tự mời thêm người, không phát hành công khai,
không gắn nhãn bản ổn định trong vòng beta này.

### 1. Đúng bản beta nào?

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

### 2. "6/6" và "10/10" nghĩa là gì, chưa chứng minh gì?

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

### 3. Hai hồ sơ người thử tách nhau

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

### 4. Key lưu thế nào? (nói thẳng)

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

### 5. Đồng ý trước khi dùng (đọc kỹ, đồng ý mới dùng)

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

### 6. Giao thức beta 2 người

- **Chọn/mời**: chờ Ethan quyết mời ai, khi nào — Muse không tự mời.
  Mở **2 người trước**, có người hỗ trợ trực tiếp lần cài đầu.
- **Kịch bản 15 phút**: theo
  [Kịch bản người thử beta kín 15 phút](BAT-DAU.md#kich-ban-beta-kin-15-phut)
  (mở lần đầu, việc mẫu, giao việc tự do, tìm lại việc cũ, sắp xếp +
  Hoàn tác, Cần giúp đỡ), ghi thời gian và chỗ vướng.
- **Thu phản hồi**: mẫu phản hồi cuối kịch bản 15 phút (máy/Linux,
  thời gian, chấm 1–5, một điều muốn sửa trước tiên), không kèm
  mật khẩu/OTP/key.
- **Dừng beta ngay** khi có một lỗi P0: lộ secret/key, mất/hỏng dữ
  liệu người thử, bị trừ tiền (paid), crash lặp không tự phục hồi,
  hoặc không cài được/không giao được việc. Dừng mời thêm, giữ dữ
  liệu người thử nguyên vẹn, xử lý theo
  [Sổ tay xử lý sự cố](TRO-GIUP-MOT-CUA.md#runbook-su-co); chỉ mở lại khi lỗi đã sửa,
  test hồi quy đạt trên một bản duy nhất và Ethan đồng ý.
- **Lên 5 người** chỉ khi vòng 2 người có **0 lỗi P0** và phản hồi
  đã xử lý xong phần chặn người mới.
- **Quay lui/thu hồi bản beta**: quay lui bản trước theo
  [Cập nhật và quay lui](CAI-DAT-VA-NANG-CAO.md#cap-nhat-quay-lui) (sao lưu trước, dữ
  liệu giữ nguyên); thu hồi bản beta = thu hồi quyền mời + thu hồi
  hồ sơ/key của người thử + thông báo dừng dùng bản đó.

---

<a id="kich-ban-beta-kin-15-phut"></a>

## CAI — Kịch bản người thử beta kín 15 phút (Linux)

Cập nhật WS853 (2026-12-25). Đây là kịch bản **chuẩn bị sẵn** cho buổi
thử đầu tiên với 2–5 người tin cậy dùng Linux. CAI **không tự mời**
người thử, **chưa phát hành**, chưa mở repo public, chưa gắn tag:
mời ai, khi nào là quyết định của Ethan (xem
[Quyết định beta kín](TRO-GIUP-MOT-CUA.md#quyet-dinh-beta-kin) và
[Checklist beta kín](TRO-GIUP-MOT-CUA.md#beta-noi-bo)).

![Ảnh thật Linux: mục Việc thường, bấm là bắt đầu trên trang Bắt đầu của CAI với các nút việc hằng ngày cho người thử beta bấm](images/19-kich-ban-beta-15-phut-linux.png)

*Ảnh thật trên Linux: mục Việc thường, bấm là bắt đầu — điểm khởi đầu của kịch bản thử 15 phút, người thử chỉ cần bấm một nút việc.*

### Nguyên tắc buổi thử

- **Người thử làm, người hỗ trợ quan sát.** Người hỗ trợ chỉ gợi ý khi
  người thử kẹt quá 2 phút hoặc sắp làm việc nguy hiểm; ghi lại đúng
  câu người thử nói khi vướng, không sửa lời họ.
- **Không dữ liệu riêng tư.** Chỉ dùng việc mẫu và dữ liệu công khai
  hoặc đã lọc. Không dán mật khẩu, mã OTP, chìa khóa (key), file riêng
  tư vào CAI trong buổi thử; model miễn phí có thể ghi log phía nhà
  cung cấp.
- **Không tự trừ tiền.** CAI dùng model miễn phí mặc định, không cần
  chìa khóa. Hết quota CAI dừng an toàn và báo chờ hồi phục; ghi lại
  thời điểm nếu gặp.
- **Dừng buổi thử ngay** nếu: CAI đòi mật khẩu/OTP/chìa khóa, đòi trả
  tiền, sửa/xóa file ngoài thư mục thử, hoặc người thử muốn dừng.
  Ghi lại màn hình đang đứng và bấm **Cần giúp đỡ** lấy gói báo lỗi đã
  che mật khẩu/chìa khóa trước khi đóng.
- Chuẩn bị trước: máy Linux của người thử, mạng ổn định, một thư mục
  thử riêng chứa vài file giả (ví dụ `cai-thu/` với 5–8 file .txt/.jpg
  giả), đồng hồ bấm giờ, mẫu phản hồi cuối trang này.

### Kịch bản từng phút

#### Phút 0–1: Chào và nói rõ giới hạn

Người hỗ trợ nói: "Đây là bản thử kín trên Linux, chưa phát hành.
CAI miễn phí mặc định, không tự trừ tiền. Bạn chỉ dùng dữ liệu giả
công khai, không nhập mật khẩu, mã OTP hay chìa khóa. Kẹt ở đâu cứ
nói to, đó là dữ liệu quý nhất." Ghi: hệ Linux + phiên bản, máy mạnh/
yếu, người thử tự đánh giá mức quen máy tính (1–5).

#### Phút 1–2: Mở CAI lần đầu

Người thử tự mở CAI theo hướng dẫn bắt đầu. Người hỗ trợ bấm giờ từ
lúc mở tới khi thấy trang Bắt đầu, không chỉ tay vào màn hình.
Quan sát: có tìm thấy chỗ mở CAI không, trang chờ khởi động có gây
lo không. Ghi thời gian và câu hỏi đầu tiên người thử đặt ra.

#### Phút 2–3: Cấp quyền một lần

Người thử đọc màn hình cấp quyền và tự quyết bấm **Đồng ý** hay
**Chỉ xem, không sửa**. Hỏi: "Bạn hiểu CAI sẽ được làm gì, và thu
hồi quyền ở đâu không?" Ghi nguyên văn; đạt nếu nói đúng quyền mức
Đơn giản cấp một lần, thu hồi trong Cài đặt, dữ liệu giữ nguyên.

#### Phút 3–4: Việc mẫu an toàn, bước đầu

Người thử bấm một nút việc thường rồi **Làm bước tiếp** 1–2 bước.
Quan sát: có nhận ra tiến độ từng bước không, có biết việc này chạy
trên máy, không tốn quota không. Ghi bước đang đứng và mọi do dự.

#### Phút 4–5: Việc mẫu xong, đọc kết quả và bằng chứng

Người thử làm tiếp tới khi có kết quả và bằng chứng kiểm chứng.
Hỏi: "Kết quả này bạn tin được tới đâu, vì sao?" Ghi nguyên văn.
Đạt nếu người thử chỉ được kết quả + bằng chứng, không chỉ tin lời
CAI nói.

#### Phút 5–6: Diễn tập hết quota

Người thử bắt đầu lại việc mẫu rồi bấm **Diễn tập hết quota**, đọc
to thông báo. Hỏi: "Bạn hiểu CAI đang chờ gì không? Bạn có lo bị
trừ tiền không?" Ghi nguyên văn. Đạt nếu nói đúng: việc đã lưu ở
bước đang làm, chờ quota hồi phục, không chuyển model trả tiền.

#### Phút 6–7: Làm tiếp sau hết quota

Người thử bấm **Làm tiếp** và xác nhận việc chạy tiếp đúng chỗ, không
làm lại bước đã xong. Quan sát: có phải giải thích thêm không.
Ghi thời gian từ lúc hết quota giả lập tới khi làm tiếp được.

#### Phút 7–8: Viết việc tự do bằng lời thường

Người thử tự viết một việc công khai ngắn vào ô **Giao việc tự do**
(ví dụ tóm tắt một đoạn văn công khai thành 5 gạch đầu dòng).
Người hỗ trợ không viết hộ; chỉ nhắc không dán dữ liệu riêng tư.
Ghi: có cần gợi ý cách viết việc không, viết mất bao lâu.

#### Phút 8–9: Giao việc và đọc kết quả

Người thử bấm **Giao việc cho CAI**, chờ kết quả kèm bằng chứng.
Ghi thời gian chờ thật. Nếu hết quota thật: ghi nguyên văn thông
báo, chuyển sang phút 9, không chờ quota hồi. Hỏi mức tin kết quả
(1–5) và lý do.

#### Phút 9–10: Tìm lại việc cũ không dấu

Người thử tìm lại việc vừa giao ở **Lịch sử việc** bằng từ thường
không dấu, mở lại kết quả. Ghi: tìm thấy trong bao lâu, có bấm nhầm
mục không. Đạt nếu mở đúng việc trong dưới 1 phút không cần gợi ý.

#### Phút 10–11: Tìm trợ giúp, gồm câu không tìm thấy

Người thử tìm trợ giúp với câu "het quota", đọc mục đầu tiên. Sau đó
thử câu ngoài phạm vi "nau com ngon" để xem thông báo chưa tìm thấy
có dễ hiểu không. Ghi: có bấm nhầm mục không liên quan không, có
biết thử từ ngắn hơn hoặc bấm Cần giúp đỡ không.

#### Phút 11–12: Sắp xếp thư mục thử và Hoàn tác

Người thử chọn thư mục thử giả, bấm **Xem trước kế hoạch**, đọc kế
hoạch, bấm **Xác nhận sắp xếp**, kiểm tra file, rồi bấm **Hoàn tác**
và kiểm tra file về nguyên trạng. Quan sát: có tin nút Hoàn tác
không, có sợ mất file không. Ghi thời gian và mọi do dự.

#### Phút 12–13: Cần giúp đỡ

Giả lập bị kẹt: người thử bấm **Cần giúp đỡ** (hoặc Alt+S), đọc thông
báo gói báo lỗi đã che mật khẩu/chìa khóa. Hỏi: "Bạn có dám gửi gói
này cho người hỗ trợ không? Bạn lo lộ gì nhất?" Ghi nguyên văn.
Không gửi gói đi thật trong buổi thử nếu người thử chưa đồng ý.

#### Phút 13–14: Dễ nhìn, dễ bấm và giọng nói (chọn một)

Người thử bật **Chữ to hơn** hoặc **Tương phản cao**, hoặc bấm
**Bấm để nói** nói một câu ngắn (micro chỉ nghe khi bấm, câu gọi
mặc định tắt). Ghi: chữ có đủ to không, giọng có nghe đúng không,
có lo bị nghe lén không.

#### Phút 14–15: Chấm điểm và chốt

Người thử chấm 1–5: dễ bắt đầu, dễ hiểu thông báo lỗi/hết quota,
tin tưởng không bị trừ tiền/hỏng máy, muốn dùng lại. Hỏi câu cuối:
"Một điều duy nhất bạn muốn CAI sửa trước khi mời người tiếp theo là
gì?" Ghi nguyên văn, cảm ơn, nhắc cách gỡ CAI giữ dữ liệu và cách
liên hệ khi gặp lỗi thật.

### Sau buổi thử (người hỗ trợ làm)

1. Điền mẫu phản hồi ngay trong ngày, đính kèm gói báo lỗi đã che
   riêng tư nếu có; không đính kèm mật khẩu/OTP/chìa khóa/dữ liệu
   riêng tư của người thử.
2. Phân loại vướng mắc: chặn dùng (P0), khó hiểu nhưng qua được (P1),
   góp ý (P2). P0 phải sửa và thử lại trước khi mời người tiếp theo.
3. Đối chiếu tiêu chí đạt: mở được CAI ≤3 phút, việc mẫu xong, hiểu
   hết quota không trừ tiền, tìm lại được việc cũ, Hoàn tác nguyên
   trạng, dám bấm Cần giúp đỡ. Chưa đạt tiêu chí nào ghi rõ, không
   làm tròn thành đạt.
4. Báo Ethan một gói: số người thử, thời gian cài/mở, chỗ vướng
   nguyên văn, điểm 1–5, P0/P1 cần sửa. Việc mời thêm người, gắn tag
   `stable`, mở public vẫn chờ Ethan quyết.

### Mẫu phản hồi beta kín (điền cho mỗi người thử)

1. Ngày/giờ buổi thử; người hỗ trợ:
2. Máy người thử: Linux bản nào, phiên bản, mạnh/yếu; mức quen máy
   tính tự chấm (1–5):
3. Mở CAI lần đầu mất bao lâu; vướng ở bước nào; câu hỏi đầu tiên:
4. Việc mẫu an toàn: xong/kẹt ở bước nào; kết quả có dễ hiểu không:
5. Diễn tập hết quota: người thử hiểu thế nào (nguyên văn); có lo bị
   trừ tiền không:
6. Giao việc tự do: việc đã giao (chỉ dữ liệu công khai), chờ bao
   lâu, kết quả + bằng chứng có đáng tin không:
7. Tìm lại việc cũ và tìm trợ giúp không dấu: thấy trong bao lâu;
   câu ngoài phạm vi có báo chưa tìm thấy dễ hiểu không:
8. Sắp xếp thư mục thử + Hoàn tác: file có về nguyên trạng không;
   mức tin tưởng (1–5):
9. Bấm Cần giúp đỡ: có giúp được không; lo lộ thông tin gì nhất:
10. Chữ to/tương phản/giọng nói: điều gì chưa ổn:
11. Chấm 1–5: dễ bắt đầu / dễ hiểu lỗi và hết quota / tin không bị
    trừ tiền, hỏng máy / muốn dùng lại:
12. Một điều muốn CAI sửa trước tiên (nguyên văn):
13. Lỗi gặp phải (nếu có): màn hình đang đứng, thông báo nguyên văn,
    đã bấm Cần giúp đỡ chưa, gói báo lỗi đã che riêng tư đính kèm chưa:
14. Phân loại của người hỗ trợ: P0 chặn dùng / P1 khó hiểu / P2 góp ý;
    việc sửa đề xuất:

---

<a id="cai-tren-windows"></a>

## CAI trên Windows

CAI đã được kiểm chứng trên máy ảo Windows 11 sạch: cài OpenCode,
Git và Node chính thức, giao việc mẫu và việc tự do bằng bộ não AI
miễn phí mặc định (không cần chìa khóa), nâng cấp/quay lui/gỡ giữ
dữ liệu, tắt máy cứng rồi mở lại vẫn nguyên việc.

![Màn hình Bắt đầu của CAI trên Windows](images/bat-dau-windows.png)

### Cài đặt từng bước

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

### Dữ liệu của bạn ở đâu trên Windows

- Chương trình và việc của bạn: thư mục `CAI` trong
  `AppData\Local` của tài khoản bạn (mở nhanh: gõ `%LOCALAPPDATA%`
  vào thanh địa chỉ của File Explorer).
- Cài đặt: thư mục `CAI` trong `AppData\Roaming`
  (gõ `%APPDATA%`).
- Nâng cấp chỉ đổi chương trình, có sao lưu trước; lỗi thì quay
  lui bản trước. Gỡ cài đặt mặc định vẫn giữ việc, kết quả và cài
  đặt của bạn. Xóa cả dữ liệu là lựa chọn riêng, CAI hỏi xác nhận
  rõ mới làm.

### Lỗi thường gặp trên Windows

- Gõ `npm` bị báo "running scripts is disabled": dùng `npm.cmd`
  thay cho `npm`, hoặc mở lại PowerShell sau khi cài Node.
- Cài xong gõ lệnh chưa nhận: đóng cửa sổ PowerShell cũ, mở cửa
  sổ mới. Máy chỉ nhận lệnh mới ở cửa sổ mở sau khi cài.
- Máy tắt cứng/mất điện: mở lại máy, đăng nhập như thường. CAI tự
  kiểm tra, việc và lịch sử còn nguyên, rồi báo bình dân. Bạn
  không phải tự sửa.
- Bị kẹt ở đâu: bấm "Cần giúp đỡ" trong CAI để xem cách sửa bằng
  lời bình dân và gói báo lỗi đã che thông tin nhạy cảm.

### Đã kiểm chứng thật trên máy ảo Windows

Ngày 25/12/2026, trên Windows 11 Enterprise Evaluation (bản dùng
thử 90 ngày của Microsoft, máy ảo 2 CPU/4 GB): OpenCode Desktop
2.6.7 + OpenCode CLI 2.6.5, Git 2.56.1, Node 26.15.1 cài bằng
winget chính thức; việc mẫu và việc tự do xong có kiểm chứng bằng
model miễn phí không chìa khóa; lịch sử tìm bằng chữ không dấu;
nâng cấp/quay lui/gỡ/cài lại giữ dữ liệu; tắt cứng máy ảo rồi mở
lại, CAI tự lên và dữ liệu nguyên vẹn. Phần chưa kiểm chứng:
người dùng thật bấm trên máy Windows thật và tải CAI từ kho công
khai (kho còn riêng tư).
