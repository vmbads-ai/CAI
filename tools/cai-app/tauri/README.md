# Vo app CAI (Tauri 2) — WS928

CAI tach khoi trinh duyet: mot cua so rieng, mot bieu tuong khay,
dong cua so thi thu xuong khay, bam bieu tuong lan hai thi hien lai
cua so cu. Loi CAI hien tai van la runtime duy nhat; vo chi tai giao
dien tu monitor tren chinh may nay (`127.0.0.1:49380/bat-dau`), tu
khoi dong monitor neu chua chay va dung lai neu da chay (khong chay
trung). Lien ket ngoai mo bang trinh duyet mac dinh, khong nap vao
cua so CAI. Trang giao dien khong duoc cap quyen IPC nao vao vo.

Quyen micro hep: chi trang CAI tren may nay, chi tieng (khong camera,
khong chia se man hinh) — WebKitGTK hoi qua `permission-request`,
vo chi `allow()` dung truong hop do, con lai `deny()`.

## Dung + dong goi

```bash
bash tools/cai-app/tauri/build-appimage.sh   # ra <repo>/CAI-x86_64.AppImage
bash tools/cai-app/tauri/install-shell.sh    # cai bieu tuong CAI (mot lan)
```

AppImage dung WebKitGTK cua he thong (`webkit2gtk-4.1`), khong nhung
trinh duyet rieng nen nhe. May chua co thu vien do thi dung duong cu:
`npm run cai:app` (cua so Chromium rieng) van con nguyen.

`cai-app open` tu uu tien vo Tauri khi tim thay (bien `CAI_TAURI_BIN`,
ban bien dich trong repo, `~/.local/share/cai/bin/cai`,
`~/.local/bin/cai`); tat bang `CAI_APP_NO_TAURI=1`.

Cap nhat co ky (signed updater) de sau, khi chot phat hanh.
