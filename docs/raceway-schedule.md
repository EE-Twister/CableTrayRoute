# Raceway Schedule

The readiness summary distinguishes all conduit records from conduits nested in ductbanks and standalone conduits. An empty Standalone Conduit section does not mean that a ductbank has no conduits.

When assigned raceways are ready, the handoff presents both **Open Tray Fill** and **Open Optimal Route** so fill review and route review remain equally discoverable.

The Raceway Schedule manages ductbanks, cable trays, and standalone conduits.

## Entry workflow

- Use **Sample** to load a working set of raceways. When the schedule already has raceways it asks first and says how many will be replaced. **Open as a practice project** puts the sample in a new project of its own (**Sample raceways practice**) and leaves your project as it is.
- **Delete All** also asks first, and names the number of rows and any cables that use them.
- A list field shows **Not set** until you choose a value, and nothing is stored for it. A change to one cell stores that cell only.
- Use **Add Ductbank**, **Add Tray**, or **Add Conduit** to enter the common fields in a guided form.
- Ductbank conduits are created inside ductbank rows. Standalone conduits remain in the Conduit Schedule.
- A ductbank row with no tag gets one back when the schedule opens, from its conduits' ductbank tag or a `DB01-`-style conduit ID (the Underground Ductbank sample also restores its endpoints and concrete encasement). The restored tag is saved with the project, so Ductbank, Conduit Fill and routing find the ductbank under the tag the schedule shows.
- A ductbank's conduits are stored with the ductbank only. Older versions stored them twice: with the ductbank and in the conduit list. Such a conduit counts once in every count and check, and is not reported as a duplicate ID. A conduit with the same ID outside that ductbank is still a duplicate. The next save of the Raceway Schedule leaves the second copy out. When the schedule opens, blanks in the ductbank's rows are filled from the other copy. Where both hold a value and they differ, the ductbank's value is kept and a **Conduits Stored Twice** notice names each other value, so you can enter it if it is the right one.
- A conduit type, size or material that the lists do not offer, such as `PVC` for the type, stays on the row as it was stored.
- Tray and conduit rows include **Material** so procurement, BIM export, and downstream BOM outputs can distinguish steel, aluminum, PVC, stainless steel, and fiberglass raceways.
- Each tray or standalone conduit can receive an **Approved Catalog Product** from the project manufacturer catalog. Tray choices are constrained to approved products with matching width/depth. The assignment stores manufacturer, catalog number, approval, source, verification date, and datasheet provenance on the routed segment.
- Tray Hardware BOM preserves the assigned straight-section catalog identity, rather than merging it into a generic tray line item. Fittings, covers, and supports remain separate until compatible approved products are selected for those component categories.
- Use **Batch Edit** from a table's **More** menu to apply one field value to the visible filtered rows or every row. Ductbanks can batch edit either ductbank rows or the nested conduit rows.
- The top summary shows total raceways, ductbanks, trays, conduits, validation issues, assigned raceways, missing IDs, missing geometry, and unused raceways.
- The next-action strip points to the highest-value repair or continuation step, such as fixing IDs, completing geometry, returning to Cable Schedule for assignments, or continuing into fill checks.

## Views and filters

Use the **View** menu to switch between Basic Entry, Geometry, Fill / Grouping, BIM Export, and Full Detail. The choice is saved with the project settings. A view hides a heading and its cells together, also when the product catalog finishes loading after the table is drawn.

## Plan of the raceways

A plan above the table draws every raceway from its coordinates. Ends within 0.1 ft are joined, as in Optimal Route. A gap of up to 6 ft between two ends is marked, because it is often a typing slip. **Go to** opens the row that a point is about. The Add form shows the length while you type the coordinates.

## Renaming and deleting raceways

- When you change a tray, conduit or ductbank ID and leave the cell, the cables follow: their raceway assignment, manual path and saved route take the new ID, and a message says how many changed. Two raceways can exchange IDs. While two raceways have the same ID, or the ID is blank, the cables stay with the old one; they follow once the ID is unique again.
- Deleting a raceway that cables use first shows those cables. They keep the old ID until you change it, and the Project Dashboard lists it under **Data Links**. A single raceway that no cable uses is deleted without a question.
- Optimal Route results saved before the change are marked out of date. Run routing again.

