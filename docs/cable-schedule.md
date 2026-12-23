# Cable Schedule Workflow

The Cable Schedule page is optimized for fast entry first, with deeper routing and engineering fields available when needed.

## Basic Entry

- Use **Add Cable** to open the focused cable entry form.
- Use **Quick Add Several** to enter several cables at once with tag, termination, cable type, conductor size, length, and raceway fields. It is the option under the arrow beside **Add Cable**.
- Use **Tag Settings** (under **More**) to define the automatic cable numbering pattern used by Add Cable and Quick Add.
- The toolbar is one row beside the **Cable List** heading: **Add Cable** with its Quick Add option, **Save**, the **Import / Export**, **Templates** and **View** menus, **Route All**, and **More**. **More** holds the occasional actions: **Reload Saved**, **Load Sample Cables** (it asks before it replaces your cables), **Tag Settings**, **Batch Edit**, **Change Log** and **Delete All Rows**. Edits are stored as you type: a burst of typing in a cell is stored, and becomes one **Undo** step, once you pause for 0.3 s, leave the cell, click elsewhere, use a shortcut or leave the page; **Save** saves the schedule, marks the required fields that are still empty and records the save in the change log. One toolbar menu is open at a time, and Escape or a click elsewhere closes it.
- A list field shows **Not set** until you choose a value. Not set is stored as no value. When Insulation Rating is not set, hover **Calc Ampacity** to see which temperature was used: the insulation type's rating, or 60 C when that is not set either. A change to one cell stores that cell only: the other fields of the cable, the other cables, and values that the table does not show stay as they are.
- **Load Sample Cables** asks first when the schedule has cables, and says how many will be replaced. **Open as a practice project** puts the sample in a new project of its own (**Sample cables practice**) and leaves your project as it is. The Raceway Schedule and Load List samples ask the same.
- The default **Basic Entry** view shows identification, terminations, cable construction, electrical entry, and notes.
- Cable construction now includes **EGC Size** and **EGC Material**, and electrical entry includes **OCPD Rating (A)** plus **Terminal Temp (C)** for selected NEC 110.14(C), 240.4, and 250.122 screening in the Design Rule Checker.
- Advanced routing coordinates, manufacturer details, and calculated fields remain available through **View Preset**.
- The workspace is laid out so the first cable rows sit above the fold on a typical laptop screen (about 1265 × 712, with at least three editable rows in view) and the first row still clears the fold in a 1009 × 596 browser pane: the summary strip is a single slim row, the toolbar is a single row, the next-action banner shows its actions as compact buttons, and the search field carries its own label.
- When a guided sample workflow is active, its guide (sample name, step progress, **Previous**, **Next**, **Checklist** and **Exit**) shares one band with the workflow step label instead of adding a second band. On narrower desktop widths the project status shows as a coloured dot; hover it for the text.
- Each column group header has a small **–/+** toggle that collapses or expands that group. Screen readers announce it as, for example, "Collapse Terminations columns" together with its expanded state.

## Voltage Drop Inputs

- Enter **Power Factor** when the cable feeds an AC load; blank values use the shared 0.90 screening default.
- **Resistance Override (Ω/1000 ft)** is an optional conductor-resistance override. The screening calculation assumes reactance is zero when this value is supplied. Leave it blank to use the conductor-size, material, and raceway model from the shared voltage-drop engine.
- **Parallel Runs** reduces the calculated drop by the entered positive integer when identical runs share current equally. Confirm that the runs have equal length, conductor size, and impedance before relying on that screening result.
- **Phases** takes labels such as `A,B,C`, `A,B` or `A`, or a number from 1 to 3. When it is blank, a two-conductor cable and a 110 to 120, 277 or 347 V circuit count as single-phase, and anything else as three-phase. Hover the voltage-drop cell to see which was used. A single-phase circuit drops 15% more than a three-phase one at the same current.
- The Cable Schedule editor, Voltage Drop study, reports, and API use the same calculation model. Results remain screening estimates and require an engineering review before design decisions.

## Cable Typicals

- Use **Cable Library** to manage reusable cable constructions.
- Use **Load Starter Types** in the Cable Library to seed common saved cable types such as 600V Power, Control Cable, Instrument Pair, Ethernet, and Fiber.
- The library distinguishes **source verified** constructions from **screening / project standard** typicals. Source verification requires a manufacturer, model or catalog reference, manufacturer source, verification date, product/datasheet URL, conductor construction, insulation type, and voltage rating; it does not grant project approval.
- Use **Load Project Catalog Types** to add complete `cable` rows from the shared manufacturer catalog as reusable typicals. The imported type retains its source-verification metadata; it is still not project-approved unless the catalog row has separate approval evidence.
- When adding a cable, select a typical to prefill construction fields, then enter the project-specific tag, terminations, raceway, and length.
- Use **Apply Typical** to update selected existing rows.

