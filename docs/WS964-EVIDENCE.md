# WS964 Docker cho CAI — bang chung

Ngay: 2026-12-27. Ethan hoi co the lam Docker cho CAI de trien khai khong.

## Quyet dinh REUSE/EXTEND/NEW/DEFER

- REUSE cach chay that `npm run cai:start` (monitor boot, cong 49380,
  trang /bat-dau), du lieu theo HOME (.config/cai, .local/share/cai).
- EXTEND monitor: bien CAI_MONITOR_HOST, mac dinh 127.0.0.1 nhu cu;
  Docker dat 0.0.0.0 trong container, compose chi mo cong 127.0.0.1 may chu,
  cong Host/Origin loopback san co van chan yeu cau la (do that: 403).
- NEW Dockerfile + docker-compose.yml + .dockerignore + docs/user/DOCKER.md
  + scripts/cai-docker-test.sh + test ws964.
- DEFER GUI/tray/micro trong Docker: khong hua, app desktop van la duong do.

## Hai bien the

- `cai` (mac dinh, gon): Node 26 slim, user cai khong root, tini, git +
  ca-certificates, healthcheck bang Node fetch, volume config/data/workspace.
  Khong nuong key/secret; mac dinh mien phi khong key/the; API tra phi cua
  nguoi dung tu gan trong Nang cao (ws963), khoa nam o volume tren may ho.
- `cai-opencode`: them OpenCode chinh thuc @opencode/cli, ghim phien ban
  bang --build-arg OPENCODE_VERSION. Nang hon ban gon.

## Da kiem chung that

- Mo phong dung moi truong container tren may Ethan (HOME rieng trong,
  CAI_MONITOR_HOST=0.0.0.0, cong phu 49381): /bat-dau 200, 114.822 byte,
  tieu de "CAI — Bat dau"; Host la bi chan 403; ghi marker vao thu muc
  du lieu, khoi dong lai, /bat-dau 200 va marker con nguyen. Da don sach.
- node --check hai file monitor: OK.

## Chua kiem chung duoc o day

- Build/chay Docker that: tai khoan hep muse-cai khong nam trong nhom
  docker tren may Ethan (docker.sock root:docker 660), khong sudo.
  Da chuan bi scripts/cai-docker-test.sh mot lenh: build ban gon, in kich
  thuoc image, chay cong phu 49381, kiem 200/user/cong loopback/du lieu
  con sau khi tao lai container, tu don sach. Chay tren may co quyen
  Docker (Ethan chay mot lenh, hoac CI) de lay kich thuoc image that.
