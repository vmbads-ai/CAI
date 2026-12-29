# WS1074 — Canh han catalog ky (2026-12-29)

## Van de
Script `scripts/cai-catalog-expiry-check.mjs` da co tu truoc nhung
khong co lenh npm nhu `cai:psl-check` (WS1073), chi doc duoc qua
mang nen khong kiem thu bien duoc, va cau hinh hong
(`CAI_CATALOG_WARN_DAYS` khong phai so) khong fail-closed ro rang.

## Sua (EXTEND, khong module/dependency moi)
- Them `npm run cai:catalog-check`.
- `--file=<path>` doc catalog tu file, `--now=<ISO>` ghim thoi
  diem kiem (kiem thu ngoai tuyen, khong dot mang).
- Ma thoat ro: 0 con han (CATALOG_OK), 1 sap het han <=14 ngay,
  2 khong doc duoc/tham so sai (CATALOG_INVALID/FETCH_FAIL),
  3 da qua han (CATALOG_EXPIRED, fail-closed).
- Duong mac dinh giu nguyen: doc catalog ky tu kho cai-catalog,
  chi doc, khong ky lai (khoa rieng ngoai repo).

## Kiem
- Dich WS1074 5/5 (con han 43 ngay, sap het 7 ngay ma 1, qua han
  ma 3, 5 ca catalog hong + file thieu + tham so la + warn hong
  ma 2, lenh npm ton tai) — cai-light-test may Ethan.
- Doc that catalog ky luc lam: han 2027-02-10, con 43 ngay, ma 0.
- Chua chay: CI GitHub (Actions het han muc), test:mvp toan bo
  duoi cai-light-test (tran 300s/TasksMax cac luot truoc).

## Ton
Chay `npm run cai:catalog-check` dinh ky cung `cai:psl-check`;
ma 1/3 thi ky lai catalog truoc han (khoa tren may quan tri).
