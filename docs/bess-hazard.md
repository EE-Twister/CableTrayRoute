# BESS Hazard / Thermal Runaway

CableTrayRoute provides preliminary engineering screening for battery energy
storage system layouts, generic thermal-runaway sensitivity, and
deflagration-vent inputs. It does **not** determine NFPA 855 or NFPA 68
compliance, complete or approve a Hazard Mitigation Analysis (HMA), or replace
UL 9540A and project-specific gas test data.

## References and limits

| Reference | How it applies |
|---|---|
| NFPA 855 | Defines installation requirements and the project-specific HMA process. Required provisions depend on the adopted edition and installation. |
| NFPA 68 | Governs final deflagration-vent design, including applicability, geometry, pressure, vent construction, and discharge. |
| UL 9540A | Test method used to obtain system-specific fire-propagation and gas-release data. The app does not reproduce this test. |
| Adopted fire/building/electrical codes | Must be identified for the project and coordinated with the Authority Having Jurisdiction (AHJ). |

## What the page shows

The answer comes first: each alert in words, then the closest thing against its review distance, the fitted vent area
against the area needed, and the time a whole rack takes to burn against 30 minutes. It says which checks were left out
and why. It never reads "Passes". The drawing beside the list shows each thing at its distance with the review distance
shaded. The page doesn't know directions, so each thing has a row of its own.

With Battery Sizing in the project, the capacity is that of the racks drawn there. When the project says only
"lithium-ion", the chemistry stays blank until you choose the type. The page follows Settings > Units. Saved values and
the CSV file stay in the units below.

## Study inputs

| Input | Unit | Notes |
|---|---|---|
| Total rated capacity | kWh | Used only to select a built-in advisory distance reference |
| Battery chemistry | — | Selects generic propagation assumptions for LFP, NMC, NCA, lead-acid, or NiCd |
| Cells per module | — | Used by the generic propagation sensitivity model |
| Modules per rack | — | Used by the generic propagation sensitivity model |
| Ambient temperature | °C | Applies a simple temperature sensitivity factor |
| Room volume | m³ | Input to the preliminary vent equation |
| Vent opening pressure, P_stat | kPa | Assumed vent activation pressure |
| Reduced pressure, P_red | kPa | Highest pressure the room may see while venting, set by its strength. Optional; without it no vent area is calculated |
| Deflagration index, K_G | bar·m/s | From the project gas test. Optional; without it no vent area is calculated |
| Installed vent area | m² | Used for a diagnostic comparison only |
| What stands nearby | m | Property line, occupied building, or ignition-source distances. The list starts empty. A blank distance is not checked |

## Screening calculations

### 1. Advisory separation references

The application retains the following generic values to flag layouts for
review. They are not labeled as NFPA 855 minimum distances:

| Exposure type | ≤ 50 kWh | > 50 kWh |
|---|---|---|
| Property line | 0.9 m (3 ft) | 1.5 m (5 ft) |
| Occupied building | 1.5 m (5 ft) | 3.0 m (10 ft) |
| Ignition / electrical source | 0.9 m (3 ft) | 0.9 m (3 ft) |

An entered distance below its reference receives a **screening alert**. A
distance at or above the reference still receives **engineering review**, not a
compliance pass. Final separation must be established from the listed system,
UL 9540A report, adopted code edition, fire-protection features, permitted
alternatives, and AHJ decisions.

### 2. Generic thermal-runaway sensitivity

The model applies a chemistry-wide base time and an ambient-temperature factor,
then scales by the entered cell and module counts:

```text
temperature factor = 2^(-(ambient °C - 25) / 10)
cell-to-cell time = chemistry base time × temperature factor
cell-to-module time = cell-to-cell time × cells per module × 0.7
module-to-rack time = cell-to-module time × modules per rack × 0.5
```

The 0.7 and 0.5 factors are generic assumptions, not validated thermal-barrier
properties. The result is not a UL 9540A result and must not be used to claim
propagation resistance, suppression effectiveness, or installation approval.

### 3. Preliminary deflagration-vent equation

When P_red and K_G are entered, the application evaluates the Bartknecht K_G
correlation, used by EN 14994 and by earlier editions of NFPA 68:

```text
A_v = [(0.1265 × log10(K_G) − 0.0567) × P_red^(-0.5817)
       + 0.1754 × P_red^(-0.5722) × (P_stat − 0.1)] × V^(2/3)
```

Pressures are in bar, `K_G` in bar·m/s, `V` in m³ and `A_v` in m². Limits: length no
more than twice the diameter, `V` ≤ 1000 m³, `K_G` 50 to 550, `P_stat` ≤ 0.5 bar,
`P_red` ≤ 2 bar and at least 0.05 bar above `P_stat`. Vents that open below 0.1 bar
are sized as if `P_stat` were 0.1 bar.

There are no built-in `K_G` or `P_red` values, because both change the answer by
several times. If either is blank, or an input is outside the limits, no area is shown,
the installed vents are not compared, and the page lists what a qualified NFPA 68
calculation needs. NFPA 68 (2013 edition) sizes gas vents from burning velocity, so this
result never replaces that design.

Studies saved before these inputs existed show the vent area as not calculated until
the two values are entered.

### 4. Review summary

The overall status is always **engineering review required**. Diagnostic fields
record whether the inputs meet the built-in separation, 30-minute propagation,
and vent-area screening references. These flags prioritize investigation; they
are not pass/fail code determinations.

## Implementation

| File | Purpose |
|---|---|
| `analysis/bessHazard.mjs` | Pure screening calculations and review flags |
| `bessHazard.html` | Study page and limitations |
| `src/pages/bessHazard.js` | Page rendering and CSV export |
| `src/bessHazard.js` | Rollup bundle entry |
| `tests/bessHazard.test.mjs` | Unit tests, including the no-compliance-pass invariant |

## Required project review

Before design or permitting decisions, obtain the exact product listing and
manufacturer documentation, applicable UL 9540A reports, project gas data,
adopted code editions and amendments, fire-protection design, and AHJ criteria.
A qualified engineer must evaluate those materials and complete the required
HMA and deflagration analysis.
