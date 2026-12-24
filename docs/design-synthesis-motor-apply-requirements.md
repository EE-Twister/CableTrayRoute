# What motor Apply still needs

Overall review class: **Screening only**. A proposal with motors can be applied when every
requirement below is closed for every motor and nothing else blocks it. Until then each
motor with an open requirement carries the blocking issue `MOTOR_PROTECTION_UNRESOLVED`,
which names what is still open. A missing fault study adds a second blocker,
`MOTOR_FAULT_STUDY_REQUIRED`. This page was checked against the code on December 22, 2026.

## How a requirement closes

`analysis/designSynthesisMotorRequirements.mjs` builds the list after every motor check
has run. The review section **What each motor still needs** and the text report show it.

| Check result | What closes the requirement |
| --- | --- |
| Passes | Nothing more is needed. |
| Fails | A design change. A recorded reference never clears a failed check. |
| No result | A recorded reference: the calculation, drawing or data sheet that covers the item. |

- **Starter parts and settings** and **Starting voltage** accept no reference. The app must
  propose the parts and settings it saves, and starting voltage must pass.
- **Fault current at the starter** accepts a reference only after the fault study has run.
- **Coordination** stays open only when the project says the code requires it. A reference
  can then cover breaker pairs that have no published data.
- **Overload timing** and **cable withstand** close on a passing comparison only when its
  curves or fault histories are not marked synthetic.
- **Assembled rating** and **enclosure, terminals, grounding and code edition** always need
  a reference, because the app has no check for them.

References are stored in `equipment[].motor.protectionReferences`. Its `basis` text names
the contactor, overload relay and dial, motor breaker and setting, cable size and fault
current. If the design changes, the basis no longer matches and the references stop
counting until they are entered again. The app does not open or verify references, and a
complete list is not an engineering approval.

## What Apply saves

The motor's cable record gets `motor.starter`: contactor, overload relay with its dial and
trip class, motor breaker with its trip rating and instantaneous setting, the conditional
rating, and how each requirement was closed, including the reference text. The full source
record is kept with the other device evidence under `motor.starter.evidenceRef`.

Apply generates the proposal again from its own inputs and refuses it if the result
differs. Undo and redo treat the starter as part of the same step. A later generation
reports a conflict instead of overwriting a starter that was edited in the project.

## Engineer sign-off

An applied project stays blocked from issue, and its exports carry the preliminary motor
notice, until an engineer signs off the motor protection. On the Project Dashboard, the
review gate **Engineer sign-off for motor protection** lists each motor with its starter,
settings and references. **Sign off** records the engineer's name, the date and a note.

After sign-off, the gate is reviewed. The cable, panel and one-line exports carry
"Motor protection reviewed by (name) on (date). References not checked by the app."
Other open gates and workflow blockers still stop an issue.

Apply records the design that the motor checks ran on. `analysis/designSynthesisMotorSignoff.mjs`
compares the project with that record every time the gate is read:

| Change after Apply | Effect |
| --- | --- |
| Motor data, starter or settings, conductor size, the breaker for the circuit, or a cable, breaker or item of equipment between the motor and its source | Issue is blocked and the gate cannot be signed. Undo the change, or make it in Design Synthesis and apply again. |
| Length of the motor cable or a cable above it | The sign-off no longer applies. An engineer can sign off again. |
| Anything else, such as notes, insulation type or circuits without the motor | None. |

Putting a changed value back restores the sign-off. Applying the same design again keeps
it, and applying a different design removes it. A project applied before sign-off was
available must be generated and applied again. A preliminary review project cannot be
signed off. The app does not check who signs or what a reference says.

## Requirements

