# One-Line DXF import

The One-Line's **Import Diagram** button now reads ASCII `.dxf` drawings as well as `.json` diagrams. The conversion is `src/one-line/dxfImportModel.mjs`; the button handler is in `src/one-line/diagramFileController.mjs`.

## What it reads

- **Block inserts** become components. The block name picks the symbol, and the layer is the fallback: names containing breaker, CB, fuse, disconnect or switch, transformer or XFMR, utility or source, generator, motor, VFD, capacitor, panel or MCC, load, or bus or SWBD.
- **Lines or polylines on a layer named for a bus** become a bus of that width.
- **Text** near a component (within about 120 diagram units) becomes its label and tag.
- **Lines and polylines** whose two ends both land on a component become a connection. The component drawn higher up the sheet is the source, which is how a one-line reads.
- DXF y points up and the one-line y points down, so the drawing is flipped. A drawing in small or large units (metres, millimetres) is scaled into a usable canvas size, and the scale is reported.

## What it does not do

- It does not read binary DXF or DWG.
- Ratings, voltages, cable sizes and protective devices are not in a drawing, so none are assumed. Set them in the properties panel before running studies.
- It is a conversion of a drafted drawing, not a round trip of this application's own export. Unrecognised blocks come in as generic loads, stray lines are skipped, and distant text is left out. Each of these is listed as a note, and the toast says how many notes there are (they are logged to the console).
- Lines connect to a component only if they end near its box: within about 30 diagram units, or about 15% of the typical gap between neighbouring components if that is larger. A drawing whose symbols are much larger than that may need its lines ended on the symbol.

The import replaces the open diagram, as the JSON import does.
