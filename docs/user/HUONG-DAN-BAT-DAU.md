# CAI — Hướng dẫn bắt đầu cho người mới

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

## Từ khó, nói bình dân

| Từ | Nghĩa dễ hiểu |
|---|---|
| Clone | Tải một bản sao về máy |
| Repo | Thư mục dự án trên GitHub |
| Model | Bộ não AI |
| Key | Chìa khóa kết nối |
| Quota token | Lượt dùng bộ não AI |

## Trang Bắt đầu trên Linux (ảnh thật)

![Trang Bắt đầu của CAI trên Linux: cấp quyền một lần, nút micro lớn, việc thường bấm là bắt đầu](images/bat-dau-linux.png)

Ảnh chụp thật trên Linux, không chứa dữ liệu riêng tư. Windows/macOS
sẽ có ảnh riêng khi kiểm chứng trên máy sạch từng hệ.

## 11 bước lần đầu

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

## Nói để giao việc

Bấm nút micro lớn mới nghe, có đèn “Đang nghe…”, nói xong tự tắt.
CAI **không nghe lén thường trực**. Chữ nghe được hiện trên màn hình;
bật “CAI đọc lại” nếu muốn nghe câu trả lời. Việc rủi ro như xóa/gỡ,
CAI đọc lại để bạn xác nhận trước. Lệnh cơ bản: “dừng lại”, “hoàn tác”,
“tiến độ tới đâu”, “mở kết quả”, “tôi bị kẹt” — cố gắng chạy cả khi
hết quota hoặc mất mạng.

## Ví dụ trọn vòng

> Bạn nói: “Máy tôi chậm, kiểm tra giúp tôi.”
> CAI: “Đang kiểm tra máy, bước 2/4. Chưa sửa gì, chỉ xem trước.”
> CAI báo: “Máy chậm vì 3 phần mềm tự mở khi khởi động và ổ đĩa gần đầy.
> Tôi đề xuất tắt 2 phần mềm không cần và dọn 4 GB rác. Đã sao lưu,
> bấm Đồng ý để làm, hoặc Hoàn tác nếu đổi ý.”
> Xong: “Đã xong. Máy mở nhanh hơn, kết quả và bằng chứng ở Việc của tôi.”

Câu giao việc tốt: nói rõ muốn gì và kết quả mong đợi.
Chưa tốt: “Làm đi” — CAI sẽ hỏi lại đúng một câu ngắn.

## Thư mục của bạn

- **Mở CAI** — lối vào duy nhất
- **Việc của tôi** — việc và kết quả
- **Hướng dẫn sử dụng / Trợ giúp / Knowledge Base** — học và tự sửa lỗi
- **Dữ liệu của tôi** — cấu hình, sao lưu; cập nhật/gỡ CAI không tự xóa

## An toàn, nói ngắn

CAI không tự trừ tiền, không nạp tiền. File riêng tư không gửi cho model
nếu chưa đồng ý. Không nhập mật khẩu/OTP/chìa khóa lạ vào link lạ —
CAI không bao giờ hỏi những thứ đó qua link.

## Cách CAI nói chuyện

CAI nghe nhịp của bạn: vui, mệt, lo, bực, vội hay nói ngắn gọn, rồi đáp cùng nhịp bằng chữ và giọng nói. Mặc định ấm áp, vui vẻ, bình dân, đôi khi động viên/chia vui. Bạn chọn trong Cài đặt: Thân thiện vui vẻ, Nhẹ nhàng tình cảm, Ngắn gọn nghiêm túc hoặc Hài hước; CAI nhớ lựa chọn. CAI không giả vờ là người thật; khi có lỗi/rủi ro, CAI nói rõ và trấn an.

Giọng đọc chọn được miền Bắc/Trung/Nam, nam/nữ, tốc độ và nghe thử; CAI nhớ lựa chọn và cố hiểu tiếng Việt ba miền. Ưu tiên giọng trên máy/nguồn miễn phí hợp lệ có giấy phép; miền chưa đủ tốt thì CAI nói thật và dùng giọng gần nhất.

