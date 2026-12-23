# Wind Load Assumptions

The Wind Load page calculates cable tray wind force using the projected-area method:

```text
F = q_z x G x C_f x A_f
```

The wind speed, exposure and topographic factor come from the project's [Site Data](site-data.md). The
result is kept in the project, so Load Combinations and the report can read it.

The page now separates the aerodynamic assumptions that previously lived inside one fill selector:

- Tray construction: ladder/open rung, ventilated/wire basket, or solid bottom.
- Fill condition: empty, partially filled, or fully filled.
- Cover condition: no cover, ventilated cover, or solid cover/hood.
- Optional engineer override for `C_f`.
- Optional projected area factor applied to `tray width x span`.

The full tray width is taken as the face the wind hits, for every tray. That is the true face of a tray on edge. A tray
that lies flat shows the wind only its side rail and the cables above it, so a wide tray gets a higher force than it
sees. For a tray whose rail is deeper than the tray is wide, the force comes out low. To use the real face, enter its
height divided by the tray width as the projected area factor. The answer on the page says this too.

Default force coefficient behavior:

- Empty open ladder tray uses `C_f = 1.3`.
- Partially filled tray uses `C_f = 1.6`.
- Fully filled tray uses `C_f = 2.0`.
- Solid-bottom trays are treated as flat-plate conditions with `C_f >= 2.0`.
- Solid covers are treated as flat-plate conditions with `C_f >= 2.0`.
- Ventilated covers are treated as at least the partial-fill condition with `C_f >= 1.6`.

Schedule mode reads each tray's `tray_type` from the Raceway Schedule to infer construction. If the tray row includes `cover_condition`, the page uses it; otherwise it falls back to the Wind Load page default. Fill condition and any engineer override are applied from the Wind Load page defaults unless a tray row includes a specific wind fill value such as `wind_fill_level`, `fill_level`, or `current_fill`.

Final design should still verify manufacturer tray data, cover attachment requirements, and any uplift or support-connection checks not covered by this simplified lateral wind-force calculation.

The NEMA vertical-capacity screening normalizes a traditional class rating to
the entered span. A class is a strength rating (collapse load ÷ 1.5), so on a
span shorter than the rated one `wL²` is constant, as in manufacturers' load
tables:

```text
w_at_span = w_rated × (L_rated / L_actual)²
```

A span longer than the class is rated for is reported as **Beyond rated span**,
never as OK. The capacity shown there uses the lower L/100 deflection figure
(`wL³` constant) for comparison only.

In schedule mode the cable load comes from the cables assigned to each tray. See
[Support Span and Cable Weights](support-span.md) for the weights used and how a
missing weight is reported.

This normalization is a screening approximation; the selected manufacturer's
load table governs final capacity.

## Wind force in load combinations

The wind speeds of ASCE 7-10 and later are strength level. The force on this page is therefore
strength level too. Use `1.0W` in strength design (LRFD) and `0.6W` in allowable stress design
(ASD). The older `1.6W` belongs to the maps of ASCE 7-05 and earlier. If a speed comes from those
maps, multiply it by √1.6 = 1.26 before you enter it.

The Load Combinations page (`structuralcombinations.html`) replaced Structural Load Combinations,
Seismic + Wind and LRFD Load Combinations. It reads one list of ASCE 7-22 combinations,
`analysis/asceLoadCombinations.mjs`:

| ID | Strength design (LRFD) | ASCE 7-22 combination |
| --- | --- | --- |
| LC-D1 | 1.4D | 1a |
| LC-D2 | 1.2D + 0.3S | 2a |
| LC-G1 | 1.2D + 1.0S + 0.5W | 3a |
| LC-W1 | 1.2D + 1.0W | 4a, without snow |
| LC-W2 | 0.9D + 1.0W | 5a |
| LC-W3 | 1.2D + 1.0W + 0.3S | 4a |
| LC-S1 | 1.2D + Ev + Eh + 0.15S | 6 |
| LC-S2 | 0.9D − Ev + Eh | 7 |

It can also use the allowable stress (ASD) list:

| ID | Allowable stress design (ASD) | ASCE 7-22 combination |
| --- | --- | --- |
| ASD-1 | D | 1a |
| ASD-2 | D + 0.6W | 5a |
| ASD-3 | 0.6D + 0.6W | 7a |
| ASD-4 | D + 0.7Ev + 0.7Eh | 8 |
| ASD-5 | 0.6D − 0.7Ev + 0.7Eh | 10 |
| ASD-6 | D + 0.7S | 3a |
| ASD-7 | D + 0.45W + 0.525S | 6a |
| ASD-8 | D + 0.525Ev + 0.525Eh + 0.1S | 9 |

A combination whose own load is zero does not apply. The page takes the tray construction, cover and
C_f override from Wind Load, so that both pages give the same wind force.

Sources: [American Wood Council on the change of maps and factors](https://awc.org/wp-content/uploads/2021/12/D-CodeUpdates-Line-Jan121.pdf),
[Florida Building Commission](https://www.floridabuilding.org/fbc/wind_2010/flyer_wind_january2012.pdf) and
[International Code Council on ASCE 7-22](https://www.iccsafe.org/wp-content/uploads/DemystifyingLoads_24IBC_ASCE7-22_EC-85122-Part2.pdf).
The factors were not checked against the paid standard itself.
