# CAI — Kịch bản người thử beta kín 15 phút (Linux)

Cập nhật WS853 (2026-12-25). Đây là kịch bản **chuẩn bị sẵn** cho buổi
thử đầu tiên với 2–5 người tin cậy dùng Linux. CAI **không tự mời**
người thử, **chưa phát hành**, chưa mở repo public, chưa gắn tag:
mời ai, khi nào là quyết định của Ethan (xem
[Quyết định beta kín](QUYET-DINH-BETA-KIN.md) và
[Checklist beta kín](BETA-NOI-BO.md)).

![Ảnh thật Linux: mục Việc thường, bấm là bắt đầu trên trang Bắt đầu của CAI với các nút việc hằng ngày cho người thử beta bấm](images/19-kich-ban-beta-15-phut-linux.png)

*Ảnh thật trên Linux: mục Việc thường, bấm là bắt đầu — điểm khởi đầu của kịch bản thử 15 phút, người thử chỉ cần bấm một nút việc.*

## Nguyên tắc buổi thử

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

## Kịch bản từng phút

### Phút 0–1: Chào và nói rõ giới hạn

Người hỗ trợ nói: "Đây là bản thử kín trên Linux, chưa phát hành.
CAI miễn phí mặc định, không tự trừ tiền. Bạn chỉ dùng dữ liệu giả
công khai, không nhập mật khẩu, mã OTP hay chìa khóa. Kẹt ở đâu cứ
nói to, đó là dữ liệu quý nhất." Ghi: hệ Linux + phiên bản, máy mạnh/
yếu, người thử tự đánh giá mức quen máy tính (1–5).

### Phút 1–2: Mở CAI lần đầu

Người thử tự mở CAI theo hướng dẫn bắt đầu. Người hỗ trợ bấm giờ từ
lúc mở tới khi thấy trang Bắt đầu, không chỉ tay vào màn hình.
Quan sát: có tìm thấy chỗ mở CAI không, trang chờ khởi động có gây
lo không. Ghi thời gian và câu hỏi đầu tiên người thử đặt ra.

### Phút 2–3: Cấp quyền một lần

Người thử đọc màn hình cấp quyền và tự quyết bấm **Đồng ý** hay
**Chỉ xem, không sửa**. Hỏi: "Bạn hiểu CAI sẽ được làm gì, và thu
hồi quyền ở đâu không?" Ghi nguyên văn; đạt nếu nói đúng quyền mức
Đơn giản cấp một lần, thu hồi trong Cài đặt, dữ liệu giữ nguyên.

### Phút 3–4: Việc mẫu an toàn, bước đầu

Người thử bấm một nút việc thường rồi **Làm bước tiếp** 1–2 bước.
Quan sát: có nhận ra tiến độ từng bước không, có biết việc này chạy
trên máy, không tốn quota không. Ghi bước đang đứng và mọi do dự.

### Phút 4–5: Việc mẫu xong, đọc kết quả và bằng chứng

Người thử làm tiếp tới khi có kết quả và bằng chứng kiểm chứng.
Hỏi: "Kết quả này bạn tin được tới đâu, vì sao?" Ghi nguyên văn.
Đạt nếu người thử chỉ được kết quả + bằng chứng, không chỉ tin lời
CAI nói.

### Phút 5–6: Diễn tập hết quota

Người thử bắt đầu lại việc mẫu rồi bấm **Diễn tập hết quota**, đọc
to thông báo. Hỏi: "Bạn hiểu CAI đang chờ gì không? Bạn có lo bị
trừ tiền không?" Ghi nguyên văn. Đạt nếu nói đúng: việc đã lưu ở
bước đang làm, chờ quota hồi phục, không chuyển model trả tiền.

### Phút 6–7: Làm tiếp sau hết quota

Người thử bấm **Làm tiếp** và xác nhận việc chạy tiếp đúng chỗ, không
làm lại bước đã xong. Quan sát: có phải giải thích thêm không.
Ghi thời gian từ lúc hết quota giả lập tới khi làm tiếp được.

### Phút 7–8: Viết việc tự do bằng lời thường

Người thử tự viết một việc công khai ngắn vào ô **Giao việc tự do**
(ví dụ tóm tắt một đoạn văn công khai thành 5 gạch đầu dòng).
Người hỗ trợ không viết hộ; chỉ nhắc không dán dữ liệu riêng tư.
Ghi: có cần gợi ý cách viết việc không, viết mất bao lâu.

### Phút 8–9: Giao việc và đọc kết quả

Người thử bấm **Giao việc cho CAI**, chờ kết quả kèm bằng chứng.
Ghi thời gian chờ thật. Nếu hết quota thật: ghi nguyên văn thông
báo, chuyển sang phút 9, không chờ quota hồi. Hỏi mức tin kết quả
(1–5) và lý do.

### Phút 9–10: Tìm lại việc cũ không dấu

Người thử tìm lại việc vừa giao ở **Lịch sử việc** bằng từ thường
không dấu, mở lại kết quả. Ghi: tìm thấy trong bao lâu, có bấm nhầm
mục không. Đạt nếu mở đúng việc trong dưới 1 phút không cần gợi ý.

### Phút 10–11: Tìm trợ giúp, gồm câu không tìm thấy

Người thử tìm trợ giúp với câu "het quota", đọc mục đầu tiên. Sau đó
thử câu ngoài phạm vi "nau com ngon" để xem thông báo chưa tìm thấy
có dễ hiểu không. Ghi: có bấm nhầm mục không liên quan không, có
biết thử từ ngắn hơn hoặc bấm Cần giúp đỡ không.

### Phút 11–12: Sắp xếp thư mục thử và Hoàn tác

Người thử chọn thư mục thử giả, bấm **Xem trước kế hoạch**, đọc kế
hoạch, bấm **Xác nhận sắp xếp**, kiểm tra file, rồi bấm **Hoàn tác**
và kiểm tra file về nguyên trạng. Quan sát: có tin nút Hoàn tác
không, có sợ mất file không. Ghi thời gian và mọi do dự.

### Phút 12–13: Cần giúp đỡ

Giả lập bị kẹt: người thử bấm **Cần giúp đỡ** (hoặc Alt+S), đọc thông
báo gói báo lỗi đã che mật khẩu/chìa khóa. Hỏi: "Bạn có dám gửi gói
này cho người hỗ trợ không? Bạn lo lộ gì nhất?" Ghi nguyên văn.
Không gửi gói đi thật trong buổi thử nếu người thử chưa đồng ý.

### Phút 13–14: Dễ nhìn, dễ bấm và giọng nói (chọn một)

Người thử bật **Chữ to hơn** hoặc **Tương phản cao**, hoặc bấm
**Bấm để nói** nói một câu ngắn (micro chỉ nghe khi bấm, câu gọi
mặc định tắt). Ghi: chữ có đủ to không, giọng có nghe đúng không,
có lo bị nghe lén không.

### Phút 14–15: Chấm điểm và chốt

Người thử chấm 1–5: dễ bắt đầu, dễ hiểu thông báo lỗi/hết quota,
tin tưởng không bị trừ tiền/hỏng máy, muốn dùng lại. Hỏi câu cuối:
"Một điều duy nhất bạn muốn CAI sửa trước khi mời người tiếp theo là
gì?" Ghi nguyên văn, cảm ơn, nhắc cách gỡ CAI giữ dữ liệu và cách
liên hệ khi gặp lỗi thật.

## Sau buổi thử (người hỗ trợ làm)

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

## Mẫu phản hồi beta kín (điền cho mỗi người thử)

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
