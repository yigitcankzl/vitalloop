#!/bin/bash
# Cross-build the VitalLoop QNX processes into build-qnx/ (needs: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-qnx.sh [pulse qnx install dir]   with a Pulse install, also builds vl-patient-pulse
# ARCH=aarch64le builds for 64-bit Arm into build-qnx-aarch64le/ (default x86_64 into build-qnx/).
set -eo pipefail
cd "$(dirname "$0")/.."
ARCH=${ARCH:-x86_64}; B=build-qnx$([ "$ARCH" = x86_64 ] || echo "-$ARCH")
mkdir -p $B
CXX="q++ -Vgcc_nto${ARCH}_cxx -std=gnu++17 -O2 -Wall"
rm -f $B/SOURCE; ID=$(scripts/qnx-src-id.sh)  # the sources built, written once every binary is (deploy-qnx.sh checks it)
for p in vl_pump vl_patient vl_guardian vl_controller vl_monitor vl_bedctl  vl_arm vl_armctl vl_t1d vl_knee vl_kneectl vl_hostlink; do
  $CXX qnx/$p.cpp -o $B/$(echo $p | tr _ -) -lsocket $([ $p = vl_guardian ] && echo -lcrypto -lslog2)
done
if [ -n "$1" ]; then
  Q=$1
  $CXX -DVL_PULSE -I"$Q/include" -I"$Q/include/pulse" qnx/vl_patient.cpp -o $B/vl-patient-pulse \
    -L"$Q/lib" -Wl,--start-group -lPulse -lprotobuf -lutf8_validity -lutf8_range \
    $(ls "$Q"/lib/libabsl_*.a | sed 's|.*/lib\(.*\)\.a|-l\1|') -Wl,--end-group
fi
echo "$ID" > $B/SOURCE
ls -la $B
