# Calculation Accuracy Review

> **Current status — 2026-10-25 UTC:** This document records corrections and scoped checks, including the [cable thermal tranche](cable-thermal-verification-2026-09-18.md), [conditional cable fault thermal screen](design-synthesis-cable-fault-withstand.md), [explicit initial fault-network integration](design-synthesis-fault-network.md), and [bounded TCC equipment comparisons](tcc-equipment-protection.md). It is not a blanket validation of every calculation or input range. The [calculation and feature review](calculation-feature-review-2026-09-16.md) records the C1–C10 defects as originally reproduced; the [correction verification](calculation-correction-verification-2026-09-17.md) records subsequent repairs and acceptance results. Overall readiness remains **Screening only**.

Review of the engineering calculation modules for formula/numerical errors and
for clarity of the inputs and assumptions each calculation makes. Findings are
grouped into **corrected errors** (output was wrong) and **clarified
assumptions** (output unchanged, but a simplification/limitation is now
documented so users are not misled).

The subsequent [independent calculation evidence review](calculation-evidence-verification-2026-09-17.md)
records transformer voltage-base referral and ground-grid effective-length
defects exposed by the next benchmark tranche, together with the verification
of their corrections and revised evidence classifications.

The [Design Synthesis study handoff review](design-synthesis-study-handoff.md)
records a separate integration correction: generated drawings previously lost
cable impedance and produced spurious load-flow branches. Generated and saved
graphs now retain the physical circuits, load power, impedance, and cable
ampacity metadata. The standalone study budget and result-serialization fixes
are part of that verification; they do not change the convergence tolerance
or establish full industrial-design readiness.

## Corrected errors

The [bounded TCC equipment-curve review](tcc-equipment-protection.md) records
corrections to endpoint clamping, vertical-boundary selection and missed interior
damage limits. Unknown coverage no longer produces an evaluated time or margin.
This improves the protection checking path without establishing exact
manufacturer clearing semantics or completing motor protection.

The [explicit initial fault-network review](design-synthesis-fault-network.md)
adds a separate Design Synthesis network model for remote motor infeed, complex
voltage-base transfers and shared-path current division. Its independently
derived fixtures include numerical cancellation and 25/50-load routed cases.
Legacy local-equivalent calculations retain their existing scope, and complete
motor fault duty and protection remain unresolved.

The subsequent [proposed-device current screen](design-synthesis-device-fault-screen.md)
records source-end placement assumptions and distinguishes line-terminal current
from actual current through the proposed device. Its independent oracle inserts
explicit ideal breaker branches, including a mixed-voltage aggregate secondary
main and a complex transformer tap. Full protection adequacy remains unevaluated.

The [transformer foundation review](design-synthesis-transformers.md) records
corrections to tapped-transformer terminal currents, shunt accounting, and
voltage-drop reporting across voltage levels, with independent power-balance
checks and separate final-gate status.

The [September 18 cable thermal verification](cable-thermal-verification-2026-09-18.md)
adds a separate geometry-based direct-burial thermal screen and public source
profiles. It also records corrections to the legacy load-profile screen's core
count, heat-capacity units, and time-constant scaling. These changes retain the
overall **Screening only** classification.

The optional [cable fault thermal screen](design-synthesis-cable-fault-withstand.md)
adds a separate conditional adiabatic comparison for final sourced copper MC
cables using per-phase signed branch histories. Its source coefficient and
nominal metal areas are independent of the direct-burial thermal model above.
Its continuous fault-selection mode now checks endpoint limits and every
interior position of every generated cable against every selected conductor;
legacy bus-only requests retain their prior scope. Complete extrema describe
the supplied rounded coefficient model, without network forward-error or
physical-input uncertainty bounds. It does not calculate actual device
clearing or establish cable qualification. The [acceptance contract](design-synthesis-acceptance.md)
records implementation verification; complete protection remains unresolved.

Automatic conductor trials now connect a failed conditional comparison back to
the sizing/routing pipeline under the existing shared absolute revision budget.
Independent cases cover current feedback after resizing, endpoint EMT and tray
capacity changes, retained operating-current margins, source-stock exhaustion,
and exact saved criteria/history. This closes the automatic resizing gap for
the supported bus and continuous cable-span screens. Actual protective
clearing and complete motor protection remain unresolved. Independent exact
SymPy root isolation verifies the new degree-six polynomial model; a synthetic
cross-cable interior fault fixture fails the thermal limit despite passing
endpoint/midpoint samples. The shared legacy fault solver retains exact output
parity across 711 differential cases.

