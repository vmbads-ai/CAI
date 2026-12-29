# Thành phần bên thứ ba (Third-party notices)

Rà soát WS846 (2026-12-25), cập nhật WS851 + WS887 (2026-12-25) từ `package.json` + `package-lock.json` +
bằng chứng giọng nói WS834/WS844. Bảng này phải cập nhật mỗi khi thêm
thành phần bên thứ ba.

| Thành phần | Phiên bản | Giấy phép | Đóng gói kèm CAI? |
|---|---|---|---|
| playwright + playwright-core | 1.66.1 | Apache-2.0 | Dependency tùy chọn (optional), không bắt buộc đường mặc định |
| espeak-ng (+pcaudiolib, libsonic) | 1.52.0-1 | GPL-3.0-or-later | Không kèm; người dùng cài user-local nếu muốn giọng trên máy |
| Piper (piper-tts) | 1.9.2 | GPL-3.0 | Không kèm; cài user-local tùy chọn |
| Giọng vi_VN-vais1000-medium | medium | Dataset VAIS-1000 CC BY 4.0 | Không kèm; tải tùy chọn, phải ghi công khi phân phối lại |
| whisper.cpp + model ggml-base | v1.9.6 | MIT | Không kèm; cài user-local tùy chọn |
| OpenCode (chạy CAI, model free mặc định) | bản chính thức ghim theo gói | MIT | Kèm tùy chọn trong gói gọn WS922 (giữ nguyên binary, nén xz, không strip/cắt); hoặc người dùng cài bản chính thức riêng |
| Node.js (runtime) | >=18 | Theo giấy phép Node.js | Không kèm; người dùng cài riêng |
| Mozilla Public Suffix List (dữ liệu hậu tố miền, publicsuffix.org) | bản 2026-12-23, commit fb7b2f6c | MPL-2.0 | Kèm dạng nén gọn trong `product-public-suffix-data.mjs` (WS1071) |
| LiteLLM Proxy (chỉ còn `.env.example` mẫu) | — | Theo giấy phép LiteLLM | Không kèm; không có mã LiteLLM trong repo |
| FreeLLMAPI (gateway tùy chọn trên máy người dùng) | — | Theo giấy phép FreeLLMAPI | Không kèm; chạy riêng ngoài repo |
| agy / Antigravity CLI (cầu tùy chọn) | — | Theo điều khoản của nhà cung cấp | Không kèm; cài riêng nếu người dùng muốn |
| GitHub Actions `actions/checkout` + `actions/setup-node` | v4 | Theo giấy phép của từng action | Không kèm; chỉ dùng trong CI của GitHub |

- Lõi CAI không có dependency bắt buộc nào khác (chỉ Node.js built-ins).
- Thành phần GPL (espeak-ng, Piper): nếu sau này đóng gói kèm bản phát
  hành thì phải kèm giấy phép GPL + mã nguồn tương ứng; hiện tại không
  kèm nên chưa phát sinh nghĩa vụ đó.
- Plugin `vendor-model-fallback`: Ethan xác nhận tự viết, chỉ dùng
  Node.js built-ins (không dependency ngoài). Từ WS851 plugin được
  cấp phép cùng CAI theo PolyForm Noncommercial 1.0.0; `plugin-pin.json` ghi
  `distribution: PolyForm-Noncommercial-1.0.0` và vẫn ghim SHA-256 chống trôi bản.
- Giấy phép gốc của CAI: **PolyForm Noncommercial 1.0.0** (Ethan chốt
  mở, free, tự do phi thương mại ngày 2026-12-25; kinh doanh phải
  xin phép Ethan trước bằng văn bản, bản quyền thuộc về Ethan). Xem `LICENSE` và `NOTICE` ở gốc repo. Thành phần
  bên thứ ba trong bảng trên giữ giấy phép riêng của chúng; thành
  phần GPL/CC BY không đóng gói kèm vẫn phải tuân thủ giấy phép của
  chúng nếu sau này đóng gói kèm.

## VieNeu-TTS-Rust / VieNeu-TTS v3 Turbo (goi giong tai rieng tuy chon, WS952)
- VieNeu-TTS-Rust v0.2.8 (vuisme/VieNeu-TTS-Rust, commit ce1050160097a3ce7b9dddb4010910bd7901f3fb): Apache-2.0.
- Model pnnbao-ump/VieNeu-TTS-v3-Turbo q8 (Pham Nguyen Ngoc Bao): Apache-2.0 theo model card; giong preset goc co dong y theo model card.
- Thanh phan thuong nguon (MOSS-Audio-Tokenizer-Nano, sea-g2p): giu notice cua chung khi phan phoi lai.
- CANH BAO PHAT HANH: ban Rust co 33 giong, upstream v3 Turbo 23 giong, provenance/consent tung giong trong 33 chua khop. Khong tuyen bo 33 giong sach giay phep, khong dong goi mac dinh vao ban chinh/beta. Phat hanh can bang provenance/consent 33 giong hoac allowlist giong ro nguon. Ban enhanced gated bi loai, khong token/mirror ne gate. Nhan ban giong tat mac dinh.

## DiceBear / Lorelei (mat nhan vat Doc sach, WS970)
- @dicebear/core 9.4.3 va @dicebear/lorelei 9.4.3: dependency tuy chon,
  ghim dung phien ban, chay tren may/offline. Ma DiceBear MIT
  (Florian Korner). Kieu mat Lorelei cua Lisa Wischofsky: CC0 1.0.
- Thieu goi thi CAI dung mat chu cai dau, khong goi API DiceBear.
- Bia sach tra tu Open Library (openlibrary.org) khi them sach, luu tren
  may; bia thuoc chu so huu cua chung, CAI chi hien trong thu vien ca nhan.

## Mozilla Public Suffix List (WS1071)
- Nguồn chính thức duy nhất: https://publicsuffix.org/list/public_suffix_list.dat
  (Mozilla Public Suffix List), bản 2026-12-23_14-22-00_UTC, commit
  fb7b2f6c14cfb03225337305b59adbc9a0fadc1e, SHA-256
  1e517643606d13f3eff2f0b10e76e2617a257784f0737cd1e75e11134b6b52c7,
  10.637 luật (gồm mục ICANN và PRIVATE).
- Giấy phép: Mozilla Public License 2.0 (MPL-2.0). Dữ liệu được sinh
  lại dạng nén gzip+base64 trong
  `m0.5/project-control/product-public-suffix-data.mjs` bằng
  `scripts/cai-update-public-suffix.mjs`; mã nguồn dữ liệu gốc lấy tại
  publicsuffix.org. Khi phân phối lại phải giữ ghi công này và điều
  khoản MPL-2.0 cho phần dữ liệu.
