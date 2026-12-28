# WS1027 — VLM Run OCR ẩn danh dự phòng tài liệu công khai (2026-12-28)

Ethan chốt: "thêm" VLM Run OCR (100 lượt/ngày/IP ẩn danh, không
key) làm dự phòng sau OCR trên máy, chỉ tài liệu công khai,
không model (paid)/(API key), không gửi riêng tư.

## Đã làm
- `vlmRunOcr` trong `product-noreg-providers.mjs`: allowlist duy
  nhất `paddlepaddle/paddleocr-vl-1.8` (chính) +
  `vlm-run/ocr:auto` (dự phòng lỗi máy chủ 5xx/404; 429 hết
  lượt dừng ngay). `Authorization: Bearer vlmrun` ẩn danh,
  User-Agent thật, trần nội bộ 8/phút + 80/ngày (80% của
  10/phút + 100/ngày/IP), file ≤10 MB, PDF ≤20 trang/lượt.
  Chưa đồng ý / không phải tài liệu công khai / model ngoài
  allowlist / định dạng lạ / file quá lớn: chặn trước mạng.
  Hết lượt: báo lời thường, không paid fallback.
- `ocrFileSmart` trong `product-ocr.mjs`: OCR trên máy
  (LiteParse + OCRia) trước; chỉ khi trên máy chưa đọc được VÀ
  người dùng tick đồng ý tài liệu công khai mới gửi VLM Run.
  Mặc định tắt, file riêng tư không rời máy.
- Đọc truyện: `extractStoryFile`/`extractStoryFileParts` nhận
  cờ `allowOnlineOcrPublic` (mặc định false); PDF scan nhập
  theo phần nay cũng qua OCR như đường thường.
- Monitor: ô tick "Tài liệu công khai…" ở phần thêm sách
  (mặc định không tick) + ghi rõ ở thẻ OCR; máy chủ chỉ nhận
  cờ đúng `true`.
- Catalog collector thêm mục `vlmrun-ocr` (ký lại ở lượt
  catalog kế, trước 2027-02-07).

## Nguồn chính thức (đối chiếu 2026-12-28)
- docs.vlm.run/gateway/faq: ẩn danh mọi model không ghi
  (paid)/(API key), 10/phút + 30/giờ + 100/ngày/IP, trần chi
  tiêu ẩn danh 2 USD/ngày/IP; không lưu/không huấn luyện dữ
  liệu vào-ra; beta, giới hạn có thể đổi.
- docs.vlm.run/gateway/models + guides/document-ocr:
  paddleocr-vl-1.8 mặc định markdown cho tài liệu chung;
  PDF qua `document_url`, ảnh qua `image_url`, trả
  `<document>/<page>` hoặc chữ thường.

## Đo thật trên máy Ethan 2026-12-28 (tài liệu công khai tự tạo)
- Ảnh PNG "Xin chào Việt Nam / Đọc chữ từ ảnh scan":
  ocr:auto HTTP 200 đúng dấu, usage.cost 0,001 USD trừ trần
  ẩn danh, 0 USD người dùng.
- PDF cùng nội dung: ocr:auto 200 nhưng mất dấu (parser CPU);
  paddleocr-vl-1.8 200 đúng dấu nên chọn làm model chính.
- Qua mã CAI `vlmRunOcr`: PNG + PDF đều ok, đúng dấu,
  cost_usd 0, anonymous_spend_usd 0,001.
- Model `zai-org/glm-ocr` ghi trong tài liệu nhưng gọi thật
  404 không có trong danh mục sống, không đưa vào allowlist.

## Kiểm chứng
- Test đích ws1027 + ws1004: 10/10 (chặn trước mạng khi chưa
  đồng ý/riêng tư/model paid, Bearer ẩn danh, PDF 20 trang,
  429 dừng, 5xx đổi model, trên máy trước, ô tick mặc định
  tắt).
- Kiểm tra thay thế đầy đủ trên máy Ethan (Actions hết hạn
  mức, không tuyên bố CI xanh): ghi ở delta operating guide.

## Còn tồn
- Catalog đã ký chưa có mục vlmrun-ocr tới lượt ký lại kế.
- Chưa thử PDF nhiều trang thật của người dùng; trần 20
  trang/lượt, sách scan dài vẫn ưu tiên OCR trên máy.
