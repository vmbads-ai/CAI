# WS1080 — Canh ap luc heap monitor khi dang dung (30/12/2026)

## Loi that
Monitor chinh tren may Ethan sap OOM luc 10:28:40 +07 30/12/2026:
heap 62,9/64,5 MB, "Ineffective mark-compacts near heap limit",
systemd dung lai (NRestarts=1, peak 128M) sau 17 phut dung that.
Truoc do cung ngay peak 128M luc 10:11 va 03:01. Trang van tra 200
sau khi dung lai, nhung nguoi dung dang mo trang bi mat phien giua
chung va core dump ton dia.

## Nguyen nhan goc
Tran heap 64 MB la co y cho nhe (WS1055/WS1070, PSS ranh <50 MB) va
don cache chi chay khi ranh >=60 giay (WS1070) / tu khoi dong lai khi
ranh 2 gio (WS1066/WS1078). Nhung khi dang dung that, trang tu goi
lai lien tuc (bang viec 1s, o khoa 3s, trang thai 15s) nen dong ho
ranh khong bao gio du han: cache trang/truyen/mau giong khong duoc
don, heap day dan toi tran roi sap. Kiem cach ly du lieu gia
(WS1070) khong tai hien duoc vi khong co vong goi lai + du lieu that.

## Sua (EXTEND, khong module/dependency moi)
- `monitorHeapPressureAction` thuan: heap >=72% tran -> don cache +
  GC ngay ca khi dang dung (cache dung lai duoc, noi dung tra loi
  khong doi); da don ma van >=85% va khong co yeu cau/viec/job nhap
  truyen dang chay -> thoat em ma 75 de bo giam sat dung lai truoc
  khi sap OOM. So lieu hong -> yen.
- Vong canh 15 giay chi o duong chay that (prewarm) hoac test tiem;
  don toi da 1 lan/phut tranh quay GC; thoat em chi khi co bo giam
  sat (`CAI_MONITOR_IDLE_RESTART_MS`) — chay tay/Tauri khong tu thoat.
  Tat bang `CAI_MONITOR_HEAP_GUARD=0`.
- Khong doi tran heap 64 MB, khong doi Protected Trio/Governance,
  khong key/secret/paid.

## Kiem chung
- Test moi `ws1080-monitor-heap-guard.test.mjs` (3 test: quyet dinh
  thuan, heap cao lien tuc don truoc roi bao ma 75 + trang van 200,
  heap thap yen) vao `test:mvp`.
- Cum lien quan WS1055/WS1058/WS1066/WS1078/WS1080: 14/14 dat.
- Full `test:mvp` qua `cai-light-test` (tran CPU/RAM): 2045 test,
  1925 dat, 119 bo qua, 1 loi WS716 do thoi gian p95 duoi tran CPU
  (chay lai rieng file WS716: 8 dat/0 loi/1 bo qua — loi chap chon
  thoi gian, khong lien quan thay doi nay). Census pin sua
  1184 -> 1188 (WS1078 them 2 file chua cap pin + WS1080 them 2).

## Ton that
Chua do lai tren monitor chinh sau khi gom merge (can moc dung that
>17 phut khong sap OOM, PSS ranh van <50 MB). Neu heap van day do
ro ri ngoai cache, canh bao nay bien sap OOM thanh khoi dong lai em
va can dieu tra heap snapshot rieng.
