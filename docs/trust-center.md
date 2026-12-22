# Trust Center

Published benchmark depth and ordinary regression coverage are reported separately. See [Validation Evidence Coverage](validation-evidence-coverage.md) for the evidence taxonomy, generated coverage denominator, current baseline, and promotion requirements.

The Trust Center separates live executable known-answer checks from the broader catalog of published reference fixtures maintained by Validation & Standards.

## Purpose

Engineering software is trusted when its outputs can be independently verified. The Trust Center addresses Gap #78 in the competitor analysis by providing:

- **Benchmark library** — canonical known-answer problems (KAPs) with analytically-derived expected values
- **Benchmark runner** — executes each KAP against the live calculation engine in the browser
- **Pass/fail reporting** — side-by-side comparison of actual vs. expected with % deviation and tolerance
- **Standard references** — each benchmark cites the governing standard and formula

## Accessing the Trust Center

Navigate to **Support → Trust Center** in the top navigation, or search for "Trust Center" in the tool search (Ctrl+K).

## Running Benchmarks

Click **Run All Benchmarks**. Each benchmark is run synchronously in the browser against the production code — no server request is made and no project data is modified.

Results are shown in a table. Click any row or its **Details** button to expand the individual checks.

## Benchmark Coverage

The live suite currently contains 16 checks across 12 study families. The Published Reference Fixtures table remains the complete catalog of documented cases. Two of those fixtures now have explicitly linked live regressions (`IEC60909-001` and `IEC60287-001`); a fixture without a linked executable check remains evidence and a reproducible input set, not a passing live check.

| ID | Study Type | Governing Standard | What It Verifies |
|----|-----------|-------------------|-----------------|
| EMF-001 | Magnetic Field (EMF) Analysis | Biot-Savart law; IEC 62110:2009 | Magnetic flux density from a 100 A conductor at 1 m: B = µ₀I/(2πd) = 20.000 µT |
| EMF-002 | Magnetic Field (EMF) Analysis | ICNIRP 2010; IEC 62110:2009 | Compliance at 150 µT: below both GP (200 µT) and occupational (1000 µT) limits |
| EMF-003 | Magnetic Field (EMF) Analysis | ICNIRP 2010; IEC 62110:2009 | Compliance at 250 µT: GP limit exceeded, occupational limit not exceeded |
| BAT-001 | Battery / UPS Sizing | Arithmetic screening check (not an IEEE 485 cell-sizing test) | Duty-cycle energy: 10 kW×2 h + 5 kW×1 h = 25 kWh |
| BAT-002 | Battery / UPS Sizing | Application screening heuristic (not within IEEE 485 scope) | Li-ion preliminary energy capacity at 25 °C, 10 % margin: 15.44 kWh |
| VDROP-001 | Voltage Drop | NEC 2023 Art. 210.19(A)(1) Informational Note | #12 AWG Cu / 10 A / 30 ft -> below 3 % recommendation, status = pass |
| VDROP-002 | Voltage Drop | NEC 2023 Art. 210.19(A)(1) Informational Note | #14 AWG Cu / 20 A / 150 ft -> above 3 % recommendation, status = warn or fail |
| LFLOW-001 | Load Flow | IEEE 3002.2-2018 study practice; independently derived Newton-Raphson equations | Two-bus 13.8 kV radial case converges at the recorded receiving-bus voltage |
| ANSI-SC-001 | ANSI Short Circuit | IEEE 3002.3-2018 study practice; independently derived symmetrical-component arithmetic | Thevenin three-phase, line-to-ground, and empirical asymmetrical-peak screening results |
| REL-001 | Reliability | IEEE Std 493 availability arithmetic | Complete input coverage and radial breaker N-1 detection |
| MSTART-001 | Motor Starting | Thevenin equivalent screening model | 100 hp direct-on-line starting current and voltage sag |
| IEC60909-001 | IEC Short Circuit | IEC 60909-0:2016 | Version-pinned sequence-impedance current, voltage factor, peak factor, and peak current |
| IEC60287-001 | Cable Ampacity | IEC 60287-1-1:2023 | Direct-buried 95 mmÂ² Cu XLPE steady-state rating and conductor-temperature reverse check |
| FSCAN-001 | Frequency Scan | Parallel resonance screening equation | Source/capacitor resonance at h = √(Xc1/Xs1) = 9.15, peak ≈ 288 Ω |
| TRANSIENT-001 | Transient Stability | Swing equation / equal-area criterion | Analytical and numerical critical clearing time |
| OPF-001 | Optimal Power Flow | Equal-incremental-cost dispatch | Three-unit dispatch balance, lambda, and total production cost |

