#!/bin/sh
# WS794: script mot lan hep cho Owner — mo quyen ghi .cai-agy cho muse-cai
# de monitor-status.json ghi duoc. Chi dung thu muc nay, khong sudo toan he.
# Chay bang user mee:  sh tools/cai-monitor/fix-monitor-acl.sh
# Rollback: setfacl -x u:muse-cai .cai-agy && setfacl -d -x u:muse-cai .cai-agy
set -eu
cd "$(dirname "$0")/../.."
mkdir -p .cai-agy
setfacl -m u:muse-cai:rwx .cai-agy
setfacl -d -m u:muse-cai:rwx .cai-agy
echo "OK: muse-cai ghi duoc .cai-agy (kiem tra: getfacl .cai-agy)"