| Module | Issue | Fix |
| --- | --- | --- |
| `analysis/groundGrid.mjs` | `Kii` corner-weighting factor was **inverted** vs IEEE 80-2013 Eq. 82 (returned `1` for grids without rods and `1/(2n)^(2/n)` for grids with rods — backwards). This skewed the mesh factor Km and therefore the mesh voltage Em used for the touch-voltage safety check. | `Kii = hasRods ? 1 : 1/(2n)^(2/n)` |
| `analysis/harmonics.js` | IEEE 519 **voltage THD limit table was wrong**: 69–161 kV was checked against 8 % (should be 2.5 %), > 161 kV against 12 % (should be 1.5 %), and < 1 kV was not distinguished from MV. The high-voltage limits were far too lenient — a 138 kV bus would pass at 8 % when the standard requires 2.5 %. | IEEE 519-2022 Table 1: ≤1 kV → 8 %, ≤69 kV → 5 %, ≤161 kV → 2.5 %, > 161 kV → 1.5 % (test copy corrected too). |
| `analysis/seismicBracing.mjs` | Vertical seismic force applied the importance factor `Ip` in the bracing-required branch (`0.2·SDS·Ip·Wp`) but not in the no-bracing branch. ASCE 7 §12.4.2.2 defines `Ev = 0.2·SDS·D` with **no Ip**. | Both branches now use `0.2·SDS·Wp`. |
| `cabletrayfill.js`, `analysis/designRuleChecker.mjs`, and `analysis/trayFill.mjs` | Tray fill was represented by divergent page-local lookups and generic 40%/50% thresholds. One lookup also had wrong 30″ and 36″ ladder values, and the simplified mixed-cable classification could produce a false Article 392 result. | Replaced user-facing Article 392 determinations with one NEC 2023, 392.22(A)(1)–(4) evaluator using exact listed-width values, the 4/0 boundary, Column 2/4 mixed-cable penalties, control/signal depth cap, and explicit incomplete/out-of-scope states. Generic percentages remain labeled only as geometric or project-capacity screens. |
| `conduitfill.js` | The per-row **Count column was collected but ignored** — fill area and the 1/2/over-2 conductor fill limit (NEC Chapter 9 Table 1) were based on the number of table rows, not the number of conductors. A row with Count = 3 was treated as one conductor. | Each row is expanded into its number of cables before area, limit selection, packing, and jam-ratio checks. The row now has separate Cables and Conductors per Cable fields: a 3/C cable is one circle of its OD, parallel sets are that many cables, and only a row whose OD is too small to hold its conductors is counted as loose single conductors. |
| `analysis/arcFlash.mjs` and `analysis/dcShortCircuit.mjs` | Calculated incident energy was incorrectly converted into task-based PPE categories, including a non-existent "Category 5." The incident-energy and PPE-category-table methods are separate NFPA 70E selection methods. | Calculations now report the incident-energy method and a conservatively rounded-up minimum arc rating; they do not assign a PPE category. |
| `analysis/dcShortCircuit.mjs` | The DC model used a nonstandard `2π`/calorie-factor expression, a fixed enclosure multiplier, and counted a one-way cable resistance only once. | Uses the Ammerman open-air `Earc/(4πd²)` and LV-switchgear enclosure `kEarc/(a²+d²)` equations, converts units explicitly, and uses `Rb + 2Rc(one-way) + Rbus`. |
| `analysis/dcShortCircuit.mjs` | The DC arc voltage was `20 + 0.534·G·I^0.12`, applying the current factor to the gap term only. Stokes–Oppenlander / Ammerman give `R_arc = (20 + 0.534·G)/I^0.88`, so `V_arc = (20 + 0.534·G)·I^0.12`. At 600 V, 0.02 Ω, 25 mm, 100 ms, 455 mm the arc voltage was 65.4 V instead of 112.1 V and the incident energy 1.61 instead of 2.51 cal/cm². The fixed-point iteration could also stop unconverged. | Corrected formula; the operating point is found by bisection (unique root); below the transition current `10 + 0.2·G` the result reports no sustained arc. |
| `analysis/loadCombinations.mjs` (now part of `structuralLoadCombinations.mjs`) | The seismic stability combination applied vertical earthquake load as `0.9D + Ev`, losing the downward/uplift sign reversal. | LC-S2 now uses `0.9D − Ev`, and the envelope retains minimum and maximum-absolute vertical demand for uplift checks. |
| `analysis/loadCombinations.mjs` (now part of `structuralLoadCombinations.mjs`) | Snow appeared only as `0.2S` in the seismic case and dead load alone was missing, so snow-loaded tray was checked for far too little vertical load. | Added ASCE 7-22 §2.3.1 combinations LC-D1 `1.4D`, LC-G1 `1.2D + 1.0S + 0.5W` and LC-W3 `1.2D + 1.0W + 0.3S`. The snow input is an ASCE 7-22 strength-level load; the pages say to multiply ASCE 7-16 and earlier ground snow loads by 1.6. |
| `analysis/loadCombinations.mjs` (now part of `structuralLoadCombinations.mjs`) | LC-W1 used `1.2D + 1.6W`. The 1.6 belongs to the allowable-stress wind maps of ASCE 7-05 and earlier. The page takes its speed from the strength-level ASCE 7-22 maps, so the sideways load was 60 % too high. LC-S1 used the ASCE 7-16 snow factor `0.2S` beside a strength-level ASCE 7-22 snow load. | One shared list, `analysis/asceLoadCombinations.mjs`, now serves all three load combination pages: `1.2D + 1.0W` and `1.2D + Ev + Eh + 0.15S`. For 41.5 lb/ft of wind the sideways load is 41.5 lb/ft on every page, where two pages gave 66.4. Sources are cited in that file. |
| `analysis/seismicBracing.mjs` | The longitudinal brace force was taken as 40 % of `Fp × Wp`. | Longitudinal force per foot is now the full `Fp × Wp`: ASCE 7 §13.3.1 applies Fp independently in each horizontal direction. Brace spacing is still reported separately for each direction. |
| `analysis/capacitorBank.mjs` | 7th-harmonic detuning rationale text said "shift resonance below h=5" (copy/paste from the 5th-harmonic branch). | Corrected to "below h=7". |
| `analysis/supportSpan.mjs` and `analysis/productConfig.mjs` | NEMA traditional load classes were decoded incorrectly (for example, `12A` was treated as 12 lb/ft at 12 ft). In the traditional designation, the number is the span in feet and A/B/C represents 50/75/100 lb/ft. | Replaced the class tables with the 8/12/16/20 ft × 50/75/100 lb/ft combinations. Product selection now checks both required span and actual cable weight without cubic load reinterpretation. |
| `analysis/busDuctSizing.mjs` | Single-phase voltage drop applied a two-conductor loop and then an extra `√3`, overstating the drop by `√3`. | Single-phase now uses `2 I L (R cosφ + X sinφ)`; three-phase retains `√3 I L (R cosφ + X sinφ)`. |
| `analysis/motorStartCalc.mjs` | Soft-starter input current was scaled by applied voltage squared. The square-law relationship applies to motor torque; supply current during voltage ramp is approximately proportional to voltage for the model used here. | Soft-starter current now scales as `I = I_LR × V_pu`; torque remains proportional to `V_pu²`. |
| `analysis/windLoad.mjs` | NEMA tray capacity was scaled linearly with inverse span. For the stated L/100 deflection model, allowable uniform load scales with `1/L³`; the linear rule overstated capacity at spans longer than the class reference span. | Capacity normalization now uses `w_actual-span = w_rated × (L_rated/L_actual)³` (since replaced by the inverse square below the rated span: see [wind-load.md](wind-load.md)), and the class table includes all 8/12/16/20 A/B/C combinations. |

