# CAI — trạng thái hiện tại (một trang)

Mốc đo: 2026-12-27. Kho riêng tư `vmbads-ai/CAI-private-archive` master
`925eedd28` (PR #182); repo công khai `vmbads-ai/CAI` master `253ba4d4`.
Bản `0.1.0-beta.1`, beta kín, chưa stable/release. Trang này cũ dần —
đo lại HEAD trước khi kết luận. Bàn giao đầy đủ: `docs/CAI-HANDOFF.md`.

## Chạy / kiểm tra

```bash
git clone https://github.com/vmbads-ai/CAI.git && cd CAI
npm run cai:app        # hoặc npm run cai:start
# mở http://127.0.0.1:49380/bat-dau
npm test               # bộ test chính (test:mvp)
npm run mvp:smoke
```

Node: `package.json` yêu cầu Node >= 20. CI hiện chạy ma trận [18, 26]
(`.github/workflows/mvp.yml`) — Node 18 đã hết vòng đời bảo mật
(EOL 2025-04) nên chỉ còn là lưới kiểm tương thích, không phải khuyến
nghị cho người dùng; khuyến nghị vẫn Node >= 20 LTS.

## Tài liệu người dùng: 5 cửa

Mục lục: `docs/user/README.md`. Năm cửa: Bắt đầu (`BAT-DAU.md`),
Trò chuyện và Nhiệm vụ (`TRO-CHUYEN-VA-NHIEM-VU.md`), Trợ giúp một cửa
(`TRO-GIUP-MOT-CUA.md`), Cài đặt và nâng cao (`CAI-DAT-VA-NANG-CAO.md`),
Đọc sách và giọng (`DOC-SACH-VA-GIONG.md`). 21 trang cũ đã gộp vào 5 cửa
(WS975-B); link cũ mở trang chuyển hướng tới đúng mục.

## Cổng cứng

- Mặc định miễn phí, không key/thẻ lúc bắt đầu; hết lượt dừng an toàn,
  không tự trả phí. API trả phí chỉ khi người dùng tự gắn của họ trong
  Nâng cao, tắt mặc định, có trần chi phí.
- Việc có tác động qua tiếp nhận → kiểm quyền → thực thi → kiểm chứng
  độc lập; ALLOW phải rõ ràng, ràng buộc đúng việc, còn hạn.
- Lệnh shell chỉ chạy qua allowlist theo token, không shell thật.
- Linux một máy là bản chính thức; Windows chỉ thử nghiệm, macOS để sau.
  Chưa đủ bằng chứng GUI/khay/micro/giọng/model miễn phí trên máy người
  lạ và dùng hằng ngày dài hạn — chưa mời người lạ dùng beta.

## Cố ý chưa làm (DEFER)

D2/nhiều máy, WebAuthn, stable/release, Windows/macOS bản chính thức,
tính năng mới trước khi lõi toàn vẹn và cổng test đứng vững. Các thư mục
lịch sử/thử nghiệm trong cây (`m0.5/r72-distributed`, `redbox-*`…) không
thuộc bản Linux một máy hiện tại. Vendor `vendor-model-fallback` có pin
hash trong `plugin-pin.json`, lệch pin là fail-closed.
