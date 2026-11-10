#!/bin/bash
# QNX Trusted Disk (QTD) for the VitalLoop binaries: a qnx6 image holding them is wrapped in a QTD container signed
# with an ed448 key (mkqfs qtd), attached on the target through a loopback disk, verified by fs-qtd with the public key
# and mounted read-only. A tampered container (one byte changed inside a binary) is caught when that block is read.
# (The image's own system partition cannot use QTD here: devb-eide does not expose partition type 185; docs/BUILD.md.)
#   scripts/qtd-demo.sh <ssh key> [ssh port]     needs build-qnx/; the signing key is made in a temporary directory
set -eo pipefail
KEY=${1:?usage: qtd-demo.sh <ssh key> [ssh port]}
R="ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -p ${2:-2222} -i $KEY root@localhost"
cd "$(dirname "$0")/.."; W=$(mktemp -d)
{ echo "[blksize=4096]"; echo "[num_sectors=98304]"; echo "[uid=0 gid=0 dperms=755 type=dir] /"
  echo "[uid=0 gid=0 dperms=755 type=dir] /bin"; echo "[uid=0 gid=0 perms=555]"
  for b in vl-pump vl-patient vl-guardian vl-controller vl-monitor vl-bedctl; do echo "bin/$b=$PWD/build-qnx/$b"; done; } > $W/vl.build
mkqnx6fsimg $W/vl.build $W/vl.qnx6 >/dev/null
openssl genpkey -algorithm ed448 -out $W/priv.pem && openssl pkey -in $W/priv.pem -pubout -out $W/pub.pem
mkqfs qtd -B 4096 -H sha512-256 -K $W/priv.pem -S eddsa-448 -o $W/vl-signed.qtd $W/vl.qnx6 >/dev/null
# tampered copy: flip one byte inside vl-guardian's data (found by its content in the qnx6 image)
cp $W/vl-signed.qtd $W/vl-tampered.qtd
OFF=$(python3 -c "import sys; d=open('$W/vl.qnx6','rb').read(); g=open('build-qnx/vl-guardian','rb').read(); print(d.find(g[4096:4160]))")
printf '\x55' | dd of=$W/vl-tampered.qtd bs=1 seek=$OFF conv=notrunc 2>/dev/null
tar -cf - -C $W vl-signed.qtd vl-tampered.qtd pub.pem | $R 'mkdir -p /data/qtd && tar -xf - -C /data/qtd'
tar -cf - -C "${QNX_TARGET:?source qnxsdp-env.sh}/x86_64" lib/dll/fs-qtd.so | $R 'tar -xf - -C /data/qtd'
for img in vl-signed vl-tampered; do
  echo "== $img.qtd"
  $R "umount /data/vault 2>/dev/null; umount /dev/vlt0-fs 2>/dev/null; slay -f devb-loopback 2>/dev/null; sleep 1
    LD_LIBRARY_PATH=/data/qtd/lib/dll:/proc/boot:/system/lib:/system/lib/dll nohup devb-loopback loopback ro,fd=/data/qtd/$img.qtd,prefix=vlt > /dev/null 2>&1 < /dev/null &
    sleep 3; mount -t qtd -o key=/data/qtd/pub.pem /dev/vlt0 /dev/vlt0-fs && echo 'qtd: signature verified, container mounted'
    mount -t qnx6 -o ro /dev/vlt0-fs /data/vault && ls -l /data/vault/bin
    for b in /data/vault/bin/*; do cat \$b > /dev/null 2>/tmp/qtd.err && echo \"read ok: \$b\" || echo \"read REFUSED: \$b (\$(cat /tmp/qtd.err))\"; done" || true
done
rm -rf $W