| Requirement | What the code does today | What is missing |
| --- | --- | --- |
| Starting voltage | Checks each motor start against the supplied limit and revises conductors. | Nothing for this screen. |
| Breaker rides through starting | Compares the proposed instantaneous setting with the first starting peak (described below). | The tolerance Siemens publishes for these breakers, and manufacturer peak inrush for motors that fall between the two peaks. The breaker's thermal trip during a long start is not checked. |
| Overload trip limit | Compares the relay's nominal trip current with the NEC 430.32(A)(1) limit (described below). | Motors of 1 hp or less, the higher limits of 430.32(C), the adopted code edition, and a sourced calibration for the largest (S3) relay. |
| Overload lets the motor start, then protects it | Compares user-supplied trip and withstand curves when they are entered. | Qualified relay and breaker curves, and motor hot and cold stall times. The bundled examples are synthetic. |
| Fault duty at the starter | Requires a fault study that includes every motor. Compares the symmetrical current and first peak with each breaker's rating (described below). | Maximum and minimum utility cases, peak duty of the starter combination and panel, manufacturer confirmation of the breaker test X/R, and ground faults. |
| Conductor fault withstand | Compares supplied fault histories with the conductor limit. | Actual clearing time of the selected breaker. |
| Coordination with upstream devices | Compares each motor breaker with the breakers above it (described below). Blocks only when the project says the code requires coordination. | Data for a Siemens motor breaker under an Eaton feeder breaker, overload relay curves, ground-fault trips and devices across a transformer. |
| Starter assembly rating | Shows a conditional certificate rating for the exact parts. | Grounding compatibility, enclosure, terminals and the assembled-panel rating, which need project confirmation. |
| Saving the starter | Apply saves the parts, settings, references and evidence (described above). | Nothing for this step. An [engineer sign-off](#engineer-sign-off) releases the applied project. |

The manual-controller method has the same gaps. Its instantaneous release is not covered
by the ride-through check, so that requirement needs a reference.

## Suggested order

1. Breaker ride-through during starting. **Implemented.**
2. Overload trip limit, using the motor's service factor and temperature rise. **Implemented.**
3. Require the fault study for motor proposals and add peak duty. **Implemented.**
4. Coordination with upstream breakers. **Implemented** for the published pairs below.
5. Save the starter on Apply and replace the unconditional block with the per-motor list. **Implemented.**

## Breaker ride-through check

`analysis/designSynthesisMotorBreakerRideThrough.mjs` runs for every motor with a
separate branch-breaker candidate. All currents are RMS equivalents (peak ÷ √2):

- **Starting current** = locked-rotor current × circuit voltage ÷ motor rated voltage.
- **Calculated peak** = starting current × `1.02 + 0.98 e^(−3R/X)`, the IEC 60909 peak
  factor, with R/X taken from the locked-rotor power factor.
- **Fully offset peak** = starting current × 2. This is the 2.8 × RMS upper value in the
  [DOE motor tip sheet](https://www.energy.gov/sites/prod/files/2014/04/f15/avoid_nuisance_motorsys_ts6.pdf).
- **Lowest trip** = proposed setting × 0.7.

| Result | Condition |
| --- | --- |
| Pass | Lowest trip is at or above the fully offset peak. |
| May trip on start | Lowest trip is below the calculated peak. Adds the warning `MOTOR_BREAKER_MAY_TRIP_ON_START`. |
| Not established | Lowest trip is between the peaks, or a setting or motor value is missing. |

The 0.7 factor is an assumption. It uses the −30% side of a general field-test tolerance
for adjustable breakers, taken from a
[secondary source](https://wiki.testguy.net/t/trip-tolerances-for-field-testing-of-circuit-breakers/61).
No tolerance published by Siemens for the TM230 trip units was found. Replace it when
one is available.

The review and reports name the smallest listed setting that passes. The generator does
not change the proposed setting. For the bundled 10 hp sample (90 A locked rotor,
0.3 power factor), the calculated peak is 131.6 A and the fully offset peak is 187.8 A.
Its 150 A setting could trip at 105 A, so it is flagged; 270 A is the smallest setting
that passes.

## Overload trip limit check

`analysis/designSynthesisMotorOverloadLimit.mjs` runs for every motor with a starter
candidate when the project code is NEC. Enter `motor.serviceFactor` and
`motor.temperatureRiseC` from the nameplate, in Design Synthesis or in the Equipment
List (`motorServiceFactor`, `motorTemperatureRiseC`). Both are optional.

- **Limit** = 125% of nameplate current when the service factor is 1.15 or more, or the
  temperature rise is 40 °C or less. Otherwise it is 115%. See the
  [EEPower explanation](https://eepower.com/technical-articles/sizing-overload-protection-for-motors-above-1-hp/)
  of NEC 430.32(A)(1).
- **Nominal trip** = proposed dial × the 1.25 calibration in the relay's UL certificate.

| Result | Condition |
| --- | --- |
| Pass | Nominal trip is at or below the limit. |
| Over the limit | Nominal trip is above the limit for the entered values. Adds the warning `MOTOR_OVERLOAD_TRIP_LIMIT_EXCEEDED` and states the highest dial that passes. |
| Not established | Neither nameplate value is entered and the trip is above 115%, or the relay, horsepower or code basis is outside the check. |

The generator sets the dial to nameplate current, so the nominal trip is always 125% of
nameplate. A motor marked 1.0 service factor, with no rise of 40 °C or less, is therefore
flagged; its dial must be 92% of nameplate or lower. The generator does not lower the
dial, because Siemens instructs setting it to rated motor current and a lower dial can
trip under load.

## Fault study requirement and peak fault check

`analysis/designSynthesisMotorFaultDuty.mjs` runs for every proposal with a motor.

**Requirement.** Supply `faultStudy` or `faultScenarios`, with the utility and every
motor. Without one the proposal carries the blocker `MOTOR_FAULT_STUDY_REQUIRED`. A
preliminary review project can still be created. Proposals without motors are unchanged.

**Peak check.** Every proposed breaker in the proposal is checked, in each scenario:

- **Fault current** = the larger of the current available at the breaker's line side and
  the largest current through it, RMS symmetrical, including motor contribution.
- **X/R** = the ratio at the breaker's bus after solving the network with every reactance
  scaled to 24 Hz in a 60 Hz system, then divided by 0.4. This is the equivalent-frequency
  method in IEC 60909. It handles the utility and motors having different X/R.
- **Fault peak** = fault current × √2 × `1.02 + 0.98 e^(−3R/X)`.
- **Tested peak** = the same formula with the breaker's rating and its test X/R: 1.7 for
  ratings up to 10 kA, 3.2 up to 20 kA, and 4.9 above that.

| Result | Condition |
| --- | --- |
| Pass | Fault current and fault peak are within the rating and tested peak. |
| Above the tested peak | Fault peak is above the tested peak. Adds the blocker `MOTOR_BREAKER_PEAK_DUTY_EXCEEDED`. |
| Above the rating | Symmetrical current is above the rating. The existing device screen adds the blocker. |
| Not established | The study is missing or did not evaluate, the breaker rating is not comparable, or a motor is modeled as out of service in every study. |

The test X/R values come from
[EC&M](https://www.ecmweb.com/design/short-circuit-current-duties-circuit-breakers-and-fuses-part-2),
a secondary explanation of UL 489. An
[IEEE chapter paper](https://ewh.ieee.org/r6/san_francisco/ias/archive/pdf/archived_presentations/Standards_and_Ratings_for_MCCBs__ICCBs__and_PCBs.pdf)
gives first peaks of about 2.2 × RMS at X/R 4.9 and 2.3 × RMS at X/R 6.6, which this
formula reproduces. No manufacturer statement for the proposed breakers was found.

The check trusts the study's utility source. If its current is below the maximum the
utility can supply, the peak is understated.

## Coordination with upstream breakers

`analysis/designSynthesisMotorCoordination.mjs` compares each motor breaker with every
breaker above it at the same voltage. It answers two questions:

- **To 0.1 s:** do the two breakers' curves stay apart above 0.1 s?
- **Selective:** do they also stay apart down to 0.01 s, up to the fault current?

Set `criteria.coordinationRequirement`, or **Breaker coordination the code requires** in
the workspace:

| Value | Use | Effect |
| --- | --- | --- |
| not set, or `not-required` | Other projects | A pair that is not selective adds the warning `MOTOR_BREAKERS_NOT_COORDINATED`. |
| `0.1-seconds` | Health care (NEC 517) | Every pair must coordinate to 0.1 s, or `MOTOR_COORDINATION_REQUIRED` blocks. |
| `selective` | NEC 620, 645, 695, 700, 701 and 708 | Every pair must be selective, or `MOTOR_COORDINATION_REQUIRED` blocks. |

When coordination is required, "not established" also blocks. A preliminary review project
can still be created. The article list comes from a
[Minnesota state bulletin](https://dli.mn.gov/sites/default/files/pdf/eli_bulletin_ocpd_coordination.pdf);
the project team must confirm which articles apply.

**Siemens over Siemens.** `data/siemens3vaSelectivity.json` holds the 25, 30, 35, 50, 60,
70 and 90 A rows of Tables 21 to 32 and 41 to 49 in the
[Siemens selectivity guide](https://support.industry.siemens.com/cs/attachments/109983282/SIE_PG_3VA_SelectivityGuide.pdf)
(CBPG-3VAST-0323, March 2023), checked against the PDF pages. The guide assumes each
adjustable upstream trip is at its highest setting.

**Siemens under Eaton.** No published table was found. When Eaton's curve shows the
feeder breaker clearing in less than 0.1 s at the fault current, the pair is reported as
not selective. Below that current it is not established, so this combination cannot pass.

**Feeder breaker choice.** When coordination is required and the project does not supply
its own `protectiveDevices`, each panel with a motor uses one of these Siemens feeder
breakers instead of the general Eaton list:

| Breaker | Rating | At 480 V | [SPEEDFAX](https://cache.industry.siemens.com/dl/files/309/109983309/att_1316107/v1/SF-17-Sect-07-ALL-web.pdf) pages |
| --- | --- | --- | --- |
| 3VA6210-6HL31-0AA0 | 100 A | 65 kA | 7-62, 7-64 |
| 3VA6325-6HN31-0AA0 | 250 A | 65 kA | 7-68, 7-69 |
| 3VA6440-6JP31-2AA0 | 400 A | 65 kA | 7-72, 7-73 |

The smallest one that coordinates with every motor breaker on the panel is used. The
feeder conductor is then sized for that breaker, so it can be larger than the load needs.
NEC 430.62(B) allows a feeder device based on the conductor's ampacity; the project team
must confirm this for the adopted code. The panel bus rating follows the breaker too.
Other breakers and other projects keep the general list.

- A 90 A motor breaker coordinates only up to 3,000 A under the 250 A breaker, or 5,200 A
  under the 400 A breaker. Above that the requirement still blocks.
- A feeder that needs more than 400 A, or more than 65 kA, also stays blocked.
- For a 90 A motor breaker the 250 A breaker is tried even where only the 400 A one would
  pass at the fault study's current. Supply the 400 A breaker in `protectiveDevices` then.
- None of these breakers has a ground-fault trip.

## Which failures are warnings

Exceeding a breaker's fault rating or tested peak blocks the proposal by itself. A failed
ride-through or overload result adds a warning and keeps that motor's requirement open, so
a preliminary review project can still show it.
