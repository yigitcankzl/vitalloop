#!/usr/bin/env bash
# Re-renders the README and Devpost images in docs/media/ (and docs/twin-cpu-hog.png) from the committed recordings in
# docs/qnx-runs/, by screenshotting the web app (web/app, built from site/) in a headless Chromium. Run it again after re-recording a run.
#
#   scripts/render-media.sh            # all images
#   CHROME=/path/to/chrome-headless-shell JOBS=4 scripts/render-media.sh
#
# Needs python3 (serves the repository on a free localhost port for the duration of the run), ffmpeg (GIF) and a
# headless Chromium (default: the Playwright chrome-headless-shell; run with reduced motion, so nothing is mid-entrance under
# virtual time). Nothing is drawn here: every number in an image is
# what the page computes from the recording, at a fixed patient time given in the URL (paused).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUNS=$ROOT/docs/qnx-runs
OUT=$ROOT/docs/media
CHROME=${CHROME:-$HOME/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell}
JOBS=${JOBS:-$(( $(nproc) > 8 ? 8 : $(nproc) ))}
GIF_MAX=$((6 * 1024 * 1024))

for t in python3 ffmpeg; do command -v "$t" >/dev/null || { echo "render-media: $t not found" >&2; exit 1; }; done
[ -x "$CHROME" ] || CHROME=$(command -v google-chrome chromium chromium-browser 2>/dev/null | head -1)   # any installed Chrome runs headless too
[ -x "$CHROME" ] || { echo "render-media: no headless Chromium at $CHROME (set CHROME=...)" >&2; exit 1; }

TMP=$(mktemp -d)
PORT=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >"$TMP/server.log" 2>&1 &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null || true; wait "$SERVER" 2>/dev/null || true; rm -rf "$TMP"' EXIT
BASE=http://127.0.0.1:$PORT/web/app/index.html
for _ in $(seq 50); do python3 -c "import urllib.request as u; u.urlopen('$BASE')" 2>/dev/null && break; sleep .1; done

# shot <out.png> <width> <height> <url> [virtual-time budget, ms]; a headless run that hangs is killed and retried
# The 3D home hero (#/?still=<t> without solo) needs WebGL (software, SwiftShader) and must not get reduced motion: under
# virtual time the two together leave its canvas blank. It is paused at <t> anyway. Everything else renders as before.
shot() {
  local prof try opts=(--force-prefers-reduced-motion)
  case "$4" in *'#/?still='*solo=1*) ;; *'#/?still='*) opts=(--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist) ;; esac
  rm -f "$1"
  for try in 1 2 3 4 5 6; do
    prof=$(mktemp -d "$TMP/prof.XXXX")
    timeout -k 5 60 "$CHROME" --headless --no-sandbox "${opts[@]}" --hide-scrollbars --mute-audio --user-data-dir="$prof" --window-size="$2,$3" \
      --virtual-time-budget="${5:-6000}" --screenshot="$1" "$4" >/dev/null 2>&1 || true
    rm -rf "$prof"
    # the 3D canvas sometimes comes out empty in headless Chrome: take it again while the stage area is one flat colour
    if [ -s "$1" ] && [ "${opts[0]}" != --force-prefers-reduced-motion ] && ! python3 -I -c "import sys; from PIL import Image, ImageStat; im = Image.open(sys.argv[1]).convert('L'); w, h = im.size; sys.exit(ImageStat.Stat(im.crop((w // 4, h * 2 // 3, w * 3 // 4, h * 5 // 6))).stddev[0] < 2)" "$1"; then rm -f "$1"; fi
    [ -s "$1" ] && return 0
  done
  echo "render-media: no screenshot of $4" >&2; return 1
}
export -f shot; export CHROME TMP
note() { printf '  %-28s %8s  %s\n' "${1#"$ROOT"/}" "$(du -h "$1" | cut -f1)" "$2"; }
json() { python3 -I -c "import json, sys; h = json.load(open(sys.argv[1])); print($2)" "$RUNS/$1.json"; }

echo "render-media: serving $ROOT on port $PORT, $JOBS parallel renders"

# 1. The README hero: the two-patients panel of the home page (open-rogue-signal vs secure-rogue-signal, the same pair as
#    #/attack?tab=1), one frame per step of the page's own playback (1 s of patient time per frame until FAST_AFTER, 8 s
#    after it), played at the page's 20 frames/s, so the GIF runs at the speed its caption states.
DUO=$ROOT/site/src/pages/home/Duo.tsx   # not HOME: that would change the environment Chrome starts in
START=$(grep -oP 'START = \K[0-9]+' "$DUO"); FAST=$(grep -oP 'FAST_AFTER = \K[0-9]+' "$DUO"); T1=$(grep -oP 'T1 = \K[0-9]+' "$DUO")
mkdir -p "$TMP/gif"
n=0; t=$START
while :; do
  printf '%s %s/gif/%04d.png\n' "$t" "$TMP" "$n"; n=$((n + 1))
  [ "$t" -ge "$T1" ] && break
  t=$(( t + (t < FAST ? 1 : 8) )); [ "$t" -gt "$T1" ] && t=$T1
