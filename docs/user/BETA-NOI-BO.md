# CAI — Beta kín Linux: checklist sẵn sàng (chưa mời, chưa phát hành)

Cập nhật WS869 (2026-12-25). Gói đầy đủ cho 2 người thử đầu: [Gói beta kín 2 người](BETA-KIN-2-NGUOI.md) (định danh bản, hồ sơ tách, key 0600, đồng ý, giao thức dừng/lên 5 người). Chưa đủ cổng thì chưa mời người beta,
chưa release, chưa mở repo public. Quyết định còn chờ Ethan:
`docs/user/QUYET-DINH-BETA-KIN.md`.

![Ảnh thật Linux: mục Việc mẫu thật bằng model miễn phí mặc định trên trang Bắt đầu của CAI đã xong với kết quả mẫu giả, bằng chứng và checksum](images/14-beta-noi-bo-linux.png)

*Ảnh thật trên Linux (kết quả mẫu giả để minh họa): việc mẫu xong kèm bằng chứng kiểm chứng độc lập, không cần chìa khóa, không tự trừ tiền.*

## Cổng đã đạt (có bằng chứng)

- [x] Beta Linux 6/6 đo lại WS838: cài + việc mẫu 0,11 phút cách ly,
      10/10 việc hằng ngày có kiểm chứng, 0 can thiệp, canary secret
      đạt, lỗi bình dân 8/8, nâng cấp/quay lui cách ly đạt.
- [x] Máy ảo Debian sạch: cài, khởi động lại, crash cứng tự phục hồi,
      dữ liệu nguyên vẹn (WS826). Windows VM thật diễn tập (WS841).
- [x] Giao việc tự do + lịch sử, gián đoạn tự tiếp tục, sắp xếp file
      thật + nghiên cứu web nguồn thật (WS827–WS830).
- [x] Tài liệu/KB/trợ năng, tính cách/cà khịa/đổi tên, giọng nói trên
      máy + câu gọi mặc định tắt (WS832–WS844).
- [x] Rà soát repo WS846: không secret thật trong cây hiện tại lẫn
      lịch sử Git; `.gitignore` chặn `.env.*`/khóa/chứng chỉ;
      `package.json` đặt `private: true` chống đăng nhầm;
      `THIRD-PARTY-NOTICES.md` đầy đủ thành phần + giấy phép.

## Còn chờ Ethan quyết (không tự chốt)

- [x] Giấy phép gốc: Ethan đã chốt PolyForm Noncommercial 1.0.0
      (WS851) — mở, free, tự do phi thương mại; kinh doanh xin phép
      Ethan. Repo vẫn private.
- [ ] Repo public hay chỉ mời người tin cậy (invite) cho beta kín.
- [ ] Gắn tag `stable` cho bản beta hay chưa.
- [ ] Xác nhận WS831: cho chạy mã CAI trong container hay không.

## Chưa kiểm chứng trước khi mời người thật

- [ ] Người thử đầu tiên: 2–5 người tin cậy dùng Linux, có người hỗ trợ
      trực tiếp lần cài đầu; ghi thời gian cài + chỗ vướng. Kịch bản
      từng phút và mẫu phản hồi đã sẵn sàng (WS853):
      [Kịch bản người thử beta kín 15 phút](KICH-BAN-BETA-KIN-15-PHUT.md)
      — chưa tự mời, chờ Ethan quyết mời ai, khi nào.
- [ ] Giọng người thật ba miền + micro/phòng ồn thật.
- [ ] Clone qua mạng bằng tài khoản được mời (repo private).

## Giới hạn beta kín (nói rõ với người thử)

- Chỉ Linux trước; Windows diễn tập VM, macOS chưa.
- Model free mặc định qua OpenCode, không cần key; hết quota CAI dừng
  an toàn, không tự trừ tiền. Việc nhạy cảm/riêng tư không gửi model
  free (có thể bị ghi log phía nhà cung cấp).
- Plugin model-fallback là nội bộ, không kèm bản cho người ngoài.
- Chưa ký số; chỉ nhận bản từ nguồn Ethan đưa trực tiếp.

## Phản hồi và quay lui (rollback)

- Người thử điền mẫu phản hồi dưới đây; lỗi thì bấm **Cần giúp đỡ** lấy
  gói báo lỗi đã che mật khẩu/chìa khóa. Không gửi mật khẩu/OTP/key.
- Bản beta lỗi: quay lui bản trước theo `docs/user/CAP-NHAT-QUAY-LUI.md`
  (sao lưu trước nâng cấp, dữ liệu người dùng giữ nguyên); đội CAI thu
  hồi quyền mời nếu cần, người thử gỡ cài đặt vẫn giữ dữ liệu của họ.

## Sự cố

Crash, chìa khóa bị lộ, nghi bị trừ tiền, tiêu chí dừng beta ngay:
[Sổ tay xử lý sự cố](RUNBOOK-SU-CO.md).

## Mẫu phản hồi beta

Dùng mẫu đầy đủ 14 mục trong
[Kịch bản người thử beta kín 15 phút](KICH-BAN-BETA-KIN-15-PHUT.md)
(phần cuối): máy/Linux, thời gian mở lần đầu, việc mẫu, hết quota,
giao việc tự do, tìm lại việc cũ, sắp xếp + Hoàn tác, Cần giúp đỡ,
chấm 1–5 và một điều muốn sửa trước tiên. Không gửi mật khẩu, mã OTP
hay chìa khóa kèm phản hồi.
