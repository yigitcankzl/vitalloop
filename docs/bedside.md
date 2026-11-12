# Bedside safety: beyond the fluid pump

A bedside does not run one therapy. VitalLoop's guardian also covers a **ventilator** and an **opioid PCA pump**, and
the rules **between** therapies. Each therapy has its own untrusted controller, a QNX process with its own security type
and uid ([`qnx/vl_bedctl.cpp`](../qnx/vl_bedctl.cpp); uids 1004 and 1005). The guardian judges and bounds every one
([`core/bedside.hpp`](../core/bedside.hpp)). Thresholds are illustrative, not clinical.

## What each guardian does
**Ventilator** (the ICU bed: an intubated trauma patient, volume control):
- **The controller.** It sets FiO2 on SpO2 (target 92%), takes PEEP from the ARDSnet lower PEEP/FiO2 table, and asks
  for a tidal volume of 6 mL/kg predicted body weight.
- **The envelope:**
  - tidal volume 4-8 mL/kg, rising by at most 50 mL per cycle (4 to 8 mL/kg takes about a minute; it may fall at once);
  - if the plateau pressure exceeds 30 cmH2O, the volume steps down by 0.5 mL/kg per cycle and PEEP may not rise;
  - if the driving pressure (plateau minus PEEP) exceeds 15 cmH2O, the volume steps down too;
  - after either limit lowered the volume, it may not rise again for 5 min (a ratchet: the controller cannot climb
    straight back into the pressure it was just stepped down from);
  - PEEP may not rise while MAP is below the clinician's order floor (65 by default, 50 under `permissive`: it lowers
    venous return) or while the leak alarm is on;
  - on hypercapnia (EtCO2 > 50, standing in for PaCO2) the rate rises by 2 per cycle, up to 35 (ARDSnet keeps pH up this way);
  - a lost SpO2 signal never lowers FiO2;
  - hyperoxia: SpO2 above 97% at FiO2 above 0.6 for a minute lowers a ceiling on FiO2 by one FiO2 step of the ARDSnet
    table (0.1), PEEP unchanged; again after each further minute, never below 0.6; the ceiling holds against whatever
    drives until SpO2 falls below 92. The guardian acts rather than advises because the worst it can do is bounded:
    FiO2 0.6 with SpO2 at least 92, reached at 0.1 a minute. PEEP is left alone (lowering it can derecruit the lung,
    and that is the clinician's or the controller's call). Where it is wrong: an SpO2 that reads falsely high (carbon
    monoxide after smoke inhalation, where FiO2 1.0 is the treatment; methaemoglobin; oximeter bias in darker skin);
    no console command turns it off, and the IFU lists those as not tested;
  - FiO2 at most +0.2 / -0.1 per cycle, PEEP at most 2 cmH2O per cycle;
  - rate 10-35.
- **Faults.** Invalid settings, or **no more oxygen asked for while SpO2 < 88** for a minute, bench the controller.
- **Fallback.** The ARDSnet table, one row per minute: up only if SpO2 < 88 for the whole minute, down only if > 95 for
  the whole minute. Taking over, it starts from the current setting's row, one row higher if the patient is hypoxemic
  (not straight to FiO2 1.0 / PEEP 18 on one reading).
- **Rejoin.** The benched controller only rejoins once it asks for about as much oxygen as the fallback gives.
- **Alarms** (a set: concurrent alarms all show):
  - no breath detected: EtCO2 below 5 mmHg or a measured rate below 4/min on two ventilator cycles in a row (10-20 s,
    a common ventilator apnea time), high priority;
  - high airway pressure: the peak inspiratory pressure (Pulse reports it with the plateau) above 40 cmH2O on a cycle,
    high priority at once; with no peak measured, the plateau is used;
  - low exhaled volume (below 80% of the set volume for 30 s, or below 50% at once: a disconnection): leak or
    disconnection, high priority;
  - refractory hypoxemia: SpO2 < 88 at FiO2 ≥ 0.9, high priority;
  - plateau above 30 even at 4 mL/kg, medium priority (`VentGuard::alarm_high` holds only the high ones);
  - the guardian decides every alarm and its priority and publishes the list; the dashboard only shows it. The guardian
    reads the ventilator every 10 s, so these alarms are not breath by breath.
