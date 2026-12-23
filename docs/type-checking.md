# Type checking

The project is plain JavaScript. `npm run typecheck` (part of `npm run lint`) runs the TypeScript compiler over the modules that opt in with `// @ts-check`, using JSDoc types. Nothing is compiled or emitted, and no runtime behavior changes.

## Why

Several of the bugs found in the November 2026 review were a producer and a consumer disagreeing on a field name: Load Flow results saved as `Vm` and read as `voltagePu`, Motor Starting results saved under `results[]` and read as top-level keys, arc-flash boundaries saved in mm and read as m. A checked shape catches that class of mistake when the code is written.

## How it is set up

- A module is checked when its first line is `// @ts-check`. `tsconfig.json` has `checkJs` off and a broad `include`, so everything is parsed (for imports) but only opted-in files report errors. Run `npm run typecheck` to see them; it takes a few seconds.
- `types/project.d.ts` holds the shared shapes (`Cable`, `Tray`, `StudyAssessment`, `ShortCircuitResult`, `ArcFlashResult`, `BarRow`, `ChartReadiness`). Fields are optional because saved projects come from many revisions; the shapes document what consumers read.
- `strictNullChecks` is on: a value that may be `null` or `undefined` must be checked before it is used as a number, object or index. `strict` (which adds `noImplicitAny`) is still off, so untyped parameters are `any`.
- `utils/finiteNumber.mjs` exports `isFiniteNumber(value)`. It returns exactly what `Number.isFinite(value)` returns, but the checker then knows the value is a number. Use it where a `Number.isFinite` check guards arithmetic on a value that may be `null`.
- Checked today: the schedule workflow, tray fill, route results, cable operating voltage, arc-flash units, study lifecycle / result context / export metadata, the voltage-drop study, the study answers and the answer strip, the input sketch and chart modules, the project report and report package builders, the supplemental report sections, cost estimate, the TCC auto-coordination and CTI report, the report exporters, the result charts, the short-circuit export table, the design rule checker, conductor auto-sizing (`autoSize.mjs`), the arc-flash study (`arcFlash.mjs`), the short-circuit and load-flow engines (`analysis/shortCircuit.mjs`, `analysis/loadFlow.js`), the One-Line cable chooser model (`src/one-line/cableChooserModel.mjs`), and the One-Line validation issue model (`src/one-line/validationIssueModel.mjs`), the One-Line data-state overlay model (`src/one-line/dataStateOverlayModel.mjs`), the One-Line right-rail Properties model (`src/one-line/rightRailPropertiesModel.mjs`), the One-Line history timeline model (`src/one-line/historyTimelineModel.mjs`), the One-Line command surface layout (`src/one-line/commandSurfaceModel.mjs`), the One-Line Auto-Build model (`src/one-line/autoBuildModel.mjs`), and the One-Line auto layout model (`src/one-line/autoLayoutModel.mjs`).
- `types/globals.d.ts` declares optional browser globals that shared modules read behind a `typeof` check (for example `window.showToast`).

What the checker found while these were opted in: JSDoc blocks attached to the wrong function (`parsePricingCSV`, `downloadCSV`), result and finding typedefs missing fields the code returns, report entry points whose documented parameters were out of date, `getOneLine()` documented as returning a sheet array when it returns `{ activeSheet, sheets }`, sizing functions that accept a terminal temperature rating, equipment rating, and installation type their JSDoc did not list, and an arc-flash parameter block that was not valid JSDoc.

## Adding a module

1. Put `// @ts-check` on the first line.
2. Annotate its exported functions with JSDoc, referencing the shared shapes:

   ```js
   /**
    * @param {import('../types/project').Cable[]} cables
    * @returns {{ total: number, scheduleReady: number }}
    */
   ```

3. Run `npm run typecheck` and fix what it reports. Prefer a typed parameter or a `/** @type */` cast over `// @ts-ignore`.
4. If a shape is missing a field the code reads, add the field to `types/project.d.ts` instead of widening to `any`.

Turning on `strictNullChecks` (248 reports across 18 files) found one real bug: transformer sizing for a load above the largest standard size (2,500 kVA three-phase, 500 kVA single-phase) returned 0 A rated current, a 15 A breaker and #14 AWG secondary conductors. It now reports that the load is out of range. The other reports were missing types, not wrong results; they were fixed with typed parameters, a `TrayFillResult` shape, and checks that return the same values as before.

## Next steps

Opt in the remaining study engines (motor starting, harmonics, the One-Line model), then consider `noImplicitAny` for the checked set.
