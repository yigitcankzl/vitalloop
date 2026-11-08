#!/bin/bash
# Build a QNX 8.0 x86_64 QEMU image with mkqnximage (needs the SDP environment: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-image.sh <empty or existing image dir> <ssh public key>
# Adds sshd-auth (the SDP's OpenSSH needs it; the stock template omits it) and slm/slmctl,
# with a 400 MB /data partition for Pulse. Extra mkqnximage options can be passed in EXTRA_OPTS.
set -eo pipefail
DIR=${1:?usage: build-image.sh <image dir> <ssh pubkey>}; KEY=$(realpath "${2:?ssh public key}")
mkdir -p "$DIR" && cd "$DIR"
A=${ARCH:-x86_64}  # ARCH=aarch64le for a 64-bit Arm image
[ -d local ] || mkqnximage --type=qemu --arch=$A --ssh-ident="$KEY" --build >/dev/null  # creates local/
grep -q sshd-auth local/snippets/system_files.custom || echo 'bin/sshd-auth=usr/libexec/sshd-auth' >> local/snippets/system_files.custom
grep -q sshd-auth local/snippets/ifs_start.custom || echo 'procmgr_symlink /system/bin/sshd-auth /usr/libexec/sshd-auth' >> local/snippets/ifs_start.custom
# SLM (service launcher) runs the VitalLoop processes and restarts the controller when it dies.
grep -q 'bin/slm=' local/snippets/system_files.custom || printf 'bin/slm=usr/sbin/slm\nbin/slmctl=bin/slmctl\n' >> local/snippets/system_files.custom
# With a security policy, cap non-root priorities below the guardian (procnto -P39): a controller cannot raise itself
# above the guardian, pump or patient, whose types are granted those priorities explicitly in the policy.
case "${EXTRA_OPTS:-}" in *--policy=*) echo 'PROC_OPTIONS=-P39' > local/snippets/options.custom ;; *) rm -f local/snippets/options.custom ;; esac
# VL_PATHTRUST=1 (with a policy): procnto -qt, only the IFS and file systems mounted -o trusted may provide code to a
# process without the untrusted_exec ability (no VitalLoop type has it; deploy with VL_QTD=1 to run from the signed container)
[ -n "${VL_PATHTRUST:-}" ] && echo 'PROC_OPTIONS="-P39 -qt"' > local/snippets/options.custom
mkqnximage --type=qemu --arch=$A --ssh-ident="$KEY" --data-size=400 ${EXTRA_OPTS:-} --build
