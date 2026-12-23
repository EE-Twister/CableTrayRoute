# Equipment Evaluation

**Page:** `equipmentevaluation.html`  
**Module:** `analysis/equipmentEvaluation.mjs`  
**Navigation:** Studies → Protection → Equipment Evaluation

## Overview

The Equipment Evaluation study checks every equipment item on the one-line diagram against the available fault current from the Short Circuit and Arc Flash studies. It produces a pass/fail/incomplete compliance table — the standard "equipment duty evaluation" deliverable required by most electrical engineering clients.

## Checks Performed

### 1. AIC — Interrupting Rating (NEC 110.9)

Compares the device interrupting rating (AIC, in kA) against the interrupting duty at that bus: the largest of the three-phase, line-to-ground and double-line-to-ground bolted fault currents, multiplied where the system X/R is above the X/R the rating was tested at.

| Device | Test X/R | Factor, r = system X/R |
|--------|----------|------------------------|
| UL 489 molded or insulated case breaker, up to 10 kA | 1.73 | (1 + e^(-π/r)) / (1 + e^(-π/r_test)) |
| UL 489 breaker, over 10 to 20 kA | 3.18 | same |
| UL 489 breaker, over 20 kA | 4.9 | same |
| Power breaker (C37.13, UL 1066) | 6.6 | same |
| Fused power breaker, low-voltage fuse | 4.9 | √(1 + 2e^(-2π/r)) / √(1 + 2e^(-2π/r_test)) |
| Power fuse above 1 kV | 15 | √(1 + 2e^(-2π/r)) / √(1 + 2e^(-2π/r_test)) |

Example: 30 kA at X/R 15 on a 65 kA power breaker is 30 × 1.117 = 33.5 kA; on a UL 489 breaker rated over 20 kA it is 30 × 1.186 = 35.6 kA.

A low-voltage breaker with no **Breaker Type** entered is taken as UL 489. A breaker above 1 kV is rated for X/R up to 17; above that the check is Incomplete and asks for the manufacturer's review (IEEE C37.010-2016 3.2.12). Buses, switchboards, busways and SCCR values are compared with the fault current itself.

**Fuses above 1 kV.** The check depends on the **Fuse Type**, or on the linked library device:

