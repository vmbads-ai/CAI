# CAI — trạng thái hiện tại (một trang)

Mốc: 2026-12-27. Repo công khai `vmbads-ai/CAI` master `191ec098`
(bản sạch một commit `58db4e1d` + đồng bộ sau đó); kho riêng tư lưu trữ
lịch sử cho cộng tác ở master `513f035cf` tại mốc này. Trang này sẽ cũ
dần — đo lại HEAD trước khi kết luận.

## Chạy / kiểm tra

```bash
git clone https://github.com/vmbads-ai/CAI.git && cd CAI
npm run cai:app        # hoặc npm run cai:start
# mở http://127.0.0.1:49380/bat-dau
npm test               # bộ test chính (test:mvp)
npm run mvp:smoke
```

Node: quyết định 2026-12-27 — hỗ trợ **Node >= 20 LTS**, CI kiểm tra
Node 20 và 26. Node 18 đã hết vòng đời bảo mật (EOL 2025-04) nên bỏ
khỏi khuyến nghị/CI; ghi ">=26.15.1" trong KB cũ là mốc vá CVE của máy
phát triển, không phải yêu cầu người dùng.

## Cổng cứng

- Mặc định miễn phí, không key/thẻ lúc bắt đầu; hết lượt dừng an toàn,
  không tự trả phí. API trả phí chỉ khi người dùng tự gắn của họ trong
  Nâng cao, tắt mặc định, có trần chi phí.
- Việc có tác động qua tiếp nhận → kiểm quyền → thực thi → kiểm chứng
  độc lập; ALLOW phải rõ ràng, ràng buộc đúng việc, còn hạn.
- Lệnh shell chỉ chạy qua allowlist theo token, không shell thật.
- Beta kín, chưa stable, Linux một máy. Chưa đủ bằng chứng GUI/micro/
  giọng/model miễn phí trên máy người lạ và dùng hằng ngày dài hạn.

## Cố ý chưa làm (DEFER)

TVBox/Redbox ADB, WebAuthn, D2/nhiều máy, sudoers, CPEA, stable/release,
Docker sớm, Windows/macOS bản chính thức, tính năng mới trước khi lõi
toàn vẹn và cổng test đứng vững.

## Lịch sử trong cây

Các thư mục `m0.5/r72-distributed`, `r76`, `r77`, `cpea-v2/v3`,
`redbox-*`, `tvbox-*` là lịch sử/thử nghiệm, không thuộc bản Linux một
máy hiện tại. Vendor `vendor-model-fallback` có pin hash trong
`plugin-pin.json`, lệch pin là fail-closed.
