# CAI catalog collector (VPS)

Mã này nằm trong repo CAI tại `tools/cai-catalog-collector/` (WS975C)
để không thất lạc ngoài repo. Timer thu thập/ký/đẩy chỉ bật trên VPS
có khóa ký + deploy key riêng của repo catalog; máy người dùng và máy
quản trị không tự bật timer đó. `VETTED_ENABLED` (9 mục) đã đối chiếu
khớp 9 mục `enabled` của catalog hiện tại (hạn 2027-02-10 sau
WS1021 ký lại 45 ngày, entries giữ nguyên) ngày 2026-12-28 — ký lại không làm rớt mục nào; thêm/bớt mục enabled phải
sửa cả hai nơi và ghi evidence.

Cảnh báo hạn ký lại (chỉ đọc, an toàn bật trên máy quản trị):
`deploy/cai-catalog-expiry.{service,timer}` chạy hằng ngày, báo lỗi
khi còn <=3 ngày (từ 2027-02-07 với hạn hiện tại). Ký lại bằng
`scripts/cai-catalog-resign.mjs` ở gốc repo, khóa ngoài repo quyền
600, trước 2027-02-07.

VPS nhỏ tự thu thập danh sách API miễn phí, đánh giá, ký số, đẩy lên GitHub.
CAI người dùng tải danh sách khi mới mở và mỗi 6 giờ, tự chọn tuyến phù hợp.
API/tính năng nhẹ cập nhật riêng, không chờ bản CAI mới.

## Cách chạy
1. VPS thu thập từ 3 danh mục công khai (chỉ đọc dữ liệu, không chạy code của họ).
2. Đánh giá: tuyến đã kiểm chứng chính thức + chạy thật 0 đồng mới `enabled`
   (mặc định không đăng ký/key/thẻ). Provider mới nhiều nguồn cùng nhắc chỉ
   là `candidate` chờ kiểm chứng chính thức, không tự bật. Card/PAYG/trả phí
   là `deny` vĩnh viễn. Nguồn đơn lẻ bị bỏ.
3. Quét secret: nghi ngờ là dừng, không đẩy. Ký Ed25519, hạn 7 ngày,
   version tăng dần chống quay lui.
4. Đẩy `catalog.json` lên repo công khai `vmbads-ai/cai-catalog` trên GitHub
   bằng deploy key chỉ ghi repo đó, khóa để trên VPS.
5. CAI tải từ GitHub, kiểm chữ ký/hash/hạn/schema; lỗi/mất mạng giữ bản tốt
   cũ. Cổng cứng trong CAI luôn thắng catalog: catalog không thêm host/model,
   không nâng quota, không bật tuyến trả phí. Hết tuyến thì dùng local.

## Cài trên VPS (AWS/Kmer, user cai-worker, không sudo)
```sh
# 1) tạo khóa ký trên VPS (khóa riêng không rời VPS; khóa công khai đưa vào CAI)
mkdir -p ~/.cai-catalog && chmod 700 ~/.cai-catalog
node -e "const{generateKeyPairSync}=require('crypto');const fs=require('fs');const{publicKey,privateKey}=generateKeyPairSync('ed25519');fs.writeFileSync(process.env.HOME+'/.cai-catalog/signing-key.pem',privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});fs.writeFileSync(process.env.HOME+'/.cai-catalog/signing-key.pub.pem',publicKey.export({type:'spki',format:'pem'}))"
# 2) tạo deploy key ghi riêng repo cai-catalog, thêm public key vào GitHub repo
ssh-keygen -t ed25519 -f ~/.ssh/cai-catalog-deploy -N ''
# 3) cài lịch 6 giờ
mkdir -p ~/.config/systemd/user
cp deploy/cai-catalog-collector.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now cai-catalog-collector.timer
```

## Kiểm chứng
`node --test test/collector.test.mjs` và `node src/collector.mjs` (không khóa ký thì chỉ bản
unsigned-dev để xem, script đẩy sẽ từ chối).
