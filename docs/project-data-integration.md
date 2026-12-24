# Project Data Integration

CableTrayRoute uses one project record as the source for schedules, diagrams, studies, and deliverables. Pages may still accept standalone inputs, but project workflow mode should reuse existing information before asking the user to enter it again.

## Canonical project metadata

Shared identity and site values are stored in `settings.projectMeta` and edited from the Project Report. The record includes:

- project name and number;
- client, site, and location;
- responsible engineer and license;
- issue date, revision, and cover notes; and
- default battery runtime.

Site altitude, design ambient temperatures, wind, snow, seismic, soil and frequency values are a record of their own, `settings.siteData`: see [Site Data](site-data.md). A value nobody entered stays blank.

Battery Sizing, Generator Sizing, and Project Report bind directly to this record. Project import/export includes it through the standard settings persistence flow.

Other study pages automatically reuse common project identity, system label, altitude, ambient, jurisdiction, and AHJ fields when no saved study result exists. A source badge identifies each populated value. Heat Trace and Battery Sizing use the minimum design ambient; equipment-rating and thermal pages use the maximum design ambient.

## Project file compatibility

Canonical browser-storage records and exported `.ctr.json` files carry a root-level `schemaVersion`. Version 1 is the current project contract. The machine-readable contract is [Project JSON Schema](../schemas/project.schema.json); it describes both the compact storage record and the richer interchange file.

Unversioned projects are treated as legacy version 0 and upgraded through the ordered migration registry before use. Each migration must advance exactly one supported contract version, and the migrated result is validated before it can replace application state. Files with a newer version are refused with an update prompt instead of being interpreted as an older shape.

Import validation checks required collections, row object types, One-Line sheet structure, scenario metadata, and unexpected root fields. A malformed import is rejected atomically: CableTrayRoute reports the failing JSON path and leaves the current project unchanged. The former repair path that silently replaced invalid collections with empty arrays is intentionally no longer used.