| `analysis/generatorSizing.mjs` | Altitude and ambient-temperature factors were multiplied into the load, which reduced the recommended nameplate rating at adverse sites. The built-in size selector also returned 2,000 kW even when the requirement exceeded that catalog ceiling, and NFPA 110 Type was described as a runtime/application class. | Required nameplate kW now divides site load and motor-step demand by the combined available-capacity factor. Above-range requirements return no selected size and a warning. NFPA 110 Type is limited to restoration time; runtime is identified as a separate Class/project requirement. |
| `analysis/harmonics.js` and downstream report/coach consumers | Capacitor kVAR was used as if it were susceptance in siemens, making the shunt model 1,000 times too large. The calculation also inferred fundamental current without power factor and downstream UI/report logic presented a single-source screen as IEEE 519 compliance. | Capacitor susceptance now uses `B = kvar × 1000 / V_LL²`, source impedance is derived from three-phase short-circuit MVA with explicit X/R scaling, and current uses direct amperes or three-phase kW/voltage/power factor. Missing bus voltage or short-circuit MVA withholds source-level VTHD. The radial network screen now preserves source results while adding every bus and branch plus vector PCC aggregation and optional current TDD; it remains explicitly screening-only pending frequency-dependent equipment data and field verification. |
| `analysis/voltageStability.mjs` | Q injection was clamped at zero net reactive load, flattening the Q-V sweep once injection exceeded the original demand. Sequential Newton-Raphson nonconvergence was labeled as a physical collapse/nose and converted into unsupported MW/MVAR stability margins. | Q injection can now produce net capacitive bus demand. Solver nonconvergence is reported only as a numerical boundary; physical P-V nose and reactive margins are withheld pending continuation power flow. UI, chart accessibility labels, contracts, and documentation use the same semantics. |
| `analysis/insulationCoordination.mjs` | Protective margin was calculated from derived required withstand (`Ucw`) divided by arrester residual voltage, so selecting a higher BIL/SIL did not change the reported coordination margin. | Protective margin now uses the selected equipment withstand: `(selected BIL or SIL / arrester residual − 1) × 100`. The deterministic calculation remains a preliminary screen and identifies IEC 60071-2:2023 review and manufacturer insulation/arrester data as required for final coordination. |

