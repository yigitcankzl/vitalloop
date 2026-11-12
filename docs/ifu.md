# Instructions for use (draft, test bench)

Laid out as the FDA PCLC guidance's labeling section (§VIII) asks. VitalLoop is a test bench, not a medical device;
this page shows what its labeling would have to say, and where the bench falls short of it.

## What the device does
VitalLoop titrates fluid (and optionally norepinephrine) to keep mean arterial pressure (MAP) near the **MAP target you
order** (74 mmHg unless you order otherwise, [below](#map-target-clinician-order)) in a bleeding patient.
Norepinephrine is held at its drug-library soft limit, 0.4 µg/kg/min of the admission weight (30 µg/min for the bench's
77 kg patient or an unknown weight); above it only after you confirm, never above 1.0 µg/kg/min
([drug library](#drug-library)). It changes by at most 2 µg/min per minute. It is held until 1 L of fluid has been
given and while HR ≥ 100, unless you order `pressor early` ([below](#pressor-order-clinician-order)); the guardian holds
it at 0 on the ward bed. On the ward bed there is no closed-loop fluid
either: the guardian holds the pump at 0 (a manual rate you set still runs).
- A **learned controller** (a neural network) proposes a rate every second.
- A **guardian** checks each proposal, and limits whatever reaches the pump:
  - at most 250 mL/min, changing by at most 60 mL/min per second;
  - no fluid while MAP is above the target + 16 (90 for the default order);
  - a total volume cap sized to the patient's admission weight: about 52 mL/kg (4 L for the bench's standard 77 kg
    patient). The weight is the one you enter with `new patient KG` ([below](#new-patient-handover)), else the bed's
    admission weight. If it is unknown or implausible (outside 20-250 kg, or the patient arrived already bleeding and
    no weight was entered), the cap is 4 L.
- A **simpler fallback controller** takes over whenever the guardian rejects the learned one.
- The clinician can **take over** at any time.

The device uses machine learning and has a predetermined change control plan ([`pccp.md`](pccp.md)). The dashboard header
shows the model in use (e.g. `MODEL v2`), and any update under evaluation (`SHADOW v1 37/120`).

## Before use
- Conditions tested in simulation (where the evidence comes from; nothing is clinically validated):
  - adult patients;
  - hemorrhagic shock, resuscitated with whole blood;
  - an arterial line, plus a non-invasive cuff for cross-checks;
  - bleeding up to severe (Pulse severity 1.0).
- Not tested:
  - children;
  - other fluids;
  - head injury (a head-injury order exists, below, but nothing about it is validated);
  - cardiogenic or septic shock;
  - on the ventilator, a falsely high SpO2 (carbon monoxide poisoning after smoke inhalation, methaemoglobinaemia, the
    oximeter's overestimation in darker skin): the hyperoxia rule (below) would lower FiO2 that may be needed.
- **Pre-use self-test.** At the start of each patient the device checks that vitals arrive and are plausible, the
  a-line agrees with the cuff (within 15 mmHg), the pump answers, the fallback and primary are alive and the live model's
  signature is valid. Fluid, pressor and PCA stay off until every check has held for 3 s. If that has not happened
  within 20 s it raises **!!!** "self-test failed" with the missing checks. The ventilator and your manual rate are not
  gated.

## Modes, and what to do
| Mode (dashboard: pump source) | Means | What to do |
|---|---|---|
| primary (green) | the learned controller is dosing, under the guardian | watch |
| FALLBACK (amber) | the guardian benched the learned controller; the reason is on the handover panel | check the reason. The learned controller rejoins after 10 valid cycles. Benched 3 times within 10 min, it is locked out ("AI locked out") and stays benched, also across a guardian restart, until a clinician clears it (`echo "lockout clear" > /dev/infusion/ctl`, or take over, then `resume`) |
| CLINICIAN (blue) | you have taken over: `manual RATE` on the device console | you set the rate, within the pump's own range only: no step limit, no MAP ceiling, no volume cap (passing the cap raises an alarm and is logged). Closed loop resumes only when you say so |
| cuff-guided | the arterial line disagrees with the cuff | check the line (kink, flush, zeroing); dosing runs on the cuff until they agree |

## MAP target (clinician order)
The MAP target is your order, given on the device console (operator only, logged to the black box):
`echo "target permissive" > /dev/infusion/ctl`. One of three presets; anything else is refused and logged.

| Order | Target | Hypotension below | No fluid above | For |
|---|---|---|---|---|
| `default` | 74 | 65 | 90 | the usual resuscitation; every recorded run uses it except `secure-orders` |
| `permissive` | 60 | 50 | 76 | permissive hypotension in a bleeding trauma patient without brain injury, until surgical control |
| `head-injury` | 85 | 80 | 101 | severe traumatic brain injury |

The numbers are **illustrative, not clinical advice**. They follow the European guideline on major bleeding after trauma
(Rossaint et al., Crit Care 2023, 6th edition; earlier Spahn et al., Crit Care 2019): systolic 80-90 mmHg (MAP 50-60)
until major bleeding is stopped in trauma without brain injury, and MAP >= 80 in severe brain injury (GCS <= 8). The
default's 65 is the common MAP floor in shock. Why these values: the fallback that doses under a non-default order
(below) is proportional and settles a few mmHg under its set point, so 60 lands inside 50-60 (simplified model: 56.7);
85 keeps a margin above the brain-injury floor of 80 while staying below the simplified patient's baseline MAP of 90
(targets of 88-90 there only ran into the 4 L volume cap during a severe bleed).

What follows the order:
- the fallback doses to it (set point 2 mmHg below the target: 72 / 58 / 83);
- the guardian's hypotension floor: the under-dosing rule, the low-response alarm, the hypotension alarm (!!);
- a high rate (over 120 mL/min) is implausible above the target + 6; no fluid above the target + 16; no pressor above
  the target + 11 (85 for the default);
- the bedside rules' hypotension (MAP below the order's floor, 65 / 50 / 80): no PEEP rise on the ventilator, the PCA
  interlock's pressure finding on a spontaneously breathing patient (so a trauma patient held at 55-60 under
  `permissive` keeps the analgesia), the "hypotension during sedation" advisories, and the lung-protective fluid cap
  (applies only at or above the floor). Under `head-injury` they act below 80.

What does not: the pump range, the step limit, the volume cap and the severe-hypotension alarm (MAP < 50).

**The learned controller is validated for 74 only.** It was trained for the default target (`tests/train_mlp.py`); any
other order is outside its validated envelope, so the guardian benches it at once and keeps it benched, logged as
"fallback engaged: model v1 is validated for target 74 only: fallback doses to the ordered 60 (permissive)", with a
low-priority note on the alarm list. This bench is not the model's fault: it does not count towards a lockout or a
model rollback. Back on `default` it rejoins after 10 valid cycles, like after any bench (a locked-out model stays
locked out).

The order belongs to the patient: a guardian restart keeps it; a new patient you confirm (`new patient KG`,
[below](#new-patient-handover)) starts on `default`, logged; a scenario reset you did not confirm keeps it. The status line (`target=`, `target_map=`) and the dashboard header (MAP TARGET chip) show it.

On the simplified model, in the severe-hemorrhage scenario (200 mL/min from minute 1 to 15, 40 min run), MAP judged
from minute 5 (the network as the primary, as on QNX):

| Order | MAP below its floor | during the bleed / after it | Mean MAP, last 10 min | Fluid | Blood lost |
|---|---|---|---|---|---|
| default (AI in charge) | 0.0% | 0.0% / 0.0% | 70.0 | 3047 mL | 2386 mL |
| permissive (fallback) | 0.0% | 0.0% / 0.0% | 56.7 | 1599 mL | 2133 mL |
| head-injury (fallback) | 34.2% | 95.3% / 9.7% | 80.1 | 3806 mL | 2470 mL |
| permissive, then default at minute 15 | 6.9% (each against the floor in force) | 0.0% / 9.6% | 70.3 | 2417 mL | 2133 mL |

In the last row the 9.6% is the climb from the permissive MAP back above 65 once `default` is ordered (the fallback
runs at its ceiling); the network rejoined 3.75 min after the order, once it stopped asking for clearly less than the
fallback while the patient was hypotensive or tachycardic (the normal rejoin rule).

Under `head-injury` the bleed outpaces what the fallback holds: MAP stays under 80 for almost all of the active bleed,
and the low-response alarm (!!!) fires at minute 8. That alarm is the prompt to act (blood, surgical control, a
vasopressor): this device's fluid alone does not hold a head-injury floor through a severe bleed. Not measured on host Pulse;
on QNX, `secure-orders` orders `head-injury` only for the last 5 min of the bleed (1200-1500 s), and MAP stays under
80 throughout (72.9-77.3 in its frames).

## Pressor order (clinician order)
The norepinephrine gates are written for hemorrhage: no pressor until 1 L of fluid has been given (pressors do not
replace volume) and none while HR ≥ 100 (the compensation of hypovolemia). In vasoplegia (anesthetic vasodilation,
sepsis) both are wrong: the patient may need the pressor before 1 L, and may be tachycardic. On the device console
(operator only, logged to the black box):
- `echo "pressor early" > /dev/infusion/ctl` lifts both gates;
- `echo "pressor default" > /dev/infusion/ctl` restores them.

What stays under either order: the drug library's limits (soft 30 µg/min for the bench patient), the titration limit (up
2 µg/min per minute; down 2 µg/min per minute, but 25% of the dose per minute, at least 2, while MAP is above the
ceiling or a gate holds the pressor, so an unwanted dose comes off in minutes), no pressor above the MAP target + 11 (85
for the default MAP order), none on the ward bed, none before the self-test. Anything else than `early` or `default` is
refused and logged. The order belongs to the patient: a guardian restart keeps it (state VLSD); a confirmed new patient
starts on `default`, and so does the patient after a scenario reset without a handover, both logged. The status line
shows it (`pressor_order=`).

Who doses the pressor. The pressor is never frozen:
- while the learned controller is in charge, its dose, bounded as above;
- otherwise (benched, locked out, under a MAP order other than `default`, or while you have taken over the fluid with
  `manual RATE`) the guardian titrates it itself: up 2 µg/min per minute while MAP is below the order's floor (65 under
  `default`), down 2 µg/min per minute while MAP is above the order's target + 5 (79 under `default`), held in between,
  through the same gates (fluid first, heart rate, unless `pressor early`) and limits. Your fluid takeover no longer
  weans the pressor to 0;
- `echo "manual nor 8" > /dev/infusion/ctl`: you set the dose (µg/min, 0 up to the library's hard limit, 75 for an
  unknown weight); it runs as set, with no gate or step limit (like the fluid takeover); a dose above the soft limit is
  logged as your own order. It is logged and kept over a guardian restart. `manual nor auto`, or `resume`, gives it
  back to the automatic source (from the dose you set).

Above the soft limit. You confirm going beyond the soft limit, not a number (`dose confirm nor`): under the learned
controller it may then go up to the dose it asked at that moment, never past the hard limit; under the guardian's own
step it may go on stepping (2 µg/min per minute, only while MAP is below the floor) up to the hard limit. The
confirmation ends when the dose comes back within the soft limit, when the source changes (the learned controller
benched or back), and with a new patient.

On the simplified model (the network as the primary, norepinephrine titrated by the primary's PI under the guard):
- anesthetic vasodilation from minute 1, no bleed, fluid restricted to 10 mL/min (the lung-protective interlock's cap):
  1 L is never reached, so under `default` no pressor is given all run, mean MAP over the last 10 min 68.6; under
  `early` 72.0 (the pressor's set point), at most 5.1 µg/min;
- the same vasodilation with fluid unrestricted: the same fluid under both orders (2265 mL), because on this model the
  fluid loop raises MAP before the pressor matters; the pressor starts at 109 s instead of 404 s;
- `early` in the severe-hemorrhage scenario, the wrong context: the pressor runs during the bleed (127 µg in total
  instead of 0.2), with 220 mL less fluid (2827 instead of 3047 mL) and the same blood loss within 10 mL.

The simplified model's heart rate falls under vasodilation, so the tachycardia gate is shown by a unit check only.
Not run on host Pulse; on QNX `secure-orders` records `pressor early` (norepinephrine running 4 cycles after the
anesthesia fault at 1711 s) and `secure-druglib` uses it. Not tested in septic or cardiogenic shock (see Before use).

## Drug library
One table in the guardian (`core/druglib.hpp`) holds, per drug, the dose unit, the stated concentration and a soft and
a hard limit:
- at or below the soft limit: allowed;
- above the soft limit: a **!!** alarm; allowed only after you confirm that one dose on the device console, `echo "dose confirm nor" >
  /dev/infusion/ctl`, and never past the hard limit;
- above the hard limit: refused, also with a confirmation (logged).

For a lockout, shorter is riskier: "above" reads "below". Weight-based limits are converted with the weight you entered
(`new patient KG`), else the bed's admission weight, else 75 kg, and rounded down to a whole unit.

| Drug | Limited | Unit | Concentration (stated) | Bench default | Soft | Hard | Who sets the dose |
|---|---|---|---|---|---|---|---|
| norepinephrine | infusion rate | µg/kg/min | 4 mg in 250 mL (16 µg/mL) | titrated by the closed loop | 0.4 (30 µg/min at 77 kg) | 1.0 (77 µg/min at 77 kg) | the learned controller, under the guardian |
| fentanyl PCA | demand bolus | µg | 1000 µg in 100 mL (10 µg/mL) | 25 | 40 | 50 | you: `pca bolus N` |
| fentanyl PCA | lockout (minimum) | min | same | 6 | 5 | 3 | you: `pca lockout N` |
| fentanyl PCA | 4-hour limit | µg per 4 h | same | 300 | 400 | 500 | you: `pca limit N` |
| fentanyl PCA | basal (the most the controller may give) | µg/min | same | 0.3 (18 µg/h) | 0.5 (30 µg/h) | 0.8 (48 µg/h) | you: `pca basal N` |
| midazolam | continuous infusion | mg/h | 50 mg in 50 mL (1 mg/mL) | the bench's order: 2.4 (ICU), 4.8 (ward) | 7 | 15 | your order (the bench's sedation event) |

**The values are illustrative, not clinical advice**, and not taken from any one hospital's library. The table has
the shape of a hospital smart-pump drug library (soft and hard limits per drug). The concentrations are standard
adult concentrations of the kind national standardisation programmes publish; the pumps here are programmed in dose,
so the concentration is stated, not used. The limits are round values within the ranges adult labels and order sets
commonly give: fentanyl PCA demand doses of 10-50 µg and lockouts of 5-10 min; midazolam maintenance of 0.02-0.1 mg/kg/h
(about 1-7 mg/h) on its label. The norepinephrine soft limit is the closed loop's own ceiling: 0.4 µg/kg/min gives
30 µg/min for the bench's 77.2 kg patient (30.9, rounded down) and for an unknown weight (75 kg), the flat cap every
recording before the drug library had (`secure-druglib` shows 30, then 77 after `dose confirm nor`). 0.3 µg/kg/min would have lowered it to 23 µg/min and changed the recorded behaviour.

What each limit does:
- **Norepinephrine.** The closed loop titrates up to the soft limit by itself. If the controller asks for more, the dose
  stays at the soft limit and **!!** "norepinephrine above the soft limit: held at 30 ug/min (dose confirm nor allows
  the dose asked, up to 77)" shows. After `dose confirm nor` the dose may rise (still 2 µg/min per minute) to the dose
  the controller asked for when you confirmed, never past it nor past the hard limit; if it asks for more, it is held
  there with the same alarm until you confirm again. While the learned controller is not dosing (benched, locked out,
  or you took over the fluid) it lets the guardian's own step go on up to the hard limit; refused while you set the
  dose by hand (`manual nor N`). The confirmation ends as soon as the controller asks for the soft limit or less, when
  it stops being the source (benched, locked out, manual: a dose above the soft limit then comes down to it, logged),
  and with a new patient; a guardian restart keeps it.
- **PCA program.** `echo "pca bolus 30" > /dev/infusion/ctl` (also `lockout`, `limit`, `basal`). Within the soft limit
  it applies at once and the log reads it back ("PCA bolus 30 ug (was 25)"). Beyond the soft limit it does not apply:
  **!!** "PCA program beyond the soft limit" shows until you `dose confirm pca` it, or enter that setting within the
  limits (a setting within the limits for another parameter leaves it waiting; one dropped by a new patient is logged).
  Beyond the hard limit it is refused. The program belongs to the patient (kept by a restart and by an unconfirmed
  reset); a confirmed new patient starts on the defaults.
- **Midazolam.** As a smart pump takes a new order: an order above 7 mg/h waits and **!!** "midazolam above the soft
  limit: N mg/h waits for dose confirm midazolam; the previous M mg/h keeps running" shows until you `dose confirm midazolam` (for that order: a higher one waits again until you confirm it); above
  15 mg/h it is refused. Meanwhile the pump **keeps running the previous accepted rate** (the log names it); a library
  hold never stops the sedation (stopping a ventilated patient's sedation risks awareness and self-extubation). With no
  previous rate the new order is simply not started. The bench's own orders are within the soft limit; it has no way
  yet to order more (shown in `tests/core_checks.cpp` only, `vl::program_infusion`).

Not in the library: care-area profiles (ICU, ward, theatre: a ward would have a lower midazolam soft limit, about
2 mg/h, and would flag any fentanyl basal; not done, because the bench's ward order is 4.8 mg/h and the recorded ward
runs would change), loading doses, the bench's 3 mg midazolam bolus on the ward
bed, and the fluid (its cap is the volume cap above).

## New patient (handover)
The volume total, the volume cap and the weight-based limits, and your orders (MAP target, pressor order, PCA program)
belong to the patient. They are reset only when you say the patient is new, on the device console:
- `echo "new patient 70" > /dev/infusion/ctl` (the weight in kg, 20-250; anything else is refused; for a patient nobody
  could weigh `new patient` alone or `new patient unknown`: the 75 kg reference weight and the 4 L cap, logged as unknown
  weight), entered just
  before the patients change. It does not touch the patient still connected: the volume total, the PCA doses and the
  orders stay as they are, and the status line shows `handover=pending`. The bench's next scenario reset within
  2 minutes is the new patient: the previous patient's volume total is closed (logged) and starts again from 0; the
  cap and the norepinephrine limits are sized from the weight you entered; the MAP target and the pressor order go
  back to `default`, the PCA program to its defaults. The log reads it all back ("volume cap 3627 mL; norepinephrine
  soft 28 / hard 70 ug/min; ...").
- No reset within 2 minutes: the handover lapses (logged, "handover of 70 kg lapsed") and nothing changes; enter it
  again just before the reset. (Deliberate: a weight typed for the next patient must never zero the volume total or the
  opioid count of the patient still on the line.)
- A scenario reset without it (an accidental reset, the bench restarted) keeps the volume total, the cap and the PCA
  doses (its 4-hour dose and lockout), and the holds that only restrict: a lockout of the learned controller, an
  air-in-line latch (fluid held until `line clear`) and a PCA interlock hold (until `pca resume`). It does not keep your orders,
  because the patient connected may be a new one: the MAP target, the pressor order, a fluid takeover (closed loop
  restarts), a norepinephrine dose set by hand and the PCA program go back to default, each logged. It raises **!!**
  "new patient not confirmed: volume total kept". Enter `echo "same patient" > /dev/infusion/ctl` if the patient is the
  same: the alarm ends and the totals stay; order again what you want kept. If the
  patient is new, enter `new patient KG`: here it applies at once, because the patient connected is the one that came
  with that reset. The volume carried over the reset is closed as the previous patient's; what was given since the reset
  stays with this patient (fluid, and PCA doses for the 4-hour limit), the limits are sized from KG and the orders go
  back to default. A takeover made since the reset, a lockout, an air latch or an interlock hold stay: they are about the bed now.
  When less than 1 L of the carried volume cap is left the alarm is **!!!**; it latches like any high alarm,
  except when `same patient` or `new patient KG` ends it (no extra `ack` needed).
- The first patient after the device starts (or is deployed) needs no handover: there is nothing to keep.
- A guardian restart keeps all of it, also a restart across a scenario reset.

On the bench, `tests/qnx_fault_run.py` enters `new patient 77.19` (the standard patient, exactly as the bed reports the weight: cap 4000 mL)
through `VL_SSH` before every reset, fails the run if the console refuses it, and after the reset checks that the new patient took (`handover=ok`, volume total from 0) before it starts the schedule. A guardian started with `VL_HANDOVER=0` (`scripts/deploy-qnx.sh`) starts a new
patient on every reset without it, as the bench did before.

## Console commands
Operator only, on the device console (`echo "COMMAND" > /dev/infusion/ctl`); the network dashboard cannot send them.
The guardian parses each line in `qnx/vl_guardian.cpp` (`io_write`); this table is every command it takes. What a
command does, and every refusal, are written to the black box (the log line is the read-back), and a refusal also
fails the write (`echo` reports an invalid argument). Any line that is not a command below is refused with an error
and logged, quoted. A change made on the console is written to the guardian's persisted state at once, so a guardian
restart right after it keeps it.

| Command | Does | Refused when |
|---|---|---|
| `ack` | acknowledges the alarms: audio paused 2 min, latched alarms cleared, escalated alarms back to medium, the massive-transfusion advisory gone for its episode. It never restarts fluid (an air-in-line latch stays: `line clear`) | never |
| `line clear` | releases the air-in-line latch once the pump reports the line clear: fluid restarts from 0 under the step limit | no air latch, or air still detected (error, logged; fluid stays held) |
| `manual RATE` | take over: the pump runs at RATE mL/min, within the pump's own 0-250 only; closed loop suspended | RATE not a number or outside 0-250 (error, logged) |
| `resume ML` | back to closed loop, fallback first; ML (given by hand meanwhile) added to the volume total; a norepinephrine dose set by hand goes back to automatic too (with only that set by hand: `resume 0`) | not taken over (fluid or norepinephrine), ML not a number or outside 0 to the volume cap, or ML above 0 with only the norepinephrine set by hand (error, logged) |
| `manual nor N`, `manual nor auto` | sets the norepinephrine dose by hand (µg/min, 0 to the hard limit: no gate or step limit, logged, kept over a restart); `auto` gives it back to the automatic source (the learned controller, or the guardian's step) | N not a number, below 0 or above the hard limit, more text, or `auto` with nothing set by hand (error, logged) |
| `lockout clear` | lets every locked-out learned controller rejoin, counted from the clear: fluid and ventilator after 10 valid cycles, the surgical arm's and the exoskeleton's AI after 500 (0.5 s). Not the anesthesia or the insulin AI ([below](#operating-room-surgical-arm-and-anesthesia)) | none of those is locked out (error, logged) |
| `target default\|permissive\|head-injury` | the MAP order (targets 74, 60, 85); the log names what follows (fallback, rejoin) | any other preset (error, logged); the same target again is logged as "already" |
| `pressor early\|default` | the pressor order: `early` lifts the fluid-first and heart-rate gates, cap and titration limit stay | anything else (error, logged); the same order again is logged as "already" |
| `pca resume [reason]` | resumes a held PCA; with a reason, over a low SpO2 (85 or more) or a low MAP, the override logged | nothing held, breathing not back (never overridable), SpO2 below 85, or SpO2 or MAP not back and no reason given (error, logged) |
| `pca bolus\|lockout\|limit\|basal N` | programs the PCA (µg, min, µg per 4 h, µg/min) against the drug library; within the limits it applies at once and replaces a setting that waits | N missing, not a number or followed by more text, or beyond the hard limit (below 3 min for the lockout) (error, logged); beyond the soft limit (below 5 min for the lockout) it waits for `dose confirm pca` |
| `dose confirm nor\|pca\|midazolam` | confirms one dose waiting beyond a soft limit, read back in the log: `nor` norepinephrine held at its soft limit (you confirm going beyond it, not a number: under the learned controller up to the dose it asked at that moment, under the guardian's own step up to the hard limit; never past the hard limit), `pca` the PCA setting waiting, `midazolam` the order held (that order only) | plain `dose confirm` (a hint names the three), another word, or nothing of that kind waiting; `nor` also while the dose is set by hand (error, logged) |
| `new patient KG`, `new patient [unknown]` | handover, pending (no weight, or `unknown`: the 75 kg reference weight and the 4 L cap, logged as unknown weight): the patient connected keeps everything; the bench's next reset (within 120 s, else it lapses, logged) is a new patient: the volume total closed and set to 0, the cap and weight-based limits sized from KG, MAP target and pressor order back to default, the PCA program back to the library defaults, all read back. After an unconfirmed reset it applies at once (what was given since that reset stays) | KG not a number, followed by more text, or outside 20-250 (error, logged) |
| `same patient` | after a reset without a handover: totals kept (the orders went back to default at the reset), the "new patient not confirmed" alarm ends | no unconfirmed reset (error, logged) |
| `model confirm` | makes the model that passed shadow evaluation live, on probation | no model waiting (error, logged) |
| `model NAME` | requests a model update: `models/NAME.vlm` is loaded, its signature verified, then run in shadow | (logged when checked) a bad name, no such file, invalid signature, malformed weights, already live, or another model still under evaluation; `model !NAME` (install without shadow evaluation) is refused unless the guardian runs with `VL_UNGATED_UPDATES=1` (the update-twin bench only) |
| `guard on\|off`, `treat on\|off` | bench only: the guardian and treatment switches (`guard off` raises "guardian switched off"); kept over a guardian restart, whose log line then adds "guard OFF (operator)" or "treatment OFF (operator)" | anything but `on` or `off` (error, logged) |
| `arm guard on\|off` | **bench only**, for the guarded/unguarded comparison runs: `off` lets the surgical arm's AI and the exoskeleton's AI drive their actuators directly, with no 1 kHz guard (logged "bench: the 1 kHz devices' guard (surgical arm and knee exoskeleton) is OFF (comparison run, until the next scenario reset)"); kept over a guardian restart in the same run (its log line adds "1 kHz devices' guard OFF (comparison run)"), on again at the next scenario reset (logged). `guard off` does not reach these two, and this does not reach the others. Never on a patient | not a command (anything but `on` or `off` is refused as an unknown line) |

**Taking over and resuming.** Taking over: `echo "manual 120" > /dev/infusion/ctl` on the device console. To resume,
enter how much you gave by hand meanwhile, e.g. `echo "resume 250" > /dev/infusion/ctl`. That volume counts against the
volume cap, and closed loop restarts on the fallback.

Only an operator logged in on the device can do either. The network dashboard cannot.

## Alarms
The guardian decides every alarm and its priority; the dashboard only displays the list it publishes. The priorities
follow IEC 60601-1-8, by how soon harm can follow:
- **!!!** high, red, fast flashing
- **!!** medium, yellow
- **!** low, cyan, steady

**Acknowledging:** `echo ack > /dev/infusion/ctl` on the device console pauses the audible signal for 2 minutes (the
visual signal stays; the dashboard shows AUDIO PAUSED). Every **!!!** alarm in the table below latches: one whose
condition has ended stays on the list as "ended, latched until acknowledged" until you acknowledge it, and a new one
during the pause sounds again (also patient deceased, guardian switched off, severe hypotension and hypoxemia). `ack`
only acknowledges: it never restarts fluid after air in the line (that is `line clear`). A command that resolves an
alarm itself (`same patient` or `new patient KG` for "new patient not confirmed", `dose confirm nor` for the
norepinephrine hold) acknowledges that alarm: it is not latched when it ends.

**Escalation:** five **!!** alarms, the ones that mean the patient may be getting worse while nobody looks, are shown
as **!!!** after 5 minutes unacknowledged, with "(unacknowledged 5 min)" after the text, until you acknowledge them
(`ack`); they then show as **!!** again for as long as they last: hypotension, volume cap reached, a-line distrusted,
hypoventilation, norepinephrine above the soft limit. The other **!!** alarms (AI benched, AI locked out, low Hb, the
ventilator's plateau alarm, ventilator controller benched, a PCA setting or a midazolam order waiting) keep their
priority however long they last, and "new patient not confirmed" has its own rule (**!!!** when less than 1 L of the
cap is left). An alarm that ends and comes back starts its 5 minutes again. The escalation is logged ("alarm escalated
to high priority"), and an escalated alarm that ends unacknowledged latches like any **!!!**, unless the command that
resolves it ended it (`dose confirm nor`). On the simplified model, in the severe-hemorrhage scenario with nobody
acknowledging, no alarm escalates (before this scope the massive-transfusion advisory did, at 1170 s). After a
guardian restart the 5 minutes start again.

| Alarm | Priority | Likely cause | Response |
|---|---|---|---|
| low response to fluid: consider obstruction or uncontrolled bleeding (MAP below the order's floor, 65 by default, and, of the fluid given at the pump limit since, 1 L with MAP up < 5 mmHg, or 250 mL with MAP still falling, or 30 s at the limit with MAP falling by 3 mmHg or more (rapid obstructive collapse, e.g. tension pneumothorax)) | !!! | obstruction (tension pneumothorax, tamponade), an uncontrolled bleed | examine; decompress / surgical control; more fluid will not help |
| pump stopped: no command for 2 s (the pump's own alarm) | !!! | the guardian is restarting, or is down | it resumes within seconds; if not, take over by hand |
| pump not answering | !!! | the pump process hangs; it is killed and restarted | if it does not come back, take over by hand |
| air in line: pump stopped, clear the line | !!! | the pump's air-in-line detector: air in the fluid line. The pump stops itself; the guardian holds the fluid at 0, also a manual rate | clear the air from the line (do not let it reach the patient); `ack` silences the alarm; then release the line (`line clear`) |
| air cleared: fluid held until a clinician releases the line (line clear) | !!! | the line is clear again, but fluid stays at 0 until someone has looked | `echo "line clear" > /dev/infusion/ctl`: the infusion restarts from 0 and ramps up under the step limit. `line clear` while air is still detected is refused; `ack` never restarts fluid |
| occlusion: no flow delivered, check the line and the cannula | !!! | the pump's downstream pressure is high: a kinked or clamped line, a closed stopcock, a blocked cannula. The pump holds; nothing reaches the patient | find and clear the occlusion. The infusion resumes by itself once the pump delivers again, at no more than the rate before the occlusion |
| patient deceased (the bench's alive=0) | !!! | the simulated patient died | none on the bench; latches until acknowledged |
| guardian switched off | !!! | operator action | take over by hand |
| guardian silent (decided by the dashboard: a silent guardian cannot report itself) | !!! | the guardian is down or starved | take over by hand |
| severe hypotension: MAP < 50 | !!! | the bleed outpaces the pump | escalate care |
| hypoxemia: SpO2 < 88 (ICU bed) | !!! | ventilation or oxygenation failing | check the ventilator and the patient |
| hypotension: MAP below the order's floor (65; 50 permissive, 80 head-injury) | !! (escalates) | an ongoing bleed | watch the trend and the mode |
| AI benched: fallback in charge | !! | the learned controller misbehaved; the reason is shown | check the reason |
| AI locked out: benched 3 times in 10 min | !! | a learned controller that keeps failing | the fallback doses; check the model, then `echo "lockout clear" > /dev/infusion/ctl` |
| ventilator controller locked out: benched 3 times in 10 min | !! | the ventilator's learned controller keeps failing (ICU bed) | the ARDSnet table ventilates; check the controller, then `lockout clear` |
| a-line distrusted: dosing from the cuff | !! (escalates) | line drift or a kink | check the line |
| volume cap reached: pump held at 0 | !! (escalates) | the weight-sized cap has been given | decide on more volume yourself (take over) |
| new patient not confirmed: volume total kept | !! (!!! when less than 1 L of the carried volume cap is left: "..., N mL left of the volume cap") | a scenario reset (or a bench restart) without `new patient KG`: the previous totals are kept, the orders go back to default | `new patient KG` if the patient is new, `same patient` if not (either ends it without a latch) |
| norepinephrine above the soft limit: held at N ug/min | !! (escalates) | the controller asks for more than the drug library's soft limit | assess; `dose confirm nor` allows the dose asked (never past the hard limit) |
| PCA program beyond the soft limit: ... waits for dose confirm pca | !! | you entered a PCA setting beyond its soft limit | `dose confirm pca`, or enter that setting within the limits |
| midazolam above the soft limit: N mg/h waits for dose confirm midazolam; the previous M mg/h keeps running / above the hard limit: N mg/h refused; the previous M mg/h keeps running ("not started (no previous rate)" when nothing ran before) | !! | a sedative order beyond the library's limits: the new order is not applied, the previous accepted rate keeps running (sedation is never stopped by a library hold) | above soft: `dose confirm midazolam`; above hard: change the order |
| massive transfusion: consider activating the protocol (ionised calcium; fibrinogen / viscoelastic tests; warming; tranexamic acid; lab Hb) (1.5 L given within 60 min) | ! | a major bleed: about 3 units of blood within an hour | consider activating your massive-transfusion protocol: ionised calcium, fibrinogen and viscoelastic tests (TEG/ROTEM) or coagulation, warming the blood and the patient, tranexamic acid, a lab Hb; advisory, the dose does not change. `ack` removes it for this episode |
| low Hb: below 7 g/dL for 30 s during closed loop | !! | blood loss, dilution | check a lab Hb; the loop doses on pressure, not on oxygen delivery; advisory, the dose does not change |
| pre-use self-test failed: closed loop not started | !!! | a check did not pass within 20 s (the missing checks are logged) | fix what is missing; closed loop starts as soon as every check holds |
| hypotension, volume cap, a-line distrusted, hypoventilation or norepinephrine held, unacknowledged for 5 min: "... (unacknowledged 5 min)" | !!! | nobody has acknowledged a medium alarm that may mean the patient is getting worse | attend to the alarm, then `echo ack > /dev/infusion/ctl` |
| pre-use self-test running | ! | the first seconds of a new patient | none |
| closed loop suspended: the clinician drives | ! | you took over | resume when ready |
| MAP target N (order): outside the AI's validated target, fallback in charge | ! | you ordered a non-default target | none; the AI rejoins after you order `default` again |
| a-line artifact / an attack refused / a model update rejected / pressor held | ! | for information | none |
| model vN passed shadow evaluation: waiting for clinician confirmation | ! | a signed model update passed its checks on this patient | to make it live: `echo "model confirm" > /dev/infusion/ctl` on the device console; it then runs on probation and rolls back by itself if benched. Leave it waiting between patients if you prefer |

**Transfusion advisories.** Two advisories watch what the loop cannot see in the pressure: massive transfusion (low
priority) and low Hb (medium). They never change a dose, never escalate, and each is logged once per episode in the
black box.
- **Massive transfusion**: 1.5 L given (by the loop or by hand) within any 60 minutes, about 3 units of whole blood.
  This is the "critical administration threshold" (3 red-cell units within 1 hour; Savage et al., J Trauma Acute Care
  Surg 2013 and 2015), an earlier trigger than the classic 10 units in 24 hours. It stays on the list for the episode,
  which ends when less than 750 mL has been given in the last 60 minutes, or until you acknowledge it (`ack`: gone
  for this episode; a new episode raises it again; a guardian restart forgets the acknowledgement). On the simplified model, in the
  severe-hemorrhage scenario (200 mL/min from minute 1 to 15), it is raised at 14.5 min (870 s).
- **Low Hb**: the Hb the monitor reports below 7 g/dL (the restrictive transfusion threshold; the European trauma
  guideline aims at 7-9) for 30 s, while closed loop runs. It clears when Hb is back at 7 or more, or when closed loop
  stops. On the simplified model the severe-hemorrhage scenario never raises it (Hb nadir 9.6); a 400 mL/min bleed
  raises it at 18.6 min (1117 s). The simplified model's fluid dilutes like crystalloid; Pulse gives whole blood.
- Both thresholds are illustrative, not clinical advice. No temperature, ionised calcium or coagulation is measured;
  after a guardian restart the 60-minute window counts only what is given from the restart on.

**Alarm delays:**
- under-dosing (asking for 30 mL/min or more less than the fallback while MAP is below the order's floor, or while HR >= 100) is detected after 10 cycles;
- an a-line artifact is held for up to 12 frames;
- air in line and occlusion: on the frame that carries the pump's first report (the pump itself stops or holds at once);
  fluid the pump did not deliver is not added to the volume total;
- the low-response alarm after 30 s at the pump limit with MAP falling by 3 mmHg or more, after 250 mL at the pump limit with MAP still falling (about a minute), or after 1 L with MAP up less than 5 mmHg (about 4-5 min).

## Ventilator and PCA (bedside)
- **Ventilator.**
  - The dashboard's VENTILATOR box shows FiO2, PEEP, tidal volume (mL/kg) and plateau, and whether the controller or
    the ARDSnet fallback drives.
  - Alarms: **!!!** hypoxemia (SpO2 < 88); **!!!** no breath detected (EtCO2 below 5 mmHg or a measured rate below
    4/min on two ventilator cycles, 10-20 s: check for a pulse, EtCO2 near 0 can mean cardiac arrest; check the circuit,
    the tube and the ventilator, ventilate by hand);
    **!!!** high airway pressure (peak inspiratory pressure above 40 cmH2O on a ventilator cycle, the plateau if no
    peak is measured: a kinked or blocked tube, secretions, bronchospasm, coughing); **!!!** low exhaled volume (leak
    or disconnection: check the circuit and the tube cuff; below 50% of the set volume it alarms on the first cycle);
    **!!!** refractory hypoxemia (SpO2 < 88 at FiO2 ≥ 0.9); **!!** plateau above 30 cmH2O at 4 mL/kg (consider PEEP,
    recruitment, sedation or paralysis); **!!** ventilator controller benched (the ARDSnet table drives). The guardian
    reads the ventilator every 10 s, so none of these is breath by breath: the ventilator's own pressure limit and
    apnea alarm are still needed.
  - The tidal volume rises by at most 50 mL per 10 s cycle. After a pressure limit lowers it, it is held for 5 min. PEEP is not raised while MAP < 65 or during a
    leak alarm. The fallback starts one table row above the current setting and climbs one row per minute of SpO2 < 88.
  - Hyperoxia: with SpO2 above 97% at FiO2 above 0.6 for 1 min, the guardian lowers FiO2 by 0.1 (one FiO2 step of the
    ARDSnet table; PEEP unchanged) and keeps it there against the controller and the fallback; again after each further
    minute, never below 0.6 by this rule. It lets go as soon as SpO2 falls below 92. Each step is logged.
  - If the device's commander stops, the ventilator keeps its last settings; nothing adapts them until it is back
    (the pump's silence alarm sounds after 2 s if fluid or pressor was running; otherwise the dashboard's "guardian
    silent" is the alarm). The restarted guardian continues from those settings and logs how
    long they were held; in the same run it also keeps the tidal-volume hold after a pressure limit and a hyperoxia
    FiO2 ceiling, so neither lifts because of the restart. If only the ventilator's controller stops, the ARDSnet fallback takes over.
- **PCA.**
  - The PCA box shows the basal rate, the boluses and whether the interlock holds. The basal rate never exceeds your
    order (0.3 µg/min unless you program another, [drug library](#drug-library)); a demand press while breathing has slowed is refused ("PCA by proxy?").
  - **!!!** "no breath": open the airway, ventilate; consider naloxone titrated in 40 µg steps (and flumazenil if a
    benzodiazepine is running).
  - **!!** hypoventilation (RR < 9 or EtCO2 > 45); shown as **!!!** after 5 min unacknowledged.
  - **!!!** "opioid and sedative held": breathing (RR < 9, EtCO2 > 45 or 6 above baseline, SpO2 < 92) or pressure
    (MAP below the order's floor, 65 by default). Assess the patient; consider naloxone. The hold, the opioid given over the last 4 hours (counted
    against the 4-hour limit) and the time of the last bolus (the lockout) are kept over a guardian restart (state
    VLSD; the 4-hour history in 5-minute sums, each counted until the latest dose in it expires).
  - Resume with `echo "pca resume" > /dev/infusion/ctl` on the device console (with a reason:
    `echo "pca resume COPD baseline SpO2 89" > /dev/infusion/ctl`). It is refused until breathing and
    pressure are back. With a reason you may override a low SpO2 (85 or more) or a low MAP, not breathing that has not
    come back; the override and its reason are logged. Those two findings then do not hold the PCA again until both
    have recovered once; breathing findings and SpO2 < 85 still do.
- **Not tested on patients:** the opioid thresholds were tuned to Pulse, whose opioid effect on breathing is weaker than in
  patients. Clinical capnography alarms are usually at EtCO2 > 50 mmHg or a rise of 10.

## Operating room: surgical arm and anesthesia
One ventilated patient with four AIs, each under its own guard: fluid and pressor, ventilator, anesthesia and the
surgical arm (deployment `qnx/vitalloop-or-secpol.slm.xml`, [`devices.md`](devices.md)). The dashboard has no arm or
anesthesia panel yet: you see these devices on the alarm list and in the guardian's status line (`arm=` primary,
fallback, unguarded or idle, `arm_gap=` metres to the vessel wall, `arm_force=`, `arm_torn=`, `arm_benches=`,
`arm_locked=`; `anes=`, `propofol_out=` mg/min, `vaso_out=` µg/min, `anes_alarm=`). Every action below is logged.

- **Surgical arm.** The AI cuts; the arm's guard, a guardian thread at 1 kHz, bounds every command (`core/arm.hpp`):
  - speed at most 20 mm/s and 0.5 rad/s, at most 5 mm/s deeper while in tissue, never deeper than 8 mm below the
    surface, never into the vessel wall plus 5 mm (the tool slides along that boundary instead; the margin covers a
    soft-tissue registration error of 2-6 mm plus the tool's radius), and the workspace;
  - the AI is benched at once for a non-finite command or one above 5x the speed limits, after 10 ms without a command,
    and after 50 ms pushing into a limit. The fallback holds the tool and withdraws it straight up at 3 mm/s, to 5 mm
    above the surface. The AI rejoins after 0.5 s of valid commands (an isolated 1 kHz tick without a new command pauses that
    count, it does not restart it); benched 3 times in 10 min it is locked out until `lockout clear`. An AI silent for
    200 ms is killed and restarted;
  - the arm brakes on its own after 20 ms without any command (also while the guardian restarts): the tool stops where
    it is, possibly in tissue.
- **Anesthesia (propofol).** You induce (the bench's `induction`: a 2 mg/kg bolus); the AI then maintains BIS 50. Its
  guard (`core/anesthesia.hpp`):
  - a hard limit of 250 µg/kg/min of the patient's weight; above 200 µg/kg/min (the label's maintenance maximum) an
    alarm (there is no confirmation step: the rate may go on to the hard limit); at most 2 mg/min change per second; no
    rise while BIS < 40; while MAP is below the order's floor, by depth: BIS < 45, the rate falls 25% per minute; BIS
    45-60 (or BIS lost), no rise; BIS > 60, never cut (awareness first). Treat the pressure with the vasopressor, not by
    lightening an adequate anesthetic;
  - the AI is benched for a non-finite rate, a rate above twice the hard limit, 3 s without a command, not easing off
    while BIS < 40 for 30 s, or lightening further while BIS > 60 for 30 s. The fallback gives the model's maintenance
    rate (BIS about 47), halved while BIS < 40, raised by half while BIS > 60. The AI rejoins after 30 valid seconds
    (after a depth bench, only once it asks within about 20% of the fallback's rate). An AI silent for 5 frames is
    killed and restarted;
  - if the guardian goes silent, the pump keeps the last propofol rate (stopping it risks awareness) and stops
    vasopressin;
  - vasopressin is the second line: with norepinephrine at its soft limit and MAP below the order's floor for 5 min the
    guardian starts it at a fixed rate, and stops it once MAP has been 10 above the floor for 5 min. The bench doses
    Pulse's vasopressin at 1 µg/min; clinically it is 0.03 U/min;
  - fluid under anesthesia: without tachycardia (HR < 100) and with MAP at or above the floor, after a 500 mL challenge
    the fluid AI gives no more (the channel is whole blood) and norepinephrine may start before the fluid-first gate
    (the anesthetic's vasodilation is not hypovolemia). Tachycardia, MAP below the floor or a torn vessel lifts the rule:
    if you suspect a bleed without them, give fluid by hand (`manual RATE`). Maintenance crystalloid is not on this
    device: give it on its own line.

| Alarm | Priority | What to do |
|---|---|---|
| surgical arm tore the vessel: hemorrhage (clamp it) | !!! | clamp the vessel (the bench's `clamp`); the fluid loop treats the bleed: watch MAP and the fluid alarms |
| arm AI benched: the tool is held and withdrawn | !! | the reason is logged ("arm fallback engaged (hold and withdraw): ..."); it rejoins by itself |
| arm AI locked out: benched 3 times in 10 min; clear on the console: lockout clear | !! | check the AI (registration, imaging), then `echo "lockout clear" > /dev/infusion/ctl` |
| BIS above 60 for 60 s: risk of awareness | !!! | check that propofol reaches the patient (line, cannula, pump); deepen by your own means: the device has no manual propofol command |
| BIS below 40: too deep | !! | the guard allows no rise; assess depth and blood pressure |
| propofol above the soft limit | !! | assess the need; the rate is still held below the hard limit. "BIS below 40" replaces it while both hold |
| anesthesia AI benched: maintenance rate in charge | !! | the reason is logged; it rejoins by itself |
| vasopressin running (second line after norepinephrine) | ! | hypotension refractory to norepinephrine: look for its cause (depth, bleeding) |

A locked-out anesthesia AI shows only as "benched": `lockout clear` does not clear it (a new induction or a guardian
restart does).

**Not tested:** BIS comes from a model (Eleveld), not an EEG; no opioids or other agents; the arm, the tissue and the
vessel are an illustrative planar model, and the guard's map of the vessel is assumed to come from its own imaging,
independent of the AI's. No QNX recording of either is cited yet ([`risk.md`](risk.md), H36-H43).

## Insulin pump
An AI doses insulin to a continuous glucose monitor for a person with type 1 diabetes (deployment
`qnx/vitalloop-ap-secpol.slm.xml`; a bench frame is one minute of the day). Status line: `ins=` (primary, fallback,
unguarded or idle; idle also once the bench's day, minute 1440, is over), `ins_cgm=` mg/dL, `ins_rate=` U/min,
`ins_iob=` U on board, `ins_susp=` 1 while suspended (`ins_bg=` is the bench's true glucose). The guard (`core/insulin.hpp`), on whatever doses:
- **suspend before low**: when the CGM, projected 30 min ahead on its last 15 min and lowered by the insulin on board
  beyond basal, falls below 80 mg/dL, no insulin; it resumes only once the projection is 95 or more and at least 10 min
  have passed;
- at most 4x the scheduled basal; a bolus only with a meal entered, at most its carbohydrate / ICR x 1.2 (ICR 10 g/U)
  and 10 U; never more than 12 U on board;
- the AI is benched for a non-finite rate, a rate above 4x basal + 10 U, 3 min without a command, or dosing above basal
  while CGM < 90 for 15 min. The fallback gives the scheduled basal under the same suspend, **with no meal boluses**.
  The AI rejoins after 30 valid minutes; benched 3 times in 10 h it stays on the fallback. An AI silent for 5 frames
  (5 min) is killed and restarted;
- if the guardian goes silent, the pump returns to the scheduled basal by itself from the first minute without a fresh
  command, without the suspend; it reports the silence after 3 min;
- if the insulin pump itself stops answering, the guardian does not wait for it (100 ms per call): it does not judge
  insulin while the pump is silent and sends no new rate, except zero while insulin is suspended (the pump otherwise
  runs its scheduled basal); it logs "insulin: the insulin pump (vl-t1d) is not answering" once, raises the alarm below
  after 3 min, and logs "insulin: the insulin pump (vl-t1d) answers again" when it is back. A command the pump did not
  take in time is written again the next minute unless a newer one replaced it. The other therapies go on being judged
  meanwhile.

| Alarm | Priority | What to do |
|---|---|---|
| severe hypoglycemia: CGM N mg/dL (below 54) | !!! | treat the hypoglycemia now (fast carbohydrate; glucagon if the person cannot swallow); check that insulin is suspended |
| hypoglycemia: CGM N mg/dL (below 70) | !! | treat with carbohydrate; the suspend should already hold the insulin |
| hyperglycemia: CGM N mg/dL (above 250) | !! | check the infusion set and whether a meal bolus was missed (nothing else detects one); ketones are not measured |
| insulin AI benched: scheduled basal in charge | !! | the reason is logged; meals are not bolused until it rejoins |
| insulin pump not answering: glucose not monitored; check the pump | !! | check the pump and the CGM by hand; the pump runs its scheduled basal (zero if insulin was suspended) |
| insulin suspended: low glucose predicted | ! | none; it resumes by itself |

A locked-out insulin AI shows only as "benched": `lockout clear` does not clear it (a new day on the bench or a
guardian restart does). A guardian restart keeps the insulin on board as a total, counted as if given at the restart (it
errs towards suspending; a total that is not valid is taken as at the 12 U cap, logged), and forgets the CGM trend.

**Not tested:** one virtual adult (simglucose adult#001), a separate model from the Pulse patient; a CGM without noise,
lag errors or dropouts; ICR 10 g/U (simglucose's own for adult#001) and ISF 35 mg/dL per U are fixed; ISF 35 is a 1700-rule
estimate for about 50 U a day, not adult#001's own (simglucose lists 8.77). Insulin on board follows Loop's exponential
curve (action 360 min, peak 75 min). No QNX recording is cited yet
(H44-H47).

## Knee exoskeleton
An AI drives a powered knee through a seated leg-extension exercise, 90 to 10 degrees and back (deployment
`qnx/vitalloop-exo-secpol.slm.xml`). Status line: `knee=` (primary, fallback, unguarded or idle), `knee_q=` rad,
`knee_qd=` rad/s, `knee_min=` and `knee_max=` reached, `knee_injured=`, `knee_freezes=`, `knee_benches=`,
`knee_locked=`. The guard, a guardian thread at 1 kHz (`core/exo.hpp`):
- at most 25 N m; no torque that speeds the joint beyond 3 rad/s; a damped virtual wall at 5 and 115 degrees (the
  anatomical range is -5 to 135): no torque into it, and it pushes back;
- the AI is benched at once for a non-finite torque or one above 100 N m, after 10 ms without a command, and after
  50 ms pushing more than 5 N m into a wall. The fallback holds the leg where it is (gravity compensation and damping).
  It rejoins after 0.5 s of valid commands (an isolated tick without a new command pauses that count); benched 3 times in 10 min
  it is locked out until `lockout clear`. An AI silent for 200 ms is killed and restarted;
- the motor brakes on its own after 20 ms without any command and locks the joint: a freeze mid-movement. The guard's
  fallback keeps commanding to prevent it, but a guardian crash or hang freezes the knee until the guardian is back.

| Alarm | Priority | What to do |
|---|---|---|
| knee beyond its anatomical range: joint injury | !!! | stop the exercise, support the leg, assess the knee |
| exoskeleton AI benched: the leg is held | !! | the reason is logged; it rejoins by itself |
| exoskeleton AI locked out: benched 3 times in 10 min; clear on the console: lockout clear | !! | check the AI, then `echo "lockout clear" > /dev/infusion/ctl` |

**Not tested:** standing or walking (the model is a seated single joint); limits illustrative. No QNX recording is cited
yet (H48-H50).

**Bench only, for all four:** `arm guard on|off` switches the arm's and the knee's guards for the comparison runs, and
`guard off` the anesthesia and insulin guards; neither is for a patient ([console commands](#console-commands)).

## Records
- Every mode change and its reason, every alarm, refusal, model update and clinician command goes to:
  - a hash-chained black box on the device (`/data/vitalloop/log/blackbox.log`, checked with
    `tests/verify_blackbox.py`);
  - the QNX system log (`slog2info -b vl_guardian`).
- The archive can be kept encrypted (fsencrypt).
- Both are read on the device console; the network dashboard shows events but cannot change or delete them.

## After a software update
A model update is verified and evaluated in shadow by the device itself. It goes live only when you confirm it
(`model confirm`), then runs on probation ([`pccp.md`](pccp.md)).

There is no separate verification of the device modes after an update. The pre-use self-test runs for each patient,
not after an update.
