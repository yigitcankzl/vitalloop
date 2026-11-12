# Clinical review: the four new devices

This review was written by an AI assistant taking the roles of an anesthesiologist/intensivist and a rehabilitation/biomedical
engineer; no clinician has reviewed these devices. It checks the numbers in `core/` (anesthesia, insulin, arm, exo,
druglib), `anes_hypo` in `qnx/vl_guardian.cpp`, [`devices.md`](devices.md), [`ifu.md`](ifu.md) and [`risk.md`](risk.md)
H36-H51 (12 Nov 2026). Not a medical device: **OK** means credible for a bench; **Adjust**: a reviewer would change it;
**Wrong**: contradicts the source or creates a hazard.

| Point | Verdict | Why and source |
|---|---|---|
| Eleveld PK/PD | **OK** | V1/V2/V3 6.28/25.5/273 L, CL 1.79, Q2 1.75, Q3 1.11 L/min, ke0 0.146, Ce50 3.08, γ 1.89/1.47, E0 93 (Eleveld, BJA 2018;120:942). Simplified: V3 on weight not fat-free mass, male CL, no BIS delay. |
| BIS 40-60, target 50 | **OK** | B-Aware (Myles, Lancet 2004;363:1757). |
| Awareness alarm at BIS 70 | **Adjust** | Risk starts above 60 (B-Aware); the plausibility rule already uses 60. |
| Propofol soft 150 / hard 250 µg/kg/min | **Adjust** | Label maintenance is 100-200 (Diprivan PI): 150 alarms in routine use. |
| Induction 2 mg/kg | **OK** | Label 2-2.5 mg/kg under 55; 1-1.5 if elderly or ASA III-IV. |
| Hypotension interlock, -25 %/min | **Wrong** | Cuts at any BIS: 10 min below the floor leaves ~8 % of the rate (awareness). Treat with a vasopressor; lighten only if too deep ("triple low", Sessler, Anesthesiology 2012;116:1195). Floor 65 is right (POQI, BJA 2019;122:563). |
| Vasopressin second line, 0.03 U/min | **OK** | SSC 2021: add at norepinephrine 0.25-0.5 µg/kg/min (soft limit 0.4 fits). |
| Bench vasopressin 1 µg/min | **Adjust** | At 530 U/mg (Vasostrict label) ≈ 0.53 U/min, 18x the clinical dose: say so. |
| Fluid rule: 1 L, then 10 mL/min | **Wrong** | The channel is whole blood: this transfuses a non-bleeding patient. Challenges are ~500 mL judged on response (FENICE, ICM 2015;41:1529); 10 mL/min = 7.8 mL/kg/h, RELIEF's liberal arm (NEJM 2018;378:2263). HR < 100 is weak evidence of no bleed under GA. |
| adult#001 basal 1.27 U/h, ICR 10 | **OK** | simglucose: u2ss x BW / 6000; `Quest.csv` CR 10. |
| ISF 35 | **Wrong as sourced** | IFU says "fixed for that person"; `Quest.csv` gives CF 8.77. 35 is the 1700 rule (TDI 50.4). Errs towards suspending. |
| Max bolus 10 U, IOB 12 U, basal 4x | **OK** | Loop default max bolus 10 U; OpenAPS 4x current basal. |
| Suspend < 80 at 30 min, resume ≥ 95 | **OK** | As Tandem Basal-IQ; SmartGuard's minimum suspend is 30 min (here 10). |
| DIA 240 min, one exponential | **Wrong** | Loop fixes 6 h (peak 75 min); OpenAPS refuses < 5 h. τ 80 min leaves 47 % at 60 min (Loop ~80 %): stacking under-counted. |
| Alarms 54 / 70 / 250 mg/dL | **OK** | Battelino, Diabetes Care 2019;42:1593. |
| Tissue 200 N/m; contact = tear | **OK** | Plausible soft-organ scale (real tissue stiffens); contact-as-tear is conservative. |
| Tip 20 mm/s, 5 mm/s inward; depth 8 mm | **OK** | Illustrative; depth layered under the margin. |
| Forbidden margin 2 mm | **Adjust** | Must exceed imaging error + tool radius; soft-tissue registration errs 2-6 mm, rigid > 10 (image-guided liver surgery). |
| 10 ms deadline at 1 kHz | **OK** | 0.2 mm of travel at the speed limit. |
| Knee 25 N m | **OK** | Seated shank gravity ≤ 10.5 N m; research knee exos 14-25. |
| 3 rad/s | **Adjust** | Exercise peaks at 0.55 rad/s; wall impact energy grows with v². |
| Safe 5-115°, anatomical -5/135° | **Adjust** | Normal ROM 0-135°, 5-10° hyperextension (AAOS); seated, hamstrings often stop extension early: take walls from measured passive ROM. Mechanical stops (-15/150°) sit outside anatomy; real devices put adjustable stops inside (IEC 80601-2-78). |
| Brake freeze = fall risk | **Adjust** | Seated, minor. Standing, a stance lock prevents falls (stance-control orthoses); the hazards are buckling and a lock in swing. Rate H49 by gait phase. |

## Top 5 changes

1. **Depth-gated interlock**: cut 25 %/min only while BIS < 45; 45-60 no rise; above 60 never cut; vasopressors treat the pressure (Sessler 2012; POQI 2019).
2. **anes_hypo**: blood 0 mL/min after the challenge (not 10); challenge ≤ 500 mL (FENICE); crystalloid ≤ 5 mL/kg/h on its own line (RELIEF restrictive).
3. **DIA 360 min**, Loop's exponential curve, peak 75 min (LoopDocs; OpenAPS ≥ 5 h).
4. **Propofol soft 200 µg/kg/min** (label maximum), hard 250; awareness alarm at **BIS > 60 for 60 s** (B-Aware).
5. **Forbidden margin 5 mm**, documented as registration error + tool radius. Also relabel ISF 35 as a 1700-rule estimate (simglucose CF 8.77).

**Status.** The table above records the values as reviewed. All five changes are in the code since commit 5cac897:
the depth-gated interlock (`core/anesthesia.hpp` `hypo_cut_below` 45), no more blood after a 500 mL challenge
(`qnx/vl_guardian.cpp` `anes_hypo`), Loop's IOB curve at 360/75 min (`core/insulin.hpp` `iob_fraction`), propofol
soft 200 / hard 250 µg/kg/min (`core/druglib.hpp` `kPropofol`) with the awareness alarm at BIS > 60 for 60 s (`core/anesthesia.hpp` `aware_after`), and the
5 mm forbidden margin (`core/arm.hpp` `margin`); ISF 35 is labelled a 1700-rule estimate ([`devices.md`](devices.md)).