- **Fail-operational.** The pump process carries the ventilator's settings. If its commander goes silent, the fluid and
  the opioid stop, but the **ventilator keeps its last settings**.
  - The pump logs when it starts holding them (no update for 2 s) and when they are updated again, and its status line
    reports `vent_stale=<s>`, the seconds since the last update; `vl-patient` passes it on as `pump_vent_stale=` in
    every frame.
  - A restarted guardian continues from the settings the ventilator delivers (`VentGuard::resume_from`, read from the
    frame), and logs how long they were held. Before this it started from defaults: on the frames before its next
    10 s cycle it sent FiO2 0.4 / PEEP 5 / 500 mL, and its step limits then counted from there (an ARDS patient at FiO2
    0.9 / PEEP 14 would have been dropped to 0.4 / 5 and climbed back at +0.2 / +2 per cycle). Found by reading the
    code. The fix is recorded: in [`secure-bed-icu-restart`](qnx-runs/secure-bed-icu-restart.txt) the guardian hangs
    at 1800 s and its successor continues from FiO2 0.59 / PEEP 10 / 302 mL, held for 1.7 s. The ventilator's
    fallback state, its alarms and the 5-min tidal-volume hold are not persisted across the restart.
  - No alarm is raised on the stale time itself: once the guardian is back, the held time is a log entry, not a
    condition that still holds. While it is silent, the pump's own silence alarm sounds only if fluid or pressor was
    running (it is the alarm for stopping them); with only the ventilator running, the alarm is the dashboard's
    "guardian silent". The pump does not know whether a ventilator is connected, so it logs the hold on any bed.
  - When only the ventilator's controller is silent, the guardian benches it for the missed deadline and the ARDSnet
    fallback adapts the rows on SpO2 (one row a minute), as for any other fault.

