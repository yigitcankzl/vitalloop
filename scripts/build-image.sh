#!/bin/bash
# Build a QNX 8.0 x86_64 QEMU image with mkqnximage (needs the SDP environment: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-image.sh <empty or existing image dir> <ssh public key>
# Adds sshd-auth (the SDP's OpenSSH needs it; the stock template omits it) and slm/slmctl,
# with a 400 MB /data partition for Pulse. Extra mkqnximage options can be passed in EXTRA_OPTS.
set -eo pipefail
DIR=${1:?usage: build-image.sh <image dir> <ssh pubkey>}; KEY=$(realpath "${2:?ssh public key}")
mkdir -p "$DIR" && cd "$DIR"
[ -d local ] || mkqnximage --type=qemu --arch=x86_64 --ssh-ident="$KEY" --build >/dev/null  # creates local/
grep -q sshd-auth local/snippets/system_files.custom || echo 'bin/sshd-auth=usr/libexec/sshd-auth' >> local/snippets/system_files.custom
grep -q sshd-auth local/snippets/ifs_start.custom || echo 'procmgr_symlink /system/bin/sshd-auth /usr/libexec/sshd-auth' >> local/snippets/ifs_start.custom
# SLM (service launcher) runs the VitalLoop processes and restarts the controller when it dies.
grep -q 'bin/slm=' local/snippets/system_files.custom || printf 'bin/slm=usr/sbin/slm\nbin/slmctl=bin/slmctl\n' >> local/snippets/system_files.custom
mkqnximage --type=qemu --arch=x86_64 --ssh-ident="$KEY" --data-size=400 ${EXTRA_OPTS:-} --build
