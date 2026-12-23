# DC Short-Circuit & Arc Flash Analysis

## Overview

Saved and imported result values are displayed as plain text. Labels and numeric-display fields containing markup cannot insert elements or execute scripts when the saved study is reopened.

The DC short-circuit and arc flash module (`analysis/dcShortCircuit.mjs`) calculates:

1. **Bolted DC fault current** (IEEE 946-2004 / IEC 61660-1) — the maximum prospective short-circuit current available at a fault point in a DC distribution system.
2. **DC arcing current and arc flash incident energy** (NFPA 70E-2024 Annex D.8.1, Ammerman method) — the energy a worker may be exposed to during a DC arc flash event.
3. **Protection device interrupt rating check** — verifies that fuses and breakers have adequate DC interrupt, voltage and time constant ratings for the available fault current.

Typical applications: battery rooms, UPS DC buses, PV string/combiner boxes, telecom power plants, DC switchgear (125 V / 250 V station batteries).

---

## Standards Referenced

| Standard | Scope |
|----------|-------|
| **IEEE 946-2004** | Recommended Practice for the Design of DC Auxiliary Power Systems for Generating Stations — fault current model |
| **IEC 61660-1:1997** | Short-circuit currents in DC auxiliary installations in power plants and substations |
| **NFPA 70E-2024 Annex D.8 / D.8.1** | DC arc flash hazard analysis |
| **IEEE P1458** | Recommended Practice for the Design, Operation, and Maintenance of DC Systems — arc flash reference |
| **Ammerman et al. (2010)** | "DC Arc Models and Incident Energy Calculations," *IEEE Trans. Ind. Appl.* 46(5) |
| **Stokes & Oppenlander (1991)** | "Electric Arcs in Open Air," *J. Phys. D: Appl. Phys.* 24, 26–35 |

---

## Calculation Method

### 1. DC Bolted Fault Current (IEEE 946)

The Thevenin equivalent circuit for a DC battery source delivers a bolted fault current:

```
I_bf = V_oc / R_total
```

where:
- `V_oc` = open-circuit (no-load) voltage of the DC source (V)
- `R_total = R_battery / N + 2R_cable(one-way) + R_bus` (Ω), where `N` is the number of identical parallel battery strings (default 1). The internal resistance entered is for one string.
- The resistance of the cable and of the bus has to be entered. Type 0 when there is none. A blank is asked for and not read as 0, because 0 gives the highest current.

**Battery voltage by chemistry:**

| Chemistry | V/cell | Cells for 48 V | Cells for 125 V |
|-----------|--------|----------------|-----------------|
| Lead-acid (flooded / AGM) | 2.0 V | 24 | 60 |
| Nickel-cadmium (NiCd) | 1.2 V | 40 | 104 |
| Lithium-ion | 3.6 V | 14 | 35 |
| LiFePO4 | 3.2 V | 15 | 39 |

### 2. L/R Time Constant

If the total loop inductance `L` (mH) is known:

```
τ (ms) = L (mH) / R_total (Ω)
```

In most low-voltage DC distribution systems, inductance is negligible (< 0.1 mH) and τ ≈ 0 ms.

### 3. DC Arcing Current (Stokes–Oppenlander / Ammerman Model)

The arc resistance for DC arcs in air (Stokes & Oppenlander 1991, as used by Ammerman et al. 2010 and NFPA 70E Annex D), with the gap G in mm:

```
R_arc = (20 + 0.534 × G) / I_arc^0.88
V_arc = I_arc × R_arc = (20 + 0.534 × G) × I_arc^0.12
```

Combined with the circuit equation:

```
V_oc = I_arc × R_total + V_arc(I_arc)
```

The right-hand side rises monotonically with I_arc, so there is one operating point in [0, I_bf]; it is found by bisection. The arc model applies above the transition current `I_t = 10 + 0.2 × G` (A). When the operating point is below it, no sustained arc is predicted: the result has `arcSustained: false`, arcing current, arc voltage and incident energy of 0, and a note.

Example: 600 V, R_total = 0.02 Ω, G = 25 mm gives V_arc = 33.35 × I_arc^0.12, I_arc ≈ 24,395 A and V_arc ≈ 112.1 V; at 100 ms and 455 mm open air that is 2.51 cal/cm².

### 4. Incident Energy (Ammerman/Wilkins Method)

Arc flash power:
```
P_arc = V_arc × I_arc   [W]
```

Arc energy:
```
E_arc = P_arc × t_arc   [J]
```

Open-air energy density at distance `d` in millimeters:
```
E_s = E_arc / (4π × d²)   [J/mm²]
```

For the published 508 mm low-voltage-switchgear enclosure:
```
E_1 = 0.312 × E_arc / (400² + d²)   [J/mm²]
```

Convert J/mm² to cal/cm² by multiplying by `100 / 4.184`. Other enclosure
geometries require a model appropriate to the actual equipment.

### 5. Arc Flash Boundary

The distance at which incident energy equals 1.2 cal/cm² (onset of second-degree burn):

The boundary is solved from the applicable energy-density equation using
`E_threshold = 1.2 × 4.184 / 100 J/mm²`.

### 6. PPE Selection

This calculation uses the incident-energy analysis method. It does not assign an
NFPA 70E PPE category because the incident-energy and PPE-category table methods
are separate selection methods. Above 1.2 cal/cm², select arc-rated PPE whose arc
rating meets or exceeds the calculated incident energy and apply the project risk
assessment and hierarchy of controls.

---

## Module API

### `calcDcFaultCurrent(params)`

