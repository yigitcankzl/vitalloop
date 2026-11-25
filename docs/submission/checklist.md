# VitalLoop: submission checklist

Deadline: **Dec 15, 2026, 14:00 EST = 22:00 Europe/Istanbul** (`qnx/BRIEF.md`, outside the repository). Requirements are quoted from the
brief. Status checked on 2026-11-11.

Legend: [x] done · [ ] to do · [!] blocker found while checking

## Blockers found while writing the drafts
- [x] **`docs/qnx-runs/qnx-os-evidence.txt` re-captured in full** (slog2, dashboard scheduling, SLM log, dumper core,
  pf rules and counters, tracelogger); the evidence script no longer stops at a failing command. Devpost † lines resolved.
- [x] **`web/app/index.html` (landing) and `web/app/index.html#/product/bedside` (bedside monitor replay)** exist; `web/app/index.html#/attack?tab=4` plays the recorded twin (attack 5, CPU hog).
- [x] **README numbers re-checked against the final-build logs** (pneumothorax alarm after 86 s, apnea SpO2 80.4).
- [ ] **Enable Pages** once the repository is public (it stays private until the team decides; Settings → Pages → deploy from `main`, folder `/`). Target URL:
  `https://yigitcankzl.github.io/vitalloop/` (404 on 2026-11-11).
- [x] **Landing page at that URL:** a root `index.html` redirects to `web/app/index.html`.
- [x] **`.nojekyll`** at the root, so Pages serves every file as is.
- [ ] **Check the replays load from Pages:** the pages fetch `../docs/qnx-runs/*.json` (up to about 2.7 MB each).
  Open `web/app/index.html#/attack?tab=1`, `#4`, `#7`, `#8` and one `index.html?replay=` link on the Pages URL.

## Video
- [x] **Draft cuts** from the recordings plus two live shots on the secured target, outside the repository:
  `../video-draft/vitalloop-draft.mp4` (2:42, silent, captions) and `../video-draft/vitalloop-draft-narrated.mp4` (2:56,
  synthetic voice as a placeholder). How they were made and what is missing: `../video-draft/NOTES.md`.
- [ ] **Under 3 minutes, public on YouTube.** "should be less than three (3) minutes", "must be uploaded to and made
  publicly visible on YouTube". Script: `docs/submission/video-script.md` (2:50).
- [ ] **Footage on the device.** "should include footage that shows the Project functioning on the device": scene 3
  and shot D are live on the secured QEMU target.
- [ ] **No copyrighted music, no third-party trademarks.** Royalty-free music or none; no third-party logos on screen.
- [ ] **English** narration and captions; upload English subtitles (YouTube auto-captions checked by hand).
- [ ] YouTube title, description with the repo and Pages URLs, visibility "Public" (not "Unlisted").

## Devpost form
- [ ] **Category: Robotics & Medical** (exactly one category: "Exactly one category on the form").
- [ ] **Bonus: Best use of QNX-specific Technologies**: tick it if the form lists bonus prizes. Text in `devpost.md`.
- [ ] Optional **Best Codelab / Tutorial** bonus: `docs/codelab.md` was written in the submission period; it needs its
  URL on the form. Only one bonus prize can be won.
- [ ] Project name, 200-character pitch, About sections, Built with: paste from `docs/submission/devpost.md`.
- [ ] **QNX evidence in the description.** "Entrants should identify the relevant files, functions, output, or
  demonstration": covered by the "How we built it" list; keep the run-index link.
- [ ] Repository URL, YouTube URL, Pages URL.
- [ ] Image gallery: `docs/media/home.png` (two patients, same attack), `docs/media/attack.png`, `docs/twin-cpu-hog.png`,
  `docs/media/monitor-icu.png`, `docs/media/dashboard-qnx.png`, a PNG export of `docs/architecture.svg`. Cover GIF:
  `docs/media/two-patients.gif`.
- [ ] **Testing instructions** field, paste:

  > No QNX needed. Hosted: https://yigitcankzl.github.io/vitalloop/ (recorded QNX runs replayed in the browser).
  > Locally: `git clone https://github.com/yigitcankzl/vitalloop && cd vitalloop && scripts/demo.sh` (serves the repository
  > and opens `http://localhost:8000/web/app/index.html`; plain `python3 -m http.server 8000` works too). Start with `web/app/index.html#/attack` (nine attacks, without and with the
  > protection, each recorded on QNX 8.0). Raw logs: `docs/qnx-runs/`. Linux harness: `cmake -S . -B build && cmake
  > --build build && ctest --test-dir build`. On QNX 8.0 (QEMU, no root, no hardware): `docs/BUILD.md` or the
  > one-hour `docs/codelab.md`.

## Eligibility and access
- [x] Turkey is not an excluded country (brief). [x] QNX Everywhere non-commercial license in use (`docs/BUILD.md`).
- [x] No hardware to provide: QEMU only.
- [ ] **Free access until judging ends** (Jan 29, 2027): keep the repo, Pages and the video public until then.
- [x] All materials in English.
