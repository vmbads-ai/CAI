# WS1066 evidence (2026-12-29)

- Do lai: master rieng 31142ae28 (PR #291), 0 PR mo, monitor chinh
  49380 /bat-dau 200, chay ~75 phut RSS 71.564kB PSS 56.915kB (muc
  tieu RAM ranh <50MB PSS chua dat; WS1059 cach ly moi mo ~39-41MB).
- Sua: monitor tu khoi dong lai khi ranh lau CHI khi bo giam sat bat
  bang CAI_MONITOR_IDLE_RESTART_MS (mac dinh tat, npm chay tay/Tauri
  khong tu thoat). Thoat ma 75 (khac 0) de systemd
  Restart=on-failure va Docker restart: unless-stopped deu dung lai
  that; docker-compose dat han ranh 2 gio cho ca hai dich vu.
- Chan thoat khi dang co yeu cau xu ly (dem activeRequests, ranh tinh
  tu khi yeu cau xong), job nhap truyen dang chay, hoac viec
  sample/free dang chay. Uptime toi thieu mac dinh max(han ranh, 1
  gio) chong vong lap ke ca khi han ranh dat qua ngan; ghi de bang
  CAI_MONITOR_IDLE_RESTART_MIN_UPTIME_MS. Viec nen dinh ky (danh muc
  6 gio, quet vong doi file) khong reset dong ho ranh: chung tu chay
  lai sau khoi dong, ban tot cuoi giu nguyen.
- Test dich ws1066+ws1054+ws1055+ws1057+ws1058: 14/14 qua
  cai-light-test (mac dinh tat, env hong tat, chan job chay, thoat
  dung ma 75 khi ranh, khong vong lap khi chua du uptime).
- Chung minh dung lai that: unit systemd tam cong cach ly 49461,
  han ranh/uptime 4 giay, Restart=on-failure: /bat-dau 200, PSS
  41.356kB; ranh qua han thoat status=75/TEMPFAIL, systemd dung lai
  (NRestarts=2 sau hai chu ky, PID doi), PSS ban moi dung 24.433kB
  (core chua nap het). Yeu cau dung dung luc dung lai co the hut
  trong khoang RestartSec; drop-in may Ethan dat RestartSec=2.
  Da dung unit tam, cong 49461 trong, monitor chinh van 200.
- Beta sach 31142ae28 thieu WS1066; khong dong lai trong luot nay,
  gom luot sau/truoc khi gui.
- WS1066b: do that may Ethan sau restart PSS 54.929kB truoc khi ai
  goi (prewarm status nap lai module nang), sau goi dau 57.986kB:
  restart mot minh chua dat <50MB. Khi bat idle-restart, hoan
  prewarm status toi yeu cau that dau tien de ban moi dung lai nam
  nhe trong luc ranh; khong bat thi prewarm nhu cu.
- Do lai cong cach ly 49461 HOME that ban WS1066b: chua ai goi PSS
  37.347kB (<50MB), /bat-dau 200 0,04 giay, /api/status 200 0,07
  giay, sau goi PSS 43.264kB. Da dung unit tam, monitor chinh 200.
