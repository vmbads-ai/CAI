#!/bin/sh
# Run once by Ethan with sudo. Installs narrow bridge; no SSH to mee, no token access.
set -eu
[ "$(id -u)" = 0 ] || { echo 'Run with sudo'; exit 1; }
SRC=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
install -o root -g root -m 0755 "$SRC/cai-agy" /usr/local/sbin/cai-agy
printf '%s\n' 'muse-cai ALL=(mee) NOPASSWD: /usr/local/sbin/cai-agy' > /etc/sudoers.d/cai-agy
chown root:root /etc/sudoers.d/cai-agy; chmod 0440 /etc/sudoers.d/cai-agy
visudo -cf /etc/sudoers.d/cai-agy
install -d -o muse-cai -g muse-cai -m 0755 /home/user/linux-setup/.cai-agy/inbox
install -d -o mee -g mee -m 0755 /home/user/linux-setup/.cai-agy
echo 'Installed. Test: sudo -u muse-cai sudo -n -u mee /usr/local/sbin/cai-agy --help'
