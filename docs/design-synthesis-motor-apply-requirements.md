# What motor Apply still needs

Overall review class: **Screening only**. Every proposal with a motor carries the
blocking issue `MOTOR_PROTECTION_UNRESOLVED`, so Apply stays disabled. The issue is
added without conditions in `finalizeMotorRevision` in `analysis/designSynthesis.mjs`:
no input or passing study clears it today. This page lists what has to exist before
that can change. It was checked against the code on December 22, 2026.

## Requirements

| Requirement | What the code does today | What is missing |
| --- | --- | --- |
| Starting voltage | Checks each motor start against the supplied limit and revises conductors. | Nothing for this screen. |
| Breaker rides through starting | Compares the proposed instantaneous setting with the first starting peak (described below). | The tolerance Siemens publishes for these breakers, and manufacturer peak inrush for motors that fall between the two peaks. The breaker's thermal trip during a long start is not checked. |
| Overload trip limit | Picks a relay whose range contains the nameplate current and sets the dial to that current. | The motor's service factor or temperature rise. Neither is an input, so the 125% and 115% limits of NEC 430.32 cannot be told apart. |
| Overload lets the motor start, then protects it | Compares user-supplied trip and withstand curves when they are entered. | Qualified relay and breaker curves, and motor hot and cold stall times. The bundled examples are synthetic. |
| Fault duty at the starter | Calculates initial symmetrical current, with motor contribution, when a fault study is supplied. | A requirement that the study is supplied, peak and asymmetrical duty, and ground faults. |
| Conductor fault withstand | Compares supplied fault histories with the conductor limit. | Actual clearing time of the selected breaker. |
| Coordination with upstream devices | Not evaluated. | Qualified curves for both devices and a comparison at the available fault current. |
| Starter assembly rating | Shows a conditional certificate rating for the exact parts. | Grounding compatibility, enclosure, terminals and the assembled-panel rating, which need project confirmation. |
| Saving the starter | Apply has no motor-specific handling. | Saved contactor, overload and breaker settings that survive regeneration and undo. |

The manual-controller method has the same gaps, and its instantaneous release is not
covered by the ride-through check. When every row can be evaluated, the unconditional
issue should be replaced by one that lists the open requirements for each motor.

## Suggested order

1. Breaker ride-through during starting. **Implemented.**
2. Overload trip limit, by adding service factor and temperature rise as motor inputs.
3. Require the fault study for motor proposals and add peak duty.
4. Coordination, once qualified curves are available. This depends on manufacturer data
   that earlier searches did not find; see the
   [manufacturer evidence review](design-synthesis-motor-evidence.md).
5. Save the starter on Apply, then replace the unconditional block.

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

A failed result is a warning because motor Apply is already blocked, and a preliminary
review project must still be able to show it. A pass clears only this check.
