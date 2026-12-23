# DER Interconnection

**Module:** `analysis/derInterconnect.mjs`  
**UI page:** `derinterconnect.html`  
**Tests:** `tests/derInterconnect.test.mjs`

---

## Overview

This tool evaluates the six mandatory screening criteria defined by **IEEE 1547-2018** (Standard for Interconnection and Interoperability of Distributed Energy Resources with Associated Electric Power Systems Interfaces, as amended by **IEEE 1547a-2020**) for US utility distribution interconnection of distributed energy resources (DER) including solar PV, battery energy storage systems (BESS), and wind turbines.

US utilities require all six criteria to be satisfied before issuing an interconnection agreement. The study integrates with the Inverter-Based Resources (PV / BESS) page — inverter ratings can be imported directly.

---

## Standards References

| Standard | Scope |
|----------|-------|
| **IEEE 1547-2018** | Interconnection requirements for DER ≤ 10 MVA at distribution voltage levels |
| **IEEE 1547a-2020** | Amendment: updates to ride-through categories and anti-islanding |
| **ANSI C84.1-2020** | Service voltage range requirements (Range A/B) |
| **IEEE 2800-2022** | Transmission-connected IBR (used for fault current limits) |

---

## Screening Criteria

### 1. Steady-State PCC Voltage Impact (ANSI C84.1)

DER active and reactive power injection causes a voltage rise at the point of common coupling (PCC). The rise must keep the bus voltage within ANSI C84.1 limits.

**Formula (linearized Thevenin approximation):**
```
ΔV ≈ (P·R + Q·X) / V₀²   [per-unit]
```
where R + jX is the Thevenin source impedance (pu on 1 MVA base), P and Q are the DER output in pu on the same base, and V₀ is the pre-DER voltage.

**Limits:**
- Range A (normal sustained): 0.95–1.05 pu
- Range B (infrequent/short-duration): 0.917–1.058 pu

**Pass criterion:** `V_with_DER` within Range A.

---

### 2. Fault Current Contribution (IEEE 1547-2018 §6.4)

Inverter-based resources contribute a limited fault current — unlike synchronous machines. The total fault current at the PCC (grid + IBR) must not exceed the protective device's interrupting rating.

**Formula:**
```
I_rated = S_rated / (√3 × V_LL)
I_IBR_fault = k_limit × I_rated        (k_limit = 1.05–1.2, default 1.1)
I_total = I_existing + I_IBR_fault
```

**Pass criterion:** `I_total ≤ device interrupting rating`.

---

### 3. Anti-Islanding (IEEE 1547-2018 §8.1)

DER must detect unintentional islanding (the DER continuing to energize a portion of the grid after utility disconnection) and cease energizing the area EPS within the time limits.

**Limit:** 2 s for every unit, to detect the island, stop energizing it and trip. The utility and the DER operator can agree on a longer time, up to 5 s. Enter it under **Clearing time limit** only if the interconnection agreement states it.

Categories A and B describe voltage regulation. They don't change this limit, and there is no Category C. Until December 2026 this page allowed 1 s for Category B and 0.16 s for a "Category C", so it rejected units that comply. Run those studies again.

**Monitoring methods:**
- **Active** — frequency shift, impedance measurement, slip-mode: eliminates the non-detection zone (NDZ)
- **Passive** — under/over voltage/frequency relay: acceptable but may have NDZ
- **None** — non-compliant per IEEE 1547-2018 §8.1

**Pass criterion:** `trip_time ≤ limit` AND monitoring method is not "none".

---

### 4. Voltage / Frequency Ride-Through (IEEE 1547-2018 Tables 14 to 16 and 19)

DER must stay connected during voltage and frequency disturbances within the window below. Enter the widest voltage and frequency the DER is set to stay on through, not its slow trip settings. That window must be at least as wide as the IEEE 1547 requirements for the declared category.

**Voltage ride-through (Tables 14 to 16):**
| Category | Min V (pu) | Max V (pu) |
|----------|-----------|-----------|
| I | 0.70 | 1.10 |
| II | 0.65 | 1.10 |
| III | 0.50 | 1.20 |