## Major rework: implemented models and benchmark scope

The following entries describe the earlier implementation work and its identified fixtures. Agreement with those fixtures does not establish full standards coverage or validate every supported configuration.

| Module | What was done |
| --- | --- |
| `analysis/arcFlash.mjs` + new `analysis/ieee1584.mjs` | Replaced the previous IEEE 1584-2002-style heuristic with a **faithful IEEE 1584-2018 implementation**: the full coefficient tables (Tables 1–7), the intermediate average arcing current, the arcing-current variation correction factor, the enclosure-size correction (equivalent enclosure size + Table 7 polynomials), the voltage interpolation between the 600/2700/14 300 V models, and the incident-energy and arc-flash-boundary equations. `runArcFlash` now evaluates **both the maximum (full) and minimum (reduced) arcing-current scenarios** — each with its clearing time determined at the arcing current, not the bolted fault — and reports the worst-case energy, as the standard requires. Validated to the standard's **Annex D.1 (MV) and D.2 (LV) worked examples** in `tests/ieee1584.test.mjs` (I_arc, E, and AFB all within rounding). Out-of-range inputs are flagged. The TCC arc-flash limit-curve overlay and the `ieee1584-arc-flash` validation benchmark were updated to the 2018 model. |
| `src/voltageDrop.js` + new `src/necTable9.mjs` | Voltage drop now uses the **full AC formula** `Vd = factor·I·L·(R·cosθ + X·sinθ)` with **NEC Chapter 9 Table 9 AC resistance and reactance** (75 °C, magnetic vs non-magnetic conduit) and the **load power factor** (`cable.power_factor`, default 0.9). Reactance is no longer neglected, so the result is correct for low-PF and large-conductor circuits. Falls back to temperature-corrected DC resistance (X = 0) when a size is not tabulated. Validated against a hand calculation in `tests/voltageDropReactance.test.mjs`. |

### Protective-device curve evaluation

`analysis/timeCurrentCurve.mjs`, `analysis/tccAutoCoord.mjs`, and
`analysis/arcFlash.mjs` now share one non-mutating log-log evaluator that
preserves duplicate-current and near-vertical segments. Arc flash selects the
upper/total-clearing boundary and rejects extrapolation; automatic coordination
compares the upstream lower boundary with the downstream upper boundary and
cannot report coordination above a required curve domain. Arc-flash output
records clearing-time source, curve status/domain, and protective-library
readiness. Screening or out-of-domain clearing-time use makes the result
incomplete and therefore ineligible for draft labels.

### Arc-flash clearing time

The arc duration is the device's total clearing time at the arcing current
(IEEE 1584-2018 §6.9). `analysis/arcFlash.mjs` builds it as follows and records
the parts in `calculationInputs.clearingTimeComponents`:

