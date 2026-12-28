# WS1049 — Log tài nguyên nhẹ theo mục/tác vụ (2026-12-28)

## Khoảng trống đã kiểm (tránh trùng)
- WS969 `/api/resources`: đo hiện tại CPU/RAM/đĩa/mạng + 60 mẫu trong bộ nhớ + tổng token/model/bước/lỗi từ telemetry/ledger sẵn có. Không có log bền theo mục/tác vụ, mất khi khởi động lại, không RAM đỉnh/trung bình từng tác vụ.
- WS1049 bổ sung đúng phần thiếu, không tạo ledger/token log thứ hai: token/quota chỉ ghi khi tác vụ khai (`__resource`), còn lại để WS969 tổng hợp như cũ.

## Đã làm
- `tools/cai-monitor/cai-resource-log.mjs`: nhãn mục cố định (Trò chuyện, Việc miễn phí, Nghiên cứu web, Dịch, Nghe truyện, Thêm truyện, Giọng nói, Đọc chữ trong ảnh...), chỉ ghi số: thời gian, CPU ms + % trung bình, RAM đỉnh/trung bình (mẫu thưa 500ms, timer unref), thao tác đĩa đọc/ghi (số thao tác của Node, không phải byte), mạng nhận/gửi toàn máy từ `/proc/net/dev` (ghi rõ toàn máy), token vào/ra, lượt quota, số bước/thử lại/lỗi, kết quả. Trường lạ/nội dung riêng/secret/đường dẫn bị bỏ thẳng khi lọc.
- Log `~/.local/share/cai/tai-nguyen-tac-vu.jsonl`, xoay vòng 1 MiB × 3 file (trần ~3 MiB), quyền thư mục 700/file 600, lỗi ghi log không làm hỏng tác vụ.
- Monitor đo quanh route tác vụ thật (POST free-task/research/translate/personality/story-import/story-cast/story-report/speak/speak-stream/transcribe/ocr), bỏ qua GET đo/danh sách để không tự ghi log chính mình.
- `/api/resources` kèm `resource_log`: tổng hợp theo mục (lượt, thời gian trung bình/tổng, CPU %, RAM đỉnh/trung bình, đĩa/mạng, token, quota, bước/thử lại/lỗi), mục tốn CPU nhất đứng đầu, gợi ý tối ưu chỉ khi số liệu thật vượt ngưỡng và đủ mẫu (≥3 lượt; RAM đỉnh ≥256 MB báo ngay): chia nhỏ theo lát, kiểm nguyên nhân thử lại/lỗi, giảm việc lặp CPU, chia bước khi chậm ≥60 giây/lượt, gói tin ngắn/model nhẹ khi token ≥100k.
- Màn tài nguyên sẵn có (Chi tiết kỹ thuật) hiện "Mục tốn nhất" + "Gợi ý tối ưu từ số liệu thật", không thêm tab/mục trùng.

## Kiểm
- Test đích `ws1049-resource-log.test.mjs` (5 test): lọc secret/nội dung, xoay vòng chặn dung lượng + đọc file cũ, tổng hợp/gợi ý đúng ngưỡng, đo thật quanh tác vụ + lỗi vẫn ghi, monitor ghi log tác vụ thật và `/api/resources` + màn hiện tổng hợp. Chạy qua `cai-light-test` trên máy Ethan cùng test WS969.
- Số đo mẫu thật: xem báo cáo lượt làm (đo trên máy Ethan sau khi merge, monitor thật).

## Tồn
- CPU/RAM là của tiến trình monitor; tác vụ chạy tiến trình con (OpenCode) chưa cộng CPU/RAM của con vào từng tác vụ — WS969 vẫn hiện riêng tiến trình CAI/OpenCode hiện tại.
- Mạng là toàn máy trong lúc tác vụ chạy, không tách riêng từng tác vụ khi chạy song song.
- Token từng tác vụ chỉ có khi nơi gọi khai; route HTTP hiện chưa khai token nên hiện "không đo được" ở phần đó, tổng token vẫn ở WS969.
