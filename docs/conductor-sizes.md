# Conductor sizes

Every calculation reads conductor size text with one parser, `utils/conductorSize.mjs`, and takes area, resistance and typical insulation from `analysis/conductorData.mjs`.

## What can be written

| Text | Read as |
| --- | --- |
| `#4 AWG`, `4 AWG`, `4`, `#4` | 4 AWG |
| `1/0 AWG`, `#1/0`, `1/0`, `0000` (4/0) | the aught size |
| `500 kcmil`, `500 MCM`, `500` | 500 kcmil |
| `3-#1/0 CU`, `3/C #1/0`, `(3) #1/0` | three 1/0 AWG copper conductors in **one** set |
| `3-#2 AL, 1-#4 G` | three 2 AWG aluminum conductors; the ground belongs in EGC Size |
| `35 mm²`, `35 mm2`, `35 sq mm` | 35 mm² |

- **The number in front is the conductor count, never parallel sets.** It is used only when the Conductors field is blank. `2 sets of 3-#500 kcmil` is refused with a message: enter one size, and the sets under Parallel Runs.
- **The Conductor Material field wins over a material in the size.** Load flow and short circuit say so when the two disagree. A blank field takes the material in the size.
- **A metric size is never read as an AWG number.** NEC tables (ampacity, Table 9 impedance, Table 250.122 comparisons of listed sizes) have no metric rows, so ampacity, voltage drop, load flow and short circuit report the size as not usable and ask for the AWG or kcmil size. The duct bank model uses the IEC 60228 resistance of the metric size.
- **`12-3` is refused.** It is how a #12 cable with three conductors is sold, but could also mean twelve #3 conductors. Write `3-#12` or `12-#3`. `3-12` has only one reading and is accepted.
- **Text that is only partly understood is refused** (`2 x 10`, `10 mm`, `4 AWG something`), because a wrong size would look like a result.

Sizes already saved in a project are not rewritten.

## Conductor data

`data/conductor_properties.js` (and the identical `.json`) lists 22 AWG to 1000 kcmil, with every NEC Table 310.16 size from 14 AWG. Resistance is NEC Chapter 9 Table 8 at 75 °C, brought to 20 °C. Before December 2026, 300, 400 and 600 kcmil were missing, and resistance was rounded to five decimals of an ohm per metre, which made 1000 kcmil copper 13.8% too low and 750 kcmil copper 8% too high.

- An AWG or kcmil size without a row, such as 700 kcmil, gets its resistance from its area with the 2% stranding allowance that Table 8 shows.
- Default insulation thickness is a typical 600 V value; 300, 400 and 600 kcmil are interpolated between their neighbors. An entered thickness replaces it.
- The 3/C cable list on the Tray Fill page has 400 and 600 kcmil from Southwire SPEC 45252. That sheet has no 300 kcmil cable, so enter its OD and weight.
