#!/bin/bash
# WS928: cai bieu tuong CAI (vo Tauri) vao danh sach ung dung cua
# nguoi dung hien tai. Chay mot lan, khong can quyen quan tri,
# khong dung du lieu viec/cai dat. Go: xoa ~/.local/bin/cai va
# ~/.local/share/applications/ai.vmbads.cai.desktop.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
SRC="${1:-}"
if [ -z "$SRC" ]; then
  if [ -x "$ROOT/CAI-x86_64.AppImage" ]; then
    SRC="$ROOT/CAI-x86_64.AppImage"
  elif [ -x "$HERE/src-tauri/target/release/cai" ]; then
    SRC="$HERE/src-tauri/target/release/cai"
  else
    echo "Chua co ban vo CAI. Dung truoc: bash tools/cai-app/tauri/build-appimage.sh" >&2
    exit 1
  fi
fi

mkdir -p "$HOME/.local/bin" "$HOME/.local/share/applications"
install -m 0755 "$SRC" "$HOME/.local/bin/cai"
for size in 16 32 48 128; do
  dir="$HOME/.local/share/icons/hicolor/${size}x${size}/apps"
  mkdir -p "$dir"
  install -m 0644 "$ROOT/tools/cai-browser-extension/icon${size}.png" "$dir/cai.png"
done
mkdir -p "$HOME/.local/share/icons/hicolor/scalable/apps"
install -m 0644 "$ROOT/docs/user/images/cai-logo.svg" \
  "$HOME/.local/share/icons/hicolor/scalable/apps/cai.svg" 2>/dev/null || true
rm -f "$HOME/.local/share/applications/cai.desktop"
cat > "$HOME/.local/share/applications/ai.vmbads.cai.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=CAI
Comment=Trợ lý làm việc trên máy này — mở lên là dùng
Exec=$HOME/.local/bin/cai
Icon=cai
Terminal=false
Categories=Utility;
StartupNotify=true
StartupWMClass=ai.vmbads.cai
X-CAI-Unified-App=ws928-tauri
DESKTOP
command -v update-desktop-database >/dev/null 2>&1 \
  && update-desktop-database "$HOME/.local/share/applications" || true
command -v gtk-update-icon-cache >/dev/null 2>&1 \
  && gtk-update-icon-cache -f -t "$HOME/.local/share/icons/hicolor" >/dev/null 2>&1 || true
echo "Da cai bieu tuong CAI. Mo danh sach ung dung, bam CAI la dung."
