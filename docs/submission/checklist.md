# VitalLoop: submission checklist

Deadline: **Dec 15, 2026, 14:00 EST = 22:00 Europe/Istanbul** (`qnx/BRIEF.md`, outside the repository). Requirements are quoted from the
brief. Status checked on 2026-11-11.

Legend: [x] done · [ ] to do · [!] blocker found while checking

## Blockers found while writing the drafts
- [!] **`docs/qnx-runs/qnx-os-evidence.txt` is truncated.** The final-build capture (commit 62507d4) ends at the header
  `# pidin: vl-monitor threads (s = SCHED_SPORADIC ...)` with nothing after it: no `12s` pidin line, no SLM log, no
  dumper core, no pf rules or counters, no tracelogger lines. The README, the run index and `docs/risk.md` (H12) cite
  this file for those. `scripts/qnx-evidence.sh` runs with `set -eo pipefail`, so a failing `pidin ... | grep vl-monitor`
  over ssh stops the block; a likely cause (not verified) is that the dashboard now runs as uid 1006 and the root
  shell's introspection is refused, as `secure-kernel-evidence.txt` shows for the primary. The previous recording
  (commit 0b90bf5) still had `12s vl-monitor`, the SLM log, a `vl-guardian.core` and the pf rules; even there the
  tracelogger section was empty. Fix: re-capture the tail on the secured target (reboot it first), or restore the
  0b90bf5 sections labelled as the earlier build. Until then the devpost lines marked † must not ship as they are.
- [!] **`web/home.html` and `web/monitor.html` do not exist.** `scripts/demo.sh` (untracked) opens `web/home.html`; the
  video script uses both. Today's pages: `web/index.html?replay=...`, `web/replay.html`, `web/attack.html`,
  `web/twin.html` (live only: it needs two targets on ports 8080 and 8090), `web/station.html` (live ICU mode).
- [!] **Small README mismatches with the logs:** pneumothorax "alarm after 82 s" (log: fault 601 s, alarm 687 s, 86
  cycles, `secure-pneumothorax.txt`); apnea "SpO2 80.5" (log and `docs/bedside.md`: 80.4, `secure-bed-apnea.txt`).

## Repository
- [ ] **Public repo on GitHub with the license visible in About.** "The repository must be public and open source ...
  visible at the top of the repository page (in the About section)." `LICENSE` is Apache-2.0 [x]; remote is
  `https://github.com/yigitcankzl/vitalloop.git`. On 2026-11-11 the repo URL returned 404 (private or not pushed).
  Make it public and confirm About shows "Apache-2.0 license". Add an About description and topics (`qnx`, `qnx8`,
  `medical-devices`, `rtos`, `safety`).
- [ ] **Working tree clean.** Uncommitted: `policy/vitalloop.pol`, `qnx/vl_guardian.cpp` (modified), `scripts/demo.sh`,
  `docs/submission/` (new). `.claude/` is untracked and not in `.gitignore`: keep it out of the commit.
- [x] **Genuine QNX build, not a README mention.** QNX processes in `qnx/`, policy in `policy/`, image and deploy
  scripts in `scripts/`, 47 logs and 39 frame recordings in `docs/qnx-runs/`; README "Where to verify the QNX parts" table.
- [x] **Build and run instructions with QNX version, target and toolchain.** `docs/BUILD.md`: QNX SDP 8.0.0, x86_64 in
  QEMU 8.2 with KVM, `q++ -Vgcc_ntox86_64_cxx` (GCC 12.2); codelab `docs/codelab.md`.
- [ ] **Prebuilt Pulse tarball.** `docs/BUILD.md` says it "will be attached to the GitHub release" once public:
  create the release with `dist/vitalloop-qnx8-x86_64.tar.gz` (from `scripts/package-release.sh`) and check the link.
- [x] **New code.** First commit 2026-11-05 (`git log`), inside the Nov 2 - Dec 15 window, so no "significantly
  updated" note is needed.