```js
import { calcDcFaultCurrent } from './analysis/dcShortCircuit.mjs';

const { boltedFaultCurrentA, timeConstantMs, totalResistanceOhm } = calcDcFaultCurrent({
  batteryVoltageV: 125,           // DC bus voltage (V)
  batteryInternalResistanceOhm: 0.020,  // battery string resistance (Ω)
  cableResistanceOhm: 0.005,      // one-way cable resistance (Ω); calculation uses 2×
  busbarResistanceOhm: 0.001,     // bus/bar resistance (Ω)
  inductanceMH: 0,                // circuit inductance (mH), default 0
});
// boltedFaultCurrentA ≈ 4032 A
```

### `calcDcArcFlash(params)`

```js
import { calcDcArcFlash } from './analysis/dcShortCircuit.mjs';

const result = calcDcArcFlash({
  batteryVoltageV: 125,
  batteryInternalResistanceOhm: 0.020,
  cableResistanceOhm: 0.005,
  gapMm: 25,                   // electrode gap (mm)
  workingDistanceMm: 455,      // working distance (mm)
  arcDurationMs: 50,           // protection clearing time (ms)
  enclosureType: 'open_air',   // 'open_air' | 'enclosed_box'
});
// result.incidentEnergyCalCm2, result.minimumArcRatingCalCm2, result.arcFlashBoundaryMm
```

### `selectDcProtection(params)`

```js
import { selectDcProtection } from './analysis/dcShortCircuit.mjs';

const checks = selectDcProtection({
  availableFaultCurrentA: 4808,
  systemVoltageV: 125,
  circuitTimeConstantMs: 0,
  devices: [
    { tag: 'F1', type: 'fuse', ratedCurrentA: 100, interruptRatingA: 10000, voltageRatingV: 250, clearingTimeMs: 8 },
    { tag: 'CB1', type: 'breaker', ratedCurrentA: 100, interruptRatingA: 3000 },
    { tag: 'F2', type: 'fuse', ratedCurrentA: 100, interruptRatingA: 10000 },
  ],
});
// checks[0].pass === true (10 kA, 250 V DC fuse passes)
// checks[1].pass === false (3 kA breaker fails: insufficient for 4808 A fault)
// checks[2].pass === null (no DC voltage rating: the page shows Not checked)
```

Each check has three outcomes:

| Status | When |
|--------|------|
| Fail | The fault current is above the interrupt rating, or the DC voltage rating is below the system voltage. A known failure stays a failure whatever else is missing. |
| Not checked | The interrupt rating or DC voltage rating is missing. Or the circuit has an inductance and the device's rated L/R (`ratedTimeConstantMs`) is missing or lower than the circuit's. |
| Pass | Every rating that applies was entered and is high enough. |

A DC interrupt rating holds only up to a stated voltage and time constant, and an AC-rated fuse may be used on
DC only where its maker publishes the DC capability
([Mersen, Fuse operation under DC conditions](https://www.mersen.com/sites/default/files/files_imported_ep/TT-CPN1-Fuse-Operation-Under-DC-Conditions-EN.pdf)).
If no inductance is entered, a pass carries a note that the time constant was not compared.

A disconnect does not clear a fault. With no interrupt rating it reads Not checked, and the note asks for its
withstand rating to be checked instead. Studies saved before these rules keep their saved result, and a device
with no DC voltage rating reads Not checked when the study is opened.

### `runDcShortCircuitStudy(inputs)`

Orchestrates all three calculations in one call:

```js
import { runDcShortCircuitStudy } from './analysis/dcShortCircuit.mjs';

const result = runDcShortCircuitStudy({
  batteryVoltageV: 125,
  batteryInternalResistanceOhm: 0.020,
  cableResistanceOhm: 0.005,
  runArcFlash: true,
  arcDurationMs: 50,
  gapMm: 25,
  workingDistanceMm: 455,
  enclosureType: 'open_air',
  devices: [{ tag: 'F1', type: 'fuse', ratedCurrentA: 100, interruptRatingA: 10000, voltageRatingV: 250 }],
  studyLabel: '125 V Station Battery — Room 101',
});
```

---

## Important Notes

### DC vs. AC Interrupt Ratings

Fuses and circuit breakers have **separate** AC and DC interrupt ratings. The DC interrupt rating is typically lower than the AC rating because a DC arc does not self-extinguish at a current zero. Always verify:
- The device is rated for the DC system voltage
- The DC interrupt rating ≥ available DC fault current
- The rating's L/R ≥ the circuit's time constant

### Arc Flash Mitigation for DC Systems

High-energy DC arc flash scenarios (> 8 cal/cm²) should be mitigated by:
- Using current-limiting fuses (clear in < 8 ms)
- Reducing battery string voltage where possible
- Increasing the working distance
- Adding current-limiting reactors (large battery plants)

### PV Systems

For PV combiner boxes, the available fault current is the short-circuit current of all parallel strings. The DC bus voltage is the maximum power point or open-circuit voltage of the PV array. Use `calcDcFaultCurrent` with `batteryVoltageV` set to the PV open-circuit voltage and `batteryInternalResistanceOhm` set to the equivalent source impedance.

---

## See Also

- [`battery.html`](../battery.html) — Battery / UPS Sizing (IEEE 485)
- [`shortCircuit.html`](../shortCircuit.html) — AC Short-Circuit Analysis (ANSI/IEC)
- [`arcFlash.html`](../arcFlash.html) — AC Arc Flash Analysis (IEEE 1584-2018)
- [`tcc.html`](../tcc.html) — Time-Current Coordination
