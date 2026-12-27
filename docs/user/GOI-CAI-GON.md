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