CAI biết chọc vui đúng lúc, bắt miếng theo ngữ cảnh; chọn Tắt/Nhẹ/Vừa và CAI nhớ. Không thích thì CAI giảm/dừng ngay. Không chọc khi bạn buồn/lo/bực, lỗi nghiêm trọng, rủi ro/tiền/sức khỏe, hay về ngoại hình/tuổi/giới/vùng miền/khuyết tật/riêng tư.

Gọi CAI ngay bằng widget/nút nổi/khay hệ thống hoặc thanh menu/phím tắt/tiện ích trình duyệt. Câu gọi Ê CAI hoặc OK CAI mặc định tắt, bật một lần trong Cài đặt, tắt/thu hồi dễ; nhận diện trên máy, đúng câu gọi mới nghe lệnh, có đèn đang nghe, tắt micro nhanh, chỉnh độ nhạy/chống nhầm/tiết kiệm pin. Âm thanh trước câu gọi không gửi, không lưu.

CAI là trợ lý làm việc thật: nhận việc, lập kế hoạch, thực thi, kiểm chứng, báo kết quả/bằng chứng trong phạm vi bạn cấp quyền — điều hành máy, driver/phần mềm, lập trình, nghiên cứu, tài liệu/file, kế hoạch/nhắc việc/lịch, tiến độ/quota/lỗi, việc dài hạn. Email/lịch/tài liệu/dịch vụ ngoài chỉ kết nối khi bạn tự chọn.

Tên mặc định là CAI, gọi Ê CAI. Bạn tự đặt/đổi tên trợ lý bất cứ lúc nào; tên hiển thị, widget và câu gọi đổi theo, không mất dữ liệu, tên kỹ thuật/repo không đổi. Gợi ý tên dễ gọi ba miền: CAI, Mít, Bắp, Sóc, Tí, Na — nói thử để kiểm tra nghe rõ không.

## Việc mẫu thật bằng model miễn phí mặc định

Việc này để làm gì: thử trọn vòng giao việc thật mà không cần chìa khóa.
Bạn cần làm: bấm **Làm việc mẫu thật** (hoặc Alt+V) ở trang Bắt đầu.
Xong bạn sẽ thấy: CAI giao một việc mẫu công khai (máy tính chậm) cho bộ não
AI miễn phí mặc định của OpenCode, kiểm chứng độc lập, rồi hiện kết quả kèm
bằng chứng và checksum. Không tự trừ tiền.
Nếu bị lỗi: hết quota thì CAI báo “Đã hết quota token. CAI tạm dừng và chờ
lượt hồi phục.” và dừng an toàn; lỗi khác bấm **Cần giúp đỡ**.

## Gọi CAI nhanh, dễ nhìn dễ bấm, chế độ nhẹ

- Nút nổi **Ê CAI** góc dưới trang Bắt đầu bấm là tới micro. Trên Linux có
  lối tắt/widget mở thẳng trang Bắt đầu, biểu tượng khay hệ thống và phím
  tắt Ctrl+Alt+C (chỉ cài khi bạn đồng ý; tự khởi động mặc định tắt).
  Windows/macOS có thiết kế tương đương, đang chờ máy sạch kiểm chứng.
- Chữ to hơn/nhỏ lại (Alt++/Alt+-), tương phản cao, nút lớn, vòng sáng rõ
  khi dùng Tab, đọc màn hình có vùng thông báo. CAI nhớ lựa chọn.
- Chế độ nhẹ cho máy yếu/pin yếu: ít làm mới, tắt hiệu ứng, một việc một lúc.
- Phím tắt: Alt+M nói, Alt+S Cần giúp đỡ, Alt+V việc mẫu.

## Tiện ích trình duyệt: bấm là gọi CAI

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

## Nguồn AI và tìm web miễn phí, không cần thẻ, không cần đăng ký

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