## Add/Import Conduits

The **Fix** link on Optimal Route, for ductbanks without conduits, opens **Add/Import Conduits**. A CSV or XLSX list with `ductbankTag`, `conduit_id`, `type`, `material` and `trade_size` is added to the project as soon as it is read. A conduit goes into the ductbank its row names and takes the ductbank's coordinates where the row gives none. A row without a ductbank, or with one that is not on the schedule, is added as a standalone conduit. A conduit already on the schedule keeps its values; only blanks are filled.

## Import CAD

**Import CAD** reads trays and conduits from a Revit JSON file, an IFC file or this app's own **Export CAD** file and merges them into the schedules by ID (conduits by ductbank and ID):

- A row whose ID is already in the schedule takes the values the file gives. Values the file does not give, such as slots or cover, stay as they are.
- A row with a new ID is added. A size or type the file does not give is left empty and shows as missing.
- Rows that are not in the file are kept. An ID that appears more than once in the file or in the schedule is left unchanged and listed.

An IFC file's coordinates are converted from the length unit it declares (millimetres, metres, feet or inches) to feet, and one that declares none is read as feet. A file written by an older version of this app is read in feet too: it declared millimetres but held feet. Trays and conduits placed by element placements are read at their placed position and direction.

A dialog lists what is added and what changes on existing rows, and nothing is stored until you confirm. The page reloads after an import.

**Export Revit** writes the trays, conduits and cables with the IDs, sizes, end points and assigned raceways the schedules show (coordinates in feet, tray width and depth in inches). An end point that has not been entered is left empty. Import CAD reads that file back to the same trays and conduits, and takes a size, type, material or end point changed in Revit. Cables in the file, and a manufacturer or catalog number changed in Revit, are not read back.

## BIM coordination review

The **CAD / BIM → BIM Coordination** action imports an IFC or Revit JSON file as a **read-only project snapshot**; it does not overwrite the tray or conduit schedule. The review matches route IDs and, when present, IFC/Revit global IDs (GUIDs), then separates matched, geometry-changed, schedule-only, and BIM-only records. It also compares counts and centerline lengths by type, system, voltage, level, and area when those fields are available.

Create coordination issues against a differing route with a title, assignee, comment, and optional screenshot/evidence reference. Issue records are stored with the project and can be exported/imported as a CableTrayRoute BCF-like JSON exchange; the difference register can also be exported as CSV. Review the comparison before using the **Import CAD** command, which changes the live schedules.

Quick filters help isolate rows that need attention:

- Missing Geometry
- Duplicate IDs
- Unused
- Assigned
- Ductbank Conduits
- Standalone Conduits

## Validation

The page validates missing IDs, duplicate IDs, missing or zero-length geometry, invalid tray dimensions, invalid slot-group JSON, and illegal conduit type / trade-size combinations.

**Slot Groups** shows and takes JSON, for example `{"0":"power","1":"instrument"}`. Older versions replaced it with `[object Object]` on any edit of the schedule. What was there cannot be recovered from the project, so the page lists each such tray under Validation until the groups are entered again.

## Field View QR Targets

Tray hardware outputs include a Field View URL for each tray row. The QR payload
for a tray is `fieldview.html#tray=TRAY_ID`, so scanning a tray tag opens the
mobile tray card instead of the full desktop Raceway Schedule.

## Import behavior

- Tray and conduit XLSX imports open a mapping and preview step before data is applied.
- Ductbank XLSX imports now preview ductbank and nested conduit creates, updates, conflicts, and unchanged rows before applying.
- Import mode defaults to **Merge with existing rows** so matching raceway IDs can fill blank fields without deleting existing rows.
- Conflicting non-empty values are surfaced in the preview and the existing schedule value is preserved. Use **Replace current schedule** only when the spreadsheet should become the authoritative schedule.
