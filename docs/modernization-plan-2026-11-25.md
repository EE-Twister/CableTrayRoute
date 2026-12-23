# Modernization and optimization plan — November 25, 2026

This plan covers the build, runtime platform, code structure, persistence, correctness contracts, testing and CI, and performance of CableTrayRoute. It follows the November 23 review (`docs/application-review-2026-11-23.md`), whose findings R1–R11, E1–E8 and U1–U5 are now fixed.

Every item says what is wrong today and how that was measured, what to change, how big the change is, and how to tell it worked. The figures were measured on `main` at `44cd4d75` plus the merges up to #1830, on Windows with Node 24.

**Effort:** S is up to a day, M is a few days, L is a week or more.

## Phase 0 status

Done in the Phase 0 pull request:
- **B1:** every workflow runs Node 22, and `package.json` declares `"engines": { "node": ">=22" }`.
- **F1:** `test.yml` is removed. Its unique coverage now runs in `ci.yml`: the full unit suite as a `Full Unit Tests` job after the build, and the full Firefox and Edge Playwright suite (with one retry) in 4 shards in place of the critical-only lane. `ci.yml` already cancelled superseded runs and ran `push` only on `main`, `master` and `claude/**`. The visual regression job now starts after the build instead of waiting for E2E. `test.yml`'s `prettier --check` step was dropped because `.prettierignore` excludes every `.js` file, so it checked nothing.
- **F3:** inside a synced folder (OneDrive, Dropbox, iCloud Drive, Google Drive), Playwright writes test output to the OS temp folder; `PLAYWRIGHT_OUTPUT_DIR` overrides it. The specs that failed locally with EPERM on downloads now pass. #1832 fixed the local `modalHelperImports` failure. Firefox still has to be installed locally with `npx playwright install firefox`.
- **F4:** the One-Line startup check already took the median of 3 cold loads; it now takes 5.
- **Correction:** the first draft said jsPDF was bundled into 83 pages. It is not: `reports/reporting.mjs` loads it on demand from `dist/vendor/`, and the 83 matches were that loader code. A1 and A2 below are rewritten from measured bundle contents.
- #1829 and #1831 are merged.

## 1. Where the application stands

