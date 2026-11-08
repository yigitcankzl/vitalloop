#!/bin/bash
# Build the Pulse Physiology Engine for QNX 8.0 and link VitalLoop's pulse_scenario against it.
#   scripts/build-pulse-qnx.sh <pulse src> <native pulse build dir> <qnx pulse build dir>
# ARCH=aarch64le builds for 64-bit Arm (default x86_64); the test program goes to build-qnx (or build-qnx-aarch64le).
# Needs: source ~/qnx800/qnxsdp-env.sh, CMake >= 3.31, and a finished native (host) Pulse build,
# whose protobuf-generated sources and data files are reused (protoc is not built for QNX).
# Pulse's HowToDriver fails on QNX (std::jthread); the libraries and PulseScenarioDriver build fine,
# so the build is allowed to fail there and headers are taken from the native install.
set -u
SRC=${1:?pulse src}; NATIVE=$(realpath "${2:?native build}"); OUT=${3:?qnx build dir}
HERE=$(cd "$(dirname "$0")/.." && pwd)
ARCH=${ARCH:-x86_64}; BQ=$HERE/build-qnx$([ "$ARCH" = x86_64 ] || echo "-$ARCH")
mkdir -p "$OUT" && cd "$OUT"
cmake -DCMAKE_BUILD_TYPE=Release -DCMAKE_TOOLCHAIN_FILE="$HERE/cmake/qnx-$ARCH.cmake" \
  -DPulse_JAVA_API=OFF -DPulse_PYTHON_API=OFF -DPulse_GEN_DATA=OFF -DPulse_NATIVE_BUILD_DIR="$NATIVE" "$SRC"
cmake --build . -j3 || echo "note: expected failure in HowToDriver; continuing with the built libraries"
Q=$PWD/install
[ -d "$Q/include/pulse" ] || cp -r "$NATIVE/install/include/pulse" "$Q/include/"
mkdir -p "$BQ"
q++ -Vgcc_nto${ARCH}_cxx -std=gnu++17 -O2 -I"$Q/include" -I"$Q/include/pulse" "$HERE/tests/pulse_scenario.cpp" \
  -o "$BQ/pulse_scenario" -L"$Q/lib" -Wl,--start-group -lPulse -lprotobuf -lutf8_validity -lutf8_range \
  $(ls "$Q"/lib/libabsl_*.a | sed 's|.*/lib\(.*\)\.a|-l\1|') -Wl,--end-group