- **Power fuse:** its symmetrical rating is taken as given at X/R 15, as [S&C publishes it](https://sandc.com/globalassets/sac-electric/documents/public---documents/sales-manual-library---external-view/specification-bulletin-242-31.pdf). Example: 13.5 kA at X/R 25 on a 14 kA fuse is 13.5 × 1.051 = 14.2 kA, so it fails.
- **Cutout, distribution link, or type not entered:** the X/R of its test is not known. It passes where the rating covers the total rms asymmetrical current, fault × √(1 + 2e^(-2π/r)), and is Incomplete between that and the symmetrical current.
- **Asymmetrical Interrupting Rating entered** (from the data sheet, beside the symmetrical rating): asymmetrical ÷ symmetrical replaces the test factor for either type.

The One-Line alerts and colors read the drawing, not the linked library device, so set **Fuse Type** there as well.

Factors: [TP-6 Tables 1 to 4](https://www.wbdg.org/FFC/DOD/STC/twewg_tp6.pdf). The One-Line alerts and colors, the closed-tie check and the TCC page use the same rule.

- **Pass:** `duty kA ≤ interruptRating kA`
- **Fail:** Device is undersized — replace with a higher-rated device.
- **Incomplete:** No interrupt rating entered, or Short Circuit study not run. Also when the device's **Rated Voltage** is not entered or is more than 10% below the system voltage: a short-circuit rating holds only up to its voltage, so it can fail here but not pass. The same goes for a saved Short Circuit result that holds no system voltage, as an imported one can. The same applies to an SCCR. A linked device's rating is read at the system voltage and needs no entered voltage.

Applies to: Breakers, fuses, relays, disconnects, reclosers, panels (via `main_interrupting_ka`), switchboards (via `interrupting_ka`), busways (via `short_circuit_rating_ka`).

### 2. Withstand — Short-Time Withstand (I²t Rule)

Checks the short-time withstand current rating against fault current at the actual clearing time, using the constant-energy (I²t) rule:

```
I_adjusted = ratingKA × √(ratingSeconds / max(clearingSeconds, ratingSeconds))
```

The rating is derated only for clearing times longer than the rated duration. A faster clear never
raises the withstand above the nameplate value, because the equipment's peak (mechanical) capability
limits it.

- **Pass:** `fault kA ≤ I_adjusted`
- **Fail:** Device or bus cannot withstand the fault for the clearing time — reduce clearing time or upgrade rating.
- **Incomplete:** No withstand rating entered, or no clearing time available. Also when the rating has no duration in cycles: a fault above the rating fails, but nothing passes, because a 3-cycle and a 30-cycle rating differ tenfold in the energy they allow.

Applies to: Breakers (an entered withstand rating or the linked device's short-time withstand), switchboards (via `withstand_1s_ka` at 60 cycles).

### 3. Cable I²t Thermal Duty (NEC 110.10 / ICEA P-32-382)

Checks that the conductor cross-section is sufficient for the available fault current and clearing time:

```
A_min = (I_fault_A × √t) / k   [mm²]
```

Where the device clears within one cycle, I_fault is 1.3 times the symmetrical current, because the first half cycle is offset by a DC part (Eaton Bussmann series guide). The note says so. The fault current in the table stays the symmetrical one.

| Insulation | Before → end of fault | k, copper | k, aluminum |
|------------|-----------------------|-----------|-------------|
| PVC, THWN, THW (75 °C) | 75 → 150 °C | 104.5 | 68.4 |
| THHN, THWN-2 (90 °C) | 90 → 150 °C | 92.4 | 60.5 |
| XLPE, EPR, XHHW-2 (90 °C) | 90 → 250 °C | 142.0 | 92.8 |

The end temperature follows the insulation, not its continuous rating: every thermoplastic, THHN included, is limited to 150 °C. The constants come from the ICEA P-32-382 equation, so an entered conductor temperature or another rating gives its own value. Insulation that is missing or not recognized is taken as thermoplastic, and the note says so. The TCC cable damage curve uses the same constants.

A cable drawn on the one-line is checked at both ends, and the worse result is reported:

- **Fed end:** the fault current of the bus, breaker or transformer winding it is wired to, with the clearing time there. A fault just inside this end is not limited by the cable, so it is the larger current.
- **Far end:** the Short Circuit result on the cable itself, with the cable's own clearing time, which can be longer.

Cables in parallel sets (**Parallel Runs**) are checked for two different faults, and the note says which one decides:

- **Fed end:** a fault inside one set, which carries the whole current. Each set has to survive it alone, as with a single cable.
- **Far end:** a fault beyond the cable. The sets share the current, so two sets see half each.

Because the fed end keeps the whole current, sharing only changes the result where the far end decides, which is where the device is slower at the lower current. The TCC damage curve is for a fault beyond the cable, so it adds the sets.

Example: 200 ft of #2 from a 1500 kVA, 480 V transformer sees 6.7 kA at its far end and 31.8 kA at its fed end. At 0.05 s the far end needs 14 mm² and the fed end 68 mm², and #2 has 33.6 mm², so it fails. Where Arc Flash gives no time at the fed end, or the time there was typed on a bus for an arc at that bus, the cable's own time is used. A `clearing_time` entered on the cable applies to both ends.

A Cable Schedule row is found on the one-line first, then checked in the same way:

1. The cable symbol or the wire that names the row.
2. Otherwise the equipment its **From Tag** and **To Tag** name. Where a breaker or fuse is drawn between the two, it is taken as the cable's own device.

A row whose From Tag is missing, not on the one-line, or there more than once is Incomplete, and the note says which. It is never given another place's fault current or clearing time. The far end is checked only where Arc Flash has a time for the cable's own device there. A breaker at the far end has a time of its own, which is not used. The note says when the far end was left out.

- **Pass:** `A_actual ≥ A_min` at both ends
- **Fail:** Upsize conductor or reduce clearing time.
- **Incomplete:** Conductor size not specified, no short-circuit data for the cable or for what it is wired to, no clearing time, or a schedule row that can't be found on the one-line.

Applies to: Cable segments on the one-line (`type: 'cable'`) and cable schedule entries (`getCables()`).

### 4. SCCR — Short-Circuit Current Rating (NEC 409.22)

Compares the assembly SCCR against available fault current. Applies to MCCs (type `mcc`, or the library MCC, which is a `panel` with subtype `mcc`) and to disconnects, starters and drives that have an `sccr_ka` value. An MCC is judged on its SCCR alone: the AIC and withstand checks are added only where those ratings are entered.

A board drawn as a plain bus has no rating check. The page lists such buses as not checked. Draw a main board as a Switchboard, Panel or MCC to check its rating.

### 5. Peak and Momentary — First-Cycle Ratings

Compares the first-cycle current with ratings stated as a peak, or as rms asymmetrical current. The peak is the one Short Circuit calculates (its half-cycle peak, or i_p in the IEC method), scaled up where a ground fault is larger than the three-phase fault. The rms asymmetrical current is fault × √(1 + 2e^(-2π/r)).

| Rating | Compared with | Checked on |
|--------|---------------|------------|
| **Peak Rating** (close and latch, making or peak withstand), or the linked device's making capacity | Peak current | Any device or enclosure with the rating |
| None entered, breaker above 1 kV | Peak current, against 2.6 × the interrupting rating at 60 Hz or 2.5 × at 50 Hz ([IEEE C37.04-2018](https://law.resource.org/pub/us/cfr/ibr/inc/ieee/ieee.c37.04.2018.pdf) 5.6.2.3) | Every breaker above 1 kV |
| **Momentary Rating** (momentary or fault closing, kA rms asymmetrical) | Rms asymmetrical current | Any device or enclosure with the rating, such as a load-break switch |

Example: 24 kA at X/R 30 has a peak of 24 × √2 × 1.901 = 64.5 kA, within the 65 kA of a 25 kA breaker. At 24.5 kA it is 65.8 kA and fails.

- The 2.6 and 2.5 are rounded. Where the X/R is within what they cover (17 at 60 Hz, 14.1 at 50 Hz), a peak up to 2.6% above them passes.
- Below 1 kV, the X/R factor of the interrupting check already works on the peak for breakers, so nothing is added unless a peak rating is known.
- With no X/R, the check uses the highest current possible (no resistance) and is Incomplete if the rating does not cover it.
- As with the interrupting rating, nothing passes above the device's rated voltage or without one.

## Prerequisites

1. **One-Line:** Add breakers, fuses, switchboards, and cable segments with the relevant rating properties filled in (see below).
2. **Short Circuit:** Run to generate `threePhaseKA` results.
3. **Arc Flash** *(optional but recommended):* Provides clearing times per component. A time that Arc Flash only assumed (0.2 s, or the maximum arc duration when the device may not clear) is not used: the check stays Incomplete and says why. Where Arc Flash limited a slow device to the maximum arc duration, these checks use the device's own longer time. A `clearing_time` entered on the component is used when Arc Flash has none.

## Entering Rating Data

Open the One-Line editor, select a component, and fill the following properties:

| Component | Property | Description |
|-----------|----------|-------------|
| Breaker/Fuse | `interrupt_rating_ka`, `interrupting_rating_ka` | AIC interrupting rating (kA) |
| Breaker | `breaker_type` | Construction, which sets the test X/R (UL 489 if blank) |
| Breaker, fuse, switch, recloser, contactor, starter, drive, panel, MCC, busway | `short_time_withstand_ka` | Short-time withstand (kA) |
| Same | `short_time_withstand_cycles` | Withstand duration (60 Hz cycles). Needed for a pass. |
| Fuse | `fuse_type` | Low voltage, power fuse above 1 kV, or distribution cutout or link |
| Fuse | `interrupting_rating_asym_ka` | Asymmetrical interrupting rating (kA rms), above 1 kV |
| Breaker, switch, switchboard | `peak_rating_ka` | Close and latch, making or peak withstand rating (kA peak) |
| Load-break switch | `momentary_rating_ka` | Momentary or fault-closing rating (kA rms asymmetrical) |
| Switchboard  | `interrupting_ka`   | Interrupting rating (kA) |
| Switchboard  | `withstand_1s_ka`   | 1-second withstand (kA) |
| Panel        | `main_interrupting_ka` | Main device AIC (kA) |
| MCC          | `sccr_ka`           | Short-Circuit Current Rating (kA) |
| Cable seg.   | `size_awg_kcmil`    | Conductor size (e.g., `500 kcmil`, `#4 AWG`) |
| Cable seg.   | `material`          | `copper` or `aluminium` |
| Cable seg.   | `insulation_type`   | `xlpe`, `pvc`, or `epr` |

The older names `interruptRatingKA`, `withstandRatingKA`, `withstandCycles` and `sccrKA` still work.

A linked protective device (the TCC device chosen in the One-Line, or the older `device` property) adds its own ratings: its interrupting rating at the system voltage, and its short-time withstand. Where the entered and linked ratings differ, or the two breaker fields differ, the lowest is used and the note says so. A blank or zero rating counts as not entered.

## Exports

- **CSV:** One row per check per device; click **Export CSV** on the page.
- **Design Coach:** Failing equipment items are surfaced as Compliance recommendations in the Design Coach.
- **Dashboard:** The Project Dashboard shows an **Equipment Failures** KPI tile.

## Calculation Basis

| Check | Standard |
|-------|----------|
| AIC | NEC 110.9 — Equipment Interrupting Rating |
| Fuses above 1 kV | S&C 242-31 (symmetrical ratings at X/R 15) |
| Peak | IEEE C37.04-2018 5.6.2.3 — Closing and latching |
| Withstand | ANSI C37.13, IEC 62271-100 — Short-time withstand |
| Cable I²t | NEC 110.10, ICEA P-32-382 |
| SCCR | NEC 409.22, UL 508A |

## Limitations

- The interrupting check allows for asymmetry through the X/R factor above, always with the three-phase X/R. Reclosers are compared with the symmetrical current. A switchboard's peak withstand and a switch's peak are checked only where that rating is entered.
- Clearing times come from the Arc Flash study; if no arc flash data and no entered clearing time are available, withstand and cable thermal checks are marked Incomplete.
- Cable schedule entries (`getCables()`) need their From equipment on the one-line. A board with no feeder breaker drawn gives the time of the device upstream of the board, which also clears a fault on the cable.
