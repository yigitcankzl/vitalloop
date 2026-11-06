#!/bin/bash
# Boot a mkqnximage-built QNX 8.0 x86_64 image in QEMU with user-mode networking (no root, no bridge).
#   scripts/run-qemu.sh <image dir>      ssh: ssh -p 2222 root@localhost   dashboard: http://localhost:8080
# SSH_PORT / HTTP_PORT override the forwarded host ports (to run two VMs side by side); CPUS sets the vCPU count.
# Serial console goes to <image dir>/output/serial.log.
set -eo pipefail
cd "${1:?usage: run-qemu.sh <mkqnximage dir>}"
KVM=""; [ -w /dev/kvm ] && KVM="-enable-kvm -cpu host"
exec qemu-system-x86_64 $KVM -smp ${CPUS:-2} -m 1G -display none -monitor none \
  -serial file:output/serial.log -pidfile output/qemu.pid \
  -kernel output/ifs.bin -drive file=output/disk-qemu.vmdk,if=ide,id=drv0 \
  -netdev user,id=net0,hostfwd=tcp:127.0.0.1:${SSH_PORT:-2222}-:22,hostfwd=tcp:127.0.0.1:${HTTP_PORT:-8080}-:8080 \
  -device virtio-net-pci,netdev=net0 \
  -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-pci,rng=rng0
