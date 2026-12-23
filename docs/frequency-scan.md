# Frequency Scan — Inputs, Equations, and Limits

**Page:** `frequencyscan.html`  
**Module:** `src/pages/frequencyscan.js` → `analysis/frequencyScan.mjs`

This guide documents the engineering basis used by the Frequency Scan study.

Use **Import Project Source and Banks** to seed bus voltage from the One-Line, source strength and X/R from the saved Short Circuit result, and capacitor/filter data from One-Line components. Missing source strength blocks the import; missing banks are reported as a warning rather than silently filled with demonstration values.

No cable is imported. The fault level is the one at the scanned bus, so it already holds every cable ahead of it, and the cables after the bus feed loads. Type a cable under **Series Cables** only when the short-circuit strength you entered is the one at the far, source end of that cable.

A bank rated above the voltage of its bus gives less than its rated kvar: kvar = rated kvar × (V / V_rated)². 250 kvar rated 600 V counts as 160 kvar on 480 V ([EC&M](https://www.ecmweb.com/archive/power-factor-correction-and-harmonic-resonance-volatile-mix)). A rated voltage that can't fit the bus (the bus below half of it, or above 110% of it) is reported, and the rated kvar is kept. A reactor given only as a tuning frequency is turned into a percent with the system frequency, 100 × (f / f_tune)².

A bank that is switched off is left out. A bank on another voltage than the scanned bus is imported and named, because it doesn't act at that bus directly. Remove it, or scan its own bus.

Project-derived saved scans are marked stale after a source-data change.

## Purpose

A frequency scan sweeps the Thevenin driving-point impedance Z(h) from the 1st to the 50th harmonic order. Peaks in the impedance magnitude indicate **parallel resonance** (voltage amplification risk); troughs indicate **series resonance** (current amplification risk).

Results are used to:
- Verify that capacitor bank resonance does not coincide with dominant harmonic orders (5th, 7th, 11th, 13th)
- Select detuned reactor percentage to shift resonance safely below the 5th harmonic
- Provide input impedance data for harmonic current injection and THD calculations

## Inputs

| Input | Symbol | Units | Notes |
|-------|--------|-------|-------|
| Base frequency | f₀ | Hz | 50 or 60 Hz |
| System voltage | V_sys | kV L-L | Nominal voltage at the scanned bus |
| Short-circuit MVA | S_sc | MVA | Thevenin SC capacity looking back from the bus |
| Source X/R ratio | XR | — | Fundamental source reactance-to-resistance ratio |
| Damping load | P_damp | kW | Optional resistive load in parallel at the bus (R = V²/P) |
| Capacitor bank size | Q_cap | kVAR | Shunt capacitor(s) at the bus |
| Filter reactor | % | % | Detuned reactor as % of capacitor reactance |
| Filter kVAR | Q_filt | kVAR | Filter capacitor bank rating |
| Cable R | R | Ω/kft | Series cable resistance |
| Cable X | X | Ω/kft | Series cable reactance at fundamental |
| Cable length | l | kft | Circuit length |
| Harmonic range | h_min, h_max | — | Integer bounds (default 1–50) |

## Network Model

Single-bus Thevenin model:

```
Z_dp(h) = Z_source(h) ‖ ΣZ_cap_i(h) ‖ ΣZ_filter_j(h)
```

Where `Z_source` includes all series cable impedances:

```
Z_source_eff(h) = Z_source(h) + ΣZ_cable_k(h)
```

## Equations

### 1) Source base impedance

```
Z_base = V_sys² / S_sc     [ohms]
R_s    = Z_base / √(1 + XR²)
X_s1   = XR × R_s           [fundamental reactance]
```

At harmonic h:
```
Z_source(h) = R_s + j × h × X_s1
```

### 2) Capacitor bank impedance

```
X_c1 = V_sys² × 1000 / Q_cap_kVAR   [ohms at fundamental]
Z_cap(h) = −j × X_c1 / h
```

### 3) Detuned filter impedance (series L-C)

```
X_C  = V_sys² × 1000 / Q_filt_kVAR
X_L1 = (reactorPct / 100) × X_C        [reactor at fundamental]
h_tune = √(100 / reactorPct)           [series resonance order]

Z_filter(h) = j × (h × X_L1 − X_C / h)
```

Z_filter is capacitive below h_tune and inductive above h_tune. The series resonance at h_tune is a trough (low impedance path for that harmonic current).

### 4) Cable impedance

```
Z_cable(h) = R_cable + j × h × X_cable1
```

R is assumed frequency-independent at power-frequency harmonics.

### 5) Driving-point impedance (parallel combination)

Admittances are summed and inverted:

```
Y_total = 1/Z_source_eff + Σ(1/Z_cap_i) + Σ(1/Z_filter_j) + P_damp/V²
Z_dp = 1 / Y_total
```

### 6) Simplified parallel resonance formula (single cap bank)

For a single cap bank and no cables, the parallel resonance order is approximately:

```
h_r ≈ √(S_sc_kVA / Q_cap_kVAR)
```

This is the formula used in `analysis/capacitorBank.mjs` `resonanceOrder()`. The frequency scan computes this rigorously across all harmonic orders.

## Resonance Risk Classification

| Risk | Criterion |
|------|-----------|
| **DANGER** | Parallel resonance within ±0.5 of a dominant harmonic order |
| **CAUTION** | Within ±1.0 of a dominant harmonic order |
| **LOW** | More than 1.0 harmonic orders from any dominant harmonic |

**Dominant harmonics:** 5, 7, 11, 13, 17, 19, 23, 25 (IEEE 519-2022, characteristic harmonics of 6-pulse and 12-pulse non-linear loads).

## Typical Detuning Reactor Percentages

| Reactor % | h_tune | Protects against |
|-----------|--------|-----------------|
| 5.67% | ≈ 4.20 | 5th harmonic |
| 7% | ≈ 3.78 | 5th harmonic (wider margin) |
| 14% | ≈ 2.68 | 3rd harmonic |

## Assumptions and Limits

- Single-bus model. Multi-bus systems with distributed harmonic sources require a full Y-bus frequency sweep.
- Resistance is treated as frequency-independent. Skin effect increases conductor resistance at higher harmonics; this is conserved for preliminary screening.
- Loads are treated as open circuits unless a damping load (kW) is entered. Actual load admittance damps resonance peaks; with no damping load the model overstates peak impedance.
- The table and the curve have a point every 0.5 harmonic orders. Resonances are searched every 0.01 order, and closer still around the tuning of each filter, because a small filter has its parallel resonance just below its own tuning: h = 1 / √(p + Q_filter / S_sc).
- Transformer magnetizing branch is not modelled.
- Intended for screening-level filter design and resonance identification, not detailed harmonic power flow.

## Standards References

- **IEEE 519-2022** — Harmonic Control in Electric Power Systems
- **IEEE 18-2012** — IEEE Standard for Shunt Power Capacitors
- **IEC 61000-3-6** — Assessment of emission limits for distorting loads in MV and HV power systems