- **Fuses and other total-clearing curves.** The upper (total-clearing) curve
  time is used as is. Fuses use their `clearing` profile.
- **Low-voltage breakers with integral trip units.** The manufacturer curve is
  already total clearing, so nothing is added on the curve. In the
  instantaneous region the library holds only an instantaneous delay setting
  (10 ms by default), which is not a clearing time, so the time is at least the
  IEEE 1584-2002 Table 1 breaker time: 1.5 cycles for molded-case breakers and 3
  cycles for insulated-case and power breakers, or the device's `openingTime`
  when recorded. (The 2018 edition has no such table; its Table 1 holds
  arcing-current coefficients.)
- **Relays, and medium- or high-voltage breaker records.** These curves are
  relay operate time only, so the breaker opening time is added in every
  region: the device's `openingTime` (a component `opening_time`, in seconds,
  overrides the library record), otherwise Table 1 by device voltage — 3 cycles
  below 1 kV, 5 cycles for 1–35 kV or unknown voltage, 8 cycles above 35 kV. A
  breaker with no voltage class and no known voltage is timed this way too. A
  relay instantaneous element is taken to operate in no less than 1 cycle, and a
  recorded relay output-contact time is added.
- **Reclosers, contactors and switches** in their instantaneous region take 1
  cycle to operate plus the same opening time. Their curves are used as drawn.
- **Frequency.** Cycles are converted at `options.frequencyHz`, else the first
  component `frequency_hz`, else 60 Hz.
- **Instantaneous pickup tolerance.** The arcing current is treated as
  instantaneous only at or above the pickup × (1 + tolerance), using the
  device's `instantaneousTolerance` (fraction or percent), else +25% for a
  thermal-magnetic molded-case breaker and +10% for others. Between the
  nominal pickup and that bound the time-delay curve is used and a note says so.
- **Maximum arc duration.** 2 s unless the Arc Flash page setting (saved in
  `studySettings.arcFlash.maxArcDurationS`) or `options.maxArcDurationS` says
  otherwise. It applies to a device that is slower than that and to one that may
  never trip, and the notes say when it was used. IEEE 1584-2018 allows 2 s where
  a person can move away; enter a longer time where they can't. A clearing time
  typed on the equipment is not limited. Equipment Evaluation keeps using the
  device's own time (`calculationInputs.deviceClearingTimeSeconds`).
- **Below the curve.** When the arcing current is below the device curve's
  lowest current, the device may not clear the arc. The energy uses the maximum
  arc duration and the result stays incomplete.
- **Line side of the main.** Equipment with **Arc Flash Location** set to "Line
  side of main" (`arc_flash_side`) is calculated with its nearest device left out,
  because a main inside the equipment does not clear an arc on its own line
  terminals. The worse of the two sides is reported. With nothing above the main,
  the maximum arc duration is used.
- **Above the curve.** An IEC 60255-151 or IEEE C37.112 relay curve is drawn to
  20 times pickup. Above that the relay time at 20 times pickup is held (plus
  the breaker opening time) and a note says so. A relay is never slower at a
  higher current, so this does not understate the energy. A tabulated curve that
  ends below the arcing current stays a screening result (incomplete), using the
  longer of 0.2 s and the time at the end of the curve. Coordination does not
  hold either value: it would overstate the upstream device's delay, so the
  Auto-Coordinate and CTI results stay "Above curve range" there.

#### Several sources feeding one arc

On a board fed by more than one source, or with running motors, each protective
device carries only part of the arcing current. `analysis/faultCurrentSplit.mjs`
reads that part from the solved short-circuit network (two transformers on one
utility are two paths), and each device is timed on its own share, referred
through any transformer to the device's voltage.

- **How long the arc lasts.** Until the last device clears. When one opens, the
  network is solved again without it and the energy adds up step by step, so the
  second step uses the current the remaining sources really supply. That is more
  than their first share, because they no longer divide the common supply. A
  remaining device keeps the longer of its times at the two currents and gets no
  credit for clearing early. The arc-flash boundary is the distance where the
  steps together give 1.2 cal/cm².
- **Motors** feed the arc without passing the main, so the main is timed without
  them. They stay in the arcing current for the whole arc (no decay), and a motor
  feeder does not set the duration.
- **A source path with no linked device** is timed at the 0.2 s screening time
  and the result is incomplete.