Benchmarks with a public standards catalog page expose an **Official source** link in the detail panel. `IEC60909-001` is deliberately labeled as a 2016-version regression because IEC now publishes a 2026 edition; the application does not claim that the 2016 implementation validates the newer edition.

## NFPA 70 (NEC) 2023 Scope Matrix

The Validation & Standards page includes a module-by-module NFPA 70 (NEC) 2023 scope matrix. The matrix distinguishes selected NEC-informed checks from full code compliance:

- **Scope Defined** means the page documents the support boundary and review expectations.
- **Partial** means selected NEC references are implemented, but complete article coverage, local amendments, listings, or AHJ review remain outside the automated scope.
- **Screening** means the tool provides a design-quality warning or recommendation check, not an enforceable code pass/fail result by itself.

Voltage drop is intentionally listed as recommendation screening because NEC 210.19 and 215.2 voltage-drop text is informational-note guidance. Auto-Size is listed as partial because it now applies selected NEC 110.14(C) terminal-temperature caps, but equipment listings, special conditions, and complete Article 240/430/450 decision trees still require engineering review. Demand Schedule now uses explicit demand profiles so unsupported dwelling, healthcare, marina/shore-power, industrial, and special-occupancy reductions stay conservative unless a project-specific Article 220 basis is documented. The Design Rule Checker now screens selected conductor/OCPD protection issues under NEC 240.4 and 240.6(A), selected copper EGC sizes from OCPD ratings under NEC 250.122, and selected conduit fill conditions using NEC Chapter 9 Table 1 limits where conduit type, trade size, and cable OD/area data are available. The checker also screens EGC growth with upsized phase conductors under 250.122(B). Copper-clad aluminum, EGCs run in parallel, next-size-rule conditions, special conduit-fill cases, and project-specific conditions still require engineering/AHJ review.

## Interpreting Results

- **✓ Pass** — the engine output matches the analytically-derived expected value within the stated tolerance.
- **✗ Fail** — the output deviates beyond tolerance. This indicates a potential regression in the calculation engine and should be investigated before relying on the affected study type for design decisions.

Tolerances account for IEEE 754 floating-point rounding. For example, EMF-001 allows ±0.01 µT on a 20 µT result (0.05 % relative error).

## Architecture

The Trust Center is implemented as three layers:

| File | Role |
|------|------|
| `analysis/benchmarkLibrary.mjs` | Benchmark definitions: inputs, expected outputs, tolerances, standard references, fixture links, and official source URLs |
| `analysis/benchmarkRunner.mjs` | Execution engine: calls `bm.run()`, evaluates checks, returns structured results |
| `src/pages/trustcenter.js` | UI layer: renders summary card, results table, expandable detail panels |

The library and runner have no DOM access and are fully testable in Node.js (see `tests/trustcenter.test.mjs`).

## Adding New Benchmarks

Add an entry to the `BENCHMARKS` array in `analysis/benchmarkLibrary.mjs`:

```js
{
  id: 'ARC-001',
  label: 'IEEE 1584 incident energy — 480 V switchgear',
  studyType: 'Arc Flash',
  standardRef: 'IEEE 1584-2018 Table B.2',
  description: '480 V, 32 kA bolted fault, 18-inch working distance. Expected: 8.5 cal/cm².',
  run() {
    // call the relevant analysis function with known inputs
    return { energy_cal_cm2: runArcFlash({ voltage: 480, ... }).incidentEnergy };
  },
  checks: [
    {
      key: 'energy_cal_cm2',
      description: 'Incident energy (cal/cm²)',
      expectedVal: 8.5,
      tolerance: 0.5,
    },
  ],
},
```

Add a corresponding test case in `tests/trustcenter.test.mjs` following the existing pattern.
