# WS967-B sandbox canary + FileLock heartbeat/fencing (2026-12-27)

Base: origin/master a7f42e321. Branch: cai/ws967b-sandbox-lock. Khong PR/merge o luot nay.
bwrap tren may Ethan: 0.13.1, probe that dat (ghi trong ws duoc, file nhay cam
ngoai ws khong doc duoc, ghi ra ngoai khong thoat duoc, /home khong ton tai trong sandbox).

## 1. bwrap canary fail-closed (sandbox-bwrap.mjs + command-allowlist.mjs)
- runCommandChain (executor argv WS966, khong shell) mac dinh BAT BUOC sandbox:
  probe bwrap that bang lenh vo hai trong thu muc tam truoc khi chay
  (ghi trong workspace, thu doc sensitive ngoai workspace, thu ghi ra ngoai).
  bwrap thieu/hong/khong cach ly -> SANDBOX_UNAVAILABLE, lenh khong chay.
  Chi dev mode ro rang moi bo qua: option sandbox:'dev-off' hoac env CAI_SANDBOX_DEV_OFF=1.
- Moi segment spawn qua bwrap: bind chi-doc /usr,/usr/local,/bin,/sbin,/lib,/lib64,/etc;
  /proc,/dev, tmpfs /tmp+/run; chi workspace (cwd) ghi duoc; --unshare-pid,
  --unshare-net (mo mang phai khai sandbox:{net:'allow'}), --die-with-parent,
  --clearenv + PATH co dinh he thong (PATH caller/cwd khong hijack argv0),
  HOME=cwd. Env bi mat cua caller khong vao sandbox.
- Them timeout (mac dinh 10 phut, kill SIGKILL, timedOut) va tran output
  (mac dinh 4 MiB, truncated + COMMAND_OUTPUT_LIMIT) chong treo/buffer vo han.
- batch-engine makeShellExecutor/makeStagedShellExecutor nhan option sandbox,
  tra SANDBOX_UNAVAILABLE ro rang thay vi COMMAND_EXIT_-1.
- Gioi han trung thuc: lenh can cong cu ngoai /usr (vd ~/.local/bin) hoac can
  mang se hong trong sandbox mac dinh; do la fail-closed co chu dich, mo bang
  option ro rang. May khong co bwrap (vd CI container) se tu choi chay shell
  task tru khi dev-off; can cai bwrap o moi truong chay that.

## 2. FileLock heartbeat + fencing (fencing-lock.mjs, boc ngoai)
- FileLock nam trong task-board.mjs (khong phai Protected Trio lock.js);
  module moi boc ngoai, khong sua task-board/Protected Trio semantics.
- Heartbeat: heartbeat.json trong thu muc lock theo chu ky (mac dinh 1s),
  chi khi owner token con la cua minh; mat lock -> lost.
- Fencing don dieu: <lockPath>.fence ben vung, chi holder tang duoi lock
  (atomic rename + fsync), fence sau luon lon hon fence truoc ke ca crash.
- guardWrite(fn): kiem owner token + fence ngay truoc ghi; owner cu mat lock
  -> LOCK_LOST_FENCED, fn khong chay. Gioi han: ghi fs truc tiep ngoai
  guardWrite khong bi chan o muc kernel.
- Steal tuy chon (mac dinh tat): chi cuop khi heartbeat ton tai va cu hon
  nguong (owner treo), bang rename nguyen tu; lock FileLock thuong khong
  heartbeat khong bao gio bi cuop. Da gan vao product-user-paid-api
  (reserve/settle tran chi phi qua guardWrite, khong bat steal).
- DEFER: gan FencedFileLock vao TaskBoard.withLock (duong dung rong, dong bo,
  nhieu caller) de dot rieng co do hieu nang/heartbeat cost; wrapper + duong
  ghi paid-api da chung minh co che. Cung DEFER: bat steal mac dinh o bat ky
  duong nao (can so lieu treo that truoc).

## 3. Test (ws967b-sandbox-lock.test.mjs, 12 test, da vao test:mvp)
Canary rieng tung duong: bwrap that; bwrap thieu; bwrap gia khong cach ly
(canary phat hien ro ri -> chan); dev-off; &&/||/;/group/redirect cwd;
arg tuyet doi/../.env tuong doi/symlink ra ngoai; PATH/env/argv0 hijack;
timeout + tran output; staged executor tu choi khi sandbox hong;
fence don dieu + heartbeat tien + owner/heartbeat/fence tren dia (fsync);
da tien trinh owner treo bi cuop -> owner cu guardWrite bi fence, khong ghi,
release cu khong xoa lock moi; crash kill -9 phuc hoi fence tang tiep;
lock thuong khong heartbeat khong bi cuop.
Hoi quy: ws966+ws963+i02+ws701+ws777+e04 = 62 test 56 pass/0 fail/6 skip;
ws754+ws702+ws712+ws782+ws790+ws707+state-durability = 78 test, 1 fail
WS791-P3 co san tren master a7f42e (lenh shell if/then tu truoc WS966) ->
da sua test sang chuoi argv tuong duong, ws782 17/17 xanh.
