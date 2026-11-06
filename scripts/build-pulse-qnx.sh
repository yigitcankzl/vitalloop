#!/bin/bash
# Build the Pulse Physiology Engine for QNX 8.0 x86_64 and link VitalLoop's pulse_scenario against it.
#   scripts/build-pulse-qnx.sh <pulse src> <native pulse build dir> <qnx pulse build dir>
# Needs: source ~/qnx800/qnxsdp-env.sh, CMake >= 3.31, and a finished native (host) Pulse build,
# whose protobuf-generated sources and data files are reused (protoc is not built for QNX).
# Pulse's HowToDriver fails on QNX (std::jthread); the libraries and PulseScenarioDriver build fine,
# so the build is allowed to fail there and headers are taken from the native install.
set -u
SRC=${1:?pulse src}; NATIVE=$(realpath "${2:?native build}"); OUT=${3:?qnx build dir}
HERE=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$OUT" && cd "$OUT"
cmake -DCMAKE_BUILD_TYPE=Release -DCMAKE_TOOLCHAIN_FILE="$HERE/cmake/qnx-x86_64.cmake" \
  -DPulse_JAVA_API=OFF -DPulse_PYTHON_API=OFF -DPulse_GEN_DATA=OFF -DPulse_NATIVE_BUILD_DIR="$NATIVE" "$SRC"
cmake --build . -j3 || echo "note: expected failure in HowToDriver; continuing with the built libraries"
Q=$PWD/install
[ -d "$Q/include/pulse" ] || cp -r "$NATIVE/install/include/pulse" "$Q/include/"
mkdir -p "$HERE/build-qnx"
q++ -Vgcc_ntox86_64_cxx -std=gnu++17 -O2 -I"$Q/include" -I"$Q/include/pulse" "$HERE/tests/pulse_scenario.cpp" \
  -o "$HERE/build-qnx/pulse_scenario" -L"$Q/lib" -Wl,--start-group -lPulse -lprotobuf -lutf8_validity -lutf8_range \
  $(ls "$Q"/lib/libabsl_*.a | sed 's|.*/lib\(.*\)\.a|-l\1|') -Wl,--end-group
