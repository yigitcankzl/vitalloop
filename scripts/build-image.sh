#!/bin/sh
# Build a QNX 8.0 x86_64 QEMU image with mkqnximage (needs the SDP environment: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-image.sh <empty or existing image dir> <ssh public key>
# Adds sshd-auth, which the SDP's OpenSSH needs but the stock mkqnximage template omits.
set -e
DIR=${1:?usage: build-image.sh <image dir> <ssh pubkey>}; KEY=${2:?ssh public key}
mkdir -p "$DIR" && cd "$DIR"
[ -d local ] || mkqnximage --type=qemu --arch=x86_64 --ssh-ident="$KEY" --build >/dev/null  # creates local/
grep -q sshd-auth local/snippets/system_files.custom || echo 'bin/sshd-auth=usr/libexec/sshd-auth' >> local/snippets/system_files.custom
grep -q sshd-auth local/snippets/ifs_start.custom || echo 'procmgr_symlink /system/bin/sshd-auth /usr/libexec/sshd-auth' >> local/snippets/ifs_start.custom
mkqnximage --type=qemu --arch=x86_64 --ssh-ident="$KEY" --build