| Area | Measured today |
| --- | --- |
| Source size | 86,656 lines of JavaScript in 100 root-level files, plus 92,452 in `analysis/`, 60,895 in `src/`, and 37,521 lines of CSS. |
| Largest files | `oneline.js` 12,494 lines (after #1831), `ductbankroute.js` 5,169, `app.mjs` 4,378, `analysis/tcc.js` 4,254, `cableschedule.js` 3,268, `equipmentarrangements.js` 2,909, `heattracesizing.js` 2,835, `server.mjs` 2,706, `projectStorage.js` 2,570, `dataStore.mjs` 2,369. |
| Pages | 99 hand-written HTML pages. 92 of them repeat the header and navigation markup. |
| Build | 93 separate Rollup builds, one per page, each with `inlineDynamicImports: true`. Nothing is shared between pages. |
| Bundle output | 53.7 MB of JavaScript across the 93 page bundles; the median bundle is 575 KB. `dataStore` and `projectStorage` are copied into 92 bundles. Even the 404 page carries about 1 MB of unminified shell code: `site.js`, `pageContracts`, `projectStorage`, `dataStore`, the design rule checker, pull cards, and validation rules, which the shell's workflow status imports. jsPDF, SheetJS, d3, and pdf.js are already loaded on demand from `dist/vendor/` and are not in the page bundles. |
| Runtime | Node 20 in every workflow. Node 20 reached end of life in April 2026. Express 4, Rollup 3. |
| Persistence | Projects live in `localStorage` through `projectStorage.js`. The unit tests already hit `QuotaExceededError` with 2–5 MB projects (span evidence). |
| Type safety | 19 modules opt in to `// @ts-check` (#1824, #1829). `strict` is off. |
| Tests | 548 Node test files, 105 Playwright specs, axe accessibility checks in light and dark, Windows visual baselines, browser performance contracts. |
| CI | `ci.yml` takes about 10–12 minutes. `test.yml` repeats lint, build, unit tests and the full Playwright suite, runs on both `push` and `pull_request` (so twice per pull-request push), and takes 37–57 minutes. Neither workflow cancels superseded runs. |
| Local development | Playwright downloads fail with EPERM inside the OneDrive-synced folder, so several specs fail locally on `main`. Firefox is not installed for the current Playwright version. |

## 2. Principles

- **No big-bang rewrite.** Each item ships on its own pull request, behind the existing tests, and leaves the application working.
- **Ratchet, don't promise.** Line budgets, bundle budgets and the type-check list only move in one direction. Every item that improves a number also lowers its budget.
- **Measure before and after.** Each item has a success metric from section 1.
- **Keep the storage invariants.** Persistence changes go through `projectStorage.js`, `migrateProject`, `syncDerivedStorage`, and the undo/redo helpers, as `AGENTS.md` requires.

## 3. Workstreams

### A. Build and delivery (highest payoff)

**A1. Decide the bundling policy, then act on it.** M, medium risk, needs a decision.
- **Today, on purpose:** each page loads one bundle. `src/performance/routeStartupContracts.js` caps startup script requests at 1–4 per page, and `scripts/checkBundleBudgets.mjs` keeps code inline to preserve that. The cost is that every page carries its own copy of the shell, so the build is 53.7 MB and nothing is cached across pages.
- **Measured with a throwaway multi-entry build** (all 93 entries, terser, ES chunks):

  | Option | Total built | First-load size per page | Startup script requests |
  | --- | --- | --- | --- |
  | Today (one bundle per page) | 53.7 MB | baseline (for example `shortCircuit` 668 KB) | 1 |
  | Rollup's default shared chunks | 5.9 MB | about 15–20 % **larger** (for example `shortCircuit` 779 KB) | 10–30 |
  | Shared chunks plus one forced `core` chunk | 5.9 MB | similar for shell-heavy pages; light pages get much heavier (`library` 121 KB to 685 KB) | 1–18 |

- **What this means:** shared chunks cut the deployed size by about 90 % and make the second and later pages much cheaper, because the shell is cached once. But the first page a user opens gets larger and needs many more requests. Over `file://` (how the Playwright suite serves pages) there is no caching gain at all.
- **Options:** (a) keep one bundle per page and shrink the shell instead (A2); (b) adopt shared chunks and raise the startup request caps; (c) a middle path: one bundle per page for the shell, plus a single shared chunk for the heaviest study engines only.
- **Success:** whichever option is chosen, startup budgets hold, and the repeat-navigation cost is measured, not assumed.

**A2. Shrink the shell every page carries.** M, low–medium risk.
- **Problem:** the shell's workflow status (`site.js` to `analysis/projectWorkflowCore.mjs`, `src/workflowStatus.js` to `analysis/deliverableWorkflow.mjs`) statically imports the design rule checker, tray fill, pull cards, validation rules, and the design basis. So every page, including the 404 page, ships and parses them before the navigation renders.
- **Change:** compute the detailed workflow status after first paint, from a separately built lazy file. This is the same per-entry `external` pattern the repository already uses for `harmonicNetwork.lazy.js` and `dist/vendor/`. A dynamic `import()` alone is not enough while `inlineDynamicImports` is on. The navigation renders from cached step status first.
- **Success:** the 404 and index bundles drop by several hundred kilobytes; the startup request count is unchanged; the performance contract checks that the design rule checker is not loaded at startup.

**A3. Upgrade the bundler.** M, medium risk. Do this after A1.
- **Change:** move to Rollup 4, which is faster and needed for current plugins. Alternatively, evaluate Vite (Rollup 4 underneath) for the dev server and multi-page builds. Pick one and keep the 10-step `build` script as one entry (`scripts/build.mjs`).
- **Success:** a shorter `npm run build` and one build entry point.
- **Status:** Rollup 4 is in. The existing config and plugins needed no changes. Locally the 93 page builds dropped from 301 s to 180 s. Rollup 4's tree-shaking makes 87 of the 189 output files slightly smaller (the largest drops are 3.7 KB in `trustcenter.js` and 3.3 KB in `optimalRoute.js`) and leaves the rest byte-identical. Vite was not adopted, and the single `scripts/build.mjs` entry is still to do.

**A4. Stop the service worker serving stale shell assets.** S, low risk. **Done.**
- **Found:** `sw.js` only precaches shell assets (`style.css`, icons, the offline page). It served them cache-first under a hand-bumped `CACHE_NAME`, and `style.css` is not fingerprinted, so a returning user kept the old stylesheet after every deploy until someone bumped the name. JavaScript bundles are not intercepted, so the stale bundles seen in the preview browser during this work were HTTP caching, not the service worker.
- **Change:** shell assets are served stale-while-revalidate: the cached copy answers at once, and the network copy (when it succeeds) replaces it for the next load. The cache name moved to `ctr-shell-v5` once, to clear the old copies. A test runs `sw.js` against fake caches and fetch.
- **Not done:** generating the precache list from the asset manifest. With revalidation the list only decides what is available offline, so a hand-kept list of shell assets is enough.

### B. Runtime platform

**B1. Node 20 to Node 22 LTS.** S, low risk. **Do this first.**
- **Problem:** Node 20 is past end of life, and every workflow, deploy and local check pins it.
- **Change:** set `node-version: 22` in every workflow, add `"engines": { "node": ">=22" }`, and run the full suite.

**B2. Dependency refresh.** M, medium risk.
- **Change:**
  - Move Express 4 to 5, keeping the scrypt hashing, sessions, CSRF checks, `/ws/ticket`, rate limits and HTTPS enforcement listed in `AGENTS.md`.
  - Pin SheetJS to a published, checksummed version rather than a CDN tarball URL.
  - Review `pdfkit` 0.13 against `jspdf` and keep one PDF engine where possible.
  - Bump `@axe-core/playwright` and `ajv` (v6 to v8).
- **Success:** `npm audit` clean at moderate level, and one PDF engine.
- **Status (2026-11-30):**
  - Express 4 to 5.3. Routes needed no changes, and the auth, session, CSRF, `/ws/ticket`, rate-limit and HTTPS tests pass unchanged. Express 5 leaves `req.body` undefined when a request has no JSON; the server restores the Express 4 `{}` default, and `tests/expressBodyContract.test.mjs` checks that a save without a JSON body cannot overwrite an existing project.
  - Ajv 6 to 8 (build tooling and tests only). The four call sites share `utils/jsonSchemaValidator.mjs`, which keeps strict mode except `strictTypes`; the schemas use union types on purpose.
  - `@axe-core/playwright` 4.11 to 4.14; the accessibility specs pass.
  - `npm audit` is clean at every severity (it had a new moderate `minimatch` advisory through ESLint; ESLint is now 10.16).
  - Not changed: SheetJS stays on the 0.20.3 tarball from the SheetJS CDN. The npm registry stops at 0.18.5, which has known advisories, and the lockfile already pins the tarball with a sha512 checksum. `pdfkit` is only loaded optionally, for template PDFs; consolidating PDF engines is still open.

### C. Code structure

**C1. Keep splitting the large entry files.** L, low risk per slice.
- **Status:** `oneline.js` has gone from 12,771 to 7,680 lines in thirty slices (#1825, #1830, #1831, the cable chooser, the save format, the validation markers, the data-state overlays, the right-rail Properties tab, the History tab, the command menus, Auto-Build and those below), each with a lowered budget.
  - The cable chooser modal is now `src/one-line/cableChooserView.mjs` over a field table in `src/one-line/cableChooserModel.mjs`, and the impedance helpers moved to `utils/cableImpedance.js`.
  - The diagram save format and its derived schedules are now `src/one-line/diagramSerialization.mjs`, and the annotation-shape defaults are `src/one-line/shapeDefaults.mjs`.
  - The validation markers, Fix-it list and right-rail Validation tab are now `src/one-line/validationIssueView.mjs` over `src/one-line/validationIssueModel.mjs` (DOM-free and type-checked).
  - Found on the way: the Validation data-state overlay and the component review state never showed an issue, because they matched issues by component object while every validation pass files them by id string. They now match by id.
  - The "Color devices by" overlays (review, validation, load flow, fault duty, arc flash, operating state), their legends and the study provenance line are now `src/one-line/dataStateOverlayModel.mjs` (DOM-free and type-checked); `oneline.js` keeps one-line wrappers that gather the inputs.
  - The right rail's Properties tab (readiness card, connection cable inspector, component summary, operating state and handoff links) is now `src/one-line/rightRailPropertiesView.mjs` over `src/one-line/rightRailPropertiesModel.mjs` (DOM-free and type-checked); `oneline.js` passes in state getters and the editor actions.
  - The History tab (the capped event log, named checkpoints and their restore checks, and the checkpoint-name prompt) is now `src/one-line/historyTimelineView.mjs` over `src/one-line/historyTimelineModel.mjs` (DOM-free and type-checked).
  - The header and toolbar command menus are now a declarative layout in `src/one-line/commandSurfaceModel.mjs` (which control goes in which menu, with what label and treatment), applied by `src/one-line/commandSurfaceView.mjs`, which also keeps one menu open at a time.
  - Auto-Build's plan (which schedule rows are missing from the drawing), symbol choice, record-to-component fields, placement grid and dialog summary are now `src/one-line/autoBuildModel.mjs` (DOM-free and type-checked) and `src/one-line/autoBuildView.mjs`; `oneline.js` keeps the step that adds components and provisional cables.
  - "Arrange source to load" (topology levels, the level grid and the bus-centric layout around the busiest bus) is now `src/one-line/autoLayoutModel.mjs` (DOM-free and type-checked); `oneline.js` supplies symbol geometry and re-routes connections.
  - Found on the way: the topology walk never ended when a loop was reachable from a source (for example a tie breaker wired back to its bus), freezing the page on Arrange and Auto-Build. Levels now stop at the longest possible path, so the walk ends; loop-free diagrams lay out exactly as before.
  - The Add Shape and Component Views dialogs are now `src/one-line/shapeDialogView.mjs` and `src/one-line/viewAttributesView.mjs`; their field values, form reading and picker rules joined `shapeDefaults.mjs` and `viewSettingsModel.mjs` (DOM-free and type-checked).
  - Found on the way: ticking a datablock field renamed the "Component Fields" menu button to "Views (1)", then "Views". It now stays "Component Fields", with the count of fields shown.
  - The Live Telemetry settings dialog is now `src/one-line/liveTelemetrySettingsView.mjs`, built with DOM calls instead of an HTML string. Its field values, form reading and stale-redraw timing are `src/one-line/liveTelemetrySettingsModel.mjs`, and the capacitor bank and reactor property fields are `src/one-line/capacitorBankFields.mjs` (both DOM-free and type-checked).
  - Found on the way: saving the Live Telemetry settings reset the WebSocket reconnect timing (initial and maximum backoff), which the dialog does not show, to its defaults. Settings the dialog does not show now carry over.
  - The Label Prefixes and Keyboard Shortcuts dialogs are now `src/one-line/labelPrefixesView.mjs` and `src/one-line/shortcutSettingsView.mjs`; the subtype list, prefix reading, default bindings and conflict check are `labelPrefixesModel.mjs` and `shortcutSettingsModel.mjs` (DOM-free and type-checked). `oneline.js` is now under 10,000 lines.
  - The Transformer Tap Review panel (summary, per-transformer range and recommendation, and the what-if case table with its Approve & Apply button) is now `src/one-line/transformerTapReviewView.mjs` over `src/one-line/transformerTapReviewModel.mjs` (DOM-free and type-checked); `oneline.js` keeps the approve-and-apply flow.
  - The arc flash label badges drawn above components in label mode are now `src/one-line/arcFlashBadgeView.mjs` over `src/one-line/arcFlashBadgeModel.mjs` (DOM-free and type-checked: signal word, banner colour and the four result lines).
  - The attribute catalog behind the Component Views dialog and datablock fields (which properties each component type has, from templates, sheet components and stored study results; their labels, units and disambiguating context; the "Other Attributes" group) is now `src/one-line/attributeCatalogModel.mjs` (DOM-free and type-checked); `refreshAttributeOptions` copies it into the view state.
  - The Layers panel (the Default row, per-layer visibility, lock, rename and delete controls, component counts) and the Assign to layer dropdown are now `src/one-line/layerPanelView.mjs` over `src/one-line/layerPanelModel.mjs` (DOM-free and type-checked).
  - Found on the way: the Assign to layer dropdown inserted layer names into HTML unescaped, so a layer named with markup (for example from an imported project) was rendered as markup. Names are now set as text.
  - The Review Shared Project Data dialog (summary cards, per-schedule counts, affected records and the conflict summary) is now `src/one-line/scheduleReconcileView.mjs` over `src/one-line/scheduleReconcileModel.mjs` (DOM-free and type-checked); `oneline.js` builds the preview and stores the applied result.
  - Registering a component library definition (kV-to-volts props, category, icon, rotation, geometry, ports and property schema) is now `src/one-line/componentDefinitionModel.mjs` (DOM-free and type-checked); `loadComponentLibrary` supplies the helpers and the registry.
  - Parts of `render`: the connection-label placement (so labels miss each other and the components), the viewport bounds tracking, the background image underlay, the junction dots and the selection marquee are now `src/one-line/canvasRenderView.mjs` over `src/one-line/canvasRenderModel.mjs` (DOM-free and type-checked). `render` still drives the layers.
  - Removed `openDatablocksModal`, an old per-type datablock dialog with no callers (the Views button opens the Component Views dialog) that could not have run against the current modal API.
  - The generator, MCC and PT/VT baseline field specs and their helpers are now `src/one-line/componentBaselineFields.mjs`, and voltage inheritance from sources and transformer secondaries is `src/one-line/voltagePropagation.mjs`.
  - The datablock attribute table (labels and units for well-known properties, and the fields never offered), the "Label: value unit" datablock lines and the overlay metric text joined `attributeCatalogModel.mjs` and `dataStateOverlayModel.mjs`. The virtual nodes the property editor lists for connections that point at no component are `src/one-line/virtualNodeModel.mjs` (all DOM-free and type-checked).
  - The guided tour (its steps, the card placed beside each highlighted control, and the Next, Skip and keyboard handling) is now `src/one-line/onboardingTourView.mjs` over `src/one-line/onboardingTourModel.mjs` (DOM-free and type-checked).
  - More of `render`: the protection-zone and hazardous-area regions, the de-energized shading, the power-flow arrows, the minimap, the title block, the drag alignment guides and the grid snap indicator are now `src/one-line/canvasOverlayView.mjs` over `src/one-line/canvasOverlayModel.mjs` and `src/one-line/alignmentGuideModel.mjs` (both DOM-free and type-checked). `render` still decides which overlays are on.
  - Found on the way: the drag alignment guides and their ΔX/ΔY readout piled up on the canvas, one more set for every mouse move of a drag, and stayed there afterwards. They are drawn outside the render layer, which `render` has swapped whole since the atomic render layer arrived (2026-08-04), so nothing removed them. Each render now replaces the previous guides.
  - Connecting components (a direct port-to-port link; routing through a bus both ends already share; a new bus between two impedance devices, at the voltage of either end; snapping a dropped component onto a nearby bus or port; and the provisional cable a new connection gets) is now `src/one-line/connectionBuilderModel.mjs` (DOM-free and type-checked); `oneline.js` passes in the diagram state and the editor actions. `oneline.js` is now under 8,000 lines.
  - Found on the way: dropping or dragging an impedance device (a transformer, for example) onto another put a new bus between them but linked only one of them to it, because both links were given the same bus port, so the other device stayed unconnected. The second link now takes the nearest free bus port.
  - Making a source's voltage fields agree (volts, voltage, kV, base kV and prefault voltage, from the field just edited) is now `alignSourceVoltageFields` in `src/one-line/voltageModel.mjs`; `oneline.js` keeps the check that the component is a source.
  - The ductbank-network sample's fixed layout is now `src/one-line/ductbankSampleLayoutModel.mjs` (DOM-free and type-checked), moved to make room for the subsystem commands (`src/one-line/subsystemCommands.mjs`, see [one-line-subsystems.md](one-line-subsystems.md)), which left `oneline.js` 28 lines shorter.
- **Next slice:** `oneline.js` is under 8,000 lines. Most of what remains is wiring that would not get shorter by moving: `render` (about 220 lines, mostly the inputs passed to the connection and node renderers), `init` (about 200 lines handing the editor's functions to the event bindings), `selectComponent` (wiring into the property editor) and the event-state adapter. The larger pieces that could still move are the datablock and badge drawing (about 150 lines), the zoom, pan and viewport functions (about 400 lines, which share the most state) and the step of Auto-Build that adds components and provisional cables (`runAutoBuildWorkflow`, about 100 lines).
- **`ductbankroute.js`:** 5,167 to 3,467 lines in four slices, each with a lowered budget.
  - The main-thread temperature solver, which runs when the thermal worker can't start, is now `src/ductbank-route/thermalSolver.mjs`, and the content of the calculation report and analysis export is `src/ductbank-route/calcReportModel.mjs` (both DOM-free and type-checked). The Word document is `src/ductbank-route/calcReportView.mjs`. A test now holds the solver to the same answers as `thermalWorker.js`.
  - Removed `buildCalcReport`, an old plain-text version of the report with no callers.
  - The cross-section drawing is now `src/ductbank-route/crossSectionView.mjs` over `src/ductbank-route/crossSectionModel.mjs` (DOM-free and type-checked), and the heat map painted over it is `src/ductbank-route/heatMapView.mjs`. `drawGrid` and `drawHeatMap` gather the inputs.
  - The bill of materials' settings, optional items and Excel sheets are now `src/ductbank-route/bomModel.mjs` (DOM-free and type-checked), and its totals, table and notes are `src/ductbank-route/bomView.mjs`. The takeoff itself was already `analysis/ductbankBom.mjs`.
  - The cable key, the selected cable and its pop-up are now `src/ductbank-route/cableDetailsView.mjs` over `src/ductbank-route/cableDetailsModel.mjs` (DOM-free and type-checked).
- **Then the other entry files:** apply the same pattern to `app.mjs`, `analysis/tcc.js` and `cableschedule.js`.
- **Success:** each entry file under its budget, lowered every slice; target `oneline.js` under 8,000 lines.

**C2. One page shell.** M, medium risk.
- **Problem:** 92 pages repeat the header and navigation, so every navigation change touches 92 files and the copies drift.
- **Change:** generate the shared shell at build time from one template (the build already rewrites HTML), and keep each page's main content as its own file.
- **Success:** one navigation source, and pages that differ only in their content.
- **Status (2026-11-30):** done; see `docs/page-shell.md`.
  - **Found:** the 94 app pages carried 33 variants of the nav bar and settings menu. Some had icon buttons and some text, some lacked `class="btn"`, unit labels differed, and 10 pages hard-coded navigation links that `navigation.js` removes at runtime anyway.
  - **Now:** `src/pageShell/pageShellTemplate.mjs` is the one source. `scripts/generatePageShell.mjs` writes it between `<!-- page-shell -->` markers, with per-page options for the controls a page omits (no Units select, fewer project buttons, no settings menu) and slots for page-specific controls (One-Line, Optimal Route, Ductbank Route, home).
  - **Guard:** `npm run lint` fails if any page drifts. Every page keeps exactly the same element IDs, label targets and ARIA references as before. The settings menu now looks the same on every page.

**C3. Move root-level UI logic under `src/`.** M, low risk.
- **Change:** `AGENTS.md` already asks for root entry points to delegate into `src/`. Move each page's code to `src/pages/<page>.js` behind a two-line root entry while doing C1.
- **Status (2026-11-30):** 49 root page modules moved to `src/pages/` with `git mv`. These are the files whose only importer was their own `src/<page>.js` bundle entry, such as `battery.js`, `cableschedule.js` and `ductbankroute.js`. Every import that pointed at them was rewritten, along with the tests that read them by path and the architecture budgets keyed by path. Bundles, page URLs and behavior are unchanged. Still at the root, on purpose:
  - shared modules (`dataStore.mjs`, `projectStorage.js`, `site.js`, `sizing.js`, `units.js`);
  - workers loaded by URL;
  - scripts the HTML loads directly (`app.mjs`, `dirtyTracker.js`, `cdnFallback.js`, `auth.js`, `account.js`);
  - `server.mjs`, `sw.js` and config;
  - `oneline.js` and the few page modules other source modules also import (C1 keeps splitting `oneline.js`).

### D. Data and persistence

**D1. IndexedDB behind `projectStorage.js`.** L, high risk.
- **Problem:** `localStorage` holds about 5–10 MB per origin, and large projects with span evidence or study history already exceed it in tests. Writes are also synchronous on the main thread.
- **Change:** keep the `projectStorage.js` API and move the project payload to IndexedDB, with `localStorage` keeping only small session keys. Extend `migrateProject` for the move. Keep undo/redo through `pushUndo`/`undoProjectChange`.
- **Success:** a 50 MB project saves and reloads, the quota warnings disappear, and the undo/redo tests pass unchanged.
- **Status (2026-12-06):** done as an overflow rather than a full move. `localStorage` keeps every value that fits; a quota refusal moves the largest project values to IndexedDB (`src/storage/`), held in memory so the `projectStorage.js` API stays synchronous. A page with moved values reads them back before the project loads, the one top-level await the build allows, and runs late DOMContentLoaded listeners so the shell starts as usual. The project shape is unchanged, so `migrateProject` needed no step, and undo/redo is untouched (the Node undo/redo tests run as before). A generated 50 MB project imports, reloads and exports in the browser tests. See [project-storage-size.md](project-storage-size.md), including why options B (named save by reference) and D (compression) were not done.

**D2. Validate project files against a schema on import.** M, low risk.
- **Change:** `ajv` is already a dependency. Validate `.ctr.json` imports against a versioned schema and report field-level errors instead of failing partway through `migrateProject`.
- **Status:** already in place when checked on 2026-11-30.
  - `importProject` validates the file and every scenario snapshot (`validateAndNormalizeCanonicalProject`) before writing anything, and writes inside a transaction.
  - It reports field-level errors such as "/cables must be an array", and `tests/projectSchema.test.mjs` checks them against `schemas/project.schema.json`.
  - The schema checks the top-level shape only (records are `{ type: object }`). Validating record fields is possible, but it risks rejecting older files that load today.

### E. Correctness contracts

**E1. Type checking, continued.** M, low risk.
- **Change:** opt in `designRuleChecker.mjs` (give finding severity a literal union), `autoSize.mjs` and `arcFlash.mjs`, then the study producers (`analysis/shortCircuit.mjs`, `analysis/loadFlow.js`). Turn on `strictNullChecks` for the opted-in set once it is clean.
- **Success:** every module that produces or consumes a saved study result is type-checked.
- **Status:** done. The design rule checker, `autoSize.mjs` and `arcFlash.mjs` were opted in with #1838; the short-circuit and load-flow engines now are too, and `strictNullChecks` is on for the whole checked set. It found one real bug: transformer sizing above the largest standard kVA returned a 0 A result with #14 AWG conductors, and now reports the load as out of range. See `docs/type-checking.md`.

**E2. One study-result status rule everywhere.** S–M, low risk.
- **Problem:** `isStudyResultCurrent` (#1826) covers the three study pages, but 18 files still compare `freshness` and `eligible` inline.
- **Change:** replace the inline checks that mean "current and eligible" with the helper, and leave the ones that mean something else with a comment.
- **Finding (2026-11-30):** no bug to fix. Both producers of an assessment (`assessStudyResult` in `analysis/studyLifecycle.mjs` and the result context in `analysis/studyResultContext.mjs`) set `eligible` only when `freshness === 'current'`. So `eligible === true` already means current, and the remaining inline checks agree with the helper. Switch them to `isStudyResultCurrent` when the files are next edited; a dedicated pass would change no report.

### F. Testing and CI

**F1. One CI workflow, and cancel superseded runs.** S, low risk. **Quick win.**
- **Problem:** `test.yml` repeats everything `ci.yml` does, takes 37–57 minutes, and runs twice per pull-request push.
- **Change:**
  - Fold anything unique in `test.yml` (the Firefox and Edge Playwright projects with retry) into `ci.yml`, then delete `test.yml`.
  - Add `concurrency: { group: ${{ github.workflow }}-${{ github.ref }}, cancel-in-progress: true }`.
  - Run `push` only on `main`.
- **Success:** one required run of about 12–15 minutes per pull-request push.

**F2. Shard the Playwright suite.** S, low risk.
- **Change:** split the E2E job into 3–4 shards (`--shard=i/n`) with merged reports.
- **Success:** E2E wall time cut roughly by the shard count.

**F3. Make local runs reliable.** S, low risk.
- **Change:**
  - Write Playwright output and artifacts to the OS temp folder when the repository sits in a synced folder, which fixes the EPERM download failures.
  - Document installing Firefox with `npx playwright install firefox`.
  - Merge #1832, which already fixed the local `modalHelperImports` failure.
- **Success:** `npm test` and the Playwright suite pass locally on `main`.

**F4. Steadier performance contracts.** S, low risk.
- **Problem:** `startup:oneline` failed twice by under 10 ms against its 850 ms budget on shared runners, even though it already took the median of 3 cold loads.
- **Change:** take the median of 5, and keep the budget.

### G. Runtime performance

**G1. Measure, then fix the slowest pages.** M.
- **Change:** after A2 (and A1, if adopted), profile `designsynthesis` (1.8 MB bundle), `tcc` (1.0 MB) and `oneline`, and record startup and longest-task figures in the performance contracts.
- **Success:** every page starts within its budget with headroom, and no task over 200 ms on load.
- **Status:** first pass done; the figures are in `docs/performance-contracts.md`.
  - **One-Line is now bundled.** It had loaded about 167 modules unbundled, taking 4.9 s to DOMContentLoaded at 100 ms latency; that is now 1.1 s.
  - **TCC sorts faster.** Its library sort used per-call collation and took about 400 ms at 4x CPU; it now takes 16 ms.
  - **New contracts:** One-Line and Design Synthesis have startup contracts.
  - **Top-level awaits removed:** the label template, conductor table and ampacity loader no longer await at module top level. In a bundle, those awaits could push the page shell's `DOMContentLoaded` listeners past the event. The build now rejects any page bundle with a top-level await.
  - **Without throttling,** no load task on these pages exceeds 130 ms.
  - **Remaining long tasks are not script (2026-11-30):** a timeline trace shows the 250–350 ms tasks at 4x CPU are mostly the browser's first layout and paint, which every page pays (the 404 page has a 321 ms first layout). Design Synthesis runs about 160 ms of its own code during load. Lazy-loading its engine would cut its bundle by 28% but would not meet the 200 ms target, so it is not done; see `docs/performance-contracts.md`. TCC already loads PDF.js on demand.

**G2. Move more work off the main thread.** M.
- **Change:** `src/workers/` already has clients for cathodic protection, heat trace, ground grid and the one-line. Move routing recalculation (1.3–1.6 s on CI with a 255–335 ms longest task) and the long-running studies onto the same worker client pattern.
- **Finding (2026-11-30):** routing already runs in a worker (`batchRouteWorker.js`). A traced profile of a repeat 200-cable recalculation at 4x CPU shows the worker taking about 290 ms off the main thread; the main-thread long task (about 280 ms) is a single `requestAnimationFrame` in the 3D viewer, almost all of it `renderer.render()` in software WebGL, which headless browsers use. A GPU draws the same scene far faster, so moving more work to a worker would not help users. Without throttling the longest main-thread task was 59 ms.

### H. Security and operations

**H1. Content Security Policy without inline script.** M.
- **Change:** `server.mjs` sends a CSP, but pages still carry inline `<script>` blocks (for example `index.html` line 567). Move them to modules so the CSP can drop `'unsafe-inline'` for scripts. Verify the current policy before changing it.
- **Found (2026-11-30):** only the self-hosted Express server sends a CSP. The Cloudflare Pages site sends none, so this work hardens self-hosted installs and is the prerequisite for any production policy. A production policy would need `connect-src` for Supabase and is a separate decision.
- **Status:** done for the self-hosted server. `server.mjs` now sends `script-src 'self'` (styles keep `'unsafe-inline'`).
  - Done: 18 pages' inline scripts and 6 inline handlers moved to files (`src/page-scripts/`) or to the page's own bundle; the CDN fallback checks read their list from the `cdnFallback.js` tag; the offline page's script is precached by `sw.js`; generated Field View and arc-flash label markup no longer uses `onclick`. TCC now loads PDF.js on demand.
  - Guards: `tests/noInlineScripts.test.mjs` rejects inline script and `on*=` attributes in pages and generated markup; `playwright-tests/csp-no-inline-script.spec.js` loads every page through the Express app with `'unsafe-inline'` removed from `script-src` and fails on any violation.
  - Then: the Harmonics unbalanced panel and the Library Manager page code (1,456 lines) moved from inline modules into `src/harmonics/unbalancedPanel.js` and `src/library/libraryPage.js`, bundled by their entries. Library's three top-level awaits became one non-awaited start-up call.
  - Left: a production policy for Cloudflare Pages (a `_headers` file), which needs `connect-src` for Supabase; and moving inline `style` attributes to classes before styles can drop `'unsafe-inline'`.
  - Found on the way: One-Line's "print arc-flash labels" opened its window with `noopener`, which makes `window.open()` return `null`, so the label sheet was never written and the tab stayed blank. Fixed.

**H2. Error reporting.** S.
- **Change:** collect client errors (the `window.onerror` and unhandled-rejection paths already log to the console) through a small `/client-errors` endpoint with rate limiting, so production failures are visible.
- **Found:** the capture and the endpoint already existed. `src/utils/errorTracking.js` (installed by `site.js` on every page) sends de-duplicated reports, capped at 20 per page, to `POST /api/errors`, and `server.mjs` rate-limits and logs them. But the Cloudflare Pages deployment has no server, so production answered 405 and every report was lost.
- **Done:**
  - `functions/api/errors.js` serves the route on Cloudflare Pages.
  - The Express route and the Function share one sanitizer (`utils/clientErrorReport.mjs`), so both hosts log the same `[client-error]` line.
  - The Function adds a body-size cap and a best-effort per-instance rate limit.
  - `docs/supabase-cloudflare.md` explains where to read the reports.

## 4. Sequencing

| Phase | Items | Why in this order |
| --- | --- | --- |
| 0: quick wins (1–2 weeks) | B1 Node 22, F1 one CI workflow, F3 local reliability, F4 steadier perf checks, merge #1829, #1831 and #1832 | Removes an unsupported runtime, cuts CI time per push by about 40 minutes, and stops false local failures before larger work starts. |
| 1: delivery (2–4 weeks) | A1 bundling decision, A2 shell trim, A4 service worker revalidation | The largest user-facing gain. A2 helps every page under either bundling policy, so it can start while A1 is decided. |
| 2: structure (ongoing, in slices) | C1 entry-file splits, C3 move logic under `src/`, E1 type checking, E2 status rule | Low-risk slices that can run between other work, each lowering a budget. |
| 3: platform (3–6 weeks) | A3 bundler upgrade, B2 dependency refresh, C2 page shell, F2 sharding | Easier after A1 has settled the build and C1 has shrunk the entry files. |
| 4: data (4–6 weeks) | D1 IndexedDB, D2 schema validation | The highest-risk change, saved for a codebase with typed, tested storage boundaries. |
| Alongside | G1/G2 performance, H1/H2 security and operations | Start once phase 1 lands, because the measurements depend on the new bundles. |

## 5. Targets

| Metric | Today | Target |
| --- | --- | --- |
| Total JavaScript built | 53.7 MB over 93 bundles | about 6 MB if shared chunks are adopted (A1); otherwise reduced by the A2 shell trim |
| Shell code on every page | about 1 MB unminified (404 page) | design rule checker, pull cards, and validation rules not loaded at startup |
| CI time per pull-request push | about 12 min plus a duplicate 37–57 min run | one run of about 12–15 min |
| `oneline.js` | 12,494 lines | under 8,000 lines |
| Type-checked modules | 19 | every study producer and consumer, with `strictNullChecks` |
| Node in CI | 20 (end of life) | 22 LTS |
| Largest saved project | quota errors at about 2–5 MB in tests | 50 MB saves and reloads (met 2026-12-06, D1) |
| Local `npm test` on `main` | 1 failure (fixed by #1832) | 0 failures |

## 6. Risks

- **Shared chunks change caching and load order (A1).** Pages that rely on side effects at import time could initialise in a different order. Mitigate with the E2E suite, the performance contracts, and one page group at a time behind the manifest rewrite.
- **IndexedDB is asynchronous (D1).** `projectStorage.js` reads are synchronous today, so callers must move to an async load at page start. Mitigate by loading the project into memory once and keeping the synchronous API over the in-memory copy.
- **Dependency upgrades (B2).** Express 5 changes routing and error handling. Mitigate with the existing server tests and by changing one dependency per pull request.
- **Visual baselines.** The shell and bundle changes can move pixels, and baselines must be regenerated deliberately, not to clear a failing check.
