# Load List Workflow

The Load List page is designed for fast load entry first, with deeper engineering, demand, and procurement fields available through view presets.

## Basic Entry

- A new project shows the guided empty state without creating or displaying an unsaved placeholder row. The editable table appears after a load is added, imported, or loaded from the starter set.
- Use **Add Load** to open the focused load entry form.
- Use **Sample** to seed starter loads for motors, lighting, receptacles, HVAC, and UPS examples. When the list already has loads it asks before it replaces them, and **Open as a practice project** puts the starter loads in a new project instead (**Sample loads practice**).
- Use **Basic Entry** view for the common fields needed to define and review loads.
- **kW** is what the load delivers at full load, for a motor its shaft power. The current, and every study, use the electrical input: kW divided by the efficiency. An 18.6 kW motor at 92% draws 20.2 kW.
- Enter optional motor nameplate horsepower in **HP**. HP is stored separately from kW and is not derived from it.
- Each row represents one uniquely tagged load. The Load List does not use a quantity multiplier; enter the total connected kW for that tagged load or create separate tagged rows for separate equipment.
- **MCC Unit Type** uses the same choices as the MCC page: Main-MLO, Main-Breaker, Starter, VFD, Breaker, Feeder, Space, and Spare. Leave it on **Auto** to infer the MCC unit from Load Type.
- For starter units, use **Starter Type** to select FVNR, FVR, Soft Starter, Wye-Delta, Part-Winding, Two-Speed, Reduced Voltage Autotransformer, or Other. The field is disabled and cleared for non-starter units.
- Use **Control Scheme** to capture the operator-control arrangement. Starter and VFD units offer Start/Stop, HOA, Local/Remote, and Custom choices. Starter units also offer JOA; FVR starters add forward/reverse choices, two-speed starters add speed-selection choices, and VFD units add keypad, speed-potentiometer, analog-reference, and network/PLC speed-control choices. Incompatible selections are cleared when the MCC unit or starter type changes.
- Enter protective-device ratings separately in **Breaker Trip (A)** and **Breaker Frame (A)**. Trip amperes describe the selected trip rating; frame amperes describe the breaker frame and drive preliminary feeder-breaker bucket sizing. A trip rating cannot exceed its frame rating.
- Required readiness fields are Source, kW, Voltage, Power Factor, and Phases.
- **Demand Factor (%)** accepts 0 to 125. Motor loads start at 100, because NEC 430.24 raises only the largest motor of a feeder, and the [Demand Schedule](demand-schedule.md) does that. Before December 2026 they started at 125. A saved row keeps its value, and the answer above the table says when motors still have more than 100.
- A row is saved when you leave a cell. A value that cannot be saved (text in a number field, a Power Factor outside 0–1, a Load Factor or Efficiency outside 0–100, a Demand Factor outside 0–125, negative HP or breaker ratings, or a trip rating above the frame rating) is marked in the row, and a message above the table says what the project keeps. The other values in the row are saved.

## Views

- **Basic Entry** keeps source, tag, description, electrical basics, circuit, and calculated values visible.
- **Electrical** focuses on voltage, kW, motor HP, power factor, phases, kVA, and current.
- **Demand** places demand factor and calculated demand kW/kVA immediately after source and tag so its defining values are visible without horizontal hunting.
- **Procurement** focuses on manufacturer, model, voltage, type, and notes.
- **Full Detail** shows all available columns.
- **MCC Unit Type**, **Starter Type**, **Control Scheme**, **Breaker Trip (A)**, and **Breaker Frame (A)** remain visible in every view preset so MCC classifications and sizing inputs are not hidden by a previously saved view.
- On narrow screens, the active view is rendered as editable row cards rather than a desktop-width grid. Secondary workflow shortcuts collapse so the first load record stays close to the top of the page.

## Demand by source

Above the table, one bar for each source shows its demand and how much of it each load takes. A source that is not in the Equipment List, the Panel Schedule or the One-Line is named, with a button to use a tag that looks like it or to add it.

**Current (A)** is the full-load current: rated kW over efficiency, power factor and voltage. It is not multiplied by the load factor or the demand factor. Before December 2026 the column showed the current of the demand, which is lower.

## Batch Editing

- Select load rows with the row checkboxes and use **Batch** to apply shared source, load type, MCC unit type, starter type, control scheme, breaker trip/frame ratings, voltage, phases, duty, or demand factor values. Each updated load retains the control scheme only when it is compatible with that load's resulting controller type.

## Import And Export

- **Import CSV** opens a mapping step when headers are present so non-native column names can be matched to Load List fields.
- **Import JSON** accepts native load data and can also map non-native object keys.
- Text comes back as typed: inch marks, commas and line breaks are quoted, and text that a spreadsheet would run as a formula gets a leading apostrophe, which the import removes. Plain negative numbers stay numbers.
- Imports show replace and merge counts before changes are applied. Merge matches by `ref`, `id`, `tag`, or description and does not delete existing rows absent from the import.
- **Export CSV**, **Export JSON**, and **Copy Table** preserve HP, MCC unit type, starter type, control scheme, breaker trip amperes, and breaker frame amperes, and include calculated kVA, current, demand kVA, and demand kW.
- A `quantity`, `qty`, or `count` column is left out, because one Load List row represents one tagged load. The preview names each row whose quantity is not 1, before anything is imported. Enter the total kW in such a row, or give each unit a row of its own.

## Downstream Workflow

- Summary cards show total loads, connected kW, demand kVA, missing electrical fields, missing source values, and high-demand loads.
- Source / Panel fields suggest Equipment List tags when equipment records are available.
- Validation groups blockers by missing source, kW, voltage, power factor, and phases, and also flags values that are present but impossible: negative kW, zero or non-numeric voltage, a power factor outside 0–1 (for example 85 instead of 0.85), and phases other than 1, 2 or 3. Flagged loads count as incomplete. Current for a one- or two-phase load is the single-phase current (V line to line for two phases); only three-phase loads divide by √3. Auto-Build sizes generated cable conductors from that same current, and the One-Line properties panel uses it to derive a motor's impedance, so a two-phase 10 kW, 480 V load at unity power factor is sized for 20.8 A, not 12.0 A.
- The source summary groups totals by Source / Panel.
- When a load is sourced from an MCC, an explicit MCC Unit Type overrides the unit inferred from Load Type during lineup generation. Starter type and control scheme transfer into compatible starter/VFD buckets. Control scheme alone does not increase the preliminary bucket height; manufacturer-specific pilot-device, control-power, and wiring requirements still require verification. For starter units, explicit HP, voltage, phases, and starter method can support a preliminary NEMA starter-size estimate when the MCC lineup is built or refreshed. Supported FVNR starters then receive a conservative generic bucket-height allowance from the estimated NEMA size. Breaker and feeder units pass their separate trip and frame ratings to the MCC; the frame rating can support a conservative bucket-height estimate. Explicit imported bucket dimensions take precedence, and unsupported constructions remain unassigned. These are screening estimates, not procurement selections.
- Use the next-action strip to continue to One-Line once loads are complete, or continue directly to Cable Schedule when the project path does not need a diagram first.
