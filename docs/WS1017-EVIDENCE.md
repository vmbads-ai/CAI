# WS1017 — Sua 17 loi test co tu truoc (2026-12-28)

Do lai tren master rieng f2e58805e (Node 18, may Ethan): test:mvp
1822 test / 1686 dat / 17 loi / 119 bo qua. Danh sach loi khac delta
WS1014: ws1006 da het, them ws1007/ws1009 do thay doi WS1015-WS1016.

Phan loai: khong co loi ma san pham. Tat ca la neo/test cu lech do
thay doi hop le, sua neo kem ly do trong tung file, khong bo qua test:
- ws1007: WS1016 bo nut Them thua o Nghe tiep (resumeAddDup).
- ws1009: WS1015 them dong tien do vao the sach (row.append lab,prog,more).
- ws732/741/743/744/745: neo kiem ke tracked cap nhat theo so file that (file moi hop le + evidence nay).
- ws733: unused 57 -> 58 (product-time-stretch WS1009, monitor dung ngoai PC-root scan).
- ws809 x4: claudemi het han that 2026-12-27, WS835 tu tat dung; test chon
  nha cung cap TRIAL con han lau nhat tu so dang ky, khong do lai khi trial het han.
- ws837: chu hien tai "khong tu sua may that hay cai driver", giu nguyen y nghia.
- ws849: product-time-stretch thuan 6,3KB khong dependency import tinh de nhung
  WSOLA vao trang; module nang van lazy.
- ws966-5: b.innerHTML chi xoa rong roi textContent; icons la SVG tinh trong ma.
  Van cam moi innerHTML chen du lieu chua thoat.
- ws988: trang bat dau co them script WSOLA sau bug client, ca hai trang van gan som.
- ws994: chu binh dan "CAI gui lien ket toi Jina Reader", van bao ro gui ra ngoai.

Khong cham Protected Trio/Governance semantics, secret, paid, release.