**Frequency ride-through (Table 19, 60 Hz system):** 57.0 to 61.8 Hz for all three categories. Operation is continuous from 58.8 to 61.2 Hz and must last at least 299 s outside it. This page checks the window, not the time.

Until December 2026 the page asked for 58.5 to 61.5 Hz in Category I, 57.0 to 62.0 Hz in II and 56.5 to 63.0 Hz in III. Category I could pass with a window that is too narrow, and Categories II and III could fail with one that complies.

For 50 Hz systems, limits are scaled proportionally.

**Pass criterion:** The configured window reaches at least as low and as high as the required one.

---

### 5. Harmonic Current Compliance (IEEE 1547-2018 §7.3)

DER harmonic current injection at the PCC must not exceed the limits in IEEE 1547-2018 Tables 26 and 27, expressed as a percentage of the DER rated fundamental current.

**Limits (% of rated current capability):**
| Harmonic order h | Limit |
|---|---|
| h < 11 (3rd, 5th, 7th, 8th, 9th, 10th) | 4.0% |
| 11 ≤ h < 17 | 2.0% |
| 17 ≤ h < 23 | 1.5% |
| 23 ≤ h < 35 | 0.6% |
| 35 ≤ h ≤ 50 | 0.3% |
| 2nd, 4th, 6th | 1.0%, 2.0%, 3.0% |
| Even harmonics from the 8th | The limit of their band |
| **THD (TDD)** | **5.0%** |

**Pass criterion:** THD ≤ 5% AND all individual harmonics within limits. A harmonic left blank is not checked, and the answer then reads "Partly checked".

---

## Module API

```js
import {
  checkPCCVoltage,
  checkFaultImpact,
  checkAntiIslanding,
  checkRideThrough,
  checkHarmonicsCompliance,
  runDERInterconnectStudy,
} from './analysis/derInterconnect.mjs';
```

### `checkPCCVoltage(params)`

| Parameter | Type | Description |
|-----------|------|-------------|
| `v_pcc_pu` | number | Pre-DER PCC voltage (pu), default 1.0 |
| `der_rated_kW` | number | DER rated active power (kW, > 0) |
| `der_rated_kVAR` | number | DER rated reactive power injection (kVAR) |
| `sc_MVA` | number | Short-circuit MVA at PCC (> 0) |
| `r_pu` | number | Thevenin R in pu on 1 MVA base |
| `x_pu` | number | Thevenin X in pu on 1 MVA base |
| `source_agrees` (result) | true/false/null | Whether R and X stand for the same fault level as `sc_MVA`, within 10%. The page works R and X out from the MVA and an X/R value unless you enter them. |

Returns: `{ v_nominal_pu, v_with_der_pu, delta_v_pct, rangeA_pass, rangeB_pass, pass }`

### `checkFaultImpact(params)`

| Parameter | Type | Description |
|-----------|------|-------------|
| `der_rated_kVA` | number | Inverter apparent power (kVA, > 0) |
| `v_ll_kV` | number | Bus line-to-line voltage (kV, > 0) |
| `existing_fault_kA` | number | Pre-DER fault current at PCC (kA) |
| `device_interrupting_kA` | number | Device interrupting rating (kA) |
| `k_limit` | number | IBR current limit factor (pu), default 1.1 |

Returns: `{ ibr_rated_A, ibr_fault_A, total_fault_kA, interrupting_margin_pct, pass }`

### `checkAntiIslanding(params)`

| Parameter | Type | Description |
|-----------|------|-------------|
| `trip_time_s` | number | Configured island clearing time (s) |
| `agreed_limit_s` | number | Limit agreed with the utility (s), 2 to 5, default 2 |
| `monitoring_type` | string | `'active'`, `'passive'`, or `'none'` |

Returns: `{ limit_s, extended, trip_time_s, trip_time_compliant, monitoring_method_valid, pass }`

### `checkRideThrough(params)`