done > "$TMP/gif.list"
echo "render-media: $n GIF frames, patient time $START..$T1 s"
xargs -P "$JOBS" -L 1 bash -c 'shot "$1" 960 660 "'"$BASE"'#/?still=$0&solo=1" 3000' < "$TMP/gif.list"
last=$(printf '%s/gif/%04d.png' "$TMP" $((n - 1)))
for i in $(seq 0 59); do cp "$last" "$(printf '%s/gif/%04d.png' "$TMP" $((n + i)))"; done   # hold the end for 3 s
ffmpeg -v error -y -framerate 20 -i "$TMP/gif/%04d.png" \
  -vf 'split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle' \
  -loop 0 "$OUT/two-patients.gif"
size=$(stat -c %s "$OUT/two-patients.gif")
[ "$size" -le "$GIF_MAX" ] || echo "render-media: WARNING two-patients.gif is $size bytes (> 6 MB)" >&2

# 2. Stills, each paused at a patient time taken from the recordings.
OR_T=""
if [ -s "$RUNS/or-arm-unguarded.json" ]; then
  TEAR=$(json or-arm-unguarded 'next((f["t"] for f in h if "vessel torn" in (f.get("event") or "")), next(f["t"] for f in h if (f.get("arm") or {}).get("torn")))')  # the frame whose event reports the tear, as the .txt and the arm page
  OR_T=$(json or-arm-unguarded '[f["t"] for f in h if (f.get("tear") or 0) > 0][-1]')   # the last bleeding frame: the full loss, still bleeding
else echo "render-media: or-arm still skipped (no or-arm-unguarded recording)" >&2; fi
STILLS=(
  "$OUT/home.png|1920|1080|$BASE#/?still=$T1|open-rogue-signal + secure-rogue-signal, t=$T1"
  "$OUT/hero-3d.png|1920|1600|$BASE#/?still=903.3|open-rogue-signal + secure-rogue-signal, t=903.3 (the refusal frame)"
  "$OUT/attack.png|1920|1080|$BASE#/attack?tab=1&t=$T1|open-rogue-signal + secure-rogue-signal, t=$T1"
  "$OUT/monitor-icu.png|1920|1080|$BASE#/product/bedside?run=secure-bed-icu&t=1847|secure-bed-icu, t=1847"
  "$OUT/monitor-apnea.png|1920|1080|$BASE#/product/bedside?run=secure-bed-apnea&t=1223|secure-bed-apnea, t=1223"
  "$ROOT/docs/twin-cpu-hog.png|1920|1080|$BASE#/qnx?part=twin&replay=1&still=2400|twin-cpu-hog-L + twin-cpu-hog-R, t=2400"
)
[ -n "$OR_T" ] && STILLS+=("$OUT/or-arm.png|1920|1080|$BASE#/product/arm?t=$OR_T|or-arm-guarded + or-arm-unguarded, t=$OR_T (tear at $TEAR)")
# the therapies page: one image per panel whose recording is committed
for p in "anes:or-anesthesia" "ins:ap-overdose ap-overdose-unguarded" "knee:exo-plan exo-flat"; do
  id=${p%%:*}; have=()
  for r in ${p#*:}; do [ -s "$RUNS/$r.json" ] && have+=("$r"); done
  if [ ${#have[@]} -eq 0 ]; then echo "render-media: devices panel '$id' skipped (no recording: ${p#*:})"; continue; fi
  STILLS+=("$OUT/devices-$id.png|1920|1080|$BASE#/product?panel=$id&t=2400&solo=1|${have[*]}, t=2400")
done
for s in "${STILLS[@]}"; do IFS='|' read -r out w h url _ <<<"$s"; printf '%s\n' "$out" "$w" "$h" "$url"; done \
  | xargs -P "$JOBS" -d '\n' -n 4 bash -c 'shot "$0" "$1" "$2" "$3" 15000'   # 15 s: the 3D home hero loads three.js and compiles its shaders first

# hero-3d.png is the README's first image: keep the 3D window only (its bar, the stage and the deck; GitHub shows it ~880 px wide).
# The window sits under the headline, so this one is taken 1600 px tall; the box is the window's place in that layout (.w3-win at
# 1920x1600: x 400..1520, y 786..1552). Look at the image after a layout change.
[ -s "$OUT/hero-3d.png" ] && python3 -I -c "import sys; from PIL import Image; Image.open(sys.argv[1]).crop((400, 786, 1520, 1552)).save(sys.argv[1])" "$OUT/hero-3d.png"

# the home page's operating-room window: the wall display (or-full at 8:50), without the site's bar and page row (60 + 68 px); the site imports it,
# so rebuild the site (cd site && npm run build) after it changes
OR_WALL=$ROOT/site/src/pages/home/or-wall.webp
if shot "$TMP/or-wall.png" 1600 900 "$BASE#/product/or?t=530" 15000; then
  python3 -I -c "import sys; from PIL import Image; Image.open(sys.argv[1]).convert('RGB').crop((0, 128, 1600, 900)).resize((960, 463), Image.LANCZOS).save(sys.argv[2], quality=82, method=6)" "$TMP/or-wall.png" "$OR_WALL"
fi

echo "render-media: done (image, size, source recordings in docs/qnx-runs/)"
note "$OUT/two-patients.gif" "open-rogue-signal + secure-rogue-signal, t=$START..$T1 ($n frames + 3 s hold)"
for s in "${STILLS[@]}"; do IFS='|' read -r out _ _ _ src <<<"$s"; note "$out" "$src"; done
[ -s "$OR_WALL" ] && note "$OR_WALL" "or-full, t=530 (the home page's operating-room still)"
