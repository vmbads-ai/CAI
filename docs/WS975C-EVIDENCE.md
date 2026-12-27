# WS975C VieNeu allowlist + catalog collector (2026-12-27)

## VieNeu provenance (evidence nguồn: WS975C-VIENEU-CATALOG-EVIDENCE)
- Upstream `pnnbao-ump/VieNeu-TTS-v3-Turbo`: 23 preset, Apache-2.0 phủ
  weights + preset assets, consent AI training/synthetic speech theo
  model card. Bản Rust v0.2.8 ghim trong CAI có 33 preset, không có
  tuyên bố consent riêng cho phần vượt upstream.
- BẬT 20 giọng khớp tên upstream: mai_anh, minh_duc, ngoc_huyen,
  ngoc_linh, pham_tuyen, quynh_anh, thanh_binh, truc_ly, xuan_vinh,
  doan_trang, ngoc_tran, quang_son, adam, kim_thanh, minh_triet,
  my_duyen, thai_son, thuy_dung, thuc_doan, duc_tri
  (`VIENEU_ALLOWLIST`/`VIENEU_VOICES` trong product-vieneu-tts.mjs).
- TẮT 13 giọng chỉ Rust có, ghi rõ "Chưa rõ nguồn gốc/giấy phép — tạm
  tắt" (`VIENEU_DISABLED_VOICES`): adam_bua, thien_minh, hai_dang,
  thien_tam_duc, huu_duc, quang_minh, quoc_tuan, tien_dat, bao_trang,
  ha_my, mai_chi, gia_huy, kim_oanh. Không hiện picker, không phân
  vai Đọc sách (voiceMap trỏ giọng tắt bị bỏ qua), không gợi ý.
- `VIENEU_SUGGESTED` đổi hai_dang/gia_huy -> minh_duc/thai_son.
- Clone: tắt mặc định giữ nguyên, không tải tài nguyên clone, không
  lệnh clone trong CAI (test ws952/ws975c giữ).
- CHƯA xong trước phát hành: khớp tên chưa chắc cùng embedding — phải
  hash-check `voices_v3_turbo.json` upstream (ghim SDK) vs catalog
  Rust v0.2.8 cho 20 giọng; lệch hash thì hạ xuống tắt. Mở lại 13
  giọng chỉ khi có provenance+consent từng giọng hoặc hash khớp.

## Catalog collector + cảnh báo ký lại
- Collector vào repo `tools/cai-catalog-collector/` (src/deploy/test/
  README), trước đây chỉ ở workspace ngoài repo.
- `VETTED_ENABLED` 9 mục khớp đúng 9 `enabled` catalog hiện tại
  (version 1798338073, hạn 2027-01-10T02:21Z): ai-horde-anonymous,
  edge-tts, gtts, jina-reader, kilo-anonymous, mymemory, open-meteo,
  ovh-anonymous, pollinations-image. Candidate không tự bật, deny
  giữ nguyên, secret-scan dừng đẩy.
- Timer thu thập/ký/đẩy KHÔNG bật ở lượt này: cần VPS có khóa ký +
  deploy key chỉ ghi repo cai-catalog (chưa xác nhận máy nào). Unit
  sẵn trong deploy/ để cài khi có VPS.
- Cảnh báo ký lại: `cai-catalog-expiry.timer` hằng ngày, chỉ đọc,
  báo khi còn <=3 ngày (từ 2027-01-07). Ký lại trước 2027-01-07 bằng
  scripts/cai-catalog-resign.mjs; lượt này không ký thật vì chưa cần
  (còn ~14 ngày).

## Docker WS964 (gom cùng gói)
- Dockerfile/compose/docs/test/script vào bản chính. CHƯA build Docker
  thật: muse-cai không trong nhóm docker (sock root:docker 660),
  không sudo — chưa có kích thước image thật. Ethan chạy một lệnh
  `bash scripts/cai-docker-test.sh` trên máy có quyền Docker.
