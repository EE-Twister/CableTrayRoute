# Cable Fill Rules

Cable trays and conduits do not share one universal percentage rule. Geometric packing density is useful for layout review, but it is not by itself an NEC cable-tray determination.

Fill percentage is computed as:

\[ F = 100 \times \frac{\sum A_{\text{cable}}}{A_{\text{space}}} \]

Where \(A_{\text{cable}}\) is the area of each cable and \(A_{\text{space}}\) is the usable area of the tray or conduit. A generic percentage is only a preliminary packing or project-capacity screen.

The shared tray evaluator is edition-pinned to NFPA 70 (NEC) 2023, 392.22(A)(1) through (A)(4), for multiconductor cables rated 2000 V or less in ladder, ventilated-trough/wire-mesh, and solid-bottom trays. It distinguishes:

- all multiconductor cables 4/0 AWG or larger, using the sum of cable diameters;
- all multiconductor cables smaller than 4/0 AWG, using the exact Table 392.22(A)(1) area for the listed tray width;
- mixed arrangements, using the applicable Column 2 or Column 4 diameter penalty; and
- control/signal-only arrangements, including the six-inch usable-depth cap.

Channel trays are classified before ventilated or solid trays, so a "Ventilated Channel" or "Solid Channel" tray type is never read as a ventilated-trough or solid-bottom tray. Multiconductor cables of any type rated 2000 V or less in a channel tray use 392.22(A)(5) (ventilated channel) or 392.22(A)(6) (solid channel): a single cable is checked against Column 1 and more than one cable, by the sum of their areas, against Column 2.

| Channel inside width | Ventilated, one cable | Ventilated, more than one | Solid, one cable | Solid, more than one |
| --- | --- | --- | --- | --- |
| 2 in | — | — | 1.3 in² | 0.8 in² |
| 3 in | 2.3 in² | 1.3 in² | 2.0 in² | 1.1 in² |
| 4 in | 4.5 in² | 2.5 in² | 3.7 in² | 2.1 in² |
| 6 in | 7.0 in² | 3.8 in² | 5.5 in² | 3.2 in² |

Cables whose voltage rating (`cable_rating` or `voltage_rating`, such as `600V`, `5kV` or `0.6/1kV`) is over 2000 V use 392.22(C) instead of the area tables: the sum of the diameters of all single- and multiconductor cables may not exceed the tray width, and the cables must lie in a single layer. This is applied to ladder/ventilated-trough and solid-bottom trays. A cable with no readable voltage rating is evaluated as rated 2000 V or less. The Tray Fill page fills its **Cable Rating (V)** and **Operating Voltage (V)** columns from the Cable Schedule's `cable_rating` and `operating_voltage` (or the older `rating` and `voltage`), however the tray was opened, so it applies the same rule as the design rule check.

The evaluator does not interpolate unlisted widths or automatically pass single-conductor cables rated 2000 V or less, cables over 2000 V in a channel tray, a tray section that mixes cables over 2000 V with lower-rated or unrated cables (392.20(B); separate them into barrier compartments), ampacity-spacing, manufacturer-specific, or AHJ-specific arrangements. Missing cable conductor count, conductor size, outside diameter/area, tray construction, or required dimensions produces an incomplete-evidence result and blocks issue-ready routing deliverables.

## Compartmented trays

A tray with barriers (`num_slots` greater than 1) is evaluated compartment by compartment, each compartment taking an equal share of the inside width. The tray is governed by its fullest compartment, and a failing compartment fails the tray. The Raceway Schedule utilization chart, the project report's Raceway Fill table, the submittal tray table, raceway assurance, and DRC-01 all use this same evaluation. They can still differ in which cables they count: the Raceway Schedule chart also includes cables placed in a tray by saved route results, while the report and submittal count only cables assigned to the tray in the Cable Schedule.

Each cable is placed in a compartment by, in order:

1. an explicit slot index (`slot_index`, zero-based);
2. a cable group (`allowed_cable_group` or `cable_group`) that matches one of the tray's `slot_groups` labels; or
3. the cable zone (`zone`), read as the one-based compartment number — the same field the Tray Fill page's **Compartment** column loads.

If any assigned cable cannot be placed, the tray is reported as **incomplete** with the unassigned cables listed; a whole-tray average is never substituted. Raceways that cannot be evaluated for any reason (single-conductor arrangements, missing cable diameters, unlisted widths) appear as **incomplete** with the reason in the report, never as 0 % "ok".

### On the Tray Fill page

- The answer at the top is the share of the NEC 392.22 allowance that the cables use, with 100% as the limit. With several compartments each has its own bar, and the fullest one decides.
- A tray with a cable that has no diameter reads **Not calculated**. It is never a pass. **Fill in typical diameters** starts from the app's list, or from an estimate made from the conductors, and marks each such number **Default**. Replace them with the data sheet's values.
- A missing weight doesn't stop the fill. Only the total weight waits, and it says for which cables.
- **Packing density** in the table below the answer is the area of the cables divided by width times depth. It is a layout screen, not the NEC 392.22 allowance.
- Parallel cables from the Cable Schedule are drawn and weighed one by one.

### On the Conduit Fill page

The answer holds the filled area against the limit for the number of cables in the conduit (53%, 31% or 40%) and names the smallest size of that conduit type that passes. The section numbers each cable as in the table and says how many have no room. In a project, a conduit loads with its cables from the schedules, and **New blank conduit** starts an empty one. Neither page writes to the schedules.

### Tray Fill Excel export

**Export Excel** on the Tray Fill page writes three sheets. **Cables** and **Compartments** hold the inputs and remain the template that **Import Excel** reads. **Fill Analysis** reports, for each compartment, the selected Article 392 result that **Draw Tray** shows: arrangement, NEC 2023 clause, NEC table column (for example Table 392.22(A)(1) Column 1 or Table 392.22(A)(5) Column 2), used and allowable cable area or cable diameter sum (4/0-and-larger cables, or all cables over 2000 V), utilization of the selected allowance, status (selected-rule pass, selected-rule exceedance, or evidence incomplete), and which compartment governs. The overall status and governing compartment follow the compartmented-tray rule above: any exceedance fails the tray, the fullest compartment governs, and incomplete evidence or a cable assigned to a compartment that does not exist makes the result incomplete. Incomplete compartments show a blank utilization, never 0 %.

The sheet also lists each compartment's geometric packing density (total cable cross-sectional area ÷ compartment width × depth), labelled as not an NEC limit. The on-screen stackable/non-stackable split depends on the drawn layout and is not repeated in the export.

The analysis is evaluated when you export, from the cables and compartments in the same workbook, so it always matches the inputs in the file. The result on the page follows every change once **Draw Tray** has been pressed.

Conduit checks use the recognized wiring method and trade-size internal area plus the NEC Chapter 9 count-based 53%, 31%, or 40% screen. Installation-specific conditions, exact conductor/cable construction, nipples, and adopted-code requirements still require qualified review.

Primary source used for the selected tray rules: [NFPA 70 2023 code-development record containing 392.22 text and Table 392.22(A)(1)](https://docinfofiles.nfpa.org/files/AboutTheCodes/70/70_A2022_NEC_P08_FD_PIReport_rev_1008.pdf). The channel-tray table values and the 392.22(C) rule were cross-checked against the manufacturer cable tray manual that reprints the NEC text, [Eaton B-Line Cable Tray Manual (2014 NEC)](https://www.eaton.com/content/dam/eaton/products/support-systems/cable-management/ct-manual.pdf); confirm them against the adopted edition.