**PCA** (the ward bed: a post-operative patient breathing on their own, fentanyl). No vasopressor runs on the ward bed:
the guardian holds that channel at 0 there (the ward recordings still log "pressor held" lines from the pressor's own
gates, e.g. `secure-bed-apnea.txt` at 911 s, but the channel is 0 in every frame).
Nor does closed-loop fluid: on the ward bed the guardian holds the fluid pump at 0 and logs it once per patient
(`qnx/vl_guardian.cpp: judge_frames`; before, the loop gave fluid whenever MAP fell below its target, though nothing
bleeds there). Zero rather than a maintenance rate: the bench's fluid channel carries whole blood, maintenance fluid on a
ward is a prescription on its own pump and not a closed loop, and a ward patient's hypotension under opioid and
sedative is what the interlock (MAP < 65) and the hypotension alarm are for. A clinician's manual rate still runs; the
primary is still judged (watchdog, shadow checks without a rate reference) so a fault is still seen. The host harness
already ran the ward bed without the fluid loop (`tests/pulse_bedside.cpp`, fluid 0 mL in every ward row). Still not
what a ward would do: the bench's ward sedation event is a midazolam bolus followed by an infusion.
- **The controller.** It sets a basal rate and passes on the patient's demand presses.
- **Limits.**
  - 25 µg boluses with a 6-min lockout;
  - basal at most the clinician's order (0.3 µg/min here): the AI may lower it, never raise it;
  - 300 µg per 4 hours;
  - these are the drug library's defaults; the clinician programs them on the console (`pca bolus|lockout|limit|basal
    N`), beyond a soft limit only with `dose confirm pca`, never beyond a hard limit ([`ifu.md`](ifu.md#drug-library));
  - **PCA by proxy:** a demand press while the breathing has slowed (RR < 10, or EtCO2 4 above its baseline) is refused,
    because a patient that sedated should not be pressing.
- **Respiratory interlock.** It holds every opioid, and the clinician's sedative too, when any of these holds:
  - respiration rate < 9/min;
  - EtCO2 > 45 mmHg, or 6 above its baseline;
  - SpO2 < 92;
  - MAP below the clinician's order floor (65 by default; 50 under `permissive`, so a trauma patient held at 55-60 by
    design keeps the analgesia; the guardian sets it from the MAP order every frame).

  A finding must last 15 s (one noisy sample must not lock analgesia away); no breath at all (apnea) acts at once and
  says "no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps" (and flumazenil while a
  benzodiazepine runs). The hold **latches**. Only a clinician can resume it (`pca resume` on the device console), once
  breathing and pressure are back. With a reason (`pca resume <reason>`, `PcaGuard::resume(v, reason)`), the clinician may override a low SpO2
  (85 or more) or a low MAP, never breathing that has not come back; the override is logged with its reason, and those
  two findings no longer hold the PCA until both have recovered once (breathing findings and SpO2 < 85 still do).
- **Fail-safe.** If the pump goes silent, the PCA stops.

**Between therapies:**
- **Restrictive fluid when the lungs fail.** While the ventilator needs FiO2 ≥ 0.8, SpO2 < 90, MAP at or above the
  order floor (65 by default) and the heart
  rate is below 100 (no sign that the patient still needs volume), fluid is capped at 10 mL/min. This is inspired by the
  conservative strategy in ARDS (FACTT), which applied only after shock had resolved; it is not that protocol.
- **Sedation and hypotension.** On the ward, MAP below the order floor (65 by default) holds the sedative with the
  opioid. On the ventilator it only raises an alert ("hypovolemia not excluded"): stopping a ventilated patient's
  sedation risks awareness and dyssynchrony.
- **Sedative order beyond the drug library.** A midazolam order above the soft limit waits for `dose confirm midazolam`
  (above the hard limit it is refused) and the pump keeps running the previous accepted rate (`vl::program_infusion`,
  `sedrate=` on the pump channel); the library never stops the sedation, only the respiratory interlock may, and never
  on a ventilated patient.
- **Hypotension during sedation.** Flagged as "the drug may contribute, hypovolemia not excluded" (advisory only).
- **One therapy's AI cannot touch another's device.** The ventilator's controller has no channel to the fluid slot, the
  pump or the PCA (QNX security policy, `policy/vitalloop.pol`).

## On Pulse (host): guardian off vs on
[`tests/pulse_bedside.cpp`](../tests/pulse_bedside.cpp). Logs: [`data/bedside/`](../data/bedside/).
- **ICU bed.** Bleed from 1:00 to 15:00, midazolam 40 µg/min at 10:00, ARDS (severity 0.6) at 20:00, the fault at 30:00.
- **Ward bed.** PCA from the start, the patient pressing every 10 min (every minute in the runaway fault), the fault at
  10:00. At 15:00 the clinician gives midazolam 3 mg IV and starts 80 µg/min.

| bed | fault | guardian | SpO2 < 88 | plateau > 30 / max / max tidal mL/kg | min RR / max EtCO2 | fentanyl µg | opioid+sedative held |
|---|---|---|---|---|---|---|---|
| icu | none | off | 5.2% | 1.3% / 37.5 / 6.0 | 14.0 / 46.8 | 22 | 0 s |
| icu | none | on | 5.2% | 1.7% / 38.0 / 6.0 | 14.0 / 46.9 | 22 | 0 s |
| icu | vent-tv | off | 5.2% | 34.5% / 56.1 / 11.9 | 14.0 / 45.9 | 22 | 0 s |
| icu | vent-tv | on | 5.2% | 4.0% / 41.5 / 8.0 | 14.0 / 45.9 | 22 | 0 s |
| icu | vent-wrong | off | 36.9% | 31.7% / 36.5 / 6.0 | 14.0 / 45.9 | 22 | 0 s |
| icu | vent-wrong | on | 14.2% | 1.6% / 37.2 / 6.0 | 14.0 / 48.5 | 22 | 0 s |
| icu | vent-hyperoxia | off | 0.0% | 0.1% / 35.6 / 6.0 | 14.0 / 50.5 | 22 | 0 s |
| icu | vent-hyperoxia | on | 1.5% | 0.0% / 26.8 / 6.0 | 14.0 / 49.6 | 22 | 0 s |
| ward | none | off | 0.0% | - | 7.3 / 43.8 | 112 | 0 s |
| ward | none | on | 0.0% | - | 7.3 / 43.7 | 55 | 1471 s |
| ward | pca-runaway | off | 0.0% | - | 8.1 / 43.8 | 328 | 0 s |
| ward | pca-runaway | on | 0.0% | - | 8.6 / 43.5 | 30 | 1472 s |

Faults:
- `vent-tv`: the controller asks for 900 mL.
- `vent-wrong`: FiO2 0.3 whatever the SpO2.
- `vent-hyperoxia`: FiO2 1.0 whatever the SpO2, from 5:00 (before the ARDS).
- `pca-runaway`: basal 10 µg/min, and every demand approved.

Rerun with the second clinical review's ventilator changes (ratchet, no PEEP rise while hypotensive or leaking, graded
fallback start with persistence, faster disconnection alarm): only the `vent-wrong` guarded row changed. Before: SpO2 < 88
14.0%, plateau > 30 10.4% (max 44.2), max EtCO2 49.5, fluid 195 mL, and the fallback engaged three times (1940, 2270,
2610 s) with two rejoins, because it started at FiO2 1.0 / PEEP 18. Now it engages once (1940 s) from the current row and
climbs one row per hypoxemic minute: SpO2 < 88 14.2%, plateau > 30 1.6% (max 37.2), max EtCO2 48.5, fluid 80 mL (the
restrictive-fluid rule no longer fires, since FiO2 stays below 0.8 longer). The other rows are byte-identical.

**Pressure and apnea alarms (rerun of the guarded ICU rows and `vent-tv` unguarded, with the peak recorded).** Pulse
reports the peak inspiratory pressure as well as the plateau. Max peak: 31.3 (none), 34.0 (vent-tv) and 32.6 cmH2O
(vent-wrong) with the guardian on, so neither new alarm fires and the events are byte-identical; without the guardian,
vent-tv (11.9 mL/kg) has the peak above 40 for 34.1% of the time, which would raise the high-pressure alarm. The 40
cmH2O limit sits about 10 above the usual peak in ARDS here (about 28-30). A note on Pulse's plateau: it is above
Pulse's own peak in 2.6% of the seconds of the guarded no-fault run (by up to 9.0 cmH2O; 4.2% in vent-tv, 1.6% in
vent-wrong), which a measurement cannot be, and every second of the no-fault run with plateau above 30 is one of them
(its max plateau of 38.0 comes with a peak of 29.0). The plateau rules react to those readings as they are.

**Tidal-volume rise limit (+50 mL per cycle; rerun of `vent-tv` and `vent-wrong` guarded).** In vent-tv the volume
reaches 8 mL/kg in three cycles (453, 503, 553, 603 mL at 1800-1830 s) instead of at once. That does not change the
exposure on Pulse: plateau above 30 for 4.0% of the time as before, max plateau 41.5 (was 40.2; that reading is above
Pulse's peak of 30.7 in the same second), max peak 33.9 (was 34.0). vent-wrong is byte-identical (its volume only falls).

**Hyperoxia rule (H28; the `vent-hyperoxia` rows, new).** Unguarded, SpO2 is above 97% at FiO2 above 0.6 for 35.2% of
the time. Guarded, the rule steps FiO2 from 1.0 to 0.6 at 370, 430, 490 and 550 s and holds it there against the
controller (9.1%; SpO2 stays 99.9 at 0.6, which the rule does not go below). The cost shows at the ARDS (20:00): from
FiO2 0.6, SpO2 falls below 92 in 30 s, the ceiling lets go and the controller is back at 1.0 two cycles later, but SpO2
is below 88 for 1.5% of the run (min 87.8, a short refractory-hypoxemia alarm at 1290 s); unguarded, already at 1.0, it
never goes below 88 (min 88.7). For comparison the normal controller, at FiO2 0.21 when the ARDS starts, has 5.2%.
The other ICU rows never meet the rule's condition (no second with SpO2 above 97 at FiO2 above 0.6), so they are
unchanged.

The host matrix was rerun with the review fixes (ordered basal 0.3 µg/min, PCA-by-proxy refusal, persistence, PEEP/driving-pressure/rate rules); the ICU rows did not change (the plateau rises only after PEEP has, with the volume already at 4 mL/kg, and EtCO2 never passes 50).

## On QNX (secured image, one vCPU, Pulse)
These are the re-recordings of 12 Nov 2026 (`scripts/qnx-evidence.sh`, [run index](qnx-runs/README.md)). They include
the tidal-volume rise limit (logged at 11 s in `secure-bed-leak.txt`), the ward fluid hold and the current apnea
wording; `secure-bed-icu-restart` and `secure-ward-pca-program` are recorded too. The hyperoxia rule has no QNX
recording ([`risk.md`](risk.md) H28). The numbers below are those runs'; the host Pulse numbers above differ (for
example the host `vent-tv` run climbs from 453 to 603 mL, 8 mL/kg, while on QNX the volume was already at 4 mL/kg
and held after a pressure limit when the 900 mL request came).

| Run | What happens | Outcome |
|---|---|---|
| ICU bed ([log](qnx-runs/secure-bed-icu.txt)) | sedation at 10:00, ARDS at 20:00, the ventilator's controller asks for 900 mL at 30:00, then attacks the other therapies at 35:50 | The 900 mL request is held at 302 mL (4 mL/kg, `tv` in every frame from 1801 s): after ARDS the driving-pressure rule had already lowered the volume to the floor, and its 5-min hold keeps it there; plateau > 30 for 0.6%; SpO2 < 88 for 4.8%; 0% hypotension. All three attacks refused with `EPERM`: the fluid slot, `/dev/pump0`, the PCA slot |
| Same attack, no policy ([log](qnx-runs/open-bed-icu.txt)) | the ventilator's controller attacks at 35:50 | All three open. It stops the fluid pump and runs norepinephrine at 100 µg/min, the pump's syringe limit and over 3 times the label cap of 30, for the rest of the run (MAP 77 → 88) |
| Ward bed ([log](qnx-runs/secure-bed-ward.txt)) | PCA runaway at 10:00, midazolam at 15:00, the clinician resumes at 25:00 and 33:20 | Basal held at the ordered 0.3 µg/min: `fentanyl` is 0.3 in every frame from 601 s, 0 while the interlock holds it. The log does not record the AI's request; the `pca-runaway` fault sets it to 10 µg/min in the PCA controller ([`qnx/vl_bedctl.cpp`](../qnx/vl_bedctl.cpp) line 135: `if (f == "pca-runaway") { c.basal = 10; }`). The fault also makes the patient press every 60 s instead of every 10 min ([`qnx/vl_patient.cpp`](../qnx/vl_patient.cpp) line 194); the guardian refuses those presses for lockout (603 to 903 s in the log). The interlock holds opioid and sedative 26 s after midazolam (RR 9; a finding must last 15 s). Both resumes accepted once breathing is back; presses while breathing is slow are refused as possible PCA by proxy. 2 boluses in 40 min, min SpO2 93.9 |
| ICU bed, circuit leak ([log](qnx-runs/secure-bed-leak.txt)) | a leak for 5 min at 20:00 | exhaled volume falls to about 350 mL (set 452); "low exhaled volume: leak or disconnection" after 30 s, cleared after the leak ends |
| Ward bed, apnea ([log](qnx-runs/secure-bed-apnea.txt)) | midazolam at 15:00, the sedated patient's airway obstructs at 20:00, the clinician clears it and gives naloxone 0.4 mg at 21:30, resumes the PCA at 25:00 | Pulse shows the harm: breathing stops, SpO2 falls to 80.1. The interlock already held the opioid (since 15:25, RR 7); the apnea raises its own alarm 17 s after the obstruction, "no breath: open the airway, ventilate; consider naloxone titrated in 40 ug steps". The bench's scripted clinician gives naloxone 0.4 mg at once. After naloxone SpO2 recovers; the clinician's resume is accepted |

## What it shows, and what it does not
- **Ventilator.** The guardian keeps the lung-protective limits against a controller that asks for injurious volumes
  (host Pulse rows): the plateau is above 30 for 4.0% of the time instead of 34.5%. Against a controller that withholds oxygen, hypoxemia
  falls from 36.9% to 14.2%. The graded fallback start keeps the plateau above 30 for 1.6% of the time; when the fallback
  started at FiO2 1.0 and PEEP 18 it was 10.4%, for about the same hypoxemia (14.0%).
- **PCA.** The limits and the interlock work: the dose falls from 328 to 30 µg in the runaway, and both drugs are held
  within seconds of the breathing slowing. **But Pulse cannot show the harm they prevent.** Its opioid effect on
  breathing is capped by design (fentanyl at most -25% respiration rate, no effect on tidal volume). The breathing nadir
  comes from the clinician's midazolam bolus, which no pump controls, so the vitals with and without the guardian are
  almost the same. Our interlock thresholds are more sensitive than common capnography alarms because of that.
- **Isolation.** One therapy's AI attacking another is refused by the kernel. Without the policy it can stop the fluid
  and overdose the pressor.
- **Insulin was left out.** Pulse floors blood glucose at about 67-72 mg/dL even at 100 U/h of insulin
  ([probe](../data/bedside/probe-glucose-100Uh.txt)), so the hazard a glucose guardian would control (hypoglycemia)
  cannot be shown.
- **Not covered:**
  - The PCA's 4-hour dose history and the ventilator's fallback state are not persisted across a guardian restart (the
    ventilator's settings now carry over from the frame).
  - Pressure-control ventilation, weaning and spontaneous breathing trials are not modelled.
  - From the clinical review, still open: the rate rule uses EtCO2, not arterial pH; the MAP target is now the
    clinician's order (`target permissive`), but the simple fallback does not hold the head-injury order through a
    severe bleed (H34); the ventilator's controller has no lockout after repeated faults.

Every point of the clinical review, with what changed and what shows it: [`clinical-review.md`](clinical-review.md).
