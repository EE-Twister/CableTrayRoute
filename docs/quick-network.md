# Quick network and typed tables

Six pages answer a one-off question without a project. What is typed there is not saved, is not part of the project, and never replaces a project's study. When a project holds data for the page, the page opens on that data, and the typed part is one press away under the buttons at the top.

## Quick network: Short Circuit, Arc Flash and IEC 60909

Type the supply (voltage, fault level in MVA or kA, X/R), the transformer (kVA, impedance, X/R, voltage on the load side, connection) and the cable (size, material, sets, length, raceway). Transformer and cable can be left out. Running motors add to the fault. The drawing marks what is still missing.

- **Short Circuit** gives the fault current at the supply, after the transformer and at the end of the cable, the rating the equipment needs, and each part's share of the impedance.
- **IEC 60909** gives the same path with the voltage factor, and the initial, peak, breaking and thermal currents.
- **Arc Flash** starts from a known fault current or from the same path. It needs the gap, the electrodes, the enclosure, the working distance and a clearing time, typed or read from a device of the library.

The page builds a small network and runs the project's own solvers on it (`analysis/quickNetwork.mjs`, `analysis/quickArcFlash.mjs`). `tests/quickNetwork.test.mjs` draws the same networks on a One-Line and compares the results. It also holds the hand calculations.

### Worked example

500 MVA at 13.8 kV, X/R 10, and a 1500 kVA transformer of 5.75% with X/R 6 to 480 V. The ANSI method takes the voltage before the fault as 105% of normal, so the fault on the load side is 31.3 kA. With 100 ft of four sets of 500 kcmil copper it is 28.05 kA. The result list says which assumptions apply.

For 480 V, 30 kA, 0.2 s, VCB electrodes, a gap of 32 mm and a working distance of 24 in, IEEE 1584-2018 gives 7.08 cal/cm² and a boundary of 1,850 mm.

### Typical sizes

Choosing a kind of equipment fills in a typical gap, working distance and enclosure. Those values are marked "Default". They come from published tables that repeat IEEE 1584-2018, and `analysis/quickNetwork.mjs` names them. Measure the real equipment before you use a result for work on it.

## Typed tables: Voltage Drop, Pull Cards and Cost Estimate

Add rows, or press **Paste from Excel**. With a heading row the columns can stand in any order, and a unit in a heading, such as "Length (m)", is used. Without one the cells go into the table from left to right, in the units on the screen. A value that can't be read is left blank and named.

- **Voltage Drop** checks each cable, and the path where one cable starts at the end of another.
- **Pull Cards** checks one pull: a line for each straight run and the bend after it.
- **Cost Estimate** prices cable, tray and conduit with the same price list as the project.

**Add to the Cable Schedule** puts typed cables into the project after you confirm the list. A tag that is there already is left as it is.