## Outside diameter after a change

Conduit Fill, Tray Fill, the Design Rule Checker and Pull Cards need the cable's outside diameter. Samples and imported files can hold one, and a weight, that the schedule does not show. When you change the conductor size, the number of conductors, the insulation, the cable type or rating, the shielding or the EGC size, those hidden values belong to the earlier cable and are removed. A line under the table names the cable, and the fill checks ask for the diameter until you enter **Cable O.D.** A value in the **Cable O.D.** column stays, and the line asks you to check it. This also holds for changes from an import, Batch Edit, a typical or the One-Line. **Undo** brings the removed values back.

## Readiness

- The readiness panel summarizes total cables, schedule-ready cables, routing-ready cables, missing schedule fields, missing raceway assignments, duplicate tags, and the latest local change.
- A Conductor Size or EGC Size that is not on the list, such as `3-#1/0 CU` from an older one-line, stays in the row as an extra choice. [Conductor Sizes](conductor-sizes.md) says how such text is read.
- A cable is **schedule-ready** when Tag, From/To, Conductor Size, and Length are complete.
- A cable is **routing-ready** when it is schedule-ready and also has a Raceway, Raceway ID(s), Route Preference, manual path, tray, conduit, or ductbank assignment.
- Fill and routing pages use routing-ready cables. Studies and reporting can still use schedule-ready cable records when raceway assignment is not required.
- Tag, From Tag, To Tag, and Actions stay visible while scrolling across the wide schedule.

## Checks beside each cable

Under each tag stand the size, the length and the worst of three checks: load current against ampacity, voltage drop of the cable alone, and voltage drop with its feeder. The limits come from the Design Basis. The bars above the table list the worst cables first. A check that is missing a value names that value. In a project with more than 1,500 cables the checks run when you ask for them.

Only the tag column stays in place while the table scrolls sideways.

## Validation

- Required schedule fields are Tag, From/To, Conductor Size, and Length.
- Raceway assignment is required for routing-ready status, but the schedule can be saved while routing assignments are still in progress.
- When Conductor Size and OCPD Rating are both entered for a power cable, Design Rule Checker screens selected NEC 240.4(D), 240.6(A), and terminal-temperature ampacity issues. Blank Terminal Temp lets the checker infer 60 C through 100 A equipment and 75 C above 100 A; enter the actual equipment termination rating when known.
- The size recommendation applies the same NEC 110.14(C) cap: the recommended conductor must carry 125% of a continuous load in the terminal-temperature column, uncorrected, and the load itself after ambient and conductor-count correction (NEC 210.19(A)(1), 215.2(A)(1)). Blank Terminal Temp uses 60 C when the OCPD Rating (or the load, 125% of a continuous one, when no OCPD is entered) is 100 A or less and 75 C above that. Ambients below 30 C use the NEC 310.15(B)(1)(1) correction factors.
- **Continuous Load** says whether the load runs for 3 hours or more. With No, the size carries the load itself and not 125% of it. Blank counts as Yes. With 1120 A on a 1200 A breaker and 3 parallel runs, No gives 600 kcmil and Yes 750 kcmil. A motor circuit takes 125% either way (NEC 430.22). Auto-Size starts from the same choice.
- **Motor circuits** are sized on 125% of the load, and their breaker does not set the conductor size, because it is chosen for starting (NEC 240.4(G), 430.52). A row is a motor circuit when **Load Type** is Motor, or when Load Type is blank and **To Tag** is a motor in the Load List or Equipment List. Choose Non-motor to keep the breaker check. A description that only mentions a motor does not change the sizing; the warning then suggests setting Load Type.
- **Conductors sharing a conduit** are counted together for the Table 310.15(C)(1) factor: three 3-conductor circuits in one conduit are 9 conductors, a 0.70 factor. Every cable assigned to the conduit counts except Control, Signal, Data and Fiber types. Parallel runs are taken as spread evenly over the conduits listed on the row, or as all in the one conduit when only one is listed. In cable tray each multiconductor cable keeps its own count (NEC 392.80(A)(1)(a)).
- **Calc Ampacity** is the ampacity of the installed cable: corrected, limited by the terminal rating, times **Parallel Runs**. Three sets of 500 kcmil copper show 1140 A (3 × 380 A at 75 °C).
- The size recommendation also applies NEC 240.4 conductor protection and the parallel-conductor minimum. With an OCPD Rating entered, the recommended conductor's ampacity (terminal-limited, times Parallel Runs) must be protected by that device: up to 800 A the next standard rating above the ampacity is allowed (240.4(B)); above 800 A the ampacity must reach the device rating (240.4(C)). The 240.4(D) small-conductor limits apply (#14 Cu 15 A, #12 Cu 20 A, #10 Cu 30 A, #12 Al 15 A, #10 Al 25 A); with no OCPD entered they are checked against the smallest standard device that carries the load, or 125% of a continuous one. With Parallel Runs above 1, the recommendation is 1/0 AWG or larger (NEC 310.10(G)(1)). The sizing report records the OCPD used and the rule that set the size.
- When EGC Size and OCPD Rating are both entered for a power cable, Design Rule Checker screens the EGC size against the copper or aluminum column of NEC 250.122 (to 6000 A). A blank EGC Material is taken as copper. It also warns when the phase conductors are larger than the circuit needs and the EGC was not increased by the same ratio (NEC 250.122(B)).
- When Raceway ID(s) point to a conduit record and cable OD or area is entered, Design Rule Checker screens selected NEC Chapter 9 Table 1 conduit fill limits. Missing conduit type/trade size or cable OD is reported as a data-quality warning.
- Missing required fields are highlighted after the field is touched, or when saving or exporting.
- **Save** and the Excel exports also work while cables are half finished. The line under the table then says how many cables still lack a required field. The **Missing-data report** lists them, and the **Routing-ready report** leaves them out.