**Import Project** loads a `.ctr.json` file into the open project. When no project is open (for example, in a fresh browser), the import first creates one named after the file — `Plant A.ctr.json` becomes **Plant A**, or **Plant A (2)** if that name is taken — so the imported schedules, one-line, and settings are actually written. What was typed with no project open is not mixed in: it is [kept aside](project-workflow.md#working-with-no-project-open). A successful import is saved as the project's saved version, so the reload that follows keeps it. Project data can only be imported into a named project; any other attempt reports "Open or create a project before importing project data." instead of claiming success.

Specialized project-scope selectors are available where a study must target a particular record:

- **Bus Duct Sizing** selects a load or circuit and derives voltage, phases, load current, cable-route length, maximum ambient, and the Short Circuit current at the equipment the run is fed from.
- **Voltage Flicker** derives the supply strength and X/R from Short Circuit, at the bus that feeds the largest disturbance and without the contribution of running motors and with cables at 75 °C, and builds disturbance rows from matching project loads such as motors, furnaces, welders, and wind resources.
- **IEC 60287** selects a cable and derives conductor size/material, insulation basis, core count, installation method, operating voltage, and maximum ambient.
- **BESS Hazard** reuses the selected Battery Sizing bank energy, chemistry, rack layout, equipment context, and maximum ambient.
- **Insulation Coordination** selects equipment or a circuit and derives the study label, nominal voltage, IEC highest-voltage class, site altitude, and arrester MCOV where available.
- **Voltage Drop** takes the current of a cable from the Cable Schedule, then from Load Flow, then from the Load List, then as the sum of the loads the cable feeds, and says how many cables used Load Flow. Its limit for one cable is the voltage drop limit of the design basis. See [Voltage Drop](voltage-drop.md). The cable rating pages read a feeder's current from the same Load Flow. A new Load Flow puts the saved IEC 60287, Cable Thermal Environment and Bus Duct results that used it out of date.

A value from another study is used only while that study matches the project. When it is missing, out of date or incomplete, the field stays blank and the page says which study to run.

Changing the selected scope refreshes linked fields. An engineer can edit any linked field to create a study-specific override.

MCC Lineups use the same linked-input pattern for procurement requirements. A lineup matched by Equipment Tag or Tag can reuse ratings from Equipment List or One-Line, available fault current from Short Circuit, conductor interfaces from Cable Schedule, environmental and report data from Project Metadata, and code-basis data from Design Basis. Blank, already linked, and untouched generic starting values update automatically; manual edits and deliberately applied MCC profiles are preserved as overrides until the user explicitly selects **Refresh from project**. All fields also accept standalone manual entry when upstream workflow records do not exist.

## Where each value comes from

A field that is linked to the project has a tag beside it:

- **From Cable Schedule** (or another page) means that the value was entered there, or comes from a saved study that still matches the project. The tag links to that page.
- **Typed here** means that somebody changed the value on this page. **Use project value** in the tag puts the project's value back.
- **Default** means that nobody entered a value and the page uses a built-in one. It is never shown as a project value.
- **Missing** means that the page needs a value that is not entered anywhere. The field stays blank and the tag says where to enter it.

Every page reads a shared value the same way, whatever name an imported file or a sample gives it:

- **Load kW.** The kW of a Load List row is what the load delivers. What it draws from the supply is that kW divided by its efficiency. An 18.6 kW motor at 92% draws 20.2 kW, which is 28.6 A at 480 V and a power factor of 0.85. The Equipment List column **Electrical Input (kW)** is already the input. Load Flow, Voltage Drop, Motor Starting, Battery Sizing, Generator Sizing, harmonics and automatic cable sizing use the input. The load factor is not applied to the current.
- **Tray and conduit contents.** Cables assigned in the Cable Schedule and cables that Optimal Route put there both count. Where a route uses none of the assigned raceways, the assignment counts.
- **Tray size, cable diameter and weight.** The columns that the schedules show come first. Older names count only where those are blank.
- **Voltage.** 480/277 is 480 V line to line and 277 V to ground. The cable's own voltage comes first for a cable, then the Load List, then the Equipment List.
- **Fault current.** A cable or bus duct is checked for the fault at the end it is fed from.
- **Clearing time.** It comes from Arc Flash. A time that Arc Flash only assumed is not used.

## Limits from the design basis

The **Design Basis** on the Dashboard holds the limits of the project. The voltage-drop limit is used by Voltage Drop, the Cable Schedule, the One-Line and the Design Coach. The tray fill limit is a share of the cross-section. It is used by Optimal Route, which also keeps each tray to its NEC 392.22 allowance, the Design Rule Checker, the project report and the submittal. Auto-Size starts from the conductor material, temperature rating, installation and power factor. The tray support spacing sets the number of supports in Spool Sheets, Tray Hardware BOM and Cost Estimate. With no design basis saved, the limits are 3% for a feeder or a branch, 5% for both together, 40% tray fill and a support every 10 ft. The limit for both together stays at 5% unless the project allows more in one circuit.

## Sending results back to the Cable Schedule

Optimal Route can send routed lengths and Auto-Size can send the size, breaker and ground conductor to the Cable Schedule. A list shows each value as it is now and as it would become. Only the ticked rows are written. For routed lengths, only cables with no length are ticked at the start. A cell that was changed since the list was made is left alone and named. When a conductor size changes, the outside diameter and weight of the earlier cable are removed, because they describe another cable.

## Renaming equipment

A new tag in the Equipment List goes to cable ends, One-Line symbols, load sources, and the Load List row that is linked to the equipment and had the same tag. A load with a tag of its own keeps it.

## Linked study inputs

A linked study field has one of three states:

- **Linked** — the value is populated from a project schedule, study result, design basis, or project metadata.
- **Manual override** — the user edited the value for the current study. Refreshing from the project clears overrides.
- **Missing** — the page identifies the upstream schedule value that is required.

Saved Battery and Generator results include a `projectLink` envelope containing the input hash, source bindings, override list, source snapshot, and capture time. When linked project inputs change, the page marks the existing result as stale and lists the changed input fields.

The data store also records a project-wide fingerprint in `settings.studyProvenance` whenever any study result is updated. Study pages display whether their saved result is current, stale, or predates provenance tracking. This project-wide check is intentionally conservative: any change to the shared engineering model can require a study re-run.

### Which page saves a study

A saved study belongs to the page, or the One-Line button, that runs it. Other pages read it and never replace it.

- **Time-Current Curves** uses the fault currents of the saved Short Circuit study while that study matches the project. When it is missing or out of date, the page works the currents out itself, by the same method, and says so above the chart. It doesn't save them, and it doesn't save the duty check until Short Circuit has been run. Choosing curves, a chart range or notes there does not put Short Circuit or Arc Flash out of date. A trip setting applied to a One-Line device does. What you set on a library device stays on the chart, also where One-Line devices use the same one. The page keeps a typed fault current and margin for the next visit.
- **Harmonics** and **Frequency Scan** each keep their own scan. In an older project, where both shared one record, each page finds its own scan again.
- A run that is blocked or fails is shown but never stored over a usable result. The earlier result keeps its date, and reads as out of date once its inputs have changed.

## Entity relationships

The data store assigns stable IDs when schedule records do not already have them:

- equipment records receive an `id`;
- loads receive an `id` and an `equipmentId` when their tag matches equipment;
- cables receive an `id`, `circuitId`, `sourceEquipmentId`, and `targetEquipmentId`; and
- one-line components and connections receive `entityId` and `circuitId` references.

Changing a tag in a schedule updates the cables, loads and one-line symbols that refer to it. All tags changed in one save are applied together from the tags as they were before the save, so two tags can be swapped or a lineup renumbered at once. Opening, reloading or importing a project never counts as a rename: its From and To tags are loaded as they were saved.

Legacy tag, endpoint, and embedded cable fields remain readable during migration. New integrations should use stable IDs as the relationship and treat legacy aliases as compatibility data.

Equipment List rows represent physical assets. Cable termination tags are resolved against equipment, loads, panels, MCC lineups, and linked One-Line components when those records exist, without creating placeholder equipment. Free-form termination tags remain valid Cable Schedule data; unlinked values are reported as warnings and stay editable in the Cable Schedule.

### Symbols and their schedule rows

Each equipment, panel and load symbol on the One-Line has a schedule row of its own. The row is found by a link made by hand in the symbol's properties, then by the symbol itself, then by its stored entity, and by its label only if no other symbol has that row. Two loads both labelled M-1 therefore keep two Load List rows, and One-Line validation lists both, because cables, panels and studies that go by label cannot tell them apart. If one item is drawn twice on purpose, link both symbols to the same row in their properties.

Earlier versions matched on the label, so the second symbol overwrote the first one's row. In such a project the missing row is made at the next One-Line save; check its values, since the earlier ones may have been overwritten.

### Rows whose symbol is gone

Deleting a symbol, or undoing the step that added it, keeps its Equipment, Panel or Load List row, and a load still counts in the load and demand totals. The One-Line then shows a notice above the drawing with **Remove Rows…** and **Keep Rows**. The dialog lists every row. Rows the One-Line made itself are ticked; a row that was entered in a schedule, or completed there, is not. No row is removed without that answer. A kept row becomes an ordinary schedule row and is not asked about again. Rows left behind by earlier versions are listed when the One-Line is opened. Cable Schedule rows are always kept.

### Cables drawn on the One-Line

The Cable Schedule holds the cable's data, and a cable drawn on the One-Line (a cable symbol, or the cable on a wire) shows it. When the One-Line is opened, each drawn cable takes its size, length, material, ratings and tag from its schedule row. Its From and To, phases and operating voltage still come from the drawing.

Saving the One-Line writes back only what changed on the diagram since it last agreed with the schedules. The same applies to equipment, panels and loads.

- Moving a symbol, switching sheets or adding a component leaves schedule edits alone, also when they were made in another tab after the One-Line was opened.
- When both sides changed, each keeps its own fields. If the same field changed on both sides, the later edit, the one on the diagram, is written.
- A value cleared in the cable dialog is cleared in the schedule. A blank schedule cell does not clear the drawn value; **Review Shared Project Data** offers to fill it.
- A length typed in the schedule replaces the length measured on the drawing. A length is measured only on a drawing that has a scale (see below), and it keeps following the drawing only while the schedule still shows it.
- When one cable is drawn as several segments with different lengths, each segment keeps its own length and the schedule keeps its total.
- A cable renamed in the schedule is renamed on the diagram. A cable or equipment item deleted in its schedule stays on the diagram as a drawing; it returns to the schedule only when its data is edited there.
- A cable given another tag on the diagram becomes another schedule row; the old row stays.

If a typed total impedance was entered on the diagram and the schedule then changes the size or length, the impedance is kept and One-Line validation asks for a check. An Ω/1000 ft resistance override typed in the schedule is not replaced by the diagram's total impedance.

### Length of a drawn cable

A one-line is a schematic, so the length of a line on the screen says nothing about the cable. Without a typed length the cable has none: the Cable Schedule cell stays blank, voltage drop is not worked out, and the cable is still checked for ampacity. Only a diagram file with a real scale (`scale.unitPerPx` with a `unit` such as `ft` or `m`, not `in`, which the app fills in on its own) gives measured lengths. They are converted to feet, with the cable's slack.

Earlier versions wrote the pixels into the schedule as feet, so a 180 px line became a 180.00 ft cable. When the One-Line is opened it lists those cables and asks, once per scenario, whether to blank the lengths or keep them. Nothing changes until you answer. An older diagram file has them blanked as it is imported. A typed length is never blanked. One that may still come from the drawing is listed to check. Studies saved with the old lengths need to be run again.

### Impedance of a drawn cable

Every page reads a cable's length the same way. The **Length (ft)** cell of the Cable Schedule decides. Samples, imported files and older projects can hold the length a second time under another name, such as `length_ft` or `length_m`. Those copies are used only while the cell is blank, and they are removed when a new length is typed. A length without a unit is in feet.

When the One-Line cable dialog has Ω/km values and a length but no typed impedance, the impedance is those values times the length in feet, and it is recalculated when the length or the Ω/km values change. The dialog leaves the impedance fields blank in that case; a typed impedance is kept as entered.

Earlier versions read that length as inches, which made the impedance twelve times too low. Saved projects are corrected when they are read, on the One-Line and in the Cable Schedule row, if the stored value equals the Ω/km values times the length in inches. Run studies saved before the correction again. A value that cannot be told from a typed one is left alone, and One-Line validation lists the cable when it is more than twice, or less than half, what its Ω/km values give.

## Adding another integrated study

1. Add a pure project-input adapter to `analysis/projectIntegration.mjs`.
2. Declare every project source in `src/pageContracts.js`.
3. Render the shared project-source panel and bind applicable fields.
4. Preserve deliberate manual overrides.
5. Save a project input snapshot with the result and display stale status on reload.
6. Add pure adapter tests and a browser workflow that changes an upstream source.
