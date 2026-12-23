# Conductor Sag-Tension

The Sag-Tension study computes the sag and tension of an overhead conductor across a line section using the ruling-span method, NESC ice/wind loading districts, and the elastic/thermal change-of-state equation. It also gives the sag and tension of the bare conductor over a temperature range, **after it has carried the design load**.

> **Don't string new conductor to these sags.** They are final sags. New conductor is strung to **initial** sag, which is smaller, because it has not stretched yet. Take the stringing sags from the maker's table or a SAG10 run for your conductor, ruling span and design tension.

## When to Use

- Sag, clearance and pull of **substation yard** bus and shield wires.
- **Overhead distribution getaways** and yard lighting tie-ins.
- **Ground-clearance checks** under maximum-sag (hot or iced) conditions.

## Quick Start

1. Navigate to **Studies → Structural → Conductor Sag-Tension**.
2. Select a conductor from the library.
3. Enter the **span lengths** in the section (the ruling span is computed automatically).
4. Choose the **NESC loading district** and the **design tension** (maximum tension at the support, as % of rated strength; default 50%, NESC limit 60%). The horizontal tension used for sag is solved from H + w·D = design tension, so the percentage limits the tension the structure actually sees.
5. Set the **temperature range of the table**, and the highest temperature the conductor reaches in service if it gets hotter than that range.
6. To check the clearance to ground, enter the **height of the attachments** and the **clearance needed**. Both can stay empty. Take the clearance from the NESC table for your voltage and crossing.
7. Click **Run Sag-Tension**. The answer comes first, then the sag chart, the loading cases and the bare conductor after the design load. **Export Results (CSV)** saves them.

The drawing beside the inputs shows the longest span with the conductor cold, hot and under ice. It is out of scale: heights are drawn larger than lengths, so the sag can be seen.

The page works in US and metric units and follows **Settings > Units**.

## Geometry

```
Ruling span   RS = √(Σ Sᵢ³ / Σ Sᵢ)
Parabolic sag  D = w·S² / (8·H)
Catenary sag   D = (H/w)·(cosh(w·S / 2H) − 1)
Support tension T = H + w·D
```

The **ruling span** is the single equivalent span whose tension governs the whole section — all spans between dead-ends share one horizontal tension. The parabolic approximation is used for sag and tension; the catenary form is used to flag when a span is in the large-sag regime (the two diverge by more than 5%).

## NESC Loading Districts (IEEE C2 §250)

| District | Radial ice (in) | Wind (lb/ft²) | Constant K (lb/ft) | Temp (°F) |
|----------|-----------------|---------------|--------------------|-----------|
| Heavy | 0.50 | 4 | 0.30 | 0 |
| Medium | 0.25 | 4 | 0.20 | 15 |
| Light | 0.00 | 9 | 0.05 | 30 |

Ice is modelled as a radial annulus at **57 lb/ft³**. The resultant unit load combines the vertical (conductor + ice) and transverse (wind) components and adds the district constant K:

```
w_ice   = π·t·(d + t)/144 · 57          (lb/ft)
w_wind  = P · (d + 2t)/12                (lb/ft)
w_result = √((w_bare + w_ice)² + w_wind²) + K
```

## Change of State

The horizontal tension at a new condition (load `w₂`, temperature `t₂`) is found from the known design condition (`H₁`, `w₁`, `t₁`) by the parabolic change-of-state equation:

```
H₂²·[H₂ − H₁ + αEA(t₂−t₁) + EA·w₁²S²/(24H₁²)] = EA·w₂²S²/24
```

solved as a cubic for the positive root (`E` = modulus, `A` = area, `α` = thermal coefficient). The design (limiting) tension is set as a percentage of the conductor's rated strength (UTS) at the selected loading district; the bare conductor is worked back from it at each temperature. One modulus, the final one, is used both ways, so the result is the state after the design load.

## Interpreting Results

- **Largest sag** — the most the longest span hangs, cold, hot or under ice and wind. A hot conductor without ice often hangs lower than an iced one, so this is the sag to hold against the ground.
- **Clearance to ground** — the height of the attachments minus the largest sag. It passes when it is at least the clearance you typed. The ground is taken as level.
- **Design sag** — the sag of the ruling span at the loaded design condition.
- **Loading cases** — tension and sag at each NESC district, with the percentage of UTS consumed (NESC limit 60% loaded). The study also reports the unloaded tension at 60 °F and warns above 35% UTS (limit) and 25% UTS (usual no-damper limit for aeolian vibration).
- **Sag and tension after the design load** — the bare-conductor horizontal and support tension and sag at each temperature, once the conductor has carried the design load. Sag rises and tension falls as temperature increases. Use it for clearance and for the pull on structures, not for stringing.

## Why it is not a stringing table

A new conductor is strung to initial sag and then stretches for good under its first heavy load, to final sag. The
USBR transmission line manual says of the initial sags: "Sags based on this condition are used as stringing data for
unstressed conductors". For Drake on a 600 ft ruling span with NESC heavy loading and 10,153 lb at the design load, at
60 °F:

| | Sag (ft) | Horizontal tension (lb) |
|---|---|---|
| Published stringing table (initial) | 9.1 | 5,397 |
| Published final | 10.4 | 4,725 |
| This study | 10.8 | 4,553 |

A crew that strings to 10.8 ft leaves the conductor 19% too slack, and it then stretches further. The clearance on the
page takes the line as strung to the right initial sag.

In the CSV file, the comment line above this table used to read `# --- Stringing Table (bare) ---` and now reads
`# --- Sag and tension after the design load (bare conductor) ---`. The column names have not changed.

## Limitations

- Level spans and final-modulus behaviour. There is no separate initial or creep stress-strain curve, so the study gives no stringing sags.
- Creep over the years is left out. On short spans in light loading it governs, and the final sag can be more than 10% larger than shown.
- No galloping, aeolian-vibration, or inclined-span correction.
- Single conductor type per run.
- Screening-level — verify against a manufacturer sag-tension chart before construction.

## References

- USBR, [Transmission Line Design Manual](https://www.usbr.gov/tsc/techreferences/mands//mands-pdfs/TrnsLine.pdf), chapter II section 11 — initial and final sag.
- [Sag and Tension of Conductor](https://www.academia.edu/40229202/Sag_and_Tension_of_Conductor), tables 14.6 and 14.7 — the published values above.
- IEEE Std 524 — Guide to the Installation of Overhead Transmission Line Conductors.
- NESC (IEEE C2) §250 — Loading districts and load factors.
- ASCE Manual 74 — Guidelines for Electrical Transmission Line Structural Loading.
