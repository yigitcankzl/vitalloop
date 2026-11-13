#!/bin/bash
# One command to a running demo.
#   scripts/demo.sh            no QNX needed: serve the repository and open the landing page (recorded QNX runs)
#   scripts/demo.sh qnx        live on QNX 8.0: build the QNX binaries if missing, boot the secured QEMU image, deploy the
#                              stack with the Pulse patient, wait for the first frame and open the live dashboard
# Environment for `qnx` (defaults match docs/BUILD.md): IMG (secured image dir), KEY (ssh key), PULSE (Pulse data dir,
# or - for the simplified patient), PULSE_QNX (Pulse QNX install, for vl-patient-pulse), SSH_PORT, HTTP_PORT.
set -eo pipefail
cd "$(dirname "$0")/.."
open_url() { if [ -z "$NO_OPEN" ] && command -v xdg-open >/dev/null; then xdg-open "$1" >/dev/null 2>&1; else echo "open $1"; fi; }  # NO_OPEN=1: print only

if [ "${1:-replay}" = replay ]; then
  PORT=${PORT:-8000}
  echo "serving $(pwd) on http://localhost:$PORT (Ctrl-C to stop)"
  (sleep 1; open_url "http://localhost:$PORT/web/app/index.html") &
  exec python3 -m http.server "$PORT" --bind 127.0.0.1
fi

IMG=${IMG:-../qnx-vm-secure} KEY=${KEY:-../qnx-vm-key} PULSE=${PULSE:-../third_party/pulse-build/install/bin}
PULSE_QNX=${PULSE_QNX:-../third_party/pulse-build-qnx/install} SSH_PORT=${SSH_PORT:-2223} HTTP_PORT=${HTTP_PORT:-8090}
[ -n "$QNX_TARGET" ] || { echo "source ~/qnx800/qnxsdp-env.sh first"; exit 1; }
[ -d "$IMG/output" ] || { echo "no image in $IMG: EXTRA_OPTS=\"--secpol=secure --policy=\$PWD/policy/vitalloop.pol\" scripts/build-image.sh $IMG $KEY.pub"; exit 1; }
[ -x build-qnx/vl-guardian ] || scripts/build-qnx.sh "$([ "$PULSE" = - ] || echo "$PULSE_QNX")"
if [ -f "$IMG/output/qemu.pid" ] && kill -0 "$(cat "$IMG/output/qemu.pid")" 2>/dev/null; then
  echo "the target is already running (pid $(cat "$IMG/output/qemu.pid"))"
else
  CPUS=1 SSH_PORT=$SSH_PORT HTTP_PORT=$HTTP_PORT nohup scripts/run-qemu.sh "$IMG" > "$IMG/output/qemu-demo.log" 2>&1 &
  disown
  echo -n "booting QNX 8.0 "
  for _ in $(seq 60); do ssh -q -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=3 -p "$SSH_PORT" -i "$KEY" root@127.0.0.1 true 2>/dev/null && break; echo -n .; sleep 2; done; echo
fi
VL_PF=1 SLM_CONFIG=vitalloop-secpol.slm.xml scripts/deploy-qnx.sh "$KEY" "$PULSE" "$SSH_PORT"
echo -n "waiting for the first frame "
for _ in $(seq 60); do curl -sf -m 3 "http://localhost:$HTTP_PORT/latest" >/dev/null && break; echo -n .; sleep 1; done; echo
echo "live dashboard: http://localhost:$HTTP_PORT/   (inject faults from its buttons; stop the target: kill \$(cat $IMG/output/qemu.pid))"
open_url "http://localhost:$HTTP_PORT/"
