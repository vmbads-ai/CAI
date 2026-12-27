#!/usr/bin/env bash
# Cai Obscura ban ghim v0.2.9 de CAI doc trang cong khai trong hop cach ly.
# Binary nam o .local-tools/ (khong commit). Ban moi phai xet an toan lai
# truoc khi doi VERSION/SHA256 o day. Xem docs/WS919-EVIDENCE.md.
set -euo pipefail

VERSION="v0.2.9"
SHA256="c96b3997f6a9993b113d3f680d4c0799583dace51bc6329803b34d9ec9c71b25"
ASSET="obscura-x86_64-linux.tar.gz"
URL="https://github.com/h4ckf0r0day/obscura/releases/download/$VERSION/$ASSET"

[ "$(uname -m)" = "x86_64" ] || { echo "Chi ho tro x86_64" >&2; exit 2; }
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$REPO_ROOT/.local-tools/obscura-$VERSION"
mkdir -p "$DEST"

if [ -x "$DEST/obscura" ] && [ "$("$DEST/obscura" --version 2>/dev/null)" = "obscura 0.2.9" ]; then
  echo "Obscura 0.2.9 da cai o $DEST"
  exit 0
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/$ASSET" "$URL"
echo "$SHA256  $TMP/$ASSET" | sha256sum -c -
# Goi chi duoc chua dung 2 file binary da xet.
LIST="$(tar -tzf "$TMP/$ASSET" | sort)"
[ "$LIST" = "$(printf 'obscura\nobscura-worker')" ] || {
  echo "Goi Obscura co file la, dung cai" >&2; exit 3; }
tar -xzf "$TMP/$ASSET" -C "$DEST"
chmod +x "$DEST/obscura" "$DEST/obscura-worker"
[ "$("$DEST/obscura" --version)" = "obscura 0.2.9" ] || {
  echo "Phien ban Obscura khong dung ban ghim" >&2; exit 3; }
echo "Da cai Obscura 0.2.9 o $DEST"
echo "Doc tin: scripts/cai-obscura-read.sh <https-url> [text|markdown|links]"
