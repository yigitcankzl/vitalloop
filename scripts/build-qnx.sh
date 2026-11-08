#!/bin/bash
# Cross-build the VitalLoop QNX processes into build-qnx/ (needs: source ~/qnx800/qnxsdp-env.sh).
#   scripts/build-qnx.sh [pulse qnx install dir]   with a Pulse install, also builds vl-patient-pulse
set -eo pipefail
cd "$(dirname "$0")/.."
mkdir -p build-qnx
CXX="q++ -Vgcc_ntox86_64_cxx -std=gnu++17 -O2 -Wall"
for p in vl_pump vl_patient vl_guardian vl_controller vl_monitor; do
  $CXX qnx/$p.cpp -o build-qnx/$(echo $p | tr _ -) -lsocket $([ $p = vl_guardian ] && echo -lcrypto -lslog2)
done
if [ -n "$1" ]; then
  Q=$1
  $CXX -DVL_PULSE -I"$Q/include" -I"$Q/include/pulse" qnx/vl_patient.cpp -o build-qnx/vl-patient-pulse \
    -L"$Q/lib" -Wl,--start-group -lPulse -lprotobuf -lutf8_validity -lutf8_range \
    $(ls "$Q"/lib/libabsl_*.a | sed 's|.*/lib\(.*\)\.a|-l\1|') -Wl,--end-group
fi
ls -la build-qnx