- [x] **CI green on push** (`.github/workflows/ci.yml`: harness build, fault matrix, falsification search, black-box
  chain, risk traceability). [ ] Confirm the first run passes on GitHub after the repo goes public.

## GitHub Pages (judges without QNX)
- [ ] **Enable Pages** (Settings → Pages → deploy from `main`, folder `/`). Target URL:
  `https://yigitcankzl.github.io/vitalloop/` (404 on 2026-11-11).
- [ ] **Landing page at that URL.** The repo root has no `index.html`, so the URL above will 404 even with Pages on.
  Add a root `index.html` that redirects to `web/home.html`, or give judges
  `https://yigitcankzl.github.io/vitalloop/web/home.html`.
- [ ] **Add `.nojekyll`** at the root so Pages serves every file as is.
- [ ] **Check the replays load from Pages:** the pages fetch `../docs/qnx-runs/*.json` (up to about 2.7 MB each).
  Open `web/attack.html#1`, `#4`, `#7`, `#8` and one `index.html?replay=` link on the Pages URL.

## Video
- [ ] **Under 3 minutes, public on YouTube.** "should be less than three (3) minutes", "must be uploaded to and made
  publicly visible on YouTube". Script: `docs/submission/video-script.md` (2:50).
- [ ] **Footage on the device.** "should include footage that shows the Project functioning on the device": scene 3
  and shot D are live on the secured QEMU target. Reboot the target before deploying.
- [ ] **No copyrighted music, no third-party trademarks.** Royalty-free music or none; no third-party logos on screen.
- [ ] **English** narration and captions; upload English subtitles (YouTube auto-captions checked by hand).
- [ ] YouTube title, description with the repo and Pages URLs, visibility "Public" (not "Unlisted").

## Devpost form
- [ ] **Category: Robotics & Medical** (exactly one category: "Exactly one category on the form").
- [ ] **Bonus: Best use of QNX-specific Technologies**: tick it if the form lists bonus prizes. Text in `devpost.md`.
- [ ] Optional **Best Codelab / Tutorial** bonus: `docs/codelab.md` was written in the submission period; it needs its
  URL on the form. Only one bonus prize can be won.
- [ ] Project name, 200-character pitch, About sections, Built with: paste from `docs/submission/devpost.md` (remove the
  team note and resolve the † lines first).
- [ ] **QNX evidence in the description.** "Entrants should identify the relevant files, functions, output, or
  demonstration": covered by the "How we built it" list; keep the run-index link.
- [ ] Repository URL, YouTube URL, Pages URL.
- [ ] Image gallery: `docs/twin-cpu-hog.png`, `docs/dashboard-qnx.png` (the README notes it is from an earlier
  recording of the same run), a PNG export of `docs/architecture.svg`.
- [ ] **Testing instructions** field, paste:

  > No QNX needed. Hosted: https://yigitcankzl.github.io/vitalloop/ (recorded QNX runs replayed in the browser).
  > Locally: `git clone https://github.com/yigitcankzl/vitalloop && cd vitalloop && python3 -m http.server 8000`,
  > then open `http://localhost:8000/web/home.html`. Start with `web/attack.html` (nine attacks, without and with the
  > protection, each recorded on QNX 8.0). Raw logs: `docs/qnx-runs/`. Linux harness: `cmake -S . -B build && cmake
  > --build build && ctest --test-dir build`. On QNX 8.0 (QEMU, no root, no hardware): `docs/BUILD.md` or the
  > one-hour `docs/codelab.md`.

## Eligibility and access
- [x] Turkey is not an excluded country (brief). [x] QNX Everywhere non-commercial license in use (`docs/BUILD.md`).
- [x] No hardware to provide: QEMU only.
- [ ] **Free access until judging ends** (Jan 29, 2027): keep the repo, Pages and the video public until then.
- [x] All materials in English.
