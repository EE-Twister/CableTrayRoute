# Example design package: 50 loads, two utility services

`npm run example:design-package` builds an example plant and a design package for it. It exists to show the equipment-list-to-design-document workflow end to end, and to find what that workflow still lacks.

```powershell
npm run example:design-package
```

To design your own plant, edit the `equipment-list.json` the command writes (or copy its shape) and pass it back:

```powershell
node scripts/generateExampleDesignPackage.mjs --input my-plant/equipment-list.json --output-dir output/my-plant
```

An equipment-list file is `{ "format": "ctr-multi-supply-equipment-list-v1", "project": { ...report metadata }, "areas": [ { "key", "name", "utility", "input" } ] }`. Each area is one utility service, and `input` is a [Design Synthesis input](design-synthesis.md) (supply, equipment, corridors, criteria). Area keys are 1 to 4 characters starting with a letter; equipment ids must not begin with a reserved generated prefix such as `C-` (use the area key, for example `A-PMP-101`).

Output goes to `output/example-50-load-two-utility/` (ignored by git):

| File | Contents |
| --- | --- |
| `design-package.pdf`, `design-package.html` | The report: executive summary, design basis, equipment list, load list, panel schedule, cable schedule, raceway schedule, one-line (overview and per-panel), short-circuit study, arc-flash study and labels, voltage drop, protective-device candidates, design checks and unresolved items |
| `project.ctr.json` | The generated project, in the interchange format. It opens in the application through the normal import |
| `cable-schedule.csv`, `load-list.csv`, `raceway-schedule.csv` | The schedules as spreadsheets |
| `equipment-list.json` | The input: the file above, ready to edit and re-run |
| `design-synthesis-proposals.json` | The two Design Synthesis inputs and their full proposals, including the complete protective-device research records |
| `one-line-*.png` | The one-line, drawn by the application's renderer |

## How it is built

1. **Input.** `scripts/exampleTwoUtilityPlant.mjs` holds the only hand-written data: 50 loads (tag, kW, power factor, location), two 480 V services (25 kA and 22 kA available), a permitted corridor graph per area, and the design criteria. No source, panel, cable or route is assigned.
2. **Generation.** [Design Synthesis](design-synthesis.md) models one supply per run, so `analysis/designSynthesisMultiSupply.mjs` synthesises each service on its own (25 loads each). Panels are renamed `DP-A01...` / `DP-B01...`, each proposal is reconciled into canonical records, and the records are concatenated. Each utility (`SWGR-A`) feeds a service main breaker (`MAIN-A`) and a service switchgear bus (`SWBD-A`), and the feeder breakers to the panels hang from that bus. A normally-open tie breaker (`TIE-AB`, one per neighbouring pair of services) joins the two service buses on one one-line sheet. The plant sheet is laid out as a tree per service, because the generator's own grid layout is hard to read at this size. Each distribution panel is drawn as a bus with a main breaker (`MCB-DP-A01`), and every feeder as a protective device (`CB-...`, the breaker candidate and its rating), a cable segment (`CBL-...`, tag, size, length) and then the load or the panel. The feeder breakers are screening candidates, not coordinated settings. The capture turns grid snapping off so the branches stay on their bus ports. An input problem in any service returns a `blocked` result that names the service and the issue, instead of throwing.
3. **Studies.** Each service becomes a Thevenin source from its available fault current (X/R assumed 10). The application's `runShortCircuit` and `runArcFlash` run on the merged one-line with the tie open.
4. **Report.** `scripts/generateExampleDesignPackage.mjs` opens the project in the application (`oneline.html`, engineering-print mode), captures the one-line, and prints the report from `scripts/exampleTwoUtilityReport.mjs`. It needs a built `dist/` and a Chromium, Chrome or Edge install.

   The capture is audited before the report is written, and the run fails if the audit does: the application must accept and keep the project (no "Local storage is full" or failed-save error), every drawn component has a symbol, no label is left without its symbol, and each panel detail shows exactly its panel and loads.

`tests/designSynthesisMultiSupply.test.mjs` covers the merge (identity prefixes, ties, layout, blocked results). `tests/exampleTwoUtilityPlant.test.mjs` checks the structure (counts, one feeder per load, every feeder drawn as breaker, cable and load with a bus and main per panel, unique identities across both areas, no cable crossing areas) and two results against independent calculations: the service fault current (supplied fault current times the solver's 1.05 voltage factor) and one feeder's voltage drop.

## What it does not do

The report lists these itself. In short: the two services are designed separately and joined, closed-tie operation and transfer are not studied, there is no time-current coordination (so arc-flash clearing times are a 0.2 s assumption), motor protection and starting are not designed, and there is no transformer, grounding, lighting, hazardous-area or support design. The loads and utility data are invented. Nothing here is engineering for a real site.

## Problems this example found in the application

- `formatEngineeringNumber` removed the zeros from whole numbers from 10 to 99, so a datablock showed an X/R of 10 as "1" and 50 kVA as "5 kVA". Fixed, with a regression test.
- A 50-load generated project stored with full protective-device research records on every cable (about 7 KB each) filled browser storage ("Local storage is full"). The example keeps a compact device summary on each cable and the full records in `design-synthesis-proposals.json`. It also stores fault and arc-flash results only for buses and sources (where the diagram shows them) and leaves each cable's generation evidence (thermal re-check, installation coverage, catalog fingerprint) in the proposal files; the browser keeps several copies of every scenario, and Auto Arrange adds baseline fields to every component, so the project must leave headroom. One-line revision history is also skipped for diagrams over 256 KB. The application's Apply path was not re-tested for this.
- The one-line's Auto Arrange places every load of a 25-load service in one very wide row. Design Synthesis's own one-line layout puts loads from different panels in one grid, so cable labels collide. The multi-supply layout above avoids both, for generated projects only.
- Design Synthesis accepts only one supply per run (see above).
