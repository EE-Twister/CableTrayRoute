# Wind Load Assumptions

The Wind Load page calculates cable tray wind force using the projected-area method:

```text
p = q_z x K_d x G x C_f, and at least 16 lb/ft2
F = p x A_f
A_f = side height x span x projected area factor
```

The wind speed, exposure and topographic factor come from the project's [Site Data](site-data.md). The
result is kept in the project, so Load Combinations and the report can read it.

- **Side height.** The wind blows sideways at a level tray, so it meets the side rail and not the 12 to 36 in
  width. A tray of the Raceway Schedule brings its tray depth. If that is the inside depth, enter the outside
  height of the rail on the page, often 1 in more. For every tray of the schedule, raise the projected area factor
  instead. Where the schedule has no depth, the side height typed on the page is used and the result names those
  trays. The page starts with 6 in.
- **Covers and cable stacks.** Only the side height is counted. Add the height of a cover, or of cables above the
  side rail, to it.
- **Trays that rise.** A vertical run shows its width to the wind. For one tray, enter the width as the side height.
  In the schedule the page does it from the two ends of the tray: width x rise / length, where that is more than the
  depth. The result names those trays.
- **`C_f` = 2.0** for every fill, cover and tray type, because the wind meets the solid side rail whatever lies in the
  tray. ASCE 7 has no value for cable tray; 2.0 is the least that ASCE's guide for petrochemical plants gives for it.
  An engineer can enter another value.
- **`K_d` = 0.85**, the wind directionality factor. ASCE 7-16 has it in `q_z`, ASCE 7-22 in the force. The page
  follows 7-22, so its `q_z` is without `K_d`.
- **16 lb/ft2** on the projected area is the least wind load for such structures (ASCE 7 section 29.7).
- **`K_z`** uses the ASCE 7-22 constants: 2.41 (z / z_g)^(2/alpha), with alpha and z_g 7.5 and 3280 ft (B),
  9.8 and 2460 ft (C), 11.5 and 1935 ft (D).

The page keeps the tray construction, fill and cover with the result. They no longer change the force.

One tray on its own is calculated. Shelter from other trays, the extra width that pipe rack practice adds for the
rack, and uplift on covers are not covered.

Results saved before the side height was added took the wind on the width of the tray. They open as they were saved,
say so, and read as out of date. A support check that rested on that wind reads as incomplete.

Worked check: 100 mph on a 6 in side rail with the formula of ABB's guide: 0.00256 x 100^2 x 6 / 12 = 12.8 lb/ft.

Sources: [Eaton, cable tray design considerations](https://www.eaton.com/content/dam/eaton/products/support-systems/cable-management/b-line-cable-tray-design-considerations.pdf) for the side rail,
[ABB](https://tnb.ca.abb.com/en/pdf-catalogues/cable-tray-systems/tnb-cable-tray/Technical_information.pdf) for the formula and rail heights,
[Caltrans, Appendix A example 1](https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/structureconstruction/temp-str/temp-str-app-a1-a11y.pdf)
for `K_d` and 16 lb/ft2, [ICC on the ASCE 7-22 wind changes](https://iccsafe.org/wp-content/uploads/Ever-changing-Structural-Provisions-of-our-Building-Codes-Wind.pdf)
for `K_z` and `K_d`, and [Drake and Walter, Design of Structural Steel Pipe Racks](https://ej.aisc.org/index.php/engj/article/download/991/990)
for `C_f`.

Schedule mode reads each tray's `tray_type` from the Raceway Schedule to infer construction. If the tray row includes `cover_condition`, the page uses it; otherwise it falls back to the Wind Load page default. The side height is the tray depth of the row. Fill condition and any engineer override are applied from the Wind Load page defaults unless a tray row includes a specific wind fill value such as `wind_fill_level`, `fill_level`, or `current_fill`.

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

The earthquake force in those combinations is that of ASCE 7-16 §13.3.1, or of ASCE 7-22 when you choose that edition on
the page. High in a building ASCE 7-22 asks for up to 44% more on a tray with braces. The page also shows the load on an
anchor in concrete or masonry, for which the earthquake counts twice (overstrength factor 2.0, ASCE 7 §13.4.2).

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

A combination whose own load is zero does not apply. The page takes the side height and the
C_f override from Wind Load, so that both pages give the same wind force.

Sources: [American Wood Council on the change of maps and factors](https://awc.org/wp-content/uploads/2021/12/D-CodeUpdates-Line-Jan121.pdf),
[Florida Building Commission](https://www.floridabuilding.org/fbc/wind_2010/flyer_wind_january2012.pdf) and
[International Code Council on ASCE 7-22](https://www.iccsafe.org/wp-content/uploads/DemystifyingLoads_24IBC_ASCE7-22_EC-85122-Part2.pdf).
The factors were not checked against the paid standard itself.
