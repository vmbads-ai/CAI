# WS1024 — Dịch đoạn ngắn không key, hết lượt tự đổi tuyến (2026-12-28)

Ethan chốt: "Gắn. Hết thì đổi" cho MyMemory (5.000 ký tự/ngày ẩn danh,
không key; lên 50.000 phải gửi email — CAI cấm gửi email/key người dùng).

## Đã làm
- Chuỗi `translateShortText` trong `product-noreg-providers.mjs`:
  1. MyMemory ẩn danh, trần nội bộ 4.000 ký tự/ngày, không `de=`/key.
  2. Apertium APy công khai không key (cặp ngôn ngữ giới hạn, không có
     cặp tiếng Việt), trần nội bộ 20.000 ký tự/ngày.
  3. OVH anonymous LLM không key (2 lượt/phút/IP/model) cho cặp còn lại
     gồm Anh–Việt, chỉ văn bản công khai/đã lọc.
- Chỉ đoạn ngắn ≤500 byte; bí mật/nội dung riêng/dài/trùng ngôn ngữ bị
  chặn trước mạng, không gửi sang tuyến nào. Hết mọi tuyến miễn phí:
  báo lời thường, không chuyển dịch vụ trả phí.
- Monitor: thẻ "Dịch đoạn ngắn" ở Trò chuyện + `POST /api/translate`
  (chỉ xem thì chặn), ghi rõ không gửi email, đừng dán bí mật.
- Catalog collector thêm mục `apertium` (ký lại ở lượt catalog kế).

## Đo thật trên máy Ethan 2026-12-28
- MyMemory không email: en|vi "Hello world" -> "Xin chào thế giới",
  quotaFinished false, responseStatus 200.
- Apertium: listPairs 133 cặp, không có `vie`; eng|spa "hello world"
  -> "hola Mundo" HTTP 200 không key.
- LibreTranslate bản hosted cần key trả phí nên không dùng làm dự phòng;
  bản cộng đồng điều khoản chưa rõ nên không gắn.
