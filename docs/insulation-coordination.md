# Insulation Coordination

**Standard context:** IEC 60071-1 / IEC 60071-2:2023 / IEEE 1313.2

> **Screening limitation:** This reduced workflow does not implement the full
> IEC 60071-2:2023 application and detailed-simulation process. Final design
> requires project-specific representative overvoltages, selected equipment
> withstand ratings, and manufacturer arrester protective data.

**Module:** `analysis/insulationCoordination.mjs`  
**Study page:** `insulationcoordination.html`  
**Tests:** `tests/insulationCoordination.test.mjs`

---

## Purpose

Selects the lowest standard Basic Insulation Level (BIL) and Short-time withstand level (SIL) from
IEC 60071-1 Tables 2 and 3 that satisfies the required coordination withstand voltage at the
equipment terminals, accounting for altitude, safety factor, and surge arrester protective margins.

---

## Procedure (IEC 60071-2 §2)

### 1. Identify Um

The highest voltage for equipment (Um, kV rms) is the upper limit of the highest voltage in the
network for which the equipment is designed. Select from IEC 60071-1 Table 2 (Range I: Um ≤ 245 kV)
or Table 3 (Range II: Um > 245 kV).

### 2. Compute representative overvoltage

For lightning impulse, the representative overvoltage at the equipment is the surge arrester
lightning impulse residual voltage (protective level) at the maximum discharge current:

- Station class (IEC 60099-4): rated at 10 kA discharge current
- Intermediate class: rated at 5 kA
- Distribution class: rated at 1.5 kA

### 3. Atmospheric correction factor Ka (IEC 60071-2 §3.3)

```
Ka = e^(m × H / 8150)
```

| Insulation type | m |
|---|---|
| Lightning and switching impulse, air gaps and insulators | 1.0 |
| Power frequency, air gaps and clean insulators | 1.0 |

Internal insulation (windings, oil, solid or gas inside a tank) needs no altitude correction. The study applies it
all the same, which is on the safe side.

At sea level Ka = 1.0. At 1000 m Ka ≈ 1.13 (LI); at 2000 m Ka ≈ 1.28 (LI).

### 4. Coordination withstand voltage (IEC 60071-2 §3.22)

```
Ucw = Urp × Ks × Ka
```

| Kind of insulation | Safety factor Ks |
|---|---|
| Internal: windings, oil, solid or gas inside a tank | 1.15 |
| External: air gaps and the outside of bushings and insulators | 1.05 |

The factor follows the insulation, not the approach (IEC 60071-2, recommended safety factors; ABB Switchgear
Manual, chapter 4). The statistical approach adds the risk of a flashover and uses the same factor. A study
that doesn't name the kind counts as internal.

### 5. Standard BIL selection

Lowest standard LIWV from IEC 60071-1 Table 2 (Range I) or Table 3 (Range II) such that:

```
BIL ≥ Ucw_LI
PFWV ≥ Ucw_TOV / √2  (Range I only)
```

### 6. Surge arrester protective margin (IEEE 1313.2 §6)

```
Mp (%) = (selected BIL or SIL / Ures − 1) × 100
```

Required minimum margins:

| Stress class | Min Mp |
|---|---|
| Lightning impulse | 20% |
| Switching impulse | 15% |

### 7. Minimum MCOV (IEC 60099-5 §5.1)

| Earthing type | Minimum MCOV |
|---|---|
| Solidly / low-resistance earthed | Um / √3 |
| High-resistance earthed / isolated | Um |

---

## Overall result

- **PASS**: every check was made and met its limit.
- **Not fully checked**: the checks that were made met their limits, but at least one was not made. It was
  switched off, has a blank arrester MCOV, or has no standard level to compare with. IEC 60071-1 gives no
  standard switching levels up to Um = 245 kV, so a study at those voltages reads Not fully checked.
- **FAIL**: at least one check missed its limit.
- **INCOMPLETE**: a switched-on check has a blank field, no impulse check was made, or the switching
  check is off above Um = 245 kV, or the study does not hold the levels (Um = 1200 kV). The warnings list what is missing.