| Parameter | Type | Description |
|-----------|------|-------------|
| `category` | string | `'I'`, `'II'`, or `'III'` |
| `v_rt_lo_pu` | number | Configured low-voltage ride-through limit (pu) |
| `v_rt_hi_pu` | number | Configured high-voltage ride-through limit (pu) |
| `f_rt_lo_hz` | number | Configured low-frequency ride-through limit (Hz) |
| `f_rt_hi_hz` | number | Configured high-frequency ride-through limit (Hz) |
| `frequency_hz` | number | Nominal system frequency (Hz), default 60 |

Returns: `{ category, voltage_rt_pass, freq_rt_pass, v_requirement, f_requirement, pass }`

### `checkHarmonicsCompliance(params)`

| Parameter | Type | Description |
|-----------|------|-------------|
| `thd_pct` | number | Total Harmonic Distortion (% of fundamental) |
| `individual_harmonics` | `{order, pct}[]` | Individual harmonic components |

Returns: `{ thd_pct, thd_limit_pct, thd_pass, individual_pass, violations, pass }`

### `runDERInterconnectStudy(params)`

Unified entry point. Accepts an object with five sub-parameter objects: `{ pcc_voltage, fault_impact, anti_islanding, ride_through, harmonics }`.

Returns: `{ pcc_voltage, fault_impact, anti_islanding, ride_through, harmonics, overall_pass, summary_flags }`

---

## Integration with Inverter-Based Resources

The **Import from IBR Study** button on `derinterconnect.html` reads the saved IBR study (`studies.ibr`) and pre-populates:
- Inverter apparent power rating (from fault contribution inputs)
- PCC voltage level
- Current limit factor k_limit

See [Inverter-Based Resources guide](ibr-modeling.md) for the IBR study workflow.

---

## Input Assumptions

- DER output is modeled at rated conditions (nameplate power).
- PCC voltage rise uses the linearized Thevenin approximation — accurate for X/R ≥ 3 and DER penetration ≤ 20% of SC MVA.
- Fault current contribution uses the IEEE 1547-2018 §6.4 single-multiplier model; IEEE 2800-2022 grid-forming inverter models (up to 1.5×) are not included.
- Ride-through compliance checks the outer window only. The minimum time in each step, momentary cessation, rate of change of frequency and must-trip zones are not checked.
- Harmonic limits apply at rated output; de-rated conditions may have different harmonic profiles.

---

## Typical Values

| Parameter | Typical Range |
|-----------|---------------|
| SC MVA (distribution) | 50–500 MVA |
| k_limit (distribution IBR) | 1.05–1.2 |
| PCC voltage range | 0.97–1.03 pu |
| THD (modern grid-tied inverter) | 1–4% |
| Island clearing time | up to 2 s |

---

## Published sources

The limits were read in summaries of the standard, not in the paid standard itself.

| Value | Source |
|-------|--------|
| Islanding, 2 s and the extension to 5 s | [NREL](https://www.nrel.gov/docs/fy20osti/75184.pdf), [NRECA guide](https://www.cooperative.com/programs-services/bts/Documents/Reports/NRECA-Guide-to-IEEE-1547-2018-March-2019.pdf) (2 s), [IEEE Nashville section](https://ewh.ieee.org/r3/nashville/events/2022/IEEEChapter%20Presentation%20Tennessee%20Chapter%20100422%20Final%20Rev.pptx.pdf) |
| Voltage windows by category | [EGSA](https://egsa.org/Portals/0/IEEE%20US%20Grid%20Code.pdf) |
| Frequency window, 57.0 to 61.8 Hz | [EGSA](https://egsa.org/Portals/0/IEEE%20US%20Grid%20Code.pdf), [PJM](https://ftp.pjm.com/-/media/planning/plan-standards/pjm-guideline-for-ride-through-performance.ashx), [NRECA guide](https://www.cooperative.com/programs-services/bts/Documents/Reports/NRECA-Guide-to-IEEE-1547-2018-March-2019.pdf) (the same for all categories) |
| Total harmonic limit, 5% | [NREL](https://www.nrel.gov/docs/fy22osti/78751.pdf) |
| Limits for single harmonics | Not confirmed in an open source |
