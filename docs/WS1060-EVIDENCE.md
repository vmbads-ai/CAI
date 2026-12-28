# WS1060 evidence (2026-12-29)

Charter: dung that tung chuc nang tren may Ethan + bien/loi/an toan/hieu
nang, qua cai-light-test (1 Chromium/1 tab). Quy trinh: docs/CAI-TEST-PROCESS.md.

## Loi that phat hien

1. P0: mo chuong sach lon that (12.591.682 ky tu, 34 phan, 2.303 chuong,
   291 nhan vat) tren monitor chinh lam monitor OOM sap (heap 32MB,
   systemd core-dump, tu khoi dong lai, /bat-dau 200 sau ~17s). Parser
   mot minh heap 31MB/32MB. Sua: heap 64MB moi duong mo, chi tra nhan
   vat trong cua so dang doc, bo muc luc trung trong item.
2. Duong la/traversal (/../package.json, /%2e%2e/...) tra trang 200 dong
   gia thanh cong. Sua: chi / va /bat-dau la trang, con lai 404 binh dan.

## Dung that monitor chinh (truoc sua, co sao luu/phuc hoi)

- Sao luu cai-dat/story-positions/story-library, phuc hoi khop SHA256.
- /bat-dau 95ms; chao hoi 14ms 0 token; dich en->vi 1.442ms dung;
  Cong viec 759ms; tai nguyen 498ms; danh muc 47 dich vu 5ms;
  thu vien 5 sach 216ms; mo sach lon: treo >60s roi sap (loi 1).
- PSS monitor truoc 48.547kB, RSS 74.408kB, MemAvailable ~7,5GB.

## Charter cach ly sau sua: 41/41 dat

- 6 tab bam that, nut khong ten 0, tran ngang 0, console 0, Tab ban phim
  10 buoc vien focus 3px, mat mang gia lap chuyen tab van phan hoi.
- Bien: rong/dai/JSON hong/XSS+secret bi chan khong lo canary, dich rong/
  dai chan truoc mang, file epub gia bao loi binh dan, id traversal khong
  lo file, timeout gia lap + restart monitor cach ly len lai.
- An toan: Host/Origin la 403, cross-site 403, traversal 404, sai method
  405, 404 khong echo XSS, error-capture Sentry tat khong gui.
- Hieu nang cach ly p75: /bat-dau 34ms, /api/status 9ms, /api/work 39ms,
  /api/resources 2ms.

## Ton chua kiem

Loa/micro that, EPUB that cua Ethan, nguoi dung beta that, dien thoai that.
