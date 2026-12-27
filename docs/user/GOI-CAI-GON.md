# Gói CAI gọn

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

## Mở CAI từ gói này

1. Giải nén `cai-slim-<mã bản>.tar.gz` vào thư mục của riêng bạn.
   Không cần Git, không cần tải kho chương trình (kho đang riêng tư).
2. Cài Node.js bản LTS từ nodejs.org; npm đi kèm sẵn trong Node.js.
3. Gói kèm OpenCode: giải nén phần OpenCode trong gói, giữ nguyên file,
   kiểm tra bằng lệnh `opencode --version`. Gói không kèm: cài OpenCode
   chính thức riêng.
4. Trong thư mục vừa giải nén, chạy `npm run cai:app` để mở CAI.
   Máy chưa có npm thì chạy thẳng `node tools/cai-app/cai-app.mjs`.
   Thêm `--help` sau lệnh để xem hướng dẫn; lệnh đó không mở máy chủ.
