# One-Line: Where It Stands Against Commercial Tools

This is a working assessment of the One-Line against what engineers expect from commercial power-system tools such as ETAP and SKM PowerTools. It is not a claim of parity: the first section lists what is in place, the second lists the gaps, and the last says what is and is not demonstrated. Each "present" row names the module that implements it so it can be checked.

## Present

| Area | What the application does | Where |
| --- | --- | --- |
| Diagram editing | Symbol palette with favourites and recents, click-to-connect, bus ports, rotate/flip, align/distribute, snap guides, layers, groups, locking, multiple sheets with off-page links, minimap, title block | `oneline.js`, `src/one-line/` |
| Auto drawing | Auto-Build from equipment and load lists; Auto Arrange (bus-centric, and a source-to-load tree when there are several buses); Auto Space | `src/one-line/autoBuildModel.mjs`, `autoLayoutModel.mjs`, `treeLayoutModel.mjs` |
| Design from a list | Equipment list to a full design: panels, feeders with protective-device candidates, cables, raceways, one-line drawn as service main, service bus, panel buses, branch breakers, cables, loads | `analysis/designSynthesis*.mjs`, [example-design-package.md](example-design-package.md) |
| Studies on the diagram | Short circuit (ANSI and IEC 60909), load flow (balanced, unbalanced, probabilistic, optimal), arc flash (IEEE 1584), TCC, motor starting, harmonics, voltage drop, DC short circuit, grounding, reliability, contingency, transient and voltage stability | `analysis/`, study pages |
| Results on the diagram | Colour overlays for review, validation, load flow, fault duty, arc flash and operating state; engineering datablocks; study provenance and staleness; **Alerts tab** ranking over-duty equipment, voltage deviation and incident energy with click-to-zoom; **Show calculation** on a fault-duty alert; an **Apply** button that sets the next standard interrupting rating, with undo | `dataStateOverlayModel.mjs`, `studyAlertsModel.mjs` |
| Protection | Protective-device catalog and selection, TCC with adjacent-device context opened from the diagram, protection zones, differential protection, equipment duty evaluation, **sequence of operation** for a fault location | `analysis/tcc/`, `src/protectiveDevices/`, `protectionZonePanel.mjs` |
| Data and revisions | Spreadsheet-style one-line data manager, schedule reconcile, scenarios and operating states, history with checkpoints, scenario comparison | `oneLineDataManager.js`, `scenarioComparison.js` |
| Output | PDF, DXF, DWG, **SVG and PNG**, arc-flash labels, project report, and a **self-contained HTML review package** (diagram, alerts with calculations, integrity hash, offline review form; an integrity check, not a signature) | `exporters/`, [one-line-image-export.md](one-line-image-export.md), [one-line-review-package.md](one-line-review-package.md) |
| Import | JSON diagrams, **ASCII DXF drawings** (blocks become components, lines become connections) and **vector PDFs** (device labels become components, lines become connections; no symbol recognition, no scans) | `src/one-line/dxfImportModel.mjs`, `src/one-line/pdfImportModel.mjs`, [one-line-dxf-import.md](one-line-dxf-import.md), [one-line-pdf-import.md](one-line-pdf-import.md) |
| Live data | Live telemetry overlay, alarms, operator lock | `liveTelemetry*.mjs` |

## Gaps

These are real and not yet addressed. They are listed roughly by how often a commercial one-line user would hit them.

1. **Sequence of operation (started).** The Sequence tab answers "for a fault here, which devices operate, in what order, and how long does each take" from the catalog curves ([one-line-sequence-of-operation.md](one-line-sequence-of-operation.md)). It is a screening view: it needs a catalog device with a curve on each breaker (only about 14 of the 5,000+ catalog entries carry a computed curve today), and it does not model relay settings, zone interlocking, inrush or arc-flash energy. The Switching Procedures page covers manual switching steps, not protective operation.
2. **Trip curves on generated breakers (partly addressed).** Breakers drawn by Design Synthesis carry a catalog candidate and rating but almost never a manufacturer curve, so arc-flash clearing time falls back to an assumed 0.2 s. The Sequence tab now draws a labelled generic thermal-magnetic curve for a rated breaker with no catalog curve, which keeps it from skipping them, but that curve is a stand-in, not manufacturer data. The service main breakers have no catalog device at all.
3. **Composite and nested networks.** A subsystem (a substation, a motor control centre) cannot be collapsed into a single symbol and opened into its own diagram; sheets are linked by off-page connectors only.
4. **Importing other tools' drawings (partly addressed).** ASCII DXF and vector PDF import exist, so a drafted drawing can be brought in as components and connections. Both are best-effort conversions: DXF infers types from block and layer names, PDF only from text labels, and neither assumes ratings. A scan or photo cannot be read (it needs symbol recognition), there is no DWG or binary DXF import, and nothing reads another tool's project or study data.
5. **Closed-tie and transfer studies (partly addressed).** The short-circuit solver still walks a single upstream chain per bus, so closing a normally-open tie changes nothing in the study itself. On top of it, the Alerts tab now solves a closed tie as a network (each bus's own-source impedance to ground, joined by the tie, inverted as a nodal admittance matrix), which handles unequal sources, tie impedance, chains and rings of ties, and shows each side's own closed-tie current and the calculation. It assumes independent sources, no motor contribution and the open-tie voltage factor, and it does not solve a loop in the drawn network or model transfer sequences. A general nodal solver inside the short-circuit study remains open.
6. **Project size.** The browser keeps several copies of each scenario in local storage, so a project with a few hundred symbols leaves little headroom; the 50-load example sits about 0.4 MB under the limit after Auto Arrange.
7. **Scale of the editor.** `oneline.js` is still about 8,800 lines even after many extractions, which slows further feature work.

## What is and is not demonstrated

- Demonstrated: the items under Present work in the application's own tests (`npm test`, the one-line Playwright specs) and, for the generated 50-load, two-utility example, in a rendered one-line, cable schedule and report.
- Not demonstrated: any side-by-side result comparison with ETAP or SKM, or accuracy against their solvers. The engines have their own benchmark tests (`analysis/benchmarks.mjs`), but those are not a vendor comparison.
- Conclusion: the One-Line covers a broad share of what the commercial tools do on the diagram itself and is ahead on automatic design from a list, but it should not be described as competitive until the gaps above, sequence of operation first, are closed.