- **A source left with less than the IEEE 1584-2018 range** (0.5 kA bolted up to
  600 V, 0.2 kA above) once the others have opened adds no energy, and a note
  says so.
- **When the network cannot be solved**, the device is timed on the total current
  as before, and the result says so and is incomplete.

The result lists the split in `notes`, `calculationInputs.clearingBySource`,
`calculationInputs.arcStages` and `calculationInputs.motorSharePct`. A location
with a single source and no motors is calculated exactly as before. A clearing
time entered on the equipment itself still applies to the whole arc.

Example: two 1500 kVA 13.8/0.48 kV transformers (5.75%) with both mains closed,
each main set to 0.3 s short time and 16 kA instantaneous. The 33.3 kA arc puts
16.6 kA through each main, inside the instantaneous pickup tolerance, so each
clears on short time: 0.36 s and 20.9 cal/cm². Timed on the total current it was
0.05 s and 2.9 cal/cm².

Example: 13.8 kV switchgear, 20 kA bolted, VCB, 914 mm, cleared by a relay
instantaneous element. The previous 10 ms clearing gave 0.22 cal/cm²; 1 cycle
plus the 5-cycle default breaker opening (0.1 s) gives about 2.2 cal/cm².

## Clarified assumptions (no numeric change)

| Module | Assumption now documented |
| --- | --- |
| `analysis/arcFlash.mjs` | Input defaults (electrode config VCB/VOA, gap 25 mm, working distance 455 mm, 508 mm cube enclosure, 0.48 kV, a 0.2 s screening clearing-time assumption, a 2 s maximum arc duration for a device that is slower or may not trip, and 60 Hz for converting breaker opening cycles) are listed in the docstring and surfaced per-result when an input is missing. The clearing-time assumption is not calculation-ready. |
| `analysis/seismicBracing.mjs` | The component-force equation is the **ASCE 7-16 §13.3.1 form** (`Fp = 0.4·ap·SDS·Wp·(1+2z/h)/(Rp/Ip)`); the revised ASCE 7-22 §13.3.1 equation (Hf, Rμ, Car, Rpo) is **not** implemented. The 12 ft / 40 ft brace spacings are NEMA VE 2 guidance values, not literal ASCE 7 limits. SDC E/F are derived from conservative SD1 thresholds as a stand-in for the §11.6 `S1 ≥ 0.75` rule, because the tool collects SD1 but not S1. |
| `src/voltageDrop.js` | Power factor defaults to 0.9 lagging when `cable.power_factor` is absent; conduit material defaults to non-magnetic (PVC/aluminum) for the Table 9 column selection. |

## Earlier scoped checks (not complete validation)

The earlier review checked the aspects listed below. It did not establish correctness across all inputs, numerical boundaries, UI adapters, or report paths. In particular, the new review found an IEC 60909 thermal-factor overflow and documented IEC 60287 simplifications and an invalid-geometry result; see the current review and [IEC 60287 guide](iec60287.md) before relying on either module.

`analysis/iec60909.mjs` (c-factors, κ, K_T, ip, Ik1/Ik2/Ik3),
`analysis/dcShortCircuit.mjs` (Stokes-Oppenlander arc voltage and corrected Ammerman/Wilkins energy-density models),
`analysis/iec60287.mjs` (ampacity, thermal resistances, dielectric loss),
`analysis/windLoad.mjs` (`qz = 0.00256·Kz·Kzt·Ke·V²`, Kz profile),
`analysis/structuralLoadCombinations.mjs` (ASCE 7 §2.3/§2.4 combos),
`analysis/supportSpan.mjs` (5wL⁴/384EI span scaling after the class-table correction; replaced since, because a class is a strength rating on one span: see [support-span.md](support-span.md)),
`analysis/cableFaultBracing.mjs` (single- and three-phase electromagnetic force),
`analysis/conduitFill.mjs` (NEC Chapter 9 fill limits — correctly multiplies by conductor count),
`analysis/intlCableSize.mjs` (correction factors only: its IEC ampacity tables were later found shifted between columns and
were replaced with the published ones in December 2026, and grouped cables now have to be given as bunched or in one layer),
`analysis/motorStartCalc.mjs` (FLA and reduced-voltage starter currents after the soft-starter correction),
and the grounding tolerable touch/step voltage equations in `groundGrid.mjs`.
