#!/bin/sh
# WS798: script mot lan hep cho Owner — mo mask ACL thu muc
# vendor-model-fallback de muse-cai pull/checkout duoc file plugin
# tracked (hien mask r-x chan ghi, git pull loi Permission denied).
# Chi dung thu muc nay, khong sudo toan he, khong dung file secret/local
# (model-profiles.json/status.json/log khong doi quyen noi dung).
# Chay bang user mee:  sh tools/cai-monitor/fix-vendor-acl.sh
# Rollback: setfacl -m m::r-x vendor-model-fallback
set -eu
cd "$(dirname "$0")/../.."
setfacl -m u:muse-cai:rwx,m::rwx vendor-model-fallback
setfacl -d -m u:muse-cai:rwx,m::rwx vendor-model-fallback
for f in index.js fallback-chain.json shared-model-core.mjs shared-snapshot.json; do
  [ -f "vendor-model-fallback/$f" ] && setfacl -m u:muse-cai:rw-,m::rw- "vendor-model-fallback/$f"
done
echo "OK: muse-cai ghi duoc vendor-model-fallback tracked files (kiem tra: getfacl vendor-model-fallback)"
