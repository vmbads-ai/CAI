#!/usr/bin/env bash
# WS964: kiem chung Docker CAI that tren may co quyen Docker.
# Dung cong phu 49381, volume tam, xong tu don container/volume/image test.
set -euo pipefail
cd "$(dirname "$0")/.."
cleanup() {
  docker rm -f cai-ws964-test >/dev/null 2>&1 || true
  docker volume rm cai-ws964-config cai-ws964-data cai-ws964-workspace >/dev/null 2>&1 || true
  docker rmi cai:ws964-test >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker build --target cai -t cai:ws964-test .
docker images cai:ws964-test --format 'image {{.Repository}}:{{.Tag}} {{.Size}}'
for v in config data workspace; do docker volume create "cai-ws964-$v" >/dev/null; done
run_cai() {
  docker run -d --name cai-ws964-test --cap-drop ALL \
    --security-opt no-new-privileges:true \
    -p 127.0.0.1:49381:49380 \
    -v cai-ws964-config:/home/cai/.config/cai \
    -v cai-ws964-data:/home/cai/.local/share/cai \
    -v cai-ws964-workspace:/home/cai/workspace \
    cai:ws964-test >/dev/null
}
wait_ok() {
  for _ in $(seq 1 30); do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:49381/bat-dau || true)
    [ "$code" = 200 ] && { echo "bat-dau 200"; return; }
    sleep 2
  done
  echo "bat-dau khong len 200" >&2; docker logs cai-ws964-test >&2; exit 1
}
run_cai; wait_ok
docker exec cai-ws964-test id
docker port cai-ws964-test
docker exec cai-ws964-test sh -c 'echo marker-ws964 > /home/cai/.local/share/cai/marker.txt'
docker rm -f cai-ws964-test >/dev/null
run_cai; wait_ok
marker=$(docker exec cai-ws964-test cat /home/cai/.local/share/cai/marker.txt)
[ "$marker" = marker-ws964 ] && echo "du lieu con sau khi tao lai container: OK"
echo "WS964 Docker test: PASS"