The page and the project report name the checks that were not made. A study saved earlier as PASS also reads
Not fully checked when one of its checks was not made.

---

## Statistical Risk of Failure (IEC 60071-2 Annex A)

A simplified Gaussian convolution approximates the risk of failure per overvoltage event:

```
R ≈ Φ((μs − U50) / √(σs² + σw²))
```

Where:
- μs = mean of overvoltage distribution (kV peak)
- σs = μs × CoV_stress
- U50 = 50% disruptive-discharge voltage ≈ BIL / (1 − 1.28 × CoV_withstand)
- σw = U50 × CoV_withstand
- Φ = standard normal CDF

Typical CoV values (IEC 60071-2 Annex A):
- Lightning, self-restoring: CoV_withstand ≈ 0.03
- Switching, self-restoring: CoV_withstand ≈ 0.06

**Acceptance target:** R ≤ 10⁻⁴ per event (transmission); R ≤ 10⁻³ (distribution)

---

## Temporary Overvoltage (TOV)

Voltage on the healthy phases during an earth fault, from the arrester guides of Hinrichsen (TU Darmstadt, 2024)
and Hitachi Energy. A neutral resistor limits the fault current but not this voltage rise.

| Earthing type | TOV factor | U_TOV rms |
|---|---|---|
| Solidly earthed | 1.4 × | 1.4 Um / √3 |
| Low-resistance, high-resistance / isolated | 1.73 × | Um (≈ phase-to-phase) |

---

## Standard Insulation Levels — IEC 60071-1 (Selected Range I values)

| Um (kV) | Standard BIL (kV peak) | PFWV (kV rms) |
|---|---|---|
| 12 | 60 / 75 / 95 | 28 |
| 24 | 95 / 125 / 145 | 50 |
| 36 | 145 / 170 | 70 |
| 72.5 | 325 | 140 |
| 123 | 450 / 550 | 230 |
| 145 | 550 / 650 | 275 |
| 245 | 850 / 950 / 1050 | 395 / 460 |

### Range II, top voltages

| Um (kV) | Standard BIL (kV peak) | Standard SIL (kV peak) |
|---|---|---|
| 550 | 1175 / 1300 / 1425 / 1550 | 950 / 1050 / 1175 |
| 800 | 1675 / 1800 / 1950 / 2100 | 1300 / 1425 / 1550 |
| 1200 | Not held here | Not held here |

The study does not hold the levels for Um = 1200 kV. It shows the withstand voltage that is needed, chooses
no level and reads Incomplete. Take the levels from IEC 60071-1 Table 3.

The BIL and the SIL are chosen one by one. IEC 60071-1 pairs each SIL with certain BIL values, so check that
the chosen pair is a standard one.

---

## API

```js
import {
  getStandardLevels,
  atmosphericCorrectionFactor,
  coordinationWithstandVoltage,
  protectiveMargin,
  surgeArresterMcov,
  statisticalRiskOfFailure,
  runInsulationCoordinationStudy,
} from './analysis/insulationCoordination.mjs';

const result = runInsulationCoordinationStudy({
  nominalVoltageKv: 138,
  umKv: 145,
  altitudeM: 0,
  groundingType: 'solidly_grounded',
  approach: 'deterministic',
  insulationType: 'internal',
  lightningImpulse: {
    representativeKvPeak: 416,  // arrester Ures at 10 kA
    arresterResidualKvPeak: 340,
  },
  surgeArresterMcovKv: 84,
});

// result.liResult.selectedBilKv   → 550 (kV)
// result.liResult.protectiveMargin.marginPct → ~40.7 %
// result.liResult.protectiveMargin.pass → true
// result.allPassed → true
```

---

## References

- IEC 60071-1:2006+AMD1:2010 — Insulation coordination — Part 1: Definitions, principles and rules
- IEC 60071-2:2023 — Insulation co-ordination — Part 2: Application guidelines
- IEEE 1313.2-1999 — Guide for the application of insulation coordination
- IEC 60099-4:2014 — Metal-oxide surge arresters without gaps for AC systems
- IEC 60099-5:2013 — Surge arresters — Part 5: Selection and application recommendations
