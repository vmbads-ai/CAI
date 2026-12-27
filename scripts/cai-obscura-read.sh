#!/usr/bin/env bash
# Doc trang web cong khai bang Obscura (ban ghim v0.2.9) trong hop cach ly.
# Chi https cong khai: khong dang nhap, khong secret/cookie that, khong
# --stealth, khong --allow-private-network, khong tim kiem ngoai.
# Ton trong robots.txt. Dung: cai-obscura-read.sh <https-url> [text|markdown|links]
set -euo pipefail

URL="${1:-}"
FORMAT="${2:-text}"
case "$FORMAT" in
  text|markdown|links) ;;
  *) echo "Dinh dang chi text|markdown|links" >&2; exit 2 ;;
esac
case "$URL" in
  https://*) ;;
  *) echo "Chi doc URL https cong khai" >&2; exit 2 ;;
esac
case "$URL" in
  *[[:space:]]*|*\"*|*\'*|*\`*) echo "URL khong hop le" >&2; exit 2 ;;
esac
AUTHORITY="${URL#https://}"
AUTHORITY="${AUTHORITY%%/*}"
HOST="${AUTHORITY%%:*}"
case "$AUTHORITY" in
  *@*) echo "URL co thong tin dang nhap: tu choi" >&2; exit 2 ;;
esac
HOST_LC="$(printf '%s' "$HOST" | tr '[:upper:]' '[:lower:]')"
case "$HOST_LC" in
  localhost|*.localhost|*.local|*.ts.net|*.internal|*.home|*.lan)
    echo "Chi doc trang cong khai, khong doc mang noi bo" >&2; exit 2 ;;
esac
# IP literal rieng/loopback/link-local/CGNAT: chan truoc mang
# (Obscura cung chan SSRF mac dinh, day la lop chan som).
if printf '%s' "$HOST_LC" | grep -Eq '^(127\.|10\.|192\.168\.|169\.254\.|0\.|::1|\[::1\]|\[fe80:|\[fc|\[fd)'; then
  echo "Chi doc trang cong khai, khong doc mang noi bo" >&2; exit 2
fi
if printf '%s' "$HOST_LC" | grep -Eq '^172\.(1[6-9]|2[0-9]|3[01])\.'; then
  echo "Chi doc trang cong khai, khong doc mang noi bo" >&2; exit 2
fi
if printf '%s' "$HOST_LC" | grep -Eq '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.'; then
  echo "Chi doc trang cong khai, khong doc mang noi bo" >&2; exit 2
fi

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="${CAI_OBSCURA_DIR:-$REPO_ROOT/.local-tools/obscura-v0.2.9}"
if [ ! -x "$BIN_DIR/obscura" ]; then
  echo "Chua cai Obscura. Chay: scripts/cai-obscura-install.sh" >&2
  exit 3
fi
command -v bwrap >/dev/null || { echo "Thieu bwrap (hop cach ly)" >&2; exit 3; }

# Hop cach ly: home trong, khong thay file that, chi /usr + binary + DNS/cert.
# Mang mo de doc web; Obscura chan SSRF mac dinh (khong co co mo mang rieng).
exec timeout --signal=TERM 50 bwrap \
  --unshare-all --share-net --die-with-parent --new-session \
  --clearenv \
  --setenv HOME /tmp/home \
  --setenv TMPDIR /tmp \
  --setenv PATH /usr/bin:/bin \
  --setenv LANG C.UTF-8 \
  --ro-bind /usr /usr \
  --symlink usr/bin /bin \
  --symlink usr/bin /sbin \
  --symlink usr/lib /lib \
  --symlink usr/lib /lib64 \
  --proc /proc \
  --dev /dev \
  --tmpfs /tmp \
  --tmpfs /home \
  --dir /tmp/home \
  --ro-bind "$BIN_DIR" /opt/obscura \
  --ro-bind /etc/resolv.conf /etc/resolv.conf \
  --ro-bind /etc/ssl /etc/ssl \
  --chdir /tmp \
  /opt/obscura/obscura --obey-robots fetch "$URL" \
    --dump "$FORMAT" --timeout 30 --wait 3
