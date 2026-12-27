# Checklist beta (chưa tag/release)

Chỉ tag beta khi đủ bằng chứng, không tag theo lịch:

- [ ] CI xanh Node 20 + 26 trên đúng HEAD sẽ tag.
- [ ] Hai máy Linux sạch (khác distro) cài theo một đường duy nhất,
      việc đầu tiên xong trong 15 phút, ghi chỗ gãy thật.
- [ ] Gói beta có SHA-256 công bố kèm, kiểm checksum trước khi chạy.
- [ ] Rollback: giữ bản trước, gỡ không xóa dữ liệu người dùng.
- [ ] CHANGELOG + known issues + báo version/commit trong app.
- [ ] Catalog ký còn hạn; hết hạn giữ bản tốt cuối, không tự bật mới.
- [ ] Không P0 mở: khóa/ủy quyền/executor/dữ liệu/secret/chi phí.

Hiện trạng 2026-12-27: chưa đủ các mục trên, không tag.
