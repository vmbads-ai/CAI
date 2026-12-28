# Quy trình kiểm thử CAI (bổ sung WS1042, WS1060 2026-12-29)

WS1042 giữ nguyên phần giao diện: nhiệm vụ người mới bấm thật, ma trận
6 tab × sáng/tối × 360/1280, tương phản, bàn phím, ảnh trước/sau, báo số
lỗi phát hiện/sửa/kiểm thành công. Tài liệu này chỉ thêm phần WS1042 thiếu.

## Nguyên tắc chọn cách kiểm (phản biện 3 hướng)

- Chỉ tự động: bắt hồi quy nhanh, nhưng không thấy lỗi dùng thật (WS1060:
  test mã xanh mà mở sách thật trên máy Ethan làm sập monitor).
- Chỉ khám phá tay: thấy lỗi thật, nhưng không khóa được hồi quy, tốn người.
- Hỗn hợp theo rủi ro (chọn): tự động cho phần ổn định, charter khám phá +
  dùng thật trên máy thật cho phần rủi ro cao, lỗi tìm thấy khóa bằng test.

## Bài học ngoài: áp dụng / không áp dụng

- ISTQB: kiểm theo rủi ro, không thể kiểm hết, mức component/integration/
  system/acceptance, confirmation + regression sau sửa. Áp dụng.
- Google Testing: test nhỏ nhất bắt được lỗi; kim tự tháp ~80/15/5 chỉ là
  hướng. Áp dụng hướng, không áp số cứng (CAI ít unit, nhiều e2e sẵn).
- Playwright: kiểm hành vi người dùng thấy, cô lập, locator theo vai trò/
  nhãn, chờ điều kiện không sleep cứng. Áp dụng cho lượt Chromium.
- Exploratory SBTM: phiên khám phá có charter (mục tiêu, phạm vi, thời
  gian, dữ liệu). Áp dụng mỗi đợt kiểm thật.
- OWASP WSTG: authz/session/input/error/client/API. Áp dụng phần hợp với
  monitor loopback/LAN (Host/Origin/CSRF, traversal, XSS hiển thị, secret
  không lộ); không áp phần web công khai không liên quan.
- Property/fuzz/boundary: parser/import/chat nhận rỗng, rất dài, ký tự lạ,
  file hỏng/giả, JSON hỏng. Áp dụng; fuzz dài chạy cách ly, không đốt quota.
- Performance budget: đo lab + máy thật, p75, ngưỡng hồi quy. Áp dụng với
  ngân sách dưới đây, đo lại khi máy/phần cứng đổi.

## Ma trận rủi ro → kỹ thuật

| Rủi ro | Kỹ thuật bắt buộc |
|---|---|
| Mất/sập dữ liệu người dùng | Dùng thật dữ liệu không quan trọng + sao lưu/phục hồi khớp hash |
| Nhập truyện/chat biên | Boundary + file hỏng/giả + JSON hỏng + ký tự lạ |
| Mất mạng/timeout/restart | Giả lập offline/timeout, restart monitor cách ly, tự phục hồi |
| An toàn loopback/LAN | Host/Origin lạ, traversal HTTP thô, XSS, canary secret |
| Chậm/nặng máy | p75 trang/API, PSS/CPU trước-trong-sau, ngân sách dưới |
| Giao diện rối | WS1042 (nhiệm vụ, ma trận, tương phản, bàn phím, ảnh) |
| Test chập chờn | Flaky quarantine: ghi tên, chạy lại riêng 3 lần, không xóa lặng |

## Dùng thật trên máy thật (Ethan chốt 2026-12-29)

Mỗi đợt kiểm phải bấm/dùng thật từng chức năng trên máy Ethan, không chỉ
test mã/giả lập: Trò chuyện, Công việc, Công cụ, Nghe truyện (mở chương
sách thật), Cài đặt (đổi thử rồi phục hồi), Trợ giúp, dịch ngắn. Dữ liệu
thử không quan trọng, sao lưu trước, phục hồi sau, đối chiếu hash khớp.
Đo CPU/RAM (PSS monitor) + thời gian trước/trong/sau. Lượt nặng qua
`cai-light-test` (một Chromium, một tab, tuần tự, trần CPU/RAM).

## Ngân sách hiệu năng (từ số đo WS1060, máy Ethan)

- `/bat-dau` p75 ≤ 300ms, `/api/status` p75 ≤ 100ms (cache),
  `/api/work` p75 ≤ 300ms, `/api/resources` p75 ≤ 100ms (cách ly).
- Monitor rảnh PSS mục tiêu < 50MB (chưa đạt trên máy thật, đang ~48-57MB
  tùy lúc); mở sách lớn không được sập monitor (heap 64MB từ WS1060).
- Vượt ngân sách 2 lượt liên tiếp = lỗi hồi quy, phải tìm nguyên nhân.

## Charter mẫu mỗi đợt

Mục tiêu, chức năng/dữ liệu thử, sao lưu, số đo trước-trong-sau, lỗi phát
hiện/sửa/kiểm thành công, phần chưa kiểm (loa/micro/EPUB thật/beta thật).

## Tự kích hoạt khi có mã mới / yêu cầu kiểm thử (WS1060)

- Mã mới trước khi gộp: chạy `npm run cai:test-real -- --base origin/master`.
  Cơ chế tự lấy file thay đổi, chọn chức năng bị ảnh hưởng + hồi quy quan
  trọng, chạy nhẹ trên máy thật (monitor cách ly, qua `cai-light-test`),
  ghi log tài nguyên/lỗi/ảnh vào thư mục real-test trong
  `~/.local/share/cai/` kèm dòng tóm tắt `real-test-log.jsonl`.
  Hỏng thì exit 2, chặn gộp; sửa rồi chạy lại (confirmation) kèm hồi quy.
- Yêu cầu kiểm thử: `npm run cai:test-real -- --files <danh-sách-file>`
  hoặc thêm `--real` để đọc thật monitor chính (chỉ đọc, không sửa dữ liệu).
- Không điện thoại trong phạm vi (Ethan bỏ 2026-12-29).
