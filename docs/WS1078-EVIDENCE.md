# WS1078 evidence (2026-12-30)

- Do lai: master rieng 244491a83 (PR #302), monitor chinh 49380
  /bat-dau 200, chay tu 2026-12-29 20:07 +07 (5 gio 50 phut),
  PSS 46.209kB (<50MB), NRestarts=0 du CAI_MONITOR_IDLE_RESTART_MS
  =7200000 (2 gio). Nguyen nhan: cac luot kiem theo gio cham
  /bat-dau tinh la hoat dong (lastRequestAt reset o dau handler va
  khi yeu cau xong) nen han ranh 2 gio khong bao gio toi.
- Sua (EXTEND, khong module/dependency moi): isMonitorHealthProbe
  trong tools/cai-monitor/cai-monitor.mjs. GET/HEAD khong phai
  trinh duyet (User-Agent khong Mozilla, vd curl/node) hoac co
  header x-cai-health-check: 1 thi khong reset dong ho ranh/don bo
  nho; van dem activeRequests nen khong thoat giua yeu cau. POST va
  GET tu trinh duyet that van tinh hoat dong nhu cu.
- Test ws1078 (phan loai + server that: mo trang bang trinh duyet
  roi kiem curl moi 300ms, van bao khoi dong lai ma 75 sau han
  ranh) nam trong test:mvp. Ket qua kiem ghi o ban ban giao/guide.
- Chua merge trong luot nay theo quy tac gom PR (phan viec nho);
  nhanh cho gom cung phan viec ke tiep. Monitor chinh chua doi.
