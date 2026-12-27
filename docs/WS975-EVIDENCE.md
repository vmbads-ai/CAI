# WS975-A Evidence (2026-12-27)

Master private do lai: d3f518649 (PR #181). Nhanh rieng
cai/ws975-crash-quota-network-rollback, khong merge (King gom).

## Tai hien P1 truoc sua (probe mock, khong mang that)
- Provider dau loi mang (fetch failed) hoac HTTP 503, nguon ke
  khoe: routeFreeProviderAuto dung ngay o nguon dau
  (SAMBANOVA_NETWORK_ERROR / SAMBANOVA_HTTP_ERROR), khong chuyen
  tuyen. AUTO_FALLBACK_RE thieu NETWORK/5xx.
- Tat ca 429: ket qua khong co user_message/notice cau het quota
  dung mau "Đã hết quota token. CAI tạm dừng và chờ lượt hồi phục."

## Sua toi thieu (product-free-providers.mjs)
- Loi mang/5xx cua mot provider: chuyen tuyen free ke; 4xx giu
  dung (loi khoa/quyen can nguoi xem); khong paid fallback.
- 2 loi mang lien tiep: dung, network_down + bao binh dan mat
  mang (tranh thu 7 nguon x 30s timeout khi mat mang tai may).
- Tat ca loi quota (429/FREE_CAP) hoac khong nguon nao du dieu
  kien vi het quota: quota_exhausted + dung cau mau tren.

## Kiem chung
- ws975 5/5: chuyen tuyen mang/503, 401 dung; mat mang toan bo
  dung sau 2 + bao binh dan; het quota dung cau; kill -9 giua
  goi provider (child treo fetch) so quota JSON khong rach,
  chay lai thanh cong; nang cap-quay lui lifecycle drill
  (install/sample/upgrade/rollback/uninstall/reinstall, du lieu
  nguyen) + goi sach packageSlim kem OpenCode gia v2 -> quay
  lui v1, manifest dung phien ban/hash, khong secret.
- Neo: ws896/ws757/ws809/ws825/ws922/ws829/ws870 34/34 pass.
  Truoc sua neo crash/quota/lifecycle/resilience/offline
  35 pass/1 skip.
- Chua kiem: mat mang that tai may (chi mock fetch), kill -9
  monitor/GUI that, nang cap OpenCode that tu mang (chi goi
  sach + binary gia), Windows/macOS.
