# Harmonic Network Analysis

The Harmonics page preserves the existing per-source screening results and adds a radial network view with results at every modeled bus, every feeder branch, and the selected point of common coupling (PCC).

## Result levels

- **Source results** report each source's fundamental current, injected spectrum, RMS harmonic current, and current THD.
- **Bus results** report voltage THD, the voltage-distortion screening limit, downstream harmonic current, that current in percent of the harmonic loads, the dominant order, local sources, and an expandable per-order voltage/current spectrum.
- **Branch results** report RMS and per-order harmonic current on the feeder into each downstream bus.
- **PCC results** vectorially combine the source-current phasors and report PCC voltage THD, the harmonic current in percent of the harmonic loads, and current TDD when maximum demand load current is provided. Loads without a spectrum are not in that percent, so the current THD measured at the PCC is lower.

The bus table is sorted by voltage THD. It initially renders at most 100 rows to bound DOM work; searching by bus ID or label exposes any bus in a large project without discarding its calculated result.

## Inputs

Harmonic sources use `harmonics` as `order:percent` pairs or an equivalent object, for example `5:20 7:14 11:9 13:7`. Imported or API-authored project data may provide optional `harmonicAngles` values as `order:degrees`. Missing angles default to zero degrees, so same-order currents add coherently.

The automatically selected slack/utility bus is the PCC. It requires either positive-sequence source impedance (`z1`) or short-circuit MVA plus X/R ratio in the project data. Where the PCC has neither, the page takes the fault level of a saved Short Circuit study that still counts, and else the one typed at the utility source on the One-Line, if that source feeds the bus with no cable or transformer between them. The answer names the one it used. Maximum demand current is required only for current TDD and can be entered directly on the Harmonics page before recalculating the network.

## Screening model

The current network solver applies to connected balanced radial systems with one common voltage base and branches without transformer taps. It starts at the first drawn bus after the source, and a harmonic source behind a cable injects at the cable's end, listed as "(tag) terminals". For each harmonic order it:

1. converts each source spectrum into a current phasor;
2. sums downstream phasors in a backward tree pass;
3. calculates PCC harmonic voltage from the source Thevenin impedance;
4. propagates voltage distortion through branch impedance in a forward tree pass; and
5. calculates bus THD, branch RMS current, PCC harmonic current, and optional PCC TDD.

Capacitor banks on the drawing are part of the network. Each one is an admittance at its bus: `h B` for a plain bank and a series reactor and capacitor for a detuned one (quality factor 30), with all its steps on. With fewer steps on, the resonance is at a higher order, which this page doesn't check. A bank rated above the voltage of its bus counts with rated kvar × (V / V_rated)². A bank that is switched off, or that stands behind an open switch, is left out. When a bank has no rated kvar, a rated voltage that can't fit its bus, or a reactor without a percent or tuning frequency, the network is not judged and the page says why.

The model has no damping but the resistance of the source and the branches, so close to a resonance the distortion comes out too high. For a 600 A drive on 1500 kVA with 500 kvar ([Electrotek case](https://powerquality.blog/2023/02/14/industrial-harmonic-filter-design/)) the page finds the 7th amplified and the limit broken, as published. Its total, 49 to 84% for X/R from 5 up, is far above the 11.5% that the published simulation gives. The page of that case doesn't state its damping. About 540 kW of other load on the bus would bring this calculation to 11.5%.

A source whose spectrum is blank or can't be read is named, and the result then reads Partly checked.

Branch resistance is held constant and reactance scales with harmonic order. The result is explicitly `network-screening`, not final IEEE 519 compliance. Meshed networks, multiple voltage bases, transformer ratios, frequency-dependent conductor resistance, and validated equipment phase-angle data require a detailed frequency-domain harmonic model and field verification.

## Large-project contract

`tests/harmonicNetwork.test.mjs` requires one utility, 1,000 downstream buses, and 2,000 attached devices to complete in less than 1,000 ms while returning all 1,001 bus results in a serialized result smaller than 2 MiB. The August 4, 2026 reference run completed in 19 ms.
