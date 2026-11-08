#!/bin/bash
# Patient records at rest, encrypted with QNX fsencrypt: a 16 MB qnx6 file system on a loopback disk (/data/vault.img),
# mounted with crypto=enable, an AES-256-XTS domain for the black-box archive, then locked (files unreadable) and
# unlocked again. Runs as the operator on a secured target (policy: mem_lock, rsrcdbmgr, vfs/mount-blk, attach of /dev/vlt0).
#   scripts/vault-demo.sh <ssh key> [ssh port]       (fsencrypt and mkqnx6fs are copied from the SDP: not in the image)
set -eo pipefail
KEY=${1:?usage: vault-demo.sh <ssh key> [ssh port]}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${2:-2222} -i $KEY root@localhost"
tar -cf - -C "${QNX_TARGET:?source qnxsdp-env.sh}/x86_64" sbin/fsencrypt sbin/mkqnx6fs usr/lib/libfscrypto.so.1 | $R 'mkdir -p /data/fse && tar -xf - -C /data/fse'
$R 'F="env LD_LIBRARY_PATH=/data/fse/usr/lib /data/fse/sbin/fsencrypt"; K=+vitalloop-demo-passphrase
[ -e /dev/vlt0 ] || { [ -e /data/vault.img ] || toybox truncate -s 16M /data/vault.img
  slay -f devb-loopback 2>/dev/null; nohup devb-loopback loopback fd=/data/vault.img,prefix=vlt > /tmp/vault-lo.err 2>&1 < /dev/null & sleep 3
  /data/fse/sbin/mkqnx6fs -q /dev/vlt0; }
mkdir -p /data/vault; mount | grep -q /data/vault || mount -t qnx6 -o crypto=enable /dev/vlt0 /data/vault
echo "# check: encryption support on the vault"; $F -p /data/vault -c check
echo "# create domain 10 (AES-256-XTS), assign the archive directory to it"
$F -p /data/vault -c query -d 10 2>&1 | grep -q UNUSED && $F -p /data/vault -c create -d 10 -t 1 -k $K
$F -p /data/vault -c query -d 10
rm -rf /data/vault/blackbox; mkdir -p /data/vault/blackbox; $F -p /data/vault/blackbox -c set -d 10
echo "# domain of the archive directory:"; $F -p /data/vault/blackbox -c get
cp /data/vitalloop/log/blackbox.log /data/vault/blackbox/ 2>/dev/null; echo "archived $(date): VitalLoop black box" >> /data/vault/blackbox/blackbox.log
echo "# unlocked: the archive reads"; tail -1 /data/vault/blackbox/blackbox.log
echo "# lock domain 10"; $F -p /data/vault -c lock -d 10; $F -p /data/vault -c query -d 10
echo "# locked: reading the archive"; cat /data/vault/blackbox/blackbox.log > /dev/null && echo READABLE || echo "refused (exit $?)"
echo "# unlock with the key"; $F -p /data/vault -c unlock -d 10 -k $K; tail -1 /data/vault/blackbox/blackbox.log'