## Batch Editing

- Select rows with the row checkboxes and use **More > Batch Edit** to apply shared raceways, cable type, operating voltage, From Tag, or To Tag.
- Batch edits update the row Last Modified value and are recorded in the local change log.

## Import, Export, and Print

- XLSX import opens a mapping and preview step so spreadsheet headers can be matched to Cable Schedule fields before rows are imported.
- Import mode defaults to **Merge with existing rows**. Matching cable tags fill blank fields, and existing rows that are not in the file are not deleted unless **Replace current schedule** is selected. A new tag that the file repeats becomes one row.
- With **Merge**, you choose what happens **when the file and the schedule differ** (keep the schedule's value, the default, or use the file's) and what **blank cells in the file** do (leave the schedule as it is, the default, or clear the value). The preview counts what will be replaced or cleared and lists the values that will not be used. The Raceway Schedule's Excel imports ask the same.
- **Report Options** supports visible-column, full-schedule, routing-ready, and missing-data XLSX/print outputs.
- The print action creates a read-only report table so printed schedules do not depend on inline form controls.

## Row Actions

- **Edit** opens the full cable details form for an existing row.
- **Insert** adds a blank row below the current row for quick inline entry.
- **Copy** duplicates a row, assigns a unique tag when possible and gives the copy its own circuit ID.
- **Delete** removes the row.
- **Undo** and **Redo** (Ctrl+Z, Ctrl+Shift+Z) take back only the rows and values a step changed. Cables another browser tab, a collaborator or the One-Line added stay, and a value they changed since keeps their entry.
- Changing **From Tag** or **To Tag** also moves the cable's link to the equipment, so the MCC it left no longer lists it as a feeder.

## Change Tracking

- Each row includes a read-only **Last Modified** field.
- **Change Log** shows recent local actions such as quick adds, imports, batch edits, typical application, sample loading, and saves.
- Server saves use the version seen when the project was loaded. If another session saves first, the page keeps the local edits and reports a conflict so you can reload the newer server copy before retrying.

## Summary strip

A strip at the top of the page shows four cards. It refreshes as you edit the table.

- **Cables:** the row count, with the voltage-class mix taken from **Operating Voltage (V)**.
- **Total length:** the sum of the row lengths.
- **Schedule-ready:** how many rows have Tag, From/To, Conductor Size, and Length. This is the same check, and the same count, as the Cable Schedule step in the workflow header. Blank rows are not counted.
- **Missing operating voltage:** rows with no positive **Operating Voltage (V)**. Routing does not need it, so it does not affect schedule-ready status. Sizing and voltage-drop checks do need it.

The Raceway Schedule page has a matching strip that counts trays, conduits and ductbanks.

## Operating voltage on import

**Operating Voltage (V)** is the nominal system voltage of the circuit. **Cable Rating (V)** is the insulation rating, a separate value. Some projects and samples record the system voltage only in a `voltage` field. Loading or importing such a project fills a blank Operating Voltage from that field. This covers loading a sample from the gallery, importing a project file, **Load Project**, and server copies. The fill happens only when the value is a plain number such as `480`, `"480"`, `"480 V"`, or `"480V"`.

- An Operating Voltage that is already entered is never replaced.
- The original `voltage` field is kept.
- Values such as `480/277` or `13.8 kV` are not converted. Enter those directly.
- Reloading the browser page does not fill the column for a project that is already open. Load the sample again, use **Load Project**, or import the project file.

## Linking to raceways

Click a cable row to see which trays, conduits and ductbanks its saved route uses. A link opens the Raceway Schedule with those rows highlighted. Clicking a tray or conduit row on the Raceway Schedule lists the cables routed through it, and links back to the highlighted cables. Run Optimal Route first. The links use the saved route results, so without them the bar says that no route data exists yet.
