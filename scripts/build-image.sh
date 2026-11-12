#!/bin/bash
# Build a QNX 8.0 x86_64 QEMU image with mkqnximage (needs the SDP environment: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-image.sh <empty or existing image dir> <ssh public key>
# Adds sshd-auth (the SDP's OpenSSH needs it; the stock template omits it) and slm/slmctl,
# with a 400 MB /data partition for Pulse. Extra mkqnximage options can be passed in EXTRA_OPTS.
# VL_HARDEN=1 (docs/hardening.md, "After the hardened image"; build it in a new image dir, since mkqnximage keeps options):
#   sshd key-only (KbdInteractiveAuthentication no, AuthenticationMethods publickey: PAM never checks a password),
#   no qnxuser/user1..6 accounts (the components' uids stay numeric), a random root password per build, rootish locked,
#   ssh host keys made on first boot, no qconn (neither started nor shipped), /data, /system and /boot mounted nosuid.
#   The template edits run as mkqnximage's GENERATE_SCRIPT hook: this script, called with "postgen" in the image dir.
set -eo pipefail
if [ "${1:-}" = postgen ]; then
  B=output/build
  grep -q '^KbdInteractiveAuthentication' $B/system.build ||
    sed -i 's/^PasswordAuthentication no$/&\nKbdInteractiveAuthentication no\nAuthenticationMethods publickey/' $B/system.build
  sed -i '/^bin\/qconn=/d' $B/system.build
  sed -i -E '/^[[:space:]]*(on -T qconn_t -u [0-9]+:[0-9]+ )?qconn[[:space:]]*$/d' $B/startup.sh
  sed -i -E 's#^(mount -t qnx6) (/dev/[^ ]+ /boot)#\1 -o nosuid \2#; s#(mount -t qnx6 -o noatime)( +/dev/[^ ]+ /system)#\1,nosuid\2#' $B/mount_fs.sh
  sed -i 's/^rootish:[^:]*:/rootish:*:/' $B/shadow
  exit 0
fi
SELF=$(realpath "$0")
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
# dumper: the template starts it at priority 10, below the Pulse patient's compute thread (12). A crashed process stays
# until its core is written, and on a busy CPU that held a guardian restart for up to 4 s: run it at 20 instead.
grep -q 'vitalloop: dumper' local/snippets/post_start.custom || printf '%s\n' '# vitalloop: dumper above the patient model' \
  'slay -f dumper; on -T dumper_t -u 30:30 -p 20 dumper -d /data/var/dumper -M 1000 -D cores' >> local/snippets/post_start.custom
HARDEN=
if [ -n "${VL_HARDEN:-}" ]; then  # options.custom is rewritten above on every run, so this line never accumulates
  echo "GENERATE_SCRIPT=$SELF" >> local/snippets/options.custom
  HARDEN="--users=root/$(od -An -N12 -tx1 /dev/urandom | tr -d ' \n') --sshd-pregen=no --secure-data=nosuid"
fi
mkqnximage --type=qemu --arch=$A --ssh-ident="$KEY" --data-size=400 $HARDEN ${EXTRA_OPTS:-} --build
if [ -n "${VL_HARDEN:-}" ]; then  # mkqnximage ignores the hook's exit status: check that the edits reached the image
  B=output/build
  grep -q '^KbdInteractiveAuthentication no' $B/system.build && ! grep -q qconn $B/startup.sh $B/system.build &&
    [ "$(grep -cE 'nosuid.* /(boot|system|data)' $B/mount_fs.sh)" -ge 4 ] && ! grep -qE '^(qnxuser|user[1-6]):' $B/passwd ||
    { echo "VL_HARDEN: the hardening edits are missing from $DIR/$B (did the mkqnximage template change?)"; exit 1; }
  echo "VL_HARDEN: key-only sshd, no demo accounts, no qconn, nosuid mounts; host keys are made on first boot"
fi
