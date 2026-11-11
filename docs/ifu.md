# Instructions for use (draft, test bench)

Laid out as the FDA PCLC guidance's labeling section (§VIII) asks. VitalLoop is a test bench, not a medical device;
this page shows what its labeling would have to say, and where the bench falls short of it.

## What the device does
VitalLoop titrates fluid (and optionally norepinephrine) to keep mean arterial pressure (MAP) near **74 mmHg** in a
bleeding patient. The target is fixed in the software: you cannot set it (a known gap: permissive hypotension before
bleeding control, or a higher target in head injury, would need a target you order). Norepinephrine is capped at
30 µg/min and changes by at most 2 µg/min per minute. It is held until 1 L of fluid has been given and while HR ≥ 100;
the guardian holds it at 0 on the ward bed.
- A **learned controller** (a neural network) proposes a rate every second.
- A **guardian** checks each proposal, and limits whatever reaches the pump:
  - at most 250 mL/min, changing by at most 60 mL/min per second;
  - no fluid while MAP is above 90;
  - a total volume cap sized to the patient's admission weight: about 52 mL/kg (4 L for the bench's standard 77 kg
    patient). If the weight is unknown or implausible (outside 20-250 kg, or the patient arrived already bleeding),
    the cap is 4 L.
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
  - head injury (which needs a higher MAP target);
  - cardiogenic or septic shock.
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
visual signal stays; the dashboard shows AUDIO PAUSED). A high-priority alarm whose condition has ended stays on the list
as "ended, latched until acknowledged" until you acknowledge it. A new high-priority alarm during the pause sounds again.

| Alarm | Priority | Likely cause | Response |
|---|---|---|---|
| low response to fluid: consider obstruction or uncontrolled bleeding (MAP < 65 and, of the fluid given at the pump limit since, 1 L with MAP up < 5 mmHg, or 250 mL with MAP still falling) | !!! | obstruction (tension pneumothorax, tamponade), an uncontrolled bleed | examine; decompress / surgical control; more fluid will not help |
| pump stopped: no command for 2 s (the pump's own alarm) | !!! | the guardian is restarting, or is down | it resumes within seconds; if not, take over by hand |
| pump not answering | !!! | the pump process hangs; it is killed and restarted | if it does not come back, take over by hand |
| guardian switched off | !!! | operator action | take over by hand |
| guardian silent (decided by the dashboard: a silent guardian cannot report itself) | !!! | the guardian is down or starved | take over by hand |
| severe hypotension: MAP < 50 | !!! | the bleed outpaces the pump | escalate care |
| hypotension: MAP < 65 | !! | an ongoing bleed | watch the trend and the mode |
| AI benched: fallback in charge | !! | the learned controller misbehaved; the reason is shown | check the reason |
| AI locked out: benched 3 times in 10 min | !! | a learned controller that keeps failing | the fallback doses; check the model, then `echo "lockout clear" > /dev/infusion/ctl` |
| a-line distrusted: dosing from the cuff | !! | line drift or a kink | check the line |
| volume cap reached: pump held at 0 | !! | the weight-sized cap has been given | decide on more volume yourself (take over) |
| pre-use self-test failed: closed loop not started | !!! | a check did not pass within 20 s (the missing checks are logged) | fix what is missing; closed loop starts as soon as every check holds |
| pre-use self-test running | ! | the first seconds of a new patient | none |
| closed loop suspended: the clinician drives | ! | you took over | resume when ready |
| a-line artifact / an attack refused / a model update rejected / pressor held | ! | for information | none |
| model vN passed shadow evaluation: waiting for clinician confirmation | ! | a signed model update passed its checks on this patient | to make it live: `echo "model confirm" > /dev/infusion/ctl` on the device console; it then runs on probation and rolls back by itself if benched. Leave it waiting between patients if you prefer |

**Alarm delays:**
- under-dosing (asking for 30 mL/min or more less than the fallback while MAP < 65, or while HR >= 100) is detected after 10 cycles;
- an a-line artifact is held for up to 12 frames;
- the low-response alarm after 250 mL at the pump limit with MAP still falling (about a minute), or after 1 L with MAP up less than 5 mmHg (about 4-5 min).

## Ventilator and PCA (bedside)
- **Ventilator.**
  - The dashboard's VENTILATOR box shows FiO2, PEEP, tidal volume (mL/kg) and plateau, and whether the controller or
    the ARDSnet fallback drives.
  - Alarms: **!!!** hypoxemia (SpO2 < 88); **!!!** low exhaled volume (leak or disconnection: check the circuit and the tube cuff; below 50% of the
    set volume it alarms on the first cycle); **!!!** refractory hypoxemia (SpO2 < 88 at FiO2 ≥ 0.9); **!!** plateau
    above 30 cmH2O at 4 mL/kg (consider PEEP, recruitment, sedation or paralysis); **!!** ventilator controller benched
    (the ARDSnet table drives). There is no high-pressure or apnea alarm on the ventilated bed.
  - After a pressure limit lowers the tidal volume, it is held for 5 min. PEEP is not raised while MAP < 65 or during a
    leak alarm. The fallback starts one table row above the current setting and climbs one row per minute of SpO2 < 88.
  - If the device's commander stops, the ventilator keeps its last settings.
- **PCA.**
  - The PCA box shows the basal rate, the boluses and whether the interlock holds. The basal rate never exceeds your
    order (0.3 µg/min here); a demand press while breathing has slowed is refused ("PCA by proxy?").
  - **!!!** "no breath": open the airway, ventilate; consider naloxone titrated in 40 µg steps (and flumazenil if a
    benzodiazepine is running).
  - **!!** hypoventilation (RR < 9 or EtCO2 > 45).
  - **!!!** "opioid and sedative held": breathing (RR < 9, EtCO2 > 45 or 6 above baseline, SpO2 < 92) or pressure
    (MAP < 65). Assess the patient; consider naloxone.
  - Resume with `echo "pca resume" > /dev/infusion/ctl` on the device console (with a reason:
    `echo "pca resume COPD baseline SpO2 89" > /dev/infusion/ctl`). It is refused until breathing and
    pressure are back. With a reason you may override a low SpO2 (85 or more) or a low MAP, not breathing that has not
    come back; the override and its reason are logged. Those two findings then do not hold the PCA again until both
    have recovered once; breathing findings and SpO2 < 85 still do.
- **Not tested on patients:** the opioid thresholds were tuned to Pulse, whose opioid effect on breathing is weaker than in
  patients. Clinical capnography alarms are usually at EtCO2 > 50 mmHg or a rise of 10.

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
