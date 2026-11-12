#!/bin/bash
# Boot a mkqnximage-built QNX 8.0 x86_64 image in QEMU with user-mode networking (no root, no bridge).
#   scripts/run-qemu.sh <image dir>      ssh: ssh -p 2222 root@localhost   dashboard: http://localhost:8080
# SSH_PORT / HTTP_PORT override the forwarded host ports (to run two VMs side by side); CPUS sets the vCPU count;
# ARCH=aarch64le boots a 64-bit Arm image (QEMU_BIN = path to qemu-system-aarch64; emulated, so much slower).
# BED2_PORT forwards the second bed's dashboard (ICU mode, port 8082 on the target); MEM sets the RAM (default 1G).
# Serial console goes to <image dir>/output/serial.log.
# VL_SER2=/tmp/vl-ser2.sock adds a second serial port (COM2, the guest's /dev/ser2) on that Unix socket (QEMU listens, does
#   not wait for a client, and drops output while none is connected): the host link of tests/host_timed_faults.py. Opt-in,
#   since two VMs side by side would otherwise share one socket path. x86_64 only.
set -eo pipefail
cd "${1:?usage: run-qemu.sh <mkqnximage dir>}"
if [ "${ARCH:-x86_64}" = aarch64le ]; then  # 64-bit Arm guest, emulated (TCG): QEMU_BIN can point at qemu-system-aarch64
  exec ${QEMU_BIN:-qemu-system-aarch64} -machine virt-4.2 -cpu cortex-a57 -smp ${CPUS:-2} -m ${MEM:-1G} -display none -monitor none \
    -serial file:output/serial.log -pidfile output/qemu.pid -kernel output/ifs.bin \
    -drive file=output/disk-qemu.vmdk,if=none,id=drv0 -device virtio-blk-device,drive=drv0 \
    -netdev user,id=net0,hostfwd=tcp:127.0.0.1:${SSH_PORT:-2222}-:22,hostfwd=tcp:127.0.0.1:${HTTP_PORT:-8080}-:8080 \
    -device virtio-net-device,netdev=net0 -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-device,rng=rng0
fi
KVM=""; [ -w /dev/kvm ] && KVM="-enable-kvm -cpu host"
SER2=(); [ -z "${VL_SER2:-}" ] || SER2=(-chardev "socket,id=vl,path=$VL_SER2,server=on,wait=off" -serial chardev:vl)
exec qemu-system-x86_64 $KVM -smp ${CPUS:-2} -m ${MEM:-1G} -display none -monitor none \
  -serial file:output/serial.log "${SER2[@]}" -pidfile output/qemu.pid \
  -kernel output/ifs.bin -drive file=output/disk-qemu.vmdk,if=ide,id=drv0 \
  -netdev user,id=net0,hostfwd=tcp:127.0.0.1:${SSH_PORT:-2222}-:22,hostfwd=tcp:127.0.0.1:${HTTP_PORT:-8080}-:8080${BED2_PORT:+,hostfwd=tcp:127.0.0.1:$BED2_PORT-:8082} \
  -device virtio-net-pci,netdev=net0 \
  -object rng-random,filename=/dev/urandom,id=rng0 -device virtio-rng-pci,rng=rng0
